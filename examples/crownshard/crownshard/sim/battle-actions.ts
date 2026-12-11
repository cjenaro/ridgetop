import type { Vec3 } from 'ridgetop'
import { TACTIC_BY_ID } from '../data.ts'
import { appendCombatLog, formatHazardLog, formatHealLog, formatReactionLog, formatStatusLog } from '../combat-log.ts'
import { findDualCounterPartner, recordBattleBondSpark, resolveBondedTacticPreview, triggerBattleBanter } from '../hero-bonds.ts'
import { computePincerAssistDamage, findPincerAssisters, isPincerMeleeSkill } from '../pincer.ts'
import { canCounterAttack, computeCounterDamage, isMeleeSkillEligibleForCounter } from '../counter-attack.ts'
import { applyDisplacement, orderDisplacementTargets } from '../forced-movement.ts'
import { isDestructibleCover } from '../destructible-cover.ts'
import { CURSED_ALTAR_HP_COST, LAVA_GEYSER_DAMAGE, OPPORTUNITY_ATTACK_DAMAGE_MUL, gridToWorld, isUnitDowned } from '../types.ts'
import type { AttackArc, BattleState, BattleUnit, GameState, GridCell } from '../types.ts'
import { findStepOpportunityAttackers } from '../zoc.ts'
import { computePaladinCounterBonus, shouldChillMeleeAttacker } from '../passives.ts'
import { classifyElement, classifyHazardElement, triggerElementalCombo } from '../elemental-combos.ts'
import { XP_ACTION_BOSS_KO, XP_ACTION_DAMAGE, XP_ACTION_KO, XP_ACTION_REVIVE, XP_ACTION_SUPPORT } from '../leveling.ts'
import { computeEnemyArchetypeDamageMul, getEnemyAttackElement, getEnemyBasicAttackStatus, getEnemyProjectileStyle } from '../enemy-archetypes.ts'
import { closestFootprintCell, distanceBetweenUnits } from '../expansion-act2.ts'
import { mutatorMeleeDrainBonus } from '../mutators.ts'
import { collectDueBossTelegraphs, telegraphElementToComboElement } from '../boss-telegraphs.ts'
import { getUnitByUid, isCellInBounds, faceToward, addFloat, inferBasicAttackElement, getHeroSkill, cellCentres, downedHeroAt, computeReviveHp, computeScaledSkillHeal, computeUnitMaxShield, unitAt, unitOrDownedAt, manhattan, isBattleEnded } from './core.ts'
import { getTacticByUid } from './campaign.ts'
import { computeAttackArc, getPatternCells } from './battle-grid.ts'
import { damageBarricade, handleUnitDefeat, triggerOnKoEffects, triggerFrontierBossPhaseIfReady, awardHeroBattleXp, applyStatus, triggerBossPhasesAfterCombo, checkBattleOutcome, applyDamageDetailed, applyEquipmentOnHitStatus, reviveHero, isBeneficialStatus, applyHealAndShield, triggerBossPhasesAfterDisplacement, checkTileObjectiveInteractions, applyDamage, telegraphBurstAccent, telegraphVfxMove } from './battle-effects.ts'

/** The ally whose turn it is plays the 'command' gesture when a tactic card resolves. */
function tacticCasterUid(battle: BattleState): string | null {
  const active = getUnitByUid(battle, battle.activeUnitUid)
  return active && active.alive && active.team === 'ally' ? active.uid : null
}

export function executeBasicAttackOnBarricade(state: GameState, attacker: BattleUnit, col: number, row: number): void {
  const battle = state.battle
  if (!battle || !isCellInBounds(col, row, battle.cols, battle.rows)) return
  const cell = battle.cells[row][col]
  if (!isDestructibleCover(cell)) return

  battle.moveUndo = null
  const [tx, ty, tz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
  faceToward(attacker, tx, tz)
  attacker.animState = 'attack'
  attacker.animTimer = 0.36
  attacker.acted = true

  const dx = tx - attacker.x
  const dz = tz - attacker.z
  const dist = Math.hypot(dx, dz) || 1
  if (attacker.range <= 1) {
    attacker.lungeX = (dx / dist) * 0.44
    attacker.lungeZ = (dz / dist) * 0.44
    state.sounds.push({ kind: 'slash' })
    state.vfx.push({ kind: 'burst', style: 'slash', at: [tx, ty + 0.65, tz], uid: attacker.uid })
  } else {
    const style = attacker.team === 'enemy'
      ? getEnemyProjectileStyle(attacker.enemyId)
      : attacker.heroId === 'archer' ? 'arrow'
      : attacker.heroId === 'cryomancer' ? 'frost'
      : attacker.heroId === 'cleric' ? 'holy'
      : 'arcane'
    state.sounds.push({ kind: style === 'arrow' ? 'arrow' : 'magic' })
    state.vfx.push({
      kind: 'projectile',
      style,
      from: [attacker.x, attacker.y + 0.95, attacker.z],
      to: [tx, ty + 0.65, tz],
      uid: attacker.uid
    })
  }

  damageBarricade(state, attacker, col, row, attacker.atk, { powerMul: 1, isCrit: attacker.crit >= 1 })
}

function executePincerFollowUp(state: GameState, attacker: BattleUnit, target: BattleUnit): number {
  const battle = state.battle
  if (!battle || !attacker.alive || !target.alive) return 0
  const assisters = findPincerAssisters(battle, attacker, attacker.col, attacker.row, target)
  if (assisters.length === 0) return 0

  let totalDealt = 0
  for (const assister of assisters) {
    if (!target.alive) break
    assister.pincerUsedThisCycle = true
    const rawDmg = computePincerAssistDamage(battle, assister, target, attacker)
    if (attacker.team === 'ally' && assister.team === 'ally') {
      recordBattleBondSpark(battle, attacker.heroId, assister.heroId, 1)
      triggerBattleBanter(battle, 'pincer', {
        speakerUnit: assister,
        partnerUnit: attacker,
        seed: state.campaign.seed
      })
    }
    faceToward(assister, target.x, target.z)
    assister.animState = 'attack'
    assister.animTimer = 0.34
    const dx = target.x - assister.x
    const dz = target.z - assister.z
    const dist = Math.hypot(dx, dz) || 1
    assister.lungeX = (dx / dist) * 0.42
    assister.lungeZ = (dz / dist) * 0.42

    let finalDmg = rawDmg
    let absorbed = 0
    if (target.shield > 0) {
      absorbed = Math.min(target.shield, finalDmg)
      target.shield -= absorbed
      finalDmg -= absorbed
    }
    target.hp = Math.max(0, target.hp - finalDmg)
    target.hitFlash = 0.28
    target.animState = 'hit'
    target.animTimer = 0.30
    battle.shake = Math.max(battle.shake, 0.26)
    totalDealt += finalDmg

    addFloat(battle, target.x, target.y + 0.64, target.z, 'PINCER!', '#5ce1ff')
    appendCombatLog(
      battle,
      'reaction',
      formatReactionLog({
        kind: 'pincer',
        actorName: assister.name,
        targetName: target.name,
        hpDamage: finalDmg,
        absorbed
      })
    )
    if (finalDmg > 0) {
      addFloat(battle, target.x, target.y + 0.26, target.z, `-${finalDmg}`, '#ffe16b')
      state.sounds.push({ kind: 'slash', pitch: 1.25 })
      state.sounds.push({ kind: 'hit', pitch: 1.15 })
    } else if (absorbed > 0) {
      addFloat(battle, target.x, target.y + 0.26, target.z, `BLOCK ${absorbed}`, '#7ed9ff')
      state.sounds.push({ kind: 'shield' })
    }

    state.vfx.push({
      kind: 'pincer',
      attackerUid: attacker.uid,
      assisterUid: assister.uid,
      targetUid: target.uid,
      attackerPos: [attacker.x, attacker.y, attacker.z],
      assisterPos: [assister.x, assister.y, assister.z],
      targetPos: [target.x, target.y, target.z],
      damage: rawDmg
    })

    if (target.hp <= 0) {
      handleUnitDefeat(state, target)
      if (!target.alive) {
        triggerOnKoEffects(state, assister, target, { isSkillKill: false, rawHitDamage: rawDmg })
      }
    } else {
      triggerFrontierBossPhaseIfReady(state, target)
    }
    if (assister.team === 'ally' && target.team === 'enemy' && (finalDmg > 0 || absorbed > 0)) {
      const koBonus = !target.alive ? (target.isBoss ? XP_ACTION_BOSS_KO : XP_ACTION_KO) : 0
      awardHeroBattleXp(state, assister, XP_ACTION_DAMAGE + koBonus)
    }
  }
  return totalDealt
}

function executeBondedTacticFollowUp(
  state: GameState,
  actor: BattleUnit,
  opts: {
    readonly actionKind: 'attack' | 'skill' | 'heal' | 'guard'
    readonly target: BattleUnit | null
    readonly shieldAmount?: number
    readonly didCrit?: boolean
    readonly allowDeadTarget?: boolean
  }
): void {
  const battle = state.battle
  if (!battle || actor.team !== 'ally' || !actor.alive || !actor.heroId) return
  const combo = resolveBondedTacticPreview(battle, actor, {
    actionKind: opts.actionKind,
    target: opts.target,
    shieldAmount: opts.shieldAmount,
    allowDeadTarget: opts.allowDeadTarget,
    campaignBonds: state.campaign.heroBonds
  })
  if (!combo) return
  const partner = getUnitByUid(battle, combo.partnerUid)
  if (!partner || !partner.alive || partner.bondFollowUpUsedThisCycle) return
  partner.bondFollowUpUsedThisCycle = true

  recordBattleBondSpark(battle, actor.heroId, partner.heroId, 1)

  // 1. Woven in Light (Support healing/shielding a bonded ally)
  if (combo.id === 'woven_in_light' && opts.target && opts.target.alive) {
    const tgt = opts.target
    if (combo.cleansesDebuff) {
      if (tgt.stunTurns > 0) tgt.stunTurns = 0
      else if (tgt.burnTurns > 0) tgt.burnTurns = 0
      else if (tgt.slowTurns > 0) tgt.slowTurns = 0
      else if (tgt.poisonStacks > 0) tgt.poisonStacks = 0
    }
    if (combo.bonusShield > 0) {
      tgt.shield = Math.min(computeUnitMaxShield(tgt), tgt.shield + combo.bonusShield)
      addFloat(battle, tgt.x, tgt.y + 0.52, tgt.z, `♥ ${combo.label.toUpperCase()} +${combo.bonusShield} SHD`, '#ffe378')
    }
    if (combo.ctGain > 0) {
      tgt.ct = Math.min(100, tgt.ct + combo.ctGain)
      addFloat(battle, tgt.x, tgt.y + 0.85, tgt.z, `+${combo.ctGain} CT`, '#7ef0ff')
    }
    if (combo.grantsEmpower) {
      tgt.empowerTurns = Math.max(tgt.empowerTurns, 2)
    }
    appendCombatLog(
      battle,
      'heal',
      `♥ ${combo.label} (R${combo.rank}): ${actor.name} empowers ${tgt.name} (+${combo.bonusShield} SHD${combo.ctGain > 0 ? `, +${combo.ctGain} CT` : ''})!`,
      { accentHex: '#ffe378' }
    )
    state.vfx.push({ kind: 'shield', at: [tgt.x, tgt.y + 0.55, tgt.z] })
    return
  }

  // 2. Guard / Shield setups (Anvil & Hammer Shield Share + Phalanx Overwatch Guard Prime)
  if (opts.actionKind === 'guard') {
    if (combo.id === 'anvil_hammer') {
      if (combo.bonusShield > 0) {
        partner.shield = Math.min(computeUnitMaxShield(partner), partner.shield + combo.bonusShield)
        addFloat(battle, partner.x, partner.y + 0.55, partner.z, `♥ ${combo.label.toUpperCase()} +${combo.bonusShield} SHD`, '#7ed9ff')
        state.vfx.push({ kind: 'shield', at: [partner.x, partner.y + 0.55, partner.z] })
        state.sounds.push({ kind: 'shield' })
      }
      if (combo.ctGain > 0) {
        partner.ct = Math.min(100, partner.ct + combo.ctGain)
      }
      appendCombatLog(
        battle,
        'reaction',
        `♥ ${combo.label} (R${combo.rank}): ${actor.name} shares +${combo.bonusShield} Shield with ${partner.name}!`,
        { accentHex: '#7ed9ff' }
      )
      return
    }
    if (combo.id === 'phalanx_overwatch') {
      if (combo.grantsEmpower) {
        partner.empowerTurns = Math.max(partner.empowerTurns, 2)
      }
      if (combo.ctGain > 0) {
        partner.ct = Math.min(100, partner.ct + combo.ctGain)
      }
      addFloat(
        battle,
        partner.x,
        partner.y + 0.62,
        partner.z,
        combo.ctGain > 0 ? `♥ OVERWATCH! +${combo.ctGain} CT` : '♥ PHALANX SIGHT!',
        '#ff96c5'
      )
      appendCombatLog(
        battle,
        'reaction',
        `♥ ${combo.label} (R${combo.rank}): ${actor.name}'s guard primes ${partner.name} (Empower${combo.ctGain > 0 ? `, +${combo.ctGain} CT` : ''})!`,
        { accentHex: '#ff96c5' }
      )
      state.vfx.push({ kind: 'burst', style: 'holy', at: [partner.x, partner.y + 0.65, partner.z], uid: partner.uid })
      return
    }
  }

  // 3. Offensive Bonded Tactics (Phalanx Overwatch, Crossfire, Anvil & Hammer strike, Elemental Relay)
  const target = opts.target
  if (!target || target.team === actor.team) return
  if (!target.alive) {
    // Crossfire R3: Striker's own KO still triggers +25 CT surge for bonded Ranged partner
    if (combo.id === 'crossfire_flush' && combo.ctGain > 0) {
      partner.ct = Math.min(100, partner.ct + combo.ctGain)
      addFloat(battle, partner.x, partner.y + 0.68, partner.z, `♥ SHADOW & SIGHT +${combo.ctGain} CT`, '#7ef0ff')
      appendCombatLog(
        battle,
        'reaction',
        `♥ ${combo.label} (R${combo.rank}): ${actor.name}'s KO surges ${partner.name} (+${combo.ctGain} CT)!`,
        { accentHex: '#ff96c5' }
      )
      triggerBattleBanter(battle, 'pincer', { speakerUnit: partner, partnerUnit: actor, seed: state.campaign.seed })
    }
    return
  }

  if (combo.turnsFacing) {
    // Turn target to face actor so perpendicular partner gets exposed flank/back
    faceToward(target, actor.x, actor.z)
  }
  if (combo.shieldShred > 0 && target.shield > 0) {
    const shredded = Math.min(target.shield, combo.shieldShred)
    target.shield -= shredded
  }

  let hpDmg = 0
  let absorbed = 0
  if (combo.bonusDmg > 0) {
    faceToward(partner, target.x, target.z)
    partner.animState = 'attack'
    partner.animTimer = 0.34
    if (partner.range > 1) {
      const style = partner.heroId === 'archer' ? 'arrow'
        : partner.heroId === 'cryomancer' ? 'frost'
        : partner.heroId === 'mage' ? 'fire'
        : 'arcane'
      state.sounds.push({ kind: style === 'arrow' ? 'arrow' : 'magic', pitch: 1.18 })
      state.vfx.push({
        kind: 'projectile',
        style,
        from: [partner.x, partner.y + 0.95, partner.z],
        to: [target.x, target.y + 0.75, target.z],
        uid: partner.uid
      })
    } else {
      const dx = target.x - partner.x
      const dz = target.z - partner.z
      const dist = Math.hypot(dx, dz) || 1
      partner.lungeX = (dx / dist) * 0.42
      partner.lungeZ = (dz / dist) * 0.42
      state.sounds.push({ kind: 'slash', pitch: 1.2 })
      state.vfx.push({ kind: 'burst', style: 'slash', at: [target.x, target.y + 0.75, target.z], uid: partner.uid })
    }

    let rem = combo.bonusDmg
    if (target.shield > 0) {
      absorbed = Math.min(target.shield, rem)
      target.shield -= absorbed
      rem -= absorbed
    }
    hpDmg = rem
    target.hp = Math.max(0, target.hp - hpDmg)
    target.hitFlash = 0.28
    target.animState = 'hit'
    target.animTimer = 0.28
    battle.shake = Math.max(battle.shake, 0.22)

    addFloat(battle, target.x, target.y + 0.74, target.z, `♥ ${combo.label.toUpperCase()}!`, '#ff96c5')
    if (hpDmg > 0) {
      addFloat(battle, target.x, target.y + 0.34, target.z, `-${hpDmg}`, '#ffe16b')
      state.sounds.push({ kind: 'hit', pitch: 1.18 })
    } else if (absorbed > 0) {
      addFloat(battle, target.x, target.y + 0.34, target.z, `BLOCK ${absorbed}`, '#7ed9ff')
    }
    state.vfx.push({
      kind: 'pincer',
      attackerUid: actor.uid,
      assisterUid: partner.uid,
      targetUid: target.uid,
      attackerPos: [actor.x, actor.y, actor.z],
      assisterPos: [partner.x, partner.y, partner.z],
      targetPos: [target.x, target.y, target.z],
      damage: combo.bonusDmg
    })
  } else {
    addFloat(battle, target.x, target.y + 0.68, target.z, `♥ ${combo.label.toUpperCase()}!`, '#ff96c5')
  }

  appendCombatLog(
    battle,
    'reaction',
    `♥ ${combo.label} (R${combo.rank}): ${partner.name} follows ${actor.name} against ${target.name}${combo.bonusDmg > 0 ? ` for ${hpDmg} DMG` : ''}!`,
    { accentHex: '#ff96c5' }
  )

  if (combo.appliesStatus && target.alive && target.hp > 0) {
    applyStatus(battle, target, combo.appliesStatus)
  }
  if (combo.relayElement) {
    const relayCombo = triggerElementalCombo(state, partner, combo.relayElement, target.hp > 0 ? target : null, target.col, target.row, handleUnitDefeat)
    triggerBossPhasesAfterCombo(state, relayCombo, target)
  }
  if (combo.apRefund > 0) {
    battle.bondRelayApUsedRound = battle.objective.roundsElapsed
    battle.ap = Math.min(battle.maxAp, battle.ap + combo.apRefund)
    addFloat(battle, actor.x, actor.y + 0.72, actor.z, `+${combo.apRefund} AP`, '#7ef0ff')
  }

  if (target.alive && target.hp <= 0) {
    handleUnitDefeat(state, target)
    if (!target.alive) {
      triggerOnKoEffects(state, partner, target, { isSkillKill: false, rawHitDamage: combo.bonusDmg })
    }
  } else if (target.alive) {
    triggerFrontierBossPhaseIfReady(state, target)
  }

  if (combo.ctGain > 0) {
    if (combo.id === 'crossfire_flush') {
      if (opts.didCrit || !target.alive) {
        partner.ct = Math.max(partner.ct, Math.min(100, partner.ct + combo.ctGain))
        addFloat(battle, partner.x, partner.y + 0.68, partner.z, `+${combo.ctGain} CT`, '#7ef0ff')
      }
    } else {
      actor.ct += combo.ctGain
      addFloat(battle, actor.x, actor.y + 0.68, actor.z, `+${combo.ctGain} CT`, '#7ef0ff')
    }
  }

  if (partner.team === 'ally' && target.team === 'enemy' && (hpDmg > 0 || absorbed > 0)) {
    const koBonus = !target.alive ? (target.isBoss ? XP_ACTION_BOSS_KO : XP_ACTION_KO) : 0
    awardHeroBattleXp(state, partner, XP_ACTION_DAMAGE + koBonus)
  }
  triggerBattleBanter(battle, 'pincer', {
    speakerUnit: partner,
    partnerUnit: actor,
    seed: state.campaign.seed
  })
}

function executeCounterAttack(
  state: GameState,
  defender: BattleUnit,
  attacker: BattleUnit,
  paladinBonus?: { readonly counterMul: number; readonly shieldGain: number },
  isDualCounter = false
): number {
  const battle = state.battle
  if (!battle || !defender.alive || !attacker.alive || defender.counterUsedThisCycle) return 0
  defender.counterUsedThisCycle = true

  faceToward(defender, attacker.x, attacker.z)
  defender.animState = 'attack'
  defender.animTimer = 0.34

  const dx = attacker.x - defender.x
  const dz = attacker.z - defender.z
  const dist = Math.hypot(dx, dz) || 1
  defender.lungeX = (dx / dist) * 0.42
  defender.lungeZ = (dz / dist) * 0.42

  state.sounds.push({ kind: 'slash', pitch: 1.12 })
  state.vfx.push({
    kind: 'burst',
    style: 'slash',
    at: [attacker.x, attacker.y + 0.75, attacker.z],
    uid: defender.uid
  })

  if (paladinBonus && paladinBonus.shieldGain > 0) {
    defender.shield = Math.min(computeUnitMaxShield(defender), defender.shield + paladinBonus.shieldGain)
    addFloat(battle, defender.x, defender.y + 0.68, defender.z, `AEGIS +${paladinBonus.shieldGain} SHD`, '#ffd15c')
    state.vfx.push({ kind: 'shield', at: [defender.x, defender.y + 0.5, defender.z] })
  }

  const calc = computeCounterDamage(battle, defender, attacker, {
    counterMul: paladinBonus?.counterMul
  })
  const absorbed = calc.shieldAbsorbed
  const hpDmg = calc.hpDamage
  attacker.shield = Math.max(0, attacker.shield - absorbed)
  attacker.hp = calc.attackerHpAfter

  state.vfx.push({
    kind: 'impact',
    uid: attacker.uid,
    attackerUid: defender.uid,
    arc: 'front',
    crit: false,
    blocked: hpDmg === 0 && absorbed > 0,
    absorbed,
    damage: hpDmg
  })
  attacker.hitFlash = 0.28
  attacker.animState = 'hit'
  attacker.animTimer = 0.30
  battle.shake = Math.max(battle.shake, 0.22)

  addFloat(battle, defender.x, defender.y + 0.46, defender.z, paladinBonus && paladinBonus.counterMul > 1 ? 'AEGIS COUNTER!' : 'COUNTER!', '#ff9f43')
  appendCombatLog(
    battle,
    'reaction',
    formatReactionLog({
      kind: 'counter',
      actorName: defender.name,
      targetName: attacker.name,
      hpDamage: hpDmg,
      absorbed,
      aegisBonus: Boolean(paladinBonus && paladinBonus.counterMul > 1)
    })
  )
  if (hpDmg > 0) {
    addFloat(battle, attacker.x, attacker.y + 0.12, attacker.z, `-${hpDmg}`, '#ff6b7a')
    state.sounds.push({ kind: 'hit', pitch: 1.06 })
    const counterDrain = defender.lifesteal + mutatorMeleeDrainBonus(battle, true)
    if (counterDrain > 0 && defender.alive) {
      const heal = Math.max(2, Math.round(hpDmg * counterDrain))
      defender.hp = Math.min(defender.maxHp, defender.hp + heal)
      addFloat(battle, defender.x, defender.y, defender.z, `+${heal}`, '#6effa8')
      appendCombatLog(
        battle,
        'heal',
        formatHealLog({ sourceName: defender.name, targetName: defender.name, healAmount: heal, sourceLabel: 'Lifesteal' })
      )
    }
  } else if (absorbed > 0) {
    addFloat(battle, attacker.x, attacker.y + 0.12, attacker.z, `BLOCK ${absorbed}`, '#7ed9ff')
    state.sounds.push({ kind: 'shield' })
  }

  if (attacker.hp <= 0) {
    handleUnitDefeat(state, attacker)
    if (!attacker.alive) {
      triggerOnKoEffects(state, defender, attacker, { isSkillKill: false, rawHitDamage: calc.normalDmg })
    }
  } else {
    triggerFrontierBossPhaseIfReady(state, attacker)
  }
  if (defender.team === 'ally' && attacker.team === 'enemy' && (hpDmg > 0 || absorbed > 0)) {
    const koBonus = !attacker.alive ? (attacker.isBoss ? XP_ACTION_BOSS_KO : XP_ACTION_KO) : 0
    awardHeroBattleXp(state, defender, XP_ACTION_DAMAGE + koBonus)
  }
  // Anvil & Hammer Rank 3 Unbroken Wall: adjacent bonded Vanguard/Striker dual-counters together
  if (!isDualCounter && attacker.alive && defender.team === 'ally') {
    const dualPartner = findDualCounterPartner(battle, defender, attacker, state.campaign.heroBonds)
    if (dualPartner) {
      recordBattleBondSpark(battle, defender.heroId, dualPartner.heroId, 1)
      addFloat(battle, dualPartner.x, dualPartner.y + 0.74, dualPartner.z, '♥ UNBROKEN WALL!', '#ff96c5')
      executeCounterAttack(state, dualPartner, attacker, undefined, true)
    }
  }
  checkBattleOutcome(state)
  return calc.normalDmg
}

export function executeBasicAttack(state: GameState, attacker: BattleUnit, target: BattleUnit): void {
  const battle = state.battle
  if (!battle) return
  battle.moveUndo = null
  const hitCell = closestFootprintCell(attacker.col, attacker.row, target)
  const attackArc = computeAttackArc(attacker.col, attacker.row, hitCell.col, hitCell.row, target.facing)
  const isRanged = distanceBetweenUnits(attacker, target) >= 2
  faceToward(attacker, target.x, target.z)
  attacker.animState = 'attack'
  attacker.animTimer = 0.36
  attacker.acted = true

  const dx = target.x - attacker.x
  const dz = target.z - attacker.z
  const dist = Math.hypot(dx, dz) || 1
  if (attacker.range <= 1) {
    attacker.lungeX = (dx / dist) * 0.48
    attacker.lungeZ = (dz / dist) * 0.48
    state.sounds.push({ kind: 'slash' })
    state.vfx.push({ kind: 'burst', style: 'slash', at: [target.x, target.y + 0.75, target.z], uid: attacker.uid })
  } else {
    const style = attacker.team === 'enemy'
      ? getEnemyProjectileStyle(attacker.enemyId)
      : attacker.heroId === 'archer' ? 'arrow'
      : attacker.heroId === 'cryomancer' ? 'frost'
      : attacker.heroId === 'cleric' ? 'holy'
      : 'arcane'
    state.sounds.push({ kind: style === 'arrow' ? 'arrow' : 'magic' })
    state.vfx.push({
      kind: 'projectile',
      style,
      from: [attacker.x, attacker.y + 0.95, attacker.z],
      to: [target.x, target.y + 0.75, target.z],
      uid: attacker.uid
    })
  }

  const archMul = attacker.team === 'enemy' ? computeEnemyArchetypeDamageMul(attacker, target) : 1
  if (archMul > 1) {
    addFloat(battle, target.x, target.y + 0.62, target.z, 'FROSTBITE!', '#80e8ff')
  }
  const basicElement = inferBasicAttackElement(attacker)
  const dmgRes = applyDamageDetailed(state, attacker, target, attacker.atk * archMul, 0, true, false, undefined, !isRanged, basicElement)
  // Frostguard Plate (`frostguard_plate`): chills adjacent melee attackers with slowTurns = 1
  if (!isRanged && attacker.alive && attacker.team !== target.team && shouldChillMeleeAttacker(target)) {
    attacker.slowTurns = Math.max(attacker.slowTurns, 1)
    addFloat(battle, attacker.x, attacker.y + 0.55, attacker.z, 'CHILLED!', '#7fdfff')
    appendCombatLog(
      battle,
      'status',
      formatStatusLog({ targetName: attacker.name, status: 'slow', phase: 'apply', sourceName: target.name })
    )
    state.vfx.push({ kind: 'burst', style: 'frost', at: [attacker.x, attacker.y + 0.65, attacker.z], radius: 0.75 })
  }
  if (attacker.team === 'enemy') {
    const atkElement = getEnemyAttackElement(attacker.enemyId)
    if (atkElement) {
      const comboRes = triggerElementalCombo(state, attacker, atkElement, target.alive ? target : null, target.col, target.row, handleUnitDefeat)
      triggerBossPhasesAfterCombo(state, comboRes, target)
    }
  }
  if (target.alive) {
    if (attacker.team === 'ally') {
      applyEquipmentOnHitStatus(battle, attacker, target)
    } else {
      const enemyStatus = getEnemyBasicAttackStatus(attacker.enemyId)
      if (enemyStatus) {
        applyStatus(battle, target, enemyStatus.status, enemyStatus.stacks)
      }
    }
    executePincerFollowUp(state, attacker, target)
  }
  if (attacker.team === 'ally' && target.team !== attacker.team) {
    executeBondedTacticFollowUp(state, attacker, {
      actionKind: 'attack',
      target,
      didCrit: dmgRes.isCrit,
      allowDeadTarget: !target.alive
    })
  }
  if (canCounterAttack(battle, attacker, target, attackArc, isRanged)) {
    const palBonus = computePaladinCounterBonus(target, attackArc, dmgRes.absorbed)
    executeCounterAttack(state, target, attacker, palBonus)
  }
  checkBattleOutcome(state)
}

export function executeHeroSkill(
  state: GameState,
  caster: BattleUnit,
  skillIndex: number,
  col: number,
  row: number
): void {
  const battle = state.battle
  if (!battle) return
  const skill = getHeroSkill(caster, skillIndex)
  if (!skill) return
  battle.moveUndo = null

  const cell = battle.cells[row][col]
  const [tx, ty, tz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
  faceToward(caster, tx, tz)
  caster.animState = skill.vfx === 'slash' ? 'attack' : 'cast'
  caster.animTimer = 0.42
  caster.acted = true
  caster.cooldowns[skillIndex] = skill.cooldown

  if (skill.vfx === 'arrow') state.sounds.push({ kind: 'arrow', pitch: 1.1 })
  else if (skill.vfx === 'slash') state.sounds.push({ kind: 'slash', pitch: 1.15 })
  else if (skill.vfx === 'holy' && skill.powerMul === 0) state.sounds.push({ kind: 'heal' })
  else state.sounds.push({ kind: 'magic', pitch: 1.05 })

  const affected = getPatternCells(col, row, skill.pattern, battle.cols, battle.rows)
  state.vfx.push({
    kind: 'skill',
    uid: caster.uid,
    skillId: skill.id,
    style: skill.vfx,
    from: [caster.x, caster.y, caster.z],
    at: [tx, ty, tz],
    cells: cellCentres(battle, affected)
  })
  if (caster.team === 'ally' && (skillIndex === 2 || skill.tier >= 3)) {
    state.vfx.push({
      kind: 'camera_cue',
      cue: 'ultimate',
      at: [(caster.x + tx) * 0.5, (caster.y + ty) * 0.5, (caster.z + tz) * 0.5]
    })
  }
  let hitAny = false
  let supportXp = 0
  let supportActionAwarded = false
  const scaledHeal = computeScaledSkillHeal(caster.atk, skill.healAmount)

  if (skill.target === 'self') {
    for (const c of affected) {
      const downed = skill.canRevive ? downedHeroAt(battle, c.col, c.row) : undefined
      if (downed && downed.team === caster.team) {
        if (reviveHero(state, downed, computeReviveHp(downed, skill.reviveHpRatio), skill.shieldAmount, caster.name, skill.name)) {
          supportXp += XP_ACTION_REVIVE
        }
        if (skill.status && isBeneficialStatus(skill.status)) applyStatus(battle, downed, skill.status, skill.statusStacks)
        hitAny = true
        continue
      }
      const ally = unitAt(battle, c.col, c.row)
      if (!ally || ally.team !== caster.team) continue
      const neededHelp = (scaledHeal > 0 && ally.hp < ally.maxHp) || (skill.shieldAmount > 0 && ally.shield < computeUnitMaxShield(ally))
      applyHealAndShield(state, ally, scaledHeal, skill.shieldAmount, caster, { sourceLabel: skill.name })
      if (neededHelp && !supportActionAwarded) {
        supportActionAwarded = true
        supportXp += XP_ACTION_SUPPORT
      }
      if (skill.status && isBeneficialStatus(skill.status)) applyStatus(battle, ally, skill.status, skill.statusStacks)
      hitAny = true
    }
    if (skill.selfStatus) applyStatus(battle, caster, skill.selfStatus, skill.statusStacks)
    if (caster.team === 'ally' && skill.shieldAmount > 0) {
      executeBondedTacticFollowUp(state, caster, {
        actionKind: 'guard',
        target: caster,
        shieldAmount: skill.shieldAmount
      })
    }
  } else if (skill.target === 'ally') {
    // Support skill can be cast on any tile in range (revives downed allies if capable, heals/shields living units, or whiffs on empty space!)
    for (const c of affected) {
      const downed = skill.canRevive ? downedHeroAt(battle, c.col, c.row) : undefined
      if (downed && downed.team === caster.team) {
        if (reviveHero(state, downed, computeReviveHp(downed, skill.reviveHpRatio), skill.shieldAmount, caster.name, skill.name)) {
          supportXp += XP_ACTION_REVIVE
          executeBondedTacticFollowUp(state, caster, {
            actionKind: 'heal',
            target: downed,
            shieldAmount: skill.shieldAmount
          })
        }
        if (skill.status && isBeneficialStatus(skill.status)) applyStatus(battle, downed, skill.status, skill.statusStacks)
        hitAny = true
        continue
      }
      const unit = unitAt(battle, c.col, c.row)
      if (!unit) continue
      const neededHelp = unit.team === caster.team && ((scaledHeal > 0 && unit.hp < unit.maxHp) || (skill.shieldAmount > 0 && unit.shield < computeUnitMaxShield(unit)))
      applyHealAndShield(state, unit, scaledHeal, skill.shieldAmount, caster, { sourceLabel: skill.name })
      if (unit.team === caster.team && (scaledHeal > 0 || skill.shieldAmount > 0)) {
        if (neededHelp && !supportActionAwarded) {
          supportActionAwarded = true
          supportXp += XP_ACTION_SUPPORT
        }
        executeBondedTacticFollowUp(state, caster, {
          actionKind: 'heal',
          target: unit,
          shieldAmount: skill.shieldAmount
        })
      }
      if (skill.status && isBeneficialStatus(skill.status)) applyStatus(battle, unit, skill.status, skill.statusStacks)
      hitAny = true
    }
    if (skill.selfStatus) applyStatus(battle, caster, skill.selfStatus, skill.statusStacks)
  } else {
    // Offensive skill: can target empty spaces AND allies (friendly fire!)
    const directTarget = skill.canRevive ? unitOrDownedAt(battle, col, row) : unitAt(battle, col, row)
    const isHybridAllySafe = Boolean(skill.canRevive && skill.healAmount > 0 && skill.powerMul > 0)
    const isDawnsJudgmentSafe = isHybridAllySafe && (!directTarget || directTarget.team !== caster.team || isUnitDowned(directTarget))
    const skillAllowsCounter = isMeleeSkillEligibleForCounter(skill)
    let counterCandidate: { target: BattleUnit; arc: AttackArc; absorbed: number } | null = null
    if (skill.shieldAmount > 0 && skill.pattern !== 'aura') {
      applyHealAndShield(state, caster, 0, skill.shieldAmount, caster, { sourceLabel: skill.name })
    }
    if (scaledHeal > 0 && !isHybridAllySafe && !skill.allyAuraHeal && skill.pattern !== 'aura') {
      applyHealAndShield(state, caster, scaledHeal, 0, caster, { sourceLabel: skill.name })
    }
    if (skill.allyAuraHeal || skill.allyAuraShield) {
      for (const ally of battle.units) {
        if (!ally.alive || ally.team !== caster.team) continue
        if (manhattan(caster.col, caster.row, ally.col, ally.row) > 1) continue
        const hAmt = skill.allyAuraHeal ? skill.allyAuraHeal + Math.round(caster.atk * 0.25) : 0
        const sAmt = ally.uid === caster.uid
          ? (skill.shieldAmount > 0 ? 0 : (skill.allyAuraShield ?? 0))
          : (skill.allyAuraShield ?? 0)
        if (hAmt > 0 || sAmt > 0) {
          const neededHelp = (hAmt > 0 && ally.hp < ally.maxHp) || (sAmt > 0 && ally.shield < computeUnitMaxShield(ally))
          applyHealAndShield(state, ally, hAmt, sAmt, caster, { sourceLabel: skill.name })
          if (neededHelp && !supportActionAwarded) {
            supportActionAwarded = true
            supportXp += XP_ACTION_SUPPORT
          }
          hitAny = true
        }
      }
    }
    const displaceTargets: BattleUnit[] = []
    const hitTargetUids = new Set<string>()
    let bondedComboTarget: { target: BattleUnit; didCrit: boolean } | null = null
    const skillElement = skill.powerMul > 0 ? classifyElement(skill) : null
    for (const c of affected) {
      if (isDawnsJudgmentSafe && skill.canRevive) {
        const downed = downedHeroAt(battle, c.col, c.row)
        if (downed && downed.team === caster.team) {
          if (reviveHero(state, downed, computeReviveHp(downed, skill.reviveHpRatio), skill.shieldAmount, caster.name, skill.name)) {
            supportXp += XP_ACTION_REVIVE
          }
          hitAny = true
          continue
        }
      }
      const target = unitAt(battle, c.col, c.row)
      if (!target) {
        if (skill.powerMul > 0 && isDestructibleCover(battle.cells[c.row][c.col])) {
          const raw = caster.atk * skill.powerMul + skill.flatBonus
          damageBarricade(state, caster, c.col, c.row, raw, { powerMul: skill.powerMul, isCrit: caster.crit >= 1 })
          hitAny = true
        } else if (skillElement) {
          const terrainCombo = triggerElementalCombo(state, caster, skillElement, null, c.col, c.row, handleUnitDefeat)
          if (terrainCombo) {
            hitAny = true
            triggerBossPhasesAfterCombo(state, terrainCombo)
          }
        }
        continue
      }
      // Deduplicate multi-tile raid bosses so overlapping AoE cells hit each unit at most once per cast
      if (hitTargetUids.has(target.uid)) continue
      hitTargetUids.add(target.uid)
      // Don't self-hit from splash around an adjacent tile unless caster directly targeted own space
      if (target.uid === caster.uid && !(col === caster.col && row === caster.row)) continue
      if (isDawnsJudgmentSafe && target.team === caster.team) {
        const neededHelp = (scaledHeal > 0 && target.hp < target.maxHp) || (skill.shieldAmount > 0 && target.shield < computeUnitMaxShield(target))
        applyHealAndShield(state, target, scaledHeal, skill.shieldAmount, caster, { sourceLabel: skill.name })
        if (neededHelp && !supportActionAwarded) {
          supportActionAwarded = true
          supportXp += XP_ACTION_SUPPORT
        }
        hitAny = true
        continue
      }
      if (skill.powerMul > 0) {
        const hitArc = computeAttackArc(caster.col, caster.row, c.col, c.row, target.facing)
        const raw = caster.atk * skill.powerMul + skill.flatBonus
        const skillIsMelee = skill.range <= 1 && distanceBetweenUnits(caster, target) === 1
        const dmgRes = applyDamageDetailed(state, caster, target, raw, skill.ignoreArmor, true, true, { skillName: skill.name }, skillIsMelee, skillElement)
        // Frostguard Plate chills adjacent melee skill attackers
        if (
          skillIsMelee &&
          caster.alive &&
          caster.team !== target.team &&
          shouldChillMeleeAttacker(target)
        ) {
          caster.slowTurns = Math.max(caster.slowTurns, 1)
          addFloat(battle, caster.x, caster.y + 0.55, caster.z, 'CHILLED!', '#7fdfff')
          appendCombatLog(
            battle,
            'status',
            formatStatusLog({ targetName: caster.name, status: 'slow', phase: 'apply', sourceName: target.name })
          )
          state.vfx.push({ kind: 'burst', style: 'frost', at: [caster.x, caster.y + 0.65, caster.z], radius: 0.75 })
        }
        const aliveAfterDirect = target.alive
        if (caster.team === 'ally' && target.team !== caster.team) {
          if (!bondedComboTarget || (directTarget && target.uid === directTarget.uid)) {
            bondedComboTarget = { target, didCrit: dmgRes.isCrit }
          }
        }
        if (skillElement) {
          const comboRes = triggerElementalCombo(state, caster, skillElement, target.alive ? target : null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, comboRes, target)
          if (aliveAfterDirect && !target.alive) {
            triggerOnKoEffects(state, caster, target, { isSkillKill: true, rawHitDamage: dmgRes.rolledDamage })
          }
        }
        if (target.alive) {
          if (skill.status && !isBeneficialStatus(skill.status)) {
            applyStatus(battle, target, skill.status, skill.statusStacks)
          }
          if (caster.team === 'ally') {
            applyEquipmentOnHitStatus(battle, caster, target)
          }
          if (target.team !== caster.team && isPincerMeleeSkill(skill)) {
            executePincerFollowUp(state, caster, target)
          }
          if (target.alive && skill.displacement && target.uid !== caster.uid) {
            if (skill.displacement.kind !== 'swap' || (c.col === col && c.row === row)) {
              displaceTargets.push(target)
            }
          }
          if (target.alive && skillAllowsCounter && target.team !== caster.team && !counterCandidate) {
            counterCandidate = { target, arc: hitArc, absorbed: dmgRes.absorbed }
          }
        }
        hitAny = true
      }
    }
    if (bondedComboTarget && caster.team === 'ally') {
      executeBondedTacticFollowUp(state, caster, {
        actionKind: 'skill',
        target: bondedComboTarget.target,
        didCrit: bondedComboTarget.didCrit,
        allowDeadTarget: !bondedComboTarget.target.alive
      })
    }
    if (skill.displacement && displaceTargets.length > 0) {
      const ordered = orderDisplacementTargets(displaceTargets, caster.col, caster.row, skill.displacement.kind)
      for (const dt of ordered) {
        if (!dt.alive) continue
        const dispRes = applyDisplacement(state, caster, dt, skill.displacement)
        triggerBossPhasesAfterDisplacement(state, dispRes, dt)
        if (dt.alive) checkTileObjectiveInteractions(state, dt)
        if (skill.displacement.kind === 'swap') {
          if (caster.alive) checkTileObjectiveInteractions(state, caster)
          break
        }
      }
    }
    if (skill.status && isBeneficialStatus(skill.status)) applyStatus(battle, caster, skill.status, skill.statusStacks)
    if (skill.selfStatus) applyStatus(battle, caster, skill.selfStatus, skill.statusStacks)
    if (
      counterCandidate &&
      canCounterAttack(battle, caster, counterCandidate.target, counterCandidate.arc, false)
    ) {
      const palBonus = computePaladinCounterBonus(counterCandidate.target, counterCandidate.arc, counterCandidate.absorbed)
      executeCounterAttack(state, counterCandidate.target, caster, palBonus)
    }
  }

  if (supportXp > 0 && caster.team === 'ally') {
    awardHeroBattleXp(state, caster, supportXp)
  }

  if (!hitAny) {
    addFloat(battle, tx, ty + 0.1, tz, 'NO TARGET', '#b8c7e6')
    appendCombatLog(battle, 'attack', `${caster.name} casts ${skill.name} — no target`)
  }

  checkBattleOutcome(state)
}

export function executeTacticCard(state: GameState, tacticUid: string, col: number, row: number): boolean {
  const battle = state.battle
  if (!battle) return false
  if (battle.tacticPlayedThisTurn) return false
  const handIdx = battle.hand.indexOf(tacticUid)
  if (handIdx < 0) return false
  const owned = getTacticByUid(state.campaign, tacticUid)
  if (!owned) return false
  const spec = TACTIC_BY_ID[owned.tacticId]
  if (!spec || battle.ap < spec.cost) return false

  const valid = battle.targetTiles.some(t => t.col === col && t.row === row)
  if (!valid) return false

  battle.ap -= spec.cost
  if (spec.apGain > 0) battle.ap = Math.min(battle.maxAp, battle.ap + spec.apGain)
  battle.hand.splice(handIdx, 1)
  battle.discardPile.push(tacticUid)
  battle.tacticsPlayed += 1
  battle.tacticPlayedThisTurn = true
  battle.armedTacticUid = null
  battle.moveUndo = null
  state.sounds.push({ kind: 'card' })

  const tacticActor = getUnitByUid(battle, battle.activeUnitUid) ?? null
  appendCombatLog(
    battle,
    'system',
    `${tacticActor ? `${tacticActor.name} plays` : 'Played'} Tactic: ${spec.name} (${spec.cost} AP${spec.apGain > 0 ? `, +${spec.apGain} AP` : ''})`
  )

  const cell = battle.cells[row][col]
  const [tx, ty, tz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)

  if (spec.pattern === 'all_allies') {
    for (const u of battle.units) {
      if (u.team !== 'ally') continue
      if (spec.canRevive && isUnitDowned(u)) {
        reviveHero(state, u, computeReviveHp(u, spec.reviveHpRatio), spec.shield, tacticActor?.name ?? null, spec.name)
        if (spec.status && isBeneficialStatus(spec.status)) applyStatus(battle, u, spec.status, spec.statusStacks)
        continue
      }
      if (!u.alive) continue
      applyHealAndShield(state, u, spec.heal, spec.shield, null, { sourceLabel: spec.name })
      if (spec.status) applyStatus(battle, u, spec.status, spec.statusStacks)
    }
    const allyCells: Vec3[] = []
    for (const u of battle.units) {
      if (u.alive && u.team === 'ally') allyCells.push([u.x, u.y, u.z])
    }
    state.vfx.push({ kind: 'tactic', tacticId: spec.id, style: spec.vfx, at: [tx, ty, tz], cells: allyCells, casterUid: tacticCasterUid(battle) })
  } else {
    const cells = getPatternCells(col, row, spec.pattern, battle.cols, battle.rows)
    state.vfx.push({
      kind: 'tactic',
      tacticId: spec.id,
      style: spec.vfx,
      at: [tx, ty, tz],
      cells: cellCentres(battle, cells),
      casterUid: tacticCasterUid(battle)
    })
    const displaceTargets: BattleUnit[] = []
    const hitTargetUids = new Set<string>()
    const tacticElement = spec.damage > 0 ? classifyElement(spec) : null
    for (const c of cells) {
      if (spec.canRevive) {
        const downed = downedHeroAt(battle, c.col, c.row)
        if (downed && downed.team === 'ally') {
          reviveHero(state, downed, computeReviveHp(downed, spec.reviveHpRatio), spec.shield, tacticActor?.name ?? null, spec.name)
          if (spec.status && isBeneficialStatus(spec.status)) applyStatus(battle, downed, spec.status, spec.statusStacks)
          continue
        }
      }
      const target = unitAt(battle, c.col, c.row)
      if (!target) {
        if (spec.damage > 0 && isDestructibleCover(battle.cells[c.row][c.col])) {
          damageBarricade(state, tacticActor, c.col, c.row, spec.damage)
        } else if (tacticElement) {
          const terrainCombo = triggerElementalCombo(state, tacticActor, tacticElement, null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, terrainCombo)
        }
        continue
      }
      if (hitTargetUids.has(target.uid)) continue
      hitTargetUids.add(target.uid)
      if (target.team === 'enemy') {
        if (spec.damage > 0) {
          applyDamage(state, null, target, spec.damage, 0.6, false, true, { skillName: spec.name }, undefined, tacticElement)
        }
        if (tacticElement) {
          const comboRes = triggerElementalCombo(state, tacticActor, tacticElement, target.alive ? target : null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, comboRes, target)
        }
        if (spec.status && !isBeneficialStatus(spec.status) && target.alive) {
          applyStatus(battle, target, spec.status, spec.statusStacks)
        }
        if (spec.displacement && target.alive) {
          displaceTargets.push(target)
        }
      }
      if (target.team === 'ally') {
        if (spec.heal > 0 || spec.shield > 0) applyHealAndShield(state, target, spec.heal, spec.shield, null, { sourceLabel: spec.name })
        if (spec.status && isBeneficialStatus(spec.status)) applyStatus(battle, target, spec.status, spec.statusStacks)
        if (spec.refreshMove) {
          target.moved = false
          addFloat(battle, target.x, target.y + 0.55, target.z, 'MOVE +1', '#8ef5ff')
        }
      }
    }
    if (spec.displacement && displaceTargets.length > 0) {
      const originC = tacticActor ? tacticActor.col : col
      const originR = tacticActor ? tacticActor.row : row
      const ordered = orderDisplacementTargets(displaceTargets, originC, originR, spec.displacement.kind)
      for (const dt of ordered) {
        if (!dt.alive) continue
        const dispRes = applyDisplacement(state, tacticActor, dt, spec.displacement)
        triggerBossPhasesAfterDisplacement(state, dispRes, dt)
        if (dt.alive) checkTileObjectiveInteractions(state, dt)
        if (spec.displacement.kind === 'swap') {
          if (tacticActor && tacticActor.alive) checkTileObjectiveInteractions(state, tacticActor)
          break
        }
      }
    }
  }

  checkBattleOutcome(state)
  return true
}

/**
 * Trigger Opportunity Attacks from any opposing ZoC sentinels adjacent to `(mover.col, mover.row)`
 * right as `mover` begins leaving that tile toward `(nextCol, nextRow)`.
 * Each sentinel triggers at most once per movement action. Locks Undo Move on player triggers.
 */
export function triggerLeavingZocOpportunityAttacks(
  state: GameState,
  mover: BattleUnit,
  nextCol: number,
  nextRow: number
): void {
  const battle = state.battle
  if (!battle || !mover.alive) return
  const already = new Set<string>(battle.oaTriggeredUids)
  const sentinels = findStepOpportunityAttackers(battle, mover, mover.col, mover.row, already)
  if (sentinels.length === 0) return

  for (const sentinel of sentinels) {
    if (!mover.alive || isBattleEnded(battle)) break
    battle.oaTriggeredUids.push(sentinel.uid)
    if (mover.team === 'ally' && battle.phase === 'player') {
      battle.moveUndo = null
    }

    faceToward(sentinel, mover.x, mover.z)
    sentinel.animState = 'attack'
    sentinel.animTimer = 0.34
    const dx = mover.x - sentinel.x
    const dz = mover.z - sentinel.z
    const dist = Math.hypot(dx, dz) || 1
    sentinel.lungeX = (dx / dist) * 0.42
    sentinel.lungeZ = (dz / dist) * 0.42

    state.sounds.push({ kind: 'slash', pitch: 1.16 })
    state.vfx.push({ kind: 'burst', style: 'slash', at: [mover.x, mover.y + 0.75, mover.z], uid: sentinel.uid })
    addFloat(battle, mover.x, mover.y + 0.72, mover.z, 'OPPORTUNITY!', '#ffaa33')

    const oaRes = applyDamageDetailed(state, sentinel, mover, sentinel.atk * OPPORTUNITY_ATTACK_DAMAGE_MUL, 0, false, false, { suppressLog: true })
    appendCombatLog(
      battle,
      'reaction',
      formatReactionLog({
        kind: 'opportunity',
        actorName: sentinel.name,
        targetName: mover.name,
        hpDamage: oaRes.hpDamage,
        absorbed: oaRes.absorbed
      })
    )
    if (!mover.alive) {
      // If mover was stepping through an ally's tile when downed, avoid stacking two units on one cell
      const stacked = battle.units.some(
        o => o.uid !== mover.uid && (o.alive || isUnitDowned(o)) && o.col === mover.col && o.row === mover.row
      )
      if (stacked && isCellInBounds(nextCol, nextRow, battle.cols, battle.rows) && !unitOrDownedAt(battle, nextCol, nextRow)) {
        const nextCell = battle.cells[nextRow][nextCol]
        const [nx, ny, nz] = gridToWorld(nextCol, nextRow, nextCell.elevation, battle.cols, battle.rows)
        mover.col = nextCol
        mover.row = nextRow
        mover.x = nx
        mover.y = ny
        mover.z = nz
      }
      mover.path = []
      battle.pendingAction = null
      checkBattleOutcome(state)
      break
    }
  }
}

export function applyLavaGeyserHazard(state: GameState, unit: BattleUnit, cell: GridCell): void {
  const battle = state.battle
  if (!battle || !unit.alive || cell.terrain !== 'lava_geyser' || !cell.geyserActive) return
  if (unit.team === 'ally' && battle.phase === 'player') {
    battle.moveUndo = null
  }
  const [tx, ty, tz] = gridToWorld(cell.col, cell.row, cell.elevation, battle.cols, battle.rows)
  state.vfx.push({ kind: 'burst', style: 'fire', at: [tx, ty + 0.4, tz], radius: 0.95 })
  addFloat(battle, unit.x, unit.y + 0.45, unit.z, 'GEYSER!', '#ff7a38')
  const geyserRes = applyDamageDetailed(state, null, unit, LAVA_GEYSER_DAMAGE, 0.5, false, false, { suppressLog: true })
  appendCombatLog(
    battle,
    'hazard',
    formatHazardLog({ kind: 'lava_geyser', targetName: unit.name, damage: geyserRes.hpDamage, absorbed: geyserRes.absorbed })
  )
  if (unit.alive) {
    const comboRes = triggerElementalCombo(state, null, classifyHazardElement(cell.terrain), unit, cell.col, cell.row, handleUnitDefeat)
    triggerBossPhasesAfterCombo(state, comboRes, unit)
  }
  if (unit.alive) {
    applyStatus(battle, unit, 'burn')
  } else {
    unit.path = []
    battle.pendingAction = null
    checkBattleOutcome(state)
  }
}

export function triggerStepOnHazard(state: GameState, unit: BattleUnit, cell: GridCell): void {
  const battle = state.battle
  if (!battle || !unit.alive) return
  if (unit.team === 'ally' && battle.phase === 'player' && cell.terrain === 'shrine') {
    battle.moveUndo = null
  }
  if (cell.terrain === 'lava_geyser' && cell.geyserActive) {
    applyLavaGeyserHazard(state, unit, cell)
    return
  }
  if (cell.terrain === 'cursed_altar' && !cell.altarUsed) {
    cell.altarUsed = true
    if (unit.team === 'ally' && battle.phase === 'player') {
      battle.moveUndo = null
    }
    const hpDrain = Math.min(CURSED_ALTAR_HP_COST, Math.max(0, unit.hp - 1))
    if (hpDrain > 0) {
      unit.hp -= hpDrain
      addFloat(battle, unit.x, unit.y, unit.z, `-${hpDrain} HP`, '#d45eff')
    }
    unit.empowerTurns += 2
    if (unit.team === 'ally') {
      battle.ap = Math.min(battle.maxAp, battle.ap + 1)
    }
    const [tx, ty, tz] = gridToWorld(cell.col, cell.row, cell.elevation, battle.cols, battle.rows)
    state.vfx.push({ kind: 'burst', style: 'shadow', at: [tx, ty + 0.65, tz], radius: 1.15 })
    state.sounds.push({ kind: 'magic', pitch: 0.78 })
    addFloat(
      battle,
      unit.x,
      unit.y + 0.55,
      unit.z,
      unit.team === 'ally' ? 'DARK PACT! +EMPOWER +1 AP' : 'DARK PACT! +EMPOWER',
      '#e28cff'
    )
    appendCombatLog(
      battle,
      'hazard',
      formatHazardLog({
        kind: 'cursed_altar',
        targetName: unit.name,
        damage: hpDrain,
        detail: unit.team === 'ally' ? '+1 AP' : undefined
      })
    )
    battle.shake = Math.max(battle.shake, 0.22)
    return
  }
  if (cell.terrain === 'ice') {
    const [tx, ty, tz] = gridToWorld(cell.col, cell.row, cell.elevation, battle.cols, battle.rows)
    state.vfx.push({ kind: 'burst', style: 'frost', at: [tx, ty + 0.16, tz], radius: 0.45 })
  }
}

/** Detonate any pending boss telegraphs whose countdown reaches 0 on the caster's turn. */
export function detonateDueBossTelegraphs(state: GameState, boss: BattleUnit): boolean {
  const battle = state.battle
  if (!battle || !boss.alive || !boss.isBoss) return false
  const dueZones = collectDueBossTelegraphs(battle, boss.uid)
  if (dueZones.length === 0) return false

  for (const zone of dueZones) {
    const centers = cellCentres(battle, zone.cells)
    const primary = centers[0] ?? [boss.x, boss.y, boss.z]
    const accent = telegraphBurstAccent(zone.element)
    boss.animState = 'cast'
    boss.animTimer = 0.54
    battle.shake = Math.max(battle.shake, zone.phase >= 2 ? 0.52 : 0.38)
    state.sounds.push({ kind: 'magic', pitch: zone.phase >= 2 ? 0.68 : 0.76 })
    addFloat(battle, boss.x, boss.y + 0.66, boss.z, `${zone.label.toUpperCase()}!`, accent)
    state.vfx.push({
      kind: 'special',
      uid: boss.uid,
      move: telegraphVfxMove(zone),
      at: primary,
      cells: centers
    })
    for (const pos of centers) {
      state.vfx.push({
        kind: 'burst',
        style: zone.element,
        at: [pos[0], pos[1] + 0.55, pos[2]],
        radius: 0.92,
        uid: boss.uid
      })
    }
    state.vfx.push({
      kind: 'camera_cue',
      cue: 'boss_special',
      at: primary
    })

    const comboElement = telegraphElementToComboElement(zone.element)
    const hitUids = new Set<string>()
    let hitCount = 0
    for (const cell of zone.cells) {
      const victim = unitAt(battle, cell.col, cell.row)
      if (!victim) {
        if (isDestructibleCover(battle.cells[cell.row]?.[cell.col])) {
          damageBarricade(
            state,
            boss,
            cell.col,
            cell.row,
            boss.atk * zone.damageMul + zone.flatDamage,
            { powerMul: zone.damageMul }
          )
        } else if (comboElement) {
          const terrainCombo = triggerElementalCombo(state, boss, comboElement, null, cell.col, cell.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, terrainCombo)
        }
        continue
      }
      if (victim.team !== 'ally' || !victim.alive || hitUids.has(victim.uid)) continue
      hitUids.add(victim.uid)
      hitCount += 1
      const rawDamage = boss.atk * zone.damageMul + zone.flatDamage
      const ignoreArmor = zone.phase >= 2 ? 0.40 : 0.30
      applyDamage(
        state,
        boss,
        victim,
        rawDamage,
        ignoreArmor,
        false,
        true,
        { skillName: zone.label },
        false,
        comboElement
      )
      if (comboElement) {
        const comboRes = triggerElementalCombo(state, boss, comboElement, victim.alive ? victim : null, cell.col, cell.row, handleUnitDefeat)
        triggerBossPhasesAfterCombo(state, comboRes, victim)
      }
      if (victim.alive && zone.status) {
        applyStatus(battle, victim, zone.status, zone.status === 'poison' ? 2 : 1)
      }
    }

    if (hitCount === 0) {
      addFloat(battle, primary[0], primary[1] + 0.55, primary[2], 'DODGED!', '#7cffc4')
      appendCombatLog(
        battle,
        'system',
        `${boss.name}'s ${zone.label} erupts — all heroes dodged the danger zone!`,
        { accentHex: '#7cffc4' }
      )
    } else {
      appendCombatLog(
        battle,
        'attack',
        `${boss.name}'s telegraphed ${zone.label} detonates, striking ${hitCount} hero${hitCount === 1 ? '' : 'es'}!`,
        { accentHex: accent }
      )
    }

    checkBattleOutcome(state)
    if (isBattleEnded(battle)) return true
  }

  return true
}
