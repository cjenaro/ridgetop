import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createArcadeDriver, createCircuit, STEP } from '../packages/ridgetop/framework/index.ts'
import { boxNode, column, createUiTheme, overlay, resolveLayout, row, spacerNode } from '../packages/ridgetop/framework/ui.ts'
import { ROUTE } from '../examples/beacon-run/game/campaign.ts'
import { courses } from '../examples/beacon-run/game/level.ts'
import { createPlayer, stepPlayer } from '../examples/beacon-run/game/simulation.ts'
import { createRace, standings, stepRace } from '../examples/signal-drift/racing/race.ts'
import { circuits } from '../examples/signal-drift/racing/track.ts'
import ts from 'typescript'
import { courseRoute } from '../tools/course-route.ts'
import { analyzeModule, containsOwnThis, findBoxedVars, safeIdent, switchHasOuterContinue } from '../packages/ridgetop/tools/gd-analysis.ts'
import { createEmitContext, emitExpr, emitModuleGd } from '../packages/ridgetop/tools/gd-emit.ts'
import { compileTsProjectToGodot, compileTsToGd, renderRtGd } from '../packages/ridgetop/tools/ts-to-gd.ts'

const execFileAsync = promisify(execFile)
const repoRoot = fileURLToPath(new URL('../', import.meta.url))

let cachedGodotPromise: Promise<string | null> | undefined

function findGodot(): Promise<string | null> {
  if (!cachedGodotPromise) {
    cachedGodotPromise = (async () => {
      const candidates = [
        process.env.RIDGETOP_GODOT,
        '/home/jenaro/Applications/Godot_v4.7.2-stable_linux.x86_64',
        'godot',
        'godot4'
      ].filter(Boolean) as string[]
      for (const bin of candidates) {
        try {
          if (bin.startsWith('/')) await access(bin)
          await execFileAsync(bin, ['--version'], { timeout: 5000 })
          return bin
        } catch {}
      }
      return null
    })()
  }
  return cachedGodotPromise
}

async function runGodotHarness(godot: string, projectDir: string, scriptSource: string) {
  await writeFile(join(projectDir, 'project.godot'), 'config_version=5\n\n[application]\nconfig/name="RidgetopParity"\n')
  await writeFile(join(projectDir, 'verify.gd'), scriptSource)
  const { stdout, stderr } = await execFileAsync(
    godot,
    ['--headless', '--quit', '--path', projectDir, '--script', 'res://verify.gd'],
    { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }
  )
  const line = stdout.split('\n').find(l => l.startsWith('PARITY_JSON:'))
  assert.ok(line, `Godot harness failed to emit PARITY_JSON.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`)
  return JSON.parse(line.slice('PARITY_JSON:'.length))
}

test.describe('ts-to-gd', { concurrency: true }, () => {
test('TS -> GDScript compiler compiles real Beacon Run simulation and matches Node across all 6 course replays in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-beacon-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const beaconRoot = join(repoRoot, 'examples', 'beacon-run')
  const compiled = await compileTsProjectToGodot({
    entries: [join(beaconRoot, 'game', 'simulation.ts')],
    rootDir: beaconRoot,
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  assert.ok(compiled.files.some(f => f.endsWith('framework/platformer.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('game/level.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('game/simulation.gd')))

  const godot = await findGodot()
  if (!godot) return

  // Build reference Node traces & expected final states for all 6 courses!
  const traces: Record<string, { actions: readonly { left: boolean; right: boolean; jump: number; frames: number }[] }> = {}
  const expected: Record<string, Record<string, unknown>> = {}
  for (const id of ROUTE) {
    const course = courses[id]
    const { actions } = courseRoute(course, { collectSignal: true })
    traces[id] = { actions }
    const player = createPlayer('solo', 0, course)
    for (const action of actions) {
      for (let f = 0; f < action.frames; f++) stepPlayer(player, action, STEP, course)
    }
    expected[id] = {
      finished: player.finished,
      crystals: player.crystals,
      signal: player.signal,
      falls: player.falls,
      checkpoint: player.checkpoint,
      ticks: player.ticks,
      x: player.x,
      y: player.y
    }
  }
  await writeFile(join(projectDir, 'traces.json'), JSON.stringify(traces))

  const gdResults = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar sim = RT.mod("res://scripts/compiled/game/simulation.gd")
\tvar lvl = RT.mod("res://scripts/compiled/game/level.gd")
\tvar traces: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://traces.json"))
\tvar out: Dictionary = {}
\tfor id in traces.keys():
\t\tvar course = lvl.courses[id]
\t\tvar player = sim.createPlayer("solo", 0, course)
\t\tfor action in traces[id]["actions"]:
\t\t\tfor f in range(int(action["frames"])):
\t\t\t\tsim.stepPlayer(player, action, 1.0 / 60.0, course)
\t\tout[id] = {
\t\t\t"finished": player["finished"],
\t\t\t"crystals": int(player["crystals"]),
\t\t\t"signal": player["signal"],
\t\t\t"falls": int(player["falls"]),
\t\t\t"checkpoint": player["checkpoint"],
\t\t\t"ticks": int(player["ticks"]),
\t\t\t"x": float(player["x"]),
\t\t\t"y": float(player["y"])
\t\t}
\tprint("PARITY_JSON:" + JSON.stringify(out))
\tRT.clear_modules()
\tquit()
`)

  for (const id of ROUTE) {
    const exp = expected[id]
    const got = gdResults[id]
    assert.equal(got.finished, exp.finished, `${id} finished`)
    assert.equal(got.crystals, exp.crystals, `${id} crystals`)
    assert.equal(got.signal, exp.signal, `${id} signal`)
    assert.equal(got.falls, exp.falls, `${id} falls`)
    assert.equal(got.checkpoint, exp.checkpoint, `${id} checkpoint`)
    assert.equal(got.ticks, exp.ticks, `${id} ticks`)
    assert.ok(Math.abs(got.x - Number(exp.x)) < 0.01, `${id} x parity (${got.x} vs ${exp.x})`)
    assert.ok(Math.abs(got.y - Number(exp.y)) < 0.01, `${id} y parity (${got.y} vs ${exp.y})`)
  }
})

test('TS -> GDScript compiler compiles real Signal Drift vehicle + circuit math and matches Node in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-vehicle-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  await compileTsProjectToGodot({
    entries: [join(repoRoot, 'packages', 'ridgetop', 'framework', 'vehicle.ts')],
    rootDir: repoRoot,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  const godot = await findGodot()
  if (!godot) return

  const drive = createArcadeDriver({ acceleration: 22, maxSpeed: 26, turnRate: 2.6, grip: 6.4 })
  const body = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 }
  for (let i = 0; i < 180; i++) {
    drive(body, { throttle: i < 140 ? 1 : -0.4, steer: i > 40 && i < 120 ? 0.8 : -0.3, drift: i > 60 && i < 100 }, STEP, i > 100 ? 0.7 : 1)
  }
  const circuit = createCircuit([[-10, -10], [10, -10], [10, 10], [-10, 10]], 6)
  const sample = circuit.sample(0.37)
  const near = circuit.nearest(4.2, -7.5)

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar veh = RT.mod("res://scripts/compiled/framework/vehicle.gd")
\tvar drive: Callable = veh.createArcadeDriver({ "acceleration": 22.0, "maxSpeed": 26.0, "turnRate": 2.6, "grip": 6.4 })
\tvar body := { "x": 0.0, "z": 0.0, "yaw": 0.0, "vx": 0.0, "vz": 0.0 }
\tfor i in range(180):
\t\tdrive.call(body, { "throttle": 1.0 if i < 140 else -0.4, "steer": 0.8 if (i > 40 and i < 120) else -0.3, "drift": i > 60 and i < 100 }, 1.0 / 60.0, 0.7 if i > 100 else 1.0)
\tvar circuit = veh.createCircuit([[-10.0, -10.0], [10.0, -10.0], [10.0, 10.0], [-10.0, 10.0]], 6)
\tvar sample = circuit["sample"].call(0.37)
\tvar near = circuit["nearest"].call(4.2, -7.5)
\tprint("PARITY_JSON:" + JSON.stringify({ "body": body, "sample": sample, "near": near }))
\tRT.clear_modules()
\tquit()
`)

  for (const key of ['x', 'z', 'yaw', 'vx', 'vz'] as const) {
    assert.ok(Math.abs(gd.body[key] - body[key]) < 0.005, `vehicle.${key}: ${gd.body[key]} vs ${body[key]}`)
  }
  assert.ok(Math.abs(gd.sample.x - sample.x) < 0.001)
  assert.ok(Math.abs(gd.sample.z - sample.z) < 0.001)
  assert.ok(Math.abs(gd.near.distance - near.distance) < 0.001)
  assert.ok(Math.abs(gd.near.progress - near.progress) < 0.001)
})

test('TS -> GDScript compiler compiles Ridgetop UI module (ridgetop/ui) & layout solver and matches Node in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-ui-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  await compileTsProjectToGodot({
    entries: [
      join(repoRoot, 'packages', 'ridgetop', 'framework', 'ui.ts')
    ],
    rootDir: repoRoot,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  const godot = await findGodot()
  if (!godot) return

  const tree = overlay({ id: 'root', style: { anchor: 'fill' } }, [
    row({ id: 'bar', style: { anchor: 'top', width: 400, height: 50, inset: 10, gap: 10, padding: 5, respectSafeArea: true } }, [
      boxNode({ id: 'left', style: { width: 80, height: 40 } }),
      spacerNode(1),
      boxNode({ id: 'right', style: { width: 100, height: 40 } })
    ]),
    column({ id: 'modal', style: { anchor: 'center', width: 200, padding: 12, gap: 8 } }, [
      boxNode({ id: 'btn-a', style: { height: 40 } }),
      boxNode({ id: 'btn-b', style: { height: 40 } })
    ])
  ])
  const expectedRects = Object.fromEntries(resolveLayout(tree, { width: 800, height: 600 }, { top: 20, right: 16, bottom: 24, left: 16 }))
  const expectedTheme = createUiTheme({ accent: '#efac62' })

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar ui = RT.mod("res://scripts/compiled/framework/ui.gd")
\tvar theme = ui.createUiTheme.call({ "accent": "#efac62" })
\tvar tree = ui.overlay.call({ "id": "root", "style": { "anchor": "fill" } }, [
\t\tui.row.call({ "id": "bar", "style": { "anchor": "top", "width": 400, "height": 50, "inset": 10, "gap": 10, "padding": 5, "respectSafeArea": true } }, [
\t\t\tui.boxNode.call({ "id": "left", "style": { "width": 80, "height": 40 } }),
\t\t\tui.spacerNode.call(1),
\t\t\tui.boxNode.call({ "id": "right", "style": { "width": 100, "height": 40 } })
\t\t]),
\t\tui.column.call({ "id": "modal", "style": { "anchor": "center", "width": 200, "padding": 12, "gap": 8 } }, [
\t\t\tui.boxNode.call({ "id": "btn-a", "style": { "height": 40 } }),
\t\t\tui.boxNode.call({ "id": "btn-b", "style": { "height": 40 } })
\t\t])
\t])
\tvar rects = ui.resolveLayout.call(tree, { "width": 800, "height": 600 }, { "top": 20, "right": 16, "bottom": 24, "left": 16 })
\tprint("PARITY_JSON:" + JSON.stringify({
\t\t"accent": theme["accent"],
\t\t"bevel": theme["bevel"],
\t\t"rects": rects["__store"]
\t}))
\tRT.clear_modules()
\tquit()
`)

  assert.equal(gd.accent, expectedTheme.accent)
  assert.equal(gd.bevel, expectedTheme.bevel)
  for (const id of ['bar', 'left', 'right', 'modal', 'btn-a', 'btn-b']) {
    assert.deepEqual(gd.rects[id], expectedRects[id], `layout rect parity for ${id}`)
  }
})

test('TS -> GDScript compiler compiles the full Signal Drift race engine (racing/race.ts) and matches Node in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-race-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const driftRoot = join(repoRoot, 'examples', 'signal-drift')
  const compiled = await compileTsProjectToGodot({
    entries: [join(driftRoot, 'racing', 'race.ts')],
    rootDir: driftRoot,
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  assert.ok(compiled.files.some(f => f.endsWith('racing/race.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('racing/track.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('racing/progression.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('framework/vehicle.gd')))

  const godot = await findGodot()
  if (!godot) return

  const race = createRace(circuits[0])
  for (let i = 0; i < 300; i++) {
    stepRace(race, {
      throttle: 1,
      steer: Math.sin(i * 0.04) * 0.65,
      drift: i > 80 && i < 140,
      pulse: i === 60 || i === 180,
      snare: i === 120
    }, STEP)
  }
  const order = standings(race).map(d => d.name)

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar race_mod = RT.mod("res://scripts/compiled/racing/race.gd")
\tvar track_mod = RT.mod("res://scripts/compiled/racing/track.gd")
\tvar race = race_mod.createRace(track_mod.circuits[0])
\tfor i in range(300):
\t\trace_mod.stepRace(race, {
\t\t\t"throttle": 1.0,
\t\t\t"steer": sin(float(i) * 0.04) * 0.65,
\t\t\t"drift": i > 80 and i < 140,
\t\t\t"pulse": i == 60 or i == 180,
\t\t\t"snare": i == 120
\t\t}, 1.0 / 60.0)
\tvar ord: Array = []
\tfor d in race_mod.standings(race):
\t\tord.append(d["name"])
\tvar drivers_out: Array = []
\tfor d in race["drivers"]:
\t\tdrivers_out.append({
\t\t\t"name": d["name"], "x": d["x"], "z": d["z"], "yaw": d["yaw"],
\t\t\t"lap": d["lap"], "gate": d["gate"], "shield": d["shield"],
\t\t\t"pulses": d["pulses"], "snares": d["snares"]
\t\t})
\tprint("PARITY_JSON:" + JSON.stringify({ "order": ord, "drivers": drivers_out, "elapsed": race["elapsed"] }))
\tRT.clear_modules()
\tquit()
`)

  assert.deepEqual(gd.order, order)
  assert.ok(Math.abs(gd.elapsed - race.elapsed) < 0.001)
  for (let i = 0; i < 4; i++) {
    const exp = race.drivers[i]
    const got = gd.drivers[i]
    assert.equal(got.name, exp.name)
    assert.equal(got.lap, exp.lap, `driver ${exp.name} lap`)
    assert.equal(got.gate, exp.gate, `driver ${exp.name} gate`)
    assert.equal(got.pulses, exp.pulses, `driver ${exp.name} pulses`)
    assert.equal(got.snares, exp.snares, `driver ${exp.name} snares`)
    assert.equal(got.shield, exp.shield, `driver ${exp.name} shield`)
    assert.ok(Math.abs(got.x - exp.x) < 0.02, `driver ${exp.name} x (${got.x} vs ${exp.x})`)
    assert.ok(Math.abs(got.z - exp.z) < 0.02, `driver ${exp.name} z (${got.z} vs ${exp.z})`)
  }
})

test('TS -> GDScript compiler handles progression partial saves, export * barrels, closures, switch fallthrough, and JS semantics in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-semantics-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const edgeTs = join(projectDir, 'edge.ts')
  await writeFile(edgeTs, `
export function testAll() {
  // 1. Prefix/postfix ++/--, concise arrow mutation, comma for-loop
  let i = 0, sum = 0
  const before = i++
  const after = ++i
  ;[10, 20, 30].forEach(v => sum += v)
  let steps = 0
  for (let a = 0, b = 4; a < b; a++, b--) steps++

  // 2. Short-circuit single evaluation
  let calls = 0
  const bump = (v: unknown) => { calls++; return v }
  const orVal = bump(7) || bump(99)
  const andVal = bump(0) && bump(99)
  const nullVal = bump(0) ?? bump(99)

  // 3. Reference identity vs deep equality
  const o1 = { a: 1 }, o2 = { a: 1 }
  const sameRef = o1 === o1
  const diffRef = o1 === o2

  // 4. Plain .size/.length, numeric keys, string indexing, Map/Set
  const sized = { size: 42, length: 99, 0: 'zero' }
  const m = new Map([['k', 7]])
  const mapEntries = m.entries()
  const s = new Set([3, 4])
  let setSum = 0
  s.forEach(v => setSum += v)

  // 5. Switch grouped fallthrough, non-final default, nested break inside loop
  const swOut: number[] = []
  for (let k = 0; k < 4; k++) {
    switch (k) {
      case 0:
      case 1:
        if (k === 0) break
        swOut.push(10 + k)
        break
      default:
        swOut.push(99)
        break
      case 2:
        swOut.push(20)
        break
    }
  }

  // 6. Outer-mutated closure + recursive local function
  let x = 1
  const getX = () => x
  x = 5
  function fact(n: number): number { return n <= 1 ? 1 : n * fact(n - 1) }

  // 7. Math, spread, push, reduce arity, for..in, do..while
  const arr = [1, 2]
  const pushLen = arr.push()
  const pushLen2 = arr.push(3)
  const red = arr.reduce((acc, v, idx) => acc + v * (idx + 1), 0)
  const spreadMax = Math.max(...arr)
  const roundNegHalf = Math.round(-0.5)
  const maxNan = Number.isNaN(Math.max(NaN, 1))
  const intNull = Number.isInteger(null)
  const keys: string[] = []
  for (const key in { p: 1, q: 2 }) keys.push(key)
  let doCount = 0
  do { doCount++ } while (doCount < 3)

  return {
    before, after, i, sum, steps, calls, orVal, andVal, nullVal,
    sameRef, diffRef, sizeProp: sized.size, lenProp: sized.length, numKey: sized[0],
    strChar: 'abc'[1], mapEntries, setSum, swOut, outerClosure: getX(), fact5: fact(5),
    pushLen, pushLen2, red, spreadMax, roundNegHalf, maxNan, intNull, keys, doCount,
    tmpl: \`v=\${Math.floor(3.9)}\`
  }
}
`)

  await compileTsProjectToGodot({
    entries: [join(repoRoot, 'examples', 'signal-drift', 'racing', 'progression.ts')],
    rootDir: join(repoRoot, 'examples', 'signal-drift'),
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  await compileTsProjectToGodot({
    entries: [join(repoRoot, 'examples', 'starter', 'game.ts')],
    rootDir: join(repoRoot, 'examples'),
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  await compileTsProjectToGodot({
    entries: [edgeTs],
    rootDir: projectDir,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  const godot = await findGodot()
  if (!godot) return

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar prog = RT.mod("res://scripts/compiled/racing/progression.gd")
\tvar partial_save = JSON.stringify({ "credits": 120, "build": { "motor": 1, "tires": 0, "armor": 0, "capacitor": 0 }, "records": { "copper": { "place": 2, "seconds": 41.5 } } })
\tvar loaded = prog.loadChampionship({ "getItem": func(_k): return partial_save })
\tvar starter_game = RT.mod("res://scripts/compiled/starter/game.gd")
\tvar edge = RT.mod("res://scripts/compiled/edge.gd")
\tvar res = edge.testAll()
\tprint("PARITY_JSON:" + JSON.stringify({
\t\t"credits": loaded["credits"],
\t\t"copperPlace": loaded["records"]["copper"]["place"],
\t\t"hasBrine": loaded["records"].has("brine"),
\t\t"starterTitle": starter_game.game["title"],
\t\t"flowerParts": starter_game.models["flower"]["parts"].size(),
\t\t"edge": res
\t}))
\tRT.clear_modules()
\tquit()
`)

  assert.equal(gd.credits, 120)
  assert.equal(gd.copperPlace, 2)
  assert.equal(gd.hasBrine, false)
  assert.equal(gd.starterTitle, 'Lantern Grove')
  assert.ok(gd.flowerParts >= 2)
  const e = gd.edge
  assert.equal(e.before, 0)
  assert.equal(e.after, 2)
  assert.equal(e.i, 2)
  assert.equal(e.sum, 60)
  assert.equal(e.steps, 2)
  assert.equal(e.calls, 3, 'LHS of ||, &&, ?? must each be evaluated once')
  assert.equal(e.orVal, 7)
  assert.equal(e.andVal, 0)
  assert.equal(e.nullVal, 0)
  assert.equal(e.sameRef, true)
  assert.equal(e.diffRef, false)
  assert.equal(e.sizeProp, 42)
  assert.equal(e.lenProp, 99)
  assert.equal(e.numKey, 'zero')
  assert.equal(e.strChar, 'b')
  assert.deepEqual(e.mapEntries, [['k', 7]])
  assert.equal(e.setSum, 7)
  assert.deepEqual(e.swOut, [11, 20, 99])
  assert.equal(e.outerClosure, 5)
  assert.equal(e.fact5, 120)
  assert.equal(e.pushLen, 2)
  assert.equal(e.pushLen2, 3)
  assert.equal(e.red, 14)
  assert.equal(e.spreadMax, 3)
  assert.equal(e.roundNegHalf, 0)
  assert.equal(e.maxNan, true)
  assert.equal(e.intNull, false)
  assert.deepEqual(e.keys, ['p', 'q'])
  assert.equal(e.doCount, 3)
  assert.equal(e.tmpl, 'v=3')
})

test('TS -> GDScript compiler handles this-bound methods, rest/spread, optional builtins, logical assign, switch continue, do-continue, delete, finally, and safe ints in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-edge2-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const edge2Ts = join(projectDir, 'edge2.ts')
  await writeFile(edge2Ts, `
const secret = 42
export { secret as aliasedSecret }

function restSum(first: number, ...rest: number[]) {
  let total = first
  for (const n of rest) total += n
  return [total, rest.length]
}

export function testEdge2() {
  // 1. ?.length ?? fallback (null returns null, not 0)
  const missing: number[] | null = null
  const lenFallback = (missing as number[] | null)?.length ?? 77

  // 2. Object literal method using this
  const objThis = {
    base: 10,
    get val() { return this.base + 5 },
    double() { return this.val * 2 }
  }
  const thisDouble = objThis.double()

  // 3. Switch with hoisted case expressions and continue inside an outer loop
  const swLoop: number[] = []
  let probe = 0
  for (let k = 0; k < 4; k++) {
    switch (k) {
      case 0:
        swLoop.push(100)
        break
      case (probe++ || 1):
        continue
      case (probe && 2):
        swLoop.push(200)
        break
      default:
        swLoop.push(300)
    }
    swLoop.push(k)
  }

  // 4. do..while with continue must still check condition
  let doN = 0
  do {
    doN++
    if (doN === 1) continue
  } while (false)

  // 5. Number.isSafeInteger rejects 2^53
  const safeOk = Number.isSafeInteger(9007199254740991)
  const safeBig = Number.isSafeInteger(9007199254740992)

  // 6. Optional chaining on built-in methods
  const nullArr: number[] | null = null
  const nullStr: string | null = null
  const optMap = (nullArr as number[] | null)?.map(v => v + 1)
  const optTrim = (nullStr as string | null)?.trim()

  // 7. Rest params, array rest, object rest
  const [head, ...tail] = [1, 2, 3, 4]
  const { a, ...restObj } = { a: 1, b: 2, c: 3 }
  const restCall = restSum(10, 1, 2, 3)

  // 8. Boxed getter, recursive const arrow, for..of outer var mutation
  let gVal = 3
  const boxGetter = { get v() { return gVal } }
  gVal = 9
  const fib = (n: number): number => {
    if (n <= 1) return n
    return fib(n - 1) + fib(n - 2)
  }
  let lastOf = 0
  const readLast = () => lastOf
  for (lastOf of [4, 8]) {}

  // 9. Logical assignments short-circuit RHS
  let side = 0
  const cache: Record<string, number> = { hit: 5 }
  cache.hit ??= ++side
  cache.miss ??= ++side

  // 10. Spread Set/String, Object.assign spread, splice spread
  const setSpread = [...new Set([7, 8])]
  const strSpread = [...'hi']
  const merged = Object.assign({ x: 1 }, ...[{ y: 2 }, { z: 3 }])
  const sp = [1, 9, 4]
  sp.splice(1, 1, ...[2, 3])

  // 11. Numeric dict key normalization, array OOB assign, string non-index
  const dict: Record<string, string> = {}
  ;(dict as unknown as Record<number, string>)[0] = 'zero'
  const dictStr = dict['0']
  const grow: number[] = []
  grow[2] = 55
  const strFoo = ('abc' as unknown as Record<string, unknown>).foo

  // 12. 1-arg reduce, 0-arg Set.forEach, null slice/join, String.at, custom dict method
  const red1 = [1, 2, 3].reduce(acc => acc + 10, 0)
  let setTicks = 0
  new Set([1, 2]).forEach(() => { setTicks++ })
  const undefIdx: number | undefined = undefined
  const sliced = [10, 20, 30].slice(undefIdx, 2)
  const joined = [1, 2].join(undefined)
  const strAt = 'xyz'.at(-1)
  const custom = { pop: () => 'custom-pop' }
  const customPop = custom.pop()

  // 13. delete + try/finally
  const delObj: Record<string, number> = { keep: 1, drop: 2 }
  delete delObj.drop
  let finRan = 0
  try { finRan += 1 } finally { finRan += 10 }

  // 14. arr.length = 0 resizing, nested switch continue, else-if multi-line lambda, optional call arg short-circuit,
  //     LHS-before-RHS assignment order, numeric dict key in / Object.hasOwn / computed key, Map/Set chaining
  const shrink = [1, 2, 3]
  shrink.length = 0
  const growEmpty: number[] = []
  growEmpty.length = 0

  const nestedSw: number[] = []
  for (let i = 0; i < 3; i++) {
    switch (i) {
      case 0:
        switch (1) {
          case 1:
            continue
        }
      case 1:
        nestedSw.push(10)
        break
      default:
        nestedSw.push(20)
    }
    nestedSw.push(i)
  }

  let elifHit = 0
  if (false) {
    elifHit = 1
  } else if ([1, 2, 3].some(x => {
    const y = x + 1
    return y > 3
  })) {
    elifHit = 2
  }

  let optArgHits = 0
  const nullFn: ((n: number) => number) | null = null
  const optCallRes = (nullFn as ((n: number) => number) | null)?.(++optArgHits)
  const optMethodRes = (nullArr as number[] | null)?.map(() => ++optArgHits)

  const orderArr = [0, 0, 0]
  let idxOrder = 0
  orderArr[idxOrder] = (idxOrder = 2)

  const numKeyIdx = 7
  const compDict: Record<string, string> = { [numKeyIdx]: 'seven' }
  const inNumKey = 7 in compDict
  const ownNumKey = Object.hasOwn(compDict, 7 as unknown as string)
  const compLookup = compDict['7']

  const chainMap = new Map<string, number>().set('a', 1).set('b', 2)
  const chainSet = new Set<number>().add(5).add(6)

  return {
    lenFallback, thisDouble, swLoop, doN, safeOk, safeBig, optMap, optTrim,
    head, tail, a, restObj, restCall, getterVal: boxGetter.v, fib6: fib(6), lastOf: readLast(),
    side, cacheHit: cache.hit, cacheMiss: cache.miss,
    setSpread, strSpread, merged, sp, dictStr, growLen: grow.length, grow2: grow[2], strFoo,
    red1, setTicks, sliced, joined, strAt, customPop,
    hasDrop: Object.hasOwn(delObj, 'drop'), hasKeep: Object.hasOwn(delObj, 'keep'), finRan,
    shrinkLen: shrink.length, growEmptyLen: growEmpty.length, nestedSw, elifHit,
    optArgHits, optCallRes, optMethodRes, orderArr,
    inNumKey, ownNumKey, compLookup,
    chainMapSize: chainMap.size, chainMapB: chainMap.get('b'), chainSetSize: chainSet.size, chainSetHas6: chainSet.has(6)
  }
}
`)

  await compileTsProjectToGodot({
    entries: [edge2Ts],
    rootDir: projectDir,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  const godot = await findGodot()
  if (!godot) return

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar edge2 = RT.mod("res://scripts/compiled/edge2.gd")
\tprint("PARITY_JSON:" + JSON.stringify({
\t\t"alias": edge2.aliasedSecret,
\t\t"res": edge2.testEdge2()
\t}))
\tRT.clear_modules()
\tquit()
`)

  assert.equal(gd.alias, 42)
  const r = gd.res
  assert.equal(r.lenFallback, 77)
  assert.equal(r.thisDouble, 30)
  assert.deepEqual(r.swLoop, [100, 0, 200, 2, 300, 3])
  assert.equal(r.doN, 1)
  assert.equal(r.safeOk, true)
  assert.equal(r.safeBig, false)
  assert.equal(r.optMap, null)
  assert.equal(r.optTrim, null)
  assert.equal(r.head, 1)
  assert.deepEqual(r.tail, [2, 3, 4])
  assert.equal(r.a, 1)
  assert.deepEqual(r.restObj, { b: 2, c: 3 })
  assert.deepEqual(r.restCall, [16, 3])
  assert.equal(r.getterVal, 9)
  assert.equal(r.fib6, 8)
  assert.equal(r.lastOf, 8)
  assert.equal(r.side, 1)
  assert.equal(r.cacheHit, 5)
  assert.equal(r.cacheMiss, 1)
  assert.deepEqual(r.setSpread, [7, 8])
  assert.deepEqual(r.strSpread, ['h', 'i'])
  assert.deepEqual(r.merged, { x: 1, y: 2, z: 3 })
  assert.deepEqual(r.sp, [1, 2, 3, 4])
  assert.equal(r.dictStr, 'zero')
  assert.equal(r.growLen, 3)
  assert.equal(r.grow2, 55)
  assert.equal(r.strFoo, null)
  assert.equal(r.red1, 30)
  assert.equal(r.setTicks, 2)
  assert.deepEqual(r.sliced, [10, 20])
  assert.equal(r.joined, '1,2')
  assert.equal(r.strAt, 'z')
  assert.equal(r.customPop, 'custom-pop')
  assert.equal(r.hasDrop, false)
  assert.equal(r.hasKeep, true)
  assert.equal(r.finRan, 11)
  assert.equal(r.shrinkLen, 0)
  assert.equal(r.growEmptyLen, 0)
  assert.deepEqual(r.nestedSw, [10, 1, 20, 2])
  assert.equal(r.elifHit, 2)
  assert.equal(r.optArgHits, 0)
  assert.equal(r.optCallRes, null)
  assert.equal(r.optMethodRes, null)
  assert.deepEqual(r.orderArr, [2, 0, 0])
  assert.equal(r.inNumKey, true)
  assert.equal(r.ownNumKey, true)
  assert.equal(r.compLookup, 'seven')
  assert.equal(r.chainMapSize, 2)
  assert.equal(r.chainMapB, 2)
  assert.equal(r.chainSetSize, 2)
  assert.equal(r.chainSetHas6, true)
})

test('TS -> GDScript compiler compiles pure framework/rng.ts and stripped testing-runtime.gd with bit-exact Godot 4 parity', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-rng-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const probeTs = join(projectDir, 'probe.ts')
  await writeFile(probeTs, `import { createRng, nextRandom } from 'ridgetop'
import { onTestingHooksRegistered, recognizeAssetFromPick } from 'ridgetop/testing'

export function runProbe() {
  const steps: { value: number; seed: number }[] = []
  let s = 1337
  for (let i = 0; i < 8; i++) {
    const r = nextRandom(s)
    steps.push(r)
    s = r.seed
  }
  const rng = createRng(-987654321)
  const seq = [rng.next(), rng.next(), rng.next(), rng.next()]
  const unsub = onTestingHooksRegistered(() => {})
  unsub()
  const recognized = recognizeAssetFromPick([], [], {})
  return { steps, seq, finalSeed: rng.seed, unsubType: typeof unsub, recognized }
}
`)

  const compiled = await compileTsProjectToGodot({
    entries: [probeTs],
    rootDir: projectDir,
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  assert.ok(compiled.files.some(f => f.endsWith('framework/rng.gd')), 'Expected compiled framework/rng.gd')
  assert.ok(!compiled.files.some(f => f.endsWith('framework/verification.gd')), 'verification.gd must not be compiled for PRNG')
  assert.ok(compiled.files.some(f => f.endsWith('framework/testing-runtime.gd')), 'Expected stripped framework/testing-runtime.gd')

  const godot = await findGodot()
  if (!godot) return

  const { createRng, nextRandom } = await import('../packages/ridgetop/framework/rng.ts')
  const expectedSteps: { value: number; seed: number }[] = []
  let s = 1337
  for (let i = 0; i < 8; i++) {
    const r = nextRandom(s)
    expectedSteps.push(r)
    s = r.seed
  }
  const expectedRng = createRng(-987654321)
  const expectedSeq = [expectedRng.next(), expectedRng.next(), expectedRng.next(), expectedRng.next()]

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar probe = RT.mod("res://scripts/compiled/probe.gd")
\tprint("PARITY_JSON:" + JSON.stringify(probe.runProbe()))
\tRT.clear_modules()
\tquit()
`)

  assert.equal(gd.steps.length, expectedSteps.length)
  for (let i = 0; i < expectedSteps.length; i++) {
    assert.equal(gd.steps[i].seed, expectedSteps[i].seed, `step[${i}].seed`)
    assert.ok(Math.abs(gd.steps[i].value - expectedSteps[i].value) < 1e-12, `step[${i}].value (${gd.steps[i].value} vs ${expectedSteps[i].value})`)
  }
  for (let i = 0; i < expectedSeq.length; i++) {
    assert.ok(Math.abs(gd.seq[i] - expectedSeq[i]) < 1e-12, `seq[${i}] (${gd.seq[i]} vs ${expectedSeq[i]})`)
  }
  assert.equal(gd.finalSeed, expectedRng.seed)
  assert.equal(gd.unsubType, 'function')
  assert.equal(gd.recognized, null)
})

test('gd-analysis findBoxedVars and analyzeModule accurately classify closures, recursion, imports, and aliases in-process', () => {
  const source = `
import { helper as importedHelper } from './dep.ts'
export { secret as aliasedSecret }
const secret = 10
export function run(seed: number) {
  let capturedMut = seed
  const capturedImmutable = 5
  let localOnlyMut = 0
  localOnlyMut += 1
  const readMut = () => capturedMut + capturedImmutable
  capturedMut = 42
  function rec(n: number): number { return n <= 0 ? 0 : rec(n - 1) }
  const arrowRec = (n: number): number => n <= 0 ? 0 : arrowRec(n - 1)
  return importedHelper(readMut() + rec(2) + arrowRec(2) + localOnlyMut)
}
`
  const sf = ts.createSourceFile('sample.ts', source, ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS)
  const boxed = findBoxedVars(sf)
  assert.ok(boxed.has('capturedMut'), 'mutated captured var must be boxed')
  assert.ok(boxed.has('rec'), 'recursive local function must be boxed')
  assert.ok(boxed.has('arrowRec'), 'recursive local arrow must be boxed')
  assert.ok(!boxed.has('capturedImmutable'), 'immutable captured var should not be boxed')
  assert.ok(!boxed.has('localOnlyMut'), 'non-captured mutated var should not be boxed')
  assert.ok(!boxed.has('secret'), 'module-level var should not be boxed')

  const analysis = analyzeModule(sf, (spec, name) => ({ resPath: `res://compiled/${spec.replace(/^\.\//, '').replace(/\.ts$/, '.gd')}`, exportName: name }))
  assert.deepEqual([...analysis.topFuncs], ['run'])
  assert.ok(analysis.topVars.has('secret'))
  assert.ok(analysis.topVars.has('importedHelper'))
  assert.ok(analysis.topVars.has('aliasedSecret'))
  assert.deepEqual(analysis.exportAliases, [{ local: 'secret', alias: 'aliasedSecret' }])
  assert.deepEqual(analysis.importedBindings.get('importedHelper'), {
    resPath: 'res://compiled/dep.gd',
    exportName: 'helper'
  })

  // Helper predicates & keyword escaping
  assert.equal(safeIdent('match'), '_v_match')
  assert.equal(safeIdent('player'), 'player')

  const thisSf = ts.createSourceFile('this.ts', 'const a = { m() { return this.x }, n() { return () => this.x }, k() { return { inner() { return this.y } } } }', ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS)
  const objLit = (thisSf.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ObjectLiteralExpression
  assert.equal(containsOwnThis((objLit.properties[0] as ts.MethodDeclaration).body!), true)
  assert.equal(containsOwnThis((objLit.properties[1] as ts.MethodDeclaration).body!), true)
  assert.equal(containsOwnThis((objLit.properties[2] as ts.MethodDeclaration).body!), false)

  const swSf = ts.createSourceFile('sw.ts', 'for (let i = 0; i < 2; i++) { switch (i) { case 0: continue; case 1: for (let j = 0; j < 1; j++) continue; } }', ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS)
  const swStmt = ((swSf.statements[0] as ts.ForStatement).statement as ts.Block).statements[0] as ts.SwitchStatement
  assert.equal(switchHasOuterContinue(swStmt.caseBlock.clauses[0]), true)
  assert.equal(switchHasOuterContinue(swStmt.caseBlock.clauses[1]), false)
})

test('gd-emit emitModuleGd / emitExpr uses explicit GdEmitContext cleanly and matches compileTsToGd', () => {
  const source = `
export function inc(a: number, b = 2) {
  let total = a
  const add = () => { total += b }
  add()
  return total
}
`
  const sf = ts.createSourceFile('emit.ts', source, ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS)
  const analysis = analyzeModule(sf)
  const directGd = emitModuleGd(sf, 'emit.ts', 'res://scripts/compiled/rt.gd', analysis)
  const compiledGd = compileTsToGd(source, 'emit.ts')
  assert.equal(directGd, compiledGd)
  assert.ok(compiledGd.includes('var total = [a]'), 'boxed local var should initialize as 1-element array')
  assert.ok(compiledGd.includes('total[0] = RT.add(total[0], b)'), 'boxed local mutation should target slot [0]')

  // Standalone expression emission via explicit GdEmitContext
  const exprSf = ts.createSourceFile('expr.ts', 'const x = Math.max(1, 2) + (a ?? 3)', ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS)
  const initExpr = (exprSf.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer!
  const ctx = createEmitContext(analyzeModule(exprSf))
  const emittedExpr = emitExpr(ctx, initExpr, '\t')
  assert.equal(emittedExpr, 'RT.add(RT.max_two(1, 2), (((3) if (a) == null else (a))))')

  // renderRtGd returns extracted rt.gd template
  const rt = renderRtGd()
  assert.ok(rt.startsWith('extends RefCounted\n'))
  assert.ok(rt.includes('static func mod(res_path: String) -> Object:'))
})

test('TS -> GDScript compiler handles Reflect, Object.is, inline lambda defaults, forward local functions, host globals, Map/Set int-float parity, and RefCounted cycle cleanup in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-reflect-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const modTs = join(projectDir, 'reflect_cases.ts')
  await writeFile(modTs, `
declare const window: unknown
declare const document: unknown

// Top-level variable holding a module function reference (previously caused RefCounted self-cycle leak on exit)
export function topHelper(x: number): number { return x * 3 }
export const topTable = { fn: topHelper }

export function runReflectAndRuntimeSuite(cb: () => number = () => 19) {
  // 1. Forward-called local function declaration inside a function
  const fVal = forwardLocal(7) + topTable.fn(2)
  function forwardLocal(n: number): number {
    return n + 5
  }

  // 2. Inline arrow function inside ternary & default parameter
  const ternFn = (true ? (v: number) => v + 4 : (v: number) => v - 4)
  const lambdaDefault = cb() + ternFn(6)

  // 3. Reflect.has, Reflect.deleteProperty, Reflect.ownKeys
  const rec: Record<string, number> = { alpha: 1, beta: 2, gamma: 3 }
  const hadBeta = Reflect.has(rec, 'beta')
  const deletedBeta = Reflect.deleteProperty(rec, 'beta')
  const hasBetaAfter = Reflect.has(rec, 'beta')
  const ownKeys = Reflect.ownKeys(rec)

  // 4. Object.is (-0 vs +0, NaN vs NaN), parseFloat, parseInt, Date.now, String.fromCharCode
  const negZeroDiff = Object.is(-0, 0)
  const nanSame = Object.is(Number.NaN, Number.NaN)
  const pf = Number.parseFloat('  3.5px ')
  const piHex = Number.parseInt('0x2a', 16)
  const nowOk = Date.now() > 1700000000000
  const chA = String.fromCharCode(65, 66)

  // 5. Safe typeof on undeclared browser globals + HOST_UNDEFINED_GLOBALS
  const winType = typeof window
  const docNull = document === null || document === undefined

  // 6. Map / Set SameValueZero int vs float key parity (1 vs 1.0)
  const mp = new Map<number, string>()
  mp.set(1, 'one')
  const floatKeyLookup = mp.get(1 / 2 + 0.5)
  const st = new Set<number>([2])
  const floatSetHas = st.has(4 / 2)

  // 7. Extended array & string builtins
  const arr = [2, 3]
  const newLen = arr.unshift(1)
  const flatArr = [[1, 2], [3]].flat()
  const padded = '7'.padEnd(3, '0')
  const rep = 'ab'.repeat(3)

  return {
    fVal,
    lambdaDefault,
    hadBeta,
    deletedBeta,
    hasBetaAfter,
    ownKeys,
    negZeroDiff,
    nanSame,
    pf,
    piHex,
    nowOk,
    chA,
    winType,
    docNull,
    floatKeyLookup,
    floatSetHas,
    arr,
    newLen,
    flatArr,
    padded,
    rep
  }
}
`, 'utf8')

  await compileTsProjectToGodot({
    entries: [modTs],
    rootDir: projectDir,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  await writeFile(join(projectDir, 'project.godot'), `config_version=5\n[application]\nconfig/name="ReflectCheck"\n`, 'utf8')

  const godot = await findGodot()
  if (!godot) return

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar m = RT.mod("res://scripts/compiled/reflect_cases.gd")
\tvar out = m.runReflectAndRuntimeSuite()
\tprint("PARITY_JSON:" + JSON.stringify(out))
\tRT.clear_modules()
\tquit()
`)

  assert.equal(gd.fVal, 18)
  assert.equal(gd.lambdaDefault, 29)
  assert.equal(gd.hadBeta, true)
  assert.equal(gd.deletedBeta, true)
  assert.equal(gd.hasBetaAfter, false)
  assert.deepEqual(gd.ownKeys, ['alpha', 'gamma'])
  assert.equal(gd.negZeroDiff, false)
  assert.equal(gd.nanSame, true)
  assert.equal(gd.pf, 3.5)
  assert.equal(gd.piHex, 42)
  assert.equal(gd.nowOk, true)
  assert.equal(gd.chA, 'AB')
  assert.equal(gd.winType, 'undefined')
  assert.equal(gd.docNull, true)
  assert.equal(gd.floatKeyLookup, 'one')
  assert.equal(gd.floatSetHas, true)
  assert.deepEqual(gd.arr, [1, 2, 3])
  assert.equal(gd.newLen, 3)
  assert.deepEqual(gd.flatArr, [1, 2, 3])
  assert.equal(gd.padded, '700')
  assert.equal(gd.rep, 'ababab')
})

test('TS -> GDScript compiler compiles Crownshard godot-entry + full tactical simulation and runs Stage 1 combat in Godot 4', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-crownshard-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const crownshardRoot = join(repoRoot, 'examples', 'crownshard')
  const entryTs = join(crownshardRoot, 'crownshard', 'godot-entry.ts')
  const simTs = join(crownshardRoot, 'crownshard', 'simulation.ts')
  const compiled = await compileTsProjectToGodot({
    entries: [entryTs, simTs],
    rootDir: crownshardRoot,
    outDir: join(projectDir, 'scripts', 'compiled')
  })
  assert.ok(compiled.files.some(f => f.endsWith('crownshard/godot-entry.gd')))
  assert.ok(compiled.files.some(f => f.endsWith('crownshard/simulation.gd')))

  await writeFile(join(projectDir, 'project.godot'), `config_version=5\n[application]\nconfig/name="CrownshardSimParity"\n`, 'utf8')

  const godot = await findGodot()
  if (!godot) return

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar sim = RT.mod("res://scripts/compiled/crownshard/simulation.gd")
\tvar state = sim.createInitialState.call(1337, null)
\tsim.startChapterBattle.call(state, 0, 0, { "tier": "normal" })
\tif state["battle"]["objectiveIntroTimer"] > 0:
\t\tsim.dismissBattleObjectiveIntro.call(state)
\tvar deploy_count = state["battle"]["deployTiles"].size()
\tsim.confirmDeployment.call(state)
\tvar phase_after_deploy = state["battle"]["phase"]
\tsim.toggleAutoBattle.call(state)
\tfor _i in range(420):
\t\tsim.stepGame.call(state, 0.05)
\t\tif state["battle"]["phase"] == "victory" or state["battle"]["phase"] == "defeat":
\t\t\tbreak
\tprint("PARITY_JSON:" + JSON.stringify({
\t\t"deployCount": deploy_count,
\t\t"phaseAfterDeploy": phase_after_deploy,
\t\t"finalPhase": state["battle"]["phase"],
\t\t"battlesWon": state["campaign"]["battlesWon"]
\t}))
\tRT.clear_modules()
\tquit()
`)

  assert.ok(gd.deployCount >= 3)
  assert.equal(gd.phaseAfterDeploy, 'player')
  assert.equal(gd.finalPhase, 'victory')
  assert.equal(gd.battlesWon, 1)
})

test('TS -> GDScript compiler supports RegExp literals, Number.toString(radix), localeCompare, and optional-chained array null guards', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'ridgetop-gd-regex-ui-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))

  const probeTs = join(projectDir, 'regex_ui.ts')
  await writeFile(probeTs, `export function runRegexAndUiHelpers() {
  const tokens = 'ATK +12 · CRIT +8%, DEF +3'.split(/[,·]+/).map(s => s.trim())
  const isHeroKey = /^hero_(\\d+)$/i.test('HERO_42')
  const execMatch = new RegExp('stage_(\\\\d+)').exec('world_stage_17_boss')
  const snakeToTitle = 'frost_pass_ridge'.replace(/(^|_)([a-z])/g, m => m.replace('_', ' ').toUpperCase())
  const hexAlpha = Math.round(52 + 0.5 * 44).toString(16).padStart(2, '0')
  const sortedNames = ['vesper', 'aldric', 'lyra'].sort((a, b) => a.localeCompare(b))
  const maybeDanger: { tiles: { col: number; row: number }[] } | null = null
  const optFound = (maybeDanger as { tiles: { col: number; row: number }[] } | null)?.tiles.find(t => t.col === 1)
  const optSome = (maybeDanger as { tiles: { col: number; row: number }[] } | null)?.tiles.some(t => t.row === 2)
  return {
    tokens,
    isHeroKey,
    execCap: execMatch ? execMatch[1] : null,
    snakeToTitle,
    hexAlpha,
    sortedNames,
    optFound: optFound ?? null,
    optSome: optSome ?? null
  }
}
`, 'utf8')

  await compileTsProjectToGodot({
    entries: [probeTs],
    rootDir: projectDir,
    outDir: join(projectDir, 'scripts', 'compiled')
  })

  const godot = await findGodot()
  if (!godot) return

  const gd = await runGodotHarness(godot, projectDir, `extends SceneTree
const RT = preload("res://scripts/compiled/rt.gd")
func _init() -> void:
\tvar mod = RT.mod("res://scripts/compiled/regex_ui.gd")
\tprint("PARITY_JSON:" + JSON.stringify(mod.runRegexAndUiHelpers.call()))
\tRT.clear_modules()
\tquit()
`)

  assert.deepEqual(gd.tokens, ['ATK +12', 'CRIT +8%', 'DEF +3'])
  assert.equal(gd.isHeroKey, true)
  assert.equal(gd.execCap, '17')
  assert.equal(gd.snakeToTitle, 'Frost Pass Ridge')
  assert.equal(gd.hexAlpha, '4a')
  assert.deepEqual(gd.sortedNames, ['aldric', 'lyra', 'vesper'])
  assert.equal(gd.optFound, null)
  assert.equal(gd.optSome, null)
})
})
