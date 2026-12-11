import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  blendPoses,
  createAnimator,
  createMeshPool,
  createParticles,
  createRig,
  createSpring,
  mirrorClip,
  renderRig,
  retimeClip,
  sampleClip,
  type AnimationClip,
} from "../packages/ridgetop/framework/animation.ts";
import { createDecisionAgentHandler } from "../packages/ridgetop/framework/decision-server.ts";
import { box, cylinder } from "../packages/ridgetop/framework/geometry.ts";
import {
  acceptWsConnection,
  computeWsAccept,
  createWsFrameDecoder,
  encodeWsClose,
  encodeWsFrame,
  truncateUtf8,
  validateWsUpgradeRequest,
} from "../packages/ridgetop/framework/ws.ts";

// ---------------------------------------------------------------------------
// Test 1: WebSocket Frame Decoder, UTF-8 Truncation & Connection Lifecycle
// ---------------------------------------------------------------------------

function makeMaskedClientFrame(opcode: number, payload: Buffer, fin = true, rsv = 0): Buffer {
  const len = payload.byteLength;
  const mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
  let headerLen = 2;
  if (len >= 126) headerLen = 4;
  const out = Buffer.alloc(headerLen + 4 + len);
  out[0] = (fin ? 0x80 : 0) | (rsv & 0x70) | (opcode & 0x0f);
  if (len < 126) {
    out[1] = 0x80 | len;
  } else {
    out[1] = 0x80 | 126;
    out.writeUInt16BE(len, 2);
  }
  mask.copy(out, headerLen);
  for (let i = 0; i < len; i++) {
    out[headerLen + 4 + i] = payload[i] ^ mask[i & 3];
  }
  return out;
}

type WsAct =
  | { op: "send_text"; text: string; splitSize: number }
  | { op: "send_fragmented_utf8_with_ping"; splitSize: number }
  | { op: "send_bad_frame"; kind: "unmasked" | "rsv" | "bad_utf8" | "bad_close_code" | "oversized" }
  | { op: "truncate_utf8"; text: string; maxBytes: number }
  | { op: "conn_ping_and_close" }
  | { op: "validate_upgrade"; method: string; version: string; key: string };

interface WsReply {
  ok: boolean;
  error?: string;
  decodedTexts?: string[];
  expectedText?: string;
  gotErrorCode?: number;
  truncatedValid?: boolean;
  truncatedLen?: number;
  closeCalls?: number;
  gotPong?: boolean;
  upgradeOk?: boolean;
}

const utf8Strict = new TextDecoder("utf-8", { fatal: true });

const wsHost = host<Record<string, never>, WsAct, WsReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): WsReply {
    try {
      if (a.op === "send_text") {
        const dec = createWsFrameDecoder({ maxPayloadBytes: 512 });
        const wire = makeMaskedClientFrame(0x1, Buffer.from(a.text, "utf8"), true);
        const texts: string[] = [];
        for (let off = 0; off < wire.length; off += a.splitSize) {
          for (const ev of dec.feed(wire.subarray(off, Math.min(wire.length, off + a.splitSize)))) {
            if (ev.type === "text") texts.push(ev.text);
          }
        }
        return { ok: true, decodedTexts: texts, expectedText: a.text };
      }

      if (a.op === "send_fragmented_utf8_with_ping") {
        const dec = createWsFrameDecoder({ maxPayloadBytes: 512 });
        const text = "Crown🛡️Shard⚔️✨";
        const raw = Buffer.from(text, "utf8");
        // Split right in the middle of the 4-byte emoji UTF-8 sequence, with a ping interleaved!
        const f1 = makeMaskedClientFrame(0x1, raw.subarray(0, 7), false);
        const ping = makeMaskedClientFrame(0x9, Buffer.from("hb"), true);
        const f2 = makeMaskedClientFrame(0x0, raw.subarray(7, 13), false);
        const f3 = makeMaskedClientFrame(0x0, raw.subarray(13), true);
        const wire = Buffer.concat([f1, ping, f2, f3]);
        const texts: string[] = [];
        let gotPongOrPing = false;
        for (let off = 0; off < wire.length; off += a.splitSize) {
          for (const ev of dec.feed(wire.subarray(off, Math.min(wire.length, off + a.splitSize)))) {
            if (ev.type === "text") texts.push(ev.text);
            if (ev.type === "ping") gotPongOrPing = true;
          }
        }
        return { ok: true, decodedTexts: texts, expectedText: text, gotPong: gotPongOrPing };
      }

      if (a.op === "send_bad_frame") {
        const dec = createWsFrameDecoder({ maxPayloadBytes: 64 });
        let wire: Buffer;
        if (a.kind === "unmasked") {
          wire = encodeWsFrame(0x1, Buffer.from("hi"));
        } else if (a.kind === "rsv") {
          wire = makeMaskedClientFrame(0x1, Buffer.from("hi"), true, 0x40);
        } else if (a.kind === "bad_utf8") {
          wire = makeMaskedClientFrame(0x1, Buffer.from([0xff, 0xfe, 0x80]), true);
        } else if (a.kind === "bad_close_code") {
          const p = Buffer.alloc(2);
          p.writeUInt16BE(1006, 0);
          wire = makeMaskedClientFrame(0x8, p, true);
        } else {
          wire = makeMaskedClientFrame(0x1, Buffer.alloc(100, 0x41), true);
        }
        const evs = dec.feed(wire);
        const errEv = evs.find(e => e.type === "error");
        return { ok: true, gotErrorCode: errEv && errEv.type === "error" ? errEv.code : 0 };
      }

      if (a.op === "truncate_utf8") {
        const buf = truncateUtf8(a.text, a.maxBytes);
        let valid = true;
        try {
          utf8Strict.decode(buf);
        } catch {
          valid = false;
        }
        return { ok: true, truncatedValid: valid, truncatedLen: buf.byteLength };
      }

      if (a.op === "conn_ping_and_close") {
        const sock = new PassThrough();
        const written: Buffer[] = [];
        const origWrite = sock.write.bind(sock);
        sock.write = ((chunk: unknown, ...rest: unknown[]) => {
          written.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return origWrite(chunk as Buffer, ...(rest as []));
        }) as typeof sock.write;
        let closeCalls = 0;
        const texts: string[] = [];
        const conn = acceptWsConnection(sock, {
          accept: computeWsAccept("dGhlIHNhbXBsZSBub25jZQ=="),
          onText: t => texts.push(t),
          onClose: () => {
            closeCalls++;
          },
        });
        if (!conn) return { ok: false, error: "acceptWsConnection returned null" };
        // Feed text + ping + close
        const closePayload = Buffer.alloc(2);
        closePayload.writeUInt16BE(1000, 0);
        sock.emit(
          "data",
          Buffer.concat([
            makeMaskedClientFrame(0x1, Buffer.from("hello"), true),
            makeMaskedClientFrame(0x9, Buffer.from("p1"), true),
            makeMaskedClientFrame(0x8, closePayload, true),
          ]),
        );
        sock.emit("close");
        const allOut = Buffer.concat(written);
        // Server should have emitted 101 + pong frame (0x8a 0x02 'p' '1') + close frame
        const gotPong = allOut.includes(Buffer.from([0x8a, 0x02, 0x70, 0x31]));
        return { ok: true, decodedTexts: texts, expectedText: "hello", closeCalls, gotPong };
      }

      const res = validateWsUpgradeRequest({
        method: a.method,
        headers: {
          upgrade: "websocket",
          connection: "keep-alive, Upgrade",
          "sec-websocket-version": a.version,
          "sec-websocket-key": a.key,
        },
      });
      return { ok: true, upgradeOk: res.ok };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const wsProtocolTest = test<WsAct, Record<string, never>, { ws: typeof wsHost }>({
  id: "ws-frame-decoder-and-conn",
  maxSteps: 12,
  hosts: { ws: wsHost },
  state: () => ({}),
  choices(w): Choice<WsAct>[] {
    return [
      choice<WsAct>({ op: "send_text", text: w.step % 2 === 0 ? "hello world 🌍" : "x".repeat(140), splitSize: 1 + (w.step % 7) }, 3),
      choice<WsAct>({ op: "send_fragmented_utf8_with_ping", splitSize: 1 + (w.step % 5) }, 3),
      choice<WsAct>(
        { op: "send_bad_frame", kind: (["unmasked", "rsv", "bad_utf8", "bad_close_code", "oversized"] as const)[w.step % 5] },
        2,
      ),
      choice<WsAct>({ op: "truncate_utf8", text: "Aé🛡️剣B🌟", maxBytes: w.step % 15 }, 3),
      choice<WsAct>({ op: "conn_ping_and_close" }, 2),
      choice<WsAct>(
        {
          op: "validate_upgrade",
          method: w.step % 3 === 0 ? "POST" : "GET",
          version: w.step % 4 === 0 ? "12" : "13",
          key: w.step % 5 === 0 ? "bad-key" : "dGhlIHNhbXBsZSBub25jZQ==",
        },
        2,
      ),
    ];
  },
  act(w, a) {
    w.hosts.ws.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as WsReply;
    assert(!r.error, "ws-no-throw", `${sent.action.op} threw: ${r.error}`);
    if (r.decodedTexts !== undefined && r.expectedText !== undefined) {
      expect(r.decodedTexts, "ws-decoded-text-matches").toEqual([r.expectedText]);
    }
    if (r.gotErrorCode !== undefined) {
      assert(r.gotErrorCode >= 1002, "ws-rejects-protocol-violation", `Expected error close code, got ${r.gotErrorCode}`);
    }
    if (r.truncatedValid !== undefined) {
      assert(r.truncatedValid, "truncate-utf8-always-valid", "truncateUtf8 produced invalid UTF-8");
      const maxB = (sent.action as { maxBytes: number }).maxBytes;
      assert((r.truncatedLen ?? 0) <= Math.max(0, maxB), "truncate-utf8-respects-max", `len=${r.truncatedLen} > ${maxB}`);
    }
    if (r.closeCalls !== undefined) {
      expect(r.closeCalls, "ws-onclose-exactly-once").toEqual(1);
    }
    if (r.gotPong !== undefined) {
      assert(r.gotPong, "ws-responds-to-ping", "WebSocket failed to handle ping");
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 2: DecisionServer concurrent HTTP endpoints (concurrency: 2)
// ---------------------------------------------------------------------------

type DecAct =
  | { op: "decide_local"; idx: number }
  | { op: "decide_single" }
  | { op: "post_outcome"; idx: number }
  | { op: "post_and_get_shot"; step: number }
  | { op: "get_log" }
  | { op: "get_status" }
  | { op: "cross_origin_attack" };

interface DecReply {
  ok: boolean;
  status: number;
  error?: string;
  bodyOk?: boolean;
  shotBytesMatch?: boolean;
  logValid?: boolean;
  totalDecisions?: number;
}

interface DecApp {
  dir: string;
  server: Server;
  baseUrl: string;
}

const TINY_PNG_B64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64");

const decHost = host<DecApp, DecAct, DecReply, Record<string, never>>({
  async open() {
    const dir = mkdtempSync(join(tmpdir(), "ridgetop-dec-tear-"));
    const handler = createDecisionAgentHandler(pathToFileURL(dir + "/"));
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      handler(req, res, url.pathname).then(handled => {
        if (!handled) {
          res.writeHead(404).end("not found");
        }
      }).catch(err => {
        if (!res.headersSent) res.writeHead(500).end(String(err));
      });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    return { dir, server, baseUrl: `http://127.0.0.1:${port}` };
  },
  async act(app, a): Promise<DecReply> {
    try {
      if (a.op === "decide_local") {
        const res = await fetch(`${app.baseUrl}/__testing/decision/decide`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: "local",
            sessionId: "tear-s1",
            screen: "battle",
            options: [
              { id: "attack", label: "Attack", heuristicScore: 50 + (a.idx % 20) },
              { id: "defend", label: "Defend", heuristicScore: 30 },
            ],
            evidence: [{ id: "hp_low", value: a.idx % 2 === 0 }],
          }),
        });
        const data = (await res.json()) as { ok?: boolean; choice?: string };
        return { ok: true, status: res.status, bodyOk: Boolean(data.ok && (data.choice === "attack" || data.choice === "defend")) };
      }

      if (a.op === "decide_single") {
        const res = await fetch(`${app.baseUrl}/__testing/decision/decide`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: "tear-s1",
            options: [{ id: "only", label: "Only Choice" }],
          }),
        });
        const data = (await res.json()) as { ok?: boolean; choice?: string };
        return { ok: true, status: res.status, bodyOk: Boolean(data.ok && data.choice === "only") };
      }

      if (a.op === "post_outcome") {
        const res = await fetch(`${app.baseUrl}/__testing/decision/outcome`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: "tear-s1", step: a.idx, anomalies: a.idx % 3 === 0 ? ["lag"] : [] }),
        });
        const data = (await res.json()) as { ok?: boolean };
        return { ok: true, status: res.status, bodyOk: Boolean(data.ok) };
      }

      if (a.op === "post_and_get_shot") {
        const postRes = await fetch(`${app.baseUrl}/__testing/decision/screenshot`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: "tear-s1",
            step: a.step,
            screen: "camp",
            dataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
          }),
        });
        const postData = (await postRes.json()) as { ok?: boolean; url?: string };
        if (!postRes.ok || !postData.url) return { ok: true, status: postRes.status, shotBytesMatch: false };
        const getRes = await fetch(`${app.baseUrl}${postData.url}`);
        const got = Buffer.from(await getRes.arrayBuffer()).toString("base64");
        return { ok: true, status: getRes.status, shotBytesMatch: getRes.status === 200 && got === TINY_PNG_B64 };
      }

      if (a.op === "get_log") {
        const res = await fetch(`${app.baseUrl}/__testing/decision/log`);
        const data = (await res.json()) as { ok?: boolean; summary?: { totalDecisions?: number }; entries?: unknown[] };
        return {
          ok: true,
          status: res.status,
          logValid: Boolean(data.ok && Array.isArray(data.entries) && typeof data.summary?.totalDecisions === "number"),
          totalDecisions: data.summary?.totalDecisions ?? 0,
        };
      }

      if (a.op === "get_status") {
        const res = await fetch(`${app.baseUrl}/__testing/decision/status`);
        const data = (await res.json()) as { ok?: boolean };
        return { ok: true, status: res.status, bodyOk: Boolean(data.ok) };
      }

      // Cross-origin attack must ALWAYS be rejected with 403!
      const res = await fetch(`${app.baseUrl}/__testing/decision/decide`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ provider: "local", options: [{ id: "a" }] }),
      });
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
  async close(app) {
    await new Promise<void>(resolve => app.server.close(() => resolve()));
    rmSync(app.dir, { recursive: true, force: true });
  },
});

export const decisionServerTest = test<DecAct, Record<string, never>, { dec: typeof decHost }>({
  id: "decision-server-concurrent",
  maxSteps: 10,
  concurrency: 2,
  hosts: { dec: decHost },
  state: () => ({}),
  choices(w): Choice<DecAct>[] {
    return [
      choice<DecAct>({ op: "decide_local", idx: w.step }, 3),
      choice<DecAct>({ op: "decide_single" }, 2),
      choice<DecAct>({ op: "post_outcome", idx: w.step }, 2),
      choice<DecAct>({ op: "post_and_get_shot", step: w.step }, 2),
      choice<DecAct>({ op: "get_log" }, 2),
      choice<DecAct>({ op: "get_status" }, 1),
      choice<DecAct>({ op: "cross_origin_attack" }, 2),
    ];
  },
  act(w, a) {
    w.hosts.dec.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as DecReply;
    assert(!r.error, "decision-no-network-error", `${sent.action.op} failed: ${r.error}`);
    if (sent.action.op === "cross_origin_attack") {
      expect(r.status, "decision-rejects-cross-origin").toEqual(403);
    } else {
      assert(r.status === 200, "decision-200-ok", `${sent.action.op} returned status ${r.status}`);
      if (r.bodyOk !== undefined) assert(r.bodyOk, "decision-body-ok", `${sent.action.op} returned bad payload`);
      if (r.shotBytesMatch !== undefined) assert(r.shotBytesMatch, "decision-screenshot-roundtrip", "Screenshot bytes mismatch");
      if (r.logValid !== undefined) assert(r.logValid, "decision-log-valid", "Decision log payload invalid");
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 3: Animation Rig, Animator Cross-Fade, Particles & Springs
// ---------------------------------------------------------------------------

type AnimAct =
  | { op: "anim_play"; clip: "idle" | "run" | "attack"; fade: number; rate: number }
  | { op: "anim_trigger"; clip: "idle" | "run" | "attack"; fade: number }
  | { op: "anim_step_and_render"; dt: number; withAdditive: boolean }
  | { op: "particle_spawn"; count: number; delay: number; alphaFade: boolean }
  | { op: "particle_arc" }
  | { op: "particle_step"; dt: number }
  | { op: "spring_step"; target: number; impulse: number; dt: number; damping: number };

interface AnimReply {
  ok: boolean;
  error?: string;
  poolHasNaN?: boolean;
  particleCount?: number;
  springFinite?: boolean;
}

interface AnimApp {
  rig: ReturnType<typeof createRig>;
  pool: ReturnType<typeof createMeshPool>;
  animator: ReturnType<typeof createAnimator<"idle" | "run" | "attack">>;
  particles: ReturnType<typeof createParticles>;
  maxParticles: number;
  clips: Record<"idle" | "run" | "attack", AnimationClip>;
}

const animHost = host<AnimApp, AnimAct, AnimReply, Record<string, never>>({
  open() {
    const rig = createRig([
      { id: "root", parts: [{ mesh: box, color: [0.6, 0.5, 0.4, 1], scale: [0.6, 0.8, 0.4] }] },
      { id: "armL", parent: "root", pivot: [-0.4, 0.3, 0], parts: [{ mesh: cylinder(), color: [0.8, 0.6, 0.4, 1], scale: [0.15, 0.5, 0.15] }] },
      { id: "armR", parent: "root", pivot: [0.4, 0.3, 0], parts: [{ mesh: cylinder(), color: [0.8, 0.6, 0.4, 1], scale: [0.15, 0.5, 0.15] }] },
    ]);
    const idle: AnimationClip = {
      duration: 1.0,
      loop: true,
      tracks: {
        root: [{ t: 0, position: [0, 0, 0] }, { t: 0.5, position: [0, 0.08, 0] }, { t: 1, position: [0, 0, 0] }],
        armL: [{ t: 0, rotation: [0, 0, 0.1] }, { t: 0.5, rotation: [0, 0, -0.1] }, { t: 1, rotation: [0, 0, 0.1] }],
      },
    };
    const run = retimeClip(mirrorClip(idle), 0.6);
    const attack: AnimationClip = {
      duration: 0.4,
      loop: false,
      tracks: {
        armR: [
          { t: 0, rotation: [0, 0, 0], ease: "easeOut" },
          { t: 0.2, rotation: [-1.4, 0.3, 0], scale: [1.1, 1.2, 1.1], ease: "backOut" },
          { t: 0.4, rotation: [0, 0, 0], scale: [1, 1, 1] },
        ],
      },
    };
    const clips = { idle, run, attack };
    const maxParticles = 24;
    return {
      rig,
      pool: createMeshPool(16),
      animator: createAnimator(clips, "idle"),
      particles: createParticles(maxParticles),
      maxParticles,
      clips,
    };
  },
  act(app, a): AnimReply {
    try {
      if (a.op === "anim_play") {
        app.animator.play(a.clip, a.fade, a.rate);
        return { ok: true };
      }
      if (a.op === "anim_trigger") {
        app.animator.trigger(a.clip, a.fade, 1);
        return { ok: true };
      }
      if (a.op === "anim_step_and_render") {
        app.animator.step(a.dt);
        const additive = a.withAdditive ? { root: { position: [0, 0.05, 0] as const, rotation: [0.1, 0, 0] as const } } : undefined;
        const pose = app.animator.evaluate(additive);
        // Also exercise sampleClip + blendPoses for coverage
        const ref = blendPoses(sampleClip(app.clips.idle, 0.25), sampleClip(app.clips.run, 0.25), 0.5, additive);
        app.pool.clear();
        renderRig(app.rig, { position: [0, 0, 0], yaw: 0.3, scale: 1 }, pose, app.pool);
        renderRig(app.rig, { position: [2, 0, 0], yaw: -0.3, scale: [1, 1.1, 1] }, ref, app.pool);
        let hasNaN = false;
        for (const b of app.pool.batches) {
          for (let i = 0; i < b.count * 16; i++) {
            if (!Number.isFinite(b.data[i])) hasNaN = true;
          }
        }
        return { ok: true, poolHasNaN: hasNaN };
      }
      if (a.op === "particle_spawn") {
        for (let i = 0; i < a.count; i++) {
          app.particles.spawn({
            mesh: box,
            blend: a.alphaFade ? "alpha" : "opaque",
            alphaFade: a.alphaFade,
            position: [0, 1, 0],
            velocity: [1, 3, -1],
            gravity: 9.8,
            drag: 0.5,
            scale: [0.2, 0.2, 0.2],
            delay: a.delay,
            color: [1, 0.6, 0.2, 0.9],
            life: 0.5,
          });
        }
        return { ok: true, particleCount: app.particles.count };
      }
      if (a.op === "particle_arc") {
        app.particles.arc({
          mesh: box,
          from: [0, 0, 0],
          to: [3, 0, 2],
          peak: 2.0,
          scale: [0.3, 0.3, 0.3],
          color: [0.2, 0.9, 1, 1],
          duration: 0.6,
        });
        return { ok: true, particleCount: app.particles.count };
      }
      if (a.op === "particle_step") {
        app.particles.step(a.dt);
        app.pool.clear();
        app.particles.emit(app.pool);
        let hasNaN = false;
        for (const b of app.pool.batches) {
          for (let i = 0; i < b.count * 16; i++) {
            if (!Number.isFinite(b.data[i])) hasNaN = true;
          }
        }
        return { ok: true, poolHasNaN: hasNaN, particleCount: app.particles.count };
      }
      if (a.op === "spring_step") {
        const sp = createSpring(0, { stiffness: 280, damping: a.damping, mass: 1 });
        sp.setTarget(a.target);
        sp.impulse(a.impulse);
        const val = sp.step(a.dt);
        return { ok: true, springFinite: Number.isFinite(val) && Number.isFinite(sp.velocity) };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const animationRigParticlesSpringTest = test<AnimAct, Record<string, never>, { anim: typeof animHost }>({
  id: "animation-rig-particles-spring",
  maxSteps: 14,
  hosts: { anim: animHost },
  state: () => ({}),
  choices(w): Choice<AnimAct>[] {
    const clips = ["idle", "run", "attack"] as const;
    return [
      choice<AnimAct>({ op: "anim_play", clip: clips[w.step % 3], fade: w.step % 2 === 0 ? 0.15 : 0, rate: w.step % 4 === 0 ? -1 : 1 }, 2),
      choice<AnimAct>({ op: "anim_trigger", clip: clips[(w.step + 1) % 3], fade: 0.1 }, 2),
      choice<AnimAct>({ op: "anim_step_and_render", dt: 0.05 + (w.step % 4) * 0.08, withAdditive: w.step % 2 === 0 }, 3),
      choice<AnimAct>({ op: "particle_spawn", count: 8, delay: w.step % 2 === 0 ? 0.1 : 0, alphaFade: w.step % 2 === 1 }, 2),
      choice<AnimAct>({ op: "particle_arc" }, 2),
      choice<AnimAct>({ op: "particle_step", dt: 0.08 + (w.step % 3) * 0.2 }, 3),
      choice<AnimAct>(
        {
          op: "spring_step",
          target: 10,
          impulse: 25,
          dt: [0, 0.016, 1, 100, 1e6][w.step % 5],
          damping: [0, 20, 2 * Math.sqrt(280), 80][w.step % 4],
        },
        2,
      ),
    ];
  },
  act(w, a) {
    w.hosts.anim.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as AnimReply;
    assert(!r.error, "anim-no-throw", `${sent.action.op} threw: ${r.error}`);
    if (r.poolHasNaN !== undefined) assert(!r.poolHasNaN, "anim-pool-finite", `${sent.action.op} produced NaN in MeshPool`);
    if (r.particleCount !== undefined) {
      assert(r.particleCount <= 24, "particles-respect-max", `particleCount=${r.particleCount} > 24`);
    }
    if (r.springFinite !== undefined) assert(r.springFinite, "spring-unconditionally-stable", "Spring produced non-finite value/velocity");
  },
  check() {},
});
