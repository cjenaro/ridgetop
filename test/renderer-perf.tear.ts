import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { box, createAlphaSorter, multiply, orthographic, perspective, view } from "../packages/ridgetop/framework/geometry.ts";
import { frustum, instances, visible } from "../packages/ridgetop/framework/instances.ts";
import { meshViewPixels } from "../packages/ridgetop/framework/mesh-canvas.ts";
import { glMeshes } from "../packages/ridgetop/framework/mesh-gl.ts";
import { createPerfMonitor, type PerfMonitor, type PerfSnapshot } from "../packages/ridgetop/framework/perf.ts";
import {
  createFramePreparer,
  createLightingState,
  createResolutionController,
  createShadowCasterTracker,
  resolveBatchUpload,
} from "../packages/ridgetop/framework/renderer.ts";
import { createShader, type ProceduralShader } from "../packages/ridgetop/framework/shaders.ts";
import { boxNode, resolveLayout, row, spacerNode } from "../packages/ridgetop/framework/ui-layout.ts";
import type { InstanceBatch, Matrix } from "../packages/ridgetop/framework/types.ts";

// ---------------------------------------------------------------------------
// Test 1: PerfMonitor invariants (reset, NaN safety, p95 <= worst, minFps <= fps)
// ---------------------------------------------------------------------------

type PerfAct =
  | { op: "record"; dt: number; simMs?: number; renderMs?: number; drawCalls?: number }
  | { op: "record_nan_sim"; dt: number }
  | { op: "reset" };

interface PerfSnap {
  snap: PerfSnapshot;
  justReset: boolean;
}

const perfHost = host<{ mon: PerfMonitor; now: number; justReset: boolean }, PerfAct, PerfSnapshot, PerfSnap>({
  open: () => ({ mon: createPerfMonitor(16), now: 100, justReset: false }),
  act(app, a) {
    if (a.op === "reset") {
      app.mon.reset();
      app.justReset = true;
      return app.mon.snapshot();
    }
    app.justReset = false;
    app.now += a.dt;
    if (a.op === "record_nan_sim") {
      return app.mon.record({ now: app.now, simMs: Number.NaN, renderMs: 2 });
    }
    return app.mon.record({
      now: app.now,
      simMs: a.simMs,
      renderMs: a.renderMs,
      stats: a.drawCalls !== undefined ? { drawCalls: a.drawCalls, triangles: 12, instances: 1, uploadBytes: 64 } : undefined,
    });
  },
  observe(app): PerfSnap {
    return { snap: app.mon.snapshot(), justReset: app.justReset };
  },
});

export const perfMonitorTest = test<PerfAct, Record<string, never>, { perf: typeof perfHost }>({
  id: "perf-monitor",
  maxSteps: 14,
  hosts: { perf: perfHost },
  state: () => ({}),
  choices(w): Choice<PerfAct>[] {
    return [
      choice<PerfAct>({ op: "record", dt: 16.6, simMs: 1.5, renderMs: 4.2, drawCalls: (w.step % 5) + 1 }, 3),
      choice<PerfAct>({ op: "record", dt: 50, simMs: 5, renderMs: 12 }, 2),
      choice<PerfAct>({ op: "record", dt: 8 }),
      choice<PerfAct>({ op: "record_nan_sim", dt: 16 }),
      choice<PerfAct>({ op: "reset" }, 2),
    ];
  },
  act(w, a) {
    w.hosts.perf.send(a);
  },
  reply(_w, sent, reply) {
    const s = reply as PerfSnapshot;
    if (sent.action.op === "reset") {
      expect(s.sampleCount, "reset-clears-sampleCount").toEqual(0);
      expect(s.fps, "reset-clears-fps").toEqual(0);
      expect(s.worstMs, "reset-clears-worstMs").toEqual(0);
      expect(s.simMs, "reset-clears-simMs").toEqual(0);
    }
  },
  check(w) {
    const { snap: s } = w.snapshots.perf;
    assert(Number.isFinite(s.fps) && s.fps >= 0, "finite-fps", `fps=${s.fps}`);
    assert(Number.isFinite(s.minFps) && s.minFps >= 0, "finite-minFps", `minFps=${s.minFps}`);
    assert(Number.isFinite(s.frameMs) && s.frameMs >= 0, "finite-frameMs", `frameMs=${s.frameMs}`);
    assert(Number.isFinite(s.p95Ms) && s.p95Ms >= 0, "finite-p95Ms", `p95Ms=${s.p95Ms}`);
    assert(Number.isFinite(s.worstMs) && s.worstMs >= 0, "finite-worstMs", `worstMs=${s.worstMs}`);
    assert(Number.isFinite(s.simMs) && s.simMs >= 0, "finite-simMs", `simMs=${s.simMs}`);
    assert(Number.isFinite(s.renderMs) && s.renderMs >= 0, "finite-renderMs", `renderMs=${s.renderMs}`);
    assert(s.p95Ms <= s.worstMs + 1e-6, "p95-le-worst", `p95=${s.p95Ms} > worst=${s.worstMs}`);
    assert(s.minFps <= s.fps + 1e-4, "minFps-le-fps", `minFps=${s.minFps} > fps=${s.fps}`);
  },
});

// ---------------------------------------------------------------------------
// Test 2: Renderer pipeline — batches, frustum culling, alpha upload cache,
//         shadow caster tracker, resolution controller, and WebGL 2 shader leak check
// ---------------------------------------------------------------------------

const SIMPLE_BACKDROP = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  fragColor = vec4(uv, 0.5 + 0.5 * sin(uTime), 1.0);
}
`;

function makeMockGlBackend() {
  let livePrograms = 0;
  let liveBuffers = 0;
  let liveVaos = 0;
  let nextObjId = 1;
  const listeners = new Map<string, Set<EventListener>>();
  const canvas = {
    width: 128,
    height: 128,
    clientWidth: 128,
    clientHeight: 128,
    addEventListener(type: string, fn: EventListener) {
      let s = listeners.get(type);
      if (!s) {
        s = new Set();
        listeners.set(type, s);
      }
      s.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
    getContext(kind: string) {
      if (kind !== "webgl2") return null;
      return gl;
    },
  };

  const gl = new Proxy(
    {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      MAX_TEXTURE_SIZE: 0x0d33,
      MAX_SAMPLES: 0x8d57,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      STREAM_DRAW: 0x88e0,
      TRIANGLES: 4,
      FLOAT: 0x1406,
      DEPTH_TEST: 0x0b71,
      BLEND: 0x0be2,
      CULL_FACE: 0x0b44,
      LESS: 0x0201,
      LEQUAL: 0x0203,
      COLOR_BUFFER_BIT: 0x4000,
      DEPTH_BUFFER_BIT: 0x0100,
      TEXTURE_2D: 0x0de1,
      TEXTURE0: 0x84c0,
      FRAMEBUFFER: 0x8d40,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      RENDERER: 0x1f01,
      createShader: () => ({ id: nextObjId++ }),
      deleteShader: () => {},
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      createProgram: () => {
        livePrograms++;
        return { id: nextObjId++ };
      },
      deleteProgram: () => {
        livePrograms = Math.max(0, livePrograms - 1);
      },
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      createBuffer: () => {
        liveBuffers++;
        return { id: nextObjId++ };
      },
      deleteBuffer: () => {
        liveBuffers = Math.max(0, liveBuffers - 1);
      },
      createVertexArray: () => {
        liveVaos++;
        return { id: nextObjId++ };
      },
      deleteVertexArray: () => {
        liveVaos = Math.max(0, liveVaos - 1);
      },
      createTexture: () => ({ id: nextObjId++ }),
      deleteTexture: () => {},
      createFramebuffer: () => ({ id: nextObjId++ }),
      deleteFramebuffer: () => {},
      createRenderbuffer: () => ({ id: nextObjId++ }),
      deleteRenderbuffer: () => {},
      checkFramebufferStatus: () => 0x8cd5,
      getParameter: (p: number) => (p === 0x0d33 ? 4096 : p === 0x8d57 ? 4 : "MockGL"),
      getExtension: () => null,
      isContextLost: () => false,
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return () => {};
      },
    },
  );

  const lighting = createLightingState({ shadows: { enabled: true } });
  const backend = glMeshes(canvas as unknown as HTMLCanvasElement, lighting, { antialias: false });
  return {
    backend,
    get livePrograms() {
      return livePrograms;
    },
    get liveBuffers() {
      return liveBuffers;
    },
    get liveVaos() {
      return liveVaos;
    },
  };
}

type RenderAct =
  | { op: "add_opaque"; x: number; y: number; z: number; yaw: number }
  | { op: "add_opaque_nan_yaw" }
  | { op: "add_alpha"; x: number; z: number }
  | { op: "clear_opaque" }
  | { op: "rotate_camera"; angle: number; ortho: boolean }
  | { op: "prepare_and_draw" }
  | { op: "swap_and_dispose_backdrop" }
  | { op: "update_lighting_shadows"; enabled: boolean; fogNear?: number; fogFar?: number }
  | { op: "sample_res"; ms: number; maxCap?: number }
  | { op: "canvas_raster_check" }
  | { op: "ui_negative_grow_check"; negGrow: number };

interface RenderReply {
  ok: boolean;
  error?: string;
  blendOrderViolation?: string;
  statsMismatch?: string;
  frustumFalseCull?: string;
  canvasBlankWhenVisible?: boolean;
  uiLayoutInvalid?: string;
  resRatio?: number;
}

interface RenderSnap {
  opaqueCount: number;
  alphaCount: number;
  opaqueMinMaxFinite: boolean;
  opaqueDataFinite: boolean;
  liveGlPrograms: number;
  disposedShaderCount: number;
  resRatio: number;
}

interface RenderApp {
  cube: typeof box;
  opaqueBatch: InstanceBatch;
  alphaBatch: InstanceBatch;
  additiveBatch: InstanceBatch;
  lighting: ReturnType<typeof createLightingState>;
  preparer: ReturnType<typeof createFramePreparer>;
  shadowTracker: ReturnType<typeof createShadowCasterTracker>;
  resCtrl: ReturnType<typeof createResolutionController>;
  alphaSorter: ReturnType<typeof createAlphaSorter>;
  alphaUploadState: { revision: number; cameraRevision?: number; lastOrder?: Int32Array; lastCount?: number; sorted?: boolean };
  camRev: number;
  vp: Matrix;
  mockGl: ReturnType<typeof makeMockGlBackend>;
  currentBackdrop: ProceduralShader | null;
  disposedShaderCount: number;
}

function makeCamera(angle: number, ortho: boolean): Matrix {
  const eye: [number, number, number] = [Math.sin(angle) * 12, 8, Math.cos(angle) * 12];
  const v = view(eye, [0, 0, 0], [0, 1, 0]);
  const p = ortho ? orthographic(20, 20, 0.5, 60) : perspective(Math.PI / 3, 1, 0.5, 60);
  return multiply(p, v);
}

const renderHost = host<RenderApp, RenderAct, RenderReply, RenderSnap>({
  open() {
    const cube = box;
    const opaqueBatch = instances(cube, { capacity: 8, blend: "opaque" });
    const alphaBatch = instances(cube, { capacity: 8, blend: "alpha" });
    const additiveBatch = instances(cube, { capacity: 4, blend: "additive" });
    opaqueBatch.add([0, 0, 0], [1, 1, 1], 0, [0.8, 0.4, 0.2]);
    alphaBatch.add([1, 0, 1], [1, 1, 1], 0, [0.2, 0.6, 0.9, 0.5]);
    alphaBatch.add([-1, 0, -1], [1, 1, 1], 0, [0.9, 0.2, 0.6, 0.5]);
    additiveBatch.add([0, 1, 0], [0.5, 0.5, 0.5], 0, [1, 0.8, 0.2, 0.7], 1);
    return {
      cube,
      opaqueBatch,
      alphaBatch,
      additiveBatch,
      lighting: createLightingState({ shadows: { enabled: true } }),
      preparer: createFramePreparer(),
      shadowTracker: createShadowCasterTracker(),
      resCtrl: createResolutionController({ max: 2, min: 0.75, targetMs: 16.67 }),
      alphaSorter: createAlphaSorter(8),
      alphaUploadState: { revision: -1 },
      camRev: 1,
      vp: makeCamera(0.4, false),
      mockGl: makeMockGlBackend(),
      currentBackdrop: null,
      disposedShaderCount: 0,
    };
  },
  act(app, a): RenderReply {
    try {
      if (a.op === "add_opaque") {
        app.opaqueBatch.add([a.x, a.y, a.z], [1, 1, 1], a.yaw, [0.6, 0.7, 0.8]);
        return { ok: true };
      }

      if (a.op === "add_opaque_nan_yaw") {
        try {
          app.opaqueBatch.add([0, 0, 0], [1, 1, 1], Number.NaN, [0.6, 0.7, 0.8]);
        } catch {
          // Rejecting NaN yaw with RangeError is expected/good!
          return { ok: false };
        }
        return { ok: true };
      }

      if (a.op === "add_alpha") {
        app.alphaBatch.add([a.x, 0, a.z], [1, 1, 1], 0, [0.2, 0.8, 0.9, 0.5]);
        return { ok: true };
      }

      if (a.op === "clear_opaque") {
        app.opaqueBatch.clear();
        return { ok: true };
      }

      if (a.op === "rotate_camera") {
        app.vp = makeCamera(a.angle, a.ortho);
        app.camRev += 1;
        return { ok: true };
      }

      if (a.op === "prepare_and_draw") {
        const all = [app.additiveBatch, app.alphaBatch, app.opaqueBatch];
        const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 };
        const frame = app.preparer.prepare(app.vp, all, app.lighting, app.lighting.shadowsEnabled, stats, true);

        // Verify blend ordering: opaque -> alpha -> additive
        const rank = (b: InstanceBatch) => (b.blend === "opaque" ? 0 : b.blend === "alpha" ? 1 : 2);
        let maxRank = -1;
        for (const b of frame.visible) {
          const r = rank(b);
          if (r < maxRank) {
            return { ok: false, blendOrderViolation: `blend ${b.blend} appeared after higher-rank blend` };
          }
          maxRank = r;
        }

        // Verify stats counts match frame.visible
        let expInst = 0;
        let expTris = 0;
        for (const b of frame.visible) {
          expInst += b.count;
          expTris += (b.mesh.vertexCount / 3) * b.count;
        }
        if (stats.instances !== expInst || stats.triangles !== expTris || stats.drawCalls !== frame.visible.length) {
          return {
            ok: false,
            statsMismatch: `got inst=${stats.instances}/${expInst}, tris=${stats.triangles}/${expTris}, dc=${stats.drawCalls}/${frame.visible.length}`,
          };
        }

        // Verify origin (0,0,0) batch is never falsely culled by frustum when camera looks at origin!
        if (app.opaqueBatch.count > 0 && app.opaqueBatch.min[0] <= 0 && app.opaqueBatch.max[0] >= 0 &&
            app.opaqueBatch.min[1] <= 0 && app.opaqueBatch.max[1] >= 0 &&
            app.opaqueBatch.min[2] <= 0 && app.opaqueBatch.max[2] >= 0) {
          const planes = frustum(app.vp);
          if (!visible(app.opaqueBatch, planes)) {
            return { ok: false, frustumFalseCull: "batch containing camera target origin (0,0,0) was culled" };
          }
        }

        // Exercise alpha upload resolution & real glMeshes.draw
        resolveBatchUpload(app.alphaUploadState, app.alphaBatch, "alpha", app.vp, app.camRev, app.alphaSorter);
        app.mockGl.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], frame.visible, stats, frame.shadowCasters, true);
        return { ok: true };
      }

      if (a.op === "swap_and_dispose_backdrop") {
        if (app.currentBackdrop) {
          app.currentBackdrop.dispose();
          app.disposedShaderCount++;
        }
        const next = createShader({ source: SIMPLE_BACKDROP, mode: "backdrop", label: `bg-${app.disposedShaderCount}` });
        app.currentBackdrop = next;
        app.mockGl.backend.setBackdrop?.(next);
        const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 };
        app.mockGl.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.opaqueBatch], stats, undefined, true);
        return { ok: true };
      }

      if (a.op === "update_lighting_shadows") {
        app.lighting.update({
          shadows: { enabled: a.enabled },
          ...(a.fogNear !== undefined ? { fogNear: a.fogNear } : {}),
          ...(a.fogFar !== undefined ? { fogFar: a.fogFar } : {}),
        });
        app.mockGl.backend.setLighting?.(app.lighting);
        return { ok: true };
      }

      if (a.op === "sample_res") {
        if (a.maxCap !== undefined) app.resCtrl.setMax(a.maxCap);
        const resRatio = app.resCtrl.sample(a.ms);
        return { ok: true, resRatio };
      }

      if (a.op === "canvas_raster_check") {
        // Render cube at origin with Canvas 2D software rasterizer and confirm non-blank pixels
        const single = instances(app.cube, 1);
        single.add([0, 0, 0], [2, 2, 2], 0, [0.9, 0.2, 0.2]);
        const { pixels } = meshViewPixels([app.vp], [single], 32, app.lighting);
        let nonBlack = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > 10 || pixels[i + 1] > 10 || pixels[i + 2] > 10) nonBlack++;
        }
        return { ok: true, canvasBlankWhenVisible: nonBlack === 0 };
      }

      if (a.op === "ui_negative_grow_check") {
        const tree = row({ id: "root", style: { width: 400, height: 80, gap: 8 } }, [
          boxNode({ id: "pos", style: { grow: 1, height: 40 } }),
          boxNode({ id: "neg", style: { grow: a.negGrow, width: 50, height: 40 } }),
          spacerNode(a.negGrow),
          boxNode({ id: "nan", style: { grow: Number.NaN, width: 40, height: 40 } }),
        ]);
        const rects = resolveLayout(tree, { width: 400, height: 80 });
        for (const [id, rect] of rects) {
          if (
            !Number.isFinite(rect.x) ||
            !Number.isFinite(rect.y) ||
            !Number.isFinite(rect.width) ||
            !Number.isFinite(rect.height) ||
            rect.width < 0 ||
            rect.height < 0
          ) {
            return { ok: false, uiLayoutInvalid: `invalid rect for ${id}: ${JSON.stringify(rect)}` };
          }
        }
        return { ok: true };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): RenderSnap {
    const b = app.opaqueBatch;
    let opaqueDataFinite = true;
    for (let i = 0; i < b.count * 16; i++) {
      if (!Number.isFinite(b.data[i])) {
        opaqueDataFinite = false;
        break;
      }
    }
    const opaqueMinMaxFinite =
      b.count === 0 ||
      (b.min.every(Number.isFinite) && b.max.every(Number.isFinite));
    return {
      opaqueCount: b.count,
      alphaCount: app.alphaBatch.count,
      opaqueMinMaxFinite,
      opaqueDataFinite,
      liveGlPrograms: app.mockGl.livePrograms,
      disposedShaderCount: app.disposedShaderCount,
      resRatio: app.resCtrl.ratio,
    };
  },
  close(app) {
    app.currentBackdrop?.dispose();
    app.mockGl.backend.dispose();
  },
});

export const rendererPipelineTest = test<RenderAct, Record<string, never>, { r: typeof renderHost }>({
  id: "renderer-pipeline",
  maxSteps: 14,
  hosts: { r: renderHost },
  state: () => ({}),
  choices(w): Choice<RenderAct>[] {
    return [
      choice<RenderAct>({ op: "add_opaque", x: (w.step % 5) - 2, y: 0, z: ((w.step * 2) % 5) - 2, yaw: w.step * 0.5 }, 2),
      choice<RenderAct>({ op: "add_opaque_nan_yaw" }),
      choice<RenderAct>({ op: "add_alpha", x: (w.step % 3) - 1, z: ((w.step + 1) % 3) - 1 }),
      choice<RenderAct>({ op: "clear_opaque" }),
      choice<RenderAct>({ op: "rotate_camera", angle: w.step * 0.7, ortho: w.step % 2 === 0 }, 2),
      choice<RenderAct>({ op: "prepare_and_draw" }, 3),
      choice<RenderAct>({ op: "swap_and_dispose_backdrop" }, 3),
      choice<RenderAct>({ op: "update_lighting_shadows", enabled: w.step % 2 === 0, fogNear: 10, fogFar: 50 }),
      choice<RenderAct>({ op: "sample_res", ms: w.step % 2 === 0 ? 30 : 12, maxCap: w.step % 3 === 0 ? 1.5 : 2 }),
      choice<RenderAct>({ op: "canvas_raster_check" }),
      choice<RenderAct>({ op: "ui_negative_grow_check", negGrow: w.step % 2 === 0 ? -1 : -3 }),
    ];
  },
  act(w, a) {
    w.hosts.r.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as RenderReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    assert(!r.blendOrderViolation, "blend-order-preserved", r.blendOrderViolation ?? "");
    assert(!r.statsMismatch, "render-stats-accurate", r.statsMismatch ?? "");
    assert(!r.frustumFalseCull, "frustum-no-false-cull", r.frustumFalseCull ?? "");
    assert(!r.canvasBlankWhenVisible, "canvas-raster-draws-visible-mesh", "Canvas 2D rendered blank image for cube at origin");
    assert(!r.uiLayoutInvalid, "ui-negative-grow-finite-rects", r.uiLayoutInvalid ?? "");
  },
  check(w) {
    const s = w.snapshots.r;
    assert(s.opaqueDataFinite, "instance-data-finite", "InstanceBatch.data contains NaN/Infinity");
    assert(s.opaqueMinMaxFinite, "instance-aabb-finite", "InstanceBatch min/max contains NaN/Infinity");
    assert(Number.isFinite(s.resRatio) && s.resRatio >= 0.75 && s.resRatio <= 2, "res-ratio-bounded", `resRatio=${s.resRatio}`);
    // Base backend has up to 3 internal programs (main + shadow + blit) + at most 1 active backdrop shader.
    // Disposed shaders MUST be evicted & deleted from WebGL, not leaked monotonically!
    if (s.disposedShaderCount >= 3) {
      assert(
        s.liveGlPrograms <= 5,
        "gl-disposed-shaders-evicted",
        `WebGL leaked disposed shader programs: liveGlPrograms=${s.liveGlPrograms} after ${s.disposedShaderCount} disposed backdrops`,
      );
    }
  },
});

export default perfMonitorTest;
