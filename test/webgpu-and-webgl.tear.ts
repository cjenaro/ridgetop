import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { box, multiply, perspective, view } from "../packages/ridgetop/framework/geometry.ts";
import { instances } from "../packages/ridgetop/framework/instances.ts";
import { createLowPolyRenderer } from "../packages/ridgetop/framework/low-poly.ts";
import { gpuMeshes } from "../packages/ridgetop/framework/mesh-gpu.ts";
import { createLightingState } from "../packages/ridgetop/framework/renderer.ts";
import { createEmissiveBloomShader, createShader, type ProceduralShader } from "../packages/ridgetop/framework/shaders.ts";
import type { InstanceBatch, LowPolyRenderer, Matrix, MeshBackend } from "../packages/ridgetop/framework/types.ts";

const BACKDROP_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  fragColor = vec4(uv, 0.5, 1.0);
}
`;

const BAD_GLSL = `#version 300 es
precision highp float;
uniform vec2 uResolution;
out vec4 fragColor;
void main() {
  fragColor = vec4(1.0);
}
`;

function makeMockGpuEnv(options: { syncPipelines: boolean }) {
  let liveBuffers = 0;
  let liveTextures = 0;
  let destroyedTextures = 0;
  let destroyedBuffers = 0;
  let pendingResolvers: Array<{ resolve: (p: unknown) => void; reject: (e: Error) => void }> = [];
  let deferAsyncPipelines = false;
  let failNextShaderModule = false;
  let renderPassErrors: string[] = [];
  let currentWidth = 128;
  let currentHeight = 128;

  const GpuGlobals = globalThis as Record<string, unknown>;
  GpuGlobals.GPUBufferUsage = { VERTEX: 32, UNIFORM: 64, COPY_DST: 8 };
  GpuGlobals.GPUTextureUsage = { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 };
  GpuGlobals.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };

  const screenTexture = {
    label: "screen",
    destroyed: false,
    width: 128,
    height: 128,
    createView: () => ({ id: "screen-view", texture: screenTexture }),
    destroy() {},
  };

  let nextId = 1;
  const device = {
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 16 * 1024 * 1024 },
    lost: new Promise(() => {}),
    queue: {
      writeBuffer(buf: { destroyed?: boolean }, _off: number, _data: unknown) {
        if (buf.destroyed) {
          renderPassErrors.push("writeBuffer called on destroyed GPUBuffer");
        }
      },
      submit() {},
    },
    createShaderModule() {
      if (failNextShaderModule) {
        failNextShaderModule = false;
        throw new Error("Simulated WGSL compile failure");
      }
      return { id: nextId++ };
    },
    createBindGroupLayout: () => ({ id: nextId++ }),
    createPipelineLayout: () => ({ id: nextId++ }),
    createSampler: () => ({ id: nextId++ }),
    createBindGroup: (desc: { entries: { binding: number; resource: unknown }[] }) => ({
      id: nextId++,
      entries: desc.entries,
    }),
    createBuffer(desc: { size: number }) {
      liveBuffers++;
      const backing = new ArrayBuffer(desc.size);
      const buf = {
        id: nextId++,
        size: desc.size,
        destroyed: false,
        getMappedRange: () => backing,
        unmap() {},
        destroy() {
          if (!buf.destroyed) {
            buf.destroyed = true;
            liveBuffers = Math.max(0, liveBuffers - 1);
            destroyedBuffers++;
          }
        },
      };
      return buf;
    },
    createTexture(desc: { size: [number, number] }) {
      liveTextures++;
      const tex = {
        id: nextId++,
        width: desc.size[0],
        height: desc.size[1],
        destroyed: false,
        createView() {
          return { id: nextId++, texture: tex };
        },
        destroy() {
          if (!tex.destroyed) {
            tex.destroyed = true;
            liveTextures = Math.max(0, liveTextures - 1);
            destroyedTextures++;
          }
        },
      };
      return tex;
    },
    ...(options.syncPipelines
      ? {
          createRenderPipeline: () => ({
            id: nextId++,
            getBindGroupLayout: () => ({ id: nextId++ }),
          }),
        }
      : {}),
    createRenderPipelineAsync() {
      const pipe = { id: nextId++, getBindGroupLayout: () => ({ id: nextId++ }) };
      if (options.syncPipelines || !deferAsyncPipelines) return Promise.resolve(pipe);
      return new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve: () => resolve(pipe), reject });
      });
    },
    createCommandEncoder() {
      return {
        beginRenderPass(desc: {
          colorAttachments?: { view?: { texture?: { destroyed?: boolean } } }[];
          depthStencilAttachment?: { view?: { texture?: { destroyed?: boolean } } };
        }) {
          const targetTextures = new Set<unknown>();
          for (const att of desc.colorAttachments ?? []) {
            if (att.view?.texture?.destroyed) {
              renderPassErrors.push("renderPass colorAttachment references destroyed GPUTexture");
            }
            if (att.view?.texture) targetTextures.add(att.view.texture);
          }
          if (desc.depthStencilAttachment?.view?.texture?.destroyed) {
            renderPassErrors.push("renderPass depthAttachment references destroyed GPUTexture");
          }
          return {
            setPipeline() {},
            setBindGroup(_idx: number, bg: { entries?: { resource?: { texture?: { destroyed?: boolean } } }[] }) {
              for (const e of bg?.entries ?? []) {
                const tex = e.resource?.texture;
                if (tex?.destroyed) {
                  renderPassErrors.push("setBindGroup references destroyed GPUTexture");
                }
                if (tex && targetTextures.has(tex)) {
                  renderPassErrors.push("renderPass feedback loop: sampling the same texture bound as colorAttachment");
                }
              }
            },
            setVertexBuffer(_slot: number, buf: { destroyed?: boolean }) {
              if (buf?.destroyed) renderPassErrors.push("setVertexBuffer references destroyed GPUBuffer");
            },
            draw() {},
            end() {},
          };
        },
        finish: () => ({ id: nextId++ }),
      };
    },
    destroy() {},
  };

  const gpu = {
    getPreferredCanvasFormat: () => "bgra8unorm",
    requestAdapter: async () => ({
      info: { vendor: "Mock", architecture: "Test" },
      requestDevice: async () => device,
    }),
  };
  Object.defineProperty(globalThis, "navigator", {
    value: { gpu },
    configurable: true,
    writable: true,
  });

  const canvas = {
    get width() {
      return currentWidth;
    },
    set width(v: number) {
      currentWidth = v;
      screenTexture.width = v;
    },
    get height() {
      return currentHeight;
    },
    set height(v: number) {
      currentHeight = v;
      screenTexture.height = v;
    },
    getContext(kind: string) {
      if (kind !== "webgpu") return null;
      return {
        configure() {},
        unconfigure() {},
        getCurrentTexture: () => screenTexture,
      };
    },
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    get liveBuffers() {
      return liveBuffers;
    },
    get liveTextures() {
      return liveTextures;
    },
    get destroyedTextures() {
      return destroyedTextures;
    },
    get destroyedBuffers() {
      return destroyedBuffers;
    },
    get renderPassErrors() {
      return renderPassErrors;
    },
    clearErrors() {
      renderPassErrors = [];
    },
    setFailNextShaderModule(v: boolean) {
      failNextShaderModule = v;
    },
    setDeferAsyncPipelines(v: boolean) {
      deferAsyncPipelines = v;
    },
    resolveAllPending() {
      const list = pendingResolvers;
      pendingResolvers = [];
      for (const r of list) r.resolve(undefined);
    },
    rejectAllPending() {
      const list = pendingResolvers;
      pendingResolvers = [];
      for (const r of list) r.reject(new Error("async pipeline rejected"));
    },
  };
}

type GpuAct =
  | { op: "draw" }
  | { op: "resize"; w: number; h: number }
  | { op: "set_backdrop"; scaled: boolean }
  | { op: "clear_backdrop" }
  | { op: "set_post"; count: 1 | 2 | 3 }
  | { op: "clear_post" }
  | { op: "fail_shader_compile" }
  | { op: "toggle_shadows"; enabled: boolean; res: number };

interface GpuReply {
  ok: boolean;
  error?: string;
  passErrors?: string[];
}

interface GpuSnap {
  liveBuffers: number;
  liveTextures: number;
  hasBackdrop: boolean;
  postCount: number;
  everAllocatedPost: boolean;
  everAllocatedScaledBackdrop: boolean;
  disposedShaders: number;
  failedCompiles: number;
}

interface GpuApp {
  env: ReturnType<typeof makeMockGpuEnv>;
  backend: MeshBackend;
  batch: InstanceBatch;
  vp: Matrix;
  lighting: ReturnType<typeof createLightingState>;
  backdrop: ProceduralShader | null;
  posts: ProceduralShader[];
  everAllocatedPost: boolean;
  everAllocatedScaledBackdrop: boolean;
  disposedShaders: number;
  failedCompiles: number;
}

const gpuHost = host<GpuApp, GpuAct, GpuReply, GpuSnap>({
  async open() {
    const env = makeMockGpuEnv({ syncPipelines: true });
    const lighting = createLightingState({ shadows: { enabled: true, resolution: 512 } });
    const backend = await gpuMeshes(env.canvas, lighting, { allowFallback: false, antialias: false });
    if (!backend) throw new Error("Mock WebGPU backend failed to initialize");
    const batch = instances(box, 4);
    batch.add([0, 0, 0], [1, 1, 1], 0, [0.8, 0.4, 0.2]);
    const vp = multiply(perspective(Math.PI / 3, 1, 0.5, 60), view([0, 4, 8], [0, 0, 0], [0, 1, 0]));
    return {
      env,
      backend,
      batch,
      vp,
      lighting,
      backdrop: null,
      posts: [],
      everAllocatedPost: false,
      everAllocatedScaledBackdrop: false,
      disposedShaders: 0,
      failedCompiles: 0,
    };
  },
  act(app, a): GpuReply {
    app.env.clearErrors();
    try {
      const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 };
      if (a.op === "draw") {
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "resize") {
        app.env.canvas.width = a.w;
        app.env.canvas.height = a.h;
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "set_backdrop") {
        if (app.backdrop) {
          app.backdrop.dispose();
          app.disposedShaders++;
        }
        const sh = createShader({
          source: BACKDROP_GLSL,
          mode: "backdrop",
          resolutionScale: a.scaled ? 0.5 : 1,
        });
        app.backdrop = sh;
        if (a.scaled) app.everAllocatedScaledBackdrop = true;
        app.backend.setBackdrop?.(sh);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "clear_backdrop") {
        if (app.backdrop) {
          app.backdrop.dispose();
          app.disposedShaders++;
          app.backdrop = null;
        }
        app.backend.setBackdrop?.(null);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "set_post") {
        for (const p of app.posts) {
          p.dispose();
          app.disposedShaders++;
        }
        app.posts = Array.from({ length: a.count }, (_, i) =>
          createEmissiveBloomShader({ label: `bloom-${app.disposedShaders}-${i}` }),
        );
        app.everAllocatedPost = true;
        app.backend.setPostProcess?.(app.posts);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "clear_post") {
        for (const p of app.posts) {
          p.dispose();
          app.disposedShaders++;
        }
        app.posts = [];
        app.backend.setPostProcess?.([]);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "fail_shader_compile") {
        const bad = createShader({ source: BAD_GLSL, mode: "backdrop", label: `bad-${app.failedCompiles}` });
        app.env.setFailNextShaderModule(true);
        app.backend.setBackdrop?.(bad);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        bad.dispose();
        app.backend.setBackdrop?.(app.backdrop);
        app.failedCompiles++;
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      if (a.op === "toggle_shadows") {
        app.lighting.update({ shadows: { enabled: a.enabled, resolution: a.res } });
        app.backend.setLighting?.(app.lighting);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): GpuSnap {
    return {
      liveBuffers: app.env.liveBuffers,
      liveTextures: app.env.liveTextures,
      hasBackdrop: app.backdrop !== null,
      postCount: app.posts.length,
      everAllocatedPost: app.everAllocatedPost,
      everAllocatedScaledBackdrop: app.everAllocatedScaledBackdrop,
      disposedShaders: app.disposedShaders,
      failedCompiles: app.failedCompiles,
    };
  },
  close(app) {
    app.backdrop?.dispose();
    for (const p of app.posts) p.dispose();
    app.backend.dispose();
  },
});

export const webgpuLifecycleTest = test<GpuAct, Record<string, never>, { gpu: typeof gpuHost }>({
  id: "webgpu-lifecycle",
  maxSteps: 14,
  hosts: { gpu: gpuHost },
  state: () => ({}),
  choices(w): Choice<GpuAct>[] {
    const s = w.snapshots.gpu;
    const list: Choice<GpuAct>[] = [
      choice<GpuAct>({ op: "draw" }, 2),
      choice<GpuAct>({ op: "resize", w: w.step % 2 === 0 ? 128 : 256, h: w.step % 2 === 0 ? 128 : 256 }, 2),
      choice<GpuAct>({ op: "set_backdrop", scaled: w.step % 2 === 0 }, 2),
      choice<GpuAct>({ op: "set_post", count: ((w.step % 3) + 1) as 1 | 2 | 3 }, 2),
      choice<GpuAct>({ op: "fail_shader_compile" }, 2),
      choice<GpuAct>({ op: "toggle_shadows", enabled: w.step % 2 === 0, res: w.step % 4 === 0 ? 1024 : 512 }, 2),
    ];
    if (s.hasBackdrop) list.push(choice<GpuAct>({ op: "clear_backdrop" }, 3));
    if (s.postCount > 0) list.push(choice<GpuAct>({ op: "clear_post" }, 3));
    return list;
  },
  act(w, a) {
    w.hosts.gpu.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as GpuReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    if (r.passErrors) {
      expect(r.passErrors, "no-gpu-validation-errors").toEqual([]);
    }
  },
  check(w) {
    const s = w.snapshots.gpu;
    // When both post-processing and scaled backdrop are cleared, only depth + shadow textures (2) should stay live!
    if (!s.hasBackdrop && s.postCount === 0 && (s.everAllocatedPost || s.everAllocatedScaledBackdrop)) {
      assert(
        s.liveTextures <= 2,
        "gpu-offscreen-targets-freed-when-cleared",
        `setPostProcess([])/setBackdrop(null) retained ${s.liveTextures} live GPUTextures (expected <= 2 for depth + shadow)`,
      );
    }
    // Disposed shaders and failed compiles must not leak uniform GPUBuffers:
    // base buffers (camera + mesh vertex + instance = 3) + active backdrop (<= 2 depth modes) + active post shaders.
    const maxExpectedBuffers = 3 + (s.hasBackdrop ? 2 : 0) + s.postCount;
    assert(
      s.liveBuffers <= maxExpectedBuffers,
      "gpu-disposed-shader-buffers-freed",
      `Leaked GPUBuffers: liveBuffers=${s.liveBuffers} > maxExpected=${maxExpectedBuffers} (disposed=${s.disposedShaders}, failed=${s.failedCompiles})`,
    );
  },
});

// ---------------------------------------------------------------------------
// Test 2: WebGPU async createRenderPipelineAsync lifecycle (resolve/reject/dispose)
// ---------------------------------------------------------------------------

type AsyncGpuAct =
  | { op: "set_backdrop" }
  | { op: "set_post"; count: 1 | 2 }
  | { op: "draw" }
  | { op: "resolve_pipelines" }
  | { op: "reject_pipelines" }
  | { op: "dispose_and_reopen" };

interface AsyncGpuSnap {
  liveBuffers: number;
  liveTextures: number;
  pendingCount: number;
  disposed: boolean;
}

interface AsyncGpuApp {
  env: ReturnType<typeof makeMockGpuEnv>;
  backend: MeshBackend;
  batch: InstanceBatch;
  vp: Matrix;
  lighting: ReturnType<typeof createLightingState>;
  shaders: ProceduralShader[];
  pendingPipelines: number;
}

const asyncGpuHost = host<AsyncGpuApp, AsyncGpuAct, GpuReply, AsyncGpuSnap>({
  async open() {
    const env = makeMockGpuEnv({ syncPipelines: false });
    const lighting = createLightingState({ shadows: { enabled: false } });
    const backend = await gpuMeshes(env.canvas, lighting, { allowFallback: false, antialias: false });
    if (!backend) throw new Error("Async WebGPU backend failed");
    env.setDeferAsyncPipelines(true);
    const batch = instances(box, 4);
    batch.add([0, 0, 0], [1, 1, 1], 0, [0.4, 0.7, 0.9]);
    const vp = multiply(perspective(Math.PI / 3, 1, 0.5, 60), view([0, 4, 8], [0, 0, 0], [0, 1, 0]));
    return { env, backend, batch, vp, lighting, shaders: [], pendingPipelines: 0 };
  },
  async act(app, a): Promise<GpuReply> {
    app.env.clearErrors();
    try {
      const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 };
      if (a.op === "set_backdrop") {
        const sh = createShader({ source: BACKDROP_GLSL, mode: "backdrop", label: `async-bg-${app.shaders.length}` });
        app.shaders.push(sh);
        app.backend.setBackdrop?.(sh);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }
      if (a.op === "set_post") {
        const list = Array.from({ length: a.count }, (_, i) =>
          createEmissiveBloomShader({ label: `async-post-${app.shaders.length}-${i}` }),
        );
        app.shaders.push(...list);
        app.backend.setPostProcess?.(list);
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }
      if (a.op === "draw") {
        app.backend.draw(app.vp, [0.1, 0.1, 0.1, 1], [app.batch], stats, [app.batch], true);
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }
      if (a.op === "resolve_pipelines") {
        app.env.resolveAllPending();
        await Promise.resolve();
        await Promise.resolve();
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }
      if (a.op === "reject_pipelines") {
        app.env.rejectAllPending();
        await Promise.resolve();
        await Promise.resolve();
        return { ok: true, passErrors: [...app.env.renderPassErrors] };
      }
      if (a.op === "dispose_and_reopen") {
        app.backend.dispose();
        app.env.resolveAllPending();
        await Promise.resolve();
        await Promise.resolve();
        const errs = [...app.env.renderPassErrors];
        const nextEnv = makeMockGpuEnv({ syncPipelines: false });
        const nextBackend = await gpuMeshes(nextEnv.canvas, app.lighting, { allowFallback: false, antialias: false });
        if (!nextBackend) throw new Error("Reopen WebGPU backend failed");
        nextEnv.setDeferAsyncPipelines(true);
        app.env = nextEnv;
        app.backend = nextBackend;
        return { ok: true, passErrors: errs };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): AsyncGpuSnap {
    return {
      liveBuffers: app.env.liveBuffers,
      liveTextures: app.env.liveTextures,
      pendingCount: app.pendingPipelines,
      disposed: false,
    };
  },
  close(app) {
    for (const s of app.shaders) s.dispose();
    app.backend.dispose();
  },
});

export const webgpuAsyncPipelineTest = test<AsyncGpuAct, Record<string, never>, { gpu: typeof asyncGpuHost }>({
  id: "webgpu-async-pipeline",
  maxSteps: 12,
  hosts: { gpu: asyncGpuHost },
  state: () => ({}),
  choices(w): Choice<AsyncGpuAct>[] {
    return [
      choice<AsyncGpuAct>({ op: "set_backdrop" }, 2),
      choice<AsyncGpuAct>({ op: "set_post", count: w.step % 2 === 0 ? 1 : 2 }, 2),
      choice<AsyncGpuAct>({ op: "draw" }, 3),
      choice<AsyncGpuAct>({ op: "resolve_pipelines" }, 3),
      choice<AsyncGpuAct>({ op: "reject_pipelines" }, 2),
      choice<AsyncGpuAct>({ op: "dispose_and_reopen" }, 2),
    ];
  },
  act(w, a) {
    w.hosts.gpu.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as GpuReply;
    assert(!r.error, "async-gpu-no-error", `${sent.action.op} threw: ${r.error}`);
    if (r.passErrors) {
      expect(r.passErrors, "async-gpu-no-validation-errors").toEqual([]);
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 3: createLowPolyRenderer WebGL 2 context loss / fallback / recovery
// ---------------------------------------------------------------------------

class MockCanvasElement {
  width = 128;
  height = 128;
  clientWidth = 128;
  clientHeight = 128;
  private listeners = new Map<string, Set<(e: Event) => void>>();
  replacedBy: MockCanvasElement | null = null;
  glLost = false;
  glCreated = false;
  glCallsAfterLoss = 0;
  allowGl = true;

  constructor(private tracker: { allCanvases: MockCanvasElement[]; allowGlNext: boolean }) {
    this.allowGl = tracker.allowGlNext;
    tracker.allCanvases.push(this);
  }

  addEventListener(type: string, fn: (e: Event) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: (e: Event) => void) {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  dispatch(type: string) {
    const set = this.listeners.get(type);
    if (!set) return;
    const event = {
      type,
      preventDefault() {},
    } as unknown as Event;
    for (const fn of [...set]) {
      set.delete(fn); // matches { once: true }
      fn(event);
    }
  }

  cloneNode(): MockCanvasElement {
    const copy = new MockCanvasElement(this.tracker);
    copy.width = this.width;
    copy.height = this.height;
    copy.clientWidth = this.clientWidth;
    copy.clientHeight = this.clientHeight;
    return copy;
  }

  replaceWith(next: MockCanvasElement) {
    this.replacedBy = next;
  }

  getContext(kind: string) {
    if (kind === "webgl2") {
      if (!this.allowGl) return null;
      this.glCreated = true;
      const self = this;
      let id = 1;
      const gl: Record<string, unknown> = {
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        ARRAY_BUFFER: 0x8892,
        STATIC_DRAW: 0x88e4,
        DYNAMIC_DRAW: 0x88e8,
        STREAM_DRAW: 0x88e0,
        FLOAT: 0x1406,
        TRIANGLES: 0x0004,
        DEPTH_TEST: 0x0b71,
        BLEND: 0x0be2,
        SRC_ALPHA: 0x0302,
        ONE_MINUS_SRC_ALPHA: 0x0303,
        ONE: 1,
        COLOR_BUFFER_BIT: 0x4000,
        DEPTH_BUFFER_BIT: 0x0100,
        CULL_FACE: 0x0b44,
        BACK: 0x0405,
        LESS: 0x0201,
        LEQUAL: 0x0203,
        TEXTURE_2D: 0x0de1,
        TEXTURE0: 0x84c0,
        RGBA: 0x1908,
        UNSIGNED_BYTE: 0x1401,
        LINEAR: 0x2601,
        CLAMP_TO_EDGE: 0x812f,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        FRAMEBUFFER: 0x8d40,
        COLOR_ATTACHMENT0: 0x8ce0,
        FRAMEBUFFER_COMPLETE: 0x8cd5,
        MAX_RENDERBUFFER_SIZE: 0x84e8,
        MAX_SAMPLES: 0x8d57,
        isContextLost: () => self.glLost,
        getParameter: (p: number) => (p === 0x84e8 ? 4096 : 0),
        getExtension: (name: string) =>
          name === "WEBGL_lose_context"
            ? {
                loseContext() {
                  self.glLost = true;
                },
              }
            : null,
        createProgram: () => ({ id: id++ }),
        deleteProgram() {},
        createShader: () => ({ id: id++ }),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => true,
        getShaderInfoLog: () => "",
        attachShader() {},
        deleteShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        getProgramInfoLog: () => "",
        getUniformLocation: (_p: unknown, name: string) => ({ name }),
        createVertexArray: () => ({ id: id++ }),
        deleteVertexArray() {},
        bindVertexArray() {},
        createBuffer: () => ({ id: id++ }),
        deleteBuffer() {},
        bindBuffer() {},
        bufferData() {},
        bufferSubData() {},
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        vertexAttribDivisor() {},
        useProgram() {
          if (self.glLost) self.glCallsAfterLoss++;
        },
        uniformMatrix4fv() {},
        uniform4fv() {},
        uniform3fv() {},
        uniform2fv() {},
        uniform4f() {},
        uniform3f() {},
        uniform2f() {},
        uniform1f() {},
        uniform1i() {},
        enable() {},
        disable() {},
        depthMask() {},
        depthFunc() {},
        blendFunc() {},
        blendFuncSeparate() {},
        cullFace() {},
        viewport() {},
        clearColor() {},
        clear() {
          if (self.glLost) self.glCallsAfterLoss++;
        },
        drawArrays() {
          if (self.glLost) self.glCallsAfterLoss++;
        },
        drawArraysInstanced() {
          if (self.glLost) self.glCallsAfterLoss++;
        },
        createFramebuffer: () => ({ id: id++ }),
        deleteFramebuffer() {},
        bindFramebuffer() {},
        framebufferTexture2D() {},
        checkFramebufferStatus: () => 0x8cd5,
        createTexture: () => ({ id: id++ }),
        deleteTexture() {},
        activeTexture() {},
        bindTexture() {},
        texImage2D() {},
        texParameteri() {},
      };
      return gl;
    }
    if (kind === "2d") {
      return {
        fillStyle: "",
        strokeStyle: "",
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillRect() {},
        clearRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        fill() {},
        stroke() {},
        save() {},
        restore() {},
        setTransform() {},
        drawImage() {},
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      };
    }
    return null;
  }
}

type LpAct =
  | { op: "render" }
  | { op: "lose_gl_context" }
  | { op: "restore_gl_context"; allowGl: boolean }
  | { op: "set_backdrop"; on: boolean }
  | { op: "set_post"; on: boolean }
  | { op: "set_lighting"; shadows: boolean }
  | { op: "resize"; w: number; h: number }
  | { op: "dispose" };

interface LpReply {
  ok: boolean;
  error?: string;
  backendName?: string;
  pixelRatio?: number;
}

interface LpSnap {
  backendName: string;
  pixelRatio: number;
  disposed: boolean;
  totalGlCallsAfterLoss: number;
  pendingRestoreListeners: number;
  lostCanvasCount: number;
}

interface LpApp {
  tracker: { allCanvases: MockCanvasElement[]; allowGlNext: boolean };
  lostCanvases: MockCanvasElement[];
  renderer: LowPolyRenderer;
  batch: InstanceBatch;
  vp: Matrix;
  backdrop: ProceduralShader | null;
  post: ProceduralShader | null;
  disposed: boolean;
  prevHtmlCanvas: unknown;
}

const lowPolyHost = host<LpApp, LpAct, LpReply, LpSnap>({
  async open() {
    const prevHtmlCanvas = (globalThis as Record<string, unknown>).HTMLCanvasElement;
    (globalThis as Record<string, unknown>).HTMLCanvasElement = MockCanvasElement;
    const tracker = { allCanvases: [] as MockCanvasElement[], allowGlNext: true };
    const canvas = new MockCanvasElement(tracker);
    const renderer = await createLowPolyRenderer(canvas as unknown as HTMLCanvasElement, {
      backend: "webgl2",
      pixelRatio: 2,
      adaptiveResolution: { minPixelRatio: 0.5, targetFps: 60 },
      lighting: { shadows: { enabled: false } },
    });
    const batch = instances(box, 4);
    batch.add([0, 0, 0], [1, 1, 1], 0, [0.5, 0.8, 0.3]);
    const vp = multiply(perspective(Math.PI / 3, 1, 0.5, 60), view([0, 4, 8], [0, 0, 0], [0, 1, 0]));
    return {
      tracker,
      lostCanvases: [],
      renderer,
      batch,
      vp,
      backdrop: null,
      post: null,
      disposed: false,
      prevHtmlCanvas,
    };
  },
  async act(app, a): Promise<LpReply> {
    try {
      if (a.op === "render") {
        app.renderer.render(app.vp, [app.batch]);
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "lose_gl_context") {
        const cur = app.renderer.canvas as unknown as MockCanvasElement;
        cur.glLost = true;
        app.lostCanvases.push(cur);
        cur.dispatch("webglcontextlost");
        await Promise.resolve();
        await Promise.resolve();
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "restore_gl_context") {
        app.tracker.allowGlNext = a.allowGl;
        const lost = app.lostCanvases.pop();
        if (lost) {
          lost.glLost = false;
          lost.dispatch("webglcontextrestored");
          await Promise.resolve();
          await Promise.resolve();
        }
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "set_backdrop") {
        if (app.backdrop) {
          app.backdrop.dispose();
          app.backdrop = null;
        }
        if (a.on) {
          app.backdrop = createShader({ source: BACKDROP_GLSL, mode: "backdrop" });
        }
        app.renderer.setBackdrop(app.backdrop);
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "set_post") {
        if (app.post) {
          app.post.dispose();
          app.post = null;
        }
        if (a.on) {
          app.post = createEmissiveBloomShader();
        }
        app.renderer.setPostProcess(app.post ? [app.post] : []);
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "set_lighting") {
        app.renderer.setLighting({ shadows: { enabled: a.shadows } });
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "resize") {
        const cur = app.renderer.canvas as unknown as MockCanvasElement;
        cur.clientWidth = a.w;
        cur.clientHeight = a.h;
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      if (a.op === "dispose") {
        app.renderer.dispose();
        app.disposed = true;
        return { ok: true, backendName: app.renderer.name, pixelRatio: app.renderer.pixelRatio };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): LpSnap {
    let glCallsAfterLoss = 0;
    let restoreListeners = 0;
    for (const c of app.tracker.allCanvases) {
      glCallsAfterLoss += c.glCallsAfterLoss;
      restoreListeners += c.listenerCount("webglcontextrestored");
    }
    return {
      backendName: app.renderer.name,
      pixelRatio: app.renderer.pixelRatio,
      disposed: app.disposed,
      totalGlCallsAfterLoss: glCallsAfterLoss,
      pendingRestoreListeners: restoreListeners,
      lostCanvasCount: app.lostCanvases.length,
    };
  },
  close(app) {
    app.backdrop?.dispose();
    app.post?.dispose();
    app.renderer.dispose();
    (globalThis as Record<string, unknown>).HTMLCanvasElement = app.prevHtmlCanvas;
  },
});

export const lowPolyContextLossTest = test<LpAct, Record<string, never>, { lp: typeof lowPolyHost }>({
  id: "low-poly-context-loss",
  maxSteps: 16,
  hosts: { lp: lowPolyHost },
  state: () => ({}),
  choices(w): Choice<LpAct>[] {
    const s = w.snapshots.lp;
    const list: Choice<LpAct>[] = [
      choice<LpAct>({ op: "render" }, 3),
      choice<LpAct>({ op: "set_backdrop", on: w.step % 2 === 0 }, 2),
      choice<LpAct>({ op: "set_post", on: w.step % 3 === 0 }, 2),
      choice<LpAct>({ op: "set_lighting", shadows: w.step % 2 === 0 }, 1),
      choice<LpAct>({ op: "resize", w: w.step % 2 === 0 ? 320 : 0, h: w.step % 2 === 0 ? 200 : 120 }, 1),
    ];
    if (!s.disposed && s.backendName === "WebGL 2") {
      list.push(choice<LpAct>({ op: "lose_gl_context" }, 3));
    }
    if (s.lostCanvasCount > 0) {
      list.push(choice<LpAct>({ op: "restore_gl_context", allowGl: w.step % 3 !== 0 }, 3));
    }
    if (!s.disposed) {
      list.push(choice<LpAct>({ op: "dispose" }, 1));
    }
    return list;
  },
  act(w, a) {
    w.hosts.lp.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as LpReply;
    const s = w.snapshots.lp;
    if (sent.action.op === "render" && s.disposed) {
      assert(!r.ok && Boolean(r.error), "render-after-dispose-throws", "render() after dispose() should throw");
    } else {
      assert(!r.error, "low-poly-no-error", `${sent.action.op} threw: ${r.error}`);
    }
  },
  check(w) {
    const s = w.snapshots.lp;
    assert(
      Number.isFinite(s.pixelRatio) && s.pixelRatio > 0,
      "pixel-ratio-positive-finite",
      `pixelRatio=${s.pixelRatio}`,
    );
    expect(s.totalGlCallsAfterLoss, "no-gl-calls-on-lost-context").toEqual(0);
    if (s.disposed) {
      expect(s.pendingRestoreListeners, "no-dangling-restore-listeners-after-dispose").toEqual(0);
    }
  },
});
