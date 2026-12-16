/** Card cell width-to-height ratio (squarish rounded control tile). */
export const CARD_ASPECT = 1.06

/** Continuous logarithmic zoom bounds (cardsAcross = exp(logZoom)). */
export const MIN_LOG_ZOOM = Math.log(1.6)
export const INITIAL_LOG_ZOOM = Math.log(4.15)
export const MAX_LOG_ZOOM = Math.log(1050)

/** Number of concurrent colour wave slots uploaded to the procedural shader. */
export const MAX_WAVES = 8

export interface ColourWave {
  /** Wave origin in world card-grid coordinates. */
  x: number
  y: number
  /** Simulation timestamp (seconds) when the wave started. */
  startTime: number
  /** Hue in [0, 1) mapped to a luminous perceptual palette. */
  hue: number
  /** Radial expansion speed in cards per second. */
  speed: number
  /** Radial crest width in cards. */
  width: number
  /** Wave energy/amplitude (1.0 normal, ~1.25 click-triggered). */
  strength: number
  /** 1 when active, 0 when unused slot. */
  active: number
}

export interface ControlFieldState {
  time: number
  panX: number
  panY: number
  velX: number
  velY: number
  logZoom: number
  targetLogZoom: number
  zoomAnchorX: number
  zoomAnchorY: number
  aspect: number
  nextWaveAt: number
  waveCursor: number
  lastHue: number
  rngSeed: number
  totalWavesSpawned: number
  waves: ColourWave[]
}

export interface ControlFieldInput {
  /** Keyboard pan axis in [-1, 1]. */
  panAxisX?: number
  panAxisY?: number
  /** Keyboard zoom axis in [-1, 1] (+1 zooms out, -1 zooms in). */
  zoomAxis?: number
  /** Whether the user is actively pointer-dragging (suppresses inertia). */
  dragging?: boolean
}
