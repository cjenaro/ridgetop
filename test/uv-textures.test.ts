import assert from 'node:assert/strict'
import test from 'node:test'
import * as zlib from 'node:zlib'
import {
  bakeVertexAO,
  createTexture,
  decodePng,
  instances,
  mesh,
  mergeMeshes,
  parseGlb,
  parseObj,
  sampleTexture,
  smoothMesh
} from '../packages/ridgetop/framework/index.ts'
import { encodeGlb, encodePng } from '../packages/ridgetop/framework/server.ts'
import { canvasMeshes } from '../packages/ridgetop/framework/mesh-canvas.ts'
import { glMeshes } from '../packages/ridgetop/framework/mesh-gl.ts'
import { gpuMeshes } from '../packages/ridgetop/framework/mesh-gpu.ts'

function approx(actual: number, expected: number, eps = 1e-4, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label ? label + ': ' : ''}expected ${actual} to be within ${eps} of ${expected}`
  )
}

function buildCustomGlb(gltf: Record<string, unknown>, binData?: Uint8Array): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf))
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4
  const jsonChunkLen = jsonBytes.byteLength + jsonPad

  const binLen = binData?.byteLength ?? 0
  const binPad = binData ? (4 - (binLen % 4)) % 4 : 0
  const binChunkLen = binData ? binLen + binPad : 0

  const totalLength = 12 + 8 + jsonChunkLen + (binData ? 8 + binChunkLen : 0)
  const out = new Uint8Array(totalLength)
  const dv = new DataView(out.buffer)

  out.set([0x67, 0x6c, 0x54, 0x46], 0)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, totalLength, true)

  dv.setUint32(12, jsonChunkLen, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(jsonBytes, 20)
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonChunkLen)

  if (binData) {
    const binHeaderAt = 20 + jsonChunkLen
    dv.setUint32(binHeaderAt, binChunkLen, true)
    dv.setUint32(binHeaderAt + 4, 0x004e4942, true)
    out.set(binData, binHeaderAt + 8)
  }
  return out
}

function make2x2QuadrantTexture(filter: 'linear' | 'nearest' = 'nearest', wrap: 'repeat' | 'clamp' = 'clamp') {
  // Top-left (0,0): Red, Top-right (1,0): Green, Bottom-left (0,1): Blue, Bottom-right (1,1): Yellow
  const pixels = new Uint8Array([
    255, 0, 0, 255,     0, 255, 0, 255,
    0, 0, 255, 255,     255, 255, 0, 255
  ])
  return createTexture(2, 2, pixels, { filter, wrap })
}

test('createTexture and sampleTexture handle nearest, linear, repeat, and clamp with zero-alloc out tuple', () => {
  const nearest = make2x2QuadrantTexture('nearest', 'clamp')
  assert.equal(nearest.width, 2)
  assert.equal(nearest.height, 2)
  assert.equal(nearest.filter, 'nearest')
  assert.equal(nearest.wrap, 'clamp')
  assert.ok(typeof nearest.id === 'number' && nearest.id > 0)

  const out: [number, number, number, number] = [0, 0, 0, 0]
  assert.equal(sampleTexture(nearest, 0.25, 0.25, out), out)
  assert.deepEqual(out, [1, 0, 0, 1]) // top-left red
  sampleTexture(nearest, 0.75, 0.25, out)
  assert.deepEqual(out, [0, 1, 0, 1]) // top-right green
  sampleTexture(nearest, 0.25, 0.75, out)
  assert.deepEqual(out, [0, 0, 1, 1]) // bottom-left blue
  sampleTexture(nearest, 0.75, 0.75, out)
  assert.deepEqual(out, [1, 1, 0, 1]) // bottom-right yellow

  // Clamped out-of-range
  sampleTexture(nearest, -0.5, -0.5, out)
  assert.deepEqual(out, [1, 0, 0, 1])
  sampleTexture(nearest, 1.5, 1.5, out)
  assert.deepEqual(out, [1, 1, 0, 1])

  // Repeat wrapping
  const repeating = make2x2QuadrantTexture('nearest', 'repeat')
  sampleTexture(repeating, 1.25, 1.25, out)
  assert.deepEqual(out, [1, 0, 0, 1])
  sampleTexture(repeating, -0.25, -0.25, out)
  assert.deepEqual(out, [1, 1, 0, 1])

  // Bilinear center of 2x2 averages all 4 corners: R=(1+0+0+1)/4=0.5, G=(0+1+0+1)/4=0.5, B=(0+0+1+0)/4=0.25
  const linear = make2x2QuadrantTexture('linear', 'clamp')
  sampleTexture(linear, 0.5, 0.5, out)
  approx(out[0], 0.5, 1e-3)
  approx(out[1], 0.5, 1e-3)
  approx(out[2], 0.25, 1e-3)
  approx(out[3], 1.0, 1e-3)

  // Validation
  assert.throws(() => createTexture(0, 2, new Uint8Array(0)), RangeError)
  assert.throws(() => createTexture(2, 2, new Uint8Array(4)), RangeError)
})

test('decodePng round-trips RGBA encodePng and decodes filtered/indexed PNGs in pure JS', () => {
  // 1. Round-trip with encodePng on a larger gradient (triggers dynamic Huffman deflate)
  const w = 16, h = 12
  const src = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      src[i] = (x * 17) & 255
      src[i + 1] = (y * 21) & 255
      src[i + 2] = ((x + y) * 9) & 255
      src[i + 3] = x === 0 ? 128 : 255
    }
  }
  const png = encodePng(w, h, src)
  const decoded = decodePng(png, { filter: 'nearest', wrap: 'clamp' })
  assert.equal(decoded.width, w)
  assert.equal(decoded.height, h)
  assert.equal(decoded.filter, 'nearest')
  assert.equal(decoded.wrap, 'clamp')
  assert.deepEqual(Array.from(decoded.data), Array.from(src))

  // 2. Indexed PLTE + tRNS PNG with Paeth filter (type 4)
  const makeChunk = (type: string, data: Uint8Array) => {
    const buf = new Uint8Array(12 + data.length)
    const dv = new DataView(buf.buffer)
    dv.setUint32(0, data.length, false)
    for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i)
    buf.set(data, 8)
    dv.setUint32(8 + data.length, 0, false) // decoder ignores CRC
    return buf
  }
  const ihdr = new Uint8Array(13)
  const ihdrDv = new DataView(ihdr.buffer)
  ihdrDv.setUint32(0, 2, false)
  ihdrDv.setUint32(4, 2, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 3 // indexed
  const plte = new Uint8Array([255, 10, 20, 30, 200, 40])
  const trns = new Uint8Array([100, 255])
  // Row 0: filter 0, indices [0, 1]; Row 1: filter 2 (Up), delta [1, 0] -> indices [1, 1]
  const rawScan = new Uint8Array([0, 0, 1, 2, 1, 0])
  const idat = zlib.deflateSync(rawScan)
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const parts = [sig, makeChunk('IHDR', ihdr), makeChunk('PLTE', plte), makeChunk('tRNS', trns), makeChunk('IDAT', idat), makeChunk('IEND', new Uint8Array(0))]
  const indexedPng = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let off = 0
  for (const p of parts) { indexedPng.set(p, off); off += p.length }

  const decIdx = decodePng(indexedPng)
  assert.deepEqual(Array.from(decIdx.data), [
    255, 10, 20, 100,  30, 200, 40, 255,
    30, 200, 40, 255,  30, 200, 40, 255
  ])
})

test('mesh() expands per-position and per-vertex UVs and geometry helpers preserve UVs', () => {
  const pos = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]
  const idx = [0, 1, 2, 0, 2, 3]
  const uvsPerPos = [0, 1, 1, 1, 1, 0, 0, 0]

  const m = mesh(pos, idx, undefined, uvsPerPos)
  assert.equal(m.vertexCount, 6)
  assert.ok(m.uvs)
  assert.deepEqual(Array.from(m.uvs), [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0])

  // Untextured mesh leaves uvs undefined
  const plain = mesh(pos, idx)
  assert.equal(plain.uvs, undefined)

  // Helpers preserve UVs
  assert.ok(bakeVertexAO(m).uvs)
  assert.ok(smoothMesh(m).uvs)
  const merged = mergeMeshes([{ mesh: m }, { mesh: plain }])
  assert.ok(merged.uvs)
  assert.equal(merged.uvs.length, merged.vertexCount * 2)
  assert.deepEqual(Array.from(merged.uvs.subarray(0, 12)), Array.from(m.uvs))
  assert.deepEqual(Array.from(merged.uvs.subarray(12)), new Array(12).fill(0))

  // Validation
  assert.throws(() => mesh(pos, idx, undefined, [0, 0]), RangeError)
  assert.throws(() => mesh(pos, idx, undefined, [0, NaN, 1, 1, 1, 0, 0, 0]), RangeError)
})

test('instances() supports optional Texture across all backward-compatible call forms', () => {
  const tex = make2x2QuadrantTexture()
  const tri = mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], undefined, undefined, [0, 0, 1, 0, 0, 1])

  const b1 = instances(tri)
  assert.equal(b1.blend, 'opaque')
  assert.equal(b1.texture, undefined)

  const b2 = instances(tri, 32, tex)
  assert.equal(b2.blend, 'opaque')
  assert.equal(b2.texture, tex)

  const b3 = instances(tri, 'alpha', tex)
  assert.equal(b3.blend, 'alpha')
  assert.equal(b3.texture, tex)

  const b4 = instances(tri, { capacity: 8, blend: 'additive', texture: tex })
  assert.equal(b4.blend, 'additive')
  assert.equal(b4.texture, tex)
})

test('parseObj parses vt texture coordinates with V-flip and negative indices', () => {
  const obj = [
    'v 0 0 0',
    'v 1 0 0',
    'v 1 1 0',
    'v 0 1 0',
    'vt 0.1 0.2',
    'vt 0.9 0.2',
    'vt 0.9 0.8',
    'vt 0.1 0.8',
    'f 1/1 2/2 3/-2 4/-1'
  ].join('\n')
  const parts = parseObj(obj)
  assert.equal(parts.length, 1)
  const uvs = parts[0].mesh.uvs
  assert.ok(uvs)
  assert.equal(uvs.length, 12) // 2 triangles * 3 verts * 2 floats
  // Triangle 1: verts 0, 1, 2 -> OBJ vt (0.1, 0.2), (0.9, 0.2), (0.9, 0.8) -> flipped V = 1 - v
  approx(uvs[0], 0.1); approx(uvs[1], 0.8)
  approx(uvs[2], 0.9); approx(uvs[3], 0.8)
  approx(uvs[4], 0.9); approx(uvs[5], 0.2)
  // Triangle 2: verts 0, 2, 3
  approx(uvs[6], 0.1); approx(uvs[7], 0.8)
  approx(uvs[8], 0.9); approx(uvs[9], 0.2)
  approx(uvs[10], 0.1); approx(uvs[11], 0.2)
})

test('encodeGlb and parseGlb round-trip TEXCOORD_0 and embedded PNG baseColorTexture', () => {
  const tex = make2x2QuadrantTexture('nearest', 'clamp')
  const tri = mesh(
    [0, 0, 0, 1, 0, 0, 0, 1, 0],
    undefined,
    undefined,
    [0.1, 0.2, 0.8, 0.2, 0.1, 0.9]
  )
  const batch = instances(tri, { texture: tex })
  batch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1])

  const glb = encodeGlb([batch], 'TexturedTri')
  const parts = parseGlb(glb)
  assert.equal(parts.length, 1)
  const part = parts[0]
  assert.ok(part.mesh.uvs, 'round-tripped mesh should have UVs')
  assert.equal(part.mesh.uvs.length, 6)
  approx(part.mesh.uvs[0], 0.1); approx(part.mesh.uvs[1], 0.2)
  approx(part.mesh.uvs[2], 0.8); approx(part.mesh.uvs[3], 0.2)
  approx(part.mesh.uvs[4], 0.1); approx(part.mesh.uvs[5], 0.9)

  assert.ok(part.texture, 'round-tripped part should have decoded Texture')
  assert.equal(part.texture.width, 2)
  assert.equal(part.texture.height, 2)
  assert.equal(part.texture.filter, 'nearest')
  assert.equal(part.texture.wrap, 'clamp')
  assert.deepEqual(Array.from(part.texture.data), Array.from(tex.data))

  // Untextured batch GLB should omit images/textures/samplers
  const plainBatch = instances(mesh([0, 0, 0, 1, 0, 0, 0, 1, 0]))
  plainBatch.add([0, 0, 0])
  const plainGlb = encodeGlb([plainBatch], 'PlainTri')
  const plainParts = parseGlb(plainGlb)
  assert.equal(plainParts[0].mesh.uvs, undefined)
  assert.equal(plainParts[0].texture, undefined)
})

test('parseGlb decodes data-URI PNG textures, U16 TEXCOORD_0, and shares Texture across primitives', () => {
  const tex = make2x2QuadrantTexture('linear', 'repeat')
  const pngBytes = encodePng(tex.width, tex.height, tex.data)
  const dataUri = `data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`

  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const uvsU16 = new Uint16Array([0, 0, 65535, 0, 0, 65535])
  const bin = new Uint8Array(pos.byteLength + uvsU16.byteLength)
  bin.set(new Uint8Array(pos.buffer), 0)
  bin.set(new Uint8Array(uvsU16.buffer), pos.byteLength)

  const glb = buildCustomGlb({
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: uvsU16.byteLength }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'VEC2' }
    ],
    images: [{ uri: dataUri }],
    textures: [{ source: 0 }],
    materials: [{ name: 'Atlas', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{
      name: 'SharedAtlas',
      primitives: [
        { attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 },
        { attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }
      ]
    }]
  }, bin)

  const parts = parseGlb(glb)
  assert.equal(parts.length, 2)
  assert.ok(parts[0].texture)
  assert.equal(parts[0].texture, parts[1].texture, 'primitives using same atlas should share one Texture instance')
  assert.deepEqual(Array.from(parts[0].texture.data), Array.from(tex.data))
  assert.ok(parts[0].mesh.uvs)
  approx(parts[0].mesh.uvs[2], 1, 1e-4)
  approx(parts[0].mesh.uvs[5], 1, 1e-4)
})

test('Canvas 2D software renderer renders textured triangles with sampled centroid UV colors and leaves untextured unchanged', () => {
  const width = 16, height = 16
  let frame: Uint8ClampedArray = new Uint8ClampedArray(width * height * 4)
  const canvas = {
    width,
    height,
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image: { data: Uint8ClampedArray }) => { frame = image.data }
    })
  } as unknown as HTMLCanvasElement

  // Ambient = 1, unlit = 1 so pixel RGB matches sampled albedo exactly
  const renderer = canvasMeshes(canvas, new Float32Array([0, 0, 1, 1]), { transparent: true, depthTest: true })
  const camera = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  const rgba = (x: number, y: number) => Array.from(frame.slice((y * width + x) * 4, (y * width + x + 1) * 4))

  const tex = make2x2QuadrantTexture('nearest', 'clamp')
  // Left triangle covers x in [-1, 0], UVs clustered in top-left quadrant (0.25, 0.25) -> Red (255, 0, 0)
  // Right triangle covers x in [0, 1], UVs clustered in bottom-right quadrant (0.75, 0.75) -> Yellow (255, 255, 0)
  const texturedMesh = mesh(
    [
      -1, -1, 0.5,  0, -1, 0.5,  -0.5, 1, 0.5,
      0, -1, 0.5,   1, -1, 0.5,   0.5, 1, 0.5
    ],
    undefined,
    undefined,
    [
      0.1, 0.1,  0.3, 0.2,  0.2, 0.3,
      0.7, 0.7,  0.9, 0.8,  0.8, 0.9
    ]
  )
  const texBatch = instances(texturedMesh, { texture: tex })
  texBatch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1], 1)

  renderer.draw(camera, [0, 0, 0, 1], [texBatch], stats)
  assert.deepEqual(rgba(4, 10), [255, 0, 0, 255], 'top-left UV quadrant should render pure red')
  assert.deepEqual(rgba(12, 10), [255, 255, 0, 255], 'bottom-right UV quadrant should render yellow')

  // Instance tint multiplies with texture color: tint [0.5, 1, 1] on yellow -> [128, 255, 0]
  texBatch.clear()
  texBatch.add([0, 0, 0], [1, 1, 1], 0, [0.5, 1, 1], 1)
  renderer.draw(camera, [0, 0, 0, 1], [texBatch], stats)
  assert.deepEqual(rgba(12, 10), [128, 255, 0, 255], 'instance tint should multiply with sampled texture color')

  // Untextured mesh remains unchanged
  const plainMesh = mesh([-1, -1, 0.5, 1, -1, 0.5, 0, 1, 0.5])
  const plainBatch = instances(plainMesh)
  plainBatch.add([0, 0, 0], [1, 1, 1], 0, [0, 0, 1], 1)
  renderer.draw(camera, [0, 0, 0, 1], [plainBatch], stats)
  assert.deepEqual(rgba(8, 10), [0, 0, 255, 255], 'untextured mesh should render pure instance color')

  renderer.dispose()
})

test('WebGPU backend uploads, caches, binds, and disposes Textures with 44-byte UV vertex stride', async t => {
  const prevGpu = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const prevUsage = globalThis.GPUBufferUsage
  const prevTexUsage = globalThis.GPUTextureUsage
  const prevStage = globalThis.GPUShaderStage

  const createdTextures: { w: number; h: number; destroyed: boolean }[] = []
  const writtenTextures: { w: number; h: number; bytes: number }[] = []
  const bindGroupCalls: { group: number; bg: unknown }[] = []
  let capturedStride = 0

  const fakeDevice = {
    lost: new Promise(() => {}),
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 1024 * 1024 },
    createShaderModule: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createSampler: () => ({}),
    createRenderPipelineAsync: async (desc: { vertex?: { buffers?: { arrayStride: number }[] } }) => {
      if (desc.vertex?.buffers?.[0]) capturedStride = desc.vertex.buffers[0].arrayStride
      return { getBindGroupLayout: () => ({}) }
    },
    createBuffer: ({ size }: { size: number }) => ({
      size,
      getMappedRange: () => new ArrayBuffer(size),
      unmap() {},
      destroy() {}
    }),
    createBindGroup: (desc: unknown) => ({ desc }),
    createTexture: ({ size: [w, h] }: { size: [number, number] }) => {
      const rec = { w, h, destroyed: false }
      createdTextures.push(rec)
      return { width: w, height: h, createView: () => ({}), destroy() { rec.destroyed = true } }
    },
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup(group: number, bg: unknown) { bindGroupCalls.push({ group, bg }) },
        setVertexBuffer() {},
        draw() {},
        end() {}
      }),
      finish: () => ({})
    }),
    queue: {
      writeBuffer() {},
      writeTexture(_dst: unknown, data: Uint8Array, _layout: unknown, size: [number, number]) {
        writtenTextures.push({ w: size[0], h: size[1], bytes: data.byteLength })
      },
      submit() {}
    },
    destroy() {}
  }

  Object.defineProperty(globalThis, 'GPUBufferUsage', { value: { UNIFORM: 1, COPY_DST: 2, VERTEX: 4 }, configurable: true })
  Object.defineProperty(globalThis, 'GPUTextureUsage', { value: { RENDER_ATTACHMENT: 1, COPY_DST: 2, TEXTURE_BINDING: 4 }, configurable: true })
  Object.defineProperty(globalThis, 'GPUShaderStage', { value: { VERTEX: 1, FRAGMENT: 2 }, configurable: true })
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      gpu: {
        requestAdapter: async () => ({ requestDevice: async () => fakeDevice }),
        getPreferredCanvasFormat: () => 'bgra8unorm'
      }
    },
    configurable: true
  })
  t.after(() => {
    if (prevGpu) Object.defineProperty(globalThis, 'navigator', prevGpu)
    Object.defineProperty(globalThis, 'GPUBufferUsage', { value: prevUsage, configurable: true })
    Object.defineProperty(globalThis, 'GPUTextureUsage', { value: prevTexUsage, configurable: true })
    Object.defineProperty(globalThis, 'GPUShaderStage', { value: prevStage, configurable: true })
  })

  const canvas = {
    width: 64, height: 64,
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) })
  } as unknown as HTMLCanvasElement

  const backend = await gpuMeshes(canvas, new Float32Array([0, 0, 1, 0.5]))
  assert.ok(backend)
  assert.equal(capturedStride, 44, 'WebGPU vertex stride should be 44 bytes (pos+norm+col+uv)')

  const tex = make2x2QuadrantTexture()
  const tri = mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], undefined, undefined, [0, 0, 1, 0, 0, 1])
  const texturedBatch = instances(tri, { texture: tex })
  texturedBatch.add([0, 0, 0])
  const plainBatch = instances(tri)
  plainBatch.add([2, 0, 0])

  const cam = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  backend.draw(cam, [0, 0, 0, 1], [texturedBatch, plainBatch], stats)
  backend.draw(cam, [0, 0, 0, 1], [texturedBatch, plainBatch], stats)

  // Should have uploaded 1x1 white default + 2x2 custom texture ONCE (cached across frames)
  assert.equal(writtenTextures.length, 2)
  assert.deepEqual(writtenTextures[0], { w: 1, h: 1, bytes: 4 })
  assert.deepEqual(writtenTextures[1], { w: 2, h: 2, bytes: 16 })
  assert.ok(bindGroupCalls.some(c => c.group === 1), 'should bind group 1 for albedo texture')

  backend.dispose()
  const whiteAndCustom = createdTextures.filter(t => (t.w === 1 && t.h === 1) || (t.w === 2 && t.h === 2))
  assert.ok(whiteAndCustom.every(t => t.destroyed), 'dispose should destroy default white and cached custom textures')
})

test('WebGL 2 backend uploads, caches, binds on TEXTURE1, and disposes Textures with 44-byte UV vertex stride', () => {
  const uploaded: { w: number; h: number; bytes: number }[] = []
  const deletedTextures: unknown[] = []
  const attribStrides = new Map<number, number>()
  let nextTexId = 1

  const fakeGl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    DEPTH_TEST: 5, CULL_FACE: 6, BLEND: 7, POLYGON_OFFSET_FILL: 8,
    ARRAY_BUFFER: 9, STATIC_DRAW: 10, STREAM_DRAW: 11, FLOAT: 12, TRIANGLES: 13,
    COLOR_BUFFER_BIT: 14, DEPTH_BUFFER_BIT: 15, LESS: 16, LEQUAL: 17,
    SRC_ALPHA: 18, ONE_MINUS_SRC_ALPHA: 19, ONE: 20,
    TEXTURE0: 33984, TEXTURE1: 33985, TEXTURE_2D: 3553,
    RGBA: 6408, UNSIGNED_BYTE: 5121, UNPACK_ALIGNMENT: 3317,
    TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
    LINEAR: 9729, NEAREST: 9728, REPEAT: 10497, CLAMP_TO_EDGE: 33071,
    MAX_TEXTURE_SIZE: 3379,
    getParameter: () => 4096,
    getExtension: () => null,
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    deleteShader() {},
    deleteProgram() {},
    useProgram() {},
    enable() {},
    disable() {},
    depthMask() {},
    depthFunc() {},
    clearDepth() {},
    clearColor() {},
    clear() {},
    viewport() {},
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    uniform1i() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    deleteBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer(loc: number, _size: number, _type: number, _norm: boolean, stride: number) {
      attribStrides.set(loc, stride)
    },
    vertexAttribDivisor() {},
    createTexture: () => ({ id: nextTexId++ }),
    activeTexture() {},
    bindTexture() {},
    pixelStorei() {},
    texParameteri() {},
    texImage2D(_t: number, _l: number, _if: number, w: number, h: number, _b: number, _f: number, _ty: number, data: Uint8Array) {
      uploaded.push({ w, h, bytes: data.byteLength })
    },
    deleteTexture(tex: unknown) { deletedTextures.push(tex) },
    drawArraysInstanced() {},
    isContextLost: () => false
  }

  const canvas = {
    width: 64,
    height: 64,
    addEventListener() {},
    removeEventListener() {},
    getContext: () => fakeGl
  } as unknown as HTMLCanvasElement

  const backend = glMeshes(canvas, new Float32Array([0, 0, 1, 0.5]))
  assert.ok(backend)

  const tex = make2x2QuadrantTexture('nearest', 'clamp')
  const tri = mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], undefined, undefined, [0, 0, 1, 0, 0, 1])
  const batch = instances(tri, { texture: tex })
  batch.add([0, 0, 0])

  const cam = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  backend.draw(cam, [0, 0, 0, 1], [batch], stats)
  backend.draw(cam, [0, 0, 0, 1], [batch], stats)

  assert.equal(attribStrides.get(7), 44, 'WebGL 2 UV attribute (location 7) should use 44-byte stride')
  assert.equal(uploaded.length, 2, 'should upload 1x1 white default + 2x2 custom texture once')
  assert.deepEqual(uploaded[0], { w: 1, h: 1, bytes: 4 })
  assert.deepEqual(uploaded[1], { w: 2, h: 2, bytes: 16 })

  backend.dispose()
  assert.equal(deletedTextures.length, 2, 'dispose should delete default white and cached custom WebGL textures')
})
