import { EQUIPMENT_BY_ID, HERO_SPECS, RARITY_META, RARITY_ORDER } from '../data.ts'
import { getEffectiveHeroSkill, getEffectiveHeroTitle, needsSubSpecChoice, needsTier4SpecChoice } from '../simulation.ts'
import type { OwnedHeroCard, PackId, PackRevealItem, Rarity } from '../types.ts'
import { FANFARE_DURATION, TIER_COLOR } from '../ui-art.ts'
import { PACK_FLIP_DURATION, PACK_FLIP_STAGGER, PACK_SPIN_DURATION, heroCardPortrait, showToast } from './session-state.ts'
import type { CrownshardSession } from './session-state.ts'

  export function startAscensionFanfare(s: CrownshardSession, hero: OwnedHeroCard) {
    const spec = HERO_SPECS[hero.heroId]
    const skillSlot = Math.min(2, hero.stars - 1)
    const unlocked = getEffectiveHeroSkill(
      hero.heroId,
      skillSlot,
      hero.stars >= 3 ? hero.subSpecId : undefined,
      hero.stars >= 4 ? hero.tier4SpecId : undefined
    ) ?? spec.skills[skillSlot]
    const subSpecPrompt = hero.stars === 3 && needsSubSpecChoice(hero)
    const tier4Prompt = hero.stars >= 4 && needsTier4SpecChoice(hero)
    s.fanfare = {
      kind: 'ascend',
      elapsed: 0,
      title: `Ascended ${'★'.repeat(hero.stars)}`,
      subtitle: tier4Prompt
        ? `${spec.name} reached 4★ — Pick a Permanent Capstone in Camp!`
        : subSpecPrompt
          ? `${spec.name} reached 3★ — Pick a Permanent Branch in Camp!`
          : `${spec.name}, ${getEffectiveHeroTitle(hero.heroId, hero.stars, hero.subSpecId, hero.tier4SpecId)} — Tier ${hero.stars}`,
      accent: TIER_COLOR[hero.stars],
      portrait: heroCardPortrait(s, hero),
      stars: hero.stars,
      skill: (subSpecPrompt || tier4Prompt)
        ? undefined
        : unlocked
          ? { tier: unlocked.tier, name: unlocked.name, desc: unlocked.desc, vfx: unlocked.vfx, skillId: unlocked.id }
          : undefined
    }
    if (tier4Prompt) {
      showToast(s, `${spec.name} ascended to 4★! Pick a permanent Capstone below.`)
    } else if (subSpecPrompt) {
      showToast(s, `${spec.name} ascended to 3★! Pick a permanent Branch below.`)
    }
    s.uiDirty = true
  }

  export function startEquipFanfare(s: CrownshardSession, hero: OwnedHeroCard, equipId: string) {
    const spec = EQUIPMENT_BY_ID[equipId]
    if (!spec || (spec.rarity !== 'epic' && spec.rarity !== 'legendary')) return
    const meta = RARITY_META[spec.rarity]
    s.fanfare = {
      kind: 'equip',
      elapsed: 0,
      title: `${meta.label} Equipped!`,
      subtitle: `${spec.name} → ${HERO_SPECS[hero.heroId].name}`,
      accent: meta.hex,
      item: { slot: spec.slot, equipId: spec.id, accentHex: spec.accentHex, rarityLabel: meta.label }
    }
    s.state.sounds.push({ kind: 'pack', rarity: spec.rarity })
    s.uiDirty = true
  }

  export function dismissFanfare(s: CrownshardSession) {
    if (!s.fanfare) return
    // First tap fast-forwards to the settled pose; a second tap (or the timer) closes it
    if (s.fanfare.elapsed < 1.6) s.fanfare.elapsed = 1.6
    else s.fanfare = null
    s.uiDirty = true
  }

  export function startPackCeremony(s: CrownshardSession, packId: PackId, cards: readonly PackRevealItem[]) {
    let bestRarity: Rarity = 'common'
    for (const c of cards) {
      if (RARITY_ORDER.indexOf(c.rarity) > RARITY_ORDER.indexOf(bestRarity)) bestRarity = c.rarity
    }
    s.packAnim = {
      packId,
      cards,
      bestRarity,
      elapsed: 0,
      phase: 'spin',
      flipStartTimes: cards.map(() => -1),
      lastTickStep: -1,
      burstPlayed: false
    }
    s.uiDirty = true
  }

  export function skipPackCeremony(s: CrownshardSession) {
    if (!s.packAnim) return
    if (s.packAnim.phase === 'spin') {
      s.packAnim.phase = 'reveal'
      s.packAnim.elapsed = PACK_SPIN_DURATION + 0.05
      s.packAnim.burstPlayed = true
    }
    for (let i = 0; i < s.packAnim.flipStartTimes.length; i++) {
      if (s.packAnim.flipStartTimes[i] < 0) {
        s.packAnim.flipStartTimes[i] = s.packAnim.elapsed - PACK_FLIP_DURATION
      }
    }
    s.packAnim.elapsed = Math.max(s.packAnim.elapsed, PACK_SPIN_DURATION + PACK_FLIP_DURATION + 0.2)
    s.uiDirty = true
  }

  export function isPackCeremonyComplete(s: CrownshardSession): boolean {
    if (!s.packAnim || s.packAnim.phase !== 'reveal') return false
    for (const st of s.packAnim.flipStartTimes) {
      if (st < 0 || (s.packAnim.elapsed - st) < PACK_FLIP_DURATION) return false
    }
    return true
  }

  export function stepCeremonies(s: CrownshardSession, dt: number): void {
    if (s.fanfare) {
      s.fanfare.elapsed += dt
      if (s.fanfare.elapsed >= FANFARE_DURATION) s.fanfare = null
      s.uiDirty = true
    }
    if (s.packAnim) {
      s.packAnim.elapsed += dt
      if (s.packAnim.phase === 'spin') {
        const u = Math.min(1, s.packAnim.elapsed / PACK_SPIN_DURATION)
        const eased = 1 - Math.pow(1 - u, 3)
        const tickStep = Math.floor(eased * 22)
        if (tickStep > s.packAnim.lastTickStep) {
          s.packAnim.lastTickStep = tickStep
          s.state.sounds.push({ kind: 'card', pitch: 0.85 + Math.min(0.65, tickStep * 0.03) })
        }
        if (s.packAnim.elapsed >= PACK_SPIN_DURATION) {
          s.packAnim.phase = 'reveal'
          if (!s.packAnim.burstPlayed) {
            s.packAnim.burstPlayed = true
            s.state.sounds.push({ kind: 'pack', rarity: s.packAnim.bestRarity })
          }
        }
      } else {
        for (let i = 0; i < s.packAnim.flipStartTimes.length; i++) {
          const autoAt = PACK_SPIN_DURATION + 0.34 + i * PACK_FLIP_STAGGER
          if (s.packAnim.flipStartTimes[i] < 0 && s.packAnim.elapsed >= autoAt) {
            s.packAnim.flipStartTimes[i] = s.packAnim.elapsed
            const card = s.packAnim.cards[i]
            const rIdx = RARITY_ORDER.indexOf(card.rarity)
            s.state.sounds.push({ kind: rIdx >= 3 ? 'crit' : 'card', pitch: 0.95 + rIdx * 0.14 })
          }
        }
      }
      s.uiDirty = true
    }
  }
