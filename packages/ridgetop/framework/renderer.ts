import { cameraDepth, createAlphaSorter, multiply, orthographic, view } from './geometry.ts'
import { frustum, visible } from './instances.ts'
import { parseHexRgba } from './sprite-sheet.ts'
import type {
  BlendMode, Color, InstanceBatch, LightingInput, LightingOptions, Matrix, Mesh,
  PreparedLighting, RenderStats, Vec3
} from './types.ts'

export const LIGHT_FLOATS = 72
export const GPU_LIGHT_FLOATS = 88
export const SHADOW_MAP_SIZE = 2048

const DEFAULT_SPECULAR_STRENGTH = 0.14
const DEFAULT_SPECULAR_POWER = 32
const DEFAULT_FILMIC_THRESHOLD = 0.85
const DEFAULT_SHADOW_NORMAL_BIAS = 1.5

const OFF_SUN_DIR = 0
const OFF_SUN_COLOR = 4
const OFF_FOG = 8
const OFF_FOG_EXTRA = 12
const OFF_POINT_POS = 16
const OFF_POINT_COL = 32
const OFF_SKY_HEMI = 48
const OFF_GROUND_TOON = 52
const OFF_RIM = 56
const OFF_SHADOW_CENTER = 60
const OFF_SHADOW_PARAMS = 64
const OFF_SHADOW_COLOR = 68
const OFF_LIGHT_MATRIX = 72

const IDENTITY_MATRIX: Matrix = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
])

export function color(hex: string): Color {
  try {
    const [r, g, b, a] = parseHexRgba(hex, true)
    return [r / 255, g / 255, b / 255, a / 255]
  } catch {
    throw new RangeError('Invalid hex color: ' + hex)
  }
}

function resetDefaultLight(out: Float32Array<ArrayBuffer>) {
  out.fill(0)
  out[OFF_SUN_DIR] = -0.48
  out[OFF_SUN_DIR + 1] = 0.8
  out[OFF_SUN_DIR + 2] = 0.36
  out[OFF_SUN_DIR + 3] = 0.52
  out[OFF_SUN_COLOR] = 1
  out[OFF_SUN_COLOR + 1] = 1
  out[OFF_SUN_COLOR + 2] = 1
  out[OFF_SUN_COLOR + 3] = 0
  out[OFF_FOG_EXTRA + 1] = DEFAULT_SPECULAR_STRENGTH
  out[OFF_FOG_EXTRA + 2] = DEFAULT_SPECULAR_POWER
  out[OFF_FOG_EXTRA + 3] = DEFAULT_FILMIC_THRESHOLD
}

export function packLighting(
  options: LightingOptions = {},
  prev?: Float32Array<ArrayBuffer>,
  dest?: Float32Array<ArrayBuffer>
): Float32Array<ArrayBuffer> {
  const out = dest && dest.length >= LIGHT_FLOATS ? dest : new Float32Array(LIGHT_FLOATS)
  if (prev && prev !== out) {
    out.fill(0)
    if (prev.length >= 48) out.set(prev.subarray(0, Math.min(prev.length, LIGHT_FLOATS)))
    else resetDefaultLight(out)
  } else if (!prev) {
    resetDefaultLight(out)
  }
  const direction = options.direction ?? [out[OFF_SUN_DIR], out[OFF_SUN_DIR + 1], out[OFF_SUN_DIR + 2]]
  const ambient = options.ambient ?? out[OFF_SUN_DIR + 3]
  const [x, y, z] = direction
  const length = Math.hypot(x, y, z)
  if (!length || !Number.isFinite(length) || !(ambient >= 0 && ambient <= 1)) {
    throw new RangeError('Expected a nonzero light direction and ambient in the range 0–1')
  }
  out[OFF_SUN_DIR] = x / length
  out[OFF_SUN_DIR + 1] = y / length
  out[OFF_SUN_DIR + 2] = z / length
  out[OFF_SUN_DIR + 3] = ambient

  if (options.color) {
    out[OFF_SUN_COLOR] = options.color[0]
    out[OFF_SUN_COLOR + 1] = options.color[1]
    out[OFF_SUN_COLOR + 2] = options.color[2]
  }
  if (options.fogColor) {
    out[OFF_FOG] = options.fogColor[0]
    out[OFF_FOG + 1] = options.fogColor[1]
    out[OFF_FOG + 2] = options.fogColor[2]
  }
  if (options.fogNear !== undefined || options.fogFar !== undefined) {
    const prevNear = out[OFF_FOG + 3]
    const near = options.fogNear ?? prevNear
    const far = options.fogFar ?? (out[OFF_FOG_EXTRA] > 0 ? prevNear + 1 / out[OFF_FOG_EXTRA] : near)
    out[OFF_FOG + 3] = Number.isFinite(near) ? near : 0
    out[OFF_FOG_EXTRA] = Number.isFinite(far) && far > near ? 1 / (far - near) : 0
  }
  if (options.points !== undefined) {
    const count = Math.min(4, options.points.length)
    out[OFF_SUN_COLOR + 3] = count
    for (let i = 0; i < 4; i++) {
      const pBase = OFF_POINT_POS + i * 4
      const cBase = OFF_POINT_COL + i * 4
      if (i < count) {
        const pt = options.points[i]
        const rad = Math.max(0.05, pt.radius)
        out[pBase] = pt.position[0]
        out[pBase + 1] = pt.position[1]
        out[pBase + 2] = pt.position[2]
        out[pBase + 3] = 1 / (rad * rad)
        out[cBase] = pt.color[0]
        out[cBase + 1] = pt.color[1]
        out[cBase + 2] = pt.color[2]
        out[cBase + 3] = pt.intensity ?? 1
      } else {
        out[pBase] = out[pBase + 1] = out[pBase + 2] = out[pBase + 3] = 0
        out[cBase] = out[cBase + 1] = out[cBase + 2] = out[cBase + 3] = 0
      }
    }
  }
  if (options.skyColor || options.groundColor) {
    const hadHemi = out[OFF_SKY_HEMI + 3] > 0
    const sky = options.skyColor ?? (hadHemi ? [out[OFF_SKY_HEMI], out[OFF_SKY_HEMI + 1], out[OFF_SKY_HEMI + 2]] : [0.72, 0.84, 0.98])
    const ground = options.groundColor ?? (hadHemi ? [out[OFF_GROUND_TOON], out[OFF_GROUND_TOON + 1], out[OFF_GROUND_TOON + 2]] : [0.36, 0.30, 0.28])
    out[OFF_SKY_HEMI] = sky[0]
    out[OFF_SKY_HEMI + 1] = sky[1]
    out[OFF_SKY_HEMI + 2] = sky[2]
    out[OFF_SKY_HEMI + 3] = 1
    out[OFF_GROUND_TOON] = ground[0]
    out[OFF_GROUND_TOON + 1] = ground[1]
    out[OFF_GROUND_TOON + 2] = ground[2]
  }
  if (options.toonSteps !== undefined) {
    out[OFF_GROUND_TOON + 3] = Number.isFinite(options.toonSteps) && options.toonSteps >= 2 ? Math.floor(options.toonSteps) : 0
  }
  if (options.rimColor !== undefined) {
    out[OFF_RIM] = options.rimColor[0]
    out[OFF_RIM + 1] = options.rimColor[1]
    out[OFF_RIM + 2] = options.rimColor[2]
  }
  if (options.rimStrength !== undefined) {
    out[OFF_RIM + 3] = Number.isFinite(options.rimStrength) ? Math.max(0, Math.min(1, options.rimStrength)) : 0
    if (out[OFF_RIM + 3] > 0 && out[OFF_RIM] === 0 && out[OFF_RIM + 1] === 0 && out[OFF_RIM + 2] === 0) {
      out[OFF_RIM] = 1
      out[OFF_RIM + 1] = 1
      out[OFF_RIM + 2] = 1
    }
  }
  if (options.specularStrength !== undefined) {
    out[OFF_FOG_EXTRA + 1] = Number.isFinite(options.specularStrength)
      ? Math.max(0, Math.min(1, options.specularStrength))
      : DEFAULT_SPECULAR_STRENGTH
  }
  if (options.specularPower !== undefined) {
    out[OFF_FOG_EXTRA + 2] = Number.isFinite(options.specularPower)
      ? Math.max(2, Math.min(256, options.specularPower))
      : DEFAULT_SPECULAR_POWER
  }
  if (options.filmicThreshold !== undefined) {
    out[OFF_FOG_EXTRA + 3] = Number.isFinite(options.filmicThreshold)
      ? Math.max(0, Math.min(1, options.filmicThreshold))
      : DEFAULT_FILMIC_THRESHOLD
  }
  if (options.shadows !== undefined) {
    const sh = options.shadows
    const hadShadow = out[OFF_SHADOW_PARAMS + 3] > 0.5
    const enabled = sh.enabled !== undefined ? (sh.enabled ? 1 : 0) : out[OFF_SHADOW_PARAMS]
    const prevExt = out[OFF_SHADOW_CENTER + 3] > 0 ? out[OFF_SHADOW_CENTER + 3] : 24
    const prevRes = hadShadow && out[OFF_SHADOW_PARAMS + 3] >= 64 ? out[OFF_SHADOW_PARAMS + 3] : SHADOW_MAP_SIZE
    const resolution = sh.resolution !== undefined && Number.isFinite(sh.resolution)
      ? Math.max(128, Math.min(4096, Math.round(sh.resolution)))
      : prevRes
    out[OFF_SHADOW_CENTER] = sh.center ? sh.center[0] : out[OFF_SHADOW_CENTER]
    out[OFF_SHADOW_CENTER + 1] = sh.center ? sh.center[1] : out[OFF_SHADOW_CENTER + 1]
    out[OFF_SHADOW_CENTER + 2] = sh.center ? sh.center[2] : out[OFF_SHADOW_CENTER + 2]
    out[OFF_SHADOW_CENTER + 3] = sh.extent !== undefined && Number.isFinite(sh.extent) && sh.extent > 1 ? sh.extent : prevExt
    out[OFF_SHADOW_PARAMS] = enabled
    out[OFF_SHADOW_PARAMS + 1] = sh.bias !== undefined && Number.isFinite(sh.bias) ? Math.max(0.0001, sh.bias) : (hadShadow ? out[OFF_SHADOW_PARAMS + 1] : 0.0028)
    out[OFF_SHADOW_PARAMS + 2] = sh.strength !== undefined && Number.isFinite(sh.strength) ? Math.max(0, Math.min(1, sh.strength)) : (hadShadow ? out[OFF_SHADOW_PARAMS + 2] : 0.46)
    out[OFF_SHADOW_PARAMS + 3] = resolution
    if (sh.color) {
      out[OFF_SHADOW_COLOR] = sh.color[0]
      out[OFF_SHADOW_COLOR + 1] = sh.color[1]
      out[OFF_SHADOW_COLOR + 2] = sh.color[2]
    } else if (!hadShadow) {
      out[OFF_SHADOW_COLOR] = 0.22
      out[OFF_SHADOW_COLOR + 1] = 0.28
      out[OFF_SHADOW_COLOR + 2] = 0.42
    }
    out[OFF_SHADOW_COLOR + 3] = sh.normalBias !== undefined && Number.isFinite(sh.normalBias)
      ? Math.max(0, Math.min(8, sh.normalBias))
      : (hadShadow ? out[OFF_SHADOW_COLOR + 3] : DEFAULT_SHADOW_NORMAL_BIAS)
  }
  return out
}

const _shadowProj: Matrix = new Float32Array(16)
const _shadowView: Matrix = new Float32Array(16)
const _shadowEye: [number, number, number] = [0, 0, 0]
const _shadowTarget: [number, number, number] = [0, 0, 0]
const _shadowUpY: Vec3 = [0, 1, 0]
const _shadowUpZ: Vec3 = [0, 0, 1]

function buildShadowMatrix(
  lx: number, ly: number, lz: number,
  cx: number, cy: number, cz: number,
  extent: number,
  resolution = SHADOW_MAP_SIZE,
  out?: Matrix
): Matrix {
  const clampedY = Math.max(0.22, ly)
  const len = Math.hypot(lx, clampedY, lz) || 1
  const dx = lx / len, dy = clampedY / len, dz = lz / len
  const safeExtent = extent > 1 ? extent : 24
  const safeRes = Number.isFinite(resolution) && resolution >= 64 ? Math.round(resolution) : SHADOW_MAP_SIZE
  const dist = safeExtent * 2.2
  const up = Math.abs(dy) > 0.96 ? _shadowUpZ : _shadowUpY

  // Compute light-space right (x) and up (y) basis vectors to snap shadow center to texel increments.
  let xx = up[1] * dz - up[2] * dy
  let xy = up[2] * dx - up[0] * dz
  let xz = up[0] * dy - up[1] * dx
  const xLen = Math.hypot(xx, xy, xz) || 1
  xx /= xLen; xy /= xLen; xz /= xLen
  const yx = dy * xz - dz * xy
  const yy = dz * xx - dx * xz
  const yz = dx * xy - dy * xx

  const texelSize = (safeExtent * 2) / safeRes
  const lxCenter = cx * xx + cy * xy + cz * xz
  const lyCenter = cx * yx + cy * yy + cz * yz
  const dxSnap = Math.round(lxCenter / texelSize) * texelSize - lxCenter
  const dySnap = Math.round(lyCenter / texelSize) * texelSize - lyCenter
  const scx = cx + dxSnap * xx + dySnap * yx
  const scy = cy + dxSnap * xy + dySnap * yy
  const scz = cz + dxSnap * xz + dySnap * yz

  _shadowTarget[0] = scx; _shadowTarget[1] = scy; _shadowTarget[2] = scz
  _shadowEye[0] = scx + dx * dist; _shadowEye[1] = scy + dy * dist; _shadowEye[2] = scz + dz * dist
  orthographic(safeExtent * 2, safeExtent * 2, 0.5, safeExtent * 4.6, _shadowProj)
  view(_shadowEye, _shadowTarget, up, _shadowView)
  return multiply(_shadowProj, _shadowView, out)
}

/** Build an orthographic directional sun view-projection matrix for shadow mapping. */
export function computeShadowMatrix(light: Float32Array | PreparedLighting): Matrix {
  if (light instanceof Float32Array) {
    const res = light[OFF_SHADOW_PARAMS + 3] >= 64 ? light[OFF_SHADOW_PARAMS + 3] : SHADOW_MAP_SIZE
    return buildShadowMatrix(
      light[OFF_SUN_DIR], light[OFF_SUN_DIR + 1], light[OFF_SUN_DIR + 2],
      light[OFF_SHADOW_CENTER] || 0, light[OFF_SHADOW_CENTER + 1] || 0, light[OFF_SHADOW_CENTER + 2] || 0,
      light[OFF_SHADOW_CENTER + 3],
      res
    )
  }
  return buildShadowMatrix(
    light.sunDir[0], light.sunDir[1], light.sunDir[2],
    light.shadowCenter[0], light.shadowCenter[1], light.shadowCenter[2],
    light.shadowExtent,
    light.shadowResolution
  )
}

interface MutablePointLight {
  x: number
  y: number
  z: number
  invRadiusSq: number
  r: number
  g: number
  b: number
  intensity: number
}

export interface LightingState extends PreparedLighting {
  update(next: LightingOptions): void
}

function createPreparedLightingFromBuffer(packed: Float32Array<ArrayBuffer>): LightingState {
  const gpuUniforms = new Float32Array(GPU_LIGHT_FLOATS)
  const lightMatrix = new Float32Array(IDENTITY_MATRIX)
  const lightPlanes = new Float32Array(24)
  const sunDir: [number, number, number] = [0, 1, 0]
  const sunColor: [number, number, number] = [1, 1, 1]
  const fogColor: [number, number, number] = [0, 0, 0]
  const skyColor: [number, number, number] = [0, 0, 0]
  const groundColor: [number, number, number] = [0, 0, 0]
  const rimColor: [number, number, number] = [0, 0, 0]
  const shadowCenter: [number, number, number] = [0, 0, 0]
  const shadowColor: [number, number, number] = [0.22, 0.28, 0.42]
  const points: MutablePointLight[] = [
    { x: 0, y: 0, z: 0, invRadiusSq: 0, r: 0, g: 0, b: 0, intensity: 0 },
    { x: 0, y: 0, z: 0, invRadiusSq: 0, r: 0, g: 0, b: 0, intensity: 0 },
    { x: 0, y: 0, z: 0, invRadiusSq: 0, r: 0, g: 0, b: 0, intensity: 0 },
    { x: 0, y: 0, z: 0, invRadiusSq: 0, r: 0, g: 0, b: 0, intensity: 0 }
  ]
  const views = {
    sunDir: packed.subarray(OFF_SUN_DIR, OFF_SUN_DIR + 4),
    sunColor: packed.subarray(OFF_SUN_COLOR, OFF_SUN_COLOR + 4),
    fog: packed.subarray(OFF_FOG, OFF_FOG + 4),
    fogExtra: packed.subarray(OFF_FOG_EXTRA, OFF_FOG_EXTRA + 4),
    pointPos: packed.subarray(OFF_POINT_POS, OFF_POINT_POS + 16),
    pointCol: packed.subarray(OFF_POINT_COL, OFF_POINT_COL + 16),
    skyHemi: packed.subarray(OFF_SKY_HEMI, OFF_SKY_HEMI + 4),
    groundToon: packed.subarray(OFF_GROUND_TOON, OFF_GROUND_TOON + 4),
    rimLight: packed.subarray(OFF_RIM, OFF_RIM + 4),
    shadowParams: packed.subarray(OFF_SHADOW_PARAMS, OFF_SHADOW_PARAMS + 4),
    shadowColor: packed.subarray(OFF_SHADOW_COLOR, OFF_SHADOW_COLOR + 4)
  }

  let ambient = 0.52
  let fogNear = 0
  let invFogSpan = 0
  let pointCount = 0
  let hasHemi = false
  let toonSteps = 0
  let rimStrength = 0
  let specularStrength = DEFAULT_SPECULAR_STRENGTH
  let specularPower = DEFAULT_SPECULAR_POWER
  let filmicThreshold = DEFAULT_FILMIC_THRESHOLD
  let shadowsEnabled = false
  let shadowExtent = 24
  let shadowBias = 0.0028
  let shadowStrength = 0.46
  let shadowResolution = SHADOW_MAP_SIZE
  let shadowNormalBias = DEFAULT_SHADOW_NORMAL_BIAS
  let revision = 0

  function sync() {
    sunDir[0] = packed[OFF_SUN_DIR]
    sunDir[1] = packed[OFF_SUN_DIR + 1]
    sunDir[2] = packed[OFF_SUN_DIR + 2]
    ambient = packed[OFF_SUN_DIR + 3]
    sunColor[0] = packed[OFF_SUN_COLOR]
    sunColor[1] = packed[OFF_SUN_COLOR + 1]
    sunColor[2] = packed[OFF_SUN_COLOR + 2]
    pointCount = Math.max(0, Math.min(4, Math.round(packed[OFF_SUN_COLOR + 3])))
    fogColor[0] = packed[OFF_FOG]
    fogColor[1] = packed[OFF_FOG + 1]
    fogColor[2] = packed[OFF_FOG + 2]
    fogNear = packed[OFF_FOG + 3]
    invFogSpan = packed[OFF_FOG_EXTRA]
    specularStrength = packed[OFF_FOG_EXTRA + 1]
    specularPower = packed[OFF_FOG_EXTRA + 2] > 0 ? packed[OFF_FOG_EXTRA + 2] : DEFAULT_SPECULAR_POWER
    filmicThreshold = packed[OFF_FOG_EXTRA + 3]
    for (let i = 0; i < 4; i++) {
      const pBase = OFF_POINT_POS + i * 4
      const cBase = OFF_POINT_COL + i * 4
      const pt = points[i]
      pt.x = packed[pBase]
      pt.y = packed[pBase + 1]
      pt.z = packed[pBase + 2]
      pt.invRadiusSq = packed[pBase + 3]
      pt.r = packed[cBase]
      pt.g = packed[cBase + 1]
      pt.b = packed[cBase + 2]
      pt.intensity = packed[cBase + 3]
    }
    hasHemi = packed[OFF_SKY_HEMI + 3] > 0.5
    skyColor[0] = hasHemi ? packed[OFF_SKY_HEMI] : 0
    skyColor[1] = hasHemi ? packed[OFF_SKY_HEMI + 1] : 0
    skyColor[2] = hasHemi ? packed[OFF_SKY_HEMI + 2] : 0
    groundColor[0] = hasHemi ? packed[OFF_GROUND_TOON] : 0
    groundColor[1] = hasHemi ? packed[OFF_GROUND_TOON + 1] : 0
    groundColor[2] = hasHemi ? packed[OFF_GROUND_TOON + 2] : 0
    toonSteps = packed[OFF_GROUND_TOON + 3] >= 2 ? packed[OFF_GROUND_TOON + 3] : 0
    rimStrength = packed[OFF_RIM + 3] > 0 ? packed[OFF_RIM + 3] : 0
    rimColor[0] = rimStrength > 0 ? packed[OFF_RIM] : 0
    rimColor[1] = rimStrength > 0 ? packed[OFF_RIM + 1] : 0
    rimColor[2] = rimStrength > 0 ? packed[OFF_RIM + 2] : 0
    shadowCenter[0] = packed[OFF_SHADOW_CENTER] || 0
    shadowCenter[1] = packed[OFF_SHADOW_CENTER + 1] || 0
    shadowCenter[2] = packed[OFF_SHADOW_CENTER + 2] || 0
    shadowExtent = packed[OFF_SHADOW_CENTER + 3] > 1 ? packed[OFF_SHADOW_CENTER + 3] : 24
    shadowsEnabled = packed[OFF_SHADOW_PARAMS] > 0.5
    shadowBias = packed[OFF_SHADOW_PARAMS + 1]
    shadowStrength = packed[OFF_SHADOW_PARAMS + 2]
    shadowResolution = packed[OFF_SHADOW_PARAMS + 3] >= 64 ? packed[OFF_SHADOW_PARAMS + 3] : SHADOW_MAP_SIZE
    shadowColor[0] = packed[OFF_SHADOW_COLOR]
    shadowColor[1] = packed[OFF_SHADOW_COLOR + 1]
    shadowColor[2] = packed[OFF_SHADOW_COLOR + 2]
    shadowNormalBias = packed[OFF_SHADOW_COLOR + 3]

    if (shadowsEnabled) {
      buildShadowMatrix(
        sunDir[0], sunDir[1], sunDir[2],
        shadowCenter[0], shadowCenter[1], shadowCenter[2],
        shadowExtent,
        shadowResolution,
        lightMatrix
      )
      frustum(lightMatrix, lightPlanes)
    } else {
      lightMatrix.set(IDENTITY_MATRIX)
      lightPlanes.fill(0)
    }
    gpuUniforms.set(packed, 0)
    gpuUniforms.set(lightMatrix, OFF_LIGHT_MATRIX)
    revision++
  }

  sync()

  return {
    sunDir,
    get ambient() { return ambient },
    sunColor,
    fogColor,
    get fogNear() { return fogNear },
    get invFogSpan() { return invFogSpan },
    get pointCount() { return pointCount },
    points,
    get hasHemi() { return hasHemi },
    skyColor,
    groundColor,
    get toonSteps() { return toonSteps },
    rimColor,
    get rimStrength() { return rimStrength },
    get specularStrength() { return specularStrength },
    get specularPower() { return specularPower },
    get filmicThreshold() { return filmicThreshold },
    get shadowsEnabled() { return shadowsEnabled },
    shadowCenter,
    get shadowExtent() { return shadowExtent },
    get shadowBias() { return shadowBias },
    get shadowStrength() { return shadowStrength },
    get shadowResolution() { return shadowResolution },
    get shadowNormalBias() { return shadowNormalBias },
    shadowColor,
    lightMatrix,
    lightPlanes,
    packed,
    gpuUniforms,
    views,
    get revision() { return revision },
    update(next: LightingOptions) {
      packLighting(next, packed, packed)
      sync()
    }
  }
}

export function createLightingState(options?: LightingOptions): LightingState {
  return createPreparedLightingFromBuffer(packLighting(options))
}

export function prepareLighting(options?: LightingOptions): PreparedLighting {
  return createLightingState(options)
}

export function normalizeLighting(input: LightingInput): PreparedLighting {
  if (!(input instanceof Float32Array)) return input
  const packed = new Float32Array(LIGHT_FLOATS)
  packed.set(input.subarray(0, Math.min(input.length, LIGHT_FLOATS)))
  if (input.length < 48) {
    packed[OFF_SUN_COLOR] = 1
    packed[OFF_SUN_COLOR + 1] = 1
    packed[OFF_SUN_COLOR + 2] = 1
  }
  return createPreparedLightingFromBuffer(packed)
}

export function gpuLightingUniforms(
  lighting: PreparedLighting,
  allowShadows: boolean,
  scratch: Float32Array<ArrayBuffer>,
  activeShadowSize = 0
): Float32Array<ArrayBuffer> {
  if (!lighting.shadowsEnabled) return lighting.gpuUniforms
  if (!allowShadows) {
    scratch.set(lighting.gpuUniforms)
    scratch[OFF_SHADOW_PARAMS] = 0
    return scratch
  }
  if (activeShadowSize > 0 && lighting.gpuUniforms[OFF_SHADOW_PARAMS + 3] !== activeShadowSize) {
    scratch.set(lighting.gpuUniforms)
    scratch[OFF_SHADOW_PARAMS + 3] = activeShadowSize
    return scratch
  }
  return lighting.gpuUniforms
}

export function glShadowParams(
  lighting: PreparedLighting,
  allowShadows: boolean,
  scratch: Float32Array<ArrayBuffer>
): Float32Array<ArrayBuffer> {
  if (allowShadows || !lighting.shadowsEnabled) return lighting.views.shadowParams
  scratch.set(lighting.views.shadowParams)
  scratch[0] = 0
  return scratch
}

/** Pack mesh positions, normals, optional vertex RGB colors, and optional UVs into an 11-float (44-byte) interleaved vertex buffer. */
export function packMeshVertices(mesh: Mesh): Float32Array<ArrayBuffer> {
  const count = mesh.vertexCount
  const out = new Float32Array(count * 11)
  const src = mesh.data
  const cols = mesh.colors && mesh.colors.length >= count * 3 ? mesh.colors : undefined
  const uvs = mesh.uvs && mesh.uvs.length >= count * 2 ? mesh.uvs : undefined
  for (let i = 0; i < count; i++) {
    const s = i * 6, d = i * 11
    out[d] = src[s]; out[d + 1] = src[s + 1]; out[d + 2] = src[s + 2]
    out[d + 3] = src[s + 3]; out[d + 4] = src[s + 4]; out[d + 5] = src[s + 5]
    if (cols) {
      const c = i * 3
      out[d + 6] = cols[c]; out[d + 7] = cols[c + 1]; out[d + 8] = cols[c + 2]
    } else {
      out[d + 6] = 1; out[d + 7] = 1; out[d + 8] = 1
    }
    if (uvs) {
      const u = i * 2
      out[d + 9] = uvs[u]; out[d + 10] = uvs[u + 1]
    }
  }
  return out
}

export interface CameraTracker {
  readonly revision: number
  update(matrix: Matrix): boolean
}

export function createCameraTracker(): CameraTracker {
  const last = new Float32Array(16)
  let has = false
  let revision = 0
  return {
    get revision() { return revision },
    update(matrix: Matrix): boolean {
      let changed = !has
      if (!changed) {
        for (let i = 0; i < 16; i++) {
          if (matrix[i] !== last[i]) { changed = true; break }
        }
      }
      if (changed) {
        last.set(matrix)
        has = true
        revision++
      }
      return changed
    }
  }
}

export interface ShadowCasterTracker {
  markDirty(): void
  needsUpdate(casters: readonly InstanceBatch[]): boolean
  commit(casters: readonly InstanceBatch[]): void
}

export function createShadowCasterTracker(): ShadowCasterTracker {
  let dirty = true
  const lastBatches: InstanceBatch[] = []
  const lastRevs: number[] = []
  return {
    markDirty() { dirty = true },
    needsUpdate(casters: readonly InstanceBatch[]): boolean {
      if (dirty || casters.length !== lastBatches.length) return true
      for (let i = 0; i < casters.length; i++) {
        if (casters[i] !== lastBatches[i] || casters[i].revision !== lastRevs[i]) return true
      }
      return false
    },
    commit(casters: readonly InstanceBatch[]) {
      lastBatches.length = casters.length
      lastRevs.length = casters.length
      for (let i = 0; i < casters.length; i++) {
        lastBatches[i] = casters[i]
        lastRevs[i] = casters[i].revision
      }
      dirty = false
    }
  }
}

export interface BatchUploadState {
  revision: number
  cameraRevision?: number
  lastOrder?: Int32Array
  lastCount?: number
  sorted?: boolean
}

export function resolveBatchUpload(
  state: BatchUploadState,
  batch: InstanceBatch,
  blend: BlendMode,
  matrix: Matrix,
  cameraRevision: number,
  instanceSorter: ReturnType<typeof createAlphaSorter>
): Float32Array<ArrayBuffer> | null {
  if (blend === 'alpha' && batch.count > 1) {
    const revisionChanged = state.revision !== batch.revision
    if (revisionChanged || state.cameraRevision !== cameraRevision || !state.sorted) {
      const count = batch.count
      const { inOrder, indices } = instanceSorter.sortInstanceIndices(matrix, batch.data, count)
      let orderChanged = revisionChanged || !state.sorted || state.lastCount !== count
      if (!orderChanged && state.lastOrder) {
        for (let k = 0; k < count; k++) {
          if (state.lastOrder[k] !== indices[k]) { orderChanged = true; break }
        }
      }
      state.cameraRevision = cameraRevision
      if (orderChanged) {
        const uploadData = inOrder ? batch.data : instanceSorter.packInstances(batch.data, count)
        if (!state.lastOrder || state.lastOrder.length < count) {
          state.lastOrder = new Int32Array(Math.max(count, state.lastOrder ? state.lastOrder.length * 2 : 16))
        }
        for (let k = 0; k < count; k++) state.lastOrder[k] = indices[k]
        state.lastCount = count
        state.revision = batch.revision
        state.sorted = true
        return uploadData
      }
    }
    return null
  }
  if (state.revision !== batch.revision) {
    state.revision = batch.revision
    state.sorted = false
    return batch.data
  }
  return null
}

/**
 * Draw visible batches in submission order when `alphaBatchesSorted` is already guaranteed by the
 * frame preparer, or sort contiguous alpha runs back-to-front for direct backend callers.
 */
export function forEachOrderedBatch(
  matrix: Matrix,
  batches: readonly InstanceBatch[],
  alphaBatchesSorted: boolean,
  getBatchSorter: () => ReturnType<typeof createAlphaSorter>,
  drawBatch: (batch: InstanceBatch) => void
) {
  if (alphaBatchesSorted) {
    for (let i = 0; i < batches.length; i++) drawBatch(batches[i])
    return
  }
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]
    if ((batch.blend ?? 'opaque') === 'alpha') {
      let j = i + 1
      while (j < batches.length && (batches[j].blend ?? 'opaque') === 'alpha') j++
      const runLen = j - i
      if (runLen > 1) {
        const { inOrder, indices } = getBatchSorter().sortBatchIndices(matrix, batches, i, runLen)
        if (inOrder) {
          for (let k = i; k < j; k++) drawBatch(batches[k])
        } else {
          for (let k = 0; k < runLen; k++) drawBatch(batches[i + indices[k]])
        }
        i = j - 1
        continue
      }
    }
    drawBatch(batch)
  }
}

export interface ResolutionControllerOptions {
  /** Highest pixel ratio (the renderer's `pixelRatio` cap after the device clamp). */
  readonly max: number
  /** Lowest pixel ratio the controller may drop to. */
  readonly min: number
  /** Frame budget in milliseconds, e.g. `1000 / 60`. */
  readonly targetMs: number
}

export interface ResolutionController {
  /** Current pixel ratio to render at. */
  readonly ratio: number
  /** Update the ceiling (e.g. after `devicePixelRatio` changes); the current ratio is clamped to it. */
  setMax(max: number): void
  /** Feed the interval between consecutive `render()` calls. Returns the (possibly changed) ratio. */
  sample(intervalMs: number): number
}

const RES_STEP_DOWN = 0.85
const RES_STEP_UP = 1.1
const RES_OVER_FRAMES = 20
const RES_BASE_HOLD_FRAMES = 180
const RES_MAX_HOLD_FRAMES = 1800
const RES_COOLDOWN_FRAMES = 30
const RES_QUICK_DROP_FRAMES = 120

/**
 * Dynamic-resolution governor for fill-rate-bound devices (high-DPR phones). Smooths frame intervals,
 * steps the pixel ratio down 15% after sustained over-budget frames, and probes back up 10% after a
 * stable hold. A raise that is followed quickly by another drop doubles the hold (up to ~30 s), so the
 * ratio settles instead of oscillating on vsync-locked displays.
 */
export function createResolutionController({ max, min, targetMs }: ResolutionControllerOptions): ResolutionController {
  if (!Number.isFinite(max) || !Number.isFinite(min) || !Number.isFinite(targetMs) || !(max > 0) || !(min > 0) || !(targetMs > 0)) {
    throw new RangeError('Invalid resolution controller options')
  }
  let ceiling = max
  let floor = Math.min(min, max)
  let ratio = ceiling
  let ema = -1
  let over = 0
  let stable = 0
  let cooldown = 0
  let hold = RES_BASE_HOLD_FRAMES
  let sinceRaise = Infinity
  const quantize = (value: number) => Math.round(value * 20) / 20
  return {
    get ratio() { return ratio },
    setMax(next: number) {
      if (!Number.isFinite(next) || !(next > 0)) return
      ceiling = next
      floor = Math.min(min, ceiling)
      if (ratio > ceiling) ratio = ceiling
      if (ratio < floor) ratio = floor
    },
    sample(intervalMs: number) {
      // Ignore pauses (hidden tabs, breakpoints, long loads) and nonsense intervals.
      if (!(intervalMs > 0) || intervalMs > 250) return ratio
      ema = ema < 0 ? intervalMs : ema * 0.9 + intervalMs * 0.1
      sinceRaise++
      if (cooldown > 0) { cooldown--; return ratio }
      if (ema > targetMs * 1.2) {
        stable = 0
        if (++over >= RES_OVER_FRAMES && ratio > floor) {
          if (sinceRaise < RES_QUICK_DROP_FRAMES) hold = Math.min(RES_MAX_HOLD_FRAMES, hold * 2)
          ratio = Math.max(floor, Math.min(ratio - 0.05, quantize(ratio * RES_STEP_DOWN)))
          over = 0
          ema = targetMs
          cooldown = RES_COOLDOWN_FRAMES
        }
        return ratio
      }
      over = 0
      if (ema < targetMs * 1.08 && ratio < ceiling) {
        if (++stable >= hold) {
          ratio = Math.min(ceiling, Math.max(ratio + 0.05, quantize(ratio * RES_STEP_UP)))
          stable = 0
          sinceRaise = 0
          cooldown = RES_COOLDOWN_FRAMES
        }
      } else {
        stable = 0
      }
      return ratio
    }
  }
}

export interface PreparedFrame {
  readonly visible: readonly InstanceBatch[]
  readonly shadowCasters?: readonly InstanceBatch[]
}

export interface FramePreparer {
  prepare(
    matrix: Matrix,
    batches: Iterable<InstanceBatch>,
    lighting: PreparedLighting,
    useShadows: boolean,
    stats: RenderStats,
    reorderOpaque?: boolean
  ): PreparedFrame
}

const SHELL_GAPS = [57, 23, 10, 4, 1] as const

export function createFramePreparer(): FramePreparer {
  const selected: InstanceBatch[] = []
  const alphaBatches: InstanceBatch[] = []
  const additiveBatches: InstanceBatch[] = []
  const shadowCasters: InstanceBatch[] = []
  const meshIds = new WeakMap<Mesh, number>()
  let nextMeshId = 1
  let opaqueKeys = new Int32Array(64)
  let opaqueDepths = new Float32Array(64)
  let opaqueSlabs = new Uint8Array(64)
  let shadowKeys = new Int32Array(64)
  const alphaSorter = createAlphaSorter(16)
  const planes = new Float32Array(24)
  const result: { visible: readonly InstanceBatch[]; shadowCasters?: readonly InstanceBatch[] } = {
    visible: selected,
    shadowCasters: undefined
  }

  return {
    prepare(matrix, batches, lighting, useShadows, stats, reorderOpaque = true) {
      frustum(matrix, planes)
      selected.length = 0
      alphaBatches.length = 0
      additiveBatches.length = 0
      shadowCasters.length = 0
      stats.triangles = stats.instances = stats.uploadBytes = stats.culledBatches = 0

      for (const batch of batches) {
        if (visible(batch, planes)) {
          if (batch.blend === 'opaque') selected.push(batch)
          else if (batch.blend === 'alpha') alphaBatches.push(batch)
          else additiveBatches.push(batch)
          stats.triangles += batch.mesh.vertexCount / 3 * batch.count
          stats.instances += batch.count
        } else if (batch.count) stats.culledBatches++
        if (useShadows && batch.blend === 'opaque' && batch.castsShadows !== false && visible(batch, lighting.lightPlanes)) {
          shadowCasters.push(batch)
        }
      }

      // Group shadow casters by Mesh so multi-batch scenes bind each mesh VAO/VBO once in the shadow pass.
      const shadowCount = shadowCasters.length
      if (shadowCount >= 2) {
        if (shadowKeys.length < shadowCount) {
          let cap = shadowKeys.length * 2
          while (cap < shadowCount) cap *= 2
          shadowKeys = new Int32Array(cap)
        }
        let prevShadowKey = -1
        let shadowSorted = true
        for (let i = 0; i < shadowCount; i++) {
          const b = shadowCasters[i]
          let meshId = meshIds.get(b.mesh)
          if (meshId === undefined) {
            meshId = nextMeshId & 0xfff
            nextMeshId = (nextMeshId + 1) & 0xfff
            meshIds.set(b.mesh, meshId)
          }
          const key = (meshId << 12) | (i & 0xfff)
          shadowKeys[i] = key
          if (key < prevShadowKey) shadowSorted = false
          prevShadowKey = key
        }
        if (!shadowSorted) {
          for (let g = 0; g < SHELL_GAPS.length; g++) {
            const gap = SHELL_GAPS[g]
            if (gap >= shadowCount) continue
            for (let i = gap; i < shadowCount; i++) {
              const key = shadowKeys[i]
              const batch = shadowCasters[i]
              let j = i - gap
              while (j >= 0 && shadowKeys[j] > key) {
                shadowKeys[j + gap] = shadowKeys[j]
                shadowCasters[j + gap] = shadowCasters[j]
                j -= gap
              }
              shadowKeys[j + gap] = key
              shadowCasters[j + gap] = batch
            }
          }
        }
      }

      // Order opaque batches front-to-back (with wide floor/ground slabs last) so foreground occluders
      // populate Early-Z before expensive ground fragment shaders run, while grouping co-located meshes.
      const opaqueCount = selected.length
      if (reorderOpaque && opaqueCount >= 2) {
        if (opaqueKeys.length < opaqueCount) {
          let cap = opaqueKeys.length * 2
          while (cap < opaqueCount) cap *= 2
          opaqueKeys = new Int32Array(cap)
          opaqueDepths = new Float32Array(cap)
          opaqueSlabs = new Uint8Array(cap)
        }
        const isPersp = matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0
        let minD = Infinity
        let maxD = -Infinity
        let allMinD = Infinity
        let allMaxD = -Infinity
        for (let i = 0; i < opaqueCount; i++) {
          const b = selected[i]
          const bMin = b.min, bMax = b.max
          let isSlab = 0
          if (b.count <= 4) {
            const dx = bMax[0] - bMin[0], dy = bMax[1] - bMin[1], dz = bMax[2] - bMin[2]
            const spanXZ = dx > dz ? dx : dz
            if (spanXZ > 8 && dy < spanXZ * 0.12) {
              const data = b.data
              let maxScaleXZ = 0
              for (let k = 0; k < b.count; k++) {
                const off = k * 16
                const sx = Math.abs(data[off + 4]), sz = Math.abs(data[off + 6])
                const sXZ = sx > sz ? sx : sz
                if (sXZ > maxScaleXZ) maxScaleXZ = sXZ
              }
              if (b.mesh.radius * maxScaleXZ > 4) isSlab = 1
            }
          }
          opaqueSlabs[i] = isSlab
          const d = cameraDepth(matrix, (bMin[0] + bMax[0]) * 0.5, (bMin[1] + bMax[1]) * 0.5, (bMin[2] + bMax[2]) * 0.5)
          opaqueDepths[i] = d
          if (d < allMinD) allMinD = d
          if (d > allMaxD) allMaxD = d
          if (!isSlab) {
            if (d < minD) minD = d
            if (d > maxD) maxD = d
          }
        }
        if (!(minD <= maxD)) {
          minD = allMinD <= allMaxD ? allMinD : 0
          maxD = allMinD <= allMaxD ? allMaxD : 1
        }
        // Coarse linear depth step (~12% of camera distance in perspective, ~6% of ortho span)
        // keeps co-located batches in the same band (grouped by Mesh) while separating near/mid/far layers.
        const minSpan = isPersp ? Math.max(2, maxD * 0.12) * 8 : 0.4
        const invSpan = 7.999 / Math.max(maxD - minD, minSpan)
        let prevKey = -1
        let sorted = true
        for (let i = 0; i < opaqueCount; i++) {
          const b = selected[i]
          const rawBand = (opaqueDepths[i] - minD) * invSpan
          const depthBand = rawBand <= 0 ? 0 : rawBand >= 31 ? 31 : (rawBand | 0)
          let meshId = meshIds.get(b.mesh)
          if (meshId === undefined) {
            meshId = nextMeshId & 0xfff
            nextMeshId = (nextMeshId + 1) & 0xfff
            meshIds.set(b.mesh, meshId)
          }
          const key = (opaqueSlabs[i] << 25) | (depthBand << 20) | (meshId << 8) | (i & 0xff)
          opaqueKeys[i] = key
          if (key < prevKey) sorted = false
          prevKey = key
        }
        if (!sorted) {
          for (let g = 0; g < SHELL_GAPS.length; g++) {
            const gap = SHELL_GAPS[g]
            if (gap >= opaqueCount) continue
            for (let i = gap; i < opaqueCount; i++) {
              const key = opaqueKeys[i]
              const batch = selected[i]
              let j = i - gap
              while (j >= 0 && opaqueKeys[j] > key) {
                opaqueKeys[j + gap] = opaqueKeys[j]
                selected[j + gap] = selected[j]
                j -= gap
              }
              opaqueKeys[j + gap] = key
              selected[j + gap] = batch
            }
          }
        }
      }

      if (alphaBatches.length > 1) {
        alphaSorter.sortBatches(matrix, alphaBatches, selected)
      } else if (alphaBatches.length === 1) {
        selected.push(alphaBatches[0])
      }
      for (let i = 0; i < additiveBatches.length; i++) selected.push(additiveBatches[i])
      stats.drawCalls = selected.length
      result.shadowCasters = useShadows ? shadowCasters : undefined
      return result
    }
  }
}
