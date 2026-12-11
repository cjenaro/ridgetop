import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  canonicalOtaSigningPayload,
  createZipBuffer,
  generateOtaSigningKeyPair,
  signOtaManifest,
  startOtaDevServer,
  verifyOtaManifestSignature,
  type OtaDevServerHandle,
  type OtaManifest,
} from "../packages/ridgetop/framework/ota.ts";

function parseZipEntries(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8);
    const compSize = zip.readUInt32LE(offset + 18);
    const uncompSize = zip.readUInt32LE(offset + 22);
    const nameLen = zip.readUInt16LE(offset + 26);
    const extraLen = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const raw = zip.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    if (data.length !== uncompSize) {
      throw new Error(`ZIP uncompressed size mismatch for ${name}: ${data.length} != ${uncompSize}`);
    }
    out.set(name, data);
    offset = dataStart + compSize;
  }
  return out;
}

type Act =
  | { op: "edit_source" }
  | { op: "rebuild"; failNext?: boolean }
  | { op: "edit_and_rebuild" }
  | { op: "unauth_rebuild" }
  | { op: "fetch_manifest" }
  | { op: "download_bundle" }
  | { op: "fetch_and_download" }
  | { op: "check_newline_injection" };

interface Reply {
  status: number;
  error?: string;
  sigValid?: boolean;
  bundleStatus?: number;
  shaMatches?: boolean;
  bytesMatch?: boolean;
  zipValid?: boolean;
  staleSourceRev?: { expected: number; observed: number };
  newlineInjectionRejected?: boolean;
}

interface Snap {
  sourceRev: number;
  hasManifest: boolean;
  lastServedRev: number;
}

interface App {
  server: OtaDevServerHandle;
  origin: string;
  pubKey: string;
  privKey: string;
  sourceRev: number;
  failNextBuild: boolean;
  lastManifest: OtaManifest | null;
  lastServedRev: number;
}

const otaHost = host<App, Act, Reply, Snap>({
  async open() {
    const keys = generateOtaSigningKeyPair();
    const app: App = {
      server: null as unknown as OtaDevServerHandle,
      origin: "",
      pubKey: keys.publicKeyBase64,
      privKey: keys.privateKeyPem,
      sourceRev: 1,
      failNextBuild: false,
      lastManifest: null,
      lastServedRev: 1,
    };

    const server = await startOtaDevServer({
      port: 0,
      host: "127.0.0.1",
      channel: "local",
      baseVersion: "1.0.0",
      rebuildToken: "secret-token-123",
      async buildBundle(version) {
        const revAtStart = app.sourceRev;
        // Yield across async boundary so concurrent rebuild / fetch requests overlap!
        await new Promise((r) => setTimeout(r, 8));
        if (app.failNextBuild) {
          app.failNextBuild = false;
          throw new Error("Simulated build failure");
        }
        const zipData = createZipBuffer([
          { path: "index.html", data: Buffer.from(`<html>rev=${revAtStart}</html>`, "utf8") },
          { path: "rev.json", data: Buffer.from(JSON.stringify({ rev: revAtStart }), "utf8") },
        ]);
        const sha256 = createHash("sha256").update(zipData).digest("hex");
        const base: OtaManifest = {
          schemaVersion: 1,
          appId: "com.ridgetop.test",
          channel: "local",
          version,
          minNativeVersion: "1.0.0",
          bundleUrl: "./bundle.zip",
          sha256,
          bytes: zipData.length,
          createdAt: "2026-01-01T00:00:00.000Z",
        };
        const manifest: OtaManifest = {
          ...base,
          signature: signOtaManifest(base, keys.privateKeyPem),
        };
        return { manifest, zipData };
      },
    });

    app.server = server;
    app.origin = `http://127.0.0.1:${server.port}`;
    return app;
  },
  async act(app, a): Promise<Reply> {
    try {
      if (a.op === "edit_source") {
        app.sourceRev += 1;
        return { status: 200 };
      }

      if (a.op === "unauth_rebuild") {
        const res = await fetch(`${app.origin}/rebuild`, {
          method: "POST",
          headers: { Authorization: "Bearer wrong-token" },
        });
        return { status: res.status };
      }

      if (a.op === "rebuild" || a.op === "edit_and_rebuild") {
        if (a.op === "edit_and_rebuild") {
          // Simulate a rapid second edit arriving while an earlier rebuild is in-flight
          await new Promise((r) => setTimeout(r, 2));
          app.sourceRev += 1;
        }
        if (a.op === "rebuild" && a.failNext) app.failNextBuild = true;
        const revBefore = app.sourceRev;
        const res = await fetch(`${app.origin}/rebuild`, {
          method: "POST",
          headers: { Authorization: "Bearer secret-token-123" },
        });
        if (res.status === 200) {
          const manifest = (await res.json()) as OtaManifest;
          const sigValid = Boolean(
            manifest.signature && verifyOtaManifestSignature(manifest, manifest.signature, app.pubKey),
          );
          const url = new URL(manifest.bundleUrl, `${app.origin}/local/manifest.json`);
          const bRes = await fetch(url);
          if (bRes.status === 200) {
            const buf = Buffer.from(await bRes.arrayBuffer());
            const entries = parseZipEntries(buf);
            const revJson = JSON.parse(entries.get("rev.json")!.toString("utf8")) as { rev: number };
            app.lastServedRev = revJson.rev;
            const isFail = a.op === "rebuild" && a.failNext;
            if (!isFail && revJson.rev < revBefore) {
              return {
                status: 200,
                sigValid,
                staleSourceRev: { expected: revBefore, observed: revJson.rev },
              };
            }
          }
          return { status: 200, sigValid };
        }
        return { status: res.status };
      }

      if (a.op === "fetch_manifest") {
        const res = await fetch(`${app.origin}/local/manifest.json`);
        if (res.status !== 200) return { status: res.status };
        const manifest = (await res.json()) as OtaManifest;
        app.lastManifest = manifest;
        const sigValid = Boolean(
          manifest.signature && verifyOtaManifestSignature(manifest, manifest.signature, app.pubKey),
        );
        return { status: 200, sigValid };
      }

      if (a.op === "download_bundle") {
        if (!app.lastManifest) return { status: 0 };
        const m = app.lastManifest;
        const url = new URL(m.bundleUrl, `${app.origin}/local/manifest.json`);
        const res = await fetch(url);
        if (res.status !== 200) {
          return { status: 200, bundleStatus: res.status };
        }
        const buf = Buffer.from(await res.arrayBuffer());
        const sha = createHash("sha256").update(buf).digest("hex");
        let zipValid = false;
        try {
          const entries = parseZipEntries(buf);
          zipValid = entries.has("index.html") && entries.has("rev.json");
        } catch {
          zipValid = false;
        }
        return {
          status: 200,
          bundleStatus: 200,
          shaMatches: sha === m.sha256,
          bytesMatch: buf.length === m.bytes,
          zipValid,
        };
      }

      if (a.op === "fetch_and_download") {
        const mRes = await fetch(`${app.origin}/local/manifest.json`);
        if (mRes.status !== 200) return { status: mRes.status };
        const m = (await mRes.json()) as OtaManifest;
        const sigValid = Boolean(m.signature && verifyOtaManifestSignature(m, m.signature, app.pubKey));
        // Small delay simulating mobile client parsing manifest before downloading bundle
        await new Promise((r) => setTimeout(r, 12));
        const url = new URL(m.bundleUrl, `${app.origin}/local/manifest.json`);
        const bRes = await fetch(url);
        if (bRes.status !== 200) {
          return { status: 200, sigValid, bundleStatus: bRes.status };
        }
        const buf = Buffer.from(await bRes.arrayBuffer());
        const sha = createHash("sha256").update(buf).digest("hex");
        return {
          status: 200,
          sigValid,
          bundleStatus: 200,
          shaMatches: sha === m.sha256,
          bytesMatch: buf.length === m.bytes,
          zipValid: parseZipEntries(buf).has("index.html"),
        };
      }

      if (a.op === "check_newline_injection") {
        const base = {
          appId: "com.ridgetop.test",
          channel: "local" as const,
          version: "1.0.0",
          minNativeVersion: "1.0.0",
          sha256: "a".repeat(64),
        };
        const validSig = signOtaManifest(base, app.privKey);
        const poisoned = [
          { ...base, appId: "com.ridgetop.test\nlocal" },
          { ...base, version: "1.0.0\n2.0.0" },
          { ...base, minNativeVersion: "1.0.0\r\n" },
          { ...base, sha256: "a".repeat(63) + "\n" },
          { ...base, version: "1.0.0\0evil" },
        ];
        let allRejected = true;
        for (const candidate of poisoned) {
          let payloadThrewRange = false;
          try {
            canonicalOtaSigningPayload(candidate);
          } catch (err) {
            payloadThrewRange = err instanceof RangeError;
          }
          let signThrewRange = false;
          try {
            signOtaManifest(candidate, app.privKey);
          } catch (err) {
            signThrewRange = err instanceof RangeError;
          }
          const verifyResult = verifyOtaManifestSignature(candidate, validSig, app.pubKey);
          if (!payloadThrewRange || !signThrewRange || verifyResult !== false) {
            allRejected = false;
            break;
          }
        }
        return { status: 200, newlineInjectionRejected: allRejected };
      }

      return { status: 400 };
    } catch (err) {
      return {
        status: 500,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  observe(app): Snap {
    return {
      sourceRev: app.sourceRev,
      hasManifest: app.lastManifest !== null,
      lastServedRev: app.lastServedRev,
    };
  },
  async close(app) {
    await app.server.close();
  },
});

export default test<Act, Record<string, never>, { ota: typeof otaHost }>({
  id: "ota-dev-server",
  maxSteps: 10,
  concurrency: 2,
  hosts: { ota: otaHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.ota;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "edit_source" }, 2),
      choice<Act>({ op: "rebuild" }, 3),
      choice<Act>({ op: "edit_and_rebuild" }, 3),
      choice<Act>({ op: "rebuild", failNext: true }),
      choice<Act>({ op: "unauth_rebuild" }),
      choice<Act>({ op: "fetch_manifest" }, 2),
      choice<Act>({ op: "fetch_and_download" }, 3),
      choice<Act>({ op: "check_newline_injection" }, 2),
    ];
    if (s.hasManifest) {
      list.push(choice<Act>({ op: "download_bundle" }, 2));
    }
    return list;
  },
  act(w, a) {
    w.hosts.ota.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    if (sent.action.op === "unauth_rebuild") {
      expect(r.status, "unauth-rebuild-401").toEqual(401);
    }
    if (r.sigValid !== undefined) {
      assert(r.sigValid === true, "manifest-signature-valid", "served manifest failed Ed25519 signature verification");
    }
    if (sent.action.op === "fetch_and_download" && r.bundleStatus !== undefined) {
      expect(r.bundleStatus, "in-flight-bundle-download-succeeds").toEqual(200);
      assert(r.shaMatches === true, "bundle-sha-matches-manifest", "downloaded bundle sha256 != manifest.sha256");
      assert(r.bytesMatch === true, "bundle-bytes-match-manifest", "downloaded bundle size != manifest.bytes");
      assert(r.zipValid === true, "bundle-zip-valid", "downloaded bundle failed ZIP integrity check");
    }
    if (sent.action.op === "check_newline_injection") {
      assert(
        r.newlineInjectionRejected === true,
        "signing-rejects-newline-injection",
        "canonicalOtaSigningPayload/signOtaManifest/verifyOtaManifestSignature failed to reject control characters or newlines",
      );
    }
    if (r.staleSourceRev) {
      assert(
        false,
        "rebuild-includes-latest-edits",
        `POST /rebuild returned stale rev ${r.staleSourceRev.observed} < ${r.staleSourceRev.expected} because an older in-flight rebuild was coalesced without re-running`,
      );
    }
  },
  check() {},
});
