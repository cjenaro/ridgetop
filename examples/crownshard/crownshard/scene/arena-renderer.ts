import {
  color,
  instances,
  multiply,
  perspective,
  quaternionFromEuler,
  renderRig,
  view,
  worldToScreen
} from 'ridgetop'
import type { Color, InstanceBatch, Matrix, PointLight, RenderStats, Vec3 } from 'ridgetop'
import {
  BIOME_STYLES,
  ENEMY_RIGS,
  buildStaticBoardBatches,
  collarRing,
  crystalMesh,
  flatRing,
  resolveHeroRig,
  smoothCone,
  smoothCyl,
  softBevel,
  tileCapMesh,
  tileQuad
} from '../art.ts'
import {
  aimClipFor,
  celebrateClipFor,
  deathClipFor,
  gaitFor,
  hitClipFor,
  idleClipFor,
  idleRateFor,
  runClipFor,
  runRateFor,
  stanceOffsetFor
} from '../animations.ts'
import { cancelActionCamera, stepActionCamera } from '../action-camera.ts'
import { computeWeatherLighting, defaultAtmosphereForBiome } from '../weather.ts'
import type { ShiftedBattleLighting } from '../weather.ts'
import { ARENA_CAMPAIGN_STAGE_BY_ID } from '../arena-campaign.ts'
import {
  findArenaMovePath,
  getArenaUnit,
  getProjectedTelegraphs
} from '../arena-sim.ts'
import type {
  ArenaActionPreview,
  ArenaProjectedTelegraph,
  ArenaShard,
  ArenaSimEvent,
  ArenaState,
  ArenaUnit
} from '../arena-sim.ts'
import type { GridCursorRenderSpec } from '../grid-cursor.ts'
import { FACING_DIRS, HEIGHT_STEP, TILE_SIZE, cellHeightLevel, facingToYaw, facingVector, gridToWorld } from '../types.ts'
import type { GridCell, GridCoord } from '../types.ts'
import { normalizeCameraYaw, stepCameraYaw, wrapAngle } from './camera-math.ts'
import { computeCameraPanBounds } from './battle-renderer.ts'
import {
  C_ACTIVE_RING,
  C_ALLY_MOTE,
  C_ALLY_RING,
  C_ALLY_SOUL,
  C_ATTACK_MARK,
  C_ATTACK_TILE,
  C_CURSOR_ALLY,
  C_CURSOR_ALLY_GLOW,
  C_CURSOR_ATTACK,
  C_CURSOR_ATTACK_GLOW,
  C_CURSOR_DEPLOY,
  C_CURSOR_DEPLOY_GLOW,
  C_CURSOR_NORMAL,
  C_CURSOR_NORMAL_GLOW,
  C_DISPLACE_HAZARD,
  C_DISPLACE_PUSH,
  C_DISPLACE_SWAP,
  C_ENEMY_RING,
  C_ENEMY_SOUL,
  C_FACING_ALLY,
  C_FACING_ENEMY,
  C_FROST,
  C_HIT_FLASH,
  C_HOVER_BORDER,
  C_HOVER_TILE,
  C_ICE_SHEEN,
  C_MOVE_BORDER,
  C_MOVE_PATH_STEP,
  C_MOVE_TILE,
  C_STAR3_HALO,
  DEATH_SINK_START,
  DEATH_SINK_TIME,
  DEATH_TOTAL,
  facingArrowMesh,
  facingChevronMesh,
  gridCursorBracketsMesh,
  tileCornersMesh,
  tileCrossMesh,
  tileDiamondMesh,
  tileDotMesh,
  tileFrameMesh,
  tileHazardHatchMesh
} from './mesh-bank.ts'
import type { SceneSharedState } from './mesh-bank.ts'
import { fillAdditive, getFx, spawnDust, startAction } from './unit-vfx.ts'
import {
  ARENA_BOUNCE_DURATION,
  ARENA_SHARD_ROTATE_DURATION,
  ARENA_SHARD_SLIDE_DURATION,
  arenaTileWorldPos,
  consumeArenaEvents,
  getArenaVisualState,
  getOrCreateShardMotion,
  getOrCreateUnitMotion,
  queueUnitPathWalk,
  resetArenaVisualState,
  stepAndRenderArenaTransientVfx,
  stepArenaWeatherParticles,
  triggerEnemyBeatVisuals
} from './arena-vfx.ts'

import type { ArenaEnemyPlayback } from '../app/arena-controller.ts'
import {
  getArenaPlaybackShards,
  getArenaPlaybackUnitPos,
  getArenaPlaybackUnits
} from '../app/arena-controller.ts'

export interface ArenaRenderOptions {
  readonly hoveredCell: GridCoord | null
  readonly selectedHeroId: string | null
  readonly moveTiles: readonly GridCoord[]
  readonly targetTiles: readonly GridCoord[]
  readonly preview: ArenaActionPreview | null
  readonly pendingDirOrigin?: GridCoord | null
  readonly framingRect?: ArenaFramingRect
  readonly enemyPlayback?: ArenaEnemyPlayback | null
  /** Optional keyboard/gamepad 3D grid cursor spec (P2-4). */
  readonly gridCursor?: GridCursorRenderSpec | null
  /** Optional batch of freshly-executed sim events to animate & emit 3D VFX for (P0-3). */
  readonly pendingVisualEvents?: readonly ArenaSimEvent[] | null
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
const C_FRONTLINE_BORDER: Color = [1.0, 0.86, 0.42, 0.36]

// Pillar palette constants (matching art.ts for ~30% shorter Arena pillars, P1-13)
const C_PILLAR_STONE_LIGHT = color('d2dbe8')
const C_PILLAR_IVORY = color('e8e2d4')
const C_PILLAR_GOLD = color('e6b83e')
const C_PILLAR_GOLD_BRIGHT = color('ffe070')
const C_PILLAR_ICE = color('d2f2ff')
const C_PILLAR_ICE_DEEP = color('66b5e8')
const C_PILLAR_CYAN = color('4ef0ff')
const C_PILLAR_OBSIDIAN = color('1d192b')
const C_PILLAR_SHADOW_GLOW = color('cc64ff')

function smoothstep01(u: number): number {
  const t = Math.max(0, Math.min(1, u))
  return t * t * (3 - 2 * t)
}

function hash2(x: number, y: number): number {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return v - Math.floor(v)
}

function resolveArenaAtmosphere(arena: ArenaState) {
  if (arena.stageId === 'border_watch') {
    return { weather: 'clear' as const, timeOfDay: 'day' as const }
  }
  return defaultAtmosphereForBiome(arena.biome)
}

/**
 * Builds static batches for Arena pillars at ~70% height (P1-13) so units behind
 * pillars in Prism Gambit and other layouts remain clearly readable.
 */
function buildArenaShortPillarBatches(arena: ArenaState): InstanceBatch[] {
  let pillarCount = 0
  for (let row = 0; row < arena.rows; row++) {
    const line = arena.cells[row]
    if (!line) continue
    for (let col = 0; col < arena.cols; col++) {
      if (line[col]?.terrain === 'pillar') pillarCount += 1
    }
  }
  if (pillarCount === 0) return []

  const style = BIOME_STYLES[arena.biome]
  const cap = Math.max(4, pillarCount * 2)
  const bevelProps = instances(softBevel, cap)
  const cyls = instances(smoothCyl, cap)
  const rings = instances(collarRing, cap)
  const cones = instances(smoothCone, cap)
  const tileCaps = instances(tileCapMesh, cap)
  const crystals = instances(crystalMesh, cap)

  const hScale = 0.70 // ~30% shorter than classic pillars
  for (let row = 0; row < arena.rows; row++) {
    const line = arena.cells[row]
    if (!line) continue
    for (let col = 0; col < arena.cols; col++) {
      const cell = line[col]
      if (!cell || cell.terrain !== 'pillar') continue
      const hLvl = cellHeightLevel(cell)
      const baseY = hLvl * HEIGHT_STEP
      const [wx, , wz] = gridToWorld(col, row, cell.elevation, arena.cols, arena.rows)
      const checker = (col + row) % 2
      const tint = style.tiles.pillar[checker]
      const h = hash2(col + 3.1, row + 7.4)

      bevelProps.add([wx, baseY + 0.14 * hScale, wz], [1.04, 0.24 * hScale, 1.04], 0, style.baseStone)
      if (arena.biome === 'frost') {
        cones.add([wx, baseY + 0.80 * hScale, wz], [0.54, 1.18 * hScale, 0.54], h * 1.2, C_PILLAR_ICE)
        cones.add([wx + 0.24, baseY + 0.50 * hScale, wz + 0.18], [0.24, 0.58 * hScale, 0.24], 0.4, C_PILLAR_ICE_DEEP)
        crystals.add([wx, baseY + 1.44 * hScale, wz], [0.22, 0.30 * hScale, 0.22], 0, C_PILLAR_CYAN, 0.85)
      } else if (arena.biome === 'dunes') {
        bevelProps.add([wx, baseY + 0.74 * hScale, wz], [0.58, 1.04 * hScale, 0.58], 0, tint)
        rings.add([wx, baseY + 0.82 * hScale, wz], [0.50, 0.11, 0.50], 0, C_PILLAR_GOLD)
        cones.add([wx, baseY + 1.44 * hScale, wz], [0.46, 0.38 * hScale, 0.46], Math.PI * 0.25, C_PILLAR_GOLD_BRIGHT, 0.72)
      } else if (arena.biome === 'aether') {
        cyls.add([wx, baseY + 0.74 * hScale, wz], [0.34, 1.00 * hScale, 0.34], 0, C_PILLAR_IVORY)
        rings.add([wx, baseY + 0.90 * hScale, wz], [0.54, 0.11, 0.54], 0, C_PILLAR_GOLD)
        crystals.add([wx, baseY + 1.44 * hScale, wz], [0.24, 0.40 * hScale, 0.24], h, C_PILLAR_CYAN, 0.96)
      } else if (arena.biome === 'expanse') {
        bevelProps.add([wx, baseY + 0.76 * hScale, wz], [0.52, 1.08 * hScale, 0.52], h * 0.4, C_PILLAR_OBSIDIAN)
        rings.add([wx, baseY + 0.86 * hScale, wz], [0.56, 0.11, 0.56], 0, C_PILLAR_GOLD)
        crystals.add([wx, baseY + 1.48 * hScale, wz], [0.22, 0.38 * hScale, 0.22], h, C_PILLAR_SHADOW_GLOW, 0.96)
      } else {
        cyls.add([wx, baseY + 0.74 * hScale, wz], [0.38, 0.98 * hScale, 0.38], 0, tint)
        rings.add([wx, baseY + 0.74 * hScale, wz], [0.46, 0.12, 0.46], 0, style.baseStone)
        tileCaps.add([wx, baseY + 1.28 * hScale, wz], [0.94, 0.18 * hScale, 0.94], 0, C_PILLAR_STONE_LIGHT)
        if (arena.biome === 'crypt' || arena.biome === 'throne') {
          crystals.add([wx, baseY + 1.50 * hScale, wz], [0.16, 0.24 * hScale, 0.16], h, style.propGlow, 0.85)
        }
      }
    }
  }

  return [bevelProps, cyls, rings, cones, tileCaps, crystals].filter((b) => b.count > 0)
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
  const key = `arena:${arena.stageId ?? arena.presetId}:${arena.biome}:${arena.cols}x${arena.rows}:${terrainHash >>> 0}`
  ctx.lastBoardCols = arena.cols
  ctx.lastBoardRows = arena.rows
  if (key === ctx.cachedBoardKey) return

  // Clean up transient FX/unit state on stage/board swap (P2-1)
  ctx.unitFx.clear()
  ctx.particles.clear()
  ctx.vfx.clear()
  ctx.shots.length = 0
  ctx.localShake = 0
  ctx.hitStop = 0
  cancelActionCamera(ctx.actionCam, true)
  resetArenaVisualState(ctx)

  for (const b of ctx.boardBatches) ctx.renderer.release(b)

  // Replace 'pillar' with 'stone' for the base board, then append ~30% shorter Arena pillars (P1-13)
  let hasPillar = false
  for (let r = 0; r < arena.rows && !hasPillar; r++) {
    const row = arena.cells[r]
    if (!row) continue
    for (let c = 0; c < arena.cols; c++) {
      if (row[c]?.terrain === 'pillar') {
        hasPillar = true
        break
      }
    }
  }
  const cellsForBoard: GridCell[][] = hasPillar
    ? arena.cells.map((row) =>
        row.map((cell) => (cell.terrain === 'pillar' ? { ...cell, terrain: 'stone' } : cell))
      )
    : arena.cells

  const built = buildStaticBoardBatches(arena.biome, cellsForBoard)
  const shortPillars = hasPillar ? buildArenaShortPillarBatches(arena) : []
  ctx.boardBatches = [...built.batches, ...shortPillars]
  ctx.boardBraziers = built.brazierPositions
  ctx.cachedBoardKey = key
  ctx.appliedLightingKey = ''
}

function applyArenaLightingOnce(ctx: SceneSharedState, arena: ArenaState): ShiftedBattleLighting {
  const atmo = resolveArenaAtmosphere(arena)
  const key = `arena:${arena.biome}:${atmo.weather}:${atmo.timeOfDay}:${ctx.cachedBoardKey}`
  if (key === ctx.appliedLightingKey && ctx.cachedBattleLighting) {
    return ctx.cachedBattleLighting
  }
  ctx.appliedLightingKey = key

  const style = BIOME_STYLES[arena.biome]
  const shifted = computeWeatherLighting(style, atmo.weather, atmo.timeOfDay)
  ctx.cachedBattleLighting = shifted

  const skyTop: Vec3 = [
    Math.max(0.03, shifted.skyBounce[0] * 0.48),
    Math.max(0.04, shifted.skyBounce[1] * 0.52),
    Math.max(0.08, shifted.skyBounce[2] * 0.62)
  ]
  const useWeatherPost = ctx.battleShaders.configure(atmo.weather, atmo.timeOfDay, skyTop, shifted.fog)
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

  const waypoints: Vec3[] = [[sourcePos[0], sourcePos[1] + 0.42, sourcePos[2]]]
  for (const bend of bends) {
    const bp = arenaTileWorldPos(state, bend.col, bend.row)
    if (bp) waypoints.push([bp[0], bp[1] + 0.42, bp[2]])
  }
  const lastCell = cells[cells.length - 1]
  const lastPos = arenaTileWorldPos(state, lastCell.col, lastCell.row)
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

    for (const tc of pt.trace.cells) {
      const tCell = refState.cells[tc.row]?.[tc.col]
      if (!tCell || tCell.terrain === 'void') continue
      const pos = arenaTileWorldPos(refState, tc.col, tc.row)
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

    if (pt.telegraph.kind === 'line') {
      renderBeamSegments(ctx, refState, [source.x, source.y, source.z], pt.trace.cells, pt.trace.bends, beamCol, time, ghost)
    } else if (pt.telegraph.kind === 'aoe' && !ghost) {
      const targetCell = pt.trace.cells[0]
      const targetPos = arenaTileWorldPos(refState, targetCell.col, targetCell.row)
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

    if (!ghost) {
      for (const bend of pt.trace.bends) {
        const bp = arenaTileWorldPos(refState, bend.col, bend.row)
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

    if (!ghost && (pt.trace.hitUnitId || pt.trace.hitShardId)) {
      const impactCell = pt.trace.cells[pt.trace.cells.length - 1]
      const ip = arenaTileWorldPos(refState, impactCell.col, impactCell.row)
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
  yaw: number,
  phase: number,
  time: number,
  ghost: boolean
): void {
  const [wx, wy, wz] = pos
  const bob = Math.sin(time * 3.2 + phase) * 0.06
  const blend = ghost ? 'alpha' : 'opaque'

  if (kind === 'prism') {
    const coreCol = ghost ? C_PRISM_GHOST : C_PRISM_CORE
    ctx.pool.add(flatRing, [wx, wy + 0.044, wz], [0.58, 1, 0.58], time * 0.9 + phase, C_PRISM_RING, 0.95, 'alpha')
    ctx.pool.add(flatRing, [wx, wy + 0.050, wz], [0.38, 1, 0.38], -time * 1.4, C_PRISM_GOLD, 0.98, 'additive')
    ctx.pool.add(collarRing, [wx, wy + 0.12, wz], [0.38, 0.14, 0.38], phase, C_PRISM_GOLD, ghost ? 0.65 : 0.45)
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

    const dirX = Math.sin(yaw)
    const dirZ = Math.cos(yaw)
    const arrowOffset = TILE_SIZE * 0.32
    ctx.pool.add(
      facingArrowMesh,
      [wx + dirX * arrowOffset, wy + 0.062, wz + dirZ * arrowOffset],
      [0.98, 1, 0.98],
      yaw,
      C_PRISM_ARROW,
      0.98,
      'alpha'
    )
    ctx.pool.add(
      facingArrowMesh,
      [wx + dirX * 0.42, wy + 0.60 + bob, wz + dirZ * 0.42],
      [0.64, 1, 0.64],
      yaw,
      C_PRISM_CORE,
      1.0,
      'additive'
    )
  } else {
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
  arena: ArenaState,
  unit: ArenaUnit,
  animDt: number,
  realDt: number,
  time: number,
  isSelected: boolean,
  enemyPlayback: ArenaEnemyPlayback | null,
  aimTarget: Vec3 | null,
  isSkillPreview: boolean
): void {
  const st = getArenaVisualState(ctx)
  const fx = getFx(ctx, `arena_${unit.id}`)
  const m = getOrCreateUnitMotion(st, unit)
  const rig = unit.team === 'ally'
    ? resolveHeroRig(unit.heroId ?? 'knight', { stars: 1 })
    : ENEMY_RIGS[unit.enemyId ?? 'goblin']

  const scale = unit.enemyId === 'orc_brute'
    ? 1.12
    : unit.enemyId === 'goblin' || unit.enemyId === 'bone_thrall'
      ? 0.90
      : 1.0

  if (!m.initialized) {
    m.initialized = true
    m.lastCol = unit.col
    m.lastRow = unit.row
    m.lastHp = unit.hp
    m.lastAlive = unit.alive
    m.lastY = unit.y
    m.eventDrivenCol = unit.col
    m.eventDrivenRow = unit.row
    m.eventDrivenAlive = unit.alive
    m.eventDrivenHp = unit.hp
    fx.pos[0] = unit.x
    fx.pos[1] = unit.y
    fx.pos[2] = unit.z
    fx.yaw = unit.yaw
    fx.wasAlive = unit.alive
    if (!unit.alive) {
      fx.deathT = DEATH_TOTAL + 1
    }
  }

  fx.flashT = Math.max(0, fx.flashT - realDt)

  // ------------------------------------------------------------------ Dead / Chasm-KO units
  if (!unit.alive) {
    if (m.slideKind === 'chasm_ko') {
      if (m.chasmPlungeDone) return
      m.slideT += animDt
      const u = Math.min(1, m.slideT / Math.max(0.05, m.slideDur))
      if (u >= 1) {
        m.chasmPlungeDone = true
        return
      }
      const ease = 1 - (1 - u) * (1 - u)
      fx.pos[0] = m.slideFrom[0] + (m.slideTo[0] - m.slideFrom[0]) * ease
      fx.pos[2] = m.slideFrom[2] + (m.slideTo[2] - m.slideFrom[2]) * ease
      fx.pos[1] = m.slideFrom[1] + (m.slideTo[1] - m.slideFrom[1]) * u + Math.sin(u * Math.PI) * 0.45 - 3.2 * u * u
      fx.yaw += animDt * 9.5
      fx.anim.play(deathClipFor(unit.heroId, unit.enemyId, false), 0.04)
      fx.anim.step(animDt)
      const pose = fx.anim.evaluate()
      const shrink = Math.max(0.15, scale * (1 - u * 0.45))
      fx.scl[0] = shrink
      fx.scl[1] = shrink
      fx.scl[2] = shrink
      renderRig(
        rig,
        { position: fx.pos, yaw: fx.yaw, scale: fx.scl },
        pose,
        ctx.pool,
        fx.flashT > 0 ? () => C_HIT_FLASH : undefined
      )
      return
    }

    if (fx.wasAlive) {
      fx.wasAlive = false
      fx.deathT = 0
      fx.action = null
      fx.deathClip = deathClipFor(unit.heroId, unit.enemyId, false)
      fx.flashT = Math.max(fx.flashT, 0.20)
      fx.anim.trigger(fx.deathClip, 0.04)
    }
    if (fx.deathT < 0 || fx.deathT > DEATH_TOTAL) return
    const before = fx.deathT
    fx.deathT += animDt
    if (before < DEATH_SINK_START && fx.deathT >= DEATH_SINK_START) {
      spawnDust(ctx, fx.pos[0], fx.pos[1], fx.pos[2], 8, 1.35)
      const soul = unit.team === 'ally' ? C_ALLY_SOUL : C_ENEMY_SOUL
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2
        ctx.particles.spawn({
          mesh: crystalMesh,
          blend: 'additive',
          position: [fx.pos[0] + Math.cos(a) * 0.3, fx.pos[1] + 0.25, fx.pos[2] + Math.sin(a) * 0.3],
          velocity: [Math.cos(a) * 0.4, 1.6 + (i % 3) * 0.5, Math.sin(a) * 0.4],
          gravity: -0.6,
          spin: 7,
          scale: [0.10, 0.16, 0.10],
          endScale: 0.1,
          color: soul,
          unlit: 1,
          life: 0.85
        })
      }
    }
    const sink = fx.deathT > DEATH_SINK_START
      ? ((fx.deathT - DEATH_SINK_START) / DEATH_SINK_TIME) * 1.15
      : 0
    fx.anim.step(animDt)
    const pose = fx.anim.evaluate()
    fx.scl[0] = scale
    fx.scl[1] = scale
    fx.scl[2] = scale
    renderRig(
      rig,
      { position: [fx.pos[0], fx.pos[1] - sink, fx.pos[2]], yaw: fx.yaw, scale: fx.scl },
      pose,
      ctx.pool,
      fx.flashT > 0 ? () => C_HIT_FLASH : undefined
    )
    const shadowFade = Math.max(0, 1 - Math.max(0, fx.deathT - DEATH_SINK_START) / DEATH_SINK_TIME)
    if (shadowFade > 0.05) {
      ctx.shadows.add([fx.pos[0], unit.y + 0.02, fx.pos[2]], {
        groundY: unit.y,
        radius: 0.58 * scale * shadowFade,
        opacity: 0.26 * shadowFade
      })
    }
    return
  }

  // Revived / Undo recovery
  if (!fx.wasAlive) {
    fx.wasAlive = true
    fx.deathT = -1
    m.chasmPlungeDone = false
    m.slideKind = null
    m.path.length = 0
    fx.pos[0] = unit.x
    fx.pos[1] = unit.y
    fx.pos[2] = unit.z
  }

  // ------------------------------------------------------------------ Auto-detect sim state transitions
  if (!enemyPlayback && (unit.col !== m.lastCol || unit.row !== m.lastRow)) {
    if (m.eventDrivenCol !== unit.col || m.eventDrivenRow !== unit.row) {
      queueUnitPathWalk(ctx, arena, unit, m, m.lastCol, m.lastRow, unit.col, unit.row)
    }
    m.lastCol = unit.col
    m.lastRow = unit.row
  }
  if (unit.hp < m.lastHp) {
    if (m.eventDrivenHp !== unit.hp) {
      fx.flashT = Math.max(fx.flashT, 0.20)
      startAction(ctx, fx, hitClipFor('front', 'left', m.lastHp - unit.hp >= 3), 0.03)
    }
    m.lastHp = unit.hp
  } else if (unit.hp > m.lastHp) {
    m.lastHp = unit.hp
  }

  // ------------------------------------------------------------------ Advance motion (BFS path / slide / bounce / playback)
  let isWalking = false
  let leapK = 0
  let desiredYaw = unit.yaw

  if (enemyPlayback) {
    // Sync grid coordinates during enemyPlayback so enemies do not double-walk on the first frame after playback ends
    m.lastCol = unit.col
    m.lastRow = unit.row
    m.eventDrivenCol = unit.col
    m.eventDrivenRow = unit.row
    const [px, py, pz] = getArenaPlaybackUnitPos(enemyPlayback, unit.id, [unit.x, unit.y, unit.z])
    const prevX = fx.pos[0]
    const prevZ = fx.pos[2]
    let lungeX = 0
    let lungeZ = 0
    if (enemyPlayback.phase === 'beat') {
      const activeBeat = enemyPlayback.beats[enemyPlayback.beatIndex]
      if (activeBeat && activeBeat.unitId === unit.id && activeBeat.telegraphKind === 'melee') {
        const t = Math.min(1, enemyPlayback.timer / Math.max(0.05, enemyPlayback.beatDuration))
        const lunge = Math.sin(Math.min(1, t * 2) * Math.PI) * 0.42
        const [dc, dr] = facingVector(unit.facing)
        lungeX = dc * lunge
        lungeZ = dr * lunge
      }
    } else if (enemyPlayback.phase === 'move') {
      m.path.length = 0
      m.pathSegT = 1
      m.slideKind = null
      m.pendingBounce = false
      const mdx = px - prevX
      const mdz = pz - prevZ
      if (Math.hypot(mdx, mdz) > 0.015) {
        isWalking = true
        desiredYaw = Math.atan2(mdx, mdz)
      }
    }
    fx.pos[0] = px + lungeX
    fx.pos[1] = py
    fx.pos[2] = pz + lungeZ
  } else if (m.slideKind === 'bounce') {
    m.slideT += animDt
    const u = Math.min(1, m.slideT / Math.max(0.05, m.slideDur))
    const offset = Math.sin(u * Math.PI) * 0.34
    fx.pos[0] = unit.x + m.bounceDirX * offset
    fx.pos[1] = unit.y
    fx.pos[2] = unit.z + m.bounceDirZ * offset
    if (u >= 1) {
      m.slideKind = null
      fx.landT = 0
      fx.landAmp = 0.14
    }
  } else if (m.slideKind === 'slide' || m.slideKind === 'cliff_drop' || m.slideKind === 'swap') {
    m.slideT += animDt
    const u = Math.min(1, m.slideT / Math.max(0.05, m.slideDur))
    const ease = smoothstep01(u)
    const arc = Math.sin(u * Math.PI) * m.slideArc
    fx.pos[0] = m.slideFrom[0] + (m.slideTo[0] - m.slideFrom[0]) * ease
    fx.pos[1] = m.slideFrom[1] + (m.slideTo[1] - m.slideFrom[1]) * ease + arc
    fx.pos[2] = m.slideFrom[2] + (m.slideTo[2] - m.slideFrom[2]) * ease
    if (m.slideKind === 'cliff_drop' || m.slideKind === 'swap') {
      leapK = Math.sin(u * Math.PI) * 0.85
    }
    if (u >= 1) {
      const wasDrop = m.slideKind === 'cliff_drop'
      if (m.pendingBounce) {
        m.pendingBounce = false
        m.slideKind = 'bounce'
        m.slideFrom = [unit.x, unit.y, unit.z]
        m.slideTo = [unit.x, unit.y, unit.z]
        m.slideT = 0
        m.slideDur = ARENA_BOUNCE_DURATION
      } else {
        m.slideKind = null
      }
      fx.landT = 0
      fx.landAmp = wasDrop ? 0.22 : 0.12
      spawnDust(ctx, fx.pos[0], unit.y, fx.pos[2], wasDrop ? 8 : 4, wasDrop ? 1.2 : 0.8)
    }
  } else if (m.pathSegT < 1 || m.path.length > 0) {
    isWalking = true
    m.pathSegT += animDt / Math.max(0.05, m.pathSegDur)
    while (m.pathSegT >= 1 && m.path.length > 0) {
      m.pathSegT -= 1
      const next = m.path.shift()
      if (!next) break
      const nextPos = arenaTileWorldPos(arena, next.col, next.row) ?? [unit.x, unit.y, unit.z]
      spawnDust(ctx, m.pathSegTo[0], m.pathSegTo[1], m.pathSegTo[2], 3, 0.65)
      m.pathSegFrom = [m.pathSegTo[0], m.pathSegTo[1], m.pathSegTo[2]]
      m.pathSegTo = [nextPos[0], nextPos[1], nextPos[2]]
      m.pathElevDelta = nextPos[1] - m.pathSegFrom[1]
    }
    const u = Math.min(1, m.pathSegT)
    const dx = m.pathSegTo[0] - m.pathSegFrom[0]
    const dz = m.pathSegTo[2] - m.pathSegFrom[2]
    if (Math.hypot(dx, dz) > 0.02) {
      desiredYaw = Math.atan2(dx, dz)
    }
    let extraY = Math.sin(u * Math.PI) * 0.08
    if (Math.abs(m.pathElevDelta) > 0.05) {
      leapK = Math.sin(u * Math.PI)
      extraY = leapK * (0.28 + Math.abs(m.pathElevDelta) * 0.28)
    }
    fx.pos[0] = m.pathSegFrom[0] + dx * u
    fx.pos[1] = m.pathSegFrom[1] + (m.pathSegTo[1] - m.pathSegFrom[1]) * u + extraY
    fx.pos[2] = m.pathSegFrom[2] + dz * u

    if (m.pathSegT >= 1 && m.path.length === 0) {
      m.pathSegT = 1
      fx.pos[0] = unit.x
      fx.pos[1] = unit.y
      fx.pos[2] = unit.z
      fx.landT = 0
      fx.landAmp = Math.abs(m.pathElevDelta) > 0.05 ? 0.18 : 0.11
      spawnDust(ctx, unit.x, unit.y, unit.z, 5, 0.85)
    }
  } else {
    const dist = Math.hypot(unit.x - fx.pos[0], unit.z - fx.pos[2])
    if (dist > 8) {
      fx.pos[0] = unit.x
      fx.pos[1] = unit.y
      fx.pos[2] = unit.z
    } else {
      const k = Math.min(1, animDt * 18)
      fx.pos[0] += (unit.x - fx.pos[0]) * k
      fx.pos[1] += (unit.y - fx.pos[1]) * k
      fx.pos[2] += (unit.z - fx.pos[2]) * k
    }
  }

  // ------------------------------------------------------------------ Skeletal Clip State Machine (P0-2)
  if (fx.action) {
    fx.actionT += animDt
    if (fx.actionT >= fx.actionDur) {
      fx.action = null
      fx.actionT = 0
    }
  }

  // Victory / Defeat celebrations (reset flags on same-stage Restart when returning to player phase)
  if (arena.phase === 'player') {
    m.celebrated = false
    m.taunted = false
  } else if (arena.phase === 'victory' && unit.team === 'ally' && !m.celebrated) {
    m.celebrated = true
    startAction(ctx, fx, celebrateClipFor(fx.seed), 0.10)
  } else if (arena.phase === 'defeat' && unit.team === 'enemy' && !m.taunted) {
    m.taunted = true
    startAction(ctx, fx, 'taunt', 0.10)
  }

  let stanceW = 1
  if (!fx.action) {
    if (isWalking) {
      const gait = gaitFor(unit.heroId, unit.enemyId)
      fx.anim.play(runClipFor(gait), 0.10, runRateFor(gait))
      stanceW = 0
    } else if (aimTarget) {
      const adx = aimTarget[0] - fx.pos[0]
      const adz = aimTarget[2] - fx.pos[2]
      if (Math.hypot(adx, adz) > 0.05) {
        desiredYaw = Math.atan2(adx, adz)
      }
      fx.anim.play(aimClipFor(unit.heroId, unit.enemyId, isSkillPreview), 0.12, 1.0)
      stanceW = 0.25
    } else {
      const clip = idleClipFor(unit.team, unit.hp / Math.max(1, unit.maxHp), false)
      fx.anim.play(clip, 0.18, idleRateFor(unit.enemyId, fx.seed2))
      stanceW = 1
    }
  } else {
    stanceW = 0
  }

  fx.anim.step(animDt)
  fx.yaw += wrapAngle(desiredYaw - fx.yaw) * Math.min(1, animDt * 16)

  const additive = fillAdditive(ctx, fx, stanceOffsetFor(unit.heroId, unit.enemyId), stanceW, leapK)
  const pose = fx.anim.evaluate(additive)

  // Landing squash & stretch
  let squash = 0
  if (fx.landT < 1) {
    fx.landT = Math.min(1, fx.landT + animDt * 5.2)
    squash = Math.sin(fx.landT * Math.PI) * fx.landAmp
  }
  fx.scl[0] = scale * (1 + squash * 0.55)
  fx.scl[1] = scale * (1 - squash)
  fx.scl[2] = scale * (1 + squash * 0.55)

  const ux = fx.pos[0]
  const uy = fx.pos[1]
  const uz = fx.pos[2]
  const isDimActed = unit.team === 'ally' && unit.acted && fx.flashT <= 0

  renderRig(
    rig,
    { position: fx.pos, yaw: fx.yaw, scale: fx.scl },
    pose,
    ctx.pool,
    fx.flashT > 0
      ? () => C_HIT_FLASH
      : isDimActed
        ? (_joint, part) => [
            part.color[0] * 0.72 + 0.08,
            part.color[1] * 0.74 + 0.09,
            part.color[2] * 0.80 + 0.11,
            part.color[3] ?? 1
          ]
        : undefined
  )

  const groundY = isWalking ? Math.min(uy, unit.y) : unit.y
  ctx.shadows.add([ux, uy + 0.02, uz], {
    groundY,
    radius: 0.58 * scale,
    opacity: 0.30
  })

  if (isSelected) {
    const ringR = (0.68 + Math.sin(time * 6.0) * 0.045) * scale
    ctx.pool.add(flatRing, [ux, groundY + 0.044, uz], [ringR, 1, ringR], time * 1.4, C_ACTIVE_RING, 0.98, 'alpha')
    ctx.pool.add(flatRing, [ux, groundY + 0.050, uz], [ringR * 1.14, 1, ringR * 1.14], -time * 1.8, C_STAR3_HALO, 0.96, 'additive')
  } else if (unit.team === 'ally') {
    const ringCol = isDimActed ? C_ACTED_RING : C_ALLY_RING
    ctx.pool.add(flatRing, [ux, groundY + 0.038, uz], [0.55 * scale, 1, 0.55 * scale], 0, ringCol, 0.92, 'alpha')
  } else {
    ctx.pool.add(
      tileDiamondMesh,
      [ux, groundY + 0.040, uz],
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
    [ux, groundY + 0.048, uz],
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
  const st = getArenaVisualState(ctx)
  st.clock += safeDt
  const time = st.clock
  st.framingRectActive = Boolean(opts.framingRect && opts.framingRect.width > 0 && opts.framingRect.height > 0)

  if (ctx.lastBattle) {
    ctx.lastBattle = null
    ctx.shots.length = 0
    ctx.particles.clear()
    ctx.vfx.clear()
    ctx.localShake = 0
    ctx.hitStop = 0
    resetArenaVisualState(ctx)
  }

  ensureArenaBoard(ctx, arena)
  const lighting = applyArenaLightingOnce(ctx, arena)

  // Process any pending visual events passed in opts (P0-3)
  if (opts.pendingVisualEvents && opts.pendingVisualEvents.length > 0) {
    consumeArenaEvents(ctx, arena, opts.pendingVisualEvents)
  }

  // Hit-stop, local shake, particles & pool setup (P0-3)
  const fxDt = safeDt
  const animDt = ctx.hitStop > 0 ? fxDt * 0.06 : fxDt
  ctx.hitStop = Math.max(0, ctx.hitStop - fxDt)
  ctx.localShake = Math.max(0, ctx.localShake - fxDt * 1.6)
  ctx.particles.step(fxDt)
  ctx.pool.clear()
  ctx.shadows.clear()

  // Camera math + Action Camera + Shake + Top Framing Margin (P0-3, P1-4, P1-11)
  ctx.cameraZoomActual += (ctx.cameraZoom - ctx.cameraZoomActual) * Math.min(1, safeDt * 14)
  ctx.cameraPitchActual += (ctx.cameraPitch - ctx.cameraPitchActual) * Math.min(1, safeDt * 14)
  ctx.cameraYawActual = stepCameraYaw(ctx.cameraYawActual, ctx.cameraYawTarget, safeDt)
  if (Math.abs(ctx.cameraYawTarget - ctx.cameraYawActual) < 1e-4) {
    ctx.cameraYawActual = normalizeCameraYaw(ctx.cameraYawTarget)
    ctx.cameraYawTarget = ctx.cameraYawActual
  }
  const useActionCam = !st.framingRectActive && ctx.actionCameraSceneEnabled
  if (useActionCam) {
    stepActionCamera(ctx.actionCam, safeDt, 1)
  } else if (ctx.actionCam.cue !== null) {
    cancelActionCamera(ctx.actionCam, true)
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
  const effectiveZoom = Math.max(
    ctx.MIN_CAMERA_ZOOM * 0.85,
    ctx.cameraZoomActual * (useActionCam ? ctx.actionCam.currentZoom : 1)
  )
  const orbitRadius = Math.hypot(baseHoriz, baseEyeY) * effectiveZoom
  const horizDist = Math.cos(ctx.cameraPitchActual) * orbitRadius
  const eyeY = Math.sin(ctx.cameraPitchActual) * orbitRadius
  const camYaw = ctx.cameraYawActual + (useActionCam ? ctx.actionCam.currentYaw : 0)
  const sinYaw = Math.sin(camYaw)
  const cosYaw = Math.cos(camYaw)

  // P1-11: subtle top framing margin on desktop battle view so Row 0 enemy heads sit below the coach bar (y >= 135px on 1280x720)
  const baseTargetOffset = st.framingRectActive
    ? (isPhonePortrait ? 0.9 : isCompactLandscapePhone ? 0.95 : isPhoneLandscape ? 0.72 : 0.35)
    : (isPhonePortrait ? 0.9 : isCompactLandscapePhone ? 0.95 : isPhoneLandscape ? 0.55 : -0.45)
  const targetY = isCompactLandscapePhone ? -0.28 : -0.2
  const focusX = useActionCam ? ctx.actionCam.currentFocus[0] : 0
  const focusY = useActionCam ? ctx.actionCam.currentFocus[1] : 0
  const focusZ = useActionCam ? ctx.actionCam.currentFocus[2] : 0

  const shake = ctx.localShake
  const shakeX = shake > 0 ? Math.sin(time * 48) * shake * 0.18 : 0
  const shakeY = shake > 0 ? Math.cos(time * 54) * shake * 0.12 : 0

  const target: Vec3 = [
    ctx.cameraPanX + sinYaw * baseTargetOffset + focusX,
    targetY + focusY,
    ctx.cameraPanZ + cosYaw * baseTargetOffset + focusZ
  ]
  const eye: Vec3 = [
    target[0] + sinYaw * horizDist + cosYaw * shakeX,
    eyeY + focusY * 0.65 + shakeY,
    target[2] + cosYaw * horizDist - sinYaw * shakeX
  ]
  let frameMatrix = multiply(perspective(Math.PI / 3.9, aspect, 0.5, 220), view(eye, target))
  if (st.framingRectActive && opts.framingRect) {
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

  // Diegetic Frontline Band 0 floor border (North edge of Row 2 & South edge of Row 3 on 6-row boards)
  if (arena.rows >= 4) {
    const frontNorthRow = Math.floor((arena.rows - 1) / 2)
    const frontSouthRow = Math.ceil((arena.rows - 1) / 2)
    const stripW = TILE_SIZE * 0.96
    const stripD = TILE_SIZE * 0.065
    const edgeOffset = TILE_SIZE * 0.465
    for (let col = 0; col < arena.cols; col++) {
      const northCell = arena.cells[frontNorthRow]?.[col]
      if (northCell && northCell.walkable && northCell.terrain !== 'void') {
        const [wx, wy, wz] = gridToWorld(col, frontNorthRow, northCell.elevation, arena.cols, arena.rows)
        ctx.pool.add(tileQuad, [wx, wy + 0.022, wz - edgeOffset], [stripW, 1, stripD], 0, C_FRONTLINE_BORDER, 0.94, 'alpha')
      }
      const southCell = arena.cells[frontSouthRow]?.[col]
      if (southCell && southCell.walkable && southCell.terrain !== 'void') {
        const [wx, wy, wz] = gridToWorld(col, frontSouthRow, southCell.elevation, arena.cols, arena.rows)
        ctx.pool.add(tileQuad, [wx, wy + 0.022, wz + edgeOffset], [stripW, 1, stripD], 0, C_FRONTLINE_BORDER, 0.94, 'alpha')
      }
    }
  }

  // 1. Live Enemy Telegraph Beams / Zones (or weapon-matched Enemy Beat visuals, P1-3)
  const enemyPlayback = opts.enemyPlayback ?? null
  const preview = !enemyPlayback && opts.preview && opts.preview.valid ? opts.preview : null
  if (enemyPlayback) {
    if (enemyPlayback.phase === 'beat') {
      const activeBeat = enemyPlayback.beats[enemyPlayback.beatIndex]
      if (activeBeat) {
        const beforeActor = activeBeat.unitsBefore?.find((u) => u.id === activeBeat.unitId)
        const origin: readonly [number, number, number] | undefined = beforeActor
          ? [beforeActor.x, beforeActor.y, beforeActor.z]
          : enemyPlayback.unitStartPos.get(activeBeat.unitId)
        const beatKey = `${enemyPlayback.beatIndex}:${activeBeat.unitId}:${activeBeat.beat}`
        if (origin && st.lastEnemyBeatKey !== beatKey) {
          st.lastEnemyBeatKey = beatKey
          triggerEnemyBeatVisuals(ctx, arena, activeBeat, origin)
        }
        const isAllyBeat = activeBeat.team === 'ally'
        const beatMarkColor = isAllyBeat ? C_HERO_BEAM_PREVIEW : C_ATTACK_MARK
        const beatTileColor = isAllyBeat ? C_HERO_BEAM_WASH : C_ATTACK_TILE
        const pulse = 0.72 + Math.sin(time * 24) * 0.22
        if (origin && activeBeat.telegraphKind === 'line' && activeBeat.cells.length > 0) {
          renderBeamSegments(ctx, arena, origin, activeBeat.cells, activeBeat.bends, beatMarkColor, time, false)
        }
        for (const c of activeBeat.cells) {
          const pos = arenaTileWorldPos(arena, c.col, c.row)
          if (!pos) continue
          ctx.pool.add(tileQuad, [pos[0], pos[1] + 0.056, pos[2]], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, beatTileColor, 0.98, 'alpha')
          ctx.pool.add(flatRing, [pos[0], pos[1] + 0.068, pos[2]], [pulse, 1, pulse], time * 3.5, beatMarkColor, 1.0, 'additive')
        }
      }
    } else {
      st.lastEnemyBeatKey = ''
    }
  } else {
    st.lastEnemyBeatKey = ''
    const currentTelegraphs = getProjectedTelegraphs(arena)
    if (preview) {
      renderTelegraphSet(ctx, arena, currentTelegraphs, time, true, false)
      renderTelegraphSet(ctx, preview.afterState, preview.projectedTelegraphs, time, false, true)
    } else {
      renderTelegraphSet(ctx, arena, currentTelegraphs, time, false, false)
    }
  }

  // 2. Move Tiles (soft cyan/blue frame)
  for (const tile of opts.moveTiles) {
    const pos = arenaTileWorldPos(arena, tile.col, tile.row)
    if (!pos) continue
    const [wx, wy, wz] = pos
    ctx.pool.add(tileQuad, [wx, wy + 0.032, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_TILE, 0.92, 'alpha')
    ctx.pool.add(tileFrameMesh, [wx, wy + 0.036, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_MOVE_BORDER, 0.96, 'alpha')
    ctx.pool.add(tileDotMesh, [wx, wy + 0.038, wz], [TILE_SIZE * 0.82, 1, TILE_SIZE * 0.82], 0, C_MOVE_BORDER, 0.94, 'alpha')
  }

  // 2b. Move-Path Crystal Breadcrumbs when hovering a legal move tile (P1-1)
  if (
    !enemyPlayback &&
    opts.selectedHeroId &&
    opts.hoveredCell &&
    opts.moveTiles.some((t) => t.col === opts.hoveredCell?.col && t.row === opts.hoveredCell?.row)
  ) {
    const movePath = findArenaMovePath(arena, opts.selectedHeroId, opts.hoveredCell.col, opts.hoveredCell.row)
    for (let i = 0; i < movePath.length; i++) {
      const step = movePath[i]
      const sp = arenaTileWorldPos(arena, step.col, step.row)
      if (!sp) continue
      const bob = Math.sin(time * 6.0 - i * 0.9) * 0.05
      const sz = i === movePath.length - 1 ? 0.14 : 0.11
      ctx.pool.add(
        crystalMesh,
        [sp[0], sp[1] + 0.24 + bob, sp[2]],
        [sz, sz, sz],
        time * 2.6 + i,
        C_MOVE_PATH_STEP,
        1.0,
        'additive'
      )
    }
  }

  // 3. Target Tiles (bright amber/red target frame)
  const bracketPulse = 1 + Math.sin(time * 6.0) * 0.045
  for (const tile of opts.targetTiles) {
    const pos = arenaTileWorldPos(arena, tile.col, tile.row)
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
    const originPos = arenaTileWorldPos(arena, opts.pendingDirOrigin.col, opts.pendingDirOrigin.row)
    if (originPos) {
      const [ox, oy, oz] = originPos
      const ringPulse = 0.74 + Math.sin(time * 7.0) * 0.06
      ctx.pool.add(flatRing, [ox, oy + 0.048, oz], [ringPulse, 1, ringPulse], time * 1.8, C_DIR_ORIGIN_RING, 1.0, 'additive')
      ctx.pool.add(tileFrameMesh, [ox, oy + 0.050, oz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_DIR_ORIGIN_RING, 0.98, 'alpha')
      for (const dir of FACING_DIRS) {
        const [dc, dr] = facingVector(dir)
        const nPos = arenaTileWorldPos(arena, opts.pendingDirOrigin.col + dc, opts.pendingDirOrigin.row + dr)
        const ax = ox + dc * TILE_SIZE * 0.78
        const az = oz + dr * TILE_SIZE * 0.78
        const ay = nPos ? Math.max(oy, nPos[1]) : oy
        ctx.pool.add(facingArrowMesh, [ax, ay + 0.058, az], [0.84, 1, 0.84], facingToYaw(dir), C_DIR_ORIGIN_ARROW, 0.96, 'alpha')
      }
    }
  }

  // 5. Hovered Cell (bright crisp highlight ring + frame)
  if (opts.hoveredCell) {
    const hovPos = arenaTileWorldPos(arena, opts.hoveredCell.col, opts.hoveredCell.row)
    const hovCell = arena.cells[opts.hoveredCell.row]?.[opts.hoveredCell.col]
    if (hovPos && hovCell && hovCell.terrain !== 'void') {
      const [hx, hy, hz] = hovPos
      const hPulse = 0.70 + Math.sin(time * 6.5) * 0.04
      ctx.pool.add(tileQuad, [hx, hy + 0.052, hz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_HOVER_TILE, 0.95, 'alpha')
      ctx.pool.add(tileFrameMesh, [hx, hy + 0.056, hz], [TILE_SIZE * 0.94, 1, TILE_SIZE * 0.94], 0, C_HOVER_BORDER, 0.98, 'alpha')
      ctx.pool.add(flatRing, [hx, hy + 0.058, hz], [hPulse, 1, hPulse], time * 1.4, C_HOVER_BORDER, 0.94, 'additive')
    }
  }

  // 5b. 3D Grid Cursor Brackets (keyboard/gamepad focus, P2-4)
  const effectiveCursor = opts.gridCursor !== undefined ? opts.gridCursor : ctx.activeGridCursor
  if (!enemyPlayback && effectiveCursor) {
    const cursorPos = arenaTileWorldPos(arena, effectiveCursor.col, effectiveCursor.row)
    const cursorCell = arena.cells[effectiveCursor.row]?.[effectiveCursor.col]
    if (cursorPos && cursorCell && cursorCell.terrain !== 'void') {
      const [cx, cy, cz] = cursorPos
      const cursorPulse = 1 + Math.sin(time * 7.2) * 0.055
      const bob = Math.sin(time * 5.2) * 0.07
      const primaryCol = effectiveCursor.mode === 'attack'
        ? C_CURSOR_ATTACK
        : effectiveCursor.mode === 'ally'
          ? C_CURSOR_ALLY
          : effectiveCursor.mode === 'deploy'
            ? C_CURSOR_DEPLOY
            : C_CURSOR_NORMAL
      const glowCol = effectiveCursor.mode === 'attack'
        ? C_CURSOR_ATTACK_GLOW
        : effectiveCursor.mode === 'ally'
          ? C_CURSOR_ALLY_GLOW
          : effectiveCursor.mode === 'deploy'
            ? C_CURSOR_DEPLOY_GLOW
            : C_CURSOR_NORMAL_GLOW
      const hasUnit = arena.units.some((u) => u.alive && u.col === effectiveCursor.col && u.row === effectiveCursor.row)
      const pointerHeight = hasUnit ? 2.12 : 0.72

      ctx.pool.add(
        gridCursorBracketsMesh,
        [cx, cy + 0.055, cz],
        [TILE_SIZE * 0.98 * cursorPulse, 1, TILE_SIZE * 0.98 * cursorPulse],
        0,
        primaryCol,
        0.92
      )
      ctx.pool.add(tileFrameMesh, [cx, cy + 0.062, cz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, glowCol, 1.0, 'additive')
      ctx.pool.add(tileDiamondMesh, [cx, cy + 0.068, cz], [TILE_SIZE * 0.76 * cursorPulse, 1, TILE_SIZE * 0.76 * cursorPulse], 0, glowCol, 1.0, 'additive')
      ctx.pool.add(crystalMesh, [cx, cy + pointerHeight + bob, cz], [0.14, 0.24, 0.14], time * 3.1, primaryCol, 1.0, 'additive')
    }
  }

  // 5c. Diegetic Turn-1 Beacon Ring on Nudge Tile (vanishes immediately on preview or first action)
  if (
    arena.phase === 'player' &&
    arena.turn === 1 &&
    arena.undoStack.length === 0 &&
    !enemyPlayback &&
    !preview &&
    arena.stageId
  ) {
    const nudge = ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId]?.diegeticNudge
    if (nudge) {
      const nudgePos = arenaTileWorldPos(arena, nudge.col, nudge.row)
      if (nudgePos) {
        const [nx, ny, nz] = nudgePos
        const pulse = 0.72 + Math.sin(time * 5.2) * 0.09
        const baseCol = color(nudge.accent.replace(/^#/, ''))
        const ringCol: Color = [baseCol[0], baseCol[1], baseCol[2], 0.92]
        const frameCol: Color = [baseCol[0], baseCol[1], baseCol[2], 0.72]
        ctx.pool.add(
          flatRing,
          [nx, ny + 0.056, nz],
          [pulse, 1, pulse],
          time * 1.6,
          ringCol,
          1.0,
          'additive'
        )
        ctx.pool.add(
          tileFrameMesh,
          [nx, ny + 0.052, nz],
          [TILE_SIZE * 0.94, 1, TILE_SIZE * 0.94],
          0,
          frameCol,
          0.96,
          'additive'
        )
      }
    }
  }

  // 6. 3D Crownshards (Prism + Pulse) with smooth 220ms rotation & 180ms slide tweens (P1-2)
  const visibleShards = enemyPlayback ? getArenaPlaybackShards(enemyPlayback, arena.shards) : arena.shards
  for (const shard of visibleShards) {
    const targetPos = arenaTileWorldPos(arena, shard.col, shard.row)
    if (!targetPos) continue
    const sm = getOrCreateShardMotion(st, shard, targetPos)
    if (sm.col !== shard.col || sm.row !== shard.row) {
      sm.fromPos = [sm.pos[0], sm.pos[1], sm.pos[2]]
      sm.toPos = [targetPos[0], targetPos[1], targetPos[2]]
      sm.moveT = 0
      sm.moveDur = ARENA_SHARD_SLIDE_DURATION
      sm.col = shard.col
      sm.row = shard.row
    }
    if (sm.facing !== shard.facing) {
      sm.fromYaw = sm.yaw
      sm.toYaw = facingToYaw(shard.facing)
      sm.rotateT = 0
      sm.rotateDur = ARENA_SHARD_ROTATE_DURATION
      sm.facing = shard.facing
    }
    if (sm.moveT < 1) {
      sm.moveT = Math.min(1, sm.moveT + animDt / Math.max(0.05, sm.moveDur))
      const ease = smoothstep01(sm.moveT)
      sm.pos[0] = sm.fromPos[0] + (sm.toPos[0] - sm.fromPos[0]) * ease
      sm.pos[1] = sm.fromPos[1] + (sm.toPos[1] - sm.fromPos[1]) * ease
      sm.pos[2] = sm.fromPos[2] + (sm.toPos[2] - sm.fromPos[2]) * ease
    } else {
      sm.pos[0] = targetPos[0]
      sm.pos[1] = targetPos[1]
      sm.pos[2] = targetPos[2]
    }
    if (sm.rotateT < 1) {
      sm.rotateT = Math.min(1, sm.rotateT + animDt / Math.max(0.05, sm.rotateDur))
      const ease = smoothstep01(sm.rotateT)
      sm.yaw = sm.fromYaw + wrapAngle(sm.toYaw - sm.fromYaw) * ease
    } else {
      sm.yaw = facingToYaw(shard.facing)
    }

    const phase = shard.col * 1.9 + shard.row * 2.7
    renderShardModel(ctx, sm.pos, shard.kind, sm.yaw, phase, time, false)
  }

  // 7. Preview Displacement / Slide Rings, Hero Beams, Meteor Scatter (P2-6), Pulse Blasts & Shard Preview Ghosts
  let previewAimUnitId: string | null = null
  let previewAimTarget: Vec3 | null = null
  let previewIsSkill = false

  if (preview) {
    const swapIds = new Set<string>()
    for (const ev of preview.events) {
      if (ev.kind === 'skill') {
        previewAimUnitId = ev.unitId
        previewAimTarget = arenaTileWorldPos(arena, ev.col, ev.row)
        previewIsSkill = true

        // P2-6: Highlight the 4 orthogonal scatter tiles around a hovered Meteor target
        if (ev.skillId === 'meteor') {
          for (const dir of FACING_DIRS) {
            const [dc, dr] = facingVector(dir)
            const nc = ev.col + dc
            const nr = ev.row + dr
            const nCell = arena.cells[nr]?.[nc]
            if (!nCell || nCell.terrain === 'void') continue
            const np = arenaTileWorldPos(arena, nc, nr)
            if (!np) continue
            ctx.pool.add(tileQuad, [np[0], np[1] + 0.047, np[2]], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_BLAST_WASH, 0.94, 'alpha')
            ctx.pool.add(tileDiamondMesh, [np[0], np[1] + 0.054, np[2]], [TILE_SIZE * 0.80, 1, TILE_SIZE * 0.80], 0, C_PULSE_DIAMOND, 0.96, 'additive')
            ctx.pool.add(facingChevronMesh, [np[0], np[1] + 0.062, np[2]], [0.78, 1, 0.78], facingToYaw(dir), C_DISPLACE_HAZARD, 0.98, 'additive')
          }
        }
      } else if (ev.kind === 'swap') {
        swapIds.add(ev.unitId)
        swapIds.add(ev.targetId)
      } else if (ev.kind === 'beam') {
        const caster = getArenaUnit(arena, ev.sourceId)
        if (caster) {
          for (const bc of ev.cells) {
            const bp = arenaTileWorldPos(arena, bc.col, bc.row)
            if (!bp) continue
            ctx.pool.add(tileQuad, [bp[0], bp[1] + 0.048, bp[2]], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_HERO_BEAM_WASH, 0.94, 'alpha')
          }
          renderBeamSegments(ctx, arena, [caster.x, caster.y, caster.z], ev.cells, ev.bends, C_HERO_BEAM_PREVIEW, time, false)
          for (const bend of ev.bends) {
            const bp = arenaTileWorldPos(arena, bend.col, bend.row)
            if (!bp) continue
            ctx.pool.add(tileDiamondMesh, [bp[0], bp[1] + 0.062, bp[2]], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_TELEGRAPH_BEND_GOLD, 1.0, 'additive')
          }
        }
      } else if (ev.kind === 'pulse_detonate') {
        const originPos = arenaTileWorldPos(arena, ev.col, ev.row)
        if (originPos) {
          const blastR = 0.78 + Math.sin(time * 8.5) * 0.09
          ctx.pool.add(flatRing, [originPos[0], originPos[1] + 0.066, originPos[2]], [blastR, 1, blastR], time * 3.0, C_PULSE_RING, 1.0, 'additive')
        }
        for (const dir of FACING_DIRS) {
          const [dc, dr] = facingVector(dir)
          const np = arenaTileWorldPos(arena, ev.col + dc, ev.row + dr)
          if (!np) continue
          ctx.pool.add(tileQuad, [np[0], np[1] + 0.049, np[2]], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_BLAST_WASH, 0.95, 'alpha')
          ctx.pool.add(tileDiamondMesh, [np[0], np[1] + 0.057, np[2]], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_PULSE_DIAMOND, 0.98, 'additive')
        }
      }
    }

    for (const ud of preview.unitDeltas) {
      if (ud.fromCol !== ud.toCol || ud.fromRow !== ud.toRow) {
        const fromPos = arenaTileWorldPos(arena, ud.fromCol, ud.fromRow)
        const toPos = arenaTileWorldPos(arena, ud.toCol, ud.toRow)
        if (fromPos && toPos) {
          const isSwap = swapIds.has(ud.unitId)
          const isChasmKo = !ud.aliveAfter
          const col = isChasmKo ? C_DISPLACE_HAZARD : isSwap ? C_DISPLACE_SWAP : C_DISPLACE_PUSH
          renderDisplacementTrail(ctx, fromPos, toPos, col, time, isChasmKo)
        }
      } else if (ud.hpAfter < ud.hpBefore) {
        const pos = arenaTileWorldPos(arena, ud.toCol, ud.toRow)
        if (pos) {
          const hitR = 0.66 + Math.sin(time * 8.0) * 0.06
          ctx.pool.add(flatRing, [pos[0], pos[1] + 0.062, pos[2]], [hitR, 1, hitR], -time * 2.4, C_DISPLACE_HAZARD, 1.0, 'additive')
        }
      }
    }

    for (const sd of preview.shardDeltas) {
      if (sd.status === 'added' && sd.toCol !== undefined && sd.toRow !== undefined) {
        const pos = arenaTileWorldPos(arena, sd.toCol, sd.toRow)
        if (pos) {
          const phase = sd.toCol * 1.9 + sd.toRow * 2.7
          renderShardModel(ctx, pos, sd.kind, facingToYaw(sd.facingAfter ?? 'e'), phase, time, true)
        }
      } else if (
        sd.status === 'changed' &&
        sd.fromCol !== undefined &&
        sd.fromRow !== undefined &&
        sd.toCol !== undefined &&
        sd.toRow !== undefined
      ) {
        const fromPos = arenaTileWorldPos(arena, sd.fromCol, sd.fromRow)
        const toPos = arenaTileWorldPos(arena, sd.toCol, sd.toRow)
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

  // 7b. Rising spiral turn motes around selectedHeroId during player phase (P2-1)
  if (!enemyPlayback && arena.phase === 'player' && opts.selectedHeroId) {
    const selectedHero = getArenaUnit(arena, opts.selectedHeroId)
    if (selectedHero && selectedHero.alive) {
      const sfx = getFx(ctx, `arena_${selectedHero.id}`)
      ctx.moteTimer += safeDt
      while (ctx.moteTimer >= 0.11) {
        ctx.moteTimer -= 0.11
        const a = time * 5.3
        ctx.particles.spawn({
          mesh: crystalMesh,
          blend: 'additive',
          position: [sfx.pos[0] + Math.cos(a) * 0.48, sfx.pos[1] + 0.1, sfx.pos[2] + Math.sin(a) * 0.48],
          velocity: [-Math.sin(a) * 0.35, 0.9, Math.cos(a) * 0.35],
          spin: 6,
          scale: [0.06, 0.09, 0.06],
          endScale: 0.2,
          color: C_ALLY_MOTE,
          unlit: 1,
          life: 0.95
        })
      }
    }
  }

  // 8. 3D Units (Heroes + Enemies, including dying units until DEATH_TOTAL / chasm plunge)
  const visibleUnits = enemyPlayback ? getArenaPlaybackUnits(enemyPlayback, arena.units) : arena.units
  for (const unit of visibleUnits) {
    const aimForThisUnit = unit.id === previewAimUnitId ? previewAimTarget : null
    renderArenaUnit(
      ctx,
      arena,
      unit,
      animDt,
      fxDt,
      time,
      unit.id === opts.selectedHeroId,
      enemyPlayback,
      aimForThisUnit,
      previewIsSkill
    )
  }

  // 9. Weather particles, transient beam/AoE VFX, battle VFX & particle emission (P0-3, P1-4)
  const atmo = resolveArenaAtmosphere(arena)
  stepArenaWeatherParticles(ctx, atmo.weather, arena.cols, arena.rows, safeDt, time)
  stepAndRenderArenaTransientVfx(ctx, fxDt, time)
  ctx.vfx.update(fxDt)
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
