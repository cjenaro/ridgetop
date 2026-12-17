import type { createGamePage, createLowPolyRenderer, createPerfLogger, createPerfMonitor, RenderStats } from 'ridgetop'
import { createUiTheme, overlay } from 'ridgetop/ui'
import type { LayoutNode } from 'ridgetop/ui'
import { cancelActionCamera, isActionCameraActive } from './action-camera.ts'
import type { MusicMode } from './audio.ts'
import {
  commitWaitFacing,
  confirmBoardTile,
  confirmDeployAndStart,
  cycleActiveHeroSkill,
  cycleBattleGridCursor,
  endBattleTurn,
  handleBattleCancelAction,
  handleToggleAutoBattle,
  handleToggleBattleSpeed,
  latestBattleLogId,
  moveBattleGridCursor,
  performUndoMove,
  resolveActiveForecast,
  rotateSelectedDeployUnit,
  syncBattleGridCursor
} from './app/battle-controller.ts'
import { paintHud } from './app/battle-world-hud.ts'
import {
  dismissFanfare,
  isPackCeremonyComplete,
  skipPackCeremony,
  startPackCeremony,
  stepCeremonies
} from './app/ceremonies.ts'
import {
  advanceAfterVictory,
  advanceGuidedTutorial,
  clearBattleHoverFeedback,
  closeCodex,
  discardResumableBattle,
  fromCampTabId,
  getViewportProfile,
  getVisibleTutorialScreen,
  launchBattle,
  openCamp,
  openCodex,
  openStory,
  openWorldMap,
  prefersReducedMotion,
  refreshBattleDiscoveryTips,
   resumeSavedBattle,
  retreatFromBattle,
  retreatGuidedTutorial,
  retryAfterDefeat,
  runBestFit,
  saveNow,
  selectCodexTab,
  setCampTab,
  setScreen,
  showToast,
  skipAllTipsNow,
  startCampaign,
  stepSceneTransition,
  toCampTabId,
  togglePauseScreen
} from './app/session.ts'
import type { CampTab, CrownshardSession, Screen } from './app/session.ts'
import {
  dismissWorldMapInspector,
  focusWorldMapOn,
  getSelectedStage,
  triggerWorldDeployFlyIn
} from './app/world-map-controller.ts'
import { CHAPTERS, CHAPTER_BY_ID, PLAYABLE_CHAPTERS } from './data.ts'
import {
  createGodotCanvasUi,
  createGodotPortraitStore
} from './godot/canvas-ui-host.ts'
import type {
  GodotCanvas2DControlHandle,
  GodotCanvasUi,
  GodotFocusDirection
} from './godot/canvas-ui-host.ts'
import {
  createGodotSceneState,
  isGodotBattleCameraAnimating,
  panGodotBattleCamera,
  pickCellAt,
  pickFacingPickerAt,
  projectWorldMapPoint,
  projectWorldPoint,
  resetGodotBattleCamera,
  snapGodotBattleCameraYaw,
  updateGodotScene
} from './godot/scene-bridge.ts'
import type { GodotSceneState } from './godot/scene-bridge.ts'
import type {
  GodotGameData,
  GodotInputSample,
  GodotRuntimeBridge,
  GodotScreenId,
  GodotSession,
  GodotViewportSize
} from './godot/types.ts'
import { createGamepadNavTracker, createGridCursorState, syncGridCursorToBattle } from './grid-cursor.ts'
import type { GridCursorRenderSpec } from './grid-cursor.ts'
import { createOtaBannerState } from './ota-ui.ts'
import { getUnlockedCampTabs, isCampUnlocked, isCodexUnlocked } from './progression-unlocks.ts'
import type { CampTabId } from './progression-unlocks.ts'
import { normalizeCameraYaw, shortestYawDelta } from './scene/camera-math.ts'
import { buildBattleTree } from './screens/battle-hud.ts'
import { buildCampTree } from './screens/camp-forge-packs.ts'
import { buildCodexTree } from './screens/codex.ts'
import { buildOtaUpdateBannerNode, buildPerfDebugNode } from './screens/overlays.ts'
import { buildResultTree } from './screens/result.ts'
import { buildPausedTree, buildStoryTree, buildTitleTree } from './screens/title-story.ts'
import { buildWorldMapTree } from './screens/world-map-canvas.ts'
import {
  armSkill,
  armTacticCard,
  autoBuildTacticDeck,
  bulkSalvageCommonDupes,
  buyPack,
  craftEquipment,
  craftHero,
  createInitialState,
  createTurnBoundaryTracker,
  equipItem,
  evaluateAndRecordBattleMastery,
  getAllowedChallengeTiers,
  getHeroByUid,
  getNextRecommendedStage,
  isActionCameraEnabled,
  isStageUnlocked,
  isUnitDowned,
  loadSave,
  mergeHero,
  previewWaitFacing,
  serializeBattleState,
  shouldAutoSaveOnTurnBoundary,
  stepGame,
  syncTurnBoundaryTracker,
  toggleSquadMember,
  toggleTacticInDeck,
  unequipItem,
  upgradeEquipWithGold
} from './simulation.ts'
import type { CodexTab } from './simulation.ts'
import type {
  BiomeId,
  CombatForecast,
  EquipSlot,
  GameState,
  HeroClassId,
  PackId,
  SoundEvent
} from './types.ts'
import { UI_THEME_PALETTE } from './ui-art.ts'
import { createInputModalityTracker } from './viewport-profile.ts'
import {
  createWorldMap3DCamera,
  focusDioramaOnStage,
  panDioramaCamera,
  rotateDioramaCamera,
  stepDioramaCamera,
  zoomDioramaCamera
} from './world-map-3d.ts'

export let session: GodotSession | null = null
let webSession: CrownshardSession | null = null
let sceneState: GodotSceneState | null = null
let godotUi: GodotCanvasUi | null = null
let activeGridCursor: GridCursorRenderSpec | null = null
let activeRt: GodotRuntimeBridge | null = null

interface MutableCanvasDimensions {
  width: number
  height: number
  clientWidth: number
  clientHeight: number
  focus(): void
}

let stageCanvasStub: MutableCanvasDimensions = {
  width: 0,
  height: 0,
  clientWidth: 1280,
  clientHeight: 720,
  focus() {}
}

let liveFps = 60
let liveFrameMs = 16.67
let pointerLeftDown = false
let pointerLeftDragged = false
let menuRepeatTimer = 0
let menuLastDir: GodotFocusDirection | null = null

const HERO_CLASS_LOOKUP: ReadonlyMap<string, HeroClassId> = new Map<string, HeroClassId>([
  ['knight', 'knight'],
  ['archer', 'archer'],
  ['mage', 'mage'],
  ['cleric', 'cleric'],
  ['rogue', 'rogue'],
  ['paladin', 'paladin'],
  ['cryomancer', 'cryomancer'],
  ['champion', 'champion']
])

const PACK_ID_LOOKUP: ReadonlyMap<string, PackId> = new Map<string, PackId>([
  ['recruit', 'recruit'],
  ['vanguard', 'vanguard'],
  ['sovereign', 'sovereign']
])

const CAMP_TAB_LOOKUP: ReadonlyMap<string, CampTabId> = new Map<string, CampTabId>([
  ['squad', 'squad'],
  ['armory', 'armory'],
  ['deck', 'deck'],
  ['packs', 'packs'],
  ['forge', 'forge']
])

const CODEX_TABS: readonly CodexTab[] = ['enemies', 'heroes', 'gear']

const EMPTY_RENDER_STATS: Readonly<RenderStats> = {
  drawCalls: 12,
  triangles: 8400,
  instances: 64,
  uploadBytes: 0,
  culledBatches: 0
}

function isCanvas2DControlHandle(value: unknown): value is GodotCanvas2DControlHandle {
  return typeof value === 'object' && value !== null && 'get_context' in value && 'set_draw_callback' in value
}

function isHtmlCanvasStub(value: unknown): value is HTMLCanvasElement {
  return typeof value === 'object' && value !== null
}

function isGamePageStub(value: unknown): value is ReturnType<typeof createGamePage> {
  return typeof value === 'object' && value !== null
}

function isLowPolyRendererStub(value: unknown): value is Awaited<ReturnType<typeof createLowPolyRenderer>> {
  return typeof value === 'object' && value !== null
}

function isPerfMonitorStub(value: unknown): value is ReturnType<typeof createPerfMonitor> {
  return typeof value === 'object' && value !== null
}

function isPerfLoggerStub(value: unknown): value is ReturnType<typeof createPerfLogger> {
  return typeof value === 'object' && value !== null
}

function isAbortControllerStub(value: unknown): value is AbortController {
  return typeof value === 'object' && value !== null
}

function isAbortSignalStub(value: unknown): value is AbortSignal {
  return typeof value === 'object' && value !== null
}

function makeCanvasStub(dims: MutableCanvasDimensions): HTMLCanvasElement {
  const raw: unknown = dims
  if (isHtmlCanvasStub(raw)) return raw
  throw new Error('Failed to create Godot canvas stub')
}

function makeGamePageStub(rt: GodotRuntimeBridge): ReturnType<typeof createGamePage> {
  const raw: unknown = {
    storage: rt.storage,
    url: { hostname: 'godot.local', searchParams: new Map<string, string>() },
    platform: {
      isNative: true,
      ota: {
        available: false,
        getStatus: () => null,
        checkForUpdate: () => null,
        applyUpdate: () => null,
        onUpdateReady: () => () => {}
      },
      onLifecycle: () => () => {}
    },
    onDispose: () => () => {},
    dispose() {}
  }
  if (isGamePageStub(raw)) return raw
  throw new Error('Failed to create Godot page stub')
}

function makeRendererStub(canvas: HTMLCanvasElement): Awaited<ReturnType<typeof createLowPolyRenderer>> {
  const raw: unknown = {
    name: 'Godot GL Compatibility',
    gpuInfo: 'Switch / Godot 4',
    canvas,
    render: () => EMPTY_RENDER_STATS,
    release() {},
    dispose() {}
  }
  if (isLowPolyRendererStub(raw)) return raw
  throw new Error('Failed to create Godot renderer stub')
}

function makePerfStub(sRef: () => CrownshardSession | null): ReturnType<typeof createPerfMonitor> {
  const raw: unknown = {
    record() {},
    snapshot() {
      const s = sRef()
      return {
        fps: liveFps,
        frameMs: liveFrameMs,
        simMs: s ? s.lastSimMs : 0.4,
        renderMs: 2.0,
        hudMs: 0.1,
        uiMs: 0.2,
        p95FrameMs: liveFrameMs,
        droppedFrames: 0,
        batches: 12,
        instances: 64,
        triangles: 8400,
        culled: 0,
        reusedBatches: 8,
        uploadedBatches: 4,
        backend: 'Godot GL Compatibility',
        gpu: 'Switch / Godot 4',
        width: stageCanvasStub.clientWidth,
        height: stageCanvasStub.clientHeight,
        dpr: 1
      }
    }
  }
  if (isPerfMonitorStub(raw)) return raw
  throw new Error('Failed to create Godot perf stub')
}

function makePerfLoggerStub(): ReturnType<typeof createPerfLogger> {
  const raw: unknown = {
    serverConnected: false,
    entryCount: 0,
    tick() {},
    getHistory() {
      return []
    },
    dispose() {}
  }
  if (isPerfLoggerStub(raw)) return raw
  throw new Error('Failed to create Godot perf logger stub')
}

function makeAbortStub(): { controller: AbortController; sig: { signal: AbortSignal } } {
  const signalRaw: unknown = { aborted: false, addEventListener() {}, removeEventListener() {} }
  const ctrlRaw: unknown = { signal: signalRaw, abort() {} }
  if (isAbortControllerStub(ctrlRaw) && isAbortSignalStub(signalRaw)) {
    return { controller: ctrlRaw, sig: { signal: signalRaw } }
  }
  throw new Error('Failed to create AbortController stub')
}

function drainSoundEvents(state: GameState, rt: GodotRuntimeBridge): void {
  const sounds: SoundEvent[] = state.sounds
  if (!sounds.length) return
  for (const ev of sounds) {
    if (ev.kind === 'turn') {
      rt.play_sfx(ev.team === 'ally' ? 'turn_ally' : 'turn_enemy', 0.85, 1.0)
    } else if (ev.kind === 'pack') {
      const rare = ev.rarity === 'rare' || ev.rarity === 'epic' || ev.rarity === 'legendary'
      rt.play_sfx(rare ? 'pack_rare' : 'pack', 0.95, 1.0)
    } else if (
      ev.kind === 'step' || ev.kind === 'slash' || ev.kind === 'arrow' ||
      ev.kind === 'magic' || ev.kind === 'heal' || ev.kind === 'shield' ||
      ev.kind === 'hit' || ev.kind === 'crit' || ev.kind === 'ko' ||
      ev.kind === 'card' || ev.kind === 'coin'
    ) {
      rt.play_sfx(ev.kind, 0.9, ev.pitch ?? 1.0)
    } else {
      rt.play_sfx(ev.kind, 0.95, 1.0)
    }
  }
  sounds.length = 0
}

function createGodotAudioAdapter(rt: GodotRuntimeBridge) {
  let musicMode: MusicMode = 'camp'
  let battleBiome: BiomeId | null = null
  let musicEnabled = true
  return {
    unlock() {},
    update(state: GameState, _dt: number, _inBattle?: boolean) {
      drainSoundEvents(state, rt)
    },
    setMusicMode(mode: MusicMode, biome?: BiomeId | null) {
      musicMode = mode
      if (biome !== undefined) battleBiome = biome
    },
    setBattleBiome(biome: BiomeId | null) {
      battleBiome = biome
    },
    getMusicMode: (): MusicMode => musicMode,
    getBattleBiome: (): BiomeId | null => battleBiome,
    setMuted(value: boolean) {
      rt.set_muted(value)
    },
    isMuted: (): boolean => rt.is_muted(),
    setMusic(enabled: boolean) {
      musicEnabled = enabled
    },
    isMusicEnabled: (): boolean => musicEnabled,
    suspend() {},
    resume() {},
    close() {}
  }
}

function createGodotSceneAdapter(gs: GodotSession, sc: GodotSceneState) {
  return {
    render(): Readonly<RenderStats> {
      return EMPTY_RENDER_STATS
    },
    renderArena(): Readonly<RenderStats> {
      return EMPTY_RENDER_STATS
    },
    renderWorldMap3D(): Readonly<RenderStats> {
      return EMPTY_RENDER_STATS
    },
    projectWorldMapPoint(
      normX: number,
      normY: number,
      dioramaCam: typeof gs.worldMapCam,
      viewportW: number,
      viewportH: number,
      yOffset = 0.52
    ) {
      return projectWorldMapPoint(normX, normY, dioramaCam, viewportW, viewportH, yOffset)
    },
    pickWorldMapNodeAt(
      stageIds: readonly string[],
      dioramaCam: typeof gs.worldMapCam,
      cssX: number,
      cssY: number,
      viewportW: number,
      viewportH: number,
      hitRadius = 42
    ): string | null {
      let bestId: string | null = null
      let bestDist = hitRadius
      for (const stageId of stageIds) {
        const ch = CHAPTER_BY_ID[stageId]
        if (!ch) continue
        const pt = projectWorldMapPoint(ch.mapX, ch.mapY, dioramaCam, viewportW, viewportH, 0.52)
        if (!pt) continue
        const dist = Math.hypot(cssX - pt.x, cssY - pt.y)
        if (dist <= bestDist) {
          bestDist = dist
          bestId = stageId
        }
      }
      return bestId
    },
    setCampFraming(mode: 'title' | 'camp' | 'armory' | 'story' | 'world') {
      gs.campFraming = mode
    },
    triggerCampEquipFlourish(_heroUid: string, _slot?: EquipSlot, _accentHex?: string) {
      sc.particles.spawn({
        mesh: 'fx_crystal',
        blend: 'additive',
        alphaFade: true,
        position: [sc.armoryFocusX, 1.15, sc.armoryFocusZ],
        velocity: [0, 1.35, 0],
        gravity: -0.4,
        scale: [0.16, 0.24, 0.16],
        endScale: 0.04,
        color: [1.0, 0.88, 0.38, 0.98],
        unlit: 0.98,
        life: 0.65
      })
    },
    pickCellAt(battle: Pick<NonNullable<GameState['battle']>, 'cells' | 'cols' | 'rows'> | null, cssX: number, cssY: number, width: number, height: number) {
      return pickCellAt(sc, battle, cssX, cssY, width, height)
    },
    pickFacingPickerAt(battle: GameState['battle'], cssX: number, cssY: number, width: number, height: number) {
      return pickFacingPickerAt(sc, battle, cssX, cssY, width, height)
    },
    setHoveredCell(cell: { col: number; row: number } | null) {
      sc.hoveredCell = cell
      gs.hoveredCell = cell
    },
    getHoveredCell() {
      return sc.hoveredCell
    },
    setGridCursor(cursor: GridCursorRenderSpec | null) {
      activeGridCursor = cursor
      if (cursor) {
        gs.cursor = { col: cursor.col, row: cursor.row }
      }
    },
    getGridCursor() {
      return activeGridCursor
    },
    setForecast(forecast: CombatForecast | null) {
      sc.activeForecast = forecast
      gs.activeForecast = forecast
    },
    setDangerZoneVisible(visible: boolean) {
      sc.dangerZoneVisible = visible
      gs.dangerZoneVisible = visible
    },
    isDangerZoneVisible() {
      return sc.dangerZoneVisible
    },
    toggleDangerZone() {
      sc.dangerZoneVisible = !sc.dangerZoneVisible
      gs.dangerZoneVisible = sc.dangerZoneVisible
      return sc.dangerZoneVisible
    },
    setInspectedEnemyUid(uid: string | null) {
      sc.inspectedEnemyUid = uid
      gs.inspectedEnemyUid = uid
    },
    getInspectedEnemyUid() {
      return sc.inspectedEnemyUid
    },
    snapUnit() {},
    setSpotlightUnit(uid: string | null) {
      sc.spotlightUnitUid = uid
      gs.spotlightUnitUid = uid
    },
    getSpotlightUnit() {
      return sc.spotlightUnitUid
    },
    rotateCamera(delta: number) {
      if (!Number.isFinite(delta)) return
      cancelActionCamera(sc.actionCam)
      gs.cameraYawTarget += delta
    },
    snapCameraYaw(steps: number) {
      return snapGodotBattleCameraYaw(sc, gs, steps)
    },
    setCameraYaw(rad: number, instant = false) {
      cancelActionCamera(sc.actionCam, instant)
      const normalized = normalizeCameraYaw(rad)
      if (instant) {
        sc.cameraYawActual = normalized
        gs.cameraYaw = normalized
        gs.cameraYawTarget = normalized
      } else {
        gs.cameraYawTarget = sc.cameraYawActual + shortestYawDelta(sc.cameraYawActual, normalized)
      }
      return normalized
    },
    getCameraYaw() {
      return normalizeCameraYaw(gs.cameraYawTarget)
    },
    getCameraYawActual() {
      return normalizeCameraYaw(sc.cameraYawActual)
    },
    isCameraAnimating() {
      return isGodotBattleCameraAnimating(sc, gs)
    },
    tiltCamera(delta: number) {
      cancelActionCamera(sc.actionCam)
      gs.cameraPitch = Math.max(0.28, Math.min(1.38, gs.cameraPitch + delta))
    },
    setCameraPitch(p: number) {
      cancelActionCamera(sc.actionCam)
      gs.cameraPitch = Math.max(0.28, Math.min(1.38, p))
    },
    getCameraPitch() {
      return gs.cameraPitch
    },
    getCameraPitchBounds() {
      return { min: 0.28, max: 1.38 } as const
    },
    zoomCamera(factor: number) {
      cancelActionCamera(sc.actionCam)
      gs.cameraZoom = Math.max(0.58, Math.min(1.38, gs.cameraZoom * factor))
    },
    setCameraZoom(z: number) {
      cancelActionCamera(sc.actionCam)
      gs.cameraZoom = Math.max(0.58, Math.min(1.38, z))
    },
    getCameraZoom() {
      return gs.cameraZoom
    },
    getCameraZoomBounds() {
      return { min: 0.58, max: 1.38 } as const
    },
    panCamera(dx: number, dz: number) {
      panGodotBattleCamera(sc, gs, dx, dz)
    },
    resetCamera() {
      resetGodotBattleCamera(sc, gs)
    },
    setActionCameraEnabled(enabled: boolean) {
      if (!enabled) cancelActionCamera(sc.actionCam)
    },
    isActionCameraActive() {
      return isActionCameraActive(sc.actionCam)
    },
    cancelActionCamera(immediate = false) {
      cancelActionCamera(sc.actionCam, immediate)
    },
    getActionCameraState() {
      return sc.actionCam
    },
    project(x: number, y: number, z: number, width: number, height: number) {
      return projectWorldPoint(sc, x, y, z, width, height)
    },
    dispose() {}
  }
}

function toGodotScreen(screen: Screen): GodotScreenId {
  if (screen === 'arena') return 'battle'
  if (screen === 'arena_map' || screen === 'arena_camp') return 'title'
  return screen
}

function syncGodotSessionFromWeb(cs: CrownshardSession, gs: GodotSession): void {
  gs.state = cs.state
  gs.screen = toGodotScreen(cs.screen)
  gs.codexReturnScreen = cs.codexReturnScreen
  gs.campTab = toCampTabId(cs.campTab)
  gs.selectedHeroUid = cs.state.campaign.selectedCampHeroUid
    ?? cs.state.campaign.squadUids[0]
    ?? cs.state.campaign.heroes[0]?.uid
    ?? null
  gs.codexTab = cs.codexTab
  gs.codexPage = cs.codexPage
  gs.worldStageIndex = cs.pendingChapter
  const selStageId = CHAPTERS[cs.pendingChapter]?.id ?? cs.state.campaign.selectedStageId
  const pref = cs.stageChallengePrefs.get(selStageId)
  gs.selectedTier = pref ? pref.tier : 'normal'
  gs.selectedWorldEventId = cs.selectedWorldEventId
  gs.resumableStageId = cs.resumableBattle ? cs.resumableBattle.stageId : null
  gs.toastText = cs.campToast
  gs.toastTimer = cs.campToastTimer
  gs.campFraming = cs.screen === 'camp'
    ? (cs.campTab === 'armory' ? 'armory' : 'camp')
    : cs.screen === 'codex'
      ? 'camp'
      : cs.screen === 'story'
        ? 'story'
        : cs.screen === 'world'
          ? 'world'
          : 'title'
  if (cs.gridCursor.col >= 0 && cs.gridCursor.row >= 0) {
    gs.cursor = { col: cs.gridCursor.col, row: cs.gridCursor.row }
  }
}

export function get_web_session(): CrownshardSession | null {
  return webSession
}

export function init_game(rt: GodotRuntimeBridge, gameData: GodotGameData): void {
  activeRt = rt
  const saved = loadSave(rt.storage)
  const state = createInitialState(1337, saved)
  const resumableBattle = state.battle
    ? serializeBattleState(state.battle, state.campaign.seed)
    : null
  if (state.battle) {
    state.battle = null
  }
  const turnSaveTracker = createTurnBoundaryTracker()
  const recStage = CHAPTER_BY_ID[state.campaign.selectedStageId] ?? getNextRecommendedStage(state.campaign)
  const wmCam = createWorldMap3DCamera()
  focusDioramaOnStage(wmCam, recStage.mapX, recStage.mapY, 1.20, true)

  sceneState = createGodotSceneState(rt)

  const gs: GodotSession = {
    state,
    gameData,
    screen: 'title',
    codexReturnScreen: 'world',
    campTab: 'squad',
    selectedHeroUid: state.campaign.selectedCampHeroUid ?? state.campaign.squadUids[0] ?? state.campaign.heroes[0]?.uid ?? null,
    armorySlot: 'weapon',
    codexTab: 'enemies',
    codexPage: 0,
    worldStageIndex: recStage.index,
    selectedTier: 'normal',
    worldMapCam: wmCam,
    cursor: { col: 2, row: 3 },
    dockMode: false,
    dpadRepeatTimer: 0,
    dpadLastDirX: 0,
    dpadLastDirZ: 0,
    cameraYaw: 0,
    cameraYawTarget: 0,
    cameraPitch: 0.72,
    cameraZoom: 1.0,
    cameraPanX: 0,
    cameraPanZ: 0,
    campFraming: 'title',
    hoveredCell: null,
    activeForecast: null,
    dangerZoneVisible: false,
    inspectedEnemyUid: null,
    spotlightUnitUid: null,
    selectedWorldEventId: null,
    toastText: '',
    toastTimer: 0,
    lastPackReveal: [],
    lastMasteryEval: null,
    resumableStageId: resumableBattle ? resumableBattle.stageId : null,
    viewportW: 1280,
    viewportH: 720,
    animTime: 0,
    fireFlickerTimer: 0,
    weatherTimer: 0,
    weatherSeed: 1337
  }
  session = gs

  const rawCanvasCtrl = rt.create_canvas2d_layer('CrownshardCanvasUI', 10)
  if (!isCanvas2DControlHandle(rawCanvasCtrl)) {
    throw new Error('Failed to initialize Crownshard RidgetopCanvas2DControl layer')
  }

  stageCanvasStub = {
    width: 0,
    height: 0,
    clientWidth: 1280,
    clientHeight: 720,
    focus() {}
  }
  const canvasStub = makeCanvasStub(stageCanvasStub)
  const liveSafeArea = { top: 8, right: 8, bottom: 8, left: 8 }

  const ui = createGodotCanvasUi(rawCanvasCtrl, {
    theme: createUiTheme(UI_THEME_PALETTE),
    safeArea: liveSafeArea,
    width: 1280,
    height: 720,
    keyboardEnabled: () => (webSession ? webSession.screen !== 'battle' && getVisibleTutorialScreen(webSession) === null : true),
    onBack: () => {
      const s = webSession
      if (!s) return
      if (performance.now() < s.suppressUiBackUntil) return
      if (getVisibleTutorialScreen(s) !== null) {
        retreatGuidedTutorial(s)
        return
      }
      if (s.focusMode) {
        s.focusMode = false
        s.uiDirty = true
        s.hudRev++
        return
      }
      if (s.fanfare) {
        dismissFanfare(s)
      } else if (s.packAnim) {
        if (isPackCeremonyComplete(s)) {
          s.packAnim = null
          s.uiDirty = true
        } else {
          skipPackCeremony(s)
        }
      } else if (s.screen === 'paused') {
        setScreen(s, 'battle')
      } else if (s.screen === 'codex') {
        closeCodex(s)
      } else if (s.screen === 'story') {
        openWorldMap(s)
      } else if (s.screen === 'camp') {
        openWorldMap(s)
      } else if (s.screen === 'world') {
        setScreen(s, 'title')
      }
    }
  })
  godotUi = ui

  const portraitStore = createGodotPortraitStore(96)
  const sceneAdapter = createGodotSceneAdapter(gs, sceneState)
  sceneAdapter.setActionCameraEnabled(isActionCameraEnabled(state.campaign))
  const audioAdapter = createGodotAudioAdapter(rt)
  const pageStub = makeGamePageStub(rt)
  const rendererStub = makeRendererStub(canvasStub)
  const perfStub = makePerfStub(() => webSession)
  const perfLoggerStub = makePerfLoggerStub()
  const { controller: inputAbort, sig } = makeAbortStub()
  const modalityTracker = createInputModalityTracker('keyboard_mouse')

  const cs: CrownshardSession = {
    page: pageStub,
    showPerfPanel: false,
    stage: canvasStub,
    uiCanvas: canvasStub,
    renderer: rendererStub,
    scene: sceneAdapter,
    audio: audioAdapter,
    perf: perfStub,
    portraitStore,
    portraits: portraitStore.base,
    state,
    existingSave: saved,
    arenaSupported: false,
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
    pendingChapter: recStage.index,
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
    worldMap3DCam: wmCam,
    pendingWorldFlyIn: null,
    worldMapDrag: null,
    worldMapTouches: new Map(),
    worldMapPinch: null,
    selectedWorldEventId: null,
    pendingWorldEventId: null,
    packAnim: null,
    fanfare: null,
    modalityTracker,
    detachModalityTracker: () => {},
    unsubscribeModality: () => {},
    isLocalWebHost: false,
    otaState: createOtaBannerState(),
    liveSafeArea,
    focusMode: false,
    worldMapInspectorOpen: true,
    turnTimelineExpanded: false,
    pendingOaMoveCell: null,
    inspectedTileCell: null,
    battleTouchInfoText: '',
    battleTouchInfoTimer: 0,
    perfLogger: perfLoggerStub,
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
    unlockAudioOnGesture: () => {},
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
      const s = webSession
      if (!s) return overlay({ id: 'empty-root', style: { anchor: 'fill' } }, [])
      getViewportProfile(s, w, h)
      const base = s.screen === 'title' || s.screen === 'arena_map' || s.screen === 'arena_camp' ? buildTitleTree(s, w, h)
        : s.screen === 'world' ? buildWorldMapTree(s, w, h)
        : s.screen === 'story' ? buildStoryTree(s, w, h)
        : s.screen === 'battle' ? buildBattleTree(s, w, h)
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
  webSession = cs

  syncGodotSessionFromWeb(cs, gs)
  updateGodotScene(gs, sceneState, rt, 0.016)
  ui.sync(cs.buildUiTree, { width: 1280, height: 720, dirty: true, force: true, dt: 0.016 })
  cs.uiDirty = false
}

export function owns_dpad(): boolean {
  return true
}

function stepControllerInput(
  cs: CrownshardSession,
  gs: GodotSession,
  ui: GodotCanvasUi,
  inp: GodotInputSample,
  dt: number,
  rt: GodotRuntimeBridge
): void {
  if (cs.gamepadScreenGuardFrames > 0) {
    cs.gamepadScreenGuardFrames--
    return
  }

  const tutScreen = getVisibleTutorialScreen(cs)
  if (tutScreen !== null) {
    if (inp.confirmJust) {
      advanceGuidedTutorial(cs, tutScreen)
    } else if (inp.cancelJust) {
      retreatGuidedTutorial(cs)
    }
    return
  }

  if (cs.fanfare) {
    if (inp.confirmJust || inp.cancelJust) dismissFanfare(cs)
    return
  }
  if (cs.packAnim) {
    if (inp.confirmJust || inp.cancelJust) {
      if (isPackCeremonyComplete(cs)) {
        cs.packAnim = null
        cs.uiDirty = true
      } else {
        skipPackCeremony(cs)
      }
    }
    return
  }

  // Battle screen tactical controller routing (mirrors app/input.ts dispatchGamepadActions)
  if (cs.screen === 'battle' && cs.state.battle) {
    const b = cs.state.battle
    if (Math.abs(inp.camX) > 0.25) {
      cs.scene.rotateCamera(inp.camX * dt * 2.1)
      cs.uiDirty = true
      cs.hudRev++
    }
    if (Math.abs(inp.camY) > 0.25) {
      cs.scene.setCameraZoom(cs.scene.getCameraZoom() - inp.camY * dt * 0.75)
      cs.uiDirty = true
      cs.hudRev++
    }
    if (inp.shoulderPrevJust) {
      cs.scene.snapCameraYaw(-1)
      rt.play_sfx('card', 0.55, 0.92)
      cs.uiDirty = true
      cs.hudRev++
    } else if (inp.shoulderNextJust) {
      cs.scene.snapCameraYaw(1)
      rt.play_sfx('card', 0.55, 1.08)
      cs.uiDirty = true
      cs.hudRev++
    }

    if (inp.actionXJust) {
      if (b.phase === 'deploy') rotateSelectedDeployUnit(cs)
      else if (b.phase === 'player') cycleActiveHeroSkill(cs)
      return
    }
    if (inp.actionYJust) {
      if (b.phase === 'deploy') confirmDeployAndStart(cs)
      else if (b.phase === 'player') endBattleTurn(cs)
      return
    }

    if (b.phase === 'player' || b.phase === 'deploy') {
      const dirX = inp.rightJust ? 1 : inp.leftJust ? -1 : (Math.abs(inp.x) > 0.55 ? (inp.x > 0 ? 1 : -1) : 0)
      const dirZ = inp.downJust ? 1 : inp.upJust ? -1 : (Math.abs(inp.z) > 0.55 ? (inp.z > 0 ? 1 : -1) : 0)
      const anyJust = inp.leftJust || inp.rightJust || inp.upJust || inp.downJust

      if (dirX === 0 && dirZ === 0) {
        gs.dpadRepeatTimer = 0
        gs.dpadLastDirX = 0
        gs.dpadLastDirZ = 0
      } else {
        gs.dpadRepeatTimer -= dt
        const changedDir = dirX !== gs.dpadLastDirX || dirZ !== gs.dpadLastDirZ
        if (anyJust || changedDir || gs.dpadRepeatTimer <= 0) {
          gs.dpadLastDirX = dirX
          gs.dpadLastDirZ = dirZ
          gs.dpadRepeatTimer = anyJust || changedDir ? 0.22 : 0.095
          moveBattleGridCursor(cs, dirX, dirZ, 'gamepad')
        }
      }

      if (inp.confirmJust) {
        if (b.facingPicker && b.phase === 'player') {
          commitWaitFacing(cs)
        } else {
          cs.gridCursor.inputMode = 'gamepad'
          if (!cs.gridCursor.active) {
            syncGridCursorToBattle(cs.gridCursor, b, cs.gridCursor.col < 0 || cs.gridCursor.row < 0)
            cs.gridCursor.active = true
          }
          confirmBoardTile(cs, cs.gridCursor.col, cs.gridCursor.row)
        }
      }
    }
    return
  }

  // Non-battle shoulder & right-stick shortcuts (World Map, Camp tabs, Codex tabs)
  if (cs.screen === 'world') {
    const unlockedPlayable = PLAYABLE_CHAPTERS.filter(ch => isStageUnlocked(cs.state.campaign, ch.id))
    const list = unlockedPlayable.length > 0 ? unlockedPlayable : PLAYABLE_CHAPTERS
    const curSel = getSelectedStage(cs)
    const curIdx = Math.max(0, list.findIndex(ch => ch.id === curSel.id))
    if (inp.shoulderPrevJust && list.length > 0) {
      const prevStage = list[(curIdx - 1 + list.length) % list.length]
      if (prevStage) {
        cs.state.campaign.selectedStageId = prevStage.id
        cs.pendingChapter = prevStage.index
        cs.worldMapInspectorOpen = true
        focusWorldMapOn(cs, prevStage)
        rt.play_sfx('card', 0.7, 0.95)
        cs.uiDirty = true
      }
    } else if (inp.shoulderNextJust && list.length > 0) {
      const nextStage = list[(curIdx + 1) % list.length]
      if (nextStage) {
        cs.state.campaign.selectedStageId = nextStage.id
        cs.pendingChapter = nextStage.index
        cs.worldMapInspectorOpen = true
        focusWorldMapOn(cs, nextStage)
        rt.play_sfx('card', 0.7, 1.05)
        cs.uiDirty = true
      }
    } else if (inp.actionXJust && isCampUnlocked(cs.state.campaign)) {
      openCamp(cs)
      return
    } else if (inp.actionYJust && isCodexUnlocked(cs.state.campaign)) {
      openCodex(cs)
      return
    }
    if (Math.abs(inp.camX) > 0.2 || Math.abs(inp.camY) > 0.2) {
      panDioramaCamera(cs.worldMap3DCam, -inp.camX * dt * 420, -inp.camY * dt * 420, gs.viewportW, gs.viewportH)
      cs.uiDirty = true
    }
  } else if (cs.screen === 'camp') {
    const unlocked = getUnlockedCampTabs(cs.state.campaign)
    const curTabId = toCampTabId(cs.campTab)
    const idx = unlocked.indexOf(curTabId)
    if (inp.shoulderPrevJust && unlocked.length > 1) {
      const prevTab = unlocked[(idx - 1 + unlocked.length) % unlocked.length] ?? 'squad'
      setCampTab(cs, fromCampTabId(prevTab))
      rt.play_sfx('card', 0.7, 0.95)
      cs.uiDirty = true
    } else if (inp.shoulderNextJust && unlocked.length > 1) {
      const nextTab = unlocked[(idx + 1) % unlocked.length] ?? 'squad'
      setCampTab(cs, fromCampTabId(nextTab))
      rt.play_sfx('card', 0.7, 1.05)
      cs.uiDirty = true
    }
  } else if (cs.screen === 'codex') {
    const idx = CODEX_TABS.indexOf(cs.codexTab)
    if (inp.shoulderPrevJust) {
      selectCodexTab(cs, CODEX_TABS[(idx - 1 + CODEX_TABS.length) % CODEX_TABS.length] ?? 'enemies')
    } else if (inp.shoulderNextJust) {
      selectCodexTab(cs, CODEX_TABS[(idx + 1) % CODEX_TABS.length] ?? 'enemies')
    }
  }

  // Spatial 2D D-pad / Left-Stick focus navigation across CanvasUi widgets
  const dir: GodotFocusDirection | null = inp.upJust ? 'up'
    : inp.downJust ? 'down'
    : inp.leftJust ? 'left'
    : inp.rightJust ? 'right'
    : Math.abs(inp.z) > 0.6 && Math.abs(inp.z) >= Math.abs(inp.x) ? (inp.z < 0 ? 'up' : 'down')
    : Math.abs(inp.x) > 0.6 ? (inp.x < 0 ? 'left' : 'right')
    : null
  const anyMenuJust = inp.upJust || inp.downJust || inp.leftJust || inp.rightJust

  if (dir === null) {
    menuRepeatTimer = 0
    menuLastDir = null
  } else {
    menuRepeatTimer -= dt
    const changed = dir !== menuLastDir
    if (anyMenuJust || changed || menuRepeatTimer <= 0) {
      menuLastDir = dir
      menuRepeatTimer = anyMenuJust || changed ? 0.24 : 0.11
      if (ui.moveFocus(dir)) {
        rt.play_sfx('step', 0.3, 1.35)
      }
    }
  }

  if (inp.confirmJust) {
    if (ui.activateFocused()) {
      return
    }
    // Primary button fallbacks if no widget had focus yet
    if (cs.screen === 'title') {
      if (!ui.act('cs-resume', 'press')) ui.act('cs-play', 'press')
    } else if (cs.screen === 'story') {
      launchBattle(cs)
    } else if (cs.screen === 'victory') {
      const run = cs.state.campaign.endlessRun
      if (!run || run.pendingDraft.length === 0) advanceAfterVictory(cs)
    } else if (cs.screen === 'defeat') {
      retryAfterDefeat(cs)
    } else if (cs.screen === 'world') {
      const sel = getSelectedStage(cs)
      if (isStageUnlocked(cs.state.campaign, sel.id)) {
        triggerWorldDeployFlyIn(cs, sel.id, sel.mapX, sel.mapY, () => openStory(cs, sel.index, 0))
      }
    }
  }
}

export function step_game(delta: number, inp: GodotInputSample, rt: GodotRuntimeBridge): void {
  if (!session || !webSession || !sceneState || !godotUi) return
  activeRt = rt
  const gs = session
  const cs = webSession
  const ui = godotUi

  const rawDt = Math.min(0.05, Math.max(0.001, delta))
  liveFrameMs = rawDt * 1000
  liveFps = Math.round(1 / rawDt)

  const w = Math.max(320, Math.round(inp.width))
  const h = Math.max(240, Math.round(inp.height))
  if (w !== gs.viewportW || h !== gs.viewportH) {
    gs.viewportW = w
    gs.viewportH = h
    stageCanvasStub.clientWidth = w
    stageCanvasStub.clientHeight = h
    ui.invalidate()
    cs.uiDirty = true
    cs.hudRev++
  }

  gs.animTime += rawDt
  const now = gs.animTime * 1000
  const renderDt = cs.screen === 'paused' ? 0 : rawDt

  stepControllerInput(cs, gs, ui, inp, rawDt, rt)

  // 1. Fixed simulation step & state-change tracking (mirrors Web main.ts:334-396)
  if (cs.screen !== 'paused') {
    const t0 = performance.now()
    stepGame(cs.state, rawDt)

    const curBanterId = cs.state.battle?.activeBanter?.id ?? 0
    if (curBanterId !== cs.lastBanterId) {
      cs.lastBanterId = curBanterId
      cs.uiDirty = true
      cs.hudRev++
    } else if (cs.state.battle?.activeBanter) {
      const ab = cs.state.battle.activeBanter
      if (ab.age < 0.28 || ab.duration - ab.age < 0.52) {
        cs.uiDirty = true
      }
    }

    if (cs.campToastTimer > 0) {
      cs.campToastTimer = Math.max(0, cs.campToastTimer - rawDt)
      if (cs.campToastTimer === 0) {
        cs.campToast = ''
        cs.uiDirty = true
      }
    }
    if (cs.battleTouchInfoTimer > 0) {
      cs.battleTouchInfoTimer = Math.max(0, cs.battleTouchInfoTimer - rawDt)
      if (cs.battleTouchInfoTimer === 0) {
        cs.battleTouchInfoText = ''
        cs.uiDirty = true
        cs.hudRev++
      }
    }

    if (shouldAutoSaveOnTurnBoundary(cs.turnSaveTracker, cs.state.battle)) {
      saveNow(cs)
    }

    const bPhase = cs.state.battle?.phase ?? null
    const activeUid = cs.state.battle?.activeUnitUid ?? null
    const bTurn = cs.state.battle?.turn ?? 0
    const downedCount = cs.state.battle ? cs.state.battle.units.filter(u => isUnitDowned(u)).length : 0
    const curLogId = latestBattleLogId(cs)
    if (curLogId !== cs.lastCombatLogId) {
      cs.lastCombatLogId = curLogId
      cs.uiDirty = true
      cs.hudRev++
    }

    if (bPhase !== cs.lastBattlePhase || activeUid !== cs.lastActiveUid || bTurn !== cs.lastBattleTurn || downedCount !== cs.lastDownedCount) {
      const turnOrUnitChanged = bPhase !== cs.lastBattlePhase || activeUid !== cs.lastActiveUid || bTurn !== cs.lastBattleTurn
      cs.lastBattlePhase = bPhase
      cs.lastActiveUid = activeUid
      cs.lastBattleTurn = bTurn
      cs.lastDownedCount = downedCount
      cs.lockedForecastCell = null
      cs.pendingOaMoveCell = null
      cs.inspectedTileCell = null
      cs.mobileHandOpen = false
      clearBattleHoverFeedback(cs)
      if (turnOrUnitChanged && cs.state.battle && (bPhase === 'player' || bPhase === 'deploy')) {
        syncBattleGridCursor(cs, true)
      }
      refreshBattleDiscoveryTips(cs, false)
      cs.uiDirty = true
      cs.hudRev++
    }

    if (cs.screen === 'battle' && (bPhase === 'victory' || bPhase === 'defeat')) {
      if (bPhase === 'victory' && cs.state.battle) {
        const b = cs.state.battle
        const ch = CHAPTER_BY_ID[b.stageId] ?? CHAPTERS[b.chapterIndex] ?? CHAPTERS[0]
        gs.lastMasteryEval = evaluateAndRecordBattleMastery(cs.state.campaign, b, ch)
      }
      cs.resumableBattle = null
      syncTurnBoundaryTracker(cs.turnSaveTracker, null)
      saveNow(cs)
      setScreen(cs, bPhase)
    }

    cs.lastSimMs = performance.now() - t0
  }

  // 2. Render-step animations, world map fly-in, ceremonies & forecast (mirrors Web main.ts:408-485)
  if (cs.screen === 'battle' && cs.state.battle) {
    syncBattleGridCursor(cs, false)
  }

  if (cs.screen === 'world') {
    cs.worldMapTime += renderDt
    const flyInFinished = stepDioramaCamera(cs.worldMap3DCam, renderDt)
    if (flyInFinished && cs.pendingWorldFlyIn) {
      const onDone = cs.pendingWorldFlyIn
      cs.pendingWorldFlyIn = null
      onDone()
    }
    cs.uiDirty = true
  } else if (cs.screen === 'victory' || cs.screen === 'defeat') {
    cs.resultAnimTime += renderDt
    cs.uiDirty = true
  }

  stepCeremonies(cs, renderDt)

  const activeForecast = resolveActiveForecast(cs)
  cs.scene.setForecast(activeForecast)
  const hovCell = cs.scene.getHoveredCell()
  const hovMoveSig = hovCell && cs.state.battle?.moveTiles.some(t => t.col === hovCell.col && t.row === hovCell.row)
    ? `m:${hovCell.col},${hovCell.row}`
    : ''
  const fcSig = activeForecast
    ? `${activeForecast.attackerUid}:${activeForecast.targetUid}:${activeForecast.mode}:${activeForecast.skillIndex}:${activeForecast.targetCol},${activeForecast.targetRow}:${activeForecast.pincerAssisterUid ?? ''}:${activeForecast.pincerDmg ?? 0}:${activeForecast.bondCombo?.id ?? ''}:${activeForecast.bondCombo?.bonusDmg ?? 0}:${cs.lockedForecastCell ? 1 : 0}`
    : hovMoveSig
  if (fcSig !== cs.lastForecastSig) {
    cs.lastForecastSig = fcSig
    cs.uiDirty = true
  }
  if (activeForecast) {
    const pulseTick = Math.floor(now / 90)
    if (pulseTick !== cs.forecastPulseTick) {
      cs.forecastPulseTick = pulseTick
      cs.uiDirty = true
    }
  }
  if (getVisibleTutorialScreen(cs) !== null && !prefersReducedMotion(cs)) {
    const tutTick = Math.floor(now / 70)
    if (tutTick !== cs.tutorialPulseTick) {
      cs.tutorialPulseTick = tutTick
      cs.uiDirty = true
    }
  }

  // 3. Update 3D Godot scene & camera matrix FIRST so 2D world-projected HUD uses exact current-frame VP matrix
  syncGodotSessionFromWeb(cs, gs)
  updateGodotScene(gs, sceneState, rt, renderDt)
  cs.audio.update(cs.state, renderDt, cs.screen === 'battle')

  const b = cs.state.battle
  const cameraMoving = cs.scene.isCameraAnimating()
  if (cs.screen === 'battle') {
    const compassSig = Math.round(cs.scene.getCameraYawActual() * 120)
    if (compassSig !== cs.lastCompassSig) {
      cs.lastCompassSig = compassSig
      cs.uiDirty = true
    }
  }
  const animatingHud = Boolean(
    b && (
      cameraMoving ||
      cs.hoveredTurnUnitUid !== null ||
      b.floatingNumbers.length > 0 ||
      b.bannerTimer > 0 ||
      b.objectiveIntroTimer > 0 ||
      b.shake > 0 ||
      b.units.some(u => u.path.length > 0)
    )
  )
  const hudKey = cs.screen === 'battle'
    ? `b:${cs.hudRev}:${cs.hoveredTurnUnitUid ?? ''}:${animatingHud ? Math.floor(now / 33) : 0}:${cs.scene.getHoveredCell()?.col ?? -1},${cs.scene.getHoveredCell()?.row ?? -1}`
    : `s:${cs.screen}`
  ui.setUnderlay(cs.screen === 'battle' ? (g, ctx) => paintHud(cs, g, ctx) : null, hudKey)

  const uiPerfBucket = Math.floor(now / 1000)
  if ((cs.screen === 'battle' || cs.showPerfPanel) && uiPerfBucket !== cs.perfUiTick) {
    cs.perfUiTick = uiPerfBucket
    cs.uiDirty = true
  }

  stepSceneTransition(cs, rawDt)
  const rendered = ui.sync(cs.buildUiTree, {
    width: w,
    height: h,
    dirty: cs.uiDirty,
    dt: rawDt
  })
  if (rendered) {
    cs.uiDirty = false
  }
}

export function on_pause(rt: GodotRuntimeBridge): void {
  if (!webSession || !session) return
  activeRt = rt
  const cs = webSession
  if (cs.screen === 'battle' || cs.screen === 'paused') {
    togglePauseScreen(cs)
    rt.play_sfx('card', 0.7, cs.screen === 'paused' ? 0.9 : 1.1)
  } else if (cs.screen === 'codex') {
    closeCodex(cs)
  } else if (cs.screen === 'camp' || cs.screen === 'story') {
    openWorldMap(cs)
  }
  syncGodotSessionFromWeb(cs, session)
}

export function on_back(rt: GodotRuntimeBridge): void {
  if (!webSession || !session || !godotUi) return
  activeRt = rt
  const cs = webSession
  const tutScreen = getVisibleTutorialScreen(cs)
  if (tutScreen !== null) {
    if (!retreatGuidedTutorial(cs)) {
      advanceGuidedTutorial(cs, tutScreen)
    }
    syncGodotSessionFromWeb(cs, session)
    return
  }
  if (cs.screen === 'battle' && cs.state.battle) {
    handleBattleCancelAction(cs, true, () => setScreen(cs, 'paused'))
    syncGodotSessionFromWeb(cs, session)
    return
  }
  godotUi.onBack()
  syncGodotSessionFromWeb(cs, session)
}

export function on_pointer(
  kind: string,
  px: number,
  py: number,
  dx: number,
  dy: number,
  button: number,
  rt: GodotRuntimeBridge
): void {
  if (!session || !webSession || !sceneState || !godotUi) return
  activeRt = rt
  const gs = session
  const cs = webSession
  const ui = godotUi

  if (kind === 'context') {
    on_back(rt)
    return
  }

  // Let Web CanvasUi widgets, scroll containers, and modals handle pointer first
  const consumedByUi = ui.handlePointer(kind, px, py, dx, dy, button)
  if (consumedByUi) {
    if (kind === 'down') {
      pointerLeftDown = false
      pointerLeftDragged = false
    }
    drainSoundEvents(cs.state, rt)
    syncGodotSessionFromWeb(cs, gs)
    return
  }

  // Open 3D viewport interactions (World Map & Battle board)
  if (cs.screen === 'world') {
    if (kind === 'down' && button === 1) {
      pointerLeftDown = true
      pointerLeftDragged = false
    } else if (kind === 'drag') {
      pointerLeftDragged = true
      if (button === 2 || button === 3) {
        rotateDioramaCamera(cs.worldMap3DCam, dx * 0.0065, dy * 0.005)
      } else {
        panDioramaCamera(cs.worldMap3DCam, dx, dy, gs.viewportW, gs.viewportH)
      }
      cs.uiDirty = true
    } else if (kind === 'wheel') {
      zoomDioramaCamera(cs.worldMap3DCam, dy > 0 ? 1.12 : 0.89)
      cs.uiDirty = true
    } else if (kind === 'up' && button === 1) {
      const wasDrag = pointerLeftDragged
      pointerLeftDown = false
      pointerLeftDragged = false
      if (!wasDrag && pointerLeftDown === false) {
        dismissWorldMapInspector(cs)
      }
    }
    syncGodotSessionFromWeb(cs, gs)
    return
  }

  if (cs.screen === 'battle' && cs.state.battle) {
    const b = cs.state.battle
    if (kind === 'hover' || kind === 'move') {
      const hit = pickCellAt(sceneState, b, px, py, gs.viewportW, gs.viewportH)
      cs.scene.setHoveredCell(hit)
      if (b.facingPicker && b.phase === 'player') {
        const fp = pickFacingPickerAt(sceneState, b, px, py, gs.viewportW, gs.viewportH)
        if (fp && fp !== 'confirm') {
          previewWaitFacing(cs.state, fp)
          cs.uiDirty = true
          cs.hudRev++
        }
      }
    } else if (kind === 'down' && button === 1) {
      pointerLeftDown = true
      pointerLeftDragged = false
    } else if (kind === 'drag') {
      pointerLeftDragged = true
      cs.scene.rotateCamera(-dx * 0.008)
      cs.scene.tiltCamera(dy * 0.005)
      cs.uiDirty = true
      cs.hudRev++
    } else if (kind === 'wheel') {
      cs.scene.zoomCamera(dy > 0 ? 0.90 : 1.11)
      cs.uiDirty = true
      cs.hudRev++
    } else if (kind === 'up' && button === 1) {
      const wasDrag = pointerLeftDragged
      pointerLeftDown = false
      pointerLeftDragged = false
      if (!wasDrag) {
        const tutScreen = getVisibleTutorialScreen(cs)
        if (tutScreen !== null) {
          advanceGuidedTutorial(cs, tutScreen)
        } else if (b.facingPicker && b.phase === 'player') {
          const fp = pickFacingPickerAt(sceneState, b, px, py, gs.viewportW, gs.viewportH)
          if (fp === 'confirm') {
            commitWaitFacing(cs)
          } else if (fp) {
            previewWaitFacing(cs.state, fp)
            commitWaitFacing(cs)
          }
        } else {
          const hit = pickCellAt(sceneState, b, px, py, gs.viewportW, gs.viewportH)
          if (hit) {
            cs.scene.setHoveredCell(hit)
            confirmBoardTile(cs, hit.col, hit.row)
          }
        }
      }
    } else if (kind === 'tap') {
      const hit = pickCellAt(sceneState, b, px, py, gs.viewportW, gs.viewportH)
      if (hit) {
        cs.scene.setHoveredCell(hit)
        confirmBoardTile(cs, hit.col, hit.row)
      }
    }
    drainSoundEvents(cs.state, rt)
    syncGodotSessionFromWeb(cs, gs)
  }
}

export function on_action(id: string, rt: GodotRuntimeBridge): void {
  if (!session || !webSession || !godotUi) return
  activeRt = rt
  const gs = session
  const cs = webSession
  const ui = godotUi
  const camp = cs.state.campaign

  // 1. Direct Web Crownshard widget IDs (e.g. 'cs-play', 'cs-story-go', 'sk-0', 'cs-buy-recruit')
  if (ui.act(id, 'press')) {
    drainSoundEvents(cs.state, rt)
    syncGodotSessionFromWeb(cs, gs)
    return
  }

  // 2. Programmatic & walkthrough action shortcuts
  if (id === 'tips:skip-all') {
    skipAllTipsNow(cs)
  } else if (id === 'title:play') {
    startCampaign(cs, false)
  } else if (id === 'title:story') {
    openStory(cs, cs.pendingChapter, 0)
  } else if (id === 'story:launch') {
    launchBattle(cs)
  } else if (id === 'title:resume') {
    resumeSavedBattle(cs)
  } else if (id === 'title:abandon') {
    discardResumableBattle(cs, 'Abandoned saved battle.')
  } else if (id === 'nav:title') {
    setScreen(cs, 'title')
  } else if (id === 'nav:world' || id === 'result:world') {
    openWorldMap(cs, getNextRecommendedStage(camp).id)
  } else if (id === 'nav:camp') {
    openCamp(cs, cs.campTab)
  } else if (id === 'nav:codex') {
    openCodex(cs)
  } else if (id === 'codex:close') {
    closeCodex(cs)
  } else if (id.startsWith('codex:tab:')) {
    const tab = id.slice('codex:tab:'.length)
    if (tab === 'enemies' || tab === 'heroes' || tab === 'gear') {
      selectCodexTab(cs, tab)
    }
  } else if (id === 'world:prev' || id === 'world:next') {
    const cur = Math.max(0, PLAYABLE_CHAPTERS.findIndex(c => c.index === cs.pendingChapter))
    const delta = id === 'world:next' ? 1 : -1
    const nextCh = PLAYABLE_CHAPTERS[(cur + delta + PLAYABLE_CHAPTERS.length) % PLAYABLE_CHAPTERS.length] ?? CHAPTERS[0]
    camp.selectedStageId = nextCh.id
    cs.pendingChapter = nextCh.index
    cs.worldMapInspectorOpen = true
    focusWorldMapOn(cs, nextCh)
    cs.uiDirty = true
  } else if (id.startsWith('world:pick:')) {
    const idx = Number.parseInt(id.slice('world:pick:'.length), 10)
    const nextCh = Number.isFinite(idx) ? CHAPTERS[idx] : undefined
    if (nextCh) {
      camp.selectedStageId = nextCh.id
      cs.pendingChapter = nextCh.index
      cs.worldMapInspectorOpen = true
      focusWorldMapOn(cs, nextCh)
      cs.uiDirty = true
    }
  } else if (id === 'world:tier') {
    const ch = CHAPTERS[cs.pendingChapter] ?? CHAPTERS[0]
    const allowed = getAllowedChallengeTiers(camp, ch.id)
    const curPref = cs.stageChallengePrefs.get(ch.id)
    const curTier = curPref ? curPref.tier : 'normal'
    const nextTier = allowed[(allowed.indexOf(curTier) + 1) % allowed.length] ?? 'normal'
    cs.stageChallengePrefs.set(ch.id, { tier: nextTier, mutators: curPref ? curPref.mutators : [] })
    cs.uiDirty = true
  } else if (id === 'world:launch') {
    const ch = CHAPTERS[cs.pendingChapter] ?? CHAPTERS[0]
    camp.selectedStageId = ch.id
    launchBattle(cs)
  } else if (id.startsWith('camp:tab:')) {
    const tabId = CAMP_TAB_LOOKUP.get(id.slice('camp:tab:'.length))
    if (tabId) {
      const nextCampTab: CampTab = fromCampTabId(tabId)
      if (cs.screen !== 'camp') openCamp(cs, nextCampTab)
      else setCampTab(cs, nextCampTab)
      cs.uiDirty = true
    }
  } else if (id.startsWith('squad:select:') || id.startsWith('armory:hero:')) {
    const uid = id.slice(id.indexOf(':', id.indexOf(':') + 1) + 1)
    camp.selectedCampHeroUid = uid
    cs.uiDirty = true
  } else if (id.startsWith('squad:toggle:')) {
    const uid = id.slice('squad:toggle:'.length)
    camp.selectedCampHeroUid = uid
    toggleSquadMember(cs.state, uid)
    saveNow(cs)
    cs.uiDirty = true
  } else if (id.startsWith('squad:merge:')) {
    const uid = id.slice('squad:merge:'.length)
    if (mergeHero(cs.state, uid)) {
      saveNow(cs)
      showToast(cs, 'Hero Ascended to higher Star Tier!')
    }
  } else if (id === 'armory:auto') {
    const hero = getHeroByUid(camp, camp.selectedCampHeroUid) ?? camp.heroes[0]
    if (hero) runBestFit(cs, hero.uid)
  } else if (id.startsWith('armory:slot:')) {
    const sl = id.slice('armory:slot:'.length)
    if (sl === 'all' || sl === 'weapon' || sl === 'armor' || sl === 'relic') {
      cs.armorySlotFilter = sl
      cs.uiDirty = true
    }
  } else if (id.startsWith('armory:equip:')) {
    const eqUid = id.slice('armory:equip:'.length)
    const hero = getHeroByUid(camp, camp.selectedCampHeroUid) ?? camp.heroes[0]
    if (hero) {
      const slot: EquipSlot | null = hero.weaponUid === eqUid ? 'weapon'
        : hero.armorUid === eqUid ? 'armor'
        : hero.relicUid === eqUid ? 'relic'
        : null
      if (slot) unequipItem(cs.state, hero.uid, slot)
      else equipItem(cs.state, hero.uid, eqUid)
      saveNow(cs)
      cs.uiDirty = true
    }
  } else if (id.startsWith('armory:temper:')) {
    const eqUid = id.slice('armory:temper:'.length)
    const res = upgradeEquipWithGold(cs.state, eqUid)
    if (res) {
      saveNow(cs)
      showToast(cs, `Tempered ${res.displayName}!`)
    }
  } else if (id === 'deck:auto') {
    autoBuildTacticDeck(cs.state)
    saveNow(cs)
    showToast(cs, 'Built optimal Tactic Deck!')
  } else if (id.startsWith('deck:toggle:')) {
    toggleTacticInDeck(cs.state, id.slice('deck:toggle:'.length))
    saveNow(cs)
    cs.uiDirty = true
  } else if (id.startsWith('packs:buy:')) {
    const packId = PACK_ID_LOOKUP.get(id.slice('packs:buy:'.length))
    if (packId) {
      const revealed = buyPack(cs.state, packId)
      if (revealed && revealed.length > 0) {
        gs.lastPackReveal = revealed
        saveNow(cs)
        startPackCeremony(cs, packId, revealed)
      }
    }
  } else if (id === 'forge:salvage') {
    const res = bulkSalvageCommonDupes(cs.state)
    saveNow(cs)
    showToast(
      cs,
      res.salvagedCount > 0
        ? `Salvaged ${res.salvagedCount} duplicates for +${res.totalGold} Gold & +${res.totalDust} Dust!`
        : 'No extra common duplicates to salvage.'
    )
  } else if (id.startsWith('forge:hero:')) {
    const hId = HERO_CLASS_LOOKUP.get(id.slice('forge:hero:'.length))
    if (hId && craftHero(cs.state, hId)) {
      saveNow(cs)
      showToast(cs, 'Recruited Hero at the Relic Forge!')
    }
  } else if (id.startsWith('forge:equip:')) {
    if (craftEquipment(cs.state, id.slice('forge:equip:'.length))) {
      saveNow(cs)
      showToast(cs, 'Forged new Relic Gear!')
    }
  } else if (id === 'battle:confirm-deploy') {
    confirmDeployAndStart(cs)
  } else if (id === 'battle:mode:move' && cs.state.battle) {
    const b = cs.state.battle
    if (b.armedSkillIndex !== null) armSkill(cs.state, b.armedSkillIndex)
    if (b.armedTacticUid !== null) armTacticCard(cs.state, b.armedTacticUid)
    cs.uiDirty = true
    cs.hudRev++
  } else if (id.startsWith('battle:skill:') && cs.state.battle) {
    const skIdx = Number.parseInt(id.slice('battle:skill:'.length), 10)
    if (Number.isFinite(skIdx)) {
      armSkill(cs.state, skIdx)
      const b = cs.state.battle
      if (b.armedSkillIndex !== null && b.targetTiles.length > 0 && b.targetTiles[0]) {
        cycleBattleGridCursor(cs, 1, 'gamepad')
      }
      cs.uiDirty = true
      cs.hudRev++
    }
  } else if (id.startsWith('battle:tactic:') && cs.state.battle) {
    armTacticCard(cs.state, id.slice('battle:tactic:'.length))
    cs.uiDirty = true
    cs.hudRev++
  } else if (id === 'battle:undo') {
    performUndoMove(cs)
  } else if (id === 'battle:end-turn') {
    endBattleTurn(cs)
  } else if (id === 'battle:speed') {
    handleToggleBattleSpeed(cs)
  } else if (id === 'battle:auto') {
    handleToggleAutoBattle(cs)
  } else if (id === 'battle:pause') {
    setScreen(cs, 'paused')
  } else if (id === 'pause:resume') {
    setScreen(cs, 'battle')
  } else if (id === 'pause:retry' || id === 'result:retry') {
    retryAfterDefeat(cs)
  } else if (id === 'pause:retreat') {
    retreatFromBattle(cs)
  } else if (id === 'result:continue') {
    advanceAfterVictory(cs)
  }

  // If a transition wipe was started by programmatic action, allow immediate sync when needed
  drainSoundEvents(cs.state, activeRt)
  syncGodotSessionFromWeb(cs, gs)
}

export function build_ui(vp: GodotViewportSize, _rt: GodotRuntimeBridge): null {
  if (!session || !webSession || !godotUi) return null
  const w = Math.max(320, Math.round(vp.x))
  const h = Math.max(240, Math.round(vp.y))
  if (w !== session.viewportW || h !== session.viewportH) {
    session.viewportW = w
    session.viewportH = h
    stageCanvasStub.clientWidth = w
    stageCanvasStub.clientHeight = h
    godotUi.invalidate()
    webSession.uiDirty = true
    webSession.hudRev++
  }
  return null
}
