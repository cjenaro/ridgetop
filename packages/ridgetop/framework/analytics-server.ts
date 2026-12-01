import type { IncomingMessage, ServerResponse } from 'node:http'
import { Buffer } from 'node:buffer'
import { appendFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANALYTICS_SCHEMA_VERSION } from './analytics.ts'
import type { AnalyticsBatch, AnalyticsEvent, AnalyticsPrimitive } from './analytics.ts'
import type { PlatformKind } from './platform.ts'

export interface AnalyticsRequestMeta {
  readonly receivedAt: string
  readonly remoteAddress: string
  readonly userAgent?: string
  readonly origin?: string
}

export interface AnalyticsSink {
  /** Persist or forward a validated analytics batch (e.g. to SQLite, Postgres, ClickHouse, or NDJSON). */
  write(batch: AnalyticsBatch, meta: AnalyticsRequestMeta): void | Promise<void>
}

export interface NdjsonAnalyticsSinkOptions {
  /** Destination `.ndjson` file path or `file://` URL. */
  readonly filePath: string | URL
  /** Optional soft size limit in bytes; when exceeded, older content is rotated out on the next write (default `10_485_760` = 10 MiB; set `0` to disable). */
  readonly maxBytes?: number
}

export interface AnalyticsRateLimitOptions {
  readonly maxRequests: number
  readonly windowMs: number
}

export interface AnalyticsHandlerOptions {
  /** HTTP route path to handle (default `'/api/analytics'`). */
  readonly path?: string
  /** Destination sink for validated batches (DB writer, queue publisher, NDJSON file sink, etc.). */
  readonly sink: AnalyticsSink
  /** Optional CORS origin(s) for cross-origin game builds (e.g. `'*'` or `'https://mygame.com'`). */
  readonly corsOrigin?: string | readonly string[]
  /** Maximum accepted JSON payload size in bytes (default `65536`). */
  readonly maxBodyBytes?: number
  /** Maximum events accepted in a single batch (default `200`). */
  readonly maxEventsPerBatch?: number
  /** Optional allowlist of `game` identifiers accepted by this collector. */
  readonly allowedGames?: readonly string[]
  /** Per-IP sliding-window rate limit (default `60` requests per `60_000`ms). Set `false` to disable. */
  readonly rateLimit?: AnalyticsRateLimitOptions | false
  /** Optional request authorization check (e.g. API key header). Return `false` to respond `401`. */
  readonly authorize?: (req: IncomingMessage) => boolean | Promise<boolean>
}

const VALID_PLATFORMS: ReadonlySet<string> = new Set(['web', 'desktop', 'ios', 'android'])
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_GAME_LEN = 64
const MAX_ID_LEN = 64
const MAX_EVENT_NAME_LEN = 64
const MAX_PROP_KEY_LEN = 64
const MAX_PROP_STRING_LEN = 512
const MAX_PROPS_PER_EVENT = 32

function parsePlatform(value: unknown): PlatformKind {
  if (typeof value === 'string' && VALID_PLATFORMS.has(value)) {
    if (value === 'desktop' || value === 'ios' || value === 'android') return value
  }
  return 'web'
}

function validateProps(raw: unknown): Record<string, AnalyticsPrimitive> | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, AnalyticsPrimitive> = {}
  let count = 0
  for (const [rawKey, value] of Object.entries(raw)) {
    if (count >= MAX_PROPS_PER_EVENT) break
    const key = rawKey.trim()
    if (!key || key.length > MAX_PROP_KEY_LEN || UNSAFE_KEYS.has(key)) continue
    if (value === null || typeof value === 'boolean') {
      out[key] = value
      count++
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value
      count++
    } else if (typeof value === 'string') {
      out[key] = value.length > MAX_PROP_STRING_LEN ? value.slice(0, MAX_PROP_STRING_LEN) : value
      count++
    }
  }
  return count > 0 ? out : undefined
}

function validateEvent(raw: unknown): AnalyticsEvent | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const rawName = Reflect.get(raw, 'name')
  const rawTs = Reflect.get(raw, 'ts')
  const rawSeq = Reflect.get(raw, 'seq')
  if (typeof rawName !== 'string' || !rawName.trim()) return null
  if (typeof rawTs !== 'string' || !rawTs.trim()) return null
  if (typeof rawSeq !== 'number' || !Number.isFinite(rawSeq)) return null

  const name = rawName.trim().slice(0, MAX_EVENT_NAME_LEN)
  const props = validateProps(Reflect.get(raw, 'props'))
  return props ? { name, ts: rawTs.slice(0, 64), seq: Math.floor(rawSeq), props } : { name, ts: rawTs.slice(0, 64), seq: Math.floor(rawSeq) }
}

/**
 * Validate and normalize an untrusted JSON payload into a safe `AnalyticsBatch`.
 * Returns `null` if the payload is malformed or exceeds `maxEventsPerBatch`.
 */
export function validateAnalyticsBatch(
  raw: unknown,
  options: { readonly maxEventsPerBatch?: number; readonly allowedGames?: ReadonlySet<string> } = {}
): AnalyticsBatch | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const schemaVersion = Reflect.get(raw, 'schemaVersion')
  if (schemaVersion !== ANALYTICS_SCHEMA_VERSION) return null

  const rawGame = Reflect.get(raw, 'game')
  const rawSessionId = Reflect.get(raw, 'sessionId')
  const rawSentAt = Reflect.get(raw, 'sentAt')
  const rawEvents = Reflect.get(raw, 'events')
  if (typeof rawGame !== 'string' || !rawGame.trim()) return null
  if (typeof rawSessionId !== 'string' || !rawSessionId.trim()) return null
  if (typeof rawSentAt !== 'string' || !rawSentAt.trim()) return null
  if (!Array.isArray(rawEvents)) return null

  const game = rawGame.trim().slice(0, MAX_GAME_LEN)
  if (options.allowedGames && !options.allowedGames.has(game)) return null

  const maxEvents = options.maxEventsPerBatch ?? 200
  if (rawEvents.length === 0 || rawEvents.length > maxEvents) return null

  const events: AnalyticsEvent[] = []
  for (const item of rawEvents) {
    const valid = validateEvent(item)
    if (!valid) return null
    events.push(valid)
  }

  const rawVersion = Reflect.get(raw, 'version')
  const rawClientId = Reflect.get(raw, 'clientId')
  const version = typeof rawVersion === 'string' && rawVersion.trim() ? rawVersion.trim().slice(0, 32) : undefined
  const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, MAX_ID_LEN) : undefined

  return {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    game,
    ...(version ? { version } : {}),
    sessionId: rawSessionId.trim().slice(0, MAX_ID_LEN),
    ...(clientId ? { clientId } : {}),
    platform: parsePlatform(Reflect.get(raw, 'platform')),
    sentAt: rawSentAt.slice(0, 64),
    events
  }
}

/**
 * Simple zero-dependency NDJSON file sink for self-hosted analytics without a database.
 * Each batch is appended as one JSON line with server receipt metadata.
 */
export function createNdjsonAnalyticsSink(options: NdjsonAnalyticsSinkOptions): AnalyticsSink {
  const path = options.filePath instanceof URL ? fileURLToPath(options.filePath) : options.filePath
  const maxBytes = options.maxBytes === undefined ? 10 * 1024 * 1024 : Math.max(0, Math.floor(options.maxBytes))
  let writeChain = Promise.resolve()

  return {
    write(batch, meta) {
      const line = JSON.stringify({ ...batch, receivedAt: meta.receivedAt }) + '\n'
      const run = writeChain.then(async () => {
        await mkdir(dirname(path), { recursive: true })
        if (maxBytes > 0) {
          try {
            const info = await stat(path)
            if (info.size + Buffer.byteLength(line, 'utf8') > maxBytes) {
              await writeFile(path, line, 'utf8')
              return
            }
          } catch (err) {
            void err
          }
        }
        await appendFile(path, line, 'utf8')
      })
      writeChain = run.catch(() => {})
      return run
    }
  }
}

function resolveCorsHeader(
  corsOrigin: string | readonly string[] | undefined,
  requestOrigin: string | undefined
): string | null {
  if (!corsOrigin) return null
  if (typeof corsOrigin === 'string') {
    if (corsOrigin === '*') return '*'
    return requestOrigin === corsOrigin ? corsOrigin : null
  }
  if (!requestOrigin) return null
  return corsOrigin.includes(requestOrigin) ? requestOrigin : null
}

function writeResponse(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  corsHeader: string | null
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  }
  if (corsHeader) {
    headers['Access-Control-Allow-Origin'] = corsHeader
    headers['Vary'] = 'Origin'
  }
  res.writeHead(status, headers).end(JSON.stringify(body))
}

/**
 * Create an opt-in HTTP route handler for self-hosted gameplay analytics ingestion.
 * Mount it in `createGameHost({ handle })` or any Node/Bun/Deno HTTP server and pass your
 * own `sink` (database writer, queue, or `createNdjsonAnalyticsSink`).
 */
export function createAnalyticsHandler(options: AnalyticsHandlerOptions) {
  const routePath = options.path ?? '/api/analytics'
  const maxBodyBytes = Math.max(1024, Math.floor(options.maxBodyBytes ?? 65_536))
  const maxEventsPerBatch = Math.max(1, Math.floor(options.maxEventsPerBatch ?? 200))
  const allowedGames = options.allowedGames ? new Set(options.allowedGames) : undefined
  const rateLimit = options.rateLimit === false
    ? null
    : {
        maxRequests: Math.max(1, Math.floor(options.rateLimit?.maxRequests ?? 60)),
        windowMs: Math.max(1000, Math.floor(options.rateLimit?.windowMs ?? 60_000))
      }

  const hitsByIp = new Map<string, number[]>()

  function isRateLimited(ip: string, now: number): boolean {
    if (!rateLimit) return false
    const cutoff = now - rateLimit.windowMs
    const existing = hitsByIp.get(ip) ?? []
    const recent = existing.filter(ts => ts > cutoff)
    if (recent.length >= rateLimit.maxRequests) {
      hitsByIp.set(ip, recent)
      return true
    }
    recent.push(now)
    hitsByIp.set(ip, recent)
    if (hitsByIp.size > 10_000) {
      for (const [key, timestamps] of hitsByIp) {
        if (timestamps.every(ts => ts <= cutoff)) hitsByIp.delete(key)
      }
    }
    return false
  }

  return async function handleAnalytics(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string
  ): Promise<boolean> {
    if (pathname !== routePath) return false

    const rawOrigin = req.headers.origin
    const requestOrigin = typeof rawOrigin === 'string' ? rawOrigin : undefined
    const corsHeader = resolveCorsHeader(options.corsOrigin, requestOrigin)

    if (req.method === 'OPTIONS') {
      const headers: Record<string, string> = {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Analytics-Key',
        'Access-Control-Max-Age': '86400'
      }
      if (corsHeader) {
        headers['Access-Control-Allow-Origin'] = corsHeader
        headers['Vary'] = 'Origin'
      }
      res.writeHead(204, headers).end()
      return true
    }

    if (req.method !== 'POST') {
      writeResponse(res, 405, { ok: false, error: 'Method not allowed' }, corsHeader)
      return true
    }

    const remoteAddress = req.socket?.remoteAddress ?? 'unknown'
    if (isRateLimited(remoteAddress, Date.now())) {
      writeResponse(res, 429, { ok: false, error: 'Too many requests' }, corsHeader)
      return true
    }

    if (options.authorize) {
      const allowed = await options.authorize(req)
      if (!allowed) {
        writeResponse(res, 401, { ok: false, error: 'Unauthorized' }, corsHeader)
        return true
      }
    }

    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.byteLength
      if (total > maxBodyBytes) {
        writeResponse(res, 413, { ok: false, error: 'Analytics payload too large' }, corsHeader)
        return true
      }
      chunks.push(buf)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      writeResponse(res, 400, { ok: false, error: 'Invalid JSON' }, corsHeader)
      return true
    }

    const batch = validateAnalyticsBatch(parsed, { maxEventsPerBatch, allowedGames })
    if (!batch) {
      writeResponse(res, 400, { ok: false, error: 'Invalid analytics batch' }, corsHeader)
      return true
    }

    const rawUserAgent = req.headers['user-agent']
    const meta: AnalyticsRequestMeta = {
      receivedAt: new Date().toISOString(),
      remoteAddress,
      ...(typeof rawUserAgent === 'string' ? { userAgent: rawUserAgent.slice(0, 256) } : {}),
      ...(requestOrigin ? { origin: requestOrigin.slice(0, 256) } : {})
    }

    try {
      await options.sink.write(batch, meta)
    } catch {
      writeResponse(res, 500, { ok: false, error: 'Failed to store analytics batch' }, corsHeader)
      return true
    }

    writeResponse(res, 202, { ok: true, accepted: batch.events.length }, corsHeader)
    return true
  }
}
