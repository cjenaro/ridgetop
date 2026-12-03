/**
 * Procedural GLSL ES 3.00 shaders for Crownshard's twilight Camp diorama.
 *
 * Uses Ridgetop's zero-dependency multi-target shader system (`createShader`)
 * so the same GLSL ES 3.00 modules run natively on WebGPU (WGSL), WebGL 2,
 * Canvas 2D (cached offscreen bake / fallback), and Godot 4 (`.gdshader`).
 */

import { color, createShader } from 'ridgetop'
import type { ProceduralShader } from 'ridgetop'

export const CAMP_SKY_FALLBACK = color('465a78')

/** Shared procedural noise & FBM module (glsl-studies modular pattern). */
export const CAMP_COMMON_GLSL = `#version 300 es
precision highp float;

#define SAT(x) clamp(x, 0.0, 1.0)

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

vec3 hash23(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm4(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.03 + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return v;
}
`

/**
 * Twilight sky, drifting volumetric clouds, twinkling stars, and distant
 * silhouetted mountain ridges matching Crownshard's camp fog (`#475c7a`).
 */
export const CAMP_BACKDROP_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
uniform float uCampShift;
uniform float uFirePulse;
uniform float uArmoryDim;
out vec4 fragColor;

float ridgeHeight(float x, float scale, float seed) {
  float h = valueNoise(vec2(x * scale + seed, seed * 0.37)) * 0.55;
  h += valueNoise(vec2(x * scale * 2.3 + seed * 1.9, seed * 0.71)) * 0.28;
  h += valueNoise(vec2(x * scale * 5.1 + seed * 3.1, seed * 1.13)) * 0.12;
  return h;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);

  // Horizon shifts gently as camera tilts between Title (0) and Camp/Armory (1)
  float horizon = 0.28 + uCampShift * 0.07;
  float skyY = SAT((uv.y - horizon) / max(1.0 - horizon, 0.01));

  // Twilight sky gradient anchored to Crownshard's camp fogColor (0.28, 0.36, 0.48)
  vec3 fogCol = vec3(0.28, 0.36, 0.48);
  vec3 midSky = vec3(0.15, 0.22, 0.37);
  vec3 zenith = vec3(0.055, 0.085, 0.18);
  vec3 sky = mix(fogCol, midSky, smoothstep(0.0, 0.42, skyY));
  sky = mix(sky, zenith, smoothstep(0.32, 0.96, skyY));

  // Warm dusk / hearthside horizon bounce synced subtly to campfire flicker
  float horizonBand = exp(-abs(uv.y - (horizon + 0.05)) * 7.5);
  float centerWarmth = exp(-p.x * p.x * 1.45);
  float horizonPulse = 0.5 + 0.35 * sin(uTime * 5.2) + 0.15 * sin(uTime * 11.7);
  vec3 duskGlow = vec3(0.76, 0.44, 0.28) * (0.24 + 0.10 * max(uFirePulse, horizonPulse));
  sky += duskGlow * horizonBand * (0.45 + 0.55 * centerWarmth) * (1.0 - 0.45 * uArmoryDim);

  // Subtle moonlit/sunlit atmospheric scattering halo in upper left
  vec2 moonPos = vec2(-0.42 * aspect, 0.78);
  float moonDist = length(p - moonPos);
  float moonHalo = exp(-moonDist * 3.8) * 0.24 + exp(-moonDist * 18.0) * 0.35;
  sky += vec3(0.68, 0.78, 0.96) * moonHalo * (1.0 - 0.35 * uArmoryDim);

  // Drifting volumetric cloud bands (2 parallax layers via FBM)
  vec2 cloudUv1 = vec2(p.x * 1.45 + uTime * 0.018, skyY * 2.4);
  float c1 = fbm4(cloudUv1 + vec2(fbm4(cloudUv1 * 1.3 - uTime * 0.008) * 0.45, 0.0));
  float mask1 = smoothstep(0.46, 0.78, c1) * smoothstep(0.04, 0.24, skyY) * (1.0 - smoothstep(0.58, 0.98, skyY));

  vec2 cloudUv2 = vec2(p.x * 2.35 + uTime * 0.031 + 4.2, skyY * 3.1 + 1.5);
  float c2 = fbm4(cloudUv2);
  float mask2 = smoothstep(0.52, 0.82, c2) * smoothstep(0.02, 0.18, skyY) * (1.0 - smoothstep(0.42, 0.88, skyY));

  vec3 cloudDark = vec3(0.14, 0.19, 0.31);
  vec3 cloudLit = mix(vec3(0.56, 0.64, 0.78), vec3(0.88, 0.62, 0.44), horizonBand * 0.65);
  float rimLight = SAT(dot(normalize(vec3(-0.35, 0.85, 0.38)), normalize(uSunDir)) * 0.5 + 0.5);
  vec3 cloudCol = mix(cloudDark, cloudLit, smoothstep(0.42, 0.76, c1) * (0.65 + 0.35 * rimLight));

  float totalCloud = SAT(mask1 * 0.55 + mask2 * 0.35);
  sky = mix(sky, cloudCol, totalCloud * (1.0 - 0.30 * uArmoryDim));

  // Faint twinkling stars in the upper zenith, occluded by clouds.
  // Use independent hash channels so presence (>0.982) does not correlate with phase, speed, or jitter.
  vec2 starGrid = p * 42.0;
  vec2 starCell = floor(starGrid);
  vec3 starRand = hash23(starCell);
  vec3 starJitter = hash23(starCell + vec2(19.37, 47.13));
  vec2 starOffset = (starJitter.xy - 0.5) * 0.65;
  vec2 starLocal = fract(starGrid) - 0.5 - starOffset;
  float starPresence = step(0.980, starRand.x);
  float starPhase = starRand.y * 6.2831853;
  float starSpeed = 0.7 + starRand.z * 2.9;
  float starTwinkle = 0.52 + 0.30 * sin(uTime * starSpeed + starPhase)
    + 0.18 * sin(uTime * (starSpeed * 1.73) + starJitter.z * 6.2831853);
  float starRadius = mix(36.0, 72.0, starJitter.z);
  float starDot = exp(-dot(starLocal, starLocal) * starRadius) * starPresence * starTwinkle;
  float starMask = smoothstep(0.35, 0.82, skyY) * (1.0 - totalCloud * 0.85);
  vec3 starTint = mix(vec3(0.80, 0.89, 1.0), vec3(1.0, 0.94, 0.82), starRand.y);
  sky += starTint * starDot * starMask * 0.82;

  // Distant silhouettes: far misty ridge + closer pine-toned mountain range
  float farRidge = horizon + 0.04 + ridgeHeight(p.x, 1.4, 2.1) * 0.18;
  float farMask = 1.0 - smoothstep(farRidge - 0.006, farRidge + 0.006, uv.y);
  vec3 farCol = mix(fogCol * 0.86, vec3(0.17, 0.23, 0.34), 0.45);
  sky = mix(sky, farCol, farMask * 0.85);

  float nearRidge = horizon - 0.02 + ridgeHeight(p.x, 2.2, 7.4) * 0.14;
  float nearMask = 1.0 - smoothstep(nearRidge - 0.005, nearRidge + 0.005, uv.y);
  vec3 nearCol = mix(vec3(0.11, 0.15, 0.23), fogCol * 0.72, SAT(uv.y * 2.2));
  sky = mix(sky, nearCol, nearMask * 0.92);

  // Subtle armory desaturation/dimming so gear cards stay crisp
  sky = mix(sky, sky * 0.76 + vec3(0.03, 0.04, 0.07), uArmoryDim * 0.55);

  fragColor = vec4(SAT(sky), 1.0);
}
`

/**
 * Lightweight hearthside post-processing pass: warm campfire glow + soft dusk
 * vignette framing the squad without dimming hero readability.
 */
export const CAMP_POST_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
uniform float uCampShift;
uniform float uFirePulse;
uniform float uArmoryDim;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec4 src = texture(uScene, uv);
  vec3 col = src.rgb;

  // Subtle warm radial firelight lift near the lower-center stone campfire
  vec2 fireCenter = vec2(0.5, 0.27 + uCampShift * 0.05);
  vec2 dFire = uv - fireCenter;
  dFire.x *= uResolution.x / max(uResolution.y, 1.0);
  float fireFalloff = exp(-dot(dFire, dFire) * 5.2);
  float flicker = 0.85 + 0.15 * sin(uTime * 7.3) + 0.25 * uFirePulse;
  col += vec3(0.16, 0.085, 0.025) * fireFalloff * flicker * (1.0 - 0.55 * uArmoryDim);

  // Painterly dusk vignette framing the camp edges
  vec2 centered = uv - 0.5;
  float edgeDist = length(centered * vec2(1.15, 1.05));
  float vig = 1.0 - smoothstep(0.34, 0.92, edgeDist);
  float vigStrength = mix(0.28, 0.16, uArmoryDim);
  vec3 vigTint = vec3(0.06, 0.09, 0.16);
  col = mix(mix(col * (1.0 - vigStrength), vigTint, vigStrength * 0.35), col, vig);

  fragColor = vec4(clamp(col, 0.0, 1.0), src.a);
}
`

export interface CrownshardCampShaders {
  readonly backdrop: ProceduralShader
  readonly post: ProceduralShader
  update(campShift: number, firePulse: number, armoryDim: number): void
  dispose(): void
}

/**
 * Create the Camp procedural backdrop + hearthside post-process shaders.
 * Tuned for mobile GPUs (`resolutionScale: 0.5`, `fps: 30` on backdrop).
 */
export function createCrownshardCampShaders(): CrownshardCampShaders {
  const backdrop = createShader({
    sources: [CAMP_COMMON_GLSL, CAMP_BACKDROP_GLSL],
    mode: 'backdrop',
    resolutionScale: 0.5,
    fps: 30,
    fallbackColor: CAMP_SKY_FALLBACK,
    label: 'crownshard-camp-sky',
    uniforms: {
      uCampShift: 0,
      uFirePulse: 0,
      uArmoryDim: 0
    }
  })

  const post = createShader({
    source: CAMP_POST_GLSL,
    mode: 'post',
    label: 'crownshard-camp-hearth-post',
    uniforms: {
      uCampShift: 0,
      uFirePulse: 0,
      uArmoryDim: 0
    }
  })

  let lastCampShift = 0
  let lastArmoryDim = 0

  return {
    backdrop,
    post,
    update(campShift: number, firePulse: number, armoryDim: number) {
      if (Math.abs(campShift - lastCampShift) > 1e-4) {
        backdrop.setUniform('uCampShift', campShift)
        lastCampShift = campShift
      }
      if (Math.abs(armoryDim - lastArmoryDim) > 1e-4) {
        backdrop.setUniform('uArmoryDim', armoryDim)
        lastArmoryDim = armoryDim
      }
      post.setUniform('uCampShift', campShift)
      post.setUniform('uFirePulse', firePulse)
      post.setUniform('uArmoryDim', armoryDim)
    },
    dispose() {
      backdrop.dispose()
      post.dispose()
    }
  }
}
