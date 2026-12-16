import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CARDS,
  ARENA_MAX_PRISM_TWISTS_PER_TURN,
  ARENA_PRESETS,
  getArenaCardTargetTiles,
  getArenaHeroSkills,
  getArenaUnit
} from '../arena-sim.ts'
import type { ArenaActionPreview, ArenaCardId, ArenaCardSpec, ArenaSkillSpec, ArenaUnit } from '../arena-sim.ts'
import {
  ARENA_CAMPAIGN_STAGES,
  ARENA_CAMPAIGN_STAGE_BY_ID,
  isArenaCampaignStageUnlocked
} from '../arena-campaign.ts'
import type { ArenaCampaignCurveBand, ArenaCampaignStageSpec } from '../arena-campaign.ts'
import {
  armArenaCard,
  armArenaMove,
  armArenaSkill,
  cancelArenaSelection,
  commitLockedArenaPreview,
  resolveArenaHoverPreview,
  restartArenaBattle,
  selectArenaHero,
  showArenaLockedControlToast,
  switchArenaPreset,
  triggerArenaEndTurn,
  triggerArenaResetTurn,
  triggerArenaUndo
} from '../app/arena-controller.ts'
import type { ArenaControllerHost, ArenaControllerState } from '../app/arena-controller.ts'
import { checkDiscoveryTipForArenaCampaign, getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import type { CrownshardSession } from '../app/session.ts'
import { buildGuidedTutorialOverlay } from './overlays.ts'
import {
  COLOR,
  RADIUS,
  TYPE,
  drawApCrystal,
  drawBar,
  drawButton,
  drawChip,
  drawHintPill,
  drawIcon,
  drawKeycap,
  drawLabel,
  drawModal,
  drawPanel,
  drawParagraph,
  drawSegmentTrack,
  drawSheet,
  drawSurface,
  drawTab,
  drawText,
  drawToast,
  drawWell,
  measureText,
  rr
} from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

const PRESET_SHORT_LABELS: readonly string[] = ['Causeway', 'Prism', 'Caldera', 'Gambit']

function getPresetShortLabel(index: number, fallbackTitle: string): string {
  return PRESET_SHORT_LABELS[index] ?? fallbackTitle
}

const CARD_SHORT_LABELS: Readonly<Record<ArenaCardId, string>> = {
  deploy_prism: 'Prism',
  deploy_pulse: 'Pulse',
  gale_shift: 'Gale',
  prism_twist: 'Twist'
}

const CARD_KEYCAPS: Readonly<Record<ArenaCardId, string>> = {
  deploy_prism: 'Q',
  deploy_pulse: 'W',
  gale_shift: 'E',
  prism_twist: 'T'
}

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

function getCampaignStage(ctrl: ArenaControllerState): ArenaCampaignStageSpec | null {
  const stageId = ctrl.arena.stageId
  if (!stageId) return null
  return ARENA_CAMPAIGN_STAGE_BY_ID[stageId] ?? null
}

function getNextCampaignStage(stage: ArenaCampaignStageSpec): ArenaCampaignStageSpec | null {
  return ARENA_CAMPAIGN_STAGES.find((entry) => entry.stageIndex === stage.stageIndex + 1) ?? null
}

function buildCampaignStageBanner(stage: ArenaCampaignStageSpec, height: number): LayoutNode {
  return boxNode({
    id: 'arena-campaign-stage-banner',
    style: { grow: 1, height },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawSurface(ctx, rect, {
          r: RADIUS.md,
          lipH: 3,
          fill: '#243154',
          fillBot: '#18223d'
        })
        const cy = rect.y + (rect.height - 3) / 2
        const titleSize = rect.height >= 46 ? 12 : 11
        drawText(ctx, stage.title, rect.x + 10, cy - (rect.height >= 40 ? 5 : 0), {
          size: titleSize,
          weight: 900,
          color: COLOR.text,
          maxW: Math.max(24, rect.width - 100),
          display: true,
          stroke: true,
          strokeWidth: 2.2
        })
        if (rect.height >= 40) {
          drawText(ctx, `${CURVE_BAND_LABELS[stage.curveBand]} · Stage ${stage.stageIndex + 1}`, rect.x + 10, cy + 9, {
            size: 9.5,
            weight: 800,
            color: CURVE_BAND_COLORS[stage.curveBand],
            maxW: Math.max(24, rect.width - 100),
            display: true
          })
        }
        drawText(ctx, CURVE_BAND_LABELS[stage.curveBand], rect.x + rect.width - 10, cy + 0.5, {
          size: 9.5,
          weight: 900,
          color: CURVE_BAND_COLORS[stage.curveBand],
          align: 'right',
          maxW: Math.min(74, Math.max(24, rect.width - 70)),
          display: true,
          stroke: true,
          strokeWidth: 2
        })
      }
    }
  })
}

function buildBlueprintBanner(title: string, height: number): LayoutNode {
  return boxNode({
    id: 'arena-blueprint-banner',
    style: { grow: 1, height },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawSurface(ctx, rect, {
          r: RADIUS.md,
          lipH: 3,
          fill: '#243154',
          fillBot: '#18223d'
        })
        const cy = rect.y + (rect.height - 3) / 2
        const chipH = rect.height >= 40 ? 20 : 18
        const chipSize = rect.height >= 40 ? 9 : 8.5
        const chipText = 'Editor blueprint'
        const chipW = Math.round(measureText(ctx, chipText, chipSize, 800, true) + chipH * 0.78)
        drawChip(ctx, rect.x + rect.width - 8, rect.y + (rect.height - chipH) / 2, chipText, {
          h: chipH,
          size: chipSize,
          color: COLOR.accentHi,
          bg: '#2b2415',
          border: COLOR.outline,
          align: 'right'
        })
        drawText(ctx, title, rect.x + 10, cy + 0.5, {
          size: rect.height >= 40 ? 12 : 11,
          weight: 900,
          color: COLOR.text,
          maxW: Math.max(24, rect.width - chipW - 28),
          display: true,
          stroke: true,
          strokeWidth: 2.2
        })
      }
    }
  })
}

function getPreviewAccent(preview: ArenaActionPreview): string {
  const hasKo = preview.events.some((ev) => ev.kind === 'ko' || ev.kind === 'chasm_ko')
  if (hasKo) return COLOR.danger
  const hasShard = preview.events.some(
    (ev) => ev.kind === 'pulse_detonate' || ev.kind === 'prism_rotate' || ev.kind === 'shard_deploy'
  )
  if (hasShard) return COLOR.ap
  const hasDmg = preview.events.some((ev) => ev.kind === 'damage')
  if (hasDmg) return COLOR.accent
  return COLOR.good
}

function drawTurnApPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  turn: number,
  ap: number,
  maxAp: number,
  compact: boolean
): void {
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: '#243154',
    fillBot: '#18223d'
  })
  const faceH = rect.height - 3
  const cy = rect.y + faceH / 2
  const padX = compact ? 8 : 12

  if (compact && rect.width < 150) {
    // Crisp single-line "T1 · AP 2/2" centered pill so narrow landscape phones never crowd text & gems
    const turnStr = `T${turn}`
    const sepStr = ' · '
    const apStr = `AP ${ap}/${maxAp}`
    const fontSize = 11.5
    const turnW = measureText(ctx, turnStr, fontSize, 900, true)
    const sepW = measureText(ctx, sepStr, fontSize, 800, true)
    const apW = measureText(ctx, apStr, fontSize, 900, true)
    const totalW = turnW + sepW + apW
    const startX = rect.x + Math.max(padX, (rect.width - totalW) / 2)

    drawText(ctx, turnStr, startX, cy + 0.5, {
      size: fontSize,
      weight: 900,
      color: COLOR.accentHi,
      display: true,
      stroke: true,
      strokeWidth: 2.2
    })
    drawText(ctx, sepStr, startX + turnW, cy + 0.5, {
      size: fontSize,
      weight: 800,
      color: COLOR.faint,
      display: true
    })
    drawText(ctx, apStr, startX + turnW + sepW, cy + 0.5, {
      size: fontSize,
      weight: 900,
      color: ap > 0 ? COLOR.ap : COLOR.faint,
      display: true,
      stroke: true,
      strokeWidth: 2.2
    })
    return
  }

  drawText(ctx, compact ? `T${turn}` : `Turn ${turn}`, rect.x + padX, cy + 0.5, {
    size: compact ? 11.5 : 13,
    weight: 900,
    color: COLOR.accentHi,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })

  const rightText = `AP ${ap}/${maxAp}`
  const rightX = rect.x + rect.width - padX
  drawText(ctx, rightText, rightX, cy + 0.5, {
    size: compact ? 11 : 12.5,
    weight: 900,
    color: ap > 0 ? COLOR.ap : COLOR.faint,
    align: 'right',
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })

  // Draw AP crystals neatly in the center only when width comfortably clears both labels
  if (rect.width >= (compact ? 150 : 168)) {
    const gemR = compact ? 5.5 : 7
    const spacing = gemR * 2 + 5
    const totalW = maxAp * spacing - 5
    const startX = rect.x + rect.width / 2 - totalW / 2 + gemR
    for (let i = 0; i < maxAp; i++) {
      drawApCrystal(ctx, startX + i * spacing, cy, gemR, i < ap)
    }
  }
}

function drawHeroPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  hero: ArenaUnit,
  selected: boolean,
  st: CanvasWidgetDrawState,
  compact: boolean
): void {
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const lip = pressed ? 1 : 3
  const faceH = Math.max(6, drawH - lip)
  const r = RADIUS.md

  ctx.save()
  if (!hero.alive) ctx.globalAlpha *= 0.45

  const fillTop = selected ? '#3f68ad' : hot ? '#3d5182' : '#2b3a61'
  const fillBot = selected ? '#234482' : hot ? '#2b3a61' : '#1b2645'
  const borderCol = selected ? COLOR.accentHi : COLOR.outline

  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: lip,
    fill: fillTop,
    fillBot,
    border: borderCol,
    glow: selected ? COLOR.glow : undefined
  })

  const padX = compact ? 7 : 10
  const topY = y + (compact ? 12 : 15)
  const nameSize = compact ? 11 : 12.5

  // Status indicator (check when both moved & acted, gold dot when ready, blue dot when moved only)
  const dotR = compact ? 4.5 : 5.5
  const dotX = x + w - padX - dotR
  const dotY = topY
  if (hero.alive) {
    ctx.beginPath()
    ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2)
    if (hero.acted && hero.moved) {
      ctx.fillStyle = '#3b4a70'
    } else if (!hero.acted) {
      ctx.fillStyle = hero.moved ? COLOR.accent : COLOR.good
    } else {
      ctx.fillStyle = COLOR.ally
    }
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.4
    ctx.stroke()
    if (hero.acted && hero.moved) {
      drawIcon(ctx, 'check', dotX, dotY, dotR * 1.45, COLOR.muted)
    }
  } else {
    drawIcon(ctx, 'skull', dotX, dotY, dotR * 2, COLOR.danger)
  }

  drawText(ctx, hero.name, x + padX, topY, {
    size: nameSize,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.text,
    maxW: Math.max(24, w - padX * 2 - dotR * 2 - 6),
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  // HP bar + concise HP readout
  const barH = compact ? 7 : 9
  const barY = y + faceH - barH - (compact ? 6 : 8)
  const hpLabel = hero.alive ? `${hero.hp}/${hero.maxHp}` : 'KO'
  const hpTextW = compact ? 28 : 34
  const barW = Math.max(20, w - padX * 2 - hpTextW - 4)
  const ratio = hero.maxHp > 0 ? hero.hp / hero.maxHp : 0
  const hpCol = ratio <= 0.35 ? COLOR.danger : ratio <= 0.65 ? COLOR.accent : COLOR.good

  drawBar(ctx, x + padX, barY, barW, barH, ratio, hpCol, COLOR.wellDeep, hero.maxHp <= 8 ? hero.maxHp : 0)
  drawText(ctx, hpLabel, x + w - padX, barY + barH / 2 + 0.5, {
    size: compact ? 9.5 : 10.5,
    weight: 900,
    color: hero.alive ? COLOR.muted : COLOR.danger,
    align: 'right',
    display: true
  })

  ctx.restore()
}

function drawActionTile(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: {
    readonly title: string
    readonly subtitle?: string
    readonly keycap?: string
    readonly showKeycaps: boolean
    readonly accent: string
    readonly badge?: string
    readonly badgeColor?: string
  },
  st: CanvasWidgetDrawState
): void {
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const lip = pressed ? 1 : 3
  const faceH = Math.max(6, drawH - lip)
  const r = RADIUS.md

  ctx.save()
  if (st.disabled) ctx.globalAlpha *= 0.45

  const fillTop = st.selected ? '#4f78c7' : hot ? '#455b8f' : '#31426b'
  const fillBot = st.selected ? '#274d99' : hot ? '#2e3f69' : '#202c4d'
  const borderCol = st.selected ? COLOR.accentHi : COLOR.outline

  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: lip,
    fill: fillTop,
    fillBot,
    border: borderCol,
    glow: st.selected ? COLOR.glow : undefined
  })

  // Left color stripe indicating action category
  rr(ctx, x + 3, y + 4, 4, Math.max(6, faceH - 8), 2)
  ctx.fillStyle = st.selected ? COLOR.accentHi : opts.accent
  ctx.fill()

  const leftPad = 12
  let rightPad = 8
  if (opts.showKeycaps && opts.keycap && w >= 66) {
    const kcSize = h >= 48 ? 17 : 15
    const kcW = drawKeycap(ctx, x + w - kcSize - 6, y + 4, opts.keycap, kcSize, st.disabled)
    rightPad = Math.max(rightPad, kcW + 10)
  }

  const hasSub = Boolean(opts.subtitle) && faceH >= 34
  const titleY = hasSub ? y + faceH * 0.36 : y + faceH / 2 + 0.5
  const titleSize = h >= 48 ? 12.5 : 11

  drawText(ctx, opts.title, x + leftPad, titleY, {
    size: titleSize,
    weight: 900,
    color: st.selected ? '#ffffff' : COLOR.text,
    maxW: Math.max(18, w - leftPad - rightPad),
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  if (hasSub && opts.subtitle) {
    drawText(ctx, opts.subtitle, x + leftPad, y + faceH * 0.72, {
      size: h >= 48 ? 10 : 9.5,
      weight: 800,
      color: st.selected ? COLOR.accentHi : COLOR.muted,
      maxW: Math.max(18, w - leftPad - (opts.badge ? 38 : 8)),
      display: true
    })
  }

  if (opts.badge) {
    drawText(ctx, opts.badge, x + w - 8, hasSub ? y + faceH * 0.72 : y + faceH / 2 + 0.5, {
      size: 9.5,
      weight: 900,
      color: opts.badgeColor ?? COLOR.ap,
      align: 'right',
      display: true,
      stroke: true,
      strokeWidth: 2
    })
  }

  ctx.restore()
}

function drawKeycappedButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  label: string,
  st: CanvasWidgetDrawState,
  opts: {
    readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
    readonly icon?: 'chevron-left' | 'rotate-left' | 'auto' | 'play' | 'check' | 'close'
    readonly keycap?: string
    readonly showKeycaps: boolean
    readonly size?: number
  }
): void {
  drawButton(ctx, rect, label, st, {
    variant: opts.variant,
    icon: opts.icon,
    size: opts.size
  })
  if (opts.showKeycaps && opts.keycap && rect.width >= 68) {
    const kcSize = rect.height >= 46 ? 16 : 14
    drawKeycap(ctx, rect.x + rect.width - kcSize - 5, rect.y + 4, opts.keycap, kcSize, st.disabled)
  }
}

function isCardPlayable(ctrl: ArenaControllerState, card: ArenaCardSpec): boolean {
  const { arena } = ctrl
  if (arena.phase !== 'player') return false
  const usableIds: readonly string[] = arena.usableCardIds
  if (!usableIds.includes(card.id)) return false
  if (arena.ap < card.cost) return false
  if (card.id === 'prism_twist') {
    if (arena.prismTwistsUsed >= ARENA_MAX_PRISM_TWISTS_PER_TURN) return false
  } else if (arena.usedCardsThisTurn.includes(card.id)) {
    return false
  }
  return getArenaCardTargetTiles(arena, card.id).length > 0
}

function buildPresetTabs(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  height: number,
  compact: boolean,
  pad = 2
): LayoutNode {
  const tabs: LayoutNode[] = ARENA_PRESETS.map((preset) => {
    const label = getPresetShortLabel(preset.index, preset.title)
    const active = ctrl.arena.presetIndex === preset.index
    return boxNode({
      id: `arena-preset-${preset.index}`,
      style: { grow: Math.max(6, label.length + 2), height },
      widget: {
        type: 'button',
        label: preset.title,
        selected: active,
        onPress: () => switchArenaPreset(ctrl, preset.index, host),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawTab(ctx, rect, label, { ...st, selected: active })
      }
    })
  })

  const desktopTrackW = Math.max(280, ARENA_PRESETS.length * 92 + 12)
  return boxNode({
    id: 'arena-preset-track',
    style: compact ? { grow: 1, height: height + pad * 2 } : { width: desktopTrackW, height: height + pad * 2 },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect)
    }
  }, [
    row({
      id: 'arena-preset-row',
      style: { padding: pad, gap: 3, align: 'center' }
    }, tabs)
  ])
}

function buildTopBar(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number
): { readonly node: LayoutNode; readonly height: number } {
  const { arena } = ctrl
  const rowH = vp.isPhone || vp.isTouchPrimary ? 44 : 42
  const hasUndo = arena.undoStack.length > 0
  const campaignStage = ctrl.source === 'campaign' ? getCampaignStage(ctrl) : null
  const blueprintTitle = ctrl.source === 'blueprint' ? arena.title : null

  const backBtn = boxNode({
    id: 'arena-back',
    style: { width: vp.isPortraitPhone ? 56 : vp.isLandscapePhone ? 80 : 82, height: rowH },
    widget: {
      type: 'button',
      label: 'Back',
      onPress: () => host.onExitToTitle(),
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawButton(ctx, rect, vp.isPortraitPhone ? '' : 'Back', st, {
          variant: 'ghost',
          icon: 'chevron-left',
          size: 12
        })
    }
  })

  const turnApPill = boxNode({
    id: 'arena-turn-ap',
    style: vp.isLandscapePhone
      ? { width: safeW < 700 ? 106 : 112, height: rowH }
      : { grow: 1, height: rowH, minWidth: vp.isPortraitPhone ? 104 : 124 },
    widget: {
      type: 'panel',
      blocksPointer: false,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawTurnApPill(ctx, rect, arena.turn, arena.ap, arena.maxAp, vp.isPhone)
    }
  })

  const undoBtn = boxNode({
    id: 'arena-undo',
    style: { width: vp.isPortraitPhone ? 66 : vp.isLandscapePhone ? 78 : 88, height: rowH },
    widget: {
      type: 'button',
      label: 'Undo',
      disabled: !hasUndo || arena.phase !== 'player',
      onPress: () => {
        triggerArenaUndo(ctrl, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawKeycappedButton(ctx, rect, 'Undo', st, {
          variant: 'secondary',
          icon: vp.isLandscapePhone ? 'rotate-left' : undefined,
          keycap: 'Z',
          showKeycaps: vp.showKeycaps,
          size: vp.isPhone ? 11.5 : 12.5
        })
    }
  })

  const resetBtn = boxNode({
    id: 'arena-reset',
    style: { width: vp.isPortraitPhone ? 66 : vp.isLandscapePhone ? 82 : 88, height: rowH },
    widget: {
      type: 'button',
      label: 'Reset',
      onPress: () => {
        if (arena.phase === 'player' && arena.undoStack.length > 0) {
          triggerArenaResetTurn(ctrl, host)
        } else if (ctrl.providedState) {
          restartArenaBattle(ctrl, host)
        } else {
          switchArenaPreset(ctrl, arena.presetIndex, host)
        }
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawKeycappedButton(ctx, rect, 'Reset', st, {
          variant: 'secondary',
          icon: vp.isLandscapePhone ? 'auto' : undefined,
          keycap: 'R',
          showKeycaps: vp.showKeycaps,
          size: vp.isPhone ? 11.5 : 12.5
        })
    }
  })

  if (vp.isPortraitPhone) {
    const presetRowH = rowH + 4
    const topBarH = rowH + presetRowH + 4
    const node = column({
      id: 'arena-top-bar',
      style: {
        anchor: 'top',
        width: safeW,
        height: topBarH,
        gap: 4
      }
    }, [
      row({ id: 'arena-top-row-1', style: { height: rowH, gap: 4, align: 'center' } }, [
        backBtn,
        turnApPill,
        undoBtn,
        resetBtn
      ]),
      row({ id: 'arena-top-row-2', style: { height: presetRowH, gap: 4, align: 'center' } }, [
        campaignStage
          ? buildCampaignStageBanner(campaignStage, presetRowH)
          : blueprintTitle !== null
            ? buildBlueprintBanner(blueprintTitle, presetRowH)
            : buildPresetTabs(ctrl, host, rowH, true)
      ])
    ])
    return { node, height: topBarH }
  }

  const barW = vp.isLandscapePhone ? safeW : Math.min(safeW, 1140)
  const lsTrackPad = 1
  const trackH = rowH + lsTrackPad * 2
  const presetsNode = campaignStage
    ? buildCampaignStageBanner(campaignStage, vp.isLandscapePhone ? trackH : rowH - 4)
    : blueprintTitle !== null
      ? buildBlueprintBanner(blueprintTitle, vp.isLandscapePhone ? trackH : rowH - 4)
    : vp.isLandscapePhone
    ? boxNode({
        id: 'arena-preset-track-ls',
        style: { grow: 1, height: trackH },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect)
        }
      }, [
        row({
          id: 'arena-preset-row-ls',
          style: { padding: lsTrackPad, gap: 3, align: 'center' }
        }, ARENA_PRESETS.map((preset) => {
          const label = getPresetShortLabel(preset.index, preset.title)
          const active = arena.presetIndex === preset.index
          return boxNode({
            id: `arena-preset-ls-${preset.index}`,
            style: { grow: Math.max(6, label.length + 2), height: rowH },
            widget: {
              type: 'button',
              label: preset.title,
              selected: active,
              onPress: () => switchArenaPreset(ctrl, preset.index, host),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
                drawTab(ctx, rect, label, { ...st, selected: active })
            }
          })
        }))
      ])
    : buildPresetTabs(ctrl, host, rowH - 4, false)

  const topRowH = vp.isLandscapePhone ? trackH : rowH
  const node = row({
    id: 'arena-top-bar',
    style: {
      anchor: 'top',
      width: barW,
      height: topRowH,
      gap: vp.isLandscapePhone ? (safeW < 700 ? 4 : 5) : 8,
      align: 'center'
    }
  }, [backBtn, presetsNode, turnApPill, undoBtn, resetBtn])

  return { node, height: topRowH }
}

function buildContextBanner(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  topOffset: number
): LayoutNode | null {
  if (ctrl.arena.phase !== 'player') return null

  const pillH = vp.isTouchPrimary || vp.isPhone ? 44 : 36
  const maxBannerW = Math.min(safeW, vp.isPortraitPhone ? safeW : 620)
  const preview = resolveArenaHoverPreview(ctrl)

  if (preview && preview.valid) {
    const accent = getPreviewAccent(preview)
    const showConfirm = vp.isTouchPrimary && ctrl.lockedPreview !== null

    if (showConfirm) {
      return row({
        id: 'arena-preview-bar',
        style: {
          anchor: 'top',
          inset: [0, topOffset],
          width: maxBannerW,
          height: pillH,
          gap: 5,
          align: 'center'
        }
      }, [
        boxNode({
          id: 'arena-preview-pill',
          style: { grow: 1, height: pillH },
          widget: {
            type: 'panel',
            blocksPointer: true,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
              drawHintPill(ctx, rect, preview.summary, accent)
          }
        }),
        boxNode({
          id: 'arena-preview-confirm',
          style: { width: vp.isPortraitPhone ? 92 : 108, height: pillH },
          widget: {
            type: 'button',
            label: 'Confirm',
            primary: true,
            onPress: () => {
              commitLockedArenaPreview(ctrl, host)
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Confirm', st, {
                variant: 'primary',
                icon: 'check',
                size: 12
              })
          }
        }),
        boxNode({
          id: 'arena-preview-cancel',
          style: { width: 44, height: pillH },
          widget: {
            type: 'button',
            label: 'Cancel',
            onPress: () => cancelArenaSelection(ctrl, host),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, '', st, {
                variant: 'ghost',
                icon: 'close',
                size: 12
              })
          }
        })
      ])
    }

    return boxNode({
      id: 'arena-preview-pill',
      style: {
        anchor: 'top',
        inset: [0, topOffset],
        width: maxBannerW,
        height: pillH
      },
      widget: {
        type: 'panel',
        blocksPointer: false,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawHintPill(ctx, rect, preview.summary, accent)
      }
    })
  }

  if (ctrl.armed.kind === 'card' && ctrl.armed.cardId === 'gale_shift' && ctrl.armed.shiftTarget) {
    const prompt = uiCopy(
      vp.isTouchPrimary,
      'Gale Shift: Click adjacent tile to slide 2',
      'Gale Shift: Tap adjacent tile to slide 2'
    )
    return row({
      id: 'arena-gale-dir-bar',
      style: {
        anchor: 'top',
        inset: [0, topOffset],
        width: maxBannerW,
        height: pillH,
        gap: 6,
        align: 'center'
      }
    }, [
      boxNode({
        id: 'arena-gale-dir-pill',
        style: { grow: 1, height: pillH },
        widget: {
          type: 'panel',
          blocksPointer: false,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawHintPill(ctx, rect, prompt, COLOR.ap)
        }
      }),
      boxNode({
        id: 'arena-gale-dir-cancel',
        style: { width: vp.isTouchPrimary ? 44 : 74, height: pillH },
        widget: {
          type: 'button',
          label: 'Cancel',
          onPress: () => cancelArenaSelection(ctrl, host),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, vp.isTouchPrimary ? '' : 'Cancel', st, {
              variant: 'ghost',
              icon: vp.isTouchPrimary ? 'close' : undefined,
              size: 11.5
            })
        }
      })
    ])
  }

  if (ctrl.toastText.length > 0) {
    return boxNode({
      id: 'arena-toast-pill',
      style: {
        anchor: 'top',
        inset: [0, topOffset],
        width: maxBannerW,
        height: 36
      },
      widget: {
        type: 'panel',
        blocksPointer: false,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToast(ctx, rect, ctrl.toastText)
      }
    })
  }

  return null
}

function buildBottomDock(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number
): LayoutNode {
  const { arena } = ctrl
  const allies = arena.units.filter((u) => u.team === 'ally')
  const selectedHero = ctrl.selectedHeroId ? getArenaUnit(arena, ctrl.selectedHeroId) : allies[0]
  const skills: readonly [ArenaSkillSpec, ArenaSkillSpec] | null = selectedHero
    ? getArenaHeroSkills(selectedHero)
    : null

  const compact = vp.isPhone
  const heroBtnH = vp.isPhone ? 44 : 52
  const actionBtnH = vp.isPhone ? 44 : 52
  const cardBtnH = vp.isPhone || vp.isTouchPrimary ? 44 : 44

  const heroNodes: LayoutNode[] = allies.map((hero, idx) => {
    const isSelected = ctrl.selectedHeroId === hero.id
    return boxNode({
      id: `arena-hero-${idx}`,
      style: vp.isPortraitPhone
        ? { grow: 1, height: heroBtnH }
        : vp.isLandscapePhone
          ? { width: 86, height: heroBtnH }
          : { width: 118, height: heroBtnH },
      widget: {
        type: 'button',
        label: hero.name,
        selected: isSelected,
        disabled: !hero.alive || arena.phase !== 'player',
        onPress: () => selectArenaHero(ctrl, hero.id, host),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawHeroPill(ctx, rect, hero, isSelected, st, compact)
      }
    })
  })

  const canMove = Boolean(selectedHero && selectedHero.alive && !selectedHero.moved && arena.phase === 'player')
  const moveSelected = ctrl.armed.kind === 'move' && canMove
  const moveNode = boxNode({
    id: 'arena-move-btn',
    style: {
      width: vp.isPortraitPhone ? 62 : vp.isLandscapePhone ? 68 : 84,
      height: actionBtnH
    },
    widget: {
      type: 'button',
      label: 'Move',
      selected: moveSelected,
      disabled: !canMove,
      onPress: () => armArenaMove(ctrl, host),
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawActionTile(
          ctx,
          rect,
          {
            title: 'Move',
            subtitle: selectedHero ? `R${selectedHero.move}` : undefined,
            keycap: 'M',
            showKeycaps: vp.showKeycaps,
            accent: COLOR.good
          },
          { ...st, selected: moveSelected, disabled: !canMove }
        )
    }
  })

  const canAct = Boolean(selectedHero && selectedHero.alive && !selectedHero.acted && arena.phase === 'player')
  const skillIndices: readonly (0 | 1)[] = [0, 1]
  const skillNodes: LayoutNode[] = skillIndices.map((skillIdx) => {
    const spec = skills ? skills[skillIdx] : undefined
    const lockedSkill = !arena.allowedSkillIndices.includes(skillIdx)
    const title = lockedSkill ? '???' : spec ? spec.name : `Skill ${skillIdx + 1}`
    const subtitle = lockedSkill
      ? ''
      : spec
        ? spec.damage > 0
          ? `${spec.damage} DMG • R${spec.range}`
          : `Range ${spec.range}`
        : ''
    const armed = ctrl.armed.kind === 'skill' && ctrl.armed.skillIndex === skillIdx && canAct && !lockedSkill
    const skillDisabled = lockedSkill ? arena.phase !== 'player' : !canAct || !spec
    return boxNode({
      id: `arena-skill-${skillIdx}`,
      style: { grow: 1, height: actionBtnH },
      widget: {
        type: 'button',
        label: title,
        selected: armed,
        disabled: skillDisabled,
        onPress: () => {
          if (lockedSkill) showArenaLockedControlToast(ctrl, `arena-skill-${skillIdx}`, host)
          else armArenaSkill(ctrl, skillIdx, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawActionTile(
            ctx,
            rect,
            {
              title,
              subtitle,
              keycap: skillIdx === 0 ? '1' : '2',
              showKeycaps: vp.showKeycaps,
              accent: lockedSkill ? COLOR.muted : skillIdx === 0 ? COLOR.accent : COLOR.ally
            },
            { ...st, selected: armed, disabled: skillDisabled || lockedSkill }
          )
      }
    })
  })

  const endTurnNode = boxNode({
    id: 'arena-end-turn',
    style: {
      width: vp.isPortraitPhone ? 76 : vp.isLandscapePhone ? 96 : 128,
      height: actionBtnH
    },
    widget: {
      type: 'button',
      label: 'End Turn',
      primary: true,
      disabled: arena.phase !== 'player',
      onPress: () => {
        triggerArenaEndTurn(ctrl, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawKeycappedButton(ctx, rect, vp.isPortraitPhone ? 'End' : 'End Turn', st, {
          variant: 'primary',
          keycap: 'Space',
          showKeycaps: vp.showKeycaps,
          size: vp.isPhone ? 12 : 13.5
        })
    }
  })

  const showCardRow = arena.usableCardIds.length > 0
  const cardNodes: LayoutNode[] = showCardRow ? ARENA_CARDS.map((card) => {
    const usableIds: readonly string[] = arena.usableCardIds
    const lockedCard = !usableIds.includes(card.id)
    const playable = isCardPlayable(ctrl, card)
    const armed = ctrl.armed.kind === 'card' && ctrl.armed.cardId === card.id && !lockedCard
    const used = card.id !== 'prism_twist' && arena.usedCardsThisTurn.includes(card.id)
    const label = lockedCard ? '???' : vp.isPhone ? CARD_SHORT_LABELS[card.id] : card.name
    const costLabel = lockedCard ? '' : used ? 'USED' : `${card.cost}AP`
    const sub = lockedCard
      ? ''
      : vp.isPortraitPhone
        ? costLabel
        : card.id === 'prism_twist'
          ? 'Rotate 90°'
          : card.id === 'gale_shift'
            ? 'Slide 2'
            : card.id === 'deploy_prism'
              ? 'Refract'
              : 'Blast 2'
    const cardDisabled = lockedCard ? arena.phase !== 'player' : !playable

    return boxNode({
      id: `arena-card-${card.id}`,
      style: { grow: 1, height: cardBtnH },
      widget: {
        type: 'button',
        label: lockedCard ? '???' : card.name,
        selected: armed,
        disabled: cardDisabled,
        onPress: () => {
          if (lockedCard) showArenaLockedControlToast(ctrl, `arena-card-${card.id}`, host)
          else armArenaCard(ctrl, card.id, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawActionTile(
            ctx,
            rect,
            {
              title: label,
              subtitle: sub,
              badge: vp.isPortraitPhone || lockedCard ? undefined : costLabel,
              badgeColor: used ? COLOR.faint : card.cost === 0 ? COLOR.good : COLOR.ap,
              keycap: CARD_KEYCAPS[card.id],
              showKeycaps: vp.showKeycaps,
              accent: lockedCard ? COLOR.muted : card.cost === 0 ? COLOR.good : COLOR.ap
            },
            { ...st, selected: armed, disabled: cardDisabled || lockedCard }
          )
      }
    })
  }) : []

  if (vp.isPortraitPhone) {
    const pad = 7
    const gap = 5
    const dockH = heroBtnH + actionBtnH + gap + pad * 2 + (showCardRow ? cardBtnH + gap : 0)
    return boxNode({
      id: 'arena-bottom-dock',
      style: {
        anchor: 'bottom',
        width: safeW,
        height: dockH
      },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
      }
    }, [
      column({
        id: 'arena-dock-portrait-col',
        style: { padding: pad, gap }
      }, [
        row({ id: 'arena-dock-heroes', style: { height: heroBtnH, gap: 4 } }, heroNodes),
        row({ id: 'arena-dock-actions', style: { height: actionBtnH, gap: 4 } }, [
          moveNode,
          ...skillNodes,
          endTurnNode
        ]),
        ...(showCardRow ? [row({ id: 'arena-dock-cards', style: { height: cardBtnH, gap: 4 } }, cardNodes)] : [])
      ])
    ])
  }

  if (vp.isLandscapePhone) {
    const padY = 3
    const padX = 4
    const gap = 3
    const dockH = actionBtnH + padY * 2 + (showCardRow ? cardBtnH + gap : 0)
    return boxNode({
      id: 'arena-bottom-dock',
      style: {
        anchor: 'bottom',
        width: safeW,
        height: dockH
      },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawPanel(ctx, rect, { r: RADIUS.md, lipH: 2 })
      }
    }, [
      column({
        id: 'arena-dock-landscape-col',
        style: { padding: [padY, padX], gap }
      }, [
        row({ id: 'arena-dock-ls-row-1', style: { height: actionBtnH, gap: 4 } }, [
          ...heroNodes,
          moveNode,
          ...skillNodes,
          endTurnNode
        ]),
        ...(showCardRow ? [row({ id: 'arena-dock-ls-row-2', style: { height: cardBtnH, gap: 4 } }, cardNodes)] : [])
      ])
    ])
  }

  // Tablet & Desktop 2-row tactical war-console dock
  const dockW = Math.min(safeW, 1140)
  const padY = 10
  const padX = 12
  const gap = 8
  const dockH = actionBtnH + padY * 2 + (showCardRow ? cardBtnH + gap : 0)

  return boxNode({
    id: 'arena-bottom-dock',
    style: {
      anchor: 'bottom',
      width: dockW,
      height: dockH
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
    }
  }, [
    column({
      id: 'arena-dock-desktop-col',
      style: { padding: [padY, padX], gap }
    }, [
      row({ id: 'arena-dock-row-1', style: { height: actionBtnH, gap: 8 } }, [
        ...heroNodes,
        moveNode,
        ...skillNodes,
        endTurnNode
      ]),
      ...(showCardRow ? [row({ id: 'arena-dock-row-2', style: { height: cardBtnH, gap: 8 } }, cardNodes)] : [])
    ])
  ])
}

function buildCampaignOutcomeModal(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  safeH: number,
  stage: ArenaCampaignStageSpec
): LayoutNode[] {
  const { arena } = ctrl
  const isVictory = arena.phase === 'victory'
  const accent = isVictory ? COLOR.good : COLOR.danger
  const compact = vp.isLandscapePhone
  const modalW = Math.min(safeW - 16, 440)
  const btnH = vp.isPhone || vp.isTouchPrimary ? 44 : 44
  const modalH = compact ? Math.min(safeH - 12, 232) : Math.min(safeH - 24, 292)
  const okBanner = isVictory ? COLOR.accentHi : COLOR.danger
  const summary = ctrl.battleEndSummary.length > 0
    ? ctrl.battleEndSummary
    : isVictory
      ? `${stage.title} — Victory`
      : `${stage.title} — Defeat: no reward`

  const progress = host.getCampaignProgress?.() ?? null
  const nextStage = getNextCampaignStage(stage)
  const nextUnlocked = Boolean(
    nextStage && progress && isArenaCampaignStageUnlocked(progress.clearedStageIds, nextStage.stageId)
  )

  const scrim = boxNode({
    id: 'arena-outcome-scrim',
    style: { anchor: 'fill' },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        ctx.fillStyle = COLOR.scrim
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
      }
    }
  })

  const makeButton = (
    id: string,
    label: string,
    variant: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success',
    onPress: () => void,
    icon?: 'check' | 'rotate-left' | 'play' | 'camp' | 'map' | 'chevron-left'
  ): LayoutNode => boxNode({
    id,
    style: { grow: 1, height: btnH },
    widget: {
      type: 'button',
      label,
      primary: variant === 'primary',
      onPress,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawButton(ctx, rect, label, st, { variant, icon, size: 12.5 })
    }
  })

  const actionButtons: LayoutNode[] = isVictory
    ? [
        makeButton('arena-outcome-continue', 'Continue', 'primary', () => {
          host.onCampaignContinue?.()
        }, 'map'),
        makeButton('arena-outcome-replay', 'Replay', 'secondary', () => {
          host.onCampaignReplay?.()
        }, 'rotate-left'),
        ...(nextUnlocked && nextStage
          ? [makeButton('arena-outcome-next', 'Next Stage', 'success', () => {
              host.onCampaignNext?.(nextStage.stageId)
            }, 'play')]
          : [])
      ]
    : [
        makeButton('arena-outcome-retry', 'Retry', 'primary', () => {
          host.onCampaignReplay?.()
        }, 'rotate-left'),
        makeButton('arena-outcome-camp', 'Camp', 'secondary', () => {
          host.onCampaignCamp?.()
        }, 'camp'),
        makeButton('arena-outcome-map', 'Map', 'secondary', () => {
          host.onCampaignMap?.()
        }, 'map')
      ]

  const modal = boxNode({
    id: 'arena-outcome-modal',
    style: { anchor: 'center', width: modalW, height: modalH },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, accent)
    }
  }, [
    column({
      id: 'arena-outcome-col',
      style: { padding: compact ? [12, 16] : [18, 22], gap: compact ? 7 : 10, align: 'stretch' }
    }, [
      boxNode({
        id: 'arena-outcome-title',
        style: { height: compact ? 30 : 36 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawLabel(ctx, rect, isVictory ? 'VICTORY' : 'DEFEAT', {
              size: compact ? 22 : TYPE.h2,
              weight: 900,
              color: okBanner,
              align: 'center',
              display: true,
              stroke: true,
              strokeWidth: 3.2
            })
        }
      }),
      boxNode({
        id: 'arena-outcome-subtitle',
        style: { height: 18 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawLabel(ctx, rect, `${stage.title} · ${CURVE_BAND_LABELS[stage.curveBand]}`, {
              size: TYPE.body,
              weight: 800,
              color: COLOR.muted,
              align: 'center',
              display: true
            })
        }
      }),
      boxNode({
        id: 'arena-outcome-reward',
        style: { height: compact ? 52 : 64 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            drawParagraph(ctx, summary, rect.x + 10, rect.y + 6, Math.max(30, rect.width - 20), Math.max(18, rect.height - 12), {
              size: 11,
              weight: 800,
              color: okBanner,
              lineHeight: 13.5,
              display: true,
              valign: 'middle'
            })
          }
        }
      }),
      row({
        id: 'arena-outcome-campaign-actions',
        style: { height: btnH, gap: 6, align: 'center' }
      }, actionButtons)
    ])
  ])
  return [scrim, modal]
}

function buildOutcomeModal(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  safeH: number
): LayoutNode[] {
  const { arena } = ctrl
  if (arena.phase !== 'victory' && arena.phase !== 'defeat') return []
  const campaignStage = ctrl.source === 'campaign' ? getCampaignStage(ctrl) : null
  if (campaignStage) return buildCampaignOutcomeModal(ctrl, host, vp, safeW, safeH, campaignStage)

  const isVictory = arena.phase === 'victory'
  const accent = isVictory ? COLOR.good : COLOR.danger
  const surviving = arena.units.filter((u) => u.team === 'ally' && u.alive).length
  const totalAllies = arena.units.filter((u) => u.team === 'ally').length
  const nextPresetIdx = (arena.presetIndex + 1) % ARENA_PRESETS.length

  const compact = vp.isLandscapePhone
  const modalW = Math.min(safeW - 16, 430)
  const btnH = vp.isPhone || vp.isTouchPrimary ? 44 : 44
  const modalH = compact ? Math.min(safeH - 12, 260) : Math.min(safeH - 24, 326)

  const scrim = boxNode({
    id: 'arena-outcome-scrim',
    style: { anchor: 'fill' },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        ctx.fillStyle = COLOR.scrim
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
      }
    }
  })

  const modal = boxNode({
    id: 'arena-outcome-modal',
    style: {
      anchor: 'center',
      width: modalW,
      height: modalH
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, accent)
    }
  }, [
    column({
      id: 'arena-outcome-col',
      style: {
        padding: compact ? [14, 16] : [20, 22],
        gap: compact ? 8 : 12,
        align: 'stretch'
      }
    }, [
        boxNode({
          id: 'arena-outcome-title',
          style: { height: compact ? 30 : 38 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
              drawLabel(ctx, rect, isVictory ? 'VICTORY' : 'DEFEAT', {
                size: compact ? 22 : TYPE.h2,
                weight: 900,
                color: isVictory ? COLOR.accentHi : COLOR.danger,
                align: 'center',
                display: true,
                stroke: true,
                strokeWidth: 3.2
              })
          }
        }),
        boxNode({
          id: 'arena-outcome-subtitle',
          style: { height: 20 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
              drawLabel(ctx, rect, arena.title, {
                size: TYPE.body,
                weight: 800,
                color: COLOR.muted,
                align: 'center',
                display: true
              })
          }
        }),
        boxNode({
          id: 'arena-outcome-stats',
          style: { height: compact ? 54 : 68 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
              drawWell(ctx, rect, RADIUS.md)
              const midX = rect.x + rect.width / 2
              const topY = rect.y + rect.height * 0.34
              const botY = rect.y + rect.height * 0.72

              drawText(ctx, 'TURNS TAKEN', rect.x + rect.width * 0.25, topY, {
                size: 10,
                weight: 900,
                color: COLOR.faint,
                align: 'center',
                display: true
              })
              drawText(ctx, `${arena.turn}`, rect.x + rect.width * 0.25, botY, {
                size: 18,
                weight: 900,
                color: COLOR.accentHi,
                align: 'center',
                display: true,
                stroke: true
              })

              drawText(ctx, 'HEROES SURVIVING', rect.x + rect.width * 0.75, topY, {
                size: 10,
                weight: 900,
                color: COLOR.faint,
                align: 'center',
                display: true
              })
              drawText(ctx, `${surviving}/${totalAllies}`, rect.x + rect.width * 0.75, botY, {
                size: 18,
                weight: 900,
                color: surviving > 0 ? COLOR.good : COLOR.danger,
                align: 'center',
                display: true,
                stroke: true
              })

              // Subtle divider line
              ctx.save()
              ctx.strokeStyle = '#31426b'
              ctx.lineWidth = 1.5
              ctx.beginPath()
              ctx.moveTo(midX, rect.y + 10)
              ctx.lineTo(midX, rect.y + rect.height - 10)
              ctx.stroke()
              ctx.restore()
            }
          }
        }),
        row({
          id: 'arena-outcome-primary-row',
          style: { height: btnH, gap: 8 }
        }, [
          boxNode({
            id: 'arena-outcome-replay',
            style: { grow: 1, height: btnH },
            widget: {
              type: 'button',
              label: ctrl.providedState ? 'Replay' : 'Replay Preset',
              onPress: () => {
                if (ctrl.providedState) restartArenaBattle(ctrl, host)
                else switchArenaPreset(ctrl, arena.presetIndex, host)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
                drawButton(ctx, rect, ctrl.providedState ? 'Replay' : 'Replay Preset', st, {
                  variant: isVictory ? 'secondary' : 'primary',
                  size: 12.5
                })
            }
          }),
          boxNode({
            id: 'arena-outcome-next',
            style: { grow: 1, height: btnH },
            widget: {
              type: 'button',
              label: 'Next Preset',
              primary: isVictory,
              onPress: () => switchArenaPreset(ctrl, nextPresetIdx, host),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
                drawButton(ctx, rect, 'Next Preset', st, {
                  variant: isVictory ? 'primary' : 'secondary',
                  size: 12.5
                })
            }
          })
        ]),
        boxNode({
          id: 'arena-outcome-title-btn',
          style: { height: btnH },
          widget: {
            type: 'button',
            label: 'Back to Title',
            onPress: () => host.onExitToTitle(),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Back to Title', st, {
                variant: 'ghost',
                icon: 'chevron-left',
                size: 12.5
              })
          }
        })
      ])
    ])

  return [scrim, modal]
}

export function buildArenaTree(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  w: number,
  h: number,
  session?: CrownshardSession
): LayoutNode {
  const safeW = Math.max(240, w - vp.safeArea.left - vp.safeArea.right)
  const safeH = Math.max(240, h - vp.safeArea.top - vp.safeArea.bottom)

  const topBar = buildTopBar(ctrl, host, vp, safeW)
  const banner = buildContextBanner(ctrl, host, vp, safeW, topBar.height + (vp.isLandscapePhone ? 4 : 6))
  const bottomDock = buildBottomDock(ctrl, host, vp, safeW)

  const hudChildren: LayoutNode[] = [topBar.node]
  if (banner) hudChildren.push(banner)
  hudChildren.push(bottomDock)

  const safeLayer = overlay({
    id: 'arena-safe-layer',
    style: {
      anchor: 'fill',
      padding: [vp.safeArea.top, vp.safeArea.right, vp.safeArea.bottom, vp.safeArea.left]
    }
  }, hudChildren)

  const outcomeNodes = buildOutcomeModal(ctrl, host, vp, safeW, safeH)
  const rootNodes: LayoutNode[] = [safeLayer, ...outcomeNodes]
  if (session && ctrl.arena.phase === 'player' && ctrl.arena.stageId) {
    const campaignTip = checkDiscoveryTipForArenaCampaign(session.state.campaign, ctrl.arena.stageId)
      ?? getActiveScreenDiscoveryTip(session.state.campaign, 'battle')
    if (campaignTip) rootNodes.push(buildGuidedTutorialOverlay(session, 'battle', campaignTip, vp, w, h))
  }

  return overlay({ id: 'arena-root', style: { anchor: 'fill' } }, rootNodes)
}
