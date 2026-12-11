import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { createArtReviewHandler } from "../packages/ridgetop/framework/review-store.ts";

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDLsAAAAASUVORK5CYII=";
const IDS = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
] as const;

const TARGET = {
  scope: "sprite",
  region: [0.1, 0.2, 0.4, 0.5],
  view: {
    surface: "sprite",
    asset: "ranger",
    instance: "player",
    source: "art/scout.json",
    sheet: "art/scout.png",
    position: [1, 0, 2],
    width: 32,
    height: 48,
    yaw: 0,
    elevation: Math.PI / 6,
    span: 1.8,
    centerY: 0.6,
    frame: 1,
    column: 3,
    row: 0,
    clip: "run",
    handDrawn: true,
  },
};

function makeRecipe(seed: number) {
  return {
    version: 1,
    parts: [
      {
        id: "body",
        shape: "box",
        size: [1, 1 + seed * 0.1, 1],
        position: [0, 0.5, 0],
        color: "#aa5533",
      },
    ],
  };
}

interface HttpResult {
  status: number;
  body: Buffer;
}

async function invoke(
  handler: ReturnType<typeof createArtReviewHandler>,
  method: string,
  path: string,
  payload?: unknown,
): Promise<HttpResult> {
  const bodyStr = payload !== undefined ? JSON.stringify(payload) : "";
  const req = {
    method,
    url: path,
    headers: {
      host: "127.0.0.1:4123",
      origin: "http://127.0.0.1:4123",
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
    },
    socket: {
      localPort: 4123,
      remoteAddress: "127.0.0.1",
    },
    async *[Symbol.asyncIterator]() {
      if (!bodyStr) return;
      const mid = Math.max(1, Math.floor(bodyStr.length / 2));
      yield Buffer.from(bodyStr.slice(0, mid), "utf8");
      await Promise.resolve();
      if (mid < bodyStr.length) yield Buffer.from(bodyStr.slice(mid), "utf8");
    },
  } as unknown as IncomingMessage;

  let status = 200;
  const chunks: Buffer[] = [];
  const res = new EventEmitter() as unknown as Record<string, unknown>;
  res.writeHead = (code: number) => {
    status = code;
    return res;
  };
  res.end = (chunk?: string | Buffer) => {
    if (chunk !== undefined) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
    }
    return res;
  };

  await handler(req, res as unknown as ServerResponse, path);
  return { status, body: Buffer.concat(chunks) };
}

type Act =
  | { op: "create"; idx: number; variant: number }
  | { op: "list" }
  | { op: "patch"; idx: number; status: "open" | "ready" | "resolved"; reply?: string }
  | { op: "delete"; idx: number }
  | { op: "get_png"; idx: number }
  | { op: "save_override"; asset: "hero" | "boss"; version: number };

interface Reply {
  status: number;
  error?: string;
  listErrors?: string[];
  pngValid?: boolean;
}

interface Snap {
  hasRevision: Record<string, boolean>;
  overrideBases: Record<string, unknown>;
  orphanPngs: string[];
  orphanJsons: string[];
  leftoverTmps: string[];
}

interface App {
  dir: string;
  handler: ReturnType<typeof createArtReviewHandler>;
  revisions: Record<string, string | null>;
  overrideBases: Record<string, unknown>;
}

const reviewHost = host<App, Act, Reply, Snap>({
  async open() {
    const dir = await mkdtemp(join(tmpdir(), "ridgetop-tear-review-"));
    const handler = createArtReviewHandler(pathToFileURL(dir + "/"));
    return {
      dir,
      handler,
      revisions: { [IDS[0]]: null, [IDS[1]]: null },
      overrideBases: { hero: null, boss: null },
    };
  },
  async act(app, a): Promise<Reply> {
    try {
      if (a.op === "create") {
        const id = IDS[a.idx];
        const res = await invoke(app.handler, "POST", "/__testing/reviews", {
          id,
          comment: a.variant === 0 ? "Fix outline contrast." : "Brighten silhouette.",
          png: PNG_B64,
          target: TARGET,
          scene: { step: a.variant },
        });
        if (res.status === 200) {
          const parsed = JSON.parse(res.body.toString("utf8")) as { revision: string };
          app.revisions[id] = parsed.revision;
        }
        return { status: res.status };
      }

      if (a.op === "list") {
        const res = await invoke(app.handler, "GET", "/__testing/reviews");
        if (res.status === 200) {
          const parsed = JSON.parse(res.body.toString("utf8")) as {
            entries: { note: { id: string }; revision: string }[];
            errors: string[];
          };
          return { status: 200, listErrors: parsed.errors };
        }
        return { status: res.status };
      }

      if (a.op === "patch") {
        const id = IDS[a.idx];
        const rev = app.revisions[id] ?? "stale-rev";
        const res = await invoke(app.handler, "PATCH", `/__testing/reviews/${id}`, {
          revision: rev,
          status: a.status,
          reply: a.reply,
        });
        if (res.status === 200) {
          const parsed = JSON.parse(res.body.toString("utf8")) as { revision: string };
          app.revisions[id] = parsed.revision;
        }
        return { status: res.status };
      }

      if (a.op === "delete") {
        const id = IDS[a.idx];
        const res = await invoke(app.handler, "DELETE", `/__testing/reviews/${id}`);
        if (res.status === 200) {
          app.revisions[id] = null;
        }
        return { status: res.status };
      }

      if (a.op === "get_png") {
        const id = IDS[a.idx];
        const res = await invoke(app.handler, "GET", `/__testing/reviews/${id}/before.png`);
        if (res.status === 200) {
          const expected = Buffer.from(PNG_B64, "base64");
          return { status: 200, pngValid: res.body.equals(expected) };
        }
        return { status: res.status };
      }

      if (a.op === "save_override") {
        const recipe = makeRecipe(a.version);
        const base = app.overrideBases[a.asset];
        const res = await invoke(app.handler, "POST", "/__testing/recipe", {
          asset: a.asset,
          file: null,
          base,
          recipe,
        });
        if (res.status === 200) {
          app.overrideBases[a.asset] = recipe;
        }
        return { status: res.status };
      }

      return { status: 400 };
    } catch (err) {
      return {
        status: 500,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  async observe(app): Promise<Snap> {
    const reviewsDir = join(app.dir, "reviews");
    const artDir = join(app.dir, "art");
    const jsons = new Set<string>();
    const pngs = new Set<string>();
    const leftoverTmps: string[] = [];

    for (const folder of [reviewsDir, artDir]) {
      let files: string[] = [];
      try {
        files = await readdir(folder);
      } catch {
        continue;
      }
      for (const f of files) {
        if (f.endsWith(".tmp")) leftoverTmps.push(f);
        if (folder === reviewsDir) {
          if (f.endsWith(".json")) jsons.add(f.slice(0, -5));
          if (f.endsWith(".png")) pngs.add(f.slice(0, -4));
        }
      }
    }

    const orphanPngs = [...pngs].filter((id) => !jsons.has(id)).sort();
    const orphanJsons = [...jsons].filter((id) => !pngs.has(id)).sort();

    // Sync overrideBases from disk so snapshot doesn't drift on conflicts
    let overrideDoc: Record<string, unknown> = {};
    try {
      overrideDoc = JSON.parse(await readFile(join(artDir, "overrides.json"), "utf8")) as Record<string, unknown>;
    } catch {
      overrideDoc = {};
    }

    return {
      hasRevision: {
        [IDS[0]]: app.revisions[IDS[0]] !== null,
        [IDS[1]]: app.revisions[IDS[1]] !== null,
      },
      overrideBases: {
        hero: Object.hasOwn(overrideDoc, "hero") ? overrideDoc.hero : null,
        boss: Object.hasOwn(overrideDoc, "boss") ? overrideDoc.boss : null,
      },
      orphanPngs,
      orphanJsons,
      leftoverTmps,
    };
  },
  async close(app) {
    await rm(app.dir, { recursive: true, force: true });
  },
});

export default test<Act, Record<string, never>, { store: typeof reviewHost }>({
  id: "review-store",
  maxSteps: 14,
  concurrency: 2,
  hosts: { store: reviewHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    return [
      choice<Act>({ op: "create", idx: 0, variant: 0 }, 3),
      choice<Act>({ op: "create", idx: 0, variant: 1 }, 2),
      choice<Act>({ op: "create", idx: 1, variant: 0 }, 2),
      choice<Act>({ op: "list" }, 3),
      choice<Act>({ op: "patch", idx: 0, status: "ready", reply: "Updated." }, 2),
      choice<Act>({ op: "patch", idx: 0, status: "resolved" }, 2),
      choice<Act>({ op: "patch", idx: 1, status: "ready" }),
      choice<Act>({ op: "delete", idx: 0 }, 3),
      choice<Act>({ op: "delete", idx: 1 }, 2),
      choice<Act>({ op: "get_png", idx: 0 }, 2),
      choice<Act>({ op: "save_override", asset: "hero", version: (w.step % 3) + 1 }, 2),
      choice<Act>({ op: "save_override", asset: "boss", version: (w.step % 3) + 1 }, 2),
    ];
  },
  act(w, a) {
    w.hosts.store.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    assert(r.status !== 500, "no-http-500", `${sent.action.op} returned HTTP 500`);
    if (sent.action.op === "list" && r.listErrors) {
      expect(r.listErrors, "list-no-corrupt-errors").toEqual([]);
    }
    if (sent.action.op === "get_png" && r.status === 200) {
      assert(r.pngValid === true, "png-bytes-intact", "returned PNG bytes did not match uploaded PNG");
    }
  },
  check(w) {
    const s = w.snapshots.store;
    expect(s.orphanPngs, "no-orphan-pngs").toEqual([]);
    expect(s.orphanJsons, "no-orphan-jsons").toEqual([]);
    expect(s.leftoverTmps, "no-leftover-tmps").toEqual([]);
  },
});
