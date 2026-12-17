import type {
  CombatForecast,
  DiscoveryTipId,
  GridCoord,
  PathOpportunityPreview,
  TileTerrain,
  TurnOrderActionPreview
} from './types.ts'

/**
 * Guided Tutorial & First-Time Discovery Tips catalog (pure data & types).
 * Zero browser globals so it compiles cleanly to Godot GDScript and Node.
 */

export type DiscoveryTipScreen = 'battle' | 'world_map' | 'camp' | 'codex'

export type DiscoveryTipIcon =
  | 'flag'
  | 'sword'
  | 'up'
  | 'crit'
  | 'sparkle'
  | 'bolt'
  | 'shield'
  | 'cards'
  | 'star'
  | 'heart'
  | 'target'

export type DiscoveryTipCategory =
  | 'basics'
  | 'tactics'
  | 'terrain'
  | 'combat'
  | 'mission'
  | 'world'
  | 'camp'
  | 'codex'

export type SpotlightTargetKind = 'widget' | 'board' | 'map' | 'none'

export interface GuidedTutorialStep {
  readonly title: string
  readonly body: string
  readonly touchBody?: string
  readonly actionPrompt?: string
  readonly touchActionPrompt?: string
  readonly spotlightIds?: readonly string[]
  readonly spotlightKind?: SpotlightTargetKind
  readonly icon?: DiscoveryTipIcon
  readonly accentHex?: string
  readonly hotkeyHint?: string
}

export interface DiscoveryTipSpec {
  readonly id: DiscoveryTipId
  readonly screen: DiscoveryTipScreen
  readonly title: string
  readonly body: string
  readonly touchBody?: string
  readonly category: DiscoveryTipCategory
  readonly icon: DiscoveryTipIcon
  readonly accentHex: string
  readonly hotkeyHint?: string
  readonly spotlightIds?: readonly string[]
  readonly spotlightKind?: SpotlightTargetKind
  readonly actionPrompt?: string
  readonly touchActionPrompt?: string
  readonly steps?: readonly GuidedTutorialStep[]
}

export interface DiscoveryTipTriggerContext {
  readonly hoveredCell?: GridCoord | null
  readonly forecast?: CombatForecast | null
  readonly pathOa?: PathOpportunityPreview | null
  readonly hoveredTerrain?: TileTerrain | null
  readonly turnPreview?: TurnOrderActionPreview | null
}

export interface WorldMapDiscoveryTipContext {
  readonly selectedStageId?: string | null
  readonly selectedCleared?: boolean
  readonly hasWorldEvent?: boolean
  readonly oakhavenUnlocked?: boolean
  readonly masteryUnlocked?: boolean
  readonly challengeUnlocked?: boolean
  readonly isBossRematch?: boolean
  readonly crownlessDeepUnlocked?: boolean
  readonly endlessUnlocked?: boolean
}

export type CampDiscoveryTabId = 'squad' | 'armory' | 'deck' | 'forge' | 'packs'

export interface CampDiscoveryTipContext {
  readonly activeTab: CampDiscoveryTabId
  readonly has3StarHero?: boolean
  readonly hasSetPiece?: boolean
  readonly bondsUnlocked?: boolean
  readonly temperingUnlocked?: boolean
}

export const DISCOVERY_TIPS: readonly DiscoveryTipSpec[] = [
  // ── Battle tips (original 11) ─────────────────────────────────────────────
  {
    id: 'deploy',
    screen: 'battle',
    title: 'Squad Deployment',
    body: 'Click a hero and any blue tile to reposition or swap. Press F to rotate facing before starting.',
    touchBody: 'Tap a hero and any blue tile to reposition or swap. Tap Rotate to adjust facing before starting.',
    category: 'basics',
    icon: 'flag',
    accentHex: '#5eeeff',
    hotkeyHint: 'F Rotate · Space Start',
    spotlightKind: 'board',
    steps: [
      {
        title: 'Position Your Squad',
        body: 'Before combat begins, click any hero and click a glowing blue tile to reposition or swap frontliners and ranged allies.',
        touchBody: 'Before combat begins, tap any hero and tap a glowing blue tile to reposition or swap frontliners and ranged allies.',
        actionPrompt: 'Frontline tanks belong ahead; archers & clerics stay behind.',
        touchActionPrompt: 'Frontline tanks belong ahead; archers & clerics stay behind.',
        spotlightKind: 'board',
        icon: 'flag'
      },
      {
        title: 'Set Guard Facing',
        body: 'Press F or click Rotate to face incoming foes. Facing forward blocks backstabs and enables melee counters.',
        touchBody: 'Tap Rotate to turn your hero toward incoming foes. Facing forward blocks backstabs and enables melee counters.',
        actionPrompt: 'Use Rotate (F) on any selected hero.',
        touchActionPrompt: 'Tap Rotate on any selected hero.',
        spotlightIds: ['cs-deploy-rotate', 'deploy-actions-row', 'battle-dock'],
        icon: 'shield',
        hotkeyHint: 'F Rotate'
      },
      {
        title: 'Launch the Battle',
        body: 'Once your formation looks solid, click Start Battle (or press Space) to begin Turn 1.',
        touchBody: 'Once your formation looks solid, tap Start Battle to begin Turn 1.',
        actionPrompt: 'Click Start Battle to engage!',
        touchActionPrompt: 'Tap Start Battle to engage!',
        spotlightIds: ['cs-start-battle', 'deploy-actions-row', 'battle-dock'],
        icon: 'sword',
        accentHex: '#ffd24d',
        hotkeyHint: 'Space Start'
      }
    ]
  },
  {
    id: 'move_attack',
    screen: 'battle',
    title: 'Move, Strike & Wait-to-Face',
    body: 'Click blue tiles to move or foes to Move+Strike. End early with Wait (Space) to save CT and pick facing.',
    touchBody: 'Tap blue tiles to move or foes to Move+Strike. Tap Wait early to save CT and pick facing.',
    category: 'basics',
    icon: 'sword',
    accentHex: '#ffd24d',
    hotkeyHint: '1-4 Skills · Space Wait',
    spotlightKind: 'board',
    steps: [
      {
        title: 'Turn Order Timeline',
        body: 'The top bar shows who acts next based on Charge Time (CT). Faster units take turns more often.',
        touchBody: 'The top bar shows who acts next based on Charge Time (CT). Faster units take turns more often.',
        actionPrompt: 'Watch enemy portraits to anticipate their next move.',
        touchActionPrompt: 'Watch enemy portraits to anticipate their next move.',
        spotlightIds: ['turn-timeline', 'cs-turn-pill-toggle'],
        icon: 'sparkle',
        accentHex: '#5eeeff'
      },
      {
        title: 'Move & Strike on the Grid',
        body: 'Click blue tiles to reposition, or click an enemy in range to Move+Strike in one smooth action. Hover first to preview damage.',
        touchBody: 'Tap blue tiles to move, or tap an enemy in range to preview a Move+Strike forecast, then tap again to confirm.',
        actionPrompt: 'Blue tiles = Move · Red-outlined foes = Strike.',
        touchActionPrompt: 'Blue tiles = Move · Red-outlined foes = Strike.',
        spotlightKind: 'board',
        icon: 'sword',
        accentHex: '#ffd24d'
      },
      {
        title: 'Skills & Hero Dock',
        body: 'Pick Basic Strike or special skills (keys 1-4) from the bottom dock. Each skill shows its range, element, and cooldown.',
        touchBody: 'Tap Basic Strike or special skills on the bottom dock. Each skill shows its range, element, and cooldown.',
        actionPrompt: 'Try arming a skill before selecting a target.',
        touchActionPrompt: 'Tap a skill icon before choosing a target.',
        spotlightIds: ['dock-skills', 'dock-m-skills', 'dock-ml-skills', 'sk-basic', 'battle-dock'],
        icon: 'bolt',
        accentHex: '#ff9a44',
        hotkeyHint: '1-4 Skills'
      },
      {
        title: 'Wait & Guard Facing',
        body: 'Click Wait (Space) to finish a turn and choose which direction your hero faces. Waiting without acting saves CT for a faster next turn!',
        touchBody: 'Tap Wait to finish a turn and choose which direction your hero faces. Waiting without acting saves CT for a faster next turn!',
        actionPrompt: 'Always face nearby enemies before ending your turn.',
        touchActionPrompt: 'Always face nearby enemies before ending your turn.',
        spotlightIds: ['cs-end-turn', 'battle-dock'],
        icon: 'shield',
        accentHex: '#66e6a3',
        hotkeyHint: 'Space Wait'
      }
    ]
  },
  {
    id: 'high_ground',
    screen: 'battle',
    title: 'High Ground Advantage',
    body: 'Elevated ridges boost attack damage up to +35% and extend ranged reach. Claim stairs and hills early.',
    touchBody: 'Elevated ridges boost attack damage up to +35% and extend ranged reach. Tap stairs and hills to claim them early.',
    category: 'terrain',
    icon: 'up',
    accentHex: '#66e6a3',
    spotlightKind: 'board'
  },
  {
    id: 'facing_backstab',
    screen: 'battle',
    title: 'Flank & Backstab Arcs',
    body: 'Strike from the side (+12% Flank) or rear (+25% Backstab) for bonus damage and to bypass melee counters.',
    touchBody: 'Tap behind or beside foes to strike from Flank (+12%) or Backstab (+25%) arcs and bypass melee counters.',
    category: 'tactics',
    icon: 'crit',
    accentHex: '#ff9a44',
    spotlightKind: 'board'
  },
  {
    id: 'shrine',
    screen: 'battle',
    title: 'Sanctuary Shrines',
    body: 'Hold a glowing Sun Shrine to heal +14 HP at turn start, gain +1 DEF cover, and sustain AP for tactic turns.',
    touchBody: 'Move onto a glowing Sun Shrine to heal +14 HP at turn start, gain +1 DEF cover, and sustain AP.',
    category: 'terrain',
    icon: 'sparkle',
    accentHex: '#7ce8ff',
    spotlightKind: 'board'
  },
  {
    id: 'hazards',
    screen: 'battle',
    title: 'Interactive Hazards',
    body: 'Lava Geysers erupt with Burn, Ice adds +1 glide, Cursed Altars trade HP for Empower+AP, Tall Grass shields ranged hits, and Barricades break.',
    touchBody: 'Tap hazard tiles to inspect: Lava Geysers burn, Ice glides +1, Cursed Altars grant Empower+AP, and Tall Grass shields ranged hits.',
    category: 'terrain',
    icon: 'bolt',
    accentHex: '#ff7052',
    spotlightKind: 'board'
  },
  {
    id: 'zoc',
    screen: 'battle',
    title: 'Zone of Control',
    body: 'Leaving a tile beside an enemy melee sentinel triggers a 75% Opportunity Attack. Rogues slip past safely.',
    touchBody: 'Leaving a tile beside an enemy melee sentinel triggers a 75% Opportunity Attack. Rogues slip past safely.',
    category: 'tactics',
    icon: 'shield',
    accentHex: '#ff8c2b',
    spotlightKind: 'board'
  },
  {
    id: 'tactic_cards',
    screen: 'battle',
    title: 'Tactic Cards & AP',
    body: 'Spend blue AP crystals to cast Tactic Cards from your hand without using a hero action. AP refills each round.',
    touchBody: 'Tap a Tactic Card in your hand and spend blue AP crystals without using a hero action. AP refills each round.',
    category: 'basics',
    icon: 'cards',
    accentHex: '#63d2ff',
    spotlightIds: ['dock-ap', 'cs-toggle-hand', 'battle-dock'],
    steps: [
      {
        title: 'Action Points (AP)',
        body: 'Blue AP crystals power your Tactic Cards and automatically refill at the start of every round.',
        touchBody: 'Blue AP crystals power your Tactic Cards and automatically refill at the start of every round.',
        actionPrompt: 'Check your AP reserve on the battle dock.',
        touchActionPrompt: 'Check your AP reserve on the battle dock.',
        spotlightIds: ['dock-ap', 'cs-toggle-hand', 'battle-dock'],
        icon: 'sparkle',
        accentHex: '#63d2ff'
      },
      {
        title: 'Cast Tactic Cards Freely',
        body: 'Click a Tactic Card in your hand to arm it, then target a unit or tile—casting tactics never spends your hero\'s turn action!',
        touchBody: 'Tap Cards to open your hand, tap a Tactic Card, then tap a target—casting tactics never spends your hero\'s turn action!',
        actionPrompt: 'Combine Tactic Cards with hero skills for huge combos.',
        touchActionPrompt: 'Combine Tactic Cards with hero skills for huge combos.',
        spotlightIds: ['cs-toggle-hand', 'battle-dock'],
        icon: 'cards',
        accentHex: '#ffd24d'
      }
    ]
  },
  {
    id: 'status_combos',
    screen: 'battle',
    title: 'Elemental Status Combos',
    body: 'Chain elements & statuses: Fire+Slow triggers Shatter, Frost on Wet/Ice Freezes, Fire+Grass spreads Wildfire, Fire+Poison triggers Combust.',
    touchBody: 'Chain elements & statuses: Fire+Slow triggers Shatter, Frost on Wet/Ice Freezes, Fire+Grass spreads Wildfire, Fire+Poison triggers Combust.',
    category: 'combat',
    icon: 'star',
    accentHex: '#c884ff',
    spotlightKind: 'board'
  },
  {
    id: 'ko_revive',
    screen: 'battle',
    title: '3-Turn Downed Window',
    body: 'Fallen heroes stay downed for 3 turns before KO. Use a Cleric revive skill or healing tactic to bring them back!',
    touchBody: 'Fallen heroes stay downed for 3 turns before KO. Tap a Cleric revive skill or healing tactic to bring them back!',
    category: 'combat',
    icon: 'heart',
    accentHex: '#ff6b8b',
    spotlightKind: 'board'
  },
  {
    id: 'objective_special',
    screen: 'battle',
    title: 'Special Mission Objective',
    body: 'Watch the top-left objective badge: Assassinate targets the boss, Defend guards a shrine/turns, and Seize claims goals or chests.',
    touchBody: 'Check the top-left objective badge: Assassinate targets the boss, Defend guards a shrine or turns, and Seize claims goals or chests.',
    category: 'mission',
    icon: 'target',
    accentHex: '#ffd24d',
    spotlightIds: ['battle-objective-badge']
  },

  // ── Battle tips (expanded 9) ──────────────────────────────────────────────
  {
    id: 'pincer',
    screen: 'battle',
    title: 'Pincer Follow-Up Strikes',
    body: 'Bracket a foe between two allies on opposite sides to trigger a free Pincer follow-up strike for extra damage.',
    touchBody: 'Position two allies on opposite sides of a foe to trigger a free Pincer follow-up strike for extra damage.',
    category: 'tactics',
    icon: 'sword',
    accentHex: '#ffb84d',
    spotlightKind: 'board'
  },
  {
    id: 'forced_movement',
    screen: 'battle',
    title: 'Push, Pull & Slam Collisions',
    body: 'Shove foes into walls, units, or off ledges for bonus slam & fall damage, or knock them onto hazards.',
    touchBody: 'Tap a push, pull, or swap skill to shove foes into walls, units, hazards, or off ledges for bonus impact damage.',
    category: 'tactics',
    icon: 'bolt',
    accentHex: '#ff8a4c',
    spotlightKind: 'board'
  },
  {
    id: 'destructible_cover',
    screen: 'battle',
    title: 'Destructible Cover',
    body: 'Barricades and Cracked Pillars block paths and ranged fire, but heavy attacks and shoves can shatter them open.',
    touchBody: 'Tap Barricades or Cracked Pillars with attacks or knockbacks to shatter cover and open new lanes.',
    category: 'terrain',
    icon: 'shield',
    accentHex: '#e0a96d',
    spotlightKind: 'board'
  },
  {
    id: 'counter_attack',
    screen: 'battle',
    title: 'Melee Counter-Attacks',
    body: 'Front-facing melee foes retaliate if they survive your strike. Attack from flank/rear, range, or stun them to avoid counters.',
    touchBody: 'Front-facing melee foes counter if they survive. Tap flank or rear tiles, use range, or stun them to strike safely.',
    category: 'combat',
    icon: 'crit',
    accentHex: '#ff645c',
    spotlightKind: 'board'
  },
  {
    id: 'ct_timeline',
    screen: 'battle',
    title: 'CT Turn Order & Saving CT',
    body: 'Speed fills each unit\'s Charge Time bar along the top timeline. Waiting without acting saves CT so your hero acts sooner.',
    touchBody: 'Speed fills each unit\'s CT bar on the top timeline. Tap Wait without acting to save CT and take your next turn sooner.',
    category: 'basics',
    icon: 'sparkle',
    accentHex: '#5eeeff',
    hotkeyHint: 'Space Wait',
    spotlightIds: ['turn-timeline', 'cs-turn-pill-toggle']
  },
  {
    id: 'weather',
    screen: 'battle',
    title: 'Weather & Time of Day',
    body: 'Rain boosts frost & slows fire, Blizzards chill movement, and Dusk raises crit odds. Check the weather badge to adapt.',
    touchBody: 'Rain boosts frost & slows fire, Blizzards chill movement, and Dusk raises crit odds. Tap the weather badge to inspect.',
    category: 'terrain',
    icon: 'sparkle',
    accentHex: '#7ec8ff',
    spotlightIds: ['cs-weather-pill']
  },
  {
    id: 'boss_telegraph',
    screen: 'battle',
    title: 'Boss Telegraph Zones',
    body: 'Glowing red telegraph tiles warn where a boss will unleash a devastating attack next turn. Move allies clear before impact!',
    touchBody: 'Glowing red telegraph tiles mark an incoming boss attack. Tap safe tiles to move your heroes clear before impact!',
    category: 'combat',
    icon: 'target',
    accentHex: '#ff4f6d',
    spotlightIds: ['battle-boss-telegraph-badge'],
    spotlightKind: 'board'
  },
  {
    id: 'stage_mechanic',
    screen: 'battle',
    title: 'Dynamic Stage Mechanic',
    body: 'This battlefield has a unique shifting rule—such as rising tides, gale gusts, or timed reinforcements. Plan turns around it!',
    touchBody: 'This battlefield has a shifting rule—such as rising tides, gale gusts, or timed reinforcements. Plan each turn around it!',
    category: 'mission',
    icon: 'star',
    accentHex: '#b48cff',
    spotlightIds: ['battle-stage-mechanic-badge'],
    spotlightKind: 'board'
  },
  {
    id: 'bond_assist',
    screen: 'battle',
    title: 'Hero Bond Assists',
    body: 'Bonded heroes fighting within 2 tiles boost each other\'s ATK, crit chance, and Pincer follow-ups. Keep partners close!',
    touchBody: 'Bonded heroes fighting within 2 tiles boost each other\'s ATK, crit chance, and Pincer follow-ups. Keep partners close!',
    category: 'tactics',
    icon: 'heart',
    accentHex: '#ff85c0',
    spotlightKind: 'board'
  },
  {
    id: 'bond_tactic',
    screen: 'battle',
    title: 'Bonded Tactics & Formations',
    body: 'Bonded partners trigger role combos from formation (Phalanx Overwatch, Crossfire, Anvil & Hammer, Elemental Relay, Woven in Light). Higher Bond Ranks unlock stronger reactions!',
    touchBody: 'Bonded partners trigger role combos from formation (Phalanx Overwatch, Crossfire, Anvil & Hammer, Elemental Relay, Woven in Light). Higher Bond Ranks unlock stronger reactions!',
    category: 'tactics',
    icon: 'heart',
    accentHex: '#ff96c5',
    spotlightKind: 'board'
  },

  // ── World Map tips (8) ────────────────────────────────────────────────────
  {
    id: 'map_overview',
    screen: 'world_map',
    title: 'Campaign World Map',
    body: 'Click any unlocked landmark to inspect enemies, objectives, and rewards before deploying. Visit Camp anytime to upgrade.',
    touchBody: 'Tap any unlocked landmark to inspect enemies, objectives, and rewards before deploying. Tap Camp anytime to upgrade.',
    category: 'world',
    icon: 'flag',
    accentHex: '#5eeeff',
    spotlightKind: 'map',
    steps: [
      {
        title: 'Explore Campaign Landmarks',
        body: 'Drag or scroll to pan across the 3D World Map and click any glowing landmark to select your next battle or hub town.',
        touchBody: 'Drag to pan and pinch to zoom the 3D World Map. Tap any glowing landmark to select your next battle or hub town.',
        actionPrompt: 'Glowing pins show your next unlocked campaign stages.',
        touchActionPrompt: 'Glowing pins show your next unlocked campaign stages.',
        spotlightKind: 'map',
        icon: 'flag',
        accentHex: '#5eeeff'
      },
      {
        title: 'Stage Inspector & Deploy',
        body: 'The Stage Inspector previews enemy forces, mission objectives, and loot rewards. Click Deploy when your squad is ready.',
        touchBody: 'The Stage Inspector previews enemy forces, mission objectives, and loot rewards. Tap Deploy when your squad is ready.',
        actionPrompt: 'Check enemy elements and rewards before deploying.',
        touchActionPrompt: 'Check enemy elements and rewards before deploying.',
        spotlightIds: ['wm-inspector', 'cs-world-deploy'],
        icon: 'sword',
        accentHex: '#ffd24d'
      },
      {
        title: 'Camp & Codex Menus',
        body: 'Use the top-right bar to open Camp (upgrade heroes and equip gear) or the Codex to study enemies and heroes.',
        touchBody: 'Use the top-right buttons to open Camp (upgrade heroes and equip gear) or the Codex to study enemies and heroes.',
        actionPrompt: 'Visit Camp between battles to power up your squad!',
        touchActionPrompt: 'Tap Camp between battles to power up your squad!',
        spotlightIds: ['cs-world-camp', 'wm-top-actions'],
        icon: 'sparkle',
        accentHex: '#66e6a3'
      }
    ]
  },
  {
    id: 'map_mastery',
    screen: 'world_map',
    title: '3-Star Stage Mastery',
    body: 'Earn up to 3 Mastery Stars per stage (Clear, No KO, Under Turn Par) to unlock bonus chests and milestone rewards.',
    touchBody: 'Earn up to 3 Mastery Stars per stage (Clear, No KO, Under Turn Par) to unlock bonus chests and milestone rewards.',
    category: 'world',
    icon: 'star',
    accentHex: '#ffd24d',
    spotlightIds: ['wm-st-mastery', 'cs-world-claim-milestone', 'wm-inspector']
  },
  {
    id: 'map_oakhaven',
    screen: 'world_map',
    title: 'Oakhaven Town & Exchange',
    body: 'Oakhaven is a safe hub town—trade Gold at the Exchange for Dust, Hero Shards, and Relic bundles that refresh between battles.',
    touchBody: 'Tap Oakhaven to visit the Exchange and trade Gold for Dust, Hero Shards, and Relic bundles that refresh between battles.',
    category: 'world',
    icon: 'sparkle',
    accentHex: '#66e6a3',
    spotlightIds: ['wm-oakhaven-exchange', 'wm-insp-tab-trade', 'wm-inspector']
  },
  {
    id: 'map_world_event',
    screen: 'world_map',
    title: 'Roaming World Events',
    body: 'Timed map events appear between cleared roads—intercept Goblin Ambushes, enter Gauntlets, or shop Wandering Merchants before they expire.',
    touchBody: 'Tap glowing map events before they expire to intercept Goblin Ambushes, enter Gauntlets, or shop Wandering Merchants.',
    category: 'world',
    icon: 'bolt',
    accentHex: '#ff9a44',
    spotlightKind: 'map'
  },
  {
    id: 'map_challenge_tiers',
    screen: 'world_map',
    title: 'Veteran & Mythic Tiers',
    body: 'Replay cleared stages on Veteran or Mythic difficulty with optional mutators for multiplied Gold, Dust, and Shard payouts.',
    touchBody: 'Tap Veteran or Mythic on cleared stages and toggle mutators for multiplied Gold, Dust, and Shard payouts.',
    category: 'world',
    icon: 'crit',
    accentHex: '#c884ff',
    spotlightIds: ['wm-st-challenge', 'wm-insp-tab-challenge', 'wm-inspector']
  },
  {
    id: 'map_boss_rematch',
    screen: 'world_map',
    title: 'Boss-Less Skirmish Rematches',
    body: 'Cleared boss arenas stay replayable as boss-less garrison skirmishes for 60% replay gold without the defeated boss.',
    touchBody: 'Tap cleared boss arenas to replay a boss-less garrison skirmish for 60% replay gold.',
    category: 'world',
    icon: 'target',
    accentHex: '#ff5f7e',
    spotlightIds: ['wm-inspector', 'cs-world-deploy']
  },
  {
    id: 'map_crownless_deep',
    screen: 'world_map',
    title: 'The Crownless Deep',
    body: 'Descend multi-floor Abyssal trials for escalating challenges and rare endgame rewards. Tune your squad between floors.',
    touchBody: 'Tap the Crownless Deep to descend multi-floor Abyssal trials for escalating challenges and rare endgame rewards.',
    category: 'world',
    icon: 'shield',
    accentHex: '#9d7dff',
    spotlightIds: ['wm-abyss-floor-bar', 'wm-inspector']
  },
  {
    id: 'map_endless',
    screen: 'world_map',
    title: 'Endless Spire',
    body: 'Battle infinite waves and draft stacking Blessings after each clear to push your best Endless Spire streak.',
    touchBody: 'Tap Endless Spire to battle infinite waves and draft stacking Blessings after each clear to push your best streak.',
    category: 'world',
    icon: 'up',
    accentHex: '#5ce1e6',
    spotlightIds: ['cs-world-endless', 'wm-top-actions']
  },

  // ── Camp tips (8) ─────────────────────────────────────────────────────────
  {
    id: 'camp_squad_merge',
    screen: 'camp',
    title: 'Squad Roster & Star Merges',
    body: 'Click heroes to set your active squad and merge 3 matching copies per tier (1★ → 2★ → 3★ → 4★) to unlock branching evolutions.',
    touchBody: 'Tap heroes to set your active squad and merge 3 matching copies per tier (1★ → 2★ → 3★ → 4★) to unlock branching evolutions.',
    category: 'camp',
    icon: 'star',
    accentHex: '#ffd24d',
    spotlightIds: ['camp-tabs', 'camp-roster-col', 'camp-roster-row'],
    steps: [
      {
        title: 'Camp Menu Tabs',
        body: 'Switch between Squad, Armory, Tactic Deck, Forge, and Packs along the Camp tab bar as new systems unlock.',
        touchBody: 'Tap the Camp tab bar to switch between Squad, Armory, Tactic Deck, Forge, and Packs as they unlock.',
        actionPrompt: 'Start in Squad to manage your party and star upgrades.',
        touchActionPrompt: 'Start in Squad to manage your party and star upgrades.',
        spotlightIds: ['camp-tabs', 'cs-tab-squad'],
        icon: 'flag',
        accentHex: '#5eeeff'
      },
      {
        title: 'Roster & Active Squad',
        body: 'Select any hero from your roster to inspect their stats and skills, then toggle who deploys into battle.',
        touchBody: 'Tap any hero in your roster to inspect their stats and skills, then toggle who deploys into battle.',
        actionPrompt: 'Build a balanced frontline, damage, and support party.',
        touchActionPrompt: 'Build a balanced frontline, damage, and support party.',
        spotlightIds: ['camp-roster-col', 'camp-roster-row', 'cs-toggle-squad'],
        icon: 'shield',
        accentHex: '#66e6a3'
      },
      {
        title: 'Star Merges & Quick Gear',
        body: 'Merge 3 matching hero copies (1★ → 2★ → 3★ → 4★) for huge stat boosts and new skills, or click gear slots to outfit your hero.',
        touchBody: 'Merge 3 matching hero copies (1★ → 2★ → 3★ → 4★) for huge stat boosts and new skills, or tap gear slots to outfit your hero.',
        actionPrompt: 'Use Best Fit to instantly equip your strongest gear.',
        touchActionPrompt: 'Tap Best Fit to instantly equip your strongest gear.',
        spotlightIds: ['cs-merge-hero', 'ins-actions', 'ins-eq-row'],
        icon: 'star',
        accentHex: '#ffd24d'
      }
    ]
  },
  {
    id: 'camp_subspec',
    screen: 'camp',
    title: 'Branching Class Evolutions',
    body: '3★ heroes permanently split into one of two branches; merge 3 of the same branch to reach 4★ and unlock a permanent Capstone.',
    touchBody: 'Tap a 3★ hero to lock its permanent class branch; merge 3 of the same branch to reach 4★ and pick a Capstone.',
    category: 'camp',
    icon: 'sparkle',
    accentHex: '#c884ff',
    spotlightIds: ['sq-subspec-wrap', 'sq-subspec-row', 'camp-roster-col', 'camp-roster-row']
  },
  {
    id: 'camp_armory_diff',
    screen: 'camp',
    title: 'Armory & Stat Diffs',
    body: 'Hover or select weapons, armor, and relics to compare green/red stat diffs before equipping them to your active hero.',
    touchBody: 'Tap weapons, armor, and relics to preview green/red stat diffs before equipping them to your active hero.',
    category: 'camp',
    icon: 'shield',
    accentHex: '#66e6a3',
    spotlightIds: ['arm-hero-strip', 'camp-modal'],
    steps: [
      {
        title: 'Choose a Hero to Outfit',
        body: 'Pick any hero from the top strip to view their equipped Weapon, Armor, and Relic slots.',
        touchBody: 'Tap any hero in the top strip to view their equipped Weapon, Armor, and Relic slots.',
        actionPrompt: 'Each hero class specializes in matching weapon families.',
        touchActionPrompt: 'Each hero class specializes in matching weapon families.',
        spotlightIds: ['arm-hero-strip', 'arm-sel-portrait'],
        icon: 'shield',
        accentHex: '#5eeeff'
      },
      {
        title: 'Compare Live Stat Diffs',
        body: 'Hover or click any item in the Armory to preview green upgrades and red trade-offs before equipping.',
        touchBody: 'Tap any item in the Armory to preview green upgrades and red trade-offs, then tap Equip to confirm.',
        actionPrompt: 'Green ▲ means stronger stats; red ▼ shows a trade-off.',
        touchActionPrompt: 'Green ▲ means stronger stats; red ▼ shows a trade-off.',
        spotlightIds: ['arm-diff-dock', 'arm-hero-stats', 'camp-armory-body', 'camp-modal'],
        icon: 'up',
        accentHex: '#66e6a3'
      }
    ]
  },
  {
    id: 'camp_temper_sets',
    screen: 'camp',
    title: 'Tempering & Gear Sets',
    body: 'Spend Gold (or fuse a matching duplicate) to Temper equipment up to +5, and equip 2 pieces from the same Gear Set to activate powerful set bonuses.',
    touchBody: 'Tap Temper to spend Gold (or a duplicate) upgrading gear up to +5, and equip 2 matching Set pieces for powerful set bonuses.',
    category: 'camp',
    icon: 'up',
    accentHex: '#ff9a44',
    spotlightIds: ['arm-temper-wrap', 'arm-temper-row', 'arm-gear-sets', 'camp-armory-body', 'camp-forge-body']
  },
  {
    id: 'camp_forge',
    screen: 'camp',
    title: 'The Forge & Salvaging',
    body: 'Salvage spare equipment for Dust, then craft targeted weapons, armor, relics, or Hero Shards directly at the Forge.',
    touchBody: 'Tap spare gear to Salvage for Dust, then craft targeted weapons, armor, relics, or Hero Shards directly at the Forge.',
    category: 'camp',
    icon: 'bolt',
    accentHex: '#ff7052',
    spotlightIds: ['forge-balances', 'forge-cats', 'camp-forge-body'],
    steps: [
      {
        title: 'Dust & Forge Categories',
        body: 'Salvage extra gear for Arcane Dust, then filter the Forge by Heroes, Weapons, Armor, or Relics.',
        touchBody: 'Salvage extra gear for Arcane Dust, then tap Forge filters for Heroes, Weapons, Armor, or Relics.',
        actionPrompt: 'Your current Gold and Dust balances stay visible at top.',
        touchActionPrompt: 'Your current Gold and Dust balances stay visible at top.',
        spotlightIds: ['forge-balances', 'forge-cats'],
        icon: 'bolt',
        accentHex: '#ff7052'
      },
      {
        title: 'Craft Targeted Upgrades',
        body: 'Spend Dust to craft exact Hero Shards for star merges or finish 2-piece Gear Sets without relying on random drops.',
        touchBody: 'Tap any blueprint to craft exact Hero Shards for star merges or finish 2-piece Gear Sets without relying on luck.',
        actionPrompt: 'Targeted crafting is the fastest path to 3★ and 4★ heroes.',
        touchActionPrompt: 'Targeted crafting is the fastest path to 3★ and 4★ heroes.',
        spotlightIds: ['camp-forge-body'],
        icon: 'star',
        accentHex: '#ffd24d'
      }
    ]
  },
  {
    id: 'camp_tactic_deck',
    screen: 'camp',
    title: 'Tactic Deck Builder',
    body: 'Curate which Tactic Cards enter your battle draw pile—keep a lean deck so your strongest spells cycle reliably.',
    touchBody: 'Tap Tactic Cards to add or remove them from your battle deck—keep a lean deck so your best spells cycle reliably.',
    category: 'camp',
    icon: 'cards',
    accentHex: '#63d2ff',
    spotlightIds: ['deck-top-bar', 'camp-deck-body'],
    steps: [
      {
        title: 'Curate Your Draw Pile',
        body: 'Click Tactic Cards below to include or bench them. A focused deck draws your key heals and combos more consistently.',
        touchBody: 'Tap Tactic Cards below to include or bench them. A focused deck draws your key heals and combos more consistently.',
        actionPrompt: 'Aim for a balanced mix of 1-AP and 2-AP cards.',
        touchActionPrompt: 'Aim for a balanced mix of 1-AP and 2-AP cards.',
        spotlightIds: ['deck-header', 'camp-deck-body'],
        icon: 'cards',
        accentHex: '#63d2ff'
      },
      {
        title: 'Auto-Build Shortcut',
        body: 'Want a quick optimal loadout? Click Auto-Build to automatically assemble a balanced deck from your collection.',
        touchBody: 'Want a quick optimal loadout? Tap Auto-Build to automatically assemble a balanced deck from your collection.',
        actionPrompt: 'You can customize individual cards anytime after Auto-Build.',
        touchActionPrompt: 'You can customize individual cards anytime after Auto-Build.',
        spotlightIds: ['cs-deck-autobuild', 'deck-top-bar'],
        icon: 'sparkle',
        accentHex: '#ffd24d'
      }
    ]
  },
  {
    id: 'camp_packs_pity',
    screen: 'camp',
    title: 'Card Packs & Pity Tracker',
    body: 'Open Recruit, Vanguard, or Sovereign packs for new heroes, gear, and tactics. Built-in pity guarantees Epic and Legendary pulls.',
    touchBody: 'Tap Recruit, Vanguard, or Sovereign packs for heroes, gear, and tactics. Built-in pity guarantees Epic and Legendary pulls.',
    category: 'camp',
    icon: 'sparkle',
    accentHex: '#ffd24d',
    spotlightIds: ['dk-packs', 'cs-pity-banner'],
    steps: [
      {
        title: 'Recruit & Relic Packs',
        body: 'Spend Gold on Recruit, Vanguard, or Sovereign packs to expand your hero roster, discover rare gear, and unlock Tactic Cards.',
        touchBody: 'Tap Recruit, Vanguard, or Sovereign packs to expand your hero roster, discover rare gear, and unlock Tactic Cards.',
        actionPrompt: 'Duplicate heroes fuel 3-for-1 Star Merges!',
        touchActionPrompt: 'Duplicate heroes fuel 3-for-1 Star Merges!',
        spotlightIds: ['dk-packs', 'camp-decks-body'],
        icon: 'cards',
        accentHex: '#ffd24d'
      },
      {
        title: 'Built-In Pity Guarantees',
        body: 'The Pity Tracker counts every pack you open and guarantees Epic and Legendary drops—never wasted rolls.',
        touchBody: 'The Pity Tracker counts every pack you open and guarantees Epic and Legendary drops—never wasted rolls.',
        actionPrompt: 'Watch the banner to see how close your next guarantee is.',
        touchActionPrompt: 'Watch the banner to see how close your next guarantee is.',
        spotlightIds: ['cs-pity-banner', 'dk-odds'],
        icon: 'sparkle',
        accentHex: '#c884ff'
      }
    ]
  },
  {
    id: 'camp_bonds',
    screen: 'camp',
    title: 'Hero Bonds',
    body: 'Deploying the same pair of heroes together builds Bond Ranks (I–III), unlocking combat banter and adjacent assist bonuses.',
    touchBody: 'Deploying the same pair of heroes together builds Bond Ranks (I–III), unlocking combat banter and adjacent assist bonuses.',
    category: 'camp',
    icon: 'heart',
    accentHex: '#ff85c0',
    spotlightIds: ['camp-squad-bonds', 'camp-squad-body']
  },

  // ── Shard Campaign Arena tips (7) ─────────────────────────────────────────
  {
    id: 'arena_border_watch',
    screen: 'battle',
    title: 'Beats ① → ② → ③ & GO!',
    body: 'Move heroes and play Cards to set up, then queue each hero skill and press Space (GO!). Hero skills and enemy telegraphs interleave on Beats ① → ② → ③ — same-Beat ties go to Frontline Rows 2–3 first, then Flanks (Rows 1 & 4), then Backline (Rows 0 & 5), with Allies winning ties in the same band!',
    touchBody: 'Move heroes and play Cards to set up, then queue each hero skill and tap GO!. Hero skills and enemy telegraphs interleave on Beats ① → ② → ③ — same-Beat ties go to Frontline Rows 2–3 first, then Flanks Rows 1 & 4, then Backline Rows 0 & 5, with Allies winning ties in the same band!',
    category: 'tactics',
    icon: 'target',
    accentHex: '#5eeeff',
    spotlightKind: 'board'
  },
  {
    id: 'arena_miller_ford',
    screen: 'battle',
    title: 'Meteor & Friendly Fire',
    body: 'Meteor scatters all four adjacent tiles — allies included! Shove a Brute into an Archer beam lane and let the beat ① shot strike its own ally.',
    touchBody: 'Meteor scatters all four adjacent tiles — allies included! Shove a Brute into an Archer beam lane and let the beat ① shot strike its own ally.',
    category: 'tactics',
    icon: 'sparkle',
    accentHex: '#ffb347',
    spotlightKind: 'board'
  },
  {
    id: 'arena_sunken_bridge',
    screen: 'battle',
    title: 'Pulse Shards & Gale Shift',
    body: 'Gale Shift slides any unit or Shard two tiles. Detonating a Pulse Shard blasts all four neighbors — line up the target before setting it off.',
    touchBody: 'Gale Shift slides any unit or Shard two tiles. Detonating a Pulse Shard blasts all four neighbors — line up the target before setting it off.',
    category: 'tactics',
    icon: 'bolt',
    accentHex: '#66e6a3',
    spotlightKind: 'board'
  },
  {
    id: 'arena_lantern_crypt',
    screen: 'battle',
    title: 'Prism Bend & Twist',
    body: 'Prism Twist rotates any Prism Shard 90° for 0 AP. Bend a Bone Archer beam into a foe or a Pulse Shard so the enemy fires the first shot.',
    touchBody: 'Prism Twist rotates any Prism Shard 90° for 0 AP. Bend a Bone Archer beam into a foe or a Pulse Shard so the enemy fires the first shot.',
    category: 'tactics',
    icon: 'sparkle',
    accentHex: '#7ce8ff',
    spotlightKind: 'board'
  },
  {
    id: 'arena_frostspire_pass',
    screen: 'battle',
    title: 'Strike, Gravity Well & Beacon Swap',
    body: 'All Skill 2 abilities and four Tactic Cards are now open. Pull foes together with Gravity Well, swap with a Shard via Beacon Swap, and Deploy your own Prisms and Pulses.',
    touchBody: 'All second hero skills and four Tactic Cards are now open. Pull foes together with Gravity Well, swap with a Shard via Beacon Swap, and deploy your own Prisms and Pulses.',
    category: 'tactics',
    icon: 'sword',
    accentHex: '#9fd3ff',
    spotlightKind: 'board'
  },
  {
    id: 'arena_obsidian_gate',
    screen: 'battle',
    title: 'Caldera Catharsis',
    body: 'Chain downhill cliff drops for bonus momentum, then set off Pulse Shards for a multi-tier domino wipe. Every hero skill and Tactic Card is in play — enjoy the fireworks.',
    touchBody: 'Chain downhill cliff drops for bonus momentum, then set off Pulse Shards for a multi-tier domino wipe. Every hero skill and Tactic Card is in play — enjoy the fireworks.',
    category: 'tactics',
    icon: 'bolt',
    accentHex: '#ff9d3b',
    spotlightKind: 'board'
  },
  {
    id: 'arena_eclipse_throne',
    screen: 'battle',
    title: 'The Prism Gambit',
    body: 'Greed kills here. Open with a quiet 0-damage setup turn using Prism Twist and Deployed Shards, then spring a Gravity-Well beam-refraction chain that leaves all heroes standing.',
    touchBody: 'Greed kills here. Open with a quiet 0-damage setup turn using Prism Twist and Deployed Shards, then spring a Gravity-Well beam-refraction chain that leaves all heroes standing.',
    category: 'tactics',
    icon: 'star',
    accentHex: '#ffd24d',
    spotlightKind: 'board'
  },

  // ── Codex tips (1) ────────────────────────────────────────────────────────
  {
    id: 'codex_overview',
    screen: 'codex',
    title: 'Tactical Codex & Bestiary',
    body: 'Browse discovered enemies, heroes, gear drops, and tactical counter-tips anytime—and replay tutorials from Pause Settings.',
    touchBody: 'Tap any tab to browse discovered enemies, heroes, gear drops, and tactical counter-tips—and replay tutorials from Pause Settings.',
    category: 'codex',
    icon: 'flag',
    accentHex: '#7ce8ff',
    spotlightIds: ['codex-tab-bar', 'codex-modal'],
    steps: [
      {
        title: 'Codex Categories',
        body: 'Use the 3 tabs to switch between the Enemy Bestiary, Hero Roster, and Gear & Drops archive.',
        touchBody: 'Tap the 3 tabs to switch between the Enemy Bestiary, Hero Roster, and Gear archive.',
        actionPrompt: 'Track your discovery completion percentage in each tab.',
        touchActionPrompt: 'Track your discovery completion percentage in each tab.',
        spotlightIds: ['codex-tab-bar'],
        icon: 'flag',
        accentHex: '#7ce8ff'
      },
      {
        title: 'Discovery Progress',
        body: 'Unseen foes, heroes, and gear appear as ??? until you encounter or collect them. Select any unlocked entry to inspect it.',
        touchBody: 'Unseen foes, heroes, and gear appear as ??? until you encounter or collect them. Tap any unlocked entry to inspect it.',
        actionPrompt: 'Defeat new enemies and claim loot to fill out your Codex.',
        touchActionPrompt: 'Defeat new enemies and claim loot to fill out your Codex.',
        spotlightIds: ['codex-left-pane', 'codex-mobile-list'],
        icon: 'target',
        accentHex: '#ffd24d'
      },
      {
        title: 'Detailed Breakdown',
        body: 'The detail pane shows full combat stats, signature abilities, tactical counter-tips, and scouted territories. Replay tutorials anytime from Pause Settings.',
        touchBody: 'The detail pane shows full combat stats, signature abilities, tactical counter-tips, and scouted territories. Replay tutorials anytime from Pause Settings.',
        actionPrompt: 'Check enemy abilities & counter-tips before tough stages!',
        touchActionPrompt: 'Check enemy abilities & counter-tips before tough stages!',
        spotlightIds: ['codex-detail-pane'],
        icon: 'sparkle',
        accentHex: '#66e6a3'
      }
    ]
  }
]

export const DISCOVERY_TIP_IDS: readonly DiscoveryTipId[] = DISCOVERY_TIPS.map(t => t.id)

const DISCOVERY_TIP_MAP: ReadonlyMap<DiscoveryTipId, DiscoveryTipSpec> = new Map(
  DISCOVERY_TIPS.map(spec => [spec.id, spec])
)

function requireDiscoveryTip(id: DiscoveryTipId): DiscoveryTipSpec {
  const spec = DISCOVERY_TIP_MAP.get(id)
  if (!spec) throw new Error(`Missing discovery tip spec: ${id}`)
  return spec
}

export const DISCOVERY_TIP_BY_ID: Readonly<Record<DiscoveryTipId, DiscoveryTipSpec>> = {
  deploy: requireDiscoveryTip('deploy'),
  move_attack: requireDiscoveryTip('move_attack'),
  high_ground: requireDiscoveryTip('high_ground'),
  facing_backstab: requireDiscoveryTip('facing_backstab'),
  shrine: requireDiscoveryTip('shrine'),
  hazards: requireDiscoveryTip('hazards'),
  zoc: requireDiscoveryTip('zoc'),
  tactic_cards: requireDiscoveryTip('tactic_cards'),
  status_combos: requireDiscoveryTip('status_combos'),
  ko_revive: requireDiscoveryTip('ko_revive'),
  objective_special: requireDiscoveryTip('objective_special'),
  pincer: requireDiscoveryTip('pincer'),
  forced_movement: requireDiscoveryTip('forced_movement'),
  destructible_cover: requireDiscoveryTip('destructible_cover'),
  counter_attack: requireDiscoveryTip('counter_attack'),
  ct_timeline: requireDiscoveryTip('ct_timeline'),
  weather: requireDiscoveryTip('weather'),
  boss_telegraph: requireDiscoveryTip('boss_telegraph'),
  stage_mechanic: requireDiscoveryTip('stage_mechanic'),
  bond_assist: requireDiscoveryTip('bond_assist'),
  bond_tactic: requireDiscoveryTip('bond_tactic'),
  arena_border_watch: requireDiscoveryTip('arena_border_watch'),
  arena_miller_ford: requireDiscoveryTip('arena_miller_ford'),
  arena_sunken_bridge: requireDiscoveryTip('arena_sunken_bridge'),
  arena_lantern_crypt: requireDiscoveryTip('arena_lantern_crypt'),
  arena_frostspire_pass: requireDiscoveryTip('arena_frostspire_pass'),
  arena_obsidian_gate: requireDiscoveryTip('arena_obsidian_gate'),
  arena_eclipse_throne: requireDiscoveryTip('arena_eclipse_throne'),
  map_overview: requireDiscoveryTip('map_overview'),
  map_mastery: requireDiscoveryTip('map_mastery'),
  map_oakhaven: requireDiscoveryTip('map_oakhaven'),
  map_world_event: requireDiscoveryTip('map_world_event'),
  map_challenge_tiers: requireDiscoveryTip('map_challenge_tiers'),
  map_boss_rematch: requireDiscoveryTip('map_boss_rematch'),
  map_crownless_deep: requireDiscoveryTip('map_crownless_deep'),
  map_endless: requireDiscoveryTip('map_endless'),
  camp_squad_merge: requireDiscoveryTip('camp_squad_merge'),
  camp_subspec: requireDiscoveryTip('camp_subspec'),
  camp_armory_diff: requireDiscoveryTip('camp_armory_diff'),
  camp_temper_sets: requireDiscoveryTip('camp_temper_sets'),
  camp_forge: requireDiscoveryTip('camp_forge'),
  camp_tactic_deck: requireDiscoveryTip('camp_tactic_deck'),
  camp_packs_pity: requireDiscoveryTip('camp_packs_pity'),
  camp_bonds: requireDiscoveryTip('camp_bonds'),
  codex_overview: requireDiscoveryTip('codex_overview')
}
