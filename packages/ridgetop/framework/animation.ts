import { instances } from './instances.ts'
import { getRigMeta, isTestingActive, nextTestingGroupId, recordRigMeta } from './testing-runtime.ts'
import type { BlendMode, Color, InstanceBatch, InstanceTag, LowPolyRenderer, Mesh, Quaternion, Vec3 } from './types.ts'

export type Easing = 'linear' | 'smooth' | 'easeIn' | 'easeOut' | 'easeInOut' | 'backOut' | 'step'

export interface JointPose {
  readonly position?: Vec3
  readonly rotation?: readonly [pitch: number, yaw: number, roll: number]
  readonly scale?: Vec3
}

export interface RigPart {
  readonly name?: string
  readonly mesh: Mesh
  readonly position?: Vec3
  readonly scale?: Vec3
  readonly rotation?: readonly [pitch: number, yaw: number, roll: number]
  readonly color: Color
  readonly unlit?: number
  readonly blend?: BlendMode
}

export interface RigJoint {
  readonly id: string
  readonly parent?: string
  readonly pivot?: Vec3
  readonly parts?: readonly RigPart[]
}

export interface Rig {
  readonly joints: readonly RigJoint[]
  readonly order: readonly number[]
  readonly parentIndex: readonly number[]
}

export interface Keyframe {
  readonly t: number
  readonly position?: Vec3
  readonly rotation?: readonly [pitch: number, yaw: number, roll: number]
  readonly scale?: Vec3
  readonly ease?: Easing
}

export interface AnimationClip {
  readonly duration: number
  readonly loop?: boolean
  readonly tracks: Readonly<Record<string, readonly Keyframe[]>>
}

export interface MeshPool {
  readonly batches: readonly InstanceBatch[]
  clear(): void
  add(mesh: Mesh, position: Vec3, scale: Vec3, rotation: number | Quaternion, color: Color, unlit?: number, blend?: BlendMode, tag?: InstanceTag): void
  release(renderer: LowPolyRenderer): void
}

const ZERO3: Vec3 = [0, 0, 0]
const ONE3: Vec3 = [1, 1, 1]
const IDENTITY_Q: Quaternion = [0, 0, 0, 1]
const FORBIDDEN_JOINT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export interface CompiledHierarchy {
  readonly order: readonly number[]
  readonly parentIndex: readonly number[]
  readonly indexById: ReadonlyMap<string, number>
}

/**
 * Topologically sort parent-referenced joints (parent before child) while validating
 * unique IDs, parent existence, and acyclicity.
 */
export function sortJointHierarchy(
  joints: readonly { readonly id: string; readonly parent?: string }[],
  errors: {
    duplicate?: (id: string) => Error
    missingParent?: (id: string, parent: string) => Error
    cycle?: (id: string) => Error
  } = {}
): CompiledHierarchy {
  const indexById = new Map<string, number>()
  for (let i = 0; i < joints.length; i++) {
    const id = joints[i].id
    if (!id || FORBIDDEN_JOINT_KEYS.has(id) || indexById.has(id)) {
      throw errors.duplicate ? errors.duplicate(id) : new Error('Duplicate or empty rig joint id: ' + id)
    }
    indexById.set(id, i)
  }
  const parentIndex = joints.map(j => {
    if (!j.parent) return -1
    const idx = indexById.get(j.parent)
    if (idx === undefined) {
      throw errors.missingParent
        ? errors.missingParent(j.id, j.parent)
        : new Error(`Unknown parent joint "${j.parent}" for "${j.id}"`)
    }
    return idx
  })
  const visited = new Uint8Array(joints.length)
  const order: number[] = []
  function visit(i: number) {
    if (visited[i] === 2) return
    if (visited[i] === 1) {
      throw errors.cycle ? errors.cycle(joints[i].id) : new Error('Cyclic joint hierarchy detected at ' + joints[i].id)
    }
    visited[i] = 1
    if (parentIndex[i] >= 0) visit(parentIndex[i])
    visited[i] = 2
    order.push(i)
  }
  for (let i = 0; i < joints.length; i++) visit(i)
  return { order, parentIndex, indexById }
}

/** Multiply two XYZW quaternions (apply b first, then a). */
export function multiplyQuat(a: Quaternion, b: Quaternion): Quaternion {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ]
}

function applyEase(t: number, ease: Easing = 'smooth'): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t
  if (ease === 'linear') return c
  if (ease === 'step') return c < 1 ? 0 : 1
  if (ease === 'easeIn') return c * c
  if (ease === 'easeOut') return 1 - (1 - c) * (1 - c)
  if (ease === 'easeInOut') return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
  if (ease === 'backOut') { const u = c - 1; return 1 + 2.70158 * u * u * u + 1.70158 * u * u }
  return c * c * (3 - 2 * c)
}

function lerpVec3(a: Vec3, b: Vec3, t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/** Reusable (Mesh, BlendMode) -> InstanceBatch pool for animated rigs and particles. */
export function createMeshPool(initialCapacity = 32): MeshPool {
  const batches: InstanceBatch[] = []
  const byMesh: Record<BlendMode, Map<Mesh, InstanceBatch>> = {
    opaque: new Map(),
    alpha: new Map(),
    additive: new Map()
  }
  return {
    batches,
    clear() {
      for (const batch of batches) batch.clear()
    },
    add(mesh, position, scale, rotation, color, unlit = 0, blend: BlendMode = 'opaque', tag?: InstanceTag) {
      const bucket = byMesh[blend]
      let batch = bucket.get(mesh)
      if (!batch) {
        batch = instances(mesh, { capacity: initialCapacity, blend })
        bucket.set(mesh, batch)
        batches.push(batch)
      }
      batch.add(position, scale, rotation, color, unlit, tag)
    },
    release(renderer) {
      for (const batch of batches) renderer.release(batch)
    }
  }
}

/** Compile a hierarchical skeleton of named joints in topological parent-first order. */
export function createRig(joints: readonly RigJoint[], label?: string): Rig {
  const { order, parentIndex } = sortJointHierarchy(joints)
  const rig: Rig = { joints, order, parentIndex }
  if (isTestingActive()) recordRigMeta(rig, label)
  return rig
}

export interface WorldJoint {
  readonly position: Vec3
  readonly rotation: Quaternion
  readonly scale: Vec3
}

const _tmpPos: [number, number, number] = [0, 0, 0]
const _tmpScl: [number, number, number] = [1, 1, 1]
const _tmpQ: [number, number, number, number] = [0, 0, 0, 1]
const _tmpQ2: [number, number, number, number] = [0, 0, 0, 1]
const _tmpCol: [number, number, number, number] = [1, 1, 1, 1]

function quatFromEulerInto(out: [number, number, number, number], pitch: number, yaw: number, roll: number) {
  const hp = pitch * 0.5, hy = yaw * 0.5, hr = roll * 0.5
  const sp = Math.sin(hp), cp = Math.cos(hp)
  const sy = Math.sin(hy), cy = Math.cos(hy)
  const sr = Math.sin(hr), cr = Math.cos(hr)
  out[0] = cy * sp * cr + sy * cp * sr
  out[1] = sy * cp * cr - cy * sp * sr
  out[2] = cy * cp * sr - sy * sp * cr
  out[3] = cy * cp * cr + sy * sp * sr
}

function mulQuatInto(out: [number, number, number, number], a: Quaternion, b: Quaternion) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3]
  const bx = b[0], by = b[1], bz = b[2], bw = b[3]
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
}

function rotatePointAddInto(
  out: [number, number, number],
  base: Vec3,
  q: Quaternion,
  vx: number,
  vy: number,
  vz: number
) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3]
  const tx = 2 * (qy * vz - qz * vy)
  const ty = 2 * (qz * vx - qx * vz)
  const tz = 2 * (qx * vy - qy * vx)
  out[0] = base[0] + vx + qw * tx + (qy * tz - qz * ty)
  out[1] = base[1] + vy + qw * ty + (qz * tx - qx * tz)
  out[2] = base[2] + vz + qw * tz + (qx * ty - qy * tx)
}

/**
 * Evaluate parent-relative forward kinematics for a topologically sorted joint hierarchy.
 * When `getPivot` is omitted, each joint's `pivot ?? [0, 0, 0]` is used directly as its local offset from its parent.
 */
export function evaluateJointFK(
  joints: readonly { readonly id: string; readonly pivot?: Vec3 }[],
  order: readonly number[],
  parentIndex: readonly number[],
  poses: Readonly<Record<string, JointPose | undefined>>,
  rootPosition: Vec3 = ZERO3,
  rootRotation: Quaternion = IDENTITY_Q,
  rootScale: Vec3 = ONE3,
  getPivot?: (idx: number, parentIdx: number) => Vec3
): { worldPos: Vec3[]; worldRot: Quaternion[]; worldScale: Vec3[] } {
  const worldPos: Vec3[] = Array.from({ length: joints.length }, () => ZERO3)
  const worldRot: Quaternion[] = Array.from({ length: joints.length }, () => rootRotation)
  const worldScale: Vec3[] = Array.from({ length: joints.length }, () => ONE3)

  for (let i = 0; i < order.length; i++) {
    const idx = order[i]
    const joint = joints[idx]
    const pose = poses[joint.id]
    const pIdx = parentIndex[idx]
    const pPos = pIdx >= 0 ? worldPos[pIdx] : rootPosition
    const pRot = pIdx >= 0 ? worldRot[pIdx] : rootRotation
    const pScl = pIdx >= 0 ? worldScale[pIdx] : rootScale

    const piv = getPivot ? getPivot(idx, pIdx) : (joint.pivot ?? ZERO3)
    const off = pose?.position ?? ZERO3
    const lx = (piv[0] + off[0]) * pScl[0]
    const ly = (piv[1] + off[1]) * pScl[1]
    const lz = (piv[2] + off[2]) * pScl[2]
    const jPos: [number, number, number] = [0, 0, 0]
    rotatePointAddInto(jPos, pPos, pRot, lx, ly, lz)

    const rotEuler = pose?.rotation
    let jRot: Quaternion
    if (rotEuler) {
      quatFromEulerInto(_tmpQ, rotEuler[0], rotEuler[1], rotEuler[2])
      jRot = multiplyQuat(pRot, _tmpQ)
    } else {
      jRot = pRot
    }

    const ls = pose?.scale ?? ONE3
    worldPos[idx] = jPos
    worldRot[idx] = jRot
    worldScale[idx] = [pScl[0] * ls[0], pScl[1] * ls[1], pScl[2] * ls[2]]
  }
  return { worldPos, worldRot, worldScale }
}

interface RigWorkspace {
  readonly worldPos: [number, number, number][]
  readonly worldRot: [number, number, number, number][]
  readonly worldScale: [number, number, number][]
  readonly rootPos: [number, number, number]
  readonly rootRot: [number, number, number, number]
  readonly rootScale: [number, number, number]
  readonly out: Record<string, WorldJoint>
}

const rigWorkspaces = new WeakMap<Rig, RigWorkspace>()

function getRigWorkspace(rig: Rig): RigWorkspace {
  let ws = rigWorkspaces.get(rig)
  if (!ws) {
    const n = rig.joints.length
    const worldPos: [number, number, number][] = Array.from({ length: n }, () => [0, 0, 0])
    const worldRot: [number, number, number, number][] = Array.from({ length: n }, () => [0, 0, 0, 1])
    const worldScale: [number, number, number][] = Array.from({ length: n }, () => [1, 1, 1])
    const out: Record<string, WorldJoint> = {}
    for (let i = 0; i < n; i++) {
      out[rig.joints[i].id] = { position: worldPos[i], rotation: worldRot[i], scale: worldScale[i] }
    }
    ws = { worldPos, worldRot, worldScale, rootPos: [0, 0, 0], rootRot: [0, 0, 0, 1], rootScale: [1, 1, 1], out }
    rigWorkspaces.set(rig, ws)
  }
  return ws
}

/**
 * Evaluate forward kinematics for a Rig and emit all joint parts into a MeshPool.
 * Returns world transforms per joint id in a reused per-Rig workspace (copy values if retaining across calls).
 */
export function renderRig(
  rig: Rig,
  root: { position: Vec3; yaw?: number; rotation?: Quaternion; scale?: number | Vec3 },
  poses: Readonly<Record<string, JointPose | undefined>>,
  pool: MeshPool,
  partColor?: (jointId: string, part: RigPart) => Color
): Record<string, WorldJoint> {
  const ws = getRigWorkspace(rig)
  const rootPos = ws.rootPos
  rootPos[0] = root.position[0]
  rootPos[1] = root.position[1]
  rootPos[2] = root.position[2]
  const rootRot = ws.rootRot
  if (root.rotation) {
    rootRot[0] = root.rotation[0]
    rootRot[1] = root.rotation[1]
    rootRot[2] = root.rotation[2]
    rootRot[3] = root.rotation[3]
  } else {
    const half = (root.yaw ?? 0) * 0.5
    rootRot[0] = 0
    rootRot[1] = Math.sin(half)
    rootRot[2] = 0
    rootRot[3] = Math.cos(half)
  }
  const rootScale = ws.rootScale
  if (typeof root.scale === 'number') {
    rootScale[0] = root.scale; rootScale[1] = root.scale; rootScale[2] = root.scale
  } else if (root.scale) {
    rootScale[0] = root.scale[0]; rootScale[1] = root.scale[1]; rootScale[2] = root.scale[2]
  } else {
    rootScale[0] = 1; rootScale[1] = 1; rootScale[2] = 1
  }

  const testing = isTestingActive()
  const rigMeta = testing ? getRigMeta(rig) : undefined
  const rigGroupId = testing ? nextTestingGroupId('rig') : undefined
  const rigLabel = rigMeta?.label ?? (rig.joints[0]?.id ? `rig:${rig.joints[0].id}` : 'rig')

  const { joints, order, parentIndex } = rig
  const { worldPos, worldRot, worldScale, out } = ws

  for (let i = 0; i < order.length; i++) {
    const idx = order[i]
    const joint = joints[idx]
    const pose = poses[joint.id]
    const pIdx = parentIndex[idx]
    const pPos = pIdx >= 0 ? worldPos[pIdx] : rootPos
    const pRot = pIdx >= 0 ? worldRot[pIdx] : rootRot
    const pScl = pIdx >= 0 ? worldScale[pIdx] : rootScale

    const piv = joint.pivot ?? ZERO3
    const off = pose?.position ?? ZERO3
    const lx = (piv[0] + off[0]) * pScl[0]
    const ly = (piv[1] + off[1]) * pScl[1]
    const lz = (piv[2] + off[2]) * pScl[2]
    const jPos = worldPos[idx]
    rotatePointAddInto(jPos, pPos, pRot, lx, ly, lz)

    const jRot = worldRot[idx]
    const rotEuler = pose?.rotation
    if (rotEuler) {
      quatFromEulerInto(_tmpQ, rotEuler[0], rotEuler[1], rotEuler[2])
      mulQuatInto(jRot, pRot, _tmpQ)
    } else {
      jRot[0] = pRot[0]; jRot[1] = pRot[1]; jRot[2] = pRot[2]; jRot[3] = pRot[3]
    }

    const ls = pose?.scale ?? ONE3
    const jScl = worldScale[idx]
    jScl[0] = pScl[0] * ls[0]
    jScl[1] = pScl[1] * ls[1]
    jScl[2] = pScl[2] * ls[2]

    if (joint.parts) {
      const parts = joint.parts
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p]
        const lp = part.position ?? ZERO3
        const ps = part.scale ?? ONE3
        rotatePointAddInto(_tmpPos, jPos, jRot, lp[0] * jScl[0], lp[1] * jScl[1], lp[2] * jScl[2])
        _tmpScl[0] = Math.max(1e-4, ps[0] * jScl[0])
        _tmpScl[1] = Math.max(1e-4, ps[1] * jScl[1])
        _tmpScl[2] = Math.max(1e-4, ps[2] * jScl[2])
        let finalRot: Quaternion = jRot
        if (part.rotation) {
          quatFromEulerInto(_tmpQ, part.rotation[0], part.rotation[1], part.rotation[2])
          mulQuatInto(_tmpQ2, jRot, _tmpQ)
          finalRot = _tmpQ2
        }
        const tint = partColor ? partColor(joint.id, part) : part.color
        pool.add(
          part.mesh,
          _tmpPos,
          _tmpScl,
          finalRot,
          tint,
          part.unlit ?? 0,
          part.blend ?? 'opaque',
          testing ? {
            kind: 'rig',
            asset: rigLabel,
            joint: joint.id,
            part: part.name ?? joint.id,
            instanceId: rigGroupId,
            groupId: rigGroupId,
            sourceFile: rigMeta?.sourceSite
          } : undefined
        )
      }
    }
  }
  return out
}

interface CompiledTrack {
  readonly jointId: string
  readonly frames: readonly Keyframe[]
}

const compiledClipCache = new WeakMap<AnimationClip, readonly CompiledTrack[]>()

function getCompiledTracks(clip: AnimationClip): readonly CompiledTrack[] {
  let tracks = compiledClipCache.get(clip)
  if (!tracks) {
    const built: CompiledTrack[] = []
    for (const [jointId, frames] of Object.entries(clip.tracks)) {
      if (frames.length > 0) built.push({ jointId, frames })
    }
    tracks = built
    compiledClipCache.set(clip, tracks)
  }
  return tracks
}

function resolveClipTime(clip: AnimationClip, seconds: number): number {
  const dur = Math.max(1e-4, clip.duration)
  return clip.loop === false
    ? Math.max(0, Math.min(dur, seconds))
    : ((seconds % dur) + dur) % dur
}

interface ScratchPoseSlot {
  readonly pos: [number, number, number]
  readonly rot: [number, number, number]
  readonly scl: [number, number, number]
  readonly view: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }
}

function createScratchPoseSlot(): ScratchPoseSlot {
  return {
    pos: [0, 0, 0],
    rot: [0, 0, 0],
    scl: [1, 1, 1],
    view: { position: undefined, rotation: undefined, scale: undefined }
  }
}

function sampleTrackInto(frames: readonly Keyframe[], t: number, slot: ScratchPoseSlot): void {
  const len = frames.length
  if (len === 1) {
    const f = frames[0]
    if (f.position) {
      slot.pos[0] = f.position[0]; slot.pos[1] = f.position[1]; slot.pos[2] = f.position[2]
      slot.view.position = slot.pos
    } else slot.view.position = undefined
    if (f.rotation) {
      slot.rot[0] = f.rotation[0]; slot.rot[1] = f.rotation[1]; slot.rot[2] = f.rotation[2]
      slot.view.rotation = slot.rot
    } else slot.view.rotation = undefined
    if (f.scale) {
      slot.scl[0] = f.scale[0]; slot.scl[1] = f.scale[1]; slot.scl[2] = f.scale[2]
      slot.view.scale = slot.scl
    } else slot.view.scale = undefined
    return
  }
  let a = frames[0], b = frames[len - 1]
  if (t <= a.t) {
    b = a
  } else if (t >= b.t) {
    a = b
  } else {
    for (let i = 0; i < len - 1; i++) {
      if (t >= frames[i].t && t <= frames[i + 1].t) {
        a = frames[i]
        b = frames[i + 1]
        break
      }
    }
  }
  const span = b.t - a.t
  const alpha = span > 1e-6 ? applyEase((t - a.t) / span, b.ease ?? a.ease ?? 'smooth') : 0
  if (a.position || b.position) {
    const ap = a.position ?? ZERO3, bp = b.position ?? ZERO3
    slot.pos[0] = ap[0] + (bp[0] - ap[0]) * alpha
    slot.pos[1] = ap[1] + (bp[1] - ap[1]) * alpha
    slot.pos[2] = ap[2] + (bp[2] - ap[2]) * alpha
    slot.view.position = slot.pos
  } else slot.view.position = undefined
  if (a.rotation || b.rotation) {
    const ar = a.rotation ?? ZERO3, br = b.rotation ?? ZERO3
    slot.rot[0] = ar[0] + (br[0] - ar[0]) * alpha
    slot.rot[1] = ar[1] + (br[1] - ar[1]) * alpha
    slot.rot[2] = ar[2] + (br[2] - ar[2]) * alpha
    slot.view.rotation = slot.rot
  } else slot.view.rotation = undefined
  if (a.scale || b.scale) {
    const as = a.scale ?? ONE3, bs = b.scale ?? ONE3
    slot.scl[0] = as[0] + (bs[0] - as[0]) * alpha
    slot.scl[1] = as[1] + (bs[1] - as[1]) * alpha
    slot.scl[2] = as[2] + (bs[2] - as[2]) * alpha
    slot.view.scale = slot.scl
  } else slot.view.scale = undefined
}

/** Sample a keyframe AnimationClip at time `seconds`. */
export function sampleClip(clip: AnimationClip, seconds: number): Record<string, JointPose> {
  const t = resolveClipTime(clip, seconds)
  const tracks = getCompiledTracks(clip)
  const result: Record<string, JointPose> = {}
  for (let ti = 0; ti < tracks.length; ti++) {
    const { jointId, frames } = tracks[ti]
    if (frames.length === 1) {
      const f = frames[0]
      result[jointId] = { position: f.position, rotation: f.rotation, scale: f.scale }
      continue
    }
    let a = frames[0], b = frames[frames.length - 1]
    if (t <= a.t) b = a
    else if (t >= b.t) a = b
    else {
      for (let i = 0; i < frames.length - 1; i++) {
        if (t >= frames[i].t && t <= frames[i + 1].t) {
          a = frames[i]
          b = frames[i + 1]
          break
        }
      }
    }
    const span = b.t - a.t
    const alpha = span > 1e-6 ? applyEase((t - a.t) / span, b.ease ?? a.ease ?? 'smooth') : 0
    const pos = a.position || b.position ? lerpVec3(a.position ?? ZERO3, b.position ?? ZERO3, alpha) : undefined
    const rot = a.rotation || b.rotation ? lerpVec3(a.rotation ?? ZERO3, b.rotation ?? ZERO3, alpha) : undefined
    const scl = a.scale || b.scale ? lerpVec3(a.scale ?? ONE3, b.scale ?? ONE3, alpha) : undefined
    result[jointId] = { position: pos, rotation: rot, scale: scl }
  }
  return result
}

const DEFAULT_MIRROR_PAIRS: readonly (readonly [string, string])[] = [['armL', 'armR'], ['legL', 'legR']]

/**
 * Mirror a clip across the rig's YZ plane: swaps paired left/right joint tracks and negates
 * yaw, roll, and X translation on every key. Author one side of an asymmetric move
 * (flank flinch, pivot turn, side-step) and derive the other side from it.
 */
export function mirrorClip(
  clip: AnimationClip,
  pairs: readonly (readonly [string, string])[] = DEFAULT_MIRROR_PAIRS
): AnimationClip {
  const swap = new Map<string, string>()
  for (const [a, b] of pairs) { swap.set(a, b); swap.set(b, a) }
  const tracks: Record<string, readonly Keyframe[]> = {}
  for (const [jointId, frames] of Object.entries(clip.tracks)) {
    tracks[swap.get(jointId) ?? jointId] = frames.map(f => ({
      t: f.t,
      ease: f.ease,
      scale: f.scale,
      position: f.position ? [-f.position[0], f.position[1], f.position[2]] : undefined,
      rotation: f.rotation ? [f.rotation[0], -f.rotation[1], -f.rotation[2]] : undefined
    }))
  }
  return { duration: clip.duration, loop: clip.loop, tracks }
}

/** Uniformly retime a clip to a new duration (keys keep their relative spacing and easing). */
export function retimeClip(clip: AnimationClip, duration: number): AnimationClip {
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('retimeClip duration must be positive')
  const k = duration / Math.max(1e-4, clip.duration)
  const tracks: Record<string, readonly Keyframe[]> = {}
  for (const [jointId, frames] of Object.entries(clip.tracks)) {
    tracks[jointId] = frames.map(f => ({ ...f, t: f.t * k }))
  }
  return { duration, loop: clip.loop, tracks }
}

/** Blend two pose maps (0 = a, 1 = b) and optionally add procedural overrides. */
export function blendPoses(
  a: Readonly<Record<string, JointPose | undefined>>,
  b: Readonly<Record<string, JointPose | undefined>>,
  weight: number,
  additive?: Readonly<Record<string, JointPose | undefined>>
): Record<string, JointPose> {
  const t = Math.max(0, Math.min(1, weight))
  const keys = new Set<string>([...Object.keys(a), ...Object.keys(b), ...(additive ? Object.keys(additive) : [])])
  const out: Record<string, JointPose> = {}
  for (const key of keys) {
    const pa = a[key], pb = b[key], add = additive?.[key]
    const posA = pa?.position ?? ZERO3, posB = pb?.position ?? ZERO3
    const rotA = pa?.rotation ?? ZERO3, rotB = pb?.rotation ?? ZERO3
    const sclA = pa?.scale ?? ONE3, sclB = pb?.scale ?? ONE3
    const hasPos = Boolean(pa?.position || pb?.position || add?.position)
    const hasRot = Boolean(pa?.rotation || pb?.rotation || add?.rotation)
    const hasScl = Boolean(pa?.scale || pb?.scale || add?.scale)
    const pos = hasPos ? lerpVec3(posA, posB, t) : undefined
    const rot = hasRot ? lerpVec3(rotA, rotB, t) : undefined
    const scl = hasScl ? lerpVec3(sclA, sclB, t) : undefined
    if (pos && add?.position) { pos[0] += add.position[0]; pos[1] += add.position[1]; pos[2] += add.position[2] }
    if (rot && add?.rotation) { rot[0] += add.rotation[0]; rot[1] += add.rotation[1]; rot[2] += add.rotation[2] }
    if (scl && add?.scale) { scl[0] *= add.scale[0]; scl[1] *= add.scale[1]; scl[2] *= add.scale[2] }
    out[key] = { position: pos, rotation: rot, scale: scl }
  }
  return out
}

/**
 * Stateful clip player with smooth cross-fades between clips and zero-allocation per-frame evaluation.
 * `evaluate()` returns a reused per-animator pose map and vectors; copy values if retaining across calls.
 */
export function createAnimator<Name extends string>(
  clips: Readonly<Record<Name, AnimationClip>>,
  initial: NoInfer<Name>
) {
  let current: Name = initial
  let previous: Name | null = null
  let time = 0
  let prevTime = 0
  let fadeTime = 0
  let fadeDuration = 0
  let speed = 1
  let prevSpeed = 1

  const curSlots = new Map<string, ScratchPoseSlot>()
  const prevSlots = new Map<string, ScratchPoseSlot>()
  const outSlots = new Map<string, ScratchPoseSlot>()
  const curActive = new Set<string>()
  const prevActive = new Set<string>()
  const writtenSet = new Set<string>()
  const writtenKeys: string[] = []
  let writtenCount = 0
  const outRecord: Record<string, JointPose> = {}

  function ensureSlot(pool: Map<string, ScratchPoseSlot>, key: string): ScratchPoseSlot {
    let slot = pool.get(key)
    if (!slot) {
      slot = createScratchPoseSlot()
      pool.set(key, slot)
    }
    return slot
  }

  function clearOutRecord(): void {
    for (let i = 0; i < writtenCount; i++) {
      Reflect.deleteProperty(outRecord, writtenKeys[i])
    }
    writtenCount = 0
    writtenSet.clear()
  }

  function writeBlendedJoint(
    key: string,
    pa: JointPose | undefined,
    pb: JointPose | undefined,
    t: number,
    add: JointPose | undefined
  ): void {
    const slot = ensureSlot(outSlots, key)
    const addPos = add?.position
    if (pa?.position || pb?.position || addPos) {
      const a = pa?.position ?? ZERO3, b = pb?.position ?? ZERO3
      slot.pos[0] = a[0] + (b[0] - a[0]) * t + (addPos ? addPos[0] : 0)
      slot.pos[1] = a[1] + (b[1] - a[1]) * t + (addPos ? addPos[1] : 0)
      slot.pos[2] = a[2] + (b[2] - a[2]) * t + (addPos ? addPos[2] : 0)
      slot.view.position = slot.pos
    } else slot.view.position = undefined

    const addRot = add?.rotation
    if (pa?.rotation || pb?.rotation || addRot) {
      const a = pa?.rotation ?? ZERO3, b = pb?.rotation ?? ZERO3
      slot.rot[0] = a[0] + (b[0] - a[0]) * t + (addRot ? addRot[0] : 0)
      slot.rot[1] = a[1] + (b[1] - a[1]) * t + (addRot ? addRot[1] : 0)
      slot.rot[2] = a[2] + (b[2] - a[2]) * t + (addRot ? addRot[2] : 0)
      slot.view.rotation = slot.rot
    } else slot.view.rotation = undefined

    const addScl = add?.scale
    if (pa?.scale || pb?.scale || addScl) {
      const a = pa?.scale ?? ONE3, b = pb?.scale ?? ONE3
      slot.scl[0] = (a[0] + (b[0] - a[0]) * t) * (addScl ? addScl[0] : 1)
      slot.scl[1] = (a[1] + (b[1] - a[1]) * t) * (addScl ? addScl[1] : 1)
      slot.scl[2] = (a[2] + (b[2] - a[2]) * t) * (addScl ? addScl[2] : 1)
      slot.view.scale = slot.scl
    } else slot.view.scale = undefined

    outRecord[key] = slot.view
    writtenKeys[writtenCount++] = key
    writtenSet.add(key)
  }

  return {
    get clip(): Name { return current },
    get time(): number { return time },
    play(next: Name, fade = 0.14, rate = 1) {
      if (next === current) { speed = rate; return }
      previous = current
      prevTime = time
      prevSpeed = speed
      speed = rate
      current = next
      time = 0
      fadeTime = 0
      fadeDuration = Math.max(0, fade)
    },
    trigger(next: Name, fade = 0.08, rate = 1) {
      previous = current
      prevTime = time
      prevSpeed = speed
      current = next
      time = 0
      fadeTime = 0
      fadeDuration = Math.max(0, fade)
      speed = rate
    },
    step(dt: number) {
      time += dt * speed
      if (previous !== null) {
        prevTime += dt * prevSpeed
        fadeTime += dt
        if (fadeDuration <= 0 || fadeTime >= fadeDuration) previous = null
      }
    },
    evaluate(additive?: Readonly<Record<string, JointPose | undefined>>): Record<string, JointPose> {
      clearOutRecord()
      const curClip = clips[current]
      const curT = resolveClipTime(curClip, time)
      const curTracks = getCompiledTracks(curClip)

      if (previous !== null && fadeDuration > 0) {
        curActive.clear()
        for (let i = 0; i < curTracks.length; i++) {
          const tr = curTracks[i]
          sampleTrackInto(tr.frames, curT, ensureSlot(curSlots, tr.jointId))
          curActive.add(tr.jointId)
        }
        const prevClip = clips[previous]
        const prevT = resolveClipTime(prevClip, prevTime)
        const prevTracks = getCompiledTracks(prevClip)
        prevActive.clear()
        for (let i = 0; i < prevTracks.length; i++) {
          const tr = prevTracks[i]
          sampleTrackInto(tr.frames, prevT, ensureSlot(prevSlots, tr.jointId))
          prevActive.add(tr.jointId)
        }
        const alpha = applyEase(Math.max(0, Math.min(1, fadeTime / fadeDuration)), 'smooth')
        for (let i = 0; i < prevTracks.length; i++) {
          const key = prevTracks[i].jointId
          writeBlendedJoint(
            key,
            prevSlots.get(key)?.view,
            curActive.has(key) ? curSlots.get(key)?.view : undefined,
            alpha,
            additive?.[key]
          )
        }
        for (let i = 0; i < curTracks.length; i++) {
          const key = curTracks[i].jointId
          if (writtenSet.has(key)) continue
          writeBlendedJoint(key, undefined, curSlots.get(key)?.view, alpha, additive?.[key])
        }
        if (additive) {
          for (const key in additive) {
            if (!Object.hasOwn(additive, key) || writtenSet.has(key)) continue
            const add = additive[key]
            if (add) writeBlendedJoint(key, undefined, undefined, alpha, add)
          }
        }
        return outRecord
      }

      if (!additive) {
        for (let i = 0; i < curTracks.length; i++) {
          const tr = curTracks[i]
          const slot = ensureSlot(outSlots, tr.jointId)
          sampleTrackInto(tr.frames, curT, slot)
          outRecord[tr.jointId] = slot.view
          writtenKeys[writtenCount++] = tr.jointId
        }
        return outRecord
      }

      for (let i = 0; i < curTracks.length; i++) {
        const tr = curTracks[i]
        const key = tr.jointId
        const curSlot = ensureSlot(curSlots, key)
        sampleTrackInto(tr.frames, curT, curSlot)
        writeBlendedJoint(key, curSlot.view, curSlot.view, 1, additive[key])
      }
      for (const key in additive) {
        if (!Object.hasOwn(additive, key) || writtenSet.has(key)) continue
        const add = additive[key]
        if (add) writeBlendedJoint(key, undefined, undefined, 1, add)
      }
      return outRecord
    }
  }
}

interface Particle {
  mode: 'vel' | 'arc'
  mesh: Mesh
  blend: BlendMode
  alphaFade: boolean
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  tx: number; ty: number; tz: number
  peak: number
  gravity: number
  drag: number
  sx: number; sy: number; sz: number
  endScale: number
  yaw: number; spin: number
  pitch: number; roll: number
  delay: number
  color: Color
  unlit: number
  age: number
  life: number
}

/** Lightweight low-poly 3D particle & parabolic item-arc system. */
export function createParticles(maxParticles = 240) {
  const limit = Number.isFinite(maxParticles) ? Math.max(0, Math.floor(maxParticles)) : 240
  const list: Particle[] = []
  const free: Particle[] = []
  let evictCursor = 0

  function acquire(initialMesh: Mesh, initialColor: Color): Particle | null {
    if (limit <= 0) return null
    if (list.length >= limit) {
      const idx = evictCursor < list.length ? evictCursor : 0
      evictCursor = (idx + 1) % limit
      return list[idx]
    }
    const recycled = free.pop()
    if (recycled) {
      list.push(recycled)
      return recycled
    }
    const created: Particle = {
      mode: 'vel',
      mesh: initialMesh,
      blend: 'opaque',
      alphaFade: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      tx: 0, ty: 0, tz: 0, peak: 0,
      gravity: 0, drag: 0,
      sx: 1, sy: 1, sz: 1,
      endScale: 0.05,
      yaw: 0, spin: 0, pitch: 0, roll: 0,
      delay: 0,
      color: initialColor,
      unlit: 0,
      age: 0,
      life: 1
    }
    list.push(created)
    return created
  }

  return {
    get count() { return list.length },
    clear() {
      for (let i = 0; i < list.length; i++) free.push(list[i])
      list.length = 0
      evictCursor = 0
    },
    spawn(opts: {
      mesh: Mesh
      blend?: BlendMode
      alphaFade?: boolean
      position: Vec3
      velocity?: Vec3
      gravity?: number
      drag?: number
      scale: Vec3
      endScale?: number
      yaw?: number
      spin?: number
      /** Fixed tilt around X applied after spin (e.g. stand a flat ribbon upright). */
      pitch?: number
      /** Fixed tilt around Z applied after spin. */
      roll?: number
      /** Seconds to wait (hidden, frozen) before the particle starts living. */
      delay?: number
      color: Color
      unlit?: number
      life: number
    }) {
      const p = acquire(opts.mesh, opts.color)
      if (!p) return
      const v = opts.velocity ?? ZERO3
      p.mode = 'vel'
      p.mesh = opts.mesh
      p.blend = opts.blend ?? 'opaque'
      p.alphaFade = opts.alphaFade ?? false
      p.x = opts.position[0]; p.y = opts.position[1]; p.z = opts.position[2]
      p.vx = v[0]; p.vy = v[1]; p.vz = v[2]
      p.tx = 0; p.ty = 0; p.tz = 0; p.peak = 0
      p.gravity = opts.gravity ?? 0
      p.drag = opts.drag ?? 0
      p.sx = opts.scale[0]; p.sy = opts.scale[1]; p.sz = opts.scale[2]
      p.endScale = opts.endScale ?? 0.05
      p.yaw = opts.yaw ?? 0
      p.spin = opts.spin ?? 0
      p.pitch = opts.pitch ?? 0
      p.roll = opts.roll ?? 0
      p.delay = Math.max(0, opts.delay ?? 0)
      p.color = opts.color
      p.unlit = opts.unlit ?? 0
      p.age = 0
      p.life = Math.max(0.05, opts.life)
    },
    arc(opts: {
      mesh: Mesh
      blend?: BlendMode
      from: Vec3
      to: Vec3
      peak?: number
      scale: Vec3
      endScale?: number
      spin?: number
      color: Color
      unlit?: number
      duration: number
    }) {
      const p = acquire(opts.mesh, opts.color)
      if (!p) return
      p.mode = 'arc'
      p.mesh = opts.mesh
      p.blend = opts.blend ?? 'opaque'
      p.alphaFade = false
      p.x = opts.from[0]; p.y = opts.from[1]; p.z = opts.from[2]
      p.vx = opts.from[0]; p.vy = opts.from[1]; p.vz = opts.from[2]
      p.tx = opts.to[0]; p.ty = opts.to[1]; p.tz = opts.to[2]
      p.peak = opts.peak ?? 1.6
      p.gravity = 0; p.drag = 0
      p.sx = opts.scale[0]; p.sy = opts.scale[1]; p.sz = opts.scale[2]
      p.endScale = opts.endScale ?? 0.65
      p.yaw = 0
      p.spin = opts.spin ?? 6
      p.pitch = 0; p.roll = 0
      p.delay = 0
      p.color = opts.color
      p.unlit = opts.unlit ?? 0.25
      p.age = 0
      p.life = Math.max(0.08, opts.duration)
    },
    step(dt: number) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]
        let pdt = dt
        if (p.delay > 0) {
          p.delay -= dt
          if (p.delay > 0) continue
          pdt = -p.delay
          p.delay = 0
        }
        p.age += pdt
        if (p.age >= p.life) {
          const lastIdx = list.length - 1
          if (i !== lastIdx) list[i] = list[lastIdx]
          list.pop()
          free.push(p)
          if (evictCursor >= list.length) evictCursor = 0
          continue
        }
        p.yaw += p.spin * pdt
        if (p.mode === 'vel') {
          p.vy -= p.gravity * pdt
          if (p.drag > 0) {
            const damp = Math.max(0, 1 - p.drag * pdt)
            p.vx *= damp; p.vy *= damp; p.vz *= damp
          }
          p.x += p.vx * pdt
          p.y += p.vy * pdt
          p.z += p.vz * pdt
        } else {
          const u = p.age / p.life
          p.x = p.vx + (p.tx - p.vx) * u
          p.z = p.vz + (p.tz - p.vz) * u
          p.y = p.vy + (p.ty - p.vy) * u + Math.sin(u * Math.PI) * p.peak
        }
      }
    },
    emit(pool: MeshPool) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i]
        if (p.delay > 0) continue
        const u = p.age / p.life
        const factor = p.mode === 'arc'
          ? 1 + Math.sin(u * Math.PI) * 0.22 - (1 - p.endScale) * u * 0.5
          : Math.max(0.02, 1 + (p.endScale - 1) * u)
        let tint: Color = p.color
        if (p.alphaFade) {
          _tmpCol[0] = p.color[0]
          _tmpCol[1] = p.color[1]
          _tmpCol[2] = p.color[2]
          _tmpCol[3] = p.color[3] * (1 - u)
          tint = _tmpCol
        }
        _tmpPos[0] = p.x; _tmpPos[1] = p.y; _tmpPos[2] = p.z
        _tmpScl[0] = Math.max(0.01, p.sx * factor)
        _tmpScl[1] = Math.max(0.01, p.sy * factor)
        _tmpScl[2] = Math.max(0.01, p.sz * factor)
        let rot: number | Quaternion = p.yaw
        if (p.pitch !== 0 || p.roll !== 0) {
          quatFromEulerInto(_tmpQ, p.pitch, p.yaw, p.roll)
          rot = _tmpQ
        }
        pool.add(
          p.mesh,
          _tmpPos,
          _tmpScl,
          rot,
          tint,
          p.unlit,
          p.blend
        )
      }
    }
  }
}

// =========================================================================
// SPRING PHYSICS (analytical damped harmonic oscillator)
// =========================================================================

export interface SpringConfig {
  /** Spring stiffness (k). Higher = faster/snappier. Default: 280. */
  readonly stiffness?: number
  /** Damping coefficient (c). Lower = bouncier, higher = smoother. Default: 26. */
  readonly damping?: number
  /** Mass (m). Default: 1. */
  readonly mass?: number
  /** Position epsilon below which the spring snaps to target. Default: 0.001. */
  readonly precision?: number
  /** Velocity epsilon below which the spring snaps to target. Default: 0.001. */
  readonly velocityPrecision?: number
}

export type SpringPresetName = 'snappy' | 'gentle' | 'bouncy' | 'stiff' | 'sheet'

export const SPRING_PRESETS: Readonly<Record<SpringPresetName, Required<Pick<SpringConfig, 'stiffness' | 'damping' | 'mass'>>>> = {
  snappy: { stiffness: 420, damping: 32, mass: 1 },
  gentle: { stiffness: 220, damping: 26, mass: 1 },
  bouncy: { stiffness: 320, damping: 20, mass: 1 },
  stiff: { stiffness: 560, damping: 42, mass: 1 },
  sheet: { stiffness: 340, damping: 32, mass: 1 }
}

export interface ResolvedSpringConfig {
  readonly stiffness: number
  readonly damping: number
  readonly mass: number
  readonly precision: number
  readonly velocityPrecision: number
}

export function resolveSpringConfig(config?: SpringConfig | SpringPresetName): ResolvedSpringConfig {
  if (typeof config === 'string') {
    const p = SPRING_PRESETS[config] ?? SPRING_PRESETS.snappy
    return { stiffness: p.stiffness, damping: p.damping, mass: p.mass, precision: 0.001, velocityPrecision: 0.001 }
  }
  const stiffness = Math.max(1e-3, config?.stiffness ?? 280)
  const damping = Math.max(0, config?.damping ?? 26)
  const mass = Math.max(1e-3, config?.mass ?? 1)
  const precision = Math.max(1e-6, config?.precision ?? 0.001)
  const velocityPrecision = Math.max(1e-6, config?.velocityPrecision ?? 0.001)
  return { stiffness, damping, mass, precision, velocityPrecision }
}

export interface SpringState {
  value: number
  velocity: number
}

/**
 * Advance a 1D damped harmonic oscillator analytically toward `target` over `dt` seconds.
 * Unconditionally stable for any non-negative `dt`. Returns `true` when settled at `target`.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dt: number,
  config?: SpringConfig | SpringPresetName
): boolean {
  const { stiffness, damping, mass, precision, velocityPrecision } = resolveSpringConfig(config)
  const x0 = state.value - target
  const v0 = state.velocity
  if (Math.abs(x0) <= precision && Math.abs(v0) <= velocityPrecision) {
    state.value = target
    state.velocity = 0
    return true
  }
  if (!(dt > 0) || !Number.isFinite(dt)) return false

  const w0 = Math.sqrt(stiffness / mass)
  const zeta = damping / (2 * Math.sqrt(stiffness * mass))

  let x: number
  let v: number

  if (zeta < 1 - 1e-4) {
    // Underdamped
    const wd = w0 * Math.sqrt(1 - zeta * zeta)
    const decay = Math.exp(-zeta * w0 * dt)
    const cos = Math.cos(wd * dt)
    const sin = Math.sin(wd * dt)
    const b = (v0 + zeta * w0 * x0) / wd
    x = decay * (x0 * cos + b * sin)
    v = decay * ((b * wd - x0 * zeta * w0) * cos - (x0 * wd + b * zeta * w0) * sin)
  } else if (zeta > 1 + 1e-4) {
    // Overdamped
    const gamma = w0 * Math.sqrt(zeta * zeta - 1)
    const r1 = -w0 * zeta + gamma
    const r2 = -w0 * zeta - gamma
    const c1 = (v0 - r2 * x0) / (r1 - r2)
    const c2 = x0 - c1
    const e1 = Math.exp(r1 * dt)
    const e2 = Math.exp(r2 * dt)
    x = c1 * e1 + c2 * e2
    v = c1 * r1 * e1 + c2 * r2 * e2
  } else {
    // Critically damped
    const decay = Math.exp(-w0 * dt)
    const b = v0 + w0 * x0
    x = decay * (x0 + b * dt)
    v = decay * (b - w0 * (x0 + b * dt))
  }

  if (Math.abs(x) <= precision && Math.abs(v) <= velocityPrecision) {
    state.value = target
    state.velocity = 0
    return true
  }
  state.value = target + x
  state.velocity = v
  return false
}

export interface Spring {
  readonly value: number
  readonly velocity: number
  readonly target: number
  readonly settled: boolean
  setTarget(next: number): void
  snap(value: number): void
  impulse(deltaVelocity: number): void
  step(dt: number): number
}

/** Create a stateful 1D spring controller backed by exact analytical spring physics. */
export function createSpring(initial = 0, config?: SpringConfig | SpringPresetName): Spring {
  const resolved = resolveSpringConfig(config)
  const state: SpringState = { value: initial, velocity: 0 }
  let target = initial
  let settled = true
  return {
    get value() { return state.value },
    get velocity() { return state.velocity },
    get target() { return target },
    get settled() { return settled },
    setTarget(next: number) {
      if (next === target && settled) return
      target = next
      settled = Math.abs(state.value - target) <= resolved.precision && Math.abs(state.velocity) <= resolved.velocityPrecision
    },
    snap(value: number) {
      state.value = value
      state.velocity = 0
      target = value
      settled = true
    },
    impulse(deltaVelocity: number) {
      state.velocity += deltaVelocity
      settled = false
    },
    step(dt: number) {
      if (settled) return state.value
      settled = stepSpring(state, target, dt, resolved)
      return state.value
    }
  }
}
