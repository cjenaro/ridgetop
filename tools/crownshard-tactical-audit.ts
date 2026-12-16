import { PLAYABLE_CHAPTERS, EQUIPMENT_LIST } from '../examples/crownshard/crownshard/data.ts'
import {
  armSkill,
  collectAutoBattleCandidates,
  computeMoveTiles,
  computeSquadPower,
  confirmDeployment,
  createInitialState,
  endPlayerTurn,
  executeAutoBattlePlan,
  getUnitByUid,
  planAutoBattleAction,
  selectTile,
  startStageBattle,
  stepGame
} from '../examples/crownshard/crownshard/simulation.ts'
import type { AutoBattleActionPlan } from '../examples/crownshard/crownshard/auto-battle.ts'
import type { BattleState, ChapterSpec, GameState, HeroClassId, HeroStarTier } from '../examples/crownshard/crownshard/types.ts'

interface RunMetrics {
  readonly outcome: 'victory' | 'defeat' | 'timeout'
  readonly turns: number
  readonly playerActions: number
  readonly alliesAlive: number
  readonly alliesTotal: number
  readonly avgAllyHpRatio: number
  readonly mopUpActions: number
  readonly decisionTurns: number
  readonly sharpDecisionTurns: number
  readonly pincerCount: number
  readonly comboCount: number
  readonly displacementCount: number
  readonly bondCount: number
  readonly hazardCount: number
  readonly basicAttacks: number
  readonly skillCasts: number
  readonly tacticCasts: number
}

function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2)
}

function buildParityState(chapter: ChapterSpec, seed: number): { state: GameState; rawPower: number; scaleToRec: number } {
  const state = createInitialState(seed)
  const diff = chapter.difficulty

  // Match realistic campaign progression tier for this stage difficulty
  const desiredSquadSize = diff >= 2 ? 4 : 3
  const desiredStars: HeroStarTier = diff >= 7 ? 4 : diff >= 5 ? 3 : diff >= 3 ? 2 : 1
  const desiredLevel = Math.min(20, Math.max(1, diff * 2))
  const desiredRarity = diff >= 7 ? 'legendary' : diff >= 5 ? 'epic' : diff >= 3 ? 'rare' : diff >= 2 ? 'uncommon' : 'common'
  const desiredUpgrade = diff >= 7 ? 4 : diff >= 5 ? 3 : diff >= 3 ? 2 : diff >= 2 ? 1 : 0

  if (desiredSquadSize === 4) {
    state.campaign.chaptersCleared = Math.max(state.campaign.chaptersCleared, 3)
    let cleric = state.campaign.heroes.find(h => h.heroId === 'cleric')
    if (!cleric) {
      cleric = {
        uid: 'audit_hero_cleric',
        heroId: 'cleric',
        stars: desiredStars,
        level: desiredLevel,
        xp: 0,
        weaponUid: null,
        armorUid: null,
        relicUid: null
      }
      state.campaign.heroes.push(cleric)
    }
    if (!state.campaign.squadUids.includes(cleric.uid)) {
      state.campaign.squadUids.push(cleric.uid)
    }
  }

  const pickEquip = (slot: 'weapon' | 'armor' | 'relic', heroId: HeroClassId): string | null => {
    const family = heroId === 'knight' || heroId === 'paladin' || heroId === 'champion'
      ? 'vanguard'
      : heroId === 'archer' || heroId === 'rogue'
        ? 'skirmisher'
        : 'arcane'
    const candidates = EQUIPMENT_LIST.filter(e =>
      e.slot === slot && (slot === 'relic' || e.family === family || e.family === 'universal')
    )
    const exact = candidates.find(e => e.rarity === desiredRarity)
    const chosen = exact ?? candidates[candidates.length - 1]
    if (!chosen) return null
    const uid = `audit_eq_${heroId}_${slot}`
    state.campaign.equipment.push({
      uid,
      equipId: chosen.id,
      slot,
      upgradeLevel: desiredUpgrade
    })
    return uid
  }

  for (const uid of state.campaign.squadUids) {
    const hero = state.campaign.heroes.find(h => h.uid === uid)
    if (!hero) continue
    hero.stars = desiredStars
    hero.level = desiredLevel
    if (diff >= 2) {
      hero.weaponUid = pickEquip('weapon', hero.heroId)
      hero.armorUid = pickEquip('armor', hero.heroId)
      hero.relicUid = pickEquip('relic', hero.heroId)
    }
  }

  const rawPower = computeSquadPower(state.campaign)
  // Calibrate ally HP/ATK smoothly toward recommendedPower (bounded to avoid absurd distortion)
  const ratio = chapter.recommendedPower / Math.max(1, rawPower)
  const scaleToRec = Math.max(0.55, Math.min(1.15, Math.sqrt(ratio)))
  return { state, rawPower, scaleToRec }
}

function scaleAllyStats(battle: BattleState, mul: number): void {
  if (mul === 1) return
  for (const u of battle.units) {
    if (u.team !== 'ally') continue
    u.maxHp = Math.max(1, Math.round(u.maxHp * mul))
    u.hp = Math.max(1, Math.round(u.hp * mul))
    u.atk = Math.max(1, Math.round(u.atk * mul))
    if (u.shield > 0) u.shield = Math.round(u.shield * mul)
  }
}

function advanceAnimations(state: GameState): void {
  const battle = state.battle
  if (!battle) return
  let safety = 0
  while (safety < 240 && battle.phase !== 'victory' && battle.phase !== 'defeat') {
    const moving = battle.units.some(u => u.path.length > 0)
    const busy = moving || battle.pendingAction !== null || battle.phase === 'enemy' || battle.bannerTimer > 0
    if (!busy && battle.phase === 'player') break
    stepGame(state, 0.25)
    safety++
  }
}

/**
 * Brain-Off Naive Greedy Agent:
 * - Never casts tactic cards or skills (only basic attacks)
 * - Walks toward nearest living enemy, hits it if in range, ends turn
 * - Ignores displacement, elevation, facing, pincer, combos, healing, telegraphs
 */
function executeNaiveGreedyTurn(state: GameState): void {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return
  const actor = getUnitByUid(battle, battle.activeUnitUid)
  if (!actor || !actor.alive || actor.team !== 'ally') {
    endPlayerTurn(state)
    return
  }

  const enemies = battle.units.filter(u => u.alive && u.team === 'enemy')
  if (enemies.length === 0) {
    endPlayerTurn(state)
    return
  }

  // Pick nearest enemy (simple greedy)
  enemies.sort((a, b) => manhattan(actor.col, actor.row, a.col, a.row) - manhattan(actor.col, actor.row, b.col, b.row))
  const nearest = enemies[0]

  // If already in basic attack range, attack directly
  const tryAttackAnyInRange = (): boolean => {
    for (const enemy of enemies) {
      const inTarget = battle.targetTiles.some(t => t.col === enemy.col && t.row === enemy.row)
      if (inTarget) {
        selectTile(state, enemy.col, enemy.row)
        advanceAnimations(state)
        return true
      }
    }
    return false
  }

  if (tryAttackAnyInRange()) {
    if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid) {
      endPlayerTurn(state)
    }
    return
  }

  // Otherwise move to tile closest to nearest enemy
  if (!actor.moved) {
    const moves = computeMoveTiles(battle, actor)
    let bestTile: { col: number; row: number } | null = null
    let bestDist = manhattan(actor.col, actor.row, nearest.col, nearest.row)
    for (const m of moves) {
      const d = manhattan(m.col, m.row, nearest.col, nearest.row)
      if (d < bestDist) {
        bestDist = d
        bestTile = m
      }
    }
    if (bestTile) {
      selectTile(state, bestTile.col, bestTile.row)
      advanceAnimations(state)
    }
  }

  // Try attacking after moving
  if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid && !actor.acted) {
    tryAttackAnyInRange()
  }

  if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid) {
    endPlayerTurn(state)
  }
}

/**
 * Brain-Off Skill-Spam Agent:
 * - Walks toward nearest enemy and casts the first ready skill (or basic attack)
 * - Zero spatial positioning (ignores elevation, facing, pincer, cover, displacement, telegraphs, tactic cards)
 */
function executeSkillSpamTurn(state: GameState): void {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return
  const actor = getUnitByUid(battle, battle.activeUnitUid)
  if (!actor || !actor.alive || actor.team !== 'ally') {
    endPlayerTurn(state)
    return
  }

  const enemies = battle.units.filter(u => u.alive && u.team === 'enemy')
  if (enemies.length === 0) {
    endPlayerTurn(state)
    return
  }
  enemies.sort((a, b) => manhattan(actor.col, actor.row, a.col, a.row) - manhattan(actor.col, actor.row, b.col, b.row))
  const nearest = enemies[0]

  const tryBestActionInPlace = (): boolean => {
    // Try ready skills first (blindly pick highest tier available)
    for (let sIdx = actor.cooldowns.length - 1; sIdx >= 0; sIdx--) {
      if ((actor.cooldowns[sIdx] ?? 0) > 0) continue
      if (!armSkill(state, sIdx)) continue
      if (battle.targetTiles.length === 0) continue
      // Prefer an enemy tile if present, else an ally tile (heal/self)
      const enemyTile = enemies.find(e => battle.targetTiles.some(t => t.col === e.col && t.row === e.row))
      if (enemyTile) {
        selectTile(state, enemyTile.col, enemyTile.row)
        advanceAnimations(state)
        return true
      }
      const woundedAlly = battle.units
        .filter(u => u.alive && u.team === 'ally' && u.hp < u.maxHp * 0.85)
        .find(a => battle.targetTiles.some(t => t.col === a.col && t.row === a.row))
      if (woundedAlly) {
        selectTile(state, woundedAlly.col, woundedAlly.row)
        advanceAnimations(state)
        return true
      }
    }
    armSkill(state, null)
    for (const enemy of enemies) {
      if (battle.targetTiles.some(t => t.col === enemy.col && t.row === enemy.row)) {
        selectTile(state, enemy.col, enemy.row)
        advanceAnimations(state)
        return true
      }
    }
    return false
  }

  if (tryBestActionInPlace()) {
    if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid) {
      endPlayerTurn(state)
    }
    return
  }

  if (!actor.moved) {
    const moves = computeMoveTiles(battle, actor)
    let bestTile: { col: number; row: number } | null = null
    let bestDist = manhattan(actor.col, actor.row, nearest.col, nearest.row)
    for (const m of moves) {
      const d = manhattan(m.col, m.row, nearest.col, nearest.row)
      if (d < bestDist) {
        bestDist = d
        bestTile = m
      }
    }
    if (bestTile) {
      selectTile(state, bestTile.col, bestTile.row)
      advanceAnimations(state)
    }
  }

  if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid && !actor.acted) {
    tryBestActionInPlace()
  }

  if (state.battle && state.battle.phase === 'player' && state.battle.activeUnitUid === actor.uid) {
    endPlayerTurn(state)
  }
}

function runBattle(
  chapter: ChapterSpec,
  mode: 'naive' | 'skillspam' | 'tactical',
  statMul: number,
  seed: number
): RunMetrics {
  const { state, scaleToRec } = buildParityState(chapter, seed)
  const battle = startStageBattle(state, chapter.id, { deployPhase: false })
  if (battle.phase === 'deploy') confirmDeployment(state)
  scaleAllyStats(battle, scaleToRec * statMul)

  let playerActions = 0
  let mopUpActions = 0
  let decisionTurns = 0
  let sharpDecisionTurns = 0
  let basicAttacks = 0
  let skillCasts = 0
  let tacticCasts = 0

  let pincerCount = 0
  let comboCount = 0
  let displacementCount = 0
  let bondCount = 0
  let hazardCount = 0
  let lastLogId = 0

  const harvestLogs = (): void => {
    for (const entry of battle.combatLog) {
      if (entry.id <= lastLogId) continue
      lastLogId = entry.id
      const t = entry.text
      if (/pincer/i.test(t)) pincerCount++
      if (entry.category === 'combo' || /shatter|freeze|wildfire|combust/i.test(t)) comboCount++
      if (/push|pull|swap|collide|ledge|fall|slam/i.test(t)) displacementCount++
      if (/♥|overwatch|anvil|crossfire|woven/i.test(t)) bondCount++
      if (entry.category === 'hazard' || /geyser|altar|lava/i.test(t)) hazardCount++
    }
  }

  const isDone = (): boolean => battle.phase === 'victory' || battle.phase === 'defeat'

  const maxSteps = 220
  let steps = 0

  while (steps < maxSteps && !isDone()) {
    advanceAnimations(state)
    harvestLogs()
    if (isDone()) break

    if (battle.phase === 'player') {
      const aliveAllies = battle.units.filter(u => u.alive && u.team === 'ally')
      const aliveEnemies = battle.units.filter(u => u.alive && u.team === 'enemy')
      const hasBoss = aliveEnemies.some(u => u.isBoss)
      if (!hasBoss && (aliveEnemies.length <= 1 || aliveAllies.length >= aliveEnemies.length * 3)) {
        mopUpActions++
      }

      playerActions++
      if (mode === 'naive') {
        executeNaiveGreedyTurn(state)
        basicAttacks++
      } else if (mode === 'skillspam') {
        executeSkillSpamTurn(state)
        skillCasts++
      } else {
        const candidates: AutoBattleActionPlan[] = collectAutoBattleCandidates(state, 5)
        if (candidates.length >= 2) {
          decisionTurns++
          const gap = candidates[0].score - candidates[1].score
          const denom = Math.max(10, Math.abs(candidates[0].score))
          if (gap / denom >= 0.25) sharpDecisionTurns++
        }
        const plan = planAutoBattleAction(state)
        if (plan) {
          if (plan.kind === 'tactic') tacticCasts++
          else if (plan.kind === 'skill' || plan.kind === 'move_and_skill') skillCasts++
          else if (plan.kind === 'attack' || plan.kind === 'move_and_attack') basicAttacks++
          const ok = executeAutoBattlePlan(state, plan)
          if (!ok) endPlayerTurn(state)
        } else {
          endPlayerTurn(state)
        }
      }
      advanceAnimations(state)
      harvestLogs()
    } else {
      stepGame(state, 0.25)
      harvestLogs()
    }
    steps++
  }

  const allies = battle.units.filter(u => u.team === 'ally')
  const aliveAllies = allies.filter(u => u.alive)
  const avgHp = allies.length > 0
    ? aliveAllies.reduce((acc, u) => acc + u.hp / Math.max(1, u.maxHp), 0) / allies.length
    : 0

  const outcome = battle.phase === 'victory'
    ? 'victory'
    : battle.phase === 'defeat'
      ? 'defeat'
      : 'timeout'

  return {
    outcome,
    turns: battle.turn,
    playerActions,
    alliesAlive: aliveAllies.length,
    alliesTotal: allies.length,
    avgAllyHpRatio: avgHp,
    mopUpActions,
    decisionTurns,
    sharpDecisionTurns,
    pincerCount,
    comboCount,
    displacementCount,
    bondCount,
    hazardCount,
    basicAttacks,
    skillCasts,
    tacticCasts
  }
}

function fmtOutcome(m: RunMetrics): string {
  const tag = m.outcome === 'victory' ? 'WIN ' : m.outcome === 'defeat' ? 'LOSS' : 'TIME'
  return `${tag}(${m.alliesAlive}/${m.alliesTotal},T${m.turns})`
}

function main(): void {
  const seed = 4242
  console.log('CROWNSHARD CALIBRATED TACTICAL AUDIT (Exact Recommended Power Parity — All 33 Playable Stages)')
  console.log('==================================================================================================================================================')
  console.log(
    'Stage'.padEnd(20),
    'Obj'.padEnd(8),
    'D'.padEnd(2),
    'Naive@1.0x'.padEnd(15),
    'Spam@1.0x'.padEnd(15),
    'Tact@1.0x'.padEnd(15),
    'Tact@0.75x'.padEnd(15),
    'Spam@1.35x'.padEnd(15),
    'Mop%'.padEnd(5),
    'Disp/Pinc/Comb/Bond'
  )
  console.log('-'.repeat(146))

  let naiveWins = 0
  let spamWins = 0
  let tactWins = 0
  let tactUnderWins = 0
  let spamOverWins = 0
  let totalMopUp = 0
  let totalActions = 0
  let totalDisp = 0
  let totalPinc = 0
  let totalComb = 0
  let totalBond = 0
  let totalSharp = 0
  let totalDec = 0

  for (const ch of PLAYABLE_CHAPTERS) {
    const naive = runBattle(ch, 'naive', 1.0, seed)
    const spam = runBattle(ch, 'skillspam', 1.0, seed)
    const tact = runBattle(ch, 'tactical', 1.0, seed)
    const tactUnder = runBattle(ch, 'tactical', 0.75, seed)
    const spamOver = runBattle(ch, 'skillspam', 1.35, seed)

    if (naive.outcome === 'victory') naiveWins++
    if (spam.outcome === 'victory') spamWins++
    if (tact.outcome === 'victory') tactWins++
    if (tactUnder.outcome === 'victory') tactUnderWins++
    if (spamOver.outcome === 'victory') spamOverWins++

    totalMopUp += tact.mopUpActions
    totalActions += tact.playerActions
    totalDisp += tact.displacementCount
    totalPinc += tact.pincerCount
    totalComb += tact.comboCount
    totalBond += tact.bondCount
    totalSharp += tact.sharpDecisionTurns
    totalDec += tact.decisionTurns

    const mopPct = tact.playerActions > 0 ? Math.round((tact.mopUpActions / tact.playerActions) * 100) : 0
    const objKind = ch.objective?.kind ?? 'rout'
    console.log(
      ch.id.padEnd(20),
      objKind.slice(0, 7).padEnd(8),
      String(ch.difficulty).padEnd(2),
      fmtOutcome(naive).padEnd(15),
      fmtOutcome(spam).padEnd(15),
      fmtOutcome(tact).padEnd(15),
      fmtOutcome(tactUnder).padEnd(15),
      fmtOutcome(spamOver).padEnd(15),
      `${mopPct}%`.padEnd(5),
      `${tact.displacementCount}/${tact.pincerCount}/${tact.comboCount}/${tact.bondCount}`
    )
  }

  const n = PLAYABLE_CHAPTERS.length
  console.log('='.repeat(146))
  console.log(`SUMMARY across ${n} stages (calibrated to recommendedPower):`)
  console.log(`  Naive Basic-Only @ 1.0x:            ${naiveWins}/${n} wins (${Math.round((naiveWins / n) * 100)}%)`)
  console.log(`  Brain-Off Skill-Spam @ 1.0x:        ${spamWins}/${n} wins (${Math.round((spamWins / n) * 100)}%)`)
  console.log(`  Tactical Auto @ 1.0x:               ${tactWins}/${n} wins (${Math.round((tactWins / n) * 100)}%)`)
  console.log(`  Tactical Auto @ 0.75x (-25% stats): ${tactUnderWins}/${n} wins (${Math.round((tactUnderWins / n) * 100)}%)`)
  console.log(`  Brain-Off Skill-Spam @ 1.35x (+35%):${spamOverWins}/${n} wins (${Math.round((spamOverWins / n) * 100)}%)`)
  console.log(`  Spatial Skill Gap (Tact - Spam @1x): ${tactWins - spamWins} stages`)
  console.log(`  Stat Bypass vs Skill Mastery:       Spam+35% beat ${spamOverWins}/${n} vs Tactical-25% beat ${tactUnderWins}/${n}`)
  console.log(`  Mop-Up Turn Share (Tact@1.0x):      ${totalActions > 0 ? Math.round((totalMopUp / totalActions) * 100) : 0}% (${totalMopUp}/${totalActions} player turns)`)
  console.log(`  Avg subsystem events/battle:        Disp=${(totalDisp / n).toFixed(2)}, Pincer=${(totalPinc / n).toFixed(2)}, ElemCombo=${(totalComb / n).toFixed(2)}, Bond=${(totalBond / n).toFixed(2)}`)
}

main()
