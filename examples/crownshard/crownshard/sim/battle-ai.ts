import { ENEMY_SPECS } from '../data.ts'
import { discoverEnemyInCodex } from '../codex.ts'
import { appendCombatLog, formatStatusLog } from '../combat-log.ts'
import { applyDisplacement, orderDisplacementTargets } from '../forced-movement.ts'
import { isDestructibleCover } from '../destructible-cover.ts'
import { TAUNT_RADIUS, cellHeightAt, gridToWorld, terrainDefBonus } from '../types.ts'
import type { BattleState, BattleUnit, GameState } from '../types.ts'
import { computeAiOpportunityPenalty, previewPathOpportunityAttacks } from '../zoc.ts'
import { triggerElementalCombo } from '../elemental-combos.ts'
import { NECROMANCER_SUMMON_COOLDOWN, canSummonerRaiseMinion, chooseEnemySpecialMove, computeEnemyArchetypeDamageMul, createSummonedEnemyUnit, findBestSummonTile, isSummonerArchetype } from '../enemy-archetypes.ts'
import { chooseFrostwyrmSpecial, chooseLichVaelenSoulNova, closestFootprintCell, distanceBetweenUnits, isFrostwyrmArchetype } from '../expansion-act2.ts'
import { IGNIS_TITAN_GEYSER_IGNITE_RADIUS, igniteNearbyLavaGeysers } from '../expansion-endgame.ts'
import { hasMutator } from '../mutators.ts'
import { chooseBossTelegraphPlan, computeBossTelegraphCells, createBossTelegraphZone } from '../boss-telegraphs.ts'
import { manhattan, addFloat, isBattleEnded, faceToward, computeTurnOrderPreview, unitAt, cellCentres, computeMitigatedDamage } from './core.ts'
import { effectiveAttackRange, hasLineOfSight, computeAttackArc, computeMoveTiles, findGridPath, getPatternCells } from './battle-grid.ts'
import { interruptBossTelegraphsOnStun, applyHealAndShield, damageBarricade, handleUnitDefeat, triggerBossPhasesAfterCombo, applyDamage, applyStatus, triggerBossPhasesAfterDisplacement, checkTileObjectiveInteractions, checkBattleOutcome, telegraphBurstAccent } from './battle-effects.ts'
import { detonateDueBossTelegraphs, executeBasicAttack } from './battle-actions.ts'

/** Alive allies whose Taunt forces `enemy` to prioritize targeting them (within TAUNT_RADIUS or immediate reach). */
export function findProvokingTaunters(
  battle: BattleState,
  enemy: BattleUnit,
  allies?: readonly BattleUnit[]
): BattleUnit[] {
  const pool = allies ?? battle.units.filter(u => u.alive && u.team === 'ally')
  const moveBudget = Math.max(1, enemy.move - (enemy.slowTurns > 0 ? 1 : 0))
  const reachRadius = Math.min(TAUNT_RADIUS + 1, Math.max(TAUNT_RADIUS, moveBudget + enemy.range))
  return pool.filter(a => {
    if (!a.alive || a.tauntTurns <= 0) return false
    const origin = closestFootprintCell(a.col, a.row, enemy)
    const d = manhattan(origin.col, origin.row, a.col, a.row)
    if (d > reachRadius) return false
    if (d <= enemy.range && (enemy.isBoss || hasLineOfSight(battle, origin.col, origin.row, a.col, a.row, false))) {
      return true
    }
    return d <= TAUNT_RADIUS
  })
}

function heroPriorityWeight(hero: BattleUnit): number {
  if (hero.heroId === 'cleric') return 18
  if (hero.heroId === 'archer') return 15
  if (hero.heroId === 'mage' || hero.heroId === 'cryomancer') return 14
  if (hero.heroId === 'rogue') return 10
  return 0
}

function scoreEnemyTargetPriority(
  battle: BattleState,
  enemy: BattleUnit,
  hero: BattleUnit,
  inRangeNow: boolean,
  exploitsChill: boolean
): number {
  const d = distanceBetweenUnits(enemy, hero)
  const estDmg = computeMitigatedDamage(enemy.atk * 1.1, hero.def, 4)
  const ehp = hero.hp + hero.shield
  const hpRatio = hero.hp / Math.max(1, hero.maxHp)
  let score = 0
  if (inRangeNow) score += 45
  if (estDmg >= ehp) score += inRangeNow ? 120 : 65
  score += Math.round((1 - hpRatio) * 55)
  score += heroPriorityWeight(hero)
  if (exploitsChill && hero.slowTurns > 0) score += 28
  const moveBudget = Math.max(1, enemy.move - (enemy.slowTurns > 0 ? 1 : 0))
  if (d <= moveBudget + enemy.range) score += 22
  score -= d * 9
  return score
}

/** Pick the AoE center tile within range that catches the most living allies (defaulting to primary target). */
function findBestAoeCenter(
  battle: BattleState,
  enemy: BattleUnit,
  primaryTarget: BattleUnit,
  pattern: 'single' | 'cross' | 'cross2' | 'area3' | 'aura'
): { col: number; row: number } {
  if (pattern === 'single' || pattern === 'aura') {
    return { col: primaryTarget.col, row: primaryTarget.row }
  }
  const allies = battle.units.filter(u => u.alive && u.team === 'ally')
  let bestCol = primaryTarget.col
  let bestRow = primaryTarget.row
  let bestScore = -9999

  const candidates: { col: number; row: number }[] = [{ col: primaryTarget.col, row: primaryTarget.row }]
  const seen = new Set<string>([`${primaryTarget.col},${primaryTarget.row}`])
  const addCandidate = (c: number, r: number): void => {
    if (c < 0 || c >= battle.cols || r < 0 || r >= battle.rows) return
    const key = `${c},${r}`
    if (seen.has(key)) return
    seen.add(key)
    const origin = closestFootprintCell(c, r, enemy)
    const effR = effectiveAttackRange(battle, origin.col, origin.row, c, r, enemy.range)
    if (manhattan(origin.col, origin.row, c, r) > effR) return
    candidates.push({ col: c, row: r })
  }

  for (const a of allies) {
    addCandidate(a.col, a.row)
    addCandidate(a.col + 1, a.row)
    addCandidate(a.col - 1, a.row)
    addCandidate(a.col, a.row + 1)
    addCandidate(a.col, a.row - 1)
  }

  for (const cand of candidates) {
    const cells = pattern === 'cross2'
      ? computeBossTelegraphCells(battle, cand.col, cand.row, 'cross2')
      : getPatternCells(cand.col, cand.row, pattern, battle.cols, battle.rows)
    let hitCount = 0
    let weighted = 0
    for (const c of cells) {
      const u = unitAt(battle, c.col, c.row)
      if (!u || u.team !== 'ally') continue
      hitCount += 1
      const hpRatio = u.hp / Math.max(1, u.maxHp)
      weighted += 50 + Math.round((1 - hpRatio) * 30) + heroPriorityWeight(u)
      if (u.uid === primaryTarget.uid) weighted += 10
    }
    if (hitCount > 0 && weighted > bestScore) {
      bestScore = weighted
      bestCol = cand.col
      bestRow = cand.row
    }
  }
  return { col: bestCol, row: bestRow }
}

interface HeroThreatSample {
  readonly totalThreats: number
  readonly immediateThreats: number
  readonly minHeroDist: number
}

function sampleHeroThreatsAtTile(
  allies: readonly BattleUnit[],
  col: number,
  row: number
): HeroThreatSample {
  let totalThreats = 0
  let immediateThreats = 0
  let minHeroDist = 999
  for (const a of allies) {
    if (!a.alive) continue
    const d = manhattan(a.col, a.row, col, row)
    if (d < minHeroDist) minHeroDist = d
    const heroMove = a.stunTurns > 0 ? 0 : Math.max(1, a.move - (a.slowTurns > 0 ? 1 : 0))
    if (d <= heroMove + a.range) totalThreats += 1
    if (d <= a.range) immediateThreats += 1
  }
  return { totalThreats, immediateThreats, minHeroDist }
}

export function chooseEnemyTarget(
  battle: BattleState,
  enemy: BattleUnit,
  allies: readonly BattleUnit[],
  ai: 'melee' | 'ranged' | 'support' | 'boss',
  requireInRangeNow = false
): { target: BattleUnit | null; provoked: boolean } {
  const taunters = findProvokingTaunters(battle, enemy, allies)
  const canHitNow = (u: BattleUnit): boolean => {
    const origin = closestFootprintCell(u.col, u.row, enemy)
    const d = manhattan(origin.col, origin.row, u.col, u.row)
    const effR = effectiveAttackRange(battle, origin.col, origin.row, u.col, u.row, enemy.range)
    if (d > effR) return false
    return enemy.isBoss || hasLineOfSight(battle, origin.col, origin.row, u.col, u.row, false)
  }

  if (taunters.length > 0) {
    const inRangeTaunters = taunters.filter(canHitNow)
    const candidates = requireInRangeNow
      ? inRangeTaunters
      : (inRangeTaunters.length > 0 ? inRangeTaunters : taunters)
    if (candidates.length === 0) return { target: null, provoked: true }
    const picked = candidates.slice().sort((a, b) => {
      const da = distanceBetweenUnits(enemy, a)
      const db = distanceBetweenUnits(enemy, b)
      if (da !== db) return da - db
      return a.hp - b.hp
    })[0]
    return { target: picked ?? null, provoked: true }
  }

  const pool = requireInRangeNow ? allies.filter(canHitNow) : allies.slice()
  if (pool.length === 0) return { target: null, provoked: false }
  const exploitsChill = enemy.enemyId === 'ice_wraith' || enemy.enemyId === 'frost_jarl'
  const picked = pool.sort((a, b) => {
    const sa = scoreEnemyTargetPriority(battle, enemy, a, canHitNow(a), exploitsChill)
    const sb = scoreEnemyTargetPriority(battle, enemy, b, canHitNow(b), exploitsChill)
    if (sb !== sa) return sb - sa
    const da = distanceBetweenUnits(enemy, a)
    const db = distanceBetweenUnits(enemy, b)
    if (da !== db) return da - db
    return a.hp - b.hp
  })[0]
  return { target: picked ?? null, provoked: false }
}

export function executeEnemyUnitTurn(state: GameState, enemy: BattleUnit): void {
  const battle = state.battle
  if (!battle || !enemy.alive) return
  if (enemy.stunTurns > 0) {
    enemy.stunTurns -= 1
    if (enemy.isBoss) {
      interruptBossTelegraphsOnStun(state, enemy)
    }
    addFloat(battle, enemy.x, enemy.y, enemy.z, 'STUNNED', '#ffdf59')
    appendCombatLog(battle, 'status', formatStatusLog({ targetName: enemy.name, status: 'stun', phase: 'stun_skip' }))
    return
  }

  // Detonate any 1-turn-ahead AoE telegraphs this boss primed on its previous turn
  if (enemy.isBoss && detonateDueBossTelegraphs(state, enemy)) {
    if (isBattleEnded(battle) || !enemy.alive) return
  }

  const allies = battle.units.filter(u => u.alive && u.team === 'ally')
  if (!allies.length) return

  const spec = enemy.enemyId ? ENEMY_SPECS[enemy.enemyId] : ENEMY_SPECS.goblin
  const { target, provoked } = chooseEnemyTarget(battle, enemy, allies, spec.ai, false)

  // Check whether any hero is immediately killable in range before burning turn on summon/heal
  const killableNow = allies.some(a => {
    const origin = closestFootprintCell(a.col, a.row, enemy)
    const d = manhattan(origin.col, origin.row, a.col, a.row)
    const effR = effectiveAttackRange(battle, origin.col, origin.row, a.col, a.row, enemy.range)
    if (d > effR) return false
    if (!enemy.isBoss && !hasLineOfSight(battle, origin.col, origin.row, a.col, a.row, false)) return false
    return computeMitigatedDamage(enemy.atk, a.def, 4) >= a.hp + a.shield
  })

  // Crypt summoners (Bone Necromancer, Ash Inquisitor) raise a Bone Thrall onto an adjacent open tile
  if (!provoked && !killableNow && canSummonerRaiseMinion(battle, enemy)) {
    const summonTile = findBestSummonTile(battle, enemy, target)
    if (summonTile) {
      const summoned = createSummonedEnemyUnit(battle, enemy, 'bone_thrall', summonTile.col, summonTile.row)
      battle.units.push(summoned)
      discoverEnemyInCodex(state.campaign, summoned.enemyId)
      enemy.cooldowns[0] = NECROMANCER_SUMMON_COOLDOWN
      enemy.acted = true
      faceToward(enemy, summoned.x, summoned.z)
      enemy.animState = 'cast'
      enemy.animTimer = 0.50
      state.sounds.push({ kind: 'magic', pitch: 0.78 })
      state.vfx.push({
        kind: 'special',
        uid: enemy.uid,
        move: 'lich_summon',
        at: [summoned.x, summoned.y, summoned.z],
        cells: [[summoned.x, summoned.y, summoned.z]]
      })
      if (enemy.isBoss) {
        state.vfx.push({
          kind: 'camera_cue',
          cue: 'boss_special',
          at: [(enemy.x + summoned.x) * 0.5, (enemy.y + summoned.y) * 0.5, (enemy.z + summoned.z) * 0.5]
        })
      }
      addFloat(battle, summoned.x, summoned.y + 0.4, summoned.z, 'RAISE SKELETON!', '#68ffaa')
      appendCombatLog(battle, 'system', `${enemy.name} raises ${summoned.name}`, { accentHex: '#68ffaa' })
      battle.turnOrder = computeTurnOrderPreview(battle, 8)
      return
    }
  }

  // Support shaman / Mire Matriarch heals the most wounded in-range comrade (scaled to maxHp!) unless a kill is open
  if ((spec.ai === 'support' || enemy.enemyId === 'mire_matriarch') && !isSummonerArchetype(enemy.enemyId) && !provoked && !killableNow) {
    const hurtInRange = battle.units
      .filter(u =>
        u.alive &&
        u.team === 'enemy' &&
        u.hp < u.maxHp * 0.72 &&
        manhattan(enemy.col, enemy.row, u.col, u.row) <= enemy.range
      )
      .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0]
    if (hurtInRange) {
      const healAmt = Math.max(20, Math.round(hurtInRange.maxHp * 0.25))
      const shieldAmt = Math.max(8, Math.round(hurtInRange.maxHp * 0.10))
      faceToward(enemy, hurtInRange.x, hurtInRange.z)
      enemy.animState = 'cast'
      enemy.animTimer = 0.42
      enemy.acted = true
      state.vfx.push({ kind: 'special', uid: enemy.uid, move: 'shaman_mend', at: [hurtInRange.x, hurtInRange.y, hurtInRange.z], cells: [[hurtInRange.x, hurtInRange.y, hurtInRange.z]] })
      applyHealAndShield(state, hurtInRange, healAmt, shieldAmt, enemy, { sourceLabel: 'Totem Mend' })
      return
    }
  }

  if (!target) return

  // Multi-tile Frostwyrm raid boss executes Glacial Breath or Wing Buffet immediately when heroes are in reach
  if (isFrostwyrmArchetype(enemy.enemyId) && chooseFrostwyrmSpecial(battle, enemy, allies)) {
    performEnemyAttack(state, enemy, target)
    return
  }

  // Tactical positioning: objective awareness (Assassinate VIP/Escorts, Defend breach, Seize guard),
  // range discipline (ranged/support/caster bosses), and hero threat exposure.
  const defendTile = !provoked && battle.objective.kind === 'defend' ? battle.objective.protectTile : undefined
  const seizeTile = !provoked && battle.objective.kind === 'seize' && !battle.objective.seized ? battle.objective.goalTile : undefined
  const isAssassinateVip = battle.objective.kind === 'assassinate' && battle.objective.targetEnemyUid === enemy.uid
  const livingEnemyAllies = battle.units.filter(u => u.alive && u.team === 'enemy' && u.uid !== enemy.uid)
  const vipCautious = isAssassinateVip && livingEnemyAllies.length > 0 && !provoked
  const assassinateVip = !isAssassinateVip && !provoked && battle.objective.kind === 'assassinate' && battle.objective.targetEnemyUid
    ? battle.units.find(u => u.uid === battle.objective.targetEnemyUid && u.alive) ?? null
    : null
  const isKitingRole = spec.ai === 'ranged' || spec.ai === 'support' || (spec.ai === 'boss' && enemy.range >= 3)

  let frontlineHeroDist = 0
  if (vipCautious) {
    frontlineHeroDist = 999
    for (const e of livingEnemyAllies) {
      const d = sampleHeroThreatsAtTile(allies, e.col, e.row).minHeroDist
      if (d < frontlineHeroDist) frontlineHeroDist = d
    }
  }
  const vipToHeroDist = assassinateVip ? sampleHeroThreatsAtTile(allies, assassinateVip.col, assassinateVip.row).minHeroDist : 0
  let heroDistToSeize = 999
  if (seizeTile) {
    for (const a of allies) {
      const d = manhattan(a.col, a.row, seizeTile.col, seizeTile.row)
      if (d < heroDistToSeize) heroDistToSeize = d
    }
  }

  const scoreCandidateTile = (col: number, row: number): { score: number; canHit: boolean; isObjectiveBreach: boolean; threat: HeroThreatSample; bestHitTarget: BattleUnit | null } => {
    const elev = cellHeightAt(battle, col, row)
    const tileCell = battle.cells[row][col]
    const threat = sampleHeroThreatsAtTile(allies, col, row)

    // Evaluate all living heroes from (col, row) to find the strongest reachable attack/kill/flank opportunity
    let bestHitTarget: BattleUnit | null = null
    let bestHitBonus = -999
    for (const hero of allies) {
      if (provoked && hero.uid !== target.uid) continue
      const hd = manhattan(col, row, hero.col, hero.row)
      const hEffR = effectiveAttackRange(battle, col, row, hero.col, hero.row, enemy.range)
      const hLoS = enemy.isBoss || hasLineOfSight(battle, col, row, hero.col, hero.row, false)
      if (hd > hEffR || !hLoS) continue
      const estDmg = computeMitigatedDamage(enemy.atk * 1.1, hero.def, 4)
      let hitVal = 20 + heroPriorityWeight(hero) + Math.round((1 - hero.hp / Math.max(1, hero.maxHp)) * 40)
      if (estDmg >= hero.hp + hero.shield) hitVal += 85
      const arc = computeAttackArc(col, row, hero.col, hero.row, hero.facing)
      if (arc === 'back') hitVal += 24
      else if (arc === 'flank') hitVal += 14
      else if (hd === 1 && hero.range === 1 && hero.stunTurns === 0 && !hero.counterUsedThisCycle) {
        // Penalize walking into frontal melee counter-attacks (especially Paladin Vengeful Aegis)
        hitVal -= hero.heroId === 'paladin' ? 18 : 10
      }
      // Enemy Pincer awareness: bonus if an allied enemy stands directly across the target
      if (hd === 1) {
        const oppC = hero.col + (hero.col - col)
        const oppR = hero.row + (hero.row - row)
        const oppUnit = unitAt(battle, oppC, oppR)
        if (oppUnit && oppUnit.team === 'enemy' && oppUnit.uid !== enemy.uid && oppUnit.stunTurns === 0) {
          hitVal += 16
        }
      }
      if (hitVal > bestHitBonus) {
        bestHitBonus = hitVal
        bestHitTarget = hero
      }
    }

    const d = manhattan(col, row, target.col, target.row)
    const canHit = bestHitTarget !== null

    let score: number
    if (isKitingRole) {
      const preferredDist = Math.max(2, enemy.range)
      const hitDist = bestHitTarget ? manhattan(col, row, bestHitTarget.col, bestHitTarget.row) : d
      if (canHit && hitDist >= 2) {
        score = 45 + bestHitBonus - Math.abs(hitDist - preferredDist) * 4 + elev * 8 + terrainDefBonus(tileCell.terrain) * 3
      } else if (canHit && hitDist === 1) {
        score = 12 + bestHitBonus * 0.6 + elev * 4 + terrainDefBonus(tileCell.terrain) * 2
      } else {
        score = -Math.abs(d - preferredDist) * 10 + elev * 4 + terrainDefBonus(tileCell.terrain) * 2
      }
      if (tileCell.terrain === 'tall_grass') score += 5
      if (tileCell.terrain === 'lava_geyser' && tileCell.geyserActive) score -= 65
      if (tileCell.terrain === 'cursed_altar' && !tileCell.altarUsed) score -= 22
      if (spec.ai === 'support' && livingEnemyAllies.length > 0) {
        const hurtAlly = livingEnemyAllies.find(u => u.hp < u.maxHp * 0.72)
        if (hurtAlly && manhattan(col, row, hurtAlly.col, hurtAlly.row) <= enemy.range) score += 26
        else if (livingEnemyAllies.some(u => manhattan(col, row, u.col, u.row) <= enemy.range)) score += 12
      }
    } else {
      score = -d * 9 + elev * 5 + terrainDefBonus(tileCell.terrain) * 3
      if (tileCell.terrain === 'tall_grass') score += 4
      if (tileCell.terrain === 'lava_geyser' && tileCell.geyserActive) score -= 65
      if (tileCell.terrain === 'cursed_altar' && !tileCell.altarUsed) score -= 22
      if (canHit) {
        score += bestHitBonus
        if (spec.ai === 'boss' && enemy.range === 2 && bestHitTarget && manhattan(col, row, bestHitTarget.col, bestHitTarget.row) === 2) {
          score += 12
        }
      }
    }

    // Hero threat / exposure awareness weighted by tactical role
    if (vipCautious) {
      score -= threat.totalThreats * 22 + threat.immediateThreats * 18
    } else if (spec.ai === 'support') {
      score -= threat.totalThreats * 14 + threat.immediateThreats * 14
    } else if (spec.ai === 'ranged') {
      score -= threat.totalThreats * 10 + threat.immediateThreats * 12
    } else if (spec.ai === 'boss' && enemy.range >= 3) {
      score -= threat.totalThreats * 8 + threat.immediateThreats * 10
    } else if (spec.ai === 'boss') {
      score -= threat.totalThreats * 4 + threat.immediateThreats * 4
    } else {
      score -= Math.max(0, threat.totalThreats - 1) * 3
    }

    // Assassinate VIP: stay behind living escorts rather than charging out in front
    if (vipCautious) {
      if (threat.minHeroDist <= frontlineHeroDist) {
        score -= 46 + (frontlineHeroDist - threat.minHeroDist) * 16
      } else {
        score += 22
      }
      let nearestEscortDist = 999
      for (const e of livingEnemyAllies) {
        const d = manhattan(col, row, e.col, e.row)
        if (d < nearestEscortDist) nearestEscortDist = d
      }
      if (nearestEscortDist > 4) {
        score -= (nearestEscortDist - 4) * 8
      }
      if (canHit && threat.totalThreats <= 1) {
        score += 18
      }
    }

    // Assassinate Escorts: screen and interpose between the VIP and approaching heroes
    if (assassinateVip && !isKitingRole) {
      const distToVip = manhattan(col, row, assassinateVip.col, assassinateVip.row)
      if (threat.minHeroDist < vipToHeroDist && distToVip <= Math.max(4, vipToHeroDist)) {
        score += 16
      }
      if (threat.minHeroDist + distToVip <= vipToHeroDist + 2) {
        score += 10
      }
      if (vipToHeroDist <= 5 && distToVip > 5) {
        score -= 8
      }
    }

    // Defend objective: melee foes push to breach the protect tile
    const isObjectiveBreach = Boolean(defendTile && spec.ai === 'melee' && col === defendTile.col && row === defendTile.row)
    if (defendTile && spec.ai === 'melee') {
      if (isObjectiveBreach) {
        score += 240
      } else {
        score -= manhattan(col, row, defendTile.col, defendTile.row) * 4
      }
    }

    // Seize objective: defenders hold/contest the goal tile rather than abandoning it
    if (seizeTile) {
      const distToGoal = manhattan(col, row, seizeTile.col, seizeTile.row)
      if (distToGoal === 0) {
        score += 48
      } else if (distToGoal <= 2 && heroDistToSeize <= 6) {
        score += 28 - distToGoal * 6
      }
      if (distToGoal > 2) {
        score -= (distToGoal - 2) * 8
      }
    }

    return { score, canHit, isObjectiveBreach, threat, bestHitTarget }
  }

  const originNow = closestFootprintCell(target.col, target.row, enemy)
  const distNow = manhattan(originNow.col, originNow.row, target.col, target.row)
  const effRangeNow = effectiveAttackRange(battle, originNow.col, originNow.row, target.col, target.row, enemy.range)
  const hasLoSNow = enemy.isBoss || hasLineOfSight(battle, originNow.col, originNow.row, target.col, target.row, false)
  const stayEval = scoreCandidateTile(enemy.col, enemy.row)
  const vipExposedNow = vipCautious && (
    stayEval.threat.totalThreats >= 2 ||
    stayEval.threat.minHeroDist <= frontlineHeroDist ||
    (enemy.range >= 2 && distNow === 1)
  )
  const stayCell = battle.cells[enemy.row]?.[enemy.col]
  const onActiveHazard = Boolean(stayCell && stayCell.terrain === 'lava_geyser' && stayCell.geyserActive)
  const bossSpecialReadyNow = Boolean(
    enemy.isBoss &&
    distNow <= effRangeNow &&
    hasLoSNow &&
    (chooseLichVaelenSoulNova(enemy) || chooseEnemySpecialMove(battle, enemy))
  )
  // Evaluate repositioning: close gap, kite from melee, escape hazards, or seek major flank/high-ground upgrades
  const wantMove = distNow > effRangeNow || !hasLoSNow || (isKitingRole && distNow === 1) || vipExposedNow ||
    onActiveHazard ||
    (!bossSpecialReadyNow && !isKitingRole) ||
    Boolean(defendTile && spec.ai === 'melee' && !unitAt(battle, defendTile.col, defendTile.row))
  if (wantMove) {
    const moveOptions = computeMoveTiles(battle, enemy)
    let bestTile: { col: number; row: number } | null = null
    let bestPath: { col: number; row: number }[] = []
    let bestOaLethal = false
    let bestScore = -9999
    for (const tile of moveOptions) {
      const evalRes = scoreCandidateTile(tile.col, tile.row)
      let score = evalRes.score
      const candidatePath = findGridPath(battle, enemy, tile.col, tile.row)
      // Penalize stepping through active hazards along intermediate path cells
      for (const step of candidatePath) {
        const sCell = battle.cells[step.row]?.[step.col]
        if (sCell && sCell.terrain === 'lava_geyser' && sCell.geyserActive) {
          score -= 55
        }
      }
      const oaPreview = previewPathOpportunityAttacks(battle, enemy, candidatePath)
      if (oaPreview.triggers.length > 0) {
        const hitTgt = evalRes.bestHitTarget ?? target
        const estDmg = computeMitigatedDamage(enemy.atk * 1.15, hitTgt.def, 4)
        const isLethalTarget = evalRes.canHit && hitTgt.hp + hitTgt.shield <= estDmg
        score -= computeAiOpportunityPenalty(oaPreview, isLethalTarget, evalRes.isObjectiveBreach)
      }
      if (score > bestScore) {
        bestScore = score
        bestTile = tile
        bestPath = candidatePath
        bestOaLethal = oaPreview.lethal
      }
    }
    const alreadyInGoodPos = distNow <= effRangeNow && hasLoSNow && stayEval.canHit && !onActiveHazard && !vipExposedNow
    const betterThanStaying = alreadyInGoodPos
      ? bestScore > stayEval.score + 20
      : bestScore > stayEval.score + 2 || (!stayEval.canHit && !bestOaLethal)
    const shouldTakeTile = bestTile && betterThanStaying && !(alreadyInGoodPos && bestOaLethal)
    if (shouldTakeTile && bestTile) {
      const path = bestPath.length > 0 ? bestPath : findGridPath(battle, enemy, bestTile.col, bestTile.row)
      if (path.length > 0) {
        battle.oaTriggeredUids = []
        enemy.path = path
        enemy.moveProgress = 0
        enemy.moved = true
        enemy.animState = 'run'
        state.sounds.push({ kind: 'step', pitch: 0.8 })
        return // Will attack once movement finishes in stepGame!
      }
    }
  }

  performEnemyAttack(state, enemy, stayEval.bestHitTarget ?? target)
}

export function performEnemyAttack(state: GameState, enemy: BattleUnit, target: BattleUnit): void {
  const battle = state.battle
  if (!battle || !enemy.alive || !target.alive) return

  // Multi-tile Raid Boss: Rimefang's signature Glacial Breath (wide frost cone/cross) & Wing Buffet (adjacent knockback 2)
  if (isFrostwyrmArchetype(enemy.enemyId)) {
    const livingAllies = battle.units.filter(u => u.alive && u.team === 'ally')
    const wyrmPlan = chooseFrostwyrmSpecial(battle, enemy, livingAllies)
    if (wyrmPlan) {
      const targetCell = battle.cells[wyrmPlan.targetRow]?.[wyrmPlan.targetCol]
      const [tx, ty, tz] = targetCell
        ? gridToWorld(wyrmPlan.targetCol, wyrmPlan.targetRow, targetCell.elevation, battle.cols, battle.rows)
        : [target.x, target.y, target.z]
      faceToward(enemy, tx, tz)
      enemy.animState = 'cast'
      enemy.animTimer = 0.56
      enemy.acted = true
      enemy.cooldowns[wyrmPlan.cooldownSlot] = wyrmPlan.cooldownTurns
      state.sounds.push({ kind: wyrmPlan.knockbackDistance ? 'slash' : 'magic', pitch: 0.72 })
      addFloat(battle, enemy.x, enemy.y + 0.65, enemy.z, wyrmPlan.label, wyrmPlan.move === 'glacial_breath' ? '#8ce8ff' : '#ffd166')
      state.vfx.push({
        kind: 'special',
        uid: enemy.uid,
        move: wyrmPlan.vfxMove,
        at: [tx, ty, tz],
        cells: cellCentres(battle, wyrmPlan.cells)
      })
      state.vfx.push({
        kind: 'camera_cue',
        cue: 'boss_special',
        at: [(enemy.x + tx) * 0.5, (enemy.y + ty) * 0.5, (enemy.z + tz) * 0.5]
      })
      const hitUids = new Set<string>()
      const kbTargets: BattleUnit[] = []
      for (const c of wyrmPlan.cells) {
        const victim = unitAt(battle, c.col, c.row)
        if (!victim) {
          if (isDestructibleCover(battle.cells[c.row]?.[c.col])) {
            damageBarricade(state, enemy, c.col, c.row, enemy.atk * wyrmPlan.powerMul, { powerMul: wyrmPlan.powerMul })
          } else if (wyrmPlan.element) {
            const terrainCombo = triggerElementalCombo(state, enemy, wyrmPlan.element, null, c.col, c.row, handleUnitDefeat)
            triggerBossPhasesAfterCombo(state, terrainCombo)
          }
          continue
        }
        if (victim.team !== 'ally' || hitUids.has(victim.uid)) continue
        hitUids.add(victim.uid)
        const archMul = computeEnemyArchetypeDamageMul(enemy, victim)
        applyDamage(
          state,
          enemy,
          victim,
          enemy.atk * wyrmPlan.powerMul * archMul,
          wyrmPlan.ignoreArmor,
          false,
          true,
          { skillName: wyrmPlan.label },
          false,
          wyrmPlan.element ?? null
        )
        if (wyrmPlan.element) {
          const comboRes = triggerElementalCombo(state, enemy, wyrmPlan.element, victim.alive ? victim : null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, comboRes, victim)
        }
        if (victim.alive && wyrmPlan.status) {
          applyStatus(battle, victim, wyrmPlan.status)
        }
        if (victim.alive && wyrmPlan.knockbackDistance && wyrmPlan.knockbackDistance > 0) {
          kbTargets.push(victim)
        }
      }
      if (wyrmPlan.knockbackDistance && wyrmPlan.knockbackDistance > 0 && kbTargets.length > 0) {
        const ordered = orderDisplacementTargets(kbTargets, enemy.col, enemy.row, 'knockback')
        for (const victim of ordered) {
          if (!victim.alive) continue
          const dispRes = applyDisplacement(state, enemy, victim, { kind: 'knockback', distance: wyrmPlan.knockbackDistance })
          triggerBossPhasesAfterDisplacement(state, dispRes, victim)
          if (victim.alive) checkTileObjectiveInteractions(state, victim)
        }
      }
      checkBattleOutcome(state)
      return
    }
  }

  const originCell = closestFootprintCell(target.col, target.row, enemy)
  const effRange = effectiveAttackRange(battle, originCell.col, originCell.row, target.col, target.row, enemy.range)
  if (manhattan(originCell.col, originCell.row, target.col, target.row) > effRange) return
  if (!enemy.isBoss && !hasLineOfSight(battle, originCell.col, originCell.row, target.col, target.row, false)) return

  // Lich Vaelen signature Cursed-Soul Nova (uses cooldown slot 1 independently of Raise Skeleton on slot 0)
  const lichNova = chooseLichVaelenSoulNova(enemy)
  if (lichNova) {
    faceToward(enemy, target.x, target.z)
    enemy.animState = 'cast'
    enemy.animTimer = 0.52
    enemy.acted = true
    enemy.cooldowns[lichNova.cooldownSlot] = lichNova.cooldownTurns
    state.sounds.push({ kind: 'magic', pitch: 0.76 })
    addFloat(battle, enemy.x, enemy.y + 0.56, enemy.z, lichNova.label, '#7cffb8')
    const affectedCells = getPatternCells(target.col, target.row, lichNova.pattern, battle.cols, battle.rows)
    state.vfx.push({
      kind: 'special',
      uid: enemy.uid,
      move: lichNova.vfxMove,
      at: [target.x, target.y, target.z],
      cells: cellCentres(battle, affectedCells)
    })
    state.vfx.push({
      kind: 'camera_cue',
      cue: 'boss_special',
      at: [(enemy.x + target.x) * 0.5, (enemy.y + target.y) * 0.5, (enemy.z + target.z) * 0.5]
    })
    for (const c of affectedCells) {
      const victim = unitAt(battle, c.col, c.row)
      if (!victim) {
        if (isDestructibleCover(battle.cells[c.row]?.[c.col])) {
          damageBarricade(state, enemy, c.col, c.row, enemy.atk * lichNova.powerMul, { powerMul: lichNova.powerMul })
        } else {
          const terrainCombo = triggerElementalCombo(state, enemy, lichNova.element, null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, terrainCombo)
        }
        continue
      }
      if (victim.team === 'ally') {
        applyDamage(
          state,
          enemy,
          victim,
          enemy.atk * lichNova.powerMul,
          lichNova.ignoreArmor,
          false,
          true,
          { skillName: lichNova.label },
          false,
          lichNova.element ?? null
        )
        const comboRes = triggerElementalCombo(state, enemy, lichNova.element, victim.alive ? victim : null, c.col, c.row, handleUnitDefeat)
        triggerBossPhasesAfterCombo(state, comboRes, victim)
        if (victim.alive) {
          applyStatus(battle, victim, lichNova.status, lichNova.statusStacks)
        }
      }
    }
    checkBattleOutcome(state)
    return
  }

  const arcaneBossReady = hasMutator(battle, 'arcane_surge') && enemy.isBoss && enemy.cooldowns[0] === 0
  let special = chooseEnemySpecialMove(battle, enemy)
  if (!special && arcaneBossReady) {
    special = {
      move: 'eclipse_nova',
      vfxMove: 'eclipse_nova',
      cooldownTurns: 2,
      pattern: 'cross',
      powerMul: 1.15,
      ignoreArmor: 0.35,
      status: 'burn',
      element: 'fire',
      label: 'ECLIPSE NOVA!'
    }
  }

  // Boss 1-turn-ahead AoE Telegraph: mark optimal AoE danger tiles + apply channeling ward & pressure lash so telegraph turns still threaten!
  if (enemy.isBoss) {
    const telegraphPlan = chooseBossTelegraphPlan(battle, enemy, special)
    if (telegraphPlan) {
      const bestTelegraphCenter = findBestAoeCenter(battle, enemy, target, telegraphPlan.pattern)
      const telegraphCells = computeBossTelegraphCells(battle, bestTelegraphCenter.col, bestTelegraphCenter.row, telegraphPlan.pattern)
      if (telegraphCells.length > 0) {
        const zone = createBossTelegraphZone(battle, enemy, telegraphPlan, telegraphCells)
        battle.bossTelegraphs.push(zone)
        enemy.cooldowns[telegraphPlan.cooldownSlot] = telegraphPlan.cooldownTurns
        const tgCenterCell = battle.cells[bestTelegraphCenter.row]?.[bestTelegraphCenter.col]
        const [tgX, tgY, tgZ] = tgCenterCell
          ? gridToWorld(bestTelegraphCenter.col, bestTelegraphCenter.row, tgCenterCell.elevation, battle.cols, battle.rows)
          : [target.x, target.y, target.z]
        faceToward(enemy, tgX, tgZ)
        enemy.animState = 'cast'
        enemy.animTimer = 0.52
        enemy.acted = true
        const accent = telegraphBurstAccent(zone.element)
        state.sounds.push({ kind: 'magic', pitch: 0.72 })
        addFloat(battle, enemy.x, enemy.y + 0.62, enemy.z, `⚠ ${zone.label.toUpperCase()}!`, accent)
        battle.bannerText = `⚠ ${enemy.name}: ${zone.label} (${zone.cells.length} tiles)`
        battle.bannerTimer = 1.65
        state.vfx.push({
          kind: 'burst',
          style: zone.element,
          at: [tgX, tgY + 0.55, tgZ],
          radius: 1.05,
          uid: enemy.uid
        })
        state.vfx.push({
          kind: 'camera_cue',
          cue: 'boss_special',
          at: [(enemy.x + tgX) * 0.5, (enemy.y + tgY) * 0.5, (enemy.z + tgZ) * 0.5]
        })
        appendCombatLog(
          battle,
          'system',
          `⚠ ${enemy.name} telegraphs ${zone.label} across ${zone.cells.length} tiles — dodge before next boss turn!`,
          { accentHex: accent }
        )
        // Channeling pressure: grant boss a ward shield, Empower, and +15 CT momentum while keeping dodgeable telegraph fair!
        const wardShield = Math.min(55, Math.max(12, Math.round(enemy.maxHp * 0.10)))
        applyHealAndShield(state, enemy, 0, wardShield, enemy, { sourceLabel: 'Channeling Ward', suppressLog: true })
        enemy.empowerTurns = Math.max(enemy.empowerTurns, 2)
        enemy.ct = Math.min(135, enemy.ct + 15)
        return
      }
    }
  }

  if (special) {
    const aoeCenter = findBestAoeCenter(battle, enemy, target, special.pattern)
    const centerCell = battle.cells[aoeCenter.row]?.[aoeCenter.col]
    const [cx, _cy, cz] = centerCell
      ? gridToWorld(aoeCenter.col, aoeCenter.row, centerCell.elevation, battle.cols, battle.rows)
      : [target.x, target.y, target.z]
    faceToward(enemy, cx, cz)
    enemy.animState = 'cast'
    enemy.animTimer = 0.50
    enemy.acted = true
    if (special.cooldownTurns > 0) {
      enemy.cooldowns[0] = special.cooldownTurns
    } else if (hasMutator(battle, 'arcane_surge') && enemy.isBoss) {
      enemy.cooldowns[0] = 2
    }
    if (enemy.enemyId === 'crypt_knight') {
      applyHealAndShield(state, enemy, 0, Math.max(12, Math.round(enemy.maxHp * 0.14)), enemy, { sourceLabel: 'Dread Guard', suppressLog: true })
    }
    state.sounds.push({ kind: special.knockbackDistance ? 'slash' : 'magic', pitch: 0.78 })
    addFloat(battle, enemy.x, enemy.y + 0.52, enemy.z, special.label, '#ffd166')
    const affectedCells = getPatternCells(aoeCenter.col, aoeCenter.row, special.pattern, battle.cols, battle.rows)
    if (special.vfxMove === 'fire_nova') {
      state.vfx.push({
        kind: 'projectile',
        style: 'fire',
        from: [enemy.x, enemy.y + 0.95, enemy.z],
        to: [target.x, target.y + 0.75, target.z],
        uid: enemy.uid
      })
      for (const c of affectedCells) {
        const cell = battle.cells[c.row]?.[c.col]
        if (!cell) continue
        const [cx, cy, cz] = gridToWorld(c.col, c.row, cell.elevation, battle.cols, battle.rows)
        state.vfx.push({ kind: 'burst', style: 'fire', at: [cx, cy + 0.55, cz], radius: 0.95, uid: enemy.uid })
      }
    } else {
      state.vfx.push({
        kind: 'special',
        uid: enemy.uid,
        move: special.vfxMove,
        at: [target.x, target.y, target.z],
        cells: cellCentres(battle, affectedCells)
      })
    }
    if (enemy.isBoss) {
      state.vfx.push({
        kind: 'camera_cue',
        cue: 'boss_special',
        at: [(enemy.x + target.x) * 0.5, (enemy.y + target.y) * 0.5, (enemy.z + target.z) * 0.5]
      })
    }

    const targetsHit: BattleUnit[] = []
    for (const c of affectedCells) {
      const victim = unitAt(battle, c.col, c.row)
      if (!victim) {
        if (isDestructibleCover(battle.cells[c.row]?.[c.col])) {
          damageBarricade(state, enemy, c.col, c.row, enemy.atk * special.powerMul, { powerMul: special.powerMul })
        } else if (special.element) {
          const terrainCombo = triggerElementalCombo(state, enemy, special.element, null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, terrainCombo)
        }
        continue
      }
      if (victim.team === 'ally') {
        const archMul = computeEnemyArchetypeDamageMul(enemy, victim)
        applyDamage(state, enemy, victim, enemy.atk * special.powerMul * archMul, special.ignoreArmor, true, true, { skillName: special.label }, false, special.element ?? null)
        if (special.element) {
          const comboRes = triggerElementalCombo(state, enemy, special.element, victim.alive ? victim : null, c.col, c.row, handleUnitDefeat)
          triggerBossPhasesAfterCombo(state, comboRes, victim)
        }
        if (victim.alive && special.status) {
          applyStatus(battle, victim, special.status, special.statusStacks)
        }
        if (victim.alive && special.knockbackDistance && special.knockbackDistance > 0) {
          targetsHit.push(victim)
        }
      }
    }

    if (special.ignitesGeysers) {
      const ignited = igniteNearbyLavaGeysers(battle, target.col, target.row, IGNIS_TITAN_GEYSER_IGNITE_RADIUS)
      if (ignited.length > 0) {
        for (const g of ignited) {
          const gCell = battle.cells[g.row]?.[g.col]
          if (!gCell) continue
          const [gx, gy, gz] = gridToWorld(g.col, g.row, gCell.elevation, battle.cols, battle.rows)
          state.vfx.push({ kind: 'burst', style: 'fire', at: [gx, gy + 0.55, gz], radius: 0.9, uid: enemy.uid })
        }
        appendCombatLog(
          battle,
          'hazard',
          `${enemy.name}'s Cataclysm Slam ignites ${ignited.length} magma geyser${ignited.length === 1 ? '' : 's'}!`,
          { accentHex: '#ff7b3b' }
        )
      }
    }

    if (special.knockbackDistance && special.knockbackDistance > 0 && targetsHit.length > 0) {
      const ordered = orderDisplacementTargets(targetsHit, enemy.col, enemy.row, 'knockback')
      for (const victim of ordered) {
        if (!victim.alive) continue
        const dispRes = applyDisplacement(
          state,
          enemy,
          victim,
          { kind: 'knockback', distance: special.knockbackDistance }
        )
        triggerBossPhasesAfterDisplacement(state, dispRes, victim)
        if (victim.alive) checkTileObjectiveInteractions(state, victim)
      }
    }

    checkBattleOutcome(state)
    return
  }

  executeBasicAttack(state, enemy, target)
}
