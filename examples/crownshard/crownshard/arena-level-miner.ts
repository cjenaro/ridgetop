import type { BiomeId } from './types.ts'
import type { ArenaCurveBand, ArenaStrategyTag } from './arena-level-blueprint.ts'
import { generateCandidateBlueprint } from './arena-level-generator.ts'
import { evaluateArenaBlueprint } from './arena-level-evaluator.ts'
import type { ArenaEvaluation } from './arena-level-evaluator.ts'
import type { ArenaLevelBlueprint } from './arena-level-blueprint.ts'

// ============================================================================
// Batch Miner & Filter
// ============================================================================

export interface MineCuratedLevelsOptions {
  readonly seed?: number
  readonly candidateCount?: number
  readonly targetBand?: ArenaCurveBand
  readonly targetStrategies?: readonly ArenaStrategyTag[]
  readonly biome?: BiomeId
  readonly maxNodes?: number
  readonly maxTurns?: number
  readonly maxDepth?: number
}

export interface MinedLevelEntry {
  readonly blueprint: ArenaLevelBlueprint
  readonly evaluation: ArenaEvaluation
}

export interface MineCuratedLevelsStats {
  readonly generated: number
  readonly accepted: number
  readonly rejected: number
  readonly undetermined: number
  readonly rejectedForReason: number
  readonly duplicates: number
  readonly acceptRate: number
  readonly averageQuality: number
  readonly averageDifficulty: number
  readonly byBand: Readonly<Record<ArenaCurveBand, number>>
  readonly byStrategy: Readonly<Record<ArenaStrategyTag, number>>
}

export interface MineCuratedLevelsResult {
  readonly accepted: readonly MinedLevelEntry[]
  readonly rejectedCount: number
  readonly undeterminedCount: number
  readonly rejectedForReasonCount: number
  readonly stats: MineCuratedLevelsStats
}

export function mineCuratedLevels(opts: MineCuratedLevelsOptions = {}): MineCuratedLevelsResult {
  const seed = Math.floor(Number.isFinite(opts.seed ?? 1) ? (opts.seed ?? 1) : 1) >>> 0
  const candidateCount = Math.max(1, Math.floor(opts.candidateCount ?? 24))
  const maxNodes = opts.maxNodes
  const maxTurns = opts.maxTurns
  const maxDepth = opts.maxDepth

  const accepted: MinedLevelEntry[] = []
  const seenKeys = new Set<string>()
  let duplicates = 0
  let rejected = 0
  let undetermined = 0
  let rejectedForReason = 0
  let qualitySum = 0
  let difficultySum = 0

  const byBand: Record<ArenaCurveBand, number> = {
    teaching: 0,
    intermediate: 0,
    challenge: 0,
    catharsis: 0,
    gambit: 0
  }
  const byStrategy: Record<ArenaStrategyTag, number> = {
    cliff_push: 0,
    prism_refract_ff: 0,
    pulse_domino: 0,
    meteor_scatter: 0,
    swap_rescue: 0,
    quiet_gambit: 0
  }

  for (let i = 0; i < candidateCount; i++) {
    const candidateSeed = (seed + Math.imul(i, 2654435761)) >>> 0
    const blueprint = generateCandidateBlueprint(candidateSeed, {
      ...(opts.biome ? { biome: opts.biome } : {}),
      ...(opts.targetBand ? { targetBand: opts.targetBand } : {}),
      ...(opts.targetStrategies ? { targetStrategies: opts.targetStrategies } : {})
    })
    const evaluation = evaluateArenaBlueprint(blueprint, {
      ...(opts.targetBand ? { targetBand: opts.targetBand } : {}),
      ...(maxNodes !== undefined ? { maxNodes } : {}),
      ...(maxTurns !== undefined ? { maxTurns } : {}),
      ...(maxDepth !== undefined ? { maxDepth } : {})
    })
    if (evaluation.verdict !== 'accept') {
      rejected += 1
      if (evaluation.solverOutcome === 'search-limited') {
        undetermined += 1
      } else {
        rejectedForReason += 1
      }
      continue
    }
    const dedupeKey = `${evaluation.layoutHash}:${evaluation.strategySignature}`
    if (seenKeys.has(dedupeKey)) {
      duplicates += 1
      rejected += 1
      continue
    }
    seenKeys.add(dedupeKey)
    accepted.push({ blueprint, evaluation })
    qualitySum += evaluation.qualityScore
    difficultySum += evaluation.cognitiveDifficulty
    if (evaluation.inferredBand !== 'undetermined') {
      byBand[evaluation.inferredBand] += 1
    }
    for (const tag of evaluation.strategiesTriggered) byStrategy[tag] += 1
  }

  accepted.sort((a, b) => {
    if (b.evaluation.qualityScore !== a.evaluation.qualityScore) {
      return b.evaluation.qualityScore - a.evaluation.qualityScore
    }
    return b.evaluation.cognitiveDifficulty - a.evaluation.cognitiveDifficulty
  })

  const acceptedCount = accepted.length
  const stats: MineCuratedLevelsStats = {
    generated: candidateCount,
    accepted: acceptedCount,
    rejected,
    undetermined,
    rejectedForReason,
    duplicates,
    acceptRate: candidateCount > 0 ? acceptedCount / candidateCount : 0,
    averageQuality: acceptedCount > 0 ? Math.round(qualitySum / acceptedCount) : 0,
    averageDifficulty: acceptedCount > 0 ? Math.round(difficultySum / acceptedCount) : 0,
    byBand,
    byStrategy
  }

  return {
    accepted,
    rejectedCount: rejected,
    undeterminedCount: undetermined,
    rejectedForReasonCount: rejectedForReason,
    stats
  }
}
