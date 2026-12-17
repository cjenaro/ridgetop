import { quaternionFromEuler } from 'ridgetop'
import type { Color, Vec3 } from 'ridgetop'
import { crystalMesh, flatRing, roundPebble, smoothCyl } from '../art.ts'
import {
  attackClipFor,
  castClipFor,
  hitClipFor
} from '../animations.ts'
import type { UnitClipName } from '../animations.ts'
import { triggerActionCameraCue } from '../action-camera.ts'
import {
  findArenaMovePath,
  getArenaShardAt,
  getArenaUnit
} from '../arena-sim.ts'
import type {
  ArenaShard,
  ArenaSimEvent,
  ArenaSkillId,
  ArenaState,
  ArenaUnit
} from '../arena-sim.ts'
import type { ArenaEnemyBeatVisual } from '../app/arena-controller.ts'
import { TILE_SIZE, facingToYaw, gridToWorld } from '../types.ts'
import type { BattleWeatherId, FacingDir, GridCoord } from '../types.ts'
import { VFX_COLORS } from '../vfx.ts'
import {
  C_BLIZZARD_MIST,
  C_BLIZZARD_SNOW,
  C_DISPLACE_HAZARD,
  C_DISPLACE_PUSH,
  C_DISPLACE_SWAP,
  C_DUSK_EMBER,
  C_DUSK_FIREFLY,
  C_DUSK_GLOW,
  C_RAIN_SPLASH,
  C_RAIN_STREAK,
  STRIKE_BY_CLIP,
  impactOf
} from './mesh-bank.ts'
import type { SceneSharedState } from './mesh-bank.ts'
import { getFx, spawnDust, startAction } from './unit-vfx.ts'

// =========================================================================
// SKILL -> SKELETAL CLIP MAPPING (P0-2)
// =========================================================================

export const ARENA_SKILL_CLIPS: Readonly<Record<ArenaSkillId, UnitClipName>> = {
  shield_ram: 'sk_shield_bash',
  strike: 'attack_overhead',
  meteor: 'sk_starfall',
  gravity_well: 'sk_ember_nova',
  kinetic_shot: 'sk_piercing_arrow',
  beacon_swap: 'cast'
}

export const ARENA_MOVE_SPEED = 5.2 // tiles per second (P1-1)
export const ARENA_SLIDE_SEC_PER_TILE = 0.18
export const ARENA_BOUNCE_DURATION = 0.16
export const ARENA_CHASM_PLUNGE_DURATION = 0.42
export const ARENA_SHARD_ROTATE_DURATION = 0.22
export const ARENA_SHARD_SLIDE_DURATION = 0.18

// =========================================================================
// PER-SCENE ARENA VISUAL STATE
// =========================================================================

export interface ArenaUnitMotion {
  initialized: boolean
  lastCol: number
  lastRow: number
  lastHp: number
  lastAlive: boolean
  lastY: number
  /** Remaining tile-by-tile BFS path waypoints. */
  path: GridCoord[]
  pathSegFrom: [number, number, number]
  pathSegTo: [number, number, number]
  pathSegT: number
  pathSegDur: number
  pathElevDelta: number
  /** Forced displacement / bounce / chasm plunge state. */
  slideKind: null | 'slide' | 'cliff_drop' | 'swap' | 'bounce' | 'chasm_ko'
  slideFrom: [number, number, number]
  slideTo: [number, number, number]
  slideT: number
  slideDur: number
  slideArc: number
  bounceDirX: number
  bounceDirZ: number
  pendingBounce: boolean
  chasmPlungeDone: boolean
  chasmSpin: number
  /** Victory / Defeat one-shot flags. */
  celebrated: boolean
  taunted: boolean
  /** Prevents double-triggering when consumeArenaEvents already queued a transition. */
  eventDrivenCol: number
  eventDrivenRow: number
  eventDrivenAlive: boolean
  eventDrivenHp: number
}

export interface ArenaShardMotion {
  initialized: boolean
  col: number
  row: number
  facing: FacingDir
  pos: [number, number, number]
  fromPos: [number, number, number]
  toPos: [number, number, number]
  moveT: number
  moveDur: number
  yaw: number
  fromYaw: number
  toYaw: number
  rotateT: number
  rotateDur: number
}

export interface ArenaBeamFlash {
  readonly waypoints: readonly Vec3[]
  readonly color: Color
  age: number
  readonly duration: number
}

export interface ArenaAoeLob {
  readonly from: Vec3
  readonly to: Vec3
  readonly color: Color
  age: number
  readonly duration: number
  landed: boolean
}

export interface ArenaVisualState {
  clock: number
  unitMotion: Map<string, ArenaUnitMotion>
  shardMotion: Map<string, ArenaShardMotion>
  beamFlashes: ArenaBeamFlash[]
  aoeLobs: ArenaAoeLob[]
  lastEnemyBeatKey: string
  /** Optional suppression flag set by renderArena when framingRect is active. */
  framingRectActive: boolean
}

const arenaVisualByScene = new WeakMap<SceneSharedState, ArenaVisualState>()

export function getArenaVisualState(ctx: SceneSharedState): ArenaVisualState {
  let state = arenaVisualByScene.get(ctx)
  if (!state) {
    state = {
      clock: 0,
      unitMotion: new Map(),
      shardMotion: new Map(),
      beamFlashes: [],
      aoeLobs: [],
      lastEnemyBeatKey: '',
      framingRectActive: false
    }
    arenaVisualByScene.set(ctx, state)
  }
  return state
}

export function resetArenaVisualState(ctx: SceneSharedState): void {
  const st = getArenaVisualState(ctx)
  st.unitMotion.clear()
  st.shardMotion.clear()
  st.beamFlashes.length = 0
  st.aoeLobs.length = 0
  st.lastEnemyBeatKey = ''
}

export function getOrCreateUnitMotion(st: ArenaVisualState, unit: ArenaUnit): ArenaUnitMotion {
  let m = st.unitMotion.get(unit.id)
  if (!m) {
    m = {
      initialized: false,
      lastCol: unit.col,
      lastRow: unit.row,
      lastHp: unit.hp,
      lastAlive: unit.alive,
      lastY: unit.y,
      path: [],
      pathSegFrom: [unit.x, unit.y, unit.z],
      pathSegTo: [unit.x, unit.y, unit.z],
      pathSegT: 1,
      pathSegDur: 0.18,
      pathElevDelta: 0,
      slideKind: null,
      slideFrom: [unit.x, unit.y, unit.z],
      slideTo: [unit.x, unit.y, unit.z],
      slideT: 1,
      slideDur: 0.18,
      slideArc: 0,
      bounceDirX: 0,
      bounceDirZ: 0,
      pendingBounce: false,
      chasmPlungeDone: false,
      chasmSpin: 0,
      celebrated: false,
      taunted: false,
      eventDrivenCol: unit.col,
      eventDrivenRow: unit.row,
      eventDrivenAlive: unit.alive,
      eventDrivenHp: unit.hp
    }
    st.unitMotion.set(unit.id, m)
  }
  return m
}

export function getOrCreateShardMotion(
  st: ArenaVisualState,
  shard: ArenaShard,
  worldPos: Vec3
): ArenaShardMotion {
  let m = st.shardMotion.get(shard.id)
  if (!m) {
    const yaw = facingToYaw(shard.facing)
    m = {
      initialized: true,
      col: shard.col,
      row: shard.row,
      facing: shard.facing,
      pos: [worldPos[0], worldPos[1], worldPos[2]],
      fromPos: [worldPos[0], worldPos[1], worldPos[2]],
      toPos: [worldPos[0], worldPos[1], worldPos[2]],
      moveT: 1,
      moveDur: ARENA_SHARD_SLIDE_DURATION,
      yaw,
      fromYaw: yaw,
      toYaw: yaw,
      rotateT: 1,
      rotateDur: ARENA_SHARD_ROTATE_DURATION
    }
    st.shardMotion.set(shard.id, m)
  }
  return m
}

// =========================================================================
// TILE & PATH HELPERS
// =========================================================================

export function arenaTileWorldPos(arena: ArenaState, col: number, row: number): Vec3 | null {
  if (col < 0 || col >= arena.cols || row < 0 || row >= arena.rows) return null
  const cell = arena.cells[row]?.[col]
  if (!cell) return null
  const elev = cell.terrain === 'void' ? 0 : cell.elevation
  return gridToWorld(col, row, elev, arena.cols, arena.rows)
}

/**
 * Reuses `findArenaMovePath` even after the unit has already been committed to `(toCol, toRow)`
 * by creating a lightweight proxy state with the unit positioned at `(fromCol, fromRow)`.
 */
export function computeArenaWalkPath(
  arena: ArenaState,
  unit: ArenaUnit,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number
): GridCoord[] {
  if (fromCol === toCol && fromRow === toRow) return []
  const proxyUnits = arena.units.map((u) => {
    if (u.id !== unit.id) return u
    const fromPos = arenaTileWorldPos(arena, fromCol, fromRow)
    return {
      ...u,
      col: fromCol,
      row: fromRow,
      x: fromPos ? fromPos[0] : u.x,
      y: fromPos ? fromPos[1] : u.y,
      z: fromPos ? fromPos[2] : u.z,
      moved: false,
      alive: true
    }
  })
  const proxyArena: ArenaState = {
    ...arena,
    phase: 'player',
    units: proxyUnits
  }
  const path = findArenaMovePath(proxyArena, unit.id, toCol, toRow)
  if (path.length > 0) return path
  return [{ col: toCol, row: toRow }]
}

export function queueUnitPathWalk(
  ctx: SceneSharedState,
  arena: ArenaState,
  unit: ArenaUnit,
  m: ArenaUnitMotion,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number
): void {
  const fromPos = arenaTileWorldPos(arena, fromCol, fromRow) ?? [unit.x, unit.y, unit.z]
  const path = computeArenaWalkPath(arena, unit, fromCol, fromRow, toCol, toRow)
  if (path.length === 0) return
  const first = path[0]
  const firstPos = arenaTileWorldPos(arena, first.col, first.row) ?? [unit.x, unit.y, unit.z]
  m.slideKind = null
  m.path = path.slice(1)
  m.pathSegFrom = [fromPos[0], fromPos[1], fromPos[2]]
  m.pathSegTo = [firstPos[0], firstPos[1], firstPos[2]]
  m.pathSegT = 0
  m.pathSegDur = 1 / ARENA_MOVE_SPEED
  m.pathElevDelta = firstPos[1] - fromPos[1]

  const fx = getFx(ctx, `arena_${unit.id}`)
  fx.pos[0] = fromPos[0]
  fx.pos[1] = fromPos[1]
  fx.pos[2] = fromPos[2]
  spawnDust(ctx, fromPos[0], fromPos[1], fromPos[2], 4, 0.75)
}

function buildBeamWaypoints(
  arena: ArenaState,
  sourcePos: Vec3,
  cells: readonly GridCoord[],
  bends: readonly GridCoord[]
): Vec3[] {
  const waypoints: Vec3[] = [[sourcePos[0], sourcePos[1] + 0.48, sourcePos[2]]]
  for (const bend of bends) {
    const bp = arenaTileWorldPos(arena, bend.col, bend.row)
    if (bp) waypoints.push([bp[0], bp[1] + 0.48, bp[2]])
  }
  const lastCell = cells[cells.length - 1]
  if (lastCell) {
    const lastPos = arenaTileWorldPos(arena, lastCell.col, lastCell.row)
    if (lastPos) {
      const prev = waypoints[waypoints.length - 1]
      if (Math.hypot(lastPos[0] - prev[0], lastPos[2] - prev[2]) > 0.05) {
        waypoints.push([lastPos[0], lastPos[1] + 0.48, lastPos[2]])
      }
    }
  }
  return waypoints
}

function triggerArenaCameraCue(
  ctx: SceneSharedState,
  st: ArenaVisualState,
  cue: 'crit' | 'ultimate' | 'boss_special',
  at: Vec3
): void {
  if (!ctx.actionCameraSceneEnabled || st.framingRectActive) return
  triggerActionCameraCue(ctx.actionCam, cue, at, 1, true)
}

// =========================================================================
// CONSUME ARENA SIM EVENTS -> ANIMATIONS, MOTION & 3D VFX (P0-2, P0-3, P1-2)
// =========================================================================

const C_CYAN_REFRACT: Color = [0.36, 0.98, 1.0, 1.0]
const C_BEAM_FLASH: Color = [1.0, 0.92, 0.46, 1.0]
const C_ENEMY_BEAM_FLASH: Color = [1.0, 0.36, 0.24, 1.0]
const C_PULSE_BLAST: Color = [1.0, 0.42, 0.16, 1.0]
const C_PRISM_GLOW: Color = [0.34, 0.94, 1.0, 1.0]

export function consumeArenaEvents(
  ctx: SceneSharedState,
  arena: ArenaState,
  events: readonly ArenaSimEvent[]
): void {
  if (events.length === 0) return
  const st = getArenaVisualState(ctx)
  let pulseChainIndex = 0
  let lastActionDelay = 0

  for (const ev of events) {
    switch (ev.kind) {
      case 'move': {
        const unit = getArenaUnit(arena, ev.unitId)
        if (!unit) break
        const m = getOrCreateUnitMotion(st, unit)
        m.initialized = true
        m.lastCol = ev.toCol
        m.lastRow = ev.toRow
        m.eventDrivenCol = ev.toCol
        m.eventDrivenRow = ev.toRow
        queueUnitPathWalk(ctx, arena, unit, m, ev.fromCol, ev.fromRow, ev.toCol, ev.toRow)
        break
      }

      case 'skill': {
        const caster = getArenaUnit(arena, ev.unitId)
        const targetPos = arenaTileWorldPos(arena, ev.col, ev.row)
        const clip = ARENA_SKILL_CLIPS[ev.skillId]
        const delay = impactOf(clip)
        lastActionDelay = delay

        if (caster) {
          const fx = getFx(ctx, `arena_${caster.id}`)
          if (targetPos) {
            const dx = targetPos[0] - caster.x
            const dz = targetPos[2] - caster.z
            if (Math.hypot(dx, dz) > 0.05) {
              fx.yaw = Math.atan2(dx, dz)
            }
          }
          startAction(ctx, fx, clip, 0.05)
        }

        if (!targetPos) break
        const fromPos: Vec3 = caster ? [caster.x, caster.y, caster.z] : targetPos

        if (ev.skillId === 'strike' || ev.skillId === 'shield_ram') {
          const shape = ev.skillId === 'strike' ? 'overhead' : 'pound'
          ctx.vfx.strike(shape, fromPos, targetPos, delay)
          ctx.vfx.sparks([targetPos[0], targetPos[1] + 0.65, targetPos[2]], VFX_COLORS.gold, 10, 2.2, delay)
          ctx.vfx.groundRing(targetPos, VFX_COLORS.gold, delay, 0.42, 0.20, 1.15, 2.4)
          ctx.vfx.later(delay, () => {
            ctx.localShake = Math.max(ctx.localShake, ev.skillId === 'shield_ram' ? 0.18 : 0.14)
          })
        } else if (ev.skillId === 'meteor') {
          ctx.vfx.beam(targetPos, VFX_COLORS.fire, delay, { radius: 0.46, height: 6.4, life: 0.72 })
          ctx.vfx.groundRing(targetPos, VFX_COLORS.fire, delay + 0.12, 0.60, 0.24, 1.85, 2.4)
          ctx.vfx.groundRing(targetPos, VFX_COLORS.fireTip, delay + 0.16, 0.48, 0.18, 1.35, -2.8)
          ctx.vfx.embers(targetPos, 16, 0.80, delay + 0.12, VFX_COLORS.ember)
          ctx.vfx.dust(targetPos, 10, 1.4, delay + 0.14)
          ctx.vfx.later(delay + 0.12, () => {
            ctx.localShake = Math.max(ctx.localShake, 0.26)
            ctx.hitStop = Math.max(ctx.hitStop, 0.07)
          })
        } else if (ev.skillId === 'gravity_well') {
          // Inward-collapsing ring + rising arcane motes
          ctx.vfx.groundRing(targetPos, VFX_COLORS.arcane, delay, 0.52, 1.75, 0.22, -3.6)
          ctx.vfx.groundRing(targetPos, VFX_COLORS.shadow, delay + 0.06, 0.46, 1.30, 0.18, 3.2)
          ctx.vfx.motes(targetPos, VFX_COLORS.arcane, 14, 0.85, 1.35, delay, 0.80)
          ctx.vfx.sparks([targetPos[0], targetPos[1] + 0.55, targetPos[2]], VFX_COLORS.shadow, 10, 1.8, delay + 0.10)
        } else if (ev.skillId === 'kinetic_shot') {
          // Accompanying `beam` event spawns the full beam flash + refraction sparks
          ctx.vfx.sparks([fromPos[0], fromPos[1] + 0.85, fromPos[2]], C_BEAM_FLASH, 8, 2.0, delay)
        } else if (ev.skillId === 'beacon_swap') {
          // Accompanying `swap` event spawns the dual violet rings + sparks
          ctx.vfx.motes(fromPos, C_DISPLACE_SWAP, 8, 0.45, 1.5, 0, 0.65)
        }
        break
      }

      case 'card': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        if (!at) break
        if (ev.cardId === 'gale_shift') {
          ctx.vfx.groundRing(at, VFX_COLORS.wind, 0, 0.48, 0.25, 1.45, 3.0)
          ctx.vfx.motes(at, VFX_COLORS.wind, 10, 0.60, 1.4, 0, 0.65)
        } else if (ev.cardId === 'aftershock' || ev.cardId === 'shatter_command') {
          ctx.vfx.groundRing(at, VFX_COLORS.fire, 0, 0.52, 0.22, 1.55, 2.2)
          ctx.vfx.sparks([at[0], at[1] + 0.45, at[2]], VFX_COLORS.fireTip, 12, 2.3)
          ctx.localShake = Math.max(ctx.localShake, 0.20)
        }
        break
      }

      case 'beam': {
        const source = getArenaUnit(arena, ev.sourceId)
        const sourcePos: Vec3 | null = source
          ? [source.x, source.y, source.z]
          : (ev.cells[0] ? arenaTileWorldPos(arena, ev.cells[0].col, ev.cells[0].row) : null)
        if (!sourcePos || ev.cells.length === 0) break

        const isEnemy = Boolean(source && source.team === 'enemy')
        const beamCol = isEnemy ? C_ENEMY_BEAM_FLASH : C_BEAM_FLASH
        const waypoints = buildBeamWaypoints(arena, sourcePos, ev.cells, ev.bends)
        st.beamFlashes.push({
          waypoints,
          color: beamCol,
          age: 0,
          duration: 0.34
        })

        // Bright refraction sparks + cyan ring at every bend tile
        for (let i = 0; i < ev.bends.length; i++) {
          const bend = ev.bends[i]
          const bp = arenaTileWorldPos(arena, bend.col, bend.row)
          if (!bp) continue
          const bd = 0.04 + i * 0.05
          ctx.vfx.sparks([bp[0], bp[1] + 0.55, bp[2]], C_CYAN_REFRACT, 12, 2.4, bd)
          ctx.vfx.groundRing(bp, C_CYAN_REFRACT, bd, 0.45, 0.22, 1.25, 3.4)
        }

        const lastCell = ev.cells[ev.cells.length - 1]
        const endPos = arenaTileWorldPos(arena, lastCell.col, lastCell.row)
        if (endPos) {
          ctx.vfx.sparks([endPos[0], endPos[1] + 0.55, endPos[2]], beamCol, 10, 2.1, 0.06)
          ctx.vfx.groundRing(endPos, beamCol, 0.06, 0.42, 0.20, 1.15, -2.6)
        }
        break
      }

      case 'swap': {
        const fromPos = arenaTileWorldPos(arena, ev.fromCol, ev.fromRow)
        const toPos = arenaTileWorldPos(arena, ev.toCol, ev.toRow)
        if (fromPos) {
          ctx.vfx.groundRing(fromPos, C_DISPLACE_SWAP, 0, 0.52, 0.22, 1.35, 3.0)
          ctx.vfx.sparks([fromPos[0], fromPos[1] + 0.55, fromPos[2]], C_DISPLACE_SWAP, 12, 2.2)
        }
        if (toPos) {
          ctx.vfx.groundRing(toPos, C_DISPLACE_SWAP, 0.04, 0.52, 0.22, 1.35, -3.0)
          ctx.vfx.sparks([toPos[0], toPos[1] + 0.55, toPos[2]], VFX_COLORS.shadow, 12, 2.2, 0.04)
        }

        const u1 = getArenaUnit(arena, ev.unitId)
        if (u1 && fromPos && toPos) {
          const m1 = getOrCreateUnitMotion(st, u1)
          m1.initialized = true
          m1.path.length = 0
          m1.slideKind = 'swap'
          m1.slideFrom = [fromPos[0], fromPos[1], fromPos[2]]
          m1.slideTo = [toPos[0], toPos[1], toPos[2]]
          m1.slideT = 0
          m1.slideDur = 0.28
          m1.slideArc = 0.78
          m1.lastCol = u1.col
          m1.lastRow = u1.row
          m1.eventDrivenCol = u1.col
          m1.eventDrivenRow = u1.row
        }
        if (ev.targetKind === 'unit') {
          const u2 = getArenaUnit(arena, ev.targetId)
          if (u2 && fromPos && toPos) {
            const m2 = getOrCreateUnitMotion(st, u2)
            m2.initialized = true
            m2.path.length = 0
            m2.slideKind = 'swap'
            m2.slideFrom = [toPos[0], toPos[1], toPos[2]]
            m2.slideTo = [fromPos[0], fromPos[1], fromPos[2]]
            m2.slideT = 0
            m2.slideDur = 0.28
            m2.slideArc = 0.78
            m2.lastCol = u2.col
            m2.lastRow = u2.row
            m2.eventDrivenCol = u2.col
            m2.eventDrivenRow = u2.row
          }
        } else {
          const shard = arena.shards.find((s) => s.id === ev.targetId)
          if (shard && fromPos && toPos) {
            const sm = getOrCreateShardMotion(st, shard, toPos)
            sm.fromPos = [toPos[0], toPos[1], toPos[2]]
            sm.toPos = [fromPos[0], fromPos[1], fromPos[2]]
            sm.moveT = 0
            sm.moveDur = ARENA_SHARD_SLIDE_DURATION
            sm.col = shard.col
            sm.row = shard.row
          }
        }
        break
      }

      case 'slide': {
        const fromPos = arenaTileWorldPos(arena, ev.fromCol, ev.fromRow)
        const toPos = arenaTileWorldPos(arena, ev.toCol, ev.toRow)
        if (!fromPos || !toPos) break
        const distTiles = Math.max(1, Math.abs(ev.toCol - ev.fromCol) + Math.abs(ev.toRow - ev.fromRow))
        const dur = distTiles * ARENA_SLIDE_SEC_PER_TILE

        if (ev.subjectKind === 'unit') {
          const unit = getArenaUnit(arena, ev.subjectId)
          if (unit) {
            const m = getOrCreateUnitMotion(st, unit)
            m.initialized = true
            m.path.length = 0
            m.slideKind = 'slide'
            m.slideFrom = [fromPos[0], fromPos[1], fromPos[2]]
            m.slideTo = [toPos[0], toPos[1], toPos[2]]
            m.slideT = 0
            m.slideDur = dur
            m.slideArc = 0.12
            m.pendingBounce = false
            m.lastCol = ev.toCol
            m.lastRow = ev.toRow
            m.eventDrivenCol = ev.toCol
            m.eventDrivenRow = ev.toRow
          }
        } else {
          const shard = arena.shards.find((s) => s.id === ev.subjectId)
          if (shard) {
            const sm = getOrCreateShardMotion(st, shard, fromPos)
            sm.fromPos = [fromPos[0], fromPos[1], fromPos[2]]
            sm.toPos = [toPos[0], toPos[1], toPos[2]]
            sm.moveT = 0
            sm.moveDur = dur
            sm.col = ev.toCol
            sm.row = ev.toRow
          }
        }
        ctx.vfx.dust(fromPos, 6, 1.0)
        break
      }

      case 'cliff_drop': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        if (at) {
          ctx.vfx.sparks([at[0], at[1] + 0.45, at[2]], C_DISPLACE_HAZARD, 12, 2.3)
          ctx.vfx.groundRing(at, C_DISPLACE_HAZARD, 0.04, 0.52, 0.24, 1.48, -2.5)
          ctx.vfx.dust(at, 12, 1.45, 0.04)
          ctx.localShake = Math.max(ctx.localShake, 0.24)
        }
        if (ev.subjectKind === 'unit') {
          const unit = getArenaUnit(arena, ev.subjectId)
          if (unit) {
            const fx = getFx(ctx, `arena_${unit.id}`)
            fx.flashT = Math.max(fx.flashT, 0.20)
            if (unit.alive) startAction(ctx, fx, hitClipFor('front', 'left', true), 0.03)
            const m = getOrCreateUnitMotion(st, unit)
            if (m.slideKind === 'slide') {
              m.slideKind = 'cliff_drop'
              m.slideArc = 0.58
            }
          }
        }
        break
      }

      case 'wall_slam': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        if (at) {
          ctx.vfx.sparks([at[0], at[1] + 0.65, at[2]], VFX_COLORS.fireTip, 14, 2.5)
          ctx.vfx.groundRing(at, C_DISPLACE_HAZARD, 0.02, 0.48, 0.22, 1.38, 3.0)
          ctx.vfx.dust(at, 8, 1.2)
          ctx.localShake = Math.max(ctx.localShake, 0.24)
        }
        if (ev.subjectKind === 'unit') {
          const unit = getArenaUnit(arena, ev.subjectId)
          if (unit) {
            const fx = getFx(ctx, `arena_${unit.id}`)
            fx.flashT = Math.max(fx.flashT, 0.20)
            if (unit.alive) startAction(ctx, fx, hitClipFor('front', 'right', true), 0.03)
            const m = getOrCreateUnitMotion(st, unit)
            if (m.slideKind !== 'chasm_ko') {
              const dx = m.slideTo[0] - m.slideFrom[0]
              const dz = m.slideTo[2] - m.slideFrom[2]
              const len = Math.hypot(dx, dz)
              m.bounceDirX = len > 0.05 ? dx / len : Math.sin(fx.yaw)
              m.bounceDirZ = len > 0.05 ? dz / len : Math.cos(fx.yaw)
              if (m.slideKind === 'slide' || m.slideKind === 'cliff_drop') {
                m.pendingBounce = true
              } else {
                m.pendingBounce = false
                m.slideKind = 'bounce'
                m.slideFrom = [unit.x, unit.y, unit.z]
                m.slideTo = [unit.x, unit.y, unit.z]
                m.slideT = 0
                m.slideDur = ARENA_BOUNCE_DURATION
              }
            }
            if (!unit.alive && at) {
              triggerArenaCameraCue(ctx, st, 'crit', at)
            }
          }
        }
        break
      }

      case 'collision': {
        const target = getArenaUnit(arena, ev.targetUnitId)
        const targetPos: Vec3 | null = target ? [target.x, target.y, target.z] : null
        if (targetPos) {
          ctx.vfx.sparks([targetPos[0], targetPos[1] + 0.65, targetPos[2]], VFX_COLORS.fireTip, 14, 2.5)
          ctx.vfx.groundRing(targetPos, C_DISPLACE_HAZARD, 0.02, 0.48, 0.22, 1.40, -3.0)
          ctx.localShake = Math.max(ctx.localShake, 0.24)
        }
        if (target) {
          const tfx = getFx(ctx, `arena_${target.id}`)
          tfx.flashT = Math.max(tfx.flashT, 0.20)
          if (target.alive) startAction(ctx, tfx, hitClipFor('front', 'left', true), 0.03)
          if (!target.alive && targetPos) {
            triggerArenaCameraCue(ctx, st, 'crit', targetPos)
          }
        }
        if (ev.subjectKind === 'unit') {
          const subject = getArenaUnit(arena, ev.subjectId)
          if (subject) {
            const sfx = getFx(ctx, `arena_${subject.id}`)
            sfx.flashT = Math.max(sfx.flashT, 0.20)
            if (subject.alive) startAction(ctx, sfx, hitClipFor('front', 'right', true), 0.03)
            const m = getOrCreateUnitMotion(st, subject)
            if (m.slideKind !== 'chasm_ko') {
              const dx = target ? target.x - subject.x : 0
              const dz = target ? target.z - subject.z : 1
              const len = Math.hypot(dx, dz)
              m.bounceDirX = len > 0.05 ? dx / len : 0
              m.bounceDirZ = len > 0.05 ? dz / len : 1
              if (m.slideKind === 'slide' || m.slideKind === 'cliff_drop') {
                m.pendingBounce = true
              } else {
                m.pendingBounce = false
                m.slideKind = 'bounce'
                m.slideFrom = [subject.x, subject.y, subject.z]
                m.slideTo = [subject.x, subject.y, subject.z]
                m.slideT = 0
                m.slideDur = ARENA_BOUNCE_DURATION
              }
            }
          }
        }
        break
      }

      case 'pulse_detonate': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        const delay = pulseChainIndex * 0.14 // 140ms staggered chain step (P0-3)
        pulseChainIndex += 1
        if (at) {
          ctx.vfx.groundRing(at, C_PULSE_BLAST, delay, 0.56, 0.22, 1.85, 2.8)
          ctx.vfx.groundRing(at, VFX_COLORS.fireTip, delay + 0.04, 0.44, 0.18, 1.35, -3.2)
          ctx.vfx.sparks([at[0], at[1] + 0.55, at[2]], C_PULSE_BLAST, 16, 2.8, delay, 1.9)
          ctx.vfx.dust(at, 10, 1.45, delay)
          ctx.vfx.embers(at, 12, 0.75, delay, C_PULSE_BLAST)
          ctx.vfx.later(delay, () => {
            ctx.localShake = Math.max(ctx.localShake, 0.28)
            ctx.hitStop = Math.max(ctx.hitStop, 0.09)
          })
          if (pulseChainIndex >= 2) {
            triggerArenaCameraCue(ctx, st, 'ultimate', at)
          }
        }
        break
      }

      case 'prism_rotate': {
        const shard = arena.shards.find((s) => s.id === ev.shardId)
        if (shard) {
          const at = arenaTileWorldPos(arena, shard.col, shard.row)
          if (at) {
            const sm = getOrCreateShardMotion(st, shard, at)
            sm.fromYaw = sm.yaw
            sm.toYaw = facingToYaw(ev.facingAfter)
            sm.rotateT = 0
            sm.rotateDur = ARENA_SHARD_ROTATE_DURATION
            sm.facing = ev.facingAfter
            ctx.vfx.sparks([at[0], at[1] + 0.65, at[2]], C_PRISM_GLOW, 10, 2.0)
            ctx.vfx.groundRing(at, C_PRISM_GLOW, 0, 0.42, 0.24, 1.10, 3.6)
          }
        }
        break
      }

      case 'shard_deploy': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        if (at) {
          const col = ev.shardKind === 'prism' ? C_PRISM_GLOW : C_PULSE_BLAST
          ctx.vfx.sparks([at[0], at[1] + 0.50, at[2]], col, 12, 2.1)
          ctx.vfx.groundRing(at, col, 0, 0.48, 0.20, 1.25, 2.8)
          ctx.vfx.motes(at, col, 10, 0.42, 1.4, 0, 0.68)
        }
        break
      }

      case 'shard_destroyed': {
        const at = arenaTileWorldPos(arena, ev.col, ev.row)
        if (at) {
          const col = ev.shardKind === 'prism' ? C_PRISM_GLOW : C_PULSE_BLAST
          ctx.vfx.sparks([at[0], at[1] + 0.55, at[2]], col, 14, 2.5)
          ctx.vfx.groundRing(at, col, 0, 0.44, 0.24, 1.20, -2.8)
        }
        break
      }

      case 'damage': {
        const unit = getArenaUnit(arena, ev.unitId)
        if (!unit) break
        const fx = getFx(ctx, `arena_${unit.id}`)
        const m = getOrCreateUnitMotion(st, unit)
        m.eventDrivenHp = ev.hpAfter
        const delay = Math.min(0.18, lastActionDelay)
        ctx.vfx.later(delay, () => {
          fx.flashT = Math.max(fx.flashT, 0.20)
          if (unit.alive) {
            const heavy = ev.amount >= 3 || ev.reason === 'wall_slam' || ev.reason === 'collision' || ev.reason === 'cliff_drop'
            startAction(ctx, fx, hitClipFor('front', 'left', heavy), 0.03)
          }
        })
        break
      }

      case 'chasm_ko': {
        const unit = getArenaUnit(arena, ev.unitId)
        const chasmPos = arenaTileWorldPos(arena, ev.col, ev.row)
        if (unit && chasmPos) {
          const m = getOrCreateUnitMotion(st, unit)
          const fx = getFx(ctx, `arena_${unit.id}`)
          const wasInit = m.initialized
          const prevSlideKind = m.slideKind
          m.initialized = true
          m.path.length = 0
          m.pendingBounce = false
          m.slideKind = 'chasm_ko'
          m.slideFrom = prevSlideKind === 'slide'
            ? [m.slideFrom[0], m.slideFrom[1], m.slideFrom[2]]
            : wasInit
              ? [fx.pos[0], fx.pos[1], fx.pos[2]]
              : [unit.x, unit.y, unit.z]
          m.slideTo = [chasmPos[0], chasmPos[1], chasmPos[2]]
          m.slideT = 0
          m.slideDur = ARENA_CHASM_PLUNGE_DURATION
          m.chasmPlungeDone = false
          m.chasmSpin = 0
          m.lastAlive = false
          m.eventDrivenAlive = false
          fx.wasAlive = false
          fx.flashT = Math.max(fx.flashT, 0.20)

          const splashCol = ev.terrain === 'lava' ? VFX_COLORS.fire : ev.terrain === 'water' ? VFX_COLORS.frost : C_DISPLACE_HAZARD
          ctx.vfx.sparks([chasmPos[0], chasmPos[1] + 0.15, chasmPos[2]], splashCol, 16, 2.7, 0.22, 2.2)
          ctx.vfx.groundRing(chasmPos, splashCol, 0.22, 0.56, 0.24, 1.55, 2.8)
          ctx.vfx.later(0.14, () => {
            ctx.hitStop = Math.max(ctx.hitStop, 0.10)
            ctx.localShake = Math.max(ctx.localShake, 0.24)
          })
          triggerArenaCameraCue(ctx, st, 'ultimate', chasmPos)
        }
        break
      }

      case 'ko': {
        const unit = getArenaUnit(arena, ev.unitId)
        if (unit && (ev.reason === 'pulse_detonate' || ev.reason === 'wall_slam' || ev.reason === 'collision')) {
          triggerArenaCameraCue(ctx, st, 'crit', [unit.x, unit.y, unit.z])
        }
        break
      }

      default:
        break
    }
  }
}

// =========================================================================
// ENEMY PLAYBACK BEAT VISUALS (P1-3)
// =========================================================================

export function triggerEnemyBeatVisuals(
  ctx: SceneSharedState,
  arena: ArenaState,
  beat: ArenaEnemyBeatVisual,
  origin: Vec3
): void {
  const st = getArenaVisualState(ctx)
  const attacker = getArenaUnit(arena, beat.unitId)
  const targetCell = beat.cells[beat.cells.length - 1] ?? beat.cells[0]
  const targetPos = targetCell ? arenaTileWorldPos(arena, targetCell.col, targetCell.row) : null

  if (attacker && beat.team === 'enemy') {
    const fx = getFx(ctx, `arena_${attacker.id}`)
    if (targetPos) {
      const dx = targetPos[0] - origin[0]
      const dz = targetPos[2] - origin[2]
      if (Math.hypot(dx, dz) > 0.05) fx.yaw = Math.atan2(dx, dz)
    }
    const clip = beat.telegraphKind === 'aoe'
      ? castClipFor(undefined, attacker.enemyId)
      : attackClipFor(undefined, attacker.enemyId)
    startAction(ctx, fx, clip, 0.05)

    const delay = Math.min(0.18, impactOf(clip))
    if (beat.telegraphKind === 'melee' && targetPos) {
      ctx.vfx.strike(STRIKE_BY_CLIP[clip] ?? 'slash', origin, targetPos, delay)
      ctx.vfx.sparks([targetPos[0], targetPos[1] + 0.65, targetPos[2]], VFX_COLORS.blood, 10, 2.2, delay)
      ctx.vfx.groundRing(targetPos, C_DISPLACE_HAZARD, delay, 0.40, 0.20, 1.15, 2.5)
    } else if (beat.telegraphKind === 'line' && beat.cells.length > 0) {
      const waypoints = buildBeamWaypoints(arena, origin, beat.cells, beat.bends)
      st.beamFlashes.push({
        waypoints,
        color: C_ENEMY_BEAM_FLASH,
        age: 0,
        duration: 0.36
      })
      for (let i = 0; i < beat.bends.length; i++) {
        const bp = arenaTileWorldPos(arena, beat.bends[i].col, beat.bends[i].row)
        if (!bp) continue
        ctx.vfx.sparks([bp[0], bp[1] + 0.55, bp[2]], C_CYAN_REFRACT, 10, 2.2, 0.04 + i * 0.04)
        ctx.vfx.groundRing(bp, C_CYAN_REFRACT, 0.04 + i * 0.04, 0.42, 0.20, 1.20, 3.2)
      }
      if (targetPos) {
        ctx.vfx.sparks([targetPos[0], targetPos[1] + 0.55, targetPos[2]], C_ENEMY_BEAM_FLASH, 10, 2.0, 0.08)
      }
    } else if (beat.telegraphKind === 'aoe' && targetPos) {
      st.aoeLobs.push({
        from: [origin[0], origin[1] + 1.0, origin[2]],
        to: [targetPos[0], targetPos[1] + 0.25, targetPos[2]],
        color: VFX_COLORS.fire,
        age: 0,
        duration: 0.30,
        landed: false
      })
    }
  }

  // Trigger beat sim events (damage flashes, slides, pulse chains, KOs)
  if (beat.events.length > 0) {
    consumeArenaEvents(ctx, arena, beat.events)
  }
}

// =========================================================================
// TRANSIENT VFX RENDERING (BEAM FLASHES & LOBBED AOE PROJECTILES)
// =========================================================================

export function stepAndRenderArenaTransientVfx(
  ctx: SceneSharedState,
  dt: number,
  time: number
): void {
  const st = getArenaVisualState(ctx)

  // 1. Bright beam flashes (kinetic_shot & enemy line beats)
  for (let i = st.beamFlashes.length - 1; i >= 0; i--) {
    const bf = st.beamFlashes[i]
    bf.age += dt
    if (bf.age >= bf.duration) {
      st.beamFlashes.splice(i, 1)
      continue
    }
    const u = bf.age / bf.duration
    const fade = Math.max(0, 1 - u * u)
    const widthMul = 0.7 + 0.65 * Math.sin(Math.min(1, u * 1.4) * Math.PI)
    const col: Color = [bf.color[0], bf.color[1], bf.color[2], (bf.color[3] ?? 1) * fade]
    const coreCol: Color = [1.0, 0.98, 0.92, fade]

    for (let s = 0; s < bf.waypoints.length - 1; s++) {
      const a = bf.waypoints[s]
      const b = bf.waypoints[s + 1]
      const dx = b[0] - a[0]
      const dz = b[2] - a[2]
      const dist = Math.hypot(dx, dz)
      if (dist < 0.05) continue
      const yaw = Math.atan2(dx, dz)
      const mid: Vec3 = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]
      ctx.pool.add(
        crystalMesh,
        mid,
        [0.14 * widthMul, 0.14 * widthMul, dist * 0.52],
        quaternionFromEuler(Math.PI * 0.5, yaw, 0),
        col,
        1.0,
        'additive'
      )
      ctx.pool.add(
        crystalMesh,
        mid,
        [0.06 * widthMul, 0.06 * widthMul, dist * 0.52],
        quaternionFromEuler(Math.PI * 0.5, yaw, 0),
        coreCol,
        1.0,
        'additive'
      )
    }
  }

  // 2. Lobbed AoE projectiles for enemy AoE beats
  for (let i = st.aoeLobs.length - 1; i >= 0; i--) {
    const lob = st.aoeLobs[i]
    lob.age += dt
    const u = Math.min(1, lob.age / Math.max(0.05, lob.duration))
    const dx = lob.to[0] - lob.from[0]
    const dy = lob.to[1] - lob.from[1]
    const dz = lob.to[2] - lob.from[2]
    const dist = Math.hypot(dx, dz)
    const peak = Math.min(2.3, 0.85 + dist * 0.25)
    const x = lob.from[0] + dx * u
    const y = lob.from[1] + dy * u + Math.sin(u * Math.PI) * peak
    const z = lob.from[2] + dz * u

    if (u >= 1) {
      if (!lob.landed) {
        lob.landed = true
        ctx.vfx.groundRing(lob.to, lob.color, 0, 0.52, 0.24, 1.55, 2.4)
        ctx.vfx.sparks([lob.to[0], lob.to[1] + 0.35, lob.to[2]], VFX_COLORS.fireTip, 12, 2.4)
        ctx.vfx.embers(lob.to, 10, 0.65, 0, lob.color)
        ctx.localShake = Math.max(ctx.localShake, 0.18)
      }
      st.aoeLobs.splice(i, 1)
      continue
    }

    ctx.pool.add(crystalMesh, [x, y, z], [0.22, 0.22, 0.22], time * 12, lob.color, 1.0, 'additive')
    ctx.pool.add(crystalMesh, [x, y, z], [0.14, 0.14, 0.14], -time * 16, VFX_COLORS.fireTip, 1.0, 'additive')
  }
}

export function getShardVisualPos(ctx: SceneSharedState, shard: ArenaShard, fallback: Vec3): Vec3 {
  const st = getArenaVisualState(ctx)
  const sm = st.shardMotion.get(shard.id)
  if (sm && sm.initialized) return sm.pos
  return fallback
}

export function isArenaShardAt(arena: ArenaState, col: number, row: number): ArenaShard | undefined {
  return getArenaShardAt(arena, col, row)
}

function nextArenaWeatherRand(ctx: SceneSharedState): number {
  ctx.weatherSeed = (Math.imul(ctx.weatherSeed, 1664525) + 1013904223) >>> 0
  return (ctx.weatherSeed & 0xffffff) / 0x1000000
}

/** Weather particle emission matching battle-renderer's stepWeatherParticles without requiring a full BattleState. */
export function stepArenaWeatherParticles(
  ctx: SceneSharedState,
  weather: BattleWeatherId,
  cols: number,
  rows: number,
  dt: number,
  time: number
): void {
  if (weather === 'clear') return
  const clampedDt = Math.min(dt, 0.05)
  ctx.weatherParticleTimer += clampedDt
  const spanX = cols * TILE_SIZE * 0.62 + 1.4
  const spanZ = rows * TILE_SIZE * 0.62 + 1.4

  if (weather === 'rain') {
    const interval = 0.028
    let spawned = 0
    while (ctx.weatherParticleTimer >= interval && spawned < 6) {
      ctx.weatherParticleTimer -= interval
      spawned++
      const rx = (nextArenaWeatherRand(ctx) * 2 - 1) * spanX
      const rz = (nextArenaWeatherRand(ctx) * 2 - 1) * spanZ
      const ry = 6.2 + nextArenaWeatherRand(ctx) * 2.6
      ctx.particles.spawn({
        mesh: smoothCyl,
        blend: 'alpha',
        alphaFade: true,
        position: [rx, ry, rz],
        velocity: [-2.1, -12.8, 0.75],
        gravity: 2.2,
        scale: [0.026, 0.56, 0.026],
        endScale: 0.9,
        color: C_RAIN_STREAK,
        unlit: 0.85,
        life: 0.52
      })
      if (spawned % 2 === 1) {
        const sx = (nextArenaWeatherRand(ctx) * 2 - 1) * (spanX - 0.8)
        const sz = (nextArenaWeatherRand(ctx) * 2 - 1) * (spanZ - 0.8)
        ctx.particles.spawn({
          mesh: flatRing,
          blend: 'alpha',
          alphaFade: true,
          position: [sx, 0.04, sz],
          velocity: [0, 0.02, 0],
          scale: [0.09, 1, 0.09],
          endScale: 3.4,
          color: C_RAIN_SPLASH,
          unlit: 0.78,
          life: 0.30
        })
      }
    }
    return
  }

  if (weather === 'blizzard') {
    const interval = 0.036
    let spawned = 0
    while (ctx.weatherParticleTimer >= interval && spawned < 5) {
      ctx.weatherParticleTimer -= interval
      spawned++
      const rx = (nextArenaWeatherRand(ctx) * 2 - 1) * spanX + 2.2
      const rz = (nextArenaWeatherRand(ctx) * 2 - 1) * spanZ - 0.8
      const ry = 4.6 + nextArenaWeatherRand(ctx) * 3.4
      const swirl = Math.sin(time * 2.4 + rx * 0.5) * 0.8
      const flakeSize = 0.065 + nextArenaWeatherRand(ctx) * 0.055
      ctx.particles.spawn({
        mesh: roundPebble,
        blend: 'alpha',
        alphaFade: true,
        position: [rx, ry, rz],
        velocity: [-4.2 - nextArenaWeatherRand(ctx) * 1.4, -2.1 - nextArenaWeatherRand(ctx) * 0.8, 1.2 + swirl],
        spin: 4.5,
        scale: [flakeSize, flakeSize, flakeSize],
        endScale: 0.55,
        color: C_BLIZZARD_SNOW,
        unlit: 0.9,
        life: 1.45
      })
      if (spawned === 1 && nextArenaWeatherRand(ctx) < 0.42) {
        const mx = (nextArenaWeatherRand(ctx) * 2 - 1) * spanX + 1.5
        const mz = (nextArenaWeatherRand(ctx) * 2 - 1) * spanZ
        ctx.particles.spawn({
          mesh: roundPebble,
          blend: 'alpha',
          alphaFade: true,
          position: [mx, 0.55 + nextArenaWeatherRand(ctx) * 0.7, mz],
          velocity: [-2.6, 0.08, 0.7],
          scale: [0.55, 0.24, 0.55],
          endScale: 1.85,
          color: C_BLIZZARD_MIST,
          unlit: 0.85,
          life: 1.55
        })
      }
    }
    return
  }

  if (weather === 'dusk') {
    const interval = 0.095
    let spawned = 0
    while (ctx.weatherParticleTimer >= interval && spawned < 3) {
      ctx.weatherParticleTimer -= interval
      spawned++
      const rx = (nextArenaWeatherRand(ctx) * 2 - 1) * spanX
      const rz = (nextArenaWeatherRand(ctx) * 2 - 1) * spanZ
      const ry = 0.35 + nextArenaWeatherRand(ctx) * 1.65
      const isEmber = nextArenaWeatherRand(ctx) < 0.38
      const driftAngle = time * 1.3 + nextArenaWeatherRand(ctx) * Math.PI * 2
      ctx.particles.spawn({
        mesh: crystalMesh,
        blend: 'additive',
        alphaFade: true,
        position: [rx, ry, rz],
        velocity: [Math.cos(driftAngle) * 0.42, 0.32 + nextArenaWeatherRand(ctx) * 0.28, Math.sin(driftAngle) * 0.36],
        spin: 2.8,
        scale: isEmber ? [0.048, 0.062, 0.048] : [0.058, 0.058, 0.058],
        endScale: 0.25,
        color: isEmber ? C_DUSK_EMBER : C_DUSK_FIREFLY,
        unlit: 1,
        life: 1.9 + nextArenaWeatherRand(ctx) * 0.8
      })
      if (spawned === 1 && nextArenaWeatherRand(ctx) < 0.35) {
        const edgeAngle = nextArenaWeatherRand(ctx) * Math.PI * 2
        const ex = Math.cos(edgeAngle) * (spanX + 0.6)
        const ez = Math.sin(edgeAngle) * (spanZ + 0.6)
        ctx.particles.spawn({
          mesh: roundPebble,
          blend: 'additive',
          alphaFade: true,
          position: [ex, 1.1 + nextArenaWeatherRand(ctx) * 1.4, ez],
          velocity: [-Math.cos(edgeAngle) * 0.18, 0.16, -Math.sin(edgeAngle) * 0.18],
          scale: [0.34, 0.24, 0.34],
          endScale: 1.6,
          color: C_DUSK_GLOW,
          unlit: 1,
          life: 2.1
        })
      }
    }
  }
}

export const C_ARENA_PATH_BREADCRUMB: Color = C_DISPLACE_PUSH
