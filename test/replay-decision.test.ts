import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  isRidgetopTestingServer,
  loadTrace,
  parseReplayArgs,
  resolveReplayServer,
  waitForAfterScreen
} from '../tools/replay-decision.ts'
import type { HostedServer, HostedServerOptions } from '../tools/browser-driver.ts'

test('parseReplayArgs parses valid flags and defaults', () => {
  const defaults = parseReplayArgs([])
  assert.equal(defaults.session, undefined)
  assert.equal(defaults.file, undefined)
  assert.equal(defaults.untilStep, undefined)
  assert.equal(defaults.outDir, 'data/decision-replays')
  assert.equal(defaults.verifyJev, false)
  assert.equal(defaults.headed, false)

  const full = parseReplayArgs([
    '--session', 'sess-42',
    '--file', 'trace.json',
    '--until', '5',
    '--viewport', '1280x720',
    '--out', 'tmp/replays',
    '--game', '/beacon-run',
    '--verify-jev',
    '--headed'
  ])
  assert.deepEqual(full, {
    session: 'sess-42',
    file: 'trace.json',
    untilStep: 5,
    viewportRaw: '1280x720',
    outDir: 'tmp/replays',
    gameOverride: '/beacon-run',
    verifyJev: true,
    headed: true
  })
})

test('parseReplayArgs rejects invalid --until values', () => {
  for (const argv of [
    ['--until'],
    ['--until', ''],
    ['--until', 'abc'],
    ['--until', 'NaN'],
    ['--until', '0'],
    ['--until', '-3'],
    ['--until', '2.5'],
    ['--until', 'Infinity']
  ]) {
    assert.throws(() => parseReplayArgs(argv), /Invalid --until value/)
  }
})

test('loadTrace loads --session traces, applies --until, and skips malformed NDJSON lines', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ridgetop-replay-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const logPath = join(dir, 'decisions.ndjson')
  const lines = [
    JSON.stringify({ kind: 'decision', sessionId: 'sess-a', step: 1 }),
    '{not valid json at all',
    JSON.stringify({
      kind: 'outcome',
      sessionId: 'sess-a',
      game: '/crownshard',
      viewport: '1024x600',
      step: 1,
      source: 'ui',
      choice: 'ui:start',
      choiceLabel: 'Start',
      widgetId: 'start',
      widgetAction: 'press',
      beforeScreen: 'title',
      afterScreen: 'battle'
    }),
    'truncated-line',
    JSON.stringify({
      kind: 'outcome',
      sessionId: 'sess-a',
      game: '/crownshard',
      step: 2,
      source: 'adapter',
      choice: 'move_2_3',
      choiceLabel: 'Move to (2, 3)',
      beforeScreen: 'battle',
      afterScreen: 'battle'
    }),
    JSON.stringify({
      kind: 'outcome',
      sessionId: 'sess-a',
      game: '/crownshard',
      step: 3,
      source: 'adapter',
      choice: 'end_turn',
      choiceLabel: 'End Turn',
      beforeScreen: 'battle',
      afterScreen: 'enemy_turn'
    }),
    JSON.stringify({
      kind: 'outcome',
      sessionId: 'sess-b',
      game: '/beacon-run',
      step: 1,
      source: 'ui',
      choice: 'ui:play',
      choiceLabel: 'Play'
    })
  ]
  await writeFile(logPath, lines.join('\n') + '\n', 'utf8')

  const warnings: string[] = []
  t.mock.method(console, 'warn', (msg?: unknown) => {
    warnings.push(String(msg ?? ''))
  })

  const full = await loadTrace(parseReplayArgs(['--session', 'sess-a']), logPath)
  assert.equal(full.sessionId, 'sess-a')
  assert.equal(full.game, '/crownshard')
  assert.deepEqual(full.viewport, { width: 1024, height: 600 })
  assert.equal(full.steps.length, 3)
  assert.equal(full.steps[0].widgetId, 'start')
  assert.equal(full.steps[0].afterScreen, 'battle')
  assert.equal(full.steps[1].source, 'adapter')
  assert.equal(full.steps[1].choice, 'move_2_3')
  assert.equal(warnings.length, 2)

  const capped = await loadTrace(parseReplayArgs(['--session', 'sess-a', '--until', '2']), logPath)
  assert.equal(capped.steps.length, 2)
  assert.deepEqual(capped.steps.map(s => s.step), [1, 2])
})

test('loadTrace throws on nonexistent --session', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ridgetop-replay-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const logPath = join(dir, 'decisions.ndjson')
  await writeFile(
    logPath,
    JSON.stringify({ kind: 'outcome', sessionId: 'sess-only', step: 1, source: 'ui', choiceLabel: 'Play' }) + '\n',
    'utf8'
  )

  await assert.rejects(
    loadTrace(parseReplayArgs(['--session', 'does-not-exist']), logPath),
    /No recorded steps found for session "does-not-exist"/
  )
})

test('loadTrace loads --file traces and applies --until', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ridgetop-replay-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const filePath = join(dir, 'custom-trace.json')
  await writeFile(
    filePath,
    JSON.stringify({
      sessionId: 'file-sess',
      game: '/crownshard',
      viewport: { width: 900, height: 500 },
      steps: [
        { step: 1, source: 'ui', widgetId: 'play', choiceLabel: 'Play', afterScreen: 'battle' },
        { step: 2, source: 'adapter', choice: 'attack_1', choiceLabel: 'Attack' },
        { step: 3, source: 'adapter', choice: 'end_turn', choiceLabel: 'End Turn' }
      ]
    }),
    'utf8'
  )

  const full = await loadTrace(parseReplayArgs(['--file', filePath]))
  assert.equal(full.sessionId, 'file-sess')
  assert.deepEqual(full.viewport, { width: 900, height: 500 })
  assert.equal(full.steps.length, 3)

  const capped = await loadTrace(parseReplayArgs(['--file', filePath, '--until', '2']))
  assert.equal(capped.steps.length, 2)
  assert.deepEqual(capped.steps.map(s => s.step), [1, 2])
  assert.equal(capped.steps[1].choice, 'attack_1')

  const emptyPath = join(dir, 'empty-trace.json')
  await writeFile(emptyPath, JSON.stringify({ sessionId: 'empty', steps: [] }), 'utf8')
  await assert.rejects(
    loadTrace(parseReplayArgs(['--file', emptyPath])),
    /has 0 matching steps/
  )
})

test('isRidgetopTestingServer verifies HTTP 200 and JSON { ok: true } on /__testing/decision/status', async () => {
  const seenUrls: string[] = []
  const okFetch = (async (input: string | URL | Request) => {
    seenUrls.push(String(input))
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  }) as typeof fetch

  assert.equal(await isRidgetopTestingServer('http://127.0.0.1:3000/', okFetch), true)
  assert.deepEqual(seenUrls, ['http://127.0.0.1:3000/__testing/decision/status'])

  const notFoundFetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch
  assert.equal(await isRidgetopTestingServer('http://127.0.0.1:3000', notFoundFetch), false)

  const htmlFetch = (async () => new Response('<html>unrelated app</html>', { status: 200 })) as typeof fetch
  assert.equal(await isRidgetopTestingServer('http://127.0.0.1:3000', htmlFetch), false)

  const okFalseFetch = (async () => new Response(JSON.stringify({ ok: false }), { status: 200 })) as typeof fetch
  assert.equal(await isRidgetopTestingServer('http://127.0.0.1:3000', okFalseFetch), false)

  const throwingFetch = (async () => {
    throw new Error('ECONNREFUSED')
  }) as typeof fetch
  assert.equal(await isRidgetopTestingServer('http://127.0.0.1:3000', throwingFetch), false)
})

test('resolveReplayServer respects explicit RIDGETOP_URL, probes defaultOrigin, and starts managed server otherwise', async () => {
  const makeStubServer = (origin: string): HostedServer => ({
    origin,
    port: Number(new URL(origin).port || 80),
    logs: () => '',
    stop: async () => {}
  })

  // 1. Explicit existingUrl bypasses probe and attaches directly.
  const calls1: HostedServerOptions[] = []
  let probeCalled = false
  const srv1 = await resolveReplayServer({
    existingUrl: 'http://127.0.0.1:4123/',
    defaultOrigin: 'http://127.0.0.1:3000',
    fetchImpl: (async () => {
      probeCalled = true
      return new Response('', { status: 500 })
    }) as typeof fetch,
    startServer: async opts => {
      calls1.push(opts ?? {})
      return makeStubServer('http://127.0.0.1:4123')
    }
  })
  assert.equal(probeCalled, false)
  assert.equal(srv1.origin, 'http://127.0.0.1:4123')
  assert.deepEqual(calls1, [{ existingUrl: 'http://127.0.0.1:4123/' }])

  // 2. When defaultOrigin is a Ridgetop Testing Mode server, reuse it.
  const calls2: HostedServerOptions[] = []
  const srv2 = await resolveReplayServer({
    defaultOrigin: 'http://127.0.0.1:3000',
    fetchImpl: (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch,
    startServer: async opts => {
      calls2.push(opts ?? {})
      return makeStubServer('http://127.0.0.1:3000')
    }
  })
  assert.equal(srv2.origin, 'http://127.0.0.1:3000')
  assert.deepEqual(calls2, [{ existingUrl: 'http://127.0.0.1:3000' }])

  // 3. When defaultOrigin is an unrelated server (e.g. returns 404 on testing status), start managed server.
  const calls3: HostedServerOptions[] = []
  const srv3 = await resolveReplayServer({
    defaultOrigin: 'http://127.0.0.1:3000',
    fetchImpl: (async () => new Response('Not Found', { status: 404 })) as typeof fetch,
    startServer: async opts => {
      calls3.push(opts ?? {})
      return makeStubServer('http://127.0.0.1:54321')
    }
  })
  assert.equal(srv3.origin, 'http://127.0.0.1:54321')
  assert.deepEqual(calls3, [{ testing: true, tempPrefix: 'ridgetop-replay-server-' }])
})

test('waitForAfterScreen polls through animated transitions and keeps fast path when matched or not needed', async () => {
  // Fast path: immediate match after initial 160ms delay.
  {
    let clock = 0
    const sleeps: number[] = []
    let reads = 0
    const screen = await waitForAfterScreen(
      async () => {
        reads++
        return 'battle'
      },
      'battle',
      {
        actionOk: true,
        sleep: async ms => {
          sleeps.push(ms)
          clock += ms
        },
        now: () => clock
      }
    )
    assert.equal(screen, 'battle')
    assert.equal(reads, 1)
    assert.deepEqual(sleeps, [160])
  }

  // Fast path: no expectedAfterScreen defined.
  {
    let clock = 0
    const sleeps: number[] = []
    const screen = await waitForAfterScreen(
      async () => 'title',
      undefined,
      {
        actionOk: true,
        sleep: async ms => {
          sleeps.push(ms)
          clock += ms
        },
        now: () => clock
      }
    )
    assert.equal(screen, 'title')
    assert.deepEqual(sleeps, [160])
  }

  // Fast path: action already failed (actionOk === false), do not waste 1200ms polling.
  {
    let clock = 0
    const sleeps: number[] = []
    const screen = await waitForAfterScreen(
      async () => 'title',
      'battle',
      {
        actionOk: false,
        sleep: async ms => {
          sleeps.push(ms)
          clock += ms
        },
        now: () => clock
      }
    )
    assert.equal(screen, 'title')
    assert.deepEqual(sleeps, [160])
  }

  // Animated transition: screen flips from "title" to "battle" after ~320ms (initial 160ms + 2x80ms polls).
  {
    let clock = 0
    const sleeps: number[] = []
    let reads = 0
    const screen = await waitForAfterScreen(
      async () => {
        reads++
        return clock >= 320 ? 'battle' : 'title'
      },
      'battle',
      {
        actionOk: true,
        sleep: async ms => {
          sleeps.push(ms)
          clock += ms
        },
        now: () => clock
      }
    )
    assert.equal(screen, 'battle')
    assert.equal(reads, 3)
    assert.deepEqual(sleeps, [160, 80, 80])
  }

  // Timeout: screen stays "title" beyond 1200ms polling window and returns mismatch.
  {
    let clock = 0
    const sleeps: number[] = []
    const screen = await waitForAfterScreen(
      async () => 'title',
      'battle',
      {
        actionOk: true,
        sleep: async ms => {
          sleeps.push(ms)
          clock += ms
        },
        now: () => clock
      }
    )
    assert.equal(screen, 'title')
    assert.equal(sleeps[0], 160)
    assert.ok(clock >= 160 + 1200)
    assert.ok(sleeps.slice(1).every(ms => ms === 80))
  }
})
