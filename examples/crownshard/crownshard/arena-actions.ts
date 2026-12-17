import {
  ARENA_KINETIC_LEG_RANGE,
  ARENA_USABLE_CARD_BY_ID,
  CARDINAL_DIRS,
  oppositeFacing
} from './arena-content.ts'
import type {
  ArenaAction,
  ArenaActionResult,
  ArenaSimEvent,
  ArenaState
} from './arena-content.ts'
import { resolveEnemyTurn, checkBattleOutcome } from './arena-ai.ts'
import { traceBeamPath } from './arena-beam.ts'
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
  getCell,
  getUnitPerkId,
  getUnitRelicId,
  hasAliveAllyRelic,
  isInBounds,
  syncUnitTransform
} from './arena-state.ts'
import { facingVector, vectorToFacing } from './types.ts'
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
    parts.push(`${spec ? spec.name : `Skill ${action.skillIndex}`} at (${action.col},${action.row})`)
  } else if (action.kind === 'card') {
    const spec = ARENA_USABLE_CARD_BY_ID[action.cardId]
    parts.push(`${spec ? spec.name : action.cardId} at (${action.col},${action.row})`)
  } else {
    parts.push('End Turn')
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

  if (action.kind === 'skill') {
    const unit = getArenaUnit(state, action.unitId)
    if (!unit || !unit.alive || unit.team !== 'ally' || unit.acted) {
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

    const actorPerkId = getUnitPerkId(state, unit)
    const actorRelicId = getUnitRelicId(state, unit)
    const actorBlastBonus = actorRelicId === 'chain_catalyst' ? 1 : 0

    unit.facing = vectorToFacing(action.col - unit.col, action.row - unit.row, unit.facing)
    syncUnitTransform(state, unit)
    unit.acted = true
    state.selectedHeroId = unit.id

    events.push({
      kind: 'skill',
      unitId: unit.id,
      skillId: skill.id,
      col: action.col,
      row: action.row
    })

    if (skill.id === 'shield_ram') {
      const dir = vectorToFacing(action.col - unit.col, action.row - unit.row, unit.facing)
      const ramSteps = actorPerkId === 'juggernaut_ram' ? 3 : 2
      const targetUnit = getArenaUnitAt(state, action.col, action.row)
      const targetShard = targetUnit ? undefined : getArenaShardAt(state, action.col, action.row)
      if (targetUnit) {
        dealUnitDamage(targetUnit, skill.damage, 'shield_ram', events)
        if (targetUnit.alive) {
          applyImpulseInternal(
            state,
            { kind: 'unit', id: targetUnit.id },
            dir,
            ramSteps,
            events,
            detonatedPulses,
            actorBlastBonus
          )
        }
      } else if (targetShard) {
        applyImpulseInternal(
          state,
          { kind: 'shard', id: targetShard.id },
          dir,
          ramSteps,
          events,
          detonatedPulses,
          actorBlastBonus
        )
      }
      if (actorPerkId === 'juggernaut_ram') {
        const [dc, dr] = facingVector(dir)
        const nc = unit.col + dc
        const nr = unit.row + dr
        const nextCell = getCell(state, nc, nr)
        if (
          nextCell &&
          nextCell.walkable &&
          !getArenaUnitAt(state, nc, nr) &&
          !getArenaShardAt(state, nc, nr)
        ) {
          const fromCol = unit.col
          const fromRow = unit.row
          unit.col = nc
          unit.row = nr
          syncUnitTransform(state, unit)
          events.push({
            kind: 'move',
            unitId: unit.id,
            fromCol,
            fromRow,
            toCol: nc,
            toRow: nr
          })
        }
      }
    } else if (skill.id === 'strike') {
      const targetUnit = getArenaUnitAt(state, action.col, action.row)
      const targetShard = targetUnit ? undefined : getArenaShardAt(state, action.col, action.row)
      if (targetUnit) {
        dealUnitDamage(targetUnit, skill.damage, 'strike', events)
      } else if (targetShard) {
        if (targetShard.kind === 'pulse') {
          detonatePulseShard(state, targetShard.id, events, detonatedPulses, actorBlastBonus)
        } else {
          rotatePrismShard(targetShard, events)
        }
      }
    } else if (skill.id === 'meteor') {
      const phaseSafe = actorPerkId === 'phase_safe_meteor'
      // Snapshot orthogonal neighbors before center detonation / pushes
      const neighbors: Array<{
        readonly dir: FacingDir
        readonly unitId?: string
        readonly shardId?: string
      }> = []
      for (const dir of CARDINAL_DIRS) {
        const [dc, dr] = facingVector(dir)
        const nc = action.col + dc
        const nr = action.row + dr
        if (!isInBounds(state, nc, nr)) continue
        const occUnit = getArenaUnitAt(state, nc, nr)
        if (occUnit) {
          neighbors.push({ dir, unitId: occUnit.id })
        } else {
          const occShard = getArenaShardAt(state, nc, nr)
          if (occShard) {
            neighbors.push({ dir, shardId: occShard.id })
          }
        }
      }

      // Center hit
      const centerUnit = getArenaUnitAt(state, action.col, action.row)
      const centerShard = centerUnit ? undefined : getArenaShardAt(state, action.col, action.row)
      if (centerUnit) {
        if (!(phaseSafe && centerUnit.team === 'ally')) {
          dealUnitDamage(centerUnit, skill.damage, 'meteor', events)
        }
      } else if (centerShard) {
        if (centerShard.kind === 'pulse') {
          detonatePulseShard(state, centerShard.id, events, detonatedPulses, actorBlastBonus)
        } else {
          rotatePrismShard(centerShard, events)
        }
      }

      // Radial Push 1 outward on all 4 orthogonal adjacent tiles
      for (const n of neighbors) {
        if (n.unitId) {
          const u = getArenaUnit(state, n.unitId)
          if (u && u.alive) {
            const pushSteps = phaseSafe && u.team === 'ally' ? 2 : 1
            applyImpulseInternal(
              state,
              { kind: 'unit', id: u.id },
              n.dir,
              pushSteps,
              events,
              detonatedPulses,
              actorBlastBonus
            )
          }
        } else if (n.shardId) {
          const s = state.shards.find((item) => item.id === n.shardId)
          if (s) {
            applyImpulseInternal(
              state,
              { kind: 'shard', id: s.id },
              n.dir,
              1,
              events,
              detonatedPulses,
              actorBlastBonus
            )
          }
        }
      }
    } else if (skill.id === 'gravity_well') {
      const neighbors: Array<{
        readonly pullDir: FacingDir
        readonly unitId?: string
        readonly shardId?: string
      }> = []
      for (const dir of CARDINAL_DIRS) {
        const [dc, dr] = facingVector(dir)
        const nc = action.col + dc
        const nr = action.row + dr
        if (!isInBounds(state, nc, nr)) continue
        const occUnit = getArenaUnitAt(state, nc, nr)
        if (occUnit) {
          neighbors.push({ pullDir: oppositeFacing(dir), unitId: occUnit.id })
        } else {
          const occShard = getArenaShardAt(state, nc, nr)
          if (occShard) {
            neighbors.push({ pullDir: oppositeFacing(dir), shardId: occShard.id })
          }
        }
      }

      for (const n of neighbors) {
        if (n.unitId) {
          const u = getArenaUnit(state, n.unitId)
          if (u && u.alive) {
            applyImpulseInternal(
              state,
              { kind: 'unit', id: u.id },
              n.pullDir,
              1,
              events,
              detonatedPulses,
              actorBlastBonus
            )
          }
        } else if (n.shardId) {
          const s = state.shards.find((item) => item.id === n.shardId)
          if (s) {
            applyImpulseInternal(
              state,
              { kind: 'shard', id: s.id },
              n.pullDir,
              1,
              events,
              detonatedPulses,
              actorBlastBonus
            )
          }
        }
      }

      if (actorPerkId === 'shattercore_well') {
        for (const n of neighbors) {
          if (!n.shardId) continue
          const s = state.shards.find((item) => item.id === n.shardId && item.kind === 'pulse')
          if (s) {
            detonatePulseShard(state, s.id, events, detonatedPulses, actorBlastBonus)
          }
        }
      }
    } else if (skill.id === 'kinetic_shot') {
      const dir = vectorToFacing(action.col - unit.col, action.row - unit.row, unit.facing)
      const lensActive = actorRelicId === 'prism_lens'
      const beamRange = ARENA_KINETIC_LEG_RANGE + (lensActive ? 1 : 0)
      const trace = traceBeamPath(state, unit.col, unit.row, dir, beamRange)
      events.push({
        kind: 'beam',
        sourceId: unit.id,
        cells: trace.cells,
        bends: trace.bends,
        finalDir: trace.finalDir
      })
      if (trace.hitUnitId) {
        const hitUnit = getArenaUnit(state, trace.hitUnitId)
        if (hitUnit && hitUnit.alive) {
          dealUnitDamage(hitUnit, skill.damage, 'kinetic_shot', events)
          if (hitUnit.alive) {
            const pushSteps =
              1 + (actorPerkId === 'prism_ricochet' && trace.bends.length > 0 ? 1 : 0)
            applyImpulseInternal(
              state,
              { kind: 'unit', id: hitUnit.id },
              trace.finalDir,
              pushSteps,
              events,
              detonatedPulses,
              actorBlastBonus
            )
          }
        }
      } else if (trace.hitShardId) {
        const hitShard = state.shards.find((s) => s.id === trace.hitShardId)
        if (hitShard && hitShard.kind === 'pulse') {
          detonatePulseShard(state, hitShard.id, events, detonatedPulses, actorBlastBonus)
        }
      }
      if (lensActive && trace.bends.length > 0) {
        const rotated = new Set<string>()
        for (const bend of trace.bends) {
          const prism = state.shards.find(
            (s) => s.kind === 'prism' && s.col === bend.col && s.row === bend.row
          )
          if (prism && !rotated.has(prism.id)) {
            rotated.add(prism.id)
            rotatePrismShard(prism, events)
          }
        }
      }
    } else if (skill.id === 'beacon_swap') {
      const targetUnit = getArenaUnitAt(state, action.col, action.row)
      const targetShard = targetUnit ? undefined : getArenaShardAt(state, action.col, action.row)
      const fromCol = unit.col
      const fromRow = unit.row
      if (targetUnit && targetUnit.team === 'ally' && targetUnit.id !== unit.id) {
        unit.col = targetUnit.col
        unit.row = targetUnit.row
        targetUnit.col = fromCol
        targetUnit.row = fromRow
        syncUnitTransform(state, unit)
        syncUnitTransform(state, targetUnit)
        events.push({
          kind: 'swap',
          unitId: unit.id,
          targetKind: 'unit',
          targetId: targetUnit.id,
          fromCol,
          fromRow,
          toCol: unit.col,
          toRow: unit.row
        })
        if (actorPerkId === 'swift_beacon') unit.moved = false
      } else if (targetShard) {
        unit.col = targetShard.col
        unit.row = targetShard.row
        targetShard.col = fromCol
        targetShard.row = fromRow
        syncUnitTransform(state, unit)
        events.push({
          kind: 'swap',
          unitId: unit.id,
          targetKind: 'shard',
          targetId: targetShard.id,
          fromCol,
          fromRow,
          toCol: unit.col,
          toRow: unit.row
        })
        if (actorPerkId === 'swift_beacon') unit.moved = false
      }
    }

    checkBattleOutcome(state, events)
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
      const shiftSteps = firstGale ? 3 : 2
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

