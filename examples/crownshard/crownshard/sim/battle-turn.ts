import { CHAPTERS, CHAPTER_BY_ID, ENEMY_SPECS, TACTIC_BY_ID } from '../data.ts'
import { appendCombatLog, formatHazardLog, formatKoLog, formatStatusLog } from '../combat-log.ts'
import { stepBattleBanter, triggerBattleBanter } from '../hero-bonds.ts'
import { isDestructibleCover } from '../destructible-cover.ts'
import { gridToWorld, isUnitDowned } from '../types.ts'
import type { BattleSpeedMultiplier, BattleState, BattleUnit, FacingDir, GameState, GridCoord, WorldMapEvent } from '../types.ts'
import { computeTurnStartGearEffects } from '../passives.ts'
import { evaluateTurnStartRegeneration } from '../enemy-archetypes.ts'
import { evaluateFrontierRoundHazard, isFrontierBiome } from '../expansion-frontier.ts'
import { computeFootprintWorldCenter, getUnitFootprintSize } from '../expansion-act2.ts'
import { checkDiscoveryTipForBattle } from '../discovery-tips.ts'
import { AUTO_BATTLE_POST_ACT_DELAY, AUTO_BATTLE_THINK_DELAY, chooseBestTurnEndFacing, nextBattleSpeed, normalizeBattleSpeed, planAutoBattleAction, scaleBattleDt } from '../auto-battle.ts'
import type { AutoBattleActionPlan } from '../auto-battle.ts'
import { ARCANE_SURGE_EXTRA_CD_TICK, VENOM_MIST_POISON_STACKS, cooldownTickStep, hasMutator, isEnemyShrouded } from '../mutators.ts'
import { applyAct1StageRoundBoundary } from '../expansion-act1.ts'
import { computeEndlessTurnStartRegen, formatEndlessBiomeLabel } from '../endless-roguelite.ts'
import { getWorldMapEventById } from '../world-events.ts'
import { computeTurnOrderPreview, getUnitByUid, isBattleEnded, getHeroSkill, isCellInBounds, unitAt, unitOrDownedAt, addFloat, effectiveSpeed, syncLavaGeysers, computePoisonDamage, faceToward, manhattan } from './core.ts'
import { getTacticByUid } from './campaign.ts'
import { setUnitFacing, cancelWaitFacingPicker, refreshHighlights, findGridPath, effectiveAttackRange, hasLineOfSight, isIndirectSkill, chooseOptimalTurnEndFacing } from './battle-grid.ts'
import { buildBattleStateInternal, isDeployTile, swapDeployUnit, moveDeployUnit, drawTacticCards } from './battle-setup.ts'
import type { StartBattleOptions } from './battle-setup.ts'
import { applyDamageDetailed, applyStatus, checkBattleOutcome, applyPoisonTick, applyHealAndShield, interruptBossTelegraphsOnStun, checkTileObjectiveInteractions } from './battle-effects.ts'
import { executeHeroSkill, executeTacticCard, executeBasicAttack, executeBasicAttackOnBarricade, applyLavaGeyserHazard, triggerLeavingZocOpportunityAttacks, triggerStepOnHazard } from './battle-actions.ts'
import { chooseEnemyTarget, performEnemyAttack, executeEnemyUnitTurn } from './battle-ai.ts'

/** Lock in pre-battle hero placements and launch Turn 1 preserving exact positions & facings. */
export function confirmDeployment(state: GameState): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'deploy') return false
  battle.selectedUnitUid = null
  battle.bannerText = 'BATTLE START!'
  battle.bannerTimer = 1.4
  const ch = CHAPTERS[battle.chapterIndex]
  const stageTitle = battle.activeWorldEventTitle
    ? battle.activeWorldEventTitle
    : battle.endlessWave > 0
      ? `Endless Wave ${battle.endlessWave} · ${formatEndlessBiomeLabel(battle.biome)}`
      : (ch?.title ?? battle.stageId)
  appendCombatLog(battle, 'system', `Battle started — ${stageTitle} (${battle.objective.label})`, { turn: 1 })
  advanceToNextUnitTurn(state, true)
  triggerBattleBanter(battle, 'battle_start', { seed: state.campaign.seed })
  checkDiscoveryTipForBattle(state)
  return true
}

export const beginBattleFromDeploy = confirmDeployment

export function startWorldEventBattle(
  state: GameState,
  eventId: string,
  options?: StartBattleOptions
): BattleState | null {
  const ev = getWorldMapEventById(state.campaign, eventId)
  if (!ev || ev.kind === 'wandering_merchant') return null
  const anchor = CHAPTER_BY_ID[ev.fromStageId] ?? CHAPTERS[0]
  return launchBattleInternal(state, anchor.index, 0, options, ev)
}

export function startStageBattle(
  state: GameState,
  stageId: string,
  endlessWaveOrOptions: number | StartBattleOptions = 0,
  options?: StartBattleOptions
): BattleState {
  const stage = CHAPTER_BY_ID[stageId] ?? CHAPTERS[0]
  return startChapterBattle(state, stage.index, endlessWaveOrOptions, options)
}

export function startChapterBattle(
  state: GameState,
  chapterIndex: number,
  endlessWaveOrOptions: number | StartBattleOptions = 0,
  options?: StartBattleOptions
): BattleState {
  const endlessWave = typeof endlessWaveOrOptions === 'number' ? endlessWaveOrOptions : 0
  const resolvedOpts: StartBattleOptions | undefined = typeof endlessWaveOrOptions === 'object' && endlessWaveOrOptions !== null
    ? endlessWaveOrOptions
    : options
  return launchBattleInternal(state, chapterIndex, endlessWave, resolvedOpts, undefined)
}

function launchBattleInternal(
  state: GameState,
  chapterIndex: number,
  endlessWave: number,
  resolvedOpts: StartBattleOptions | undefined,
  worldEvent: WorldMapEvent | undefined
): BattleState {
  const { battle, useDeploy, stageBannerTitle, objective } = buildBattleStateInternal(
    state,
    chapterIndex,
    endlessWave,
    resolvedOpts,
    worldEvent
  )
  if (useDeploy) {
    battle.turnOrder = computeTurnOrderPreview(battle, 8)
  } else {
    appendCombatLog(battle, 'system', `Battle started — ${stageBannerTitle} (${objective.label})`, { turn: 1 })
    advanceToNextUnitTurn(state, true)
    triggerBattleBanter(battle, 'battle_start', { seed: state.campaign.seed })
  }
  checkDiscoveryTipForBattle(state)
  return battle
}

/** Commit the chosen (or currently previewed) facing and end the player's turn with Wait CT bonus intact. */
export function confirmWaitFacingPicker(state: GameState, dir?: FacingDir): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player' || !battle.facingPicker) return false
  const picker = battle.facingPicker
  const active = getUnitByUid(battle, picker.unitUid)
  if (!active || !active.alive || active.team !== 'ally') {
    battle.facingPicker = null
    return false
  }
  const chosen = dir ?? picker.previewFacing
  setUnitFacing(active, chosen)
  battle.facingPicker = null
  endPlayerTurn(state)
  return true
}

function advanceTurnIfActiveHeroDowned(state: GameState): void {
  const battle = state.battle
  if (!battle || isBattleEnded(battle) || battle.phase !== 'player') return
  const curActive = battle.units.find(u => u.uid === battle.activeUnitUid)
  if (!curActive || !curActive.alive) {
    battle.pendingAction = null
    battle.armedSkillIndex = null
    battle.armedTacticUid = null
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.facingPicker = null
    battle.objective.roundsElapsed += 1
    applyRoundBoundaryMutators(state)
    advanceToNextUnitTurn(state)
  }
}

export function selectHeroByUid(state: GameState, uid: string): boolean {
  const battle = state.battle
  if (!battle) return false
  const unit = getUnitByUid(battle, uid)
  if (!unit) return false
  if (battle.facingPicker) cancelWaitFacingPicker(state)
  battle.selectedUnitUid = unit.uid
  battle.armedSkillIndex = null
  battle.armedTacticUid = null
  battle.pendingAction = null
  refreshHighlights(battle, state.campaign)
  state.sounds.push({ kind: 'card', pitch: 1.1 })
  return true
}

export function armSkill(state: GameState, skillIndex: number | null): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return false
  if (battle.autoBattle) battle.autoBattle = false
  if (battle.facingPicker) cancelWaitFacingPicker(state)
  const unit = getUnitByUid(battle, battle.activeUnitUid)
  if (!unit || unit.team !== 'ally' || unit.acted || unit.stunTurns > 0) return false

  battle.selectedUnitUid = unit.uid
  battle.armedTacticUid = null
  battle.pendingAction = null
  if (skillIndex === null || battle.armedSkillIndex === skillIndex) {
    battle.armedSkillIndex = null
    refreshHighlights(battle, state.campaign)
    return true
  }

  const skill = getHeroSkill(unit, skillIndex)
  if (!skill || unit.cooldowns[skillIndex] > 0) return false
  if (skill.target === 'self') {
    executeHeroSkill(state, unit, skillIndex, unit.col, unit.row)
    advanceTurnIfActiveHeroDowned(state)
    battle.armedSkillIndex = null
    refreshHighlights(battle, state.campaign)
    return true
  }
  battle.armedSkillIndex = skillIndex
  refreshHighlights(battle, state.campaign)
  state.sounds.push({ kind: 'card', pitch: 1.25 })
  return true
}

export function armTacticCard(state: GameState, tacticUid: string | null): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return false
  if (battle.autoBattle) battle.autoBattle = false
  if (battle.facingPicker) cancelWaitFacingPicker(state)
  battle.pendingAction = null
  if (tacticUid === null || battle.armedTacticUid === tacticUid) {
    battle.armedTacticUid = null
    refreshHighlights(battle, state.campaign)
    return true
  }
  if (battle.tacticPlayedThisTurn) return false
  const owned = getTacticByUid(state.campaign, tacticUid)
  if (!owned) return false
  const spec = TACTIC_BY_ID[owned.tacticId]
  if (!spec || battle.ap < spec.cost) return false

  // All-allies blessing fires immediately upon clicking the card!
  if (spec.pattern === 'all_allies') {
    battle.armedTacticUid = tacticUid
    refreshHighlights(battle, state.campaign)
    const first = battle.targetTiles[0]
    if (first) {
      const fired = executeTacticCard(state, tacticUid, first.col, first.row)
      if (fired) {
        advanceTurnIfActiveHeroDowned(state)
        refreshHighlights(battle, state.campaign)
      }
      return fired
    }
    return false
  }

  battle.armedSkillIndex = null
  battle.armedTacticUid = tacticUid
  refreshHighlights(battle, state.campaign)
  state.sounds.push({ kind: 'card', pitch: 1.18 })
  return true
}

export function selectTile(state: GameState, col: number, row: number): boolean {
  const battle = state.battle
  if (!battle || !isCellInBounds(col, row, battle.cols, battle.rows)) return false

  // Pre-Battle Deployment Phase: select ally, move to open blue deploy tile, or swap with another ally!
  if (battle.phase === 'deploy') {
    const clicked = unitAt(battle, col, row)
    const selected = getUnitByUid(battle, battle.selectedUnitUid)
    const selectedAlly = selected && selected.team === 'ally' ? selected : null

    if (isDeployTile(battle, col, row)) {
      if (selectedAlly) {
        if (clicked && clicked.uid === selectedAlly.uid) {
          battle.selectedUnitUid = null
          state.sounds.push({ kind: 'card', pitch: 0.95 })
          return true
        }
        if (clicked && clicked.team === 'ally') {
          const swapped = swapDeployUnit(state, selectedAlly.uid, clicked.uid)
          if (swapped) battle.selectedUnitUid = null
          return swapped
        }
        if (!clicked) {
          return moveDeployUnit(state, selectedAlly.uid, col, row)
        }
      }
      if (clicked && clicked.team === 'ally') {
        battle.selectedUnitUid = clicked.uid
        state.sounds.push({ kind: 'card', pitch: 1.15 })
        return true
      }
      return false
    }

    // Allow inspecting visible enemies on the board during deployment without allowing placement outside deployTiles
    if (clicked && clicked.team === 'enemy' && !isEnemyShrouded(battle, clicked)) {
      battle.selectedUnitUid = clicked.uid
      state.sounds.push({ kind: 'card', pitch: 1.05 })
      return true
    }
    return false
  }

  if (battle.phase !== 'player') {
    if (battle.phase === 'enemy' && battle.autoBattle) {
      battle.autoBattle = false
    }
    return false
  }
  if (battle.autoBattle) battle.autoBattle = false
  if (battle.facingPicker) return false

  // Wait if a unit is currently mid-stride along a path
  if (battle.units.some(u => u.path.length > 0)) return false

  // 1. Tactic Card armed?
  if (battle.armedTacticUid) {
    if (executeTacticCard(state, battle.armedTacticUid, col, row)) {
      advanceTurnIfActiveHeroDowned(state)
      refreshHighlights(battle, state.campaign)
      return true
    }
    battle.armedTacticUid = null
    refreshHighlights(battle, state.campaign)
    return false
  }

  const active = getUnitByUid(battle, battle.activeUnitUid)

  // 2. Hero Skill armed?
  if (active && battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0) {
    const valid = battle.targetTiles.some(t => t.col === col && t.row === row)
    if (valid) {
      executeHeroSkill(state, active, battle.armedSkillIndex, col, row)
      advanceTurnIfActiveHeroDowned(state)
      battle.armedSkillIndex = null
      refreshHighlights(battle, state.campaign)
      return true
    }
    const moveSkill = !active.moved
      ? battle.moveAttackTiles.find(t => t.col === col && t.row === row)
      : undefined
    if (moveSkill) {
      const path = findGridPath(battle, active, moveSkill.fromCol, moveSkill.fromRow)
      if (path.length > 0) {
        active.path = path
        active.moveProgress = 0
        active.moved = true
        active.animState = 'run'
        battle.selectedUnitUid = active.uid
        battle.moveUndo = null
        battle.oaTriggeredUids = []
        battle.pendingAction = { col, row, skillIndex: battle.armedSkillIndex }
        battle.moveTiles = []
        battle.targetTiles = []
        battle.moveAttackTiles = []
        state.sounds.push({ kind: 'step' })
        return true
      }
    }
    battle.armedSkillIndex = null
    refreshHighlights(battle, state.campaign)
  }

  // 3. Click on a highlighted target enemy or intact destructible cover -> Basic Attack or Move+Attack by active hero!
  const clickedUnit = unitAt(battle, col, row)
  const clickedBarricade = !clickedUnit && isDestructibleCover(battle.cells[row][col])
  if (active && ((clickedUnit && clickedUnit.team === 'enemy') || clickedBarricade)) {
    const inRange = battle.targetTiles.some(t => t.col === col && t.row === row)
    if (inRange) {
      if (clickedUnit) {
        executeBasicAttack(state, active, clickedUnit)
        advanceTurnIfActiveHeroDowned(state)
      } else {
        executeBasicAttackOnBarricade(state, active, col, row)
      }
      refreshHighlights(battle, state.campaign)
      return true
    }
    const moveStrike = !active.moved && !active.acted
      ? battle.moveAttackTiles.find(t => t.col === col && t.row === row)
      : undefined
    if (moveStrike) {
      const path = findGridPath(battle, active, moveStrike.fromCol, moveStrike.fromRow)
      if (path.length > 0) {
        active.path = path
        active.moveProgress = 0
        active.moved = true
        active.animState = 'run'
        battle.selectedUnitUid = active.uid
        battle.moveUndo = null
        battle.oaTriggeredUids = []
        battle.pendingAction = { col, row, skillIndex: null }
        battle.moveTiles = []
        battle.targetTiles = []
        battle.moveAttackTiles = []
        state.sounds.push({ kind: 'step' })
        return true
      }
    }
  }

  // 4. Click on a blue reachable move tile -> move active hero along grid path!
  if (active && !active.moved) {
    const canMove = battle.moveTiles.some(t => t.col === col && t.row === row)
    if (canMove) {
      const path = findGridPath(battle, active, col, row)
      if (path.length > 0) {
        battle.moveUndo = {
          uid: active.uid,
          col: active.col,
          row: active.row,
          x: active.x,
          y: active.y,
          z: active.z,
          facing: active.facing,
          yaw: active.yaw
        }
        active.path = path
        active.moveProgress = 0
        active.moved = true
        active.animState = 'run'
        battle.selectedUnitUid = active.uid
        battle.oaTriggeredUids = []
        battle.pendingAction = null
        battle.moveTiles = []
        battle.targetTiles = []
        battle.moveAttackTiles = []
        state.sounds.push({ kind: 'step' })
        return true
      }
    }
  }

  // 5. Click any visible unit to inspect them on the HUD without losing the active hero's turn
  if (clickedUnit && !isEnemyShrouded(battle, clickedUnit)) {
    return selectHeroByUid(state, clickedUnit.uid)
  }

  return false
}

/** Lock out Undo Move (e.g., when a trap/reveal/shrine or irreversible combat action occurs). */
export function lockMoveUndo(battle: BattleState | null | undefined): void {
  if (battle) battle.moveUndo = null
}

/** True when the active player hero has moved this turn and can still snap back cleanly. */
export function canUndoMove(battle: BattleState | null | undefined): boolean {
  if (!battle || battle.phase !== 'player') return false
  const undo = battle.moveUndo
  if (!undo || battle.pendingAction !== null) return false
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!active || active.team !== 'ally' || !active.alive) return false
  if (active.uid !== undo.uid || !active.moved || active.acted) return false
  const occ = unitOrDownedAt(battle, undo.col, undo.row)
  if (occ && occ.uid !== active.uid) return false
  const standingCell = battle.cells[active.row]?.[active.col]
  if (
    (active.col !== undo.col || active.row !== undo.row) &&
    standingCell &&
    (
      standingCell.terrain === 'shrine' ||
      (standingCell.terrain === 'lava_geyser' && standingCell.geyserActive) ||
      (standingCell.terrain === 'cursed_altar' && standingCell.altarUsed)
    )
  ) {
    return false
  }
  return true
}

/**
 * Snap the active hero back to their turn-start tile & facing, refunding movement and
 * recomputing full moveTiles & targetTiles while clearing any pending walk animation.
 */
export function undoMove(state: GameState): boolean {
  const battle = state.battle
  if (!battle || !canUndoMove(battle)) return false
  if (battle.autoBattle) battle.autoBattle = false
  const undo = battle.moveUndo
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (!undo || !active) return false

  active.col = undo.col
  active.row = undo.row
  active.x = undo.x
  active.y = undo.y
  active.z = undo.z
  active.facing = undo.facing
  active.yaw = undo.yaw
  active.path = []
  active.moveProgress = 0
  active.moved = false
  active.animState = 'idle'
  active.animTimer = 0
  active.lungeX = 0
  active.lungeZ = 0

  battle.moveUndo = null
  battle.oaTriggeredUids = []
  battle.facingPicker = null
  battle.pendingAction = null
  battle.armedSkillIndex = null
  battle.armedTacticUid = null
  battle.selectedUnitUid = active.uid
  refreshHighlights(battle, state.campaign)
  state.sounds.push({ kind: 'card', pitch: 0.92 })
  return true
}

/** Apply round-boundary frontier biome hazards (Sandstorm Gusts, Lightning Conduits, Astral Rift Pulses). */
function applyRoundBoundaryFrontierHazards(state: GameState): void {
  const battle = state.battle
  if (!battle || isBattleEnded(battle)) return
  if (!isFrontierBiome(battle.biome)) return

  const evalResult = evaluateFrontierRoundHazard(battle, battle.objective.roundsElapsed)
  if (!evalResult.triggered || evalResult.strikes.length === 0) return

  battle.bannerText = evalResult.bannerText
  battle.bannerTimer = 1.45
  battle.shake = Math.max(battle.shake, 0.24)
  state.sounds.push({ kind: evalResult.kind === 'lightning_conduit' ? 'magic' : 'hit', pitch: 0.92 })

  for (const strike of evalResult.strikes) {
    const target = getUnitByUid(battle, strike.unitUid)
    if (!target || !target.alive) continue
    const cell = battle.cells[target.row]?.[target.col]
    const [cx, cy, cz] = gridToWorld(target.col, target.row, cell?.elevation ?? target.y, battle.cols, battle.rows)
    state.vfx.push({ kind: 'burst', style: strike.vfxStyle, at: [cx, cy + 0.55, cz], radius: 0.78 })
    addFloat(battle, target.x, target.y + 0.52, target.z, strike.label, '#ffd166')
    applyDamageDetailed(state, null, target, strike.damage, 1, false, false, {
      skillName: evalResult.label
    })
    if (target.alive && strike.status) {
      applyStatus(battle, target, strike.status)
    }
  }
  checkBattleOutcome(state)
}

/** Advance the full-squad round counter; increments roundsElapsed once all living allies have completed a turn. */
function advanceAllyRoundCounter(state: GameState): void {
  const battle = state.battle
  if (!battle || isBattleEnded(battle)) return
  battle.allyTurnsInRound = (battle.allyTurnsInRound ?? 0) + 1
  const livingAllies = Math.max(1, battle.units.filter(u => u.alive && u.team === 'ally').length)
  if (battle.allyTurnsInRound >= livingAllies) {
    battle.allyTurnsInRound = 0
    battle.objective.roundsElapsed += 1
    applyRoundBoundaryMutators(state)
  }
}

/** Apply round-boundary stage mechanics, frontier hazards & tactical mutator effects. */
function applyRoundBoundaryMutators(state: GameState): void {
  const battle = state.battle
  if (!battle || isBattleEnded(battle)) return
  applyAct1StageRoundBoundary(state)
  checkBattleOutcome(state)
  if (isBattleEnded(battle)) return
  applyRoundBoundaryFrontierHazards(state)
  if (isBattleEnded(battle) || battle.mutators.length === 0) return

  if (hasMutator(battle, 'arcane_surge')) {
    for (const u of battle.units) {
      if (!u.alive || u.team !== 'enemy') continue
      for (let i = 0; i < 3; i++) {
        if (u.cooldowns[i] > 0) {
          u.cooldowns[i] = Math.max(0, u.cooldowns[i] - ARCANE_SURGE_EXTRA_CD_TICK)
        }
      }
    }
  }

  if (hasMutator(battle, 'venom_mist')) {
    for (const u of battle.units) {
      if (!u.alive) continue
      const cell = battle.cells[u.row]?.[u.col]
      if (cell && cell.terrain === 'shrine') continue
      applyStatus(battle, u, 'poison', VENOM_MIST_POISON_STACKS)
    }
  }
}

function advanceToNextUnitTurn(state: GameState, initial = false): void {
  const battle = state.battle
  if (!battle || isBattleEnded(battle)) return

  let guard = 0
  while (guard++ < 400) {
    checkBattleOutcome(state)
    if (isBattleEnded(battle)) return

    const clockUnits = battle.units.filter(u => u.alive || isUnitDowned(u))
    if (!clockUnits.some(u => u.alive)) return

    // Classic FFT KO countdown: whenever a downed hero's CT reaches 100, tick 3 -> 2 -> 1 -> 0 (fade out)
    const readyDowned = clockUnits.find(u => isUnitDowned(u) && u.ct >= 100)
    if (readyDowned) {
      readyDowned.ct = Math.max(0, readyDowned.ct - 100)
      readyDowned.koCountdown = Math.max(0, readyDowned.koCountdown - 1)
      if (readyDowned.koCountdown > 0) {
        addFloat(
          battle,
          readyDowned.x,
          readyDowned.y + 0.35,
          readyDowned.z,
          `KO IN ${readyDowned.koCountdown}...`,
          readyDowned.koCountdown === 1 ? '#ff5768' : '#ff9f43'
        )
        appendCombatLog(
          battle,
          'ko',
          formatKoLog({ unitName: readyDowned.name, kind: 'countdown', countdown: readyDowned.koCountdown })
        )
      } else {
        readyDowned.downed = false
        battle.heroKoCount += 1
        battle.anyHeroFallen = true
        addFloat(battle, readyDowned.x, readyDowned.y + 0.35, readyDowned.z, 'FALLEN!', '#ff5768')
        appendCombatLog(battle, 'ko', formatKoLog({ unitName: readyDowned.name, kind: 'fallen' }))
        state.sounds.push({ kind: 'ko', pitch: 0.78 })
        state.vfx.push({ kind: 'ko', at: [readyDowned.x, readyDowned.y + 0.6, readyDowned.z], isBoss: false, downed: false })
      }
      continue
    }

    let next: BattleUnit | null = null
    for (const u of clockUnits) {
      if (!u.alive || u.ct < 100) continue
      if (!next) { next = u; continue }
      const uSpd = effectiveSpeed(u)
      const nSpd = effectiveSpeed(next)
      if (u.ct > next.ct) next = u
      else if (u.ct === next.ct && uSpd > nSpd) next = u
      else if (u.ct === next.ct && uSpd === nSpd && u.team === 'ally' && next.team === 'enemy') next = u
    }

    if (!next) {
      for (const u of clockUnits) u.ct += effectiveSpeed(u)
      continue
    }

    battle.turn += 1
    syncLavaGeysers(battle)
    battle.activeUnitUid = next.uid
    battle.selectedUnitUid = next.uid
    battle.armedSkillIndex = null
    battle.armedTacticUid = null
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.pendingAction = null
    battle.facingPicker = null
    next.moved = false
    next.acted = false
    next.counterUsedThisCycle = false
    next.pincerUsedThisCycle = false
    next.bondFollowUpUsedThisCycle = false
    next.conduitUsedThisTurn = false
    next.momentumUsedThisTurn = false
    if ((next.stunImmuneTurns ?? 0) > 0) {
      next.stunImmuneTurns = Math.max(0, (next.stunImmuneTurns ?? 0) - 1)
    }

    // Start-of-unit-turn ticks (cooldowns, burn, poison, active lava geyser, slow, haste, empower, taunt, shrine heal)
    const cdTick = next.team === 'ally' ? cooldownTickStep(battle) : 1
    for (let i = 0; i < 3; i++) {
      if (next.cooldowns[i] > 0) next.cooldowns[i] = Math.max(0, next.cooldowns[i] - cdTick)
    }
    const hadBurnAtTurnStart = next.burnTurns > 0
    const hadPoisonAtTurnStart = next.poisonStacks > 0
    if (next.burnTurns > 0) {
      next.burnTurns -= 1
      const burnRes = applyDamageDetailed(state, null, next, 8, 1, false, false, { suppressLog: true })
      appendCombatLog(
        battle,
        'status',
        formatStatusLog({
          targetName: next.name,
          status: 'burn',
          phase: 'tick',
          damage: burnRes.hpDamage,
          absorbed: burnRes.absorbed
        })
      )
      if (!next.alive) {
        checkBattleOutcome(state)
        continue
      }
    }
    if (next.poisonStacks > 0) {
      const poisonDmg = computePoisonDamage(next)
      next.poisonStacks = Math.max(0, next.poisonStacks - 1)
      applyPoisonTick(state, next, poisonDmg)
      if (!next.alive) {
        checkBattleOutcome(state)
        continue
      }
    }
    const startCell = battle.cells[next.row][next.col]
    if (startCell.terrain === 'lava_geyser' && startCell.geyserActive) {
      applyLavaGeyserHazard(state, next, startCell)
      if (!next.alive) {
        continue
      }
    }
    if (next.team === 'enemy' && next.alive) {
      const regen = evaluateTurnStartRegeneration({
        alive: next.alive,
        enemyId: next.enemyId,
        hp: next.hp,
        maxHp: next.maxHp,
        burnTurns: hadBurnAtTurnStart ? 1 : 0,
        poisonStacks: hadPoisonAtTurnStart ? 1 : 0
      })
      if (regen.amount > 0) {
        applyHealAndShield(state, next, regen.amount, 0, next, { sourceLabel: 'Regeneration' })
        addFloat(battle, next.x, next.y + 0.45, next.z, `REGEN +${regen.amount}`, '#62f58e')
      } else if (regen.suppressedBy !== 'none' && next.hp < next.maxHp) {
        addFloat(battle, next.x, next.y + 0.45, next.z, 'REGEN BLOCKED', '#ff8e47')
        appendCombatLog(
          battle,
          'status',
          `${next.name}'s Regeneration blocked by ${regen.suppressedBy === 'burn' ? 'Burn' : 'Poison'}`,
          { accentHex: '#ff8e47' }
        )
      }
    }
    if (next.slowTurns > 0) next.slowTurns -= 1
    if (next.hasteTurns > 0) next.hasteTurns -= 1
    if (next.empowerTurns > 0) next.empowerTurns -= 1
    if (next.tauntTurns > 0) next.tauntTurns -= 1
    if (next.team === 'ally' && startCell.terrain === 'shrine' && next.hp < next.maxHp) {
      const hpBefore = next.hp
      applyHealAndShield(state, next, 14, 0, null, { suppressLog: true })
      const gained = Math.max(0, next.hp - hpBefore)
      appendCombatLog(
        battle,
        'hazard',
        formatHazardLog({ kind: 'shrine', targetName: next.name, healAmount: gained > 0 ? gained : 14 }),
        { accentHex: '#5ef29b' }
      )
    }
    const turnStartGear = computeTurnStartGearEffects(next)
    if (turnStartGear.hpRegen > 0 || turnStartGear.shieldGain > 0) {
      applyHealAndShield(state, next, turnStartGear.hpRegen, turnStartGear.shieldGain, null, { sourceLabel: 'Gear' })
    }
    const blessingRegen = computeEndlessTurnStartRegen(battle.endlessBlessings, next)
    if (blessingRegen > 0) {
      applyHealAndShield(state, next, blessingRegen, 0, null, { sourceLabel: 'Battle Mender' })
    }

    if (next.stunTurns > 0) {
      next.stunTurns -= 1
      if (next.stunTurns === 0) {
        next.stunImmuneTurns = next.isBoss ? 2 : 1
      }
      next.ct = Math.max(0, next.ct - 100)
      if (next.team === 'ally') {
        advanceAllyRoundCounter(state)
      } else if (next.isBoss) {
        interruptBossTelegraphsOnStun(state, next)
      }
      addFloat(battle, next.x, next.y, next.z, 'STUNNED', '#ffdf59')
      appendCombatLog(battle, 'status', formatStatusLog({ targetName: next.name, status: 'stun', phase: 'stun_skip' }))
      continue
    }

    if (next.team === 'ally') {
      battle.phase = 'player'
      battle.tacticPlayedThisTurn = false
      battle.autoBattleDelay = AUTO_BATTLE_THINK_DELAY
      battle.ap = Math.min(battle.maxAp, battle.ap + 1)
      drawTacticCards(battle, state.campaign, initial ? 3 : Math.min(4, battle.hand.length + 1))
      if (!initial) {
        battle.bannerText = `${next.name.toUpperCase()}'S TURN`
        battle.bannerTimer = 1.05
      }
      state.sounds.push({ kind: 'turn', team: 'ally' })
      refreshHighlights(battle, state.campaign)
      return
    }

    battle.phase = 'enemy'
    battle.moveTiles = []
    battle.targetTiles = []
    battle.moveAttackTiles = []
    battle.pendingAction = null
    battle.enemyDelay = 0.34
    battle.enemyActedThisTurn = false
    battle.bannerText = `${next.name.toUpperCase()} ACTS`
    battle.bannerTimer = 0.95
    battle.turnOrder = computeTurnOrderPreview(battle, 8)
    state.sounds.push({ kind: 'turn', team: 'enemy' })
    return
  }
}

export function endPlayerTurn(state: GameState): void {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return
  battle.moveUndo = null
  battle.pendingAction = null
  battle.facingPicker = null
  const active = getUnitByUid(battle, battle.activeUnitUid)
  if (active) {
    // Classic Tactics CT Wait Bonus: waiting or only moving recovers CT faster (moderated to prevent Wait-spam)
    const ctCost = active.moved && active.acted ? 100 : (active.moved || active.acted) ? 90 : 75
    active.ct = Math.max(0, active.ct - ctCost)
    if (ctCost < 100) {
      addFloat(battle, active.x, active.y, active.z, `WAIT +${100 - ctCost} CT`, '#8ce8ff')
    }
  }
  advanceAllyRoundCounter(state)
  advanceToNextUnitTurn(state)
}

/** Set the 1x / 2x battle animation & pacing speed multiplier (persisted on campaign & active battle). */
export function setBattleSpeed(state: GameState, speed: BattleSpeedMultiplier): BattleSpeedMultiplier {
  const normalized = normalizeBattleSpeed(speed)
  state.campaign.battleSpeed = normalized
  if (state.battle) {
    state.battle.battleSpeed = normalized
  }
  return normalized
}

/** Toggle battle animation & pacing speed between 1x and 2x. */
export function toggleBattleSpeed(state: GameState): BattleSpeedMultiplier {
  const current = state.battle
    ? normalizeBattleSpeed(state.battle.battleSpeed)
    : normalizeBattleSpeed(state.campaign.battleSpeed)
  return setBattleSpeed(state, nextBattleSpeed(current))
}

/** Enable or disable tactical Auto-Battle during an active battle (always off during deploy/victory/defeat). */
export function setAutoBattle(state: GameState, enabled: boolean): boolean {
  const battle = state.battle
  if (!battle) return false
  if (!enabled) {
    battle.autoBattle = false
    return false
  }
  if (battle.phase !== 'player' && battle.phase !== 'enemy') {
    battle.autoBattle = false
    return false
  }
  if (battle.facingPicker) cancelWaitFacingPicker(state)
  battle.armedSkillIndex = null
  battle.armedTacticUid = null
  battle.autoBattle = true
  battle.autoBattleDelay = AUTO_BATTLE_THINK_DELAY
  if (battle.phase === 'player') {
    refreshHighlights(battle, state.campaign)
  }
  return true
}

/** Toggle Auto-Battle on/off during active combat. */
export function toggleAutoBattle(state: GameState): boolean {
  const battle = state.battle
  if (!battle) return false
  return setAutoBattle(state, !battle.autoBattle)
}

/** Cleanly stop Auto-Battle (e.g., on manual override, Escape, or Pause). Returns true if it was active. */
export function cancelAutoBattle(state: GameState): boolean {
  const battle = state.battle
  if (!battle || !battle.autoBattle) return false
  battle.autoBattle = false
  return true
}

/**
 * Execute a specific planned tactical action for the active player hero using the exact same
 * combat, movement, skill, tactic, and turn-end facing rules as manual play.
 */
export function executeAutoBattlePlan(state: GameState, plan: AutoBattleActionPlan): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player') return false
  if (battle.units.some(u => u.path.length > 0)) return false

  const actor = getUnitByUid(battle, battle.activeUnitUid)
  if (!actor || !actor.alive || actor.team !== 'ally') return false
  if (plan.actorUid !== actor.uid) return false

  if (plan.kind === 'tactic') {
    if (!plan.tacticUid || plan.targetCol === undefined || plan.targetRow === undefined) return false
    battle.armedSkillIndex = null
    battle.armedTacticUid = plan.tacticUid
    refreshHighlights(battle, state.campaign)
    const fired = executeTacticCard(state, plan.tacticUid, plan.targetCol, plan.targetRow)
    if (fired) {
      advanceTurnIfActiveHeroDowned(state)
      refreshHighlights(battle, state.campaign)
      battle.autoBattleDelay = AUTO_BATTLE_THINK_DELAY
      return true
    }
    battle.armedTacticUid = null
    refreshHighlights(battle, state.campaign)
    return false
  }

  if (plan.kind === 'skill') {
    if (actor.acted || actor.stunTurns > 0) return false
    if (plan.skillIndex === undefined || plan.targetCol === undefined || plan.targetRow === undefined) return false
    if (!battle.cells[plan.targetRow]?.[plan.targetCol]) return false
    const skill = getHeroSkill(actor, plan.skillIndex)
    if (!skill || actor.cooldowns[plan.skillIndex] > 0) return false
    const skillTarget = unitAt(battle, plan.targetCol, plan.targetRow)
    if (skillTarget && skillTarget.team === 'enemy' && isEnemyShrouded(battle, skillTarget)) return false
    executeHeroSkill(state, actor, plan.skillIndex, plan.targetCol, plan.targetRow)
    advanceTurnIfActiveHeroDowned(state)
    battle.armedSkillIndex = null
    if (battle.phase === 'player') {
      refreshHighlights(battle, state.campaign)
    }
    battle.autoBattleDelay = AUTO_BATTLE_POST_ACT_DELAY
    return true
  }

  if (plan.kind === 'attack') {
    if (actor.acted || actor.stunTurns > 0) return false
    if (plan.targetCol === undefined || plan.targetRow === undefined) return false
    const target = unitAt(battle, plan.targetCol, plan.targetRow)
    if (target && target.team === 'enemy' && !isEnemyShrouded(battle, target)) {
      executeBasicAttack(state, actor, target)
      advanceTurnIfActiveHeroDowned(state)
      if (battle.phase === 'player') refreshHighlights(battle, state.campaign)
      battle.autoBattleDelay = AUTO_BATTLE_POST_ACT_DELAY
      return true
    }
    if (!target && isDestructibleCover(battle.cells[plan.targetRow]?.[plan.targetCol])) {
      executeBasicAttackOnBarricade(state, actor, plan.targetCol, plan.targetRow)
      if (battle.phase === 'player') refreshHighlights(battle, state.campaign)
      battle.autoBattleDelay = AUTO_BATTLE_POST_ACT_DELAY
      return true
    }
    return false
  }

  if (plan.kind === 'move_and_skill' || plan.kind === 'move_and_attack') {
    if (actor.moved || actor.acted || actor.stunTurns > 0) return false
    if (!plan.moveTo || plan.targetCol === undefined || plan.targetRow === undefined) return false
    if (plan.kind === 'move_and_skill') {
      if (plan.skillIndex === undefined) return false
      const skill = getHeroSkill(actor, plan.skillIndex)
      if (!skill || actor.cooldowns[plan.skillIndex] > 0) return false
    }
    const path = findGridPath(battle, actor, plan.moveTo.col, plan.moveTo.row)
    if (path.length === 0) return false
    actor.path = path
    actor.moveProgress = 0
    actor.moved = true
    actor.animState = 'run'
    battle.selectedUnitUid = actor.uid
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.pendingAction = {
      col: plan.targetCol,
      row: plan.targetRow,
      skillIndex: plan.kind === 'move_and_skill' && plan.skillIndex !== undefined ? plan.skillIndex : null
    }
    battle.moveTiles = []
    battle.targetTiles = []
    battle.moveAttackTiles = []
    battle.autoBattleDelay = AUTO_BATTLE_POST_ACT_DELAY
    state.sounds.push({ kind: 'step' })
    return true
  }

  if (plan.kind === 'move') {
    if (actor.moved || actor.stunTurns > 0) return false
    if (!plan.moveTo) return false
    const path = findGridPath(battle, actor, plan.moveTo.col, plan.moveTo.row)
    if (path.length === 0) return false
    actor.path = path
    actor.moveProgress = 0
    actor.moved = true
    actor.animState = 'run'
    battle.selectedUnitUid = actor.uid
    battle.moveUndo = null
    battle.oaTriggeredUids = []
    battle.pendingAction = null
    battle.moveTiles = []
    battle.targetTiles = []
    battle.moveAttackTiles = []
    battle.autoBattleDelay = AUTO_BATTLE_POST_ACT_DELAY
    state.sounds.push({ kind: 'step' })
    return true
  }

  if (plan.kind === 'end_turn') {
    // End turn with optimal facing toward the nearest / highest-threat enemy
    if (actor.alive && actor.stunTurns === 0) {
      setUnitFacing(actor, plan.facing ?? chooseBestTurnEndFacing(battle, actor))
    }
    endPlayerTurn(state)
    return true
  }

  return false
}

/**
 * Execute one planned Auto-Battle action for the active player hero using the exact same
 * combat, movement, skill, tactic, and turn-end facing rules as manual play.
 */
export function executeAutoBattleStep(state: GameState): boolean {
  const battle = state.battle
  if (!battle || battle.phase !== 'player' || !battle.autoBattle) return false
  const plan = planAutoBattleAction(state)
  if (!plan) return false
  return executeAutoBattlePlan(state, plan)
}

export function stepGame(state: GameState, dt: number): void {
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0
  state.time += safeDt
  const battle = state.battle
  if (!battle) return

  const speed = normalizeBattleSpeed(battle.battleSpeed)
  const battleDt = scaleBattleDt(safeDt, speed)

  if (battle.bannerTimer > 0) battle.bannerTimer = Math.max(0, battle.bannerTimer - battleDt)
  if (battle.objectiveIntroTimer > 0) battle.objectiveIntroTimer = Math.max(0, battle.objectiveIntroTimer - safeDt)
  if (battle.shake > 0) battle.shake = Math.max(0, battle.shake - battleDt * 1.8)
  stepBattleBanter(battle, safeDt)

  // Floating combat numbers
  for (let i = battle.floatingNumbers.length - 1; i >= 0; i--) {
    const fn = battle.floatingNumbers[i]
    fn.age += battleDt
    fn.y += battleDt * 0.95
    if (fn.age >= fn.duration) battle.floatingNumbers.splice(i, 1)
  }

  // Unit smooth grid movement, lunges, and animation timers
  let anyMoving = false
  for (const u of battle.units) {
    if (!u.alive) continue
    if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - battleDt)
    u.lungeX *= Math.pow(0.001, battleDt)
    u.lungeZ *= Math.pow(0.001, battleDt)

    if (u.path.length > 0) {
      anyMoving = true
      const next = u.path[0]
      const fpSize = getUnitFootprintSize(u)
      const toCell = battle.cells[next.row][next.col]
      const [fx, fy, fz] = computeFootprintWorldCenter(battle, u.col, u.row, fpSize)
      const [tx, ty, tz] = computeFootprintWorldCenter(battle, next.col, next.row, fpSize)
      faceToward(u, tx, tz)

      const settleInterruptedMove = (preferredTile?: GridCoord): void => {
        const stacked = battle.units.some(
          o => o.uid !== u.uid && (o.alive || isUnitDowned(o)) && o.col === u.col && o.row === u.row
        )
        if (stacked) {
          let fallback: GridCoord | null = null
          if (
            preferredTile &&
            isCellInBounds(preferredTile.col, preferredTile.row, battle.cols, battle.rows) &&
            battle.cells[preferredTile.row]?.[preferredTile.col]?.walkable &&
            !unitOrDownedAt(battle, preferredTile.col, preferredTile.row)
          ) {
            fallback = preferredTile
          } else {
            let bestDist = Infinity
            for (let r = 0; r < battle.rows; r++) {
              for (let c = 0; c < battle.cols; c++) {
                if (!battle.cells[r][c].walkable || unitOrDownedAt(battle, c, r)) continue
                const d = manhattan(u.col, u.row, c, r)
                if (d < bestDist) {
                  bestDist = d
                  fallback = { col: c, row: r }
                }
              }
            }
          }
          if (fallback) {
            u.col = fallback.col
            u.row = fallback.row
          }
        }
        const [sx, sy, sz] = computeFootprintWorldCenter(battle, u.col, u.row, fpSize)
        u.x = sx
        u.y = sy
        u.z = sz
        u.moveProgress = 0
        u.animState = 'idle'
        battle.oaTriggeredUids = []
        if (u.uid === battle.activeUnitUid) {
          battle.pendingAction = null
          battle.armedSkillIndex = null
        }
        if (u.team === 'ally' && battle.phase === 'player') {
          refreshHighlights(battle, state.campaign)
        }
      }

      if (battleDt > 0 && u.moveProgress === 0) {
        triggerLeavingZocOpportunityAttacks(state, u, next.col, next.row)
        if (isBattleEnded(battle)) {
          u.path = []
          break
        }
        if (!u.alive) {
          u.path = []
          if (u.uid === battle.activeUnitUid) {
            battle.pendingAction = null
            battle.armedSkillIndex = null
            battle.armedTacticUid = null
            battle.moveUndo = null
            battle.oaTriggeredUids = []
            battle.facingPicker = null
            if (battle.phase === 'player') {
              advanceAllyRoundCounter(state)
            }
            advanceToNextUnitTurn(state)
            break
          }
          continue
        }
        if (u.path.length === 0) {
          settleInterruptedMove(next)
          continue
        }
      }

      u.moveProgress += battleDt * 5.2
      if (u.moveProgress >= 1) {
        const revealedBeforeMove = u.team === 'ally' && hasMutator(battle, 'fog_of_war')
          ? new Set(battle.units.filter(e => e.alive && e.team === 'enemy' && !isEnemyShrouded(battle, e)).map(e => e.uid))
          : null
        u.col = next.col
        u.row = next.row
        u.x = tx
        u.y = ty
        u.z = tz
        if (revealedBeforeMove && battle.moveUndo && battle.moveUndo.uid === u.uid) {
          for (const e of battle.units) {
            if (e.alive && e.team === 'enemy' && !revealedBeforeMove.has(e.uid) && !isEnemyShrouded(battle, e)) {
              battle.moveUndo = null
              break
            }
          }
        }
        u.path.shift()
        u.moveProgress = 0
        const hadMoreStepsBeforeHazard = u.path.length > 0
        const nextAfterHazard = u.path[0]
        triggerStepOnHazard(state, u, toCell)
        if (isBattleEnded(battle)) {
          u.path = []
          break
        }
        if (!u.alive) {
          u.path = []
          if (u.uid === battle.activeUnitUid) {
            battle.pendingAction = null
            battle.armedSkillIndex = null
            battle.armedTacticUid = null
            battle.moveUndo = null
            battle.facingPicker = null
            if (battle.phase === 'player') {
              advanceAllyRoundCounter(state)
            }
            advanceToNextUnitTurn(state)
            break
          }
          continue
        }
        if (hadMoreStepsBeforeHazard && u.path.length === 0) {
          settleInterruptedMove(nextAfterHazard)
          checkTileObjectiveInteractions(state, u)
          if (isBattleEnded(battle)) {
            u.animState = u.team === 'ally' && battle.phase === 'victory' ? 'celebrate' : 'idle'
            break
          }
          continue
        }
        checkTileObjectiveInteractions(state, u)
        if (isBattleEnded(battle)) {
          u.path = []
          u.animState = u.team === 'ally' && battle.phase === 'victory' ? 'celebrate' : 'idle'
          break
        }
        if (u.path.length === 0) {
          battle.oaTriggeredUids = []
          u.animState = 'idle'
          if (u.team === 'ally' && battle.phase === 'player') {
            const pending = battle.pendingAction
            battle.pendingAction = null
            if (pending && u.uid === battle.activeUnitUid && !u.acted) {
              if (pending.skillIndex !== null && pending.skillIndex >= 0) {
                const pendingSkill = getHeroSkill(u, pending.skillIndex)
                if (pendingSkill && u.cooldowns[pending.skillIndex] === 0) {
                  const distToPending = manhattan(u.col, u.row, pending.col, pending.row)
                  const effRange = effectiveAttackRange(battle, u.col, u.row, pending.col, pending.row, pendingSkill.range, u)
                  const minDist = pendingSkill.target === 'ally' || pendingSkill.target === 'self' ? 0 : 1
                  const clearLoS = hasLineOfSight(battle, u.col, u.row, pending.col, pending.row, isIndirectSkill(pendingSkill))
                  if (distToPending >= minDist && distToPending <= effRange && clearLoS) {
                    executeHeroSkill(state, u, pending.skillIndex, pending.col, pending.row)
                    advanceTurnIfActiveHeroDowned(state)
                  }
                }
                battle.armedSkillIndex = null
              } else {
                const target = unitAt(battle, pending.col, pending.row)
                const effRange = effectiveAttackRange(battle, u.col, u.row, pending.col, pending.row, u.range, u)
                const distToPending = manhattan(u.col, u.row, pending.col, pending.row)
                const clearLoS = hasLineOfSight(battle, u.col, u.row, pending.col, pending.row, false)
                if (target && target.team === 'enemy' && distToPending <= effRange && clearLoS) {
                  executeBasicAttack(state, u, target)
                  advanceTurnIfActiveHeroDowned(state)
                } else if (!target && isDestructibleCover(battle.cells[pending.row]?.[pending.col]) && distToPending <= effRange && clearLoS) {
                  executeBasicAttackOnBarricade(state, u, pending.col, pending.row)
                }
              }
            }
            if (battle.phase === 'player') {
              refreshHighlights(battle, state.campaign)
            }
          } else if (u.team === 'enemy' && battle.phase === 'enemy' && !u.acted) {
            const allies = battle.units.filter(a => a.alive && a.team === 'ally')
            const spec = u.enemyId ? ENEMY_SPECS[u.enemyId] : ENEMY_SPECS.goblin
            const { target: chosen } = chooseEnemyTarget(battle, u, allies, spec.ai, true)
            if (chosen) {
              faceToward(u, chosen.x, chosen.z)
              performEnemyAttack(state, u, chosen)
            }
          }
        }
      } else {
        const t = u.moveProgress
        const hop = Math.sin(t * Math.PI) * (0.28 + Math.abs(ty - fy) * 0.35)
        u.x = fx + (tx - fx) * t
        u.z = fz + (tz - fz) * t
        u.y = fy + (ty - fy) * t + hop
      }
    } else if (u.animTimer > 0) {
      u.animTimer = Math.max(0, u.animTimer - battleDt)
      if (u.animTimer === 0 && u.animState !== 'celebrate') {
        u.animState = 'idle'
      }
    }
  }

  // Single active Enemy AI Unit Turn on the Speed/CT timeline
  if (battle.phase === 'enemy' && !anyMoving) {
    battle.enemyDelay -= battleDt
    if (battle.enemyDelay <= 0) {
      const enemy = getUnitByUid(battle, battle.activeUnitUid)
      if (!enemy || !enemy.alive) {
        advanceToNextUnitTurn(state)
      } else if (!battle.enemyActedThisTurn) {
        battle.enemyActedThisTurn = true
        executeEnemyUnitTurn(state, enemy)
        battle.enemyDelay = 0.42
      } else {
        if (enemy.stunTurns === 0) {
          setUnitFacing(enemy, chooseOptimalTurnEndFacing(battle, enemy))
        }
        const enemyCtCost = enemy.acted ? 100 : enemy.moved ? 90 : 80
        enemy.ct = Math.max(0, enemy.ct - enemyCtCost)
        advanceToNextUnitTurn(state)
      }
    }
  }

  // Optional Tactical Auto-Battle Turn Execution for Active Player Hero
  if (battle.phase === 'player' && battle.autoBattle && !anyMoving && !battle.facingPicker) {
    battle.autoBattleDelay -= battleDt
    if (battle.autoBattleDelay <= 0) {
      executeAutoBattleStep(state)
    }
  }
}
