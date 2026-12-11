import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Buffer } from "node:buffer";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { createRoomService } from "../packages/ridgetop/framework/room-server.ts";

interface MockRes extends EventEmitter {
  statusCode: number;
  headers: Record<string, string>;
  chunks: string[];
  destroyed: boolean;
  writableEnded: boolean;
  writableLength: number;
  setHeader(k: string, v: string): void;
  writeHead(status: number, headers?: Record<string, string>): MockRes;
  write(chunk: string | Buffer): boolean;
  end(chunk?: string | Buffer): MockRes;
  destroy(): MockRes;
}

function makeRes(): MockRes {
  const ee = new EventEmitter() as MockRes;
  ee.statusCode = 0;
  ee.headers = {};
  ee.chunks = [];
  ee.destroyed = false;
  ee.writableEnded = false;
  ee.writableLength = 0;
  ee.setHeader = (k, v) => {
    ee.headers[k.toLowerCase()] = v;
  };
  ee.writeHead = (status, headers) => {
    ee.statusCode = status;
    if (headers) {
      for (const [k, v] of Object.entries(headers)) ee.headers[k.toLowerCase()] = v;
    }
    return ee;
  };
  ee.write = (chunk) => {
    ee.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    return true;
  };
  ee.end = (chunk) => {
    if (chunk !== undefined) ee.write(chunk);
    ee.writableEnded = true;
    ee.emit("close");
    return ee;
  };
  ee.destroy = () => {
    ee.destroyed = true;
    ee.emit("close");
    return ee;
  };
  return ee;
}

function makeReq(options: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: string;
  splitChunks?: boolean;
}): IncomingMessage {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    headers[k.toLowerCase()] = v;
  }
  const body = options.body ?? "";
  const req = {
    method: options.method ?? "GET",
    url: options.url ?? "/rooms/r1/events",
    headers,
    async *[Symbol.asyncIterator]() {
      if (!body) return;
      if (options.splitChunks && body.length > 2) {
        const mid = Math.floor(body.length / 2);
        yield Buffer.from(body.slice(0, mid), "utf8");
        await Promise.resolve(); // yield microtask so concurrent actions can interleave!
        yield Buffer.from(body.slice(mid), "utf8");
      } else {
        await Promise.resolve();
        yield Buffer.from(body, "utf8");
      }
    },
  };
  return req as unknown as IncomingMessage;
}

function makeFailingWsSocket(): Duplex {
  const ee = new EventEmitter() as unknown as Record<string, unknown>;
  ee.destroyed = false;
  ee.writable = true;
  ee.writableLength = 0;
  ee.setNoDelay = () => {};
  // Fail write (throws on handshake write -> acceptWsConnection returns null!)
  ee.write = () => {
    throw new Error("EPIPE");
  };
  ee.end = () => {
    ee.destroyed = true;
    return ee;
  };
  ee.destroy = () => {
    ee.destroyed = true;
    return ee;
  };
  return ee as unknown as Duplex;
}

function parseWelcome(res: MockRes): { id: string; token: string } | null {
  const text = res.chunks.join("");
  const match = /event: welcome\ndata: (\{[^\n]+\})/.exec(text);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as { id: string; token: string };
  } catch {
    return null;
  }
}

type Act =
  | { op: "join"; client: number; identity: string }
  | { op: "resume"; client: number; identity: string }
  | { op: "disconnect"; client: number }
  | { op: "leave"; client: number }
  | { op: "input"; client: number; seq: number; restart: number; jump: number }
  | { op: "ws_fail_upgrade" };

interface Reply {
  status: number;
  accepted: boolean;
  error?: string;
}

interface SessionRec {
  id: string;
  token: string;
  identity: string;
  res: MockRes | null;
  connected: boolean;
  slot: number;
  left: boolean;
}

interface Snap {
  connectedCount: number;
  detachedCount: number;
  activeClients: number;
  allocatedSlots: number[];
  duplicateActiveSlots: number[];
  sessions: { idx: number; identity: string; connected: boolean; left: boolean }[];
}

interface PlayerObj {
  id: string;
  slot: number;
  restarts: number;
}

interface App {
  service: ReturnType<typeof createRoomService<{ name: string }, PlayerObj, { slot: number }>>;
  handlers: ReturnType<ReturnType<typeof createRoomService<{ name: string }, PlayerObj, { slot: number }>>["createHostHandlers"]>;
  sessions: SessionRec[];
  slotByPlayerId: Map<string, number>;
}

const roomHost = host<App, Act, Reply, Snap>({
  open() {
    const slotByPlayerId = new Map<string, number>();
    const service = createRoomService<{ name: string }, PlayerObj, { slot: number }>({
      createPlayer(id, slot) {
        slotByPlayerId.set(id, slot);
        return { id, slot, restarts: 0 };
      },
      restartPlayer(player, input) {
        return { ...player, restarts: input.restart };
      },
      stepPlayer() {},
      snapshot: (p) => ({ slot: p.slot }),
    });

    const handlers = service.createHostHandlers({
      match(basePath, req) {
        if (basePath !== "/rooms/r1") return null;
        const identity = typeof req.headers["x-id"] === "string" ? req.headers["x-id"] : undefined;
        return { key: "r1", world: { name: "r1" }, identity };
      },
      async authorize(_req, matched) {
        await Promise.resolve();
        return { ok: true, identity: matched.identity };
      },
    });

    return {
      service,
      handlers,
      sessions: [],
      slotByPlayerId,
    };
  },
  async act(app, a): Promise<Reply> {
    try {
      if (a.op === "join") {
        const res = makeRes();
        const req = makeReq({
          method: "GET",
          url: "/rooms/r1/events",
          headers: { "x-id": a.identity },
        });
        await app.handlers.handle(req, res as unknown as ServerResponse, "/rooms/r1/events");
        const welcome = parseWelcome(res);
        if (res.statusCode === 200 && welcome) {
          app.sessions.push({
            id: welcome.id,
            token: welcome.token,
            identity: a.identity,
            res,
            connected: true,
            slot: app.slotByPlayerId.get(welcome.id) ?? -1,
            left: false,
          });
          return { status: 200, accepted: true };
        }
        return { status: res.statusCode, accepted: false };
      }

      if (a.op === "resume") {
        const s = app.sessions[a.client];
        if (!s) return { status: 0, accepted: false };
        const res = makeRes();
        const req = makeReq({
          method: "GET",
          url: "/rooms/r1/events",
          headers: { "x-id": a.identity, "last-event-id": s.token },
        });
        await app.handlers.handle(req, res as unknown as ServerResponse, "/rooms/r1/events");
        const welcome = parseWelcome(res);
        if (res.statusCode === 200 && welcome) {
          if (welcome.id === s.id) {
            s.res = res;
            s.connected = true;
            s.left = false;
          } else {
            // Server allocated a brand-new member (e.g., resuming an already-left token)
            app.sessions.push({
              id: welcome.id,
              token: welcome.token,
              identity: a.identity,
              res,
              connected: true,
              slot: app.slotByPlayerId.get(welcome.id) ?? -1,
              left: false,
            });
          }
          return { status: 200, accepted: true };
        }
        return { status: res.statusCode, accepted: false };
      }

      if (a.op === "disconnect") {
        const s = app.sessions[a.client];
        if (!s || !s.res || !s.connected) return { status: 0, accepted: false };
        s.connected = false;
        s.res.destroy();
        s.res = null;
        return { status: 200, accepted: true };
      }

      if (a.op === "leave") {
        const s = app.sessions[a.client];
        if (!s) return { status: 0, accepted: false };
        const res = makeRes();
        const req = makeReq({
          method: "POST",
          url: "/rooms/r1/leave",
          headers: { authorization: `Bearer ${s.token}` },
        });
        await app.handlers.handle(req, res as unknown as ServerResponse, "/rooms/r1/leave");
        if (res.statusCode === 204) {
          s.connected = false;
          s.res = null;
          s.left = true;
          return { status: 204, accepted: true };
        }
        return { status: res.statusCode, accepted: false };
      }

      if (a.op === "input") {
        const s = app.sessions[a.client];
        if (!s) return { status: 0, accepted: false };
        const res = makeRes();
        const body = JSON.stringify({
          left: false,
          right: true,
          jump: a.jump,
          restart: a.restart,
          inputSeq: a.seq,
        });
        const req = makeReq({
          method: "POST",
          url: "/rooms/r1/input",
          headers: { authorization: `Bearer ${s.token}` },
          body,
          splitChunks: true,
        });
        await app.handlers.handle(req, res as unknown as ServerResponse, "/rooms/r1/input");
        return { status: res.statusCode, accepted: res.statusCode === 204 };
      }

      if (a.op === "ws_fail_upgrade") {
        const socket = makeFailingWsSocket();
        const req = makeReq({
          method: "GET",
          url: "/rooms/r1/ws",
          headers: {
            upgrade: "websocket",
            connection: "Upgrade",
            "sec-websocket-version": "13",
            "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        });
        const ok = await app.handlers.upgrade(req, socket, Buffer.alloc(0), "/rooms/r1/ws");
        return { status: ok ? 101 : 500, accepted: Boolean(ok) };
      }

      return { status: 0, accepted: false };
    } catch (err) {
      return {
        status: 500,
        accepted: false,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  observe(app): Snap {
    const active = app.sessions.filter((s) => !s.left);
    const seen = new Set<number>();
    const dupes: number[] = [];
    for (const s of active) {
      if (seen.has(s.slot)) dupes.push(s.slot);
      seen.add(s.slot);
    }
    return {
      connectedCount: active.filter((s) => s.connected).length,
      detachedCount: active.filter((s) => !s.connected).length,
      activeClients: active.length,
      allocatedSlots: Array.from(seen).sort((a, b) => a - b),
      duplicateActiveSlots: dupes,
      sessions: app.sessions.map((s, idx) => ({
        idx,
        identity: s.identity,
        connected: s.connected,
        left: s.left,
      })),
    };
  },
  close(app) {
    app.service.close();
  },
});

export default test<Act, Record<string, never>, { room: typeof roomHost }>({
  id: "room-server",
  maxSteps: 16,
  concurrency: 2,
  hosts: { room: roomHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.room;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "join", client: s.sessions.length, identity: `user-${s.sessions.length}` }, 4),
      choice<Act>({ op: "ws_fail_upgrade" }, 2),
    ];
    for (const sess of s.sessions.slice(-4)) {
      list.push(choice<Act>({ op: "resume", client: sess.idx, identity: sess.identity }, 2));
      list.push(choice<Act>({ op: "resume", client: sess.idx, identity: "intruder" }));
      list.push(choice<Act>({ op: "leave", client: sess.idx }, 2));
      list.push(choice<Act>({ op: "input", client: sess.idx, seq: w.step, restart: 0, jump: 0 }));
      if (sess.connected) {
        list.push(choice<Act>({ op: "disconnect", client: sess.idx }, 2));
      }
    }
    return list;
  },
  act(w, a) {
    w.hosts.room.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);

    if (sent.action.op === "join" && r.status === 409) {
      const s = w.snapshots.room;
      assert(
        s.activeClients >= 8,
        "no-ghost-slot-leak",
        `join rejected with 409 (Room is full) when only ${s.activeClients} real clients are in the room`,
      );
    }

    if (sent.action.op === "resume") {
      const sess = w.snapshots.room.sessions[sent.action.client];
      if (sess && !sess.left && sent.action.identity !== sess.identity) {
        assert(r.status !== 200, "wrong-identity-resume-rejected", "intruder resumed another user's session!");
      }
    }
  },
  check(w) {
    const s = w.snapshots.room;
    expect(s.duplicateActiveSlots, "unique-active-slots").toEqual([]);
    assert(s.activeClients <= 8, "max-8-players-per-room", `activeClients=${s.activeClients}`);
  },
});
