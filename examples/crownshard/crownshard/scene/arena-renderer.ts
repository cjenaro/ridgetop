import { multiply, perspective, quaternionFromEuler, renderRig, view, worldToScreen } from 'ridgetop'
import type { Color, InstanceBatch, Matrix, PointLight, RenderStats, Vec3 } from 'ridgetop'
import {
  BIOME_STYLES,
  ENEMY_RIGS,
  buildStaticBoardBatches,
  collarRing,
  crystalMesh,
  flatRing,
  resolveHeroRig,
  tileQuad
} from '../art.ts'
import { idleClipFor, idleRateFor, stanceOffsetFor } from '../animations.ts'
import { computeWeatherLighting } from '../weather.ts'
import type { ShiftedBattleLighting } from '../weather.ts'
import { getArenaUnit, getProjectedTelegraphs } from '../arena-sim.ts'
import type {
  ArenaActionPreview,
  ArenaProjectedTelegraph,
  ArenaShard,
  ArenaState,
  ArenaUnit
} from '../arena-sim.ts'
import { FACING_DIRS, TILE_SIZE, facingToYaw, facingVector, gridToWorld } from '../types.ts'
import type { FacingDir, GridCoord } from '../types.ts'
import { normalizeCameraYaw, stepCameraYaw, wrapAngle } from './camera-math.ts'
import { computeCameraPanBounds } from './battle-renderer.ts'
import {
  C_ACTIVE_RING,
  C_ALLY_RING,
  C_ATTACK_MARK,
  C_ATTACK_TILE,
  C_DISPLACE_HAZARD,
  C_DISPLACE_PUSH,
  C_DISPLACE_SWAP,
  C_ENEMY_RING,
  C_FACING_ALLY,
  C_FACING_ENEMY,
  C_FROST,
  C_HOVER_BORDER,
  C_HOVER_TILE,
  C_ICE_SHEEN,
  C_MOVE_BORDER,
  C_MOVE_TILE,
  C_STAR3_HALO,
  facingArrowMesh,
  facingChevronMesh,
  tileCornersMesh,
  tileCrossMesh,
  tileDiamondMesh,
  tileDotMesh,
  tileFrameMesh,
  tileHazardHatchMesh
} from './mesh-bank.ts'
import type { SceneSharedState } from './mesh-bank.ts'
import { fillAdditive, getFx } from './unit-vfx.ts'

export interface ArenaRenderOptions {
  readonly hoveredCell: GridCoord | null
  readonly selectedHeroId: string | null
  readonly moveTiles: readonly GridCoord[]
  readonly targetTiles: readonly GridCoord[]
  readonly preview: ArenaActionPreview | null
  readonly pendingDirOrigin?: GridCoord | null
  readonly framingRect?: ArenaFramingRect
}

export interface ArenaFramingRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

function frameArenaMatrix(
  matrix: Matrix,
  arena: ArenaState,
  width: number,
  height: number,
  band: ArenaFramingRect
): Matrix {
  const half = TILE_SIZE * 0.5
  const topLift = 2.35
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const addCell = (col: number, row: number): boolean => {
    const cell = arena.cells[row]?.[col]
    if (!cell) return true
    const elev = cell.terrain === 'void' ? 0 : cell.elevation
    const [cx, , cz] = gridToWorld(col, row, elev, arena.cols, arena.rows)
    for (const dx of [-half, half]) {
      for (const dz of [-half, half]) {
        for (const lift of [0, topLift]) {
          const pt = worldToScreen(matrix, cx + dx, elev + lift, cz + dz, width, height, 10)
          if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false
          minX = Math.min(minX, pt.x)
          maxX = Math.max(maxX, pt.x)
          minY = Math.min(minY, pt.y)
          maxY = Math.max(maxY, pt.y)
        }
      }
    }
    return true
  }
  for (let col = 0; col < arena.cols; col += 1) {
    if (!addCell(col, 0)) return matrix
    if (arena.rows > 1 && !addCell(col, arena.rows - 1)) return matrix
  }
  for (let row = 0; row < arena.rows; row += 1) {
    if (!addCell(0, row)) return matrix
    if (arena.cols > 1 && !addCell(arena.cols - 1, row)) return matrix
  }
  const srcW = maxX - minX
  const srcH = maxY - minY
  if (!(srcW > 1 && srcH > 1 && Number.isFinite(srcW) && Number.isFinite(srcH))) return matrix
  const pad = 6
  const innerX = band.x + pad
  const innerY = band.y + pad
  const innerW = Math.max(1, band.width - pad * 2)
  const innerH = Math.max(1, band.height - pad * 2)
  const scale = Math.min(innerW / srcW, innerH / srcH)
  const rawCx = (minX + maxX) * 0.5
  const rawCy = (minY + maxY) * 0.5
  const targetCx = innerX + innerW * 0.5
  const targetCy = innerY + innerH * 0.5
  const tx = 2 * targetCx / width - 1 + scale * (1 - 2 * rawCx / width)
  const ty = 1 - 2 * targetCy / height - scale * (1 - 2 * rawCy / height)
  const out: Matrix = new Float32Array(16)
  for (let col = 0; col < 4; col += 1) {
    const i = col * 4
    const wRow = matrix[i + 3]
    out[i] = scale * matrix[i] + tx * wRow
    out[i + 1] = scale * matrix[i + 1] + ty * wRow
    out[i + 2] = matrix[i + 2]
    out[i + 3] = wRow
  }
  return out
}

// =========================================================================
// ARENA PALETTE (CRISP, HIGH-CONTRAST, COLORBLIND-DISTINGUISHABLE)
// =========================================================================

const C_PRISM_CORE: Color = [0.34, 0.94, 1.0, 1.0]
const C_PRISM_HALO: Color = [0.46, 0.96, 1.0, 0.54]
const C_PRISM_GOLD: Color = [1.0, 0.88, 0.36, 0.98]
const C_PRISM_RING: Color = [0.30, 0.92, 1.0, 0.92]
const C_PRISM_ARROW: Color = [1.0, 0.92, 0.42, 0.98]
const C_PRISM_GHOST: Color = [0.42, 0.96, 1.0, 0.56]

const C_PULSE_CORE: Color = [1.0, 0.24, 0.28, 1.0]
const C_PULSE_AURA: Color = [1.0, 0.58, 0.18, 0.72]
const C_PULSE_RING: Color = [1.0, 0.34, 0.20, 0.96]
const C_PULSE_DIAMOND: Color = [1.0, 0.64, 0.20, 0.90]
const C_PULSE_GHOST: Color = [1.0, 0.42, 0.26, 0.56]

const C_TELEGRAPH_WASH: Color = [1.0, 0.22, 0.22, 0.28]
const C_TELEGRAPH_WASH_GHOST: Color = [1.0, 0.26, 0.24, 0.12]
const C_TELEGRAPH_HATCH: Color = [1.0, 0.52, 0.26, 0.68]
const C_TELEGRAPH_HATCH_GHOST: Color = [1.0, 0.52, 0.26, 0.24]
const C_TELEGRAPH_BEAM: Color = [1.0, 0.36, 0.24, 0.96]
const C_TELEGRAPH_BEAM_GHOST: Color = [1.0, 0.40, 0.28, 0.32]
const C_TELEGRAPH_HIT: Color = [1.0, 0.24, 0.28, 0.98]

const C_TELEGRAPH_FF_WASH: Color = [0.18, 0.92, 0.66, 0.34]
const C_TELEGRAPH_FF_HATCH: Color = [0.42, 1.0, 0.82, 0.84]
const C_TELEGRAPH_FF_BEAM: Color = [0.32, 1.0, 0.78, 0.98]

const C_TELEGRAPH_BEND: Color = [0.36, 0.98, 1.0, 0.98]
const C_TELEGRAPH_BEND_GOLD: Color = [1.0, 0.90, 0.40, 0.98]

const C_HERO_BEAM_PREVIEW: Color = [1.0, 0.88, 0.38, 0.96]
const C_HERO_BEAM_WASH: Color = [1.0, 0.84, 0.30, 0.26]

const C_DIR_ORIGIN_RING: Color = [1.0, 0.84, 0.24, 0.98]
const C_DIR_ORIGIN_ARROW: Color = [1.0, 0.92, 0.48, 0.92]
const C_ACTED_RING: Color = [0.48, 0.54, 0.66, 0.64]
const C_ACTED_FACING: Color = [0.58, 0.64, 0.76, 0.70]
const C_BLAST_WASH: Color = [1.0, 0.40, 0.16, 0.38]

const arenaClockByScene = new WeakMap<SceneSharedState, number>()

function stepArenaClock(ctx: SceneSharedState, dt: number): number {
  const prev = arenaClockByScene.get(ctx) ?? 0
  const next = prev + dt
  arenaClockByScene.set(ctx, next)
  return next
}

function tileWorldPos(arena: ArenaState, col: number, row: number): Vec3 | null {
  if (col < 0 || col >= arena.cols || row < 0 || row >= arena.rows) return null
  const cell = arena.cells[row]?.[col]
  if (!cell) return null
  const elev = cell.terrain === 'void' ? 0 : cell.elevation
  return gridToWorld(col, row, elev, arena.cols, arena.rows)
}

function ensureArenaBoard(ctx: SceneSharedState, arena: ArenaState): void {
  let terrainHash = 2166136261
  for (let r = 0; r < arena.rows; r++) {
    const row = arena.cells[r]
    if (!row) continue
    for (let c = 0; c < arena.cols; c++) {
      const cell = row[c]
      if (!cell) continue
      const t = cell.terrain
      for (let k = 0; k < t.length; k++) {
        terrainHash = Math.imul(terrainHash ^ t.charCodeAt(k), 16777619)
      }
      terrainHash = Math.imul(terrainHash ^ ((cell.heightLevel ?? 0) + 16), 16777619)
      terrainHash = Math.imul(terrainHash ^ 44, 16777619)
    }
  }
  const key = `arena:${arena.presetId}:${arena.biome}:${arena.cols}x${arena.rows}:${terrainHash >>> 0}`
  ctx.lastBoardCols = arena.cols
  ctx.lastBoardRows = arena.rows
  if (key === ctx.cachedBoardKey) return

  for (const b of ctx.boardBatches) ctx.renderer.release(b)
  const built = buildStaticBoardBatches(arena.biome, arena.cells)
  ctx.boardBatches = built.batches
  ctx.boardBraziers = built.brazierPositions
  ctx.cachedBoardKey = key
  ctx.appliedLightingKey = ''
}

function applyArenaLightingOnce(ctx: SceneSharedState, arena: ArenaState): ShiftedBattleLighting {
  const key = `arena:${arena.biome}:${ctx.cachedBoardKey}`
  if (key === ctx.appliedLightingKey && ctx.cachedBattleLighting) {
    return ctx.cachedBattleLighting
  }
  ctx.appliedLightingKey = key

  const style = BIOME_STYLES[arena.biome]
  const shifted = computeWeatherLighting(style, 'clear', 'day')
  ctx.cachedBattleLighting = shifted

  const skyTop: Vec3 = [
    Math.max(0.03, shifted.skyBounce[0] * 0.48),
    Math.max(0.04, shifted.skyBounce[1] * 0.52),
    Math.max(0.08, shifted.skyBounce[2] * 0.62)
  ]
  const useWeatherPost = ctx.battleShaders.configure('clear', 'day', skyTop, shifted.fog)
  ctx.renderer.setBackdrop?.(ctx.battleShaders.backdrop)
  ctx.renderer.setPostProcess?.(useWeatherPost ? ctx.battleShaders.post : null)

  const points: PointLight[] = []
  for (let i = 0; i < Math.min(4, ctx.boardBraziers.length); i++) {
    const baseIntensity =
      arena.biome === 'crypt' || arena.biome === 'volcano' || arena.biome === 'throne' || arena.biome === 'expanse'
        ? 1.18
        : arena.biome === 'aether'
          ? 0.96
          : arena.biome === 'dunes'
            ? 0.84
            : 0.72
    points.push({
      position: ctx.boardBraziers[i],
      color: [style.propGlow[0], style.propGlow[1], style.propGlow[2]],
      radius: 7.2,
      intensity: baseIntensity * shifted.pointIntensityMul
    })
  }

  const shadowScale = Math.max(1, arena.cols / 8, arena.rows / 6)
  ctx.renderer.setLighting({
    direction: shifted.lightDir,
    ambient: shifted.ambient,
    color: shifted.lightColor,
    skyColor: shifted.skyBounce,
    groundColor: shifted.groundBounce,
    rimColor: [style.propGlow[0], style.propGlow[1], style.propGlow[2]],
    rimStrength: shifted.rimStrength,
    fogColor: shifted.fog,
    fogNear: shifted.fogNear,
    fogFar: shifted.fogFar,
    points,
    shadows: {
      enabled: true,
      center: [0, 0, 0],
      extent: 12.5 * shadowScale,
      strength: shifted.shadowStrength,
      color: shifted.shadowTint
    }
  })
  ctx.shadows.setLighting(shifted.lightDir)
  return shifted
}

function renderBeamSegments(
  ctx: SceneSharedState,
  state: ArenaState,
  sourcePos: Vec3,
  cells: readonly GridCoord[],
  bends: readonly GridCoord[],
  beamCol: Color,
  time: number,
  ghost: boolean
): void {
  if (cells.length === 0) return

  // Build ordered key waypoints: source -> each bend -> final cell
  const waypoints: Vec3[] = [[sourcePos[0], sourcePos[1] + 0.42, sourcePos[2]]]
  for (const bend of bends) {
    const bp = tileWorldPos(state, bend.col, bend.row)
    if (bp) waypoints.push([bp[0], bp[1] + 0.42, bp[2]])
  }
  const lastCell = cells[cells.length - 1]
  const lastPos = tileWorldPos(state, lastCell.col, lastCell.row)
  if (lastPos) {
    const prev = waypoints[waypoints.length - 1]
    if (Math.hypot(lastPos[0] - prev[0], lastPos[2] - prev[2]) > 0.05) {
      waypoints.push([lastPos[0], lastPos[1] + 0.42, lastPos[2]])
    }
  }

  const flow = (time * (ghost ? 0.9 : 2.1)) % 1
  const blend = ghost ? 'alpha' : 'additive'
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i]
    const b = waypoints[i + 1]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const dist = Math.hypot(dx, dz)
    if (dist < 0.08) continue
    const yaw = Math.atan2(dx, dz)
    const beadCount = Math.max(3, Math.min(14, Math.round(dist * 2.4)))
    for (let k = 0; k < beadCount; k++) {
      const u = (k + flow) / beadCount
      if (u < 0.05 || u > 0.97) continue
      const bx = a[0] + dx * u
      const by = a[1] + dy * u
      const bz = a[2] + dz * u
      const size = ghost ? 0.055 : 0.085
      ctx.pool.add(
        crystalMesh,
        [bx, by, bz],
        [size, size, size * 2.3],
        quaternionFromEuler(Math.PI * 0.5, yaw, 0),
        beamCol,
        ghost ? 0.72 : 1.0,
        blend
      )
    }
  }
}

function renderTelegraphSet(
  ctx: SceneSharedState,
  refState: ArenaState,
  telegraphs: readonly ArenaProjectedTelegraph[],
  time: number,
  ghost: boolean,
  isProjectedPreview: boolean
): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * (isProjectedPreview ? 7.2 : 4.8))
  const yBase = isProjectedPreview ? 0.025 : 0.017

  for (const pt of telegraphs) {
    const source = getArenaUnit(refState, pt.unitId)
    if (!source || !source.alive || pt.trace.cells.length === 0) continue

    const hitUnit = pt.trace.hitUnitId ? getArenaUnit(refState, pt.trace.hitUnitId) : undefined
    const isFriendlyFire = Boolean(hitUnit && hitUnit.team === 'enemy')
    const hasBends = pt.trace.bends.length > 0

    const washCol = ghost
      ? C_TELEGRAPH_WASH_GHOST
      : isFriendlyFire
        ? C_TELEGRAPH_FF_WASH
        : C_TELEGRAPH_WASH
    const hatchCol = ghost
      ? C_TELEGRAPH_HATCH_GHOST
      : isFriendlyFire
        ? C_TELEGRAPH_FF_HATCH
        : C_TELEGRAPH_HATCH
    const beamCol = ghost
      ? C_TELEGRAPH_BEAM_GHOST
      : isFriendlyFire
        ? C_TELEGRAPH_FF_BEAM
        : hasBends && isProjectedPreview
          ? C_TELEGRAPH_BEND
          : C_TELEGRAPH_BEAM

    // Ground highlight tiles along trace.cells (skip void chasms so decals never float in empty air)
    for (const tc of pt.trace.cells) {
      const tCell = refState.cells[tc.row]?.[tc.col]
      if (!tCell || tCell.terrain === 'void') continue
      const pos = tileWorldPos(refState, tc.col, tc.row)
      if (!pos) continue
      const [wx, wy, wz] = pos
      ctx.pool.add(tileQuad, [wx, wy + yBase, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, washCol, 0.94, 'alpha')
      ctx.pool.add(
        tileHazardHatchMesh,
        [wx, wy + yBase + 0.004, wz],
        [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86],
        0,
        hatchCol,
        0.96,
        'alpha'
      )
      if (isProjectedPreview && (isFriendlyFire || hasBends)) {
        ctx.pool.add(
          tileFrameMesh,
          [wx, wy + yBase + 0.007, wz],
          [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90],
          0,
          beamCol,
          0.98,
          'additive'
        )
      }
    }

    // Floating 3D energy ray beads for line telegraphs (or lob arc for AoE)
    if (pt.telegraph.kind === 'line') {
      renderBeamSegments(ctx, refState, [source.x, source.y, source.z], pt.trace.cells, pt.trace.bends, beamCol, time, ghost)
    } else if (pt.telegraph.kind === 'aoe' && !ghost) {
      const targetCell = pt.trace.cells[0]
      const targetPos = tileWorldPos(refState, targetCell.col, targetCell.row)
      if (targetPos) {
        const dx = targetPos[0] - source.x
        const dz = targetPos[2] - source.z
        const dist = Math.hypot(dx, dz)
        if (dist > 0.2) {
          const peak = Math.min(2.1, 0.72 + dist * 0.24)
          const flow = (time * 1.3) % 1
          const beads = 7
          for (let i = 0; i < beads; i++) {
            const u = (i + flow) / beads
            if (u < 0.08 || u > 0.95) continue
            const bx = source.x + dx * u
            const bz = source.z + dz * u
            const by = (source.y + 0.95) + ((targetPos[1] + 0.35) - (source.y + 0.95)) * u + Math.sin(u * Math.PI) * peak
            const sz = 0.075 + Math.sin(u * Math.PI) * 0.045
            ctx.pool.add(crystalMesh, [bx, by, bz], [sz, sz, sz], time * 3.8 + i, beamCol, 1.0, 'additive')
          }
        }
      }
    }

    // Bright diamond/bend refraction markers on trace.bends
    if (!ghost) {
      for (const bend of pt.trace.bends) {
        const bp = tileWorldPos(refState, bend.col, bend.row)
        if (!bp) continue
        const [bx, by, bz] = bp
        const bendPulse = 1 + pulse * 0.14
        ctx.pool.add(
          tileDiamondMesh,
          [bx, by + yBase + 0.022, bz],
          [TILE_SIZE * 0.92 * bendPulse, 1, TILE_SIZE * 0.92 * bendPulse],
          0,
          isFriendlyFire ? C_TELEGRAPH_FF_BEAM : C_TELEGRAPH_BEND,
          1.0,
          'additive'
        )
        ctx.pool.add(
          flatRing,
          [bx, by + yBase + 0.026, bz],
          [0.64 * bendPulse, 1, 0.64 * bendPulse],
          time * 2.8,
          C_TELEGRAPH_BEND_GOLD,
          1.0,
          'additive'
        )
        ctx.pool.add(
          crystalMesh,
          [bx, by + 1.18 + Math.sin(time * 6.5) * 0.08, bz],
          [0.13, 0.22, 0.13],
          time * 4.2,
          isFriendlyFire ? C_TELEGRAPH_FF_BEAM : C_TELEGRAPH_BEND,
          1.0,
          'additive'
        )
      }
    }

    // Danger cross + pulsing ring on hitUnitId (or hitShardId) tile
    if (!ghost && (pt.trace.hitUnitId || pt.trace.hitShardId)) {
      const impactCell = pt.trace.cells[pt.trace.cells.length - 1]
      const ip = tileWorldPos(refState, impactCell.col, impactCell.row)
      if (ip) {
        const [ix, iy, iz] = ip
        const hitCol = isFriendlyFire ? C_TELEGRAPH_FF_BEAM : C_TELEGRAPH_HIT
        const ringR = 0.68 + pulse * 0.10
        ctx.pool.add(
          tileCrossMesh,
          [ix, iy + yBase + 0.024, iz],
          [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86],
          0,
          hitCol,
          0.98,
          'alpha'
        )
        ctx.pool.add(
          flatRing,
          [ix, iy + yBase + 0.028, iz],
          [ringR, 1, ringR],
          -time * 2.6,
          hitCol,
          1.0,
          'additive'
        )
      }
    }
  }
}

function renderShardModel(
  ctx: SceneSharedState,
  pos: Vec3,
  kind: ArenaShard['kind'],
  facing: FacingDir,
  phase: number,
  time: number,
  ghost: boolean
): void {
  const [wx, wy, wz] = pos
  const bob = Math.sin(time * 3.2 + phase) * 0.06
  const blend = ghost ? 'alpha' : 'opaque'

  if (kind === 'prism') {
    const coreCol = ghost ? C_PRISM_GHOST : C_PRISM_CORE
    // Base rings
    ctx.pool.add(flatRing, [wx, wy + 0.044, wz], [0.58, 1, 0.58], time * 0.9 + phase, C_PRISM_RING, 0.95, 'alpha')
    ctx.pool.add(flatRing, [wx, wy + 0.050, wz], [0.38, 1, 0.38], -time * 1.4, C_PRISM_GOLD, 0.98, 'additive')
    // Pedestal collar
    ctx.pool.add(collarRing, [wx, wy + 0.12, wz], [0.38, 0.14, 0.38], phase, C_PRISM_GOLD, ghost ? 0.65 : 0.45)
    // Tall faceted cyan Prism crystal + additive shimmer halo
    ctx.pool.add(
      crystalMesh,
      [wx, wy + 0.58 + bob, wz],
      [0.34, 0.78, 0.34],
      time * 1.15 + phase,
      coreCol,
      ghost ? 0.90 : 0.82,
      blend
    )
    if (!ghost) {
      ctx.pool.add(
        crystalMesh,
        [wx, wy + 0.58 + bob, wz],
        [0.44, 0.88, 0.44],
        -time * 0.85 + phase,
        C_PRISM_HALO,
        0.96,
        'additive'
      )
      ctx.pool.add(
        crystalMesh,
        [wx, wy + 1.06 + bob * 1.25, wz],
        [0.13, 0.19, 0.13],
        time * 2.6 + phase,
        C_PRISM_GOLD,
        1.0,
        'additive'
      )
    }

    // Crisp 3D facingArrowMesh pointing in shard.facing (ground + elevated pointer!)
    const yaw = facingToYaw(facing)
    const [dc, dr] = facingVector(facing)
    const arrowOffset = TILE_SIZE * 0.32
    ctx.pool.add(
      facingArrowMesh,
      [wx + dc * arrowOffset, wy + 0.062, wz + dr * arrowOffset],
      [0.98, 1, 0.98],
      yaw,
      C_PRISM_ARROW,
      0.98,
      'alpha'
    )
    ctx.pool.add(
      facingArrowMesh,
      [wx + dc * 0.42, wy + 0.60 + bob, wz + dr * 0.42],
      [0.64, 1, 0.64],
      yaw,
      C_PRISM_CORE,
      1.0,
      'additive'
    )
  } else {
    // Explosive Pulse Shard: glowing ruby/amber crystal + pulsing hazard ring
    const pulse = 0.5 + 0.5 * Math.sin(time * 6.2 + phase)
    const coreCol = ghost ? C_PULSE_GHOST : C_PULSE_CORE
    const hazardR = 0.58 + pulse * 0.12

    ctx.pool.add(
      tileDiamondMesh,
      [wx, wy + 0.042, wz],
      [TILE_SIZE * 0.68, 1, TILE_SIZE * 0.68],
      0,
      C_PULSE_DIAMOND,
      0.94,
      'alpha'
    )
    ctx.pool.add(
      flatRing,
      [wx, wy + 0.048, wz],
      [hazardR, 1, hazardR],
      time * 1.8 + phase,
      C_PULSE_RING,
      1.0,
      'additive'
    )
    ctx.pool.add(collarRing, [wx, wy + 0.11, wz], [0.40, 0.14, 0.40], phase, C_PULSE_DIAMOND, 0.65)
    ctx.pool.add(
      crystalMesh,
      [wx, wy + 0.50 + bob * 0.7, wz],
      [0.44 + pulse * 0.05, 0.64 + pulse * 0.06, 0.44 + pulse * 0.05],
      time * 2.1 + phase,
      coreCol,
      0.92,
      blend
    )
    if (!ghost) {
      ctx.pool.add(
        crystalMesh,
        [wx, wy + 0.52 + bob * 0.7, wz],
        [0.56 + pulse * 0.08, 0.76 + pulse * 0.05, 0.56 + pulse * 0.08],
        -time * 1.65 + phase,
        C_PULSE_AURA,
        1.0,
        'additive'
      )
    }
  }
}

function renderDisplacementTrail(
  ctx: SceneSharedState,
  fromPos: Vec3,
  toPos: Vec3,
  col: Color,
  time: number,
  isHazard: boolean
): void {
  const dx = toPos[0] - fromPos[0]
  const dz = toPos[2] - fromPos[2]
  const dist = Math.hypot(dx, dz)
  const landR = 0.64 + Math.sin(time * 7.2) * 0.07

  if (dist > 0.12) {
    const yaw = Math.atan2(dx, dz)
    const beads = Math.max(4, Math.min(10, Math.round(dist * 2.8)))
    const flow = (time * 2.0) % 1
    for (let i = 0; i < beads; i++) {
      const u = (i + flow) / beads
      if (u < 0.08 || u > 0.96) continue
      const bx = fromPos[0] + dx * u
      const bz = fromPos[2] + dz * u
      const by = (fromPos[1] + 0.22) + ((toPos[1] + 0.22) - (fromPos[1] + 0.22)) * u + Math.sin(u * Math.PI) * 0.22
      ctx.pool.add(facingChevronMesh, [bx, by, bz], [0.56, 1, 0.56], yaw, col, 1.0, 'additive')
    }
    ctx.pool.add(facingChevronMesh, [toPos[0], toPos[1] + 0.068, toPos[2]], [0.92, 1, 0.92], yaw, col, 1.0, 'additive')
  }

  ctx.pool.add(flatRing, [toPos[0], toPos[1] + 0.062, toPos[2]], [landR, 1, landR], time * 2.4, col, 1.0, 'additive')
  if (isHazard) {
    ctx.pool.add(
      tileCrossMesh,
      [toPos[0], toPos[1] + 0.070, toPos[2]],
      [TILE_SIZE * 0.80, 1, TILE_SIZE * 0.80],
      0,
      col,
      0.98,
      'additive'
    )
  }
}

function renderArenaUnit(
  ctx: SceneSharedState,
  unit: ArenaUnit,
  dt: number,
  time: number,
  isSelected: boolean
): void {
  const fx = getFx(ctx, `arena_${unit.id}`)
  const rig = unit.team === 'ally'
    ? resolveHeroRig(unit.heroId ?? 'knight', { stars: 1 })
    : ENEMY_RIGS[unit.enemyId ?? 'goblin']

  const scale = unit.enemyId === 'orc_brute'
    ? 1.12
    : unit.enemyId === 'goblin' || unit.enemyId === 'bone_thrall'
      ? 0.90
      : 1.0

  const clip = idleClipFor(unit.team, unit.hp / Math.max(1, unit.maxHp), false)
  fx.anim.play(clip, 0.18, idleRateFor(unit.enemyId, fx.seed2))
  fx.anim.step(dt)
  fx.yaw += wrapAngle(unit.yaw - fx.yaw) * Math.min(1, dt * 14)

  const additive = fillAdditive(ctx, fx, stanceOffsetFor(unit.heroId, unit.enemyId), 1, 0)
  const pose = fx.anim.evaluate(additive)

  fx.pos[0] = unit.x
  fx.pos[1] = unit.y
  fx.pos[2] = unit.z
  fx.scl[0] = scale
  fx.scl[1] = scale
  fx.scl[2] = scale

  const isDimActed = unit.team === 'ally' && unit.acted
  renderRig(
    rig,
    { position: fx.pos, yaw: fx.yaw, scale: fx.scl },
    pose,
    ctx.pool,
    isDimActed
      ? (_joint, part) => [
          part.color[0] * 0.72 + 0.08,
          part.color[1] * 0.74 + 0.09,
          part.color[2] * 0.80 + 0.11,
          part.color[3] ?? 1
        ]
      : undefined
  )

  ctx.shadows.add([unit.x, unit.y + 0.02, unit.z], {
    groundY: unit.y,
    radius: 0.58 * scale,
    opacity: 0.30
  })

  // Ground team/selection/acted rings + facing chevron
  const groundY = unit.y
  if (isSelected) {
    const ringR = (0.68 + Math.sin(time * 6.0) * 0.045) * scale
    ctx.pool.add(flatRing, [unit.x, groundY + 0.044, unit.z], [ringR, 1, ringR], time * 1.4, C_ACTIVE_RING, 0.98, 'alpha')
    ctx.pool.add(flatRing, [unit.x, groundY + 0.050, unit.z], [ringR * 1.14, 1, ringR * 1.14], -time * 1.8, C_STAR3_HALO, 0.96, 'additive')
  } else if (unit.team === 'ally') {
    const ringCol = isDimActed ? C_ACTED_RING : C_ALLY_RING
    ctx.pool.add(flatRing, [unit.x, groundY + 0.038, unit.z], [0.55 * scale, 1, 0.55 * scale], 0, ringCol, 0.92, 'alpha')
  } else {
    ctx.pool.add(
      tileDiamondMesh,
      [unit.x, groundY + 0.040, unit.z],
      [0.54 * scale * 2.5, 1, 0.54 * scale * 2.5],
      0,
      C_ENEMY_RING,
      0.96,
      'alpha'
    )
  }

  const chevronCol = isSelected
    ? C_ACTIVE_RING
    : unit.team === 'ally'
      ? (isDimActed ? C_ACTED_FACING : C_FACING_ALLY)
      : C_FACING_ENEMY
  const chevronS = (isSelected ? 1.14 : 0.96) * scale
  ctx.pool.add(
    facingChevronMesh,
    [unit.x, groundY + 0.048, unit.z],
    [chevronS, 1, chevronS],
    facingToYaw(unit.facing),
    chevronCol,
    0.96,
    'alpha'
  )
}

export function renderArena(
  ctx: SceneSharedState,
  arena: ArenaState,
  width: number,
  height: number,
  dt: number,
  opts: ArenaRenderOptions
): RenderStats {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0
  const time = stepArenaClock(ctx, safeDt)

  if (ctx.lastBattle) {
    ctx.lastBattle = null
    ctx.shots.length = 0
    ctx.particles.clear()
    ctx.vfx.clear()
    ctx.localShake = 0
  }

  ensureArenaBoard(ctx, arena)
  const lighting = applyArenaLightingOnce(ctx, arena)
  ctx.particles.step(safeDt)
  ctx.pool.clear()
  ctx.shadows.clear()

  // Camera math matching battle-renderer.ts so scene.pickCell & scene.project align identically
  ctx.cameraZoomActual += (ctx.cameraZoom - ctx.cameraZoomActual) * Math.min(1, safeDt * 14)
  ctx.cameraPitchActual += (ctx.cameraPitch - ctx.cameraPitchActual) * Math.min(1, safeDt * 14)
  ctx.cameraYawActual = stepCameraYaw(ctx.cameraYawActual, ctx.cameraYawTarget, safeDt)
  if (Math.abs(ctx.cameraYawTarget - ctx.cameraYawActual) < 1e-4) {
    ctx.cameraYawActual = normalizeCameraYaw(ctx.cameraYawTarget)
    ctx.cameraYawTarget = ctx.cameraYawActual
  }
  const [maxPanX, maxPanZ] = computeCameraPanBounds(ctx, ctx.cameraZoomActual, arena.cols, arena.rows)
  ctx.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, ctx.cameraPanX))
  ctx.cameraPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, ctx.cameraPanZ))

  const aspect = Math.max(0.32, width / Math.max(1, height))
  const isPhonePortrait = aspect < 0.85
  const isCompactLandscapePhone = height <= 430 && width > height
  const isPhoneLandscape = !isPhonePortrait && height < 480
  const boardScale = Math.min(1.36, Math.max(0.88, Math.max(arena.cols / 9.2, arena.rows / 6.8)))
  const baseDist = (isPhonePortrait
    ? 14.4 / Math.max(0.40, aspect)
    : isCompactLandscapePhone ? 17.8
    : isPhoneLandscape ? 15.0
    : aspect < 1.15 ? 16.5 : 14.2) * boardScale
  const baseEyeY = isPhonePortrait
    ? baseDist * 0.78
    : (isCompactLandscapePhone ? 14.5 : isPhoneLandscape ? 12.2 : 11.8) * boardScale
  const baseHoriz = baseDist * 0.92 + (isPhonePortrait ? 2.0 : 1.2)
  const effectiveZoom = Math.max(ctx.MIN_CAMERA_ZOOM * 0.85, ctx.cameraZoomActual)
  const orbitRadius = Math.hypot(baseHoriz, baseEyeY) * effectiveZoom
  const horizDist = Math.cos(ctx.cameraPitchActual) * orbitRadius
  const eyeY = Math.sin(ctx.cameraPitchActual) * orbitRadius
  const camYaw = ctx.cameraYawActual
  const sinYaw = Math.sin(camYaw)
  const cosYaw = Math.cos(camYaw)
  const baseTargetOffset = isPhonePortrait ? 0.9 : isCompactLandscapePhone ? 0.95 : isPhoneLandscape ? 0.72 : 0.35
  const targetY = isCompactLandscapePhone ? -0.28 : -0.2
  const target: Vec3 = [
    ctx.cameraPanX + sinYaw * baseTargetOffset,
    targetY,
    ctx.cameraPanZ + cosYaw * baseTargetOffset
  ]
  const eye: Vec3 = [
    target[0] + sinYaw * horizDist,
    eyeY,
    target[2] + cosYaw * horizDist
  ]
  let frameMatrix = multiply(perspective(Math.PI / 3.9, aspect, 0.5, 220), view(eye, target))
  if (opts.framingRect && opts.framingRect.width > 0 && opts.framingRect.height > 0) {
    frameMatrix = frameArenaMatrix(frameMatrix, arena, width, height, opts.framingRect)
  }
  ctx.lastMatrix = frameMatrix

  // Subtle ice shimmer for frost arenas
  for (let row = 0; row < arena.rows; row++) {
    const line = arena.cells[row]
    if (!line) continue
    for (let col = 0; col < arena.cols; col++) {
      const cell = line[col]
      if (!cell || cell.terrain !== 'ice') continue
      const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, arena.cols, arena.rows)
      const phase = col * 1.7 + row * 2.3
      const glint = 0.13 + (0.5 + 0.5 * Math.sin(time * 2.8 + phase)) * 0.08
      ctx.pool.add(tileQuad, [wx, wy + 0.015, wz], [TILE_SIZE * 0.68, 1, TILE_SIZE * 0.16], 0.78, C_ICE_SHEEN, 0.92, 'alpha')
      ctx.pool.add(crystalMesh, [wx - 0.42, wy + 0.045, wz + 0.38], [glint, glint * 0.55, glint], time * 0.8 + phase, C_FROST, 0.92, 'additive')
    }
  }

  // 1. Live Enemy Telegraph Beams / Zones (+ live refracted preview telegraphs!)
  const preview = opts.preview && opts.preview.valid ? opts.preview : null
  const currentTelegraphs = getProjectedTelegraphs(arena)
  if (preview) {
    renderTelegraphSet(ctx, arena, currentTelegraphs, time, true, false)
    renderTelegraphSet(ctx, preview.afterState, preview.projectedTelegraphs, time, false, true)
  } else {
    renderTelegraphSet(ctx, arena, currentTelegraphs, time, false, false)
  }

  // 2. Move Tiles (soft cyan/blue frame)
  for (const tile of opts.moveTiles) {
    const pos = tileWorldPos(arena, tile.col, tile.row)
    if (!pos) continue
    const [wx, wy, wz] = pos
    ctx.pool.add(tileQuad, [wx, wy + 0.032, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_TILE, 0.92, 'alpha')
    ctx.pool.add(tileFrameMesh, [wx, wy + 0.036, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_MOVE_BORDER, 0.96, 'alpha')
    ctx.pool.add(tileDotMesh, [wx, wy + 0.038, wz], [TILE_SIZE * 0.82, 1, TILE_SIZE * 0.82], 0, C_MOVE_BORDER, 0.94, 'alpha')
  }

  // 3. Target Tiles (bright amber/red target frame)
  const bracketPulse = 1 + Math.sin(time * 6.0) * 0.045
  for (const tile of opts.targetTiles) {
    const pos = tileWorldPos(arena, tile.col, tile.row)
    if (!pos) continue
    const [wx, wy, wz] = pos
    ctx.pool.add(tileQuad, [wx, wy + 0.036, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ATTACK_TILE, 0.95, 'alpha')
    ctx.pool.add(tileFrameMesh, [wx, wy + 0.041, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ATTACK_MARK, 0.98, 'alpha')
    ctx.pool.add(
      tileCornersMesh,
      [wx, wy + 0.043, wz],
      [TILE_SIZE * 0.90 * bracketPulse, 1, TILE_SIZE * 0.90 * bracketPulse],
      0,
      C_ATTACK_MARK,
      0.98,
      'alpha'
    )
  }

  // 4. Pending Direction Origin (gold ring + 4 cardinal direction hints for Gale Shift)
  if (opts.pendingDirOrigin) {
    const originPos = tileWorldPos(arena, opts.pendingDirOrigin.col, opts.pendingDirOrigin.row)
    if (originPos) {
      const [ox, oy, oz] = originPos
      const ringPulse = 0.74 + Math.sin(time * 7.0) * 0.06
      ctx.pool.add(flatRing, [ox, oy + 0.048, oz], [ringPulse, 1, ringPulse], time * 1.8, C_DIR_ORIGIN_RING, 1.0, 'additive')
      ctx.pool.add(tileFrameMesh, [ox, oy + 0.050, oz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_DIR_ORIGIN_RING, 0.98, 'alpha')
      for (const dir of FACING_DIRS) {
        const [dc, dr] = facingVector(dir)
        const nPos = tileWorldPos(arena, opts.pendingDirOrigin.col + dc, opts.pendingDirOrigin.row + dr)
        const ax = ox + dc * TILE_SIZE * 0.78
        const az = oz + dr * TILE_SIZE * 0.78
        const ay = nPos ? Math.max(oy, nPos[1]) : oy
        ctx.pool.add(facingArrowMesh, [ax, ay + 0.058, az], [0.84, 1, 0.84], facingToYaw(dir), C_DIR_ORIGIN_ARROW, 0.96, 'alpha')
      }
    }
  }

  // 5. Hovered Cell (bright crisp highlight ring + frame)
  if (opts.hoveredCell) {
    const hovPos = tileWorldPos(arena, opts.hoveredCell.col, opts.hoveredCell.row)
    const hovCell = arena.cells[opts.hoveredCell.row]?.[opts.hoveredCell.col]
    if (hovPos && hovCell && hovCell.terrain !== 'void') {
      const [hx, hy, hz] = hovPos
      const hPulse = 0.70 + Math.sin(time * 6.5) * 0.04
      ctx.pool.add(tileQuad, [hx, hy + 0.052, hz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_HOVER_TILE, 0.95, 'alpha')
      ctx.pool.add(tileFrameMesh, [hx, hy + 0.056, hz], [TILE_SIZE * 0.94, 1, TILE_SIZE * 0.94], 0, C_HOVER_BORDER, 0.98, 'alpha')
      ctx.pool.add(flatRing, [hx, hy + 0.058, hz], [hPulse, 1, hPulse], time * 1.4, C_HOVER_BORDER, 0.94, 'additive')
    }
  }

  // 6. 3D Crownshards (Prism + Pulse)
  for (const shard of arena.shards) {
    const pos = tileWorldPos(arena, shard.col, shard.row)
    if (!pos) continue
    const phase = shard.col * 1.9 + shard.row * 2.7
    renderShardModel(ctx, pos, shard.kind, shard.facing, phase, time, false)
  }

  // 7. Preview Displacement / Slide Rings, Hero Beams, Pulse Blasts & Shard Preview Ghosts
  if (preview) {
    const swapIds = new Set<string>()
    for (const ev of preview.events) {
      if (ev.kind === 'swap') {
        swapIds.add(ev.unitId)
        swapIds.add(ev.targetId)
      } else if (ev.kind === 'beam') {
        const caster = getArenaUnit(arena, ev.sourceId)
        if (caster) {
          for (const bc of ev.cells) {
            const bp = tileWorldPos(arena, bc.col, bc.row)
            if (!bp) continue
            ctx.pool.add(tileQuad, [bp[0], bp[1] + 0.048, bp[2]], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_HERO_BEAM_WASH, 0.94, 'alpha')
          }
          renderBeamSegments(ctx, arena, [caster.x, caster.y, caster.z], ev.cells, ev.bends, C_HERO_BEAM_PREVIEW, time, false)
          for (const bend of ev.bends) {
            const bp = tileWorldPos(arena, bend.col, bend.row)
            if (!bp) continue
            ctx.pool.add(tileDiamondMesh, [bp[0], bp[1] + 0.062, bp[2]], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_TELEGRAPH_BEND_GOLD, 1.0, 'additive')
          }
        }
      } else if (ev.kind === 'pulse_detonate') {
        const originPos = tileWorldPos(arena, ev.col, ev.row)
        if (originPos) {
          const blastR = 0.78 + Math.sin(time * 8.5) * 0.09
          ctx.pool.add(flatRing, [originPos[0], originPos[1] + 0.066, originPos[2]], [blastR, 1, blastR], time * 3.0, C_PULSE_RING, 1.0, 'additive')
        }
        for (const dir of FACING_DIRS) {
          const [dc, dr] = facingVector(dir)
          const np = tileWorldPos(arena, ev.col + dc, ev.row + dr)
          if (!np) continue
          ctx.pool.add(tileQuad, [np[0], np[1] + 0.049, np[2]], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_BLAST_WASH, 0.95, 'alpha')
          ctx.pool.add(tileDiamondMesh, [np[0], np[1] + 0.057, np[2]], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_PULSE_DIAMOND, 0.98, 'additive')
        }
      }
    }

    for (const ud of preview.unitDeltas) {
      if (ud.fromCol !== ud.toCol || ud.fromRow !== ud.toRow) {
        const fromPos = tileWorldPos(arena, ud.fromCol, ud.fromRow)
        const toPos = tileWorldPos(arena, ud.toCol, ud.toRow)
        if (fromPos && toPos) {
          const isSwap = swapIds.has(ud.unitId)
          const isChasmKo = !ud.aliveAfter
          const col = isChasmKo ? C_DISPLACE_HAZARD : isSwap ? C_DISPLACE_SWAP : C_DISPLACE_PUSH
          renderDisplacementTrail(ctx, fromPos, toPos, col, time, isChasmKo)
        }
      } else if (ud.hpAfter < ud.hpBefore) {
        const pos = tileWorldPos(arena, ud.toCol, ud.toRow)
        if (pos) {
          const hitR = 0.66 + Math.sin(time * 8.0) * 0.06
          ctx.pool.add(flatRing, [pos[0], pos[1] + 0.062, pos[2]], [hitR, 1, hitR], -time * 2.4, C_DISPLACE_HAZARD, 1.0, 'additive')
        }
      }
    }

    for (const sd of preview.shardDeltas) {
      if (sd.status === 'added' && sd.toCol !== undefined && sd.toRow !== undefined) {
        const pos = tileWorldPos(arena, sd.toCol, sd.toRow)
        if (pos) {
          const phase = sd.toCol * 1.9 + sd.toRow * 2.7
          renderShardModel(ctx, pos, sd.kind, sd.facingAfter ?? 'e', phase, time, true)
        }
      } else if (
        sd.status === 'changed' &&
        sd.fromCol !== undefined &&
        sd.fromRow !== undefined &&
        sd.toCol !== undefined &&
        sd.toRow !== undefined
      ) {
        const fromPos = tileWorldPos(arena, sd.fromCol, sd.fromRow)
        const toPos = tileWorldPos(arena, sd.toCol, sd.toRow)
        if (fromPos && toPos && (sd.fromCol !== sd.toCol || sd.fromRow !== sd.toRow)) {
          const isSwap = swapIds.has(sd.shardId)
          renderDisplacementTrail(ctx, fromPos, toPos, isSwap ? C_DISPLACE_SWAP : C_DISPLACE_PUSH, time, false)
        }
        if (toPos && sd.kind === 'prism' && sd.facingBefore && sd.facingAfter && sd.facingBefore !== sd.facingAfter) {
          const [dc, dr] = facingVector(sd.facingAfter)
          const arrowOff = TILE_SIZE * 0.36
          ctx.pool.add(
            facingArrowMesh,
            [toPos[0] + dc * arrowOff, toPos[1] + 0.072, toPos[2] + dr * arrowOff],
            [1.10, 1, 1.10],
            facingToYaw(sd.facingAfter),
            C_TELEGRAPH_BEND_GOLD,
            1.0,
            'additive'
          )
        }
      }
    }
  }

  // 8. 3D Alive Units (Heroes + Enemies)
  for (const unit of arena.units) {
    if (!unit.alive) continue
    renderArenaUnit(ctx, unit, safeDt, time, unit.id === opts.selectedHeroId)
  }

  ctx.particles.emit(ctx.pool)

  const batches: InstanceBatch[] = [...ctx.boardBatches]
  if (ctx.shadows.batch.count > 0) batches.push(ctx.shadows.batch)
  for (const b of ctx.pool.batches) {
    if (b.count > 0) batches.push(b)
  }

  const stats = ctx.renderer.render(ctx.lastMatrix, batches, lighting.sky)
  return {
    drawCalls: stats.drawCalls,
    triangles: stats.triangles,
    instances: stats.instances,
    uploadBytes: stats.uploadBytes,
    culledBatches: stats.culledBatches
  }
}
