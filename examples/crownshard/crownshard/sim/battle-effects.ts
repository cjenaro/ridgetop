import { CHAPTERS, EQUIPMENT_BY_ID, EQUIPMENT_LIST, HERO_LIST, TACTIC_LIST } from '../data.ts'
import { selectProtectedEquipment } from '../forge.ts'
import { discoverEnemyInCodex } from '../codex.ts'
import { BOSS_REMATCH_REWARD_SCALE, isStageBossEncounter } from '../progression-unlocks.ts'
import { appendCombatLog, formatDamageLog, formatHazardLog, formatHealLog, formatKoLog, formatStatusLog } from '../combat-log.ts'
import { MIRACLE_TETHER_HP_RATIO, MIRACLE_TETHER_SHIELD, UNBROKEN_RESOLVE_CT, computeUnitBondAssist, findMiracleTetherCleric, findUnbrokenResolvePartners, hasPhalanxCoverIgnore, recordBattleBondSpark, recordSquadBattleBonds, triggerBattleBanter } from '../hero-bonds.ts'
import type { DisplacementResult } from '../forced-movement.ts'
import { applyCoverCellDamage, isDestructibleCover } from '../destructible-cover.ts'
import { KO_COUNTDOWN_TURNS, MAX_POISON_STACKS, TALL_GRASS_RANGED_CRIT_REDUCTION, cellHeightAt, gridToWorld, isUnitDowned, terrainDefBonus } from '../types.ts'
import type { AttackArc, BattleHeroXpGain, BattleReward, BattleState, BattleUnit, BossTelegraphElement, BossTelegraphZone, DifficultyLevel, ElementKind, GameState, HeroClassId, OwnedEquipCard, OwnedHeroCard, OwnedTacticCard, Rarity, StatusKind } from '../types.ts'
import { ARCANE_CONDUIT_SPLASH_RATIO, CHAMPION_KO_CT_SURGE, computeAttackerDamageMultiplier, computeBackstabPassiveCritBonus, computeBonusIgnoreArmor, computeDefenderIncomingDamageMultiplier, computeKoHealAmount, computeOverhealShield, computeShieldWallDefBonus, shouldApplyBurnOnCrit, unitHasEquip } from '../passives.ts'
import { computeGearSetCombatBonuses } from '../gear-sets.ts'
import type { ElementalComboResult } from '../elemental-combos.ts'
import { computeWeatherCombatModifiers, weatherSlowDurationBonus } from '../weather.ts'
import { XP_ACTION_BOSS_KO, XP_ACTION_DAMAGE, XP_ACTION_KO, grantHeroXp, heroLevelProgress, levelStatBonuses, normalizeHeroLevel, victoryXpBonus } from '../leveling.ts'
import { createSummonedEnemyUnit } from '../enemy-archetypes.ts'
import { applyFrontierBossPhaseTransition, findFrontierSummonTiles, getUnbrokenCrownPhase2Config, shouldTriggerUnbrokenCrownPhase2 } from '../expansion-frontier.ts'
import { closestFootprintCell } from '../expansion-act2.ts'
import { CINDER_ARENA_MAX_ROUNDS, CROWNLESS_DEEP_MAX_FLOOR, applyGauntletInterRoundRecovery, canAdvanceGauntletRound, createGauntletWaveUnits, formatAbyssFloorLabel, getGauntletWaveSpec, getStarfallFirstClearBonus, isCrownlessDeepStage, resolveCrownlessDeepVictoryRewards } from '../expansion-endgame.ts'
import { baseReplayWeightsForDifficulty, computeChallengeRewards, mutatorDamageMultiplier, mutatorMeleeDrainBonus, recordClearedStageTier } from '../mutators.ts'
import { evaluateAndRecordBattleMastery } from '../mastery.ts'
import { abandonEndlessRun, canTriggerPhoenixGrace, computeEndlessAttackerDamageMultiplier, computeEndlessBlessingModifiers, prepareEndlessVictoryDraft, shouldEndlessApplyBurnOnCrit } from '../endless-roguelite.ts'
import { getWorldMapEventById, removeWorldMapEvent, resolveWorldEventVictoryReward, tickWorldMapEvents } from '../world-events.ts'
import { applyBossPhaseShift, clearBossTelegraphsForCaster, shouldTriggerBossPhaseShift } from '../boss-telegraphs.ts'
import { CRIT_DAMAGE_MULTIPLIER, MAX_COMBAT_CRIT_CHANCE, addFloat, allocUid, capOffensiveMultiplier, clamp, computeMitigatedDamage, computeReviveHp, computeTurnOrderPreview, computeUnitMaxShield, getUnitByUid, isBattleEnded, isCellInBounds, isChestClaimed, manhattan, randFloat, unitAt } from './core.ts'
import { getHeroByUid, isStageCleared, maxSquadSize } from './campaign.ts'
import { rollRarity, pickNearestByRarity } from './packs.ts'
import { elevationDamageMultiplier, computeCoverBonus, computeAttackArc, attackArcModifiers, refreshHighlights } from './battle-grid.ts'
import { evaluateBattleObjective } from './battle-setup.ts'

export function awardHeroBattleXp(
  state: GameState,
  heroUnit: BattleUnit,
  amount: number
): void {
  const battle = state.battle
  if (!battle || heroUnit.team !== 'ally' || amount <= 0) return
  const owned = getHeroByUid(state.campaign, heroUnit.uid)
  if (!owned) return

  const expectedLevel = Math.max(1, battle.difficulty * 2)
  const overLevel = battle.endlessWave === 0 ? (owned.level ?? 1) - expectedLevel : 0
  const scaledAmount = overLevel >= 5
    ? Math.max(1, Math.round(amount * 0.25))
    : overLevel >= 3
      ? Math.max(1, Math.round(amount * 0.5))
      : amount

  const res = grantHeroXp(owned, scaledAmount)
  if (res.xpGained <= 0) return

  battle.xpEarnedByHero[heroUnit.uid] = (battle.xpEarnedByHero[heroUnit.uid] ?? 0) + res.xpGained
  addFloat(battle, heroUnit.x, heroUnit.y + 0.72, heroUnit.z, `+${res.xpGained} XP`, '#7ef0ff')

  if (res.levelsGained > 0) {
    const oldBonus = levelStatBonuses(owned.heroId, res.oldLevel)
    const newBonus = levelStatBonuses(owned.heroId, res.newLevel)
    const hpGain = Math.max(0, newBonus.hp - oldBonus.hp)
    heroUnit.level = res.newLevel
    heroUnit.maxHp += hpGain
    if (heroUnit.alive && hpGain > 0) {
      heroUnit.hp = Math.min(heroUnit.maxHp, heroUnit.hp + hpGain)
    }
    heroUnit.atk += newBonus.atk - oldBonus.atk
    heroUnit.def += newBonus.def - oldBonus.def
    heroUnit.speed = clamp(heroUnit.speed + (newBonus.speed - oldBonus.speed), 4, battle.endlessWave > 0 ? 30 : 20)
    heroUnit.crit = clamp(heroUnit.crit + (newBonus.crit - oldBonus.crit), 0, battle.endlessWave > 0 ? 0.75 : 0.65)
    addFloat(battle, heroUnit.x, heroUnit.y + 1.08, heroUnit.z, `LEVEL UP! LV ${res.newLevel}`, '#ffe16b')
    state.vfx.push({ kind: 'levelup', at: [heroUnit.x, heroUnit.y + 0.5, heroUnit.z] })
  }
}

interface DamageResult {
  readonly hpDamage: number
  readonly absorbed: number
  readonly rolledDamage: number
  readonly isCrit: boolean
}

export function triggerOnKoEffects(
  state: GameState,
  attacker: BattleUnit | null,
  defeated: BattleUnit,
  opts: { readonly isSkillKill: boolean; readonly rawHitDamage: number }
): void {
  const battle = state.battle
  if (!battle || !attacker || !attacker.alive || attacker.team === defeated.team) return

  // Champion Innate Passive — Relentless Momentum: KO grants Empower & CT surge (max 1x/turn)
  // Uses 2 turns so start-of-next-turn decrement leaves 1 active Empower turn on Champion's next action.
  if (attacker.heroId === 'champion' && !attacker.momentumUsedThisTurn) {
    attacker.momentumUsedThisTurn = true
    attacker.empowerTurns = Math.max(attacker.empowerTurns, 2)
    attacker.ct += CHAMPION_KO_CT_SURGE
    addFloat(battle, attacker.x, attacker.y + 0.62, attacker.z, `MOMENTUM! +${CHAMPION_KO_CT_SURGE} CT`, '#ff9c66')
    appendCombatLog(battle, 'status', formatStatusLog({ targetName: attacker.name, status: 'empower', phase: 'apply' }))
  }

  // Crimson Pendant (`blood_amulet`): Heal +14 HP on KO
  const koHeal = computeKoHealAmount(attacker)
  if (koHeal > 0) {
    applyHealAndShield(state, attacker, koHeal, 0, attacker, { sourceLabel: 'Crimson Pendant' })
  }

  // Solis Crownblade (`solis_crownblade`): +1 AP on first KO
  if (attacker.team === 'ally' && !attacker.crownbladeKoUsed && unitHasEquip(attacker, 'solis_crownblade')) {
    attacker.crownbladeKoUsed = true
    battle.ap = Math.min(battle.maxAp, battle.ap + 1)
    addFloat(battle, attacker.x, attacker.y + 0.85, attacker.z, 'CROWNBLADE +1 AP', '#ffe066')
  }

  // Mage Innate Passive — Arcane Conduit: skill KO refunds +1 AP (max 1x/turn) & splash magic DMG to 1 adjacent enemy
  if (opts.isSkillKill && attacker.heroId === 'mage') {
    if (attacker.team === 'ally' && !attacker.conduitUsedThisTurn) {
      attacker.conduitUsedThisTurn = true
      battle.ap = Math.min(battle.maxAp, battle.ap + 1)
      addFloat(battle, attacker.x, attacker.y + 0.62, attacker.z, 'CONDUIT +1 AP', '#7ef2ff')
    }
    const adjacentFoes = battle.units
      .filter(u =>
        u.alive &&
        u.team === defeated.team &&
        u.uid !== defeated.uid &&
        manhattan(u.col, u.row, defeated.col, defeated.row) === 1
      )
      .sort((a, b) => (a.hp !== b.hp ? a.hp - b.hp : a.uid.localeCompare(b.uid)))
    const splashTarget = adjacentFoes[0]
    if (splashTarget) {
      const splashDmg = Math.max(4, Math.round(opts.rawHitDamage * ARCANE_CONDUIT_SPLASH_RATIO))
      let rem = splashDmg
      let absorbed = 0
      if (splashTarget.shield > 0) {
        absorbed = Math.min(splashTarget.shield, rem)
        splashTarget.shield -= absorbed
        rem -= absorbed
      }
      splashTarget.hp = Math.max(0, splashTarget.hp - rem)
      splashTarget.hitFlash = 0.24
      splashTarget.animState = 'hit'
      splashTarget.animTimer = 0.26
      state.vfx.push({ kind: 'burst', style: 'arcane', at: [splashTarget.x, splashTarget.y + 0.65, splashTarget.z], radius: 0.9, uid: attacker.uid })
      state.vfx.push({
        kind: 'impact',
        uid: splashTarget.uid,
        attackerUid: attacker.uid,
        arc: 'front',
        crit: false,
        blocked: rem === 0 && absorbed > 0,
        absorbed,
        damage: rem
      })
      addFloat(battle, splashTarget.x, splashTarget.y + 0.35, splashTarget.z, rem > 0 ? `CONDUIT -${rem}` : `BLOCK ${absorbed}`, '#a5b8ff')
      appendCombatLog(
        battle,
        'attack',
        formatDamageLog({
          attackerName: attacker.name,
          targetName: splashTarget.name,
          hpDamage: rem,
          absorbed,
          skillName: 'Arcane Conduit'
        })
      )
      if (splashTarget.hp <= 0) {
        handleUnitDefeat(state, splashTarget)
        if (attacker.team === 'ally' && splashTarget.team === 'enemy') {
          awardHeroBattleXp(state, attacker, XP_ACTION_DAMAGE + (splashTarget.isBoss ? XP_ACTION_BOSS_KO : XP_ACTION_KO))
        }
      } else {
        triggerFrontierBossPhaseIfReady(state, splashTarget)
      }
    }
  }
}

interface ApplyDamageLogOpts {
  readonly skillName?: string | null
  readonly suppressLog?: boolean
}

export function applyDamageDetailed(
  state: GameState,
  attacker: BattleUnit | null,
  defender: BattleUnit,
  rawDamage: number,
  ignoreArmor: number,
  canCrit: boolean,
  isSkillDamage = false,
  logOpts?: ApplyDamageLogOpts,
  isMeleeAttack?: boolean,
  element: ElementKind | null = null
): DamageResult {
  const battle = state.battle
  if (!battle || !defender.alive) {
    return { hpDamage: 0, absorbed: 0, rolledDamage: 0, isCrit: false }
  }

  let offMul = 1
  let attackArc: AttackArc = 'front'
  let arcCritBonus = 0
  let coverBonus = 0
  let setIgnoreArmor = 0
  const hitCell = attacker ? closestFootprintCell(attacker.col, attacker.row, defender) : { col: defender.col, row: defender.row }
  const terrainDef = terrainDefBonus(battle.cells[hitCell.row][hitCell.col].terrain)
  const attackerBond = attacker ? computeUnitBondAssist(battle, attacker) : null
  const defenderBond = computeUnitBondAssist(battle, defender)
  if (attacker) {
    const aLvl = cellHeightAt(battle, attacker.col, attacker.row)
    const dLvl = cellHeightAt(battle, hitCell.col, hitCell.row)
    offMul *= elevationDamageMultiplier(aLvl, dLvl)
    coverBonus = hasPhalanxCoverIgnore(battle, attacker, defender, { campaignBonds: state.campaign.heroBonds })
      ? 0
      : computeCoverBonus(battle, attacker.col, attacker.row, hitCell.col, hitCell.row, attacker)
    attackArc = computeAttackArc(attacker.col, attacker.row, hitCell.col, hitCell.row, defender.facing)
    const arcMod = attackArcModifiers(attackArc)
    offMul *= arcMod.dmgMul
    arcCritBonus = arcMod.critBonus + computeBackstabPassiveCritBonus(attacker, attackArc)
    if (attacker.empowerTurns > 0) offMul *= 1.25
    offMul *= computeAttackerDamageMultiplier(attacker, defender)
    const setCombat = computeGearSetCombatBonuses(attacker, defender, isSkillDamage, attackArc)
    offMul *= setCombat.damageMul
    setIgnoreArmor = setCombat.bonusIgnoreArmor
    offMul *= mutatorDamageMultiplier(battle)
    offMul *= computeEndlessAttackerDamageMultiplier(battle.endlessBlessings, attacker, defender)
    if (attackerBond?.active) offMul *= attackerBond.atkMul
    // Point-blank bow weakness: Archers firing at adjacent foes (dist 1) suffer -28% damage
    if (attacker.heroId === 'archer' && manhattan(attacker.col, attacker.row, hitCell.col, hitCell.row) === 1) {
      offMul *= 0.72
    }
  }
  const weatherMod = computeWeatherCombatModifiers(battle.weather, element, attackArc)
  offMul *= weatherMod.damageMul
  const dmg = rawDamage * capOffensiveMultiplier(offMul) * computeDefenderIncomingDamageMultiplier(defender, isSkillDamage)

  const totalIgnoreArmor =
    attacker === null && ignoreArmor >= 1
      ? 1
      : clamp(ignoreArmor + computeBonusIgnoreArmor(attacker, defender.def) + setIgnoreArmor, 0, 0.75)
  const shieldWallDef = computeShieldWallDefBonus(battle, defender)
  const bondedBaseDef = defender.def * (defenderBond.active ? defenderBond.defMul : 1)
  const effDef = Math.max(0, (bondedBaseDef + shieldWallDef) * (1 - totalIgnoreArmor) + terrainDef + coverBonus)
  let finalDmg = computeMitigatedDamage(dmg, effDef, 4)

  let isCrit = false
  const rangedTallGrass = attacker !== null &&
    manhattan(attacker.col, attacker.row, hitCell.col, hitCell.row) >= 2 &&
    battle.cells[hitCell.row][hitCell.col].terrain === 'tall_grass'
  const grassCritPenalty = rangedTallGrass ? TALL_GRASS_RANGED_CRIT_REDUCTION : 0
  const bondCritBonus = canCrit && attackerBond?.active ? attackerBond.critBonus : 0
  if (canCrit && attacker && randFloat(state.campaign) < clamp(attacker.crit + arcCritBonus + weatherMod.critBonus + bondCritBonus - grassCritPenalty, 0, MAX_COMBAT_CRIT_CHANCE)) {
    isCrit = true
    finalDmg = Math.round(finalDmg * CRIT_DAMAGE_MULTIPLIER)
  }
  const rolledDamage = finalDmg

  let absorbed = 0
  if (defender.shield > 0) {
    absorbed = Math.min(defender.shield, finalDmg)
    defender.shield -= absorbed
    finalDmg -= absorbed
  }

  // Boss Phase II HP gate: prevent single-hit burst from skipping Phase II awakening
  const wasBossPhase1 = defender.isBoss && (defender.bossPhase ?? 1) < 2 && defender.hp > Math.floor(defender.maxHp * 0.5)
  let nextHp = Math.max(0, defender.hp - finalDmg)
  if (wasBossPhase1 && nextHp <= 0) {
    nextHp = Math.max(1, Math.floor(defender.maxHp * 0.35))
    finalDmg = Math.max(0, defender.hp - nextHp)
  }
  defender.hp = nextHp
  state.vfx.push({
    kind: 'impact',
    uid: defender.uid,
    attackerUid: attacker ? attacker.uid : null,
    arc: attackArc,
    crit: isCrit,
    blocked: finalDmg === 0 && absorbed > 0,
    absorbed,
    damage: finalDmg
  })
  if (isCrit) {
    state.vfx.push({
      kind: 'camera_cue',
      cue: 'crit',
      at: [defender.x, defender.y, defender.z]
    })
    if (attacker && attacker.team === 'ally' && defender.team === 'enemy') {
      triggerBattleBanter(battle, 'crit', { speakerUnit: attacker, seed: state.campaign.seed })
    }
  }
  defender.hitFlash = 0.28
  defender.animState = 'hit'
  defender.animTimer = 0.30
  battle.shake = Math.max(battle.shake, isCrit || attackArc === 'back' ? 0.36 : 0.18)

  const friendlyFire = Boolean(attacker && attacker.team === defender.team)
  if (!logOpts?.suppressLog) {
    const logCat = isCrit && finalDmg > 0 ? 'crit' : 'attack'
    const blockAccent = finalDmg === 0 && absorbed > 0 ? '#7ed9ff' : undefined
    appendCombatLog(
      battle,
      logCat,
      formatDamageLog({
        attackerName: attacker?.name ?? null,
        targetName: defender.name,
        hpDamage: finalDmg,
        absorbed,
        isCrit,
        attackArc,
        skillName: logOpts?.skillName ?? null,
        friendlyFire
      }),
      blockAccent ? { accentHex: blockAccent } : undefined
    )
  }

  if (finalDmg > 0) {
    addFloat(
      battle,
      defender.x,
      defender.y,
      defender.z,
      isCrit ? `CRIT -${finalDmg}!` : `-${finalDmg}`,
      isCrit ? '#ffe16b' : '#ff7b6b'
    )
    if (attackArc === 'back') {
      addFloat(battle, defender.x, defender.y + 0.42, defender.z, 'BACKSTAB +25%!', '#ff9cf0')
    } else if (attackArc === 'flank') {
      addFloat(battle, defender.x, defender.y + 0.42, defender.z, 'FLANK +12%', '#ffd166')
    }
    if (friendlyFire) {
      addFloat(battle, defender.x, defender.y + 0.76, defender.z, 'ALLY HIT!', '#ff66a8')
    }
    state.sounds.push({ kind: isCrit ? 'crit' : 'hit' })
  } else if (absorbed > 0) {
    addFloat(battle, defender.x, defender.y, defender.z, `BLOCK ${absorbed}`, '#7ed9ff')
    state.sounds.push({ kind: 'shield' })
  }

  const resolvedMelee = isMeleeAttack !== undefined
    ? isMeleeAttack
    : Boolean(attacker && attacker.range <= 1 && manhattan(attacker.col, attacker.row, defender.col, defender.row) === 1)
  const effectiveLifesteal = attacker
    ? attacker.lifesteal + mutatorMeleeDrainBonus(battle, resolvedMelee)
    : 0
  if (attacker && effectiveLifesteal > 0 && finalDmg > 0 && attacker.alive) {
    const heal = Math.max(2, Math.round(finalDmg * effectiveLifesteal))
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal)
    addFloat(battle, attacker.x, attacker.y, attacker.z, `+${heal}`, '#6effa8')
    appendCombatLog(
      battle,
      'heal',
      formatHealLog({ sourceName: attacker.name, targetName: attacker.name, healAmount: heal, sourceLabel: 'Lifesteal' })
    )
  }

  if (defender.hp <= 0) {
    handleUnitDefeat(state, defender)
    if (!defender.alive) {
      triggerOnKoEffects(state, attacker, defender, { isSkillKill: isSkillDamage, rawHitDamage: rolledDamage })
      if (attacker && attacker.team === 'ally' && defender.team === 'enemy') {
        triggerBattleBanter(battle, 'ko', { speakerUnit: attacker, seed: state.campaign.seed })
      }
    }
  } else {
    if (
      isCrit &&
      attacker &&
      attacker.team !== defender.team &&
      (shouldApplyBurnOnCrit(attacker) || shouldEndlessApplyBurnOnCrit(battle.endlessBlessings, attacker))
    ) {
      applyStatus(battle, defender, 'burn')
    }
    triggerFrontierBossPhaseIfReady(state, defender)
  }
  if (attacker && attacker.team === 'ally' && defender.team === 'enemy' && (finalDmg > 0 || absorbed > 0)) {
    const koBonus = defender.hp <= 0 ? (defender.isBoss ? XP_ACTION_BOSS_KO : XP_ACTION_KO) : 0
    awardHeroBattleXp(state, attacker, XP_ACTION_DAMAGE + koBonus)
  }

  return { hpDamage: finalDmg, absorbed, rolledDamage, isCrit }
}

export function applyDamage(
  state: GameState,
  attacker: BattleUnit | null,
  defender: BattleUnit,
  rawDamage: number,
  ignoreArmor: number,
  canCrit: boolean,
  isSkillDamage = false,
  logOpts?: ApplyDamageLogOpts,
  isMeleeAttack?: boolean,
  element: ElementKind | null = null
): number {
  return applyDamageDetailed(state, attacker, defender, rawDamage, ignoreArmor, canCrit, isSkillDamage, logOpts, isMeleeAttack, element).hpDamage
}

export function handleUnitDefeat(state: GameState, unit: BattleUnit): void {
  const battle = state.battle
  if (!battle) return
  if (unit.team === 'ally' && canTriggerPhoenixGrace(battle, unit)) {
    const ratio = computeEndlessBlessingModifiers(battle.endlessBlessings).phoenixReviveRatio
    battle.phoenixGraceUsed = true
    unit.alive = true
    unit.downed = false
    unit.koCountdown = 0
    unit.hp = computeReviveHp(unit, ratio)
    unit.shield = 0
    unit.path = []
    unit.moveProgress = 0
    unit.burnTurns = 0
    unit.slowTurns = 0
    unit.stunTurns = 0
    unit.poisonStacks = 0
    unit.animState = 'idle'
    unit.animTimer = 0
    addFloat(battle, unit.x, unit.y + 0.55, unit.z, 'PHOENIX GRACE!', '#ffcb57')
    addFloat(battle, unit.x, unit.y + 0.12, unit.z, `+${unit.hp} HP`, '#6effa8')
    appendCombatLog(
      battle,
      'heal',
      `Phoenix Grace revives ${unit.name} with ${unit.hp} HP!`,
      { accentHex: '#ffcb57' }
    )
    state.sounds.push({ kind: 'heal', pitch: 1.15 })
    state.vfx.push({ kind: 'revive', at: [unit.x, unit.y + 0.55, unit.z], uid: unit.uid })
    return
  }
  // Cleric Rank 3 Miracle Tether: prevents a bonded partner's first KO once per battle
  if (unit.team === 'ally') {
    const tetherCleric = findMiracleTetherCleric(battle, unit, state.campaign.heroBonds)
    if (tetherCleric) {
      battle.miracleTetherUsed = true
      unit.alive = true
      unit.downed = false
      unit.koCountdown = 0
      unit.hp = Math.max(1, Math.round(unit.maxHp * MIRACLE_TETHER_HP_RATIO))
      unit.shield = Math.min(computeUnitMaxShield(unit), unit.shield + MIRACLE_TETHER_SHIELD)
      unit.path = []
      unit.moveProgress = 0
      unit.burnTurns = 0
      unit.slowTurns = 0
      unit.stunTurns = 0
      unit.poisonStacks = 0
      unit.animState = 'idle'
      unit.animTimer = 0
      recordBattleBondSpark(battle, tetherCleric.heroId, unit.heroId, 1)
      addFloat(battle, unit.x, unit.y + 0.62, unit.z, '♥ MIRACLE TETHER!', '#ffe378')
      addFloat(battle, unit.x, unit.y + 0.18, unit.z, `+${unit.hp} HP · +${MIRACLE_TETHER_SHIELD} SHD`, '#6effa8')
      appendCombatLog(
        battle,
        'heal',
        `♥ ${tetherCleric.name}'s Miracle Tether saves ${unit.name} (${unit.hp} HP, +${MIRACLE_TETHER_SHIELD} SHD)!`,
        { accentHex: '#ffe378' }
      )
      state.sounds.push({ kind: 'heal', pitch: 1.22 })
      state.vfx.push({ kind: 'revive', at: [unit.x, unit.y + 0.55, unit.z], uid: unit.uid })
      triggerBattleBanter(battle, 'revive', {
        speakerUnit: tetherCleric,
        partnerUnit: unit,
        force: true,
        seed: state.campaign.seed
      })
      return
    }
  }
  unit.hp = 0
  unit.alive = false
  unit.shield = 0
  unit.path = []
  unit.moveProgress = 0
  unit.moved = false
  unit.acted = false
  unit.burnTurns = 0
  unit.slowTurns = 0
  unit.stunTurns = 0
  unit.empowerTurns = 0
  unit.tauntTurns = 0
  unit.hasteTurns = 0
  unit.poisonStacks = 0
  if (unit.team === 'ally') {
    unit.downed = true
    unit.koCountdown = KO_COUNTDOWN_TURNS
    unit.ct = 0
    addFloat(battle, unit.x, unit.y + 0.35, unit.z, `DOWNED (${KO_COUNTDOWN_TURNS})`, '#ffb84d')
    appendCombatLog(battle, 'ko', formatKoLog({ unitName: unit.name, kind: 'downed', countdown: KO_COUNTDOWN_TURNS }))
    state.sounds.push({ kind: 'ko' })
    state.vfx.push({ kind: 'ko', at: [unit.x, unit.y + 0.6, unit.z], isBoss: false, downed: true })
    triggerBattleBanter(battle, 'ko', { partnerUnit: unit, allyDowned: true, seed: state.campaign.seed })
    // Universal Rank 3 Unbroken Resolve: surviving Rank 3 bonded partners surge with Empower + CT
    const resolvePartners = findUnbrokenResolvePartners(battle, unit, state.campaign.heroBonds)
    for (const partner of resolvePartners) {
      partner.empowerTurns = Math.max(partner.empowerTurns, 2)
      partner.ct = Math.min(100, partner.ct + UNBROKEN_RESOLVE_CT)
      addFloat(battle, partner.x, partner.y + 0.68, partner.z, `♥ UNBROKEN RESOLVE! +${UNBROKEN_RESOLVE_CT} CT`, '#ff96c5')
      appendCombatLog(
        battle,
        'reaction',
        `♥ ${partner.name} surges with Unbroken Resolve for ${unit.name} (Empower +${UNBROKEN_RESOLVE_CT} CT)!`,
        { accentHex: '#ff96c5' }
      )
      state.vfx.push({ kind: 'burst', style: 'holy', at: [partner.x, partner.y + 0.7, partner.z], uid: partner.uid })
    }
  } else {
    unit.downed = false
    unit.koCountdown = 0
    clearBossTelegraphsForCaster(battle, unit.uid)
    discoverEnemyInCodex(state.campaign, unit.enemyId)
    appendCombatLog(battle, 'ko', formatKoLog({ unitName: unit.name, kind: 'ko', isBoss: unit.isBoss }))
    state.sounds.push({ kind: 'ko' })
    state.vfx.push({ kind: 'ko', at: [unit.x, unit.y + 0.6, unit.z], isBoss: unit.isBoss })
  }
}

export function reviveHero(
  state: GameState,
  target: BattleUnit,
  reviveHp: number,
  shieldAmount = 0,
  reviverName?: string | null,
  sourceLabel?: string | null
): boolean {
  const battle = state.battle
  if (!battle || !isUnitDowned(target)) return false
  target.alive = true
  target.downed = false
  target.koCountdown = 0
  target.hp = clamp(Math.max(1, Math.round(reviveHp)), 1, target.maxHp)
  target.shield = Math.max(0, shieldAmount)
  target.ct = 0
  target.moved = false
  target.acted = false
  target.burnTurns = 0
  target.slowTurns = 0
  target.stunTurns = 0
  target.empowerTurns = 0
  target.tauntTurns = 0
  target.hasteTurns = 0
  target.poisonStacks = 0
  target.animState = 'idle'
  target.animTimer = 0
  addFloat(battle, target.x, target.y + 0.45, target.z, 'REVIVED!', '#ffe378')
  addFloat(battle, target.x, target.y, target.z, `+${target.hp} HP`, '#6effa8')
  if (shieldAmount > 0) {
    addFloat(battle, target.x, target.y + 0.22, target.z, `+${shieldAmount} SHD`, '#7ed9ff')
  }
  appendCombatLog(
    battle,
    'heal',
    formatHealLog({
      sourceName: reviverName ?? null,
      targetName: target.name,
      healAmount: target.hp,
      shieldAmount,
      revived: true,
      sourceLabel: sourceLabel ?? null
    })
  )
  state.vfx.push({ kind: 'revive', at: [target.x, target.y, target.z], uid: target.uid })
  state.vfx.push({ kind: 'heal', at: [target.x, target.y + 0.5, target.z] })
  state.sounds.push({ kind: 'heal', pitch: 1.2 })
  const reviverUnit = reviverName
    ? battle.units.find(u => u.team === 'ally' && u.alive && u.uid !== target.uid && u.name === reviverName) ?? null
    : null
  triggerBattleBanter(battle, 'revive', {
    speakerUnit: reviverUnit ?? target,
    partnerUnit: reviverUnit ? target : undefined,
    seed: state.campaign.seed
  })
  return true
}

export function applyHealAndShield(
  state: GameState,
  target: BattleUnit,
  healAmount: number,
  shieldAmount: number,
  healer?: BattleUnit | null,
  opts?: { readonly sourceLabel?: string | null; readonly suppressLog?: boolean }
): void {
  const battle = state.battle
  if (!battle || !target.alive) return
  const overhealShield = computeOverhealShield(healer, target, healAmount, shieldAmount)
  let gained = 0
  if (healAmount > 0) {
    const before = target.hp
    target.hp = Math.min(target.maxHp, target.hp + healAmount)
    gained = target.hp - before
    addFloat(battle, target.x, target.y, target.z, `+${gained > 0 ? gained : healAmount} HP`, '#6effa8')
    state.vfx.push({ kind: 'heal', at: [target.x, target.y + 0.5, target.z] })
    state.sounds.push({ kind: 'heal' })
  }
  const totalShield = shieldAmount + overhealShield
  if (totalShield > 0) {
    const maxShield = computeUnitMaxShield(target)
    const beforeShield = target.shield
    target.shield = Math.min(maxShield, target.shield + totalShield)
    const appliedShield = Math.max(0, target.shield - beforeShield)
    addFloat(
      battle,
      target.x,
      target.y + 0.35,
      target.z,
      overhealShield > 0 && shieldAmount === 0
        ? `GRACE +${appliedShield} SHD`
        : appliedShield > 0
          ? `+${appliedShield} SHD`
          : 'MAX SHD',
      '#7ed9ff'
    )
    state.vfx.push({ kind: 'shield', at: [target.x, target.y + 0.5, target.z] })
    state.sounds.push({ kind: 'shield' })
  }
  if (!opts?.suppressLog && (healAmount > 0 || totalShield > 0)) {
    appendCombatLog(
      battle,
      'heal',
      formatHealLog({
        sourceName: healer?.name ?? null,
        targetName: target.name,
        healAmount: healAmount > 0 ? (gained > 0 ? gained : healAmount) : 0,
        shieldAmount: totalShield,
        sourceLabel: opts?.sourceLabel ?? null
      })
    )
  }
  if (healer && healer.team === 'ally' && target.team === 'ally' && healer.uid !== target.uid && (healAmount > 0 || totalShield > 0)) {
    triggerBattleBanter(battle, 'heal', {
      speakerUnit: healer,
      partnerUnit: target,
      seed: state.campaign.seed
    })
  }
}

export function isBeneficialStatus(status: StatusKind): boolean {
  return status === 'empower' || status === 'taunt' || status === 'haste'
}

export function applyPoisonTick(state: GameState, unit: BattleUnit, dmg: number): void {
  const battle = state.battle
  if (!battle || !unit.alive || dmg <= 0) return
  unit.hp = Math.max(0, unit.hp - dmg)
  state.vfx.push({
    kind: 'impact',
    uid: unit.uid,
    attackerUid: null,
    arc: 'front',
    crit: false,
    blocked: false,
    absorbed: 0,
    damage: dmg
  })
  unit.hitFlash = 0.24
  unit.animState = 'hit'
  unit.animTimer = 0.28
  addFloat(battle, unit.x, unit.y, unit.z, `POISON -${dmg}`, '#8dff4f')
  appendCombatLog(battle, 'status', formatStatusLog({ targetName: unit.name, status: 'poison', phase: 'tick', damage: dmg }))
  state.sounds.push({ kind: 'hit', pitch: 0.85 })
  if (unit.hp <= 0) {
    handleUnitDefeat(state, unit)
  } else {
    triggerFrontierBossPhaseIfReady(state, unit)
  }
}

export function applyEquipmentOnHitStatus(battle: BattleState, attacker: BattleUnit, target: BattleUnit): void {
  if (!target.alive || attacker.team === target.team) return
  for (const eqId of [attacker.weaponId, attacker.armorId, attacker.relicId]) {
    const st = eqId ? EQUIPMENT_BY_ID[eqId]?.onHitStatus : undefined
    if (st && !isBeneficialStatus(st)) {
      applyStatus(battle, target, st, 1)
    }
  }
}

export function applyStatus(
  battle: BattleState,
  target: BattleUnit,
  status: StatusKind,
  stacks = 2
): void {
  if (!target.alive) return
  if (status === 'burn') {
    target.burnTurns = Math.max(target.burnTurns, 2)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'BURN', '#ff9b42')
  } else if (status === 'slow') {
    const slowDuration = 2 + weatherSlowDurationBonus(battle.weather)
    target.slowTurns = Math.max(target.slowTurns, slowDuration)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'SLOW', '#7fdfff')
  } else if (status === 'stun') {
    if ((target.stunImmuneTurns ?? 0) > 0) {
      addFloat(battle, target.x, target.y + 0.55, target.z, 'UNSTOPPABLE', '#c8d6f0')
      return
    }
    target.stunTurns = Math.max(target.stunTurns, 1)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'STUN!', '#ffdf59')
  } else if (status === 'empower') {
    target.empowerTurns = Math.max(target.empowerTurns, 2)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'EMPOWER', '#ffd86b')
  } else if (status === 'taunt') {
    target.tauntTurns = Math.max(target.tauntTurns, 2)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'TAUNT!', '#ff6652')
  } else if (status === 'haste') {
    target.hasteTurns = Math.max(target.hasteTurns, 2)
    addFloat(battle, target.x, target.y + 0.55, target.z, 'HASTE!', '#5cf2d6')
  } else if (status === 'poison') {
    const add = Math.max(1, Math.round(stacks))
    const poisonCap = target.isBoss ? 3 : MAX_POISON_STACKS
    target.poisonStacks = Math.min(poisonCap, target.poisonStacks + add)
    addFloat(battle, target.x, target.y + 0.55, target.z, `POISON x${target.poisonStacks}`, '#8dff4f')
  }
  appendCombatLog(
    battle,
    'status',
    formatStatusLog({
      targetName: target.name,
      status,
      phase: 'apply',
      stacks: status === 'poison' ? target.poisonStacks : undefined
    })
  )
}

export function checkTileObjectiveInteractions(state: GameState, unit: BattleUnit): void {
  const battle = state.battle
  if (!battle || !unit.alive || battle.phase === 'deploy' || battle.phase === 'victory' || battle.phase === 'defeat') return
  const obj = battle.objective

  if (unit.team === 'ally' && obj.kind === 'seize') {
    const chest = obj.chestTiles.find(c => c.col === unit.col && c.row === unit.row)
    if (chest && !isChestClaimed(obj, chest.col, chest.row)) {
      obj.claimedChests.push({ col: chest.col, row: chest.row })
      battle.moveUndo = null
      const bonusGold = 25
      battle.pendingChestGold = (battle.pendingChestGold ?? 0) + bonusGold
      addFloat(battle, unit.x, unit.y + 0.5, unit.z, `CHEST +${bonusGold}g!`, '#ffe16b')
      state.sounds.push({ kind: 'coin', pitch: 1.15 })
      state.vfx.push({ kind: 'burst', style: 'gold', at: [unit.x, unit.y + 0.6, unit.z], radius: 1.1 })
      checkBattleOutcome(state)
      if (isBattleEnded(battle)) return
    }
    if (obj.goalTile && obj.goalTile.col === unit.col && obj.goalTile.row === unit.row) {
      if (obj.claimedChests.length >= obj.requiredChests) {
        obj.seized = true
        battle.moveUndo = null
        addFloat(battle, unit.x, unit.y + 0.65, unit.z, 'SEIZED!', '#ffe16b')
        state.vfx.push({ kind: 'burst', style: 'gold', at: [unit.x, unit.y + 0.7, unit.z], radius: 1.5 })
        checkBattleOutcome(state)
      } else {
        const rem = obj.requiredChests - obj.claimedChests.length
        addFloat(battle, unit.x, unit.y + 0.55, unit.z, `NEED ${rem} CHEST${rem > 1 ? 'S' : ''}`, '#ffcb57')
      }
    }
  } else if (unit.team === 'enemy' && obj.kind === 'defend' && obj.protectTile) {
    if (obj.protectTile.col === unit.col && obj.protectTile.row === unit.row) {
      obj.protectBreached = true
      addFloat(battle, unit.x, unit.y + 0.65, unit.z, 'BREACHED!', '#ff5266')
      state.vfx.push({ kind: 'burst', style: 'shadow', at: [unit.x, unit.y + 0.7, unit.z], radius: 1.4 })
      checkBattleOutcome(state)
    }
  }
}

function advanceGauntletWave(state: GameState): boolean {
  const battle = state.battle
  if (!battle || !canAdvanceGauntletRound(battle)) return false
  const nextRound = (battle.gauntletRound ?? 1) + 1
  const wave = getGauntletWaveSpec(battle.stageId, nextRound)
  if (!wave) return false

  battle.gauntletRound = nextRound

  // Inter-round vanguard recovery (+25% max HP to living allies & +1 AP)
  const hpBefore = new Map<string, number>()
  for (const u of battle.units) {
    if (u.alive && u.team === 'ally') hpBefore.set(u.uid, u.hp)
  }
  const recovery = applyGauntletInterRoundRecovery(battle)
  for (const u of battle.units) {
    if (!u.alive || u.team !== 'ally') continue
    const gained = u.hp - (hpBefore.get(u.uid) ?? u.hp)
    if (gained > 0) {
      addFloat(battle, u.x, u.y + 0.45, u.z, `+${gained} HP`, '#5ef29b')
      state.vfx.push({ kind: 'heal', at: [u.x, u.y + 0.5, u.z] })
    }
  }

  // Deploy the incoming gladiator wave onto open arena tiles
  const newFoes = createGauntletWaveUnits(battle, nextRound)
  for (const foe of newFoes) {
    battle.units.push(foe)
    discoverEnemyInCodex(state.campaign, foe.enemyId)
    state.vfx.push({ kind: 'burst', style: 'fire', at: [foe.x, foe.y + 0.5, foe.z], radius: 1.0, uid: foe.uid })
  }

  battle.bannerText = wave.bannerText
  battle.bannerTimer = 2.6
  battle.shake = Math.max(battle.shake, 0.28)
  state.sounds.push({ kind: 'turn', team: 'enemy' })
  if (recovery.totalHealed > 0) state.sounds.push({ kind: 'heal', pitch: 1.08 })
  appendCombatLog(
    battle,
    'system',
    `Round ${nextRound}/${battle.gauntletMaxRounds ?? CINDER_ARENA_MAX_ROUNDS} — ${wave.title} enters the pit! Heroes recover +25% HP${recovery.apGained > 0 ? ` & +${recovery.apGained} AP` : ''}.`,
    { accentHex: '#ffba52' }
  )
  battle.turnOrder = computeTurnOrderPreview(battle, 8)
  refreshHighlights(battle, state.campaign)
  return true
}

function checkFrontierBossPhases(state: GameState): void {
  const battle = state.battle
  if (!battle) return
  for (const u of battle.units) {
    if (u.alive && u.team === 'enemy' && shouldTriggerUnbrokenCrownPhase2(u)) {
      triggerFrontierBossPhaseIfReady(state, u)
    }
  }
}

export function checkBattleOutcome(state: GameState): void {
  const battle = state.battle
  if (!battle || battle.phase === 'deploy' || battle.phase === 'victory' || battle.phase === 'defeat') return
  checkFrontierBossPhases(state)
  if (canAdvanceGauntletRound(battle) && advanceGauntletWave(state)) return
  const outcome = evaluateBattleObjective(battle)

  if (outcome.status === 'victory') {
    battle.phase = 'victory'
    battle.autoBattle = false
    battle.objective.outcomeReason = outcome.reason ?? undefined
    battle.moveTiles = []
    battle.targetTiles = []
    battle.moveAttackTiles = []
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.pendingAction = null
    battle.facingPicker = null
    battle.armedSkillIndex = null
    battle.armedTacticUid = null
    for (const u of battle.units) {
      if (u.alive && u.team === 'ally') {
        u.animState = 'celebrate'
        u.animTimer = 2.0
      }
    }
    awardBattleVictory(state)
    if (outcome.reason) {
      battle.bannerText = `VICTORY — ${outcome.reason}`
    }
    appendCombatLog(
      battle,
      'system',
      outcome.reason ? `Victory! ${outcome.reason}` : 'Victory! All enemies defeated.',
      { accentHex: '#5ef29b' }
    )
    state.sounds.push({ kind: 'victory' })
  } else if (outcome.status === 'defeat') {
    battle.phase = 'defeat'
    battle.autoBattle = false
    battle.objective.outcomeReason = outcome.reason ?? undefined
    battle.moveTiles = []
    battle.targetTiles = []
    battle.moveAttackTiles = []
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.pendingAction = null
    battle.facingPicker = null
    battle.armedSkillIndex = null
    battle.armedTacticUid = null
    battle.bannerText = outcome.reason ?? 'Vanguard Defeated'
    battle.bannerTimer = 3.0
    if (battle.endlessWave > 0) {
      abandonEndlessRun(state)
    }
    appendCombatLog(
      battle,
      'system',
      outcome.reason ? `Defeat — ${outcome.reason}` : 'Defeat — Vanguard defeated.',
      { accentHex: '#ff5266' }
    )
    state.sounds.push({ kind: 'defeat' })
  }
}

function replayWeightsForDifficulty(diff: DifficultyLevel): Record<Rarity, number> {
  return baseReplayWeightsForDifficulty(diff)
}

function awardBattleVictory(state: GameState): void {
  const battle = state.battle
  if (!battle) return
  const { campaign } = state
  const chapter = CHAPTERS[battle.chapterIndex]
  const activeWorldEventId = battle.activeWorldEventId
  const isWorldEvent = activeWorldEventId !== undefined
  const activeWorldEvent = activeWorldEventId !== undefined
    ? getWorldMapEventById(campaign, activeWorldEventId)
    : undefined
  const worldEventPlan = activeWorldEventId !== undefined
    ? activeWorldEvent
      ? resolveWorldEventVictoryReward(campaign, activeWorldEvent)
      : {
          eventId: activeWorldEventId,
          kind: battle.activeWorldEventKind ?? 'goblin_ambush',
          title: battle.activeWorldEventTitle ?? 'Road Event',
          gold: 125 + battle.difficulty * 35,
          bonusDust: 30 + battle.difficulty * 12,
          bonusShards: battle.activeWorldEventKind === 'timed_gauntlet' ? 55 + battle.difficulty * 18 : 0,
          equipSpec: battle.activeWorldEventKind === 'timed_gauntlet'
            ? selectProtectedEquipment(
                EQUIPMENT_LIST.filter(e => e.rarity === (battle.difficulty >= 4 ? 'epic' : 'rare')),
                campaign,
                0.25
              )
            : null
        }
    : null
  const isAbyss = !isWorldEvent && battle.endlessWave === 0 && battle.abyssFloor !== undefined && isCrownlessDeepStage(chapter.id)
  const abyssPlan = isAbyss && battle.abyssFloor !== undefined
    ? resolveCrownlessDeepVictoryRewards(campaign, battle.abyssFloor)
    : null
  const firstClear = !isWorldEvent && battle.endlessWave === 0 && (
    abyssPlan ? abyssPlan.firstFloorClear : !isStageCleared(campaign, chapter.id)
  )
  const bossRematch = !isWorldEvent && battle.endlessWave === 0 && !abyssPlan && !firstClear && isStageBossEncounter(chapter)
  const challengeRewards = !isWorldEvent && battle.endlessWave === 0 && !firstClear && !abyssPlan
    ? computeChallengeRewards(chapter.replayGold, chapter.difficulty, battle.difficultyTier, battle.mutators)
    : null
  const starfallBonus = !isWorldEvent && battle.endlessWave === 0
    ? getStarfallFirstClearBonus(chapter.id, firstClear)
    : { bonusDust: 0, bonusShards: 0 }
  const baseReplayGold = challengeRewards?.replayGold ?? chapter.replayGold
  const chestGold = battle.pendingChestGold ?? 0
  const gold = (worldEventPlan
    ? worldEventPlan.gold
    : battle.endlessWave > 0
      ? 95 + Math.min(20, battle.endlessWave) * 20
      : abyssPlan
        ? abyssPlan.gold
        : firstClear
          ? chapter.rewardGold
          : bossRematch
            ? Math.round(baseReplayGold * BOSS_REMATCH_REWARD_SCALE)
            : baseReplayGold) + chestGold
  const bonusDust = worldEventPlan
    ? worldEventPlan.bonusDust
    : (abyssPlan?.bonusDust ?? 0) + (challengeRewards?.bonusDust ?? 0) + starfallBonus.bonusDust
  const bonusShards = worldEventPlan
    ? worldEventPlan.bonusShards
    : (abyssPlan?.bonusShards ?? 0) + (challengeRewards?.bonusShards ?? 0) + starfallBonus.bonusShards

  campaign.gold += gold
  if (bonusDust > 0) campaign.dust += bonusDust
  if (bonusShards > 0) campaign.shards += bonusShards
  campaign.battlesWon += 1

  const masteryEarned = !isWorldEvent && battle.endlessWave === 0
    ? evaluateAndRecordBattleMastery(campaign, battle, chapter)
    : undefined

  let unlockedSlot4 = false
  let campaignWon = false
  let abyssCompleted = false
  if (isWorldEvent && battle.activeWorldEventId) {
    removeWorldMapEvent(campaign, battle.activeWorldEventId)
  } else if (battle.endlessWave > 0) {
    if (battle.endlessWave > campaign.endlessBest) campaign.endlessBest = battle.endlessWave
    prepareEndlessVictoryDraft(state, battle.endlessWave, battle.biome)
  } else if (abyssPlan) {
    if (abyssPlan.floor > campaign.crownlessDeepFloor) {
      campaign.crownlessDeepFloor = abyssPlan.floor
    }
    campaign.crownlessDeepSelectedFloor = Math.min(CROWNLESS_DEEP_MAX_FLOOR, abyssPlan.floor + 1)
    if (abyssPlan.isFloor10FirstClear) {
      campaign.crownlessDeepRewardClaimed = true
      abyssCompleted = true
    }
    if (!isStageCleared(campaign, chapter.id)) {
      campaign.clearedStageIds.push(chapter.id)
      campaign.chaptersCleared = campaign.clearedStageIds.length
    }
    recordClearedStageTier(campaign, chapter.id, battle.difficultyTier)
  } else if (firstClear) {
    const prevSlots = maxSquadSize(campaign)
    campaign.clearedStageIds.push(chapter.id)
    campaign.chaptersCleared = campaign.clearedStageIds.length
    recordClearedStageTier(campaign, chapter.id, 'normal')
    if (maxSquadSize(campaign) > prevSlots) unlockedSlot4 = true
    if (chapter.unlocksEndless) campaignWon = true
  } else {
    recordClearedStageTier(campaign, chapter.id, battle.difficultyTier)
  }

  let equipCard: OwnedEquipCard | null = null
  let heroCard: OwnedHeroCard | null = null
  let tacticCard: OwnedTacticCard | null = null
  let specialRewardsClaimed = false

  if (worldEventPlan) {
    specialRewardsClaimed = true
    if (worldEventPlan.equipSpec) {
      equipCard = {
        uid: allocUid(campaign, 'eq'),
        equipId: worldEventPlan.equipSpec.id,
        slot: worldEventPlan.equipSpec.slot
      }
      campaign.equipment.push(equipCard)
    }
  } else if (battle.endlessWave > 0) {
    // Weighted rarity drop scaling gently with endless wave (never uniform Legendary farm)
    const wBonus = Math.min(battle.endlessWave * 0.4, 4)
    const endlessWeights: Record<Rarity, number> = {
      common: 44,
      uncommon: 34,
      rare: 18 + wBonus,
      epic: 3.5 + wBonus * 0.6,
      legendary: 0.5 + wBonus * 0.15
    }
    const eqRarity = rollRarity(campaign, endlessWeights, 'common')
    const eqSpec = pickNearestByRarity(EQUIPMENT_LIST, eqRarity, campaign)
    equipCard = { uid: allocUid(campaign, 'eq'), equipId: eqSpec.id, slot: eqSpec.slot }
    campaign.equipment.push(equipCard)

    const heroRarity = rollRarity(campaign, endlessWeights, 'common')
    const hSpec = pickNearestByRarity(HERO_LIST, heroRarity, campaign)
    heroCard = {
      uid: allocUid(campaign, 'hero'),
      heroId: hSpec.id,
      stars: 1,
      level: 1,
      xp: 0,
      weaponUid: null,
      armorUid: null,
      relicUid: null
    }
    campaign.heroes.push(heroCard)
  } else if (abyssPlan) {
    if (abyssPlan.isFloor10FirstClear) {
      // Pinnacle Floor 10 one-time legendary completion spoils!
      specialRewardsClaimed = true
      if (abyssPlan.legendEquipId) {
        const eqSpec = EQUIPMENT_BY_ID[abyssPlan.legendEquipId] ?? EQUIPMENT_LIST[0]
        equipCard = { uid: allocUid(campaign, 'eq'), equipId: eqSpec.id, slot: eqSpec.slot }
        campaign.equipment.push(equipCard)
      }
      if (abyssPlan.legendHeroId) {
        heroCard = {
          uid: allocUid(campaign, 'hero'),
          heroId: abyssPlan.legendHeroId,
          stars: 1,
          level: 1,
          xp: 0,
          weaponUid: null,
          armorUid: null,
          relicUid: null
        }
        campaign.heroes.push(heroCard)
      }
    } else {
      // Escalating Abyss floor drop (rare+ guarantee on Floors 5+)
      const abyssWeights = replayWeightsForDifficulty(battle.difficulty)
      const minDropRarity: Rarity = abyssPlan.floor >= 5 ? 'rare' : 'uncommon'
      const rarity = rollRarity(campaign, abyssWeights, minDropRarity)
      const kindRoll = randFloat(campaign)
      if (kindRoll < 0.50) {
        const eqSpec = pickNearestByRarity(EQUIPMENT_LIST, rarity, campaign)
        equipCard = { uid: allocUid(campaign, 'eq'), equipId: eqSpec.id, slot: eqSpec.slot }
        campaign.equipment.push(equipCard)
      } else if (kindRoll < 0.85) {
        const hSpec = pickNearestByRarity(HERO_LIST, rarity, campaign)
        heroCard = {
          uid: allocUid(campaign, 'hero'),
          heroId: hSpec.id,
          stars: 1,
          level: 1,
          xp: 0,
          weaponUid: null,
          armorUid: null,
          relicUid: null
        }
        campaign.heroes.push(heroCard)
      } else {
        const tSpec = pickNearestByRarity(TACTIC_LIST, rarity, campaign)
        tacticCard = { uid: allocUid(campaign, 'tac'), tacticId: tSpec.id }
        campaign.tactics.push(tacticCard)
      }
    }
  } else if (firstClear) {
    // First-clear ONE-TIME special rewards!
    specialRewardsClaimed = Boolean(chapter.rewardEquipId || chapter.rewardHeroId || unlockedSlot4 || campaignWon)
    if (chapter.rewardEquipId) {
      const eqSpec = EQUIPMENT_BY_ID[chapter.rewardEquipId] ?? EQUIPMENT_LIST[0]
      equipCard = { uid: allocUid(campaign, 'eq'), equipId: eqSpec.id, slot: eqSpec.slot }
      campaign.equipment.push(equipCard)
    }
    if (chapter.rewardHeroId) {
      heroCard = {
        uid: allocUid(campaign, 'hero'),
        heroId: chapter.rewardHeroId,
        stars: 1,
        level: 1,
        xp: 0,
        weaponUid: null,
        armorUid: null,
        relicUid: null
      }
      campaign.heroes.push(heroCard)
    }
  } else {
    // Replaying an already-cleared stage: awards replay gold + repeatable drop scaled by difficulty tier & mutators
    // Boss-less rematch skirmishes skip boss-exclusive drop guarantees.
    const repWeights = bossRematch
      ? { ...replayWeightsForDifficulty(chapter.difficulty), legendary: 0 }
      : (challengeRewards?.dropWeights ?? replayWeightsForDifficulty(chapter.difficulty))
    const minDropRarity: Rarity = bossRematch
      ? 'common'
      : (challengeRewards?.minDropRarity ?? 'common')
    const rarity = rollRarity(campaign, repWeights, minDropRarity)
    const kindRoll = randFloat(campaign)
    if (kindRoll < 0.45) {
      const eqSpec = pickNearestByRarity(EQUIPMENT_LIST, rarity, campaign)
      equipCard = { uid: allocUid(campaign, 'eq'), equipId: eqSpec.id, slot: eqSpec.slot }
      campaign.equipment.push(equipCard)
    } else if (kindRoll < 0.80) {
      const hSpec = pickNearestByRarity(HERO_LIST, rarity, campaign)
      heroCard = {
        uid: allocUid(campaign, 'hero'),
        heroId: hSpec.id,
        stars: 1,
        level: 1,
        xp: 0,
        weaponUid: null,
        armorUid: null,
        relicUid: null
      }
      campaign.heroes.push(heroCard)
    } else {
      const tSpec = pickNearestByRarity(TACTIC_LIST, rarity, campaign)
      tacticCard = { uid: allocUid(campaign, 'tac'), tacticId: tSpec.id }
      campaign.tactics.push(tacticCard)
    }
  }

  const heroXpGains: BattleHeroXpGain[] = []
  for (const u of battle.units) {
    if (u.team !== 'ally' || !u.heroId) continue
    const survived = u.alive
    const bonusXp = victoryXpBonus(battle.difficulty, battle.endlessWave, survived)
    awardHeroBattleXp(state, u, bonusXp)
    const owned = getHeroByUid(campaign, u.uid)
    const oldLevel = battle.heroStartLevelByUid[u.uid] ?? normalizeHeroLevel(owned?.level ?? u.level)
    const progress = heroLevelProgress(owned?.level ?? u.level, owned?.xp)
    heroXpGains.push({
      uid: u.uid,
      heroId: u.heroId,
      name: u.name,
      xpGained: battle.xpEarnedByHero[u.uid] ?? 0,
      oldLevel,
      newLevel: progress.level,
      levelsGained: Math.max(0, progress.level - oldLevel),
      currentXp: progress.xp,
      xpForNext: progress.xpForNext,
      isMaxLevel: progress.isMaxLevel,
      survived
    })
  }

  const deployedHeroIds: HeroClassId[] = []
  for (const u of battle.units) {
    if (u.team === 'ally' && u.heroId) deployedHeroIds.push(u.heroId)
  }
  const bondRankUps = recordSquadBattleBonds(campaign, deployedHeroIds, battle.bondSparkPairs)

  tickWorldMapEvents(campaign)

  const reward: BattleReward = {
    gold,
    bonusDust,
    bonusShards,
    difficultyTier: battle.difficultyTier,
    mutators: battle.mutators.slice(),
    equipCard,
    heroCard,
    tacticCard,
    stageId: chapter.id,
    chapterCleared: battle.chapterIndex,
    firstClear,
    specialRewardsClaimed,
    unlockedSlot4,
    campaignWon,
    ...(battle.abyssFloor !== undefined ? { abyssFloor: battle.abyssFloor } : {}),
    ...(abyssCompleted ? { abyssCompleted: true } : {}),
    ...(battle.gauntletMaxRounds ? { gauntletRoundsCleared: battle.gauntletMaxRounds } : {}),
    ...(worldEventPlan
      ? {
          worldEventId: worldEventPlan.eventId,
          worldEventKind: worldEventPlan.kind,
          worldEventTitle: worldEventPlan.title
        }
      : {}),
    heroXpGains,
    ...(masteryEarned !== undefined ? { masteryEarned } : {}),
    ...(bondRankUps.length > 0 ? { bondRankUps } : {})
  }
  battle.reward = reward
  battle.bannerText = worldEventPlan
    ? `${worldEventPlan.title.toUpperCase()} CLEARED!`
    : abyssPlan
      ? (abyssCompleted ? 'CROWNLESS DEEP CONQUERED!' : `${formatAbyssFloorLabel(abyssPlan.floor).toUpperCase()} CLEARED!`)
      : 'VICTORY!'
  battle.bannerTimer = 3.0
}

export function damageBarricade(
  state: GameState,
  attacker: BattleUnit | null,
  col: number,
  row: number,
  rawDamage: number,
  opts?: { readonly powerMul?: number; readonly isCrit?: boolean }
): number {
  const battle = state.battle
  if (!battle || !isCellInBounds(col, row, battle.cols, battle.rows)) return 0
  const cell = battle.cells[row][col]
  if (!isDestructibleCover(cell)) return 0

  const [tx, ty, tz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
  const outcome = applyCoverCellDamage(cell, rawDamage, {
    empowered: Boolean(attacker && attacker.empowerTurns > 0),
    powerMul: opts?.powerMul,
    isCrit: opts?.isCrit
  })
  if (!outcome) return 0

  const isPillar = outcome.kind === 'cracked_pillar'
  addFloat(
    battle,
    tx,
    ty + 0.15,
    tz,
    outcome.isHeavyHit ? `-${outcome.damage}!` : `-${outcome.damage}`,
    isPillar ? '#dfe6f5' : '#f5c678'
  )
  state.vfx.push({ kind: 'burst', style: 'slash', at: [tx, ty + 0.55, tz], radius: outcome.isHeavyHit ? 1.1 : 0.85 })
  state.sounds.push({ kind: 'hit', pitch: isPillar ? 0.68 : 0.78 })
  battle.shake = Math.max(battle.shake, outcome.isHeavyHit ? 0.28 : 0.2)

  if (outcome.shattered) {
    addFloat(battle, tx, ty + 0.58, tz, 'SHATTERED!', '#ffd980')
    state.vfx.push({
      kind: 'cover_shatter',
      coverKind: isPillar ? 'pillar' : 'barricade',
      at: [tx, ty + 0.5, tz],
      heavy: outcome.isHeavyHit
    })
    state.vfx.push({ kind: 'burst', style: 'gold', at: [tx, ty + 0.5, tz], radius: 1.35 })
    state.sounds.push({ kind: 'ko', pitch: isPillar ? 0.96 : 1.15 })
    battle.shake = Math.max(battle.shake, 0.36)
    appendCombatLog(
      battle,
      'hazard',
      formatHazardLog({
        kind: isPillar ? 'pillar_smash' : 'barricade_smash',
        actorName: attacker?.name ?? null,
        damage: outcome.damage
      })
    )
  } else {
    appendCombatLog(
      battle,
      'hazard',
      formatHazardLog({
        kind: isPillar ? 'pillar_hit' : 'barricade_hit',
        actorName: attacker?.name ?? null,
        damage: outcome.damage
      })
    )
  }
  return outcome.damage
}

export function triggerBossPhasesAfterCombo(
  state: GameState,
  comboRes: ElementalComboResult | null | undefined,
  primaryTarget?: BattleUnit | null
): void {
  const battle = state.battle
  if (!battle || !comboRes) return
  const checked = new Set<string>()
  if (primaryTarget && primaryTarget.alive) {
    checked.add(primaryTarget.uid)
    triggerFrontierBossPhaseIfReady(state, primaryTarget)
  }
  if (comboRes.id === 'wildfire') {
    for (const coord of comboRes.affectedTiles) {
      const standing = unitAt(battle, coord.col, coord.row)
      if (standing && standing.alive && !checked.has(standing.uid)) {
        checked.add(standing.uid)
        triggerFrontierBossPhaseIfReady(state, standing)
      }
    }
  }
}

export function triggerBossPhasesAfterDisplacement(
  state: GameState,
  dispRes: DisplacementResult,
  target: BattleUnit
): void {
  const battle = state.battle
  if (!battle) return
  if (target.alive) {
    triggerFrontierBossPhaseIfReady(state, target)
  }
  if (dispRes.preview.collidedUnitUid) {
    const collided = getUnitByUid(battle, dispRes.preview.collidedUnitUid)
    if (collided && collided.alive) {
      triggerFrontierBossPhaseIfReady(state, collided)
    }
  }
}

/** Trigger multi-phase boss awakening at <= 50% HP (Unbroken Crown bespoke + all other bosses Phase II). */
export function triggerFrontierBossPhaseIfReady(state: GameState, boss: BattleUnit): void {
  const battle = state.battle
  if (!battle || !boss.alive || !boss.isBoss) return

  if (shouldTriggerUnbrokenCrownPhase2(boss)) {
    const result = applyFrontierBossPhaseTransition(boss)
    if (!result.triggered) return

    const cfg = getUnbrokenCrownPhase2Config()
    battle.bannerText = result.bannerText
    battle.bannerTimer = 2.0
    battle.shake = Math.max(battle.shake, 0.55)
    state.sounds.push({ kind: 'magic', pitch: 0.68 })
    addFloat(battle, boss.x, boss.y + 0.72, boss.z, 'PHASE 2: SOLAR ECLIPSE!', '#ffe078')
    addFloat(battle, boss.x, boss.y + 0.35, boss.z, `+${result.shieldGain} SHIELD`, '#7ed9ff')
    state.vfx.push({
      kind: 'special',
      uid: boss.uid,
      move: 'eclipse_nova',
      at: [boss.x, boss.y, boss.z],
      cells: [[boss.x, boss.y, boss.z]]
    })
    state.vfx.push({
      kind: 'camera_cue',
      cue: 'boss_special',
      at: [boss.x, boss.y, boss.z]
    })
    appendCombatLog(
      battle,
      'system',
      `${boss.name} enters Phase 2 (${result.bannerText}) — +${result.shieldGain} Shield, cleansed, Empowered!`,
      { accentHex: '#ffd166' }
    )

    const summonTiles = findFrontierSummonTiles(battle, boss, cfg.summonCount)
    for (const tile of summonTiles) {
      const guard = createSummonedEnemyUnit(battle, boss, cfg.summonArchetype, tile.col, tile.row)
      battle.units.push(guard)
      discoverEnemyInCodex(state.campaign, guard.enemyId)
      state.vfx.push({ kind: 'burst', style: 'gold', at: [guard.x, guard.y + 0.55, guard.z], radius: 0.85, uid: boss.uid })
      addFloat(battle, guard.x, guard.y + 0.4, guard.z, 'SOLAR VANGUARD!', '#ffd166')
    }
    triggerBattleBanter(battle, 'boss_phase', { force: true, seed: state.campaign.seed })
    battle.turnOrder = computeTurnOrderPreview(battle, 8)
    return
  }

  if (!shouldTriggerBossPhaseShift(boss)) return
  const shift = applyBossPhaseShift(boss)
  if (!shift.triggered) return

  battle.bannerText = shift.bannerText
  battle.bannerTimer = 2.2
  battle.shake = Math.max(battle.shake, 0.50)
  state.sounds.push({ kind: 'magic', pitch: 0.68 })
  addFloat(battle, boss.x, boss.y + 0.74, boss.z, 'PHASE II!', '#ff9cf0')
  addFloat(battle, boss.x, boss.y + 0.36, boss.z, `+${shift.shieldGain} SHD · +${shift.atkBonus} ATK`, '#7ed9ff')
  state.vfx.push({
    kind: 'burst',
    style: shift.element,
    at: [boss.x, boss.y + 0.65, boss.z],
    radius: 1.55,
    uid: boss.uid
  })
  state.vfx.push({
    kind: 'camera_cue',
    cue: 'boss_special',
    at: [boss.x, boss.y, boss.z]
  })
  appendCombatLog(
    battle,
    'system',
    `${shift.bannerText} (+${shift.shieldGain} Shield, +${shift.atkBonus} ATK, Empowered & Hasted)`,
    { accentHex: '#ff70a6' }
  )
  triggerBattleBanter(battle, 'boss_phase', { force: true, seed: state.campaign.seed })
  battle.turnOrder = computeTurnOrderPreview(battle, 8)
}

export function telegraphBurstAccent(element: BossTelegraphElement): string {
  if (element === 'fire') return '#ff7b3b'
  if (element === 'frost') return '#7fe8ff'
  if (element === 'holy') return '#ffe078'
  if (element === 'arcane') return '#b88cff'
  return '#ff66c4'
}

export function telegraphVfxMove(zone: BossTelegraphZone): 'eclipse_nova' | 'frostwyrm_breath' | 'titan_slam' {
  if (zone.element === 'frost' || zone.moveId === 'tempest_surge') return 'frostwyrm_breath'
  if (
    zone.moveId === 'magma_slam' ||
    zone.moveId === 'magma_eruption' ||
    zone.moveId === 'warlord_slam' ||
    zone.moveId === 'sandstorm_vortex' ||
    zone.moveId === 'cataclysm_slam'
  ) {
    return 'titan_slam'
  }
  return 'eclipse_nova'
}

/** Cancel a stunned boss's pending telegraphs cleanly so players are rewarded for crowd control. */
export function interruptBossTelegraphsOnStun(state: GameState, boss: BattleUnit): void {
  const battle = state.battle
  if (!battle || !boss.isBoss) return
  const cancelled = clearBossTelegraphsForCaster(battle, boss.uid)
  if (cancelled.length === 0) return
  const labels = cancelled.map(z => z.label).join(', ')
  addFloat(battle, boss.x, boss.y + 0.56, boss.z, 'CAST INTERRUPTED!', '#7cf0ff')
  appendCombatLog(
    battle,
    'status',
    `${boss.name}'s telegraphed ${labels} was interrupted by Stun!`,
    { accentHex: '#7cf0ff' }
  )
}
