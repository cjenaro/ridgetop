import type {
  ArenaCurveBand,
  ArenaLevelBlueprint,
  ArenaSolverBudget,
  ArenaSolverOutcome,
  ArenaStrategyTag
} from './arena-level-blueprint.ts'
import {
  ARENA_SOLVER_BUDGETS,
  ARENA_SOLVER_LEGACY_BUDGET,
  ARENA_STRATEGY_TAGS,
  blueprintLayoutHash,
  clampInt,
  createArenaStateFromBlueprint
} from './arena-level-blueprint.ts'
import { aliveAlliesCount } from './arena-level-search.ts'
import { runNaiveGreedy, runOneStepAgent } from './arena-level-agents.ts'
import { analyzeWinningLine, computeOrderSensitivity, solveTacticalLines } from './arena-level-solver.ts'

// ============================================================================
// Evaluation entry point
// ============================================================================

// A stage with only one or two clean solutions is close to a single-answer
// riddle, so every band requires at least three distinct clean winning lines.
// Lower bands still benefit from breadth, and no band justifies a stricter floor.
export const ARENA_MIN_DISTINCT_WINNING_LINES = 3

export interface EvaluateArenaOptions {
  readonly targetBand?: ArenaCurveBand
  readonly maxNodes?: number
  readonly maxTurns?: number
  readonly maxDepth?: number
}

export interface ArenaEvaluation {
  readonly naiveWinsClean: boolean
  readonly naiveOutcome: string
  readonly oneStepWinsClean: boolean
  readonly oneStepOutcome: string
  readonly solvableClean: boolean
  readonly solverOutcome: ArenaSolverOutcome
  readonly solverBudget: ArenaSolverBudget
  readonly difficultyMeasured: boolean
  readonly minSteps: number
  readonly distinctWinningLines: number
  readonly orderSensitivity: number
  readonly quietSetupRequired: boolean
  readonly strategiesTriggered: readonly ArenaStrategyTag[]
  readonly sampleWinningLine: readonly string[]
  readonly cognitiveDifficulty: number
  readonly inferredBand: ArenaCurveBand | 'undetermined'
  readonly qualityScore: number
  readonly verdict: 'accept' | 'reject'
  readonly reasons: readonly string[]
  readonly layoutHash: string
  readonly strategySignature: string
  readonly nodesExpanded: number
}

function inferCurveBand(difficulty: number): ArenaCurveBand {
  if (difficulty <= 32) return 'teaching'
  if (difficulty <= 45) return 'intermediate'
  if (difficulty <= 60) return 'challenge'
  if (difficulty <= 80) return 'catharsis'
  return 'gambit'
}

export function evaluateArenaBlueprint(
  blueprint: ArenaLevelBlueprint,
  opts: EvaluateArenaOptions = {}
): ArenaEvaluation {
  const initial = createArenaStateFromBlueprint(blueprint)
  const requiredHeroes = aliveAlliesCount(initial)
  const targetBand = opts.targetBand ?? blueprint.curveBand
  const bandBudget = targetBand !== undefined
    ? ARENA_SOLVER_BUDGETS[targetBand]
    : ARENA_SOLVER_LEGACY_BUDGET
  const solverBudget: ArenaSolverBudget = {
    maxNodes: opts.maxNodes !== undefined ? Math.max(60, Math.floor(opts.maxNodes)) : bandBudget.maxNodes,
    maxTurns: opts.maxTurns !== undefined ? Math.max(1, Math.floor(opts.maxTurns)) : bandBudget.maxTurns,
    maxDepth: opts.maxDepth !== undefined ? Math.max(1, Math.floor(opts.maxDepth)) : bandBudget.maxDepth
  }

  const naive = runNaiveGreedy(initial, blueprint)
  const oneStep = runOneStepAgent(blueprint)
  const solver = solveTacticalLines(createArenaStateFromBlueprint(blueprint), solverBudget)
  const lines = solver.lines
  const solvableClean = lines.length > 0
  const solverOutcome = solver.outcome
  const difficultyMeasured = solverOutcome !== 'search-limited'
  let minSteps = 0
  for (const line of lines) {
    if (minSteps === 0 || line.actions.length < minSteps) minSteps = line.actions.length
  }
  const distinctWinningLines = lines.length
  const orderSensitivity = computeOrderSensitivity(
    createArenaStateFromBlueprint(blueprint),
    lines,
    requiredHeroes
  )

  const triggered = new Set<ArenaStrategyTag>()
  let quietLineCount = 0
  let aggressiveLineCount = 0
  for (const line of lines) {
    const analysis = analyzeWinningLine(blueprint, line)
    for (const tag of analysis.strategies) triggered.add(tag)
    if (analysis.quietOpening) quietLineCount += 1
    if (analysis.immediateDamageFirst > 0) aggressiveLineCount += 1
  }

  const quietSetupRequired =
    solvableClean &&
    !oneStep.winsClean &&
    quietLineCount > 0 &&
    (aggressiveLineCount === 0 || orderSensitivity >= 0.35)
  if (quietSetupRequired) triggered.add('quiet_gambit')

  const strategiesTriggered = ARENA_STRATEGY_TAGS.filter((tag) => triggered.has(tag))

  let difficulty = 8
  if (naive.winsClean) difficulty -= 15
  else difficulty += 14
  if (!oneStep.winsClean) difficulty += 24
  if (quietSetupRequired) difficulty += 16
  difficulty += Math.round(orderSensitivity * 18)
  difficulty += Math.min(10, Math.max(0, minSteps - 1) * 2)
  difficulty += Math.min(8, blueprint.shards.length * 3)
  difficulty += Math.min(6, Math.max(0, blueprint.enemies.length - 2) * 3)
  if (distinctWinningLines > 0 && distinctWinningLines <= 2) difficulty += 6
  if (!solvableClean) difficulty = Math.min(difficulty, 30)
  const measuredDifficulty = clampInt(difficulty, 0, 100)
  const cognitiveDifficulty = difficultyMeasured ? measuredDifficulty : 0
  const inferredBand: ArenaCurveBand | 'undetermined' = difficultyMeasured
    ? inferCurveBand(measuredDifficulty)
    : 'undetermined'

  const layoutHash = blueprintLayoutHash(blueprint)
  const strategySignature = `${inferredBand}:${strategiesTriggered.join('+') || 'none'}:${minSteps}`

  const reasons: string[] = []
  if (solverOutcome === 'search-limited') {
    const limitLabel =
      solver.stopReason === 'node-budget'
        ? 'node budget'
        : solver.stopReason === 'turn-budget'
          ? 'turn budget'
          : 'depth budget'
    reasons.push(
      `search-limited: solver stopped at its ${limitLabel} (${solver.nodesExpanded}/${solverBudget.maxNodes} nodes, ${solver.turnsSearched}/${solverBudget.maxTurns} turns); solvability, band, and difficulty undetermined`
    )
  } else if (!solvableClean) {
    reasons.push('unsolvable: solver exhausted the reachable search space without finding a clean winning line')
  }
  if (naive.winsClean) {
    reasons.push('naive-beatable: greedy direct attacks win cleanly while ignoring shards, cards, and telegraphs')
  }
  if (solvableClean && distinctWinningLines < ARENA_MIN_DISTINCT_WINNING_LINES) {
    reasons.push(
      `brittle: only ${distinctWinningLines} distinct clean winning line${
        distinctWinningLines === 1 ? '' : 's'
      } found (minimum ${ARENA_MIN_DISTINCT_WINNING_LINES})`
    )
  }
  if (difficultyMeasured && targetBand && inferredBand !== targetBand) {
    reasons.push(`off-target-band: target ${targetBand}, inferred ${inferredBand} (difficulty ${cognitiveDifficulty})`)
  }

  const verdict: 'accept' | 'reject' = reasons.length === 0 ? 'accept' : 'reject'

  let bandFit = 0
  bandFit += solvableClean ? 24 : 0
  bandFit += naive.winsClean ? 0 : 14
  bandFit += oneStep.winsClean ? 4 : 14
  bandFit += quietSetupRequired ? 8 : 0
  bandFit += Math.min(16, distinctWinningLines * 4)
  bandFit += Math.round(orderSensitivity * 12)
  bandFit += Math.min(12, strategiesTriggered.length * 4)
  bandFit += Math.round(cognitiveDifficulty * 0.12)
  if (verdict === 'reject') bandFit = Math.min(bandFit, 45)
  if (!solvableClean) bandFit = Math.min(bandFit, 18)
  const qualityScore = clampInt(bandFit, 0, 100)

  if (verdict === 'accept') {
    reasons.push('tactical-depth verified: multi-step clean win exists while naive greedy fails')
    if (!oneStep.winsClean) reasons.push('myopic 1-step agent fails; 2-ply+ planning required')
    if (quietSetupRequired) reasons.push('quiet zero-damage setup opening required to unlock the winning line')
    if (orderSensitivity >= 0.5) reasons.push(`order-sensitive: ${Math.round(orderSensitivity * 100)}% of adjacent action swaps fail`)
    if (strategiesTriggered.length > 0) reasons.push(`strategies: ${strategiesTriggered.join(', ')}`)
  }

  const sampleLine = lines[0]
  return {
    naiveWinsClean: naive.winsClean,
    naiveOutcome: naive.outcome,
    oneStepWinsClean: oneStep.winsClean,
    oneStepOutcome: oneStep.outcome,
    solvableClean,
    solverOutcome,
    solverBudget,
    difficultyMeasured,
    minSteps,
    distinctWinningLines,
    orderSensitivity,
    quietSetupRequired,
    strategiesTriggered,
    sampleWinningLine: sampleLine ? [...sampleLine.labels] : [],
    cognitiveDifficulty,
    inferredBand,
    qualityScore,
    verdict,
    reasons,
    layoutHash,
    strategySignature,
    nodesExpanded: solver.nodesExpanded
  }
}
