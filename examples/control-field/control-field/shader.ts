export const CONTROL_FIELD_GLSL = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform float uSimTime;
uniform vec4 uCamera;

uniform vec4 uWaveA0;
uniform vec4 uWaveA1;
uniform vec4 uWaveA2;
uniform vec4 uWaveA3;
uniform vec4 uWaveA4;
uniform vec4 uWaveA5;
uniform vec4 uWaveA6;
uniform vec4 uWaveA7;

uniform vec4 uWaveB0;
uniform vec4 uWaveB1;
uniform vec4 uWaveB2;
uniform vec4 uWaveB3;
uniform vec4 uWaveB4;
uniform vec4 uWaveB5;
uniform vec4 uWaveB6;
uniform vec4 uWaveB7;

out vec4 fragColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash31(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// Vibrant, rich, joyful saturated palette (cobalt, emerald, purple, crimson, tangerine, teal)
vec3 vividHue(float h) {
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  return mix(vec3(0.16, 0.18, 0.22), k, 0.86);
}

// Exact analytical underdamped spring step response (overshoot + damped settle)
float springStep(float dt, float omega, float zeta) {
  if (dt <= 0.0) return 0.0;
  float wd = omega * sqrt(max(0.01, 1.0 - zeta * zeta));
  float env = exp(-zeta * omega * dt);
  return 1.0 - env * (cos(wd * dt) + (zeta * omega / wd) * sin(wd * dt));
}

// Evaluate one wave slot's contribution at card cell coordinate
vec4 sampleWave(vec2 cell, vec4 wa, vec4 wb, inout float impulse, inout float switchKick) {
  if (wb.w < 0.5) return vec4(0.0);
  float ageSinceStart = uSimTime - wa.z;
  if (ageSinceStart < 0.0) return vec4(0.0);

  float speed = max(0.5, wb.x);
  float width = max(0.5, wb.y);
  float strength = wb.z;

  float dist = length(cell - wa.xy);
  float radius = ageSinceStart * speed;
  float delta = radius - dist;

  float lead = smoothstep(-width * 0.85, width * 0.25, delta);
  float behind = max(0.0, delta);
  float tail = exp(-behind / (width * 2.8));
  float timeFade = exp(-ageSinceStart * 0.12);
  float env = lead * tail * timeFade * strength;

  if (env < 0.002) return vec4(0.0);

  float localAge = behind / speed;
  float ring = exp(-2.3 * localAge) * sin(13.0 * localAge);
  impulse += env * (0.44 * ring + 0.28 * exp(-1.7 * localAge));
  switchKick += env * exp(-2.5 * localAge);

  vec3 col = vividHue(wa.w);
  return vec4(col * env, env);
}

// Evaluate live animated state of card at integer grid cell (ix, iy)
void evalCardState(
  vec2 cell,
  out float sliderVal,
  out float switchPos,
  out float cardScale,
  out vec3 tileHueCol,
  out vec3 sliderHueCol,
  out float waveEnergy
) {
  float h0 = hash21(cell);
  float h1 = hash21(cell + vec2(17.3, 41.7));
  float h2 = hash21(cell + vec2(73.1, 19.9));
  float h3 = hash21(cell + vec2(113.7, 59.3));

  // Autonomous springy slider motion
  float slPeriod = 1.55 + h0 * 2.2;
  float slClock = uSimTime + h1 * 19.3;
  float slStep = floor(slClock / slPeriod);
  float slDt = slClock - slStep * slPeriod;
  float slPrev = 0.08 + 0.84 * hash31(vec3(cell, slStep - 1.0));
  float slNext = 0.08 + 0.84 * hash31(vec3(cell, slStep));
  float slSpring = springStep(slDt, 14.5 + h2 * 4.0, 0.34);
  float rawSlider = mix(slPrev, slNext, slSpring);

  // Autonomous springy switch flipping
  float swPeriod = 2.1 + h1 * 3.0;
  float swClock = uSimTime + h2 * 27.1;
  float swStep = floor(swClock / swPeriod);
  float swDt = swClock - swStep * swPeriod;
  float swPrev = step(0.45, hash31(vec3(cell + vec2(5.0, 9.0), swStep - 1.0)));
  float swNext = step(0.45, hash31(vec3(cell + vec2(5.0, 9.0), swStep)));
  float swSpring = springStep(swDt, 20.0 + h0 * 5.0, 0.31);
  float rawSwitch = mix(swPrev, swNext, swSpring);

  // Autonomous springy tile scale/energy pulse (some cards pop larger & brighter!)
  float scPeriod = 2.4 + h3 * 3.2;
  float scClock = uSimTime + h0 * 31.7;
  float scStep = floor(scClock / scPeriod);
  float scDt = scClock - scStep * scPeriod;
  float scPrev = 0.83 + 0.16 * hash31(vec3(cell + vec2(13.0, 3.0), scStep - 1.0));
  float scNext = 0.83 + 0.16 * hash31(vec3(cell + vec2(13.0, 3.0), scStep));
  float scSpring = springStep(scDt, 13.0 + h3 * 3.5, 0.36);
  float rawScale = mix(scPrev, scNext, scSpring);

  // Accumulate all 8 colour waves
  float impulse = 0.0;
  float switchKick = 0.0;
  vec4 wAcc = vec4(0.0);
  wAcc += sampleWave(cell, uWaveA0, uWaveB0, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA1, uWaveB1, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA2, uWaveB2, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA3, uWaveB3, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA4, uWaveB4, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA5, uWaveB5, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA6, uWaveB6, impulse, switchKick);
  wAcc += sampleWave(cell, uWaveA7, uWaveB7, impulse, switchKick);

  sliderVal = clamp(rawSlider + impulse * 0.55, 0.04, 0.98);
  float swExcite = clamp(switchKick * 0.65, 0.0, 1.0);
  switchPos = mix(rawSwitch, max(rawSwitch, 1.0), swExcite * 0.65);

  waveEnergy = clamp(wAcc.w, 0.0, 1.5);
  cardScale = clamp(rawScale + clamp(impulse * 0.14 + waveEnergy * 0.08, -0.05, 0.13), 0.78, 1.01);

  // Distinct rich per-card base colour + independent bright slider accent colour
  float cardHue = fract(h2 + 0.03 * sin(uSimTime * 0.2 + h1 * 6.2831));
  float slHue = fract(h3 + 0.38);
  vec3 baseTile = vividHue(cardHue);
  vec3 baseSlider = vividHue(slHue);

  if (wAcc.w > 0.001) {
    vec3 waveCol = wAcc.rgb / wAcc.w;
    float blend = clamp(1.0 - exp(-wAcc.w * 2.4), 0.0, 1.0);
    tileHueCol = mix(baseTile, waveCol, blend * 0.88);
    sliderHueCol = mix(baseSlider, mix(waveCol, vec3(1.0), 0.18), blend * 0.72);
  } else {
    tileHueCol = baseTile;
    sliderHueCol = baseSlider;
  }
}

// Analytical area-weighted average colour of a card (matches detail render smoothly at all scales)
vec3 evalCardMacro(vec2 cell) {
  float sliderVal;
  float switchPos;
  float cardScale;
  vec3 tileHueCol;
  vec3 sliderHueCol;
  float waveEnergy;
  evalCardState(cell, sliderVal, switchPos, cardScale, tileHueCol, sliderHueCol, waveEnergy);

  float onAmt = clamp(switchPos, 0.0, 1.0);
  float glow = clamp(waveEnergy, 0.0, 1.2);

  vec3 bgCol = vec3(0.055, 0.062, 0.082);
  float tileBright = mix(0.46, 0.78, clamp((cardScale - 0.80) * 4.5 + glow * 0.45, 0.0, 1.0));
  vec3 tileSurf = tileHueCol * tileBright;

  vec3 swCol = mix(vec3(0.16, 0.19, 0.23), vec3(0.18, 0.90, 0.40), onAmt);
  vec3 fillCol = sliderHueCol * 1.08;

  // Weighted area integral matching tile surface + left slider + top-right switch
  vec3 tileAvg = tileSurf * 0.74 + fillCol * (0.14 * sliderVal) + swCol * 0.12;
  float coverage = clamp(cardScale * cardScale * 0.86, 0.52, 0.92);
  return mix(bgCol, tileAvg, coverage);
}

// Signed distance to rounded box
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

// Signed distance to line segment
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// Sleek rounded geometric 7-segment SDF digit
float sdDigit(vec2 p, float digitVal) {
  float d = floor(clamp(digitVal, 0.0, 9.0) + 0.5);
  float hw = 0.046;
  float hh = 0.084;
  float gap = 0.009;
  float r = 0.0085;

  float d0 = sdSegment(p, vec2(-hw + gap,  hh), vec2( hw - gap,  hh)) - r;
  float d1 = sdSegment(p, vec2( hw,  hh - gap), vec2( hw,  gap)) - r;
  float d2 = sdSegment(p, vec2( hw, -gap),      vec2( hw, -hh + gap)) - r;
  float d3 = sdSegment(p, vec2(-hw + gap, -hh), vec2( hw - gap, -hh)) - r;
  float d4 = sdSegment(p, vec2(-hw, -gap),      vec2(-hw, -hh + gap)) - r;
  float d5 = sdSegment(p, vec2(-hw,  hh - gap), vec2(-hw,  gap)) - r;
  float d6 = sdSegment(p, vec2(-hw + gap, 0.0), vec2( hw - gap, 0.0)) - r;

  float lit = 10.0;
  if (abs(d - 1.0) > 0.25 && abs(d - 4.0) > 0.25) lit = min(lit, d0);
  if (abs(d - 5.0) > 0.25 && abs(d - 6.0) > 0.25) lit = min(lit, d1);
  if (abs(d - 2.0) > 0.25) lit = min(lit, d2);
  if (abs(d - 1.0) > 0.25 && abs(d - 4.0) > 0.25 && abs(d - 7.0) > 0.25) lit = min(lit, d3);
  if (abs(d - 0.0) < 0.25 || abs(d - 2.0) < 0.25 || abs(d - 6.0) < 0.25 || abs(d - 8.0) < 0.25) lit = min(lit, d4);
  if (abs(d - 1.0) > 0.25 && abs(d - 2.0) > 0.25 && abs(d - 3.0) > 0.25 && abs(d - 7.0) > 0.25) lit = min(lit, d5);
  if (abs(d - 0.0) > 0.25 && abs(d - 1.0) > 0.25 && abs(d - 7.0) > 0.25) lit = min(lit, d6);

  return lit;
}

// Detailed SDF card rendering in local cell coordinates
vec3 evalCardDetail(vec2 cell, vec2 local, float cellPx) {
  float sliderVal;
  float switchPos;
  float cardScale;
  vec3 tileHueCol;
  vec3 sliderHueCol;
  float waveEnergy;
  evalCardState(cell, sliderVal, switchPos, cardScale, tileHueCol, sliderHueCol, waveEnergy);

  float onAmt = clamp(switchPos, 0.0, 1.0);
  float glow = clamp(waveEnergy, 0.0, 1.2);

  float aspect = uCamera.w;
  vec2 p = vec2(local.x * aspect, local.y);
  float aa = 1.2 * aspect / max(cellPx, 1.0);

  vec3 bgCol = vec3(0.055, 0.062, 0.082);

  // 1. Vibrant rounded card tile body with springy scale pulse
  vec2 tileHalf = vec2(0.465 * aspect, 0.465) * cardScale;
  float tileRad = 0.165 * cardScale;
  float dTile = sdRoundBox(p, tileHalf, tileRad);
  float tileMask = 1.0 - smoothstep(-aa, aa, dTile);
  if (tileMask <= 0.001) return bgCol;

  float tileBright = mix(0.44, 0.80, clamp((cardScale - 0.80) * 4.5 + glow * 0.45, 0.0, 1.0));
  vec3 tileCol = tileHueCol * tileBright;
  // Subtle top highlight for soft tactile finish
  tileCol += vec3(0.04, 0.045, 0.05) * clamp(p.y * 1.1 + 0.35, 0.0, 1.0);

  // Scale inner controls gently with card scale so proportions stay crisp
  vec2 q = p / max(0.75, cardScale);

  // 2. Vertical Slider (left column of card)
  vec2 slCenter = vec2(-0.315 * aspect, 0.0);
  vec2 slHalf = vec2(0.072 * aspect, 0.355);
  float slRad = slHalf.x;
  float dSlTrack = sdRoundBox(q - slCenter, slHalf, slRad);
  float slTrackMask = 1.0 - smoothstep(-aa, aa, dSlTrack);

  vec3 slTrackCol = tileCol * 0.36;
  float slBottom = slCenter.y - slHalf.y;
  float slTop = slCenter.y + slHalf.y;
  float fillY = mix(slBottom + slRad * 1.1, slTop, sliderVal);
  float fillHeightMask = 1.0 - smoothstep(-aa, aa, q.y - fillY);

  vec3 fillCol = sliderHueCol * 1.12;
  vec3 slCol = mix(slTrackCol, fillCol, fillHeightMask);
  tileCol = mix(tileCol, slCol, slTrackMask);

  // 3. On/Off Switch (top-right of card, classic green/charcoal pill with crisp white thumb)
  vec2 swCenter = vec2(0.115 * aspect, 0.215);
  vec2 swHalf = vec2(0.245 * aspect, 0.118);
  float swRad = swHalf.y;
  float dSwTrack = sdRoundBox(q - swCenter, swHalf, swRad);
  float swTrackMask = 1.0 - smoothstep(-aa, aa, dSwTrack);

  vec3 swOffCol = vec3(0.16, 0.19, 0.23);
  vec3 swOnCol = vec3(0.18, 0.90, 0.40);
  vec3 swTrackCol = mix(swOffCol, swOnCol, onAmt);
  tileCol = mix(tileCol, swTrackCol, swTrackMask);

  float knobTravel = swHalf.x - swRad;
  float knobX = swCenter.x + mix(-knobTravel, knobTravel, clamp(switchPos, -0.09, 1.09));
  float knobR = swRad * 0.80;
  float dKnob = length(q - vec2(knobX, swCenter.y)) - knobR;
  float knobMask = 1.0 - smoothstep(-aa, aa, dKnob);
  tileCol = mix(tileCol, vec3(0.97, 0.98, 1.0), knobMask);

  // 4. Clean Three-Digit Number (bottom-right of card, directly on tile surface)
  float digitFade = smoothstep(12.0, 24.0, cellPx);
  if (digitFade > 0.005) {
    float readVal = floor(clamp(sliderVal * 999.0, 0.0, 999.0) + 0.5);
    float dHundreds = floor(readVal / 100.0);
    float dTens = floor(mod(readVal, 100.0) / 10.0);
    float dOnes = mod(readVal, 10.0);

    vec2 numCenter = vec2(0.12 * aspect, -0.175);
    float digitStep = 0.145;

    float rH = sdDigit(q - (numCenter + vec2(-digitStep, 0.0)), dHundreds);
    float rT = sdDigit(q - numCenter, dTens);
    float rO = sdDigit(q - (numCenter + vec2( digitStep, 0.0)), dOnes);

    float dLit = min(rH, min(rT, rO));
    float litMask = (1.0 - smoothstep(-aa, aa, dLit)) * digitFade;

    vec3 numCol = vec3(0.84, 0.87, 0.92);
    tileCol = mix(tileCol, numCol, litMask * 0.88);
  }

  return mix(bgCol, tileCol, tileMask);
}

// Evaluate one world point at current zoom level (continuous detail <-> macro blend)
vec3 evalWorldPoint(vec2 world, float cellPx) {
  vec2 cell = floor(world);
  vec2 local = fract(world) - vec2(0.5);

  if (cellPx <= 3.0) {
    return evalCardMacro(cell);
  }
  if (cellPx >= 9.5) {
    return evalCardDetail(cell, local, cellPx);
  }
  float t = smoothstep(3.0, 9.5, cellPx);
  return mix(evalCardMacro(cell), evalCardDetail(cell, local, cellPx), t);
}

void main() {
  float cols = max(0.5, uCamera.z);
  float aspect = uCamera.w;
  float cellPx = uResolution.x / cols;

  vec2 centered = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.x;
  vec2 world = uCamera.xy + vec2(centered.x * cols, centered.y * cols * aspect);

  vec3 col;
  if (cellPx < 3.8) {
    // 2x2 stratified supersampling in pixel footprint prevents moire at 100k-750k+ cards
    // while keeping every single card live and animated at 60 FPS
    vec2 pxStep = vec2(cols / uResolution.x, cols * aspect / uResolution.x);
    vec3 s0 = evalWorldPoint(world + vec2(-0.25, -0.25) * pxStep, cellPx);
    vec3 s1 = evalWorldPoint(world + vec2( 0.25, -0.25) * pxStep, cellPx);
    vec3 s2 = evalWorldPoint(world + vec2(-0.25,  0.25) * pxStep, cellPx);
    vec3 s3 = evalWorldPoint(world + vec2( 0.25,  0.25) * pxStep, cellPx);
    vec3 ssCol = 0.25 * (s0 + s1 + s2 + s3);

    float ssBlend = 1.0 - smoothstep(2.4, 3.8, cellPx);
    col = mix(evalWorldPoint(world, cellPx), ssCol, ssBlend);
  } else {
    col = evalWorldPoint(world, cellPx);
  }

  fragColor = vec4(col, 1.0);
}
`
