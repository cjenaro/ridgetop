import { EQUIPMENT_BY_ID, TACTIC_BY_ID } from '../data.ts'
import { computePincerPairBondMultiplier, computeUnitBondAssist, hasPhalanxCoverIgnore, resolveBondedTacticPreview } from '../hero-bonds.ts'
import { computePincerAssistDamage, findPincerAssisters, isPincerMeleeSkill } from '../pincer.ts'
import { canCounterAttack, computeCounterDamage, getCounterAvoidReason, isMeleeSkillEligibleForCounter } from '../counter-attack.ts'
import { resolveDisplacementPreview } from '../forced-movement.ts'
import { previewCoverDamageOnCells } from '../destructible-cover.ts'
import { TALL_GRASS_RANGED_CRIT_REDUCTION, cellHeightAt, isUnitDowned, terrainDefBonus } from '../types.ts'
import type { AttackArc, BattleState, BattleUnit, CombatForecast, CombatForecastAlt, CounterAvoidReason, DisplacementPreview, ElementKind, ElementalComboPreview, GameState, StatusKind } from '../types.ts'
import { previewPathOpportunityAttacks } from '../zoc.ts'
import { computeAttackerDamageMultiplier, computeBackstabPassiveCritBonus, computeBonusIgnoreArmor, computeDefenderIncomingDamageMultiplier, computeOverhealShield, computePaladinCounterBonus, computeShieldWallDefBonus } from '../passives.ts'
import { computeGearSetCombatBonuses } from '../gear-sets.ts'
import { classifyElement, previewElementalCombo } from '../elemental-combos.ts'
import { computeWeatherCombatModifiers } from '../weather.ts'
import { closestFootprintCell } from '../expansion-act2.ts'
import { isEnemyShrouded, mutatorDamageMultiplier, mutatorMeleeDrainBonus } from '../mutators.ts'
import { computeEndlessAttackerDamageMultiplier } from '../endless-roguelite.ts'
import { CRIT_DAMAGE_MULTIPLIER, MAX_COMBAT_CRIT_CHANCE, capOffensiveMultiplier, clamp, computeMitigatedDamage, computeReviveHp, computeScaledSkillHeal, downedHeroAt, getHeroSkill, getUnitByUid, inferBasicAttackElement, isCellInBounds, manhattan, unitAt } from './core.ts'
import { getTacticByUid } from './campaign.ts'
import { elevationDamageMultiplier, computeCoverBonus, computeAttackArc, attackArcModifiers, getPatternCells, findGridPath, effectiveAttackRange, hasLineOfSight, pickBestApproachTile, isIndirectSkill } from './battle-grid.ts'

function previewDamageMath(
  battle: BattleState,
  attacker: BattleUnit | null,
  defender: BattleUnit,
  fromCol: number,
  fromRow: number,
  rawDamage: number,
  ignoreArmor: number,
  canCrit: boolean,
  isSkillDamage = false,
  element: ElementKind | null = null
): {
  normalDmg: number
  critDmg: number
  critChance: number
  highGround: boolean
  elevationDiff: number
  coverBonus: number
  terrainDef: number
  empowered: boolean
  attackArc: AttackArc
  weatherNote: string | null
  weatherDamageMul: number
  weatherCritBonus: number
  hpAfterNormal: number
  hpAfterCrit: number
} {
  let offMul = 1
  let highGround = false
  let elevationDiff = 0
  let coverBonus = 0
  let empowered = false
  let attackArc: AttackArc = 'front'
  let arcCritBonus = 0
  let setIgnoreArmor = 0
  const hitCell = attacker ? closestFootprintCell(fromCol, fromRow, defender) : { col: defender.col, row: defender.row }
  const terrainDef = terrainDefBonus(battle.cells[hitCell.row][hitCell.col].terrain)
  const attackerBond = attacker ? computeUnitBondAssist(battle, attacker, { col: fromCol, row: fromRow }) : null
  const defenderBond = computeUnitBondAssist(battle, defender)
  if (attacker) {
    const aLvl = cellHeightAt(battle, fromCol, fromRow)
    const dLvl = cellHeightAt(battle, hitCell.col, hitCell.row)
    elevationDiff = aLvl - dLvl
    offMul *= elevationDamageMultiplier(aLvl, dLvl)
    highGround = elevationDiff > 0
    coverBonus = hasPhalanxCoverIgnore(battle, attacker, defender, { col: fromCol, row: fromRow })
      ? 0
      : computeCoverBonus(battle, fromCol, fromRow, hitCell.col, hitCell.row, attacker)
    attackArc = computeAttackArc(fromCol, fromRow, hitCell.col, hitCell.row, defender.facing)
    const arcMod = attackArcModifiers(attackArc)
    offMul *= arcMod.dmgMul
    arcCritBonus = arcMod.critBonus + computeBackstabPassiveCritBonus(attacker, attackArc)
    if (attacker.empowerTurns > 0) {
      offMul *= 1.25
      empowered = true
    }
    offMul *= computeAttackerDamageMultiplier(attacker, defender)
    const setCombat = computeGearSetCombatBonuses(attacker, defender, isSkillDamage, attackArc)
    offMul *= setCombat.damageMul
    setIgnoreArmor = setCombat.bonusIgnoreArmor
    offMul *= mutatorDamageMultiplier(battle)
    offMul *= computeEndlessAttackerDamageMultiplier(battle.endlessBlessings, attacker, defender)
    if (attackerBond?.active) offMul *= attackerBond.atkMul
    // Point-blank bow weakness: Archers firing at adjacent foes (dist 1) suffer -28% damage
    if (attacker.heroId === 'archer' && manhattan(fromCol, fromRow, hitCell.col, hitCell.row) === 1) {
      offMul *= 0.72
    }
  }
  const weatherMod = computeWeatherCombatModifiers(battle.weather, element, attackArc)
  offMul *= weatherMod.damageMul
  const dmg = rawDamage * capOffensiveMultiplier(offMul) * computeDefenderIncomingDamageMultiplier(defender, isSkillDamage)
  const totalIgnoreArmor = clamp(ignoreArmor + computeBonusIgnoreArmor(attacker, defender.def) + setIgnoreArmor, 0, 0.75)
  const shieldWallDef = computeShieldWallDefBonus(battle, defender)
  const bondedBaseDef = defender.def * (defenderBond.active ? defenderBond.defMul : 1)
  const effDef = Math.max(0, (bondedBaseDef + shieldWallDef) * (1 - totalIgnoreArmor) + terrainDef + coverBonus)
  const baseDmg = computeMitigatedDamage(dmg, effDef, 4)
  const rangedTallGrass = attacker !== null &&
    manhattan(fromCol, fromRow, hitCell.col, hitCell.row) >= 2 &&
    battle.cells[hitCell.row][hitCell.col].terrain === 'tall_grass'
  const grassCritPenalty = rangedTallGrass ? TALL_GRASS_RANGED_CRIT_REDUCTION : 0
  const effectiveWeatherCrit = canCrit && attacker ? weatherMod.critBonus : 0
  const bondCritBonus = canCrit && attackerBond?.active ? attackerBond.critBonus : 0
  const critChance = canCrit && attacker
    ? clamp(attacker.crit + arcCritBonus + effectiveWeatherCrit + bondCritBonus - grassCritPenalty, 0, MAX_COMBAT_CRIT_CHANCE)
    : 0
  const critRaw = critChance > 0 ? Math.round(baseDmg * CRIT_DAMAGE_MULTIPLIER) : baseDmg
  const normalAfterShield = Math.max(0, baseDmg - defender.shield)
  const critAfterShield = Math.max(0, critRaw - defender.shield)
  const bossPhaseGate = defender.isBoss && (defender.bossPhase ?? 1) < 2 && defender.hp > Math.floor(defender.maxHp * 0.5)
  const phaseFloor = bossPhaseGate ? Math.max(1, Math.floor(defender.maxHp * 0.35)) : 0
  const rawHpAfterNormal = Math.max(0, defender.hp - normalAfterShield)
  const rawHpAfterCrit = Math.max(0, defender.hp - critAfterShield)
  const hpAfterNormal = bossPhaseGate && rawHpAfterNormal <= 0 ? phaseFloor : rawHpAfterNormal
  const hpAfterCrit = bossPhaseGate && rawHpAfterCrit <= 0 ? phaseFloor : rawHpAfterCrit
  return {
    normalDmg: baseDmg,
    critDmg: critRaw,
    critChance,
    highGround,
    elevationDiff,
    coverBonus,
    terrainDef,
    empowered,
    attackArc,
    weatherNote: (weatherMod.damageMul !== 1 || effectiveWeatherCrit > 0) ? weatherMod.note : null,
    weatherDamageMul: weatherMod.damageMul,
    weatherCritBonus: effectiveWeatherCrit,
    hpAfterNormal,
    hpAfterCrit
  }
}

/**
 * Pure deterministic Combat Forecast for hovering or tapping a target tile.
 * Computes projected damage/crit/heal/shield/revive/KO, flanking/backstab arcs, friendly fire warnings,
 * empty-tile skill casts, and compares Strike vs every usable Skill.
 */
export function computeCombatForecast(state: GameState, col: number, row: number): CombatForecast | null {
  const battle = state.battle
  if (!battle || battle.phase !== 'player' || !isCellInBounds(col, row, battle.cols, battle.rows)) return null
  if (battle.units.some(u => u.path.length > 0)) return null
  const hoveredOcc = unitAt(battle, col, row)
  if (hoveredOcc && isEnemyShrouded(battle, hoveredOcc)) return null

  const active = getUnitByUid(battle, battle.activeUnitUid)

  // 1. Tactic Card forecast
  if (battle.armedTacticUid) {
    if (!battle.targetTiles.some(t => t.col === col && t.row === row)) return null
    const owned = getTacticByUid(state.campaign, battle.armedTacticUid)
    const spec = owned ? TACTIC_BY_ID[owned.tacticId] : undefined
    if (!spec) return null
    const affected = getPatternCells(col, row, spec.pattern, battle.cols, battle.rows)
    const lookup = (c: number, r: number): BattleUnit | undefined => {
      const live = unitAt(battle, c, r)
      if (live) return live
      return spec.canRevive ? downedHeroAt(battle, c, r) : undefined
    }
    const tacticCoverSummary = spec.damage > 0
      ? previewCoverDamageOnCells(battle, affected, spec.damage)
      : null
    const primary = lookup(col, row) ?? affected.map(c => lookup(c.col, c.row)).find((u): u is BattleUnit => Boolean(u))
    if (!primary) {
      if (spec.damage > 0 && tacticCoverSummary && tacticCoverSummary.damagedCoverCount > 0) {
        const directCover = tacticCoverSummary.targets.find(t => t.col === col && t.row === row) ?? tacticCoverSummary.targets[0]
        return {
          mode: 'tactic',
          actionName: spec.name,
          skillIndex: null,
          attackerUid: active?.uid ?? null,
          attackerName: active?.name ?? 'Tactic Card',
          attackerHeroId: active?.heroId,
          attackerStars: active?.stars ?? 1,
          targetUid: null,
          targetName: directCover.label,
          targetTeam: 'enemy',
          targetCol: col,
          targetRow: row,
          approachCol: active?.col ?? col,
          approachRow: active?.row ?? row,
          requiresMove: false,
          path: [],
          normalDmg: directCover.damage,
          critDmg: directCover.damage,
          critChance: 0,
          healAmount: 0,
          shieldAmount: 0,
          selfShield: 0,
          status: spec.status,
          highGround: false,
          elevationDiff: 0,
          coverBonus: 0,
          terrainDefBonus: 0,
          empowered: false,
          attackArc: 'front',
          isOffensive: true,
          isRevive: false,
          friendlyFire: false,
          friendlyFireCount: 0,
          emptyTileTarget: false,
          ignoreArmor: 1,
          aoeTargets: tacticCoverSummary.damagedCoverCount,
          targetHpBefore: directCover.hpBefore,
          targetMaxHp: directCover.maxHp,
          targetShieldBefore: 0,
          targetHpAfterNormal: directCover.hpAfter,
          targetHpAfterCrit: directCover.hpAfter,
          lethalNormal: directCover.willShatter,
          lethalCrit: directCover.willShatter,
          coverDamage: tacticCoverSummary.coverDamage,
          willShatterCover: tacticCoverSummary.willShatterCover,
          shatteredCoverCount: tacticCoverSummary.shatteredCoverCount,
          damagedCoverCount: tacticCoverSummary.damagedCoverCount,
          coverHeavyHit: tacticCoverSummary.isHeavyHit,
          coverHits: tacticCoverSummary.targets,
          alternatives: []
        }
      }
      return null
    }
    const aoeSeenUids = new Set<string>()
    for (const c of affected) {
      const u = lookup(c.col, c.row)
      if (!u || aoeSeenUids.has(u.uid)) continue
      if (spec.damage > 0 ? u.team === 'enemy' : u.team === 'ally') {
        aoeSeenUids.add(u.uid)
      }
    }
    const aoeTargets = aoeSeenUids.size

    let normalDmg = 0
    let healAmount = primary.team === 'ally' ? spec.heal : 0
    let hpAfterNormal = primary.hp
    let elementalCombo: ElementalComboPreview | undefined
    let tacticWeatherNote: string | undefined
    let tacticWeatherDamageMul: number | undefined
    const isRevive = Boolean(spec.canRevive && primary.team === 'ally' && isUnitDowned(primary))
    if (isRevive) {
      healAmount = computeReviveHp(primary, spec.reviveHpRatio)
      hpAfterNormal = healAmount
    } else if (spec.damage > 0 && primary.team === 'enemy') {
      const tacticElement = classifyElement(spec)
      const m = previewDamageMath(battle, null, primary, col, row, spec.damage, 0.6, false, true, tacticElement)
      normalDmg = m.normalDmg
      hpAfterNormal = m.hpAfterNormal
      if (m.weatherNote) tacticWeatherNote = m.weatherNote
      if (m.weatherDamageMul !== 1) tacticWeatherDamageMul = m.weatherDamageMul
      if (tacticElement) {
        const combo = previewElementalCombo(battle, tacticElement, primary, col, row)
        if (combo) {
          elementalCombo = combo
          hpAfterNormal = Math.max(0, hpAfterNormal - combo.bonusDamage)
        }
      }
    } else if (spec.heal > 0 && primary.team === 'ally') {
      hpAfterNormal = Math.min(primary.maxHp, primary.hp + spec.heal)
    }

    let displacementPreview: DisplacementPreview | undefined
    if (spec.displacement && primary.alive && primary.team === 'enemy') {
      displacementPreview = resolveDisplacementPreview(battle, active ?? null, primary, spec.displacement)
      if (hpAfterNormal > 0 && displacementPreview.totalBonusDmg > 0) {
        const shieldAfterPrimary = Math.max(0, primary.shield - normalDmg)
        const bonusHpDmg = Math.max(0, displacementPreview.totalBonusDmg - shieldAfterPrimary)
        hpAfterNormal = Math.max(0, hpAfterNormal - bonusHpDmg)
      }
    }
    const tacticOffensive = spec.damage > 0 || Boolean(spec.displacement && primary.team === 'enemy')
    const tacticTotalDmg = normalDmg + (displacementPreview?.totalBonusDmg ?? 0) + (elementalCombo?.bonusDamage ?? 0)
    return {
      mode: 'tactic',
      actionName: spec.name,
      skillIndex: null,
      attackerUid: active?.uid ?? null,
      attackerName: active?.name ?? 'Tactic Card',
      attackerHeroId: active?.heroId,
      attackerStars: active?.stars ?? 1,
      targetUid: primary.uid,
      targetName: primary.name,
      targetTeam: primary.team,
      targetHeroId: primary.heroId,
      targetEnemyId: primary.enemyId,
      targetCol: col,
      targetRow: row,
      approachCol: active?.col ?? col,
      approachRow: active?.row ?? row,
      requiresMove: false,
      path: [],
      normalDmg,
      critDmg: normalDmg,
      critChance: 0,
      healAmount,
      shieldAmount: primary.team === 'ally' ? spec.shield : 0,
      selfShield: 0,
      status: spec.status,
      targetTaunting: primary.tauntTurns > 0,
      highGround: false,
      elevationDiff: 0,
      coverBonus: 0,
      terrainDefBonus: primary.team === 'enemy' ? terrainDefBonus(battle.cells[primary.row][primary.col].terrain) : 0,
      empowered: false,
      attackArc: 'front',
      isOffensive: tacticOffensive,
      isRevive,
      ...(isRevive ? { reviveKoCountdown: primary.koCountdown } : {}),
      friendlyFire: false,
      friendlyFireCount: 0,
      emptyTileTarget: false,
      ignoreArmor: spec.damage > 0 ? 0.6 : 0,
      aoeTargets: Math.max(1, aoeTargets),
      targetHpBefore: primary.hp,
      targetMaxHp: primary.maxHp,
      targetShieldBefore: primary.shield,
      targetHpAfterNormal: hpAfterNormal,
      targetHpAfterCrit: hpAfterNormal,
      lethalNormal: tacticTotalDmg > 0 && hpAfterNormal <= 0,
      lethalCrit: tacticTotalDmg > 0 && hpAfterNormal <= 0,
      ...(displacementPreview ? { displacementPreview } : {}),
      ...(elementalCombo ? { elementalCombo } : {}),
      ...(tacticWeatherNote ? { weatherNote: tacticWeatherNote } : {}),
      ...(tacticWeatherDamageMul !== undefined ? { weatherDamageMul: tacticWeatherDamageMul } : {}),
      ...(tacticCoverSummary && tacticCoverSummary.damagedCoverCount > 0 ? {
        coverDamage: tacticCoverSummary.coverDamage,
        willShatterCover: tacticCoverSummary.willShatterCover,
        shatteredCoverCount: tacticCoverSummary.shatteredCoverCount,
        damagedCoverCount: tacticCoverSummary.damagedCoverCount,
        coverHeavyHit: tacticCoverSummary.isHeavyHit,
        coverHits: tacticCoverSummary.targets
      } : displacementPreview && (displacementPreview.collidedWith === 'barricade' || displacementPreview.collidedWith === 'cracked_pillar') && displacementPreview.collidedCell && displacementPreview.barricadeDmg > 0 ? (() => {
        const dc = previewCoverDamageOnCells(battle, [displacementPreview.collidedCell], displacementPreview.barricadeDmg)
        return dc.damagedCoverCount > 0 ? {
          coverDamage: dc.coverDamage,
          willShatterCover: dc.willShatterCover,
          shatteredCoverCount: dc.shatteredCoverCount,
          damagedCoverCount: dc.damagedCoverCount,
          coverHeavyHit: dc.isHeavyHit,
          coverHits: dc.targets
        } : {}
      })() : {}),
      alternatives: []
    }
  }

  if (!active || active.team !== 'ally' || active.acted || active.stunTurns > 0) return null

  const isDirect = battle.targetTiles.some(t => t.col === col && t.row === row)
  const moveEntry = isDirect ? undefined : battle.moveAttackTiles.find(t => t.col === col && t.row === row)
  if (!isDirect && !moveEntry) return null

  const approachCol = moveEntry ? moveEntry.fromCol : active.col
  const approachRow = moveEntry ? moveEntry.fromRow : active.row
  const requiresMove = Boolean(moveEntry)
  const path = requiresMove ? findGridPath(battle, active, approachCol, approachRow) : []
  const pathOaPreview = requiresMove && path.length > 0
    ? previewPathOpportunityAttacks(battle, active, path)
    : undefined
  const armedIdx = battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0 ? battle.armedSkillIndex : null
  const armedSkill = armedIdx !== null ? getHeroSkill(active, armedIdx) : null
  const canSkillRevive = Boolean(armedSkill?.canRevive)

  const affected = armedSkill ? getPatternCells(col, row, armedSkill.pattern, battle.cols, battle.rows) : [{ col, row }]
  const directLive = unitAt(battle, col, row)
  const directDowned = !directLive && canSkillRevive ? downedHeroAt(battle, col, row) : undefined
  const directUnit = directLive ?? (directDowned && directDowned.team === active.team ? directDowned : undefined)
  const isOffensive = armedSkill ? armedSkill.powerMul > 0 : true
  const isSupportOnly = Boolean(armedSkill && armedSkill.powerMul === 0)
  const isDawnsJudgmentSafe = Boolean(
    armedSkill && armedSkill.canRevive && armedSkill.healAmount > 0 && armedSkill.powerMul > 0 && (!directUnit || directUnit.team !== active.team || isUnitDowned(directUnit))
  )

  const affectedUnits: BattleUnit[] = []
  for (const c of affected) {
    const live = unitAt(battle, c.col, c.row)
    const u = live ?? (canSkillRevive ? downedHeroAt(battle, c.col, c.row) : undefined)
    if (!u) continue
    if (isUnitDowned(u) && u.team !== active.team) continue
    if (isOffensive && u.uid === active.uid && !(col === active.col && row === active.row)) continue
    affectedUnits.push(u)
  }

  const friendlyFireUnits = isOffensive && !isDawnsJudgmentSafe
    ? affectedUnits.filter(u => u.team === active.team && u.alive)
    : []
  const friendlyFireCount = friendlyFireUnits.length
  const friendlyFire = friendlyFireCount > 0

  // Prefer the directly clicked unit; otherwise first affected enemy (or ally if friendly fire / support)
  const primary = directUnit
    ?? affectedUnits.find(u => (isSupportOnly ? u.team === active.team : u.team !== active.team))
    ?? affectedUnits[0]
    ?? null

  const coverRawDmg = isOffensive
    ? (armedSkill ? active.atk * armedSkill.powerMul + armedSkill.flatBonus : active.atk)
    : 0
  const coverOpts = {
    empowered: active.empowerTurns > 0,
    powerMul: armedSkill ? armedSkill.powerMul : 1,
    isCrit: active.crit >= 1
  }
  const skillCoverSummary = isOffensive
    ? previewCoverDamageOnCells(battle, affected, coverRawDmg, coverOpts)
    : null

  // If targeting intact Destructible Cover (Barricade / Cracked Pillar) or hovering an empty ground space:
  if (!primary) {
    if (isOffensive && skillCoverSummary && skillCoverSummary.damagedCoverCount > 0) {
      const directCover = skillCoverSummary.targets.find(t => t.col === col && t.row === row) ?? skillCoverSummary.targets[0]
      const empowered = active.empowerTurns > 0
      return {
        mode: armedSkill ? 'skill' : 'strike',
        actionName: armedSkill ? armedSkill.name : 'Strike',
        skillIndex: armedIdx,
        attackerUid: active.uid,
        attackerName: active.name,
        attackerHeroId: active.heroId,
        attackerStars: active.stars,
        targetUid: null,
        targetName: directCover.label,
        targetTeam: 'enemy',
        targetCol: col,
        targetRow: row,
        approachCol,
        approachRow,
        requiresMove,
        path,
        normalDmg: directCover.damage,
        critDmg: directCover.damage,
        critChance: 0,
        healAmount: 0,
        shieldAmount: 0,
        selfShield: armedSkill && armedSkill.shieldAmount > 0 && armedSkill.pattern !== 'aura' ? armedSkill.shieldAmount : 0,
        status: armedSkill?.status,
        selfStatus: armedSkill?.selfStatus,
        highGround: false,
        elevationDiff: 0,
        coverBonus: 0,
        terrainDefBonus: 0,
        empowered,
        attackArc: 'front',
        isOffensive: true,
        isRevive: false,
        friendlyFire: false,
        friendlyFireCount: 0,
        emptyTileTarget: false,
        ignoreArmor: 1,
        aoeTargets: skillCoverSummary.damagedCoverCount,
        targetHpBefore: directCover.hpBefore,
        targetMaxHp: directCover.maxHp,
        targetShieldBefore: 0,
        targetHpAfterNormal: directCover.hpAfter,
        targetHpAfterCrit: directCover.hpAfter,
        lethalNormal: directCover.willShatter,
        lethalCrit: directCover.willShatter,
        coverDamage: skillCoverSummary.coverDamage,
        willShatterCover: skillCoverSummary.willShatterCover,
        shatteredCoverCount: skillCoverSummary.shatteredCoverCount,
        damagedCoverCount: skillCoverSummary.damagedCoverCount,
        coverHeavyHit: skillCoverSummary.isHeavyHit,
        coverHits: skillCoverSummary.targets,
        ...(pathOaPreview ? { opportunityAttacks: pathOaPreview } : {}),
        alternatives: []
      }
    }
    if (!armedSkill) return null
    const emptySkillElement = isOffensive ? classifyElement(armedSkill) : null
    const emptyCombo = emptySkillElement ? previewElementalCombo(battle, emptySkillElement, null, col, row) : null
    return {
      mode: 'skill',
      actionName: armedSkill.name,
      skillIndex: armedIdx,
      attackerUid: active.uid,
      attackerName: active.name,
      attackerHeroId: active.heroId,
      attackerStars: active.stars,
      targetUid: null,
      targetName: 'Empty Space',
      targetTeam: 'none',
      targetCol: col,
      targetRow: row,
      approachCol,
      approachRow,
      requiresMove: false,
      path: [],
      normalDmg: 0,
      critDmg: 0,
      critChance: 0,
      healAmount: 0,
      shieldAmount: 0,
      selfShield: armedSkill.shieldAmount > 0 && armedSkill.pattern !== 'aura' ? armedSkill.shieldAmount : 0,
      status: armedSkill.status,
      selfStatus: armedSkill.selfStatus,
      highGround: false,
      elevationDiff: 0,
      coverBonus: 0,
      terrainDefBonus: 0,
      empowered: active.empowerTurns > 0,
      attackArc: 'front',
      isOffensive,
      isRevive: false,
      friendlyFire: false,
      friendlyFireCount: 0,
      emptyTileTarget: true,
      ignoreArmor: armedSkill.ignoreArmor,
      aoeTargets: 0,
      targetHpBefore: 0,
      targetMaxHp: 1,
      targetShieldBefore: 0,
      targetHpAfterNormal: 0,
      targetHpAfterCrit: 0,
      lethalNormal: false,
      lethalCrit: false,
      ...(emptyCombo ? { elementalCombo: emptyCombo } : {}),
      alternatives: []
    }
  }

  // Compute primary preview
  let normalDmg = 0
  let critDmg = 0
  let critChance = 0
  let highGround = false
  let elevationDiff = 0
  let coverBonus = 0
  let terrainDef = 0
  let empowered = false
  let attackArc: AttackArc = 'front'
  let ignoreArmor = 0
  let healAmount = 0
  let shieldAmount = 0
  let selfShield = 0
  let status: StatusKind | undefined
  let selfStatus: StatusKind | undefined
  let hpAfterNormal = primary.hp
  let hpAfterCrit = primary.hp
  let elementalCombo: ElementalComboPreview | undefined
  let weatherNote: string | undefined
  let weatherDamageMul: number | undefined
  let weatherCritBonus: number | undefined
  const primaryDowned = isUnitDowned(primary)
  const isRevive = Boolean(armedSkill?.canRevive && primaryDowned && primary.team === active.team)
  const effectiveIsOffensive = isRevive ? false : isOffensive

  if (armedSkill) {
    ignoreArmor = armedSkill.ignoreArmor
    status = armedSkill.status
    selfStatus = armedSkill.selfStatus
    if (isRevive) {
      healAmount = computeReviveHp(primary, armedSkill.reviveHpRatio)
      shieldAmount = armedSkill.shieldAmount
      hpAfterNormal = healAmount
      hpAfterCrit = healAmount
    } else if (armedSkill.target === 'ally' || armedSkill.target === 'self') {
      healAmount = computeScaledSkillHeal(active.atk, armedSkill.healAmount)
      shieldAmount = armedSkill.shieldAmount + computeOverhealShield(active, primary, healAmount, armedSkill.shieldAmount)
      hpAfterNormal = Math.min(primary.maxHp, primary.hp + healAmount)
      hpAfterCrit = hpAfterNormal
    } else {
      selfShield = armedSkill.shieldAmount
      const healsAlly = isDawnsJudgmentSafe && primary.team === active.team
      if (healsAlly) {
        healAmount = computeScaledSkillHeal(active.atk, armedSkill.healAmount)
        shieldAmount = armedSkill.shieldAmount + computeOverhealShield(active, primary, healAmount, armedSkill.shieldAmount)
        hpAfterNormal = Math.min(primary.maxHp, primary.hp + healAmount)
        hpAfterCrit = hpAfterNormal
      } else if (armedSkill.powerMul > 0) {
        ignoreArmor = clamp(armedSkill.ignoreArmor + computeBonusIgnoreArmor(active, primary.def), 0, 0.75)
        const raw = active.atk * armedSkill.powerMul + armedSkill.flatBonus
        const skillElement = classifyElement(armedSkill)
        const m = previewDamageMath(battle, active, primary, approachCol, approachRow, raw, armedSkill.ignoreArmor, true, true, skillElement)
        normalDmg = m.normalDmg
        critDmg = m.critDmg
        critChance = m.critChance
        highGround = m.highGround
        elevationDiff = m.elevationDiff
        coverBonus = m.coverBonus
        terrainDef = m.terrainDef
        empowered = m.empowered
        attackArc = m.attackArc
        if (m.weatherNote) weatherNote = m.weatherNote
        if (m.weatherDamageMul !== 1) weatherDamageMul = m.weatherDamageMul
        if (m.weatherCritBonus > 0) weatherCritBonus = m.weatherCritBonus
        hpAfterNormal = m.hpAfterNormal
        hpAfterCrit = m.hpAfterCrit
        if (skillElement) {
          const combo = previewElementalCombo(battle, skillElement, primary, col, row)
          if (combo) {
            elementalCombo = combo
            hpAfterNormal = Math.max(0, hpAfterNormal - combo.bonusDamage)
            hpAfterCrit = Math.max(0, hpAfterCrit - combo.bonusDamage)
          }
        }
      }
    }
  } else if (primary.team !== active.team) {
    ignoreArmor = clamp(computeBonusIgnoreArmor(active, primary.def), 0, 1)
    const strikeElement = inferBasicAttackElement(active)
    const m = previewDamageMath(battle, active, primary, approachCol, approachRow, active.atk, 0, true, false, strikeElement)
    normalDmg = m.normalDmg
    critDmg = m.critDmg
    critChance = m.critChance
    highGround = m.highGround
    elevationDiff = m.elevationDiff
    coverBonus = m.coverBonus
    terrainDef = m.terrainDef
    empowered = m.empowered
    attackArc = m.attackArc
    if (m.weatherNote) weatherNote = m.weatherNote
    if (m.weatherDamageMul !== 1) weatherDamageMul = m.weatherDamageMul
    if (m.weatherCritBonus > 0) weatherCritBonus = m.weatherCritBonus
    hpAfterNormal = m.hpAfterNormal
    hpAfterCrit = m.hpAfterCrit
  }

  // Pincer / Follow-Up assist preview for adjacent melee strikes & single-target melee skills
  let pincerAssister: BattleUnit | null = null
  let pincerDmg = 0
  let bondPincerBonus = false
  if (
    primary.alive &&
    primary.team !== active.team &&
    (!armedSkill || isPincerMeleeSkill(armedSkill))
  ) {
    const assisters = findPincerAssisters(battle, active, approachCol, approachRow, primary)
    if (assisters.length > 0) {
      pincerAssister = assisters[0]
      pincerDmg = computePincerAssistDamage(battle, pincerAssister, primary, active, {
        attackerCol: approachCol,
        attackerRow: approachRow
      })
      bondPincerBonus = computePincerPairBondMultiplier(battle, active, pincerAssister) > 1
      const normalTotalAfterShield = Math.max(0, normalDmg + pincerDmg - primary.shield) + (elementalCombo?.bonusDamage ?? 0)
      const critTotalAfterShield = Math.max(0, critDmg + pincerDmg - primary.shield) + (elementalCombo?.bonusDamage ?? 0)
      hpAfterNormal = Math.max(0, primary.hp - normalTotalAfterShield)
      hpAfterCrit = Math.max(0, primary.hp - critTotalAfterShield)
    }
  }

  const aoeTargets = affectedUnits.filter(u => {
    if (isSupportOnly || isRevive) return u.team === active.team
    if (isDawnsJudgmentSafe) return u.team !== active.team
    return true
  }).length

  let displacementPreview: DisplacementPreview | undefined
  if (armedSkill?.displacement && primary.alive && !primaryDowned && effectiveIsOffensive) {
    displacementPreview = resolveDisplacementPreview(
      battle,
      active,
      primary,
      armedSkill.displacement,
      { col: approachCol, row: approachRow }
    )
    if (displacementPreview.totalBonusDmg > 0) {
      if (hpAfterNormal > 0) {
        const shieldAfterNormal = Math.max(0, primary.shield - normalDmg - pincerDmg)
        const bonusHpNormal = Math.max(0, displacementPreview.totalBonusDmg - shieldAfterNormal)
        hpAfterNormal = Math.max(0, hpAfterNormal - bonusHpNormal)
      }
      if (hpAfterCrit > 0) {
        const shieldAfterCrit = Math.max(0, primary.shield - critDmg - pincerDmg)
        const bonusHpCrit = Math.max(0, displacementPreview.totalBonusDmg - shieldAfterCrit)
        hpAfterCrit = Math.max(0, hpAfterCrit - bonusHpCrit)
      }
    }
  }

  // Build Strike vs Skill comparison alternatives against this same target
  const alternatives: CombatForecastAlt[] = []
  const keycaps: readonly string[] = ['2', '3', '4']
  const distNow = manhattan(active.col, active.row, primary.col, primary.row)
  const equipInflictsStun = [active.weaponId, active.armorId, active.relicId].some(
    eqId => Boolean(eqId && EQUIPMENT_BY_ID[eqId]?.onHitStatus === 'stun')
  )

  // Basic Strike option (for living enemy targets)
  if (!primaryDowned && primary.team !== active.team) {
    const strikeEffRange = effectiveAttackRange(battle, active.col, active.row, primary.col, primary.row, active.range, active)
    const strikeDirect = distNow >= 1 && distNow <= strikeEffRange && hasLineOfSight(battle, active.col, active.row, primary.col, primary.row, false)
    const strikeApproach = strikeDirect
      ? { col: active.col, row: active.row }
      : (!active.moved ? pickBestApproachTile(battle, active, battle.moveTiles, primary.col, primary.row, active.range, false) : null)
    if (strikeApproach) {
      const m = previewDamageMath(battle, active, primary, strikeApproach.col, strikeApproach.row, active.atk, 0, true, false, inferBasicAttackElement(active))
      const strikeAssisters = findPincerAssisters(battle, active, strikeApproach.col, strikeApproach.row, primary)
      const strikePincerDmg = strikeAssisters.length > 0
        ? computePincerAssistDamage(battle, strikeAssisters[0], primary, active, {
            attackerCol: strikeApproach.col,
            attackerRow: strikeApproach.row
          })
        : 0
      const strikeHpAfter = Math.max(0, primary.hp - Math.max(0, m.normalDmg + strikePincerDmg - primary.shield))
      const strikeDist = manhattan(strikeApproach.col, strikeApproach.row, primary.col, primary.row)
      const strikeRanged = active.range > 1 || strikeDist !== 1
      const strikeLethal = strikeHpAfter <= 0
      const altCanCounter = canCounterAttack(battle, active, primary, m.attackArc, strikeRanged, {
        attackerCol: strikeApproach.col,
        attackerRow: strikeApproach.row,
        incomingLethal: strikeLethal,
        incomingStun: equipInflictsStun
      })
      const strikeHitHp = Math.max(0, m.normalDmg - primary.shield)
      const strikeDrain = active.lifesteal + mutatorMeleeDrainBonus(battle, !strikeRanged)
      const strikeLifesteal = strikeDrain > 0 && strikeHitHp > 0 ? Math.max(2, Math.round(strikeHitHp * strikeDrain)) : 0
      const strikePalBonus = computePaladinCounterBonus(primary, m.attackArc, Math.min(primary.shield, m.normalDmg))
      const altCounter = altCanCounter
        ? computeCounterDamage(battle, primary, active, {
          attackerCol: strikeApproach.col,
          attackerRow: strikeApproach.row,
          attackerHp: Math.min(active.maxHp, active.hp + strikeLifesteal),
          attackerShield: active.shield,
          counterMul: strikePalBonus.counterMul
        })
        : null
      alternatives.push({
        skillIndex: null,
        keycap: '1',
        name: 'Strike',
        normalDmg: m.normalDmg,
        critDmg: m.critDmg,
        critChance: m.critChance,
        healAmount: 0,
        selfShield: 0,
        ...(strikePincerDmg > 0 ? { pincerDmg: strikePincerDmg } : {}),
        lethalNormal: strikeLethal,
        requiresMove: !strikeDirect,
        attackArc: m.attackArc,
        canCounter: altCanCounter,
        counterDmg: altCounter ? altCounter.normalDmg : 0,
        counterLethal: altCounter ? altCounter.lethalToAttacker : false,
        active: armedIdx === null
      })
    }
  }

  // Unlocked, off-cooldown skills that can target this unit (only suggest aligned skills so we don't encourage friendly fire!)
  for (let i = 0; i < 3; i++) {
    const sk = getHeroSkill(active, i)
    if (!sk || active.cooldowns[i] > 0 || sk.target === 'self') continue
    if (primaryDowned) {
      if (!sk.canRevive || primary.team !== active.team) continue
    } else {
      if (sk.target === 'ally' && primary.team !== active.team) continue
      if ((sk.target === 'enemy' || sk.target === 'tile') && primary.team === active.team) continue
    }
    const skIndirect = isIndirectSkill(sk)
    const skEffRange = effectiveAttackRange(battle, active.col, active.row, primary.col, primary.row, sk.range, active)
    const skDirect = distNow >= 1 && distNow <= skEffRange && hasLineOfSight(battle, active.col, active.row, primary.col, primary.row, skIndirect)
    const skApproach = skDirect
      ? { col: active.col, row: active.row }
      : (!active.moved ? pickBestApproachTile(battle, active, battle.moveTiles, primary.col, primary.row, sk.range, skIndirect) : null)
    if (!skApproach) continue
    if (primaryDowned && sk.canRevive) {
      alternatives.push({
        skillIndex: i,
        keycap: keycaps[i] ?? '2',
        name: sk.name,
        normalDmg: 0,
        critDmg: 0,
        critChance: 0,
        healAmount: computeReviveHp(primary, sk.reviveHpRatio),
        selfShield: sk.shieldAmount,
        isRevive: true,
        status: sk.status,
        lethalNormal: false,
        requiresMove: !skDirect,
        attackArc: 'front',
        canCounter: false,
        counterDmg: 0,
        counterLethal: false,
        active: armedIdx === i
      })
    } else if (sk.target === 'ally') {
      alternatives.push({
        skillIndex: i,
        keycap: keycaps[i] ?? '2',
        name: sk.name,
        normalDmg: 0,
        critDmg: 0,
        critChance: 0,
        healAmount: computeScaledSkillHeal(active.atk, sk.healAmount),
        selfShield: sk.shieldAmount + computeOverhealShield(active, primary, computeScaledSkillHeal(active.atk, sk.healAmount), sk.shieldAmount),
        status: sk.status,
        selfStatus: sk.selfStatus,
        lethalNormal: false,
        requiresMove: !skDirect,
        attackArc: 'front',
        canCounter: false,
        counterDmg: 0,
        counterLethal: false,
        active: armedIdx === i
      })
    } else {
      const raw = active.atk * sk.powerMul + sk.flatBonus
      const skElement = classifyElement(sk)
      const m = previewDamageMath(battle, active, primary, skApproach.col, skApproach.row, raw, sk.ignoreArmor, true, true, skElement)
      const skAssisters = isPincerMeleeSkill(sk)
        ? findPincerAssisters(battle, active, skApproach.col, skApproach.row, primary)
        : []
      const skPincerDmg = skAssisters.length > 0
        ? computePincerAssistDamage(battle, skAssisters[0], primary, active, {
            attackerCol: skApproach.col,
            attackerRow: skApproach.row
          })
        : 0
      const skCombo = skElement ? previewElementalCombo(battle, skElement, primary, primary.col, primary.row) : null
      const skDispPreview = sk.displacement
        ? resolveDisplacementPreview(battle, active, primary, sk.displacement, { col: skApproach.col, row: skApproach.row })
        : undefined
      const skHpAfter = Math.max(0, primary.hp - Math.max(0, m.normalDmg + skPincerDmg + (skDispPreview?.totalBonusDmg ?? 0) - primary.shield) - (skCombo?.bonusDamage ?? 0))
      const skLethal = skHpAfter <= 0
      const skPushedOutOfMelee = Boolean(
        skDispPreview && skDispPreview.kind !== 'swap' &&
        manhattan(skApproach.col, skApproach.row, skDispPreview.toCol, skDispPreview.toRow) > 1
      )
      const skRangedOrNonMelee = !isMeleeSkillEligibleForCounter(sk) || skPushedOutOfMelee
      const skCanCounter = canCounterAttack(battle, active, primary, m.attackArc, skRangedOrNonMelee, {
        attackerCol: skApproach.col,
        attackerRow: skApproach.row,
        incomingLethal: skLethal,
        incomingStun: sk.status === 'stun' || skCombo?.extraStatus === 'stun' || Boolean(skDispPreview?.causesStun) || equipInflictsStun
      })
      const skHitHp = Math.max(0, m.normalDmg - primary.shield)
      const skIsMelee = sk.range <= 1 && manhattan(skApproach.col, skApproach.row, primary.col, primary.row) === 1
      const skDrain = active.lifesteal + mutatorMeleeDrainBonus(battle, skIsMelee)
      const skLifesteal = skDrain > 0 && skHitHp > 0 ? Math.max(2, Math.round(skHitHp * skDrain)) : 0
      const skHybridSafe = Boolean(sk.canRevive && sk.healAmount > 0 && sk.powerMul > 0)
      const skSelfHeal = sk.healAmount > 0 && !skHybridSafe && !sk.allyAuraHeal && sk.pattern !== 'aura' ? computeScaledSkillHeal(active.atk, sk.healAmount) : 0
      const skSelfShield = sk.shieldAmount > 0 && sk.pattern !== 'aura' ? sk.shieldAmount : 0
      const skPalBonus = computePaladinCounterBonus(primary, m.attackArc, Math.min(primary.shield, m.normalDmg))
      const skCounter = skCanCounter
        ? computeCounterDamage(battle, primary, active, {
          attackerCol: skApproach.col,
          attackerRow: skApproach.row,
          attackerHp: Math.min(active.maxHp, active.hp + skSelfHeal + skLifesteal),
          attackerShield: active.shield + skSelfShield,
          counterMul: skPalBonus.counterMul
        })
        : null
      alternatives.push({
        skillIndex: i,
        keycap: keycaps[i] ?? '2',
        name: sk.name,
        normalDmg: m.normalDmg,
        critDmg: m.critDmg,
        critChance: m.critChance,
        healAmount: 0,
        selfShield: sk.shieldAmount,
        status: sk.status,
        selfStatus: sk.selfStatus,
        ...(skPincerDmg > 0 ? { pincerDmg: skPincerDmg } : {}),
        lethalNormal: skLethal,
        requiresMove: !skDirect,
        attackArc: m.attackArc,
        canCounter: skCanCounter,
        counterDmg: skCounter ? skCounter.normalDmg : 0,
        counterLethal: skCounter ? skCounter.lethalToAttacker : false,
        active: armedIdx === i
      })
    }
  }

  const bondActionKind: 'attack' | 'skill' | 'heal' | 'guard' = effectiveIsOffensive
    ? (armedSkill ? 'skill' : 'attack')
    : armedSkill && armedSkill.target === 'self' && armedSkill.shieldAmount > 0
      ? 'guard'
      : 'heal'
  const bondCombo = resolveBondedTacticPreview(battle, active, {
    actionKind: bondActionKind,
    target: primary,
    actorCol: approachCol,
    actorRow: approachRow,
    shieldAmount: armedSkill?.shieldAmount ?? 0,
    campaignBonds: state.campaign.heroBonds
  })
  const bondRelayCombo = bondCombo?.relayElement && effectiveIsOffensive && primary.alive
    ? previewElementalCombo(battle, bondCombo.relayElement, primary, primary.col, primary.row)
    : null
  const bondBonusDmg = (bondCombo?.bonusDmg ?? 0) + (bondRelayCombo?.bonusDamage ?? 0)
  if (bondBonusDmg > 0 && effectiveIsOffensive && primary.alive) {
    // Bonded follow-up executes right after primary hit + pincer (before displacement),
    // and elemental combo bonus damage bypasses shield.
    const shieldRemNormal = Math.max(0, primary.shield - normalDmg - pincerDmg)
    const shieldRemCrit = Math.max(0, primary.shield - critDmg - pincerDmg)
    const shred = bondCombo?.shieldShred ?? 0
    const directBondDmg = bondCombo?.bonusDmg ?? 0
    const relayExtraDmg = bondRelayCombo?.bonusDamage ?? 0
    const effBondNormal = Math.max(0, directBondDmg - Math.max(0, shieldRemNormal - shred)) + relayExtraDmg
    const effBondCrit = Math.max(0, directBondDmg - Math.max(0, shieldRemCrit - shred)) + relayExtraDmg
    hpAfterNormal = Math.max(0, hpAfterNormal - effBondNormal)
    hpAfterCrit = Math.max(0, hpAfterCrit - effBondCrit)
  }

  const comboBonusDmg = elementalCombo?.bonusDamage ?? 0
  // Primary frontal melee counter-attack forecast
  const primaryLethalNormal = (normalDmg + pincerDmg + (displacementPreview?.totalBonusDmg ?? 0) + comboBonusDmg + bondBonusDmg) > 0 && hpAfterNormal <= 0
  let canCounter = false
  let counterDmg = 0
  let counterLethal = false
  let counterAvoidReason: CounterAvoidReason = null
  if (effectiveIsOffensive && primary.team !== active.team && primary.alive) {
    const primaryDist = manhattan(approachCol, approachRow, primary.col, primary.row)
    const pushedOutOfMelee = Boolean(
      displacementPreview && displacementPreview.kind !== 'swap' &&
      manhattan(approachCol, approachRow, displacementPreview.toCol, displacementPreview.toRow) > 1
    )
    const isRangedOrSkill = armedSkill
      ? (!isMeleeSkillEligibleForCounter(armedSkill) || pushedOutOfMelee)
      : primaryDist !== 1
    const incomingStun = armedSkill?.status === 'stun' || elementalCombo?.extraStatus === 'stun' || Boolean(displacementPreview?.causesStun) || equipInflictsStun
    const counterOpts = {
      attackerCol: approachCol,
      attackerRow: approachRow,
      incomingLethal: primaryLethalNormal,
      incomingStun
    }
    canCounter = canCounterAttack(battle, active, primary, attackArc, isRangedOrSkill, counterOpts)
    counterAvoidReason = getCounterAvoidReason(battle, active, primary, attackArc, isRangedOrSkill, counterOpts)
    if (canCounter) {
      const primaryHitHp = Math.max(0, normalDmg - primary.shield)
      const primaryIsMelee = armedSkill
        ? (armedSkill.range <= 1 && primaryDist === 1)
        : (active.range <= 1 && primaryDist === 1)
      const primaryDrain = active.lifesteal + mutatorMeleeDrainBonus(battle, primaryIsMelee)
      const primaryLifesteal = primaryDrain > 0 && primaryHitHp > 0
        ? Math.max(2, Math.round(primaryHitHp * primaryDrain))
        : 0
      const primaryHybridSafe = Boolean(armedSkill && armedSkill.canRevive && armedSkill.healAmount > 0 && armedSkill.powerMul > 0)
      const primarySelfHeal = armedSkill && armedSkill.healAmount > 0 && !primaryHybridSafe && !armedSkill.allyAuraHeal && armedSkill.pattern !== 'aura'
        && armedSkill.target !== 'ally' && armedSkill.target !== 'self'
        ? computeScaledSkillHeal(active.atk, armedSkill.healAmount)
        : 0
      const primaryPalBonus = computePaladinCounterBonus(primary, attackArc, Math.min(primary.shield, normalDmg))
      const cCalc = computeCounterDamage(battle, primary, active, {
        attackerCol: approachCol,
        attackerRow: approachRow,
        attackerHp: Math.min(active.maxHp, active.hp + primarySelfHeal + primaryLifesteal),
        attackerShield: active.shield + selfShield,
        counterMul: primaryPalBonus.counterMul
      })
      counterDmg = cCalc.normalDmg
      counterLethal = cCalc.lethalToAttacker
    }
  }

  return {
    mode: armedSkill ? 'skill' : 'strike',
    actionName: armedSkill ? armedSkill.name : 'Strike',
    skillIndex: armedIdx,
    attackerUid: active.uid,
    attackerName: active.name,
    attackerHeroId: active.heroId,
    attackerStars: active.stars,
    targetUid: primary.uid,
    targetName: primary.name,
    targetTeam: primary.team,
    targetHeroId: primary.heroId,
    targetEnemyId: primary.enemyId,
    targetCol: col,
    targetRow: row,
    approachCol,
    approachRow,
    requiresMove,
    path,
    normalDmg,
    critDmg,
    critChance,
    healAmount,
    shieldAmount,
    selfShield,
    status,
    selfStatus,
    targetTaunting: primary.tauntTurns > 0,
    highGround,
    elevationDiff,
    coverBonus,
    terrainDefBonus: terrainDef,
    empowered,
    attackArc,
    isOffensive: effectiveIsOffensive,
    isRevive,
    ...(isRevive ? { reviveKoCountdown: primary.koCountdown } : {}),
    friendlyFire,
    friendlyFireCount,
    emptyTileTarget: false,
    ignoreArmor,
    aoeTargets: Math.max(1, aoeTargets),
    targetHpBefore: primary.hp,
    targetMaxHp: primary.maxHp,
    targetShieldBefore: primary.shield,
    targetHpAfterNormal: hpAfterNormal,
    targetHpAfterCrit: hpAfterCrit,
    lethalNormal: primaryLethalNormal,
    lethalCrit: (critDmg + pincerDmg + (displacementPreview?.totalBonusDmg ?? 0) + comboBonusDmg + bondBonusDmg) > 0 && hpAfterCrit <= 0,
    ...(pincerAssister ? {
      pincerAssisterUid: pincerAssister.uid,
      pincerAssisterName: pincerAssister.name,
      pincerDmg,
      pincerFromCol: pincerAssister.col,
      pincerFromRow: pincerAssister.row
    } : {}),
    canCounter,
    counterDmg,
    counterLethal,
    counterAvoidReason,
    ...(pathOaPreview ? { opportunityAttacks: pathOaPreview } : {}),
    ...(displacementPreview ? { displacementPreview } : {}),
    ...(elementalCombo ? { elementalCombo } : {}),
    ...(weatherNote ? { weatherNote } : {}),
    ...(weatherDamageMul !== undefined ? { weatherDamageMul } : {}),
    ...(weatherCritBonus !== undefined ? { weatherCritBonus } : {}),
    ...(skillCoverSummary && skillCoverSummary.damagedCoverCount > 0 ? {
      coverDamage: skillCoverSummary.coverDamage,
      willShatterCover: skillCoverSummary.willShatterCover,
      shatteredCoverCount: skillCoverSummary.shatteredCoverCount,
      damagedCoverCount: skillCoverSummary.damagedCoverCount,
      coverHeavyHit: skillCoverSummary.isHeavyHit,
      coverHits: skillCoverSummary.targets
    } : displacementPreview && (displacementPreview.collidedWith === 'barricade' || displacementPreview.collidedWith === 'cracked_pillar') && displacementPreview.collidedCell && displacementPreview.barricadeDmg > 0 ? (() => {
      const dc = previewCoverDamageOnCells(battle, [displacementPreview.collidedCell], displacementPreview.barricadeDmg)
      return dc.damagedCoverCount > 0 ? {
        coverDamage: dc.coverDamage,
        willShatterCover: dc.willShatterCover,
        shatteredCoverCount: dc.shatteredCoverCount,
        damagedCoverCount: dc.damagedCoverCount,
        coverHeavyHit: dc.isHeavyHit,
        coverHits: dc.targets
      } : {}
    })() : {}),
    ...(() => {
      const activeBond = computeUnitBondAssist(battle, active, { col: approachCol, row: approachRow })
      if (!activeBond.active || activeBond.highestRank === 0) {
        return bondPincerBonus ? { bondPincerBonus: true } : {}
      }
      return {
        bondAssistRank: activeBond.highestRank,
        bondAssistAtkPct: Math.round((activeBond.atkMul - 1) * 100),
        ...(activeBond.critBonus > 0 ? { bondAssistCritPct: Math.round(activeBond.critBonus * 100) } : {}),
        ...(activeBond.partners[0] ? { bondAssistPartnerName: activeBond.partners[0].name } : {}),
        ...(bondPincerBonus ? { bondPincerBonus: true } : {})
      }
    })(),
    ...(bondCombo ? { bondCombo } : {}),
    alternatives
  }
}
