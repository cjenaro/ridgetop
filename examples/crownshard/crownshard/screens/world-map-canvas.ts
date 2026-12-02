import { boxNode, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { CHAPTERS, PLAYABLE_CHAPTERS, WORLD_REGIONS } from '../data.ts'
import { buildDioramaLandmarks, getDioramaFlyInProgress, zoomDioramaCamera } from '../world-map-3d.ts'
import { canClaimStageMasteryChest, claimMasteryMilestone, computeSquadPower, getHighestClearedStageTier, getStageMasteryRecord, getWorldMapEventById, getWorldMapStageVisibility, isEndlessUnlocked, isMainStoryStage, isOakhavenExchangeUnlocked, isStageCleared, isStageUnlocked, selectEndlessWaveStage, startEndlessRun } from '../simulation.ts'
import type { WorldMapEvent } from '../types.ts'
import { drawButton, drawChip, drawHintPill, drawIconButton, drawPanel, drawText, drawToolbarBg, drawWorldMap3DOverlay, drawWorldMapEventNode, drawWorldMapNode, COLOR, RADIUS } from '../ui-art.ts'
import type { ProjectedRegionBanner } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import { areMutatorsUnlockedForStage, getAllowedChallengeTiers, isBossRematchSkirmish, isCampUnlocked, isCodexUnlocked, isMasteryUnlocked } from '../progression-unlocks.ts'
import { checkDiscoveryTipForWorldMap, getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import { getViewportProfile, showToast, saveNow, openStory, getTestingBarTopRightClearance, formatResumableBattleLabel, resumeSavedBattle, discardResumableBattle, openPendingEndlessDraft, openCodex, openCamp } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'
import { getSelectedStage, cancelWorldDeployFlyIn, focusWorldMapOn, focusWorldMapOnPoint, resetWorldMapOverview } from '../app/world-map-controller.ts'
import { buildExitFocusPill, buildScreenDiscoveryTipNode } from './overlays.ts'
import { buildWorldMapInspector } from './world-map-inspector.ts'

export type ScreenSession = CrownshardSession

  // =========================================================================
  // WORLD MAP OVERWORLD (FULL-VIEWPORT PANNABLE CONTINENT + 26 LOCATIONS)
  // =========================================================================

  export function buildWorldMapTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const camp = s.state.campaign
    const shortH = vp.isLandscapePhone || (h < 500 && w >= 560)
    const mobile = vp.isPortraitPhone || (!shortH && w < 780)
    const isCompact = vp.isCompact || mobile || shortH
    const selected = getSelectedStage(s)
    const selectedSoon = Boolean(selected.comingSoon)
    const selectedUnlocked = !selectedSoon && isStageUnlocked(camp, selected)
    const selectedCleared = isStageCleared(camp, selected.id)
    const endlessReady = isEndlessUnlocked(camp)
    const campUnlocked = isCampUnlocked(camp)
    const codexUnlocked = isCodexUnlocked(camp)
    const masteryUnlocked = isMasteryUnlocked(camp)
    const allowedTiers = getAllowedChallengeTiers(camp, selected)
    const mutatorsAllowed = areMutatorsUnlockedForStage(camp, selected)
    const isBossRematch = isBossRematchSkirmish(camp, selected)
    const squadPower = computeSquadPower(camp)
    const clearedSet = new Set(camp.clearedStageIds)
    const unlockedSet = new Set(CHAPTERS.filter(ch => isStageUnlocked(camp, ch)).map(ch => ch.id))
    const regionMeta = WORLD_REGIONS[selected.region]

    const outerPad = isCompact ? 8 : 12
    const topH = shortH ? 38 : 44

    const compactMap = mobile || shortH
    const nodeW = compactMap ? 78 : 118
    const nodeH = compactMap ? 58 : 86
    const pinCenterY = compactMap ? 19 : 25

    const selectedEvent: WorldMapEvent | null = s.selectedWorldEventId
      ? (getWorldMapEventById(camp, s.selectedWorldEventId) ?? null)
      : null
    if (!selectedEvent && s.selectedWorldEventId !== null) {
      s.selectedWorldEventId = null
    }

    // Project visible continent landmarks (active + 1-hop frontier) onto their live 3D banner pins!
    const visibleRegions = new Set<string>()
    const mapNodeEntries: { readonly node: LayoutNode; readonly cx: number; readonly cy: number; readonly zOrder: number }[] = []
    for (const stage of CHAPTERS) {
      const visibility = getWorldMapStageVisibility(camp, stage)
      if (visibility === 'hidden') continue
      visibleRegions.add(stage.region)
      const pt = s.scene.projectWorldMapPoint(stage.mapX, stage.mapY, s.worldMap3DCam, w, h, 0.52)
      if (!pt) continue
      const left = Math.round(pt.x - nodeW / 2)
      const top = Math.round(pt.y - pinCenterY)
      if (left + nodeW < -20 || left > w + 20 || top + nodeH < -20 || top > h + 20) continue
      const unlocked = unlockedSet.has(stage.id)
      const cleared = clearedSet.has(stage.id)
      const isSel = s.worldMapInspectorOpen && !selectedEvent && selected.id === stage.id
      const isNextStory = unlocked && !cleared && isMainStoryStage(stage)
      const isSideQuest = unlocked && !cleared && !isMainStoryStage(stage)
      const nodeMastery = cleared ? getStageMasteryRecord(camp, stage.id) : null
      const nodeChestReady = cleared && canClaimStageMasteryChest(camp, stage.id)
      const z = s.worldMap3DCam.zoom
      const showLabel = isSel || (unlocked && !cleared) || (unlocked && z >= 1.12) || z >= 1.42
      const zOrder = isSel ? 4 : isNextStory ? 3 : (unlocked && !cleared) ? 2 : unlocked ? 1 : 0
      mapNodeEntries.push({
        cx: pt.x,
        cy: pt.y,
        zOrder,
        node: boxNode({
        id: `map-node-${stage.id}`,
        style: { anchor: 'top-left', inset: [left, top], width: nodeW, height: nodeH },
        widget: {
          type: 'button',
          label: stage.title,
          selected: isSel,
          onPress: () => {
            s.audio.unlock()
            cancelWorldDeployFlyIn(s)
            s.selectedWorldEventId = null
            s.worldMapInspectorOpen = true
            camp.selectedStageId = stage.id
            if (!stage.comingSoon) s.pendingChapter = stage.index
            s.pendingEndless = 0
            focusWorldMapOn(s, stage)
            s.state.sounds.push({ kind: 'card', pitch: stage.comingSoon ? 0.9 : unlocked ? 1.15 : 0.8 })
            s.uiDirty = true
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawWorldMapNode(
            ctx,
            rect,
            stage,
            {
              unlocked,
              cleared,
              clearedTier: cleared ? getHighestClearedStageTier(camp, stage.id) : null,
              masteryStars: nodeMastery ? nodeMastery.stars : 0,
              masteryChestReady: nodeChestReady,
              selected: isSel,
              time: s.worldMapTime,
              compact: compactMap,
              showLabel,
              zoom: z,
              isNextStory,
              isSideQuest
            },
            st
          )
        }
      })
      })
    }
    mapNodeEntries.sort((a, b) => a.zOrder - b.zOrder)

    // Dynamic temporary World Map event medallions projected directly onto their 3D road beacons!
    const evNodeW = mobile ? 84 : 108
    const evNodeH = mobile ? 58 : 66
    const evPinCenterY = mobile ? 19 : 22
    for (const ev of camp.worldEvents) {
      const pt = s.scene.projectWorldMapPoint(ev.mapX, ev.mapY, s.worldMap3DCam, w, h, 0.56)
      if (!pt) continue
      const left = Math.round(pt.x - evNodeW / 2)
      const top = Math.round(pt.y - evPinCenterY)
      if (left + evNodeW < -20 || left > w + 20 || top + evNodeH < -20 || top > h + 20) continue
      const isEvSel = selectedEvent?.id === ev.id
      mapNodeEntries.push({
        cx: pt.x,
        cy: pt.y,
        zOrder: selectedEvent?.id === ev.id ? 4 : 2,
        node: boxNode({
        id: `map-event-${ev.id}`,
        style: { anchor: 'top-left', inset: [left, top], width: evNodeW, height: evNodeH },
        widget: {
          type: 'button',
          label: ev.title,
          selected: isEvSel,
          onPress: () => {
            s.audio.unlock()
            cancelWorldDeployFlyIn(s)
            s.selectedWorldEventId = ev.id
            s.worldMapInspectorOpen = true
            focusWorldMapOnPoint(s, ev.mapX, ev.mapY)
            s.state.sounds.push({ kind: ev.kind === 'wandering_merchant' ? 'coin' : 'card', pitch: 1.15 })
            s.uiDirty = true
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawWorldMapEventNode(
            ctx,
            rect,
            ev,
            {
              selected: isEvSel,
              time: s.worldMapTime,
              compact: mobile
            },
            st
          )
        }
      })
      })
    }

    // Aggregate unique enemy roster for the selected stage (Crownless Deep reflects selected Abyss floor)
    const { narrowPhone, nextReadyMilestone, inspW, maxInspH, inspH, inspTopInset, totalMasteryStars, maxMasteryStars, nextUpcomingMilestone, inspectorPanel } = buildWorldMapInspector({ s, vp, camp, selected, selectedSoon, selectedUnlocked, selectedCleared, allowedTiers, mutatorsAllowed, isBossRematch, masteryUnlocked, squadPower, regionMeta, selectedEvent, w, h, mobile, shortH, isCompact, outerPad, topH })
    const soonCount = CHAPTERS.length - PLAYABLE_CHAPTERS.length
    const testingRightInset = getTestingBarTopRightClearance(s, w, topH)
    const topRightInset = Math.max(outerPad, testingRightInset)
    const tightTopBar = narrowPhone && testingRightInset > 0
    const compactTopBar = mobile || shortH || (w - topRightInset) < 780
    const focusBtnW = narrowPhone ? 36 : compactTopBar ? 38 : 42
    const zoomBtnW = shortH ? 34 : 28
    const zoomPadH = shortH ? 4 : 6
    const zoomCtrlW = narrowPhone ? 88 : compactTopBar ? (zoomBtnW * 2 + 5 + zoomPadH * 2) : 138
    const codexBtnW = codexUnlocked ? (tightTopBar ? 62 : narrowPhone ? 78 : compactTopBar ? 92 : 108) : 0
    const campBtnW = campUnlocked
      ? (tightTopBar
          ? 60
          : narrowPhone
            ? 78
            : compactTopBar
              ? (w - topRightInset >= 760 ? 148 : 92)
              : 150)
      : 0
    const endlessBtnW = endlessReady
      ? (tightTopBar ? 48 : narrowPhone ? 60 : compactTopBar ? 74 : 124)
      : 0
    const topActionGap = tightTopBar ? 4 : narrowPhone ? 5 : compactTopBar ? 6 : 8
    const wmTopActionsW = (narrowPhone ? 0 : zoomCtrlW + topActionGap)
      + focusBtnW
      + (endlessReady ? endlessBtnW + topActionGap : 0)
      + (codexUnlocked ? codexBtnW + topActionGap : 0)
      + (campUnlocked ? campBtnW + topActionGap : 0)

    const regionBanners: ProjectedRegionBanner[] = []
    for (const reg of buildDioramaLandmarks().regions) {
      if (!visibleRegions.has(reg.region)) continue
      const rp = s.scene.projectWorldMapPoint(reg.mapX, reg.mapY, s.worldMap3DCam, w, h, 0.95)
      if (!rp) continue
      regionBanners.push({
        name: reg.name,
        tierRange: reg.tierRange,
        x: rp.x,
        y: rp.y,
        accentHex: reg.accentHex,
        futureFrontier: reg.futureFrontier
      })
    }

    // Focus Mode (ridgetop-5hr.10): unobstructed 3D continent + pins + single safe-area >=44pt Exit Focus pill
    if (s.focusMode) {
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        boxNode({
          id: 'wm-canvas-bg',
          style: { anchor: 'fill' },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWorldMap3DOverlay(
              ctx,
              rect,
              {
                time: s.worldMapTime,
                zoom: s.worldMap3DCam.zoom,
                yaw: s.worldMap3DCam.yaw,
                flyInProgress: getDioramaFlyInProgress(s.worldMap3DCam),
                regionBanners,
                compact: mobile
              }
            )
          }
        }),
        ...mapNodeEntries.map(e => e.node),
        buildExitFocusPill(s, vp)
      ])
    }

    // World Map Discovery Tip (ridgetop-5hr.2 / 5hr.3)
    const wmTip = checkDiscoveryTipForWorldMap(camp, {
      selectedStageId: selected.id,
      selectedCleared,
      hasWorldEvent: camp.worldEvents.length > 0,
      oakhavenUnlocked: isOakhavenExchangeUnlocked(camp),
      masteryUnlocked,
      challengeUnlocked: allowedTiers.length > 1,
      isBossRematch,
      crownlessDeepUnlocked: unlockedSet.has('abyssal_deep'),
      endlessUnlocked: endlessReady
    }) ?? getActiveScreenDiscoveryTip(camp, 'world_map')
    const wmTipTopY = topH + outerPad + 10
      + (s.resumableBattle ? (isCompact ? 48 : 54) : 0)
      + (nextReadyMilestone ? (isCompact ? 40 : 44) : 0)
    const wmTipW = mobile
      ? Math.min(w - outerPad * 2 - (narrowPhone ? zoomCtrlW + 8 : 0), 312)
      : Math.min(326, Math.max(220, w - inspW - outerPad * 3))
    const activeInspH = !s.worldMapInspectorOpen
      ? 0
      : selectedEvent
        ? (mobile ? Math.min(maxInspH, Math.round(h * 0.58)) : Math.min(maxInspH, 444))
        : inspH
    const wmTipFits = Boolean(wmTip) && (!mobile || wmTipTopY + 124 < h - activeInspH - 16)
    const wmTipNodes: LayoutNode[] = wmTip && wmTipFits
      ? [buildScreenDiscoveryTipNode(s, 'world_map', wmTip, vp, {
          anchor: 'top-left',
          width: wmTipW,
          inset: [outerPad, wmTipTopY]
        })]
      : []

    // Omit map pins occluded behind the floating Stage/Event Inspector so non-button inspector clicks never pass through
    const safePad = 8
    const inspRectX = mobile ? (w - inspW) * 0.5 : (w - safePad - outerPad - inspW)
    const inspRectY = mobile ? (h - safePad - 8 - activeInspH) : (safePad + inspTopInset)
    const mapNodes: LayoutNode[] = []
    for (const entry of mapNodeEntries) {
      const occludedByInspector = s.worldMapInspectorOpen
        && entry.cx >= inspRectX && entry.cx <= inspRectX + inspW
        && entry.cy >= inspRectY && entry.cy <= inspRectY + activeInspH
      if (!occludedByInspector) mapNodes.push(entry.node)
    }

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      // Translucent cartographic vignette & 3D-projected region banners (lets the live 3D tabletop diorama shine through!)
      boxNode({
        id: 'wm-canvas-bg',
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWorldMap3DOverlay(
            ctx,
            rect,
            {
              time: s.worldMapTime,
              zoom: s.worldMap3DCam.zoom,
              yaw: s.worldMap3DCam.yaw,
              flyInProgress: getDioramaFlyInProgress(s.worldMap3DCam),
              regionBanners,
              compact: mobile
            }
          )
        }
      }),

      // Interactive landmark medallions floating directly over the illustrated continent!
      ...mapNodes,

      // Floating Top-Left Realm Title + Continent Mastery Stars + Gold Pill
      ...(() => {
        const safeHoriz = vp.safeArea.left + vp.safeArea.right
        const wmHeaderW = Math.max(92, Math.min(mobile ? 250 : 450, w - safeHoriz - wmTopActionsW - outerPad - topRightInset - 8))
        return [boxNode({
          id: 'wm-header',
          style: {
            anchor: 'top-left',
            width: wmHeaderW,
            height: topH,
            inset: [outerPad, outerPad],
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
              drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: '#263459eb', fillBot: '#151e38f0' })
              const cy = rect.y + (rect.height - 4) / 2
              const prog = `${camp.clearedStageIds.length}/${PLAYABLE_CHAPTERS.length}`
              let rightEdge = rect.x + rect.width - 8
              let usedRight = 16
              if (masteryUnlocked && rect.width >= 210) {
                const starText = `${totalMasteryStars}/${maxMasteryStars}`
                const starChipW = drawChip(ctx, rightEdge, cy - 10, starText, {
                  icon: 'star',
                  h: 21,
                  size: rect.width < 260 ? 9.5 : 10.5,
                  color: nextReadyMilestone ? COLOR.accentText : COLOR.accentHi,
                  bg: nextReadyMilestone ? COLOR.accent : '#2a2210',
                  border: nextReadyMilestone ? COLOR.accentHi : '#705820',
                  align: 'right'
                })
                rightEdge -= starChipW + 5
                usedRight += starChipW + 5
              }
              const chipText = rect.width < 170
                ? `${camp.gold}g`
                : rect.width < 320
                  ? `${camp.gold}g`
                  : `${camp.gold}g · ${prog}`
              const goldChipW = drawChip(ctx, rightEdge, cy - 10, chipText, {
                icon: 'coin',
                h: 21,
                size: rect.width < 170 ? 9.5 : 10.5,
                color: COLOR.accentHi,
                bg: COLOR.wellDeep,
                align: 'right'
              })
              usedRight += goldChipW + 8
              drawText(ctx, rect.width < 185 || mobile ? 'SOLIS' : rect.width < 330 ? 'SOLIS MAP' : 'REALM OF SOLIS', rect.x + 10, cy + 0.5, {
                size: isCompact || rect.width < 320 ? 12 : 15,
                weight: 900,
                color: COLOR.accentHi,
                maxW: Math.max(36, rect.width - usedRight - 10),
                display: true,
                stroke: true,
                strokeWidth: 2.6
              })
            }
          }
        })]
      })(),

      // Floating Top-Left Continent Mastery Milestone Chest Banner (when a star milestone is ready to claim!)
      ...(nextReadyMilestone ? (() => {
        const ms = nextReadyMilestone
        const msTopOffset = topH + outerPad + 10 + (s.resumableBattle ? (isCompact ? 48 : 54) : 0)
        const msW = narrowPhone && !s.resumableBattle
          ? Math.max(180, w - outerPad * 2 - zoomCtrlW - 8)
          : mobile ? Math.min(w - 16, 400) : 390
        const msLabel = narrowPhone && !s.resumableBattle
          ? `★${ms.threshold} Chest (+${ms.gold}g · +${ms.dust}D)`
          : mobile
            ? `Claim ★${ms.threshold} Chest (+${ms.gold}g · +${ms.dust}D · +${ms.shards}S)`
            : `Claim ${ms.threshold}★ ${ms.title} (+${ms.gold}g · +${ms.dust}D · +${ms.shards}S)`
        return [boxNode({
          id: 'cs-world-claim-milestone',
          style: {
            anchor: 'top-left',
            width: msW,
            height: isCompact ? 34 : 38,
            inset: [outerPad, msTopOffset],
            respectSafeArea: true
          },
          widget: {
            type: 'button',
            label: msLabel,
            primary: true,
            onPress: () => {
              s.audio.unlock()
              const res = claimMasteryMilestone(s.state, ms.threshold)
              if (res.ok) {
                showToast(s, `★ ${res.threshold}★ ${res.title}: +${res.gold}g · +${res.dust} Dust · +${res.shards} Shards`)
                saveNow(s)
                s.uiDirty = true
                s.hudRev++
              } else if (res.reason) {
                showToast(s, res.reason)
              }
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, msLabel, st, { variant: 'primary', icon: 'chest', size: isCompact ? 10.5 : 11.5 }
            )
          }
        })]
      })() : []),

      // Floating Top-Left Resume Battle Banner (when a mid-battle auto-save exists)
      ...(s.resumableBattle ? (() => {
        const resumeSnap = s.resumableBattle
        const wmResumeLabel = formatResumableBattleLabel(s, resumeSnap, isCompact)
        const resumeW = narrowPhone
          ? Math.max(180, w - outerPad * 2 - zoomCtrlW - 8)
          : mobile ? Math.min(w - 16, 420) : 410
        return [row({
          id: 'wm-resume-bar',
          style: {
            anchor: 'top-left',
            width: resumeW,
            height: isCompact ? 42 : 46,
            inset: [outerPad, topH + outerPad + 10],
            padding: [5, 6],
            gap: 6,
            align: 'center',
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, {
              r: RADIUS.lg,
              lipH: 4,
              fill: '#2a3a64f2',
              fillBot: '#182342f5'
            })
          }
        }, [
          boxNode({
            id: 'cs-world-resume',
            style: { grow: 2.5, height: isCompact ? 32 : 34 },
            widget: {
              type: 'button',
              label: wmResumeLabel,
              primary: true,
              onPress: () => resumeSavedBattle(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, wmResumeLabel, st, { variant: 'primary', icon: 'sword', size: isCompact ? 11.5 : 12.5 }
              )
            }
          }),
          boxNode({
            id: 'cs-world-abandon',
            style: { width: mobile ? 72 : 92, height: isCompact ? 32 : 34 },
            widget: {
              type: 'button',
              label: 'Abandon',
              onPress: () => discardResumableBattle(s, 'Saved battle abandoned.'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Abandon', st, { variant: 'danger', icon: 'retreat', size: 11.5 }
              )
            }
          })
        ])]
      })() : []),

      // Compact Zoom Bar docked cleanly below top-right actions on narrow phones (< 520px)
      ...(narrowPhone ? [row({
        id: 'wm-zoom-bar',
        style: {
          anchor: 'top-right',
          width: zoomCtrlW,
          height: 44,
          inset: [outerPad, topH + outerPad + 10],
          padding: [3, 4],
          gap: 4,
          align: 'center',
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToolbarBg(ctx, rect)
        }
      }, [
        boxNode({
          id: 'wm-zoom-out',
          style: { width: 38, height: 38 },
          widget: {
            type: 'button', label: 'Zoom Out',
            onPress: () => { zoomDioramaCamera(s.worldMap3DCam, 1 / 1.18); s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'minus', st)
          }
        }),
        boxNode({
          id: 'wm-zoom-in',
          style: { width: 38, height: 38 },
          widget: {
            type: 'button', label: 'Zoom In',
            onPress: () => { zoomDioramaCamera(s.worldMap3DCam, 1.18); s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'plus', st)
          }
        })
      ])] : []),

      // Floating Top-Right Toolbar: Zoom (- / Fit / +) + Focus + Endless + Codex + Vanguard Camp
      row({
        id: 'wm-top-actions',
        style: {
          anchor: 'top-right',
          width: wmTopActionsW,
          height: topH,
          inset: [topRightInset, outerPad],
          gap: topActionGap,
          align: 'center',
          respectSafeArea: true
        }
      }, [
        ...(narrowPhone ? [] : [row({
          id: 'wm-zoom-bar',
          style: { width: zoomCtrlW, height: topH, padding: shortH ? [3, 4] : [5, 6], gap: 5, align: 'center' },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToolbarBg(ctx, rect)
          }
        }, [
          boxNode({
            id: 'wm-zoom-out',
            style: { width: shortH ? 34 : 28, height: shortH ? 32 : 30 },
            widget: {
              type: 'button', label: 'Zoom Out',
              onPress: () => { zoomDioramaCamera(s.worldMap3DCam, 1 / 1.18); s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'minus', st)
            }
          }),
          ...(compactTopBar ? [] : [boxNode({
            id: 'wm-zoom-fit',
            style: { grow: 1, height: 30 },
            widget: {
              type: 'button', label: 'Fit Map',
              onPress: () => { resetWorldMapOverview(s); s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Fit', st, { variant: 'ghost', size: 11 })
            }
          })]),
          boxNode({
            id: 'wm-zoom-in',
            style: { width: shortH ? 34 : 28, height: shortH ? 32 : 30 },
            widget: {
              type: 'button', label: 'Zoom In',
              onPress: () => { zoomDioramaCamera(s.worldMap3DCam, 1.18); s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'plus', st)
            }
          })
        ])]),
        boxNode({
          id: 'cs-wm-focus-mode',
          style: { width: focusBtnW, height: topH },
          widget: {
            type: 'button',
            label: uiCopy(vp.isTouchPrimary, 'Focus Mode (H)', 'Focus Mode'),
            onPress: () => {
              s.audio.unlock()
              s.focusMode = true
              s.state.sounds.push({ kind: 'card', pitch: 1.12 })
              s.uiDirty = true
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(ctx, rect, 'target', st, {
              label: vp.showKeycaps && !compactTopBar ? 'H' : undefined
            })
          }
        }),
        ...(endlessReady ? [boxNode({
          id: 'cs-world-endless',
          style: { width: endlessBtnW, height: topH },
          widget: {
            type: 'button',
            label: camp.endlessRun
              ? (camp.endlessRun.pendingDraft.length > 0
                  ? `Draft Endless Blessing (W${camp.endlessRun.currentWave + 1})`
                  : `Endless W${camp.endlessRun.currentWave}`)
              : camp.endlessBest > 0 ? `Endless (Best W${camp.endlessBest})` : 'Endless W1',
            onPress: () => {
              s.audio.unlock()
              if (s.state.campaign.endlessRun && s.state.campaign.endlessRun.pendingDraft.length > 0) {
                openPendingEndlessDraft(s)
                return
              }
              const run = s.state.campaign.endlessRun ?? startEndlessRun(s.state, 1)
              const wave = Math.max(1, run.currentWave)
              const sel = selectEndlessWaveStage(run.seed, wave, run.lastBiome && wave > 1 ? run.lastBiome : undefined)
              saveNow(s)
              openStory(s, sel.chapter.index, wave)
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
              const run = camp.endlessRun
              const hasDraft = Boolean(run && run.pendingDraft.length > 0)
              const btnLabel = hasDraft && run
                ? (narrowPhone ? 'Draft' : mobile ? `Draft W${run.currentWave + 1}` : `Draft W${run.currentWave + 1}`)
                : run
                  ? (narrowPhone ? `W${run.currentWave}` : mobile ? `Wave ${run.currentWave}` : `Endless W${run.currentWave}`)
                  : (narrowPhone ? `W${camp.endlessBest + 1}` : mobile ? 'Endless' : camp.endlessBest > 0 ? `Endless · B${camp.endlessBest}` : 'Endless W1')
              drawButton(ctx, rect, btnLabel, st, {
                variant: hasDraft ? 'primary' : 'danger',
                icon: hasDraft ? 'sparkle' : 'skull',
                size: narrowPhone ? 11 : 12
              })
            }
          }
        })] : []),
        ...(codexUnlocked ? [boxNode({
          id: 'cs-world-codex',
          style: { width: codexBtnW, height: topH },
          widget: {
            type: 'button',
            label: 'Codex',
            onPress: () => {
              s.audio.unlock()
              openCodex(s)
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, 'Codex', st, { variant: 'secondary', icon: 'scroll', trailing: !vp.showKeycaps || compactTopBar ? undefined : 'C', size: narrowPhone ? 10.5 : 12.5 }
            )
          }
        })] : []),
        ...(campUnlocked ? [boxNode({
          id: 'cs-world-camp',
          style: { width: campBtnW, height: topH },
          widget: {
            type: 'button',
            label: 'Vanguard Camp',
            onPress: () => {
              s.audio.unlock()
              openCamp(s, 'squad')
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, campBtnW < 132 ? 'Camp' : 'Vanguard Camp', st, { variant: 'secondary', icon: 'camp', size: narrowPhone ? 10.5 : 12.5 }
            )
          }
        })] : [])
      ]),

      // Bottom-left subtle cartography legend pill (wide desktop only so it never overlaps wm-inspector)
      ...(mobile || w < 920 ? [] : [boxNode({
        id: 'wm-legend',
        style: { anchor: 'bottom-left', width: 512, height: 28, inset: [outerPad, outerPad], respectSafeArea: true },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const navHint = uiCopy(
              vp.isTouchPrimary,
              'Drag Pan · Right-Drag / Q·E Orbit · Scroll Zoom',
              'Drag Pan · Pinch Zoom · 2-Finger Orbit'
            )
            const masterySuffix = masteryUnlocked
              ? ` · ★ ${totalMasteryStars}/${maxMasteryStars}${nextUpcomingMilestone ? ` (${nextUpcomingMilestone.threshold}★)` : soonCount > 0 ? '' : ' · Grandmaster!'}`
              : ''
            drawHintPill(ctx, rect, `${navHint}${masterySuffix}`, COLOR.accentHi)
          }
        }
      })]),

      ...wmTipNodes,
      ...(s.worldMapInspectorOpen ? [inspectorPanel] : [])
    ])
  }

