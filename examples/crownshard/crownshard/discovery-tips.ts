import { getEffectiveHeroSkill } from './sub-specializations.ts'
import { cellHeightLevel, isUnitDowned, terrainWalkable } from './types.ts'
import type {
  BattleState,
  BattleUnit,
  CampaignState,
  DiscoveryTipId,
  GameState,
  GridCoord,
  TileTerrain
} from './types.ts'
import { computeZocPerimeterTiles, getOpposingZocSentinelsAt } from './zoc.ts'

/**
 * First-Time Discovery Tips — pure simulation catalog & cross-screen trigger engine.
 * Zero browser globals so it compiles cleanly to Godot GDScript and Node.
 *
 * Rules:
 * - Each mechanic, terrain, or screen tip fires at most once per campaign, tracked in `campaign.seenTips`.
 * - At most 1 tip is active (`battle.activeTipId` in battle; `campaign.activeScreenTipId` on non-battle screens).
 * - Extra event triggers queue in `battle.tipQueue` / `campaign.screenTipQueue`.
 * - Players can dismiss the active tip or disable all tips (`skipAllDiscoveryTips`).
 */

import { DISCOVERY_TIPS, DISCOVERY_TIP_BY_ID, DISCOVERY_TIP_IDS } from './discovery-tips-catalog.ts'
import type {
  CampDiscoveryTabId,
  CampDiscoveryTipContext,
  DiscoveryTipCategory,
  DiscoveryTipIcon,
  DiscoveryTipScreen,
  DiscoveryTipSpec,
  DiscoveryTipTriggerContext,
  GuidedTutorialStep,
  SpotlightTargetKind,
  WorldMapDiscoveryTipContext
} from './discovery-tips-catalog.ts'

export { DISCOVERY_TIPS, DISCOVERY_TIP_BY_ID, DISCOVERY_TIP_IDS }
export type {
  CampDiscoveryTabId,
  CampDiscoveryTipContext,
  DiscoveryTipCategory,
  DiscoveryTipIcon,
  DiscoveryTipScreen,
  DiscoveryTipSpec,
  DiscoveryTipTriggerContext,
  GuidedTutorialStep,
  SpotlightTargetKind,
  WorldMapDiscoveryTipContext
}

const VALID_TIP_SET: ReadonlySet<string> = new Set<string>(DISCOVERY_TIP_IDS)

const HAZARD_TERRAINS: ReadonlySet<TileTerrain> = new Set<TileTerrain>([
  'lava_geyser',
  'ice',
  'cursed_altar',
  'tall_grass',
  'barricade',
  'cracked_pillar'
])

/** True when `id` is a known DiscoveryTipId. */
export function isDiscoveryTipId(id: string): id is DiscoveryTipId {
  return VALID_TIP_SET.has(id)
}

/** Return modality-appropriate tip body text (touch copy on touch devices, desktop copy otherwise). */
export function getDiscoveryTipBody(spec: DiscoveryTipSpec, isTouch: boolean): string {
  return isTouch && spec.touchBody ? spec.touchBody : spec.body
}

/** Return desktop hotkey hint, or `undefined` on touch devices where keyboard shortcuts do not apply. */
export function getDiscoveryTipHotkey(spec: DiscoveryTipSpec, isTouch: boolean): string | undefined {
  return isTouch ? undefined : spec.hotkeyHint
}

/**
 * Return the ordered guided tutorial steps for a tip spec.
 * Multi-step tutorials return their explicit `steps` array; single-concept tips
 * synthesize a 1-step entry so every tutorial renders through the unified spotlight flow.
 */
export function getTutorialSteps(spec: DiscoveryTipSpec): readonly GuidedTutorialStep[] {
  if (spec.steps && spec.steps.length > 0) return spec.steps
  return [
    {
      title: spec.title,
      body: spec.body,
      touchBody: spec.touchBody,
      actionPrompt: spec.actionPrompt,
      touchActionPrompt: spec.touchActionPrompt,
      spotlightIds: spec.spotlightIds,
      spotlightKind: spec.spotlightKind,
      icon: spec.icon,
      accentHex: spec.accentHex,
      hotkeyHint: spec.hotkeyHint
    }
  ]
}

/** Return modality-appropriate body text for a guided tutorial step. */
export function getGuidedStepBody(step: GuidedTutorialStep, isTouch: boolean): string {
  return isTouch && step.touchBody ? step.touchBody : step.body
}

/** Return modality-appropriate action prompt for a guided tutorial step. */
export function getGuidedStepActionPrompt(step: GuidedTutorialStep, isTouch: boolean): string | undefined {
  return isTouch && step.touchActionPrompt ? step.touchActionPrompt : step.actionPrompt
}

/** Return desktop hotkey hint for a guided step, or `undefined` on touch devices. */
export function getGuidedStepHotkey(step: GuidedTutorialStep, isTouch: boolean): string | undefined {
  return isTouch ? undefined : step.hotkeyHint
}

/** Normalize raw `seenTips` array from saves: filter to valid tip IDs and deduplicate preserving order. */
export function normalizeSeenTips(raw: unknown): DiscoveryTipId[] {
  if (!Array.isArray(raw)) return []
  const out: DiscoveryTipId[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    if (!isDiscoveryTipId(item)) continue
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

/** Look up a tip spec by ID (returns null when unset or unknown). */
export function getDiscoveryTipSpec(id: DiscoveryTipId | string | null | undefined): DiscoveryTipSpec | null {
  if (!id || !isDiscoveryTipId(id)) return null
  return DISCOVERY_TIP_BY_ID[id]
}

/** True when `tipId` has already been seen/dismissed in this campaign. */
export function hasSeenDiscoveryTip(
  campaign: Pick<CampaignState, 'seenTips'>,
  tipId: DiscoveryTipId
): boolean {
  return Array.isArray(campaign.seenTips) && campaign.seenTips.includes(tipId)
}

/** True when discovery tips are enabled (not skipped/disabled by the player). */
export function areDiscoveryTipsEnabled(campaign: Pick<CampaignState, 'tipsDisabled'>): boolean {
  return campaign.tipsDisabled !== true
}

/** Return the currently displayed battle discovery tip spec, or null if none is active or tips are disabled. */
export function getActiveDiscoveryTip(state: Pick<GameState, 'campaign' | 'battle'>): DiscoveryTipSpec | null {
  if (!areDiscoveryTipsEnabled(state.campaign)) return null
  const battle = state.battle
  if (!battle || !battle.activeTipId) return null
  if (battle.phase === 'victory' || battle.phase === 'defeat') return null
  if (hasSeenDiscoveryTip(state.campaign, battle.activeTipId)) return null
  return getDiscoveryTipSpec(battle.activeTipId)
}

function ensureTipRuntime(battle: BattleState): void {
  if (battle.activeTipId === undefined) battle.activeTipId = null
  if (!Array.isArray(battle.tipQueue)) battle.tipQueue = []
}

function ensureScreenTipRuntime(campaign: CampaignState): void {
  if (campaign.activeScreenTipId === undefined) campaign.activeScreenTipId = null
  if (!Array.isArray(campaign.screenTipQueue)) campaign.screenTipQueue = []
}

function recordSeenTip(campaign: CampaignState, tipId: DiscoveryTipId): void {
  if (!Array.isArray(campaign.seenTips)) campaign.seenTips = []
  if (!campaign.seenTips.includes(tipId)) {
    campaign.seenTips.push(tipId)
  }
}

/**
 * Activate or queue a discovery tip if tips are enabled and the tip has never been seen.
 * Never activates or queues duplicates. Always displays at most 1 tip at a time.
 */
export function enqueueDiscoveryTip(state: GameState, tipId: DiscoveryTipId): boolean {
  if (!areDiscoveryTipsEnabled(state.campaign)) return false
  const battle = state.battle
  if (!battle || battle.phase === 'victory' || battle.phase === 'defeat') return false
  if (hasSeenDiscoveryTip(state.campaign, tipId)) return false
  ensureTipRuntime(battle)

  if (battle.activeTipId === tipId) return false
  if (battle.tipQueue.includes(tipId)) return false

  if (battle.activeTipId === null) {
    battle.activeTipId = tipId
  } else {
    battle.tipQueue.push(tipId)
  }
  return true
}

/** Event hook alias to trigger/queue a discovery tip on first encounter. */
export function triggerDiscoveryTip(state: GameState, tipId: DiscoveryTipId): boolean {
  return enqueueDiscoveryTip(state, tipId)
}

/**
 * Dismiss the currently visible battle discovery tip, mark it permanently seen in `campaign.seenTips`,
 * and promote the next unseen queued tip (if any).
 */
export function dismissDiscoveryTip(state: GameState): DiscoveryTipId | null {
  const battle = state.battle
  if (!battle) return null
  ensureTipRuntime(battle)
  const dismissed = battle.activeTipId
  if (!dismissed) return null

  recordSeenTip(state.campaign, dismissed)
  battle.activeTipId = null

  if (areDiscoveryTipsEnabled(state.campaign)) {
    while (battle.tipQueue.length > 0) {
      const next = battle.tipQueue.shift()
      if (next && !hasSeenDiscoveryTip(state.campaign, next)) {
        battle.activeTipId = next
        break
      }
    }
  } else {
    battle.tipQueue = []
  }

  return dismissed
}

/** Permanently suppress all remaining discovery tips and clear any active/queued tip immediately. */
export function skipAllDiscoveryTips(state: GameState): void {
  state.campaign.tipsDisabled = true
  state.campaign.activeScreenTipId = null
  state.campaign.screenTipQueue = []
  const battle = state.battle
  if (battle) {
    battle.activeTipId = null
    battle.tipQueue = []
  }
}

/** Enable or disable discovery tips (optionally resetting `seenTips` when re-enabling). */
export function setDiscoveryTipsEnabled(
  state: GameState,
  enabled: boolean,
  resetSeen = false
): void {
  state.campaign.tipsDisabled = !enabled
  if (resetSeen) {
    state.campaign.seenTips = []
    state.campaign.activeScreenTipId = null
    state.campaign.screenTipQueue = []
  }
  if (!enabled) {
    state.campaign.activeScreenTipId = null
    state.campaign.screenTipQueue = []
    if (state.battle) {
      state.battle.activeTipId = null
      state.battle.tipQueue = []
    }
  }
}

/** Re-enable tips and clear all seen tip history so tips can be discovered again. */
export function resetDiscoveryTips(state: GameState): void {
  state.campaign.tipsDisabled = false
  state.campaign.seenTips = []
  state.campaign.activeScreenTipId = null
  state.campaign.screenTipQueue = []
  if (state.battle) {
    state.battle.activeTipId = null
    state.battle.tipQueue = []
  }
}

// ── Cross-screen tip engine (World Map, Camp, Codex) ─────────────────────────

/** Return the currently active discovery tip spec for `screen`, or null if none is active. */
export function getActiveScreenDiscoveryTip(
  campaign: Pick<CampaignState, 'seenTips' | 'tipsDisabled' | 'activeScreenTipId'>,
  screen: DiscoveryTipScreen
): DiscoveryTipSpec | null {
  if (!areDiscoveryTipsEnabled(campaign)) return null
  const activeId = campaign.activeScreenTipId
  if (!activeId) return null
  if (hasSeenDiscoveryTip(campaign, activeId)) return null
  const spec = getDiscoveryTipSpec(activeId)
  if (!spec || spec.screen !== screen) return null
  return spec
}

/**
 * Dismiss the currently active screen tip for `screen`, record it in `campaign.seenTips`,
 * and promote the next unseen queued tip belonging to `screen` (if any).
 */
export function dismissScreenDiscoveryTip(
  campaign: CampaignState,
  screen: DiscoveryTipScreen
): DiscoveryTipId | null {
  ensureScreenTipRuntime(campaign)
  const activeId = campaign.activeScreenTipId
  if (!activeId) return null
  const activeSpec = getDiscoveryTipSpec(activeId)
  if (!activeSpec || activeSpec.screen !== screen) return null

  recordSeenTip(campaign, activeId)
  campaign.activeScreenTipId = null

  if (!areDiscoveryTipsEnabled(campaign)) {
    campaign.screenTipQueue = []
    return activeId
  }

  const queue = campaign.screenTipQueue ?? []
  let promoted: DiscoveryTipId | null = null
  const remaining: DiscoveryTipId[] = []
  for (const id of queue) {
    if (hasSeenDiscoveryTip(campaign, id)) continue
    const spec = getDiscoveryTipSpec(id)
    if (!spec) continue
    if (promoted === null && spec.screen === screen) {
      promoted = id
    } else {
      remaining.push(id)
    }
  }
  campaign.screenTipQueue = remaining
  campaign.activeScreenTipId = promoted
  return activeId
}

function activateScreenDiscoveryTip(
  campaign: CampaignState,
  screen: DiscoveryTipScreen,
  candidates: readonly DiscoveryTipId[]
): DiscoveryTipSpec | null {
  ensureScreenTipRuntime(campaign)

  if (!areDiscoveryTipsEnabled(campaign)) {
    campaign.activeScreenTipId = null
    campaign.screenTipQueue = []
    return null
  }

  // Clear stale/seen active tip
  if (campaign.activeScreenTipId && hasSeenDiscoveryTip(campaign, campaign.activeScreenTipId)) {
    campaign.activeScreenTipId = null
  }

  // If the current active tip already belongs to this screen, keep displaying it
  if (campaign.activeScreenTipId) {
    const existing = getDiscoveryTipSpec(campaign.activeScreenTipId)
    if (existing && existing.screen === screen) {
      return existing
    }
    // Switching screens while an unseen tip from another screen was active: replace cleanly
    // (the other screen's tip stays unseen and will re-trigger when returning there).
    campaign.activeScreenTipId = null
  }

  // Drain any queued unseen tip for this screen first
  const queue = campaign.screenTipQueue ?? []
  for (let i = 0; i < queue.length; i++) {
    const queuedId = queue[i]
    if (hasSeenDiscoveryTip(campaign, queuedId)) continue
    const spec = getDiscoveryTipSpec(queuedId)
    if (spec && spec.screen === screen) {
      queue.splice(i, 1)
      campaign.activeScreenTipId = queuedId
      return spec
    }
  }

  // Otherwise pick the highest-priority unseen candidate for this screen
  for (const id of candidates) {
    if (hasSeenDiscoveryTip(campaign, id)) continue
    const spec = getDiscoveryTipSpec(id)
    if (spec && spec.screen === screen) {
      campaign.activeScreenTipId = id
      return spec
    }
  }

  return null
}

const ARENA_CAMPAIGN_TIP_BY_STAGE_ID: Readonly<Record<string, DiscoveryTipId>> = {
  border_watch: 'arena_border_watch',
  miller_ford: 'arena_miller_ford',
  sunken_bridge: 'arena_sunken_bridge',
  briar_hollow: 'arena_briar_hollow',
  lantern_crypt: 'arena_lantern_crypt',
  whispering_barrow: 'arena_whispering_barrow',
  frostspire_pass: 'arena_frostspire_pass',
  frozen_lake: 'arena_frozen_lake',
  obsidian_gate: 'arena_obsidian_gate',
  eclipse_throne: 'arena_eclipse_throne'
}

/** Return the discovery tip ID bound to a Shard Campaign stage, if any. */
export function getArenaCampaignTipId(stageId: string | null | undefined): DiscoveryTipId | null {
  if (!stageId) return null
  return ARENA_CAMPAIGN_TIP_BY_STAGE_ID[stageId] ?? null
}

/** Evaluate a Shard Campaign battle stage and activate its first-encounter mechanic tip once. */
export function checkDiscoveryTipForArenaCampaign(
  campaign: CampaignState,
  stageId: string | null | undefined
): DiscoveryTipSpec | null {
  const tipId = getArenaCampaignTipId(stageId)
  if (!tipId) return null
  const spec = getDiscoveryTipSpec(tipId)
  if (!spec || spec.screen !== 'battle') return null
  if (
    campaign.activeScreenTipId &&
    campaign.activeScreenTipId !== tipId &&
    campaign.activeScreenTipId.startsWith('arena_')
  ) {
    campaign.activeScreenTipId = null
  }
  return activateScreenDiscoveryTip(campaign, 'battle', [tipId])
}

/** Event-hook alias used when entering a Shard Campaign battle for the first time. */
export function triggerArenaCampaignTip(
  campaign: CampaignState,
  stageId: string | null | undefined
): DiscoveryTipSpec | null {
  return checkDiscoveryTipForArenaCampaign(campaign, stageId)
}

/** Evaluate World Map context and activate at most 1 unseen World Map discovery tip. */
export function checkDiscoveryTipForWorldMap(
  campaign: CampaignState,
  context?: WorldMapDiscoveryTipContext
): DiscoveryTipSpec | null {
  const candidates: DiscoveryTipId[] = ['map_overview']

  if (context?.hasWorldEvent === true || (Array.isArray(campaign.worldEvents) && campaign.worldEvents.length > 0)) {
    candidates.push('map_world_event')
  }
  if (context?.oakhavenUnlocked === true || context?.selectedStageId === 'oakhaven_market') {
    candidates.push('map_oakhaven')
  }
  if (context?.masteryUnlocked === true || context?.selectedCleared === true) {
    candidates.push('map_mastery')
  }
  if (context?.challengeUnlocked === true) {
    candidates.push('map_challenge_tiers')
  }
  if (context?.isBossRematch === true) {
    candidates.push('map_boss_rematch')
  }
  if (context?.crownlessDeepUnlocked === true) {
    candidates.push('map_crownless_deep')
  }
  if (context?.endlessUnlocked === true) {
    candidates.push('map_endless')
  }

  return activateScreenDiscoveryTip(campaign, 'world_map', candidates)
}

/** Evaluate Camp tab & progression context and activate at most 1 unseen Camp discovery tip. */
export function checkDiscoveryTipForCamp(
  campaign: CampaignState,
  context: CampDiscoveryTipContext
): DiscoveryTipSpec | null {
  const candidates: DiscoveryTipId[] = []

  switch (context.activeTab) {
    case 'squad': {
      candidates.push('camp_squad_merge')
      if (context.has3StarHero === true || campaign.heroes.some(h => h.stars >= 3)) {
        candidates.push('camp_subspec')
      }
      if (context.bondsUnlocked === true || Object.keys(campaign.heroBonds ?? {}).length > 0) {
        candidates.push('camp_bonds')
      }
      break
    }
    case 'armory': {
      candidates.push('camp_armory_diff')
      if (context.temperingUnlocked === true || context.hasSetPiece === true) {
        candidates.push('camp_temper_sets')
      }
      break
    }
    case 'forge': {
      candidates.push('camp_forge')
      if (context.temperingUnlocked === true || context.hasSetPiece === true) {
        candidates.push('camp_temper_sets')
      }
      break
    }
    case 'deck': {
      candidates.push('camp_tactic_deck')
      break
    }
    case 'packs': {
      candidates.push('camp_packs_pity')
      break
    }
  }

  // If the currently active Camp tip belongs to a different tab, clear it cleanly so this tab's
  // tutorial can show immediately (the previous tab's tip stays unseen and will re-trigger on return).
  if (
    campaign.activeScreenTipId &&
    getDiscoveryTipSpec(campaign.activeScreenTipId)?.screen === 'camp' &&
    !candidates.includes(campaign.activeScreenTipId)
  ) {
    campaign.activeScreenTipId = null
  }

  return activateScreenDiscoveryTip(campaign, 'camp', candidates)
}

/** Evaluate Codex screen and trigger `'codex_overview'` once per campaign. */
export function checkDiscoveryTipForCodex(campaign: CampaignState): DiscoveryTipSpec | null {
  return activateScreenDiscoveryTip(campaign, 'codex', ['codex_overview'])
}

// ── Battle tip detection helpers ─────────────────────────────────────────────

function isInteractiveHazardTerrain(terrain: TileTerrain | null | undefined): boolean {
  return terrain !== null && terrain !== undefined && HAZARD_TERRAINS.has(terrain)
}

function isDestructibleCoverTerrain(terrain: TileTerrain | null | undefined): boolean {
  return terrain === 'barricade' || terrain === 'cracked_pillar'
}

function unitHasActiveStatus(u: BattleUnit): boolean {
  return (
    u.burnTurns > 0 ||
    u.slowTurns > 0 ||
    u.stunTurns > 0 ||
    u.empowerTurns > 0 ||
    u.tauntTurns > 0 ||
    u.hasteTurns > 0 ||
    u.poisonStacks > 0
  )
}

function battleHasHighGround(battle: BattleState): boolean {
  for (let r = 0; r < battle.rows; r++) {
    const row = battle.cells[r]
    if (!row) continue
    for (let c = 0; c < battle.cols; c++) {
      const cell = row[c]
      if (!cell || !terrainWalkable(cell.terrain)) continue
      if (cell.terrain === 'hill' || cellHeightLevel(cell) >= 1) return true
    }
  }
  return false
}

function battleHasTerrain(battle: BattleState, terrain: TileTerrain): boolean {
  for (let r = 0; r < battle.rows; r++) {
    const row = battle.cells[r]
    if (!row) continue
    for (let c = 0; c < battle.cols; c++) {
      if (row[c]?.terrain === terrain) return true
    }
  }
  return false
}

function battleHasInteractiveHazard(battle: BattleState): boolean {
  for (let r = 0; r < battle.rows; r++) {
    const row = battle.cells[r]
    if (!row) continue
    for (let c = 0; c < battle.cols; c++) {
      if (isInteractiveHazardTerrain(row[c]?.terrain)) return true
    }
  }
  return false
}

function battleHasDestructibleCover(battle: BattleState): boolean {
  return battleHasTerrain(battle, 'barricade') || battleHasTerrain(battle, 'cracked_pillar')
}

function battleHasAllyAdjacentToEnemyZoc(battle: BattleState): boolean {
  for (const u of battle.units) {
    if (!u.alive || u.team !== 'ally') continue
    if (getOpposingZocSentinelsAt(battle, 'ally', u.col, u.row).length > 0) return true
  }
  return false
}

function isCellInEnemyZoc(battle: BattleState, coord: GridCoord | null | undefined): boolean {
  if (!coord) return false
  const tiles = computeZocPerimeterTiles(battle, 'enemy')
  return tiles.some(t => t.col === coord.col && t.row === coord.row)
}

function unitHasUnlockedDisplacementSkill(unit: BattleUnit | undefined): boolean {
  if (!unit || !unit.heroId) return false
  for (let i = 0; i < 3; i++) {
    const skill = getEffectiveHeroSkill(
      unit.heroId,
      i,
      unit.stars >= 3 ? unit.subSpecId : undefined,
      unit.stars >= 4 ? unit.tier4SpecId : undefined
    )
    if (skill && skill.tier <= unit.stars && skill.displacement !== undefined) return true
  }
  return false
}

function battleHasAllyPincerSetup(battle: BattleState): boolean {
  const allies = battle.units.filter(u => u.alive && u.team === 'ally')
  if (allies.length < 2) return false
  const hasAllyAt = (col: number, row: number) => allies.some(a => a.col === col && a.row === row)
  for (const foe of battle.units) {
    if (!foe.alive || foe.team !== 'enemy') continue
    if (
      (hasAllyAt(foe.col - 1, foe.row) && hasAllyAt(foe.col + 1, foe.row)) ||
      (hasAllyAt(foe.col, foe.row - 1) && hasAllyAt(foe.col, foe.row + 1))
    ) {
      return true
    }
  }
  return false
}

function battleHasAdjacentBondPair(battle: BattleState): boolean {
  if (!Array.isArray(battle.bondPairsActive) || battle.bondPairsActive.length === 0) return false
  const aliveAllies = battle.units.filter(u => u.alive && u.team === 'ally' && u.heroId !== undefined)
  if (aliveAllies.length < 2) return false
  for (const pair of battle.bondPairsActive) {
    const a = aliveAllies.find(u => u.heroId === pair.heroA)
    const b = aliveAllies.find(u => u.heroId === pair.heroB)
    if (!a || !b) continue
    const dist = Math.abs(a.col - b.col) + Math.abs(a.row - b.row)
    if (dist <= 2) return true
  }
  return false
}

/**
 * Pure detector returning all eligible discovery tip IDs for the current battle snapshot
 * and optional hover/forecast context, sorted in descending contextual priority.
 * Does not mutate state or consult `seenTips`.
 */
export function detectBattleDiscoveryTips(
  battle: BattleState,
  context?: DiscoveryTipTriggerContext
): DiscoveryTipId[] {
  if (battle.phase === 'victory' || battle.phase === 'defeat') return []

  const candidates: DiscoveryTipId[] = []
  const pushUnique = (id: DiscoveryTipId) => {
    if (!candidates.includes(id)) candidates.push(id)
  }

  if (battle.phase === 'deploy') {
    pushUnique('deploy')
    if (battle.objective.kind !== 'rout') {
      pushUnique('objective_special')
    }
    return candidates
  }

  if (battle.phase !== 'player') {
    return candidates
  }

  const hovered = context?.hoveredCell ?? null
  const hoveredCell =
    hovered && hovered.row >= 0 && hovered.row < battle.rows && hovered.col >= 0 && hovered.col < battle.cols
      ? battle.cells[hovered.row]?.[hovered.col]
      : undefined
  const hoveredTerrain: TileTerrain | null = context?.hoveredTerrain ?? hoveredCell?.terrain ?? null
  const forecast = context?.forecast ?? null
  const pathOa = context?.pathOa ?? null
  const turnPreview = context?.turnPreview ?? null
  const activeUnit = battle.activeUnitUid
    ? battle.units.find(u => u.uid === battle.activeUnitUid && u.alive)
    : undefined
  const activeCell = activeUnit ? battle.cells[activeUnit.row]?.[activeUnit.col] : undefined

  // 1. Urgent combat state: downed ally or active boss telegraph
  if (battle.units.some(u => isUnitDowned(u))) {
    pushUnique('ko_revive')
  }

  if (Array.isArray(battle.bossTelegraphs) && battle.bossTelegraphs.length > 0) {
    pushUnique('boss_telegraph')
  }

  // 2. Direct interactive encounters (hover, forecast, facing picker, armed tactic, adjacent ZoC)
  if (
    battle.facingPicker !== null ||
    (forecast !== null && (forecast.attackArc === 'flank' || forecast.attackArc === 'back'))
  ) {
    pushUnique('facing_backstab')
  }

  if (
    forecast?.pincerAssisterUid !== undefined ||
    (forecast?.pincerDmg !== undefined && forecast.pincerDmg > 0) ||
    battleHasAllyPincerSetup(battle)
  ) {
    pushUnique('pincer')
  }

  if (forecast?.canCounter === true || (forecast?.counterDmg !== undefined && forecast.counterDmg > 0)) {
    pushUnique('counter_attack')
  }

  if (forecast?.displacementPreview !== undefined) {
    pushUnique('forced_movement')
  }

  if (
    isDestructibleCoverTerrain(hoveredTerrain) ||
    (forecast?.coverDamage !== undefined && forecast.coverDamage > 0) ||
    (forecast?.coverHits !== undefined && forecast.coverHits.length > 0) ||
    forecast?.willShatterCover === true
  ) {
    pushUnique('destructible_cover')
  }

  if (forecast?.bondCombo !== undefined) {
    pushUnique('bond_tactic')
  }

  if (forecast?.bondAssistRank !== undefined) {
    pushUnique('bond_assist')
  }

  if (turnPreview !== null) {
    pushUnique('ct_timeline')
  }

  if (
    (pathOa !== null && pathOa.triggers.length > 0) ||
    (forecast?.opportunityAttacks !== undefined && forecast.opportunityAttacks.triggers.length > 0) ||
    battleHasAllyAdjacentToEnemyZoc(battle) ||
    isCellInEnemyZoc(battle, hovered)
  ) {
    pushUnique('zoc')
  }

  if (
    forecast?.elementalCombo !== undefined ||
    forecast?.status !== undefined ||
    forecast?.selfStatus !== undefined ||
    battle.units.some(u => u.alive && unitHasActiveStatus(u))
  ) {
    pushUnique('status_combos')
  }

  if (hoveredTerrain === 'shrine' || activeCell?.terrain === 'shrine') {
    pushUnique('shrine')
  }

  if (isInteractiveHazardTerrain(hoveredTerrain) || isInteractiveHazardTerrain(activeCell?.terrain)) {
    pushUnique('hazards')
  }

  if (
    forecast?.highGround === true ||
    (hoveredCell !== undefined && terrainWalkable(hoveredCell.terrain) && (hoveredCell.terrain === 'hill' || cellHeightLevel(hoveredCell) >= 1)) ||
    (activeCell !== undefined && (activeCell.terrain === 'hill' || cellHeightLevel(activeCell) >= 1))
  ) {
    pushUnique('high_ground')
  }

  if (battle.armedTacticUid !== null) {
    pushUnique('tactic_cards')
  }

  // 3. Baseline phase & map-presence triggers (fires on first player turn / first map containing mechanic)
  pushUnique('move_attack')

  if (battle.objective.kind !== 'rout') {
    pushUnique('objective_special')
  }

  if (battle.stageMechanic !== undefined) {
    pushUnique('stage_mechanic')
  }

  if (battle.weather !== 'clear' || battle.timeOfDay !== 'day' || forecast?.weatherNote !== undefined) {
    pushUnique('weather')
  }

  if (battle.hand.length > 0 && battle.ap > 0) {
    pushUnique('tactic_cards')
  }

  if (battleHasHighGround(battle)) {
    pushUnique('high_ground')
  }

  if (battleHasTerrain(battle, 'shrine')) {
    pushUnique('shrine')
  }

  if (battleHasInteractiveHazard(battle)) {
    pushUnique('hazards')
  }

  if (battleHasDestructibleCover(battle)) {
    pushUnique('destructible_cover')
  }

  if (unitHasUnlockedDisplacementSkill(activeUnit)) {
    pushUnique('forced_movement')
  }

  if (battleHasAdjacentBondPair(battle)) {
    pushUnique('bond_assist')
  }

  if (battle.turn >= 2) {
    pushUnique('ct_timeline')
  }

  return candidates
}

/**
 * Evaluate the current battle state and optional hover/forecast context, activating at most 1
 * unseen discovery tip if none is currently displayed.
 *
 * Also auto-clears the `deploy` tip once the battle transitions out of `'deploy'` phase so
 * stale deployment tips never linger into active combat.
 */
export function checkDiscoveryTipForBattle(
  state: GameState,
  context?: DiscoveryTipTriggerContext
): DiscoveryTipSpec | null {
  const battle = state.battle
  if (!battle) return null
  ensureTipRuntime(battle)

  if (!areDiscoveryTipsEnabled(state.campaign)) {
    battle.activeTipId = null
    battle.tipQueue = []
    return null
  }

  if (battle.phase === 'victory' || battle.phase === 'defeat') {
    battle.activeTipId = null
    battle.tipQueue = []
    return null
  }

  // If the player started the battle without explicitly dismissing the deploy tip, mark it seen cleanly.
  if (battle.activeTipId === 'deploy' && battle.phase !== 'deploy') {
    recordSeenTip(state.campaign, 'deploy')
    battle.activeTipId = null
  }

  // If the currently active tip was somehow already marked seen, clear it.
  if (battle.activeTipId && hasSeenDiscoveryTip(state.campaign, battle.activeTipId)) {
    battle.activeTipId = null
  }

  // Keep displaying the current active tip (at most 1 at a time).
  if (battle.activeTipId !== null) {
    return getDiscoveryTipSpec(battle.activeTipId)
  }

  // First drain any explicitly queued unseen tip.
  while (battle.tipQueue.length > 0) {
    const queued = battle.tipQueue.shift()
    if (queued && !hasSeenDiscoveryTip(state.campaign, queued)) {
      battle.activeTipId = queued
      return getDiscoveryTipSpec(queued)
    }
  }

  // Otherwise pick the single highest-priority unseen candidate from the current battle context.
  const candidates = detectBattleDiscoveryTips(battle, context)
  for (const id of candidates) {
    if (!hasSeenDiscoveryTip(state.campaign, id)) {
      battle.activeTipId = id
      return getDiscoveryTipSpec(id)
    }
  }

  return null
}
