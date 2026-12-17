import { ARENA_CARDS, ARENA_MAX_AP, ARENA_PACK_CARDS } from './arena-sim.ts'
import type {
  ArenaCardId,
  ArenaHeroKey,
  ArenaPackCardId,
  ArenaState,
  ArenaUsableCardId
} from './arena-sim.ts'
import { getArenaCampaignStage } from './arena-campaign.ts'

/**
 * Crownshard Arena horizontal progression:
 * - Zero-stat-inflation Force-Geometry Hero Perks (base + 2 branch perks per hero)
 * - Tactical Relics (pure rule-changers, one equipped per hero)
 * - Extended 8-card pool (4 core + 4 themed pack gambits)
 * - 3 themed packs with duplicate protection and 50% completion refunds
 * - Slim 4-6 card Tactic Deckbuilder
 *
 * Pure TypeScript: zero browser globals, zero type assertions, zero non-null assertions.
 */

export type { ArenaPackCardId, ArenaUsableCardId } from './arena-sim.ts'
export type ArenaExtendedCardId = ArenaUsableCardId

export type ArenaRelicId =
  | 'iron_greaves'
  | 'chain_catalyst'
  | 'prism_lens'
  | 'pocket_prism'
  | 'wind_charm'
  | 'tactician_sigil'

export type ArenaHeroPerkId =
  | 'juggernaut_ram'
  | 'living_wall'
  | 'phase_safe_meteor'
  | 'shattercore_well'
  | 'prism_ricochet'
  | 'swift_beacon'

export type ArenaThemedPackId = 'prism_pack' | 'seismic_pack' | 'tempest_pack'
export type ArenaPackItemKind = 'card' | 'relic' | 'perk'
export type ArenaPackItemId = ArenaPackCardId | ArenaRelicId | ArenaHeroPerkId

export const ARENA_CORE_HERO_KEYS: readonly ArenaHeroKey[] = ['aldric', 'vesper', 'lyra']
export const ARENA_CORE_CARD_IDS: readonly ArenaCardId[] = [
  'deploy_prism',
  'deploy_pulse',
  'gale_shift',
  'prism_twist'
]

export const MIN_ARENA_DECK_SIZE = 4
export const MAX_ARENA_DECK_SIZE = 6
export const ARENA_THEMED_PACK_COST = 120
export const ARENA_THEMED_PACK_DROPS = 2
export const ARENA_PACK_COMPLETION_REFUND_RATIO = 0.5
export const ARENA_REPLAY_GOLD_RATIO = 0.5

// ---------------------------------------------------------------------------
// Hero Force-Geometry Perks
// ---------------------------------------------------------------------------

export type ArenaHeroPerkEffect =
  | {
      readonly kind: 'juggernaut_ram'
      readonly pierceTargets: number
      readonly flatGroundPushBonus: number
      readonly advanceTiles: number
    }
  | {
      readonly kind: 'living_wall'
      readonly immuneToKnockback: true
      readonly collisionWallSlamBonus: number
    }
  | {
      readonly kind: 'phase_safe_meteor'
      readonly allyDamageTaken: number
      readonly allyExtraSlideTiles: number
    }
  | {
      readonly kind: 'shattercore_well'
      readonly detonatesAdjacentPulse: true
    }
  | {
      readonly kind: 'prism_ricochet'
      readonly refractedPushBonus: number
    }
  | {
      readonly kind: 'swift_beacon'
      readonly moveRefund: number
    }

export interface ArenaHeroBasePerkSpec {
  readonly id: string
  readonly heroKey: ArenaHeroKey
  readonly tier: 'base'
  readonly rank: 1
  readonly name: string
  readonly desc: string
}

export interface ArenaHeroPerkSpec {
  readonly id: ArenaHeroPerkId
  readonly heroKey: ArenaHeroKey
  readonly tier: 'branch'
  readonly rank: 2
  readonly name: string
  readonly desc: string
  readonly packId: ArenaThemedPackId
  readonly effect: ArenaHeroPerkEffect
}

export const ARENA_HERO_BASE_PERKS: Readonly<Record<ArenaHeroKey, ArenaHeroBasePerkSpec>> = {
  aldric: {
    id: 'aldric_base',
    heroKey: 'aldric',
    tier: 'base',
    rank: 1,
    name: 'Vanguard Shield',
    desc: 'Shield Ram pushes targets 2 tiles; Strike shatters Pulse Shards or rotates Prism Shards clockwise.'
  },
  vesper: {
    id: 'vesper_base',
    heroKey: 'vesper',
    tier: 'base',
    rank: 1,
    name: 'Arcane Geometry',
    desc: 'Meteor scatters adjacent units and Gravity Well pulls them inward toward the center.'
  },
  lyra: {
    id: 'lyra_base',
    heroKey: 'lyra',
    tier: 'base',
    rank: 1,
    name: 'Prism Marksman',
    desc: 'Kinetic Shot refracts through Prism Shards and Beacon Swap trades places with an ally or Shard.'
  }
}

export const ARENA_HERO_PERKS: Readonly<
  Record<ArenaHeroKey, readonly [ArenaHeroPerkSpec, ArenaHeroPerkSpec]>
> = {
  aldric: [
    {
      id: 'juggernaut_ram',
      heroKey: 'aldric',
      tier: 'branch',
      rank: 2,
      name: 'Juggernaut Ram',
      desc: 'Shield Ram pushes targets 3 tiles instead of 2, then advances Aldric 1 tile into the vacated space.',
      packId: 'seismic_pack',
      effect: {
        kind: 'juggernaut_ram',
        pierceTargets: 2,
        flatGroundPushBonus: 1,
        advanceTiles: 1
      }
    },
    {
      id: 'living_wall',
      heroKey: 'aldric',
      tier: 'branch',
      rank: 2,
      name: 'Living Wall',
      desc: 'Aldric is completely immovable by knockback, push, pull, and slide effects.',
      packId: 'tempest_pack',
      effect: {
        kind: 'living_wall',
        immuneToKnockback: true,
        collisionWallSlamBonus: 1
      }
    }
  ],
  vesper: [
    {
      id: 'phase_safe_meteor',
      heroKey: 'vesper',
      tier: 'branch',
      rank: 2,
      name: 'Phase-Safe Meteor',
      desc: 'Meteor deals 0 DMG to allies and pushes adjacent allies 2 tiles instead of 1.',
      packId: 'prism_pack',
      effect: {
        kind: 'phase_safe_meteor',
        allyDamageTaken: 0,
        allyExtraSlideTiles: 1
      }
    },
    {
      id: 'shattercore_well',
      heroKey: 'vesper',
      tier: 'branch',
      rank: 2,
      name: 'Shattercore Well',
      desc: 'Gravity Well detonates each Pulse Shard on a tile adjacent to its center.',
      packId: 'seismic_pack',
      effect: {
        kind: 'shattercore_well',
        detonatesAdjacentPulse: true
      }
    }
  ],
  lyra: [
    {
      id: 'prism_ricochet',
      heroKey: 'lyra',
      tier: 'branch',
      rank: 2,
      name: 'Prism Ricochet',
      desc: 'Kinetic Shot pushes 2 tiles instead of 1 when its beam refracts through a Prism Shard.',
      packId: 'prism_pack',
      effect: {
        kind: 'prism_ricochet',
        refractedPushBonus: 1
      }
    },
    {
      id: 'swift_beacon',
      heroKey: 'lyra',
      tier: 'branch',
      rank: 2,
      name: 'Swift Beacon',
      desc: 'Beacon Swap resets Lyra\'s move, letting her move again after swapping.',
      packId: 'tempest_pack',
      effect: {
        kind: 'swift_beacon',
        moveRefund: 1
      }
    }
  ]
}

export const ARENA_HERO_PERK_LIST: readonly ArenaHeroPerkSpec[] = [
  ...ARENA_HERO_PERKS.aldric,
  ...ARENA_HERO_PERKS.vesper,
  ...ARENA_HERO_PERKS.lyra
]

export const ARENA_HERO_PERK_BY_ID: Readonly<Record<ArenaHeroPerkId, ArenaHeroPerkSpec>> = {
  juggernaut_ram: ARENA_HERO_PERKS.aldric[0],
  living_wall: ARENA_HERO_PERKS.aldric[1],
  phase_safe_meteor: ARENA_HERO_PERKS.vesper[0],
  shattercore_well: ARENA_HERO_PERKS.vesper[1],
  prism_ricochet: ARENA_HERO_PERKS.lyra[0],
  swift_beacon: ARENA_HERO_PERKS.lyra[1]
}

// ---------------------------------------------------------------------------
// Tactical Relics
// ---------------------------------------------------------------------------

export type ArenaRelicEffect =
  | {
      readonly kind: 'iron_greaves'
      readonly immuneToEnemyKnockback: true
      readonly immuneToFriendlyPush: true
    }
  | {
      readonly kind: 'chain_catalyst'
      readonly pulseBlastBonusDamage: number
    }
  | {
      readonly kind: 'prism_lens'
      readonly rotatesAfterFire: true
      readonly refractedRangeBonus: number
    }
  | {
      readonly kind: 'pocket_prism'
      readonly freeDeployPrismCasts: number
      readonly firstCastApCost: number
    }
  | {
      readonly kind: 'wind_charm'
      readonly firstGaleTiles: number
      readonly standardGaleTiles: number
    }
  | {
      readonly kind: 'tactician_sigil'
      readonly openingTurnBonusAp: number
      readonly openingTurnAp: number
    }

export interface ArenaRelicSpec {
  readonly id: ArenaRelicId
  readonly name: string
  readonly desc: string
  readonly packId: ArenaThemedPackId
  readonly heroKey?: ArenaHeroKey
  readonly effect: ArenaRelicEffect
}

export const ARENA_RELICS: readonly ArenaRelicSpec[] = [
  {
    id: 'iron_greaves',
    name: 'Iron Greaves',
    desc: 'Equipped hero is completely immune to all knockback, push, pull, and slide effects.',
    packId: 'seismic_pack',
    effect: {
      kind: 'iron_greaves',
      immuneToEnemyKnockback: true,
      immuneToFriendlyPush: true
    }
  },
  {
    id: 'chain_catalyst',
    name: 'Chain Catalyst',
    desc: 'Pulse Shards detonated by your heroes\' skills or tactic cards deal +1 blast DMG.',
    packId: 'seismic_pack',
    effect: {
      kind: 'chain_catalyst',
      pulseBlastBonusDamage: 1
    }
  },
  {
    id: 'prism_lens',
    name: 'Prism Lens',
    desc: 'Kinetic Shot gains +1 beam range and rotates each Prism Shard it refracts through 90° clockwise after firing.',
    packId: 'prism_pack',
    heroKey: 'lyra',
    effect: {
      kind: 'prism_lens',
      rotatesAfterFire: true,
      refractedRangeBonus: 1
    }
  },
  {
    id: 'pocket_prism',
    name: 'Pocket Prism',
    desc: 'The first Deploy Prism each battle costs 0 AP.',
    packId: 'prism_pack',
    effect: {
      kind: 'pocket_prism',
      freeDeployPrismCasts: 1,
      firstCastApCost: 0
    }
  },
  {
    id: 'wind_charm',
    name: 'Wind Charm',
    desc: 'The first Gale Shift each battle slides its target 3 tiles instead of 2.',
    packId: 'tempest_pack',
    effect: {
      kind: 'wind_charm',
      firstGaleTiles: 3,
      standardGaleTiles: 2
    }
  },
  {
    id: 'tactician_sigil',
    name: 'Tactician Sigil',
    desc: 'Start Turn 1 with +1 bonus AP (3 AP opening turn).',
    packId: 'tempest_pack',
    effect: {
      kind: 'tactician_sigil',
      openingTurnBonusAp: 1,
      openingTurnAp: 3
    }
  }
]

export const ARENA_RELIC_BY_ID: Readonly<Record<ArenaRelicId, ArenaRelicSpec>> = {
  iron_greaves: ARENA_RELICS[0],
  chain_catalyst: ARENA_RELICS[1],
  prism_lens: ARENA_RELICS[2],
  pocket_prism: ARENA_RELICS[3],
  wind_charm: ARENA_RELICS[4],
  tactician_sigil: ARENA_RELICS[5]
}

// ---------------------------------------------------------------------------
// Extended Tactical Card Pool
// ---------------------------------------------------------------------------

export type ArenaCardTargeting =
  | 'tile'
  | 'unit_or_shard'
  | 'prism_shard'
  | 'all_prisms'
  | 'swap_pair'
  | 'enemy'
  | 'pulse_shard'

 export interface ArenaExtendedCardSpec {
  readonly id: ArenaExtendedCardId
  readonly name: string
  readonly cost: number
  readonly desc: string
  readonly needsDir: boolean
  readonly core: boolean
  readonly packId: ArenaThemedPackId | null
  readonly targeting: ArenaCardTargeting
}

const CORE_CARD_TARGETING: Readonly<Record<ArenaCardId, ArenaCardTargeting>> = {
  deploy_prism: 'tile',
  deploy_pulse: 'tile',
  gale_shift: 'unit_or_shard',
  prism_twist: 'prism_shard'
}

function buildCoreExtendedCards(): readonly ArenaExtendedCardSpec[] {
  const cards: ArenaExtendedCardSpec[] = []
  for (const coreId of ARENA_CORE_CARD_IDS) {
    const spec = ARENA_CARDS.find((card) => card.id === coreId)
    if (!spec) continue
    cards.push({
      id: spec.id,
      name: spec.name,
      cost: spec.cost,
      desc: spec.desc,
      needsDir: spec.needsDir,
      core: true,
      packId: null,
      targeting: CORE_CARD_TARGETING[spec.id]
    })
  }
  return cards
}

const PACK_CARD_META: Readonly<
  Record<ArenaPackCardId, { readonly packId: ArenaThemedPackId; readonly targeting: ArenaCardTargeting }>
> = {
  twin_twist: { packId: 'prism_pack', targeting: 'all_prisms' },
  phase_swap: { packId: 'tempest_pack', targeting: 'swap_pair' },
  aftershock: { packId: 'seismic_pack', targeting: 'enemy' },
  shatter_command: { packId: 'seismic_pack', targeting: 'pulse_shard' }
}

const PACK_CARD_SPECS: readonly ArenaExtendedCardSpec[] = ARENA_PACK_CARDS.map((card) => {
  const meta = PACK_CARD_META[card.id]
  return {
    id: card.id,
    name: card.name,
    cost: card.cost,
    desc: card.desc,
    needsDir: card.needsDir,
    core: false,
    packId: meta.packId,
    targeting: meta.targeting
  }
})

export const ARENA_EXTENDED_CARDS: readonly ArenaExtendedCardSpec[] = [
  ...buildCoreExtendedCards(),
  ...PACK_CARD_SPECS
]

function findExtendedCard(id: ArenaExtendedCardId): ArenaExtendedCardSpec | undefined {
  return ARENA_EXTENDED_CARDS.find((card) => card.id === id)
}

export const ARENA_CARD_EXTENDED_BY_ID: Readonly<Record<ArenaExtendedCardId, ArenaExtendedCardSpec>> = {
  deploy_prism: requireExtendedCard('deploy_prism'),
  deploy_pulse: requireExtendedCard('deploy_pulse'),
  gale_shift: requireExtendedCard('gale_shift'),
  prism_twist: requireExtendedCard('prism_twist'),
  twin_twist: requireExtendedCard('twin_twist'),
  phase_swap: requireExtendedCard('phase_swap'),
  aftershock: requireExtendedCard('aftershock'),
  shatter_command: requireExtendedCard('shatter_command')
}

function requireExtendedCard(id: ArenaExtendedCardId): ArenaExtendedCardSpec {
  const spec = findExtendedCard(id)
  if (spec) return spec
  return {
    id: 'prism_twist',
    name: 'Prism Twist',
    cost: 0,
    desc: 'Rotate any Prism Shard on the board 90° clockwise.',
    needsDir: false,
    core: true,
    packId: null,
    targeting: 'prism_shard'
  }
}

// ---------------------------------------------------------------------------
// Themed Archetype Booster Packs
// ---------------------------------------------------------------------------

export interface ArenaThemedPackSpec {
  readonly id: ArenaThemedPackId
  readonly name: string
  readonly cost: number
  readonly drops: number
  readonly desc: string
  readonly pool: readonly ArenaPackItemId[]
}

export const ARENA_THEMED_PACKS: readonly ArenaThemedPackSpec[] = [
  {
    id: 'prism_pack',
    name: 'Prism Pack',
    cost: ARENA_THEMED_PACK_COST,
    drops: ARENA_THEMED_PACK_DROPS,
    desc: 'Refraction, rotation, and ally-catapult tools for Prism geometry.',
    pool: [
      'twin_twist',
      'prism_lens',
      'pocket_prism',
      'prism_ricochet',
      'phase_safe_meteor'
    ]
  },
  {
    id: 'seismic_pack',
    name: 'Seismic Pack',
    cost: ARENA_THEMED_PACK_COST,
    drops: ARENA_THEMED_PACK_DROPS,
    desc: 'Collision, detonation, and chain-force tools for Seismic control.',
    pool: [
      'aftershock',
      'shatter_command',
      'chain_catalyst',
      'iron_greaves',
      'juggernaut_ram',
      'shattercore_well'
    ]
  },
  {
    id: 'tempest_pack',
    name: 'Tempest Pack',
    cost: ARENA_THEMED_PACK_COST,
    drops: ARENA_THEMED_PACK_DROPS,
    desc: 'Swap, tempest wind, and opening-tempo tools for rapid repositioning.',
    pool: [
      'phase_swap',
      'wind_charm',
      'tactician_sigil',
      'living_wall',
      'swift_beacon'
    ]
  }
]

export const ARENA_THEMED_PACK_BY_ID: Readonly<Record<ArenaThemedPackId, ArenaThemedPackSpec>> = {
  prism_pack: ARENA_THEMED_PACKS[0],
  seismic_pack: ARENA_THEMED_PACKS[1],
  tempest_pack: ARENA_THEMED_PACKS[2]
}

export function getArenaPackItemKind(itemId: ArenaPackItemId): ArenaPackItemKind {
  if (isArenaPackCardId(itemId)) return 'card'
  if (isArenaRelicId(itemId)) return 'relic'
  return 'perk'
}

export function getArenaPackItemName(itemId: ArenaPackItemId): string {
  if (isArenaPackCardId(itemId)) return requireExtendedCard(itemId).name
  if (isArenaRelicId(itemId)) return ARENA_RELIC_BY_ID[itemId].name
  if (isArenaHeroPerkId(itemId)) return ARENA_HERO_PERK_BY_ID[itemId].name
  return itemId
}

function isArenaPackCardId(value: unknown): value is ArenaPackCardId {
  return (
    value === 'twin_twist' ||
    value === 'phase_swap' ||
    value === 'aftershock' ||
    value === 'shatter_command'
  )
}

function isArenaRelicId(value: unknown): value is ArenaRelicId {
  return (
    value === 'iron_greaves' ||
    value === 'chain_catalyst' ||
    value === 'prism_lens' ||
    value === 'pocket_prism' ||
    value === 'wind_charm' ||
    value === 'tactician_sigil'
  )
}

function isArenaHeroPerkId(value: unknown): value is ArenaHeroPerkId {
  return (
    value === 'juggernaut_ram' ||
    value === 'living_wall' ||
    value === 'phase_safe_meteor' ||
    value === 'shattercore_well' ||
    value === 'prism_ricochet' ||
    value === 'swift_beacon'
  )
}

function isArenaCardId(value: unknown): value is ArenaCardId {
  return (
    value === 'deploy_prism' ||
    value === 'deploy_pulse' ||
    value === 'gale_shift' ||
    value === 'prism_twist'
  )
}

function isArenaExtendedCardId(value: unknown): value is ArenaExtendedCardId {
  return isArenaCardId(value) || isArenaPackCardId(value)
}

function isArenaHeroKey(value: unknown): value is ArenaHeroKey {
  return value === 'aldric' || value === 'vesper' || value === 'lyra'
}

function isArenaThemedPackId(value: unknown): value is ArenaThemedPackId {
  return value === 'prism_pack' || value === 'seismic_pack' || value === 'tempest_pack'
}

// ---------------------------------------------------------------------------
// Progression State
// ---------------------------------------------------------------------------

export interface ArenaProgressState {
  gold: number
  rngState: number
  openedPackCount: number
  ownedCards: ArenaExtendedCardId[]
  deck: ArenaExtendedCardId[]
  unlockedRelics: ArenaRelicId[]
  unlockedPerks: ArenaHeroPerkId[]
  heroPerks: Record<ArenaHeroKey, ArenaHeroPerkId | null>
  heroRelics: Record<ArenaHeroKey, ArenaRelicId | null>
  clearedStageIds: string[]
}

export interface ArenaPackOpenOptions {
  readonly free?: boolean
}

export type ArenaPackOpenOptionsArg = ArenaPackOpenOptions | boolean

export interface ArenaPackOpenResult {
  readonly ok: boolean
  readonly items: ArenaPackItemId[]
  readonly packCompleted: boolean
  readonly goldRefunded: number
  readonly reason?: string
}

export interface ArenaDeckToggleResult {
  readonly ok: boolean
  readonly cardId: ArenaExtendedCardId
  readonly inDeck: boolean
  readonly deck: ArenaExtendedCardId[]
  readonly reason?: string
}

export interface ArenaPerkEquipResult {
  readonly ok: boolean
  readonly heroKey: ArenaHeroKey
  readonly equippedPerkId: ArenaHeroPerkId | null
  readonly reason?: string
}

export interface ArenaRelicEquipResult {
  readonly ok: boolean
  readonly heroKey: ArenaHeroKey
  readonly equippedRelicId: ArenaRelicId | null
  readonly displacedHeroKey?: ArenaHeroKey
  readonly reason?: string
}

export interface ArenaStageClearResult {
  readonly ok: boolean
  readonly stageId: string
  readonly firstClear: boolean
  readonly goldAwarded: number
  readonly pack?: ArenaPackOpenResult
  readonly reason?: string
}

function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 1337
  const floored = Math.floor(Math.abs(seed))
  return floored % 4294967296
}

function normalizeNonNegativeInt(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

function nextRandom(progress: ArenaProgressState): number {
  const nextState = (progress.rngState * 1664525 + 1013904223) % 4294967296
  progress.rngState = nextState
  return nextState / 4294967296
}

function createHeroLoadouts<T>(): Record<ArenaHeroKey, T | null> {
  return { aldric: null, vesper: null, lyra: null }
}

export function createInitialArenaProgress(seed = 1337): ArenaProgressState {
  return {
    gold: 0,
    rngState: normalizeSeed(seed),
    openedPackCount: 0,
    ownedCards: [...ARENA_CORE_CARD_IDS],
    deck: [...ARENA_CORE_CARD_IDS],
    unlockedRelics: [],
    unlockedPerks: [],
    heroPerks: createHeroLoadouts<ArenaHeroPerkId>(),
    heroRelics: createHeroLoadouts<ArenaRelicId>(),
    clearedStageIds: []
  }
}

export function isArenaPackItemOwned(
  progress: Pick<ArenaProgressState, 'ownedCards' | 'unlockedRelics' | 'unlockedPerks'>,
  itemId: ArenaPackItemId
): boolean {
  if (isArenaPackCardId(itemId)) return progress.ownedCards.includes(itemId)
  if (isArenaRelicId(itemId)) return progress.unlockedRelics.includes(itemId)
  if (isArenaHeroPerkId(itemId)) return progress.unlockedPerks.includes(itemId)
  return false
}

export function isArenaPackComplete(
  progress: Pick<ArenaProgressState, 'ownedCards' | 'unlockedRelics' | 'unlockedPerks'>,
  packId: ArenaThemedPackId
): boolean {
  const pack = ARENA_THEMED_PACK_BY_ID[packId]
  if (!pack) return false
  return pack.pool.every((itemId) => isArenaPackItemOwned(progress, itemId))
}

function resolveFreeOption(options: ArenaPackOpenOptionsArg | undefined): boolean {
  if (typeof options === 'boolean') return options
  if (options && options.free === true) return true
  return false
}

function grantPackItem(progress: ArenaProgressState, itemId: ArenaPackItemId): void {
  if (isArenaPackCardId(itemId)) {
    if (!progress.ownedCards.includes(itemId)) progress.ownedCards.push(itemId)
    return
  }
  if (isArenaRelicId(itemId)) {
    if (!progress.unlockedRelics.includes(itemId)) progress.unlockedRelics.push(itemId)
    return
  }
  if (isArenaHeroPerkId(itemId)) {
    if (!progress.unlockedPerks.includes(itemId)) progress.unlockedPerks.push(itemId)
  }
}

function shuffledCopy<T>(items: readonly T[], progress: ArenaProgressState): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom(progress) * (i + 1)) % (i + 1)
    const temp = copy[i]
    copy[i] = copy[j]
    copy[j] = temp
  }
  return copy
}

/**
 * Open a themed pack with deterministic seeded pulls.
 * - Prioritizes unowned items from the pack's pool (never issues duplicate unlocks).
 * - Deducts the pack cost unless `free` is set (stage milestone reward).
 * - If the whole pool is already owned, refunds 50% of the pack cost and reports `packCompleted`.
 */
export function openThemedArenaPack(
  progress: ArenaProgressState,
  packId: ArenaThemedPackId,
  options?: ArenaPackOpenOptionsArg
): ArenaPackOpenResult {
  const pack = ARENA_THEMED_PACKS.find((entry) => entry.id === packId)
  if (!pack) {
    return {
      ok: false,
      items: [],
      packCompleted: false,
      goldRefunded: 0,
      reason: 'unknown_pack'
    }
  }

  const free = resolveFreeOption(options)
  if (!free && progress.gold < pack.cost) {
    return {
      ok: false,
      items: [],
      packCompleted: isArenaPackComplete(progress, pack.id),
      goldRefunded: 0,
      reason: 'insufficient_gold'
    }
  }

  const unowned = pack.pool.filter((itemId) => !isArenaPackItemOwned(progress, itemId))
  if (unowned.length === 0) {
    if (!free) progress.gold -= pack.cost
    const refund = Math.floor(pack.cost * ARENA_PACK_COMPLETION_REFUND_RATIO)
    progress.gold += refund
    progress.openedPackCount += 1
    return {
      ok: true,
      items: [],
      packCompleted: true,
      goldRefunded: refund
    }
  }

  if (!free) progress.gold -= pack.cost
  const shuffled = shuffledCopy(unowned, progress)
  const dropCount = Math.min(pack.drops, shuffled.length)
  const items: ArenaPackItemId[] = []
  for (let i = 0; i < dropCount; i += 1) {
    const itemId = shuffled[i]
    if (!itemId) continue
    grantPackItem(progress, itemId)
    items.push(itemId)
  }
  progress.openedPackCount += 1

  return {
    ok: true,
    items,
    packCompleted: isArenaPackComplete(progress, pack.id),
    goldRefunded: 0
  }
}

export function toggleArenaDeckCard(
  progress: ArenaProgressState,
  cardId: ArenaExtendedCardId
): ArenaDeckToggleResult {
  if (!isArenaExtendedCardId(cardId) || !progress.ownedCards.includes(cardId)) {
    return {
      ok: false,
      cardId,
      inDeck: progress.deck.includes(cardId),
      deck: [...progress.deck],
      reason: 'card_not_owned'
    }
  }

  const inDeck = progress.deck.includes(cardId)
  if (inDeck) {
    if (progress.deck.length <= MIN_ARENA_DECK_SIZE) {
      return {
        ok: false,
        cardId,
        inDeck: true,
        deck: [...progress.deck],
        reason: 'deck_min_size'
      }
    }
    progress.deck = progress.deck.filter((ownedId) => ownedId !== cardId)
    return {
      ok: true,
      cardId,
      inDeck: false,
      deck: [...progress.deck]
    }
  }

  if (progress.deck.length >= MAX_ARENA_DECK_SIZE) {
    return {
      ok: false,
      cardId,
      inDeck: false,
      deck: [...progress.deck],
      reason: 'deck_max_size'
    }
  }
  progress.deck.push(cardId)
  return {
    ok: true,
    cardId,
    inDeck: true,
    deck: [...progress.deck]
  }
}

export function equipArenaHeroPerk(
  progress: ArenaProgressState,
  heroKey: ArenaHeroKey,
  perkId: ArenaHeroPerkId | null
): ArenaPerkEquipResult {
  if (!isArenaHeroKey(heroKey)) {
    return {
      ok: false,
      heroKey,
      equippedPerkId: null,
      reason: 'hero_not_owned'
    }
  }
  if (perkId === null) {
    progress.heroPerks[heroKey] = null
    return {
      ok: true,
      heroKey,
      equippedPerkId: null
    }
  }
  if (!isArenaHeroPerkId(perkId)) {
    return {
      ok: false,
      heroKey,
      equippedPerkId: progress.heroPerks[heroKey],
      reason: 'unknown_perk'
    }
  }
  const spec = ARENA_HERO_PERK_BY_ID[perkId]
  if (spec.heroKey !== heroKey) {
    return {
      ok: false,
      heroKey,
      equippedPerkId: progress.heroPerks[heroKey],
      reason: 'wrong_hero'
    }
  }
  if (!progress.unlockedPerks.includes(perkId)) {
    return {
      ok: false,
      heroKey,
      equippedPerkId: progress.heroPerks[heroKey],
      reason: 'perk_locked'
    }
  }
  progress.heroPerks[heroKey] = perkId
  return {
    ok: true,
    heroKey,
    equippedPerkId: perkId
  }
}

export function canHeroEquipRelic(
  relicId: ArenaRelicId,
  heroKey: ArenaHeroKey
): boolean {
  if (!isArenaRelicId(relicId) || !isArenaHeroKey(heroKey)) return false
  const spec = ARENA_RELIC_BY_ID[relicId]
  return spec.heroKey === undefined || spec.heroKey === heroKey
}

export function equipArenaHeroRelic(
  progress: ArenaProgressState,
  heroKey: ArenaHeroKey,
  relicId: ArenaRelicId | null
): ArenaRelicEquipResult {
  if (!isArenaHeroKey(heroKey)) {
    return {
      ok: false,
      heroKey,
      equippedRelicId: null,
      reason: 'hero_not_owned'
    }
  }
  if (relicId === null) {
    progress.heroRelics[heroKey] = null
    return {
      ok: true,
      heroKey,
      equippedRelicId: null
    }
  }
  if (!isArenaRelicId(relicId)) {
    return {
      ok: false,
      heroKey,
      equippedRelicId: progress.heroRelics[heroKey],
      reason: 'unknown_relic'
    }
  }
  if (!canHeroEquipRelic(relicId, heroKey)) {
    return {
      ok: false,
      heroKey,
      equippedRelicId: progress.heroRelics[heroKey],
      reason: 'wrong_hero'
    }
  }
  if (!progress.unlockedRelics.includes(relicId)) {
    return {
      ok: false,
      heroKey,
      equippedRelicId: progress.heroRelics[heroKey],
      reason: 'relic_locked'
    }
  }

  let displacedHeroKey: ArenaHeroKey | undefined
  for (const otherHero of ARENA_CORE_HERO_KEYS) {
    if (otherHero !== heroKey && progress.heroRelics[otherHero] === relicId) {
      progress.heroRelics[otherHero] = null
      displacedHeroKey = otherHero
    }
  }
  progress.heroRelics[heroKey] = relicId
  if (displacedHeroKey !== undefined) {
    return {
      ok: true,
      heroKey,
      equippedRelicId: relicId,
      displacedHeroKey
    }
  }
  return {
    ok: true,
    heroKey,
    equippedRelicId: relicId
  }
}

/**
 * Stamp campaign/loadout progression onto a battle state.
 *
 * Usable-card rule: the state's stage allowlist is the base card set. Extended
 * pack cards from the player's owned deck are added ONLY when the stage already
 * allows all 4 core cards; early progressive-disclosure stages stay restricted
 * even if the player owns extended cards.
 *
 * Equipped perks and relics are stamped for every hero present on the board.
 */
export function applyArenaLoadout(
  state: ArenaState,
  progress: ArenaProgressState,
  stageId?: string
): ArenaState {
  const resolvedStageId = stageId ?? state.stageId
  const stage = resolvedStageId !== null ? getArenaCampaignStage(resolvedStageId) : null
  const cards: ArenaUsableCardId[] = stage ? [...stage.allowedCards] : [...state.usableCardIds]
  if (stage) {
    state.stageId = stage.stageId
    state.allowedSkillIndices = [...stage.allowedSkillIndices]
  }
  const allowsAllCoreCards = ARENA_CORE_CARD_IDS.every((cardId) => cards.includes(cardId))
  if (allowsAllCoreCards) {
    for (const cardId of progress.deck) {
      if (!isArenaPackCardId(cardId)) continue
      if (!progress.ownedCards.includes(cardId)) continue
      if (!cards.includes(cardId)) cards.push(cardId)
    }
  }
  state.usableCardIds = cards

  const nextPerks: Record<ArenaHeroKey, string | null> = {
    aldric: state.perksByHero.aldric,
    vesper: state.perksByHero.vesper,
    lyra: state.perksByHero.lyra
  }
  const nextRelics: Record<ArenaHeroKey, string | null> = {
    aldric: state.relicsByHero.aldric,
    vesper: state.relicsByHero.vesper,
    lyra: state.relicsByHero.lyra
  }
  for (const unit of state.units) {
    if (unit.team !== 'ally' || !unit.heroKey) continue
    nextPerks[unit.heroKey] = progress.heroPerks[unit.heroKey]
    nextRelics[unit.heroKey] = progress.heroRelics[unit.heroKey]
  }
  state.perksByHero = nextPerks
  state.relicsByHero = nextRelics

  if (
    state.turn === 1 &&
    state.phase === 'player' &&
    state.undoStack.length === 0 &&
    state.usedCardsThisTurn.length === 0
  ) {
    let hasTactician = false
    for (const unit of state.units) {
      if (unit.team !== 'ally' || !unit.alive || !unit.heroKey) continue
      if (nextRelics[unit.heroKey] === 'tactician_sigil') {
        hasTactician = true
        break
      }
    }
    const openingMaxAp = ARENA_MAX_AP + (hasTactician ? 1 : 0)
    state.maxAp = openingMaxAp
    state.ap = openingMaxAp
    state.turnStartSnapshot = {
      ...state.turnStartSnapshot,
      ap: openingMaxAp,
      maxAp: openingMaxAp,
      allowedSkillIndices: [...state.allowedSkillIndices],
      usableCardIds: [...state.usableCardIds],
      perksByHero: { ...state.perksByHero },
      relicsByHero: { ...state.relicsByHero },
      stageId: state.stageId,
      pocketPrismFreeUsed: state.pocketPrismFreeUsed,
      windCharmFirstGaleUsed: state.windCharmFirstGaleUsed,
      swiftBeaconUsedThisTurn: state.swiftBeaconUsedThisTurn
    }
  }

  return state
}

/**
 * Record a stage clear:
 * - First clear pays full `rewardGold` and optionally grants one free themed pack.
 * - Replays pay 50% `rewardGold` and never grant free packs.
 */
export function recordArenaStageClear(
  progress: ArenaProgressState,
  stageId: string,
  rewardGold: number,
  rewardPackId?: ArenaThemedPackId
): ArenaStageClearResult {
  const trimmedStageId = typeof stageId === 'string' ? stageId.trim() : ''
  if (trimmedStageId.length === 0) {
    return {
      ok: false,
      stageId: trimmedStageId,
      firstClear: false,
      goldAwarded: 0,
      reason: 'invalid_stage'
    }
  }

  const safeGold = normalizeNonNegativeInt(rewardGold)
  const alreadyCleared = progress.clearedStageIds.includes(trimmedStageId)
  if (alreadyCleared) {
    const replayGold = Math.floor(safeGold * ARENA_REPLAY_GOLD_RATIO)
    progress.gold += replayGold
    return {
      ok: true,
      stageId: trimmedStageId,
      firstClear: false,
      goldAwarded: replayGold
    }
  }

  progress.clearedStageIds.push(trimmedStageId)
  progress.gold += safeGold

  if (rewardPackId !== undefined && isArenaThemedPackId(rewardPackId)) {
    const packResult = openThemedArenaPack(progress, rewardPackId, { free: true })
    return {
      ok: true,
      stageId: trimmedStageId,
      firstClear: true,
      goldAwarded: safeGold,
      pack: packResult
    }
  }

  return {
    ok: true,
    stageId: trimmedStageId,
    firstClear: true,
    goldAwarded: safeGold
  }
}

function sanitizeCardList(
  raw: unknown
): ArenaExtendedCardId[] {
  if (!Array.isArray(raw)) return []
  const cards: ArenaExtendedCardId[] = []
  for (const entry of raw) {
    if (isArenaExtendedCardId(entry) && !cards.includes(entry)) {
      cards.push(entry)
    }
  }
  return cards
}

function sanitizeRelicList(raw: unknown): ArenaRelicId[] {
  if (!Array.isArray(raw)) return []
  const relics: ArenaRelicId[] = []
  for (const entry of raw) {
    if (isArenaRelicId(entry) && !relics.includes(entry)) {
      relics.push(entry)
    }
  }
  return relics
}

function sanitizePerkList(raw: unknown): ArenaHeroPerkId[] {
  if (!Array.isArray(raw)) return []
  const perks: ArenaHeroPerkId[] = []
  for (const entry of raw) {
    if (isArenaHeroPerkId(entry) && !perks.includes(entry)) {
      perks.push(entry)
    }
  }
  return perks
}

function sanitizeStageList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const cleared: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (trimmed.length > 0 && !cleared.includes(trimmed)) {
      cleared.push(trimmed)
    }
  }
  return cleared
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readRecordField(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) return undefined
  return record[key]
}

function sanitizeOwnedCards(raw: unknown): ArenaExtendedCardId[] {
  const owned: ArenaExtendedCardId[] = [...ARENA_CORE_CARD_IDS]
  const parsed = sanitizeCardList(raw)
  for (const cardId of parsed) {
    if (!owned.includes(cardId)) owned.push(cardId)
  }
  return owned
}

function sanitizeDeck(raw: unknown, ownedCards: readonly ArenaExtendedCardId[]): ArenaExtendedCardId[] {
  const deck: ArenaExtendedCardId[] = []
  const parsed = sanitizeCardList(raw)
  for (const cardId of parsed) {
    if (ownedCards.includes(cardId) && !deck.includes(cardId) && deck.length < MAX_ARENA_DECK_SIZE) {
      deck.push(cardId)
    }
  }
  for (const coreId of ARENA_CORE_CARD_IDS) {
    if (deck.length >= MIN_ARENA_DECK_SIZE) break
    if (ownedCards.includes(coreId) && !deck.includes(coreId)) {
      deck.push(coreId)
    }
  }
  for (const ownedId of ownedCards) {
    if (deck.length >= MIN_ARENA_DECK_SIZE) break
    if (!deck.includes(ownedId)) deck.push(ownedId)
  }
  return deck
}

function sanitizeHeroPerks(
  raw: unknown,
  unlockedPerks: readonly ArenaHeroPerkId[]
): Record<ArenaHeroKey, ArenaHeroPerkId | null> {
  const loadouts = createHeroLoadouts<ArenaHeroPerkId>()
  if (!isRecord(raw)) return loadouts
  for (const heroKey of ARENA_CORE_HERO_KEYS) {
    const value = readRecordField(raw, heroKey)
    if (!isArenaHeroPerkId(value)) continue
    if (!unlockedPerks.includes(value)) continue
    if (ARENA_HERO_PERK_BY_ID[value].heroKey !== heroKey) continue
    loadouts[heroKey] = value
  }
  return loadouts
}

function sanitizeHeroRelics(
  raw: unknown,
  unlockedRelics: readonly ArenaRelicId[]
): Record<ArenaHeroKey, ArenaRelicId | null> {
  const loadouts = createHeroLoadouts<ArenaRelicId>()
  const used = new Set<ArenaRelicId>()
  if (!isRecord(raw)) return loadouts
  for (const heroKey of ARENA_CORE_HERO_KEYS) {
    const value = readRecordField(raw, heroKey)
    if (!isArenaRelicId(value)) continue
    if (!unlockedRelics.includes(value)) continue
    if (!canHeroEquipRelic(value, heroKey)) continue
    if (used.has(value)) continue
    used.add(value)
    loadouts[heroKey] = value
  }
  return loadouts
}

function cloneProgress(progress: ArenaProgressState): ArenaProgressState {
  return {
    gold: normalizeNonNegativeInt(progress.gold),
    rngState: normalizeSeed(progress.rngState),
    openedPackCount: normalizeNonNegativeInt(progress.openedPackCount),
    ownedCards: sanitizeOwnedCards(progress.ownedCards),
    deck: sanitizeDeck(progress.deck, sanitizeOwnedCards(progress.ownedCards)),
    unlockedRelics: sanitizeRelicList(progress.unlockedRelics),
    unlockedPerks: sanitizePerkList(progress.unlockedPerks),
    heroPerks: sanitizeHeroPerks(progress.heroPerks, sanitizePerkList(progress.unlockedPerks)),
    heroRelics: sanitizeHeroRelics(progress.heroRelics, sanitizeRelicList(progress.unlockedRelics)),
    clearedStageIds: sanitizeStageList(progress.clearedStageIds)
  }
}

export function serializeArenaProgress(progress: ArenaProgressState): string {
  return JSON.stringify(cloneProgress(progress))
}

export function deserializeArenaProgress(raw: unknown): ArenaProgressState {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    if (raw.trim().length === 0) return createInitialArenaProgress()
    try {
      parsed = JSON.parse(raw)
    } catch {
      return createInitialArenaProgress()
    }
  }
  if (!isRecord(parsed)) return createInitialArenaProgress()

  const fallback = createInitialArenaProgress()
  const rawGold = readRecordField(parsed, 'gold')
  const rawRng = readRecordField(parsed, 'rngState')
  const rawOpened = readRecordField(parsed, 'openedPackCount')
  const ownedCards = sanitizeOwnedCards(readRecordField(parsed, 'ownedCards'))
  const deck = sanitizeDeck(readRecordField(parsed, 'deck'), ownedCards)
  const unlockedRelics = sanitizeRelicList(readRecordField(parsed, 'unlockedRelics'))
  const unlockedPerks = sanitizePerkList(readRecordField(parsed, 'unlockedPerks'))

  return {
    gold: typeof rawGold === 'number' ? normalizeNonNegativeInt(rawGold) : fallback.gold,
    rngState: typeof rawRng === 'number' ? normalizeSeed(rawRng) : fallback.rngState,
    openedPackCount:
      typeof rawOpened === 'number' ? normalizeNonNegativeInt(rawOpened) : fallback.openedPackCount,
    ownedCards,
    deck,
    unlockedRelics,
    unlockedPerks,
    heroPerks: sanitizeHeroPerks(readRecordField(parsed, 'heroPerks'), unlockedPerks),
    heroRelics: sanitizeHeroRelics(readRecordField(parsed, 'heroRelics'), unlockedRelics),
    clearedStageIds: sanitizeStageList(readRecordField(parsed, 'clearedStageIds'))
  }
}
