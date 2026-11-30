import assert from 'node:assert/strict'
import test from 'node:test'
import type { Color, LowPolyRenderer, ProceduralShader, RenderStats } from 'ridgetop'
import { createCrownshardCampShaders } from '../examples/crownshard/crownshard/camp-shaders.ts'
import { createCrownshardBattleShaders, createCrownshardWorldMapShaders } from '../examples/crownshard/crownshard/atmosphere-shaders.ts'
import { createCrownshardScene } from '../examples/crownshard/crownshard/scene.ts'
import { createInitialState, startStageBattle } from '../examples/crownshard/crownshard/simulation.ts'
import { createWorldMap3DCamera } from '../examples/crownshard/crownshard/world-map-3d.ts'

function firstShader(s: ProceduralShader | readonly ProceduralShader[] | null): ProceduralShader | null {
  if (!s) return null
  return 'label' in s ? s : (s[0] ?? null)
}

test('Crownshard camp backdrop & post shaders transpile cleanly to GLSL, WGSL, and Godot .gdshader', () => {
  const shaders = createCrownshardCampShaders()
  try {
    assert.equal(shaders.backdrop.resolutionScale, 0.5)
    assert.equal(shaders.backdrop.fps, 30)
    assert.equal(shaders.post.mode, 'post')

    for (const target of ['glsl', 'wgsl', 'gdshader'] as const) {
      const b = shaders.backdrop.compile(target)
      const p = shaders.post.compile(target)
      assert.ok(b.code.length > 200, `backdrop compiled for ${target}`)
      assert.ok(p.code.length > 100, `post compiled for ${target}`)
    }

    const bWgsl = shaders.backdrop.compile('wgsl').code
    assert.ok(bWgsl.includes('uCampShift: vec4f,'))
    assert.ok(bWgsl.includes('uFirePulse: vec4f,'))
    assert.ok(bWgsl.includes('uArmoryDim: vec4f,'))
    assert.ok(bWgsl.includes('vec2f(0.5)'), 'promotes fract(p * 42.0) - 0.5 to vec2f(0.5) in WGSL')

    const pWgsl = shaders.post.compile('wgsl').code
    assert.ok(pWgsl.includes('rt_sample_scene('), 'samples scene via textureSampleLevel helper')
    assert.ok(pWgsl.includes('vec2f(0.5)'), 'promotes uv - 0.5 to vec2f(0.5) in WGSL')

    const pGd = shaders.post.compile('gdshader').code
    assert.ok(pGd.includes('hint_screen_texture'))
    assert.ok(pGd.includes('rt_sample_scene('))
  } finally {
    shaders.dispose()
  }
})

test('Crownshard scene switches shaders across Camp, Battle Weather, and World Map Water and disposes cleanly', () => {
  const stateRef: {
    backdrop: ProceduralShader | null
    post: ProceduralShader | readonly ProceduralShader[] | null
  } = { backdrop: null, post: null }
  const stats: RenderStats = { drawCalls: 1, triangles: 12, instances: 1, uploadBytes: 0, culledBatches: 0 }
  const fakeRenderer = {
    name: 'Canvas 2D' as const,
    canvas: { width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 } as HTMLCanvasElement,
    setLighting() {},
    setBackdrop(shader: ProceduralShader | null) { stateRef.backdrop = shader },
    setPostProcess(shaders: ProceduralShader | readonly ProceduralShader[] | null) { stateRef.post = shaders },
    release() {},
    releaseMesh() {},
    dispose() {},
    render(_m: unknown, _b: Iterable<{ count: number }>, _c?: Color) { return stats }
  } satisfies LowPolyRenderer

  const scene = createCrownshardScene(fakeRenderer)
  const state = createInitialState(1337)
  scene.setCampFraming('camp')
  scene.render(state, 0.05, 1280, 720)

  assert.ok(stateRef.backdrop !== null, 'sets procedural backdrop shader in Camp')
  assert.ok(stateRef.post !== null, 'sets hearthside post-process shader in Camp')
  const campBackdrop: ProceduralShader = stateRef.backdrop
  const campPost: ProceduralShader = Array.isArray(stateRef.post) ? stateRef.post[0] : stateRef.post
  assert.equal(campBackdrop.getUniform('uArmoryDim'), 0)

  // Switching to Armory updates uArmoryDim to 1
  scene.setCampFraming('armory')
  scene.render(state, 0.05, 1280, 720)
  assert.equal(campBackdrop.getUniform('uArmoryDim'), 1)

  // Entering Battle switches to battle weather shaders (null post on clear, weather post on rain)
  startStageBattle(state, 'c1_1', 0, { weather: 'clear', timeOfDay: 'day' })
  scene.render(state, 0.05, 1280, 720)
  assert.equal(stateRef.backdrop?.label, 'crownshard-battle-sky', 'sets battle sky backdrop')
  assert.equal(stateRef.post, null, 'skips battle weather post-process on clear weather')

  startStageBattle(state, 'c1_1', 0, { weather: 'rain', timeOfDay: 'dusk' })
  scene.render(state, 0.05, 1280, 720)
  assert.equal(firstShader(stateRef.post)?.label, 'crownshard-battle-weather-post', 'activates weather post-process on rain')

  // World Map activates maritime backdrop + river/ocean water caustic post-process
  scene.renderWorldMap3D(
    state,
    createWorldMap3DCamera(),
    {
      width: 1280,
      height: 720,
      dt: 0.05,
      time: 1.2,
      unlockedIds: new Set(['c1_1']),
      clearedIds: new Set(),
      selectedStageId: 'c1_1'
    }
  )
  assert.equal(stateRef.backdrop?.label, 'crownshard-worldmap-sky', 'sets world-map sky backdrop')
  assert.equal(firstShader(stateRef.post)?.label, 'crownshard-worldmap-water-post', 'sets world-map water/river post-process')

  // Disposing scene cleans up shaders
  scene.dispose()
  assert.equal(campBackdrop.disposed, true)
  assert.equal(campPost.disposed, true)
})

test('Crownshard battle weather and world-map water shaders transpile cleanly to GLSL, WGSL, and Godot .gdshader', () => {
  const battle = createCrownshardBattleShaders()
  const world = createCrownshardWorldMapShaders()
  try {
    for (const target of ['glsl', 'wgsl', 'gdshader'] as const) {
      assert.ok(battle.backdrop.compile(target).code.length > 200, `battle backdrop -> ${target}`)
      assert.ok(battle.post.compile(target).code.length > 200, `battle post -> ${target}`)
      assert.ok(world.backdrop.compile(target).code.length > 150, `world backdrop -> ${target}`)
      assert.ok(world.post.compile(target).code.length > 200, `world water post -> ${target}`)
    }
    const bPostWgsl = battle.post.compile('wgsl').code
    assert.ok(bPostWgsl.includes('rt_sample_scene('))
    assert.ok(bPostWgsl.includes('fn rainLayer('))
    assert.ok(bPostWgsl.includes('fn snowLayer('))

    const wPostWgsl = world.post.compile('wgsl').code
    assert.ok(wPostWgsl.includes('rt_sample_scene('))
    assert.ok(wPostWgsl.includes('waterMask'))
    assert.ok(wPostWgsl.includes('riverMask'))
  } finally {
    battle.dispose()
    world.dispose()
  }
})
