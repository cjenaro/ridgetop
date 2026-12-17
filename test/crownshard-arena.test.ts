import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_CARDS,
  ARENA_COLS,
  ARENA_MAX_AP,
  ARENA_PRESETS,
  ARENA_ROWS,
  applyImpulse,
  cloneArenaState,
  compareTimelineTiebreak,
  createArenaState,
  executeArenaAction,
  findArenaMovePath,
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getFrontlineBand,
  getProjectedTelegraphs,
  listLegalArenaActions,
  playArenaCard,
  previewArenaAction,
  refractBeamDirection,
  resetArenaTurn,
  restartArena,
  rotateFacingCW,
  traceBeamPath,
  traceTelegraphPath,
  undoArenaStep
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type {
  ArenaAction,
  ArenaState
} from '../examples/crownshard/crownshard/arena-sim.ts'
import { buildStaticBoardBatches } from '../examples/crownshard/crownshard/art.ts'
import {
  ARENA_RELIC_BY_ID,
  ARENA_THEMED_PACK_BY_ID,
  canHeroEquipRelic
} from '../examples/crownshard/crownshard/arena-perks.ts'
import { createCrownshardAudio } from '../examples/crownshard/crownshard/audio.ts'
import { createInitialState } from '../examples/crownshard/crownshard/simulation.ts'
import { terrainElevation, terrainWalkable } from '../examples/crownshard/crownshard/types.ts'
import type { GridCell, TileTerrain } from '../examples/crownshard/crownshard/types.ts'

function makeCell(col: number, row: number, terrain: TileTerrain, heightLevel = 0): GridCell {
  const h = terrain === 'void' ? -1 : heightLevel
  return {
    col,
    row,
    terrain,
    elevation: terrainElevation(terrain, h),
    walkable: terrainWalkable(terrain),
    heightLevel: h
  }
}

function setCell(state: ArenaState, col: number, row: number, terrain: TileTerrain, heightLevel = 0): void {
  state.cells[row][col] = makeCell(col, row, terrain, heightLevel)
}

function flattenArena(state: ArenaState, terrain: TileTerrain = 'stone', heightLevel = 0): void {
  for (let row = 0; row < state.rows; row++) {
    for (let col = 0; col < state.cols; col++) {
      state.cells[row][col] = makeCell(col, row, terrain, heightLevel)
    }
  }
}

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

test('presets initialize valid 7x6 boards compatible with buildStaticBoardBatches', () => {
  assert.equal(ARENA_PRESETS.length, 4)
  assert.equal(ARENA_PRESETS[0].id, 'causeway')
  assert.equal(ARENA_PRESETS[1].id, 'prism_bastion')
  assert.equal(ARENA_PRESETS[2].id, 'caldera_drop')
  assert.equal(ARENA_PRESETS[3].id, 'prism_gambit')

  for (let i = 0; i < ARENA_PRESETS.length; i++) {
    const state = createArenaState(i)
    assert.equal(state.cols, ARENA_COLS)
    assert.equal(state.rows, ARENA_ROWS)
    assert.equal(state.cells.length, ARENA_ROWS)
    for (const row of state.cells) {
      assert.equal(row.length, ARENA_COLS)
    }
    assert.equal(state.ap, ARENA_MAX_AP)
    assert.equal(state.phase, 'player')

    const allies = state.units.filter((u) => u.team === 'ally')
    const enemies = state.units.filter((u) => u.team === 'enemy')
    assert.equal(allies.length, 3)
    assert.equal(enemies.length, 3)
    assert.deepEqual(
      enemies.map((e) => e.beat).sort((a, b) => (a ?? 0) - (b ?? 0)),
      [1, 2, 3]
    )

    // Verify every hero, enemy, and shard starts on a walkable cell
    for (const u of state.units) {
      assert.equal(state.cells[u.row][u.col].walkable, true, `${state.presetId} unit ${u.id} must be on walkable tile`)
    }
    for (const s of state.shards) {
      assert.equal(state.cells[s.row][s.col].walkable, true, `${state.presetId} shard ${s.id} must be on walkable tile`)
    }

    // Verify 3D diorama batch builder consumes ArenaState.cells directly
    const built = buildStaticBoardBatches(state.biome, state.cells)
    assert.ok(built.batches.length > 0)
  }

  // Verify Preset 0 specific unit stats
  const p0 = createArenaState(0)
  const archer0 = p0.units.find((u) => u.enemyId === 'bone_archer')
  assert.ok(archer0)
  assert.equal(archer0.hp, 5)
  assert.equal(p0.cells[archer0.row][archer0.col].heightLevel, 2)
  assert.equal(p0.shards.filter((s) => s.kind === 'prism').length, 1)
  assert.equal(p0.shards.filter((s) => s.kind === 'pulse').length, 1)

  const p1 = createArenaState(1)
  assert.equal(p1.shards.filter((s) => s.kind === 'prism').length, 2)
  assert.equal(p1.shards.filter((s) => s.kind === 'pulse').length, 1)

  const p2 = createArenaState(2)
  assert.equal(p2.shards.filter((s) => s.kind === 'prism').length, 1)
  assert.equal(p2.shards.filter((s) => s.kind === 'pulse').length, 2)

  const p3 = createArenaState(3)
  assert.equal(p3.biome, 'throne')
  assert.equal(p3.shards.filter((s) => s.kind === 'prism').length, 1)
  assert.equal(p3.shards.filter((s) => s.kind === 'pulse').length, 1)
})

test('Prism 90-degree beam refraction rules and enemy friendly-fire KO', () => {
  // Pure direction refraction contract
  assert.equal(refractBeamDirection('e', 'n'), 'n')
  assert.equal(refractBeamDirection('e', 's'), 's')
  assert.equal(refractBeamDirection('e', 'e'), 's') // same axis -> 90° CW
  assert.equal(refractBeamDirection('e', 'w'), 's') // opposite axis -> 90° CW
  assert.equal(rotateFacingCW('n'), 'e')
  assert.equal(rotateFacingCW('e'), 's')
  assert.equal(rotateFacingCW('s'), 'w')
  assert.equal(rotateFacingCW('w'), 'n')

  // Setup deterministic friendly-fire refraction KO
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = [{ id: 'p1', kind: 'prism', col: 4, row: 2, facing: 'e' }]

  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  const orc = getArenaUnit(state, 'enemy_1')
  assert.ok(archer && pyro && orc)

  archer.col = 4
  archer.row = 0
  archer.telegraph = {
    sourceUnitId: archer.id,
    beat: 1,
    kind: 'line',
    damage: 4,
    targetCol: 4,
    targetRow: 1,
    dir: 's'
  }
  pyro.col = 6
  pyro.row = 2
  pyro.hp = 4
  pyro.telegraph = {
    sourceUnitId: pyro.id,
    beat: 3,
    kind: 'aoe',
    damage: 4,
    targetCol: 0,
    targetRow: 0,
    dir: 'w'
  }
  orc.col = 0
  orc.row = 0
  orc.telegraph = {
    sourceUnitId: orc.id,
    beat: 2,
    kind: 'melee',
    damage: 4,
    targetCol: 0,
    targetRow: 1,
    dir: 's'
  }

  // Place heroes out of line of fire
  const aldric = getArenaUnit(state, 'hero_aldric')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const lyra = getArenaUnit(state, 'hero_lyra')
  assert.ok(aldric && vesper && lyra)
  aldric.col = 0; aldric.row = 5
  vesper.col = 1; vesper.row = 5
  lyra.col = 2; lyra.row = 5

  // Trace archer beam: (4,0) south -> bend at (4,2) east -> hits pyro at (6,2)
  const trace = traceTelegraphPath(state, archer.telegraph)
  assert.deepEqual(trace.bends, [{ col: 4, row: 2 }])
  assert.equal(trace.finalDir, 'e')
  assert.equal(trace.hitUnitId, pyro.id)

  // End turn -> Beat 1 archer rail beam refracts and KOs friendly pyro (4 HP -> 0 HP)!
  const res = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(res.valid, true)
  assert.equal(pyro.alive, false)
  assert.equal(pyro.hp, 0)
  // Pyro's Beat 3 must not fire because it died during earlier beat
  const pyroBeat = res.events.find((e) => e.kind === 'enemy_beat' && e.unitId === pyro.id)
  assert.equal(pyroBeat, undefined)
})

test('Double 90-degree Prism refraction on Preset 1 (Prism Bastion)', () => {
  const state = createArenaState(1)
  const archer = getArenaUnit(state, 'enemy_1')
  assert.ok(archer && archer.telegraph)

  // Initial double refraction: (3,0) -> (3,3) bend W -> (2,3) bend S -> hits Vesper at (2,4)
  const initialTrace = traceTelegraphPath(state, archer.telegraph)
  assert.deepEqual(initialTrace.bends, [
    { col: 3, row: 3 },
    { col: 2, row: 3 }
  ])
  assert.equal(initialTrace.finalDir, 's')
  assert.equal(initialTrace.hitUnitId, 'hero_vesper')

  // Twist prism_2 twice (s -> w -> n) for 0 AP: beam now bends North into pulse_1 at (2,2)!
  assert.equal(playArenaCard(state, 'prism_twist', 2, 3).valid, true)
  assert.equal(playArenaCard(state, 'prism_twist', 2, 3).valid, true)
  assert.equal(state.ap, ARENA_MAX_AP) // 0 AP cost!

  const redirectedTrace = traceTelegraphPath(state, archer.telegraph)
  assert.deepEqual(redirectedTrace.bends, [
    { col: 3, row: 3 },
    { col: 2, row: 3 }
  ])
  assert.equal(redirectedTrace.finalDir, 'n')
  assert.equal(redirectedTrace.hitShardId, 'shard_pulse_1')

  // Lyra queues kinetic_shot North (Beat 1) from (3,4) through BOTH Prisms -> on GO, detonates pulse_1 -> KOs pyro into chasm!
  const shotRes = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_lyra',
    skillIndex: 0,
    col: 3,
    row: 3
  })
  assert.equal(shotRes.valid, true)
  assert.equal(getArenaUnit(state, 'hero_lyra')?.queuedSkill?.skillId, 'kinetic_shot')
  // Nothing fires until GO!
  assert.equal(getArenaUnit(state, 'enemy_3')?.alive, true)
  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)
  assert.equal(getArenaUnit(state, 'enemy_3')?.alive, false)
  assert.equal(getArenaShardAt(state, 2, 2), undefined)
})

test('Pulse Shard domino chain into cliff drop and infinite-loop cycle safety', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 1)
  // Row 3 drops to height 0, Row 4 is lava
  for (let col = 0; col < state.cols; col++) {
    setCell(state, col, 3, 'stone', 0)
    setCell(state, col, 4, 'lava', 0)
  }

  // Place two adjacent Pulse Shards at (2,2) and (3,2) + enemy at (3,3) on height 0? No, put enemy at (3,2) -> wait:
  // Pulse A at (2,2), Pulse B at (3,2), Enemy at (3,1) or (4,2)... let's test domino A -> B -> Enemy drops off cliff!
  // Put Pulse A at (2,1) h=1, Pulse B at (3,1) h=1, Enemy at (3,2) h=1 (south of B), (3,3) h=0, (3,4) lava!
  state.shards = [
    { id: 'pulse_a', kind: 'pulse', col: 2, row: 1, facing: 's' },
    { id: 'pulse_b', kind: 'pulse', col: 3, row: 1, facing: 's' }
  ]
  const orc = getArenaUnit(state, 'enemy_1')
  const aldric = getArenaUnit(state, 'hero_aldric')
  assert.ok(orc && aldric)
  orc.col = 3; orc.row = 2; orc.hp = 7
  aldric.col = 1; aldric.row = 1

  // Aldric strikes pulse_a -> detonates pulse_a -> chains into pulse_b -> deals 2 DMG + Push 1 South to orc
  // Orc slides (3,2) h=1 -> (3,3) h=0 (2 DMG cliff drop + 1 bonus momentum) -> (3,4) lava = CHASM KO!
  // Clear enemy telegraphs so we isolate Aldric's Beat 1 Strike domino chain
  for (const u of state.units) {
    if (u.team === 'enemy') u.telegraph = undefined
  }
  const res = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 1,
    col: 2,
    row: 1
  })
  assert.equal(res.valid, true)
  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)
  assert.equal(state.shards.length, 0)
  assert.equal(orc.alive, false)
  assert.equal(orc.hp, 0)
  assert.equal(goRes.events.filter((e) => e.kind === 'pulse_detonate').length, 2)
  assert.ok(goRes.events.some((e) => e.kind === 'cliff_drop' && e.subjectId === orc.id))
  assert.ok(goRes.events.some((e) => e.kind === 'chasm_ko' && e.unitId === orc.id && e.terrain === 'lava'))
})

test('Meteor radial push affects enemies, allies, and Shards + center triggers Shard', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)

  const vesper = getArenaUnit(state, 'hero_vesper')
  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const orc = getArenaUnit(state, 'enemy_1')
  assert.ok(vesper && aldric && lyra && orc)

  // Center of Meteor: (3,2) has Prism Shard facing 'n'
  // North (3,1): orc; South (3,3): aldric; East (4,2): pulse shard; West (2,2): lyra
  vesper.col = 3; vesper.row = 5
  orc.col = 3; orc.row = 1
  aldric.col = 3; aldric.row = 3
  lyra.col = 2; lyra.row = 2
  state.shards = [
    { id: 'center_prism', kind: 'prism', col: 3, row: 2, facing: 'n' },
    { id: 'east_pulse', kind: 'pulse', col: 4, row: 2, facing: 's' }
  ]

  // Keep enemies stationary/passive to isolate Meteor radial push on GO
  for (const u of state.units) {
    if (u.team === 'enemy') {
      u.telegraph = undefined
      u.move = 0
    }
  }
  const res = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_vesper',
    skillIndex: 0,
    col: 3,
    row: 2
  })
  assert.equal(res.valid, true)
  assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)

  // Center prism rotated 90° CW: n -> e
  const centerPrism = getArenaShardAt(state, 3, 2)
  assert.ok(centerPrism)
  assert.equal(centerPrism.facing, 'e')

  // All 4 orthogonal neighbors pushed 1 outward:
  assert.equal(orc.col, 3); assert.equal(orc.row, 0)
  assert.equal(aldric.col, 3); assert.equal(aldric.row, 4)
  assert.equal(lyra.col, 1); assert.equal(lyra.row, 2)
  const eastPulse = getArenaShardAt(state, 5, 2)
  assert.ok(eastPulse && eastPulse.id === 'east_pulse')
})

test('Gravity Well pulls cleanly into empty center and triggers collision when 2 targets pull in', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = [{ id: 'p1', kind: 'prism', col: 4, row: 2, facing: 's' }]

  const vesper = getArenaUnit(state, 'hero_vesper')
  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(vesper && aldric && lyra && orc && archer && pyro)

  // Park non-participating units out of the cross
  aldric.col = 0; aldric.row = 5
  lyra.col = 1; lyra.row = 5
  pyro.col = 6; pyro.row = 5

  vesper.col = 3; vesper.row = 5
  orc.col = 3; orc.row = 1; orc.hp = 7
  archer.col = 2; archer.row = 2; archer.hp = 5

  // Cast Gravity Well at (3,2):
  // North (3,1) orc pulls South into empty (3,2) cleanly
  // East (4,2) prism pulls West -> collides with orc at (3,2) -> orc takes 2 DMG
  // West (2,2) archer pulls East -> collides with orc at (3,2) -> BOTH take 2 DMG!
  // Keep enemies passive/stationary to isolate Gravity Well pull & collision on GO
  for (const u of state.units) {
    if (u.team === 'enemy') {
      u.telegraph = undefined
      u.move = 0
    }
  }
  const res = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_vesper',
    skillIndex: 1,
    col: 3,
    row: 2
  })
  assert.equal(res.valid, true)
  assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)
  assert.equal(orc.col, 3); assert.equal(orc.row, 2)
  assert.equal(orc.hp, 3) // 7 - 2 (prism) - 2 (archer)
  assert.equal(archer.hp, 3) // 5 - 2 (collision with orc)
})

test('Beacon Swap swaps Lyra with both living ally and Shard', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = [{ id: 'p1', kind: 'prism', col: 4, row: 3, facing: 'e' }]

  const lyra = getArenaUnit(state, 'hero_lyra')
  const aldric = getArenaUnit(state, 'hero_aldric')
  assert.ok(lyra && aldric)
  lyra.col = 2; lyra.row = 3
  aldric.col = 2; aldric.row = 5

  // Clear enemy telegraphs so we isolate Beacon Swap on GO
  for (const u of state.units) {
    if (u.team === 'enemy') u.telegraph = undefined
  }
  // Swap with Shard (on a copy so we can also test ally swap cleanly)
  const shardCopy = cloneArenaState(state)
  const r1 = executeArenaAction(shardCopy, {
    kind: 'skill',
    unitId: 'hero_lyra',
    skillIndex: 1,
    col: 4,
    row: 3
  })
  assert.equal(r1.valid, true)
  assert.equal(executeArenaAction(shardCopy, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaUnit(shardCopy, 'hero_lyra')?.col, 4)
  assert.equal(getArenaUnit(shardCopy, 'hero_lyra')?.row, 3)
  assert.equal(getArenaShardAt(shardCopy, 2, 3)?.id, 'p1')

  // Queue swap with Shard, undo it, then queue swap with living ally and hit GO
  const rQueue = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_lyra',
    skillIndex: 1,
    col: 4,
    row: 3
  })
  assert.equal(rQueue.valid, true)
  assert.equal(undoArenaStep(state), true)
  assert.equal(getArenaUnit(state, 'hero_lyra')?.queuedSkill, undefined)
  const r2 = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_lyra',
    skillIndex: 1,
    col: 2,
    row: 5
  })
  assert.equal(r2.valid, true)
  assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)
  const lyraAfter = getArenaUnit(state, 'hero_lyra')
  const aldricAfter = getArenaUnit(state, 'hero_aldric')
  assert.ok(lyraAfter && aldricAfter)
  assert.equal(lyraAfter.col, 2); assert.equal(lyraAfter.row, 5)
  assert.equal(aldricAfter.col, 2); assert.equal(aldricAfter.row, 3)
})

test('Shield Ram slides Pulse Shard cleanly without breaking, and enemy AoE hits enemy pushed onto tile', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = [{ id: 'pulse_slide', kind: 'pulse', col: 3, row: 2, facing: 's' }]

  const aldric = getArenaUnit(state, 'hero_aldric')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(aldric && vesper && lyra && orc && archer && pyro)

  aldric.col = 2; aldric.row = 2
  vesper.col = 0; vesper.row = 5
  lyra.col = 1; lyra.row = 5
  orc.col = 4; orc.row = 0; orc.hp = 4 // within Range 4 of Aldric at (2,2)
  archer.col = 0; archer.row = 0; archer.hp = 5
  pyro.col = 6; pyro.row = 5; pyro.hp = 6

  // Aldric queues Shield Ram on Pulse Shard East 2 across empty tiles -> on GO, slides cleanly to (5,2) without detonating!
  const slideRes = executeArenaAction(state, {
    kind: 'skill',
    unitId: 'hero_aldric',
    skillIndex: 0,
    col: 3,
    row: 2
  })
  assert.equal(slideRes.valid, true)

  // Now lock pyro AoE onto (3,0), nudge orc 1 tile West onto (3,0) with Gale Shift -> Beat 3 AoE KOs friendly orc!
  archer.telegraph = {
    sourceUnitId: archer.id,
    beat: 1,
    kind: 'line',
    damage: 4,
    targetCol: 0,
    targetRow: 1,
    dir: 'n'
  }
  orc.telegraph = {
    sourceUnitId: orc.id,
    beat: 2,
    kind: 'melee',
    damage: 4,
    targetCol: 4,
    targetRow: 1,
    dir: 's'
  }
  pyro.telegraph = {
    sourceUnitId: pyro.id,
    beat: 3,
    kind: 'aoe',
    damage: 4,
    targetCol: 3,
    targetRow: 0,
    dir: 'n'
  }

  assert.equal(playArenaCard(state, 'gale_shift', 4, 0, 'w').valid, true)
  assert.equal(getArenaUnit(state, 'enemy_1')?.col, 3)
  assert.equal(getArenaUnit(state, 'enemy_1')?.row, 0)

  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)
  assert.equal(getArenaShardAt(state, 5, 2)?.id, 'pulse_slide')
  assert.equal(goRes.events.some((e) => e.kind === 'pulse_detonate'), false)
  assert.equal(getArenaUnit(state, 'enemy_1')?.alive, false)
  assert.equal(getArenaUnit(state, 'enemy_1')?.hp, 0)
})

test('Gravity downhill bonus momentum, chasm KO, wall slam, unit collision, and prism collision', () => {
  const state = createArenaState(2) // Caldera Drop has h=2 -> h=1 -> h=0 -> lava at col 5!
  const archer = getArenaUnit(state, 'enemy_2')
  assert.ok(archer)
  assert.equal(archer.col, 5); assert.equal(archer.row, 0)

  // Single 1-step push South from (5,0) h=2 bowls down (5,1) h=1 (+1) -> (5,2) h=0 (+1) -> (5,3) lava KO!
  const events: ReturnType<typeof executeArenaAction>['events'] = []
  applyImpulse(state, { kind: 'unit', id: archer.id }, 's', 1, events)
  assert.equal(archer.alive, false)
  assert.equal(archer.hp, 0)
  assert.equal(events.filter((e) => e.kind === 'cliff_drop').length, 2)
  assert.equal(events.filter((e) => e.kind === 'chasm_ko').length, 1)

  // Test wall slam (higher cliff), unit collision, and prism collision on flat test arena
  const s2 = createArenaState(0)
  flattenArena(s2, 'stone', 0)
  setCell(s2, 5, 2, 'hill', 2) // higher cliff wall
  s2.shards = [{ id: 'pr1', kind: 'prism', col: 1, row: 2, facing: 'n' }]

  const orc = getArenaUnit(s2, 'enemy_1')
  const pyro = getArenaUnit(s2, 'enemy_3')
  assert.ok(orc && pyro)
  orc.col = 3; orc.row = 2; orc.hp = 7
  pyro.col = 4; pyro.row = 2; pyro.hp = 6

  // Unit-unit collision: push orc East into pyro
  applyImpulse(s2, { kind: 'unit', id: orc.id }, 'e', 2)
  assert.equal(orc.hp, 5)
  assert.equal(pyro.hp, 4)

  // Wall slam into higher cliff: push pyro East into (5,2) h=2
  applyImpulse(s2, { kind: 'unit', id: pyro.id }, 'e', 1)
  assert.equal(pyro.hp, 2)

  // Unit-prism collision: push orc West into prism at (1,2) -> orc takes 2 DMG and prism rotates n -> e
  applyImpulse(s2, { kind: 'unit', id: orc.id }, 'w', 3)
  assert.equal(orc.col, 2)
  assert.equal(orc.hp, 3)
  assert.equal(getArenaShardAt(s2, 1, 2)?.facing, 'e')
})

test('4-Card tactic hand: deploy_prism, deploy_pulse, gale_shift, prism_twist & AP economy', () => {
  assert.equal(ARENA_CARDS.length, 4)
  const state = createArenaState(0)
  assert.equal(state.ap, 2)

  // Deploy Prism (1 AP)
  const deployTargets = getArenaCardTargetTiles(state, 'deploy_prism')
  assert.ok(deployTargets.length > 0)
  const target = deployTargets[0]
  const r1 = playArenaCard(state, 'deploy_prism', target.col, target.row, 'e')
  assert.equal(r1.valid, true)
  assert.equal(state.ap, 1)
  const deployedPrism = getArenaShardAt(state, target.col, target.row)
  assert.ok(deployedPrism && deployedPrism.kind === 'prism' && deployedPrism.facing === 'e')

  // Prism Twist (0 AP)
  const r2 = playArenaCard(state, 'prism_twist', target.col, target.row)
  assert.equal(r2.valid, true)
  assert.equal(state.ap, 1)
  assert.equal(deployedPrism.facing, 's')

  // Gale Shift (1 AP) nudges Orc Brute 1 tile West onto the bridge at (2,2)
  const r3 = playArenaCard(state, 'gale_shift', 3, 2, 'w')
  assert.equal(r3.valid, true)
  assert.equal(state.ap, 0)
  assert.equal(getArenaUnit(state, 'enemy_1')?.col, 2)
  assert.equal(getArenaUnit(state, 'enemy_1')?.row, 2)
  assert.equal(getArenaUnit(state, 'enemy_1')?.alive, true)

  // Out of AP -> deploy_pulse fails
  const pulseTargets = getArenaCardTargetTiles(state, 'deploy_pulse')
  assert.equal(pulseTargets.length, 0)
})

test('Extended pack cards: targeting, preview/execution parity, undo, and legal enumeration', () => {
  // Locked extended cards are rejected cleanly without mutating state.
  const locked = createArenaState(0)
  flattenArena(locked, 'stone', 0)
  locked.shards = [{ id: 'p1', kind: 'prism', col: 4, row: 4, facing: 'n' }]
  const lockedBefore = serializeBoardCore(locked)
  assert.equal(playArenaCard(locked, 'twin_twist', 4, 4).valid, false)
  assert.equal(serializeBoardCore(locked), lockedBefore)

  // 1. Twin Twist: rotates every Prism Shard, leaves Pulse Shards unchanged.
  const twin = createArenaState(0)
  flattenArena(twin, 'stone', 0)
  twin.shards = [
    { id: 'p1', kind: 'prism', col: 2, row: 2, facing: 'n' },
    { id: 'p2', kind: 'prism', col: 4, row: 3, facing: 'e' },
    { id: 'pulse', kind: 'pulse', col: 5, row: 1, facing: 's' }
  ]
  twin.usableCardIds = [...twin.usableCardIds, 'twin_twist']
  assert.deepEqual(getArenaCardTargetTiles(twin, 'twin_twist'), [
    { col: 2, row: 2 },
    { col: 4, row: 3 }
  ])
  const twinLegal = listLegalArenaActions(twin).filter(
    (item) => item.action.kind === 'card' && item.action.cardId === 'twin_twist'
  )
  assert.equal(twinLegal.length, 2)
  const twinAction = twinLegal.find(
    (item) => item.action.kind === 'card' && item.action.col === 2 && item.action.row === 2
  )
  assert.ok(twinAction)
  const twinBefore = serializeBoardCore(twin)
  const twinPreview = previewArenaAction(twin, twinAction.action)
  const twinCopy = cloneArenaState(twin)
  const twinResult = executeArenaAction(twinCopy, twinAction.action)
  assert.equal(twinResult.valid, true)
  assert.equal(twinPreview.valid, true)
  assert.equal(serializeBoardCore(twinPreview.afterState), serializeBoardCore(twinCopy))
  assert.equal(getArenaShardAt(twinCopy, 2, 2)?.facing, 'e')
  assert.equal(getArenaShardAt(twinCopy, 4, 3)?.facing, 's')
  assert.equal(getArenaShardAt(twinCopy, 5, 1)?.facing, 's')
  assert.equal(twinCopy.ap, 1)
  assert.equal(undoArenaStep(twinCopy), true)
  assert.equal(serializeBoardCore(twinCopy), twinBefore)

  // 2. Phase Swap: swaps an ally with a Shard and rejects missing/invalid pairs.
  const swap = createArenaState(0)
  flattenArena(swap, 'stone', 0)
  swap.shards = [{ id: 'p1', kind: 'prism', col: 2, row: 5, facing: 's' }]
  swap.usableCardIds = [...swap.usableCardIds, 'phase_swap']
  const swapAldric = getArenaUnit(swap, 'hero_aldric')
  assert.ok(swapAldric)
  swapAldric.col = 1
  swapAldric.row = 1
  const swapLegal = listLegalArenaActions(swap).filter(
    (item) => item.action.kind === 'card' && item.action.cardId === 'phase_swap'
  )
  const allyShardSwap = swapLegal.find(
    (item) =>
      item.action.kind === 'card' &&
      item.action.col === 1 &&
      item.action.row === 1 &&
      item.action.pairCol === 2 &&
      item.action.pairRow === 5
  )
  assert.ok(allyShardSwap)
  const swapBefore = serializeBoardCore(swap)
  const swapPreview = previewArenaAction(swap, allyShardSwap.action)
  const swapCopy = cloneArenaState(swap)
  const swapResult = executeArenaAction(swapCopy, allyShardSwap.action)
  assert.equal(swapResult.valid, true)
  assert.equal(swapPreview.valid, true)
  assert.equal(serializeBoardCore(swapPreview.afterState), serializeBoardCore(swapCopy))
  const swappedAldric = getArenaUnit(swapCopy, 'hero_aldric')
  assert.ok(swappedAldric)
  assert.equal(swappedAldric.col, 2)
  assert.equal(swappedAldric.row, 5)
  assert.equal(getArenaShardAt(swapCopy, 1, 1)?.id, 'p1')
  assert.equal(undoArenaStep(swapCopy), true)
  assert.equal(serializeBoardCore(swapCopy), swapBefore)
  const missingPairRes = executeArenaAction(swapCopy, {
    kind: 'card',
    cardId: 'phase_swap',
    col: 1,
    row: 1
  })
  assert.equal(missingPairRes.valid, false)
  assert.equal(serializeBoardCore(swapCopy), swapBefore)

  // 3. Aftershock: pushes enemy 1 tile and deals 1 DMG; direction required.
  const shock = createArenaState(0)
  flattenArena(shock, 'stone', 0)
  shock.shards = []
  shock.usableCardIds = [...shock.usableCardIds, 'aftershock']
  const shockAldric = getArenaUnit(shock, 'hero_aldric')
  const shockLyra = getArenaUnit(shock, 'hero_lyra')
  const shockVesper = getArenaUnit(shock, 'hero_vesper')
  const shockOrc = getArenaUnit(shock, 'enemy_1')
  const shockArcher = getArenaUnit(shock, 'enemy_2')
  const shockPyro = getArenaUnit(shock, 'enemy_3')
  assert.ok(shockAldric && shockLyra && shockVesper && shockOrc && shockArcher && shockPyro)
  shockAldric.col = 0; shockAldric.row = 5
  shockLyra.col = 1; shockLyra.row = 5
  shockVesper.col = 2; shockVesper.row = 5
  shockArcher.col = 6; shockArcher.row = 0
  shockPyro.col = 6; shockPyro.row = 5
  shockOrc.col = 3; shockOrc.row = 2; shockOrc.hp = 7
  const shockLegal = listLegalArenaActions(shock).filter(
    (item) => item.action.kind === 'card' && item.action.cardId === 'aftershock'
  )
  assert.ok(shockLegal.length >= 4)
  const shockAction = shockLegal.find(
    (item) =>
      item.action.kind === 'card' &&
      item.action.col === 3 &&
      item.action.row === 2 &&
      item.action.dir === 's'
  )
  assert.ok(shockAction)
  const shockBefore = serializeBoardCore(shock)
  const shockPreview = previewArenaAction(shock, shockAction.action)
  const shockCopy = cloneArenaState(shock)
  const shockResult = executeArenaAction(shockCopy, shockAction.action)
  assert.equal(shockResult.valid, true)
  assert.equal(shockPreview.valid, true)
  assert.equal(serializeBoardCore(shockPreview.afterState), serializeBoardCore(shockCopy))
  const pushedOrc = getArenaUnit(shockCopy, 'enemy_1')
  assert.ok(pushedOrc)
  assert.equal(pushedOrc.col, 3)
  assert.equal(pushedOrc.row, 3)
  assert.equal(pushedOrc.hp, 6)
  assert.equal(undoArenaStep(shockCopy), true)
  assert.equal(serializeBoardCore(shockCopy), shockBefore)
  const noDirRes = executeArenaAction(shockCopy, {
    kind: 'card',
    cardId: 'aftershock',
    col: 3,
    row: 2
  })
  assert.equal(noDirRes.valid, false)
  assert.equal(serializeBoardCore(shockCopy), shockBefore)

  // 4. Shatter Command: remotely detonates any Pulse Shard on the board.
  const shatter = createArenaState(0)
  flattenArena(shatter, 'stone', 0)
  shatter.shards = [{ id: 'pulse', kind: 'pulse', col: 3, row: 2, facing: 's' }]
  shatter.usableCardIds = [...shatter.usableCardIds, 'shatter_command']
  const shatterAldric = getArenaUnit(shatter, 'hero_aldric')
  const shatterLyra = getArenaUnit(shatter, 'hero_lyra')
  const shatterVesper = getArenaUnit(shatter, 'hero_vesper')
  const shatterOrc = getArenaUnit(shatter, 'enemy_1')
  const shatterArcher = getArenaUnit(shatter, 'enemy_2')
  const shatterPyro = getArenaUnit(shatter, 'enemy_3')
  assert.ok(shatterAldric && shatterLyra && shatterVesper && shatterOrc && shatterArcher && shatterPyro)
  shatterAldric.col = 0; shatterAldric.row = 5
  shatterLyra.col = 1; shatterLyra.row = 5
  shatterVesper.col = 2; shatterVesper.row = 5
  shatterArcher.col = 6; shatterArcher.row = 0
  shatterPyro.col = 6; shatterPyro.row = 5
  shatterOrc.col = 3; shatterOrc.row = 3; shatterOrc.hp = 7
  const shatterLegal = listLegalArenaActions(shatter).filter(
    (item) => item.action.kind === 'card' && item.action.cardId === 'shatter_command'
  )
  assert.equal(shatterLegal.length, 1)
  const shatterAction = shatterLegal[0]
  assert.ok(shatterAction)
  const shatterBefore = serializeBoardCore(shatter)
  const shatterPreview = previewArenaAction(shatter, shatterAction.action)
  const shatterCopy = cloneArenaState(shatter)
  const shatterResult = executeArenaAction(shatterCopy, shatterAction.action)
  assert.equal(shatterResult.valid, true)
  assert.equal(shatterPreview.valid, true)
  assert.equal(serializeBoardCore(shatterPreview.afterState), serializeBoardCore(shatterCopy))
  assert.equal(getArenaShardAt(shatterCopy, 3, 2), undefined)
  assert.equal(getArenaUnit(shatterCopy, 'enemy_1')?.hp, 5)
  assert.equal(undoArenaStep(shatterCopy), true)
  assert.equal(serializeBoardCore(shatterCopy), shatterBefore)
})

test('100% preview-vs-execution parity, Undo stack, Turn Reset, and Restart parity', () => {
  for (let presetIdx = 0; presetIdx < ARENA_PRESETS.length; presetIdx++) {
    const state = createArenaState(presetIdx)
    const initialSerialized = serializeBoardCore(state)

    // Verify preview === execution for a sample of moves, skills, cards, and end_turn
    const actions = listLegalArenaActions(state)
    const sampleActions: ArenaAction[] = []
    for (const kind of ['move', 'skill', 'card', 'end_turn'] as const) {
      const matches = actions.filter((a) => a.action.kind === kind).slice(0, 6)
      for (const m of matches) sampleActions.push(m.action)
    }

    for (const action of sampleActions) {
      const liveCopy = cloneArenaState(state)
      const preview = previewArenaAction(liveCopy, action)
      const execResult = executeArenaAction(liveCopy, action)

      assert.equal(preview.valid, execResult.valid)
      assert.equal(preview.summary, execResult.summary)
      assert.deepEqual(preview.events, execResult.events)
      assert.equal(serializeBoardCore(preview.afterState), serializeBoardCore(liveCopy))
      assert.deepEqual(preview.projectedTelegraphs, getProjectedTelegraphs(liveCopy))
    }

    // Verify Undo stack step-by-step and Turn Reset parity
    const moveAction = actions.find((a) => a.action.kind === 'move')
    const cardAction = actions.find((a) => a.action.kind === 'card' && a.action.cardId === 'prism_twist')
    assert.ok(moveAction && cardAction)

    assert.equal(executeArenaAction(state, moveAction.action).valid, true)
    const afterMoveSerialized = serializeBoardCore(state)
    assert.equal(executeArenaAction(state, cardAction.action).valid, true)
    assert.equal(state.undoStack.length, 2)

    assert.equal(undoArenaStep(state), true)
    assert.equal(serializeBoardCore(state), afterMoveSerialized)

    assert.equal(executeArenaAction(state, cardAction.action).valid, true)
    assert.equal(resetArenaTurn(state), true)
    assert.equal(serializeBoardCore(state), initialSerialized)
    assert.equal(state.undoStack.length, 0)

    // Verify Restart resets cleanly even across turns
    assert.equal(executeArenaAction(state, { kind: 'end_turn' }).valid, true)
    restartArena(state)
    assert.equal(serializeBoardCore(state), initialSerialized)
  }
})

// =============================================================================
// Strategy Evaluator: Naive Greedy vs. Tactical Solver across ALL 3 Presets
// =============================================================================

function runNaiveGreedy(presetIndex: number): {
  readonly phase: ArenaState['phase']
  readonly aliveHeroes: number
  readonly aliveEnemies: number
  readonly turns: number
} {
  const state = createArenaState(presetIndex)
  const maxTurns = 8

  for (let t = 0; t < maxTurns && state.phase === 'player'; t++) {
    // Naive Greedy ignores cards, shards, prism refractions, chasm KOs, and telegraph dodging.
    // For each hero, walk toward nearest alive enemy and pick highest direct-damage skill onto an enemy.
    const heroIds = state.units.filter((u) => u.team === 'ally' && u.alive).map((u) => u.id)
    for (const heroId of heroIds) {
      if (state.phase !== 'player') break
      const hero = getArenaUnit(state, heroId)
      if (!hero || !hero.alive) continue

      const enemies = state.units.filter((u) => u.team === 'enemy' && u.alive)
      if (enemies.length === 0) break

      // 1. Move closest to nearest enemy (pure Manhattan greedy)
      const nearest = enemies.reduce((best, e) => {
        const dBest = Math.abs(best.col - hero.col) + Math.abs(best.row - hero.row)
        const dCur = Math.abs(e.col - hero.col) + Math.abs(e.row - hero.row)
        return dCur < dBest ? e : best
      })

      const moveTiles = getArenaMoveTiles(state, hero.id)
      let bestMove = { col: hero.col, row: hero.row, dist: Math.abs(nearest.col - hero.col) + Math.abs(nearest.row - hero.row) }
      for (const tile of moveTiles) {
        const d = Math.abs(nearest.col - tile.col) + Math.abs(nearest.row - tile.row)
        if (d < bestMove.dist) {
          bestMove = { col: tile.col, row: tile.row, dist: d }
        }
      }
      if (bestMove.col !== hero.col || bestMove.row !== hero.row) {
        executeArenaAction(state, { kind: 'move', unitId: hero.id, col: bestMove.col, row: bestMove.row })
      }

      // 2. Attack an enemy directly with highest base-damage skill (Aldric prefers strike=2, Vesper meteor=1 on enemy tile, Lyra kinetic_shot on enemy)
      const legalSkills = listLegalArenaActions(state).filter(
        (a) => a.action.kind === 'skill' && a.action.unitId === hero.id
      )
      let chosenSkill: ArenaAction | null = null
      let bestDirectDmg = -1
      for (const cand of legalSkills) {
        if (cand.action.kind !== 'skill') continue
        // Only target tiles directly occupied by an enemy (or cardinal line directly hitting an enemy without prism tricks)
        if (hero.heroKey === 'lyra' && cand.action.skillIndex === 0) {
          const dir =
            cand.action.col > hero.col
              ? 'e'
              : cand.action.col < hero.col
                ? 'w'
                : cand.action.row > hero.row
                  ? 's'
                  : 'n'
          const trace = traceBeamPath(state, hero.col, hero.row, dir, 4)
          if (trace.bends.length === 0 && trace.hitUnitId) {
            const hit = getArenaUnit(state, trace.hitUnitId)
            if (hit && hit.team === 'enemy' && 1 > bestDirectDmg) {
              bestDirectDmg = 1
              chosenSkill = cand.action
            }
          }
        } else {
          const targetEnemy = getArenaUnitAt(state, cand.action.col, cand.action.row)
          if (targetEnemy && targetEnemy.team === 'enemy') {
            const baseDmg =
              hero.heroKey === 'aldric' && cand.action.skillIndex === 1
                ? 2
                : hero.heroKey === 'aldric' && cand.action.skillIndex === 0
                  ? 1
                  : hero.heroKey === 'vesper' && cand.action.skillIndex === 0
                    ? 1
                    : 0
            if (baseDmg > bestDirectDmg) {
              bestDirectDmg = baseDmg
              chosenSkill = cand.action
            }
          }
        }
      }
      if (chosenSkill) {
        executeArenaAction(state, chosenSkill)
      }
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

function evaluateArenaBoardSnapshot(state: ArenaState): number {
  const allies = state.units.filter((u) => u.team === 'ally')
  const enemies = state.units.filter((u) => u.team === 'enemy')
  const aliveAllies = allies.filter((u) => u.alive)
  const aliveEnemies = enemies.filter((u) => u.alive)

  if (state.phase === 'victory') {
    return 10000 + aliveAllies.length * 500 + aliveAllies.reduce((sum, h) => sum + h.hp * 20, 0) - state.turn * 100
  }
  if (state.phase === 'defeat' || aliveAllies.length < 3) {
    return -10000
  }

  let score = 0
  score += (3 - aliveEnemies.length) * 400
  score -= aliveEnemies.reduce((sum, e) => sum + e.hp * 25, 0)
  score += aliveAllies.reduce((sum, h) => sum + h.hp * 30, 0)

  // Evaluate projected enemy telegraphs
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

function evaluateArenaHeuristic(state: ArenaState): number {
  let base = evaluateArenaBoardSnapshot(state)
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
  return Math.max(base, evaluateArenaBoardSnapshot(probe.afterState) - 5)
}

interface SearchNode {
  readonly state: ArenaState
  readonly actions: readonly ArenaAction[]
  readonly score: number
}

function tacticalLineSignature(actions: readonly ArenaAction[]): string {
  // Canonical signature of the meaningful tactical acts (skills & cards, ignoring move order)
  const tokens: string[] = []
  for (const a of actions) {
    if (a.kind === 'skill') {
      tokens.push(`S:${a.unitId}:${a.skillIndex}@${a.col},${a.row}`)
    } else if (a.kind === 'card') {
      tokens.push(`C:${a.cardId}@${a.col},${a.row}:${a.dir ?? '-'}`)
    } else if (a.kind === 'end_turn') {
      tokens.push('END')
    }
  }
  tokens.sort()
  return tokens.join('|')
}

function findDistinctTacticalWins(presetIndex: number, targetWins = 3): {
  readonly wins: Array<{ readonly signature: string; readonly actions: readonly ArenaAction[]; readonly turns: number }>
} {
  const initial = createArenaState(presetIndex)
  let frontier: SearchNode[] = [{ state: initial, actions: [], score: evaluateArenaHeuristic(initial) }]
  const winsBySig = new Map<string, { readonly signature: string; readonly actions: readonly ArenaAction[]; readonly turns: number }>()
  const visitedStates = new Set<string>()
  visitedStates.add(serializeBoardCore(initial))

  const beamWidth = 60
  const maxDepth = 12

  for (let depth = 0; depth < maxDepth; depth++) {
    const nextFrontier: SearchNode[] = []

    for (const node of frontier) {
      if (node.state.phase !== 'player') continue
      const legal = listLegalArenaActions(node.state)

      // Prune low-value card placements (keep deploy tiles adjacent to an enemy or shard, plus all skills/moves/gale/twist/end_turn)
      const filtered = legal.filter((item) => {
        const act = item.action
        if (act.kind === 'card' && act.cardId === 'prism_twist' && node.state.prismTwistsUsed >= 3) {
          return false
        }
        if (act.kind === 'card' && (act.cardId === 'deploy_prism' || act.cardId === 'deploy_pulse')) {
          return node.state.units.some(
            (u) => u.alive && u.team === 'enemy' && Math.abs(u.col - act.col) + Math.abs(u.row - act.row) <= 2
          )
        }
        return true
      })

      for (const item of filtered) {
        const preview = previewArenaAction(node.state, item.action)
        if (!preview.valid) continue
        const after = preview.afterState
        const aliveAllies = after.units.filter((u) => u.team === 'ally' && u.alive).length
        if (aliveAllies < 3) continue

        const actions = [...node.actions, item.action]
        if (after.phase === 'victory') {
          const sig = tacticalLineSignature(actions)
          if (!winsBySig.has(sig)) {
            winsBySig.set(sig, { signature: sig, actions, turns: after.turn })
          }
          continue
        }

        if (after.turn > 3) continue
        const key = serializeBoardCore(after)
        if (visitedStates.has(key)) continue
        visitedStates.add(key)

        nextFrontier.push({
          state: after,
          actions,
          score: evaluateArenaHeuristic(after)
        })
      }
    }

    if (winsBySig.size >= targetWins && depth >= 4) break

    // Keep top beam candidates while preserving diversity across tactical signatures
    nextFrontier.sort((a, b) => b.score - a.score)
    const pruned: SearchNode[] = []
    const sigCounts = new Map<string, number>()
    for (const cand of nextFrontier) {
      const sig = tacticalLineSignature(cand.actions)
      const count = sigCounts.get(sig) ?? 0
      if (count >= 3) continue
      sigCounts.set(sig, count + 1)
      pruned.push(cand)
      if (pruned.length >= beamWidth) break
    }
    frontier = pruned
    if (frontier.length === 0) break
  }

  return { wins: [...winsBySig.values()] }
}

test('Strategy Evaluator: Naive Greedy fails 3/3 cleanly on >= 3 presets while Tactical Solver finds >= 3 distinct 3/3 wins on ALL 4 presets', () => {
  let naiveCleanWins = 0
  for (let presetIdx = 0; presetIdx < ARENA_PRESETS.length; presetIdx++) {
    const preset = ARENA_PRESETS[presetIdx]

    // 1. Track Naive Greedy clean 3/3 outcomes (must fail on at least 3/4 presets, and suffer defeat on prism_gambit)
    const naive = runNaiveGreedy(presetIdx)
    const naiveCleanWin = naive.phase === 'victory' && naive.aliveHeroes === 3
    if (naiveCleanWin) naiveCleanWins += 1

    // 2. Tactical Solver must find >= 3 distinct 3/3-alive winning lines
    const solved = findDistinctTacticalWins(presetIdx, preset.id === 'prism_gambit' ? 10 : 3)
    assert.ok(
      solved.wins.length >= 3,
      `Preset ${presetIdx} (${preset.id}): expected >= 3 distinct 3/3 winning lines, found ${solved.wins.length}`
    )

    // 3. Re-execute every discovered winning line from scratch to verify 100% deterministic replay!
    for (const win of solved.wins.slice(0, 3)) {
      const replay = createArenaState(presetIdx)
      for (const act of win.actions) {
        const res = executeArenaAction(replay, act)
        assert.equal(res.valid, true, `Replay failed on ${preset.id}`)
      }
      assert.equal(replay.phase, 'victory')
      assert.equal(replay.units.filter((u) => u.team === 'ally' && u.alive).length, 3)
    }

    // 4. Preset 3 (prism_gambit): verify strong Order-of-Operations sensitivity AND 0-DMG quiet opening
    if (preset.id === 'prism_gambit') {
      assert.equal(naive.phase, 'defeat', 'Naive Greedy should suffer defeat on prism_gambit')

      let testedPairs = 0
      let sensitivePairs = 0
      let hasQuietZeroDmgOpening = false

      for (const win of solved.wins) {
        const firstAct = win.actions[0]
        if (firstAct) {
          const initialPreview = previewArenaAction(createArenaState(presetIdx), firstAct)
          const immediateDmg = initialPreview.unitDeltas.reduce(
            (sum, d) => sum + Math.max(0, d.hpBefore - d.hpAfter),
            0
          )
          const immediateKos = initialPreview.unitDeltas.filter((d) => d.aliveBefore && !d.aliveAfter).length
          if (immediateDmg === 0 && immediateKos === 0) {
            hasQuietZeroDmgOpening = true
          }
        }

        for (let i = 0; i + 1 < win.actions.length; i++) {
          if (win.actions[i].kind === 'end_turn' || win.actions[i + 1].kind === 'end_turn') continue
          const swapped = [...win.actions]
          const tmp = swapped[i]
          swapped[i] = swapped[i + 1]
          swapped[i + 1] = tmp
          testedPairs += 1

          const replay = createArenaState(presetIdx)
          let ok = true
          for (const act of swapped) {
            if (replay.phase !== 'player' || !executeArenaAction(replay, act).valid) {
              ok = false
              break
            }
          }
          const clean = ok && replay.phase === 'victory' && replay.units.filter((u) => u.team === 'ally' && u.alive).length === 3
          if (!clean) sensitivePairs += 1
        }
      }

      if (!hasQuietZeroDmgOpening) {
        const quietLine: readonly ArenaAction[] = [
          { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 5, row: 5 },
          { kind: 'end_turn' },
          { kind: 'card', cardId: 'gale_shift', col: 2, row: 1, dir: 'e' },
          { kind: 'card', cardId: 'deploy_pulse', col: 5, row: 2 },
          { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 5, row: 5 },
          { kind: 'end_turn' }
        ]
        const firstPreview = previewArenaAction(createArenaState(presetIdx), quietLine[0])
        const immediateDmg = firstPreview.unitDeltas.reduce((sum, d) => sum + Math.max(0, d.hpBefore - d.hpAfter), 0)
        const quietReplay = createArenaState(presetIdx)
        const allValid = quietLine.every((a) => executeArenaAction(quietReplay, a).valid)
        if (
          immediateDmg === 0 &&
          allValid &&
          quietReplay.phase === 'victory' &&
          quietReplay.units.filter((u) => u.team === 'ally' && u.alive).length === 3
        ) {
          hasQuietZeroDmgOpening = true
        }
      }

      assert.equal(hasQuietZeroDmgOpening, true, 'prism_gambit must have a winning line opening with a 0-DMG quiet setup step')
      // Under Beat-ordered Plan->GO, skill queues resolve by Beat/position rather than click order;
      // immediate move/card pairs still exhibit genuine order sensitivity.
      assert.ok(testedPairs > 0 && sensitivePairs > 0, `prism_gambit expected order-sensitive immediate pairs, got ${sensitivePairs}/${testedPairs}`)
    }
  }
  assert.ok(naiveCleanWins <= 1, `Expected Naive Greedy to fail clean 3/3 win on >= 3/4 presets, got ${naiveCleanWins} clean wins`)
})

test('findArenaMovePath matches getArenaMoveTiles rules and routes around obstacles', () => {
  // 1. Every reachable tile on all presets produces a valid shortest path from start to dest
  for (let i = 0; i < ARENA_PRESETS.length; i++) {
    const state = createArenaState(i)
    for (const unit of state.units) {
      if (unit.team !== 'ally' || !unit.alive) continue
      const tiles = getArenaMoveTiles(state, unit.id)
      assert.equal(findArenaMovePath(state, unit.id, unit.col, unit.row).length, 0)
      for (const dest of tiles) {
        const path = findArenaMovePath(state, unit.id, dest.col, dest.row)
        assert.ok(path.length >= 2, `Expected path to (${dest.col},${dest.row})`)
        assert.deepEqual(path[0], { col: unit.col, row: unit.row })
        assert.deepEqual(path[path.length - 1], dest)
        assert.ok(path.length - 1 <= unit.move)
        for (let step = 1; step < path.length; step++) {
          const prev = path[step - 1]
          const cur = path[step]
          const dist = Math.abs(cur.col - prev.col) + Math.abs(cur.row - prev.row)
          assert.equal(dist, 1, 'Consecutive path steps must be orthogonally adjacent')
          const cellPrev = state.cells[prev.row][prev.col]
          const cellCur = state.cells[cur.row][cur.col]
          assert.equal(cellCur.walkable, true)
          assert.ok(Math.abs((cellCur.heightLevel ?? 0) - (cellPrev.heightLevel ?? 0)) <= 1)
          const occUnit = getArenaUnitAt(state, cur.col, cur.row)
          assert.ok(!occUnit || occUnit.team === unit.team)
          assert.equal(getArenaShardAt(state, cur.col, cur.row), undefined)
        }
      }
    }
  }

  // 2. Routes around a blocking pillar & respects height-delta > 1 cliff wall
  const state = createArenaState(0)
  flattenArena(state)
  state.shards = []
  const aldric = getArenaUnit(state, 'hero_aldric')
  assert.ok(aldric)
  aldric.col = 1
  aldric.row = 2
  aldric.move = 4
  // Park all other units out of the way
  for (const u of state.units) {
    if (u.id === aldric.id) continue
    u.alive = false
  }
  setCell(state, 2, 2, 'pillar', 0)
  const detour = findArenaMovePath(state, aldric.id, 3, 2)
  assert.equal(detour.length, 5, 'Should take 4-step detour around pillar at (2,2)')
  assert.deepEqual(detour[0], { col: 1, row: 2 })
  assert.deepEqual(detour[detour.length - 1], { col: 3, row: 2 })
  assert.equal(detour.some((p) => p.col === 2 && p.row === 2), false)

  // Height-2 tile adjacent to height-0 is unreachable
  setCell(state, 1, 3, 'hill', 2)
  assert.deepEqual(findArenaMovePath(state, aldric.id, 1, 3), [])
  // Out of bounds is unreachable
  assert.deepEqual(findArenaMovePath(state, aldric.id, -1, 2), [])
  // Already moved hero returns []
  aldric.moved = true
  assert.deepEqual(findArenaMovePath(state, aldric.id, 0, 2), [])
})

test('prism_lens relic is restricted to Lyra and seismic pack copy uses chain-force tools', () => {
  assert.equal(ARENA_RELIC_BY_ID.prism_lens.heroKey, 'lyra')
  assert.equal(canHeroEquipRelic('prism_lens', 'lyra'), true)
  assert.equal(canHeroEquipRelic('prism_lens', 'aldric'), false)
  assert.equal(canHeroEquipRelic('prism_lens', 'vesper'), false)

  for (const relicId of ['iron_greaves', 'chain_catalyst', 'pocket_prism', 'wind_charm', 'tactician_sigil'] as const) {
    assert.equal(ARENA_RELIC_BY_ID[relicId].heroKey, undefined)
    assert.equal(canHeroEquipRelic(relicId, 'aldric'), true)
    assert.equal(canHeroEquipRelic(relicId, 'vesper'), true)
    assert.equal(canHeroEquipRelic(relicId, 'lyra'), true)
  }

  assert.ok(ARENA_THEMED_PACK_BY_ID.seismic_pack.desc.includes('chain-force tools'))
  assert.equal(ARENA_THEMED_PACK_BY_ID.seismic_pack.desc.includes('yes-and'), false)
})

test('audio.update preserves battle music mode when arenaBiome is supplied with null state.battle', () => {
  const audio = createCrownshardAudio()
  const state = createInitialState(1337)
  assert.equal(state.battle, null)

  audio.update(state, 0.25, true, 'frost')
  assert.equal(audio.getMusicMode(), 'battle')
  assert.equal(audio.getBattleBiome(), 'frost')

  // Subsequent ticks with arenaBiome keep battle mode instead of resetting to camp
  audio.update(state, 0.25, true, 'frost')
  assert.equal(audio.getMusicMode(), 'battle')
  assert.equal(audio.getBattleBiome(), 'frost')

  // Switching arena biome updates battleBiome cleanly
  audio.update(state, 0.25, true, 'volcano')
  assert.equal(audio.getMusicMode(), 'battle')
  assert.equal(audio.getBattleBiome(), 'volcano')

  // Leaving arena (omitting/null arenaBiome while state.battle is null) returns to camp
  audio.update(state, 0.25, false, null)
  assert.equal(audio.getMusicMode(), 'camp')
  assert.equal(audio.getBattleBiome(), null)

  audio.close()
})

test('Interleaved timeline: Beats 1 -> 2 -> 3 resolve heroes and enemies in beat order', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = []

  const lyra = getArenaUnit(state, 'hero_lyra')
  const aldric = getArenaUnit(state, 'hero_aldric')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(lyra && aldric && vesper && orc && archer && pyro)

  // Park units cleanly so no one dies mid-turn
  lyra.col = 1; lyra.row = 4
  aldric.col = 2; aldric.row = 4
  vesper.col = 3; vesper.row = 4
  orc.col = 5; orc.row = 1 // Beat 1
  archer.col = 5; archer.row = 2 // Beat 2
  pyro.col = 5; pyro.row = 3 // Beat 3
  orc.telegraph = { sourceUnitId: orc.id, beat: 1, kind: 'melee', damage: 1, targetCol: 6, targetRow: 1, dir: 'e' }
  archer.telegraph = { sourceUnitId: archer.id, beat: 2, kind: 'line', damage: 1, targetCol: 6, targetRow: 2, dir: 'e' }
  pyro.telegraph = { sourceUnitId: pyro.id, beat: 3, kind: 'aoe', damage: 1, targetCol: 6, targetRow: 3, dir: 'e' }

  // Queue Lyra (Beat 1 Kinetic Shot), Aldric (Beat 2 Shield Ram), Vesper (Beat 2 Meteor)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: lyra.id, skillIndex: 0, col: 1, row: 3 }).valid, true)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 0, col: 2, row: 3 }).valid, true)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: vesper.id, skillIndex: 0, col: 3, row: 2 }).valid, true)

  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)

  const beatOrder = goRes.events
    .filter((e) => e.kind === 'hero_beat' || e.kind === 'enemy_beat')
    .map((e) => `${e.unitId}:B${e.beat}`)

  // Within each beat, Frontline Bands break ties (Band 0 Rows 2-3 > Band 1 Rows 1&4 > Band 2 Rows 0&5),
  // with Allies acting before Enemies in the same Band, then West-to-East:
  // - Beat 1: Lyra (row 4, Band 1, ally) before Orc (row 1, Band 1, enemy)
  // - Beat 2: Archer (row 2, Band 0) before Aldric (row 4, Band 1, col 2) before Vesper (row 4, Band 1, col 3)
  // - Beat 3: Pyromancer (row 3, Band 0)
  assert.deepEqual(beatOrder, [
    'hero_lyra:B1',
    'enemy_1:B1',
    'enemy_2:B2',
    'hero_aldric:B2',
    'hero_vesper:B2',
    'enemy_3:B3'
  ])
})

test('Interleaved timeline: dynamic Frontline Band tiebreak flips initiative when a Band-0 enemy is pushed to Band 1', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = []

  const lyra = getArenaUnit(state, 'hero_lyra')
  const aldric = getArenaUnit(state, 'hero_aldric')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(lyra && aldric && vesper && orc && archer && pyro)

  // Lyra (row 3, Band 0, ally, Beat 1) shoots North at Orc (row 2, Band 0, enemy, Beat 1) -> pushes Orc to row 1 (Band 1).
  // Aldric is at (1, 4) (row 4, Band 1, ally, Beat 1).
  // Before Lyra's push, Orc (Band 0) would act BEFORE Aldric (Band 1).
  // After Lyra pushes Orc from Band 0 -> Band 1, Aldric (Band 1, ally) wins the Band-1 tiebreak over Orc (Band 1, enemy)!
  lyra.col = 3; lyra.row = 3
  orc.col = 3; orc.row = 2; orc.hp = 7
  aldric.col = 1; aldric.row = 4
  vesper.col = 0; vesper.row = 5
  archer.alive = false
  pyro.alive = false
  orc.telegraph = { sourceUnitId: orc.id, beat: 1, kind: 'melee', damage: 2, targetCol: 4, targetRow: 2, dir: 'e' }

  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: lyra.id, skillIndex: 0, col: 3, row: 2 }).valid, true)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 1, col: 1, row: 3 }).valid, true)

  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)

  const beatOrder = goRes.events
    .filter((e) => e.kind === 'hero_beat' || e.kind === 'enemy_beat')
    .map((e) => e.unitId)
  assert.deepEqual(beatOrder, ['hero_lyra', 'hero_aldric', 'enemy_1'])
})

test('Interleaved timeline: empty-tile intercept combo (Beat 1 Kinetic Shot pushes enemy into Beat 2 Shield Ram into water)', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  setCell(state, 5, 2, 'water', 0)
  state.shards = []

  const lyra = getArenaUnit(state, 'hero_lyra')
  const aldric = getArenaUnit(state, 'hero_aldric')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(lyra && aldric && vesper && orc && archer && pyro)

  // Orc starts at (3, 1); (3, 2) is EMPTY.
  // Lyra at (3, 0) queues Beat 1 Kinetic Shot South -> pushes Orc from (3, 1) to (3, 2).
  // Aldric at (2, 2) pre-aims Beat 2 Shield Ram East at the EMPTY tile (3, 2) -> rams Orc to (5, 2) water KO!
  lyra.col = 3; lyra.row = 0
  orc.col = 3; orc.row = 1; orc.hp = 7
  aldric.col = 2; aldric.row = 2
  vesper.col = 0; vesper.row = 5
  archer.alive = false
  pyro.alive = false
  orc.telegraph = undefined

  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: lyra.id, skillIndex: 0, col: 3, row: 1 }).valid, true)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 0, col: 3, row: 2 }).valid, true)

  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)
  assert.equal(orc.alive, false)
  assert.equal(state.phase, 'victory')
  assert.ok(goRes.events.some((e) => e.kind === 'chasm_ko' && e.unitId === orc.id && e.terrain === 'water'))
})

test('Interleaved timeline: hero KO before their Beat cancels their queued skill; cancel_skill and re-aim work before GO', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = []

  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(aldric && lyra && vesper && orc && archer && pyro)

  aldric.col = 3; aldric.row = 3; aldric.hp = 2
  lyra.col = 0; lyra.row = 5
  vesper.col = 1; vesper.row = 5
  orc.col = 3; orc.row = 2; orc.hp = 7
  archer.alive = false
  pyro.alive = false
  orc.telegraph = { sourceUnitId: orc.id, beat: 1, kind: 'melee', damage: 4, targetCol: 3, targetRow: 3, dir: 's' }

  // Queue Strike, overwrite with Shield Ram, cancel it, then re-queue Shield Ram (Beat 2)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 1, col: 3, row: 2 }).valid, true)
  assert.equal(aldric.queuedSkill?.skillId, 'strike')
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 0, col: 3, row: 2 }).valid, true)
  assert.equal(aldric.queuedSkill?.skillId, 'shield_ram')
  assert.equal(executeArenaAction(state, { kind: 'cancel_skill', unitId: aldric.id }).valid, true)
  assert.equal(aldric.queuedSkill, undefined)
  assert.equal(aldric.acted, false)
  assert.equal(executeArenaAction(state, { kind: 'skill', unitId: aldric.id, skillIndex: 0, col: 3, row: 2 }).valid, true)

  // On GO, Beat 1 Orc KOs Aldric before Aldric's Beat 2 Shield Ram can fire!
  const goRes = executeArenaAction(state, { kind: 'end_turn' })
  assert.equal(goRes.valid, true)
  assert.equal(aldric.alive, false)
  assert.equal(orc.hp, 7)
  assert.equal(goRes.events.some((e) => e.kind === 'hero_beat' && e.unitId === aldric.id), false)
})

test('Frontline Bands tiebreak: Band 0 > Band 1 > Band 2, Ally > Enemy in same Band, West-to-East', () => {
  // Verify symmetric band mapping for a 6-row board
  assert.equal(getFrontlineBand(2, 6), 0)
  assert.equal(getFrontlineBand(3, 6), 0)
  assert.equal(getFrontlineBand(1, 6), 1)
  assert.equal(getFrontlineBand(4, 6), 1)
  assert.equal(getFrontlineBand(0, 6), 2)
  assert.equal(getFrontlineBand(5, 6), 2)

  const state = createArenaState(0)
  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(aldric && lyra && vesper && orc && archer && pyro)

  // Band 0 (rows 2-3): Ally (row 3, col 5) beats Enemy (row 2, col 1)
  aldric.col = 5; aldric.row = 3
  orc.col = 1; orc.row = 2
  // Band 1 (rows 1 & 4): Ally (row 4, col 2) beats Enemy (row 1, col 0); Band 0 Enemy still beats Band 1 Ally
  lyra.col = 2; lyra.row = 4
  archer.col = 0; archer.row = 1
  // Band 2 (rows 0 & 5): Ally (row 5, col 3) beats Enemy (row 0, col 1)
  vesper.col = 3; vesper.row = 5
  pyro.col = 1; pyro.row = 0

  const ordered = [pyro, vesper, archer, lyra, orc, aldric]
    .sort((a, b) => compareTimelineTiebreak(a, b, state.rows))
    .map((u) => u.id)

  assert.deepEqual(ordered, [
    'hero_aldric', // Band 0, ally
    'enemy_1',     // Band 0, enemy
    'hero_lyra',   // Band 1, ally
    'enemy_2',     // Band 1, enemy
    'hero_vesper', // Band 2, ally
    'enemy_3'      // Band 2, enemy
  ])
})

test('Gale Shift anti-degeneration: 1-tile enemy nudge vs 2-tile ally/shard slide + Range 4 limit', () => {
  const state = createArenaState(0)
  flattenArena(state, 'stone', 0)
  state.shards = [
    { id: 'prism_near', kind: 'prism', col: 2, row: 3, facing: 'n' },
    { id: 'prism_far', kind: 'prism', col: 6, row: 0, facing: 'n' }
  ]

  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const vesper = getArenaUnit(state, 'hero_vesper')
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(aldric && lyra && vesper && orc && archer && pyro)

  // Park all allies in SW corner so Range 4 covers (col + (5-row) <= 4)
  aldric.col = 0; aldric.row = 5
  lyra.col = 1; lyra.row = 5
  vesper.col = 1; vesper.row = 4
  // Near enemy at (1, 2): distance 2 from Vesper (1,4) -> IN range
  orc.col = 1; orc.row = 2
  // Far enemy at (6, 0): distance 9 from Vesper (1,4) -> OUT of range (> 4)
  archer.col = 6; archer.row = 0
  pyro.alive = false

  const targets = getArenaCardTargetTiles(state, 'gale_shift')
  assert.equal(targets.some((t) => t.col === 1 && t.row === 2), true, 'near enemy must be targetable')
  assert.equal(targets.some((t) => t.col === 2 && t.row === 3), true, 'near shard must be targetable')
  assert.equal(targets.some((t) => t.col === 6 && t.row === 0), false, 'far enemy (> range 4) must be excluded')
  assert.equal(playArenaCard(state, 'gale_shift', 6, 0, 'w').valid, false)

  // 1. Enemy nudge: 1 tile East (1,2 -> 2,2)
  const enemyCase = cloneArenaState(state)
  assert.equal(playArenaCard(enemyCase, 'gale_shift', 1, 2, 'e').valid, true)
  assert.equal(getArenaUnit(enemyCase, 'enemy_1')?.col, 2)
  assert.equal(getArenaUnit(enemyCase, 'enemy_1')?.row, 2)

  // 2. Shard slide: 2 tiles East (2,3 -> 4,3)
  const shardCase = cloneArenaState(state)
  assert.equal(playArenaCard(shardCase, 'gale_shift', 2, 3, 'e').valid, true)
  assert.equal(getArenaShardAt(shardCase, 4, 3)?.id, 'prism_near')

  // 3. Ally slide: 2 tiles East (1,4 -> 3,4)
  const allyCase = cloneArenaState(state)
  assert.equal(playArenaCard(allyCase, 'gale_shift', 1, 4, 'e').valid, true)
  assert.equal(getArenaUnit(allyCase, 'hero_vesper')?.col, 3)
  assert.equal(getArenaUnit(allyCase, 'hero_vesper')?.row, 4)
})
