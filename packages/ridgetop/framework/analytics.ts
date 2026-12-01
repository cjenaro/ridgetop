import { resolveStorage } from './platform.ts'
import type { PlatformKind, RidgetopPlatform } from './platform.ts'

export const ANALYTICS_SCHEMA_VERSION = 1

export type AnalyticsConsent = 'unset' | 'granted' | 'denied'
export type AnalyticsConsentMode = 'opt-in' | 'opt-out'
export type AnalyticsIdentityMode = 'session' | 'persistent'
export type AnalyticsPrimitive = string | number | boolean | null
export type AnalyticsProperties = Readonly<Record<string, AnalyticsPrimitive | undefined>>
export type AnalyticsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface AnalyticsEvent {
  readonly name: string
  readonly ts: string
  readonly seq: number
  readonly props?: Readonly<Record<string, AnalyticsPrimitive>>
}

export interface AnalyticsBatch {
  readonly schemaVersion: typeof ANALYTICS_SCHEMA_VERSION
  readonly game: string
  readonly version?: string
  readonly sessionId: string
  readonly clientId?: string
  readonly platform: PlatformKind
  readonly sentAt: string
  readonly events: readonly AnalyticsEvent[]
}

export interface AnalyticsTransportSendOptions {
  readonly keepalive?: boolean
}

export interface AnalyticsTransport {
  /**
   * Deliver a batch of analytics events to your backend or third-party provider.
   * Return `false` or reject to indicate a delivery failure (events are re-queued up to `maxQueueSize`).
   */
  send(batch: AnalyticsBatch, options?: AnalyticsTransportSendOptions): boolean | void | Promise<boolean | void>
}

export interface HttpAnalyticsTransportOptions {
  /** Target HTTP(S) endpoint accepting JSON POST requests of `AnalyticsBatch`. */
  readonly endpoint: string
  /** Optional custom HTTP headers (disables `navigator.sendBeacon` when non-empty). */
  readonly headers?: Readonly<Record<string, string>>
  /** Use `navigator.sendBeacon` when `keepalive` is requested and no custom headers are set (default `true`). */
  readonly useBeacon?: boolean
  /** Optional custom `fetch` implementation for testing or non-standard runtimes. */
  readonly fetchImpl?: typeof fetch
}

export interface MemoryAnalyticsTransport extends AnalyticsTransport {
  readonly batches: readonly AnalyticsBatch[]
  clear(): void
}

export interface AnalyticsFlushResult {
  readonly sent: number
  readonly remaining: number
  readonly ok: boolean
}

export interface AnalyticsOptions {
  /** Stable identifier for the game (e.g. `'lantern-grove'`). */
  readonly game: string
  /** Optional game build or release version attached to each batch. */
  readonly version?: string
  /** Optional HTTP endpoint shorthand. Ignored if `transport` is provided. */
  readonly endpoint?: string | null
  /** Optional HTTP headers used with `endpoint`. */
  readonly headers?: Readonly<Record<string, string>>
  /** Pluggable transport for sending batches to your own server, DB proxy, or third-party tool. */
  readonly transport?: AnalyticsTransport | null
  /** Whether collection requires explicit opt-in (`'opt-in'`, default) or runs until opted out (`'opt-out'`). */
  readonly consentMode?: AnalyticsConsentMode
  /** If `true`, events tracked while consent is `'unset'` are held in memory until consent is granted or denied (default `false`). */
  readonly bufferBeforeConsent?: boolean
  /** Anonymous identifier scope: `'session'` (ephemeral, default) or `'persistent'` (stored random ID). */
  readonly identity?: AnalyticsIdentityMode
  /** Storage backend for consent, optional persistent client ID, and offline queue (defaults to `resolveStorage()`). Pass `null` to disable storage. */
  readonly storage?: AnalyticsStorage | null
  /** Storage key prefix (defaults to `ridgetop:analytics:<game>`). */
  readonly storagePrefix?: string
  /** Persist queued events to storage across reloads/offline sessions when storage is available (default `true`). */
  readonly persistQueue?: boolean
  /** Optional `RidgetopPlatform` instance for platform kind and lifecycle-triggered flushes. */
  readonly platform?: RidgetopPlatform
  /** Flush automatically once the queue reaches this many events (default `20`). */
  readonly batchSize?: number
  /** Periodic flush interval in milliseconds (default `15000`; set `0` to disable timer). */
  readonly flushIntervalMs?: number
  /** Maximum events retained in the queue; oldest events are dropped when full (default `200`). */
  readonly maxQueueSize?: number
  /** Automatically emit `session_start` (once consented) and `session_end` on dispose/hide (default `true`). */
  readonly autoSession?: boolean
  /** Optional hook to inspect, redact, sample, or drop an event before it is queued. */
  readonly beforeSend?: (event: AnalyticsEvent) => AnalyticsEvent | null | false
  /** Optional clock function returning epoch milliseconds (defaults to `Date.now`). */
  readonly now?: () => number
}

export interface AnalyticsClient {
  readonly game: string
  readonly sessionId: string
  readonly clientId: string | null
  /** Current player consent state (`'unset'`, `'granted'`, or `'denied'`). */
  getConsent(): AnalyticsConsent
  /** Whether event collection and delivery are currently active. */
  isEnabled(): boolean
  /** Persist the player's consent choice. Denying immediately purges queued events and disables collection. */
  setConsent(consent: 'granted' | 'denied'): void
  /** Subscribe to consent changes. Returns an unsubscribe function. */
  onConsentChange(listener: (consent: AnalyticsConsent) => void): () => void
  /** Merge persistent properties into all subsequent events (e.g. `level`, `renderer`, `mode`). */
  setContext(props: AnalyticsProperties): void
  /** Remove one context key, or clear all context properties when omitted. */
  clearContext(key?: string): void
  /** Queue a custom gameplay event. Returns `true` if accepted. */
  track(name: string, props?: AnalyticsProperties): boolean
  /** Queue a `screen_view` event. */
  screen(name: string, props?: AnalyticsProperties): boolean
  /** Queue a `timing` event with duration in milliseconds. */
  timing(name: string, durationMs: number, props?: AnalyticsProperties): boolean
  /** Queue a sanitized `error` event. */
  error(err: unknown, props?: AnalyticsProperties): boolean
  /** Snapshot of currently queued events awaiting delivery. */
  getQueue(): readonly AnalyticsEvent[]
  /** Flush queued events through the configured transport. */
  flush(options?: AnalyticsTransportSendOptions): Promise<AnalyticsFlushResult>
  /** Clear consent, persistent anonymous ID, context, and queued events. */
  reset(): void
  /** Flush remaining events (if enabled) and detach timers/lifecycle listeners. */
  dispose(): void
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_EVENT_NAME_LEN = 64
const MAX_PROP_KEY_LEN = 64
const MAX_PROP_STRING_LEN = 512
const MAX_PROPS_PER_EVENT = 32

function randomId(prefix: string): string {
  const cryptoObj = globalThis.crypto
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `${prefix}_${cryptoObj.randomUUID().replace(/-/g, '').slice(0, 16)}`
  }
  const timePart = Date.now().toString(36)
  const randPart = Math.random().toString(36).slice(2, 10)
  return `${prefix}_${timePart}_${randPart}`
}

function sanitizeKeySegment(value: string): string {
  const cleaned = value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'game'
}

function sanitizeEventName(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return null
  return trimmed.length > MAX_EVENT_NAME_LEN ? trimmed.slice(0, MAX_EVENT_NAME_LEN) : trimmed
}

function sanitizeProperties(
  base: Readonly<Record<string, AnalyticsPrimitive>>,
  extra?: AnalyticsProperties
): Record<string, AnalyticsPrimitive> | undefined {
  const out: Record<string, AnalyticsPrimitive> = {}
  let count = 0

  const addEntry = (rawKey: string, value: AnalyticsPrimitive | undefined) => {
    if (value === undefined || count >= MAX_PROPS_PER_EVENT) return
    const key = rawKey.trim()
    if (!key || key.length > MAX_PROP_KEY_LEN || UNSAFE_KEYS.has(key)) return
    if (value === null || typeof value === 'boolean') {
      out[key] = value
      count++
      return
    }
    if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        out[key] = value
        count++
      }
      return
    }
    if (typeof value === 'string') {
      out[key] = value.length > MAX_PROP_STRING_LEN ? value.slice(0, MAX_PROP_STRING_LEN) : value
      count++
    }
  }

  for (const [k, v] of Object.entries(base)) addEntry(k, v)
  if (extra) {
    for (const [k, v] of Object.entries(extra)) addEntry(k, v)
  }
  return count > 0 ? out : undefined
}

function isStoredEvent(value: unknown): value is AnalyticsEvent {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const name = Reflect.get(value, 'name')
  const ts = Reflect.get(value, 'ts')
  const seq = Reflect.get(value, 'seq')
  if (typeof name !== 'string' || !name || typeof ts !== 'string' || typeof seq !== 'number' || !Number.isFinite(seq)) {
    return false
  }
  const props = Reflect.get(value, 'props')
  if (props !== undefined && (typeof props !== 'object' || props === null || Array.isArray(props))) {
    return false
  }
  return true
}

function safeStorageGet(storage: AnalyticsStorage | null, key: string): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function safeStorageSet(storage: AnalyticsStorage | null, key: string, value: string): void {
  if (!storage) return
  try {
    storage.setItem(key, value)
  } catch (err) {
    void err
  }
}

function safeStorageRemove(storage: AnalyticsStorage | null, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch (err) {
    void err
  }
}

/**
 * HTTP JSON transport for posting `AnalyticsBatch` payloads to any server endpoint.
 * Uses `navigator.sendBeacon` on unload/keepalive when no custom headers are present.
 */
export function createHttpAnalyticsTransport(options: HttpAnalyticsTransportOptions): AnalyticsTransport {
  const endpoint = options.endpoint
  const customHeaders = options.headers ?? {}
  const hasCustomHeaders = Object.keys(customHeaders).length > 0
  const useBeacon = options.useBeacon !== false
  const fetchFn = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined)

  return {
    async send(batch, sendOptions) {
      const payload = JSON.stringify(batch)
      if (sendOptions?.keepalive && useBeacon && !hasCustomHeaders && typeof globalThis.navigator?.sendBeacon === 'function') {
        try {
          const blob = new Blob([payload], { type: 'application/json' })
          if (globalThis.navigator.sendBeacon(endpoint, blob)) return true
        } catch (err) {
          void err
        }
      }
      if (!fetchFn) return false
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...customHeaders },
          body: payload,
          keepalive: Boolean(sendOptions?.keepalive)
        })
        return res.ok
      } catch {
        return false
      }
    }
  }
}

/**
 * In-memory transport that records delivered batches for tests or local inspection.
 */
export function createMemoryAnalyticsTransport(): MemoryAnalyticsTransport {
  const batches: AnalyticsBatch[] = []
  return {
    get batches() {
      return batches
    },
    send(batch) {
      batches.push(batch)
      return true
    },
    clear() {
      batches.length = 0
    }
  }
}

/**
 * Console transport for debugging analytics events locally without a backend.
 */
export function createConsoleAnalyticsTransport(
  logger?: (label: string, batch: AnalyticsBatch) => void
): AnalyticsTransport {
  return {
    send(batch) {
      const label = `[ridgetop:analytics] ${batch.game} (${batch.events.length} event${batch.events.length === 1 ? '' : 's'})`
      if (logger) {
        logger(label, batch)
      } else if (typeof console !== 'undefined' && typeof console.info === 'function') {
        console.info(label, batch)
      }
      return true
    }
  }
}

/**
 * Create a privacy-first, opt-in, pluggable gameplay analytics client.
 * Ridgetop does not host or phone home to any service; pass your own `endpoint` or `transport`
 * when you are ready to collect player data.
 */
export function createAnalytics(options: AnalyticsOptions): AnalyticsClient {
  const game = options.game.trim()
  if (!game) throw new Error('createAnalytics requires a non-empty `game` identifier')

  const consentMode: AnalyticsConsentMode = options.consentMode ?? 'opt-in'
  const bufferBeforeConsent = options.bufferBeforeConsent ?? false
  const identityMode: AnalyticsIdentityMode = options.identity ?? 'session'
  const storage: AnalyticsStorage | null = options.storage === undefined ? (resolveStorage() ?? null) : options.storage
  const prefix = options.storagePrefix ?? `ridgetop:analytics:${sanitizeKeySegment(game)}`
  const consentKey = `${prefix}:consent`
  const clientIdKey = `${prefix}:client-id`
  const queueKey = `${prefix}:queue`
  const persistQueue = options.persistQueue !== false && storage !== null
  const batchSize = Math.max(1, Math.min(200, Math.floor(options.batchSize ?? 20)))
  const flushIntervalMs = Math.max(0, Math.floor(options.flushIntervalMs ?? 15_000))
  const maxQueueSize = Math.max(1, Math.min(2000, Math.floor(options.maxQueueSize ?? 200)))
  const autoSession = options.autoSession !== false
  const nowFn = options.now ?? (() => Date.now())
  const platformKind: PlatformKind = options.platform?.kind ?? 'web'

  const transport: AnalyticsTransport | null = options.transport !== undefined
    ? options.transport
    : (options.endpoint ? createHttpAnalyticsTransport({ endpoint: options.endpoint, headers: options.headers }) : null)

  const sessionId = randomId('sess')
  const sessionStartedAt = nowFn()
  let seq = 0
  let disposed = false
  let sessionStartEmitted = false
  let flushing = false
  let flushPending = false
  let resetEpoch = 0
  const context: Record<string, AnalyticsPrimitive> = {}
  const consentListeners = new Set<(consent: AnalyticsConsent) => void>()

  function readStoredConsent(): AnalyticsConsent {
    const raw = safeStorageGet(storage, consentKey)
    if (raw === 'granted' || raw === 'denied') return raw
    return 'unset'
  }

  let consent: AnalyticsConsent = readStoredConsent()

  function isEnabled(): boolean {
    if (disposed) return false
    return consentMode === 'opt-out' ? consent !== 'denied' : consent === 'granted'
  }

  function resolveClientId(): string | null {
    if (identityMode !== 'persistent' || !isEnabled()) return null
    const existing = safeStorageGet(storage, clientIdKey)
    if (existing) return existing
    const created = randomId('cli')
    safeStorageSet(storage, clientIdKey, created)
    return created
  }

  let clientId: string | null = resolveClientId()

  function loadPersistedQueue(): AnalyticsEvent[] {
    if (!persistQueue || !isEnabled()) return []
    const raw = safeStorageGet(storage, queueKey)
    if (!raw) return []
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const loaded: AnalyticsEvent[] = []
      for (const item of parsed) {
        if (isStoredEvent(item)) loaded.push(item)
      }
      return loaded.length > maxQueueSize ? loaded.slice(loaded.length - maxQueueSize) : loaded
    } catch {
      return []
    }
  }

  const queue: AnalyticsEvent[] = loadPersistedQueue()
  const preConsentBuffer: AnalyticsEvent[] = []

  function saveQueue(): void {
    if (!persistQueue) return
    if (queue.length === 0) {
      safeStorageRemove(storage, queueKey)
      return
    }
    safeStorageSet(storage, queueKey, JSON.stringify(queue))
  }

  function pushToQueue(event: AnalyticsEvent): void {
    queue.push(event)
    if (queue.length > maxQueueSize) {
      queue.splice(0, queue.length - maxQueueSize)
    }
    saveQueue()
  }

  function buildEvent(name: string, props?: AnalyticsProperties): AnalyticsEvent | null {
    const safeName = sanitizeEventName(name)
    if (!safeName) return null
    const mergedProps = sanitizeProperties(context, props)
    const rawEvent: AnalyticsEvent = mergedProps
      ? { name: safeName, ts: new Date(nowFn()).toISOString(), seq: ++seq, props: mergedProps }
      : { name: safeName, ts: new Date(nowFn()).toISOString(), seq: ++seq }

    if (options.beforeSend) {
      const modified = options.beforeSend(rawEvent)
      if (!modified) return null
      return modified
    }
    return rawEvent
  }

  function emitSessionStartIfNeeded(): void {
    if (!autoSession || sessionStartEmitted || !isEnabled()) return
    sessionStartEmitted = true
    const evt = buildEvent('session_start')
    if (evt) pushToQueue(evt)
  }

  function track(name: string, props?: AnalyticsProperties): boolean {
    if (disposed) return false
    const enabled = isEnabled()
    if (!enabled) {
      if (consent === 'unset' && bufferBeforeConsent) {
        const buffered = buildEvent(name, props)
        if (!buffered) return false
        preConsentBuffer.push(buffered)
        if (preConsentBuffer.length > maxQueueSize) {
          preConsentBuffer.splice(0, preConsentBuffer.length - maxQueueSize)
        }
        return true
      }
      return false
    }

    emitSessionStartIfNeeded()
    const event = buildEvent(name, props)
    if (!event) return false
    pushToQueue(event)
    if (queue.length >= batchSize && transport) {
      void flush()
    }
    return true
  }

  async function flush(sendOptions?: AnalyticsTransportSendOptions): Promise<AnalyticsFlushResult> {
    if (!isEnabled() || queue.length === 0) {
      return { sent: 0, remaining: queue.length, ok: true }
    }
    if (!transport) {
      return { sent: 0, remaining: queue.length, ok: true }
    }
    if (flushing) {
      flushPending = true
      return { sent: 0, remaining: queue.length, ok: true }
    }

    flushing = true
    const flushEpoch = resetEpoch
    let totalSent = 0
    let ok = true

    try {
      const snapshot = queue.splice(0, batchSize)
      saveQueue()

      const batch: AnalyticsBatch = {
        schemaVersion: ANALYTICS_SCHEMA_VERSION,
        game,
        ...(options.version !== undefined ? { version: options.version } : {}),
        sessionId,
        ...(clientId ? { clientId } : {}),
        platform: platformKind,
        sentAt: new Date(nowFn()).toISOString(),
        events: snapshot
      }

      let delivered = false
      try {
        const result = await transport.send(batch, sendOptions)
        delivered = result !== false
      } catch {
        delivered = false
      }

      if (delivered) {
        totalSent = snapshot.length
      } else {
        ok = false
        if (flushEpoch === resetEpoch && isEnabled()) {
          // Re-queue failed events at the front, respecting maxQueueSize.
          const combined = [...snapshot, ...queue]
          queue.length = 0
          const start = combined.length > maxQueueSize ? combined.length - maxQueueSize : 0
          for (let i = start; i < combined.length; i++) {
            const item = combined[i]
            if (item) queue.push(item)
          }
          saveQueue()
        }
      }
    } finally {
      flushing = false
    }

    if (flushPending && ok && queue.length > 0 && isEnabled()) {
      flushPending = false
      const next = await flush(sendOptions)
      return { sent: totalSent + next.sent, remaining: next.remaining, ok: next.ok }
    }
    flushPending = false
    return { sent: totalSent, remaining: queue.length, ok }
  }

  function setConsent(nextConsent: 'granted' | 'denied'): void {
    if (disposed) return
    const prev = consent
    consent = nextConsent
    safeStorageSet(storage, consentKey, nextConsent)

    if (nextConsent === 'denied') {
      resetEpoch++
      queue.length = 0
      preConsentBuffer.length = 0
      clientId = null
      safeStorageRemove(storage, queueKey)
      safeStorageRemove(storage, clientIdKey)
    } else {
      clientId = resolveClientId()
      emitSessionStartIfNeeded()
      if (preConsentBuffer.length > 0) {
        for (const buffered of preConsentBuffer.splice(0)) {
          pushToQueue(buffered)
        }
      }
      if (queue.length >= batchSize && transport) {
        void flush()
      }
    }

    if (prev !== nextConsent) {
      for (const listener of consentListeners) {
        try {
          listener(nextConsent)
        } catch (err) {
          void err
        }
      }
    }
  }

  function reset(): void {
    resetEpoch++
    consent = 'unset'
    clientId = null
    queue.length = 0
    preConsentBuffer.length = 0
    sessionStartEmitted = false
    for (const key of Object.keys(context)) {
      delete context[key]
    }
    safeStorageRemove(storage, consentKey)
    safeStorageRemove(storage, clientIdKey)
    safeStorageRemove(storage, queueKey)
    for (const listener of consentListeners) {
      try {
        listener('unset')
      } catch (err) {
        void err
      }
    }
  }

  emitSessionStartIfNeeded()

  let intervalHandle: ReturnType<typeof setInterval> | null = null
  if (flushIntervalMs > 0) {
    intervalHandle = setInterval(() => {
      if (isEnabled() && queue.length > 0) {
        void flush()
      }
    }, flushIntervalMs)
    if (typeof intervalHandle === 'object' && intervalHandle !== null && 'unref' in intervalHandle) {
      const unref = Reflect.get(intervalHandle, 'unref')
      if (typeof unref === 'function') unref.call(intervalHandle)
    }
  }

  const cleanupFns: Array<() => void> = []

  const flushOnBackground = () => {
    if (!isEnabled()) return
    if (queue.length > 0) {
      void flush({ keepalive: true })
    }
  }

  if (options.platform) {
    const offLifecycle = options.platform.onLifecycle({
      pause() {
        flushOnBackground()
      },
      dispose() {
        flushOnBackground()
      }
    })
    cleanupFns.push(offLifecycle)
  } else {
    const doc = typeof document !== 'undefined' ? document : undefined
    const win = typeof window !== 'undefined' ? window : undefined
    if (doc && typeof doc.addEventListener === 'function') {
      const onVisibility = () => {
        if (doc.visibilityState === 'hidden') flushOnBackground()
      }
      doc.addEventListener('visibilitychange', onVisibility)
      cleanupFns.push(() => doc.removeEventListener('visibilitychange', onVisibility))
    }
    if (win && typeof win.addEventListener === 'function') {
      const onPageHide = () => flushOnBackground()
      win.addEventListener('pagehide', onPageHide)
      cleanupFns.push(() => win.removeEventListener('pagehide', onPageHide))
    }
  }

  return {
    game,
    sessionId,
    get clientId() {
      return clientId
    },
    getConsent() {
      return consent
    },
    isEnabled,
    setConsent,
    onConsentChange(listener) {
      consentListeners.add(listener)
      return () => {
        consentListeners.delete(listener)
      }
    },
    setContext(props) {
      for (const [rawKey, value] of Object.entries(props)) {
        const key = rawKey.trim()
        if (!key || key.length > MAX_PROP_KEY_LEN || UNSAFE_KEYS.has(key)) continue
        if (value === undefined) {
          delete context[key]
        } else if (typeof value === 'number') {
          if (Number.isFinite(value)) context[key] = value
        } else if (typeof value === 'string') {
          context[key] = value.length > MAX_PROP_STRING_LEN ? value.slice(0, MAX_PROP_STRING_LEN) : value
        } else {
          context[key] = value
        }
      }
    },
    clearContext(key) {
      if (key !== undefined) {
        delete context[key]
        return
      }
      for (const existing of Object.keys(context)) {
        delete context[existing]
      }
    },
    track,
    screen(name, props) {
      return track('screen_view', { ...props, screen: name })
    },
    timing(name, durationMs, props) {
      if (!Number.isFinite(durationMs)) return false
      return track('timing', { ...props, metric: name, durationMs: Math.round(durationMs * 100) / 100 })
    },
    error(err, props) {
      const errName = err instanceof Error ? err.name : 'Error'
      const errMessage = err instanceof Error ? err.message : String(err)
      return track('error', {
        ...props,
        errorName: errName.slice(0, 128),
        errorMessage: errMessage.slice(0, MAX_PROP_STRING_LEN)
      })
    },
    getQueue() {
      return queue.slice()
    },
    flush,
    reset,
    dispose() {
      if (disposed) return
      if (autoSession && isEnabled() && sessionStartEmitted) {
        const durationMs = Math.max(0, Math.round(nowFn() - sessionStartedAt))
        const evt = buildEvent('session_end', { durationMs })
        if (evt) pushToQueue(evt)
      }
      if (isEnabled() && queue.length > 0 && transport) {
        void flush({ keepalive: true })
      }
      disposed = true
      if (intervalHandle !== null) {
        clearInterval(intervalHandle)
        intervalHandle = null
      }
      for (const cleanup of cleanupFns.splice(0)) cleanup()
      consentListeners.clear()
    }
  }
}
