/**
 * Procedural GLSL ES 3.00 shaders for Crownshard's Battle Weather and
 * World Map water/rivers/atmosphere.
 *
 * Shares `CAMP_COMMON_GLSL` (`hash21`, `hash23`, `valueNoise`, `fbm4`) so all
 * shaders compose cleanly and transpile to WebGPU (WGSL), WebGL 2, Canvas 2D,
 * and Godot 4 (`.gdshader`) with zero external dependencies.
 */

import { color, createShader } from 'ridgetop'
import type { ProceduralShader, Vec3 } from 'ridgetop'
import { CAMP_COMMON_GLSL } from './camp-shaders.ts'
import type { BattleWeatherId, TimeOfDayId } from './types.ts'

const WORLD_MAP_SKY_FALLBACK = color('132438')

/**
 * Parameterized Battle Sky backdrop reacting to biome fog/sky colors,
 * weather (`0=clear, 1=rain, 2=blizzard, 3=dusk`), and time of day (`0=day, 1=dusk, 2=night`).
 */
export const BATTLE_WEATHER_BACKDROP_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSkyTop;
uniform vec3 uSkyBot;
uniform float uWeather;
uniform float uTimeOfDay;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);

  float skyY = SAT(uv.y);
  vec3 sky = mix(uSkyBot, uSkyTop, smoothstep(0.0, 0.88, skyY));

  float isRain = step(0.5, uWeather) * step(uWeather, 1.5);
  float isBlizzard = step(1.5, uWeather) * step(uWeather, 2.5);
  float isDuskWeather = step(2.5, uWeather);
  float isNight = step(1.5, uTimeOfDay);
  float isDuskTod = step(0.5, uTimeOfDay) * step(uTimeOfDay, 1.5);

  // Wind-driven cloud speed increases in Rain & Blizzard
  float windSpeed = 0.018 + isRain * 0.045 + isBlizzard * 0.085;
  vec2 cloudUv = vec2(p.x * (1.5 + isBlizzard * 0.7) + uTime * windSpeed, skyY * 2.5 + isBlizzard * p.x * 0.22);
  float warp = fbm4(cloudUv * 1.25 - vec2(uTime * windSpeed * 0.5, 0.0));
  float c = fbm4(cloudUv + vec2(warp * 0.45, 0.0));

  float cloudCov = mix(0.48, 0.28, isRain + isBlizzard * 0.9);
  float cloudMask = smoothstep(cloudCov, cloudCov + 0.36, c) * smoothstep(0.05, 0.35, skyY);

  vec3 cloudBase = mix(uSkyTop * 0.75 + vec3(0.08), vec3(0.14, 0.19, 0.27), isRain);
  cloudBase = mix(cloudBase, vec3(0.62, 0.74, 0.84), isBlizzard * 0.72);
  vec3 cloudLit = mix(uSkyBot * 1.15 + vec3(0.12), vec3(0.86, 0.48, 0.34), SAT(isDuskWeather + isDuskTod * 0.7));
  cloudLit = mix(cloudLit, vec3(0.80, 0.91, 0.98), isBlizzard * 0.75);
  vec3 cloudCol = mix(cloudBase, cloudLit, smoothstep(0.45, 0.82, c));
  sky = mix(sky, cloudCol, cloudMask * (0.48 + 0.34 * SAT(isRain + isBlizzard)));

  // Dusk horizon glow (either Dusk weather or Dusk time of day)
  float duskAmt = SAT(isDuskWeather + isDuskTod * 0.65);
  float horizonBand = exp(-abs(uv.y - 0.18) * 6.5);
  sky += vec3(0.72, 0.32, 0.26) * horizonBand * duskAmt * 0.36;

  // Occasional subtle distant sheet-lightning glow inside Rain storm clouds
  if (isRain > 0.5) {
    float boltBucket = floor(uTime * 0.42);
    vec3 boltRand = hash23(vec2(boltBucket, 13.7));
    float boltLocalT = fract(uTime * 0.42);
    float trigger = step(0.78, boltRand.x);
    float flash = exp(-abs(boltLocalT - 0.12) * 32.0) + 0.5 * exp(-abs(boltLocalT - 0.21) * 42.0);
    float boltDx = p.x - (boltRand.y - 0.5) * aspect * 1.4;
    float region = exp(-(boltDx * boltDx) * 3.5);
    sky += vec3(0.42, 0.56, 0.78) * trigger * flash * region * cloudMask * 0.65;
  }

  // Decorrelated twinkling stars on Clear Night / Dusk Night skies
  float starVisibility = SAT((isNight + isDuskWeather * 0.45) * (1.0 - isRain * 0.9) * (1.0 - isBlizzard * 0.95));
  if (starVisibility > 0.05) {
    vec2 starGrid = p * 44.0;
    vec2 starCell = floor(starGrid);
    vec3 sRand = hash23(starCell);
    vec3 sJit = hash23(starCell + vec2(17.1, 53.7));
    vec2 sLocal = fract(starGrid) - 0.5 - (sJit.xy - 0.5) * 0.62;
    float sPres = step(0.980, sRand.x);
    float sTwink = 0.52 + 0.32 * sin(uTime * (0.7 + sRand.z * 2.8) + sRand.y * 6.2831853)
      + 0.16 * sin(uTime * (1.3 + sJit.z * 3.4) + sJit.z * 6.2831853);
    float sDot = exp(-dot(sLocal, sLocal) * mix(38.0, 74.0, sJit.z)) * sPres * sTwink;
    sky += vec3(0.86, 0.92, 1.0) * sDot * smoothstep(0.32, 0.85, skyY) * (1.0 - cloudMask * 0.8) * starVisibility * 0.75;
  }

  fragColor = vec4(SAT(sky), 1.0);
}
`

/**
 * Lightweight screen-space Battle Weather post-process (`rain`, `blizzard`, `dusk`).
 * Feathers down over the center of the tactical board so units, HP bars, and telegraphs stay crisp.
 */
export const BATTLE_WEATHER_POST_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
uniform float uWeather;
out vec4 fragColor;

float rainLayer(vec2 uv, float cols, float speed, float slant, float seedOffset) {
  vec2 st = vec2(uv.x + uv.y * slant, uv.y);
  vec2 grid = vec2(st.x * cols, st.y * cols * 0.24);
  vec2 colId = vec2(floor(grid.x), seedOffset);
  vec3 colRand = hash23(colId);
  float fall = grid.y + uTime * (speed + colRand.z * speed * 0.55) + colRand.y * 19.0;
  vec2 cell = vec2(floor(grid.x), floor(fall));
  vec3 dropRand = hash23(cell + vec2(seedOffset, 7.3));
  float activeDrop = step(0.68, dropRand.x);
  vec2 local = vec2(fract(grid.x) - 0.5 - (dropRand.y - 0.5) * 0.45, fract(fall));
  float streakX = exp(-local.x * local.x * 58.0);
  float streakY = smoothstep(0.0, 0.18, local.y) * (1.0 - smoothstep(0.15, 0.88, local.y));
  return streakX * streakY * activeDrop * (0.55 + 0.45 * dropRand.z);
}

float snowLayer(vec2 uv, float scale, float speed, float wind, float seedOffset) {
  vec2 st = uv * scale;
  st.x -= uTime * wind + sin(uv.y * 4.5 + uTime * 1.4 + seedOffset) * 0.45;
  st.y += uTime * speed;
  vec2 cell = floor(st);
  vec3 r = hash23(cell + vec2(seedOffset, 31.4));
  float present = step(0.80, r.x);
  vec2 local = fract(st) - 0.5 - (r.yz - 0.5) * 0.58;
  float flake = exp(-dot(local, local) * mix(20.0, 42.0, r.z));
  return flake * present * (0.5 + 0.5 * r.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  vec4 src = texture(uScene, uv);
  vec3 col = src.rgb;

  // Soft radial mask keeps the center tactical grid extra crisp
  float centerDist = length(p * vec2(0.85, 1.15));
  float edgeMask = smoothstep(0.18, 0.78, centerDist);
  float streakMask = mix(0.45, 1.0, edgeMask);

  float isRain = step(0.5, uWeather) * step(uWeather, 1.5);
  float isBlizzard = step(1.5, uWeather) * step(uWeather, 2.5);
  float isDusk = step(2.5, uWeather);

  if (isRain > 0.5) {
    float r1 = rainLayer(vec2(uv.x * aspect, uv.y), 26.0, 7.2, 0.22, 1.0);
    float r2 = rainLayer(vec2(uv.x * aspect, uv.y), 44.0, 10.5, 0.25, 9.0);
    float rain = SAT(r1 * 0.65 + r2 * 0.45) * streakMask;
    // Subtle cool wet-slate grade + crisp rain streaks
    col = mix(col, col * vec3(0.88, 0.94, 1.04), 0.24 * edgeMask);
    col += vec3(0.58, 0.76, 0.92) * rain * 0.34;
  } else if (isBlizzard > 0.5) {
    float s1 = snowLayer(vec2(uv.x * aspect, uv.y), 14.0, 2.4, 3.8, 3.0);
    float s2 = snowLayer(vec2(uv.x * aspect, uv.y), 24.0, 3.6, 5.2, 11.0);
    float mist = fbm4(vec2(uv.x * 3.2 - uTime * 0.42, uv.y * 2.4 + uTime * 0.14));
    float edgeMist = smoothstep(0.38, 0.85, mist) * edgeMask;
    col = mix(col, vec3(0.74, 0.88, 0.98), edgeMist * 0.26);
    col += vec3(0.88, 0.96, 1.0) * SAT(s1 * 0.7 + s2 * 0.5) * streakMask * 0.42;
  } else if (isDusk > 0.5) {
    // Painterly amber-to-indigo twilight framing for ambush-crit mood
    float vig = 1.0 - smoothstep(0.30, 0.95, centerDist);
    vec3 twilightTint = mix(vec3(0.14, 0.10, 0.26), vec3(0.26, 0.14, 0.16), SAT(1.0 - uv.y * 1.4));
    col = mix(mix(col * 0.78, twilightTint, 0.32), col * vec3(1.04, 0.98, 0.94), vig);
  }

  fragColor = vec4(SAT(col), src.a);
}
`

/**
 * Maritime twilight sky & drifting sea-mist backdrop behind Crownshard's 3D World Map diorama.
 */
export const WORLD_MAP_BACKDROP_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);

  vec3 deepSea = vec3(0.055, 0.11, 0.185);
  vec3 horizonSea = vec3(0.10, 0.20, 0.31);
  vec3 skyTop = vec3(0.05, 0.085, 0.16);
  vec3 col = mix(deepSea, horizonSea, smoothstep(0.0, 0.48, uv.y));
  col = mix(col, skyTop, smoothstep(0.45, 0.98, uv.y));

  // Soft rolling sea-mist bands
  float mist = fbm4(vec2(p.x * 1.6 + uTime * 0.015, uv.y * 2.8 - uTime * 0.008));
  float mistMask = smoothstep(0.42, 0.78, mist) * 0.26;
  col = mix(col, vec3(0.24, 0.40, 0.56), mistMask);

  // Faint decorrelated stars in upper sky
  vec2 starGrid = p * 46.0;
  vec2 starCell = floor(starGrid);
  vec3 sRand = hash23(starCell);
  vec3 sJit = hash23(starCell + vec2(23.1, 41.7));
  vec2 sLocal = fract(starGrid) - 0.5 - (sJit.xy - 0.5) * 0.6;
  float sPres = step(0.982, sRand.x);
  float sTwink = 0.55 + 0.45 * sin(uTime * (0.8 + sRand.z * 2.4) + sRand.y * 6.2831853);
  float sDot = exp(-dot(sLocal, sLocal) * 52.0) * sPres * sTwink * smoothstep(0.50, 0.92, uv.y);
  col += vec3(0.84, 0.92, 1.0) * sDot * 0.65;

  fragColor = vec4(SAT(col), 1.0);
}
`

/**
 * World Map water & river shader post-process:
 * Masks ocean, Silverfen River, Millers' Creek, and lake surfaces by cool cyan/blue chroma
 * and overlays animated flowing water caustics, wave ripples, and specular sunlight glints
 * (plus subtle ember shimmer on Emberwaste lava channels).
 */
export const WORLD_MAP_WATER_POST_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec4 src = texture(uScene, uv);
  vec3 col = src.rgb;

  // Chroma mask isolating ocean (#1e4d70), Silverfen river (#3fa9d6), and Millers' Creek (#4db8e0)
  float blueDom = col.b - max(col.r * 1.22, col.g * 0.92);
  float cyanDom = min(col.g, col.b) - col.r * 1.25;
  float waterMask = smoothstep(0.03, 0.14, max(blueDom, cyanDom)) * smoothstep(0.14, 0.30, col.b);
  // Brighter cyan distinguishes rivers/shallows from deep ocean basin
  float riverMask = smoothstep(0.32, 0.56, col.g) * waterMask;

  if (waterMask > 0.01) {
    // Dual-layer flowing water ripples & Voronoi-like interference caustics
    vec2 flow1 = p * 22.0 + vec2(uTime * 0.42, -uTime * 0.58);
    vec2 flow2 = p * 31.0 + vec2(-uTime * 0.31, -uTime * 0.72);
    float w1 = valueNoise(flow1);
    float w2 = valueNoise(flow2 + vec2(w1 * 1.4, -w1 * 0.9));
    float caustic = pow(SAT(1.0 - abs(w1 - w2) * 3.4), 3.0);

    // Flowing directional river foam/current highlights
    float stream = sin(p.y * 54.0 + uTime * 3.2 + w1 * 5.0) * 0.5 + 0.5;
    float glint = smoothstep(0.76, 0.96, w2) * (0.55 + 0.45 * stream);

    vec3 causticTint = mix(vec3(0.28, 0.62, 0.84), vec3(0.68, 0.94, 1.0), riverMask);
    col += causticTint * (caustic * (0.14 + 0.16 * riverMask) + glint * (0.12 + 0.18 * riverMask)) * waterMask;
  }

  // Subtle ember shimmer on Emberwaste lava rivers (warm high-red, low-blue chroma)
  float lavaMask = smoothstep(0.28, 0.52, col.r - col.b * 1.8) * smoothstep(0.18, 0.45, col.g) * (1.0 - smoothstep(0.18, 0.45, col.b));
  if (lavaMask > 0.01) {
    float ember = valueNoise(p * 26.0 + vec2(uTime * 0.55, uTime * 0.35));
    col += vec3(0.32, 0.14, 0.02) * smoothstep(0.45, 0.88, ember) * lavaMask;
  }

  // Soft maritime vignette around the diorama edges
  vec2 centered = uv - 0.5;
  float vig = 1.0 - smoothstep(0.38, 0.96, length(centered * vec2(1.1, 1.05)));
  col = mix(col * 0.82, col, vig);

  fragColor = vec4(SAT(col), src.a);
}
`

function weatherToFloat(weather: BattleWeatherId): number {
  if (weather === 'rain') return 1
  if (weather === 'blizzard') return 2
  if (weather === 'dusk') return 3
  return 0
}

function timeOfDayToFloat(tod: TimeOfDayId): number {
  if (tod === 'dusk') return 1
  if (tod === 'night') return 2
  return 0
}

export interface CrownshardBattleShaders {
  readonly backdrop: ProceduralShader
  readonly post: ProceduralShader
  configure(weather: BattleWeatherId, timeOfDay: TimeOfDayId, skyTop: Vec3, skyBot: Vec3): boolean
  dispose(): void
}

export function createCrownshardBattleShaders(): CrownshardBattleShaders {
  const backdrop = createShader({
    sources: [CAMP_COMMON_GLSL, BATTLE_WEATHER_BACKDROP_GLSL],
    mode: 'backdrop',
    resolutionScale: 0.5,
    fps: 30,
    label: 'crownshard-battle-sky',
    uniforms: {
      uSkyTop: [0.18, 0.30, 0.48],
      uSkyBot: [0.36, 0.50, 0.66],
      uWeather: 0,
      uTimeOfDay: 0
    }
  })

  const post = createShader({
    sources: [CAMP_COMMON_GLSL, BATTLE_WEATHER_POST_GLSL],
    mode: 'post',
    label: 'crownshard-battle-weather-post',
    uniforms: {
      uWeather: 0
    }
  })

  return {
    backdrop,
    post,
    /** Updates battle shader uniforms and returns `true` when post-process should be active. */
    configure(weather: BattleWeatherId, timeOfDay: TimeOfDayId, skyTop: Vec3, skyBot: Vec3): boolean {
      const w = weatherToFloat(weather)
      const tod = timeOfDayToFloat(timeOfDay)
      backdrop.setUniform('uSkyTop', skyTop)
      backdrop.setUniform('uSkyBot', skyBot)
      backdrop.setUniform('uWeather', w)
      backdrop.setUniform('uTimeOfDay', tod)
      post.setUniform('uWeather', w)
      return weather !== 'clear'
    },
    dispose() {
      backdrop.dispose()
      post.dispose()
    }
  }
}

export interface CrownshardWorldMapShaders {
  readonly backdrop: ProceduralShader
  readonly post: ProceduralShader
  dispose(): void
}

export function createCrownshardWorldMapShaders(): CrownshardWorldMapShaders {
  const backdrop = createShader({
    sources: [CAMP_COMMON_GLSL, WORLD_MAP_BACKDROP_GLSL],
    mode: 'backdrop',
    resolutionScale: 0.5,
    fps: 30,
    fallbackColor: WORLD_MAP_SKY_FALLBACK,
    label: 'crownshard-worldmap-sky'
  })

  const post = createShader({
    sources: [CAMP_COMMON_GLSL, WORLD_MAP_WATER_POST_GLSL],
    mode: 'post',
    label: 'crownshard-worldmap-water-post'
  })

  return {
    backdrop,
    post,
    dispose() {
      backdrop.dispose()
      post.dispose()
    }
  }
}
