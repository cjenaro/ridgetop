import { isTestingPaused } from 'ridgetop/testing'
import { pollGamepadActions, stepGridCursorScreenDir, syncGridCursorToBattle } from '../grid-cursor.ts'
import type { GamepadSnapshot } from '../grid-cursor.ts'
import { focusDioramaOnStage, panDioramaCamera, rotateDioramaCamera, zoomDioramaCamera } from '../world-map-3d.ts'
import { armSkill, armTacticCard, beginWaitFacingPicker, cancelAutoBattle, cancelWaitFacingPicker, computeCombatForecast, findGridPath, getUnitByUid, isStageUnlocked, previewPathOpportunityAttacks, previewWaitFacing, selectTile } from '../simulation.ts'
import { FACING_DIRS } from '../types.ts'
import type { TurnActionKind } from '../types.ts'
import { wrapAngleDelta, isEditableEventTarget, advanceGuidedTutorial, retreatGuidedTutorial, getVisibleTutorialScreen, chooseArenaTutorialPlay, chooseArenaTutorialSkip, togglePauseScreen, setScreen, launchBattle, advanceAfterVictory, retryAfterDefeat, openStory, refreshBattleDiscoveryTips, clearBattleHoverFeedback, clearArmoryHover, openCodex, closeCodex, createArenaHost, createArenaCampaignHost } from './session.ts'
import type { CrownshardSession, PinchState } from './session.ts'
import { ARENA_CAMPAIGN_STAGES } from '../arena-campaign.ts'
import { ARENA_USABLE_CARDS, getArenaUnit } from '../arena-sim.ts'
import { cancelArenaSelection, handleArenaBoardTap, handleArenaKeyDown, setArenaHoveredCell, showArenaLockedControlToast } from './arena-controller.ts'
import { selectStage } from './arena-campaign-controller.ts'

const ARENA_CAMPAIGN_STAGE_IDS: readonly string[] = ARENA_CAMPAIGN_STAGES.map((stage) => stage.stageId)

function isArenaWorldMap(s: CrownshardSession): boolean {
  return s.screen === 'arena_map' && s.arenaCampaign?.mapMode === 'campaign'
}

const ARENA_LOCK_CHECK_IDS: readonly string[] = [
  'arena-move-btn',
  'arena-skill-0',
  'arena-skill-1',
  ...ARENA_USABLE_CARDS.map((card) => `arena-card-${card.id}`)
]
import { moveBattleGridCursor, commitWaitFacing, confirmBoardTile, handleBattleCancelAction, rotateSelectedDeployUnit, cycleActiveHeroSkill, confirmDeployAndStart, endBattleTurn, cycleBattleGridCursor, resolveActiveForecast, deactivateGridCursor, confirmLockedForecast, handleToggleBattleSpeed, handleToggleAutoBattle, syncBattleGridCursor, performUndoMove, snapCursorBackToAnchor, toggleDangerZone, toggleCombatLog } from './battle-controller.ts'
import { getSelectedStage, triggerWorldDeployFlyIn, readWorldMapPinch, finishWorldDeployFlyInNow, dismissWorldMapInspector, cancelWorldDeployFlyIn, resetWorldMapOverview } from './world-map-controller.ts'

  export function readPrimaryGamepadSnapshot(_s: CrownshardSession): GamepadSnapshot | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null
    let pads: (Gamepad | null)[] | null = null
    try {
      pads = navigator.getGamepads()
    } catch {
      return null
    }
    if (!pads) return null
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i]
      if (!p || !p.connected) continue
      const axes: number[] = []
      for (let a = 0; a < p.axes.length; a++) axes.push(p.axes[a] ?? 0)
      const buttons: boolean[] = []
      for (let b = 0; b < p.buttons.length; b++) {
        const btn = p.buttons[b]
        buttons.push(Boolean(btn && (btn.pressed || btn.value > 0.5)))
      }
      return { axes, buttons }
    }
    return null
  }

  export function dispatchGamepadActions(s: CrownshardSession, dt: number) {
    if (isTestingPaused()) return
    const actions = pollGamepadActions(s.gamepadTracker, readPrimaryGamepadSnapshot(s), dt)
    if (s.gamepadScreenGuardFrames > 0) {
      s.gamepadScreenGuardFrames--
      return
    }
    if (actions.length === 0) return

    for (let i = 0; i < actions.length; i++) {
      const act = actions[i]
      if (s.screen === 'arena' && s.arenaTutorialChoiceOpen) {
        if (act.kind === 'confirm') {
          chooseArenaTutorialPlay(s)
        } else if (act.kind === 'cancel') {
          chooseArenaTutorialSkip(s)
        }
        continue
      }
      const tutScreen = getVisibleTutorialScreen(s)
      if (tutScreen !== null) {
        if (act.kind === 'confirm') {
          s.audio.unlock()
          advanceGuidedTutorial(s, tutScreen)
        } else if (act.kind === 'cancel') {
          s.audio.unlock()
          retreatGuidedTutorial(s)
        }
        continue
      }
      if (s.screen === 'battle' && s.state.battle) {
        if (act.kind === 'move') {
          moveBattleGridCursor(s, act.dx, act.dy, 'gamepad')
        } else if (act.kind === 'confirm') {
          s.audio.unlock()
          if (s.state.battle.facingPicker && s.state.battle.phase === 'player') {
            commitWaitFacing(s)
          } else {
            s.gridCursor.inputMode = 'gamepad'
            if (!s.gridCursor.active) {
              syncGridCursorToBattle(s.gridCursor, s.state.battle, s.gridCursor.col < 0 || s.gridCursor.row < 0)
              s.gridCursor.active = true
            }
            confirmBoardTile(s, s.gridCursor.col, s.gridCursor.row)
          }
        } else if (act.kind === 'cancel') {
          const prevScreen = s.screen
          handleBattleCancelAction(s, true, () => setScreen(s, 'paused'))
          if (s.screen !== prevScreen) {
            s.suppressUiBackUntil = performance.now() + 180
          }
        } else if (act.kind === 'actionX') {
          s.audio.unlock()
          if (s.state.battle.phase === 'deploy') {
            rotateSelectedDeployUnit(s)
          } else if (s.state.battle.phase === 'player') {
            cycleActiveHeroSkill(s)
          }
        } else if (act.kind === 'actionY') {
          s.audio.unlock()
          if (s.state.battle.phase === 'deploy') {
            confirmDeployAndStart(s)
          } else if (s.state.battle.phase === 'player') {
            endBattleTurn(s)
          }
        } else if (act.kind === 'prev') {
          cycleBattleGridCursor(s, -1, 'gamepad')
        } else if (act.kind === 'next') {
          cycleBattleGridCursor(s, 1, 'gamepad')
        } else if (act.kind === 'camLeft') {
          s.scene.snapCameraYaw(-1)
          s.uiDirty = true
          s.hudRev++
        } else if (act.kind === 'camRight') {
          s.scene.snapCameraYaw(1)
          s.uiDirty = true
          s.hudRev++
        } else if (act.kind === 'pause') {
          const prevScreen = s.screen
          togglePauseScreen(s)
          if (s.screen !== prevScreen) {
            s.suppressUiBackUntil = performance.now() + 180
          }
        }
      } else if (act.kind === 'pause') {
        s.audio.unlock()
        if (s.screen === 'paused') {
          setScreen(s, 'battle')
        } else if (s.screen === 'title') {
          s.ui.act(s.arenaSupported ? 'cs-arena-campaign' : 'cs-play', 'press')
        } else if (s.screen === 'story') {
          launchBattle(s)
        } else if (s.screen === 'victory') {
          const run = s.state.campaign.endlessRun
          if (!run || run.pendingDraft.length === 0) advanceAfterVictory(s)
        } else if (s.screen === 'defeat') {
          retryAfterDefeat(s)
        } else if (s.screen === 'world') {
          const sel = getSelectedStage(s)
          if (isStageUnlocked(s.state.campaign, sel.id)) {
            triggerWorldDeployFlyIn(s, sel.id, sel.mapX, sel.mapY, () => openStory(s, sel.index, 0))
          }
        }
      }
    }
  }

  export function readTouchPinch(s: CrownshardSession): PinchState | null {
    if (s.activeTouches.size < 2) return null
    const pts = Array.from(s.activeTouches.values())
    const a = pts[0]
    const b = pts[1]
    return {
      dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
      midX: (a.x + b.x) * 0.5,
      midY: (a.y + b.y) * 0.5,
      angle: Math.atan2(b.y - a.y, b.x - a.x)
    }
  }

  export function pointerToCss(s: CrownshardSession, event: PointerEvent) {
    const box = s.uiCanvas.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top, w: box.width, h: box.height }
  }

  export function clearPointerDrags(s: CrownshardSession, pointerId?: number) {
    if (pointerId === undefined) {
      s.worldMapDrag = null
      s.worldMapTouches.clear()
      s.worldMapPinch = null
      s.activeTouches.clear()
      s.pinchState = null
      s.suppressTouchTap = false
      s.boardDrag = null
      return
    }
    if (s.worldMapDrag && s.worldMapDrag.pointerId === pointerId) s.worldMapDrag = null
    s.worldMapTouches.delete(pointerId)
    if (s.worldMapTouches.size < 2) s.worldMapPinch = null
    s.activeTouches.delete(pointerId)
    if (s.activeTouches.size === 0) {
      s.pinchState = null
      s.suppressTouchTap = false
    }
    if (s.boardDrag && s.boardDrag.pointerId === pointerId) s.boardDrag = null
  }

export function installInputListeners(s: CrownshardSession): void {
    s.uiCanvas.addEventListener('pointermove', event => {
      if (isTestingPaused()) return
      s.lastPointerType = event.pointerType || 'mouse'
      const { x, y, w, h } = pointerToCss(s, event)
      if (s.screen === 'camp' && s.campTab === 'armory' && !s.packAnim) {
        if (event.pointerType !== 'touch') {
          const uiHit = s.ui.hitTest(x, y)
          const isDockHit = Boolean(
            uiHit && (
              uiHit.id.startsWith('arm-diff') ||
              uiHit.id.startsWith('arm-temper') ||
              uiHit.id === 'arm-confirm-equip' ||
              uiHit.id === 'arm-dismiss-diff' ||
              uiHit.id === 'arm-fuse-upgrade' ||
              uiHit.id === 'arm-gold-upgrade'
            )
          )
          if (!isDockHit) {
            const nextEquipUid = uiHit ? (s.armoryEquipIdByWidget.get(uiHit.id) ?? null) : null
            if (nextEquipUid !== s.hoveredArmoryEquipUid) {
              s.hoveredArmoryEquipUid = nextEquipUid
              s.uiDirty = true
            }
          }
        }
        s.scene.setHoveredCell(null)
        return
      }
      if (s.hoveredArmoryEquipUid !== null) {
        s.hoveredArmoryEquipUid = null
        s.uiDirty = true
      }
      if (s.screen === 'world' || isArenaWorldMap(s)) {
        if (event.pointerType === 'touch' && s.worldMapTouches.has(event.pointerId)) {
          s.worldMapTouches.set(event.pointerId, { x, y })
          if (s.worldMapTouches.size >= 2) {
            const nextPinch = readWorldMapPinch(s)
            if (nextPinch && s.worldMapPinch) {
              const factor = nextPinch.dist / s.worldMapPinch.dist
              if (Math.abs(factor - 1) > 0.002) {
                zoomDioramaCamera(s.worldMap3DCam, factor)
              }
              const dAngle = wrapAngleDelta(nextPinch.angle - s.worldMapPinch.angle)
              if (Math.abs(dAngle) > 0.004) {
                rotateDioramaCamera(s.worldMap3DCam, dAngle * 1.1, 0)
              }
              const dx = nextPinch.midX - s.worldMapPinch.midX
              const dy = nextPinch.midY - s.worldMapPinch.midY
              if (Math.hypot(dx, dy) > 0.5) {
                rotateDioramaCamera(s.worldMap3DCam, -dx * 0.006, dy * 0.0045)
              }
              s.uiDirty = true
            }
            s.worldMapPinch = nextPinch
            return
          }
        }
        if (s.worldMapDrag && s.worldMapDrag.pointerId === event.pointerId) {
          if (event.pointerType === 'mouse' && event.buttons === 0) {
            s.worldMapDrag = null
            return
          }
          const dx = x - s.worldMapDrag.lastX
          const dy = y - s.worldMapDrag.lastY
          if (Math.hypot(dx, dy) > 2) s.worldMapDrag.dragged = true
          if (s.worldMapDrag.mode === 'orbit') {
            rotateDioramaCamera(s.worldMap3DCam, -dx * 0.005, dy * 0.004)
          } else {
            panDioramaCamera(s.worldMap3DCam, dx, dy, w, h)
          }
          s.worldMapDrag.lastX = x
          s.worldMapDrag.lastY = y
          s.uiDirty = true
        }
        return
      }
      const isArenaBoard = s.screen === 'arena' && s.arenaCtrl !== null
      if (!isArenaBoard && (s.screen !== 'battle' || !s.state.battle)) {
        s.scene.setHoveredCell(null)
        return
      }
      if (event.pointerType === 'touch' && s.activeTouches.has(event.pointerId)) {
        s.activeTouches.set(event.pointerId, { x, y })
        if (s.activeTouches.size >= 2) {
          const nextPinch = readTouchPinch(s)
          if (nextPinch && s.pinchState) {
            const factor = s.pinchState.dist / nextPinch.dist
            if (Math.abs(factor - 1) > 0.002) {
              s.scene.zoomCamera(factor)
              s.uiDirty = true
            }
            const dAngle = wrapAngleDelta(nextPinch.angle - s.pinchState.angle)
            if (Math.abs(dAngle) > 0.004) {
              s.scene.rotateCamera(dAngle * 1.15)
              s.uiDirty = true
            }
            const dx = nextPinch.midX - s.pinchState.midX
            const dy = nextPinch.midY - s.pinchState.midY
            if (Math.hypot(dx, dy) > 0.5) {
              s.scene.rotateCamera(-dx * 0.0065)
              s.scene.tiltCamera(dy * 0.0055)
              s.uiDirty = true
            }
            s.hudRev++
          }
          s.pinchState = nextPinch
          return
        }
      }
      if (s.boardDrag && s.boardDrag.pointerId === event.pointerId) {
        if (s.boardDrag.pointerType === 'mouse' && event.buttons === 0) {
          s.boardDrag = null
          return
        }
        const dist = Math.hypot(x - s.boardDrag.startX, y - s.boardDrag.startY)
        if (!s.boardDrag.dragged && dist > (s.boardDrag.pointerType === 'mouse' ? 6 : 12)) {
          s.boardDrag.dragged = true
          s.scene.setHoveredCell(null)
        }
        if (s.boardDrag.dragged) {
          const dx = x - s.boardDrag.lastX
          const dy = y - s.boardDrag.lastY
          if (s.boardDrag.pointerType === 'touch') {
            const panScale = 0.022 * s.scene.getCameraZoom()
            s.scene.panCamera(-dx * panScale, -dy * panScale)
          } else {
            s.scene.rotateCamera(-dx * 0.0055)
            s.scene.tiltCamera(dy * 0.0055)
          }
          s.boardDrag.lastX = x
          s.boardDrag.lastY = y
          s.uiDirty = true
          s.hudRev++
          return
        }
      }
      if (event.pointerType === 'touch') return
      if (isArenaBoard && s.arenaCtrl) {
        if (s.gridCursor.active) {
          s.gridCursor.active = false
          s.uiDirty = true
          s.hudRev++
        }
        if (s.ui.blocksPoint(x, y)) {
          if (setArenaHoveredCell(s.arenaCtrl, null)) {
            s.scene.setHoveredCell(null)
            s.uiDirty = true
            s.hudRev++
          }
          return
        }
        const cell = s.scene.pickCellAt(s.arenaCtrl.arena, x, y, w, h)
        if (setArenaHoveredCell(s.arenaCtrl, cell)) {
          s.scene.setHoveredCell(cell)
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      if (!s.state.battle) return
      // Track turn-order hover spotlight & action-button CT shift preview from UI hit test
      const uiHit = s.ui.hitTest(x, y)
      let nextTurnUid: string | null = null
      let nextTurnSlot = -1
      let nextActionKind: TurnActionKind | null = null
      if (uiHit) {
        if (uiHit.id.startsWith('tl-')) {
          const idx = Number(uiHit.id.slice(3))
          const entry = Number.isInteger(idx) ? s.state.battle.turnOrder[idx] : undefined
          if (entry) {
            nextTurnUid = entry.uid
            nextTurnSlot = idx
          }
        } else if (s.state.battle.phase === 'player') {
          const active = getUnitByUid(s.state.battle, s.state.battle.activeUnitUid)
          if (active && active.team === 'ally') {
            if (uiHit.id === 'cs-end-turn') {
              nextActionKind = 'wait'
            } else if (uiHit.id === 'sk-basic' || uiHit.id.startsWith('sk-')) {
              nextActionKind = active.moved || (s.state.battle.targetTiles.length === 0 && s.state.battle.moveAttackTiles.length > 0)
                ? 'move_and_act'
                : 'act'
            } else if (uiHit.id === 'cs-confirm-attack') {
              const fc = resolveActiveForecast(s)
              if (fc && fc.mode !== 'tactic') {
                nextActionKind = fc.requiresMove || active.moved ? 'move_and_act' : 'act'
              }
            }
          }
        }
      }
      if (
        nextTurnUid !== s.hoveredTurnUnitUid ||
        nextTurnSlot !== s.hoveredTurnSlotIdx ||
        nextActionKind !== s.hoveredActionKind
      ) {
        s.hoveredTurnUnitUid = nextTurnUid
        s.hoveredTurnSlotIdx = nextTurnSlot
        s.hoveredActionKind = nextActionKind
        s.scene.setSpotlightUnit(s.hoveredTurnUnitUid)
        s.uiDirty = true
        s.hudRev++
      }
      if (s.ui.blocksPoint(x, y)) {
        if (s.scene.getHoveredCell()) {
          s.scene.setHoveredCell(null)
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      if (s.state.battle.facingPicker) {
        if (s.scene.getHoveredCell()) s.scene.setHoveredCell(null)
        const hit = s.scene.pickFacingPickerAt(s.state.battle, x, y, w, h)
        if (hit && hit !== 'confirm' && previewWaitFacing(s.state, hit)) {
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      const wasCursorActive = s.gridCursor.active
      if (wasCursorActive) deactivateGridCursor(s)
      const cell = s.scene.pickCellAt(s.state.battle, x, y, w, h)
      const prev = s.scene.getHoveredCell()
      if (wasCursorActive || prev?.col !== cell?.col || prev?.row !== cell?.row) {
        s.scene.setHoveredCell(cell)
        refreshBattleDiscoveryTips(s, true)
        s.uiDirty = true
        s.hudRev++
      }
    }, s.sig)

    s.uiCanvas.addEventListener('pointerleave', () => {
      if (
        s.hoveredTurnUnitUid !== null ||
        s.hoveredActionKind !== null ||
        s.hoveredArmoryEquipUid !== null ||
        s.scene.getHoveredCell() !== null ||
        (s.arenaCtrl !== null && s.arenaCtrl.hoveredCell !== null)
      ) {
        clearBattleHoverFeedback(s)
        clearArmoryHover(s, false)
        s.scene.setHoveredCell(null)
        if (s.arenaCtrl) setArenaHoveredCell(s.arenaCtrl, null)
        s.uiDirty = true
        s.hudRev++
      }
    }, s.sig)

    s.uiCanvas.addEventListener('pointerdown', event => {
      if (isTestingPaused()) return
      s.lastPointerType = event.pointerType || 'mouse'
      const { x, y, w, h } = pointerToCss(s, event)
      if (s.screen === 'world' || isArenaWorldMap(s)) {
        if (s.ui.blocksPoint(x, y)) return
        if (s.screen === 'world' && s.worldMap3DCam.flyIn?.active && s.pendingWorldFlyIn) {
          finishWorldDeployFlyInNow(s)
          return
        }
        s.audio.unlock()
        if (event.pointerType === 'touch') {
          s.worldMapTouches.set(event.pointerId, { x, y })
          try { s.uiCanvas.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
          if (s.worldMapTouches.size >= 2) {
            s.worldMapDrag = null
            s.worldMapPinch = readWorldMapPinch(s)
            return
          }
          s.worldMapDrag = { pointerId: event.pointerId, lastX: x, lastY: y, dragged: false, mode: 'pan' }
          return
        }
        if (event.pointerType === 'mouse' && (event.button === 2 || event.button === 1)) {
          try { s.uiCanvas.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
          s.worldMapDrag = { pointerId: event.pointerId, lastX: x, lastY: y, dragged: false, mode: 'orbit' }
          return
        }
        if (event.button !== 0 && event.pointerType === 'mouse') return
        try { s.uiCanvas.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
        s.worldMapDrag = { pointerId: event.pointerId, lastX: x, lastY: y, dragged: false, mode: 'pan' }
        return
      }
      const isArenaDown = s.screen === 'arena' && s.arenaCtrl !== null
      if (!isArenaDown && (s.screen !== 'battle' || !s.state.battle)) return
      if (isArenaDown && s.arenaCtrl && !s.arenaTutorialChoiceOpen && getVisibleTutorialScreen(s) === null) {
        for (const id of ARENA_LOCK_CHECK_IDS) {
          const rect = s.ui.rects.get(id)
          if (!rect) continue
          if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) continue
          if (showArenaLockedControlToast(s.arenaCtrl, id, createArenaHost(s))) {
            s.audio.unlock()
            return
          }
        }
      }
      if (s.ui.blocksPoint(x, y)) return
      s.audio.unlock()
  
      // Right-mouse or middle-mouse drag orbits horizontally & tilts camera angle up/down!
      // Quick right-click (without drag) still cancels locked forecast or armed skill/tactic on pointerup.
      if (event.pointerType === 'mouse' && (event.button === 2 || event.button === 1)) {
        try { s.uiCanvas.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
        s.boardDrag = {
          pointerId: event.pointerId,
          startX: x,
          startY: y,
          lastX: x,
          lastY: y,
          dragged: false,
          pointerType: event.pointerType,
          button: event.button
        }
        return
      }
      if (event.button !== 0 && event.pointerType === 'mouse') return
  
      // Touch supports 1-finger drag-to-pan, 2-finger rotate/tilt/pinch-zoom, and tap-to-preview
      if (event.pointerType === 'touch') {
        s.activeTouches.set(event.pointerId, { x, y })
        try { s.uiCanvas.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
        if (s.activeTouches.size >= 2) {
          s.boardDrag = null
          s.suppressTouchTap = true
          s.pinchState = readTouchPinch(s)
          s.scene.setHoveredCell(null)
          return
        }
        s.boardDrag = {
          pointerId: event.pointerId,
          startX: x,
          startY: y,
          lastX: x,
          lastY: y,
          dragged: false,
          pointerType: event.pointerType,
          button: 0
        }
        return
      }
  
      if (isArenaDown && s.arenaCtrl) {
        s.gridCursor.active = false
        const cell = s.scene.pickCellAt(s.arenaCtrl.arena, x, y, w, h)
        if (!cell) {
          cancelArenaSelection(s.arenaCtrl, createArenaHost(s))
          return
        }
        handleArenaBoardTap(s.arenaCtrl, cell.col, cell.row, createArenaHost(s))
        return
      }
      if (!s.state.battle) return

      // Desktop mouse: if Wait-to-Face picker is active, clicking an arrow or center ring commits facing!
      if (s.state.battle.facingPicker) {
        const hit = s.scene.pickFacingPickerAt(s.state.battle, x, y, w, h)
        if (hit === 'confirm') {
          commitWaitFacing(s)
        } else if (hit) {
          commitWaitFacing(s, hit)
        }
        return
      }
  
      // Desktop mouse: instant Move+Attack / Strike / Move (forecast shown live on hover!)
      deactivateGridCursor(s)
      const cell = s.scene.pickCellAt(s.state.battle, x, y, w, h)
      if (!cell) {
        if (s.lockedForecastCell) {
          s.lockedForecastCell = null
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      confirmBoardTile(s, cell.col, cell.row)
    }, s.sig)

    s.uiCanvas.addEventListener('pointerup', event => {
      if (event.pointerType === 'touch' && s.worldMapTouches.has(event.pointerId)) {
        s.worldMapTouches.delete(event.pointerId)
        if (s.worldMapTouches.size < 2) s.worldMapPinch = null
      }
      if (s.worldMapDrag && s.worldMapDrag.pointerId === event.pointerId) {
        const drag = s.worldMapDrag
        s.worldMapDrag = null
        if (!drag.dragged && drag.mode === 'pan') {
          if (s.screen === 'world' && s.worldMapInspectorOpen) {
            dismissWorldMapInspector(s)
          } else if (isArenaWorldMap(s) && s.arenaCampaign) {
            const { x, y, w, h } = pointerToCss(s, event)
            if (!s.ui.blocksPoint(x, y)) {
              const hitStageId = s.scene.pickWorldMapNodeAt(
                ARENA_CAMPAIGN_STAGE_IDS,
                s.worldMap3DCam,
                x,
                y,
                w,
                h
              )
              if (hitStageId) {
                selectStage(s.arenaCampaign, hitStageId, createArenaCampaignHost(s))
              }
            }
          }
        }
        return
      }
      if (event.pointerType === 'touch') {
        s.activeTouches.delete(event.pointerId)
        if (s.activeTouches.size < 2) s.pinchState = null
        if (s.suppressTouchTap) {
          if (s.activeTouches.size === 0) s.suppressTouchTap = false
          s.boardDrag = null
          return
        }
      }
      if (!s.boardDrag || s.boardDrag.pointerId !== event.pointerId) return
      const drag = s.boardDrag
      s.boardDrag = null
      if (drag.pointerType === 'mouse') {
        if (!drag.dragged && drag.button === 2 && s.screen === 'arena' && s.arenaCtrl) {
          cancelArenaSelection(s.arenaCtrl, createArenaHost(s))
          return
        }
        if (!drag.dragged && drag.button === 2 && s.screen === 'battle' && s.state.battle) {
          if (s.state.battle.facingPicker) {
            if (cancelWaitFacingPicker(s.state)) {
              s.uiDirty = true
              s.hudRev++
            }
          } else if (s.lockedForecastCell) {
            s.lockedForecastCell = null
            s.uiDirty = true
            s.hudRev++
          } else if (s.state.battle.armedSkillIndex !== null || s.state.battle.armedTacticUid) {
            armSkill(s.state, null)
            armTacticCard(s.state, null)
            s.uiDirty = true
            s.hudRev++
          }
        }
        return
      }
      if (drag.dragged || isTestingPaused()) return
      if (s.screen === 'arena' && s.arenaCtrl) {
        const { x, y, w, h } = pointerToCss(s, event)
        if (s.ui.blocksPoint(x, y)) return
        const cell = s.scene.pickCellAt(s.arenaCtrl.arena, x, y, w, h)
        if (!cell) {
          cancelArenaSelection(s.arenaCtrl, createArenaHost(s))
          return
        }
        handleArenaBoardTap(s.arenaCtrl, cell.col, cell.row, createArenaHost(s))
        return
      }
      if (s.screen !== 'battle' || !s.state.battle) return
      const { x, y, w, h } = pointerToCss(s, event)
      if (s.ui.blocksPoint(x, y)) return
      if (s.state.battle.facingPicker) {
        const hit = s.scene.pickFacingPickerAt(s.state.battle, x, y, w, h)
        if (hit === 'confirm') {
          commitWaitFacing(s)
        } else if (hit) {
          if (hit === s.state.battle.facingPicker.previewFacing) {
            commitWaitFacing(s, hit)
          } else if (previewWaitFacing(s.state, hit)) {
            s.uiDirty = true
            s.hudRev++
          }
        }
        return
      }
      const cell = s.scene.pickCellAt(s.state.battle, x, y, w, h)
      if (!cell) {
        if (s.lockedForecastCell || s.mobileHandOpen || s.pendingOaMoveCell || s.inspectedTileCell) {
          s.lockedForecastCell = null
          s.mobileHandOpen = false
          s.pendingOaMoveCell = null
          s.inspectedTileCell = null
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      // Touch tap on a valid combat/skill/Move+Attack/tactic target:
      // First tap locks Combat Forecast + 3D pre-attack wind-up; second tap on same target confirms!
      const touchAutoWasOn = cancelAutoBattle(s.state)
      const fc = computeCombatForecast(s.state, cell.col, cell.row)
      if (fc) {
        s.pendingOaMoveCell = null
        s.inspectedTileCell = null
        if (s.lockedForecastCell && s.lockedForecastCell.col === cell.col && s.lockedForecastCell.row === cell.row) {
          confirmLockedForecast(s)
        } else {
          s.lockedForecastCell = { col: cell.col, row: cell.row }
          s.mobileHandOpen = false
          s.state.sounds.push({ kind: 'card', pitch: 1.2 })
          s.uiDirty = true
          s.hudRev++
        }
        return
      }
      s.lockedForecastCell = null
      s.mobileHandOpen = false
  
      // 2-Tap Confirm for Move-Path Opportunity Attacks on Touch (ridgetop-5hr.8):
      // Safe moves stay 1-tap; OA-triggering moves warn on 1st tap and confirm on 2nd tap of the same tile.
      const battleNow = s.state.battle
      if (battleNow.phase === 'player' && battleNow.moveTiles.some(t => t.col === cell.col && t.row === cell.row)) {
        const activeUnit = getUnitByUid(battleNow, battleNow.activeUnitUid)
        if (activeUnit && activeUnit.team === 'ally' && activeUnit.alive && !activeUnit.moved) {
          const movePath = findGridPath(battleNow, activeUnit, cell.col, cell.row)
          const oaPreview = movePath.length > 0 ? previewPathOpportunityAttacks(battleNow, activeUnit, movePath) : null
          if (oaPreview && oaPreview.triggers.length > 0) {
            if (s.pendingOaMoveCell && s.pendingOaMoveCell.col === cell.col && s.pendingOaMoveCell.row === cell.row) {
              s.pendingOaMoveCell = null
            } else {
              s.pendingOaMoveCell = { col: cell.col, row: cell.row, preview: oaPreview }
              s.inspectedTileCell = null
              s.state.sounds.push({ kind: 'card', pitch: 0.78 })
              s.uiDirty = true
              s.hudRev++
              return
            }
          } else {
            s.pendingOaMoveCell = null
          }
        }
      } else {
        s.pendingOaMoveCell = null
      }
  
      const touchTileChanged = selectTile(s.state, cell.col, cell.row)
      if (touchTileChanged) {
        s.inspectedTileCell = null
        refreshBattleDiscoveryTips(s, false)
      } else {
        // Tap-to-inspect non-reachable / empty / cover / hazard / shrine tiles on touch!
        const tappedCell = battleNow.cells[cell.row]?.[cell.col]
        if (tappedCell && tappedCell.terrain !== 'void') {
          if (s.inspectedTileCell && s.inspectedTileCell.col === cell.col && s.inspectedTileCell.row === cell.row) {
            s.inspectedTileCell = null
          } else {
            s.inspectedTileCell = { col: cell.col, row: cell.row }
            s.state.sounds.push({ kind: 'card', pitch: 1.04 })
          }
          s.uiDirty = true
          s.hudRev++
          return
        } else if (s.inspectedTileCell) {
          s.inspectedTileCell = null
          s.uiDirty = true
          s.hudRev++
          return
        }
      }
      if (touchTileChanged || touchAutoWasOn) {
        s.uiDirty = true
        s.hudRev++
      }
    }, s.sig)

    s.uiCanvas.addEventListener('contextmenu', event => {
      if (s.screen === 'battle' || s.screen === 'arena' || s.screen === 'world' || isArenaWorldMap(s)) event.preventDefault()
    }, s.sig)

    s.uiCanvas.addEventListener('pointercancel', event => {
      clearPointerDrags(s, event.pointerId)
    }, s.sig)

    s.uiCanvas.addEventListener('lostpointercapture', event => {
      clearPointerDrags(s, event.pointerId)
    }, s.sig)

    window.addEventListener('pointerup', event => {
      if (event.target === s.uiCanvas) return
      clearPointerDrags(s, event.pointerId)
    }, s.sig)

    window.addEventListener('blur', () => {
      clearPointerDrags(s)
    }, s.sig)

    s.uiCanvas.addEventListener('wheel', event => {
      if (isTestingPaused()) return
      const box = s.uiCanvas.getBoundingClientRect()
      if (s.screen === 'world' || isArenaWorldMap(s)) {
        if (s.ui.blocksPoint(event.clientX - box.left, event.clientY - box.top)) return
        event.preventDefault()
        zoomDioramaCamera(s.worldMap3DCam, event.deltaY > 0 ? 1 / 1.12 : 1.12)
        s.uiDirty = true
        return
      }
      if (s.screen !== 'arena' && (s.screen !== 'battle' || !s.state.battle)) return
      if (s.ui.blocksPoint(event.clientX - box.left, event.clientY - box.top)) return
      event.preventDefault()
      s.scene.zoomCamera(event.deltaY > 0 ? 1.09 : 1 / 1.09)
      s.uiDirty = true
      s.hudRev++
    }, { signal: s.inputAbort.signal, passive: false })

    window.addEventListener('touchstart', s.unlockAudioOnGesture, { capture: true, passive: true, signal: s.inputAbort.signal })

    window.addEventListener('touchend', s.unlockAudioOnGesture, { capture: true, passive: true, signal: s.inputAbort.signal })

    window.addEventListener('click', s.unlockAudioOnGesture, { capture: true, passive: true, signal: s.inputAbort.signal })

    // Battle & Debug Keyboard Shortcuts
    window.addEventListener('keydown', event => {
      if (isTestingPaused() || event.altKey || event.ctrlKey || event.metaKey || isEditableEventTarget(event.target)) return
      if (event.code === 'F3' && !event.repeat) {
        event.preventDefault()
        s.showPerfPanel = !s.showPerfPanel
        s.uiDirty = true
        s.hudRev++
        return
      }
      if (s.screen === 'arena' && s.arenaTutorialChoiceOpen) {
        if ((event.code === 'Enter' || event.code === 'Space') && !event.repeat) {
          event.preventDefault()
          event.stopImmediatePropagation()
          chooseArenaTutorialPlay(s)
          return
        }
        if (event.code === 'Escape' && !event.repeat) {
          event.preventDefault()
          event.stopImmediatePropagation()
          chooseArenaTutorialSkip(s)
          return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      const tutScreen = getVisibleTutorialScreen(s)
      if (tutScreen !== null) {
        if ((event.code === 'Enter' || event.code === 'Space') && !event.repeat) {
          event.preventDefault()
          event.stopImmediatePropagation()
          s.audio.unlock()
          advanceGuidedTutorial(s, tutScreen)
          return
        }
        if ((event.code === 'ArrowLeft' || event.code === 'Backspace') && !event.repeat) {
          event.preventDefault()
          event.stopImmediatePropagation()
          s.audio.unlock()
          retreatGuidedTutorial(s)
          return
        }
        if (event.code === 'Escape' && !event.repeat) {
          event.preventDefault()
          event.stopImmediatePropagation()
          s.audio.unlock()
          if (!retreatGuidedTutorial(s)) {
            advanceGuidedTutorial(s, tutScreen)
          }
          return
        }
        // Block stray gameplay/menu hotkeys behind the dimmed tutorial overlay
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (s.screen === 'arena' && s.arenaCtrl) {
        if (!event.repeat && (event.key === '[' || event.key === ',')) {
          event.preventDefault()
          s.scene.snapCameraYaw(-1)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (!event.repeat && (event.key === ']' || event.key === '.')) {
          event.preventDefault()
          s.scene.snapCameraYaw(1)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (!event.repeat && event.code === 'Digit0') {
          event.preventDefault()
          s.scene.resetCamera()
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (
          event.code === 'ArrowUp' ||
          event.code === 'ArrowDown' ||
          event.code === 'ArrowLeft' ||
          event.code === 'ArrowRight'
        ) {
          event.preventDefault()
          event.stopImmediatePropagation()
          const dx = event.code === 'ArrowLeft' ? -1 : event.code === 'ArrowRight' ? 1 : 0
          const dy = event.code === 'ArrowUp' ? -1 : event.code === 'ArrowDown' ? 1 : 0
          const arena = s.arenaCtrl.arena
          if (!s.gridCursor.active || s.gridCursor.col < 0 || s.gridCursor.row < 0) {
            const anchor = s.arenaCtrl.hoveredCell
              ?? (s.arenaCtrl.selectedHeroId ? getArenaUnit(arena, s.arenaCtrl.selectedHeroId) : undefined)
            s.gridCursor.col = anchor ? anchor.col : 0
            s.gridCursor.row = anchor ? anchor.row : 0
          }
          stepGridCursorScreenDir(s.gridCursor, dx, dy, arena.cols, arena.rows, s.scene.getCameraYawActual())
          s.gridCursor.active = true
          s.gridCursor.inputMode = 'keyboard'
          const cell = { col: s.gridCursor.col, row: s.gridCursor.row }
          setArenaHoveredCell(s.arenaCtrl, cell)
          s.scene.setHoveredCell(cell)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'Enter' && !event.repeat) {
          const targetCell = s.arenaCtrl.hoveredCell ?? (s.gridCursor.active ? { col: s.gridCursor.col, row: s.gridCursor.row } : null)
          if (targetCell) {
            event.preventDefault()
            event.stopImmediatePropagation()
            s.audio.unlock()
            handleArenaBoardTap(s.arenaCtrl, targetCell.col, targetCell.row, createArenaHost(s))
            return
          }
        }
        if (!event.repeat && handleArenaKeyDown(s.arenaCtrl, event.key, createArenaHost(s), event.shiftKey)) {
          event.preventDefault()
          event.stopImmediatePropagation()
          s.audio.unlock()
          return
        }
      }
      if (event.code === 'KeyM' && !event.repeat) {
        s.audio.unlock()
        s.audio.setMusic(!s.audio.isMusicEnabled())
        s.uiDirty = true
        return
      }
      if (isArenaWorldMap(s)) {
        if (event.code === 'KeyQ') {
          event.preventDefault()
          rotateDioramaCamera(s.worldMap3DCam, -0.14)
          s.uiDirty = true
          return
        }
        if (event.code === 'KeyE') {
          event.preventDefault()
          rotateDioramaCamera(s.worldMap3DCam, 0.14)
          s.uiDirty = true
          return
        }
        if ((event.code === 'KeyR' || event.code === 'Digit0') && !event.repeat) {
          event.preventDefault()
          focusDioramaOnStage(s.worldMap3DCam, 0.40, 0.44, 1.08, false)
          s.worldMap3DCam.goalYaw = 0
          s.worldMap3DCam.goalPitch = 0.88
          s.uiDirty = true
          return
        }
      }
      if (s.screen === 'world') {
        if (event.code === 'KeyH' && !event.repeat) {
          event.preventDefault()
          s.focusMode = !s.focusMode
          s.state.sounds.push({ kind: 'card', pitch: s.focusMode ? 1.12 : 0.94 })
          s.uiDirty = true
          return
        }
        if (event.code === 'Escape' && !event.repeat && s.focusMode) {
          event.preventDefault()
          s.focusMode = false
          s.uiDirty = true
          return
        }
        if (event.code === 'Escape' && !event.repeat && (s.worldMap3DCam.flyIn?.active || s.pendingWorldFlyIn)) {
          event.preventDefault()
          cancelWorldDeployFlyIn(s)
          return
        }
        if (event.code === 'Escape' && !event.repeat && s.worldMapInspectorOpen) {
          event.preventDefault()
          dismissWorldMapInspector(s)
          return
        }
        if (event.code === 'KeyQ') {
          event.preventDefault()
          rotateDioramaCamera(s.worldMap3DCam, -0.14)
          s.uiDirty = true
          return
        }
        if (event.code === 'KeyE') {
          event.preventDefault()
          rotateDioramaCamera(s.worldMap3DCam, 0.14)
          s.uiDirty = true
          return
        }
        if (event.code === 'KeyR' && !event.repeat) {
          event.preventDefault()
          resetWorldMapOverview(s)
          s.uiDirty = true
          return
        }
      }
      if (s.screen === 'battle' && s.state.battle) {
        if (event.code === 'KeyH' && !event.repeat) {
          event.preventDefault()
          s.focusMode = !s.focusMode
          s.state.sounds.push({ kind: 'card', pitch: s.focusMode ? 1.12 : 0.94 })
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'Escape' && !event.repeat) {
          event.preventDefault()
          handleBattleCancelAction(s, true, () => setScreen(s, 'paused'))
          return
        }
        if (event.code === 'KeyX' && !event.repeat) {
          event.preventDefault()
          handleToggleBattleSpeed(s)
          return
        }
        if (event.code === 'KeyB' && !event.repeat && (s.state.battle.phase === 'player' || s.state.battle.phase === 'enemy')) {
          event.preventDefault()
          handleToggleAutoBattle(s)
          return
        }
        if (event.code === 'Enter' && !event.repeat) {
          if (s.state.battle.facingPicker && s.state.battle.phase === 'player') {
            event.preventDefault()
            s.audio.unlock()
            commitWaitFacing(s)
            return
          }
          if (s.lockedForecastCell) {
            event.preventDefault()
            confirmLockedForecast(s)
            return
          }
          if (s.gridCursor.active) {
            event.preventDefault()
            s.audio.unlock()
            confirmBoardTile(s, s.gridCursor.col, s.gridCursor.row)
            return
          }
          if (s.state.battle.phase === 'deploy') {
            event.preventDefault()
            confirmDeployAndStart(s)
            return
          }
        }
        if (event.code === 'KeyF' && !event.repeat && s.state.battle.phase === 'deploy') {
          event.preventDefault()
          rotateSelectedDeployUnit(s)
          return
        }
        if (event.code === 'KeyF' && !event.repeat && s.state.battle.phase === 'player') {
          s.audio.unlock()
          if (s.state.battle.facingPicker) {
            const cur = s.state.battle.facingPicker.previewFacing
            const next = FACING_DIRS[(FACING_DIRS.indexOf(cur) + 1) % FACING_DIRS.length]
            if (previewWaitFacing(s.state, next)) {
              s.uiDirty = true
              s.hudRev++
            }
          } else if (beginWaitFacingPicker(s.state)) {
            s.lockedForecastCell = null
            s.pendingOaMoveCell = null
            s.inspectedTileCell = null
            s.mobileHandOpen = false
            clearBattleHoverFeedback(s)
            s.scene.setHoveredCell(null)
            s.scene.setGridCursor(null)
            s.scene.setForecast(null)
            refreshBattleDiscoveryTips(s, false)
            s.uiDirty = true
            s.hudRev++
          }
          return
        }
        if (event.code === 'Backspace' && !event.repeat) {
          event.preventDefault()
          if (s.state.battle.facingPicker) {
            if (cancelWaitFacingPicker(s.state)) {
              syncBattleGridCursor(s, false)
              s.uiDirty = true
              s.hudRev++
            }
            return
          }
          if (s.state.battle.armedSkillIndex !== null || s.state.battle.armedTacticUid) {
            armSkill(s.state, null)
            armTacticCard(s.state, null)
            syncBattleGridCursor(s, false)
            s.uiDirty = true
            s.hudRev++
            return
          }
          if (s.state.battle.phase === 'player' && performUndoMove(s)) {
            return
          }
          if (s.state.battle.phase === 'deploy' && s.state.battle.selectedUnitUid) {
            s.state.battle.selectedUnitUid = null
            s.state.sounds.push({ kind: 'card', pitch: 0.92 })
            s.uiDirty = true
            s.hudRev++
            return
          }
          snapCursorBackToAnchor(s)
          return
        }
        if (event.code === 'KeyZ' && !event.repeat && s.state.battle.phase === 'player') {
          event.preventDefault()
          performUndoMove(s)
          return
        }
        if (event.code === 'KeyT' && !event.repeat) {
          event.preventDefault()
          toggleDangerZone(s)
          return
        }
        if (event.code === 'KeyL' && !event.repeat) {
          event.preventDefault()
          toggleCombatLog(s)
          return
        }
        if (event.code === 'Space' && !event.repeat && s.state.battle.phase === 'deploy') {
          event.preventDefault()
          confirmDeployAndStart(s)
          return
        }
        if (event.code === 'Space' && !event.repeat && s.state.battle.phase === 'player') {
          event.preventDefault()
          s.audio.unlock()
          if (s.state.battle.facingPicker) {
            commitWaitFacing(s)
            return
          }
          if (s.gridCursor.active) {
            confirmBoardTile(s, s.gridCursor.col, s.gridCursor.row)
            return
          }
          endBattleTurn(s)
          return
        }
        if (event.code === 'KeyQ' && !event.repeat) {
          event.preventDefault()
          s.scene.snapCameraYaw(-1)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'KeyE' && !event.repeat) {
          event.preventDefault()
          s.scene.snapCameraYaw(1)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'ArrowUp') {
          event.preventDefault()
          moveBattleGridCursor(s, 0, -1, 'keyboard')
          return
        }
        if (event.code === 'ArrowDown') {
          event.preventDefault()
          moveBattleGridCursor(s, 0, 1, 'keyboard')
          return
        }
        if (event.code === 'ArrowLeft') {
          event.preventDefault()
          moveBattleGridCursor(s, -1, 0, 'keyboard')
          return
        }
        if (event.code === 'ArrowRight') {
          event.preventDefault()
          moveBattleGridCursor(s, 1, 0, 'keyboard')
          return
        }
        if (s.state.battle.facingPicker && s.state.battle.phase === 'player') {
          if (event.code === 'KeyW') {
            event.preventDefault()
            moveBattleGridCursor(s, 0, -1, 'keyboard')
            return
          }
          if (event.code === 'KeyS') {
            event.preventDefault()
            moveBattleGridCursor(s, 0, 1, 'keyboard')
            return
          }
          if (event.code === 'KeyA') {
            event.preventDefault()
            moveBattleGridCursor(s, -1, 0, 'keyboard')
            return
          }
          if (event.code === 'KeyD') {
            event.preventDefault()
            moveBattleGridCursor(s, 1, 0, 'keyboard')
            return
          }
        }
        if (event.code === 'KeyA') {
          s.scene.rotateCamera(-0.12)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'KeyD') {
          s.scene.rotateCamera(0.12)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'KeyW' || event.code === 'PageUp') {
          event.preventDefault()
          s.scene.tiltCamera(0.14)
          s.hudRev++
          return
        }
        if (event.code === 'KeyS' || event.code === 'PageDown') {
          event.preventDefault()
          s.scene.tiltCamera(-0.14)
          s.hudRev++
          return
        }
        if (event.code === 'Equal' || event.code === 'NumpadAdd') {
          s.scene.zoomCamera(1 / 1.12)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
          s.scene.zoomCamera(1.12)
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'Digit0' && !event.repeat) {
          s.scene.resetCamera()
          s.uiDirty = true
          s.hudRev++
          return
        }
        if (event.code === 'Digit1' && !event.repeat) { armSkill(s.state, null); syncBattleGridCursor(s, false); s.uiDirty = true; s.hudRev++; return }
        if (event.code === 'Digit2' && !event.repeat) { armSkill(s.state, 0); syncBattleGridCursor(s, false); s.uiDirty = true; s.hudRev++; return }
        if (event.code === 'Digit3' && !event.repeat) { armSkill(s.state, 1); syncBattleGridCursor(s, false); s.uiDirty = true; s.hudRev++; return }
        if (event.code === 'Digit4' && !event.repeat) { armSkill(s.state, 2); syncBattleGridCursor(s, false); s.uiDirty = true; s.hudRev++; return }
        if ((event.code === 'Digit5' || event.code === 'Digit6' || event.code === 'Digit7' || event.code === 'Digit8') && !event.repeat) {
          const handIdx = Number(event.code.slice(5)) - 5
          const tacticUid = s.state.battle.hand[handIdx]
          if (tacticUid) {
            armTacticCard(s.state, tacticUid)
            syncBattleGridCursor(s, false)
            s.uiDirty = true
            s.hudRev++
          }
          return
        }
        if (event.code === 'Tab' && !event.repeat) {
          event.preventDefault()
          s.audio.unlock()
          cycleBattleGridCursor(s, event.shiftKey ? -1 : 1, 'keyboard')
        }
      } else if (s.screen === 'paused' && event.code === 'Escape' && !event.repeat) {
        event.preventDefault()
        setScreen(s, 'battle')
      } else if ((s.screen === 'world' || s.screen === 'camp') && event.code === 'KeyC' && !event.repeat) {
        event.preventDefault()
        s.audio.unlock()
        openCodex(s)
      } else if (s.screen === 'codex' && (event.code === 'Escape' || event.code === 'KeyC') && !event.repeat) {
        event.preventDefault()
        closeCodex(s)
      }
    }, { capture: true, signal: s.inputAbort.signal })

    window.addEventListener('ridgetop:testing-bar-change', () => {
      s.uiDirty = true
    }, s.sig)
}
