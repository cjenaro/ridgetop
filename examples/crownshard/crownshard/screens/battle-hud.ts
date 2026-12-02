import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { WEATHER_SPECS, cancelAutoBattle, cancelWaitFacingPicker, computeZocPerimeterTiles, effectiveSpeed, formatBossTelegraphHudSummary, formatCoverTooltip, formatWeatherHudLabel, getAct1StageMechanicStatus, getActiveDiscoveryTip, getMaxCombatLogScroll, getObjectiveProgressText, getTelegraphsAtCell, getUnitByUid, isEnemyShrouded, previewTurnOrderAfterAction, selectHeroByUid } from '../simulation.ts'
import { cellHeightLevel } from '../types.ts'
import type { TurnOrderActionPreview } from '../types.ts'
import { drawAutoBattlePill, drawBattleBanterToast, drawBossTelegraphBanner, drawButton, drawChallengeHudBadges, drawCombatLogPanel, drawDiscoveryTipCard, drawEndlessBlessingsHudPill, drawHintPill, drawIconButton, drawObjectiveBadge, drawPanel, drawPortraitTile, drawText, drawTimelineBg, drawToolbarBg, drawTurnOrderCallout, drawTurnOrderPreviewBanner, drawTurnTimelinePreviewOverlay, drawTurnToken, drawWeatherDetailCard, drawWeatherHudPill, COLOR, RADIUS } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import { areAdvancedBattleToolsUnlocked } from '../progression-unlocks.ts'
import { getDiscoveryTipBody, getDiscoveryTipHotkey } from '../discovery-tips.ts'
import type { DiscoveryTipSpec } from '../discovery-tips.ts'
import { TERRAIN_LABEL, getViewportProfile, battleUnitPortrait, skipAllTipsNow, dismissCurrentDiscoveryTip } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'
import { buildExitFocusPill } from './overlays.ts'
import { resolveActiveForecast, resolveTurnActionPreviewKind, scrollCombatLog } from '../app/battle-controller.ts'
import { buildBattleDockSection } from './battle-dock.ts'

export type ScreenSession = CrownshardSession

  // =========================================================================
  // BATTLE HUD (DESKTOP, TABLET, PHONE PORTRAIT, & PHONE LANDSCAPE)
  // =========================================================================

  export function buildBattleTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const battle = s.state.battle
    if (!battle) return overlay({ id: 'root', style: { anchor: 'fill' } }, [])

    // Focus Mode (ridgetop-5hr.10): unobstructed 3D battlefield + single safe-area >=44pt Exit Focus pill
    if (s.focusMode) {
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [buildExitFocusPill(s, vp)])
    }

    const mobilePortrait = vp.isPortraitPhone
    const mobileLandscape = vp.isLandscapePhone
    const isPhone = vp.isPhone
    const narrow = w < 1080
    const advToolsUnlocked = areAdvancedBattleToolsUnlocked(s.state.campaign)
    const active = getUnitByUid(battle, battle.activeUnitUid)
    const inspected = getUnitByUid(battle, battle.selectedUnitUid) ?? active
    const isDeployPhase = battle.phase === 'deploy'
    const isPlayerTurn = battle.phase === 'player' && Boolean(active && active.team === 'ally')
    const activeForecast = resolveActiveForecast(s)

    // 1. Top Turn-Order Token Strip (with Hover Spotlight + CT Shift Preview!)
    const maxSlots = mobilePortrait ? 5 : mobileLandscape ? 5 : w < 1380 ? 5 : 7
    const tokenW = mobilePortrait ? 42 : mobileLandscape ? 38 : 50
    const tokenH = mobilePortrait ? 46 : mobileLandscape ? 42 : 60
    const ctPreviewKind = !s.hoveredTurnUnitUid ? resolveTurnActionPreviewKind(s, activeForecast) : null
    const ctPreview: TurnOrderActionPreview | null = ctPreviewKind
      ? previewTurnOrderAfterAction(battle, ctPreviewKind, maxSlots)
      : null
    const waitComparison: TurnOrderActionPreview | null = ctPreview && ctPreview.ctSaved === 0
      ? previewTurnOrderAfterAction(battle, 'wait', maxSlots)
      : null
    const projectedBarSlot = ctPreview && ctPreview.projectedIndex >= 0
      ? Math.min(maxSlots - 1, 1 + ctPreview.projectedIndex)
      : -1
    const baselineBarSlot = ctPreview && ctPreview.slotsGained > 0 && ctPreview.baselineIndex >= 0
      ? 1 + ctPreview.baselineIndex
      : -1
    const timelineNodes: LayoutNode[] = battle.turnOrder.slice(0, maxSlots).map((entry, idx) => {
      const unit = getUnitByUid(battle, entry.uid)
      const pKey = entry.heroId ?? entry.enemyId ?? 'knight'
      const icon = unit ? battleUnitPortrait(s, unit) : s.portraits[pKey]
      const isProjectedLanding = Boolean(ctPreview && !entry.isCurrent && idx === projectedBarSlot)
      const tokenOpts = {
        spotlighted: Boolean(s.hoveredTurnUnitUid && entry.uid === s.hoveredTurnUnitUid),
        dimmed: Boolean(s.hoveredTurnUnitUid && entry.uid !== s.hoveredTurnUnitUid),
        projectedSlot: isProjectedLanding,
        projectedBadge: isProjectedLanding && ctPreview
          ? (ctPreview.ctSaved > 0 ? `+${ctPreview.ctSaved} CT` : `#${ctPreview.projectedIndex + 1}`)
          : undefined,
        projectedAccent: ctPreview ? (ctPreview.ctSaved > 0 ? COLOR.ap : '#ff9a44') : undefined,
        wasBaselineSlot: Boolean(ctPreview && ctPreview.slotsGained > 0 && idx === baselineBarSlot && idx < maxSlots)
      }
      return boxNode({
        id: `tl-${idx}`,
        style: { width: tokenW, height: tokenH },
        widget: {
          type: 'button',
          label: entry.name,
          selected: entry.isCurrent,
          onPress: () => {
            const clickedUnit = getUnitByUid(battle, entry.uid)
            if (clickedUnit && isEnemyShrouded(battle, clickedUnit)) return
            s.lockedForecastCell = null
            s.pendingOaMoveCell = null
            s.inspectedTileCell = null
            selectHeroByUid(s.state, entry.uid)
            if (vp.isTouchPrimary) {
              if (s.hoveredTurnUnitUid === entry.uid) {
                s.hoveredTurnUnitUid = null
                s.hoveredTurnSlotIdx = -1
              } else {
                s.hoveredTurnUnitUid = entry.uid
                s.hoveredTurnSlotIdx = idx
              }
              s.scene.setSpotlightUnit(s.hoveredTurnUnitUid)
            }
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTurnToken(ctx, rect, entry, icon, st, tokenOpts)
        }
      })
    })
    const timelineW = timelineNodes.length * tokenW + Math.max(0, timelineNodes.length - 1) * 5 + 18

    // 2. Active Hero Skills (1, 2, 3, 4)
    const { usePhoneTurnPill, topLeftW, phonePillW, toolbarW, topBarH, phonePillH, isEnemyPhase, statusImportant, dockH, toolbarItems, facingPickerState, statusLine, statusAccent, battleToolsPopoverNodes, forecastNodes, phoneHandNodes, dockNode } = buildBattleDockSection({ s, vp, battle, active, inspected, isPlayerTurn, isDeployPhase, activeForecast, advToolsUnlocked, isPhone, mobilePortrait, mobileLandscape, narrow, w })
    const singleTopRow = usePhoneTurnPill
      ? (mobileLandscape && topLeftW + phonePillW + toolbarW + 32 <= w)
      : (!mobilePortrait && topLeftW + timelineW + toolbarW + 48 <= w)
    const phonePillInset: [number, number] = singleTopRow
      ? [6, 8]
      : [6, topBarH + 10]
    const timelineInset: [number, number] = usePhoneTurnPill
      ? [6, phonePillInset[1] + phonePillH + 4]
      : singleTopRow
        ? [6, 8]
        : [8, topBarH + 12]
    const showFullTimeline = !usePhoneTurnPill || s.turnTimelineExpanded
    // Auto-hide hint ribbon during idle player turns; show only for active modal states (Facing, OA, Deploy, Armed Skill/Card)
    const showHintPill = !isEnemyPhase && !activeForecast && !s.mobileHandOpen && !s.inspectedTileCell && statusImportant

    const objText = getObjectiveProgressText(battle)
    const objUrgent = Boolean(
      battle.objective.protectBreached ||
      (battle.objective.turnLimit !== undefined && battle.objective.turnLimit - battle.objective.roundsElapsed <= 2)
    )
    const edgeX = isPhone ? 6 : 8
    const objBadgeH = isPhone ? 28 : 32
    const objBadgeW = mobilePortrait ? Math.min(w - toolbarW - 24, 210) : mobileLandscape ? 204 : 244
    const hasChallengeBadge = !isEnemyPhase && battle.phase === 'deploy' && (battle.difficultyTier !== 'normal' || battle.mutators.length > 0)
    const challengeBadgeH = isPhone ? 24 : 27
    const activeEndlessBlessings = battle.endlessWave > 0 ? (battle.endlessBlessings ?? []) : []
    const hasEndlessBlessingsHud = !isEnemyPhase && battle.phase === 'deploy' && activeEndlessBlessings.length > 0
    const endlessBlessingsH = isPhone ? 24 : 27
    const rawStageMechanicHud = getAct1StageMechanicStatus(battle)
    const stageMechanicHud = rawStageMechanicHud?.urgent ? rawStageMechanicHud : null
    const stageMechanicH = isPhone ? 24 : 26
    const bossTelegraphHud = formatBossTelegraphHudSummary(battle.bossTelegraphs, isPhone)
    const bossTelegraphH = isPhone ? 26 : 30
    const bossTelegraphW = mobilePortrait
      ? Math.min(w - 16, 268)
      : mobileLandscape
        ? Math.min(w - 24, 248)
        : Math.min(w - 24, 320)
    const autoPillH = isPhone ? 24 : 26

    // Clean top-left stack: Objective sits directly at top-left (Chapter+Gold removed from battle),
    // with Weather pill compactly underneath and secondary pills tucked into Tools or Deploy.
    let leftStackY = edgeX
    const objBadgeY = leftStackY
    if (!isEnemyPhase) leftStackY += objBadgeH + 6
    const bossTelegraphY = leftStackY
    if (bossTelegraphHud) leftStackY += bossTelegraphH + 6
    const stageMechanicY = leftStackY
    if (stageMechanicHud) leftStackY += stageMechanicH + 6
    const challengeBadgeY = leftStackY
    if (hasChallengeBadge) leftStackY += challengeBadgeH + 6
    const endlessBlessingsY = leftStackY
    if (hasEndlessBlessingsHud) leftStackY += endlessBlessingsH + 6
    const autoPillY = leftStackY
    if (battle.autoBattle) leftStackY += autoPillH + 6

    // Combat Log is now opened via Tools popover (or L hotkey); Weather pill sits cleanly under Objective
    const combatLogEntries = battle.combatLog
    const logEdgeX = edgeX
    const logToggleH = isPhone ? 28 : 26
    const logToggleY = leftStackY
    const weatherPillX = logEdgeX
    const weatherPillW = mobilePortrait
      ? Math.min(114, Math.max(86, w - weatherPillX - 180))
      : isPhone
        ? Math.min(134, Math.max(92, w - weatherPillX - 16))
        : Math.min(196, Math.max(122, objBadgeW))
    const showWeatherDetail = !isEnemyPhase && s.weatherInspectorOpen && !s.combatLogOpen && !s.mobileHandOpen
    if (!isEnemyPhase) leftStackY += logToggleH + 6
    const weatherDetailY = leftStackY
    const weatherDetailH = isPhone ? 90 : 94
    const weatherDetailW = isPhone
      ? Math.min(w - 20, 268)
      : Math.min(w - 24, 304)
    if (showWeatherDetail) {
      leftStackY += weatherDetailH + 6
    }

    const combatLogPanelNodes: LayoutNode[] = []
    if (advToolsUnlocked && s.combatLogOpen && !s.mobileHandOpen) {
      const logPanelW = mobilePortrait
        ? Math.min(w - 16, 336)
        : mobileLandscape
          ? Math.min(w - 24, 320)
          : narrow
            ? Math.min(308, w - 24)
            : 344
      const logPanelY = leftStackY
      const bottomClearance = dockH + (isPhone ? 46 : 52)
      const maxPanelH = Math.max(mobileLandscape ? 76 : 114, h - bottomClearance - logPanelY)
      const logPanelH = Math.min(mobileLandscape ? 168 : isPhone ? 206 : 232, maxPanelH)
      leftStackY = logPanelY + logPanelH + 6
      const logHeaderH = isPhone ? 38 : 28
      const logRowH = isPhone ? 20 : 22
      const logVisibleRows = Math.max(mobileLandscape && logPanelH < 100 ? 2 : 3, Math.floor((logPanelH - logHeaderH - 14) / logRowH))
      const logMaxScroll = getMaxCombatLogScroll(combatLogEntries.length, logVisibleRows)
      if (s.combatLogScroll > logMaxScroll) s.combatLogScroll = logMaxScroll
      const logBtnS = isPhone ? 34 : 22

      combatLogPanelNodes.push(
        column({
          id: 'combat-log-panel',
          transition: { preset: 'slideRight', spring: 'sheet', distance: 26 },
          style: {
            anchor: 'top-left',
            width: logPanelW,
            height: logPanelH,
            inset: [logEdgeX, logPanelY],
            padding: [3, isPhone ? 6 : 8],
            gap: 0,
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawCombatLogPanel(ctx, rect, combatLogEntries, {
              scrollOffset: s.combatLogScroll,
              visibleRows: logVisibleRows,
              compact: isPhone,
              headerControlsWidth: logBtnS * 3 + 12
            })
          }
        }, [
          row({ id: 'combat-log-header-bar', style: { height: logHeaderH - 4, gap: 4, align: 'center' } }, [
            spacerNode(1),
            boxNode({
              id: 'cs-log-up',
              style: { width: logBtnS, height: logBtnS },
              widget: {
                type: 'button',
                label: 'Scroll Combat Log Up',
                disabled: s.combatLogScroll >= logMaxScroll,
                onPress: () => scrollCombatLog(s, 2, logVisibleRows),
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'chevron-up', st)
              }
            }),
            boxNode({
              id: 'cs-log-down',
              style: { width: logBtnS, height: logBtnS },
              widget: {
                type: 'button',
                label: 'Scroll Combat Log Down',
                disabled: s.combatLogScroll <= 0,
                onPress: () => scrollCombatLog(s, -2, logVisibleRows),
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'chevron-down', st)
              }
            }),
            boxNode({
              id: 'cs-log-close',
              style: { width: logBtnS, height: logBtnS },
              widget: {
                type: 'button',
                label: uiCopy(vp.isTouchPrimary, 'Close Combat Log (L)', 'Close Combat Log'),
                onPress: () => {
                  s.combatLogOpen = false
                  s.combatLogScroll = 0
                  s.uiDirty = true
                  s.hudRev++
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'close', st)
              }
            })
          ])
        ])
      )
    }

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      // Mission Objective Tracker Badge at top-left (ducks out during enemy turns)
      ...(!isEnemyPhase ? [boxNode({
        id: 'battle-objective-badge',
        transition: { preset: 'slideDown', spring: 'snappy', distance: 12 },
        style: {
          anchor: 'top-left',
          width: objBadgeW,
          height: objBadgeH,
          inset: [edgeX, objBadgeY],
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawObjectiveBadge(ctx, rect, {
            kind: battle.objective.kind,
            label: battle.objective.label,
            progressText: objText,
            urgent: objUrgent,
            compact: isPhone
          })
        }
      })] : []),

      // Active Boss AoE Telegraph Warning Pill (glowing mobile-safe banner below objective badge)
      ...(bossTelegraphHud ? [boxNode({
        id: 'battle-boss-telegraph-badge',
        transition: { preset: 'slideDown', spring: 'snappy', distance: 16 },
        style: {
          anchor: 'top-left',
          width: bossTelegraphW,
          height: bossTelegraphH,
          inset: [edgeX, bossTelegraphY],
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawBossTelegraphBanner(ctx, rect, bossTelegraphHud, isPhone)
        }
      })] : []),

      // Active Solis Vale / Silverfen Stage Mechanic callout (Galewind Gust, Rising Tide, Monastery Waves)
      ...(stageMechanicHud ? [boxNode({
        id: 'battle-stage-mechanic-badge',
        style: {
          anchor: 'top-left',
          width: objBadgeW,
          height: stageMechanicH,
          inset: [edgeX, stageMechanicY],
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawPanel(ctx, rect, {
              r: RADIUS.md,
              lipH: 2,
              fill: stageMechanicHud.urgent ? '#2d2342eb' : '#192642eb',
              fillBot: stageMechanicHud.urgent ? '#1e1630f0' : '#111a30f0'
            })
            drawText(ctx, `${stageMechanicHud.label} · ${stageMechanicHud.detail}`, rect.x + 8, rect.y + rect.height * 0.5 + 3.5, {
              size: isPhone ? 9.5 : 10,
              weight: 800,
              color: stageMechanicHud.accentHex,
              maxW: rect.width - 16
            })
          }
        }
      })] : []),

      // Active Heroic/Mythic Tier & Mutator Badges right below objective badge
      ...(hasChallengeBadge ? [boxNode({
        id: 'battle-challenge-badge',
        style: {
          anchor: 'top-left',
          width: mobilePortrait ? Math.min(w - 64, 240) : Math.min(w - 16, Math.max(objBadgeW, isPhone ? 240 : 320)),
          height: challengeBadgeH,
          inset: [edgeX, challengeBadgeY],
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawChallengeHudBadges(
            ctx,
            rect,
            battle.difficultyTier,
            battle.mutators,
            isPhone
          )
        }
      })] : []),

      // Active Roguelite Endless Run Blessings summary pill
      ...(hasEndlessBlessingsHud ? [boxNode({
        id: 'battle-endless-blessings',
        style: {
          anchor: 'top-left',
          width: mobilePortrait ? Math.min(w - 64, 244) : Math.min(w - 16, Math.max(objBadgeW, isPhone ? 244 : 336)),
          height: endlessBlessingsH,
          inset: [edgeX, endlessBlessingsY],
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEndlessBlessingsHudPill(
            ctx,
            rect,
            activeEndlessBlessings,
            isPhone
          )
        }
      })] : []),

      // Glowing active Auto-Battle HUD pill right beneath the objective/challenge badges (click to stop)
      ...(battle.autoBattle ? [boxNode({
        id: 'cs-auto-pill',
        style: {
          anchor: 'top-left',
          width: isPhone ? Math.min(objBadgeW, 176) : Math.min(objBadgeW, 240),
          height: autoPillH,
          inset: [edgeX, autoPillY],
          respectSafeArea: true
        },
        widget: {
          type: 'button',
          label: uiCopy(vp.isTouchPrimary, 'Stop Auto-Battle (B / Esc)', 'Stop Auto-Battle'),
          selected: true,
          onPress: () => {
            if (cancelAutoBattle(s.state)) {
              s.state.sounds.push({ kind: 'card', pitch: 0.88 })
              s.uiDirty = true
              s.hudRev++
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawAutoBattlePill(ctx, rect, battle.battleSpeed, st, isPhone, vp.isTouchPrimary)
        }
      })] : []),

      // Compact non-blocking First-Time Discovery Tip callout banner (clamped so it NEVER collides with dock/status ribbon!)
      ...(() => {
        const activeTip = getActiveDiscoveryTip(s.state)
        if (!activeTip || s.combatLogOpen || (isPhone && s.mobileHandOpen) || (isPhone && Boolean(activeForecast))) return []
        const tipBtnH = vp.isTouchPrimary || isPhone ? 30 : 26
        const tipH = isPhone ? 116 : 126
        const tipW = mobilePortrait
          ? Math.min(w - 16, 304)
          : mobileLandscape
            ? Math.min(w - 24, 296)
            : Math.min(w - 20, 326)
        const bottomReserve = dockH + (showHintPill ? 42 : 14) + vp.safeArea.bottom
        const maxTipY = Math.max(topBarH + 8, h - bottomReserve - tipH)
        const minPortraitTipY = mobilePortrait ? logToggleY + Math.max(logToggleH, phonePillH) + 8 : leftStackY
        const clampedTipY = Math.min(Math.max(leftStackY, minPortraitTipY), maxTipY)
        const tipInset: number | [number, number] = mobilePortrait ? clampedTipY : [edgeX, clampedTipY]
        const localizedTip: DiscoveryTipSpec = {
          ...activeTip,
          body: getDiscoveryTipBody(activeTip, vp.isTouchPrimary),
          hotkeyHint: getDiscoveryTipHotkey(activeTip, vp.isTouchPrimary)
        }
        return [
          column({
            id: 'discovery-tip-card',
            transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
            style: {
              anchor: mobilePortrait ? 'top' : 'top-left',
              width: tipW,
              height: tipH,
              inset: tipInset,
              padding: isPhone ? [6, 10] : [6, 12],
              gap: 0,
              respectSafeArea: true
            },
            widget: {
              type: 'panel',
              blocksPointer: true,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawDiscoveryTipCard(ctx, rect, localizedTip, {
                compact: isPhone,
                queuedCount: battle.tipQueue.length,
                isTouch: vp.isTouchPrimary
              })
            }
          }, [
            spacerNode(1),
            row({
              id: 'discovery-tip-actions',
              style: { height: tipBtnH, gap: 6, align: 'center' }
            }, [
              boxNode({
                id: 'cs-tip-skip-all',
                style: { width: isPhone ? 84 : 90, height: tipBtnH },
                widget: {
                  type: 'button',
                  label: 'Skip Tips',
                  onPress: () => {
                    s.audio.unlock()
                    skipAllTipsNow(s)
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Skip Tips', st, { variant: 'ghost', size: isPhone ? 10.5 : 11 }
                  )
                }
              }),
              spacerNode(1),
              boxNode({
                id: 'cs-tip-dismiss',
                style: { width: isPhone ? 82 : 96, height: tipBtnH },
                widget: {
                  type: 'button',
                  label: 'Got it',
                  primary: true,
                  onPress: () => {
                    s.audio.unlock()
                    dismissCurrentDiscoveryTip(s)
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, uiCopy(vp.isTouchPrimary, isPhone ? 'Got it' : 'Got it (↵)', 'Got it'), st, { variant: 'primary', size: isPhone ? 10.5 : 11.5 }
                  )
                }
              })
            ])
          ])
        ]
      })(),
      // Top-right toolbar (aligned on top row for phone portrait & landscape too!)
      row({
        id: 'top-right-bar',
        style: {
          anchor: 'top-right',
          width: toolbarW,
          height: topBarH,
          inset: isPhone ? 6 : 8,
          gap: isPhone ? 4 : 6,
          padding: isPhone ? [4, 5] : [5, 7],
          align: 'center',
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToolbarBg(ctx, rect)
        }
      }, toolbarItems),

      // Slim Next-3 Turn Pill on phones (H3: replaces colliding 5-unit turn-timeline by default; tap to expand!)
      ...(usePhoneTurnPill ? [boxNode({
        id: 'cs-turn-pill-toggle',
        style: {
          anchor: mobilePortrait ? 'top-right' : 'top',
          width: phonePillW,
          height: phonePillH,
          inset: mobilePortrait ? [edgeX, logToggleY] : phonePillInset,
          respectSafeArea: true
        },
        widget: {
          type: 'button',
          label: s.turnTimelineExpanded ? 'Collapse Turn Order' : 'Expand Turn Order',
          selected: s.turnTimelineExpanded,
          onPress: () => {
            s.audio.unlock()
            s.turnTimelineExpanded = !s.turnTimelineExpanded
            s.state.sounds.push({ kind: 'card', pitch: s.turnTimelineExpanded ? 1.12 : 0.94 })
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
            drawTimelineBg(ctx, rect)
            const nextThree = battle.turnOrder.slice(0, 3)
            const pSz = 24
            const gap = 5
            let px = rect.x + 8
            const py = rect.y + Math.floor((rect.height - pSz) * 0.5)
            for (let i = 0; i < nextThree.length; i++) {
              const entry = nextThree[i]
              const u = getUnitByUid(battle, entry.uid)
              const icon = u ? battleUnitPortrait(s, u) : s.portraits[entry.heroId ?? entry.enemyId ?? 'knight']
              const ring = entry.isCurrent ? COLOR.accentHi : entry.team === 'ally' ? COLOR.ally : COLOR.enemy
              drawPortraitTile(ctx, px, py, pSz, icon, {
                ring,
                ringW: entry.isCurrent ? 2.2 : 1.5,
                r: 6,
                bg: entry.team === 'ally' ? '#243a63' : '#4a2130'
              })
              px += pSz + gap
            }
            const labelX = px + 2
            const labelMaxW = Math.max(24, rect.x + rect.width - labelX - 8)
            drawText(ctx, s.turnTimelineExpanded ? 'Turns ▴' : 'Next ▾', labelX, rect.y + rect.height * 0.5 + 0.5, {
              size: 10.5,
              weight: 800,
              color: st.hovered || s.turnTimelineExpanded ? COLOR.accentHi : COLOR.muted,
              maxW: labelMaxW,
              display: true
            })
          }
        }
      })] : []),

      // Top-center turn-order token strip (always visible on desktop/tablet; expandable on phone!)
      ...(showFullTimeline ? [row({
        id: 'turn-timeline',
        style: {
          anchor: 'top',
          width: Math.min(w - 16, timelineW),
          height: tokenH + (isPhone ? 10 : 12),
          inset: timelineInset,
          gap: 5,
          padding: [5, 9],
          align: 'center',
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTimelineBg(ctx, rect)
        }
      }, timelineNodes)] : []),

      // Dashed CT Shift Preview arc + ghost hero marker overlaid cleanly on top of the turn bar
      ...(showFullTimeline && ctPreview ? [boxNode({
        id: 'turn-timeline-preview',
        transition: { preset: 'fade', spring: 'snappy' },
        style: {
          anchor: 'top',
          width: Math.min(w - 16, timelineW),
          height: tokenH + (isPhone ? 10 : 12),
          inset: timelineInset,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTurnTimelinePreviewOverlay(ctx, rect, ctPreview, {
            activePortrait: battleUnitPortrait(s, active),
            slotCount: timelineNodes.length,
            tokenW,
            gap: 5,
            padX: 9,
            time: s.state.time
          })
        }
      })] : []),

      // Floating Turn-Order Hover/Tap Spotlight callout OR CT Shift Preview banner right beneath the turn bar
      ...(() => {
        const subY = showFullTimeline
          ? timelineInset[1] + tokenH + (isPhone ? 14 : 16)
          : phonePillInset[1] + phonePillH + 6
        if (s.hoveredTurnUnitUid) {
          const spotUnit = getUnitByUid(battle, s.hoveredTurnUnitUid)
          const spotEntry = s.hoveredTurnSlotIdx >= 0 ? battle.turnOrder[s.hoveredTurnSlotIdx] : battle.turnOrder.find(e => e.uid === s.hoveredTurnUnitUid)
          if (spotUnit && spotEntry) {
            return [boxNode({
              id: 'turn-spotlight-callout',
              style: {
                anchor: 'top',
                width: Math.min(w - 20, Math.max(timelineW, 340)),
                height: 26,
                inset: [8, subY],
                respectSafeArea: true
              },
              widget: {
                type: 'panel',
                blocksPointer: false,
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTurnOrderCallout(ctx, rect, {
                  name: spotUnit.name,
                  team: spotUnit.team,
                  hp: spotUnit.hp,
                  maxHp: spotUnit.maxHp,
                  shield: spotUnit.shield,
                  ct: spotUnit.ct,
                  speed: effectiveSpeed(spotUnit),
                  slotIndex: Math.max(0, s.hoveredTurnSlotIdx),
                  isCurrent: spotEntry.isCurrent
                })
              }
            })]
          }
        }
        if (showFullTimeline && ctPreview && !isPhone) {
          return [boxNode({
            id: 'turn-ct-preview-banner',
            style: {
              anchor: 'top',
              width: Math.min(w - 20, Math.max(timelineW, 352)),
              height: 26,
              inset: [8, subY],
              respectSafeArea: true
            },
            widget: {
              type: 'panel',
              blocksPointer: false,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTurnOrderPreviewBanner(ctx, rect, ctPreview, waitComparison)
            }
          })]
        }
        return []
      })(),

      // Touch Tile Inspector Card (ridgetop-5hr.8: tap any non-reachable/empty/cover/hazard/shrine tile on ALL widths including 390pt portrait)
      ...(() => {
        if (!s.inspectedTileCell || activeForecast || s.mobileHandOpen) return []
        const cell = battle.cells[s.inspectedTileCell.row]?.[s.inspectedTileCell.col]
        if (!cell || cell.terrain === 'void') return []
        const coverTip = formatCoverTooltip(cell, isPhone)
        const baseDesc = coverTip ?? (TERRAIN_LABEL[cell.terrain] ?? cell.terrain)
        const stateSuffix = coverTip
          ? ''
          : cell.terrain === 'lava_geyser'
            ? (cell.geyserActive ? ' · ERUPTING!' : ' · Dormant')
            : cell.terrain === 'cursed_altar'
              ? (cell.altarUsed ? ' · Spent' : ' · Active Pact')
              : cell.coverShattered
                ? ' · Rubble'
                : ''
        const hLvl = cellHeightLevel(cell)
        const inspectedCol = s.inspectedTileCell.col
        const inspectedRow = s.inspectedTileCell.row
        const enemyZoc = battle.phase === 'player' && computeZocPerimeterTiles(battle, 'enemy').some(z => z.col === inspectedCol && z.row === inspectedRow)
        const telegraphs = getTelegraphsAtCell(battle.bossTelegraphs, inspectedCol, inspectedRow)
        const extraTags: string[] = [`Elevation H${hLvl}`, `(${inspectedCol + 1},${inspectedRow + 1})`]
        if (enemyZoc) extraTags.push('⚠ Enemy ZoC')
        if (telegraphs.length > 0) extraTags.push(`⚠ ${telegraphs[0].label}`)
        const cardW = Math.min(w - 16, 420)
        const cardH = 54
        return [row({
          id: 'touch-tile-inspector',
          style: {
            anchor: 'bottom',
            width: cardW,
            height: cardH,
            inset: [8, dockH + 10],
            padding: [6, 10],
            gap: 8,
            align: 'center',
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, {
              r: RADIUS.md,
              lipH: 3,
              fill: telegraphs.length > 0 ? '#4d152deb' : enemyZoc ? '#422015eb' : '#223054f0',
              fillBot: telegraphs.length > 0 ? '#2b0b1af2' : enemyZoc ? '#26120cf2' : '#141d36f4'
            })
          }
        }, [
          boxNode({
            id: 'touch-tile-inspector-body',
            style: { grow: 1, height: cardH - 12 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawText(ctx, `${baseDesc}${stateSuffix}`, rect.x, rect.y + 12, {
                  size: 12,
                  weight: 900,
                  color: COLOR.text,
                  maxW: rect.width,
                  display: true
                })
                drawText(ctx, extraTags.join(' · '), rect.x, rect.y + 30, {
                  size: 10.5,
                  weight: 700,
                  color: telegraphs.length > 0 ? '#ff9ec8' : enemyZoc ? '#ffb26b' : COLOR.muted,
                  maxW: rect.width
                })
              }
            }
          }),
          boxNode({
            id: 'cs-tile-inspector-close',
            style: { width: 34, height: 34 },
            widget: {
              type: 'button',
              label: 'Dismiss Tile Inspector',
              onPress: () => {
                s.inspectedTileCell = null
                s.uiDirty = true
                s.hudRev++
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'close', st)
            }
          })
        ])]
      })(),

      // Context hint pill right above bottom dock (with one-click Cancel for Facing Picker or Pending Touch OA Move!)
      ...(showHintPill ? [facingPickerState
        ? row({
            id: 'dock-facing-ribbon',
            style: {
              anchor: 'bottom',
              width: Math.min(w - 16, 650),
              height: 30,
              inset: [8, dockH + 12],
              gap: 6,
              align: 'center',
              respectSafeArea: true
            }
          }, [
            boxNode({
              id: 'dock-status-ribbon',
              style: { grow: 1, height: 30 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawHintPill(ctx, rect, statusLine, statusAccent)
              }
            }),
            boxNode({
              id: 'cs-cancel-facing',
              style: { width: vp.isTouchPrimary || isPhone ? 74 : 96, height: 30 },
              widget: {
                type: 'button',
                label: uiCopy(vp.isTouchPrimary, 'Cancel (Esc)', 'Cancel'),
                onPress: () => {
                  s.audio.unlock()
                  if (cancelWaitFacingPicker(s.state)) { s.uiDirty = true; s.hudRev++ }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, uiCopy(vp.isTouchPrimary, isPhone ? 'Cancel' : 'Cancel (Esc)', 'Cancel'), st, { variant: 'secondary', size: 11 }
                )
              }
            })
          ])
        : s.pendingOaMoveCell
          ? row({
              id: 'dock-oa-ribbon',
              style: {
                anchor: 'bottom',
                width: Math.min(w - 16, 650),
                height: 32,
                inset: [8, dockH + 12],
                gap: 6,
                align: 'center',
                respectSafeArea: true
              }
            }, [
              boxNode({
                id: 'dock-status-ribbon',
                style: { grow: 1, height: 32 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawHintPill(ctx, rect, statusLine, statusAccent)
                }
              }),
              boxNode({
                id: 'cs-cancel-oa',
                style: { width: 74, height: 32 },
                widget: {
                  type: 'button',
                  label: 'Cancel',
                  onPress: () => {
                    s.pendingOaMoveCell = null
                    s.uiDirty = true
                    s.hudRev++
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Cancel', st, { variant: 'secondary', size: 11 }
                  )
                }
              })
            ])
          : boxNode({
              id: 'dock-status-ribbon',
              style: {
                anchor: 'bottom',
                width: Math.min(w - 20, 580),
                height: 26,
                inset: [8, dockH + 12],
                respectSafeArea: true
              },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawHintPill(ctx, rect, statusLine, statusAccent)
              }
            })] : []),

      // Compact tappable Weather & Time-of-Day pill (ducks out during enemy turns; Combat Log moved into Tools)
      ...(!isEnemyPhase ? [boxNode({
        id: 'cs-weather-pill',
        transition: { preset: 'fade', spring: 'snappy' },
        style: {
          anchor: 'top-left',
          width: weatherPillW,
          height: logToggleH,
          inset: [weatherPillX, logToggleY],
          respectSafeArea: true
        },
        widget: {
          type: 'button',
          label: `${formatWeatherHudLabel(battle.weather, battle.timeOfDay, false)} — ${WEATHER_SPECS[battle.weather].ruleSummary}`,
          selected: showWeatherDetail,
          onPress: () => {
            s.audio.unlock()
            s.weatherInspectorOpen = !s.weatherInspectorOpen
            if (s.weatherInspectorOpen) {
              s.combatLogOpen = false
              s.battleToolsOpen = false
            }
            s.state.sounds.push({ kind: 'card', pitch: s.weatherInspectorOpen ? 1.16 : 0.94 })
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawWeatherHudPill(
            ctx,
            rect,
            battle.weather,
            battle.timeOfDay,
            { compact: isPhone || weatherPillW < 170, expanded: showWeatherDetail },
            st
          )
        }
      })] : []),

      // Compact tap-to-inspect Weather rules popover (auto-clamped inside viewport bounds)
      ...(showWeatherDetail ? [boxNode({
        id: 'cs-weather-detail',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
        style: {
          anchor: 'top-left',
          width: weatherDetailW,
          height: weatherDetailH,
          inset: [logEdgeX, weatherDetailY],
          respectSafeArea: true
        },
        widget: {
          type: 'button',
          label: `Close ${WEATHER_SPECS[battle.weather].name} Weather Rules`,
          onPress: () => {
            s.weatherInspectorOpen = false
            s.state.sounds.push({ kind: 'card', pitch: 0.92 })
            s.uiDirty = true
            s.hudRev++
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWeatherDetailCard(
            ctx,
            rect,
            battle.weather,
            battle.timeOfDay,
            isPhone
          )
        }
      })] : []),

      // Non-blocking Battle Banter speech pill for bonded heroes (clamped & mobile-safe!)
      ...(() => {
        const banter = battle.activeBanter
        if (!banter || s.mobileHandOpen || (isPhone && Boolean(activeForecast))) return []
        const hasTurnSub = Boolean(s.hoveredTurnUnitUid || ctPreview)
        const subY = timelineInset[1] + tokenH + (isPhone ? 14 : 16)
        const banterH = mobileLandscape ? 42 : isPhone ? 44 : 46
        const speakerUnit = getUnitByUid(battle, banter.speakerUid)
        const banterPortrait = speakerUnit ? battleUnitPortrait(s, speakerUnit) : s.portraits[banter.speakerHeroId]
        // On phone viewports (portrait & landscape), float above dock+hint when no forecast is open
        // so the top Turn Order, Objective, Boss Telegraph banner, and Weather pill stay completely clear!
        if ((mobilePortrait || mobileLandscape) && !activeForecast) {
          const banterW = mobileLandscape ? Math.min(w - 160, 380) : Math.min(w - 16, 352)
          const bottomInsetY = dockH + (showHintPill ? (mobileLandscape ? 38 : 42) : 10)
          return [boxNode({
            id: 'battle-banter-toast',
            transition: { preset: 'slideUp', spring: 'snappy', distance: 16 },
            style: {
              anchor: 'bottom',
              width: banterW,
              height: banterH,
              inset: [8, bottomInsetY],
              respectSafeArea: true
            },
            widget: {
              type: 'panel',
              blocksPointer: false,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawBattleBanterToast(ctx, rect, banter, {
                portrait: banterPortrait,
                compact: true
              })
            }
          })]
        }
        const banterW = mobilePortrait
          ? Math.min(w - 16, 344)
          : mobileLandscape
            ? Math.min(w - 120, 360)
            : Math.min(w - 32, 420)
        const banterY = subY + (hasTurnSub ? 30 : 2)
        return [boxNode({
          id: 'battle-banter-toast',
          transition: { preset: 'slideDown', spring: 'snappy', distance: 16 },
          style: {
            anchor: 'top',
            width: banterW,
            height: banterH,
            inset: [8, banterY],
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: false,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawBattleBanterToast(ctx, rect, banter, {
              portrait: banterPortrait,
              compact: isPhone
            })
          }
        })]
      })(),

      ...battleToolsPopoverNodes,
      ...combatLogPanelNodes,
      ...forecastNodes,
      ...phoneHandNodes,
      dockNode
    ])
  }

