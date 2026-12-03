import type {
  AnimationClip, Backend, Color, InstanceBatch, JointPose, LightingOptions, LowPolyRenderer,
  Matrix, Mesh, ProceduralShader, RenderStats, Rig, Vec3
} from 'ridgetop'
import {
  bevelBox, box, capsuleMesh, chamferedPrism, color, createAnimator, createLowPolyRenderer, createMeshPool,
  createParticles, createRig, createShader, createShadowBatch, cylinder, instances, multiply, octahedron,
  orthographic, perspective, renderRig, scallopedCone, view, wedgeMesh
} from 'ridgetop'

const BENCH_BACKDROP_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
out vec4 fragColor;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float n = noise(uv * 5.0 + vec2(uTime * 0.15, 0.0)) * 0.6 + noise(uv * 11.0 - vec2(uTime * 0.08, 0.0)) * 0.4;
  vec3 sky = mix(vec3(0.08, 0.16, 0.28), vec3(0.24, 0.48, 0.72), clamp(uv.y, 0.0, 1.0));
  vec3 col = mix(sky, vec3(0.92, 0.95, 1.0), smoothstep(0.55, 0.85, n) * 0.45);
  fragColor = vec4(col, 1.0);
}
`

const BENCH_POST_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform sampler2D uScene;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec4 src = texture(uScene, uv);
  float d = length(uv - 0.5);
  float vig = smoothstep(0.95, 0.25, d);
  fragColor = vec4(src.rgb * (0.8 + 0.2 * vig), src.a);
}
`

const CROWNSHARD_BENCH_BACKDROP_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSkyTop;
uniform vec3 uSkyBot;
uniform float uWeather;
out vec4 fragColor;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return s;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec3 sky = mix(uSkyBot, uSkyTop, smoothstep(0.0, 0.88, clamp(uv.y, 0.0, 1.0)));
  float wind = 0.03 + uWeather * 0.035;
  vec2 cuv = vec2(p.x * 1.6 + uTime * wind, uv.y * 2.5);
  float warp = fbm4(cuv * 1.25 - vec2(uTime * wind * 0.5, 0.0));
  float c = fbm4(cuv + vec2(warp * 0.45, 0.0));
  float mask = smoothstep(0.34, 0.72, c) * smoothstep(0.05, 0.35, uv.y);
  vec3 cloud = mix(vec3(0.16, 0.22, 0.32), vec3(0.76, 0.84, 0.96), smoothstep(0.45, 0.82, c));
  sky = mix(sky, cloud, mask * 0.68);
  fragColor = vec4(clamp(sky, 0.0, 1.0), 1.0);
}
`

const CROWNSHARD_BENCH_POST_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
uniform float uWeather;
out vec4 fragColor;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec4 src = texture(uScene, uv);
  vec3 col = src.rgb;
  float blueDom = col.b - max(col.r * 1.2, col.g * 0.92);
  float waterMask = smoothstep(0.03, 0.14, blueDom) * smoothstep(0.14, 0.30, col.b);
  if (waterMask > 0.01) {
    float w1 = vnoise(p * 22.0 + vec2(uTime * 0.42, -uTime * 0.58));
    float w2 = vnoise(p * 31.0 + vec2(-uTime * 0.31 + w1, -uTime * 0.72));
    float caustic = pow(clamp(1.0 - abs(w1 - w2) * 3.4, 0.0, 1.0), 3.0);
    col += vec3(0.38, 0.76, 0.96) * caustic * 0.22 * waterMask;
  }
  if (uWeather > 0.5) {
    vec2 st = vec2(p.x + uv.y * 0.22, uv.y) * vec2(28.0, 6.8);
    float fall = st.y + uTime * 8.0 + hash21(vec2(floor(st.x), 1.0)) * 17.0;
    float r = hash21(vec2(floor(st.x), floor(fall)));
    float lx = fract(st.x) - 0.5;
    float ly = fract(fall);
    float streak = exp(-lx * lx * 54.0) * smoothstep(0.0, 0.18, ly) * (1.0 - smoothstep(0.15, 0.88, ly)) * step(0.7, r);
    col += vec3(0.58, 0.76, 0.92) * streak * 0.28;
  }
  float vig = 1.0 - smoothstep(0.36, 0.96, length((uv - 0.5) * vec2(1.08, 1.04)));
  col = mix(col * 0.82, col, vig);
  fragColor = vec4(clamp(col, 0.0, 1.0), src.a);
}
`

type Workload =
  | 'static' | 'dynamic' | 'shadows' | 'shadows-static' | 'state-churn'
  | 'backdrop' | 'post' | 'game' | 'crownshard' | 'crownshard-diorama'
/**
 * `raf` measures vsync-paced frame intervals; `unthrottled` measures CPU submission throughput;
 * `sync` waits for the GPU to finish every frame so `gpuSync*Ms` reports full CPU+GPU frame cost
 * (fill rate, shader cost, MSAA resolve) instead of being clamped to the display refresh.
 */
type Pacing = 'raf' | 'unthrottled' | 'sync'
type SizeMode = 'fixed' | 'fill'

const width = 960
const height = 540
const clear = color('22394b')
const groundTint = color('4c6270')
const tints = ['55b69d', 'c0ed9d', 'ffc477', '73afcf'].map(color)
const alphaTints: Color[] = tints.map(([r, g, b]) => [r, g, b, 0.55])
const additiveTints: Color[] = ['ff9b54', '6ce5e8', 'f9f871', 'd88cff'].map(hex => {
  const [r, g, b] = color(hex)
  return [r, g, b, 0.65]
})

let cachedStateChurnMeshes: readonly Mesh[] | null = null
function getStateChurnMeshes(): readonly Mesh[] {
  if (!cachedStateChurnMeshes) {
    cachedStateChurnMeshes = [
      box,
      octahedron,
      cylinder(8),
      bevelBox(0.14),
      capsuleMesh(0.36, 1.0, 8, 3),
      chamferedPrism(0.16, 0.8),
      scallopedCone(6, 0.2, 0.14),
      wedgeMesh()
    ]
  }
  return cachedStateChurnMeshes
}

function requireElement<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector)
  if (!el) throw new Error('Missing element ' + selector)
  return el
}

const config = requireElement<HTMLFormElement>('#config')
const runButton = requireElement<HTMLButtonElement>('#run')
const result = requireElement('#result')
const download = requireElement<HTMLAnchorElement>('#download')
const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))

function rawPercentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0
  values.sort((a, b) => a - b)
  return values[Math.max(0, Math.ceil(values.length * fraction) - 1)]
}

function percentile(values: number[], fraction: number) {
  return Number(rawPercentile(values, fraction).toFixed(2))
}

function parseBackend(value: FormDataEntryValue | null): Backend {
  if (value === 'auto' || value === 'webgpu' || value === 'webgl2' || value === 'canvas') return value
  throw new Error('Unknown renderer backend: ' + String(value))
}

function parseWorkload(value: FormDataEntryValue | null): Workload {
  if (
    value === 'static' || value === 'dynamic' || value === 'shadows' ||
    value === 'shadows-static' || value === 'state-churn' ||
    value === 'backdrop' || value === 'post' || value === 'game' ||
    value === 'crownshard' || value === 'crownshard-diorama'
  ) {
    return value
  }
  throw new Error('Unknown benchmark workload: ' + String(value))
}

function parsePacing(value: FormDataEntryValue | null): Pacing {
  if (value === null || value === '' || value === 'raf') return 'raf'
  if (value === 'unthrottled' || value === 'sync') return value
  throw new Error('Unknown pacing mode: ' + String(value))
}

function parseSize(value: string | null): SizeMode {
  if (value === null || value === '' || value === 'fixed') return 'fixed'
  if (value === 'fill') return 'fill'
  throw new Error('Unknown size mode: ' + String(value))
}

function parsePixelRatio(value: string | null): number {
  if (value === null || value === '') return 1
  const n = Number(value)
  if (Number.isFinite(n) && n > 0 && n <= 4) return n
  throw new Error('Invalid pixel ratio: ' + String(value))
}

function parseDuration(value: string | null): number {
  if (value === null || value === '') return 3000
  const n = Number(value)
  if (Number.isFinite(n) && n >= 500 && n <= 60000) return n
  throw new Error('Invalid duration: ' + String(value))
}

/**
 * Block until the GPU has finished all work submitted for `canvas`. Uses only public web APIs:
 * a 1×1 readback on WebGL 2 / Canvas 2D and `queue.onSubmittedWorkDone()` on WebGPU.
 */
function createGpuSync(canvas: HTMLCanvasElement, backend: string): () => Promise<void> {
  const pixel = new Uint8Array(4)
  if (backend === 'WebGL 2') {
    const gl = canvas.getContext('webgl2')
    if (!gl) throw new Error('WebGL 2 context unavailable for GPU sync')
    return async () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel) }
  }
  if (backend === 'WebGPU') {
    const ctx = canvas.getContext('webgpu')
    const cfg = ctx && 'getConfiguration' in ctx && typeof ctx.getConfiguration === 'function'
      ? ctx.getConfiguration()
      : null
    const device = cfg?.device
    if (!device) throw new Error('GPUCanvasContext.getConfiguration() is unavailable; cannot GPU-sync WebGPU')
    return () => device.queue.onSubmittedWorkDone()
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable for GPU sync')
  return async () => { ctx.getImageData(0, 0, 1, 1) }
}

function parseStress(value: FormDataEntryValue | null): number {
  if (value === null || value === '') return 1
  const n = Number(value)
  if (Number.isInteger(n) && n >= 1 && n <= 64) return n
  throw new Error('Invalid stress multiplier: ' + String(value))
}

let cachedTimestampQuerySupport: boolean | null = null
async function probeWebGpuTimestampQuery(): Promise<boolean> {
  if (cachedTimestampQuerySupport !== null) return cachedTimestampQuerySupport
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
    cachedTimestampQuerySupport = false
    return false
  }
  try {
    const adapter = await navigator.gpu.requestAdapter()
    cachedTimestampQuerySupport = Boolean(adapter?.features?.has('timestamp-query'))
    return cachedTimestampQuerySupport
  } catch {
    cachedTimestampQuerySupport = false
    return false
  }
}

interface BenchmarkScene {
  batches: InstanceBatch[]
  lighting?: LightingOptions
  backdrop?: ProceduralShader
  post?: ProceduralShader
  update?: (elapsedMs: number) => void
}

let cachedCrownshardHeroRig: Rig | null = null
const CROWNSHARD_UNIT_CLIPS: Readonly<Record<'idle' | 'run' | 'strike', AnimationClip>> = {
  idle: {
    duration: 1.6,
    tracks: {
      hips: [{ t: 0, position: [0, 0, 0] }, { t: 0.8, position: [0, 0.04, 0] }, { t: 1.6, position: [0, 0, 0] }],
      torso: [{ t: 0, rotation: [0.03, 0, 0] }, { t: 0.8, rotation: [-0.03, 0, 0] }, { t: 1.6, rotation: [0.03, 0, 0] }],
      armL: [{ t: 0, rotation: [0.12, 0, -0.14] }, { t: 0.8, rotation: [-0.06, 0, -0.18] }, { t: 1.6, rotation: [0.12, 0, -0.14] }],
      armR: [{ t: 0, rotation: [-0.18, 0, 0.14] }, { t: 0.8, rotation: [0.08, 0, 0.18] }, { t: 1.6, rotation: [-0.18, 0, 0.14] }]
    }
  },
  run: {
    duration: 0.72,
    tracks: {
      hips: [{ t: 0, position: [0, 0.02, 0] }, { t: 0.18, position: [0, 0.10, 0] }, { t: 0.36, position: [0, 0.02, 0] }, { t: 0.54, position: [0, 0.10, 0] }, { t: 0.72, position: [0, 0.02, 0] }],
      torso: [{ t: 0, rotation: [0.18, -0.08, 0] }, { t: 0.36, rotation: [0.18, 0.08, 0] }, { t: 0.72, rotation: [0.18, -0.08, 0] }],
      armL: [{ t: 0, rotation: [0.65, 0, -0.12] }, { t: 0.36, rotation: [-0.65, 0, -0.12] }, { t: 0.72, rotation: [0.65, 0, -0.12] }],
      armR: [{ t: 0, rotation: [-0.65, 0, 0.12] }, { t: 0.36, rotation: [0.65, 0, 0.12] }, { t: 0.72, rotation: [-0.65, 0, 0.12] }],
      legL: [{ t: 0, rotation: [-0.62, 0, 0] }, { t: 0.36, rotation: [0.62, 0, 0] }, { t: 0.72, rotation: [-0.62, 0, 0] }],
      legR: [{ t: 0, rotation: [0.62, 0, 0] }, { t: 0.36, rotation: [-0.62, 0, 0] }, { t: 0.72, rotation: [0.62, 0, 0] }]
    }
  },
  strike: {
    duration: 0.64,
    tracks: {
      torso: [{ t: 0, rotation: [-0.14, 0.25, 0] }, { t: 0.28, rotation: [0.28, -0.32, 0] }, { t: 0.64, rotation: [0, 0, 0] }],
      armR: [{ t: 0, rotation: [-1.1, 0, 0.22] }, { t: 0.28, rotation: [0.95, 0, -0.15] }, { t: 0.64, rotation: [-0.18, 0, 0.14] }],
      weapon: [{ t: 0, rotation: [-0.4, 0, 0] }, { t: 0.28, rotation: [0.65, 0, 0] }, { t: 0.64, rotation: [0, 0, 0] }]
    }
  }
}

function getCrownshardHeroRig(): Rig {
  if (cachedCrownshardHeroRig) return cachedCrownshardHeroRig
  const bevel = bevelBox(0.16)
  const prism = chamferedPrism(0.15, 0.82)
  const limb = capsuleMesh(0.32, 0.9, 8, 3)
  const cone = scallopedCone(6, 0.22, 0.12)
  cachedCrownshardHeroRig = createRig([
    { id: 'hips', pivot: [0, 0.42, 0], parts: [{ mesh: bevel, scale: [0.34, 0.22, 0.24], color: color('3b4963') }] },
    { id: 'torso', parent: 'hips', pivot: [0, 0.16, 0], parts: [
      { mesh: prism, position: [0, 0.18, 0], scale: [0.44, 0.40, 0.28], color: color('5882b8') },
      { mesh: bevel, position: [0, 0.20, -0.15], scale: [0.36, 0.42, 0.06], color: color('b83e4f') }
    ] },
    { id: 'head', parent: 'torso', pivot: [0, 0.40, 0], parts: [
      { mesh: bevel, position: [0, 0.14, 0], scale: [0.28, 0.26, 0.28], color: color('f0c9a8') },
      { mesh: cone, position: [0, 0.30, 0], scale: [0.34, 0.22, 0.34], color: color('d9a94e') }
    ] },
    { id: 'armL', parent: 'torso', pivot: [-0.28, 0.32, 0], parts: [
      { mesh: limb, position: [0, -0.16, 0], scale: [0.14, 0.30, 0.14], color: color('4b6894') },
      { mesh: bevel, position: [-0.06, -0.22, 0.08], scale: [0.08, 0.36, 0.28], color: color('cfd8e8') }
    ] },
    { id: 'armR', parent: 'torso', pivot: [0.28, 0.32, 0], parts: [
      { mesh: limb, position: [0, -0.16, 0], scale: [0.14, 0.30, 0.14], color: color('4b6894') }
    ] },
    { id: 'weapon', parent: 'armR', pivot: [0, -0.30, 0.06], parts: [
      { mesh: prism, position: [0, 0.24, 0.18], scale: [0.06, 0.56, 0.10], color: color('e6f0ff') },
      { mesh: octahedron, position: [0, 0.52, 0.18], scale: [0.10, 0.14, 0.10], color: color('74e8ff'), unlit: 0.92 }
    ] },
    { id: 'legL', parent: 'hips', pivot: [-0.12, -0.04, 0], parts: [
      { mesh: limb, position: [0, -0.18, 0], scale: [0.15, 0.34, 0.15], color: color('2d374b') }
    ] },
    { id: 'legR', parent: 'hips', pivot: [0.12, -0.04, 0], parts: [
      { mesh: limb, position: [0, -0.18, 0], scale: [0.15, 0.34, 0.15], color: color('2d374b') }
    ] }
  ], 'crownshard-bench-hero')
  return cachedCrownshardHeroRig
}

/**
 * Crownshard tactical RPG benchmark: sculpted tabletop + multi-elevation tiles & landmarks,
 * procedural fbm4 sky backdrop + screen-space rain/water-caustics post-process shader,
 * 4 brazier point lights, 2048 directional PCF shadows, hierarchical animated rigs (`renderRig` +
 * `createAnimator` with crossfades & additive stance overrides), contact shadows, tactical tile
 * overlays, and weather particles (`createParticles`).
 *
 * - `battle` mode (`crownshard`): units run/strike every frame (dynamic shadow casters + FK + particles).
 * - `diorama` mode (`crownshard-diorama`): solid tabletop & landmarks stay static while full-res sky,
 *   water caustics post-process, and unlit crystals/beacons/glints animate every frame.
 */
function buildCrownshardScene(
  count: number,
  mode: 'battle' | 'diorama',
  drop: ReadonlySet<string> = new Set()
): BenchmarkScene & { camera: (aspect: number) => Matrix } {
  const bevel = bevelBox(0.14)
  const prism = chamferedPrism(0.16, 0.82)
  const cyl = cylinder(10)
  const cone = scallopedCone(8, 0.2, 0.14)
  const wedge = wedgeMesh()
  const pebble = capsuleMesh(0.32, 0.85, 8, 3)

  const boardCols = mode === 'diorama' ? 18 : 12
  const boardRows = mode === 'diorama' ? 12 : 9
  const tileSize = 1.35
  const boardW = boardCols * tileSize
  const boardD = boardRows * tileSize

  const tabletop = instances(box, 2)
  tabletop.add([0, -0.62, 0], [boardW + 2.8, 0.72, boardD + 2.8], 0, color('2b211b'))
  tabletop.add([0, -0.16, 0], [boardW + 1.0, 0.24, boardD + 1.0], 0, color('1e4d70'), 0.16)

  const tiles = instances(bevel, boardCols * boardRows + 8)
  const trims = instances(prism, boardCols * boardRows)
  const towers = instances(cyl, 64)
  const roofs = instances(cone, 64)
  const ramps = instances(wedge, 32)
  const rocks = instances(pebble, 64)
  const crystalsStatic = instances(octahedron, 32)

  // Rim frame
  const halfW = boardW * 0.5 + 0.65
  const halfD = boardD * 0.5 + 0.65
  tiles.add([0, 0.06, -halfD], [boardW + 2.2, 0.54, 0.72], 0, color('4a3525'))
  tiles.add([0, 0.06, halfD], [boardW + 2.2, 0.54, 0.72], 0, color('4a3525'))
  tiles.add([-halfW, 0.06, 0], [0.72, 0.54, boardD + 0.8], 0, color('4a3525'))
  tiles.add([halfW, 0.06, 0], [0.72, 0.54, boardD + 0.8], 0, color('4a3525'))

  const tilePalette = [color('4d7c58'), color('5a8b62'), color('6c7588'), color('3f98c8')]
  for (let r = 0; r < boardRows; r++) {
    for (let c = 0; c < boardCols; c++) {
      const wx = (c - (boardCols - 1) * 0.5) * tileSize
      const wz = (r - (boardRows - 1) * 0.5) * tileSize
      const isRiver = (c === Math.floor(boardCols * 0.35) || (mode === 'diorama' && r === Math.floor(boardRows * 0.65) && c > 6))
      const elev = isRiver ? 0.06 : (((c * 7 + r * 13) % 5 === 0) ? 0.68 : ((c + r) % 3 === 0 ? 0.36 : 0.22))
      const col = isRiver ? tilePalette[3] : tilePalette[(c + r) % 3]
      tiles.add([wx, elev * 0.5 - 0.04, wz], [tileSize * 0.94, elev, tileSize * 0.94], 0, col, isRiver ? 0.24 : 0)
      if (!isRiver) {
        trims.add([wx, elev - 0.02, wz], [tileSize * 0.86, 0.08, tileSize * 0.86], 0, col)
      }
      if (!isRiver && (c * 11 + r * 5) % 9 === 0) {
        towers.add([wx - 0.22, elev + 0.38, wz - 0.18], [0.26, 0.76, 0.26], 0, color('7b8498'))
        roofs.add([wx - 0.22, elev + 0.88, wz - 0.18], [0.36, 0.38, 0.36], 0, color('b84a3e'))
      } else if (!isRiver && (c * 5 + r * 17) % 11 === 0) {
        rocks.add([wx + 0.18, elev + 0.16, wz + 0.14], [0.36, 0.28, 0.32], c * 0.7, color('667082'))
        roofs.add([wx - 0.14, elev + 0.44, wz], [0.44, 0.72, 0.44], r * 0.5, color('3d7a4f'))
      } else if (!isRiver && (c + r) % 13 === 0) {
        ramps.add([wx, elev + 0.16, wz], [0.52, 0.32, 0.52], ((c + r) % 4) * (Math.PI * 0.5), color('7d8599'))
      }
    }
  }

  const braziers: Vec3[] = [
    [-boardW * 0.36, 0.85, -boardD * 0.32],
    [boardW * 0.36, 0.85, -boardD * 0.32],
    [-boardW * 0.36, 0.85, boardD * 0.32],
    [boardW * 0.36, 0.85, boardD * 0.32]
  ]
  for (const [bx, by, bz] of braziers) {
    towers.add([bx, by * 0.5, bz], [0.28, by, 0.28], 0, color('475063'))
    crystalsStatic.add([bx, by + 0.2, bz], [0.2, 0.28, 0.2], 0, color('ff9438'), 0.96)
  }

  const staticBatches = [tabletop, tiles, trims, towers, roofs, ramps, rocks, crystalsStatic].filter(b => b.count > 0)
  const pool = createMeshPool(64)
  const particles = createParticles(280)
  const shadows = createShadowBatch({ capacity: 96, color: [0.14, 0.17, 0.30], opacity: 0.28, radius: 0.46 })
  const rig = getCrownshardHeroRig()

  // Scale rigged unit count gently from `count`: count=144 -> 18 units (~180 rig parts), count=1024 -> 40 units (~400 rig parts)
  const unitCount = mode === 'diorama' ? 0 : Math.max(8, Math.min(64, Math.round(Math.sqrt(count) * 1.3)))
  const units = Array.from({ length: unitCount }, (_, idx) => {
    const anim = createAnimator(CROWNSHARD_UNIT_CLIPS, idx % 3 === 0 ? 'run' : 'idle')
    anim.step(idx * 0.23)
    const additive: Record<string, JointPose> = {
      torso: { rotation: [0.05, 0, 0] },
      armL: { rotation: [0, 0, -0.08] },
      armR: { rotation: [0, 0, 0.08] }
    }
    const uCol = idx % boardCols
    const uRow = Math.floor(idx / boardCols) % boardRows
    return { anim, additive, uCol, uRow, phase: idx * 0.67, teamTint: tints[idx % 4] }
  })

  const backdrop = createShader({
    source: CROWNSHARD_BENCH_BACKDROP_GLSL,
    mode: 'backdrop',
    resolutionScale: mode === 'diorama' ? 1 : 0.5,
    fps: mode === 'diorama' ? undefined : 30,
    fallbackColor: clear,
    label: mode === 'diorama' ? 'bench-crownshard-diorama-sky' : 'bench-crownshard-battle-sky',
    uniforms: {
      uSkyTop: [0.12, 0.22, 0.38],
      uSkyBot: [0.28, 0.42, 0.58],
      uWeather: mode === 'diorama' ? 0 : 1
    }
  })
  const post = createShader({
    source: CROWNSHARD_BENCH_POST_GLSL,
    mode: 'post',
    label: 'bench-crownshard-weather-water-post',
    uniforms: { uWeather: mode === 'diorama' ? 0 : 1 }
  })

  const batches: InstanceBatch[] = [...staticBatches]
  let lastSec = 0
  let seed = 1337
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed & 0xffffff) / 0x1000000
  }
  const unitPos: [number, number, number] = [0, 0, 0]
  const tileOverlayScale: Vec3 = [tileSize * 0.86, 0.03, tileSize * 0.86]
  const moveTint: Color = [0.22, 0.80, 1.0, 0.34]
  const dangerTint: Color = [0.98, 0.28, 0.16, 0.30]
  const ringTint: Color = [1.0, 0.86, 0.34, 0.92]

  const animate = (sec: number) => {
    const dt = Math.max(0.001, Math.min(0.05, sec >= lastSec ? sec - lastSec : 0.016))
    lastSec = sec
    pool.clear()
    shadows.clear()

    if (mode === 'battle') {
      for (let i = 0; i < units.length; i++) {
        const u = units[i]
        u.anim.step(dt)
        if (((Math.floor(sec * 1.5) + i) % 9) === 0 && u.anim.clip !== 'strike') {
          u.anim.play('strike', 0.12)
        } else if (u.anim.clip === 'strike' && u.anim.time > 0.58) {
          u.anim.play(i % 2 === 0 ? 'run' : 'idle', 0.14)
        }
        const r = u.additive.torso?.rotation
        if (r) {
          const mutR: Vec3 = [0.05 + Math.sin(sec * 2.4 + u.phase) * 0.03, 0, 0]
          u.additive.torso = { rotation: mutR }
        }
        const baseX = (u.uCol - (boardCols - 1) * 0.5) * tileSize
        const baseZ = (u.uRow - (boardRows - 1) * 0.5) * tileSize
        unitPos[0] = baseX + Math.sin(sec * 1.4 + u.phase) * 0.28
        unitPos[1] = 0.24
        unitPos[2] = baseZ + Math.cos(sec * 1.4 + u.phase) * 0.28
        const yaw = sec * 0.6 + u.phase
        const poses = u.anim.evaluate(u.additive)
        renderRig(rig, { position: unitPos, yaw, scale: 0.95 }, poses, pool, (jointId, part) => (
          jointId === 'torso' ? u.teamTint : part.color
        ))
        shadows.add(unitPos, { groundY: 0.22, radius: 0.44 })
        if (i < 6) {
          pool.add(cyl, [unitPos[0], 0.25, unitPos[2]], [0.52, 0.02, 0.52], sec * 1.8 + i, ringTint, 0.96, 'additive')
        }
      }

      // Tactical move/danger range overlays (alpha)
      for (let tIdx = 0; tIdx < 18; tIdx++) {
        const tc = (tIdx * 3 + 1) % boardCols
        const tr = (tIdx * 5 + 2) % boardRows
        const tx = (tc - (boardCols - 1) * 0.5) * tileSize
        const tz = (tr - (boardRows - 1) * 0.5) * tileSize
        pool.add(box, [tx, 0.26, tz], tileOverlayScale, 0, tIdx % 3 === 0 ? dangerTint : moveTint, 0.9, 'alpha')
      }

      // Rain streaks & ember motes via createParticles
      for (let s = 0; s < 3; s++) {
        particles.spawn({
          mesh: cyl,
          blend: 'alpha',
          alphaFade: true,
          position: [(nextRand() * 2 - 1) * boardW * 0.55, 5.8 + nextRand() * 2.0, (nextRand() * 2 - 1) * boardD * 0.55],
          velocity: [-2.0, -11.5, 0.7],
          gravity: 2.0,
          scale: [0.028, 0.52, 0.028],
          endScale: 0.9,
          color: [0.72, 0.88, 1.0, 0.62],
          unlit: 0.85,
          life: 0.48
        })
      }
      particles.step(dt)
      particles.emit(pool)
    } else {
      // Diorama mode: solid landmarks stay 100% static; only unlit crystals, beacons, and water glints animate!
      for (let i = 0; i < 28; i++) {
        const angle = (i / 28) * Math.PI * 2
        const rad = 2.5 + (i % 5) * 1.7
        const px = Math.cos(angle) * rad
        const pz = Math.sin(angle) * rad * 0.68
        const bob = Math.sin(sec * 2.4 + i * 0.9) * 0.14
        pool.add(octahedron, [px, 1.05 + bob, pz], [0.22, 0.42, 0.22], sec * 1.2 + i, color('7ce8ff'), 0.96)
        if (i % 4 === 0) {
          const pulse = 0.76 + Math.sin(sec * 4.2 + i) * 0.1
          pool.add(cyl, [px, 0.28, pz], [pulse, 0.02, pulse], sec * 1.1, ringTint, 0.96, 'additive')
        }
      }
      for (const [bx, by, bz] of braziers) {
        const fs = 0.26 + Math.sin(sec * 9.0 + bx) * 0.04
        pool.add(octahedron, [bx, by + 0.28, bz], [fs, fs * 1.4, fs], sec * 2.5, color('ffaa44'), 0.98)
      }
    }

    batches.length = staticBatches.length
    if (shadows.batch.count > 0) batches.push(shadows.batch)
    for (const b of pool.batches) {
      if (b.count > 0) batches.push(b)
    }
  }
  animate(0.016)

  return {
    batches,
    backdrop,
    post,
    lighting: {
      direction: [-0.52, 0.76, 0.44],
      ambient: 0.42,
      color: [0.96, 0.94, 1.0],
      skyColor: [0.58, 0.72, 0.94],
      groundColor: [0.36, 0.32, 0.28],
      rimColor: [0.86, 0.92, 1.0],
      rimStrength: 0.28,
      fogColor: [0.16, 0.24, 0.36],
      fogNear: 18,
      fogFar: 58,
      points: braziers.map(pos => ({ position: pos, color: [1.0, 0.66, 0.30], radius: 7.5, intensity: 1.05 })),
      shadows: {
        enabled: true,
        center: [0, 0, 0],
        extent: mode === 'diorama' ? 16 : 13.5,
        strength: 0.44,
        color: [0.16, 0.20, 0.34]
      }
    },
    update: drop.has('anim') ? undefined : elapsedMs => animate(elapsedMs / 1000),
    camera: aspect => multiply(
      perspective(Math.PI / 3.7, aspect, 0.5, 95),
      view(
        mode === 'diorama' ? [0, 11.5, 14.5] : [2.2, 9.8, 11.6],
        [0, 0.2, -0.4]
      )
    )
  }
}

let cachedGameMeshes: readonly Mesh[] | null = null
function getGameMeshes(): readonly Mesh[] {
  cachedGameMeshes ??= [box, bevelBox(0.14), capsuleMesh(0.36, 1.0, 10, 4), cylinder(12), scallopedCone(8, 0.2, 0.14)]
  return cachedGameMeshes
}

/**
 * Representative "full feature" mobile game frame: perspective camera, hemisphere + rim + two point
 * lights, distance fog, PCF shadows, a ground plane covering most of the screen, mixed meshes,
 * an animated subset, and alpha-blended props. This is the fill-rate-heavy case phones struggle with.
 */
function buildGameScene(count: number, columns: number, drop: ReadonlySet<string> = new Set()): BenchmarkScene & { camera: (aspect: number) => Matrix } {
  const meshes = getGameMeshes()
  const ground = instances(box, 1)
  ground.add([0, -0.6, 0], [columns * 2.4, 0.2, columns * 2.4], 0, groundTint)
  const staticCount = Math.floor(count * 0.7)
  const animatedCount = Math.floor(count * 0.2)
  const alphaCount = Math.max(0, count - staticCount - animatedCount)
  const cap = (n: number) => Math.max(1, Math.ceil(n / meshes.length))
  const staticBatches = meshes.map(m => instances(m, cap(staticCount)))
  const animatedBatches = meshes.map(m => instances(m, cap(animatedCount)))
  const alphaBatches = meshes.slice(0, 2).map(m => instances(m, { capacity: Math.max(1, Math.ceil(alphaCount / 2)), blend: 'alpha' }))
  const place = (i: number): Vec3 => [
    (i % columns) - columns / 2 + ((i * 37) % 11) * 0.03,
    0,
    Math.floor(i / columns) - columns / 2
  ]
  const scale: Vec3 = [0.5, 0.7, 0.5]
  for (let i = 0; i < staticCount; i++) {
    staticBatches[i % meshes.length].add(place(i), scale, i * 0.71, tints[i % 4])
  }
  const pos: [number, number, number] = [0, 0, 0]
  const animate = (t: number) => {
    for (const b of animatedBatches) b.clear()
    for (const b of alphaBatches) b.clear()
    for (let i = 0; i < animatedCount; i++) {
      const p = place(staticCount + i)
      pos[0] = p[0]; pos[1] = 0.25 + Math.abs(Math.sin(t * 3 + i * 0.4)) * 0.6; pos[2] = p[2]
      animatedBatches[i % meshes.length].add(pos, scale, i * 0.53 + t, tints[(i + 1) % 4])
    }
    for (let i = 0; i < alphaCount; i++) {
      const p = place(staticCount + animatedCount + i)
      pos[0] = p[0]; pos[1] = 1.2 + Math.sin(t * 2 + i) * 0.2; pos[2] = p[2]
      alphaBatches[i % 2].add(pos, [0.6, 0.6, 0.6], t + i, alphaTints[i % 4])
    }
  }
  animate(0)
  const half = columns / 2
  const skyColor: Vec3 = [0.68, 0.82, 0.98]
  const groundColor: Vec3 = [0.32, 0.28, 0.26]
  const rimColor: Vec3 = [1, 0.92, 0.8]
  const fogColor: Vec3 = [0.13, 0.22, 0.29]
  return {
    batches: [ground, ...staticBatches, ...animatedBatches, ...alphaBatches],
    lighting: {
      direction: [-0.48, 0.8, 0.36],
      ambient: 0.3,
      ...(drop.has('hemi') ? {} : { skyColor, groundColor }),
      ...(drop.has('rim') ? {} : { rimColor, rimStrength: 0.3 }),
      ...(drop.has('fog') ? {} : { fogColor, fogNear: columns * 0.9, fogFar: columns * 2.6 }),
      ...(drop.has('spec') ? { specularStrength: 0 } : {}),
      points: drop.has('points') ? [] : [
        { position: [-half * 0.4, 1.5, 0], radius: Math.max(4, columns * 0.3), color: [1, 0.6, 0.3], intensity: 1.2 },
        { position: [half * 0.4, 1.5, half * 0.3], radius: Math.max(4, columns * 0.3), color: [0.4, 0.7, 1], intensity: 1 }
      ],
      shadows: { enabled: !drop.has('shadows'), center: [0, 0, 0], extent: Math.max(12, columns * 0.9), strength: 0.5 }
    },
    update: drop.has('anim') ? undefined : elapsedMs => animate(elapsedMs / 1000),
    camera: aspect => multiply(
      perspective(Math.PI / 3.4, aspect, 0.5, columns * 4),
      view([columns * 0.25, columns * 0.62, columns * 0.95], [0, 0, -columns * 0.08])
    )
  }
}

function buildScene(workload: Workload, count: number, columns: number): BenchmarkScene & { camera?: (aspect: number) => Matrix } {
  const drop = new Set((new URLSearchParams(location.search).get('drop') ?? '').split(',').filter(Boolean))
  if (workload === 'crownshard') return buildCrownshardScene(count, 'battle', drop)
  if (workload === 'crownshard-diorama') return buildCrownshardScene(count, 'diorama', drop)
  if (workload === 'game') {
    return buildGameScene(count, columns, drop)
  }

  const positions = Array.from({ length: count }, (_, i): Vec3 => [
    i % columns - columns / 2,
    (i * 43 % 83) * 0.013,
    Math.floor(i / columns) - columns / 2
  ])
  const halfCapacity = Math.max(1, Math.ceil(count / 2))

  if (workload === 'shadows' || workload === 'shadows-static') {
    const ground = instances(box, 1)
    ground.add([0, -0.55, 0], [columns * 1.45, 0.2, columns * 1.45], 0, groundTint)
    const casters = [instances(box, halfCapacity), instances(octahedron, halfCapacity)]
    const casterScale: Vec3 = [0.52, 0.95, 0.52]
    const casterPositions = positions.map(([x, y, z]): Vec3 => [x, 0.55 + y * 1.7, z])
    const populateCasters = (yaw: number) => {
      for (const batch of casters) batch.clear()
      for (let i = 0; i < count; i++) {
        casters[i % 2].add(casterPositions[i], casterScale, i * 0.71 + yaw, tints[i % 4])
      }
    }
    populateCasters(0)
    return {
      batches: [ground, ...casters],
      lighting: {
        direction: [-0.48, 0.8, 0.36],
        ambient: 0.32,
        skyColor: [0.68, 0.82, 0.98],
        groundColor: [0.22, 0.26, 0.3],
        shadows: {
          enabled: true,
          center: [0, 0, 0],
          extent: Math.max(12, columns * 0.85),
          bias: 0.0025,
          strength: 0.52,
          color: [0.16, 0.2, 0.32]
        }
      },
      update: workload === 'shadows' ? (elapsedMs => populateCasters(elapsedMs / 900)) : undefined
    }
  }

  if (workload === 'state-churn') {
    const meshes = getStateChurnMeshes()
    const meshCount = meshes.length
    const opaqueLayers = 4
    const opaqueCount = Math.max(1, Math.floor(count * 0.75))
    const alphaCount = Math.max(0, Math.floor((count - opaqueCount) / 2))
    const additiveCount = Math.max(0, count - opaqueCount - alphaCount)

    const opaqueCap = Math.max(1, Math.ceil(opaqueCount / (meshCount * opaqueLayers)))
    const alphaCap = Math.max(1, Math.ceil(Math.max(1, alphaCount) / meshCount))
    const additiveCap = Math.max(1, Math.ceil(Math.max(1, additiveCount) / meshCount))

    const opaqueBatches: InstanceBatch[] = []
    for (let layer = 0; layer < opaqueLayers; layer++) {
      for (let m = 0; m < meshCount; m++) {
        opaqueBatches.push(instances(meshes[m], opaqueCap))
      }
    }
    const alphaBatches = meshes.map(m => instances(m, { capacity: alphaCap, blend: 'alpha' }))
    const additiveBatches = meshes.map(m => instances(m, { capacity: additiveCap, blend: 'additive' }))

    // Interleave opaque meshes and alpha/additive batches to stress opaque mesh grouping
    // and VAO/bind-group/pipeline state caching.
    const batches: InstanceBatch[] = []
    for (let layer = 0; layer < opaqueLayers; layer++) {
      for (let m = 0; m < meshCount; m++) {
        batches.push(opaqueBatches[layer * meshCount + m])
      }
      if (layer === 1) {
        for (let m = 0; m < 4; m++) batches.push(alphaBatches[m], additiveBatches[m])
      } else if (layer === 3) {
        for (let m = 4; m < meshCount; m++) batches.push(alphaBatches[m], additiveBatches[m])
      }
    }

    const opaqueScale: Vec3 = [0.54, 0.68, 0.54]
    for (let i = 0; i < opaqueCount; i++) {
      opaqueBatches[i % opaqueBatches.length].add(positions[i], opaqueScale, i * 0.71, tints[i % 4])
    }

    const alphaScale: Vec3 = [0.62, 0.62, 0.62]
    const additiveScale: Vec3 = [0.46, 0.72, 0.46]
    const alphaStart = opaqueCount
    const additiveStart = opaqueCount + alphaCount
    const posScratch: [number, number, number] = [0, 0, 0]

    const populateBlended = (yaw: number) => {
      for (const batch of alphaBatches) batch.clear()
      for (const batch of additiveBatches) batch.clear()
      for (let i = 0; i < alphaCount; i++) {
        const p = positions[alphaStart + i]
        posScratch[0] = p[0]
        posScratch[1] = p[1] + 0.55 + Math.sin(yaw * 2 + i * 0.37) * 0.16
        posScratch[2] = p[2]
        alphaBatches[i % meshCount].add(posScratch, alphaScale, i * 0.53 + yaw, alphaTints[i % 4])
      }
      for (let i = 0; i < additiveCount; i++) {
        const p = positions[additiveStart + i]
        posScratch[0] = p[0]
        posScratch[1] = p[1] + 0.85 + Math.cos(yaw * 2.4 + i * 0.41) * 0.18
        posScratch[2] = p[2]
        additiveBatches[i % meshCount].add(posScratch, additiveScale, i * 0.61 - yaw, additiveTints[i % 4], 1)
      }
    }
    populateBlended(0)

    return {
      batches,
      update: elapsedMs => populateBlended(elapsedMs / 900)
    }
  }

  // Default workloads: static, dynamic, backdrop, post (preserves exact legacy batch layout)
  const batches = [instances(box, halfCapacity), instances(octahedron, halfCapacity)]
  const scale: Vec3 = [0.55, 0.65, 0.55]
  const populate = (yaw: number) => {
    for (const batch of batches) batch.clear()
    for (let i = 0; i < count; i++) {
      batches[i % 2].add(positions[i], scale, i * 0.71 + yaw, tints[i % 4])
    }
  }
  populate(0)
  return {
    batches,
    update: workload === 'dynamic' ? (elapsedMs => populate(elapsedMs / 900)) : undefined
  }
}

function applyQueryParams(): boolean {
  const params = new URLSearchParams(location.search)
  const setSelect = (name: string, raw: string | null, allowDynamic = false) => {
    if (!raw) return
    const select = config.elements.namedItem(name)
    if (!(select instanceof HTMLSelectElement)) return
    const hasOption = Array.from(select.options).some(opt => opt.value === raw)
    if (!hasOption && allowDynamic) {
      const opt = document.createElement('option')
      opt.value = raw
      opt.textContent = raw
      select.append(opt)
    }
    if (hasOption || allowDynamic) select.value = raw
  }
  setSelect('backend', params.get('backend'))
  const countParam = params.get('count')
  if (countParam && Number.isInteger(Number(countParam)) && Number(countParam) > 0) {
    setSelect('count', countParam, true)
  }
  setSelect('workload', params.get('workload'))
  setSelect('pacing', params.get('pacing'))
  setSelect('stress', params.get('stress'))
  return params.get('autorun') === '1'
}

declare global {
  interface Window {
    __ridgetopBenchmark?: Record<string, unknown> | null
    __ridgetopBenchmarkError?: string | null
  }
}

let heldCleanup: (() => void) | null = null

config.addEventListener('submit', async event => {
  event.preventDefault()
  heldCleanup?.()
  heldCleanup = null
  const options = new FormData(config)
  const backend = parseBackend(options.get('backend'))
  const count = Number(options.get('count'))
  const workload = parseWorkload(options.get('workload'))
  const pacing = parsePacing(options.get('pacing'))
  const stress = parseStress(options.get('stress'))
  const params = new URLSearchParams(location.search)
  const sizeMode = parseSize(params.get('size'))
  const pixelRatio = parsePixelRatio(params.get('dpr'))
  const durationMs = parseDuration(params.get('duration'))
  const warmupMs = 1000
  window.__ridgetopBenchmark = null
  window.__ridgetopBenchmarkError = null
  runButton.disabled = true
  if (!download.hidden) URL.revokeObjectURL(download.href)
  download.hidden = true
  result.textContent = 'Running…'
  const canvas = document.createElement('canvas')
  if (sizeMode === 'fill') {
    // Cover the whole layout viewport like a full-screen mobile game.
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;z-index:9999;display:block'
  } else {
    canvas.width = width
    canvas.height = height
    canvas.style.width = width + 'px'
    canvas.style.height = height + 'px'
    canvas.style.maxWidth = 'none'
  }
  requireElement('#viewport').replaceChildren(canvas)
  let renderer: LowPolyRenderer | undefined
  let benchBackdrop: ProceduralShader | undefined
  let benchPost: ProceduralShader | undefined
  let channel: MessageChannel | undefined
  try {
    const columns = Math.ceil(Math.sqrt(count))
    const scene = buildScene(workload, count, columns)
    const timestampQueryCapable = (backend === 'webgpu' || backend === 'auto') ? await probeWebGpuTimestampQuery() : false
    const antialias = params.get('msaa') !== '0'
    const shadowRes = Number(params.get('shadowres') ?? '')
    const lighting = scene.lighting?.shadows && Number.isFinite(shadowRes) && shadowRes >= 128
      ? { ...scene.lighting, shadows: { ...scene.lighting.shadows, resolution: shadowRes } }
      : scene.lighting
    const adaptiveResolution = params.get('adaptive') === '1'
    const rendererOptions = { backend, pixelRatio, lighting, antialias, adaptiveResolution }
    renderer = await createLowPolyRenderer(canvas, rendererOptions)
    if (scene.backdrop) {
      benchBackdrop = scene.backdrop
      renderer.setBackdrop(benchBackdrop)
    } else if (workload === 'backdrop' || workload === 'post') {
      benchBackdrop = createShader({ source: BENCH_BACKDROP_GLSL, resolutionScale: 0.5, fallbackColor: clear, label: 'bench-sky' })
      renderer.setBackdrop(benchBackdrop)
    }
    if (scene.post) {
      benchPost = scene.post
      renderer.setPostProcess(benchPost)
    } else if (workload === 'post') {
      benchPost = createShader({ source: BENCH_POST_GLSL, mode: 'post', label: 'bench-vignette' })
      renderer.setPostProcess(benchPost)
    }
    const name = renderer.name
    const gpuTimestampQuerySupported = name === 'WebGPU' && timestampQueryCapable
    const aspect = Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight)
    const camera = scene.camera
      ? scene.camera(aspect)
      : multiply(
        orthographic(columns * 1.7, columns * 1.7 / aspect, 1, 900),
        view([columns * 0.38, columns * 1.5, columns * 1.1], [0, 0, 0])
      )
    const gpuSync = pacing === 'sync' ? createGpuSync(renderer.canvas, name) : null
    const gpuSyncSamples: number[] = []

    if (pacing !== 'raf') channel = new MessageChannel()
    const nextUnthrottled = () => new Promise<number>(resolve => {
      if (!channel) {
        resolve(performance.now())
        return
      }
      channel.port2.onmessage = () => resolve(performance.now())
      channel.port1.postMessage(null)
    })

    const cpu: number[] = []
    const frame: number[] = []
    let stats: Readonly<RenderStats> = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
    const start = pacing === 'raf' ? await nextFrame() : performance.now()
    let previous = start
    let lastPaintYield = start
    let unthrottledBurst = 0
    for (;;) {
      let now: number
      if (pacing === 'raf') {
        now = await nextFrame()
      } else if (pacing === 'sync') {
        // Present periodically so compositing stays live, but measure frames back-to-back.
        now = await nextUnthrottled()
        if (now - lastPaintYield >= 100) {
          await nextFrame()
          lastPaintYield = performance.now()
          previous = lastPaintYield
          now = lastPaintYield
        }
      } else {
        // Cap back-to-back MessageChannel bursts per vsync so fast GPU backends never flood
        // Chromium's command buffer before the compositor presents and applies swap backpressure.
        now = await nextUnthrottled()
        if (++unthrottledBurst >= 4 || now - lastPaintYield >= 16) {
          unthrottledBurst = 0
          await nextFrame()
          lastPaintYield = performance.now()
          previous = lastPaintYield
          now = lastPaintYield
        }
      }
      if (renderer.name !== name) throw new Error('The selected device was lost during the run.')
      if (document.hidden) throw new Error('Keep the benchmark tab visible.')
      const elapsed = now - start
      const at = performance.now()
      scene.update?.(elapsed)
      let frameUploadBytes = 0
      for (let pass = 0; pass < stress; pass++) {
        // Every stress pass represents a full animated frame (fresh uploads + shadow pass)
        // in both GPU-synced and unthrottled modes.
        if (pass > 0) scene.update?.(elapsed + pass * 16.7)
        stats = renderer.render(camera, scene.batches, clear)
        frameUploadBytes += stats.uploadBytes
      }
      const cpuDuration = performance.now() - at
      if (gpuSync) {
        await gpuSync()
        if (elapsed >= warmupMs) gpuSyncSamples.push(performance.now() - at)
      }
      if (elapsed >= warmupMs) {
        cpu.push(cpuDuration)
        frame.push(pacing === 'raf' ? now - previous : Math.max(cpuDuration, performance.now() - previous))
      }
      previous = pacing === 'raf' ? now : performance.now()
      if (elapsed >= warmupMs + durationMs && cpu.length > 0) {
        stats = { ...stats, uploadBytes: frameUploadBytes }
        break
      }
    }
    const rawCpuMedian = rawPercentile(cpu, 0.5)
    const rawFrameMedian = rawPercentile(frame, 0.5)
    const cpuMedianMs = Number(rawCpuMedian.toFixed(2))
    const cpuP95Ms = percentile(cpu, 0.95)
    const frameMedianMs = Number(rawFrameMedian.toFixed(2))
    const frameP95Ms = percentile(frame, 0.95)
    const cpuPerPassMedianMs = Number((rawCpuMedian / stress).toFixed(3))
    const framePerPassMedianMs = Number((rawFrameMedian / stress).toFixed(3))
    const rawGpuSyncMedian = gpuSync ? rawPercentile(gpuSyncSamples, 0.5) : null
    const measurements = {
      backend: name,
      workload,
      width: renderer.canvas.width,
      height: renderer.canvas.height,
      count,
      ...stats,
      samples: frame.length,
      cpuMedianMs,
      cpuP95Ms,
      frameMedianMs,
      frameP95Ms,
      browser: navigator.userAgent,
      pacing,
      stress,
      batchCount: scene.batches.length,
      cpuPerPassMedianMs,
      framePerPassMedianMs,
      effectiveDrawCalls: stats.drawCalls * stress,
      effectiveTriangles: stats.triangles * stress,
      gpuInfo: renderer.gpuInfo,
      gpuTimestampQuerySupported,
      sizeMode,
      pixelRatio,
      antialias,
      adaptiveResolution,
      finalPixelRatio: renderer.pixelRatio ?? null,
      devicePixelRatio: globalThis.devicePixelRatio || 1,
      durationMs,
      gpuSyncMedianMs: rawGpuSyncMedian !== null ? Number(rawGpuSyncMedian.toFixed(2)) : null,
      gpuSyncP95Ms: gpuSync ? percentile(gpuSyncSamples, 0.95) : null,
      gpuSyncPerPassMedianMs: rawGpuSyncMedian !== null ? Number((rawGpuSyncMedian / stress).toFixed(3)) : null
    }
    window.__ridgetopBenchmark = measurements
    const { triangles, samples, drawCalls, uploadBytes } = measurements
    const modeSuffix = pacing !== 'raf' || stress > 1
      ? ` · ${pacing}${stress > 1 ? ` ${stress}× (${cpuPerPassMedianMs} ms/pass)` : ''}`
      : ''
    const syncSuffix = measurements.gpuSyncMedianMs !== null ? ` · GPU-synced ${measurements.gpuSyncMedianMs} ms median` : ''
    result.textContent = `${name} · ${triangles.toLocaleString()} triangles · ${drawCalls} draws · ${uploadBytes.toLocaleString()} bytes uploaded per frame · CPU ${cpuMedianMs} ms median / ${cpuP95Ms} ms p95 · frame p95 ${frameP95Ms} ms (${samples} samples)${modeSuffix}${syncSuffix}`
    const blob = new Blob([JSON.stringify(measurements, null, 2)], { type: 'application/json' })
    download.href = URL.createObjectURL(blob)
    download.hidden = false
  } catch (error) {
    result.textContent = error instanceof Error ? error.message : String(error)
    window.__ridgetopBenchmarkError = result.textContent
  } finally {
    channel?.port1.close()
    channel?.port2.close()
    const cleanup = () => {
      benchBackdrop?.dispose()
      benchPost?.dispose()
      renderer?.dispose()
    }
    // `hold=1` keeps the last frame on screen for screenshots and disposes it on the next run.
    if (params.get('hold') === '1') {
      heldCleanup = cleanup
    } else {
      cleanup()
    }
    runButton.disabled = false
  }
})

if (applyQueryParams()) {
  config.requestSubmit()
}
