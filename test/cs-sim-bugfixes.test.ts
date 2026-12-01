import test from 'node:test'
import assert from 'node:assert/strict'
import { collectAutoBattleCandidates } from '../examples/crownshard/crownshard/auto-battle.ts'
import { CHAPTERS, ENEMY_SPECS } from '../examples/crownshard/crownshard/data.ts'
import {
  DISCOVERY_TIP_BY_ID,
  checkDiscoveryTipForWorldMap
} from '../examples/crownshard/crownshard/discovery-tips.ts'
import {
  ENDLESS_BLESSING_IDS,
  applyAct1StageRoundBoundary,
  applyDisplacement,
  bondPairKey,
  createBossTelegraphZone,
  createInitialState,
  endPlayerTurn,
  executeAutoBattlePlan,
  getAct1StageMechanicStatus,
  planAutoBattleAction,
  prepareEndlessVictoryDraft,
  refreshHighlights,
  selectTile,
  serializeBattleState,
  startStageBattle,
  startWorldEventBattle,
  stepGame,
  validateBattleSnapshot
} from '../examples/crownshard/crownshard/simulation.ts'
import { computeFootprintWorldCenter, getUnitFootprintSize } from '../examples/crownshard/crownshard/expansion-act2.ts'

function find1x1BossStageId(): string {
  const ch = CHAPTERS.find(c =>
    c.enemies.some(e => {
      const spec = ENEMY_SPECS[e.id]
      return Boolean(spec?.isBoss && (spec.footprintSize ?? 1) === 1)
    })
  )
  assert.ok(ch, 'Expected at least one chapter with a 1x1 boss')
  return ch.id
}

test('Mid-move OA saved by Phoenix Grace settles hero cleanly on-tile without stacking or losing highlights', () => {
  const state = createInitialState(202)
  state.campaign.endlessRun = {
    seed: 202,
    currentWave: 1,
    activeBlessings: ['phoenix_grace'],
    pendingDraft: [],
    lastBiome: 'meadow'
  }
  const battle = startStageBattle(state, CHAPTERS[0].id, 1)
  battle.phoenixGraceUsed = false

  const hero = battle.units.find(u => u.team === 'ally')
  const enemy = battle.units.find(u => u.team === 'enemy' && u.range <= 1)
  assert.ok(hero && enemy)

  battle.phase = 'player'
  battle.activeUnitUid = hero.uid
  hero.hp = 1
  hero.shield = 0
  hero.moved = false
  hero.acted = false

  // Place enemy on an open walkable tile adjacent to hero so moving away triggers OA
  const adjDirs = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const
  const openAdj = adjDirs
    .map(([dc, dr]) => ({ col: hero.col + dc, row: hero.row + dr }))
    .find(
      p =>
        p.col >= 0 &&
        p.col < battle.cols &&
        p.row >= 0 &&
        p.row < battle.rows &&
        battle.cells[p.row][p.col].walkable &&
        !battle.units.some(u => u.alive && u.uid !== enemy.uid && u.col === p.col && u.row === p.row)
    )
  assert.ok(openAdj, 'Expected an open walkable tile adjacent to hero')
  enemy.col = openAdj.col
  enemy.row = openAdj.row
  const [ex, ey, ez] = computeFootprintWorldCenter(battle, enemy.col, enemy.row, getUnitFootprintSize(enemy))
  enemy.x = ex
  enemy.y = ey
  enemy.z = ez

  refreshHighlights(battle, state.campaign)
  const dest = battle.moveTiles.find(t => Math.abs(t.col - enemy.col) + Math.abs(t.row - enemy.row) >= 2)
  assert.ok(dest, 'Expected reachable move tile outside sentinel ZoC')

  const [startX, startY, startZ] = computeFootprintWorldCenter(battle, hero.col, hero.row, 1)
  assert.equal(selectTile(state, dest.col, dest.row), true)
  stepGame(state, 0.05)

  assert.equal(battle.phoenixGraceUsed, true, 'Phoenix Grace should have saved the hero')
  assert.equal(hero.alive, true)
  assert.equal(hero.path.length, 0)
  assert.equal(hero.moveProgress, 0, 'moveProgress must reset to 0 when movement is interrupted')
  assert.ok(Math.hypot(hero.x - startX, hero.z - startZ) < 1e-6, 'Hero world position must stay snapped to tile center')
  assert.ok(Math.abs(hero.y - startY) < 1e-6, 'Hero y must not freeze mid-hop')
  assert.ok(battle.targetTiles.length > 0, 'Highlights must refresh so the surviving hero can still attack')
  assert.equal(battle.pendingAction, null)

  const snap = serializeBattleState(battle, state.campaign.seed)
  assert.ok(snap && validateBattleSnapshot(snap), 'Battle snapshot must remain valid after mid-move revive')
})

test('Mid-move OA saved by Phoenix Grace while stepping through an ally unstacks units cleanly', () => {
  const state = createInitialState(203)
  state.campaign.endlessRun = {
    seed: 203,
    currentWave: 1,
    activeBlessings: ['phoenix_grace'],
    pendingDraft: [],
    lastBiome: 'meadow'
  }
  const battle = startStageBattle(state, CHAPTERS[0].id, 1)
  battle.phoenixGraceUsed = false

  const allies = battle.units.filter(u => u.team === 'ally')
  const hero = allies[0]
  const bystander = allies[1]
  const sentinel = battle.units.find(u => u.team === 'enemy' && u.range <= 1)
  assert.ok(hero && bystander && sentinel)

  battle.phase = 'player'
  battle.activeUnitUid = hero.uid
  hero.hp = 1
  hero.shield = 0
  hero.moved = false
  hero.acted = false

  // Position hero temporarily on bystander's tile with a remaining path step (simulating step 2 of a pass-through)
  const targetCol = bystander.col + 1
  const targetRow = bystander.row
  hero.col = bystander.col
  hero.row = bystander.row
  hero.path = [{ col: targetCol, row: targetRow }]
  hero.moveProgress = 0
  sentinel.col = bystander.col
  sentinel.row = bystander.row + 1

  stepGame(state, 0.05)

  assert.equal(battle.phoenixGraceUsed, true)
  assert.equal(hero.alive, true)
  assert.ok(
    hero.col !== bystander.col || hero.row !== bystander.row,
    'Surviving hero must not remain stacked on the bystander ally tile'
  )
  const snap = serializeBattleState(battle, state.campaign.seed)
  assert.ok(snap && validateBattleSnapshot(snap), 'Unstacked battle snapshot must pass validation')
})

test('Champion Relentless Momentum KO Empower persists into Champion next turn', () => {
  const state = createInitialState(101)
  state.campaign.heroes.push({
    uid: 'hero_test_champ',
    heroId: 'champion',
    stars: 1,
    level: 1,
    xp: 0,
    weaponUid: null,
    armorUid: null,
    relicUid: null
  })
  state.campaign.squadUids[0] = 'hero_test_champ'

  const battle = startStageBattle(state, CHAPTERS[0].id)
  const champ = battle.units.find(u => u.team === 'ally' && u.heroId === 'champion')
  const enemy = battle.units.find(u => u.team === 'enemy')
  assert.ok(champ && enemy)

  battle.phase = 'player'
  battle.activeUnitUid = champ.uid
  champ.ct = 100
  champ.acted = false
  champ.moved = false
  champ.empowerTurns = 0
  enemy.col = champ.col + 1
  enemy.row = champ.row
  enemy.hp = 1
  enemy.shield = 0

  refreshHighlights(battle, state.campaign)
  assert.equal(selectTile(state, enemy.col, enemy.row), true)
  assert.equal(enemy.alive, false)
  assert.equal(champ.empowerTurns, 2, 'KO should grant 2 empowerTurns so 1 remains after next turn-start tick')

  endPlayerTurn(state)
  let guard = 0
  while (guard++ < 400) {
    const phase: string = battle.phase
    if (phase === 'victory' || phase === 'defeat') break
    if (phase === 'player' && battle.activeUnitUid === champ.uid) break
    if (phase === 'player') endPlayerTurn(state)
    else stepGame(state, 0.05)
  }
  assert.equal(battle.activeUnitUid, champ.uid, 'Champion should reach their next turn')
  assert.equal(champ.empowerTurns, 1, 'Champion must still have active Empower on their next turn')
})

test('Offensive Bonded Tactics CT bonus preserves active hero CT overflow instead of clamping to 100', () => {
  const state = createInitialState(303)
  // Knight (vanguard) + Archer (ranged) => Phalanx Overwatch (Rank 3 gives +10 CT to actor)
  state.campaign.heroBonds[bondPairKey('knight', 'archer')] = 12
  const battle = startStageBattle(state, CHAPTERS[0].id)
  const knight = battle.units.find(u => u.team === 'ally' && u.heroId === 'knight')
  const archer = battle.units.find(u => u.team === 'ally' && u.heroId === 'archer')
  const enemy = battle.units.find(u => u.team === 'enemy')
  assert.ok(knight && archer && enemy)

  battle.phase = 'player'
  battle.activeUnitUid = knight.uid
  knight.col = 3
  knight.row = 2
  knight.ct = 108
  knight.acted = false
  knight.moved = false
  enemy.col = 4
  enemy.row = 2
  enemy.hp = 500
  enemy.maxHp = 500
  archer.col = 2
  archer.row = 2

  refreshHighlights(battle, state.campaign)
  assert.equal(selectTile(state, enemy.col, enemy.row), true)
  assert.ok(knight.ct >= 118, `Expected knight CT >= 118 (108 + 10), got ${knight.ct}`)
})

test('Auto-Battle self-targeted ally heal with move_and_skill targets destination stand tile, not vacated tile', () => {
  const state = createInitialState(404)
  state.campaign.heroes.push({
    uid: 'hero_test_cleric',
    heroId: 'cleric',
    stars: 2,
    level: 1,
    xp: 0,
    weaponUid: null,
    armorUid: null,
    relicUid: null
  })
  state.campaign.squadUids[0] = 'hero_test_cleric'

  const battle = startStageBattle(state, CHAPTERS[0].id)
  const cleric = battle.units.find(u => u.team === 'ally' && u.heroId === 'cleric')
  assert.ok(cleric)

  // Put all other allies at full HP so Cleric only wants to heal herself
  for (const u of battle.units) {
    if (u.team === 'ally' && u.uid !== cleric.uid) u.hp = u.maxHp
    if (u.team === 'enemy') {
      u.col = battle.cols - 1
      u.row = battle.rows - 1
    }
  }
  battle.phase = 'player'
  battle.activeUnitUid = cleric.uid
  cleric.hp = Math.floor(cleric.maxHp * 0.35)
  cleric.moved = false
  cleric.acted = false
  cleric.cooldowns = [0, 0, 0]

  const candidates = collectAutoBattleCandidates(state, 12)
  const moveSelfHeals = candidates.filter(c => c.kind === 'move_and_skill' && c.skillIndex === 0)
  for (const plan of moveSelfHeals) {
    assert.ok(plan.moveTo)
    assert.equal(plan.targetCol, plan.moveTo.col, 'Self-heal move_and_skill must target stand.col')
    assert.equal(plan.targetRow, plan.moveTo.row, 'Self-heal move_and_skill must target stand.row')
  }

  const chosen = planAutoBattleAction(state)
  assert.ok(chosen)
  if (chosen.kind === 'move_and_skill' && chosen.skillIndex === 0 && chosen.moveTo) {
    assert.equal(chosen.targetCol, chosen.moveTo.col)
    assert.equal(chosen.targetRow, chosen.moveTo.row)
    const hpBefore = cleric.hp
    assert.equal(executeAutoBattlePlan(state, chosen), true)
    let guard = 0
    while (guard++ < 80 && cleric.path.length > 0) stepGame(state, 0.05)
    assert.ok(cleric.hp > hpBefore, 'Cleric self-heal after moving must actually heal Cleric')
  }
})

test('Forced-movement boss KO clears pending bossTelegraphs', () => {
  const state = createInitialState(505)
  const battle = startStageBattle(state, find1x1BossStageId())
  const hero = battle.units.find(u => u.team === 'ally')
  const boss = battle.units.find(u => u.team === 'enemy' && u.isBoss)
  assert.ok(hero && boss)

  boss.hp = 1
  boss.shield = 0
  // Place hero adjacent to boss with a pillar behind boss so knockback triggers fatal collision damage
  hero.col = 2
  hero.row = 2
  boss.col = 3
  boss.row = 2
  battle.cells[2][4].terrain = 'pillar'
  battle.cells[2][4].walkable = false

  const zone = createBossTelegraphZone(
    battle,
    boss,
    {
      moveId: 'magma_slam',
      label: 'Magma Slam',
      element: 'fire',
      pattern: 'cross',
      damageMul: 1.3,
      flatDamage: 5,
      status: 'burn',
      cooldownSlot: 0,
      cooldownTurns: 2,
      phase: 1,
      vfxMove: 'titan_slam'
    },
    [{ col: 2, row: 2 }]
  )
  battle.bossTelegraphs.push(zone)
  assert.equal(battle.bossTelegraphs.length, 1)

  applyDisplacement(state, hero, boss, { kind: 'knockback', distance: 1 })
  assert.equal(boss.alive, false, 'Boss should be defeated by knockback collision')
  assert.equal(battle.bossTelegraphs.length, 0, 'Pending boss telegraphs must be cleared on forced-movement KO')
})

test('World Event battle anchored on emerald_delta does not trigger Emerald Delta Rising Tide', () => {
  const state = createInitialState(606)
  state.campaign.worldEvents = [
    {
      id: 'evt_delta_ambush',
      kind: 'goblin_ambush',
      title: 'Caravan Ambush',
      subtitle: 'Defend the supply cart',
      fromStageId: 'emerald_delta',
      toStageId: 'gloomwood_heart',
      region: 'silverfen',
      biome: 'river',
      difficulty: 2,
      recommendedPower: 450,
      mapX: 0.4,
      mapY: 0.4,
      expiresAfterBattles: 3,
      maxBattles: 3,
      rewardGold: 140,
      rewardDust: 35,
      rewardShards: 0,
      spawnedAtBattlesWon: 3
    }
  ]
  const battle = startWorldEventBattle(state, 'evt_delta_ambush')
  assert.ok(battle)
  assert.equal(battle.stageId, 'emerald_delta')
  assert.equal(battle.activeWorldEventId, 'evt_delta_ambush')

  const chestBefore = battle.cells[1][4].terrain
  battle.objective.roundsElapsed = 2
  const res = applyAct1StageRoundBoundary(state)
  assert.equal(res, null, 'Act 1 stage round-boundary mechanics must not run during World Event battles')
  assert.equal(battle.cells[1][4].terrain, chestBefore, 'Caravan Chest tile (4,1) must not be flooded into water')
  assert.equal(getAct1StageMechanicStatus(battle), null, 'Emerald Delta HUD chip must not appear on World Event battles')
})

test('Endless Mode currentWave advances past Wave 13 when all 12 blessings are already collected', () => {
  const state = createInitialState(707)
  state.campaign.endlessRun = {
    seed: 12345,
    currentWave: 13,
    activeBlessings: [...ENDLESS_BLESSING_IDS],
    pendingDraft: [],
    lastBiome: 'meadow'
  }
  const offers = prepareEndlessVictoryDraft(state, 13, 'meadow')
  assert.equal(offers.length, 0, 'All 12 blessings are already owned so draft should be empty')
  assert.equal(
    state.campaign.endlessRun?.currentWave,
    14,
    'currentWave must advance to 14 immediately when no blessings remain to draft'
  )
})

test('Post-action Auto-Battle steps out of pending boss telegraph zones', () => {
  const state = createInitialState(808)
  const battle = startStageBattle(state, find1x1BossStageId())
  const hero = battle.units.find(u => u.team === 'ally')
  const boss = battle.units.find(u => u.team === 'enemy' && u.isBoss)
  assert.ok(hero && boss)

  battle.phase = 'player'
  battle.activeUnitUid = hero.uid
  hero.acted = true
  hero.moved = false

  battle.bossTelegraphs.push(
    createBossTelegraphZone(
      battle,
      boss,
      {
        moveId: 'eclipse_nova',
        label: 'Eclipse Nova',
        element: 'arcane',
        pattern: 'cross',
        damageMul: 1.4,
        flatDamage: 6,
        cooldownSlot: 0,
        cooldownTurns: 2,
        phase: 1,
        vfxMove: 'eclipse_nova'
      },
      [{ col: hero.col, row: hero.row }]
    )
  )

  const plan = planAutoBattleAction(state)
  assert.ok(plan)
  assert.equal(plan.kind, 'move', 'Post-action hero standing in a boss telegraph must move out instead of ending turn')
  assert.ok(plan.moveTo && (plan.moveTo.col !== hero.col || plan.moveTo.row !== hero.row))
})

test('Discovery tips trigger map_oakhaven on oakhaven_market and accurately describe Tempering & 2pc Gear Sets', () => {
  const state = createInitialState(909)
  state.campaign.seenTips = ['map_overview']
  const tip = checkDiscoveryTipForWorldMap(state.campaign, { selectedStageId: 'oakhaven_market' })
  assert.ok(tip, 'Selecting oakhaven_market should trigger the Oakhaven discovery tip')
  assert.equal(tip.id, 'map_oakhaven')

  const temperTip = DISCOVERY_TIP_BY_ID.camp_temper_sets
  assert.ok(!temperTip.body.includes('Dust'), 'Tempering tip should not claim Tempering costs Dust')
  assert.ok(!temperTip.body.includes('3 pieces'), 'Gear Set tip should not claim 3-piece set bonuses')
  assert.ok(temperTip.body.includes('Gold'), 'Tempering tip should mention Gold')
})
