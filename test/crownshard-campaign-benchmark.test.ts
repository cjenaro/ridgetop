import assert from 'node:assert/strict'
import test from 'node:test'
import { ARENA_CAMPAIGN_STAGES } from '../examples/crownshard/crownshard/arena-campaign.ts'
import {
  formatCampaignBenchmarkReport,
  runCampaignBenchmark
} from '../tools/crownshard-campaign-benchmark.ts'

test('campaign benchmark runs all 7 stages deterministically and logs the curve table', () => {
  const first = runCampaignBenchmark()
  const second = runCampaignBenchmark()

  assert.equal(first.stages.length, 7)
  assert.deepEqual(
    first.stages.map((stage) => stage.stageId),
    ARENA_CAMPAIGN_STAGES.map((stage) => stage.stageId)
  )
  assert.deepEqual(second, first)

  console.log(formatCampaignBenchmarkReport(first))
})

test('campaign benchmark preserves established clean-win and naive invariants', () => {
  const report = runCampaignBenchmark()

  for (const stage of report.stages) {
    assert.equal(
      stage.solver.cleanWin,
      true,
      `${stage.stageId}: multi-step solver must clean-win`
    )
    assert.equal(
      stage.solver.heroesAlive,
      stage.heroesDeployed,
      `${stage.stageId}: solver must keep every deployed hero alive`
    )
  }

  const eclipseThrone = report.stages.find((stage) => stage.stageId === 'eclipse_throne')
  assert.ok(eclipseThrone, 'eclipse_throne report must exist')
  assert.equal(eclipseThrone.naive.phase, 'defeat')
  assert.equal(eclipseThrone.naive.cleanWin, false)

  const byId = new Map(report.stages.map((stage) => [stage.stageId, stage]))
  const stage2 = byId.get('sunken_bridge')
  const stage3 = byId.get('lantern_crypt')
  const stage4 = byId.get('frostspire_pass')
  const stage5 = byId.get('obsidian_gate')
  const stage6 = byId.get('eclipse_throne')
  assert.ok(stage2 && stage3 && stage4 && stage5 && stage6)
  assert.ok(stage3.distinctWinningLines >= 5, 'stage 3 needs at least 5 distinct winning lines')
  assert.ok(stage4.distinctWinningLines >= 5, 'stage 4 needs at least 5 distinct winning lines')
  assert.ok(stage4.solver.turns > 1, 'stage 4 must not win on turn 1')
  assert.ok(stage2.cognitiveDifficulty < stage3.cognitiveDifficulty)
  assert.ok(stage3.cognitiveDifficulty < stage4.cognitiveDifficulty)
  assert.ok(stage4.cognitiveDifficulty > stage5.cognitiveDifficulty)
  assert.ok(stage6.cognitiveDifficulty > stage4.cognitiveDifficulty)
})
