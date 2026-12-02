import { color, mesh } from 'ridgetop'
import type { Color, InstanceBatch, LowPolyRenderer, Matrix, Vec3, createAnimator, createMeshPool, createParticles, createShadowBatch } from 'ridgetop'
import type { buildCampDioramaBatches } from '../art.ts'
import { CLIP_IMPACT } from '../animations.ts'
import type { UnitClipName } from '../animations.ts'
import type { StrikeShape, createBattleVfx } from '../vfx.ts'
import type { createActionCameraState } from '../action-camera.ts'
import type { createCrownshardCampShaders } from '../camp-shaders.ts'
import type { createCrownshardBattleShaders, createCrownshardWorldMapShaders } from '../atmosphere-shaders.ts'
import type { ShiftedBattleLighting } from '../weather.ts'
import type { GridCursorRenderSpec } from '../grid-cursor.ts'
import type { AttackArc, BattleState, BossTelegraphElement, CombatForecast, DisplacementKind, WorldMapEvent } from '../types.ts'

export const C_MOVE_TILE: Color = [0.22, 0.80, 1.0, 0.34]

export const C_MOVE_BORDER: Color = [0.84, 0.97, 1.0, 0.94]

export const C_DEPLOY_TILE: Color = [0.16, 0.54, 1.0, 0.36]

export const C_DEPLOY_TILE_HOVER: Color = [0.34, 0.86, 1.0, 0.48]

export const C_DEPLOY_BORDER: Color = [0.58, 0.90, 1.0, 0.96]

export const C_DEPLOY_SEL_RING: Color = [1.0, 0.88, 0.36, 0.98]

export const C_OBJ_SEIZE_TILE: Color = [1.0, 0.82, 0.22, 0.34]

export const C_OBJ_SEIZE_GOLD: Color = [1.0, 0.90, 0.38, 0.98]

export const C_OBJ_SEIZE_BEAM: Color = [1.0, 0.86, 0.34, 0.22]

export const C_OBJ_DEFEND_TILE: Color = [0.22, 0.90, 0.96, 0.30]

export const C_OBJ_DEFEND_CYAN: Color = [0.34, 0.96, 1.0, 0.96]

export const C_OBJ_DEFEND_BEAM: Color = [0.32, 0.92, 0.96, 0.20]

export const C_OBJ_DEFEND_BREACH: Color = [1.0, 0.22, 0.26, 0.96]

export const C_OBJ_ASSASSINATE: Color = [1.0, 0.22, 0.32, 0.98]

export const C_OBJ_CHEST_WOOD = color('8c5228')

export const C_OBJ_CHEST_GOLD = color('ffd44f')

export const C_ATTACK_TILE: Color = [1.0, 0.32, 0.14, 0.42]

export const C_ATTACK_MARK: Color = [1.0, 0.94, 0.80, 0.98]

export const C_FREE_RANGE_TILE: Color = [0.76, 0.86, 1.0, 0.12]

export const C_FREE_RANGE_MARK: Color = [0.86, 0.92, 1.0, 0.42]

export const C_FRIENDLY_FIRE_TILE: Color = [0.98, 0.18, 0.58, 0.56]

export const C_FRIENDLY_FIRE_MARK: Color = [1.0, 0.92, 0.97, 0.98]

export const C_MOVE_ATTACK_TILE: Color = [1.0, 0.68, 0.10, 0.42]

export const C_MOVE_ATTACK_MARK: Color = [1.0, 0.96, 0.72, 0.98]

export const C_ALLY_TARGET: Color = [0.24, 0.92, 0.74, 0.38]

export const C_ALLY_MARK: Color = [0.94, 1.0, 0.97, 0.98]

export const C_AOE_PREVIEW: Color = [1.0, 0.84, 0.24, 0.42]

export const C_AOE_MARK: Color = [1.0, 0.97, 0.78, 0.98]

export const C_DANGER_TILE: Color = [0.96, 0.34, 0.16, 0.22]

export const C_FOG_TILE: Color = [0.09, 0.11, 0.22, 0.66]

export const C_FOG_MIST: Color = [0.22, 0.19, 0.38, 0.34]

export const C_FOG_SHROUD_UNIT: Color = [0.16, 0.20, 0.34, 0.34]

export const C_DANGER_TILE_HIGH: Color = [0.96, 0.24, 0.16, 0.30]

export const C_DANGER_HATCH: Color = [1.0, 0.72, 0.30, 0.56]

export const C_DANGER_CORNER: Color = [1.0, 0.56, 0.22, 0.74]

export const TELEGRAPH_PALETTE: Record<BossTelegraphElement, {
  readonly wash: Color
  readonly hatch: Color
  readonly border: Color
  readonly ring: Color
  readonly rune: Color
  readonly beam: Color
}> = {
  shadow: {
    wash: [0.88, 0.12, 0.42, 0.44],
    hatch: [1.0, 0.32, 0.68, 0.76],
    border: [1.0, 0.28, 0.56, 0.96],
    ring: [0.96, 0.34, 1.0, 0.96],
    rune: [1.0, 0.44, 0.86, 0.98],
    beam: [0.92, 0.22, 0.68, 0.22]
  },
  fire: {
    wash: [0.98, 0.22, 0.08, 0.44],
    hatch: [1.0, 0.54, 0.16, 0.78],
    border: [1.0, 0.36, 0.12, 0.98],
    ring: [1.0, 0.74, 0.22, 0.96],
    rune: [1.0, 0.66, 0.24, 0.98],
    beam: [1.0, 0.36, 0.14, 0.24]
  },
  frost: {
    wash: [0.16, 0.70, 1.0, 0.40],
    hatch: [0.68, 0.96, 1.0, 0.78],
    border: [0.42, 0.92, 1.0, 0.98],
    ring: [0.82, 0.98, 1.0, 0.96],
    rune: [0.66, 0.95, 1.0, 0.98],
    beam: [0.36, 0.88, 1.0, 0.22]
  },
  holy: {
    wash: [1.0, 0.72, 0.14, 0.40],
    hatch: [1.0, 0.92, 0.46, 0.76],
    border: [1.0, 0.84, 0.28, 0.98],
    ring: [1.0, 0.94, 0.54, 0.96],
    rune: [1.0, 0.88, 0.42, 0.98],
    beam: [1.0, 0.84, 0.30, 0.22]
  },
  arcane: {
    wash: [0.56, 0.24, 1.0, 0.42],
    hatch: [0.80, 0.56, 1.0, 0.78],
    border: [0.72, 0.44, 1.0, 0.98],
    ring: [0.88, 0.68, 1.0, 0.96],
    rune: [0.84, 0.58, 1.0, 0.98],
    beam: [0.68, 0.38, 1.0, 0.22]
  }
}

export const C_PHASE2_AURA_CRIMSON: Color = [1.0, 0.22, 0.46, 0.92]

export const C_PHASE2_AURA_GOLD: Color = [1.0, 0.84, 0.30, 0.94]

export const C_ENEMY_MOVE_TILE: Color = [0.92, 0.54, 0.14, 0.24]

export const C_ENEMY_MOVE_DASH: Color = [1.0, 0.82, 0.36, 0.90]

export const C_ENEMY_REACH_TILE: Color = [0.98, 0.22, 0.18, 0.28]

export const C_ENEMY_REACH_HATCH: Color = [1.0, 0.62, 0.34, 0.82]

export const C_FLANK_WARN: Color = [1.0, 0.78, 0.16, 0.96]

export const C_BACKSTAB_WARN: Color = [1.0, 0.24, 0.66, 0.98]

export const C_ZOC_PERIMETER: Color = [1.0, 0.44, 0.14, 0.16]

export const C_ZOC_PERIMETER_MARK: Color = [1.0, 0.60, 0.22, 0.56]

export const C_MOVE_PATH_STEP: Color = [0.46, 0.94, 1.0, 0.92]

export const C_OA_WARN_TILE: Color = [1.0, 0.30, 0.10, 0.52]

export const C_OA_WARN_MARK: Color = [1.0, 0.78, 0.22, 0.98]

export const C_OA_ARC: Color = [1.0, 0.36, 0.14, 0.98]

export const C_OA_SENTINEL_RING: Color = [1.0, 0.42, 0.14, 0.96]

export const C_HOVER_TILE: Color = [1.0, 0.98, 0.90, 0.28]

export const C_HOVER_BORDER: Color = [1.0, 1.0, 1.0, 0.98]

export const C_APPROACH_RING: Color = [0.42, 0.95, 1.0, 0.96]

export const C_TARGET_RETICLE: Color = [1.0, 0.32, 0.22, 0.96]

export const C_EMPTY_RETICLE: Color = [0.76, 0.84, 0.98, 0.78]

export const C_FORECAST_ARC: Color = [1.0, 0.80, 0.26, 0.94]

export const C_FORECAST_ALLY_ARC: Color = [0.44, 0.98, 0.68, 0.94]

export const C_FORECAST_FF_ARC: Color = [1.0, 0.34, 0.68, 0.96]

export const C_PINCER_GOLD: Color = [1.0, 0.86, 0.32, 0.98]

export const C_PINCER_CYAN: Color = [0.34, 0.96, 0.94, 0.96]

export const C_DISPLACE_PUSH: Color = [0.34, 0.96, 1.0, 0.96]

export const C_DISPLACE_HAZARD: Color = [1.0, 0.42, 0.16, 0.98]

export const C_DISPLACE_SWAP: Color = [0.80, 0.50, 1.0, 0.96]

export const C_FACING_ALLY: Color = [0.64, 0.95, 1.0, 0.96]

export const C_FACING_ENEMY: Color = [1.0, 0.48, 0.22, 0.96]

export const C_PICKER_SAFE: Color = [0.30, 0.96, 0.74, 0.96]

export const C_PICKER_SAFE_DIM: Color = [0.26, 0.80, 0.66, 0.62]

export const C_PICKER_FLANK: Color = [1.0, 0.74, 0.16, 0.98]

export const C_PICKER_FLANK_DIM: Color = [0.96, 0.64, 0.14, 0.66]

export const C_PICKER_BACK: Color = [1.0, 0.24, 0.28, 0.98]

export const C_PICKER_BACK_DIM: Color = [0.94, 0.22, 0.26, 0.70]

export const C_PICKER_SEL_RING: Color = [1.0, 0.94, 0.56, 0.98]

export const C_PICKER_CONFIRM: Color = [1.0, 0.88, 0.34, 0.96]

export const C_ACTIVE_RING: Color = [1.0, 0.85, 0.32, 0.96]

export const C_SELECT_RING: Color = [0.70, 0.94, 1.0, 0.82]

export const C_ENEMY_RING: Color = [0.98, 0.32, 0.30, 0.78]

export const C_ALLY_RING: Color = [0.40, 0.82, 1.0, 0.62]

export const C_SPOTLIGHT_ALLY: Color = [0.38, 0.94, 1.0, 0.96]

export const C_SPOTLIGHT_ALLY_BEAM: Color = [0.42, 0.94, 1.0, 0.24]

export const C_SPOTLIGHT_ENEMY: Color = [1.0, 0.48, 0.30, 0.96]

export const C_SPOTLIGHT_ENEMY_BEAM: Color = [1.0, 0.44, 0.28, 0.24]

export const C_SPOTLIGHT_GOLD: Color = [1.0, 0.92, 0.46, 0.94]

export const C_STAR2_GOLD = color('f5c84c')

export const C_STAR3_HALO: Color = [1.0, 0.88, 0.44, 0.86]

export const C_FIRE_CORE = color('ff8f38')

export const C_FIRE_TIP = color('ffe980')

export const C_FROST = color('84e8ff')

export const C_ARCANE = color('ad84ff')

export const C_HOLY = color('fff0a0')

export const C_SHADOW = color('cc64ff')

export const C_HEAL = color('68ffa8')

export const C_TAUNT = color('ff5944')

export const C_HASTE = color('42f5d4')

export const C_POISON = color('8dff4f')

export const C_VENOM = color('b44cff')

export const C_SHIELD: Color = [0.46, 0.86, 1.0, 0.38]

export const C_HIT_FLASH = color('ffffff')

export const C_CAMP_SKY = color('465a78')

export const C_ARROW = color('f1dfb4')

export const C_DUST: Color = [0.88, 0.82, 0.70, 0.55]

export const C_ALLY_MOTE = color('ffe58a')

export const C_ENEMY_MOTE = color('ff8a6e')

export const C_ALLY_SOUL = color('9fe8ff')

export const C_ENEMY_SOUL = color('d58cff')

export const C_WOOD_TIMBER = color('9e5f38')

export const C_WOOD_TIMBER_DARK = color('6e4026')

export const C_IRON_BAND = color('48546b')

export const C_CRACKED_STONE = color('8c94a8')

export const C_CRACKED_STONE_HI = color('aeb6c9')

export const C_CRACKED_FISSURE = color('262938')

export const C_CRACKED_GLOW: Color = [1.0, 0.56, 0.18, 0.96]

export const C_CRACKED_GLOW_HOT: Color = [1.0, 0.34, 0.14, 0.98]

export const C_COVER_SHATTER_RING: Color = [1.0, 0.42, 0.16, 0.98]

export const C_COVER_HIT_RING: Color = [1.0, 0.78, 0.24, 0.94]

export const C_GRASS_BLADE = color('49a354')

export const C_GRASS_TIP = color('72c96b')

export const C_CURSE_DIM = color('4a3c5e')

export const C_ICE_SHEEN: Color = [0.82, 0.97, 1.0, 0.42]

export const C_GEYSER_RING: Color = [1.0, 0.44, 0.16, 0.85]

export const C_GEYSER_WARN: Color = [1.0, 0.52, 0.18, 0.45]

export const C_ALTAR_RING: Color = [0.80, 0.36, 1.0, 0.78]

export const C_KO_3: Color = [1.0, 0.78, 0.24, 0.94]

export const C_KO_2: Color = [1.0, 0.48, 0.16, 0.96]

export const C_KO_1: Color = [1.0, 0.22, 0.24, 0.98]

export const C_REVIVE_TILE: Color = [1.0, 0.82, 0.28, 0.44]

export const C_REVIVE_MARK: Color = [1.0, 0.96, 0.78, 0.98]

export const C_CURSOR_NORMAL: Color = [1.0, 0.86, 0.28, 0.98]

export const C_CURSOR_NORMAL_GLOW: Color = [1.0, 0.94, 0.56, 0.92]

export const C_CURSOR_ATTACK: Color = [1.0, 0.34, 0.24, 0.98]

export const C_CURSOR_ATTACK_GLOW: Color = [1.0, 0.58, 0.34, 0.94]

export const C_CURSOR_ALLY: Color = [0.24, 0.96, 0.78, 0.98]

export const C_CURSOR_ALLY_GLOW: Color = [0.58, 1.0, 0.88, 0.92]

export const C_CURSOR_DEPLOY: Color = [0.30, 0.86, 1.0, 0.98]

export const C_CURSOR_DEPLOY_GLOW: Color = [0.68, 0.96, 1.0, 0.94]

export const C_RAIN_STREAK: Color = [0.74, 0.90, 1.0, 0.56]

export const C_RAIN_SPLASH: Color = [0.76, 0.92, 1.0, 0.44]

export const C_BLIZZARD_SNOW: Color = [0.90, 0.97, 1.0, 0.84]

export const C_BLIZZARD_MIST: Color = [0.76, 0.92, 1.0, 0.18]

export const C_DUSK_FIREFLY: Color = [1.0, 0.80, 0.38, 0.88]

export const C_DUSK_EMBER: Color = [1.0, 0.54, 0.36, 0.78]

export const C_DUSK_GLOW: Color = [0.92, 0.50, 0.78, 0.34]

/** Death timing: topple clip, then sink + shrink into a soul-mote burst. */
export const DEATH_SINK_START = 1.0

export const DEATH_SINK_TIME = 0.7

export const DEATH_TOTAL = DEATH_SINK_START + DEATH_SINK_TIME

/** Basic-attack strike trail shape per attack clip (weapon-specific swing arcs). */
export const STRIKE_BY_CLIP: Partial<Record<UnitClipName, StrikeShape>> = {
  attack: 'slash',
  attack_overhead: 'overhead',
  attack_heavy: 'overhead',
  attack_axe: 'diagonal',
  attack_dark_cleave: 'dark',
  attack_thrust: 'thrust',
  attack_stab: 'thrust',
  attack_daggers: 'twin',
  attack_mace: 'mace',
  attack_pound: 'pound'
}

/** Seconds into a clip at which its blow lands / spell releases. */
export function impactOf(clip: UnitClipName): number {
  return CLIP_IMPACT[clip] ?? 0.16
}

export interface PendingHit {
  t: number
  arc: AttackArc
  crit: boolean
  blocked: boolean
  absorbed: number
  fromX: number
  fromZ: number
  hasAttacker: boolean
}

export const ADD_JOINTS = ['body', 'head', 'armL', 'armR', 'legL', 'legR', 'cape'] as const

/** Flat ground-hugging directional facing chevron pointing down +Z outside the unit ring. */
export const facingChevronMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  function tri(a: Vec3, b: Vec3, c: Vec3) {
    const n = pos.length / 3
    pos.push(...a, ...b, ...c, ...a, ...c, ...b)
    idx.push(n, n + 1, n + 2, n + 3, n + 4, n + 5)
  }
  const y = 0.0
  // Crisp forward chevron arrowhead placed at z = 0.56..0.84
  tri([0, y, 0.86], [-0.20, y, 0.56], [0, y, 0.64])
  tri([0, y, 0.86], [0, y, 0.64], [0.20, y, 0.56])
  return mesh(pos, idx)
})()

/** Bold ground-plane directional arrow centered at origin pointing along +Z for the Wait-to-Face picker. */
export const facingArrowMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  function tri(a: Vec3, b: Vec3, c: Vec3) {
    const n = pos.length / 3
    pos.push(...a, ...b, ...c, ...a, ...c, ...b)
    idx.push(n, n + 1, n + 2, n + 3, n + 4, n + 5)
  }
  const y = 0.0
  // Arrowhead
  tri([0, y, 0.48], [-0.36, y, 0.02], [0.36, y, 0.02])
  // Stem
  tri([-0.14, y, 0.05], [-0.14, y, -0.32], [0.14, y, 0.05])
  tri([0.14, y, 0.05], [-0.14, y, -0.32], [0.14, y, -0.32])
  return mesh(pos, idx)
})()

/** Tapered double-sided octagonal light shaft for turn-order hover spotlight beacons (base radius 1, height 1). */
export const spotlightBeamMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  const sides = 8
  const rBot = 0.68
  const rTop = 0.46
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2
    const a1 = ((i + 1) / sides) * Math.PI * 2
    const c0 = Math.cos(a0), s0 = Math.sin(a0)
    const c1 = Math.cos(a1), s1 = Math.sin(a1)
    const n = pos.length / 3
    pos.push(
      c0 * rBot, 0, s0 * rBot,
      c1 * rBot, 0, s1 * rBot,
      c1 * rTop, 1, s1 * rTop,
      c0 * rTop, 1, s0 * rTop
    )
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3, n, n + 2, n + 1, n, n + 3, n + 2)
  }
  return mesh(pos, idx)
})()

/** Build a flat ground-plane mesh from a list of 2D XZ quads (double-sided, unit tile scale [-0.5..0.5]). */
export function flatOverlayMesh(rects: readonly (readonly [number, number, number, number])[]) {
  const pos: number[] = []
  const idx: number[] = []
  function quadXZ(x0: number, z0: number, x1: number, z1: number) {
    const n = pos.length / 3
    pos.push(x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1)
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3, n, n + 2, n + 1, n, n + 3, n + 2)
  }
  for (const [x0, z0, x1, z1] of rects) quadXZ(x0, z0, x1, z1)
  return mesh(pos, idx)
}

/** Build a flat ground-plane mesh from arbitrary 2D XZ line segments with given half-width. */
export function flatSegmentsMesh(segs: readonly (readonly [number, number, number, number])[], halfW: number) {
  const pos: number[] = []
  const idx: number[] = []
  for (const [x0, z0, x1, z1] of segs) {
    const dx = x1 - x0
    const dz = z1 - z0
    const len = Math.hypot(dx, dz) || 1
    const nx = (-dz / len) * halfW
    const nz = (dx / len) * halfW
    const n = pos.length / 3
    pos.push(
      x0 - nx, 0, z0 - nz,
      x0 + nx, 0, z0 + nz,
      x1 + nx, 0, z1 + nz,
      x1 - nx, 0, z1 - nz
    )
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3, n, n + 2, n + 1, n, n + 3, n + 2)
  }
  return mesh(pos, idx)
}

/** Colorblind-safe tile shape overlays (distinct silhouettes readable even in pure grayscale!). */
// 1. Hollow Square Frame + small center dot -> MOVE tile / Hover cursor
export const tileFrameMesh = flatOverlayMesh([
  [-0.47, -0.47, 0.47, -0.39],
  [-0.47, 0.39, 0.47, 0.47],
  [-0.47, -0.39, -0.39, 0.39],
  [0.39, -0.39, 0.47, 0.39]
])

export const tileDotMesh = flatOverlayMesh([[-0.08, -0.08, 0.08, 0.08]])

// 2. Bold Diagonal X Crosshair -> DIRECT ATTACK / FRIENDLY FIRE target
export const tileCrossMesh = flatSegmentsMesh([
  [-0.30, -0.30, 0.30, 0.30],
  [0.30, -0.30, -0.30, 0.30]
], 0.055)

// 2b. Crossed-Swords Warning Emblem (blades + crossguards) -> OPPORTUNITY ATTACK provoked tile!
export const tileCrossedSwordsMesh = flatSegmentsMesh([
  [-0.34, 0.34, 0.34, -0.34],
  [0.34, 0.34, -0.34, -0.34],
  [-0.28, 0.12, -0.12, 0.28],
  [0.28, 0.12, 0.12, 0.28]
], 0.052)

// 3. Four Corner L-Brackets [ ] -> Attack lock-on / Free skill range footprint
export const tileCornersMesh = flatOverlayMesh([
  [-0.46, -0.46, -0.22, -0.39], [-0.46, -0.46, -0.39, -0.22],
  [0.22, -0.46, 0.46, -0.39], [0.39, -0.46, 0.46, -0.22],
  [-0.46, 0.39, -0.22, 0.46], [-0.46, 0.22, -0.39, 0.46],
  [0.22, 0.39, 0.46, 0.46], [0.39, 0.22, 0.46, 0.46]
])

// 4. Bold Medical/Support Plus (+) -> ALLY HEAL / SHIELD target
export const tilePlusMesh = flatOverlayMesh([
  [-0.075, -0.28, 0.075, 0.28],
  [-0.28, -0.075, 0.28, 0.075]
])

// 5. Bold Hollow Diamond -> MOVE+ATTACK / AoE Blast Preview / Enemy Ground Ring!
export const tileDiamondMesh = flatSegmentsMesh([
  [0, -0.42, 0.42, 0],
  [0.42, 0, 0, 0.42],
  [0, 0.42, -0.42, 0],
  [-0.42, 0, 0, -0.42]
], 0.045)

// 6. Parallel Diagonal Hazard Hatching -> ENEMY DANGER ZONE / ATTACK REACH (distinct from X, +, Square, Diamond!)
export const tileHazardHatchMesh = flatSegmentsMesh([
  [-0.36, -0.06, -0.06, -0.36],
  [-0.34, 0.34, 0.34, -0.34],
  [0.06, 0.36, 0.36, 0.06]
], 0.028)

// 7. Diagonal Diamond-Corner Bevel Ticks -> Subtle DANGER ZONE perimeter without clashing with Move solid frame
export const tileDangerCornersMesh = flatSegmentsMesh([
  [-0.44, -0.26, -0.26, -0.44],
  [0.26, -0.44, 0.44, -0.26],
  [0.44, 0.26, 0.26, 0.44],
  [-0.26, 0.44, -0.44, 0.26]
], 0.032)

// 8. Dashed Square Perimeter -> Inspected ENEMY MOVE RANGE (distinct from Hero's solid frame!)
export const tileDashedFrameMesh = flatSegmentsMesh([
  [-0.42, -0.43, -0.14, -0.43], [0.14, -0.43, 0.42, -0.43],
  [-0.42, 0.43, -0.14, 0.43], [0.14, 0.43, 0.42, 0.43],
  [-0.43, -0.42, -0.43, -0.14], [-0.43, 0.14, -0.43, 0.42],
  [0.43, -0.42, 0.43, -0.14], [0.43, 0.14, 0.43, 0.42]
], 0.034)

// 9. Double-Chevron Warning Arrowhead -> FLANK / BACKSTAB directional threat indicator (pointing along +Z)
export const flankWarningChevronMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  function tri(a: Vec3, b: Vec3, c: Vec3) {
    const n = pos.length / 3
    pos.push(...a, ...b, ...c, ...a, ...c, ...b)
    idx.push(n, n + 1, n + 2, n + 3, n + 4, n + 5)
  }
  const y = 0.0
  // Outer sharp chevron
  tri([0, y, 0.42], [-0.24, y, 0.10], [0, y, 0.20])
  tri([0, y, 0.42], [0, y, 0.20], [0.24, y, 0.10])
  // Inner trailing chevron
  tri([0, y, 0.12], [-0.20, y, -0.16], [0, y, -0.06])
  tri([0, y, 0.12], [0, y, -0.06], [0.20, y, -0.16])
  return mesh(pos, idx)
})()

// 10. Low-poly battlefield treasure chest coffer (used by Seize objective chest markers)
export const chestMarkerMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  function addBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const n = pos.length / 3
    pos.push(
      x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, // back
      x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1  // front
    )
    const faces = [
      [0, 2, 1], [0, 3, 2], // -Z
      [4, 5, 6], [4, 6, 7], // +Z
      [0, 1, 5], [0, 5, 4], // -Y
      [3, 7, 6], [3, 6, 2], // +Y
      [0, 4, 7], [0, 7, 3], // -X
      [1, 2, 6], [1, 6, 5]  // +X
    ]
    for (const [a, b, c] of faces) idx.push(n + a, n + b, n + c)
  }
  // Main chest body + beveled top lid
  addBox(-0.32, 0.02, -0.22, 0.32, 0.34, 0.22)
  addBox(-0.34, 0.34, -0.24, 0.34, 0.48, 0.24)
  return mesh(pos, idx)
})()

// 11. Sculpted 3D 4-corner tactical board cursor brackets (unit tile scale [-0.5..0.5], raised corner posts)
export const gridCursorBracketsMesh = (() => {
  const pos: number[] = []
  const idx: number[] = []
  function addBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const n = pos.length / 3
    pos.push(
      x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
      x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1
    )
    const faces = [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [3, 7, 6], [3, 6, 2],
      [0, 4, 7], [0, 7, 3],
      [1, 2, 6], [1, 6, 5]
    ]
    for (const [a, b, c] of faces) idx.push(n + a, n + b, n + c)
  }
  const outer = 0.49
  const thick = 0.08
  const arm = 0.27
  const hArm = 0.09
  const hPost = 0.18
  const corners: readonly (readonly [number, number])[] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1]
  ]
  for (const [sx, sz] of corners) {
    const ox = sx * outer
    const oz = sz * outer
    const ix = sx * (outer - thick)
    const iz = sz * (outer - thick)
    const ax = sx * (outer - arm)
    const az = sz * (outer - arm)
    // X-axis L-arm
    addBox(Math.min(ox, ax), 0, Math.min(oz, iz), Math.max(ox, ax), hArm, Math.max(oz, iz))
    // Z-axis L-arm
    addBox(Math.min(ox, ix), 0, Math.min(oz, az), Math.max(ox, ix), hArm, Math.max(oz, az))
    // Sculpted raised corner post
    addBox(Math.min(ox, ix), 0, Math.min(oz, iz), Math.max(ox, ix), hPost, Math.max(oz, iz))
  }
  return mesh(pos, idx)
})()

export interface CrownshardRenderOptions {
  readonly gridCursor?: GridCursorRenderSpec | null
}

export function vfxColor(style: 'slash' | 'arrow' | 'arcane' | 'fire' | 'frost' | 'holy' | 'shadow' | 'gold'): Color {
  if (style === 'fire') return C_FIRE_CORE
  if (style === 'frost') return C_FROST
  if (style === 'arcane') return C_ARCANE
  if (style === 'holy' || style === 'gold') return C_HOLY
  if (style === 'shadow') return C_SHADOW
  return C_FIRE_TIP
}

export type Animator = ReturnType<typeof createAnimator<UnitClipName>>

/** Presentation-only per-unit animation state (never read by the simulation). */
export interface UnitFx {
  readonly anim: Animator
  readonly seed: number
  readonly seed2: number
  yaw: number
  lastState: string
  lastTimer: number
  action: UnitClipName | null
  actionT: number
  actionDur: number
  wasAlive: boolean
  wasDowned: boolean
  deathT: number
  kbX: number
  kbZ: number
  slideFromX: number
  slideFromY: number
  slideFromZ: number
  slideT: number
  slideDur: number
  slideArc: number
  slideKind: DisplacementKind | null
  lastCol: number
  lastRow: number
  lastElev: number
  landT: number
  landAmp: number
  pendingReady: boolean
  celebrateDelay: number
  stanceW: number
  fidgetTimer: number
  fidgetCount: number
  /** Clip chosen by a VFX event (skill/special/weapon) for the next attack/cast edge. */
  pendingClip: UnitClipName | null
  /** Hit reaction waiting for the attacker's clip to connect. */
  hitQueue: PendingHit | null
  /** Status onset reaction waiting for the current action to finish. */
  statusQueue: UnitClipName | null
  flashT: number
  simYaw: number
  prevBurn: number
  prevSlow: number
  prevStun: number
  prevEmpower: number
  prevTaunt: number
  prevHaste: number
  prevPoison: number
  auraTimer: number
  deathClip: UnitClipName
  readonly pos: [number, number, number]
  readonly scl: [number, number, number]
  readonly additive: Record<string, { rotation: [number, number, number] }>
}

export interface Shot {
  style: 'arrow' | 'arcane' | 'fire' | 'frost' | 'holy' | 'shadow'
  from: Vec3
  to: Vec3
  peak: number
  age: number
  life: number
  trail: number
  delay: number
}

export interface WorldMap3DRenderOpts {
  readonly dt: number
  readonly width: number
  readonly height: number
  readonly time: number
  readonly selectedStageId: string
  readonly recommendedStageId?: string
  readonly clearedIds: ReadonlySet<string>
  readonly unlockedIds: ReadonlySet<string>
  readonly visibleStageIds?: ReadonlySet<string>
  readonly mastered3StarIds?: ReadonlySet<string>
  readonly selectedEventId?: string | null
  readonly events?: readonly WorldMapEvent[]
}

export const C_WM_OCEAN_SKY = color('132438')

export const C_WM_OCEAN_BASIN = color('1e4d70')

export const C_WM_WOOD_DARK = color('3b2316')

export const C_WM_WOOD_RIM = color('6e4226')

export const C_WM_BRASS = color('d9ab48')

export const C_WM_ROAD_STORY = color('e8c470')

export const C_WM_ROAD_LAND = color('b8a98e')

export const C_WM_ROAD_SEA = color('85d4f5')

export const C_WM_PIN_SELECTED = color('ffe870')

export const C_WM_PIN_FRONTIER = color('ffbe3b')

export const C_WM_PIN_BOSS = color('ff4769')

export const C_WM_PIN_CLEARED = color('48d68d')

export const C_WM_PIN_LOCKED = color('6b758c')

export const C_WM_PIN_SOON = color('a373db')

export const C_WM_STAFF = color('e8d8b0')

export const C_WM_WATER_GLINT: Color = [0.64, 0.92, 1.0, 0.72]

export const C_WM_MAGMA_GLOW = color('ff7426')

export const C_WM_AETHER_CRYSTAL = color('7cf0ff')

export const C_WM_EVENT_MERCHANT = color('ffd44f')

export const C_WM_EVENT_AMBUSH = color('ff4558')

export const C_WM_EVENT_GAUNTLET = color('c470ff')

export interface SceneSharedState {
  renderer: LowPolyRenderer
  campBatches: ReturnType<typeof buildCampDioramaBatches>
  campShaders: ReturnType<typeof createCrownshardCampShaders>
  battleShaders: ReturnType<typeof createCrownshardBattleShaders>
  worldMapShaders: ReturnType<typeof createCrownshardWorldMapShaders>
  worldMapStaticBatches: InstanceBatch[] | null
  cachedBoardKey: string
  appliedLightingKey: string
  boardBatches: InstanceBatch[]
  boardBraziers: Vec3[]
  pool: ReturnType<typeof createMeshPool>
  particles: ReturnType<typeof createParticles>
  cachedBattleLighting: ShiftedBattleLighting | null
  unitFx: Map<string, UnitFx>
  shots: Shot[]
  shadows: ReturnType<typeof createShadowBatch>
  lastMatrix: Matrix
  hoveredCell: { col: number; row: number } | null
  activeGridCursor: GridCursorRenderSpec | null
  activeForecast: CombatForecast | null
  dangerZoneVisible: boolean
  inspectedEnemyUid: string | null
  spotlightUnitUid: string | null
  cameraYawTarget: number
  cameraYawActual: number
  DEFAULT_CAMERA_PITCH: 0.72
  MIN_CAMERA_PITCH: 0.28
  MAX_CAMERA_PITCH: 1.38
  cameraPitch: number
  cameraPitchActual: number
  cameraZoom: number
  cameraZoomActual: number
  cameraPanX: number
  cameraPanZ: number
  lastBoardCols: number
  lastBoardRows: number
  MIN_CAMERA_ZOOM: 0.58
  MAX_CAMERA_ZOOM: 1.38
  actionCam: ReturnType<typeof createActionCameraState>
  actionCameraSceneEnabled: boolean
  campFraming: 'title' | 'camp' | 'armory' | 'story' | 'world'
  campShift: number
  armoryFocusW: number
  armoryFocusX: number
  armoryFocusZ: number
  campEquipPulse: Map<string, { t: number; dur: number; color: Color; spawned: boolean; }>
  fireTimer: number
  lastBattle: BattleState | null
  lastFloatId: number
  lastActiveUid: string | null
  hitStop: number
  moteTimer: number
  hazardParticleTimer: number
  weatherParticleTimer: number
  weatherSeed: number
  localShake: number
  vfx: ReturnType<typeof createBattleVfx>
}
