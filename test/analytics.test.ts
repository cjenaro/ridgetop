import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import {
  ANALYTICS_SCHEMA_VERSION,
  createAnalytics,
  createHttpAnalyticsTransport,
  createMemoryAnalyticsTransport
} from '../packages/ridgetop/framework/index.ts'
import type { AnalyticsBatch, AnalyticsStorage } from '../packages/ridgetop/framework/index.ts'
import {
  createAnalyticsHandler,
  createGameHost,
  createNdjsonAnalyticsSink,
  validateAnalyticsBatch
} from '../packages/ridgetop/framework/server.ts'

function createMemoryStorage(): AnalyticsStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem(key) { return map.get(key) ?? null },
    setItem(key, value) { map.set(key, value) },
    removeItem(key) { map.delete(key) }
  }
}

test('createAnalytics defaults to strict opt-in and sends nothing until consent is granted', async () => {
  const storage = createMemoryStorage()
  const transport = createMemoryAnalyticsTransport()
  const analytics = createAnalytics({
    game: 'beacon-run',
    version: '1.2.0',
    storage,
    transport,
    flushIntervalMs: 0
  })

  assert.equal(analytics.getConsent(), 'unset')
  assert.equal(analytics.isEnabled(), false)
  assert.equal(analytics.clientId, null)

  assert.equal(analytics.track('level_start', { level: 1 }), false)
  assert.equal(analytics.getQueue().length, 0)
  const before = await analytics.flush()
  assert.equal(before.sent, 0)
  assert.equal(transport.batches.length, 0)

  const seenConsent: string[] = []
  const off = analytics.onConsentChange(state => seenConsent.push(state))

  analytics.setConsent('granted')
  assert.equal(analytics.getConsent(), 'granted')
  assert.equal(analytics.isEnabled(), true)
  assert.deepEqual(seenConsent, ['granted'])
  assert.equal(analytics.track('level_complete', { level: 1, stars: 3 }), true)

  const after = await analytics.flush()
  assert.equal(after.ok, true)
  assert.equal(after.sent, 2) // session_start + level_complete
  assert.equal(transport.batches.length, 1)
  const batch = transport.batches[0]
  assert.equal(batch.schemaVersion, ANALYTICS_SCHEMA_VERSION)
  assert.equal(batch.game, 'beacon-run')
  assert.equal(batch.version, '1.2.0')
  assert.equal(batch.clientId, undefined)
  assert.deepEqual(batch.events.map(e => e.name), ['session_start', 'level_complete'])
  assert.deepEqual(batch.events[1].props, { level: 1, stars: 3 })

  // Denying consent purges queued events and disables future tracking
  assert.equal(analytics.track('after_flush'), true)
  assert.equal(analytics.getQueue().length, 1)
  analytics.setConsent('denied')
  assert.equal(analytics.getConsent(), 'denied')
  assert.equal(analytics.isEnabled(), false)
  assert.equal(analytics.getQueue().length, 0)
  assert.equal(analytics.track('should_drop'), false)

  off()
  analytics.dispose()
})

test('createAnalytics supports bufferBeforeConsent, opt-out mode, and persistent anonymous clientId', async () => {
  const storage = createMemoryStorage()
  const transport = createMemoryAnalyticsTransport()

  const a1 = createAnalytics({
    game: 'signal-drift',
    storage,
    transport,
    bufferBeforeConsent: true,
    identity: 'persistent',
    flushIntervalMs: 0,
    autoSession: false
  })

  // Buffered in memory before consent, not yet in queue or sent
  assert.equal(a1.track('title_viewed'), true)
  assert.equal(a1.getQueue().length, 0)
  assert.equal(a1.clientId === null, true)

  a1.setConsent('granted')
  const firstClientId = a1.clientId
  assert.ok(firstClientId !== null && firstClientId.startsWith('cli_'))
  assert.equal(a1.getQueue().length, 1)
  await a1.flush()
  assert.equal(transport.batches[0].clientId, firstClientId)
  assert.equal(transport.batches[0].events[0].name, 'title_viewed')
  a1.dispose()

  // New session reuses persisted consent and persistent anonymous clientId
  const a2 = createAnalytics({
    game: 'signal-drift',
    storage,
    transport,
    identity: 'persistent',
    flushIntervalMs: 0,
    autoSession: false
  })
  assert.equal(a2.getConsent(), 'granted')
  assert.equal(a2.clientId, firstClientId)
  a2.reset()
  assert.equal(a2.getConsent(), 'unset')
  assert.equal(a2.clientId, null)
  a2.dispose()

  // opt-out mode starts enabled until explicitly denied
  const a3 = createAnalytics({
    game: 'opt-out-game',
    storage: createMemoryStorage(),
    transport,
    consentMode: 'opt-out',
    flushIntervalMs: 0,
    autoSession: false
  })
  assert.equal(a3.isEnabled(), true)
  assert.equal(a3.track('boot'), true)
  a3.setConsent('denied')
  assert.equal(a3.isEnabled(), false)
  assert.equal(a3.getQueue().length, 0)
  a3.dispose()
})

test('createAnalytics merges context, sanitizes props, supports helpers, beforeSend, and retry re-queuing', async () => {
  const storage = createMemoryStorage()
  let shouldFail = true
  const delivered: AnalyticsBatch[] = []
  let now = 1_700_000_000_000

  const analytics = createAnalytics({
    game: 'lantern-grove',
    storage,
    consentMode: 'opt-out',
    flushIntervalMs: 0,
    now: () => now,
    beforeSend(event) {
      if (event.name === 'drop_me') return false
      return event
    },
    transport: {
      send(batch) {
        if (shouldFail) return false
        delivered.push(batch)
        return true
      }
    }
  })

  analytics.setContext({ renderer: 'webgpu', level: 'meadow', bad: Number.NaN })
  analytics.screen('gameplay')
  analytics.timing('load_level', 123.456)
  analytics.error(new TypeError('bad state'), { recoverable: true })
  assert.equal(analytics.track('drop_me'), false)

  // Failed flush re-queues events intact
  const failed = await analytics.flush()
  assert.equal(failed.ok, false)
  assert.equal(failed.sent, 0)
  assert.equal(failed.remaining, 4) // session_start + screen + timing + error

  // Next flush succeeds
  shouldFail = false
  const ok = await analytics.flush()
  assert.equal(ok.ok, true)
  assert.equal(ok.sent, 4)
  assert.equal(ok.remaining, 0)

  const events = delivered[0].events
  assert.deepEqual(events.map(e => e.name), ['session_start', 'screen_view', 'timing', 'error'])
  assert.deepEqual(events[1].props, { renderer: 'webgpu', level: 'meadow', screen: 'gameplay' })
  assert.equal(events[2].props?.metric, 'load_level')
  assert.equal(events[2].props?.durationMs, 123.46)
  assert.equal(events[3].props?.errorName, 'TypeError')
  assert.equal(events[3].props?.errorMessage, 'bad state')

  // dispose emits session_end and flushes
  now += 5000
  analytics.dispose()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(delivered.length, 2)
  assert.equal(delivered[1].events[0].name, 'session_end')
  assert.equal(delivered[1].events[0].props?.durationMs, 5000)
})

test('createAnalyticsHandler validates, rate-limits, supports CORS, and writes to pluggable sinks over HTTP', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'ridgetop-analytics-'))
  const ndjsonPath = join(tempDir, 'events.ndjson')
  const ndjsonSink = createNdjsonAnalyticsSink({ filePath: ndjsonPath })
  const receivedBatches: AnalyticsBatch[] = []

  const handler = createAnalyticsHandler({
    path: '/api/analytics',
    corsOrigin: 'https://play.example.com',
    allowedGames: ['beacon-run'],
    rateLimit: { maxRequests: 5, windowMs: 60_000 },
    authorize: req => req.headers['x-analytics-key'] === 'secret-key',
    sink: {
      async write(batch, meta) {
        receivedBatches.push(batch)
        await ndjsonSink.write(batch, meta)
      }
    }
  })

  const host = createGameHost({
    root: pathToFileURL(tempDir + '/'),
    handle: handler
  })

  await new Promise<void>(resolve => host.server.listen(0, '127.0.0.1', () => resolve()))
  const address = host.server.address()
  assert.ok(address && typeof address === 'object')
  const endpoint = `http://127.0.0.1:${address.port}/api/analytics`

  try {
    // Preflight OPTIONS with CORS
    const preflight = await fetch(endpoint, {
      method: 'OPTIONS',
      headers: { Origin: 'https://play.example.com' }
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://play.example.com')

    // Missing auth header -> 401
    const unauth = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    })
    assert.equal(unauth.status, 401)

    // Invalid batch -> 400
    const bad = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Analytics-Key': 'secret-key' },
      body: JSON.stringify({ schemaVersion: 1, game: 'wrong-game', sessionId: 's1', sentAt: new Date().toISOString(), events: [] })
    })
    assert.equal(bad.status, 400)

    // End-to-end client -> HTTP transport -> server handler -> sink
    const client = createAnalytics({
      game: 'beacon-run',
      version: '2.0.0',
      storage: null,
      flushIntervalMs: 0,
      transport: createHttpAnalyticsTransport({
        endpoint,
        headers: { 'X-Analytics-Key': 'secret-key' }
      })
    })
    client.setConsent('granted')
    client.track('jump_cleared', { distance: 14.5 })
    const result = await client.flush()
    assert.equal(result.ok, true)
    assert.equal(result.sent, 2)
    client.dispose()

    assert.equal(receivedBatches.length, 1)
    assert.equal(receivedBatches[0].game, 'beacon-run')
    assert.deepEqual(receivedBatches[0].events.map(e => e.name), ['session_start', 'jump_cleared'])

    const fileLines = (await readFile(ndjsonPath, 'utf8')).trim().split('\n')
    assert.equal(fileLines.length, 1)
    const persisted = JSON.parse(fileLines[0])
    assert.equal(persisted.game, 'beacon-run')
    assert.ok(typeof persisted.receivedAt === 'string')

    // Direct schema validator sanity check
    assert.equal(validateAnalyticsBatch({ schemaVersion: 99 }), null)
  } finally {
    await host.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})
