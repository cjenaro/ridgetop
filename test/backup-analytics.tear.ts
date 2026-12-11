import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { createAnalyticsHandler, createNdjsonAnalyticsSink } from "../packages/ridgetop/framework/analytics-server.ts";
import { createSaveBackup, type SaveBackupStorage } from "../packages/ridgetop/framework/backup.ts";

// ---------------------------------------------------------------------------
// Test 1: SaveBackup atomic restore + rollback under storage write failures
// ---------------------------------------------------------------------------

type BackupAct =
  | { op: "set_key"; key: "k1" | "k2" | "k3"; val: string }
  | { op: "del_key"; key: "k1" | "k2" | "k3" }
  | { op: "export" }
  | { op: "restore"; slot: number; failOnWrite: number }
  | { op: "restore_tampered"; slot: number };

interface BackupReply {
  ok: boolean;
  error?: string;
  preRestore?: Record<string, string | null>;
  postRestore?: Record<string, string | null>;
  expectedRestored?: Record<string, string | null>;
}

interface BackupSnap {
  kv: Record<string, string | null>;
  savedCount: number;
}

interface BackupApp {
  store: Map<string, string>;
  failWriteCountdown: number;
  manager: ReturnType<typeof createSaveBackup>;
  exports: { json: string; kv: Record<string, string | null> }[];
}

function snapKv(store: Map<string, string>): Record<string, string | null> {
  return {
    k1: store.get("k1") ?? null,
    k2: store.get("k2") ?? null,
    k3: store.get("k3") ?? null,
  };
}

const backupHost = host<BackupApp, BackupAct, BackupReply, BackupSnap>({
  open() {
    const app: BackupApp = {
      store: new Map<string, string>(),
      failWriteCountdown: 0,
      manager: null as unknown as ReturnType<typeof createSaveBackup>,
      exports: [],
    };
    const storage: SaveBackupStorage = {
      getItem: (k) => app.store.get(k) ?? null,
      setItem: (k, v) => {
        if (app.failWriteCountdown > 0) {
          app.failWriteCountdown--;
          if (app.failWriteCountdown === 0) throw new Error("QuotaExceededError");
        }
        app.store.set(k, v);
      },
      removeItem: (k) => {
        if (app.failWriteCountdown > 0) {
          app.failWriteCountdown--;
          if (app.failWriteCountdown === 0) throw new Error("RemoveFailedError");
        }
        app.store.delete(k);
      },
    };
    app.manager = createSaveBackup({
      gameId: "ridgetop-tear",
      version: 1,
      storage,
      keys: ["k1", "k2", "k3"],
    });
    return app;
  },
  act(app, a): BackupReply {
    try {
      if (a.op === "set_key") {
        app.store.set(a.key, a.val);
        return { ok: true };
      }
      if (a.op === "del_key") {
        app.store.delete(a.key);
        return { ok: true };
      }
      if (a.op === "export") {
        const json = app.manager.exportBackup();
        const inspected = app.manager.inspectBackup(json);
        if (!inspected.ok) return { ok: false, error: inspected.error };
        app.exports.push({ json, kv: snapKv(app.store) });
        return { ok: true };
      }
      if (a.op === "restore") {
        if (!app.exports.length) return { ok: false };
        const saved = app.exports[a.slot % app.exports.length];
        const preRestore = snapKv(app.store);
        app.failWriteCountdown = a.failOnWrite;
        const res = app.manager.restoreBackup(saved.json);
        app.failWriteCountdown = 0;
        const postRestore = snapKv(app.store);
        return {
          ok: res.ok,
          preRestore,
          postRestore,
          expectedRestored: saved.kv,
        };
      }
      if (a.op === "restore_tampered") {
        if (!app.exports.length) return { ok: false };
        const saved = app.exports[a.slot % app.exports.length];
        const preRestore = snapKv(app.store);
        const parsed = JSON.parse(saved.json) as { data: Record<string, string> };
        parsed.data.k1 = "TAMPERED";
        const res = app.manager.restoreBackup(JSON.stringify(parsed));
        const postRestore = snapKv(app.store);
        return { ok: res.ok, preRestore, postRestore };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): BackupSnap {
    return { kv: snapKv(app.store), savedCount: app.exports.length };
  },
});

export const backupTest = test<BackupAct, Record<string, never>, { backup: typeof backupHost }>({
  id: "save-backup",
  maxSteps: 14,
  hosts: { backup: backupHost },
  state: () => ({}),
  choices(w): Choice<BackupAct>[] {
    const s = w.snapshots.backup;
    const keys = ["k1", "k2", "k3"] as const;
    const k = keys[w.step % 3];
    const list: Choice<BackupAct>[] = [
      choice<BackupAct>({ op: "set_key", key: k, val: `v${w.step}` }, 3),
      choice<BackupAct>({ op: "set_key", key: k, val: "" }),
      choice<BackupAct>({ op: "del_key", key: k }, 2),
      choice<BackupAct>({ op: "export" }, 3),
    ];
    if (s.savedCount > 0) {
      list.push(choice<BackupAct>({ op: "restore", slot: w.step % s.savedCount, failOnWrite: 0 }, 3));
      list.push(choice<BackupAct>({ op: "restore", slot: w.step % s.savedCount, failOnWrite: 2 }, 3));
      list.push(choice<BackupAct>({ op: "restore_tampered", slot: w.step % s.savedCount }, 2));
    }
    return list;
  },
  act(w, a) {
    w.hosts.backup.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as BackupReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} failed: ${r.error}`);
    if (sent.action.op === "restore" && r.preRestore && r.postRestore) {
      if (r.ok) {
        expect(r.postRestore, "restore-matches-exported-kv").toEqual(r.expectedRestored);
      } else {
        expect(r.postRestore, "failed-restore-rolls-back-cleanly").toEqual(r.preRestore);
      }
    }
    if (sent.action.op === "restore_tampered") {
      assert(!r.ok, "tampered-backup-rejected", "tampered backup passed checksum!");
      expect(r.postRestore, "tampered-restore-no-mutation").toEqual(r.preRestore);
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 2: AnalyticsHandler + NdjsonAnalyticsSink under concurrency: 2
// ---------------------------------------------------------------------------

type AnalyticsAct =
  | { op: "post"; ip: string; seq: number; game: string; oversized?: boolean }
  | { op: "post_bad_json"; ip: string };

interface AnalyticsReply {
  status: number;
  error?: string;
}

interface AnalyticsSnap {
  fileBytes: number;
  validLines: number;
  corruptLines: number;
}

interface AnalyticsApp {
  dir: string;
  filePath: string;
  maxBytes: number;
  handler: ReturnType<typeof createAnalyticsHandler>;
}

async function callAnalytics(
  handler: ReturnType<typeof createAnalyticsHandler>,
  ip: string,
  bodyStr: string,
): Promise<number> {
  const req = {
    method: "POST",
    url: "/api/analytics",
    headers: { "content-type": "application/json" },
    socket: { remoteAddress: ip },
    async *[Symbol.asyncIterator]() {
      const mid = Math.max(1, Math.floor(bodyStr.length / 2));
      yield Buffer.from(bodyStr.slice(0, mid), "utf8");
      await Promise.resolve();
      if (mid < bodyStr.length) yield Buffer.from(bodyStr.slice(mid), "utf8");
    },
  } as unknown as IncomingMessage;

  let status = 200;
  const res = new EventEmitter() as unknown as Record<string, unknown>;
  res.writeHead = (code: number) => {
    status = code;
    return res;
  };
  res.end = () => res;
  await handler(req, res as unknown as ServerResponse, "/api/analytics");
  return status;
}

const analyticsHost = host<AnalyticsApp, AnalyticsAct, AnalyticsReply, AnalyticsSnap>({
  async open() {
    const dir = await mkdtemp(join(tmpdir(), "ridgetop-tear-analytics-"));
    const filePath = join(dir, "events.ndjson");
    const maxBytes = 600;
    const sink = createNdjsonAnalyticsSink({ filePath, maxBytes });
    const handler = createAnalyticsHandler({
      sink,
      allowedGames: ["crownshard"],
      rateLimit: { maxRequests: 4, windowMs: 60_000 },
    });
    return { dir, filePath, maxBytes, handler };
  },
  async act(app, a): Promise<AnalyticsReply> {
    try {
      if (a.op === "post_bad_json") {
        const status = await callAnalytics(app.handler, a.ip, "{bad json");
        return { status };
      }
      const batch = {
        schemaVersion: 1,
        game: a.game,
        sessionId: "sess-1",
        sentAt: "2026-01-01T00:00:00.000Z",
        events: [
          {
            name: "step",
            ts: "2026-01-01T00:00:00.000Z",
            seq: a.seq,
            props: { pad: a.oversized ? "x".repeat(400) : "ok" },
          },
        ],
      };
      const status = await callAnalytics(app.handler, a.ip, JSON.stringify(batch));
      return { status };
    } catch (err) {
      return { status: 500, error: err instanceof Error ? err.message : String(err) };
    }
  },
  async observe(app): Promise<AnalyticsSnap> {
    let fileBytes = 0;
    let validLines = 0;
    let corruptLines = 0;
    try {
      const info = await stat(app.filePath);
      fileBytes = info.size;
      const raw = await readFile(app.filePath, "utf8");
      const lines = raw.split("\n").filter((l) => l.length > 0);
      for (const line of lines) {
        try {
          JSON.parse(line);
          validLines++;
        } catch {
          corruptLines++;
        }
      }
    } catch {
      // File not yet created
    }
    return { fileBytes, validLines, corruptLines };
  },
  async close(app) {
    await rm(app.dir, { recursive: true, force: true });
  },
});

export const analyticsTest = test<AnalyticsAct, { acceptedByIp: Record<string, number> }, { analytics: typeof analyticsHost }>({
  id: "analytics-server",
  maxSteps: 12,
  concurrency: 2,
  hosts: { analytics: analyticsHost },
  state: () => ({ acceptedByIp: {} }),
  choices(w): Choice<AnalyticsAct>[] {
    return [
      choice<AnalyticsAct>({ op: "post", ip: "10.0.0.1", seq: w.step, game: "crownshard" }, 3),
      choice<AnalyticsAct>({ op: "post", ip: "10.0.0.2", seq: w.step, game: "crownshard" }, 3),
      choice<AnalyticsAct>({ op: "post", ip: "10.0.0.1", seq: w.step, game: "forbidden" }),
      choice<AnalyticsAct>({ op: "post_bad_json", ip: "10.0.0.2" }),
    ];
  },
  act(w, a) {
    w.hosts.analytics.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as AnalyticsReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    assert(r.status !== 500, "no-http-500", `${sent.action.op} returned 500`);
    if (sent.action.op === "post" && r.status !== 429) {
      const ip = sent.action.ip;
      w.state.acceptedByIp[ip] = (w.state.acceptedByIp[ip] ?? 0) + 1;
      assert(
        w.state.acceptedByIp[ip] <= 4,
        "rate-limit-enforced",
        `IP ${ip} allowed ${w.state.acceptedByIp[ip]} requests past maxRequests=4`,
      );
    }
  },
  check(w) {
    const s = w.snapshots.analytics;
    expect(s.corruptLines, "ndjson-no-corrupt-lines").toEqual(0);
    assert(s.fileBytes <= 600, "ndjson-respects-max-bytes", `fileBytes=${s.fileBytes} > 600`);
  },
});

export default backupTest;
