import assert from 'node:assert/strict'
import test from 'node:test'
import { transpileGlslShader } from '../packages/ridgetop/framework/glsl-transpile.ts'
import { createShader } from '../packages/ridgetop/framework/shaders.ts'
import { gpuMeshes } from '../packages/ridgetop/framework/mesh-gpu.ts'
import { packLighting } from '../packages/ridgetop/framework/renderer.ts'
import { multiply, orthographic, view } from '../packages/ridgetop/framework/geometry.ts'
import { isTestingActive, setTestingActive } from '../packages/ridgetop/framework/testing-runtime.ts'
import { boxNode, column, createCanvasUi, overlay } from '../packages/ridgetop/framework/ui.ts'
import type { LayoutNode } from '../packages/ridgetop/framework/ui.ts'

function createStrictMockWebGPU() {
  const bindGroupEntries: number[][] = []
  const draws: { vertexCount: number; instanceCount: number; pipeline: string }[] = []
  let pipeId = 0

  const fakeDevice = {
    lost: new Promise(() => {}),
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 1024 * 1024 },
    createShaderModule: ({ code }: { code: string }) => ({ code }),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createSampler: () => ({ id: Symbol('sampler') }),
    createRenderPipeline: (desc: { vertex?: { module?: { code?: string } }; fragment?: { entryPoint: string } }) => {
      const code = desc.vertex?.module?.code ?? ''
      const expectedBindings = code.includes('@binding(1)') ? 3 : 1
      return {
        name: `${desc.fragment?.entryPoint ?? 'pipe'}_${++pipeId}`,
        getBindGroupLayout: () => ({ expectedBindings })
      }
    },
    createRenderPipelineAsync: async (desc: { vertex?: { module?: { code?: string } }; fragment?: { entryPoint: string } }) => {
      const code = desc.vertex?.module?.code ?? ''
      const expectedBindings = desc.fragment && code.includes('@binding(1)') ? 3 : 1
      return {
        name: `${desc.fragment?.entryPoint ?? 'pipe'}_${++pipeId}`,
        getBindGroupLayout: () => ({ expectedBindings })
      }
    },
    createBuffer: ({ size }: { size: number }) => ({
      size,
      getMappedRange: () => new ArrayBuffer(size),
      unmap() {},
      destroy() {}
    }),
    createBindGroup: (desc: { layout: { expectedBindings?: number }; entries: { binding: number }[] }) => {
      if (desc.layout?.expectedBindings !== undefined && desc.entries.length !== desc.layout.expectedBindings) {
        throw new Error(`BindGroup mismatch: got ${desc.entries.length} entries, expected ${desc.layout.expectedBindings}`)
      }
      bindGroupEntries.push(desc.entries.map(e => e.binding))
      return {}
    },
    createTexture: ({ size: [w, h] }: { size: [number, number] }) => ({
      width: w,
      height: h,
      createView: () => ({}),
      destroy() {}
    }),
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
    queue: { writeBuffer() {}, submit() {} },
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
    getContext: (kind: string) => (kind === 'webgpu' ? fakeContext : null)
  } as unknown as HTMLCanvasElement

  const prevGpu = Object.getOwnPropertyDescriptor(globalThis.navigator, 'gpu')
  const prevBufUsage = Object.getOwnPropertyDescriptor(globalThis, 'GPUBufferUsage')
  const prevTexUsage = Object.getOwnPropertyDescriptor(globalThis, 'GPUTextureUsage')
  Object.defineProperty(globalThis, 'GPUBufferUsage', {
    configurable: true,
    value: { UNIFORM: 64, VERTEX: 32, COPY_DST: 8 }
  })
  Object.defineProperty(globalThis, 'GPUTextureUsage', {
    configurable: true,
    value: { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 }
  })
  Object.defineProperty(globalThis.navigator, 'gpu', {
    configurable: true,
    value: {
      requestAdapter: async () => ({
        requestDevice: async () => fakeDevice
      }),
      getPreferredCanvasFormat: () => 'bgra8unorm'
    }
  })

  return {
    canvas: fakeCanvas,
    bindGroupEntries,
    draws,
    restore() {
      if (prevGpu) Object.defineProperty(globalThis.navigator, 'gpu', prevGpu)
      else Reflect.deleteProperty(globalThis.navigator, 'gpu')
      if (prevBufUsage) Object.defineProperty(globalThis, 'GPUBufferUsage', prevBufUsage)
      else Reflect.deleteProperty(globalThis, 'GPUBufferUsage')
      if (prevTexUsage) Object.defineProperty(globalThis, 'GPUTextureUsage', prevTexUsage)
      else Reflect.deleteProperty(globalThis, 'GPUTextureUsage')
    }
  }
}

test('WebGPU post shader without uScene sampling and backdrop shader declaring uScene match bind group layouts', async () => {
  const mock = createStrictMockWebGPU()
  try {
    const backend = await gpuMeshes(mock.canvas, packLighting())
    assert.ok(backend, 'expected mock WebGPU backend')
    const cam = multiply(orthographic(10, 10, 1, 100), view([0, 5, 10], [0, 0, 0]))
    const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }

    // 1. Post shader that does NOT call texture(uScene, ...)
    const overlayPost = createShader({
      mode: 'post',
      source: `#version 300 es
        precision highp float;
        uniform vec2 uResolution;
        out vec4 fragColor;
        void main() {
          vec2 uv = gl_FragCoord.xy / uResolution;
          fragColor = vec4(uv, 0.0, 1.0);
        }`
    })
    assert.equal(overlayPost.compile('wgsl').code.includes('@binding(1)'), false)

    // 2. Backdrop shader that declares uniform sampler2D uScene but never calls texture(uScene, ...)
    const backdropWithUnusedScene = createShader({
      mode: 'backdrop',
      source: `#version 300 es
        precision highp float;
        uniform vec2 uResolution;
        uniform sampler2D uScene;
        out vec4 fragColor;
        void main() {
          vec2 uv = gl_FragCoord.xy / uResolution;
          fragColor = vec4(0.1, uv.y, 0.3, 1.0);
        }`
    })
    assert.equal(backdropWithUnusedScene.compile('wgsl').code.includes('@binding(1)'), false)

    backend.setBackdrop?.(backdropWithUnusedScene)
    backend.setPostProcess?.([overlayPost])
    backend.draw(cam, [0, 0, 0, 1], [], stats)

    // Both backdrop and post pass must draw without bind-group validation error
    const fsDraws = mock.draws.filter(d => d.pipeline.startsWith('fsMain_'))
    assert.equal(fsDraws.length, 2, `expected 2 fullscreen draws (backdrop + post), got ${fsDraws.length}`)

    // 3. Post shader that DOES sample uScene still binds [0, 1, 2]
    const samplingPost = createShader({
      mode: 'post',
      source: `#version 300 es
        precision highp float;
        uniform vec2 uResolution;
        uniform sampler2D uScene;
        out vec4 fragColor;
        void main() {
          vec2 uv = gl_FragCoord.xy / uResolution;
          fragColor = texture(uScene, uv);
        }`
    })
    assert.equal(samplingPost.compile('wgsl').code.includes('@binding(1)'), true)
    mock.bindGroupEntries.length = 0
    backend.setBackdrop?.(null)
    backend.setPostProcess?.([samplingPost])
    backend.draw(cam, [0, 0, 0, 1], [], stats)
    assert.ok(
      mock.bindGroupEntries.some(b => b.length === 3 && b[0] === 0 && b[1] === 1 && b[2] === 2),
      'expected scene-sampling post pass to bind entries [0, 1, 2]'
    )

    backend.dispose()
  } finally {
    mock.restore()
  }
})

test('WGSL transpiler handles swizzle compound matrix-multiply assignment (p.xz *= rot(a))', () => {
  const glsl = `#version 300 es
    precision highp float;
    uniform vec2 uResolution;
    uniform float uTime;
    out vec4 fragColor;
    mat2 rot(float a) {
      float c = cos(a), s = sin(a);
      return mat2(c, -s, s, c);
    }
    void main() {
      vec3 p = vec3(gl_FragCoord.xy / uResolution, 1.0);
      p.xz *= rot(uTime);
      p.xy *= mat2(1.0, 0.0, 0.0, 1.0);
      fragColor = vec4(p, 1.0);
    }`
  const { code } = transpileGlslShader(glsl, 'wgsl')
  assert.match(code, /let rt_sw_\d+ = \(p\.xz \* rot\(rt_u\.uTime\)\);/)
  assert.match(code, /p\.x = rt_sw_\d+\.x;/)
  assert.match(code, /p\.z = rt_sw_\d+\.y;/)
  assert.doesNotMatch(code, /p\.x \*= rt_sw_\d+\.x/)
  assert.match(code, /let rt_sw_\d+ = \(p\.xy \* mat2x2f\(1\.0, 0\.0, 0\.0, 1\.0\)\);/)
})

test('WGSL transpiler maps GLSL stpq swizzles to xyzw without breaking struct fields named s/t/p/q', () => {
  const glsl = `#version 300 es
    precision highp float;
    uniform vec2 uResolution;
    out vec4 fragColor;
    struct Hit {
      float d;
      float t;
    };
    void main() {
      vec2 uv = gl_FragCoord.st / uResolution.st;
      uv.st = vec2(uv.s, uv.t);
      uv.s = 0.5;
      Hit h = Hit(1.0, 2.0);
      fragColor = vec4(uv.st, h.t, 1.0);
    }`
  const { code } = transpileGlslShader(glsl, 'wgsl')
  assert.ok(code.includes('rt_fragCoord.xy / rt_u.uResolution.xy'), `expected .st -> .xy, got:\n${code}`)
  assert.ok(code.includes('vec2f(uv.x, uv.y)'), `expected uv.s/uv.t -> uv.x/uv.y, got:\n${code}`)
  assert.ok(code.includes('uv.x = 0.5;'), `expected uv.s write -> uv.x, got:\n${code}`)
  assert.ok(code.includes('vec4f(uv.xy, h.t, 1.0)'), `expected struct field h.t preserved, got:\n${code}`)
  assert.doesNotMatch(code, /uv\.s\b|uv\.t\b|uv\.st\b/)
})

function createMockUiCanvas(width = 400, height = 240) {
  const target = new EventTarget()
  const noop = () => {}
  const alphas: number[] = []
  let alpha = 1
  const alphaStack: number[] = []
  const ctx = {
    save: () => { alphaStack.push(alpha) },
    restore: () => { alpha = alphaStack.pop() ?? 1 },
    translate: noop,
    scale: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    rect: noop, roundRect: noop,
    fill: noop, stroke: noop, clip: noop, fillRect: noop, clearRect: noop, fillText: noop,
    drawImage: noop, setTransform: noop, measureText: () => ({ width: 10 }),
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left',
    textBaseline: 'middle', imageSmoothingEnabled: true,
    get globalAlpha() { return alpha },
    set globalAlpha(v: number) { alpha = v; alphas.push(v) }
  }
  const canvas = Object.assign(target, {
    clientWidth: width,
    clientHeight: height,
    width,
    height,
    style: { cursor: '' },
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture() {}
  }) as unknown as HTMLCanvasElement
  return { canvas, alphas }
}

test('CanvasUi disabled controls multiply globalAlpha instead of clobbering fade transitions', () => {
  const { canvas, alphas } = createMockUiCanvas()
  const prevTesting = isTestingActive()
  setTestingActive(false)
  try {
    const ui = createCanvasUi(canvas)
    const tree: LayoutNode = overlay({ id: 'root' }, [
      column({
        id: 'modal',
        style: { anchor: 'center', width: 220, height: 120, gap: 8 },
        transition: { preset: 'fade', spring: { stiffness: 120, damping: 24 } }
      }, [
        boxNode({
          id: 'disabled-btn',
          style: { height: 40 },
          widget: { type: 'button', label: 'Locked', disabled: true }
        }),
        boxNode({
          id: 'disabled-slider',
          style: { height: 32 },
          widget: { type: 'slider', label: 'Vol', ratio: 0.5, disabled: true }
        })
      ])
    ])

    // First frame of fade-in (small dt so transition alpha << 0.62)
    alphas.length = 0
    ui.render(tree, { width: 400, height: 240, dt: 1 / 60 })
    assert.ok(alphas.length >= 3, `expected transition + 2 disabled alpha writes, got ${alphas.length}`)
    const transitionAlpha = alphas[0]
    assert.ok(transitionAlpha > 0 && transitionAlpha < 0.3, `expected small initial fade alpha, got ${transitionAlpha}`)
    // Disabled button and slider must multiply transitionAlpha * 0.62, NOT jump to 0.62
    for (const a of alphas.slice(1)) {
      assert.ok(a <= transitionAlpha + 1e-6, `disabled widget clobbered fade alpha (${a} > ${transitionAlpha})`)
      assert.ok(Math.abs(a - transitionAlpha * 0.62) < 1e-4, `expected ${transitionAlpha * 0.62}, got ${a}`)
    }
    ui.dispose()
  } finally {
    setTestingActive(prevTesting)
  }
})

test('CanvasUi findHit respects panel.blocksPointer while still hitting children inside the panel', () => {
  const { canvas } = createMockUiCanvas()
  const ui = createCanvasUi(canvas)
  const tree: LayoutNode = overlay({ id: 'root' }, [
    boxNode({
      id: 'bg-btn',
      style: { anchor: 'top-left', width: 200, height: 100 },
      widget: { type: 'button', label: 'Behind' }
    }),
    column({
      id: 'blocking-panel',
      style: { anchor: 'top-left', width: 200, height: 100, padding: 10, align: 'start' },
      widget: { type: 'panel', blocksPointer: true }
    }, [
      boxNode({
        id: 'fg-btn',
        style: { width: 80, height: 30 },
        widget: { type: 'button', label: 'Front' }
      })
    ])
  ])
  ui.render(tree, { width: 400, height: 240 })

  // Inside child button -> hits fg-btn
  assert.equal(ui.hitTest(30, 20)?.id, 'fg-btn')
  // Inside blocking panel background (over bg-btn, outside fg-btn) -> blocked (undefined)
  assert.equal(ui.hitTest(150, 80), undefined)
  assert.equal(ui.blocksPoint(150, 80), true)
  ui.dispose()
})

test('CanvasUi drag-scroll clears pressed state and preserves multi-touch onHold until last pointer releases', () => {
  const { canvas } = createMockUiCanvas(300, 120)
  const ui = createCanvasUi(canvas)
  const holdEvents: boolean[] = []
  const tree: LayoutNode = overlay({ id: 'root' }, [
    column({
      id: 'scroll-box',
      style: { anchor: 'top-left', width: 200, height: 80, overflow: 'scroll', gap: 4 }
    }, [
      boxNode({
        id: 'hold-btn',
        style: { height: 60 },
        widget: { type: 'button', label: 'Hold', onHold: (active: boolean) => holdEvents.push(active) }
      }),
      boxNode({
        id: 'item-2',
        style: { height: 60 },
        widget: { type: 'button', label: 'Two' }
      }),
      boxNode({
        id: 'item-3',
        style: { height: 60 },
        widget: { type: 'button', label: 'Three' }
      })
    ])
  ])
  ui.render(tree, { width: 300, height: 120 })

  const dispatchPointer = (type: string, pointerId: number, clientX: number, clientY: number) => {
    const ev = Object.assign(new Event(type), { pointerId, clientX, clientY, button: 0, pointerType: 'touch' })
    canvas.dispatchEvent(ev)
  }

  // Single-finger press on hold-btn then drag to scroll -> clears pressed & fires onHold(false)
  dispatchPointer('pointerdown', 1, 50, 30)
  assert.deepEqual(holdEvents, [true])
  assert.equal(ui.query({ id: 'hold-btn' })[0]?.pressed, true)

  dispatchPointer('pointermove', 1, 50, 10) // dy = -20 >= 6px -> enters scroll
  assert.deepEqual(holdEvents, [true, false])
  assert.equal(ui.query({ id: 'hold-btn' })[0]?.pressed, false)
  dispatchPointer('pointerup', 1, 50, 10)
  assert.deepEqual(holdEvents, [true, false])

  // Multi-touch: two fingers hold the same button; finger 1 drags to scroll -> finger 2 keeps hold active
  holdEvents.length = 0
  ui.setScroll('scroll-box', { y: 0 })
  ui.render(tree, { width: 300, height: 120 })
  dispatchPointer('pointerdown', 1, 50, 30)
  dispatchPointer('pointerdown', 2, 60, 30)
  assert.deepEqual(holdEvents, [true])

  dispatchPointer('pointermove', 1, 50, 10) // finger 1 starts scrolling
  assert.deepEqual(holdEvents, [true], 'must not fire onHold(false) while finger 2 still holds')
  assert.equal(ui.query({ id: 'hold-btn' })[0]?.pressed, true)

  dispatchPointer('pointerup', 1, 50, 10)
  assert.deepEqual(holdEvents, [true])

  dispatchPointer('pointerup', 2, 60, 30)
  assert.deepEqual(holdEvents, [true, false])
  assert.equal(ui.query({ id: 'hold-btn' })[0]?.pressed, false)
  ui.dispose()
})
