import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  aabbFromCenter,
  aabbIntersects,
  createSpatialHash,
  raycastAabb,
  slideSphere,
  sphereIntersectsAabb,
  type Aabb,
  type SpatialHash,
} from "../packages/ridgetop/framework/physics3d.ts";
import type { Vec3 } from "../packages/ridgetop/framework/types.ts";

const IDS = ["e0", "e1", "e2", "e3", "e4"] as const;

type PhysAct =
  | { op: "insert"; id: string; cx: number; cy: number; cz: number; hx: number; hy: number; hz: number }
  | { op: "update"; id: string; cx: number; cy: number; cz: number; hx: number; hy: number; hz: number }
  | { op: "remove"; id: string }
  | { op: "clear" }
  | { op: "query_aabb"; cx: number; cy: number; cz: number; h: number }
  | { op: "query_radius"; cx: number; cy: number; cz: number; r: number }
  | { op: "raycast"; ox: number; oy: number; oz: number; dx: number; dy: number; dz: number; maxDist: number }
  | { op: "slide"; px: number; py: number; pz: number; vx: number; vy: number; vz: number; radius: number };

interface PhysReply {
  ok: boolean;
  error?: string;
  queryMissing?: string[];
  queryDupes?: string[];
  rayMismatch?: string;
  slideInvalid?: string;
}

interface PhysSnap {
  size: number;
  expectedSize: number;
  liveIds: string[];
}

interface PhysApp {
  hash: SpatialHash<{ id: string; aabb: Aabb }>;
  live: Map<string, Aabb>;
}

const physHost = host<PhysApp, PhysAct, PhysReply, PhysSnap>({
  open: () => ({
    hash: createSpatialHash<{ id: string; aabb: Aabb }>(2),
    live: new Map(),
  }),
  act(app, a): PhysReply {
    try {
      if (a.op === "insert") {
        const aabb = aabbFromCenter([a.cx, a.cy, a.cz], [a.hx, a.hy, a.hz]);
        const ok = app.hash.insert(a.id, aabb, { id: a.id, aabb });
        if (ok) app.live.set(a.id, aabb);
        return { ok };
      }

      if (a.op === "update") {
        const aabb = aabbFromCenter([a.cx, a.cy, a.cz], [a.hx, a.hy, a.hz]);
        const ok = app.hash.update(a.id, aabb, { id: a.id, aabb });
        if (ok) app.live.set(a.id, aabb);
        return { ok };
      }

      if (a.op === "remove") {
        const ok = app.hash.remove(a.id);
        if (ok) app.live.delete(a.id);
        return { ok };
      }

      if (a.op === "clear") {
        app.hash.clear();
        app.live.clear();
        return { ok: true };
      }

      if (a.op === "query_aabb") {
        const box = aabbFromCenter([a.cx, a.cy, a.cz], [a.h, a.h, a.h]);
        const got = app.hash.queryAabb(box);
        const seen = new Set<string>();
        const queryDupes: string[] = [];
        for (const item of got) {
          if (seen.has(item.id)) queryDupes.push(item.id);
          seen.add(item.id);
        }
        const queryMissing: string[] = [];
        for (const [id, b] of app.live) {
          if (aabbIntersects(b, box) && !seen.has(id)) {
            queryMissing.push(id);
          }
        }
        // Also check no removed item was returned!
        for (const id of seen) {
          if (!app.live.has(id)) queryMissing.push(`ghost:${id}`);
        }
        return { ok: true, queryMissing, queryDupes };
      }

      if (a.op === "query_radius") {
        const center: Vec3 = [a.cx, a.cy, a.cz];
        const got = app.hash.queryRadius(center, a.r);
        const seen = new Set<string>();
        const queryDupes: string[] = [];
        for (const item of got) {
          if (seen.has(item.id)) queryDupes.push(item.id);
          seen.add(item.id);
        }
        const queryMissing: string[] = [];
        for (const [id, b] of app.live) {
          if (sphereIntersectsAabb({ center, radius: a.r }, b) && !seen.has(id)) {
            queryMissing.push(id);
          }
        }
        for (const id of seen) {
          if (!app.live.has(id)) queryMissing.push(`ghost:${id}`);
        }
        return { ok: true, queryMissing, queryDupes };
      }

      if (a.op === "raycast") {
        const origin: Vec3 = [a.ox, a.oy, a.oz];
        const dir: Vec3 = [a.dx, a.dy, a.dz];
        const got = app.hash.raycast(origin, dir, a.maxDist);

        // Brute-force closest hit over all live AABBs
        let bestDist = Infinity;
        let bestIds: string[] = [];
        for (const [id, b] of app.live) {
          const h = raycastAabb(origin, dir, b, a.maxDist);
          if (!h) continue;
          if (h.distance < bestDist - 1e-6) {
            bestDist = h.distance;
            bestIds = [id];
          } else if (Math.abs(h.distance - bestDist) <= 1e-6) {
            bestIds.push(id);
          }
        }

        if (bestIds.length === 0) {
          if (got !== null) {
            return { ok: true, rayMismatch: `expected null, got hit id=${String(got.id)} d=${got.distance}` };
          }
        } else if (got === null) {
          return { ok: true, rayMismatch: `missed hit! expected one of [${bestIds.join(",")}] at d=${bestDist}` };
        } else if (Math.abs(got.distance - bestDist) > 1e-4) {
          return {
            ok: true,
            rayMismatch: `wrong hit distance: got id=${String(got.id)} d=${got.distance}, expected [${bestIds.join(",")}] d=${bestDist}`,
          };
        }
        return { ok: true };
      }

      if (a.op === "slide") {
        const solids = [...app.live.values()];
        const res = slideSphere([a.px, a.py, a.pz], a.radius, [a.vx, a.vy, a.vz], solids, 0.05);
        if (
          !res.position.every(Number.isFinite) ||
          !res.velocity.every(Number.isFinite)
        ) {
          return { ok: false, slideInvalid: `non-finite pos=${res.position} vel=${res.velocity}` };
        }
        return { ok: true };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe(app): PhysSnap {
    return {
      size: app.hash.size,
      expectedSize: app.live.size,
      liveIds: [...app.live.keys()].sort(),
    };
  },
});

export default test<PhysAct, Record<string, never>, { p: typeof physHost }>({
  id: "physics3d-spatial-hash",
  maxSteps: 18,
  hosts: { p: physHost },
  state: () => ({}),
  choices(w): Choice<PhysAct>[] {
    const id = IDS[w.step % IDS.length];
    const id2 = IDS[(w.step + 2) % IDS.length];
    const coords = [-3, -2, -1, 0, 1, 2, 3];
    const c1 = coords[w.step % coords.length];
    const c2 = coords[(w.step * 3 + 1) % coords.length];
    const c3 = coords[(w.step * 5 + 2) % coords.length];
    const dirs: [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
      [1, 0.5, -1],
      [-1, -0.25, 0.75],
    ];
    const d = dirs[w.step % dirs.length];
    return [
      choice<PhysAct>({ op: "insert", id, cx: c1, cy: 0, cz: c2, hx: 0.5, hy: 1, hz: 1.5 }, 3),
      choice<PhysAct>({ op: "insert", id: id2, cx: c2, cy: c3, cz: c1, hx: 0, hy: 0, hz: 0 }, 2),
      choice<PhysAct>({ op: "update", id, cx: c3, cy: c1, cz: c2, hx: 1.5, hy: 0.5, hz: 0.5 }, 3),
      choice<PhysAct>({ op: "remove", id: id2 }, 2),
      choice<PhysAct>({ op: "clear" }),
      choice<PhysAct>({ op: "query_aabb", cx: c1, cy: 0, cz: c2, h: 2 }, 3),
      choice<PhysAct>({ op: "query_radius", cx: c2, cy: 0, cz: c3, r: 2.5 }, 3),
      choice<PhysAct>({ op: "raycast", ox: -4, oy: 0, oz: c1, dx: d[0], dy: d[1], dz: d[2], maxDist: 12 }, 4),
      choice<PhysAct>({ op: "raycast", ox: c1, oy: 0, oz: c2, dx: d[0], dy: d[1], dz: d[2], maxDist: 8 }, 3),
      choice<PhysAct>({ op: "slide", px: c1, py: 0.5, pz: c2, vx: d[0] * 4, vy: -1, vz: d[2] * 4, radius: 0.5 }, 2),
    ];
  },
  act(w, a) {
    w.hosts.p.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as PhysReply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    if (r.queryMissing) expect(r.queryMissing, "spatial-query-no-missing").toEqual([]);
    if (r.queryDupes) expect(r.queryDupes, "spatial-query-no-dupes").toEqual([]);
    assert(!r.rayMismatch, "spatial-raycast-matches-bruteforce", r.rayMismatch ?? "");
    assert(!r.slideInvalid, "slide-sphere-finite", r.slideInvalid ?? "");
  },
  check(w) {
    const s = w.snapshots.p;
    expect(s.size, "spatial-hash-size-matches").toEqual(s.expectedSize);
  },
});
