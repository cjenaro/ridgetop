import { nextRandom } from 'ridgetop'
import type { Vec3 } from 'ridgetop'
import { RARITY_META, RARITY_ORDER } from '../data.ts'
import { BARRICADE_DEFAULT_HP, GRID_COLS, GRID_ROWS, LAVA_GEYSER_PERIOD, gridToWorld, isUnitDowned, vectorToFacing } from '../types.ts'
import type { BattleObjectiveState, BattleState, BattleUnit, CampaignState, ElementKind, GridCell, Rarity, SkillSpec, TurnActionKind, TurnOrderActionPreview, TurnPreviewEntry } from '../types.ts'
import { getEnemyAttackElement } from '../enemy-archetypes.ts'
import { unitOccupiesCell } from '../expansion-act2.ts'
import { getEffectiveHeroSkill } from '../sub-specializations.ts'

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2)
}

export function randFloat(campaign: CampaignState): number {
  const step = nextRandom(campaign.seed)
  campaign.seed = step.seed
  return step.value
}

export function allocUid(campaign: CampaignState, prefix: string): string {
  const id = `${prefix}_${campaign.nextUid}`
  campaign.nextUid += 1
  return id
}

export function rarityRank(r: Rarity): number {
  return RARITY_ORDER.indexOf(r)
}

export function computeCardValue(rarity: Rarity, stars: 1 | 2 | 3 | 4 = 1): number {
  const base = RARITY_META[rarity].value
  if (stars === 4) return Math.round(base * 10)
  if (stars === 3) return Math.round(base * 4.5)
  if (stars === 2) return Math.round(base * 2.4)
  return base
}

// =========================================================================
// TACTICAL GRID BATTLE ENGINE
// =========================================================================

export function isIntactBarricade(cell: GridCell | undefined): boolean {
  return Boolean(cell && cell.terrain === 'barricade' && (cell.barricadeHp ?? BARRICADE_DEFAULT_HP) > 0)
}

export function isGeyserEruptingOnTurn(turn: number): boolean {
  return turn > 0 && turn % LAVA_GEYSER_PERIOD === 0
}

export function syncLavaGeysers(battle: BattleState): void {
  const active = isGeyserEruptingOnTurn(battle.turn)
  for (let row = 0; row < battle.rows; row++) {
    for (let col = 0; col < battle.cols; col++) {
      const cell = battle.cells[row][col]
      if (cell.terrain === 'lava_geyser') {
        cell.geyserActive = active
      }
    }
  }
}

export function unitAt(battle: BattleState, col: number, row: number): BattleUnit | undefined {
  return battle.units.find(u => u.alive && unitOccupiesCell(u, col, row))
}

export function downedHeroAt(battle: BattleState, col: number, row: number): BattleUnit | undefined {
  return battle.units.find(u => isUnitDowned(u) && u.col === col && u.row === row)
}

export function unitOrDownedAt(battle: BattleState, col: number, row: number): BattleUnit | undefined {
  return battle.units.find(u => (u.alive || isUnitDowned(u)) && unitOccupiesCell(u, col, row))
}

export function getUnitByUid(battle: BattleState, uid: string | null): BattleUnit | undefined {
  if (!uid) return undefined
  return battle.units.find(u => u.uid === uid && u.alive)
}

export function isCellInBounds(col: number, row: number, cols = GRID_COLS, rows = GRID_ROWS): boolean {
  return col >= 0 && col < cols && row >= 0 && row < rows
}

export function isChestClaimed(
  objective: Pick<BattleObjectiveState, 'claimedChests'>,
  col: number,
  row: number
): boolean {
  return objective.claimedChests.some(c => c.col === col && c.row === row)
}

export function effectiveSpeed(
  unit: Pick<BattleUnit, 'speed' | 'slowTurns'> & { readonly hasteTurns?: number }
): number {
  let mul = 1
  if (unit.slowTurns > 0) mul *= 0.6
  if ((unit.hasteTurns ?? 0) > 0) mul *= 1.4
  if (mul === 1) return unit.speed
  return Math.max(3, Math.round(unit.speed * mul))
}

/** Half-damage armor constant: effDef = 24 yields 50% mitigation (smooth, never breaks at high ATK/DEF). */
export const DAMAGE_DEF_HALF_POINT = 24

/** Post-mitigation critical hit multiplier (moderated from 1.55x to keep TTK tactical). */
export const CRIT_DAMAGE_MULTIPLIER = 1.38

/** Hard ceiling for effective critical strike chance in combat. */
export const MAX_COMBAT_CRIT_CHANCE = 0.75

/** Soft-cap pre-DEF offensive multiplier stacking so buffs/combos reward setup without 10x one-shots. */
export function capOffensiveMultiplier(rawMul: number): number {
  if (rawMul <= 1.7) return rawMul
  return Math.min(2.2, 1.7 + (rawMul - 1.7) * 0.45)
}

/** Diminishing-returns defense mitigation shared across combat, forecasts, pincers, and counters. */
export function computeMitigatedDamage(rawPreDefDamage: number, effDef: number, minDamage = 4): number {
  const safeDef = Math.max(0, effDef)
  const ratio = DAMAGE_DEF_HALF_POINT / (DAMAGE_DEF_HALF_POINT + safeDef)
  return Math.max(minDamage, Math.round(rawPreDefDamage * ratio))
}

/** Maximum stackable shield on a unit (prevents unbounded shield hoarding while allowing Bastion casts). */
export function computeUnitMaxShield(unit: Pick<BattleUnit, 'maxHp' | 'isBoss'>): number {
  return Math.max(45, Math.round(unit.maxHp * (unit.isBoss ? 0.85 : 0.75)))
}

/** Scales skill healing cleanly with caster ATK so Cleric/Paladin heals stay relevant from Act I to Endgame. */
export function computeScaledSkillHeal(casterAtk: number, baseHeal: number): number {
  if (baseHeal <= 0) return 0
  return baseHeal + Math.round(casterAtk * 0.4)
}

/** True HP damage dealt by Poison at the start of the poisoned unit's turn (pierces Shield). */
export function computePoisonDamage(
  unit: Pick<BattleUnit, 'maxHp' | 'poisonStacks'> & { readonly isBoss?: boolean }
): number {
  if (unit.poisonStacks <= 0) return 0
  if (unit.isBoss) {
    const cappedStacks = Math.min(3, unit.poisonStacks)
    return Math.min(48, Math.max(4, Math.round(unit.maxHp * 0.03 * cappedStacks)))
  }
  return Math.max(3, Math.round(unit.maxHp * 0.05 * unit.poisonStacks))
}

/** Predict the next `count` turns using exact Speed / Charge Time (CT) initiative math. */
export function computeTurnOrderPreview(battle: BattleState, count = 8): TurnPreviewEntry[] {
  const alive = battle.units.filter(u => u.alive)
  if (!alive.length) return []

  const sim = alive.map((u, idx) => ({
    unit: u,
    idx,
    ct: u.ct,
    spd: effectiveSpeed(u)
  }))

  const out: TurnPreviewEntry[] = []
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (active && (battle.phase === 'player' || battle.phase === 'enemy')) {
    out.push({
      uid: active.uid,
      team: active.team,
      name: active.name,
      heroId: active.heroId,
      ...(active.subSpecId !== undefined ? { subSpecId: active.subSpecId } : {}),
      ...(active.tier4SpecId !== undefined ? { tier4SpecId: active.tier4SpecId } : {}),
      enemyId: active.enemyId,
      stars: active.stars,
      speed: effectiveSpeed(active),
      isCurrent: true
    })
    const activeSim = sim.find(s => s.unit.uid === active.uid)
    if (activeSim) activeSim.ct = Math.max(0, activeSim.ct - 100)
  }

  let guard = 0
  while (out.length < count && guard++ < 400) {
    let bestIdx = -1
    for (let i = 0; i < sim.length; i++) {
      if (sim[i].ct < 100) continue
      if (bestIdx < 0) { bestIdx = i; continue }
      const a = sim[i], b = sim[bestIdx]
      if (a.ct > b.ct) bestIdx = i
      else if (a.ct === b.ct && a.spd > b.spd) bestIdx = i
      else if (a.ct === b.ct && a.spd === b.spd && a.unit.team === 'ally' && b.unit.team === 'enemy') bestIdx = i
    }
    if (bestIdx >= 0) {
      const winner = sim[bestIdx]
      out.push({
        uid: winner.unit.uid,
        team: winner.unit.team,
        name: winner.unit.name,
        heroId: winner.unit.heroId,
        ...(winner.unit.subSpecId !== undefined ? { subSpecId: winner.unit.subSpecId } : {}),
        ...(winner.unit.tier4SpecId !== undefined ? { tier4SpecId: winner.unit.tier4SpecId } : {}),
        enemyId: winner.unit.enemyId,
        stars: winner.unit.stars,
        speed: winner.spd,
        isCurrent: false
      })
      winner.ct -= 100
    } else {
      for (const s of sim) s.ct += s.spd
    }
  }
  return out
}

/** Exact CT spent when ending a player turn under Crownshard's Wait/Move/Act rules. */
export function computeTurnActionCtCost(
  unit: Pick<BattleUnit, 'moved' | 'acted'>,
  actionKind: TurnActionKind
): number {
  if (actionKind === 'move_and_act') return 100
  if (actionKind === 'wait') {
    return unit.moved && unit.acted ? 100 : (unit.moved || unit.acted) ? 90 : 75
  }
  if (actionKind === 'move_only') {
    return unit.acted ? 100 : 90
  }
  return unit.moved ? 100 : 90
}

interface TurnOrderSimUnit {
  readonly unit: BattleUnit
  ct: number
  hp: number
  shield: number
  alive: boolean
  burnTurns: number
  slowTurns: number
  stunTurns: number
  hasteTurns: number
  poisonStacks: number
}

/**
 * Pure simulation of `endPlayerTurn` + `advanceToNextUnitTurn` + `computeTurnOrderPreview`
 * without mutating `battle` or any `BattleUnit`.
 */
function simulateNextTurnOrder(
  battle: BattleState,
  activeUid: string,
  ctCost: number,
  count: number
): TurnPreviewEntry[] {
  const sim: TurnOrderSimUnit[] = []
  for (const u of battle.units) {
    if (!u.alive) continue
    sim.push({
      unit: u,
      ct: u.uid === activeUid ? Math.max(0, u.ct - ctCost) : u.ct,
      hp: u.hp,
      shield: u.shield,
      alive: true,
      burnTurns: u.burnTurns,
      slowTurns: u.slowTurns,
      stunTurns: u.stunTurns,
      hasteTurns: u.hasteTurns,
      poisonStacks: u.poisonStacks
    })
  }
  if (!sim.length) return []

  let nextActive: TurnOrderSimUnit | null = null
  let guard = 0
  while (guard++ < 300) {
    const aliveAllies = sim.some(s => s.alive && s.unit.team === 'ally')
    const aliveEnemies = sim.some(s => s.alive && s.unit.team === 'enemy')
    if (!aliveAllies || !aliveEnemies) break

    let best: TurnOrderSimUnit | null = null
    for (const s of sim) {
      if (!s.alive || s.ct < 100) continue
      if (!best) { best = s; continue }
      const sSpd = effectiveSpeed({ speed: s.unit.speed, slowTurns: s.slowTurns, hasteTurns: s.hasteTurns })
      const bSpd = effectiveSpeed({ speed: best.unit.speed, slowTurns: best.slowTurns, hasteTurns: best.hasteTurns })
      if (s.ct > best.ct) best = s
      else if (s.ct === best.ct && sSpd > bSpd) best = s
      else if (s.ct === best.ct && sSpd === bSpd && s.unit.team === 'ally' && best.unit.team === 'enemy') best = s
    }

    if (!best) {
      for (const s of sim) {
        if (s.alive) s.ct += effectiveSpeed({ speed: s.unit.speed, slowTurns: s.slowTurns, hasteTurns: s.hasteTurns })
      }
      continue
    }

    // Mirror exact start-of-unit-turn ticks from advanceToNextUnitTurn
    if (best.burnTurns > 0) {
      best.burnTurns -= 1
      const absorbed = Math.min(best.shield, 8)
      best.shield -= absorbed
      best.hp = Math.max(0, best.hp - (8 - absorbed))
      if (best.hp <= 0) {
        best.alive = false
        continue
      }
    }
    if (best.poisonStacks > 0) {
      const poisonDmg = computePoisonDamage({ maxHp: best.unit.maxHp, poisonStacks: best.poisonStacks })
      best.poisonStacks = Math.max(0, best.poisonStacks - 1)
      best.hp = Math.max(0, best.hp - poisonDmg)
      if (best.hp <= 0) {
        best.alive = false
        continue
      }
    }
    if (best.slowTurns > 0) best.slowTurns -= 1
    if (best.hasteTurns > 0) best.hasteTurns -= 1
    if (best.stunTurns > 0) {
      best.stunTurns -= 1
      best.ct = Math.max(0, best.ct - 100)
      continue
    }

    nextActive = best
    break
  }

  const aliveSim = sim
    .filter(s => s.alive)
    .map(s => ({
      unit: s.unit,
      ct: s.ct,
      spd: effectiveSpeed({ speed: s.unit.speed, slowTurns: s.slowTurns, hasteTurns: s.hasteTurns })
    }))
  if (!aliveSim.length) return []

  const out: TurnPreviewEntry[] = []
  if (nextActive) {
    const nextSpd = effectiveSpeed({
      speed: nextActive.unit.speed,
      slowTurns: nextActive.slowTurns,
      hasteTurns: nextActive.hasteTurns
    })
    out.push({
      uid: nextActive.unit.uid,
      team: nextActive.unit.team,
      name: nextActive.unit.name,
      heroId: nextActive.unit.heroId,
      ...(nextActive.unit.subSpecId !== undefined ? { subSpecId: nextActive.unit.subSpecId } : {}),
      ...(nextActive.unit.tier4SpecId !== undefined ? { tier4SpecId: nextActive.unit.tier4SpecId } : {}),
      enemyId: nextActive.unit.enemyId,
      stars: nextActive.unit.stars,
      speed: nextSpd,
      isCurrent: true
    })
    const activeEntry = aliveSim.find(s => s.unit.uid === nextActive.unit.uid)
    if (activeEntry) activeEntry.ct = Math.max(0, activeEntry.ct - 100)
  }

  let previewGuard = 0
  while (out.length < count && previewGuard++ < 400) {
    let bestIdx = -1
    for (let i = 0; i < aliveSim.length; i++) {
      if (aliveSim[i].ct < 100) continue
      if (bestIdx < 0) { bestIdx = i; continue }
      const a = aliveSim[i], b = aliveSim[bestIdx]
      if (a.ct > b.ct) bestIdx = i
      else if (a.ct === b.ct && a.spd > b.spd) bestIdx = i
      else if (a.ct === b.ct && a.spd === b.spd && a.unit.team === 'ally' && b.unit.team === 'enemy') bestIdx = i
    }
    if (bestIdx >= 0) {
      const winner = aliveSim[bestIdx]
      out.push({
        uid: winner.unit.uid,
        team: winner.unit.team,
        name: winner.unit.name,
        heroId: winner.unit.heroId,
        ...(winner.unit.subSpecId !== undefined ? { subSpecId: winner.unit.subSpecId } : {}),
        ...(winner.unit.tier4SpecId !== undefined ? { tier4SpecId: winner.unit.tier4SpecId } : {}),
        enemyId: winner.unit.enemyId,
        stars: winner.unit.stars,
        speed: winner.spd,
        isCurrent: false
      })
      winner.ct -= 100
    } else {
      for (const s of aliveSim) s.ct += s.spd
    }
  }
  return out
}

/**
 * Pure non-mutating projection of the CT turn timeline after the active hero waits, moves, or acts.
 * Matches the exact `battle.turnOrder` produced after `endPlayerTurn(state)`.
 */
export function previewTurnOrderAfterAction(
  battle: BattleState,
  actionKind: TurnActionKind,
  count = 8
): TurnOrderActionPreview | null {
  if (battle.phase !== 'player') return null
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!active || active.team !== 'ally') return null

  const safeCount = Math.max(1, Math.floor(count))
  const searchDepth = Math.max(safeCount, 24)
  const ctCost = computeTurnActionCtCost(active, actionKind)
  const ctSaved = Math.max(0, 100 - ctCost)
  const remainingCt = Math.max(0, active.ct - ctCost)

  const deepProjected = simulateNextTurnOrder(battle, active.uid, ctCost, searchDepth)
  const projectedOrder = deepProjected.slice(0, safeCount)
  const projectedIndex = projectedOrder.findIndex(e => e.uid === active.uid)
  const deepProjectedIndex = deepProjected.findIndex(e => e.uid === active.uid)

  const deepBaseline = ctCost === 100
    ? deepProjected
    : simulateNextTurnOrder(battle, active.uid, 100, searchDepth)
  const baselineIndex = deepBaseline.findIndex(e => e.uid === active.uid)
  const slotsGained = deepProjectedIndex >= 0 && baselineIndex >= 0
    ? Math.max(0, baselineIndex - deepProjectedIndex)
    : 0

  return {
    actionKind,
    activeUnitUid: active.uid,
    activeUnitName: active.name,
    ctCost,
    ctSaved,
    remainingCt,
    projectedOrder,
    projectedIndex,
    baselineIndex,
    slotsGained
  }
}

export function getHeroSkill(unit: BattleUnit, skillIndex: number): SkillSpec | null {
  if (!unit.heroId || skillIndex < 0 || skillIndex > 2) return null
  const skill = getEffectiveHeroSkill(
    unit.heroId,
    skillIndex,
    unit.stars >= 3 ? unit.subSpecId : undefined,
    unit.stars >= 4 ? unit.tier4SpecId : undefined
  )
  if (!skill || skill.tier > unit.stars) return null
  return skill
}

export function inferBasicAttackElement(attacker: BattleUnit | null): ElementKind | null {
  if (!attacker) return null
  if (attacker.team === 'enemy') return getEnemyAttackElement(attacker.enemyId)
  if (attacker.heroId === 'cryomancer') return 'frost'
  if (attacker.heroId === 'cleric') return 'holy'
  if (attacker.heroId === 'mage') return 'arcane'
  return null
}

export function computeReviveHp(
  target: Pick<BattleUnit, 'maxHp'>,
  reviveHpRatio?: number
): number {
  const ratio = reviveHpRatio ?? 0.5
  return clamp(Math.max(1, Math.round(target.maxHp * ratio)), 1, target.maxHp)
}

export function addFloat(battle: BattleState, x: number, y: number, z: number, text: string, color: string): void {
  battle.floatingNumbers.push({
    id: battle.nextFloatId++,
    x,
    y: y + 1.55,
    z,
    text,
    color,
    age: 0,
    duration: 1.05
  })
}

export function faceToward(unit: BattleUnit, tx: number, tz: number): void {
  const dx = tx - unit.x
  const dz = tz - unit.z
  if (Math.hypot(dx, dz) > 0.05) {
    unit.yaw = Math.atan2(dx, dz)
    unit.facing = vectorToFacing(dx, dz, unit.facing)
  }
}

/** World-space ground centres of grid cells (presentation hints for VFX events). */
export function cellCentres(battle: BattleState, cells: readonly { col: number; row: number }[]): Vec3[] {
  const out: Vec3[] = []
  for (const c of cells) {
    const cell = battle.cells[c.row]?.[c.col]
    if (!cell || cell.terrain === 'void') continue
    out.push(gridToWorld(c.col, c.row, cell.elevation, battle.cols, battle.rows))
  }
  return out
}

export function isBattleEnded(battle: BattleState): boolean {
  return battle.phase === 'victory' || battle.phase === 'defeat'
}
