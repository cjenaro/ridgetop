import { boxNode, column, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { HERO_SPECS, RARITY_META, TACTIC_BY_ID } from '../data.ts'
import { cameraCardinalHeading } from '../scene/camera-math.ts'
import { armSkill, armTacticCard, canUndoMove, computeUnitBondAssist, effectiveSpeed, evaluateFacingExposure, formatBattleSpeedLabel, formatOpportunityWarning, getEffectiveHeroSkill, getEffectiveHeroTitle, getHeroByUid, getHeroPassive, getHeroSkill, getTacticByUid, getUnitByUid, heroLevelProgress } from '../simulation.ts'
import { drawApMeter, drawButton, drawCameraCompassButton, drawCombatForecast, drawDeployHeroChip, drawEmptyNote, drawEndTurnButton, drawForecastAltChip, drawIconButton, drawLabel, drawPanel, drawSheet, drawSkillTile, drawTacticCard, drawText, drawUnitCard, COLOR, RADIUS, TIER_COLOR } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import { battleUnitPortrait, refreshBattleDiscoveryTips, togglePauseScreen, toggleMusic, togglePerfOverlay } from '../app/session.ts'
import type { BattleUnit } from '../types.ts'
import type { ViewportProfile } from '../viewport-profile.ts'
import type { CrownshardSession } from '../app/session.ts'
import { resolveActiveForecast, showBattleTouchInfo, resolveHoveredMoveOa, performUndoMove, handleToggleBattleSpeed, handleToggleAutoBattle, toggleDangerZone, toggleCombatLog, rotateSelectedDeployUnit, confirmDeployAndStart, endBattleTurn, confirmLockedForecast } from '../app/battle-controller.ts'

export interface BattleDockSectionParams {
  s: CrownshardSession
  vp: ViewportProfile
  battle: NonNullable<CrownshardSession["state"]["battle"]>
  active: BattleUnit | undefined
  inspected: BattleUnit | undefined
  isPlayerTurn: boolean
  isDeployPhase: boolean
  activeForecast: ReturnType<typeof resolveActiveForecast>
  advToolsUnlocked: boolean
  isPhone: boolean
  mobilePortrait: boolean
  mobileLandscape: boolean
  narrow: boolean
  w: number
}

export function buildBattleDockSection(p: BattleDockSectionParams) {
  const { s, vp, battle, active, inspected, isPlayerTurn, isDeployPhase, activeForecast, advToolsUnlocked, isPhone, mobilePortrait, mobileLandscape, narrow, w } = p
    const buildSkillTiles = (tileH: number): LayoutNode[] => {
      if (!active || active.team !== 'ally' || !active.heroId) return []
      const spec = HERO_SPECS[active.heroId]
      const canAct = isPlayerTurn && !active.acted && active.stunTurns === 0
      const keycaps: readonly string[] = ['2', '3', '4']

      const basicNode = boxNode({
        id: 'sk-basic',
        style: { grow: 1, height: tileH },
        widget: {
          type: 'button',
          label: 'Strike',
          selected: battle.armedSkillIndex === null && !battle.armedTacticUid && canAct,
          disabled: !vp.isTouchPrimary && !canAct,
          onPress: () => {
            s.audio.unlock()
            s.mobileHandOpen = false
            if (!canAct) {
              const reason = !isPlayerTurn ? 'Wait for your turn' : active.stunTurns > 0 ? 'Stunned this turn' : 'Already acted this turn'
              showBattleTouchInfo(s, `Strike (ATK ${active.atk}) — ${reason}.`)
              return
            }
            armSkill(s.state, null)
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSkillTile(ctx, rect, {
            name: 'Strike',
            subtitle: `ATK ${active.atk}`,
            keycap: '1',
            hideKeycap: !vp.showKeycaps,
            vfx: 'strike',
            skillId: 'strike',
            unlocked: true,
            cooldown: 0
          }, { ...st, disabled: !canAct })
        }
      })

      const tiers: LayoutNode[] = []
      for (let i = 0; i < 3; i++) {
        const sk = getEffectiveHeroSkill(
          active.heroId,
          i,
          active.stars >= 3 ? active.subSpecId : undefined,
          active.stars >= 4 ? active.tier4SpecId : undefined
        ) ?? spec.skills[i]
        const unlocked = active.stars >= sk.tier
        const cd = active.cooldowns[i]
        const armed = battle.armedSkillIndex === i
        const skillDisabled = !canAct || !unlocked || cd > 0
        tiers.push(boxNode({
          id: `sk-${i}`,
          style: { grow: 1, height: tileH },
          widget: {
            type: 'button',
            label: sk.name,
            selected: armed,
            disabled: !vp.isTouchPrimary && skillDisabled,
            onPress: () => {
              s.audio.unlock()
              s.mobileHandOpen = false
              if (skillDisabled) {
                const reason = !unlocked
                  ? `Locked (requires ${sk.tier}★)`
                  : cd > 0
                    ? `Cooldown (${cd}t left)`
                    : active.stunTurns > 0
                      ? 'Stunned'
                      : !isPlayerTurn
                        ? 'Wait for your turn'
                        : 'Already acted'
                showBattleTouchInfo(s, `${sk.name} — ${reason}: ${sk.desc}`)
                return
              }
              armSkill(s.state, i)
              s.uiDirty = true
              s.hudRev++
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSkillTile(ctx, rect, {
              name: sk.name,
              subtitle: !unlocked ? `Tier ${sk.tier}` : cd > 0 ? `${cd}t` : `R${sk.range}`,
              keycap: keycaps[i] ?? '2',
              hideKeycap: !vp.showKeycaps,
              vfx: sk.vfx,
              skillId: sk.id,
              tier: sk.tier,
              unlocked,
              cooldown: cd
            }, { ...st, disabled: skillDisabled })
          }
        }))
      }
      return [basicNode, ...tiers]
    }

    // 3. Tactic Card Hand
    const buildHandNodes = (cardH: number): LayoutNode[] => {
      const nodes: LayoutNode[] = []
      for (let i = 0; i < battle.hand.length; i++) {
        const uid = battle.hand[i]
        const owned = getTacticByUid(s.state.campaign, uid)
        const spec = owned ? TACTIC_BY_ID[owned.tacticId] : undefined
        if (!spec) continue
        const affordable = isPlayerTurn && battle.ap >= spec.cost
        const armed = battle.armedTacticUid === uid
        nodes.push(boxNode({
          id: `hand-${i}`,
          style: { grow: 1, height: cardH },
          widget: {
            type: 'button',
            label: spec.name,
            selected: armed,
            disabled: !affordable,
            onPress: () => {
              s.audio.unlock()
              s.lockedForecastCell = null
              armTacticCard(s.state, uid)
              if (isPhone) s.mobileHandOpen = false
              refreshBattleDiscoveryTips(s, false)
              s.uiDirty = true
              s.hudRev++
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTacticCard(ctx, rect, spec, st)
          }
        }))
      }
      if (nodes.length === 0) {
        nodes.push(boxNode({
          id: 'hand-empty',
          style: { grow: 1, height: cardH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, 'Hand refills next hero turn')
          }
        }))
      }
      return nodes
    }

    // 4. Context Hint & End-Turn CT Bonus
    const ctBonus = active && isPlayerTurn
      ? (active.moved && active.acted ? 0 : (active.moved || active.acted) ? 20 : 40)
      : 0
    const facingPickerState = isPlayerTurn && battle.facingPicker && active && battle.facingPicker.unitUid === active.uid
      ? battle.facingPicker
      : null
    const facingPickerExposure = facingPickerState && active
      ? evaluateFacingExposure(battle, active.uid, facingPickerState.previewFacing)
      : null
    const facingPickerButtonMeta = facingPickerState && facingPickerExposure
      ? { facing: facingPickerState.previewFacing, exposureLevel: facingPickerExposure.level }
      : null

    const undoAvailable = canUndoMove(battle)
    const hoveredMoveOa = resolveHoveredMoveOa(s, activeForecast)
    let statusLine = undoAvailable
      ? uiCopy(
          vp.isTouchPrimary,
          'Moved — strike/cast, Z Undo Move, T Danger Zone, or F Wait-to-Face.',
          'Moved — tap a foe to strike, Undo, or Wait to pick facing.'
        )
      : s.gridCursor.active
        ? uiCopy(
            vp.isTouchPrimary,
            'Arrows/D-Pad: Cursor · Enter: Act · Tab: Cycle · 1-4: Skills · F: Wait/Face',
            'Tap blue tiles to move · Tap foes to strike · Tap Wait to face'
          )
        : uiCopy(
            vp.isTouchPrimary,
            'Click or Arrows/D-Pad: Cursor · Enter: Act · 1-4: Skills · Space: Wait/Face',
            'Tap blue tiles to move · Tap foes to strike · Tap Wait to save CT'
          )
    let statusAccent: string = COLOR.accent
    let statusImportant = undoAvailable
    if (isDeployPhase) {
      const selHero = inspected && inspected.team === 'ally' ? inspected : null
      statusLine = selHero
        ? uiCopy(
            vp.isTouchPrimary,
            `DEPLOY ${selHero.name}: click or Arrows+Enter blue tile · Tab cycle · F Rotate (${selHero.facing.toUpperCase()}) · Space Start`,
            `DEPLOY ${selHero.name}: tap a blue tile to move/swap · Tap Rotate (${selHero.facing.toUpperCase()}) · Tap Start`
          )
        : uiCopy(
            vp.isTouchPrimary,
            'DEPLOY SQUAD: click or Arrows+Enter hero/tile · Tab cycle · F Rotate · Space Start Battle',
            'DEPLOY: tap hero & blue tile to move · Rotate or Start'
          )
      statusAccent = '#5eeeff'
      statusImportant = true
    } else if (battle.autoBattle) {
      statusLine = uiCopy(
        vp.isTouchPrimary,
        `AUTO-BATTLE ACTIVE (${formatBattleSpeedLabel(battle.battleSpeed)}) — click board, skill, or press B / Esc to resume manual control.`,
        `AUTO-BATTLE ACTIVE (${formatBattleSpeedLabel(battle.battleSpeed)}) — tap board or Auto pill to resume control.`
      )
      statusAccent = COLOR.good
      statusImportant = true
    } else if (!isPlayerTurn && active) {
      statusLine = `${active.name}'s turn - resolving maneuver...`
      statusAccent = COLOR.enemy
      statusImportant = true
    } else if (s.pendingOaMoveCell) {
      const oaNames = Array.from(new Set(s.pendingOaMoveCell.preview.triggers.map(t => t.attackerName))).join(' & ')
      statusLine = `⚠ Opportunity Attack (-${s.pendingOaMoveCell.preview.totalDamage} HP from ${oaNames}) · Tap tile again to confirm`
      statusAccent = s.pendingOaMoveCell.preview.lethal ? COLOR.danger : '#ff8c2b'
      statusImportant = true
    } else if (s.battleTouchInfoText && s.battleTouchInfoTimer > 0) {
      statusLine = s.battleTouchInfoText
      statusAccent = COLOR.accentHi
      statusImportant = true
    } else if (facingPickerState && facingPickerExposure) {
      const dirTxt = facingPickerState.previewFacing.toUpperCase()
      const hintKeys = uiCopy(vp.isTouchPrimary, 'WASD/Arrows · Space confirm · Esc cancel', 'Tap arrow or Confirm')
      if (facingPickerExposure.level === 'back') {
        statusLine = `FACE ${dirTxt} — ${facingPickerExposure.warningText}! ${hintKeys}`
        statusAccent = COLOR.danger
      } else if (facingPickerExposure.level === 'flank') {
        statusLine = `FACE ${dirTxt} — ${facingPickerExposure.warningText}. ${hintKeys}`
        statusAccent = '#ffaa2b'
      } else {
        statusLine = `FACE ${dirTxt} — Front Secured! ${hintKeys}`
        statusAccent = COLOR.good
      }
      statusImportant = true
    } else if (hoveredMoveOa && hoveredMoveOa.triggers.length > 0 && !activeForecast) {
      const names = Array.from(new Set(hoveredMoveOa.triggers.map(t => t.attackerName))).join(' & ')
      statusLine = `${formatOpportunityWarning(hoveredMoveOa)} from ${names} — leaves Zone of Control!`
      statusAccent = hoveredMoveOa.lethal ? COLOR.danger : '#ff8c2b'
      statusImportant = true
    } else if (battle.armedTacticUid) {
      const owned = getTacticByUid(s.state.campaign, battle.armedTacticUid)
      const sp = owned ? TACTIC_BY_ID[owned.tacticId] : undefined
      if (sp) {
        statusLine = `${sp.name} (${sp.cost} AP): ${sp.desc}`
        statusAccent = RARITY_META[sp.rarity].hex
        statusImportant = true
      }
    } else if (active && battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0) {
      const sk = getHeroSkill(active, battle.armedSkillIndex)
      if (sk) {
        statusLine = `${sk.name}: ${sk.desc}`
        statusAccent = TIER_COLOR[sk.tier]
        statusImportant = true
      }
    } else if (inspected && inspected.uid !== active?.uid) {
      const threatSuffix = inspected.team === 'enemy' ? ` · MOV ${inspected.move} · RNG ${inspected.range}` : ''
      statusLine = `Inspecting ${inspected.name} - HP ${inspected.hp}/${inspected.maxHp}, ATK ${inspected.atk}, DEF ${inspected.def}, SPD ${effectiveSpeed(inspected)}${threatSuffix}`
      statusAccent = inspected.team === 'ally' ? COLOR.ally : COLOR.enemy
      statusImportant = true
    }

    const activePortrait = battleUnitPortrait(s, inspected ?? undefined)
    const roleLabel = inspected
      ? (inspected.heroId
          ? getEffectiveHeroTitle(inspected.heroId, inspected.stars, inspected.subSpecId, inspected.tier4SpecId)
          : inspected.isBoss
            ? ((inspected.bossPhase ?? 1) >= 2 ? 'Boss · Phase II' : 'Boss')
            : 'Foe')
      : ''
    const inspectedOwned = inspected?.team === 'ally' ? getHeroByUid(s.state.campaign, inspected.uid) : undefined
    const inspectedXpProgress = inspectedOwned ? heroLevelProgress(inspectedOwned.level, inspectedOwned.xp) : undefined
    const inspectedBondAssist = inspected ? computeUnitBondAssist(battle, inspected) : undefined
    const fpsShort = `${Math.round(s.perf.snapshot().fps || 60)}`

    // Top-right toolbar (Cinematic Auto-Focus: compact 2–4 button bar + spring Tools popover)
    const isEnemyPhase = battle.phase === 'enemy'
    if (isEnemyPhase && s.battleToolsOpen) s.battleToolsOpen = false
    const tbIconS = isPhone ? 44 : 30
    const tinyPhone = mobilePortrait && w <= 395
    const camYawActual = s.scene.getCameraYawActual()
    const camHeading = cameraCardinalHeading(camYawActual)
    const showUndoBtn = !isEnemyPhase && undoAvailable
    const isFastSpeed = battle.battleSpeed === 2
    const speedLabel = formatBattleSpeedLabel(battle.battleSpeed)
    const autoAvailable = battle.phase === 'player' || battle.phase === 'enemy'
    const autoOn = battle.autoBattle
    const toolsActive = s.battleToolsOpen || s.dangerZoneOn || autoOn || s.combatLogOpen || s.showPerfPanel
    const toolbarItems: LayoutNode[] = [
      ...(showUndoBtn ? [
        boxNode({
          id: 'cs-undo-move', style: { width: tinyPhone ? 44 : isPhone ? 52 : 62, height: tbIconS },
          widget: {
            type: 'button',
            label: uiCopy(vp.isTouchPrimary, 'Undo Move (Z / Backspace)', 'Undo Move'),
            disabled: !undoAvailable,
            onPress: () => { performUndoMove(s) },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'retreat', st, {
              active: undoAvailable,
              label: tinyPhone ? undefined : !vp.showKeycaps || isPhone ? 'Undo' : 'Undo Z',
              color: undoAvailable ? COLOR.accentText : undefined
            })
          }
        })
      ] : []),
      ...(advToolsUnlocked ? [
        boxNode({
          id: 'cs-speed-toggle', style: { width: tinyPhone ? 44 : isPhone ? 48 : 48, height: tbIconS },
          widget: {
            type: 'button',
            label: uiCopy(vp.isTouchPrimary, `Battle Speed ${speedLabel} (X)`, `Battle Speed ${speedLabel}`),
            selected: isFastSpeed,
            onPress: () => { handleToggleBattleSpeed(s) },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'fast-forward', st, {
              active: isFastSpeed,
              label: tinyPhone ? undefined : speedLabel,
              color: isFastSpeed ? COLOR.accentText : '#d7e6ff'
            })
          }
        })
      ] : []),
      ...(!isEnemyPhase ? [
        boxNode({
          id: 'cs-battle-tools', style: { width: isPhone ? tbIconS : 56, height: tbIconS },
          widget: {
            type: 'button',
            label: s.battleToolsOpen ? 'Close Battle Tools' : 'Battle Tools',
            selected: s.battleToolsOpen,
            onPress: () => {
              s.audio.unlock()
              s.battleToolsOpen = !s.battleToolsOpen
              if (s.battleToolsOpen) {
                s.weatherInspectorOpen = false
                s.mobileHandOpen = false
              }
              s.state.sounds.push({ kind: 'card', pitch: s.battleToolsOpen ? 1.14 : 0.94 })
              s.uiDirty = true
              s.hudRev++
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'gauge', st, {
              active: toolsActive,
              label: isPhone ? undefined : 'Tools',
              color: s.battleToolsOpen ? COLOR.accentText : undefined
            })
          }
        })
      ] : []),
      boxNode({
        id: 'cs-pause', style: { width: tbIconS, height: tbIconS },
        widget: {
          type: 'button', label: 'Pause', onPress: () => togglePauseScreen(s),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'pause', st)
        }
      })
    ]
    const tbGap = isPhone ? 4 : 6
    const tbPadX = isPhone ? 5 : 7
    const toolbarW = toolbarItems.reduce((sum, n) => sum + (typeof n.style?.width === 'number' ? n.style.width : tbIconS), 0)
      + Math.max(0, toolbarItems.length - 1) * tbGap
      + tbPadX * 2
    const topBarH = isPhone ? 52 : 42

    // Spring-animated Battle Tools Popover (holds secondary controls off the main viewport)
    const battleToolsPopoverNodes: LayoutNode[] = []
    if (s.battleToolsOpen && !isEnemyPhase) {
      const popBtnH = isPhone ? 44 : 30
      const popW = isPhone ? 196 : 216
      const popRows: LayoutNode[] = []
      if (advToolsUnlocked) {
        popRows.push(
          row({ id: 'bt-tools-r1', style: { height: popBtnH, gap: 6 } }, [
            boxNode({
              id: 'cs-auto-battle', style: { grow: 1, height: popBtnH },
              widget: {
                type: 'button',
                label: uiCopy(vp.isTouchPrimary, autoOn ? 'Stop Auto (B)' : 'Auto-Battle (B)', autoOn ? 'Stop Auto' : 'Auto-Battle'),
                selected: autoOn,
                disabled: !autoAvailable,
                onPress: () => { handleToggleAutoBattle(s); s.battleToolsOpen = false },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'auto', st, {
                  active: autoOn,
                  label: autoOn ? 'Auto ON' : 'Auto',
                  color: autoOn ? COLOR.accentText : '#9ef7d4'
                })
              }
            }),
            boxNode({
              id: 'cs-danger-zone', style: { grow: 1, height: popBtnH },
              widget: {
                type: 'button',
                label: uiCopy(vp.isTouchPrimary, s.dangerZoneOn ? 'Hide Danger (T)' : 'Danger Zone (T)', s.dangerZoneOn ? 'Hide Danger' : 'Danger Zone'),
                selected: s.dangerZoneOn,
                onPress: () => toggleDangerZone(s),
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'skull', st, {
                  active: s.dangerZoneOn,
                  label: 'Danger',
                  color: s.dangerZoneOn ? COLOR.dangerLip : '#ff9ca6'
                })
              }
            })
          ]),
          boxNode({
            id: 'cs-combat-log-toggle', style: { height: popBtnH },
            widget: {
              type: 'button',
              label: uiCopy(vp.isTouchPrimary, s.combatLogOpen ? 'Hide Log (L)' : `Combat Log (${battle.combatLog.length}) (L)`, s.combatLogOpen ? 'Hide Log' : `Combat Log (${battle.combatLog.length})`),
              selected: s.combatLogOpen,
              onPress: () => {
                s.weatherInspectorOpen = false
                s.battleToolsOpen = false
                toggleCombatLog(s)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, s.combatLogOpen ? 'Hide Combat Log' : `Combat Log (${battle.combatLog.length})`, st, { variant: 'secondary', icon: 'scroll', size: 11 }
              )
            }
          })
        )
      }
      popRows.push(
        row({ id: 'bt-tools-r2', style: { height: popBtnH, gap: 6 } }, [
          boxNode({
            id: 'cs-focus-mode', style: { grow: 1, height: popBtnH },
            widget: {
              type: 'button',
              label: uiCopy(vp.isTouchPrimary, 'Focus Mode (H)', 'Focus Mode'),
              onPress: () => {
                s.audio.unlock()
                s.battleToolsOpen = false
                s.focusMode = true
                s.state.sounds.push({ kind: 'card', pitch: 1.12 })
                s.uiDirty = true
                s.hudRev++
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'target', st, {
                label: 'Focus'
              })
            }
          }),
          boxNode({
            id: 'cs-music', style: { grow: 1, height: popBtnH },
            widget: {
              type: 'button', label: s.audio.isMusicEnabled() ? 'Music On' : 'Music Off', onPress: () => toggleMusic(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'music', st, {
                active: s.audio.isMusicEnabled(),
                label: s.audio.isMusicEnabled() ? 'Music' : 'Muted'
              })
            }
          })
        ])
      )
      if (!isPhone) {
        popRows.push(
          row({ id: 'bt-tools-cam', style: { height: popBtnH, gap: 5 } }, [
            boxNode({
              id: 'tb-cam-l', style: { grow: 1, height: popBtnH },
              widget: {
                type: 'button', label: 'Rotate Left (Q)',
                onPress: () => { s.scene.snapCameraYaw(-1); s.uiDirty = true; s.hudRev++ },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'rotate-left', st, { label: 'Q' })
              }
            }),
            boxNode({
              id: 'tb-cam-compass', style: { width: 34, height: popBtnH },
              widget: {
                type: 'button', label: `Reset North (0)`,
                onPress: () => { s.scene.setCameraYaw(0); s.uiDirty = true; s.hudRev++ },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawCameraCompassButton(ctx, rect, camYawActual, camHeading, st)
              }
            }),
            boxNode({
              id: 'tb-cam-r', style: { grow: 1, height: popBtnH },
              widget: {
                type: 'button', label: 'Rotate Right (E)',
                onPress: () => { s.scene.snapCameraYaw(1); s.uiDirty = true; s.hudRev++ },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'rotate-right', st, { label: 'E' })
              }
            }),
            boxNode({
              id: 'cs-perf', style: { width: 52, height: popBtnH },
              widget: {
                type: 'button', label: `${fpsShort} FPS`, selected: s.showPerfPanel, onPress: () => togglePerfOverlay(s),
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'gauge', st, {
                  active: s.showPerfPanel,
                  label: fpsShort,
                  color: s.showPerfPanel ? COLOR.good : undefined
                })
              }
            })
          ])
        )
      }
      battleToolsPopoverNodes.push(
        column({
          id: 'battle-tools-popover',
          transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
          style: {
            anchor: 'top-right',
            width: popW,
            inset: [isPhone ? 6 : 8, topBarH + 12],
            padding: 8,
            gap: 6,
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 3 })
          }
        }, popRows)
      )
    }

    // Mobile Tactic Hand Toggle Button (keeps battlefield spacious on phones!)
    const handCount = battle.hand.length
    const hasAffordableCard = isPlayerTurn && battle.hand.some(uid => {
      const owned = getTacticByUid(s.state.campaign, uid)
      const sp = owned ? TACTIC_BY_ID[owned.tacticId] : undefined
      return Boolean(sp && battle.ap >= sp.cost)
    })
    const buildCardsToggle = (btnW: number, btnH: number): LayoutNode => boxNode({
      id: 'cs-toggle-hand',
      style: { width: btnW, height: btnH },
      widget: {
        type: 'button',
        label: s.mobileHandOpen ? 'Hide Cards' : `Cards (${handCount})`,
        selected: s.mobileHandOpen || Boolean(battle.armedTacticUid),
        onPress: () => {
          s.audio.unlock()
          s.mobileHandOpen = !s.mobileHandOpen
          if (s.mobileHandOpen) s.lockedForecastCell = null
          s.uiDirty = true
          s.hudRev++
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          s.mobileHandOpen ? 'Hide' : mobilePortrait ? `${handCount}` : `Cards ${handCount}`,
          st,
          {
            variant: s.mobileHandOpen || Boolean(battle.armedTacticUid) ? 'primary' : hasAffordableCard ? 'success' : 'secondary',
            icon: s.mobileHandOpen ? undefined : 'cards',
            size: mobilePortrait ? 13 : 12
          }
        )
      }
    })

    // Bottom Dock (Pre-Battle Deployment Bar OR Active Combat Dock)
    let dockNode: LayoutNode
    let dockH: number

    if (isDeployPhase) {
      const deployAllies = battle.units.filter(u => u.alive && u.team === 'ally')
      const chipH = isPhone ? 46 : 54
      const deployChips: LayoutNode[] = deployAllies.map((ally, idx) => boxNode({
        id: `deploy-hero-${idx}`,
        style: { grow: 1, height: chipH },
        widget: {
          type: 'button',
          label: ally.name,
          selected: battle.selectedUnitUid === ally.uid,
          onPress: () => {
            s.audio.unlock()
            battle.selectedUnitUid = ally.uid
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawDeployHeroChip(ctx, rect, {
            name: ally.name,
            facing: ally.facing,
            portrait: battleUnitPortrait(s, ally),
            selected: battle.selectedUnitUid === ally.uid,
            compact: isPhone
          }, st)
        }
      }))

      const rotateBtn = boxNode({
        id: 'cs-deploy-rotate',
        style: { width: mobilePortrait ? 92 : isPhone ? 96 : 124, height: chipH },
        widget: {
          type: 'button',
          label: uiCopy(vp.isTouchPrimary, 'Rotate Facing (F)', 'Rotate Facing'),
          onPress: () => { rotateSelectedDeployUnit(s) },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, uiCopy(vp.isTouchPrimary, isPhone ? 'Rotate' : 'Rotate (F)', 'Rotate'), st, { variant: 'secondary', icon: 'rotate-right', size: isPhone ? 12 : 13 }
          )
        }
      })

      const startBtn = boxNode({
        id: 'cs-start-battle',
        style: { width: mobilePortrait ? 132 : isPhone ? 132 : 176, height: chipH },
        widget: {
          type: 'button',
          label: 'Start Battle',
          primary: true,
          onPress: () => { confirmDeployAndStart(s) },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, isPhone ? 'Start Battle' : 'Start Battle', st, { variant: 'primary', icon: 'sword', size: isPhone ? 13 : 14 }
          )
        }
      })

      if (mobilePortrait) {
        dockH = chipH * 2 + 22
        dockNode = column({
          id: 'battle-dock',
          style: { anchor: 'bottom', width: w - 12, height: dockH, inset: 6, padding: 7, gap: 6, respectSafeArea: true },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4 })
          }
        }, [
          row({ id: 'deploy-heroes-row', style: { height: chipH, gap: 6 } }, deployChips),
          row({ id: 'deploy-actions-row', style: { height: chipH, gap: 6 } }, [
            rotateBtn,
            boxNode({
              id: 'cs-start-battle',
              style: { grow: 1, height: chipH },
              widget: {
                type: 'button',
                label: 'Start Battle',
                primary: true,
                onPress: () => { confirmDeployAndStart(s) },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Start Battle', st, { variant: 'primary', icon: 'sword', size: 13 }
                )
              }
            })
          ])
        ])
      } else {
        dockH = chipH + 18
        const safeHoriz = vp.safeArea.left + vp.safeArea.right
        const dockW = Math.min(w - Math.max(20, safeHoriz + 12), 960)
        dockNode = row({
          id: 'battle-dock',
          style: { anchor: 'bottom', width: dockW, height: dockH, inset: isPhone ? 6 : 10, padding: 8, gap: 8, align: 'center', respectSafeArea: true },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.xl, lipH: 5 })
          }
        }, [
          ...deployChips,
          rotateBtn,
          startBtn
        ])
      }
    } else if (isEnemyPhase) {
      // Cinematic Enemy-Turn Auto-Duck (all viewports): swap full dock for a minimal floating acting pill
      dockH = 38
      const enemyLabel = active && active.team === 'enemy' ? `${active.name} — Acting` : 'Enemy Turn'
      dockNode = boxNode({
        id: 'battle-enemy-acting-pill',
        transition: { preset: 'slideUp', spring: 'snappy', distance: 20 },
        style: {
          anchor: 'bottom',
          width: Math.min(w - 28, 260),
          height: dockH,
          inset: isPhone ? 8 : 12,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawPanel(ctx, rect, { r: 19, lipH: 2, fill: '#2a1426e8', fillBot: '#180c18f0' })
            drawText(ctx, `⚔  ${enemyLabel}`, rect.x + rect.width * 0.5, rect.y + rect.height * 0.5 + 4, {
              size: 11.5,
              weight: 900,
              color: '#ffb4c2',
              align: 'center',
              maxW: rect.width - 24,
              display: true
            })
          }
        }
      })
    } else if (mobilePortrait) {
      const topRowH = 54
      const skillRowH = 52
      dockH = topRowH + skillRowH + 20
      const skillTiles = buildSkillTiles(skillRowH)
      const skillRowContent: LayoutNode[] = skillTiles.length > 0
        ? skillTiles
        : [boxNode({
            id: 'sk-enemy-wait',
            style: { grow: 1, height: skillRowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, 'Enemy acting...', COLOR.enemy)
            }
          })]

      dockNode = column({
        id: 'battle-dock',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 28 },
        style: { anchor: 'bottom', width: w - 12, height: dockH, inset: 6, padding: 7, gap: 6, respectSafeArea: true },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4 })
        }
      }, [
        row({ id: 'dock-m-top', style: { height: topRowH, gap: 6 } }, [
          boxNode({
            id: 'dock-hero-plate', style: { grow: 1, height: topRowH },
            widget: {
              type: 'button',
              label: inspected ? `${inspected.name} Info` : 'Unit Info',
              onPress: () => {
                if (!inspected) return
                const stList: string[] = []
                if (inspected.shield > 0) stList.push(`Shield ${inspected.shield}`)
                if (inspected.tauntTurns > 0) stList.push(`Taunt ${inspected.tauntTurns}t`)
                if (inspected.hasteTurns > 0) stList.push(`Haste ${inspected.hasteTurns}t`)
                if (inspected.empowerTurns > 0) stList.push(`Empower ${inspected.empowerTurns}t`)
                if (inspected.burnTurns > 0) stList.push(`Burn ${inspected.burnTurns}t`)
                if (inspected.slowTurns > 0) stList.push(`Slow ${inspected.slowTurns}t`)
                if (inspected.stunTurns > 0) stList.push(`Stun ${inspected.stunTurns}t`)
                if (inspected.poisonStacks > 0) stList.push(`Poison x${inspected.poisonStacks}`)
                const passiveInfo = inspected.heroId ? getHeroPassive(inspected.heroId) : null
                const statusPart = stList.length > 0 ? ` · ${stList.join(', ')}` : ''
                const passivePart = passiveInfo ? ` · ${passiveInfo.name}` : ''
                showBattleTouchInfo(s, `${inspected.name}: HP ${inspected.hp}/${inspected.maxHp} · ATK ${inspected.atk} · DEF ${inspected.def} · SPD ${effectiveSpeed(inspected)}${statusPart}${passivePart}`)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawUnitCard(
                ctx, rect, inspected, activePortrait, inspected ? effectiveSpeed(inspected) : 0, roleLabel, inspectedXpProgress, inspectedBondAssist
              )
            }
          }),
          boxNode({
            id: 'cs-end-turn', style: { width: 84, height: topRowH },
            widget: {
              type: 'button',
              label: !isPlayerTurn ? 'Enemy' : facingPickerButtonMeta ? `Confirm Face ${facingPickerButtonMeta.facing.toUpperCase()}` : ctBonus > 0 ? `Wait (+${ctBonus} CT)` : 'End Turn',
              primary: isPlayerTurn,
              disabled: !isPlayerTurn,
              onPress: () => endBattleTurn(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEndTurnButton(ctx, rect, { isPlayerTurn, ctBonus, facingPicker: facingPickerButtonMeta, hideKeycap: !vp.showKeycaps, isTouch: vp.isTouchPrimary }, st)
            }
          })
        ]),
        row({ id: 'dock-m-skills', style: { height: skillRowH, gap: 5 } }, [
          boxNode({
            id: 'dock-ap', style: { width: 36, height: skillRowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawApMeter(ctx, rect, battle.ap, battle.maxAp)
            }
          }),
          ...skillRowContent,
          buildCardsToggle(58, skillRowH)
        ])
      ])
    } else if (mobileLandscape) {
      dockH = 76
      const innerH = 62
      const skillTiles = buildSkillTiles(innerH)
      const skillRowContent: LayoutNode[] = skillTiles.length > 0
        ? skillTiles
        : [boxNode({
            id: 'sk-enemy-wait',
            style: { grow: 1, height: innerH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, 'Enemy acting...', COLOR.enemy)
            }
          })]

      const safeHoriz = vp.safeArea.left + vp.safeArea.right
      dockNode = row({
        id: 'battle-dock',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 28 },
        style: { anchor: 'bottom', width: Math.min(w - Math.max(14, safeHoriz + 12), 820), height: dockH, inset: 6, padding: 7, gap: 6, align: 'center', respectSafeArea: true },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4 })
        }
      }, [
        boxNode({
          id: 'dock-hero-plate', style: { width: 174, height: innerH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawUnitCard(
              ctx, rect, inspected, activePortrait, inspected ? effectiveSpeed(inspected) : 0, roleLabel, inspectedXpProgress, inspectedBondAssist
            )
          }
        }),
        boxNode({
          id: 'dock-ap', style: { width: 38, height: innerH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawApMeter(ctx, rect, battle.ap, battle.maxAp)
          }
        }),
        row({ id: 'dock-ml-skills', style: { grow: 1, height: innerH, gap: 5 } }, skillRowContent),
        buildCardsToggle(88, innerH),
        boxNode({
          id: 'cs-end-turn', style: { width: 88, height: innerH },
          widget: {
            type: 'button',
            label: !isPlayerTurn ? 'Enemy' : facingPickerButtonMeta ? `Confirm Face ${facingPickerButtonMeta.facing.toUpperCase()}` : ctBonus > 0 ? `Wait (+${ctBonus} CT)` : 'End Turn',
            primary: isPlayerTurn,
            disabled: !isPlayerTurn,
            onPress: () => endBattleTurn(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEndTurnButton(ctx, rect, { isPlayerTurn, ctBonus, facingPicker: facingPickerButtonMeta, hideKeycap: !vp.showKeycaps, isTouch: vp.isTouchPrimary }, st)
          }
        })
      ])
    } else {
      // Compact single-row floating action dock on desktop (Tactic Hand opens cleanly via Cards spring drawer)
      dockH = 84
      const innerH = 68
      const skillTiles = buildSkillTiles(innerH)
      const skillRowContent: LayoutNode[] = skillTiles.length > 0
        ? skillTiles
        : [boxNode({
            id: 'sk-enemy-wait',
            style: { grow: 1, height: innerH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(
                ctx,
                rect,
                inspected ? `${inspected.name} is moving...` : 'Enemy Vanguard is moving...',
                COLOR.enemy
              )
            }
          })]

      const dockW = Math.min(w - 20, 880)
      dockNode = row({
        id: 'battle-dock',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 30 },
        style: { anchor: 'bottom', width: dockW, height: dockH, inset: 10, padding: 8, gap: 8, align: 'center', respectSafeArea: true },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.xl, lipH: 4 })
        }
      }, [
        boxNode({
          id: 'dock-hero-plate',
          style: { width: narrow ? 168 : 196, height: innerH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawUnitCard(
              ctx, rect, inspected, activePortrait, inspected ? effectiveSpeed(inspected) : 0, roleLabel, inspectedXpProgress, inspectedBondAssist
            )
          }
        }),
        boxNode({
          id: 'dock-ap',
          style: { width: 40, height: innerH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawApMeter(ctx, rect, battle.ap, battle.maxAp)
          }
        }),
        row({ id: 'dock-skills', style: { grow: 1, height: innerH, gap: 6 } }, skillRowContent),
        buildCardsToggle(narrow ? 82 : 94, innerH),
        boxNode({
          id: 'cs-end-turn',
          style: { width: narrow ? 92 : 106, height: innerH },
          widget: {
            type: 'button',
            label: !isPlayerTurn ? 'Enemy...' : facingPickerButtonMeta ? `Confirm Face ${facingPickerButtonMeta.facing.toUpperCase()}` : ctBonus > 0 ? `Wait (+${ctBonus} CT)` : 'End Turn',
            primary: isPlayerTurn,
            disabled: !isPlayerTurn,
            onPress: () => endBattleTurn(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEndTurnButton(ctx, rect, { isPlayerTurn, ctBonus, facingPicker: facingPickerButtonMeta, hideKeycap: !vp.showKeycaps, isTouch: vp.isTouchPrimary }, st)
          }
        })
      ])
    }

    // Floating Tactic Hand Drawer (shared on both desktop & mobile — springs up cleanly on demand!)
    const phoneHandNodes: LayoutNode[] = []
    if (!isEnemyPhase && s.mobileHandOpen) {
      const cardH = mobileLandscape ? 122 : 128
      const cards = buildHandNodes(cardH)
      const drawerW = mobilePortrait ? w - 12 : Math.min(w - 24, 560)
      const useTwoRows = mobilePortrait && cards.length >= 3
      const cardRows: LayoutNode[] = useTwoRows
        ? [
            row({ id: 'hand-r1', style: { height: cardH, gap: 8 } }, cards.slice(0, 2)),
            row({ id: 'hand-r2', style: { height: cardH, gap: 8 } }, cards.slice(2))
          ]
        : [row({ id: 'dock-hand', style: { height: cardH, gap: 8 } }, cards)]
      phoneHandNodes.push(
        column({
          id: 'mobile-hand-drawer',
          transition: { preset: 'slideUp', spring: 'sheet', distance: 28 },
          style: {
            anchor: 'bottom',
            width: drawerW,
            inset: [6, dockH + 12],
            padding: [10, 10],
            gap: 8,
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
          }
        }, [
          row({ id: 'mh-head', style: { height: 24, gap: 8, align: 'center' } }, [
            boxNode({
              id: 'mh-title', style: { grow: 1, height: 24 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                  ctx, rect, `TACTIC HAND  -  ${battle.ap}/${battle.maxAp} AP`, { size: 11, weight: 900, color: COLOR.accentHi, display: true }
                )
              }
            }),
            boxNode({
              id: 'cs-close-hand', style: { width: 64, height: 24 },
              widget: {
                type: 'button',
                label: 'Close',
                onPress: () => { s.mobileHandOpen = false; s.uiDirty = true; s.hudRev++ },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Close', st, { variant: 'secondary', size: 11 })
              }
            })
          ]),
          ...cardRows
        ])
      )
    }

    // Floating Pre-Attack Combat Forecast Card ("X -> Y", dmg/crit/KO + Strike vs Skill comparison!)
    const forecastNodes: LayoutNode[] = []
    if (activeForecast && !s.mobileHandOpen) {
      const fc = activeForecast
      const isLocked = s.lockedForecastCell !== null
      const fcCompact = isPhone
      const fcW = mobilePortrait ? w - 12 : mobileLandscape ? 316 : 332
      const attUnit = fc.attackerUid ? getUnitByUid(battle, fc.attackerUid) : undefined
      const tgtUnit = fc.targetUid ? battle.units.find(u => u.uid === fc.targetUid) : undefined
      const attPortrait = attUnit
        ? battleUnitPortrait(s, attUnit)
        : (fc.attackerHeroId ? s.portraits[fc.attackerHeroId] : undefined)
      const tgtPortrait = fc.targetTeam === 'none'
        ? undefined
        : tgtUnit
          ? battleUnitPortrait(s, tgtUnit)
          : s.portraits[fc.targetHeroId ?? fc.targetEnemyId ?? 'goblin']
      const hasCounterStrip = !fc.emptyTileTarget && fc.isOffensive && (
        Boolean(fc.canCounter && (fc.counterDmg ?? 0) > 0) ||
        fc.counterAvoidReason === 'flank' ||
        fc.counterAvoidReason === 'backstab'
      )
      const mainH = (fcCompact ? 96 : 104) + (hasCounterStrip ? 22 : 0)

      const altRows: LayoutNode[] = []
      if (fc.alternatives.length > 1) {
        for (let i = 0; i < fc.alternatives.length; i += 2) {
          const slice = fc.alternatives.slice(i, i + 2)
          const rowItems: LayoutNode[] = slice.map((alt, j) => boxNode({
            id: `fc-alt-${i + j}`,
            style: { grow: 1, height: 28 },
            widget: {
              type: 'button',
              label: `${alt.name} ${alt.normalDmg}`,
              selected: alt.active,
              onPress: () => {
                s.audio.unlock()
                // Keep target locked so clicking a comparison chip switches live between Strike & Skill!
                s.lockedForecastCell = { col: fc.targetCol, row: fc.targetRow }
                armSkill(s.state, alt.skillIndex)
                s.uiDirty = true
                s.hudRev++
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawForecastAltChip(ctx, rect, alt, st, { hideKeycap: !vp.showKeycaps })
            }
          }))
          if (rowItems.length === 1) rowItems.push(spacerNode(1))
          altRows.push(row({ id: `fc-alt-row-${i}`, style: { height: 28, gap: 6 } }, rowItems))
        }
      }

      const isHelpful = fc.isRevive || (!fc.isOffensive && fc.targetTeam === 'ally')
      const confirmLabel = fc.friendlyFire
        ? 'Friendly Fire!'
        : fc.isRevive
          ? (fc.mode === 'tactic' ? 'Revive Hero!' : fc.requiresMove ? 'Move & Revive!' : 'Revive Hero!')
          : fc.emptyTileTarget
            ? 'Cast on Space'
            : isHelpful
              ? (fc.mode === 'tactic' ? 'Use Card' : 'Cast')
              : fc.requiresMove
                ? (fc.mode === 'skill' ? 'Move & Cast!' : 'Move & Strike!')
                : (fc.mode === 'skill' ? 'Cast Skill!' : fc.mode === 'tactic' ? 'Cast Card!' : 'Strike!')

      const fcChildren: LayoutNode[] = [
        boxNode({
          id: 'fc-main',
          style: { height: mainH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawCombatForecast(ctx, rect, fc, {
              attackerPortrait: attPortrait,
              targetPortrait: tgtPortrait,
              compact: fcCompact,
              locked: isLocked,
              isTouch: vp.isTouchPrimary
            })
          }
        }),
        ...altRows
      ]

      if (isLocked) {
        const confirmRowH = isPhone ? 44 : 34
        fcChildren.push(
          row({ id: 'fc-confirm-row', style: { height: confirmRowH, gap: 6 } }, [
            boxNode({
              id: 'cs-cancel-attack', style: { width: 82, height: confirmRowH },
              widget: {
                type: 'button',
                label: 'Cancel',
                onPress: () => {
                  s.lockedForecastCell = null
                  s.uiDirty = true
                  s.hudRev++
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Cancel', st, { variant: 'secondary', size: 12 })
              }
            }),
            boxNode({
              id: 'cs-confirm-attack', style: { grow: 1, height: confirmRowH },
              widget: {
                type: 'button',
                label: confirmLabel,
                primary: true,
                onPress: () => {
                  s.audio.unlock()
                  confirmLockedForecast(s)
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx,
                  rect,
                  confirmLabel,
                  st,
                  {
                    variant: fc.friendlyFire ? 'danger' : isHelpful ? 'success' : fc.lethalNormal ? 'danger' : 'primary',
                    icon: isHelpful ? 'heart' : fc.emptyTileTarget ? 'target' : 'sword',
                    size: 13
                  }
                )
              }
            })
          ])
        )
      }

      forecastNodes.push(
        column({
          id: 'combat-forecast',
          transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
          style: mobilePortrait
            ? { anchor: 'bottom', width: fcW, inset: [6, dockH + 12], padding: 6, gap: 6, respectSafeArea: true }
            : { anchor: 'top-right', width: fcW, inset: [8, topBarH + 14], padding: 6, gap: 6, respectSafeArea: true },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: '#1f2b4a', fillBot: '#141c33' })
          }
        }, fcChildren)
      )
    }

    const topLeftW = mobilePortrait
      ? Math.max(82, w - toolbarW - 26)
      : mobileLandscape
        ? 200
        : Math.min(264, Math.max(176, w - toolbarW - 36))
    const phonePillW = Math.min(w - 16, mobilePortrait ? 186 : 172)
    const phonePillH = 34
    const usePhoneTurnPill = isPhone
  return { usePhoneTurnPill, topLeftW, phonePillW, toolbarW, topBarH, phonePillH, isEnemyPhase, statusImportant, dockH, toolbarItems, facingPickerState, statusLine, statusAccent, battleToolsPopoverNodes, forecastNodes, phoneHandNodes, dockNode }
}
