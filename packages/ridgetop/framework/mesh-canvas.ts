import type { BlendMode, InstanceBatch, LightingInput, Matrix, MeshBackend, PreparedLighting } from './types.ts'
import type { ProceduralShader } from './shaders.ts'
import { applyGlShaderUniforms, isWebGL2Context } from './shaders.ts'
import { FULLSCREEN_GLSL_VERTEX } from './glsl-transpile.ts'
import { INSTANCE_SIZE } from './instances.ts'
import { createCameraTracker, normalizeLighting } from './renderer.ts'

function clip(polygon: number[][], distance: (point: number[]) => number) {
  const result: number[][] = []
  let start = polygon[polygon.length - 1]
  let a = distance(start)
  for (let idx = 0; idx < polygon.length; idx++) {
    const end = polygon[idx]
    const b = distance(end)
    if ((a < 0) !== (b < 0)) {
      const t = a / (a - b)
      result.push([
        start[0] + (end[0] - start[0]) * t,
        start[1] + (end[1] - start[1]) * t,
        start[2] + (end[2] - start[2]) * t,
        start[3] + (end[3] - start[3]) * t
      ])
    }
    if (b >= 0) result.push(end)
    start = end
    a = b
  }
  return result
}
const near = (point: number[]) => point[2]
const far = (point: number[]) => point[3] - point[2]
const left = (point: number[]) => point[3] + point[0]
const right = (point: number[]) => point[3] - point[0]
const bottom = (point: number[]) => point[3] + point[1]
const top = (point: number[]) => point[3] - point[1]
const clipPlanes = [near, far, left, right, bottom, top]

function outcode(x: number, y: number, z: number, w: number) {
  return (z < 0 ? 1 : 0) | (z > w ? 2 : 0) | (x < -w ? 4 : 0) |
    (x > w ? 8 : 0) | (y < -w ? 16 : 0) | (y > w ? 32 : 0)
}

const css = (r: number, g: number, b: number) => `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`

const channels = new Uint8ClampedArray(4)
const packed = new Uint32Array(channels.buffer)
function pixel(r: number, g: number, b: number) {
  channels[0] = Math.round(r * 255)
  channels[1] = Math.round(g * 255)
  channels[2] = Math.round(b * 255)
  channels[3] = 255
  return packed[0]
}

interface Face {
  points: number[]
  depth: number
  tint: string
  pixel: number
  blend: BlendMode
  blendRank: number
  alpha: number
  r: number
  g: number
  b: number
}

function transformBatch(
  matrix: Matrix,
  batch: InstanceBatch,
  polygons: Face[],
  light: PreparedLighting,
  depthTest: boolean,
  facePool?: Face[]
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
  let vax = 0, vay = 0, vaz = 1
  if (rimStrength > 0) {
    const vLen = Math.hypot(matrix[2], matrix[6], matrix[10]) || 1
    vax = matrix[2] / vLen; vay = matrix[6] / vLen; vaz = matrix[10] / vLen
  }
  const blend: BlendMode = batch.blend ?? 'opaque'
  const isOpaque = blend === 'opaque'
  const blendRank = isOpaque ? 0 : blend === 'alpha' ? 1 : 2

  const vertices = batch.mesh.data
  const vLen = vertices.length
  const data = batch.data
  const end = batch.count * INSTANCE_SIZE
  const m0 = matrix[0], m1 = matrix[1], m2 = matrix[2], m3 = matrix[3]
  const m4 = matrix[4], m5 = matrix[5], m6 = matrix[6], m7 = matrix[7]
  const m8 = matrix[8], m9 = matrix[9], m10 = matrix[10], m11 = matrix[11]
  const m12 = matrix[12], m13 = matrix[13], m14 = matrix[14], m15 = matrix[15]

  for (let i = 0; i < end; i += INSTANCE_SIZE) {
    const x = data[i], y = data[i + 1], z = data[i + 2]
    const alpha = isOpaque ? 1 : data[i + 3]
    if (!isOpaque && alpha <= 0.004) continue
    const sx = data[i + 4], sy = data[i + 5], sz = data[i + 6]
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

    const t0 = m0 * x + m4 * y + m8 * z + m12
    const t1 = m1 * x + m5 * y + m9 * z + m13
    const t2 = m2 * x + m6 * y + m10 * z + m14
    const t3 = m3 * x + m7 * y + m11 * z + m15

    const invSx = 1 / sx, invSy = 1 / sy, invSz = 1 / sz
    const llx = (lx * a + ly * d + lz * g) * invSx
    const lly = (lx * b + ly * e + lz * h) * invSy
    const llz = (lx * c + ly * f + lz * k) * invSz
    const r0 = data[i + 8], g0c = data[i + 9], b0c = data[i + 10], unlit = data[i + 11]
    const vColors = batch.mesh.colors

    faces: for (let face = 0; face < vLen; face += 18) {
      const v0x = vertices[face], v0y = vertices[face + 1], v0z = vertices[face + 2]
      const p0x = c00 * v0x + c10 * v0y + c20 * v0z + t0
      const p0y = c01 * v0x + c11 * v0y + c21 * v0z + t1
      const p0z = c02 * v0x + c12 * v0y + c22 * v0z + t2
      const p0w = c03 * v0x + c13 * v0y + c23 * v0z + t3
      const msk0 = outcode(p0x, p0y, p0z, p0w)

      const v1x = vertices[face + 6], v1y = vertices[face + 7], v1z = vertices[face + 8]
      const p1x = c00 * v1x + c10 * v1y + c20 * v1z + t0
      const p1y = c01 * v1x + c11 * v1y + c21 * v1z + t1
      const p1z = c02 * v1x + c12 * v1y + c22 * v1z + t2
      const p1w = c03 * v1x + c13 * v1y + c23 * v1z + t3
      const msk1 = outcode(p1x, p1y, p1z, p1w)

      const v2x = vertices[face + 12], v2y = vertices[face + 13], v2z = vertices[face + 14]
      const p2x = c00 * v2x + c10 * v2y + c20 * v2z + t0
      const p2y = c01 * v2x + c11 * v2y + c21 * v2z + t1
      const p2z = c02 * v2x + c12 * v2y + c22 * v2z + t2
      const p2w = c03 * v2x + c13 * v2y + c23 * v2z + t3
      const msk2 = outcode(p2x, p2y, p2z, p2w)

      if (msk0 & msk1 & msk2) continue
      const outsideAny = msk0 | msk1 | msk2

      let reused: Face | undefined
      let flat: number[]
      let depth: number
      if (outsideAny === 0) {
        if (p0w <= 0 || p1w <= 0 || p2w <= 0) continue
        const inv0 = 1 / p0w, inv1 = 1 / p1w, inv2 = 1 / p2w
        const x0 = p0x * inv0, y0 = p0y * inv0, z0 = p0z * inv0
        const x1 = p1x * inv1, y1 = p1y * inv1, z1 = p1z * inv1
        const x2 = p2x * inv2, y2 = p2y * inv2, z2 = p2z * inv2
        if ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) <= 0) continue
        reused = facePool && facePool.length > 0 ? facePool.pop() : undefined
        if (reused) {
          flat = reused.points
          flat.length = 9
          flat[0] = x0; flat[1] = y0; flat[2] = z0
          flat[3] = x1; flat[4] = y1; flat[5] = z1
          flat[6] = x2; flat[7] = y2; flat[8] = z2
        } else {
          flat = [x0, y0, z0, x1, y1, z1, x2, y2, z2]
        }
        depth = (z0 + z1 + z2) / 3
      } else {
        let polygon: number[][] = [
          [p0x, p0y, p0z, p0w],
          [p1x, p1y, p1z, p1w],
          [p2x, p2y, p2z, p2w]
        ]
        for (let plane = 0; plane < clipPlanes.length; plane++) {
          if (outsideAny & (1 << plane)) polygon = clip(polygon, clipPlanes[plane])
          if (polygon.length < 3) continue faces
        }
        const n = polygon.length
        flat = []
        depth = 0
        for (let j = 0; j < n; j++) {
          const pt = polygon[j]
          const w = pt[3]
          if (w <= 0) continue faces
          const inv = 1 / w
          const px = pt[0] * inv, py = pt[1] * inv, pz = pt[2] * inv
          flat.push(px, py, pz)
          depth += pz
        }
        let area = 0
        for (let j = 0; j < n; j++) {
          const j3 = j * 3
          const next3 = ((j + 1) % n) * 3
          area += flat[j3] * flat[next3 + 1] - flat[j3 + 1] * flat[next3]
        }
        if (area <= 0) continue
        depth /= n
      }

      const fnx = vertices[face + 3], fny = vertices[face + 4], fnz = vertices[face + 5]
      const nx = fnx * invSx, ny = fny * invSy, nz = fnz * invSz
      const invNLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz)
      const ndotl = llx * fnx + lly * fny + llz * fnz
      let diffuse = ndotl > 0 ? ndotl * invNLen : 0
      if (toonSteps >= 2) diffuse = Math.floor(diffuse * toonSteps + 0.5) / toonSteps
      let litR: number, litG: number, litB: number
      let wnx = 0, wny = 0, wnz = 0
      const needWorldNormal = hasHemi || rimStrength > 0 || (pointCount > 0 && unlit < 1)
      if (needWorldNormal) {
        wnx = (a * nx + b * ny + c * nz) * invNLen
        wny = (d * nx + e * ny + f * nz) * invNLen
        wnz = (g * nx + h * ny + k * nz) * invNLen
      }
      if (hasHemi) {
        const ht = wny * 0.5 + 0.5
        const hr = grdR + (skyR - grdR) * ht
        const hg = grdG + (skyG - grdG) * ht
        const hb = grdB + (skyB - grdB) * ht
        const ambW = ambient * 1.25
        const sunW = (1 - ambient * 0.85) * diffuse
        litR = hr * ambW + sunR * sunW
        litG = hg * ambW + sunG * sunW
        litB = hb * ambW + sunB * sunW
      } else {
        const shade = ambient + (1 - ambient) * diffuse
        litR = sunR * shade; litG = sunG * shade; litB = sunB * shade
      }
      if (rimStrength > 0) {
        const vdot = Math.abs(wnx * vax + wny * vay + wnz * vaz)
        const fres = 1 - (vdot > 1 ? 1 : vdot)
        const upMask = 0.45 + 0.55 * (wny > 0 ? wny : 0)
        const rf = rimStrength * fres * fres * upMask
        litR += rimR * rf; litG += rimG * rf; litB += rimB * rf
      }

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

      let baseR = r0, baseG = g0c, baseB = b0c
      if (vColors && vColors.length >= batch.mesh.vertexCount * 3) {
        const ci = (face / 6) * 3
        baseR *= (vColors[ci] + vColors[ci + 3] + vColors[ci + 6]) / 3
        baseG *= (vColors[ci + 1] + vColors[ci + 4] + vColors[ci + 7]) / 3
        baseB *= (vColors[ci + 2] + vColors[ci + 5] + vColors[ci + 8]) / 3
      }
      let red = baseR * (litR + (1 - litR) * unlit)
      let green = baseG * (litG + (1 - litG) * unlit)
      let blue = baseB * (litB + (1 - litB) * unlit)
      if (red < 0) red = 0; else if (red > 1) red = 1
      if (green < 0) green = 0; else if (green > 1) green = 1
      if (blue < 0) blue = 0; else if (blue > 1) blue = 1

      if (invFogSpan > 0) {
        const avgW = (p0w + p1w + p2w) / 3
        let fogT = (avgW - fogNear) * invFogSpan
        if (fogT > 0) {
          if (fogT > 1) fogT = 1
          if (blend === 'additive') {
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
      const tintStr = depthTest ? '' : `rgb(${ri},${gi},${bi})`
      let packedPx = 0
      if (depthTest && isOpaque) {
        channels[0] = ri
        channels[1] = gi
        channels[2] = bi
        channels[3] = 255
        packedPx = packed[0]
      }
      if (reused) {
        reused.depth = depth
        reused.tint = tintStr
        reused.pixel = packedPx
        reused.blend = blend
        reused.blendRank = blendRank
        reused.alpha = alpha
        reused.r = ri
        reused.g = gi
        reused.b = bi
        polygons.push(reused)
      } else {
        polygons.push({
          points: flat,
          depth,
          tint: tintStr,
          pixel: packedPx,
          blend,
          blendRank,
          alpha,
          r: ri,
          g: gi,
          b: bi
        })
      }
    }
  }
}

function depthTarget(width: number, height: number, pixels: Uint32Array, bytes: Uint8ClampedArray) {
  const depth = new Float32Array(width * height)
  const halfW = width * .5, halfH = height * .5

  function triangleOpaque(pts: number[], ia: number, ib: number, ic: number, tint: number) {
    const ax = (1 + pts[ia]) * halfW, ay = (1 - pts[ia + 1]) * halfH, az = pts[ia + 2]
    const bx = (1 + pts[ib]) * halfW, by = (1 - pts[ib + 1]) * halfH, bz = pts[ib + 2]
    const cx = (1 + pts[ic]) * halfW, cy = (1 - pts[ic + 1]) * halfH, cz = pts[ic + 2]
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
    const azc = az - cz, bzc = bz - cz
    const dzx = dax * azc + dbx * bzc
    const startX = x0 + .5 - cx
    for (let y = y0; y <= y1; y++) {
      const dy = y + .5 - cy
      let wa = dax * startX + day * dy
      let wb = dbx * startX + dby * dy
      let z = wa * azc + wb * bzc + cz
      const row = y * width
      for (let x = x0; x <= x1; x++, wa += dax, wb += dbx, z += dzx) {
        if (wa < -1e-9 || wb < -1e-9 || wa + wb > 1 + 1e-9) continue
        const index = row + x
        if (z < depth[index]) {
          depth[index] = z
          pixels[index] = tint
        }
      }
    }
  }

  function triangleBlend(pts: number[], ia: number, ib: number, ic: number, r: number, g: number, b: number, alpha: number, additive: boolean) {
    const ax = (1 + pts[ia]) * halfW, ay = (1 - pts[ia + 1]) * halfH, az = pts[ia + 2]
    const bx = (1 + pts[ib]) * halfW, by = (1 - pts[ib + 1]) * halfH, bz = pts[ib + 2]
    const cx = (1 + pts[ic]) * halfW, cy = (1 - pts[ic + 1]) * halfH, cz = pts[ic + 2]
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
    const azc = az - cz, bzc = bz - cz
    const dzx = dax * azc + dbx * bzc
    const startX = x0 + .5 - cx
    const invA = 1 - alpha
    const sr = r * alpha, sg = g * alpha, sb = b * alpha
    for (let y = y0; y <= y1; y++) {
      const dy = y + .5 - cy
      let wa = dax * startX + day * dy
      let wb = dbx * startX + dby * dy
      let z = wa * azc + wb * bzc + cz
      const row = y * width
      for (let x = x0; x <= x1; x++, wa += dax, wb += dbx, z += dzx) {
        if (wa < -1e-9 || wb < -1e-9 || wa + wb > 1 + 1e-9) continue
        const index = row + x
        if (z <= depth[index] + 1e-5) {
          const off = index << 2
          if (additive) {
            const nr = bytes[off] + sr
            const ng = bytes[off + 1] + sg
            const nb = bytes[off + 2] + sb
            bytes[off] = nr > 255 ? 255 : nr
            bytes[off + 1] = ng > 255 ? 255 : ng
            bytes[off + 2] = nb > 255 ? 255 : nb
            if (bytes[off + 3] < 255) {
              const na = bytes[off + 3] + Math.round(alpha * 255)
              bytes[off + 3] = na > 255 ? 255 : na
            }
          } else {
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

  const alphaFaces: Face[] = []
  const additiveFaces: Face[] = []

  return {
    width, height,
    draw(polygons: Face[], background: number) {
      depth.fill(1)
      pixels.fill(background)
      alphaFaces.length = 0
      additiveFaces.length = 0
      for (let p = 0; p < polygons.length; p++) {
        const face = polygons[p]
        if (face.blend === 'opaque') {
          const { points } = face
          for (let i = 3; i + 3 < points.length; i += 3) triangleOpaque(points, 0, i, i + 3, face.pixel)
        } else if (face.blend === 'alpha') {
          alphaFaces.push(face)
        } else {
          additiveFaces.push(face)
        }
      }
      if (alphaFaces.length > 1) alphaFaces.sort((a, b) => b.depth - a.depth)
      for (let p = 0; p < alphaFaces.length; p++) {
        const face = alphaFaces[p]
        const { points } = face
        for (let i = 3; i + 3 < points.length; i += 3) {
          triangleBlend(points, 0, i, i + 3, face.r, face.g, face.b, face.alpha, false)
        }
      }
      for (let p = 0; p < additiveFaces.length; p++) {
        const face = additiveFaces[p]
        const { points } = face
        for (let i = 3; i + 3 < points.length; i += 3) {
          triangleBlend(points, 0, i, i + 3, face.r, face.g, face.b, face.alpha, true)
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
  const faces: Face[] = []
  for (let column = 0; column < cameras.length; column++) {
    const camera = cameras[column]
    faces.length = 0
    for (let b = 0; b < batches.length; b++) transformBatch(camera, batches[b], faces, resolvedLight, true)
    target.draw(faces, 0)
    for (let y = 0; y < size; y++) sheet.set(frame.subarray(y * size, (y + 1) * size), y * width + column * size)
  }
  return { width, height: size, pixels }
}

export function canvasMeshes(canvas: HTMLCanvasElement, initialLight: LightingInput,
  { transparent = false, depthTest = false } = {}): MeshBackend {
  const ctx = canvas.getContext('2d', { alpha: transparent })
  if (!ctx) throw new Error('Canvas 2D is unavailable')
  let light = normalizeLighting(initialLight)
  const cache = new Map<InstanceBatch, { revision: number; polygons: Face[] }>()
  const facePool: Face[] = []
  const MAX_POOL = 16384
  function recycleFaces(list: Face[]) {
    for (let i = 0; i < list.length && facePool.length < MAX_POOL; i++) facePool.push(list[i])
    list.length = 0
  }
  function clearCache() {
    for (const entry of cache.values()) recycleFaces(entry.polygons)
    cache.clear()
  }
  const cameraTracker = createCameraTracker()
  const polygons: Face[] = []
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
    setLighting(next) {
      if (next) light = normalizeLighting(next)
      clearCache()
    },
    setBackdrop(shader) {
      backdropShader = shader
      backdropLastDrawMs = -1e9
      backdropLastRevision = -1
    },
    setPostProcess() {
      // Canvas 2D gracefully passes through post-process chains without failing
    },
    draw(matrix, clear, visible, stats) {
      if (cameraTracker.update(matrix)) {
        clearCache()
      }
      polygons.length = 0
      for (let b = 0; b < visible.length; b++) {
        const batch = visible[b]
        let entry = cache.get(batch)
        if (!entry || entry.revision !== batch.revision) {
          if (entry) {
            recycleFaces(entry.polygons)
            entry.revision = batch.revision
          } else {
            entry = { revision: batch.revision, polygons: [] }
            cache.set(batch, entry)
          }
          transformBatch(matrix, batch, entry.polygons, light, depthTest, facePool)
        }
        const src = entry.polygons
        for (let i = 0; i < src.length; i++) polygons.push(src[i])
      }
      const effectiveClear = backdropShader?.fallbackColor ?? clear
      if (depthTest) {
        if (!target || target.width !== canvas.width || target.height !== canvas.height) {
          image = ctx.createImageData(canvas.width, canvas.height)
          target = depthTarget(canvas.width, canvas.height, new Uint32Array(image.data.buffer), image.data)
        }
        target.draw(polygons, transparent ? 0 : pixel(effectiveClear[0], effectiveClear[1], effectiveClear[2]))
        ctx.putImageData(image, 0, 0)
        stats.drawCalls = 1
        return
      }
      stats.drawCalls = polygons.length
      polygons.sort((a, b) => (b.depth - a.depth) || (a.blendRank - b.blendRank))
      const w = canvas.width / 2
      const h = canvas.height / 2
      let lastFill = ''
      let lastAlpha = 1
      let lastComp: GlobalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      if (transparent) ctx.clearRect(0, 0, canvas.width, canvas.height)
      else if (backdropShader && renderCanvasBackdrop(backdropShader, canvas.width, canvas.height)) {
        stats.drawCalls += 1
      } else {
        lastFill = css(effectiveClear[0], effectiveClear[1], effectiveClear[2])
        ctx.fillStyle = lastFill
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      for (let p = 0; p < polygons.length; p++) {
        const { points, tint, alpha, blend } = polygons[p]
        const comp: GlobalCompositeOperation = blend === 'additive' ? 'lighter' : 'source-over'
        if (comp !== lastComp) {
          ctx.globalCompositeOperation = comp
          lastComp = comp
        }
        if (alpha !== lastAlpha) {
          ctx.globalAlpha = alpha
          lastAlpha = alpha
        }
        if (tint !== lastFill) {
          ctx.fillStyle = tint
          lastFill = tint
        }
        ctx.beginPath()
        ctx.moveTo((1 + points[0]) * w, (1 - points[1]) * h)
        for (let i = 3; i < points.length; i += 3) ctx.lineTo((1 + points[i]) * w, (1 - points[i + 1]) * h)
        ctx.closePath()
        ctx.fill()
      }
      if (lastAlpha !== 1) ctx.globalAlpha = 1
      if (lastComp !== 'source-over') ctx.globalCompositeOperation = 'source-over'
    },
    release(batch) { cache.delete(batch) },
    releaseMesh(mesh) {
      for (const batch of cache.keys()) if (batch.mesh === mesh) cache.delete(batch)
    },
    dispose() {
      cache.clear()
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
