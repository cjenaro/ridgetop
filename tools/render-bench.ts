/**
 * Renderer benchmark runner: drives `/benchmark` on desktop Chrome (hardware GPU) or on Android
 * Chrome inside an emulator/device over adb + DevTools, runs a fixed case matrix several times,
 * and writes median results to `benchmarks/render/<label>-<target>.json`.
 *
 *   pnpm rt bench --target desktop --headless --label baseline
 *   pnpm rt bench --target android --serial emulator-5554 --label baseline
 *   pnpm rt bench --target android --label after --compare benchmarks/render/baseline-android-emulator-5554.json
 */
import { Buffer } from 'node:buffer'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { isRecord, openTab, startHostedServer, type ChromiumPage } from './browser-driver.ts'

type Backend = 'webgpu' | 'webgl2' | 'canvas'
type BenchWorkload =
  | 'static' | 'dynamic' | 'shadows' | 'shadows-static' | 'state-churn'
  | 'backdrop' | 'post' | 'game' | 'crownshard' | 'crownshard-diorama'

interface BenchCase {
  id: string
  workload: BenchWorkload
  count: number
  pacing: 'raf' | 'unthrottled' | 'sync'
  size?: 'fixed' | 'fill'
  dpr?: number | 'device'
  stress?: number
  backends: readonly Backend[]
  /** Primary metric used for the comparison table. */
  metric: 'cpuMedianMs' | 'gpuSyncMedianMs' | 'gpuSyncPerPassMedianMs' | 'cpuPerPassMedianMs' | 'frameP95Ms'
}

const GPU: readonly Backend[] = ['webgpu', 'webgl2']
const ALL: readonly Backend[] = ['webgpu', 'webgl2', 'canvas']

const MATRICES: Record<string, readonly BenchCase[]> = {
  full: [
    { id: 'static-4096-cpu', workload: 'static', count: 4096, pacing: 'unthrottled', stress: 8, backends: GPU, metric: 'cpuPerPassMedianMs' },
    { id: 'dynamic-4096-cpu', workload: 'dynamic', count: 4096, pacing: 'unthrottled', stress: 8, backends: GPU, metric: 'cpuPerPassMedianMs' },
    { id: 'churn-1024-cpu', workload: 'state-churn', count: 1024, pacing: 'unthrottled', stress: 4, backends: GPU, metric: 'cpuPerPassMedianMs' },
    { id: 'shadows-1024-gpu', workload: 'shadows', count: 1024, pacing: 'sync', stress: 4, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-gpu', workload: 'game', count: 1024, pacing: 'sync', stress: 4, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-fill', workload: 'game', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 'device', backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-fill-dpr2', workload: 'game', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 2, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-raf-fill', workload: 'game', count: 1024, pacing: 'raf', size: 'fill', dpr: 'device', backends: GPU, metric: 'frameP95Ms' },
    { id: 'canvas-static-1024', workload: 'static', count: 1024, pacing: 'unthrottled', backends: ['canvas'], metric: 'cpuMedianMs' },
    { id: 'canvas-game-256', workload: 'game', count: 256, pacing: 'sync', backends: ['canvas'], metric: 'gpuSyncMedianMs' }
  ],
  crownshard: [
    { id: 'cs-battle-cpu', workload: 'crownshard', count: 1024, pacing: 'unthrottled', stress: 4, backends: GPU, metric: 'cpuPerPassMedianMs' },
    { id: 'cs-battle-gpu', workload: 'crownshard', count: 1024, pacing: 'sync', stress: 4, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'cs-battle-fill', workload: 'crownshard', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 'device', backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'cs-diorama-gpu', workload: 'crownshard-diorama', count: 1024, pacing: 'sync', stress: 4, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'cs-diorama-fill', workload: 'crownshard-diorama', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 'device', backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-fill', workload: 'game', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 'device', backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'canvas-cs-battle', workload: 'crownshard', count: 144, pacing: 'sync', backends: ['canvas'], metric: 'gpuSyncMedianMs' }
  ],
  quick: [
    { id: 'static-4096-cpu', workload: 'static', count: 4096, pacing: 'unthrottled', stress: 8, backends: GPU, metric: 'cpuPerPassMedianMs' },
    { id: 'game-1024-gpu', workload: 'game', count: 1024, pacing: 'sync', stress: 4, backends: GPU, metric: 'gpuSyncPerPassMedianMs' },
    { id: 'game-1024-fill', workload: 'game', count: 1024, pacing: 'sync', stress: 4, size: 'fill', dpr: 'device', backends: GPU, metric: 'gpuSyncPerPassMedianMs' }
  ],
  smoke: [
    { id: 'game-144', workload: 'game', count: 144, pacing: 'sync', stress: 4, backends: ALL, metric: 'gpuSyncPerPassMedianMs' }
  ]
}

interface CaseResult {
  id: string
  backend: Backend
  metric: string
  value: number | null
  runs: number[]
  record: Record<string, unknown> | null
  error?: string
}

const BOOL_FLAGS = new Set(['headless', 'shots', 'help'])

function parseArgs(argv: readonly string[]) {
  const out: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') { out.help = 'true'; continue }
    if (!arg.startsWith('--')) continue
    const [key, val] = arg.slice(2).split('=', 2)
    if (val !== undefined) out[key] = val
    else if (BOOL_FLAGS.has(key)) out[key] = 'true'
    else if (argv[i + 1] && !argv[i + 1].startsWith('-')) out[key] = argv[++i]
    else out[key] = 'true'
  }
  return out
}

function printHelp() {
  console.log(`Usage: pnpm rt bench [options]
  --target <desktop|android>   Target browser host (default: desktop)
  --headless                   Launch desktop Chrome with --headless=new
  --serial <adb-serial>        Android device/emulator serial (auto-detected if omitted)
  --matrix <full|crownshard|quick|smoke>  Benchmark matrix (default: full)
  --only <id1,id2,...>         Filter matrix cases by id
  --backends <webgpu,webgl2,canvas>  Filter backends
  --repeat <n>                 Measured runs per case (default: 3)
  --duration <ms>              Measurement window per run after 1s warmup (default: 3000)
  --extra <query>              Extra /benchmark query params, e.g. "msaa=0&drop=shadows"
  --shots                      Capture deterministic visual parity PNGs into benchmarks/render/shots/
  --label <name>               Output prefix in benchmarks/render/<label>-<target>.json (default: run)
  --compare <json-path>        Print before/after percentage deltas against a baseline JSON
  --ab-framework <dir>         Interleaved ABBA counterbalanced A/B run serving 'before' /framework/*.js from <dir>`)
}

async function startBeforeFrameworkProxy(beforeDir: string, upstreamOrigin: string): Promise<{ origin: string; port: number; stop(): Promise<void> }> {
  const rootDir = resolve(beforeDir)
  const port = await freePort()
  const srv = createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname.startsWith('/framework/') && url.pathname.endsWith('.js')) {
        const file = basename(url.pathname)
        const body = await readFile(join(rootDir, file))
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(body)
        return
      }
      const up = await fetch(upstreamOrigin + (req.url ?? '/'))
      const buf = Buffer.from(await up.arrayBuffer())
      const ct = up.headers.get('content-type') ?? 'application/octet-stream'
      res.writeHead(up.status, { 'Content-Type': ct, 'Cache-Control': 'no-store' })
      res.end(buf)
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(err instanceof Error ? err.message : String(err))
    }
  })
  await new Promise<void>((resolveListen, rejectListen) => {
    srv.once('error', rejectListen)
    srv.listen(port, '127.0.0.1', () => resolveListen())
  })
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    stop: () => new Promise<void>(r => srv.close(() => r()))
  }
}

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

async function terminateProcess(child: ChildProcess, graceMs = 3000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  const killer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }, graceMs)
  try {
    await exited
  } finally {
    clearTimeout(killer)
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return NaN
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

interface BenchTarget {
  name: string
  origin: string
  stop(): Promise<void>
}

async function launchDesktopChrome(serverOrigin: string, headless: boolean): Promise<BenchTarget> {
  const bin = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium']
    .find(p => p && existsSync(p))
  if (!bin) throw new Error('Chrome not found; set CHROME_PATH')
  const port = await freePort()
  const profile = await mkdtemp(join(tmpdir(), 'ridgetop-render-bench-'))
  const chromeArgs = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU',
    '--use-angle=vulkan', '--window-size=1280,800', '--mute-audio'
  ]
  if (headless) chromeArgs.unshift('--headless=new')
  chromeArgs.push('about:blank')
  const child = spawn(bin, chromeArgs, { stdio: ['ignore', 'ignore', 'ignore'] })
  const stop = async () => {
    await terminateProcess(child)
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
  const debug = `http://127.0.0.1:${port}`
  let ready = false
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(debug + '/json/version')).ok } catch { /* not ready */ }
    if (!ready) await wait(100)
  }
  if (!ready) {
    await stop()
    throw new Error('Desktop Chrome DevTools endpoint did not start')
  }
  process.env.CHROMIUM_DEBUG = debug
  return { name: headless ? 'desktop-headless' : 'desktop', origin: serverOrigin, stop }
}

function adb(serial: string, ...args: string[]): string {
  return execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' }).trim()
}

async function launchAndroidChrome(serial: string, serverPort: number, extraReversePort?: number): Promise<BenchTarget> {
  const devPort = await freePort()
  const stop = async () => {
    try { adb(serial, 'forward', '--remove', `tcp:${devPort}`) } catch { /* ignore */ }
    try { adb(serial, 'reverse', '--remove', `tcp:${serverPort}`) } catch { /* ignore */ }
    if (extraReversePort) {
      try { adb(serial, 'reverse', '--remove', `tcp:${extraReversePort}`) } catch { /* ignore */ }
    }
    try { adb(serial, 'shell', 'am', 'clear-debug-app') } catch { /* ignore */ }
    try { adb(serial, 'shell', 'rm', '-f', '/data/local/tmp/chrome-command-line') } catch { /* ignore */ }
    try { adb(serial, 'shell', 'svc', 'power', 'stayon', 'false') } catch { /* ignore */ }
  }
  try {
    adb(serial, 'shell', 'svc', 'power', 'stayon', 'true')
    adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
    adb(serial, 'shell', 'wm', 'dismiss-keyguard')
    adb(serial, 'shell', 'echo "_ --disable-fre --no-default-browser-check --no-first-run --enable-unsafe-webgpu --ignore-gpu-blocklist" > /data/local/tmp/chrome-command-line')
    adb(serial, 'shell', 'am', 'set-debug-app', '--persistent', 'com.android.chrome')
    adb(serial, 'reverse', `tcp:${serverPort}`, `tcp:${serverPort}`)
    if (extraReversePort) adb(serial, 'reverse', `tcp:${extraReversePort}`, `tcp:${extraReversePort}`)
    adb(serial, 'shell', 'am', 'force-stop', 'com.android.chrome')
    adb(serial, 'shell', 'am', 'start', '-n', 'com.android.chrome/com.google.android.apps.chrome.Main', '-d', 'about:blank')
    adb(serial, 'forward', `tcp:${devPort}`, 'localabstract:chrome_devtools_remote')
    const debug = `http://127.0.0.1:${devPort}`
    let ready = false
    for (let i = 0; i < 100 && !ready; i++) {
      try { ready = (await fetch(debug + '/json/version')).ok } catch { /* not ready */ }
      if (!ready) await wait(200)
    }
    if (!ready) throw new Error('Android Chrome DevTools socket did not come up')
    process.env.CHROMIUM_DEBUG = debug
    return { name: `android-${serial}`, origin: `http://127.0.0.1:${serverPort}`, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

async function runCase(
  page: ChromiumPage,
  origin: string,
  benchCase: BenchCase,
  backend: Backend,
  durationMs: number,
  extra: string,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const dpr = benchCase.dpr === 'device' ? Number(await page.evaluate('devicePixelRatio')) || 1 : (benchCase.dpr ?? 1)
  const qs = new URLSearchParams({
    backend, count: String(benchCase.count), workload: benchCase.workload, pacing: benchCase.pacing,
    stress: String(benchCase.stress ?? 1), size: benchCase.size ?? 'fixed', dpr: String(Math.min(4, dpr)),
    duration: String(durationMs), autorun: '1'
  })
  for (const [k, v] of new URLSearchParams(extra)) qs.set(k, v)
  await page.navigate(`${origin}/benchmark?${qs}`)
  const deadline = Date.now() + durationMs + 60_000
  while (Date.now() < deadline && !signal.aborted) {
    await wait(250)
    if (signal.aborted) break
    const state = await page.evaluate('({ r: window.__ridgetopBenchmark ?? null, e: window.__ridgetopBenchmarkError ?? null })').catch(() => null)
    if (!isRecord(state)) continue
    if (typeof state.e === 'string' && state.e) throw new Error(state.e)
    if (isRecord(state.r)) return state.r
  }
  throw new Error(`Timed out: ${benchCase.id} ${backend}`)
}

function fmt(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—'
  return val !== 0 && Math.abs(val) < 1 ? val.toFixed(3) : val.toFixed(2)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help === 'true') {
    printHelp()
    return
  }
  const targetKind = args.target ?? 'desktop'
  const matrixName = args.matrix ?? 'full'
  const matrix = MATRICES[matrixName]
  if (!matrix) throw new Error(`Unknown matrix ${matrixName}; use ${Object.keys(MATRICES).join(', ')}`)
  const repeats = Math.max(1, Number(args.repeat ?? 3))
  const durationMs = Math.max(500, Number(args.duration ?? 3000))
  const label = args.label ?? 'run'
  const only = args.only ? new Set(args.only.split(',')) : null
  const backendsFilter = args.backends ? new Set(args.backends.split(',')) : null
  const headless = args.headless === 'true'
  const wantShots = args.shots === 'true'

  const server = await startHostedServer({ existingUrl: process.env.RIDGETOP_URL, stdioStderr: 'pipe' })
  const abProxy = args['ab-framework'] ? await startBeforeFrameworkProxy(args['ab-framework'], server.origin) : null
  let activeTarget: BenchTarget | null = null
  const results: CaseResult[] = []
  const abBeforeResults: CaseResult[] = []
  let env: Record<string, unknown> = {}

  const spawnTarget = async (serial?: string): Promise<BenchTarget> =>
    targetKind === 'android'
      ? launchAndroidChrome(String(serial), server.port, abProxy?.port)
      : launchDesktopChrome(server.origin, headless)

  const onSignal = () => {
    void activeTarget?.stop().finally(() => abProxy?.stop()).finally(() => server.stop()).finally(() => process.exit(130))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    let serial: string | undefined
    if (targetKind === 'android') {
      serial = args.serial ?? execFileSync('adb', ['devices'], { encoding: 'utf8' })
        .split('\n').slice(1).find(l => l.endsWith('\tdevice'))?.split('\t')[0]
      if (!serial) throw new Error('No adb device found')
      env = {
        serial,
        model: adb(serial, 'shell', 'getprop', 'ro.product.model'),
        sdk: adb(serial, 'shell', 'getprop', 'ro.build.version.sdk'),
        egl: adb(serial, 'shell', 'getprop', 'ro.hardware.egl'),
        screen: adb(serial, 'shell', 'wm', 'size')
      }
    }
    activeTarget = await spawnTarget(serial)
    let page = await openTab('about:blank')
    try {
      await page.navigate(`${activeTarget.origin}/benchmark`)
      await wait(1500)
      const info = await page.evaluate(`(async () => {
        const c = document.createElement('canvas'); const gl = c.getContext('webgl2');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        let gpu = null; try { const a = await navigator.gpu?.requestAdapter(); gpu = a ? (a.info?.vendor + ' ' + a.info?.architecture + ' ' + (a.info?.description || '')) : null } catch {}
        return { ua: navigator.userAgent, dpr: devicePixelRatio, viewport: innerWidth + 'x' + innerHeight,
          webgl: gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null,
          maxSamples: gl ? gl.getParameter(gl.MAX_SAMPLES) : null, webgpu: gpu, hidden: document.hidden }
      })()`)
      env = { ...env, ...(isRecord(info) ? info : {}) }
      console.log(`target=${activeTarget.name} matrix=${matrixName} repeat=${repeats} duration=${durationMs}ms`)
      console.log(JSON.stringify(env))
      for (const benchCase of matrix) {
        if (only && !only.has(benchCase.id)) continue
        for (const backend of benchCase.backends) {
          if (backendsFilter && !backendsFilter.has(backend)) continue
          const runs: number[] = []
          const beforeRuns: number[] = []
          let last: Record<string, unknown> | null = null
          let lastBefore: Record<string, unknown> | null = null
          let error: string | undefined
          let beforeError: string | undefined
          for (let runIdx = 0; runIdx < repeats; runIdx++) {
            const legs: readonly ('before' | 'after')[] = abProxy
              ? (runIdx % 2 === 0 ? ['before', 'after'] : ['after', 'before'])
              : ['after']
            for (const leg of legs) {
              const legOrigin = leg === 'before' && abProxy ? abProxy.origin : activeTarget.origin
              const abort = new AbortController()
              const watchdogMs = durationMs + 35_000
              let timer: ReturnType<typeof setTimeout> | undefined
              try {
                const rec = await Promise.race([
                  runCase(page, legOrigin, benchCase, backend, durationMs, args.extra ?? '', abort.signal),
                  new Promise<never>((_, reject) => {
                    timer = setTimeout(() => {
                      abort.abort()
                      reject(new Error('watchdog timeout'))
                    }, watchdogMs)
                  })
                ])
                const metricVal = rec[benchCase.metric]
                if (leg === 'before') {
                  lastBefore = rec
                  if (typeof metricVal === 'number') beforeRuns.push(metricVal)
                } else {
                  last = rec
                  if (typeof metricVal === 'number') runs.push(metricVal)
                }
              } catch (err) {
                abort.abort()
                if (err instanceof Error && (err.message === 'watchdog timeout' || err.message.includes('Timed out'))) {
                  await page.close().catch(() => {})
                  await activeTarget.stop().catch(() => {})
                  activeTarget = await spawnTarget(serial)
                  page = await openTab('about:blank')
                }
                const msg = err instanceof Error ? err.message : String(err)
                if (leg === 'before') beforeError = msg
                else error = msg
              } finally {
                clearTimeout(timer)
              }
            }
            if (error && (!abProxy || beforeError)) break
          }
          const value = runs.length ? Number(median(runs).toFixed(3)) : null
          results.push({ id: benchCase.id, backend, metric: benchCase.metric, value, runs, record: last, error })
          if (abProxy) {
            const bVal = beforeRuns.length ? Number(median(beforeRuns).toFixed(3)) : null
            abBeforeResults.push({ id: benchCase.id, backend, metric: benchCase.metric, value: bVal, runs: beforeRuns, record: lastBefore, error: beforeError })
            const delta = bVal && value !== null ? `${(((value - bVal) / bVal) * 100).toFixed(1)}%` : '—'
            console.log(`${benchCase.id.padEnd(20)} ${backend.padEnd(7)} before=${fmt(bVal)} [${beforeRuns.map(fmt).join(', ')}] -> after=${fmt(value)} [${runs.map(fmt).join(', ')}] (${delta})${beforeError ? ' beforeErr=' + beforeError : ''}${error ? ' afterErr=' + error : ''}`)
          } else {
            const extra = last ? ` draws=${last.drawCalls} tris=${last.triangles} ${last.width}x${last.height} cpu=${fmt(Number(last.cpuMedianMs))} frameP95=${fmt(Number(last.frameP95Ms))}` : ''
            console.log(`${benchCase.id.padEnd(20)} ${backend.padEnd(7)} ${benchCase.metric}=${fmt(value)} runs=[${runs.map(fmt).join(', ')}]${extra}${error ? ' ERROR ' + error : ''}`)
          }
        }
      }
      if (wantShots) {
        const shotDir = new URL('../benchmarks/render/shots/', import.meta.url)
        await mkdir(shotDir, { recursive: true })
        const shotCase: BenchCase = {
          id: 'shot',
          workload: matrixName === 'crownshard' ? 'crownshard' : 'game',
          count: 256,
          pacing: 'raf',
          size: targetKind === 'android' ? 'fill' : 'fixed',
          dpr: targetKind === 'android' ? 'device' : 1,
          backends: ALL,
          metric: 'frameP95Ms'
        }
        for (const backend of ALL) {
          if (backendsFilter && !backendsFilter.has(backend)) continue
          const abort = new AbortController()
          try {
            await runCase(page, activeTarget.origin, shotCase, backend, 500, `hold=1&drop=anim${args.extra ? '&' + args.extra : ''}`, abort.signal)
            await wait(300)
            const rect = await page.evaluate(`(() => { const r = document.querySelector('#viewport canvas').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height } })()`)
            if (!isRecord(rect)) throw new Error('canvas not found')
            const png = targetKind === 'android'
              ? await page.capturePngBase64()
              : await page.capturePngBase64({ clip: { ...rect, scale: 1 }, captureBeyondViewport: true })
            const file = new URL(`${label}-${activeTarget.name}-${backend}.png`, shotDir)
            await writeFile(file, Buffer.from(png, 'base64'))
            console.log(`shot ${backend} -> ${file.pathname}`)
          } catch (err) {
            abort.abort()
            console.log(`shot ${backend} failed: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }
    } finally {
      await page.close().catch(() => {})
    }
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    await activeTarget?.stop()
    await abProxy?.stop()
    await server.stop()
  }

  if (results.length > 0) {
    const outDir = new URL('../benchmarks/render/', import.meta.url)
    await mkdir(outDir, { recursive: true })
    const outFile = new URL(`${label}-${activeTarget?.name ?? targetKind}.json`, outDir)
    const payload = abProxy
      ? { label, target: activeTarget?.name, matrix: matrixName, repeats, durationMs, mode: 'interleaved-abba', date: new Date().toISOString(), env, before: abBeforeResults, results }
      : { label, target: activeTarget?.name, matrix: matrixName, repeats, durationMs, date: new Date().toISOString(), env, results }
    await writeFile(outFile, JSON.stringify(payload, null, 2) + '\n')
    console.log(`wrote ${outFile.pathname}`)
  }

  if (abProxy && abBeforeResults.length > 0) {
    console.log(`\n${'case'.padEnd(20)} ${'backend'.padEnd(7)} ${'metric'.padEnd(22)} ${'before'.padStart(8)} ${'after'.padStart(8)} ${'delta'.padStart(8)}`)
    for (let i = 0; i < results.length; i++) {
      const res = results[i]
      const bRes = abBeforeResults[i]
      const delta = bRes.value && res.value !== null ? `${(((res.value - bRes.value) / bRes.value) * 100).toFixed(1)}%` : '—'
      console.log(`${res.id.padEnd(20)} ${res.backend.padEnd(7)} ${res.metric.padEnd(22)} ${fmt(bRes.value).padStart(8)} ${fmt(res.value).padStart(8)} ${delta.padStart(8)}`)
    }
  } else if (args.compare) {
    const base: unknown = JSON.parse(await readFile(args.compare, 'utf8'))
    const baseResults = isRecord(base) && Array.isArray(base.results) ? base.results : []
    console.log(`\n${'case'.padEnd(20)} ${'backend'.padEnd(7)} ${'metric'.padEnd(20)} ${'before'.padStart(8)} ${'after'.padStart(8)} ${'delta'.padStart(8)}`)
    for (const res of results) {
      const baseEntry = baseResults.find((item: unknown) => isRecord(item) && item.id === res.id && item.backend === res.backend)
      const baseVal = isRecord(baseEntry) && typeof baseEntry.value === 'number' ? baseEntry.value : null
      const delta = baseVal && res.value !== null ? `${(((res.value - baseVal) / baseVal) * 100).toFixed(1)}%` : '—'
      console.log(`${res.id.padEnd(20)} ${res.backend.padEnd(7)} ${res.metric.padEnd(20)} ${fmt(baseVal).padStart(8)} ${fmt(res.value).padStart(8)} ${delta.padStart(8)}`)
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
