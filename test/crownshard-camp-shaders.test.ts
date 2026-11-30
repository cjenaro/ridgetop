import assert from 'node:assert/strict'
import test from 'node:test'
import type { Color, LowPolyRenderer, ProceduralShader, RenderStats } from 'ridgetop'
import { createCrownshardCampShaders } from '../examples/crownshard/crownshard/camp-shaders.ts'
import { createCrownshardScene } from '../examples/crownshard/crownshard/scene.ts'
import { createInitialState, startStageBattle } from '../examples/crownshard/crownshard/simulation.ts'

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

test('Crownshard scene activates camp shaders in Camp, clears them in Battle, and disposes on cleanup', () => {
  let activeBackdrop: ProceduralShader | null = null
  let activePost: ProceduralShader | readonly ProceduralShader[] | null = null
  const stats: RenderStats = { drawCalls: 1, triangles: 12, instances: 1, uploadBytes: 0, culledBatches: 0 }
  const fakeRenderer = {
    name: 'Canvas 2D' as const,
    canvas: { width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 } as HTMLCanvasElement,
    setLighting() {},
    setBackdrop(shader: ProceduralShader | null) { activeBackdrop = shader },
    setPostProcess(shaders: ProceduralShader | readonly ProceduralShader[] | null) { activePost = shaders },
    release() {},
    releaseMesh() {},
    dispose() {},
    render(_m: unknown, _b: Iterable<{ count: number }>, _c?: Color) { return stats }
  } satisfies LowPolyRenderer

  const scene = createCrownshardScene(fakeRenderer)
  const state = createInitialState(1337)
  scene.setCampFraming('camp')
  scene.render(state, 0.05, 1280, 720)

  assert.ok(activeBackdrop !== null, 'sets procedural backdrop shader in Camp')
  assert.ok(activePost !== null, 'sets hearthside post-process shader in Camp')
  const campBackdrop: ProceduralShader = activeBackdrop
  const campPost: ProceduralShader = Array.isArray(activePost) ? activePost[0] : activePost
  assert.equal(campBackdrop.getUniform('uArmoryDim'), 0)

  // Switching to Armory updates uArmoryDim to 1
  scene.setCampFraming('armory')
  scene.render(state, 0.05, 1280, 720)
  assert.equal(campBackdrop.getUniform('uArmoryDim'), 1)

  // Entering Battle clears both backdrop and post-process shaders
  startStageBattle(state, 'c1_1')
  scene.render(state, 0.05, 1280, 720)
  assert.equal(activeBackdrop, null, 'clears camp backdrop on battle transition')
  assert.equal(activePost, null, 'clears camp post-process on battle transition')

  // Disposing scene cleans up shaders
  scene.dispose()
  assert.equal(campBackdrop.disposed, true)
  assert.equal(campPost.disposed, true)
})
