import { cycleGridCursorTarget, resolveGridCursorVisualMode, screenDirToFacing, stepGridCursorScreenDir, syncGridCursorToBattle } from '../grid-cursor.ts'
import type { GridCursorInputMode } from '../grid-cursor.ts'
import { armSkill, armTacticCard, beginWaitFacingPicker, canUndoMove, cancelAutoBattle, cancelWaitFacingPicker, checkDiscoveryTipForBattle, computeCombatForecast, confirmDeployment, confirmWaitFacingPicker, findGridPath, getHeroSkill, getMaxCombatLogScroll, getUnitByUid, previewPathOpportunityAttacks, previewWaitFacing, rotateDeployUnit, selectHeroByUid, selectTile, shouldAutoSaveOnTurnBoundary, toggleAutoBattle, toggleBattleSpeed, undoMove } from '../simulation.ts'
import type { BattleSpeedMultiplier, CombatForecast, FacingDir, PathOpportunityPreview, TurnActionKind } from '../types.ts'
import { saveNow, clearBattleHoverFeedback } from './session-state.ts'
import type { CrownshardSession } from './session-state.ts'

  export function refreshBattleDiscoveryTips(s: CrownshardSession, includeHover = true) {
    if (!s.state.battle) return
    const prev = s.state.battle.activeTipId
    const fc = includeHover ? resolveActiveForecast(s) : null
    const hoveredCell = includeHover ? s.scene.getHoveredCell() : null
    const pathOa = includeHover ? resolveHoveredMoveOa(s, fc) : null
    checkDiscoveryTipForBattle(s.state, { hoveredCell, forecast: fc, pathOa })
    if (s.state.battle.activeTipId !== prev) {
      s.uiDirty = true
      s.hudRev++
    }
  }

  export function showBattleTouchInfo(s: CrownshardSession, msg: string) {
    s.battleTouchInfoText = msg
    s.battleTouchInfoTimer = 3.6
    s.uiDirty = true
    s.hudRev++
  }

  export function resolveActiveForecast(s: CrownshardSession): CombatForecast | null {
    if (s.screen !== 'battle' || !s.state.battle || s.state.battle.facingPicker) {
      s.lockedForecastCell = null
      return null
    }
    if (s.lockedForecastCell) {
      const fc = computeCombatForecast(s.state, s.lockedForecastCell.col, s.lockedForecastCell.row)
      if (fc) return fc
      s.lockedForecastCell = null
    }
    const hov = s.scene.getHoveredCell()
    if (!hov) return null
    return computeCombatForecast(s.state, hov.col, hov.row)
  }

  export function resolveHoveredMoveOa(s: CrownshardSession, activeForecast: CombatForecast | null): PathOpportunityPreview | null {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle || battle.phase !== 'player' || battle.facingPicker) return null
    if (battle.units.some(u => u.path.length > 0)) return null
    if (activeForecast?.opportunityAttacks && activeForecast.opportunityAttacks.triggers.length > 0) {
      return activeForecast.opportunityAttacks
    }
    const active = getUnitByUid(battle, battle.activeUnitUid)
    if (!active || active.team !== 'ally' || !active.alive || active.moved) return null
    const hov = s.scene.getHoveredCell()
    if (!hov || !battle.moveTiles.some(t => t.col === hov.col && t.row === hov.row)) return null
    const path = findGridPath(battle, active, hov.col, hov.row)
    if (path.length === 0) return null
    const preview = previewPathOpportunityAttacks(battle, active, path)
    return preview.triggers.length > 0 ? preview : null
  }

  export function confirmLockedForecast(s: CrownshardSession): boolean {
    if (!s.lockedForecastCell || s.screen !== 'battle' || !s.state.battle) return false
    const { col, row } = s.lockedForecastCell
    s.lockedForecastCell = null
    s.mobileHandOpen = false
    const ok = selectTile(s.state, col, row)
    s.uiDirty = true
    s.hudRev++
    return ok
  }

  export function resolveTurnActionPreviewKind(s: CrownshardSession, activeForecast: CombatForecast | null): TurnActionKind | null {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle || battle.phase !== 'player') return null
    if (battle.units.some(u => u.path.length > 0)) return null
    const active = getUnitByUid(battle, battle.activeUnitUid)
    if (!active || active.team !== 'ally') return null

    if (s.hoveredActionKind) return s.hoveredActionKind
    if (battle.facingPicker) return 'wait'
    if (activeForecast && activeForecast.mode !== 'tactic') {
      return activeForecast.requiresMove || active.moved ? 'move_and_act' : 'act'
    }
    const hov = s.scene.getHoveredCell()
    if (hov && !active.moved && battle.moveTiles.some(t => t.col === hov.col && t.row === hov.row)) {
      return 'move_only'
    }
    return null
  }

  export function confirmDeployAndStart(s: CrownshardSession): boolean {
    s.audio.unlock()
    if (!s.state.battle || s.state.battle.phase !== 'deploy') return false
    if (!confirmDeployment(s.state)) return false
    s.pendingOaMoveCell = null
    s.inspectedTileCell = null
    s.lastBattlePhase = s.state.battle.phase
    s.lastActiveUid = s.state.battle.activeUnitUid
    s.lastBattleTurn = s.state.battle.turn
    syncBattleGridCursor(s, true)
    if (shouldAutoSaveOnTurnBoundary(s.turnSaveTracker, s.state.battle)) {
      saveNow(s)
    }
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function rotateSelectedDeployUnit(s: CrownshardSession): boolean {
    s.audio.unlock()
    if (!s.state.battle || s.state.battle.phase !== 'deploy') return false
    if (!rotateDeployUnit(s.state)) return false
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function commitWaitFacing(s: CrownshardSession, dir?: FacingDir): boolean {
    if (!s.state.battle || s.state.battle.phase !== 'player' || !s.state.battle.facingPicker) return false
    if (!confirmWaitFacingPicker(s.state, dir)) return false
    s.lockedForecastCell = null
    s.mobileHandOpen = false
    clearBattleHoverFeedback(s)
    if (shouldAutoSaveOnTurnBoundary(s.turnSaveTracker, s.state.battle)) saveNow(s)
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function endBattleTurn(s: CrownshardSession) {
    s.audio.unlock()
    if (s.state.battle?.phase === 'player') {
      s.lockedForecastCell = null
      s.pendingOaMoveCell = null
      s.inspectedTileCell = null
      s.mobileHandOpen = false
      if (s.state.battle.facingPicker) {
        commitWaitFacing(s)
      } else if (beginWaitFacingPicker(s.state)) {
        clearBattleHoverFeedback(s)
        s.scene.setGridCursor(null)
        s.scene.setHoveredCell(null)
        s.scene.setForecast(null)
        refreshBattleDiscoveryTips(s, false)
        s.uiDirty = true
        s.hudRev++
      }
    }
  }

  export function performUndoMove(s: CrownshardSession): boolean {
    if (!s.state.battle || !canUndoMove(s.state.battle)) return false
    s.audio.unlock()
    const uid = s.state.battle.activeUnitUid
    if (!undoMove(s.state)) return false
    s.lockedForecastCell = null
    s.pendingOaMoveCell = null
    s.inspectedTileCell = null
    s.mobileHandOpen = false
    const restored = uid ? getUnitByUid(s.state.battle, uid) : undefined
    if (restored) s.scene.snapUnit(restored)
    s.uiDirty = true
    s.hudRev++
    return true
  }

  export function toggleDangerZone(s: CrownshardSession) {
    s.audio.unlock()
    s.dangerZoneOn = !s.dangerZoneOn
    s.scene.setDangerZoneVisible(s.dangerZoneOn)
    s.state.sounds.push({ kind: 'card', pitch: s.dangerZoneOn ? 1.18 : 0.92 })
    s.uiDirty = true
    s.hudRev++
  }

  export function latestBattleLogId(s: CrownshardSession): number {
    const log = s.state.battle?.combatLog
    return log && log.length > 0 ? log[log.length - 1].id : 0
  }

  export function resetCombatLogUi(s: CrownshardSession) {
    const latest = latestBattleLogId(s)
    s.combatLogOpen = false
    s.weatherInspectorOpen = false
    s.combatLogScroll = 0
    s.lastCombatLogId = latest
  }

  export function toggleCombatLog(s: CrownshardSession) {
    s.audio.unlock()
    s.combatLogOpen = !s.combatLogOpen
    if (s.combatLogOpen) s.weatherInspectorOpen = false
    s.combatLogScroll = 0
    s.state.sounds.push({ kind: 'card', pitch: s.combatLogOpen ? 1.15 : 0.95 })
    s.uiDirty = true
    s.hudRev++
  }

  export function scrollCombatLog(s: CrownshardSession, delta: number, visibleRows: number) {
    const total = s.state.battle?.combatLog.length ?? 0
    const maxScroll = getMaxCombatLogScroll(total, visibleRows)
    const next = Math.max(0, Math.min(maxScroll, s.combatLogScroll + delta))
    if (next === s.combatLogScroll) return
    s.combatLogScroll = next
    s.uiDirty = true
    s.hudRev++
  }

  export function handleToggleBattleSpeed(s: CrownshardSession): BattleSpeedMultiplier {
    s.audio.unlock()
    const next = toggleBattleSpeed(s.state)
    s.state.sounds.push({ kind: 'card', pitch: next === 2 ? 1.28 : 0.96 })
    saveNow(s)
    s.uiDirty = true
    s.hudRev++
    return next
  }

  export function handleToggleAutoBattle(s: CrownshardSession): boolean {
    s.audio.unlock()
    const next = toggleAutoBattle(s.state)
    if (next) {
      s.lockedForecastCell = null
      s.pendingOaMoveCell = null
      s.inspectedTileCell = null
      s.mobileHandOpen = false
      clearBattleHoverFeedback(s)
      s.scene.setForecast(null)
    }
    s.state.sounds.push({ kind: 'card', pitch: next ? 1.24 : 0.88 })
    s.uiDirty = true
    s.hudRev++
    return next
  }

  export function syncBattleGridCursor(s: CrownshardSession, snapToAnchor = false) {
    const battle = s.state.battle
    if (!battle) {
      s.scene.setGridCursor(null)
      return
    }
    syncGridCursorToBattle(s.gridCursor, battle, snapToAnchor)
    if (s.gridCursor.active && !battle.facingPicker && (battle.phase === 'player' || battle.phase === 'deploy')) {
      s.scene.setHoveredCell({ col: s.gridCursor.col, row: s.gridCursor.row })
      s.scene.setGridCursor({
        col: s.gridCursor.col,
        row: s.gridCursor.row,
        active: true,
        mode: resolveGridCursorVisualMode(battle, s.gridCursor.col, s.gridCursor.row)
      })
    } else {
      s.scene.setGridCursor(null)
    }
  }

  export function deactivateGridCursor(s: CrownshardSession) {
    if (!s.gridCursor.active && s.gridCursor.inputMode === 'pointer') return
    s.gridCursor.active = false
    s.gridCursor.inputMode = 'pointer'
    s.scene.setGridCursor(null)
  }

  export function confirmBoardTile(s: CrownshardSession, col: number, row: number): boolean {
    if (s.screen !== 'battle' || !s.state.battle) return false
    const autoWasOn = s.state.battle.autoBattle
    s.lockedForecastCell = null
    s.mobileHandOpen = false
    const tileChanged = selectTile(s.state, col, row)
    if (tileChanged) refreshBattleDiscoveryTips(s, false)
    if (tileChanged || autoWasOn !== s.state.battle.autoBattle) {
      s.uiDirty = true
      s.hudRev++
    }
    syncBattleGridCursor(s, false)
    return tileChanged
  }

  export function moveBattleGridCursor(s: CrownshardSession, dx: -1 | 0 | 1, dy: -1 | 0 | 1, mode: GridCursorInputMode) {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle) return
    if (battle.facingPicker && battle.phase === 'player') {
      const dir = screenDirToFacing(dx, dy, s.scene.getCameraYawActual())
      if (previewWaitFacing(s.state, dir)) {
        s.uiDirty = true
        s.hudRev++
      }
      return
    }
    s.gridCursor.inputMode = mode
    if (!s.gridCursor.active) {
      syncGridCursorToBattle(s.gridCursor, battle, s.gridCursor.col < 0 || s.gridCursor.row < 0)
      s.gridCursor.active = true
    }
    stepGridCursorScreenDir(s.gridCursor, dx, dy, battle.cols, battle.rows, s.scene.getCameraYawActual())
    s.scene.setHoveredCell({ col: s.gridCursor.col, row: s.gridCursor.row })
    s.scene.setGridCursor({
      col: s.gridCursor.col,
      row: s.gridCursor.row,
      active: true,
      mode: resolveGridCursorVisualMode(battle, s.gridCursor.col, s.gridCursor.row)
    })
    refreshBattleDiscoveryTips(s, true)
    s.uiDirty = true
    s.hudRev++
  }

  export function cycleBattleGridCursor(s: CrownshardSession, direction: 1 | -1, mode: GridCursorInputMode): boolean {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle || battle.facingPicker) return false
    s.gridCursor.inputMode = mode
    const cycled = cycleGridCursorTarget(s.gridCursor, battle, direction)
    if (cycled) {
      s.scene.setHoveredCell({ col: s.gridCursor.col, row: s.gridCursor.row })
      s.scene.setGridCursor({
        col: s.gridCursor.col,
        row: s.gridCursor.row,
        active: true,
        mode: resolveGridCursorVisualMode(battle, s.gridCursor.col, s.gridCursor.row)
      })
      refreshBattleDiscoveryTips(s, true)
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (battle.activeUnitUid) {
      selectHeroByUid(s.state, battle.activeUnitUid)
      s.uiDirty = true
      s.hudRev++
    }
    return false
  }

  export function snapCursorBackToAnchor(s: CrownshardSession): boolean {
    const battle = s.state.battle
    if (!battle || !s.gridCursor.active) return false
    const prevCol = s.gridCursor.col
    const prevRow = s.gridCursor.row
    syncGridCursorToBattle(s.gridCursor, battle, true)
    if (s.gridCursor.col !== prevCol || s.gridCursor.row !== prevRow) {
      s.scene.setHoveredCell({ col: s.gridCursor.col, row: s.gridCursor.row })
      s.scene.setGridCursor({
        col: s.gridCursor.col,
        row: s.gridCursor.row,
        active: true,
        mode: resolveGridCursorVisualMode(battle, s.gridCursor.col, s.gridCursor.row)
      })
      refreshBattleDiscoveryTips(s, true)
      s.uiDirty = true
      s.hudRev++
      return true
    }
    return false
  }

  export function handleBattleCancelAction(s: CrownshardSession, allowPause = true, onPause?: () => void): boolean {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle) return false
    if (s.focusMode) {
      s.focusMode = false
      s.state.sounds.push({ kind: 'card', pitch: 0.94 })
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (s.pendingOaMoveCell || s.inspectedTileCell) {
      s.pendingOaMoveCell = null
      s.inspectedTileCell = null
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (cancelAutoBattle(s.state)) {
      s.state.sounds.push({ kind: 'card', pitch: 0.88 })
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (battle.facingPicker) {
      if (cancelWaitFacingPicker(s.state)) {
        syncBattleGridCursor(s, false)
        s.uiDirty = true
        s.hudRev++
      }
      return true
    }
    if (s.lockedForecastCell || s.mobileHandOpen || s.combatLogOpen || s.weatherInspectorOpen) {
      s.lockedForecastCell = null
      s.mobileHandOpen = false
      s.combatLogOpen = false
      s.weatherInspectorOpen = false
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (battle.armedSkillIndex !== null || battle.armedTacticUid) {
      armSkill(s.state, null)
      armTacticCard(s.state, null)
      syncBattleGridCursor(s, false)
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (battle.phase === 'deploy' && battle.selectedUnitUid) {
      battle.selectedUnitUid = null
      s.state.sounds.push({ kind: 'card', pitch: 0.92 })
      s.uiDirty = true
      s.hudRev++
      return true
    }
    if (snapCursorBackToAnchor(s)) {
      return true
    }
    if (allowPause && onPause) {
      onPause()
      return true
    }
    return false
  }

  export function cycleActiveHeroSkill(s: CrownshardSession): boolean {
    const battle = s.state.battle
    if (!battle || battle.phase !== 'player') return false
    const active = getUnitByUid(battle, battle.activeUnitUid)
    if (!active || active.team !== 'ally' || active.acted || active.stunTurns > 0) return false
    const readySkills: number[] = []
    for (let i = 0; i < 3; i++) {
      const sk = getHeroSkill(active, i)
      if (sk && active.cooldowns[i] <= 0 && sk.target !== 'self') {
        readySkills.push(i)
      }
    }
    if (readySkills.length === 0) {
      if (battle.armedSkillIndex !== null) {
        armSkill(s.state, null)
        syncBattleGridCursor(s, false)
        s.uiDirty = true
        s.hudRev++
        return true
      }
      return false
    }
    const curIdx = battle.armedSkillIndex !== null ? readySkills.indexOf(battle.armedSkillIndex) : -1
    const nextSkill = curIdx === -1
      ? readySkills[0]
      : curIdx + 1 < readySkills.length
        ? readySkills[curIdx + 1]
        : null
    const ok = armSkill(s.state, nextSkill)
    if (ok) {
      syncBattleGridCursor(s, false)
      s.uiDirty = true
      s.hudRev++
    }
    return ok
  }
