import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { STEP } from "../packages/ridgetop/framework/loop.ts";
import { connectRoom } from "../packages/ridgetop/framework/room-client.ts";
import type { RoomEntity, RoomStatus } from "../packages/ridgetop/framework/types.ts";

interface SimPlayer extends RoomEntity {
  x: number;
  revision: number;
}

interface SimInput {
  move: number;
}

interface MockWsInstance {
  url: string;
  readyState: number;
  sent: Record<string, unknown>[];
  onmessage: ((ev: { data: string }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

type ClientAct =
  | { op: "set_input"; move: number }
  | { op: "step" }
  | { op: "restart" }
  | { op: "flush" }
  | { op: "server_tick_and_snapshot" }
  | { op: "duplicate_snapshot" }
  | { op: "disconnect_and_resume" };

interface ClientReply {
  ok: boolean;
  error?: string;
  preRestartInputLeaked?: string;
  predictedDivergedAfterQuiet?: { predictedX: number; authX: number };
}

interface ClientSnap {
  status: RoomStatus;
  authX: number;
  authRev: number;
  predictedX: number | null;
  pendingCount: number;
}

interface ClientApp {
  room: ReturnType<typeof connectRoom<SimPlayer, SimInput>>;
  ws: MockWsInstance;
  status: RoomStatus;
  currentInput: SimInput;
  now: number;
  tick: number;
  authX: number;
  authRev: number;
  authLastSeq: number;
  clientRestartCount: number;
  sentAfterRestart: { restart: number; seq: number; move: number }[];
  origWebSocket: unknown;
}

const roomClientHost = host<ClientApp, ClientAct, ClientReply, ClientSnap>({
  open() {
    const origWebSocket = (globalThis as Record<string, unknown>).WebSocket;
    const sockets: MockWsInstance[] = [];

    class FakeWebSocket implements MockWsInstance {
      static OPEN = 1;
      static CLOSED = 3;
      url: string;
      readyState = 1;
      sent: Record<string, unknown>[] = [];
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(url: string) {
        this.url = url;
        sockets.push(this);
      }
      send(data: string) {
        this.sent.push(JSON.parse(data) as Record<string, unknown>);
      }
      close() {
        this.readyState = 3;
      }
    }
    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;

    const app: ClientApp = {
      room: null as unknown as ReturnType<typeof connectRoom<SimPlayer, SimInput>>,
      ws: null as unknown as MockWsInstance,
      status: "connecting",
      currentInput: { move: 0 },
      now: 1000,
      tick: 0,
      authX: 0,
      authRev: 0,
      authLastSeq: 0,
      clientRestartCount: 0,
      sentAfterRestart: [],
      origWebSocket,
    };

    app.room = connectRoom<SimPlayer, SimInput>({
      endpoint: "http://127.0.0.1/rooms/r1",
      transport: "ws",
      readInput: () => ({ ...app.currentInput }),
      onStatus: (st) => {
        app.status = st;
      },
      predict: {
        step: (p, input, dt) => ({ ...p, x: p.x + input.move * 10 * dt }),
      },
    });
    app.ws = sockets[sockets.length - 1];
    // Deliver initial welcome + initial snapshot at x=0
    app.ws.onmessage?.({ data: JSON.stringify({ type: "welcome", id: "p1", token: "tok1" }) });
    app.ws.onmessage?.({
      data: JSON.stringify({
        type: "snapshot",
        tick: 1,
        players: [{ id: "p1", slot: 0, x: 0, revision: 0, lastProcessedSeq: 0 }],
      }),
    });
    app.tick = 1;
    return app;
  },
  async act(app, a): Promise<ClientReply> {
    try {
      if (a.op === "set_input") {
        app.currentInput = { move: a.move };
        return { ok: true };
      }

      if (a.op === "step") {
        app.room.step(STEP);
        return { ok: true };
      }

      if (a.op === "restart") {
        app.room.restart();
        app.clientRestartCount++;
        // Reset current input to neutral (0) right when restarting so any nonzero move sent AFTER restart
        // MUST be a leaked pre-restart pending input!
        app.currentInput = { move: 0 };
        app.sentAfterRestart = [];
        return { ok: true };
      }

      if (a.op === "flush") {
        app.now += 50;
        const beforeLen = app.ws.sent.length;
        await app.room.flush(app.now);
        const newlySent = app.ws.sent.slice(beforeLen);
        for (const msg of newlySent) {
          if (msg.type !== "input") continue;
          const r = Number(msg.restart ?? 0);
          const seq = Number(msg.inputSeq ?? 0);
          const mv = Number(msg.move ?? 0);
          if (r > app.authRev) {
            app.authRev = r;
            app.authX = 0; // Server restarts player back to origin!
            app.authLastSeq = seq;
            app.authX += mv * 10 * STEP;
            if (mv !== 0 && app.currentInput.move === 0) {
              return {
                ok: true,
                preRestartInputLeaked: `sent pre-restart move=${mv} stamped with new restart=${r} (seq=${seq})`,
              };
            }
          } else if (seq > app.authLastSeq) {
            app.authLastSeq = seq;
            app.authX += mv * 10 * STEP;
          }
        }
        return { ok: true };
      }

      if (a.op === "server_tick_and_snapshot") {
        app.tick += 3;
        app.ws.onmessage?.({
          data: JSON.stringify({
            type: "snapshot",
            tick: app.tick,
            players: [
              {
                id: "p1",
                slot: 0,
                x: app.authX,
                revision: app.authRev,
                lastProcessedSeq: app.authLastSeq,
              },
            ],
          }),
        });
        return { ok: true };
      }

      if (a.op === "duplicate_snapshot") {
        app.ws.onmessage?.({
          data: JSON.stringify({
            type: "snapshot",
            tick: app.tick,
            players: [
              {
                id: "p1",
                slot: 0,
                x: app.authX,
                revision: app.authRev,
                lastProcessedSeq: app.authLastSeq,
              },
            ],
          }),
        });
        return { ok: true };
      }

      if (a.op === "disconnect_and_resume") {
        // Simulate server resuming the same session ID
        app.ws.onmessage?.({ data: JSON.stringify({ type: "welcome", id: "p1", token: "tok1" }) });
        return { ok: true };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): ClientSnap {
    const sampled = app.room.sample(app.now);
    const mine = sampled.find((p) => p.id === "p1");
    return {
      status: app.status,
      authX: app.authX,
      authRev: app.authRev,
      predictedX: mine ? mine.x : null,
      pendingCount: app.ws.sent.length,
    };
  },
  close(app) {
    app.room.close();
    (globalThis as Record<string, unknown>).WebSocket = app.origWebSocket;
  },
});

export default test<ClientAct, Record<string, never>, { rc: typeof roomClientHost }>({
  id: "room-client",
  maxSteps: 14,
  hosts: { rc: roomClientHost },
  state: () => ({}),
  choices(): Choice<ClientAct>[] {
    return [
      choice<ClientAct>({ op: "set_input", move: 1 }, 3),
      choice<ClientAct>({ op: "set_input", move: -1 }, 2),
      choice<ClientAct>({ op: "set_input", move: 0 }, 2),
      choice<ClientAct>({ op: "step" }, 4),
      choice<ClientAct>({ op: "restart" }, 2),
      choice<ClientAct>({ op: "flush" }, 4),
      choice<ClientAct>({ op: "server_tick_and_snapshot" }, 3),
      choice<ClientAct>({ op: "duplicate_snapshot" }),
      choice<ClientAct>({ op: "disconnect_and_resume" }),
    ];
  },
  act(w, a) {
    w.hosts.rc.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as ClientReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    assert(!r.preRestartInputLeaked, "restart-flushes-stale-pending-inputs", r.preRestartInputLeaked ?? "");
  },
  check(w) {
    const s = w.snapshots.rc;
    if (s.predictedX !== null) {
      assert(Number.isFinite(s.predictedX), "predicted-x-finite", `predictedX=${s.predictedX}`);
    }
  },
});
