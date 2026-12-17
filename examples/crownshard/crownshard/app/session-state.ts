import type { createGamePage, createLowPolyRenderer, createPerfLogger, createPerfMonitor, createSpring } from 'ridgetop'
import type { createCanvasUi, LayoutNode } from 'ridgetop/ui'
import type { createPortraitStore } from '../art.ts'
import type { createCrownshardAudio } from '../audio.ts'
import type { createCrownshardScene } from '../scene.ts'
import { createWorldMap3DCamera } from '../world-map-3d.ts'
import { createTurnBoundaryTracker, getEquipmentByUid, persistSave, serializeBattleState } from '../simulation.ts'
import type { CodexTab } from '../simulation.ts'
import type { BattleSaveSnapshot, BattleState, BattleUnit, DiscoveryTipId, GameState, OwnedHeroCard, PackId, PackRevealItem, PathOpportunityPreview, Rarity, SaveData, StageDifficultyTier, StageMutatorId, TurnActionKind } from '../types.ts'
import type { GamepadNavTracker, GridCursorState } from '../grid-cursor.ts'
import { computeViewportProfile, readDomSafeAreaInsets } from '../viewport-profile.ts'
import type { InputModalityTracker, ViewportProfile } from '../viewport-profile.ts'
import type { FanfareDrawOpts } from '../ui-art.ts'
import type { CampTabId } from '../progression-unlocks.ts'
import type { OtaBannerState } from '../ota-ui.ts'
import type { ArenaControllerState } from './arena-controller.ts'
import type { ArenaCampaignControllerState } from './arena-campaign-controller.ts'

export type Screen = 'title' | 'world' | 'camp' | 'codex' | 'story' | 'battle' | 'arena' | 'arena_map' | 'arena_camp' | 'victory' | 'defeat' | 'paused'

export type CampTab = 'squad' | 'armory' | 'deck' | 'forge' | 'decks'

export type WorldInspectorTab = 'overview' | 'challenge' | 'trade'

export type ArmoryFilter = 'all' | 'weapon' | 'armor' | 'relic'

export type ForgeCategory = 'heroes' | 'weapon' | 'armor' | 'relic'

export interface PackAnimState {
  readonly packId: PackId
  readonly cards: readonly PackRevealItem[]
  readonly bestRarity: Rarity
  elapsed: number
  phase: 'spin' | 'reveal'
  flipStartTimes: number[]
  lastTickStep: number
  burstPlayed: boolean
}

export const PACK_SPIN_DURATION = 1.35

export const PACK_FLIP_DURATION = 0.42

export const PACK_FLIP_STAGGER = 0.36

export const ARMORY_FILTERS: readonly ArmoryFilter[] = ['all', 'weapon', 'armor', 'relic']

export const FORGE_CATEGORIES: readonly ForgeCategory[] = ['heroes', 'weapon', 'armor', 'relic']

export const TERRAIN_LABEL: Record<string, string> = {
  grass: 'Meadow',
  stone: 'Flagstone (+1 DEF)',
  hill: 'Ridge Terrace',
  bridge: 'Bridge (-1 DEF)',
  water: 'Deep Water (Blocked)',
  shrine: 'Sun Shrine (+14 HP, +1 DEF)',
  pillar: 'Stone Pillar (LoS · Cover)',
  cracked_pillar: 'Cracked Pillar (Destructible · Blocks LoS)',
  lava: 'Molten Rift (Blocked)',
  snow: 'Deep Snow (2 Move)',
  darkstone: 'Obsidian Floor (+2 DEF)',
  stairs: 'Stone Stairs (Climb)',
  void: 'Chasm',
  lava_geyser: 'Lava Geyser (12 Fire DMG + Burn)',
  ice: 'Ice Sheet (+1 Glide Move)',
  cursed_altar: 'Cursed Altar (-10 HP · +Empower & +1 AP)',
  tall_grass: 'Tall Grass (+3 Ranged Cover · -12% Crit)',
  barricade: 'Timber Barricade (Destructible · Blocks LoS)'
}

export const BIOME_NAME: Readonly<Record<string, string>> = {
  meadow: 'Solis Meadow',
  river: 'Silverfen River',
  crypt: 'Ashen Crypt',
  frost: 'Frostspire Highlands',
  volcano: 'Emberwaste Caldera',
  throne: 'Eclipse Throne',
  dunes: 'Sunbleached Dunes',
  aether: 'Aether Isles',
  expanse: 'Shattered Expanse'
}

export const SPEAKER_PORTRAIT: Record<string, string> = {
  'Sir Aldric': 'knight',
  Lyra: 'archer',
  Vesper: 'mage',
  'Archon Malakor': 'eclipse_archon',
  'Grom, Briar Warlord': 'briar_warlord',
  'Vex, Mire Matriarch': 'mire_matriarch',
  'Vaelen, Ash Inquisitor': 'ash_inquisitor',
  'Jarl Skadi': 'frost_jarl',
  'Ignar, Magma Warden': 'magma_warden',
  'Dune Sovereign': 'dune_sovereign_boss',
  'Astral Warden': 'astral_warden_boss',
  'The Unbroken Crown': 'unbroken_crown_boss',
  'Lich Vaelen': 'lich_vaelen',
  'Rimefang, Glacial Frostwyrm': 'frostwyrm_rimefang',
  'Ignis Titan': 'ignis_titan',
  'Abyssal Sovereign': 'eclipse_archon'
}

export const ACT_ID_ALIASES: Record<string, string> = {
  'cs-start': 'cs-play',
  'cs-story-deploy': 'cs-story-go',
  'cs-story-camp': 'cs-story-back',
  'cs-pack-recruit': 'cs-buy-recruit',
  'cs-pack-vanguard': 'cs-buy-vanguard',
  'cs-pack-sovereign': 'cs-buy-sovereign',
  'cs-merge': 'cs-merge-hero',
  'cs-hud-perf': 'cs-perf',
  'cs-act-basic': 'sk-basic',
  'cs-act-0': 'sk-0',
  'cs-act-1': 'sk-1',
  'cs-act-2': 'sk-2',
  'cs-tactic-0': 'hand-0',
  'cs-tactic-1': 'hand-1',
  'cs-tactic-2': 'hand-2',
  'cs-tactic-3': 'hand-3'
}

export const TITLE_HINTS: readonly (readonly [string, string])[] = [
  ['Arrows / Click', 'Cursor / Move'],
  ['Enter / 1-4', 'Act / Skills'],
  ['Q / E', 'Snap 90°'],
  ['Space / F', 'Wait / Face']
]

export const TITLE_HINTS_TOUCH: readonly (readonly [string, string])[] = [
  ['Tap Tile', 'Move / Strike'],
  ['Tap Skill', 'Cast / Inspect'],
  ['Pinch / Twist', 'Zoom / Orbit'],
  ['Tap Wait', 'Save CT / Face']
]

export function toCampTabId(tab: CampTab): CampTabId {
  return tab === 'decks' ? 'packs' : tab
}

export function fromCampTabId(tab: CampTabId): CampTab {
  return tab === 'packs' ? 'decks' : tab
}

export function wrapAngleDelta(rad: number): number {
  let d = rad
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export interface SceneTransitionState {
    kind: 'wipe' | 'dissolve'
    phase: 'cover' | 'reveal'
    spring: ReturnType<typeof createSpring>
    pendingScreen: Screen | null
    snapshot: HTMLCanvasElement | null
  }

export interface BoardDrag {
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    dragged: boolean
    pointerType: string
    button: number
  }

export interface PinchState {
    dist: number
    midX: number
    midY: number
    angle: number
  }

export interface CrownshardSession {
  page: ReturnType<typeof createGamePage>
  showPerfPanel: boolean
  stage: HTMLCanvasElement
  uiCanvas: HTMLCanvasElement
  renderer: Awaited<ReturnType<typeof createLowPolyRenderer>>
  scene: ReturnType<typeof createCrownshardScene>
  audio: ReturnType<typeof createCrownshardAudio>
  perf: ReturnType<typeof createPerfMonitor>
  portraitStore: ReturnType<typeof createPortraitStore>
  portraits: ReturnType<typeof createPortraitStore>["base"]
  state: GameState
  existingSave: SaveData | null
  arenaSupported: boolean
  resumableBattle: BattleSaveSnapshot | null
  turnSaveTracker: ReturnType<typeof createTurnBoundaryTracker>
  screen: Screen
  campTab: CampTab
  worldInspectorTab: WorldInspectorTab
  activeWorldInspectorTab: WorldInspectorTab | 'all'
  lastInspectedStageId: string | null
  codexTab: CodexTab
  codexPage: number
  codexSelectedId: string | null
  codexReturnScreen: 'world' | 'camp'
  pendingChapter: number
  pendingEndless: number
  DEFAULT_STAGE_CHALLENGE: { readonly tier: StageDifficultyTier; readonly mutators: readonly StageMutatorId[] }
  stageChallengePrefs: Map<string, { tier: StageDifficultyTier; mutators: StageMutatorId[]; }>
  armorySlotFilter: ArmoryFilter
  armoryCompatibleFilter: 'all' | 'compatible'
  forgeCategory: ForgeCategory
  rosterPage: number
  armoryPage: number
  deckPage: number
  forgePage: number
  campToast: string
  campToastTimer: number
  uiDirty: boolean
  hudRev: number
  lastSimMs: number
  lockedForecastCell: { col: number; row: number } | null
  dangerZoneOn: boolean
  combatLogOpen: boolean
  weatherInspectorOpen: boolean
  battleToolsOpen: boolean
  combatLogScroll: number
  lastCombatLogId: number
  hoveredTurnUnitUid: string | null
  hoveredTurnSlotIdx: number
  hoveredActionKind: TurnActionKind | null
  hoveredArmoryEquipUid: string | null
  inspectedArmoryEquipUid: string | null
  lastPointerType: string
  gridCursor: GridCursorState
  gamepadTracker: GamepadNavTracker
  gamepadScreenGuardFrames: number
  suppressUiBackUntil: number
  armoryEquipIdByWidget: Map<string, string>
  mobileHandOpen: boolean
  mobileCampCollapsed: boolean
  lastForecastSig: string
  forecastPulseTick: number
  tutorialTipId: DiscoveryTipId | null
  tutorialStepIndex: number
  tutorialPulseTick: number
  tutorialLayoutRetryKey: string
  arenaTutorialChoiceOpen: boolean
  resultAnimTime: number
  worldMapTime: number
  worldMap3DCam: ReturnType<typeof createWorldMap3DCamera>
  pendingWorldFlyIn: (() => void) | null
  worldMapDrag: { pointerId: number; lastX: number; lastY: number; dragged: boolean; mode: 'pan' | 'orbit' } | null
  worldMapTouches: Map<number, { x: number; y: number; }>
  worldMapPinch: { dist: number; midX: number; midY: number; angle: number } | null
  selectedWorldEventId: string | null
  pendingWorldEventId: string | null
  packAnim: PackAnimState | null
  fanfare: (Omit<FanfareDrawOpts, 'elapsed'> & { elapsed: number }) | null
  modalityTracker: InputModalityTracker
  detachModalityTracker: () => void
  unsubscribeModality: () => void
  isLocalWebHost: boolean
  otaState: OtaBannerState
  liveSafeArea: { top: number; right: number; bottom: number; left: number; }
  focusMode: boolean
  worldMapInspectorOpen: boolean
  turnTimelineExpanded: boolean
  pendingOaMoveCell: { col: number; row: number; preview: PathOpportunityPreview } | null
  inspectedTileCell: { col: number; row: number } | null
  battleTouchInfoText: string
  battleTouchInfoTimer: number
  perfLogger: ReturnType<typeof createPerfLogger>
  sceneTransition: SceneTransitionState | null
  snapshotCanvas: HTMLCanvasElement | null
  primedTransitionSnapshot: HTMLCanvasElement | null
  ui: ReturnType<typeof createCanvasUi>
  inputAbort: AbortController
  sig: { signal: AbortSignal; }
  boardDrag: BoardDrag | null
  activeTouches: Map<number, { x: number; y: number; }>
  pinchState: PinchState | null
  suppressTouchTap: boolean
  unlockAudioOnGesture: () => void
  lastBattlePhase: BattleState["phase"] | null
  lastActiveUid: string | null
  lastBattleTurn: number
  lastRenderAt: number | undefined
  perfUiTick: number
  lastCompassSig: number
  lastDownedCount: number
  lastBanterId: number
  arenaCtrl: ArenaControllerState | null
  arenaCampaign: ArenaCampaignControllerState | null
  buildUiTree: (w: number, h: number) => LayoutNode
}

  export function heroCardPortrait(s: CrownshardSession, hero: OwnedHeroCard | undefined): HTMLCanvasElement | undefined {
    if (!hero) return undefined
    return s.portraitStore.getHero(hero.heroId, {
      stars: hero.stars,
      weaponId: getEquipmentByUid(s.state.campaign, hero.weaponUid)?.equipId,
      armorId: getEquipmentByUid(s.state.campaign, hero.armorUid)?.equipId,
      relicId: getEquipmentByUid(s.state.campaign, hero.relicUid)?.equipId
    })
  }

  export function battleUnitPortrait(s: CrownshardSession, unit: BattleUnit | undefined): HTMLCanvasElement | undefined {
    if (!unit) return undefined
    if (unit.team === 'ally' && unit.heroId) {
      return s.portraitStore.getHero(unit.heroId, {
        stars: unit.stars,
        weaponId: unit.weaponId,
        armorId: unit.armorId,
        relicId: unit.relicId
      })
    }
    return s.portraits[unit.enemyId ?? unit.heroId ?? 'knight']
  }

  export function getViewportProfile(s: CrownshardSession, w: number, h: number): ViewportProfile {
    const vp = computeViewportProfile(w, h, {
      modality: s.modalityTracker.getModality(),
      safeArea: readDomSafeAreaInsets()
    })
    s.liveSafeArea.top = vp.safeArea.top
    s.liveSafeArea.right = vp.safeArea.right
    s.liveSafeArea.bottom = vp.safeArea.bottom
    s.liveSafeArea.left = vp.safeArea.left
    return vp
  }

  export function saveNow(s: CrownshardSession) {
    if (s.state.battle) {
      s.resumableBattle = serializeBattleState(s.state.battle, s.state.campaign.seed)
    }
    persistSave(s.page.storage, s.state, s.resumableBattle)
  }

  export function showToast(s: CrownshardSession, msg: string) {
    s.campToast = msg
    s.campToastTimer = 3.2
    s.uiDirty = true
  }

  export function clearArmoryHover(s: CrownshardSession, clearInspected = false) {
    s.hoveredArmoryEquipUid = null
    if (clearInspected) s.inspectedArmoryEquipUid = null
  }

  export function clearBattleHoverFeedback(s: CrownshardSession) {
    if (s.hoveredTurnUnitUid !== null || s.hoveredTurnSlotIdx !== -1 || s.hoveredActionKind !== null) {
      s.hoveredTurnUnitUid = null
      s.hoveredTurnSlotIdx = -1
      s.hoveredActionKind = null
      s.scene.setSpotlightUnit(null)
    }
  }

  export function getTestingBarTopRightClearance(s: CrownshardSession, w: number, topH: number): number {
    if (typeof document === 'undefined') return 0
    const bar = document.getElementById('ridgetop-testing-bar')
    if (!bar) return 0
    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return 0
    if (rect.top >= topH + 16 || rect.right < w - 40) return 0
    const collapsed = bar.classList.contains('rt-bar-collapsed') || rect.width <= 160
    if (!collapsed) return 0
    return Math.max(0, Math.ceil(w - rect.left) + 6)
  }
