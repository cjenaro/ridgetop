import { multiply, perspective, view, worldToScreen } from 'ridgetop'
import type { Matrix, Vec3 } from 'ridgetop'
import { computeDioramaCameraVectors, worldMapNormToDiorama } from '../world-map-3d.ts'
import type { WorldMap3DCamera } from '../world-map-3d.ts'
import { TILE_SIZE, facingVector, gridToWorld, vectorToFacing } from '../types.ts'
import type { BattleState, BattleUnit, FacingDir } from '../types.ts'

export const CAMERA_QUARTER_TURN = Math.PI / 2

export const CAMERA_FULL_TURN = Math.PI * 2

export const CAMERA_YAW_SMOOTH_SPEED = 14

/** Normalize any yaw angle (radians) into the canonical [-PI, PI) range. */
export function normalizeCameraYaw(rad: number): number {
  if (!Number.isFinite(rad)) return 0
  const wrapped = rad - CAMERA_FULL_TURN * Math.floor((rad + Math.PI) / CAMERA_FULL_TURN)
  return Object.is(wrapped, -0) ? 0 : wrapped
}

/** Signed shortest-arc angular difference from `from` to `to` in [-PI, PI). */
export function shortestYawDelta(from: number, to: number): number {
  return normalizeCameraYaw(to - from)
}

/**
 * Snap `currentTargetYaw` to the nearest 90-degree cardinal multiple and step by `steps * (PI / 2)`.
 * Keeps the continuous turn direction intact across rapid multi-snaps; normalize via `normalizeCameraYaw` for display.
 */
export function snapYawStep(currentTargetYaw: number, steps: number): number {
  const safeYaw = Number.isFinite(currentTargetYaw) ? currentTargetYaw : 0
  const deltaSteps = Number.isFinite(steps) ? Math.trunc(steps) : 0
  const nearestCardinal = Math.round(safeYaw / CAMERA_QUARTER_TURN) * CAMERA_QUARTER_TURN
  const next = nearestCardinal + deltaSteps * CAMERA_QUARTER_TURN
  return Object.is(next, -0) ? 0 : next
}

/** Framerate-independent exponential ease from `current` toward `target`. */
export function stepCameraYaw(current: number, target: number, dt: number, speed = CAMERA_YAW_SMOOTH_SPEED): number {
  if (!Number.isFinite(dt) || dt <= 0) return current
  const delta = target - current
  if (Math.abs(delta) < 1e-4) return target
  const alpha = 1 - Math.exp(-speed * dt)
  return current + delta * alpha
}

/** Convert screen-aligned horizontal pan deltas (right, down) into world XZ pan deltas at `yaw`. */
export function cameraRelativePanDelta(right: number, down: number, yaw: number): readonly [number, number] {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return [right * c + down * s, -right * s + down * c]
}

/** Nearest cardinal compass heading ('N' | 'W' | 'S' | 'E') the battle camera is facing. */
export function cameraCardinalHeading(yaw: number): 'N' | 'W' | 'S' | 'E' {
  const q = ((Math.round(normalizeCameraYaw(yaw) / CAMERA_QUARTER_TURN) % 4) + 4) % 4
  if (q === 1) return 'W'
  if (q === 2) return 'S'
  if (q === 3) return 'E'
  return 'N'
}

/** Map screen-aligned directional input (right, down) to a world cardinal FacingDir at camera `yaw`. */
export function cameraAlignedFacing(right: number, down: number, yaw: number): FacingDir {
  const [worldDx, worldDz] = cameraRelativePanDelta(right, down, yaw)
  return vectorToFacing(worldDx, worldDz, 'n')
}

/**
 * World-space anchor for one of the 4 on-board Wait-to-Face directional arrows around `unit`,
 * respecting multi-tier terrain elevation, tall cliffs/pillars, chasms, and board edges.
 */
export function facingPickerAnchor(
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'>,
  unit: Pick<BattleUnit, 'col' | 'row' | 'x' | 'y' | 'z'>,
  dir: FacingDir
): Vec3 {
  const [dc, dr] = facingVector(dir)
  const nc = unit.col + dc
  const nr = unit.row + dr
  const inBounds = nc >= 0 && nc < battle.cols && nr >= 0 && nr < battle.rows
  const neighbor = inBounds ? battle.cells[nr]?.[nc] : undefined
  const dist = TILE_SIZE * 0.92
  const wx = unit.x + dc * dist
  const wz = unit.z + dr * dist
  let wy = unit.y
  if (neighbor && neighbor.terrain !== 'void') {
    wy = Math.max(neighbor.elevation, unit.y - 0.45)
  }
  return [wx, wy + 0.08, wz]
}

export function wrapAngle(a: number): number {
  return normalizeCameraYaw(a)
}

export function intersectRayAABB(
  origin: Vec3,
  dir: Vec3,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number
): number | null {
  let tMin = 0
  let tMax = Infinity

  const axes: readonly (readonly [number, number, number, number])[] = [
    [origin[0], dir[0], minX, maxX],
    [origin[1], dir[1], minY, maxY],
    [origin[2], dir[2], minZ, maxZ]
  ]
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null
      continue
    }
    const inv = 1 / d
    let t1 = (lo - o) * inv
    let t2 = (hi - o) * inv
    if (t1 > t2) {
      const tmp = t1
      t1 = t2
      t2 = tmp
    }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return null
  }
  return tMin >= 0 ? tMin : null
}

/** Exact multi-height ray vs tile-AABB picking across height levels 0..4 (skips void chasms). */
export function pickCellFromRay(
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'>,
  origin: Vec3,
  direction: Vec3
): { col: number; row: number } | null {
  const half = TILE_SIZE * 0.5
  let bestT = Infinity
  let bestCell: { col: number; row: number } | null = null

  for (let row = 0; row < battle.rows; row++) {
    const line = battle.cells[row]
    if (!line) continue
    for (let col = 0; col < battle.cols; col++) {
      const cell = line[col]
      if (!cell || cell.terrain === 'void') continue
      const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
      const minY = Math.min(-0.35, wy - 0.35)
      const maxY = cell.terrain === 'cracked_pillar' ? wy + 1.15 : cell.terrain === 'barricade' ? wy + 0.85 : wy
      const t = intersectRayAABB(origin, direction, wx - half, minY, wz - half, wx + half, maxY, wz + half)
      if (t !== null && t < bestT) {
        bestT = t
        bestCell = { col, row }
      }
    }
  }
  return bestCell
}

/** Compute the exact perspective * view matrix used by the 3D World Map diorama. */
export function computeWorldMapProjectionMatrix(
  dioramaCam: WorldMap3DCamera,
  viewportW: number,
  viewportH: number
): Matrix {
  const aspect = Math.max(0.32, viewportW / Math.max(1, viewportH))
  const { eye, target, fov } = computeDioramaCameraVectors(dioramaCam, aspect)
  return multiply(perspective(fov, aspect, 0.5, 240), view(eye, target))
}

/**
 * Project normalized World Map coordinates (`normX`, `normY` in [0..1]) through the live
 * 3D diorama camera onto viewport screen coordinates using `worldToScreen`.
 */
export function projectWorldMapPoint(
  normX: number,
  normY: number,
  dioramaCam: WorldMap3DCamera,
  viewportW: number,
  viewportH: number,
  yOffset = 0.52
): { x: number; y: number; depth: number } | null {
  const [wx, wy, wz] = worldMapNormToDiorama(normX, normY)
  const mat = computeWorldMapProjectionMatrix(dioramaCam, viewportW, viewportH)
  return worldToScreen(mat, wx, Math.max(0.22, wy) + yOffset, wz, viewportW, viewportH, 0.12)
}
