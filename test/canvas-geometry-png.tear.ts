import * as zlib from "node:zlib";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  bakeVertexAO,
  bakeZoneColors,
  bevelBox,
  box,
  capsuleMesh,
  chamferedPrism,
  cylinder,
  extrudeMesh,
  invertMatrix,
  mergeMeshes,
  multiply,
  orthographic,
  perspective,
  projectShadow,
  projectShadowMesh,
  revolvedMesh,
  screenToRay,
  sculptLoft,
  tubeMesh,
  view,
} from "../packages/ridgetop/framework/geometry.ts";
import { instances } from "../packages/ridgetop/framework/instances.ts";
import { applySpriteOutline, bakeSpritePixels, createShadowBatch, renderMeshPixels } from "../packages/ridgetop/framework/low-poly.ts";
import { canvasMeshes, meshViewPixels } from "../packages/ridgetop/framework/mesh-canvas.ts";
import { encodePng } from "../packages/ridgetop/framework/png.ts";
import { prepareLighting } from "../packages/ridgetop/framework/renderer.ts";
import { auditSpriteSheet, createSpriteSheet, hueShiftRamp, outlinePixelRegion } from "../packages/ridgetop/framework/sprite-sheet.ts";
import { createSpriteAtlas, spriteColumn } from "../packages/ridgetop/framework/sprites.ts";
import type { Matrix, Mesh, Vec3 } from "../packages/ridgetop/framework/types.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function polyArea2D(pts: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

function checkMeshIntegrity(m: Mesh, label: string): string | null {
  if (!Number.isFinite(m.radius) || m.radius < 0) return `${label}: non-finite radius ${m.radius}`;
  if (m.vertexCount <= 0 || m.vertexCount % 3 !== 0) return `${label}: invalid vertexCount ${m.vertexCount}`;
  for (let i = 0; i < m.vertexCount; i++) {
    const o = i * 6;
    const x = m.data[o], y = m.data[o + 1], z = m.data[o + 2];
    const nx = m.data[o + 3], ny = m.data[o + 4], nz = m.data[o + 5];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return `${label}: non-finite vertex position at vert ${i}`;
    }
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      return `${label}: non-finite normal at vert ${i}`;
    }
    const nLen = Math.hypot(nx, ny, nz);
    if (Math.abs(nLen - 1) > 1e-2) {
      return `${label}: non-unit normal len=${nLen} at vert ${i}`;
    }
  }
  if (m.colors) {
    for (let i = 0; i < m.colors.length; i++) {
      if (!Number.isFinite(m.colors[i])) return `${label}: non-finite vertex color at ${i}`;
    }
  }
  return null;
}

function verifyPngDecode(
  png: Buffer,
  expectedW: number,
  expectedH: number,
  rgba: Uint8ClampedArray,
  stride: number,
): string | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) return "Invalid PNG signature";
  }
  let pos = 8;
  let ihdrW = 0, ihdrH = 0;
  const idatParts: Buffer[] = [];
  let sawIend = false;
  while (pos + 12 <= png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.subarray(pos + 4, pos + 8).toString("ascii");
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > png.length) return `Truncated chunk ${type}`;
    const storedCrc = png.readUInt32BE(dataEnd);
    const calcCrc = zlib.crc32(png.subarray(pos + 4, dataEnd)) >>> 0;
    if (storedCrc !== calcCrc) return `CRC mismatch in ${type}`;
    if (type === "IHDR") {
      ihdrW = png.readUInt32BE(dataStart);
      ihdrH = png.readUInt32BE(dataStart + 4);
    } else if (type === "IDAT") {
      idatParts.push(png.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      sawIend = true;
      break;
    }
    pos = dataEnd + 4;
  }
  if (!sawIend) return "Missing IEND chunk";
  if (ihdrW !== expectedW || ihdrH !== expectedH) return `IHDR dims ${ihdrW}x${ihdrH} != ${expectedW}x${expectedH}`;
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const rowSize = expectedW * 4;
  const scanlineSize = rowSize + 1;
  if (inflated.length !== scanlineSize * expectedH) return `Inflated size mismatch`;
  for (let y = 0; y < expectedH; y++) {
    if (inflated[y * scanlineSize] !== 0) return `Unexpected filter byte at row ${y}`;
    for (let x = 0; x < rowSize; x++) {
      const got = inflated[y * scanlineSize + 1 + x];
      const want = rgba[y * stride * 4 + x];
      if (got !== want) return `Pixel byte mismatch at row ${y} col ${x}: ${got} != ${want}`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Test 1: Geometry & 3D Mesh Builders
// ---------------------------------------------------------------------------

const EXTRUDE_POLYS: { name: string; pts: [number, number][] }[] = [
  { name: "square", pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]] },
  { name: "c-shape", pts: [[0, 0], [3, 0], [3, 1], [1, 1], [1, 2], [3, 2], [3, 3], [0, 3]] },
  { name: "t-shape", pts: [[1, 0], [2, 0], [2, 2], [3, 2], [3, 3], [0, 3], [0, 2], [1, 2]] },
  { name: "plus-cross", pts: [[1, 0], [2, 0], [2, 1], [3, 1], [3, 2], [2, 2], [2, 3], [1, 3], [1, 2], [0, 2], [0, 1], [1, 1]] },
  { name: "notched-blade", pts: [[0, 0], [2, 0], [2, 1], [1, 1], [2, 2], [2, 3], [0, 3], [0.5, 1.5]] },
  { name: "star-5", pts: Array.from({ length: 10 }, (_, i) => {
    const a = (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 2 : 0.7;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  }) },
  { name: "collinear-notch", pts: [[0, 0], [2, 0], [4, 0], [4, 3], [3, 3], [3, 1], [2, 1], [1, 1], [1, 3], [0, 3]] },
  { name: "chevron", pts: [[0, 0], [2, 1], [4, 0], [4, 1], [2, 2], [0, 1]] },
  { name: "h-shape", pts: [[0, 0], [1, 0], [1, 1], [2, 1], [2, 0], [3, 0], [3, 3], [2, 3], [2, 2], [1, 2], [1, 3], [0, 3]] },
  { name: "crown-3", pts: [[0, 0], [6, 0], [6, 3], [5, 1], [4, 3], [3, 1], [2, 3], [1, 1], [0, 3]] },
  { name: "exposed-collinear", pts: [[0, 0], [4, 0], [4, 2], [3, 2], [2, 1], [1, 2], [0, 2]] },
];

type GeoAct =
  | { op: "extrude"; polyIdx: number; depth: number; reverse: boolean }
  | { op: "sculpt_loft"; kind: "taper" | "stepped" | "reversed" | "concave_cap" | "zero_tip" }
  | { op: "tube"; kind: "bend" | "hairpin" | "collinear" | "vertical" }
  | { op: "merge"; negScale: boolean; zeroScale: boolean; withColor: boolean }
  | { op: "camera_roundtrip"; ortho: boolean; sx: number; sy: number }
  | { op: "shadow_batch"; zeroNormal: boolean; steepLight: boolean; penumbra: number }
  | { op: "project_shadow_mesh"; flatLight: boolean };

interface GeoReply {
  ok: boolean;
  error?: string;
  meshIssue?: string | null;
  capAreaMismatch?: { name: string; expected: number; gotFront: number; gotBack: number } | null;
  roundtripError?: number | null;
  shadowHasNaN?: boolean;
}

const geoHost = host<Record<string, never>, GeoAct, GeoReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): GeoReply {
    try {
      if (a.op === "extrude") {
        const spec = EXTRUDE_POLYS[a.polyIdx];
        const pts = a.reverse ? spec.pts.slice().reverse() : spec.pts;
        const m = extrudeMesh(pts, a.depth);
        const issue = checkMeshIntegrity(m, `extrude(${spec.name})`);
        // Verify front (+Z) and back (-Z) cap total areas equal the exact 2D polygon area!
        const expected = polyArea2D(pts);
        let frontArea = 0;
        let backArea = 0;
        for (let i = 0; i < m.vertexCount; i += 3) {
          const o0 = i * 6, o1 = (i + 1) * 6, o2 = (i + 2) * 6;
          const nz = m.data[o0 + 5];
          const x0 = m.data[o0], y0 = m.data[o0 + 1];
          const x1 = m.data[o1], y1 = m.data[o1 + 1];
          const x2 = m.data[o2], y2 = m.data[o2 + 1];
          const signed2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
          if (nz > 0.9) frontArea += signed2 * 0.5;
          else if (nz < -0.9) backArea += -signed2 * 0.5;
        }
        const mismatch =
          Math.abs(frontArea - expected) > 1e-3 || Math.abs(backArea - expected) > 1e-3
            ? { name: spec.name, expected, gotFront: frontArea, gotBack: backArea }
            : null;
        return { ok: true, meshIssue: issue, capAreaMismatch: mismatch };
      }

      if (a.op === "sculpt_loft") {
        let m: Mesh;
        if (a.kind === "taper") {
          m = sculptLoft(
            [
              { y: 0, rx: 0.8, rz: 0.6, frontFlat: 0.2 },
              { y: 0.6, rx: 1.0, rz: 0.8, sidePinch: 0.2 },
              { y: 1.2, rx: 0.5, rz: 0.4, backFlat: 0.3 },
            ],
            { sides: 8, aoStrength: 0.25 },
          );
        } else if (a.kind === "stepped") {
          m = sculptLoft([
            { y: 0, rx: 1, rz: 1 },
            { y: 0.5, rx: 1, rz: 1 },
            { y: 0.5, rx: 0.6, rz: 0.6 },
            { y: 1.0, rx: 0.6, rz: 0.6 },
          ]);
        } else if (a.kind === "reversed") {
          m = sculptLoft([
            { y: 1.5, rx: 0.4, rz: 0.4 },
            { y: 0.5, rx: 0.9, rz: 0.7 },
            { y: 0.0, rx: 0.6, rz: 0.6 },
          ]);
        } else if (a.kind === "concave_cap") {
          m = sculptLoft([
            { y: 0, points: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]] },
            { y: 1, points: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]] },
          ]);
        } else {
          m = sculptLoft([
            { y: 0, rx: 0, rz: 0 },
            { y: 0.5, rx: 0.8, rz: 0.8 },
            { y: 1.0, rx: 0, rz: 0 },
          ]);
        }
        return { ok: true, meshIssue: checkMeshIntegrity(m, `sculptLoft(${a.kind})`) };
      }

      if (a.op === "tube") {
        let pts: Vec3[];
        let radii: number | number[] = 0.2;
        if (a.kind === "bend") {
          pts = [[0, 0, 0], [1, 0.5, 0], [1, 1.5, 1], [0, 2, 1]];
          radii = [0.25, 0.2, 0.15, 0.1];
        } else if (a.kind === "hairpin") {
          // 180-degree reversal: prev->next diff is zero at middle point!
          pts = [[0, 0, 0], [0, 1, 0], [0, 0, 0]];
        } else if (a.kind === "collinear") {
          pts = [[0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 3, 0]];
        } else {
          pts = [[0, 0, 0], [0, 0.5, 0], [0, 1, 0]];
        }
        const m = tubeMesh(pts, radii, 6);
        return { ok: true, meshIssue: checkMeshIntegrity(m, `tubeMesh(${a.kind})`) };
      }

      if (a.op === "merge") {
        const sub = bakeZoneColors(
          bakeVertexAO(chamferedPrism(), { strength: 0.2 }),
          (_cx, cy) => (cy > 0 ? [0.9, 0.7, 0.5, 1] : [0.3, 0.4, 0.5, 1]),
        );
        const scale: Vec3 = a.zeroScale ? [1, 0, 1] : a.negScale ? [-1, 1, 1] : [1.2, 0.8, 1.5];
        const m = mergeMeshes([
          { mesh: sub, position: [0, 0, 0], scale, rotation: [0.2, 0.5, -0.1], color: a.withColor ? [0.8, 0.6, 0.4, 1] : undefined },
          { mesh: cylinder(6, 0.5, 0.8), position: [1, 0.5, 0] },
          { mesh: revolvedMesh([[0, 0], [0.5, 0.2], [0.3, 0.8], [0, 1]], 6), position: [-1, 0, 0] },
        ]);
        return { ok: true, meshIssue: checkMeshIntegrity(m, "mergeMeshes") };
      }

      if (a.op === "camera_roundtrip") {
        const proj = a.ortho ? orthographic(20, 20, 0.5, 60) : perspective(Math.PI / 3, 1.5, 0.5, 60);
        const vp = multiply(proj, view([4, 6, 10], [0, 0, 0], [0, 1, 0]));
        const inv = invertMatrix(vp);
        if (!inv) return { ok: true, roundtripError: Infinity };
        const ray = screenToRay(vp, a.sx, a.sy, 600, 400);
        if (!ray) return { ok: true, roundtripError: Infinity };
        // Pick a point along the ray at t=8 and re-project to screen!
        const wx = ray.origin[0] + ray.direction[0] * 8;
        const wy = ray.origin[1] + ray.direction[1] * 8;
        const wz = ray.origin[2] + ray.direction[2] * 8;
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        const rx = ((cx / cw) * 0.5 + 0.5) * 600;
        const ry = (0.5 - (cy / cw) * 0.5) * 400;
        const err = Math.hypot(rx - a.sx, ry - a.sy);
        return { ok: true, roundtripError: err };
      }

      if (a.op === "shadow_batch") {
        const sb = createShadowBatch({
          direction: a.steepLight ? [0.99, 0.01, 0.0] : [-0.4, 0.8, 0.3],
          penumbra: a.penumbra,
          heightAt: (x, z) => Math.sin(x) * 0.2 + Math.cos(z) * 0.2,
          normalAt: () => (a.zeroNormal ? [0, 0, 0] : [0.2, 0.96, 0.1]),
        });
        sb.add([1, 1.5, -1], { radius: 0.6 });
        sb.addProjected([0, 2, 0], { scale: [1, 1, 1] });
        let hasNaN = false;
        const n = sb.batch.count * 16;
        for (let i = 0; i < n; i++) {
          if (!Number.isFinite(sb.batch.data[i])) hasNaN = true;
        }
        return { ok: true, shadowHasNaN: hasNaN };
      }

      if (a.op === "project_shadow_mesh") {
        const lightDir: Vec3 = a.flatLight ? [1, 0.0001, 0] : [-0.5, 0.8, 0.3];
        const m = projectShadowMesh(box, { direction: lightDir, groundY: -0.5 });
        const issue = m ? checkMeshIntegrity(m, "projectShadowMesh") : null;
        return { ok: true, meshIssue: issue };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const geometryBuildersTest = test<GeoAct, Record<string, never>, { geo: typeof geoHost }>({
  id: "geometry-and-mesh-builders",
  maxSteps: 12,
  hosts: { geo: geoHost },
  state: () => ({}),
  choices(w): Choice<GeoAct>[] {
    return [
      choice<GeoAct>({ op: "extrude", polyIdx: w.step % EXTRUDE_POLYS.length, depth: 0.4, reverse: w.step % 2 === 1 }, 4),
      choice<GeoAct>(
        {
          op: "sculpt_loft",
          kind: (["taper", "stepped", "reversed", "concave_cap", "zero_tip"] as const)[w.step % 5],
        },
        3,
      ),
      choice<GeoAct>(
        { op: "tube", kind: (["bend", "hairpin", "collinear", "vertical"] as const)[w.step % 4] },
        2,
      ),
      choice<GeoAct>(
        { op: "merge", negScale: w.step % 2 === 0, zeroScale: w.step % 3 === 0, withColor: w.step % 2 === 1 },
        2,
      ),
      choice<GeoAct>(
        { op: "camera_roundtrip", ortho: w.step % 2 === 0, sx: 50 + (w.step * 47) % 500, sy: 40 + (w.step * 31) % 320 },
        2,
      ),
      choice<GeoAct>(
        { op: "shadow_batch", zeroNormal: w.step % 2 === 0, steepLight: w.step % 3 === 0, penumbra: w.step % 2 === 0 ? 0.3 : 0 },
        2,
      ),
      choice<GeoAct>({ op: "project_shadow_mesh", flatLight: w.step % 2 === 0 }, 2),
    ];
  },
  act(w, a) {
    w.hosts.geo.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as GeoReply;
    assert(!r.error, "geometry-no-throw", `${sent.action.op} threw: ${r.error}`);
    assert(!r.meshIssue, "mesh-integrity", `Mesh integrity error: ${r.meshIssue}`);
    if (r.capAreaMismatch) {
      assert(
        false,
        "extrude-cap-area-matches-polygon",
        `extrudeMesh(${r.capAreaMismatch.name}) cap area mismatch: expected=${r.capAreaMismatch.expected.toFixed(4)} front=${r.capAreaMismatch.gotFront.toFixed(4)} back=${r.capAreaMismatch.gotBack.toFixed(4)}`,
      );
    }
    if (r.roundtripError !== undefined && r.roundtripError !== null) {
      assert(
        r.roundtripError < 1e-3,
        "screen-to-ray-roundtrip-accurate",
        `screenToRay roundtrip error ${r.roundtripError}px`,
      );
    }
    if (r.shadowHasNaN !== undefined) {
      assert(!r.shadowHasNaN, "shadow-batch-finite", "createShadowBatch produced NaN instance data");
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 2: Software Rasterizer, Sprite Baking, Outlines & PNG Round-Trip
// ---------------------------------------------------------------------------

type RastAct =
  | { op: "render_shared_edge_seams"; angleIdx: number }
  | { op: "render_smooth_symmetry"; shape: "capsule" | "bevelBox" }
  | { op: "render_depth_occlusion" }
  | { op: "render_near_clip" }
  | { op: "bake_sprites_with_outline"; outline: "selout" | "#181425" }
  | { op: "png_roundtrip"; w: number; h: number; padStride: number }
  | { op: "painter_vs_depth"; withShadows: boolean };

interface RastReply {
  ok: boolean;
  error?: string;
  seamGaps?: number;
  maxMirrorDiff?: number;
  asymmetricPixels?: number;
  occlusionOk?: boolean;
  nearClipNoThrow?: boolean;
  outlineCorruptedInterior?: boolean;
  pngIssue?: string | null;
}

const rastHost = host<Record<string, never>, RastAct, RastReply, Record<string, never>>({
  open: () => ({}),
  act(_app, a): RastReply {
    try {
      const vp: Matrix = multiply(perspective(Math.PI / 3, 1, 0.5, 40), view([0, 2, 5], [0, 0, 0], [0, 1, 0]));
      const light = prepareLighting({ direction: [-0.4, 0.8, 0.4], ambient: 0.35, hemisphere: { sky: [0.8, 0.9, 1], ground: [0.3, 0.25, 0.2] } });

      if (a.op === "render_shared_edge_seams") {
        // Render a solid cube filling the center of a 32x32 frame at arbitrary yaw/pitch:
        // there should be ZERO transparent holes inside the cube's interior bounding region!
        const b = instances(box, 2);
        const yaw = a.angleIdx * 0.37;
        b.add([0, 0, 0], [2.4, 2.4, 2.4], yaw, [0.9, 0.4, 0.3], 1);
        const cam = multiply(orthographic(3, 3, 0.1, 20), view([0, 0, 6], [0, 0, 0], [0, 1, 0]));
        const { pixels } = renderMeshPixels(cam, [b], 32);
        // Check inner 16x16 square (always strictly inside the 2.4-wide cube regardless of yaw!)
        let gaps = 0;
        for (let y = 10; y < 22; y++) {
          for (let x = 10; x < 22; x++) {
            if (pixels[(y * 32 + x) * 4 + 3] < 255) gaps++;
          }
        }
        return { ok: true, seamGaps: gaps };
      }

      if (a.op === "render_smooth_symmetry") {
        // Symmetric smoothMesh (capsuleMesh or bevelBox), symmetric camera on +Z, symmetric light in YZ plane (x=0).
        // Every pixel (x, y) must match its horizontal mirror (W - 1 - x, y)!
        const m = a.shape === "capsule" ? capsuleMesh(0.4, 1.2, 12, 4) : bevelBox(0.16);
        const b = instances(m, 2);
        b.add([0, 0, 0], [1.6, 1.6, 1.6], 0, [0.9, 0.85, 0.8]);
        const symCam = multiply(orthographic(3, 3, 0.1, 20), view([0, 0, 6], [0, 0, 0], [0, 1, 0]));
        const symLight = prepareLighting({ direction: [0, 0.7, 0.7], ambient: 0.25 });
        const size = 32;
        const { pixels } = meshViewPixels([symCam], [b], size, symLight);
        let maxDiff = 0;
        let asymCount = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size / 2; x++) {
            const li = (y * size + x) * 4;
            const ri = (y * size + (size - 1 - x)) * 4;
            if (pixels[li + 3] === 255 && pixels[ri + 3] === 255) {
              const d = Math.max(
                Math.abs(pixels[li] - pixels[ri]),
                Math.abs(pixels[li + 1] - pixels[ri + 1]),
                Math.abs(pixels[li + 2] - pixels[ri + 2]),
              );
              if (d > maxDiff) maxDiff = d;
              if (d > 4) asymCount++;
            }
          }
        }
        return { ok: true, maxMirrorDiff: maxDiff, asymmetricPixels: asymCount };
      }

      if (a.op === "render_depth_occlusion") {
        // Red box at z=+1 (closer) must completely occlude blue box at z=-1 (farther) at center pixel!
        const farB = instances(box, 2);
        farB.add([0, 0, -1], [2, 2, 0.5], 0, [0.1, 0.2, 1], 1);
        const nearB = instances(box, 2);
        nearB.add([0, 0, 1], [1.5, 1.5, 0.5], 0, [1, 0.1, 0.1], 1);
        // Submit near BEFORE far to verify depth buffer (not submission order) determines visibility
        const { pixels } = meshViewPixels([vp], [nearB, farB], 32, light);
        const ci = (16 * 32 + 16) * 4;
        const occlusionOk = pixels[ci + 3] === 255 && pixels[ci] > 200 && pixels[ci + 2] < 50;
        return { ok: true, occlusionOk };
      }

      if (a.op === "render_near_clip") {
        // Giant box straddling the camera near plane & extending behind the camera!
        const b = instances(box, 2);
        b.add([0, 1.8, 4.8], [3, 3, 3], 0, [0.4, 0.8, 0.5]);
        b.add([0, 2, 6.5], [1, 1, 1], 0, [0.9, 0.2, 0.2]); // fully behind eye
        const { pixels } = meshViewPixels([vp], [b], 32, light);
        return { ok: true, nearClipNoThrow: pixels.length === 32 * 32 * 4 };
      }

      if (a.op === "bake_sprites_with_outline") {
        const b = instances(box, 2);
        b.add([0, 0, 0], [1, 1.4, 1], 0, [0.85, 0.55, 0.3]);
        const raw = bakeSpritePixels([b], { span: 3.5, frameSize: 24 });
        const before = new Uint8ClampedArray(raw.pixels);
        applySpriteOutline(raw.pixels, raw.width, raw.height, 24, a.outline);
        // Verify NO opaque interior pixel (alpha > 16) was altered by applySpriteOutline!
        let corrupted = false;
        for (let i = 0; i < before.length; i += 4) {
          if (before[i + 3] > 16) {
            if (
              raw.pixels[i] !== before[i] ||
              raw.pixels[i + 1] !== before[i + 1] ||
              raw.pixels[i + 2] !== before[i + 2] ||
              raw.pixels[i + 3] !== before[i + 3]
            ) {
              corrupted = true;
              break;
            }
          }
        }
        return { ok: true, outlineCorruptedInterior: corrupted };
      }

      if (a.op === "png_roundtrip") {
        const stride = a.w + a.padStride;
        const rgba = new Uint8ClampedArray(stride * a.h * 4);
        for (let y = 0; y < a.h; y++) {
          for (let x = 0; x < stride; x++) {
            const o = (y * stride + x) * 4;
            rgba[o] = (x * 17 + y * 31) & 255;
            rgba[o + 1] = (x * 7 + y * 53) & 255;
            rgba[o + 2] = (x * 23 + y * 11) & 255;
            rgba[o + 3] = (x + y) % 3 === 0 ? 0 : 255;
          }
        }
        const png = encodePng(a.w, a.h, rgba, stride);
        return { ok: true, pngIssue: verifyPngDecode(png, a.w, a.h, rgba, stride) };
      }

      if (a.op === "painter_vs_depth") {
        // Exercise Canvas 2D Painter's mode with large subdivided floor + shadows + alpha + additive
        const mockCtx = {
          fillStyle: "",
          globalAlpha: 1,
          globalCompositeOperation: "source-over",
          clearRect() {},
          fillRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
          fill() {},
          createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {},
        };
        const canvas = { width: 64, height: 64, getContext: () => mockCtx } as unknown as HTMLCanvasElement;
        const floor = instances(box, 2);
        floor.add([0, -0.5, 0], [20, 0.2, 20], 0, [0.4, 0.5, 0.4]);
        const hero = instances(box, 2);
        hero.add([0, 1, 0], [1, 2, 1], 0, [0.9, 0.4, 0.2]);
        const glow = instances(box, { capacity: 2, blend: "additive" });
        glow.add([0, 1.5, 0.8], [0.5, 0.5, 0.5], 0, [1, 0.9, 0.3, 0.6], 1);
        const backend = canvasMeshes(canvas, prepareLighting({ shadows: { enabled: a.withShadows } }), { depthTest: false });
        const stats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 };
        backend.draw(vp, [0.1, 0.1, 0.15, 1], [floor, hero, glow], stats, [hero]);
        backend.dispose();
        return { ok: true };
      }

      return { ok: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const softwareRasterizerTest = test<RastAct, Record<string, never>, { rast: typeof rastHost }>({
  id: "software-rasterizer-and-baking",
  maxSteps: 10,
  hosts: { rast: rastHost },
  state: () => ({}),
  choices(w): Choice<RastAct>[] {
    return [
      choice<RastAct>({ op: "render_shared_edge_seams", angleIdx: w.step }, 3),
      choice<RastAct>({ op: "render_smooth_symmetry", shape: w.step % 2 === 0 ? "capsule" : "bevelBox" }, 3),
      choice<RastAct>({ op: "render_depth_occlusion" }, 2),
      choice<RastAct>({ op: "render_near_clip" }, 2),
      choice<RastAct>({ op: "bake_sprites_with_outline", outline: w.step % 2 === 0 ? "selout" : "#181425" }, 2),
      choice<RastAct>({ op: "png_roundtrip", w: 1 + (w.step * 7) % 32, h: 1 + (w.step * 5) % 24, padStride: (w.step % 3) * 4 }, 2),
      choice<RastAct>({ op: "painter_vs_depth", withShadows: w.step % 2 === 0 }, 2),
    ];
  },
  act(w, a) {
    w.hosts.rast.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as RastReply;
    assert(!r.error, "rasterizer-no-throw", `${sent.action.op} threw: ${r.error}`);
    if (r.seamGaps !== undefined) {
      assert(
        r.seamGaps === 0,
        "solid-mesh-no-interior-seam-gaps",
        `Solid cube interior had ${r.seamGaps} transparent seam-crack pixels`,
      );
    }
    if (r.maxMirrorDiff !== undefined) {
      assert(
        r.maxMirrorDiff <= 4,
        "smooth-mesh-symmetric-shading",
        `Symmetric ${(sent.action as { shape: string }).shape} under symmetric x=0 lighting rendered asymmetrically: maxMirrorDiff=${r.maxMirrorDiff} across ${r.asymmetricPixels} pixel pairs`,
      );
    }
    if (r.occlusionOk !== undefined) {
      assert(r.occlusionOk, "depth-buffer-occlusion", "Near opaque box did not occlude far opaque box");
    }
    if (r.outlineCorruptedInterior !== undefined) {
      assert(!r.outlineCorruptedInterior, "outline-preserves-interior", "applySpriteOutline overwrote opaque interior pixels");
    }
    if (r.pngIssue !== undefined) {
      assert(!r.pngIssue, "png-roundtrip-valid", `PNG verification failed: ${r.pngIssue}`);
    }
  },
  check() {},
});

// ---------------------------------------------------------------------------
// Test 3: Sprite Sheet Drawing, Isolation, Outlines & Audit
// ---------------------------------------------------------------------------

type SheetAct =
  | { op: "rect"; col: number; x: number; y: number; w: number; h: number }
  | { op: "polygon"; col: number }
  | { op: "line"; col: number; x0: number; y0: number; x1: number; y1: number }
  | { op: "ellipse"; col: number; cx: number; cy: number; rx: number; ry: number }
  | { op: "mirrorX"; col: number }
  | { op: "outline"; col: number; mode: "4-way" | "8-way" | "selout" }
  | { op: "copyFrom"; dst: number; src: number; dx: number; dy: number }
  | { op: "blit_self"; col: number; dx: number; dy: number }
  | { op: "audit" }
  | { op: "sprite_column"; kind: "zero" | "neg" | "normal" | "huge" | "nan" | "inf" | "neg_inf" }
  | { op: "atlas_draw"; flip: boolean; useClip: boolean; height: number; anchor: number; px: number; py: number };

interface SheetReply {
  ok: boolean;
  error?: string;
  otherCellsMutated?: boolean;
  interiorCorrupted?: boolean;
  mirrorSymmetric?: boolean;
  auditFinite?: boolean;
  columnValid?: boolean;
  atlasDrawIssue?: string | null;
}

interface AtlasDrawCall {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

interface SheetApp {
  sheet: ReturnType<typeof createSpriteSheet>;
  ramp: ReturnType<typeof hueShiftRamp>;
  atlas: Awaited<ReturnType<typeof createSpriteAtlas>>;
  atlasCanvas: HTMLCanvasElement;
  atlasDrawCalls: AtlasDrawCall[];
  atlasTranslates: [number, number][];
  atlasCtx: { imageSmoothingEnabled: boolean };
}

function snapshotOtherCells(
  sheet: ReturnType<typeof createSpriteSheet>,
  excludeCol: number,
): Uint8ClampedArray {
  const { frameWidth: fw, frameHeight: fh, width: W, pixels } = sheet;
  const cols = W / fw;
  const out = new Uint8ClampedArray((cols - 1) * fw * fh * 4);
  let cursor = 0;
  for (let c = 0; c < cols; c++) {
    if (c === excludeCol) continue;
    for (let y = 0; y < fh; y++) {
      const start = (y * W + c * fw) * 4;
      out.set(pixels.subarray(start, start + fw * 4), cursor);
      cursor += fw * 4;
    }
  }
  return out;
}

const sheetHost = host<SheetApp, SheetAct, SheetReply, Record<string, never>>({
  async open() {
    const atlasDrawCalls: AtlasDrawCall[] = [];
    const atlasTranslates: [number, number][] = [];
    const atlasCtx = {
      imageSmoothingEnabled: true,
      clearRect() {},
      save() {},
      translate(tx: number, ty: number) {
        atlasTranslates.push([tx, ty]);
      },
      scale() {},
      restore() {},
      drawImage(
        _img: unknown,
        _sx: number,
        _sy: number,
        _sw: number,
        _sh: number,
        dx: number,
        dy: number,
        dw: number,
        dh: number,
      ) {
        atlasDrawCalls.push({ dx, dy, dw, dh });
      },
    };
    const atlasCanvas = {
      width: 317,
      height: 193,
      getContext: () => atlasCtx,
    } as unknown as HTMLCanvasElement;
    const atlasImage = { width: 96, height: 36 } as unknown as HTMLCanvasElement;
    const atlas = await createSpriteAtlas(atlasCanvas, {
      image: atlasImage,
      manifest: {
        src: "test-atlas.png",
        frameWidth: 24,
        frameHeight: 36,
        clips: { walk: { column: 0, frames: 4, frameMs: 100 } },
      },
    });
    return {
      sheet: createSpriteSheet(16, 16, 4, 1),
      ramp: hueShiftRamp("#c85a32"),
      atlas,
      atlasCanvas,
      atlasDrawCalls,
      atlasTranslates,
      atlasCtx,
    };
  },
  act(app, a): SheetReply {
    try {
      if (a.op === "atlas_draw") {
        app.atlasDrawCalls.length = 0;
        app.atlasTranslates.length = 0;
        app.atlas.begin(app.atlasCanvas);
        if (a.useClip) {
          app.atlas.drawClip("walk", 250, [a.px, a.py], { height: a.height, anchor: a.anchor, flip: a.flip });
        } else {
          app.atlas.draw(1, 0, [a.px, a.py], { height: a.height, anchor: a.anchor, flip: a.flip });
        }
        let issue: string | null = null;
        if (app.atlasCtx.imageSmoothingEnabled !== false) {
          issue = "begin() did not disable imageSmoothingEnabled";
        } else if (app.atlasDrawCalls.length !== 1) {
          issue = `expected 1 drawImage call, got ${app.atlasDrawCalls.length}`;
        } else {
          const { dx, dy, dw, dh } = app.atlasDrawCalls[0];
          if (!Number.isInteger(dx) || !Number.isInteger(dy) || !Number.isInteger(dw) || !Number.isInteger(dh)) {
            issue = `non-integer drawImage dest args (flip=${a.flip}): dx=${dx}, dy=${dy}, dw=${dw}, dh=${dh}`;
          } else if (dw < 1 || dh < 1) {
            issue = `non-positive drawImage dest size: dw=${dw}, dh=${dh}`;
          }
        }
        if (!issue && a.flip) {
          if (app.atlasTranslates.length !== 1) {
            issue = `expected 1 translate call for flip=true, got ${app.atlasTranslates.length}`;
          } else {
            const [tx, ty] = app.atlasTranslates[0];
            if (!Number.isInteger(tx) || !Number.isInteger(ty)) {
              issue = `non-integer translate for flip=true: tx=${tx}, ty=${ty}`;
            }
          }
        }
        return { ok: true, atlasDrawIssue: issue };
      }

      if (a.op === "audit") {
        const rep = auditSpriteSheet(app.sheet);
        const finite =
          Number.isFinite(rep.uniqueColors) &&
          Number.isFinite(rep.orphans) &&
          Number.isFinite(rep.edgeTouches) &&
          Number.isFinite(rep.fillRatio) &&
          Number.isFinite(rep.lumRange) &&
          Number.isFinite(rep.footDriftPx) &&
          Number.isFinite(rep.frameDeltaPx);
        return { ok: true, auditFinite: finite };
      }

      if (a.op === "sprite_column") {
        const ms =
          a.kind === "zero"
            ? 0
            : a.kind === "neg"
              ? -100
              : a.kind === "normal"
                ? 150
                : a.kind === "huge"
                  ? 1e12
                  : a.kind === "nan"
                    ? Number.NaN
                    : a.kind === "inf"
                      ? Number.POSITIVE_INFINITY
                      : Number.NEGATIVE_INFINITY;
        const col = spriteColumn({ column: 2, frames: 4, frameMs: 120 }, ms);
        const valid = Number.isInteger(col) && col >= 2 && col < 6;
        return { ok: true, columnValid: valid };
      }

      const targetCol = a.op === "copyFrom" ? a.dst : a.col;
      const beforeOthers = snapshotOtherCells(app.sheet, targetCol);
      const f = app.sheet.frame(targetCol, 0);

      if (a.op === "rect") {
        f.rect(a.x, a.y, a.w, a.h, app.ramp.mid);
      } else if (a.op === "polygon") {
        f.polygon([[0, 0], [16, 0], [16, 16], [8, 12], [0, 16]], app.ramp.light);
      } else if (a.op === "line") {
        f.line(a.x0, a.y0, a.x1, a.y1, app.ramp.highlight);
      } else if (a.op === "ellipse") {
        f.ellipse(a.cx, a.cy, a.rx, a.ry, app.ramp.shade);
      } else if (a.op === "mirrorX") {
        f.mirrorX();
        let sym = true;
        for (let y = 0; y < 16; y++) {
          for (let x = 0; x < 8; x++) {
            if (f.getPixel(x, y) !== f.getPixel(15 - x, y)) {
              sym = false;
              break;
            }
          }
        }
        const afterOthers = snapshotOtherCells(app.sheet, targetCol);
        return {
          ok: true,
          mirrorSymmetric: sym,
          otherCellsMutated: !beforeOthers.every((v, i) => v === afterOthers[i]),
        };
      } else if (a.op === "outline") {
        const beforeCell = new Uint8ClampedArray(16 * 16 * 4);
        for (let y = 0; y < 16; y++) {
          const s = (y * app.sheet.width + targetCol * 16) * 4;
          beforeCell.set(app.sheet.pixels.subarray(s, s + 16 * 4), y * 16 * 4);
        }
        if (a.mode === "selout") {
          outlinePixelRegion(app.sheet.pixels, app.sheet.width, targetCol * 16, 0, 16, 16, "selout", {
            palette: [app.ramp.ink, app.ramp.dark, app.ramp.shade, app.ramp.mid],
          });
        } else {
          f.outline(app.ramp.ink, a.mode);
        }
        let corrupted = false;
        for (let y = 0; y < 16; y++) {
          for (let x = 0; x < 16; x++) {
            const bi = (y * 16 + x) * 4;
            if (beforeCell[bi + 3] > 0) {
              const ai = (y * app.sheet.width + targetCol * 16 + x) * 4;
              if (
                app.sheet.pixels[ai] !== beforeCell[bi] ||
                app.sheet.pixels[ai + 1] !== beforeCell[bi + 1] ||
                app.sheet.pixels[ai + 2] !== beforeCell[bi + 2] ||
                app.sheet.pixels[ai + 3] !== beforeCell[bi + 3]
              ) {
                corrupted = true;
              }
            }
          }
        }
        const afterOthers = snapshotOtherCells(app.sheet, targetCol);
        return {
          ok: true,
          interiorCorrupted: corrupted,
          otherCellsMutated: !beforeOthers.every((v, i) => v === afterOthers[i]),
        };
      } else if (a.op === "copyFrom") {
        f.copyFrom(a.src, 0, a.dx, a.dy);
      } else if (a.op === "blit_self") {
        f.blit(app.sheet.pixels, 16, 16, a.dx, a.dy);
      }

      const afterOthers = snapshotOtherCells(app.sheet, targetCol);
      return {
        ok: true,
        otherCellsMutated: !beforeOthers.every((v, i) => v === afterOthers[i]),
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  observe: () => ({}),
});

export const spriteSheetTest = test<SheetAct, Record<string, never>, { sh: typeof sheetHost }>({
  id: "sprite-sheet-and-atlas",
  maxSteps: 14,
  hosts: { sh: sheetHost },
  state: () => ({}),
  choices(w): Choice<SheetAct>[] {
    const col = w.step % 4;
    return [
      choice<SheetAct>({ op: "rect", col, x: 2, y: 2, w: 6, h: 6 }, 2),
      choice<SheetAct>({ op: "polygon", col }, 2),
      choice<SheetAct>({ op: "line", col, x0: -20, y0: -5, x1: 40, y1: 22 }, 2),
      choice<SheetAct>({ op: "ellipse", col, cx: 8, cy: 8, rx: 4, ry: 5 }, 2),
      choice<SheetAct>({ op: "mirrorX", col }, 2),
      choice<SheetAct>({ op: "outline", col, mode: (["4-way", "8-way", "selout"] as const)[w.step % 3] }, 2),
      choice<SheetAct>({ op: "copyFrom", dst: col, src: (col + 1) % 4, dx: (w.step % 5) - 2, dy: 1 }, 2),
      choice<SheetAct>({ op: "blit_self", col, dx: 2, dy: -1 }, 1),
      choice<SheetAct>({ op: "audit" }, 2),
      choice<SheetAct>(
        { op: "sprite_column", kind: (["zero", "neg", "normal", "huge", "nan", "inf", "neg_inf"] as const)[w.step % 7] },
        2,
      ),
      choice<SheetAct>(
        {
          op: "atlas_draw",
          flip: w.step % 2 === 1,
          useClip: w.step % 3 === 0,
          height: ([0.17, 0.23, 0.31, 0.002] as const)[w.step % 4],
          anchor: ([0.9, 0.73, 0.5] as const)[w.step % 3],
          px: ((w.step * 0.13) % 0.8) - 0.4,
          py: ((w.step * 0.19) % 0.8) - 0.4,
        },
        3,
      ),
    ];
  },
  act(w, a) {
    w.hosts.sh.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as SheetReply;
    assert(!r.error, "sprite-sheet-no-throw", `${sent.action.op} threw: ${r.error}`);
    if (r.otherCellsMutated !== undefined) {
      assert(!r.otherCellsMutated, "sprite-cell-isolation", `${sent.action.op} bled pixels into another sprite cell`);
    }
    if (r.interiorCorrupted !== undefined) {
      assert(!r.interiorCorrupted, "sprite-outline-preserves-interior", "outline() overwrote opaque interior pixels");
    }
    if (r.mirrorSymmetric !== undefined) {
      assert(r.mirrorSymmetric, "sprite-mirrorX-symmetric", "mirrorX() did not produce horizontal symmetry");
    }
    if (r.auditFinite !== undefined) {
      assert(r.auditFinite, "sprite-audit-finite", "auditSpriteSheet returned non-finite metrics");
    }
    if (r.columnValid !== undefined) {
      const kind = (sent.action as { kind: string }).kind;
      assert(
        r.columnValid,
        "sprite-column-valid-index",
        `spriteColumn(${kind}) returned out-of-range/NaN column`,
      );
    }
    if (r.atlasDrawIssue !== undefined) {
      assert(!r.atlasDrawIssue, "sprite-atlas-integer-draw-coords", `SpriteAtlas draw failed: ${r.atlasDrawIssue}`);
    }
  },
  check() {},
});
