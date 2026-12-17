import {
  ARENA_CARDS,
  ARENA_MAX_PRISM_TWISTS_PER_TURN,
  ARENA_USABLE_CARDS,
  ARENA_USABLE_CARD_BY_ID,
  createArenaState,
  executeArenaAction,
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaShardAt,
  getArenaSkillTargetTiles,
  getArenaUnit,
  getArenaUnitAt,
  previewArenaAction,
  resetArenaTurn,
  restartArena,
  undoArenaStep
} from '../arena-sim.ts'
import { cloneShard, cloneUnit, getArenaCardEffectiveCost, syncUnitTransform } from '../arena-state.ts'
import { ARENA_CAMPAIGN_STAGES, ARENA_CAMPAIGN_STAGE_BY_ID } from '../arena-campaign.ts'
import type {
  ArenaAction,
  ArenaActionPreview,
  ArenaActionResult,
  ArenaPhase,
  ArenaShard,
  ArenaSimEvent,
  ArenaSkillId,
  ArenaState,
  ArenaUnit,
  ArenaUsableCardId
} from '../arena-sim.ts'
import { facingVector, vectorToFacing } from '../types.ts'
import type { FacingDir, GridCoord, SoundEvent } from '../types.ts'

export type ArenaArmedMode =
  | { readonly kind: 'move' }
  | { readonly kind: 'skill'; readonly skillIndex: 0 | 1 }
  | {
      readonly kind: 'card'
      readonly cardId: ArenaUsableCardId
      readonly shiftTarget?: GridCoord
      readonly swapFirst?: GridCoord
    }

export type ArenaBattleSource = 'preset' | 'campaign' | 'blueprint'

export interface ArenaFloatingCallout {
  readonly text: string
  readonly col: number
  readonly row: number
  readonly fill: string
  readonly stroke: string
  readonly textColor: string
  age: number
  readonly duration: number
  readonly stackIndex: number
}

export interface ArenaEnemyBeatVisual {
  readonly team: 'ally' | 'enemy'
  readonly unitId: string
  readonly attackerName: string
  readonly beat: number
  readonly skillId?: ArenaSkillId
  readonly telegraphKind: 'melee' | 'line' | 'aoe'
  cells: readonly GridCoord[]
  bends: readonly GridCoord[]
  readonly events: readonly ArenaSimEvent[]
  unitsBefore?: readonly ArenaUnit[]
  unitsAfter?: readonly ArenaUnit[]
  shardsBefore?: readonly ArenaShard[]
  shardsAfter?: readonly ArenaShard[]
}

export interface ArenaEnemyPlayback {
  readonly beats: readonly ArenaEnemyBeatVisual[]
  readonly unitStartPos: ReadonlyMap<string, readonly [number, number, number]>
  readonly unitPostBeatPos?: ReadonlyMap<string, readonly [number, number, number]>
  readonly unitEndPos: ReadonlyMap<string, readonly [number, number, number]>
  readonly preBeatUnits?: readonly ArenaUnit[]
  readonly preBeatShards?: readonly ArenaShard[]
  readonly hasEnemyMove: boolean
  beatIndex: number
  phase: 'beat' | 'move'
  timer: number
  readonly beatDuration: number
  readonly moveDuration: number
  beatEffectsSpawned: boolean
}

export interface ArenaControllerState {
  arena: ArenaState
  source: ArenaBattleSource
  selectedHeroId: string | null
  armed: ArenaArmedMode
  hoveredCell: GridCoord | null
  lockedCell: GridCoord | null
  lockedPreview: ArenaActionPreview | null
  inspectedCell: GridCoord | null
  toastText: string
  toastKind: 'info' | 'warning'
  toastTimer: number
  outcomeDelayTimer: number
  combatLog: string[]
  toolsOpen: boolean
  combatLogOpen: boolean
  paused: boolean
  floatingCallouts: ArenaFloatingCallout[]
  enemyPlayback: ArenaEnemyPlayback | null
  battleEndReported: boolean
  battleEndSummary: string
  providedState: boolean
}

export interface ArenaControllerHost {
  readonly isTouchPrimary: boolean
  readonly onChanged: () => void
  readonly onExitToTitle: () => void
  readonly onBattleEnd?: (arena: ArenaState) => string | null | void
  readonly onCampaignContinue?: () => void
  readonly onCampaignReplay?: () => void
  readonly onCampaignNext?: (stageId: string) => void
  readonly onCampaignCamp?: () => void
  readonly onCampaignMap?: () => void
  readonly getCampaignProgress?: () => { readonly clearedStageIds: readonly string[]; readonly gold?: number } | null
  readonly onSound?: (kind: 'tap' | 'move' | 'hit' | 'shard' | 'victory' | 'defeat') => void
  readonly onSoundEvent?: (event: SoundEvent) => void
  readonly onVisualEvents?: (events: readonly ArenaSimEvent[]) => void
}

const CARDINAL_DIRS: readonly FacingDir[] = ['n', 'e', 's', 'w']
const DEFAULT_TOAST_SECONDS = 2.4
const MAX_COMBAT_LOG_ENTRIES = 40
const BEAT_IMPACT_TIME = 0.22

function emitSound(
  host: ArenaControllerHost | undefined,
  event: SoundEvent,
  legacyKind?: 'tap' | 'move' | 'hit' | 'shard' | 'victory' | 'defeat'
): void {
  if (!host) return
  if (host.onSoundEvent) {
    host.onSoundEvent(event)
    return
  }
  if (legacyKind) host.onSound?.(legacyKind)
}

function pushCombatLog(ctrl: ArenaControllerState, entry: string): void {
  const trimmed = entry.trim()
  if (!trimmed) return
  ctrl.combatLog.push(trimmed)
  if (ctrl.combatLog.length > MAX_COMBAT_LOG_ENTRIES) {
    ctrl.combatLog.splice(0, ctrl.combatLog.length - MAX_COMBAT_LOG_ENTRIES)
  }
}

function setToast(
  ctrl: ArenaControllerState,
  text: string,
  duration = DEFAULT_TOAST_SECONDS,
  kind: 'info' | 'warning' = 'info'
): void {
  ctrl.toastText = text
  ctrl.toastKind = kind
  ctrl.toastTimer = text.length > 0 ? duration : 0
}

function clearTouchLock(ctrl: ArenaControllerState): void {
  ctrl.lockedCell = null
  ctrl.lockedPreview = null
}

function getArenaCampaignStage(arena: ArenaState) {
  return arena.stageId ? ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId] : undefined
}

function inferArenaBattleSource(arena: ArenaState): ArenaBattleSource {
  return arena.stageId && ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId] ? 'campaign' : 'preset'
}

export function getArenaDockCardIds(arena: ArenaState): readonly ArenaUsableCardId[] {
  if (arena.usableCardIds.length === 0) return []
  const coreIds = new Set<string>(ARENA_CARDS.map((c) => c.id))
  const hasPackCard = arena.usableCardIds.some((id) => !coreIds.has(id))
  if (hasPackCard || arena.usableCardIds.length >= ARENA_CARDS.length) {
    return arena.usableCardIds
  }
  return ARENA_CARDS.map((c) => c.id)
}

/**
 * Resolve a locked skill/card control ID to its one-line unlock hint.
 * Returns null when the control is available in the current arena state.
 */
export function getArenaLockedControlMessage(arena: ArenaState, controlId: string): string | null {
  const currentStage = getArenaCampaignStage(arena)
  if (controlId.startsWith('arena-skill-')) {
    const idx = Number(controlId.slice('arena-skill-'.length))
    if (idx !== 0 && idx !== 1) return null
    if (arena.allowedSkillIndices.includes(idx)) return null
    const minIndex = currentStage ? currentStage.stageIndex : -1
    const stage = ARENA_CAMPAIGN_STAGES.find(
      (entry) => entry.stageIndex > minIndex && entry.allowedSkillIndices.includes(idx)
    ) ?? ARENA_CAMPAIGN_STAGES.find((entry) => entry.allowedSkillIndices.includes(idx))
    return stage ? `Unlocks at ${stage.title}` : null
  }
  if (controlId.startsWith('arena-card-')) {
    const cardId = controlId.slice('arena-card-'.length)
    const usableIds: readonly string[] = arena.usableCardIds
    if (usableIds.includes(cardId)) return null
    const card = ARENA_USABLE_CARDS.find((entry) => entry.id === cardId)
    if (!card) return null
    const minIndex = currentStage ? currentStage.stageIndex : -1
    const coreCard = ARENA_CARDS.find((entry) => entry.id === cardId)
    if (coreCard) {
      const stage = ARENA_CAMPAIGN_STAGES.find(
        (entry) => entry.stageIndex > minIndex && entry.allowedCards.includes(coreCard.id)
      ) ?? ARENA_CAMPAIGN_STAGES.find((entry) => entry.allowedCards.includes(coreCard.id))
      return stage ? `Unlocks at ${stage.title}` : null
    }
    return `${card.name} is not equipped in your deck`
  }
  return null
}

export function getArenaDisabledControlReason(
  ctrl: ArenaControllerState,
  controlId: string
): string | null {
  const locked = getArenaLockedControlMessage(ctrl.arena, controlId)
  if (locked) return locked
  if (ctrl.arena.phase !== 'player') return null
  const selectedHero = ctrl.selectedHeroId ? getArenaUnit(ctrl.arena, ctrl.selectedHeroId) : undefined

  if (controlId === 'arena-move-btn') {
    if (selectedHero && selectedHero.moved) {
      return `${selectedHero.name} already moved this turn`
    }
    return null
  }
  if (controlId === 'arena-skill-0' || controlId === 'arena-skill-1') {
    return null
  }
  if (controlId.startsWith('arena-card-')) {
    const rawId = controlId.slice('arena-card-'.length)
    const spec = ARENA_USABLE_CARDS.find((entry) => entry.id === rawId)
    if (!spec) return null
    const cardId = spec.id
    const cost = getArenaCardEffectiveCost(ctrl.arena, cardId)
    if (ctrl.arena.ap < cost) {
      return `Need ${cost} AP for ${spec.name}`
    }
    if (cardId === 'prism_twist') {
      if (ctrl.arena.prismTwistsUsed >= ARENA_MAX_PRISM_TWISTS_PER_TURN) {
        return `${spec.name} limit reached this turn`
      }
    } else if (ctrl.arena.usedCardsThisTurn.includes(cardId)) {
      return `${spec.name} already used this turn`
    }
    if (getArenaCardTargetTiles(ctrl.arena, cardId).length === 0) {
      return `No valid targets for ${spec.name}`
    }
  }
  return null
}

export function showArenaLockedControlToast(
  ctrl: ArenaControllerState,
  controlId: string,
  host: ArenaControllerHost
): boolean {
  const message = getArenaDisabledControlReason(ctrl, controlId)
  if (!message) return false
  setToast(ctrl, message, 2.0, 'warning')
  emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
  host.onChanged()
  return true
}

export function maybeReportArenaBattleEnd(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): boolean {
  if (ctrl.battleEndReported) return false
  if (ctrl.arena.phase !== 'victory' && ctrl.arena.phase !== 'defeat') return false
  ctrl.battleEndReported = true
  const summary = host.onBattleEnd ? host.onBattleEnd(ctrl.arena) : null
  ctrl.battleEndSummary = typeof summary === 'string' ? summary : ''
  host.onChanged()
  return true
}

function isCellInBounds(arena: ArenaState, col: number, row: number): boolean {
  return col >= 0 && col < arena.cols && row >= 0 && row < arena.rows
}

function getAliveAllies(arena: ArenaState): ArenaUnit[] {
  return arena.units.filter((u) => u.team === 'ally' && u.alive)
}

function ensureValidSelectedHero(ctrl: ArenaControllerState): ArenaUnit | undefined {
  if (ctrl.selectedHeroId) {
    const existing = getArenaUnit(ctrl.arena, ctrl.selectedHeroId)
    if (existing && existing.alive && existing.team === 'ally') {
      ctrl.arena.selectedHeroId = existing.id
      return existing
    }
  }
  const allies = getAliveAllies(ctrl.arena)
  const fallback = allies[0]
  ctrl.selectedHeroId = fallback ? fallback.id : null
  ctrl.arena.selectedHeroId = ctrl.selectedHeroId
  return fallback
}

function pickDefaultArmedForHero(arena: ArenaState, heroId: string | null): ArenaArmedMode {
  if (!heroId || arena.phase !== 'player') return { kind: 'move' }
  const hero = getArenaUnit(arena, heroId)
  if (!hero || !hero.alive || hero.team !== 'ally') return { kind: 'move' }
  if (!hero.moved) return { kind: 'move' }
  if (!hero.acted) return { kind: 'skill', skillIndex: 0 }
  return { kind: 'move' }
}

function findNextUnactedHero(arena: ArenaState, currentHeroId: string | null): ArenaUnit | undefined {
  const allies = getAliveAllies(arena)
  if (allies.length === 0) return undefined
  const currentIdx = currentHeroId ? allies.findIndex((u) => u.id === currentHeroId) : -1
  for (let offset = 1; offset <= allies.length; offset++) {
    const candidate = allies[(currentIdx + offset + allies.length) % allies.length]
    if (candidate && !candidate.acted) return candidate
  }
  for (let offset = 1; offset <= allies.length; offset++) {
    const candidate = allies[(currentIdx + offset + allies.length) % allies.length]
    if (candidate && !candidate.moved) return candidate
  }
  return undefined
}

function getGaleShiftDirectionTiles(arena: ArenaState, shiftTarget: GridCoord): GridCoord[] {
  const tiles: GridCoord[] = []
  for (const dir of CARDINAL_DIRS) {
    const [dc, dr] = facingVector(dir)
    const nc = shiftTarget.col + dc
    const nr = shiftTarget.row + dr
    if (!isCellInBounds(arena, nc, nr)) continue
    const cell = arena.cells[nr]?.[nc]
    if (!cell) continue
    const isHazard = cell.terrain === 'void' || cell.terrain === 'water' || cell.terrain === 'lava'
    if (!cell.walkable && !isHazard) continue
    tiles.push({ col: nc, row: nr })
  }
  return tiles
}

function getPhaseSwapPartnerTiles(arena: ArenaState, first: GridCoord): GridCoord[] {
  const firstUnit = getArenaUnitAt(arena, first.col, first.row)
  const firstIsAlly = Boolean(firstUnit && firstUnit.alive && firstUnit.team === 'ally')
  const firstIsShard = !firstIsAlly && Boolean(getArenaShardAt(arena, first.col, first.row))
  if (!firstIsAlly && !firstIsShard) return []
  const tiles: GridCoord[] = []
  for (const unit of arena.units) {
    if (!unit.alive || unit.team !== 'ally') continue
    if (unit.col === first.col && unit.row === first.row) continue
    tiles.push({ col: unit.col, row: unit.row })
  }
  if (firstIsAlly) {
    for (const shard of arena.shards) {
      if (shard.col === first.col && shard.row === first.row) continue
      tiles.push({ col: shard.col, row: shard.row })
    }
  }
  return tiles
}

function buildActionForCell(ctrl: ArenaControllerState, col: number, row: number): ArenaAction | null {
  const { arena, armed } = ctrl
  if (arena.phase !== 'player') return null
  if (!isCellInBounds(arena, col, row)) return null

  if (armed.kind === 'move') {
    if (!ctrl.selectedHeroId) return null
    const legal = getArenaMoveTiles(arena, ctrl.selectedHeroId)
    if (!legal.some((t) => t.col === col && t.row === row)) return null
    return { kind: 'move', unitId: ctrl.selectedHeroId, col, row }
  }

  if (armed.kind === 'skill') {
    if (!ctrl.selectedHeroId) return null
    const legal = getArenaSkillTargetTiles(arena, ctrl.selectedHeroId, armed.skillIndex)
    if (!legal.some((t) => t.col === col && t.row === row)) return null
    return { kind: 'skill', unitId: ctrl.selectedHeroId, skillIndex: armed.skillIndex, col, row }
  }

  if (armed.cardId === 'gale_shift' || armed.cardId === 'aftershock') {
    if (!armed.shiftTarget) return null
    const dirTiles = getGaleShiftDirectionTiles(arena, armed.shiftTarget)
    if (!dirTiles.some((t) => t.col === col && t.row === row)) return null
    const dc = col - armed.shiftTarget.col
    const dr = row - armed.shiftTarget.row
    if (Math.abs(dc) + Math.abs(dr) !== 1) return null
    const dir = vectorToFacing(dc, dr, 'e')
    return {
      kind: 'card',
      cardId: armed.cardId,
      col: armed.shiftTarget.col,
      row: armed.shiftTarget.row,
      dir
    }
  }

  if (armed.cardId === 'phase_swap') {
    if (!armed.swapFirst) return null
    const partners = getPhaseSwapPartnerTiles(arena, armed.swapFirst)
    if (!partners.some((t) => t.col === col && t.row === row)) return null
    return {
      kind: 'card',
      cardId: 'phase_swap',
      col: armed.swapFirst.col,
      row: armed.swapFirst.row,
      pairCol: col,
      pairRow: row
    }
  }

  const legal = getArenaCardTargetTiles(arena, armed.cardId)
  if (!legal.some((t) => t.col === col && t.row === row)) return null
  return { kind: 'card', cardId: armed.cardId, col, row }
}

function emitActionSound(
  result: ArenaActionResult,
  arena: ArenaState,
  host: ArenaControllerHost
): void {
  if (!host.onSoundEvent && !host.onSound) return
  if (arena.phase === 'victory') {
    emitSound(host, { kind: 'victory' }, 'victory')
    return
  }
  if (arena.phase === 'defeat') {
    emitSound(host, { kind: 'defeat' }, 'defeat')
    return
  }

  if (host.onSoundEvent) {
    let emitted = false
    let pulseCount = 0
    for (const ev of result.events) {
      if (ev.kind === 'skill') {
        if (ev.skillId === 'kinetic_shot') host.onSoundEvent({ kind: 'arrow', pitch: 1.08 })
        else if (ev.skillId === 'meteor' || ev.skillId === 'gravity_well' || ev.skillId === 'beacon_swap') {
          host.onSoundEvent({ kind: 'magic', pitch: 1.08 })
        } else {
          host.onSoundEvent({ kind: 'slash', pitch: 1.04 })
        }
        emitted = true
      } else if (ev.kind === 'prism_rotate') {
        host.onSoundEvent({ kind: 'magic', pitch: 1.38 })
        emitted = true
      } else if (ev.kind === 'shard_deploy') {
        host.onSoundEvent({ kind: 'shield', pitch: 1.22 })
        emitted = true
      } else if (ev.kind === 'pulse_detonate') {
        host.onSoundEvent({ kind: 'magic', pitch: 1.12 + pulseCount * 0.14 })
        host.onSoundEvent({ kind: 'hit', pitch: 0.88 })
        pulseCount += 1
        emitted = true
      } else if (ev.kind === 'chasm_ko') {
        host.onSoundEvent({ kind: 'ko', pitch: 0.78 })
        host.onSoundEvent({ kind: 'crit', pitch: 0.92 })
        emitted = true
      } else if (ev.kind === 'wall_slam' || ev.kind === 'cliff_drop' || ev.kind === 'collision') {
        host.onSoundEvent({ kind: 'crit', pitch: 1.06 })
        emitted = true
      } else if (ev.kind === 'ko') {
        host.onSoundEvent({ kind: 'ko', pitch: 0.95 })
        emitted = true
      } else if (ev.kind === 'damage' && ev.amount > 0) {
        host.onSoundEvent({ kind: 'hit', pitch: 1.06 })
        emitted = true
      } else if (ev.kind === 'move' || ev.kind === 'swap' || ev.kind === 'slide') {
        host.onSoundEvent({ kind: 'step', pitch: 1.0 })
        emitted = true
      }
    }
    if (!emitted) host.onSoundEvent({ kind: 'card', pitch: 1.1 })
    return
  }

  for (const ev of result.events) {
    if (ev.kind === 'pulse_detonate' || ev.kind === 'prism_rotate' || ev.kind === 'shard_deploy') {
      host.onSound?.('shard')
      return
    }
  }
  for (const ev of result.events) {
    if (
      ev.kind === 'damage' ||
      ev.kind === 'ko' ||
      ev.kind === 'chasm_ko' ||
      ev.kind === 'wall_slam' ||
      ev.kind === 'collision' ||
      ev.kind === 'cliff_drop'
    ) {
      host.onSound?.('hit')
      return
    }
  }
  for (const ev of result.events) {
    if (ev.kind === 'move' || ev.kind === 'swap' || ev.kind === 'slide') {
      host.onSound?.('move')
      return
    }
  }
  host.onSound?.('tap')
}

export function getArenaPlaybackUnits(
  playback: ArenaEnemyPlayback,
  fallback: readonly ArenaUnit[]
): readonly ArenaUnit[] {
  if (playback.phase !== 'beat') return fallback
  const activeBeat = playback.beats[playback.beatIndex]
  if (!activeBeat) return fallback
  const snap = playback.timer >= BEAT_IMPACT_TIME ? activeBeat.unitsAfter : activeBeat.unitsBefore
  return snap ?? fallback
}

export function getArenaPlaybackShards(
  playback: ArenaEnemyPlayback,
  fallback: readonly ArenaShard[]
): readonly ArenaShard[] {
  if (playback.phase !== 'beat') return fallback
  const activeBeat = playback.beats[playback.beatIndex]
  if (!activeBeat) return fallback
  const snap = playback.timer >= BEAT_IMPACT_TIME ? activeBeat.shardsAfter : activeBeat.shardsBefore
  return snap ?? fallback
}

export function getArenaPlaybackUnitPos(
  playback: ArenaEnemyPlayback,
  unitId: string,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (playback.phase === 'beat') {
    const activeBeat = playback.beats[playback.beatIndex]
    const beforeU = activeBeat?.unitsBefore?.find((u) => u.id === unitId)
    const afterU = activeBeat?.unitsAfter?.find((u) => u.id === unitId)
    if (beforeU && afterU) {
      if (playback.timer < BEAT_IMPACT_TIME) {
        return [beforeU.x, beforeU.y, beforeU.z]
      }
      const span = Math.max(0.05, playback.beatDuration - BEAT_IMPACT_TIME)
      const t = Math.min(1, Math.max(0, (playback.timer - BEAT_IMPACT_TIME) / span))
      const ease = 1 - Math.pow(1 - t, 3)
      return [
        beforeU.x + (afterU.x - beforeU.x) * ease,
        beforeU.y + (afterU.y - beforeU.y) * ease,
        beforeU.z + (afterU.z - beforeU.z) * ease
      ]
    }
    return playback.unitStartPos.get(unitId) ?? fallback
  }
  const start = playback.unitPostBeatPos?.get(unitId) ?? playback.unitStartPos.get(unitId)
  if (!start) return fallback
  const end = playback.unitEndPos.get(unitId) ?? fallback
  const t = Math.min(1, Math.max(0, playback.timer / Math.max(0.05, playback.moveDuration)))
  const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
  const movedDist = Math.hypot(end[0] - start[0], end[2] - start[2])
  const hop = movedDist > 0.08 ? Math.sin(t * Math.PI) * 0.34 : 0
  return [
    start[0] + (end[0] - start[0]) * ease,
    start[1] + (end[1] - start[1]) * ease + hop,
    start[2] + (end[2] - start[2]) * ease
  ]
}

function spawnCalloutsFromEvents(ctrl: ArenaControllerState, events: readonly ArenaSimEvent[]): void {
  const stackByTile = new Map<string, number>()
  const push = (
    col: number,
    row: number,
    text: string,
    fill: string,
    stroke: string,
    textColor: string,
    duration = 1.15
  ): void => {
    const key = `${col},${row}`
    const stackIndex = stackByTile.get(key) ?? 0
    stackByTile.set(key, stackIndex + 1)
    ctrl.floatingCallouts.push({
      text,
      col,
      row,
      fill,
      stroke,
      textColor,
      age: 0,
      duration,
      stackIndex
    })
  }

  const chasmKoUnitIds = new Set<string>()
  for (const ev of events) {
    if (ev.kind === 'chasm_ko') chasmKoUnitIds.add(ev.unitId)
  }

  for (const ev of events) {
    if (ev.kind === 'chasm_ko') {
      const label = ev.terrain === 'water'
        ? 'WATER KO!'
        : ev.terrain === 'lava'
          ? 'LAVA KO!'
          : 'CHASM KO!'
      const fill = ev.terrain === 'water' ? '#12385cf0' : ev.terrain === 'lava' ? '#631d0ef0' : '#5c1420f0'
      const stroke = ev.terrain === 'water' ? '#6bd6ff' : ev.terrain === 'lava' ? '#ff8547' : '#ff6b7a'
      push(ev.col, ev.row, label, fill, stroke, '#fff0f2', 1.45)
    } else if (ev.kind === 'pulse_detonate') {
      push(ev.col, ev.row, 'PULSE BLAST!', '#5c2610f0', '#ff9d3b', '#fff4e0', 1.3)
    } else if (ev.kind === 'wall_slam') {
      push(ev.col, ev.row, 'SLAM!', '#4a2810ee', '#ffc857', '#fff8e1', 1.1)
    } else if (ev.kind === 'collision') {
      const target = getArenaUnit(ctrl.arena, ev.targetUnitId)
      if (target) {
        push(target.col, target.row, 'CRASH!', '#4a2810ee', '#ffc857', '#fff8e1', 1.1)
      }
    } else if (ev.kind === 'cliff_drop') {
      push(ev.col, ev.row, 'CLIFF!', '#4a2810ee', '#ffc857', '#fff8e1', 1.1)
    } else if (ev.kind === 'damage' && ev.amount > 0) {
      const target = getArenaUnit(ctrl.arena, ev.unitId)
      if (target) {
        push(
          target.col,
          target.row,
          `-${ev.amount} HP`,
          target.team === 'enemy' ? '#5a1824ee' : '#2a1c42ee',
          target.team === 'enemy' ? '#ff6b7a' : '#ff9d3b',
          '#ffffff',
          1.15
        )
      }
    } else if (ev.kind === 'ko' && !chasmKoUnitIds.has(ev.unitId)) {
      const target = getArenaUnit(ctrl.arena, ev.unitId)
      if (target) {
        push(target.col, target.row, 'KO!', '#5c1420f0', '#ff6b7a', '#fff0f2', 1.35)
      }
    } else if ((ev.kind === 'beam' || ev.kind === 'enemy_beat') && ev.bends.length > 0) {
      const bend = ev.bends[0]
      if (bend) {
        push(bend.col, bend.row, 'PRISM BEND!', '#0f3b54ee', '#7cf0ff', '#e0fcff', 1.2)
      }
    }
  }
}

function commitArenaAction(
  ctrl: ArenaControllerState,
  action: ArenaAction,
  host: ArenaControllerHost
): boolean {
  const result = executeArenaAction(ctrl.arena, action)
  if (!result.valid) {
    setToast(ctrl, result.summary, 1.8)
    host.onChanged()
    return false
  }

  clearTouchLock(ctrl)
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  setToast(ctrl, result.summary)
  pushCombatLog(ctrl, `T${ctrl.arena.turn}: ${result.summary}`)
  spawnCalloutsFromEvents(ctrl, result.events)
  host.onVisualEvents?.(result.events)
  emitActionSound(result, ctrl.arena, host)

  if (ctrl.arena.phase !== 'player') {
    const hasDramaticFinish = result.events.some(
      (ev) => ev.kind === 'chasm_ko' || ev.kind === 'pulse_detonate'
    )
    ctrl.outcomeDelayTimer = hasDramaticFinish ? 1.2 : 0.9
    ctrl.armed = { kind: 'move' }
    host.onChanged()
    maybeReportArenaBattleEnd(ctrl, host)
    return true
  }

  if (action.kind === 'move') {
    const movedHero = getArenaUnit(ctrl.arena, action.unitId)
    if (movedHero && movedHero.alive) {
      ctrl.selectedHeroId = movedHero.id
      ctrl.arena.selectedHeroId = movedHero.id
      if (!movedHero.acted) {
        ctrl.armed = { kind: 'skill', skillIndex: 0 }
      } else {
        const next = findNextUnactedHero(ctrl.arena, movedHero.id)
        if (next) {
          ctrl.selectedHeroId = next.id
          ctrl.arena.selectedHeroId = next.id
          ctrl.armed = pickDefaultArmedForHero(ctrl.arena, next.id)
        } else {
          ctrl.armed = { kind: 'move' }
        }
      }
    } else {
      ensureValidSelectedHero(ctrl)
      ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
    }
  } else if (action.kind === 'skill') {
    const next = findNextUnactedHero(ctrl.arena, action.unitId)
    if (next) {
      ctrl.selectedHeroId = next.id
      ctrl.arena.selectedHeroId = next.id
      ctrl.armed = pickDefaultArmedForHero(ctrl.arena, next.id)
    } else {
      ensureValidSelectedHero(ctrl)
      ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
    }
  } else if (action.kind === 'card') {
    ensureValidSelectedHero(ctrl)
    ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  } else {
    ensureValidSelectedHero(ctrl)
    ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  }

  host.onChanged()
  maybeReportArenaBattleEnd(ctrl, host)
  return true
}

function syncControllerToArena(ctrl: ArenaControllerState, arena: ArenaState): void {
  ctrl.arena = arena
  ctrl.selectedHeroId = arena.selectedHeroId
  ctrl.armed = pickDefaultArmedForHero(arena, arena.selectedHeroId)
  ctrl.hoveredCell = null
  ctrl.lockedCell = null
  ctrl.lockedPreview = null
  ctrl.inspectedCell = null
  ctrl.toastText = ''
  ctrl.toastKind = 'info'
  ctrl.toastTimer = 0
  ctrl.outcomeDelayTimer = 0
  ctrl.combatLog = []
  ctrl.toolsOpen = false
  ctrl.combatLogOpen = false
  ctrl.paused = false
  ctrl.floatingCallouts = []
  ctrl.enemyPlayback = null
  ctrl.battleEndReported = false
  ctrl.battleEndSummary = ''
}

function buildArenaControllerState(
  arena: ArenaState,
  providedState: boolean,
  source: ArenaBattleSource
): ArenaControllerState {
  return {
    arena,
    source,
    selectedHeroId: arena.selectedHeroId,
    armed: pickDefaultArmedForHero(arena, arena.selectedHeroId),
    hoveredCell: null,
    lockedCell: null,
    lockedPreview: null,
    inspectedCell: null,
    toastText: '',
    toastKind: 'info',
    toastTimer: 0,
    outcomeDelayTimer: 0,
    combatLog: [],
    toolsOpen: false,
    combatLogOpen: false,
    paused: false,
    floatingCallouts: [],
    enemyPlayback: null,
    battleEndReported: false,
    battleEndSummary: '',
    providedState
  }
}

export function createArenaControllerState(
  presetOrState: number | ArenaState = 0,
  source?: ArenaBattleSource
): ArenaControllerState {
  if (typeof presetOrState === 'number') {
    return buildArenaControllerState(createArenaState(presetOrState), false, source ?? 'preset')
  }
  return buildArenaControllerState(presetOrState, true, source ?? inferArenaBattleSource(presetOrState))
}

export function createArenaControllerStateFromArena(
  arena: ArenaState,
  source?: ArenaBattleSource
): ArenaControllerState {
  return createArenaControllerState(arena, source)
}

export function resetArenaControllerState(
  ctrl: ArenaControllerState,
  presetOrState?: number | ArenaState,
  source?: ArenaBattleSource
): void {
  if (presetOrState !== undefined && typeof presetOrState !== 'number') {
    syncControllerToArena(ctrl, presetOrState)
    ctrl.source = source ?? inferArenaBattleSource(presetOrState)
    ctrl.providedState = true
    return
  }
  const targetPreset = presetOrState !== undefined ? presetOrState : ctrl.arena.presetIndex
  const fresh = createArenaState(targetPreset)
  syncControllerToArena(ctrl, fresh)
  ctrl.source = source ?? 'preset'
  ctrl.providedState = false
}

export function resetArenaControllerStateFromArena(
  ctrl: ArenaControllerState,
  arena: ArenaState,
  source?: ArenaBattleSource
): void {
  resetArenaControllerState(ctrl, arena, source)
}

export function selectArenaHero(
  ctrl: ArenaControllerState,
  heroId: string,
  host: ArenaControllerHost
): void {
  if (ctrl.arena.phase !== 'player') return
  const unit = getArenaUnit(ctrl.arena, heroId)
  if (!unit || !unit.alive || unit.team !== 'ally') return
  ctrl.selectedHeroId = unit.id
  ctrl.arena.selectedHeroId = unit.id
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, unit.id)
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  emitSound(host, { kind: 'card', pitch: 1.12 }, 'tap')
  host.onChanged()
}

export function armArenaMove(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  if (ctrl.arena.phase !== 'player') return
  const hero = ensureValidSelectedHero(ctrl)
  if (hero && hero.moved) {
    setToast(ctrl, `${hero.name} already moved this turn`, 1.8, 'warning')
  }
  ctrl.armed = { kind: 'move' }
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  emitSound(host, { kind: 'card', pitch: 1.06 }, 'tap')
  host.onChanged()
}

export function armArenaSkill(
  ctrl: ArenaControllerState,
  skillIndex: 0 | 1,
  host: ArenaControllerHost
): void {
  if (ctrl.arena.phase !== 'player') return
  if (showArenaLockedControlToast(ctrl, `arena-skill-${skillIndex}`, host)) return
  const hero = ensureValidSelectedHero(ctrl)
  if (!hero) return
  if (
    hero.queuedSkill &&
    hero.queuedSkill.skillIndex === skillIndex &&
    ctrl.armed.kind === 'skill' &&
    ctrl.armed.skillIndex === skillIndex
  ) {
    cancelArenaHeroQueuedSkill(ctrl, hero.id, host)
    return
  }
  ctrl.armed = { kind: 'skill', skillIndex }
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  if (hero.queuedSkill && hero.queuedSkill.skillIndex === skillIndex) {
    setToast(
      ctrl,
      host.isTouchPrimary
        ? 'Pick a new tile to re-aim, or tap again to cancel'
        : 'Pick a new tile to re-aim, or press X / click again to cancel',
      2.0
    )
  }
  emitSound(host, { kind: 'card', pitch: 1.14 }, 'tap')
  host.onChanged()
}

export function cancelArenaHeroQueuedSkill(
  ctrl: ArenaControllerState,
  heroId: string,
  host: ArenaControllerHost
): boolean {
  if (ctrl.arena.phase !== 'player' || ctrl.enemyPlayback !== null || ctrl.paused) return false
  return commitArenaAction(ctrl, { kind: 'cancel_skill', unitId: heroId }, host)
}

export function armArenaCard(
  ctrl: ArenaControllerState,
  cardId: ArenaUsableCardId,
  host: ArenaControllerHost
): void {
  if (ctrl.arena.phase !== 'player') return
  if (getArenaLockedControlMessage(ctrl.arena, `arena-card-${cardId}`)) {
    showArenaLockedControlToast(ctrl, `arena-card-${cardId}`, host)
    return
  }
  const spec = ARENA_USABLE_CARD_BY_ID[cardId]
  if (!spec) return

  if (
    ctrl.armed.kind === 'card' &&
    ctrl.armed.cardId === cardId &&
    !ctrl.armed.shiftTarget &&
    !ctrl.armed.swapFirst
  ) {
    ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
    clearTouchLock(ctrl)
    emitSound(host, { kind: 'card', pitch: 0.94 }, 'tap')
    host.onChanged()
    return
  }

  const effectiveCost = getArenaCardEffectiveCost(ctrl.arena, cardId)
  if (ctrl.arena.ap < effectiveCost) {
    setToast(ctrl, `Need ${effectiveCost} AP for ${spec.name}`, 1.8, 'warning')
    emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
    host.onChanged()
    return
  }

  if (cardId === 'prism_twist') {
    if (ctrl.arena.prismTwistsUsed >= ARENA_MAX_PRISM_TWISTS_PER_TURN) {
      setToast(ctrl, `${spec.name} limit reached this turn`, 1.8, 'warning')
      emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
      host.onChanged()
      return
    }
  } else if (ctrl.arena.usedCardsThisTurn.includes(cardId)) {
    setToast(ctrl, `${spec.name} already used this turn`, 1.8, 'warning')
    emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
    host.onChanged()
    return
  }

  const legal = getArenaCardTargetTiles(ctrl.arena, cardId)
  if (legal.length === 0) {
    setToast(ctrl, `No valid targets for ${spec.name}`, 1.8, 'warning')
    emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
    host.onChanged()
    return
  }

  ctrl.armed = { kind: 'card', cardId }
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  emitSound(host, { kind: 'card', pitch: 1.16 }, 'tap')
  host.onChanged()
}

export function dismissArenaInspector(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  if (!ctrl.inspectedCell) return
  ctrl.inspectedCell = null
  emitSound(host, { kind: 'card', pitch: 0.94 }, 'tap')
  host.onChanged()
}

export function toggleArenaTools(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  ctrl.toolsOpen = !ctrl.toolsOpen
  ctrl.combatLogOpen = false
  emitSound(host, { kind: 'card', pitch: ctrl.toolsOpen ? 1.1 : 0.94 }, 'tap')
  host.onChanged()
}

export function toggleArenaCombatLog(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  ctrl.combatLogOpen = !ctrl.combatLogOpen
  if (ctrl.combatLogOpen) ctrl.toolsOpen = false
  emitSound(host, { kind: 'card', pitch: ctrl.combatLogOpen ? 1.1 : 0.94 }, 'tap')
  host.onChanged()
}

export function setArenaPaused(ctrl: ArenaControllerState, paused: boolean, host: ArenaControllerHost): void {
  ctrl.paused = paused
  if (paused) {
    ctrl.toolsOpen = false
    ctrl.combatLogOpen = false
  }
  emitSound(host, { kind: 'card', pitch: paused ? 0.96 : 1.08 }, 'tap')
  host.onChanged()
}

export function cancelArenaSelection(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  if (ctrl.paused) {
    ctrl.paused = false
    emitSound(host, { kind: 'card', pitch: 0.96 }, 'tap')
    host.onChanged()
    return
  }
  if (ctrl.toolsOpen || ctrl.combatLogOpen) {
    ctrl.toolsOpen = false
    ctrl.combatLogOpen = false
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  if (ctrl.inspectedCell !== null) {
    ctrl.inspectedCell = null
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  if (ctrl.lockedCell !== null || ctrl.lockedPreview !== null) {
    clearTouchLock(ctrl)
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  if (
    ctrl.armed.kind === 'card' &&
    (ctrl.armed.cardId === 'gale_shift' || ctrl.armed.cardId === 'aftershock') &&
    ctrl.armed.shiftTarget
  ) {
    ctrl.armed = { kind: 'card', cardId: ctrl.armed.cardId }
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === 'phase_swap' && ctrl.armed.swapFirst) {
    ctrl.armed = { kind: 'card', cardId: 'phase_swap' }
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  if (ctrl.armed.kind !== 'move') {
    ctrl.armed = { kind: 'move' }
    emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
    host.onChanged()
    return
  }
  host.onChanged()
}

export function getArenaHighlightedTiles(
  ctrl: ArenaControllerState
): { readonly moveTiles: GridCoord[]; readonly targetTiles: GridCoord[] } {
  if (ctrl.arena.phase !== 'player') {
    return { moveTiles: [], targetTiles: [] }
  }
  if (ctrl.armed.kind === 'move') {
    const moveTiles = ctrl.selectedHeroId ? getArenaMoveTiles(ctrl.arena, ctrl.selectedHeroId) : []
    return { moveTiles, targetTiles: [] }
  }
  if (ctrl.armed.kind === 'skill') {
    const targetTiles = ctrl.selectedHeroId
      ? getArenaSkillTargetTiles(ctrl.arena, ctrl.selectedHeroId, ctrl.armed.skillIndex)
      : []
    return { moveTiles: [], targetTiles }
  }
  if (
    (ctrl.armed.cardId === 'gale_shift' || ctrl.armed.cardId === 'aftershock') &&
    ctrl.armed.shiftTarget
  ) {
    return {
      moveTiles: [],
      targetTiles: getGaleShiftDirectionTiles(ctrl.arena, ctrl.armed.shiftTarget)
    }
  }
  if (ctrl.armed.cardId === 'phase_swap' && ctrl.armed.swapFirst) {
    return {
      moveTiles: [],
      targetTiles: getPhaseSwapPartnerTiles(ctrl.arena, ctrl.armed.swapFirst)
    }
  }
  return {
    moveTiles: [],
    targetTiles: getArenaCardTargetTiles(ctrl.arena, ctrl.armed.cardId)
  }
}

function buildDirectEnemyAttackAction(
  ctrl: ArenaControllerState,
  col: number,
  row: number
): ArenaAction | null {
  if (ctrl.armed.kind !== 'move' || !ctrl.selectedHeroId) return null
  const tappedUnit = getArenaUnitAt(ctrl.arena, col, row)
  if (!tappedUnit || !tappedUnit.alive || tappedUnit.team !== 'enemy') return null
  const hero = getArenaUnit(ctrl.arena, ctrl.selectedHeroId)
  const primaryIdx: 0 | 1 = 0
  if (!hero || !hero.alive || hero.acted || !ctrl.arena.allowedSkillIndices.includes(primaryIdx)) return null
  const skillTargets = getArenaSkillTargetTiles(ctrl.arena, hero.id, primaryIdx)
  if (!skillTargets.some((t) => t.col === col && t.row === row)) return null
  return { kind: 'skill', unitId: hero.id, skillIndex: primaryIdx, col, row }
}

export function resolveArenaHoverPreview(ctrl: ArenaControllerState): ArenaActionPreview | null {
  if (ctrl.arena.phase !== 'player') return null
  if (ctrl.lockedPreview && ctrl.lockedPreview.valid) {
    return ctrl.lockedPreview
  }
  if (!ctrl.hoveredCell) return null
  const action =
    buildActionForCell(ctrl, ctrl.hoveredCell.col, ctrl.hoveredCell.row) ??
    buildDirectEnemyAttackAction(ctrl, ctrl.hoveredCell.col, ctrl.hoveredCell.row)
  if (!action) return null
  const preview = previewArenaAction(ctrl.arena, action)
  return preview.valid ? preview : null
}

export function setArenaHoveredCell(ctrl: ArenaControllerState, cell: GridCoord | null): boolean {
  if (cell === null) {
    if (ctrl.hoveredCell === null) return false
    ctrl.hoveredCell = null
    return true
  }
  if (
    ctrl.hoveredCell !== null &&
    ctrl.hoveredCell.col === cell.col &&
    ctrl.hoveredCell.row === cell.row
  ) {
    return false
  }
  ctrl.hoveredCell = { col: cell.col, row: cell.row }
  return true
}

export function handleArenaBoardTap(
  ctrl: ArenaControllerState,
  col: number,
  row: number,
  host: ArenaControllerHost
): boolean {
  if (ctrl.arena.phase !== 'player' || ctrl.enemyPlayback !== null || ctrl.paused) return false
  if (!isCellInBounds(ctrl.arena, col, row)) return false
  ctrl.toolsOpen = false

  // Two-step flow for Gale Shift & Aftershock:
  // Step 1: pick a valid subject (unit/shard for Gale Shift, enemy for Aftershock)
  // Step 2: pick one of the adjacent non-pillar cardinal tiles to slide/push
  if (
    ctrl.armed.kind === 'card' &&
    (ctrl.armed.cardId === 'gale_shift' || ctrl.armed.cardId === 'aftershock')
  ) {
    const cardId = ctrl.armed.cardId
    const validSubjects = getArenaCardTargetTiles(ctrl.arena, cardId)
    const isSubjectTile = validSubjects.some((t) => t.col === col && t.row === row)

    if (!ctrl.armed.shiftTarget) {
      if (isSubjectTile) {
        ctrl.armed = { kind: 'card', cardId, shiftTarget: { col, row } }
        ctrl.inspectedCell = null
        clearTouchLock(ctrl)
        ctrl.toastText = ''
        ctrl.toastTimer = 0
        emitSound(host, { kind: 'card', pitch: 1.14 }, 'tap')
        host.onChanged()
        return true
      }
      // Keep card armed and prompt the player instead of silently disarming
      const prompt = cardId === 'gale_shift'
        ? 'Select a unit or shard to shift'
        : 'Select an enemy to push'
      setToast(ctrl, prompt, 1.8, 'warning')
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
      host.onChanged()
      return true
    }

    // Step 2: tapping the selected subject deselects it back to step 1
    if (ctrl.armed.shiftTarget.col === col && ctrl.armed.shiftTarget.row === row) {
      ctrl.armed = { kind: 'card', cardId }
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.94 }, 'tap')
      host.onChanged()
      return true
    }

    const dirAction = buildActionForCell(ctrl, col, row)
    if (!dirAction) {
      if (isSubjectTile) {
        ctrl.armed = { kind: 'card', cardId, shiftTarget: { col, row } }
        clearTouchLock(ctrl)
        emitSound(host, { kind: 'card', pitch: 1.14 }, 'tap')
        host.onChanged()
        return true
      }
      setToast(ctrl, 'Pick an open adjacent tile to set direction', 1.8, 'warning')
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
      host.onChanged()
      return true
    }
    // Valid direction tile falls through to preview/commit flow below
  }

  // Two-step flow for Phase Swap:
  // Step 1: pick an ally or shard
  // Step 2: pick a valid swap partner (another ally, or a shard if step 1 was an ally)
  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === 'phase_swap') {
    const validFirsts = getArenaCardTargetTiles(ctrl.arena, 'phase_swap')
    const isFirstTile = validFirsts.some((t) => t.col === col && t.row === row)

    if (!ctrl.armed.swapFirst) {
      if (isFirstTile) {
        ctrl.armed = { kind: 'card', cardId: 'phase_swap', swapFirst: { col, row } }
        ctrl.inspectedCell = null
        clearTouchLock(ctrl)
        ctrl.toastText = ''
        ctrl.toastTimer = 0
        emitSound(host, { kind: 'card', pitch: 1.14 }, 'tap')
        host.onChanged()
        return true
      }
      setToast(ctrl, 'Select an ally or shard to swap', 1.8, 'warning')
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
      host.onChanged()
      return true
    }

    if (ctrl.armed.swapFirst.col === col && ctrl.armed.swapFirst.row === row) {
      ctrl.armed = { kind: 'card', cardId: 'phase_swap' }
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.94 }, 'tap')
      host.onChanged()
      return true
    }

    const swapAction = buildActionForCell(ctrl, col, row)
    if (!swapAction) {
      if (isFirstTile) {
        ctrl.armed = { kind: 'card', cardId: 'phase_swap', swapFirst: { col, row } }
        clearTouchLock(ctrl)
        emitSound(host, { kind: 'card', pitch: 1.14 }, 'tap')
        host.onChanged()
        return true
      }
      setToast(ctrl, 'Select a valid swap partner (ally or shard)', 1.8, 'warning')
      clearTouchLock(ctrl)
      emitSound(host, { kind: 'card', pitch: 0.86 }, 'tap')
      host.onChanged()
      return true
    }
    // Valid swap partner falls through to preview/commit flow below
  }

  // Check if tapped cell is a legal action target for the currently armed mode.
  // Doing this before ally selection preserves targeting allies with beacon_swap,
  // meteor, gravity_well, shield_ram, strike, and gale_shift.
  const action = buildActionForCell(ctrl, col, row)
  if (action !== null) {
    const preview = previewArenaAction(ctrl.arena, action)
    if (!preview.valid) return false

    if (host.isTouchPrimary) {
      if (
        ctrl.lockedCell !== null &&
        ctrl.lockedCell.col === col &&
        ctrl.lockedCell.row === row &&
        ctrl.lockedPreview !== null
      ) {
        return commitArenaAction(ctrl, action, host)
      }
      ctrl.lockedCell = { col, row }
      ctrl.lockedPreview = preview
      ctrl.hoveredCell = { col, row }
      ctrl.inspectedCell = null
      emitSound(host, { kind: 'card', pitch: 1.18 }, 'tap')
      host.onChanged()
      return true
    }

    return commitArenaAction(ctrl, action, host)
  }

  // Tapping an alive ally selects them
  const tappedUnit = getArenaUnitAt(ctrl.arena, col, row)
  if (tappedUnit && tappedUnit.alive && tappedUnit.team === 'ally') {
    selectArenaHero(ctrl, tappedUnit.id, host)
    return true
  }

  // Ergonomic click-to-attack: when Move is armed and the player clicks an enemy in range
  // of the selected hero's primary attack skill, arm & execute (or lock-preview on touch) directly.
  const attackAction = buildDirectEnemyAttackAction(ctrl, col, row)
  if (attackAction) {
    const preview = previewArenaAction(ctrl.arena, attackAction)
    if (preview.valid) {
      ctrl.armed = { kind: 'skill', skillIndex: 0 }
      ctrl.inspectedCell = null
      if (host.isTouchPrimary) {
        ctrl.lockedCell = { col, row }
        ctrl.lockedPreview = preview
        ctrl.hoveredCell = { col, row }
        emitSound(host, { kind: 'card', pitch: 1.18 }, 'tap')
        host.onChanged()
        return true
      }
      return commitArenaAction(ctrl, attackAction, host)
    }
  }

  // Tapping elsewhere clears any pending touch preview lock
  if (ctrl.lockedCell !== null || ctrl.lockedPreview !== null) {
    clearTouchLock(ctrl)
    emitSound(host, { kind: 'card', pitch: 0.94 }, 'tap')
    host.onChanged()
    return true
  }

  // Tap-to-inspect non-target enemy, shard, or terrain tile
  const tappedCell = ctrl.arena.cells[row]?.[col]
  const tappedShard = getArenaShardAt(ctrl.arena, col, row)
  if (
    (tappedUnit && tappedUnit.alive) ||
    tappedShard ||
    (tappedCell && tappedCell.terrain !== 'void')
  ) {
    if (ctrl.inspectedCell && ctrl.inspectedCell.col === col && ctrl.inspectedCell.row === row) {
      ctrl.inspectedCell = null
    } else {
      ctrl.inspectedCell = { col, row }
    }
    emitSound(host, { kind: 'card', pitch: 1.04 }, 'tap')
    host.onChanged()
    return true
  }

  if (ctrl.inspectedCell !== null) {
    ctrl.inspectedCell = null
    host.onChanged()
    return true
  }

  return false
}

export function commitLockedArenaPreview(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): boolean {
  if (ctrl.arena.phase !== 'player') return false
  if (!ctrl.lockedCell || !ctrl.lockedPreview) return false
  const action = buildActionForCell(ctrl, ctrl.lockedCell.col, ctrl.lockedCell.row)
  if (!action) {
    clearTouchLock(ctrl)
    host.onChanged()
    return false
  }
  return commitArenaAction(ctrl, action, host)
}

export function triggerArenaUndo(ctrl: ArenaControllerState, host: ArenaControllerHost): boolean {
  if (ctrl.enemyPlayback !== null) return false
  const ok = undoArenaStep(ctrl.arena)
  if (!ok) return false
  ctrl.selectedHeroId = ctrl.arena.selectedHeroId
  ensureValidSelectedHero(ctrl)
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  ctrl.hoveredCell = null
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  setToast(ctrl, 'Undid last action', 1.6)
  emitSound(host, { kind: 'card', pitch: 0.92 }, 'tap')
  host.onChanged()
  return true
}

export function triggerArenaResetTurn(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): boolean {
  const ok = resetArenaTurn(ctrl.arena)
  if (!ok) return false
  ctrl.selectedHeroId = ctrl.arena.selectedHeroId
  ensureValidSelectedHero(ctrl)
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  ctrl.hoveredCell = null
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)
  setToast(ctrl, 'Reset turn', 1.6)
  emitSound(host, { kind: 'card', pitch: 0.9 }, 'tap')
  host.onChanged()
  return true
}

function readArenaPhase(arena: ArenaState): ArenaPhase {
  return arena.phase
}

function formatEnemyBeatLog(beat: ArenaEnemyBeatVisual, arena: ArenaState): string {
  const prefix = beat.team === 'ally' ? `Hero Beat ${beat.beat}` : `Enemy Beat ${beat.beat}`
  const dmgEvents = beat.events.filter((ev) => ev.kind === 'damage' && ev.amount > 0)
  const koEvents = beat.events.filter((ev) => ev.kind === 'ko' || ev.kind === 'chasm_ko')
  const slideEvents = beat.events.filter((ev) => ev.kind === 'slide')
  const swapEvents = beat.events.filter((ev) => ev.kind === 'swap')
  if (dmgEvents.length === 0 && koEvents.length === 0 && slideEvents.length === 0 && swapEvents.length === 0) {
    return `${prefix}: ${beat.attackerName} ${beat.team === 'ally' ? 'whiffed' : 'missed'}`
  }
  const parts: string[] = []
  for (const ev of dmgEvents) {
    if (ev.kind !== 'damage') continue
    const target = getArenaUnit(arena, ev.unitId)
    parts.push(`${target?.name ?? 'Unit'} -${ev.amount} HP`)
  }
  if (slideEvents.length > 0) {
    parts.push(`pushed ${slideEvents.length}`)
  }
  if (swapEvents.length > 0) {
    parts.push('swapped')
  }
  if (koEvents.length > 0) {
    parts.push('KO!')
  }
  return `${prefix}: ${beat.attackerName} -> ${parts.join(', ')}`
}

function applyBeatEventsToSnapshot(
  arena: ArenaState,
  units: ArenaUnit[],
  shards: ArenaShard[],
  beatEvents: readonly ArenaSimEvent[]
): void {
  for (const ev of beatEvents) {
    if (ev.kind === 'move') {
      const u = units.find((item) => item.id === ev.unitId)
      if (u) {
        u.col = ev.toCol
        u.row = ev.toRow
        syncUnitTransform(arena, u)
      }
    } else if (ev.kind === 'slide') {
      if (ev.subjectKind === 'unit') {
        const u = units.find((item) => item.id === ev.subjectId)
        if (u) {
          u.col = ev.toCol
          u.row = ev.toRow
          syncUnitTransform(arena, u)
        }
      } else {
        const s = shards.find((item) => item.id === ev.subjectId)
        if (s) {
          s.col = ev.toCol
          s.row = ev.toRow
        }
      }
    } else if (ev.kind === 'swap') {
      const u = units.find((item) => item.id === ev.unitId)
      if (u) {
        u.col = ev.toCol
        u.row = ev.toRow
        syncUnitTransform(arena, u)
      }
      if (ev.targetKind === 'unit') {
        const other = units.find((item) => item.id === ev.targetId)
        if (other) {
          other.col = ev.fromCol
          other.row = ev.fromRow
          syncUnitTransform(arena, other)
        }
      } else {
        const s = shards.find((item) => item.id === ev.targetId)
        if (s) {
          s.col = ev.fromCol
          s.row = ev.fromRow
        }
      }
    } else if (ev.kind === 'damage') {
      const u = units.find((item) => item.id === ev.unitId)
      if (u) u.hp = ev.hpAfter
    } else if (ev.kind === 'ko' || ev.kind === 'chasm_ko') {
      const u = units.find((item) => item.id === ev.unitId)
      if (u) {
        u.hp = 0
        u.alive = false
        if (ev.kind === 'chasm_ko') {
          u.col = ev.col
          u.row = ev.row
          syncUnitTransform(arena, u)
        }
      }
    } else if (ev.kind === 'prism_rotate') {
      const s = shards.find((item) => item.id === ev.shardId)
      if (s) s.facing = ev.facingAfter
    } else if (ev.kind === 'pulse_detonate' || ev.kind === 'shard_destroyed') {
      const idx = shards.findIndex((item) => item.id === ev.shardId)
      if (idx >= 0) shards.splice(idx, 1)
    }
  }
}

function buildEnemyTurnPlayback(
  arena: ArenaState,
  unitStartPos: ReadonlyMap<string, readonly [number, number, number]>,
  events: readonly ArenaSimEvent[],
  preBeatUnits: readonly ArenaUnit[],
  preBeatShards: readonly ArenaShard[]
): ArenaEnemyPlayback | null {
  const unitEndPos = new Map<string, readonly [number, number, number]>()
  for (const unit of arena.units) {
    unitEndPos.set(unit.id, [unit.x, unit.y, unit.z])
  }

  const beats: ArenaEnemyBeatVisual[] = []
  let currentBeat: ArenaEnemyBeatVisual | null = null
  let currentBeatEvents: ArenaSimEvent[] | null = null
  for (const ev of events) {
    if (ev.kind === 'hero_beat') {
      const actor = getArenaUnit(arena, ev.unitId)
      const beatEvents: ArenaSimEvent[] = [ev]
      currentBeatEvents = beatEvents
      const kind: 'melee' | 'line' | 'aoe' =
        ev.skillId === 'kinetic_shot'
          ? 'line'
          : ev.skillId === 'meteor' || ev.skillId === 'gravity_well'
            ? 'aoe'
            : 'melee'
      currentBeat = {
        team: 'ally',
        unitId: ev.unitId,
        attackerName: actor?.name ?? 'Hero',
        beat: ev.beat,
        skillId: ev.skillId,
        telegraphKind: kind,
        cells: [{ col: ev.col, row: ev.row }],
        bends: [],
        events: beatEvents
      }
      beats.push(currentBeat)
    } else if (ev.kind === 'enemy_beat') {
      const attacker = getArenaUnit(arena, ev.unitId)
      const beatEvents: ArenaSimEvent[] = [ev]
      currentBeatEvents = beatEvents
      currentBeat = {
        team: 'enemy',
        unitId: ev.unitId,
        attackerName: attacker?.name ?? 'Enemy',
        beat: ev.beat,
        telegraphKind: ev.telegraphKind,
        cells: ev.cells,
        bends: ev.bends,
        events: beatEvents
      }
      beats.push(currentBeat)
    } else if (ev.kind === 'turn_start') {
      currentBeat = null
      currentBeatEvents = null
    } else if (currentBeatEvents) {
      currentBeatEvents.push(ev)
      if (ev.kind === 'beam' && currentBeat && currentBeat.team === 'ally') {
        currentBeat.cells = ev.cells
        currentBeat.bends = ev.bends
      }
    }
  }

  // Reconstruct per-beat unit/shard snapshots so pushes, swaps, HP loss, and KOs animate on their exact Beat
  const rollingUnits = preBeatUnits.map(cloneUnit)
  const rollingShards = preBeatShards.map(cloneShard)
  for (const beat of beats) {
    beat.unitsBefore = rollingUnits.map(cloneUnit)
    beat.shardsBefore = rollingShards.map(cloneShard)
    applyBeatEventsToSnapshot(arena, rollingUnits, rollingShards, beat.events)
    beat.unitsAfter = rollingUnits.map(cloneUnit)
    beat.shardsAfter = rollingShards.map(cloneShard)
  }

  const unitPostBeatPos = new Map<string, readonly [number, number, number]>()
  let hasEnemyMove = false
  for (const u of rollingUnits) {
    unitPostBeatPos.set(u.id, [u.x, u.y, u.z])
  }
  for (const unit of arena.units) {
    if (!unit.alive) continue
    const post = unitPostBeatPos.get(unit.id) ?? unitStartPos.get(unit.id)
    if (post && Math.hypot(unit.x - post[0], unit.z - post[2]) > 0.08) {
      hasEnemyMove = true
    }
  }

  if (beats.length === 0 && !hasEnemyMove) return null
  return {
    beats,
    unitStartPos,
    unitPostBeatPos,
    unitEndPos,
    preBeatUnits,
    preBeatShards,
    hasEnemyMove,
    beatIndex: 0,
    phase: beats.length > 0 ? 'beat' : 'move',
    timer: 0,
    beatDuration: 0.55,
    moveDuration: 0.38,
    beatEffectsSpawned: false
  }
}

export function triggerArenaEndTurn(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): boolean {
  if (ctrl.arena.phase !== 'player' || ctrl.enemyPlayback !== null || ctrl.paused) return false
  const unitStartPos = new Map<string, readonly [number, number, number]>()
  for (const unit of ctrl.arena.units) {
    unitStartPos.set(unit.id, [unit.x, unit.y, unit.z])
  }
  const preBeatUnits = ctrl.arena.units.map(cloneUnit)
  const preBeatShards = ctrl.arena.shards.map(cloneShard)

  const result = executeArenaAction(ctrl.arena, { kind: 'end_turn' })
  if (!result.valid) return false
  ctrl.selectedHeroId = ctrl.arena.selectedHeroId
  ensureValidSelectedHero(ctrl)
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  ctrl.inspectedCell = null
  ctrl.toolsOpen = false
  clearTouchLock(ctrl)

  const playback = buildEnemyTurnPlayback(ctrl.arena, unitStartPos, result.events, preBeatUnits, preBeatShards)
  if (playback) {
    ctrl.enemyPlayback = playback
    emitSound(host, { kind: 'turn', team: 'enemy' }, 'tap')
    host.onChanged()
    return true
  }

  const phaseAfter = readArenaPhase(ctrl.arena)
  const msg = phaseAfter === 'victory'
    ? 'Victory!'
    : phaseAfter === 'defeat'
      ? 'Defeat!'
      : `Turn ${ctrl.arena.turn}`
  if (phaseAfter === 'victory' || phaseAfter === 'defeat') {
    ctrl.outcomeDelayTimer = 0.9
  } else {
    emitSound(host, { kind: 'turn', team: 'ally' }, 'tap')
  }
  setToast(ctrl, msg, 2.0)
  pushCombatLog(ctrl, `Turn ${ctrl.arena.turn} started`)
  spawnCalloutsFromEvents(ctrl, result.events)
  host.onVisualEvents?.(result.events)
  emitActionSound(result, ctrl.arena, host)
  host.onChanged()
  maybeReportArenaBattleEnd(ctrl, host)
  return true
}

export function restartArenaBattle(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): void {
  const restarted = restartArena(ctrl.arena)
  syncControllerToArena(ctrl, restarted)
  setToast(ctrl, ctrl.arena.title, 2.0)
  emitSound(host, { kind: 'card', pitch: 1.0 }, 'tap')
  host.onChanged()
}

export function switchArenaPreset(
  ctrl: ArenaControllerState,
  presetIndex: number,
  host: ArenaControllerHost
): void {
  resetArenaControllerState(ctrl, presetIndex)
  setToast(ctrl, ctrl.arena.title, 2.0)
  emitSound(host, { kind: 'card', pitch: 1.04 }, 'tap')
  host.onChanged()
}

function cycleArenaHero(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  const allies = getAliveAllies(ctrl.arena)
  if (allies.length === 0) return
  const currentIdx = ctrl.selectedHeroId ? allies.findIndex((u) => u.id === ctrl.selectedHeroId) : -1
  const next = allies[(currentIdx + 1 + allies.length) % allies.length]
  if (next) {
    selectArenaHero(ctrl, next.id, host)
  }
}

function armArenaCardSlot(
  ctrl: ArenaControllerState,
  slotIndex: number,
  host: ArenaControllerHost
): boolean {
  const dockIds = getArenaDockCardIds(ctrl.arena)
  const cardId: ArenaUsableCardId | undefined = dockIds[slotIndex] ?? ARENA_CARDS[slotIndex]?.id
  if (!cardId) return false
  armArenaCard(ctrl, cardId, host)
  return true
}

export function handleArenaKeyDown(
  ctrl: ArenaControllerState,
  key: string,
  host: ArenaControllerHost,
  shiftKey = false
): boolean {
  const lower = key.toLowerCase()

  if (key === 'Escape') {
    if (ctrl.paused || ctrl.toolsOpen || ctrl.combatLogOpen || ctrl.inspectedCell !== null) {
      cancelArenaSelection(ctrl, host)
      return true
    }
    if (ctrl.arena.phase !== 'player') {
      host.onExitToTitle()
      return true
    }
    if (ctrl.lockedCell !== null || ctrl.lockedPreview !== null || ctrl.armed.kind !== 'move') {
      cancelArenaSelection(ctrl, host)
      return true
    }
    host.onExitToTitle()
    return true
  }

  if ((shiftKey && lower === 'r') || key === 'R') {
    restartArenaBattle(ctrl, host)
    setToast(ctrl, `Restarted ${ctrl.arena.title}`, 1.8)
    host.onChanged()
    return true
  }

  if (ctrl.arena.phase !== 'player' || ctrl.paused || ctrl.enemyPlayback !== null) return false

  if (key === '1') {
    armArenaSkill(ctrl, 0, host)
    return true
  }
  if (key === '2') {
    armArenaSkill(ctrl, 1, host)
    return true
  }
  if (lower === 'm') {
    armArenaMove(ctrl, host)
    return true
  }
  if (lower === 'q' || key === '3') {
    return armArenaCardSlot(ctrl, 0, host)
  }
  if (lower === 'w' || key === '4') {
    return armArenaCardSlot(ctrl, 1, host)
  }
  if (lower === 'e' || key === '5') {
    return armArenaCardSlot(ctrl, 2, host)
  }
  if (lower === 'r' || key === '6') {
    return armArenaCardSlot(ctrl, 3, host)
  }
  if (key === 'Tab') {
    cycleArenaHero(ctrl, host)
    return true
  }
  if (lower === 'x' || key === 'Backspace') {
    if (ctrl.selectedHeroId) {
      return cancelArenaHeroQueuedSkill(ctrl, ctrl.selectedHeroId, host)
    }
    return false
  }
  if (lower === 'z') {
    return triggerArenaUndo(ctrl, host)
  }
  if (key === ' ') {
    return triggerArenaEndTurn(ctrl, host)
  }

  return false
}

export function stepArenaController(
  ctrl: ArenaControllerState,
  dt: number,
  host?: ArenaControllerHost
): boolean {
  const safeDt = Math.max(0, dt)
  let changed = false
  if (ctrl.toastTimer > 0) {
    ctrl.toastTimer = Math.max(0, ctrl.toastTimer - safeDt)
    if (ctrl.toastTimer === 0 && ctrl.toastText.length > 0) {
      ctrl.toastText = ''
      changed = true
    }
  }
  if (ctrl.floatingCallouts.length > 0) {
    for (let i = ctrl.floatingCallouts.length - 1; i >= 0; i--) {
      const c = ctrl.floatingCallouts[i]
      if (!c) continue
      c.age += safeDt
      if (c.age >= c.duration) {
        ctrl.floatingCallouts.splice(i, 1)
      }
    }
    changed = true
  }
  const pb = ctrl.enemyPlayback
  if (pb) {
    pb.timer += safeDt
    if (pb.phase === 'beat') {
      if (!pb.beatEffectsSpawned && (pb.timer >= BEAT_IMPACT_TIME || pb.timer >= pb.beatDuration)) {
        const beat = pb.beats[pb.beatIndex]
        if (beat) {
          spawnCalloutsFromEvents(ctrl, beat.events)
          pushCombatLog(ctrl, formatEnemyBeatLog(beat, ctrl.arena))
          if (host) emitActionSound({ valid: true, events: [...beat.events], summary: '' }, ctrl.arena, host)
        }
        pb.beatEffectsSpawned = true
      }
      if (pb.timer >= pb.beatDuration) {
        pb.timer = 0
        pb.beatIndex += 1
        pb.beatEffectsSpawned = false
        if (pb.beatIndex >= pb.beats.length) {
          if (pb.hasEnemyMove && ctrl.arena.phase === 'player') {
            pb.phase = 'move'
          } else {
            ctrl.enemyPlayback = null
            if (ctrl.arena.phase === 'victory' || ctrl.arena.phase === 'defeat') {
              ctrl.outcomeDelayTimer = 0.7
              emitSound(host, { kind: ctrl.arena.phase }, ctrl.arena.phase)
            } else {
              setToast(ctrl, `Turn ${ctrl.arena.turn}`, 1.6)
              emitSound(host, { kind: 'turn', team: 'ally' }, 'tap')
            }
            if (host) maybeReportArenaBattleEnd(ctrl, host)
          }
        }
      }
    } else if (pb.phase === 'move') {
      if (pb.timer >= pb.moveDuration) {
        ctrl.enemyPlayback = null
        if (ctrl.arena.phase === 'victory' || ctrl.arena.phase === 'defeat') {
          ctrl.outcomeDelayTimer = 0.7
          emitSound(host, { kind: ctrl.arena.phase }, ctrl.arena.phase)
        } else {
          setToast(ctrl, `Turn ${ctrl.arena.turn}`, 1.6)
          emitSound(host, { kind: 'turn', team: 'ally' }, 'tap')
        }
        if (host) maybeReportArenaBattleEnd(ctrl, host)
      }
    }
    changed = true
  } else if (ctrl.outcomeDelayTimer > 0) {
    ctrl.outcomeDelayTimer = Math.max(0, ctrl.outcomeDelayTimer - safeDt)
    changed = true
  }
  return changed
}
