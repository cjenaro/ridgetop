import type { BatchMeta, BlendMode, Color, InstanceBatch, InstanceTag, Matrix, Mesh, Quaternion, Texture, Vec3 } from './types.ts'
import { captureSourceSite, getMeshMeta, isTestingActive } from './testing-runtime.ts'

export const INSTANCE_SIZE = 16
const white: Vec3 = [1, 1, 1]
const origin: Vec3 = [0, 0, 0]
const uniformScale: Vec3 = [1, 1, 1]

export function instances(
  mesh: Mesh,
  options: number | BlendMode | { capacity?: number; blend?: BlendMode; meta?: BatchMeta; texture?: Texture } = 16,
  textureArg?: Texture
): InstanceBatch {
  const capacity = typeof options === 'number' ? options : typeof options === 'string' ? 16 : (options.capacity ?? 16)
  const blend: BlendMode = typeof options === 'string' ? options : typeof options === 'number' ? 'opaque' : (options.blend ?? 'opaque')
  const texture: Texture | undefined = typeof options === 'object' ? (options.texture ?? textureArg) : textureArg
  if (!Number.isSafeInteger(capacity) || capacity <= 0) throw new RangeError('Invalid batch capacity')
  if (blend !== 'opaque' && blend !== 'alpha' && blend !== 'additive') throw new RangeError('Unknown blend mode')
  let meta: BatchMeta | undefined = typeof options === 'object' && options.meta ? { ...options.meta } : undefined
  if (isTestingActive()) {
    meta ??= {}
    if (!meta.sourceSite) meta.sourceSite = captureSourceSite() ?? getMeshMeta(mesh)?.sourceSite
  }
  const meshRadius = mesh.radius
  let data = new Float32Array(capacity * INSTANCE_SIZE)
  let count = 0
  let revision = 0
  let castsShadows = false
  let jointMatrices: Float32Array<ArrayBuffer> | null = null
  let jointRevision = 0
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  return {
    mesh, blend, ...(texture ? { texture } : {}), min, max,
    get meta() { return meta },
    get data() { return data },
    get count() { return count },
    get revision() { return revision },
    get castsShadows() { return castsShadows },
    get jointMatrices() { return jointMatrices },
    get jointRevision() { return jointRevision },
    setJointMatrices(matrices: Float32Array<ArrayBuffer> | null) {
      if (matrices !== null && (matrices.length < 16 || matrices.length % 16 !== 0)) {
        throw new RangeError('jointMatrices must be a Float32Array with a positive multiple of 16 floats')
      }
      jointMatrices = matrices
      jointRevision++
      revision++
    },
    clear() {
      count = 0
      revision++
      castsShadows = false
      min[0] = Infinity; min[1] = Infinity; min[2] = Infinity
      max[0] = -Infinity; max[1] = -Infinity; max[2] = -Infinity
      if (meta?.tags) meta.tags.length = 0
    },
    add(position = origin, scale = uniformScale, rotation: number | Quaternion = 0, color: Vec3 | Color = white, unlit = 0, tag?: InstanceTag, material = 0) {
      const x = position[0], y = position[1], z = position[2]
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError('Instance position must contain three finite values')
      }
      const sx = scale[0], sy = scale[1], sz = scale[2]
      if (!(sx > 0 && sy > 0 && sz > 0 && Number.isFinite(sx + sy + sz))) {
        throw new RangeError('Instance scale must contain three finite, positive values')
      }
      let rqx = 0, rqy = 0, rqz = 0, rqw = 1
      if (typeof rotation === 'number') {
        if (!Number.isFinite(rotation)) {
          throw new RangeError('Instance rotation requires a finite angle')
        }
        if (rotation !== 0) {
          const half = rotation * 0.5
          rqy = Math.sin(half)
          rqw = Math.cos(half)
        }
      } else {
        const qx = rotation[0], qy = rotation[1], qz = rotation[2], qw = rotation[3]
        const sq = qx * qx + qy * qy + qz * qz + qw * qw
        if (Math.abs(sq - 1) < 1e-6) {
          rqx = qx; rqy = qy; rqz = qz; rqw = qw
        } else {
          const norm = sq > 0 && Number.isFinite(sq) ? Math.sqrt(sq) : Math.hypot(qx, qy, qz, qw)
          if (!Number.isFinite(norm) || !norm) throw new RangeError('Rotation requires a finite, nonzero quaternion')
          const inv = 1 / norm
          rqx = qx * inv; rqy = qy * inv; rqz = qz * inv; rqw = qw * inv
        }
      }
      if (count * INSTANCE_SIZE === data.length) {
        const enlarged = new Float32Array(data.length * 2)
        enlarged.set(data)
        data = enlarged
      }
      const r = color[0], g = color[1], b = color[2]
      const rawA = color.length === 4 ? color[3] : 1
      const alpha = Number.isFinite(rawA) ? (rawA <= 0 ? 0 : rawA >= 1 ? 1 : rawA) : 1
      const at = count * INSTANCE_SIZE
      data[at] = x
      data[at + 1] = y
      data[at + 2] = z
      data[at + 3] = alpha
      data[at + 4] = sx
      data[at + 5] = sy
      data[at + 6] = sz
      // Reserved per-instance material/outline weight slot (default 0 for backward compatibility).
      data[at + 7] = Number.isFinite(material) ? material : 0
      data[at + 8] = r
      data[at + 9] = g
      data[at + 10] = b
      const clampedUnlit = Number.isFinite(unlit) ? (unlit <= 0 ? 0 : unlit >= 1 ? 1 : unlit) : 0
      data[at + 11] = clampedUnlit
      data[at + 12] = rqx
      data[at + 13] = rqy
      data[at + 14] = rqz
      data[at + 15] = rqw
      if (clampedUnlit <= 0.65) castsShadows = true
      if (tag) {
        meta ??= {}
        meta.tags ??= []
        meta.tags[count] = tag
      }
      // Yaw-only rotations (qx === 0 && qz === 0) preserve Y height and horizontal XZ radius,
      // keeping floor/wall/pillar AABBs tight for frustum culling and Early-Z slab ordering.
      const maxXZ = sx >= sz ? sx : sz
      const yawOnly = data[at + 12] === 0 && data[at + 14] === 0
      const maxScale = maxXZ >= sy ? maxXZ : sy
      const reachXZ = meshRadius * (yawOnly ? maxXZ : maxScale)
      const reachY = meshRadius * (yawOnly ? sy : maxScale)
      const x0 = x - reachXZ, x1 = x + reachXZ
      const y0 = y - reachY, y1 = y + reachY
      const z0 = z - reachXZ, z1 = z + reachXZ
      if (x0 < min[0]) min[0] = x0
      if (y0 < min[1]) min[1] = y0
      if (z0 < min[2]) min[2] = z0
      if (x1 > max[0]) max[0] = x1
      if (y1 > max[1]) max[1] = y1
      if (z1 > max[2]) max[2] = z1
      count++
      revision++
    }
  }
}

export function frustum(matrix: Matrix, out = new Float32Array(24)) {
  // left, right, bottom, top, near, far. Normalize only if distances are needed.
  const m0 = matrix[0], m1 = matrix[1], m2 = matrix[2], m3 = matrix[3]
  const m4 = matrix[4], m5 = matrix[5], m6 = matrix[6], m7 = matrix[7]
  const m8 = matrix[8], m9 = matrix[9], m10 = matrix[10], m11 = matrix[11]
  const m12 = matrix[12], m13 = matrix[13], m14 = matrix[14], m15 = matrix[15]
  // left
  out[0] = m3 + m0; out[1] = m7 + m4; out[2] = m11 + m8; out[3] = m15 + m12
  // right
  out[4] = m3 - m0; out[5] = m7 - m4; out[6] = m11 - m8; out[7] = m15 - m12
  // bottom
  out[8] = m3 + m1; out[9] = m7 + m5; out[10] = m11 + m9; out[11] = m15 + m13
  // top
  out[12] = m3 - m1; out[13] = m7 - m5; out[14] = m11 - m9; out[15] = m15 - m13
  // near
  out[16] = m2; out[17] = m6; out[18] = m10; out[19] = m14
  // far
  out[20] = m3 - m2; out[21] = m7 - m6; out[22] = m11 - m10; out[23] = m15 - m14
  return out
}

export function visible(batch: InstanceBatch, planes: Float32Array) {
  if (!batch.count) return false
  const { min, max } = batch
  const min0 = min[0], min1 = min[1], min2 = min[2]
  const max0 = max[0], max1 = max[1], max2 = max[2]
  for (let i = 0; i < 24; i += 4) {
    const x = planes[i]
    const y = planes[i + 1]
    const z = planes[i + 2]
    if (x * (x >= 0 ? max0 : min0) + y * (y >= 0 ? max1 : min1) +
        z * (z >= 0 ? max2 : min2) + planes[i + 3] < 0) return false
  }
  return true
}
