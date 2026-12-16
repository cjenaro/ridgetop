import assert from 'node:assert/strict'
import test from 'node:test'
import { createShader } from '../packages/ridgetop/framework/index.ts'
import { CONTROL_FIELD_GLSL } from '../examples/control-field/control-field/shader.ts'
import {
  cardsAcross,
  createControlFieldState,
  panByNormalized,
  queueZoom,
  screenToWorld,
  setZoomImmediate,
  spawnWaveAtScreen,
  stepControlField,
  visibleCardCount
} from '../examples/control-field/control-field/simulation.ts'
import { CARD_ASPECT, MAX_WAVES } from '../examples/control-field/control-field/types.ts'

test('control-field shader transpiles cleanly to GLSL ES 3.00, WebGPU WGSL, and Godot gdshader', () => {
  const uniforms: Record<string, number | number[]> = {
    uSimTime: 0,
    uCamera: [0.5, 0.5, 3.85, CARD_ASPECT]
  }
  for (let i = 0; i < MAX_WAVES; i++) {
    uniforms[`uWaveA${i}`] = [0, 0, -999, 0]
    uniforms[`uWaveB${i}`] = [6, 3, 0, 0]
  }

  const shader = createShader({
    source: CONTROL_FIELD_GLSL,
    mode: 'backdrop',
    uniforms,
    label: 'control-field-test'
  })

  const glsl = shader.compile('glsl')
  const wgsl = shader.compile('wgsl')
  const gd = shader.compile('gdshader')

  assert.ok(glsl.fragment.includes('evalCardDetail'))
  assert.ok(wgsl.code.includes('evalCardDetail'))
  assert.ok(wgsl.code.includes('uCamera'))
  assert.ok(gd.code.includes('shader_type canvas_item'))
  shader.dispose()
})

test('control-field opens with ~10 visible cards and zooms continuously past 500,000 cards', () => {
  const state = createControlFieldState(12345, 16 / 9)
  const initialCards = visibleCardCount(state)
  assert.ok(initialCards >= 8 && initialCards <= 14, `Expected ~10 initial cards, got ${initialCards}`)

  // Zoom anchored at an off-center cursor point preserves exact world coordinate under cursor
  const nx = 0.23
  const ny = -0.11
  const before = screenToWorld(state, nx, ny)
  queueZoom(state, 1.4, nx, ny)
  for (let i = 0; i < 60; i++) stepControlField(state, 1 / 60)
  const after = screenToWorld(state, nx, ny)
  assert.ok(Math.abs(after.x - before.x) < 1e-4, `Anchor X drifted: ${before.x} -> ${after.x}`)
  assert.ok(Math.abs(after.y - before.y) < 1e-4, `Anchor Y drifted: ${before.y} -> ${after.y}`)

  // Zoom all the way out to hundreds of thousands of cards
  setZoomImmediate(state, Math.log(950), 0, 0)
  const farCards = visibleCardCount(state)
  assert.ok(farCards > 500_000, `Expected >500,000 visible cards when zoomed out, got ${farCards}`)
  assert.ok(cardsAcross(state) > 900)
})

test('control-field spawns deterministic autonomous waves and click waves at world coords', () => {
  const a = createControlFieldState(999, 16 / 9)
  const b = createControlFieldState(999, 16 / 9)
  for (let i = 0; i < 300; i++) {
    stepControlField(a, 1 / 60)
    stepControlField(b, 1 / 60)
  }
  assert.equal(a.totalWavesSpawned, b.totalWavesSpawned)
  assert.ok(a.totalWavesSpawned >= 4, 'Expected autonomous random waves to spawn over 5 seconds')
  assert.deepEqual(a.waves, b.waves)

  panByNormalized(a, 0.2, -0.1)
  const clicked = spawnWaveAtScreen(a, 0.15, 0.08)
  const expected = screenToWorld(a, 0.15, 0.08)
  assert.ok(Math.abs(clicked.x - expected.x) < 1e-6)
  assert.ok(Math.abs(clicked.y - expected.y) < 1e-6)
  assert.equal(clicked.active, 1)
})
