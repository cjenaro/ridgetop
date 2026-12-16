import {
  createLowPolyRenderer,
  createShader,
  multiply,
  orthographic,
  view,
  type LowPolyRenderer,
  type ProceduralShader
} from 'ridgetop'
import { CONTROL_FIELD_GLSL } from './shader.ts'
import { cardsAcross } from './simulation.ts'
import { CARD_ASPECT, MAX_WAVES, type ControlFieldState } from './types.ts'

export interface ControlFieldScene {
  readonly renderer: LowPolyRenderer
  readonly shader: ProceduralShader
  render(state: ControlFieldState): void
  dispose(): void
}

const IDENTITY_CAMERA = multiply(
  orthographic(10, 10, 1, 100),
  view([0, 0, 10], [0, 0, 0])
)

const EMPTY_BATCHES: never[] = []
const BG_CLEAR: [number, number, number, number] = [0.043, 0.051, 0.071, 1]

export async function createControlFieldScene(
  canvas: HTMLCanvasElement,
  backend: 'auto' | 'webgpu' | 'webgl2' | 'canvas' = 'auto'
): Promise<ControlFieldScene> {
  const renderer = await createLowPolyRenderer(canvas, {
    backend,
    pixelRatio: 2,
    antialias: false,
    canvasDepth: false
  })

  const initialUniforms: Record<string, number | number[]> = {
    uSimTime: 0,
    uCamera: [0.5, 0.5, 3.85, CARD_ASPECT]
  }
  for (let i = 0; i < MAX_WAVES; i++) {
    initialUniforms[`uWaveA${i}`] = [0, 0, -999, 0]
    initialUniforms[`uWaveB${i}`] = [6, 3, 0, 0]
  }

  const shader = createShader({
    source: CONTROL_FIELD_GLSL,
    mode: 'backdrop',
    uniforms: initialUniforms,
    fallbackColor: BG_CLEAR,
    label: 'control-field'
  })

  renderer.setBackdrop(shader)

  // Reusable scratch arrays for zero per-frame allocations
  const cameraBuf: [number, number, number, number] = [0, 0, 3.85, CARD_ASPECT]
  const waveABufs: [number, number, number, number][] = Array.from({ length: MAX_WAVES }, () => [0, 0, -999, 0])
  const waveBBufs: [number, number, number, number][] = Array.from({ length: MAX_WAVES }, () => [6, 3, 0, 0])

  return {
    renderer,
    shader,
    render(state) {
      const cols = cardsAcross(state)
      cameraBuf[0] = state.panX
      cameraBuf[1] = state.panY
      cameraBuf[2] = cols
      cameraBuf[3] = CARD_ASPECT
      shader.setUniform('uSimTime', state.time)
      shader.setUniform('uCamera', cameraBuf)

      for (let i = 0; i < MAX_WAVES; i++) {
        const w = state.waves[i]
        const a = waveABufs[i]
        const b = waveBBufs[i]
        a[0] = w.x
        a[1] = w.y
        a[2] = w.startTime
        a[3] = w.hue
        b[0] = w.speed
        b[1] = w.width
        b[2] = w.strength
        b[3] = w.active
        shader.setUniform(`uWaveA${i}`, a)
        shader.setUniform(`uWaveB${i}`, b)
      }

      renderer.render(IDENTITY_CAMERA, EMPTY_BATCHES, BG_CLEAR)
    },
    dispose() {
      renderer.setBackdrop(null)
      shader.dispose()
      renderer.dispose()
    }
  }
}
