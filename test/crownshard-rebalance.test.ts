import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BRIMSTONE_MAW_STAGE_ID,
  MAX_EQUIP_UPGRADE,
  MAX_TACTIC_COPIES_PER_DECK,
  OAKHAVEN_STAGE_ID,
  applyDisplacement,
  applyStatus,
  armSkill,
  armTacticCard,
  buyOakhavenDeal,
  buyPack,
  canMergeHero,
  canUndoMove,
  capOffensiveMultiplier,
  computeCombatForecast,
  computeMitigatedDamage,
  computeMoveTiles,
  computeTurnActionCtCost,
  createInitialState,
  effectiveAttackRange,
  endPlayerTurn,
  findGridPath,
  getCampaignDifficultyScaling,
  getEquipUpgradeCosts,
  getUpgradedEquipSalvageYield,
  isEnemyShrouded,
  mergeHero,
  refreshHighlights,
  restoreBattleState,
  selectTile,
  serializeBattleState,
  startChapterBattle,
  startStageBattle,
  stepGame,
  toggleSquadMember,
  toggleTacticInDeck,
  triggerElementalCombo,
  upgradeEquipWithGold
} from '../examples/crownshard/crownshard/simulation.ts'
import { EQUIPMENT_BY_ID, EQUIPMENT_LIST, HERO_MERGE_GOLD_COST, RARITY_META } from '../examples/crownshard/crownshard/data.ts'
import type { BattleState, BattleUnit } from '../examples/crownshard/crownshard/types.ts'

function flattenBoard(battle: BattleState): void {
  for (let r = 0; r < battle.rows; r++) {
    for (let c = 0; c < battle.cols; c++) {
      battle.cells[r][c] = {
        col: c,
        row: r,
        terrain: 'grass',
        elevation: 0,
        heightLevel: 0,
        walkable: true
      }
    }
  }
}

function placeUnit(battle: BattleState, u: BattleUnit, col: number, row: number): void {
  u.col = col
  u.row = row
  u.path = []
  u.moveProgress = 0
}

function finishMoveWalk(state: ReturnType<typeof createInitialState>, u: BattleUnit): void {
  for (let i = 0; i < 60 && u.path.length > 0; i++) {
    stepGame(state, 0.1)
  }
}

test('asymptotic DEF curve, offensive multiplier soft-cap, and CombatForecast integer parity', () => {
  assert.equal(capOffensiveMultiplier(1.0), 1.0)
  assert.equal(capOffensiveMultiplier(1.7), 1.7)
  assert.ok(capOffensiveMultiplier(2.5) > 1.7 && capOffensiveMultiplier(2.5) < 2.2)
  assert.equal(capOffensiveMultiplier(8.0), 2.2)

  // Ratio DEF curve decays smoothly without collapsing to 0
  const dmg0 = computeMitigatedDamage(40, 0)
  const dmg24 = computeMitigatedDamage(40, 24)
  const dmg48 = computeMitigatedDamage(40, 48)
  assert.equal(dmg0, 40)
  assert.equal(dmg24, 20)
  assert.ok(dmg48 > 10 && dmg48 < dmg24)

  // Forecast matches actual combat damage to the integer under stacked buffs
  const state = createInitialState(7701)
  state.campaign.heroBonds = { 'archer+knight': 10 }
  const battle = startChapterBattle(state, 0, 0)
  flattenBoard(battle)
  const knight = battle.units.find(u => u.team === 'ally' && u.heroId === 'knight')!
  const archer = battle.units.find(u => u.team === 'ally' && u.heroId === 'archer')!
  const enemy = battle.units.find(u => u.team === 'enemy')!
  knight.atk = 36
  knight.crit = -0.5 // deterministic non-crit
  knight.empowerTurns = 2
  enemy.hp = 200
  enemy.maxHp = 200
  enemy.def = 14
  enemy.shield = 0
  enemy.facing = 'e' // knight attacks from west -> backstab
  placeUnit(battle, knight, 2, 2)
  placeUnit(battle, enemy, 3, 2)
  placeUnit(battle, archer, 2, 3) // adjacent for Bond assist + Phalanx Overwatch
  battle.cells[2][2] = { ...battle.cells[2][2], heightLevel: 2, elevation: 1.0 }
  battle.phase = 'player'
  battle.activeUnitUid = knight.uid
  knight.moved = false
  knight.acted = false
  refreshHighlights(battle, state.campaign)

  const fc = computeCombatForecast(state, 3, 2)
  assert.ok(fc)
  assert.equal(fc.critChance, 0)
  const hpBefore = enemy.hp
  selectTile(state, 3, 2)
  const expectedTotal = fc.normalDmg + (fc.pincerDmg ?? 0) + (fc.bondCombo?.bonusDmg ?? 0)
  assert.equal(hpBefore - enemy.hp, expectedTotal, 'Stacked multiplier damage + Bond follow-up must match forecast exactly')
})

test('Boss Phase II HP gate prevents one-shot skipping Phase II awakening', () => {
  const state = createInitialState(7702)
  const battle = startStageBattle(state, 'briar_hollow')
  flattenBoard(battle)
  const knight = battle.units.find(u => u.team === 'ally' && u.heroId === 'knight')!
  const boss = battle.units.find(u => u.team === 'enemy' && u.isBoss)!
  assert.ok(boss, 'Expected briar_hollow boss')
  boss.hp = boss.maxHp
  boss.shield = 0
  boss.bossPhase = 1
  knight.atk = 999 // massive burst that would otherwise 1-shot from 100% HP
  knight.crit = 0
  placeUnit(battle, knight, 2, 2)
  placeUnit(battle, boss, 3, 2)
  battle.phase = 'player'
  battle.activeUnitUid = knight.uid
  knight.moved = false
  knight.acted = false
  refreshHighlights(battle, state.campaign)

  selectTile(state, 3, 2)
  assert.equal(boss.alive, true, 'Boss must survive a single-hit burst from >50% HP to enter Phase II')
  assert.equal(boss.bossPhase, 2, 'Boss must awaken into Phase II')
  assert.ok(boss.hp > 0 && boss.hp <= Math.ceil(boss.maxHp * 0.5), 'Boss HP should clamp into Phase II band')
  assert.ok(boss.shield > 0, 'Phase II transition should grant boss awakening shield')
  assert.ok((boss.stunImmuneTurns ?? 0) >= 2, 'Phase II transition should grant Stun immunity')
})

test('Stun diminishing returns and Freeze consuming Slow prevent infinite boss stunlock', () => {
  const state = createInitialState(7703)
  const battle = startStageBattle(state, 'briar_hollow')
  const boss = battle.units.find(u => u.team === 'enemy' && u.isBoss)!
  const hero = battle.units.find(u => u.team === 'ally')!

  // Freeze combo consumes slowTurns so immediate re-freeze is impossible
  boss.slowTurns = 2
  boss.stunTurns = 0
  boss.stunImmuneTurns = 0
  const freeze1 = triggerElementalCombo(state, hero, 'frost', boss, boss.col, boss.row)
  assert.ok(freeze1 && freeze1.id === 'freeze')
  assert.equal(boss.slowTurns, 0, 'FREEZE must consume slowTurns to prevent infinite Freeze loops')
  assert.equal(boss.stunTurns, 1)

  // Stun immunity blocks both direct Stun and Freeze stuns
  boss.stunTurns = 0
  boss.stunImmuneTurns = 2
  boss.slowTurns = 2
  applyStatus(battle, boss, 'stun')
  assert.equal(boss.stunTurns, 0, 'Boss with stunImmuneTurns must resist Stun')
  const freezeImmune = triggerElementalCombo(state, hero, 'frost', boss, boss.col, boss.row)
  assert.equal(boss.stunTurns, 0, 'Boss with stunImmuneTurns must not be stunned by Freeze combo')
  assert.equal(freezeImmune?.id ?? null, 'freeze')
})

test('boss displacement resistance: apex bosses are immovable and major bosses resist swap & wall stun', () => {
  const titanState = createInitialState(7704)
  const titanBattle = startStageBattle(titanState, BRIMSTONE_MAW_STAGE_ID)
  flattenBoard(titanBattle)
  const titan = titanBattle.units.find(u => u.team === 'enemy' && u.enemyId === 'ignis_titan')!
  const hero = titanBattle.units.find(u => u.team === 'ally')!
  assert.ok(titan, 'Expected Ignis Titan on Brimstone Maw')
  placeUnit(titanBattle, hero, 2, 2)
  placeUnit(titanBattle, titan, 3, 2)
  const res = applyDisplacement(titanState, hero, titan, { kind: 'knockback', distance: 2 })
  assert.equal(res.moved, false, 'Ignis Titan must be immovable')
  assert.equal(res.preview.summaryTag, 'IMMOVABLE')
  assert.equal(titan.col, 3)

  // Major act boss (Archon Malakor) resists swap and caps knockback to 1 tile + immune to collision stun
  const archonState = createInitialState(7705)
  const archonBattle = startStageBattle(archonState, 'eclipse_throne')
  flattenBoard(archonBattle)
  const archon = archonBattle.units.find(u => u.team === 'enemy' && u.enemyId === 'eclipse_archon')!
  const bHero = archonBattle.units.find(u => u.team === 'ally')!
  placeUnit(archonBattle, bHero, archonBattle.cols - 2, 2)
  placeUnit(archonBattle, archon, archonBattle.cols - 1, 2)
  const swapRes = applyDisplacement(archonState, bHero, archon, { kind: 'swap', distance: 1 })
  assert.equal(swapRes.moved, false, 'Major boss must block Swap displacement')
  assert.equal(swapRes.preview.summaryTag, 'SWAP BLOCKED')
  const pushWallRes = applyDisplacement(archonState, bHero, archon, { kind: 'knockback', distance: 2 })
  assert.equal(pushWallRes.preview.causesStun, false, 'Boss must not be stunned by wall collision')
  assert.equal(archon.stunTurns, 0)
})

test('opening skill cooldowns [0,1,2], 1 tactic card per turn, AP cap, deck copy cap, and Wait CT 75', () => {
  const state = createInitialState(7706)
  // Verify deck duplicate cap (max 2 copies of the same tactic card)
  state.campaign.tactics.push(
    { uid: 'tac_heal_pad_1', tacticId: 'healing_draught' },
    { uid: 'tac_heal_pad_2', tacticId: 'healing_draught' },
    { uid: 'tac_phoenix_pad_1', tacticId: 'phoenix_sigil' },
    { uid: 'tac_rally_extra_1', tacticId: 'rally_banner' },
    { uid: 'tac_rally_extra_2', tacticId: 'rally_banner' },
    { uid: 'tac_rally_extra_3', tacticId: 'rally_banner' }
  )
  state.campaign.activeTacticDeckUids = state.campaign.tactics
    .filter(t => t.tacticId !== 'rally_banner')
    .slice(0, 6)
    .map(t => t.uid)
  assert.equal(toggleTacticInDeck(state, 'tac_rally_extra_1'), true)
  assert.equal(toggleTacticInDeck(state, 'tac_rally_extra_2'), true)
  assert.equal(toggleTacticInDeck(state, 'tac_rally_extra_3'), false)
  assert.equal(MAX_TACTIC_COPIES_PER_DECK, 2)

  // Verify opening cooldowns ([0,1,2] at deploy, [0,0,1] after Turn 1 tick) and 1-card-per-turn cap + arcane_surge AP cap
  state.campaign.tactics.push(
    { uid: 'tac_surge_1', tacticId: 'arcane_surge' },
    { uid: 'tac_rally_1', tacticId: 'rally_banner' }
  )
  const deployBattle = startChapterBattle(state, 0, 0, { deployPhase: true })
  const deployAlly = deployBattle.units.find(u => u.team === 'ally')!
  assert.deepEqual(deployAlly.cooldowns, [0, 1, 2], 'Heroes must spawn with [0, 1, 2] skill cooldowns')
  const deployEnemy = deployBattle.units.find(u => u.team === 'enemy')!
  assert.deepEqual(deployEnemy.cooldowns, [0, 0, 0], 'Enemies open with [0, 0, 0] cooldowns')

  for (const h of state.campaign.heroes) h.stars = 3 // ensure Tier 3 skill slot exists to test cooldown lockout
  const battle = startChapterBattle(state, 0, 0)
  const active = battle.units.find(u => u.uid === battle.activeUnitUid)!
  assert.deepEqual(active.cooldowns, [0, 0, 1], 'First acting hero ticks [0, 1, 2] -> [0, 0, 1] on Turn 1 start')
  assert.equal(armSkill(state, 2), false, 'Tier 3 ultimate must stay locked on Turn 1')

  battle.ap = battle.maxAp
  battle.hand = ['tac_surge_1', 'tac_rally_1']
  assert.equal(armTacticCard(state, 'tac_surge_1'), true)
  selectTile(state, active.col, active.row)
  assert.equal(battle.ap, battle.maxAp, 'Arcane Surge must not overflow battle.maxAp')
  assert.equal(battle.tacticPlayedThisTurn, true)
  assert.equal(armTacticCard(state, 'tac_rally_1'), false, 'Cannot play a second Tactic Card in the same ally turn')

  // Verify Wait CT cost
  assert.equal(computeTurnActionCtCost({ moved: false, acted: false }, 'wait'), 75)
  assert.equal(computeTurnActionCtCost({ moved: true, acted: false }, 'wait'), 90)
  assert.equal(computeTurnActionCtCost({ moved: false, acted: true }, 'wait'), 90)
  assert.equal(computeTurnActionCtCost({ moved: true, acted: true }, 'wait'), 100)
})

test('Defend roundsElapsed advances once per full squad rotation and Fog-of-War blocks undo after reveal', () => {
  const state = createInitialState(7707)
  const battle = startChapterBattle(state, 0, 1) // sunken_bridge (3 living allies)
  const livingAllies = battle.units.filter(u => u.alive && u.team === 'ally')
  assert.equal(livingAllies.length, 3)
  assert.equal(battle.objective.roundsElapsed, 0)

  // Complete 2 ally turns -> still round 0
  for (let i = 0; i < 2; i++) {
    battle.phase = 'player'
    battle.activeUnitUid = livingAllies[i].uid
    for (const u of battle.units) u.ct = 0
    livingAllies[(i + 1) % 3].ct = 200
    endPlayerTurn(state)
    assert.equal(battle.objective.roundsElapsed, 0, `Round must not advance after only ${i + 1}/3 ally turns`)
  }
  // 3rd ally turn completes the full squad rotation -> round 1!
  battle.phase = 'player'
  battle.activeUnitUid = livingAllies[2].uid
  for (const u of battle.units) u.ct = 0
  livingAllies[0].ct = 200
  endPlayerTurn(state)
  assert.equal(battle.objective.roundsElapsed, 1, 'Round must advance once all living allies have acted')

  // Fog-of-War undo lockout when revealing a shrouded enemy
  const fogState = createInitialState(7708)
  fogState.campaign.clearedStageIds.push('border_watch', 'sunken_bridge', 'briar_hollow', 'sunwell_glade', 'lantern_crypt', 'whispering_barrow')
  const fogBattle = startStageBattle(fogState, 'whispering_barrow', { tier: 'normal', mutators: ['fog_of_war'] })
  flattenBoard(fogBattle)
  fogBattle.objectiveIntroTimer = 0
  fogBattle.facingPicker = null
  for (const u of fogBattle.units) {
    u.path = []
    u.moveProgress = 0
  }
  const allies = fogBattle.units.filter(u => u.alive && u.team === 'ally')
  const enemies = fogBattle.units.filter(u => u.alive && u.team === 'enemy')
  for (let i = 0; i < allies.length; i++) placeUnit(fogBattle, allies[i], 0, i)
  for (let i = 0; i < enemies.length; i++) placeUnit(fogBattle, enemies[i], 6, Math.min(i, fogBattle.rows - 1))
  const scout = allies[0]
  scout.move = 3
  assert.equal(isEnemyShrouded(fogBattle, enemies[0]), true, 'Enemy at distance 6 must start shrouded')
  fogBattle.phase = 'player'
  fogBattle.activeUnitUid = scout.uid
  scout.moved = false
  scout.acted = false
  fogBattle.moveUndo = null
  refreshHighlights(fogBattle, fogState.campaign)
  const movedOk = selectTile(fogState, 2, 0) // moves within distance 4 -> reveals enemies[0]
  assert.equal(movedOk, true, `Expected selectTile(2, 0) to initiate scout move; moveTiles=${JSON.stringify(fogBattle.moveTiles.slice(0, 6))}`)
  finishMoveWalk(fogState, scout)
  assert.equal(scout.col, 2, 'Scout should have walked to (2, 0)')
  assert.equal(isEnemyShrouded(fogBattle, enemies[0]), false)
  assert.equal(canUndoMove(fogBattle), false, 'Revealing shrouded enemies in Fog of War must lock Move Undo')
})

test('economy anti-exploit invariants: Reforge->Salvage net-negative, Oakhaven no Legendary, unique squad classes, chest banking', () => {
  // 1. Both Reforge -> Salvage AND Duplicate Fuse -> Salvage must be strictly net-negative across all rarities and levels +1..+5
  for (const rarity of ['common', 'uncommon', 'rare', 'epic', 'legendary'] as const) {
    const sampleSpec = EQUIPMENT_LIST.find(e => e.rarity === rarity)!
    const baseSalvage = RARITY_META[rarity].salvage
    let cumulativeReforgeSpent = 0
    let cumulativeFuseSpent = 0
    for (let lvl = 1; lvl <= MAX_EQUIP_UPGRADE; lvl++) {
      const step = getEquipUpgradeCosts(sampleSpec, lvl - 1)!
      cumulativeReforgeSpent += step.reforgeGoldCost
      cumulativeFuseSpent += step.fuseGoldCost
      const yieldOut = getUpgradedEquipSalvageYield(sampleSpec, lvl)
      const netReforgeGold = yieldOut.gold - baseSalvage - cumulativeReforgeSpent
      const netFuseGold = yieldOut.gold - baseSalvage * (lvl + 1) - cumulativeFuseSpent
      assert.ok(
        netReforgeGold < 0,
        `Reforge->Salvage must be net-negative for ${rarity} +${lvl} (net=${netReforgeGold})`
      )
      assert.ok(
        netFuseGold < 0,
        `Duplicate Fuse->Salvage must be net-negative for ${rarity} +${lvl} (net=${netFuseGold})`
      )
    }
  }

  // Also test actual upgradeEquipWithGold flow
  const uState = createInitialState(7709)
  uState.campaign.gold = 5000
  const eq = uState.campaign.equipment[0]
  const eqSpec = EQUIPMENT_BY_ID[eq.equipId]
  const spent = getEquipUpgradeCosts(eqSpec, 0)!.reforgeGoldCost
  const res = upgradeEquipWithGold(uState, eq.uid)
  assert.ok(res && res.newLevel === 1)
  assert.ok(getUpgradedEquipSalvageYield(eqSpec, eq.upgradeLevel).gold < RARITY_META[eqSpec.rarity].salvage + spent)

  // 2. Oakhaven Relic Caravan never drops Epic or Legendary items
  for (let seed = 1; seed <= 60; seed++) {
    const oState = createInitialState(9000 + seed)
    oState.campaign.gold = 1000
    oState.campaign.clearedStageIds.push('border_watch', 'sunken_bridge', OAKHAVEN_STAGE_ID)
    const deal = buyOakhavenDeal(oState, 'relic_caravan_bundle')
    assert.equal(deal.ok, true, `Expected Oakhaven deal to succeed: ${deal.reason ?? ''}`)
    assert.ok(deal.equipCard)
    const rarity = EQUIPMENT_BY_ID[deal.equipCard!.equipId].rarity
    assert.notEqual(rarity, 'legendary', `Oakhaven Relic Caravan must never print Legendary gear (seed ${seed})`)
    assert.notEqual(rarity, 'epic', `Oakhaven Relic Caravan must stay Uncommon/Rare in Act I (seed ${seed})`)
  }

  // 3. Unique hero class per squad in toggleSquadMember
  const sState = createInitialState(7710)
  sState.campaign.clearedStageIds.push('border_watch', 'sunken_bridge') // unlock 4th squad slot
  sState.campaign.heroes.push({
    uid: 'hero_knight_dupe',
    heroId: 'knight',
    stars: 1,
    level: 1,
    xp: 0,
    weaponUid: null,
    armorUid: null,
    relicUid: null
  })
  assert.equal(toggleSquadMember(sState, 'hero_knight_dupe'), false, 'Cannot deploy two heroes of the same class')

  // 4. Chest gold is banked until Victory (not awarded on Retreat)
  const cState = createInitialState(7711)
  const goldBefore = cState.campaign.gold
  const cBattle = startStageBattle(cState, 'cursed_vault')
  assert.ok(cBattle.objective.chestTiles.length > 0)
  const chest = cBattle.objective.chestTiles[0]
  const runner = cBattle.units.find(u => u.uid === cBattle.activeUnitUid)!
  flattenBoard(cBattle)
  placeUnit(cBattle, runner, chest.col > 0 ? chest.col - 1 : chest.col + 1, chest.row)
  runner.move = 4
  runner.moved = false
  runner.acted = false
  refreshHighlights(cBattle, cState.campaign)
  selectTile(cState, chest.col, chest.row)
  finishMoveWalk(cState, runner)
  assert.equal(cState.campaign.gold, goldBefore, 'Opening a chest must bank gold rather than crediting immediately')
  assert.ok((cBattle.pendingChestGold ?? 0) > 0, 'Chest gold must be held in pendingChestGold until Victory')

  // 5. Campaign difficulty scaling increases monotonically from D1 to D8
  let prevHp = 0
  let prevAtk = 0
  for (let d = 1; d <= 8; d++) {
    const s = getCampaignDifficultyScaling(d)
    assert.ok(s.hpMul >= prevHp && s.atkMul >= prevAtk, `Difficulty ${d} scaling must be monotonic`)
    prevHp = s.hpMul
    prevAtk = s.atkMul
  }
})

test('2-layer OA-aware findGridPath returns a valid path for every tile in computeMoveTiles', () => {
  const state = createInitialState(7712)
  const battle = startStageBattle(state, 'galewind_windmill')
  const hero = battle.units.find(u => u.team === 'ally' && u.alive)!
  const moves = computeMoveTiles(battle, hero)
  assert.ok(moves.length > 0)
  for (const tile of moves) {
    const path = findGridPath(battle, hero, tile.col, tile.row)
    assert.ok(
      path.length > 0 && path[path.length - 1].col === tile.col && path[path.length - 1].row === tile.row,
      `findGridPath failed for reachable tile (${tile.col},${tile.row})`
    )
  }
})

test('pack-tier pity weighting, Hero merge gold cost, Archer point-blank weakness, and mid-battle rebalance persistence', () => {
  // 1. Tiered pity increments: Recruit +1, Vanguard +2, Sovereign +4
  const pState = createInitialState(8801)
  pState.campaign.gold = 5000
  pState.campaign.packsSinceEpic = 0
  pState.campaign.packsSinceLegendary = 0
  const rItems = buyPack(pState, 'recruit')
  assert.ok(rItems && rItems.length === 3)
  assert.ok(pState.campaign.packsSinceLegendary === 1 || pState.campaign.packsSinceLegendary === 0)
  pState.campaign.packsSinceEpic = 0
  pState.campaign.packsSinceLegendary = 0
  buyPack(pState, 'vanguard')
  assert.ok(pState.campaign.packsSinceLegendary === 2 || pState.campaign.packsSinceLegendary === 0)
  pState.campaign.packsSinceEpic = 0
  pState.campaign.packsSinceLegendary = 0
  buyPack(pState, 'sovereign')
  assert.ok(pState.campaign.packsSinceLegendary === 4 || pState.campaign.packsSinceLegendary === 0)

  // 2. Hero merge requires and deducts HERO_MERGE_GOLD_COST
  const mState = createInitialState(8802)
  const k = mState.campaign.heroes[0]
  mState.campaign.heroes.push(
    { uid: 'k_dup_1', heroId: 'knight', stars: 1, level: 1, xp: 0, weaponUid: null, armorUid: null, relicUid: null },
    { uid: 'k_dup_2', heroId: 'knight', stars: 1, level: 1, xp: 0, weaponUid: null, armorUid: null, relicUid: null }
  )
  mState.campaign.gold = HERO_MERGE_GOLD_COST[1] - 1
  assert.equal(canMergeHero(mState.campaign, k.uid), false, 'Merge must fail when short on gold')
  assert.equal(mergeHero(mState, k.uid), false)
  mState.campaign.gold = HERO_MERGE_GOLD_COST[1] + 25
  assert.equal(canMergeHero(mState.campaign, k.uid), true)
  assert.equal(mergeHero(mState, k.uid), true)
  assert.equal(mState.campaign.gold, 25, 'Merge must deduct exact HERO_MERGE_GOLD_COST')
  assert.equal(k.stars, 2)

  // 3. Archer point-blank weakness (-28% DMG + melee counter at dist 1) & no elevation+Eagle Eyrie double-stack
  const aState = createInitialState(8803)
  const aBattle = startChapterBattle(aState, 0, 0)
  flattenBoard(aBattle)
  const archer = aBattle.units.find(u => u.team === 'ally' && u.heroId === 'archer')!
  const enemy = aBattle.units.find(u => u.team === 'enemy')!
  archer.crit = -0.5
  enemy.hp = 120
  enemy.maxHp = 120
  enemy.shield = 0
  enemy.facing = 'w'
  enemy.range = 1
  placeUnit(aBattle, archer, 1, 2)
  placeUnit(aBattle, enemy, 4, 2)
  aBattle.phase = 'player'
  aBattle.activeUnitUid = archer.uid
  archer.moved = false
  archer.acted = false
  refreshHighlights(aBattle, aState.campaign)
  const fcRanged = computeCombatForecast(aState, 4, 2)!
  assert.equal(fcRanged.canCounter, false)

  // Move archer adjacent (dist 1): takes -28% point-blank penalty AND provokes frontal melee counter
  placeUnit(aBattle, archer, 3, 2)
  refreshHighlights(aBattle, aState.campaign)
  const fcPointBlank = computeCombatForecast(aState, 4, 2)!
  assert.ok(fcPointBlank.normalDmg < fcRanged.normalDmg, 'Point-blank Archer shot must deal reduced damage')
  assert.equal(fcPointBlank.canCounter, true, 'Point-blank Archer shot at dist 1 must provoke frontal melee counter')

  // High ground H2 -> H0 grants at most +1 range (no +2 double-stack with Eagle Eyrie)
  aBattle.cells[2][1] = { ...aBattle.cells[2][1], heightLevel: 2, elevation: 1.0 }
  assert.equal(effectiveAttackRange(aBattle, 1, 2, 4, 2, archer.range, archer), archer.range + 1)

  // 4. Mid-battle save/restore round-trip preserves all 9 rebalance fields
  aBattle.tacticPlayedThisTurn = true
  aBattle.allyTurnsInRound = 2
  aBattle.pendingChestGold = 145
  enemy.stunImmuneTurns = 2
  enemy.counterUsedThisCycle = true
  archer.pincerUsedThisCycle = true
  archer.bondFollowUpUsedThisCycle = true
  archer.conduitUsedThisTurn = true
  archer.momentumUsedThisTurn = true
  const snap = serializeBattleState(aBattle, aState.campaign.seed)
  assert.ok(snap)
  const rState = createInitialState(8803)
  assert.equal(restoreBattleState(rState, snap), true)
  const rb = rState.battle!
  assert.equal(rb.tacticPlayedThisTurn, true)
  assert.equal(rb.allyTurnsInRound, 2)
  assert.equal(rb.pendingChestGold, 145)
  const rEnemy = rb.units.find(u => u.uid === enemy.uid)!
  const rArcher = rb.units.find(u => u.uid === archer.uid)!
  assert.equal(rEnemy.stunImmuneTurns, 2)
  assert.equal(rEnemy.counterUsedThisCycle, true)
  assert.equal(rArcher.pincerUsedThisCycle, true)
  assert.equal(rArcher.bondFollowUpUsedThisCycle, true)
  assert.equal(rArcher.conduitUsedThisTurn, true)
  assert.equal(rArcher.momentumUsedThisTurn, true)
})
