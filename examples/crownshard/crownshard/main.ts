import {
  createGamePage,
  createLowPolyRenderer,
  createPerfLogger,
  createPerfMonitor,
  fixedLoop
} from 'ridgetop'
import { createCanvasUi, createUiTheme, overlay } from 'ridgetop/ui'
import type { LayoutNode } from 'ridgetop/ui'
import { registerDecisionAgent } from 'ridgetop/testing'
import { createPortraitStore } from './art.ts'
import { createCrownshardAudio } from './audio.ts'
import { CHAPTER_BY_ID } from './data.ts'
import { createCrownshardScene } from './scene.ts'
import { createWorldMap3DCamera, focusDioramaOnStage, stepDioramaCamera } from './world-map-3d.ts'
import {
  createInitialState,
  createTurnBoundaryTracker,
  dismissDiscoveryTip,
  getActiveDiscoveryTip,
  getNextRecommendedStage,
  isActionCameraEnabled,
  isUnitDowned,
  loadSave,
  serializeBattleState,
  shouldAutoSaveOnTurnBoundary,
  stepGame,
  syncTurnBoundaryTracker
} from './simulation.ts'
import { ARENA_PRESETS } from './arena-sim.ts'
import { ARENA_CAMPAIGN_STAGE_BY_ID, getNextArenaCampaignStage } from './arena-campaign.ts'
import { createArenaStateFromBlueprint, parseBlueprint } from './arena-level-gen.ts'
import { saveArenaProgress } from './arena-progress-store.ts'
import { createCrownshardDecisionAgent } from './decision-agent.ts'
import { createGamepadNavTracker, createGridCursorState } from './grid-cursor.ts'
import { UI_THEME_PALETTE } from './ui-art.ts'
import { createInputModalityTracker, detectInitialInputModality } from './viewport-profile.ts'
import { applyOtaStatus, applyOtaUpdateReady, createOtaBannerState } from './ota-ui.ts'
import {
  backFromArenaCamp,
  backFromArenaMap,
  clearBattleHoverFeedback,
  closeCodex,
  createArenaCampaignHost,
  createArenaHost,
  decideWebLaunch,
  ensureArenaCampaign,
  getViewportProfile,
  getVisibleTutorialScreen,
  openArena,
  openArenaBattleState,
  openArenaCampaignMap,
  openArenaCampaignStage,
  openWorldMap,
  prefersReducedMotion,
  refreshBattleDiscoveryTips,
  renderCurrentStage,
  retreatGuidedTutorial,
  saveNow,
  setScreen,
  stepSceneTransition,
  syncUi
} from './app/session.ts'
import type { CrownshardSession } from './app/session.ts'
import { maybeReportArenaBattleEnd, resolveArenaHoverPreview, stepArenaController } from './app/arena-controller.ts'
import { stepArenaCampaignController } from './app/arena-campaign-controller.ts'
import { paintArenaWorldHud } from './app/arena-world-hud.ts'
import { buildArenaTree } from './screens/arena-hud.ts'
import { buildArenaMapTree } from './screens/arena-map.ts'
import { buildArenaCampTree } from './screens/arena-camp.ts'
import { dismissFanfare, isPackCeremonyComplete, skipPackCeremony, stepCeremonies } from './app/ceremonies.ts'
import {
  confirmDeployAndStart,
  latestBattleLogId,
  resolveActiveForecast,
  syncBattleGridCursor
} from './app/battle-controller.ts'
import { paintHud } from './app/battle-world-hud.ts'
import { dispatchGamepadActions, installInputListeners } from './app/input.ts'
import { installDebugBridge } from './app/debug-bridge.ts'
import { buildOtaUpdateBannerNode, buildPerfDebugNode } from './screens/overlays.ts'
import { buildPausedTree, buildStoryTree, buildTitleTree } from './screens/title-story.ts'
import { buildCodexTree } from './screens/codex.ts'
import { buildResultTree } from './screens/result.ts'
import { buildWorldMapTree } from './screens/world-map-canvas.ts'
import { buildBattleTree } from './screens/battle-hud.ts'
import { buildCampTree } from './screens/camp-forge-packs.ts'

export { BIOME_NAME } from './app/session.ts'

async function start() {
  const page = createGamePage()
  const { element } = page
  const backend = page.requestedBackend()
  const showPerfPanel = page.url.searchParams.has('fps') || page.url.searchParams.has('perf')

  const stage = element<HTMLCanvasElement>('cs-stage')
  const uiCanvas = element<HTMLCanvasElement>('cs-ui')

  // Cap pixelRatio to 1.5 for crisp visuals without over-driving laptop GPU fans
  const renderer = await createLowPolyRenderer(stage, {
    backend,
    pixelRatio: 1.5,
    canvasDepth: true,
    lighting: { direction: [-0.55, 0.78, 0.42], ambient: 0.50 }
  })
  const scene = createCrownshardScene(renderer)
  const audio = createCrownshardAudio()
  const perf = createPerfMonitor(60)
  const portraitStore = createPortraitStore()
  const portraits = portraitStore.base

  const existingSave = loadSave(page.storage)
  const state = createInitialState(1337, existingSave)
  scene.setActionCameraEnabled(isActionCameraEnabled(state.campaign))
  const resumableBattle = state.battle
    ? serializeBattleState(state.battle, state.campaign.seed)
    : null
  // Keep Title / World / Camp on the 3D camp diorama until the player resumes or starts a battle
  if (state.battle) {
    state.battle = null
  }
  const turnSaveTracker = createTurnBoundaryTracker()

  const modalityTracker = createInputModalityTracker(detectInitialInputModality())
  const isLocalWebHost = !page.platform.isNative && (
    page.url.hostname === 'localhost' ||
    page.url.hostname === '127.0.0.1' ||
    page.url.hostname === '[::1]'
  )
  const liveSafeArea = { top: 8, right: 8, bottom: 8, left: 8 }
  const inputAbort = new AbortController()
  const sig = { signal: inputAbort.signal }
  const unlockAudioOnGesture = () => { audio.unlock() }

  // Modern dark glass + warm gold accent UI theme (session callbacks wired right after creation)
  let sessionRef: CrownshardSession | null = null
  const ui = createCanvasUi(uiCanvas, {
    theme: createUiTheme(UI_THEME_PALETTE),
    safeArea: liveSafeArea,
    keyboardEnabled: () => (
      sessionRef
        ? sessionRef.screen !== 'battle' && sessionRef.screen !== 'arena' && getVisibleTutorialScreen(sessionRef) === null
        : true
    ),
    onBack: () => {
      const s = sessionRef
      if (!s) return
      if (performance.now() < s.suppressUiBackUntil) return
      if (getVisibleTutorialScreen(s) !== null) {
        retreatGuidedTutorial(s)
        return
      }
      if (s.focusMode) { s.focusMode = false; s.uiDirty = true; s.hudRev++; return }
      if (s.fanfare) dismissFanfare(s)
      else if (s.packAnim) {
        if (isPackCeremonyComplete(s)) { s.packAnim = null; s.uiDirty = true }
        else skipPackCeremony(s)
      } else if (s.screen === 'paused') setScreen(s, 'battle')
      else if (!s.arenaSupported && s.screen === 'codex') closeCodex(s)
      else if (!s.arenaSupported && s.screen === 'story') openWorldMap(s)
      else if (!s.arenaSupported && s.screen === 'camp') openWorldMap(s)
      else if (s.screen === 'arena_camp') backFromArenaCamp(s)
      else if (s.screen === 'arena_map') backFromArenaMap(s)
    }
  })

  const perfLogger = createPerfLogger(perf, {
    game: 'crownshard',
    getScreen: () => (sessionRef ? sessionRef.screen : 'title')
  })

  const detachModalityTracker = modalityTracker.attach(window)
  const unsubscribeModality = modalityTracker.subscribe(() => {
    if (!sessionRef) return
    sessionRef.uiDirty = true
    sessionRef.hudRev++
  })

  const s: CrownshardSession = {
    page,
    showPerfPanel,
    stage,
    uiCanvas,
    renderer,
    scene,
    audio,
    perf,
    portraitStore,
    portraits,
    state,
    existingSave,
    arenaSupported: true,
    resumableBattle,
    turnSaveTracker,
    screen: 'title',
    campTab: 'squad',
    worldInspectorTab: 'overview',
    activeWorldInspectorTab: 'all',
    lastInspectedStageId: null,
    codexTab: 'enemies',
    codexPage: 0,
    codexSelectedId: null,
    codexReturnScreen: 'world',
    pendingChapter: CHAPTER_BY_ID[state.campaign.selectedStageId]?.index ?? getNextRecommendedStage(state.campaign).index,
    pendingEndless: 0,
    DEFAULT_STAGE_CHALLENGE: { tier: 'normal', mutators: [] },
    stageChallengePrefs: new Map(),
    armorySlotFilter: 'all',
    armoryCompatibleFilter: 'all',
    forgeCategory: 'heroes',
    rosterPage: 0,
    armoryPage: 0,
    deckPage: 0,
    forgePage: 0,
    campToast: '',
    campToastTimer: 0,
    uiDirty: true,
    hudRev: 0,
    lastSimMs: 0,
    lockedForecastCell: null,
    dangerZoneOn: false,
    combatLogOpen: false,
    weatherInspectorOpen: false,
    battleToolsOpen: false,
    combatLogScroll: 0,
    lastCombatLogId: 0,
    hoveredTurnUnitUid: null,
    hoveredTurnSlotIdx: -1,
    hoveredActionKind: null,
    hoveredArmoryEquipUid: null,
    inspectedArmoryEquipUid: null,
    lastPointerType: 'mouse',
    gridCursor: createGridCursorState(),
    gamepadTracker: createGamepadNavTracker(),
    gamepadScreenGuardFrames: 0,
    suppressUiBackUntil: 0,
    armoryEquipIdByWidget: new Map(),
    mobileHandOpen: false,
    mobileCampCollapsed: false,
    lastForecastSig: '',
    forecastPulseTick: 0,
    tutorialTipId: null,
    tutorialStepIndex: 0,
    tutorialPulseTick: 0,
    tutorialLayoutRetryKey: '',
    arenaTutorialChoiceOpen: false,
    resultAnimTime: 0,
    worldMapTime: 0,
    worldMap3DCam: createWorldMap3DCamera(),
    pendingWorldFlyIn: null,
    worldMapDrag: null,
    worldMapTouches: new Map(),
    worldMapPinch: null,
    selectedWorldEventId: null,
    pendingWorldEventId: null,
    packAnim: null,
    fanfare: null,
    modalityTracker,
    detachModalityTracker,
    unsubscribeModality,
    isLocalWebHost,
    otaState: createOtaBannerState(),
    liveSafeArea,
    focusMode: false,
    worldMapInspectorOpen: true,
    turnTimelineExpanded: false,
    pendingOaMoveCell: null,
    inspectedTileCell: null,
    battleTouchInfoText: '',
    battleTouchInfoTimer: 0,
    perfLogger,
    sceneTransition: null,
    snapshotCanvas: null,
    primedTransitionSnapshot: null,
    ui,
    inputAbort,
    sig,
    boardDrag: null,
    activeTouches: new Map(),
    pinchState: null,
    suppressTouchTap: false,
    unlockAudioOnGesture,
    lastBattlePhase: null,
    lastActiveUid: null,
    lastBattleTurn: 0,
    lastRenderAt: undefined,
    perfUiTick: 0,
    lastCompassSig: 0,
    lastDownedCount: 0,
    lastBanterId: 0,
    arenaCtrl: null,
    arenaCampaign: null,
    buildUiTree: (w: number, h: number): LayoutNode => {
      const vp = getViewportProfile(s, w, h)
      const base = s.screen === 'title' ? buildTitleTree(s, w, h)
        : s.screen === 'world' ? buildWorldMapTree(s, w, h)
        : s.screen === 'story' ? buildStoryTree(s, w, h)
        : s.screen === 'battle' ? buildBattleTree(s, w, h)
        : s.screen === 'arena' && s.arenaCtrl ? buildArenaTree(s.arenaCtrl, createArenaHost(s), vp, w, h, s)
        : s.screen === 'arena_map' && s.arenaCampaign
          ? buildArenaMapTree(s.arenaCampaign, createArenaCampaignHost(s), vp, w, h, {
              projectPoint: (normX, normY, vw, vh, yOffset) =>
                s.scene.projectWorldMapPoint(normX, normY, s.worldMap3DCam, vw, vh, yOffset),
              cam: s.worldMap3DCam,
              time: s.worldMapTime,
              onResetCamera: () => {
                focusDioramaOnStage(s.worldMap3DCam, 0.40, 0.44, 1.08, false)
                s.worldMap3DCam.goalYaw = 0
                s.worldMap3DCam.goalPitch = 0.88
                s.uiDirty = true
              }
            })
        : s.screen === 'arena_camp' && s.arenaCampaign ? buildArenaCampTree(s.arenaCampaign, createArenaCampaignHost(s), vp, w, h, s.portraits)
        : s.screen === 'camp' ? buildCampTree(s, w, h)
        : s.screen === 'codex' ? buildCodexTree(s, w, h)
        : s.screen === 'victory' ? buildResultTree(s, w, h, true)
        : s.screen === 'defeat' ? buildResultTree(s, w, h, false)
        : buildPausedTree(s, w, h)
      const otaBanner = buildOtaUpdateBannerNode(s, w, h)
      if (!s.showPerfPanel && !otaBanner) return base
      const layers: LayoutNode[] = [base]
      if (otaBanner) layers.push(otaBanner)
      if (s.showPerfPanel) layers.push(buildPerfDebugNode(s))
      return overlay({ id: 'root-overlay', style: { anchor: 'fill' } }, layers)
    }
  }
  sessionRef = s

  if (page.platform.ota.available) {
    void page.platform.ota.getStatus().then(status => {
      s.otaState = applyOtaStatus(s.otaState, status)
      s.uiDirty = true
    }).catch(() => {})
    const unsubOtaReady = page.platform.ota.onUpdateReady(info => {
      s.otaState = applyOtaUpdateReady(s.otaState, info)
      s.uiDirty = true
    })
    page.onDispose(unsubOtaReady)
  }

  installInputListeners(s)
  installDebugBridge(s)

  const viewportTimers = new Set<ReturnType<typeof setTimeout>>()
  const markViewportChanged = () => {
    s.ui.invalidate()
    s.uiDirty = true
    s.hudRev++
  }
  const onOrientationViewportChange = () => {
    markViewportChanged()
    for (const delayMs of [120, 350]) {
      const id = setTimeout(() => {
        viewportTimers.delete(id)
        markViewportChanged()
      }, delayMs)
      viewportTimers.add(id)
    }
  }
  window.addEventListener('resize', markViewportChanged, sig)
  window.addEventListener('orientationchange', onOrientationViewportChange, sig)
  window.visualViewport?.addEventListener('resize', markViewportChanged, sig)
  const stageResizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { markViewportChanged() })
    : null
  stageResizeObserver?.observe(s.renderer.canvas)
  page.onDispose(() => {
    for (const id of viewportTimers) clearTimeout(id)
    viewportTimers.clear()
    stageResizeObserver?.disconnect()
  })

  const renderUiNow = () => syncUi(s, true)

  const stop = fixedLoop({
    update(dt) {
      if (s.screen === 'paused') {
        s.lastSimMs = 0
        return
      }
      const t0 = performance.now()
      stepGame(s.state, dt)
      const curBanterId = s.state.battle?.activeBanter?.id ?? 0
      if (curBanterId !== s.lastBanterId) {
        s.lastBanterId = curBanterId
        s.uiDirty = true
        s.hudRev++
      } else if (s.state.battle?.activeBanter) {
        const b = s.state.battle.activeBanter
        if (b.age < 0.28 || b.duration - b.age < 0.52) {
          s.uiDirty = true
        }
      }
      if (s.screen === 'arena' && s.arenaCtrl && !s.arenaCtrl.paused) {
        const arenaHost = createArenaHost(s)
        if (stepArenaController(s.arenaCtrl, dt, arenaHost)) {
          s.uiDirty = true
          s.hudRev++
        }
        if (s.arenaCtrl.enemyPlayback === null) {
          maybeReportArenaBattleEnd(s.arenaCtrl, arenaHost)
        }
      }
      if (s.arenaCampaign && stepArenaCampaignController(s.arenaCampaign, dt)) {
        s.uiDirty = true
        s.hudRev++
      }
      if (s.campToastTimer > 0) {
        s.campToastTimer = Math.max(0, s.campToastTimer - dt)
        if (s.campToastTimer === 0) { s.campToast = ''; s.uiDirty = true }
      }
      if (s.battleTouchInfoTimer > 0) {
        s.battleTouchInfoTimer = Math.max(0, s.battleTouchInfoTimer - dt)
        if (s.battleTouchInfoTimer === 0) { s.battleTouchInfoText = ''; s.uiDirty = true; s.hudRev++ }
      }
      if (shouldAutoSaveOnTurnBoundary(s.turnSaveTracker, s.state.battle)) {
        saveNow(s)
      }
      const bPhase = s.state.battle?.phase ?? null
      const activeUid = s.state.battle?.activeUnitUid ?? null
      const bTurn = s.state.battle?.turn ?? 0
      const downedCount = s.state.battle ? s.state.battle.units.filter(u => isUnitDowned(u)).length : 0
      const curLogId = latestBattleLogId(s)
      if (curLogId !== s.lastCombatLogId) {
        s.lastCombatLogId = curLogId
        s.uiDirty = true
        s.hudRev++
      }
      if (bPhase !== s.lastBattlePhase || activeUid !== s.lastActiveUid || bTurn !== s.lastBattleTurn || downedCount !== s.lastDownedCount) {
        const turnOrUnitChanged = bPhase !== s.lastBattlePhase || activeUid !== s.lastActiveUid || bTurn !== s.lastBattleTurn
        s.lastBattlePhase = bPhase
        s.lastActiveUid = activeUid
        s.lastBattleTurn = bTurn
        s.lastDownedCount = downedCount
        s.lockedForecastCell = null
        s.pendingOaMoveCell = null
        s.inspectedTileCell = null
        s.mobileHandOpen = false
        clearBattleHoverFeedback(s)
        if (turnOrUnitChanged && s.state.battle && (bPhase === 'player' || bPhase === 'deploy')) {
          syncBattleGridCursor(s, true)
        }
        refreshBattleDiscoveryTips(s, false)
        s.uiDirty = true
        s.hudRev++
      }
      if (s.screen === 'battle' && (bPhase === 'victory' || bPhase === 'defeat')) {
        s.resumableBattle = null
        syncTurnBoundaryTracker(s.turnSaveTracker, null)
        saveNow(s)
        setScreen(s, bPhase)
      }
      s.lastSimMs = performance.now() - t0
    },
    render(_alpha, now) {
      const canvas = s.renderer.canvas
      const w = Math.max(1, canvas.clientWidth)
      const h = Math.max(1, canvas.clientHeight)
      const frameDeltaMs = s.lastRenderAt === undefined ? 16.67 : Math.max(0.1, now - s.lastRenderAt)
      const rawDt = Math.min(0.05, frameDeltaMs / 1000)
      s.lastRenderAt = now
      const renderDt = s.screen === 'paused' || (s.screen === 'arena' && s.arenaCtrl?.paused) ? 0 : rawDt

      dispatchGamepadActions(s, rawDt)
      if (s.screen === 'battle' && s.state.battle) {
        syncBattleGridCursor(s, false)
      }

      const isWorldMapActive =
        s.screen === 'world' ||
        (s.screen === 'arena_map' && s.arenaCampaign?.mapMode === 'campaign')
      if (isWorldMapActive) {
        s.worldMapTime += renderDt
        const flyInFinished = stepDioramaCamera(s.worldMap3DCam, renderDt)
        if (s.screen === 'world' && flyInFinished && s.pendingWorldFlyIn) {
          const onDone = s.pendingWorldFlyIn
          s.pendingWorldFlyIn = null
          onDone()
        }
        s.uiDirty = true
      } else if (s.screen === 'victory' || s.screen === 'defeat') {
        s.resultAnimTime += renderDt
        s.uiDirty = true
      }
      stepCeremonies(s, renderDt)

      const activeForecast = resolveActiveForecast(s)
      s.scene.setForecast(activeForecast)
      const hovCell = s.scene.getHoveredCell()
      const hovMoveSig = hovCell && s.state.battle?.moveTiles.some(t => t.col === hovCell.col && t.row === hovCell.row)
        ? `m:${hovCell.col},${hovCell.row}`
        : ''
      const fcSig = activeForecast
        ? `${activeForecast.attackerUid}:${activeForecast.targetUid}:${activeForecast.mode}:${activeForecast.skillIndex}:${activeForecast.targetCol},${activeForecast.targetRow}:${activeForecast.pincerAssisterUid ?? ''}:${activeForecast.pincerDmg ?? 0}:${activeForecast.bondCombo?.id ?? ''}:${activeForecast.bondCombo?.bonusDmg ?? 0}:${s.lockedForecastCell ? 1 : 0}`
        : hovMoveSig
      if (fcSig !== s.lastForecastSig) {
        s.lastForecastSig = fcSig
        s.uiDirty = true
      }
      if (activeForecast) {
        const pulseTick = Math.floor(now / 90)
        if (pulseTick !== s.forecastPulseTick) {
          s.forecastPulseTick = pulseTick
          s.uiDirty = true
        }
      }
      if (getVisibleTutorialScreen(s) !== null && !prefersReducedMotion(s)) {
        const tutTick = Math.floor(now / 70)
        if (tutTick !== s.tutorialPulseTick) {
          s.tutorialPulseTick = tutTick
          s.uiDirty = true
        }
      }

      const r0 = performance.now()
      const stats = renderCurrentStage(s, w, h, renderDt)
      const renderMs = performance.now() - r0
      s.audio.update(
        s.state,
        renderDt,
        s.screen === 'battle' || s.screen === 'arena',
        s.screen === 'arena' ? (s.arenaCtrl?.arena.biome ?? null) : null
      )

      const b = s.state.battle
      const cameraMoving = s.scene.isCameraAnimating()
      if (s.screen === 'battle') {
        const compassSig = Math.round(s.scene.getCameraYawActual() * 120)
        if (compassSig !== s.lastCompassSig) {
          s.lastCompassSig = compassSig
          s.uiDirty = true
        }
      }
      const animatingHud = Boolean(
        b && (cameraMoving || s.hoveredTurnUnitUid !== null || b.floatingNumbers.length > 0 || b.bannerTimer > 0 || b.objectiveIntroTimer > 0 || b.shake > 0 || b.units.some(u => u.path.length > 0))
      )
      const arenaActive = s.screen === 'arena' && s.arenaCtrl !== null
      const arenaHover = arenaActive && s.arenaCtrl ? s.arenaCtrl.hoveredCell : null
      const arenaLocked = arenaActive && s.arenaCtrl ? s.arenaCtrl.lockedCell : null
      const arenaAnimating = Boolean(
        arenaActive && s.arenaCtrl && (
          s.arenaCtrl.floatingCallouts.length > 0 ||
          s.arenaCtrl.enemyPlayback !== null ||
          s.arenaCtrl.outcomeDelayTimer > 0 ||
          Boolean(s.scene.isArenaUnitMoving?.(s.arenaCtrl.arena)) ||
          (
            s.arenaCtrl.arena.phase === 'player' &&
            s.arenaCtrl.arena.turn === 1 &&
            s.arenaCtrl.arena.undoStack.length === 0 &&
            s.arenaCtrl.arena.stageId &&
            ARENA_CAMPAIGN_STAGE_BY_ID[s.arenaCtrl.arena.stageId]?.diegeticNudge
          )
        )
      )
      const hudKey = s.screen === 'battle'
        ? `b:${s.hudRev}:${s.hoveredTurnUnitUid ?? ''}:${animatingHud ? Math.floor(now / 33) : 0}:${s.scene.getHoveredCell()?.col ?? -1},${s.scene.getHoveredCell()?.row ?? -1}`
        : arenaActive && s.arenaCtrl
          ? `a:${s.hudRev}:${s.arenaCtrl.arena.stageId ?? 'p'}:${s.arenaCtrl.arena.presetIndex}:${s.arenaCtrl.arena.turn}:${s.arenaCtrl.arena.ap}:${s.arenaCtrl.arena.undoStack.length}:${arenaHover?.col ?? -1},${arenaHover?.row ?? -1}:${arenaLocked?.col ?? -1},${arenaLocked?.row ?? -1}:${cameraMoving || arenaAnimating ? Math.floor(now / 33) : 0}`
          : `s:${s.screen}`
      s.ui.setUnderlay(
        s.screen === 'battle'
          ? (g, ctx) => paintHud(s, g, ctx)
          : arenaActive && s.arenaCtrl
            ? (g, ctx) => {
                if (!s.arenaCtrl) return
                paintArenaWorldHud(s.arenaCtrl.arena, s.scene, g, ctx, {
                  hoveredCell: s.arenaCtrl.hoveredCell,
                  selectedHeroId: s.arenaCtrl.selectedHeroId,
                  preview: resolveArenaHoverPreview(s.arenaCtrl),
                  floatingCallouts: s.arenaCtrl.floatingCallouts,
                  enemyPlayback: s.arenaCtrl.enemyPlayback
                })
              }
            : null,
        hudKey
      )

      const uiPerfBucket = Math.floor(now / 1000)
      if ((s.screen === 'battle' || s.showPerfPanel) && uiPerfBucket !== s.perfUiTick) {
        s.perfUiTick = uiPerfBucket
        s.uiDirty = true
      }

      const u0 = performance.now()
      stepSceneTransition(s, rawDt)
      syncUi(s)
      const uiMs = performance.now() - u0

      const dpr = Math.round((canvas.width / Math.max(1, canvas.clientWidth)) * 100) / 100
      s.perf.record({
        now,
        simMs: s.lastSimMs,
        renderMs,
        hudMs: 0,
        uiMs,
        stats,
        backend: s.renderer.name,
        gpu: s.renderer.gpuInfo,
        width: canvas.width,
        height: canvas.height,
        dpr
      })
      s.perfLogger.tick(frameDeltaMs)
    }
  })

  const campaignParam = page.url.searchParams.get('campaign')
  if (campaignParam !== null && campaignParam !== '0' && campaignParam !== 'false') {
    openArenaCampaignMap(s, true)
  } else {
    const arenaParam = page.url.searchParams.get('arena')
    if (arenaParam !== null && arenaParam !== '0' && arenaParam !== 'false') {
      if (arenaParam === 'blueprint') {
        let rawBlueprint: string | null = null
        try {
          rawBlueprint = page.storage?.getItem('crownshard_editor_blueprint') ?? null
        } catch {
          rawBlueprint = null
        }
        const blueprint = rawBlueprint ? parseBlueprint(rawBlueprint) : null
        if (blueprint) {
          openArenaBattleState(s, createArenaStateFromBlueprint(blueprint), true)
        } else {
          openArena(s, 0, true)
        }
      } else {
        const presetParam = page.url.searchParams.get('preset')
        const parsedPreset = presetParam !== null ? Number(presetParam) : 0
        const presetIdx = Number.isInteger(parsedPreset) && parsedPreset >= 0 && parsedPreset <= ARENA_PRESETS.length - 1
          ? parsedPreset
          : 0
        openArena(s, presetIdx, true)
      }
    } else {
      const arenaCtrl = ensureArenaCampaign(s)
      const arenaProgress = arenaCtrl.progress
      const hasShardProgress = arenaProgress.clearedStageIds.length > 0 ||
        arenaProgress.openedPackCount > 0 ||
        arenaProgress.gold > 0
      const launchRoute = decideWebLaunch({ hasShardProgress })
      if (launchRoute === 'shard_battle') {
        openArenaCampaignStage(s, 'border_watch', true)
      } else if (launchRoute === 'shard_map') {
        openArenaCampaignMap(s, true)
      } else {
        setScreen(s, 'title')
      }
    }
  }

  const enterNextShardStage = () => {
    const ctrl = ensureArenaCampaign(s)
    const nextStage = getNextArenaCampaignStage(ctrl.progress.clearedStageIds)
    openArenaCampaignStage(s, nextStage.stageId)
  }

  const unregisterDecisionAgent = registerDecisionAgent(createCrownshardDecisionAgent({
    get state() {
      return s.state
    },
    getScreen() {
      return s.screen
    },
    enterBattle() {
      enterNextShardStage()
    },
    confirmDeployment() {
      return confirmDeployAndStart(s)
    },
    dismissOverlays() {
      if (getActiveDiscoveryTip(s.state)) {
        dismissDiscoveryTip(s.state)
      }
    },
    onActed() {
      s.uiDirty = true
      s.hudRev++
      renderUiNow()
    },
    arena: {
      getArena() {
        return s.arenaCtrl ? s.arenaCtrl.arena : null
      },
      getScreen() {
        return s.screen
      },
      enterArena() {
        enterNextShardStage()
      },
      restartArena(presetIndex?: number) {
        const current = s.arenaCtrl?.arena
        if (current?.stageId) {
          openArenaCampaignStage(s, current.stageId)
          return
        }
        openArena(s, presetIndex ?? current?.presetIndex ?? 0)
      },
      onActed() {
        s.uiDirty = true
        s.hudRev++
        if (s.arenaCtrl) maybeReportArenaBattleEnd(s.arenaCtrl, createArenaHost(s))
        renderUiNow()
      }
    }
  }))

  const stopLifecycle = page.platform.onLifecycle({
    pause() {
      saveNow(s)
      if (s.arenaCampaign) saveArenaProgress(page.storage, s.arenaCampaign.progress)
      s.audio.suspend()
    },
    resume() {
      s.audio.resume()
    },
    dispose() {
      saveNow(s)
      if (s.arenaCampaign) saveArenaProgress(page.storage, s.arenaCampaign.progress)
      unregisterDecisionAgent()
      stop()
      stopLifecycle()
      page.dispose()
      s.perfLogger.dispose()
      s.inputAbort.abort()
      s.detachModalityTracker()
      s.unsubscribeModality()
      s.ui.dispose()
      s.scene.dispose()
      s.renderer.dispose()
      s.audio.close()
    }
  })
}

start().catch(err => {
  console.error('Failed to launch Crownshard', err)
})
