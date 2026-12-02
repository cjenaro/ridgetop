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
})
