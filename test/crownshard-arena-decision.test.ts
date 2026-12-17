import assert from 'node:assert/strict'
import test from 'node:test'
import { createDecisionApi } from 'ridgetop/server'
import {
  createArenaState,
  executeArenaAction,
  getArenaUnit,
  playArenaCard,
  restartArena
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type { ArenaAction, ArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import { createArenaDecisionAgent } from '../examples/crownshard/crownshard/arena-decision-agent.ts'
import { createArenaStateForCampaignStage } from '../examples/crownshard/crownshard/arena-campaign.ts'
import { terrainElevation, terrainWalkable } from '../examples/crownshard/crownshard/types.ts'
import type { GridCell, TileTerrain } from '../examples/crownshard/crownshard/types.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function makeFlatCell(col: number, row: number, terrain: TileTerrain = 'stone', heightLevel = 0): GridCell {
  const h = terrain === 'void' ? -1 : heightLevel
  return {
    col,
    row,
    terrain,
    elevation: terrainElevation(terrain, h),
    walkable: terrainWalkable(terrain),
    heightLevel: h
  }
}

function flattenBoard(state: ArenaState): void {
  for (let row = 0; row < state.rows; row++) {
    for (let col = 0; col < state.cols; col++) {
      state.cells[row][col] = makeFlatCell(col, row, 'stone', 0)
    }
  }
}

function scoreJevCriteriaForTest(optionId: string, description: string): number {
  let score = 0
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

  const dmgMatches = description.matchAll(/-(\d+)\s*HP/g)
  for (const m of dmgMatches) {
    const n = Number(m[1])
    if (Number.isFinite(n)) score += n * 22
  }

  if (optionId === 'end_turn') {
    if (description.includes('heroes unacted') && !description.includes('VICTORY!')) score -= 140
    if (description.includes('allies take')) score -= 160
    if (description.includes('0 ally DMG') && !description.includes('heroes unacted')) score += 130
  } else if (optionId.startsWith('card:prism_twist:') && score === 0) {
    score -= 40
  } else if (optionId.startsWith('move:') && score === 0) {
    score -= 10
  }
  return score
}

test('Arena Decision Agent: ensurePlayable, observe state/evidence/options, valid act, and terminal restart', () => {
  const hostState: { screen: string; arena: ArenaState | null } = {
    screen: 'title',
    arena: null
  }
  let enterCount = 0
  let restartCount = 0
  let actedCount = 0

  const agent = createArenaDecisionAgent({
    getArena: () => hostState.arena,
    getScreen: () => hostState.screen,
    enterArena: () => {
      enterCount += 1
      hostState.screen = 'arena'
      hostState.arena = createArenaState(0)
    },
    restartArena: (presetIndex?: number) => {
      restartCount += 1
      hostState.arena = hostState.arena
        ? restartArena(hostState.arena, presetIndex ?? 0)
        : createArenaState(presetIndex ?? 0)
    },
    onActed: () => {
      actedCount += 1
    }
  })

  // 1. Off-screen before enterArena: observe is not ready, act rejects
  const beforeObs = agent.observe()
  assert.ok(beforeObs)
  assert.equal(beforeObs.ready, false)
  assert.equal(beforeObs.options.length, 0)
  assert.equal(agent.act('end_turn'), false)
  assert.equal(actedCount, 0)

  // 2. ensurePlayable enters arena
  assert.ok(agent.ensurePlayable)
  agent.ensurePlayable()
  assert.equal(enterCount, 1)
  assert.equal(actedCount, 1)
  assert.ok(hostState.arena)

  // 3. observe returns ready observation with structured state, evidence, rubric, and 12-16 diverse options
  const obs = agent.observe()
  assert.ok(obs)
  assert.equal(obs.ready, true)
  assert.ok(obs.options.length >= 6 && obs.options.length <= 16, `expected 6..16 options, got ${obs.options.length}`)
  assert.ok(obs.options.some((o) => o.id === 'end_turn'), 'must always include end_turn')
  assert.ok(obs.rubric.includes('Prism') && obs.rubric.includes('Pulse') && obs.rubric.includes('friendly fire'))

  assert.ok(isRecord(obs.state))
  assert.equal(obs.state.preset, 'causeway')
  assert.equal(obs.state.turn, 1)
  assert.equal(obs.state.ap, 2)
  assert.ok(Array.isArray(obs.state.heroes) && obs.state.heroes.length === 3)
  assert.ok(Array.isArray(obs.state.enemies) && obs.state.enemies.length === 3)
  assert.ok(Array.isArray(obs.state.shards) && obs.state.shards.length === 2)

  const evidenceIds = obs.evidence.map((e) => e.id)
  assert.ok(evidenceIds.includes('allies_threatened'))
  assert.ok(evidenceIds.includes('friendly_fire_opportunity'))
  assert.ok(evidenceIds.includes('ko_available'))
  assert.ok(evidenceIds.includes('active_shards'))
  assert.ok(evidenceIds.includes('heroes_ready'))

  // 4. Executing a valid option mutates arena and invokes onActed
  const firstOption = obs.options[0]
  assert.ok(firstOption)
  const actedBefore = actedCount
  assert.equal(agent.act(firstOption.id), true)
  assert.equal(actedCount, actedBefore + 1)

  // 5. Terminal state (victory): observe returns ready=false and ensurePlayable restarts arena
  hostState.arena.phase = 'victory'
  const terminalObs = agent.observe()
  assert.ok(terminalObs)
  assert.equal(terminalObs.ready, false)
  assert.ok(isRecord(terminalObs.state) && terminalObs.state.phase === 'victory')
  assert.ok(terminalObs.summary && terminalObs.summary.includes('victory'))

  agent.ensurePlayable()
  assert.equal(restartCount, 1)
  assert.equal(hostState.arena.phase, 'player')
})

test('Arena Decision Agent: options respect stage gating on campaign stages', () => {
  const stage0 = createArenaStateForCampaignStage('border_watch')
  const agent0 = createArenaDecisionAgent({
    getArena: () => stage0,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })
  const obs0 = agent0.observe()
  assert.ok(obs0 && obs0.ready && obs0.options.length > 0)
  for (const option of obs0.options) {
    assert.equal(option.id.startsWith('card:'), false, `Stage 0 must expose no card options, got ${option.id}`)
    const skillMatch = option.id.match(/^skill:([^:]+):(\d+):/)
    if (skillMatch) {
      assert.notEqual(skillMatch[2], '1', `Stage 0 must expose no skill index 1 options, got ${option.id}`)
    }
  }

  const stage4 = createArenaStateForCampaignStage('lantern_crypt')
  const agent4 = createArenaDecisionAgent({
    getArena: () => stage4,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })
  const obs4 = agent4.observe()
  assert.ok(obs4 && obs4.ready && obs4.options.length > 0)
  const cardOptions = obs4.options.filter((option) => option.id.startsWith('card:'))
  assert.ok(cardOptions.length > 0, 'Stage 4 (lantern_crypt) should expose Gale Shift card options')
  for (const option of cardOptions) {
    assert.equal(
      option.id.startsWith('card:gale_shift:'),
      true,
      `Stage 4 must only expose gale_shift card options, got ${option.id}`
    )
  }
})

test('Arena Decision Agent: rejects invalid, replayed, stale, swapped-arena, and off-screen act() tokens', () => {
  let screen = 'arena'
  let arena: ArenaState = createArenaState(0)
  let actedCount = 0

  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => screen,
    enterArena: () => {
      screen = 'arena'
      arena = createArenaState(0)
    },
    onActed: () => {
      actedCount += 1
    }
  })

  // 1. Invalid option ID
  const obs1 = agent.observe()
  assert.ok(obs1 && obs1.ready)
  assert.equal(agent.act('nonexistent_choice_id'), false)
  assert.equal(actedCount, 0)

  // 2. Replayed option ID after a valid act()
  const obs2 = agent.observe()
  assert.ok(obs2 && obs2.ready)
  const twistOpt = obs2.options.find((o) => o.id.startsWith('card:prism_twist:')) ?? obs2.options[0]
  assert.ok(twistOpt)
  assert.equal(agent.act(twistOpt.id), true)
  assert.equal(actedCount, 1)
  assert.equal(agent.act(twistOpt.id), false, 'replayed choiceId must be rejected')
  assert.equal(actedCount, 1)

  // 3. Stale token after external board mutation (changes shard facing + undoStack length)
  const obs3 = agent.observe()
  assert.ok(obs3 && obs3.ready)
  const staleChoice = obs3.options.find((o) => o.id !== 'end_turn') ?? obs3.options[0]
  assert.ok(staleChoice)
  assert.equal(playArenaCard(arena, 'prism_twist', 4, 4).valid, true)
  assert.equal(agent.act(staleChoice.id), false, 'stale token after shard mutation must be rejected')
  assert.equal(actedCount, 1)

  // 4. Stale token after external unit move (changes hero pos + moved flag + undoStack)
  const obs4 = agent.observe()
  assert.ok(obs4 && obs4.ready)
  const staleAfterMove = obs4.options[0]
  assert.ok(staleAfterMove)
  assert.equal(executeArenaAction(arena, { kind: 'move', unitId: 'hero_aldric', col: 4, row: 3 }).valid, true)
  assert.equal(agent.act(staleAfterMove.id), false, 'stale token after hero move must be rejected')
  assert.equal(actedCount, 1)

  // 5. Stale token after arena reference replacement
  const obs5 = agent.observe()
  assert.ok(obs5 && obs5.ready)
  const staleRefChoice = obs5.options[0]
  assert.ok(staleRefChoice)
  arena = createArenaState(0)
  assert.equal(agent.act(staleRefChoice.id), false, 'stale token after arena replacement must be rejected')
  assert.equal(actedCount, 1)

  // 6. Off-screen rejection even with fresh observation
  const obs6 = agent.observe()
  assert.ok(obs6 && obs6.ready)
  const offScreenChoice = obs6.options[0]
  assert.ok(offScreenChoice)
  screen = 'camp'
  assert.equal(agent.act(offScreenChoice.id), false, 'act() off arena screen must be rejected')
  assert.equal(actedCount, 1)
})

test('Arena Decision Agent: observe() exposes Prism refraction, friendly-fire, and Pulse cascade previews', () => {
  // Part A: Prism refraction into enemy friendly-fire KO!
  const ffArena = createArenaState(0)
  flattenBoard(ffArena)
  ffArena.shards = [{ id: 'p1', kind: 'prism', col: 4, row: 2, facing: 'n' }]

  const aldric = getArenaUnit(ffArena, 'hero_aldric')
  const vesper = getArenaUnit(ffArena, 'hero_vesper')
  const lyra = getArenaUnit(ffArena, 'hero_lyra')
  const orc = getArenaUnit(ffArena, 'enemy_1')
  const archer = getArenaUnit(ffArena, 'enemy_2')
  const pyro = getArenaUnit(ffArena, 'enemy_3')
  assert.ok(aldric && vesper && lyra && orc && archer && pyro)

  aldric.col = 0; aldric.row = 5
  vesper.col = 1; vesper.row = 5
  lyra.col = 2; lyra.row = 5
  archer.col = 4; archer.row = 0
  archer.telegraph = {
    sourceUnitId: archer.id,
    beat: 1,
    kind: 'line',
    damage: 4,
    targetCol: 4,
    targetRow: 1,
    dir: 's'
  }
  pyro.col = 6; pyro.row = 2; pyro.hp = 4
  pyro.telegraph = {
    sourceUnitId: pyro.id,
    beat: 3,
    kind: 'aoe',
    damage: 4,
    targetCol: 0,
    targetRow: 0,
    dir: 'w'
  }
  orc.col = 0; orc.row = 0
  orc.telegraph = {
    sourceUnitId: orc.id,
    beat: 2,
    kind: 'melee',
    damage: 4,
    targetCol: 0,
    targetRow: 1,
    dir: 's'
  }

  const ffAgent = createArenaDecisionAgent({
    getArena: () => ffArena,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })

  const ffObs = ffAgent.observe()
  assert.ok(ffObs && ffObs.ready)
  // Rotating Prism at (4,2) N -> E bends Bone Archer's South beam East into Ember Pyromancer (4 DMG FF KO!)
  const twistFfOption = ffObs.options.find((o) => o.id === 'card:prism_twist:4,2')
  assert.ok(twistFfOption, 'expected Prism Twist (4,2) in top options')
  assert.ok(
    twistFfOption.description.includes('BENDS') &&
    twistFfOption.description.includes('Ember Pyromancer') &&
    twistFfOption.description.includes('4 DMG FF KO'),
    `expected Prism refraction FF KO detail, got: ${twistFfOption.description}`
  )

  // Part B: Double Prism refraction + Pulse cascade KO on Preset 1 (Prism Bastion)
  // On initial Preset 1, twisting Prism (2,3) S->W refracts Bone Archer's South->West beam North into Pulse (2,2)!
  const p1Arena = createArenaState(1)
  const p1Agent = createArenaDecisionAgent({
    getArena: () => p1Arena,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })
  const p1Obs = p1Agent.observe()
  assert.ok(p1Obs && p1Obs.ready)

  const prismPulseOption = p1Obs.options.find((o) => o.id === 'card:prism_twist:2,3')
  assert.ok(prismPulseOption, 'expected Prism Twist (2,3) in Preset 1 options')
  assert.ok(
    prismPulseOption.description.includes('BENDS') &&
    prismPulseOption.description.includes('Pulse(2,2)') &&
    prismPulseOption.description.includes('Ember Pyromancer'),
    `expected Prism->Pulse blast preview, got: ${prismPulseOption.description}`
  )

  // Move Vesper off (2,4) so Pulse(2,2) doesn't slide Prism(2,3) into Vesper, then queue Vesper Meteor @ (2,2) and verify GO Pulse cascade KO!
  assert.equal(executeArenaAction(p1Arena, { kind: 'move', unitId: 'hero_vesper', col: 1, row: 4 }).valid, true)
  const p1AfterMoveObs = p1Agent.observe()
  assert.ok(p1AfterMoveObs && p1AfterMoveObs.ready)
  const meteorPulseOption = p1AfterMoveObs.options.find((o) => o.id === 'skill:hero_vesper:0:2,2')
  assert.ok(meteorPulseOption, 'expected Vesper Meteor @ (2,2) in Preset 1 options after stepping clear')
  assert.equal(executeArenaAction(p1Arena, { kind: 'skill', unitId: 'hero_vesper', skillIndex: 0, col: 2, row: 2 }).valid, true)
  const p1AfterQueueObs = p1Agent.observe()
  assert.ok(p1AfterQueueObs && p1AfterQueueObs.ready)
  const goOption = p1AfterQueueObs.options.find((o) => o.id === 'end_turn')
  assert.ok(goOption, 'expected end_turn (GO) option after queuing Meteor')
  assert.ok(
    goOption.description.includes('Pulse blast') && goOption.description.includes('KO'),
    `expected Pulse cascade KO preview on GO, got: ${goOption.description}`
  )
})

test('Full multi-step JEV Decision API playthrough wins Preset 0 (causeway) 3/3 alive', async (t) => {
  const arena = createArenaState(0)
  let actedCount = 0
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {
      actedCount += 1
    }
  })

  const capturedRequests: Array<{
    readonly url: string
    readonly authorization: string | undefined
    readonly model: unknown
    readonly rubric: unknown
    readonly criteriaKeys: readonly string[]
    readonly stateInput: unknown
    readonly evidenceCount: number
  }> = []

  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const href = url instanceof URL ? url.href : typeof url === 'string' ? url : url.url
    assert.equal(href, 'https://api.typesafe.ai/v1/systemone')

    const headersObj = isRecord(init?.headers) ? init.headers : {}
    const authHeader = typeof headersObj.Authorization === 'string' ? headersObj.Authorization : undefined
    assert.equal(authHeader, 'Bearer test-key')

    const rawBody = typeof init?.body === 'string' ? init.body : ''
    const body: unknown = JSON.parse(rawBody)
    assert.ok(isRecord(body), 'JEV body must be JSON object')
    assert.equal(body.model, 'jev-latest')
    assert.ok(isRecord(body.state), 'JEV body must contain state')
    assert.ok(isRecord(body.questions), 'JEV body must contain questions')

    const labelQ = body.questions.label
    assert.ok(isRecord(labelQ) && labelQ.type === 'choice' && isRecord(labelQ.criteria))
    assert.equal(typeof labelQ.instructions, 'string')

    const evidenceArr = Array.isArray(body.state.evidence) ? body.state.evidence : []
    assert.ok(evidenceArr.length >= 4, 'JEV payload must include structured evidence')
    for (let i = 0; i < evidenceArr.length; i++) {
      const evQ = body.questions[`evidence_${i}`]
      assert.ok(isRecord(evQ) && evQ.type === 'noul', `evidence_${i} must be noul predicate`)
    }

    const criteriaKeys = Object.keys(labelQ.criteria)
    capturedRequests.push({
      url: href,
      authorization: authHeader,
      model: body.model,
      rubric: labelQ.instructions,
      criteriaKeys,
      stateInput: body.state.input,
      evidenceCount: evidenceArr.length
    })

    // Pick best option strictly from JEV criteria descriptions + build normalized JEV probabilities
    const scores: Array<readonly [string, number]> = []
    let maxScore = -Infinity
    let bestId = criteriaKeys[0] ?? 'end_turn'
    for (const id of criteriaKeys) {
      const rawDesc = labelQ.criteria[id]
      const desc = typeof rawDesc === 'string' ? rawDesc : id
      const s = scoreJevCriteriaForTest(id, desc)
      scores.push([id, s])
      if (s > maxScore) {
        maxScore = s
        bestId = id
      }
    }

    let sumW = 0
    const weighted: Array<readonly [string, number]> = []
    for (const [id, s] of scores) {
      const w = Math.exp(Math.max(-18, (s - maxScore) / 80))
      weighted.push([id, w])
      sumW += w
    }
    const probabilities: Record<string, number> = {}
    for (const [id, w] of weighted) {
      probabilities[id] = Number((w / (sumW || 1)).toFixed(4))
    }

    const answers: Record<string, unknown> = {
      label: {
        type: 'choice',
        choice: bestId,
        confidence: Math.min(0.99, Math.max(0.55, probabilities[bestId] ?? 0.9)),
        probabilities
      }
    }
    for (let i = 0; i < evidenceArr.length; i++) {
      const ev = evidenceArr[i]
      const val = isRecord(ev) ? ev.value : false
      answers[`evidence_${i}`] = {
        type: 'noul',
        noul: val === true || (typeof val === 'number' && val > 0) ? 0.91 : 0.14
      }
    }

    return Response.json({
      model: 'jev-1.14.0',
      answers,
      usage: { input_tokens: 280, output_tokens: 44 }
    })
  })

  // Drive Preset 0 purely through observe() -> createDecisionApi({ provider: 'jev' }) -> act()
  const maxSteps = 16
  for (let step = 0; step < maxSteps && arena.phase === 'player'; step++) {
    const obs = agent.observe()
    assert.ok(obs && obs.ready && obs.options.length > 0)

    const labels = obs.options.map((o) => o.id)
    const criteria = Object.fromEntries(obs.options.map((o) => [o.id, o.description]))
    const api = createDecisionApi({
      provider: 'jev',
      token: 'test-key',
      labels,
      rubric: obs.rubric,
      criteria,
      maxRequests: 1,
      maxRequestBytes: 32_768,
      maxResponseBytes: 32_768
    })

    const decision = await api.decideDetailed(
      {
        input: obs.state,
        evidence: obs.evidence.map((e) => ({ id: e.id, value: e.value }))
      },
      { useCache: false }
    )

    assert.ok(labels.includes(decision.label))
    assert.ok(decision.probabilities && typeof decision.probabilities[decision.label] === 'number')
    assert.ok(typeof decision.confidence === 'number' && decision.confidence > 0)

    const executed = agent.act(decision.label)
    assert.equal(executed, true, `Step ${step + 1}: JEV choice ${decision.label} failed to execute`)
  }

  assert.equal(arena.phase, 'victory', `Expected Preset 0 victory, got phase=${arena.phase} on Turn ${arena.turn}`)
  const aliveHeroes = arena.units.filter((u) => u.team === 'ally' && u.alive).length
  assert.equal(aliveHeroes, 3, 'All 3 heroes must survive Preset 0 cleanly')
  assert.ok(capturedRequests.length >= 2, `Expected multi-step JEV playthrough, got ${capturedRequests.length} steps`)
  assert.equal(actedCount, capturedRequests.length)

  // Verify first JEV request carried full structured state and rubric
  const firstReq = capturedRequests[0]
  assert.ok(firstReq)
  assert.ok(typeof firstReq.rubric === 'string' && firstReq.rubric.includes('Crownshard'))
  assert.ok(isRecord(firstReq.stateInput) && firstReq.stateInput.preset === 'causeway')
  assert.ok(firstReq.criteriaKeys.includes('end_turn'))
})

test('Honest 1-step JEV has zero 2-ply spoilers and fails clean 3/3 on a multi-step trap while quiet setup wins Preset 3 3/3', async (t) => {
  const preset3 = createArenaState(3)
  const preset3Agent = createArenaDecisionAgent({
    getArena: () => preset3,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })

  // 1. Turn-1 observation must contain zero 2-ply spoiler strings AND include both decoy & quiet 0-DMG setup
  const initialObs = preset3Agent.observe()
  assert.ok(initialObs && initialObs.ready)
  assert.ok(isRecord(initialObs.state) && initialObs.state.preset === 'prism_gambit')
  for (const opt of initialObs.options) {
    assert.equal(
      opt.description.includes('sets up '),
      false,
      `Option "${opt.id}" must not contain 2-ply lookahead spoilers: ${opt.description}`
    )
  }

  const quietSetupOption = initialObs.options.find((o) => o.id === 'card:deploy_pulse:5,3')
  assert.ok(quietSetupOption, 'Turn-1 options must include quiet 0-DMG setup Deploy Pulse @ (5,3)')
  assert.equal(
    quietSetupOption.description.includes('KO') || quietSetupOption.description.includes('CHAIN'),
    false,
    `Quiet 0-DMG setup must be described honestly without 2-ply spoilers, got: ${quietSetupOption.description}`
  )

  // 2. Drive a multi-step trap stage (frostspire_pass) through honest 1-step JEV protocol: must FAIL clean 3/3!
  const arena = createArenaStateForCampaignStage('frostspire_pass')
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })
  t.mock.method(globalThis, 'fetch', async (_url: string | URL | Request, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : ''
    const body: unknown = JSON.parse(rawBody)
    assert.ok(isRecord(body) && isRecord(body.questions) && isRecord(body.state))
    const labelQ = body.questions.label
    assert.ok(isRecord(labelQ) && labelQ.type === 'choice' && isRecord(labelQ.criteria))

    const criteriaKeys = Object.keys(labelQ.criteria)
    let maxScore = -Infinity
    let bestId = criteriaKeys[0] ?? 'end_turn'
    const scores: Array<readonly [string, number]> = []
    for (const id of criteriaKeys) {
      const rawDesc: unknown = labelQ.criteria[id]
      const desc = typeof rawDesc === 'string' ? rawDesc : id
      assert.equal(desc.includes('sets up '), false, `No 2-ply spoiler allowed in JEV criteria: ${desc}`)
      const s = scoreJevCriteriaForTest(id, desc)
      scores.push([id, s])
      if (s > maxScore) {
        maxScore = s
        bestId = id
      }
    }

    let sumW = 0
    const weighted: Array<readonly [string, number]> = []
    for (const [id, s] of scores) {
      const w = Math.exp(Math.max(-18, (s - maxScore) / 80))
      weighted.push([id, w])
      sumW += w
    }
    const probabilities: Record<string, number> = {}
    for (const [id, w] of weighted) {
      probabilities[id] = Number((w / (sumW || 1)).toFixed(4))
    }

    const evidenceArr = Array.isArray(body.state.evidence) ? body.state.evidence : []
    const answers: Record<string, unknown> = {
      label: {
        type: 'choice',
        choice: bestId,
        confidence: Math.min(0.99, Math.max(0.55, probabilities[bestId] ?? 0.9)),
        probabilities
      }
    }
    for (let i = 0; i < evidenceArr.length; i++) {
      const ev = evidenceArr[i]
      const val = isRecord(ev) ? ev.value : false
      answers[`evidence_${i}`] = {
        type: 'noul',
        noul: val === true || (typeof val === 'number' && val > 0) ? 0.91 : 0.14
      }
    }

    return Response.json({
      model: 'jev-1.14.0',
      answers,
      usage: { input_tokens: 280, output_tokens: 44 }
    })
  })

  const maxSteps = 22
  const maxTurns = 5
  for (let step = 0; step < maxSteps && arena.phase === 'player' && arena.turn <= maxTurns; step++) {
    const obs = agent.observe()
    if (!obs || !obs.ready || obs.options.length === 0) break
    if (obs.options.length === 1) {
      assert.equal(agent.act(obs.options[0].id), true)
      continue
    }
    const labels = obs.options.map((o) => o.id)
    const criteria = Object.fromEntries(obs.options.map((o) => [o.id, o.description]))
    const api = createDecisionApi({
      provider: 'jev',
      token: 'test-key',
      labels,
      rubric: obs.rubric,
      criteria,
      maxRequests: 1,
      maxRequestBytes: 32_768,
      maxResponseBytes: 32_768
    })
    const decision = await api.decideDetailed(
      {
        input: obs.state,
        evidence: obs.evidence.map((e) => ({ id: e.id, value: e.value }))
      },
      { useCache: false }
    )
    assert.equal(agent.act(decision.label), true)
  }

  const jevAliveHeroes = arena.units.filter((u) => u.team === 'ally' && u.alive).length
  const jevCleanWin = arena.phase === 'victory' && jevAliveHeroes === 3
  assert.equal(
    jevCleanWin,
    false,
    `Honest 1-step JEV must NOT cleanly beat frostspire_pass; got phase=${arena.phase}, alive=${jevAliveHeroes}/3`
  )
  assert.ok(jevAliveHeroes < 3, `Expected 1-step JEV to lose at least one hero to the trap, got ${jevAliveHeroes}/3`)

  // 3. Multi-step Human Quiet-Setup Line wins 3/3 cleanly!
  const humanArena = createArenaState(3)
  const quietHumanLine: readonly ArenaAction[] = [
    { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 5, row: 5 },
    { kind: 'end_turn' },
    { kind: 'card', cardId: 'gale_shift', col: 2, row: 1, dir: 'e' },
    { kind: 'card', cardId: 'deploy_pulse', col: 5, row: 2 },
    { kind: 'skill', unitId: 'hero_lyra', skillIndex: 0, col: 5, row: 5 },
    { kind: 'end_turn' }
  ]
  for (const action of quietHumanLine) {
    assert.equal(executeArenaAction(humanArena, action).valid, true)
  }
  assert.equal(humanArena.phase, 'victory')
  assert.equal(humanArena.units.filter((u) => u.team === 'ally' && u.alive).length, 3)
})

test('Arena Decision Agent: suppresses repeated no-op Prism Twist spins while preserving beam-bending twists', () => {
  // Preset 1 has Prism at (2,3) whose first twist bends Bone Archer into Pulse (2,2) (high value),
  // and after that twist, spinning (2,3) again has no immediate telegraph gain.
  const arena = createArenaState(1)
  const agent = createArenaDecisionAgent({
    getArena: () => arena,
    getScreen: () => 'arena',
    enterArena: () => {},
    onActed: () => {}
  })

  const obs1 = agent.observe()
  assert.ok(obs1 && obs1.ready)
  const firstTwist = obs1.options.find((o) => o.id === 'card:prism_twist:2,3')
  assert.ok(firstTwist, 'beam-bending Prism Twist (2,3) must be offered')
  assert.equal(
    firstTwist.description.includes('no immediate telegraph gain'),
    false,
    'beam-bending Prism Twist must not be tagged as no-op'
  )

  // Execute the valuable twist
  assert.equal(agent.act('card:prism_twist:2,3'), true)

  // Immediately after twisting (2,3), a second consecutive twist on (2,3) has no immediate gain
  // and must be suppressed to prevent 360-degree spin loops.
  const obs2 = agent.observe()
  assert.ok(obs2 && obs2.ready)
  const repeatTwist = obs2.options.find((o) => o.id === 'card:prism_twist:2,3')
  assert.equal(
    repeatTwist,
    undefined,
    'consecutive no-op Prism Twist on the same tile must be suppressed'
  )
})
