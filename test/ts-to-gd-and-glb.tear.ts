import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { bakeMotifWav, encodeGlb } from "../packages/ridgetop/framework/binary-encoders.ts";
import { bakeVertexAO, box, capsuleMesh, cylinder } from "../packages/ridgetop/framework/geometry.ts";
import { instances } from "../packages/ridgetop/framework/instances.ts";
import { compileTsToGd } from "../packages/ridgetop/tools/ts-to-gd.ts";

// ---------------------------------------------------------------------------
// Test 1: TS -> GDScript 4 compiler invariants
// ---------------------------------------------------------------------------

type GdCase =
  | "destructuring_assign"
  | "labeled_loop"
  | "builtin_log_shadow"
  | "boxed_closure_bleed"
  | "switch_fallthrough"
  | "closures_and_defaults"
  | "optional_chain_and_spread"
  | "regex_and_templates";

type GdAct = { op: "compile"; kind: GdCase };

interface GdReply {
  ok: boolean;
  error?: string;
  gd?: string;
  issue?: string | null;
}

function checkGdStructure(gd: string, label: string): string | null {
  if (!gd.startsWith("extends RefCounted")) return `${label}: missing extends RefCounted header`;
  // Check basic delimiter balance outside string literals and comments
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let inStr = false;
  let esc = false;
  for (const rawLine of gd.split("\n")) {
    let i = 0;
    while (i < rawLine.length) {
      const ch = rawLine[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === "#") break;
        if (ch === '"') inStr = true;
        else if (ch === "(") paren++;
        else if (ch === ")") paren--;
        else if (ch === "[") bracket++;
        else if (ch === "]") bracket--;
        else if (ch === "{") brace++;
        else if (ch === "}") brace--;
      }
      i++;
    }
    inStr = false;
    esc = false;
  }
  if (paren !== 0 || bracket !== 0 || brace !== 0) {
    return `${label}: unbalanced delimiters paren=${paren} bracket=${bracket} brace=${brace}`;
  }
  return null;
}

const gdHost = host<Record<string, never>, GdAct, GdReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): GdReply {
    try {
      if (a.kind === "destructuring_assign") {
        const src = `
export function swap(a: number, b: number): [number, number] {
  [a, b] = [b, a]
  return [a, b]
}
`;
        const gd = compileTsToGd(src, "swap.ts");
        const structErr = checkGdStructure(gd, a.kind);
        if (structErr) return { ok: true, gd, issue: structErr };
        // Extract func swap body and verify that `a =` and `b =` assignments are actually emitted!
        const fnBody = gd.slice(gd.indexOf("func swap("));
        const assignsA = /^\s+a\s*=/m.test(fnBody);
        const assignsB = /^\s+b\s*=/m.test(fnBody);
        if (!assignsA || !assignsB) {
          return {
            ok: true,
            gd,
            issue: `Destructuring assignment [a, b] = [b, a] silently dropped (assignsA=${assignsA}, assignsB=${assignsB})`,
          };
        }
        return { ok: true, gd, issue: null };
      }

      if (a.kind === "labeled_loop") {
        const src = `
export function findPair(limit: number): number {
  let found = -1
  outer: for (let i = 0; i < limit; i++) {
    for (let j = 0; j < limit; j++) {
      if (i + j === 3) {
        found = i * 10 + j
        break outer
      }
    }
  }
  return found
}
`;
        const gd = compileTsToGd(src, "labeled.ts");
        const structErr = checkGdStructure(gd, a.kind);
        if (structErr) return { ok: true, gd, issue: structErr };
        const fnBody = gd.slice(gd.indexOf("func findPair("));
        const hasLoop = /\bwhile\b|\bfor\b/.test(fnBody);
        if (!hasLoop) {
          return {
            ok: true,
            gd,
            issue: "Labeled statement `outer: for (...)` was silently dropped (no loop emitted in func findPair)",
          };
        }
        return { ok: true, gd, issue: null };
      }

      if (a.kind === "builtin_log_shadow") {
        // Parameter named `log` (or `absf` / `randf` / `asin`) shadows GDScript built-in `log()` emitted by Math.log()!
        const src = `
export function logRatio(log: number, absf: number): number {
  return Math.log(log) + Math.abs(absf)
}
`;
        const gd = compileTsToGd(src, "shadow.ts");
        const structErr = checkGdStructure(gd, a.kind);
        if (structErr) return { ok: true, gd, issue: structErr };
        const fnBody = gd.slice(gd.indexOf("func logRatio("));
        // If `log` or `absf` was left unescaped as parameter name while calling `log(...)` / `absf(...)`, GDScript shadows/fails!
        const unescapedLog = /func logRatio\([^)]*\blog\s*=/.test(fnBody) && /\blog\(/.test(fnBody);
        const unescapedAbsf = /func logRatio\([^)]*\babsf\s*=/.test(fnBody) && /\babsf\(/.test(fnBody);
        if (unescapedLog || unescapedAbsf) {
          return {
            ok: true,
            gd,
            issue: `Unescaped parameter collides with GDScript built-in math call (log=${unescapedLog}, absf=${unescapedAbsf})`,
          };
        }
        return { ok: true, gd, issue: null };
      }

      if (a.kind === "boxed_closure_bleed") {
        // Test that a closure mutating `count` in fnA doesn't break an unrelated fnB's parameter `count`
        const src = `
export function makeCounter(): () => number {
  let count = 0
  return () => ++count
}
export function double(count: number): number {
  return count * 2
}
`;
        const gd = compileTsToGd(src, "box.ts");
        return { ok: true, gd, issue: checkGdStructure(gd, a.kind) };
      }

      if (a.kind === "switch_fallthrough") {
        const src = `
export function classify(x: number): number {
  let total = 0
  for (let i = 0; i < 3; i++) {
    switch (x + i) {
      case 0:
      case 1:
        total += 10
        continue
      default:
        total += 1
        break
    }
  }
  return total
}
`;
        const gd = compileTsToGd(src, "switch.ts");
        return { ok: true, gd, issue: checkGdStructure(gd, a.kind) };
      }

      if (a.kind === "closures_and_defaults") {
        const src = `
export function makeAdder(base = 10, ...rest: number[]): (x?: number) => number {
  let acc = base
  for (const r of rest) acc += r
  const step = (x = 1) => {
    acc += x
    return acc
  }
  return step
}
`;
        const gd = compileTsToGd(src, "closures.ts");
        return { ok: true, gd, issue: checkGdStructure(gd, a.kind) };
      }

      if (a.kind === "optional_chain_and_spread") {
        const src = `
export function mergeObj(a?: { x?: number; fn?: (v: number) => number }, b?: { y: number }) {
  const merged = { ...a, ...b, z: a?.fn?.(a?.x ?? 1) ?? 0 }
  return [merged.z, ...[1, 2]]
}
`;
        const gd = compileTsToGd(src, "opt.ts");
        return { ok: true, gd, issue: checkGdStructure(gd, a.kind) };
      }

      const src = `
export function fmt(name: string, n: number): string {
  const clean = name.trim().replace(/[^a-z0-9]+/gi, "-")
  return \`\${clean}:\${n.toFixed(2)}\`
}
`;
      const gd = compileTsToGd(src, "tmpl.ts");
      return { ok: true, gd, issue: checkGdStructure(gd, a.kind) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const tsToGdCompilerTest = test<GdAct, Record<string, never>, { gd: typeof gdHost }>({
  id: "ts-to-gd-compiler",
  maxSteps: 10,
  hosts: { gd: gdHost },
  state: () => ({}),
  choices(): Choice<GdAct>[] {
    const cases: GdCase[] = [
      "destructuring_assign",
      "labeled_loop",
      "builtin_log_shadow",
      "boxed_closure_bleed",
      "switch_fallthrough",
      "closures_and_defaults",
      "optional_chain_and_spread",
      "regex_and_templates",
    ];
    return cases.map(kind => choice<GdAct>({ op: "compile", kind }, 1));
  },
  act(w, a) {
    w.hosts.gd.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as GdReply;
    assert(!r.error, "ts-to-gd-no-throw", `compile(${sent.action.kind}) threw: ${r.error}`);
    if (sent.action.kind === "destructuring_assign") {
      assert(!r.issue, "gd-destructuring-assignment-emitted", r.issue ?? "");
    } else if (sent.action.kind === "labeled_loop") {
      assert(!r.issue, "gd-labeled-statement-emitted", r.issue ?? "");
    } else if (sent.action.kind === "builtin_log_shadow") {
      assert(!r.issue, "gd-builtin-math-shadow-escaped", r.issue ?? "");
    } else {
      assert(!r.issue, "gd-output-valid", r.issue ?? "");
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 2: Binary Encoders (GLB 3D Asset Export & WAV Audio Export)
// ---------------------------------------------------------------------------

type EncAct =
  | { op: "glb_opaque_and_ao" }
  | { op: "glb_alpha_translucent"; alpha: number }
  | { op: "glb_unlit_glow" }
  | { op: "wav_motif"; waveform: "sine" | "triangle" | "square" | "sawtooth" };

interface EncReply {
  ok: boolean;
  error?: string;
  glbIssue?: string | null;
  alphaPreserved?: boolean;
  wavIssue?: string | null;
}

function parseAndValidateGlb(buf: Buffer): { issue: string | null; json?: Record<string, unknown> } {
  if (buf.length < 20) return { issue: "GLB buffer too short" };
  if (buf.subarray(0, 4).toString("ascii") !== "glTF") return { issue: "Invalid glTF magic" };
  if (buf.readUInt32LE(4) !== 2) return { issue: "Unexpected glTF version" };
  if (buf.readUInt32LE(8) !== buf.length) return { issue: `Header length ${buf.readUInt32LE(8)} != ${buf.length}` };
  const jsonLen = buf.readUInt32LE(12);
  if (jsonLen % 4 !== 0) return { issue: "JSON chunk not 4-byte aligned" };
  if (buf.readUInt32LE(16) !== 0x4e4f534a) return { issue: "Missing JSON chunk type" };
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as Record<string, unknown>;
  const binOff = 20 + jsonLen;
  if (binOff + 8 > buf.length) return { issue: "Missing BIN chunk header" };
  const binLen = buf.readUInt32LE(binOff);
  if (binLen % 4 !== 0) return { issue: "BIN chunk not 4-byte aligned" };
  if (buf.readUInt32LE(binOff + 4) !== 0x004e4942) return { issue: "Missing BIN chunk type" };
  if (binOff + 8 + binLen !== buf.length) return { issue: "BIN chunk length mismatch" };
  const views = (json.bufferViews as { byteOffset: number; byteLength: number }[]) ?? [];
  for (const v of views) {
    if (v.byteOffset < 0 || v.byteLength <= 0 || v.byteOffset + v.byteLength > binLen) {
      return { issue: `BufferView out of bounds: offset=${v.byteOffset} len=${v.byteLength} binLen=${binLen}` };
    }
  }
  return { issue: null, json };
}

const encHost = host<Record<string, never>, EncAct, EncReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): EncReply {
    try {
      if (a.op === "glb_opaque_and_ao") {
        const aoMesh = bakeVertexAO(capsuleMesh(0.4, 1.2, 10, 3), { strength: 0.25 });
        const b1 = instances(aoMesh, 2);
        b1.add([0, 0.5, 0], [1, 1.2, 0.8], 0.4, [0.8, 0.5, 0.3]);
        const b2 = instances(cylinder(8, 0.4, 0.6), 2);
        b2.add([1, 0, -0.5], [1, 1, 1], 0, [0.3, 0.6, 0.8]);
        const glb = encodeGlb([b1, b2], "HeroRig");
        const { issue } = parseAndValidateGlb(glb);
        return { ok: true, glbIssue: issue };
      }

      if (a.op === "glb_alpha_translucent") {
        const glass = instances(box, { capacity: 2, blend: "alpha" });
        glass.add([0, 0, 0], [1, 1, 1], 0, [0.3, 0.7, 1.0, a.alpha]);
        const glb = encodeGlb([glass], "CrystalGlass");
        const parsed = parseAndValidateGlb(glb);
        if (parsed.issue) return { ok: true, glbIssue: parsed.issue };
        const mats = (parsed.json?.materials as {
          alphaMode?: string;
          pbrMetallicRoughness?: { baseColorFactor?: number[] };
        }[]) ?? [];
        const mat = mats[0];
        const matAlpha = mat?.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1;
        const preserved = mat?.alphaMode === "BLEND" && Math.abs(matAlpha - a.alpha) < 0.05;
        return { ok: true, glbIssue: null, alphaPreserved: preserved };
      }

      if (a.op === "glb_unlit_glow") {
        const orb = instances(box, 2);
        orb.add([0, 1, 0], [0.5, 0.5, 0.5], 0, [1.0, 0.8, 0.2], 1);
        const glb = encodeGlb([orb], "GlowOrb");
        const parsed = parseAndValidateGlb(glb);
        return { ok: true, glbIssue: parsed.issue };
      }

      const wav = bakeMotifWav(
        [
          [440, 0.08, 0],
          [554.37, 0.1, 0.06, 659.25],
        ],
        { waveform: a.waveform, volume: 0.3 },
      );
      if (wav.length < 44) return { ok: true, wavIssue: "WAV too short" };
      if (wav.subarray(0, 4).toString("ascii") !== "RIFF" || wav.subarray(8, 12).toString("ascii") !== "WAVE") {
        return { ok: true, wavIssue: "Invalid RIFF/WAVE header" };
      }
      if (wav.readUInt32LE(4) !== wav.length - 8) return { ok: true, wavIssue: "RIFF size mismatch" };
      if (wav.readUInt32LE(40) !== wav.length - 44) return { ok: true, wavIssue: "DATA size mismatch" };
      return { ok: true, wavIssue: null };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const glbAndWavEncodersTest = test<EncAct, Record<string, never>, { enc: typeof encHost }>({
  id: "glb-and-wav-encoders",
  maxSteps: 8,
  hosts: { enc: encHost },
  state: () => ({}),
  choices(w): Choice<EncAct>[] {
    return [
      choice<EncAct>({ op: "glb_opaque_and_ao" }, 2),
      choice<EncAct>({ op: "glb_alpha_translucent", alpha: 0.35 }, 3),
      choice<EncAct>({ op: "glb_unlit_glow" }, 2),
      choice<EncAct>(
        { op: "wav_motif", waveform: (["sine", "triangle", "square", "sawtooth"] as const)[w.step % 4] },
        2,
      ),
    ];
  },
  act(w, a) {
    w.hosts.enc.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as EncReply;
    assert(!r.error, "encoder-no-throw", `${sent.action.op} threw: ${r.error}`);
    if (r.glbIssue !== undefined) assert(!r.glbIssue, "glb-binary-valid", r.glbIssue ?? "");
    if (r.alphaPreserved !== undefined) {
      assert(
        r.alphaPreserved,
        "glb-preserves-alpha-blend-material",
        "encodeGlb() dropped instance alpha and alphaMode='BLEND' on translucent batch, exporting it as 100% opaque",
      );
    }
    if (r.wavIssue !== undefined) assert(!r.wavIssue, "wav-binary-valid", r.wavIssue ?? "");
  },
  check() {},
});
