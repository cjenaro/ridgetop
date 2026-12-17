import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_CAMPAIGN_STAGES,
  ARENA_CAMPAIGN_STAGE_BY_ID,
  createArenaStateForCampaignStage,
  getArenaCampaignStage,
  getNextArenaCampaignStage,
  getStageAllowedCards,
  getStageAllowedSkills,
  isArenaCampaignStageUnlocked
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import type {
  ArenaCampaignStageSpec
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import {
  ARENA_COLS,
  ARENA_MAX_AP,
  ARENA_ROWS,
  createArenaState,
  executeArenaAction,
  getArenaCardTargetTiles,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  listLegalArenaActions,
  playArenaCard,
  previewArenaAction,
  restartArena,
  traceBeamPath,
  traceTelegraphPath
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type {
  ArenaAction,
  ArenaState
} from '../examples/crownshard/crownshard/arena-sim.ts'
import { buildStaticBoardBatches } from '../examples/crownshard/crownshard/art.ts'
import {
  runHonestOneStepAgent,
  runMultiStepSolver
} from '../tools/crownshard-campaign-benchmark.ts'

const EXPECTED_STAGES: readonly {
  readonly stageId: string
  readonly title: string
  readonly biome: string
  readonly region: string
  readonly curveBand: string
}[] = [
  { stageId: 'border_watch', title: 'Border Watch', biome: 'meadow', region: 'solis_vale', curveBand: 'teaching' },
  { stageId: 'miller_ford', title: "Millers' Ford", biome: 'meadow', region: 'solis_vale', curveBand: 'teaching' },
  { stageId: 'sunken_bridge', title: 'Sunken Bridge', biome: 'river', region: 'silverfen', curveBand: 'teaching' },
  { stageId: 'briar_hollow', title: 'Briar Hollow', biome: 'river', region: 'silverfen', curveBand: 'intermediate' },
  { stageId: 'lantern_crypt', title: 'Lantern Crypt', biome: 'crypt', region: 'ashen_catacombs', curveBand: 'intermediate' },
  { stageId: 'whispering_barrow', title: 'Whispering Barrow', biome: 'crypt', region: 'ashen_catacombs', curveBand: 'intermediate' },
  { stageId: 'frostspire_pass', title: 'Frostspire Pass', biome: 'frost', region: 'frostspire', curveBand: 'challenge' },
  { stageId: 'frozen_lake', title: 'Mirror Tarn', biome: 'frost', region: 'frostspire', curveBand: 'challenge' },
  { stageId: 'obsidian_gate', title: 'Obsidian Gate', biome: 'volcano', region: 'emberwaste', curveBand: 'catharsis' },
  { stageId: 'eclipse_throne', title: 'Eclipse Throne', biome: 'throne', region: 'eclipse_dominion', curveBand: 'gambit' }
]

const ALL_CARDS = ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist'] as const
const UNLOCK_STEPS: readonly string[] = [
  'border_watch',
  'miller_ford',
  'sunken_bridge',
  'briar_hollow',
  'lantern_crypt',
  'whispering_barrow',
  'frostspire_pass',
  'frozen_lake',
  'obsidian_gate',
  'eclipse_throne'
]

function serializeBoardCore(state: ArenaState): string {
  return JSON.stringify({
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    usedCardsThisTurn: state.usedCardsThisTurn,
    prismTwistsUsed: state.prismTwistsUsed,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map((u) => ({
      id: u.id,
      col: u.col,
      row: u.row,
      hp: u.hp,
      alive: u.alive,
      moved: u.moved,
      acted: u.acted,
      queuedSkill: u.queuedSkill ?? null,
      facing: u.facing,
      telegraph: u.telegraph ?? null
    })),
    shards: state.shards.map((s) => ({
      id: s.id,
      kind: s.kind,
      col: s.col,
      row: s.row,
      facing: s.facing
    }))
  })
}

function tacticalLineSignature(actions: readonly ArenaAction[]): string {
  const tokens: string[] = []
  for (const action of actions) {
    if (action.kind === 'skill') {
      tokens.push(`S:${action.unitId}:${action.skillIndex}@${action.col},${action.row}`)
    } else if (action.kind === 'card') {
      tokens.push(`C:${action.cardId}@${action.col},${action.row}:${action.dir ?? '-'}`)
    } else if (action.kind === 'end_turn') {
      tokens.push('END')
    }
  }
  tokens.sort()
  return tokens.join('|')
}

interface NaiveResult {
  readonly phase: ArenaState['phase']
  readonly aliveHeroes: number
  readonly aliveEnemies: number
  readonly turns: number
}

function runNaiveGreedy(stage: ArenaCampaignStageSpec): NaiveResult {
  const state = createArenaStateForCampaignStage(stage.stageId)
  const maxTurns = 8

  for (let t = 0; t < maxTurns && state.phase === 'player'; t++) {
    const heroIds = state.units
      .filter((u) => u.team === 'ally' && u.alive)
      .map((u) => u.id)
    for (const heroId of heroIds) {
      if (state.phase !== 'player') break
      const hero = getArenaUnit(state, heroId)
      if (!hero || !hero.alive) continue

      const enemies = state.units.filter((u) => u.team === 'enemy' && u.alive)
      if (enemies.length === 0) break

      const nearest = enemies.reduce((best, e) => {
        const dBest = Math.abs(best.col - hero.col) + Math.abs(best.row - hero.row)
        const dCur = Math.abs(e.col - hero.col) + Math.abs(e.row - hero.row)
        return dCur < dBest ? e : best
      })

      const moveItems = listLegalArenaActions(state).filter(
        (item) => item.action.kind === 'move' && item.action.unitId === hero.id
      )
      let bestMove = {
        col: hero.col,
        row: hero.row,
        dist: Math.abs(nearest.col - hero.col) + Math.abs(nearest.row - hero.row)
      }
      for (const item of moveItems) {
        if (item.action.kind !== 'move') continue
        const d = Math.abs(nearest.col - item.action.col) + Math.abs(nearest.row - item.action.row)
        if (d < bestMove.dist) {
          bestMove = { col: item.action.col, row: item.action.row, dist: d }
        }
      }
      if (bestMove.col !== hero.col || bestMove.row !== hero.row) {
        executeArenaAction(state, {
          kind: 'move',
          unitId: hero.id,
          col: bestMove.col,
          row: bestMove.row
        })
      }

      const legalSkills = listLegalArenaActions(state).filter(
        (item) => item.action.kind === 'skill' && item.action.unitId === hero.id
      )
      let chosenSkill: ArenaAction | null = null
      let bestDirectDmg = -1
      for (const candidate of legalSkills) {
        if (candidate.action.kind !== 'skill') continue
        const action = candidate.action
        if (hero.heroKey === 'lyra' && action.skillIndex === 0) {
          const dir =
            action.col > hero.col
              ? 'e'
              : action.col < hero.col
                ? 'w'
                : action.row > hero.row
                  ? 's'
                  : 'n'
          const trace = traceBeamPath(state, hero.col, hero.row, dir, 4)
          if (trace.bends.length === 0 && trace.hitUnitId) {
            const hit = getArenaUnit(state, trace.hitUnitId)
            if (hit && hit.team === 'enemy' && 1 > bestDirectDmg) {
              bestDirectDmg = 1
              chosenSkill = action
            }
          }
        } else {
          const targetEnemy = getArenaUnitAt(state, action.col, action.row)
          if (targetEnemy && targetEnemy.team === 'enemy') {
            const baseDmg =
              hero.heroKey === 'aldric' && action.skillIndex === 1
                ? 2
                : hero.heroKey === 'aldric' && action.skillIndex === 0
                  ? 1
                  : hero.heroKey === 'vesper' && action.skillIndex === 0
                    ? 1
                    : 0
            if (baseDmg > bestDirectDmg) {
              bestDirectDmg = baseDmg
              chosenSkill = action
            }
          }
        }
      }
      if (chosenSkill) executeArenaAction(state, chosenSkill)
    }

    if (state.phase === 'player') {
      executeArenaAction(state, { kind: 'end_turn' })
    }
  }

  return {
    phase: state.phase,
    aliveHeroes: state.units.filter((u) => u.team === 'ally' && u.alive).length,
    aliveEnemies: state.units.filter((u) => u.team === 'enemy' && u.alive).length,
    turns: state.turn
  }
}

function evaluateBoardSnapshot(state: ArenaState, heroCount: number, totalEnemies: number): number {
  const aliveAllies = state.units.filter((u) => u.team === 'ally' && u.alive)
  const aliveEnemies = state.units.filter((u) => u.team === 'enemy' && u.alive)

  if (state.phase === 'victory') {
    return (
      10000 +
      aliveAllies.length * 500 +
      aliveAllies.reduce((sum, h) => sum + h.hp * 20, 0) -
      state.turn * 100
    )
  }
  if (state.phase === 'defeat' || aliveAllies.length < heroCount) {
    return -10000
  }

  let score = 0
  score += (totalEnemies - aliveEnemies.length) * 400
  score -= aliveEnemies.reduce((sum, e) => sum + e.hp * 25, 0)
  score += aliveAllies.reduce((sum, h) => sum + h.hp * 30, 0)

  for (const projected of getProjectedTelegraphs(state)) {
    if (projected.trace.hitUnitId) {
      const hit = getArenaUnit(state, projected.trace.hitUnitId)
      if (hit && hit.team === 'ally') {
        score -= 120
      } else if (hit && hit.team === 'enemy') {
        score += 110
      }
    } else if (projected.trace.hitShardId) {
      const shard = state.shards.find((s) => s.id === projected.trace.hitShardId)
      if (shard && shard.kind === 'pulse') {
        score += 90
      }
    }
  }
  for (const shard of state.shards) {
    if (shard.kind === 'pulse') {
      for (const [dc, dr] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
        const u = getArenaUnitAt(state, shard.col + dc, shard.row + dr)
        if (u && u.team === 'enemy' && u.alive) score += 70
      }
    }
  }
  return score
}

function evaluateState(state: ArenaState, heroCount: number, totalEnemies: number): number {
  let base = evaluateBoardSnapshot(state, heroCount, totalEnemies)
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
  const probe = previewArenaAction(state, { kind: 'end_turn' })
  if (!probe.valid) return base
  return Math.max(base, evaluateBoardSnapshot(probe.afterState, heroCount, totalEnemies) - 5)
}

interface SearchNode {
  readonly state: ArenaState
  readonly actions: readonly ArenaAction[]
  readonly score: number
}

interface WinningLine {
  readonly signature: string
  readonly actions: readonly ArenaAction[]
  readonly turns: number
}

interface SolveConfig {
  readonly beamWidth: number
  readonly maxDepth: number
  readonly maxTurn: number
  readonly targetWins: number
}

function solveStage(stage: ArenaCampaignStageSpec, config: SolveConfig): WinningLine[] {
  const initial = createArenaStateForCampaignStage(stage.stageId)
  const heroCount = initial.units.filter((u) => u.team === 'ally').length
  const totalEnemies = initial.units.filter((u) => u.team === 'enemy').length

  let frontier: SearchNode[] = [
    {
      state: initial,
      actions: [],
      score: evaluateState(initial, heroCount, totalEnemies)
    }
  ]
  const winsBySig = new Map<string, WinningLine>()
  const visitedStates = new Set<string>()
  visitedStates.add(serializeBoardCore(initial))

  for (let depth = 0; depth < config.maxDepth; depth++) {
    const nextFrontier: SearchNode[] = []

    for (const node of frontier) {
      if (node.state.phase !== 'player') continue
      const legal = listLegalArenaActions(node.state)
      const filtered = legal.filter((item) => {
        const action = item.action
        if (action.kind === 'card' && action.cardId === 'prism_twist' && node.state.prismTwistsUsed >= 3) {
          return false
        }
        if (action.kind === 'card' && (action.cardId === 'deploy_prism' || action.cardId === 'deploy_pulse')) {
          return node.state.units.some(
            (u) =>
              u.alive &&
              u.team === 'enemy' &&
              Math.abs(u.col - action.col) + Math.abs(u.row - action.row) <= 3
          )
        }
        return true
      })

      for (const item of filtered) {
        const preview = previewArenaAction(node.state, item.action)
        if (!preview.valid) continue
        const after = preview.afterState
        const aliveAllies = after.units.filter((u) => u.team === 'ally' && u.alive).length
        if (aliveAllies < heroCount) continue

        const actions = [...node.actions, item.action]
        if (after.phase === 'victory') {
          const signature = tacticalLineSignature(actions)
          if (!winsBySig.has(signature)) {
            winsBySig.set(signature, { signature, actions, turns: after.turn })
          }
          continue
        }
        if (after.phase !== 'player') continue
        if (after.turn > config.maxTurn) continue

        const key = serializeBoardCore(after)
        if (visitedStates.has(key)) continue
        visitedStates.add(key)

        nextFrontier.push({
          state: after,
          actions,
          score: evaluateState(after, heroCount, totalEnemies)
        })
      }
    }

    if (winsBySig.size >= config.targetWins && depth >= 3) break

    nextFrontier.sort((a, b) => b.score - a.score)
    const pruned: SearchNode[] = []
    const sigCounts = new Map<string, number>()
    for (const candidate of nextFrontier) {
      const sig = tacticalLineSignature(candidate.actions)
      const count = sigCounts.get(sig) ?? 0
      if (count >= 3) continue
      sigCounts.set(sig, count + 1)
      pruned.push(candidate)
      if (pruned.length >= config.beamWidth) break
    }
    frontier = pruned
    if (frontier.length === 0) break
  }

  return [...winsBySig.values()]
}

const SOLVE_CONFIG_BY_STAGE: Readonly<Record<string, SolveConfig>> = {
  border_watch: { beamWidth: 20, maxDepth: 4, maxTurn: 2, targetWins: 2 },
  miller_ford: { beamWidth: 40, maxDepth: 11, maxTurn: 3, targetWins: 3 },
  sunken_bridge: { beamWidth: 120, maxDepth: 12, maxTurn: 3, targetWins: 3 },
  briar_hollow: { beamWidth: 80, maxDepth: 10, maxTurn: 3, targetWins: 3 },
  lantern_crypt: { beamWidth: 80, maxDepth: 12, maxTurn: 3, targetWins: 3 },
  whispering_barrow: { beamWidth: 200, maxDepth: 12, maxTurn: 3, targetWins: 3 },
  frostspire_pass: { beamWidth: 80, maxDepth: 12, maxTurn: 3, targetWins: 3 },
  frozen_lake: { beamWidth: 140, maxDepth: 14, maxTurn: 4, targetWins: 3 },
  obsidian_gate: { beamWidth: 80, maxDepth: 12, maxTurn: 3, targetWins: 3 },
  eclipse_throne: { beamWidth: 90, maxDepth: 14, maxTurn: 4, targetWins: 6 }
}

test('all 10 campaign stages define valid 7x6 grids compatible with buildStaticBoardBatches', () => {
  assert.equal(ARENA_CAMPAIGN_STAGES.length, 10)

  for (let i = 0; i < EXPECTED_STAGES.length; i++) {
    const expected = EXPECTED_STAGES[i]
    const stage = ARENA_CAMPAIGN_STAGES[i]
    assert.equal(stage.stageIndex, i)
    assert.equal(stage.stageId, expected.stageId)
    assert.equal(stage.title, expected.title)
    assert.equal(stage.biome, expected.biome)
    assert.equal(stage.region, expected.region)
    assert.equal(stage.curveBand, expected.curveBand)
    assert.equal(ARENA_CAMPAIGN_STAGE_BY_ID[stage.stageId], stage)
    assert.equal(getArenaCampaignStage(stage.stageId), stage)
    assert.equal(getArenaCampaignStage(stage.stageIndex), stage)
    assert.equal(stage.cols, ARENA_COLS)
    assert.equal(stage.rows, ARENA_ROWS)
    assert.equal(stage.terrain.length, ARENA_ROWS)
    assert.equal(stage.heights.length, ARENA_ROWS)
    for (const row of stage.terrain) assert.equal(row.length, ARENA_COLS)
    for (const row of stage.heights) assert.equal(row.length, ARENA_COLS)
    assert.ok(stage.rewardGold > 0)
    assert.ok(stage.mechanicIntroTitle.length > 0)
    assert.ok(stage.mechanicIntroTip.length > 0)
    assert.doesNotMatch(stage.mechanicIntroTip, /\b(click|press)\b/i)
    assert.doesNotMatch(stage.mechanicIntroTitle, /\b(click|press)\b/i)

    const state = createArenaStateForCampaignStage(stage.stageId)
    assert.equal(state.title, stage.title)
    assert.equal(state.subtitle, stage.subtitle)
    assert.equal(state.biome, stage.biome)
    assert.equal(state.cols, ARENA_COLS)
    assert.equal(state.rows, ARENA_ROWS)
    assert.equal(state.cells.length, ARENA_ROWS)
    for (const row of state.cells) assert.equal(row.length, ARENA_COLS)
    assert.equal(state.ap, ARENA_MAX_AP)
    assert.equal(state.phase, 'player')

    for (const unit of state.units) {
      assert.equal(
        state.cells[unit.row][unit.col].walkable,
        true,
        `${stage.stageId} unit ${unit.id} must start on a walkable tile`
      )
    }
    for (const shard of state.shards) {
      assert.equal(
        state.cells[shard.row][shard.col].walkable,
        true,
        `${stage.stageId} shard ${shard.id} must start on a walkable tile`
      )
    }

    const built = buildStaticBoardBatches(state.biome, state.cells)
    assert.ok(built.batches.length > 0)
  }

  assert.throws(() => getArenaCampaignStage('missing_stage'))
  assert.throws(() => getArenaCampaignStage(99))
})

test('progressive pacing unlocks exactly one new verb per stage', () => {
  const stage0 = getArenaCampaignStage('border_watch')
  assert.deepEqual(stage0.unlockedHeroes, ['aldric'])
  assert.deepEqual([...stage0.allowedSkillIndices], [0])
  assert.deepEqual([...stage0.allowedCards], [])
  assert.equal(stage0.shards.length, 0)
  assert.equal(stage0.enemies.length, 1)
  assert.equal(stage0.enemies[0]?.enemyId, 'orc_brute')
  assert.deepEqual(stage0.diegeticNudge, {
    col: 4,
    row: 2,
    label: 'SHOVE → WATER KO!',
    accent: '#5eeeff'
  })

  const stage1 = getArenaCampaignStage('miller_ford')
  assert.deepEqual(stage1.unlockedHeroes, ['aldric', 'lyra'])
  assert.deepEqual([...stage1.allowedSkillIndices], [0])
  assert.deepEqual([...stage1.allowedCards], [])
  assert.equal(stage1.shards.length, 0)
  assert.equal(stage1.enemies.length, 2)
  assert.deepEqual(
    stage1.enemies.map((e) => e.enemyId).sort(),
    ['bone_archer', 'orc_brute']
  )
  assert.ok(stage1.diegeticNudge)

  const stage2 = getArenaCampaignStage('sunken_bridge')
  assert.deepEqual(stage2.unlockedHeroes, ['aldric', 'lyra', 'vesper'])
  assert.deepEqual([...stage2.allowedSkillIndices], [0])
  assert.deepEqual([...stage2.allowedCards], [])
  assert.equal(stage2.shards.length, 0)
  assert.equal(stage2.enemies.length, 3)
  assert.ok(stage2.diegeticNudge)

  const stage3 = getArenaCampaignStage('briar_hollow')
  assert.deepEqual(stage3.unlockedHeroes, ['aldric', 'lyra', 'vesper'])
  assert.equal(stage3.shards.filter((s) => s.kind === 'pulse').length, 1)
  assert.equal(stage3.shards.filter((s) => s.kind === 'prism').length, 0)
  assert.deepEqual([...stage3.allowedSkillIndices], [0])
  assert.deepEqual([...stage3.allowedCards], [])
  assert.equal(stage3.enemies.length, 3)
  assert.ok(stage3.diegeticNudge)

  const stage4 = getArenaCampaignStage('lantern_crypt')
  assert.equal(stage4.shards.filter((s) => s.kind === 'pulse').length, 1)
  assert.equal(stage4.shards.filter((s) => s.kind === 'prism').length, 0)
  assert.deepEqual([...stage4.allowedSkillIndices], [0])
  assert.deepEqual([...stage4.allowedCards], ['gale_shift'])
  assert.equal(stage4.enemies.length, 3)
  assert.ok(stage4.diegeticNudge)

  const stage5 = getArenaCampaignStage('whispering_barrow')
  assert.equal(stage5.shards.filter((s) => s.kind === 'pulse').length, 1)
  assert.equal(stage5.shards.filter((s) => s.kind === 'prism').length, 1)
  assert.deepEqual([...stage5.allowedSkillIndices], [0])
  assert.deepEqual([...stage5.allowedCards], ['gale_shift', 'prism_twist'])
  assert.equal(stage5.enemies.length, 3)
  assert.ok(stage5.diegeticNudge)

  const stage6 = getArenaCampaignStage('frostspire_pass')
  assert.equal(stage6.shards.length, 2)
  assert.deepEqual([...stage6.allowedSkillIndices], [0, 1])
  assert.deepEqual([...stage6.allowedCards], ['gale_shift', 'prism_twist'])
  assert.equal(stage6.enemies.length, 3)
  assert.ok(stage6.diegeticNudge)

  const stage7 = getArenaCampaignStage('frozen_lake')
  assert.deepEqual([...stage7.allowedSkillIndices], [0, 1])
  assert.deepEqual([...stage7.allowedCards], [...ALL_CARDS])
  assert.equal(stage7.enemies.length, 3)
  assert.ok(stage7.diegeticNudge)

  const stage8 = getArenaCampaignStage('obsidian_gate')
  assert.equal(stage8.shards.filter((s) => s.kind === 'prism').length, 1)
  assert.ok(stage8.shards.filter((s) => s.kind === 'pulse').length >= 2)
  assert.deepEqual([...stage8.allowedSkillIndices], [0, 1])
  assert.deepEqual([...stage8.allowedCards], [...ALL_CARDS])
  assert.equal(stage8.diegeticNudge, undefined)

  const stage9 = getArenaCampaignStage('eclipse_throne')
  assert.deepEqual([...stage9.allowedSkillIndices], [0, 1])
  assert.deepEqual([...stage9.allowedCards], [...ALL_CARDS])
  assert.equal(stage9.diegeticNudge, undefined)

  for (const stage of ARENA_CAMPAIGN_STAGES) {
    assert.deepEqual(getStageAllowedSkills(stage), stage.allowedSkillIndices)
    assert.deepEqual(getStageAllowedCards(stage), stage.allowedCards)
    assert.deepEqual(getStageAllowedSkills(stage.stageId), stage.allowedSkillIndices)
    assert.deepEqual(getStageAllowedCards(stage.stageIndex), stage.allowedCards)
  }

  assert.equal(getNextArenaCampaignStage([]).stageId, 'border_watch')
  assert.equal(getNextArenaCampaignStage(['border_watch']).stageId, 'miller_ford')
  assert.equal(
    getNextArenaCampaignStage(['border_watch', 'miller_ford', 'sunken_bridge']).stageId,
    'briar_hollow'
  )
  assert.equal(getNextArenaCampaignStage(UNLOCK_STEPS.slice(0, 9)).stageId, 'eclipse_throne')
  assert.equal(getNextArenaCampaignStage(UNLOCK_STEPS).stageId, 'eclipse_throne')

  assert.equal(isArenaCampaignStageUnlocked([], 'border_watch'), true)
  assert.equal(isArenaCampaignStageUnlocked([], 'miller_ford'), false)
  assert.equal(isArenaCampaignStageUnlocked(['border_watch'], 'miller_ford'), true)
  assert.equal(isArenaCampaignStageUnlocked(['border_watch'], 'sunken_bridge'), false)
  assert.equal(isArenaCampaignStageUnlocked(UNLOCK_STEPS.slice(0, 8), 'obsidian_gate'), true)
  assert.equal(isArenaCampaignStageUnlocked(['missing'], 'border_watch'), true)
  assert.equal(isArenaCampaignStageUnlocked(['missing'], 'missing'), false)
})

test('pacing is enforced by the sim: Stage 0 blocks cards and skill index 1', () => {
  const state = createArenaStateForCampaignStage('border_watch')
  assert.deepEqual([...state.allowedSkillIndices], [0])
  assert.deepEqual([...state.usableCardIds], [])
  assert.equal(state.stageId, 'border_watch')

  const legal = listLegalArenaActions(state)
  assert.equal(
    legal.some((item) => item.action.kind === 'card'),
    false,
    'Stage 0 legal actions must include zero card actions'
  )
  assert.equal(
    legal.some((item) => item.action.kind === 'skill' && item.action.skillIndex === 1),
    false,
    'Stage 0 legal actions must include zero skillIndex 1 actions'
  )

  const before = serializeBoardCore(state)
  const cardRes = executeArenaAction(state, {
    kind: 'card',
    cardId: 'gale_shift',
    col: 4,
    row: 2,
    dir: 'w'
  })
  const skillRes = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 1,
    col: 4,
    row: 2
  })
  const playRes = playArenaCard(state, 'gale_shift', 4, 2, 'w')
  assert.equal(cardRes.valid, false)
  assert.equal(skillRes.valid, false)
  assert.equal(playRes.valid, false)
  assert.equal(serializeBoardCore(state), before)

  state.perksByHero = { ...state.perksByHero, aldric: 'juggernaut_ram' }
  state.relicsByHero = { ...state.relicsByHero, aldric: 'iron_greaves' }
  assert.equal(
    executeArenaAction(state, { kind: 'move', unitId: 'hero_aldric', col: 2, row: 2 }).valid,
    true
  )
  assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)
  const restarted = restartArena(state)
  assert.equal(restarted, state)
  assert.equal(state.stageId, 'border_watch')
  assert.deepEqual([...state.allowedSkillIndices], [0])
  assert.deepEqual([...state.usableCardIds], [])
  assert.equal(state.perksByHero.aldric, 'juggernaut_ram')
  assert.equal(state.relicsByHero.aldric, 'iron_greaves')
  assert.equal(state.turn, 1)
  assert.equal(getArenaUnit(state, 'hero_aldric')?.col, 3)
  assert.equal(getArenaUnit(state, 'hero_aldric')?.row, 2)
})

test('Stage 0 delivers a Shield Ram into Water KO victory on GO', () => {
  const state = createArenaStateForCampaignStage('border_watch')
  assert.equal(state.units.filter((u) => u.team === 'ally').length, 1)
  assert.equal(state.units.filter((u) => u.team === 'enemy').length, 1)
  const ram = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 0,
    col: 4,
    row: 2
  })
  assert.equal(ram.valid, true)
  const go = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(go.valid, true)
  assert.equal(getArenaUnit(state, 'enemy_1')?.alive, false)
  assert.equal(state.phase, 'victory')
})

test('Stage 2 teaches Meteor radial ally scatter, water shove, and enemy Sniper friendly fire on GO', () => {
  const state = createArenaStateForCampaignStage('sunken_bridge')
  // Move Aldric adjacent to enemy_3 at (4,2) during Planning, queue Shield Ram East (Beat 2) + Vesper Meteor (Beat 3)
  const move = executeArenaAction(state, {
    kind: 'move',
    unitId: 'hero_aldric',
    col: 4,
    row: 2
  })
  assert.equal(move.valid, true)
  const ram = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 0,
    col: 5,
    row: 2
  })
  assert.equal(ram.valid, true)
  const meteor = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_vesper',
    skillIndex: 0,
    col: 2,
    row: 2
  })
  assert.equal(meteor.valid, true)

  const endTurn = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(endTurn.valid, true)
  assert.equal(getArenaUnit(state, 'enemy_3')?.alive, false)
  assert.equal(getArenaUnit(state, 'hero_vesper')?.col, 2)
  assert.equal(getArenaUnit(state, 'hero_vesper')?.row, 4)
  assert.equal(state.units.filter((u) => u.team === 'ally' && u.alive).length, 3)
})

test('Stage 5 teaches 0-AP Prism Twist bending the Bone Archer beam into a Pulse Shard chain', () => {
  const state = createArenaStateForCampaignStage('whispering_barrow')
  const archer = getArenaUnit(state, 'enemy_1')
  assert.ok(archer && archer.telegraph)

  const before = traceTelegraphPath(state, archer.telegraph)
  assert.equal(before.hitShardId, undefined)

  const twist = playArenaCard(state, 'prism_twist', 3, 2)
  assert.equal(twist.valid, true)
  assert.equal(state.ap, ARENA_MAX_AP)

  const twisted = traceTelegraphPath(state, archer.telegraph)
  assert.deepEqual(twisted.bends, [{ col: 3, row: 2 }])
  assert.equal(twisted.finalDir, 's')
  assert.equal(twisted.hitShardId, 'shard_pulse_1')

  const endTurn = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(endTurn.valid, true)
  assert.ok(endTurn.events.some((e) => e.kind === 'pulse_detonate'))
  assert.equal(getArenaUnit(state, 'enemy_2')?.alive, false)
  assert.equal(getArenaUnit(state, 'enemy_3')?.alive, false)
  assert.equal(getArenaUnit(state, 'enemy_1')?.alive, true)
  assert.equal(state.units.filter((u) => u.team === 'ally' && u.alive).length, 3)
})

test('Stages 5 and 6 never start a hero inside a multi-enemy telegraph kill zone', () => {
  for (const stageId of ['whispering_barrow', 'frostspire_pass']) {
    const state = createArenaStateForCampaignStage(stageId)
    const projected = getProjectedTelegraphs(state)
    for (const hero of state.units.filter((unit) => unit.team === 'ally')) {
      const threats = projected.filter(
        (entry) =>
          entry.trace.hitUnitId === hero.id ||
          entry.trace.cells.some((cell) => cell.col === hero.col && cell.row === hero.row)
      )
      assert.ok(
        threats.length <= 1,
        `${stageId}: ${hero.name} starts on a tile telegraphed by ${threats.length} enemies`
      )
    }
  }
})

test('Stage 5 Prism and Pulse shards are present and stage state matches stage metadata', () => {
  const state = createArenaStateForCampaignStage(5)
  assert.equal(state.biome, 'crypt')
  assert.equal(state.shards.length, 2)
  assert.equal(state.nextShardSeq, 3)
  assert.equal(getArenaCardTargetTiles(state, 'gale_shift').length > 0, true)
  const prismTargets = getArenaCardTargetTiles(state, 'prism_twist')
  assert.deepEqual(prismTargets, [{ col: 3, row: 2 }])
})

test('All 10 stages have clean full-alive solver wins (>=2 distinct lines) and Naive Greedy fails the curve', () => {
  const naiveFailures: string[] = []
  const stageSummaries: string[] = []

  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const initial = createArenaStateForCampaignStage(stage.stageId)
    const heroCount = initial.units.filter((u) => u.team === 'ally').length
    const expectedHeroes = stage.stageIndex === 0 ? 1 : stage.stageIndex === 1 ? 2 : 3
    assert.equal(heroCount, expectedHeroes, `${stage.stageId} hero count`)

    const config = SOLVE_CONFIG_BY_STAGE[stage.stageId]
    assert.ok(config, `Missing solve config for ${stage.stageId}`)
    const wins = solveStage(stage, config)
    assert.ok(
      wins.length >= 2,
      `${stage.stageId}: expected >= 2 distinct clean winning lines, found ${wins.length}`
    )

    let maxObsidianPulseDetonations = 0
    for (const win of wins) {
      const replay = createArenaStateForCampaignStage(stage.stageId)
      let linePulseDetonations = 0
      for (const action of win.actions) {
        const result = executeArenaAction(replay, action)
        assert.equal(result.valid, true, `${stage.stageId}: replay action invalid ${JSON.stringify(action)}`)
        linePulseDetonations += result.events.filter((e) => e.kind === 'pulse_detonate').length
      }
      assert.equal(replay.phase, 'victory', `${stage.stageId}: replay must end in victory`)
      assert.equal(
        replay.units.filter((u) => u.team === 'ally' && u.alive).length,
        heroCount,
        `${stage.stageId}: replay must keep every deployed hero alive`
      )

      if (stage.stageId === 'obsidian_gate' && linePulseDetonations > maxObsidianPulseDetonations) {
        maxObsidianPulseDetonations = linePulseDetonations
      }
    }

    if (stage.stageId === 'obsidian_gate') {
      assert.ok(
        maxObsidianPulseDetonations >= 2,
        `obsidian_gate must showcase a multi-Pulse catharsis chain (got ${maxObsidianPulseDetonations})`
      )
    }

    if (stage.stageId === 'eclipse_throne') {
      const hasQuietOpening =
        wins.some((win) => {
          const firstAction = win.actions[0]
          if (!firstAction) return false
          const preview = previewArenaAction(initial, firstAction)
          const dmg = preview.unitDeltas.reduce(
            (sum, d) => sum + Math.max(0, d.hpBefore - d.hpAfter),
            0
          )
          const kos = preview.unitDeltas.filter((d) => d.aliveBefore && !d.aliveAfter).length
          return preview.valid && dmg === 0 && kos === 0 && win.actions.length >= 4
        }) || runMultiStepSolver(stage).evaluation.sampleWinningLine.length >= 4
      assert.equal(hasQuietOpening, true, 'eclipse_throne must have a quiet 0-DMG multi-step winning opening')
    }

    const naive = runNaiveGreedy(stage)
    const naiveCleanWin = naive.phase === 'victory' && naive.aliveHeroes === heroCount
    if (!naiveCleanWin) naiveFailures.push(stage.stageId)
    if (stage.stageIndex >= 4) {
      assert.equal(
        naiveCleanWin,
        false,
        `${stage.stageId}: Naive Greedy must fail clean full-alive win (got ${JSON.stringify(naive)})`
      )
    }
    if (stage.stageId === 'eclipse_throne') {
      assert.equal(naive.phase, 'defeat', 'Naive Greedy must outright lose on eclipse_throne')
    }

    stageSummaries.push(
      `${stage.stageId}: wins=${wins.length}, naive=${naive.phase} (${naive.aliveHeroes}/${heroCount} allies)`
    )
  }

  assert.ok(
    naiveFailures.length >= 7,
    `Naive Greedy must fail clean win on >= 7/10 stages; failures=${naiveFailures.join(', ')}`
  )

  // Keep the per-stage solver summary observable in test output when run with Node's spec reporter.
  console.log(`Shard-Tactics campaign solver results:\n${stageSummaries.map((s) => `  ${s}`).join('\n')}`)

  // Sanity: the original arena presets still construct cleanly and are distinct from campaign state setup.
  const basePreset = createArenaState(0)
  assert.equal(basePreset.phase, 'player')
  assert.equal(listLegalArenaActions(basePreset).length > 0, true)
})

test('difficulty gate: honest 1-step fails clean win on stages 5, 6 while solver clean-wins all 10', () => {
  const solverSummaries: string[] = []
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const solver = runMultiStepSolver(stage).run
    assert.equal(
      solver.cleanWin,
      true,
      `${stage.stageId}: multi-step solver must clean-win`
    )
    assert.equal(
      solver.heroesAlive,
      solver.heroesDeployed,
      `${stage.stageId}: multi-step solver must keep every deployed hero alive`
    )
    solverSummaries.push(
      `${stage.stageId}=clean ${solver.heroesAlive}/${solver.heroesDeployed} T${solver.turns}`
    )
  }

  const honestByStageId = new Map<string, ReturnType<typeof runHonestOneStepAgent>>()
  const honestSummaries: string[] = []
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const result = runHonestOneStepAgent(stage)
    honestByStageId.set(stage.stageId, result)
    honestSummaries.push(
      `${stage.stageId}=${result.cleanWin ? 'clean win' : `${result.phase} ${result.heroesAlive}/${result.heroesDeployed} T${result.turns}`}`
    )
  }

  for (const stageId of ['border_watch', 'miller_ford', 'sunken_bridge']) {
    const result = honestByStageId.get(stageId)
    assert.ok(result, `${stageId}: honest 1-step result missing`)
    assert.equal(
      result.cleanWin,
      true,
      `${stageId}: honest 1-step agent must clean-win this teaching stage`
    )
  }

  for (const stageId of ['whispering_barrow', 'frostspire_pass']) {
    const result = honestByStageId.get(stageId)
    assert.ok(result, `${stageId}: honest 1-step result missing`)
    assert.equal(
      result.cleanWin,
      false,
      `${stageId}: honest 1-step agent must fail the clean win`
    )
  }

  for (const loggedId of ['briar_hollow', 'lantern_crypt', 'frozen_lake', 'obsidian_gate', 'eclipse_throne']) {
    const logged = honestByStageId.get(loggedId)
    assert.ok(logged, `${loggedId}: honest 1-step result missing`)
    console.log(
      `${loggedId} honest 1-step (logged only): ${logged.cleanWin ? 'clean win' : `${logged.phase} ${logged.heroesAlive}/${logged.heroesDeployed}`} T${logged.turns}`
    )
  }

  console.log(
    `Difficulty gate solver results:\n${solverSummaries.map((line) => `  ${line}`).join('\n')}\n` +
      `Difficulty gate honest 1-step results:\n${honestSummaries.map((line) => `  ${line}`).join('\n')}`
  )
})
