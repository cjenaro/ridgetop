import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_PRESETS,
  createArenaState,
  executeArenaAction,
  getArenaUnit,
  listLegalArenaActions,
  restartArena
} from '../examples/crownshard/crownshard/arena-sim.ts'
import {
  ARENA_CURVE_BANDS,
  ARENA_MIN_DISTINCT_WINNING_LINES,
  ARENA_SOLVER_BUDGETS,
  ARENA_STRATEGY_TAGS,
  blueprintFromPreset,
  blueprintLayoutHash,
  createArenaStateFromBlueprint,
  evaluateArenaBlueprint,
  generateCandidateBlueprint,
  mineCuratedLevels,
  parseBlueprint,
  serializeBlueprint
} from '../examples/crownshard/crownshard/arena-level-gen.ts'
import { ARENA_MIN_DISTINCT_WINNING_LINES as SIMULATION_MIN_DISTINCT_WINNING_LINES } from '../examples/crownshard/crownshard/simulation.ts'
import type {
  ArenaLevelBlueprint
} from '../examples/crownshard/crownshard/arena-level-gen.ts'
import { terrainWalkable } from '../examples/crownshard/crownshard/types.ts'
import type { BiomeId, TileTerrain } from '../examples/crownshard/crownshard/types.ts'

function makeFlatBlueprint(): ArenaLevelBlueprint {
  const terrain: TileTerrain[][] = Array.from({ length: 6 }, () => Array.from({ length: 7 }, () => 'stone'))
  const heights: number[][] = Array.from({ length: 6 }, () => Array.from({ length: 7 }, () => 0))
  return {
    id: 'test_flat',
    title: 'Test Flat',
    subtitle: 'Naive-beatable test board',
    biome: 'meadow',
    cols: 7,
    rows: 6,
    terrain,
    heights,
    heroes: [
      { key: 'aldric', col: 3, row: 4, facing: 'n' },
      { key: 'lyra', col: 2, row: 4, facing: 'n' },
      { key: 'vesper', col: 4, row: 4, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 2,
        beat: 1,
        col: 3,
        row: 2,
        facing: 'n',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 1,
        telegraphDir: 'n'
      },
      {
        id: 'enemy_2',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 2,
        beat: 2,
        col: 4,
        row: 2,
        facing: 'n',
        telegraphKind: 'line',
        telegraphTargetCol: 4,
        telegraphTargetRow: 1,
        telegraphDir: 'n'
      }
    ],
    shards: []
  }
}

function makeExhaustedBlueprint(): ArenaLevelBlueprint {
  const terrain: TileTerrain[][] = Array.from({ length: 6 }, () =>
    Array.from({ length: 7 }, () => 'void')
  )
  const heights: number[][] = Array.from({ length: 6 }, () =>
    Array.from({ length: 7 }, () => -1)
  )
  for (const col of [2, 3, 4]) {
    terrain[2][col] = 'stone'
    heights[2][col] = 0
  }
  return {
    id: 'test_exhausted',
    title: 'Test Exhausted',
    subtitle: 'Isolated hero falls to lethal melee beats',
    biome: 'meadow',
    cols: 7,
    rows: 6,
    terrain,
    heights,
    heroes: [{ key: 'aldric', col: 3, row: 2, facing: 'n' }],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 60,
        beat: 1,
        col: 2,
        row: 2,
        facing: 'e',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 2,
        telegraphDir: 'e'
      },
      {
        id: 'enemy_2',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 60,
        beat: 2,
        col: 4,
        row: 2,
        facing: 'w',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 2,
        telegraphDir: 'w'
      }
    ],
    shards: [],
    allowedCards: [],
    allowedSkillIndices: [],
    curveBand: 'teaching'
  }
}

function makeToughFlatBlueprint(): ArenaLevelBlueprint {
  const flat = makeFlatBlueprint()
  return {
    ...flat,
    id: 'test_tough_flat',
    title: 'Test Tough Flat',
    enemies: flat.enemies.map((enemy) => ({ ...enemy, hp: 60 }))
  }
}

function assertBlueprintStructure(bp: ArenaLevelBlueprint): void {
  assert.equal(bp.cols, 7)
  assert.equal(bp.rows, 6)
  assert.equal(bp.terrain.length, 6)
  assert.equal(bp.heights.length, 6)
  for (let row = 0; row < 6; row++) {
    assert.equal(bp.terrain[row].length, 7)
    assert.equal(bp.heights[row].length, 7)
    for (let col = 0; col < 7; col++) {
      const terrain = bp.terrain[row][col]
      const height = bp.heights[row][col]
      if (terrain === 'void') {
        assert.equal(height, -1)
      } else {
        assert.ok(height >= 0 && height <= 2, `height ${height} must be within 0..2`)
      }
    }
  }
  assert.ok(bp.heroes.length >= 2 && bp.heroes.length <= 3, 'generated board must have 2-3 heroes')
  assert.ok(bp.enemies.length >= 2 && bp.enemies.length <= 3, 'generated board must have 2-3 enemies')
  assert.ok(bp.shards.length >= 0 && bp.shards.length <= 3, 'generated board must have 0-3 shards')
  const beats = bp.enemies.map((enemy) => enemy.beat).sort((a, b) => a - b)
  assert.deepEqual(beats, bp.enemies.map((_enemy, index) => index + 1))
  for (const hero of bp.heroes) {
    assert.ok(hero.col >= 0 && hero.col < 7 && hero.row >= 0 && hero.row < 6)
    assert.equal(terrainWalkable(bp.terrain[hero.row][hero.col]), true)
  }
  for (const enemy of bp.enemies) {
    assert.ok(enemy.col >= 0 && enemy.col < 7 && enemy.row >= 0 && enemy.row < 6)
    assert.equal(terrainWalkable(bp.terrain[enemy.row][enemy.col]), true)
  }
  for (const shard of bp.shards) {
    assert.ok(shard.col >= 0 && shard.col < 7 && shard.row >= 0 && shard.row < 6)
    assert.equal(terrainWalkable(bp.terrain[shard.row][shard.col]), true)
  }
}

test('createArenaStateFromBlueprint matches createArenaState for Causeway and Prism Gambit', () => {
  const parityIndices: readonly (0 | 3)[] = [0, 3]
  for (const presetIndex of parityIndices) {
    const preset = ARENA_PRESETS[presetIndex]
    const blueprint = blueprintFromPreset(preset)
    const fromPreset = createArenaState(presetIndex)
    const fromBlueprint = createArenaStateFromBlueprint(blueprint)
    assert.deepEqual(fromBlueprint, fromPreset)
    assert.equal(fromBlueprint.presetId, preset.id)
    assert.equal(fromBlueprint.title, preset.title)
    assert.equal(fromBlueprint.subtitle, preset.subtitle)
    assert.equal(fromBlueprint.biome, preset.biome)
    assert.equal(fromBlueprint.cols, 7)
    assert.equal(fromBlueprint.rows, 6)
    assert.equal(fromBlueprint.units.length, 6)
    assert.equal(fromBlueprint.shards.length, preset.shards.length)

    // JSON round-trip preserves the blueprint exactly.
    const serialized = serializeBlueprint(blueprint)
    const parsed = parseBlueprint(serialized)
    assert.ok(parsed)
    assert.deepEqual(parsed, blueprint)
    assert.equal(serializeBlueprint(parsed), serialized)
    assert.equal(blueprintLayoutHash(parsed), blueprintLayoutHash(blueprint))
  }
})

test('createArenaStateFromBlueprint honors allowedCards/allowedSkillIndices and restarts with gating', () => {
  const base = blueprintFromPreset(ARENA_PRESETS[0])
  const restricted: ArenaLevelBlueprint = {
    ...base,
    allowedCards: ['prism_twist'],
    allowedSkillIndices: [0]
  }
  const state = createArenaStateFromBlueprint(restricted)
  assert.deepEqual([...state.allowedSkillIndices], [0])
  assert.deepEqual([...state.usableCardIds], ['prism_twist'])
  assert.equal(state.stageId, null)

  const legal = listLegalArenaActions(state)
  assert.equal(
    legal.some((item) => item.action.kind === 'skill' && item.action.skillIndex === 1),
    false
  )
  assert.equal(
    legal.some(
      (item) =>
        item.action.kind === 'card' && item.action.cardId !== 'prism_twist'
    ),
    false
  )

  const skillRes = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 1,
    col: 3,
    row: 2
  })
  const cardRes = executeArenaAction(state, {
    kind: 'card',
    cardId: 'gale_shift',
    col: 4,
    row: 4,
    dir: 'w'
  })
  assert.equal(skillRes.valid, false)
  assert.equal(cardRes.valid, false)

  state.perksByHero = { ...state.perksByHero, aldric: 'living_wall' }
  state.relicsByHero = { ...state.relicsByHero, aldric: 'wind_charm' }
  assert.equal(
    executeArenaAction(state, { kind: 'move', unitId: 'hero_aldric', col: 3, row: 4 }).valid,
    true
  )
  assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)
  restartArena(state)
  assert.deepEqual([...state.allowedSkillIndices], [0])
  assert.deepEqual([...state.usableCardIds], ['prism_twist'])
  assert.equal(state.perksByHero.aldric, 'living_wall')
  assert.equal(state.relicsByHero.aldric, 'wind_charm')
  assert.equal(state.turn, 1)
  assert.equal(getArenaUnit(state, 'hero_aldric')?.col, 3)
  assert.equal(getArenaUnit(state, 'hero_aldric')?.row, 3)
})

test('parseBlueprint rejects malformed or unsafe payloads', () => {
  assert.equal(parseBlueprint('not json'), null)
  assert.equal(parseBlueprint('null'), null)
  assert.equal(parseBlueprint('[]'), null)
  assert.equal(parseBlueprint(JSON.stringify({ id: 'x' })), null)

  const valid = blueprintFromPreset(ARENA_PRESETS[0])
  const badTerrain = { ...valid, terrain: valid.terrain.slice(0, 2) }
  assert.equal(parseBlueprint(JSON.stringify(badTerrain)), null)
  const badHero = { ...valid, heroes: [{ ...valid.heroes[0], col: 99 }] }
  assert.equal(parseBlueprint(JSON.stringify(badHero)), null)
  const badCard = { ...valid, allowedCards: ['not_a_card'] }
  assert.equal(parseBlueprint(JSON.stringify(badCard)), null)
  const badBand = { ...valid, curveBand: 'nightmare' }
  assert.equal(parseBlueprint(JSON.stringify(badBand)), null)
})

test('generateCandidateBlueprint is deterministic, valid, and biome-aware across seeds', () => {
  const a = generateCandidateBlueprint(42, { targetBand: 'gambit', biome: 'frost' })
  const b = generateCandidateBlueprint(42, { targetBand: 'gambit', biome: 'frost' })
  const c = generateCandidateBlueprint(43, { targetBand: 'gambit', biome: 'frost' })
  assert.deepEqual(a, b)
  assert.equal(serializeBlueprint(a), serializeBlueprint(b))
  assert.notEqual(serializeBlueprint(a), serializeBlueprint(c))
  assert.equal(a.biome, 'frost')
  assert.equal(a.curveBand, 'gambit')

  const biomes: readonly BiomeId[] = ['meadow', 'frost', 'volcano', 'crypt', 'throne']
  for (const band of ARENA_CURVE_BANDS) {
    for (const biome of biomes) {
      const bp = generateCandidateBlueprint(17, { targetBand: band, biome })
      assertBlueprintStructure(bp)
      assert.equal(bp.biome, biome)
      assert.equal(bp.curveBand, band)
      const parsed = parseBlueprint(serializeBlueprint(bp))
      assert.ok(parsed)
      assert.deepEqual(parsed, bp)
    }
  }

  // Seed variation produces distinct serialized blueprints.
  const seen = new Set<string>()
  for (let seed = 1; seed <= 8; seed++) {
    seen.add(serializeBlueprint(generateCandidateBlueprint(seed, { targetBand: 'teaching' })))
  }
  assert.ok(seen.size >= 2)
})

test('evaluateArenaBlueprint accepts Causeway and classifies Prism Gambit as a quiet order-sensitive gambit', () => {
  const causeway = evaluateArenaBlueprint(blueprintFromPreset(ARENA_PRESETS[0]))
  assert.equal(causeway.verdict, 'accept')
  assert.equal(causeway.solvableClean, true)
  assert.equal(causeway.solverOutcome, 'solved')
  assert.equal(causeway.difficultyMeasured, true)
  assert.equal(causeway.naiveWinsClean, false)
  assert.ok(causeway.distinctWinningLines >= ARENA_MIN_DISTINCT_WINNING_LINES)
  assert.ok(causeway.qualityScore >= 50)
  assert.ok(causeway.sampleWinningLine.length > 0)
  assert.ok(causeway.reasons.length > 0)

  const gambitBp = blueprintFromPreset(ARENA_PRESETS[3])
  const gambit = evaluateArenaBlueprint(gambitBp)
  assert.equal(gambit.verdict, 'accept')
  assert.equal(gambit.solvableClean, true)
  assert.equal(gambit.solverOutcome, 'solved')
  assert.equal(gambit.difficultyMeasured, true)
  assert.equal(gambit.naiveWinsClean, false)
  assert.equal(gambit.oneStepWinsClean, false, 'honest 1-step agent must fail cleanly on Prism Gambit')
  assert.equal(gambit.quietSetupRequired, true)
  assert.ok(gambit.orderSensitivity >= 0.5, `expected high order sensitivity, got ${gambit.orderSensitivity}`)
  assert.ok(gambit.strategiesTriggered.includes('quiet_gambit'))
  assert.equal(gambit.inferredBand, 'gambit')
  assert.ok(gambit.distinctWinningLines >= ARENA_MIN_DISTINCT_WINNING_LINES)
  assert.ok(gambit.sampleWinningLine.length > 0)
  assert.ok(gambit.cognitiveDifficulty > causeway.cognitiveDifficulty)
})

test('solver outcome distinguishes solved, exhausted, and search-limited', () => {
  const solved = evaluateArenaBlueprint(blueprintFromPreset(ARENA_PRESETS[0]))
  assert.equal(solved.solverOutcome, 'solved')
  assert.equal(solved.solvableClean, true)
  assert.equal(solved.difficultyMeasured, true)

  const exhausted = evaluateArenaBlueprint(makeExhaustedBlueprint())
  assert.equal(exhausted.solverOutcome, 'exhausted')
  assert.equal(exhausted.solvableClean, false)
  assert.equal(exhausted.difficultyMeasured, true)
  assert.equal(exhausted.inferredBand, 'teaching')
  assert.equal(exhausted.verdict, 'reject')
  assert.ok(exhausted.reasons.some((reason) => reason.startsWith('unsolvable')))

  const tough = makeToughFlatBlueprint()
  const nodeLimited = evaluateArenaBlueprint(tough, { maxNodes: 60 })
  assert.equal(nodeLimited.solverOutcome, 'search-limited')
  assert.equal(nodeLimited.solvableClean, false)
  assert.equal(nodeLimited.difficultyMeasured, false)
  assert.equal(nodeLimited.inferredBand, 'undetermined')
  assert.equal(nodeLimited.verdict, 'reject')
  assert.equal(nodeLimited.nodesExpanded, 60)
  assert.ok(nodeLimited.reasons.some((reason) => reason.startsWith('search-limited')))
  assert.ok(nodeLimited.reasons.some((reason) => reason.includes('60/60 nodes')))
  assert.equal(nodeLimited.reasons.some((reason) => reason.startsWith('unsolvable')), false)
  assert.equal(nodeLimited.reasons.some((reason) => reason.startsWith('off-target-band')), false)

  const turnLimited = evaluateArenaBlueprint(tough, { maxTurns: 1 })
  assert.equal(turnLimited.solverOutcome, 'search-limited')
  assert.equal(turnLimited.difficultyMeasured, false)
  assert.ok(turnLimited.reasons.some((reason) => reason.includes('turn budget')))
  assert.ok(turnLimited.reasons.some((reason) => reason.includes('/1 turns')))

  const defaultLimited = evaluateArenaBlueprint(tough)
  assert.equal(defaultLimited.solverOutcome, 'search-limited')
  assert.equal(defaultLimited.inferredBand, 'undetermined')
  assert.equal(defaultLimited.cognitiveDifficulty, 0)
})

test('solver budgets scale deeper by band and stay bounded', () => {
  let previousNodes = 0
  let previousTurns = 0
  let previousDepth = 0
  for (const band of ARENA_CURVE_BANDS) {
    const budget = ARENA_SOLVER_BUDGETS[band]
    assert.ok(budget.maxNodes > 0 && budget.maxNodes <= 2000)
    assert.ok(budget.maxTurns >= 2 && budget.maxTurns <= 6)
    assert.ok(budget.maxDepth >= 4 && budget.maxDepth <= 18)
    assert.ok(budget.maxNodes >= previousNodes)
    assert.ok(budget.maxTurns >= previousTurns)
    assert.ok(budget.maxDepth >= previousDepth)
    previousNodes = budget.maxNodes
    previousTurns = budget.maxTurns
    previousDepth = budget.maxDepth
  }
  assert.ok(ARENA_SOLVER_BUDGETS.gambit.maxNodes > ARENA_SOLVER_BUDGETS.teaching.maxNodes)
  assert.ok(ARENA_SOLVER_BUDGETS.gambit.maxTurns > ARENA_SOLVER_BUDGETS.teaching.maxTurns)
})

test('evaluateArenaBlueprint rejects naive-beatable, unsolvable, off-target-band, and search-limited boards', () => {
  const flat = makeFlatBlueprint()
  const flatEval = evaluateArenaBlueprint(flat)
  assert.equal(flatEval.naiveWinsClean, true)
  assert.equal(flatEval.verdict, 'reject')
  assert.ok(flatEval.reasons.some((reason) => reason.startsWith('naive-beatable')))

  const exhaustedEval = evaluateArenaBlueprint(makeExhaustedBlueprint())
  assert.equal(exhaustedEval.solvableClean, false)
  assert.equal(exhaustedEval.solverOutcome, 'exhausted')
  assert.equal(exhaustedEval.verdict, 'reject')
  assert.ok(exhaustedEval.reasons.some((reason) => reason.startsWith('unsolvable')))

  const limitedEval = evaluateArenaBlueprint(makeToughFlatBlueprint(), { maxNodes: 60 })
  assert.equal(limitedEval.solvableClean, false)
  assert.equal(limitedEval.solverOutcome, 'search-limited')
  assert.equal(limitedEval.inferredBand, 'undetermined')
  assert.equal(limitedEval.difficultyMeasured, false)
  assert.equal(limitedEval.verdict, 'reject')
  assert.ok(limitedEval.reasons.some((reason) => reason.startsWith('search-limited')))

  const offBand: ArenaLevelBlueprint = { ...blueprintFromPreset(ARENA_PRESETS[3]), curveBand: 'teaching' }
  const offBandEval = evaluateArenaBlueprint(offBand)
  assert.equal(offBandEval.solverOutcome, 'solved')
  assert.equal(offBandEval.verdict, 'reject')
  assert.ok(offBandEval.reasons.some((reason) => reason.startsWith('off-target-band')))
})

test('minimum solution breadth is exported through both facades and rejects a 2-line level', () => {
  assert.equal(ARENA_MIN_DISTINCT_WINNING_LINES, 3)
  assert.equal(SIMULATION_MIN_DISTINCT_WINNING_LINES, ARENA_MIN_DISTINCT_WINNING_LINES)

  const blueprint = generateCandidateBlueprint(1549107675, { targetBand: 'intermediate' })
  const evaluation = evaluateArenaBlueprint(blueprint, { targetBand: 'intermediate' })
  assert.equal(evaluation.solverOutcome, 'solved')
  assert.equal(evaluation.solvableClean, true)
  assert.equal(evaluation.distinctWinningLines, 2)
  assert.equal(evaluation.verdict, 'reject')
  const brittleReason = evaluation.reasons.find((reason) => reason.startsWith('brittle:'))
  assert.ok(brittleReason, 'expected a brittle reason for a 2-line level')
  assert.ok(brittleReason.includes('only 2'))
  assert.ok(brittleReason.includes(`minimum ${ARENA_MIN_DISTINCT_WINNING_LINES}`))
})

test('ARENA_STRATEGY_TAGS exposes all six strategy tags', () => {
  assert.deepEqual(ARENA_STRATEGY_TAGS, [
    'cliff_push',
    'prism_refract_ff',
    'pulse_domino',
    'meteor_scatter',
    'swap_rescue',
    'quiet_gambit'
  ])
})

test('mineCuratedLevels filters candidates, deduplicates, and returns verified accepted levels', () => {
  const result = mineCuratedLevels({ seed: 7, candidateCount: 16 })
  assert.equal(result.stats.generated, 16)
  assert.equal(result.accepted.length + result.rejectedCount, 16)
  assert.equal(result.rejectedCount, 16 - result.accepted.length)
  assert.equal(result.stats.undetermined, result.undeterminedCount)
  assert.equal(result.stats.rejectedForReason, result.rejectedForReasonCount)
  assert.equal(
    result.accepted.length +
      result.undeterminedCount +
      result.rejectedForReasonCount +
      result.stats.duplicates,
    16
  )
  assert.ok(result.accepted.length > 0, 'expected at least one curated level')

  let previousQuality = Infinity
  for (const entry of result.accepted) {
    assert.equal(entry.evaluation.verdict, 'accept')
    assert.equal(entry.evaluation.solvableClean, true)
    assert.equal(entry.evaluation.naiveWinsClean, false)
    assert.ok(entry.evaluation.distinctWinningLines >= ARENA_MIN_DISTINCT_WINNING_LINES)
    assert.ok(entry.evaluation.sampleWinningLine.length > 0)
    assert.ok(entry.evaluation.qualityScore <= previousQuality, 'accepted levels must be sorted by quality')
    previousQuality = entry.evaluation.qualityScore
    assertBlueprintStructure(entry.blueprint)
    const roundTripped = parseBlueprint(serializeBlueprint(entry.blueprint))
    assert.ok(roundTripped)
    assert.deepEqual(roundTripped, entry.blueprint)
    // Recreating a playable ArenaState from every curated blueprint must succeed.
    const state = createArenaStateFromBlueprint(entry.blueprint)
    assert.equal(state.phase, 'player')
    assert.equal(state.units.filter((unit) => unit.team === 'ally').length, entry.blueprint.heroes.length)
  }
  assert.ok(result.stats.accepted === result.accepted.length)
  assert.ok(result.stats.acceptRate > 0 && result.stats.acceptRate <= 1)

  const again = mineCuratedLevels({ seed: 7, candidateCount: 16 })
  assert.deepEqual(
    again.accepted.map((entry) => entry.blueprint.id),
    result.accepted.map((entry) => entry.blueprint.id)
  )
})

test('mineCuratedLevels supports every curve band and strategy tag filter', () => {
  for (const band of ARENA_CURVE_BANDS) {
    const result = mineCuratedLevels({ seed: 7, candidateCount: 24, targetBand: band })
    assert.ok(result.accepted.length > 0, `expected accepted levels for band ${band}`)
    assert.ok(
      result.stats.duplicates <= 5,
      `expected at most 5 duplicates for band ${band}, got ${result.stats.duplicates}`
    )
    const triggeredTags = new Set(
      result.accepted.flatMap((entry) => entry.evaluation.strategiesTriggered)
    )
    assert.ok(
      triggeredTags.size >= 4,
      `expected diverse strategy coverage for band ${band}, got ${[...triggeredTags].join(',')}`
    )
    for (const entry of result.accepted) {
      assert.equal(entry.evaluation.inferredBand, band)
      assert.equal(entry.blueprint.curveBand, band)
      assert.ok(
        entry.evaluation.distinctWinningLines >= ARENA_MIN_DISTINCT_WINNING_LINES,
        `accepted level for band ${band} must have at least ${ARENA_MIN_DISTINCT_WINNING_LINES} lines`
      )
    }
  }

  for (const tag of ARENA_STRATEGY_TAGS) {
    const result = mineCuratedLevels({
      seed: 11,
      candidateCount: 16,
      targetStrategies: [tag]
    })
    assert.ok(result.accepted.length > 0, `expected accepted levels for strategy ${tag}`)
    assert.ok(
      result.accepted.some((entry) => entry.evaluation.strategiesTriggered.includes(tag)),
      `expected verified candidate to trigger strategy ${tag}`
    )
  }
})

test('mineCuratedLevels separates undetermined candidates from stated rejections', () => {
  const result = mineCuratedLevels({ seed: 7, candidateCount: 24, targetBand: 'intermediate' })
  assert.ok(result.undeterminedCount > 0, 'expected some search-limited candidates to be undetermined')
  assert.ok(result.rejectedForReasonCount > 0, 'expected some candidates rejected for stated reasons')
  assert.equal(
    result.stats.accepted + result.stats.undetermined + result.stats.rejectedForReason + result.stats.duplicates,
    result.stats.generated
  )
})

test('evaluateArenaBlueprint stays within the scaled solver budgets and fast target after warmup', () => {
  // Warm up the JIT so this measures steady-state evaluator cost.
  evaluateArenaBlueprint(blueprintFromPreset(ARENA_PRESETS[0]))

  let totalMs = 0
  const samples = 6
  const maxNodes = ARENA_SOLVER_BUDGETS.gambit.maxNodes
  for (let i = 0; i < samples; i++) {
    const bp = generateCandidateBlueprint(100 + i * 37, { targetBand: 'gambit' })
    const t0 = performance.now()
    const ev = evaluateArenaBlueprint(bp)
    totalMs += performance.now() - t0
    assert.ok(ev.nodesExpanded <= maxNodes)
    assert.ok(
      ev.solverOutcome === 'solved' ||
        ev.solverOutcome === 'exhausted' ||
        ev.solverOutcome === 'search-limited'
    )
  }
  const avgMs = totalMs / samples
  assert.ok(avgMs < 40, `expected average evaluation < 40ms, got ${avgMs.toFixed(2)}ms`)
})
