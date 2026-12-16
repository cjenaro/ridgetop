import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { compileTsToGd } from '../packages/ridgetop/tools/ts-to-gd.ts'

const ARENA_GODOT_ENTRIES: readonly { readonly entry: string; readonly expectedFunc?: string }[] = [
  { entry: 'crownshard/arena-content.ts', expectedFunc: 'rotateFacingCW' },
  { entry: 'crownshard/arena-state.ts', expectedFunc: 'createArenaState' },
  { entry: 'crownshard/arena-beam.ts', expectedFunc: 'traceBeamPath' },
  { entry: 'crownshard/arena-impulse.ts', expectedFunc: 'applyImpulse' },
  { entry: 'crownshard/arena-movement.ts', expectedFunc: 'getArenaMoveTiles' },
  { entry: 'crownshard/arena-ai.ts', expectedFunc: 'resolveEnemyTurn' },
  { entry: 'crownshard/arena-actions.ts', expectedFunc: 'applyArenaActionCore' },
  { entry: 'crownshard/arena-runtime.ts', expectedFunc: 'executeArenaAction' },
  { entry: 'crownshard/arena-sim.ts' },
  { entry: 'crownshard/arena-campaign.ts', expectedFunc: 'createArenaStateForCampaignStage' },
  { entry: 'crownshard/arena-perks.ts', expectedFunc: 'createInitialArenaProgress' },
  { entry: 'crownshard/arena-progress-store.ts', expectedFunc: 'loadArenaProgress' },
  { entry: 'crownshard/arena-level-blueprint.ts', expectedFunc: 'createArenaStateFromBlueprint' },
  { entry: 'crownshard/arena-level-generator.ts', expectedFunc: 'generateCandidateBlueprint' },
  { entry: 'crownshard/arena-level-search.ts', expectedFunc: 'prioritizeLegalActions' },
  { entry: 'crownshard/arena-level-agents.ts', expectedFunc: 'runNaiveGreedy' },
  { entry: 'crownshard/arena-level-solver.ts', expectedFunc: 'solveTacticalLines' },
  { entry: 'crownshard/arena-level-evaluator.ts', expectedFunc: 'evaluateArenaBlueprint' },
  { entry: 'crownshard/arena-level-miner.ts', expectedFunc: 'mineCuratedLevels' },
  { entry: 'crownshard/arena-level-gen.ts' },
  { entry: 'crownshard/arena-decision-agent.ts', expectedFunc: 'createArenaDecisionAgent' }
]

test('pure arena modules are browser-global-free, registered in godotEntries, and compile cleanly via compileTsToGd', () => {
  const pkg = JSON.parse(readFileSync(resolve('examples/crownshard/package.json'), 'utf8')) as {
    ridgetop?: { godotEntries?: string[] }
  }
  const entries = pkg.ridgetop?.godotEntries ?? []

  for (const { entry, expectedFunc } of ARENA_GODOT_ENTRIES) {
    assert.ok(
      entries.includes(entry),
      `examples/crownshard/package.json ridgetop.godotEntries must include "${entry}"`
    )

    const sourcePath = resolve('examples/crownshard', entry)
    const source = readFileSync(sourcePath, 'utf8')

    for (const forbidden of ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'HTMLElement']) {
      assert.equal(
        new RegExp(`\\b${forbidden}\\b`).test(source),
        false,
        `${entry} must not reference browser global "${forbidden}"`
      )
    }

    const fileName = entry.split('/').at(-1) ?? entry
    const gd = compileTsToGd(source, fileName)
    assert.ok(gd.length > 200, `compileTsToGd must emit non-trivial GDScript for ${entry}`)
    assert.ok(gd.includes('extends RefCounted'), `GDScript output for ${entry} must extend RefCounted`)
    assert.ok(gd.includes('func __init_module'), `GDScript output for ${entry} must include __init_module`)
    if (expectedFunc) {
      assert.ok(
        gd.includes(`func ${expectedFunc}`),
        `GDScript output for ${entry} must contain ${expectedFunc}`
      )
    }
  }
})

test('arena-sim.ts remains an explicit named re-export facade without wildcard exports', () => {
  const source = readFileSync(resolve('examples/crownshard/crownshard/arena-sim.ts'), 'utf8')
  assert.equal(/^\s*export\s+\*/m.test(source), false, 'arena-sim.ts must not use export *')
  assert.ok(source.includes("from './arena-content.ts'"))
  assert.ok(source.includes("from './arena-runtime.ts'"))
})
