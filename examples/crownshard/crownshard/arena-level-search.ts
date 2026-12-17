import {
  ARENA_USABLE_CARD_BY_ID,
  executeArenaAction,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  traceBeamPath
} from './arena-sim.ts'
import type {
  ArenaAction,
  ArenaLegalAction,
  ArenaSimEvent,
  ArenaState,
  ArenaUnit
} from './arena-sim.ts'
import { cellHeightLevel, facingVector } from './types.ts'
import type { FacingDir } from './types.ts'
import { cloneShardForSnapshot, cloneUnitForSnapshot } from './arena-level-blueprint.ts'

// ============================================================================
// Blueprint action helpers
// ============================================================================

export function isSkillAllowed(state: ArenaState, skillIndex: 0 | 1): boolean {
  return state.allowedSkillIndices.includes(skillIndex)
}

export function gameActionId(action: ArenaAction): string {
  if (action.kind === 'move') return `move:${action.unitId}:${action.col},${action.row}`
  if (action.kind === 'skill') return `skill:${action.unitId}:${action.skillIndex}:${action.col},${action.row}`
  if (action.kind === 'card') {
    const pair =
      action.pairCol !== undefined && action.pairRow !== undefined
        ? `>${action.pairCol},${action.pairRow}`
        : ''
    return `card:${action.cardId}:${action.col},${action.row}${pair}:${action.dir ?? '-'}`
  }
  return 'end_turn'
}

export function actionLabel(state: ArenaState, action: ArenaAction): string {
  if (action.kind === 'move') {
    const unit = getArenaUnit(state, action.unitId)
    return `${unit ? unit.name : action.unitId} Move → (${action.col},${action.row})`
  }
  if (action.kind === 'skill') {
    const unit = getArenaUnit(state, action.unitId)
    const skillName =
      action.unitId === 'hero_aldric'
        ? action.skillIndex === 0
          ? 'Shield Ram'
          : 'Strike'
        : action.unitId === 'hero_vesper'
          ? action.skillIndex === 0
            ? 'Meteor'
            : 'Gravity Well'
          : action.skillIndex === 0
            ? 'Kinetic Shot'
            : 'Beacon Swap'
    return `${unit ? unit.name : action.unitId} ${skillName} @ (${action.col},${action.row})`
  }
  if (action.kind === 'card') {
    const spec = ARENA_USABLE_CARD_BY_ID[action.cardId]
    const name = spec ? spec.name : action.cardId
    const pair =
      action.pairCol !== undefined && action.pairRow !== undefined
        ? ` <-> (${action.pairCol},${action.pairRow})`
        : ''
    return `${name} @ (${action.col},${action.row})${pair}${action.dir ? ` ${action.dir.toUpperCase()}` : ''}`
  }
  return 'End Turn'
}

export function serializeStateCore(state: ArenaState): string {
  const units = state.units
    .map(
      (u) =>
        `${u.id}:${u.col},${u.row}:${u.facing}:${u.hp}:${u.alive ? 1 : 0}:${u.moved ? 1 : 0}:${u.acted ? 1 : 0}:${u.queuedSkill ? `${u.queuedSkill.skillId}@${u.queuedSkill.targetCol},${u.queuedSkill.targetRow},${u.queuedSkill.dir}` : '-'}:${u.telegraph ? `${u.telegraph.targetCol},${u.telegraph.targetRow},${u.telegraph.dir},${u.telegraph.kind},${u.telegraph.beat}` : '-'}`
    )
    .join(';')
  const shards = state.shards.map((s) => `${s.id}:${s.kind}:${s.col},${s.row}:${s.facing}`).join(';')
  return `${state.turn}|${state.phase}|${state.ap}|${state.usedCardsThisTurn.join(',')}|${state.prismTwistsUsed}|${state.nextShardSeq}|${units}|${shards}`
}

export function aliveAlliesCount(state: ArenaState): number {
  return state.units.filter((u) => u.team === 'ally' && u.alive).length
}

export function isCleanVictory(state: ArenaState, requiredHeroes: number): boolean {
  return state.phase === 'victory' && aliveAlliesCount(state) === requiredHeroes
}

export function outcomeText(state: ArenaState, initialHeroes: number): string {
  const heroes = aliveAlliesCount(state)
  const enemies = state.units.filter((u) => u.team === 'enemy' && u.alive).length
  if (state.phase === 'victory') return `victory (${heroes}/${initialHeroes} heroes, turn ${state.turn})`
  if (state.phase === 'defeat') return `defeat (${heroes}/${initialHeroes} heroes, ${enemies} enemies left)`
  return `unresolved after turn ${state.turn} (${heroes}/${initialHeroes} heroes, ${enemies} enemies left)`
}

export interface FastApplyResult {
  readonly afterState: ArenaState
  readonly events: readonly ArenaSimEvent[]
}

function cloneStateLight(state: ArenaState): ArenaState {
  return {
    ...state,
    usedCardsThisTurn: [...state.usedCardsThisTurn],
    units: state.units.map(cloneUnitForSnapshot),
    shards: state.shards.map(cloneShardForSnapshot),
    undoStack: []
  }
}

export function applyActionFast(state: ArenaState, action: ArenaAction): FastApplyResult | null {
  const after = cloneStateLight(state)
  const result = executeArenaAction(after, action)
  if (!result.valid) return null
  after.undoStack = []
  return { afterState: after, events: result.events }
}

export interface DeltaSummary {
  readonly enemyKos: number
  readonly allyKos: number
  readonly enemyDmg: number
  readonly allyDmg: number
}

export function summarizeDeltas(before: ArenaState, after: ArenaState): DeltaSummary {
  let enemyKos = 0
  let allyKos = 0
  let enemyDmg = 0
  let allyDmg = 0
  for (const bu of before.units) {
    const au = after.units.find((u) => u.id === bu.id)
    if (!au) continue
    const lost = Math.max(0, bu.hp - au.hp)
    if (bu.team === 'enemy') {
      if (bu.alive && !au.alive) enemyKos += 1
      enemyDmg += lost
    } else {
      if (bu.alive && !au.alive) allyKos += 1
      allyDmg += lost
    }
  }
  return { enemyKos, allyKos, enemyDmg, allyDmg }
}

function minManhattanToEnemy(state: ArenaState, col: number, row: number): number {
  let best = 99
  for (const unit of state.units) {
    if (unit.team !== 'enemy' || !unit.alive) continue
    const d = Math.abs(unit.col - col) + Math.abs(unit.row - row)
    if (d < best) best = d
  }
  return best
}

function minManhattanToShard(state: ArenaState, col: number, row: number): number {
  let best = 99
  for (const shard of state.shards) {
    const d = Math.abs(shard.col - col) + Math.abs(shard.row - row)
    if (d < best) best = d
  }
  return best
}

export const CARDINAL_DIRS: readonly FacingDir[] = ['n', 'e', 's', 'w']

function tileHasAdjacentInterest(state: ArenaState, col: number, row: number): number {
  let interest = 0
  for (const dir of CARDINAL_DIRS) {
    const [dc, dr] = facingVector(dir)
    const nc = col + dc
    const nr = row + dr
    const unit = getArenaUnitAt(state, nc, nr)
    if (unit && unit.team === 'enemy') interest += 3
    const shard = state.shards.find((s) => s.col === nc && s.row === nr)
    if (shard) interest += 2
  }
  const here = getArenaUnitAt(state, col, row)
  if (here && here.team === 'enemy') interest += 6
  const shardHere = state.shards.find((s) => s.col === col && s.row === row)
  if (shardHere) interest += 5
  return interest
}

interface ArenaCandidateRank {
  readonly item: ArenaLegalAction
  readonly priority: number
}

function alignsWithEnemyLine(state: ArenaState, col: number, row: number): boolean {
  for (const unit of state.units) {
    if (unit.team !== 'enemy' || !unit.alive || !unit.telegraph) continue
    if (unit.telegraph.kind !== 'line') continue
    if (unit.col === col || unit.row === row) return true
  }
  return false
}

function skillIdFor(unit: ArenaUnit, skillIndex: 0 | 1): string {
  if (unit.heroKey === 'aldric') return skillIndex === 0 ? 'shield_ram' : 'strike'
  if (unit.heroKey === 'vesper') return skillIndex === 0 ? 'meteor' : 'gravity_well'
  return skillIndex === 0 ? 'kinetic_shot' : 'beacon_swap'
}

function galePushPriority(state: ArenaState, targetCol: number, targetRow: number, dir: FacingDir): number {
  const [dc, dr] = facingVector(dir)
  let bonus = 0
  for (let step = 1; step <= 2; step++) {
    const nc = targetCol + dc * step
    const nr = targetRow + dr * step
    const cell = state.cells[nr]?.[nc]
    if (!cell) {
      bonus += 12
      break
    }
    if (!cell.walkable) {
      if (cell.terrain === 'void' || cell.terrain === 'water' || cell.terrain === 'lava') bonus += 12
      else bonus += 6
      break
    }
    const startCell = state.cells[targetRow]?.[targetCol]
    if (startCell && cellHeightLevel(cell) > cellHeightLevel(startCell)) {
      bonus += 5
      break
    }
  }
  return bonus
}

function gravityInterest(state: ArenaState, col: number, row: number): number {
  let interest = 0
  let adjacentEnemy = false
  for (const dir of CARDINAL_DIRS) {
    const [dc, dr] = facingVector(dir)
    const nc = col + dc
    const nr = row + dr
    const unit = getArenaUnitAt(state, nc, nr)
    if (unit && unit.team === 'enemy') {
      interest += 4
      adjacentEnemy = true
    }
    if (state.shards.some((s) => s.col === nc && s.row === nr)) interest += 3
  }
  if (adjacentEnemy && state.shards.some((s) => s.col === col && s.row === row)) interest += 2
  return interest
}

function isAdjacentToAlly(state: ArenaState, col: number, row: number): boolean {
  for (const dir of CARDINAL_DIRS) {
    const [dc, dr] = facingVector(dir)
    const nc = col + dc
    const nr = row + dr
    const unit = getArenaUnitAt(state, nc, nr)
    if (unit && unit.team === 'ally' && unit.alive) return true
  }
  return false
}

export function prioritizeLegalActions(
  state: ArenaState,
  legal: readonly ArenaLegalAction[],
  maxTotal = 16
): ArenaLegalAction[] {
  const groupCandidates = new Map<string, ArenaCandidateRank[]>()

  const add = (group: string, item: ArenaLegalAction, priority: number): void => {
    const list = groupCandidates.get(group) ?? []
    list.push({ item, priority })
    groupCandidates.set(group, list)
  }

  const threatenedUnitIds = new Set<string>()
  const dangerTiles = new Set<string>()
  for (const proj of getProjectedTelegraphs(state)) {
    if (proj.trace.hitUnitId) threatenedUnitIds.add(proj.trace.hitUnitId)
    for (const c of proj.trace.cells) dangerTiles.add(`${c.col},${c.row}`)
  }

  for (const item of legal) {
    const action = item.action
    if (action.kind === 'end_turn') {
      add('end_turn', item, 1)
      continue
    }
    if (action.kind === 'move') {
      const unit = getArenaUnit(state, action.unitId)
      if (!unit) continue
      const distBefore = minManhattanToEnemy(state, unit.col, unit.row)
      const distAfter = minManhattanToEnemy(state, action.col, action.row)
      const shardBefore = minManhattanToShard(state, unit.col, unit.row)
      const shardAfter = minManhattanToShard(state, action.col, action.row)
      let priority = (distBefore - distAfter) * 3
      if (distAfter <= 1) priority += 8
      if (shardBefore > 1 && shardAfter <= 1) priority += 5
      if (action.col === unit.col || action.row === unit.row) priority += 1
      if (threatenedUnitIds.has(unit.id) && !dangerTiles.has(`${action.col},${action.row}`)) {
        priority += 14
      }
      add(`move:${unit.id}`, item, priority)
      continue
    }
    if (action.kind === 'skill') {
      const unit = getArenaUnit(state, action.unitId)
      if (!unit) continue
      const skillId = skillIdFor(unit, action.skillIndex)
      let priority = 5
      if (skillId === 'meteor') {
        const interest = tileHasAdjacentInterest(state, action.col, action.row)
        priority = 5 + interest
      } else if (skillId === 'gravity_well') {
        priority = 5 + gravityInterest(state, action.col, action.row)
      } else if (skillId === 'kinetic_shot') {
        const dir: FacingDir =
          action.col > unit.col ? 'e' : action.col < unit.col ? 'w' : action.row > unit.row ? 's' : 'n'
        const trace = traceBeamPath(state, unit.col, unit.row, dir, 4)
        priority = 6
        if (trace.bends.length > 0) priority += 6
        if (trace.hitUnitId) {
          const hit = getArenaUnit(state, trace.hitUnitId)
          if (hit && hit.team === 'enemy') priority += 7
        }
        if (trace.hitShardId) priority += 4
      } else if (skillId === 'beacon_swap') {
        const occUnit = getArenaUnitAt(state, action.col, action.row)
        const occShard = state.shards.some((s) => s.col === action.col && s.row === action.row)
        priority = occUnit && occUnit.team === 'ally' ? 8 : occShard ? 7 : 2
      } else {
        const occUnit = getArenaUnitAt(state, action.col, action.row)
        const occShard = state.shards.some((s) => s.col === action.col && s.row === action.row)
        priority = occUnit && occUnit.team === 'enemy' ? 12 : occShard ? 10 : occUnit ? 4 : 3
      }
      add(`skill:${unit.id}:${action.skillIndex}`, item, priority)
      continue
    }
    if (action.kind === 'card') {
      if (action.cardId === 'deploy_prism' || action.cardId === 'deploy_pulse') {
        const enemyDist = minManhattanToEnemy(state, action.col, action.row)
        const shardDist = minManhattanToShard(state, action.col, action.row)
        const adj = tileHasAdjacentInterest(state, action.col, action.row)
        let priority = 10 + adj + (enemyDist === 1 ? 4 : 0) + (shardDist <= 1 ? 3 : 0)
        if (action.cardId === 'deploy_prism' && alignsWithEnemyLine(state, action.col, action.row)) {
          priority += 5
          if (isAdjacentToAlly(state, action.col, action.row)) priority += 3
        }
        if (action.cardId === 'deploy_pulse') priority += 1
        add(`card:${action.cardId}`, item, priority)
        continue
      }
      if (action.cardId === 'prism_twist') {
        if (state.prismTwistsUsed >= 3) continue
        add('card:prism_twist', item, 7)
        continue
      }
      if (action.cardId === 'gale_shift') {
        const targetUnit = getArenaUnitAt(state, action.col, action.row)
        const targetShard = state.shards.find((s) => s.col === action.col && s.row === action.row)
        if (!targetUnit && !targetShard) continue
        const dir = action.dir ?? (targetUnit ? targetUnit.facing : 'e')
        let priority = 3 + galePushPriority(state, action.col, action.row, dir)
        if (targetUnit && targetUnit.team === 'enemy') priority += 6
        if (targetShard) priority += 3
        add('card:gale_shift', item, Math.min(15, priority))
        continue
      }
    }
    add('other', item, 1)
  }

  const capacities: Readonly<Record<string, number>> = {
    end_turn: 1,
    'card:prism_twist': 3,
    'card:gale_shift': 4,
    'card:deploy_prism': 5,
    'card:deploy_pulse': 4
  }

  const reserved: ArenaCandidateRank[] = []
  const fillPool: ArenaCandidateRank[] = []
  for (const [group, list] of groupCandidates) {
    list.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority
      return a.item.id.localeCompare(b.item.id)
    })
    let capacity = capacities[group] ?? 3
    if (group.startsWith('move:')) capacity = 3
    if (group.startsWith('skill:')) capacity = group.includes(':hero_lyra:0') || group.includes(':hero_vesper:') ? 4 : 3
    const kept = list.slice(0, capacity)
    const reserveGroup =
      group === 'end_turn' ||
      group.startsWith('skill:') ||
      group === 'card:deploy_prism' ||
      group === 'card:deploy_pulse' ||
      group === 'card:gale_shift' ||
      group === 'card:prism_twist'
    if (reserveGroup && kept[0]) {
      reserved.push(kept[0])
      for (const extra of kept.slice(1)) fillPool.push(extra)
    } else {
      for (const entry of kept) fillPool.push(entry)
    }
  }

  fillPool.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority
    return a.item.id.localeCompare(b.item.id)
  })
  reserved.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority
    return a.item.id.localeCompare(b.item.id)
  })

  const result: ArenaLegalAction[] = []
  const seen = new Set<string>()
  for (const entry of reserved) {
    if (result.length >= maxTotal) break
    if (seen.has(entry.item.id)) continue
    seen.add(entry.item.id)
    result.push(entry.item)
  }
  for (const entry of fillPool) {
    if (result.length >= maxTotal) break
    if (seen.has(entry.item.id)) continue
    seen.add(entry.item.id)
    result.push(entry.item)
  }
  return result
}
