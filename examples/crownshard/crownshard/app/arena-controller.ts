import {
  ARENA_CARDS,
  ARENA_CARD_BY_ID,
  createArenaState,
  executeArenaAction,
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaSkillTargetTiles,
  getArenaUnit,
  getArenaUnitAt,
  previewArenaAction,
  resetArenaTurn,
  restartArena,
  undoArenaStep
} from '../arena-sim.ts'
import { ARENA_CAMPAIGN_STAGES, ARENA_CAMPAIGN_STAGE_BY_ID } from '../arena-campaign.ts'
import type {
  ArenaAction,
  ArenaActionPreview,
  ArenaActionResult,
  ArenaCardId,
  ArenaPhase,
  ArenaState,
  ArenaUnit
} from '../arena-sim.ts'
import { facingVector, vectorToFacing } from '../types.ts'
import type { FacingDir, GridCoord } from '../types.ts'

export type ArenaArmedMode =
  | { readonly kind: 'move' }
  | { readonly kind: 'skill'; readonly skillIndex: 0 | 1 }
  | { readonly kind: 'card'; readonly cardId: ArenaCardId; readonly shiftTarget?: GridCoord }

export type ArenaBattleSource = 'preset' | 'campaign' | 'blueprint'

export interface ArenaControllerState {
  arena: ArenaState
  source: ArenaBattleSource
  selectedHeroId: string | null
  armed: ArenaArmedMode
  hoveredCell: GridCoord | null
  lockedCell: GridCoord | null
  lockedPreview: ArenaActionPreview | null
  toastText: string
  toastTimer: number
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
  readonly getCampaignProgress?: () => { readonly clearedStageIds: readonly string[] } | null
  readonly onSound?: (kind: 'tap' | 'move' | 'hit' | 'shard' | 'victory' | 'defeat') => void
}

const CARDINAL_DIRS: readonly FacingDir[] = ['n', 'e', 's', 'w']
const DEFAULT_TOAST_SECONDS = 2.4

function setToast(ctrl: ArenaControllerState, text: string, duration = DEFAULT_TOAST_SECONDS): void {
  ctrl.toastText = text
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
    const card = ARENA_CARDS.find((entry) => entry.id === cardId)
    if (!card) return null
    const minIndex = currentStage ? currentStage.stageIndex : -1
    const stage = ARENA_CAMPAIGN_STAGES.find(
      (entry) => entry.stageIndex > minIndex && entry.allowedCards.includes(card.id)
    ) ?? ARENA_CAMPAIGN_STAGES.find((entry) => entry.allowedCards.includes(card.id))
    return stage ? `Unlocks at ${stage.title}` : null
  }
  return null
}

export function showArenaLockedControlToast(
  ctrl: ArenaControllerState,
  controlId: string,
  host: ArenaControllerHost
): boolean {
  const message = getArenaLockedControlMessage(ctrl.arena, controlId)
  if (!message) return false
  setToast(ctrl, message, 2.0)
  host.onSound?.('tap')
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
    if (isCellInBounds(arena, nc, nr)) {
      tiles.push({ col: nc, row: nr })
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

  if (armed.cardId === 'gale_shift') {
    if (!armed.shiftTarget) return null
    const dc = col - armed.shiftTarget.col
    const dr = row - armed.shiftTarget.row
    if (Math.abs(dc) + Math.abs(dr) !== 1) return null
    const dir = vectorToFacing(dc, dr, 'e')
    return {
      kind: 'card',
      cardId: 'gale_shift',
      col: armed.shiftTarget.col,
      row: armed.shiftTarget.row,
      dir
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
  if (!host.onSound) return
  if (arena.phase === 'victory') {
    host.onSound('victory')
    return
  }
  if (arena.phase === 'defeat') {
    host.onSound('defeat')
    return
  }
  for (const ev of result.events) {
    if (ev.kind === 'pulse_detonate' || ev.kind === 'prism_rotate' || ev.kind === 'shard_deploy') {
      host.onSound('shard')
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
      host.onSound('hit')
      return
    }
  }
  for (const ev of result.events) {
    if (ev.kind === 'move' || ev.kind === 'swap' || ev.kind === 'slide') {
      host.onSound('move')
      return
    }
  }
  host.onSound('tap')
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
  setToast(ctrl, result.summary)
  emitActionSound(result, ctrl.arena, host)

  if (ctrl.arena.phase !== 'player') {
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
  ctrl.toastText = ''
  ctrl.toastTimer = 0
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
    toastText: '',
    toastTimer: 0,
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
  clearTouchLock(ctrl)
  host.onSound?.('tap')
  host.onChanged()
}

export function armArenaMove(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  if (ctrl.arena.phase !== 'player') return
  const hero = ensureValidSelectedHero(ctrl)
  if (hero && hero.moved) {
    setToast(ctrl, `${hero.name} already moved this turn`, 1.8)
  }
  ctrl.armed = { kind: 'move' }
  clearTouchLock(ctrl)
  host.onSound?.('tap')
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
  if (hero.acted) {
    setToast(ctrl, `${hero.name} already acted this turn`, 1.8)
    clearTouchLock(ctrl)
    host.onSound?.('tap')
    host.onChanged()
    return
  }
  ctrl.armed = { kind: 'skill', skillIndex }
  clearTouchLock(ctrl)
  host.onSound?.('tap')
  host.onChanged()
}

export function armArenaCard(
  ctrl: ArenaControllerState,
  cardId: ArenaCardId,
  host: ArenaControllerHost
): void {
  if (ctrl.arena.phase !== 'player') return
  if (showArenaLockedControlToast(ctrl, `arena-card-${cardId}`, host)) return
  const spec = ARENA_CARD_BY_ID[cardId]

  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === cardId && !ctrl.armed.shiftTarget) {
    ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
    clearTouchLock(ctrl)
    host.onSound?.('tap')
    host.onChanged()
    return
  }

  if (ctrl.arena.ap < spec.cost) {
    setToast(ctrl, `Need ${spec.cost} AP for ${spec.name}`, 1.8)
    host.onSound?.('tap')
    host.onChanged()
    return
  }

  if (cardId !== 'prism_twist' && ctrl.arena.usedCardsThisTurn.includes(cardId)) {
    setToast(ctrl, `${spec.name} already used this turn`, 1.8)
    host.onSound?.('tap')
    host.onChanged()
    return
  }

  const legal = getArenaCardTargetTiles(ctrl.arena, cardId)
  if (legal.length === 0) {
    setToast(ctrl, `No valid targets for ${spec.name}`, 1.8)
    host.onSound?.('tap')
    host.onChanged()
    return
  }

  ctrl.armed = { kind: 'card', cardId }
  clearTouchLock(ctrl)
  host.onSound?.('tap')
  host.onChanged()
}

export function cancelArenaSelection(ctrl: ArenaControllerState, host: ArenaControllerHost): void {
  if (ctrl.lockedCell !== null || ctrl.lockedPreview !== null) {
    clearTouchLock(ctrl)
    host.onSound?.('tap')
    host.onChanged()
    return
  }
  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === 'gale_shift' && ctrl.armed.shiftTarget) {
    ctrl.armed = { kind: 'card', cardId: 'gale_shift' }
    host.onSound?.('tap')
    host.onChanged()
    return
  }
  if (ctrl.armed.kind !== 'move') {
    ctrl.armed = { kind: 'move' }
    host.onSound?.('tap')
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
  if (ctrl.armed.cardId === 'gale_shift' && ctrl.armed.shiftTarget) {
    return {
      moveTiles: [],
      targetTiles: getGaleShiftDirectionTiles(ctrl.arena, ctrl.armed.shiftTarget)
    }
  }
  return {
    moveTiles: [],
    targetTiles: getArenaCardTargetTiles(ctrl.arena, ctrl.armed.cardId)
  }
}

export function resolveArenaHoverPreview(ctrl: ArenaControllerState): ArenaActionPreview | null {
  if (ctrl.arena.phase !== 'player') return null
  if (ctrl.lockedPreview && ctrl.lockedPreview.valid) {
    return ctrl.lockedPreview
  }
  if (!ctrl.hoveredCell) return null
  const action = buildActionForCell(ctrl, ctrl.hoveredCell.col, ctrl.hoveredCell.row)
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
  if (ctrl.arena.phase !== 'player') return false
  if (!isCellInBounds(ctrl.arena, col, row)) return false

  // Two-step flow for Gale Shift:
  // Step 1: pick any unit or shard on the board
  // Step 2: pick one of the 4 adjacent cardinal tiles to slide 2 tiles in that direction
  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === 'gale_shift') {
    const validSubjects = getArenaCardTargetTiles(ctrl.arena, 'gale_shift')
    const isSubjectTile = validSubjects.some((t) => t.col === col && t.row === row)

    if (!ctrl.armed.shiftTarget) {
      if (isSubjectTile) {
        ctrl.armed = { kind: 'card', cardId: 'gale_shift', shiftTarget: { col, row } }
        clearTouchLock(ctrl)
        ctrl.toastText = ''
        ctrl.toastTimer = 0
        host.onSound?.('tap')
        host.onChanged()
        return true
      }
      ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
      clearTouchLock(ctrl)
      host.onSound?.('tap')
      host.onChanged()
      return true
    }

    // Step 2: tapping the selected subject deselects it back to step 1
    if (ctrl.armed.shiftTarget.col === col && ctrl.armed.shiftTarget.row === row) {
      ctrl.armed = { kind: 'card', cardId: 'gale_shift' }
      clearTouchLock(ctrl)
      host.onSound?.('tap')
      host.onChanged()
      return true
    }

    const dirAction = buildActionForCell(ctrl, col, row)
    if (!dirAction) {
      if (isSubjectTile) {
        ctrl.armed = { kind: 'card', cardId: 'gale_shift', shiftTarget: { col, row } }
        clearTouchLock(ctrl)
        host.onSound?.('tap')
        host.onChanged()
        return true
      }
      ctrl.armed = { kind: 'card', cardId: 'gale_shift' }
      clearTouchLock(ctrl)
      host.onSound?.('tap')
      host.onChanged()
      return true
    }
    // Valid direction tile falls through to preview/commit flow below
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
      host.onSound?.('tap')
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

  // Tapping elsewhere clears any pending touch preview lock
  if (ctrl.lockedCell !== null || ctrl.lockedPreview !== null) {
    clearTouchLock(ctrl)
    host.onSound?.('tap')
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
  const ok = undoArenaStep(ctrl.arena)
  if (!ok) return false
  ctrl.selectedHeroId = ctrl.arena.selectedHeroId
  ensureValidSelectedHero(ctrl)
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  clearTouchLock(ctrl)
  setToast(ctrl, 'Undid last action', 1.6)
  host.onSound?.('tap')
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
  clearTouchLock(ctrl)
  setToast(ctrl, 'Reset turn', 1.6)
  host.onSound?.('tap')
  host.onChanged()
  return true
}

function readArenaPhase(arena: ArenaState): ArenaPhase {
  return arena.phase
}

export function triggerArenaEndTurn(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost
): boolean {
  if (ctrl.arena.phase !== 'player') return false
  const result = executeArenaAction(ctrl.arena, { kind: 'end_turn' })
  if (!result.valid) return false
  ctrl.selectedHeroId = ctrl.arena.selectedHeroId
  ensureValidSelectedHero(ctrl)
  ctrl.armed = pickDefaultArmedForHero(ctrl.arena, ctrl.selectedHeroId)
  clearTouchLock(ctrl)
  const phaseAfter = readArenaPhase(ctrl.arena)
  const msg = phaseAfter === 'victory'
    ? 'Victory!'
    : phaseAfter === 'defeat'
      ? 'Defeat!'
      : `Turn ${ctrl.arena.turn}`
  setToast(ctrl, msg, 2.0)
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
  host.onSound?.('tap')
  host.onChanged()
}

export function switchArenaPreset(
  ctrl: ArenaControllerState,
  presetIndex: number,
  host: ArenaControllerHost
): void {
  resetArenaControllerState(ctrl, presetIndex)
  setToast(ctrl, ctrl.arena.title, 2.0)
  host.onSound?.('tap')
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

export function handleArenaKeyDown(
  ctrl: ArenaControllerState,
  key: string,
  host: ArenaControllerHost
): boolean {
  const lower = key.toLowerCase()

  if (key === 'Escape') {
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

  if (lower === 'r') {
    restartArenaBattle(ctrl, host)
    setToast(ctrl, `Restarted ${ctrl.arena.title}`, 1.8)
    host.onChanged()
    return true
  }

  if (ctrl.arena.phase !== 'player') return false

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
    armArenaCard(ctrl, 'deploy_prism', host)
    return true
  }
  if (lower === 'w' || key === '4') {
    armArenaCard(ctrl, 'deploy_pulse', host)
    return true
  }
  if (lower === 'e' || key === '5') {
    armArenaCard(ctrl, 'gale_shift', host)
    return true
  }
  if (lower === 't' || key === '6') {
    armArenaCard(ctrl, 'prism_twist', host)
    return true
  }
  if (key === 'Tab') {
    cycleArenaHero(ctrl, host)
    return true
  }
  if (lower === 'z') {
    return triggerArenaUndo(ctrl, host)
  }
  if (key === ' ') {
    return triggerArenaEndTurn(ctrl, host)
  }

  return false
}

export function stepArenaController(ctrl: ArenaControllerState, dt: number): boolean {
  if (ctrl.toastTimer <= 0) return false
  ctrl.toastTimer = Math.max(0, ctrl.toastTimer - Math.max(0, dt))
  if (ctrl.toastTimer === 0 && ctrl.toastText.length > 0) {
    ctrl.toastText = ''
    return true
  }
  return false
}
