import { CHAPTERS, CHAPTER_BY_ID, EQUIPMENT_BY_ID, HERO_MERGE_GOLD_COST, HERO_SPECS, MERGE_COPIES_REQUIRED, PLAYABLE_CHAPTERS, RARITY_META, TACTIC_BY_ID } from '../data.ts'
import { canHeroEquipItem } from '../equip-families.ts'
import { computeUpgradedEquipStats, getUpgradedEquipSalvageYield } from '../gear-upgrade.ts'
import { getHeroSalvageShards } from '../forge.ts'
import { isMainStoryStage } from '../progression-unlocks.ts'
import { getEquipmentJumpBonus } from '../passives.ts'
import { computeGearSetStatBonuses, getUnitActiveGearSets } from '../gear-sets.ts'
import { XP_MERGE_TRANSFER_RATIO, grantHeroXp, levelStatBonuses, normalizeHeroLevel, normalizeHeroXp, totalXpForLevel } from '../leveling.ts'
import { executeBulkSalvageCommonDupes } from '../inventory-ops.ts'
import type { BulkSalvageResult } from '../inventory-ops.ts'
import { DEFAULT_BATTLE_SPEED } from '../auto-battle.ts'
import type { CampaignState, ChapterSpec, EquipSlot, EquipmentSpec, GameState, HeroClassId, OwnedEquipCard, OwnedHeroCard, OwnedTacticCard } from '../types.ts'
import {
  getHeroSubSpecById,
  getHeroTier4SpecById,
  isValidSubSpecForHero,
  isValidTier4SpecForHero
} from '../sub-specializations.ts'
import { clamp, computeCardValue, rarityRank, allocUid } from './core.ts'

export interface ComputedHeroStats {
  readonly maxHp: number
  readonly atk: number
  readonly def: number
  readonly speed: number
  readonly move: number
  readonly jump: number
  readonly range: number
  readonly crit: number
  readonly lifesteal: number
  readonly shieldStart: number
  readonly powerScore: number
}

export function isStageCleared(campaign: CampaignState, stageId: string): boolean {
  return campaign.clearedStageIds.includes(stageId)
}

export function isStageUnlocked(campaign: CampaignState, stageOrId: string | ChapterSpec): boolean {
  const stage = typeof stageOrId === 'string' ? CHAPTER_BY_ID[stageOrId] : stageOrId
  if (!stage || stage.comingSoon) return false
  if (stage.requires.length === 0) return true
  if (stage.unlockMode === 'any') {
    return stage.requires.some(reqId => isStageCleared(campaign, reqId))
  }
  return stage.requires.every(reqId => isStageCleared(campaign, reqId))
}

export function isEndlessUnlocked(campaign: CampaignState): boolean {
  return PLAYABLE_CHAPTERS.some(ch => ch.unlocksEndless && isStageCleared(campaign, ch.id))
}

export function getStageUnlockHint(stage: ChapterSpec): string {
  if (stage.comingSoon) return stage.soonNote ?? 'Coming Soon...'
  if (stage.requires.length === 0) return 'Available'
  const names = stage.requires.map(id => CHAPTER_BY_ID[id]?.title ?? id)
  if (names.length === 1) return `Clear ${names[0]} to unlock`
  const joiner = stage.unlockMode === 'any' ? ' or ' : ' and '
  return `Clear ${names.join(joiner)} to unlock`
}

export function getNextRecommendedStage(campaign: CampaignState): ChapterSpec {
  const unlockedUnclear = PLAYABLE_CHAPTERS.filter(ch => isStageUnlocked(campaign, ch) && !isStageCleared(campaign, ch.id))
  const mainStoryNext = unlockedUnclear.find(ch => isMainStoryStage(ch))
  if (mainStoryNext) return mainStoryNext
  const storyNext = unlockedUnclear.find(ch => ch.kind === 'story' || ch.kind === 'boss')
  if (storyNext) return storyNext
  if (unlockedUnclear.length > 0) return unlockedUnclear[0]
  return PLAYABLE_CHAPTERS[PLAYABLE_CHAPTERS.length - 1]
}

export function computeSquadPower(campaign: CampaignState): number {
  let total = 0
  for (const uid of campaign.squadUids) {
    const hero = getHeroByUid(campaign, uid)
    if (hero) total += computeHeroStats(campaign, hero).powerScore
  }
  return total
}

export function maxSquadSize(campaign: CampaignState): number {
  const slot4Cleared = CHAPTERS.some(ch => ch.unlocksSlot4 && isStageCleared(campaign, ch.id))
  return slot4Cleared || campaign.chaptersCleared >= 3 ? 4 : 3
}

export function getEquipmentByUid(campaign: CampaignState, uid: string | null): OwnedEquipCard | undefined {
  if (!uid) return undefined
  return campaign.equipment.find(e => e.uid === uid)
}

export function getHeroByUid(campaign: CampaignState, uid: string | null): OwnedHeroCard | undefined {
  if (!uid) return undefined
  return campaign.heroes.find(h => h.uid === uid)
}

export function getTacticByUid(campaign: CampaignState, uid: string | null): OwnedTacticCard | undefined {
  if (!uid) return undefined
  return campaign.tactics.find(t => t.uid === uid)
}

export function findEquipOwner(campaign: CampaignState, equipUid: string): OwnedHeroCard | undefined {
  return campaign.heroes.find(
    h => h.weaponUid === equipUid || h.armorUid === equipUid || h.relicUid === equipUid
  )
}

export function computeHeroStats(campaign: CampaignState, hero: OwnedHeroCard): ComputedHeroStats {
  const spec = HERO_SPECS[hero.heroId]
  const hpMul = hero.stars === 4 ? 1.72 : hero.stars === 3 ? 1.45 : hero.stars === 2 ? 1.22 : 1.0
  const atkMul = hero.stars === 4 ? 1.60 : hero.stars === 3 ? 1.38 : hero.stars === 2 ? 1.18 : 1.0
  const defBonus = hero.stars === 4 ? 5 : hero.stars === 3 ? 3 : hero.stars === 2 ? 1 : 0
  const lvlBonus = levelStatBonuses(hero.heroId, hero.level ?? 1)

  let maxHp = Math.round(spec.maxHp * hpMul) + lvlBonus.hp
  let atk = Math.round(spec.atk * atkMul) + lvlBonus.atk
  let def = spec.def + defBonus + lvlBonus.def
  let speed = spec.speed + (hero.stars >= 4 ? 2 : hero.stars >= 2 ? 1 : 0) + lvlBonus.speed
  let move = spec.move
  let jump = spec.jump
  let range = spec.range
  let crit = spec.crit + lvlBonus.crit
  let lifesteal = 0
  let shieldStart = 0

  const subSpec = hero.stars >= 3 && isValidSubSpecForHero(hero.heroId, hero.subSpecId)
    ? getHeroSubSpecById(hero.subSpecId)
    : null
  if (subSpec) {
    maxHp += subSpec.bonuses.hp ?? 0
    atk += subSpec.bonuses.atk ?? 0
    def += subSpec.bonuses.def ?? 0
    speed += subSpec.bonuses.speed ?? 0
    move += subSpec.bonuses.move ?? 0
    range += subSpec.bonuses.range ?? 0
    crit += subSpec.bonuses.crit ?? 0
    lifesteal += subSpec.bonuses.lifesteal ?? 0
  }

  const tier4Spec = hero.stars >= 4 && subSpec && isValidTier4SpecForHero(hero.heroId, subSpec.id, hero.tier4SpecId)
    ? getHeroTier4SpecById(hero.tier4SpecId)
    : null
  if (tier4Spec) {
    maxHp += tier4Spec.bonuses.hp ?? 0
    atk += tier4Spec.bonuses.atk ?? 0
    def += tier4Spec.bonuses.def ?? 0
    speed += tier4Spec.bonuses.speed ?? 0
    move += tier4Spec.bonuses.move ?? 0
    range += tier4Spec.bonuses.range ?? 0
    crit += tier4Spec.bonuses.crit ?? 0
    lifesteal += tier4Spec.bonuses.lifesteal ?? 0
  }

  const weaponOwned = getEquipmentByUid(campaign, hero.weaponUid)
  const armorOwned = getEquipmentByUid(campaign, hero.armorUid)
  const relicOwned = getEquipmentByUid(campaign, hero.relicUid)
  for (const owned of [weaponOwned, armorOwned, relicOwned]) {
    if (!owned) continue
    const item = EQUIPMENT_BY_ID[owned.equipId]
    if (!item) continue
    const up = computeUpgradedEquipStats(item, owned.upgradeLevel)
    maxHp += up.hp
    atk += up.atk
    def += up.def
    speed += up.speed
    move += up.move
    jump += up.jump + getEquipmentJumpBonus(item.id)
    range += up.range
    crit += up.crit
    lifesteal += up.lifesteal
    shieldStart += up.shieldStart
  }

  const setBonus = computeGearSetStatBonuses(
    weaponOwned?.equipId,
    armorOwned?.equipId,
    relicOwned?.equipId
  )
  maxHp += setBonus.hp
  atk += setBonus.atk
  def += setBonus.def
  speed += setBonus.speed
  move += setBonus.move
  crit += setBonus.crit
  lifesteal += setBonus.lifesteal
  shieldStart += setBonus.shieldStart

  crit = clamp(crit, 0, 0.65)
  lifesteal = clamp(lifesteal, 0, 0.45)
  speed = clamp(speed, 4, 20)
  move = clamp(move, 2, 6)
  jump = clamp(jump, 1, 4)
  range = clamp(range, 1, 5)
  const powerScore = Math.round(maxHp * 0.6 + atk * 3.2 + def * 2.5 + speed * 4 + move * 6 + range * 5 + crit * 40 + hero.stars * 25)
  return { maxHp, atk, def, speed, move, jump, range, crit, lifesteal, shieldStart, powerScore }
}

export function computeDeckValue(campaign: CampaignState): number {
  let total = 0
  for (const h of campaign.heroes) {
    const spec = HERO_SPECS[h.heroId]
    total += computeCardValue(spec.rarity, h.stars)
  }
  for (const e of campaign.equipment) {
    const spec = EQUIPMENT_BY_ID[e.equipId]
    if (spec) total += computeCardValue(spec.rarity)
  }
  for (const t of campaign.tactics) {
    const spec = TACTIC_BY_ID[t.tacticId]
    if (spec) total += computeCardValue(spec.rarity)
  }
  return total
}

export function getMergeCandidates(campaign: CampaignState, heroUid: string): OwnedHeroCard[] {
  const target = getHeroByUid(campaign, heroUid)
  if (!target || target.stars >= 4) return []
  // 3★ → 4★ evolution requires the hero to have locked a Tier-3 branch first,
  // and only accepts fodder copies of the EXACT same Tier-3 branch.
  if (target.stars === 3 && !isValidSubSpecForHero(target.heroId, target.subSpecId)) {
    return [target]
  }
  // Locked copies cannot be consumed as fodder, while a locked target hero can still ascend.
  const matching = campaign.heroes.filter(
    h =>
      h.heroId === target.heroId &&
      h.stars === target.stars &&
      h.uid !== target.uid &&
      !h.locked &&
      (target.stars < 3 || h.subSpecId === target.subSpecId)
  )
  // Prefer sacrificing non-squad, unequipped copies first
  matching.sort((a, b) => {
    const aSquad = campaign.squadUids.includes(a.uid) ? 1 : 0
    const bSquad = campaign.squadUids.includes(b.uid) ? 1 : 0
    if (aSquad !== bSquad) return aSquad - bSquad
    const aGear = (a.weaponUid ? 1 : 0) + (a.armorUid ? 1 : 0) + (a.relicUid ? 1 : 0)
    const bGear = (b.weaponUid ? 1 : 0) + (b.armorUid ? 1 : 0) + (b.relicUid ? 1 : 0)
    return aGear - bGear
  })
  return [target, ...matching]
}

export function canMergeHero(campaign: CampaignState, heroUid: string): boolean {
  const target = getHeroByUid(campaign, heroUid)
  if (!target || target.stars === 4) return false
  if (target.stars === 3 && !isValidSubSpecForHero(target.heroId, target.subSpecId)) return false
  const required = MERGE_COPIES_REQUIRED[target.stars]
  const goldCost = HERO_MERGE_GOLD_COST[target.stars]
  return campaign.gold >= goldCost && getMergeCandidates(campaign, heroUid).length >= required
}

export function mergeHero(state: GameState, heroUid: string): boolean {
  const { campaign } = state
  const target = getHeroByUid(campaign, heroUid)
  if (!target || target.stars === 4) return false
  if (target.stars === 3 && !isValidSubSpecForHero(target.heroId, target.subSpecId)) return false
  const required = MERGE_COPIES_REQUIRED[target.stars]
  const goldCost = HERO_MERGE_GOLD_COST[target.stars]
  if (campaign.gold < goldCost) return false
  const candidates = getMergeCandidates(campaign, heroUid)
  if (candidates.length < required) return false
  campaign.gold -= goldCost

  const sacrifices = candidates.slice(1, required)
  const sacrificeSet = new Set(sacrifices.map(s => s.uid))

  // Preserve the highest level & XP across all merged copies, plus +25% bonus XP from consumed copies
  const allMerged = [target, ...sacrifices]
  let bestCopy = target
  let bestTotalXp = totalXpForLevel(target.level, target.xp)
  for (const copy of sacrifices) {
    const copyTotal = totalXpForLevel(copy.level, copy.xp)
    if (copyTotal > bestTotalXp) {
      bestTotalXp = copyTotal
      bestCopy = copy
    }
  }
  const baseLevel = normalizeHeroLevel(bestCopy.level)
  const baseXp = normalizeHeroXp(baseLevel, bestCopy.xp)
  let consumedXp = 0
  for (const copy of allMerged) {
    if (copy === bestCopy) continue
    consumedXp += totalXpForLevel(copy.level, copy.xp)
  }
  const mergeBonusXp = Math.floor(consumedXp * XP_MERGE_TRANSFER_RATIO)
  target.level = baseLevel
  target.xp = baseXp
  if (mergeBonusXp > 0) {
    grantHeroXp(target, mergeBonusXp)
  }

  // Remove sacrificed copies (their equipment automatically stays in campaign.equipment, unequipped)
  campaign.heroes = campaign.heroes.filter(h => !sacrificeSet.has(h.uid))
  campaign.squadUids = campaign.squadUids.filter(uid => !sacrificeSet.has(uid))
  if (campaign.selectedCampHeroUid && sacrificeSet.has(campaign.selectedCampHeroUid)) {
    campaign.selectedCampHeroUid = target.uid
  }

  // Upgrade star tier:
  // - 1★ → 2★: unlocks Skill 2
  // - 2★ → 3★: unlocks 1st permanent class split (subSpecId chosen in Camp)
  // - 3★ → 4★: unlocks 2nd permanent capstone split (tier4SpecId chosen in Camp)
  target.stars = target.stars === 1 ? 2 : target.stars === 2 ? 3 : 4
  if (target.stars === 3) {
    delete target.subSpecId
    delete target.tier4SpecId
  } else if (target.stars === 4) {
    delete target.tier4SpecId
  }
  const hasSameClassInSquad = campaign.squadUids.some(
    uid => getHeroByUid(campaign, uid)?.heroId === target.heroId
  )
  if (
    !campaign.squadUids.includes(target.uid) &&
    !hasSameClassInSquad &&
    campaign.squadUids.length < maxSquadSize(campaign)
  ) {
    campaign.squadUids.push(target.uid)
  }
  state.sounds.push({ kind: 'merge' })
  return true
}

export function equipItem(state: GameState, heroUid: string, equipUid: string): boolean {
  const { campaign } = state
  const hero = getHeroByUid(campaign, heroUid)
  const item = getEquipmentByUid(campaign, equipUid)
  if (!hero || !item) return false
  if (!canHeroEquipItem(hero.heroId, item.equipId)) return false

  // Remove from previous owner if equipped elsewhere
  const prevOwner = findEquipOwner(campaign, equipUid)
  if (prevOwner) {
    if (prevOwner.weaponUid === equipUid) prevOwner.weaponUid = null
    if (prevOwner.armorUid === equipUid) prevOwner.armorUid = null
    if (prevOwner.relicUid === equipUid) prevOwner.relicUid = null
  }

  if (item.slot === 'weapon') hero.weaponUid = item.uid
  else if (item.slot === 'armor') hero.armorUid = item.uid
  else hero.relicUid = item.uid

  state.sounds.push({ kind: 'equip' })
  return true
}

export function unequipItem(state: GameState, heroUid: string, slot: EquipSlot): boolean {
  const hero = getHeroByUid(state.campaign, heroUid)
  if (!hero) return false
  if (slot === 'weapon' && hero.weaponUid) { hero.weaponUid = null; state.sounds.push({ kind: 'card' }); return true }
  if (slot === 'armor' && hero.armorUid) { hero.armorUid = null; state.sounds.push({ kind: 'card' }); return true }
  if (slot === 'relic' && hero.relicUid) { hero.relicUid = null; state.sounds.push({ kind: 'card' }); return true }
  return false
}

/** Archetype-aware equipment fit score used by Best Fit auto-equip. */
export function scoreEquipmentForHero(
  heroId: HeroClassId,
  spec: EquipmentSpec,
  upgradeLevel = 0
): number {
  const up = computeUpgradedEquipStats(spec, upgradeLevel)
  const rankBonus = rarityRank(spec.rarity) * 0.5
  if (heroId === 'knight' || heroId === 'paladin' || heroId === 'champion') {
    return (
      up.hp * 1.15 +
      up.def * 4.5 +
      up.shieldStart * 1.6 +
      up.atk * 3.0 +
      up.speed * 2.4 +
      up.move * 18 +
      up.range * 22 +
      up.crit * 70 +
      up.lifesteal * 160 +
      rankBonus
    )
  }
  if (heroId === 'archer' || heroId === 'rogue') {
    return (
      up.atk * 4.2 +
      up.crit * 140 +
      up.speed * 3.6 +
      up.move * 18 +
      up.range * 24 +
      up.hp * 0.65 +
      up.def * 2.0 +
      up.shieldStart * 0.9 +
      up.lifesteal * 110 +
      rankBonus
    )
  }
  return (
    up.atk * 4.0 +
    up.speed * 3.4 +
    up.shieldStart * 1.5 +
    up.crit * 100 +
    up.hp * 0.95 +
    up.def * 2.5 +
    up.move * 15 +
    up.range * 24 +
    up.lifesteal * 90 +
    rankBonus
  )
}

function scoreLoadoutForHero(
  campaign: CampaignState,
  hero: OwnedHeroCard,
  weapon: OwnedEquipCard | null,
  armor: OwnedEquipCard | null,
  relic: OwnedEquipCard | null
): number {
  const virtualHero: OwnedHeroCard = {
    ...hero,
    weaponUid: weapon ? weapon.uid : null,
    armorUid: armor ? armor.uid : null,
    relicUid: relic ? relic.uid : null
  }
  const stats = computeHeroStats(campaign, virtualHero)
  let score = stats.powerScore
  if (hero.heroId === 'knight' || hero.heroId === 'paladin' || hero.heroId === 'champion') {
    score +=
      stats.maxHp * 0.55 +
      stats.def * 2.0 +
      stats.shieldStart * 1.6 +
      stats.lifesteal * 160 +
      stats.crit * 30 +
      stats.move * 12 +
      stats.range * 17
  } else if (hero.heroId === 'archer' || hero.heroId === 'rogue') {
    score +=
      stats.atk * 1.0 +
      stats.crit * 100 +
      stats.shieldStart * 0.9 +
      stats.lifesteal * 110 +
      stats.move * 12 +
      stats.range * 19
  } else {
    score +=
      stats.atk * 0.8 +
      stats.maxHp * 0.35 +
      stats.shieldStart * 1.5 +
      stats.crit * 60 +
      stats.lifesteal * 90 +
      stats.move * 9 +
      stats.range * 19
  }

  for (const item of [weapon, armor, relic]) {
    if (!item) continue
    const spec = EQUIPMENT_BY_ID[item.equipId]
    if (spec) score += rarityRank(spec.rarity) * 0.5
  }
  score += stats.jump * 4

  const activeSets = getUnitActiveGearSets({
    weaponId: weapon?.equipId,
    armorId: armor?.equipId,
    relicId: relic?.equipId
  })
  for (const s of activeSets) {
    const rule = s.spec.combatRule
    if (rule.skillDamageMul && rule.skillDamageMul > 1) {
      score += (rule.skillDamageMul - 1) * 180
    }
    if (rule.skillIgnoreArmorBonus && rule.skillIgnoreArmorBonus > 0) {
      score += rule.skillIgnoreArmorBonus * 120
    }
    if (rule.vsSlowOrStunDamageMul && rule.vsSlowOrStunDamageMul > 1) {
      score += (rule.vsSlowOrStunDamageMul - 1) * 140
    }
    if (rule.flankOrBackDamageMul && rule.flankOrBackDamageMul > 1) {
      score += (rule.flankOrBackDamageMul - 1) * 160
    }
    if (rule.vsPoisonOrBurnDamageMul && rule.vsPoisonOrBurnDamageMul > 1) {
      score += (rule.vsPoisonOrBurnDamageMul - 1) * 140
    }
  }
  return score
}

/**
 * Find the best unequipped equipment upgrades for `heroUid` across weapon, armor, and relic slots.
 * Strictly ignores items equipped by any other hero, evaluates 2-piece gear set synergies across
 * slot combinations, and never breaks an active 2-piece set for a net loadout downgrade.
 */
export function findBestFitUpgrades(campaign: CampaignState, heroUid: string): OwnedEquipCard[] {
  const hero = getHeroByUid(campaign, heroUid)
  if (!hero) return []

  const ownedByOther = new Set<string>()
  for (const h of campaign.heroes) {
    if (h.uid === hero.uid) continue
    if (h.weaponUid) ownedByOther.add(h.weaponUid)
    if (h.armorUid) ownedByOther.add(h.armorUid)
    if (h.relicUid) ownedByOther.add(h.relicUid)
  }

  const slots: readonly EquipSlot[] = ['weapon', 'armor', 'relic']
  const currentBySlot: [OwnedEquipCard | null, OwnedEquipCard | null, OwnedEquipCard | null] = [null, null, null]
  const candidatesBySlot: [Array<OwnedEquipCard | null>, Array<OwnedEquipCard | null>, Array<OwnedEquipCard | null>] = [[], [], []]

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]
    const currentUid = slot === 'weapon' ? hero.weaponUid : slot === 'armor' ? hero.armorUid : hero.relicUid
    const currentRaw = getEquipmentByUid(campaign, currentUid)
    const currentValid =
      currentRaw && canHeroEquipItem(hero.heroId, currentRaw.equipId) && EQUIPMENT_BY_ID[currentRaw.equipId]
        ? currentRaw
        : null
    currentBySlot[i] = currentValid

    const scoredUnequipped: Array<{ item: OwnedEquipCard; spec: EquipmentSpec; score: number }> = []
    for (const item of campaign.equipment) {
      if (item.slot !== slot) continue
      if (item.uid === currentValid?.uid || ownedByOther.has(item.uid)) continue
      if (!canHeroEquipItem(hero.heroId, item.equipId)) continue
      const spec = EQUIPMENT_BY_ID[item.equipId]
      if (!spec) continue
      scoredUnequipped.push({
        item,
        spec,
        score: scoreEquipmentForHero(hero.heroId, spec, item.upgradeLevel ?? 0)
      })
    }
    scoredUnequipped.sort((a, b) => b.score - a.score)

    const cands: Array<OwnedEquipCard | null> = [currentValid]
    const seenUids = new Set<string>()
    if (currentValid) seenUids.add(currentValid.uid)
    // Include top 3 individual items per slot
    for (const entry of scoredUnequipped.slice(0, 3)) {
      if (!seenUids.has(entry.item.uid)) {
        seenUids.add(entry.item.uid)
        cands.push(entry.item)
      }
    }
    // Also include the highest-scoring unequipped item per gear set to preserve/complete 2pc sets
    const seenSets = new Set<string>()
    for (const entry of scoredUnequipped) {
      const setId = entry.spec.setId
      if (!setId || seenSets.has(setId)) continue
      seenSets.add(setId)
      if (!seenUids.has(entry.item.uid)) {
        seenUids.add(entry.item.uid)
        cands.push(entry.item)
      }
    }
    candidatesBySlot[i] = cands
  }

  const [curW, curA, curR] = currentBySlot
  const baselineScore = scoreLoadoutForHero(campaign, hero, curW, curA, curR)
  let bestScore = baselineScore
  let bestCombo: [OwnedEquipCard | null, OwnedEquipCard | null, OwnedEquipCard | null] = [curW, curA, curR]
  let bestSwaps = 0

  for (const w of candidatesBySlot[0]) {
    for (const a of candidatesBySlot[1]) {
      for (const r of candidatesBySlot[2]) {
        const swaps = (w !== curW ? 1 : 0) + (a !== curA ? 1 : 0) + (r !== curR ? 1 : 0)
        if (swaps === 0) continue
        const score = scoreLoadoutForHero(campaign, hero, w, a, r)
        if (
          score > bestScore + 1e-6 ||
          (bestSwaps > 0 && Math.abs(score - bestScore) <= 1e-6 && swaps < bestSwaps)
        ) {
          bestScore = score
          bestCombo = [w, a, r]
          bestSwaps = swaps
        }
      }
    }
  }

  if (bestScore <= baselineScore + 1e-6) return []

  const upgrades: OwnedEquipCard[] = []
  for (let i = 0; i < 3; i++) {
    const chosen = bestCombo[i]
    if (chosen && chosen.uid !== currentBySlot[i]?.uid) {
      upgrades.push(chosen)
    }
  }
  return upgrades
}

/**
 * Auto-equip the best available unequipped gear onto `heroUid` without taking items from other heroes.
 * Returns the list of newly equipped items (empty if already wearing the best unequipped gear).
 */
export function autoEquipBestFit(state: GameState, heroUid: string): OwnedEquipCard[] {
  const hero = getHeroByUid(state.campaign, heroUid)
  if (!hero) return []
  const upgrades = findBestFitUpgrades(state.campaign, heroUid)
  if (upgrades.length === 0) return []

  for (const item of upgrades) {
    if (item.slot === 'weapon') hero.weaponUid = item.uid
    else if (item.slot === 'armor') hero.armorUid = item.uid
    else hero.relicUid = item.uid
  }
  state.sounds.push({ kind: 'equip' })
  return upgrades
}

export function toggleSquadMember(state: GameState, heroUid: string): boolean {
  const { campaign } = state
  const hero = getHeroByUid(campaign, heroUid)
  if (!hero) return false
  const idx = campaign.squadUids.indexOf(heroUid)
  if (idx >= 0) {
    if (campaign.squadUids.length <= 1) return false
    campaign.squadUids.splice(idx, 1)
    state.sounds.push({ kind: 'card' })
    return true
  }
  if (campaign.squadUids.length >= maxSquadSize(campaign)) return false
  // Prevent duplicate copies of the same hero class from being deployed simultaneously
  const hasSameClass = campaign.squadUids.some(uid => getHeroByUid(campaign, uid)?.heroId === hero.heroId)
  if (hasSameClass) return false
  campaign.squadUids.push(heroUid)
  state.sounds.push({ kind: 'equip' })
  return true
}

export function salvageHeroCard(state: GameState, heroUid: string): number {
  const { campaign } = state
  const idx = campaign.heroes.findIndex(h => h.uid === heroUid)
  if (idx < 0 || campaign.heroes.length <= 1) return 0
  if (campaign.squadUids.includes(heroUid) && campaign.squadUids.length <= 1) return 0
  const hero = campaign.heroes[idx]
  if (hero.locked) return 0
  const spec = HERO_SPECS[hero.heroId]
  const base = RARITY_META[spec.rarity].salvage
  const gold = hero.stars === 4 ? base * 8 : hero.stars === 3 ? base * 4 : hero.stars === 2 ? base * 2 : base
  const shards = getHeroSalvageShards(spec.rarity, hero.stars)
  campaign.heroes.splice(idx, 1)
  campaign.squadUids = campaign.squadUids.filter(uid => uid !== heroUid)
  if (campaign.selectedCampHeroUid === heroUid) {
    campaign.selectedCampHeroUid = campaign.squadUids[0] ?? campaign.heroes[0]?.uid ?? null
  }
  campaign.gold += gold
  campaign.shards += shards
  state.sounds.push({ kind: 'coin' })
  return gold
}

export function salvageEquipCard(state: GameState, equipUid: string): number {
  const { campaign } = state
  const idx = campaign.equipment.findIndex(e => e.uid === equipUid)
  if (idx < 0) return 0
  const item = campaign.equipment[idx]
  if (item.locked) return 0
  const spec = EQUIPMENT_BY_ID[item.equipId]
  if (!spec) return 0
  const owner = findEquipOwner(campaign, equipUid)
  if (owner) {
    if (owner.weaponUid === equipUid) owner.weaponUid = null
    if (owner.armorUid === equipUid) owner.armorUid = null
    if (owner.relicUid === equipUid) owner.relicUid = null
  }
  campaign.equipment.splice(idx, 1)
  const { gold, dust } = getUpgradedEquipSalvageYield(spec, item.upgradeLevel)
  campaign.gold += gold
  campaign.dust += dust
  state.sounds.push({ kind: 'coin' })
  return gold
}

export function bulkSalvageCommonDupes(state: GameState): BulkSalvageResult {
  return executeBulkSalvageCommonDupes(state, salvageEquipCard)
}

export function createInitialCampaign(seed = 1337): CampaignState {
  const campaign: CampaignState = {
    seed: (seed >>> 0) || 1337,
    nextUid: 1,
    gold: 100,
    dust: 0,
    shards: 0,
    chaptersCleared: 0,
    clearedStageIds: [],
    clearedStageTiers: {},
    stageMastery: {},
    claimedStageMasteryChests: [],
    claimedMasteryMilestones: [],
    selectedStageId: CHAPTERS[0].id,
    endlessBest: 0,
    endlessRun: null,
    crownlessDeepFloor: 0,
    battlesWon: 0,
    packsOpened: 0,
    packsSinceEpic: 0,
    packsSinceLegendary: 0,
    heroes: [],
    equipment: [],
    tactics: [],
    squadUids: [],
    selectedCampHeroUid: null,
    lastPackReveal: [],
    seenTips: [],
    tipsDisabled: false,
    actionCameraEnabled: true,
    discoveredEnemies: [],
    battleSpeed: DEFAULT_BATTLE_SPEED,
    oakhavenExchange: { cycle: 0, boughtIds: [] },
    worldEvents: [],
    heroBonds: {}
  }

  const starterKnight: OwnedHeroCard = {
    uid: allocUid(campaign, 'hero'), heroId: 'knight', stars: 1, level: 1, xp: 0,
    weaponUid: null, armorUid: null, relicUid: null
  }
  const starterArcher: OwnedHeroCard = {
    uid: allocUid(campaign, 'hero'), heroId: 'archer', stars: 1, level: 1, xp: 0,
    weaponUid: null, armorUid: null, relicUid: null
  }
  const starterMage: OwnedHeroCard = {
    uid: allocUid(campaign, 'hero'), heroId: 'mage', stars: 1, level: 1, xp: 0,
    weaponUid: null, armorUid: null, relicUid: null
  }
  campaign.heroes.push(starterKnight, starterArcher, starterMage)
  campaign.squadUids = [starterKnight.uid, starterArcher.uid, starterMage.uid]
  campaign.selectedCampHeroUid = starterKnight.uid

  const sword: OwnedEquipCard = { uid: allocUid(campaign, 'eq'), equipId: 'iron_sword', slot: 'weapon' }
  const bow: OwnedEquipCard = { uid: allocUid(campaign, 'eq'), equipId: 'hunter_bow', slot: 'weapon' }
  const leather: OwnedEquipCard = { uid: allocUid(campaign, 'eq'), equipId: 'leather_jerkin', slot: 'armor' }
  const staff: OwnedEquipCard = { uid: allocUid(campaign, 'eq'), equipId: 'apprentice_staff', slot: 'weapon' }
  campaign.equipment.push(sword, bow, leather, staff)
  starterKnight.weaponUid = sword.uid
  starterArcher.weaponUid = bow.uid
  starterArcher.armorUid = leather.uid
  starterMage.weaponUid = staff.uid

  const starterTactics = [
    'rally_banner', 'healing_draught', 'iron_ward',
    'flame_scroll', 'wind_step', 'healing_draught'
  ]
  for (const tid of starterTactics) {
    campaign.tactics.push({ uid: allocUid(campaign, 'tac'), tacticId: tid })
  }

  return campaign
}
