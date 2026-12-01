import { createAlphaSorter } from './geometry.ts'
import { INSTANCE_SIZE } from './instances.ts'
import {
  createCameraTracker, createShadowCasterTracker, forEachOrderedBatch, GPU_LIGHT_FLOATS,
  gpuLightingUniforms, normalizeLighting, packMeshVertices, resolveBatchUpload, SHADOW_MAP_SIZE
} from './renderer.ts'
import type { BatchUploadState } from './renderer.ts'
import type { ProceduralShader } from './shaders.ts'
import type { BlendMode, InstanceBatch, LightingInput, Mesh, MeshBackend } from './types.ts'

const shader = `
struct Camera {
  matrix: mat4x4f,
  sunDir: vec4f,
  sunColor: vec4f,
  fog: vec4f,
  fogExtra: vec4f,
  pointPos: array<vec4f, 4>,
  pointCol: array<vec4f, 4>,
  skyHemi: vec4f,
  groundToon: vec4f,
  rimLight: vec4f,
  shadowCenter: vec4f,
  shadowParams: vec4f,
  shadowColor: vec4f,
  lightMatrix: mat4x4f
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;

struct Output {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) fogT: f32,
  @location(2) worldPos: vec3f,
  @location(3) @interpolate(flat) shadowRecv: f32
}

fn rotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

@vertex fn shadowVertex(@location(0) position: vec3f, @location(1) normal: vec3f, @location(6) vtxColor: vec3f,
                        @location(2) origin: vec4f, @location(3) scale: vec4f,
                        @location(4) tint: vec4f, @location(5) rotation: vec4f) -> @builtin(position) vec4f {
  if (tint.a > 0.65) {
    return vec4f(2.0, 2.0, 2.0, 1.0);
  }
  let world = origin.xyz + rotate(rotation, position * scale.xyz);
  return camera.lightMatrix * vec4f(world, 1.0);
}

@vertex fn vertex(@location(0) position: vec3f, @location(1) normal: vec3f, @location(6) vtxColor: vec3f,
                  @location(2) origin: vec4f, @location(3) scale: vec4f,
                  @location(4) tint: vec4f, @location(5) rotation: vec4f) -> Output {
  let world = origin.xyz + rotate(rotation, position * scale.xyz);
  let rotated = normalize(rotate(rotation, normal / scale.xyz));
  let rawNdotL = dot(rotated, camera.sunDir.xyz);
  var diff = max(0.0, rawNdotL);
  if (camera.groundToon.w >= 2.0) {
    let steps = camera.groundToon.w;
    diff = floor(diff * steps + 0.5) / steps;
  }
  var lit: vec3f;
  if (camera.skyHemi.w > 0.5) {
    let hemi = mix(camera.groundToon.rgb, camera.skyHemi.rgb, rotated.y * 0.5 + 0.5);
    lit = hemi * (camera.sunDir.w * 1.25) + camera.sunColor.rgb * ((1.0 - camera.sunDir.w * 0.85) * diff);
  } else {
    let sunShade = camera.sunDir.w + (1.0 - camera.sunDir.w) * diff;
    lit = camera.sunColor.rgb * sunShade;
  }
  if (camera.rimLight.w > 0.0) {
    let viewAxis = normalize(vec3f(camera.matrix[0][2], camera.matrix[1][2], camera.matrix[2][2]));
    let fres = 1.0 - abs(dot(rotated, viewAxis));
    let upMask = 0.45 + 0.55 * max(0.0, rotated.y);
    lit = lit + camera.rimLight.rgb * (camera.rimLight.w * fres * fres * upMask);
  }
  let count = u32(camera.sunColor.w + 0.5);
  for (var i = 0u; i < 4u; i = i + 1u) {
    if (i >= count) { break; }
    let toLight = camera.pointPos[i].xyz - world;
    let distSq = dot(toLight, toLight);
    let atten = max(0.0, 1.0 - distSq * camera.pointPos[i].w);
    if (atten > 0.0) {
      let ldir = toLight * inverseSqrt(max(distSq, 1e-5));
      let ndotl = max(0.25, dot(rotated, ldir));
      lit = lit + camera.pointCol[i].rgb * (camera.pointCol[i].w * atten * atten * ndotl);
    }
  }
  let albedo = tint.rgb * vtxColor;
  let shaded = min(vec3f(1.0), albedo * mix(lit, vec3f(1.0), tint.a));
  let clip = camera.matrix * vec4f(world, 1.0);
  let fogT = select(0.0, clamp((clip.w - camera.fog.w) * camera.fogExtra.x, 0.0, 1.0), camera.fogExtra.x > 0.0);
  let recv = select(0.0, max(0.0, 1.0 - tint.a) * smoothstep(0.02, 0.22, rawNdotL), camera.shadowParams.x > 0.5);
  return Output(clip, vec4f(shaded, origin.w), fogT, world, recv);
}

fn sampleShadow(worldPos: vec3f) -> f32 {
  let sc = camera.lightMatrix * vec4f(worldPos, 1.0);
  let uv = vec2f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5);
  let depth = clamp(sc.z - camera.shadowParams.y, 0.0, 1.0);
  let texel = 1.25 / ${SHADOW_MAP_SIZE}.0;
  let s0 = textureSampleCompare(shadowMap, shadowSampler, clamp(uv + vec2f(-texel, -texel), vec2f(0.001), vec2f(0.999)), depth);
  let s1 = textureSampleCompare(shadowMap, shadowSampler, clamp(uv + vec2f( texel, -texel), vec2f(0.001), vec2f(0.999)), depth);
  let s2 = textureSampleCompare(shadowMap, shadowSampler, clamp(uv + vec2f(-texel,  texel), vec2f(0.001), vec2f(0.999)), depth);
  let s3 = textureSampleCompare(shadowMap, shadowSampler, clamp(uv + vec2f( texel,  texel), vec2f(0.001), vec2f(0.999)), depth);
  let litFactor = (s0 + s1 + s2 + s3) * 0.25;
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let fade = smoothstep(0.0, 0.06, edge);
  let inBounds = edge > 0.0 && sc.z > 0.0 && sc.z < 1.0;
  return select(0.0, (1.0 - litFactor) * fade, inBounds);
}

@fragment fn fragmentOpaque(input: Output) -> @location(0) vec4f {
  let sh = sampleShadow(input.worldPos) * input.shadowRecv * camera.shadowParams.z;
  let baseRgb = mix(input.color.rgb, input.color.rgb * camera.shadowColor.rgb, sh);
  let rgb = mix(baseRgb, camera.fog.rgb, input.fogT);
  return vec4f(rgb, 1.0);
}
@fragment fn fragmentAlpha(input: Output) -> @location(0) vec4f {
  let rgb = mix(input.color.rgb, camera.fog.rgb, input.fogT);
  return vec4f(rgb, input.color.a);
}
@fragment fn fragmentAdditive(input: Output) -> @location(0) vec4f {
  let rgb = input.color.rgb * (1.0 - input.fogT * 0.65);
  return vec4f(rgb, input.color.a);
}
`

const SOFTWARE_GPU_RE = /swiftshader|llvmpipe|lavapipe|software|basic render|warp|cpu/i

function describeGpuAdapter(adapter: GPUAdapter): { label: string; isSoftware: boolean } {
  const isFallback = 'isFallbackAdapter' in adapter && Boolean(Reflect.get(adapter, 'isFallbackAdapter'))
  const info: unknown = 'info' in adapter ? Reflect.get(adapter, 'info') : undefined
  const parts: string[] = []
  if (typeof info === 'object' && info !== null) {
    for (const key of ['vendor', 'architecture', 'device', 'description']) {
      const val = Reflect.get(info, key)
      if (typeof val === 'string' && val.trim()) parts.push(val.trim())
    }
  }
  const label = parts.length > 0 ? parts.join(' ').slice(0, 80) : (isFallback ? 'WebGPU Fallback' : 'WebGPU')
  const isSoftware = isFallback || SOFTWARE_GPU_RE.test(label)
  return { label, isSoftware }
}

export async function gpuMeshes(
  canvas: HTMLCanvasElement,
  initialLight: LightingInput,
  options: { allowFallback?: boolean } = {}
): Promise<MeshBackend | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) return null
  const { label: gpuInfo, isSoftware } = describeGpuAdapter(adapter)
  if (isSoftware && !options.allowFallback) return null
  const device = await adapter.requestDevice()
  try {
    const format = navigator.gpu.getPreferredCanvasFormat()
    const module = device.createShaderModule({ code: shader })
    const vertexBuffers: GPUVertexBufferLayout[] = [
      { arrayStride: 36, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 6, offset: 24, format: 'float32x3' }
      ] },
      { arrayStride: INSTANCE_SIZE * 4, stepMode: 'instance', attributes: [
        { shaderLocation: 2, offset: 0, format: 'float32x4' },
        { shaderLocation: 3, offset: 16, format: 'float32x4' },
        { shaderLocation: 4, offset: 32, format: 'float32x4' },
        { shaderLocation: 5, offset: 48, format: 'float32x4' }
      ] }
    ]
    const hasShadowSupport = typeof device.createSampler === 'function'
    const hasExplicitLayout = hasShadowSupport && typeof device.createBindGroupLayout === 'function' &&
      typeof device.createPipelineLayout === 'function' && typeof GPUShaderStage !== 'undefined'
    const bindLayout = hasExplicitLayout
      ? device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } }
          ]
        })
      : undefined
    const shadowBindLayout = hasExplicitLayout
      ? device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }]
        })
      : undefined
    const layout: GPUPipelineLayout | 'auto' = bindLayout
      ? device.createPipelineLayout({ bindGroupLayouts: [bindLayout] })
      : 'auto'
    const shadowLayout: GPUPipelineLayout | 'auto' = shadowBindLayout
      ? device.createPipelineLayout({ bindGroupLayouts: [shadowBindLayout] })
      : 'auto'

    const makePipeline = (
      entryPoint: string,
      blend?: GPUBlendState,
      depthWriteEnabled = true,
      depthBias = 0,
      depthBiasSlopeScale = 0
    ) =>
      device.createRenderPipelineAsync({
        layout,
        vertex: { module, entryPoint: 'vertex', buffers: vertexBuffers },
        fragment: { module, entryPoint, targets: [{ format, ...(blend ? { blend } : {}) }] },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled,
          depthCompare: 'less',
          ...(depthBias || depthBiasSlopeScale ? { depthBias, depthBiasSlopeScale } : {})
        }
      })

    const shadowPipePromise = hasShadowSupport
      ? device.createRenderPipelineAsync({
          layout: shadowLayout,
          vertex: { module, entryPoint: 'shadowVertex', buffers: vertexBuffers },
          primitive: { topology: 'triangle-list', cullMode: 'back' },
          depthStencil: {
            format: 'depth24plus',
            depthWriteEnabled: true,
            depthCompare: 'less',
            depthBias: 2,
            depthBiasSlopeScale: 2
          }
        })
      : Promise.resolve(null)

    const [opaquePipe, alphaPipe, additivePipe, shadowPipe] = await Promise.all([
      makePipeline('fragmentOpaque', undefined, true),
      makePipeline('fragmentAlpha', {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
      }, false, -1, -1),
      makePipeline('fragmentAdditive', {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
      }, false),
      shadowPipePromise
    ])
    const pipelines: Record<BlendMode, GPURenderPipeline> = {
      opaque: opaquePipe,
      alpha: alphaPipe,
      additive: additivePipe
    }

    const camera = device.createBuffer({ size: 416, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    const shadowDisabledScratch = new Float32Array(GPU_LIGHT_FLOATS)
    let lighting = normalizeLighting(initialLight)
    let shadowsEnabled = hasShadowSupport && lighting.shadowsEnabled
    device.queue.writeBuffer(camera, 64, gpuLightingUniforms(lighting, hasShadowSupport, shadowDisabledScratch))

    let shadowTex: GPUTexture | undefined
    let shadowView: GPUTextureView | undefined
    let shadowSampler: GPUSampler | undefined
    let bindGroup: GPUBindGroup
    let shadowBindGroup: GPUBindGroup | undefined
    let shadowSizeActive = 0

    function rebuildBindGroups(size: number) {
      if (!hasShadowSupport) {
        bindGroup = device.createBindGroup({
          layout: bindLayout ?? opaquePipe.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer: camera } }]
        })
        return
      }
      shadowTex?.destroy()
      shadowTex = device.createTexture({
        size: [size, size],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
      })
      shadowView = shadowTex.createView()
      shadowSizeActive = size
      shadowSampler ??= device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' })
      bindGroup = device.createBindGroup({
        layout: bindLayout ?? opaquePipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: camera } },
          { binding: 1, resource: shadowView },
          { binding: 2, resource: shadowSampler }
        ]
      })
      if (shadowPipe) {
        shadowBindGroup = device.createBindGroup({
          layout: shadowBindLayout ?? shadowPipe.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer: camera } }]
        })
      }
    }
    rebuildBindGroups(shadowsEnabled ? SHADOW_MAP_SIZE : 1)

    const rawContext = canvas.getContext('webgpu')
    if (!rawContext) throw new Error('Could not acquire WebGPU canvas context')
    const context: GPUCanvasContext = rawContext
    context.configure({ device, format, alphaMode: 'opaque' })
    const meshes = new Map<Mesh, GPUBuffer>()
    const buffers = new Map<InstanceBatch, BatchUploadState & { buffer: GPUBuffer }>()
    let batchSorter: ReturnType<typeof createAlphaSorter> | undefined
    const getBatchSorter = () => (batchSorter ??= createAlphaSorter(16))
    const instanceSorter = createAlphaSorter(32)
    let depth: GPUTexture | undefined
    let depthView: GPUTextureView | undefined
    const cameraTracker = createCameraTracker()
    const shadowTracker = createShadowCasterTracker()

    function vertexBuffer(mesh: Mesh): GPUBuffer {
      let buffer = meshes.get(mesh)
      if (!buffer) {
        const packed = packMeshVertices(mesh)
        buffer = device.createBuffer({
          size: packed.byteLength, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true
        })
        new Float32Array(buffer.getMappedRange()).set(packed)
        buffer.unmap()
        meshes.set(mesh, buffer)
      }
      return buffer
    }

    // Procedural backdrop & post-process state (allocated lazily; zero overhead when unused)
    interface GpuShaderEntry {
      pipeline: GPURenderPipeline | null
      uniformBuffer: GPUBuffer
      bindGroup: GPUBindGroup | null
      samplesScene: boolean
      failed?: boolean
      pending?: boolean
    }
    const shaderEntries = new Map<string, GpuShaderEntry>()
    let postSceneBindLayout: GPUBindGroupLayout | null = null
    let postScenePipelineLayout: GPUPipelineLayout | null = null
    function ensurePostSceneLayout(): { bindLayout: GPUBindGroupLayout; pipelineLayout: GPUPipelineLayout } | null {
      if (!hasExplicitLayout) return null
      if (!postSceneBindLayout || !postScenePipelineLayout) {
        postSceneBindLayout = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
          ]
        })
        postScenePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [postSceneBindLayout] })
      }
      return { bindLayout: postSceneBindLayout, pipelineLayout: postScenePipelineLayout }
    }
    let gpuDisposed = false
    let backdropShader: ProceduralShader | null = null
    let postShaders: readonly ProceduralShader[] = []
    let linearSampler: GPUSampler | null = null
    let postTex0: GPUTexture | undefined
    let postView0: GPUTextureView | undefined
    let postTex1: GPUTexture | undefined
    let postView1: GPUTextureView | undefined
    let postW = 0
    let postH = 0
    let backdropTex: GPUTexture | undefined
    let backdropView: GPUTextureView | undefined
    let backdropW = 0
    let backdropH = 0
    let backdropLastDrawMs = -1e9
    let backdropLastRevision = -1
    let backdropLastShaderId = -1
    let blitPipelineDepth: GPURenderPipeline | null = null
    let blitPipelineNoDepth: GPURenderPipeline | null = null
    const shaderStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now()

    const BLIT_WGSL = `
struct BlitOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}
@group(0) @binding(0) var blitTex: texture_2d<f32>;
@group(0) @binding(1) var blitSamp: sampler;
@vertex fn vsMain(@builtin(vertex_index) vid: u32) -> BlitOut {
  let x = f32((vid & 1u) << 2u) - 1.0;
  let y = f32((vid & 2u) << 1u) - 1.0;
  return BlitOut(vec4f(x, y, 0.9999, 1.0), vec2f(x * 0.5 + 0.5, 0.5 - y * 0.5));
}
@fragment fn fsMain(in: BlitOut) -> @location(0) vec4f {
  return textureSampleLevel(blitTex, blitSamp, in.uv, 0.0);
}
`

    function ensureLinearSampler(): GPUSampler | null {
      if (!linearSampler && typeof device.createSampler === 'function') {
        linearSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
      }
      return linearSampler
    }

    function ensureBlitPipeline(withDepth: boolean): GPURenderPipeline | null {
      const cached = withDepth ? blitPipelineDepth : blitPipelineNoDepth
      if (cached) return cached
      if (typeof device.createRenderPipeline !== 'function') return null
      try {
        const mod = device.createShaderModule({ code: BLIT_WGSL })
        const pipe = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: mod, entryPoint: 'vsMain' },
          fragment: { module: mod, entryPoint: 'fsMain', targets: [{ format }] },
          primitive: { topology: 'triangle-list' },
          ...(withDepth ? { depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' } } : {})
        })
        if (withDepth) blitPipelineDepth = pipe
        else blitPipelineNoDepth = pipe
        return pipe
      } catch {
        return null
      }
    }

    function ensureGpuShaderEntry(shader: ProceduralShader, withDepth: boolean): GpuShaderEntry | null {
      const key = `${shader.id}:${withDepth ? 1 : 0}`
      let entry = shaderEntries.get(key)
      if (entry) return entry.failed || !entry.pipeline ? null : entry
      try {
        const compiled = shader.compile('wgsl')
        const samplesScene = compiled.code.includes('@binding(1)')
        const mod = device.createShaderModule({ code: compiled.code })
        const byteSize = Math.max(64, compiled.reflection.uniformBufferFloats * 4)
        const uniformBuffer = device.createBuffer({
          size: byteSize,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })
        const sceneLayout = samplesScene ? ensurePostSceneLayout() : null
        const desc: GPURenderPipelineDescriptor = {
          layout: sceneLayout ? sceneLayout.pipelineLayout : 'auto',
          vertex: { module: mod, entryPoint: 'vsMain' },
          fragment: { module: mod, entryPoint: 'fsMain', targets: [{ format }] },
          primitive: { topology: 'triangle-list' },
          ...(withDepth ? { depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' } } : {})
        }
        if (typeof device.createRenderPipeline === 'function') {
          const pipe = device.createRenderPipeline(desc)
          const bg = samplesScene
            ? null
            : device.createBindGroup({
                layout: pipe.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer: uniformBuffer } }]
              })
          entry = { pipeline: pipe, uniformBuffer, bindGroup: bg, samplesScene }
          shaderEntries.set(key, entry)
          return entry
        }
        entry = { pipeline: null, uniformBuffer, bindGroup: null, samplesScene, pending: true }
        shaderEntries.set(key, entry)
        device.createRenderPipelineAsync(desc).then(pipe => {
          if (gpuDisposed || !entry || entry.failed) return
          entry.pipeline = pipe
          entry.pending = false
          if (!samplesScene) {
            entry.bindGroup = device.createBindGroup({
              layout: pipe.getBindGroupLayout(0),
              entries: [{ binding: 0, resource: { buffer: uniformBuffer } }]
            })
          }
        }).catch(() => {
          if (entry) entry.failed = true
        })
        return null
      } catch (error) {
        console.warn(`Failed to compile WebGPU procedural shader "${shader.label}"`, error)
        const dummyBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM })
        shaderEntries.set(key, { pipeline: null, uniformBuffer: dummyBuf, bindGroup: null, samplesScene: false, failed: true })
        return null
      }
    }

    function ensurePostTargets(w: number, h: number, needSecond: boolean): void {
      const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
      if (!postTex0 || postW !== w || postH !== h) {
        postTex0?.destroy()
        postTex1?.destroy()
        postTex0 = device.createTexture({ size: [w, h], format, usage })
        postView0 = postTex0.createView()
        postTex1 = undefined
        postView1 = undefined
        postW = w
        postH = h
      }
      if (needSecond && !postTex1) {
        postTex1 = device.createTexture({ size: [w, h], format, usage })
        postView1 = postTex1.createView()
      }
    }

    return {
      name: 'WebGPU',
      gpuInfo,
      lost: device.lost,
      maxDimension: device.limits.maxTextureDimension2D,
      setBackdrop(shader) {
        backdropShader = shader
        backdropLastDrawMs = -1e9
        backdropLastRevision = -1
      },
      setPostProcess(shaders) {
        postShaders = shaders
      },
      draw(matrix, clear, visible, stats, shadowCasters, alphaBatchesSorted) {
        if (cameraTracker.update(matrix)) {
          device.queue.writeBuffer(camera, 0, matrix)
        }
        if (!depth || !depthView || depth.width !== canvas.width || depth.height !== canvas.height) {
          depth?.destroy()
          depth = device.createTexture({
            size: [canvas.width, canvas.height], format: 'depth24plus',
            usage: GPUTextureUsage.RENDER_ATTACHMENT
          })
          depthView = depth.createView()
        }
        if (shadowsEnabled && hasShadowSupport && shadowSizeActive < SHADOW_MAP_SIZE) {
          rebuildBindGroups(SHADOW_MAP_SIZE)
        }

        const ensureInstanceBuffer = (batch: InstanceBatch, blend: BlendMode) => {
          let entry = buffers.get(batch)
          const size = batch.count * INSTANCE_SIZE * 4
          if (size > device.limits.maxBufferSize) {
            throw new RangeError('Instance batch exceeds WebGPU maxBufferSize')
          }
          if (!entry || entry.buffer.size < size) {
            entry?.buffer.destroy()
            const capacity = Math.min(device.limits.maxBufferSize, Math.max(batch.data.byteLength, size))
            entry = {
              buffer: device.createBuffer({ size: capacity, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
              revision: -1
            }
            buffers.set(batch, entry)
          }
          const uploadData = resolveBatchUpload(entry, batch, blend, matrix, cameraTracker.revision, instanceSorter)
          if (uploadData) {
            device.queue.writeBuffer(entry.buffer, 0, uploadData, 0, batch.count * INSTANCE_SIZE)
            stats.uploadBytes += size
          }
          return entry
        }

        const encoder = device.createCommandEncoder()

        // Tier 2 Directional Shadow Pass (cached until light or caster batch revisions change)
        if (shadowsEnabled && shadowPipe && shadowView && shadowBindGroup) {
          const casters = shadowCasters ?? visible
          if (shadowTracker.needsUpdate(casters)) {
            const spass = encoder.beginRenderPass({
              colorAttachments: [],
              depthStencilAttachment: {
                view: shadowView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store'
              }
            })
            spass.setPipeline(shadowPipe)
            spass.setBindGroup(0, shadowBindGroup)
            let sLastMesh: Mesh | undefined
            for (let i = 0; i < casters.length; i++) {
              const batch = casters[i]
              if ((batch.blend ?? 'opaque') !== 'opaque' || !batch.count) continue
              const entry = ensureInstanceBuffer(batch, 'opaque')
              if (sLastMesh !== batch.mesh) {
                spass.setVertexBuffer(0, vertexBuffer(batch.mesh))
                sLastMesh = batch.mesh
              }
              spass.setVertexBuffer(1, entry.buffer)
              spass.draw(batch.mesh.vertexCount, batch.count)
            }
            spass.end()
            shadowTracker.commit(casters)
          }
        }

        const usePost = postShaders.length > 0 && ensureLinearSampler() !== null
        if (usePost) {
          ensurePostTargets(canvas.width, canvas.height, postShaders.length > 1)
        }
        const nowMs = (backdropShader || usePost) ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : 0
        const timeSec = (nowMs - shaderStartMs) * 0.001

        // Optional scaled/throttled offscreen backdrop pass
        let scaledBackdropReady = false
        if (backdropShader && !backdropShader.disposed && (backdropShader.resolutionScale !== 1 || backdropShader.fps !== undefined)) {
          const entry = ensureGpuShaderEntry(backdropShader, false)
          const samp = ensureLinearSampler()
          const blit = ensureBlitPipeline(true)
          if (entry && entry.pipeline && entry.bindGroup && samp && blit) {
            const maxDim = device.limits.maxTextureDimension2D
            const bw = Math.min(maxDim, Math.max(1, Math.round(canvas.width * backdropShader.resolutionScale)))
            const bh = Math.min(maxDim, Math.max(1, Math.round(canvas.height * backdropShader.resolutionScale)))
            const resized = !backdropTex || backdropW !== bw || backdropH !== bh
            if (resized) {
              backdropTex?.destroy()
              backdropTex = device.createTexture({
                size: [bw, bh],
                format,
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
              })
              backdropView = backdropTex.createView()
              backdropW = bw
              backdropH = bh
            }
            const intervalMs = backdropShader.fps === 0
              ? Infinity
              : backdropShader.fps !== undefined ? 1000 / backdropShader.fps : 0
            const shouldRender = resized ||
              backdropLastShaderId !== backdropShader.id ||
              backdropLastRevision !== backdropShader.uniformRevision ||
              (nowMs - backdropLastDrawMs) >= intervalMs
            if (shouldRender && backdropView) {
              const packed = backdropShader.packUniforms(bw, bh, timeSec, lighting.sunDir)
              device.queue.writeBuffer(entry.uniformBuffer, 0, packed)
              const bpass = encoder.beginRenderPass({
                colorAttachments: [{ view: backdropView, clearValue: clear, loadOp: 'clear', storeOp: 'store' }]
              })
              bpass.setPipeline(entry.pipeline)
              bpass.setBindGroup(0, entry.bindGroup)
              bpass.draw(3, 1)
              bpass.end()
              backdropLastDrawMs = nowMs
              backdropLastRevision = backdropShader.uniformRevision
              backdropLastShaderId = backdropShader.id
              stats.drawCalls += 1
              stats.triangles += 1
            }
            scaledBackdropReady = Boolean(backdropView)
          }
        }

        const screenView = context.getCurrentTexture().createView()
        const mainColorView = usePost && postView0 ? postView0 : screenView
        const effectiveClear = backdropShader?.fallbackColor ?? clear

        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view: mainColorView, clearValue: effectiveClear, loadOp: 'clear', storeOp: 'store'
          }],
          depthStencilAttachment: {
            view: depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard'
          }
        })

        // Draw procedural backdrop inside the main pass before 3D geometry
        if (backdropShader && !backdropShader.disposed) {
          if (scaledBackdropReady && backdropView && blitPipelineDepth && linearSampler) {
            const blitBg = device.createBindGroup({
              layout: blitPipelineDepth.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: backdropView },
                { binding: 1, resource: linearSampler }
              ]
            })
            pass.setPipeline(blitPipelineDepth)
            pass.setBindGroup(0, blitBg)
            pass.draw(3, 1)
          } else if (backdropShader.resolutionScale === 1 && backdropShader.fps === undefined) {
            const entry = ensureGpuShaderEntry(backdropShader, true)
            if (entry && entry.pipeline && entry.bindGroup) {
              const packed = backdropShader.packUniforms(canvas.width, canvas.height, timeSec, lighting.sunDir)
              device.queue.writeBuffer(entry.uniformBuffer, 0, packed)
              pass.setPipeline(entry.pipeline)
              pass.setBindGroup(0, entry.bindGroup)
              pass.draw(3, 1)
              stats.drawCalls += 1
              stats.triangles += 1
            }
          }
        }

        pass.setBindGroup(0, bindGroup)
        let lastMesh: Mesh | undefined
        let lastBlend: BlendMode | undefined
        const drawBatch = (batch: InstanceBatch) => {
          const blend: BlendMode = batch.blend ?? 'opaque'
          if (blend !== lastBlend) {
            pass.setPipeline(pipelines[blend])
            lastBlend = blend
          }
          const entry = ensureInstanceBuffer(batch, blend)
          if (lastMesh !== batch.mesh) {
            pass.setVertexBuffer(0, vertexBuffer(batch.mesh))
            lastMesh = batch.mesh
          }
          pass.setVertexBuffer(1, entry.buffer)
          pass.draw(batch.mesh.vertexCount, batch.count)
        }
        forEachOrderedBatch(matrix, visible, alphaBatchesSorted === true, getBatchSorter, drawBatch)
        pass.end()

        // Post-processing passes
        if (usePost && postView0 && linearSampler) {
          let srcView = postView0
          for (let i = 0; i < postShaders.length; i++) {
            const ps = postShaders[i]
            const isLast = i === postShaders.length - 1
            const pingView = (((i + 1) & 1) === 1 ? postView1 : postView0) ?? postView0
            const dstView = isLast ? screenView : pingView
            const entry = !ps.disposed ? ensureGpuShaderEntry(ps, false) : null
            const pbg = entry && entry.pipeline
              ? (entry.samplesScene
                  ? device.createBindGroup({
                      layout: ensurePostSceneLayout()?.bindLayout ?? entry.pipeline.getBindGroupLayout(0),
                      entries: [
                        { binding: 0, resource: { buffer: entry.uniformBuffer } },
                        { binding: 1, resource: srcView },
                        { binding: 2, resource: linearSampler }
                      ]
                    })
                  : entry.bindGroup)
              : null
            if (entry && entry.pipeline && pbg) {
              const packed = ps.packUniforms(canvas.width, canvas.height, timeSec, lighting.sunDir)
              device.queue.writeBuffer(entry.uniformBuffer, 0, packed)
              const ppass = encoder.beginRenderPass({
                colorAttachments: [{ view: dstView, clearValue: clear, loadOp: 'clear', storeOp: 'store' }]
              })
              ppass.setPipeline(entry.pipeline)
              ppass.setBindGroup(0, pbg)
              ppass.draw(3, 1)
              ppass.end()
              stats.drawCalls += 1
              stats.triangles += 1
              srcView = dstView
            } else {
              // Fallback passthrough blit so a failed/disposed/pending post shader never leaves the screen blank
              const fallbackBlit = ensureBlitPipeline(false)
              if (fallbackBlit) {
                const fbg = device.createBindGroup({
                  layout: fallbackBlit.getBindGroupLayout(0),
                  entries: [
                    { binding: 0, resource: srcView },
                    { binding: 1, resource: linearSampler }
                  ]
                })
                const fpass = encoder.beginRenderPass({
                  colorAttachments: [{ view: dstView, clearValue: clear, loadOp: 'clear', storeOp: 'store' }]
                })
                fpass.setPipeline(fallbackBlit)
                fpass.setBindGroup(0, fbg)
                fpass.draw(3, 1)
                fpass.end()
                srcView = dstView
              }
            }
          }
        }

        device.queue.submit([encoder.finish()])
      },
      setLighting(next) {
        lighting = normalizeLighting(next)
        shadowsEnabled = hasShadowSupport && lighting.shadowsEnabled
        shadowTracker.markDirty()
        device.queue.writeBuffer(camera, 64, gpuLightingUniforms(lighting, hasShadowSupport, shadowDisabledScratch))
      },
      release(batch) {
        buffers.get(batch)?.buffer.destroy()
        buffers.delete(batch)
      },
      releaseMesh(mesh) {
        for (const [batch, entry] of buffers) {
          if (batch.mesh === mesh) {
            entry.buffer.destroy()
            buffers.delete(batch)
          }
        }
        meshes.get(mesh)?.destroy()
        meshes.delete(mesh)
      },
      dispose() {
        gpuDisposed = true
        for (const entry of buffers.values()) entry.buffer.destroy()
        for (const buf of meshes.values()) buf.destroy()
        for (const entry of shaderEntries.values()) entry.uniformBuffer.destroy()
        shaderEntries.clear()
        buffers.clear()
        meshes.clear()
        camera.destroy()
        depth?.destroy()
        shadowTex?.destroy()
        postTex0?.destroy()
        postTex1?.destroy()
        backdropTex?.destroy()
        shadowTex = undefined
        shadowView = undefined
        depth = undefined
        depthView = undefined
        postTex0 = undefined
        postView0 = undefined
        postTex1 = undefined
        postView1 = undefined
        backdropTex = undefined
        backdropView = undefined
        context.unconfigure()
        device.destroy()
      }
    }
  } catch (error) {
    device.destroy()
    throw error
  }
}
