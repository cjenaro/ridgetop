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
import { MAX_SKIN_BONES, packSkinVertices } from './skinning.ts'
import type { BlendMode, InstanceBatch, LightingInput, Matrix, Mesh, MeshBackend, Texture } from './types.ts'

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

const skinnedShadowVertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=6) in vec3 vtxColor;
layout(location=2) in vec4 origin;
layout(location=3) in vec4 scale;
layout(location=4) in vec4 tint;
layout(location=5) in vec4 rotation;
layout(location=8) in uvec4 aJoints;
layout(location=9) in vec4 aWeights;
layout(std140) uniform BonePalette {
  mat4 uBones[${MAX_SKIN_BONES}];
};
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
  vec3 pos = position;
  float wSum = aWeights.x + aWeights.y + aWeights.z + aWeights.w;
  if (wSum > 1e-5) {
    uint maxB = ${MAX_SKIN_BONES - 1}u;
    mat4 skinMat =
      uBones[min(aJoints.x, maxB)] * aWeights.x +
      uBones[min(aJoints.y, maxB)] * aWeights.y +
      uBones[min(aJoints.z, maxB)] * aWeights.z +
      uBones[min(aJoints.w, maxB)] * aWeights.w;
    pos = (skinMat * vec4(position, 1.0)).xyz;
  }
  vec3 world = origin.xyz + rotate(rotation, pos * scale.xyz);
  vec4 clip = lightMatrix * vec4(world, 1.0);
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
}`

const skinnedVertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=6) in vec3 vtxColor;
layout(location=7) in vec2 uv;
layout(location=2) in vec4 origin;
layout(location=3) in vec4 scale;
layout(location=4) in vec4 tint;
layout(location=5) in vec4 rotation;
layout(location=8) in uvec4 aJoints;
layout(location=9) in vec4 aWeights;
layout(std140) uniform BonePalette {
  mat4 uBones[${MAX_SKIN_BONES}];
};
uniform mat4 camera;
uniform vec4 sunDir;
uniform mat4 lightMatrix;
uniform vec4 shadowParams;
uniform vec4 shadowColor;
out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vAlbedo;
out vec3 vShadowCoord;
out vec2 vUv;
out float vClipW;
flat out vec2 vUnlitAlpha;
flat out vec3 vViewDir;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
void main() {
  vec3 pos = position;
  vec3 norm = normal;
  float wSum = aWeights.x + aWeights.y + aWeights.z + aWeights.w;
  if (wSum > 1e-5) {
    uint maxB = ${MAX_SKIN_BONES - 1}u;
    mat4 skinMat =
      uBones[min(aJoints.x, maxB)] * aWeights.x +
      uBones[min(aJoints.y, maxB)] * aWeights.y +
      uBones[min(aJoints.z, maxB)] * aWeights.z +
      uBones[min(aJoints.w, maxB)] * aWeights.w;
    pos = (skinMat * vec4(position, 1.0)).xyz;
    vec3 nTmp = mat3(skinMat) * normal;
    float nLen = length(nTmp);
    if (nLen > 1e-5) norm = nTmp / nLen;
  }
  vec3 world = origin.xyz + rotate(rotation, pos * scale.xyz);
  vec3 rotated = normalize(rotate(rotation, norm / scale.xyz));
  float rawNdotL = dot(rotated, sunDir.xyz);
  vec4 clip = camera * vec4(world, 1.0);
  vWorldPos = world;
  vNormal = rotated;
  vAlbedo = tint.rgb * vtxColor;
  vUv = uv;
  vClipW = clip.w;
  vUnlitAlpha = vec2(tint.a, origin.w);
  vec3 rawView = -vec3(camera[0][2], camera[1][2], camera[2][2]);
  float vLen = length(rawView);
  vViewDir = vLen > 1e-5 ? rawView / vLen : vec3(0.0, 0.0, 1.0);
  if (shadowParams.x > 0.5) {
    float shadowRes = max(shadowParams.w, 64.0);
    vec3 lightRow0 = vec3(lightMatrix[0][0], lightMatrix[1][0], lightMatrix[2][0]);
    float texelWorldSize = 2.0 / (shadowRes * max(length(lightRow0), 1e-5));
    float normalBias = shadowColor.w * texelWorldSize * (1.0 - clamp(rawNdotL, 0.0, 1.0));
    vShadowCoord = (lightMatrix * vec4(world + rotated * normalBias, 1.0)).xyz;
  } else {
    vShadowCoord = vec3(0.0);
  }
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
}`

const vertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=6) in vec3 vtxColor;
layout(location=7) in vec2 uv;
layout(location=2) in vec4 origin;
layout(location=3) in vec4 scale;
layout(location=4) in vec4 tint;
layout(location=5) in vec4 rotation;
uniform mat4 camera;
uniform vec4 sunDir;
uniform mat4 lightMatrix;
uniform vec4 shadowParams;
uniform vec4 shadowColor;
out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vAlbedo;
out vec3 vShadowCoord;
out vec2 vUv;
out float vClipW;
flat out vec2 vUnlitAlpha;
flat out vec3 vViewDir;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
void main() {
  vec3 world = origin.xyz + rotate(rotation, position * scale.xyz);
  vec3 rotated = normalize(rotate(rotation, normal / scale.xyz));
  float rawNdotL = dot(rotated, sunDir.xyz);
  vec4 clip = camera * vec4(world, 1.0);
  vWorldPos = world;
  vNormal = rotated;
  vAlbedo = tint.rgb * vtxColor;
  vUv = uv;
  vClipW = clip.w;
  vUnlitAlpha = vec2(tint.a, origin.w);
  vec3 rawView = -vec3(camera[0][2], camera[1][2], camera[2][2]);
  float vLen = length(rawView);
  vViewDir = vLen > 1e-5 ? rawView / vLen : vec3(0.0, 0.0, 1.0);
  if (shadowParams.x > 0.5) {
    float shadowRes = max(shadowParams.w, 64.0);
    vec3 lightRow0 = vec3(lightMatrix[0][0], lightMatrix[1][0], lightMatrix[2][0]);
    float texelWorldSize = 2.0 / (shadowRes * max(length(lightRow0), 1e-5));
    float normalBias = shadowColor.w * texelWorldSize * (1.0 - clamp(rawNdotL, 0.0, 1.0));
    vShadowCoord = (lightMatrix * vec4(world + rotated * normalBias, 1.0)).xyz;
  } else {
    vShadowCoord = vec3(0.0);
  }
  gl_Position = vec4(clip.xy, clip.z * 2.0 - clip.w, clip.w);
}`

const fragmentSource = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform vec4 sunDir;
uniform vec4 sunColor;
uniform vec4 fog;
uniform vec4 fogExtra;
uniform vec4 pointPos[4];
uniform vec4 pointCol[4];
uniform vec4 skyHemi;
uniform vec4 groundToon;
uniform vec4 rimLight;
uniform int blendMode;
uniform vec4 shadowParams;
uniform vec4 shadowColor;
uniform sampler2DShadow shadowMap;
uniform sampler2D albedoMap;
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vAlbedo;
in vec3 vShadowCoord;
in vec2 vUv;
in float vClipW;
flat in vec2 vUnlitAlpha;
flat in vec3 vViewDir;
out vec4 pixel;
vec3 filmicShoulder(vec3 col, float t) {
  if (t <= 0.0 || t >= 1.0) return min(vec3(1.0), col);
  float span = 1.0 - t;
  vec3 over = max(col - vec3(t), vec3(0.0));
  vec3 compressed = vec3(t) + span * (over / (over + vec3(span)));
  return mix(col, compressed, step(vec3(t), col));
}
void main() {
  vec4 texColor = texture(albedoMap, vUv);
  vec3 albedo = vAlbedo * texColor.rgb;
  float unlit = vUnlitAlpha.x;
  float alpha = vUnlitAlpha.y * texColor.a;
  float fogT = fogExtra.x > 0.0 ? clamp((vClipW - fog.w) * fogExtra.x, 0.0, 1.0) : 0.0;
  float nLenSq = dot(vNormal, vNormal);
  vec3 N = nLenSq > 1e-8 ? vNormal * inversesqrt(nLenSq) : vec3(0.0, 1.0, 0.0);
  float rawNdotL = dot(N, sunDir.xyz);
  float diff = max(0.0, rawNdotL);
  bool isToon = groundToon.w >= 2.0;
  if (isToon) {
    float steps = groundToon.w;
    diff = floor(diff * steps + 0.5) / steps;
  }
  vec3 lit;
  if (skyHemi.w > 0.5) {
    vec3 hemi = mix(groundToon.rgb, skyHemi.rgb, N.y * 0.5 + 0.5);
    float bounce = max(0.0, -rawNdotL) * 0.14;
    float cavity = 1.0 - 0.14 * max(0.0, -N.y) * (1.0 - diff * 0.6);
    lit = (hemi * (sunDir.w * 1.25)
      + groundToon.rgb * (bounce * sunDir.w)) * cavity
      + sunColor.rgb * ((1.0 - sunDir.w * 0.85) * diff);
  } else {
    float sunShade = sunDir.w + (1.0 - sunDir.w) * diff;
    lit = sunColor.rgb * sunShade;
  }
  if (rimLight.w > 0.0) {
    float fres = 1.0 - abs(dot(N, vViewDir));
    float upMask = 0.45 + 0.55 * max(0.0, N.y);
    lit += rimLight.rgb * (rimLight.w * fres * fres * upMask);
  }
  int count = int(sunColor.w + 0.5);
  for (int i = 0; i < 4; i++) {
    if (i >= count) break;
    vec3 toLight = pointPos[i].xyz - vWorldPos;
    float distSq = dot(toLight, toLight);
    float atten = max(0.0, 1.0 - distSq * pointPos[i].w);
    if (atten > 0.0) {
      vec3 ldir = toLight * inversesqrt(max(distSq, 1e-5));
      float ndotl = max(0.25, dot(N, ldir));
      lit += pointCol[i].rgb * (pointCol[i].w * atten * atten * ndotl);
    }
  }
  float shadowFactor = 1.0;
  float sh = 0.0;
  float shadowRecv = shadowParams.x > 0.5 ? max(0.0, 1.0 - unlit) * smoothstep(0.02, 0.22, rawNdotL) : 0.0;
  if (blendMode == 0 && shadowRecv > 0.001) {
    vec3 sc = vShadowCoord;
    vec2 uv = sc.xy * 0.5 + 0.5;
    float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    if (edge > 0.0 && sc.z > 0.0 && sc.z < 1.0) {
      float depth = clamp(sc.z - shadowParams.y, 0.0, 1.0);
      float shadowRes = max(shadowParams.w, 64.0);
      float invRes = 1.0 / shadowRes;
      // Exact 4-tap hardware-bilinear 3x3 [1,2,1] tent filter (Castaño): 55.6% fewer texture fetches than 9-tap PCF.
      vec2 st = uv * shadowRes - 0.5;
      vec2 f = fract(st);
      vec2 base = (floor(st) + 0.5) * invRes;
      vec2 w0 = 3.0 - 2.0 * f;
      vec2 w1 = 1.0 + 2.0 * f;
      vec2 u0 = base - ((1.0 - f) / w0) * invRes;
      vec2 u1 = base + (1.0 + f / w1) * invRes;
      float litSum =
        texture(shadowMap, vec3(u0.x, u0.y, depth)) * (w0.x * w0.y) +
        texture(shadowMap, vec3(u1.x, u0.y, depth)) * (w1.x * w0.y) +
        texture(shadowMap, vec3(u0.x, u1.y, depth)) * (w0.x * w1.y) +
        texture(shadowMap, vec3(u1.x, u1.y, depth)) * (w1.x * w1.y);
      float fade = smoothstep(0.0, 0.06, edge);
      float occ = (1.0 - litSum * 0.0625) * fade * shadowRecv;
      sh = occ * shadowParams.z;
      shadowFactor = 1.0 - occ;
    }
  }
  vec3 litRgb = albedo * lit;
  if (sh > 0.0) {
    litRgb = mix(litRgb, litRgb * shadowColor.rgb, sh);
  }
  if (fogExtra.y > 0.0 && !isToon && unlit < 0.999 && rawNdotL > 0.0) {
    vec3 halfVec = sunDir.xyz + vViewDir;
    float halfLenSq = dot(halfVec, halfVec);
    if (halfLenSq > 1e-6) {
      vec3 H = halfVec * inversesqrt(halfLenSq);
      float spec = pow(max(dot(N, H), 0.0), max(fogExtra.z, 1.0)) * fogExtra.y * shadowFactor;
      litRgb += sunColor.rgb * spec;
    }
  }
  vec3 baseRgb = mix(filmicShoulder(litRgb, fogExtra.w), min(vec3(1.0), albedo), unlit);
  if (blendMode == 2) {
    pixel = vec4(baseRgb * (1.0 - fogT * 0.65), alpha);
  } else {
    // ±0.5 LSB interleaved-gradient-noise dither hides 8-bit banding in fog / point-light / hemisphere gradients.
    float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * (1.0 / 255.0);
    vec3 rgb = clamp(mix(baseRgb, fog.rgb, fogT) + dither, 0.0, 1.0);
    pixel = vec4(rgb, blendMode == 0 ? 1.0 : alpha);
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

export function glMeshes(
  canvas: HTMLCanvasElement,
  initialLight: LightingInput,
  { antialias = true }: { antialias?: boolean } = {}
): MeshBackend | null {
  const rawGl = canvas.getContext('webgl2', { alpha: false, antialias, powerPreference: 'high-performance' })
  if (!rawGl) return null
  const gl: WebGL2RenderingContext = rawGl
  const program = compileProgram(gl, vertexSource, fragmentSource)
  const hasShadowApi = typeof gl.createFramebuffer === 'function' && typeof gl.createTexture === 'function' &&
    gl.DEPTH_COMPONENT24 !== undefined && gl.TEXTURE_COMPARE_MODE !== undefined
  const shadowProgram = hasShadowApi ? compileProgram(gl, shadowVertexSource, shadowFragmentSource) : null
  const hasPolygonOffset = typeof gl.polygonOffset === 'function' && gl.POLYGON_OFFSET_FILL !== undefined
  const hasBlendFuncSeparate = typeof gl.blendFuncSeparate === 'function'
  const hasTex0 = typeof gl.activeTexture === 'function' && typeof gl.bindTexture === 'function'
  const hasDepthFunc = typeof gl.depthFunc === 'function'
  const lessFunc = gl.LESS ?? 0x0201
  const lequalFunc = gl.LEQUAL ?? 0x0203
  const hasInvalidateFbo = typeof gl.invalidateFramebuffer === 'function' &&
    gl.COLOR_ATTACHMENT0 !== undefined && gl.DEPTH_ATTACHMENT !== undefined
  const msaaDiscardAttachments = hasInvalidateFbo ? [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT] : []
  const depthDiscardAttachment = hasInvalidateFbo ? [gl.DEPTH_ATTACHMENT] : []
  const streamDraw = gl.STREAM_DRAW ?? gl.DYNAMIC_DRAW
  const maxDimension = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096
  const hasMsaaFbo =
    typeof gl.createFramebuffer === 'function' &&
    typeof gl.createRenderbuffer === 'function' &&
    typeof gl.renderbufferStorageMultisample === 'function' &&
    typeof gl.blitFramebuffer === 'function' &&
    gl.RGBA8 !== undefined &&
    gl.DEPTH_COMPONENT24 !== undefined &&
    gl.READ_FRAMEBUFFER !== undefined &&
    gl.DRAW_FRAMEBUFFER !== undefined &&
    gl.MAX_SAMPLES !== undefined &&
    gl.NEAREST !== undefined
  const maxSamples = hasMsaaFbo ? Number(gl.getParameter(gl.MAX_SAMPLES)) || 0 : 0
  const msaaSamples = !antialias ? 0 : maxSamples >= 4 ? 4 : maxSamples >= 2 ? 2 : 0

  // Lightweight GL state cache to avoid redundant driver calls per frame
  let activeProgram: WebGLProgram | null = null
  let activeFbo: WebGLFramebuffer | null = null
  let vpX = -1
  let vpY = -1
  let vpW = -1
  let vpH = -1
  let activeVao: WebGLVertexArrayObject | null = null
  let activeArrayBuffer: WebGLBuffer | null = null
  let activeTexUnit = -1
  let activeTex0: WebGLTexture | null = null
  let activeTex1: WebGLTexture | null = null
  let depthTestEnabled = false
  let depthMaskEnabled = true
  let depthFuncMode: number = lessFunc
  let blendEnabled = false
  let blendFuncMode: 0 | 1 | 2 = 0
  let polyOffsetEnabled = false
  let polyFactor = NaN
  let polyUnits = NaN
  let clearR = NaN
  let clearG = NaN
  let clearB = NaN
  let clearA = NaN
  let cachedBlendModeUniform = -1

  function useProgram(prog: WebGLProgram | null) {
    if (activeProgram === prog) return
    gl.useProgram(prog)
    activeProgram = prog
  }
  function bindFramebuffer(fbo: WebGLFramebuffer | null) {
    if (activeFbo === fbo) return
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    activeFbo = fbo
  }
  function setViewport(x: number, y: number, w: number, h: number) {
    if (vpX === x && vpY === y && vpW === w && vpH === h) return
    gl.viewport(x, y, w, h)
    vpX = x; vpY = y; vpW = w; vpH = h
  }
  function bindVao(vao: WebGLVertexArrayObject | null) {
    if (activeVao === vao) return
    gl.bindVertexArray(vao)
    activeVao = vao
  }
  function bindArrayBuffer(buf: WebGLBuffer | null) {
    if (activeArrayBuffer === buf) return
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    activeArrayBuffer = buf
  }
  function bindTex0(tex: WebGLTexture | null) {
    if (!hasTex0) return
    if (activeTexUnit !== 0) {
      gl.activeTexture(gl.TEXTURE0)
      activeTexUnit = 0
    }
    if (activeTex0 === tex) return
    gl.bindTexture(gl.TEXTURE_2D, tex)
    activeTex0 = tex
  }
  const hasTex1 = hasTex0 && typeof gl.createTexture === 'function' && typeof gl.texImage2D === 'function'
  function bindTex1(tex: WebGLTexture | null) {
    if (!hasTex1) return
    if (activeTexUnit !== 1) {
      gl.activeTexture(gl.TEXTURE1)
      activeTexUnit = 1
    }
    if (activeTex1 === tex) return
    gl.bindTexture(gl.TEXTURE_2D, tex)
    activeTex1 = tex
  }
  function setDepthTest(on: boolean) {
    if (depthTestEnabled === on) return
    if (on) gl.enable(gl.DEPTH_TEST)
    else gl.disable(gl.DEPTH_TEST)
    depthTestEnabled = on
  }
  function setDepthMask(on: boolean) {
    if (depthMaskEnabled === on) return
    gl.depthMask(on)
    depthMaskEnabled = on
  }
  function setDepthFunc(fn: number) {
    if (!hasDepthFunc || depthFuncMode === fn) return
    gl.depthFunc(fn)
    depthFuncMode = fn
  }
  function setBlend(on: boolean) {
    if (blendEnabled === on) return
    if (on) gl.enable(gl.BLEND)
    else gl.disable(gl.BLEND)
    blendEnabled = on
  }
  function setBlendFunc(mode: 1 | 2) {
    if (blendFuncMode === mode) return
    if (mode === 1) {
      if (hasBlendFuncSeparate) {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      }
    } else {
      if (hasBlendFuncSeparate) {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO ?? 0, gl.ONE)
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      }
    }
    blendFuncMode = mode
  }
  function setPolygonOffset(on: boolean, factor?: number, units?: number) {
    if (!hasPolygonOffset) return
    if (polyOffsetEnabled !== on) {
      if (on) gl.enable(gl.POLYGON_OFFSET_FILL)
      else gl.disable(gl.POLYGON_OFFSET_FILL)
      polyOffsetEnabled = on
    }
    if (on && factor !== undefined && units !== undefined && (polyFactor !== factor || polyUnits !== units)) {
      gl.polygonOffset(factor, units)
      polyFactor = factor
      polyUnits = units
    }
  }
  function setClearColor(r: number, g: number, b: number, a: number) {
    if (clearR === r && clearG === g && clearB === b && clearA === a) return
    gl.clearColor(r, g, b, a)
    clearR = r; clearG = g; clearB = b; clearA = a
  }
  function setBlendModeUniform(val: number) {
    if (cachedBlendModeUniform === val) return
    gl.uniform1i(blendModeLoc, val)
    cachedBlendModeUniform = val
  }

  useProgram(program)
  setDepthTest(true)
  gl.enable(gl.CULL_FACE)
  if (typeof gl.clearDepth === 'function') gl.clearDepth(1.0)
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
  const albedoMapLoc = gl.getUniformLocation(program, 'albedoMap')
  const blendModeLoc = gl.getUniformLocation(program, 'blendMode')
  const shadowPassLightLoc = shadowProgram ? gl.getUniformLocation(shadowProgram, 'lightMatrix') : null
  if (albedoMapLoc && typeof gl.uniform1i === 'function') gl.uniform1i(albedoMapLoc, 1)
  setBlendModeUniform(0)

  const glTextures = new Map<Texture, WebGLTexture>()
  let defaultWhiteTex: WebGLTexture | null = null
  if (hasTex1) {
    defaultWhiteTex = gl.createTexture()
    bindTex1(defaultWhiteTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
    if (typeof gl.texParameteri === 'function') {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    }
  }

  function resolveGlTexture(tex: Texture | undefined): WebGLTexture | null {
    if (!hasTex1) return null
    if (!tex) return defaultWhiteTex
    let glTex = glTextures.get(tex)
    if (!glTex) {
      glTex = gl.createTexture()
      bindTex1(glTex)
      if (typeof gl.pixelStorei === 'function') {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        if (gl.UNPACK_FLIP_Y_WEBGL) gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tex.width, tex.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tex.data)
      if (typeof gl.texParameteri === 'function') {
        const filter = (tex.filter ?? 'linear') === 'nearest' ? gl.NEAREST : gl.LINEAR
        const wrap = (tex.wrap ?? 'repeat') === 'clamp' ? gl.CLAMP_TO_EDGE : gl.REPEAT
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
      }
      glTextures.set(tex, glTex)
    }
    return glTex
  }

  let shadowFbo: WebGLFramebuffer | null = null
  let shadowTex: WebGLTexture | null = null
  let shadowTexSize = 0
  let shadowsEnabled = false
  const shadowParamsScratch = new Float32Array(4)
  let lighting = normalizeLighting(initialLight)
  const shadowTracker = createShadowCasterTracker()

  function ensureShadowResources(size: number) {
    if (!hasShadowApi || shadowTexSize === size) return
    if (shadowTex) {
      if (activeTex0 === shadowTex) activeTex0 = null
      gl.deleteTexture(shadowTex)
    }
    if (shadowFbo) {
      if (activeFbo === shadowFbo) activeFbo = null
      gl.deleteFramebuffer(shadowFbo)
    }
    shadowTex = gl.createTexture()
    bindTex0(shadowTex)
    const shadowInternalFormat = gl.DEPTH_COMPONENT16 ?? gl.DEPTH_COMPONENT24
    const shadowType = gl.DEPTH_COMPONENT16 !== undefined && gl.UNSIGNED_SHORT !== undefined
      ? gl.UNSIGNED_SHORT
      : gl.UNSIGNED_INT
    gl.texImage2D(gl.TEXTURE_2D, 0, shadowInternalFormat, size, size, 0, gl.DEPTH_COMPONENT, shadowType, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    shadowFbo = gl.createFramebuffer()
    bindFramebuffer(shadowFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0)
    gl.drawBuffers([gl.NONE])
    gl.readBuffer(gl.NONE)
    bindFramebuffer(null)
    shadowTexSize = size
    useProgram(program)
    if (shadowMapLoc) gl.uniform1i(shadowMapLoc, 0)
  }

  let skinnedProgram: WebGLProgram | null = null
  let skinnedShadowProgram: WebGLProgram | null = null
  let skinnedInitAttempted = false
  let skinnedCameraDirty = true
  let skinnedBlendModeUniform = -1
  let skinnedShadowLightLoc: WebGLUniformLocation | null = null
  let skinnedLocs: {
    camera: WebGLUniformLocation | null
    sunDir: WebGLUniformLocation | null
    sunColor: WebGLUniformLocation | null
    fog: WebGLUniformLocation | null
    fogExtra: WebGLUniformLocation | null
    pointPos: WebGLUniformLocation | null
    pointCol: WebGLUniformLocation | null
    skyHemi: WebGLUniformLocation | null
    groundToon: WebGLUniformLocation | null
    rimLight: WebGLUniformLocation | null
    shadowParams: WebGLUniformLocation | null
    shadowColor: WebGLUniformLocation | null
    lightMatrix: WebGLUniformLocation | null
    shadowMap: WebGLUniformLocation | null
    blendMode: WebGLUniformLocation | null
  } | null = null

  function uploadLightingToSkinned() {
    if (!skinnedProgram || !skinnedLocs) return
    const prev = activeProgram
    useProgram(skinnedProgram)
    const v = lighting.views
    gl.uniform4fv(skinnedLocs.sunDir, v.sunDir)
    gl.uniform4fv(skinnedLocs.sunColor, v.sunColor)
    gl.uniform4fv(skinnedLocs.fog, v.fog)
    gl.uniform4fv(skinnedLocs.fogExtra, v.fogExtra)
    gl.uniform4fv(skinnedLocs.pointPos, v.pointPos)
    gl.uniform4fv(skinnedLocs.pointCol, v.pointCol)
    gl.uniform4fv(skinnedLocs.skyHemi, v.skyHemi)
    gl.uniform4fv(skinnedLocs.groundToon, v.groundToon)
    gl.uniform4fv(skinnedLocs.rimLight, v.rimLight)
    const params = glShadowParams(lighting, hasShadowApi, shadowParamsScratch)
    if (shadowsEnabled && shadowTexSize > 0 && params[3] !== shadowTexSize) {
      shadowParamsScratch.set(params)
      shadowParamsScratch[3] = shadowTexSize
      gl.uniform4fv(skinnedLocs.shadowParams, shadowParamsScratch)
    } else {
      gl.uniform4fv(skinnedLocs.shadowParams, params)
    }
    gl.uniform4fv(skinnedLocs.shadowColor, v.shadowColor)
    gl.uniformMatrix4fv(skinnedLocs.lightMatrix, false, lighting.lightMatrix)
    if (skinnedLocs.shadowMap) gl.uniform1i(skinnedLocs.shadowMap, 0)
    if (prev && prev !== skinnedProgram) useProgram(prev)
  }

  function ensureSkinnedPrograms(): boolean {
    if (skinnedProgram) return true
    if (skinnedInitAttempted || typeof gl.uniformBlockBinding !== 'function' || typeof gl.bindBufferBase !== 'function') {
      return false
    }
    skinnedInitAttempted = true
    const prog = compileProgram(gl, skinnedVertexSource, fragmentSource)
    if (!prog) return false
    const blockIdx = gl.getUniformBlockIndex(prog, 'BonePalette')
    if (blockIdx !== gl.INVALID_INDEX) {
      gl.uniformBlockBinding(prog, blockIdx, 0)
    }
    skinnedProgram = prog
    skinnedLocs = {
      camera: gl.getUniformLocation(prog, 'camera'),
      sunDir: gl.getUniformLocation(prog, 'sunDir'),
      sunColor: gl.getUniformLocation(prog, 'sunColor'),
      fog: gl.getUniformLocation(prog, 'fog'),
      fogExtra: gl.getUniformLocation(prog, 'fogExtra'),
      pointPos: gl.getUniformLocation(prog, 'pointPos'),
      pointCol: gl.getUniformLocation(prog, 'pointCol'),
      skyHemi: gl.getUniformLocation(prog, 'skyHemi'),
      groundToon: gl.getUniformLocation(prog, 'groundToon'),
      rimLight: gl.getUniformLocation(prog, 'rimLight'),
      shadowParams: gl.getUniformLocation(prog, 'shadowParams'),
      shadowColor: gl.getUniformLocation(prog, 'shadowColor'),
      lightMatrix: gl.getUniformLocation(prog, 'lightMatrix'),
      shadowMap: gl.getUniformLocation(prog, 'shadowMap'),
      blendMode: gl.getUniformLocation(prog, 'blendMode')
    }
    const skinnedAlbedoLoc = gl.getUniformLocation(prog, 'albedoMap')
    if (skinnedAlbedoLoc && typeof gl.uniform1i === 'function') {
      const prev = activeProgram
      useProgram(prog)
      gl.uniform1i(skinnedAlbedoLoc, 1)
      if (prev && prev !== prog) useProgram(prev)
    }
    if (hasShadowApi) {
      const sp = compileProgram(gl, skinnedShadowVertexSource, shadowFragmentSource)
      if (sp) {
        const sBlockIdx = gl.getUniformBlockIndex(sp, 'BonePalette')
        if (sBlockIdx !== gl.INVALID_INDEX) {
          gl.uniformBlockBinding(sp, sBlockIdx, 0)
        }
        skinnedShadowProgram = sp
        skinnedShadowLightLoc = gl.getUniformLocation(sp, 'lightMatrix')
      }
    }
    skinnedCameraDirty = true
    skinnedBlendModeUniform = -1
    uploadLightingToSkinned()
    return true
  }

  function setSkinnedBlendModeUniform(val: number) {
    if (!skinnedLocs || skinnedBlendModeUniform === val) return
    gl.uniform1i(skinnedLocs.blendMode, val)
    skinnedBlendModeUniform = val
  }

  function uploadLighting(next: LightingInput) {
    lighting = normalizeLighting(next)
    shadowsEnabled = hasShadowApi && lighting.shadowsEnabled
    shadowTracker.markDirty()
    if (shadowsEnabled) {
      const targetSize = Math.min(maxDimension, Math.max(128, Math.round(lighting.shadowResolution || SHADOW_MAP_SIZE)))
      ensureShadowResources(targetSize)
    } else if (hasShadowApi && (shadowTexSize === 0 || shadowTexSize > 1)) {
      ensureShadowResources(1)
    }
    useProgram(program)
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
    const params = glShadowParams(lighting, hasShadowApi, shadowParamsScratch)
    if (shadowsEnabled && shadowTexSize > 0 && params[3] !== shadowTexSize) {
      shadowParamsScratch.set(params)
      shadowParamsScratch[3] = shadowTexSize
      gl.uniform4fv(shadowParamsLoc, shadowParamsScratch)
    } else {
      gl.uniform4fv(shadowParamsLoc, params)
    }
    gl.uniform4fv(shadowColorLoc, v.shadowColor)
    gl.uniformMatrix4fv(lightMatrixLoc, false, lighting.lightMatrix)
    uploadLightingToSkinned()
  }
  uploadLighting(lighting)

  const meshes = new Map<Mesh, WebGLBuffer>()
  const skinBuffers = new Map<Mesh, WebGLBuffer>()
  const batches = new Map<InstanceBatch, BatchUploadState & {
    vao: WebGLVertexArrayObject
    buffer: WebGLBuffer
    capacity: number
    uploads: number
    hasSkinAttrib: boolean
    boneUbo?: WebGLBuffer
    boneRevision?: number
  }>()
  let batchSorter: ReturnType<typeof createAlphaSorter> | undefined
  const getBatchSorter = () => (batchSorter ??= createAlphaSorter(16))
  const instanceSorter = createAlphaSorter(32)
  const cameraTracker = createCameraTracker()
  let lostHandler: ((event: Event) => void) | undefined
  let restoredHandler: ((event: Event) => void) | undefined
  let contextWasLost = false
  const lost = new Promise<void>(resolve => {
    lostHandler = (event: Event) => {
      contextWasLost = true
      event.preventDefault()
      resolve()
    }
    canvas.addEventListener('webglcontextlost', lostHandler, { once: true })
  })
  const restored = new Promise<void>(resolve => {
    restoredHandler = () => {
      // Release this detached canvas's restored WebGL slot immediately so low-poly.ts can allocate a clean replacement context.
      try {
        const lose = gl.getExtension('WEBGL_lose_context')
        if (lose && typeof lose.loseContext === 'function') lose.loseContext()
      } catch {
        // Ignore extension errors on restored probe context
      }
      resolve()
    }
    canvas.addEventListener('webglcontextrestored', restoredHandler, { once: true })
  })
  function cancelRestore() {
    if (restoredHandler) {
      canvas.removeEventListener('webglcontextrestored', restoredHandler)
      restoredHandler = undefined
    }
  }

  function release(batch: InstanceBatch) {
    const entry = batches.get(batch)
    if (!entry) return
    if (activeVao === entry.vao) activeVao = null
    gl.deleteVertexArray(entry.vao)
    if (activeArrayBuffer === entry.buffer) activeArrayBuffer = null
    gl.deleteBuffer(entry.buffer)
    if (entry.boneUbo) gl.deleteBuffer(entry.boneUbo)
    batches.delete(batch)
  }

  function ensureBoneUbo(
    batch: InstanceBatch,
    entry: { boneUbo?: WebGLBuffer; boneRevision?: number },
    stats: { uploadBytes: number }
  ): WebGLBuffer | null {
    const jm = batch.jointMatrices
    if (!jm || jm.length < 16) return null
    if (!entry.boneUbo) {
      entry.boneUbo = gl.createBuffer()
      gl.bindBuffer(gl.UNIFORM_BUFFER, entry.boneUbo)
      gl.bufferData(gl.UNIFORM_BUFFER, MAX_SKIN_BONES * 64, gl.DYNAMIC_DRAW)
      entry.boneRevision = -1
    }
    const rev = batch.jointRevision ?? -2
    if (entry.boneRevision !== rev || rev === -2) {
      const floatCount = Math.min(jm.length, MAX_SKIN_BONES * 16)
      gl.bindBuffer(gl.UNIFORM_BUFFER, entry.boneUbo)
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, jm, 0, floatCount)
      entry.boneRevision = rev
      stats.uploadBytes += floatCount * 4
    }
    return entry.boneUbo
  }

  function prepareBatch(batch: InstanceBatch, matrix: Matrix, blend: BlendMode, stats: { uploadBytes: number }) {
    let entry = batches.get(batch)
    if (!entry) {
      entry = {
        vao: gl.createVertexArray(),
        buffer: gl.createBuffer(),
        revision: -1,
        capacity: 0,
        uploads: 0,
        hasSkinAttrib: false
      }
      bindVao(entry.vao)
      let vertices = meshes.get(batch.mesh)
      if (!vertices) {
        vertices = gl.createBuffer()
        bindArrayBuffer(vertices)
        gl.bufferData(gl.ARRAY_BUFFER, packMeshVertices(batch.mesh), gl.STATIC_DRAW)
        meshes.set(batch.mesh, vertices)
      } else bindArrayBuffer(vertices)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 44, 0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 44, 12)
      gl.enableVertexAttribArray(6)
      gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 44, 24)
      gl.enableVertexAttribArray(7)
      gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 44, 36)
      if (batch.mesh.skin) {
        let skinBuf = skinBuffers.get(batch.mesh)
        if (!skinBuf) {
          skinBuf = gl.createBuffer()
          bindArrayBuffer(skinBuf)
          gl.bufferData(gl.ARRAY_BUFFER, packSkinVertices(batch.mesh.skin, batch.mesh.vertexCount), gl.STATIC_DRAW)
          skinBuffers.set(batch.mesh, skinBuf)
        } else bindArrayBuffer(skinBuf)
        gl.enableVertexAttribArray(8)
        gl.vertexAttribIPointer(8, 4, gl.UNSIGNED_BYTE, 20, 0)
        gl.enableVertexAttribArray(9)
        gl.vertexAttribPointer(9, 4, gl.FLOAT, false, 20, 4)
        entry.hasSkinAttrib = true
      }
      bindArrayBuffer(entry.buffer)
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i + 2)
        gl.vertexAttribPointer(i + 2, 4, gl.FLOAT, false, INSTANCE_SIZE * 4, i * 16)
        gl.vertexAttribDivisor(i + 2, 1)
      }
      batches.set(batch, entry)
    } else bindVao(entry.vao)

    const uploadData = resolveBatchUpload(entry, batch, blend, matrix, cameraTracker.revision, instanceSorter)
    if (uploadData) {
      bindArrayBuffer(entry.buffer)
      if (entry.uploads === 0) {
        gl.bufferData(gl.ARRAY_BUFFER, batch.data.byteLength, gl.STATIC_DRAW)
        entry.capacity = batch.data.byteLength
        entry.uploads = 1
      } else {
        if (entry.capacity < batch.data.byteLength) {
          entry.capacity = Math.max(entry.capacity * 2, batch.data.byteLength)
        }
        // Orphan dynamic instance buffer to avoid GPU pipeline stalls on in-flight draws
        gl.bufferData(gl.ARRAY_BUFFER, entry.capacity, streamDraw)
        entry.uploads = 2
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
  interface GlMsaaTarget {
    fbo: WebGLFramebuffer
    colorRb: WebGLRenderbuffer
    depthRb: WebGLRenderbuffer
    width: number
    height: number
  }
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
  let msaaTarget: GlMsaaTarget | null = null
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

  function ensureBlitProgram(): WebGLProgram {
    if (!backdropBlitProgram) {
      backdropBlitProgram = compileProgram(gl, FULLSCREEN_GLSL_VERTEX, BLIT_FRAGMENT)
      backdropBlitSceneLoc = gl.getUniformLocation(backdropBlitProgram, 'uScene')
      useProgram(backdropBlitProgram)
      if (backdropBlitSceneLoc) gl.uniform1i(backdropBlitSceneLoc, 0)
    }
    return backdropBlitProgram
  }

  function isContextLost(): boolean {
    return contextWasLost || (typeof gl.isContextLost === 'function' && gl.isContextLost())
  }

  function pruneDisposedShaders(): void {
    if (shaderPrograms.size === 0) return
    const lostCtx = isContextLost()
    for (const [shader, entry] of shaderPrograms) {
      if (shader.disposed) {
        if (!lostCtx && entry.program) {
          if (activeProgram === entry.program) activeProgram = null
          gl.deleteProgram(entry.program)
        }
        shaderPrograms.delete(shader)
      }
    }
  }

  function ensureShaderEntry(shader: ProceduralShader): GlShaderEntry | null {
    if (shader.disposed) {
      const existing = shaderPrograms.get(shader)
      if (existing) {
        if (!isContextLost() && existing.program) {
          if (activeProgram === existing.program) activeProgram = null
          gl.deleteProgram(existing.program)
        }
        shaderPrograms.delete(shader)
      }
      return null
    }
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
    if (activeFbo === target.fbo) activeFbo = null
    if (activeTex0 === target.tex) activeTex0 = null
    gl.deleteFramebuffer(target.fbo)
    gl.deleteTexture(target.tex)
    if (target.depthRb) gl.deleteRenderbuffer(target.depthRb)
  }

  function destroyMsaaTarget(target: GlMsaaTarget | null): void {
    if (!target) return
    if (activeFbo === target.fbo) activeFbo = null
    gl.deleteFramebuffer(target.fbo)
    gl.deleteRenderbuffer(target.colorRb)
    gl.deleteRenderbuffer(target.depthRb)
  }

  function ensureMsaaTarget(current: GlMsaaTarget | null, w: number, h: number): GlMsaaTarget | null {
    if (msaaSamples === 0 || w < 1 || h < 1) return null
    if (current && current.width === w && current.height === h) return current
    destroyMsaaTarget(current)
    const fbo = gl.createFramebuffer()
    const colorRb = gl.createRenderbuffer()
    const depthRb = gl.createRenderbuffer()
    if (!fbo || !colorRb || !depthRb) {
      if (fbo) gl.deleteFramebuffer(fbo)
      if (colorRb) gl.deleteRenderbuffer(colorRb)
      if (depthRb) gl.deleteRenderbuffer(depthRb)
      return null
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, colorRb)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaaSamples, gl.RGBA8, w, h)
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaaSamples, gl.DEPTH_COMPONENT24, w, h)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    bindFramebuffer(fbo)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRb)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb)
    const status = typeof gl.checkFramebufferStatus === 'function'
      ? gl.checkFramebufferStatus(gl.FRAMEBUFFER)
      : gl.FRAMEBUFFER_COMPLETE
    bindFramebuffer(null)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteRenderbuffer(depthRb)
      gl.deleteRenderbuffer(colorRb)
      gl.deleteFramebuffer(fbo)
      return null
    }
    return { fbo, colorRb, depthRb, width: w, height: h }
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
    bindTex0(tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    bindFramebuffer(fbo)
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
    bindFramebuffer(null)
    // Restore shadow map binding on TEXTURE0 so 3D rendering never hits a framebuffer feedback loop
    bindTex0(shadowTex)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      if (depthRb) gl.deleteRenderbuffer(depthRb)
      gl.deleteFramebuffer(fbo)
      gl.deleteTexture(tex)
      return null
    }
    return { fbo, tex, depthRb, width: w, height: h }
  }

  // Hoisted drawBatch state & callback to avoid per-frame closure allocation
  let frameMatrix: Matrix = lighting.lightMatrix
  let frameStats: { uploadBytes: number } = { uploadBytes: 0 }
  let frameBlend: BlendMode = 'opaque'
  let frameSkinned = false

  function drawBatch(batch: InstanceBatch) {
    if (batch.count === 0) return
    const blend: BlendMode = batch.blend ?? 'opaque'
    const wantsSkin = Boolean(batch.mesh.skin && batch.jointMatrices && batch.jointMatrices.length >= 16)
    const isSkinned = wantsSkin && ensureSkinnedPrograms()
    const blendModeInt = blend === 'opaque' ? 0 : blend === 'alpha' ? 1 : 2
    if (isSkinned !== frameSkinned) {
      frameSkinned = isSkinned
      useProgram(isSkinned && skinnedProgram ? skinnedProgram : program)
      if (isSkinned && skinnedLocs) {
        if (skinnedCameraDirty) {
          gl.uniformMatrix4fv(skinnedLocs.camera, false, frameMatrix)
          skinnedCameraDirty = false
        }
        setSkinnedBlendModeUniform(blendModeInt)
      } else {
        setBlendModeUniform(blendModeInt)
      }
    }
    if (blend !== frameBlend) {
      frameBlend = blend
      if (blend === 'opaque') {
        setBlend(false)
        setPolygonOffset(false)
        setDepthMask(true)
      } else if (blend === 'alpha') {
        setBlend(true)
        setPolygonOffset(true, -1, -1)
        setDepthMask(false)
        setBlendFunc(1)
      } else {
        setBlend(true)
        setPolygonOffset(false)
        setDepthMask(false)
        setBlendFunc(2)
      }
      if (frameSkinned) setSkinnedBlendModeUniform(blendModeInt)
      else setBlendModeUniform(blendModeInt)
    }
    const entry = prepareBatch(batch, frameMatrix, blend, frameStats)
    if (isSkinned) {
      const boneUbo = ensureBoneUbo(batch, entry, frameStats)
      if (boneUbo) gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, boneUbo)
    }
    bindTex1(resolveGlTexture(batch.texture))
    gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.mesh.vertexCount, batch.count)
  }

  return {
    name: 'WebGL 2',
    gpuInfo,
    lost,
    restored,
    cancelRestore,
    maxDimension,
    setLighting: uploadLighting,
    setBackdrop(shader) {
      backdropShader = shader
      backdropLastDrawMs = -1e9
      backdropLastRevision = -1
      if (!shader || (shader.resolutionScale === 1 && shader.fps === undefined)) {
        if (!isContextLost()) destroyColorTarget(backdropTarget)
        backdropTarget = null
      }
      pruneDisposedShaders()
    },
    setPostProcess(shaders) {
      postShaders = shaders
      if (shaders.length === 0) {
        if (!isContextLost()) {
          destroyColorTarget(postTargets[0])
          destroyColorTarget(postTargets[1])
          destroyMsaaTarget(msaaTarget)
        }
        postTargets[0] = null
        postTargets[1] = null
        msaaTarget = null
      } else if (shaders.length === 1 && postTargets[1]) {
        if (!isContextLost()) destroyColorTarget(postTargets[1])
        postTargets[1] = null
      }
      pruneDisposedShaders()
    },
    draw(matrix, clear, visible, stats, shadowCasters, alphaBatchesSorted) {
      pruneDisposedShaders()
      const cameraChanged = cameraTracker.update(matrix)

      // Tier 2 Directional Shadow Pass (cached until light or caster batch revisions change)
      if (shadowsEnabled && shadowProgram && shadowFbo) {
        const casters = shadowCasters ?? visible
        if (shadowTracker.needsUpdate(casters)) {
          bindTex0(null)
          bindFramebuffer(shadowFbo)
          setViewport(0, 0, shadowTexSize, shadowTexSize)
          setDepthTest(true)
          setDepthMask(true)
          setBlend(false)
          setPolygonOffset(true, 2, 2)
          gl.clear(gl.DEPTH_BUFFER_BIT)
          useProgram(shadowProgram)
          gl.uniformMatrix4fv(shadowPassLightLoc, false, lighting.lightMatrix)
          let shadowSkinned = false
          let skinnedShadowLightUploaded = false
          for (let i = 0; i < casters.length; i++) {
            const batch = casters[i]
            if ((batch.blend ?? 'opaque') !== 'opaque' || batch.castsShadows === false || !batch.count) continue
            const wantsSkin = Boolean(batch.mesh.skin && batch.jointMatrices && batch.jointMatrices.length >= 16)
            const isSkinned = wantsSkin && ensureSkinnedPrograms() && skinnedShadowProgram !== null
            if (isSkinned !== shadowSkinned) {
              shadowSkinned = isSkinned
              useProgram(isSkinned && skinnedShadowProgram ? skinnedShadowProgram : shadowProgram)
              if (isSkinned && !skinnedShadowLightUploaded && skinnedShadowLightLoc) {
                gl.uniformMatrix4fv(skinnedShadowLightLoc, false, lighting.lightMatrix)
                skinnedShadowLightUploaded = true
              }
            }
            const entry = prepareBatch(batch, matrix, 'opaque', stats)
            if (isSkinned) {
              const boneUbo = ensureBoneUbo(batch, entry, stats)
              if (boneUbo) gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, boneUbo)
            }
            gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.mesh.vertexCount, batch.count)
          }
          bindFramebuffer(null)
          setPolygonOffset(false)
          useProgram(program)
          bindTex0(shadowTex)
          shadowTracker.commit(casters)
        }
      }

      const usePost = postShaders.length > 0
      let sceneTarget: GlColorTarget | null = null
      let renderFbo: WebGLFramebuffer | null = null
      if (usePost) {
        msaaTarget = ensureMsaaTarget(msaaTarget, canvas.width, canvas.height)
        sceneTarget = ensureColorTarget(postTargets[0], canvas.width, canvas.height, !msaaTarget)
        postTargets[0] = sceneTarget
        renderFbo = msaaTarget && sceneTarget ? msaaTarget.fbo : (sceneTarget ? sceneTarget.fbo : null)
      }

      const nowMs = (backdropShader || usePost) ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : 0
      const timeSec = (nowMs - shaderStartMs) * 0.001

      setDepthMask(true)
      setDepthFunc(lessFunc)
      setBlend(false)
      setPolygonOffset(false)

      // 1. Update scaled/throttled offscreen backdrop BEFORE binding the main render target so we never switch FBOs mid-pass.
      let backdropEntry: GlShaderEntry | null = null
      let backdropNeedsOffscreen = false
      let backdropReady = false
      if (backdropShader && !backdropShader.disposed) {
        backdropEntry = ensureShaderEntry(backdropShader)
        if (backdropEntry && backdropEntry.program) {
          backdropNeedsOffscreen = backdropShader.resolutionScale !== 1 || backdropShader.fps !== undefined
          if (backdropNeedsOffscreen) {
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
                bindFramebuffer(backdropTarget.fbo)
                setViewport(0, 0, bw, bh)
                setDepthTest(false)
                setDepthMask(false)
                useProgram(backdropEntry.program)
                applyGlShaderUniforms(gl, backdropEntry.program, backdropShader, bw, bh, timeSec, lighting.sunDir)
                bindVao(ensureFullscreenVao())
                gl.drawArrays(gl.TRIANGLES, 0, 3)
                backdropLastDrawMs = nowMs
                backdropLastRevision = backdropShader.uniformRevision
                backdropLastShaderId = backdropShader.id
                stats.drawCalls += 1
                stats.triangles += 1
              }
              backdropReady = true
            }
          } else {
            backdropReady = true
          }
        }
      }

      // Check whether all opaque batches precede translucent batches (guaranteed by createFramePreparer)
      // so we can draw the sky backdrop AFTER opaques at z=1.0 with LEQUAL Early-Z rejection.
      let canSkyLast = backdropReady
      let opaqueSplit = visible.length
      if (backdropReady) {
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

      function drawMainBackdrop(earlyZ: boolean) {
        if (!backdropShader || !backdropEntry || !backdropEntry.program) return
        setBlend(false)
        setPolygonOffset(false)
        setDepthTest(earlyZ)
        setDepthMask(false)
        if (earlyZ) setDepthFunc(lequalFunc)
        if (backdropNeedsOffscreen && backdropTarget) {
          const blitProg = ensureBlitProgram()
          useProgram(blitProg)
          bindTex0(backdropTarget.tex)
          bindVao(ensureFullscreenVao())
          gl.drawArrays(gl.TRIANGLES, 0, 3)
        } else {
          useProgram(backdropEntry.program)
          applyGlShaderUniforms(gl, backdropEntry.program, backdropShader, canvas.width, canvas.height, timeSec, lighting.sunDir)
          bindVao(ensureFullscreenVao())
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          stats.drawCalls += 1
          stats.triangles += 1
        }
        if (earlyZ) setDepthFunc(lessFunc)
        setDepthTest(true)
        setDepthMask(true)
        useProgram(program)
        bindTex0(shadowTex)
      }

      bindFramebuffer(renderFbo)
      setViewport(0, 0, canvas.width, canvas.height)
      setDepthTest(true)
      setDepthFunc(lessFunc)
      setDepthMask(true)
      const c = backdropShader?.fallbackColor ?? clear
      setClearColor(c[0], c[1], c[2], c[3])
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

      if (backdropReady && !canSkyLast) {
        drawMainBackdrop(false)
      }

      useProgram(program)
      bindTex0(shadowTex)
      if (cameraChanged) {
        gl.uniformMatrix4fv(camera, false, matrix)
        skinnedCameraDirty = true
      }
      frameMatrix = matrix
      frameStats = stats
      frameBlend = 'opaque'
      frameSkinned = false
      setBlendModeUniform(0)

      if (backdropReady && canSkyLast) {
        for (let i = 0; i < opaqueSplit; i++) drawBatch(visible[i])
        drawMainBackdrop(true)
        frameBlend = 'opaque'
        frameSkinned = false
        setBlendModeUniform(0)
        if (opaqueSplit < visible.length) {
          if (alphaBatchesSorted === true) {
            for (let i = opaqueSplit; i < visible.length; i++) drawBatch(visible[i])
          } else {
            forEachOrderedBatch(matrix, visible.slice(opaqueSplit), false, getBatchSorter, drawBatch)
          }
        }
      } else {
        forEachOrderedBatch(matrix, visible, alphaBatchesSorted === true, getBatchSorter, drawBatch)
      }

      if (frameBlend !== 'opaque') {
        setBlend(false)
        setPolygonOffset(false)
        setDepthMask(true)
      }

      // Resolve 4x MSAA renderbuffer into single-sampled post-process input texture and discard transient tile memory
      if (msaaTarget && sceneTarget && usePost) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaaTarget.fbo)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneTarget.fbo)
        gl.blitFramebuffer(
          0, 0, canvas.width, canvas.height,
          0, 0, canvas.width, canvas.height,
          gl.COLOR_BUFFER_BIT, gl.NEAREST
        )
        if (hasInvalidateFbo) {
          gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, msaaDiscardAttachments)
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
        activeFbo = null
      } else if (!msaaTarget && sceneTarget && sceneTarget.depthRb && usePost && hasInvalidateFbo) {
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, depthDiscardAttachment)
      }

      // Post-processing chain
      if (sceneTarget && usePost) {
        let srcTex = sceneTarget.tex
        setDepthTest(false)
        setDepthMask(false)
        bindVao(ensureFullscreenVao())
        for (let i = 0; i < postShaders.length; i++) {
          const ps = postShaders[i]
          const isLast = i === postShaders.length - 1
          const entry = !ps.disposed ? ensureShaderEntry(ps) : null
          if (!isLast) {
            const dstIdx = (i + 1) & 1
            postTargets[dstIdx] = ensureColorTarget(postTargets[dstIdx], canvas.width, canvas.height, false)
            bindFramebuffer(postTargets[dstIdx]?.fbo ?? null)
          } else {
            bindFramebuffer(null)
          }
          setViewport(0, 0, canvas.width, canvas.height)
          if (entry && entry.program) {
            useProgram(entry.program)
            applyGlShaderUniforms(gl, entry.program, ps, canvas.width, canvas.height, timeSec, lighting.sunDir)
            bindTex0(srcTex)
            if (entry.sceneLoc) gl.uniform1i(entry.sceneLoc, 0)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
            stats.drawCalls += 1
            stats.triangles += 1
          } else {
            const blitProg = ensureBlitProgram()
            useProgram(blitProg)
            bindTex0(srcTex)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
          }
          if (!isLast) {
            const nextTarget = postTargets[(i + 1) & 1]
            if (nextTarget) srcTex = nextTarget.tex
          }
        }
        setDepthTest(true)
        setDepthMask(true)
        useProgram(program)
        bindTex0(shadowTex)
      }
    },
    release,
    releaseMesh(mesh) {
      for (const batch of batches.keys()) if (batch.mesh === mesh) release(batch)
      const buffer = meshes.get(mesh)
      if (buffer) {
        if (activeArrayBuffer === buffer) activeArrayBuffer = null
        gl.deleteBuffer(buffer)
      }
      meshes.delete(mesh)
      const skinBuf = skinBuffers.get(mesh)
      if (skinBuf) {
        if (activeArrayBuffer === skinBuf) activeArrayBuffer = null
        gl.deleteBuffer(skinBuf)
      }
      skinBuffers.delete(mesh)
    },
    dispose() {
      if (lostHandler) canvas.removeEventListener('webglcontextlost', lostHandler)
      if (!contextWasLost) cancelRestore()
      const alreadyLost = contextWasLost || (typeof gl.isContextLost === 'function' && gl.isContextLost())
      if (alreadyLost) {
        batches.clear()
        meshes.clear()
        glTextures.clear()
        defaultWhiteTex = null
        activeTex1 = null
        skinBuffers.clear()
        shaderPrograms.clear()
        backdropShader = null
        postShaders = []
        backdropTarget = null
        postTargets[0] = null
        postTargets[1] = null
        msaaTarget = null
        return
      }
      for (const batch of batches.keys()) release(batch)
      for (const buffer of meshes.values()) {
        if (activeArrayBuffer === buffer) activeArrayBuffer = null
        gl.deleteBuffer(buffer)
      }
      meshes.clear()
      for (const glTex of glTextures.values()) {
        if (activeTex1 === glTex) activeTex1 = null
        gl.deleteTexture(glTex)
      }
      glTextures.clear()
      if (defaultWhiteTex) {
        if (activeTex1 === defaultWhiteTex) activeTex1 = null
        gl.deleteTexture(defaultWhiteTex)
        defaultWhiteTex = null
      }
      for (const buffer of skinBuffers.values()) {
        if (activeArrayBuffer === buffer) activeArrayBuffer = null
        gl.deleteBuffer(buffer)
      }
      skinBuffers.clear()
      if (skinnedProgram) {
        if (activeProgram === skinnedProgram) activeProgram = null
        gl.deleteProgram(skinnedProgram)
        skinnedProgram = null
      }
      if (skinnedShadowProgram) {
        if (activeProgram === skinnedShadowProgram) activeProgram = null
        gl.deleteProgram(skinnedShadowProgram)
        skinnedShadowProgram = null
      }
      for (const entry of shaderPrograms.values()) {
        if (entry.program) {
          if (activeProgram === entry.program) activeProgram = null
          gl.deleteProgram(entry.program)
        }
      }
      shaderPrograms.clear()
      if (backdropBlitProgram) {
        if (activeProgram === backdropBlitProgram) activeProgram = null
        gl.deleteProgram(backdropBlitProgram)
      }
      if (fullscreenVao) {
        if (activeVao === fullscreenVao) activeVao = null
        gl.deleteVertexArray(fullscreenVao)
      }
      destroyMsaaTarget(msaaTarget)
      msaaTarget = null
      destroyColorTarget(backdropTarget)
      destroyColorTarget(postTargets[0])
      destroyColorTarget(postTargets[1])
      if (shadowTex) {
        if (activeTex0 === shadowTex) activeTex0 = null
        gl.deleteTexture(shadowTex)
      }
      if (shadowFbo) {
        if (activeFbo === shadowFbo) activeFbo = null
        gl.deleteFramebuffer(shadowFbo)
      }
      if (shadowProgram) {
        if (activeProgram === shadowProgram) activeProgram = null
        gl.deleteProgram(shadowProgram)
      }
      if (activeProgram === program) activeProgram = null
      gl.deleteProgram(program)
      if (typeof gl.isContextLost !== 'function' || !gl.isContextLost()) {
        const lose = gl.getExtension('WEBGL_lose_context')
        if (lose && typeof lose.loseContext === 'function') lose.loseContext()
      }
    }
  }
}
