import { invertMatrix } from './geometry.ts'
import type { Matrix, Mesh, Quaternion, SkinData, Vec3 } from './types.ts'

/** Maximum number of bones supported in a single skinned batch across WebGPU, WebGL 2, and Canvas 2D. */
export const MAX_SKIN_BONES = 128

export type SkeletalInterpolation = 'STEP' | 'LINEAR'
export type SkeletalTrackPath = 'translation' | 'rotation' | 'scale'

export interface SkeletalTrack {
  readonly jointIndex: number
  readonly path: SkeletalTrackPath
  readonly interpolation: SkeletalInterpolation
  /** Monotonically non-decreasing keyframe timestamps in seconds. */
  readonly times: Float32Array<ArrayBuffer>
  /** Keyframe values: 3 floats/key for `translation`/`scale`, 4 floats/key (`[x,y,z,w]`) for `rotation`. */
  readonly values: Float32Array<ArrayBuffer>
}

export interface SkeletalClip {
  readonly name: string
  readonly duration: number
  readonly tracks: readonly SkeletalTrack[]
  /** Optional index into `ParsedGlbScene.skeletons` indicating which skeleton this clip targets. */
  readonly skinIndex?: number
}

export interface SkeletonJoint {
  readonly name: string
  /** Parent joint index in `0..jointCount - 1`, or `-1` for a root joint. */
  readonly parent: number
  readonly translation?: Vec3
  readonly rotation?: Quaternion
  readonly scale?: Vec3
}

export interface CreateSkeletonInput {
  readonly name?: string
  readonly joints: readonly SkeletonJoint[]
  /**
   * Optional column-major 4×4 inverse bind matrices (`jointCount * 16` floats).
   * When omitted, inverse bind matrices are automatically computed from the rest bind-pose hierarchy.
   */
  readonly inverseBindMatrices?: Float32Array<ArrayBuffer> | readonly number[]
}

export interface Skeleton {
  readonly name: string
  readonly jointCount: number
  readonly jointNames: readonly string[]
  /** Parent index per joint (`-1` for roots). */
  readonly parents: Int16Array<ArrayBuffer>
  /** Topologically sorted evaluation order (`parents[evalOrder[k]]` always precedes `evalOrder[k]`). */
  readonly evalOrder: Int16Array<ArrayBuffer>
  /** Rest local translations (`jointCount * 3`). */
  readonly restTranslations: Float32Array<ArrayBuffer>
  /** Rest local rotations (`jointCount * 4`, normalized `[x, y, z, w]`). */
  readonly restRotations: Float32Array<ArrayBuffer>
  /** Rest local scales (`jointCount * 3`). */
  readonly restScales: Float32Array<ArrayBuffer>
  /** Column-major inverse bind matrices (`jointCount * 16`). */
  readonly inverseBindMatrices: Float32Array<ArrayBuffer>
  /** Lookup table from joint name to joint index. */
  readonly jointIndexByName: ReadonlyMap<string, number>
}

export interface SkeletalPoseOptions {
  /** Whether to wrap playback time modulo `clip.duration`. Default `true`. */
  readonly loop?: boolean
}

export interface SkeletalAnimator {
  readonly skeleton: Skeleton
  /** Skinning matrix palette (`jointCount * 16`, column-major `worldMatrix * inverseBindMatrix`). */
  readonly jointMatrices: Float32Array<ArrayBuffer>
  /** Joint world matrices in skeleton space (`jointCount * 16`, column-major). */
  readonly worldMatrices: Float32Array<ArrayBuffer>
  /** Mutable local TRS buffers (may be modified procedurally before calling `computeMatrices()`). */
  readonly localTranslations: Float32Array<ArrayBuffer>
  readonly localRotations: Float32Array<ArrayBuffer>
  readonly localScales: Float32Array<ArrayBuffer>
  /** Restore local TRS to the skeleton's rest pose (does not recompute matrices until `computeMatrices()`). */
  resetToRestPose(): void
  /** Evaluate a single clip at `time` (or rest pose if `clip` is `null`), returning `jointMatrices`. Zero allocations. */
  evaluate(clip: SkeletalClip | null, time: number, options?: SkeletalPoseOptions): Float32Array<ArrayBuffer>
  /** Crossfade between two clips by `weight` in `[0, 1]`, returning `jointMatrices`. Zero allocations. */
  crossfade(
    fromClip: SkeletalClip | null,
    fromTime: number,
    toClip: SkeletalClip | null,
    toTime: number,
    weight: number,
    options?: SkeletalPoseOptions
  ): Float32Array<ArrayBuffer>
  /** Recompute `worldMatrices` and `jointMatrices` from the current local TRS buffers. Zero allocations. */
  computeMatrices(): Float32Array<ArrayBuffer>
}

/** Write a column-major 4×4 TRS matrix (`T * R * S`) into `out` at `offset`. Zero allocations. */
export function mat4FromTrsInto(
  out: Float32Array,
  offset: number,
  tx: number, ty: number, tz: number,
  qx: number, qy: number, qz: number, qw: number,
  sx: number, sy: number, sz: number
): void {
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz
  const xx = qx * x2, xy = qx * y2, xz = qx * z2
  const yy = qy * y2, yz = qy * z2, zz = qz * z2
  const wx = qw * x2, wy = qw * y2, wz = qw * z2

  // Column 0
  out[offset] = (1 - (yy + zz)) * sx
  out[offset + 1] = (xy + wz) * sx
  out[offset + 2] = (xz - wy) * sx
  out[offset + 3] = 0
  // Column 1
  out[offset + 4] = (xy - wz) * sy
  out[offset + 5] = (1 - (xx + zz)) * sy
  out[offset + 6] = (yz + wx) * sy
  out[offset + 7] = 0
  // Column 2
  out[offset + 8] = (xz + wy) * sz
  out[offset + 9] = (yz - wx) * sz
  out[offset + 10] = (1 - (xx + yy)) * sz
  out[offset + 11] = 0
  // Column 3
  out[offset + 12] = tx
  out[offset + 13] = ty
  out[offset + 14] = tz
  out[offset + 15] = 1
}

/** Multiply two column-major 4×4 matrices (`out = a * b`) at arbitrary offsets. Safe for aliasing. Zero allocations. */
export function mat4MulInto(
  out: Float32Array,
  outOff: number,
  a: Float32Array,
  aOff: number,
  b: Float32Array,
  bOff: number
): void {
  const a00 = a[aOff], a01 = a[aOff + 1], a02 = a[aOff + 2], a03 = a[aOff + 3]
  const a10 = a[aOff + 4], a11 = a[aOff + 5], a12 = a[aOff + 6], a13 = a[aOff + 7]
  const a20 = a[aOff + 8], a21 = a[aOff + 9], a22 = a[aOff + 10], a23 = a[aOff + 11]
  const a30 = a[aOff + 12], a31 = a[aOff + 13], a32 = a[aOff + 14], a33 = a[aOff + 15]

  const b00 = b[bOff], b01 = b[bOff + 1], b02 = b[bOff + 2], b03 = b[bOff + 3]
  const b10 = b[bOff + 4], b11 = b[bOff + 5], b12 = b[bOff + 6], b13 = b[bOff + 7]
  const b20 = b[bOff + 8], b21 = b[bOff + 9], b22 = b[bOff + 10], b23 = b[bOff + 11]
  const b30 = b[bOff + 12], b31 = b[bOff + 13], b32 = b[bOff + 14], b33 = b[bOff + 15]

  out[outOff] = a00 * b00 + a10 * b01 + a20 * b02 + a30 * b03
  out[outOff + 1] = a01 * b00 + a11 * b01 + a21 * b02 + a31 * b03
  out[outOff + 2] = a02 * b00 + a12 * b01 + a22 * b02 + a32 * b03
  out[outOff + 3] = a03 * b00 + a13 * b01 + a23 * b02 + a33 * b03

  out[outOff + 4] = a00 * b10 + a10 * b11 + a20 * b12 + a30 * b13
  out[outOff + 5] = a01 * b10 + a11 * b11 + a21 * b12 + a31 * b13
  out[outOff + 6] = a02 * b10 + a12 * b11 + a22 * b12 + a32 * b13
  out[outOff + 7] = a03 * b10 + a13 * b11 + a23 * b12 + a33 * b13

  out[outOff + 8] = a00 * b20 + a10 * b21 + a20 * b22 + a30 * b23
  out[outOff + 9] = a01 * b20 + a11 * b21 + a21 * b22 + a31 * b23
  out[outOff + 10] = a02 * b20 + a12 * b21 + a22 * b22 + a32 * b23
  out[outOff + 11] = a03 * b20 + a13 * b21 + a23 * b22 + a33 * b23

  out[outOff + 12] = a00 * b30 + a10 * b31 + a20 * b32 + a30 * b33
  out[outOff + 13] = a01 * b30 + a11 * b31 + a21 * b32 + a31 * b33
  out[outOff + 14] = a02 * b30 + a12 * b31 + a22 * b32 + a32 * b33
  out[outOff + 15] = a03 * b30 + a13 * b31 + a23 * b32 + a33 * b33
}

/** Spherical linear interpolation between two unit quaternions with shortest-path sign flip. Zero allocations. */
export function slerpQuatInto(
  out: Float32Array,
  outOff: number,
  ax: number, ay: number, az: number, aw: number,
  bx: number, by: number, bz: number, bw: number,
  t: number
): void {
  let dot = ax * bx + ay * by + az * bz + aw * bw
  if (dot < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw
    dot = -dot
  }
  let s0: number
  let s1: number
  if (dot > 0.9995) {
    s0 = 1 - t
    s1 = t
  } else {
    const theta = Math.acos(dot > 1 ? 1 : dot)
    const invSin = 1 / Math.sin(theta)
    s0 = Math.sin((1 - t) * theta) * invSin
    s1 = Math.sin(t * theta) * invSin
  }
  const rx = s0 * ax + s1 * bx
  const ry = s0 * ay + s1 * by
  const rz = s0 * az + s1 * bz
  const rw = s0 * aw + s1 * bw
  const len = Math.hypot(rx, ry, rz, rw)
  if (len > 1e-8) {
    const inv = 1 / len
    out[outOff] = rx * inv
    out[outOff + 1] = ry * inv
    out[outOff + 2] = rz * inv
    out[outOff + 3] = rw * inv
  } else {
    out[outOff] = 0; out[outOff + 1] = 0; out[outOff + 2] = 0; out[outOff + 3] = 1
  }
}

/** Attach validated skeletal skinning data to an existing `Mesh`, returning a new `Mesh` descriptor sharing `data` and `colors`. */
export function attachSkin(
  mesh: Mesh,
  joints: Uint8Array<ArrayBuffer> | readonly number[],
  weights: Float32Array<ArrayBuffer> | readonly number[]
): Mesh {
  const expected = mesh.vertexCount * 4
  if (joints.length !== expected) {
    throw new RangeError(`Expected ${expected} joint indices for ${mesh.vertexCount} vertices, got ${joints.length}`)
  }
  if (weights.length !== expected) {
    throw new RangeError(`Expected ${expected} skin weights for ${mesh.vertexCount} vertices, got ${weights.length}`)
  }
  const jArr = joints instanceof Uint8Array ? new Uint8Array(joints) : Uint8Array.from(joints)
  const wArr = weights instanceof Float32Array ? new Float32Array(weights) : Float32Array.from(weights)
  for (let i = 0; i < expected; i += 4) {
    const w0 = Number.isFinite(wArr[i]) && wArr[i] > 0 ? wArr[i] : 0
    const w1 = Number.isFinite(wArr[i + 1]) && wArr[i + 1] > 0 ? wArr[i + 1] : 0
    const w2 = Number.isFinite(wArr[i + 2]) && wArr[i + 2] > 0 ? wArr[i + 2] : 0
    const w3 = Number.isFinite(wArr[i + 3]) && wArr[i + 3] > 0 ? wArr[i + 3] : 0
    const sum = w0 + w1 + w2 + w3
    if (sum > 1e-6) {
      const inv = 1 / sum
      wArr[i] = w0 * inv
      wArr[i + 1] = w1 * inv
      wArr[i + 2] = w2 * inv
      wArr[i + 3] = w3 * inv
    } else {
      wArr[i] = 0; wArr[i + 1] = 0; wArr[i + 2] = 0; wArr[i + 3] = 0
    }
  }
  const skin: SkinData = { joints: jArr, weights: wArr }
  return {
    data: mesh.data,
    ...(mesh.colors ? { colors: mesh.colors } : {}),
    ...(mesh.uvs ? { uvs: mesh.uvs } : {}),
    skin,
    vertexCount: mesh.vertexCount,
    radius: mesh.radius
  }
}

/** Build a validated `Skeleton` with topological evaluation order and inverse bind matrices. */
export function createSkeleton(input: CreateSkeletonInput): Skeleton {
  const count = input.joints.length
  if (count <= 0 || count > MAX_SKIN_BONES) {
    throw new RangeError(`Skeleton joint count must be between 1 and ${MAX_SKIN_BONES}, got ${count}`)
  }
  const jointNames: string[] = []
  const parents = new Int16Array(count)
  const restTranslations = new Float32Array(count * 3)
  const restRotations = new Float32Array(count * 4)
  const restScales = new Float32Array(count * 3)
  const jointIndexByName = new Map<string, number>()

  for (let i = 0; i < count; i++) {
    const j = input.joints[i]
    jointNames[i] = j.name
    if (!jointIndexByName.has(j.name)) jointIndexByName.set(j.name, i)
    if (!Number.isInteger(j.parent) || j.parent < -1 || j.parent >= count || j.parent === i) {
      throw new RangeError(`Invalid parent index ${j.parent} for joint ${i} (${j.name})`)
    }
    parents[i] = j.parent

    const t = j.translation
    restTranslations[i * 3] = t ? t[0] : 0
    restTranslations[i * 3 + 1] = t ? t[1] : 0
    restTranslations[i * 3 + 2] = t ? t[2] : 0

    const r = j.rotation
    const rx = r ? r[0] : 0, ry = r ? r[1] : 0, rz = r ? r[2] : 0, rw = r ? r[3] : 1
    const rLen = Math.hypot(rx, ry, rz, rw) || 1
    restRotations[i * 4] = rx / rLen
    restRotations[i * 4 + 1] = ry / rLen
    restRotations[i * 4 + 2] = rz / rLen
    restRotations[i * 4 + 3] = rw / rLen

    const s = j.scale
    restScales[i * 3] = s ? s[0] : 1
    restScales[i * 3 + 1] = s ? s[1] : 1
    restScales[i * 3 + 2] = s ? s[2] : 1
  }

  // Compute topological evaluation order (parents before children) and detect cycles.
  const evalOrder = new Int16Array(count)
  const state = new Uint8Array(count) // 0 = unvisited, 1 = visiting, 2 = visited
  let cursor = 0
  const visit = (idx: number) => {
    if (state[idx] === 2) return
    if (state[idx] === 1) throw new RangeError(`Cyclic parent hierarchy detected at joint ${idx} (${jointNames[idx]})`)
    state[idx] = 1
    const p = parents[idx]
    if (p >= 0) visit(p)
    state[idx] = 2
    evalOrder[cursor++] = idx
  }
  for (let i = 0; i < count; i++) visit(i)

  const inverseBindMatrices = new Float32Array(count * 16)
  if (input.inverseBindMatrices) {
    if (input.inverseBindMatrices.length !== count * 16) {
      throw new RangeError(`Expected ${count * 16} floats for inverseBindMatrices, got ${input.inverseBindMatrices.length}`)
    }
    inverseBindMatrices.set(input.inverseBindMatrices)
  } else {
    // Compute rest bind-pose world matrices and invert each one.
    const restWorlds = new Float32Array(count * 16)
    const localMat = new Float32Array(16)
    const single = new Float32Array(16)
    for (let k = 0; k < count; k++) {
      const i = evalOrder[k]
      const i3 = i * 3, i4 = i * 4, i16 = i * 16
      mat4FromTrsInto(
        localMat, 0,
        restTranslations[i3], restTranslations[i3 + 1], restTranslations[i3 + 2],
        restRotations[i4], restRotations[i4 + 1], restRotations[i4 + 2], restRotations[i4 + 3],
        restScales[i3], restScales[i3 + 1], restScales[i3 + 2]
      )
      const p = parents[i]
      if (p >= 0) {
        mat4MulInto(restWorlds, i16, restWorlds, p * 16, localMat, 0)
      } else {
        restWorlds.set(localMat, i16)
      }
      single.set(restWorlds.subarray(i16, i16 + 16))
      const inv = invertMatrix(single)
      if (!inv) throw new RangeError(`Singular rest bind matrix for joint ${i} (${jointNames[i]})`)
      inverseBindMatrices.set(inv, i16)
    }
  }

  return {
    name: input.name ?? 'Skeleton',
    jointCount: count,
    jointNames,
    parents,
    evalOrder,
    restTranslations,
    restRotations,
    restScales,
    inverseBindMatrices,
    jointIndexByName
  }
}

function wrapTime(time: number, duration: number, loop: boolean): number {
  if (!(duration > 0) || !Number.isFinite(time)) return 0
  if (!loop) return time <= 0 ? 0 : (time >= duration ? duration : time)
  const mod = time % duration
  return mod < 0 ? mod + duration : mod
}

function sampleClipInto(
  clip: SkeletalClip,
  time: number,
  loop: boolean,
  jointCount: number,
  outTrans: Float32Array,
  outRot: Float32Array,
  outScale: Float32Array
): void {
  const t = wrapTime(time, clip.duration, loop)
  const tracks = clip.tracks
  for (let ti = 0; ti < tracks.length; ti++) {
    const track = tracks[ti]
    const ji = track.jointIndex
    if (ji < 0 || ji >= jointCount) continue
    const times = track.times
    const values = track.values
    const keyCount = times.length
    if (keyCount === 0) continue

    let k0 = 0
    let k1 = 0
    let alpha = 0
    if (keyCount > 1) {
      if (t <= times[0]) {
        k0 = 0; k1 = 0; alpha = 0
      } else if (t >= times[keyCount - 1]) {
        k0 = keyCount - 1; k1 = k0; alpha = 0
      } else {
        // Binary search for largest k0 with times[k0] <= t
        let lo = 0
        let hi = keyCount - 1
        while (lo + 1 < hi) {
          const mid = (lo + hi) >>> 1
          if (times[mid] <= t) lo = mid
          else hi = mid
        }
        k0 = lo
        k1 = hi
        if (track.interpolation === 'STEP') {
          alpha = 0
        } else {
          const span = times[k1] - times[k0]
          alpha = span > 1e-8 ? (t - times[k0]) / span : 0
        }
      }
    }

    if (track.path === 'translation') {
      const dst = ji * 3
      const s0 = k0 * 3
      if (alpha === 0 || k0 === k1) {
        outTrans[dst] = values[s0]
        outTrans[dst + 1] = values[s0 + 1]
        outTrans[dst + 2] = values[s0 + 2]
      } else {
        const s1 = k1 * 3
        const inv = 1 - alpha
        outTrans[dst] = values[s0] * inv + values[s1] * alpha
        outTrans[dst + 1] = values[s0 + 1] * inv + values[s1 + 1] * alpha
        outTrans[dst + 2] = values[s0 + 2] * inv + values[s1 + 2] * alpha
      }
    } else if (track.path === 'scale') {
      const dst = ji * 3
      const s0 = k0 * 3
      if (alpha === 0 || k0 === k1) {
        outScale[dst] = values[s0]
        outScale[dst + 1] = values[s0 + 1]
        outScale[dst + 2] = values[s0 + 2]
      } else {
        const s1 = k1 * 3
        const inv = 1 - alpha
        outScale[dst] = values[s0] * inv + values[s1] * alpha
        outScale[dst + 1] = values[s0 + 1] * inv + values[s1 + 1] * alpha
        outScale[dst + 2] = values[s0 + 2] * inv + values[s1 + 2] * alpha
      }
    } else {
      const dst = ji * 4
      const s0 = k0 * 4
      if (alpha === 0 || k0 === k1) {
        const rx = values[s0], ry = values[s0 + 1], rz = values[s0 + 2], rw = values[s0 + 3]
        const len = Math.hypot(rx, ry, rz, rw) || 1
        outRot[dst] = rx / len
        outRot[dst + 1] = ry / len
        outRot[dst + 2] = rz / len
        outRot[dst + 3] = rw / len
      } else {
        const s1 = k1 * 4
        slerpQuatInto(
          outRot, dst,
          values[s0], values[s0 + 1], values[s0 + 2], values[s0 + 3],
          values[s1], values[s1 + 1], values[s1 + 2], values[s1 + 3],
          alpha
        )
      }
    }
  }
}

/** Create a zero-allocation skeletal animator that evaluates clips and crossfades into reusable matrix palettes. */
export function createSkeletalAnimator(skeleton: Skeleton): SkeletalAnimator {
  const count = skeleton.jointCount
  const localTranslations = new Float32Array(count * 3)
  const localRotations = new Float32Array(count * 4)
  const localScales = new Float32Array(count * 3)
  const blendTranslations = new Float32Array(count * 3)
  const blendRotations = new Float32Array(count * 4)
  const blendScales = new Float32Array(count * 3)
  const worldMatrices = new Float32Array(count * 16)
  const jointMatrices = new Float32Array(count * 16)
  const localMat = new Float32Array(16)

  const {
    parents, evalOrder, restTranslations, restRotations, restScales, inverseBindMatrices
  } = skeleton

  function resetToRestPose(): void {
    localTranslations.set(restTranslations)
    localRotations.set(restRotations)
    localScales.set(restScales)
  }

  function computeMatrices(): Float32Array<ArrayBuffer> {
    for (let k = 0; k < count; k++) {
      const i = evalOrder[k]
      const i3 = i * 3, i4 = i * 4, i16 = i * 16
      mat4FromTrsInto(
        localMat, 0,
        localTranslations[i3], localTranslations[i3 + 1], localTranslations[i3 + 2],
        localRotations[i4], localRotations[i4 + 1], localRotations[i4 + 2], localRotations[i4 + 3],
        localScales[i3], localScales[i3 + 1], localScales[i3 + 2]
      )
      const p = parents[i]
      if (p >= 0) {
        mat4MulInto(worldMatrices, i16, worldMatrices, p * 16, localMat, 0)
      } else {
        for (let m = 0; m < 16; m++) worldMatrices[i16 + m] = localMat[m]
      }
      mat4MulInto(jointMatrices, i16, worldMatrices, i16, inverseBindMatrices, i16)
    }
    return jointMatrices
  }

  function evaluate(clip: SkeletalClip | null, time: number, options?: SkeletalPoseOptions): Float32Array<ArrayBuffer> {
    resetToRestPose()
    if (clip) {
      sampleClipInto(clip, time, options?.loop ?? true, count, localTranslations, localRotations, localScales)
    }
    return computeMatrices()
  }

  function crossfade(
    fromClip: SkeletalClip | null,
    fromTime: number,
    toClip: SkeletalClip | null,
    toTime: number,
    weight: number,
    options?: SkeletalPoseOptions
  ): Float32Array<ArrayBuffer> {
    const w = weight <= 0 ? 0 : (weight >= 1 ? 1 : weight)
    if (w <= 0) return evaluate(fromClip, fromTime, options)
    if (w >= 1) return evaluate(toClip, toTime, options)
    const loop = options?.loop ?? true

    resetToRestPose()
    if (fromClip) {
      sampleClipInto(fromClip, fromTime, loop, count, localTranslations, localRotations, localScales)
    }

    blendTranslations.set(restTranslations)
    blendRotations.set(restRotations)
    blendScales.set(restScales)
    if (toClip) {
      sampleClipInto(toClip, toTime, loop, count, blendTranslations, blendRotations, blendScales)
    }

    const invW = 1 - w
    for (let i = 0; i < count; i++) {
      const i3 = i * 3, i4 = i * 4
      localTranslations[i3] = localTranslations[i3] * invW + blendTranslations[i3] * w
      localTranslations[i3 + 1] = localTranslations[i3 + 1] * invW + blendTranslations[i3 + 1] * w
      localTranslations[i3 + 2] = localTranslations[i3 + 2] * invW + blendTranslations[i3 + 2] * w

      localScales[i3] = localScales[i3] * invW + blendScales[i3] * w
      localScales[i3 + 1] = localScales[i3 + 1] * invW + blendScales[i3 + 1] * w
      localScales[i3 + 2] = localScales[i3 + 2] * invW + blendScales[i3 + 2] * w

      slerpQuatInto(
        localRotations, i4,
        localRotations[i4], localRotations[i4 + 1], localRotations[i4 + 2], localRotations[i4 + 3],
        blendRotations[i4], blendRotations[i4 + 1], blendRotations[i4 + 2], blendRotations[i4 + 3],
        w
      )
    }
    return computeMatrices()
  }

  // Initialize to rest pose matrices so jointMatrices are valid immediately after creation.
  resetToRestPose()
  computeMatrices()

  return {
    skeleton,
    jointMatrices,
    worldMatrices,
    localTranslations,
    localRotations,
    localScales,
    resetToRestPose,
    evaluate,
    crossfade,
    computeMatrices
  }
}

/**
 * Retrieve the column-major world matrix of a named or indexed bone socket,
 * optionally multiplied on the left by `rootWorldMatrix` (e.g., the character's world transform).
 * Pass `out` for zero allocations.
 */
export function getBoneWorldMatrix(
  animator: SkeletalAnimator,
  boneNameOrIndex: string | number,
  rootWorldMatrix?: Matrix | null,
  out: Matrix = new Float32Array(16)
): Matrix {
  const index = typeof boneNameOrIndex === 'number'
    ? boneNameOrIndex
    : animator.skeleton.jointIndexByName.get(boneNameOrIndex)
  if (index === undefined || !Number.isInteger(index) || index < 0 || index >= animator.skeleton.jointCount) {
    throw new RangeError(`Unknown skeleton bone: ${String(boneNameOrIndex)}`)
  }
  const off = index * 16
  if (rootWorldMatrix) {
    mat4MulInto(out, 0, rootWorldMatrix, 0, animator.worldMatrices, off)
  } else {
    for (let i = 0; i < 16; i++) out[i] = animator.worldMatrices[off + i]
  }
  return out
}

/**
 * Linear-blend-skin a mesh's positions and normals on the CPU into `outData` (interleaved `[px,py,pz,nx,ny,nz]`).
 * Matches the WebGPU and WebGL 2 skinning shaders exactly. Zero allocations when `outData` is reused.
 */
export function skinMeshCpu(
  mesh: Mesh,
  jointMatrices: Float32Array,
  outData: Float32Array<ArrayBuffer> = new Float32Array(mesh.data.length)
): Float32Array<ArrayBuffer> {
  const src = mesh.data
  const skin = mesh.skin
  const vCount = mesh.vertexCount
  if (!skin || jointMatrices.length < 16) {
    outData.set(src)
    return outData
  }
  const joints = skin.joints
  const weights = skin.weights
  const maxBone = (jointMatrices.length >>> 4) - 1

  for (let v = 0; v < vCount; v++) {
    const vb = v * 6
    const sb = v * 4
    const w0 = weights[sb], w1 = weights[sb + 1], w2 = weights[sb + 2], w3 = weights[sb + 3]
    const wSum = w0 + w1 + w2 + w3
    const px = src[vb], py = src[vb + 1], pz = src[vb + 2]
    const nx = src[vb + 3], ny = src[vb + 4], nz = src[vb + 5]
    if (wSum <= 1e-5) {
      outData[vb] = px; outData[vb + 1] = py; outData[vb + 2] = pz
      outData[vb + 3] = nx; outData[vb + 4] = ny; outData[vb + 5] = nz
      continue
    }

    const j0 = (joints[sb] > maxBone ? maxBone : joints[sb]) << 4
    const j1 = (joints[sb + 1] > maxBone ? maxBone : joints[sb + 1]) << 4
    const j2 = (joints[sb + 2] > maxBone ? maxBone : joints[sb + 2]) << 4
    const j3 = (joints[sb + 3] > maxBone ? maxBone : joints[sb + 3]) << 4

    // Column-major blended 4×4 matrix (only rows 0..2 are needed for affine transforms)
    const m00 = jointMatrices[j0] * w0 + jointMatrices[j1] * w1 + jointMatrices[j2] * w2 + jointMatrices[j3] * w3
    const m01 = jointMatrices[j0 + 1] * w0 + jointMatrices[j1 + 1] * w1 + jointMatrices[j2 + 1] * w2 + jointMatrices[j3 + 1] * w3
    const m02 = jointMatrices[j0 + 2] * w0 + jointMatrices[j1 + 2] * w1 + jointMatrices[j2 + 2] * w2 + jointMatrices[j3 + 2] * w3

    const m10 = jointMatrices[j0 + 4] * w0 + jointMatrices[j1 + 4] * w1 + jointMatrices[j2 + 4] * w2 + jointMatrices[j3 + 4] * w3
    const m11 = jointMatrices[j0 + 5] * w0 + jointMatrices[j1 + 5] * w1 + jointMatrices[j2 + 5] * w2 + jointMatrices[j3 + 5] * w3
    const m12 = jointMatrices[j0 + 6] * w0 + jointMatrices[j1 + 6] * w1 + jointMatrices[j2 + 6] * w2 + jointMatrices[j3 + 6] * w3

    const m20 = jointMatrices[j0 + 8] * w0 + jointMatrices[j1 + 8] * w1 + jointMatrices[j2 + 8] * w2 + jointMatrices[j3 + 8] * w3
    const m21 = jointMatrices[j0 + 9] * w0 + jointMatrices[j1 + 9] * w1 + jointMatrices[j2 + 9] * w2 + jointMatrices[j3 + 9] * w3
    const m22 = jointMatrices[j0 + 10] * w0 + jointMatrices[j1 + 10] * w1 + jointMatrices[j2 + 10] * w2 + jointMatrices[j3 + 10] * w3

    const m30 = jointMatrices[j0 + 12] * w0 + jointMatrices[j1 + 12] * w1 + jointMatrices[j2 + 12] * w2 + jointMatrices[j3 + 12] * w3
    const m31 = jointMatrices[j0 + 13] * w0 + jointMatrices[j1 + 13] * w1 + jointMatrices[j2 + 13] * w2 + jointMatrices[j3 + 13] * w3
    const m32 = jointMatrices[j0 + 14] * w0 + jointMatrices[j1 + 14] * w1 + jointMatrices[j2 + 14] * w2 + jointMatrices[j3 + 14] * w3

    outData[vb] = m00 * px + m10 * py + m20 * pz + m30
    outData[vb + 1] = m01 * px + m11 * py + m21 * pz + m31
    outData[vb + 2] = m02 * px + m12 * py + m22 * pz + m32

    const rnx = m00 * nx + m10 * ny + m20 * nz
    const rny = m01 * nx + m11 * ny + m21 * nz
    const rnz = m02 * nx + m12 * ny + m22 * nz
    const nLen = Math.hypot(rnx, rny, rnz)
    if (nLen > 1e-5) {
      const inv = 1 / nLen
      outData[vb + 3] = rnx * inv
      outData[vb + 4] = rny * inv
      outData[vb + 5] = rnz * inv
    } else {
      outData[vb + 3] = nx
      outData[vb + 4] = ny
      outData[vb + 5] = nz
    }
  }
  return outData
}

/** Pack a mesh's per-vertex skin data (`uint8x4` joints + `float32x4` weights, 20 bytes/vertex) for GPU vertex buffers. */
export function packSkinVertices(skin: SkinData, vertexCount: number): ArrayBuffer {
  const bytes = vertexCount * 20
  const buffer = new ArrayBuffer(bytes)
  const u8 = new Uint8Array(buffer)
  const f32 = new Float32Array(buffer)
  const joints = skin.joints
  const weights = skin.weights
  for (let v = 0; v < vertexCount; v++) {
    const sb = v * 4
    const byteOff = v * 20
    u8[byteOff] = joints[sb]
    u8[byteOff + 1] = joints[sb + 1]
    u8[byteOff + 2] = joints[sb + 2]
    u8[byteOff + 3] = joints[sb + 3]
    const fOff = (byteOff >>> 2) + 1
    f32[fOff] = weights[sb]
    f32[fOff + 1] = weights[sb + 1]
    f32[fOff + 2] = weights[sb + 2]
    f32[fOff + 3] = weights[sb + 3]
  }
  return buffer
}
