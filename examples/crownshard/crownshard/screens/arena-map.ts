import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CAMPAIGN_STAGES,
  isArenaCampaignStageUnlocked
} from '../arena-campaign.ts'
import type { ArenaCampaignCurveBand, ArenaCampaignStageSpec } from '../arena-campaign.ts'
import { CHAPTER_BY_ID } from '../data.ts'
import { buildDioramaLandmarks, getDioramaFlyInProgress } from '../world-map-3d.ts'
import type { WorldMap3DCamera } from '../world-map-3d.ts'
import {
  deploySelectedStage,
  getArenaMapBandLayout,
  selectStage,
  setCampTab
} from '../app/arena-campaign-controller.ts'
import type {
  ArenaCampaignControllerState,
  ArenaCampaignHost
} from '../app/arena-campaign-controller.ts'
import {
  COLOR,
  RADIUS,
  drawButton,
  drawChip,
  drawIcon,
  drawIconButton,
  drawPanel,
  drawSurface,
  drawText,
  drawWorldMap3DOverlay,
  drawWorldMapNode,
  measureText
} from '../ui-art.ts'
import type { ProjectedRegionBanner } from '../ui-art.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

export interface ArenaWorldMapView {
  readonly projectPoint: (
    normX: number,
    normY: number,
    w: number,
    h: number,
    yOffset?: number
  ) => { readonly x: number; readonly y: number; readonly depth: number } | null
  readonly cam: WorldMap3DCamera
  readonly time: number
  readonly onResetCamera?: () => void
}

type StageNodeState = 'cleared' | 'available' | 'locked'

const CURVE_BAND_LABELS: Readonly<Record<ArenaCampaignCurveBand, string>> = {
  teaching: 'Teaching',
  intermediate: 'Intermediate',
  challenge: 'Challenge',
  catharsis: 'Catharsis',
  gambit: 'Gambit'
}

const CURVE_BAND_COLORS: Readonly<Record<ArenaCampaignCurveBand, string>> = {
  teaching: COLOR.good,
  intermediate: COLOR.ally,
  challenge: COLOR.accent,
  catharsis: '#ff9d3b',
  gambit: COLOR.danger
}

const STAGE_SHORT_LABELS: Readonly<Record<string, string>> = {
  border_watch: 'Border',
  miller_ford: 'Ford',
  sunken_bridge: 'Bridge',
  briar_hollow: 'Briar',
  lantern_crypt: 'Crypt',
  whispering_barrow: 'Barrow',
  frostspire_pass: 'Pass',
  frozen_lake: 'Tarn',
  obsidian_gate: 'Gate',
  eclipse_throne: 'Throne'
}

function getStageNodeState(
  stage: ArenaCampaignStageSpec,
  ctrl: ArenaCampaignControllerState
): StageNodeState {
  if (ctrl.progress.clearedStageIds.includes(stage.stageId)) return 'cleared'
  if (isArenaCampaignStageUnlocked(ctrl.progress.clearedStageIds, stage.stageId)) return 'available'
  return 'locked'
}

function getSelectedStage(ctrl: ArenaCampaignControllerState): ArenaCampaignStageSpec {
  const selected = ARENA_CAMPAIGN_STAGES.find((stage) => stage.stageId === ctrl.selectedStageId)
  return selected ?? ARENA_CAMPAIGN_STAGES[0]
}

function drawMapStageNode(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  stage: ArenaCampaignStageSpec,
  state: StageNodeState,
  selected: boolean,
  st: CanvasWidgetDrawState
): void {
  const { x, y, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const drawY = y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const locked = state === 'locked'
  const cleared = state === 'cleared'

  const fillTop = selected ? '#4f78c7' : locked ? '#1d2742' : cleared ? '#245a48' : hot ? '#3d5182' : '#2d426d'
  const fillBot = selected ? '#274d99' : locked ? '#151c31' : cleared ? '#173f34' : hot ? '#29395f' : '#202e50'
  const border = selected ? COLOR.accentHi : locked ? '#2c3857' : COLOR.outline
  const faceH = Math.max(6, drawH - 3)

  ctx.save()
  if (locked) ctx.globalAlpha *= 0.88
  drawSurface(ctx, { x, y: drawY, width: w, height: drawH }, {
    r: RADIUS.sm,
    lipH: 3,
    fill: fillTop,
    fillBot,
    border,
    glow: selected ? COLOR.glow : undefined,
    shadow: !locked
  })

  const topY = drawY + 15
  drawText(ctx, `${stage.stageIndex + 1}`, x + 8, topY, {
    size: 11,
    weight: 900,
    color: selected ? '#ffffff' : locked ? COLOR.faint : COLOR.accentHi,
    display: true,
    stroke: true,
    strokeWidth: 2
  })
  const iconName = cleared ? 'check' : locked ? 'lock' : 'flag'
  const iconColor = locked ? COLOR.faint : cleared ? COLOR.good : COLOR.accentHi
  drawIcon(ctx, iconName, x + w - 14, topY, 11, iconColor)

  const titleY = drawY + faceH - 17
  const labelText = w >= 130 ? stage.title : (STAGE_SHORT_LABELS[stage.stageId] ?? stage.title)
  const maxLabelW = Math.max(18, w - 8)
  let labelSize = w >= 130 ? 10 : w < 52 ? 8 : 9.5
  while (labelSize > 7 && measureText(ctx, labelText, labelSize, 900, true) > maxLabelW) {
    labelSize -= 0.5
  }
  drawText(ctx, labelText, x + w / 2, titleY, {
    size: labelSize,
    weight: 900,
    color: locked ? COLOR.muted : COLOR.text,
    align: 'center',
    maxW: maxLabelW,
    display: true,
    stroke: true,
    strokeWidth: 1.8
  })
  const stateLabel = cleared ? 'CLEARED' : locked ? 'LOCKED' : 'OPEN'
  drawText(ctx, stateLabel, x + w / 2, drawY + faceH - 5, {
    size: 7,
    weight: 900,
    color: locked ? COLOR.faint : cleared ? COLOR.good : COLOR.accentHi,
    align: 'center',
    maxW: Math.max(18, w - 8),
    display: true
  })
  ctx.restore()
}

function buildStageRow(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  height: number
): LayoutNode {
  const nodes = ARENA_CAMPAIGN_STAGES.map((stage) => {
    const state = getStageNodeState(stage, ctrl)
    const selected = ctrl.selectedStageId === stage.stageId
    const locked = state === 'locked'
    const stateLabel = state === 'cleared' ? 'Cleared' : locked ? 'Locked' : 'Available'
    return boxNode({
      id: `arena-map-stage-${stage.stageId}`,
      style: { grow: 1, height },
      widget: {
        type: 'button',
        label: `${stage.title} (${stateLabel})`,
        selected,
        disabled: locked,
        onPress: () => {
          selectStage(ctrl, stage.stageId, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawMapStageNode(ctx, rect, stage, state, selected, st)
      }
    })
  })
  return row({ id: 'arena-map-stage-row', style: { height, gap: 4, align: 'center' } }, nodes)
}

function buildRouteStrip(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile
): LayoutNode {
  const routeHeight = getArenaMapBandLayout(vp).routeHeight
  const rowHeight = routeHeight - 4
  return boxNode({
    id: 'arena-map-route-strip',
    style: { height: routeHeight },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPanel(ctx, rect, { r: RADIUS.md, lipH: 3 })
    }
  }, [
    column({
      id: 'arena-map-route-col',
      style: { padding: [2, 4] }
    }, [
      buildStageRow(ctrl, host, rowHeight)
    ])
  ])
}

function drawGoldReadout(ctx: CanvasRenderingContext2D, rect: LayoutRect, gold: number): void {
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: '#243154',
    fillBot: '#18223d'
  })
  const cy = rect.y + (rect.height - 3) / 2
  drawIcon(ctx, 'coin', rect.x + 20, cy, 15, COLOR.accent)
  drawText(ctx, `${gold} Gold`, rect.x + 36, cy + 0.5, {
    size: rect.width < 98 ? 10.5 : 12,
    weight: 900,
    color: COLOR.accentHi,
    maxW: Math.max(20, rect.width - 44),
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
}

function buildHeader(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  narrow: boolean,
  worldMapView?: ArenaWorldMapView
): LayoutNode {
  const headerHeight = getArenaMapBandLayout(vp).headerHeight
  const is3DWorldMap = Boolean(worldMapView)
  const resetNodes: LayoutNode[] = is3DWorldMap && worldMapView?.onResetCamera
    ? [
        boxNode({
          id: 'arena-map-reset-cam',
          style: { width: 44, height: 44 },
          widget: {
            type: 'button',
            label: 'Reset map view',
            onPress: () => {
              host.onSound?.('tap')
              worldMapView.onResetCamera?.()
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawIconButton(ctx, rect, 'map', st, { active: false })
          }
        })
      ]
    : []
  return row({
    id: 'arena-map-header',
    style: { height: headerHeight, gap: narrow ? 4 : 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-map-heading',
      style: { grow: 1, height: 44 },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawSurface(ctx, rect, {
            r: RADIUS.md,
            lipH: 3,
            fill: '#2d426d',
            fillBot: '#1c2947'
          })
          drawText(ctx, 'SHARD CAMPAIGN', rect.x + 12, rect.y + 16, {
            size: narrow ? 12.5 : 14,
            weight: 900,
            color: COLOR.text,
            maxW: Math.max(24, rect.width - 24),
            display: true,
            stroke: true,
            strokeWidth: 2.4
          })
          drawText(
            ctx,
            is3DWorldMap
              ? `Solis Continent · ${ARENA_CAMPAIGN_STAGES.length} Shard Stages`
              : `${ARENA_CAMPAIGN_STAGES.length}-stage tactical arena ladder`,
            rect.x + 12,
            rect.y + 31,
            {
              size: 9.5,
              weight: 700,
              color: COLOR.muted,
              maxW: Math.max(24, rect.width - 24),
              display: true
            }
          )
        }
      }
    }),
    ...resetNodes,
    boxNode({
      id: 'arena-map-gold',
      style: { width: narrow ? 92 : 108, height: 44 },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawGoldReadout(ctx, rect, ctrl.progress.gold)
      }
    })
  ])
}

function getDetailCopy(ctrl: ArenaCampaignControllerState): {
  readonly title: string
  readonly stageLabel: string
  readonly subtitle: string
  readonly chipLabel: string
  readonly chipColor: string
  readonly rewardLabel: string
} {
  const stage = getSelectedStage(ctrl)
  const cleared = ctrl.progress.clearedStageIds.includes(stage.stageId)
  const heroCount = stage.unlockedHeroes.length
  const heroLabel = heroCount === 1 ? '1 Hero' : `${heroCount} Heroes`
  const goldAmt = cleared ? Math.floor(stage.rewardGold / 2) : stage.rewardGold
  const rewardLabel = cleared
    ? `Cleared · ${heroLabel} · Replay +${goldAmt}g`
    : stage.rewardPackId
      ? `${heroLabel} · +${goldAmt}g + Pack`
      : `${heroLabel} · +${goldAmt}g`
  return {
    title: stage.title,
    stageLabel: `Stage ${stage.stageIndex + 1}/${ARENA_CAMPAIGN_STAGES.length}`,
    subtitle: stage.subtitle,
    chipLabel: CURVE_BAND_LABELS[stage.curveBand],
    chipColor: CURVE_BAND_COLORS[stage.curveBand],
    rewardLabel
  }
}

function buildInfoBlock(
  ctrl: ArenaCampaignControllerState,
  vp: ViewportProfile
): LayoutNode {
  const copy = getDetailCopy(ctrl)
  const chipW = vp.isPortraitPhone ? 82 : 96
  const line1 = row({
    id: 'arena-map-info-line',
    style: { height: 22, gap: 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-map-detail-title',
      style: { grow: 1, height: 22 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawText(ctx, `${copy.stageLabel} · ${copy.title}`, rect.x, rect.y + rect.height / 2 + 0.5, {
            size: vp.isPortraitPhone ? 13 : 14.5,
            weight: 900,
            color: COLOR.text,
            maxW: Math.max(24, rect.width),
            display: true,
            stroke: true,
            strokeWidth: 2.4
          })
        }
      }
    }),
    boxNode({
      id: 'arena-map-detail-chip',
      style: { width: chipW, height: 20 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawChip(ctx, rect.x, rect.y + 1, copy.chipLabel, {
            h: 18,
            size: 8.5,
            color: copy.chipColor,
            bg: '#1c2642',
            border: COLOR.outline
          })
        }
      }
    })
  ])

  const metaLine = boxNode({
    id: 'arena-map-stage-meta',
    style: { height: 26 },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        const cy = rect.y + rect.height / 2 + 0.5
        const rewardW = Math.min(rect.width * 0.58, measureText(ctx, copy.rewardLabel, 11, 800, true) + 12)
        drawText(ctx, copy.subtitle, rect.x, cy, {
          size: vp.isPortraitPhone ? 11 : 12,
          weight: 700,
          color: COLOR.muted,
          maxW: Math.max(24, rect.width - rewardW - 10),
          display: true
        })
        drawText(ctx, copy.rewardLabel, rect.x + rect.width, cy, {
          size: vp.isPortraitPhone ? 10.5 : 11.5,
          weight: 800,
          color: COLOR.accentHi,
          align: 'right',
          maxW: Math.max(24, rewardW),
          display: true,
          stroke: true,
          strokeWidth: 1.8
        })
      }
    }
  })

  return column({
    id: 'arena-map-info-block',
    style: { height: 52, gap: 4, justify: 'center' }
  }, [line1, metaLine])
}

function buildActionRow(ctrl: ArenaCampaignControllerState, host: ArenaCampaignHost, vp: ViewportProfile): LayoutNode {
  const state = getStageNodeState(getSelectedStage(ctrl), ctrl)
  const locked = state === 'locked'
  return row({
    id: 'arena-map-detail-actions',
    style: { height: 48, gap: 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-map-back',
      style: { width: vp.isPortraitPhone ? 80 : 74, height: 48 },
      widget: {
        type: 'button',
        label: 'Back',
        onPress: () => {
          host.onSound?.('tap')
          host.onExitToTitle()
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawButton(ctx, rect, 'Back', st, { variant: 'ghost', icon: 'chevron-left', size: 12 })
      }
    }),
    boxNode({
      id: 'arena-map-camp',
      style: { width: vp.isPortraitPhone ? 90 : 84, height: 48 },
      widget: {
        type: 'button',
        label: 'Camp',
        onPress: () => {
          setCampTab(ctrl, 'packs', host)
          host.onOpenCamp?.()
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawButton(ctx, rect, 'Camp', st, { variant: 'secondary', icon: 'camp', size: 12 })
      }
    }),
    boxNode({
      id: 'arena-map-deploy',
      style: vp.isPortraitPhone ? { grow: 1, height: 48 } : { width: 110, height: 48 },
      widget: {
        type: 'button',
        label: 'Deploy',
        primary: true,
        disabled: locked,
        onPress: () => {
          deploySelectedStage(ctrl, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawButton(ctx, rect, 'Deploy', st, { variant: 'primary', icon: 'play', size: 13 })
      }
    })
  ])
}

function buildBottomStrip(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile
): LayoutNode {
  const bottomHeight = getArenaMapBandLayout(vp).bottomHeight
  const info = buildInfoBlock(ctrl, vp)
  const actions = buildActionRow(ctrl, host, vp)
  const content = vp.isPortraitPhone
    ? column({ id: 'arena-map-bottom-col', style: { padding: [6, 10], gap: 6 } }, [info, actions])
    : row({
        id: 'arena-map-bottom-row',
        style: { height: bottomHeight - 4, padding: [0, 12], gap: 10, align: 'center' }
      }, [
        column({ id: 'arena-map-bottom-left', style: { grow: 1, height: 52 } }, [info]),
        actions
      ])
  return boxNode({
    id: 'arena-map-bottom-strip',
    style: { height: bottomHeight },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4 })
    }
  }, [content])
}

function buildProjectedWorldMapLayers(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  w: number,
  h: number,
  worldMapView: ArenaWorldMapView,
  topClearY: number,
  bottomClearY: number
): LayoutNode[] {
  const compactMap = vp.isPortraitPhone || vp.isLandscapePhone || w < 780
  const nodeW = compactMap ? 82 : 116
  const nodeH = compactMap ? 58 : 82
  const pinCenterY = compactMap ? 19 : 25

  const campaignRegions = new Set<string>()
  const pinEntries: { readonly node: LayoutNode; readonly zOrder: number }[] = []

  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const ch = CHAPTER_BY_ID[stage.stageId]
    if (!ch) continue
    campaignRegions.add(ch.region)
    const pt = worldMapView.projectPoint(ch.mapX, ch.mapY, w, h, 0.52)
    if (!pt) continue
    const left = Math.round(pt.x - nodeW / 2)
    const top = Math.round(pt.y - pinCenterY)
    if (left + nodeW < -20 || left > w + 20 || top + nodeH < -20 || top > h + 20) continue
    if (pt.y < topClearY || pt.y > bottomClearY) continue

    const state = getStageNodeState(stage, ctrl)
    const cleared = state === 'cleared'
    const locked = state === 'locked'
    const unlocked = !locked
    const selected = ctrl.selectedStageId === stage.stageId
    const stateLabel = cleared ? 'Cleared' : locked ? 'Locked' : 'Available'
    const isNextStory = unlocked && !cleared
    const zOrder = selected ? 3 : isNextStory ? 2 : unlocked ? 1 : 0

    pinEntries.push({
      zOrder,
      node: boxNode({
        id: `arena-map-stage-${stage.stageId}`,
        style: { anchor: 'top-left', inset: [left, top], width: nodeW, height: nodeH },
        widget: {
          type: 'button',
          label: `${stage.title} (${stateLabel})`,
          selected,
          onPress: () => {
            selectStage(ctrl, stage.stageId, host)
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawWorldMapNode(
              ctx,
              rect,
              ch,
              {
                unlocked,
                cleared,
                selected,
                time: worldMapView.time,
                compact: compactMap,
                showLabel: true,
                zoom: Math.max(1.15, worldMapView.cam.zoom),
                isNextStory,
                isSideQuest: false
              },
              st
            )
        }
      })
    })
  }
  pinEntries.sort((a, b) => a.zOrder - b.zOrder)

  const regionBanners: ProjectedRegionBanner[] = []
  for (const reg of buildDioramaLandmarks().regions) {
    if (!campaignRegions.has(reg.region)) continue
    const rp = worldMapView.projectPoint(reg.mapX, reg.mapY, w, h, 0.95)
    if (!rp) continue
    if (rp.y < topClearY || rp.y > bottomClearY) continue
    regionBanners.push({
      name: reg.name,
      tierRange: reg.tierRange,
      x: rp.x,
      y: rp.y,
      accentHex: reg.accentHex,
      futureFrontier: reg.futureFrontier
    })
  }

  const bgOverlay = boxNode({
    id: 'arena-world-map-overlay',
    style: { anchor: 'fill' },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawWorldMap3DOverlay(ctx, rect, {
          time: worldMapView.time,
          zoom: worldMapView.cam.zoom,
          yaw: worldMapView.cam.yaw,
          flyInProgress: getDioramaFlyInProgress(worldMapView.cam),
          regionBanners,
          compact: compactMap
        })
    }
  })

  return [bgOverlay, ...pinEntries.map((entry) => entry.node)]
}

export function buildArenaMapTree(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  w: number,
  h: number,
  worldMapView?: ArenaWorldMapView
): LayoutNode {
  const safe = vp.safeArea
  const narrow = w < 480
  const layout = getArenaMapBandLayout(vp)
  const is3DWorldMap = Boolean(worldMapView)
  const header = buildHeader(ctrl, host, vp, narrow, worldMapView)
  const route = is3DWorldMap ? null : buildRouteStrip(ctrl, host, vp)
  const boardBand = boxNode({
    id: 'arena-map-board-band',
    style: { grow: 1, minHeight: vp.isLandscapePhone ? 190 : 0 }
  })
  const bottom = buildBottomStrip(ctrl, host, vp)
  const safeChildren: LayoutNode[] = [header]
  if (route) safeChildren.push(route)
  safeChildren.push(boardBand, bottom)

  const layers: LayoutNode[] = []
  if (is3DWorldMap && worldMapView) {
    const topClearY = safe.top + layout.headerHeight + 6
    const bottomClearY = h - safe.bottom - layout.bottomHeight - 6
    layers.push(
      ...buildProjectedWorldMapLayers(ctrl, host, vp, w, h, worldMapView, topClearY, bottomClearY)
    )
  }
  layers.push(
    column({
      id: 'arena-map-safe-layer',
      style: {
        anchor: 'fill',
        padding: [safe.top, safe.right, safe.bottom, safe.left],
        gap: layout.gap
      }
    }, safeChildren)
  )
  return overlay({ id: 'arena-map-root', style: { anchor: 'fill' } }, layers)
}
