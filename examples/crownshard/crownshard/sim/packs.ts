import { EQUIPMENT_LIST, HERO_LIST, PACK_BY_ID, RARITY_ORDER, TACTIC_LIST } from '../data.ts'
import { getDuplicateMaxHeroShards, hasMaxedHero, resolvePackPityFloor, selectProtectedEquipment, selectProtectedHero, updatePackPityCounters } from '../forge.ts'
import type { CampaignState, EquipmentSpec, GameState, OwnedEquipCard, OwnedHeroCard, OwnedTacticCard, PackId, PackRevealItem, Rarity, TacticCardSpec } from '../types.ts'
import { rarityRank, randFloat, allocUid, computeCardValue } from './core.ts'

export function rollRarity(campaign: CampaignState, weights: Record<Rarity, number>, minRarity: Rarity): Rarity {
  const minIdx = rarityRank(minRarity)
  let total = 0
  for (let i = minIdx; i < RARITY_ORDER.length; i++) {
    total += weights[RARITY_ORDER[i]]
  }
  let roll = randFloat(campaign) * total
  for (let i = minIdx; i < RARITY_ORDER.length; i++) {
    const r = RARITY_ORDER[i]
    roll -= weights[r]
    if (roll <= 0) return r
  }
  return RARITY_ORDER[minIdx]
}

function getNearestByRarityPool<T extends { readonly rarity: Rarity }>(
  items: readonly T[],
  target: Rarity,
  minRarity?: Rarity
): T[] {
  const minRank = minRarity ? rarityRank(minRarity) : 0
  const eligible = items.filter(it => rarityRank(it.rarity) >= minRank)
  const pool = eligible.length ? eligible : items
  const exact = pool.filter(it => it.rarity === target)
  if (exact.length) return exact
  const tRank = rarityRank(target)
  let bestDist = 99
  let best: T[] = []
  for (const it of pool) {
    const d = Math.abs(rarityRank(it.rarity) - tRank)
    if (d < bestDist) { bestDist = d; best = [it] }
    else if (d === bestDist) best.push(it)
  }
  return best
}

export function pickNearestByRarity<T extends { readonly rarity: Rarity }>(
  items: readonly T[],
  target: Rarity,
  campaign: CampaignState,
  minRarity?: Rarity
): T {
  const pool = getNearestByRarityPool(items, target, minRarity)
  return pool[Math.floor(randFloat(campaign) * pool.length) % pool.length]
}

export function canBuyPack(campaign: CampaignState, packId: PackId): boolean {
  return campaign.gold >= PACK_BY_ID[packId].cost
}

export function buyPack(state: GameState, packId: PackId): PackRevealItem[] | null {
  const { campaign } = state
  const pack = PACK_BY_ID[packId]
  if (campaign.gold < pack.cost) return null

  campaign.gold -= pack.cost
  campaign.packsOpened += 1

  const nextSinceEpic = Math.max(0, campaign.packsSinceEpic) + 1
  const nextSinceLegendary = Math.max(0, campaign.packsSinceLegendary) + 1
  campaign.packsSinceEpic = nextSinceEpic
  campaign.packsSinceLegendary = nextSinceLegendary
  const pityGuarantee = resolvePackPityFloor(nextSinceEpic, nextSinceLegendary)

  const reveal: PackRevealItem[] = []
  let bestRarity: Rarity = 'common'

  for (let i = 0; i < pack.cardsPerPack; i++) {
    let floor: Rarity = i === 0 ? pack.guaranteedMinRarity : 'common'
    let pityTriggered: 'epic' | 'legendary' | undefined
    if (i === 0 && pityGuarantee) {
      if (rarityRank(pityGuarantee) > rarityRank(floor)) {
        floor = pityGuarantee
      }
      pityTriggered = pityGuarantee
    }
    const rollWeights = i === 0 && pack.featuredWeights ? pack.featuredWeights : pack.weights
    const rarity = rollRarity(campaign, rollWeights, floor)

    // Card 1 or ~48% Hero, ~32% Equipment, ~20% Tactic
    const kindRoll = randFloat(campaign)
    if (i === 1 || kindRoll < 0.48) {
      const heroPool = getNearestByRarityPool(HERO_LIST, rarity, floor)
      const heroSpec = selectProtectedHero(heroPool, campaign, randFloat(campaign))
      if (rarityRank(heroSpec.rarity) > rarityRank(bestRarity)) bestRarity = heroSpec.rarity

      if (hasMaxedHero(campaign, heroSpec.id)) {
        const bonusShards = getDuplicateMaxHeroShards(heroSpec.rarity)
        campaign.shards += bonusShards
        reveal.push({
          kind: 'hero',
          uid: allocUid(campaign, 'shard'),
          refId: heroSpec.id,
          name: `${heroSpec.name} (${heroSpec.title})`,
          rarity: heroSpec.rarity,
          detail: `MAX ★ → +${bonusShards} SHARDS`,
          value: computeCardValue(heroSpec.rarity, 1),
          isNew: false,
          convertedShards: bonusShards,
          ...(pityTriggered ? { pityTriggered } : {})
        })
      } else {
        const isNew = !campaign.heroes.some(h => h.heroId === heroSpec.id)
        const card: OwnedHeroCard = {
          uid: allocUid(campaign, 'hero'),
          heroId: heroSpec.id,
          stars: 1,
          level: 1,
          xp: 0,
          weaponUid: null,
          armorUid: null,
          relicUid: null
        }
        campaign.heroes.push(card)
        const copies = campaign.heroes.filter(h => h.heroId === heroSpec.id && h.stars === 1).length
        reveal.push({
          kind: 'hero',
          uid: card.uid,
          refId: heroSpec.id,
          name: `${heroSpec.name} (${heroSpec.title})`,
          rarity: heroSpec.rarity,
          detail: `Hero 1* · Copies: ${copies}/3`,
          value: computeCardValue(heroSpec.rarity, 1),
          isNew,
          ...(pityTriggered ? { pityTriggered } : {})
        })
      }
    } else if (kindRoll < 0.80) {
      const equipPool = getNearestByRarityPool(EQUIPMENT_LIST, rarity, floor)
      const equipSpec: EquipmentSpec = selectProtectedEquipment(equipPool, campaign, randFloat(campaign))
      if (rarityRank(equipSpec.rarity) > rarityRank(bestRarity)) bestRarity = equipSpec.rarity
      const isNew = !campaign.equipment.some(e => e.equipId === equipSpec.id)
      const card: OwnedEquipCard = {
        uid: allocUid(campaign, 'eq'),
        equipId: equipSpec.id,
        slot: equipSpec.slot
      }
      campaign.equipment.push(card)
      reveal.push({
        kind: equipSpec.slot,
        uid: card.uid,
        refId: equipSpec.id,
        name: equipSpec.name,
        rarity: equipSpec.rarity,
        detail: `${equipSpec.slot.toUpperCase()} · ${equipSpec.desc}`,
        value: computeCardValue(equipSpec.rarity),
        isNew,
        ...(pityTriggered ? { pityTriggered } : {})
      })
    } else {
      const tacticSpec: TacticCardSpec = pickNearestByRarity(TACTIC_LIST, rarity, campaign, floor)
      if (rarityRank(tacticSpec.rarity) > rarityRank(bestRarity)) bestRarity = tacticSpec.rarity
      const isNew = !campaign.tactics.some(t => t.tacticId === tacticSpec.id)
      const card: OwnedTacticCard = {
        uid: allocUid(campaign, 'tac'),
        tacticId: tacticSpec.id
      }
      campaign.tactics.push(card)
      reveal.push({
        kind: 'tactic',
        uid: card.uid,
        refId: tacticSpec.id,
        name: tacticSpec.name,
        rarity: tacticSpec.rarity,
        detail: `TACTIC (${tacticSpec.cost} AP) · ${tacticSpec.desc}`,
        value: computeCardValue(tacticSpec.rarity),
        isNew,
        ...(pityTriggered ? { pityTriggered } : {})
      })
    }
  }

  updatePackPityCounters(campaign, bestRarity)
  campaign.lastPackReveal = reveal
  state.sounds.push({ kind: 'pack', rarity: bestRarity })
  return reveal
}
