import {
  ARENA_CAMPAIGN_STAGES,
  getNextArenaCampaignStage,
  isArenaCampaignStageUnlocked
} from '../arena-campaign.ts'
import type { ArenaCampaignStageSpec } from '../arena-campaign.ts'
import {
  ARENA_EXTENDED_CARDS,
  ARENA_THEMED_PACKS,
  MAX_ARENA_DECK_SIZE,
  MIN_ARENA_DECK_SIZE,
  deserializeArenaProgress,
  equipArenaHeroPerk,
  equipArenaHeroRelic,
  getArenaPackItemName,
  openThemedArenaPack,
  recordArenaStageClear,
  toggleArenaDeckCard
} from '../arena-perks.ts'
import type {
  ArenaExtendedCardId,
  ArenaHeroPerkId,
  ArenaPackOpenResult,
  ArenaProgressState,
  ArenaRelicId,
  ArenaStageClearResult,
  ArenaThemedPackId
} from '../arena-perks.ts'
import type { ArenaState } from '../arena-sim.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

export type ArenaCampaignHeroKey = keyof ArenaProgressState['heroPerks']

export type ArenaMapMode = 'campaign' | 'sandbox'

export interface ArenaCampaignHost {
  readonly buildBattleState: (stageId: string) => ArenaState | null
  readonly onChanged: () => void
  readonly onEnterBattle: (state: ArenaState, stage: ArenaCampaignStageSpec) => void
  readonly onExitToTitle: () => void
  readonly onOpenCamp?: () => void
  readonly onOpenMap?: () => void
  readonly onEnterSandbox?: (presetIndex: 0 | 1 | 2 | 3) => void
  readonly onStageSelected?: (stageId: string) => void
  readonly onMapModeChanged?: (mode: ArenaMapMode) => void
  readonly onSound?: (kind: 'tap' | 'buy' | 'equip' | 'error') => void
  readonly onEquipFlourish?: (heroKey: ArenaCampaignHeroKey, accentHex?: string) => void
}

export interface ArenaCampaignControllerState {
  progress: ArenaProgressState
  selectedStageId: string
  campTab: 'packs' | 'deck' | 'perks'
  lastPackResult: ArenaPackOpenResult | null
  toastText: string
  toastTimer: number
  mapMode: ArenaMapMode
  selectedPresetIndex: 0 | 1 | 2 | 3
  mechanicTipOpen: boolean
}

export interface ArenaMapBoardBand {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ArenaMapBandLayout {
  readonly headerHeight: number
  readonly routeHeight: number
  readonly bottomHeight: number
  readonly gap: number
}

export function getArenaMapBandLayout(vp: ViewportProfile): ArenaMapBandLayout {
  return {
    headerHeight: 46,
    routeHeight: 48,
    bottomHeight: vp.isPortraitPhone ? 126 : 70,
    gap: 4
  }
}

export function computeArenaMapBoardBand(
  vp: ViewportProfile,
  w: number,
  h: number
): ArenaMapBoardBand {
  const layout = getArenaMapBandLayout(vp)
  const extraModeRow = w < 480 ? 44 + layout.gap : 0
  const x = vp.safeArea.left
  const y = vp.safeArea.top + layout.headerHeight + layout.gap + extraModeRow + layout.routeHeight + layout.gap
  const width = Math.max(0, w - vp.safeArea.left - vp.safeArea.right)
  const height = Math.max(
    0,
    h - vp.safeArea.top - vp.safeArea.bottom - layout.headerHeight - extraModeRow - layout.routeHeight - layout.bottomHeight - layout.gap * 3
  )
  return { x, y, width, height }
}

const HERO_LABELS: Readonly<Record<ArenaCampaignHeroKey, string>> = {
  aldric: 'Aldric',
  vesper: 'Vesper',
  lyra: 'Lyra'
}

const DEFAULT_TOAST_SECONDS = 2.4

function setToast(
  ctrl: ArenaCampaignControllerState,
  text: string,
  duration = DEFAULT_TOAST_SECONDS
): void {
  ctrl.toastText = text
  ctrl.toastTimer = text.length > 0 ? duration : 0
}

function fail(ctrl: ArenaCampaignControllerState, host: ArenaCampaignHost, reason: string): void {
  setToast(ctrl, reason)
  host.onSound?.('error')
  host.onChanged()
}

function findStage(stageId: string): ArenaCampaignStageSpec | undefined {
  return ARENA_CAMPAIGN_STAGES.find((stage) => stage.stageId === stageId)
}

function findCardName(cardId: ArenaExtendedCardId): string {
  const spec = ARENA_EXTENDED_CARDS.find((card) => card.id === cardId)
  return spec ? spec.name : cardId
}

function formatPackItems(result: ArenaPackOpenResult): string {
  if (result.items.length === 0) return ''
  return result.items.map((itemId) => getArenaPackItemName(itemId)).join(', ')
}

function formatPackBanner(result: ArenaPackOpenResult): string {
  if (result.items.length === 0 && result.packCompleted) {
    return `Pack complete — refunded ${result.goldRefunded}g`
  }
  const names = formatPackItems(result)
  const completeSuffix = result.packCompleted ? ' — pack complete!' : ''
  const refundSuffix = result.goldRefunded > 0 ? ` (+${result.goldRefunded}g refund)` : ''
  return names.length > 0
    ? `Opened pack: ${names}${completeSuffix}${refundSuffix}`
    : `Pack opened${completeSuffix}${refundSuffix}`
}

function formatStageClearSummary(
  stage: ArenaCampaignStageSpec,
  result: ArenaStageClearResult
): string {
  if (result.firstClear) {
    const packNote = result.pack && result.pack.items.length > 0
      ? ` + ${formatPackItems(result.pack)}`
      : result.pack && result.pack.packCompleted
        ? ` + pack refund ${result.pack.goldRefunded}g`
        : ''
    return `${stage.title} — First clear! +${result.goldAwarded}g${packNote}`
  }
  return `${stage.title} — Replay clear: +${result.goldAwarded}g`
}

export function createArenaCampaignControllerState(
  progress?: ArenaProgressState
): ArenaCampaignControllerState {
  const nextProgress = progress ?? deserializeArenaProgress(null)
  const nextStage = getNextArenaCampaignStage(nextProgress.clearedStageIds)
  return {
    progress: nextProgress,
    selectedStageId: nextStage.stageId,
    campTab: 'packs',
    lastPackResult: null,
    toastText: '',
    toastTimer: 0,
    mapMode: 'campaign',
    selectedPresetIndex: 0,
    mechanicTipOpen: false
  }
}

export function setMapMode(
  ctrl: ArenaCampaignControllerState,
  mode: ArenaMapMode,
  host: ArenaCampaignHost
): boolean {
  if (ctrl.mapMode === mode) return false
  ctrl.mapMode = mode
  ctrl.mechanicTipOpen = false
  setToast(ctrl, mode === 'sandbox' ? 'Sandbox presets — no campaign rewards' : 'Shard Campaign', 1.8)
  host.onMapModeChanged?.(mode)
  host.onSound?.('tap')
  host.onChanged()
  return true
}

export function selectSandboxPreset(
  ctrl: ArenaCampaignControllerState,
  presetIndex: 0 | 1 | 2 | 3,
  host: ArenaCampaignHost
): void {
  if (ctrl.selectedPresetIndex !== presetIndex) {
    ctrl.selectedPresetIndex = presetIndex
    ctrl.mechanicTipOpen = false
    host.onSound?.('tap')
    host.onChanged()
  }
}

export function deploySandboxPreset(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost
): boolean {
  if (!host.onEnterSandbox) {
    fail(ctrl, host, 'Sandbox is unavailable')
    return false
  }
  ctrl.mechanicTipOpen = false
  host.onSound?.('tap')
  host.onEnterSandbox(ctrl.selectedPresetIndex)
  return true
}

export function selectStage(
  ctrl: ArenaCampaignControllerState,
  stageId: string,
  host: ArenaCampaignHost
): boolean {
  const stage = findStage(stageId)
  if (!stage) {
    fail(ctrl, host, 'Unknown campaign stage')
    return false
  }
  if (!isArenaCampaignStageUnlocked(ctrl.progress.clearedStageIds, stage.stageId)) {
    fail(ctrl, host, `${stage.title} is locked — clear the previous stage first`)
    return false
  }
  ctrl.selectedStageId = stage.stageId
  host.onStageSelected?.(stage.stageId)
  host.onSound?.('tap')
  host.onChanged()
  return true
}

export function deploySelectedStage(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost
): boolean {
  const stage = findStage(ctrl.selectedStageId)
  if (!stage) {
    fail(ctrl, host, 'No campaign stage selected')
    return false
  }
  if (!isArenaCampaignStageUnlocked(ctrl.progress.clearedStageIds, stage.stageId)) {
    fail(ctrl, host, `${stage.title} is locked — clear the previous stage first`)
    return false
  }
  const state = host.buildBattleState(stage.stageId)
  if (!state) {
    fail(ctrl, host, `Battlefield unavailable for ${stage.title}`)
    return false
  }
  ctrl.mechanicTipOpen = false
  host.onSound?.('tap')
  host.onEnterBattle(state, stage)
  host.onChanged()
  return true
}

/**
 * Record a battle result. Wins pay the stage spec reward; first clears also grant the
 * one-time reward pack, while replays pay only the reduced replay gold. Repeated calls
 * for an already cleared stage never re-grant the first-clear reward.
 */
export function recordBattleResult(
  ctrl: ArenaCampaignControllerState,
  stageId: string,
  won: boolean,
  host: ArenaCampaignHost
): string {
  const stage = findStage(stageId)
  if (!stage) {
    fail(ctrl, host, 'Unknown campaign stage result')
    return 'Unknown stage — no reward'
  }
  if (!won) {
    const summary = `${stage.title} — Defeat: no reward`
    setToast(ctrl, summary)
    host.onSound?.('error')
    host.onChanged()
    return summary
  }
  const result = recordArenaStageClear(
    ctrl.progress,
    stage.stageId,
    stage.rewardGold,
    stage.rewardPackId
  )
  if (!result.ok) {
    fail(ctrl, host, result.reason ?? 'Could not record stage clear')
    return 'No reward recorded'
  }
  if (result.pack) ctrl.lastPackResult = result.pack
  const summary = formatStageClearSummary(stage, result)
  setToast(ctrl, summary, 2.8)
  host.onSound?.(result.firstClear && result.pack ? 'buy' : 'tap')
  host.onChanged()
  return summary
}

export function buyPack(
  ctrl: ArenaCampaignControllerState,
  packId: ArenaThemedPackId,
  host: ArenaCampaignHost
): boolean {
  const pack = ARENA_THEMED_PACKS.find((entry) => entry.id === packId)
  const result = openThemedArenaPack(ctrl.progress, packId)
  ctrl.lastPackResult = result
  if (!result.ok) {
    const cost = pack ? pack.cost : 0
    const reason = result.reason === 'insufficient_gold'
      ? `Need ${cost} gold for ${pack ? pack.name : 'that pack'}`
      : result.reason === 'unknown_pack'
        ? 'Unknown pack'
        : 'Could not open pack'
    fail(ctrl, host, reason)
    return false
  }
  const banner = formatPackBanner(result)
  const packLabel = pack ? pack.name : 'pack'
  setToast(ctrl, `${packLabel} — ${banner}`, 2.4)
  host.onSound?.('buy')
  host.onChanged()
  return true
}

export function toggleDeck(
  ctrl: ArenaCampaignControllerState,
  cardId: ArenaExtendedCardId,
  host: ArenaCampaignHost
): boolean {
  const result = toggleArenaDeckCard(ctrl.progress, cardId)
  if (!result.ok) {
    const reason = result.reason === 'deck_min_size'
      ? `Deck needs at least ${MIN_ARENA_DECK_SIZE} cards`
      : result.reason === 'deck_max_size'
        ? `Deck is full (${MAX_ARENA_DECK_SIZE} cards)`
        : result.reason === 'card_not_owned'
          ? 'Card not owned'
          : 'Could not update deck'
    fail(ctrl, host, reason)
    return false
  }
  const name = findCardName(cardId)
  const msg = result.inDeck
    ? `${name} added — deck ${result.deck.length}/${MAX_ARENA_DECK_SIZE}`
    : `${name} benched — deck ${result.deck.length}/${MIN_ARENA_DECK_SIZE}..${MAX_ARENA_DECK_SIZE}`
  setToast(ctrl, msg, 2.0)
  host.onSound?.('tap')
  host.onChanged()
  return true
}

export function equipPerk(
  ctrl: ArenaCampaignControllerState,
  heroKey: ArenaCampaignHeroKey,
  perkId: ArenaHeroPerkId | null,
  host: ArenaCampaignHost
): boolean {
  const result = equipArenaHeroPerk(ctrl.progress, heroKey, perkId)
  if (!result.ok) {
    const reason = result.reason === 'perk_locked'
      ? 'Perk not unlocked yet'
      : result.reason === 'wrong_hero'
        ? 'That perk belongs to another hero'
        : result.reason === 'unknown_perk'
          ? 'Unknown perk'
          : 'Could not equip perk'
    fail(ctrl, host, reason)
    return false
  }
  const heroLabel = HERO_LABELS[heroKey]
  const msg = perkId === null
    ? `${heroLabel} perk cleared`
    : `${heroLabel} equips ${getArenaPackItemName(perkId)}`
  setToast(ctrl, msg, 2.0)
  host.onSound?.('equip')
  if (perkId !== null) host.onEquipFlourish?.(heroKey, '#f5c451')
  host.onChanged()
  return true
}

export function equipRelic(
  ctrl: ArenaCampaignControllerState,
  heroKey: ArenaCampaignHeroKey,
  relicId: ArenaRelicId | null,
  host: ArenaCampaignHost
): boolean {
  const result = equipArenaHeroRelic(ctrl.progress, heroKey, relicId)
  if (!result.ok) {
    const isLocked = relicId !== null && !ctrl.progress.unlockedRelics.includes(relicId)
    const reason = result.reason === 'relic_locked' || (result.reason === 'wrong_hero' && isLocked)
      ? 'Relic not unlocked yet'
      : result.reason === 'wrong_hero'
        ? 'That relic belongs to another hero'
        : result.reason === 'unknown_relic'
          ? 'Unknown relic'
          : 'Could not equip relic'
    fail(ctrl, host, reason)
    return false
  }
  const heroLabel = HERO_LABELS[heroKey]
  if (relicId === null) {
    setToast(ctrl, `${heroLabel} relic cleared`, 2.0)
  } else if (result.displacedHeroKey) {
    setToast(
      ctrl,
      `${heroLabel} equips ${getArenaPackItemName(relicId)} (taken from ${HERO_LABELS[result.displacedHeroKey]})`,
      2.2
    )
  } else {
    setToast(ctrl, `${heroLabel} equips ${getArenaPackItemName(relicId)}`, 2.0)
  }
  host.onSound?.('equip')
  if (relicId !== null) host.onEquipFlourish?.(heroKey, '#6ee7ff')
  host.onChanged()
  return true
}

export function toggleMechanicTip(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost
): boolean {
  ctrl.mechanicTipOpen = !ctrl.mechanicTipOpen
  host.onSound?.('tap')
  host.onChanged()
  return ctrl.mechanicTipOpen
}

export function closeMechanicTip(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost
): boolean {
  if (!ctrl.mechanicTipOpen) return false
  ctrl.mechanicTipOpen = false
  host.onChanged()
  return true
}

export function setCampTab(
  ctrl: ArenaCampaignControllerState,
  tab: 'packs' | 'deck' | 'perks',
  host: ArenaCampaignHost
): void {
  ctrl.campTab = tab
  ctrl.toastText = ''
  ctrl.toastTimer = 0
  host.onSound?.('tap')
  host.onChanged()
}

export function stepArenaCampaignController(
  ctrl: ArenaCampaignControllerState,
  dt: number
): boolean {
  if (ctrl.toastTimer <= 0) return false
  ctrl.toastTimer = Math.max(0, ctrl.toastTimer - Math.max(0, dt))
  if (ctrl.toastTimer === 0 && ctrl.toastText.length > 0) {
    ctrl.toastText = ''
    return true
  }
  return false
}
