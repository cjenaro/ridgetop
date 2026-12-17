import {
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_KINETIC_LEG_RANGE,
  ARENA_MAX_AP,
  CARDINAL_DIRS,
  oppositeFacing
} from './arena-content.ts'
import type {
  ArenaSimEvent,
  ArenaState,
  ArenaTimelineEntry,
  ArenaUnit
} from './arena-content.ts'
import { traceBeamPath, traceTelegraphPath } from './arena-beam.ts'
import {
  applyImpulseInternal,
  dealUnitDamage,
  detonatePulseShard,
  rotatePrismShard
} from './arena-impulse.ts'
import {
  getArenaHeroSkills,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getCell,
  getCellHeight,
  getUnitPerkId,
  getUnitRelicId,
  isInBounds,
  manhattan,
  syncUnitTransform
} from './arena-state.ts'
import { cellHeightLevel, facingVector, vectorToFacing } from './types.ts'
import type { FacingDir, GridCoord } from './types.ts'

export function checkBattleOutcome(state: ArenaState, events: ArenaSimEvent[]): void {
  if (state.phase !== 'player') return
  const aliveEnemies = state.units.filter((u) => u.team === 'enemy' && u.alive)
  const aliveAllies = state.units.filter((u) => u.team === 'ally' && u.alive)
  if (aliveEnemies.length === 0) {
    state.phase = 'victory'
    events.push({ kind: 'victory', turn: state.turn })
  } else if (aliveAllies.length === 0) {
    state.phase = 'defeat'
    events.push({ kind: 'defeat', turn: state.turn })
  }
}

function findNearestHero(state: ArenaState, col: number, row: number): ArenaUnit | undefined {
  let best: ArenaUnit | undefined
  let bestDist = 999
  for (const unit of state.units) {
    if (unit.team !== 'ally' || !unit.alive) continue
    const d = manhattan(col, row, unit.col, unit.row)
    if (
      d < bestDist ||
      (d === bestDist && best && (unit.row < best.row || (unit.row === best.row && unit.col < best.col)))
    ) {
      best = unit
      bestDist = d
    }
  }
  return best
}

function getEnemyMoveCandidates(state: ArenaState, enemy: ArenaUnit): GridCoord[] {
  const visited = new Map<string, number>()
  const queue: Array<{ readonly col: number; readonly row: number; readonly dist: number }> = [
    { col: enemy.col, row: enemy.row, dist: 0 }
  ]
  visited.set(`${enemy.col},${enemy.row}`, 0)
  const tiles: GridCoord[] = [{ col: enemy.col, row: enemy.row }]

  while (queue.length > 0) {
    const cur = queue.shift()
    if (!cur) break
    if (cur.dist > 0) {
      const occUnit = getArenaUnitAt(state, cur.col, cur.row)
      const occShard = getArenaShardAt(state, cur.col, cur.row)
      if (!occUnit && !occShard) {
        tiles.push({ col: cur.col, row: cur.row })
      }
    }
    if (cur.dist >= enemy.move) continue

    const hCur = getCellHeight(state, cur.col, cur.row)
    for (const dir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(dir)
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!isInBounds(state, nc, nr)) continue
      const cell = getCell(state, nc, nr)
      if (!cell || !cell.walkable) continue
      if (Math.abs(cellHeightLevel(cell) - hCur) > 1) continue
      if (getArenaUnitAt(state, nc, nr) || getArenaShardAt(state, nc, nr)) continue
      const key = `${nc},${nr}`
      const nextDist = cur.dist + 1
      const prev = visited.get(key)
      if (prev !== undefined && prev <= nextDist) continue
      visited.set(key, nextDist)
      queue.push({ col: nc, row: nr, dist: nextDist })
    }
  }

  tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
  return tiles
}

function planNextEnemyTelegraph(state: ArenaState, enemy: ArenaUnit): void {
  if (!enemy.alive || enemy.beat === undefined || !enemy.telegraphKind) return
  const target = findNearestHero(state, enemy.col, enemy.row)
  if (!target) return

  const candidates = getEnemyMoveCandidates(state, enemy)
  const dmg = enemy.telegraphDamage ?? ARENA_ENEMY_TELEGRAPH_DMG

  if (enemy.telegraphKind === 'melee') {
    let bestTile: GridCoord = { col: enemy.col, row: enemy.row }
    let bestScore = 9999
    for (const tile of candidates) {
      const d = manhattan(tile.col, tile.row, target.col, target.row)
      const score = d === 1 ? 0 : d * 10
      if (score < bestScore) {
        bestScore = score
        bestTile = tile
      }
    }
    enemy.col = bestTile.col
    enemy.row = bestTile.row
    const dir = vectorToFacing(target.col - enemy.col, target.row - enemy.row, enemy.facing)
    enemy.facing = dir
    syncUnitTransform(state, enemy)
    const [dc, dr] = facingVector(dir)
    enemy.telegraph = {
      sourceUnitId: enemy.id,
      beat: enemy.beat,
      kind: 'melee',
      damage: dmg,
      targetCol: enemy.col + dc,
      targetRow: enemy.row + dr,
      dir
    }
    return
  }

  if (enemy.telegraphKind === 'line') {
    let bestTile: GridCoord = { col: enemy.col, row: enemy.row }
    let bestDir: FacingDir = vectorToFacing(target.col - enemy.col, target.row - enemy.row, enemy.facing)
    let bestScore = -9999

    const origCol = enemy.col
    const origRow = enemy.row
    for (const tile of candidates) {
      enemy.col = tile.col
      enemy.row = tile.row
      for (const dir of CARDINAL_DIRS) {
        const probe = traceBeamPath(state, tile.col, tile.row, dir, 24)
        const hitUnit = probe.hitUnitId ? getArenaUnit(state, probe.hitUnitId) : undefined
        let score = getCellHeight(state, tile.col, tile.row) * 2
        if (hitUnit && hitUnit.team === 'ally') {
          score += 100
        } else if (hitUnit && hitUnit.team === 'enemy') {
          score -= 50
        }
        const dist = manhattan(tile.col, tile.row, target.col, target.row)
        score -= Math.abs(dist - 3)
        if (score > bestScore) {
          bestScore = score
          bestTile = tile
          bestDir = dir
        }
      }
    }
    enemy.col = origCol
    enemy.row = origRow

    enemy.col = bestTile.col
    enemy.row = bestTile.row
    enemy.facing = bestDir
    syncUnitTransform(state, enemy)
    const [dc, dr] = facingVector(bestDir)
    enemy.telegraph = {
      sourceUnitId: enemy.id,
      beat: enemy.beat,
      kind: 'line',
      damage: dmg,
      targetCol: enemy.col + dc,
      targetRow: enemy.row + dr,
      dir: bestDir
    }
    return
  }

  // aoe
  let bestTile: GridCoord = { col: enemy.col, row: enemy.row }
  let bestScore = 9999
  for (const tile of candidates) {
    const d = manhattan(tile.col, tile.row, target.col, target.row)
    const score = d <= 3 ? Math.abs(d - 3) : d * 10
    if (score < bestScore) {
      bestScore = score
      bestTile = tile
    }
  }
  enemy.col = bestTile.col
  enemy.row = bestTile.row
  enemy.facing = vectorToFacing(target.col - enemy.col, target.row - enemy.row, enemy.facing)
  syncUnitTransform(state, enemy)
  enemy.telegraph = {
    sourceUnitId: enemy.id,
    beat: enemy.beat,
    kind: 'aoe',
    damage: dmg,
    targetCol: target.col,
    targetRow: target.row,
    dir: enemy.facing
  }
}

/**
 * Symmetric Frontline Band for a board row:
 * On a 6-row board: Rows 2–3 → Band 0 (Frontline), Rows 1 & 4 → Band 1 (Flanks),
 * Rows 0 & 5 → Band 2 (Backline). Lower Band acts earlier on same-Beat ties.
 */
export function getFrontlineBand(row: number, rows = 6): number {
  return Math.floor(Math.abs(row - (rows - 1) / 2))
}

/**
 * Deterministic spatial tiebreak within the same Beat:
 * 1. Frontline Band (Band 0 Frontline > Band 1 Flanks > Band 2 Backline)
 * 2. Ally before Enemy in the same Band
 * 3. West-to-East (lower col first)
 * 4. Stable unit ID
 */
export function compareTimelineTiebreak(a: ArenaUnit, b: ArenaUnit, rows = 6): number {
  const bandDiff = getFrontlineBand(a.row, rows) - getFrontlineBand(b.row, rows)
  if (bandDiff !== 0) return bandDiff
  if (a.team !== b.team) return a.team === 'ally' ? -1 : 1
  if (a.col !== b.col) return a.col - b.col
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Computes the resolved Beat 1→2→3 actor order for the current board state
 * using the same spatial tiebreak rule as `resolveEnemyTurn`.
 */
export function getResolvedTurnOrder(state: ArenaState): ArenaTimelineEntry[] {
  const entries: ArenaTimelineEntry[] = []
  const beats: readonly (1 | 2 | 3)[] = [1, 2, 3]
  for (const beat of beats) {
    const actors = state.units.filter((u) => {
      if (!u.alive) return false
      if (u.team === 'ally') return u.queuedSkill?.beat === beat
      return u.beat === beat && u.telegraph !== undefined
    })
    if (actors.length === 0) continue
    actors.sort((a, b) => compareTimelineTiebreak(a, b, state.rows))
    const beatCount = actors.length
    for (let i = 0; i < actors.length; i++) {
      const u = actors[i]
      entries.push({
        unitId: u.id,
        team: u.team,
        name: u.name,
        beat,
        orderInBeat: i + 1,
        beatCount,
        band: getFrontlineBand(u.row, state.rows)
      })
    }
  }
  return entries
}

function resolveQueuedHeroSkill(
  state: ArenaState,
  unit: ArenaUnit,
  events: ArenaSimEvent[],
  detonatedPulses: Set<string>
): void {
  const queued = unit.queuedSkill
  if (!queued || !unit.alive) return
  unit.queuedSkill = undefined

  const skills = getArenaHeroSkills(unit)
  if (!skills) return
  const skill = skills[queued.skillIndex]
  const actorPerkId = getUnitPerkId(state, unit)
  const actorRelicId = getUnitRelicId(state, unit)
  const actorBlastBonus = actorRelicId === 'chain_catalyst' ? 1 : 0

  if (skill.id === 'shield_ram' || skill.id === 'strike') {
    const dir = queued.dir
    const [dc, dr] = facingVector(dir)
    const targetCol = unit.col + dc
    const targetRow = unit.row + dr
    const inBoundsTarget = isInBounds(state, targetCol, targetRow)
    const eventCol = inBoundsTarget ? targetCol : unit.col
    const eventRow = inBoundsTarget ? targetRow : unit.row
    unit.facing = dir
    syncUnitTransform(state, unit)

    events.push({
      kind: 'hero_beat',
      unitId: unit.id,
      beat: queued.beat,
      skillId: skill.id,
      col: eventCol,
      row: eventRow,
      dir
    })
    events.push({
      kind: 'skill',
      unitId: unit.id,
      skillId: skill.id,
      col: eventCol,
      row: eventRow
    })

    if (inBoundsTarget) {
      const targetUnit = getArenaUnitAt(state, targetCol, targetRow)
      const targetShard = targetUnit ? undefined : getArenaShardAt(state, targetCol, targetRow)

      if (skill.id === 'shield_ram') {
        const ramSteps = actorPerkId === 'juggernaut_ram' ? 3 : 2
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
      } else {
        if (targetUnit) {
          dealUnitDamage(targetUnit, skill.damage, 'strike', events)
        } else if (targetShard) {
          if (targetShard.kind === 'pulse') {
            detonatePulseShard(state, targetShard.id, events, detonatedPulses, actorBlastBonus)
          } else {
            rotatePrismShard(targetShard, events)
          }
        }
      }
    }
    return
  }

  if (skill.id === 'kinetic_shot') {
    const dir = queued.dir
    const [dc, dr] = facingVector(dir)
    unit.facing = dir
    syncUnitTransform(state, unit)
    const aimCol = isInBounds(state, unit.col + dc, unit.row + dr) ? unit.col + dc : queued.targetCol
    const aimRow = isInBounds(state, unit.col + dc, unit.row + dr) ? unit.row + dr : queued.targetRow

    events.push({
      kind: 'hero_beat',
      unitId: unit.id,
      beat: queued.beat,
      skillId: skill.id,
      col: aimCol,
      row: aimRow,
      dir
    })
    events.push({
      kind: 'skill',
      unitId: unit.id,
      skillId: skill.id,
      col: aimCol,
      row: aimRow
    })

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
    return
  }

  // Tile-locked skills: meteor, gravity_well, beacon_swap
  const targetCol = queued.targetCol
  const targetRow = queued.targetRow
  const dir = vectorToFacing(targetCol - unit.col, targetRow - unit.row, queued.dir)
  unit.facing = dir
  syncUnitTransform(state, unit)

  events.push({
    kind: 'hero_beat',
    unitId: unit.id,
    beat: queued.beat,
    skillId: skill.id,
    col: targetCol,
    row: targetRow,
    dir
  })
  events.push({
    kind: 'skill',
    unitId: unit.id,
    skillId: skill.id,
    col: targetCol,
    row: targetRow
  })

  if (skill.id === 'meteor') {
    const phaseSafe = actorPerkId === 'phase_safe_meteor'
    const neighbors: Array<{
      readonly dir: FacingDir
      readonly unitId?: string
      readonly shardId?: string
    }> = []
    for (const cDir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(cDir)
      const nc = targetCol + dc
      const nr = targetRow + dr
      if (!isInBounds(state, nc, nr)) continue
      const occUnit = getArenaUnitAt(state, nc, nr)
      if (occUnit) {
        neighbors.push({ dir: cDir, unitId: occUnit.id })
      } else {
        const occShard = getArenaShardAt(state, nc, nr)
        if (occShard) {
          neighbors.push({ dir: cDir, shardId: occShard.id })
        }
      }
    }

    const centerUnit = getArenaUnitAt(state, targetCol, targetRow)
    const centerShard = centerUnit ? undefined : getArenaShardAt(state, targetCol, targetRow)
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
    return
  }

  if (skill.id === 'gravity_well') {
    const neighbors: Array<{
      readonly pullDir: FacingDir
      readonly unitId?: string
      readonly shardId?: string
    }> = []
    for (const cDir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(cDir)
      const nc = targetCol + dc
      const nr = targetRow + dr
      if (!isInBounds(state, nc, nr)) continue
      const occUnit = getArenaUnitAt(state, nc, nr)
      if (occUnit) {
        neighbors.push({ pullDir: oppositeFacing(cDir), unitId: occUnit.id })
      } else {
        const occShard = getArenaShardAt(state, nc, nr)
        if (occShard) {
          neighbors.push({ pullDir: oppositeFacing(cDir), shardId: occShard.id })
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
    return
  }

  if (skill.id === 'beacon_swap') {
    const targetUnit = getArenaUnitAt(state, targetCol, targetRow)
    const targetShard = targetUnit ? undefined : getArenaShardAt(state, targetCol, targetRow)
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
    }
  }
}

export function resolveEnemyTurn(state: ArenaState, events: ArenaSimEvent[]): void {
  const detonatedPulses = new Set<string>()
  const beats: readonly (1 | 2 | 3)[] = [1, 2, 3]

  for (const beat of beats) {
    const actedInBeat = new Set<string>()
    // Re-evaluate spatial tiebreak dynamically after each action so pushes/pulls
    // on the same Beat can reorder units that haven't acted yet.
    while (true) {
      const candidates = state.units.filter((u) => {
        if (!u.alive || actedInBeat.has(u.id)) return false
        if (u.team === 'ally') return u.queuedSkill?.beat === beat
        return u.beat === beat && u.telegraph !== undefined
      })
      if (candidates.length === 0) break

      candidates.sort((a, b) => compareTimelineTiebreak(a, b, state.rows))
      const actor = candidates[0]
      if (!actor) break
      actedInBeat.add(actor.id)

      if (actor.team === 'ally') {
        resolveQueuedHeroSkill(state, actor, events, detonatedPulses)
      } else if (actor.telegraph && actor.beat !== undefined) {
        const telegraph = actor.telegraph
        const trace = traceTelegraphPath(state, telegraph)

        events.push({
          kind: 'enemy_beat',
          unitId: actor.id,
          beat: actor.beat,
          telegraphKind: telegraph.kind,
          cells: trace.cells,
          bends: trace.bends
        })

        if (telegraph.kind === 'line') {
          events.push({
            kind: 'beam',
            sourceId: actor.id,
            cells: trace.cells,
            bends: trace.bends,
            finalDir: trace.finalDir
          })
        }

        if (trace.hitUnitId) {
          const targetUnit = getArenaUnit(state, trace.hitUnitId)
          if (targetUnit && targetUnit.alive) {
            dealUnitDamage(targetUnit, telegraph.damage, `enemy_${telegraph.kind}`, events)
          }
        } else if (trace.hitShardId) {
          const targetShard = state.shards.find((s) => s.id === trace.hitShardId)
          if (targetShard) {
            if (targetShard.kind === 'pulse') {
              detonatePulseShard(state, targetShard.id, events, detonatedPulses)
            } else if (telegraph.kind !== 'line') {
              rotatePrismShard(targetShard, events)
            }
          }
        }
      }

      checkBattleOutcome(state, events)
      if (state.phase !== 'player') return
    }
  }

  // Advance to next player planning turn
  state.turn += 1
  state.maxAp = ARENA_MAX_AP
  state.ap = state.maxAp
  state.usedCardsThisTurn = []
  state.prismTwistsUsed = 0
  state.swiftBeaconUsedThisTurn = false

  for (const unit of state.units) {
    if (unit.team === 'ally') {
      unit.queuedSkill = undefined
      if (unit.alive) {
        unit.moved = false
        unit.acted = false
      }
    }
  }

  const survivingEnemies = state.units
    .filter((u) => u.team === 'enemy' && u.alive && u.beat !== undefined)
    .sort((a, b) => (a.beat ?? 9) - (b.beat ?? 9))
  for (const enemy of survivingEnemies) {
    planNextEnemyTelegraph(state, enemy)
  }

  const firstAliveHero = state.units.find((u) => u.team === 'ally' && u.alive)
  state.selectedHeroId = firstAliveHero?.id ?? null

  events.push({ kind: 'turn_start', turn: state.turn })
}

