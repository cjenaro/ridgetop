import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CAMPAIGN_STAGES,
  isArenaCampaignStageUnlocked
} from '../arena-campaign.ts'
import type { ArenaCampaignCurveBand, ArenaCampaignStageSpec } from '../arena-campaign.ts'
import { ARENA_PRESETS } from '../arena-sim.ts'
import {
  computeArenaMapBoardBand,
  deploySandboxPreset,
  deploySelectedStage,
  getArenaMapBandLayout,
  selectSandboxPreset,
  selectStage,
  setCampTab,
  setMapMode,
  toggleMechanicTip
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
  drawPanel,
  drawParagraph,
  drawSurface,
  drawTab,
  drawText,
  measureText
} from '../ui-art.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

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

const SANDBOX_SHORT_LABELS: Readonly<Record<0 | 1 | 2 | 3, string>> = {
  0: 'Causeway',
  1: 'Prism',
  2: 'Caldera',
  3: 'Gambit'
}

const STAGE_SHORT_LABELS: Readonly<Record<string, string>> = {
  border_watch: 'Border',
  miller_ford: "Millers'",
  sunken_bridge: 'Sunken',
  lantern_crypt: 'Lantern',
  frostspire_pass: 'Frostspire',
  obsidian_gate: 'Obsidian',
  eclipse_throne: 'Eclipse'
}

const SANDBOX_MECHANIC_TITLE = 'Free Play Arena'
const SANDBOX_MECHANIC_TIP =
  'Deploy into any preset for a full-handed skirmish. Use Campaign mode to progress stages and earn rewards.'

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

function getSelectedPreset(ctrl: ArenaCampaignControllerState) {
  return ARENA_PRESETS[ctrl.selectedPresetIndex] ?? ARENA_PRESETS[0]
}

function drawSandboxPresetNode(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  index: 0 | 1 | 2 | 3,
  title: string,
  selected: boolean,
  st: CanvasWidgetDrawState
): void {
  const { x, y, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const drawY = y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const faceH = Math.max(6, drawH - 3)
  drawSurface(ctx, { x, y: drawY, width: w, height: drawH }, {
    r: RADIUS.sm,
    lipH: 3,
    fill: selected ? '#4f78c7' : hot ? '#3d5182' : '#2d426d',
    fillBot: selected ? '#274d99' : hot ? '#29395f' : '#202e50',
    border: selected ? COLOR.accentHi : COLOR.outline,
    glow: selected ? COLOR.glow : undefined
  })
  drawText(ctx, `${index + 1}`, x + 8, drawY + 15, {
    size: 11,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.accentHi,
    display: true,
    stroke: true,
    strokeWidth: 2
  })
  drawIcon(ctx, selected ? 'flag' : 'sparkle', x + w - 14, drawY + 15, 11, selected ? COLOR.accentHi : COLOR.muted)
  drawText(ctx, SANDBOX_SHORT_LABELS[index], x + w / 2, drawY + faceH - 17, {
    size: w < 52 ? 8 : 9.5,
    weight: 900,
    color: COLOR.text,
    align: 'center',
    maxW: Math.max(18, w - 8),
    display: true,
    stroke: true,
    strokeWidth: 1.8
  })
  drawText(ctx, title, x + w / 2, drawY + faceH - 5, {
    size: 7,
    weight: 800,
    color: COLOR.muted,
    align: 'center',
    maxW: Math.max(18, w - 8),
    display: true
  })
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
  const shortLabel = STAGE_SHORT_LABELS[stage.stageId] ?? stage.title
  const maxLabelW = Math.max(18, w - 8)
  let labelSize = w < 52 ? 8 : 9.5
  while (labelSize > 7 && measureText(ctx, shortLabel, labelSize, 900, true) > maxLabelW) {
    labelSize -= 0.5
  }
  drawText(ctx, shortLabel, x + w / 2, titleY, {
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

function buildSandboxPresetRow(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  height: number
): LayoutNode {
  const nodes = ARENA_PRESETS.map((preset) => {
    const selected = ctrl.selectedPresetIndex === preset.index
    return boxNode({
      id: `arena-map-preset-${preset.index}`,
      style: { grow: 1, height },
      widget: {
        type: 'button',
        label: preset.title,
        selected,
        onPress: () => {
          selectSandboxPreset(ctrl, preset.index, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawSandboxPresetNode(ctx, rect, preset.index, preset.title, selected, st)
      }
    })
  })
  return row({ id: 'arena-map-preset-row', style: { height, gap: 4, align: 'center' } }, nodes)
}

function buildRouteStrip(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile
): LayoutNode {
  const routeHeight = getArenaMapBandLayout(vp).routeHeight
  const rowHeight = routeHeight - 4
  const sandbox = ctrl.mapMode === 'sandbox'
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
      sandbox
        ? buildSandboxPresetRow(ctrl, host, rowHeight)
        : buildStageRow(ctrl, host, rowHeight)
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

function buildHeader(ctrl: ArenaCampaignControllerState, host: ArenaCampaignHost, vp: ViewportProfile): LayoutNode {
  const headerHeight = getArenaMapBandLayout(vp).headerHeight
  const sandbox = ctrl.mapMode === 'sandbox'
  const modeBtnW = vp.isPortraitPhone ? 64 : 76
  return row({
    id: 'arena-map-header',
    style: { height: headerHeight, gap: vp.isPortraitPhone ? 4 : 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-map-heading',
      style: { grow: 1, height: 44 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawSurface(ctx, rect, {
            r: RADIUS.md,
            lipH: 3,
            fill: '#2d426d',
            fillBot: '#1c2947'
          })
          drawText(ctx, sandbox ? 'SHARD SANDBOX' : 'SHARD CAMPAIGN', rect.x + 12, rect.y + 16, {
            size: vp.isPortraitPhone ? 12.5 : 14,
            weight: 900,
            color: COLOR.text,
            maxW: Math.max(24, rect.width - 24),
            display: true,
            stroke: true,
            strokeWidth: 2.4
          })
          drawText(ctx, sandbox ? 'Four free-play arena presets' : 'Seven-stage tactical arena ladder', rect.x + 12, rect.y + 31, {
            size: 9.5,
            weight: 700,
            color: COLOR.muted,
            maxW: Math.max(24, rect.width - 24),
            display: true
          })
        }
      }
    }),
    boxNode({
      id: 'arena-map-mode-campaign',
      style: { width: modeBtnW, height: 44 },
      widget: {
        type: 'button',
        label: 'Campaign',
        selected: !sandbox,
        onPress: () => {
          setMapMode(ctrl, 'campaign', host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawTab(ctx, rect, 'Campaign', { ...st, selected: !sandbox })
      }
    }),
    boxNode({
      id: 'arena-map-mode-sandbox',
      style: { width: modeBtnW, height: 44 },
      widget: {
        type: 'button',
        label: 'Sandbox',
        selected: sandbox,
        onPress: () => {
          setMapMode(ctrl, 'sandbox', host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawTab(ctx, rect, 'Sandbox', { ...st, selected: sandbox })
      }
    }),
    boxNode({
      id: 'arena-map-gold',
      style: { width: vp.isPortraitPhone ? 86 : 108, height: 44 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawGoldReadout(ctx, rect, ctrl.progress.gold)
      }
    })
  ])
}

function getDetailCopy(ctrl: ArenaCampaignControllerState): {
  readonly title: string
  readonly chipLabel: string
  readonly chipColor: string
  readonly mechanicTitle: string
  readonly mechanicTip: string
} {
  if (ctrl.mapMode === 'sandbox') {
    const preset = getSelectedPreset(ctrl)
    return {
      title: preset.title,
      chipLabel: 'SANDBOX',
      chipColor: COLOR.accentHi,
      mechanicTitle: SANDBOX_MECHANIC_TITLE,
      mechanicTip: SANDBOX_MECHANIC_TIP
    }
  }
  const stage = getSelectedStage(ctrl)
  return {
    title: stage.title,
    chipLabel: CURVE_BAND_LABELS[stage.curveBand],
    chipColor: CURVE_BAND_COLORS[stage.curveBand],
    mechanicTitle: stage.mechanicIntroTitle,
    mechanicTip: stage.mechanicIntroTip
  }
}

function buildInfoBlock(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile
): LayoutNode {
  const copy = getDetailCopy(ctrl)
  const chipW = vp.isPortraitPhone ? 82 : 96
  const line1 = row({
    id: 'arena-map-info-line',
    style: { height: 18, gap: 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-map-detail-title',
      style: { grow: 1, height: 18 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawText(ctx, copy.title, rect.x, rect.y + rect.height / 2 + 0.5, {
            size: vp.isPortraitPhone ? 13 : 14,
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
      style: { width: chipW, height: 18 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawChip(ctx, rect.x, rect.y + 1, copy.chipLabel, {
            h: 16,
            size: 8.5,
            color: copy.chipColor,
            bg: '#1c2642',
            border: COLOR.outline
          })
        }
      }
    })
  ])

  const mechanicButton = boxNode({
    id: 'arena-map-mechanic-title',
    style: { height: 44 },
    widget: {
      type: 'button',
      label: `${copy.mechanicTitle} (mechanic tip)`,
      selected: ctrl.mechanicTipOpen,
      onPress: () => {
        toggleMechanicTip(ctrl, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
        const active = ctrl.mechanicTipOpen || st.selected
        const hot = (st.hovered || st.focused) && !st.disabled
        drawSurface(ctx, rect, {
          r: RADIUS.sm,
          lipH: 2,
          fill: active ? '#3d5182' : hot ? '#2d3d64' : '#202c4b',
          fillBot: active ? '#29395f' : '#18223c',
          border: active ? COLOR.accentHi : COLOR.outline
        })
        const cy = rect.y + (rect.height - 2) / 2 + 0.5
        drawIcon(ctx, 'sparkle', rect.x + 15, cy - 0.5, 12, COLOR.accentHi)
        drawText(ctx, copy.mechanicTitle, rect.x + 28, cy, {
          size: 11.5,
          weight: 900,
          color: COLOR.accentHi,
          maxW: Math.max(24, rect.width - 52),
          display: true,
          stroke: true,
          strokeWidth: 2
        })
        drawIcon(ctx, active ? 'chevron-down' : 'chevron-up', rect.x + rect.width - 14, cy - 0.5, 12, active ? COLOR.accentHi : COLOR.muted)
      }
    }
  })

  return column({
    id: 'arena-map-info-block',
    style: { height: 64, gap: 2 }
  }, [line1, mechanicButton])
}

function buildActionRow(ctrl: ArenaCampaignControllerState, host: ArenaCampaignHost, vp: ViewportProfile): LayoutNode {
  const state = ctrl.mapMode === 'sandbox' ? 'available' : getStageNodeState(getSelectedStage(ctrl), ctrl)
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
          if (ctrl.mechanicTipOpen) toggleMechanicTip(ctrl, host)
          if (ctrl.mapMode === 'sandbox') {
            deploySandboxPreset(ctrl, host)
          } else {
            deploySelectedStage(ctrl, host)
          }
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
  const info = buildInfoBlock(ctrl, host, vp)
  const actions = buildActionRow(ctrl, host, vp)
  const content = vp.isPortraitPhone
    ? column({ id: 'arena-map-bottom-col', style: { padding: [2, 8], gap: 4 } }, [info, actions])
    : row({
        id: 'arena-map-bottom-row',
        style: { height: bottomHeight - 4, padding: [0, 8], gap: 8, align: 'center' }
      }, [
        column({ id: 'arena-map-bottom-left', style: { grow: 1, height: 64 } }, [info]),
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

function buildMechanicPopover(
  ctrl: ArenaCampaignControllerState,
  vp: ViewportProfile,
  w: number,
  h: number
): LayoutNode | null {
  if (!ctrl.mechanicTipOpen) return null
  const copy = getDetailCopy(ctrl)
  const band = computeArenaMapBoardBand(vp, w, h)
  const popW = vp.isLandscapePhone
    ? 224
    : Math.min(320, Math.max(180, band.width - 16))
  const charsPerLine = Math.max(12, Math.floor(Math.max(60, popW - 24) / 6))
  const tipLines = Math.max(2, Math.ceil(copy.mechanicTip.length / charsPerLine))
  const desiredH = 25 + tipLines * 12.5 + 12
  const popH = Math.min(band.height - 8, Math.max(100, Math.ceil(desiredH)))
  const popX = vp.isLandscapePhone
    ? vp.safeArea.left + 2
    : Math.round(band.x + Math.max(8, (band.width - popW) / 2))
  const popY = Math.round(band.y + band.height - popH - 4)
  return boxNode({
    id: 'arena-map-mechanic-popover',
    style: {
      anchor: 'top-left',
      inset: [popX, popY],
      width: popW,
      height: popH
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawPanel(ctx, rect, { r: RADIUS.md, lipH: 3, fill: '#243358', fillBot: '#141d35', border: COLOR.accentHi })
        drawText(ctx, copy.mechanicTitle, rect.x + 12, rect.y + 15, {
          size: 11.5,
          weight: 900,
          color: COLOR.accentHi,
          maxW: Math.max(40, rect.width - 24),
          display: true,
          stroke: true,
          strokeWidth: 2
        })
        drawParagraph(ctx, copy.mechanicTip, rect.x + 12, rect.y + 25, Math.max(40, rect.width - 24), Math.max(24, rect.height - 35), {
          size: 10,
          weight: 700,
          color: COLOR.text,
          lineHeight: 12.5,
          display: true
        })
      }
    }
  })
}

export function buildArenaMapTree(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  w: number,
  h: number
): LayoutNode {
  const safe = vp.safeArea
  const layout = getArenaMapBandLayout(vp)
  const header = buildHeader(ctrl, host, vp)
  const route = buildRouteStrip(ctrl, host, vp)
  const boardBand = boxNode({
    id: 'arena-map-board-band',
    style: { grow: 1, minHeight: vp.isLandscapePhone ? 190 : 0 }
  })
  const bottom = buildBottomStrip(ctrl, host, vp)
  const popover = buildMechanicPopover(ctrl, vp, w, h)
  const layers: LayoutNode[] = [
    column({
      id: 'arena-map-safe-layer',
      style: {
        anchor: 'fill',
        padding: [safe.top, safe.right, safe.bottom, safe.left],
        gap: layout.gap
      }
    }, [header, route, boardBand, bottom])
  ]
  if (popover) layers.push(popover)
  return overlay({ id: 'arena-map-root', style: { anchor: 'fill' } }, layers)
}
