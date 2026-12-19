import assert from 'node:assert/strict'
import test from 'node:test'
import {
  attachSkin,
  createSkeletalAnimator,
  createSkeleton,
  createTexture,
  getBoneWorldMatrix,
  instances,
  mat4FromTrsInto,
  mesh,
  packSkinVertices,
  parseGlb,
  parseGlbScene,
  quaternionFromEuler,
  skinMeshCpu,
  slerpQuatInto,
  type SkeletalClip
} from '../packages/ridgetop/framework/index.ts'
import { encodeGlb } from '../packages/ridgetop/framework/server.ts'
import { canvasMeshes } from '../packages/ridgetop/framework/mesh-canvas.ts'
import { glMeshes } from '../packages/ridgetop/framework/mesh-gl.ts'
import { gpuMeshes } from '../packages/ridgetop/framework/mesh-gpu.ts'
import { packLighting } from '../packages/ridgetop/framework/renderer.ts'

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

test('createSkeleton computes topological evalOrder, auto inverseBindMatrices, and rejects cycles', () => {
  // Intentionally place child (index 0) before parent (index 1) to verify non-topological glTF joint ordering
  const skeleton = createSkeleton({
    name: 'Arm',
    joints: [
      { name: 'Hand_R', parent: 1, translation: [0, 2, 0] },
      { name: 'Root', parent: -1, translation: [1, 0, 0] }
    ]
  })
  assert.equal(skeleton.jointCount, 2)
  assert.deepEqual(Array.from(skeleton.evalOrder), [1, 0])
  assert.equal(skeleton.jointIndexByName.get('Root'), 1)
  assert.equal(skeleton.jointIndexByName.get('Hand_R'), 0)

  const animator = createSkeletalAnimator(skeleton)
  // At rest pose, worldMatrix * inverseBindMatrix must be exact identity for every joint
  for (let j = 0; j < 2; j++) {
    const off = j * 16
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        approx(animator.jointMatrices[off + c * 4 + r], r === c ? 1 : 0, 1e-5, `joint ${j} [${r},${c}]`)
      }
    }
  }
  // Hand_R world position at rest should be Root(1,0,0) + Hand_R(0,2,0) = (1,2,0)
  const handMat = getBoneWorldMatrix(animator, 'Hand_R')
  approx(handMat[12], 1, 1e-5, 'Hand_R rest x')
  approx(handMat[13], 2, 1e-5, 'Hand_R rest y')
  approx(handMat[14], 0, 1e-5, 'Hand_R rest z')

  assert.throws(() => createSkeleton({
    joints: [
      { name: 'A', parent: 1 },
      { name: 'B', parent: 0 }
    ]
  }), /Cyclic/)
})

test('SkeletalAnimator evaluates LINEAR/STEP clips, shortest-path quaternion slerp, and crossfade with zero allocations', () => {
  const skeleton = createSkeleton({
    name: 'TwoBone',
    joints: [
      { name: 'Root', parent: -1, translation: [0, 0, 0] },
      { name: 'Arm', parent: 0, translation: [0, 1, 0] }
    ]
  })
  const animator = createSkeletalAnimator(skeleton)
  const q90 = quaternionFromEuler(0, 0, Math.PI / 2) // 90 deg around Z

  const clipA: SkeletalClip = {
    name: 'Swing',
    duration: 1,
    tracks: [
      {
        jointIndex: 1,
        path: 'rotation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0, 0, 0, 1, q90[0], q90[1], q90[2], q90[3]])
      },
      {
        jointIndex: 0,
        path: 'translation',
        interpolation: 'STEP',
        times: new Float32Array([0, 0.5, 1]),
        values: new Float32Array([0, 0, 0, 2, 0, 0, 4, 0, 0])
      }
    ]
  }

  const clipB: SkeletalClip = {
    name: 'Shift',
    duration: 1,
    tracks: [
      {
        jointIndex: 0,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0, 0, 0, 0, 4, 0])
      }
    ]
  }

  // Shortest-path slerp: q and -q represent the same orientation, so slerp at t=0.5 must stay identical
  const qScratch = new Float32Array(4)
  slerpQuatInto(qScratch, 0, q90[0], q90[1], q90[2], q90[3], -q90[0], -q90[1], -q90[2], -q90[3], 0.5)
  approx(Math.abs(qScratch[0] * q90[0] + qScratch[1] * q90[1] + qScratch[2] * q90[2] + qScratch[3] * q90[3]), 1, 1e-5, 'shortest-path slerp')

  // Evaluate at t = 0.25 -> STEP translation stays at key 0 (0,0,0), rotation is 22.5 deg around Z
  const jmRef = animator.evaluate(clipA, 0.25)
  assert.strictEqual(jmRef, animator.jointMatrices, 'returns reusable jointMatrices buffer')
  approx(animator.worldMatrices[12], 0, 1e-5, 'STEP t=0.25 x')

  // Evaluate at t = 0.5 -> STEP jumps to (2,0,0), rotation is 45 deg around Z
  const jmRef2 = animator.evaluate(clipA, 0.5)
  assert.strictEqual(jmRef2, animator.jointMatrices)
  approx(animator.worldMatrices[12], 2, 1e-5, 'STEP t=0.5 x')
  const armAtHalf = getBoneWorldMatrix(animator, 'Arm')
  approx(armAtHalf[12], 2, 1e-5, 'Arm world x at t=0.5')
  approx(armAtHalf[13], 1, 1e-5, 'Arm world y at t=0.5')
  approx(armAtHalf[0], Math.SQRT1_2, 1e-4, 'Arm cos(45)')
  approx(armAtHalf[1], Math.SQRT1_2, 1e-4, 'Arm sin(45)')

  // Crossfade 50/50 between clipA (Root at x=2 at t=0.5) and clipB (Root at y=4 at t=1.0, non-looping)
  animator.crossfade(clipA, 0.5, clipB, 1.0, 0.5, { loop: false })
  approx(animator.worldMatrices[12], 1, 1e-5, 'crossfade root x')
  approx(animator.worldMatrices[13], 2, 1e-5, 'crossfade root y')

  // Bone socket with root world transform
  const rootWorld = new Float32Array(16)
  mat4FromTrsInto(rootWorld, 0, 10, 0, -5, 0, 0, 0, 1, 1, 1, 1)
  const socketOut = new Float32Array(16)
  const returned = getBoneWorldMatrix(animator, 'Arm', rootWorld, socketOut)
  assert.strictEqual(returned, socketOut)
  approx(socketOut[12], 11, 1e-5, 'socket world x')
  approx(socketOut[13], 3, 1e-5, 'socket world y')
  approx(socketOut[14], -5, 1e-5, 'socket world z')
  assert.throws(() => getBoneWorldMatrix(animator, 'NonExistent'), /Unknown skeleton bone/)
})

test('skinMeshCpu transforms vertices and normals accurately for single-bone and 2-bone blended weights', () => {
  const base = mesh([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0
  ])
  // Vertex 0: 100% bone 0; Vertex 1: 100% bone 1; Vertex 2: 50% bone 0 + 50% bone 1
  const skinned = attachSkin(
    base,
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0],
    [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0]
  )

  const bonePalette = new Float32Array(32)
  // Bone 0: identity
  mat4FromTrsInto(bonePalette, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
  // Bone 1: translate +4 on X, rotate 90 deg around Y (so normal +Z -> +X)
  const qY90 = quaternionFromEuler(0, Math.PI / 2, 0)
  mat4FromTrsInto(bonePalette, 16, 4, 0, 0, qY90[0], qY90[1], qY90[2], qY90[3], 1, 1, 1)

  const out = new Float32Array(skinned.data.length)
  skinMeshCpu(skinned, bonePalette, out)

  // Vertex 0 (0,0,0) * bone 0 (identity) -> (0,0,0), normal (0,0,1)
  approx(out[0], 0, 1e-5, 'v0.x')
  approx(out[1], 0, 1e-5, 'v0.y')
  approx(out[2], 0, 1e-5, 'v0.z')
  approx(out[3], 0, 1e-5, 'v0.nx')
  approx(out[4], 0, 1e-5, 'v0.ny')
  approx(out[5], 1, 1e-5, 'v0.nz')

  // Vertex 1 (1,0,0) rotated +90 deg around Y -> (0,0,-1), then +4 on X -> (4,0,-1); normal (0,0,1) -> (1,0,0)
  approx(out[6], 4, 1e-4, 'v1.x')
  approx(out[7], 0, 1e-4, 'v1.y')
  approx(out[8], -1, 1e-4, 'v1.z')
  approx(out[9], 1, 1e-4, 'v1.nx')
  approx(out[10], 0, 1e-4, 'v1.ny')
  approx(out[11], 0, 1e-4, 'v1.nz')

  // Vertex 2 (0,1,0): 50% (0,1,0) + 50% (4,1,0) = (2,1,0); normal 50%(0,0,1) + 50%(1,0,0) normalized = (0.7071, 0, 0.7071)
  approx(out[12], 2, 1e-4, 'v2.x')
  approx(out[13], 1, 1e-4, 'v2.y')
  approx(out[14], 0, 1e-4, 'v2.z')
  approx(out[15], Math.SQRT1_2, 1e-4, 'v2.nx')
  approx(out[16], 0, 1e-4, 'v2.ny')
  approx(out[17], Math.SQRT1_2, 1e-4, 'v2.nz')

  // packSkinVertices packs 20 bytes/vertex (u8x4 + f32x4)
  const packed = packSkinVertices(skinned.skin!, skinned.vertexCount)
  assert.equal(packed.byteLength, 3 * 20)
  const dv = new DataView(packed)
  assert.equal(dv.getUint8(20), 1)
  approx(dv.getFloat32(40 + 4, true), 0.5, 1e-6)
  approx(dv.getFloat32(40 + 8, true), 0.5, 1e-6)
})

test('encodeGlb + parseGlbScene round-trips skinned meshes, skeletons, and animation clips', () => {
  const base = mesh([
    -0.5, 0, 0,
    0.5, 0, 0,
    0, 1, 0
  ])
  const skinned = attachSkin(
    base,
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
  )
  const skeleton = createSkeleton({
    name: 'HeroRig',
    joints: [
      { name: 'Pelvis', parent: -1, translation: [0, 0, 0] },
      { name: 'Spine', parent: 0, translation: [0, 0.5, 0] }
    ]
  })
  const clip: SkeletalClip = {
    name: 'Stretch',
    duration: 1.0,
    tracks: [
      {
        jointIndex: 1,
        path: 'translation',
        interpolation: 'LINEAR',
        times: new Float32Array([0, 1]),
        values: new Float32Array([0, 0.5, 0, 0, 1.5, 0])
      }
    ]
  }
  const batch = instances(skinned)
  batch.add([0, 0, 0], [1, 1, 1], 0, [0.9, 0.4, 0.2])

  const glb = encodeGlb([batch], 'HeroMesh', { skeleton, clips: [clip] })
  const scene = parseGlbScene(glb)

  assert.equal(scene.parts.length, 1)
  assert.equal(scene.parts[0].skinIndex, 0)
  assert.ok(scene.parts[0].mesh.skin, 'parsed mesh has skin data')
  assert.equal(scene.skeletons.length, 1)
  assert.equal(scene.skeletons[0].name, 'HeroRig')
  assert.deepEqual(scene.skeletons[0].jointNames, ['Pelvis', 'Spine'])
  assert.equal(scene.clips.length, 1)
  assert.equal(scene.clips[0].name, 'Stretch')
  approx(scene.clips[0].duration, 1.0, 1e-5)

  // Backward-compatible parseGlb() still returns ImportedMeshPart[] with mesh.skin populated
  const legacyParts = parseGlb(glb)
  assert.equal(legacyParts.length, 1)
  assert.ok(legacyParts[0].mesh.skin)

  // Animate the parsed skeleton with the parsed clip at t = 1.0 (Spine translates +1.0 on Y)
  const animator = createSkeletalAnimator(scene.skeletons[0])
  const jm = animator.evaluate(scene.clips[0], 1.0, { loop: false })
  const skinnedVerts = skinMeshCpu(scene.parts[0].mesh, jm)
  // Top vertex (0, 1, 0) bound to Spine should move to (0, 2, 0)
  approx(skinnedVerts[12], 0, 1e-4, 'top vertex x')
  approx(skinnedVerts[13], 2, 1e-4, 'top vertex y')
  approx(skinnedVerts[14], 0, 1e-4, 'top vertex z')
})

test('parseGlbScene supports U16 JOINTS_0, U8 normalized WEIGHTS_0, CUBICSPLINE fallback, and ignores skinned mesh node transform', () => {
  // Build a custom GLB with:
  // - node 0: mesh 0 + skin 0 with translation [99, 99, 99] (MUST be ignored per glTF §3.7.3.1)
  // - node 1: joint 0 ("Bone0") at origin
  // - JOINTS_0 as UNSIGNED_SHORT (5123), WEIGHTS_0 as UNSIGNED_BYTE (5121)
  // - animation with CUBICSPLINE interpolation
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) // 36 bytes
  const jointsU16 = new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) // 24 bytes
  const weightsU8 = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]) // 12 bytes
  const times = new Float32Array([0, 1]) // 8 bytes
  // CUBICSPLINE: 2 keyframes * 3 (in, val, out) * 3 (VEC3) = 18 floats = 72 bytes
  const cubicOut = new Float32Array([
    0, 0, 0,   0, 0, 0,   0, 0, 0,
    0, 0, 0,   5, 0, 0,   0, 0, 0
  ])
  const bin = new Uint8Array(36 + 24 + 12 + 8 + 72)
  bin.set(new Uint8Array(pos.buffer), 0)
  bin.set(new Uint8Array(jointsU16.buffer), 36)
  bin.set(weightsU8, 60)
  bin.set(new Uint8Array(times.buffer), 72)
  bin.set(new Uint8Array(cubicOut.buffer), 80)

  const glb = buildCustomGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'SkinnedMesh', mesh: 0, skin: 0, translation: [99, 99, 99] },
      { name: 'Bone0' }
    ],
    meshes: [{
      primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }]
    }],
    skins: [{ name: 'SingleBone', joints: [1] }],
    animations: [{
      name: 'Slide',
      channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
      samplers: [{ input: 3, output: 4, interpolation: 'CUBICSPLINE' }]
    }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
      { buffer: 0, byteOffset: 60, byteLength: 12 },
      { buffer: 0, byteOffset: 72, byteLength: 8 },
      { buffer: 0, byteOffset: 80, byteLength: 72 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'VEC4' },
      { bufferView: 2, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 4, componentType: 5126, count: 6, type: 'VEC3' }
    ]
  }, bin)

  const scene = parseGlbScene(glb)
  assert.equal(scene.parts.length, 1)
  // Skinned mesh node translation [99,99,99] MUST be ignored
  approx(scene.parts[0].mesh.data[0], 0, 1e-5, 'mesh-local vertex x')
  approx(scene.parts[0].mesh.skin!.weights[0], 1, 1e-5, 'normalized U8 weight')
  assert.equal(scene.clips.length, 1)
  const animator = createSkeletalAnimator(scene.skeletons[0])
  const jm = animator.evaluate(scene.clips[0], 1.0, { loop: false })
  const out = skinMeshCpu(scene.parts[0].mesh, jm)
  approx(out[0], 5, 1e-4, 'CUBICSPLINE key value x')
})

test('Canvas 2D software renderer draws skinned mesh in bind pose vs animated pose and moves pixels accordingly', () => {
  const width = 32, height = 32
  let frame = new Uint8ClampedArray(width * height * 4)
  const canvas = {
    width,
    height,
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image: { data: Uint8ClampedArray }) => { frame = image.data }
    })
  } as unknown as HTMLCanvasElement

  const renderer = canvasMeshes(canvas, new Float32Array([0, 0, 1, 1]), { transparent: true, depthTest: true })
  const camera = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

  // Small triangle in left half of NDC: x in [-0.75, -0.25], y in [-0.3, 0.3], z = 0.5
  const tri = attachSkin(
    mesh([-0.75, -0.3, 0.5, -0.25, -0.3, 0.5, -0.5, 0.3, 0.5]),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
  )
  const skeleton = createSkeleton({
    joints: [{ name: 'Root', parent: -1, translation: [0, 0, 0] }]
  })
  const clip: SkeletalClip = {
    name: 'MoveRight',
    duration: 1,
    tracks: [{
      jointIndex: 0,
      path: 'translation',
      interpolation: 'LINEAR',
      times: new Float32Array([0, 1]),
      values: new Float32Array([0, 0, 0, 1.0, 0, 0])
    }]
  }
  const animator = createSkeletalAnimator(skeleton)
  const batch = instances(tri)
  batch.add([0, 0, 0], [1, 1, 1], 0, [1, 0, 0], 1)

  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  const rgba = (x: number, y: number) => Array.from(frame.slice((y * width + x) * 4, (y * width + x + 1) * 4))

  // Bind pose (t = 0): triangle is at x = -0.5 -> pixel x = 8, y = 16
  batch.setJointMatrices!(animator.evaluate(clip, 0, { loop: false }))
  renderer.draw(camera, [0, 0, 0, 1], [batch], stats)
  assert.deepEqual(rgba(8, 16), [255, 0, 0, 255], 'left pixel lit in bind pose')
  assert.deepEqual(rgba(24, 16), [0, 0, 0, 0], 'right pixel empty in bind pose')

  // Animated pose (t = 1): bone translates +1.0 on X -> triangle is at x = +0.5 -> pixel x = 24, y = 16
  batch.setJointMatrices!(animator.evaluate(clip, 1.0, { loop: false }))
  renderer.draw(camera, [0, 0, 0, 1], [batch], stats)
  assert.deepEqual(rgba(8, 16), [0, 0, 0, 0], 'left pixel empty after animation')
  assert.deepEqual(rgba(24, 16), [255, 0, 0, 255], 'right pixel lit after animation')

  renderer.dispose()
})

test('WebGPU and WebGL 2 backends bind skin attributes and bone palettes cleanly on main and shadow passes', async t => {
  const tri = attachSkin(
    mesh([-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0, 0.5, 0.5]),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
  )
  const skeleton = createSkeleton({ joints: [{ name: 'Root', parent: -1 }] })
  const animator = createSkeletalAnimator(skeleton)
  const batch = instances(tri, 1)
  batch.add([0, 0, 0])
  batch.setJointMatrices!(animator.jointMatrices)
  const cam = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  // 1) WebGPU mock verification
  const prevGpu = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const prevUsage = globalThis.GPUBufferUsage
  const prevTexUsage = globalThis.GPUTextureUsage
  const prevStage = globalThis.GPUShaderStage
  const boundGroups: number[] = []
  const boundSlots: number[] = []
  let writeBufferCalls = 0
  const fakeDevice = {
    lost: new Promise(() => {}),
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 1024 * 1024 },
    createShaderModule: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createRenderPipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createSampler: () => ({}),
    createBuffer: ({ size }: { size: number }) => ({
      size,
      getMappedRange: () => new ArrayBuffer(size),
      unmap() {},
      destroy() {}
    }),
    createBindGroup: () => ({}),
    createTexture: ({ size: [w, h] }: { size: [number, number] }) => ({ width: w, height: h, createView: () => ({}), destroy() {} }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup(idx: number) { boundGroups.push(idx) },
        setVertexBuffer(slot: number) { boundSlots.push(slot) },
        draw() {},
        end() {}
      }),
      finish: () => ({})
    }),
    queue: { writeBuffer() { writeBufferCalls++ }, submit() {} },
    destroy() {}
  }
  Object.defineProperty(globalThis, 'GPUBufferUsage', { value: { UNIFORM: 1, COPY_DST: 2, VERTEX: 4 }, configurable: true })
  Object.defineProperty(globalThis, 'GPUTextureUsage', { value: { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 }, configurable: true })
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

  const gpuCanvas = {
    width: 64, height: 64,
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) })
  } as unknown as HTMLCanvasElement
  const gpuBackend = await gpuMeshes(gpuCanvas, packLighting({ shadows: { enabled: true } }))
  assert.ok(gpuBackend)
  gpuBackend.draw(cam, [0, 0, 0, 1], [batch], stats, [batch])
  assert.ok(boundGroups.includes(2), 'WebGPU binds @group(2) bone palette')
  assert.ok(boundSlots.includes(2), 'WebGPU binds slot 2 skin vertex buffer')
  assert.ok(writeBufferCalls > 0)
  gpuBackend.releaseMesh(tri)
  gpuBackend.dispose()

  // 2) WebGL 2 mock verification
  let uboBoundCount = 0
  let attribIPointerCalled = false
  const fakeGl: Record<string, unknown> = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    DEPTH_TEST: 5, CULL_FACE: 6, BLEND: 7, POLYGON_OFFSET_FILL: 8,
    ARRAY_BUFFER: 9, UNIFORM_BUFFER: 10, STATIC_DRAW: 11, DYNAMIC_DRAW: 12, STREAM_DRAW: 13,
    FLOAT: 14, UNSIGNED_BYTE: 15, UNSIGNED_SHORT: 16, UNSIGNED_INT: 17, TRIANGLES: 18,
    TEXTURE_2D: 19, DEPTH_COMPONENT16: 20, DEPTH_COMPONENT24: 44, DEPTH_COMPONENT: 21, LINEAR: 22, CLAMP_TO_EDGE: 23,
    TEXTURE_MIN_FILTER: 24, TEXTURE_MAG_FILTER: 25, TEXTURE_WRAP_S: 26, TEXTURE_WRAP_T: 27,
    TEXTURE_COMPARE_MODE: 28, COMPARE_REF_TO_TEXTURE: 29, TEXTURE_COMPARE_FUNC: 30, LEQUAL: 31,
    FRAMEBUFFER: 32, DEPTH_ATTACHMENT: 33, NONE: 34, COLOR_BUFFER_BIT: 35, DEPTH_BUFFER_BIT: 36,
    MAX_TEXTURE_SIZE: 37, RENDERER: 38, TEXTURE0: 39, TEXTURE1: 45, INVALID_INDEX: 0xffffffff,
    SRC_ALPHA: 40, ONE_MINUS_SRC_ALPHA: 41, ONE: 42, ZERO: 43,
    RGBA: 46, REPEAT: 47, NEAREST: 48, UNPACK_ALIGNMENT: 49, UNPACK_FLIP_Y_WEBGL: 50,
    getParameter: (p: number) => p === 37 ? 4096 : 'MockGL',
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    deleteShader() {},
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    deleteProgram() {},
    useProgram() {},
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    uniformBlockBinding() {},
    uniform1i() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    deleteBuffer() {},
    bindBufferBase(target: number) { if (target === 10) uboBoundCount++ },
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribIPointer(loc: number) { if (loc === 8) attribIPointerCalled = true },
    pixelStorei() {},
    vertexAttribDivisor() {},
    createTexture: () => ({}),
    activeTexture() {},
    bindTexture() {},
    texImage2D() {},
    texParameteri() {},
    deleteTexture() {},
    createFramebuffer: () => ({}),
    bindFramebuffer() {},
    framebufferTexture2D() {},
    deleteFramebuffer() {},
    drawBuffers() {},
    readBuffer() {},
    viewport() {},
    clearColor() {},
    clearDepth() {},
    clear() {},
    enable() {},
    disable() {},
    depthMask() {},
    blendFuncSeparate() {},
    polygonOffset() {},
    drawArraysInstanced() {},
    isContextLost: () => false
  }
  const glCanvas = {
    width: 64, height: 64,
    getContext: () => fakeGl,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLCanvasElement
  const glBackend = glMeshes(glCanvas, packLighting({ shadows: { enabled: true } }))
  assert.ok(glBackend)
  glBackend.draw(cam, [0, 0, 0, 1], [batch], stats, [batch])
  assert.ok(attribIPointerCalled, 'WebGL 2 configures integer attribute location 7 for aJoints')
  assert.ok(uboBoundCount >= 2, 'WebGL 2 binds BonePalette UBO in both shadow pass and main pass')
  glBackend.releaseMesh(tri)
  glBackend.dispose()
})

test('parseGlbScene preserves non-joint Armature ancestor transforms (Mixamo/Blender scale & rotation)', () => {
  // Armature wrapper node (not in skin.joints) has scale [0.01, 0.01, 0.01] and 90 deg X rotation
  // Child joint "Hips" (in skin.joints[0]) has rest translation [0, 100, 0] in Armature local space.
  // In world space, Hips is at (0, 0, 1) with scale 0.01 and +90 deg X rotation.
  // Its IBM is the exact inverse of (Armature * Hips).
  const qX90 = quaternionFromEuler(Math.PI / 2, 0, 0)
  const armMat = new Float32Array(16)
  mat4FromTrsInto(armMat, 0, 0, 0, 0, qX90[0], qX90[1], qX90[2], qX90[3], 0.01, 0.01, 0.01)
  // Hips rest local is translation [0, 100, 0]
  // World(Hips) = Armature * T(0,100,0): column 0 = (0.01, 0, 0), col 1 = (0, 0, 0.01), col 2 = (0, -0.01, 0), col 3 = (0, 0, 1)
  // Inverse(World(Hips)): scale 100, rot -90 deg X, then translate (0, -100, 0)
  const qXm90 = quaternionFromEuler(-Math.PI / 2, 0, 0)
  const invRotScale = new Float32Array(16)
  mat4FromTrsInto(invRotScale, 0, 0, 0, 0, qXm90[0], qXm90[1], qXm90[2], qXm90[3], 100, 100, 100)
  // Inverse of T(0,0,1) * R(X,90) * S(0.01) is S(100) * R(X,-90) * T(0,0,-1)
  // Applying S(100) * R(X,-90) to (0, 0, -1): R(X,-90)*(0,0,-1) = (0,-1,0) -> *100 = (0, -100, 0)
  invRotScale[12] = 0
  invRotScale[13] = -100
  invRotScale[14] = 0

  const pos = new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]) // 36 bytes
  const jointsU8 = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) // 12 bytes
  const weightsF32 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) // 48 bytes
  const times = new Float32Array([0, 1]) // 8 bytes
  // Animate Hips from local [0, 100, 0] to [0, 200, 0] -> +1.0 along world +Z (because Armature rotates Y -> +Z and scales by 0.01)
  const transVals = new Float32Array([0, 100, 0, 0, 200, 0]) // 24 bytes

  const bin = new Uint8Array(36 + 12 + 48 + 64 + 8 + 24)
  bin.set(new Uint8Array(pos.buffer), 0)
  bin.set(jointsU8, 36)
  bin.set(new Uint8Array(weightsF32.buffer), 48)
  bin.set(new Uint8Array(invRotScale.buffer), 96)
  bin.set(new Uint8Array(times.buffer), 160)
  bin.set(new Uint8Array(transVals.buffer), 168)

  const glb = buildCustomGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'Character', mesh: 0, skin: 0 },
      { name: 'Armature', rotation: [qX90[0], qX90[1], qX90[2], qX90[3]], scale: [0.01, 0.01, 0.01], children: [2] },
      { name: 'Hips', translation: [0, 100, 0] }
    ],
    meshes: [{
      primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }]
    }],
    skins: [{ name: 'MixamoSkin', joints: [2], inverseBindMatrices: 3 }],
    animations: [{
      name: 'Forward',
      channels: [{ sampler: 0, target: { node: 2, path: 'translation' } }],
      samplers: [{ input: 4, output: 5, interpolation: 'LINEAR' }]
    }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 12 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 64 },
      { buffer: 0, byteOffset: 160, byteLength: 8 },
      { buffer: 0, byteOffset: 168, byteLength: 24 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 1, type: 'MAT4' },
      { bufferView: 4, componentType: 5126, count: 2, type: 'SCALAR' },
      { bufferView: 5, componentType: 5126, count: 2, type: 'VEC3' }
    ]
  }, bin)

  const scene = parseGlbScene(glb)
  assert.equal(scene.skeletons.length, 1)
  const skel = scene.skeletons[0]
  assert.equal(skel.jointCount, 2, 'includes synthetic Armature ancestor joint')
  assert.equal(skel.jointIndexByName.get('Hips'), 0, 'preserves Hips at joint index 0 for JOINTS_0')

  const animator = createSkeletalAnimator(skel)
  // Bind pose: vertex 0 (0, 0, 1) must stay at (0, 0, 1) (worldMatrix * IBM === Identity)
  const bindOut = skinMeshCpu(scene.parts[0].mesh, animator.jointMatrices)
  approx(bindOut[0], 0, 1e-4, 'bind x')
  approx(bindOut[1], 0, 1e-4, 'bind y')
  approx(bindOut[2], 1, 1e-4, 'bind z')

  // Animated pose at t = 1: Hips local Y moves +100 cm -> world Z moves +1.0 m -> (0, 0, 2)
  const animJm = animator.evaluate(scene.clips[0], 1.0, { loop: false })
  const animOut = skinMeshCpu(scene.parts[0].mesh, animJm)
  approx(animOut[0], 0, 1e-4, 'anim x')
  approx(animOut[1], 0, 1e-4, 'anim y')
  approx(animOut[2], 2, 1e-4, 'anim z')
})

test('textured + skinned mesh round-trips through encodeGlb -> parseGlbScene and renders with Canvas 2D', () => {
  const skel = createSkeleton({
    name: 'TexRig',
    joints: [{ name: 'Root', parent: -1 }]
  })
  const clip: SkeletalClip = {
    name: 'SlideRight',
    duration: 1,
    tracks: [{
      jointIndex: 0,
      path: 'translation',
      interpolation: 'LINEAR',
      times: new Float32Array([0, 1]),
      values: new Float32Array([0, 0, 0, 1.0, 0, 0])
    }]
  }
  const tex = createTexture(2, 2, new Uint8Array([
    0, 255, 0, 255,   0, 255, 0, 255,
    0, 255, 0, 255,   0, 255, 0, 255
  ]), { filter: 'nearest', wrap: 'clamp' })

  const baseMesh = mesh(
    new Float32Array([-0.4, -0.4, 0, 0.4, -0.4, 0, 0, 0.4, 0]),
    undefined,
    undefined,
    new Float32Array([0.2, 0.2, 0.8, 0.2, 0.5, 0.8])
  )
  const skinned = attachSkin(
    baseMesh,
    new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
  )
  const batch = instances(skinned, 'opaque', tex)
  batch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1, 1], 1)

  const glb = encodeGlb([batch], 'TexturedSkinned', { skeleton: skel, clips: [clip] })
  const parsed = parseGlbScene(glb)
  assert.equal(parsed.parts.length, 1)
  assert.equal(parsed.skeletons.length, 1)
  assert.equal(parsed.clips.length, 1)
  const part = parsed.parts[0]
  assert.ok(part.mesh.uvs && part.mesh.uvs.length === 6, 'preserves TEXCOORD_0 on skinned mesh')
  assert.ok(part.mesh.skin, 'preserves JOINTS_0/WEIGHTS_0 on textured mesh')
  assert.ok(part.texture, 'preserves embedded PNG baseColorTexture on skinned mesh')
  assert.equal(part.texture.data[1], 255, 'decoded green texel')

  // Render on Canvas 2D software backend in animated pose and verify green pixels shifted right
  const width = 48, height = 48
  const pixels = new Uint8ClampedArray(width * height * 4)
  const ctx = {
    createImageData: () => ({ data: pixels, width, height }),
    putImageData(img: { data: Uint8ClampedArray }) { pixels.set(img.data) },
    clearRect() {},
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {}
  }
  const fakeCanvas = { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement
  const backend = canvasMeshes(fakeCanvas, packLighting({}), { depthTest: true })
  const renderBatch = instances(part.mesh, 'opaque', part.texture)
  renderBatch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1, 1], 1)
  const animator = createSkeletalAnimator(parsed.skeletons[0])
  const cam = new Float32Array([
    0.5, 0, 0, 0,
    0, 0.5, 0, 0,
    0, 0, -0.5, 0,
    0, 0, 0.5, 1
  ])
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0 }

  renderBatch.setJointMatrices?.(animator.evaluate(parsed.clips[0], 1.0, { loop: false }))
  backend.draw(cam, [0, 0, 0, 1], [renderBatch], stats)

  let greenRightPixels = 0
  for (let y = 0; y < height; y++) {
    for (let x = width >> 1; x < width; x++) {
      const idx = (y * width + x) * 4
      if (pixels[idx + 1] > 180 && pixels[idx] < 40 && pixels[idx + 2] < 40) greenRightPixels++
    }
  }
  assert.ok(greenRightPixels > 10, `expected textured + skinned green pixels on right half, got ${greenRightPixels}`)
  backend.dispose()
})
