import { CHAPTERS, ENEMY_SPECS, EQUIPMENT_BY_ID, HERO_SPECS } from '../data.ts'
import { normalizeEquipUpgradeLevel } from '../gear-upgrade.ts'
import { discoverBattleEnemiesInCodex } from '../codex.ts'
import { buildBossRematchEnemies, isBossRematchSkirmish } from '../progression-unlocks.ts'
import { getActiveBattleBondPairs } from '../hero-bonds.ts'
import { CRACKED_PILLAR_DEFAULT_HP } from '../destructible-cover.ts'
import { BARRICADE_DEFAULT_HP, FACING_DIRS, GRID_COLS, defaultTerrainHeightLevel, facingToYaw, gridToWorld, terrainElevation, terrainWalkable } from '../types.ts'
import type { BattleObjectiveEvaluation, BattleObjectiveKind, EndlessBlessingId, BattleObjectiveState, BattleState, BattleUnit, BattleWeatherId, BiomeId, CampaignState, ChapterSpec, FacingDir, GameState, GridCell, GridCoord, OwnedHeroCard, StageDifficultyTier, StageMutatorId, TileTerrain, TimeOfDayId, WorldMapEvent } from '../types.ts'
import { getActiveTacticDeckUids } from '../passives.ts'
import { resolveBattleAtmosphere } from '../weather.ts'
import { normalizeHeroLevel } from '../leveling.ts'
import { computeFootprintWorldCenter, mergeInnateStageMutators } from '../expansion-act2.ts'
import { CROWNLESS_DEEP_MAX_FLOOR, canAdvanceGauntletRound, formatAbyssFloorLabel, getCrownlessDeepFloorSpec, getGauntletMaxRounds, getSelectedCrownlessDeepFloor, isCrownlessDeepStage } from '../expansion-endgame.ts'
import { normalizeBattleSpeed } from '../auto-battle.ts'
import { arcaneSurgeApBonuses, computeScaledEnemyStats, getCampaignDifficultyScaling, getTierReinforcementArchetypes, normalizeStageMutators, resolveStageChallenge } from '../mutators.ts'
import { createInitialStageMechanicState } from '../expansion-act1.ts'
import { applyEndlessBlessingsToUnit, buildEndlessWaveEnemies, computeEndlessBlessingModifiers, formatEndlessBiomeLabel, isEndlessBossWave, normalizeEndlessBlessings, selectEndlessWaveStage, startEndlessRun } from '../endless-roguelite.ts'
import { buildWorldEventChapterSpec } from '../world-events.ts'
import { sanitizeHeroSubSpec, sanitizeHeroTier4Spec } from '../sub-specializations.ts'
import { clamp, randFloat, isCellInBounds, unitAt, getUnitByUid, manhattan } from './core.ts'
import { getHeroByUid, maxSquadSize, computeHeroStats, getEquipmentByUid } from './campaign.ts'
import { setUnitFacing } from './battle-grid.ts'

function buildCells(
  grid: readonly (readonly TileTerrain[])[],
  heights?: readonly (readonly number[])[]
): GridCell[][] {
  const rows = grid.length
  const cols = grid[0]?.length ?? GRID_COLS
  const cells: GridCell[][] = []
  for (let row = 0; row < rows; row++) {
    const line: GridCell[] = []
    for (let col = 0; col < cols; col++) {
      const terrain = grid[row]?.[col] ?? 'grass'
      const rawHeight = heights?.[row]?.[col]
      const heightLevel = terrain === 'void'
        ? -1
        : rawHeight !== undefined
          ? clamp(Math.round(rawHeight), 0, 4)
          : defaultTerrainHeightLevel(terrain)
      line.push({
        col,
        row,
        terrain,
        elevation: terrainElevation(terrain, heightLevel),
        walkable: terrainWalkable(terrain),
        heightLevel,
        ...(terrain === 'barricade' ? { barricadeHp: BARRICADE_DEFAULT_HP, barricadeMaxHp: BARRICADE_DEFAULT_HP } : {}),
        ...(terrain === 'cracked_pillar' ? { pillarHp: CRACKED_PILLAR_DEFAULT_HP, pillarMaxHp: CRACKED_PILLAR_DEFAULT_HP } : {}),
        ...(terrain === 'lava_geyser' ? { geyserActive: false } : {}),
        ...(terrain === 'cursed_altar' ? { altarUsed: false } : {})
      })
    }
    cells.push(line)
  }
  return cells
}

function shuffleStrings(items: string[], campaign: CampaignState): string[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(randFloat(campaign) * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

export function drawTacticCards(battle: BattleState, campaign: CampaignState, targetHandSize: number): void {
  while (battle.hand.length < targetHandSize) {
    if (battle.drawPile.length === 0) {
      if (battle.discardPile.length === 0) break
      battle.drawPile = shuffleStrings(battle.discardPile, campaign)
      battle.discardPile = []
    }
    const next = battle.drawPile.pop()
    if (!next) break
    battle.hand.push(next)
  }
}

export interface StartBattleOptions {
  readonly deployPhase?: boolean
  readonly tier?: StageDifficultyTier
  readonly mutators?: readonly StageMutatorId[]
  readonly abyssFloor?: number
  readonly weather?: BattleWeatherId
  readonly timeOfDay?: TimeOfDayId
}

export function computeDeployTiles(
  chapter: ChapterSpec,
  cells: readonly (readonly GridCell[])[],
  objective?: Pick<BattleObjectiveState, 'goalTile' | 'chestTiles'> | null
): GridCoord[] {
  const rows = cells.length
  const cols = cells[0]?.length ?? GRID_COLS
  const blocked = new Set<string>()
  for (const e of chapter.enemies) blocked.add(`${e.col},${e.row}`)
  if (objective?.goalTile) blocked.add(`${objective.goalTile.col},${objective.goalTile.row}`)
  if (objective?.chestTiles) {
    for (const c of objective.chestTiles) blocked.add(`${c.col},${c.row}`)
  }

  const seen = new Set<string>()
  const out: GridCoord[] = []
  const addTile = (col: number, row: number): boolean => {
    if (!isCellInBounds(col, row, cols, rows)) return false
    const cell = cells[row]?.[col]
    if (!cell || !cell.walkable) return false
    const key = `${col},${row}`
    if (seen.has(key) || blocked.has(key)) return false
    seen.add(key)
    out.push({ col, row })
    return true
  }

  // Always include all hero spawn coordinates first
  for (const [col, row] of chapter.heroSpawns) {
    addTile(col, row)
  }

  // Include explicit chapter deployTiles if authored
  if (chapter.deployTiles && chapter.deployTiles.length > 0) {
    for (const [col, row] of chapter.deployTiles) {
      addTile(col, row)
    }
    return out
  }

  // Expand blue spawn zone with 2-4 adjacent valid walkable tiles near the spawn flank
  const extraTarget = Math.min(4, Math.max(2, Math.floor(cols * 0.45)))
  let centroidCol = 0
  let centroidRow = 0
  for (const t of out) {
    centroidCol += t.col
    centroidRow += t.row
  }
  if (out.length > 0) {
    centroidCol /= out.length
    centroidRow /= out.length
  }

  const candidates: GridCoord[] = []
  const candSeen = new Set<string>(seen)
  const dirs = [[0, -1], [0, 1], [1, 0], [-1, 0]] as const
  for (const base of out) {
    for (const [dc, dr] of dirs) {
      const nc = base.col + dc
      const nr = base.row + dr
      if (!isCellInBounds(nc, nr, cols, rows)) continue
      const key = `${nc},${nr}`
      if (candSeen.has(key) || blocked.has(key)) continue
      const cell = cells[nr]?.[nc]
      if (!cell || !cell.walkable) continue
      candSeen.add(key)
      candidates.push({ col: nc, row: nr })
    }
  }

  candidates.sort((a, b) => {
    if (a.col !== b.col) return a.col - b.col
    const da = Math.abs(a.col - centroidCol) + Math.abs(a.row - centroidRow)
    const db = Math.abs(b.col - centroidCol) + Math.abs(b.row - centroidRow)
    if (da !== db) return da - db
    return a.row - b.row
  })

  for (let i = 0; i < candidates.length && i < extraTarget; i++) {
    addTile(candidates[i].col, candidates[i].row)
  }

  return out
}

export function buildBattleObjective(
  chapter: ChapterSpec,
  units: readonly BattleUnit[],
  endlessWave = 0
): BattleObjectiveState {
  if (endlessWave > 0) {
    const biomeLabel = formatEndlessBiomeLabel(chapter.biome)
    const bossTag = isEndlessBossWave(endlessWave) ? ' · Boss' : ''
    return {
      kind: 'rout',
      label: `Endless W${endlessWave} · ${biomeLabel}${bossTag}`,
      description: isEndlessBossWave(endlessWave)
        ? `Defeat the ${biomeLabel} Boss and all foes to draft a Run Blessing.`
        : `Defeat all enemies across the ${biomeLabel} to draft a Run Blessing.`,
      protectBreached: false,
      seized: false,
      chestTiles: [],
      claimedChests: [],
      requiredChests: 0,
      roundsElapsed: 0
    }
  }

  const spec = chapter.objective
  const kind: BattleObjectiveKind = spec?.kind ?? 'rout'

  if (kind === 'assassinate') {
    const enemies = units.filter(u => u.team === 'enemy')
    let target: BattleUnit | undefined
    if (spec?.targetEnemyIndex !== undefined && spec.targetEnemyIndex >= 0 && spec.targetEnemyIndex < enemies.length) {
      target = enemies[spec.targetEnemyIndex]
    }
    if (!target && spec?.targetEnemyId) {
      target = enemies.find(u => u.enemyId === spec.targetEnemyId)
    }
    if (!target) {
      target = enemies.find(u => u.isBoss) ?? enemies[0]
    }
    const targetName = spec?.targetName ?? target?.name ?? 'Commander'
    return {
      kind: 'assassinate',
      label: spec?.label ?? `Slay ${targetName}`,
      description: spec?.description ?? `Defeat ${targetName} to win immediately.`,
      targetEnemyUid: target?.uid,
      targetName,
      protectBreached: false,
      seized: false,
      chestTiles: [],
      claimedChests: [],
      requiredChests: 0,
      ...(spec?.turnLimit !== undefined ? { turnLimit: spec.turnLimit } : {}),
      roundsElapsed: 0
    }
  }

  if (kind === 'defend') {
    const targetTurns = spec?.targetTurns ?? 6
    const protectTile = spec?.protectTile ? { col: spec.protectTile.col, row: spec.protectTile.row } : undefined
    const protectLabel = spec?.protectLabel ?? 'Relic Altar'
    return {
      kind: 'defend',
      label: spec?.label ?? `Defend ${protectLabel}`,
      description: spec?.description ?? `Survive ${targetTurns} turns and keep enemies off ${protectLabel}.`,
      targetTurns,
      ...(protectTile ? { protectTile, protectLabel } : {}),
      protectBreached: false,
      seized: false,
      chestTiles: [],
      claimedChests: [],
      requiredChests: 0,
      roundsElapsed: 0
    }
  }

  if (kind === 'seize') {
    const goalTile = spec?.goalTile ? { col: spec.goalTile.col, row: spec.goalTile.row } : undefined
    const goalLabel = spec?.goalLabel ?? 'Objective'
    const chestTiles = (spec?.chestTiles ?? []).map(c => ({ col: c.col, row: c.row }))
    const requiredChests = spec?.requiredChests !== undefined
      ? clamp(Math.floor(spec.requiredChests), 0, chestTiles.length)
      : goalTile ? 0 : chestTiles.length
    const defaultLabel = goalTile ? `Seize ${goalLabel}` : `Claim ${requiredChests} Chests`
    return {
      kind: 'seize',
      label: spec?.label ?? defaultLabel,
      description: spec?.description ?? (goalTile ? `Move a hero onto ${goalLabel} to win.` : `Claim ${requiredChests} battlefield chests to win.`),
      protectBreached: false,
      ...(goalTile ? { goalTile, goalLabel } : {}),
      seized: false,
      chestTiles,
      claimedChests: [],
      requiredChests,
      ...(spec?.turnLimit !== undefined ? { turnLimit: spec.turnLimit } : {}),
      roundsElapsed: 0
    }
  }

  return {
    kind: 'rout',
    label: spec?.label ?? 'Rout All Enemies',
    description: spec?.description ?? 'Defeat all enemies on the battlefield.',
    protectBreached: false,
    seized: false,
    chestTiles: [],
    claimedChests: [],
    requiredChests: 0,
    ...(spec?.turnLimit !== undefined ? { turnLimit: spec.turnLimit } : {}),
    roundsElapsed: 0
  }
}

/** Pure evaluation of the battle's mission objective (used by victory/defeat checks and tests). */
export function evaluateBattleObjective(battle: BattleState): BattleObjectiveEvaluation {
  const alliesAlive = battle.units.some(u => u.alive && u.team === 'ally')
  if (!alliesAlive) {
    return { status: 'defeat', reason: 'Vanguard Defeated' }
  }

  const obj = battle.objective

  // 1. Defend breach check -> immediate Defeat
  if (obj.kind === 'defend') {
    if (obj.protectBreached) {
      return { status: 'defeat', reason: `${obj.protectLabel ?? 'Relic Altar'} Breached!` }
    }
    if (obj.protectTile) {
      const occ = unitAt(battle, obj.protectTile.col, obj.protectTile.row)
      if (occ && occ.team === 'enemy') {
        return { status: 'defeat', reason: `${obj.protectLabel ?? 'Relic Altar'} Breached!` }
      }
    }
  }

  // 2. Objective-specific Victory checks (can trigger even while enemies remain alive!)
  if (obj.kind === 'assassinate') {
    const target = obj.targetEnemyUid
      ? battle.units.find(u => u.uid === obj.targetEnemyUid)
      : battle.units.find(u => u.team === 'enemy' && u.isBoss)
    if (target && !target.alive) {
      return { status: 'victory', reason: `${obj.targetName ?? target.name} Defeated!` }
    }
  } else if (obj.kind === 'defend') {
    if (obj.targetTurns !== undefined && obj.roundsElapsed >= obj.targetTurns) {
      return { status: 'victory', reason: `Held for ${obj.targetTurns} Turns!` }
    }
  } else if (obj.kind === 'seize') {
    const chestsMet = obj.claimedChests.length >= obj.requiredChests
    if (obj.seized && chestsMet) {
      return { status: 'victory', reason: `${obj.goalLabel ?? 'Objective'} Seized!` }
    }
    if (obj.goalTile && chestsMet) {
      const occ = unitAt(battle, obj.goalTile.col, obj.goalTile.row)
      if (occ && occ.team === 'ally') {
        return { status: 'victory', reason: `${obj.goalLabel ?? 'Objective'} Seized!` }
      }
    }
    if (!obj.goalTile && obj.requiredChests > 0 && chestsMet) {
      return { status: 'victory', reason: 'All Supply Chests Claimed!' }
    }
  }

  // 3. Clearing every enemy on the board secures Victory (unless another Gladiator Gauntlet wave remains)
  const enemiesAlive = battle.units.some(u => u.alive && u.team === 'enemy')
  if (!enemiesAlive) {
    if (canAdvanceGauntletRound(battle)) {
      return { status: 'ongoing', reason: null }
    }
    return { status: 'victory', reason: battle.gauntletMaxRounds ? `All ${battle.gauntletMaxRounds} Rounds Cleared!` : 'All Enemies Routed!' }
  }

  // 4. Turn limit check (for timed Seize or timed missions)
  if (obj.turnLimit !== undefined && obj.roundsElapsed >= obj.turnLimit) {
    return { status: 'defeat', reason: 'Turn Limit Expired!' }
  }

  return { status: 'ongoing', reason: null }
}

/** Concise live HUD progress string for the active battle objective. */
export function getObjectiveProgressText(battle: BattleState): string {
  const obj = battle.objective
  const abyssPrefix = battle.abyssFloor ? `${formatAbyssFloorLabel(battle.abyssFloor)} · ` : ''
  if (battle.gauntletMaxRounds && battle.gauntletMaxRounds > 1) {
    const aliveEnemies = battle.units.filter(u => u.alive && u.team === 'enemy').length
    return `Round ${battle.gauntletRound ?? 1}/${battle.gauntletMaxRounds} · ${aliveEnemies} Foe${aliveEnemies === 1 ? '' : 's'} Left`
  }
  if (obj.kind === 'assassinate') {
    const target = obj.targetEnemyUid
      ? battle.units.find(u => u.uid === obj.targetEnemyUid)
      : battle.units.find(u => u.team === 'enemy' && u.isBoss)
    const name = obj.targetName ?? target?.name ?? 'Boss'
    if (!target || !target.alive) return `${abyssPrefix}${name} Slain!`
    return `${abyssPrefix}Slay ${name} (${target.hp}/${target.maxHp} HP)`
  }
  if (obj.kind === 'defend') {
    const turnsTotal = obj.targetTurns ?? 6
    const turnsDone = Math.min(turnsTotal, obj.roundsElapsed)
    if (obj.protectTile) {
      return `${abyssPrefix}Hold ${obj.protectLabel ?? 'Altar'} · ${turnsDone}/${turnsTotal}T`
    }
    return `${abyssPrefix}Survive · ${turnsDone}/${turnsTotal} Turns`
  }
  if (obj.kind === 'seize') {
    const parts: string[] = []
    if (obj.goalTile) {
      parts.push(`Seize ${obj.goalLabel ?? 'Goal'}`)
    }
    if (obj.chestTiles.length > 0) {
      const targetCount = obj.requiredChests > 0 ? obj.requiredChests : obj.chestTiles.length
      parts.push(`Chests ${obj.claimedChests.length}/${targetCount}`)
    }
    if (obj.turnLimit !== undefined) {
      const left = Math.max(0, obj.turnLimit - obj.roundsElapsed)
      parts.push(`${left}T Left`)
    }
    return `${abyssPrefix}${parts.join(' · ') || obj.label}`
  }
  const totalEnemies = battle.units.filter(u => u.team === 'enemy').length
  const aliveEnemies = battle.units.filter(u => u.alive && u.team === 'enemy').length
  const defeated = totalEnemies - aliveEnemies
  return `${abyssPrefix}Rout Enemies · ${defeated}/${totalEnemies}`
}

/** Short summary of a chapter's mission objective for Story Briefing / World Map. */
export function getChapterObjectiveSummary(chapter: ChapterSpec): {
  readonly kind: BattleObjectiveKind
  readonly label: string
  readonly short: string
} {
  const spec = chapter.objective
  const kind: BattleObjectiveKind = spec?.kind ?? 'rout'
  if (kind === 'assassinate') {
    const name = spec?.targetName ?? 'Commander'
    return { kind, label: spec?.label ?? `Slay ${name}`, short: `Assassinate: ${name}` }
  }
  if (kind === 'defend') {
    const turns = spec?.targetTurns ?? 6
    return { kind, label: spec?.label ?? `Defend (${turns}T)`, short: `Defend ${turns}T` }
  }
  if (kind === 'seize') {
    const limit = spec?.turnLimit ? ` (${spec.turnLimit}T)` : ''
    return { kind, label: spec?.label ?? 'Seize Objective', short: `Seize${limit}` }
  }
  return { kind: 'rout', label: spec?.label ?? 'Rout All Enemies', short: 'Rout All' }
}

export function isDeployTile(battle: BattleState, col: number, row: number): boolean {
  return battle.deployTiles.some(t => t.col === col && t.row === row)
}

/** Move a hero to an open deployment tile, or swap positions if another hero occupies it. */
export function moveDeployUnit(state: GameState, unitUid: string, col: number, row: number): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'deploy') return false
  if (!isCellInBounds(col, row, battle.cols, battle.rows)) return false
  if (!isDeployTile(battle, col, row)) return false

  const unit = getUnitByUid(battle, unitUid)
  if (!unit || unit.team !== 'ally') return false
  if (unit.col === col && unit.row === row) {
    battle.selectedUnitUid = unit.uid
    return true
  }

  const occupant = unitAt(battle, col, row)
  if (occupant) {
    if (occupant.team !== 'ally') return false
    return swapDeployUnit(state, unit.uid, occupant.uid)
  }

  const cell = battle.cells[row][col]
  const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
  unit.col = col
  unit.row = row
  unit.x = wx
  unit.y = wy
  unit.z = wz
  battle.selectedUnitUid = unit.uid
  state.sounds.push({ kind: 'step', pitch: 1.05 })
  return true
}

/** Swap the deployment positions of two ally heroes during the pre-battle deploy phase. */
export function swapDeployUnit(state: GameState, uidA: string, uidB: string): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'deploy' || uidA === uidB) return false
  const a = getUnitByUid(battle, uidA)
  const b = getUnitByUid(battle, uidB)
  if (!a || !b || a.team !== 'ally' || b.team !== 'ally') return false
  if (!isDeployTile(battle, a.col, a.row) || !isDeployTile(battle, b.col, b.row)) return false

  const tmpCol = a.col
  const tmpRow = a.row
  const tmpX = a.x
  const tmpY = a.y
  const tmpZ = a.z

  a.col = b.col
  a.row = b.row
  a.x = b.x
  a.y = b.y
  a.z = b.z

  b.col = tmpCol
  b.row = tmpRow
  b.x = tmpX
  b.y = tmpY
  b.z = tmpZ

  battle.selectedUnitUid = null
  state.sounds.push({ kind: 'step', pitch: 1.15 })
  return true
}

/** Rotate a hero's initial facing direction (N/E/S/W) during pre-battle deployment. */
export function rotateDeployUnit(state: GameState, unitUid?: string, dir?: FacingDir): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'deploy') return false
  const targetUid = unitUid ?? battle.selectedUnitUid
  let unit = targetUid ? getUnitByUid(battle, targetUid) : undefined
  if (!unit || unit.team !== 'ally') {
    unit = battle.units.find(u => u.alive && u.team === 'ally')
  }
  if (!unit) return false
  const nextDir = dir ?? FACING_DIRS[(FACING_DIRS.indexOf(unit.facing) + 1) % FACING_DIRS.length]
  setUnitFacing(unit, nextDir)
  battle.selectedUnitUid = unit.uid
  state.sounds.push({ kind: 'card', pitch: 1.12 })
  return true
}

export const BATTLE_OBJECTIVE_INTRO_DURATION = 2.8

export function dismissBattleObjectiveIntro(state: GameState): void {
  if (state.battle) {
    state.battle.objectiveIntroTimer = 0
  }
}

function buildTierReinforcementSpawns(
  chapter: ChapterSpec,
  cells: readonly (readonly GridCell[])[],
  cols: number,
  rows: number,
  difficultyTier: StageDifficultyTier,
  endlessWave: number,
  isWorldEvent: boolean
): ChapterSpec['enemies'][number][] {
  if (difficultyTier === 'normal' || endlessWave > 0 || isWorldEvent) return []
  const extraIds = getTierReinforcementArchetypes(chapter.biome, difficultyTier)
  if (extraIds.length === 0) return []

  const blocked = new Set<string>()
  for (const [col, row] of chapter.heroSpawns) blocked.add(`${col},${row}`)
  if (chapter.deployTiles) {
    for (const [col, row] of chapter.deployTiles) blocked.add(`${col},${row}`)
  }
  for (const e of chapter.enemies) {
    const fp = ENEMY_SPECS[e.id]?.footprintSize === 2 ? 2 : 1
    for (let dr = 0; dr < fp; dr++) {
      for (let dc = 0; dc < fp; dc++) {
        blocked.add(`${e.col + dc},${e.row + dr}`)
      }
    }
  }
  if (chapter.objective?.goalTile) {
    blocked.add(`${chapter.objective.goalTile.col},${chapter.objective.goalTile.row}`)
  }
  if (chapter.objective?.protectTile) {
    blocked.add(`${chapter.objective.protectTile.col},${chapter.objective.protectTile.row}`)
  }
  if (chapter.objective?.chestTiles) {
    for (const c of chapter.objective.chestTiles) blocked.add(`${c.col},${c.row}`)
  }

  const nonBossScales = chapter.enemies
    .filter(e => !ENEMY_SPECS[e.id]?.isBoss)
    .map(e => e.levelScale ?? 1)
  const avgScale = nonBossScales.length > 0
    ? Number((nonBossScales.reduce((s, v) => s + v, 0) / nonBossScales.length).toFixed(2))
    : 1

  const out: ChapterSpec['enemies'][number][] = []
  const enemyAnchors: { col: number; row: number }[] = chapter.enemies.map(e => ({ col: e.col, row: e.row }))

  for (const enemyId of extraIds) {
    const spec = ENEMY_SPECS[enemyId]
    if (!spec) continue
    let best: { col: number; row: number; score: number } | null = null
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const key = `${col},${row}`
        if (blocked.has(key)) continue
        const cell = cells[row]?.[col]
        if (!cell || !cell.walkable) continue

        let minHeroDist = 999
        for (const [hc, hr] of chapter.heroSpawns) {
          const d = manhattan(col, row, hc, hr)
          if (d < minHeroDist) minHeroDist = d
        }
        let minEnemyDist = 999
        for (const ea of enemyAnchors) {
          const d = manhattan(col, row, ea.col, ea.row)
          if (d < minEnemyDist) minEnemyDist = d
        }

        let score = 0
        if (minHeroDist >= 3) score += 45
        else if (minHeroDist === 2) score += 10
        else score -= 60

        if (minEnemyDist >= 1 && minEnemyDist <= 3) {
          score += 32 - Math.abs(minEnemyDist - 2) * 8
        } else {
          score -= Math.abs(minEnemyDist - 2) * 6
        }

        if (spec.range >= 2) {
          score += Math.min(8, minHeroDist) * 3
        } else if (minEnemyDist <= 2) {
          score += 12
        }

        if (cell.terrain === 'lava_geyser') score -= 40
        if (cell.elevation > 0) score += spec.range >= 2 ? 6 : 2

        if (!best || score > best.score) {
          best = { col, row, score }
        }
      }
    }
    if (best) {
      blocked.add(`${best.col},${best.row}`)
      enemyAnchors.push({ col: best.col, row: best.row })
      out.push({ id: enemyId, col: best.col, row: best.row, levelScale: avgScale })
    }
  }
  return out
}

export function buildBattleStateInternal(
  state: GameState,
  chapterIndex: number,
  endlessWave: number,
  resolvedOpts: StartBattleOptions | undefined,
  worldEvent: WorldMapEvent | undefined
): {
  battle: BattleState
  useDeploy: boolean
  stageBannerTitle: string
  objective: BattleObjectiveState
} {
  const { campaign } = state
  const safeIdx = clamp(chapterIndex, 0, CHAPTERS.length - 1)
  const baseChapter = CHAPTERS[safeIdx]
  if (!worldEvent) {
    campaign.selectedStageId = baseChapter.id
  }

  // Roguelite Endless Mode rotates biomes/maps each wave and scales biome-appropriate enemies + periodic bosses
  let endlessSelection = null
  let endlessBlessings: EndlessBlessingId[] = []
  if (endlessWave > 0) {
    const run = campaign.endlessRun ?? startEndlessRun(state, endlessWave)
    const prevBiomeGuard = run.lastBiome && run.currentWave !== endlessWave ? run.lastBiome : undefined
    endlessSelection = selectEndlessWaveStage(run.seed, endlessWave, prevBiomeGuard)
    run.currentWave = endlessWave
    run.lastBiome = endlessSelection.biome
    endlessBlessings = normalizeEndlessBlessings(run.activeBlessings)
  }

  // Crownless Deep 10-Floor Secret Abyss resolves per-floor layout, enemies, biome, and modifiers
  const isAbyss = !worldEvent && endlessWave === 0 && isCrownlessDeepStage(baseChapter.id)
  const resolvedAbyssFloor = isAbyss
    ? (resolvedOpts?.abyssFloor !== undefined
        ? clamp(Math.floor(resolvedOpts.abyssFloor), 1, CROWNLESS_DEEP_MAX_FLOOR)
        : getSelectedCrownlessDeepFloor(campaign))
    : undefined
  const abyssSpec = resolvedAbyssFloor !== undefined ? getCrownlessDeepFloorSpec(resolvedAbyssFloor) : null
  const resolvedChapter: ChapterSpec = worldEvent
    ? buildWorldEventChapterSpec(worldEvent)
    : endlessSelection
      ? {
          ...endlessSelection.chapter,
          enemies: buildEndlessWaveEnemies(endlessSelection.chapter, endlessWave, campaign.endlessRun?.seed ?? campaign.seed)
        }
    : abyssSpec
      ? {
          ...baseChapter,
          difficulty: abyssSpec.difficulty,
          recommendedPower: abyssSpec.recommendedPower,
          biome: abyssSpec.biome,
          grid: abyssSpec.grid,
          heights: abyssSpec.heights,
          heroSpawns: abyssSpec.heroSpawns,
          objective: abyssSpec.objective,
          enemies: abyssSpec.enemies
        }
      : baseChapter
  const bossRematch = !worldEvent && endlessWave === 0 && !isAbyss && isBossRematchSkirmish(campaign, resolvedChapter)
  const chapter: ChapterSpec = bossRematch
    ? {
        ...resolvedChapter,
        enemies: buildBossRematchEnemies(resolvedChapter),
        objective: resolvedChapter.objective?.kind === 'assassinate'
          ? {
              kind: 'rout',
              label: 'Rout Remaining Garrison',
              description: 'The boss has already fallen. Clear the remaining garrison to win.',
              ...(resolvedChapter.objective.turnLimit !== undefined ? { turnLimit: resolvedChapter.objective.turnLimit } : {})
            }
          : resolvedChapter.objective
      }
    : resolvedChapter
  const resolvedChapterIndex = worldEvent ? safeIdx : chapter.index

  const challenge: { readonly tier: StageDifficultyTier; readonly mutators: readonly StageMutatorId[] } = worldEvent
    ? { tier: 'normal', mutators: [] }
    : resolveStageChallenge(
        campaign,
        chapter.id,
        resolvedOpts?.tier,
        resolvedOpts?.mutators,
        endlessWave
      )
  const difficultyTier = challenge.tier
  const mutators = worldEvent
    ? []
    : abyssSpec
      ? normalizeStageMutators([...abyssSpec.mutators, ...challenge.mutators])
      : endlessWave === 0
        ? mergeInnateStageMutators(chapter.id, challenge.mutators)
        : challenge.mutators.slice()
  const biome: BiomeId = chapter.biome
  const atmosphere = resolveBattleAtmosphere({
    stageId: worldEvent ? undefined : chapter.id,
    biome,
    endlessWave,
    seed: endlessWave > 0 ? (campaign.endlessRun?.seed ?? campaign.seed) : campaign.seed,
    chapterWeather: chapter.weather,
    chapterTimeOfDay: chapter.timeOfDay,
    overrideWeather: resolvedOpts?.weather,
    overrideTimeOfDay: resolvedOpts?.timeOfDay
  })
  const cells = buildCells(chapter.grid, chapter.heights)
  const rows = cells.length
  const cols = cells[0]?.length ?? GRID_COLS

  const units: BattleUnit[] = []
  const squad = campaign.squadUids
    .map(uid => getHeroByUid(campaign, uid))
    .filter((h): h is OwnedHeroCard => Boolean(h))
    .slice(0, maxSquadSize(campaign))

  if (squad.length === 0 && campaign.heroes.length > 0) {
    squad.push(campaign.heroes[0])
    campaign.squadUids = [campaign.heroes[0].uid]
  }

  for (let i = 0; i < squad.length; i++) {
    const hero = squad[i]
    const spec = HERO_SPECS[hero.heroId]
    const stats = computeHeroStats(campaign, hero)
    const spawn = chapter.heroSpawns[i] ?? [0, Math.min(rows - 1, i + 1)]
    const cell = cells[spawn[1]][spawn[0]]
    const [wx, wy, wz] = gridToWorld(spawn[0], spawn[1], cell.elevation, cols, rows)
    const weaponOwned = getEquipmentByUid(campaign, hero.weaponUid)
    const armorOwned = getEquipmentByUid(campaign, hero.armorUid)
    const relicOwned = getEquipmentByUid(campaign, hero.relicUid)
    const weaponUpgrade = normalizeEquipUpgradeLevel(weaponOwned?.upgradeLevel)
    const armorUpgrade = normalizeEquipUpgradeLevel(armorOwned?.upgradeLevel)
    const relicUpgrade = normalizeEquipUpgradeLevel(relicOwned?.upgradeLevel)
    let startEmpower = 0
    let startTaunt = 0
    let startHaste = 0
    for (const eqId of [weaponOwned?.equipId, armorOwned?.equipId, relicOwned?.equipId]) {
      const st = eqId ? EQUIPMENT_BY_ID[eqId]?.startStatus : undefined
      if (st === 'empower') startEmpower = Math.max(startEmpower, 2)
      else if (st === 'taunt') startTaunt = Math.max(startTaunt, 2)
      else if (st === 'haste') startHaste = Math.max(startHaste, 2)
    }
    const validSubSpecId = sanitizeHeroSubSpec(hero.heroId, hero.stars, hero.subSpecId)
    const validTier4SpecId = sanitizeHeroTier4Spec(hero.heroId, hero.stars, validSubSpecId, hero.tier4SpecId)
    const allyUnit: BattleUnit = {
      uid: hero.uid,
      team: 'ally',
      name: spec.name,
      heroId: hero.heroId,
      ...(validSubSpecId !== undefined ? { subSpecId: validSubSpecId } : {}),
      ...(validTier4SpecId !== undefined ? { tier4SpecId: validTier4SpecId } : {}),
      stars: hero.stars,
      level: normalizeHeroLevel(hero.level),
      isBoss: false,
      weaponId: weaponOwned?.equipId,
      ...(weaponUpgrade > 0 ? { weaponUpgrade } : {}),
      armorId: armorOwned?.equipId,
      ...(armorUpgrade > 0 ? { armorUpgrade } : {}),
      relicId: relicOwned?.equipId,
      ...(relicUpgrade > 0 ? { relicUpgrade } : {}),
      col: spawn[0],
      row: spawn[1],
      x: wx,
      y: wy,
      z: wz,
      yaw: facingToYaw('e'),
      facing: 'e',
      path: [],
      moveProgress: 0,
      hp: stats.maxHp,
      maxHp: stats.maxHp,
      shield: stats.shieldStart,
      atk: stats.atk,
      def: stats.def,
      speed: stats.speed,
      ct: stats.speed * 3,
      move: stats.move,
      jump: stats.jump,
      range: stats.range,
      crit: stats.crit,
      lifesteal: stats.lifesteal,
      moved: false,
      acted: false,
      alive: true,
      downed: false,
      koCountdown: 0,
      burnTurns: 0,
      slowTurns: 0,
      stunTurns: 0,
      empowerTurns: startEmpower,
      tauntTurns: startTaunt,
      hasteTurns: startHaste,
      poisonStacks: 0,
      cooldowns: [0, 1, 2],
      animState: 'idle',
      animTimer: 0,
      hitFlash: 0,
      lungeX: 0,
      lungeZ: 0
    }
    if (endlessBlessings.length > 0) {
      applyEndlessBlessingsToUnit(allyUnit, endlessBlessings)
    }
    units.push(allyUnit)
  }

  const waveScale = endlessWave > 0 ? 1 + endlessWave * 0.22 : 1
  const endlessSpeedBonus = endlessWave > 0 ? Math.min(6, Math.floor(endlessWave / 3)) : 0
  const tierReinforcements = buildTierReinforcementSpawns(
    chapter,
    cells,
    cols,
    rows,
    difficultyTier,
    endlessWave,
    Boolean(worldEvent)
  )
  const allEnemySpawns: readonly ChapterSpec['enemies'][number][] = tierReinforcements.length > 0
    ? [...chapter.enemies, ...tierReinforcements]
    : chapter.enemies
  const diffScale = endlessWave === 0
    ? getCampaignDifficultyScaling(chapter.difficulty)
    : { hpMul: 1, atkMul: 1, defBonus: 0, speedBonus: endlessSpeedBonus }
  for (let i = 0; i < allEnemySpawns.length; i++) {
    const spawn = allEnemySpawns[i]
    const spec = ENEMY_SPECS[spawn.id]
    const spawnScale = (spawn.levelScale ?? 1) * waveScale
    const rawHp = Math.round(spec.maxHp * spawnScale * diffScale.hpMul)
    const rawAtk = Math.round(spec.atk * spawnScale * diffScale.atkMul)
    const rawDef = Math.round(spec.def * (1 + (spawnScale - 1) * 0.5)) + diffScale.defBonus
    const rawSpeed = spec.speed + diffScale.speedBonus
    const bossStartShield = spec.isBoss ? Math.max(25, Math.round(rawHp * 0.16)) : 0
    const scaled = computeScaledEnemyStats(
      {
        maxHp: rawHp,
        atk: rawAtk,
        def: rawDef,
        speed: rawSpeed,
        baseShield: bossStartShield
      },
      difficultyTier,
      mutators
    )
    const fpSize: 1 | 2 = spec.footprintSize === 2 ? 2 : 1
    const [wx, wy, wz] = computeFootprintWorldCenter(
      { cells, cols, rows },
      spawn.col,
      spawn.row,
      fpSize
    )
    units.push({
      uid: `enemy_${i}_${spawn.id}`,
      team: 'enemy',
      name: spawn.name ?? spec.name,
      enemyId: spawn.id,
      stars: spec.isBoss ? 3 : 1,
      level: normalizeHeroLevel(Math.round(chapter.difficulty * 2 - 1 + (endlessWave > 0 ? endlessWave : 0) + (spec.isBoss ? 2 : 0))),
      isBoss: Boolean(spec.isBoss),
      ...(spec.isBoss ? { bossPhase: 1 } : {}),
      ...(fpSize > 1 ? { footprintSize: fpSize } : {}),
      col: spawn.col,
      row: spawn.row,
      x: wx,
      y: wy,
      z: wz,
      yaw: facingToYaw('w'),
      facing: 'w',
      path: [],
      moveProgress: 0,
      hp: scaled.maxHp,
      maxHp: scaled.maxHp,
      shield: scaled.shield,
      atk: scaled.atk,
      def: scaled.def,
      speed: scaled.speed,
      ct: scaled.speed * 3,
      move: spec.move,
      jump: spec.jump,
      range: spec.range,
      crit: spec.isBoss ? 0.12 : 0.08,
      lifesteal: 0,
      moved: false,
      acted: false,
      alive: true,
      downed: false,
      koCountdown: 0,
      burnTurns: 0,
      slowTurns: 0,
      stunTurns: 0,
      empowerTurns: 0,
      tauntTurns: 0,
      hasteTurns: 0,
      poisonStacks: 0,
      cooldowns: [0, 0, 0],
      animState: 'idle',
      animTimer: 0,
      hitFlash: 0,
      lungeX: 0,
      lungeZ: 0
    })
  }

  const objective = buildBattleObjective(chapter, units, endlessWave)
  const reinforcementKeys = new Set(tierReinforcements.map(e => `${e.col},${e.row}`))
  const deployTiles = computeDeployTiles(chapter, cells, objective)
    .filter(t => !reinforcementKeys.has(`${t.col},${t.row}`))
  const useDeploy = Boolean(resolvedOpts?.deployPhase)
  const apBonus = arcaneSurgeApBonuses(mutators)
  const blessingMods = computeEndlessBlessingModifiers(endlessBlessings)
  const deckUids = shuffleStrings(getActiveTacticDeckUids(campaign), campaign)
  const gauntletMax = !worldEvent && endlessWave === 0 ? getGauntletMaxRounds(chapter.id) : 0
  const stageBannerTitle = worldEvent
    ? worldEvent.title
    : endlessWave > 0
      ? `Endless Wave ${endlessWave} · ${formatEndlessBiomeLabel(biome)}${isEndlessBossWave(endlessWave) ? ' · BOSS' : ''}`
      : abyssSpec
        ? `${chapter.title} · ${formatAbyssFloorLabel(abyssSpec.floor)}`
        : gauntletMax > 1
          ? `${chapter.title} · Round 1/${gauntletMax}`
          : chapter.title
  const battle: BattleState = {
    stageId: chapter.id,
    chapterIndex: resolvedChapterIndex,
    endlessWave,
    ...(endlessBlessings.length > 0 ? { endlessBlessings: endlessBlessings.slice() } : {}),
    ...(worldEvent
      ? {
          activeWorldEventId: worldEvent.id,
          activeWorldEventKind: worldEvent.kind,
          activeWorldEventTitle: worldEvent.title
        }
      : {}),
    ...(gauntletMax > 1 ? { gauntletRound: 1, gauntletMaxRounds: gauntletMax } : {}),
    ...(resolvedAbyssFloor !== undefined ? { abyssFloor: resolvedAbyssFloor } : {}),
    difficulty: chapter.difficulty,
    difficultyTier,
    mutators,
    cols,
    rows,
    biome,
    weather: atmosphere.weather,
    timeOfDay: atmosphere.timeOfDay,
    cells,
    units,
    deployTiles,
    objective,
    ...(!worldEvent && endlessWave === 0 && createInitialStageMechanicState(chapter.id) !== undefined
      ? { stageMechanic: createInitialStageMechanicState(chapter.id) }
      : {}),
    bossTelegraphs: [],
    turn: 0,
    phase: useDeploy ? 'deploy' : 'player',
    activeUnitUid: null,
    selectedUnitUid: null,
    turnOrder: [],
    armedSkillIndex: null,
    armedTacticUid: null,
    ap: 1 + apBonus.startApBonus + blessingMods.startApBonus,
    maxAp: 4 + apBonus.maxApBonus + blessingMods.maxApBonus,
    drawPile: deckUids,
    hand: [],
    discardPile: [],
    tacticsPlayed: 0,
    moveTiles: [],
    targetTiles: [],
    moveAttackTiles: [],
    moveUndo: null,
    oaTriggeredUids: [],
    pendingAction: null,
    facingPicker: null,
    enemyDelay: 0,
    enemyActedThisTurn: false,
    battleSpeed: normalizeBattleSpeed(campaign.battleSpeed),
    autoBattle: false,
    autoBattleDelay: 0,
    floatingNumbers: [],
    nextFloatId: 1,
    combatLog: [],
    nextLogId: 1,
    bannerText: useDeploy ? 'DEPLOY SQUAD' : stageBannerTitle,
    bannerTimer: 2.1,
    objectiveIntroTimer: BATTLE_OBJECTIVE_INTRO_DURATION,
    objectiveIntroDuration: BATTLE_OBJECTIVE_INTRO_DURATION,
    shake: 0,
    xpEarnedByHero: {},
    heroStartLevelByUid: Object.fromEntries(
      squad.map(h => [h.uid, normalizeHeroLevel(h.level)])
    ),
    heroKoCount: 0,
    anyHeroFallen: false,
    reward: null,
    activeTipId: null,
    tipQueue: [],
    activeBanter: null,
    banterCooldown: 0,
    nextBanterId: 1,
    bondPairsActive: getActiveBattleBondPairs(campaign.heroBonds, squad.map(h => h.heroId))
  }

  drawTacticCards(battle, campaign, 3)
  state.battle = battle
  discoverBattleEnemiesInCodex(campaign, units)
  return { battle, useDeploy, stageBannerTitle, objective }
}
