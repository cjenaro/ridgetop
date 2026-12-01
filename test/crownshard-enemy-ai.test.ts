import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BATTLE_OBJECTIVE_INTRO_DURATION,
  STAGE_TIER_SPECS,
  createInitialState,
  dismissBattleObjectiveIntro,
  endPlayerTurn,
  getTierReinforcementArchetypes,
  recordClearedStageTier,
  restoreBattleState,
  serializeBattleState,
  startChapterBattle,
  stepGame
} from '../examples/crownshard/crownshard/simulation.ts'
import { CHAPTERS } from '../examples/crownshard/crownshard/data.ts'
import { drawBattleObjectiveIntro } from '../examples/crownshard/crownshard/ui-art.ts'
import type { BattleState, BattleUnit, GameState } from '../examples/crownshard/crownshard/types.ts'

const STEP = 1 / 30

function flattenBoard(battle: BattleState): void {
  for (let r = 0; r < battle.rows; r++) {
    for (let c = 0; c < battle.cols; c++) {
      battle.cells[r][c].terrain = 'grass'
      battle.cells[r][c].elevation = 0
      battle.cells[r][c].geyserActive = false
    }
  }
}

function placeUnit(battle: BattleState, unit: BattleUnit, col: number, row: number): void {
  unit.col = col
  unit.row = row
  unit.path = []
  unit.moveProgress = 0
  unit.moved = false
  unit.acted = false
  unit.stunTurns = 0
  unit.slowTurns = 0
  unit.tauntTurns = 0
  const cell = battle.cells[row][col]
  unit.x = col - (battle.cols - 1) * 0.5
  unit.y = cell.elevation
  unit.z = row - (battle.rows - 1) * 0.5
}

function runEnemyTurn(state: GameState, enemy: BattleUnit, dummyAlly: BattleUnit): void {
  const battle = state.battle!
  for (const u of battle.units) {
    u.ct = 0
  }
  enemy.ct = 110
  battle.phase = 'player'
  battle.activeUnitUid = dummyAlly.uid
  endPlayerTurn(state)
  assert.equal(battle.phase, 'enemy')
  assert.equal(battle.activeUnitUid, enemy.uid)

  let guard = 0
  while (battle.phase === 'enemy' && battle.activeUnitUid === enemy.uid && guard++ < 240) {
    stepGame(state, STEP)
  }
}

function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2)
}

test('Assassinate VIP stays behind living escorts instead of charging to the frontline', () => {
  const state = createInitialState(7701)
  const assassinateIdx = CHAPTERS.findIndex(ch => ch.objective?.kind === 'assassinate' && ch.objective.targetEnemyId === 'crypt_knight')
  assert.ok(assassinateIdx >= 0, 'Expected an assassinate chapter targeting crypt_knight')
  const battle = startChapterBattle(state, assassinateIdx, { deployPhase: false })
  flattenBoard(battle)

  const heroes = battle.units.filter(u => u.team === 'ally' && u.alive)
  const vip = battle.units.find(u => u.uid === battle.objective.targetEnemyUid)!
  const escorts = battle.units.filter(u => u.team === 'enemy' && u.alive && u.uid !== vip.uid)
  assert.ok(vip && escorts.length > 0, 'Assassinate battle must have VIP and living escorts')

  // Keep 2 heroes on the left, 1 escort in the middle frontline, and the VIP behind the escort
  const [heroA, heroB, ...restHeroes] = heroes
  for (const h of restHeroes) { h.alive = false; h.hp = 0 }
  const [escort, ...restEscorts] = escorts
  for (const e of restEscorts) { e.alive = false; e.hp = 0 }

  placeUnit(battle, heroA, 1, 2)
  placeUnit(battle, heroB, 1, 3)
  placeUnit(battle, escort, 4, 2)
  placeUnit(battle, vip, 6, 2)
  vip.move = 4

  const escortHeroDist = Math.min(
    manhattan(escort.col, escort.row, heroA.col, heroA.row),
    manhattan(escort.col, escort.row, heroB.col, heroB.row)
  )

  runEnemyTurn(state, vip, heroA)

  const vipHeroDistAfter = Math.min(
    manhattan(vip.col, vip.row, heroA.col, heroA.row),
    manhattan(vip.col, vip.row, heroB.col, heroB.row)
  )
  assert.ok(
    vipHeroDistAfter > escortHeroDist,
    `VIP should stay behind frontline escort (vipDist=${vipHeroDistAfter}, escortDist=${escortHeroDist}, vipAt=${vip.col},${vip.row})`
  )
})

test('Assassinate VIP engages aggressively once all escorts are defeated', () => {
  const state = createInitialState(7702)
  const assassinateIdx = CHAPTERS.findIndex(ch => ch.objective?.kind === 'assassinate' && ch.objective.targetEnemyId === 'crypt_knight')
  const battle = startChapterBattle(state, assassinateIdx, { deployPhase: false })
  flattenBoard(battle)

  const heroes = battle.units.filter(u => u.team === 'ally' && u.alive)
  const vip = battle.units.find(u => u.uid === battle.objective.targetEnemyUid)!
  for (const u of battle.units) {
    if (u.team === 'enemy' && u.uid !== vip.uid) { u.alive = false; u.hp = 0 }
  }
  const [heroA, ...restHeroes] = heroes
  for (const h of restHeroes) { h.alive = false; h.hp = 0 }

  placeUnit(battle, heroA, 1, 2)
  placeUnit(battle, vip, 6, 2)
  vip.move = 4

  const distBefore = manhattan(vip.col, vip.row, heroA.col, heroA.row)
  runEnemyTurn(state, vip, heroA)
  const distAfter = manhattan(vip.col, vip.row, heroA.col, heroA.row)

  assert.ok(
    distAfter < distBefore,
    `Solo VIP with no escorts should advance to engage (before=${distBefore}, after=${distAfter})`
  )
})

test('Ranged boss (range 3) keeps distance instead of rushing into melee', () => {
  const state = createInitialState(7703)
  const archonIdx = CHAPTERS.findIndex(ch => ch.enemies.some(e => e.id === 'eclipse_archon'))
  assert.ok(archonIdx >= 0, 'Expected a chapter with eclipse_archon')
  const battle = startChapterBattle(state, archonIdx, { deployPhase: false })
  flattenBoard(battle)

  const heroes = battle.units.filter(u => u.team === 'ally' && u.alive)
  const archon = battle.units.find(u => u.team === 'enemy' && u.enemyId === 'eclipse_archon')!
  for (const u of battle.units) {
    if (u.team === 'enemy' && u.uid !== archon.uid) { u.alive = false; u.hp = 0 }
  }
  const [heroA, ...restHeroes] = heroes
  for (const h of restHeroes) { h.alive = false; h.hp = 0 }

  // Place Archon 5 tiles away so it can move into range 3 without hugging melee (d=1)
  placeUnit(battle, heroA, 1, 2)
  placeUnit(battle, archon, 6, 2)
  archon.cooldowns = [2, 2, 2] // force normal movement + attack check

  runEnemyTurn(state, archon, heroA)

  const distAfter = manhattan(archon.col, archon.row, heroA.col, heroA.row)
  assert.ok(
    distAfter >= 2 && distAfter <= archon.range,
    `Range-3 boss should hold ranged spacing (d=2..3), got d=${distAfter} at (${archon.col},${archon.row})`
  )
})

test('Seize defenders hold or contest the goal tile rather than abandoning it', () => {
  const state = createInitialState(7704)
  const seizeIdx = CHAPTERS.findIndex(ch => ch.objective?.kind === 'seize' && Boolean(ch.objective.goalTile))
  assert.ok(seizeIdx >= 0, 'Expected a seize chapter with a goalTile')
  const battle = startChapterBattle(state, seizeIdx, { deployPhase: false })
  flattenBoard(battle)

  const goal = battle.objective.goalTile!
  const heroes = battle.units.filter(u => u.team === 'ally' && u.alive)
  const defender = battle.units.find(u => u.team === 'enemy' && u.alive)!
  for (const u of battle.units) {
    if (u.team === 'enemy' && u.uid !== defender.uid) { u.alive = false; u.hp = 0 }
  }
  const [heroA, ...restHeroes] = heroes
  for (const h of restHeroes) { h.alive = false; h.hp = 0 }

  // Put defender right on the seize tile and hero 4 tiles away
  const heroCol = Math.max(0, goal.col >= 4 ? goal.col - 4 : goal.col + 4)
  placeUnit(battle, heroA, heroCol, goal.row)
  placeUnit(battle, defender, goal.col, goal.row)

  runEnemyTurn(state, defender, heroA)

  const distToGoal = manhattan(defender.col, defender.row, goal.col, goal.row)
  assert.ok(
    distToGoal <= 1,
    `Seize defender should stay on/adjacent to goal tile (${goal.col},${goal.row}), moved to (${defender.col},${defender.row})`
  )
})

test('Battle objective intro starts on battle begin, auto-dismisses at real-time speed, and skips on save restore', () => {
  const state = createInitialState(7705)
  const battle = startChapterBattle(state, 0)
  assert.equal(battle.objectiveIntroDuration, BATTLE_OBJECTIVE_INTRO_DURATION)
  assert.equal(battle.objectiveIntroTimer, BATTLE_OBJECTIVE_INTRO_DURATION)

  // Even at 2x battle speed, intro timer counts down in real-time (unscaled safeDt)
  battle.battleSpeed = 2
  stepGame(state, 0.05)
  assert.ok(
    Math.abs(battle.objectiveIntroTimer - (BATTLE_OBJECTIVE_INTRO_DURATION - 0.05)) < 1e-6,
    `Intro timer should decrement by unscaled dt (0.05s), got ${battle.objectiveIntroTimer}`
  )

  // Step until auto-dismiss
  for (let i = 0; i < 100; i++) stepGame(state, 0.05)
  assert.equal(battle.objectiveIntroTimer, 0, 'Objective intro must auto-dismiss to 0')

  // Manual dismiss helper works cleanly
  battle.objectiveIntroTimer = 1.5
  dismissBattleObjectiveIntro(state)
  assert.equal(battle.objectiveIntroTimer, 0)

  // Mid-battle save restore does not replay the intro
  const snap = serializeBattleState(battle)
  assert.equal(restoreBattleState(state, snap), true)
  assert.ok(state.battle)
  assert.equal(state.battle.objectiveIntroTimer, 0)
  assert.equal(state.battle.objectiveIntroDuration, 0)
})

test('drawBattleObjectiveIntro renders all objective kinds across enter/hold/exit without throwing', () => {
  const gradientStub = { addColorStop() {} }
  const ctxStub = {
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arcTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    measureText: (t: string) => ({ width: t.length * 7 }),
    createLinearGradient: () => gradientStub,
    createRadialGradient: () => gradientStub,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0
  } as unknown as CanvasRenderingContext2D

  const kinds = ['rout', 'assassinate', 'defend', 'seize'] as const
  const samples = [2.7, 1.5, 0.25, 0]
  for (const kind of kinds) {
    for (const remaining of samples) {
      drawBattleObjectiveIntro(ctxStub, 1280, 720, {
        kind,
        label: `Test ${kind}`,
        description: `Objective description for ${kind}`,
        remaining,
        duration: 2.8
      })
      drawBattleObjectiveIntro(ctxStub, 390, 844, {
        kind,
        label: `Mobile ${kind}`,
        description: `Mobile description for ${kind}`,
        remaining,
        duration: 2.8
      })
    }
  }
})

test('Veteran (+1) and Mythic (+2) add valid non-overlapping biome reinforcements across all playable chapters', () => {
  for (let i = 0; i < CHAPTERS.length; i++) {
    const ch = CHAPTERS[i]
    if (ch.comingSoon) continue
    const state = createInitialState(8800 + i)
    state.campaign.clearedStageIds.push(ch.id)
    state.campaign.chaptersCleared = 1
    recordClearedStageTier(state.campaign, ch.id, 'normal')

    const normalBattle = startChapterBattle(state, i, 0, { tier: 'normal', deployPhase: true })
    const normalEnemyCount = normalBattle.units.filter(u => u.team === 'enemy').length

    for (const tier of ['veteran', 'mythic'] as const) {
      const battle = startChapterBattle(state, i, 0, { tier, deployPhase: true })
      const enemies = battle.units.filter(u => u.team === 'enemy')
      const expectedExtra = STAGE_TIER_SPECS[tier].extraEnemies
      assert.equal(
        enemies.length,
        normalEnemyCount + expectedExtra,
        `Chapter ${ch.id} (${tier}) should spawn ${expectedExtra} extra enemies`
      )

      // Extra enemy archetypes match biome reinforcement table
      const expectedArchetypes = getTierReinforcementArchetypes(ch.biome, tier)
      const spawnedExtra = enemies.slice(normalEnemyCount).map(u => u.enemyId)
      assert.deepEqual(spawnedExtra, expectedArchetypes, `Chapter ${ch.id} (${tier}) extra archetypes mismatch`)

      // All units occupy valid walkable, non-overlapping tiles, and reinforcements don't overlap deployTiles
      const occupied = new Set<string>()
      for (const u of battle.units) {
        const cell = battle.cells[u.row]?.[u.col]
        assert.ok(cell && cell.walkable, `Unit ${u.uid} in ${ch.id} (${tier}) must be on a walkable cell`)
        const key = `${u.col},${u.row}`
        assert.equal(occupied.has(key), false, `Duplicate spawn at ${key} in ${ch.id} (${tier})`)
        occupied.add(key)
      }
      const deploySet = new Set(battle.deployTiles.map(t => `${t.col},${t.row}`))
      for (const extra of enemies.slice(normalEnemyCount)) {
        assert.equal(
          deploySet.has(`${extra.col},${extra.row}`),
          false,
          `Reinforcement ${extra.uid} in ${ch.id} (${tier}) must not spawn on a deploy tile`
        )
      }
    }
  }
})
