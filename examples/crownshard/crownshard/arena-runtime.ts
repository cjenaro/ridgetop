import {
  ARENA_MAX_AP,
  ARENA_USABLE_CARDS,
  CARDINAL_DIRS
} from './arena-content.ts'
import type {
  ArenaLegalAction,
  ArenaAction,
  ArenaActionPreview,
  ArenaActionResult,
  ArenaShardDelta,
  ArenaState,
  ArenaUnitDelta,
  ArenaUsableCardId
} from './arena-content.ts'
import { applyArenaActionCore } from './arena-actions.ts'
import { getProjectedTelegraphs } from './arena-beam.ts'
import {
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaSkillTargetTiles,
  getPhaseSwapEndpoints
} from './arena-movement.ts'
import {
  captureSnapshot,
  clampPresetIndex,
  cloneArenaState,
  cloneCell,
  cloneShard,
  cloneUnit,
  createArenaState,
  getArenaHeroSkills,
  getCell,
  hasAliveAllyRelic,
  isBeamBlockingTerrain,
  isInBounds,
  restoreSnapshot
} from './arena-state.ts'
import { facingVector } from './types.ts'
import type { FacingDir, GridCell } from './types.ts'

export function executeArenaAction(state: ArenaState, action: ArenaAction): ArenaActionResult {
  if (state.phase !== 'player') {
    return { valid: false, events: [], summary: 'Battle already finished' }
  }

  const preSnapshot = captureSnapshot(state)
  const result = applyArenaActionCore(state, action)
  if (!result.valid) {
    return result
  }

  if (action.kind === 'end_turn') {
    state.undoStack = []
    state.turnStartSnapshot = captureSnapshot(state)
  } else {
    state.undoStack.push(preSnapshot)
  }

  return result
}

export function playArenaCard(
  state: ArenaState,
  cardId: ArenaUsableCardId,
  targetCol: number,
  targetRow: number,
  dir?: FacingDir
): ArenaActionResult {
  return executeArenaAction(state, {
    kind: 'card',
    cardId,
    col: targetCol,
    row: targetRow,
    dir
  })
}

function computeUnitDeltas(before: ArenaState, after: ArenaState): ArenaUnitDelta[] {
  const deltas: ArenaUnitDelta[] = []
  for (const bu of before.units) {
    const au = after.units.find((u) => u.id === bu.id)
    if (!au) continue
    if (
      bu.hp !== au.hp ||
      bu.alive !== au.alive ||
      bu.col !== au.col ||
      bu.row !== au.row
    ) {
      deltas.push({
        unitId: bu.id,
        name: bu.name,
        team: bu.team,
        hpBefore: bu.hp,
        hpAfter: au.hp,
        aliveBefore: bu.alive,
        aliveAfter: au.alive,
        fromCol: bu.col,
        fromRow: bu.row,
        toCol: au.col,
        toRow: au.row
      })
    }
  }
  return deltas
}

function computeShardDeltas(before: ArenaState, after: ArenaState): ArenaShardDelta[] {
  const deltas: ArenaShardDelta[] = []
  for (const bs of before.shards) {
    const as = after.shards.find((s) => s.id === bs.id)
    if (!as) {
      deltas.push({
        shardId: bs.id,
        kind: bs.kind,
        status: 'removed',
        fromCol: bs.col,
        fromRow: bs.row,
        facingBefore: bs.facing
      })
    } else if (bs.col !== as.col || bs.row !== as.row || bs.facing !== as.facing) {
      deltas.push({
        shardId: bs.id,
        kind: bs.kind,
        status: 'changed',
        fromCol: bs.col,
        fromRow: bs.row,
        toCol: as.col,
        toRow: as.row,
        facingBefore: bs.facing,
        facingAfter: as.facing
      })
    }
  }
  for (const as of after.shards) {
    const bs = before.shards.find((s) => s.id === as.id)
    if (!bs) {
      deltas.push({
        shardId: as.id,
        kind: as.kind,
        status: 'added',
        toCol: as.col,
        toRow: as.row,
        facingAfter: as.facing
      })
    }
  }
  return deltas
}

export function previewArenaAction(state: ArenaState, action: ArenaAction): ArenaActionPreview {
  const beforeState = cloneArenaState(state)
  beforeState.undoStack = []
  const afterState = cloneArenaState(state)
  afterState.undoStack = []

  const result = applyArenaActionCore(afterState, action)

  return {
    valid: result.valid,
    beforeState,
    afterState,
    events: result.events,
    summary: result.summary,
    unitDeltas: computeUnitDeltas(beforeState, afterState),
    shardDeltas: computeShardDeltas(beforeState, afterState),
    projectedTelegraphs: getProjectedTelegraphs(afterState)
  }
}

export function undoArenaStep(state: ArenaState): boolean {
  const snap = state.undoStack.pop()
  if (!snap) return false
  restoreSnapshot(state, snap)
  return true
}

export function resetArenaTurn(state: ArenaState): boolean {
  if (state.undoStack.length === 0) return false
  restoreSnapshot(state, state.turnStartSnapshot)
  state.undoStack = []
  return true
}

function replaceArenaCells(state: ArenaState, sourceCells: readonly (readonly GridCell[])[]): void {
  state.cells.splice(
    0,
    state.cells.length,
    ...sourceCells.map((row) => row.map(cloneCell))
  )
}

function restartArenaFromBase(state: ArenaState): ArenaState {
  const base = state.restartBase
  replaceArenaCells(state, base.cells)
  state.units = base.units.map(cloneUnit)
  state.shards = base.shards.map(cloneShard)
  state.turn = 1
  state.phase = 'player'
  const openingBonus = hasAliveAllyRelic(state, 'tactician_sigil') ? 1 : 0
  state.maxAp = ARENA_MAX_AP + openingBonus
  state.ap = state.maxAp
  state.usedCardsThisTurn = []
  state.prismTwistsUsed = 0
  state.selectedHeroId = base.selectedHeroId
  state.nextShardSeq = base.nextShardSeq
  state.pocketPrismFreeUsed = false
  state.windCharmFirstGaleUsed = false
  state.swiftBeaconUsedThisTurn = false
  state.undoStack = []
  state.turnStartSnapshot = captureSnapshot(state)
  return state
}

export function restartArena(state: ArenaState, presetIndex?: number): ArenaState {
  if (presetIndex === undefined) {
    return restartArenaFromBase(state)
  }
  const fresh = createArenaState(presetIndex)
  if (clampPresetIndex(presetIndex) === state.presetIndex && state.stageId === null) {
    replaceArenaCells(state, fresh.cells)
    state.turn = fresh.turn
    state.phase = fresh.phase
    state.ap = fresh.ap
    state.maxAp = fresh.maxAp
    state.usedCardsThisTurn = fresh.usedCardsThisTurn
    state.prismTwistsUsed = fresh.prismTwistsUsed
    state.selectedHeroId = fresh.selectedHeroId
    state.nextShardSeq = fresh.nextShardSeq
    state.units = fresh.units
    state.shards = fresh.shards
    state.undoStack = []
    state.turnStartSnapshot = fresh.turnStartSnapshot
    state.allowedSkillIndices = fresh.allowedSkillIndices
    state.usableCardIds = fresh.usableCardIds
    state.perksByHero = fresh.perksByHero
    state.relicsByHero = fresh.relicsByHero
    state.stageId = fresh.stageId
    state.pocketPrismFreeUsed = fresh.pocketPrismFreeUsed
    state.windCharmFirstGaleUsed = fresh.windCharmFirstGaleUsed
    state.swiftBeaconUsedThisTurn = fresh.swiftBeaconUsedThisTurn
    return state
  }
  return fresh
}

export function listLegalArenaActions(state: ArenaState): ArenaLegalAction[] {
  if (state.phase !== 'player') return []
  const actions: ArenaLegalAction[] = []

  // 1. Hero moves & skills
  for (const unit of state.units) {
    if (unit.team !== 'ally' || !unit.alive) continue

    if (!unit.moved) {
      const moveTiles = getArenaMoveTiles(state, unit.id)
      for (const tile of moveTiles) {
        actions.push({
          id: `move:${unit.id}:${tile.col},${tile.row}`,
          label: `${unit.name} Move → (${tile.col},${tile.row})`,
          action: { kind: 'move', unitId: unit.id, col: tile.col, row: tile.row }
        })
      }
    }

    if (!unit.acted) {
      const skills = getArenaHeroSkills(unit)
      if (!skills) continue
      for (const skillIdx of state.allowedSkillIndices) {
        const skill = skills[skillIdx]
        if (skill.id === 'kinetic_shot') {
          // Deduplicate to 1 canonical target per cardinal direction
          for (const dir of CARDINAL_DIRS) {
            const [dc, dr] = facingVector(dir)
            const nc = unit.col + dc
            const nr = unit.row + dr
            if (!isInBounds(state, nc, nr)) continue
            const cell = getCell(state, nc, nr)
            if (!cell || isBeamBlockingTerrain(cell.terrain)) continue
            actions.push({
              id: `skill:${unit.id}:${skillIdx}:${dir}`,
              label: `${unit.name} ${skill.name} (${dir.toUpperCase()})`,
              action: { kind: 'skill', unitId: unit.id, skillIndex: skillIdx, col: nc, row: nr }
            })
          }
        } else if (skill.id === 'shield_ram' || skill.id === 'strike') {
          const targets = getArenaSkillTargetTiles(state, unit.id, skillIdx)
          for (const t of targets) {
            const occUnit = state.units.find((u) => u.alive && u.col === t.col && u.row === t.row)
            const occShard = state.shards.find((s) => s.col === t.col && s.row === t.row)
            if (!occUnit && !occShard) continue
            actions.push({
              id: `skill:${unit.id}:${skillIdx}:${t.col},${t.row}`,
              label: `${unit.name} ${skill.name} @ (${t.col},${t.row})`,
              action: { kind: 'skill', unitId: unit.id, skillIndex: skillIdx, col: t.col, row: t.row }
            })
          }
        } else if (skill.id === 'beacon_swap') {
          const targets = getArenaSkillTargetTiles(state, unit.id, skillIdx)
          for (const t of targets) {
            const occUnit = state.units.find((u) => u.alive && u.team === 'ally' && u.id !== unit.id && u.col === t.col && u.row === t.row)
            const occShard = state.shards.find((s) => s.col === t.col && s.row === t.row)
            if (!occUnit && !occShard) continue
            actions.push({
              id: `skill:${unit.id}:${skillIdx}:${t.col},${t.row}`,
              label: `${unit.name} ${skill.name} @ (${t.col},${t.row})`,
              action: { kind: 'skill', unitId: unit.id, skillIndex: skillIdx, col: t.col, row: t.row }
            })
          }
        } else {
          const targets = getArenaSkillTargetTiles(state, unit.id, skillIdx)
          for (const t of targets) {
            actions.push({
              id: `skill:${unit.id}:${skillIdx}:${t.col},${t.row}`,
              label: `${unit.name} ${skill.name} @ (${t.col},${t.row})`,
              action: { kind: 'skill', unitId: unit.id, skillIndex: skillIdx, col: t.col, row: t.row }
            })
          }
        }
      }
    }
  }

  // 2. Tactic cards
  for (const card of ARENA_USABLE_CARDS) {
    const targets = getArenaCardTargetTiles(state, card.id)
    if (targets.length === 0) continue
    if (card.id === 'phase_swap') {
      const endpoints = getPhaseSwapEndpoints(state)
      for (let i = 0; i < endpoints.length; i += 1) {
        const first = endpoints[i]
        if (!first) continue
        for (let j = i + 1; j < endpoints.length; j += 1) {
          const second = endpoints[j]
          if (!second) continue
          if (first.kind === 'shard' && second.kind === 'shard') continue
          actions.push({
            id: `card:${card.id}:${first.col},${first.row}>${second.col},${second.row}`,
            label: `${card.name} (${first.col},${first.row}) <-> (${second.col},${second.row})`,
            action: {
              kind: 'card',
              cardId: card.id,
              col: first.col,
              row: first.row,
              pairCol: second.col,
              pairRow: second.row
            }
          })
        }
      }
      continue
    }
    if (card.id === 'gale_shift' || card.id === 'aftershock') {
      for (const t of targets) {
        for (const dir of CARDINAL_DIRS) {
          actions.push({
            id: `card:${card.id}:${t.col},${t.row}:${dir}`,
            label: `${card.name} (${t.col},${t.row}) ${dir.toUpperCase()}`,
            action: { kind: 'card', cardId: card.id, col: t.col, row: t.row, dir }
          })
        }
      }
      continue
    }
    for (const t of targets) {
      actions.push({
        id: `card:${card.id}:${t.col},${t.row}`,
        label: `${card.name} @ (${t.col},${t.row})`,
        action: { kind: 'card', cardId: card.id, col: t.col, row: t.row }
      })
    }
  }

  // 3. End Turn
  actions.push({
    id: 'end_turn',
    label: 'End Turn',
    action: { kind: 'end_turn' }
  })

  return actions
}
