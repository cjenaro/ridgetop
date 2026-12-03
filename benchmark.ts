import type { Backend, Color, InstanceBatch, LightingOptions, Mesh, ProceduralShader, RenderStats, Vec3 } from 'ridgetop'
import {
  bevelBox, box, capsuleMesh, chamferedPrism, color, createLowPolyRenderer, createShader,
  cylinder, instances, multiply, octahedron, orthographic, scallopedCone, view, wedgeMesh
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

type Workload = 'static' | 'dynamic' | 'shadows' | 'shadows-static' | 'state-churn' | 'backdrop' | 'post'
type Pacing = 'raf' | 'unthrottled'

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

function percentile(values: number[], fraction: number) {
  if (values.length === 0) return 0
  values.sort((a, b) => a - b)
  return Number(values[Math.max(0, Math.ceil(values.length * fraction) - 1)].toFixed(2))
}

function parseBackend(value: FormDataEntryValue | null): Backend {
  if (value === 'auto' || value === 'webgpu' || value === 'webgl2' || value === 'canvas') return value
  throw new Error('Unknown renderer backend: ' + String(value))
}

function parseWorkload(value: FormDataEntryValue | null): Workload {
  if (
    value === 'static' || value === 'dynamic' || value === 'shadows' ||
    value === 'shadows-static' || value === 'state-churn' ||
    value === 'backdrop' || value === 'post'
  ) {
    return value
  }
  throw new Error('Unknown benchmark workload: ' + String(value))
}

function parsePacing(value: FormDataEntryValue | null): Pacing {
  if (value === null || value === '' || value === 'raf') return 'raf'
  if (value === 'unthrottled') return 'unthrottled'
  throw new Error('Unknown pacing mode: ' + String(value))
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
  update?: (elapsedMs: number) => void
}

function buildScene(workload: Workload, count: number, columns: number): BenchmarkScene {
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

config.addEventListener('submit', async event => {
  event.preventDefault()
  const options = new FormData(config)
  const backend = parseBackend(options.get('backend'))
  const count = Number(options.get('count'))
  const workload = parseWorkload(options.get('workload'))
  const pacing = parsePacing(options.get('pacing'))
  const stress = parseStress(options.get('stress'))
  runButton.disabled = true
  if (!download.hidden) URL.revokeObjectURL(download.href)
  download.hidden = true
  result.textContent = 'Running…'
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.style.width = width + 'px'
  canvas.style.maxWidth = 'none'
  requireElement('#viewport').replaceChildren(canvas)
  let renderer
  let benchBackdrop: ProceduralShader | undefined
  let benchPost: ProceduralShader | undefined
  let channel: MessageChannel | undefined
  try {
    const columns = Math.ceil(Math.sqrt(count))
    const scene = buildScene(workload, count, columns)
    const timestampQueryCapable = (backend === 'webgpu' || backend === 'auto') ? await probeWebGpuTimestampQuery() : false
    renderer = await createLowPolyRenderer(canvas, { backend, pixelRatio: 1, lighting: scene.lighting })
    if (workload === 'backdrop' || workload === 'post') {
      benchBackdrop = createShader({ source: BENCH_BACKDROP_GLSL, resolutionScale: 0.5, fallbackColor: clear, label: 'bench-sky' })
      renderer.setBackdrop(benchBackdrop)
    }
    if (workload === 'post') {
      benchPost = createShader({ source: BENCH_POST_GLSL, mode: 'post', label: 'bench-vignette' })
      renderer.setPostProcess(benchPost)
    }
    const name = renderer.name
    const gpuTimestampQuerySupported = name === 'WebGPU' && timestampQueryCapable
    const camera = multiply(
      orthographic(columns * 1.7, columns * 1.7 * height / width, 1, 900),
      view([columns * 0.38, columns * 1.5, columns * 1.1], [0, 0, 0])
    )

    if (pacing === 'unthrottled') channel = new MessageChannel()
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
    for (;;) {
      let now: number
      if (pacing === 'raf') {
        now = await nextFrame()
      } else {
        now = await nextUnthrottled()
        if (now - lastPaintYield >= 32) {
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
        stats = renderer.render(camera, scene.batches, clear)
        frameUploadBytes += stats.uploadBytes
      }
      const cpuDuration = performance.now() - at
      if (elapsed >= 1000) {
        cpu.push(cpuDuration)
        frame.push(pacing === 'raf' ? now - previous : Math.max(cpuDuration, performance.now() - previous))
      }
      previous = pacing === 'raf' ? now : performance.now()
      if (elapsed >= 4000 && cpu.length > 0) {
        stats = { ...stats, uploadBytes: frameUploadBytes }
        break
      }
    }
    const cpuMedianMs = percentile(cpu, 0.5)
    const cpuP95Ms = percentile(cpu, 0.95)
    const frameMedianMs = percentile(frame, 0.5)
    const frameP95Ms = percentile(frame, 0.95)
    const cpuPerPassMedianMs = Number((cpuMedianMs / stress).toFixed(2))
    const framePerPassMedianMs = Number((frameMedianMs / stress).toFixed(2))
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
      gpuTimestampQuerySupported
    }
    const { triangles, samples, drawCalls, uploadBytes } = measurements
    const modeSuffix = pacing !== 'raf' || stress > 1
      ? ` · ${pacing}${stress > 1 ? ` ${stress}× (${cpuPerPassMedianMs} ms/pass)` : ''}`
      : ''
    result.textContent = `${name} · ${triangles.toLocaleString()} triangles · ${drawCalls} draws · ${uploadBytes.toLocaleString()} bytes uploaded per frame · CPU ${cpuMedianMs} ms median / ${cpuP95Ms} ms p95 · frame p95 ${frameP95Ms} ms (${samples} samples)${modeSuffix}`
    const blob = new Blob([JSON.stringify(measurements, null, 2)], { type: 'application/json' })
    download.href = URL.createObjectURL(blob)
    download.hidden = false
  } catch (error) {
    result.textContent = error instanceof Error ? error.message : String(error)
  } finally {
    channel?.port1.close()
    channel?.port2.close()
    benchBackdrop?.dispose()
    benchPost?.dispose()
    renderer?.dispose()
    runButton.disabled = false
  }
})

if (applyQueryParams()) {
  config.requestSubmit()
}
