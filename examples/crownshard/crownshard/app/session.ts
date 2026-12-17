import { createSpring } from 'ridgetop'
import type { HudPainter } from 'ridgetop'
import { isTestingActive } from 'ridgetop/testing'
import { CHAPTERS, CHAPTER_BY_ID, EQUIPMENT_BY_ID, HERO_SPECS, RARITY_ORDER } from '../data.ts'
import { CROWNLESS_DEEP_MAX_FLOOR, abandonBattle, areDiscoveryTipsEnabled, autoEquipBestFit, cancelAutoBattle, checkDiscoveryTipForBattle, clearSave, createInitialState, dismissDiscoveryTip, draftEndlessBlessing, formatEndlessBiomeLabel, getActiveDiscoveryTip, getHeroByUid, getNextRecommendedStage, getSelectedCrownlessDeepFloor, getStageMasteryRecord, getTutorialSteps, getWorldMapEventById, getWorldMapStageVisibility, isCrownlessDeepStage, isEndlessUnlocked, isStageUnlocked, resetDiscoveryTips, restoreBattleState, selectEndlessWaveStage, setActionCameraEnabled, setDiscoveryTipsEnabled, setSelectedCrownlessDeepFloor, skipAllDiscoveryTips, startChapterBattle, startEndlessRun, startWorldEventBattle, syncTurnBoundaryTracker, isActionCameraEnabled } from '../simulation.ts'
import type { CodexTab, DiscoveryTipSpec } from '../simulation.ts'
import { dismissScreenDiscoveryTip, getActiveScreenDiscoveryTip, hasSeenDiscoveryTip, triggerArenaCampaignTip } from '../discovery-tips.ts'
import type { DiscoveryTipScreen } from '../discovery-tips.ts'
import type { BattleSaveSnapshot, EndlessBlessingId, OwnedEquipCard } from '../types.ts'
import { getUnlockedCampTabs, isCampTabUnlocked, shouldLaunchDirectlyIntoBattle1 } from '../progression-unlocks.ts'
import { applyOtaStatus, reopenOtaBanner } from '../ota-ui.ts'
import { resetCombatLogUi, syncBattleGridCursor } from './battle-controller.ts'
import { startEquipFanfare } from './ceremonies.ts'
import { defaultWorldMapZoom, resetWorldMapOverview, focusWorldMapOn, getSelectedStage, getStageChallenge } from './world-map-controller.ts'
import { toCampTabId, fromCampTabId, saveNow, showToast, clearArmoryHover, clearBattleHoverFeedback, getViewportProfile } from './session-state.ts'
import type { Screen, CampTab, CrownshardSession } from './session-state.ts'
import { createArenaControllerState, createArenaControllerStateFromArena, getArenaHighlightedTiles, resetArenaControllerState, resetArenaControllerStateFromArena, resolveArenaHoverPreview } from './arena-controller.ts'
import type { ArenaBattleSource, ArenaControllerHost } from './arena-controller.ts'
import { ARENA_CAMPAIGN_STAGES, ARENA_CAMPAIGN_STAGE_BY_ID, createArenaStateForCampaignStage, getNextArenaCampaignStage, isArenaCampaignStageUnlocked } from '../arena-campaign.ts'
import { focusDioramaOnStage } from '../world-map-3d.ts'
import { applyArenaLoadout, createInitialArenaProgress } from '../arena-perks.ts'
import { loadArenaProgress, saveArenaProgress } from '../arena-progress-store.ts'
import { computeArenaMapBoardBand, createArenaCampaignControllerState, recordBattleResult } from './arena-campaign-controller.ts'
import type { ArenaCampaignControllerState, ArenaCampaignHost } from './arena-campaign-controller.ts'
import { createArenaState } from '../arena-sim.ts'
import type { ArenaState } from '../arena-sim.ts'

export { refreshBattleDiscoveryTips } from './battle-controller.ts'
export { PACK_SPIN_DURATION, PACK_FLIP_DURATION, PACK_FLIP_STAGGER, ARMORY_FILTERS, FORGE_CATEGORIES, TERRAIN_LABEL, BIOME_NAME, SPEAKER_PORTRAIT, ACT_ID_ALIASES, TITLE_HINTS, TITLE_HINTS_TOUCH, toCampTabId, fromCampTabId, wrapAngleDelta, isEditableEventTarget, heroCardPortrait, battleUnitPortrait, getViewportProfile, saveNow, showToast, clearArmoryHover, clearBattleHoverFeedback, getTestingBarTopRightClearance } from './session-state.ts'
export type { Screen, CampTab, WorldInspectorTab, ArmoryFilter, ForgeCategory, PackAnimState, SceneTransitionState, BoardDrag, PinchState, CrownshardSession } from './session-state.ts'

export type SceneTransitionKind = 'none' | 'wipe' | 'dissolve'

export type WebLaunchRoute = 'title' | 'shard_battle' | 'shard_map'

/**
 * Pure default entry decision for the web build when no explicit campaign/arena URL override is present.
 * Always lands on the polished Title Screen so the player sees the diorama, framing, and entry CTA
 * rather than being dropped cold into combat.
 */
export interface WebLaunchInput {
  readonly hasShardProgress: boolean
  /** Legacy classic-save flag is accepted for compatibility but intentionally ignored. */
  readonly hasClassicSave?: boolean
  /** Legacy override flag is accepted for compatibility but intentionally ignored. */
  readonly forceClassic?: boolean
  /** Legacy capability flag is accepted for compatibility but intentionally ignored on web. */
  readonly arenaSupported?: boolean
}

export function decideWebLaunch(_input: WebLaunchInput): WebLaunchRoute {
  return 'title'
}

  export function triggerOtaRestart(s: CrownshardSession) {
    if (s.otaState.applying || !s.page.platform.ota.available) return
    saveNow(s)
    s.otaState = { ...s.otaState, applying: true }
    s.uiDirty = true
    void s.page.platform.ota.applyUpdate({ reload: true }).then(applied => {
      if (!applied) {
        s.otaState = { ...s.otaState, applying: false }
        s.uiDirty = true
        void s.page.platform.ota.getStatus().then(status => {
          s.otaState = applyOtaStatus(s.otaState, status)
          s.uiDirty = true
        }).catch(() => {})
      }
    }).catch(() => {
      s.otaState = { ...s.otaState, applying: false }
      s.uiDirty = true
      void s.page.platform.ota.getStatus().then(status => {
        s.otaState = applyOtaStatus(s.otaState, status)
        s.uiDirty = true
      }).catch(() => {})
    })
  }

  export function onPressDevVersionPill(s: CrownshardSession) {
    if (s.otaState.pending) {
      s.otaState = reopenOtaBanner(s.otaState)
      s.uiDirty = true
      return
    }
    if (!s.page.platform.ota.available || s.otaState.checking) return
    s.otaState = { ...s.otaState, checking: true }
    s.uiDirty = true
    void s.page.platform.ota.checkForUpdate()
      .then(() => s.page.platform.ota.getStatus())
      .then(status => {
        s.otaState = applyOtaStatus(s.otaState, status)
        s.uiDirty = true
      })
      .catch(() => {
        s.otaState = { ...s.otaState, checking: false }
        s.uiDirty = true
      })
  }

  export function formatResumableBattleLabel(s: CrownshardSession, snap: BattleSaveSnapshot, compact = false): string {
    const ch = CHAPTER_BY_ID[snap.stageId] ?? CHAPTERS[snap.chapterIndex] ?? CHAPTERS[0]
    const stageLabel = snap.activeWorldEventTitle
      ? snap.activeWorldEventTitle
      : snap.endlessWave > 0
        ? `Endless W${snap.endlessWave} · ${formatEndlessBiomeLabel(snap.biome)}`
        : snap.abyssFloor
          ? `${ch.title} F${snap.abyssFloor}/${CROWNLESS_DEEP_MAX_FLOOR}`
          : snap.gauntletMaxRounds
            ? `${ch.title} R${snap.gauntletRound ?? 1}/${snap.gauntletMaxRounds}`
            : ch.title
    return compact
      ? `Resume (T${snap.turn}) · ${stageLabel}`
      : `Resume Battle — ${stageLabel} (Turn ${snap.turn})`
  }

  export function resumeSavedBattle(s: CrownshardSession): boolean {
    if (!s.resumableBattle) return false
    s.audio.unlock()
    primeTransitionSnapshot(s, 'battle')
    const ok = restoreBattleState(s.state, s.resumableBattle)
    if (!ok || !s.state.battle) {
      s.resumableBattle = null
      syncTurnBoundaryTracker(s.turnSaveTracker, null)
      saveNow(s)
      s.uiDirty = true
      return false
    }
    s.pendingChapter = s.state.battle.chapterIndex
    s.pendingEndless = s.state.battle.endlessWave
    s.pendingWorldEventId = s.state.battle.activeWorldEventId ?? null
    s.lastBattlePhase = s.state.battle.phase
    s.lastActiveUid = s.state.battle.activeUnitUid
    s.lastBattleTurn = s.state.battle.turn
    resetCombatLogUi(s)
    syncTurnBoundaryTracker(s.turnSaveTracker, s.state.battle)
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setDangerZoneVisible(s.dangerZoneOn)
    s.scene.setInspectedEnemyUid(null)
    s.gridCursor.col = -1
    s.gridCursor.row = -1
    syncBattleGridCursor(s, true)
    setScreen(s, 'battle')
    s.renderer.canvas.focus()
    return true
  }

  export function discardResumableBattle(s: CrownshardSession, toastMsg?: string) {
    abandonBattle(s.state)
    s.resumableBattle = null
    s.lastBattlePhase = null
    s.lastActiveUid = null
    s.lastBattleTurn = 0
    syncTurnBoundaryTracker(s.turnSaveTracker, null)
    saveNow(s)
    if (toastMsg) showToast(s, toastMsg)
    s.uiDirty = true
    s.hudRev++
  }

  export function retreatFromBattle(s: CrownshardSession) {
    discardResumableBattle(s)
    openCamp(s, 'squad')
  }

  export function runBestFit(s: CrownshardSession, heroUid: string): number {
    const hero = getHeroByUid(s.state.campaign, heroUid)
    if (!hero) return 0
    const heroName = HERO_SPECS[hero.heroId].name
    const equipped = autoEquipBestFit(s.state, heroUid)
    if (equipped.length > 0) {
      saveNow(s)
      const names = equipped.map(it => EQUIPMENT_BY_ID[it.equipId]?.name ?? it.equipId).join(', ')
      showToast(s, `Best Fit equipped ${names} on ${heroName}.`)
      const targetHero = getHeroByUid(s.state.campaign, heroUid)
      if (targetHero) {
        const lastSpec = EQUIPMENT_BY_ID[equipped[equipped.length - 1].equipId]
        s.scene.triggerCampEquipFlourish(targetHero.uid, lastSpec?.slot, lastSpec?.accentHex)
        let bestRare: OwnedEquipCard | null = null
        let bestRank = -1
        for (const it of equipped) {
          const sp = EQUIPMENT_BY_ID[it.equipId]
          if (!sp || (sp.rarity !== 'epic' && sp.rarity !== 'legendary')) continue
          const rank = RARITY_ORDER.indexOf(sp.rarity)
          if (rank > bestRank) { bestRank = rank; bestRare = it }
        }
        if (bestRare) startEquipFanfare(s, targetHero, bestRare.equipId)
      }
    } else {
      showToast(s, `${heroName} is already wearing the best unequipped gear.`)
    }
    return equipped.length
  }

  export function setCampTab(s: CrownshardSession, next: CampTab) {
    if (s.campTab !== next) {
      s.tutorialTipId = null
      s.tutorialStepIndex = 0
      s.tutorialLayoutRetryKey = ''
    }
    s.campTab = next
    clearArmoryHover(s, true)
    if (s.screen === 'camp') {
      s.scene.setCampFraming(next === 'armory' ? 'armory' : 'camp')
    }
  }

  export function prefersReducedMotion(_s: CrownshardSession): boolean {
    try {
      return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    } catch {
      return false
    }
  }

  export function classifyScreenTransition(s: CrownshardSession, from: Screen, to: Screen): SceneTransitionKind {
    if (from === to) return 'none'
    // Live overlays over the current 3D scene rely on their own spring UI enter/exit
    if (from === 'battle' && (to === 'paused' || to === 'victory' || to === 'defeat')) return 'none'
    if (from === 'paused' && to === 'battle') return 'none'
    if ((from === 'camp' || from === 'world') && to === 'codex') return 'none'
    if (from === 'codex' && (to === 'camp' || to === 'world')) return 'none'
    if (from === 'camp' && to === 'story') return 'none'
    if (from === 'story' && to === 'camp') return 'none'
    // Smooth 3D diorama cross-dissolve between World Map and Camp / Story
    if ((from === 'world' && (to === 'camp' || to === 'story')) || ((from === 'camp' || from === 'story') && to === 'world')) {
      return 'dissolve'
    }
    // Heavy 3D scene swaps (entering/leaving battle or title) use tactical gold-edged banner wipe
    return 'wipe'
  }

  export function ensureArenaCampaign(s: CrownshardSession): ArenaCampaignControllerState {
    if (!s.arenaCampaign) {
      s.arenaCampaign = createArenaCampaignControllerState(loadArenaProgress(s.page.storage))
    }
    return s.arenaCampaign
  }

  export function createArenaCampaignHost(s: CrownshardSession): ArenaCampaignHost {
    return {
      buildBattleState: (stageId: string): ArenaState | null => {
        const ctrl = ensureArenaCampaign(s)
        return applyArenaLoadout(createArenaStateForCampaignStage(stageId), ctrl.progress, stageId)
      },
      onChanged: () => {
        const ctrl = s.arenaCampaign
        if (ctrl) saveArenaProgress(s.page.storage, ctrl.progress)
        s.uiDirty = true
        s.hudRev++
      },
      onEnterBattle: (state: ArenaState) => {
        openArenaBattleState(s, state)
      },
      onExitToTitle: () => {
        backFromArenaMap(s)
      },
      onOpenCamp: () => openArenaCamp(s),
      onOpenMap: () => {
        backFromArenaCamp(s)
      },
      onEnterSandbox: (presetIndex) => openArena(s, presetIndex),
      onStageSelected: (stageId) => {
        const ch = CHAPTER_BY_ID[stageId]
        if (ch) focusDioramaOnStage(s.worldMap3DCam, ch.mapX, ch.mapY)
      },
      onMapModeChanged: (mode) => {
        if (mode === 'campaign' && s.arenaCampaign) {
          const ch = CHAPTER_BY_ID[s.arenaCampaign.selectedStageId]
          if (ch) focusDioramaOnStage(s.worldMap3DCam, ch.mapX, ch.mapY)
        }
      },
      onSound: (kind) => {
        if (kind === 'tap') s.state.sounds.push({ kind: 'card', pitch: 1.1 })
        else if (kind === 'buy') s.state.sounds.push({ kind: 'pack', rarity: 'rare' })
        else if (kind === 'equip') s.state.sounds.push({ kind: 'equip' })
        else if (kind === 'error') s.state.sounds.push({ kind: 'ko', pitch: 0.88 })
      },
      onEquipFlourish: (heroKey, accentHex) => {
        const classId = heroKey === 'aldric' ? 'knight' : heroKey === 'vesper' ? 'mage' : 'archer'
        const hero = s.state.campaign.heroes.find((entry) => entry.heroId === classId)
        s.scene.triggerCampEquipFlourish(hero?.uid ?? heroKey, undefined, accentHex)
      }
    }
  }

  export function createArenaHost(s: CrownshardSession): ArenaControllerHost {
    return {
      get isTouchPrimary() {
        return getViewportProfile(
          s,
          Math.max(1, s.uiCanvas.clientWidth),
          Math.max(1, s.uiCanvas.clientHeight)
        ).isTouchPrimary
      },
      onChanged() {
        s.uiDirty = true
        s.hudRev++
      },
      onExitToTitle() {
        s.audio.unlock()
        if (s.screen === 'arena' && s.arenaCtrl?.source === 'blueprint') {
          if (typeof window !== 'undefined' && window.location) {
            window.location.href = '/level-editor.html'
            return
          }
        }
        if (s.screen === 'arena' && s.arenaCtrl?.arena.stageId) {
          openArenaCampaignMap(s)
          return
        }
        setScreen(s, 'title')
      },
      onBattleEnd(arena) {
        if (!arena.stageId || !ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId]) return null
        const ctrl = ensureArenaCampaign(s)
        return recordBattleResult(ctrl, arena.stageId, arena.phase === 'victory', createArenaCampaignHost(s))
      },
      onCampaignContinue() {
        openArenaCampaignMap(s)
      },
      onCampaignReplay() {
        const stageId = s.arenaCtrl?.arena.stageId
        if (stageId) openArenaCampaignStage(s, stageId)
      },
      onCampaignNext(stageId) {
        openArenaCampaignStage(s, stageId)
      },
      onCampaignCamp() {
        openArenaCamp(s)
      },
      onCampaignMap() {
        openArenaCampaignMap(s)
      },
      getCampaignProgress() {
        return s.arenaCampaign
          ? { clearedStageIds: s.arenaCampaign.progress.clearedStageIds, gold: s.arenaCampaign.progress.gold }
          : null
      },
      onSoundEvent(event) {
        s.state.sounds.push(event)
      },
      onVisualEvents(events) {
        if (s.arenaCtrl) {
          s.scene.triggerArenaEvents?.(s.arenaCtrl.arena, events)
        }
      },
      onSound(kind) {
        if (kind === 'tap') s.state.sounds.push({ kind: 'card', pitch: 1.1 })
        else if (kind === 'move') s.state.sounds.push({ kind: 'step', pitch: 1.0 })
        else if (kind === 'hit') s.state.sounds.push({ kind: 'hit', pitch: 1.08 })
        else if (kind === 'shard') s.state.sounds.push({ kind: 'magic', pitch: 1.24 })
        else if (kind === 'victory') s.state.sounds.push({ kind: 'victory' })
        else if (kind === 'defeat') s.state.sounds.push({ kind: 'defeat' })
      }
    }
  }

  export function openArena(s: CrownshardSession, presetIndex = 0, instant = false) {
    s.audio.unlock()
    if (!s.arenaCtrl) {
      s.arenaCtrl = createArenaControllerState(presetIndex, 'preset')
    } else {
      resetArenaControllerState(s.arenaCtrl, presetIndex, 'preset')
    }
    s.arenaTutorialChoiceOpen = false
    if (s.state.campaign.activeScreenTipId?.startsWith('arena_')) {
      s.state.campaign.activeScreenTipId = null
    }
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setHoveredCell(null)
    s.gridCursor.active = false
    if (instant) {
      commitScreen(s, 'arena')
    } else {
      setScreen(s, 'arena')
    }
    s.renderer.canvas.focus()
  }

  export function openArenaBattleState(
    s: CrownshardSession,
    arena: ArenaState,
    instant = false,
    source?: ArenaBattleSource
  ) {
    s.audio.unlock()
    const resolvedSource: ArenaBattleSource = source
      ?? (arena.stageId && ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId] ? 'campaign' : 'blueprint')
    if (!s.arenaCtrl) {
      s.arenaCtrl = createArenaControllerStateFromArena(arena, resolvedSource)
    } else {
      resetArenaControllerStateFromArena(s.arenaCtrl, arena, resolvedSource)
    }
    s.arenaTutorialChoiceOpen = false
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    s.tutorialLayoutRetryKey = ''
    if (s.state.campaign.activeScreenTipId?.startsWith('arena_')) {
      s.state.campaign.activeScreenTipId = null
    }
    if (resolvedSource === 'campaign' && arena.stageId && areDiscoveryTipsEnabled(s.state.campaign)) {
      if (arena.stageId === 'border_watch' && !hasSeenDiscoveryTip(s.state.campaign, 'arena_border_watch')) {
        s.arenaTutorialChoiceOpen = true
      } else {
        triggerArenaCampaignTip(s.state.campaign, arena.stageId)
      }
    }
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setHoveredCell(null)
    s.gridCursor.active = false
    if (instant) {
      commitScreen(s, 'arena')
    } else {
      setScreen(s, 'arena')
    }
    s.renderer.canvas.focus()
  }

  export function openArenaCampaignMap(s: CrownshardSession, instant = false) {
    s.audio.unlock()
    const ctrl = ensureArenaCampaign(s)
    ctrl.mechanicTipOpen = false
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setHoveredCell(null)
    const targetZoom = defaultWorldMapZoom(s)
    const selectedChapter = CHAPTER_BY_ID[ctrl.selectedStageId]
    resetWorldMapOverview(s, true)
    if (targetZoom > 1.05 && selectedChapter) {
      focusDioramaOnStage(s.worldMap3DCam, selectedChapter.mapX, selectedChapter.mapY, targetZoom, true)
    } else {
      // Frame the 10 Shard Campaign stages across Solis Vale -> Eclipse Throne cleanly
      focusDioramaOnStage(s.worldMap3DCam, 0.40, 0.44, 1.08, true)
    }
    if (instant) {
      commitScreen(s, 'arena_map')
    } else {
      setScreen(s, 'arena_map')
    }
  }

  export function openArenaCamp(s: CrownshardSession) {
    s.audio.unlock()
    const ctrl = ensureArenaCampaign(s)
    ctrl.toastText = ''
    ctrl.toastTimer = 0
    setScreen(s, 'arena_camp')
  }

  export function backFromArenaCamp(s: CrownshardSession) {
    s.audio.unlock()
    openArenaCampaignMap(s)
  }

  export function backFromArenaMap(s: CrownshardSession) {
    s.audio.unlock()
    // The title now leads with the Shard campaign, so it is always a valid place to go back to.
    // A Back button that stays on its own screen would be a dead control.
    setScreen(s, 'title')
  }

  export function openArenaCampaignStage(s: CrownshardSession, stageId: string, instant = false) {
    const ctrl = ensureArenaCampaign(s)
    if (!ARENA_CAMPAIGN_STAGE_BY_ID[stageId]) return
    ctrl.selectedStageId = stageId
    const arena = applyArenaLoadout(createArenaStateForCampaignStage(stageId), ctrl.progress, stageId)
    openArenaBattleState(s, arena, instant, 'campaign')
  }

  export function startNewArenaCampaign(s: CrownshardSession, instant = false) {
    s.audio.unlock()
    const fresh = createInitialArenaProgress()
    s.arenaCampaign = createArenaCampaignControllerState(fresh)
    saveArenaProgress(s.page.storage, fresh)
    if (areDiscoveryTipsEnabled(s.state.campaign) && Array.isArray(s.state.campaign.seenTips)) {
      s.state.campaign.seenTips = s.state.campaign.seenTips.filter(id => !id.startsWith('arena_'))
      saveNow(s)
    }
    s.uiDirty = true
    s.hudRev++
    openArenaCampaignStage(s, 'border_watch', instant)
  }

  export function renderCurrentStage(s: CrownshardSession, w: number, h: number, renderDt: number) {
    if (s.screen === 'arena_map' && s.arenaCampaign) {
      const mapCtrl = s.arenaCampaign
      if (mapCtrl.mapMode === 'campaign') {
        const clearedIds = new Set(mapCtrl.progress.clearedStageIds)
        const unlockedIds = new Set(
          ARENA_CAMPAIGN_STAGES
            .filter((stage) => isArenaCampaignStageUnlocked(mapCtrl.progress.clearedStageIds, stage.stageId))
            .map((stage) => stage.stageId)
        )
        const visibleStageIds = new Set(ARENA_CAMPAIGN_STAGES.map((stage) => stage.stageId))
        const nextRecommended = getNextArenaCampaignStage(mapCtrl.progress.clearedStageIds)
        return s.scene.renderWorldMap3D(s.state, s.worldMap3DCam, {
          dt: renderDt,
          width: w,
          height: h,
          time: s.worldMapTime,
          selectedStageId: mapCtrl.selectedStageId,
          recommendedStageId: nextRecommended.stageId,
          clearedIds,
          unlockedIds,
          visibleStageIds,
          mastered3StarIds: clearedIds,
          selectedEventId: null,
          events: []
        })
      }
      const previewArena = createArenaState(mapCtrl.selectedPresetIndex)
      const vp = getViewportProfile(s, w, h)
      return s.scene.renderArena(previewArena, renderDt, w, h, {
        hoveredCell: null,
        selectedHeroId: previewArena.selectedHeroId,
        moveTiles: [],
        targetTiles: [],
        preview: null,
        pendingDirOrigin: null,
        framingRect: computeArenaMapBoardBand(vp, w, h)
      })
    }
    if (s.screen === 'arena' && s.arenaCtrl) {
      const ctrl = s.arenaCtrl
      const highlights = getArenaHighlightedTiles(ctrl)
      const preview = resolveArenaHoverPreview(ctrl)
      const pendingDirOrigin =
        ctrl.armed.kind === 'card' && (ctrl.armed.cardId === 'gale_shift' || ctrl.armed.cardId === 'aftershock')
          ? (ctrl.armed.shiftTarget ?? null)
          : null
      const gridCursorMode: 'attack' | 'normal' =
        ctrl.armed.kind === 'skill' || ctrl.armed.kind === 'card'
          ? 'attack'
          : 'normal'
      const arenaGridCursor =
        s.gridCursor.active && !ctrl.enemyPlayback && s.gridCursor.col >= 0 && s.gridCursor.row >= 0
          ? { col: s.gridCursor.col, row: s.gridCursor.row, active: true, mode: gridCursorMode }
          : null
      return s.scene.renderArena(ctrl.arena, renderDt, w, h, {
        hoveredCell: ctrl.enemyPlayback ? null : ctrl.hoveredCell,
        selectedHeroId: ctrl.enemyPlayback ? null : ctrl.selectedHeroId,
        moveTiles: ctrl.enemyPlayback ? [] : highlights.moveTiles,
        targetTiles: ctrl.enemyPlayback ? [] : highlights.targetTiles,
        preview: ctrl.enemyPlayback ? null : preview,
        pendingDirOrigin: ctrl.enemyPlayback ? null : pendingDirOrigin,
        enemyPlayback: ctrl.enemyPlayback,
        gridCursor: arenaGridCursor
      })
    }
    if (s.screen === 'world' && !s.state.battle) {
      const clearedIds = new Set(s.state.campaign.clearedStageIds)
      const unlockedIds = new Set(CHAPTERS.filter(ch => isStageUnlocked(s.state.campaign, ch)).map(ch => ch.id))
      const visibleStageIds = new Set(
        CHAPTERS.filter(ch => getWorldMapStageVisibility(s.state.campaign, ch) !== 'hidden').map(ch => ch.id)
      )
      const mastered3StarIds = new Set<string>()
      for (const id of s.state.campaign.clearedStageIds) {
        const rec = getStageMasteryRecord(s.state.campaign, id)
        if (rec && rec.stars >= 3) mastered3StarIds.add(id)
      }
      return s.scene.renderWorldMap3D(s.state, s.worldMap3DCam, {
        dt: renderDt,
        width: w,
        height: h,
        time: s.worldMapTime,
        selectedStageId: s.worldMapInspectorOpen ? s.state.campaign.selectedStageId : '',
        recommendedStageId: getNextRecommendedStage(s.state.campaign).id,
        clearedIds,
        unlockedIds,
        visibleStageIds,
        mastered3StarIds,
        selectedEventId: s.selectedWorldEventId,
        events: s.state.campaign.worldEvents
      })
    }
    return s.scene.render(s.state, renderDt, w, h)
  }

  export function captureStageSnapshot(s: CrownshardSession): HTMLCanvasElement | null {
    const src = s.renderer.canvas
    if (!src || src.width <= 0 || src.height <= 0) return null
    try {
      // WebGL 2 (preserveDrawingBuffer: false) and WebGPU clear the backbuffer after presentation,
      // so re-render the current 3D frame synchronously right before drawImage when capturing outside rAF.
      if (s.renderer.name !== 'Canvas 2D') {
        renderCurrentStage(s, Math.max(1, src.clientWidth), Math.max(1, src.clientHeight), 0)
      }
      if (!s.snapshotCanvas) s.snapshotCanvas = document.createElement('canvas')
      const maxDim = 960
      const scale = Math.min(1, maxDim / Math.max(src.width, src.height))
      s.snapshotCanvas.width = Math.max(1, Math.round(src.width * scale))
      s.snapshotCanvas.height = Math.max(1, Math.round(src.height * scale))
      const sctx = s.snapshotCanvas.getContext('2d')
      if (!sctx) return null
      sctx.clearRect(0, 0, s.snapshotCanvas.width, s.snapshotCanvas.height)
      sctx.drawImage(src, 0, 0, s.snapshotCanvas.width, s.snapshotCanvas.height)
      return s.snapshotCanvas
    } catch {
      return null
    }
  }

  export function primeTransitionSnapshot(s: CrownshardSession, next: Screen) {
    if (isTestingActive() || prefersReducedMotion(s)) {
      s.primedTransitionSnapshot = null
      return
    }
    if (classifyScreenTransition(s, s.screen, next) === 'none') {
      s.primedTransitionSnapshot = null
      return
    }
    s.primedTransitionSnapshot = captureStageSnapshot(s)
  }

  export function stepSceneTransition(s: CrownshardSession, dt: number) {
    if (!s.sceneTransition) {
      s.ui.setOverlay(null, 'none')
      return
    }
    const tr = s.sceneTransition
    tr.spring.step(dt)
    if (tr.kind === 'wipe') {
      if (tr.phase === 'cover' && (tr.spring.settled || tr.spring.value >= 0.965)) {
        const next = tr.pendingScreen
        tr.pendingScreen = null
        tr.snapshot = null
        if (next) {
          s.ui.clearTransitions()
          commitScreen(s, next)
        }
        tr.phase = 'reveal'
        tr.spring.snap(1)
        tr.spring.setTarget(0)
      } else if (tr.phase === 'reveal' && (tr.spring.settled || tr.spring.value <= 0.01)) {
        s.sceneTransition = null
        s.ui.setOverlay(null, 'none')
        return
      }
    } else if (tr.kind === 'dissolve') {
      if (tr.spring.settled || tr.spring.value <= 0.01) {
        s.sceneTransition = null
        s.ui.setOverlay(null, 'none')
        return
      }
    }
    s.ui.setOverlay((g, ctx) => paintSceneTransition(s, g, ctx), `tr:${tr.kind}:${tr.phase}:${Math.round(tr.spring.value * 1000)}`)
  }

  export function paintSceneTransition(s: CrownshardSession, _painter: HudPainter, ctx: CanvasRenderingContext2D) {
    const tr = s.sceneTransition
    if (!tr) return
    const w = Math.max(1, s.renderer.canvas.clientWidth)
    const h = Math.max(1, s.renderer.canvas.clientHeight)
    const v = Math.max(0, Math.min(1, tr.spring.value))
    if (tr.kind === 'dissolve') {
      if (tr.snapshot && v > 0.005) {
        ctx.save()
        ctx.globalAlpha = v
        ctx.drawImage(tr.snapshot, 0, 0, w, h)
        ctx.restore()
      }
      return
    }
    // Freeze the outgoing 3D frame behind the advancing banner wipe so pre-transition state mutations never flash
    if (tr.phase === 'cover' && tr.snapshot) {
      ctx.drawImage(tr.snapshot, 0, 0, w, h)
    }
    // Tactical gold-edged angled banner wipe
    const slant = Math.min(120, w * 0.14)
    const span = w + slant * 2
    ctx.save()
    ctx.beginPath()
    if (tr.phase === 'cover') {
      const leadX = -slant + span * v
      ctx.moveTo(-slant, 0)
      ctx.lineTo(leadX + slant, 0)
      ctx.lineTo(leadX, h)
      ctx.lineTo(-slant, h)
    } else {
      const trailX = -slant + span * (1 - v)
      ctx.moveTo(trailX + slant, 0)
      ctx.lineTo(w + slant, 0)
      ctx.lineTo(w + slant, h)
      ctx.lineTo(trailX, h)
    }
    ctx.closePath()
    const grad = ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, '#0a1020')
    grad.addColorStop(0.55, '#111a33')
    grad.addColorStop(1, '#090e1b')
    ctx.fillStyle = grad
    ctx.fill()

    // Crisp gold leading/trailing edge accent
    const edgeX = tr.phase === 'cover' ? (-slant + span * v) : (-slant + span * (1 - v))
    ctx.beginPath()
    ctx.moveTo(edgeX + slant, 0)
    ctx.lineTo(edgeX, h)
    ctx.strokeStyle = 'rgba(240, 192, 96, 0.88)'
    ctx.lineWidth = 3
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(edgeX + slant + (tr.phase === 'cover' ? -7 : 7), 0)
    ctx.lineTo(edgeX + (tr.phase === 'cover' ? -7 : 7), h)
    ctx.strokeStyle = 'rgba(240, 192, 96, 0.28)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.restore()
  }

  export function commitScreen(s: CrownshardSession, next: Screen) {
    s.screen = next
    s.focusMode = false
    s.turnTimelineExpanded = false
    s.pendingOaMoveCell = null
    s.inspectedTileCell = null
    s.battleTouchInfoText = ''
    s.battleTouchInfoTimer = 0
    if (next === 'paused' || next === 'victory' || next === 'defeat') {
      cancelAutoBattle(s.state)
    }
    s.gamepadScreenGuardFrames = 2
    s.lockedForecastCell = null
    s.mobileHandOpen = false
    if (next !== 'battle') {
      s.combatLogOpen = false
      s.weatherInspectorOpen = false
      s.battleToolsOpen = false
      s.combatLogScroll = 0
      s.scene.setGridCursor(null)
    } else if (s.state.battle) {
      syncBattleGridCursor(s, false)
    }
    clearBattleHoverFeedback(s)
    clearArmoryHover(s, true)
    if (next !== 'camp') { s.packAnim = null; s.fanfare = null }
    if (next !== 'world') {
      s.pendingWorldFlyIn = null
      s.worldMap3DCam.flyIn = null
      s.worldMapDrag = null
      s.worldMapTouches.clear()
      s.worldMapPinch = null
    }
    if (next === 'victory' || next === 'defeat') s.resultAnimTime = 0
    if (next === 'arena_camp') {
      s.scene.setCampFraming('camp')
      s.scene.setForecast(null)
    } else if (next === 'title' || next === 'camp' || next === 'codex' || next === 'story' || next === 'world') {
      s.scene.setCampFraming(next === 'camp' && s.campTab === 'armory' ? 'armory' : next === 'codex' ? 'camp' : next)
      s.scene.setForecast(null)
    }
    if (next === 'world') s.audio.setMusicMode('world')
    else if (next === 'arena' && s.arenaCtrl) s.audio.setMusicMode('battle', s.arenaCtrl.arena.biome)
    else if (next === 'battle' && s.state.battle) s.audio.setMusicMode('battle', s.state.battle.biome)
    else if (next === 'camp' || next === 'title' || next === 'story' || next === 'arena_map' || next === 'arena_camp') s.audio.setMusicMode('camp')
    s.uiDirty = true
    s.hudRev++
  }

  export function setScreen(s: CrownshardSession, next: Screen) {
    const preCaptured = s.primedTransitionSnapshot
    s.primedTransitionSnapshot = null
    if (isTestingActive() || prefersReducedMotion(s)) {
      s.sceneTransition = null
      s.ui.setOverlay(null, 'none')
      commitScreen(s, next)
      return
    }
    // If a wipe is already covering, just update its destination screen
    if (s.sceneTransition?.kind === 'wipe' && s.sceneTransition.phase === 'cover') {
      s.sceneTransition.pendingScreen = next
      return
    }
    const kind = classifyScreenTransition(s, s.screen, next)
    if (kind === 'none') {
      commitScreen(s, next)
      return
    }
    if (kind === 'dissolve') {
      const snap = preCaptured ?? captureStageSnapshot(s)
      s.ui.clearTransitions()
      commitScreen(s, next)
      if (snap) {
        const spring = createSpring(1, { stiffness: 260, damping: 28 })
        spring.setTarget(0)
        s.sceneTransition = { kind: 'dissolve', phase: 'reveal', spring, pendingScreen: null, snapshot: snap }
        s.ui.setOverlay((g, ctx) => paintSceneTransition(s, g, ctx), 'tr:dissolve:start')
      }
      return
    }
    // Heavy 3D scene swap: spring-driven angled tactical banner wipe
    const snap = preCaptured ?? captureStageSnapshot(s)
    const spring = createSpring(0, { stiffness: 380, damping: 34 })
    spring.setTarget(1)
    s.sceneTransition = { kind: 'wipe', phase: 'cover', spring, pendingScreen: next, snapshot: snap }
    s.ui.setOverlay((g, ctx) => paintSceneTransition(s, g, ctx), 'tr:wipe:start')
    s.uiDirty = true
  }

  export function openCodex(s: CrownshardSession, tab?: CodexTab) {
    if (s.screen === 'world' || s.screen === 'camp') {
      s.codexReturnScreen = s.screen
    }
    if (tab) {
      s.codexTab = tab
      s.codexPage = 0
      s.codexSelectedId = null
    }
    s.state.sounds.push({ kind: 'card', pitch: 1.08 })
    setScreen(s, 'codex')
  }

  export function closeCodex(s: CrownshardSession) {
    s.state.sounds.push({ kind: 'card', pitch: 0.92 })
    if (s.codexReturnScreen === 'camp') {
      openCamp(s, s.campTab)
    } else {
      openWorldMap(s)
    }
  }

  export function selectCodexTab(s: CrownshardSession, tab: CodexTab) {
    if (s.codexTab === tab) return
    s.codexTab = tab
    s.codexPage = 0
    s.codexSelectedId = null
    s.state.sounds.push({ kind: 'card', pitch: 1.05 })
    s.uiDirty = true
  }

  export function openWorldMap(s: CrownshardSession, selectStageId?: string) {
    primeTransitionSnapshot(s, 'world')
    s.state.battle = null
    s.packAnim = null
    s.selectedWorldEventId = null
    s.pendingWorldEventId = null
    s.worldMapInspectorOpen = true
    if (selectStageId && CHAPTER_BY_ID[selectStageId]) {
      s.state.campaign.selectedStageId = selectStageId
      s.pendingChapter = CHAPTER_BY_ID[selectStageId].index
    } else if (!CHAPTER_BY_ID[s.state.campaign.selectedStageId]) {
      const rec = getNextRecommendedStage(s.state.campaign)
      s.state.campaign.selectedStageId = rec.id
      s.pendingChapter = rec.index
    } else {
      s.pendingChapter = CHAPTER_BY_ID[s.state.campaign.selectedStageId].index
    }
    s.pendingEndless = 0
    const targetZoom = defaultWorldMapZoom(s)
    const selectedStage = CHAPTER_BY_ID[s.state.campaign.selectedStageId] ?? CHAPTERS[0]
    if (targetZoom > 1.05 && selectedStage) {
      resetWorldMapOverview(s, true)
      focusWorldMapOn(s, selectedStage, true, targetZoom)
    } else {
      resetWorldMapOverview(s, true)
    }
    setScreen(s, 'world')
  }

  export function openCamp(s: CrownshardSession, tab: CampTab = s.campTab) {
    primeTransitionSnapshot(s, 'camp')
    s.state.battle = null
    const unlockedTabs = getUnlockedCampTabs(s.state.campaign)
    const fallbackTab: CampTab = fromCampTabId(unlockedTabs[0] ?? 'squad')
    s.campTab = unlockedTabs.length > 0 && !isCampTabUnlocked(s.state.campaign, toCampTabId(tab))
      ? fallbackTab
      : tab
    s.mobileCampCollapsed = false
    const sel = getSelectedStage(s)
    s.pendingChapter = sel.index
    s.pendingEndless = 0
    if (!getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid)) {
      s.state.campaign.selectedCampHeroUid = s.state.campaign.squadUids[0] ?? s.state.campaign.heroes[0]?.uid ?? null
    }
    setScreen(s, 'camp')
  }

  export function openStory(s: CrownshardSession, chapterIndex: number, endlessWave = 0) {
    primeTransitionSnapshot(s, 'story')
    s.state.battle = null
    s.pendingWorldEventId = null
    s.pendingChapter = Math.max(0, Math.min(CHAPTERS.length - 1, chapterIndex))
    s.state.campaign.selectedStageId = CHAPTERS[s.pendingChapter].id
    s.pendingEndless = endlessWave
    setScreen(s, 'story')
  }

  export function launchWorldEventBattle(s: CrownshardSession, eventId: string) {
    s.audio.unlock()
    primeTransitionSnapshot(s, 'battle')
    s.resumableBattle = null
    const battle = startWorldEventBattle(s.state, eventId, { deployPhase: true })
    if (!battle) {
      s.selectedWorldEventId = null
      s.pendingWorldEventId = null
      showToast(s, 'This road event is no longer active.')
      s.uiDirty = true
      return
    }
    s.pendingWorldEventId = eventId
    s.pendingChapter = battle.chapterIndex
    s.pendingEndless = 0
    s.lastBattlePhase = battle.phase
    s.lastActiveUid = battle.activeUnitUid
    s.lastBattleTurn = battle.turn
    resetCombatLogUi(s)
    syncTurnBoundaryTracker(s.turnSaveTracker, s.state.battle)
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setDangerZoneVisible(s.dangerZoneOn)
    s.scene.setInspectedEnemyUid(null)
    s.gridCursor.col = -1
    s.gridCursor.row = -1
    syncBattleGridCursor(s, true)
    setScreen(s, 'battle')
    s.renderer.canvas.focus()
  }

  export function launchBattle(s: CrownshardSession) {
    if (s.pendingWorldEventId && getWorldMapEventById(s.state.campaign, s.pendingWorldEventId)) {
      launchWorldEventBattle(s, s.pendingWorldEventId)
      return
    }
    s.pendingWorldEventId = null
    s.audio.unlock()
    primeTransitionSnapshot(s, 'battle')
    s.resumableBattle = null
    const chapterId = CHAPTERS[s.pendingChapter]?.id ?? CHAPTERS[0].id
    const challenge = s.pendingEndless === 0 ? getStageChallenge(s, chapterId) : s.DEFAULT_STAGE_CHALLENGE
    const abyssFloor = s.pendingEndless === 0 && isCrownlessDeepStage(chapterId)
      ? getSelectedCrownlessDeepFloor(s.state.campaign)
      : undefined
    startChapterBattle(s.state, s.pendingChapter, s.pendingEndless, {
      deployPhase: true,
      tier: challenge.tier,
      mutators: challenge.mutators,
      ...(abyssFloor !== undefined ? { abyssFloor } : {})
    })
    s.lastBattlePhase = s.state.battle?.phase ?? null
    s.lastActiveUid = s.state.battle?.activeUnitUid ?? null
    s.lastBattleTurn = s.state.battle?.turn ?? 0
    resetCombatLogUi(s)
    syncTurnBoundaryTracker(s.turnSaveTracker, s.state.battle)
    s.scene.resetCamera()
    s.scene.setCameraYaw(0, true)
    s.scene.setDangerZoneVisible(s.dangerZoneOn)
    s.scene.setInspectedEnemyUid(null)
    s.gridCursor.col = -1
    s.gridCursor.row = -1
    syncBattleGridCursor(s, true)
    setScreen(s, 'battle')
    s.renderer.canvas.focus()
  }

  export function startCampaign(s: CrownshardSession, fresh = false) {
    s.audio.unlock()
    if (fresh) {
      s.resumableBattle = null
      s.tutorialTipId = null
      s.tutorialStepIndex = 0
      s.tutorialLayoutRetryKey = ''
      syncTurnBoundaryTracker(s.turnSaveTracker, null)
      clearSave(s.page.storage)
      s.state = createInitialState((Date.now() & 0xffff) || 1337)
      s.scene.setActionCameraEnabled(isActionCameraEnabled(s.state.campaign))
      saveNow(s)
    }
    // P1: New players launch directly into Battle 1 (Border Watch); World Map reveals after Victory 1
    if (shouldLaunchDirectlyIntoBattle1(s.state.campaign)) {
      const firstStage = CHAPTER_BY_ID.border_watch ?? CHAPTERS[0]
      s.state.campaign.selectedStageId = firstStage.id
      s.pendingChapter = firstStage.index
      s.pendingEndless = 0
      launchBattle(s)
    } else {
      openWorldMap(s, fresh ? CHAPTERS[0].id : getNextRecommendedStage(s.state.campaign).id)
    }
  }

  export function togglePauseScreen(s: CrownshardSession) {
    s.audio.unlock()
    if (s.screen === 'battle') {
      cancelAutoBattle(s.state)
      setScreen(s, 'paused')
    } else if (s.screen === 'paused') setScreen(s, 'battle')
  }

  export function toggleMusic(s: CrownshardSession) {
    s.audio.unlock()
    s.audio.setMusic(!s.audio.isMusicEnabled())
    s.uiDirty = true
  }

  export function toggleMute(s: CrownshardSession) {
    s.audio.unlock()
    s.audio.setMuted(!s.audio.isMuted())
    s.uiDirty = true
  }

  export function togglePerfOverlay(s: CrownshardSession) {
    s.showPerfPanel = !s.showPerfPanel
    s.uiDirty = true
    s.hudRev++
  }

  export function getVisibleTutorialScreen(s: CrownshardSession): DiscoveryTipScreen | null {
    if (!areDiscoveryTipsEnabled(s.state.campaign)) return null
    if (s.screen === 'arena') {
      if (
        !s.arenaCtrl ||
        s.arenaTutorialChoiceOpen ||
        s.arenaCtrl.paused ||
        s.arenaCtrl.enemyPlayback !== null ||
        s.arenaCtrl.outcomeDelayTimer > 0 ||
        s.arenaCtrl.arena.phase !== 'player'
      ) {
        return null
      }
      return getActiveScreenDiscoveryTip(s.state.campaign, 'battle') ? 'battle' : null
    }
    if (s.screen === 'battle') {
      if (s.focusMode || s.combatLogOpen) return null
      return getActiveDiscoveryTip(s.state) ? 'battle' : null
    }
    if (s.screen === 'world') {
      if (s.focusMode) return null
      return getActiveScreenDiscoveryTip(s.state.campaign, 'world_map') ? 'world_map' : null
    }
    if (s.screen === 'camp') {
      if (s.mobileCampCollapsed || s.packAnim || s.fanfare) return null
      return getActiveScreenDiscoveryTip(s.state.campaign, 'camp') ? 'camp' : null
    }
    if (s.screen === 'codex') {
      return getActiveScreenDiscoveryTip(s.state.campaign, 'codex') ? 'codex' : null
    }
    return null
  }

  export function syncGuidedTutorialStep(s: CrownshardSession, tip: DiscoveryTipSpec): number {
    const steps = getTutorialSteps(tip)
    if (s.tutorialTipId !== tip.id) {
      s.tutorialTipId = tip.id
      s.tutorialStepIndex = 0
    } else if (s.tutorialStepIndex >= steps.length) {
      s.tutorialStepIndex = Math.max(0, steps.length - 1)
    } else if (s.tutorialStepIndex < 0) {
      s.tutorialStepIndex = 0
    }
    return s.tutorialStepIndex
  }

  export function advanceGuidedTutorial(s: CrownshardSession, screenKey: DiscoveryTipScreen): boolean {
    const isArenaBattleTip = screenKey === 'battle' && s.screen === 'arena'
    const activeTip = screenKey === 'battle' && !isArenaBattleTip
      ? getActiveDiscoveryTip(s.state)
      : getActiveScreenDiscoveryTip(s.state.campaign, screenKey)
    if (!activeTip) return false
    const steps = getTutorialSteps(activeTip)
    const curIdx = syncGuidedTutorialStep(s, activeTip)
    if (curIdx + 1 < steps.length) {
      s.tutorialStepIndex = curIdx + 1
      s.state.sounds.push({ kind: 'card', pitch: 1.04 })
      s.uiDirty = true
      s.hudRev++
      return true
    }
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    if (screenKey === 'battle' && !isArenaBattleTip) {
      return dismissCurrentDiscoveryTip(s)
    }
    const dismissed = dismissScreenDiscoveryTip(s.state.campaign, screenKey)
    if (!dismissed) return false
    s.state.sounds.push({ kind: 'card', pitch: 1.08 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function retreatGuidedTutorial(s: CrownshardSession): boolean {
    if (s.tutorialStepIndex <= 0) return false
    s.tutorialStepIndex -= 1
    s.state.sounds.push({ kind: 'card', pitch: 0.96 })
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function dismissCurrentDiscoveryTip(s: CrownshardSession): boolean {
    if (s.screen === 'arena') {
      const dismissed = dismissScreenDiscoveryTip(s.state.campaign, 'battle')
      if (!dismissed) return false
      s.tutorialTipId = null
      s.tutorialStepIndex = 0
      s.state.sounds.push({ kind: 'card', pitch: 1.06 })
      saveNow(s)
      s.uiDirty = true
      s.hudRev++
      return true
    }
    const dismissed = dismissDiscoveryTip(s.state)
    if (!dismissed) return false
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    s.state.sounds.push({ kind: 'card', pitch: 1.06 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function chooseArenaTutorialPlay(s: CrownshardSession) {
    s.audio.unlock()
    s.arenaTutorialChoiceOpen = false
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    s.tutorialLayoutRetryKey = ''
    const stageId = s.arenaCtrl?.arena.stageId ?? 'border_watch'
    triggerArenaCampaignTip(s.state.campaign, stageId)
    s.state.sounds.push({ kind: 'card', pitch: 1.08 })
    s.uiDirty = true
    s.hudRev++
  }

  export function chooseArenaTutorialSkip(s: CrownshardSession) {
    s.audio.unlock()
    s.arenaTutorialChoiceOpen = false
    skipAllTipsNow(s)
  }

  export function skipAllTipsNow(s: CrownshardSession) {
    skipAllDiscoveryTips(s.state)
    s.arenaTutorialChoiceOpen = false
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    s.state.sounds.push({ kind: 'card', pitch: 0.9 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
  }

  export function toggleDiscoveryTipsSetting(s: CrownshardSession) {
    s.audio.unlock()
    const nextEnabled = !areDiscoveryTipsEnabled(s.state.campaign)
    setDiscoveryTipsEnabled(s.state, nextEnabled)
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    if (nextEnabled && s.state.battle) {
      checkDiscoveryTipForBattle(s.state)
    }
    s.state.sounds.push({ kind: 'card', pitch: nextEnabled ? 1.12 : 0.92 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
  }

  export function toggleActionCameraSetting(s: CrownshardSession) {
    s.audio.unlock()
    const nextEnabled = !isActionCameraEnabled(s.state.campaign)
    setActionCameraEnabled(s.state, nextEnabled)
    s.scene.setActionCameraEnabled(nextEnabled)
    s.state.sounds.push({ kind: 'card', pitch: nextEnabled ? 1.12 : 0.92 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
  }

  export function resetDiscoveryTipsNow(s: CrownshardSession) {
    s.audio.unlock()
    resetDiscoveryTips(s.state)
    s.arenaTutorialChoiceOpen = false
    s.tutorialTipId = null
    s.tutorialStepIndex = 0
    s.tutorialLayoutRetryKey = ''
    if (s.state.battle) {
      checkDiscoveryTipForBattle(s.state)
    } else if (s.screen === 'arena' && s.arenaCtrl?.source === 'campaign' && s.arenaCtrl.arena.stageId) {
      if (s.arenaCtrl.arena.stageId === 'border_watch') {
        s.arenaTutorialChoiceOpen = true
      } else {
        triggerArenaCampaignTip(s.state.campaign, s.arenaCtrl.arena.stageId)
      }
    }
    s.state.sounds.push({ kind: 'card', pitch: 1.18 })
    saveNow(s)
    if (s.screen === 'paused') {
      setScreen(s, 'battle')
      return
    }
    s.uiDirty = true
    s.hudRev++
  }

  export function openPendingEndlessDraft(s: CrownshardSession): boolean {
    const run = s.state.campaign.endlessRun
    if (!run || run.pendingDraft.length === 0) return false
    s.audio.unlock()
    s.resultAnimTime = 1
    setScreen(s, 'victory')
    return true
  }

  export function pickEndlessBlessingAndAdvance(s: CrownshardSession, blessingId: EndlessBlessingId) {
    s.audio.unlock()
    if (!draftEndlessBlessing(s.state, blessingId)) return
    saveNow(s)
    const run = s.state.campaign.endlessRun
    const nextWave = run ? run.currentWave : ((s.state.battle?.endlessWave ?? 0) + 1)
    const sel = run
      ? selectEndlessWaveStage(run.seed, nextWave, run.lastBiome)
      : selectEndlessWaveStage(s.state.campaign.seed, nextWave)
    s.pendingChapter = sel.chapter.index
    s.pendingEndless = nextWave
    launchBattle(s)
  }

  export function retryAfterDefeat(s: CrownshardSession) {
    if ((s.state.battle?.endlessWave ?? 0) > 0) {
      const run = startEndlessRun(s.state, 1)
      saveNow(s)
      const sel = selectEndlessWaveStage(run.seed, 1)
      s.pendingChapter = sel.chapter.index
      s.pendingEndless = 1
    }
    launchBattle(s)
  }

  export function advanceAfterVictory(s: CrownshardSession) {
    if (isEndlessUnlocked(s.state.campaign) && (s.state.battle?.endlessWave ?? 0) > 0) {
      const run = s.state.campaign.endlessRun ?? startEndlessRun(s.state, (s.state.battle?.endlessWave ?? 0) + 1)
      const nextWave = Math.max(run.currentWave, (s.state.battle?.endlessWave ?? 0) + 1)
      run.currentWave = nextWave
      run.pendingDraft = []
      saveNow(s)
      const sel = selectEndlessWaveStage(run.seed, nextWave, run.lastBiome)
      s.pendingChapter = sel.chapter.index
      s.pendingEndless = nextWave
      launchBattle(s)
    } else if (s.state.battle?.abyssFloor && s.state.battle.abyssFloor < CROWNLESS_DEEP_MAX_FLOOR) {
      setSelectedCrownlessDeepFloor(s.state.campaign, s.state.battle.abyssFloor + 1)
      openStory(s, CHAPTER_BY_ID.abyssal_deep.index, 0)
    } else {
      const nextStage = getNextRecommendedStage(s.state.campaign)
      openWorldMap(s, nextStage.id)
    }
  }

  export function syncUi(s: CrownshardSession, force = false) {
    const canvas = s.renderer.canvas
    const rendered = s.ui.sync(s.buildUiTree, {
      width: Math.max(1, canvas.clientWidth),
      height: Math.max(1, canvas.clientHeight),
      dirty: s.uiDirty,
      force
    })
    if (rendered) s.uiDirty = false
  }
