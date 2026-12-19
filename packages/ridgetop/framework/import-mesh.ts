import type { Color, Matrix, Mesh, Quaternion, Texture, TextureFilter, TextureWrap, Vec3 } from './types.ts'
import { mesh, multiply, rotationMatrix } from './geometry.ts'
import { decodeImage, decodePng, isPngBytes } from './texture.ts'
import {
  attachSkin, createSkeleton, MAX_SKIN_BONES,
  type SkeletalClip, type SkeletalInterpolation, type SkeletalTrack, type SkeletalTrackPath,
  type Skeleton, type SkeletonJoint
} from './skinning.ts'

export interface ImportedMeshPart {
  readonly name: string
  readonly mesh: Mesh
  readonly color: Color
  readonly unlit: number
  readonly material?: string
  readonly texture?: Texture
  /** Index into `ParsedGlbScene.skeletons` when this part is skinned. */
  readonly skinIndex?: number
}

export interface ParsedGlbScene {
  readonly parts: ImportedMeshPart[]
  readonly skeletons: Skeleton[]
  readonly clips: SkeletalClip[]
}

const WHITE: Color = [1, 1, 1, 1]
const GLB_MAGIC = 0x46546c67 // 'glTF'
const CHUNK_JSON = 0x4e4f534a // 'JSON'
const CHUNK_BIN = 0x004e4942 // 'BIN\0'

const IDENTITY: Matrix = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
])

function clamp01(value: number): number {
  return !(value > 0) ? 0 : value >= 1 ? 1 : value
}

function linearToSrgb(value: number): number {
  const c = clamp01(value)
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

function isNonDegenerate(positions: ArrayLike<number>, i0: number, i1: number, i2: number): boolean {
  const a = i0 * 3, b = i1 * 3, c = i2 * 3
  const e1x = positions[b] - positions[a]
  const e1y = positions[b + 1] - positions[a + 1]
  const e1z = positions[b + 2] - positions[a + 2]
  const e2x = positions[c] - positions[a]
  const e2y = positions[c + 1] - positions[a + 1]
  const e2z = positions[c + 2] - positions[a + 2]
  const nx = e1y * e2z - e1z * e2y
  const ny = e1z * e2x - e1x * e2z
  const nz = e1x * e2y - e1y * e2x
  const lenSq = nx * nx + ny * ny + nz * nz
  return Number.isFinite(lenSq) && lenSq > 0
}

function buildTriangleMesh(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  vertexCount: number,
  mode: number,
  flipWinding: boolean,
  colors?: ArrayLike<number> | null,
  uvs?: ArrayLike<number> | null,
  uvIndices?: ArrayLike<number> | null,
  joints?: Uint8Array | null,
  weights?: Float32Array | null
): Mesh | null {
  const count = indices ? indices.length : vertexCount
  let maxTris = 0
  if (mode === 4) {
    if (count < 3 || count % 3 !== 0) {
      throw new RangeError('glTF TRIANGLES primitive must contain complete triangles')
    }
    maxTris = count / 3
  } else if (mode === 5 || mode === 6) {
    if (count < 3) return null
    maxTris = count - 2
  } else {
    return null
  }

  const hasSkin = Boolean(joints && weights)
  const flat = new Float32Array(maxTris * 9)
  const flatCol = colors ? new Float32Array(maxTris * 9) : null
  const flatUv = uvs ? new Float32Array(maxTris * 6) : null
  const flatJoints = hasSkin ? new Uint8Array(maxTris * 12) : null
  const flatWeights = hasSkin ? new Float32Array(maxTris * 12) : null
  let out = 0
  let uvOut = 0
  let skinOut = 0

  const emitTri = (a: number, b: number, c: number, ua = a, ub = b, uc = c) => {
    const i0 = a
    const i1 = flipWinding ? c : b
    const i2 = flipWinding ? b : c
    if (!isNonDegenerate(positions, i0, i1, i2)) return
    const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3
    flat[out] = positions[p0]
    flat[out + 1] = positions[p0 + 1]
    flat[out + 2] = positions[p0 + 2]
    flat[out + 3] = positions[p1]
    flat[out + 4] = positions[p1 + 1]
    flat[out + 5] = positions[p1 + 2]
    flat[out + 6] = positions[p2]
    flat[out + 7] = positions[p2 + 1]
    flat[out + 8] = positions[p2 + 2]
    if (flatCol && colors) {
      flatCol[out] = colors[p0]; flatCol[out + 1] = colors[p0 + 1]; flatCol[out + 2] = colors[p0 + 2]
      flatCol[out + 3] = colors[p1]; flatCol[out + 4] = colors[p1 + 1]; flatCol[out + 5] = colors[p1 + 2]
      flatCol[out + 6] = colors[p2]; flatCol[out + 7] = colors[p2 + 1]; flatCol[out + 8] = colors[p2 + 2]
    }
    if (flatUv && uvs) {
      const ui0 = ua
      const ui1 = flipWinding ? uc : ub
      const ui2 = flipWinding ? ub : uc
      if (ui0 >= 0) { flatUv[uvOut] = uvs[ui0 * 2]; flatUv[uvOut + 1] = uvs[ui0 * 2 + 1] }
      if (ui1 >= 0) { flatUv[uvOut + 2] = uvs[ui1 * 2]; flatUv[uvOut + 3] = uvs[ui1 * 2 + 1] }
      if (ui2 >= 0) { flatUv[uvOut + 4] = uvs[ui2 * 2]; flatUv[uvOut + 5] = uvs[ui2 * 2 + 1] }
      uvOut += 6
    }
    if (flatJoints && flatWeights && joints && weights) {
      const s0 = i0 * 4, s1 = i1 * 4, s2 = i2 * 4
      flatJoints[skinOut] = joints[s0]; flatJoints[skinOut + 1] = joints[s0 + 1]
      flatJoints[skinOut + 2] = joints[s0 + 2]; flatJoints[skinOut + 3] = joints[s0 + 3]
      flatJoints[skinOut + 4] = joints[s1]; flatJoints[skinOut + 5] = joints[s1 + 1]
      flatJoints[skinOut + 6] = joints[s1 + 2]; flatJoints[skinOut + 7] = joints[s1 + 3]
      flatJoints[skinOut + 8] = joints[s2]; flatJoints[skinOut + 9] = joints[s2 + 1]
      flatJoints[skinOut + 10] = joints[s2 + 2]; flatJoints[skinOut + 11] = joints[s2 + 3]

      flatWeights[skinOut] = weights[s0]; flatWeights[skinOut + 1] = weights[s0 + 1]
      flatWeights[skinOut + 2] = weights[s0 + 2]; flatWeights[skinOut + 3] = weights[s0 + 3]
      flatWeights[skinOut + 4] = weights[s1]; flatWeights[skinOut + 5] = weights[s1 + 1]
      flatWeights[skinOut + 6] = weights[s1 + 2]; flatWeights[skinOut + 7] = weights[s1 + 3]
      flatWeights[skinOut + 8] = weights[s2]; flatWeights[skinOut + 9] = weights[s2 + 1]
      flatWeights[skinOut + 10] = weights[s2 + 2]; flatWeights[skinOut + 11] = weights[s2 + 3]
      skinOut += 12
    }
    out += 9
  }

  if (mode === 4) {
    if (indices) {
      if (uvIndices) {
        for (let i = 0; i < count; i += 3) {
          emitTri(indices[i], indices[i + 1], indices[i + 2], uvIndices[i], uvIndices[i + 1], uvIndices[i + 2])
        }
      } else {
        for (let i = 0; i < count; i += 3) emitTri(indices[i], indices[i + 1], indices[i + 2])
      }
    } else {
      for (let i = 0; i < count; i += 3) emitTri(i, i + 1, i + 2)
    }
  } else if (mode === 5) {
    for (let i = 0; i + 2 < count; i++) {
      const a = indices ? indices[i] : i
      const b = indices ? indices[i + 1] : i + 1
      const c = indices ? indices[i + 2] : i + 2
      if ((i & 1) === 0) emitTri(a, b, c)
      else emitTri(a, c, b)
    }
  } else {
    const root = indices ? indices[0] : 0
    for (let i = 1; i + 1 < count; i++) {
      const b = indices ? indices[i] : i
      const c = indices ? indices[i + 1] : i + 1
      emitTri(root, b, c)
    }
  }

  if (out === 0) return null
  const finalPos = out === flat.length ? flat : flat.subarray(0, out)
  const finalCol = flatCol ? (out === flatCol.length ? flatCol : flatCol.subarray(0, out)) : undefined
  const finalUv = flatUv ? (uvOut === flatUv.length ? flatUv : flatUv.subarray(0, uvOut)) : undefined
  const built = mesh(finalPos, undefined, finalCol, finalUv)
  if (flatJoints && flatWeights) {
    const finalJoints = skinOut === flatJoints.length ? flatJoints : flatJoints.slice(0, skinOut)
    const finalWeights = skinOut === flatWeights.length ? flatWeights : flatWeights.slice(0, skinOut)
    return attachSkin(built, finalJoints, finalWeights)
  }
  return built
}

/**
 * Parse a Wavefront `.obj` string into Ridgetop meshes grouped by `o`/`g`/`usemtl`.
 * Supports `v`, `f` (`v`, `v/vt`, `v//vn`, `v/vt/vn`), negative indices, and fan triangulation of quads/n-gons.
 */
export function parseObj(source: string): ImportedMeshPart[] {
  if (typeof source !== 'string' || !source.trim()) {
    throw new RangeError('OBJ source is empty')
  }

  const positions: number[] = []
  const texcoords: number[] = []
  interface GroupBucket {
    name: string
    material?: string
    indices: number[]
    uvIndices: number[]
    hasUvs: boolean
  }
  const buckets = new Map<string, GroupBucket>()
  let currentObject = ''
  let currentGroup = ''
  let currentMaterial: string | undefined

  const rawLines = source.split(/\r?\n/)
  let lineNo = 0
  const stripComment = (raw: string) => {
    const at = raw.indexOf('#')
    return at >= 0 ? raw.slice(0, at) : raw
  }

  while (lineNo < rawLines.length) {
    const startLine = lineNo + 1
    let line = stripComment(rawLines[lineNo++])
    while (line.endsWith('\\') && lineNo < rawLines.length) {
      line = line.slice(0, -1) + ' ' + stripComment(rawLines[lineNo++])
    }
    const trimmed = line.trim()
    if (!trimmed) continue

    const parts = trimmed.split(/\s+/)
    const keyword = parts[0]

    if (keyword === 'v') {
      if (parts.length < 4) {
        throw new RangeError(`Invalid OBJ vertex at line ${startLine}: expected 3 coordinates`)
      }
      const x = Number(parts[1])
      const y = Number(parts[2])
      const z = Number(parts[3])
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new RangeError(`Invalid OBJ vertex coordinates at line ${startLine}`)
      }
      positions.push(x, y, z)
    } else if (keyword === 'vt') {
      if (parts.length < 3) {
        throw new RangeError(`Invalid OBJ texcoord at line ${startLine}: expected at least 2 coordinates`)
      }
      const u = Number(parts[1])
      const v = Number(parts[2])
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        throw new RangeError(`Invalid OBJ texcoord coordinates at line ${startLine}`)
      }
      // OBJ uses bottom-left UV origin; flip V to Ridgetop / glTF top-left origin.
      texcoords.push(u, 1 - v)
    } else if (keyword === 'o') {
      currentObject = trimmed.slice(1).trim()
      currentGroup = ''
    } else if (keyword === 'g') {
      currentGroup = trimmed.slice(1).trim()
    } else if (keyword === 'usemtl') {
      const mat = trimmed.slice(6).trim()
      currentMaterial = mat || undefined
    } else if (keyword === 'f') {
      if (parts.length < 4) {
        throw new RangeError(`Invalid OBJ face at line ${startLine}: expected at least 3 vertices`)
      }
      const vertexCount = positions.length / 3
      const texcoordCount = texcoords.length / 2
      const faceIndices: number[] = []
      const faceUvIndices: number[] = []
      let faceHasUvs = false
      for (let i = 1; i < parts.length; i++) {
        const token = parts[i]
        const slashAt = token.indexOf('/')
        const vToken = slashAt >= 0 ? token.slice(0, slashAt) : token
        if (!/^-?\d+$/.test(vToken)) {
          throw new RangeError(`Invalid OBJ face vertex index "${token}" at line ${startLine}`)
        }
        const raw = Number(vToken)
        if (raw === 0 || !Number.isSafeInteger(raw)) {
          throw new RangeError(`Invalid OBJ face vertex index "${token}" at line ${startLine}`)
        }
        const idx = raw > 0 ? raw - 1 : vertexCount + raw
        if (idx < 0 || idx >= vertexCount) {
          throw new RangeError(`OBJ face vertex index ${raw} out of range at line ${startLine}`)
        }
        faceIndices.push(idx)

        let uvIdx = -1
        if (slashAt >= 0) {
          const secondSlash = token.indexOf('/', slashAt + 1)
          const vtToken = secondSlash >= 0 ? token.slice(slashAt + 1, secondSlash) : token.slice(slashAt + 1)
          if (vtToken.length > 0 && /^-?\d+$/.test(vtToken)) {
            const rawVt = Number(vtToken)
            if (rawVt !== 0 && Number.isSafeInteger(rawVt)) {
              const resolvedVt = rawVt > 0 ? rawVt - 1 : texcoordCount + rawVt
              if (resolvedVt >= 0 && resolvedVt < texcoordCount) {
                uvIdx = resolvedVt
                faceHasUvs = true
              }
            }
          }
        }
        faceUvIndices.push(uvIdx)
      }

      const partName = currentGroup || currentObject || currentMaterial || 'default'
      const key = `${partName}\0${currentMaterial ?? ''}`
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = { name: partName, material: currentMaterial, indices: [], uvIndices: [], hasUvs: false }
        buckets.set(key, bucket)
      }
      if (faceHasUvs) bucket.hasUvs = true

      for (let k = 1; k + 1 < faceIndices.length; k++) {
        bucket.indices.push(faceIndices[0], faceIndices[k], faceIndices[k + 1])
        bucket.uvIndices.push(faceUvIndices[0], faceUvIndices[k], faceUvIndices[k + 1])
      }
    }
  }

  if (!positions.length || !buckets.size) {
    throw new RangeError('OBJ source contains no valid faces')
  }

  const results: ImportedMeshPart[] = []
  for (const bucket of buckets.values()) {
    const built = buildTriangleMesh(
      positions,
      bucket.indices,
      positions.length / 3,
      4,
      false,
      null,
      bucket.hasUvs ? texcoords : null,
      bucket.hasUvs ? bucket.uvIndices : null
    )
    if (!built) continue
    const part: ImportedMeshPart = bucket.material !== undefined
      ? { name: bucket.name, mesh: built, color: WHITE, unlit: 0, material: bucket.material }
      : { name: bucket.name, mesh: built, color: WHITE, unlit: 0 }
    results.push(part)
  }

  if (!results.length) {
    throw new RangeError('OBJ source contains no valid non-degenerate triangles')
  }
  return results
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  throw new TypeError('Expected a Uint8Array or ArrayBuffer')
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteArray(value: unknown, length: number): value is number[] {
  if (!Array.isArray(value) || value.length !== length) return false
  for (let i = 0; i < length; i++) {
    if (typeof value[i] !== 'number' || !Number.isFinite(value[i])) return false
  }
  return true
}

function getArrayObject(arr: unknown, index: unknown, label: string): Record<string, unknown> {
  if (!Array.isArray(arr) || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= arr.length) {
    throw new RangeError(`Missing glTF ${label} ${String(index)}`)
  }
  const item = arr[index]
  if (!isPlainObject(item)) {
    throw new RangeError(`Invalid glTF ${label} ${index}`)
  }
  return item
}

function nodeLocalMatrix(node: Record<string, unknown>): Matrix {
  if (node.matrix !== undefined) {
    if (!isFiniteArray(node.matrix, 16)) {
      throw new RangeError('Invalid glTF node matrix')
    }
    return new Float32Array(node.matrix)
  }
  const t = node.translation ?? [0, 0, 0]
  const r = node.rotation ?? [0, 0, 0, 1]
  const s = node.scale ?? [1, 1, 1]
  if (!isFiniteArray(t, 3) || !isFiniteArray(r, 4) || !isFiniteArray(s, 3)) {
    throw new RangeError('Invalid glTF node TRS transform')
  }
  const qLen = Math.hypot(r[0], r[1], r[2], r[3])
  const q = qLen > 0 ? [r[0] / qLen, r[1] / qLen, r[2] / qLen, r[3] / qLen] : [0, 0, 0, 1]
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = rotationMatrix(q)
  return new Float32Array([
    m00 * s[0], m10 * s[0], m20 * s[0], 0,
    m01 * s[1], m11 * s[1], m21 * s[1], 0,
    m02 * s[2], m12 * s[2], m22 * s[2], 0,
    t[0], t[1], t[2], 1
  ])
}

function matrixDeterminant3(m: Matrix): number {
  return (
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2])
  )
}

function resolveAccessorSlice(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, minStride: number) {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'accessor')
  if (typeof accessor.count !== 'number' || !Number.isSafeInteger(accessor.count) || accessor.count <= 0) {
    throw new RangeError(`Invalid glTF accessor count at ${accessorIndex}`)
  }
  const count = accessor.count
  if (accessor.bufferView === undefined) {
    throw new RangeError(`glTF accessor ${accessorIndex} has no bufferView`)
  }
  const viewDef = getArrayObject(gltf.bufferViews, accessor.bufferView, 'bufferView')
  if ((viewDef.buffer ?? 0) !== 0 || !bin) {
    throw new RangeError(`glTF bufferView ${String(accessor.bufferView)} requires binary chunk buffer 0`)
  }
  const viewOffset = viewDef.byteOffset ?? 0
  const viewLength = viewDef.byteLength
  const accOffset = accessor.byteOffset ?? 0
  if (
    typeof viewOffset !== 'number' || !Number.isSafeInteger(viewOffset) || viewOffset < 0 ||
    typeof viewLength !== 'number' || !Number.isSafeInteger(viewLength) || viewLength < 0 ||
    typeof accOffset !== 'number' || !Number.isSafeInteger(accOffset) || accOffset < 0 ||
    viewOffset + viewLength > bin.byteLength
  ) {
    throw new RangeError(`glTF bufferView ${String(accessor.bufferView)} exceeds binary chunk bounds`)
  }
  const stride = viewDef.byteStride ?? minStride
  if (typeof stride !== 'number' || !Number.isSafeInteger(stride) || stride < minStride) {
    throw new RangeError(`Invalid glTF byteStride ${String(stride)} for accessor ${accessorIndex}`)
  }
  const start = viewOffset + accOffset
  const end = start + (count - 1) * stride + minStride
  if (!Number.isSafeInteger(end) || end > viewOffset + viewLength || end > bin.byteLength) {
    throw new RangeError(`glTF accessor ${accessorIndex} exceeds bufferView bounds`)
  }
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  return { accessor, count, dv, start, stride }
}

function readPositions(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, world: Matrix): Float32Array {
  const { accessor, count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, 12)
  if (accessor.type !== 'VEC3' || accessor.componentType !== 5126) {
    throw new RangeError(`glTF POSITION accessor ${accessorIndex} must be FLOAT VEC3`)
  }
  const out = new Float32Array(count * 3)
  const m0 = world[0], m1 = world[1], m2 = world[2]
  const m4 = world[4], m5 = world[5], m6 = world[6]
  const m8 = world[8], m9 = world[9], m10 = world[10]
  const m12 = world[12], m13 = world[13], m14 = world[14]
  for (let i = 0; i < count; i++) {
    const off = start + i * stride
    const x = dv.getFloat32(off, true)
    const y = dv.getFloat32(off + 4, true)
    const z = dv.getFloat32(off + 8, true)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError(`Non-finite vertex position in glTF accessor ${accessorIndex}`)
    }
    const dst = i * 3
    out[dst] = m0 * x + m4 * y + m8 * z + m12
    out[dst + 1] = m1 * x + m5 * y + m9 * z + m13
    out[dst + 2] = m2 * x + m6 * y + m10 * z + m14
    if (!Number.isFinite(out[dst]) || !Number.isFinite(out[dst + 1]) || !Number.isFinite(out[dst + 2])) {
      throw new RangeError(`Transformed vertex position overflowed Float32 in glTF accessor ${accessorIndex}`)
    }
  }
  return out
}

function readIndices(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, vertexCount: number): Uint32Array {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'index accessor')
  if (accessor.type !== 'SCALAR') {
    throw new RangeError(`glTF index accessor ${accessorIndex} must be SCALAR`)
  }
  const compSize = accessor.componentType === 5121 ? 1
    : accessor.componentType === 5123 ? 2
    : accessor.componentType === 5125 ? 4
    : 0
  if (!compSize) {
    throw new RangeError(`Unsupported glTF index componentType ${String(accessor.componentType)}`)
  }
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, compSize)
  const out = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const off = start + i * stride
    const idx = compSize === 1 ? dv.getUint8(off)
      : compSize === 2 ? dv.getUint16(off, true)
      : dv.getUint32(off, true)
    if (idx >= vertexCount) {
      throw new RangeError(`glTF index ${idx} exceeds vertex count ${vertexCount}`)
    }
    out[i] = idx
  }
  return out
}

function readColors(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, expectedCount: number): Float32Array | null {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'color accessor')
  const comps = accessor.type === 'VEC3' ? 3 : accessor.type === 'VEC4' ? 4 : 0
  if (!comps) return null
  const compSize = accessor.componentType === 5126 ? 4 : accessor.componentType === 5121 ? 1 : accessor.componentType === 5123 ? 2 : 0
  if (!compSize) return null
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, comps * compSize)
  if (count < expectedCount) return null
  const out = new Float32Array(expectedCount * 3)
  for (let i = 0; i < expectedCount; i++) {
    const off = start + i * stride
    for (let c = 0; c < 3; c++) {
      const raw = compSize === 4 ? dv.getFloat32(off + c * 4, true)
        : compSize === 1 ? dv.getUint8(off + c) / 255
        : dv.getUint16(off + c * 2, true) / 65535
      out[i * 3 + c] = linearToSrgb(Number.isFinite(raw) ? raw : 1)
    }
  }
  return out
}

function readUvs(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, expectedCount: number): Float32Array | null {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'texcoord accessor')
  if (accessor.type !== 'VEC2') return null
  const compSize = accessor.componentType === 5126 ? 4 : accessor.componentType === 5121 ? 1 : accessor.componentType === 5123 ? 2 : 0
  if (!compSize) return null
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, 2 * compSize)
  if (count < expectedCount) return null
  const out = new Float32Array(expectedCount * 2)
  for (let i = 0; i < expectedCount; i++) {
    const off = start + i * stride
    const rawU = compSize === 4 ? dv.getFloat32(off, true)
      : compSize === 1 ? dv.getUint8(off) / 255
      : dv.getUint16(off, true) / 65535
    const rawV = compSize === 4 ? dv.getFloat32(off + 4, true)
      : compSize === 1 ? dv.getUint8(off + 1) / 255
      : dv.getUint16(off + 2, true) / 65535
    out[i * 2] = Number.isFinite(rawU) ? rawU : 0
    out[i * 2 + 1] = Number.isFinite(rawV) ? rawV : 0
  }
  return out
}

function readJoints(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, expectedCount: number): Uint8Array<ArrayBuffer> | null {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'JOINTS_0 accessor')
  if (accessor.type !== 'VEC4') return null
  const compSize = accessor.componentType === 5121 ? 1 : accessor.componentType === 5123 ? 2 : 0
  if (!compSize) return null
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, 4 * compSize)
  if (count < expectedCount) return null
  const out = new Uint8Array(expectedCount * 4)
  for (let i = 0; i < expectedCount; i++) {
    const off = start + i * stride
    for (let c = 0; c < 4; c++) {
      const val = compSize === 1 ? dv.getUint8(off + c) : dv.getUint16(off + c * 2, true)
      out[i * 4 + c] = val > 255 ? 255 : val
    }
  }
  return out
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '')
  const binary = atob(clean)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

interface PendingTextureRef {
  readonly cacheKey: string
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly filter: TextureFilter
  readonly wrap: TextureWrap
}

function resolveBaseColorImage(
  gltf: Record<string, unknown>,
  bin: Uint8Array | null,
  mat: Record<string, unknown> | undefined
): PendingTextureRef | null {
  if (!isPlainObject(mat)) return null
  const pbr = isPlainObject(mat.pbrMetallicRoughness) ? mat.pbrMetallicRoughness : undefined
  const bct = isPlainObject(pbr?.baseColorTexture) ? pbr.baseColorTexture : undefined
  if (!bct || typeof bct.index !== 'number' || !Number.isInteger(bct.index)) return null
  if (!Array.isArray(gltf.textures) || bct.index < 0 || bct.index >= gltf.textures.length) return null
  const texDef = gltf.textures[bct.index]
  if (!isPlainObject(texDef) || typeof texDef.source !== 'number' || !Number.isInteger(texDef.source)) return null
  if (!Array.isArray(gltf.images) || texDef.source < 0 || texDef.source >= gltf.images.length) return null
  const imgDef = gltf.images[texDef.source]
  if (!isPlainObject(imgDef)) return null

  let filter: TextureFilter = 'linear'
  let wrap: TextureWrap = 'repeat'
  if (typeof texDef.sampler === 'number' && Number.isInteger(texDef.sampler) && Array.isArray(gltf.samplers)) {
    const samp = gltf.samplers[texDef.sampler]
    if (isPlainObject(samp)) {
      const mag = samp.magFilter
      const min = samp.minFilter
      if (mag === 9728 || (mag === undefined && (min === 9728 || min === 9984 || min === 9986))) {
        filter = 'nearest'
      }
      if (samp.wrapS === 33071 || samp.wrapT === 33071) {
        wrap = 'clamp'
      }
    }
  }

  let bytes: Uint8Array | null = null
  let mimeType = typeof imgDef.mimeType === 'string' ? imgDef.mimeType : 'image/png'
  if (typeof imgDef.bufferView === 'number' && Number.isInteger(imgDef.bufferView)) {
    if (!bin || !Array.isArray(gltf.bufferViews) || imgDef.bufferView < 0 || imgDef.bufferView >= gltf.bufferViews.length) {
      return null
    }
    const viewDef = gltf.bufferViews[imgDef.bufferView]
    if (!isPlainObject(viewDef) || (viewDef.buffer ?? 0) !== 0) return null
    const viewOffset = typeof viewDef.byteOffset === 'number' ? viewDef.byteOffset : 0
    const viewLength = viewDef.byteLength
    if (
      !Number.isSafeInteger(viewOffset) || viewOffset < 0 ||
      typeof viewLength !== 'number' || !Number.isSafeInteger(viewLength) || viewLength <= 0 ||
      viewOffset + viewLength > bin.byteLength
    ) {
      return null
    }
    bytes = bin.subarray(viewOffset, viewOffset + viewLength)
  } else if (typeof imgDef.uri === 'string' && imgDef.uri.startsWith('data:')) {
    const comma = imgDef.uri.indexOf(',')
    if (comma < 0) return null
    const header = imgDef.uri.slice(5, comma)
    const payload = imgDef.uri.slice(comma + 1)
    const semi = header.indexOf(';')
    if (semi > 0) mimeType = header.slice(0, semi)
    if (header.includes(';base64')) {
      bytes = decodeBase64Bytes(payload)
    }
  }
  if (!bytes || !bytes.byteLength) return null
  return {
    cacheKey: `${texDef.source}:${filter}:${wrap}`,
    bytes,
    mimeType,
    filter,
    wrap
  }
}

function readWeights(gltf: Record<string, unknown>, bin: Uint8Array | null, accessorIndex: number, expectedCount: number): Float32Array<ArrayBuffer> | null {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, 'WEIGHTS_0 accessor')
  if (accessor.type !== 'VEC4') return null
  const compSize = accessor.componentType === 5126 ? 4 : accessor.componentType === 5121 ? 1 : accessor.componentType === 5123 ? 2 : 0
  if (!compSize) return null
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, 4 * compSize)
  if (count < expectedCount) return null
  const out = new Float32Array(expectedCount * 4)
  for (let i = 0; i < expectedCount; i++) {
    const off = start + i * stride
    let sum = 0
    for (let c = 0; c < 4; c++) {
      const raw = compSize === 4 ? dv.getFloat32(off + c * 4, true)
        : compSize === 1 ? dv.getUint8(off + c) / 255
        : dv.getUint16(off + c * 2, true) / 65535
      const w = Number.isFinite(raw) && raw > 0 ? raw : 0
      out[i * 4 + c] = w
      sum += w
    }
    if (sum > 1e-6 && Math.abs(sum - 1) > 1e-5) {
      const inv = 1 / sum
      out[i * 4] *= inv
      out[i * 4 + 1] *= inv
      out[i * 4 + 2] *= inv
      out[i * 4 + 3] *= inv
    }
  }
  return out
}

function readFloatAccessor(
  gltf: Record<string, unknown>,
  bin: Uint8Array | null,
  accessorIndex: number,
  expectedType: 'SCALAR' | 'VEC3' | 'VEC4' | 'MAT4'
): Float32Array<ArrayBuffer> {
  const accessor = getArrayObject(gltf.accessors, accessorIndex, `${expectedType} accessor`)
  if (accessor.type !== expectedType) {
    throw new RangeError(`Expected glTF ${expectedType} accessor, got ${String(accessor.type)}`)
  }
  const comps = expectedType === 'SCALAR' ? 1 : expectedType === 'VEC3' ? 3 : expectedType === 'VEC4' ? 4 : 16
  const ct = accessor.componentType
  const compSize = ct === 5126 ? 4 : ct === 5120 || ct === 5121 ? 1 : ct === 5122 || ct === 5123 ? 2 : 0
  if (!compSize) {
    throw new RangeError(`Unsupported glTF componentType ${String(ct)} for ${expectedType} accessor`)
  }
  const { count, dv, start, stride } = resolveAccessorSlice(gltf, bin, accessorIndex, comps * compSize)
  const out = new Float32Array(count * comps)
  for (let i = 0; i < count; i++) {
    const off = start + i * stride
    for (let c = 0; c < comps; c++) {
      let val: number
      if (ct === 5126) val = dv.getFloat32(off + c * 4, true)
      else if (ct === 5120) val = Math.max(-1, dv.getInt8(off + c) / 127)
      else if (ct === 5121) val = dv.getUint8(off + c) / 255
      else if (ct === 5122) val = Math.max(-1, dv.getInt16(off + c * 2, true) / 32767)
      else val = dv.getUint16(off + c * 2, true) / 65535
      out[i * comps + c] = Number.isFinite(val) ? val : 0
    }
  }
  return out
}

function mat3ToQuat(
  m00: number, m01: number, m02: number,
  m10: number, m11: number, m12: number,
  m20: number, m21: number, m22: number
): Quaternion {
  const trace = m00 + m11 + m22
  let x: number, y: number, z: number, w: number
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(Math.max(1e-12, trace + 1))
    w = 0.25 / s
    x = (m21 - m12) * s
    y = (m02 - m20) * s
    z = (m10 - m01) * s
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + m00 - m11 - m22))
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + m11 - m00 - m22))
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = 2 * Math.sqrt(Math.max(1e-12, 1 + m22 - m00 - m11))
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  const len = Math.hypot(x, y, z, w) || 1
  return [x / len, y / len, z / len, w / len]
}

function isIdentityTrs(trs: { translation: Vec3; rotation: Quaternion; scale: Vec3 }): boolean {
  const [tx, ty, tz] = trs.translation
  const [rx, ry, rz, rw] = trs.rotation
  const [sx, sy, sz] = trs.scale
  return Math.abs(tx) < 1e-6 && Math.abs(ty) < 1e-6 && Math.abs(tz) < 1e-6 &&
    Math.abs(rx) < 1e-6 && Math.abs(ry) < 1e-6 && Math.abs(rz) < 1e-6 && Math.abs(Math.abs(rw) - 1) < 1e-6 &&
    Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6 && Math.abs(sz - 1) < 1e-6
}

function decomposeNodeTrs(node: Record<string, unknown>): { translation: Vec3; rotation: Quaternion; scale: Vec3 } {
  if (node.matrix !== undefined) {
    const m = nodeLocalMatrix(node)
    const tx = m[12], ty = m[13], tz = m[14]
    let sx = Math.hypot(m[0], m[1], m[2]) || 1
    const sy = Math.hypot(m[4], m[5], m[6]) || 1
    const sz = Math.hypot(m[8], m[9], m[10]) || 1
    if (matrixDeterminant3(m) < 0) sx = -sx
    const invSx = 1 / sx, invSy = 1 / sy, invSz = 1 / sz
    const q = mat3ToQuat(
      m[0] * invSx, m[4] * invSy, m[8] * invSz,
      m[1] * invSx, m[5] * invSy, m[9] * invSz,
      m[2] * invSx, m[6] * invSy, m[10] * invSz
    )
    return { translation: [tx, ty, tz], rotation: q, scale: [sx, sy, sz] }
  }
  const t = Array.isArray(node.translation) ? node.translation : [0, 0, 0]
  const r = Array.isArray(node.rotation) ? node.rotation : [0, 0, 0, 1]
  const s = Array.isArray(node.scale) ? node.scale : [1, 1, 1]
  const qx = Number(r[0]) || 0, qy = Number(r[1]) || 0, qz = Number(r[2]) || 0, qw = r[3] === undefined ? 1 : Number(r[3])
  const qLen = Math.hypot(qx, qy, qz, qw) || 1
  return {
    translation: [Number(t[0]) || 0, Number(t[1]) || 0, Number(t[2]) || 0],
    rotation: [qx / qLen, qy / qLen, qz / qLen, qw / qLen],
    scale: [s[0] === undefined ? 1 : Number(s[0]), s[1] === undefined ? 1 : Number(s[1]), s[2] === undefined ? 1 : Number(s[2])]
  }
}

function extractMaterial(mat: Record<string, unknown> | undefined): { color: Color; unlit: number; material?: string } {
  if (!isPlainObject(mat)) return { color: WHITE, unlit: 0 }
  const pbr = isPlainObject(mat.pbrMetallicRoughness) ? mat.pbrMetallicRoughness : undefined
  const bcf = Array.isArray(pbr?.baseColorFactor) ? pbr.baseColorFactor : undefined
  const br = bcf && typeof bcf[0] === 'number' && Number.isFinite(bcf[0]) ? Math.max(0, bcf[0]) : 1
  const bg = bcf && typeof bcf[1] === 'number' && Number.isFinite(bcf[1]) ? Math.max(0, bcf[1]) : 1
  const bb = bcf && typeof bcf[2] === 'number' && Number.isFinite(bcf[2]) ? Math.max(0, bcf[2]) : 1
  const ba = bcf && typeof bcf[3] === 'number' && Number.isFinite(bcf[3]) ? clamp01(bcf[3]) : 1

  const ef = Array.isArray(mat.emissiveFactor) ? mat.emissiveFactor : undefined
  const er = ef && typeof ef[0] === 'number' && Number.isFinite(ef[0]) ? Math.max(0, ef[0]) : 0
  const eg = ef && typeof ef[1] === 'number' && Number.isFinite(ef[1]) ? Math.max(0, ef[1]) : 0
  const eb = ef && typeof ef[2] === 'number' && Number.isFinite(ef[2]) ? Math.max(0, ef[2]) : 0

  const baseSum = br + bg + bb
  const emissiveSum = er + eg + eb
  const totalSum = baseSum + emissiveSum
  const isKhrUnlit = isPlainObject(mat.extensions) && Object.hasOwn(mat.extensions, 'KHR_materials_unlit')

  const unlit = isKhrUnlit ? 1 : (emissiveSum > 0 && totalSum > 0 ? clamp01(emissiveSum / totalSum) : 0)
  const lr = clamp01(br + er)
  const lg = clamp01(bg + eg)
  const lb = clamp01(bb + eb)

  const color: Color = [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb), ba]
  return typeof mat.name === 'string' ? { color, unlit, material: mat.name } : { color, unlit }
}

/**
 * Parse a binary glTF 2.0 (`.glb`) buffer into Ridgetop meshes, skeletons (`skins[]`),
 * and skeletal animation clips (`animations[]`).
 * Skinned primitives keep mesh-local bind positions and populate `mesh.skin` (`JOINTS_0` + `WEIGHTS_0`).
 */
interface GlbParseInternalResult extends ParsedGlbScene {
  pendingTextures: { partIndex: number; ref: PendingTextureRef }[]
}

function parseGlbInternal(bytes: Uint8Array | ArrayBuffer): GlbParseInternalResult {
  const u8 = toUint8Array(bytes)
  if (u8.byteLength < 20) {
    throw new RangeError('GLB buffer is too short to contain a valid header')
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  if (dv.getUint32(0, true) !== GLB_MAGIC) {
    throw new RangeError('Invalid GLB header magic (expected "glTF")')
  }
  const version = dv.getUint32(4, true)
  if (version !== 2) {
    throw new RangeError(`Unsupported GLB version ${version} (expected 2)`)
  }
  const totalLength = dv.getUint32(8, true)
  if (totalLength < 20 || totalLength > u8.byteLength) {
    throw new RangeError(`Invalid GLB total length ${totalLength} for ${u8.byteLength}-byte buffer`)
  }

  let offset = 12
  const jsonLength = dv.getUint32(offset, true)
  const jsonType = dv.getUint32(offset + 4, true)
  if (jsonType !== CHUNK_JSON) {
    throw new RangeError('First GLB chunk must be JSON')
  }
  if (jsonLength === 0 || offset + 8 + jsonLength > totalLength) {
    throw new RangeError('GLB JSON chunk exceeds container length')
  }
  let gltf: Record<string, unknown>
  try {
    const jsonText = new TextDecoder('utf-8').decode(u8.subarray(offset + 8, offset + 8 + jsonLength))
    const parsed: unknown = JSON.parse(jsonText)
    if (!isPlainObject(parsed)) {
      throw new Error('Root JSON value must be an object')
    }
    gltf = parsed
  } catch (error) {
    throw new RangeError(`Invalid GLB JSON chunk: ${error instanceof Error ? error.message : String(error)}`)
  }
  offset += 8 + jsonLength

  let binChunk: Uint8Array | null = null
  while (offset < totalLength) {
    if (offset + 8 > totalLength) {
      throw new RangeError('Truncated GLB chunk header')
    }
    const chunkLength = dv.getUint32(offset, true)
    const chunkType = dv.getUint32(offset + 4, true)
    if (offset + 8 + chunkLength > totalLength) {
      throw new RangeError('GLB chunk exceeds container length')
    }
    if (chunkType === CHUNK_BIN && !binChunk) {
      binChunk = u8.subarray(offset + 8, offset + 8 + chunkLength)
    }
    offset += 8 + chunkLength
  }

  if (gltf.asset !== undefined) {
    if (!isPlainObject(gltf.asset)) {
      throw new RangeError('Invalid glTF asset header')
    }
    if (gltf.asset.version !== undefined && (typeof gltf.asset.version !== 'string' || !gltf.asset.version.startsWith('2.'))) {
      throw new RangeError(`Unsupported glTF asset version ${String(gltf.asset.version)}`)
    }
  }

  const parts: ImportedMeshPart[] = []
  const textureCache = new Map<string, Texture>()
  const pendingTextures: { partIndex: number; ref: PendingTextureRef }[] = []

  function emitMesh(meshIndex: unknown, world: Matrix, nodeName?: string, skinIndex?: number) {
    const meshDef = getArrayObject(gltf.meshes, meshIndex, 'mesh')
    const primitives = Array.isArray(meshDef.primitives) ? meshDef.primitives : []
    const baseName = (typeof nodeName === 'string' && nodeName) || (typeof meshDef.name === 'string' && meshDef.name) || `mesh_${String(meshIndex)}`

    for (let p = 0; p < primitives.length; p++) {
      const prim = primitives[p]
      if (!isPlainObject(prim)) {
        throw new RangeError(`Invalid glTF mesh ${String(meshIndex)} primitive ${p}`)
      }
      const mode = prim.mode ?? 4
      if (mode !== 4 && mode !== 5 && mode !== 6) continue
      const attrs = isPlainObject(prim.attributes) ? prim.attributes : undefined
      const posAccessor = attrs?.POSITION
      if (typeof posAccessor !== 'number' || !Number.isInteger(posAccessor)) {
        throw new RangeError(`glTF mesh ${String(meshIndex)} primitive ${p} is missing POSITION attribute`)
      }

      const jointsAccessor = attrs?.JOINTS_0
      const weightsAccessor = attrs?.WEIGHTS_0
      const hasSkinAttrs = typeof jointsAccessor === 'number' && Number.isInteger(jointsAccessor) &&
        typeof weightsAccessor === 'number' && Number.isInteger(weightsAccessor)
      const wantSkinned = skinIndex !== undefined && hasSkinAttrs
      const rawVertexCount = getArrayObject(gltf.accessors, posAccessor, 'position accessor').count
      const expectedVCount = typeof rawVertexCount === 'number' && Number.isInteger(rawVertexCount) ? rawVertexCount : 0
      const vtxJoints = wantSkinned ? readJoints(gltf, binChunk, jointsAccessor, expectedVCount) : null
      const vtxWeights = wantSkinned ? readWeights(gltf, binChunk, weightsAccessor, expectedVCount) : null
      // glTF 2.0 §3.7.3.1: skinned mesh node transform is ignored because inverseBindMatrices operate in mesh space.
      const isSkinned = wantSkinned && vtxJoints !== null && vtxWeights !== null
      const posWorld = isSkinned ? IDENTITY : world
      const flipWinding = matrixDeterminant3(posWorld) < 0

      const positions = readPositions(gltf, binChunk, posAccessor, posWorld)
      const vertexCount = positions.length / 3
      const colAccessor = attrs?.COLOR_0
      const vtxColors = typeof colAccessor === 'number' && Number.isInteger(colAccessor)
        ? readColors(gltf, binChunk, colAccessor, vertexCount)
        : null
      const uvAccessor = isPlainObject(prim.attributes) ? prim.attributes.TEXCOORD_0 : undefined
      const vtxUvs = typeof uvAccessor === 'number' && Number.isInteger(uvAccessor)
        ? readUvs(gltf, binChunk, uvAccessor, vertexCount)
        : null
      let rawIndices: Uint32Array | null = null
      if (prim.indices !== undefined) {
        if (typeof prim.indices !== 'number' || !Number.isInteger(prim.indices)) {
          throw new RangeError(`Missing glTF index accessor ${String(prim.indices)}`)
        }
        rawIndices = readIndices(gltf, binChunk, prim.indices, vertexCount)
      }

      const built = buildTriangleMesh(
        positions, rawIndices, vertexCount, mode, flipWinding, vtxColors,
        vtxUvs, null, isSkinned ? vtxJoints : null, isSkinned ? vtxWeights : null
      )
      if (!built) continue

      const matDef = prim.material !== undefined ? getArrayObject(gltf.materials, prim.material, 'material') : undefined
      const { color, unlit, material } = extractMaterial(matDef)
      const name = primitives.length === 1
        ? baseName
        : (material ? `${baseName}/${material}` : `${baseName}/${p}`)

      let texture: Texture | undefined
      const texRef = resolveBaseColorImage(gltf, binChunk, matDef)
      if (texRef) {
        const cached = textureCache.get(texRef.cacheKey)
        if (cached) {
          texture = cached
        } else if (isPngBytes(texRef.bytes)) {
          try {
            texture = decodePng(texRef.bytes, { filter: texRef.filter, wrap: texRef.wrap })
            textureCache.set(texRef.cacheKey, texture)
          } catch {
            pendingTextures.push({ partIndex: parts.length, ref: texRef })
          }
        } else {
          pendingTextures.push({ partIndex: parts.length, ref: texRef })
        }
      }
      const part: ImportedMeshPart = {
        name,
        mesh: built,
        color,
        unlit,
        ...(material !== undefined ? { material } : {}),
        ...(texture !== undefined ? { texture } : {}),
        ...(isSkinned && built.skin ? { skinIndex } : {})
      }
      parts.push(part)
    }
  }

  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : []
  const visiting = new Set<number>()
  const visited = new Set<number>()

  function walkNode(nodeIndex: unknown, parentWorld: Matrix) {
    if (typeof nodeIndex !== 'number' || !Number.isInteger(nodeIndex)) {
      throw new RangeError(`Missing glTF node ${String(nodeIndex)}`)
    }
    if (visiting.has(nodeIndex)) {
      throw new RangeError(`Cyclic glTF node hierarchy at node ${nodeIndex}`)
    }
    if (visited.has(nodeIndex)) {
      throw new RangeError(`Invalid glTF node hierarchy: node ${nodeIndex} has multiple parents`)
    }
    const node = getArrayObject(nodes, nodeIndex, 'node')
    visiting.add(nodeIndex)
    visited.add(nodeIndex)
    const world = multiply(parentWorld, nodeLocalMatrix(node))
    if (node.mesh !== undefined) {
      const skinIdx = typeof node.skin === 'number' && Number.isInteger(node.skin) && node.skin >= 0
        ? node.skin
        : undefined
      emitMesh(node.mesh, world, typeof node.name === 'string' ? node.name : undefined, skinIdx)
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) {
        throw new RangeError(`Invalid glTF children list at node ${nodeIndex}`)
      }
      for (let i = 0; i < node.children.length; i++) {
        walkNode(node.children[i], world)
      }
    }
    visiting.delete(nodeIndex)
  }

  if (Array.isArray(gltf.scenes) && gltf.scenes.length) {
    const sceneIndex = gltf.scene ?? 0
    const scene = getArrayObject(gltf.scenes, sceneIndex, 'scene')
    const rootNodes = scene.nodes ?? []
    if (!Array.isArray(rootNodes)) {
      throw new RangeError(`Invalid glTF scene ${String(sceneIndex)} nodes list`)
    }
    for (let i = 0; i < rootNodes.length; i++) {
      walkNode(rootNodes[i], IDENTITY)
    }
  } else if (nodes.length) {
    const childSet = new Set<number>()
    for (let i = 0; i < nodes.length; i++) {
      const node = getArrayObject(nodes, i, 'node')
      if (node.children !== undefined) {
        if (!Array.isArray(node.children)) {
          throw new RangeError(`Invalid glTF children list at node ${i}`)
        }
        for (let c = 0; c < node.children.length; c++) {
          const child = node.children[c]
          if (typeof child !== 'number' || !Number.isInteger(child)) {
            throw new RangeError(`Missing glTF node ${String(child)}`)
          }
          if (childSet.has(child)) {
            throw new RangeError(`Invalid glTF node hierarchy: node ${child} has multiple parents`)
          }
          childSet.add(child)
        }
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      if (!childSet.has(i)) walkNode(i, IDENTITY)
    }
    if (visited.size < nodes.length) {
      throw new RangeError('Cyclic glTF node hierarchy')
    }
  } else if (Array.isArray(gltf.meshes) && gltf.meshes.length) {
    for (let i = 0; i < gltf.meshes.length; i++) {
      emitMesh(i, IDENTITY)
    }
  }

  if (!parts.length) {
    throw new RangeError('GLB contains no valid triangle meshes')
  }
  // Parse glTF skins[] into Ridgetop Skeleton instances
  const skeletons: Skeleton[] = []
  const skinNodeMaps: Map<number, number>[] = []
  const rawSkinToParsed = new Map<number, number>()
  const parentOfNode = new Map<number, number>()
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (isPlainObject(node) && Array.isArray(node.children)) {
      for (let c = 0; c < node.children.length; c++) {
        const child = node.children[c]
        if (typeof child === 'number' && Number.isInteger(child)) {
          parentOfNode.set(child, i)
        }
      }
    }
  }

  if (Array.isArray(gltf.skins)) {
    for (let s = 0; s < gltf.skins.length; s++) {
      const skinDef = gltf.skins[s]
      if (!isPlainObject(skinDef) || !Array.isArray(skinDef.joints) || skinDef.joints.length === 0) continue
      const rawJoints = skinDef.joints
      if (rawJoints.length > MAX_SKIN_BONES) {
        throw new RangeError(`glTF skin ${s} has ${rawJoints.length} joints, exceeding MAX_SKIN_BONES (${MAX_SKIN_BONES})`)
      }
      const nodeToJoint = new Map<number, number>()
      const jointNodeIndices: number[] = []
      for (let j = 0; j < rawJoints.length; j++) {
        const nIdx = rawJoints[j]
        if (typeof nIdx !== 'number' || !Number.isInteger(nIdx)) {
          throw new RangeError(`Invalid glTF skin ${s} joint node index ${String(nIdx)}`)
        }
        nodeToJoint.set(nIdx, j)
        jointNodeIndices.push(nIdx)
      }

      // Preserve non-joint ancestor/intermediate node transforms (e.g. Blender/Mixamo "Armature" scale/rotation)
      // as synthetic joints appended after rawJoints so 0..rawJoints.length-1 JOINTS_0 indices stay unchanged.
      const ensureAncestorJoint = (nodeIdx: number): number => {
        const existing = nodeToJoint.get(nodeIdx)
        if (existing !== undefined) return existing
        const node = getArrayObject(nodes, nodeIdx, 'skin ancestor node')
        const trs = decomposeNodeTrs(node)
        const parentNode = parentOfNode.get(nodeIdx)
        const parentJoint = parentNode !== undefined ? ensureAncestorJoint(parentNode) : -1
        if (isIdentityTrs(trs)) return parentJoint
        if (jointNodeIndices.length >= MAX_SKIN_BONES) return parentJoint
        const synthIdx = jointNodeIndices.length
        nodeToJoint.set(nodeIdx, synthIdx)
        jointNodeIndices.push(nodeIdx)
        return synthIdx
      }

      for (let j = 0; j < rawJoints.length; j++) {
        const pNode = parentOfNode.get(jointNodeIndices[j])
        if (pNode !== undefined) ensureAncestorJoint(pNode)
      }

      const totalJoints = jointNodeIndices.length
      const skeletonJoints: SkeletonJoint[] = []
      for (let j = 0; j < totalJoints; j++) {
        const nIdx = jointNodeIndices[j]
        const node = getArrayObject(nodes, nIdx, 'skin joint node')
        let parentJoint = -1
        let cur = parentOfNode.get(nIdx)
        while (cur !== undefined) {
          const found = nodeToJoint.get(cur)
          if (found !== undefined) {
            parentJoint = found
            break
          }
          cur = parentOfNode.get(cur)
        }
        const trs = decomposeNodeTrs(node)
        const jName = typeof node.name === 'string' && node.name ? node.name : `joint_${j}`
        skeletonJoints.push({
          name: jName,
          parent: parentJoint,
          translation: trs.translation,
          rotation: trs.rotation,
          scale: trs.scale
        })
      }

      const ibm = new Float32Array(totalJoints * 16)
      for (let j = 0; j < totalJoints; j++) {
        ibm[j * 16] = 1
        ibm[j * 16 + 5] = 1
        ibm[j * 16 + 10] = 1
        ibm[j * 16 + 15] = 1
      }
      if (typeof skinDef.inverseBindMatrices === 'number' && Number.isInteger(skinDef.inverseBindMatrices)) {
        const rawIbm = readFloatAccessor(gltf, binChunk, skinDef.inverseBindMatrices, 'MAT4')
        if (rawIbm.length < rawJoints.length * 16) {
          throw new RangeError(`glTF skin ${s} inverseBindMatrices count is smaller than joint count`)
        }
        ibm.set(rawIbm.subarray(0, rawJoints.length * 16), 0)
      }

      const skinName = typeof skinDef.name === 'string' && skinDef.name ? skinDef.name : `skin_${s}`
      rawSkinToParsed.set(s, skeletons.length)
      skeletons.push(createSkeleton({ name: skinName, joints: skeletonJoints, inverseBindMatrices: ibm }))
      skinNodeMaps.push(nodeToJoint)
    }
  }

  // Remap part.skinIndex from raw glTF skin indices to parsed skeletons[] indices
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (part.skinIndex !== undefined) {
      const mapped = rawSkinToParsed.get(part.skinIndex)
      if (mapped !== part.skinIndex) {
        const { skinIndex: _drop, ...rest } = part
        parts[i] = mapped !== undefined ? { ...rest, skinIndex: mapped } : rest
      }
    }
  }

  // Parse glTF animations[] into Ridgetop SkeletalClip instances (partitioned per skin when multiple skins exist)
  const clips: SkeletalClip[] = []
  if (Array.isArray(gltf.animations) && skinNodeMaps.length > 0) {
    for (let a = 0; a < gltf.animations.length; a++) {
      const animDef = gltf.animations[a]
      if (!isPlainObject(animDef) || !Array.isArray(animDef.channels) || !Array.isArray(animDef.samplers)) continue
      const tracksBySkin = new Map<number, { tracks: SkeletalTrack[]; duration: number }>()
      for (let c = 0; c < animDef.channels.length; c++) {
        const ch = animDef.channels[c]
        if (!isPlainObject(ch) || !isPlainObject(ch.target)) continue
        const targetNode = ch.target.node
        const path = ch.target.path
        if (typeof targetNode !== 'number' || !Number.isInteger(targetNode)) continue
        if (path !== 'translation' && path !== 'rotation' && path !== 'scale') continue
        const samplerIdx = ch.sampler
        if (typeof samplerIdx !== 'number' || !Number.isInteger(samplerIdx)) continue
        const sampler = getArrayObject(animDef.samplers, samplerIdx, 'animation sampler')
        if (typeof sampler.input !== 'number' || typeof sampler.output !== 'number') continue

        const times = readFloatAccessor(gltf, binChunk, sampler.input, 'SCALAR')
        if (times.length === 0) continue
        const comps = path === 'rotation' ? 4 : 3
        const rawValues = readFloatAccessor(gltf, binChunk, sampler.output, comps === 4 ? 'VEC4' : 'VEC3')
        const rawInterp = sampler.interpolation
        let interpolation: SkeletalInterpolation = rawInterp === 'STEP' ? 'STEP' : 'LINEAR'
        let values: Float32Array<ArrayBuffer>
        if (rawInterp === 'CUBICSPLINE') {
          if (rawValues.length < times.length * comps * 3) continue
          // Extract keyframe value v_k (middle of [inTangent, value, outTangent] triplet) and interpolate linearly.
          interpolation = 'LINEAR'
          values = new Float32Array(times.length * comps)
          for (let k = 0; k < times.length; k++) {
            const src = (k * 3 + 1) * comps
            const dst = k * comps
            for (let comp = 0; comp < comps; comp++) values[dst + comp] = rawValues[src + comp]
          }
        } else {
          if (rawValues.length < times.length * comps) continue
          values = rawValues.length === times.length * comps ? rawValues : rawValues.slice(0, times.length * comps)
        }
        const lastTime = times[times.length - 1]
        const trackPath: SkeletalTrackPath = path

        for (let sm = 0; sm < skinNodeMaps.length; sm++) {
          const jointIndex = skinNodeMaps[sm].get(targetNode)
          if (jointIndex === undefined) continue
          let bucket = tracksBySkin.get(sm)
          if (!bucket) {
            bucket = { tracks: [], duration: 0 }
            tracksBySkin.set(sm, bucket)
          }
          if (lastTime > bucket.duration) bucket.duration = lastTime
          bucket.tracks.push({
            jointIndex,
            path: trackPath,
            interpolation,
            times,
            values
          })
        }
      }
      const clipName = typeof animDef.name === 'string' && animDef.name ? animDef.name : `clip_${a}`
      for (const [skinIndex, bucket] of tracksBySkin) {
        if (bucket.tracks.length > 0) {
          clips.push({ name: clipName, duration: bucket.duration, tracks: bucket.tracks, skinIndex })
        }
      }
    }
  }

  return { parts, skeletons, clips, pendingTextures }
}

/**
 * Parse a binary glTF 2.0 (`.glb`) buffer into Ridgetop meshes, skeletons (`skins[]`),
 * and skeletal animation clips (`animations[]`), with UVs and embedded PNG textures.
 * Skinned primitives keep mesh-local bind positions and populate `mesh.skin` (`JOINTS_0` + `WEIGHTS_0`).
 */
export function parseGlbScene(bytes: Uint8Array | ArrayBuffer): ParsedGlbScene {
  const { parts, skeletons, clips } = parseGlbInternal(bytes)
  return { parts, skeletons, clips }
}

/**
 * Parse a binary glTF 2.0 (`.glb`) buffer into Ridgetop meshes with flat normals,
 * baked node hierarchy transforms, sRGB colors, UVs, embedded PNG textures, and unlit factors.
 * Round-trips cleanly with Ridgetop's `encodeGlb`.
 */
export function parseGlb(bytes: Uint8Array | ArrayBuffer): ImportedMeshPart[] {
  return parseGlbInternal(bytes).parts
}

async function resolveGlbAsync(bytes: Uint8Array): Promise<ImportedMeshPart[]> {
  const { parts, pendingTextures } = parseGlbInternal(bytes)
  if (!pendingTextures.length) return parts
  const decodedCache = new Map<string, Texture>()
  for (const { partIndex, ref } of pendingTextures) {
    let tex = decodedCache.get(ref.cacheKey)
    if (!tex) {
      try {
        tex = await decodeImage(ref.bytes, ref.mimeType, { filter: ref.filter, wrap: ref.wrap })
        decodedCache.set(ref.cacheKey, tex)
      } catch {
        continue
      }
    }
    parts[partIndex] = { ...parts[partIndex], texture: tex }
  }
  return parts
}

/**
 * Fetch and parse a `.glb` or `.obj` asset in browser or runtime environments with `fetch`.
 * Format is detected by GLB magic bytes (`glTF`) first, then URL extension or content type.
 * Embedded PNG textures are decoded synchronously; JPEG/WebP textures are decoded via `createImageBitmap` in browsers.
 */
export async function loadMesh(url: string | URL, init?: RequestInit): Promise<ImportedMeshPart[]> {
  const response = await fetch(url, init)
  if (!response.ok) {
    throw new Error(`Failed to load mesh "${String(url)}": HTTP ${response.status}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const hasGlbMagic = bytes.byteLength >= 4 &&
    bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46

  if (hasGlbMagic) return resolveGlbAsync(bytes)

  const href = typeof url === 'string' ? url : url.href
  const cleanPath = href.split(/[?#]/, 1)[0].toLowerCase()
  const contentType = response.headers?.get?.('content-type')?.toLowerCase() ?? ''

  if (cleanPath.endsWith('.glb') || contentType.includes('model/gltf-binary')) {
    return resolveGlbAsync(bytes)
  }
  return parseObj(new TextDecoder('utf-8').decode(bytes))
}
