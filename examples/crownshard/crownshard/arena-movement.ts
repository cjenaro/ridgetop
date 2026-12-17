import {
  ARENA_DEPLOY_RANGE,
  ARENA_MAX_PRISM_TWISTS_PER_TURN,
  ARENA_USABLE_CARD_BY_ID,
  CARDINAL_DIRS
} from './arena-content.ts'
import type {
  ArenaState,
  ArenaUsableCardId
} from './arena-content.ts'
import {
  getArenaCardEffectiveCost,
  getArenaHeroSkills,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getCell,
  getCellHeight,
  getUnitRelicId,
  isBeamBlockingTerrain,
  isInBounds,
  manhattan
} from './arena-state.ts'
import { cellHeightLevel, facingVector } from './types.ts'
import type { GridCoord } from './types.ts'

export function getArenaMoveTiles(state: ArenaState, unitId: string): GridCoord[] {
  const unit = getArenaUnit(state, unitId)
  if (!unit || !unit.alive || unit.moved || state.phase !== 'player') return []

  const visited = new Map<string, number>()
  const queue: Array<{ readonly col: number; readonly row: number; readonly dist: number }> = [
    { col: unit.col, row: unit.row, dist: 0 }
  ]
  visited.set(`${unit.col},${unit.row}`, 0)
  const tiles: GridCoord[] = []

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
    if (cur.dist >= unit.move) continue

    const hCur = getCellHeight(state, cur.col, cur.row)
    for (const dir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(dir)
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!isInBounds(state, nc, nr)) continue
      const cell = getCell(state, nc, nr)
      if (!cell || !cell.walkable) continue
      const hNext = cellHeightLevel(cell)
      if (Math.abs(hNext - hCur) > 1) continue

      // Cannot pass through opposing units or Shards
      const occUnit = getArenaUnitAt(state, nc, nr)
      if (occUnit && occUnit.team !== unit.team) continue
      const occShard = getArenaShardAt(state, nc, nr)
      if (occShard) continue

      const key = `${nc},${nr}`
      const nextDist = cur.dist + 1
      const prevDist = visited.get(key)
      if (prevDist !== undefined && prevDist <= nextDist) continue
      visited.set(key, nextDist)
      queue.push({ col: nc, row: nr, dist: nextDist })
    }
  }

  tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
  return tiles
}

export function findArenaMovePath(
  state: ArenaState,
  unitId: string,
  toCol: number,
  toRow: number
): GridCoord[] {
  const unit = getArenaUnit(state, unitId)
  if (!unit || !unit.alive || unit.moved || state.phase !== 'player') return []
  if (!isInBounds(state, toCol, toRow)) return []
  if (toCol === unit.col && toRow === unit.row) return []

  const destCell = getCell(state, toCol, toRow)
  if (!destCell || !destCell.walkable) return []
  if (getArenaUnitAt(state, toCol, toRow) || getArenaShardAt(state, toCol, toRow)) return []

  const startKey = `${unit.col},${unit.row}`
  const targetKey = `${toCol},${toRow}`
  const visited = new Map<string, number>()
  const parent = new Map<string, GridCoord>()
  const queue: Array<{ readonly col: number; readonly row: number; readonly dist: number }> = [
    { col: unit.col, row: unit.row, dist: 0 }
  ]
  visited.set(startKey, 0)

  while (queue.length > 0) {
    const cur = queue.shift()
    if (!cur) break
    if (cur.col === toCol && cur.row === toRow) break
    if (cur.dist >= unit.move) continue

    const hCur = getCellHeight(state, cur.col, cur.row)
    for (const dir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(dir)
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!isInBounds(state, nc, nr)) continue
      const cell = getCell(state, nc, nr)
      if (!cell || !cell.walkable) continue
      const hNext = cellHeightLevel(cell)
      if (Math.abs(hNext - hCur) > 1) continue

      // Cannot pass through opposing units or Shards
      const occUnit = getArenaUnitAt(state, nc, nr)
      if (occUnit && occUnit.team !== unit.team) continue
      const occShard = getArenaShardAt(state, nc, nr)
      if (occShard) continue

      const key = `${nc},${nr}`
      const nextDist = cur.dist + 1
      const prevDist = visited.get(key)
      if (prevDist !== undefined && prevDist <= nextDist) continue
      visited.set(key, nextDist)
      parent.set(key, { col: cur.col, row: cur.row })
      queue.push({ col: nc, row: nr, dist: nextDist })
    }
  }

  if (!visited.has(targetKey)) return []

  const reversed: GridCoord[] = []
  let curCol = toCol
  let curRow = toRow
  let guard = state.cols * state.rows + 1
  while (guard > 0) {
    guard -= 1
    reversed.push({ col: curCol, row: curRow })
    if (curCol === unit.col && curRow === unit.row) break
    const prev = parent.get(`${curCol},${curRow}`)
    if (!prev) return []
    curCol = prev.col
    curRow = prev.row
  }
  reversed.reverse()
  return reversed
}

export function getArenaSkillTargetTiles(
  state: ArenaState,
  unitId: string,
  skillIndex: 0 | 1
): GridCoord[] {
  const unit = getArenaUnit(state, unitId)
  if (!unit || !unit.alive || unit.team !== 'ally' || unit.acted || state.phase !== 'player') {
    return []
  }
  if (!state.allowedSkillIndices.includes(skillIndex)) return []
  const skills = getArenaHeroSkills(unit)
  if (!skills) return []
  const skill = skills[skillIndex]
  const tiles: GridCoord[] = []

  if (skill.id === 'shield_ram' || skill.id === 'strike') {
    for (const dir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(dir)
      const nc = unit.col + dc
      const nr = unit.row + dr
      if (!isInBounds(state, nc, nr)) continue
      if (getArenaUnitAt(state, nc, nr) || getArenaShardAt(state, nc, nr)) {
        tiles.push({ col: nc, row: nr })
      }
    }
    return tiles
  }

  if (skill.id === 'meteor' || skill.id === 'gravity_well') {
    for (let row = 0; row < state.rows; row++) {
      for (let col = 0; col < state.cols; col++) {
        const dist = manhattan(unit.col, unit.row, col, row)
        if (dist >= 1 && dist <= skill.range) {
          tiles.push({ col, row })
        }
      }
    }
    return tiles
  }

  if (skill.id === 'kinetic_shot') {
    const maxRange =
      skill.range + (getUnitRelicId(state, unit) === 'prism_lens' ? 1 : 0)
    for (const dir of CARDINAL_DIRS) {
      const [dc, dr] = facingVector(dir)
      for (let step = 1; step <= maxRange; step++) {
        const nc = unit.col + dc * step
        const nr = unit.row + dr * step
        if (!isInBounds(state, nc, nr)) break
        const cell = getCell(state, nc, nr)
        if (!cell || isBeamBlockingTerrain(cell.terrain)) break
        tiles.push({ col: nc, row: nr })
        if (getArenaUnitAt(state, nc, nr) || getArenaShardAt(state, nc, nr)) break
      }
    }
    return tiles
  }

  if (skill.id === 'beacon_swap') {
    for (const other of state.units) {
      if (!other.alive || other.team !== 'ally' || other.id === unit.id) continue
      if (manhattan(unit.col, unit.row, other.col, other.row) <= skill.range) {
        tiles.push({ col: other.col, row: other.row })
      }
    }
    for (const shard of state.shards) {
      if (manhattan(unit.col, unit.row, shard.col, shard.row) <= skill.range) {
        tiles.push({ col: shard.col, row: shard.row })
      }
    }
    tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
    return tiles
  }

  return tiles
}

function isWithinRangeOfAnyHero(state: ArenaState, col: number, row: number, range: number): boolean {
  for (const unit of state.units) {
    if (unit.team === 'ally' && unit.alive && manhattan(unit.col, unit.row, col, row) <= range) {
      return true
    }
  }
  return false
}

function getPrismShardTiles(state: ArenaState): GridCoord[] {
  return state.shards
    .filter((s) => s.kind === 'prism')
    .map((s) => ({ col: s.col, row: s.row }))
}

function getEnemyUnitTiles(state: ArenaState): GridCoord[] {
  const tiles: GridCoord[] = []
  for (const unit of state.units) {
    if (unit.team === 'enemy' && unit.alive) {
      tiles.push({ col: unit.col, row: unit.row })
    }
  }
  tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
  return tiles
}

function getPulseShardTiles(state: ArenaState): GridCoord[] {
  return state.shards
    .filter((s) => s.kind === 'pulse')
    .map((s) => ({ col: s.col, row: s.row }))
}

function getPhaseSwapTargetTiles(state: ArenaState): GridCoord[] {
  const tiles: GridCoord[] = []
  for (const unit of state.units) {
    if (unit.team === 'ally' && unit.alive) {
      tiles.push({ col: unit.col, row: unit.row })
    }
  }
  for (const shard of state.shards) {
    tiles.push({ col: shard.col, row: shard.row })
  }
  tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
  return tiles
}

export interface ArenaSwapEndpoint {
  readonly kind: 'unit' | 'shard'
  readonly id: string
  readonly col: number
  readonly row: number
  readonly team: 'ally' | 'enemy' | null
}

export function getPhaseSwapEndpoints(state: ArenaState): ArenaSwapEndpoint[] {
  const endpoints: ArenaSwapEndpoint[] = []
  for (const unit of state.units) {
    if (unit.team === 'ally' && unit.alive) {
      endpoints.push({
        kind: 'unit',
        id: unit.id,
        col: unit.col,
        row: unit.row,
        team: unit.team
      })
    }
  }
  for (const shard of state.shards) {
    endpoints.push({
      kind: 'shard',
      id: shard.id,
      col: shard.col,
      row: shard.row,
      team: null
    })
  }
  return endpoints
}

function findPhaseSwapEndpoint(
  state: ArenaState,
  col: number,
  row: number
): ArenaSwapEndpoint | null {
  for (const endpoint of getPhaseSwapEndpoints(state)) {
    if (endpoint.col === col && endpoint.row === row) return endpoint
  }
  return null
}

export interface ResolvedPhaseSwap {
  readonly first: ArenaSwapEndpoint
  readonly second: ArenaSwapEndpoint
}

export function resolvePhaseSwap(
  state: ArenaState,
  col: number,
  row: number,
  pairCol: number | undefined,
  pairRow: number | undefined
): ResolvedPhaseSwap | null {
  if (pairCol === undefined || pairRow === undefined) return null
  const first = findPhaseSwapEndpoint(state, col, row)
  const second = findPhaseSwapEndpoint(state, pairCol, pairRow)
  if (!first || !second) return null
  if (first.kind === second.kind && first.id === second.id) return null
  if (first.kind === 'shard' && second.kind === 'shard') return null
  return { first, second }
}

export function getArenaCardTargetTiles(
  state: ArenaState,
  cardId: ArenaUsableCardId
): GridCoord[] {
  if (state.phase !== 'player') return []
  if (!state.usableCardIds.includes(cardId)) return []
  const spec = ARENA_USABLE_CARD_BY_ID[cardId]
  if (!spec) return []
  if (state.ap < getArenaCardEffectiveCost(state, cardId)) return []

  if (cardId === 'prism_twist') {
    if (state.prismTwistsUsed >= ARENA_MAX_PRISM_TWISTS_PER_TURN) return []
    return getPrismShardTiles(state)
  }

  if (state.usedCardsThisTurn.includes(cardId)) return []

  if (cardId === 'deploy_prism' || cardId === 'deploy_pulse') {
    const tiles: GridCoord[] = []
    for (let row = 0; row < state.rows; row++) {
      for (let col = 0; col < state.cols; col++) {
        const cell = getCell(state, col, row)
        if (!cell || !cell.walkable) continue
        if (getArenaUnitAt(state, col, row) || getArenaShardAt(state, col, row)) continue
        if (!isWithinRangeOfAnyHero(state, col, row, ARENA_DEPLOY_RANGE)) continue
        tiles.push({ col, row })
      }
    }
    return tiles
  }

  if (cardId === 'gale_shift') {
    const tiles: GridCoord[] = []
    for (const unit of state.units) {
      if (unit.alive) tiles.push({ col: unit.col, row: unit.row })
    }
    for (const shard of state.shards) {
      tiles.push({ col: shard.col, row: shard.row })
    }
    tiles.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
    return tiles
  }

  if (cardId === 'twin_twist') return getPrismShardTiles(state)
  if (cardId === 'phase_swap') return getPhaseSwapTargetTiles(state)
  if (cardId === 'aftershock') return getEnemyUnitTiles(state)
  if (cardId === 'shatter_command') return getPulseShardTiles(state)

  return []
}

