import { createAlphaSorter } from './geometry.ts'
import { INSTANCE_SIZE } from './instances.ts'
import {
  createCameraTracker, createShadowCasterTracker, forEachOrderedBatch, glShadowParams,
  normalizeLighting, packMeshVertices, resolveBatchUpload, SHADOW_MAP_SIZE
} from './renderer.ts'
import type { BatchUploadState } from './renderer.ts'
import { applyGlShaderUniforms } from './shaders.ts'
import type { ProceduralShader } from './shaders.ts'
import { FULLSCREEN_GLSL_VERTEX } from './glsl-transpile.ts'
import type { BlendMode, InstanceBatch, LightingInput, Matrix, Mesh, MeshBackend } from './types.ts'

const shadowVertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=6) in vec3 vtxColor;
layout(location=2) in vec4 origin;
layout(location=3) in vec4 scale;
layout(location=4) in vec4 tint;
layout(location=5) in vec4 rotation;
uniform mat4 lightMatrix;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
void main() {
  if (tint.a > 0.65) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 world = origin.xyz + rotate(rotation, position * scale.xyz);
  vec4 clip = lightMatrix * vec4(world, 1.0);
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
}`

const shadowFragmentSource = `#version 300 es
precision highp float;
void main() {}`

const vertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=6) in vec3 vtxColor;
layout(location=2) in vec4 origin;
layout(location=3) in vec4 scale;
layout(location=4) in vec4 tint;
layout(location=5) in vec4 rotation;
uniform mat4 camera;
uniform vec4 sunDir;
uniform vec4 sunColor;
uniform vec4 fog;
uniform vec4 fogExtra;
uniform vec4 pointPos[4];
uniform vec4 pointCol[4];
uniform vec4 skyHemi;
uniform vec4 groundToon;
uniform vec4 rimLight;
uniform vec4 shadowParams;
out vec4 vColor;
out float vFogT;
out vec3 vWorldPos;
flat out float vShadowRecv;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
void main() {
  vec3 world = origin.xyz + rotate(rotation, position * scale.xyz);
  vec3 rotated = normalize(rotate(rotation, normal / scale.xyz));
  float rawNdotL = dot(rotated, sunDir.xyz);
  float diff = max(0.0, rawNdotL);
  if (groundToon.w >= 2.0) {
    float steps = groundToon.w;
    diff = floor(diff * steps + 0.5) / steps;
  }
  vec3 lit;
  if (skyHemi.w > 0.5) {
    vec3 hemi = mix(groundToon.rgb, skyHemi.rgb, rotated.y * 0.5 + 0.5);
    lit = hemi * (sunDir.w * 1.25) + sunColor.rgb * ((1.0 - sunDir.w * 0.85) * diff);
  } else {
    float sunShade = sunDir.w + (1.0 - sunDir.w) * diff;
    lit = sunColor.rgb * sunShade;
  }
  if (rimLight.w > 0.0) {
    vec3 viewAxis = normalize(vec3(camera[0][2], camera[1][2], camera[2][2]));
    float fres = 1.0 - abs(dot(rotated, viewAxis));
    float upMask = 0.45 + 0.55 * max(0.0, rotated.y);
    lit += rimLight.rgb * (rimLight.w * fres * fres * upMask);
  }
  int count = int(sunColor.w + 0.5);
  for (int i = 0; i < 4; i++) {
    if (i >= count) break;
    vec3 toLight = pointPos[i].xyz - world;
    float distSq = dot(toLight, toLight);
    float atten = max(0.0, 1.0 - distSq * pointPos[i].w);
    if (atten > 0.0) {
      vec3 ldir = toLight * inversesqrt(max(distSq, 1e-5));
      float ndotl = max(0.25, dot(rotated, ldir));
      lit += pointCol[i].rgb * (pointCol[i].w * atten * atten * ndotl);
    }
  }
  vec3 albedo = tint.rgb * vtxColor;
  vec3 shaded = min(vec3(1.0), albedo * mix(lit, vec3(1.0), tint.a));
  vec4 clip = camera * vec4(world, 1.0);
  vColor = vec4(shaded, origin.w);
  vFogT = fogExtra.x > 0.0 ? clamp((clip.w - fog.w) * fogExtra.x, 0.0, 1.0) : 0.0;
  vWorldPos = world;
  vShadowRecv = shadowParams.x > 0.5 ? max(0.0, 1.0 - tint.a) * smoothstep(0.02, 0.22, rawNdotL) : 0.0;
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
}`

const fragmentSource = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform vec4 fog;
uniform int blendMode;
uniform mat4 lightMatrix;
uniform vec4 shadowParams;
uniform vec4 shadowColor;
uniform sampler2DShadow shadowMap;
in vec4 vColor;
in float vFogT;
in vec3 vWorldPos;
flat in float vShadowRecv;
out vec4 pixel;
void main() {
  if (blendMode == 2) {
    pixel = vec4(vColor.rgb * (1.0 - vFogT * 0.65), vColor.a);
  } else {
    vec3 baseRgb = vColor.rgb;
    if (blendMode == 0 && vShadowRecv > 0.001) {
      vec4 sc = lightMatrix * vec4(vWorldPos, 1.0);
      vec2 uv = sc.xy * 0.5 + 0.5;
      float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
      if (edge > 0.0 && sc.z > 0.0 && sc.z < 1.0) {
        float depth = clamp(sc.z - shadowParams.y, 0.0, 1.0);
        float texel = 1.25 / ${SHADOW_MAP_SIZE}.0;
        float s0 = texture(shadowMap, vec3(clamp(uv + vec2(-texel, -texel), vec2(0.001), vec2(0.999)), depth));
        float s1 = texture(shadowMap, vec3(clamp(uv + vec2( texel, -texel), vec2(0.001), vec2(0.999)), depth));
        float s2 = texture(shadowMap, vec3(clamp(uv + vec2(-texel,  texel), vec2(0.001), vec2(0.999)), depth));
        float s3 = texture(shadowMap, vec3(clamp(uv + vec2( texel,  texel), vec2(0.001), vec2(0.999)), depth));
        float fade = smoothstep(0.0, 0.06, edge);
        float sh = (1.0 - (s0 + s1 + s2 + s3) * 0.25) * fade * vShadowRecv * shadowParams.z;
        baseRgb = mix(baseRgb, baseRgb * shadowColor.rgb, sh);
      }
    }
    vec3 rgb = mix(baseRgb, fog.rgb, vFogT);
    pixel = vec4(rgb, blendMode == 0 ? 1.0 : vColor.a);
  }
}`

function compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const program = gl.createProgram()
  if (!program) throw new Error('Could not create WebGL program')
  for (const [type, source] of [[gl.VERTEX_SHADER, vsSrc], [gl.FRAGMENT_SHADER, fsSrc]] as const) {
    const shader = gl.createShader(type)
    if (!shader) {
      gl.deleteProgram(program)
      throw new Error('Could not create WebGL shader')
    }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) ?? 'WebGL shader compilation failed'
      gl.deleteShader(shader)
      gl.deleteProgram(program)
      throw new Error(message)
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) ?? 'WebGL program link failed'
    gl.deleteProgram(program)
    throw new Error(message)
  }
  return program
}

export function glMeshes(canvas: HTMLCanvasElement, initialLight: LightingInput): MeshBackend | null {
  const rawGl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
  if (!rawGl) return null
  const gl: WebGL2RenderingContext = rawGl
  const program = compileProgram(gl, vertexSource, fragmentSource)
  const hasShadowApi = typeof gl.createFramebuffer === 'function' && typeof gl.createTexture === 'function' &&
    gl.DEPTH_COMPONENT24 !== undefined && gl.TEXTURE_COMPARE_MODE !== undefined
  const shadowProgram = hasShadowApi ? compileProgram(gl, shadowVertexSource, shadowFragmentSource) : null

  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.CULL_FACE)
  const camera = gl.getUniformLocation(program, 'camera')
  const sunDirLoc = gl.getUniformLocation(program, 'sunDir')
  const sunColorLoc = gl.getUniformLocation(program, 'sunColor')
  const fogLoc = gl.getUniformLocation(program, 'fog')
  const fogExtraLoc = gl.getUniformLocation(program, 'fogExtra')
  const pointPosLoc = gl.getUniformLocation(program, 'pointPos')
  const pointColLoc = gl.getUniformLocation(program, 'pointCol')
  const skyHemiLoc = gl.getUniformLocation(program, 'skyHemi')
  const groundToonLoc = gl.getUniformLocation(program, 'groundToon')
  const rimLightLoc = gl.getUniformLocation(program, 'rimLight')
  const shadowParamsLoc = gl.getUniformLocation(program, 'shadowParams')
  const shadowColorLoc = gl.getUniformLocation(program, 'shadowColor')
  const lightMatrixLoc = gl.getUniformLocation(program, 'lightMatrix')
  const shadowMapLoc = gl.getUniformLocation(program, 'shadowMap')
  const blendModeLoc = gl.getUniformLocation(program, 'blendMode')
  const shadowPassLightLoc = shadowProgram ? gl.getUniformLocation(shadowProgram, 'lightMatrix') : null

  let shadowFbo: WebGLFramebuffer | null = null
  let shadowTex: WebGLTexture | null = null
  let shadowTexSize = 0
  let shadowsEnabled = false
  const shadowParamsScratch = new Float32Array(4)
  let lighting = normalizeLighting(initialLight)
  const shadowTracker = createShadowCasterTracker()

  function ensureShadowResources(size: number) {
    if (!hasShadowApi || shadowTexSize >= size) return
    if (shadowTex) gl.deleteTexture(shadowTex)
    if (shadowFbo) gl.deleteFramebuffer(shadowFbo)
    shadowTex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, shadowTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    shadowFbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0)
    gl.drawBuffers([gl.NONE])
    gl.readBuffer(gl.NONE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    shadowTexSize = size
    gl.useProgram(program)
    if (shadowMapLoc) gl.uniform1i(shadowMapLoc, 0)
  }

  function uploadLighting(next: LightingInput) {
    lighting = normalizeLighting(next)
    shadowsEnabled = hasShadowApi && lighting.shadowsEnabled
    shadowTracker.markDirty()
    if (shadowsEnabled) {
      ensureShadowResources(SHADOW_MAP_SIZE)
    } else if (hasShadowApi && shadowTexSize === 0) {
      ensureShadowResources(1)
    }
    gl.useProgram(program)
    const v = lighting.views
    gl.uniform4fv(sunDirLoc, v.sunDir)
    gl.uniform4fv(sunColorLoc, v.sunColor)
    gl.uniform4fv(fogLoc, v.fog)
    gl.uniform4fv(fogExtraLoc, v.fogExtra)
    gl.uniform4fv(pointPosLoc, v.pointPos)
    gl.uniform4fv(pointColLoc, v.pointCol)
    gl.uniform4fv(skyHemiLoc, v.skyHemi)
    gl.uniform4fv(groundToonLoc, v.groundToon)
    gl.uniform4fv(rimLightLoc, v.rimLight)
    gl.uniform4fv(shadowParamsLoc, glShadowParams(lighting, hasShadowApi, shadowParamsScratch))
    gl.uniform4fv(shadowColorLoc, v.shadowColor)
    gl.uniformMatrix4fv(lightMatrixLoc, false, lighting.lightMatrix)
  }
  uploadLighting(lighting)

  const meshes = new Map<Mesh, WebGLBuffer>()
  const batches = new Map<InstanceBatch, BatchUploadState & {
    vao: WebGLVertexArrayObject
    buffer: WebGLBuffer
    capacity: number
  }>()
  let batchSorter: ReturnType<typeof createAlphaSorter> | undefined
  const getBatchSorter = () => (batchSorter ??= createAlphaSorter(16))
  const instanceSorter = createAlphaSorter(32)
  const hasPolygonOffset = typeof gl.polygonOffset === 'function' && gl.POLYGON_OFFSET_FILL !== undefined
  const cameraTracker = createCameraTracker()
  let lastWidth = -1
  let lastHeight = -1
  let lostHandler: ((event: Event) => void) | undefined
  const lost = new Promise<void>(resolve => {
    lostHandler = (event: Event) => {
      event.preventDefault()
      resolve()
    }
    canvas.addEventListener('webglcontextlost', lostHandler, { once: true })
  })

  function release(batch: InstanceBatch) {
    const entry = batches.get(batch)
    if (!entry) return
    gl.deleteVertexArray(entry.vao)
    gl.deleteBuffer(entry.buffer)
    batches.delete(batch)
  }

  function prepareBatch(batch: InstanceBatch, matrix: Matrix, blend: BlendMode, stats: { uploadBytes: number }) {
    let entry = batches.get(batch)
    if (!entry) {
      entry = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), revision: -1, capacity: 0 }
      gl.bindVertexArray(entry.vao)
      let vertices = meshes.get(batch.mesh)
      if (!vertices) {
        vertices = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
        gl.bufferData(gl.ARRAY_BUFFER, packMeshVertices(batch.mesh), gl.STATIC_DRAW)
        meshes.set(batch.mesh, vertices)
      } else gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 36, 12)
      gl.enableVertexAttribArray(6)
      gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 36, 24)
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer)
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i + 2)
        gl.vertexAttribPointer(i + 2, 4, gl.FLOAT, false, INSTANCE_SIZE * 4, i * 16)
        gl.vertexAttribDivisor(i + 2, 1)
      }
      batches.set(batch, entry)
    } else gl.bindVertexArray(entry.vao)

    const uploadData = resolveBatchUpload(entry, batch, blend, matrix, cameraTracker.revision, instanceSorter)
    if (uploadData) {
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer)
      if (entry.capacity < batch.data.byteLength) {
        gl.bufferData(gl.ARRAY_BUFFER, batch.data.byteLength, gl.DYNAMIC_DRAW)
        entry.capacity = batch.data.byteLength
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, uploadData, 0, batch.count * INSTANCE_SIZE)
      stats.uploadBytes += batch.count * INSTANCE_SIZE * 4
    }
    return entry
  }

  let gpuInfo = 'WebGL 2'
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const rawRenderer: unknown = ext
      ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER)
    if (typeof rawRenderer === 'string' && rawRenderer.trim()) {
      gpuInfo = rawRenderer.trim().slice(0, 80)
    }
  } catch {
    // Ignore restricted renderer queries
  }

  // Procedural backdrop & post-process state (allocated lazily; zero overhead when unused)
  interface GlShaderEntry {
    program: WebGLProgram | null
    sceneLoc: WebGLUniformLocation | null
    failed?: boolean
  }
  interface GlColorTarget {
    fbo: WebGLFramebuffer
    tex: WebGLTexture
    depthRb: WebGLRenderbuffer | null
    width: number
    height: number
  }
  const maxDimension: number = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
  const shaderPrograms = new Map<ProceduralShader, GlShaderEntry>()
  let fullscreenVao: WebGLVertexArrayObject | null = null
  let backdropShader: ProceduralShader | null = null
  let postShaders: readonly ProceduralShader[] = []
  let backdropTarget: GlColorTarget | null = null
  let backdropBlitProgram: WebGLProgram | null = null
  let backdropBlitSceneLoc: WebGLUniformLocation | null = null
  let backdropLastDrawMs = -1e9
  let backdropLastRevision = -1
  let backdropLastShaderId = -1
  const postTargets: (GlColorTarget | null)[] = [null, null]
  const shaderStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now()

  const BLIT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uScene;
in vec2 vUv;
out vec4 pixel;
void main() { pixel = texture(uScene, vUv); }`

  function ensureFullscreenVao(): WebGLVertexArrayObject | null {
    if (!fullscreenVao) fullscreenVao = gl.createVertexArray()
    return fullscreenVao
  }

  function ensureShaderEntry(shader: ProceduralShader): GlShaderEntry | null {
    let entry = shaderPrograms.get(shader)
    if (entry) return entry.failed ? null : entry
    try {
      const compiled = shader.compile('glsl')
      const prog = compileProgram(gl, FULLSCREEN_GLSL_VERTEX, compiled.fragment)
      entry = { program: prog, sceneLoc: gl.getUniformLocation(prog, 'uScene') }
      shaderPrograms.set(shader, entry)
      return entry
    } catch (error) {
      console.warn(`Failed to compile WebGL 2 procedural shader "${shader.label}"`, error)
      shaderPrograms.set(shader, { program: null, sceneLoc: null, failed: true })
      return null
    }
  }

  function destroyColorTarget(target: GlColorTarget | null): void {
    if (!target) return
    gl.deleteFramebuffer(target.fbo)
    gl.deleteTexture(target.tex)
    if (target.depthRb) gl.deleteRenderbuffer(target.depthRb)
  }

  function ensureColorTarget(current: GlColorTarget | null, w: number, h: number, withDepth: boolean): GlColorTarget | null {
    if (w < 1 || h < 1) return null
    if (current && current.width === w && current.height === h && (!withDepth || Boolean(current.depthRb))) {
      return current
    }
    destroyColorTarget(current)
    const fbo = gl.createFramebuffer()
    const tex = gl.createTexture()
    if (!fbo || !tex) {
      if (fbo) gl.deleteFramebuffer(fbo)
      if (tex) gl.deleteTexture(tex)
      return null
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    let depthRb: WebGLRenderbuffer | null = null
    if (withDepth && typeof gl.createRenderbuffer === 'function') {
      depthRb = gl.createRenderbuffer()
      if (depthRb) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb)
      }
    }
    const status = typeof gl.checkFramebufferStatus === 'function'
      ? gl.checkFramebufferStatus(gl.FRAMEBUFFER)
      : gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    // Restore shadow map binding on TEXTURE0 so 3D rendering never hits a framebuffer feedback loop
    gl.bindTexture(gl.TEXTURE_2D, shadowTex)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      if (depthRb) gl.deleteRenderbuffer(depthRb)
      gl.deleteFramebuffer(fbo)
      gl.deleteTexture(tex)
      return null
    }
    return { fbo, tex, depthRb, width: w, height: h }
  }

  return {
    name: 'WebGL 2',
    gpuInfo,
    lost,
    maxDimension: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    setLighting: uploadLighting,
    setBackdrop(shader) {
      backdropShader = shader
      backdropLastDrawMs = -1e9
      backdropLastRevision = -1
    },
    setPostProcess(shaders) {
      postShaders = shaders
    },
    draw(matrix, clear, visible, stats, shadowCasters, alphaBatchesSorted) {
      const cameraChanged = cameraTracker.update(matrix)

      // Tier 2 Directional Shadow Pass (cached until light or caster batch revisions change)
      if (shadowsEnabled && shadowProgram && shadowFbo) {
        const casters = shadowCasters ?? visible
        if (shadowTracker.needsUpdate(casters)) {
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, null)
          gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo)
          gl.viewport(0, 0, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE)
          gl.depthMask(true)
          gl.disable(gl.BLEND)
          if (hasPolygonOffset) {
            gl.enable(gl.POLYGON_OFFSET_FILL)
            gl.polygonOffset(2, 2)
          }
          gl.clear(gl.DEPTH_BUFFER_BIT)
          gl.useProgram(shadowProgram)
          gl.uniformMatrix4fv(shadowPassLightLoc, false, lighting.lightMatrix)
          for (let i = 0; i < casters.length; i++) {
            const batch = casters[i]
            if ((batch.blend ?? 'opaque') !== 'opaque' || !batch.count) continue
            prepareBatch(batch, matrix, 'opaque', stats)
            gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.mesh.vertexCount, batch.count)
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          if (hasPolygonOffset) gl.disable(gl.POLYGON_OFFSET_FILL)
          gl.useProgram(program)
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, shadowTex)
          lastWidth = -1
          shadowTracker.commit(casters)
        }
      }

      const usePost = postShaders.length > 0
      let sceneTarget: GlColorTarget | null = null
      if (usePost) {
        sceneTarget = ensureColorTarget(postTargets[0], canvas.width, canvas.height, true)
        postTargets[0] = sceneTarget
      }

      const nowMs = (backdropShader || usePost) ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : 0
      const timeSec = (nowMs - shaderStartMs) * 0.001

      if (sceneTarget) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fbo)
        gl.viewport(0, 0, canvas.width, canvas.height)
        lastWidth = -1
      } else if (canvas.width !== lastWidth || canvas.height !== lastHeight) {
        gl.viewport(0, 0, canvas.width, canvas.height)
        lastWidth = canvas.width
        lastHeight = canvas.height
      }

      gl.depthMask(true)
      gl.disable(gl.BLEND)
      if (hasPolygonOffset) gl.disable(gl.POLYGON_OFFSET_FILL)

      let drewBackdrop = false
      if (backdropShader && !backdropShader.disposed) {
        const entry = ensureShaderEntry(backdropShader)
        if (entry && entry.program) {
          const needsOffscreen = backdropShader.resolutionScale !== 1 || backdropShader.fps !== undefined
          if (needsOffscreen) {
            const bw = Math.min(maxDimension, Math.max(1, Math.round(canvas.width * backdropShader.resolutionScale)))
            const bh = Math.min(maxDimension, Math.max(1, Math.round(canvas.height * backdropShader.resolutionScale)))
            const resized = !backdropTarget || backdropTarget.width !== bw || backdropTarget.height !== bh
            backdropTarget = ensureColorTarget(backdropTarget, bw, bh, false)
            if (backdropTarget) {
              const intervalMs = backdropShader.fps === 0
                ? Infinity
                : backdropShader.fps !== undefined ? 1000 / backdropShader.fps : 0
              const shouldRender = resized ||
                backdropLastShaderId !== backdropShader.id ||
                backdropLastRevision !== backdropShader.uniformRevision ||
                (nowMs - backdropLastDrawMs) >= intervalMs
              if (shouldRender) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, backdropTarget.fbo)
                gl.viewport(0, 0, bw, bh)
                gl.disable(gl.DEPTH_TEST)
                gl.depthMask(false)
                gl.useProgram(entry.program)
                applyGlShaderUniforms(gl, entry.program, backdropShader, bw, bh, timeSec, lighting.sunDir)
                gl.bindVertexArray(ensureFullscreenVao())
                gl.drawArrays(gl.TRIANGLES, 0, 3)
                backdropLastDrawMs = nowMs
                backdropLastRevision = backdropShader.uniformRevision
                backdropLastShaderId = backdropShader.id
                stats.drawCalls += 1
                stats.triangles += 1
              }
              // Blit cached/scaled backdrop onto the scene target or default framebuffer
              gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget ? sceneTarget.fbo : null)
              gl.viewport(0, 0, canvas.width, canvas.height)
              gl.depthMask(true)
              if (typeof gl.clearDepth === 'function') gl.clearDepth(1.0)
              gl.clearColor(clear[0], clear[1], clear[2], clear[3])
              gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
              if (!backdropBlitProgram) {
                backdropBlitProgram = compileProgram(gl, FULLSCREEN_GLSL_VERTEX, BLIT_FRAGMENT)
                backdropBlitSceneLoc = gl.getUniformLocation(backdropBlitProgram, 'uScene')
              }
              gl.disable(gl.DEPTH_TEST)
              gl.depthMask(false)
              gl.useProgram(backdropBlitProgram)
              gl.activeTexture(gl.TEXTURE0)
              gl.bindTexture(gl.TEXTURE_2D, backdropTarget.tex)
              if (backdropBlitSceneLoc) gl.uniform1i(backdropBlitSceneLoc, 0)
              gl.bindVertexArray(ensureFullscreenVao())
              gl.drawArrays(gl.TRIANGLES, 0, 3)
              gl.enable(gl.DEPTH_TEST)
              gl.depthMask(true)
              gl.useProgram(program)
              gl.activeTexture(gl.TEXTURE0)
              gl.bindTexture(gl.TEXTURE_2D, shadowTex)
              drewBackdrop = true
            }
          } else {
            gl.depthMask(true)
            if (typeof gl.clearDepth === 'function') gl.clearDepth(1.0)
            gl.clearColor(clear[0], clear[1], clear[2], clear[3])
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
            gl.disable(gl.DEPTH_TEST)
            gl.depthMask(false)
            gl.useProgram(entry.program)
            applyGlShaderUniforms(gl, entry.program, backdropShader, canvas.width, canvas.height, timeSec, lighting.sunDir)
            gl.bindVertexArray(ensureFullscreenVao())
            gl.drawArrays(gl.TRIANGLES, 0, 3)
            gl.enable(gl.DEPTH_TEST)
            gl.depthMask(true)
            gl.useProgram(program)
            stats.drawCalls += 1
            stats.triangles += 1
            drewBackdrop = true
          }
        }
      }

      if (!drewBackdrop) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget ? sceneTarget.fbo : null)
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.depthMask(true)
        if (typeof gl.clearDepth === 'function') gl.clearDepth(1.0)
        const c = backdropShader?.fallbackColor ?? clear
        gl.clearColor(c[0], c[1], c[2], c[3])
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      }
      if (cameraChanged) {
        gl.uniformMatrix4fv(camera, false, matrix)
      }
      let activeBlend: BlendMode = 'opaque'
      gl.uniform1i(blendModeLoc, 0)
      const drawBatch = (batch: InstanceBatch) => {
        const blend: BlendMode = batch.blend ?? 'opaque'
        if (blend !== activeBlend) {
          activeBlend = blend
          if (blend === 'opaque') {
            gl.disable(gl.BLEND)
            if (hasPolygonOffset) gl.disable(gl.POLYGON_OFFSET_FILL)
            gl.depthMask(true)
            gl.uniform1i(blendModeLoc, 0)
          } else if (blend === 'alpha') {
            gl.enable(gl.BLEND)
            if (hasPolygonOffset) {
              gl.enable(gl.POLYGON_OFFSET_FILL)
              gl.polygonOffset(-1, -1)
            }
            gl.depthMask(false)
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
            gl.uniform1i(blendModeLoc, 1)
          } else {
            gl.enable(gl.BLEND)
            if (hasPolygonOffset) gl.disable(gl.POLYGON_OFFSET_FILL)
            gl.depthMask(false)
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE)
            gl.uniform1i(blendModeLoc, 2)
          }
        }
        prepareBatch(batch, matrix, blend, stats)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.mesh.vertexCount, batch.count)
      }
      forEachOrderedBatch(matrix, visible, alphaBatchesSorted === true, getBatchSorter, drawBatch)
      if (activeBlend !== 'opaque') {
        gl.disable(gl.BLEND)
        if (hasPolygonOffset) gl.disable(gl.POLYGON_OFFSET_FILL)
        gl.depthMask(true)
      }

      // Post-processing chain
      if (sceneTarget && usePost) {
        let srcTex = sceneTarget.tex
        gl.disable(gl.DEPTH_TEST)
        gl.depthMask(false)
        gl.bindVertexArray(ensureFullscreenVao())
        for (let i = 0; i < postShaders.length; i++) {
          const ps = postShaders[i]
          const isLast = i === postShaders.length - 1
          const entry = !ps.disposed ? ensureShaderEntry(ps) : null
          if (!isLast) {
            const dstIdx = (i + 1) & 1
            postTargets[dstIdx] = ensureColorTarget(postTargets[dstIdx], canvas.width, canvas.height, false)
            gl.bindFramebuffer(gl.FRAMEBUFFER, postTargets[dstIdx]?.fbo ?? null)
          } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          }
          gl.viewport(0, 0, canvas.width, canvas.height)
          if (entry && entry.program) {
            gl.useProgram(entry.program)
            applyGlShaderUniforms(gl, entry.program, ps, canvas.width, canvas.height, timeSec, lighting.sunDir)
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, srcTex)
            if (entry.sceneLoc) gl.uniform1i(entry.sceneLoc, 0)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
            stats.drawCalls += 1
            stats.triangles += 1
          } else {
            if (!backdropBlitProgram) {
              backdropBlitProgram = compileProgram(gl, FULLSCREEN_GLSL_VERTEX, BLIT_FRAGMENT)
              backdropBlitSceneLoc = gl.getUniformLocation(backdropBlitProgram, 'uScene')
            }
            gl.useProgram(backdropBlitProgram)
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D, srcTex)
            if (backdropBlitSceneLoc) gl.uniform1i(backdropBlitSceneLoc, 0)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
          }
          if (!isLast) {
            const nextTarget = postTargets[(i + 1) & 1]
            if (nextTarget) srcTex = nextTarget.tex
          }
        }
        gl.enable(gl.DEPTH_TEST)
        gl.depthMask(true)
        gl.useProgram(program)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, shadowTex)
      }

      gl.bindVertexArray(null)
    },
    release,
    releaseMesh(mesh) {
      for (const batch of batches.keys()) if (batch.mesh === mesh) release(batch)
      const buffer = meshes.get(mesh)
      if (buffer) gl.deleteBuffer(buffer)
      meshes.delete(mesh)
    },
    dispose() {
      if (lostHandler) canvas.removeEventListener('webglcontextlost', lostHandler)
      for (const batch of batches.keys()) release(batch)
      for (const buffer of meshes.values()) gl.deleteBuffer(buffer)
      meshes.clear()
      for (const entry of shaderPrograms.values()) {
        if (entry.program) gl.deleteProgram(entry.program)
      }
      shaderPrograms.clear()
      if (backdropBlitProgram) gl.deleteProgram(backdropBlitProgram)
      if (fullscreenVao) gl.deleteVertexArray(fullscreenVao)
      destroyColorTarget(backdropTarget)
      destroyColorTarget(postTargets[0])
      destroyColorTarget(postTargets[1])
      if (shadowTex) gl.deleteTexture(shadowTex)
      if (shadowFbo) gl.deleteFramebuffer(shadowFbo)
      if (shadowProgram) gl.deleteProgram(shadowProgram)
      gl.deleteProgram(program)
    }
  }
}
