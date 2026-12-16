import {
  ARENA_CLIFF_DROP_DMG,
  ARENA_COLLISION_DMG,
  ARENA_PULSE_BLAST_DMG,
  ARENA_WALL_SLAM_DMG,
  CARDINAL_DIRS,
  rotateFacingCW
} from './arena-content.ts'
import type {
  ArenaShard,
  ArenaShardKind,
  ArenaSimEvent,
  ArenaState,
  ArenaUnit
} from './arena-content.ts'
import {
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getCell,
  getCellHeight,
  isChasmTerrain,
  isInBounds,
  isKnockbackImmune,
  syncUnitTransform
} from './arena-state.ts'
import { cellHeightLevel, facingVector } from './types.ts'
import type { FacingDir } from './types.ts'

export function dealUnitDamage(
  unit: ArenaUnit,
  amount: number,
  reason: string,
  events: ArenaSimEvent[]
): void {
  if (!unit.alive || amount <= 0) return
  unit.hp = Math.max(0, unit.hp - amount)
  events.push({
    kind: 'damage',
    unitId: unit.id,
    amount,
    hpAfter: unit.hp,
    reason
  })
  if (unit.hp <= 0) {
    unit.alive = false
    events.push({
      kind: 'ko',
      unitId: unit.id,
      reason
    })
  }
}

export function rotatePrismShard(shard: ArenaShard, events: ArenaSimEvent[]): void {
  const before = shard.facing
  shard.facing = rotateFacingCW(before)
  events.push({
    kind: 'prism_rotate',
    shardId: shard.id,
    facingBefore: before,
    facingAfter: shard.facing
  })
}

export function removeShard(state: ArenaState, shardId: string): ArenaShard | undefined {
  const idx = state.shards.findIndex((s) => s.id === shardId)
  if (idx < 0) return undefined
  const removed = state.shards[idx]
  state.shards.splice(idx, 1)
  return removed
}

export function syncEnemyMeleeTelegraph(unit: ArenaUnit): void {
  if (unit.team !== 'enemy' || !unit.telegraph || unit.telegraph.kind !== 'melee') return
  const [dc, dr] = facingVector(unit.telegraph.dir)
  unit.telegraph = {
    sourceUnitId: unit.telegraph.sourceUnitId,
    beat: unit.telegraph.beat,
    kind: 'melee',
    damage: unit.telegraph.damage,
    targetCol: unit.col + dc,
    targetRow: unit.row + dr,
    dir: unit.telegraph.dir
  }
}

export function detonatePulseShard(
  state: ArenaState,
  shardId: string,
  events: ArenaSimEvent[],
  detonatedPulses: Set<string>,
  blastBonus = 0
): void {
  if (detonatedPulses.has(shardId)) return
  const shard = state.shards.find((s) => s.id === shardId && s.kind === 'pulse')
  if (!shard) return
  detonatedPulses.add(shardId)

  const originCol = shard.col
  const originRow = shard.row
  const blastDamage = ARENA_PULSE_BLAST_DMG + blastBonus
  removeShard(state, shardId)

  events.push({
    kind: 'pulse_detonate',
    shardId,
    col: originCol,
    row: originRow,
    damage: blastDamage
  })
  events.push({
    kind: 'shard_destroyed',
    shardId,
    shardKind: 'pulse',
    col: originCol,
    row: originRow,
    reason: 'detonated'
  })

  // Snapshot orthogonal occupants before resolving outward pushes
  const targets: Array<{
    readonly dir: FacingDir
    readonly unitId?: string
    readonly shardId?: string
    readonly shardKind?: ArenaShardKind
  }> = []

  for (const dir of CARDINAL_DIRS) {
    const [dc, dr] = facingVector(dir)
    const nc = originCol + dc
    const nr = originRow + dr
    if (!isInBounds(state, nc, nr)) continue
    const occUnit = getArenaUnitAt(state, nc, nr)
    if (occUnit) {
      targets.push({ dir, unitId: occUnit.id })
      continue
    }
    const occShard = getArenaShardAt(state, nc, nr)
    if (occShard) {
      targets.push({ dir, shardId: occShard.id, shardKind: occShard.kind })
    }
  }

  for (const target of targets) {
    if (target.unitId) {
      const u = getArenaUnit(state, target.unitId)
      if (!u || !u.alive) continue
      dealUnitDamage(u, blastDamage, 'pulse_blast', events)
      if (u.alive) {
        applyImpulseInternal(
          state,
          { kind: 'unit', id: u.id },
          target.dir,
          1,
          events,
          detonatedPulses,
          blastBonus
        )
      }
    } else if (target.shardId) {
      const s = state.shards.find((item) => item.id === target.shardId)
      if (!s) continue
      if (s.kind === 'pulse') {
        detonatePulseShard(state, s.id, events, detonatedPulses, blastBonus)
      } else {
        applyImpulseInternal(
          state,
          { kind: 'shard', id: s.id },
          target.dir,
          1,
          events,
          detonatedPulses,
          blastBonus
        )
      }
    }
  }
}

export function applyImpulse(
  state: ArenaState,
  subject: { readonly kind: 'unit' | 'shard'; readonly id: string },
  dir: FacingDir,
  steps: number,
  events: ArenaSimEvent[] = [],
  detonatedPulses: Set<string> = new Set<string>()
): void {
  applyImpulseInternal(state, subject, dir, steps, events, detonatedPulses, 0)
}

export function applyImpulseInternal(
  state: ArenaState,
  subject: { readonly kind: 'unit' | 'shard'; readonly id: string },
  dir: FacingDir,
  steps: number,
  events: ArenaSimEvent[] = [],
  detonatedPulses: Set<string> = new Set<string>(),
  blastBonus = 0
): void {
  if (subject.kind === 'unit') {
    const initialUnit = getArenaUnit(state, subject.id)
    if (initialUnit && initialUnit.alive && isKnockbackImmune(state, initialUnit)) return
  }
  const [dc, dr] = facingVector(dir)
  let remaining = steps
  let safety = 0
  const maxIterations = 24

  while (remaining > 0 && safety < maxIterations) {
    safety += 1

    const unit = subject.kind === 'unit' ? getArenaUnit(state, subject.id) : undefined
    const shard = subject.kind === 'shard' ? state.shards.find((s) => s.id === subject.id) : undefined

    if (subject.kind === 'unit' && (!unit || !unit.alive)) break
    if (subject.kind === 'shard' && !shard) break

    const curCol = unit ? unit.col : (shard ? shard.col : 0)
    const curRow = unit ? unit.row : (shard ? shard.row : 0)
    const hBefore = getCellHeight(state, curCol, curRow)
    const nextCol = curCol + dc
    const nextRow = curRow + dr

    // 1. Out of bounds -> Wall Slam
    if (!isInBounds(state, nextCol, nextRow)) {
      if (unit) {
        events.push({
          kind: 'wall_slam',
          subjectKind: 'unit',
          subjectId: unit.id,
          col: curCol,
          row: curRow,
          damage: ARENA_WALL_SLAM_DMG
        })
        dealUnitDamage(unit, ARENA_WALL_SLAM_DMG, 'wall_slam', events)
      } else if (shard) {
        events.push({
          kind: 'wall_slam',
          subjectKind: 'shard',
          subjectId: shard.id,
          col: curCol,
          row: curRow,
          damage: 0
        })
        if (shard.kind === 'pulse') {
          detonatePulseShard(state, shard.id, events, detonatedPulses, blastBonus)
        }
      }
      break
    }

    const nextCell = getCell(state, nextCol, nextRow)
    if (!nextCell) break

    // 2. Pit / Water / Lava -> Chasm KO
    if (!nextCell.walkable && isChasmTerrain(nextCell.terrain)) {
      if (unit) {
        unit.col = nextCol
        unit.row = nextRow
        syncUnitTransform(state, unit)
        unit.hp = 0
        unit.alive = false
        events.push({
          kind: 'chasm_ko',
          unitId: unit.id,
          col: nextCol,
          row: nextRow,
          terrain: nextCell.terrain
        })
        events.push({
          kind: 'ko',
          unitId: unit.id,
          reason: 'chasm'
        })
      } else if (shard) {
        removeShard(state, shard.id)
        events.push({
          kind: 'shard_destroyed',
          shardId: shard.id,
          shardKind: shard.kind,
          col: nextCol,
          row: nextRow,
          reason: 'chasm'
        })
      }
      break
    }

    // 3. Pillar / Higher Cliff -> Wall Slam
    const hAfter = cellHeightLevel(nextCell)
    if (!nextCell.walkable || hAfter > hBefore) {
      if (unit) {
        events.push({
          kind: 'wall_slam',
          subjectKind: 'unit',
          subjectId: unit.id,
          col: curCol,
          row: curRow,
          damage: ARENA_WALL_SLAM_DMG
        })
        dealUnitDamage(unit, ARENA_WALL_SLAM_DMG, 'wall_slam', events)
      } else if (shard) {
        events.push({
          kind: 'wall_slam',
          subjectKind: 'shard',
          subjectId: shard.id,
          col: curCol,
          row: curRow,
          damage: 0
        })
        if (shard.kind === 'pulse') {
          detonatePulseShard(state, shard.id, events, detonatedPulses, blastBonus)
        }
      }
      break
    }

    // 4. Occupied by another Unit -> Collision (or Pulse detonation)
    const occUnit = getArenaUnitAt(state, nextCol, nextRow)
    if (occUnit) {
      if (unit) {
        events.push({
          kind: 'collision',
          subjectKind: 'unit',
          subjectId: unit.id,
          targetUnitId: occUnit.id,
          damage: ARENA_COLLISION_DMG
        })
        dealUnitDamage(unit, ARENA_COLLISION_DMG, 'collision', events)
        dealUnitDamage(occUnit, ARENA_COLLISION_DMG, 'collision', events)
      } else if (shard) {
        if (shard.kind === 'pulse') {
          detonatePulseShard(state, shard.id, events, detonatedPulses, blastBonus)
        } else {
          events.push({
            kind: 'collision',
            subjectKind: 'shard',
            subjectId: shard.id,
            targetUnitId: occUnit.id,
            damage: ARENA_COLLISION_DMG
          })
          dealUnitDamage(occUnit, ARENA_COLLISION_DMG, 'collision', events)
        }
      }
      break
    }

    // 5. Occupied by a Shard
    const occShard = getArenaShardAt(state, nextCol, nextRow)
    if (occShard) {
      if (occShard.kind === 'pulse') {
        detonatePulseShard(state, occShard.id, events, detonatedPulses, blastBonus)
      } else {
        // Occupied by a Prism Shard
        if (unit) {
          events.push({
            kind: 'wall_slam',
            subjectKind: 'unit',
            subjectId: unit.id,
            col: curCol,
            row: curRow,
            damage: ARENA_COLLISION_DMG
          })
          dealUnitDamage(unit, ARENA_COLLISION_DMG, 'prism_collision', events)
          rotatePrismShard(occShard, events)
        } else if (shard) {
          if (shard.kind === 'pulse') {
            detonatePulseShard(state, shard.id, events, detonatedPulses, blastBonus)
          } else {
            rotatePrismShard(occShard, events)
          }
        }
      }
      break
    }

    // 6. Empty walkable tile (hAfter <= hBefore)
    if (unit) {
      const fromCol = unit.col
      const fromRow = unit.row
      unit.col = nextCol
      unit.row = nextRow
      syncUnitTransform(state, unit)
      syncEnemyMeleeTelegraph(unit)
      events.push({
        kind: 'slide',
        subjectKind: 'unit',
        subjectId: unit.id,
        fromCol,
        fromRow,
        toCol: nextCol,
        toRow: nextRow
      })
      remaining -= 1
      if (hAfter < hBefore) {
        events.push({
          kind: 'cliff_drop',
          subjectKind: 'unit',
          subjectId: unit.id,
          col: nextCol,
          row: nextRow,
          damage: ARENA_CLIFF_DROP_DMG
        })
        dealUnitDamage(unit, ARENA_CLIFF_DROP_DMG, 'cliff_drop', events)
        if (!unit.alive) break
        remaining += 1
      }
    } else if (shard) {
      const fromCol = shard.col
      const fromRow = shard.row
      shard.col = nextCol
      shard.row = nextRow
      events.push({
        kind: 'slide',
        subjectKind: 'shard',
        subjectId: shard.id,
        fromCol,
        fromRow,
        toCol: nextCol,
        toRow: nextRow
      })
      remaining -= 1
      if (hAfter < hBefore) {
        events.push({
          kind: 'cliff_drop',
          subjectKind: 'shard',
          subjectId: shard.id,
          col: nextCol,
          row: nextRow,
          damage: 0
        })
        remaining += 1
      }
    }
  }
}

