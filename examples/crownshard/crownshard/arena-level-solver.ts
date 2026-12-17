import {
  cloneArenaState,
  executeArenaAction,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  listLegalArenaActions,
  previewArenaAction
} from './arena-sim.ts'
import type { ArenaAction, ArenaState } from './arena-sim.ts'
import { facingVector } from './types.ts'
import type {
  ArenaLevelBlueprint,
  ArenaSolverBudget,
  ArenaSolverOutcome,
  ArenaStrategyTag
} from './arena-level-blueprint.ts'
import { createArenaStateFromBlueprint } from './arena-level-blueprint.ts'
import {
  CARDINAL_DIRS,
  actionLabel,
  aliveAlliesCount,
  applyActionFast,
  gameActionId,
  isCleanVictory,
  prioritizeLegalActions,
  serializeStateCore
} from './arena-level-search.ts'

// ============================================================================
// Evaluator 3: Multi-Step Tactical Beam Solver (Turn 1-2, bounded budget)
// ============================================================================

export interface WinningLine {
  readonly actions: readonly ArenaAction[]
  readonly labels: readonly string[]
  readonly turn: number
}

interface SolverNode {
  readonly state: ArenaState
  readonly actions: readonly ArenaAction[]
  readonly labels: readonly string[]
  readonly score: number
}

function scoreBoardSnapshot(state: ArenaState, requiredHeroes: number): number {
  const allies = state.units.filter((u) => u.team === 'ally')
  const enemies = state.units.filter((u) => u.team === 'enemy')
  const aliveAllies = allies.filter((u) => u.alive)
  const aliveEnemies = enemies.filter((u) => u.alive)

  if (state.phase === 'victory') {
    if (aliveAllies.length !== requiredHeroes) return -10000
    let hp = 0
    for (const h of aliveAllies) hp += h.hp
    return 10000 + aliveAllies.length * 500 + hp * 20 - state.turn * 100
  }
  if (state.phase === 'defeat' || aliveAllies.length < requiredHeroes) return -10000

  let score = 0
  score += (enemies.length - aliveEnemies.length) * 400
  for (const e of aliveEnemies) score -= e.hp * 25
  for (const h of aliveAllies) score += h.hp * 30

  const telegraphs = getProjectedTelegraphs(state)
  for (const proj of telegraphs) {
    if (proj.trace.hitUnitId) {
      const hit = getArenaUnit(state, proj.trace.hitUnitId)
      if (hit && hit.team === 'ally') {
        score -= 120
      } else if (hit && hit.team === 'enemy') {
        score += 110
      }
    } else if (proj.trace.hitShardId) {
      const shard = state.shards.find((s) => s.id === proj.trace.hitShardId)
      if (shard && shard.kind === 'pulse') score += 90
    }
  }

  // Favor quiet setup states that place Pulse / Prism shards into productive geometry.
  for (const shard of state.shards) {
    if (shard.kind === 'pulse') {
      for (const dir of CARDINAL_DIRS) {
        const [dc, dr] = facingVector(dir)
        const nc = shard.col + dc
        const nr = shard.row + dr
        const unit = getArenaUnitAt(state, nc, nr)
        if (unit && unit.team === 'enemy' && unit.alive) score += 70
        const other = state.shards.find((s) => s.kind === 'pulse' && s.col === nc && s.row === nr)
        if (other) score += 35
      }
    }
  }
  return score
}

function tacticalHeuristic(state: ArenaState, requiredHeroes: number): number {
  let base = scoreBoardSnapshot(state, requiredHeroes)
  if (state.phase !== 'player') return base
  let hasQueued = false
  for (const h of state.units) {
    if (h.team !== 'ally' || !h.alive || !h.queuedSkill) continue
    hasQueued = true
    const targetUnit = getArenaUnitAt(state, h.queuedSkill.targetCol, h.queuedSkill.targetRow)
    const targetShard = state.shards.find(
      (s) => s.col === h.queuedSkill?.targetCol && s.row === h.queuedSkill?.targetRow
    )
    if (targetUnit && targetUnit.team === 'enemy') base += 35
    else if (targetShard) base += 25
  }
  if (!hasQueued && state.prismTwistsUsed === 0 && state.usedCardsThisTurn.length === 0) return base
  const resolved = applyActionFast(state, { kind: 'end_turn' })
  if (!resolved) return base
  const postGo = scoreBoardSnapshot(resolved.afterState, requiredHeroes)
  return Math.max(base, postGo - 5)
}

type SolverStopReason = 'clean-win' | 'frontier-exhausted' | 'node-budget' | 'turn-budget' | 'depth-budget'

export interface SolverResult {
  readonly lines: readonly WinningLine[]
  readonly nodesExpanded: number
  readonly outcome: ArenaSolverOutcome
  readonly stopReason: SolverStopReason
  readonly turnsSearched: number
}

export function solveTacticalLines(
  initial: ArenaState,
  budget: ArenaSolverBudget
): SolverResult {
  const requiredHeroes = aliveAlliesCount(initial)
  const wins = new Map<string, WinningLine>()
  const visitedStates = new Set<string>()
  visitedStates.add(serializeStateCore(initial))
  let nodesExpanded = 0
  let turnsSearched = initial.turn
  let hitNodeLimit = false
  let hitTurnLimit = false

  let frontier: SolverNode[] = [
    {
      state: initial,
      actions: [],
      labels: [],
      score: tacticalHeuristic(initial, requiredHeroes)
    }
  ]

  const beamWidth = 14
  const maxWins = 6
  const { maxNodes, maxTurns, maxDepth } = budget

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    if (nodesExpanded >= maxNodes) {
      hitNodeLimit = true
      break
    }
    const nextFrontier: SolverNode[] = []

    for (const node of frontier) {
      if (nodesExpanded >= maxNodes) {
        hitNodeLimit = true
        break
      }
      if (node.state.phase !== 'player') continue
      const legal = listLegalArenaActions(node.state)
      const prioritized = prioritizeLegalActions(node.state, legal, 22)

      for (const item of prioritized) {
        if (nodesExpanded >= maxNodes) {
          hitNodeLimit = true
          break
        }
        const applied = applyActionFast(node.state, item.action)
        nodesExpanded += 1
        if (!applied) continue
        const after = applied.afterState
        const alliesAfter = aliveAlliesCount(after)
        if (alliesAfter < requiredHeroes || after.phase === 'defeat') continue

        const actions = [...node.actions, item.action]
        const labels = [...node.labels, actionLabel(node.state, item.action)]

        if (after.phase === 'victory') {
          if (alliesAfter === requiredHeroes) {
            const signature = actions.map(gameActionId).join('|')
            if (!wins.has(signature)) {
              wins.set(signature, { actions, labels, turn: after.turn })
            }
          }
          continue
        }

        if (after.turn > maxTurns) {
          hitTurnLimit = true
          continue
        }
        if (after.turn > turnsSearched) turnsSearched = after.turn

        const key = serializeStateCore(after)
        if (visitedStates.has(key)) continue
        visitedStates.add(key)

        nextFrontier.push({
          state: after,
          actions,
          labels,
          score: tacticalHeuristic(after, requiredHeroes)
        })
      }
      if (hitNodeLimit) break
    }

    if (wins.size >= maxWins) break
    if (wins.size >= 3 && depth >= 3) break

    nextFrontier.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const sigA = a.actions.map(gameActionId).join('|')
      const sigB = b.actions.map(gameActionId).join('|')
      return sigA.localeCompare(sigB)
    })
    frontier = nextFrontier.slice(0, beamWidth)
  }

  const lines = [...wins.values()]
  let outcome: ArenaSolverOutcome
  let stopReason: SolverStopReason
  if (lines.length > 0) {
    outcome = 'solved'
    stopReason = 'clean-win'
  } else if (hitNodeLimit) {
    outcome = 'search-limited'
    stopReason = 'node-budget'
  } else if (hitTurnLimit) {
    outcome = 'search-limited'
    stopReason = 'turn-budget'
  } else if (frontier.length > 0) {
    outcome = 'search-limited'
    stopReason = nodesExpanded >= maxNodes ? 'node-budget' : 'depth-budget'
  } else {
    outcome = 'exhausted'
    stopReason = 'frontier-exhausted'
  }
  return { lines, nodesExpanded, outcome, stopReason, turnsSearched }
}

function replayLineClean(initial: ArenaState, actions: readonly ArenaAction[], requiredHeroes: number): boolean {
  const state = cloneArenaState(initial)
  for (const action of actions) {
    if (state.phase !== 'player') return false
    const res = executeArenaAction(state, action)
    if (!res.valid) return false
  }
  return isCleanVictory(state, requiredHeroes)
}

export function computeOrderSensitivity(
  initial: ArenaState,
  lines: readonly WinningLine[],
  requiredHeroes: number
): number {
  let tested = 0
  let sensitive = 0
  for (const line of lines.slice(0, 5)) {
    for (let i = 0; i + 1 < line.actions.length; i++) {
      const a = line.actions[i]
      const b = line.actions[i + 1]
      if (!a || !b) continue
      if (a.kind === 'end_turn' || b.kind === 'end_turn') continue
      const swapped = [...line.actions]
      swapped[i] = b
      swapped[i + 1] = a
      tested += 1
      if (!replayLineClean(initial, swapped, requiredHeroes)) sensitive += 1
    }
  }
  return tested > 0 ? sensitive / tested : 0
}

export interface LineAnalysis {
  readonly quietOpening: boolean
  readonly strategies: ReadonlySet<ArenaStrategyTag>
  readonly immediateDamageFirst: number
}

export function analyzeWinningLine(
  blueprint: ArenaLevelBlueprint,
  line: WinningLine
): LineAnalysis {
  const strategies = new Set<ArenaStrategyTag>()
  let quietOpening = false
  let immediateDamageFirst = 0
  let state = createArenaStateFromBlueprint(blueprint)

  for (let i = 0; i < line.actions.length; i++) {
    const action = line.actions[i]
    if (!action) continue
    const preview = previewArenaAction(state, action)
    if (!preview.valid) break

    let unitDamage = 0
    let kos = 0
    for (const delta of preview.unitDeltas) {
      unitDamage += Math.max(0, delta.hpBefore - delta.hpAfter)
      if (delta.aliveBefore && !delta.aliveAfter) kos += 1
    }
    if (i === 0) {
      immediateDamageFirst = unitDamage
      quietOpening = unitDamage === 0 && kos === 0
    }

    for (const event of preview.events) {
      if (event.kind === 'chasm_ko') {
        const victim = getArenaUnit(state, event.unitId)
        if (victim && victim.team === 'enemy') strategies.add('cliff_push')
      } else if (event.kind === 'cliff_drop' && event.subjectKind === 'unit') {
        const victim = getArenaUnit(state, event.subjectId)
        if (victim && victim.team === 'enemy') strategies.add('cliff_push')
      } else if (event.kind === 'pulse_detonate') {
        strategies.add('pulse_domino')
      } else if (event.kind === 'beam' && event.bends.length > 0) {
        strategies.add('prism_refract_ff')
      } else if (event.kind === 'swap') {
        strategies.add('swap_rescue')
      } else if (event.kind === 'skill' && event.skillId === 'meteor') {
        strategies.add('meteor_scatter')
      } else if (event.kind === 'card' && (event.cardId === 'prism_twist' || event.cardId === 'deploy_prism' || event.cardId === 'deploy_pulse')) {
        if (event.cardId === 'prism_twist') strategies.add('prism_refract_ff')
        if (event.cardId === 'deploy_pulse') strategies.add('pulse_domino')
      }
    }

    // A pulse detonation that actually damages or KOs an enemy is a pulse domino tactic.
    for (const delta of preview.unitDeltas) {
      if (delta.team !== 'enemy') continue
      if (delta.hpAfter < delta.hpBefore || (delta.aliveBefore && !delta.aliveAfter)) {
        if (preview.events.some((e) => e.kind === 'pulse_detonate')) {
          strategies.add('pulse_domino')
        }
        if (preview.events.some((e) => e.kind === 'beam' && e.bends.length > 0)) {
          strategies.add('prism_refract_ff')
        }
      }
    }

    const next = cloneArenaState(preview.afterState)
    state = next
  }

  return { quietOpening, strategies, immediateDamageFirst }
}
