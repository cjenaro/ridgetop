import { TACTIC_BY_ID } from '../data.ts'
import { isCrackedPillarCell, isDestructibleCover } from '../destructible-cover.ts'
import { FACING_DIRS, GRID_COLS, GRID_ROWS, TALL_GRASS_RANGED_COVER, cellHeightAt, cellHeightLevel, facingToYaw, facingVector, isUnitDowned, terrainDefBonus } from '../types.ts'
import type { AttackArc, BattleState, BattleUnit, CampaignState, DangerZoneMap, DangerZoneTile, EnemyThreatMap, FacingDir, FacingExposureLevel, FacingExposureReport, FacingThreatEntry, FlankThreatTile, GameState, GridCell, GridCoord, MoveAttackTile, SkillSpec, TacticCardSpec } from '../types.ts'
import { canEvadeZoneOfControl, getOpposingZocSentinelsAt, previewPathOpportunityAttacks } from '../zoc.ts'
import { adjustCoverBonusForAttacker, computePassiveRangeBonus, unitTerrainMoveCost } from '../passives.ts'
import { computeFootprintMoveTiles, findFootprintPath, getFootprintCellsAt, getUnitFootprintCells, getUnitFootprintSize } from '../expansion-act2.ts'
import { isEnemyShrouded } from '../mutators.ts'
import { isCellInBounds, isIntactBarricade, manhattan, unitOrDownedAt, getUnitByUid, getHeroSkill, unitAt, computeTurnOrderPreview } from './core.ts'
import { getTacticByUid } from './campaign.ts'

export function canTraverseStep(fromCell: GridCell, toCell: GridCell, jump: number): boolean {
  if (!toCell.walkable) return false
  const hFrom = cellHeightLevel(fromCell)
  const hTo = cellHeightLevel(toCell)
  const diff = Math.abs(hTo - hFrom)
  const isRamp = fromCell.terrain === 'stairs' || toCell.terrain === 'stairs'
  const limit = isRamp ? jump + 1 : jump
  return diff <= limit
}

export function elevationDamageMultiplier(attackerLevel: number, defenderLevel: number): number {
  const diff = attackerLevel - defenderLevel
  if (diff >= 3) return 1.35
  if (diff === 2) return 1.28
  if (diff === 1) return 1.2
  if (diff === -1) return 0.92
  if (diff <= -2) return 0.85
  return 1.0
}

export function effectiveAttackRange(
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'>,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
  baseRange: number,
  attacker?: Partial<Pick<BattleUnit, 'heroId'>> | null
): number {
  if (baseRange <= 1) return baseRange
  const attackerLvl = cellHeightAt(battle, fromCol, fromRow)
  const diff = attackerLvl - cellHeightAt(battle, toCol, toRow)
  let eff = baseRange
  const elevBonus = diff >= 1 ? 1 : 0
  const passiveBonus = computePassiveRangeBonus(attacker, attackerLvl, baseRange)
  // High ground and Eagle Eyrie do not double-stack past +1 range (prevents 7-tile map sniping)
  if (diff <= -2) {
    eff = Math.max(1, eff - 1) + passiveBonus
  } else {
    eff += Math.min(1, elevBonus + passiveBonus)
  }
  return eff
}

export function isIndirectSkill(skill: SkillSpec | null): boolean {
  if (!skill) return false
  if (skill.target === 'self' || skill.target === 'ally') return true
  if (skill.pattern === 'area3' || skill.pattern === 'cross' || skill.pattern === 'aura' || skill.pattern === 'self') return true
  if (skill.id === 'shadowstep' || skill.id === 'phantom_exec') return true
  return false
}

export function hasLineOfSight(
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'>,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
  indirect = false
): boolean {
  if (indirect) return true
  const dx = toCol - fromCol
  const dy = toRow - fromRow
  if (Math.abs(dx) + Math.abs(dy) <= 1) return true

  const eyeH = cellHeightAt(battle, fromCol, fromRow) + 1.0
  const targetH = cellHeightAt(battle, toCol, toRow) + 0.8

  const cellBlocks = (col: number, row: number, t: number): boolean => {
    if (!isCellInBounds(col, row, battle.cols, battle.rows)) return false
    const cell = battle.cells[row][col]
    if (!cell || cell.terrain === 'void') return false
    const sightH = eyeH * (1 - t) + targetH * t
    const lvl = cellHeightLevel(cell)
    if (cell.terrain === 'pillar' || isCrackedPillarCell(cell)) return lvl + 2.5 > sightH
    if (isIntactBarricade(cell)) return lvl + 1.8 > sightH
    if (lvl > sightH + 0.05) return true
    return false
  }

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity
  let tMaxX = dx !== 0 ? 0.5 * tDeltaX : Infinity
  let tMaxY = dy !== 0 ? 0.5 * tDeltaY : Infinity
  let cx = fromCol
  let cy = fromRow
  let tPrev = 0
  let guard = 0

  while ((cx !== toCol || cy !== toRow) && guard++ < 64) {
    if (Math.abs(tMaxX - tMaxY) < 1e-6) {
      const tCorner = Math.min(1, tMaxX)
      if (cellBlocks(cx + stepX, cy, tCorner) && cellBlocks(cx, cy + stepY, tCorner)) {
        return false
      }
      tPrev = tCorner
      cx += stepX
      cy += stepY
      tMaxX += tDeltaX
      tMaxY += tDeltaY
    } else if (tMaxX < tMaxY) {
      tPrev = Math.min(1, tMaxX)
      cx += stepX
      tMaxX += tDeltaX
    } else {
      tPrev = Math.min(1, tMaxY)
      cy += stepY
      tMaxY += tDeltaY
    }
    if (cx === toCol && cy === toRow) break
    const tNext = Math.min(tMaxX, tMaxY, 1)
    const tMid = (tPrev + tNext) * 0.5
    if (cellBlocks(cx, cy, tMid)) return false
  }
  return true
}

export function computeCoverBonus(
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'>,
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
  attacker?: Partial<Pick<BattleUnit, 'heroId' | 'weaponId' | 'armorId' | 'relicId'>> | null
): number {
  const dist = manhattan(fromCol, fromRow, toCol, toRow)
  if (dist < 2) return 0
  const ac = fromCol - toCol
  const ar = fromRow - toRow
  const defCell = isCellInBounds(toCol, toRow, battle.cols, battle.rows) ? battle.cells[toRow][toCol] : undefined
  const defLvl = cellHeightAt(battle, toCol, toRow)
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
  let best = defCell?.terrain === 'tall_grass' ? TALL_GRASS_RANGED_COVER : 0
  for (const [dc, dr] of dirs) {
    const nc = toCol + dc
    const nr = toRow + dr
    if (!isCellInBounds(nc, nr, battle.cols, battle.rows)) continue
    const neighbor = battle.cells[nr][nc]
    if (!neighbor || neighbor.terrain === 'void') continue
    const isCoverWall = neighbor.terrain === 'pillar' || isDestructibleCover(neighbor)
    const isCliffWall = !isCoverWall && cellHeightLevel(neighbor) >= defLvl + 2
    if (!isCoverWall && !isCliffWall) continue
    const facingAttacker = ac * dc + ar * dr > 0
    if (facingAttacker) {
      best = Math.max(best, 4)
    } else if (isCoverWall) {
      best = Math.max(best, 2)
    }
  }
  return adjustCoverBonusForAttacker(best, attacker, cellHeightAt(battle, fromCol, fromRow))
}

function computeReachableMoveTiles(
  battle: BattleState,
  unit: BattleUnit,
  ignoreMoved: boolean
): GridCoord[] {
  if (!unit.alive || (!ignoreMoved && unit.moved) || unit.stunTurns > 0) return []
  if (getUnitFootprintSize(unit) > 1) {
    return computeFootprintMoveTiles(battle, unit, ignoreMoved)
  }
  const maxMove = Math.max(1, unit.move - (unit.slowTurns > 0 ? 1 : 0))
  // State includes whether the unit has already spent its +1 Ice Sheet slick-glide momentum step
  const visited = new Map<string, number>()
  const queue: { col: number; row: number; dist: number; steps: number; glided: 0 | 1 }[] = [
    { col: unit.col, row: unit.row, dist: 0, steps: 0, glided: 0 }
  ]
  visited.set(`${unit.col},${unit.row},0`, 0)
  const reached = new Set<string>()
  const result: GridCoord[] = []
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const

  while (queue.length > 0) {
    let bestIdx = 0
    for (let i = 1; i < queue.length; i++) {
      if (
        queue[i].dist < queue[bestIdx].dist ||
        (queue[i].dist === queue[bestIdx].dist && queue[i].steps < queue[bestIdx].steps)
      ) {
        bestIdx = i
      }
    }
    const cur = queue.splice(bestIdx, 1)[0]
    if (!cur) break
    const curBest = visited.get(`${cur.col},${cur.row},${cur.glided}`)
    if (curBest !== undefined && cur.dist > curBest) continue
    if (cur.steps > 0) {
      const posKey = `${cur.col},${cur.row}`
      if (!reached.has(posKey)) {
        reached.add(posKey)
        const occ = unitOrDownedAt(battle, cur.col, cur.row)
        if (!occ) result.push({ col: cur.col, row: cur.row })
      }
    }
    const fromCell = battle.cells[cur.row][cur.col]
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!isCellInBounds(nc, nr, battle.cols, battle.rows)) continue
      const cell = battle.cells[nr][nc]
      if (!canTraverseStep(fromCell, cell, unit.jump)) continue
      const occ = unitOrDownedAt(battle, nc, nr)
      if (occ && occ.team !== unit.team) continue
      const baseCost = unitTerrainMoveCost(unit, cell.terrain)
      const canGlide = cur.glided === 0 && (cell.terrain === 'ice' || fromCell.terrain === 'ice')
      const stepCost = canGlide ? Math.max(0, baseCost - 1) : baseCost
      const nextGlided: 0 | 1 = canGlide ? 1 : cur.glided
      const nextDist = cur.dist + stepCost
      if (nextDist > maxMove) continue
      const key = `${nc},${nr},${nextGlided}`
      const prev = visited.get(key)
      if (prev === undefined || nextDist < prev) {
        visited.set(key, nextDist)
        queue.push({ col: nc, row: nr, dist: nextDist, steps: cur.steps + 1, glided: nextGlided })
      }
    }
  }
  return result
}

export function computeMoveTiles(battle: BattleState, unit: BattleUnit): { col: number; row: number }[] {
  return computeReachableMoveTiles(battle, unit, false)
}

function arcSeverity(arc: AttackArc): number {
  return arc === 'back' ? 2 : arc === 'flank' ? 1 : 0
}

/**
 * Pure simulation helper: compute a single enemy's reachable movement tiles, elevation/LoS-aware attack reach,
 * and tiles where that enemy can land a Flank or Backstab against currently alive allies.
 */
export function computeEnemyThreat(battle: BattleState, enemyUid: string): EnemyThreatMap {
  const enemy = getUnitByUid(battle, enemyUid)
  if (!enemy || enemy.team !== 'enemy' || enemy.stunTurns > 0) {
    return {
      enemyUid,
      moveTiles: [],
      attackTiles: [],
      flankThreatTiles: [],
      flankOriginTiles: []
    }
  }

  const moveTiles = computeReachableMoveTiles(battle, enemy, true)
  const stagingTiles: GridCoord[] = [{ col: enemy.col, row: enemy.row }, ...moveTiles]
  const allyByKey = new Map<string, BattleUnit>()
  for (const unit of battle.units) {
    if (unit.alive && unit.team === 'ally') {
      allyByKey.set(`${unit.col},${unit.row}`, unit)
    }
  }

  const attackSeen = new Set<string>()
  const attackTiles: GridCoord[] = []
  const flankByTargetKey = new Map<string, FlankThreatTile>()
  const flankByOriginKey = new Map<string, FlankThreatTile>()
  const indirect = enemy.isBoss
  const maxSpan = enemy.range > 1 ? enemy.range + 1 : enemy.range

  const fpSize = getUnitFootprintSize(enemy)
  for (const stage of stagingTiles) {
    const fpCells = getFootprintCellsAt(stage.col, stage.row, fpSize)
    const fpKeySet = fpSize > 1 ? new Set(fpCells.map(fc => `${fc.col},${fc.row}`)) : null
    for (const origin of fpCells) {
      const rMin = Math.max(0, origin.row - maxSpan)
      const rMax = Math.min(battle.rows - 1, origin.row + maxSpan)
      const cMin = Math.max(0, origin.col - maxSpan)
      const cMax = Math.min(battle.cols - 1, origin.col + maxSpan)

      for (let row = rMin; row <= rMax; row++) {
        for (let col = cMin; col <= cMax; col++) {
          const d = manhattan(origin.col, origin.row, col, row)
          if (d < 1 || d > maxSpan) continue
          const key = `${col},${row}`
          if (fpKeySet && fpKeySet.has(key)) continue
          const cell = battle.cells[row]?.[col]
          if (!cell || !cell.walkable) continue
          const effRange = effectiveAttackRange(battle, origin.col, origin.row, col, row, enemy.range)
          if (d > effRange) continue
          if (!hasLineOfSight(battle, origin.col, origin.row, col, row, indirect)) continue

          if (!attackSeen.has(key)) {
            attackSeen.add(key)
            attackTiles.push({ col, row })
          }

          const ally = allyByKey.get(key)
          if (ally) {
            const arc = computeAttackArc(origin.col, origin.row, ally.col, ally.row, ally.facing)
            if (arc === 'flank' || arc === 'back') {
              const prevTgt = flankByTargetKey.get(key)
              if (!prevTgt || arcSeverity(arc) > arcSeverity(prevTgt.arc)) {
                flankByTargetKey.set(key, {
                  col: ally.col,
                  row: ally.row,
                  targetUid: ally.uid,
                  arc,
                  fromCol: origin.col,
                  fromRow: origin.row
                })
              }
              const originKey = `${origin.col},${origin.row}`
              const prevOrg = flankByOriginKey.get(originKey)
              if (!prevOrg || arcSeverity(arc) > arcSeverity(prevOrg.arc)) {
                flankByOriginKey.set(originKey, {
                  col: origin.col,
                  row: origin.row,
                  targetUid: ally.uid,
                  arc,
                  fromCol: ally.col,
                  fromRow: ally.row
                })
              }
            }
          }
        }
      }
    }
  }

  return {
    enemyUid: enemy.uid,
    moveTiles,
    attackTiles,
    flankThreatTiles: Array.from(flankByTargetKey.values()),
    flankOriginTiles: Array.from(flankByOriginKey.values())
  }
}

/**
 * Pure simulation helper: compute the union of all alive, non-stunned enemies' attack reaches across
 * the board, along with per-tile threat counts and flank/backstab risk flags against current heroes.
 */
export function computeDangerZone(battle: BattleState): DangerZoneMap {
  const enemyThreats: EnemyThreatMap[] = []
  const byKey = new Map<string, {
    col: number
    row: number
    enemyUids: string[]
    highestArc: AttackArc
    hasFlankRisk: boolean
    hasBackstabRisk: boolean
  }>()

  for (const unit of battle.units) {
    if (!unit.alive || unit.team !== 'enemy' || unit.stunTurns > 0 || isEnemyShrouded(battle, unit)) continue
    const threat = computeEnemyThreat(battle, unit.uid)
    enemyThreats.push(threat)

    const flankMap = new Map<string, FlankThreatTile>()
    for (const ft of threat.flankThreatTiles) {
      flankMap.set(`${ft.col},${ft.row}`, ft)
    }

    for (const tile of threat.attackTiles) {
      const key = `${tile.col},${tile.row}`
      let entry = byKey.get(key)
      if (!entry) {
        entry = {
          col: tile.col,
          row: tile.row,
          enemyUids: [],
          highestArc: 'front',
          hasFlankRisk: false,
          hasBackstabRisk: false
        }
        byKey.set(key, entry)
      }
      entry.enemyUids.push(unit.uid)
      const ft = flankMap.get(key)
      if (ft) {
        entry.hasFlankRisk = true
        if (ft.arc === 'back') {
          entry.hasBackstabRisk = true
          entry.highestArc = 'back'
        } else if (entry.highestArc === 'front') {
          entry.highestArc = 'flank'
        }
      }
    }
  }

  for (const tg of battle.bossTelegraphs) {
    const caster = battle.units.find(u => u.uid === tg.casterUid && u.alive)
    if (!caster) continue
    for (const cell of tg.cells) {
      const key = `${cell.col},${cell.row}`
      let entry = byKey.get(key)
      if (!entry) {
        entry = {
          col: cell.col,
          row: cell.row,
          enemyUids: [],
          highestArc: 'front',
          hasFlankRisk: false,
          hasBackstabRisk: false
        }
        byKey.set(key, entry)
      }
      if (!entry.enemyUids.includes(tg.casterUid)) {
        entry.enemyUids.push(tg.casterUid)
      }
    }
  }

  const tiles: DangerZoneTile[] = Array.from(byKey.values()).map(e => ({
    col: e.col,
    row: e.row,
    threatCount: e.enemyUids.length,
    enemyUids: e.enemyUids,
    highestArc: e.highestArc,
    hasFlankRisk: e.hasFlankRisk,
    hasBackstabRisk: e.hasBackstabRisk
  }))

  return { tiles, enemyThreats }
}

export function findGridPath(
  battle: BattleState,
  unit: BattleUnit,
  goalCol: number,
  goalRow: number
): { col: number; row: number }[] {
  if (getUnitFootprintSize(unit) > 1) {
    return findFootprintPath(battle, unit, goalCol, goalRow)
  }
  const maxMove = Math.max(1, unit.move - (unit.slowTurns > 0 ? 1 : 0))
  const ignoreZoc = canEvadeZoneOfControl(unit)
  const startStateKey = `${unit.col},${unit.row},0,0`
  const parent = new Map<string, { col: number; row: number; prevKey: string } | null>()
  const distMap = new Map<string, { dist: number; steps: number; oaRisk: number }>()
  const queue: { col: number; row: number; dist: number; steps: number; oaRisk: number; glided: 0 | 1; hasOa: 0 | 1 }[] = [
    { col: unit.col, row: unit.row, dist: 0, steps: 0, oaRisk: 0, glided: 0, hasOa: 0 }
  ]
  parent.set(startStateKey, null)
  distMap.set(startStateKey, { dist: 0, steps: 0, oaRisk: 0 })
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
  let goalStateKey: string | null = null

  const isBetterCost = (
    aDist: number,
    aSteps: number,
    aRisk: number,
    bDist: number,
    bSteps: number,
    bRisk: number
  ): boolean => {
    if (aRisk !== bRisk) return aRisk < bRisk
    if (aDist !== bDist) return aDist < bDist
    return aSteps < bSteps
  }

  while (queue.length > 0) {
    let bestIdx = 0
    for (let i = 1; i < queue.length; i++) {
      if (
        isBetterCost(
          queue[i].dist, queue[i].steps, queue[i].oaRisk,
          queue[bestIdx].dist, queue[bestIdx].steps, queue[bestIdx].oaRisk
        )
      ) {
        bestIdx = i
      }
    }
    const cur = queue.splice(bestIdx, 1)[0]
    if (!cur) break
    const curKey = `${cur.col},${cur.row},${cur.glided},${cur.hasOa}`
    const curBest = distMap.get(curKey)
    if (curBest && isBetterCost(curBest.dist, curBest.steps, curBest.oaRisk, cur.dist, cur.steps, cur.oaRisk)) continue
    if (cur.col === goalCol && cur.row === goalRow) {
      goalStateKey = curKey
      break
    }
    const fromCell = battle.cells[cur.row][cur.col]
    const leavingOaRisk = ignoreZoc ? 0 : getOpposingZocSentinelsAt(battle, unit.team, cur.col, cur.row).length
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!isCellInBounds(nc, nr, battle.cols, battle.rows)) continue
      const cell = battle.cells[nr][nc]
      if (!canTraverseStep(fromCell, cell, unit.jump)) continue
      const occ = unitOrDownedAt(battle, nc, nr)
      if (occ && occ.team !== unit.team) continue
      const baseCost = unitTerrainMoveCost(unit, cell.terrain)
      const canGlide = cur.glided === 0 && (cell.terrain === 'ice' || fromCell.terrain === 'ice')
      const stepCost = canGlide ? Math.max(0, baseCost - 1) : baseCost
      const nextGlided: 0 | 1 = canGlide ? 1 : cur.glided
      const nextDist = cur.dist + stepCost
      const nextSteps = cur.steps + 1
      const nextOaRisk = cur.oaRisk + leavingOaRisk
      if (nextDist > maxMove) continue
      const nextHasOa: 0 | 1 = nextOaRisk > 0 ? 1 : 0
      const key = `${nc},${nr},${nextGlided},${nextHasOa}`
      const prev = distMap.get(key)
      if (!prev || isBetterCost(nextDist, nextSteps, nextOaRisk, prev.dist, prev.steps, prev.oaRisk)) {
        parent.set(key, { col: cur.col, row: cur.row, prevKey: curKey })
        distMap.set(key, { dist: nextDist, steps: nextSteps, oaRisk: nextOaRisk })
        queue.push({ col: nc, row: nr, dist: nextDist, steps: nextSteps, oaRisk: nextOaRisk, glided: nextGlided, hasOa: nextHasOa })
      }
    }
  }

  if (!goalStateKey) return []
  const path: { col: number; row: number }[] = []
  let currKey: string | null = goalStateKey
  let currCol = goalCol
  let currRow = goalRow
  while (currKey) {
    if (currCol === unit.col && currRow === unit.row) break
    path.push({ col: currCol, row: currRow })
    const p: { col: number; row: number; prevKey: string } | null = parent.get(currKey) ?? null
    if (!p) break
    currCol = p.col
    currRow = p.row
    currKey = p.prevKey
  }
  path.reverse()
  return path
}

export function computeAttackArc(
  fromCol: number,
  fromRow: number,
  targetCol: number,
  targetRow: number,
  targetFacing: FacingDir
): AttackArc {
  const vc = fromCol - targetCol
  const vr = fromRow - targetRow
  if (vc === 0 && vr === 0) return 'front'
  const [fc, fr] = facingVector(targetFacing)
  const dot = vc * fc + vr * fr
  const cross = Math.abs(vc * fr - vr * fc)
  if (dot > 0 && dot >= cross) return 'front'
  if (dot < 0 && -dot >= cross) return 'back'
  return 'flank'
}

export function attackArcModifiers(arc: AttackArc): { readonly dmgMul: number; readonly critBonus: number } {
  if (arc === 'back') return { dmgMul: 1.25, critBonus: 0.15 }
  if (arc === 'flank') return { dmgMul: 1.12, critBonus: 0.08 }
  return { dmgMul: 1.0, critBonus: 0 }
}

export function setUnitFacing(unit: BattleUnit, dir: FacingDir): void {
  unit.facing = dir
  unit.yaw = facingToYaw(dir)
}

export function rotateActiveUnitFacing(state: GameState, dir?: FacingDir): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return false
  if (battle.units.some(u => u.path.length > 0)) return false
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!active || active.team !== 'ally') return false
  if (battle.autoBattle) battle.autoBattle = false
  const nextDir = dir ?? FACING_DIRS[(FACING_DIRS.indexOf(active.facing) + 1) % FACING_DIRS.length]
  setUnitFacing(active, nextDir)
  if (battle.facingPicker && battle.facingPicker.unitUid === active.uid) {
    battle.facingPicker.previewFacing = nextDir
  }
  state.sounds.push({ kind: 'card', pitch: 1.12 })
  return true
}

function computeReachableTilesForThreat(battle: BattleState, unit: BattleUnit): { col: number; row: number }[] {
  return computeReachableMoveTiles(battle, unit, true)
}

function opponentThreatStatus(
  battle: BattleState,
  opp: BattleUnit,
  target: BattleUnit
): { inRangeNow: boolean; canReachNextTurn: boolean; distance: number } {
  const distance = manhattan(opp.col, opp.row, target.col, target.row)
  if (opp.stunTurns > 0) {
    return { inRangeNow: false, canReachNextTurn: false, distance }
  }
  const effRangeNow = effectiveAttackRange(battle, opp.col, opp.row, target.col, target.row, opp.range)
  const hasLoSNow = opp.isBoss || hasLineOfSight(battle, opp.col, opp.row, target.col, target.row, false)
  const inRangeNow = distance <= effRangeNow && hasLoSNow
  if (inRangeNow) {
    return { inRangeNow: true, canReachNextTurn: true, distance }
  }
  // Quick lower-bound reject before running BFS
  const maxMove = Math.max(1, opp.move - (opp.slowTurns > 0 ? 1 : 0))
  if (distance > maxMove + opp.range + 2) {
    return { inRangeNow: false, canReachNextTurn: false, distance }
  }
  const tiles = computeReachableTilesForThreat(battle, opp)
  for (const t of tiles) {
    const d = manhattan(t.col, t.row, target.col, target.row)
    const effR = effectiveAttackRange(battle, t.col, t.row, target.col, target.row, opp.range)
    if (d <= effR && (opp.isBoss || hasLineOfSight(battle, t.col, t.row, target.col, target.row, false))) {
      return { inRangeNow: false, canReachNextTurn: true, distance }
    }
  }
  return { inRangeNow: false, canReachNextTurn: false, distance }
}

function buildFacingExposureFromThreats(
  unit: BattleUnit,
  facing: FacingDir,
  activeThreats: readonly { opp: BattleUnit; inRangeNow: boolean; canReachNextTurn: boolean; distance: number }[]
): FacingExposureReport {
  const threats: FacingThreatEntry[] = []
  let backstabCount = 0
  let flankCount = 0
  const backNames: string[] = []
  const flankNames: string[] = []

  for (const item of activeThreats) {
    const arc = computeAttackArc(item.opp.col, item.opp.row, unit.col, unit.row, facing)
    threats.push({
      enemyUid: item.opp.uid,
      enemyName: item.opp.name,
      arc,
      inRangeNow: item.inRangeNow,
      canReachNextTurn: item.canReachNextTurn,
      distance: item.distance
    })
    if (arc === 'back') {
      backstabCount += 1
      backNames.push(item.opp.name)
    } else if (arc === 'flank') {
      flankCount += 1
      flankNames.push(item.opp.name)
    }
  }

  const level: FacingExposureLevel = backstabCount > 0 ? 'back' : flankCount > 0 ? 'flank' : 'safe'
  const worstArc: AttackArc = backstabCount > 0 ? 'back' : flankCount > 0 ? 'flank' : 'front'
  let warningText: string | null = null
  if (backstabCount > 0) {
    warningText = backstabCount === 1
      ? `BACKSTAB RISK (${backNames[0]})`
      : `BACKSTAB RISK (${backstabCount} foes)`
  } else if (flankCount > 0) {
    warningText = flankCount === 1
      ? `FLANK EXPOSED (${flankNames[0]})`
      : `FLANK EXPOSED (${flankCount} foes)`
  }

  return {
    facing,
    level,
    worstArc,
    backstabCount,
    flankCount,
    threats,
    warningText
  }
}

/**
 * Evaluates whether any opposing unit in threat range (currently in attack range or able to reach
 * and strike on its next turn) gains a Backstab or Flank arc against `unitUid` when facing `facing`.
 */
export function evaluateFacingExposure(
  battle: BattleState,
  unitUid: string,
  facing: FacingDir
): FacingExposureReport {
  const unit = getUnitByUid(battle, unitUid)
  if (!unit || !unit.alive) {
    return {
      facing,
      level: 'safe',
      worstArc: 'front',
      backstabCount: 0,
      flankCount: 0,
      threats: [],
      warningText: null
    }
  }
  const activeThreats: { opp: BattleUnit; inRangeNow: boolean; canReachNextTurn: boolean; distance: number }[] = []
  for (const opp of battle.units) {
    if (!opp.alive || opp.team === unit.team) continue
    const st = opponentThreatStatus(battle, opp, unit)
    if (st.inRangeNow || st.canReachNextTurn) {
      activeThreats.push({ opp, ...st })
    }
  }
  return buildFacingExposureFromThreats(unit, facing, activeThreats)
}

/** Evaluates facing exposure across all 4 cardinal facings in one pass. */
export function evaluateAllFacingExposures(
  battle: BattleState,
  unitUid: string
): Record<FacingDir, FacingExposureReport> {
  const unit = getUnitByUid(battle, unitUid)
  if (!unit || !unit.alive) {
    return {
      n: evaluateFacingExposure(battle, unitUid, 'n'),
      e: evaluateFacingExposure(battle, unitUid, 'e'),
      s: evaluateFacingExposure(battle, unitUid, 's'),
      w: evaluateFacingExposure(battle, unitUid, 'w')
    }
  }
  const activeThreats: { opp: BattleUnit; inRangeNow: boolean; canReachNextTurn: boolean; distance: number }[] = []
  for (const opp of battle.units) {
    if (!opp.alive || opp.team === unit.team) continue
    const st = opponentThreatStatus(battle, opp, unit)
    if (st.inRangeNow || st.canReachNextTurn) {
      activeThreats.push({ opp, ...st })
    }
  }
  return {
    n: buildFacingExposureFromThreats(unit, 'n', activeThreats),
    e: buildFacingExposureFromThreats(unit, 'e', activeThreats),
    s: buildFacingExposureFromThreats(unit, 's', activeThreats),
    w: buildFacingExposureFromThreats(unit, 'w', activeThreats)
  }
}

/**
 * Evaluates all 4 cardinal facings against all alive opposing units (weighted by distance, attack reach,
 * and ATK/threat) and returns the facing that minimizes backstab/flank exposure while facing the
 * nearest/highest-threat opponent.
 */
export function chooseOptimalTurnEndFacing(battle: BattleState, unit: BattleUnit): FacingDir {
  if (!unit.alive) return unit.facing
  const opponents = battle.units.filter(u => u.alive && u.team !== unit.team)
  if (opponents.length === 0) return unit.facing

  const weighted = opponents.map(opp => {
    const st = opponentThreatStatus(battle, opp, unit)
    const dist = Math.max(1, st.distance)
    const atkPower = opp.atk * (opp.empowerTurns > 0 ? 1.25 : 1.0) * (1 + opp.crit * 0.5)
    const reachMul = st.inRangeNow ? 3.2 : st.canReachNextTurn ? 1.8 : 0.65
    const stunMul = opp.stunTurns > 0 ? 0.35 : 1.0
    const weight = (atkPower * reachMul * stunMul) / (dist + 0.5)
    const vc = opp.col - unit.col
    const vr = opp.row - unit.row
    const norm = Math.hypot(vc, vr) || 1
    return { opp, weight, nx: vc / norm, nz: vr / norm }
  })

  let bestDir: FacingDir = unit.facing
  let bestScore = -Infinity
  for (const dir of FACING_DIRS) {
    const [fc, fr] = facingVector(dir)
    let score = dir === unit.facing ? 0.01 : 0
    for (const item of weighted) {
      const arc = computeAttackArc(item.opp.col, item.opp.row, unit.col, unit.row, dir)
      if (arc === 'back') score -= 100 * item.weight
      else if (arc === 'flank') score -= 35 * item.weight
      else score += 15 * item.weight
      const align = item.nx * fc + item.nz * fr
      score += align * 12 * item.weight
    }
    if (score > bestScore) {
      bestScore = score
      bestDir = dir
    }
  }
  return bestDir
}

/** Enter the on-board 4-way Wait-to-Face directional picker for the active hero. */
export function beginWaitFacingPicker(state: GameState): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return false
  if (battle.units.some(u => u.path.length > 0)) return false
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!active || !active.alive || active.team !== 'ally') return false
  if (battle.autoBattle) battle.autoBattle = false
  if (battle.facingPicker && battle.facingPicker.unitUid === active.uid) return true

  battle.selectedUnitUid = active.uid
  battle.armedSkillIndex = null
  battle.armedTacticUid = null
  battle.pendingAction = null
  battle.moveTiles = []
  battle.targetTiles = []
  battle.moveAttackTiles = []
  battle.facingPicker = {
    unitUid: active.uid,
    originalFacing: active.facing,
    previewFacing: active.facing
  }
  state.sounds.push({ kind: 'card', pitch: 1.15 })
  return true
}

/** Live-preview a candidate facing direction while the Wait-to-Face picker is open. */
export function previewWaitFacing(state: GameState, dir: FacingDir): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player' || !battle.facingPicker) return false
  const active = getUnitByUid(battle, battle.facingPicker.unitUid)
  if (!active || !active.alive || active.team !== 'ally') {
    battle.facingPicker = null
    return false
  }
  if (battle.facingPicker.previewFacing === dir && active.facing === dir) return false
  battle.facingPicker.previewFacing = dir
  setUnitFacing(active, dir)
  state.sounds.push({ kind: 'card', pitch: 1.08 })
  return true
}

/** Cancel the Wait-to-Face picker, restoring the active hero's pre-picker facing without ending the turn. */
export function cancelWaitFacingPicker(state: GameState): boolean {
  const battle = state.battle
  if (!battle || !battle.facingPicker) return false
  const picker = battle.facingPicker
  const active = getUnitByUid(battle, picker.unitUid)
  if (active && active.alive) {
    setUnitFacing(active, picker.originalFacing)
  }
  battle.facingPicker = null
  if (battle.phase === 'player') {
    refreshHighlights(battle, state.campaign)
  }
  state.sounds.push({ kind: 'card', pitch: 0.92 })
  return true
}

export function computeTargetTiles(
  battle: BattleState,
  unit: BattleUnit,
  skillIndex: number | null
): { col: number; row: number }[] {
  if (!unit.alive || unit.acted || unit.stunTurns > 0) return []
  const targets: { col: number; row: number }[] = []

  if (skillIndex === null || skillIndex === -1) {
    // Basic attack targets all visible enemies (including every in-range cell of a 2x2 raid boss!) & intact barricades
    for (const other of battle.units) {
      if (!other.alive || other.team === unit.team) continue
      if (unit.team === 'ally' && isEnemyShrouded(battle, other)) continue
      for (const fc of getUnitFootprintCells(other)) {
        const effRange = effectiveAttackRange(battle, unit.col, unit.row, fc.col, fc.row, unit.range, unit)
        if (
          manhattan(unit.col, unit.row, fc.col, fc.row) <= effRange &&
          hasLineOfSight(battle, unit.col, unit.row, fc.col, fc.row, false)
        ) {
          targets.push({ col: fc.col, row: fc.row })
        }
      }
    }
    for (let row = 0; row < battle.rows; row++) {
      for (let col = 0; col < battle.cols; col++) {
        if (!isDestructibleCover(battle.cells[row][col])) continue
        const d = manhattan(unit.col, unit.row, col, row)
        const effRange = effectiveAttackRange(battle, unit.col, unit.row, col, row, unit.range, unit)
        if (d >= 1 && d <= effRange && hasLineOfSight(battle, unit.col, unit.row, col, row, false)) {
          targets.push({ col, row })
        }
      }
    }
    return targets
  }

  const skill = getHeroSkill(unit, skillIndex)
  if (!skill || unit.cooldowns[skillIndex] > 0) return []

  if (skill.target === 'self') {
    return [{ col: unit.col, row: unit.row }]
  }

  // Free-tile & friendly-fire skill targeting:
  // Any non-pillar, non-void tile within elevation-adjusted skill range & LoS can be targeted.
  // Offensive skills start at distance 1 so clicking your own tile doesn't accidentally self-hit.
  const minDist = skill.target === 'ally' ? 0 : 1
  const indirect = isIndirectSkill(skill)
  for (let row = 0; row < battle.rows; row++) {
    for (let col = 0; col < battle.cols; col++) {
      const terrain = battle.cells[row][col].terrain
      if (terrain === 'pillar' || terrain === 'void') continue
      if (unit.team === 'ally') {
        const occ = unitAt(battle, col, row)
        if (occ && isEnemyShrouded(battle, occ)) continue
      }
      const d = manhattan(unit.col, unit.row, col, row)
      const effRange = effectiveAttackRange(battle, unit.col, unit.row, col, row, skill.range, unit)
      if (d >= minDist && d <= effRange && hasLineOfSight(battle, unit.col, unit.row, col, row, indirect)) {
        targets.push({ col, row })
      }
    }
  }
  return targets
}

export function computeTacticTargetTiles(
  battle: BattleState,
  campaign: CampaignState,
  tacticUid: string
): { col: number; row: number }[] {
  const owned = getTacticByUid(campaign, tacticUid)
  if (!owned) return []
  const spec = TACTIC_BY_ID[owned.tacticId]
  if (!spec || battle.ap < spec.cost) return []
  const out: { col: number; row: number }[] = []

  if (spec.target === 'any') {
    for (const u of battle.units) {
      if (u.team === 'ally' && (u.alive || (Boolean(spec.canRevive) && isUnitDowned(u)))) {
        out.push({ col: u.col, row: u.row })
      }
    }
    return out
  }
  if (spec.target === 'ally') {
    for (const u of battle.units) {
      if (u.team === 'ally' && (u.alive || (Boolean(spec.canRevive) && isUnitDowned(u)))) {
        out.push({ col: u.col, row: u.row })
      }
    }
    return out
  }
  if (spec.target === 'enemy') {
    for (const u of battle.units) {
      if (u.alive && u.team === 'enemy' && !isEnemyShrouded(battle, u)) {
        for (const fc of getUnitFootprintCells(u)) {
          out.push({ col: fc.col, row: fc.row })
        }
      }
    }
    if (spec.damage > 0) {
      for (let row = 0; row < battle.rows; row++) {
        for (let col = 0; col < battle.cols; col++) {
          if (isDestructibleCover(battle.cells[row][col])) out.push({ col, row })
        }
      }
    }
    return out
  }
  for (let row = 0; row < battle.rows; row++) {
    for (let col = 0; col < battle.cols; col++) {
      const terrain = battle.cells[row][col].terrain
      if (terrain !== 'pillar' && terrain !== 'void') out.push({ col, row })
    }
  }
  return out
}

export function getPatternCells(
  centerCol: number,
  centerRow: number,
  pattern: SkillSpec['pattern'] | TacticCardSpec['pattern'],
  cols = GRID_COLS,
  rows = GRID_ROWS
): { col: number; row: number }[] {
  const out: { col: number; row: number }[] = []
  const pushIf = (c: number, r: number) => {
    if (isCellInBounds(c, r, cols, rows)) out.push({ col: c, row: r })
  }
  if (pattern === 'single' || pattern === 'self') {
    pushIf(centerCol, centerRow)
  } else if (pattern === 'cross' || pattern === 'aura') {
    pushIf(centerCol, centerRow)
    pushIf(centerCol + 1, centerRow)
    pushIf(centerCol - 1, centerRow)
    pushIf(centerCol, centerRow + 1)
    pushIf(centerCol, centerRow - 1)
  } else if (pattern === 'area3') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        pushIf(centerCol + dc, centerRow + dr)
      }
    }
  } else {
    pushIf(centerCol, centerRow)
  }
  return out
}

export function pickBestApproachTile(
  battle: BattleState,
  unit: BattleUnit,
  moveTiles: readonly { col: number; row: number }[],
  targetCol: number,
  targetRow: number,
  range: number,
  indirect = false
): { col: number; row: number } | null {
  const targetLvl = cellHeightAt(battle, targetCol, targetRow)
  const targetUnit = unitAt(battle, targetCol, targetRow)
  const offensive = Boolean(targetUnit && targetUnit.team !== unit.team)
  let best: { col: number; row: number } | null = null
  let bestScore = -1e9
  for (const m of moveTiles) {
    const d = manhattan(m.col, m.row, targetCol, targetRow)
    const effRange = effectiveAttackRange(battle, m.col, m.row, targetCol, targetRow, range, unit)
    if (d < 1 || d > effRange) continue
    if (!hasLineOfSight(battle, m.col, m.row, targetCol, targetRow, indirect)) continue
    const path = findGridPath(battle, unit, m.col, m.row)
    if (path.length === 0) continue
    const cell = battle.cells[m.row][m.col]
    const elevDiff = Math.max(-2, Math.min(2, cellHeightLevel(cell) - targetLvl))
    const oaCount = previewPathOpportunityAttacks(battle, unit, path).triggers.length
    // Auto-Move+Strike picks the shortest, safest direct approach without detouring to flank/backstab.
    // Players who want flank, backstab, or pincer positioning can split Move then Strike manually.
    let score = -path.length * 100
    if (cell.terrain === 'lava_geyser' && cell.geyserActive) score -= 10000
    if (oaCount > 0) score -= oaCount * 500
    // Ranged units prefer staying at max safe distance among equal-step tiles
    if (range > 1) score += d * 15
    // Mild tie-breakers for equidistant tiles (strictly smaller than 1 step = 100)
    score += elevDiff * 6
    score += terrainDefBonus(cell.terrain) * 3
    if (cell.terrain === 'shrine') score += 4
    if (cell.terrain === 'tall_grass') score += 2
    if (offensive && targetUnit) {
      score -= computeCoverBonus(battle, m.col, m.row, targetCol, targetRow, unit) * 4
    }
    if (score > bestScore) {
      bestScore = score
      best = m
    }
  }
  return best
}

/**
 * Compute enemy targets reachable by moving to a blue tile first and then attacking or casting.
 * Keeps direct in-range targets out of this list so Move+Attack stays visually distinct.
 */
export function computeMoveAttackTiles(
  battle: BattleState,
  unit: BattleUnit,
  skillIndex: number,
  moveTiles: readonly { col: number; row: number }[],
  directTargets: readonly { col: number; row: number }[]
): MoveAttackTile[] {
  if (!unit.alive || unit.moved || unit.acted || unit.stunTurns > 0 || moveTiles.length === 0) return []
  let range = unit.range
  let targetKind: SkillSpec['target'] = 'enemy'
  let indirect = false
  let canRevive = false
  if (skillIndex >= 0) {
    const skill = getHeroSkill(unit, skillIndex)
    if (!skill || unit.cooldowns[skillIndex] > 0) return []
    if (skill.target === 'self') return []
    range = skill.range
    targetKind = skill.target
    indirect = isIndirectSkill(skill)
    canRevive = Boolean(skill.canRevive)
  }

  const out: MoveAttackTile[] = []
  for (const u of battle.units) {
    const downedAlly = canRevive && targetKind === 'ally' && u.team === unit.team && isUnitDowned(u)
    if (!u.alive && !downedAlly) continue
    if (targetKind === 'ally' && u.team !== unit.team) continue
    if ((targetKind === 'enemy' || targetKind === 'tile') && u.team === unit.team) continue
    if (unit.team === 'ally' && isEnemyShrouded(battle, u)) continue
    for (const fc of getUnitFootprintCells(u)) {
      if (directTargets.some(t => t.col === fc.col && t.row === fc.row)) continue
      const approach = pickBestApproachTile(battle, unit, moveTiles, fc.col, fc.row, range, indirect)
      if (approach) {
        out.push({ col: fc.col, row: fc.row, fromCol: approach.col, fromRow: approach.row })
      }
    }
  }
  if (targetKind === 'enemy' || targetKind === 'tile') {
    for (let row = 0; row < battle.rows; row++) {
      for (let col = 0; col < battle.cols; col++) {
        if (!isDestructibleCover(battle.cells[row][col])) continue
        if (directTargets.some(t => t.col === col && t.row === row)) continue
        const approach = pickBestApproachTile(battle, unit, moveTiles, col, row, range, indirect)
        if (approach) {
          out.push({ col, row, fromCol: approach.col, fromRow: approach.row })
        }
      }
    }
  }
  return out
}

export function refreshHighlights(battle: BattleState, campaign: CampaignState): void {
  battle.moveTiles = []
  battle.targetTiles = []
  battle.moveAttackTiles = []
  battle.turnOrder = computeTurnOrderPreview(battle, 8)
  if (battle.phase !== 'player') return

  if (battle.armedTacticUid) {
    battle.targetTiles = computeTacticTargetTiles(battle, campaign, battle.armedTacticUid)
    return
  }

  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!active || active.team !== 'ally') return
  const moveTiles = computeMoveTiles(battle, active)
  battle.moveTiles = moveTiles
  if (battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0) {
    battle.targetTiles = computeTargetTiles(battle, active, battle.armedSkillIndex)
    battle.moveAttackTiles = computeMoveAttackTiles(battle, active, battle.armedSkillIndex, moveTiles, battle.targetTiles)
    return
  }
  battle.targetTiles = computeTargetTiles(battle, active, -1)
  battle.moveAttackTiles = computeMoveAttackTiles(battle, active, -1, moveTiles, battle.targetTiles)
}
