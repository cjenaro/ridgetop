import {
  ARENA_USABLE_CARD_BY_ID
} from './arena-content.ts'
import type {
  ArenaAction,
  ArenaActionResult,
  ArenaSimEvent,
  ArenaState
} from './arena-content.ts'
import { resolveEnemyTurn, checkBattleOutcome } from './arena-ai.ts'
import {
  applyImpulseInternal,
  dealUnitDamage,
  detonatePulseShard,
  rotatePrismShard
} from './arena-impulse.ts'
import type { ResolvedPhaseSwap } from './arena-movement.ts'
import {
  getArenaCardTargetTiles,
  getArenaMoveTiles,
  getArenaSkillTargetTiles,
  resolvePhaseSwap
} from './arena-movement.ts'
import {
  getArenaCardEffectiveCost,
  getArenaHeroSkills,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getUnitPerkId,
  hasAliveAllyRelic,
  syncUnitTransform
} from './arena-state.ts'
import { vectorToFacing } from './types.ts'
import type { FacingDir } from './types.ts'

function summarizeEvents(state: ArenaState, action: ArenaAction, events: readonly ArenaSimEvent[]): string {
  const kos = events.filter((e) => e.kind === 'ko').length
  const detonations = events.filter((e) => e.kind === 'pulse_detonate').length
  const slams = events.filter((e) => e.kind === 'wall_slam' || e.kind === 'collision' || e.kind === 'cliff_drop').length
  const parts: string[] = []

  if (action.kind === 'move') {
    parts.push(`Move to (${action.col},${action.row})`)
  } else if (action.kind === 'skill') {
    const caster = getArenaUnit(state, action.unitId)
    const spec = caster ? getArenaHeroSkills(caster)?.[action.skillIndex] : undefined
    parts.push(
      spec
        ? `Queued ${spec.name} (Beat ${spec.beat}) @ (${action.col},${action.row})`
        : `Queued Skill ${action.skillIndex} @ (${action.col},${action.row})`
    )
  } else if (action.kind === 'cancel_skill') {
    const caster = getArenaUnit(state, action.unitId)
    parts.push(caster ? `Cancelled ${caster.name}'s queued skill` : 'Cancelled queued skill')
  } else if (action.kind === 'card') {
    const spec = ARENA_USABLE_CARD_BY_ID[action.cardId]
    parts.push(`${spec ? spec.name : action.cardId} at (${action.col},${action.row})`)
  } else {
    parts.push('GO!')
  }

  if (detonations > 0) parts.push(`${detonations} Pulse blast`)
  if (slams > 0) parts.push(`${slams} impact`)
  if (kos > 0) parts.push(`${kos} KO`)

  return parts.join(' • ')
}

export function applyArenaActionCore(state: ArenaState, action: ArenaAction): ArenaActionResult {
  if (state.phase !== 'player') {
    return { valid: false, events: [], summary: 'Battle already finished' }
  }

  const events: ArenaSimEvent[] = []
  const detonatedPulses = new Set<string>()

  if (action.kind === 'move') {
    const unit = getArenaUnit(state, action.unitId)
    if (!unit || !unit.alive || unit.team !== 'ally' || unit.moved) {
      return { valid: false, events: [], summary: 'Unit cannot move' }
    }
    const legal = getArenaMoveTiles(state, unit.id)
    const allowed = legal.some((t) => t.col === action.col && t.row === action.row)
    if (!allowed) {
      return { valid: false, events: [], summary: 'Destination tile unreachable' }
    }

    const fromCol = unit.col
    const fromRow = unit.row
    unit.col = action.col
    unit.row = action.row
    unit.facing = vectorToFacing(action.col - fromCol, action.row - fromRow, unit.facing)
    unit.moved = true
    if (unit.queuedSkill) {
      unit.queuedSkill = undefined
      unit.acted = false
    }
    state.selectedHeroId = unit.id
    syncUnitTransform(state, unit)

    events.push({
      kind: 'move',
      unitId: unit.id,
      fromCol,
      fromRow,
      toCol: action.col,
      toRow: action.row
    })

    return { valid: true, events, summary: summarizeEvents(state, action, events) }
  }

  if (action.kind === 'cancel_skill') {
    const unit = getArenaUnit(state, action.unitId)
    if (!unit || !unit.alive || unit.team !== 'ally' || !unit.queuedSkill) {
      return { valid: false, events: [], summary: 'No queued skill to cancel' }
    }
    unit.queuedSkill = undefined
    unit.acted = false
    state.selectedHeroId = unit.id
    events.push({ kind: 'skill_cancelled', unitId: unit.id })
    return { valid: true, events, summary: summarizeEvents(state, action, events) }
  }

  if (action.kind === 'skill') {
    const unit = getArenaUnit(state, action.unitId)
    if (!unit || !unit.alive || unit.team !== 'ally') {
      return { valid: false, events: [], summary: 'Unit cannot act' }
    }
    if (!state.allowedSkillIndices.includes(action.skillIndex)) {
      return { valid: false, events: [], summary: 'Skill not unlocked at this stage' }
    }
    const skills = getArenaHeroSkills(unit)
    if (!skills) {
      return { valid: false, events: [], summary: 'Unit has no hero skills' }
    }
    const skill = skills[action.skillIndex]
    const legal = getArenaSkillTargetTiles(state, unit.id, action.skillIndex)
    const allowed = legal.some((t) => t.col === action.col && t.row === action.row)
    if (!allowed) {
      return { valid: false, events: [], summary: 'Invalid skill target' }
    }

    const dir = vectorToFacing(action.col - unit.col, action.row - unit.row, unit.facing)
    unit.facing = dir
    syncUnitTransform(state, unit)
    unit.acted = true
    unit.queuedSkill = {
      skillIndex: action.skillIndex,
      skillId: skill.id,
      beat: skill.beat,
      targetCol: action.col,
      targetRow: action.row,
      dir
    }
    if (
      skill.id === 'beacon_swap' &&
      getUnitPerkId(state, unit) === 'swift_beacon' &&
      unit.moved &&
      !state.swiftBeaconUsedThisTurn
    ) {
      unit.moved = false
      state.swiftBeaconUsedThisTurn = true
    }
    state.selectedHeroId = unit.id

    events.push({
      kind: 'skill_queued',
      unitId: unit.id,
      skillId: skill.id,
      beat: skill.beat,
      col: action.col,
      row: action.row,
      dir
    })

    return { valid: true, events, summary: summarizeEvents(state, action, events) }
  }

  if (action.kind === 'card') {
    if (!state.usableCardIds.includes(action.cardId)) {
      return { valid: false, events: [], summary: 'Card unavailable at this stage' }
    }
    const spec = ARENA_USABLE_CARD_BY_ID[action.cardId]
    if (!spec) {
      return { valid: false, events: [], summary: 'Unknown tactic card' }
    }
    const cardCost = getArenaCardEffectiveCost(state, action.cardId)
    if (state.ap < cardCost) {
      return { valid: false, events: [], summary: 'Not enough AP' }
    }
    const legal = getArenaCardTargetTiles(state, action.cardId)
    const allowed = legal.some((t) => t.col === action.col && t.row === action.row)
    if (!allowed) {
      return { valid: false, events: [], summary: 'Invalid card target' }
    }
    let resolvedSwap: ResolvedPhaseSwap | null = null
    if (action.cardId === 'phase_swap') {
      resolvedSwap = resolvePhaseSwap(
        state,
        action.col,
        action.row,
        action.pairCol,
        action.pairRow
      )
      if (!resolvedSwap) {
        return { valid: false, events: [], summary: 'Invalid Phase Swap pair' }
      }
    }
    if (action.cardId === 'aftershock' && !action.dir) {
      return { valid: false, events: [], summary: 'Aftershock requires a direction' }
    }

    const freePocketPrism =
      action.cardId === 'deploy_prism' &&
      cardCost === 0 &&
      !state.pocketPrismFreeUsed &&
      hasAliveAllyRelic(state, 'pocket_prism')
    state.ap -= cardCost
    if (freePocketPrism) state.pocketPrismFreeUsed = true
    if (action.cardId === 'prism_twist') {
      state.prismTwistsUsed += 1
    } else {
      state.usedCardsThisTurn.push(action.cardId)
    }

    const cardBlastBonus = hasAliveAllyRelic(state, 'chain_catalyst') ? 1 : 0

    events.push({
      kind: 'card',
      cardId: action.cardId,
      col: action.col,
      row: action.row,
      dir: action.dir
    })

    if (action.cardId === 'deploy_prism') {
      const shardId = `shard_prism_${state.nextShardSeq}`
      state.nextShardSeq += 1
      const facing: FacingDir = action.dir ?? 's'
      state.shards.push({
        id: shardId,
        kind: 'prism',
        col: action.col,
        row: action.row,
        facing
      })
      events.push({
        kind: 'shard_deploy',
        shardId,
        shardKind: 'prism',
        col: action.col,
        row: action.row,
        facing
      })
    } else if (action.cardId === 'deploy_pulse') {
      const shardId = `shard_pulse_${state.nextShardSeq}`
      state.nextShardSeq += 1
      state.shards.push({
        id: shardId,
        kind: 'pulse',
        col: action.col,
        row: action.row,
        facing: 's'
      })
      events.push({
        kind: 'shard_deploy',
        shardId,
        shardKind: 'pulse',
        col: action.col,
        row: action.row,
        facing: 's'
      })
    } else if (action.cardId === 'gale_shift') {
      const occUnit = getArenaUnitAt(state, action.col, action.row)
      const occShard = occUnit ? undefined : getArenaShardAt(state, action.col, action.row)
      const dir: FacingDir = action.dir ?? (occUnit ? occUnit.facing : 'e')
      const windCharm = hasAliveAllyRelic(state, 'wind_charm')
      const firstGale = windCharm && !state.windCharmFirstGaleUsed
      const isEnemy = occUnit?.team === 'enemy'
      const shiftSteps = isEnemy ? (firstGale ? 2 : 1) : (firstGale ? 3 : 2)
      if (firstGale) state.windCharmFirstGaleUsed = true
      if (occUnit) {
        applyImpulseInternal(
          state,
          { kind: 'unit', id: occUnit.id },
          dir,
          shiftSteps,
          events,
          detonatedPulses,
          cardBlastBonus
        )
      } else if (occShard) {
        applyImpulseInternal(
          state,
          { kind: 'shard', id: occShard.id },
          dir,
          shiftSteps,
          events,
          detonatedPulses,
          cardBlastBonus
        )
      }
    } else if (action.cardId === 'prism_twist') {
      const shard = getArenaShardAt(state, action.col, action.row)
      if (shard && shard.kind === 'prism') {
        rotatePrismShard(shard, events)
      }
    } else if (action.cardId === 'twin_twist') {
      const prisms = state.shards.filter((s) => s.kind === 'prism')
      for (const prism of prisms) {
        rotatePrismShard(prism, events)
      }
    } else if (action.cardId === 'phase_swap') {
      if (resolvedSwap) {
        const first = resolvedSwap.first
        const second = resolvedSwap.second
        if (first.kind === 'unit' && second.kind === 'unit') {
          const unitA = getArenaUnit(state, first.id)
          const unitB = getArenaUnit(state, second.id)
          if (unitA && unitB) {
            const aCol = unitA.col
            const aRow = unitA.row
            unitA.col = unitB.col
            unitA.row = unitB.row
            unitB.col = aCol
            unitB.row = aRow
            syncUnitTransform(state, unitA)
            syncUnitTransform(state, unitB)
            events.push({
              kind: 'swap',
              unitId: unitA.id,
              targetKind: 'unit',
              targetId: unitB.id,
              fromCol: aCol,
              fromRow: aRow,
              toCol: unitA.col,
              toRow: unitA.row
            })
          }
        } else {
          const unitEndpoint = first.kind === 'unit' ? first : second
          const shardEndpoint = first.kind === 'shard' ? first : second
          const unit = getArenaUnit(state, unitEndpoint.id)
          const shard = state.shards.find((s) => s.id === shardEndpoint.id)
          if (unit && shard) {
            const uCol = unit.col
            const uRow = unit.row
            unit.col = shard.col
            unit.row = shard.row
            shard.col = uCol
            shard.row = uRow
            syncUnitTransform(state, unit)
            events.push({
              kind: 'swap',
              unitId: unit.id,
              targetKind: 'shard',
              targetId: shard.id,
              fromCol: uCol,
              fromRow: uRow,
              toCol: unit.col,
              toRow: unit.row
            })
          }
        }
      }
    } else if (action.cardId === 'aftershock') {
      const dir = action.dir
      if (dir) {
        const targetUnit = getArenaUnitAt(state, action.col, action.row)
        if (targetUnit && targetUnit.team === 'enemy') {
          applyImpulseInternal(
            state,
            { kind: 'unit', id: targetUnit.id },
            dir,
            1,
            events,
            detonatedPulses,
            cardBlastBonus
          )
          const refreshed = getArenaUnit(state, targetUnit.id)
          if (refreshed && refreshed.alive) {
            dealUnitDamage(refreshed, 1, 'aftershock', events)
          }
        }
      }
    } else if (action.cardId === 'shatter_command') {
      const shard = getArenaShardAt(state, action.col, action.row)
      if (shard && shard.kind === 'pulse') {
        detonatePulseShard(state, shard.id, events, detonatedPulses, cardBlastBonus)
      }
    }

    checkBattleOutcome(state, events)
    return { valid: true, events, summary: summarizeEvents(state, action, events) }
  }

  // end_turn
  resolveEnemyTurn(state, events)
  return { valid: true, events, summary: summarizeEvents(state, action, events) }
}

