import {
  ARENA_USABLE_CARD_BY_ID,
  executeArenaAction,
  getArenaMoveTiles,
  getArenaUnit,
  getArenaUnitAt,
  getProjectedTelegraphs,
  listLegalArenaActions,
  traceBeamPath
} from './arena-sim.ts'
import type {
  ArenaAction,
  ArenaProjectedTelegraph,
  ArenaSimEvent,
  ArenaState,
  ArenaUnit
} from './arena-sim.ts'
import { facingVector } from './types.ts'
import type { FacingDir } from './types.ts'
import { createArenaStateFromBlueprint } from './arena-level-blueprint.ts'
import type { ArenaLevelBlueprint } from './arena-level-blueprint.ts'
import {
  aliveAlliesCount,
  applyActionFast,
  isCleanVictory,
  isSkillAllowed,
  outcomeText,
  prioritizeLegalActions,
  summarizeDeltas
} from './arena-level-search.ts'
import type { DeltaSummary } from './arena-level-search.ts'

// ============================================================================
// Evaluator 1: Naive Greedy (ignores Shards, cards, telegraphs)
// ============================================================================

export function runNaiveGreedy(initial: ArenaState, blueprint: ArenaLevelBlueprint): { readonly winsClean: boolean; readonly outcome: string } {
  const state = createArenaStateFromBlueprint(blueprint)
  const initialHeroes = aliveAlliesCount(initial)
  const maxTurns = 8
  const dirs: readonly FacingDir[] = ['n', 'e', 's', 'w']

  for (let t = 0; t < maxTurns && state.phase === 'player'; t++) {
    const heroIds = state.units.filter((u) => u.team === 'ally' && u.alive).map((u) => u.id)
    for (const heroId of heroIds) {
      if (state.phase !== 'player') break
      const hero = getArenaUnit(state, heroId)
      if (!hero || !hero.alive) continue
      const enemies = state.units.filter((u) => u.team === 'enemy' && u.alive)
      if (enemies.length === 0) break

      let nearest = enemies[0]
      let nearestDist = 99
      for (const enemy of enemies) {
        const d = Math.abs(enemy.col - hero.col) + Math.abs(enemy.row - hero.row)
        if (d < nearestDist) {
          nearest = enemy
          nearestDist = d
        }
      }
      if (!nearest) continue

      if (!hero.moved) {
        const moveTiles = getArenaMoveTiles(state, hero.id)
        let bestMove = { col: hero.col, row: hero.row, dist: nearestDist }
        for (const tile of moveTiles) {
          const d = Math.abs(nearest.col - tile.col) + Math.abs(nearest.row - tile.row)
          if (d < bestMove.dist) {
            bestMove = { col: tile.col, row: tile.row, dist: d }
          }
        }
        if (bestMove.col !== hero.col || bestMove.row !== hero.row) {
          executeArenaAction(state, { kind: 'move', unitId: hero.id, col: bestMove.col, row: bestMove.row })
        }
      }

      if (hero.acted) continue
      let chosenSkill: ArenaAction | null = null
      if (hero.heroKey === 'aldric') {
        let adjacentEnemy: ArenaUnit | undefined
        for (const dir of dirs) {
          const [dc, dr] = facingVector(dir)
          const target = getArenaUnitAt(state, hero.col + dc, hero.row + dr)
          if (target && target.team === 'enemy') {
            adjacentEnemy = target
            break
          }
        }
        if (adjacentEnemy) {
          if (isSkillAllowed(state, 1)) {
            chosenSkill = { kind: 'skill', unitId: hero.id, skillIndex: 1, col: adjacentEnemy.col, row: adjacentEnemy.row }
          } else if (isSkillAllowed(state, 0)) {
            chosenSkill = { kind: 'skill', unitId: hero.id, skillIndex: 0, col: adjacentEnemy.col, row: adjacentEnemy.row }
          }
        }
      } else if (hero.heroKey === 'vesper') {
        if (isSkillAllowed(state, 0)) {
          outer: for (let row = 0; row < state.rows; row++) {
            for (let col = 0; col < state.cols; col++) {
              const dist = Math.abs(col - hero.col) + Math.abs(row - hero.row)
              if (dist < 1 || dist > 3) continue
              const target = getArenaUnitAt(state, col, row)
              if (target && target.team === 'enemy') {
                chosenSkill = { kind: 'skill', unitId: hero.id, skillIndex: 0, col, row }
                break outer
              }
            }
          }
        }
      } else if (hero.heroKey === 'lyra') {
        if (isSkillAllowed(state, 0)) {
          for (const dir of dirs) {
            const [dc, dr] = facingVector(dir)
            const nc = hero.col + dc
            const nr = hero.row + dr
            if (nc < 0 || nc >= state.cols || nr < 0 || nr >= state.rows) continue
            const trace = traceBeamPath(state, hero.col, hero.row, dir, 4)
            if (trace.bends.length === 0 && trace.hitUnitId) {
              const hit = getArenaUnit(state, trace.hitUnitId)
              if (hit && hit.team === 'enemy') {
                chosenSkill = { kind: 'skill', unitId: hero.id, skillIndex: 0, col: nc, row: nr }
                break
              }
            }
          }
        }
      }
      if (chosenSkill) executeArenaAction(state, chosenSkill)
    }
    if (state.phase === 'player') executeArenaAction(state, { kind: 'end_turn' })
  }

  return {
    winsClean: isCleanVictory(state, initialHeroes),
    outcome: outcomeText(state, initialHeroes)
  }
}

// ============================================================================
// Evaluator 2: Honest 1-Step Myopic Agent (no 2-ply lookahead)
// ============================================================================

interface TelegraphMetrics {
  readonly allyThreatDmg: number
  readonly allyThreatKos: number
  readonly enemyFfDmg: number
  readonly enemyFfKos: number
  readonly pulseTraps: number
}

function analyzeProjectedTelegraphs(
  state: ArenaState,
  projected: readonly ArenaProjectedTelegraph[]
): TelegraphMetrics {
  let allyThreatDmg = 0
  let allyThreatKos = 0
  let enemyFfDmg = 0
  let enemyFfKos = 0
  let pulseTraps = 0
  for (const proj of projected) {
    const damage = proj.telegraph.damage
    if (proj.trace.hitUnitId) {
      const unit = getArenaUnit(state, proj.trace.hitUnitId)
      if (!unit) continue
      const lethal = unit.alive && unit.hp <= damage
      if (unit.team === 'ally') {
        allyThreatDmg += damage
        if (lethal) allyThreatKos += 1
      } else {
        enemyFfDmg += damage
        if (lethal) enemyFfKos += 1
      }
    } else if (proj.trace.hitShardId) {
      const shard = state.shards.find((s) => s.id === proj.trace.hitShardId)
      if (shard && shard.kind === 'pulse') pulseTraps += 1
    }
  }
  return { allyThreatDmg, allyThreatKos, enemyFfDmg, enemyFfKos, pulseTraps }
}

function scoreOneStepAction(
  before: ArenaState,
  beforeMetrics: TelegraphMetrics,
  action: ArenaAction,
  after: ArenaState,
  events: readonly ArenaSimEvent[],
  deltas: DeltaSummary,
  projectedAfter: readonly ArenaProjectedTelegraph[]
): number {
  const afterMetrics = analyzeProjectedTelegraphs(after, projectedAfter)
  const enemyKos = deltas.enemyKos
  const allyKos = deltas.allyKos
  const enemyDmg = deltas.enemyDmg
  const allyDmg = deltas.allyDmg

  const pulseCount = events.filter((e) => e.kind === 'pulse_detonate').length
  const chasmKos = events.filter((e) => e.kind === 'chasm_ko').length
  const threatReduced = beforeMetrics.allyThreatDmg - afterMetrics.allyThreatDmg
  const allyThreatKosReduced = beforeMetrics.allyThreatKos - afterMetrics.allyThreatKos
  const ffGained = afterMetrics.enemyFfDmg - beforeMetrics.enemyFfDmg
  const ffKosGained = afterMetrics.enemyFfKos - beforeMetrics.enemyFfKos
  const pulseTrapsGained = afterMetrics.pulseTraps - beforeMetrics.pulseTraps
  const heroesUnacted = before.units.filter((u) => u.team === 'ally' && u.alive && !u.acted).length

  if (action.kind === 'end_turn') {
    if (after.phase === 'victory' && allyKos === 0) {
      return 980 - allyDmg * 30
    }
    if (after.phase === 'defeat' || allyKos > 0) {
      return -800
    }
    let score = 20 + enemyKos * 260 + enemyDmg * 30 - allyDmg * 65 - heroesUnacted * 45 - before.ap * 15
    if (allyDmg === 0 && heroesUnacted === 0) score += 120
    return score
  }

  let score = 0
  if (after.phase === 'victory' && allyKos === 0) score += 950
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

  if (action.kind === 'skill') {
    const baseGo = applyActionFast(before, { kind: 'end_turn' })
    const afterGo = applyActionFast(after, { kind: 'end_turn' })
    if (baseGo && afterGo) {
      const baseD = summarizeDeltas(before, baseGo.afterState)
      const afterD = summarizeDeltas(after, afterGo.afterState)
      const gainedEnemyKos = afterD.enemyKos - baseD.enemyKos
      const gainedEnemyDmg = afterD.enemyDmg - baseD.enemyDmg
      const preventedAllyKos = baseD.allyKos - afterD.allyKos
      const preventedAllyDmg = baseD.allyDmg - afterD.allyDmg
      if (afterGo.afterState.phase === 'victory' && afterD.allyKos === 0) score += 900
      score += gainedEnemyKos * 300
      score += gainedEnemyDmg * 26
      score += preventedAllyKos * 240
      score += preventedAllyDmg * 32
    }
  }

  if (action.kind === 'move') {
    const movedUnit = getArenaUnit(after, action.unitId)
    const origUnit = getArenaUnit(before, action.unitId)
    const enemies = before.units.filter((u) => u.team === 'enemy' && u.alive)
    if (movedUnit && origUnit && enemies.length > 0) {
      let distBefore = 99
      let distAfter = 99
      for (const e of enemies) {
        const db = Math.abs(e.col - origUnit.col) + Math.abs(e.row - origUnit.row)
        const da = Math.abs(e.col - movedUnit.col) + Math.abs(e.row - movedUnit.row)
        if (db < distBefore) distBefore = db
        if (da < distAfter) distAfter = da
      }
      score += (distBefore - distAfter) * 6
    }
  }

  if (action.kind === 'card') {
    const spec = ARENA_USABLE_CARD_BY_ID[action.cardId]
    const cost = spec ? spec.cost : 1
    if (action.cardId === 'prism_twist') {
      if (threatReduced <= 0 && ffGained <= 0 && pulseTrapsGained <= 0) score -= 20
    } else {
      score -= cost * 8
      if ((action.cardId === 'deploy_prism' || action.cardId === 'deploy_pulse') && threatReduced <= 0 && ffGained <= 0 && pulseTrapsGained <= 0) {
        if (action.cardId === 'deploy_pulse') {
          const adjEnemy = before.units.some(
            (u) => u.alive && u.team === 'enemy' && Math.abs(u.col - action.col) + Math.abs(u.row - action.row) === 1
          )
          if (adjEnemy) score += 45
        }
      }
    }
  }

  return score
}

export function runOneStepAgent(
  blueprint: ArenaLevelBlueprint,
  maxTurns = 6,
  maxSteps = 45
): { readonly winsClean: boolean; readonly outcome: string } {
  const state = createArenaStateFromBlueprint(blueprint)
  const initialHeroes = aliveAlliesCount(state)

  for (let step = 0; step < maxSteps; step++) {
    if (state.phase !== 'player' || state.turn > maxTurns) break
    const legal = listLegalArenaActions(state)
    if (legal.length === 0) break
    const candidates = prioritizeLegalActions(state, legal, 16)
    const beforeMetrics = analyzeProjectedTelegraphs(state, getProjectedTelegraphs(state))

    let bestScore = -Infinity
    let bestId = ''
    let bestAction: ArenaAction | null = null
    for (const item of candidates) {
      const applied = applyActionFast(state, item.action)
      if (!applied) continue
      const deltas = summarizeDeltas(state, applied.afterState)
      const projectedAfter = getProjectedTelegraphs(applied.afterState)
      const score = scoreOneStepAction(
        state,
        beforeMetrics,
        item.action,
        applied.afterState,
        applied.events,
        deltas,
        projectedAfter
      )
      if (score > bestScore || (score === bestScore && item.id < bestId)) {
        bestScore = score
        bestId = item.id
        bestAction = item.action
      }
    }
    if (!bestAction) break
    const res = executeArenaAction(state, bestAction)
    if (!res.valid) break
    state.undoStack = []
  }

  return {
    winsClean: isCleanVictory(state, initialHeroes),
    outcome: outcomeText(state, initialHeroes)
  }
}
