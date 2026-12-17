import process from 'node:process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDecisionApi, resolveDecisionEnv } from 'ridgetop/server'
import {
  ARENA_CAMPAIGN_STAGES,
  createArenaStateForCampaignStage,
  getStageAllowedCards,
  getStageAllowedSkills
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import type {
  ArenaCampaignCurveBand,
  ArenaCampaignStageIndex,
  ArenaCampaignStageSpec
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import { createArenaDecisionAgent } from '../examples/crownshard/crownshard/arena-decision-agent.ts'
import {
  evaluateArenaBlueprint
} from '../examples/crownshard/crownshard/arena-level-gen.ts'
import type {
  ArenaEvaluation,
  ArenaLevelBlueprint,
  ArenaStrategyTag
} from '../examples/crownshard/crownshard/arena-level-gen.ts'
import {
  executeArenaAction,
  getArenaUnit,
  listLegalArenaActions
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type {
  ArenaLegalAction,
  ArenaState
} from '../examples/crownshard/crownshard/arena-sim.ts'

const MAX_AGENT_STEPS = 180
const MAX_TURNS = 8
const SOLVER_MAX_NODES = 2400

export interface AgentRunResult {
  readonly cleanWin: boolean
  readonly phase: ArenaState['phase']
  readonly heroesAlive: number
  readonly heroesDeployed: number
  readonly turns: number
  readonly steps: number
}

export interface MultiStepSolverResult {
  readonly run: AgentRunResult
  readonly evaluation: ArenaEvaluation
}

export interface StageBenchmarkReport {
  readonly stageIndex: ArenaCampaignStageIndex
  readonly stageId: string
  readonly title: string
  readonly curveBand: ArenaCampaignCurveBand
  readonly heroesDeployed: number
  readonly naive: AgentRunResult
  readonly honestOneStep: AgentRunResult
  readonly solver: AgentRunResult
  readonly solvableClean: boolean
  readonly minSteps: number
  readonly distinctWinningLines: number
  readonly orderSensitivity: number
  readonly cognitiveDifficulty: number
  readonly inferredBand: ArenaEvaluation['inferredBand']
  readonly quietSetupRequired: boolean
  readonly strategiesTriggered: readonly ArenaStrategyTag[]
  readonly nodesExpanded: number
  readonly sampleWinningLine: readonly string[]
}

export interface CurveCheck {
  readonly id: string
  readonly label: string
  readonly pass: boolean
  readonly detail: string
}

export interface LiveJevStepTranscript {
  readonly step: number
  readonly turn: number
  readonly choice: string
  readonly choiceLabel: string
  readonly confidence: number | null
  readonly topProbability: number | null
  readonly latencyMs: number
  readonly optionCount: number
}

export interface LiveJevStageResult {
  readonly stageIndex: ArenaCampaignStageIndex
  readonly stageId: string
  readonly title: string
  readonly curveBand: ArenaCampaignCurveBand
  readonly model: string
  readonly run: AgentRunResult
  readonly avgLatencyMs: number
  readonly transcript: readonly LiveJevStepTranscript[]
  readonly error?: string
}

export interface CampaignBenchmarkReport {
  readonly stages: readonly StageBenchmarkReport[]
  readonly checks: readonly CurveCheck[]
  readonly liveJev?: readonly LiveJevStageResult[]
}

interface HonestOptionView {
  readonly id: string
  readonly label?: string
  readonly description: string
  readonly heuristicScore?: number
}

function isCardAllowedByStage(stage: ArenaCampaignStageSpec, cardId: string): boolean {
  const allowedCards = getStageAllowedCards(stage)
  for (const allowedCard of allowedCards) {
    if (allowedCard === cardId) return true
  }
  return false
}

function countAliveHeroes(state: ArenaState): number {
  let count = 0
  for (const unit of state.units) {
    if (unit.team === 'ally' && unit.alive) count += 1
  }
  return count
}

function buildAgentRunResult(
  state: ArenaState,
  heroesDeployed: number,
  steps: number
): AgentRunResult {
  const heroesAlive = countAliveHeroes(state)
  return {
    cleanWin: state.phase === 'victory' && heroesAlive === heroesDeployed,
    phase: state.phase,
    heroesAlive,
    heroesDeployed,
    turns: state.turn,
    steps
  }
}

/**
 * Gate a legal-action list through the stage's allowed skill indices and cards.
 * This is a real filter before the sim enforces stage rules and a harmless no-op
 * after the sim starts enforcing the same lists.
 */
export function filterStageActions(
  stage: ArenaCampaignStageSpec,
  actions: readonly ArenaLegalAction[]
): ArenaLegalAction[] {
  const allowedSkills = getStageAllowedSkills(stage)
  const filtered: ArenaLegalAction[] = []
  for (const item of actions) {
    const action = item.action
    if (action.kind === 'skill' && !allowedSkills.includes(action.skillIndex)) continue
    if (action.kind === 'card' && !isCardAllowedByStage(stage, action.cardId)) continue
    filtered.push(item)
  }
  return filtered
}

export function campaignStageToBlueprint(stage: ArenaCampaignStageSpec): ArenaLevelBlueprint {
  return {
    id: stage.stageId,
    title: stage.title,
    subtitle: stage.subtitle,
    biome: stage.biome,
    cols: stage.cols,
    rows: stage.rows,
    terrain: stage.terrain,
    heights: stage.heights,
    heroes: stage.heroes,
    enemies: stage.enemies,
    shards: stage.shards,
    allowedCards: getStageAllowedCards(stage),
    allowedSkillIndices: getStageAllowedSkills(stage),
    curveBand: stage.curveBand
  }
}

/**
 * Naive Greedy: moves toward the nearest enemy, uses the first allowed skill,
 * and never plays tactic cards.
 */
export function runNaiveGreedy(stage: ArenaCampaignStageSpec): AgentRunResult {
  const state = createArenaStateForCampaignStage(stage.stageId)
  const heroesDeployed = countAliveHeroes(state)
  const allowedSkills = getStageAllowedSkills(stage)
  const firstAllowedSkill: 0 | 1 | null = allowedSkills.length > 0 ? allowedSkills[0] : null
  let steps = 0

  for (
    let turnGuard = 0;
    turnGuard < MAX_TURNS && state.phase === 'player' && steps < MAX_AGENT_STEPS;
    turnGuard++
  ) {
    const heroIds: string[] = []
    for (const unit of state.units) {
      if (unit.team === 'ally' && unit.alive) heroIds.push(unit.id)
    }

    for (const heroId of heroIds) {
      if (state.phase !== 'player' || steps >= MAX_AGENT_STEPS) break
      const hero = getArenaUnit(state, heroId)
      if (!hero || !hero.alive) continue

      const enemies = state.units.filter((unit) => unit.team === 'enemy' && unit.alive)
      const firstEnemy = enemies[0]
      if (!firstEnemy) break
      let nearest = firstEnemy
      let nearestDist =
        Math.abs(nearest.col - hero.col) + Math.abs(nearest.row - hero.row)
      for (let i = 1; i < enemies.length; i++) {
        const enemy = enemies[i]
        if (!enemy) continue
        const distance = Math.abs(enemy.col - hero.col) + Math.abs(enemy.row - hero.row)
        if (distance < nearestDist) {
          nearest = enemy
          nearestDist = distance
        }
      }

      if (!hero.moved) {
        const legal = filterStageActions(stage, listLegalArenaActions(state))
        let bestCol = hero.col
        let bestRow = hero.row
        let bestDist = nearestDist
        for (const item of legal) {
          const action = item.action
          if (action.kind !== 'move' || action.unitId !== hero.id) continue
          const distance =
            Math.abs(nearest.col - action.col) + Math.abs(nearest.row - action.row)
          if (distance < bestDist) {
            bestDist = distance
            bestCol = action.col
            bestRow = action.row
          }
        }
        if (bestCol !== hero.col || bestRow !== hero.row) {
          const moved = executeArenaAction(state, {
            kind: 'move',
            unitId: hero.id,
            col: bestCol,
            row: bestRow
          })
          if (moved.valid) steps += 1
        }
      }

      if (firstAllowedSkill !== null) {
        const refreshed = getArenaUnit(state, heroId)
        if (refreshed && refreshed.alive && !refreshed.acted) {
          const legal = filterStageActions(stage, listLegalArenaActions(state))
          for (const item of legal) {
            const action = item.action
            if (
              action.kind !== 'skill' ||
              action.unitId !== heroId ||
              action.skillIndex !== firstAllowedSkill
            ) {
              continue
            }
            const result = executeArenaAction(state, action)
            if (result.valid) steps += 1
            break
          }
        }
      }
    }

    if (state.phase === 'player' && steps < MAX_AGENT_STEPS) {
      const ended = executeArenaAction(state, { kind: 'end_turn' })
      if (ended.valid) steps += 1
    }
  }

  return buildAgentRunResult(state, heroesDeployed, steps)
}

export function isOptionAllowedForStage(
  optionId: string,
  stage: ArenaCampaignStageSpec
): boolean {
  if (optionId.startsWith('skill:')) {
    const parts = optionId.split(':')
    const rawIndex = Number(parts[2])
    if (rawIndex !== 0 && rawIndex !== 1) return false
    return getStageAllowedSkills(stage).includes(rawIndex)
  }
  if (optionId.startsWith('card:')) {
    const cardId = optionId.split(':')[1]
    if (!cardId) return false
    return isCardAllowedByStage(stage, cardId)
  }
  return true
}

/**
 * Local offline scorer matching the honest 1-step criteria exposed by the
 * decision agent (immediate KO, immediate damage, immediate threat removal).
 * It never looks ahead beyond the single candidate action.
 */
export function scoreHonestOneStepOption(option: HonestOptionView): number {
  if (typeof option.heuristicScore === 'number' && Number.isFinite(option.heuristicScore)) {
    return option.heuristicScore
  }
  const description = option.description
  let score = 0
  if (description.includes('VICTORY!')) score += 950
  if (description.includes('DANGER ally KO') || description.includes('ALLY KO')) score -= 950
  if (description.includes('CHASM KO!')) score += 390
  else if (description.includes('KO!')) score += 310
  if (description.includes('Pulse CHAIN')) score += 145
  else if (description.includes('Pulse blast')) score += 120
  if (description.includes('beam BENDS into')) score += 160
  if (description.includes('DMG FF')) score += 120
  if (description.includes('neutralizes') || description.includes('reduces ally threat')) {
    score += 85
  }
  if (description.includes('exposes ally')) score -= 110
  for (const match of description.matchAll(/-(\d+)\s*HP/g)) {
    const value = Number(match[1])
    if (Number.isFinite(value)) score += value * 22
  }
  for (const match of description.matchAll(/ally\s+\w+\s+-(\d+)/gi)) {
    const value = Number(match[1])
    if (Number.isFinite(value)) score -= value * 90
  }
  return score
}

/**
 * Honest 1-step agent built on createArenaDecisionAgent + observe().options,
 * with every option gated through the stage's allowed skills/cards.
 */
export function runHonestOneStepAgent(stage: ArenaCampaignStageSpec): AgentRunResult {
  let arena = createArenaStateForCampaignStage(stage.stageId)
  const heroesDeployed = countAliveHeroes(arena)
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {
      arena = createArenaStateForCampaignStage(stage.stageId)
    },
    restartArena: () => {
      arena = createArenaStateForCampaignStage(stage.stageId)
    },
    onActed: () => {
      // Headless deterministic run; state is inspected directly.
    }
  })

  let steps = 0
  for (
    let guard = 0;
    guard < MAX_AGENT_STEPS && arena.phase === 'player' && arena.turn <= MAX_TURNS;
    guard++
  ) {
    const observation = agent.observe()
    if (!observation || !observation.ready || observation.options.length === 0) break
    const allowedOptions = observation.options.filter((option) =>
      isOptionAllowedForStage(option.id, stage)
    )
    const firstOption = allowedOptions[0]
    if (!firstOption) break

    let bestOption: HonestOptionView = firstOption
    let bestScore = scoreHonestOneStepOption(firstOption)
    for (let i = 1; i < allowedOptions.length; i++) {
      const option = allowedOptions[i]
      if (!option) continue
      const score = scoreHonestOneStepOption(option)
      if (score > bestScore || (score === bestScore && option.id < bestOption.id)) {
        bestOption = option
        bestScore = score
      }
    }

    const acted = agent.act(bestOption.id)
    if (acted === false) break
    steps += 1
  }

  return buildAgentRunResult(arena, heroesDeployed, steps)
}

/**
 * Multi-step tactical solver reusing evaluateArenaBlueprint on an adapted
 * campaign-stage blueprint (bounded search, up to 2 turns, hard node cap).
 */
export function runMultiStepSolver(
  stage: ArenaCampaignStageSpec,
  maxNodes = SOLVER_MAX_NODES
): MultiStepSolverResult {
  const blueprint = campaignStageToBlueprint(stage)
  const evaluation = evaluateArenaBlueprint(blueprint, { maxNodes })
  const initial = createArenaStateForCampaignStage(stage.stageId)
  const heroesDeployed = countAliveHeroes(initial)

  let solverTurns = 0
  if (evaluation.solvableClean) {
    let endTurns = 0
    for (const label of evaluation.sampleWinningLine) {
      if (label === 'End Turn') endTurns += 1
    }
    solverTurns = 1 + endTurns
  }

  const run: AgentRunResult = {
    cleanWin: evaluation.solvableClean,
    phase: evaluation.solvableClean ? 'victory' : 'player',
    heroesAlive: evaluation.solvableClean ? heroesDeployed : 0,
    heroesDeployed,
    turns: solverTurns,
    steps: evaluation.minSteps
  }

  return { run, evaluation }
}

export function runCampaignStageBenchmark(stage: ArenaCampaignStageSpec): StageBenchmarkReport {
  const naive = runNaiveGreedy(stage)
  const honestOneStep = runHonestOneStepAgent(stage)
  const solverResult = runMultiStepSolver(stage)
  const evaluation = solverResult.evaluation
  return {
    stageIndex: stage.stageIndex,
    stageId: stage.stageId,
    title: stage.title,
    curveBand: stage.curveBand,
    heroesDeployed: naive.heroesDeployed,
    naive,
    honestOneStep,
    solver: solverResult.run,
    solvableClean: evaluation.solvableClean,
    minSteps: evaluation.minSteps,
    distinctWinningLines: evaluation.distinctWinningLines,
    orderSensitivity: evaluation.orderSensitivity,
    cognitiveDifficulty: evaluation.cognitiveDifficulty,
    inferredBand: evaluation.inferredBand,
    quietSetupRequired: evaluation.quietSetupRequired,
    strategiesTriggered: evaluation.strategiesTriggered,
    nodesExpanded: evaluation.nodesExpanded,
    sampleWinningLine: evaluation.sampleWinningLine
  }
}

export function evaluateCampaignCurveChecks(
  stages: readonly StageBenchmarkReport[]
): CurveCheck[] {
  const difficultyScores = stages.map((stage) => stage.cognitiveDifficulty)
  const difficultyDrops: string[] = []
  for (let i = 1; i < stages.length; i++) {
    const previous = stages[i - 1]
    const current = stages[i]
    if (!previous || !current) continue
    // Catharsis is an intentional easy breather; other bands must not dip.
    if (current.curveBand === 'catharsis') continue
    if (current.cognitiveDifficulty < previous.cognitiveDifficulty) {
      difficultyDrops.push(
        `stage ${previous.stageIndex}→${current.stageIndex} (${previous.cognitiveDifficulty}→${current.cognitiveDifficulty})`
      )
    }
  }
  const difficultyDetail =
    `scores ${difficultyScores.join(' → ')}` +
    (difficultyDrops.length > 0 ? `; drops at ${difficultyDrops.join(', ')}` : '')

  const bandViolations: string[] = []
  const bandDetails: string[] = []
  for (const stage of stages) {
    const solverClean =
      stage.solver.cleanWin && stage.solver.heroesAlive === stage.solver.heroesDeployed
    if (!solverClean) {
      bandViolations.push(`${stage.stageId}: solver failed clean win`)
    }
    let expectation: 'clean' | 'fail' | 'log'
    if (stage.curveBand === 'teaching') {
      expectation = 'clean'
    } else if (stage.curveBand === 'catharsis') {
      expectation = 'log'
    } else if (stage.curveBand === 'intermediate' && stage.stageIndex <= 4) {
      // Early intermediate stages (Pulse Shard & Gale Shift) are logged; only their solver is gated.
      expectation = 'log'
    } else {
      expectation = 'fail'
    }
    const honestClean = stage.honestOneStep.cleanWin
    if (expectation === 'clean' && !honestClean) {
      bandViolations.push(`${stage.stageId}: honest 1-step should clean-win`)
    } else if (expectation === 'fail' && honestClean) {
      bandViolations.push(`${stage.stageId}: honest 1-step must fail clean win`)
    }
    const status =
      expectation === 'clean'
        ? honestClean
          ? 'clean-win/pass'
          : 'clean-win/VIOLATION'
        : expectation === 'fail'
          ? !honestClean
            ? 'fail-clean-win/pass'
            : 'fail-clean-win/VIOLATION'
          : `logged(${honestClean ? 'clean-win' : 'not-clean'})`
    bandDetails.push(
      `${stage.stageIndex}:${stage.curveBand}=${status}${solverClean ? '' : '/solver-VIOLATION'}`
    )
  }

  return [
    {
      id: 'difficulty-nondecreasing',
      label: 'Difficulty score non-decreasing stage 0 → 9 (catharsis breather exempt)',
      pass: difficultyDrops.length === 0,
      detail: difficultyDetail
    },
    {
      id: 'honest-1step-band-gate',
      label:
        'Honest 1-step gate by curve band: teaching clean-wins; challenge/gambit fail clean win; intermediate after stage 4 fails; catharsis and stages 3–4 logged; solver clean-wins all 10 stages',
      pass: bandViolations.length === 0,
      detail:
        bandDetails.join(', ') +
        (bandViolations.length > 0 ? `; violations: ${bandViolations.join(', ')}` : '')
    }
  ]
}

export function runCampaignBenchmark(): CampaignBenchmarkReport {
  const stages: StageBenchmarkReport[] = []
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    stages.push(runCampaignStageBenchmark(stage))
  }
  return {
    stages,
    checks: evaluateCampaignCurveChecks(stages)
  }
}

function padRight(text: string, width: number): string {
  return text.length >= width ? text : text + ' '.repeat(width - text.length)
}

function formatOutcome(run: AgentRunResult): string {
  const tag = run.cleanWin
    ? 'clean'
    : run.phase === 'victory'
      ? 'win'
      : run.phase === 'defeat'
        ? 'defeat'
        : 'open'
  return `${tag} ${run.heroesAlive}/${run.heroesDeployed} T${run.turns}`
}

export async function runLiveJevCampaignStage(
  stage: ArenaCampaignStageSpec,
  options: { readonly token: string; readonly model?: string }
): Promise<LiveJevStageResult> {
  let arena = createArenaStateForCampaignStage(stage.stageId)
  const heroesDeployed = countAliveHeroes(arena)
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {
      arena = createArenaStateForCampaignStage(stage.stageId)
    },
    restartArena: () => {
      arena = createArenaStateForCampaignStage(stage.stageId)
    },
    onActed: () => {}
  })

  const transcript: LiveJevStepTranscript[] = []
  let totalLatencyMs = 0
  let reportedModel = options.model ?? 'jev-latest'
  let runError: string | undefined
  const maxLiveSteps = 28

  try {
    for (let step = 1; step <= maxLiveSteps && arena.phase === 'player' && arena.turn <= MAX_TURNS; step++) {
      const obs = agent.observe()
      if (!obs || !obs.ready || obs.options.length === 0) break

      const allowed = obs.options.filter((option) => isOptionAllowedForStage(option.id, stage))
      if (allowed.length === 0) break

      const turnBefore = arena.turn
      if (allowed.length === 1) {
        const only = allowed[0]
        const ok = await agent.act(only.id, {
          choice: only.id,
          provider: 'jev',
          model: reportedModel,
          confidence: 1,
          probabilities: { [only.id]: 1 },
          latencyMs: 0,
          cached: false
        })
        transcript.push({
          step,
          turn: turnBefore,
          choice: only.id,
          choiceLabel: only.label,
          confidence: 1,
          topProbability: 1,
          latencyMs: 0,
          optionCount: 1
        })
        if (ok === false) {
          runError = `Action rejected at step ${step}: ${only.id}`
          break
        }
        continue
      }

      const labels = allowed.map((o) => o.id)
      const criteria = Object.fromEntries(allowed.map((o) => [o.id, o.description]))
      const evidencePayload = obs.evidence.map((e) => ({ id: e.id, value: e.value }))

      const api = createDecisionApi({
        provider: 'jev',
        token: options.token,
        model: options.model,
        labels,
        rubric: obs.rubric,
        criteria,
        maxRequests: 1,
        maxRequestBytes: 32_768,
        maxResponseBytes: 32_768,
        timeoutMs: 20_000
      })

      const startedAt = Date.now()
      const detailed = await api.decideDetailed(
        { input: obs.state, evidence: evidencePayload },
        { useCache: false }
      )
      const stepLatency = detailed.latencyMs ?? Math.max(0, Date.now() - startedAt)
      totalLatencyMs += stepLatency
      if (detailed.model) reportedModel = detailed.model

      const chosen = allowed.find((o) => o.id === detailed.label)
      const ok = await agent.act(detailed.label, {
        choice: detailed.label,
        provider: 'jev',
        model: detailed.model,
        confidence: detailed.confidence,
        probabilities: detailed.probabilities,
        evidence: detailed.evidence,
        evidenceProbabilities: detailed.evidenceProbabilities,
        latencyMs: stepLatency,
        cached: detailed.cached
      })

      transcript.push({
        step,
        turn: turnBefore,
        choice: detailed.label,
        choiceLabel: chosen?.label ?? detailed.label,
        confidence: detailed.confidence ?? null,
        topProbability: detailed.probabilities?.[detailed.label] ?? null,
        latencyMs: stepLatency,
        optionCount: allowed.length
      })

      if (ok === false) {
        runError = `Action rejected at step ${step}: ${detailed.label}`
        break
      }
    }
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error)
  }

  const apiSteps = transcript.filter((t) => t.optionCount > 1).length
  return {
    stageIndex: stage.stageIndex,
    stageId: stage.stageId,
    title: stage.title,
    curveBand: stage.curveBand,
    model: reportedModel,
    run: buildAgentRunResult(arena, heroesDeployed, transcript.length),
    avgLatencyMs: apiSteps > 0 ? Math.round(totalLatencyMs / apiSteps) : 0,
    transcript,
    ...(runError ? { error: runError } : {})
  }
}

export function formatCampaignBenchmarkReport(report: CampaignBenchmarkReport): string {
  const lines: string[] = []
  const liveByStage = new Map(report.liveJev?.map((entry) => [entry.stageId, entry]) ?? [])
  const hasLiveJev = liveByStage.size > 0
  const header =
    padRight('#', 2) +
    padRight('Stage', 18) +
    padRight('Band', 14) +
    padRight('Heroes', 7) +
    padRight('Naive Greedy', 20) +
    padRight('Honest 1-Step', 20) +
    (hasLiveJev ? padRight('Live JEV', 26) : '') +
    padRight('Multi-Step Solver', 20) +
    padRight('Lines', 7) +
    padRight('Sens', 7) +
    padRight('Min', 5) +
    'Diff'
  lines.push('Crownshard Shard Campaign — 10-Stage Kishōtenketsu Pacing Benchmark')
  if (hasLiveJev && report.liveJev?.[0]) {
    lines.push(`Live JEV model: ${report.liveJev[0].model}`)
  }
  lines.push('')
  lines.push(header)
  lines.push('-'.repeat(header.length))
  for (const stage of report.stages) {
    const sensPct = `${Math.round(stage.orderSensitivity * 100)}%`
    const liveEntry = liveByStage.get(stage.stageId)
    const liveCol = hasLiveJev
      ? padRight(
          liveEntry
            ? `${formatOutcome(liveEntry.run)} (${liveEntry.run.steps}s)`
            : '-',
          26
        )
      : ''
    lines.push(
      padRight(String(stage.stageIndex), 2) +
        padRight(stage.stageId, 18) +
        padRight(stage.curveBand, 14) +
        padRight(String(stage.heroesDeployed), 7) +
        padRight(formatOutcome(stage.naive), 20) +
        padRight(formatOutcome(stage.honestOneStep), 20) +
        liveCol +
        padRight(formatOutcome(stage.solver), 20) +
        padRight(String(stage.distinctWinningLines), 7) +
        padRight(sensPct, 7) +
        padRight(String(stage.minSteps), 5) +
        String(stage.cognitiveDifficulty)
    )
  }
  lines.push('')
  lines.push('Curve checks:')
  for (const check of report.checks) {
    lines.push(`${check.pass ? 'PASS' : 'VIOLATION'}  ${check.id}: ${check.detail}`)
  }
  if (report.liveJev && report.liveJev.length > 0) {
    const cleanWins = report.liveJev.filter((entry) => entry.run.cleanWin).length
    const anyWins = report.liveJev.filter((entry) => entry.run.phase === 'victory').length
    lines.push('')
    lines.push(`Live JEV Summary -> Clean Wins: ${cleanWins}/${report.liveJev.length} | Any Victory: ${anyWins}/${report.liveJev.length}`)
    for (const entry of report.liveJev) {
      lines.push(`\n[${entry.stageIndex}: ${entry.title} (${entry.curveBand})] (${entry.model}, avg ${entry.avgLatencyMs}ms):`)
      for (const step of entry.transcript) {
        const probStr = step.topProbability !== null ? ` p=${step.topProbability.toFixed(2)}` : ''
        const confStr = step.confidence !== null ? ` conf=${step.confidence.toFixed(2)}` : ''
        lines.push(`  #${step.step} T${step.turn}: ${step.choiceLabel} (${step.choice})${probStr}${confStr} [${step.latencyMs}ms]`)
      }
      if (entry.error) {
        lines.push(`  Error: ${entry.error}`)
      }
    }
  }
  return lines.join('\n')
}

interface CliArgs {
  readonly json: boolean
  readonly liveJev: boolean
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  return {
    json: argv.includes('--json'),
    liveJev: argv.includes('--live-jev')
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2))
  const baseReport = runCampaignBenchmark()
  let report: CampaignBenchmarkReport = baseReport

  if (args.liveJev) {
    const envResolved = resolveDecisionEnv(process.env, process.cwd(), 'jev')
    if (!envResolved.configuredProviders.jev || !envResolved.token) {
      console.error('Note: --live-jev requested, but TYPESAFE_API_KEY / JEV_API_KEY is not configured.')
    } else {
      const liveJev: LiveJevStageResult[] = []
      for (const stage of ARENA_CAMPAIGN_STAGES) {
        liveJev.push(
          await runLiveJevCampaignStage(stage, {
            token: envResolved.token,
            model: envResolved.model
          })
        )
      }
      report = { ...baseReport, liveJev }
    }
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(formatCampaignBenchmarkReport(report))
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  await main()
}
