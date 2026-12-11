import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  applyGlShaderUniforms,
  composeGlslSources,
  createShader,
  transpileGlslShader,
  type ProceduralShader,
  type ShaderTarget,
} from "../packages/ridgetop/framework/shaders.ts";

// ---------------------------------------------------------------------------
// Test 1: ProceduralShader uniform atomicity & WebGL 2 upload parity
// ---------------------------------------------------------------------------

const SAMPLE_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uGain;
uniform int uMode;
uniform vec3 uTint;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  fragColor = vec4(uTint * uGain * (0.5 + 0.5 * sin(uTime + float(uMode) + uv.x)), 1.0);
}
`;

type ShaderAct =
  | { op: "set_gain"; val: number }
  | { op: "set_mode"; val: number }
  | { op: "set_tint"; val: [number, number, number] }
  | { op: "set_tint_partial_nan"; goodFirst: number }
  | { op: "set_unknown"; name: string; val: number }
  | { op: "compile"; target: ShaderTarget }
  | { op: "upload_gl"; w: number; h: number; t: number }
  | { op: "dispose" };

interface ShaderReply {
  ok: boolean;
  threw?: string;
  packedTint?: [number, number, number];
  getterTint?: number[];
  glTint?: number[];
}

interface ShaderSnap {
  disposed: boolean;
  rev: number;
  getterGain: number | undefined;
  getterTint: number[] | undefined;
  packedGain: number;
  packedTint: [number, number, number];
  glGain: number | undefined;
  glTint: number[] | undefined;
}

interface MockGlState {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  uploaded: Map<string, number[]>;
}

function makeMockGl(): MockGlState {
  const uploaded = new Map<string, number[]>();
  const locNames = new Map<object, string>();
  const program = {} as WebGLProgram;
  const gl = {
    getUniformLocation(_prog: WebGLProgram, name: string) {
      const tok = { name };
      locNames.set(tok, name);
      return tok;
    },
    uniform1f(loc: object, x: number) {
      uploaded.set(locNames.get(loc)!, [x]);
    },
    uniform1i(loc: object, x: number) {
      uploaded.set(locNames.get(loc)!, [x]);
    },
    uniform2f(loc: object, x: number, y: number) {
      uploaded.set(locNames.get(loc)!, [x, y]);
    },
    uniform3f(loc: object, x: number, y: number, z: number) {
      uploaded.set(locNames.get(loc)!, [x, y, z]);
    },
    uniform4f(loc: object, x: number, y: number, z: number, w: number) {
      uploaded.set(locNames.get(loc)!, [x, y, z, w]);
    },
  } as unknown as WebGL2RenderingContext;
  return { gl, program, uploaded };
}

interface ShaderApp {
  shader: ProceduralShader;
  mockGl: MockGlState;
  lastUploadRev: number;
}

const shaderHost = host<ShaderApp, ShaderAct, ShaderReply, ShaderSnap>({
  open() {
    const shader = createShader({
      source: SAMPLE_GLSL,
      mode: "backdrop",
      uniforms: { uGain: 1, uMode: 0, uTint: [0.25, 0.5, 0.75] },
    });
    return { shader, mockGl: makeMockGl(), lastUploadRev: -1 };
  },
  act(app, a): ShaderReply {
    const s = app.shader;
    try {
      if (a.op === "set_gain") {
        s.setUniform("uGain", a.val);
        return { ok: true };
      }
      if (a.op === "set_mode") {
        s.setUniform("uMode", a.val);
        return { ok: true };
      }
      if (a.op === "set_tint") {
        s.setUniform("uTint", a.val);
        return { ok: true };
      }
      if (a.op === "set_tint_partial_nan") {
        let threw: string | undefined;
        try {
          s.setUniform("uTint", [a.goodFirst, Number.NaN, 0.5]);
        } catch (err) {
          threw = err instanceof Error ? err.message : String(err);
        }
        const packed = s.packUniforms(64, 64, 0);
        const tintInfo = s.reflection.customUniforms.find((u) => u.name === "uTint")!;
        const off = tintInfo.floatOffset;
        const getter = s.getUniform("uTint");
        return {
          ok: !threw,
          threw,
          packedTint: [packed[off], packed[off + 1], packed[off + 2]],
          getterTint: Array.isArray(getter) ? [...getter] : undefined,
        };
      }
      if (a.op === "set_unknown") {
        s.setUniform(a.name, a.val);
        return { ok: true };
      }
      if (a.op === "compile") {
        s.compile(a.target);
        return { ok: true };
      }
      if (a.op === "upload_gl") {
        applyGlShaderUniforms(app.mockGl.gl, app.mockGl.program, s, a.w, a.h, a.t);
        app.lastUploadRev = s.uniformRevision;
        const getter = s.getUniform("uTint");
        return {
          ok: true,
          glTint: app.mockGl.uploaded.get("uTint"),
          getterTint: Array.isArray(getter) ? [...getter] : undefined,
        };
      }
      if (a.op === "dispose") {
        s.dispose();
        return { ok: true };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, threw: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): ShaderSnap {
    const s = app.shader;
    const packed = s.packUniforms(64, 64, 0);
    const gainOff = s.reflection.customUniforms.find((u) => u.name === "uGain")!.floatOffset;
    const tintOff = s.reflection.customUniforms.find((u) => u.name === "uTint")!.floatOffset;
    const gGain = s.getUniform("uGain");
    const gTint = s.getUniform("uTint");
    return {
      disposed: s.disposed,
      rev: s.uniformRevision,
      getterGain: typeof gGain === "number" ? gGain : undefined,
      getterTint: Array.isArray(gTint) ? [...gTint] : undefined,
      packedGain: packed[gainOff],
      packedTint: [packed[tintOff], packed[tintOff + 1], packed[tintOff + 2]],
      glGain: app.mockGl.uploaded.get("uGain")?.[0],
      glTint: app.mockGl.uploaded.get("uTint"),
    };
  },
});

export const shaderUniformsTest = test<ShaderAct, Record<string, never>, { sh: typeof shaderHost }>({
  id: "shader-uniforms",
  maxSteps: 12,
  hosts: { sh: shaderHost },
  state: () => ({}),
  choices(w): Choice<ShaderAct>[] {
    const s = w.snapshots.sh;
    const list: Choice<ShaderAct>[] = [
      choice<ShaderAct>({ op: "set_gain", val: (w.step % 4) * 0.5 }, 2),
      choice<ShaderAct>({ op: "set_mode", val: w.step % 3 }),
      choice<ShaderAct>({ op: "set_tint", val: [0.1 * ((w.step % 5) + 1), 0.5, 0.75] }, 2),
      choice<ShaderAct>({ op: "set_tint_partial_nan", goodFirst: 0.99 }, 3),
      choice<ShaderAct>({ op: "set_unknown", name: "uMissing", val: 42 }),
      choice<ShaderAct>({ op: "compile", target: "wgsl" }),
      choice<ShaderAct>({ op: "compile", target: "gdshader" }),
      choice<ShaderAct>({ op: "upload_gl", w: 128, h: 128, t: w.step * 0.1 }, 3),
    ];
    if (!s.disposed) list.push(choice<ShaderAct>({ op: "dispose" }));
    return list;
  },
  act(w, a) {
    w.hosts.sh.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as ShaderReply;
    if (sent.action.op === "set_tint_partial_nan" && r.threw && r.getterTint && r.packedTint) {
      const expected = r.getterTint.map((v) => Math.fround(v));
      expect(r.packedTint, "failed-setUniform-is-atomic").toEqual(expected);
    }
    if (sent.action.op === "upload_gl" && r.getterTint && r.glTint) {
      expect(r.glTint, "gl-uploaded-tint-matches-getter").toEqual(r.getterTint.map((v) => Math.fround(v)));
    }
  },
  check(w) {
    const s = w.snapshots.sh;
    if (!s.disposed && s.getterTint) {
      expect(s.packedTint, "packed-tint-matches-getter").toEqual(s.getterTint.map((v) => Math.fround(v)));
    }
    if (!s.disposed && s.getterGain !== undefined) {
      expect(s.packedGain, "packed-gain-matches-getter").toEqual(Math.fround(s.getterGain));
    }
  },
});

// ---------------------------------------------------------------------------
// Test 2: GLSL -> WGSL / GLSL / Godot transpiler structural invariants
// ---------------------------------------------------------------------------

type TranspileAct =
  | { op: "wgsl_reserved_uniform"; name: "target" | "ref" | "type" | "override" }
  | { op: "macro_with_swizzle_param" }
  | { op: "preprocessor_compound_if" }
  | { op: "prefix_inc_expr" }
  | { op: "for_multi_decl" }
  | { op: "godot_helper_and_shadow_out" };

interface TranspileReply {
  ok: boolean;
  error?: string;
  code?: string;
  issue?: string;
}

const WGSL_KW = new Set(["ref", "type", "fn", "let", "var", "loop", "override", "ptr", "alias", "target", "self", "continuing", "fallthrough"]);

const transpilerHost = host<Record<string, never>, TranspileAct, TranspileReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): TranspileReply {
    try {
      if (a.op === "wgsl_reserved_uniform") {
        const src = `#version 300 es
precision highp float;
uniform float ${a.name};
out vec4 fragColor;
void main() { fragColor = vec4(${a.name}, 0.0, 0.0, 1.0); }`;
        const out = transpileGlslShader(src, "wgsl");
        // Struct field and member access must escape WGSL reserved keywords!
        const badStructField = new RegExp(`^\\s*${a.name}:\\s*vec4f,`, "m").test(out.code);
        const badMemberAccess = out.code.includes(`rt_u.${a.name}.`);
        if (badStructField || badMemberAccess) {
          return {
            ok: false,
            code: out.code,
            issue: `WGSL emitted unescaped reserved keyword '${a.name}' in RtUniforms`,
          };
        }
        return { ok: true, code: out.code };
      }

      if (a.op === "macro_with_swizzle_param") {
        const src = `#version 300 es
precision highp float;
#define SCALE_X(x) (uv.x * x)
uniform vec2 uResolution;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  fragColor = vec4(SCALE_X(2.0), 0.0, 0.0, 1.0);
}`;
        const out = transpileGlslShader(src, "wgsl");
        return { ok: true, code: out.code };
      }

      if (a.op === "preprocessor_compound_if") {
        const src = `#version 300 es
#define A 1
#define B 1
out vec4 fragColor;
void main() {
#if defined(A) && defined(B)
  fragColor = vec4(1.0);
#else
  fragColor = vec4(0.0);
#endif
}`;
        const composed = composeGlslSources(src);
        if (!composed.includes("vec4(1.0)")) {
          return {
            ok: false,
            code: composed,
            issue: "#if defined(A) && defined(B) evaluated to false when both A and B are defined",
          };
        }
        return { ok: true, code: composed };
      }

      if (a.op === "prefix_inc_expr") {
        const src = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  int i = 0;
  int j = ++i;
  fragColor = vec4(float(j));
}`;
        const out = transpileGlslShader(src, "wgsl");
        if (out.code.includes("++i") || out.code.includes("i++)")) {
          return {
            ok: false,
            code: out.code,
            issue: "WGSL emitted illegal prefix/expression increment (++i / i++)",
          };
        }
        return { ok: true, code: out.code };
      }

      if (a.op === "for_multi_decl") {
        const src = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  float acc = 0.0;
  for (int i = 0, j = 4; i < j; i++) {
    acc += 0.1;
  }
  fragColor = vec4(acc);
}`;
        const out = transpileGlslShader(src, "wgsl");
        if (/for\s*\([^)]*\n/.test(out.code)) {
          return {
            ok: false,
            code: out.code,
            issue: "WGSL emitted invalid multi-statement newline inside for(...) initializer",
          };
        }
        return { ok: true, code: out.code };
      }

      if (a.op === "godot_helper_and_shadow_out") {
        const src = `#version 300 es
precision highp float;
out vec4 fragColor;
vec4 shade(vec4 fragColor) {
  return fragColor * 0.5;
}
void main() {
  fragColor = shade(vec4(1.0));
}`;
        const out = transpileGlslShader(src, "gdshader");
        if (/vec4\s+shade\s*\(\s*vec4\s+COLOR\s*\)/.test(out.code)) {
          return {
            ok: false,
            code: out.code,
            issue: "Godot emitter blindly renamed helper parameter 'fragColor' to built-in 'COLOR'",
          };
        }
        return { ok: true, code: out.code };
      }

      if (a.op === "glsl_substring_itime") {
        const src = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  float antiTime = 0.5;
  fragColor = vec4(antiTime);
}`;
        const out = transpileGlslShader(src, "glsl");
        if (out.fragment.includes("#define iTime uTime")) {
          return {
            ok: false,
            code: out.fragment,
            issue: "GLSL emitter injected #define iTime uTime because 'antiTime' contained substring 'iTime'",
          };
        }
        return { ok: true, code: out.fragment };
      }

      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  observe: () => ({}),
});

export const transpilerTest = test<TranspileAct, Record<string, never>, { tr: typeof transpilerHost }>({
  id: "glsl-transpiler",
  maxSteps: 6,
  hosts: { tr: transpilerHost },
  state: () => ({}),
  choices(): Choice<TranspileAct>[] {
    return [
      choice<TranspileAct>({ op: "wgsl_reserved_uniform", name: "target" }),
      choice<TranspileAct>({ op: "wgsl_reserved_uniform", name: "ref" }),
      choice<TranspileAct>({ op: "macro_with_swizzle_param" }),
      choice<TranspileAct>({ op: "preprocessor_compound_if" }),
      choice<TranspileAct>({ op: "prefix_inc_expr" }),
      choice<TranspileAct>({ op: "for_multi_decl" }),
      choice<TranspileAct>({ op: "godot_helper_and_shadow_out" }),
    ];
  },
  act(w, a) {
    w.hosts.tr.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as TranspileReply;
    assert(!r.error, `transpile-no-error-${sent.action.op}`, `${sent.action.op} threw: ${r.error}`);
    assert(!r.issue, `transpile-valid-${sent.action.op}`, r.issue ?? "");
    void WGSL_KW;
  },
  check() {},
});

export default shaderUniformsTest;
