/**
 * Procedural GLSL shader API and offscreen WebGL 2 sprite-sheet baker for Ridgetop.
 *
 * Lets any game built with Ridgetop drop in GLSL ES 3.00 fragment shaders
 * (such as `gokayfem/glsl-studies` standalone or modular studies) and use them as:
 *   - World backdrops / skies (`renderer.setBackdrop(shader)`)
 *   - Screen-space post-processing (`renderer.setPostProcess(shader)`)
 *   - Baked animated sprite sheets / textures (`bakeShaderSheet(shader, ...)`)
 *   - Godot 4 `.gdshader` exports (`shader.compile('gdshader')`)
 */

import {
  composeGlslSources,
  FULLSCREEN_GLSL_VERTEX,
  reflectGlslShader,
  SHADER_HEADER_FLOATS,
  transpileGlslShader
} from './glsl-transpile.ts'
import type {
  CompiledShaderResult,
  ShaderMode,
  ShaderReflection,
  ShaderTarget,
  ShaderUniformInfo
} from './glsl-transpile.ts'
import { canvasFromRgbaPixels } from './sprite-sheet.ts'
import type { SpriteAtlasSource, SpriteClip, SpriteSheetImage } from './sprites.ts'
import type { Color, Vec3 } from './types.ts'

export type {
  CompiledShaderResult,
  ShaderMode,
  ShaderReflection,
  ShaderTarget,
  ShaderUniformInfo,
  ShaderUniformType
} from './glsl-transpile.ts'
export { composeGlslSources, GlslTranspileError, reflectGlslShader, transpileGlslShader } from './glsl-transpile.ts'

export type ShaderUniformValue = number | readonly number[]

export interface ProceduralShaderOptions {
  /** Single GLSL ES 3.00 fragment shader source. */
  readonly source?: string
  /** Ordered GLSL ES 3.00 modules to compose (e.g. `[commonGlsl, studyGlsl]`). */
  readonly sources?: readonly string[]
  /** `'backdrop'` (full-screen background before 3D meshes) or `'post'` (samples `uScene`). Default `'backdrop'`. */
  readonly mode?: ShaderMode
  /** Initial custom uniform values matching `uniform` declarations in the GLSL source. */
  readonly uniforms?: Readonly<Record<string, ShaderUniformValue>>
  /** Resolution scale factor (`0.125–2`). Use `0.5` for heavy raymarched clouds/volumes. Default `1`. */
  readonly resolutionScale?: number
  /** Optional update rate cap in frames per second (`0` = render once and cache; omitted = every frame). */
  readonly fps?: number
  /** Fallback clear color used on Canvas 2D when WebGL 2 baking is unavailable or on compile failure. */
  readonly fallbackColor?: Color
  /** Optional human-readable label for diagnostics and profiling. */
  readonly label?: string
}

export interface ProceduralShader {
  readonly id: number
  readonly label: string
  readonly mode: ShaderMode
  readonly resolutionScale: number
  readonly fps: number | undefined
  readonly fallbackColor: Color | undefined
  readonly reflection: ShaderReflection
  readonly uniformRevision: number
  readonly disposed: boolean
  setUniform(name: string, value: ShaderUniformValue): void
  setUniforms(values: Readonly<Record<string, ShaderUniformValue>>): void
  getUniform(name: string): ShaderUniformValue | undefined
  compile(target: ShaderTarget): CompiledShaderResult
  /**
   * Pack built-in header + custom uniforms into a reusable Float32Array (zero allocations on hot path).
   */
  packUniforms(
    width: number,
    height: number,
    timeSeconds: number,
    sunDir?: Vec3,
    cameraPos?: Vec3,
    cameraDir?: Vec3
  ): Float32Array<ArrayBuffer>
  dispose(): void
}

export interface BakeShaderOptions {
  /** Width in pixels of each frame. */
  readonly width: number
  /** Height in pixels of each frame. */
  readonly height: number
  /** Number of animation frames to bake horizontally. Default `1`. */
  readonly frames?: number
  /** Playback frame rate (used to step `uTime` and populate manifest `frameMs`). Default `12`. */
  readonly fps?: number
  /** Starting `uTime` in seconds. Default `0`. */
  readonly timeOffset?: number
  /** Clip name in the generated sprite manifest. Default `'loop'`. */
  readonly clipName?: string
  /** Manifest `src` filename. Default `'shader-sheet.png'`. */
  readonly src?: string
  /** Optional custom `uSunDir` injected during baking. */
  readonly sunDir?: Vec3
}

export interface BakedShaderPixels {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray<ArrayBuffer>
  readonly manifest: SpriteAtlasSource & { clips: Record<string, SpriteClip> }
}

let nextShaderId = 1

function normalizeUniformValue(info: ShaderUniformInfo, value: ShaderUniformValue, out: Float32Array, offset: number): void {
  if (typeof value === 'number') {
    if (info.components > 1) {
      throw new RangeError(`Uniform '${info.name}' (${info.type}) expects ${info.components} numbers, got a scalar number`)
    }
    if (!Number.isFinite(value)) throw new RangeError(`Uniform '${info.name}' must be finite`)
    out[offset] = value
    out[offset + 1] = 0
    out[offset + 2] = 0
    out[offset + 3] = 0
    return
  }
  if (value.length < info.components) {
    throw new RangeError(`Uniform '${info.name}' (${info.type}) expects at least ${info.components} numbers, got ${value.length}`)
  }
  for (let i = 0; i < info.components; i++) {
    if (!Number.isFinite(value[i])) throw new RangeError(`Uniform '${info.name}' component ${i} must be finite`)
  }
  for (let i = 0; i < 4; i++) {
    out[offset + i] = i < info.components ? value[i] : 0
  }
}

export function createShader(options: ProceduralShaderOptions): ProceduralShader {
  const rawSources = options.sources ?? (options.source !== undefined ? [options.source] : [])
  if (rawSources.length === 0) {
    throw new RangeError('createShader requires either `source` or a non-empty `sources` array')
  }
  const mode: ShaderMode = options.mode ?? 'backdrop'
  if (mode !== 'backdrop' && mode !== 'post') {
    throw new RangeError(`Unknown shader mode: ${String(mode)}`)
  }
  const resolutionScale = options.resolutionScale ?? 1
  if (!Number.isFinite(resolutionScale) || resolutionScale < 0.125 || resolutionScale > 2) {
    throw new RangeError('resolutionScale must be a finite number in the range 0.125–2')
  }
  const fps = options.fps
  if (fps !== undefined && (!Number.isFinite(fps) || fps < 0)) {
    throw new RangeError('fps must be a non-negative finite number')
  }

  const composed = composeGlslSources(rawSources)
  const reflection = reflectGlslShader(composed, { mode })
  const uniformMap = new Map<string, ShaderUniformInfo>()
  for (const info of reflection.customUniforms) {
    uniformMap.set(info.name, info)
  }

  const packed = new Float32Array(reflection.uniformBufferFloats)
  // Default sunDir
  packed[4] = -0.48
  packed[5] = 0.8
  packed[6] = 0.36
  packed[7] = 0
  // Default cameraPos / cameraDir
  packed[8] = 0; packed[9] = 0; packed[10] = 5; packed[11] = 0
  packed[12] = 0; packed[13] = 0; packed[14] = -1; packed[15] = 0

  const currentValues = new Map<string, number | number[]>()
  const compiledCache = new Map<ShaderTarget, CompiledShaderResult>()
  const id = nextShaderId++
  const label = options.label ?? `shader-${id}`
  let uniformRevision = 1
  let disposed = false

  function setUniformInternal(name: string, value: ShaderUniformValue): void {
    if (disposed) return
    const info = uniformMap.get(name)
    if (!info) return // silently ignore uniforms not declared in this shader so shared uniform maps work
    if (info.floatOffset >= 0) {
      normalizeUniformValue(info, value, packed, info.floatOffset)
    }
    if (typeof value === 'number') {
      currentValues.set(name, value)
    } else {
      const existing = currentValues.get(name)
      if (Array.isArray(existing) && existing.length === value.length) {
        for (let i = 0; i < value.length; i++) existing[i] = value[i]
      } else {
        const copy: number[] = []
        for (let i = 0; i < value.length; i++) copy.push(value[i])
        currentValues.set(name, copy)
      }
    }
    uniformRevision++
  }

  if (options.uniforms) {
    for (const [k, v] of Object.entries(options.uniforms)) {
      setUniformInternal(k, v)
    }
  }

  return {
    id,
    label,
    mode,
    resolutionScale,
    fps,
    fallbackColor: options.fallbackColor,
    reflection,
    get uniformRevision() { return uniformRevision },
    get disposed() { return disposed },
    setUniform: setUniformInternal,
    setUniforms(values) {
      for (const [k, v] of Object.entries(values)) setUniformInternal(k, v)
    },
    getUniform(name) {
      const val = currentValues.get(name)
      return Array.isArray(val) ? [...val] : val
    },
    compile(target) {
      let cached = compiledCache.get(target)
      if (!cached) {
        cached = transpileGlslShader(composed, target, { mode })
        compiledCache.set(target, cached)
      }
      return cached
    },
    packUniforms(width, height, timeSeconds, sunDir, cameraPos, cameraDir) {
      packed[0] = width
      packed[1] = height
      packed[2] = timeSeconds
      packed[3] = 0
      if (sunDir) {
        packed[4] = sunDir[0]; packed[5] = sunDir[1]; packed[6] = sunDir[2]; packed[7] = 0
      } else {
        packed[4] = -0.48; packed[5] = 0.8; packed[6] = 0.36; packed[7] = 0
      }
      if (cameraPos) {
        packed[8] = cameraPos[0]; packed[9] = cameraPos[1]; packed[10] = cameraPos[2]; packed[11] = 0
      } else {
        packed[8] = 0; packed[9] = 0; packed[10] = 5; packed[11] = 0
      }
      if (cameraDir) {
        packed[12] = cameraDir[0]; packed[13] = cameraDir[1]; packed[14] = cameraDir[2]; packed[15] = 0
      } else {
        packed[12] = 0; packed[13] = 0; packed[14] = -1; packed[15] = 0
      }
      return packed
    },
    dispose() {
      disposed = true
      compiledCache.clear()
      currentValues.clear()
    }
  }
}

interface GlCustomUniformBinding {
  readonly loc: WebGLUniformLocation
  readonly type: 'float' | 'int' | 'vec2' | 'vec3' | 'vec4'
  readonly floatOffset: number
}

interface GlProgramUniformBindings {
  readonly uRes: WebGLUniformLocation | null
  readonly iRes: WebGLUniformLocation | null
  readonly uTime: WebGLUniformLocation | null
  readonly iTime: WebGLUniformLocation | null
  readonly uSun: WebGLUniformLocation | null
  readonly uCamPos: WebGLUniformLocation | null
  readonly uCamDir: WebGLUniformLocation | null
  readonly custom: readonly GlCustomUniformBinding[]
  lastW: number
  lastH: number
  lastTime: number
  lastSunX: number; lastSunY: number; lastSunZ: number
  lastCamPosX: number; lastCamPosY: number; lastCamPosZ: number
  lastCamDirX: number; lastCamDirY: number; lastCamDirZ: number
  lastCustomRev: number
}

const glProgramBindingsCache = new WeakMap<WebGLProgram, GlProgramUniformBindings>()

function getGlProgramBindings(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  shader: ProceduralShader
): GlProgramUniformBindings {
  let bindings = glProgramBindingsCache.get(program)
  if (!bindings) {
    const custom: GlCustomUniformBinding[] = []
    for (const info of shader.reflection.customUniforms) {
      if (info.type === 'sampler2D' || info.floatOffset < 0) continue
      const loc = gl.getUniformLocation(program, info.name)
      if (loc) custom.push({ loc, type: info.type, floatOffset: info.floatOffset })
    }
    bindings = {
      uRes: gl.getUniformLocation(program, 'uResolution'),
      iRes: gl.getUniformLocation(program, 'iResolution'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      iTime: gl.getUniformLocation(program, 'iTime'),
      uSun: gl.getUniformLocation(program, 'uSunDir'),
      uCamPos: gl.getUniformLocation(program, 'uCameraPos'),
      uCamDir: gl.getUniformLocation(program, 'uCameraDir'),
      custom,
      lastW: NaN,
      lastH: NaN,
      lastTime: NaN,
      lastSunX: NaN, lastSunY: NaN, lastSunZ: NaN,
      lastCamPosX: NaN, lastCamPosY: NaN, lastCamPosZ: NaN,
      lastCamDirX: NaN, lastCamDirY: NaN, lastCamDirZ: NaN,
      lastCustomRev: -1
    }
    glProgramBindingsCache.set(program, bindings)
  }
  return bindings
}

/**
 * Upload a ProceduralShader's packed uniforms to a compiled WebGL 2 program.
 * Caches uniform locations and last-uploaded values per WebGLProgram so steady-state frames only upload `uTime`.
 */
export function applyGlShaderUniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  shader: ProceduralShader,
  width: number,
  height: number,
  timeSeconds: number,
  sunDir?: Vec3,
  cameraPos?: Vec3,
  cameraDir?: Vec3
): void {
  const packed = shader.packUniforms(width, height, timeSeconds, sunDir, cameraPos, cameraDir)
  const b = getGlProgramBindings(gl, program, shader)
  if (b.lastW !== width || b.lastH !== height) {
    b.lastW = width
    b.lastH = height
    if (b.uRes) gl.uniform2f(b.uRes, width, height)
    if (b.iRes) {
      if (shader.reflection.iResolutionComponents === 2) gl.uniform2f(b.iRes, width, height)
      else gl.uniform3f(b.iRes, width, height, 1)
    }
  }
  if (b.lastTime !== timeSeconds) {
    b.lastTime = timeSeconds
    if (b.uTime) gl.uniform1f(b.uTime, timeSeconds)
    if (b.iTime) gl.uniform1f(b.iTime, timeSeconds)
  }
  if (b.uSun && (b.lastSunX !== packed[4] || b.lastSunY !== packed[5] || b.lastSunZ !== packed[6])) {
    b.lastSunX = packed[4]; b.lastSunY = packed[5]; b.lastSunZ = packed[6]
    gl.uniform3f(b.uSun, packed[4], packed[5], packed[6])
  }
  if (b.uCamPos && (b.lastCamPosX !== packed[8] || b.lastCamPosY !== packed[9] || b.lastCamPosZ !== packed[10])) {
    b.lastCamPosX = packed[8]; b.lastCamPosY = packed[9]; b.lastCamPosZ = packed[10]
    gl.uniform3f(b.uCamPos, packed[8], packed[9], packed[10])
  }
  if (b.uCamDir && (b.lastCamDirX !== packed[12] || b.lastCamDirY !== packed[13] || b.lastCamDirZ !== packed[14])) {
    b.lastCamDirX = packed[12]; b.lastCamDirY = packed[13]; b.lastCamDirZ = packed[14]
    gl.uniform3f(b.uCamDir, packed[12], packed[13], packed[14])
  }

  const rev = shader.uniformRevision
  if (b.lastCustomRev !== rev) {
    b.lastCustomRev = rev
    const custom = b.custom
    for (let i = 0; i < custom.length; i++) {
      const c = custom[i]
      const off = c.floatOffset
      if (c.type === 'float') gl.uniform1f(c.loc, packed[off])
      else if (c.type === 'int') gl.uniform1i(c.loc, Math.round(packed[off]))
      else if (c.type === 'vec2') gl.uniform2f(c.loc, packed[off], packed[off + 1])
      else if (c.type === 'vec3') gl.uniform3f(c.loc, packed[off], packed[off + 1], packed[off + 2])
      else if (c.type === 'vec4') gl.uniform4f(c.loc, packed[off], packed[off + 1], packed[off + 2], packed[off + 3])
    }
  }
}

function compileGlProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const program = gl.createProgram()
  if (!program) throw new Error('Could not create WebGL 2 shader program')
  for (const [type, src] of [[gl.VERTEX_SHADER, vsSrc], [gl.FRAGMENT_SHADER, fsSrc]] as const) {
    const sh = gl.createShader(type)
    if (!sh) {
      gl.deleteProgram(program)
      throw new Error('Could not create WebGL 2 shader')
    }
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? 'WebGL 2 shader compilation failed'
      gl.deleteShader(sh)
      gl.deleteProgram(program)
      throw new Error(log)
    }
    gl.attachShader(program, sh)
    gl.deleteShader(sh)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'WebGL 2 program link failed'
    gl.deleteProgram(program)
    throw new Error(log)
  }
  return program
}

export function isWebGL2Context(ctx: unknown): ctx is WebGL2RenderingContext {
  return typeof ctx === 'object' && ctx !== null && 'createVertexArray' in ctx && 'drawArrays' in ctx
}

/**
 * Bake a procedural GLSL shader into a horizontal RGBA sprite strip by stepping `uTime`
 * across `frames` using an offscreen WebGL 2 canvas.
 */
export function bakeShaderPixels(
  shader: ProceduralShader,
  options: BakeShaderOptions
): BakedShaderPixels {
  if (shader.disposed) throw new Error('Cannot bake a disposed shader')
  if (shader.mode === 'post') throw new RangeError('bakeShaderPixels requires a standalone/backdrop shader, not mode: "post"')
  const { width, height, frames = 1, fps = 12, timeOffset = 0, clipName = 'loop', src = 'shader-sheet.png', sunDir } = options
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    throw new RangeError('bakeShaderPixels requires positive integer width and height')
  }
  if (!Number.isSafeInteger(frames) || frames < 1) {
    throw new RangeError('bakeShaderPixels requires a positive integer frame count')
  }
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new RangeError('bakeShaderPixels requires a positive fps')
  }
  if (!Number.isFinite(timeOffset)) {
    throw new RangeError('bakeShaderPixels requires a finite timeOffset')
  }

  const sheetWidth = width * frames
  const sheetPixels = new Uint8ClampedArray(sheetWidth * height * 4)
  const manifest: SpriteAtlasSource & { clips: Record<string, SpriteClip> } = {
    src,
    frameWidth: width,
    frameHeight: height,
    clips: {
      [clipName]: { column: 0, row: 0, frames, frameMs: Math.max(1, Math.round(1000 / fps)) }
    }
  }

  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
    throw new Error('bakeShaderPixels requires a browser or OffscreenCanvas WebGL 2 environment')
  }

  const glOpts = { alpha: true, antialias: false, preserveDrawingBuffer: true }
  const rawGl: unknown = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height).getContext('webgl2', glOpts)
    : Object.assign(document.createElement('canvas'), { width, height }).getContext('webgl2', glOpts)
  if (!isWebGL2Context(rawGl)) {
    throw new Error('bakeShaderPixels requires WebGL 2 support')
  }
  const gl = rawGl

  const compiled = shader.compile('glsl')
  const program = compileGlProgram(gl, FULLSCREEN_GLSL_VERTEX, compiled.fragment)
  const vao = gl.createVertexArray()
  const frameBuf = new Uint8Array(width * height * 4)
  try {
    gl.viewport(0, 0, width, height)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.useProgram(program)
    gl.bindVertexArray(vao)

    const dt = 1 / fps
    gl.clearColor(0, 0, 0, 0)
    for (let f = 0; f < frames; f++) {
      const t = timeOffset + f * dt
      gl.clear(gl.COLOR_BUFFER_BIT)
      applyGlShaderUniforms(gl, program, shader, width, height, t, sunDir)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, frameBuf)
      // Flip Y from WebGL bottom-left to top-left canvas/PNG coordinates and blit into strip
      for (let y = 0; y < height; y++) {
        const srcRow = (height - 1 - y) * width * 4
        const dstRow = (y * sheetWidth + f * width) * 4
        sheetPixels.set(frameBuf.subarray(srcRow, srcRow + width * 4), dstRow)
      }
    }
  } finally {
    gl.bindVertexArray(null)
    if (vao) gl.deleteVertexArray(vao)
    gl.deleteProgram(program)
    if (typeof gl.getExtension === 'function') {
      const loseExt = gl.getExtension('WEBGL_lose_context')
      if (loseExt && typeof loseExt.loseContext === 'function') loseExt.loseContext()
    }
  }

  return { width: sheetWidth, height, pixels: sheetPixels, manifest }
}

/**
 * Bake a procedural GLSL shader into a `SpriteSheetImage` (`{ image, manifest }`)
 * ready to pass directly to `createSpriteAtlas(canvas, sheet)`.
 */
export function bakeShaderSheet(
  shader: ProceduralShader,
  options: BakeShaderOptions
): SpriteSheetImage {
  const baked = bakeShaderPixels(shader, options)
  const image = canvasFromRgbaPixels(baked.pixels, baked.width, baked.height)
  return { image, manifest: baked.manifest }
}

export interface EmissiveBloomOptions {
  /** Luminance/peak threshold above which emissive pixels emit bloom (default `0.82`, range `0..1.5`). */
  readonly threshold?: number
  /** Soft knee width around `threshold` for smooth highlight roll-in (default `0.14`, range `0..1`). */
  readonly knee?: number
  /** Additive bloom strength multiplier (default `0.42`, range `0..2`). */
  readonly intensity?: number
  /** Sampling radius in pixels for the soft 9-tap halo kernel (default `2.25`, range `0.5..8`). */
  readonly radius?: number
  /** Optional RGB bloom tint multiplier (default `[1, 1, 1]`). */
  readonly tint?: readonly [number, number, number]
  /** Resolution scale factor passed to `createShader` (default `1`). */
  readonly resolutionScale?: number
  /** Optional shader label (default `'emissive-bloom'`). */
  readonly label?: string
}

/**
 * Built-in lightweight 9-tap thresholded emissive bloom post-process shader (GLSL ES 3.00).
 * Transpiles cleanly to WebGL 2 (`glsl`), WebGPU (`wgsl`), and Godot 4 (`gdshader`).
 * Preserves dark/mid-tone silhouettes with zero washout while giving unlit emissive cores a soft halo.
 */
export const EMISSIVE_BLOOM_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform sampler2D uScene;
uniform float uThreshold;
uniform float uKnee;
uniform float uIntensity;
uniform float uRadius;
uniform vec3 uTint;

out vec4 fragColor;

vec3 rtBloomExtract(vec3 col, float threshold, float knee) {
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(col.r, max(col.g, col.b)) * 0.88;
  float energy = max(luma, peak);
  float lo = max(0.0, threshold - knee);
  float hi = max(lo + 0.001, threshold + knee);
  float mask = smoothstep(lo, hi, energy);
  return col * mask;
}

void main() {
  vec2 res = max(uResolution, vec2(1.0));
  vec2 uv = gl_FragCoord.xy / res;
  vec2 px = vec2(1.0) / res;
  vec4 base = texture(uScene, uv);

  vec2 r1 = px * (uRadius * 0.78);
  vec2 r2 = px * (uRadius * 1.65);
  vec2 uvMin = vec2(0.001);
  vec2 uvMax = vec2(0.999);

  vec3 bloom = rtBloomExtract(base.rgb, uThreshold, uKnee) * 0.24;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2( r1.x,  r1.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.11;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2(-r1.x,  r1.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.11;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2( r1.x, -r1.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.11;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2(-r1.x, -r1.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.11;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2( r2.x,  0.0 ), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.08;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2(-r2.x,  0.0 ), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.08;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2( 0.0,   r2.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.08;
  bloom += rtBloomExtract(texture(uScene, clamp(uv + vec2( 0.0,  -r2.y), uvMin, uvMax)).rgb, uThreshold, uKnee) * 0.08;

  vec3 glow = bloom * uTint * uIntensity;
  vec3 combined = base.rgb + glow * (vec3(1.0) - base.rgb * 0.32);
  fragColor = vec4(clamp(combined, vec3(0.0), vec3(1.0)), base.a);
}
`

function checkBloomParam(name: string, value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`createEmissiveBloomShader ${name} must be a finite number in [${min}, ${max}]`)
  }
  return value
}

/**
 * Create a lightweight optional emissive bloom post-process shader ready for `renderer.setPostProcess(...)`.
 * Scenes that do not attach it pay zero runtime cost.
 */
export function createEmissiveBloomShader(options: EmissiveBloomOptions = {}): ProceduralShader {
  const threshold = checkBloomParam('threshold', options.threshold ?? 0.82, 0, 1.5)
  const knee = checkBloomParam('knee', options.knee ?? 0.14, 0, 1)
  const intensity = checkBloomParam('intensity', options.intensity ?? 0.42, 0, 2)
  const radius = checkBloomParam('radius', options.radius ?? 2.25, 0.5, 8)
  const rawTint = options.tint ?? [1, 1, 1]
  if (rawTint.length < 3 || !Number.isFinite(rawTint[0]) || !Number.isFinite(rawTint[1]) || !Number.isFinite(rawTint[2]) ||
      rawTint[0] < 0 || rawTint[1] < 0 || rawTint[2] < 0) {
    throw new RangeError('createEmissiveBloomShader tint must contain 3 non-negative finite numbers')
  }
  return createShader({
    source: EMISSIVE_BLOOM_GLSL,
    mode: 'post',
    resolutionScale: options.resolutionScale,
    label: options.label ?? 'emissive-bloom',
    uniforms: {
      uThreshold: threshold,
      uKnee: knee,
      uIntensity: intensity,
      uRadius: radius,
      uTint: [rawTint[0], rawTint[1], rawTint[2]]
    }
  })
}

export const _SHADER_HEADER_FLOATS = SHADER_HEADER_FLOATS
