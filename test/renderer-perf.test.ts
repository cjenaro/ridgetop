import assert from 'node:assert/strict'
import test from 'node:test'
import {
  blendPoses, box, createAnimator, createLowPolyRenderer, createMeshPool,
  createParticles, createRig, createShader, cylinder, instances, mesh, multiply, octahedron,
  perspective, renderRig, sampleClip, view
} from '../packages/ridgetop/framework/index.ts'
import type { AnimationClip } from '../packages/ridgetop/framework/index.ts'
import { canvasMeshes } from '../packages/ridgetop/framework/mesh-canvas.ts'
import { glMeshes } from '../packages/ridgetop/framework/mesh-gl.ts'
import {
  createFramePreparer, createLightingState, createResolutionController,
  GPU_LIGHT_FLOATS, gpuLightingUniforms, normalizeLighting
} from '../packages/ridgetop/framework/renderer.ts'
import { applyGlShaderUniforms } from '../packages/ridgetop/framework/shaders.ts'

const budget = 1000 / 60

function feed(ctrl: ReturnType<typeof createResolutionController>, intervalMs: number, frames: number) {
  for (let i = 0; i < frames; i++) ctrl.sample(intervalMs)
  return ctrl.ratio
}

test('resolution controller holds the ceiling while frames meet the budget', () => {
  const ctrl = createResolutionController({ max: 2, min: 0.75, targetMs: budget })
  assert.equal(feed(ctrl, budget, 2000), 2)
})

test('resolution controller steps down under sustained load and never below the floor', () => {
  const ctrl = createResolutionController({ max: 2, min: 0.75, targetMs: budget })
  const first = feed(ctrl, 33, 80)
  assert.ok(first < 2, `expected a drop, got ${first}`)
  assert.equal(feed(ctrl, 50, 5000), 0.75)
})

test('resolution controller ignores single spikes and pauses', () => {
  const ctrl = createResolutionController({ max: 2, min: 0.75, targetMs: budget })
  for (let i = 0; i < 600; i++) ctrl.sample(i % 60 === 0 ? 40 : budget)
  ctrl.sample(5000) // hidden tab / breakpoint
  ctrl.sample(Number.NaN)
  ctrl.sample(-1)
  assert.equal(ctrl.ratio, 2)
})

test('resolution controller probes back up after a stable hold and backs off when the raise fails', () => {
  const ctrl = createResolutionController({ max: 2, min: 0.75, targetMs: budget })
  feed(ctrl, 33, 200)
  const low = ctrl.ratio
  assert.ok(low < 2)
  // Headroom returns: ratio climbs back toward the ceiling within a few holds.
  let frames = 0
  while (ctrl.ratio <= low && frames < 1000) { ctrl.sample(budget); frames++ }
  assert.ok(ctrl.ratio > low, 'ratio should rise after a stable hold')
  assert.ok(frames >= 150 && frames <= 260, `first probe after ~3 s hold, took ${frames} frames`)

  // The raise immediately overloads again: drop, then the next probe waits longer (doubled hold).
  feed(ctrl, 33, 60)
  const afterDrop = ctrl.ratio
  frames = 0
  while (ctrl.ratio <= afterDrop && frames < 3000) { ctrl.sample(budget); frames++ }
  assert.ok(frames >= 330, `hold should double after a failed raise, took ${frames} frames`)
})

test('resolution controller clamps to a lowered ceiling and validates options', () => {
  const ctrl = createResolutionController({ max: 3, min: 1, targetMs: budget })
  ctrl.setMax(1.5)
  assert.equal(ctrl.ratio, 1.5)
  ctrl.setMax(0.5)
  assert.equal(ctrl.ratio, 0.5, 'floor follows a ceiling below minPixelRatio')
  ctrl.setMax(Number.POSITIVE_INFINITY)
  assert.equal(ctrl.ratio, 0.5, 'ignores non-finite ceiling updates')
  assert.throws(() => createResolutionController({ max: 0, min: 1, targetMs: budget }), RangeError)
  assert.throws(() => createResolutionController({ max: 2, min: 1, targetMs: 0 }), RangeError)
  assert.throws(() => createResolutionController({ max: Number.POSITIVE_INFINITY, min: 1, targetMs: budget }), RangeError)
})

test('Canvas 2D Painter mode subdivides large floor slabs so back-half props sort on top of the floor', () => {
  const fills: string[] = []
  const ctx = {
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { fills.push(this.fillStyle) }
  }
  const canvas = { width: 320, height: 180, getContext: () => ctx } as unknown as HTMLCanvasElement
  const backend = canvasMeshes(canvas, createLightingState({ ambient: 1 }))
  const cam = multiply(perspective(Math.PI / 3, 16 / 9, 0.5, 120), view([0, 14, 22], [0, 0, 0]))
  const floor = instances(box, 1)
  floor.add([0, -0.6, 0], [40, 0.2, 40], 0, [0.2, 0.3, 0.4], 1)
  // Prop on the far/back half of the floor (z = -12) must paint AFTER the floor tiles underneath it, not be buried!
  const backProp = instances(box, 1)
  backProp.add([0, 0.4, -12], [1, 1, 1], 0, [1, 0, 0], 1)
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  backend.draw(cam, [0, 0, 0, 1], [floor, backProp], stats)
  const redIndex = fills.lastIndexOf('rgb(255,0,0)')
  const floorFirstIndex = fills.indexOf('rgb(51,77,102)')
  assert.ok(floorFirstIndex >= 0 && redIndex > floorFirstIndex, `back-half prop (${redIndex}) must paint over floor (${floorFirstIndex})`)
  backend.dispose()
})

test('frame preparer orders foreground opaque batches front-to-back before ground slabs and groups co-located meshes', () => {
  const preparer = createFramePreparer()
  const lighting = createLightingState()
  const cam = multiply(perspective(Math.PI / 3, 1.5, 0.5, 100), view([0, 12, 20], [0, 0, 0]))
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  // Submitted worst-first: wide ground slab first, far prop second, interleaved co-located meshes, then alpha & additive.
  const ground = instances(box, 1)
  ground.add([0, -0.6, 0], [32, 0.2, 32])
  const farProp = instances(cylinder(8), 1)
  farProp.add([0, 0.5, -18])
  const nearBoxA = instances(box, 1)
  nearBoxA.add([-1, 0.5, 6])
  const nearOctA = instances(octahedron, 1)
  nearOctA.add([0, 0.5, 6])
  const nearBoxB = instances(box, 1)
  nearBoxB.add([1, 0.5, 6])
  const nearOctB = instances(octahedron, 1)
  nearOctB.add([2, 0.5, 6])
  const alphaNear = instances(box, { capacity: 1, blend: 'alpha' })
  alphaNear.add([0, 1, 8], [1, 1, 1], 0, [1, 1, 1, 0.5])
  const alphaFar = instances(box, { capacity: 1, blend: 'alpha' })
  alphaFar.add([0, 1, -4], [1, 1, 1], 0, [1, 1, 1, 0.5])
  const additive = instances(box, { capacity: 1, blend: 'additive' })
  additive.add([0, 1, 4], [1, 1, 1], 0, [1, 0.8, 0.4, 0.6])

  const frame = preparer.prepare(
    cam,
    [ground, farProp, nearBoxA, nearOctA, nearBoxB, nearOctB, alphaNear, alphaFar, additive],
    lighting,
    false,
    stats
  )
  const out = frame.visible

  // Co-located near batches are grouped by mesh ([nearBoxA, nearBoxB], [nearOctA, nearOctB]),
  // followed by farther opaque prop, then wide ground slab last among opaques, then alpha back-to-front, then additive.
  assert.equal(out[0], nearBoxA)
  assert.equal(out[1], nearBoxB)
  assert.equal(out[2], nearOctA)
  assert.equal(out[3], nearOctB)
  assert.equal(out[4], farProp)
  assert.equal(out[5], ground, 'wide horizontal ground slab draws after foreground opaque occluders for Early-Z')
  assert.equal(out[6], alphaFar, 'farther alpha batch draws before nearer alpha batch')
  assert.equal(out[7], alphaNear)
  assert.equal(out[8], additive, 'additive batch draws last')
})

test('glMeshes orphans dynamic buffers with geometric capacity growth and releases WebGL context slot on dispose', () => {
  const bufferDataCalls: { sizeOrType: number; usage: number }[] = []
  let subDataCalls = 0
  let lostContextCalls = 0
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 10, STREAM_DRAW: 11, DYNAMIC_DRAW: 12,
    FLOAT: 20, TRIANGLES: 21, DEPTH_TEST: 22, CULL_FACE: 23, BLEND: 24,
    COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, MAX_RENDERBUFFER_SIZE: 30, RENDERER: 31,
    SRC_ALPHA: 40, ONE_MINUS_SRC_ALPHA: 41, ONE: 42, ZERO: 0,
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    attachShader() {},
    deleteShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    useProgram() {},
    enable() {},
    disable() {},
    clearDepth() {},
    clearColor() {},
    clear() {},
    viewport() {},
    depthMask() {},
    getUniformLocation: (_p: object, name: string) => name,
    uniform1i() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    getParameter: (p: number) => (p === 30 ? 4096 : 'MockGL'),
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext() { lostContextCalls++ } } : null),
    isContextLost: () => false,
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    deleteBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    bufferData(_target: number, sizeOrData: number | Float32Array, usage: number) {
      bufferDataCalls.push({ sizeOrType: typeof sizeOrData === 'number' ? sizeOrData : sizeOrData.byteLength, usage })
    },
    bufferSubData() { subDataCalls++ },
    drawArraysInstanced() {},
    deleteProgram() {}
  }
  const canvas = {
    width: 320, height: 180,
    getContext: () => gl,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLCanvasElement

  const backend = glMeshes(canvas, createLightingState())
  assert.ok(backend)
  const cam = multiply(perspective(Math.PI / 3, 1, 0.5, 50), view([0, 2, 6], [0, 0, 0]))
  const dyn = instances(box, 1)
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  dyn.add([0, 0, 0])
  backend.draw(cam, [0, 0, 0, 1], [dyn], stats)
  assert.equal(bufferDataCalls[1].usage, gl.STATIC_DRAW)

  dyn.clear()
  dyn.add([1, 0, 0])
  dyn.add([2, 0, 0])
  backend.draw(cam, [0, 0, 0, 1], [dyn], stats)
  assert.equal(bufferDataCalls[2].usage, gl.STREAM_DRAW)
  assert.equal(bufferDataCalls[2].sizeOrType, 128, 'capacity doubles cleanly on growth')
  assert.equal(subDataCalls, 2)

  backend.dispose()
  assert.equal(lostContextCalls, 1, 'dispose eagerly releases the WebGL context slot on mobile browsers')
})

test('canvasMeshes expands opaque triangles across shared seams without calling ctx.stroke', () => {
  let strokeCalls = 0
  const polys: number[][][] = []
  let current: number[][] = []
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillRect() {},
    beginPath() { current = [] },
    moveTo(x: number, y: number) { current.push([x, y]) },
    lineTo(x: number, y: number) { current.push([x, y]) },
    closePath() { polys.push(current); current = [] },
    fill() {},
    stroke() { strokeCalls++ }
  }
  const canvas = { width: 200, height: 200, getContext: () => ctx } as unknown as HTMLCanvasElement
  const backend = canvasMeshes(canvas, new Float32Array([0, 0, 1, 1]))
  const cam = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  // Two triangles sharing vertical edge x = 0 (screen x = 100) with different tints so they don't coalesce
  const left = instances(mesh([-0.5, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, 0.5]), 1)
  left.add([0, 0, 0], [1, 1, 1], 0, [1, 0.2, 0.2], 1)
  const right = instances(mesh([0, -0.5, 0.5, 0.5, -0.5, 0.5, 0, 0.5, 0.5]), 1)
  right.add([0, 0, 0], [1, 1, 1], 0, [0.2, 0.6, 1], 1)
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  backend.draw(cam, [0, 0, 0, 1], [left, right], stats)

  assert.equal(strokeCalls, 0, 'Canvas 2D must not invoke ctx.stroke for seam coverage')
  assert.equal(polys.length, 2)
  const leftPoly = polys.find(poly => poly.some(p => p[0] < 60))!
  const rightPoly = polys.find(poly => poly.some(p => p[0] > 140))!
  const leftRightmost = Math.max(...leftPoly.map(p => p[0]))
  const rightLeftmost = Math.min(...rightPoly.map(p => p[0]))
  assert.ok(leftRightmost > 100.25 && rightLeftmost < 99.75, `shared seam at x=100 overlaps (${rightLeftmost.toFixed(2)}..${leftRightmost.toFixed(2)})`)
  backend.dispose()
})

test('frame preparer keeps multi-instance flat prop grids ahead of single ground slabs and skips opaque sort when disabled', () => {
  const preparer = createFramePreparer()
  const lighting = createLightingState()
  const cam = multiply(perspective(Math.PI / 3, 1.5, 0.5, 120), view([0, 14, 26], [0, 0, 0]))
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  const ground = instances(box, 1)
  ground.add([0, -0.6, 0], [32, 0.2, 32])

  // 100 small props spread over a 40x40 plane have a flat batch AABB (dy << spanXZ) but must NOT be marked as a ground slab!
  const propGrid = instances(box, 100)
  for (let gz = 0; gz < 10; gz++) {
    for (let gx = 0; gx < 10; gx++) {
      propGrid.add([-18 + gx * 4, 0.5, -18 + gz * 4], [1, 1, 1])
    }
  }

  // Two distant small props in a 2-instance batch also have a flat batch AABB but small per-instance scale.
  const pairProps = instances(octahedron, 2)
  pairProps.add([-14, 0.5, 4], [1, 1, 1])
  pairProps.add([14, 0.5, 4], [1, 1, 1])

  const gpuOrdered = preparer.prepare(cam, [ground, propGrid, pairProps], lighting, false, stats, true).visible
  assert.equal(gpuOrdered[2], ground, 'multi-instance prop grids draw before the ground slab so Early-Z rejects occluded ground')

  const canvasOrdered = preparer.prepare(cam, [ground, propGrid, pairProps], lighting, false, stats, false).visible
  assert.equal(canvasOrdered[0], ground, 'Canvas 2D Painter mode preserves submission order for deterministic coplanar tie-breaks')
  assert.equal(canvasOrdered[1], propGrid)
  assert.equal(canvasOrdered[2], pairProps)
})

test('gpuLightingUniforms patches active shadow map resolution into shadowParams.w', () => {
  const raw = new Float32Array(72)
  raw[0] = 0; raw[1] = 1; raw[2] = 0; raw[3] = 0.3
  raw[64] = 1 // shadowsEnabled = true, but raw[67] (shadowParams.w) left at 0
  const prepared = normalizeLighting(raw)
  const scratch = new Float32Array(GPU_LIGHT_FLOATS)
  const patched = gpuLightingUniforms(prepared, true, scratch, 1024)
  assert.equal(patched[67], 1024, 'shadowParams.w reflects active GPU shadow texture dimension')
  const disabled = gpuLightingUniforms(prepared, false, scratch, 1024)
  assert.equal(disabled[64], 0)
})

test('createLowPolyRenderer forwards antialias: false and exposes initial + adaptive pixelRatio', async () => {
  let receivedAntialias: boolean | undefined
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 10, STREAM_DRAW: 11, DYNAMIC_DRAW: 12,
    FLOAT: 20, TRIANGLES: 21, DEPTH_TEST: 22, CULL_FACE: 23, BLEND: 24,
    COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, MAX_RENDERBUFFER_SIZE: 30, RENDERER: 31,
    SRC_ALPHA: 40, ONE_MINUS_SRC_ALPHA: 41, ONE: 42, ZERO: 0,
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    attachShader() {},
    deleteShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    useProgram() {},
    enable() {},
    disable() {},
    clearDepth() {},
    clearColor() {},
    clear() {},
    viewport() {},
    depthMask() {},
    getUniformLocation: (_p: object, name: string) => name,
    uniform1i() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    getParameter: (p: number) => (p === 30 ? 4096 : 'MockGL'),
    getExtension: () => null,
    isContextLost: () => false,
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    deleteBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    bufferData() {},
    bufferSubData() {},
    drawArraysInstanced() {},
    deleteProgram() {}
  }
  const prevDpr = globalThis.devicePixelRatio
  Object.defineProperty(globalThis, 'devicePixelRatio', { value: 3, configurable: true })
  try {
    const canvas = {
      width: 320,
      height: 180,
      clientWidth: 320,
      clientHeight: 180,
      getContext(_type: string, opts?: WebGLContextAttributes) {
        receivedAntialias = opts?.antialias
        return gl
      },
      addEventListener() {},
      removeEventListener() {}
    } as unknown as HTMLCanvasElement

    const renderer = await createLowPolyRenderer(canvas, {
      backend: 'webgl2',
      pixelRatio: 2,
      antialias: false,
      adaptiveResolution: { minPixelRatio: 1, targetFps: 60 }
    })
    assert.equal(receivedAntialias, false, 'antialias: false is forwarded to WebGL 2 context creation')
    assert.equal(renderer.pixelRatio, 2, 'initial pixelRatio is clamped to min(devicePixelRatio, pixelRatio) before first render')
    const cam = multiply(perspective(Math.PI / 3, 16 / 9, 0.5, 50), view([0, 2, 6], [0, 0, 0]))
    const batch = instances(box, 1)
    batch.add([0, 0, 0])
    renderer.render(cam, [batch])
    assert.equal(canvas.width, 640)
    renderer.dispose()
  } finally {
    Object.defineProperty(globalThis, 'devicePixelRatio', { value: prevDpr, configurable: true })
  }
})

test('glMeshes draws sky backdrop after opaques with LEQUAL Early-Z and invalidates transient MSAA FBO attachments', () => {
  const events: string[] = []
  const invalidated: { target: number; attachments: readonly number[] }[] = []
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 10, STREAM_DRAW: 11, DYNAMIC_DRAW: 12,
    FLOAT: 20, TRIANGLES: 21, DEPTH_TEST: 22, CULL_FACE: 23, BLEND: 24, POLYGON_OFFSET_FILL: 25,
    COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, MAX_RENDERBUFFER_SIZE: 30, RENDERER: 31,
    SRC_ALPHA: 40, ONE_MINUS_SRC_ALPHA: 41, ONE: 42, ZERO: 0,
    LESS: 0x0201, LEQUAL: 0x0203,
    TEXTURE0: 100, TEXTURE_2D: 101, RGBA: 102, RGBA8: 103, DEPTH_COMPONENT24: 104, DEPTH_COMPONENT16: 105,
    DEPTH_COMPONENT: 106, UNSIGNED_BYTE: 107, UNSIGNED_SHORT: 108, UNSIGNED_INT: 109,
    TEXTURE_MIN_FILTER: 110, TEXTURE_MAG_FILTER: 111, LINEAR: 112, NEAREST: 113,
    TEXTURE_WRAP_S: 114, TEXTURE_WRAP_T: 115, CLAMP_TO_EDGE: 116,
    FRAMEBUFFER: 120, READ_FRAMEBUFFER: 121, DRAW_FRAMEBUFFER: 122, RENDERBUFFER: 123,
    COLOR_ATTACHMENT0: 124, DEPTH_ATTACHMENT: 125, FRAMEBUFFER_COMPLETE: 126, MAX_SAMPLES: 127,
    createProgram: () => ({ id: Symbol('prog') }),
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    attachShader() {},
    deleteShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    useProgram() {},
    enable() {},
    disable() {},
    depthFunc(fn: number) { events.push(fn === 0x0203 ? 'depthFunc:LEQUAL' : 'depthFunc:LESS') },
    clearDepth() {},
    clearColor() {},
    clear() {},
    viewport() {},
    depthMask(on: boolean) { events.push(`depthMask:${on}`) },
    polygonOffset() {},
    blendFuncSeparate() {},
    blendFunc() {},
    activeTexture() {},
    bindTexture() {},
    createTexture: () => ({}),
    deleteTexture() {},
    texImage2D() {},
    texParameteri() {},
    createFramebuffer: () => ({}),
    bindFramebuffer() {},
    deleteFramebuffer() {},
    framebufferTexture2D() {},
    framebufferRenderbuffer() {},
    checkFramebufferStatus: () => 126,
    createRenderbuffer: () => ({}),
    bindRenderbuffer() {},
    deleteRenderbuffer() {},
    renderbufferStorage() {},
    renderbufferStorageMultisample() {},
    blitFramebuffer() { events.push('blitMsaa') },
    invalidateFramebuffer(target: number, attachments: readonly number[]) {
      events.push('invalidateFbo')
      invalidated.push({ target, attachments: [...attachments] })
    },
    getUniformLocation: (_p: object, name: string) => name,
    uniform1i() {},
    uniform1f() {},
    uniform2f() {},
    uniform3f() {},
    uniform4f() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    getParameter: (p: number) => (p === 30 ? 4096 : p === 127 ? 4 : 'MockGL'),
    getExtension: () => null,
    isContextLost: () => false,
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    deleteBuffer() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    bufferData() {},
    bufferSubData() {},
    drawArrays(_mode: number, _first: number, count: number) {
      if (count === 3) events.push('fullscreenQuad')
    },
    drawArraysInstanced(_mode: number, _first: number, _verts: number, insts: number) {
      events.push(`meshDraw:${insts}`)
    },
    deleteProgram() {}
  }
  const canvas = {
    width: 320, height: 180,
    getContext: () => gl,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLCanvasElement

  const backend = glMeshes(canvas, createLightingState())!
  const sky = createShader({
    source: `#version 300 es\nprecision highp float;\nout vec4 c;\nvoid main(){ c = vec4(0.1,0.2,0.4,1.0); }`,
    mode: 'backdrop'
  })
  const post = createShader({
    source: `#version 300 es\nprecision highp float;\nuniform sampler2D uScene;\nuniform vec2 uResolution;\nout vec4 c;\nvoid main(){ c = texture(uScene, gl_FragCoord.xy / uResolution); }`,
    mode: 'post'
  })
  backend.setBackdrop!(sky)
  backend.setPostProcess!([post])

  const opaque = instances(box, 2)
  opaque.add([0, 0, 0]); opaque.add([1, 0, 0])
  const alpha = instances(box, { capacity: 1, blend: 'alpha' })
  alpha.add([0, 0, 1], [1, 1, 1], 0, [1, 1, 1, 0.5])
  const cam = multiply(perspective(Math.PI / 3, 16 / 9, 0.5, 50), view([0, 2, 6], [0, 0, 0]))
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  backend.draw(cam, [0, 0, 0, 1], [opaque, alpha], stats, undefined, true)

  const opaqueIdx = events.indexOf('meshDraw:2')
  const lequalIdx = events.indexOf('depthFunc:LEQUAL')
  const skyQuadIdx = events.indexOf('fullscreenQuad')
  const restoreLessIdx = events.indexOf('depthFunc:LESS', lequalIdx)
  const alphaIdx = events.indexOf('meshDraw:1')
  const blitIdx = events.indexOf('blitMsaa')
  const invIdx = events.indexOf('invalidateFbo')

  assert.ok(opaqueIdx >= 0 && lequalIdx > opaqueIdx && skyQuadIdx > lequalIdx, 'sky backdrop draws after opaque geometry with LEQUAL Early-Z')
  assert.ok(restoreLessIdx > skyQuadIdx && alphaIdx > restoreLessIdx, 'LESS depthFunc is restored before translucent batches')
  assert.ok(invIdx > blitIdx, 'MSAA color+depth attachments are invalidated immediately after blit resolve')
  assert.deepEqual(invalidated[0], { target: gl.READ_FRAMEBUFFER, attachments: [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT] })
  backend.dispose()
})

test('createLowPolyRenderer falls back to Canvas 2D on WebGL 2 loss and promotes back on webglcontextrestored', async () => {
  const listeners = new Map<HTMLElement, Map<string, (ev: Event) => void>>()
  let glContextsCreated = 0
  let probeLoseCalls = 0
  const ctx2d = {
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {}
  }

  function makeMockCanvas(): HTMLCanvasElement {
    let lost = false
    const el = {
      width: 320,
      height: 180,
      clientWidth: 320,
      clientHeight: 180,
      getContext(type: string) {
        if (type === '2d') return ctx2d
        if (type === 'webgl2') {
          glContextsCreated++
          return {
            VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
            ARRAY_BUFFER: 5, STATIC_DRAW: 10, STREAM_DRAW: 11, DYNAMIC_DRAW: 12,
            FLOAT: 20, TRIANGLES: 21, DEPTH_TEST: 22, CULL_FACE: 23, BLEND: 24,
            COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, MAX_RENDERBUFFER_SIZE: 30, RENDERER: 31,
            SRC_ALPHA: 40, ONE_MINUS_SRC_ALPHA: 41, ONE: 42, ZERO: 0,
            createProgram: () => ({}),
            createShader: () => ({}),
            shaderSource() {},
            compileShader() {},
            getShaderParameter: () => true,
            attachShader() {},
            deleteShader() {},
            linkProgram() {},
            getProgramParameter: () => true,
            useProgram() {},
            enable() {},
            disable() {},
            clearDepth() {},
            clearColor() {},
            clear() {},
            viewport() {},
            depthMask() {},
            getUniformLocation: (_p: object, name: string) => name,
            uniform1i() {},
            uniform4fv() {},
            uniformMatrix4fv() {},
            getParameter: (p: number) => (p === 30 ? 4096 : 'MockGL'),
            getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext() { probeLoseCalls++; lost = true } } : null),
            isContextLost: () => lost,
            createVertexArray: () => ({}),
            bindVertexArray() {},
            deleteVertexArray() {},
            createBuffer: () => ({}),
            bindBuffer() {},
            deleteBuffer() {},
            enableVertexAttribArray() {},
            vertexAttribPointer() {},
            vertexAttribDivisor() {},
            bufferData() {},
            bufferSubData() {},
            drawArraysInstanced() {},
            deleteProgram() {},
            _setLost(v: boolean) { lost = v }
          }
        }
        return null
      },
      addEventListener(name: string, fn: (ev: Event) => void) {
        let map = listeners.get(el)
        if (!map) { map = new Map(); listeners.set(el, map) }
        map.set(name, fn)
      },
      removeEventListener(name: string) {
        listeners.get(el)?.delete(name)
      },
      cloneNode() {
        return makeMockCanvas()
      },
      replaceWith() {}
    } as unknown as HTMLCanvasElement
    Object.setPrototypeOf(el, HTMLCanvasElement.prototype)
    return el
  }

  // Ensure HTMLCanvasElement exists in Node test environment for instanceof check inside replaceCanvas()
  const hadGlobalCanvas = 'HTMLCanvasElement' in globalThis
  if (!hadGlobalCanvas) {
    class MockHTMLCanvasElement {}
    Object.defineProperty(globalThis, 'HTMLCanvasElement', { value: MockHTMLCanvasElement, configurable: true })
  }
  try {
    const initialCanvas = makeMockCanvas()
    const renderer = await createLowPolyRenderer(initialCanvas, { backend: 'webgl2' })
    assert.equal(renderer.name, 'WebGL 2')

    // Trigger transient WebGL context loss on initialCanvas
    let prevented = false
    listeners.get(initialCanvas)?.get('webglcontextlost')?.({ preventDefault() { prevented = true } } as unknown as Event)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(prevented, true, 'preventDefault called so browser can restore WebGL')
    assert.equal(renderer.name, 'Canvas 2D', 'immediately falls back to Canvas 2D with zero dead frames')

    // Browser restores GPU access -> renderer promotes back to WebGL 2!
    listeners.get(initialCanvas)?.get('webglcontextrestored')?.({} as unknown as Event)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(renderer.name, 'WebGL 2', 'automatically promotes back to WebGL 2 on webglcontextrestored')
    assert.equal(glContextsCreated, 2)
    assert.ok(probeLoseCalls >= 1, 'detached probe context slot is eagerly released on restoration')

    renderer.dispose()
  } finally {
    if (!hadGlobalCanvas) {
      Reflect.deleteProperty(globalThis, 'HTMLCanvasElement')
    }
  }
})

test('InstanceBatch.castsShadows filters pure-unlit batches from shadowCasters and groups casters by Mesh', () => {
  const preparer = createFramePreparer()
  const lighting = createLightingState({ shadows: { enabled: true, extent: 20 } })
  const cam = multiply(perspective(Math.PI / 3, 1.5, 0.5, 100), view([0, 10, 18], [0, 0, 0]))
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  const flames = instances(octahedron, 4)
  flames.add([0, 1, 0], [0.4, 0.6, 0.4], 0, [1, 0.7, 0.2], 0.96)
  assert.equal(flames.castsShadows, false, 'unlit > 0.65 batch casts no shadows')

  const boxA = instances(box, 1); boxA.add([-2, 1, 0], [1, 1, 1], 0, [1, 1, 1], 0)
  const octA = instances(octahedron, 1); octA.add([0, 1, 0], [1, 1, 1], 0, [1, 1, 1], 0.4)
  const boxB = instances(box, 1); boxB.add([2, 1, 0], [1, 1, 1], 0, [1, 1, 1], 0.65)
  assert.equal(boxB.castsShadows, true, 'unlit <= 0.65 casts shadows')

  const frame = preparer.prepare(cam, [flames, boxA, octA, boxB], lighting, true, stats)
  const casters = frame.shadowCasters!
  assert.equal(casters.length, 3, 'pure-unlit batch is excluded from shadowCasters')
  assert.equal(casters[0], boxA)
  assert.equal(casters[1], boxB, 'interleaved box batches are grouped together in shadowCasters')
  assert.equal(casters[2], octA)

  boxB.clear()
  assert.equal(boxB.castsShadows, false, 'clear() resets castsShadows to false')
})

test('zero-alloc renderRig, createAnimator, createParticles, and shader packUniforms preserve exact semantics', () => {
  // 1. Chained renderRig on a multi-root Rig does not self-alias root.position
  const multiRootRig = createRig([
    { id: 'rootA', pivot: [1, 0, 0], parts: [{ mesh: box, color: [1, 1, 1, 1] }] },
    { id: 'rootB', pivot: [0, 2, 0], parts: [{ mesh: box, color: [1, 1, 1, 1] }] }
  ])
  const pool = createMeshPool(8)
  const firstJoints = renderRig(multiRootRig, { position: [10, 20, 30] }, {}, pool)
  assert.deepEqual(firstJoints.rootA.position, [11, 20, 30])
  // Pass firstJoints.rootA.position directly back into a second renderRig on the SAME Rig!
  const secondJoints = renderRig(multiRootRig, { position: firstJoints.rootA.position }, {}, pool)
  assert.deepEqual(secondJoints.rootA.position, [12, 20, 30])
  assert.deepEqual(secondJoints.rootB.position, [11, 22, 30], 'rootB reads uncorrupted rootPos copy')

  // 2. createAnimator cross-fade + additive + stale-key cleanup matches standalone sampleClip + blendPoses
  const clips: Record<'a' | 'b', AnimationClip> = {
    a: { duration: 1, tracks: { torso: [{ t: 0, rotation: [0.2, 0, 0] }, { t: 1, rotation: [0.6, 0, 0] }], extra: [{ t: 0, position: [1, 2, 3] }] } },
    b: { duration: 1, tracks: { torso: [{ t: 0, rotation: [-0.4, 0, 0] }, { t: 1, rotation: [0, 0, 0] }] } }
  }
  const anim = createAnimator(clips, 'a')
  anim.step(0.25)
  anim.play('b', 0.5)
  anim.step(0.25) // halfway through fade
  const add = { head: { rotation: [0.1, 0.2, 0.3] as const } }
  const fastPose = anim.evaluate(add)
  const refAlpha = 0.5 * 0.5 * (3 - 2 * 0.5)
  const refPose = blendPoses(sampleClip(clips.a, 0.5), sampleClip(clips.b, 0.25), refAlpha, add)
  assert.ok(Math.abs((fastPose.torso.rotation?.[0] ?? 0) - (refPose.torso.rotation?.[0] ?? 0)) < 1e-6)
  assert.deepEqual(fastPose.head.rotation, [0.1, 0.2, 0.3])
  assert.ok(fastPose.extra.position, 'outgoing clip joint present during fade')

  anim.step(0.5) // fade complete, evaluate without additive
  const settled = anim.evaluate()
  assert.equal(settled.head, undefined, 'stale additive joint cleared on subsequent evaluate()')
  assert.equal(settled.extra, undefined, 'outgoing-only joint cleared once cross-fade finishes')

  // 3. createParticles ring eviction + swap-pop + clear recycling
  const pts = createParticles(2)
  pts.spawn({ mesh: box, position: [1, 0, 0], scale: [1, 1, 1], color: [1, 1, 1, 1], life: 0.2 })
  pts.spawn({ mesh: box, position: [2, 0, 0], scale: [1, 1, 1], color: [1, 1, 1, 1], life: 1.0 })
  pts.spawn({ mesh: box, position: [3, 0, 0], scale: [1, 1, 1], color: [1, 1, 1, 1], life: 0.2 }) // evicts slot 0
  assert.equal(pts.count, 2)
  pts.step(0.25) // expires the 0.2s particle, keeps the 1.0s particle
  assert.equal(pts.count, 1)
  pts.clear()
  assert.equal(pts.count, 0)

  // 4. ProceduralShader.packUniforms resets sunDir default when omitted after being passed, and applyGlShaderUniforms skips redundant uploads
  const sh = createShader({
    source: `#version 300 es\nprecision highp float;\nuniform vec2 uResolution;\nuniform float uTime;\nuniform vec3 uSunDir;\nuniform float uCustom;\nout vec4 c;\nvoid main(){ c = vec4(uSunDir * uCustom, 1.0); }`,
    uniforms: { uCustom: 0.5 }
  })
  const pCustom = sh.packUniforms(100, 100, 1, [0, 1, 0])
  assert.equal(pCustom[5], 1)
  const pReset = sh.packUniforms(100, 100, 2)
  assert.ok(Math.abs(pReset[4] - -0.48) < 1e-5 && Math.abs(pReset[5] - 0.8) < 1e-5, 'omitted sunDir restores default')

  let resUploads = 0
  let customUploads = 0
  let timeUploads = 0
  const mockProg = {} as unknown as WebGLProgram
  const mockGl = {
    getUniformLocation: (_p: object, name: string) => name,
    uniform2f(_loc: unknown) { if (_loc === 'uResolution') resUploads++ },
    uniform1f(_loc: unknown) { if (_loc === 'uTime') timeUploads++; if (_loc === 'uCustom') customUploads++ },
    uniform3f() {}
  } as unknown as WebGL2RenderingContext
  applyGlShaderUniforms(mockGl, mockProg, sh, 320, 180, 0.1)
  applyGlShaderUniforms(mockGl, mockProg, sh, 320, 180, 0.2)
  assert.equal(resUploads, 1, 'uResolution uploaded once when size unchanged')
  assert.equal(customUploads, 1, 'custom uniforms uploaded once when uniformRevision unchanged')
  assert.equal(timeUploads, 2, 'uTime uploaded each frame when time advances')
})

test('Canvas 2D 1D strip subdivision preserves baked vertex-color gradients on tall pillars', () => {
  const fills: string[] = []
  const ctx = {
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { fills.push(this.fillStyle) }
  }
  const canvas = { width: 320, height: 320, getContext: () => ctx } as unknown as HTMLCanvasElement
  const backend = canvasMeshes(canvas, createLightingState({ ambient: 1 }))
  const cam = multiply(perspective(Math.PI / 3, 1, 0.5, 80), view([0, 6, 18], [0, 6, 0]))
  // Tall pillar with dark base [0.1,0.1,0.1] (vy < 0) and bright top [1,1,1] (vy > 0) triggers subMode === 1 (1D 4-strip subdivision)
  const vCols = new Float32Array(box.vertexCount * 3)
  for (let v = 0; v < box.vertexCount; v++) {
    const shade = box.data[v * 6 + 1] > 0 ? 1 : 0.1
    vCols[v * 3] = shade; vCols[v * 3 + 1] = shade; vCols[v * 3 + 2] = shade
  }
  const gradBox = { ...box, colors: vCols }
  const pillar = instances(gradBox, 1)
  pillar.add([0, 6, 0], [2, 12, 2], 0, [1, 1, 1], 1)
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  backend.draw(cam, [0, 0, 0, 1], [pillar], stats)
  // Front 1D-subdivided face strips must produce multiple distinct brightness steps rather than 1 flat average!
  const uniqueShades = new Set(fills.slice(1))
  assert.ok(uniqueShades.size >= 4, `expected >= 4 interpolated gradient shades across 1D strips, got ${uniqueShades.size}`)
  backend.dispose()
})
