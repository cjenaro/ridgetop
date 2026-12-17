import type {
  DecisionAgentAdapter,
  DecisionAgentEvidence,
  DecisionAgentObservation,
  DecisionAgentOption
} from 'ridgetop/testing'
import {
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_USABLE_CARD_BY_ID,
  ARENA_PULSE_BLAST_DMG,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  listLegalArenaActions,
  previewArenaAction,
  executeArenaAction
} from './arena-sim.ts'
import type {
  ArenaAction,
  ArenaActionPreview,
  ArenaLegalAction,
  ArenaProjectedTelegraph,
  ArenaShard,
  ArenaState,
  ArenaUnit
} from './arena-sim.ts'

export interface ArenaDecisionAgentHost {
  readonly getArena: () => ArenaState | null
  readonly getScreen?: () => string
  readonly enterArena: () => void
  readonly restartArena?: (presetIndex?: number) => void
  readonly onActed: () => void
}

interface ArenaSnapshotToken {
  readonly arena: ArenaState
  readonly presetIndex: number
  readonly turn: number
  readonly phase: ArenaState['phase']
  readonly ap: number
  readonly prismTwistsUsed: number
  readonly usedCardsSignature: string
  readonly undoStackLength: number
  readonly unitsSignature: string
  readonly shardsSignature: string
}

type TacticalBucket =
  | 'end_turn'
  | 'ko_or_combo'
  | 'prism_action'
  | 'pulse_action'
  | 'force_skill'
  | 'gale_shift'
  | 'move'

interface TelegraphSummary {
  readonly allyThreatDmg: number
  readonly allyThreatKos: number
  readonly enemyFfDmg: number
  readonly enemyFfKos: number
  readonly pulseTraps: number
  readonly prismBendCount: number
  readonly hitsBySource: ReadonlyMap<string, TelegraphImpactSummary>
}

interface TelegraphImpactSummary {
  readonly sourceId: string
  readonly sourceName: string
  readonly beat: 1 | 2 | 3
  readonly kind: 'melee' | 'line' | 'aoe'
  readonly damage: number
  readonly bends: number
  readonly hitTeam: 'ally' | 'enemy' | 'pulse' | 'prism' | 'none'
  readonly hitName: string
  readonly hitId: string
  readonly lethal: boolean
  readonly pulseEnemyBlasts: readonly string[]
  readonly pulseEnemyKos: readonly string[]
  readonly pulseAllyBlasts: readonly string[]
}

interface ScoredArenaCandidate {
  readonly id: string
  readonly legal: ArenaLegalAction
  readonly preview: ArenaActionPreview
  readonly bucket: TacticalBucket
  readonly score: number
  readonly label: string
  readonly description: string
  readonly causesKo: boolean
  readonly causesVictory: boolean
  readonly setsUpFriendlyFire: boolean
  readonly heroOrCardKey: string
}

const MAX_RANKED_OPTIONS = 16
const MAX_MOVES_IN_SELECTION = 3
const MAX_DEPLOYS_IN_SELECTION = 4

const ARENA_TACTICAL_RUBRIC =
  'Select the best tactical action in Crownshard Shard Arena to defeat all enemies while keeping all heroes alive. ' +
  'Prioritize: (1) instant Chasm/Cliff KOs and Pulse Shard chain detonations, ' +
  '(2) bending enemy line telegraphs with Prism Shards (Deploy Prism, or 0 AP Prism Twist ONLY when its preview shows a beam bend, friendly fire, Pulse trap, or reduced ally threat — never pick a no-op Prism Twist), ' +
  '(3) neutralizing threats to allies via forced movement or repositioning, ' +
  '(4) using hero skills and AP cards before ending turn. Choose end_turn when it wins via friendly fire or once all threats are neutralized and heroes have acted.'

function captureArenaToken(arena: ArenaState): ArenaSnapshotToken {
  const unitsSignature = arena.units
    .map((u) => `${u.id}:${u.col},${u.row}:${u.hp}:${u.alive ? 1 : 0}:${u.moved ? 1 : 0}:${u.acted ? 1 : 0}:${u.facing}`)
    .join(';')
  const shardsSignature = arena.shards
    .map((s) => `${s.id}:${s.kind}:${s.col},${s.row}:${s.facing}`)
    .join(';')

  return {
    arena,
    presetIndex: arena.presetIndex,
    turn: arena.turn,
    phase: arena.phase,
    ap: arena.ap,
    prismTwistsUsed: arena.prismTwistsUsed,
    usedCardsSignature: arena.usedCardsThisTurn.join(','),
    undoStackLength: arena.undoStack.length,
    unitsSignature,
    shardsSignature
  }
}

function tokensMatch(a: ArenaSnapshotToken, b: ArenaSnapshotToken): boolean {
  return (
    a.arena === b.arena &&
    a.presetIndex === b.presetIndex &&
    a.turn === b.turn &&
    a.phase === b.phase &&
    a.ap === b.ap &&
    a.prismTwistsUsed === b.prismTwistsUsed &&
    a.usedCardsSignature === b.usedCardsSignature &&
    a.undoStackLength === b.undoStackLength &&
    a.unitsSignature === b.unitsSignature &&
    a.shardsSignature === b.shardsSignature
  )
}

function isChasmTile(state: ArenaState, col: number, row: number): boolean {
  const cell = state.cells[row]?.[col]
  if (!cell) return false
  return cell.terrain === 'void' || cell.terrain === 'water' || cell.terrain === 'lava'
}

function inspectPulseNeighbors(
  state: ArenaState,
  shard: ArenaShard
): {
  readonly enemyNames: string[]
  readonly enemyKoNames: string[]
  readonly allyNames: string[]
  readonly chainPulses: number
} {
  const enemyNames: string[] = []
  const enemyKoNames: string[] = []
  const allyNames: string[] = []
  let chainPulses = 0

  const offsets: readonly (readonly [number, number])[] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0]
  ]

  for (const [dc, dr] of offsets) {
    const nc = shard.col + dc
    const nr = shard.row + dr
    if (nc < 0 || nc >= state.cols || nr < 0 || nr >= state.rows) continue
    const unit = getArenaUnitAt(state, nc, nr)
    if (unit) {
      const pushCol = nc + dc
      const pushRow = nr + dr
      const intoChasm = isChasmTile(state, pushCol, pushRow)
      const lethal = intoChasm || unit.hp <= ARENA_PULSE_BLAST_DMG
      if (unit.team === 'enemy') {
        enemyNames.push(unit.name)
        if (lethal) enemyKoNames.push(unit.name)
      } else {
        allyNames.push(unit.name)
      }
      continue
    }
    const adjShard = getArenaShardAt(state, nc, nr)
    if (adjShard && adjShard.kind === 'pulse') {
      chainPulses += 1
    }
  }

  return { enemyNames, enemyKoNames, allyNames, chainPulses }
}

function analyzeTelegraphs(
  state: ArenaState,
  projected: readonly ArenaProjectedTelegraph[]
): TelegraphSummary {
  let allyThreatDmg = 0
  let allyThreatKos = 0
  let enemyFfDmg = 0
  let enemyFfKos = 0
  let pulseTraps = 0
  let prismBendCount = 0
  const hitsBySource = new Map<string, TelegraphImpactSummary>()

  for (const proj of projected) {
    const source = getArenaUnit(state, proj.unitId)
    if (!source || !source.alive) continue
    const bends = proj.trace.bends.length
    if (bends > 0) prismBendCount += 1

    if (proj.trace.hitUnitId) {
      const hitUnit = getArenaUnit(state, proj.trace.hitUnitId)
      if (hitUnit && hitUnit.alive) {
        const dmg = proj.telegraph.damage
        const lethal = hitUnit.hp <= dmg
        if (hitUnit.team === 'ally') {
          allyThreatDmg += dmg
          if (lethal) allyThreatKos += 1
        } else {
          enemyFfDmg += dmg
          if (lethal) enemyFfKos += 1
        }
        hitsBySource.set(source.id, {
          sourceId: source.id,
          sourceName: source.name,
          beat: proj.beat,
          kind: proj.telegraph.kind,
          damage: dmg,
          bends,
          hitTeam: hitUnit.team,
          hitName: hitUnit.name,
          hitId: hitUnit.id,
          lethal,
          pulseEnemyBlasts: [],
          pulseEnemyKos: [],
          pulseAllyBlasts: []
        })
        continue
      }
    }

    if (proj.trace.hitShardId) {
      const hitShard = state.shards.find((s) => s.id === proj.trace.hitShardId)
      if (hitShard) {
        if (hitShard.kind === 'pulse') {
          const blast = inspectPulseNeighbors(state, hitShard)
          if (blast.enemyNames.length > 0 || blast.chainPulses > 0) {
            pulseTraps += 1
            enemyFfDmg += blast.enemyNames.length * ARENA_PULSE_BLAST_DMG
            enemyFfKos += blast.enemyKoNames.length
          }
          if (blast.allyNames.length > 0) {
            allyThreatDmg += blast.allyNames.length * ARENA_PULSE_BLAST_DMG
          }
          hitsBySource.set(source.id, {
            sourceId: source.id,
            sourceName: source.name,
            beat: proj.beat,
            kind: proj.telegraph.kind,
            damage: proj.telegraph.damage,
            bends,
            hitTeam: 'pulse',
            hitName: `Pulse(${hitShard.col},${hitShard.row})`,
            hitId: hitShard.id,
            lethal: blast.enemyKoNames.length > 0,
            pulseEnemyBlasts: blast.enemyNames,
            pulseEnemyKos: blast.enemyKoNames,
            pulseAllyBlasts: blast.allyNames
          })
          continue
        }
        hitsBySource.set(source.id, {
          sourceId: source.id,
          sourceName: source.name,
          beat: proj.beat,
          kind: proj.telegraph.kind,
          damage: proj.telegraph.damage,
          bends,
          hitTeam: 'prism',
          hitName: `Prism(${hitShard.col},${hitShard.row})`,
          hitId: hitShard.id,
          lethal: false,
          pulseEnemyBlasts: [],
          pulseEnemyKos: [],
          pulseAllyBlasts: []
        })
        continue
      }
    }

    hitsBySource.set(source.id, {
      sourceId: source.id,
      sourceName: source.name,
      beat: proj.beat,
      kind: proj.telegraph.kind,
      damage: proj.telegraph.damage,
      bends,
      hitTeam: 'none',
      hitName: 'empty',
      hitId: '',
      lethal: false,
      pulseEnemyBlasts: [],
      pulseEnemyKos: [],
      pulseAllyBlasts: []
    })
  }

  return {
    allyThreatDmg,
    allyThreatKos,
    enemyFfDmg,
    enemyFfKos,
    pulseTraps,
    prismBendCount,
    hitsBySource
  }
}

function summarizeTelegraphCompact(
  enemy: ArenaUnit,
  summary: TelegraphSummary
): string {
  if (!enemy.telegraph) return 'none'
  const impact = summary.hitsBySource.get(enemy.id)
  if (!impact) return `${enemy.telegraph.kind} ${enemy.telegraph.dir.toUpperCase()}`
  const bendTag = impact.bends > 0 ? ` (${impact.bends}x Prism bend)` : ''
  if (impact.hitTeam === 'ally') {
    return `${impact.kind}${bendTag} -> ${impact.hitName} (-${impact.damage} HP)`
  }
  if (impact.hitTeam === 'enemy') {
    return `${impact.kind}${bendTag} -> FF ${impact.hitName} (-${impact.damage} HP${impact.lethal ? ' KO' : ''})`
  }
  if (impact.hitTeam === 'pulse') {
    const blastNote = impact.pulseEnemyBlasts.length > 0 ? ` blasts ${impact.pulseEnemyBlasts.join(',')}` : ''
    return `${impact.kind}${bendTag} -> ${impact.hitName}${blastNote}`
  }
  return `${impact.kind}${bendTag} -> miss`
}

function buildOptionDescription(
  arena: ArenaState,
  legal: ArenaLegalAction,
  preview: ArenaActionPreview,
  beforeTele: TelegraphSummary,
  afterTele: TelegraphSummary
): string {
  const notes: string[] = []
  const act = legal.action

  if (act.kind === 'end_turn') {
    const enemyKos: string[] = []
    const enemyDmgs: string[] = []
    const allyDmgs: string[] = []
    const allyKos: string[] = []
    for (const d of preview.unitDeltas) {
      const lost = Math.max(0, d.hpBefore - d.hpAfter)
      if (d.team === 'enemy') {
        if (d.aliveBefore && !d.aliveAfter) enemyKos.push(d.name)
        else if (lost > 0) enemyDmgs.push(`${d.name} -${lost}`)
      } else {
        if (d.aliveBefore && !d.aliveAfter) allyKos.push(d.name)
        else if (lost > 0) allyDmgs.push(`${d.name} -${lost}`)
      }
    }
    const bends = preview.events.filter((e) => e.kind === 'enemy_beat' && e.bends.length > 0).length
    const pulses = preview.events.filter((e) => e.kind === 'pulse_detonate').length

    if (preview.afterState.phase === 'victory') {
      notes.push('VICTORY!')
    }
    if (bends > 0) {
      notes.push(`${bends}x Prism bend`)
    }
    if (pulses > 0) {
      notes.push(`${pulses}x Pulse blast`)
    }
    if (enemyKos.length > 0) {
      notes.push(`FF KO: ${enemyKos.join(', ')}`)
    } else if (enemyDmgs.length > 0) {
      notes.push(`FF DMG: ${enemyDmgs.join(', ')}`)
    }
    if (allyKos.length > 0) {
      notes.push(`DANGER ally KO: ${allyKos.join(', ')}`)
    } else if (allyDmgs.length > 0) {
      notes.push(`allies take ${allyDmgs.join(', ')}`)
    } else {
      notes.push('0 ally DMG')
    }
    const heroesReady = arena.units.filter((u) => u.team === 'ally' && u.alive && !u.acted).length
    if (heroesReady > 0 && preview.afterState.phase !== 'victory') {
      notes.push(`${heroesReady} heroes unacted`)
    }
    return `End Turn -> ${notes.join('; ')}`
  }

  // Shard changes (rotation, deploy, slide/swap)
  for (const sd of preview.shardDeltas) {
    if (sd.kind === 'prism' && sd.status === 'changed' && sd.facingBefore !== sd.facingAfter && sd.facingBefore && sd.facingAfter) {
      notes.push(`Prism ${sd.facingBefore.toUpperCase()}->${sd.facingAfter.toUpperCase()}`)
    } else if (sd.status === 'changed' && (sd.fromCol !== sd.toCol || sd.fromRow !== sd.toRow)) {
      notes.push(`moves ${sd.kind} to (${sd.toCol ?? 0},${sd.toRow ?? 0})`)
    } else if (sd.status === 'added') {
      notes.push(`deploys ${sd.kind} at (${sd.toCol ?? 0},${sd.toRow ?? 0})`)
    }
  }

  // Beam bends
  const beamEvent = preview.events.find((e) => e.kind === 'beam' && e.bends.length > 0)
  if (beamEvent && beamEvent.kind === 'beam') {
    notes.push(`beam BENDS x${beamEvent.bends.length}`)
  }

  // Pulse detonations
  const pulseEvents = preview.events.filter((e) => e.kind === 'pulse_detonate')
  if (pulseEvents.length > 0) {
    notes.push(pulseEvents.length > 1 ? `Pulse CHAIN x${pulseEvents.length}` : 'Pulse blast')
  }

  // Unit deltas (enemy KOs, chasm/cliff/wall/collision damage, ally damage)
  const chasmKoIds = new Set<string>()
  const cliffDropIds = new Set<string>()
  const slamIds = new Set<string>()
  for (const ev of preview.events) {
    if (ev.kind === 'chasm_ko') chasmKoIds.add(ev.unitId)
    else if (ev.kind === 'cliff_drop' && ev.subjectKind === 'unit') cliffDropIds.add(ev.subjectId)
    else if ((ev.kind === 'wall_slam' || ev.kind === 'collision') && ev.subjectKind === 'unit') slamIds.add(ev.subjectId)
  }

  for (const d of preview.unitDeltas) {
    const lost = Math.max(0, d.hpBefore - d.hpAfter)
    if (d.team === 'enemy') {
      if (d.aliveBefore && !d.aliveAfter) {
        const tag = chasmKoIds.has(d.unitId) ? 'CHASM KO!' : 'KO!'
        notes.push(`${d.name} ${tag}`)
      } else if (lost > 0) {
        const extra: string[] = []
        if (cliffDropIds.has(d.unitId)) extra.push('cliff')
        if (slamIds.has(d.unitId)) extra.push('slam')
        const extraTag = extra.length > 0 ? ` (${extra.join('+')})` : ''
        notes.push(`${d.name} -${lost} HP${extraTag}`)
      } else if (d.fromCol !== d.toCol || d.fromRow !== d.toRow) {
        notes.push(`${d.name} -> (${d.toCol},${d.toRow})`)
      }
    } else if (d.team === 'ally') {
      if (d.aliveBefore && !d.aliveAfter) {
        notes.push(`ALLY KO ${d.name}!`)
      } else if (lost > 0) {
        notes.push(`ally ${d.name} -${lost} HP`)
      }
    }
  }

  // Telegraph changes (Prism refractions, friendly fire, Pulse traps, threat dodged)
  for (const [sourceId, afterHit] of afterTele.hitsBySource) {
    const beforeHit = beforeTele.hitsBySource.get(sourceId)
    const changed =
      !beforeHit ||
      beforeHit.hitTeam !== afterHit.hitTeam ||
      beforeHit.hitId !== afterHit.hitId ||
      beforeHit.bends !== afterHit.bends

    if (!changed) continue

    if (afterHit.hitTeam === 'enemy') {
      const bendText = afterHit.bends > 0 ? 'beam BENDS into' : 'aims into'
      notes.push(
        `${afterHit.sourceName} ${bendText} ${afterHit.hitName} (${afterHit.damage} DMG FF${afterHit.lethal ? ' KO!' : ''})`
      )
    } else if (afterHit.hitTeam === 'pulse') {
      const bendText = afterHit.bends > 0 ? 'beam BENDS into' : 'hits'
      const blastText =
        afterHit.pulseEnemyKos.length > 0
          ? ` -> ${afterHit.pulseEnemyKos.join(',')} KO!`
          : afterHit.pulseEnemyBlasts.length > 0
            ? ` -> blasts ${afterHit.pulseEnemyBlasts.join(',')}`
            : ''
      notes.push(`${afterHit.sourceName} ${bendText} ${afterHit.hitName}${blastText}`)
    } else if (beforeHit && beforeHit.hitTeam === 'ally' && afterHit.hitTeam === 'none') {
      notes.push(`neutralizes ${afterHit.sourceName} threat (-${beforeHit.damage} ally DMG)`)
    }
  }

  // Fallback threat delta if not already captured per-source
  const threatDelta = beforeTele.allyThreatDmg - afterTele.allyThreatDmg
  if (threatDelta > 0 && !notes.some((n) => n.includes('neutralizes'))) {
    notes.push(`reduces ally threat by ${threatDelta} DMG`)
  } else if (threatDelta < 0) {
    notes.push(`exposes ally to +${-threatDelta} DMG`)
  }

  if (preview.afterState.phase === 'victory') {
    notes.unshift('VICTORY!')
  }

  if (
    act.kind === 'card' &&
    act.cardId === 'prism_twist' &&
    notes.length === 1 &&
    notes[0]?.startsWith('Prism ')
  ) {
    notes.push('no immediate telegraph gain (0 DMG)')
  }

  if (notes.length === 0) {
    return `${legal.label} -> reposition/setup`
  }
  return `${legal.label} -> ${notes.join('; ')}`
}

function classifyBucket(
  legal: ArenaLegalAction,
  preview: ArenaActionPreview,
  enemyKos: number,
  pulseCount: number,
  ffGained: number
): TacticalBucket {
  const act = legal.action
  if (act.kind === 'end_turn') return 'end_turn'
  if (enemyKos > 0 || preview.afterState.phase === 'victory') return 'ko_or_combo'
  if (pulseCount > 0) return 'pulse_action'
  if (act.kind === 'card') {
    if (act.cardId === 'prism_twist' || act.cardId === 'deploy_prism') return 'prism_action'
    if (act.cardId === 'deploy_pulse') return 'pulse_action'
    return 'gale_shift'
  }
  if (ffGained > 0) return 'prism_action'
  if (act.kind === 'skill') return 'force_skill'
  return 'move'
}

function heroOrCardKeyFor(action: ArenaAction): string {
  if (action.kind === 'end_turn') return 'end_turn'
  if (action.kind === 'card') return `card:${action.cardId}`
  if (action.kind === 'move') return `move:${action.unitId}`
  if (action.kind === 'cancel_skill') return `cancel:${action.unitId}`
  return `skill:${action.unitId}:${action.skillIndex}`
}

function scoreAndRankOptions(
  arena: ArenaState,
  beforeTele: TelegraphSummary,
  consecutiveTwistsByTile?: ReadonlyMap<string, number>
): readonly ScoredArenaCandidate[] {
  const legalActions = listLegalArenaActions(arena)
  const scored: ScoredArenaCandidate[] = []

  const livingEnemies = arena.units.filter((u) => u.team === 'enemy' && u.alive)
  const heroesUnacted = arena.units.filter((u) => u.team === 'ally' && u.alive && !u.acted).length
  const baseGoPreview = previewArenaAction(arena, { kind: 'end_turn' })
  let baseGoEnemyKos = 0
  let baseGoEnemyDmg = 0
  let baseGoAllyKos = 0
  let baseGoAllyDmg = 0
  if (baseGoPreview.valid) {
    for (const d of baseGoPreview.unitDeltas) {
      const lost = Math.max(0, d.hpBefore - d.hpAfter)
      if (d.team === 'enemy') {
        if (d.aliveBefore && !d.aliveAfter) baseGoEnemyKos += 1
        baseGoEnemyDmg += lost
      } else {
        if (d.aliveBefore && !d.aliveAfter) baseGoAllyKos += 1
        baseGoAllyDmg += lost
      }
    }
  }

  for (const legal of legalActions) {
    const act = legal.action

    // Quick pre-prune irrelevant deploy tiles far from all enemies, shards, and beam lines
    if (act.kind === 'card' && (act.cardId === 'deploy_prism' || act.cardId === 'deploy_pulse')) {
      const nearInterest =
        livingEnemies.some((e) => Math.abs(e.col - act.col) + Math.abs(e.row - act.row) <= 2 || e.col === act.col || e.row === act.row) ||
        arena.shards.some((s) => Math.abs(s.col - act.col) + Math.abs(s.row - act.row) <= 2)
      if (!nearInterest) continue
    }

    const preview = previewArenaAction(arena, act)
    if (!preview.valid) continue

    const afterTele = analyzeTelegraphs(preview.afterState, preview.projectedTelegraphs)

    let enemyKos = 0
    let allyKos = 0
    let enemyDmg = 0
    let allyDmg = 0
    for (const d of preview.unitDeltas) {
      const lost = Math.max(0, d.hpBefore - d.hpAfter)
      if (d.team === 'enemy') {
        if (d.aliveBefore && !d.aliveAfter) enemyKos += 1
        enemyDmg += lost
      } else {
        if (d.aliveBefore && !d.aliveAfter) allyKos += 1
        allyDmg += lost
      }
    }

    const pulseCount = preview.events.filter((e) => e.kind === 'pulse_detonate').length
    const chasmKos = preview.events.filter((e) => e.kind === 'chasm_ko').length
    const threatReduced = beforeTele.allyThreatDmg - afterTele.allyThreatDmg
    const allyThreatKosReduced = beforeTele.allyThreatKos - afterTele.allyThreatKos
    const ffGained = afterTele.enemyFfDmg - beforeTele.enemyFfDmg
    const ffKosGained = afterTele.enemyFfKos - beforeTele.enemyFfKos
    const pulseTrapsGained = afterTele.pulseTraps - beforeTele.pulseTraps

    let score = 0

    if (act.kind === 'end_turn') {
      if (preview.afterState.phase === 'victory' && allyKos === 0) {
        score = 980 - allyDmg * 30
      } else if (preview.afterState.phase === 'defeat' || allyKos > 0) {
        score = -800
      } else {
        score = 20 + enemyKos * 260 + enemyDmg * 30 - allyDmg * 65 - heroesUnacted * 45 - arena.ap * 15
        if (allyDmg === 0 && heroesUnacted === 0) score += 120
      }
    } else {
      if (preview.afterState.phase === 'victory' && allyKos === 0) {
        score += 950
      }
      score += enemyKos * 320
      score += chasmKos * 60
      score += enemyDmg * 28
      score += pulseCount * 75
      score += threatReduced * 32
      score += allyThreatKosReduced * 110
      score += ffGained * 40
      score += ffKosGained * 220
      score += pulseTrapsGained * 160
      score -= allyKos * 900
      score -= allyDmg * 110

      if (act.kind === 'skill') {
        const afterGo = previewArenaAction(preview.afterState, { kind: 'end_turn' })
        if (afterGo.valid) {
          let afterGoEnemyKos = 0
          let afterGoEnemyDmg = 0
          let afterGoAllyKos = 0
          let afterGoAllyDmg = 0
          for (const d of afterGo.unitDeltas) {
            const lost = Math.max(0, d.hpBefore - d.hpAfter)
            if (d.team === 'enemy') {
              if (d.aliveBefore && !d.aliveAfter) afterGoEnemyKos += 1
              afterGoEnemyDmg += lost
            } else {
              if (d.aliveBefore && !d.aliveAfter) afterGoAllyKos += 1
              afterGoAllyDmg += lost
            }
          }
          const gainedEnemyKos = afterGoEnemyKos - baseGoEnemyKos
          const gainedEnemyDmg = afterGoEnemyDmg - baseGoEnemyDmg
          const preventedAllyKos = baseGoAllyKos - afterGoAllyKos
          const preventedAllyDmg = baseGoAllyDmg - afterGoAllyDmg
          if (afterGo.afterState.phase === 'victory' && afterGoAllyKos === 0) {
            score += 900
          }
          score += gainedEnemyKos * 300
          score += gainedEnemyDmg * 26
          score += preventedAllyKos * 240
          score += preventedAllyDmg * 32
        }
      }

      if (act.kind === 'move') {
        // Honest 1-step tie-breaker for closing distance to nearest enemy (no 2-ply lookahead)
        const movedUnit = getArenaUnit(preview.afterState, act.unitId)
        const origUnit = getArenaUnit(arena, act.unitId)
        if (movedUnit && origUnit && livingEnemies.length > 0) {
          let distBefore = 99
          let distAfter = 99
          for (const e of livingEnemies) {
            const db = Math.abs(e.col - origUnit.col) + Math.abs(e.row - origUnit.row)
            const da = Math.abs(e.col - movedUnit.col) + Math.abs(e.row - movedUnit.row)
            if (db < distBefore) distBefore = db
            if (da < distAfter) distAfter = da
          }
          score += (distBefore - distAfter) * 6
        }
      }

      if (act.kind === 'card') {
        const spec = ARENA_USABLE_CARD_BY_ID[act.cardId]
        // 0-AP prism twist: honest 1-step evaluation only (no 2-ply lookahead)
        if (act.cardId === 'prism_twist') {
          const tileKey = `${act.col},${act.row}`
          const priorTwists = consecutiveTwistsByTile?.get(tileKey) ?? 0
          const hasImmediateGain = threatReduced > 0 || ffGained > 0 || pulseTrapsGained > 0
          // Never allow a 4th consecutive twist on the same prism (full 360° cycle),
          // and suppress repeated no-op twists on a prism that already produced no gain.
          if (priorTwists >= 3 || (!hasImmediateGain && priorTwists >= 1)) {
            continue
          }
          if (!hasImmediateGain) {
            score -= 65
          }
        } else {
          // Small AP conservation bias so free hero skills beat spending AP for identical low value
          score -= (spec ? spec.cost : 1) * 8
          if ((act.cardId === 'deploy_prism' || act.cardId === 'deploy_pulse') && threatReduced <= 0 && ffGained <= 0 && pulseTrapsGained <= 0) {
            // Slight bonus for deploying a Pulse right next to an enemy
            if (act.cardId === 'deploy_pulse') {
              const adjEnemy = livingEnemies.some((e) => Math.abs(e.col - act.col) + Math.abs(e.row - act.row) === 1)
              if (adjEnemy) score += 45
            }
          }
        }
      }
    }

    const bucket = classifyBucket(legal, preview, enemyKos, pulseCount, ffGained + pulseTrapsGained)
    const description = buildOptionDescription(arena, legal, preview, beforeTele, afterTele)

    scored.push({
      id: legal.id,
      legal,
      preview,
      bucket,
      score: Math.round(score),
      label: legal.label,
      description,
      causesKo: enemyKos > 0 || preview.afterState.phase === 'victory',
      causesVictory: preview.afterState.phase === 'victory',
      setsUpFriendlyFire: ffGained > 0 || pulseTrapsGained > 0,
      heroOrCardKey: heroOrCardKeyFor(act)
    })
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)))

  // Diverse top-K selection (always include end_turn + top candidates across tactical buckets)
  const selected: ScoredArenaCandidate[] = []
  const selectedIds = new Set<string>()
  const keyCounts = new Map<string, number>()
  let moveCount = 0
  let deployCount = 0

  const tryAdd = (cand: ScoredArenaCandidate, relaxLimits = false): boolean => {
    if (selectedIds.has(cand.id)) return false
    if (selected.length >= MAX_RANKED_OPTIONS) return false
    if (!relaxLimits) {
      if (cand.legal.action.kind === 'move' && moveCount >= MAX_MOVES_IN_SELECTION) return false
      if (
        cand.legal.action.kind === 'card' &&
        (cand.legal.action.cardId === 'deploy_prism' || cand.legal.action.cardId === 'deploy_pulse') &&
        deployCount >= MAX_DEPLOYS_IN_SELECTION
      ) {
        return false
      }
      const existingForKey = keyCounts.get(cand.heroOrCardKey) ?? 0
      if (existingForKey >= 2) return false
    }
    selected.push(cand)
    selectedIds.add(cand.id)
    keyCounts.set(cand.heroOrCardKey, (keyCounts.get(cand.heroOrCardKey) ?? 0) + 1)
    if (cand.legal.action.kind === 'move') moveCount += 1
    if (
      cand.legal.action.kind === 'card' &&
      (cand.legal.action.cardId === 'deploy_prism' || cand.legal.action.cardId === 'deploy_pulse')
    ) {
      deployCount += 1
    }
    return true
  }

  // 1. Always reserve end_turn
  const endTurnCand = scored.find((c) => c.bucket === 'end_turn')
  if (endTurnCand) {
    tryAdd(endTurnCand, true)
  }

  // 2. Seed diversity: top 2 from each non-end_turn bucket (preferring score > -100)
  const bucketOrder: readonly TacticalBucket[] = [
    'ko_or_combo',
    'prism_action',
    'pulse_action',
    'force_skill',
    'gale_shift',
    'move'
  ]
  for (const bucket of bucketOrder) {
    let added = 0
    for (const cand of scored) {
      if (cand.bucket !== bucket) continue
      if (cand.score < -150 && added > 0) continue
      if (tryAdd(cand)) {
        added += 1
        if (added >= 2) break
      }
    }
  }

  // 2b. Ensure each available tactic card kind (including quiet deploy/shift setups) gets representation.
  // Never force-inject a no-op prism_twist (score <= 0) just to fill diversity.
  const cardKeys: readonly string[] = [
    'card:deploy_prism',
    'card:deploy_pulse',
    'card:gale_shift',
    'card:prism_twist'
  ]
  for (const cardKey of cardKeys) {
    if ((keyCounts.get(cardKey) ?? 0) > 0) continue
    const cardCand = scored.find((c) => c.heroOrCardKey === cardKey)
    if (cardCand && (cardKey !== 'card:prism_twist' || cardCand.score > 0)) {
      tryAdd(cardCand)
    }
  }

  // 3. Fill remaining slots up to MAX_RANKED_OPTIONS by highest heuristic score
  for (const cand of scored) {
    if (selected.length >= MAX_RANKED_OPTIONS) break
    tryAdd(cand)
  }

  // 4. If still under 12 and more legal actions exist, relax per-key limits slightly
  if (selected.length < 12) {
    for (const cand of scored) {
      if (selected.length >= MAX_RANKED_OPTIONS) break
      tryAdd(cand, true)
    }
  }

  selected.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)))
  return selected
}

/**
 * Create a Ridgetop Decision Agent adapter for Crownshard's Shard Arena (Slice 1).
 * Exposes ranked legal Force & Shard candidates with exact deterministic preview outcomes,
 * structured battlefield state, and tactical evidence signals for JEV, Clef, OpenAI, or Local models.
 */
export function createArenaDecisionAgent(host: ArenaDecisionAgentHost): DecisionAgentAdapter {
  let latestChoices = new Map<string, ArenaLegalAction>()
  let latestSnapshot: ArenaSnapshotToken | null = null
  const consecutiveTwistsByTile = new Map<string, number>()
  let twistArenaRef: ArenaState | null = null
  let twistTurn = -1

  const clearSnapshot = () => {
    latestChoices.clear()
    latestSnapshot = null
  }

  const resetTwistTracking = () => {
    consecutiveTwistsByTile.clear()
    twistArenaRef = null
    twistTurn = -1
  }

  return {
    name: 'Crownshard Shard Arena Agent',
    description: 'Turn-based Force & Shard Arena tactics adapter for Ridgetop Testing Studio and Decision APIs',
    stepIntervalMs: 750,
    ensurePlayable() {
      const arena = host.getArena()
      const screen = host.getScreen?.()
      if (!arena || (screen !== undefined && screen !== 'arena')) {
        clearSnapshot()
        resetTwistTracking()
        host.enterArena()
        host.onActed()
        return
      }
      if (arena.phase === 'victory' || arena.phase === 'defeat') {
        clearSnapshot()
        resetTwistTracking()
        if (host.restartArena) {
          host.restartArena(arena.presetIndex)
        } else {
          host.enterArena()
        }
        host.onActed()
      }
    },
    observe(): DecisionAgentObservation {
      const arena = host.getArena()
      const screen = host.getScreen?.()
      if (!arena || (screen !== undefined && screen !== 'arena')) {
        clearSnapshot()
        return {
          ready: false,
          status: screen ? `On ${screen} screen` : 'Not in Shard Arena',
          summary: 'Enter the Shard Arena to begin tactical Force & Prism combat.',
          rubric: '',
          state: { screen: screen ?? 'none', inArena: false },
          options: [],
          evidence: []
        }
      }

      const allies = arena.units.filter((u) => u.team === 'ally')
      const aliveAllies = allies.filter((u) => u.alive)
      const aliveEnemies = arena.units.filter((u) => u.team === 'enemy' && u.alive)

      if (arena.phase === 'victory' || arena.phase === 'defeat') {
        clearSnapshot()
        return {
          ready: false,
          status: arena.phase === 'victory' ? 'Arena Victory!' : 'Arena Defeat',
          summary:
            `${arena.title} ended (${arena.phase}) on Turn ${arena.turn} · ` +
            `${aliveAllies.length}/${allies.length} heroes alive · ${aliveEnemies.length} enemies remaining.`,
          rubric: '',
          state: {
            screen: screen ?? 'arena',
            preset: arena.presetId,
            turn: arena.turn,
            phase: arena.phase,
            aliveHeroes: aliveAllies.length,
            aliveEnemies: aliveEnemies.length
          },
          options: [],
          evidence: []
        }
      }

      if (arena !== twistArenaRef || arena.turn !== twistTurn) {
        consecutiveTwistsByTile.clear()
        twistArenaRef = arena
        twistTurn = arena.turn
      }

      const projectedTelegraphs = getProjectedTelegraphs(arena)
      const teleSummary = analyzeTelegraphs(arena, projectedTelegraphs)
      const ranked = scoreAndRankOptions(arena, teleSummary, consecutiveTwistsByTile)

      latestChoices = new Map()
      latestSnapshot = captureArenaToken(arena)

      const options: DecisionAgentOption[] = ranked.map((cand) => {
        latestChoices.set(cand.id, cand.legal)
        return {
          id: cand.id,
          label: cand.label,
          description: cand.description,
          category: cand.bucket,
          heuristicScore: cand.score
        }
      })

      const heroesReadyToAct = aliveAllies.filter((h) => !h.acted).length
      const koAvailable = ranked.some((c) => c.causesKo)
      const ffOpportunity =
        teleSummary.enemyFfDmg > 0 ||
        teleSummary.pulseTraps > 0 ||
        ranked.some((c) => c.setsUpFriendlyFire)

      const evidence: DecisionAgentEvidence[] = [
        { id: 'allies_threatened', label: 'Allies Threatened by Telegraphs', value: teleSummary.allyThreatDmg > 0 },
        { id: 'friendly_fire_opportunity', label: 'Friendly-Fire or Pulse Trap Available', value: ffOpportunity },
        { id: 'ko_available', label: 'Immediate Enemy KO Available', value: koAvailable },
        { id: 'active_shards', label: 'Active Shards on Board', value: arena.shards.length },
        { id: 'heroes_ready', label: 'Heroes Ready to Act', value: heroesReadyToAct }
      ]

      return {
        ready: options.length > 0,
        status: `${arena.title} · Turn ${arena.turn} (${arena.ap}/${arena.maxAp} AP)`,
        summary:
          `Turn ${arena.turn} · ${aliveAllies.length}/3 heroes alive (${heroesReadyToAct} ready) · ` +
          `${aliveEnemies.length} enemies · ${arena.shards.length} shards · ` +
          `ally threat ${teleSummary.allyThreatDmg} DMG · enemy FF ${teleSummary.enemyFfDmg} DMG`,
        rubric: ARENA_TACTICAL_RUBRIC,
        state: {
          screen: screen ?? 'arena',
          preset: arena.presetId,
          turn: arena.turn,
          ap: arena.ap,
          maxAp: arena.maxAp,
          enemyTelegraphDmg: ARENA_ENEMY_TELEGRAPH_DMG,
          heroes: aliveAllies.map((h) => ({
            id: h.id,
            name: h.name,
            hp: h.hp,
            maxHp: h.maxHp,
            pos: [h.col, h.row],
            moved: h.moved,
            acted: h.acted
          })),
          enemies: aliveEnemies.map((e) => ({
            id: e.id,
            name: e.name,
            hp: e.hp,
            maxHp: e.maxHp,
            pos: [e.col, e.row],
            beat: e.beat ?? 0,
            telegraph: summarizeTelegraphCompact(e, teleSummary)
          })),
          shards: arena.shards.map((s) => ({
            id: s.id,
            kind: s.kind,
            pos: [s.col, s.row],
            facing: s.facing
          }))
        },
        options,
        evidence
      }
    },
    act(choiceId: string): boolean {
      const screen = host.getScreen?.()
      if (screen !== undefined && screen !== 'arena') {
        clearSnapshot()
        return false
      }

      const chosen = latestChoices.get(choiceId)
      const snapshot = latestSnapshot
      clearSnapshot()
      if (!chosen || !snapshot) return false

      const arena = host.getArena()
      if (!arena || arena.phase !== 'player') return false

      const currentToken = captureArenaToken(arena)
      if (!tokensMatch(snapshot, currentToken)) return false

      const res = executeArenaAction(arena, chosen.action)
      if (!res.valid) return false

      if (chosen.action.kind === 'card' && chosen.action.cardId === 'prism_twist') {
        const tileKey = `${chosen.action.col},${chosen.action.row}`
        consecutiveTwistsByTile.set(tileKey, (consecutiveTwistsByTile.get(tileKey) ?? 0) + 1)
      } else {
        consecutiveTwistsByTile.clear()
      }

      host.onActed()
      return true
    }
  }
}
