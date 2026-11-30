/**
 * Deterministic Node microbenchmark for Ridgetop's zero-dependency GLSL
 * multi-target transpiler and procedural shader uniform packer.
 *
 * Run: `node benchmarks/shader-bench.ts`
 */

import { performance } from 'node:perf_hooks'
import { createShader, transpileGlslShader } from '../packages/ridgetop/framework/index.ts'

const COMMON = `#version 300 es
precision highp float;
#define PI 3.14159265
#define SAT(x) clamp(x, 0.0, 1.0)
#define ROT(a) mat2(cos(a), -sin(a), sin(a), cos(a))

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * hash21(p);
    p = ROT(0.5) * p * 2.02;
    a *= 0.5;
  }
  return v;
}
`

const STUDY = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
uniform float uDensity;
uniform vec3 uAccent;
out vec4 fragColor;

struct Hit { float d; int mat; };

void twist(inout vec3 p, float k) {
  p.xz = ROT(k * p.y) * p.xz;
}

Hit mapScene(vec3 p) {
  twist(p, 0.4);
  float d = length(p) - 1.0 + fbm(p.xz) * 0.1 * uDensity;
  return Hit(d, d < 0.01 ? 1 : 0);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  vec3 ro = vec3(0.0, 0.0, 3.0);
  vec3 rd = normalize(vec3(uv, -1.5));
  float t = 0.0;
  Hit h = Hit(0.0, 0);
  for (int i = 0; i < 32; i++) {
    h = mapScene(ro + rd * t);
    if (h.d < 0.001 || t > 10.0) break;
    t += h.d;
  }
  vec3 col = mix(vec3(0.06, 0.09, 0.14), uAccent * SAT(dot(rd, uSunDir) * 0.5 + 0.5), float(h.mat));
  fragColor = vec4(col, 1.0);
}
`

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]
}

function measure(name: string, iterations: number, fn: () => void): { medianMs: number; p95Ms: number } {
  // Warmup
  for (let i = 0; i < Math.min(50, iterations); i++) fn()
  const samples: number[] = []
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now()
    fn()
    samples.push(performance.now() - t0)
  }
  samples.sort((a, b) => a - b)
  const medianMs = Number(percentile(samples, 0.5).toFixed(4))
  const p95Ms = Number(percentile(samples, 0.95).toFixed(4))
  console.log(`${name.padEnd(36)} median=${medianMs.toFixed(4)}ms  p95=${p95Ms.toFixed(4)}ms  (n=${iterations})`)
  return { medianMs, p95Ms }
}

const sources = [COMMON, STUDY]
measure('transpile -> GLSL ES 3.00', 200, () => { transpileGlslShader(sources, 'glsl') })
measure('transpile -> WebGPU WGSL', 200, () => { transpileGlslShader(sources, 'wgsl') })
measure('transpile -> Godot 4 .gdshader', 200, () => { transpileGlslShader(sources, 'gdshader') })

const shader = createShader({ sources, uniforms: { uDensity: 0.75, uAccent: [0.3, 0.8, 0.95] } })
const packRuns = 100_000
const t0 = performance.now()
for (let i = 0; i < packRuns; i++) {
  shader.packUniforms(1920, 1080, i * 0.016, [-0.48, 0.8, 0.36])
}
const totalPackMs = performance.now() - t0
const nsPerPack = (totalPackMs * 1e6) / packRuns
console.log(`${'packUniforms (hot path, 0 alloc)'.padEnd(36)} ${nsPerPack.toFixed(1)} ns/call  (${totalPackMs.toFixed(2)}ms / ${packRuns} calls)`)
shader.dispose()
