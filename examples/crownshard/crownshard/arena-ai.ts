import {
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_MAX_AP,
  CARDINAL_DIRS
} from './arena-content.ts'
import type {
  ArenaSimEvent,
  ArenaState,
  ArenaUnit
} from './arena-content.ts'
import { traceBeamPath, traceTelegraphPath } from './arena-beam.ts'
import {
  dealUnitDamage,
  detonatePulseShard,
  rotatePrismShard
} from './arena-impulse.ts'
import {
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getCell,
  getCellHeight,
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

export function resolveEnemyTurn(state: ArenaState, events: ArenaSimEvent[]): void {
  const enemies = state.units
    .filter((u) => u.team === 'enemy' && u.alive && u.beat !== undefined)
    .sort((a, b) => (a.beat ?? 9) - (b.beat ?? 9))

  const detonatedPulses = new Set<string>()

  for (const enemy of enemies) {
    if (!enemy.alive || !enemy.telegraph || enemy.beat === undefined) continue
    const telegraph = enemy.telegraph
    const trace = traceTelegraphPath(state, telegraph)

    events.push({
      kind: 'enemy_beat',
      unitId: enemy.id,
      beat: enemy.beat,
      telegraphKind: telegraph.kind,
      cells: trace.cells,
      bends: trace.bends
    })

    if (telegraph.kind === 'line') {
      events.push({
        kind: 'beam',
        sourceId: enemy.id,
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

    checkBattleOutcome(state, events)
    if (state.phase !== 'player') return
  }

  // Advance to next player turn
  state.turn += 1
  state.maxAp = ARENA_MAX_AP
  state.ap = state.maxAp
  state.usedCardsThisTurn = []
  state.prismTwistsUsed = 0

  for (const unit of state.units) {
    if (unit.team === 'ally' && unit.alive) {
      unit.moved = false
      unit.acted = false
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

