import { nextRandom } from 'ridgetop'
import {
  CARD_ASPECT,
  INITIAL_LOG_ZOOM,
  MAX_LOG_ZOOM,
  MAX_WAVES,
  MIN_LOG_ZOOM,
  type ColourWave,
  type ControlFieldInput,
  type ControlFieldState
} from './types.ts'

const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function emptyWave(): ColourWave {
  return { x: 0, y: 0, startTime: -999, hue: 0, speed: 6, width: 3, strength: 0, active: 0 }
}

function rand01(state: ControlFieldState): number {
  const step = nextRandom(state.rngSeed)
  state.rngSeed = step.seed
  return step.value
}

export function cardsAcross(state: ControlFieldState): number {
  return Math.exp(state.logZoom)
}

export function visibleCardCount(state: ControlFieldState): number {
  const cols = cardsAcross(state)
  const rows = (cols * CARD_ASPECT) / Math.max(0.25, state.aspect)
  return Math.max(1, Math.round(cols * rows))
}

/**
 * Convert normalized viewport coords (nx in [-0.5, 0.5], ny in [-0.5/aspect, 0.5/aspect], Y-up)
 * to unbounded world card-grid coordinates.
 */
export function screenToWorld(state: ControlFieldState, nx: number, ny: number): { x: number; y: number } {
  const cols = cardsAcross(state)
  return {
    x: state.panX + nx * cols,
    y: state.panY + ny * cols * CARD_ASPECT
  }
}

export function spawnWave(
  state: ControlFieldState,
  worldX: number,
  worldY: number,
  options: { strength?: number; hue?: number; timeOffset?: number } = {}
): ColourWave {
  const cols = cardsAcross(state)
  const speed = Math.max(4.4, cols * 0.30)
  const width = Math.max(2.2, cols * 0.11)
  const hue = options.hue !== undefined
    ? ((options.hue % 1) + 1) % 1
    : (state.lastHue + GOLDEN_RATIO_CONJUGATE + (rand01(state) - 0.5) * 0.14 + 1) % 1
  state.lastHue = hue

  const wave: ColourWave = {
    x: worldX,
    y: worldY,
    startTime: state.time - (options.timeOffset ?? 0),
    hue,
    speed,
    width,
    strength: options.strength ?? 1.0,
    active: 1
  }
  state.waves[state.waveCursor] = wave
  state.waveCursor = (state.waveCursor + 1) % MAX_WAVES
  state.totalWavesSpawned++
  return wave
}

export function spawnWaveAtScreen(state: ControlFieldState, nx: number, ny: number): ColourWave {
  const pt = screenToWorld(state, nx, ny)
  return spawnWave(state, pt.x, pt.y, { strength: 1.25 })
}

export function createControlFieldState(seed = 20261216, aspect = 16 / 9): ControlFieldState {
  const waves: ColourWave[] = []
  for (let i = 0; i < MAX_WAVES; i++) waves.push(emptyWave())

  const state: ControlFieldState = {
    time: 0,
    panX: 0.5,
    panY: 0.5,
    velX: 0,
    velY: 0,
    logZoom: INITIAL_LOG_ZOOM,
    targetLogZoom: INITIAL_LOG_ZOOM,
    zoomAnchorX: 0,
    zoomAnchorY: 0,
    aspect: Math.max(0.25, aspect),
    nextWaveAt: 1.35,
    waveCursor: 0,
    lastHue: 0.54,
    rngSeed: seed >>> 0,
    totalWavesSpawned: 0,
    waves
  }

  // Seed three vibrant initial waves already in motion so the canvas opens alive with colour
  spawnWave(state, -1.1, -0.5, { hue: 0.54, strength: 1.15, timeOffset: 0.25 })
  spawnWave(state, 1.6, 0.9, { hue: 0.04, strength: 1.15, timeOffset: 0.55 })
  spawnWave(state, 0.3, -1.4, { hue: 0.82, strength: 1.05, timeOffset: 0.9 })
  return state
}

export function resetView(state: ControlFieldState): void {
  state.panX = 0.5
  state.panY = 0.5
  state.velX = 0
  state.velY = 0
  state.targetLogZoom = INITIAL_LOG_ZOOM
  state.zoomAnchorX = 0
  state.zoomAnchorY = 0
}

/**
 * Queue a continuous zoom delta (positive zooms out, negative zooms in) anchored
 * around normalized viewport point (nx, ny).
 */
export function queueZoom(state: ControlFieldState, deltaLogZoom: number, nx: number, ny: number): void {
  state.targetLogZoom = clamp(state.targetLogZoom + deltaLogZoom, MIN_LOG_ZOOM, MAX_LOG_ZOOM)
  state.zoomAnchorX = nx
  state.zoomAnchorY = ny
}

/**
 * Immediate continuous zoom (e.g. for pinch gesture or programmatic test control).
 */
export function setZoomImmediate(state: ControlFieldState, logZoom: number, nx = 0, ny = 0): void {
  const clamped = clamp(logZoom, MIN_LOG_ZOOM, MAX_LOG_ZOOM)
  const oldCols = Math.exp(state.logZoom)
  const newCols = Math.exp(clamped)
  state.panX += nx * (oldCols - newCols)
  state.panY += ny * (oldCols - newCols) * CARD_ASPECT
  state.logZoom = clamped
  state.targetLogZoom = clamped
  state.zoomAnchorX = nx
  state.zoomAnchorY = ny
}

/**
 * Pan by normalized viewport delta (dnx, dny in Y-up viewport-width units).
 */
export function panByNormalized(state: ControlFieldState, dnx: number, dny: number): void {
  const cols = cardsAcross(state)
  state.panX -= dnx * cols
  state.panY -= dny * cols * CARD_ASPECT
}

export function stepControlField(
  state: ControlFieldState,
  dt: number,
  input: ControlFieldInput = {}
): void {
  const stepDt = Math.min(0.05, Math.max(0, dt))
  state.time += stepDt

  // Keyboard continuous zoom & pan
  if (input.zoomAxis) {
    queueZoom(state, input.zoomAxis * 1.65 * stepDt, 0, 0)
  }
  if (input.panAxisX || input.panAxisY) {
    const cols = cardsAcross(state)
    const speed = cols * 0.72
    state.panX += (input.panAxisX ?? 0) * speed * stepDt
    state.panY += (input.panAxisY ?? 0) * speed * CARD_ASPECT * stepDt
    state.velX = 0
    state.velY = 0
  }

  // Smooth exponential zoom toward target while keeping anchor world point fixed
  const zoomDiff = state.targetLogZoom - state.logZoom
  if (Math.abs(zoomDiff) > 1e-6) {
    const blend = 1 - Math.exp(-15 * stepDt)
    const nextLogZoom = Math.abs(zoomDiff) < 1e-4 ? state.targetLogZoom : state.logZoom + zoomDiff * blend
    const oldCols = Math.exp(state.logZoom)
    const newCols = Math.exp(nextLogZoom)
    state.panX += state.zoomAnchorX * (oldCols - newCols)
    state.panY += state.zoomAnchorY * (oldCols - newCols) * CARD_ASPECT
    state.logZoom = nextLogZoom
  }

  // Smooth inertial pan glide when not actively dragging
  if (!input.dragging && (Math.abs(state.velX) > 1e-5 || Math.abs(state.velY) > 1e-5)) {
    state.panX += state.velX * stepDt
    state.panY += state.velY * stepDt
    const drag = Math.exp(-9.5 * stepDt)
    state.velX *= drag
    state.velY *= drag
    if (Math.abs(state.velX) < 1e-5) state.velX = 0
    if (Math.abs(state.velY) < 1e-5) state.velY = 0
  }

  // Autonomous random colour waves rippling from random points in or near view
  if (state.time >= state.nextWaveAt) {
    const cols = cardsAcross(state)
    const rows = (cols * CARD_ASPECT) / Math.max(0.25, state.aspect)
    const ox = state.panX + (rand01(state) - 0.5) * cols * 1.1
    const oy = state.panY + (rand01(state) - 0.5) * rows * 1.1
    spawnWave(state, ox, oy, { strength: 0.9 + rand01(state) * 0.25 })
    state.nextWaveAt = state.time + 1.8 + rand01(state) * 1.7
  }
}
