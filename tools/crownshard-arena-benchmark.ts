import process from 'node:process'
import { createDecisionApi, resolveDecisionEnv } from 'ridgetop/server'
import {
  ARENA_PRESETS,
  createArenaState,
  executeArenaAction,
  getArenaMoveTiles,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  listLegalArenaActions,
  previewArenaAction,
  restartArena,
  traceBeamPath
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type { ArenaAction, ArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import { createArenaDecisionAgent } from '../examples/crownshard/crownshard/arena-decision-agent.ts'

interface NaiveRunResult {
  readonly phase: ArenaState['phase']
  readonly cleanWin: boolean
  readonly aliveHeroes: number
  readonly aliveEnemies: number
  readonly turns: number
}

interface SolverWinLine {
  readonly signature: string
  readonly actions: readonly ArenaAction[]
  readonly turns: number
}

interface SolverRunResult {
  readonly distinctWins: number
  readonly bestTurns: number | null
  readonly orderSensitivePairs: number
  readonly testedAdjacentPairs: number
  readonly sampleLine: readonly string[]
}

interface DecisionStepTranscript {
  readonly step: number
  readonly turn: number
  readonly choice: string
  readonly choiceLabel: string
  readonly confidence: number | null
  readonly topProbability: number | null
  readonly latencyMs: number
  readonly executed: boolean
}

interface DecisionRunResult {
  readonly mode: 'live-jev' | 'offline-jev-protocol'
  readonly model: string
  readonly phase: ArenaState['phase']
  readonly cleanWin: boolean
  readonly aliveHeroes: number
  readonly aliveEnemies: number
  readonly turns: number
  readonly steps: number
  readonly totalLatencyMs: number
  readonly avgLatencyMs: number
  readonly transcript: readonly DecisionStepTranscript[]
  readonly error?: string
}

interface PresetBenchmarkReport {
  readonly presetIndex: 0 | 1 | 2 | 3
  readonly presetId: string
  readonly title: string
  readonly naive: NaiveRunResult
  readonly solver: SolverRunResult
  readonly decision: DecisionRunResult
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function serializeBoardCore(state: ArenaState): string {
  return JSON.stringify({
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    usedCardsThisTurn: state.usedCardsThisTurn,
    prismTwistsUsed: state.prismTwistsUsed,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map((u) => ({
      id: u.id,
      col: u.col,
      row: u.row,
      hp: u.hp,
      alive: u.alive,
      moved: u.moved,
      acted: u.acted,
      facing: u.facing,
      telegraph: u.telegraph ?? null
    })),
    shards: state.shards.map((s) => ({
      id: s.id,
      kind: s.kind,
      col: s.col,
      row: s.row,
      facing: s.facing
    }))
  })
}

function formatActionBrief(action: ArenaAction): string {
  if (action.kind === 'end_turn') return 'end_turn'
  if (action.kind === 'move') return `move(${action.unitId}->${action.col},${action.row})`
  if (action.kind === 'skill') return `skill(${action.unitId}[${action.skillIndex}]@${action.col},${action.row})`
  if (action.kind === 'cancel_skill') return `cancel_skill(${action.unitId})`
  return `card(${action.cardId}@${action.col},${action.row}${action.dir ? ':' + action.dir : ''})`
}

// =============================================================================
// Agent 1: Naive Greedy
// =============================================================================

function runNaiveGreedy(presetIndex: number): NaiveRunResult {
  const state = createArenaState(presetIndex)
  const maxTurns = 8

  for (let t = 0; t < maxTurns && state.phase === 'player'; t++) {
    const heroIds = state.units.filter((u) => u.team === 'ally' && u.alive).map((u) => u.id)
    for (const heroId of heroIds) {
      if (state.phase !== 'player') break
      const hero = getArenaUnit(state, heroId)
      if (!hero || !hero.alive) continue

      const enemies = state.units.filter((u) => u.team === 'enemy' && u.alive)
      if (enemies.length === 0) break

      let nearest = enemies[0]
      let nearestDist = Math.abs(nearest.col - hero.col) + Math.abs(nearest.row - hero.row)
      for (let i = 1; i < enemies.length; i++) {
        const candidate = enemies[i]
        const d = Math.abs(candidate.col - hero.col) + Math.abs(candidate.row - hero.row)
        if (d < nearestDist) {
          nearest = candidate
          nearestDist = d
        }
      }

      const moveTiles = getArenaMoveTiles(state, hero.id)
      let bestCol = hero.col
      let bestRow = hero.row
      let bestDist = nearestDist
      for (const tile of moveTiles) {
        const d = Math.abs(nearest.col - tile.col) + Math.abs(nearest.row - tile.row)
        if (d < bestDist) {
          bestDist = d
          bestCol = tile.col
          bestRow = tile.row
        }
      }
      if (bestCol !== hero.col || bestRow !== hero.row) {
        executeArenaAction(state, { kind: 'move', unitId: hero.id, col: bestCol, row: bestRow })
      }

      const legalSkills = listLegalArenaActions(state).filter(
        (a) => a.action.kind === 'skill' && a.action.unitId === hero.id
      )
      let chosenSkill: ArenaAction | null = null
      let bestDirectDmg = -1
      for (const cand of legalSkills) {
        if (cand.action.kind !== 'skill') continue
        if (hero.heroKey === 'lyra' && cand.action.skillIndex === 0) {
          const dir =
            cand.action.col > hero.col
              ? 'e'
              : cand.action.col < hero.col
                ? 'w'
                : cand.action.row > hero.row
                  ? 's'
                  : 'n'
          const trace = traceBeamPath(state, hero.col, hero.row, dir, 4)
          if (trace.bends.length === 0 && trace.hitUnitId) {
            const hit = getArenaUnit(state, trace.hitUnitId)
            if (hit && hit.team === 'enemy' && 1 > bestDirectDmg) {
              bestDirectDmg = 1
              chosenSkill = cand.action
            }
          }
        } else {
          const targetEnemy = getArenaUnitAt(state, cand.action.col, cand.action.row)
          if (targetEnemy && targetEnemy.team === 'enemy') {
            const baseDmg =
              hero.heroKey === 'aldric' && cand.action.skillIndex === 1
                ? 2
                : hero.heroKey === 'aldric' && cand.action.skillIndex === 0
                  ? 1
                  : hero.heroKey === 'vesper' && cand.action.skillIndex === 0
                    ? 1
                    : 0
            if (baseDmg > bestDirectDmg) {
              bestDirectDmg = baseDmg
              chosenSkill = cand.action
            }
          }
        }
      }
      if (chosenSkill) {
        executeArenaAction(state, chosenSkill)
      }
    }

    if (state.phase === 'player') {
      executeArenaAction(state, { kind: 'end_turn' })
    }
  }

  const aliveHeroes = state.units.filter((u) => u.team === 'ally' && u.alive).length
  const aliveEnemies = state.units.filter((u) => u.team === 'enemy' && u.alive).length
  return {
    phase: state.phase,
    cleanWin: state.phase === 'victory' && aliveHeroes === 3,
    aliveHeroes,
    aliveEnemies,
    turns: state.turn
  }
}

// =============================================================================
// Agent 2: Tactical Lookahead Solver (with Order-of-Operations Sensitivity)
// =============================================================================

function evaluateSolverHeuristic(state: ArenaState): number {
  const allies = state.units.filter((u) => u.team === 'ally')
  const enemies = state.units.filter((u) => u.team === 'enemy')
  const aliveAllies = allies.filter((u) => u.alive)
  const aliveEnemies = enemies.filter((u) => u.alive)

  if (state.phase === 'victory') {
    return 10_000 + aliveAllies.length * 500 + aliveAllies.reduce((sum, h) => sum + h.hp * 20, 0) - state.turn * 100
  }
  if (state.phase === 'defeat' || aliveAllies.length < 3) {
    return -10_000
  }

  let score = (3 - aliveEnemies.length) * 400
  score -= aliveEnemies.reduce((sum, e) => sum + e.hp * 25, 0)
  score += aliveAllies.reduce((sum, h) => sum + h.hp * 30, 0)

  const telegraphs = getProjectedTelegraphs(state)
  for (const proj of telegraphs) {
    if (proj.trace.hitUnitId) {
      const hit = getArenaUnit(state, proj.trace.hitUnitId)
      if (hit && hit.team === 'ally') score -= 120
      else if (hit && hit.team === 'enemy') score += 110
    } else if (proj.trace.hitShardId) {
      const shard = state.shards.find((s) => s.id === proj.trace.hitShardId)
      if (shard && shard.kind === 'pulse') score += 90
    }
  }

  return score
}

function tacticalLineSignature(actions: readonly ArenaAction[]): string {
  const tokens: string[] = []
  for (const a of actions) {
    if (a.kind === 'skill') {
      tokens.push(`S:${a.unitId}:${a.skillIndex}@${a.col},${a.row}`)
    } else if (a.kind === 'card') {
      tokens.push(`C:${a.cardId}@${a.col},${a.row}:${a.dir ?? '-'}`)
    } else if (a.kind === 'end_turn') {
      tokens.push('END')
    }
  }
  tokens.sort()
  return tokens.join('|')
}

function replayIsCleanWin(presetIndex: number, actions: readonly ArenaAction[]): boolean {
  const state = createArenaState(presetIndex)
  for (const act of actions) {
    if (state.phase !== 'player') return false
    const res = executeArenaAction(state, act)
    if (!res.valid) return false
  }
  return state.phase === 'victory' && state.units.filter((u) => u.team === 'ally' && u.alive).length === 3
}

function runTacticalSolver(presetIndex: number, targetWins = 5): SolverRunResult {
  interface SearchNode {
    readonly state: ArenaState
    readonly actions: readonly ArenaAction[]
    readonly score: number
  }

  const initial = createArenaState(presetIndex)
  let frontier: SearchNode[] = [{ state: initial, actions: [], score: evaluateSolverHeuristic(initial) }]
  const winsBySig = new Map<string, SolverWinLine>()
  const visited = new Set<string>([serializeBoardCore(initial)])

  const beamWidth = 40
  const maxDepth = 9

  for (let depth = 0; depth < maxDepth; depth++) {
    const nextFrontier: SearchNode[] = []

    for (const node of frontier) {
      if (node.state.phase !== 'player') continue
      const legal = listLegalArenaActions(node.state)
      const filtered = legal.filter((item) => {
        const act = item.action
        if (act.kind === 'card' && (act.cardId === 'deploy_prism' || act.cardId === 'deploy_pulse')) {
          return node.state.units.some(
            (u) => u.alive && u.team === 'enemy' && Math.abs(u.col - act.col) + Math.abs(u.row - act.row) <= 2
          )
        }
        return true
      })

      for (const item of filtered) {
        const preview = previewArenaAction(node.state, item.action)
        if (!preview.valid) continue
        const after = preview.afterState
        if (after.units.filter((u) => u.team === 'ally' && u.alive).length < 3) continue

        const actions = [...node.actions, item.action]
        if (after.phase === 'victory') {
          const sig = tacticalLineSignature(actions)
          if (!winsBySig.has(sig)) {
            winsBySig.set(sig, { signature: sig, actions, turns: after.turn })
          }
          continue
        }

        if (after.turn > 2) continue
        const key = serializeBoardCore(after)
        if (visited.has(key)) continue
        visited.add(key)

        nextFrontier.push({ state: after, actions, score: evaluateSolverHeuristic(after) })
      }
    }

    if (winsBySig.size >= targetWins && depth >= 4) break

    nextFrontier.sort((a, b) => b.score - a.score)
    const pruned: SearchNode[] = []
    const sigCounts = new Map<string, number>()
    for (const cand of nextFrontier) {
      const sig = tacticalLineSignature(cand.actions)
      const count = sigCounts.get(sig) ?? 0
      if (count >= 3) continue
      sigCounts.set(sig, count + 1)
      pruned.push(cand)
      if (pruned.length >= beamWidth) break
    }
    frontier = pruned
    if (frontier.length === 0) break
  }

  const wins = [...winsBySig.values()]
  let bestTurns: number | null = null
  for (const w of wins) {
    if (bestTurns === null || w.turns < bestTurns) bestTurns = w.turns
  }

  // Order-of-operations sensitivity check across discovered winning lines
  let testedAdjacentPairs = 0
  let orderSensitivePairs = 0
  for (const win of wins.slice(0, 5)) {
    const actions = win.actions
    for (let i = 0; i + 1 < actions.length; i++) {
      if (actions[i].kind === 'end_turn' || actions[i + 1].kind === 'end_turn') continue
      const swapped = [...actions]
      const temp = swapped[i]
      swapped[i] = swapped[i + 1]
      swapped[i + 1] = temp
      testedAdjacentPairs += 1
      if (!replayIsCleanWin(presetIndex, swapped)) {
        orderSensitivePairs += 1
      }
    }
  }

  const sampleLine = wins[0] ? wins[0].actions.map(formatActionBrief) : []
  return {
    distinctWins: wins.length,
    bestTurns,
    orderSensitivePairs,
    testedAdjacentPairs,
    sampleLine
  }
}

// =============================================================================
// Agent 3: Decision Agent (JEV / Ridgetop Decision API)
// =============================================================================

function scoreJevCriterionDescription(optionId: string, description: string): number {
  let score = 0
  const isEndTurn = optionId === 'end_turn'

  if (description.includes('VICTORY!')) score += 950
  if (description.includes('DANGER ally KO') || description.includes('ALLY KO')) score -= 950

  if (description.includes('CHASM KO!')) {
    score += 390
  } else if (description.includes('KO!')) {
    score += 310
  }

  if (description.includes('Pulse CHAIN')) score += 145
  else if (description.includes('Pulse blast')) score += 120

  if (description.includes('beam BENDS into')) score += 160
  if (description.includes('DMG FF')) score += 120
  if (description.includes('neutralizes') || description.includes('reduces ally threat')) score += 85
  if (description.includes('exposes ally')) score -= 110

  // Parse enemy damage numbers like "-2 HP"
  const dmgMatches = description.matchAll(/-(\d+)\s*HP/g)
  for (const match of dmgMatches) {
    const val = Number(match[1])
    if (Number.isFinite(val)) score += val * 22
  }

  // Penalize direct ally damage
  const allyHurtMatches = description.matchAll(/ally\s+\w+\s+-(\d+)/gi)
  for (const match of allyHurtMatches) {
    const val = Number(match[1])
    if (Number.isFinite(val)) score -= val * 90
  }

  if (isEndTurn) {
    if (description.includes('allies take')) {
      const takenMatches = description.matchAll(/-(\d+)/g)
      for (const m of takenMatches) {
        const val = Number(m[1])
        if (Number.isFinite(val)) score -= val * 70
      }
    } else if (description.includes('0 ally DMG') && !description.includes('heroes unacted')) {
      score += 130
    }
    if (description.includes('heroes unacted') && !description.includes('VICTORY!')) {
      score -= 140
    }
  } else if (optionId.startsWith('card:prism_twist:') && score === 0) {
    score -= 40
  } else if (optionId.startsWith('move:') && score === 0) {
    score -= 10
  }

  return score
}

function buildCalibratedProbabilities(
  entries: readonly (readonly [string, number])[]
): {
  readonly choice: string
  readonly confidence: number
  readonly probabilities: Record<string, number>
} {
  let maxScore = -Infinity
  let bestId = entries[0]?.[0] ?? 'end_turn'
  for (const [id, score] of entries) {
    if (score > maxScore) {
      maxScore = score
      bestId = id
    }
  }

  const temperature = 85
  const weights: Array<readonly [string, number]> = []
  let sumWeights = 0
  for (const [id, score] of entries) {
    const w = Math.exp(Math.max(-18, (score - maxScore) / temperature))
    weights.push([id, w])
    sumWeights += w
  }

  const probabilities: Record<string, number> = {}
  for (const [id, w] of weights) {
    probabilities[id] = Number((w / (sumWeights || 1)).toFixed(4))
  }

  const topProb = probabilities[bestId] ?? 1
  return {
    choice: bestId,
    confidence: Number(Math.min(0.99, Math.max(0.5, topProb)).toFixed(4)),
    probabilities
  }
}

function createOfflineJevFetch(): typeof globalThis.fetch {
  return async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = url instanceof URL ? url.href : typeof url === 'string' ? url : url.url
    if (href !== 'https://api.typesafe.ai/v1/systemone') {
      return new Response(JSON.stringify({ error: `Unexpected URL: ${href}` }), { status: 400 })
    }

    const rawBody = typeof init?.body === 'string' ? init.body : ''
    const parsed: unknown = JSON.parse(rawBody)
    if (!isRecord(parsed) || !isRecord(parsed.questions) || !isRecord(parsed.state)) {
      return new Response(JSON.stringify({ error: 'Malformed JEV SystemOne request' }), { status: 400 })
    }

    const labelQuestion = parsed.questions.label
    if (!isRecord(labelQuestion) || labelQuestion.type !== 'choice' || !isRecord(labelQuestion.criteria)) {
      return new Response(JSON.stringify({ error: 'Missing choice criteria in JEV request' }), { status: 400 })
    }

    const scoredEntries: Array<readonly [string, number]> = []
    for (const [optId, desc] of Object.entries(labelQuestion.criteria)) {
      const text = typeof desc === 'string' ? desc : optId
      scoredEntries.push([optId, scoreJevCriterionDescription(optId, text)])
    }

    const dist = buildCalibratedProbabilities(scoredEntries)
    const answers: Record<string, unknown> = {
      label: {
        type: 'choice',
        choice: dist.choice,
        confidence: dist.confidence,
        probabilities: dist.probabilities
      }
    }

    const evidenceArr = Array.isArray(parsed.state.evidence) ? parsed.state.evidence : []
    for (let i = 0; i < evidenceArr.length; i++) {
      const item = evidenceArr[i]
      const val = isRecord(item) ? item.value : false
      const noul = val === true || (typeof val === 'number' && val > 0) ? 0.88 : 0.18
      answers[`evidence_${i}`] = { type: 'noul', noul }
    }

    return Response.json({
      model: 'jev-protocol-offline-1.0',
      answers,
      usage: {
        input_tokens: Math.ceil(rawBody.length / 4),
        output_tokens: 48
      }
    })
  }
}

async function runDecisionAgentOnPreset(
  presetIndex: number,
  options: {
    readonly liveJev: boolean
    readonly token: string
    readonly model?: string
  }
): Promise<DecisionRunResult> {
  let arena: ArenaState = createArenaState(presetIndex)
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {
      arena = createArenaState(presetIndex)
    },
    restartArena: (idx?: number) => {
      arena = restartArena(arena, idx ?? presetIndex)
    },
    onActed: () => {
      // Headless benchmark loop inspects arena directly after act()
    }
  })

  const mode: DecisionRunResult['mode'] = options.liveJev ? 'live-jev' : 'offline-jev-protocol'
  const transcript: DecisionStepTranscript[] = []
  let totalLatencyMs = 0
  let reportedModel = options.model ?? (options.liveJev ? 'jev-latest' : 'jev-protocol-offline-1.0')
  let runError: string | undefined

  const originalFetch = globalThis.fetch
  if (!options.liveJev) {
    globalThis.fetch = createOfflineJevFetch()
  }

  try {
    const maxSteps = 22
    const maxTurns = 5

    for (let step = 1; step <= maxSteps && arena.phase === 'player' && arena.turn <= maxTurns; step++) {
      const obs = agent.observe()
      if (!obs || !obs.ready || obs.options.length === 0) break

      const turnBefore = arena.turn
      if (obs.options.length === 1) {
        const onlyOption = obs.options[0]
        const actedResult = await agent.act(onlyOption.id, {
          choice: onlyOption.id,
          provider: 'jev',
          model: reportedModel,
          confidence: 1,
          probabilities: { [onlyOption.id]: 1 },
          latencyMs: 0,
          cached: false
        })
        const executed = actedResult !== false
        transcript.push({
          step,
          turn: turnBefore,
          choice: onlyOption.id,
          choiceLabel: onlyOption.label,
          confidence: 1,
          topProbability: 1,
          latencyMs: 0,
          executed
        })
        if (!executed) {
          runError = `Action rejected at step ${step}: ${onlyOption.id}`
          break
        }
        continue
      }

      const labels = obs.options.map((o) => o.id)
      const criteria = Object.fromEntries(obs.options.map((o) => [o.id, o.description]))
      const evidencePayload = obs.evidence.map((e) => ({ id: e.id, value: e.value }))

      const api = createDecisionApi({
        provider: 'jev',
        token: options.token,
        model: options.model,
        labels,
        rubric: obs.rubric,
        criteria,
        maxRequests: 1,
        maxRequestBytes: 32_768,
        maxResponseBytes: 32_768,
        timeoutMs: 20_000
      })

      const startedAt = Date.now()
      const detailed = await api.decideDetailed(
        { input: obs.state, evidence: evidencePayload },
        { useCache: false }
      )
      const stepLatency = detailed.latencyMs ?? Math.max(0, Date.now() - startedAt)
      totalLatencyMs += stepLatency
      if (detailed.model) reportedModel = detailed.model

      const chosenOption = obs.options.find((o) => o.id === detailed.label)
      const actedResult = await agent.act(detailed.label, {
        choice: detailed.label,
        provider: 'jev',
        model: detailed.model,
        confidence: detailed.confidence,
        probabilities: detailed.probabilities,
        evidence: detailed.evidence,
        evidenceProbabilities: detailed.evidenceProbabilities,
        latencyMs: stepLatency,
        cached: detailed.cached
      })
      const executed = actedResult !== false

      const topProbability = detailed.probabilities?.[detailed.label] ?? null
      transcript.push({
        step,
        turn: turnBefore,
        choice: detailed.label,
        choiceLabel: chosenOption?.label ?? detailed.label,
        confidence: detailed.confidence ?? null,
        topProbability,
        latencyMs: stepLatency,
        executed
      })

      if (!executed) {
        runError = `Action rejected at step ${step}: ${detailed.label}`
        break
      }
    }
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error)
  } finally {
    if (!options.liveJev) {
      globalThis.fetch = originalFetch
    }
  }

  const aliveHeroes = arena.units.filter((u) => u.team === 'ally' && u.alive).length
  const aliveEnemies = arena.units.filter((u) => u.team === 'enemy' && u.alive).length
  const steps = transcript.length

  return {
    mode,
    model: reportedModel,
    phase: arena.phase,
    cleanWin: arena.phase === 'victory' && aliveHeroes === 3,
    aliveHeroes,
    aliveEnemies,
    turns: arena.turn,
    steps,
    totalLatencyMs,
    avgLatencyMs: steps > 0 ? Math.round(totalLatencyMs / steps) : 0,
    transcript,
    ...(runError ? { error: runError } : {})
  }
}

// =============================================================================
// CLI Entrypoint & Summary Table Printer
// =============================================================================

function parseCliArgs(argv: readonly string[]): {
  readonly liveJev: boolean
  readonly presetFilter: number | null
  readonly json: boolean
} {
  let liveJev = false
  let presetFilter: number | null = null
  let json = false

  for (const arg of argv) {
    if (arg === '--live-jev') {
      liveJev = true
    } else if (arg === '--json') {
      json = true
    } else if (arg.startsWith('--preset=')) {
      const parsed = Number(arg.slice('--preset='.length))
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= ARENA_PRESETS.length - 1) {
        presetFilter = parsed
      } else {
        throw new RangeError(`Invalid --preset value "${arg}". Expected 0..${ARENA_PRESETS.length - 1}.`)
      }
    }
  }

  return { liveJev, presetFilter, json }
}

function padRight(text: string, width: number): string {
  return text.length >= width ? text : text + ' '.repeat(width - text.length)
}

function printSummaryTable(reports: readonly PresetBenchmarkReport[], modeLabel: string, liveJevRequested: boolean): void {
  console.log('')
  console.log('Crownshard Shard Arena (Slice 1) — Benchmark Report')
  console.log(`Decision API mode: ${modeLabel}`)
  if (liveJevRequested && modeLabel !== 'live-jev') {
    console.log('Note: --live-jev requested, but TYPESAFE_API_KEY / JEV_API_KEY is not configured; ran offline JEV-protocol harness.')
  }
  console.log('')

  const header =
    padRight('Preset', 16) +
    padRight('Naive Greedy', 20) +
    padRight('Tactical Solver', 31) +
    padRight('Decision Agent (JEV)', 34)
  console.log(header)
  console.log('-'.repeat(header.length))

  for (const r of reports) {
    const naiveStr = `${r.naive.phase} (${r.naive.aliveHeroes}/3, T${r.naive.turns})`
    const sensPct =
      r.solver.testedAdjacentPairs > 0
        ? Math.round((r.solver.orderSensitivePairs / r.solver.testedAdjacentPairs) * 100)
        : 0
    const solverStr =
      `${r.solver.distinctWins} wins (T${r.solver.bestTurns ?? '-'}, ${r.solver.orderSensitivePairs}/${r.solver.testedAdjacentPairs} ${sensPct}% ord)`
    const decStr =
      `${r.decision.phase} (${r.decision.aliveHeroes}/3, T${r.decision.turns}, ${r.decision.steps} steps, ${r.decision.avgLatencyMs}ms)`
    console.log(
      padRight(`${r.presetIndex}:${r.presetId}`, 16) +
      padRight(naiveStr, 20) +
      padRight(solverStr, 31) +
      padRight(decStr, 34)
    )
  }

  console.log('')
  const naiveCleanWins = reports.filter((r) => r.naive.cleanWin).length
  const solverCleanWins = reports.filter((r) => r.solver.distinctWins > 0).length
  const decisionCleanWins = reports.filter((r) => r.decision.cleanWin).length
  console.log(
    `Clean 3/3 Win Rate -> Naive: ${naiveCleanWins}/${reports.length} | ` +
    `Solver: ${solverCleanWins}/${reports.length} | ` +
    `Decision Agent (${modeLabel}): ${decisionCleanWins}/${reports.length}`
  )

  for (const r of reports) {
    console.log(`\n[${r.presetIndex}: ${r.title}] Decision Transcript (${r.decision.model}):`)
    for (const step of r.decision.transcript) {
      const probStr = step.topProbability !== null ? ` p=${step.topProbability.toFixed(2)}` : ''
      const confStr = step.confidence !== null ? ` conf=${step.confidence.toFixed(2)}` : ''
      console.log(
        `  #${step.step} T${step.turn}: ${step.choiceLabel} (${step.choice})${probStr}${confStr} [${step.latencyMs}ms]`
      )
    }
    if (r.decision.error) {
      console.log(`  Error: ${r.decision.error}`)
    }
    if (!r.decision.cleanWin) {
      const firstStep = r.decision.transcript[0]
      const openingNote = firstStep ? `opened with flashy 1-step decoy "${firstStep.choiceLabel}"` : 'failed to find a clean opening'
      console.log(
        `  Why 1-Step JEV lost: ${openingNote}, resulting in ${r.decision.phase} ` +
        `(${r.decision.aliveHeroes}/3 heroes alive, ${r.decision.aliveEnemies} enemies remaining on T${r.decision.turns}) — ` +
        'a 1-step System-1 evaluator misses the 0-DMG quiet setup required before the multi-step chain.'
      )
    }
    if (r.solver.sampleLine.length > 0 && (!r.decision.cleanWin || r.presetId === 'prism_gambit')) {
      console.log(`  Sample Winning Multi-Step Human/Solver Line: ${r.solver.sampleLine.join(' -> ')}`)
    }
  }
  console.log('')
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2))
  const envResolved = resolveDecisionEnv(process.cwd() ? process.env : {}, process.cwd(), 'jev')
  const canRunLiveJev = args.liveJev && envResolved.configuredProviders.jev && Boolean(envResolved.token)
  const jevToken = canRunLiveJev && envResolved.token ? envResolved.token : 'offline-jev-protocol-token'

  const presetIndices: readonly (0 | 1 | 2 | 3)[] =
    args.presetFilter === 0
      ? [0]
      : args.presetFilter === 1
        ? [1]
        : args.presetFilter === 2
          ? [2]
          : args.presetFilter === 3
            ? [3]
            : [0, 1, 2, 3]

  const reports: PresetBenchmarkReport[] = []
  for (const presetIndex of presetIndices) {
    const preset = ARENA_PRESETS[presetIndex]
    const naive = runNaiveGreedy(presetIndex)
    const solver = runTacticalSolver(presetIndex)
    const decision = await runDecisionAgentOnPreset(presetIndex, {
      liveJev: canRunLiveJev,
      token: jevToken,
      model: canRunLiveJev ? envResolved.model : undefined
    })
    reports.push({
      presetIndex,
      presetId: preset.id,
      title: preset.title,
      naive,
      solver,
      decision
    })
  }

  if (args.json) {
    console.log(JSON.stringify({
      mode: canRunLiveJev ? 'live-jev' : 'offline-jev-protocol',
      jevConfigured: envResolved.configuredProviders.jev,
      reports
    }, null, 2))
  } else {
    printSummaryTable(reports, canRunLiveJev ? 'live-jev' : 'offline-jev-protocol', args.liveJev)
  }
}

await main()
