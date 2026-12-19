import { createAlphaSorter } from './geometry.ts'
import { INSTANCE_SIZE } from './instances.ts'
import {
  createCameraTracker, createShadowCasterTracker, forEachOrderedBatch, GPU_LIGHT_FLOATS,
  gpuLightingUniforms, normalizeLighting, packMeshVertices, resolveBatchUpload, SHADOW_MAP_SIZE
} from './renderer.ts'
import type { BatchUploadState } from './renderer.ts'
import type { ProceduralShader } from './shaders.ts'
import { MAX_SKIN_BONES, packSkinVertices } from './skinning.ts'
import type { BlendMode, InstanceBatch, LightingInput, Matrix, Mesh, MeshBackend, RenderStats, Texture } from './types.ts'

const shaderHeader = `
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
@group(1) @binding(0) var albedoTex: texture_2d<f32>;
@group(1) @binding(1) var albedoSampler: sampler;

struct Output {
  @builtin(position) position: vec4f,
  @location(0) albedoAlpha: vec4f,
  @location(1) worldNormal: vec3f,
  @location(2) worldPos: vec3f,
  @location(3) fogT: f32,
  @location(4) @interpolate(flat) unlit: f32,
  @location(5) shadowCoord: vec3f,
  @location(6) uv: vec2f
}

fn rotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
`

const unskinnedVertexWgsl = `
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
                  @location(7) uv: vec2f,
                  @location(2) origin: vec4f, @location(3) scale: vec4f,
                  @location(4) tint: vec4f, @location(5) rotation: vec4f) -> Output {
  let world = origin.xyz + rotate(rotation, position * scale.xyz);
  let rotated = normalize(rotate(rotation, normal / scale.xyz));
  let albedo = tint.rgb * vtxColor;
  let clip = camera.matrix * vec4f(world, 1.0);
  let fogT = select(0.0, clamp((clip.w - camera.fog.w) * camera.fogExtra.x, 0.0, 1.0), camera.fogExtra.x > 0.0);
  // Directional shadow lookup is an affine (orthographic) projection, so computing the normal-offset
  // light-space coordinate per vertex and interpolating it is exact and saves a mat4 per fragment.
  var shadowCoord = vec3f(0.0);
  if (camera.shadowParams.x > 0.5) {
    let safeExtent = select(24.0, camera.shadowCenter.w, camera.shadowCenter.w > 1.0);
    let texelWorldSize = (2.0 * safeExtent) / max(64.0, camera.shadowParams.w);
    let slope = 1.0 - clamp(dot(rotated, camera.sunDir.xyz), 0.0, 1.0);
    let sc = camera.lightMatrix * vec4f(world + rotated * (camera.shadowColor.w * texelWorldSize * slope), 1.0);
    shadowCoord = vec3f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5, sc.z);
  }
  return Output(clip, vec4f(albedo, origin.w), rotated, world, fogT, tint.a, shadowCoord, uv);
}
`

const skinnedVertexWgsl = `
@group(2) @binding(0) var<uniform> bones: array<mat4x4f, ${MAX_SKIN_BONES}>;

struct SkinnedVert {
  pos: vec3f,
  norm: vec3f,
}

fn applySkin(position: vec3f, normal: vec3f, joints: vec4u, weights: vec4f) -> SkinnedVert {
  let wSum = weights.x + weights.y + weights.z + weights.w;
  if (wSum <= 1e-5) {
    return SkinnedVert(position, normal);
  }
  let maxBone = ${MAX_SKIN_BONES - 1}u;
  let j0 = min(joints.x, maxBone);
  let j1 = min(joints.y, maxBone);
  let j2 = min(joints.z, maxBone);
  let j3 = min(joints.w, maxBone);
  let skinMat = bones[j0] * weights.x + bones[j1] * weights.y + bones[j2] * weights.z + bones[j3] * weights.w;
  let pos = (skinMat * vec4f(position, 1.0)).xyz;
  let nMat = mat3x3f(skinMat[0].xyz, skinMat[1].xyz, skinMat[2].xyz);
  let nTmp = nMat * normal;
  let nLen = length(nTmp);
  let norm = select(normal, nTmp / nLen, nLen > 1e-5);
  return SkinnedVert(pos, norm);
}

@vertex fn shadowVertex(@location(0) position: vec3f, @location(1) normal: vec3f, @location(6) vtxColor: vec3f,
                        @location(2) origin: vec4f, @location(3) scale: vec4f,
                        @location(4) tint: vec4f, @location(5) rotation: vec4f,
                        @location(8) joints: vec4u, @location(9) weights: vec4f) -> @builtin(position) vec4f {
  if (tint.a > 0.65) {
    return vec4f(2.0, 2.0, 2.0, 1.0);
  }
  let sv = applySkin(position, normal, joints, weights);
  let world = origin.xyz + rotate(rotation, sv.pos * scale.xyz);
  return camera.lightMatrix * vec4f(world, 1.0);
}

@vertex fn vertex(@location(0) position: vec3f, @location(1) normal: vec3f, @location(6) vtxColor: vec3f,
                  @location(7) uv: vec2f,
                  @location(2) origin: vec4f, @location(3) scale: vec4f,
                  @location(4) tint: vec4f, @location(5) rotation: vec4f,
                  @location(8) joints: vec4u, @location(9) weights: vec4f) -> Output {
  let sv = applySkin(position, normal, joints, weights);
  let world = origin.xyz + rotate(rotation, sv.pos * scale.xyz);
  let rotated = normalize(rotate(rotation, sv.norm / scale.xyz));
  let albedo = tint.rgb * vtxColor;
  let clip = camera.matrix * vec4f(world, 1.0);
  let fogT = select(0.0, clamp((clip.w - camera.fog.w) * camera.fogExtra.x, 0.0, 1.0), camera.fogExtra.x > 0.0);
  var shadowCoord = vec3f(0.0);
  if (camera.shadowParams.x > 0.5) {
    let safeExtent = select(24.0, camera.shadowCenter.w, camera.shadowCenter.w > 1.0);
    let texelWorldSize = (2.0 * safeExtent) / max(64.0, camera.shadowParams.w);
    let slope = 1.0 - clamp(dot(rotated, camera.sunDir.xyz), 0.0, 1.0);
    let sc = camera.lightMatrix * vec4f(world + rotated * (camera.shadowColor.w * texelWorldSize * slope), 1.0);
    shadowCoord = vec3f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5, sc.z);
  }
  return Output(clip, vec4f(albedo, origin.w), rotated, world, fogT, tint.a, shadowCoord, uv);
}
`

const shaderFragment = `

fn softShoulderChannel(c: f32, t: f32) -> f32 {
  if (c <= t) { return c; }
  let x = c - t;
  let head = 1.0 - t;
  return t + head * (x / (x + head));
}

fn applyFilmic(rgb: vec3f) -> vec3f {
  let t = camera.fogExtra.w;
  if (t > 0.0 && t < 1.0) {
    return vec3f(
      softShoulderChannel(rgb.r, t),
      softShoulderChannel(rgb.g, t),
      softShoulderChannel(rgb.b, t)
    );
  }
  return min(vec3f(1.0), rgb);
}

// Exact 4-tap hardware-bilinear 3x3 [1,2,1] tent PCF (Castaño): matches WebGL 2 with 55.6% fewer
// shadow texture fetches than 9-tap PCF and zero stochastic Poisson grain.
fn sampleShadow(sc: vec3f) -> f32 {
  let uv = sc.xy;
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  if (!(edge > 0.0 && sc.z > 0.0 && sc.z < 1.0)) { return 0.0; }
  let depth = clamp(sc.z - camera.shadowParams.y, 0.0, 1.0);
  let shadowRes = max(64.0, camera.shadowParams.w);
  let invRes = 1.0 / shadowRes;
  let st = uv * shadowRes - 0.5;
  let f = fract(st);
  let base = (floor(st) + 0.5) * invRes;
  let w0 = 3.0 - 2.0 * f;
  let w1 = 1.0 + 2.0 * f;
  let u0 = base - ((1.0 - f) / w0) * invRes;
  let u1 = base + (1.0 + f / w1) * invRes;
  let litSum =
    textureSampleCompareLevel(shadowMap, shadowSampler, vec2f(u0.x, u0.y), depth) * (w0.x * w0.y) +
    textureSampleCompareLevel(shadowMap, shadowSampler, vec2f(u1.x, u0.y), depth) * (w1.x * w0.y) +
    textureSampleCompareLevel(shadowMap, shadowSampler, vec2f(u0.x, u1.y), depth) * (w0.x * w1.y) +
    textureSampleCompareLevel(shadowMap, shadowSampler, vec2f(u1.x, u1.y), depth) * (w1.x * w1.y);
  return (1.0 - litSum * 0.0625) * smoothstep(0.0, 0.06, edge);
}

// ±0.5 LSB interleaved-gradient-noise dither hides 8-bit banding in fog / point-light / hemisphere gradients.
fn dither(fragCoord: vec2f) -> f32 {
  return (fract(52.9829189 * fract(dot(fragCoord, vec2f(0.06711056, 0.00583715)))) - 0.5) * (1.0 / 255.0);
}

fn shadeSurface(albedo: vec3f, n: vec3f, rawNdotL: f32, worldPos: vec3f, unlit: f32, shadowFactor: f32) -> vec3f {
  var diff = max(0.0, rawNdotL);
  if (camera.groundToon.w >= 2.0) {
    let steps = camera.groundToon.w;
    diff = floor(diff * steps + 0.5) / steps;
  }
  var lit: vec3f;
  if (camera.skyHemi.w > 0.5) {
    let hemi = mix(camera.groundToon.rgb, camera.skyHemi.rgb, n.y * 0.5 + 0.5);
    let bounce = max(0.0, -rawNdotL) * 0.14;
    let cavity = 1.0 - 0.14 * max(0.0, -n.y) * (1.0 - diff * 0.6);
    lit = (hemi * (camera.sunDir.w * 1.25)
      + camera.groundToon.rgb * (bounce * camera.sunDir.w)) * cavity
      + camera.sunColor.rgb * ((1.0 - camera.sunDir.w * 0.85) * diff);
  } else {
    let sunShade = camera.sunDir.w + (1.0 - camera.sunDir.w) * diff;
    lit = camera.sunColor.rgb * sunShade;
  }
  let viewAxis = vec3f(camera.matrix[0][2], camera.matrix[1][2], camera.matrix[2][2]);
  let viewLenSq = dot(viewAxis, viewAxis);
  let viewDir = select(vec3f(0.0, 0.0, 1.0), -viewAxis * inverseSqrt(viewLenSq), viewLenSq > 1e-12);
  if (camera.rimLight.w > 0.0) {
    let fres = 1.0 - abs(dot(n, viewDir));
    let upMask = 0.45 + 0.55 * max(0.0, n.y);
    lit = lit + camera.rimLight.rgb * (camera.rimLight.w * fres * fres * upMask);
  }
  let count = u32(camera.sunColor.w + 0.5);
  for (var i = 0u; i < 4u; i = i + 1u) {
    if (i >= count) { break; }
    let toLight = camera.pointPos[i].xyz - worldPos;
    let distSq = dot(toLight, toLight);
    let atten = max(0.0, 1.0 - distSq * camera.pointPos[i].w);
    if (atten > 0.0) {
      let ldir = toLight * inverseSqrt(max(distSq, 1e-5));
      let ndotl = max(0.25, dot(n, ldir));
      lit = lit + camera.pointCol[i].rgb * (camera.pointCol[i].w * atten * atten * ndotl);
    }
  }
  var specRgb = vec3f(0.0);
  if (camera.fogExtra.y > 0.0 && camera.groundToon.w < 2.0 && unlit < 0.999 && rawNdotL > 0.0) {
    let halfSum = camera.sunDir.xyz + viewDir;
    let halfLenSq = dot(halfSum, halfSum);
    if (halfLenSq > 1e-6) {
      let halfVec = halfSum * inverseSqrt(halfLenSq);
      let ndoth = max(dot(n, halfVec), 0.0);
      let spec = pow(ndoth, max(2.0, camera.fogExtra.z)) * camera.fogExtra.y * shadowFactor;
      specRgb = camera.sunColor.rgb * spec;
    }
  }
  let litRgb = applyFilmic(albedo * lit + specRgb);
  return mix(litRgb, min(vec3f(1.0), albedo), unlit);
}

@fragment fn fragmentOpaque(input: Output) -> @location(0) vec4f {
  let texColor = textureSample(albedoTex, albedoSampler, input.uv);
  let albedo = input.albedoAlpha.rgb * texColor.rgb;
  let nLenSq = dot(input.worldNormal, input.worldNormal);
  let n = select(vec3f(0.0, 1.0, 0.0), input.worldNormal * inverseSqrt(nLenSq), nLenSq > 1e-12);
  let rawNdotL = dot(n, camera.sunDir.xyz);
  let shadowRecv = select(0.0, max(0.0, 1.0 - input.unlit) * smoothstep(0.02, 0.22, rawNdotL), camera.shadowParams.x > 0.5);
  var shadowOcc = 0.0;
  if (shadowRecv > 0.001) {
    shadowOcc = sampleShadow(input.shadowCoord);
  }
  let sh = shadowOcc * shadowRecv * camera.shadowParams.z;
  let shadowFactor = 1.0 - shadowOcc * shadowRecv;
  let shaded = shadeSurface(albedo, n, rawNdotL, input.worldPos, input.unlit, shadowFactor);
  let baseRgb = mix(shaded, shaded * camera.shadowColor.rgb, sh);
  let rgb = clamp(mix(baseRgb, camera.fog.rgb, input.fogT) + dither(input.position.xy), vec3f(0.0), vec3f(1.0));
  return vec4f(rgb, 1.0);
}
@fragment fn fragmentAlpha(input: Output) -> @location(0) vec4f {
  let texColor = textureSample(albedoTex, albedoSampler, input.uv);
  let albedo = input.albedoAlpha.rgb * texColor.rgb;
  let nLenSq = dot(input.worldNormal, input.worldNormal);
  let n = select(vec3f(0.0, 1.0, 0.0), input.worldNormal * inverseSqrt(nLenSq), nLenSq > 1e-12);
  let rawNdotL = dot(n, camera.sunDir.xyz);
  let shaded = shadeSurface(albedo, n, rawNdotL, input.worldPos, input.unlit, 1.0);
  let rgb = clamp(mix(shaded, camera.fog.rgb, input.fogT) + dither(input.position.xy), vec3f(0.0), vec3f(1.0));
  return vec4f(rgb, input.albedoAlpha.a * texColor.a);
}
@fragment fn fragmentAdditive(input: Output) -> @location(0) vec4f {
  let texColor = textureSample(albedoTex, albedoSampler, input.uv);
  let albedo = input.albedoAlpha.rgb * texColor.rgb;
  let nLenSq = dot(input.worldNormal, input.worldNormal);
  let n = select(vec3f(0.0, 1.0, 0.0), input.worldNormal * inverseSqrt(nLenSq), nLenSq > 1e-12);
  let rawNdotL = dot(n, camera.sunDir.xyz);
  let shaded = shadeSurface(albedo, n, rawNdotL, input.worldPos, input.unlit, 1.0);
  let rgb = shaded * (1.0 - input.fogT * 0.65);
  return vec4f(rgb, input.albedoAlpha.a * texColor.a);
}
`

const shader = shaderHeader + unskinnedVertexWgsl + shaderFragment
const skinnedShader = shaderHeader + skinnedVertexWgsl + shaderFragment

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
  options: { allowFallback?: boolean; antialias?: boolean } = {}
): Promise<MeshBackend | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) return null
  const { label: gpuInfo, isSoftware } = describeGpuAdapter(adapter)
  if (isSoftware && !options.allowFallback) return null
  const device = await adapter.requestDevice()
  try {
    const format = navigator.gpu.getPreferredCanvasFormat()
    const sampleCount = isSoftware || options.antialias === false ? 1 : 4
    const module = device.createShaderModule({ code: shader })
    const vertexBuffers: GPUVertexBufferLayout[] = [
      { arrayStride: 44, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 6, offset: 24, format: 'float32x3' },
        { shaderLocation: 7, offset: 36, format: 'float32x2' }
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
    const texBindLayout = hasExplicitLayout
      ? device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
          ]
        })
      : undefined
    const shadowBindLayout = hasExplicitLayout
      ? device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }]
        })
      : undefined
    const layout: GPUPipelineLayout | 'auto' = bindLayout && texBindLayout
      ? device.createPipelineLayout({ bindGroupLayouts: [bindLayout, texBindLayout] })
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
        ...(sampleCount > 1 ? { multisample: { count: sampleCount } } : {}),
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
            format: 'depth16unorm',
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

    const targetShadowSize = () => Math.min(
      device.limits.maxTextureDimension2D,
      Math.max(64, Math.round(lighting.shadowResolution || SHADOW_MAP_SIZE))
    )

    let shadowTex: GPUTexture | undefined
    let shadowView: GPUTextureView | undefined
    let shadowSampler: GPUSampler | undefined
    let bindGroup: GPUBindGroup
    let shadowBindGroup: GPUBindGroup | undefined
    let shadowSizeActive = 0

    function writeLightingUniforms() {
      device.queue.writeBuffer(
        camera,
        64,
        gpuLightingUniforms(lighting, hasShadowSupport, shadowDisabledScratch, shadowsEnabled ? shadowSizeActive : 0)
      )
    }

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
        format: 'depth16unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
      })
      shadowView = shadowTex.createView()
      shadowSizeActive = size
      shadowSampler ??= device.createSampler({
        compare: 'less',
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge'
      })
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
    rebuildBindGroups(shadowsEnabled ? targetShadowSize() : 1)
    writeLightingUniforms()

    const rawContext = canvas.getContext('webgpu')
    if (!rawContext) throw new Error('Could not acquire WebGPU canvas context')
    const context: GPUCanvasContext = rawContext
    context.configure({ device, format, alphaMode: 'opaque' })
    const meshes = new Map<Mesh, GPUBuffer>()
    const skinBuffers = new Map<Mesh, GPUBuffer>()
    type GpuBatchEntry = BatchUploadState & {
      buffer: GPUBuffer
      boneBuffer?: GPUBuffer
      boneBindGroup?: GPUBindGroup
      boneRevision?: number
    }
    const buffers = new Map<InstanceBatch, GpuBatchEntry>()
    const hasTextureSupport = hasShadowSupport && typeof device.queue.writeTexture === 'function'
    const gpuTextures = new Map<Texture, { texture: GPUTexture; bindGroup: GPUBindGroup }>()
    const gpuSamplers = new Map<string, GPUSampler>()
    let defaultWhiteTex: GPUTexture | undefined
    let defaultTexBg: GPUBindGroup | null = null

    function getGpuSampler(filter: 'linear' | 'nearest', wrap: 'repeat' | 'clamp'): GPUSampler {
      const key = `${filter}:${wrap}`
      let s = gpuSamplers.get(key)
      if (!s) {
        const addr: GPUAddressMode = wrap === 'clamp' ? 'clamp-to-edge' : 'repeat'
        s = device.createSampler({
          magFilter: filter,
          minFilter: filter,
          addressModeU: addr,
          addressModeV: addr
        })
        gpuSamplers.set(key, s)
      }
      return s
    }

    if (hasTextureSupport) {
      defaultWhiteTex = device.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: (GPUTextureUsage.TEXTURE_BINDING ?? 4) | (GPUTextureUsage.COPY_DST ?? 2)
      })
      device.queue.writeTexture(
        { texture: defaultWhiteTex },
        new Uint8Array([255, 255, 255, 255]),
        { bytesPerRow: 4, rowsPerImage: 1 },
        [1, 1]
      )
      defaultTexBg = device.createBindGroup({
        layout: texBindLayout ?? opaquePipe.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: defaultWhiteTex.createView() },
          { binding: 1, resource: getGpuSampler('linear', 'repeat') }
        ]
      })
    }

    function getTextureBindGroup(tex: Texture | undefined): GPUBindGroup | null {
      if (!hasTextureSupport) return null
      if (!tex) return defaultTexBg
      let entry = gpuTextures.get(tex)
      if (!entry) {
        const gpuTex = device.createTexture({
          size: [tex.width, tex.height],
          format: 'rgba8unorm',
          usage: (GPUTextureUsage.TEXTURE_BINDING ?? 4) | (GPUTextureUsage.COPY_DST ?? 2)
        })
        device.queue.writeTexture(
          { texture: gpuTex },
          tex.data,
          { bytesPerRow: tex.width * 4, rowsPerImage: tex.height },
          [tex.width, tex.height]
        )
        const bg = device.createBindGroup({
          layout: texBindLayout ?? opaquePipe.getBindGroupLayout(1),
          entries: [
            { binding: 0, resource: gpuTex.createView() },
            { binding: 1, resource: getGpuSampler(tex.filter ?? 'linear', tex.wrap ?? 'repeat') }
          ]
        })
        entry = { texture: gpuTex, bindGroup: bg }
        gpuTextures.set(tex, entry)
      }
      return entry.bindGroup
    }

    const skinnedVertexBuffers: GPUVertexBufferLayout[] = [
      ...vertexBuffers,
      {
        arrayStride: 20,
        attributes: [
          { shaderLocation: 8, offset: 0, format: 'uint8x4' },
          { shaderLocation: 9, offset: 4, format: 'float32x4' }
        ]
      }
    ]
    let boneBindLayout: GPUBindGroupLayout | null = null
    let skinnedPipelines: Record<BlendMode, GPURenderPipeline> | null = null
    let skinnedShadowPipe: GPURenderPipeline | null = null
    let skinnedInitAttempted = false

    function ensureSkinnedPipelines(): boolean {
      if (skinnedPipelines) return true
      if (skinnedInitAttempted || typeof device.createRenderPipeline !== 'function') return false
      skinnedInitAttempted = true
      const skinModule = device.createShaderModule({ code: skinnedShader })
      boneBindLayout = hasExplicitLayout
        ? device.createBindGroupLayout({
            entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }]
          })
        : null
      const skinnedLayout: GPUPipelineLayout | 'auto' = bindLayout && texBindLayout && boneBindLayout
        ? device.createPipelineLayout({ bindGroupLayouts: [bindLayout, texBindLayout, boneBindLayout] })
        : 'auto'
      const skinnedShadowLayout: GPUPipelineLayout | 'auto' = shadowBindLayout && texBindLayout && boneBindLayout
        ? device.createPipelineLayout({ bindGroupLayouts: [shadowBindLayout, texBindLayout, boneBindLayout] })
        : 'auto'
      const makeSkinnedPipe = (
        entryPoint: string,
        blend?: GPUBlendState,
        depthWriteEnabled = true,
        depthBias = 0,
        depthBiasSlopeScale = 0
      ) =>
        device.createRenderPipeline({
          layout: skinnedLayout,
          vertex: { module: skinModule, entryPoint: 'vertex', buffers: skinnedVertexBuffers },
          fragment: { module: skinModule, entryPoint, targets: [{ format, ...(blend ? { blend } : {}) }] },
          primitive: { topology: 'triangle-list', cullMode: 'back' },
          ...(sampleCount > 1 ? { multisample: { count: sampleCount } } : {}),
          depthStencil: {
            format: 'depth24plus',
            depthWriteEnabled,
            depthCompare: 'less',
            ...(depthBias || depthBiasSlopeScale ? { depthBias, depthBiasSlopeScale } : {})
          }
        })
      skinnedPipelines = {
        opaque: makeSkinnedPipe('fragmentOpaque', undefined, true),
        alpha: makeSkinnedPipe('fragmentAlpha', {
          color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
        }, false, -1, -1),
        additive: makeSkinnedPipe('fragmentAdditive', {
          color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
          alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }
        }, false)
      }
      if (!boneBindLayout) {
        boneBindLayout = skinnedPipelines.opaque.getBindGroupLayout(2)
      }
      if (hasShadowSupport) {
        skinnedShadowPipe = device.createRenderPipeline({
          layout: skinnedShadowLayout,
          vertex: { module: skinModule, entryPoint: 'shadowVertex', buffers: skinnedVertexBuffers },
          primitive: { topology: 'triangle-list', cullMode: 'back' },
          depthStencil: {
            format: 'depth16unorm',
            depthWriteEnabled: true,
            depthCompare: 'less',
            depthBias: 2,
            depthBiasSlopeScale: 2
          }
        })
      }
      return true
    }

    function skinVertexBuffer(mesh: Mesh): GPUBuffer {
      let buffer = skinBuffers.get(mesh)
      if (!buffer) {
        if (!mesh.skin) throw new RangeError('Mesh has no skin data')
        const packed = packSkinVertices(mesh.skin, mesh.vertexCount)
        const byteSize = Math.max(4, Math.ceil(packed.byteLength / 4) * 4)
        buffer = device.createBuffer({
          size: byteSize, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true
        })
        if (packed.byteLength > 0) {
          new Uint8Array(buffer.getMappedRange(), 0, packed.byteLength).set(new Uint8Array(packed))
        }
        buffer.unmap()
        skinBuffers.set(mesh, buffer)
      }
      return buffer
    }

    function ensureBoneBindGroup(batch: InstanceBatch, entry: GpuBatchEntry, stats: RenderStats): GPUBindGroup | null {
      const jm = batch.jointMatrices
      if (!jm || jm.length < 16 || !boneBindLayout) return null
      if (!entry.boneBuffer || !entry.boneBindGroup) {
        entry.boneBuffer = device.createBuffer({
          size: MAX_SKIN_BONES * 64,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })
        entry.boneBindGroup = device.createBindGroup({
          layout: boneBindLayout,
          entries: [{ binding: 0, resource: { buffer: entry.boneBuffer } }]
        })
        entry.boneRevision = -1
      }
      const rev = batch.jointRevision ?? -2
      if (entry.boneRevision !== rev || rev === -2) {
        const floatCount = Math.min(jm.length, MAX_SKIN_BONES * 16)
        device.queue.writeBuffer(entry.boneBuffer, 0, jm, 0, floatCount)
        entry.boneRevision = rev
        stats.uploadBytes += floatCount * 4
      }
      return entry.boneBindGroup
    }
    let batchSorter: ReturnType<typeof createAlphaSorter> | undefined
    const getBatchSorter = () => (batchSorter ??= createAlphaSorter(16))
    const instanceSorter = createAlphaSorter(32)
    let depth: GPUTexture | undefined
    let depthView: GPUTextureView | undefined
    let msaaTex: GPUTexture | undefined
    let msaaView: GPUTextureView | undefined
    const cameraTracker = createCameraTracker()
    const shadowTracker = createShadowCasterTracker()

    function vertexBuffer(mesh: Mesh): GPUBuffer {
      let buffer = meshes.get(mesh)
      if (!buffer) {
        const packed = packMeshVertices(mesh)
        const byteSize = Math.max(4, Math.ceil(packed.byteLength / 4) * 4)
        buffer = device.createBuffer({
          size: byteSize, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true
        })
        if (packed.byteLength > 0) {
          new Float32Array(buffer.getMappedRange(), 0, packed.length).set(packed)
        }
        buffer.unmap()
        meshes.set(mesh, buffer)
      }
      return buffer
    }

    function ensureInstanceBuffer(
      batch: InstanceBatch,
      blend: BlendMode,
      matrix: Matrix,
      stats: RenderStats
    ): GpuBatchEntry | null {
      const size = batch.count * INSTANCE_SIZE * 4
      if (size === 0) return null
      if (size > device.limits.maxBufferSize) {
        throw new RangeError('Instance batch exceeds WebGPU maxBufferSize')
      }
      let entry = buffers.get(batch)
      if (!entry || entry.buffer.size < size) {
        const prevSize = entry ? entry.buffer.size : 0
        entry?.buffer.destroy()
        const maxBuf = Math.floor(device.limits.maxBufferSize / 4) * 4
        const target = Math.max(batch.data.byteLength, size, prevSize * 2)
        const capacity = Math.min(maxBuf, Math.max(4, Math.ceil(target / 4) * 4))
        const prevBoneBuffer = entry?.boneBuffer
        const prevBoneBindGroup = entry?.boneBindGroup
        const prevBoneRevision = entry?.boneRevision
        entry = {
          buffer: device.createBuffer({ size: capacity, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
          revision: -1,
          boneBuffer: prevBoneBuffer,
          boneBindGroup: prevBoneBindGroup,
          boneRevision: prevBoneRevision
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

    // Hoisted active-pass state for zero-allocation drawBatch callback
    let activePass: GPURenderPassEncoder | null = null
    let activeMatrix: Matrix | null = null
    let activeStats: RenderStats | null = null
    let lastMesh: Mesh | undefined
    let lastSkinMesh: Mesh | undefined
    let lastBlend: BlendMode | undefined
    let lastSkinned: boolean | undefined
    let lastInstanceBuf: GPUBuffer | undefined
    let lastTexBg: GPUBindGroup | null | undefined
    let lastBoneBg: GPUBindGroup | undefined

    function drawBatch(batch: InstanceBatch): void {
      if (!activePass || !activeMatrix || !activeStats || !batch.count || !batch.mesh.vertexCount) return
      const blend: BlendMode = batch.blend ?? 'opaque'
      const wantsSkin = Boolean(batch.mesh.skin && batch.jointMatrices && batch.jointMatrices.length >= 16)
      const isSkinned = wantsSkin && ensureSkinnedPipelines()
      if (blend !== lastBlend || isSkinned !== lastSkinned) {
        activePass.setPipeline(isSkinned && skinnedPipelines ? skinnedPipelines[blend] : pipelines[blend])
        lastBlend = blend
        lastSkinned = isSkinned
      }
      const texBg = getTextureBindGroup(batch.texture)
      if (texBg && texBg !== lastTexBg) {
        activePass.setBindGroup(1, texBg)
        lastTexBg = texBg
      }
      const entry = ensureInstanceBuffer(batch, blend, activeMatrix, activeStats)
      if (!entry) return
      if (isSkinned) {
        const boneBg = ensureBoneBindGroup(batch, entry, activeStats)
        if (boneBg && boneBg !== lastBoneBg) {
          activePass.setBindGroup(2, boneBg)
          lastBoneBg = boneBg
        }
        if (lastSkinMesh !== batch.mesh) {
          activePass.setVertexBuffer(2, skinVertexBuffer(batch.mesh))
          lastSkinMesh = batch.mesh
        }
      }
      if (lastMesh !== batch.mesh) {
        activePass.setVertexBuffer(0, vertexBuffer(batch.mesh))
        lastMesh = batch.mesh
      }
      if (lastInstanceBuf !== entry.buffer) {
        activePass.setVertexBuffer(1, entry.buffer)
        lastInstanceBuf = entry.buffer
      }
      activePass.draw(batch.mesh.vertexCount, batch.count)
    }

    // Procedural backdrop & post-process state (allocated lazily; zero overhead when unused)
    interface GpuShaderEntry {
      shader: ProceduralShader
      pipeline: GPURenderPipeline | null
      uniformBuffer: GPUBuffer | null
      bindGroup: GPUBindGroup | null
      sceneBgView0?: GPUTextureView
      sceneBg0?: GPUBindGroup
      sceneBgView1?: GPUTextureView
      sceneBg1?: GPUBindGroup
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
    let blitBindLayout: GPUBindGroupLayout | null = null
    let blitPipelineLayout: GPUPipelineLayout | null = null
    function ensureBlitLayout(): { bindLayout: GPUBindGroupLayout; pipelineLayout: GPUPipelineLayout } | null {
      if (!hasExplicitLayout) return null
      if (!blitBindLayout || !blitPipelineLayout) {
        blitBindLayout = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } }
          ]
        })
        blitPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [blitBindLayout] })
      }
      return { bindLayout: blitBindLayout, pipelineLayout: blitPipelineLayout }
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
    let blitShaderModule: GPUShaderModule | null = null
    let blitPipelineDepth: GPURenderPipeline | null = null
    let blitPipelineSky: GPURenderPipeline | null = null
    let blitPipelineNoDepth: GPURenderPipeline | null = null
    let backdropBlitBgView: GPUTextureView | undefined
    let backdropBlitBgPipe: GPURenderPipeline | null = null
    let backdropBlitBg: GPUBindGroup | null = null
    let fallbackBlitBgView0: GPUTextureView | undefined
    let fallbackBlitBg0: GPUBindGroup | null = null
    let fallbackBlitBgView1: GPUTextureView | undefined
    let fallbackBlitBg1: GPUBindGroup | null = null
    const shaderStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now()

    // Lazily initialized render-pass descriptors & submit scratch array (zero per-frame allocations)
    let shadowDepthAttachment: GPURenderPassDepthStencilAttachment | null = null
    let shadowPassDesc: GPURenderPassDescriptor | null = null
    let backdropColorAttachment: GPURenderPassColorAttachment | null = null
    let backdropPassDesc: GPURenderPassDescriptor | null = null
    const backdropClearColor: GPUColorDict = { r: 0, g: 0, b: 0, a: 1 }
    let mainColorAttachment: GPURenderPassColorAttachment | null = null
    let mainDepthAttachment: GPURenderPassDepthStencilAttachment | null = null
    let mainPassDesc: GPURenderPassDescriptor | null = null
    const mainClearColor: GPUColorDict = { r: 0, g: 0, b: 0, a: 1 }
    let postColorAttachment: GPURenderPassColorAttachment | null = null
    let postPassDesc: GPURenderPassDescriptor | null = null
    const postClearColor: GPUColorDict = { r: 0, g: 0, b: 0, a: 1 }
    const submitList: GPUCommandBuffer[] = []

    function setGpuColor(dst: GPUColorDict, src: readonly [number, number, number, number]): GPUColorDict {
      dst.r = src[0]
      dst.g = src[1]
      dst.b = src[2]
      dst.a = src[3]
      return dst
    }

    function encodeShadowPass(
      encoder: GPUCommandEncoder,
      view: GPUTextureView,
      casters: readonly InstanceBatch[],
      matrix: Matrix,
      stats: RenderStats
    ): void {
      if (!shadowPipe || !shadowBindGroup) return
      if (!shadowDepthAttachment || !shadowPassDesc) {
        shadowDepthAttachment = { view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
        shadowPassDesc = { colorAttachments: [], depthStencilAttachment: shadowDepthAttachment }
      } else {
        shadowDepthAttachment.view = view
      }
      const spass = encoder.beginRenderPass(shadowPassDesc)
      spass.setPipeline(shadowPipe)
      spass.setBindGroup(0, shadowBindGroup)
      let sLastMesh: Mesh | undefined
      let sLastSkinMesh: Mesh | undefined
      let sLastInstanceBuf: GPUBuffer | undefined
      let sLastSkinned = false
      let sLastBoneBg: GPUBindGroup | undefined
      for (let i = 0; i < casters.length; i++) {
        const batch = casters[i]
        if ((batch.blend ?? 'opaque') !== 'opaque' || batch.castsShadows === false || !batch.count || !batch.mesh.vertexCount) continue
        const entry = ensureInstanceBuffer(batch, 'opaque', matrix, stats)
        if (!entry) continue
        const wantsSkin = Boolean(batch.mesh.skin && batch.jointMatrices && batch.jointMatrices.length >= 16)
        const isSkinned = wantsSkin && ensureSkinnedPipelines() && skinnedShadowPipe !== null
        if (isSkinned !== sLastSkinned) {
          spass.setPipeline(isSkinned && skinnedShadowPipe ? skinnedShadowPipe : shadowPipe)
          sLastSkinned = isSkinned
        }
        if (isSkinned) {
          if (defaultTexBg) spass.setBindGroup(1, defaultTexBg)
          const boneBg = ensureBoneBindGroup(batch, entry, stats)
          if (boneBg && boneBg !== sLastBoneBg) {
            spass.setBindGroup(2, boneBg)
            sLastBoneBg = boneBg
          }
          if (sLastSkinMesh !== batch.mesh) {
            spass.setVertexBuffer(2, skinVertexBuffer(batch.mesh))
            sLastSkinMesh = batch.mesh
          }
        }
        if (sLastMesh !== batch.mesh) {
          spass.setVertexBuffer(0, vertexBuffer(batch.mesh))
          sLastMesh = batch.mesh
        }
        if (sLastInstanceBuf !== entry.buffer) {
          spass.setVertexBuffer(1, entry.buffer)
          sLastInstanceBuf = entry.buffer
        }
        spass.draw(batch.mesh.vertexCount, batch.count)
      }
      spass.end()
    }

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
  return BlitOut(vec4f(x, y, 1.0, 1.0), vec2f(x * 0.5 + 0.5, 0.5 - y * 0.5));
}
@fragment fn fsMain(in: BlitOut) -> @location(0) vec4f {
  return textureSampleLevel(blitTex, blitSamp, in.uv, 0.0);
}
`

    function ensureLinearSampler(): GPUSampler | null {
      if (!linearSampler && typeof device.createSampler === 'function') {
        linearSampler = device.createSampler({
          magFilter: 'linear',
          minFilter: 'linear',
          addressModeU: 'clamp-to-edge',
          addressModeV: 'clamp-to-edge'
        })
      }
      return linearSampler
    }

    function ensureBlitPipeline(depthMode: 'none' | 'always' | 'sky'): GPURenderPipeline | null {
      const cached = depthMode === 'sky' ? blitPipelineSky : depthMode === 'always' ? blitPipelineDepth : blitPipelineNoDepth
      if (cached) return cached
      if (typeof device.createRenderPipeline !== 'function') return null
      const withDepth = depthMode !== 'none'
      try {
        blitShaderModule ??= device.createShaderModule({ code: BLIT_WGSL })
        const blitLayout = ensureBlitLayout()
        const pipe = device.createRenderPipeline({
          layout: blitLayout ? blitLayout.pipelineLayout : 'auto',
          vertex: { module: blitShaderModule, entryPoint: 'vsMain' },
          fragment: { module: blitShaderModule, entryPoint: 'fsMain', targets: [{ format }] },
          primitive: { topology: 'triangle-list' },
          ...(withDepth && sampleCount > 1 ? { multisample: { count: sampleCount } } : {}),
          ...(withDepth ? {
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: false,
              depthCompare: depthMode === 'sky' ? 'less-equal' : 'always'
            }
          } : {})
        })
        if (depthMode === 'sky') blitPipelineSky = pipe
        else if (depthMode === 'always') blitPipelineDepth = pipe
        else blitPipelineNoDepth = pipe
        return pipe
      } catch {
        return null
      }
    }

    function pruneDisposedShaders(): void {
      if (shaderEntries.size === 0) return
      for (const [key, entry] of shaderEntries) {
        if (entry.shader.disposed) {
          entry.uniformBuffer?.destroy()
          entry.uniformBuffer = null
          entry.pipeline = null
          entry.bindGroup = null
          entry.sceneBgView0 = undefined
          entry.sceneBg0 = undefined
          entry.sceneBgView1 = undefined
          entry.sceneBg1 = undefined
          entry.failed = true
          shaderEntries.delete(key)
        }
      }
    }

    function ensureGpuShaderEntry(shader: ProceduralShader, depthMode: 'none' | 'always' | 'sky'): GpuShaderEntry | null {
      const key = `${shader.id}:${depthMode}`
      if (shader.disposed) {
        const existing = shaderEntries.get(key)
        if (existing) {
          existing.uniformBuffer?.destroy()
          existing.uniformBuffer = null
          existing.failed = true
          shaderEntries.delete(key)
        }
        return null
      }
      let entry = shaderEntries.get(key)
      if (entry) return entry.failed || !entry.pipeline || !entry.uniformBuffer ? null : entry
      const withDepth = depthMode !== 'none'
      let uniformBuffer: GPUBuffer | null = null
      try {
        const compiled = shader.compile('wgsl')
        const samplesScene = compiled.code.includes('@binding(1)')
        const mod = device.createShaderModule({ code: compiled.code })
        const byteSize = Math.max(64, compiled.reflection.uniformBufferFloats * 4)
        uniformBuffer = device.createBuffer({
          size: byteSize,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })
        const sceneLayout = samplesScene ? ensurePostSceneLayout() : null
        const desc: GPURenderPipelineDescriptor = {
          layout: sceneLayout ? sceneLayout.pipelineLayout : 'auto',
          vertex: { module: mod, entryPoint: 'vsMain' },
          fragment: { module: mod, entryPoint: 'fsMain', targets: [{ format }] },
          primitive: { topology: 'triangle-list' },
          ...(withDepth && sampleCount > 1 ? { multisample: { count: sampleCount } } : {}),
          ...(withDepth ? {
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: false,
              depthCompare: depthMode === 'sky' ? 'less-equal' : 'always'
            }
          } : {})
        }
        if (typeof device.createRenderPipeline === 'function') {
          const pipe = device.createRenderPipeline(desc)
          const bg = samplesScene
            ? null
            : device.createBindGroup({
                layout: pipe.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer: uniformBuffer } }]
              })
          entry = { shader, pipeline: pipe, uniformBuffer, bindGroup: bg, samplesScene }
          shaderEntries.set(key, entry)
          return entry
        }
        entry = { shader, pipeline: null, uniformBuffer, bindGroup: null, samplesScene, pending: true }
        shaderEntries.set(key, entry)
        device.createRenderPipelineAsync(desc).then(pipe => {
          if (gpuDisposed || !entry || entry.failed || entry.shader.disposed || !entry.uniformBuffer) {
            if (entry && entry.shader.disposed && entry.uniformBuffer) {
              entry.uniformBuffer.destroy()
              entry.uniformBuffer = null
              shaderEntries.delete(key)
            }
            return
          }
          entry.pipeline = pipe
          entry.pending = false
          if (!samplesScene) {
            entry.bindGroup = device.createBindGroup({
              layout: pipe.getBindGroupLayout(0),
              entries: [{ binding: 0, resource: { buffer: entry.uniformBuffer } }]
            })
          }
        }).catch(() => {
          if (entry) {
            entry.failed = true
            entry.pending = false
            entry.uniformBuffer?.destroy()
            entry.uniformBuffer = null
          }
        })
        return null
      } catch (error) {
        uniformBuffer?.destroy()
        console.warn(`Failed to compile WebGPU procedural shader "${shader.label}"`, error)
        shaderEntries.set(key, { shader, pipeline: null, uniformBuffer: null, bindGroup: null, samplesScene: false, failed: true })
        return null
      }
    }

    function invalidatePostBindGroups(): void {
      for (const entry of shaderEntries.values()) {
        entry.sceneBgView0 = undefined
        entry.sceneBg0 = undefined
        entry.sceneBgView1 = undefined
        entry.sceneBg1 = undefined
      }
      fallbackBlitBgView0 = undefined
      fallbackBlitBg0 = null
      fallbackBlitBgView1 = undefined
      fallbackBlitBg1 = null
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
        invalidatePostBindGroups()
      }
      if (needSecond && !postTex1) {
        postTex1 = device.createTexture({ size: [w, h], format, usage })
        postView1 = postTex1.createView()
        invalidatePostBindGroups()
      }
    }

    function getPostSceneBindGroup(
      entry: GpuShaderEntry,
      pipe: GPURenderPipeline,
      uniformBuffer: GPUBuffer,
      srcView: GPUTextureView,
      samp: GPUSampler
    ): GPUBindGroup {
      if (entry.sceneBgView0 === srcView && entry.sceneBg0) return entry.sceneBg0
      if (entry.sceneBgView1 === srcView && entry.sceneBg1) return entry.sceneBg1
      const bg = device.createBindGroup({
        layout: ensurePostSceneLayout()?.bindLayout ?? pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: srcView },
          { binding: 2, resource: samp }
        ]
      })
      if (!entry.sceneBg0) {
        entry.sceneBgView0 = srcView
        entry.sceneBg0 = bg
      } else {
        entry.sceneBgView1 = srcView
        entry.sceneBg1 = bg
      }
      return bg
    }

    function getFallbackBlitBindGroup(pipe: GPURenderPipeline, srcView: GPUTextureView, samp: GPUSampler): GPUBindGroup {
      if (fallbackBlitBgView0 === srcView && fallbackBlitBg0) return fallbackBlitBg0
      if (fallbackBlitBgView1 === srcView && fallbackBlitBg1) return fallbackBlitBg1
      const bg = device.createBindGroup({
        layout: ensureBlitLayout()?.bindLayout ?? pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: srcView },
          { binding: 1, resource: samp }
        ]
      })
      if (!fallbackBlitBg0) {
        fallbackBlitBgView0 = srcView
        fallbackBlitBg0 = bg
      } else {
        fallbackBlitBgView1 = srcView
        fallbackBlitBg1 = bg
      }
      return bg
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
        if (!shader || (shader.resolutionScale === 1 && shader.fps === undefined)) {
          backdropTex?.destroy()
          backdropTex = undefined
          backdropView = undefined
          backdropW = 0
          backdropH = 0
          backdropBlitBgView = undefined
          backdropBlitBgPipe = null
          backdropBlitBg = null
          backdropColorAttachment = null
          backdropPassDesc = null
        }
        pruneDisposedShaders()
      },
      setPostProcess(shaders) {
        postShaders = shaders
        if (shaders.length === 0) {
          postTex0?.destroy()
          postTex1?.destroy()
          postTex0 = undefined
          postView0 = undefined
          postTex1 = undefined
          postView1 = undefined
          postW = 0
          postH = 0
          invalidatePostBindGroups()
        } else if (shaders.length === 1 && postTex1) {
          postTex1.destroy()
          postTex1 = undefined
          postView1 = undefined
          invalidatePostBindGroups()
        }
        pruneDisposedShaders()
      },
      draw(matrix, clear, visible, stats, shadowCasters, alphaBatchesSorted) {
        pruneDisposedShaders()
        if (canvas.width <= 0 || canvas.height <= 0) return
        if (cameraTracker.update(matrix)) {
          device.queue.writeBuffer(camera, 0, matrix)
        }
        if (!depth || !depthView || depth.width !== canvas.width || depth.height !== canvas.height) {
          depth?.destroy()
          msaaTex?.destroy()
          depth = device.createTexture({
            size: [canvas.width, canvas.height],
            format: 'depth24plus',
            ...(sampleCount > 1 ? { sampleCount } : {}),
            usage: GPUTextureUsage.RENDER_ATTACHMENT
          })
          depthView = depth.createView()
          if (sampleCount > 1) {
            msaaTex = device.createTexture({
              size: [canvas.width, canvas.height],
              format,
              sampleCount,
              usage: GPUTextureUsage.RENDER_ATTACHMENT
            })
            msaaView = msaaTex.createView()
          } else {
            msaaTex = undefined
            msaaView = undefined
          }
        }
        if (shadowsEnabled && hasShadowSupport) {
          const wantSize = targetShadowSize()
          if (shadowSizeActive !== wantSize) {
            rebuildBindGroups(wantSize)
            writeLightingUniforms()
            shadowTracker.markDirty()
          }
        }

        const encoder = device.createCommandEncoder()

        // Tier 2 Directional Shadow Pass (cached until light or caster batch revisions change)
        if (shadowsEnabled && shadowPipe && shadowView && shadowBindGroup) {
          const casters = shadowCasters ?? visible
          if (shadowTracker.needsUpdate(casters)) {
            encodeShadowPass(encoder, shadowView, casters, matrix, stats)
            shadowTracker.commit(casters)
          }
        }

        const usePost = postShaders.length > 0 && ensureLinearSampler() !== null
        if (usePost) {
          ensurePostTargets(canvas.width, canvas.height, postShaders.length > 1)
        }
        const nowMs = (backdropShader || usePost) ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : 0
        const timeSec = (nowMs - shaderStartMs) * 0.001

        // Check whether all opaque batches precede translucent batches so we can draw the sky backdrop
        // AFTER opaques at z=1.0 with 'less-equal' Early-Z rejection.
        const hasBackdrop = Boolean(backdropShader && !backdropShader.disposed)
        let canSkyLast = hasBackdrop
        let opaqueSplit = visible.length
        if (hasBackdrop) {
          for (let i = 0; i < visible.length; i++) {
            const bl = visible[i].blend ?? 'opaque'
            if (bl !== 'opaque') {
              if (opaqueSplit === visible.length) opaqueSplit = i
            } else if (opaqueSplit !== visible.length) {
              canSkyLast = false
              break
            }
          }
        }
        const backdropDepthMode: 'always' | 'sky' = canSkyLast ? 'sky' : 'always'

        // Optional scaled/throttled offscreen backdrop pass
        let scaledBackdropReady = false
        if (backdropShader && !backdropShader.disposed && (backdropShader.resolutionScale !== 1 || backdropShader.fps !== undefined)) {
          const entry = ensureGpuShaderEntry(backdropShader, 'none')
          const samp = ensureLinearSampler()
          const blit = ensureBlitPipeline(backdropDepthMode)
          if (entry && entry.pipeline && entry.bindGroup && entry.uniformBuffer && samp && blit) {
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
              backdropBlitBgView = undefined
              backdropBlitBgPipe = null
              backdropBlitBg = null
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
              if (!backdropColorAttachment || !backdropPassDesc) {
                backdropColorAttachment = { view: backdropView, clearValue: setGpuColor(backdropClearColor, clear), loadOp: 'clear', storeOp: 'store' }
                backdropPassDesc = { colorAttachments: [backdropColorAttachment] }
              } else {
                backdropColorAttachment.view = backdropView
                backdropColorAttachment.clearValue = setGpuColor(backdropClearColor, clear)
              }
              const bpass = encoder.beginRenderPass(backdropPassDesc)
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
        const useMsaa = sampleCount > 1 && Boolean(msaaView)
        const targetColorView = useMsaa && msaaView ? msaaView : mainColorView

        if (!mainColorAttachment || !mainDepthAttachment || !mainPassDesc) {
          mainColorAttachment = {
            view: targetColorView,
            resolveTarget: useMsaa ? mainColorView : undefined,
            clearValue: setGpuColor(mainClearColor, effectiveClear),
            loadOp: 'clear',
            storeOp: useMsaa ? 'discard' : 'store'
          }
          mainDepthAttachment = {
            view: depthView,
            depthClearValue: 1,
            depthLoadOp: 'clear',
            depthStoreOp: 'discard'
          }
          mainPassDesc = {
            colorAttachments: [mainColorAttachment],
            depthStencilAttachment: mainDepthAttachment
          }
        } else {
          mainColorAttachment.view = targetColorView
          mainColorAttachment.resolveTarget = useMsaa ? mainColorView : undefined
          mainColorAttachment.storeOp = useMsaa ? 'discard' : 'store'
          mainColorAttachment.clearValue = setGpuColor(mainClearColor, effectiveClear)
          mainDepthAttachment.view = depthView
        }

        const pass = encoder.beginRenderPass(mainPassDesc)

        function drawMainBackdrop(depthMode: 'always' | 'sky') {
          if (!backdropShader || backdropShader.disposed) return
          if (scaledBackdropReady && backdropView && linearSampler) {
            const blitPipe = ensureBlitPipeline(depthMode)
            if (!blitPipe) return
            if (backdropBlitBgView !== backdropView || !backdropBlitBg || (!hasExplicitLayout && backdropBlitBgPipe !== blitPipe)) {
              backdropBlitBg = device.createBindGroup({
                layout: ensureBlitLayout()?.bindLayout ?? blitPipe.getBindGroupLayout(0),
                entries: [
                  { binding: 0, resource: backdropView },
                  { binding: 1, resource: linearSampler }
                ]
              })
              backdropBlitBgView = backdropView
              backdropBlitBgPipe = blitPipe
            }
            pass.setPipeline(blitPipe)
            pass.setBindGroup(0, backdropBlitBg)
            pass.draw(3, 1)
          } else if (backdropShader.resolutionScale === 1 && backdropShader.fps === undefined) {
            const entry = ensureGpuShaderEntry(backdropShader, depthMode)
            if (entry && entry.pipeline && entry.bindGroup && entry.uniformBuffer) {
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

        if (hasBackdrop && !canSkyLast) {
          drawMainBackdrop('always')
        }

        pass.setBindGroup(0, bindGroup)
        activePass = pass
        activeMatrix = matrix
        activeStats = stats
        lastMesh = undefined
        lastSkinMesh = undefined
        lastBlend = undefined
        lastSkinned = undefined
        lastInstanceBuf = undefined
        lastTexBg = undefined
        lastBoneBg = undefined
        if (hasBackdrop && canSkyLast) {
          for (let i = 0; i < opaqueSplit; i++) drawBatch(visible[i])
          drawMainBackdrop('sky')
          if (opaqueSplit < visible.length) {
            pass.setBindGroup(0, bindGroup)
            lastMesh = undefined
            lastSkinMesh = undefined
            lastBlend = undefined
            lastSkinned = undefined
            lastInstanceBuf = undefined
            lastTexBg = undefined
            lastBoneBg = undefined
            if (alphaBatchesSorted === true) {
              for (let i = opaqueSplit; i < visible.length; i++) drawBatch(visible[i])
            } else {
              forEachOrderedBatch(matrix, visible.slice(opaqueSplit), false, getBatchSorter, drawBatch)
            }
          }
        } else {
          forEachOrderedBatch(matrix, visible, alphaBatchesSorted === true, getBatchSorter, drawBatch)
        }
        activePass = null
        activeMatrix = null
        activeStats = null
        lastMesh = undefined
        lastSkinMesh = undefined
        lastBlend = undefined
        lastSkinned = undefined
        lastInstanceBuf = undefined
        lastTexBg = undefined
        lastBoneBg = undefined
        pass.end()

        // Post-processing passes
        if (usePost && postView0 && linearSampler) {
          let srcView = postView0
          for (let i = 0; i < postShaders.length; i++) {
            const ps = postShaders[i]
            const isLast = i === postShaders.length - 1
            const pingView = (((i + 1) & 1) === 1 ? postView1 : postView0) ?? postView0
            const dstView = isLast ? screenView : pingView
            const entry = !ps.disposed ? ensureGpuShaderEntry(ps, 'none') : null
            const pbg = entry && entry.pipeline && entry.uniformBuffer
              ? (entry.samplesScene ? getPostSceneBindGroup(entry, entry.pipeline, entry.uniformBuffer, srcView, linearSampler) : entry.bindGroup)
              : null
            if (entry && entry.pipeline && entry.uniformBuffer && pbg) {
              const packed = ps.packUniforms(canvas.width, canvas.height, timeSec, lighting.sunDir)
              device.queue.writeBuffer(entry.uniformBuffer, 0, packed)
              if (!postColorAttachment || !postPassDesc) {
                postColorAttachment = { view: dstView, clearValue: setGpuColor(postClearColor, clear), loadOp: 'clear', storeOp: 'store' }
                postPassDesc = { colorAttachments: [postColorAttachment] }
              } else {
                postColorAttachment.view = dstView
                postColorAttachment.clearValue = setGpuColor(postClearColor, clear)
              }
              const ppass = encoder.beginRenderPass(postPassDesc)
              ppass.setPipeline(entry.pipeline)
              ppass.setBindGroup(0, pbg)
              ppass.draw(3, 1)
              ppass.end()
              stats.drawCalls += 1
              stats.triangles += 1
              srcView = dstView
            } else {
              // Fallback passthrough blit so a failed/disposed/pending post shader never leaves the screen blank
              const fallbackBlit = ensureBlitPipeline('none')
              if (fallbackBlit) {
                const fbg = getFallbackBlitBindGroup(fallbackBlit, srcView, linearSampler)
                if (!postColorAttachment || !postPassDesc) {
                  postColorAttachment = { view: dstView, clearValue: setGpuColor(postClearColor, clear), loadOp: 'clear', storeOp: 'store' }
                  postPassDesc = { colorAttachments: [postColorAttachment] }
                } else {
                  postColorAttachment.view = dstView
                  postColorAttachment.clearValue = setGpuColor(postClearColor, clear)
                }
                const fpass = encoder.beginRenderPass(postPassDesc)
                fpass.setPipeline(fallbackBlit)
                fpass.setBindGroup(0, fbg)
                fpass.draw(3, 1)
                fpass.end()
                srcView = dstView
              }
            }
          }
        }

        submitList[0] = encoder.finish()
        device.queue.submit(submitList)
        submitList.length = 0
      },
      setLighting(next) {
        lighting = normalizeLighting(next)
        shadowsEnabled = hasShadowSupport && lighting.shadowsEnabled
        if (shadowsEnabled && hasShadowSupport) {
          const wantSize = targetShadowSize()
          if (shadowSizeActive !== wantSize) rebuildBindGroups(wantSize)
        } else if (!shadowsEnabled && hasShadowSupport && shadowSizeActive > 1) {
          rebuildBindGroups(1)
        }
        shadowTracker.markDirty()
        writeLightingUniforms()
      },
      release(batch) {
        const entry = buffers.get(batch)
        if (entry) {
          entry.buffer.destroy()
          entry.boneBuffer?.destroy()
          buffers.delete(batch)
        }
      },
      releaseMesh(mesh) {
        for (const [batch, entry] of buffers) {
          if (batch.mesh === mesh) {
            entry.buffer.destroy()
            entry.boneBuffer?.destroy()
            buffers.delete(batch)
          }
        }
        meshes.get(mesh)?.destroy()
        meshes.delete(mesh)
        skinBuffers.get(mesh)?.destroy()
        skinBuffers.delete(mesh)
      },
      dispose() {
        gpuDisposed = true
        for (const entry of buffers.values()) {
          entry.buffer.destroy()
          entry.boneBuffer?.destroy()
        }
        for (const buf of meshes.values()) buf.destroy()
        for (const entry of gpuTextures.values()) entry.texture.destroy()
        for (const buf of skinBuffers.values()) buf.destroy()
        for (const entry of shaderEntries.values()) entry.uniformBuffer?.destroy()
        invalidatePostBindGroups()
        shaderEntries.clear()
        buffers.clear()
        meshes.clear()
        gpuTextures.clear()
        gpuSamplers.clear()
        defaultWhiteTex?.destroy()
        defaultWhiteTex = undefined
        defaultTexBg = null
        skinBuffers.clear()
        camera.destroy()
        depth?.destroy()
        msaaTex?.destroy()
        shadowTex?.destroy()
        postTex0?.destroy()
        postTex1?.destroy()
        backdropTex?.destroy()
        shadowTex = undefined
        shadowView = undefined
        depth = undefined
        depthView = undefined
        msaaTex = undefined
        msaaView = undefined
        postTex0 = undefined
        postView0 = undefined
        postTex1 = undefined
        postView1 = undefined
        backdropTex = undefined
        backdropView = undefined
        backdropBlitBgView = undefined
        backdropBlitBgPipe = null
        backdropBlitBg = null
        blitShaderModule = null
        blitPipelineDepth = null
        blitPipelineSky = null
        blitPipelineNoDepth = null
        shadowDepthAttachment = null
        shadowPassDesc = null
        backdropColorAttachment = null
        backdropPassDesc = null
        mainColorAttachment = null
        mainDepthAttachment = null
        mainPassDesc = null
        postColorAttachment = null
        postPassDesc = null
        submitList.length = 0
        context.unconfigure()
        device.destroy()
      }
    }
  } catch (error) {
    device.destroy()
    throw error
  }
}
