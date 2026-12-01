import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createAnalytics, type AnalyticsStorage } from '../packages/ridgetop/framework/analytics.ts'
import { createNdjsonAnalyticsSink } from '../packages/ridgetop/framework/analytics-server.ts'
import { createAudioBank, type AudioContextLike, type GainNodeLike } from '../packages/ridgetop/framework/audio-assets.ts'
import { createGameHost } from '../packages/ridgetop/framework/host.ts'
import { BLOCKED_STUDIO_FILES, SERVER_FRAMEWORK_MODULES } from '../packages/ridgetop/framework/manifest.ts'
import { connectRoom } from '../packages/ridgetop/framework/room-client.ts'

function createMemoryStorage(): AnalyticsStorage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem(key: string) {
      return map.get(key) ?? null
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
    removeItem(key: string) {
      map.delete(key)
    }
  }
}

function createDeferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason?: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('createNdjsonAnalyticsSink recovers after a transient write failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ridgetop-ndjson-recover-'))
  const filePath = join(dir, 'events.ndjson')
  try {
    // Occupy the target path with a directory so the first write fails with EISDIR.
    await mkdir(filePath)
    const sink = createNdjsonAnalyticsSink({ filePath, maxBytes: 0 })
    const makeBatch = (seq: number) => ({
      schemaVersion: 1 as const,
      game: 'test-game',
      sessionId: 'sess_1',
      platform: 'web' as const,
      sentAt: '2026-01-01T00:00:00.000Z',
      events: [{ name: `evt_${seq}`, ts: '2026-01-01T00:00:00.000Z', seq }]
    })
    const meta = { receivedAt: '2026-01-01T00:00:00.000Z', remoteAddress: '127.0.0.1' }

    await assert.rejects(() => Promise.resolve(sink.write(makeBatch(1), meta)))

    // Clear the transient filesystem obstacle and verify subsequent writes succeed.
    await rm(filePath, { recursive: true, force: true })
    await sink.write(makeBatch(2), meta)

    const content = (await readFile(filePath, 'utf8')).trim()
    const lines = content.split('\n')
    assert.equal(lines.length, 1)
    const parsed = JSON.parse(lines[0])
    assert.equal(parsed.events[0].name, 'evt_2')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('createAnalytics does not re-queue or persist failed in-flight flush after setConsent("denied") or reset()', async () => {
  const storage = createMemoryStorage()
  const firstSend = createDeferred<boolean>()
  const analytics = createAnalytics({
    game: 'consent-test',
    storage,
    consentMode: 'opt-in',
    autoSession: false,
    flushIntervalMs: 0,
    transport: {
      send() {
        return firstSend.promise
      }
    }
  })

  try {
    analytics.setConsent('granted')
    analytics.track('level_start', { level: 1 })
    assert.equal(analytics.getQueue().length, 1)

    const flushPromise = analytics.flush()
    analytics.setConsent('denied')
    firstSend.resolve(false)
    const res = await flushPromise

    assert.equal(res.ok, false)
    assert.equal(analytics.getQueue().length, 0)
    assert.equal(storage.getItem('ridgetop:analytics:consent-test:queue'), null)

    // Also verify reset() followed by re-granting consent does not resurrect stale pre-reset events.
    const secondSend = createDeferred<boolean>()
    const storage2 = createMemoryStorage()
    const analytics2 = createAnalytics({
      game: 'reset-test',
      storage: storage2,
      consentMode: 'opt-in',
      autoSession: false,
      flushIntervalMs: 0,
      transport: {
        send() {
          return secondSend.promise
        }
      }
    })
    try {
      analytics2.setConsent('granted')
      analytics2.track('old_event')
      const flush2 = analytics2.flush()
      analytics2.reset()
      analytics2.setConsent('granted')
      secondSend.resolve(false)
      await flush2
      assert.equal(analytics2.getQueue().length, 0)
      assert.equal(storage2.getItem('ridgetop:analytics:reset-test:queue'), null)
    } finally {
      analytics2.dispose()
    }
  } finally {
    analytics.dispose()
  }
})

test('connectRoom SSE handlers ignore malformed JSON frames without throwing', () => {
  type Listener = (event: { data: string }) => void
  let activeInstance: FakeEventSource | undefined

  class FakeEventSource {
    static readonly OPEN = 1
    static readonly CLOSED = 2
    readyState = 1
    onmessage: Listener | null = null
    onerror: (() => void) | null = null
    readonly url: string
    private readonly listeners = new Map<string, Listener[]>()
    constructor(url: string) {
      this.url = url
      activeInstance = this
    }
    addEventListener(type: string, listener: Listener) {
      const list = this.listeners.get(type) ?? []
      list.push(listener)
      this.listeners.set(type, list)
    }
    emit(type: string, data: string) {
      if (type === 'message') {
        this.onmessage?.({ data })
        return
      }
      for (const fn of this.listeners.get(type) ?? []) fn({ data })
    }
    close() {
      this.readyState = 2
    }
  }

  const prevEventSource = globalThis.EventSource
  Object.defineProperty(globalThis, 'EventSource', {
    value: FakeEventSource,
    configurable: true,
    writable: true
  })

  try {
    const statuses: string[] = []
    const room = connectRoom({
      endpoint: '/rooms/test',
      transport: 'sse',
      readInput: () => ({ left: false, right: false, jump: 0 }),
      onStatus: status => { statuses.push(status) }
    })

    assert.ok(activeInstance)
    assert.doesNotThrow(() => {
      activeInstance?.emit('welcome', '{not-valid-json')
      activeInstance?.emit('message', 'truncated-snapshot')
    })

    activeInstance.emit('welcome', JSON.stringify({ id: 'p1', token: 'tok1' }))
    activeInstance.emit('message', JSON.stringify({ tick: 1, players: [{ id: 'p1', x: 5, y: 10 }] }))
    assert.equal(room.id, 'p1')
    assert.ok(statuses.includes('connected'))
    assert.equal(room.sample(0).length, 1)
    room.close()
  } finally {
    Object.defineProperty(globalThis, 'EventSource', {
      value: prevEventSource,
      configurable: true,
      writable: true
    })
  }
})

function createMockAudioContext(decodeImpl: (buf: ArrayBuffer) => Promise<AudioBuffer>) {
  const createdGains: GainNodeLike[] = []
  const destination = { connect() {} }
  const ctx: AudioContextLike = {
    state: 'running',
    currentTime: 0,
    sampleRate: 44100,
    destination,
    createGain() {
      const node: GainNodeLike = {
        gain: { value: 1 },
        connect() {},
        disconnect() {}
      }
      createdGains.push(node)
      return node
    },
    createBufferSource() {
      return {
        buffer: null,
        loop: false,
        onended: null,
        connect() {},
        disconnect() {},
        start() {},
        stop() {}
      }
    },
    decodeAudioData(arrayBuffer: ArrayBuffer) {
      return decodeImpl(arrayBuffer)
    }
  }
  return { ctx, createdGains }
}

test('createAudioBank load() does not clobber newer context pending entry on context swap', async () => {
  const oldDecode = createDeferred<AudioBuffer>()
  const newDecode = createDeferred<AudioBuffer>()
  let decodeCallsOnNew = 0

  const mockOld = createMockAudioContext(() => oldDecode.promise)
  const mockNew = createMockAudioContext(() => {
    decodeCallsOnNew++
    return newDecode.promise
  })

  let currentCtx: AudioContextLike = mockOld.ctx
  const bank = createAudioBank({ getContext: () => currentCtx })
  const dummyBytes = new Uint8Array([1, 2, 3, 4])

  // Start load on old context.
  const loadOld = bank.load('hit', dummyBytes)

  // Swap context and start load on new context while old load is still in flight.
  currentCtx = mockNew.ctx
  const loadNew1 = bank.load('hit', dummyBytes)

  // Now complete old load — it must NOT delete loadNew1 from pending.
  oldDecode.reject(new Error('old context aborted'))
  assert.equal(await loadOld, false)

  // A concurrent load on the new context must still deduplicate with loadNew1.
  const loadNew2 = bank.load('hit', dummyBytes)
  assert.equal(decodeCallsOnNew, 1)

  newDecode.resolve(JSON.parse('{"duration":1}'))
  const [ok1, ok2] = await Promise.all([loadNew1, loadNew2])
  assert.equal(ok1, true)
  assert.equal(ok2, true)
  assert.equal(decodeCallsOnNew, 1)
  bank.dispose()
})

test('createAudioBank play({ bus }) respects setMuted() and setVolume() before and during playback', async () => {
  const mock = createMockAudioContext(async () => JSON.parse('{"duration":1}'))
  const sfxBus = { connect() {} }
  const bank = createAudioBank({
    context: mock.ctx,
    buses: { sfx: sfxBus }
  })

  await bank.load('click', new Uint8Array([1, 2, 3, 4]))

  // Mute before playing on a named bus -> voice gain starts at 0.
  bank.setMuted(true)
  const handle1 = bank.play('click', { bus: 'sfx', volume: 0.8 })
  const voiceGain1 = mock.createdGains[mock.createdGains.length - 1]
  assert.equal(voiceGain1.gain.value, 0)

  // Unmuting and adjusting volume updates the active bus voice dynamically.
  bank.setVolume(0.5)
  bank.setMuted(false)
  assert.ok(Math.abs(voiceGain1.gain.value - 0.4) < 1e-9)

  // Re-muting silences the active bus voice again.
  bank.setMuted(true)
  assert.equal(voiceGain1.gain.value, 0)
  handle1.stop()

  // Default playback (routed through masterGain) must NOT double-scale masterVolume.
  bank.setMuted(false)
  bank.setVolume(0.5)
  const handle2 = bank.play('click', { volume: 0.8 })
  const voiceGain2 = mock.createdGains[mock.createdGains.length - 1]
  assert.ok(Math.abs(voiceGain2.gain.value - 0.8) < 1e-9)
  handle2.stop()

  bank.dispose()
})

test('createGameHost /__perf/log serializes concurrent POST and DELETE requests cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ridgetop-perf-log-'))
  const host = createGameHost({ root: pathToFileURL(dir + '/') })
  try {
    await new Promise<void>(resolve => host.server.listen(0, '127.0.0.1', resolve))
    const addr = host.server.address()
    assert.ok(addr && typeof addr === 'object')
    const base = `http://127.0.0.1:${addr.port}`

    // Fire 20 concurrent POSTs and verify all 20 entries are persisted without loss.
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        fetch(`${base}/__perf/log`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fps: 60, worstMs: 16 + i, seq: i })
        }).then(r => assert.equal(r.status, 200))
      )
    )

    const getRes = await fetch(`${base}/__perf/log`)
    assert.equal(getRes.status, 200)
    const body = await getRes.json()
    assert.equal(body.count, 20)

    // DELETE clears cleanly and subsequent GET sees 0 entries.
    const delRes = await fetch(`${base}/__perf/log`, { method: 'DELETE' })
    assert.equal(delRes.status, 200)
    const afterDel = await (await fetch(`${base}/__perf/log`)).json()
    assert.equal(afterDel.count, 0)
  } finally {
    await host.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('SERVER_FRAMEWORK_MODULES and BLOCKED_STUDIO_FILES include ota.js and ota-plugin.js', () => {
  assert.ok(SERVER_FRAMEWORK_MODULES.includes('ota.js'))
  assert.ok(SERVER_FRAMEWORK_MODULES.includes('ota-plugin.js'))
  assert.ok(BLOCKED_STUDIO_FILES.has('ota.js'))
  assert.ok(BLOCKED_STUDIO_FILES.has('ota-plugin.js'))
})
