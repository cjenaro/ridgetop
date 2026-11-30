import assert from 'node:assert/strict'
import test from 'node:test'
import {
  composeGlslSources,
  GlslTranspileError,
  reflectGlslShader,
  SHADER_HEADER_FLOATS,
  transpileGlslShader
} from '../packages/ridgetop/framework/glsl-transpile.ts'

const COMMON_MODULE = `#version 300 es
precision highp float;
#define PI 3.14159265
#define SAT(x) clamp(x, 0.0, 1.0)
#define ROT(a) mat2(cos(a), -sin(a), sin(a), cos(a))

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
`

const SDF_SCULPT_STUDY = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uSunDir;
uniform float uTwist;
uniform vec3 uTint;
out vec4 fragColor;

struct Hit {
  float d;
  int mat;
};

void twistPoint(inout vec3 p, float k) {
  float c = cos(k * p.y);
  float s = sin(k * p.y);
  p.xz = mat2(c, -s, s, c) * p.xz;
}

Hit mapScene(vec3 p) {
  twistPoint(p, uTwist);
  float d = length(p) - 1.0;
  int m = d < 0.01 ? 1 : 0;
  return Hit(d, m);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  vec3 ro = vec3(0.0, 0.0, 3.0);
  vec3 rd = normalize(vec3(uv, -1.5));
  float t = 0.0;
  Hit h = Hit(0.0, 0);
  for (int i = 0; i < 32; i++) {
    vec3 p = ro + rd * t;
    h = mapScene(p);
    if (h.d < 0.001 || t > 10.0) break;
    t += h.d;
  }
  float angle = atan(uv.y, uv.x);
  float band = mod(angle + uTime, PI);
  float inv = inversesqrt(max(dot(uv, uv), 0.001));
  vec3 col = mix(vec3(0.1), uTint * SAT(band * 0.2 + inv * 0.05), float(h.mat));
  fragColor = vec4(col, 1.0);
}
`

const POST_OPTICS_STUDY = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uScene;
uniform float uVignette;
out vec4 pixel;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec4 src = texture(uScene, uv);
  float d = length(uv - 0.5);
  float vig = smoothstep(0.9, 0.2, d * (1.0 + uVignette));
  pixel = vec4(src.rgb * vig, src.a);
}
`

test('composeGlslSources joins glsl-studies modules, strips duplicate headers, and expands macros', () => {
  const composed = composeGlslSources([
    COMMON_MODULE,
    `#ifdef ENABLE_EXTRA
    float extra() { return 1.0; }
    #else
    float extra() { return 0.5; }
    #endif
    void main() {
      mat2 m = ROT(PI * 0.25);
      float v = SAT(extra());
      fragColor = vec4(m[0], v, 1.0);
    }`
  ])

  assert.ok(!composed.includes('#version'), 'strips #version directives')
  assert.ok(!composed.includes('precision highp'), 'strips precision directives')
  assert.ok(composed.includes('3.14159265'), 'expands object-like PI macro')
  assert.ok(composed.includes('mat2(cos('), 'expands function-like ROT macro')
  assert.ok(composed.includes('clamp('), 'expands function-like SAT macro')
  assert.ok(composed.includes('return 0.5;'), 'evaluates #ifdef/#else branch')
  assert.ok(!composed.includes('return 1.0;'), 'skips inactive #ifdef branch')
})

test('reflectGlslShader extracts built-ins, custom uniforms, output variable, and WGSL offsets', () => {
  const ref = reflectGlslShader([COMMON_MODULE, SDF_SCULPT_STUDY])
  assert.equal(ref.mode, 'backdrop')
  assert.equal(ref.outputVar, 'fragColor')
  assert.equal(ref.usesResolution, true)
  assert.equal(ref.usesTime, true)
  assert.equal(ref.usesSunDir, true)
  assert.equal(ref.usesScene, false)
  assert.equal(ref.customUniforms.length, 2)
  assert.deepEqual(ref.customUniforms[0], {
    name: 'uTwist',
    type: 'float',
    floatOffset: SHADER_HEADER_FLOATS,
    components: 1
  })
  assert.deepEqual(ref.customUniforms[1], {
    name: 'uTint',
    type: 'vec3',
    floatOffset: SHADER_HEADER_FLOATS + 4,
    components: 3
  })
  assert.equal(ref.uniformBufferFloats, SHADER_HEADER_FLOATS + 8)
})

test('transpileGlslShader emits valid normalized GLSL ES 3.00, WGSL, and Godot 4 .gdshader for SDF study', () => {
  const glsl = transpileGlslShader([COMMON_MODULE, SDF_SCULPT_STUDY], 'glsl')
  assert.ok(glsl.fragment.startsWith('#version 300 es\nprecision highp float;'))
  assert.ok(glsl.vertex.includes('gl_VertexID'))
  assert.ok(glsl.fragment.includes('void twistPoint'))

  const wgsl = transpileGlslShader([COMMON_MODULE, SDF_SCULPT_STUDY], 'wgsl')
  assert.ok(wgsl.code.includes('struct RtUniforms'), 'emits uniform struct')
  assert.ok(wgsl.code.includes('uTwist: vec4f,'), 'packs custom float uniform as 16-byte vec4f')
  assert.ok(wgsl.code.includes('uTint: vec4f,'), 'packs custom vec3 uniform as 16-byte vec4f')
  assert.ok(wgsl.code.includes('@vertex fn vsMain'), 'emits fullscreen vertex shader')
  assert.ok(wgsl.code.includes('@fragment fn fsMain'), 'emits fragment entry point')
  assert.ok(wgsl.code.includes('struct Hit {'), 'preserves user struct')
  assert.ok(wgsl.code.includes('p: ptr<function, vec3f>'), 'converts inout param to ptr<function, T>')
  assert.ok(wgsl.code.includes('twistPoint(&p, rt_u.uTwist.x)'), 'passes pointer address at inout call site')
  assert.ok(wgsl.code.includes('select(0, 1,'), 'converts ternary ?: to WGSL select(false, true, cond)')
  assert.ok(wgsl.code.includes('atan2('), 'converts 2-arg atan(y, x) to atan2(y, x)')
  assert.ok(wgsl.code.includes('inverseSqrt('), 'converts inversesqrt to inverseSqrt')
  assert.ok(wgsl.code.includes('rt_fragCoord'), 'flips gl_FragCoord Y to match WebGL 2 origin')
  assert.ok(wgsl.code.includes('return fragColor;'), 'returns output color from fsMain')

  const gd = transpileGlslShader([COMMON_MODULE, SDF_SCULPT_STUDY], 'gdshader')
  assert.ok(gd.code.startsWith('shader_type canvas_item;'))
  assert.ok(gd.code.includes('uniform float uTwist;'))
  assert.ok(gd.code.includes('uniform vec3 uTint;'))
  assert.ok(gd.code.includes('void fragment()'))
  assert.ok(gd.code.includes('COLOR = vec4('))
  assert.ok(gd.code.includes('TIME'))
  assert.ok(gd.code.includes('SCREEN_PIXEL_SIZE'))
})

test('transpileGlslShader handles post-process uScene sampling across all targets', () => {
  const wgsl = transpileGlslShader(POST_OPTICS_STUDY, 'wgsl', { mode: 'post' })
  assert.equal(wgsl.reflection.usesScene, true)
  assert.equal(wgsl.reflection.outputVar, 'pixel')
  assert.ok(wgsl.code.includes('@group(0) @binding(1) var rt_sceneTex: texture_2d<f32>;'))
  assert.ok(wgsl.code.includes('@group(0) @binding(2) var rt_sceneSamp: sampler;'))
  assert.ok(wgsl.code.includes('rt_sample_scene('), 'samples scene via single-eval textureSampleLevel helper')
  assert.ok(wgsl.code.includes('textureSampleLevel(rt_sceneTex, rt_sceneSamp,'), 'uses textureSampleLevel for uniform control flow safety')

  const gd = transpileGlslShader(POST_OPTICS_STUDY, 'gdshader', { mode: 'post' })
  assert.ok(gd.code.includes('hint_screen_texture'))
  assert.ok(gd.code.includes('rt_sample_scene('), 'Y-flips Godot post-process screen sampling')
  assert.ok(gd.code.includes('COLOR = vec4('))
})

test('WGSL emitter handles vec+scalar promotion, swizzle assignment, early return, keywords, and switch default', () => {
  const glsl = `#version 300 es
  precision highp float;
  uniform vec2 iResolution;
  uniform float iTime;
  out vec4 fragColor;
  void main() {
    vec2 uv = gl_FragCoord.xy / iResolution - 0.5;
    vec3 ref = vec3(uv, 1.0);
    ref.xz = mat2(1.0, 0.0, 0.0, 1.0) * ref.xz;
    vec3 clamped = clamp(ref, 0.0, 1.0);
    if (iTime < 0.0) {
      fragColor = vec4(0.0);
      return;
    }
    int mode = 1;
    switch (mode) {
      case 1:
        clamped += 0.1;
        break;
    }
    fragColor = vec4(clamped, 1.0);
  }`
  const wgsl = transpileGlslShader(glsl, 'wgsl')
  assert.equal(wgsl.reflection.iResolutionComponents, 2)
  assert.ok(wgsl.code.includes('vec2f(0.5)'), 'promotes scalar to vec2f in vec - scalar')
  assert.ok(wgsl.code.includes('rt_kw_ref'), 'escapes WGSL reserved keyword ref')
  assert.ok(wgsl.code.includes('let rt_sw_1 ='), 'desugars multi-component swizzle assignment')
  assert.ok(!wgsl.code.includes('rt_kw_ref.xz ='), 'does not emit illegal WGSL swizzle assignment')
  assert.ok(wgsl.code.includes('clamp(rt_kw_ref, vec3f(0.0), vec3f(1.0))'), 'promotes clamp scalar bounds to vec3f')
  assert.ok(wgsl.code.includes('return fragColor;'), 'rewrites early return in main() to return outputVar')
  assert.ok(wgsl.code.includes('default: {}'), 'appends default case to switch when missing')
})

test('transpileGlslShader reports clear GlslTranspileError on missing main() or syntax error', () => {
  assert.throws(
    () => transpileGlslShader('float helper(float x) { return x * 2.0; }', 'wgsl'),
    (err: unknown) => err instanceof GlslTranspileError && err.message.includes('void main()')
  )
  assert.throws(
    () => transpileGlslShader('void main() { float x = ; }', 'wgsl'),
    (err: unknown) => err instanceof GlslTranspileError && err.line >= 1
  )
})
