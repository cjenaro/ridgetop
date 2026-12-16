import {
  refractBeamDirection
} from './arena-content.ts'
import type {
  ArenaProjectedTelegraph,
  ArenaState,
  ArenaTelegraph,
  ArenaTelegraphTrace
} from './arena-content.ts'
import {
  cloneTelegraph,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getCell,
  isBeamBlockingTerrain,
  isInBounds
} from './arena-state.ts'
import { facingVector } from './types.ts'
import type { FacingDir, GridCoord } from './types.ts'

export function traceBeamPath(
  state: ArenaState,
  fromCol: number,
  fromRow: number,
  initialDir: FacingDir,
  maxLegSteps = 24
): ArenaTelegraphTrace {
  const cells: GridCoord[] = []
  const bends: GridCoord[] = []
  const visitedPrisms = new Set<string>()
  let curCol = fromCol
  let curRow = fromRow
  let dir: FacingDir = initialDir
  let legRemaining = maxLegSteps
  let totalSteps = 0
  const maxTotalSteps = 32

  while (legRemaining > 0 && totalSteps < maxTotalSteps) {
    const [dc, dr] = facingVector(dir)
    const nextCol = curCol + dc
    const nextRow = curRow + dr
    if (!isInBounds(state, nextCol, nextRow)) break

    const cell = getCell(state, nextCol, nextRow)
    if (!cell || isBeamBlockingTerrain(cell.terrain)) break

    curCol = nextCol
    curRow = nextRow
    legRemaining -= 1
    totalSteps += 1
    cells.push({ col: curCol, row: curRow })

    const shard = getArenaShardAt(state, curCol, curRow)
    if (shard) {
      if (shard.kind === 'prism') {
        const visitKey = `${shard.id}:${dir}`
        if (visitedPrisms.has(visitKey)) break
        visitedPrisms.add(visitKey)
        bends.push({ col: curCol, row: curRow })
        dir = refractBeamDirection(dir, shard.facing)
        legRemaining = maxLegSteps
        continue
      }
      return {
        cells,
        bends,
        hitShardId: shard.id,
        finalDir: dir
      }
    }

    const unit = getArenaUnitAt(state, curCol, curRow)
    if (unit) {
      return {
        cells,
        bends,
        hitUnitId: unit.id,
        finalDir: dir
      }
    }
  }

  return {
    cells,
    bends,
    finalDir: dir
  }
}

export function traceTelegraphPath(state: ArenaState, telegraph: ArenaTelegraph): ArenaTelegraphTrace {
  const source = getArenaUnit(state, telegraph.sourceUnitId)
  if (!source || !source.alive) {
    return { cells: [], bends: [], finalDir: telegraph.dir }
  }

  if (telegraph.kind === 'line') {
    return traceBeamPath(state, source.col, source.row, telegraph.dir, 24)
  }

  let targetCol = telegraph.targetCol
  let targetRow = telegraph.targetRow
  if (telegraph.kind === 'melee') {
    const [dc, dr] = facingVector(telegraph.dir)
    targetCol = source.col + dc
    targetRow = source.row + dr
  }

  if (!isInBounds(state, targetCol, targetRow)) {
    return { cells: [], bends: [], finalDir: telegraph.dir }
  }

  const hitUnit = getArenaUnitAt(state, targetCol, targetRow)
  const hitShard = hitUnit ? undefined : getArenaShardAt(state, targetCol, targetRow)

  return {
    cells: [{ col: targetCol, row: targetRow }],
    bends: [],
    hitUnitId: hitUnit?.id,
    hitShardId: hitShard?.id,
    finalDir: telegraph.dir
  }
}

export function getProjectedTelegraphs(state: ArenaState): ArenaProjectedTelegraph[] {
  const enemies = state.units
    .filter((u) => u.team === 'enemy' && u.alive && u.beat !== undefined && u.telegraph !== undefined)
    .sort((a, b) => (a.beat ?? 9) - (b.beat ?? 9))

  const result: ArenaProjectedTelegraph[] = []
  for (const enemy of enemies) {
    if (enemy.beat === undefined || !enemy.telegraph) continue
    result.push({
      unitId: enemy.id,
      beat: enemy.beat,
      telegraph: cloneTelegraph(enemy.telegraph) ?? enemy.telegraph,
      trace: traceTelegraphPath(state, enemy.telegraph)
    })
  }
  return result
}

