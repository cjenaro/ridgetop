import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { composeGlslSources, transpileGlslShader } from '../packages/ridgetop/framework/glsl-transpile.ts'
import type { LowPolyRenderer, RenderStats } from '../packages/ridgetop/framework/index.ts'
import {
  BATTLE_WEATHER_BACKDROP_GLSL,
  BATTLE_WEATHER_POST_GLSL,
  WORLD_MAP_BACKDROP_GLSL,
  WORLD_MAP_WATER_POST_GLSL
} from '../examples/crownshard/crownshard/atmosphere-shaders.ts'
import {
  CAMP_BACKDROP_GLSL,
  CAMP_COMMON_GLSL,
  CAMP_POST_GLSL
} from '../examples/crownshard/crownshard/camp-shaders.ts'
import { createCrownshardDecisionAgent } from '../examples/crownshard/crownshard/decision-agent.ts'
import { installDebugBridge } from '../examples/crownshard/crownshard/app/debug-bridge.ts'
import { advanceGuidedTutorial, setScreen, stepSceneTransition } from '../examples/crownshard/crownshard/app/session.ts'
import type { CrownshardSession } from '../examples/crownshard/crownshard/app/session.ts'
import { checkDiscoveryTipForWorldMap } from '../examples/crownshard/crownshard/discovery-tips.ts'
import { createCrownshardScene } from '../examples/crownshard/crownshard/scene.ts'
import { confirmDeployment, createInitialState, startChapterBattle } from '../examples/crownshard/crownshard/simulation.ts'
import { createWorldMap3DCamera } from '../examples/crownshard/crownshard/world-map-3d.ts'

function assertNoReversedConstantSmoothstep(code: string, label: string) {
  const re = /\bsmoothstep\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const edge0 = Number(match[1])
    const edge1 = Number(match[2])
    assert.ok(
      edge0 < edge1,
      `${label}: smoothstep(${match[1]}, ${match[2]}, ...) has edge0 >= edge1 (undefined in GLSL ES 3.00 / WGSL)`
    )
  }
}

test('Crownshard shaders have no reversed constant smoothstep(edge0 >= edge1) in GLSL or transpiled WGSL', () => {
  const cases: readonly { label: string; sources: string | readonly string[]; mode: 'backdrop' | 'post' }[] = [
    { label: 'camp-backdrop', sources: [CAMP_COMMON_GLSL, CAMP_BACKDROP_GLSL], mode: 'backdrop' },
    { label: 'camp-post', sources: CAMP_POST_GLSL, mode: 'post' },
    { label: 'battle-weather-backdrop', sources: [CAMP_COMMON_GLSL, BATTLE_WEATHER_BACKDROP_GLSL], mode: 'backdrop' },
    { label: 'battle-weather-post', sources: [CAMP_COMMON_GLSL, BATTLE_WEATHER_POST_GLSL], mode: 'post' },
    { label: 'worldmap-backdrop', sources: [CAMP_COMMON_GLSL, WORLD_MAP_BACKDROP_GLSL], mode: 'backdrop' },
    { label: 'worldmap-water-post', sources: [CAMP_COMMON_GLSL, WORLD_MAP_WATER_POST_GLSL], mode: 'post' }
  ]

  for (const c of cases) {
    const raw = typeof c.sources === 'string' ? c.sources : c.sources.join('\n')
    assertNoReversedConstantSmoothstep(raw, `${c.label} (GLSL)`)
    const composed = composeGlslSources(c.sources)
    const wgsl = transpileGlslShader(composed, 'wgsl', { mode: c.mode })
    assertNoReversedConstantSmoothstep(wgsl.code, `${c.label} (WGSL)`)
    const glsl = transpileGlslShader(composed, 'glsl', { mode: c.mode })
    assertNoReversedConstantSmoothstep(glsl.fragment, `${c.label} (transpiled GLSL)`)
  }
})

test('createCrownshardScene works cleanly on headless mock renderers without setBackdrop/setPostProcess', () => {
  const emptyStats = {
    drawCalls: 0,
    triangles: 0,
    instances: 0,
    uploadBytes: 0
  } as unknown as RenderStats
  const mockRenderer = {
    name: 'Canvas 2D' as const,
    canvas: { clientWidth: 960, clientHeight: 540, width: 960, height: 540 } as unknown as HTMLCanvasElement,
    gpuInfo: 'headless-mock',
    setLighting() {},
    render() { return emptyStats },
    release() {},
    dispose() {}
  } as unknown as LowPolyRenderer

  const scene = createCrownshardScene(mockRenderer)
  const state = createInitialState(1337)

  // Camp render (calls applyCampLightingOnce)
  assert.doesNotThrow(() => scene.render(state, 0.016, 960, 540))

  // World Map 3D render (calls applyWorldMapLightingOnce)
  const wmCam = createWorldMap3DCamera()
  assert.doesNotThrow(() => scene.renderWorldMap3D(state, wmCam, {
    dt: 0.016,
    width: 960,
    height: 540,
    time: 1.0,
    selectedStageId: 'border_watch',
    clearedIds: new Set(),
    unlockedIds: new Set(['border_watch'])
  }))

  // Battle render (calls applyBattleLightingOnce)
  startChapterBattle(state, 0, 0, { deployPhase: true })
  assert.doesNotThrow(() => scene.render(state, 0.016, 960, 540))

  // Dispose (clears backdrop/post-process)
  assert.doesNotThrow(() => scene.dispose())
})

test('Decision Agent with live state getter observes and plays after campaign reset', () => {
  let state = createInitialState(100)
  let screen = 'title'

  const agent = createCrownshardDecisionAgent({
    get state() {
      return state
    },
    getScreen() {
      return screen
    },
    enterBattle() {
      startChapterBattle(state, 0, 0, { deployPhase: true })
      screen = 'battle'
    },
    confirmDeployment() {
      return confirmDeployment(state)
    },
    onActed() {}
  })

  // Simulate startCampaign(true) reassigning state to a brand-new GameState
  state = createInitialState(202)
  screen = 'title'

  agent.ensurePlayable?.()
  assert.equal(screen, 'battle')
  assert.ok(state.battle, 'New state should have an active battle')
  assert.equal(state.battle.phase, 'player', 'Deployment should be confirmed on the new state')

  const obs = agent.observe()
  assert.ok(obs, 'Agent should return an observation')
  assert.equal(obs.ready, true, 'Agent should observe live battle on the reset GameState')
  assert.ok(obs.options.length > 0, 'Agent should expose legal tactical options')
})

test('main.ts regression guards: pause simulation, live decision-agent getter, WebGL/WebGPU snapshot, drag cleanup', () => {
  const mainSrc = readFileSync(new URL('../examples/crownshard/crownshard/main.ts', import.meta.url), 'utf8')
  const sessionSrc = readFileSync(new URL('../examples/crownshard/crownshard/app/session.ts', import.meta.url), 'utf8')
  const inputSrc = readFileSync(new URL('../examples/crownshard/crownshard/app/input.ts', import.meta.url), 'utf8')

  // 1. Pause menu stops stepGame and Victory/Defeat transition is outside phase-diff gate
  assert.match(mainSrc, /update\(dt\)\s*\{\s*if\s*\(s\.screen\s*===\s*'paused'\)\s*\{[\s\S]*?return\s*\}/)
  assert.match(mainSrc, /if\s*\(s\.screen\s*===\s*'battle'\s*&&\s*\(bPhase\s*===\s*'victory'\s*\|\|\s*bPhase\s*===\s*'defeat'\)\)/)

  // 2. Decision agent uses a live getter for state
  assert.match(mainSrc, /createCrownshardDecisionAgent\(\{\s*get state\(\)\s*\{\s*return s\.state\s*\}/)

  // 3. captureStageSnapshot re-renders synchronously for non-Canvas 2D backends + primes before mutations
  assert.match(sessionSrc, /if\s*\(s\.renderer\.name\s*!==\s*'Canvas 2D'\)\s*\{\s*renderCurrentStage\(/)
  assert.match(sessionSrc, /export function primeTransitionSnapshot\(s: CrownshardSession, next: Screen\)/)

  // 4. Camera drag release guards: setPointerCapture, buttons === 0, lostpointercapture, window pointerup & blur
  assert.match(inputSrc, /s\.uiCanvas\.setPointerCapture\?\.\(event\.pointerId\)/)
  assert.match(inputSrc, /event\.pointerType\s*===\s*'mouse'\s*&&\s*event\.buttons\s*===\s*0/)
  assert.match(inputSrc, /s\.uiCanvas\.addEventListener\('lostpointercapture'/)
  assert.match(inputSrc, /window\.addEventListener\('pointerup'/)
  assert.match(inputSrc, /window\.addEventListener\('blur'/)

  // 5. Scene transition uses rawDt (not pause-zeroed renderDt) so retreating from Pause completes
  assert.match(mainSrc, /stepSceneTransition\(s,\s*rawDt\)/)
})

test('stepSceneTransition completes wipe from paused to camp when stepped with rawDt (ridgetop-d7f)', () => {
  const state = createInitialState(777)
  let clearedTransitions = 0
  let overlayKey = 'none'
  const session = {
    state,
    screen: 'paused',
    campTab: 'squad',
    focusMode: false,
    turnTimelineExpanded: false,
    pendingOaMoveCell: null,
    inspectedTileCell: null,
    battleTouchInfoText: '',
    battleTouchInfoTimer: 0,
    gamepadScreenGuardFrames: 0,
    lockedForecastCell: null,
    mobileHandOpen: false,
    combatLogOpen: false,
    weatherInspectorOpen: false,
    battleToolsOpen: false,
    combatLogScroll: 0,
    packAnim: null,
    fanfare: null,
    pendingWorldFlyIn: null,
    worldMap3DCam: { flyIn: null },
    worldMapDrag: null,
    worldMapTouches: new Map(),
    worldMapPinch: null,
    resultAnimTime: 0,
    hoveredTurnUnitUid: null,
    hoveredTurnSlotIdx: -1,
    hoveredActionKind: null,
    uiDirty: false,
    hudRev: 0,
    primedTransitionSnapshot: null,
    sceneTransition: null,
    renderer: { name: 'Canvas 2D', canvas: { clientWidth: 960, clientHeight: 540, width: 0, height: 0 } },
    scene: {
      setGridCursor() {},
      setCampFraming() {},
      setForecast() {},
      setSpotlightUnit() {},
      setHoveredCell() {},
      setHoverPreview() {},
      setInspectedEnemyUid() {},
      setSelectedTile() {},
      clearArmoryHover() {}
    },
    audio: {
      setMusicMode() {}
    },
    ui: {
      clearTransitions() { clearedTransitions++ },
      setOverlay(_fn: unknown, key: string) { overlayKey = key }
    }
  } as unknown as CrownshardSession

  // Retreat from Pause triggers a 'wipe' transition while s.screen is still 'paused'
  setScreen(session, 'camp')
  assert.equal(session.screen, 'paused')
  assert.ok(session.sceneTransition, 'Expected wipe transition to start from paused -> camp')
  assert.equal(session.sceneTransition.kind, 'wipe')
  assert.equal(session.sceneTransition.pendingScreen, 'camp')

  // Stepping with dt=0 (the old renderDt bug) makes zero progress
  stepSceneTransition(session, 0)
  assert.equal(session.screen, 'paused')
  assert.equal(session.sceneTransition?.spring.value, 0)

  // Stepping with positive rawDt advances cover -> commits 'camp' -> reveals -> finishes
  for (let i = 0; i < 60 && session.sceneTransition !== null; i++) {
    stepSceneTransition(session, 1 / 60)
  }
  assert.equal(session.screen, 'camp', 'Wipe transition must commit camp screen when stepped with rawDt')
  assert.equal(session.sceneTransition, null, 'Wipe transition must complete and clear')
  assert.equal(clearedTransitions, 1)
  assert.equal(overlayKey, 'none')
})

test('debug-bridge getState exposes tutorialStepIndex, activeGuidedTipId, and worldFlyInActive (ridgetop-1oz)', () => {
  const state = createInitialState(888)
  let capturedGetState: (() => Record<string, unknown>) | null = null

  const session = {
    state,
    screen: 'world',
    campTab: 'squad',
    activeWorldInspectorTab: 'overview',
    selectedWorldEventId: null,
    weatherInspectorOpen: false,
    packAnim: null,
    fanfare: null,
    resultAnimTime: 0,
    hoveredTurnUnitUid: null,
    hoveredArmoryEquipUid: null,
    inspectedArmoryEquipUid: null,
    armoryCompatibleFilter: false,
    codexTab: 'heroes',
    resumableBattle: null,
    dangerZoneOn: false,
    mobileHandOpen: false,
    mobileCampCollapsed: false,
    focusMode: false,
    combatLogOpen: false,
    turnTimelineExpanded: false,
    showPerfPanel: false,
    tutorialTipId: null,
    tutorialStepIndex: 0,
    pendingWorldFlyIn: null as (() => void) | null,
    uiDirty: false,
    hudRev: 0,
    page: { storage: { getItem: () => null, setItem() {}, removeItem() {} } },
    renderer: { name: 'Canvas 2D', canvas: { clientWidth: 960, clientHeight: 540 } },
    perf: { snapshot: () => ({ fps: 60 }) },
    perfLogger: { getHistory: () => [] },
    modalityTracker: { getModality: () => 'mouse' },
    scene: { getCameraZoom: () => 1, getCameraYaw: () => 0 },
    gridCursor: { active: false, col: 0, row: 0, inputMode: 'mouse' },
    ui: {
      dirty: false,
      exposeGlobal(opts: { getState: () => Record<string, unknown> }) {
        capturedGetState = opts.getState
      },
      sync() { return false }
    }
  } as unknown as CrownshardSession

  installDebugBridge(session)
  assert.ok(capturedGetState, 'installDebugBridge must register getState')
  const readState = capturedGetState as () => Record<string, unknown>

  // Trigger a multi-step guided tutorial tip on the World Map
  const tip = checkDiscoveryTipForWorldMap(state.campaign, { selectedStageId: 'border_watch', hasWorldEvent: false })
  assert.ok(tip, 'Expected world map guided tutorial tip to trigger')

  const st0 = readState()
  assert.equal(st0.activeGuidedTipId, tip.id)
  assert.equal(st0.tutorialStepIndex, 0)
  assert.equal(st0.worldFlyInActive, false)

  // Advancing guided tutorial changes tutorialStepIndex (or dismisses on last step)
  assert.equal(advanceGuidedTutorial(session, 'world_map'), true)
  const st1 = readState()
  assert.ok(
    st1.tutorialStepIndex !== st0.tutorialStepIndex || st1.activeGuidedTipId !== st0.activeGuidedTipId,
    'Advancing guided tutorial must change tutorialStepIndex or activeGuidedTipId in ui.state()'
  )

  // Setting pendingWorldFlyIn flips worldFlyInActive immediately
  session.pendingWorldFlyIn = () => {}
  assert.equal(readState().worldFlyInActive, true)
  session.pendingWorldFlyIn = null
  assert.equal(readState().worldFlyInActive, false)
})
