import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_CARDS,
  ARENA_MAX_AP,
  applyImpulse,
  createArenaState,
  executeArenaAction,
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaShardAt,
  getArenaSkillTargetTiles,
  getArenaUnit,
  playArenaCard,
  restartArena
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type { ArenaHeroKey, ArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import { createArenaStateForCampaignStage } from '../examples/crownshard/crownshard/arena-campaign.ts'
import { terrainElevation, terrainWalkable } from '../examples/crownshard/crownshard/types.ts'
import type { GridCell, TileTerrain } from '../examples/crownshard/crownshard/types.ts'
import {
  ARENA_CARD_EXTENDED_BY_ID,
  ARENA_CORE_CARD_IDS,
  ARENA_CORE_HERO_KEYS,
  ARENA_EXTENDED_CARDS,
  ARENA_HERO_BASE_PERKS,
  ARENA_HERO_PERKS,
  ARENA_HERO_PERK_BY_ID,
  ARENA_HERO_PERK_LIST,
  ARENA_RELICS,
  ARENA_RELIC_BY_ID,
  ARENA_THEMED_PACKS,
  ARENA_THEMED_PACK_BY_ID,
  ARENA_THEMED_PACK_COST,
  MAX_ARENA_DECK_SIZE,
  MIN_ARENA_DECK_SIZE,
  applyArenaLoadout,
  createInitialArenaProgress,
  deserializeArenaProgress,
  equipArenaHeroPerk,
  equipArenaHeroRelic,
  getArenaPackItemKind,
  getArenaPackItemName,
  isArenaPackComplete,
  isArenaPackItemOwned,
  openThemedArenaPack,
  recordArenaStageClear,
  serializeArenaProgress,
  toggleArenaDeckCard
} from '../examples/crownshard/crownshard/arena-perks.ts'
import type {
  ArenaHeroPerkId,
  ArenaPackItemId,
  ArenaProgressState,
  ArenaRelicId,
  ArenaThemedPackId
} from '../examples/crownshard/crownshard/arena-perks.ts'

const FORBIDDEN_STAT_KEY = /^(atk|attack|hp|maxHp|maxHealth|health|defense|def|power|strength|stat|stats|statBonus)$/i

function assertNoRawStatKeys(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoRawStatKeys(value[i], `${path}[${i}]`)
    }
    return
  }
  if (typeof value !== 'object' || value === null) return
  for (const [key, child] of Object.entries(value)) {
    assert.equal(
      FORBIDDEN_STAT_KEY.test(key),
      false,
      `raw stat-like field ${path}.${key} must not exist`
    )
    assertNoRawStatKeys(child, `${path}.${key}`)
  }
}

function openUntilPackComplete(
  progress: ArenaProgressState,
  packId: ArenaThemedPackId
): ArenaPackItemId[] {
  const pulled: ArenaPackItemId[] = []
  let guard = 0
  while (!isArenaPackComplete(progress, packId) && guard < 20) {
    const result = openThemedArenaPack(progress, packId)
    assert.equal(result.ok, true)
    pulled.push(...result.items)
    guard += 1
  }
  assert.equal(isArenaPackComplete(progress, packId), true)
  return pulled
}

function unlockEverything(progress: ArenaProgressState): void {
  for (const pack of ARENA_THEMED_PACKS) {
    openUntilPackComplete(progress, pack.id)
  }
}

function makeFlatCell(
  col: number,
  row: number,
  terrain: TileTerrain = 'stone',
  heightLevel = 0
): GridCell {
  const h = terrain === 'void' ? -1 : heightLevel
  return {
    col,
    row,
    terrain,
    elevation: terrainElevation(terrain, h),
    walkable: terrainWalkable(terrain),
    heightLevel: h
  }
}

function flattenArena(state: ArenaState): void {
  for (let row = 0; row < state.rows; row++) {
    for (let col = 0; col < state.cols; col++) {
      state.cells[row][col] = makeFlatCell(col, row)
    }
  }
}

function makeFlatArena(): ArenaState {
  const state = createArenaState(0)
  flattenArena(state)
  state.shards = []
  return state
}

function equipPerk(state: ArenaState, heroKey: ArenaHeroKey, perkId: string): void {
  state.perksByHero = { ...state.perksByHero, [heroKey]: perkId }
}

function equipRelic(state: ArenaState, heroKey: ArenaHeroKey, relicId: string): void {
  state.relicsByHero = { ...state.relicsByHero, [heroKey]: relicId }
}

function parkHeroes(state: ArenaState): void {
  const aldric = getArenaUnit(state, 'hero_aldric')
  const lyra = getArenaUnit(state, 'hero_lyra')
  const vesper = getArenaUnit(state, 'hero_vesper')
  assert.ok(aldric && lyra && vesper)
  aldric.col = 0
  aldric.row = 5
  lyra.col = 1
  lyra.row = 5
  vesper.col = 2
  vesper.row = 5
}

function parkEnemies(state: ArenaState): void {
  const orc = getArenaUnit(state, 'enemy_1')
  const archer = getArenaUnit(state, 'enemy_2')
  const pyro = getArenaUnit(state, 'enemy_3')
  assert.ok(orc && archer && pyro)
  orc.col = 6
  orc.row = 0
  archer.col = 6
  archer.row = 1
  pyro.col = 6
  pyro.row = 2
}

test('metadata: 3 base perks + 6 branch hero perks with zero raw stat fields', () => {
  assert.equal(ARENA_HERO_PERK_LIST.length, 6)
  assert.equal(new Set(ARENA_HERO_PERK_LIST.map((perk) => perk.id)).size, 6)

  for (const heroKey of ARENA_CORE_HERO_KEYS) {
    const base = ARENA_HERO_BASE_PERKS[heroKey]
    assert.equal(base.heroKey, heroKey)
    assert.equal(base.tier, 'base')
    assert.equal(base.rank, 1)

    const branches = ARENA_HERO_PERKS[heroKey]
    assert.equal(branches.length, 2)
    for (const perk of branches) {
      assert.equal(perk.heroKey, heroKey)
      assert.equal(perk.tier, 'branch')
      assert.equal(perk.rank, 2)
      assert.equal(ARENA_HERO_PERK_BY_ID[perk.id], perk)
      assert.equal(perk.effect.kind, perk.id)
      assert.ok(perk.desc.length > 20)
      const pack = ARENA_THEMED_PACK_BY_ID[perk.packId]
      assert.ok(pack.pool.includes(perk.id))
    }
  }

  assert.deepEqual(
    ARENA_HERO_PERKS.aldric.map((perk) => perk.id),
    ['juggernaut_ram', 'living_wall']
  )
  assert.deepEqual(
    ARENA_HERO_PERKS.vesper.map((perk) => perk.id),
    ['phase_safe_meteor', 'shattercore_well']
  )
  assert.deepEqual(
    ARENA_HERO_PERKS.lyra.map((perk) => perk.id),
    ['prism_ricochet', 'swift_beacon']
  )

  assertNoRawStatKeys(ARENA_HERO_BASE_PERKS, 'ARENA_HERO_BASE_PERKS')
  assertNoRawStatKeys(ARENA_HERO_PERKS, 'ARENA_HERO_PERKS')
})

test('metadata: 6 tactical relics are pure rule-changers mapped to themed pools', () => {
  assert.equal(ARENA_RELICS.length, 6)
  assert.equal(new Set(ARENA_RELICS.map((relic) => relic.id)).size, 6)

  for (const relic of ARENA_RELICS) {
    assert.equal(ARENA_RELIC_BY_ID[relic.id], relic)
    assert.equal(relic.effect.kind, relic.id)
    assert.ok(relic.desc.length > 10)
    const pack = ARENA_THEMED_PACK_BY_ID[relic.packId]
    assert.ok(pack.pool.includes(relic.id))
  }

  const ids = ARENA_RELICS.map((relic) => relic.id)
  assert.deepEqual(ids, [
    'iron_greaves',
    'chain_catalyst',
    'prism_lens',
    'pocket_prism',
    'wind_charm',
    'tactician_sigil'
  ])
  assertNoRawStatKeys(ARENA_RELICS, 'ARENA_RELICS')
})

test('metadata: 8 extended cards (4 core aligned with arena-sim + 4 pack gambits)', () => {
  assert.equal(ARENA_EXTENDED_CARDS.length, 8)
  assert.equal(ARENA_CARDS.length, 4)
  assert.deepEqual(
    ARENA_EXTENDED_CARDS.map((card) => card.id),
    [
      'deploy_prism',
      'deploy_pulse',
      'gale_shift',
      'prism_twist',
      'twin_twist',
      'phase_swap',
      'aftershock',
      'shatter_command'
    ]
  )

  for (const core of ARENA_CARDS) {
    const extended = ARENA_CARD_EXTENDED_BY_ID[core.id]
    assert.equal(extended.core, true)
    assert.equal(extended.packId, null)
    assert.equal(extended.name, core.name)
    assert.equal(extended.cost, core.cost)
    assert.equal(extended.desc, core.desc)
    assert.equal(extended.needsDir, core.needsDir)
    assert.deepEqual(ARENA_CORE_CARD_IDS, ARENA_CARDS.map((card) => card.id))
  }

  const expectedCosts: Readonly<Record<string, number>> = {
    deploy_prism: 1,
    deploy_pulse: 1,
    gale_shift: 1,
    prism_twist: 0,
    twin_twist: 1,
    phase_swap: 1,
    aftershock: 1,
    shatter_command: 1
  }
  for (const card of ARENA_EXTENDED_CARDS) {
    assert.equal(card.cost, expectedCosts[card.id])
    assert.equal(ARENA_CARD_EXTENDED_BY_ID[card.id], card)
    if (!card.core) {
      const packId = card.packId
      assert.notEqual(packId, null)
      if (packId !== null) {
        assert.ok(ARENA_THEMED_PACK_BY_ID[packId].pool.some((itemId) => itemId === card.id))
      }
    }
  }
  assert.equal(ARENA_CARD_EXTENDED_BY_ID.aftershock.needsDir, true)
  assert.equal(ARENA_CARD_EXTENDED_BY_ID.twin_twist.needsDir, false)
  assert.equal(ARENA_CARD_EXTENDED_BY_ID.phase_swap.needsDir, false)
  assert.equal(ARENA_CARD_EXTENDED_BY_ID.shatter_command.needsDir, false)
  assertNoRawStatKeys(ARENA_EXTENDED_CARDS, 'ARENA_EXTENDED_CARDS')
})

test('metadata: 3 themed packs with exact pools, costs, and unique cross-pack ownership', () => {
  assert.equal(ARENA_THEMED_PACKS.length, 3)
  for (const pack of ARENA_THEMED_PACKS) {
    assert.equal(pack.cost, ARENA_THEMED_PACK_COST)
    assert.equal(pack.cost, 120)
    assert.equal(pack.drops, 2)
    assert.equal(ARENA_THEMED_PACK_BY_ID[pack.id], pack)
  }

  assert.deepEqual(ARENA_THEMED_PACK_BY_ID.prism_pack.pool, [
    'twin_twist',
    'prism_lens',
    'pocket_prism',
    'prism_ricochet',
    'phase_safe_meteor'
  ])
  assert.deepEqual(ARENA_THEMED_PACK_BY_ID.seismic_pack.pool, [
    'aftershock',
    'shatter_command',
    'chain_catalyst',
    'iron_greaves',
    'juggernaut_ram',
    'shattercore_well'
  ])
  assert.deepEqual(ARENA_THEMED_PACK_BY_ID.tempest_pack.pool, [
    'phase_swap',
    'wind_charm',
    'tactician_sigil',
    'living_wall',
    'swift_beacon'
  ])
  assert.equal(ARENA_THEMED_PACK_BY_ID.prism_pack.name, 'Prism Pack')
  assert.equal(ARENA_THEMED_PACK_BY_ID.seismic_pack.name, 'Seismic Pack')
  assert.equal(ARENA_THEMED_PACK_BY_ID.tempest_pack.name, 'Tempest Pack')

  const seen = new Set<string>()
  for (const pack of ARENA_THEMED_PACKS) {
    for (const itemId of pack.pool) {
      assert.equal(seen.has(itemId), false, `${itemId} should belong to only one pack`)
      seen.add(itemId)
      assert.ok(getArenaPackItemName(itemId).length > 0)
    }
  }
  assert.equal(seen.size, 16)

  assert.equal(getArenaPackItemKind('twin_twist'), 'card')
  assert.equal(getArenaPackItemKind('iron_greaves'), 'relic')
  assert.equal(getArenaPackItemKind('swift_beacon'), 'perk')
})

test('initial progress starts clean: 0 gold, core deck, no unlocks or clears', () => {
  const progress = createInitialArenaProgress(42)
  assert.equal(progress.gold, 0)
  assert.deepEqual(progress.deck, ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist'])
  assert.deepEqual(progress.ownedCards, progress.deck)
  assert.deepEqual(progress.unlockedRelics, [])
  assert.deepEqual(progress.unlockedPerks, [])
  assert.deepEqual(progress.clearedStageIds, [])
  assert.deepEqual(progress.heroPerks, { aldric: null, vesper: null, lyra: null })
  assert.deepEqual(progress.heroRelics, { aldric: null, vesper: null, lyra: null })
  assert.equal(MIN_ARENA_DECK_SIZE, 4)
  assert.equal(MAX_ARENA_DECK_SIZE, 6)
})

test('pack opening is deterministic per seed and rejects insufficient gold without consuming state', () => {
  const a = createInitialArenaProgress(2026)
  const b = createInitialArenaProgress(2026)
  a.gold = 120
  b.gold = 120

  const resultA = openThemedArenaPack(a, 'seismic_pack')
  const resultB = openThemedArenaPack(b, 'seismic_pack')
  assert.equal(resultA.ok, true)
  assert.equal(resultA.items.length, 2)
  assert.deepEqual(resultA, resultB)
  assert.equal(a.gold, 0)
  assert.equal(serializeArenaProgress(a), serializeArenaProgress(b))

  const broke = createInitialArenaProgress(2026)
  broke.gold = 119
  const before = serializeArenaProgress(broke)
  const rejected = openThemedArenaPack(broke, 'prism_pack')
  assert.equal(rejected.ok, false)
  assert.equal(rejected.reason, 'insufficient_gold')
  assert.deepEqual(rejected.items, [])
  assert.equal(rejected.packCompleted, false)
  assert.equal(rejected.goldRefunded, 0)
  assert.equal(serializeArenaProgress(broke), before)

  const fresh = createInitialArenaProgress(2026)
  assert.equal(openThemedArenaPack(fresh, 'prism_pack').ok, false)
})

test('pack duplicate protection: completes each pool without duplicate unlocks and refunds 50%', () => {
  const progress = createInitialArenaProgress(7)
  progress.gold = 10000
  const pulled = openUntilPackComplete(progress, 'prism_pack')
  assert.deepEqual(
    [...pulled].sort(),
    [...ARENA_THEMED_PACK_BY_ID.prism_pack.pool].sort()
  )
  assert.equal(pulled.length, ARENA_THEMED_PACK_BY_ID.prism_pack.pool.length)
  assert.equal(new Set(pulled).size, pulled.length)
  for (const itemId of pulled) {
    assert.equal(isArenaPackItemOwned(progress, itemId), true)
  }

  const goldBeforeCompleted = progress.gold
  const completed = openThemedArenaPack(progress, 'prism_pack')
  assert.equal(completed.ok, true)
  assert.equal(completed.packCompleted, true)
  assert.deepEqual(completed.items, [])
  assert.equal(completed.goldRefunded, 60)
  assert.equal(progress.gold, goldBeforeCompleted - 120 + 60)

  // Only one item remains: final pull yields it, marks completion, and never duplicates.
  const seismic = createInitialArenaProgress(99)
  seismic.gold = 10000
  const seismicPulled = openUntilPackComplete(seismic, 'seismic_pack')
  assert.equal(new Set(seismicPulled).size, 6)
  assert.equal(isArenaPackComplete(seismic, 'seismic_pack'), true)

  const tempest = createInitialArenaProgress(5)
  tempest.gold = 10000
  const first = openThemedArenaPack(tempest, 'tempest_pack')
  const second = openThemedArenaPack(tempest, 'tempest_pack')
  const third = openThemedArenaPack(tempest, 'tempest_pack')
  assert.equal(first.items.length, 2)
  assert.equal(second.items.length, 2)
  assert.equal(third.items.length, 1)
  assert.equal(third.packCompleted, true)
  assert.equal(third.goldRefunded, 0)
  const combined = [...first.items, ...second.items, ...third.items]
  assert.equal(new Set(combined).size, 5)
})

test('free packs do not deduct gold and still refund 50% when pool is already complete', () => {
  const progress = createInitialArenaProgress(11)
  progress.gold = 0
  const freeOpen = openThemedArenaPack(progress, 'tempest_pack', { free: true })
  assert.equal(freeOpen.ok, true)
  assert.equal(freeOpen.items.length, 2)
  assert.equal(progress.gold, 0)

  const boolFree = openThemedArenaPack(progress, 'tempest_pack', true)
  assert.equal(boolFree.ok, true)
  assert.equal(boolFree.items.length, 2)

  const last = openThemedArenaPack(progress, 'tempest_pack', true)
  assert.equal(last.items.length, 1)
  assert.equal(last.packCompleted, true)

  const refund = openThemedArenaPack(progress, 'tempest_pack', true)
  assert.equal(refund.ok, true)
  assert.equal(refund.packCompleted, true)
  assert.equal(refund.goldRefunded, 60)
  assert.equal(progress.gold, 60)
})

test('slim deck bounds: 4 minimum, 6 maximum, only owned cards toggleable', () => {
  const progress = createInitialArenaProgress(3)
  const unowned = toggleArenaDeckCard(progress, 'twin_twist')
  assert.equal(unowned.ok, false)
  assert.equal(unowned.reason, 'card_not_owned')

  const removeCore = toggleArenaDeckCard(progress, 'deploy_prism')
  assert.equal(removeCore.ok, false)
  assert.equal(removeCore.reason, 'deck_min_size')
  assert.equal(progress.deck.length, 4)

  progress.gold = 5000
  unlockEverything(progress)
  assert.equal(progress.ownedCards.length, 8)

  assert.equal(toggleArenaDeckCard(progress, 'twin_twist').ok, true)
  assert.equal(toggleArenaDeckCard(progress, 'phase_swap').ok, true)
  assert.equal(progress.deck.length, 6)

  const overMax = toggleArenaDeckCard(progress, 'aftershock')
  assert.equal(overMax.ok, false)
  assert.equal(overMax.reason, 'deck_max_size')
  assert.equal(progress.deck.length, 6)

  assert.equal(toggleArenaDeckCard(progress, 'twin_twist').ok, true)
  assert.equal(progress.deck.length, 5)
  assert.equal(toggleArenaDeckCard(progress, 'phase_swap').ok, true)
  assert.equal(progress.deck.length, 4)
  assert.equal(toggleArenaDeckCard(progress, 'deploy_pulse').ok, false)
})

test('hero perk equip validates ownership, hero class, unlock, and swaps branches horizontally', () => {
  const progress = createInitialArenaProgress(4)
  const locked = equipArenaHeroPerk(progress, 'aldric', 'juggernaut_ram')
  assert.equal(locked.ok, false)
  assert.equal(locked.reason, 'perk_locked')

  progress.gold = 5000
  unlockEverything(progress)

  const wrongHero = equipArenaHeroPerk(progress, 'aldric', 'swift_beacon')
  assert.equal(wrongHero.ok, false)
  assert.equal(wrongHero.reason, 'wrong_hero')

  const equipped = equipArenaHeroPerk(progress, 'aldric', 'juggernaut_ram')
  assert.equal(equipped.ok, true)
  assert.equal(progress.heroPerks.aldric, 'juggernaut_ram')

  const swapped = equipArenaHeroPerk(progress, 'aldric', 'living_wall')
  assert.equal(swapped.ok, true)
  assert.equal(progress.heroPerks.aldric, 'living_wall')

  const unequipped = equipArenaHeroPerk(progress, 'aldric', null)
  assert.equal(unequipped.ok, true)
  assert.equal(progress.heroPerks.aldric, null)

  const heroMap: readonly [ArenaHeroKey, ArenaHeroPerkId, ArenaHeroPerkId][] = [
    ['aldric', 'juggernaut_ram', 'living_wall'],
    ['vesper', 'phase_safe_meteor', 'shattercore_well'],
    ['lyra', 'prism_ricochet', 'swift_beacon']
  ]
  for (const [heroKey, first, second] of heroMap) {
    assert.equal(equipArenaHeroPerk(progress, heroKey, first).ok, true)
    assert.equal(progress.heroPerks[heroKey], first)
    assert.equal(equipArenaHeroPerk(progress, heroKey, second).ok, true)
    assert.equal(progress.heroPerks[heroKey], second)
  }
})

test('relic equip enforces unlock and cleanly swaps unique owner between heroes', () => {
  const progress = createInitialArenaProgress(8)
  const locked = equipArenaHeroRelic(progress, 'aldric', 'iron_greaves')
  assert.equal(locked.ok, false)
  assert.equal(locked.reason, 'relic_locked')

  progress.gold = 5000
  unlockEverything(progress)

  const first = equipArenaHeroRelic(progress, 'aldric', 'iron_greaves')
  assert.equal(first.ok, true)
  assert.equal(progress.heroRelics.aldric, 'iron_greaves')
  assert.equal(progress.heroRelics.lyra, null)

  const moved = equipArenaHeroRelic(progress, 'lyra', 'iron_greaves')
  assert.equal(moved.ok, true)
  assert.equal(moved.displacedHeroKey, 'aldric')
  assert.equal(progress.heroRelics.aldric, null)
  assert.equal(progress.heroRelics.lyra, 'iron_greaves')

  const other = equipArenaHeroRelic(progress, 'vesper', 'wind_charm')
  assert.equal(other.ok, true)
  assert.equal(progress.heroRelics.vesper, 'wind_charm')

  // Hero-specific relic (prism_lens -> Lyra only) rejects mismatched heroes
  const wrongAldric = equipArenaHeroRelic(progress, 'aldric', 'prism_lens')
  assert.equal(wrongAldric.ok, false)
  assert.equal(wrongAldric.reason, 'wrong_hero')
  assert.equal(progress.heroRelics.aldric, null)

  const wrongVesper = equipArenaHeroRelic(progress, 'vesper', 'prism_lens')
  assert.equal(wrongVesper.ok, false)
  assert.equal(wrongVesper.reason, 'wrong_hero')
  assert.equal(progress.heroRelics.vesper, 'wind_charm')

  const lyraPrism = equipArenaHeroRelic(progress, 'lyra', 'prism_lens')
  assert.equal(lyraPrism.ok, true)
  assert.equal(progress.heroRelics.lyra, 'prism_lens')

  const cleared = equipArenaHeroRelic(progress, 'lyra', null)
  assert.equal(cleared.ok, true)
  assert.equal(progress.heroRelics.lyra, null)

  const relicIds: readonly ArenaRelicId[] = [
    'iron_greaves',
    'chain_catalyst',
    'prism_lens',
    'pocket_prism',
    'wind_charm',
    'tactician_sigil'
  ]
  for (const relicId of relicIds) {
    const targetHero = ARENA_RELIC_BY_ID[relicId].heroKey ?? 'vesper'
    assert.equal(equipArenaHeroRelic(progress, targetHero, relicId).ok, true)
    assert.equal(progress.heroRelics[targetHero], relicId)
  }
})

test('stage clear rewards: first clear pays full gold + free pack, replays pay 50% with no free pack', () => {
  const progress = createInitialArenaProgress(12)
  const invalid = recordArenaStageClear(progress, '   ', 100, 'prism_pack')
  assert.equal(invalid.ok, false)
  assert.equal(invalid.reason, 'invalid_stage')
  assert.deepEqual(progress.clearedStageIds, [])

  const first = recordArenaStageClear(progress, 'border_watch', 160, 'prism_pack')
  assert.equal(first.ok, true)
  assert.equal(first.firstClear, true)
  assert.equal(first.goldAwarded, 160)
  assert.ok(first.pack !== undefined)
  assert.equal(first.pack.ok, true)
  assert.equal(first.pack.items.length, 2)
  assert.equal(first.pack.goldRefunded, 0)
  assert.equal(progress.gold, 160)
  assert.deepEqual(progress.clearedStageIds, ['border_watch'])

  const goldAfterFirst = progress.gold
  const ownedAfterFirst = progress.ownedCards.length + progress.unlockedRelics.length + progress.unlockedPerks.length
  const replay = recordArenaStageClear(progress, 'border_watch', 160, 'prism_pack')
  assert.equal(replay.ok, true)
  assert.equal(replay.firstClear, false)
  assert.equal(replay.goldAwarded, 80)
  assert.equal(replay.pack, undefined)
  assert.equal(progress.gold, goldAfterFirst + 80)
  assert.equal(
    progress.ownedCards.length + progress.unlockedRelics.length + progress.unlockedPerks.length,
    ownedAfterFirst
  )
  assert.deepEqual(progress.clearedStageIds, ['border_watch'])

  const late = recordArenaStageClear(progress, 'frostspire_pass', 0)
  assert.equal(late.firstClear, true)
  assert.equal(late.goldAwarded, 0)
  assert.equal(late.pack, undefined)
})

test('save/load round-trips cleanly and corrupted or missing data falls back safely', () => {
  const progress = createInitialArenaProgress(77)
  progress.gold = 5000
  unlockEverything(progress)
  progress.gold = 280
  const firstPull = openThemedArenaPack(progress, 'seismic_pack')
  assert.equal(firstPull.ok, true)
  assert.equal(firstPull.packCompleted, true)
  recordArenaStageClear(progress, 'border_watch', 100, 'prism_pack')
  equipArenaHeroRelic(progress, 'aldric', 'iron_greaves')
  equipArenaHeroPerk(progress, 'aldric', 'juggernaut_ram')
  const coreCardIds = new Set<string>(ARENA_CORE_CARD_IDS)
  const firstOwnedCard = progress.ownedCards.find((cardId) => !coreCardIds.has(cardId))
  if (firstOwnedCard) {
    toggleArenaDeckCard(progress, firstOwnedCard)
  }

  const raw = serializeArenaProgress(progress)
  const restored = deserializeArenaProgress(raw)
  assert.deepEqual(restored, progress)
  assert.equal(restored.gold, progress.gold)
  assert.equal(restored.heroRelics.aldric, 'iron_greaves')
  assert.equal(restored.heroPerks.aldric, 'juggernaut_ram')
  assert.deepEqual(restored.deck, progress.deck)
  assert.equal(serializeArenaProgress(restored), raw)

  const fallbackDefault = createInitialArenaProgress()
  assert.deepEqual(deserializeArenaProgress(null), fallbackDefault)
  assert.deepEqual(deserializeArenaProgress(''), fallbackDefault)
  assert.deepEqual(deserializeArenaProgress('{broken json'), fallbackDefault)
  assert.deepEqual(deserializeArenaProgress([]), fallbackDefault)
  assert.deepEqual(deserializeArenaProgress({}), fallbackDefault)

  const corrupted = deserializeArenaProgress({
    gold: -50,
    rngState: 'nope',
    openedPackCount: -3,
    ownedCards: ['deploy_prism', 'twin_twist', 'bogus_card', 'twin_twist'],
    deck: ['twin_twist', 'bogus_card', 'deploy_pulse'],
    unlockedRelics: ['iron_greaves', 'bogus_relic', 'iron_greaves'],
    unlockedPerks: ['swift_beacon', 'not_a_perk'],
    heroPerks: { aldric: 'swift_beacon', lyra: 'swift_beacon', vesper: 42 },
    heroRelics: { aldric: 'iron_greaves', lyra: 'iron_greaves' },
    clearedStageIds: [' border_watch ', '', 'border_watch', 9]
  })
  assert.equal(corrupted.gold, 0)
  assert.equal(corrupted.openedPackCount, 0)
  assert.deepEqual(corrupted.ownedCards, ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist', 'twin_twist'])
  assert.equal(corrupted.deck.length, MIN_ARENA_DECK_SIZE)
  assert.ok(corrupted.deck.includes('twin_twist'))
  assert.deepEqual(corrupted.unlockedRelics, ['iron_greaves'])
  assert.deepEqual(corrupted.unlockedPerks, ['swift_beacon'])
  assert.equal(corrupted.heroPerks.aldric, null)
  assert.equal(corrupted.heroPerks.lyra, 'swift_beacon')
  assert.equal(corrupted.heroRelics.aldric, 'iron_greaves')
  assert.equal(corrupted.heroRelics.lyra, null)
  assert.deepEqual(corrupted.clearedStageIds, ['border_watch'])

  const mismatchedRelic = deserializeArenaProgress({
    unlockedRelics: ['prism_lens'],
    heroRelics: { aldric: 'prism_lens', vesper: 'prism_lens', lyra: 'prism_lens' }
  })
  assert.equal(mismatchedRelic.heroRelics.aldric, null)
  assert.equal(mismatchedRelic.heroRelics.vesper, null)
  assert.equal(mismatchedRelic.heroRelics.lyra, 'prism_lens')
})

test('applyArenaLoadout gates extended cards behind full core access and stamps perks/relics', () => {
  const progress = createInitialArenaProgress(21)
  progress.gold = 10000
  unlockEverything(progress)
  assert.equal(toggleArenaDeckCard(progress, 'twin_twist').ok, true)
  assert.equal(toggleArenaDeckCard(progress, 'aftershock').ok, true)
  assert.equal(equipArenaHeroPerk(progress, 'aldric', 'juggernaut_ram').ok, true)
  assert.equal(equipArenaHeroRelic(progress, 'aldric', 'iron_greaves').ok, true)

  const stage4 = createArenaStateForCampaignStage('lantern_crypt')
  applyArenaLoadout(stage4, progress)
  assert.deepEqual([...stage4.usableCardIds], ['gale_shift'])
  assert.equal(stage4.perksByHero.aldric, 'juggernaut_ram')
  assert.equal(stage4.relicsByHero.aldric, 'iron_greaves')
  assert.equal(stage4.perksByHero.vesper, null)
  assert.equal(stage4.relicsByHero.vesper, null)

  const stage7 = createArenaStateForCampaignStage('frozen_lake')
  applyArenaLoadout(stage7, progress)
  for (const core of ARENA_CORE_CARD_IDS) {
    assert.ok(stage7.usableCardIds.includes(core))
  }
  assert.ok(stage7.usableCardIds.includes('twin_twist'))
  assert.ok(stage7.usableCardIds.includes('aftershock'))
  assert.equal(stage7.usableCardIds.includes('phase_swap'), false)
  assert.equal(stage7.stageId, 'frozen_lake')

  const stage0 = createArenaStateForCampaignStage('border_watch')
  applyArenaLoadout(stage0, progress)
  assert.deepEqual([...stage0.usableCardIds], [])

  const preset = createArenaState(0)
  applyArenaLoadout(preset, progress, 'lantern_crypt')
  assert.deepEqual([...preset.usableCardIds], ['gale_shift'])
  assert.deepEqual([...preset.allowedSkillIndices], [0])
  assert.equal(preset.stageId, 'lantern_crypt')
})

test('perk juggernaut_ram: Shield Ram pushes 3 tiles and advances Aldric 1 tile', () => {
  const base = makeFlatArena()
  parkHeroes(base)
  parkEnemies(base)
  const baseAldric = getArenaUnit(base, 'hero_aldric')
  const baseOrc = getArenaUnit(base, 'enemy_1')
  assert.ok(baseAldric && baseOrc)
  baseAldric.col = 1; baseAldric.row = 2
  baseOrc.col = 2; baseOrc.row = 2; baseOrc.hp = 7
  for (const u of base.units) {
    if (u.team === 'enemy') {
      u.telegraph = undefined
      u.move = 0
    }
  }
  assert.equal(
    executeArenaAction(base, {
      kind: 'skill',
      unitId: 'hero_aldric',
      skillIndex: 0,
      col: 2,
      row: 2
    }).valid,
    true
  )
  assert.equal(executeArenaAction(base, { kind: 'end_turn' }).valid, true)
  assert.equal(baseOrc.col, 4)
  assert.equal(baseOrc.row, 2)
  assert.equal(baseAldric.col, 1)
  assert.equal(baseAldric.row, 2)

  const boosted = makeFlatArena()
  parkHeroes(boosted)
  parkEnemies(boosted)
  for (const u of boosted.units) {
    if (u.team === 'enemy') {
      u.telegraph = undefined
      u.move = 0
    }
  }
  equipPerk(boosted, 'aldric', 'juggernaut_ram')
  const boostedAldric = getArenaUnit(boosted, 'hero_aldric')
  const boostedOrc = getArenaUnit(boosted, 'enemy_1')
  assert.ok(boostedAldric && boostedOrc)
  boostedAldric.col = 1; boostedAldric.row = 2
  boostedOrc.col = 2; boostedOrc.row = 2; boostedOrc.hp = 7
  assert.equal(
    executeArenaAction(boosted, {
      kind: 'skill',
      unitId: 'hero_aldric',
      skillIndex: 0,
      col: 2,
      row: 2
    }).valid,
    true
  )
  assert.equal(executeArenaAction(boosted, { kind: 'end_turn' }).valid, true)
  assert.equal(boostedOrc.col, 5)
  assert.equal(boostedOrc.row, 2)
  assert.equal(boostedAldric.col, 2)
  assert.equal(boostedAldric.row, 2)
})

test('perk living_wall: Aldric is immovable by knockback', () => {
  const base = makeFlatArena()
  parkHeroes(base)
  parkEnemies(base)
  const baseAldric = getArenaUnit(base, 'hero_aldric')
  assert.ok(baseAldric)
  baseAldric.col = 3; baseAldric.row = 3
  applyImpulse(base, { kind: 'unit', id: 'hero_aldric' }, 'e', 2)
  assert.equal(baseAldric.col, 5)

  const boosted = makeFlatArena()
  parkHeroes(boosted)
  parkEnemies(boosted)
  equipPerk(boosted, 'aldric', 'living_wall')
  const boostedAldric = getArenaUnit(boosted, 'hero_aldric')
  assert.ok(boostedAldric)
  boostedAldric.col = 3; boostedAldric.row = 3
  applyImpulse(boosted, { kind: 'unit', id: 'hero_aldric' }, 'e', 2)
  assert.equal(boostedAldric.col, 3)
  assert.equal(boostedAldric.row, 3)
})

test('perk phase_safe_meteor: allies take 0 DMG and slide 2 tiles', () => {
  const makeSetup = (withPerk: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withPerk) equipPerk(state, 'vesper', 'phase_safe_meteor')
    const aldric = getArenaUnit(state, 'hero_aldric')
    const lyra = getArenaUnit(state, 'hero_lyra')
    const vesper = getArenaUnit(state, 'hero_vesper')
    const orc = getArenaUnit(state, 'enemy_1')
    const archer = getArenaUnit(state, 'enemy_2')
    const pyro = getArenaUnit(state, 'enemy_3')
    assert.ok(aldric && lyra && vesper && orc && archer && pyro)
    vesper.col = 1; vesper.row = 2
    lyra.col = 3; lyra.row = 2
    aldric.col = 3; aldric.row = 3
    orc.col = 0; orc.row = 0; orc.telegraph = undefined; orc.move = 0
    archer.col = 1; archer.row = 0; archer.telegraph = undefined; archer.move = 0
    pyro.col = 2; pyro.row = 0; pyro.telegraph = undefined; pyro.move = 0
    return state
  }

  const base = makeSetup(false)
  assert.equal(
    executeArenaAction(base, { kind: 'skill', unitId: 'hero_vesper', skillIndex: 0, col: 3, row: 2 }).valid,
    true
  )
  assert.equal(executeArenaAction(base, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaUnit(base, 'hero_lyra')?.hp, 4)
  assert.equal(getArenaUnit(base, 'hero_aldric')?.col, 3)
  assert.equal(getArenaUnit(base, 'hero_aldric')?.row, 4)

  const boosted = makeSetup(true)
  assert.equal(
    executeArenaAction(boosted, { kind: 'skill', unitId: 'hero_vesper', skillIndex: 0, col: 3, row: 2 }).valid,
    true
  )
  assert.equal(executeArenaAction(boosted, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaUnit(boosted, 'hero_lyra')?.hp, 5)
  assert.equal(getArenaUnit(boosted, 'hero_aldric')?.col, 3)
  assert.equal(getArenaUnit(boosted, 'hero_aldric')?.row, 5)
})

test('perk shattercore_well: Gravity Well detonates an adjacent Pulse Shard', () => {
  const makeSetup = (withPerk: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withPerk) equipPerk(state, 'vesper', 'shattercore_well')
    state.shards = [{ id: 'pulse', kind: 'pulse', col: 3, row: 1, facing: 's' }]
    parkHeroes(state)
    parkEnemies(state)
    const vesper = getArenaUnit(state, 'hero_vesper')
    assert.ok(vesper)
    vesper.col = 3; vesper.row = 5
    return state
  }

  const base = makeSetup(false)
  for (const u of base.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
  assert.equal(
    executeArenaAction(base, {
      kind: 'skill',
      unitId: 'hero_vesper',
      skillIndex: 1,
      col: 3,
      row: 2
    }).valid,
    true
  )
  const baseResult = executeArenaAction(base, { kind: 'end_turn' })
  assert.equal(baseResult.valid, true)
  assert.equal(baseResult.events.some((e) => e.kind === 'pulse_detonate'), false)
  assert.equal(base.shards.some((s) => s.id === 'pulse'), true)

  const boosted = makeSetup(true)
  for (const u of boosted.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
  assert.equal(
    executeArenaAction(boosted, {
      kind: 'skill',
      unitId: 'hero_vesper',
      skillIndex: 1,
      col: 3,
      row: 2
    }).valid,
    true
  )
  const boostedResult = executeArenaAction(boosted, { kind: 'end_turn' })
  assert.equal(boostedResult.valid, true)
  assert.equal(boostedResult.events.some((e) => e.kind === 'pulse_detonate'), true)
  assert.equal(boosted.shards.some((s) => s.id === 'pulse'), false)
})

test('perk prism_ricochet: refracted Kinetic Shot pushes 2 tiles', () => {
  const makeSetup = (withPerk: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withPerk) equipPerk(state, 'lyra', 'prism_ricochet')
    state.shards = [{ id: 'p', kind: 'prism', col: 3, row: 3, facing: 'n' }]
    parkHeroes(state)
    parkEnemies(state)
    const aldric = getArenaUnit(state, 'hero_aldric')
    const lyra = getArenaUnit(state, 'hero_lyra')
    const vesper = getArenaUnit(state, 'hero_vesper')
    const orc = getArenaUnit(state, 'enemy_1')
    assert.ok(aldric && lyra && vesper && orc)
    aldric.col = 0; aldric.row = 5
    vesper.col = 1; vesper.row = 5
    lyra.col = 1; lyra.row = 3
    orc.col = 3; orc.row = 2; orc.hp = 5
    for (const u of state.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
    return state
  }

  const base = makeSetup(false)
  assert.equal(
    executeArenaAction(base, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 2, row: 3 }).valid,
    true
  )
  assert.equal(executeArenaAction(base, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaUnit(base, 'enemy_1')?.row, 1)
  assert.equal(getArenaUnit(base, 'enemy_1')?.hp, 4)

  const boosted = makeSetup(true)
  assert.equal(
    executeArenaAction(boosted, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 2, row: 3 }).valid,
    true
  )
  assert.equal(executeArenaAction(boosted, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaUnit(boosted, 'enemy_1')?.row, 0)
  assert.equal(getArenaUnit(boosted, 'enemy_1')?.hp, 4)
})

test('perk swift_beacon: Beacon Swap resets Lyra move so she can move again', () => {
  const makeSetup = (withPerk: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withPerk) equipPerk(state, 'lyra', 'swift_beacon')
    parkEnemies(state)
    const aldric = getArenaUnit(state, 'hero_aldric')
    const lyra = getArenaUnit(state, 'hero_lyra')
    const vesper = getArenaUnit(state, 'hero_vesper')
    assert.ok(aldric && lyra && vesper)
    lyra.col = 1; lyra.row = 2
    aldric.col = 3; aldric.row = 3
    vesper.col = 0; vesper.row = 5
    return state
  }

  const base = makeSetup(false)
  assert.equal(
    executeArenaAction(base, { kind: 'move', unitId: 'hero_lyra', col: 2, row: 2 }).valid,
    true
  )
  assert.equal(
    executeArenaAction(base, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 1, col: 3, row: 3 }).valid,
    true
  )
  assert.equal(getArenaUnit(base, 'hero_lyra')?.moved, true)
  assert.equal(getArenaMoveTiles(base, 'hero_lyra').length, 0)

  const boosted = makeSetup(true)
  assert.equal(
    executeArenaAction(boosted, { kind: 'move', unitId: 'hero_lyra', col: 2, row: 2 }).valid,
    true
  )
  assert.equal(
    executeArenaAction(boosted, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 1, col: 3, row: 3 }).valid,
    true
  )
  assert.equal(getArenaUnit(boosted, 'hero_lyra')?.moved, false)
  assert.ok(getArenaMoveTiles(boosted, 'hero_lyra').length > 0)

  // Regression guard: moving again and re-queuing Beacon Swap must NOT grant infinite moves in the same turn
  assert.equal(
    executeArenaAction(boosted, { kind: 'move', unitId: 'hero_lyra', col: 3, row: 2 }).valid,
    true
  )
  assert.equal(getArenaUnit(boosted, 'hero_lyra')?.moved, true)
  assert.equal(
    executeArenaAction(boosted, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 1, col: 3, row: 3 }).valid,
    true
  )
  assert.equal(getArenaUnit(boosted, 'hero_lyra')?.moved, true)
  assert.equal(getArenaMoveTiles(boosted, 'hero_lyra').length, 0)
})

test('relic iron_greaves: equipped hero is immune to knockback', () => {
  const base = makeFlatArena()
  parkHeroes(base)
  parkEnemies(base)
  const baseAldric = getArenaUnit(base, 'hero_aldric')
  assert.ok(baseAldric)
  baseAldric.col = 3; baseAldric.row = 3
  applyImpulse(base, { kind: 'unit', id: 'hero_aldric' }, 'e', 2)
  assert.equal(baseAldric.col, 5)

  const boosted = makeFlatArena()
  parkHeroes(boosted)
  parkEnemies(boosted)
  equipRelic(boosted, 'aldric', 'iron_greaves')
  const boostedAldric = getArenaUnit(boosted, 'hero_aldric')
  assert.ok(boostedAldric)
  boostedAldric.col = 3; boostedAldric.row = 3
  applyImpulse(boosted, { kind: 'unit', id: 'hero_aldric' }, 'e', 2)
  assert.equal(boostedAldric.col, 3)
  assert.equal(boostedAldric.row, 3)
})

test('relic chain_catalyst: Pulse Shards detonated by the hero deal +1 blast DMG', () => {
  const makeSetup = (withRelic: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withRelic) equipRelic(state, 'lyra', 'chain_catalyst')
    state.shards = [{ id: 'pulse', kind: 'pulse', col: 2, row: 2, facing: 's' }]
    parkHeroes(state)
    parkEnemies(state)
    const aldric = getArenaUnit(state, 'hero_aldric')
    const lyra = getArenaUnit(state, 'hero_lyra')
    const vesper = getArenaUnit(state, 'hero_vesper')
    const orc = getArenaUnit(state, 'enemy_1')
    assert.ok(aldric && lyra && vesper && orc)
    aldric.col = 0; aldric.row = 5
    vesper.col = 1; vesper.row = 5
    lyra.col = 0; lyra.row = 2
    orc.col = 3; orc.row = 2; orc.hp = 7
    for (const u of state.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
    return state
  }

  const base = makeSetup(false)
  assert.equal(
    executeArenaAction(base, {
      kind: 'skill',
      unitId: 'hero_lyra',
      skillIndex: 0,
      col: 1,
      row: 2
    }).valid,
    true
  )
  const baseResult = executeArenaAction(base, { kind: 'end_turn' })
  assert.equal(baseResult.valid, true)
  assert.equal(getArenaUnit(base, 'enemy_1')?.hp, 5)
  const basePulseEvent = baseResult.events.find((e) => e.kind === 'pulse_detonate')
  assert.ok(basePulseEvent && basePulseEvent.kind === 'pulse_detonate')
  assert.equal(basePulseEvent.damage, 2)

  const boosted = makeSetup(true)
  assert.equal(
    executeArenaAction(boosted, {
      kind: 'skill',
      unitId: 'hero_lyra',
      skillIndex: 0,
      col: 1,
      row: 2
    }).valid,
    true
  )
  const boostedResult = executeArenaAction(boosted, { kind: 'end_turn' })
  assert.equal(boostedResult.valid, true)
  assert.equal(getArenaUnit(boosted, 'enemy_1')?.hp, 4)
  const boostedPulseEvent = boostedResult.events.find((e) => e.kind === 'pulse_detonate')
  assert.ok(boostedPulseEvent && boostedPulseEvent.kind === 'pulse_detonate')
  assert.equal(boostedPulseEvent.damage, 3)
})

test('relic prism_lens: Kinetic Shot gains +1 range and rotates refracted Prisms after firing', () => {
  const base = makeFlatArena()
  base.shards = [{ id: 'p', kind: 'prism', col: 3, row: 2, facing: 'n' }]
  parkHeroes(base)
  parkEnemies(base)
  const baseLyra = getArenaUnit(base, 'hero_lyra')
  assert.ok(baseLyra)
  baseLyra.col = 1; baseLyra.row = 2
  for (const u of base.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
  assert.equal(
    executeArenaAction(base, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 2, row: 2 }).valid,
    true
  )
  assert.equal(executeArenaAction(base, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaShardAt(base, 3, 2)?.facing, 'n')

  const boosted = makeFlatArena()
  equipRelic(boosted, 'lyra', 'prism_lens')
  boosted.shards = [{ id: 'p', kind: 'prism', col: 3, row: 2, facing: 'n' }]
  parkHeroes(boosted)
  parkEnemies(boosted)
  for (const u of boosted.units) if (u.team === 'enemy') { u.telegraph = undefined; u.move = 0 }
  const boostedLyra = getArenaUnit(boosted, 'hero_lyra')
  assert.ok(boostedLyra)
  boostedLyra.col = 1; boostedLyra.row = 2
  assert.equal(
    executeArenaAction(boosted, { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 2, row: 2 }).valid,
    true
  )
  assert.equal(executeArenaAction(boosted, { kind: 'end_turn' }).valid, true)
  assert.equal(getArenaShardAt(boosted, 3, 2)?.facing, 'e')

  const rangeBase = makeFlatArena()
  parkHeroes(rangeBase)
  parkEnemies(rangeBase)
  const rangeLyra = getArenaUnit(rangeBase, 'hero_lyra')
  assert.ok(rangeLyra)
  rangeLyra.col = 0; rangeLyra.row = 3
  const baseTiles = getArenaSkillTargetTiles(rangeBase, 'hero_lyra', 0)
  assert.equal(baseTiles.some((t) => t.col === 5 && t.row === 3), false)

  const rangeBoosted = makeFlatArena()
  equipRelic(rangeBoosted, 'lyra', 'prism_lens')
  parkHeroes(rangeBoosted)
  parkEnemies(rangeBoosted)
  const rangeBoostedLyra = getArenaUnit(rangeBoosted, 'hero_lyra')
  assert.ok(rangeBoostedLyra)
  rangeBoostedLyra.col = 0; rangeBoostedLyra.row = 3
  const boostedTiles = getArenaSkillTargetTiles(rangeBoosted, 'hero_lyra', 0)
  assert.equal(boostedTiles.some((t) => t.col === 5 && t.row === 3), true)
})

test('relic pocket_prism: first Deploy Prism each battle costs 0 AP', () => {
  const base = makeFlatArena()
  parkHeroes(base)
  parkEnemies(base)
  const baseTarget = getArenaCardTargetTiles(base, 'deploy_prism')[0]
  assert.ok(baseTarget)
  assert.equal(playArenaCard(base, 'deploy_prism', baseTarget.col, baseTarget.row).valid, true)
  assert.equal(base.ap, 1)

  const boosted = makeFlatArena()
  parkHeroes(boosted)
  parkEnemies(boosted)
  equipRelic(boosted, 'aldric', 'pocket_prism')
  const boostedTarget = getArenaCardTargetTiles(boosted, 'deploy_prism')[0]
  assert.ok(boostedTarget)
  assert.equal(playArenaCard(boosted, 'deploy_prism', boostedTarget.col, boostedTarget.row).valid, true)
  assert.equal(boosted.ap, 2)
  assert.equal(boosted.pocketPrismFreeUsed, true)
  assert.equal(executeArenaAction(boosted, { kind: 'end_turn' }).valid, true)
  assert.equal(boosted.turn, 2)
  const secondTarget = getArenaCardTargetTiles(boosted, 'deploy_prism')[0]
  assert.ok(secondTarget)
  assert.equal(playArenaCard(boosted, 'deploy_prism', secondTarget.col, secondTarget.row).valid, true)
  assert.equal(boosted.ap, 1)
})

test('relic wind_charm: first Gale Shift slides 3 tiles on Shards/Allies (vs 2) and 2 tiles on Enemies (vs 1)', () => {
  const makeEnemySetup = (withRelic: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withRelic) equipRelic(state, 'aldric', 'wind_charm')
    parkHeroes(state)
    parkEnemies(state)
    const orc = getArenaUnit(state, 'enemy_1')
    assert.ok(orc)
    orc.col = 1; orc.row = 2
    return state
  }

  const baseEnemy = makeEnemySetup(false)
  assert.equal(playArenaCard(baseEnemy, 'gale_shift', 1, 2, 'e').valid, true)
  assert.equal(getArenaUnit(baseEnemy, 'enemy_1')?.col, 2)

  const boostedEnemy = makeEnemySetup(true)
  assert.equal(playArenaCard(boostedEnemy, 'gale_shift', 1, 2, 'e').valid, true)
  assert.equal(getArenaUnit(boostedEnemy, 'enemy_1')?.col, 3)
  assert.equal(boostedEnemy.windCharmFirstGaleUsed, true)

  const makeShardSetup = (withRelic: boolean): ArenaState => {
    const state = makeFlatArena()
    if (withRelic) equipRelic(state, 'aldric', 'wind_charm')
    parkHeroes(state)
    parkEnemies(state)
    state.shards = [{ id: 'prism_wc', kind: 'prism', col: 1, row: 2, facing: 'n' }]
    return state
  }

  const baseShard = makeShardSetup(false)
  assert.equal(playArenaCard(baseShard, 'gale_shift', 1, 2, 'e').valid, true)
  assert.equal(getArenaShardAt(baseShard, 3, 2)?.id, 'prism_wc')

  const boostedShard = makeShardSetup(true)
  assert.equal(playArenaCard(boostedShard, 'gale_shift', 1, 2, 'e').valid, true)
  assert.equal(getArenaShardAt(boostedShard, 4, 2)?.id, 'prism_wc')
  assert.equal(boostedShard.windCharmFirstGaleUsed, true)
})

test('relic tactician_sigil: opening turn starts with 3 AP, later turns return to 2 AP', () => {
  const progress = createInitialArenaProgress(31)
  progress.gold = 10000
  unlockEverything(progress)
  assert.equal(equipArenaHeroRelic(progress, 'aldric', 'tactician_sigil').ok, true)

  const base = createArenaState(0)
  assert.equal(base.ap, ARENA_MAX_AP)
  assert.equal(base.maxAp, ARENA_MAX_AP)

  const armed = createArenaState(0)
  applyArenaLoadout(armed, progress)
  assert.equal(armed.ap, 3)
  assert.equal(armed.maxAp, 3)
  assert.equal(armed.relicsByHero.aldric, 'tactician_sigil')
  for (const unit of armed.units) {
    if (unit.team === 'enemy') {
      unit.alive = false
      unit.hp = 0
    }
  }
  assert.equal(executeArenaAction(armed, { kind: 'end_turn' }).valid, true)
  assert.equal(armed.turn, 2)
  assert.equal(armed.ap, ARENA_MAX_AP)
  assert.equal(armed.maxAp, ARENA_MAX_AP)
})

test('no perk or relic inflates unit atk, hp, maxHp, or move stats', () => {
  const baseline = createArenaState(0)
  const baselineStats = baseline.units.map((unit) => ({
    id: unit.id,
    hp: unit.hp,
    maxHp: unit.maxHp,
    move: unit.move,
    hasAtk: Object.hasOwn(unit, 'atk')
  }))

  const assertUnchanged = (state: ArenaState, label: string): void => {
    assert.equal(state.units.length, baselineStats.length, label)
    for (let i = 0; i < baselineStats.length; i += 1) {
      const expected = baselineStats[i]
      const actual = state.units[i]
      assert.ok(expected && actual)
      assert.equal(actual.id, expected.id, label)
      assert.equal(actual.hp, expected.hp, `${label}: hp changed`)
      assert.equal(actual.maxHp, expected.maxHp, `${label}: maxHp changed`)
      assert.equal(actual.move, expected.move, `${label}: move changed`)
      assert.equal(Object.hasOwn(actual, 'atk'), expected.hasAtk, `${label}: atk key changed`)
    }
  }

  for (const perk of ARENA_HERO_PERK_LIST) {
    const progress = createInitialArenaProgress(55)
    progress.gold = 10000
    unlockEverything(progress)
    assert.equal(equipArenaHeroPerk(progress, perk.heroKey, perk.id).ok, true)
    const state = createArenaState(0)
    applyArenaLoadout(state, progress)
    assertUnchanged(state, `perk ${perk.id}`)
    restartArena(state)
    assertUnchanged(state, `restarted perk ${perk.id}`)
  }

  for (const relic of ARENA_RELICS) {
    const progress = createInitialArenaProgress(55)
    progress.gold = 10000
    unlockEverything(progress)
    assert.equal(equipArenaHeroRelic(progress, relic.heroKey ?? 'aldric', relic.id).ok, true)
    const state = createArenaState(0)
    applyArenaLoadout(state, progress)
    assertUnchanged(state, `relic ${relic.id}`)
    restartArena(state)
    assertUnchanged(state, `restarted relic ${relic.id}`)
  }
})
