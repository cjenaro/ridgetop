import type { BlendMode, InstanceBatch, LightingInput, Matrix, MeshBackend, PreparedLighting } from './types.ts'
import type { ProceduralShader } from './shaders.ts'
import { applyGlShaderUniforms, isWebGL2Context } from './shaders.ts'
import { FULLSCREEN_GLSL_VERTEX } from './glsl-transpile.ts'
import { INSTANCE_SIZE } from './instances.ts'
import { createCameraTracker, normalizeLighting } from './renderer.ts'
import { sampleTexture } from './texture.ts'
import { skinMeshCpu } from './skinning.ts'

const _texSample: [number, number, number, number] = [1, 1, 1, 1]
let skinScratch = new Float32Array(0)

const BLEND_OPAQUE = 0
const BLEND_ALPHA = 1
const BLEND_ADDITIVE = 2

const MAX_CSS_CACHE = 32768
const cssCache = new Map<number, string>()

function rgb24ToCss(rgb24: number): string {
  let str = cssCache.get(rgb24)
  if (str === undefined) {
    if (cssCache.size >= MAX_CSS_CACHE) cssCache.clear()
    str = `rgb(${(rgb24 >>> 16) & 255},${(rgb24 >>> 8) & 255},${rgb24 & 255})`
    cssCache.set(rgb24, str)
  }
  return str
}

function rgbToRgb24(r: number, g: number, b: number): number {
  const ri = Math.max(0, Math.min(255, Math.round(r * 255)))
  const gi = Math.max(0, Math.min(255, Math.round(g * 255)))
  const bi = Math.max(0, Math.min(255, Math.round(b * 255)))
  return (ri << 16) | (gi << 8) | bi
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
const pixelChannels = new Uint8ClampedArray(4)
const pixelPacked = new Uint32Array(pixelChannels.buffer)

function packRgba32(ri: number, gi: number, bi: number): number {
  if (IS_LITTLE_ENDIAN) return ((255 << 24) | (bi << 16) | (gi << 8) | ri) >>> 0
  pixelChannels[0] = ri
  pixelChannels[1] = gi
  pixelChannels[2] = bi
  pixelChannels[3] = 255
  return pixelPacked[0]
}

function packRgb24ToRgba32(rgb24: number): number {
  return packRgba32((rgb24 >>> 16) & 255, (rgb24 >>> 8) & 255, rgb24 & 255)
}

function pixel(r: number, g: number, b: number): number {
  return packRgba32(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255))
}

function outcode(x: number, y: number, z: number, w: number): number {
  return (z < 0 ? 1 : 0) | (z > w ? 2 : 0) | (x < -w ? 4 : 0) |
    (x > w ? 8 : 0) | (y < -w ? 16 : 0) | (y > w ? 32 : 0)
}

function computeSortKey(depth: number, blendRank: number): number {
  const d = depth < 0 ? 0 : depth > 1 ? 1 : depth
  const invBucket = ((1 - d) * 1048575 + 0.5) | 0
  return ((invBucket << 2) | blendRank) >>> 0
}

function filmicChannel(c: number, t: number): number {
  if (c <= t) return c
  const x = c - t
  const s = 1 - t
  return t + s * (x / (x + s))
}

// Ping-pong clip buffers (up to 16 clip-space vec4 vertices = 64 floats)
const clipBufA = new Float32Array(64)
const clipBufB = new Float32Array(64)

function clipPolygonPlane(src: Float32Array, count: number, dst: Float32Array, plane: number): number {
  let outCount = 0
  const lastOff = (count - 1) * 4
  let sx = src[lastOff], sy = src[lastOff + 1], sz = src[lastOff + 2], sw = src[lastOff + 3]
  let a = plane === 0 ? sz
    : plane === 1 ? sw - sz
    : plane === 2 ? sw + sx
    : plane === 3 ? sw - sx
    : plane === 4 ? sw + sy
    : sw - sy
  for (let i = 0; i < count; i++) {
    const eOff = i * 4
    const ex = src[eOff], ey = src[eOff + 1], ez = src[eOff + 2], ew = src[eOff + 3]
    const b = plane === 0 ? ez
      : plane === 1 ? ew - ez
      : plane === 2 ? ew + ex
      : plane === 3 ? ew - ex
      : plane === 4 ? ew + ey
      : ew - ey
    if ((a < 0) !== (b < 0)) {
      const t = a / (a - b)
      const dOff = outCount * 4
      dst[dOff] = sx + (ex - sx) * t
      dst[dOff + 1] = sy + (ey - sy) * t
      dst[dOff + 2] = sz + (ez - sz) * t
      dst[dOff + 3] = sw + (ew - sw) * t
      outCount++
    }
    if (b >= 0) {
      const dOff = outCount * 4
      dst[dOff] = ex
      dst[dOff + 1] = ey
      dst[dOff + 2] = ez
      dst[dOff + 3] = ew
      outCount++
    }
    sx = ex; sy = ey; sz = ez; sw = ew
    a = b
  }
  return outCount
}

class FaceBuffer {
  coords: Float32Array
  vertStart: Int32Array
  vertCount: Uint8Array
  depth: Float32Array
  sortKey: Uint32Array
  rgb24: Uint32Array
  blend: Uint8Array
  alpha: Float32Array
  count = 0
  coordLen = 0
  private faceCap: number
  private coordCap: number

  constructor(initialFaces = 64) {
    this.faceCap = initialFaces
    this.coordCap = initialFaces * 9
    this.coords = new Float32Array(this.coordCap)
    this.vertStart = new Int32Array(initialFaces)
    this.vertCount = new Uint8Array(initialFaces)
    this.depth = new Float32Array(initialFaces)
    this.sortKey = new Uint32Array(initialFaces)
    this.rgb24 = new Uint32Array(initialFaces)
    this.blend = new Uint8Array(initialFaces)
    this.alpha = new Float32Array(initialFaces)
  }

  reset() {
    this.count = 0
    this.coordLen = 0
  }

  ensureFace() {
    if (this.count < this.faceCap) return
    const nextCap = this.faceCap << 1
    this.faceCap = nextCap
    const vs = new Int32Array(nextCap); vs.set(this.vertStart); this.vertStart = vs
    const vc = new Uint8Array(nextCap); vc.set(this.vertCount); this.vertCount = vc
    const dp = new Float32Array(nextCap); dp.set(this.depth); this.depth = dp
    const sk = new Uint32Array(nextCap); sk.set(this.sortKey); this.sortKey = sk
    const rc = new Uint32Array(nextCap); rc.set(this.rgb24); this.rgb24 = rc
    const bl = new Uint8Array(nextCap); bl.set(this.blend); this.blend = bl
    const al = new Float32Array(nextCap); al.set(this.alpha); this.alpha = al
  }

  ensureCoords(needed: number) {
    if (this.coordLen + needed <= this.coordCap) return
    let nextCap = this.coordCap << 1
    while (this.coordLen + needed > nextCap) nextCap <<= 1
    this.coordCap = nextCap
    const next = new Float32Array(nextCap)
    next.set(this.coords.subarray(0, this.coordLen))
    this.coords = next
  }
}

class FaceRadixSorter {
  keys: Uint32Array
  bufIdx: Uint32Array
  faceIdx: Uint32Array
  private keysTmp: Uint32Array
  private bufIdxTmp: Uint32Array
  private faceIdxTmp: Uint32Array
  private readonly counts = new Uint32Array(2048)
  private cap: number

  constructor(initialCap = 256) {
    this.cap = initialCap
    this.keys = new Uint32Array(initialCap)
    this.bufIdx = new Uint32Array(initialCap)
    this.faceIdx = new Uint32Array(initialCap)
    this.keysTmp = new Uint32Array(initialCap)
    this.bufIdxTmp = new Uint32Array(initialCap)
    this.faceIdxTmp = new Uint32Array(initialCap)
  }

  ensure(needed: number, preserve = 0) {
    if (needed <= this.cap) return
    let next = this.cap << 1
    while (next < needed) next <<= 1
    this.cap = next
    const nk = new Uint32Array(next)
    const nb = new Uint32Array(next)
    const nf = new Uint32Array(next)
    if (preserve > 0) {
      nk.set(this.keys.subarray(0, preserve))
      nb.set(this.bufIdx.subarray(0, preserve))
      nf.set(this.faceIdx.subarray(0, preserve))
    }
    this.keys = nk
    this.bufIdx = nb
    this.faceIdx = nf
    this.keysTmp = new Uint32Array(next)
    this.bufIdxTmp = new Uint32Array(next)
    this.faceIdxTmp = new Uint32Array(next)
  }

  sort(n: number) {
    if (n <= 1) return
    const keys = this.keys
    const bufIdx = this.bufIdx
    const faceIdx = this.faceIdx
    if (n <= 48) {
      for (let i = 1; i < n; i++) {
        const k = keys[i]
        const b = bufIdx[i]
        const f = faceIdx[i]
        let j = i - 1
        while (j >= 0 && keys[j] > k) {
          keys[j + 1] = keys[j]
          bufIdx[j + 1] = bufIdx[j]
          faceIdx[j + 1] = faceIdx[j]
          j--
        }
        keys[j + 1] = k
        bufIdx[j + 1] = b
        faceIdx[j + 1] = f
      }
      return
    }
    const counts = this.counts
    const keysTmp = this.keysTmp
    const bufIdxTmp = this.bufIdxTmp
    const faceIdxTmp = this.faceIdxTmp

    // Pass 0: bits 0..10
    counts.fill(0)
    for (let i = 0; i < n; i++) counts[keys[i] & 0x7ff]++
    let sum = 0
    for (let i = 0; i < 2048; i++) {
      const c = counts[i]
      counts[i] = sum
      sum += c
    }
    for (let i = 0; i < n; i++) {
      const k = keys[i]
      const pos = counts[k & 0x7ff]++
      keysTmp[pos] = k
      bufIdxTmp[pos] = bufIdx[i]
      faceIdxTmp[pos] = faceIdx[i]
    }

    // Pass 1: bits 11..21
    counts.fill(0)
    for (let i = 0; i < n; i++) counts[(keysTmp[i] >>> 11) & 0x7ff]++
    sum = 0
    for (let i = 0; i < 2048; i++) {
      const c = counts[i]
      counts[i] = sum
      sum += c
    }
    for (let i = 0; i < n; i++) {
      const k = keysTmp[i]
      const pos = counts[(k >>> 11) & 0x7ff]++
      keys[pos] = k
      bufIdx[pos] = bufIdxTmp[i]
      faceIdx[pos] = faceIdxTmp[i]
    }
  }
}

// Precomputed 8-sided unit octagon for zero-alloc projected directional ground shadows
const SHADOW_SIDES = 8
const SHADOW_COS = new Float32Array(SHADOW_SIDES)
const SHADOW_SIN = new Float32Array(SHADOW_SIDES)
for (let i = 0; i < SHADOW_SIDES; i++) {
  const angle = (i / SHADOW_SIDES) * Math.PI * 2
  SHADOW_COS[i] = Math.cos(angle)
  SHADOW_SIN[i] = Math.sin(angle)
}

function transformBatch(
  matrix: Matrix,
  batch: InstanceBatch,
  out: FaceBuffer,
  light: PreparedLighting,
  painterMode = false
) {
  const [lx, ly, lz] = light.sunDir
  const ambient = light.ambient
  const [sunR, sunG, sunB] = light.sunColor
  const pointCount = light.pointCount
  const points = light.points
  const [fogR, fogG, fogB] = light.fogColor
  const fogNear = light.fogNear
  const invFogSpan = light.invFogSpan
  const hasHemi = light.hasHemi
  const [skyR, skyG, skyB] = light.skyColor
  const [grdR, grdG, grdB] = light.groundColor
  const toonSteps = light.toonSteps
  const rimStrength = light.rimStrength
  const [rimR, rimG, rimB] = light.rimColor
  const specularStrength = light.specularStrength
  const specularPower = light.specularPower
  const hasSpecular = specularStrength > 0 && toonSteps < 2
  const filmicThreshold = light.filmicThreshold
  const hasFilmic = filmicThreshold > 0 && filmicThreshold < 1

  let vax = 0, vay = 0, vaz = 1
  let hx = 0, hy = 0, hz = 0
  let specActive = false
  if (rimStrength > 0 || hasSpecular) {
    const vLen = Math.hypot(matrix[2], matrix[6], matrix[10]) || 1
    vax = matrix[2] / vLen; vay = matrix[6] / vLen; vaz = matrix[10] / vLen
    if (hasSpecular) {
      // viewDir points from surface toward eye = -viewAxis
      const tx = lx - vax, ty = ly - vay, tz = lz - vaz
      const hLen = Math.hypot(tx, ty, tz)
      if (hLen > 1e-5) {
        hx = tx / hLen; hy = ty / hLen; hz = tz / hLen
        specActive = true
      }
    }
  }

  const blend: BlendMode = batch.blend ?? 'opaque'
  const isOpaque = blend === 'opaque'
  const blendRank = isOpaque ? BLEND_OPAQUE : blend === 'alpha' ? BLEND_ALPHA : BLEND_ADDITIVE

  let vertices = batch.mesh.data
  const vLen = vertices.length
  let meshRadius = batch.mesh.radius
  if (batch.mesh.skin && batch.jointMatrices && batch.jointMatrices.length >= 16) {
    if (skinScratch.length < vLen) {
      skinScratch = new Float32Array(vLen)
    }
    skinMeshCpu(batch.mesh, batch.jointMatrices, skinScratch)
    vertices = skinScratch
    let maxR2 = meshRadius * meshRadius
    for (let k = 0; k < vLen; k += 6) {
      const vx = vertices[k], vy = vertices[k + 1], vz = vertices[k + 2]
      const r2 = vx * vx + vy * vy + vz * vz
      if (r2 > maxR2) maxR2 = r2
    }
    meshRadius = Math.sqrt(maxR2)
  }
  const vColors = batch.mesh.colors && batch.mesh.colors.length >= batch.mesh.vertexCount * 3 ? batch.mesh.colors : undefined
  const batchTex = batch.texture
  const vUvs = batchTex && batch.mesh.uvs && batch.mesh.uvs.length >= batch.mesh.vertexCount * 2 ? batch.mesh.uvs : undefined
  const data = batch.data
  const end = batch.count * INSTANCE_SIZE
  const m0 = matrix[0], m1 = matrix[1], m2 = matrix[2], m3 = matrix[3]
  const m4 = matrix[4], m5 = matrix[5], m6 = matrix[6], m7 = matrix[7]
  const m8 = matrix[8], m9 = matrix[9], m10 = matrix[10], m11 = matrix[11]
  const m12 = matrix[12], m13 = matrix[13], m14 = matrix[14], m15 = matrix[15]

  // Cauchy-Schwarz clip-plane row norms for exact per-instance bounding-sphere culling & trivial-accept
  const lenNear = Math.hypot(m2, m6, m10)
  const lenFar = Math.hypot(m3 - m2, m7 - m6, m11 - m10)
  const lenLeft = Math.hypot(m3 + m0, m7 + m4, m11 + m8)
  const lenRight = Math.hypot(m3 - m0, m7 - m4, m11 - m8)
  const lenBottom = Math.hypot(m3 + m1, m7 + m5, m11 + m9)
  const lenTop = Math.hypot(m3 - m1, m7 - m5, m11 - m9)
  const lenW = Math.hypot(m3, m7, m11)

  for (let i = 0; i < end; i += INSTANCE_SIZE) {
    const alpha = isOpaque ? 1 : data[i + 3]
    if (!isOpaque && alpha <= 0.004) continue
    const x = data[i], y = data[i + 1], z = data[i + 2]
    const sx = data[i + 4], sy = data[i + 5], sz = data[i + 6]

    // Clip-space center of instance
    const t0 = m0 * x + m4 * y + m8 * z + m12
    const t1 = m1 * x + m5 * y + m9 * z + m13
    const t2 = m2 * x + m6 * y + m10 * z + m14
    const t3 = m3 * x + m7 * y + m11 * z + m15

    const axS = sx < 0 ? -sx : sx
    const ayS = sy < 0 ? -sy : sy
    const azS = sz < 0 ? -sz : sz
    const maxScale = axS > ayS ? (axS > azS ? axS : azS) : (ayS > azS ? ayS : azS)
    const rPad = meshRadius * maxScale * 1.00001 + 1e-5

    // Exact conservative sphere rejection against all 6 clip planes
    const dNear = t2
    if (dNear + rPad * lenNear < 0) continue
    const dFar = t3 - t2
    if (dFar + rPad * lenFar < 0) continue
    const dLeft = t3 + t0
    if (dLeft + rPad * lenLeft < 0) continue
    const dRight = t3 - t0
    if (dRight + rPad * lenRight < 0) continue
    const dBottom = t3 + t1
    if (dBottom + rPad * lenBottom < 0) continue
    const dTop = t3 - t1
    if (dTop + rPad * lenTop < 0) continue

    const insideAll =
      dNear - rPad * lenNear >= 0 &&
      dFar - rPad * lenFar >= 0 &&
      dLeft - rPad * lenLeft >= 0 &&
      dRight - rPad * lenRight >= 0 &&
      dBottom - rPad * lenBottom >= 0 &&
      dTop - rPad * lenTop >= 0 &&
      t3 - rPad * lenW > 0

    const qx = data[i + 12], qy = data[i + 13], qz = data[i + 14], qw = data[i + 15]
    const a = 1 - 2 * (qy * qy + qz * qz), b = 2 * (qx * qy - qz * qw), c = 2 * (qx * qz + qy * qw)
    const d = 2 * (qx * qy + qz * qw), e = 1 - 2 * (qx * qx + qz * qz), f = 2 * (qy * qz - qx * qw)
    const g = 2 * (qx * qz - qy * qw), h = 2 * (qy * qz + qx * qw), k = 1 - 2 * (qx * qx + qy * qy)

    const a0 = a * sx, d0 = d * sx, g0 = g * sx
    const b0 = b * sy, e0 = e * sy, h0 = h * sy
    const c0 = c * sz, f0 = f * sz, k0 = k * sz

    const c00 = m0 * a0 + m4 * d0 + m8 * g0
    const c01 = m1 * a0 + m5 * d0 + m9 * g0
    const c02 = m2 * a0 + m6 * d0 + m10 * g0
    const c03 = m3 * a0 + m7 * d0 + m11 * g0

    const c10 = m0 * b0 + m4 * e0 + m8 * h0
    const c11 = m1 * b0 + m5 * e0 + m9 * h0
    const c12 = m2 * b0 + m6 * e0 + m10 * h0
    const c13 = m3 * b0 + m7 * e0 + m11 * h0

    const c20 = m0 * c0 + m4 * f0 + m8 * k0
    const c21 = m1 * c0 + m5 * f0 + m9 * k0
    const c22 = m2 * c0 + m6 * f0 + m10 * k0
    const c23 = m3 * c0 + m7 * f0 + m11 * k0

    const invSx = 1 / sx, invSy = 1 / sy, invSz = 1 / sz
    const llx = (lx * a + ly * d + lz * g) * invSx
    const lly = (lx * b + ly * e + lz * h) * invSy
    const llz = (lx * c + ly * f + lz * k) * invSz
    const r0 = data[i + 8], g0c = data[i + 9], b0c = data[i + 10], unlit = data[i + 11]
    const needWorldNormal = hasHemi || rimStrength > 0 || (specActive && unlit < 1) || (pointCount > 0 && unlit < 1)
    const canSubdivFloor = painterMode && isOpaque && meshRadius * maxScale > 5.5

    for (let face = 0; face < vLen; face += 18) {
      const b0x = vertices[face], b0y = vertices[face + 1], b0z = vertices[face + 2]
      const b1x = vertices[face + 6], b1y = vertices[face + 7], b1z = vertices[face + 8]
      const b2x = vertices[face + 12], b2y = vertices[face + 13], b2z = vertices[face + 14]
      const n0x = vertices[face + 3], n0y = vertices[face + 4], n0z = vertices[face + 5]
      const n1x = vertices[face + 9], n1y = vertices[face + 10], n1z = vertices[face + 11]
      const n2x = vertices[face + 15], n2y = vertices[face + 16], n2z = vertices[face + 17]
      let fnx = n0x, fny = n0y, fnz = n0z
      if (
        Math.abs(n0x - n1x) + Math.abs(n0y - n1y) + Math.abs(n0z - n1z) +
        Math.abs(n0x - n2x) + Math.abs(n0y - n2y) + Math.abs(n0z - n2z) > 1e-4
      ) {
        // Smooth per-vertex normals vary across a triangle: flat-shading with v0 or (n0+n1+n2)
        // biases each triangle toward its diagonal split and breaks symmetry on quad meshes
        // (bevelBox, capsuleMesh, revolvedMesh). Use the planar geometric face normal oriented
        // to match the averaged vertex normal, falling back to (n0+n1+n2) on degenerate tris.
        const anx = n0x + n1x + n2x, any = n0y + n1y + n2y, anz = n0z + n1z + n2z
        const e1x = b1x - b0x, e1y = b1y - b0y, e1z = b1z - b0z
        const e2x = b2x - b0x, e2y = b2y - b0y, e2z = b2z - b0z
        const gx = e1y * e2z - e1z * e2y
        const gy = e1z * e2x - e1x * e2z
        const gz = e1x * e2y - e1y * e2x
        if (gx * gx + gy * gy + gz * gz > 1e-12) {
          if (gx * anx + gy * any + gz * anz < 0) {
            fnx = -gx; fny = -gy; fnz = -gz
          } else {
            fnx = gx; fny = gy; fnz = gz
          }
        } else if (anx * anx + any * any + anz * anz > 1e-12) {
          fnx = anx; fny = any; fnz = anz
        }
      }
      const nx = fnx * invSx, ny = fny * invSy, nz = fnz * invSz
      const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz)
      const invNLen = nLen > 1e-12 ? 1 / nLen : 0
      // Subdivide 2D floor slabs (8x8) and 1D long beams/rims (4 strips, skipping narrow bevel slivers)
      // in Painter's mode so back-half props, rims & shadows sort cleanly with minimal extra faces.
      let subMode = 0 // 0 = single face, 1 = 1D 4-strip beam, 2 = 2D 8x8 floor slab
      let useFloorMaxZ = false
      let pvx = b0x, pvy = b0y, pvz = b0z
      let vax2 = b1x, vay2 = b1y, vaz2 = b1z
      let vbx2 = b2x, vby2 = b2y, vbz2 = b2z
      let stripPivotIdx = 0
      if (canSubdivFloor) {
        const d10x = b1x - b0x, d10y = b1y - b0y, d10z = b1z - b0z
        const d20x = b2x - b0x, d20y = b2y - b0y, d20z = b2z - b0z
        const wx1 = a0 * d10x + b0 * d10y + c0 * d10z
        const wy1 = d0 * d10x + e0 * d10y + f0 * d10z
        const wz1 = g0 * d10x + h0 * d10y + k0 * d10z
        const wx2 = a0 * d20x + b0 * d20y + c0 * d20z
        const wy2 = d0 * d20x + e0 * d20y + f0 * d20z
        const wz2 = g0 * d20x + h0 * d20y + k0 * d20z
        const wx3 = wx2 - wx1, wy3 = wy2 - wy1, wz3 = wz2 - wz1
        const lenSq1 = wx1 * wx1 + wy1 * wy1 + wz1 * wz1 // edge 0-1
        const lenSq2 = wx2 * wx2 + wy2 * wy2 + wz2 * wz2 // edge 0-2
        const lenSq3 = wx3 * wx3 + wy3 * wy3 + wz3 * wz3 // edge 1-2
        const maxLenSq = lenSq1 > lenSq2 ? (lenSq1 > lenSq3 ? lenSq1 : lenSq3) : (lenSq2 > lenSq3 ? lenSq2 : lenSq3)
        if (maxLenSq > 49) {
          const minLenSq = lenSq1 < lenSq2 ? (lenSq1 < lenSq3 ? lenSq1 : lenSq3) : (lenSq2 < lenSq3 ? lenSq2 : lenSq3)
          if (minLenSq > 49) {
            subMode = 2
            if ((d * nx + e * ny + f * nz) * invNLen > 0.92) {
              const faceWy = y + d0 * ((b0x + b1x + b2x) / 3) + e0 * ((b0y + b1y + b2y) / 3) + f0 * ((b0z + b1z + b2z) / 3)
              useFloorMaxZ = faceWy <= light.shadowCenter[1] + 0.1
            }
          } else {
            const cxW = wy1 * wz2 - wz1 * wy2
            const cyW = wz1 * wx2 - wx1 * wz2
            const czW = wx1 * wy2 - wy1 * wx2
            if (cxW * cxW + cyW * cyW + czW * czW > 6) {
              subMode = 1
              // Cyclic permutation (pv, va, vb) of (b0, b1, b2) placing pv opposite the shortest edge
              if (lenSq3 === minLenSq) {
                stripPivotIdx = 0
                pvx = b0x; pvy = b0y; pvz = b0z
                vax2 = b1x; vay2 = b1y; vaz2 = b1z
                vbx2 = b2x; vby2 = b2y; vbz2 = b2z
              } else if (lenSq2 === minLenSq) {
                stripPivotIdx = 1
                pvx = b1x; pvy = b1y; pvz = b1z
                vax2 = b2x; vay2 = b2y; vaz2 = b2z
                vbx2 = b0x; vby2 = b0y; vbz2 = b0z
              } else {
                stripPivotIdx = 2
                pvx = b2x; pvy = b2y; pvz = b2z
                vax2 = b0x; vay2 = b0y; vaz2 = b0z
                vbx2 = b1x; vby2 = b1y; vbz2 = b1z
              }
            }
          }
        }
      }
      const subN = subMode === 2 ? 8 : subMode === 1 ? 4 : 1
      const invSub = 1 / subN
      const e1x = (subMode === 1 ? vax2 - pvx : b1x - b0x) * invSub
      const e1y = (subMode === 1 ? vay2 - pvy : b1y - b0y) * invSub
      const e1z = (subMode === 1 ? vaz2 - pvz : b1z - b0z) * invSub
      const e2x = (subMode === 1 ? vbx2 - pvx : b2x - b0x) * invSub
      const e2y = (subMode === 1 ? vby2 - pvy : b2y - b0y) * invSub
      const e2z = (subMode === 1 ? vbz2 - pvz : b2z - b0z) * invSub

      const ndotl = llx * fnx + lly * fny + llz * fnz
      let diffuse = ndotl > 0 ? ndotl * invNLen : 0
      if (toonSteps >= 2) diffuse = Math.floor(diffuse * toonSteps + 0.5) / toonSteps
      let wnx = 0, wny = 0, wnz = 0
      if (needWorldNormal) {
        wnx = (a * nx + b * ny + c * nz) * invNLen
        wny = (d * nx + e * ny + f * nz) * invNLen
        wnz = (g * nx + h * ny + k * nz) * invNLen
      }
      let faceLitR: number, faceLitG: number, faceLitB: number
      if (hasHemi) {
        const ht = wny * 0.5 + 0.5
        const hr = grdR + (skyR - grdR) * ht
        const hg = grdG + (skyG - grdG) * ht
        const hb = grdB + (skyB - grdB) * ht
        const rawNdotL = ndotl * invNLen
        const bounce = rawNdotL < 0 ? -rawNdotL * 0.14 : 0
        const cavity = wny < 0 ? 1 - 0.14 * (-wny) * (1 - diffuse * 0.6) : 1
        const ambW = ambient * 1.25 * cavity
        const bounceW = bounce * ambient * cavity
        const sunW = (1 - ambient * 0.85) * diffuse
        faceLitR = hr * ambW + grdR * bounceW + sunR * sunW
        faceLitG = hg * ambW + grdG * bounceW + sunG * sunW
        faceLitB = hb * ambW + grdB * bounceW + sunB * sunW
      } else {
        const shade = ambient + (1 - ambient) * diffuse
        faceLitR = sunR * shade; faceLitG = sunG * shade; faceLitB = sunB * shade
      }
      if (rimStrength > 0) {
        const vdot = Math.abs(wnx * vax + wny * vay + wnz * vaz)
        const fres = 1 - (vdot > 1 ? 1 : vdot)
        const upMask = 0.45 + 0.55 * (wny > 0 ? wny : 0)
        const rf = rimStrength * fres * fres * upMask
        faceLitR += rimR * rf; faceLitG += rimG * rf; faceLitB += rimB * rf
      }
      let spec = 0
      if (specActive && unlit < 1 && ndotl > 0) {
        const ndoth = wnx * hx + wny * hy + wnz * hz
        if (ndoth > 0) spec = Math.pow(ndoth, specularPower) * specularStrength
      }
      let baseR = r0, baseG = g0c, baseB = b0c
      let vc0r = 1, vc0g = 1, vc0b = 1
      let vc1r = 1, vc1g = 1, vc1b = 1
      let vc2r = 1, vc2g = 1, vc2b = 1
      if (vColors) {
        const ci = (face / 6) * 3
        vc0r = vColors[ci]; vc0g = vColors[ci + 1]; vc0b = vColors[ci + 2]
        vc1r = vColors[ci + 3]; vc1g = vColors[ci + 4]; vc1b = vColors[ci + 5]
        vc2r = vColors[ci + 6]; vc2g = vColors[ci + 7]; vc2b = vColors[ci + 8]
        baseR *= (vc0r + vc1r + vc2r) / 3
        baseG *= (vc0g + vc1g + vc2g) / 3
        baseB *= (vc0b + vc1b + vc2b) / 3
      }
      let texR = 1, texG = 1, texB = 1, texA = 1
      let uv0u = 0, uv0v = 0, uv1u = 0, uv1v = 0, uv2u = 0, uv2v = 0
      if (vUvs && batchTex) {
        const ui = (face / 6) * 2
        uv0u = vUvs[ui]; uv0v = vUvs[ui + 1]
        uv1u = vUvs[ui + 2]; uv1v = vUvs[ui + 3]
        uv2u = vUvs[ui + 4]; uv2v = vUvs[ui + 5]
        if (subMode === 0) {
          sampleTexture(batchTex, (uv0u + uv1u + uv2u) * (1 / 3), (uv0v + uv1v + uv2v) * (1 / 3), _texSample)
          texR = _texSample[0]; texG = _texSample[1]; texB = _texSample[2]; texA = _texSample[3]
        }
      }

      for (let subR = 0; subR < subN; subR++) {
        const maxCol = subMode === 1 ? 1 : subN - subR
        for (let subC = 0; subC < maxCol; subC++) {
          const passes = subMode === 1 ? (subR === 0 ? 1 : 2) : (subR + subC + 1 < subN ? 2 : 1)
          subtri: for (let tri = 0; tri < passes; tri++) {
            let v0x: number, v0y: number, v0z: number
            let v1x: number, v1y: number, v1z: number
            let v2x: number, v2y: number, v2z: number
            if (subMode === 0) {
              v0x = b0x; v0y = b0y; v0z = b0z
              v1x = b1x; v1y = b1y; v1z = b1z
              v2x = b2x; v2y = b2y; v2z = b2z
            } else if (subMode === 1) {
              const k1 = subR + 1
              if (subR === 0) {
                v0x = pvx; v0y = pvy; v0z = pvz
                v1x = pvx + e1x; v1y = pvy + e1y; v1z = pvz + e1z
                v2x = pvx + e2x; v2y = pvy + e2y; v2z = pvz + e2z
              } else if (tri === 0) {
                v0x = pvx + subR * e1x; v0y = pvy + subR * e1y; v0z = pvz + subR * e1z
                v1x = pvx + k1 * e1x; v1y = pvy + k1 * e1y; v1z = pvz + k1 * e1z
                v2x = pvx + k1 * e2x; v2y = pvy + k1 * e2y; v2z = pvz + k1 * e2z
              } else {
                v0x = pvx + subR * e1x; v0y = pvy + subR * e1y; v0z = pvz + subR * e1z
                v1x = pvx + k1 * e2x; v1y = pvy + k1 * e2y; v1z = pvz + k1 * e2z
                v2x = pvx + subR * e2x; v2y = pvy + subR * e2y; v2z = pvz + subR * e2z
              }
            } else if (tri === 0) {
              v0x = b0x + subR * e1x + subC * e2x
              v0y = b0y + subR * e1y + subC * e2y
              v0z = b0z + subR * e1z + subC * e2z
              v1x = v0x + e1x; v1y = v0y + e1y; v1z = v0z + e1z
              v2x = v0x + e2x; v2y = v0y + e2y; v2z = v0z + e2z
            } else {
              const ox = b0x + (subR + 1) * e1x + subC * e2x
              const oy = b0y + (subR + 1) * e1y + subC * e2y
              const oz = b0z + (subR + 1) * e1z + subC * e2z
              v0x = ox; v0y = oy; v0z = oz
              v1x = ox + e2x; v1y = oy + e2y; v1z = oz + e2z
              v2x = ox - e1x + e2x; v2y = oy - e1y + e2y; v2z = oz - e1z + e2z
            }

            const p0x = c00 * v0x + c10 * v0y + c20 * v0z + t0
            const p0y = c01 * v0x + c11 * v0y + c21 * v0z + t1
            const p0z = c02 * v0x + c12 * v0y + c22 * v0z + t2
            const p0w = c03 * v0x + c13 * v0y + c23 * v0z + t3

            const p1x = c00 * v1x + c10 * v1y + c20 * v1z + t0
            const p1y = c01 * v1x + c11 * v1y + c21 * v1z + t1
            const p1z = c02 * v1x + c12 * v1y + c22 * v1z + t2
            const p1w = c03 * v1x + c13 * v1y + c23 * v1z + t3

            const p2x = c00 * v2x + c10 * v2y + c20 * v2z + t0
            const p2y = c01 * v2x + c11 * v2y + c21 * v2z + t1
            const p2z = c02 * v2x + c12 * v2y + c22 * v2z + t2
            const p2w = c03 * v2x + c13 * v2y + c23 * v2z + t3

            let vertCount: number
            let depth: number
            let startCoord: number

            if (insideAll) {
              const inv0 = 1 / p0w, inv1 = 1 / p1w, inv2 = 1 / p2w
              const x0 = p0x * inv0, y0 = p0y * inv0, z0 = p0z * inv0
              const x1 = p1x * inv1, y1 = p1y * inv1, z1 = p1z * inv1
              const x2 = p2x * inv2, y2 = p2y * inv2, z2 = p2z * inv2
              if ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) <= 0) continue
              out.ensureCoords(9)
              startCoord = out.coordLen
              const coords = out.coords
              coords[startCoord] = x0; coords[startCoord + 1] = y0; coords[startCoord + 2] = z0
              coords[startCoord + 3] = x1; coords[startCoord + 4] = y1; coords[startCoord + 5] = z1
              coords[startCoord + 6] = x2; coords[startCoord + 7] = y2; coords[startCoord + 8] = z2
              vertCount = 3
              depth = useFloorMaxZ ? (z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2)) : (z0 + z1 + z2) / 3
            } else {
              const msk0 = outcode(p0x, p0y, p0z, p0w)
              const msk1 = outcode(p1x, p1y, p1z, p1w)
              const msk2 = outcode(p2x, p2y, p2z, p2w)
              if (msk0 & msk1 & msk2) continue
              const outsideAny = msk0 | msk1 | msk2
              if (outsideAny === 0) {
                if (p0w <= 0 || p1w <= 0 || p2w <= 0) continue
                const inv0 = 1 / p0w, inv1 = 1 / p1w, inv2 = 1 / p2w
                const x0 = p0x * inv0, y0 = p0y * inv0, z0 = p0z * inv0
                const x1 = p1x * inv1, y1 = p1y * inv1, z1 = p1z * inv1
                const x2 = p2x * inv2, y2 = p2y * inv2, z2 = p2z * inv2
                if ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) <= 0) continue
                out.ensureCoords(9)
                startCoord = out.coordLen
                const coords = out.coords
                coords[startCoord] = x0; coords[startCoord + 1] = y0; coords[startCoord + 2] = z0
                coords[startCoord + 3] = x1; coords[startCoord + 4] = y1; coords[startCoord + 5] = z1
                coords[startCoord + 6] = x2; coords[startCoord + 7] = y2; coords[startCoord + 8] = z2
                vertCount = 3
                depth = useFloorMaxZ ? (z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2)) : (z0 + z1 + z2) / 3
              } else {
                clipBufA[0] = p0x; clipBufA[1] = p0y; clipBufA[2] = p0z; clipBufA[3] = p0w
                clipBufA[4] = p1x; clipBufA[5] = p1y; clipBufA[6] = p1z; clipBufA[7] = p1w
                clipBufA[8] = p2x; clipBufA[9] = p2y; clipBufA[10] = p2z; clipBufA[11] = p2w
                let src = clipBufA
                let dst = clipBufB
                let n = 3
                for (let plane = 0; plane < 6; plane++) {
                  if (outsideAny & (1 << plane)) {
                    n = clipPolygonPlane(src, n, dst, plane)
                    if (n < 3) continue subtri
                    const tmp = src; src = dst; dst = tmp
                  }
                }
                out.ensureCoords(n * 3)
                startCoord = out.coordLen
                const coords = out.coords
                depth = 0
                let maxPz = 0
                for (let j = 0; j < n; j++) {
                  const sOff = j * 4
                  const w = src[sOff + 3]
                  if (w <= 0) continue subtri
                  const inv = 1 / w
                  const dOff = startCoord + j * 3
                  const pz = src[sOff + 2] * inv
                  coords[dOff] = src[sOff] * inv
                  coords[dOff + 1] = src[sOff + 1] * inv
                  coords[dOff + 2] = pz
                  depth += pz
                  if (pz > maxPz) maxPz = pz
                }
                let area = 0
                for (let j = 0; j < n; j++) {
                  const jOff = startCoord + j * 3
                  const nextOff = startCoord + (j + 1 < n ? j + 1 : 0) * 3
                  area += coords[jOff] * coords[nextOff + 1] - coords[jOff + 1] * coords[nextOff]
                }
                if (area <= 0) continue
                vertCount = n
                depth = useFloorMaxZ ? maxPz : depth / n
              }
            }

            let litR = faceLitR, litG = faceLitG, litB = faceLitB
            if (pointCount > 0 && unlit < 1) {
              const cx = (v0x + v1x + v2x) / 3
              const cy = (v0y + v1y + v2y) / 3
              const cz = (v0z + v1z + v2z) / 3
              const wx = x + a0 * cx + b0 * cy + c0 * cz
              const wy = y + d0 * cx + e0 * cy + f0 * cz
              const wz = z + g0 * cx + h0 * cy + k0 * cz
              for (let pi = 0; pi < pointCount; pi++) {
                const pt = points[pi]
                const dx = pt.x - wx, dy = pt.y - wy, dz = pt.z - wz
                const distSq = dx * dx + dy * dy + dz * dz
                const atten = 1 - distSq * pt.invRadiusSq
                if (atten > 0) {
                  const invD = 1 / Math.sqrt(distSq > 1e-5 ? distSq : 1e-5)
                  const pdot = (wnx * dx + wny * dy + wnz * dz) * invD
                  const factor = pt.intensity * atten * atten * (pdot > 0.25 ? pdot : 0.25)
                  litR += pt.r * factor
                  litG += pt.g * factor
                  litB += pt.b * factor
                }
              }
            }

            let subBaseR = baseR, subBaseG = baseG, subBaseB = baseB
            let subAlpha = alpha
            if (subMode === 2 && (vColors || (vUvs && batchTex))) {
              const frac = tri === 0 ? 1 / 3 : 2 / 3
              const bu = (subR + frac) * invSub
              const bv = (subC + frac) * invSub
              const bw = 1 - bu - bv
              if (vColors) {
                subBaseR = r0 * (bw * vc0r + bu * vc1r + bv * vc2r)
                subBaseG = g0c * (bw * vc0g + bu * vc1g + bv * vc2g)
                subBaseB = b0c * (bw * vc0b + bu * vc1b + bv * vc2b)
              }
              if (vUvs && batchTex) {
                sampleTexture(batchTex, bw * uv0u + bu * uv1u + bv * uv2u, bw * uv0v + bu * uv1v + bv * uv2v, _texSample)
                subBaseR *= _texSample[0]
                subBaseG *= _texSample[1]
                subBaseB *= _texSample[2]
                if (!isOpaque) subAlpha = alpha * _texSample[3]
              }
            } else if (subMode === 1 && (vColors || (vUvs && batchTex))) {
              const bu = subR === 0
                ? invSub / 3
                : tri === 0 ? ((2 * subR + 1) * invSub) / 3 : (subR * invSub) / 3
              const bv = subR === 0
                ? invSub / 3
                : tri === 0 ? ((subR + 1) * invSub) / 3 : ((2 * subR + 1) * invSub) / 3
              const bw = 1 - bu - bv
              if (vColors) {
                let pvcr = vc0r, pvcg = vc0g, pvcb = vc0b
                let vacr = vc1r, vacg = vc1g, vacb = vc1b
                let vbcr = vc2r, vbcg = vc2g, vbcb = vc2b
                if (stripPivotIdx === 1) {
                  pvcr = vc1r; pvcg = vc1g; pvcb = vc1b
                  vacr = vc2r; vacg = vc2g; vacb = vc2b
                  vbcr = vc0r; vbcg = vc0g; vbcb = vc0b
                } else if (stripPivotIdx === 2) {
                  pvcr = vc2r; pvcg = vc2g; pvcb = vc2b
                  vacr = vc0r; vacg = vc0g; vacb = vc0b
                  vbcr = vc1r; vbcg = vc1g; vbcb = vc1b
                }
                subBaseR = r0 * (bw * pvcr + bu * vacr + bv * vbcr)
                subBaseG = g0c * (bw * pvcg + bu * vacg + bv * vbcg)
                subBaseB = b0c * (bw * pvcb + bu * vacb + bv * vbcb)
              }
              if (vUvs && batchTex) {
                let pvu = uv0u, pvv = uv0v, vau = uv1u, vav = uv1v, vbu = uv2u, vbv = uv2v
                if (stripPivotIdx === 1) {
                  pvu = uv1u; pvv = uv1v; vau = uv2u; vav = uv2v; vbu = uv0u; vbv = uv0v
                } else if (stripPivotIdx === 2) {
                  pvu = uv2u; pvv = uv2v; vau = uv0u; vav = uv0v; vbu = uv1u; vbv = uv1v
                }
                sampleTexture(batchTex, bw * pvu + bu * vau + bv * vbu, bw * pvv + bu * vav + bv * vbv, _texSample)
                subBaseR *= _texSample[0]
                subBaseG *= _texSample[1]
                subBaseB *= _texSample[2]
                if (!isOpaque) subAlpha = alpha * _texSample[3]
              }
            } else if (vUvs && batchTex) {
              subBaseR *= texR
              subBaseG *= texG
              subBaseB *= texB
              if (!isOpaque) subAlpha = alpha * texA
            }

            let sr = subBaseR * litR + sunR * spec
            let sg = subBaseG * litG + sunG * spec
            let sb = subBaseB * litB + sunB * spec
            if (hasFilmic) {
              sr = filmicChannel(sr, filmicThreshold)
              sg = filmicChannel(sg, filmicThreshold)
              sb = filmicChannel(sb, filmicThreshold)
            }
            let red = sr + (subBaseR - sr) * unlit
            let green = sg + (subBaseG - sg) * unlit
            let blue = sb + (subBaseB - sb) * unlit
            if (red < 0) red = 0; else if (red > 1) red = 1
            if (green < 0) green = 0; else if (green > 1) green = 1
            if (blue < 0) blue = 0; else if (blue > 1) blue = 1

            if (invFogSpan > 0) {
              const avgW = (p0w + p1w + p2w) / 3
              let fogT = (avgW - fogNear) * invFogSpan
              if (fogT > 0) {
                if (fogT > 1) fogT = 1
                if (blendRank === BLEND_ADDITIVE) {
                  const keep = 1 - fogT * 0.65
                  red *= keep; green *= keep; blue *= keep
                } else {
                  red += (fogR - red) * fogT
                  green += (fogG - green) * fogT
                  blue += (fogB - blue) * fogT
                }
              }
            }

            const ri = (red * 255 + 0.5) | 0
            const gi = (green * 255 + 0.5) | 0
            const bi = (blue * 255 + 0.5) | 0
            const rgb24 = (ri << 16) | (gi << 8) | bi

            out.ensureFace()
            const idx = out.count++
            out.vertStart[idx] = startCoord
            out.vertCount[idx] = vertCount
            out.depth[idx] = depth
            out.sortKey[idx] = computeSortKey(depth, blendRank)
            out.rgb24[idx] = rgb24
            out.blend[idx] = blendRank
            out.alpha[idx] = subAlpha
            out.coordLen = startCoord + vertCount * 3
          }
        }
      }
    }
  }
}

/**
 * Lightweight zero-alloc directional ground shadow fallback for Canvas 2D when
 * `light.shadowsEnabled` is true and `shadowCasters` are provided.
 */
function projectGroundShadows(
  matrix: Matrix,
  casters: readonly InstanceBatch[],
  out: FaceBuffer,
  light: PreparedLighting
) {
  out.reset()
  const shadowStrength = light.shadowStrength
  if (shadowStrength <= 0.001) return

  const [lx, ly, lz] = light.sunDir
  const effY = ly > 0.25 ? ly : 0.25
  const invEffY = 1 / effY
  const horizLen = Math.hypot(lx, lz)
  const fx = horizLen > 1e-4 ? lx / horizLen : 0
  const fz = horizLen > 1e-4 ? lz / horizLen : 1
  const rxDir = -fz
  const rzDir = fx
  const stretch = Math.min(2.2, 1 + horizLen * invEffY * 0.45)

  const groundY = light.shadowCenter[1]
  const scCenterX = light.shadowCenter[0]
  const scCenterZ = light.shadowCenter[2]
  const shadowExtent = light.shadowExtent
  const [shR, shG, shB] = light.shadowColor
  const [fogR, fogG, fogB] = light.fogColor
  const fogNear = light.fogNear
  const invFogSpan = light.invFogSpan

  const m0 = matrix[0], m1 = matrix[1], m2 = matrix[2], m3 = matrix[3]
  const m4 = matrix[4], m5 = matrix[5], m6 = matrix[6], m7 = matrix[7]
  const m8 = matrix[8], m9 = matrix[9], m10 = matrix[10], m11 = matrix[11]
  const m12 = matrix[12], m13 = matrix[13], m14 = matrix[14], m15 = matrix[15]

  const lenNear = Math.hypot(m2, m6, m10)
  const lenFar = Math.hypot(m3 - m2, m7 - m6, m11 - m10)
  const lenLeft = Math.hypot(m3 + m0, m7 + m4, m11 + m8)
  const lenRight = Math.hypot(m3 - m0, m7 - m4, m11 - m8)
  const lenBottom = Math.hypot(m3 + m1, m7 + m5, m11 + m9)
  const lenTop = Math.hypot(m3 - m1, m7 - m5, m11 - m9)

  const baseShadowRgb24 = rgbToRgb24(shR * 0.35, shG * 0.35, shB * 0.35)
  const scy = groundY + 0.015

  for (let b = 0; b < casters.length; b++) {
    const batch = casters[b]
    if (batch.blend !== 'opaque') continue
    const meshR = batch.mesh.radius
    const data = batch.data
    const end = batch.count * INSTANCE_SIZE

    instancesLoop: for (let i = 0; i < end; i += INSTANCE_SIZE) {
      const unlit = data[i + 11]
      if (unlit > 0.65) continue
      const x = data[i], y = data[i + 1], z = data[i + 2]
      const h = y - groundY
      if (h <= 0.02 || h > 16) continue
      if (Math.abs(x - scCenterX) > shadowExtent || Math.abs(z - scCenterZ) > shadowExtent) continue

      const sx = data[i + 4], sy = data[i + 5], sz = data[i + 6]
      const maxHoriz = sx > sz ? sx : sz
      // Skip large flat ground slabs sitting near groundY
      if (maxHoriz > 6 && sy < maxHoriz * 0.08) continue

      const altT = h < 12 ? h / 12 : 1
      const shadowOpacity = shadowStrength * 0.72 * (1 - altT * 0.85)
      if (shadowOpacity <= 0.02) continue

      const scaleFade = 1 - altT * 0.45
      const baseR = Math.min(maxHoriz * meshR * 0.62, 4.0)
      const rx = baseR * scaleFade
      const rz = rx * stretch
      if (rx <= 0.02) continue

      const scx = x - lx * h * invEffY
      const scz = z - lz * h * invEffY

      // Quick clip-space sphere cull for the projected shadow ellipse
      const t0 = m0 * scx + m4 * scy + m8 * scz + m12
      const t1 = m1 * scx + m5 * scy + m9 * scz + m13
      const t2 = m2 * scx + m6 * scy + m10 * scz + m14
      const t3 = m3 * scx + m7 * scy + m11 * scz + m15
      const rPad = rz * 1.0001 + 1e-4
      if (
        t2 + rPad * lenNear < 0 ||
        (t3 - t2) + rPad * lenFar < 0 ||
        (t3 + t0) + rPad * lenLeft < 0 ||
        (t3 - t0) + rPad * lenRight < 0 ||
        (t3 + t1) + rPad * lenBottom < 0 ||
        (t3 - t1) + rPad * lenTop < 0
      ) continue

      let allMask = 63
      let anyMask = 0
      for (let k = 0; k < SHADOW_SIDES; k++) {
        const ux = SHADOW_COS[k] * rx
        const uz = SHADOW_SIN[k] * rz
        const wx = scx + rxDir * ux + fx * uz
        const wz = scz + rzDir * ux + fz * uz
        const px = m0 * wx + m4 * scy + m8 * wz + m12
        const py = m1 * wx + m5 * scy + m9 * wz + m13
        const pz = m2 * wx + m6 * scy + m10 * wz + m14
        const pw = m3 * wx + m7 * scy + m11 * wz + m15
        const oOff = k * 4
        clipBufA[oOff] = px
        clipBufA[oOff + 1] = py
        clipBufA[oOff + 2] = pz
        clipBufA[oOff + 3] = pw
        const msk = outcode(px, py, pz, pw)
        allMask &= msk
        anyMask |= msk
      }
      if (allMask !== 0) continue

      let src = clipBufA
      let dst = clipBufB
      let n = SHADOW_SIDES
      if (anyMask !== 0) {
        for (let plane = 0; plane < 6; plane++) {
          if (anyMask & (1 << plane)) {
            n = clipPolygonPlane(src, n, dst, plane)
            if (n < 3) continue instancesLoop
            const tmp = src; src = dst; dst = tmp
          }
        }
      }

      out.ensureCoords(n * 3)
      const startCoord = out.coordLen
      const coords = out.coords
      let depth = 0
      for (let j = 0; j < n; j++) {
        const sOff = j * 4
        const w = src[sOff + 3]
        if (w <= 0) continue instancesLoop
        const inv = 1 / w
        const dOff = startCoord + j * 3
        const pz = src[sOff + 2] * inv
        coords[dOff] = src[sOff] * inv
        coords[dOff + 1] = src[sOff + 1] * inv
        coords[dOff + 2] = pz
        depth += pz
      }
      // Accept shadow polygon regardless of winding orientation (ensure visible from above)
      let area = 0
      for (let j = 0; j < n; j++) {
        const jOff = startCoord + j * 3
        const nextOff = startCoord + (j + 1 < n ? j + 1 : 0) * 3
        area += coords[jOff] * coords[nextOff + 1] - coords[jOff + 1] * coords[nextOff]
      }
      if (Math.abs(area) <= 1e-8) continue
      depth /= n

      let rgb24 = baseShadowRgb24
      if (invFogSpan > 0) {
        let fogT = (t3 - fogNear) * invFogSpan
        if (fogT > 0) {
          if (fogT > 1) fogT = 1
          const sr = shR * 0.35 + (fogR - shR * 0.35) * fogT
          const sg = shG * 0.35 + (fogG - shG * 0.35) * fogT
          const sb = shB * 0.35 + (fogB - shB * 0.35) * fogT
          rgb24 = rgbToRgb24(sr, sg, sb)
        }
      }

      out.ensureFace()
      const idx = out.count++
      out.vertStart[idx] = startCoord
      out.vertCount[idx] = n
      out.depth[idx] = depth
      out.sortKey[idx] = computeSortKey(depth, BLEND_ALPHA)
      out.rgb24[idx] = rgb24
      out.blend[idx] = BLEND_ALPHA
      out.alpha[idx] = shadowOpacity
      out.coordLen = startCoord + n * 3
    }
  }
}

function depthTarget(width: number, height: number, pixels: Uint32Array, bytes: Uint8ClampedArray) {
  const depth = new Float32Array(width * height)
  const halfW = width * .5, halfH = height * .5
  const alphaSorter = new FaceRadixSorter(128)
  let addCap = 64
  let addBufIdx = new Uint32Array(addCap)
  let addFaceIdx = new Uint32Array(addCap)

  function pushAdditive(b: number, f: number, count: number) {
    if (count >= addCap) {
      addCap <<= 1
      const nb = new Uint32Array(addCap); nb.set(addBufIdx); addBufIdx = nb
      const nf = new Uint32Array(addCap); nf.set(addFaceIdx); addFaceIdx = nf
    }
    addBufIdx[count] = b
    addFaceIdx[count] = f
  }

  function triangleOpaque(coords: Float32Array, ia: number, ib: number, ic: number, tint: number) {
    const ax = (1 + coords[ia]) * halfW, ay = (1 - coords[ia + 1]) * halfH, az = coords[ia + 2]
    const bx = (1 + coords[ib]) * halfW, by = (1 - coords[ib + 1]) * halfH, bz = coords[ib + 2]
    const cx = (1 + coords[ic]) * halfW, cy = (1 - coords[ic + 1]) * halfH, cz = coords[ic + 2]
    const area = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (!area) return
    const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)
    const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)
    const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy)
    const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy)
    const x0 = Math.max(0, Math.ceil(minX - .5))
    const x1 = Math.min(width - 1, Math.floor(maxX - .5))
    const y0 = Math.max(0, Math.ceil(minY - .5))
    const y1 = Math.min(height - 1, Math.floor(maxY - .5))
    if (x0 > x1 || y0 > y1) return
    const invArea = 1 / area
    const dax = (by - cy) * invArea, day = (cx - bx) * invArea
    const dbx = (cy - ay) * invArea, dby = (ax - cx) * invArea
    const dcx = -(dax + dbx)
    const invDax = dax !== 0 ? 1 / dax : 0
    const invDbx = dbx !== 0 ? 1 / dbx : 0
    const invDcx = dcx !== 0 ? 1 / dcx : 0
    const azc = az - cz, bzc = bz - cz
    const dzx = dax * azc + dbx * bzc
    const startX = x0 + .5 - cx
    const eps = 1e-9

    for (let y = y0; y <= y1; y++) {
      const dy = y + .5 - cy
      const wa0 = dax * startX + day * dy
      const wb0 = dbx * startX + dby * dy
      const wc0 = 1 - wa0 - wb0
      let ix0 = x0
      let ix1 = x1

      if (dax > 0) {
        const c = x0 + Math.ceil((-eps - wa0) * invDax)
        if (c > ix0) ix0 = c
      } else if (dax < 0) {
        const c = x0 + Math.floor((-eps - wa0) * invDax)
        if (c < ix1) ix1 = c
      } else if (wa0 < -eps) continue

      if (dbx > 0) {
        const c = x0 + Math.ceil((-eps - wb0) * invDbx)
        if (c > ix0) ix0 = c
      } else if (dbx < 0) {
        const c = x0 + Math.floor((-eps - wb0) * invDbx)
        if (c < ix1) ix1 = c
      } else if (wb0 < -eps) continue

      if (dcx > 0) {
        const c = x0 + Math.ceil((-eps - wc0) * invDcx)
        if (c > ix0) ix0 = c
      } else if (dcx < 0) {
        const c = x0 + Math.floor((-eps - wc0) * invDcx)
        if (c < ix1) ix1 = c
      } else if (wc0 < -eps) continue

      if (ix0 > ix1) continue

      let z = wa0 * azc + wb0 * bzc + cz + (ix0 - x0) * dzx
      const row = y * width
      const endIdx = row + ix1
      for (let index = row + ix0; index <= endIdx; index++, z += dzx) {
        if (z < depth[index]) {
          depth[index] = z
          pixels[index] = tint
        }
      }
    }
  }

  function triangleBlend(
    coords: Float32Array,
    ia: number, ib: number, ic: number,
    r: number, g: number, b: number,
    alpha: number, additive: boolean
  ) {
    const ax = (1 + coords[ia]) * halfW, ay = (1 - coords[ia + 1]) * halfH, az = coords[ia + 2]
    const bx = (1 + coords[ib]) * halfW, by = (1 - coords[ib + 1]) * halfH, bz = coords[ib + 2]
    const cx = (1 + coords[ic]) * halfW, cy = (1 - coords[ic + 1]) * halfH, cz = coords[ic + 2]
    const area = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (!area) return
    const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx)
    const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx)
    const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy)
    const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy)
    const x0 = Math.max(0, Math.ceil(minX - .5))
    const x1 = Math.min(width - 1, Math.floor(maxX - .5))
    const y0 = Math.max(0, Math.ceil(minY - .5))
    const y1 = Math.min(height - 1, Math.floor(maxY - .5))
    if (x0 > x1 || y0 > y1) return
    const invArea = 1 / area
    const dax = (by - cy) * invArea, day = (cx - bx) * invArea
    const dbx = (cy - ay) * invArea, dby = (ax - cx) * invArea
    const dcx = -(dax + dbx)
    const invDax = dax !== 0 ? 1 / dax : 0
    const invDbx = dbx !== 0 ? 1 / dbx : 0
    const invDcx = dcx !== 0 ? 1 / dcx : 0
    const azc = az - cz, bzc = bz - cz
    const dzx = dax * azc + dbx * bzc
    const startX = x0 + .5 - cx
    const invA = 1 - alpha
    const sr = r * alpha, sg = g * alpha, sb = b * alpha
    const alphaAdd = Math.round(alpha * 255)
    const eps = 1e-9

    for (let y = y0; y <= y1; y++) {
      const dy = y + .5 - cy
      const wa0 = dax * startX + day * dy
      const wb0 = dbx * startX + dby * dy
      const wc0 = 1 - wa0 - wb0
      let ix0 = x0
      let ix1 = x1

      if (dax > 0) {
        const c = x0 + Math.ceil((-eps - wa0) * invDax)
        if (c > ix0) ix0 = c
      } else if (dax < 0) {
        const c = x0 + Math.floor((-eps - wa0) * invDax)
        if (c < ix1) ix1 = c
      } else if (wa0 < -eps) continue

      if (dbx > 0) {
        const c = x0 + Math.ceil((-eps - wb0) * invDbx)
        if (c > ix0) ix0 = c
      } else if (dbx < 0) {
        const c = x0 + Math.floor((-eps - wb0) * invDbx)
        if (c < ix1) ix1 = c
      } else if (wb0 < -eps) continue

      if (dcx > 0) {
        const c = x0 + Math.ceil((-eps - wc0) * invDcx)
        if (c > ix0) ix0 = c
      } else if (dcx < 0) {
        const c = x0 + Math.floor((-eps - wc0) * invDcx)
        if (c < ix1) ix1 = c
      } else if (wc0 < -eps) continue

      if (ix0 > ix1) continue

      let z = wa0 * azc + wb0 * bzc + cz + (ix0 - x0) * dzx
      const row = y * width
      const endIdx = row + ix1
      if (additive) {
        for (let index = row + ix0; index <= endIdx; index++, z += dzx) {
          if (z <= depth[index] + 1e-5) {
            const off = index << 2
            const nr = bytes[off] + sr
            const ng = bytes[off + 1] + sg
            const nb = bytes[off + 2] + sb
            bytes[off] = nr > 255 ? 255 : nr
            bytes[off + 1] = ng > 255 ? 255 : ng
            bytes[off + 2] = nb > 255 ? 255 : nb
            if (bytes[off + 3] < 255) {
              const na = bytes[off + 3] + alphaAdd
              bytes[off + 3] = na > 255 ? 255 : na
            }
          }
        }
      } else {
        for (let index = row + ix0; index <= endIdx; index++, z += dzx) {
          if (z <= depth[index] + 1e-5) {
            const off = index << 2
            const dstA255 = bytes[off + 3]
            if (dstA255 >= 255) {
              bytes[off] = sr + bytes[off] * invA
              bytes[off + 1] = sg + bytes[off + 1] * invA
              bytes[off + 2] = sb + bytes[off + 2] * invA
              bytes[off + 3] = 255
            } else {
              const dstA = dstA255 / 255
              const outA = alpha + dstA * invA
              if (outA > 0) {
                const invOut = 1 / outA
                const dstFactor = dstA * invA
                bytes[off] = (sr + bytes[off] * dstFactor) * invOut
                bytes[off + 1] = (sg + bytes[off + 1] * dstFactor) * invOut
                bytes[off + 2] = (sb + bytes[off + 2] * dstFactor) * invOut
                bytes[off + 3] = Math.round(outA * 255)
              }
            }
          }
        }
      }
    }
  }

  return {
    width, height,
    draw(buffers: readonly FaceBuffer[], bufferCount: number, background: number) {
      depth.fill(1)
      pixels.fill(background)
      let alphaCount = 0
      let addCount = 0

      // Pass 1: rasterize opaque faces directly from FaceBuffers without sorting
      for (let b = 0; b < bufferCount; b++) {
        const buf = buffers[b]
        const n = buf.count
        const coords = buf.coords
        const vertStart = buf.vertStart
        const vertCount = buf.vertCount
        const blendArr = buf.blend
        const rgb24Arr = buf.rgb24
        const sortKeyArr = buf.sortKey
        for (let f = 0; f < n; f++) {
          const bl = blendArr[f]
          if (bl === BLEND_OPAQUE) {
            const start = vertStart[f]
            const endOff = start + vertCount[f] * 3
            const tint = packRgb24ToRgba32(rgb24Arr[f])
            for (let off = start + 3; off + 3 < endOff; off += 3) {
              triangleOpaque(coords, start, off, off + 3, tint)
            }
          } else if (bl === BLEND_ALPHA) {
            alphaSorter.ensure(alphaCount + 1, alphaCount)
            alphaSorter.keys[alphaCount] = sortKeyArr[f]
            alphaSorter.bufIdx[alphaCount] = b
            alphaSorter.faceIdx[alphaCount] = f
            alphaCount++
          } else {
            pushAdditive(b, f, addCount)
            addCount++
          }
        }
      }

      // Pass 2: radix-sort alpha faces back-to-front and blend
      if (alphaCount > 0) {
        if (alphaCount > 1) alphaSorter.sort(alphaCount)
        const aBufIdx = alphaSorter.bufIdx
        const aFaceIdx = alphaSorter.faceIdx
        for (let i = 0; i < alphaCount; i++) {
          const buf = buffers[aBufIdx[i]]
          const f = aFaceIdx[i]
          const start = buf.vertStart[f]
          const endOff = start + buf.vertCount[f] * 3
          const rgb24 = buf.rgb24[f]
          const r = (rgb24 >>> 16) & 255
          const g = (rgb24 >>> 8) & 255
          const bl = rgb24 & 255
          const a = buf.alpha[f]
          const coords = buf.coords
          for (let off = start + 3; off + 3 < endOff; off += 3) {
            triangleBlend(coords, start, off, off + 3, r, g, bl, a, false)
          }
        }
      }

      // Pass 3: additive faces (order-independent)
      for (let i = 0; i < addCount; i++) {
        const buf = buffers[addBufIdx[i]]
        const f = addFaceIdx[i]
        const start = buf.vertStart[f]
        const endOff = start + buf.vertCount[f] * 3
        const rgb24 = buf.rgb24[f]
        const r = (rgb24 >>> 16) & 255
        const g = (rgb24 >>> 8) & 255
        const bl = rgb24 & 255
        const a = buf.alpha[f]
        const coords = buf.coords
        for (let off = start + 3; off + 3 < endOff; off += 3) {
          triangleBlend(coords, start, off, off + 3, r, g, bl, a, true)
        }
      }
    }
  }
}

/** Render a transparent strip with the same depth-tested triangles used by the live canvas backend. */
export function meshViewPixels(cameras: readonly Matrix[], batches: readonly InstanceBatch[], size: number, light: LightingInput) {
  const resolvedLight = normalizeLighting(light)
  const width = cameras.length * size
  const pixels = new Uint8ClampedArray(width * size * 4)
  const sheet = new Uint32Array(pixels.buffer), frame = new Uint32Array(size * size)
  const target = depthTarget(size, size, frame, new Uint8ClampedArray(frame.buffer))
  const faceBuf = new FaceBuffer(256)
  const singleBuf: FaceBuffer[] = [faceBuf]
  for (let column = 0; column < cameras.length; column++) {
    const camera = cameras[column]
    faceBuf.reset()
    for (let b = 0; b < batches.length; b++) transformBatch(camera, batches[b], faceBuf, resolvedLight)
    target.draw(singleBuf, 1, 0)
    for (let y = 0; y < size; y++) sheet.set(frame.subarray(y * size, (y + 1) * size), y * width + column * size)
  }
  return { width, height: size, pixels }
}

interface BatchCacheEntry {
  revision: number
  camRev: number
  lightVersion: number
  lightRev: number
  buffer: FaceBuffer
}

export function canvasMeshes(canvas: HTMLCanvasElement, initialLight: LightingInput,
  { transparent = false, depthTest = false } = {}): MeshBackend {
  const ctx = canvas.getContext('2d', { alpha: transparent })
  if (!ctx) throw new Error('Canvas 2D is unavailable')
  let light = normalizeLighting(initialLight)
  let lightVersion = 0
  const cache = new Map<InstanceBatch, BatchCacheEntry>()
  const cameraTracker = createCameraTracker()
  const activeBuffers: FaceBuffer[] = []
  const sorter = new FaceRadixSorter(512)

  // Reusable ground shadow fallback buffer + dirty-check state
  const shadowBuffer = new FaceBuffer(64)
  let shadowCamRev = -1
  let shadowLightVersion = -1
  let shadowLightRev = -1
  const lastShadowBatches: InstanceBatch[] = []
  const lastShadowRevs: number[] = []

  let target: ReturnType<typeof depthTarget>
  let image: ImageData
  let backdropShader: ProceduralShader | null = null
  let backdropCanvas: HTMLCanvasElement | OffscreenCanvas | null = null
  let backdropGl: WebGL2RenderingContext | null = null
  let backdropProgram: WebGLProgram | null = null
  let backdropVao: WebGLVertexArrayObject | null = null
  let backdropCompiledId = -1
  let backdropLastDrawMs = -1e9
  let backdropLastRevision = -1
  let backdropUnavailable = false
  const failedBackdropIds = new Set<number>()
  const shaderStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now()

  function renderCanvasBackdrop(shader: ProceduralShader, w: number, h: number): boolean {
    if (backdropUnavailable || shader.disposed || failedBackdropIds.has(shader.id)) return false
    const bw = Math.min(4096, Math.max(1, Math.round(w * shader.resolutionScale)))
    const bh = Math.min(4096, Math.max(1, Math.round(h * shader.resolutionScale)))
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const intervalMs = shader.fps === 0 ? Infinity : shader.fps !== undefined ? 1000 / shader.fps : 0
    if (!backdropCanvas) {
      const glOpts = { alpha: false, antialias: false, preserveDrawingBuffer: true }
      let rawGl: unknown = null
      if (typeof OffscreenCanvas !== 'undefined') {
        const off = new OffscreenCanvas(bw, bh)
        backdropCanvas = off
        rawGl = off.getContext('webgl2', glOpts)
      } else if (typeof document !== 'undefined') {
        const el = document.createElement('canvas')
        el.width = bw
        el.height = bh
        backdropCanvas = el
        rawGl = el.getContext('webgl2', glOpts)
      } else {
        backdropUnavailable = true
        return false
      }
      if (!isWebGL2Context(rawGl)) {
        backdropUnavailable = true
        return false
      }
      backdropGl = rawGl
      backdropVao = backdropGl.createVertexArray()
    }
    const gl = backdropGl
    if (!gl) return false
    const resized = backdropCanvas.width !== bw || backdropCanvas.height !== bh
    if (resized) {
      backdropCanvas.width = bw
      backdropCanvas.height = bh
    }
    if (backdropCompiledId !== shader.id) {
      if (backdropProgram) { gl.deleteProgram(backdropProgram); backdropProgram = null }
      try {
        const compiled = shader.compile('glsl')
        const prog = gl.createProgram()
        const vs = gl.createShader(gl.VERTEX_SHADER)
        const fs = gl.createShader(gl.FRAGMENT_SHADER)
        if (!prog || !vs || !fs) throw new Error('Could not allocate WebGL 2 shader')
        gl.shaderSource(vs, FULLSCREEN_GLSL_VERTEX)
        gl.compileShader(vs)
        gl.shaderSource(fs, compiled.fragment)
        gl.compileShader(fs)
        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
          gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteProgram(prog)
          throw new Error('Backdrop GLSL compile error')
        }
        gl.attachShader(prog, vs); gl.attachShader(prog, fs)
        gl.deleteShader(vs); gl.deleteShader(fs)
        gl.linkProgram(prog)
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.deleteProgram(prog)
          throw new Error('Backdrop GLSL link error')
        }
        backdropProgram = prog
        backdropCompiledId = shader.id
        backdropLastDrawMs = -1e9
      } catch {
        failedBackdropIds.add(shader.id)
        return false
      }
    }
    const shouldRender = resized ||
      backdropLastRevision !== shader.uniformRevision ||
      (nowMs - backdropLastDrawMs) >= intervalMs
    if (shouldRender && backdropProgram) {
      gl.viewport(0, 0, bw, bh)
      gl.useProgram(backdropProgram)
      applyGlShaderUniforms(gl, backdropProgram, shader, bw, bh, (nowMs - shaderStartMs) * 0.001, light.sunDir)
      gl.bindVertexArray(backdropVao)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(null)
      backdropLastDrawMs = nowMs
      backdropLastRevision = shader.uniformRevision
    }
    if (ctx && typeof ctx.drawImage === 'function') {
      ctx.drawImage(backdropCanvas, 0, 0, w, h)
      return true
    }
    return false
  }

  return {
    name: 'Canvas 2D',
    maxDimension: 4096,
    supportsShadows: true,
    setLighting(next) {
      if (next) light = normalizeLighting(next)
      lightVersion++
    },
    setBackdrop(shader) {
      backdropShader = shader
      backdropLastDrawMs = -1e9
      backdropLastRevision = -1
    },
    setPostProcess() {
      // Canvas 2D gracefully passes through post-process chains without failing
    },
    draw(matrix, clear, visible, stats, shadowCasters) {
      cameraTracker.update(matrix)
      const camRev = cameraTracker.revision
      const curLightRev = light.revision
      let bufCount = 0
      let totalFaces = 0

      for (let b = 0; b < visible.length; b++) {
        const batch = visible[b]
        let entry = cache.get(batch)
        if (!entry) {
          const initialCap = Math.max(32, Math.min(4096, batch.count * (batch.mesh.vertexCount / 3)))
          entry = {
            revision: -1,
            camRev: -1,
            lightVersion: -1,
            lightRev: -1,
            buffer: new FaceBuffer(initialCap)
          }
          cache.set(batch, entry)
        }
        if (
          entry.revision !== batch.revision ||
          entry.camRev !== camRev ||
          entry.lightVersion !== lightVersion ||
          entry.lightRev !== curLightRev
        ) {
          entry.buffer.reset()
          transformBatch(matrix, batch, entry.buffer, light, !depthTest)
          entry.revision = batch.revision
          entry.camRev = camRev
          entry.lightVersion = lightVersion
          entry.lightRev = curLightRev
        }
        if (entry.buffer.count > 0) {
          activeBuffers[bufCount++] = entry.buffer
          totalFaces += entry.buffer.count
        }
      }

      if (light.shadowsEnabled && shadowCasters && shadowCasters.length > 0 && light.shadowStrength > 0.001) {
        let shadowDirty =
          shadowCamRev !== camRev ||
          shadowLightVersion !== lightVersion ||
          shadowLightRev !== curLightRev ||
          lastShadowBatches.length !== shadowCasters.length
        if (!shadowDirty) {
          for (let i = 0; i < shadowCasters.length; i++) {
            const sb = shadowCasters[i]
            if (lastShadowBatches[i] !== sb || lastShadowRevs[i] !== sb.revision) {
              shadowDirty = true
              break
            }
          }
        }
        if (shadowDirty) {
          projectGroundShadows(matrix, shadowCasters, shadowBuffer, light)
          shadowCamRev = camRev
          shadowLightVersion = lightVersion
          shadowLightRev = curLightRev
          lastShadowBatches.length = shadowCasters.length
          lastShadowRevs.length = shadowCasters.length
          for (let i = 0; i < shadowCasters.length; i++) {
            lastShadowBatches[i] = shadowCasters[i]
            lastShadowRevs[i] = shadowCasters[i].revision
          }
        }
        if (shadowBuffer.count > 0) {
          activeBuffers[bufCount++] = shadowBuffer
          totalFaces += shadowBuffer.count
        }
      }

      const effectiveClear = backdropShader?.fallbackColor ?? clear
      if (depthTest) {
        if (!target || target.width !== canvas.width || target.height !== canvas.height) {
          image = ctx.createImageData(canvas.width, canvas.height)
          target = depthTarget(canvas.width, canvas.height, new Uint32Array(image.data.buffer), image.data)
        }
        target.draw(activeBuffers, bufCount, transparent ? 0 : pixel(effectiveClear[0], effectiveClear[1], effectiveClear[2]))
        ctx.putImageData(image, 0, 0)
        stats.drawCalls = 1
        return
      }

      // Populate flat sort index arrays and radix-sort back-to-front
      sorter.ensure(totalFaces)
      const sKeys = sorter.keys
      const sBufIdx = sorter.bufIdx
      const sFaceIdx = sorter.faceIdx
      let cursor = 0
      for (let b = 0; b < bufCount; b++) {
        const buf = activeBuffers[b]
        const n = buf.count
        const bKeys = buf.sortKey
        for (let f = 0; f < n; f++) {
          sKeys[cursor] = bKeys[f]
          sBufIdx[cursor] = b
          sFaceIdx[cursor] = f
          cursor++
        }
      }
      if (totalFaces > 1) sorter.sort(totalFaces)

      const canvasW = canvas.width
      const canvasH = canvas.height
      const w = canvasW * 0.5
      const h = canvasH * 0.5
      let lastRgb24 = -1
      let lastAlpha = 1
      let lastComp: GlobalCompositeOperation = 'source-over'
      let drawCalls = 0
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      if (transparent) ctx.clearRect(0, 0, canvasW, canvasH)
      else if (backdropShader && renderCanvasBackdrop(backdropShader, canvasW, canvasH)) {
        drawCalls += 1
      } else {
        const clearPacked = rgbToRgb24(effectiveClear[0], effectiveClear[1], effectiveClear[2])
        ctx.fillStyle = rgb24ToCss(clearPacked)
        lastRgb24 = clearPacked
        ctx.fillRect(0, 0, canvasW, canvasH)
      }

      let p = 0
      while (p < totalFaces) {
        const buf = activeBuffers[sBufIdx[p]]
        const f = sFaceIdx[p]
        const bl = buf.blend[f]
        const rgb24 = buf.rgb24[f]

        if (bl === BLEND_OPAQUE) {
          if (lastComp !== 'source-over') {
            ctx.globalCompositeOperation = 'source-over'
            lastComp = 'source-over'
          }
          if (lastAlpha !== 1) {
            ctx.globalAlpha = 1
            lastAlpha = 1
          }
          if (rgb24 !== lastRgb24) {
            ctx.fillStyle = rgb24ToCss(rgb24)
            lastRgb24 = rgb24
          }
          ctx.beginPath()
          // Coalesce consecutive same-color opaque faces into one path and expand each triangle
          // outward from its incenter by 0.34 px (~0.68 px seam overlap) to avoid a second ctx.stroke() pass.
          do {
            const curBuf = activeBuffers[sBufIdx[p]]
            const curF = sFaceIdx[p]
            const coords = curBuf.coords
            const start = curBuf.vertStart[curF]
            const vc = curBuf.vertCount[curF]
            if (vc === 3) {
              let x0 = (1 + coords[start]) * w, y0 = (1 - coords[start + 1]) * h
              let x1 = (1 + coords[start + 3]) * w, y1 = (1 - coords[start + 4]) * h
              let x2 = (1 + coords[start + 6]) * w, y2 = (1 - coords[start + 7]) * h
              const e01x = x0 - x1, e01y = y0 - y1
              const e12x = x1 - x2, e12y = y1 - y2
              const e20x = x2 - x0, e20y = y2 - y0
              const twiceArea = Math.abs(e01x * e20y - e01y * e20x)
              if (twiceArea > 1e-3) {
                const a12x = e12x < 0 ? -e12x : e12x, a12y = e12y < 0 ? -e12y : e12y
                const lenA = a12x > a12y ? a12x + 0.4142 * a12y : a12y + 0.4142 * a12x
                const a20x = e20x < 0 ? -e20x : e20x, a20y = e20y < 0 ? -e20y : e20y
                const lenB = a20x > a20y ? a20x + 0.4142 * a20y : a20y + 0.4142 * a20x
                const a01x = e01x < 0 ? -e01x : e01x, a01y = e01y < 0 ? -e01y : e01y
                const lenC = a01x > a01y ? a01x + 0.4142 * a01y : a01y + 0.4142 * a01x
                const k = 0.34 / twiceArea
                const d0x = (lenB * e01x - lenC * e20x) * k, d0y = (lenB * e01y - lenC * e20y) * k
                const d1x = (lenC * e12x - lenA * e01x) * k, d1y = (lenC * e12y - lenA * e01y) * k
                const d2x = (lenA * e20x - lenB * e12x) * k, d2y = (lenA * e20y - lenB * e12y) * k
                x0 += d0x > 0.75 ? 0.75 : d0x < -0.75 ? -0.75 : d0x
                y0 += d0y > 0.75 ? 0.75 : d0y < -0.75 ? -0.75 : d0y
                x1 += d1x > 0.75 ? 0.75 : d1x < -0.75 ? -0.75 : d1x
                y1 += d1y > 0.75 ? 0.75 : d1y < -0.75 ? -0.75 : d1y
                x2 += d2x > 0.75 ? 0.75 : d2x < -0.75 ? -0.75 : d2x
                y2 += d2y > 0.75 ? 0.75 : d2y < -0.75 ? -0.75 : d2y
                if (x0 < 0) x0 = 0; else if (x0 > canvasW) x0 = canvasW
                if (y0 < 0) y0 = 0; else if (y0 > canvasH) y0 = canvasH
                if (x1 < 0) x1 = 0; else if (x1 > canvasW) x1 = canvasW
                if (y1 < 0) y1 = 0; else if (y1 > canvasH) y1 = canvasH
                if (x2 < 0) x2 = 0; else if (x2 > canvasW) x2 = canvasW
                if (y2 < 0) y2 = 0; else if (y2 > canvasH) y2 = canvasH
              }
              ctx.moveTo(x0, y0)
              ctx.lineTo(x1, y1)
              ctx.lineTo(x2, y2)
              ctx.closePath()
            } else {
              const endOff = start + vc * 3
              let cx = 0, cy = 0
              for (let off = start; off < endOff; off += 3) {
                cx += (1 + coords[off]) * w
                cy += (1 - coords[off + 1]) * h
              }
              const invN = 1 / vc
              cx *= invN; cy *= invN
              for (let off = start; off < endOff; off += 3) {
                let px = (1 + coords[off]) * w
                let py = (1 - coords[off + 1]) * h
                const dx = px - cx, dy = py - cy
                const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy
                const len = ax > ay ? ax + 0.4142 * ay : ay + 0.4142 * ax
                if (len > 1e-3) {
                  const s = len > 0.8 ? 0.4 / len : 0.5
                  px += dx * s
                  py += dy * s
                  if (px < 0) px = 0; else if (px > canvasW) px = canvasW
                  if (py < 0) py = 0; else if (py > canvasH) py = canvasH
                }
                if (off === start) ctx.moveTo(px, py)
                else ctx.lineTo(px, py)
              }
              ctx.closePath()
            }
            p++
          } while (
            p < totalFaces &&
            activeBuffers[sBufIdx[p]].blend[sFaceIdx[p]] === BLEND_OPAQUE &&
            activeBuffers[sBufIdx[p]].rgb24[sFaceIdx[p]] === rgb24
          )
          ctx.fill()
          drawCalls++
        } else {
          const comp: GlobalCompositeOperation = bl === BLEND_ADDITIVE ? 'lighter' : 'source-over'
          const alpha = buf.alpha[f]
          if (comp !== lastComp) {
            ctx.globalCompositeOperation = comp
            lastComp = comp
          }
          if (alpha !== lastAlpha) {
            ctx.globalAlpha = alpha
            lastAlpha = alpha
          }
          if (rgb24 !== lastRgb24) {
            ctx.fillStyle = rgb24ToCss(rgb24)
            lastRgb24 = rgb24
          }
          const coords = buf.coords
          const start = buf.vertStart[f]
          const endOff = start + buf.vertCount[f] * 3
          ctx.beginPath()
          ctx.moveTo((1 + coords[start]) * w, (1 - coords[start + 1]) * h)
          for (let off = start + 3; off < endOff; off += 3) {
            ctx.lineTo((1 + coords[off]) * w, (1 - coords[off + 1]) * h)
          }
          ctx.closePath()
          ctx.fill()
          drawCalls++
          p++
        }
      }
      stats.drawCalls = drawCalls
      if (lastAlpha !== 1) ctx.globalAlpha = 1
      if (lastComp !== 'source-over') ctx.globalCompositeOperation = 'source-over'
    },
    release(batch) { cache.delete(batch) },
    releaseMesh(mesh) {
      for (const batch of cache.keys()) if (batch.mesh === mesh) cache.delete(batch)
    },
    dispose() {
      cache.clear()
      activeBuffers.length = 0
      lastShadowBatches.length = 0
      lastShadowRevs.length = 0
      if (backdropGl) {
        if (backdropProgram) backdropGl.deleteProgram(backdropProgram)
        if (backdropVao) backdropGl.deleteVertexArray(backdropVao)
      }
      backdropProgram = null
      backdropVao = null
      backdropGl = null
      backdropCanvas = null
    }
  }
}
