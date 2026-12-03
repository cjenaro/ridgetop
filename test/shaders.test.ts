import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bakeShaderPixels,
  box,
  color,
  createEmissiveBloomShader,
  createLowPolyRenderer,
  createShader,
  EMISSIVE_BLOOM_GLSL,
  instances,
  multiply,
  orthographic,
  view
} from '../packages/ridgetop/framework/index.ts'
import { glMeshes } from '../packages/ridgetop/framework/mesh-gl.ts'
import { gpuMeshes } from '../packages/ridgetop/framework/mesh-gpu.ts'
import { canvasMeshes } from '../packages/ridgetop/framework/mesh-canvas.ts'
import { packLighting } from '../packages/ridgetop/framework/renderer.ts'

const SIMPLE_SKY_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSkyTop;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float wave = 0.5 + 0.5 * sin(uv.x * 6.2831 + uTime * uSpeed);
  vec3 col = mix(vec3(0.08, 0.12, 0.2), uSkyTop, clamp(uv.y + wave * 0.1, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}
`

const SIMPLE_POST_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
uniform float uGain;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec4 c = texture(uScene, uv);
  fragColor = vec4(c.rgb * uGain, c.a);
}
`

function makeCamera() {
  return multiply(orthographic(10, 10, 1, 100), view([0, 5, 10], [0, 0, 0]))
}

function createMockWebGPUWithShaders() {
  const shaders: string[] = []
  const draws: { vertexCount: number; instanceCount: number; pipeline: string }[] = []
  const createdTextures: { width: number; height: number; destroyed: boolean }[] = []
  const createdBuffers: { size: number; destroyed: boolean }[] = []

  let pipeId = 0
  const fakeDevice = {
    lost: new Promise(() => {}),
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 1024 * 1024 },
    createShaderModule: ({ code }: { code: string }) => { shaders.push(code); return { code } },
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createSampler: () => ({ id: Symbol('sampler') }),
    createRenderPipeline: (desc: { fragment?: { entryPoint: string } }) => ({
      name: `${desc.fragment?.entryPoint ?? 'pipe'}_${++pipeId}`,
      getBindGroupLayout: () => ({})
    }),
    createRenderPipelineAsync: async (desc: { fragment?: { entryPoint: string } }) => ({
      name: `${desc.fragment?.entryPoint ?? 'pipe'}_${++pipeId}`,
      getBindGroupLayout: () => ({})
    }),
    createBuffer: ({ size }: { size: number }) => {
      const rec = { size, destroyed: false }
      createdBuffers.push(rec)
      return {
        size,
        getMappedRange: () => new ArrayBuffer(size),
        unmap() {},
        destroy() { rec.destroyed = true }
      }
    },
    createBindGroup: () => ({}),
    createTexture: ({ size: [w, h] }: { size: [number, number] }) => {
      const rec = { width: w, height: h, destroyed: false }
      createdTextures.push(rec)
      return { width: w, height: h, createView: () => ({}), destroy() { rec.destroyed = true } }
    },
    createCommandEncoder: () => ({
      beginRenderPass: () => {
        let activePipeline = ''
        return {
          setPipeline(pipe: { name: string }) { activePipeline = pipe.name },
          setBindGroup() {},
          setVertexBuffer() {},
          draw(vertexCount: number, instanceCount: number) {
            draws.push({ vertexCount, instanceCount, pipeline: activePipeline })
          },
          end() {}
        }
      },
      finish: () => ({})
    }),
    queue: {
      writeBuffer() {},
      submit() {}
    },
    destroy() {}
  }

  const fakeContext = {
    configure() {},
    unconfigure() {},
    getCurrentTexture: () => ({ createView: () => ({}) })
  }
  const fakeCanvas = {
    width: 320,
    height: 180,
    clientWidth: 320,
    clientHeight: 180,
    getContext: (kind: string) => kind === 'webgpu' ? fakeContext : null
  } as unknown as HTMLCanvasElement

  const prevNavigator = globalThis.navigator
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      gpu: {
        getPreferredCanvasFormat: () => 'bgra8unorm',
        requestAdapter: async () => ({
          requestDevice: async () => fakeDevice
        })
      }
    }
  })
  // Ensure WebGPU usage globals exist in Node
  const g = globalThis as Record<string, unknown>
  const prevBufUsage = g.GPUBufferUsage
  const prevTexUsage = g.GPUTextureUsage
  g.GPUBufferUsage = { VERTEX: 32, UNIFORM: 64, COPY_DST: 8 }
  g.GPUTextureUsage = { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 }

  return {
    fakeCanvas,
    shaders,
    draws,
    createdTextures,
    createdBuffers,
    restore() {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator })
      g.GPUBufferUsage = prevBufUsage
      g.GPUTextureUsage = prevTexUsage
    }
  }
}

function createMockWebGL2() {
  const compiledSources: string[] = []
  const drawArraysCalls: { mode: number; first: number; count: number }[] = []
  const drawInstancedCalls: { count: number; instances: number }[] = []
  const viewports: [number, number, number, number][] = []
  const uniformCalls: { name: string; args: number[] }[] = []
  let deletedPrograms = 0

  const gl = {
    VERTEX_SHADER: 0x8B31,
    FRAGMENT_SHADER: 0x8B30,
    COMPILE_STATUS: 0x8B81,
    LINK_STATUS: 0x8B82,
    TRIANGLES: 4,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88E4,
    DYNAMIC_DRAW: 0x88E8,
    FLOAT: 0x1406,
    DEPTH_TEST: 0x0B71,
    CULL_FACE: 0x0B44,
    BLEND: 0x0BE2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    TEXTURE0: 0x84C0,
    TEXTURE_2D: 0x0DE1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812F,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    FRAMEBUFFER: 0x8D40,
    COLOR_ATTACHMENT0: 0x8CE0,
    RENDERBUFFER: 0x8D41,
    DEPTH_COMPONENT24: 0x81A6,
    DEPTH_ATTACHMENT: 0x8D00,
    MAX_RENDERBUFFER_SIZE: 0x84E8,
    RENDERER: 0x1F01,
    createProgram: () => ({ id: Symbol('prog') }),
    deleteProgram: () => { deletedPrograms++ },
    createShader: () => ({}),
    deleteShader() {},
    shaderSource: (_sh: unknown, src: string) => { compiledSources.push(src) },
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    useProgram() {},
    getUniformLocation: (_prog: unknown, name: string) => ({ name }),
    uniform1i: (loc: { name: string }, v: number) => { uniformCalls.push({ name: loc.name, args: [v] }) },
    uniform1f: (loc: { name: string }, v: number) => { uniformCalls.push({ name: loc.name, args: [v] }) },
    uniform2f: (loc: { name: string }, a: number, b: number) => { uniformCalls.push({ name: loc.name, args: [a, b] }) },
    uniform3f: (loc: { name: string }, a: number, b: number, c: number) => { uniformCalls.push({ name: loc.name, args: [a, b, c] }) },
    uniform4f: (loc: { name: string }, a: number, b: number, c: number, d: number) => { uniformCalls.push({ name: loc.name, args: [a, b, c, d] }) },
    uniform4fv() {},
    uniformMatrix4fv() {},
    createBuffer: () => ({}),
    deleteBuffer() {},
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    createVertexArray: () => ({}),
    deleteVertexArray() {},
    bindVertexArray() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    vertexAttribDivisor() {},
    createTexture: () => ({}),
    deleteTexture() {},
    activeTexture() {},
    bindTexture() {},
    texImage2D() {},
    texParameteri() {},
    createFramebuffer: () => ({}),
    deleteFramebuffer() {},
    bindFramebuffer() {},
    framebufferTexture2D() {},
    createRenderbuffer: () => ({}),
    deleteRenderbuffer() {},
    bindRenderbuffer() {},
    renderbufferStorage() {},
    framebufferRenderbuffer() {},
    viewport: (x: number, y: number, w: number, h: number) => { viewports.push([x, y, w, h]) },
    enable() {},
    disable() {},
    depthMask() {},
    blendFunc() {},
    clearColor() {},
    clear() {},
    drawArrays: (mode: number, first: number, count: number) => { drawArraysCalls.push({ mode, first, count }) },
    drawArraysInstanced: (_mode: number, _first: number, count: number, inst: number) => { drawInstancedCalls.push({ count, instances: inst }) },
    readPixels: (_x: number, _y: number, w: number, h: number, _fmt: number, _type: number, out: Uint8Array) => {
      // Write a recognizable bottom-to-top gradient so Y-flip is verified
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          out[i] = x * 10
          out[i + 1] = y * 50
          out[i + 2] = 128
          out[i + 3] = 255
        }
      }
    },
    getExtension: () => null,
    getParameter: (p: number) => p === 0x84E8 ? 4096 : 'Mock WebGL 2'
  }

  const fakeCanvas = {
    width: 320,
    height: 180,
    clientWidth: 320,
    clientHeight: 180,
    addEventListener() {},
    removeEventListener() {},
    getContext: (kind: string) => kind === 'webgl2' ? gl : null
  } as unknown as HTMLCanvasElement

  return {
    gl,
    fakeCanvas,
    compiledSources,
    drawArraysCalls,
    drawInstancedCalls,
    viewports,
    uniformCalls,
    get deletedPrograms() { return deletedPrograms }
  }
}

test('createShader validates options, caches compilations, and packs uniforms without reallocating', () => {
  assert.throws(() => createShader({}), RangeError)
  assert.throws(() => createShader({ source: SIMPLE_SKY_GLSL, resolutionScale: 0.01 }), RangeError)
  assert.throws(() => createShader({ source: SIMPLE_SKY_GLSL, fps: -5 }), RangeError)

  const shader = createShader({
    source: SIMPLE_SKY_GLSL,
    uniforms: { uSpeed: 2.5, uSkyTop: [0.2, 0.5, 0.9] },
    resolutionScale: 0.5,
    fps: 30,
    label: 'sky-test'
  })

  assert.equal(shader.label, 'sky-test')
  assert.equal(shader.resolutionScale, 0.5)
  assert.equal(shader.fps, 30)
  assert.equal(shader.getUniform('uSpeed'), 2.5)
  assert.deepEqual(shader.getUniform('uSkyTop'), [0.2, 0.5, 0.9])

  const bufA = shader.packUniforms(640, 360, 1.25, [0, 1, 0])
  const bufB = shader.packUniforms(640, 360, 2.5, [0, 1, 0])
  assert.equal(bufA, bufB, 'packUniforms reuses the same Float32Array (zero allocation)')
  assert.equal(bufB[0], 640)
  assert.equal(bufB[1], 360)
  assert.equal(bufB[2], 2.5)
  assert.equal(bufB[16], 2.5, 'custom float uSpeed packed at header+0')
  assert.ok(Math.abs(bufB[20] - 0.2) < 1e-6 && Math.abs(bufB[21] - 0.5) < 1e-6 && Math.abs(bufB[22] - 0.9) < 1e-6)

  const revBefore = shader.uniformRevision
  shader.setUniform('uSpeed', 4.0)
  assert.ok(shader.uniformRevision > revBefore)
  assert.equal(shader.packUniforms(640, 360, 2.5)[16], 4.0)

  assert.throws(() => shader.setUniform('uSkyTop', 1.0), RangeError, 'rejects scalar for vec3 uniform')
  const copy = shader.getUniform('uSkyTop')
  assert.ok(Array.isArray(copy))
  copy[0] = 999
  assert.deepEqual(shader.getUniform('uSkyTop'), [0.2, 0.5, 0.9], 'getUniform returns defensive copy')

  // Compile cache returns identical object on repeated calls
  const w1 = shader.compile('wgsl')
  const w2 = shader.compile('wgsl')
  assert.equal(w1, w2)
  shader.dispose()
  assert.equal(shader.disposed, true)
})

test('WebGL 2 backend renders backdrop (direct + scaled/throttled) and post-process chain cleanly', () => {
  const mock = createMockWebGL2()
  const backend = glMeshes(mock.fakeCanvas, packLighting())
  assert.ok(backend)

  const batch = instances(box, 4)
  batch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1])
  const cam = makeCamera()
  const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

  // 1. Direct full-res backdrop
  const sky = createShader({ source: SIMPLE_SKY_GLSL, uniforms: { uSpeed: 1, uSkyTop: [0.3, 0.6, 0.9] } })
  backend.setBackdrop!(sky)
  backend.draw(cam, [0, 0, 0, 1], [batch], stats)
  assert.equal(mock.drawArraysCalls.length, 1, 'draws fullscreen triangle for backdrop')
  assert.equal(mock.drawArraysCalls[0].count, 3)
  assert.equal(mock.drawInstancedCalls.length, 1, 'draws 3D instanced batch after backdrop')

  // 2. Half-res + render-once (fps: 0) backdrop
  const cachedSky = createShader({ source: SIMPLE_SKY_GLSL, resolutionScale: 0.5, fps: 0 })
  backend.setBackdrop!(cachedSky)
  mock.drawArraysCalls.length = 0
  mock.viewports.length = 0
  backend.draw(cam, [0, 0, 0, 1], [batch], stats)
  // First frame: 1 render to 160x90 FBO + 1 blit to 320x180 screen
  assert.equal(mock.drawArraysCalls.length, 2)
  assert.ok(mock.viewports.some(([, , w, h]) => w === 160 && h === 90), 'renders scaled backdrop at 50% resolution')
  mock.drawArraysCalls.length = 0
  // Second frame with fps: 0 only blits cached texture (1 drawArrays call, no shader re-render)
  backend.draw(cam, [0, 0, 0, 1], [batch], stats)
  assert.equal(mock.drawArraysCalls.length, 1, 'fps: 0 reuses cached backdrop texture on subsequent frames')

  // 3. Post-processing pass
  const post = createShader({ source: SIMPLE_POST_GLSL, mode: 'post', uniforms: { uGain: 1.2 } })
  backend.setBackdrop!(null)
  backend.setPostProcess!([post])
  mock.drawArraysCalls.length = 0
  backend.draw(cam, [0, 0, 0, 1], [batch], stats)
  assert.equal(mock.drawArraysCalls.length, 1, 'runs post-process fullscreen pass')

  backend.dispose()
  assert.ok(mock.deletedPrograms >= 3, 'cleans up cached shader programs on dispose')
})

test('WebGPU backend compiles WGSL backdrop & post-process passes and cleans up GPU buffers on dispose', async () => {
  const mock = createMockWebGPUWithShaders()
  try {
    const backend = await gpuMeshes(mock.fakeCanvas, packLighting())
    assert.ok(backend)
    const batch = instances(box, 2)
    batch.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1])
    const cam = makeCamera()
    const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

    const sky = createShader({ source: SIMPLE_SKY_GLSL, uniforms: { uSpeed: 1, uSkyTop: [0.4, 0.7, 1.0] } })
    const post = createShader({ source: SIMPLE_POST_GLSL, mode: 'post', uniforms: { uGain: 1.1 } })
    backend.setBackdrop!(sky)
    backend.setPostProcess!([post])
    backend.draw(cam, [0, 0, 0, 1], [batch], stats)

    // Expect WGSL compiled for 3D shader + sky + post
    assert.ok(mock.shaders.some(code => code.includes('uSkyTop: vec4f')), 'transpiles backdrop GLSL to WGSL')
    assert.ok(mock.shaders.some(code => code.includes('rt_sceneTex')), 'transpiles post-process GLSL to WGSL')
    // Expect backdrop draw (3 verts), 3D box draw (36 verts), post draw (3 verts)
    const triDraws = mock.draws.filter(d => d.vertexCount === 3 && d.instanceCount === 1)
    assert.equal(triDraws.length, 2, 'draws backdrop and post-process fullscreen triangles')
    assert.ok(mock.draws.some(d => d.vertexCount === box.vertexCount && d.instanceCount === 1))

    // Verify disposed post shader triggers fallback passthrough blit instead of blank screen
    post.dispose()
    mock.draws.length = 0
    backend.draw(cam, [0, 0, 0, 1], [batch], stats)
    assert.ok(mock.shaders.some(code => code.includes('in.uv')), 'BLIT_WGSL uses interpolated vUv')
    assert.equal(mock.draws.filter(d => d.vertexCount === 3).length, 2, 'blits fallback passthrough when post shader is disposed')

    backend.dispose()
    assert.ok(mock.createdBuffers.every(b => b.destroyed), 'destroys all GPU buffers on dispose')
    assert.ok(mock.createdTextures.every(t => t.destroyed), 'destroys all GPU textures on dispose')
  } finally {
    mock.restore()
  }
})

test('Canvas 2D backend falls back cleanly to fallbackColor when WebGL 2 is unavailable', async () => {
  const fills: string[] = []
  const fakeCtx = {
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    clearRect() {},
    fillRect() { fills.push(this.fillStyle) },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {}
  }
  const fakeCanvas = {
    width: 160,
    height: 90,
    clientWidth: 160,
    clientHeight: 90,
    getContext: (kind: string) => kind === '2d' ? fakeCtx : null
  } as unknown as HTMLCanvasElement

  const renderer = await createLowPolyRenderer(fakeCanvas, { backend: 'canvas' })
  const sky = createShader({
    source: SIMPLE_SKY_GLSL,
    fallbackColor: color('#224466')
  })
  renderer.setBackdrop(sky)
  renderer.setPostProcess(createShader({ source: SIMPLE_POST_GLSL, mode: 'post' }))
  renderer.render(makeCamera(), [], color('#000000'))
  assert.equal(fills[0], 'rgb(34,68,102)', 'uses shader fallbackColor on Canvas 2D without WebGL 2')
  renderer.dispose()
})

test('bakeShaderPixels renders multi-frame horizontal sprite strip with Y-flip and manifest', () => {
  const mock = createMockWebGL2()
  const g = globalThis as Record<string, unknown>
  const prevOffscreen = g.OffscreenCanvas
  g.OffscreenCanvas = class MockOffscreenCanvas {
    width: number
    height: number
    constructor(w: number, h: number) { this.width = w; this.height = h }
    getContext(kind: string) { return kind === 'webgl2' ? mock.gl : null }
  }
  try {
    const sky = createShader({ source: SIMPLE_SKY_GLSL, uniforms: { uSpeed: 1, uSkyTop: [0.5, 0.7, 0.9] } })
    const baked = bakeShaderPixels(sky, { width: 4, height: 3, frames: 2, fps: 10, clipName: 'clouds' })
    assert.equal(baked.width, 8)
    assert.equal(baked.height, 3)
    assert.equal(baked.pixels.length, 8 * 3 * 4)
    assert.deepEqual(baked.manifest.clips.clouds, { column: 0, row: 0, frames: 2, frameMs: 100 })
    assert.equal(mock.drawArraysCalls.length, 2, 'renders once per frame')
    // Verify Y-flip: row 0 in output came from WebGL row (height - 1) = 2 -> green = 2 * 50 = 100
    assert.equal(baked.pixels[1], 100)
    // Verify uTime stepped from 0.0 to 0.1
    const timeCalls = mock.uniformCalls.filter(c => c.name === 'uTime').map(c => c.args[0])
    assert.equal(timeCalls.length, 2)
    assert.ok(Math.abs(timeCalls[0] - 0) < 1e-6)
    assert.ok(Math.abs(timeCalls[1] - 0.1) < 1e-6)
  } finally {
    g.OffscreenCanvas = prevOffscreen
  }
})

test('createEmissiveBloomShader validates options, transpiles to GLSL/WGSL/gdshader, and runs on WebGPU & WebGL 2', async () => {
  assert.ok(EMISSIVE_BLOOM_GLSL.includes('rtBloomExtract'))
  assert.throws(() => createEmissiveBloomShader({ threshold: -0.1 }), RangeError)
  assert.throws(() => createEmissiveBloomShader({ knee: 2 }), RangeError)
  assert.throws(() => createEmissiveBloomShader({ intensity: NaN }), RangeError)
  assert.throws(() => createEmissiveBloomShader({ radius: 0.1 }), RangeError)
  assert.throws(() => createEmissiveBloomShader({ tint: [-1, 1, 1] }), RangeError)

  const bloom = createEmissiveBloomShader({
    threshold: 0.8,
    knee: 0.15,
    intensity: 0.45,
    radius: 2.5,
    tint: [1.0, 0.96, 0.9]
  })
  assert.equal(bloom.mode, 'post')
  assert.equal(bloom.label, 'emissive-bloom')
  assert.equal(bloom.reflection.usesScene, true)
  assert.equal(bloom.getUniform('uThreshold'), 0.8)
  assert.equal(bloom.getUniform('uKnee'), 0.15)
  assert.equal(bloom.getUniform('uIntensity'), 0.45)
  assert.equal(bloom.getUniform('uRadius'), 2.5)
  assert.deepEqual(bloom.getUniform('uTint'), [1.0, 0.96, 0.9])

  // Transpile to all 3 targets cleanly
  const glsl = bloom.compile('glsl')
  const wgsl = bloom.compile('wgsl')
  const gd = bloom.compile('gdshader')
  assert.ok(glsl.fragment.includes('rtBloomExtract'))
  assert.ok(wgsl.code.includes('rt_sample_scene'))
  assert.ok(wgsl.code.includes('smoothstep'))
  assert.ok(gd.code.includes('hint_screen_texture'))

  // WebGL 2 execution: zero post-pass overhead when unset, 1 extra fullscreen draw when attached
  const glMock = createMockWebGL2()
  const glCanvas = {
    width: 320,
    height: 180,
    getContext: (kind: string) => kind === 'webgl2' ? glMock.gl : null,
    addEventListener() {},
    removeEventListener() {}
  } as unknown as HTMLCanvasElement
  const glBackend = glMeshes(glCanvas, packLighting())!
  const b = instances(box, 1)
  b.add([0, 0, 0], [1, 1, 1], 0, [1, 1, 1, 1], 1)
  const cam = makeCamera()
  const statsOff = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  glBackend.draw(cam, [0, 0, 0, 1], [b], statsOff)
  assert.equal(glMock.drawArraysCalls.length, 0, 'zero post-process fullscreen draws when bloom is not attached')

  glBackend.setPostProcess!([bloom])
  const statsOn = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  glBackend.draw(cam, [0, 0, 0, 1], [b], statsOn)
  assert.equal(glMock.drawArraysCalls.length, 1, 'emissive bloom runs 1 fullscreen post pass on WebGL 2')
  assert.equal(statsOn.drawCalls, statsOff.drawCalls + 1)
  assert.ok(glMock.uniformCalls.some(c => c.name === 'uThreshold' && Math.abs(c.args[0] - 0.8) < 1e-6))
  assert.ok(glMock.uniformCalls.some(c => c.name === 'uIntensity' && Math.abs(c.args[0] - 0.45) < 1e-6))
  glBackend.dispose()

  // WebGPU execution
  const gpuMock = createMockWebGPUWithShaders()
  try {
    const gpuBackend = (await gpuMeshes(gpuMock.fakeCanvas, packLighting()))!
    const gStatsOff = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
    gpuBackend.draw(cam, [0, 0, 0, 1], [b], gStatsOff)
    const drawsBefore = gpuMock.draws.length

    gpuBackend.setPostProcess!([bloom])
    const gStatsOn = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
    gpuBackend.draw(cam, [0, 0, 0, 1], [b], gStatsOn)
    assert.equal(gStatsOn.drawCalls, gStatsOff.drawCalls + 1, 'emissive bloom adds 1 post draw on WebGPU')
    assert.ok(gpuMock.draws.length > drawsBefore)
    assert.ok(gpuMock.shaders.some(code => code.includes('rtBloomExtract')), 'WGSL emissive bloom shader compiled')
    gpuBackend.dispose()
  } finally {
    gpuMock.restore()
  }
  bloom.dispose()
})
