import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_MAX_PRISM_TWISTS_PER_TURN,
  ARENA_PRESETS,
  ARENA_USABLE_CARD_BY_ID,
  getArenaCardTargetTiles,
  getArenaHeroSkills,
  getArenaShardAt,
  getArenaUnit,
  getArenaUnitAt,
  getResolvedTurnOrder
} from '../arena-sim.ts'
import type {
  ArenaActionPreview,
  ArenaSkillSpec,
  ArenaState,
  ArenaTimelineEntry,
  ArenaUnit,
  ArenaUsableCardId,
  ArenaUsableCardSpec
} from '../arena-sim.ts'
import { getArenaCardEffectiveCost } from '../arena-state.ts'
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
  dismissArenaInspector,
  getArenaDockCardIds,
  resolveArenaHoverPreview,
  restartArenaBattle,
  selectArenaHero,
  setArenaPaused,
  showArenaLockedControlToast,
  switchArenaPreset,
  toggleArenaCombatLog,
  toggleArenaTools,
  triggerArenaEndTurn,
  triggerArenaResetTurn,
  triggerArenaUndo
} from '../app/arena-controller.ts'
import type { ArenaControllerHost, ArenaControllerState } from '../app/arena-controller.ts'
import type { CrownshardSession } from '../app/session.ts'
import { getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import { buildArenaTutorialChoiceModal, buildGuidedTutorialOverlay } from './overlays.ts'
import { TERRAIN_LABEL } from '../app/session-state.ts'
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
  drawIconButton,
  drawKeycap,
  drawLabel,
  drawModal,
  drawPanel,
  drawParagraph,
  drawPortraitTile,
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

const CARD_SHORT_LABELS: Readonly<Record<ArenaUsableCardId, string>> = {
  deploy_prism: 'Prism',
  deploy_pulse: 'Pulse',
  gale_shift: 'Gale',
  prism_twist: 'Twist',
  twin_twist: 'Twin',
  phase_swap: 'Swap',
  aftershock: 'Shock',
  shatter_command: 'Shatter'
}

const CARD_SUBTITLES: Readonly<Record<ArenaUsableCardId, string>> = {
  deploy_prism: 'Refract',
  deploy_pulse: 'Blast 2',
  gale_shift: 'Slide 2',
  prism_twist: 'Rotate 90°',
  twin_twist: 'All Prisms',
  phase_swap: 'Swap 2',
  aftershock: 'Push 1',
  shatter_command: 'Detonate'
}

const CARD_SLOT_KEYCAPS: readonly string[] = ['Q', 'W', 'E', 'R']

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
  compact: boolean,
  enemyTurn = false
): void {
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: enemyTurn ? '#3e1e2c' : '#243154',
    fillBot: enemyTurn ? '#28121d' : '#18223d',
    border: enemyTurn ? COLOR.danger : undefined
  })
  const faceH = rect.height - 3
  const cy = rect.y + faceH / 2
  const padX = compact ? 8 : 12

  if (enemyTurn) {
    drawText(ctx, compact ? 'GO!' : 'Resolving', rect.x + rect.width / 2, cy + 0.5, {
      size: compact ? 11.5 : 13,
      weight: 900,
      color: COLOR.danger,
      align: 'center',
      maxW: Math.max(24, rect.width - padX * 2),
      display: true,
      stroke: true,
      strokeWidth: 2.2
    })
    return
  }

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
  compact: boolean,
  portrait?: CanvasImageSource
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

  const padX = compact ? 6 : 8
  const showPortrait = Boolean(portrait && w >= 92)
  const pSize = showPortrait ? Math.min(faceH - 8, compact ? 30 : 36) : 0
  if (showPortrait && portrait) {
    drawPortraitTile(
      ctx,
      x + padX,
      y + Math.round((faceH - pSize) / 2),
      pSize,
      portrait,
      {
        ring: selected ? COLOR.accentHi : COLOR.outline,
        ringW: selected ? 2.2 : 1.5,
        dim: !hero.alive
      }
    )
  }

  const contentX = showPortrait ? x + padX + pSize + 7 : x + padX
  const contentW = Math.max(24, x + w - padX - contentX)
  const topY = y + (compact ? 12 : 15)
  const nameSize = compact ? 10.5 : 12.5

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

  drawText(ctx, hero.name, contentX, topY, {
    size: nameSize,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.text,
    maxW: Math.max(20, contentW - dotR * 2 - 6),
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  // HP bar + concise HP readout
  const barH = compact ? 7 : 9
  const barY = y + faceH - barH - (compact ? 6 : 8)
  const hpLabel = hero.alive ? `${hero.hp}/${hero.maxHp}` : 'KO'
  const hpTextW = compact ? 26 : 32
  const barW = Math.max(18, contentW - hpTextW - 4)
  const ratio = hero.maxHp > 0 ? hero.hp / hero.maxHp : 0
  const hpCol = ratio <= 0.35 ? COLOR.danger : ratio <= 0.65 ? COLOR.accent : COLOR.good

  drawBar(ctx, contentX, barY, barW, barH, ratio, hpCol, COLOR.wellDeep, hero.maxHp <= 8 ? hero.maxHp : 0)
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

function isCardPlayable(ctrl: ArenaControllerState, card: ArenaUsableCardSpec): boolean {
  const { arena } = ctrl
  if (arena.phase !== 'player') return false
  const usableIds: readonly string[] = arena.usableCardIds
  if (!usableIds.includes(card.id)) return false
  if (arena.ap < getArenaCardEffectiveCost(arena, card.id)) return false
  if (card.id === 'prism_twist') {
    if (arena.prismTwistsUsed >= ARENA_MAX_PRISM_TWISTS_PER_TURN) return false
  } else if (arena.usedCardsThisTurn.includes(card.id)) {
    return false
  }
  return getArenaCardTargetTiles(arena, card.id).length > 0
}

function drawArenaToast(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  text: string,
  kind: 'info' | 'warning'
): void {
  if (kind !== 'warning') {
    drawToast(ctx, rect, text)
    return
  }
  const textW = measureText(ctx, text, TYPE.label, 800, true)
  const w = Math.min(rect.width, textW + 48)
  const x = rect.x + (rect.width - w) / 2
  const cy = rect.y + (rect.height - 3) / 2
  drawSurface(ctx, { x, y: rect.y, width: w, height: rect.height }, {
    r: rect.height / 2,
    fill: '#3c2e1c',
    fillBot: '#271d12',
    border: COLOR.accent,
    lipH: 3
  })
  ctx.beginPath()
  ctx.arc(x + 17, cy, 8.5, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  const isLocked = text.startsWith('Unlocks') || text.toLowerCase().includes('locked')
  if (isLocked) {
    drawIcon(ctx, 'lock', x + 17, cy, 10, '#2a1a05')
  } else {
    drawText(ctx, '!', x + 17, cy + 0.5, {
      size: 11.5,
      weight: 900,
      color: '#2a1a05',
      align: 'center',
      display: true
    })
  }
  drawText(ctx, text, x + 31, cy + 0.5, {
    size: TYPE.label,
    weight: 800,
    color: '#fff4d6',
    maxW: w - 42,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
}

function formatArenaPreviewSummary(
  arena: ArenaState,
  preview: ArenaActionPreview,
  isTouch = false
): string {
  const formatted = preview.summary.replace(/\((\d+),(\d+)\)/g, (_match, rawCol: string, rawRow: string) => {
    const col = Number(rawCol)
    const row = Number(rawRow)
    const unit = getArenaUnitAt(arena, col, row)
    if (unit && unit.alive) return unit.name
    const shard = getArenaShardAt(arena, col, row)
    if (shard) return shard.kind === 'prism' ? 'Prism Shard' : 'Pulse Shard'
    const cell = arena.cells[row]?.[col]
    if (cell) {
      const label = TERRAIN_LABEL[cell.terrain] ?? cell.terrain
      return `${label} tile`
    }
    return `(${col},${row})`
  })
  if (formatted.startsWith('Queued ')) {
    const body = formatted.slice('Queued '.length)
    return isTouch ? `Preview: ${body}` : `Preview: ${body} — Click to queue`
  }
  return formatted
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
    style: { width: vp.isPortraitPhone ? 46 : vp.isLandscapePhone ? 74 : 82, height: rowH },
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

  const isEnemyTurn = ctrl.enemyPlayback !== null
  const turnApPill = boxNode({
    id: 'arena-turn-ap',
    style: vp.isLandscapePhone
      ? { width: safeW < 700 ? 102 : 110, height: rowH }
      : { grow: 1, height: rowH, minWidth: vp.isPortraitPhone ? 92 : 124 },
    widget: {
      type: 'panel',
      blocksPointer: false,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawTurnApPill(ctx, rect, arena.turn, arena.ap, arena.maxAp, vp.isPhone, isEnemyTurn)
    }
  })

  const undoBtn = boxNode({
    id: 'arena-undo',
    style: { width: vp.isPortraitPhone ? 58 : vp.isLandscapePhone ? 74 : 88, height: rowH },
    widget: {
      type: 'button',
      label: 'Undo',
      disabled: !hasUndo || arena.phase !== 'player' || isEnemyTurn,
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

  const isResetTurn = arena.phase === 'player' && hasUndo
  const resetLabel = isResetTurn ? (vp.isPhone ? 'Reset' : 'Reset Turn') : 'Restart'
  const resetBtn = boxNode({
    id: 'arena-reset',
    style: { width: vp.isPortraitPhone ? 62 : vp.isLandscapePhone ? 76 : (isResetTurn ? 102 : 96), height: rowH },
    widget: {
      type: 'button',
      label: resetLabel,
      disabled: isEnemyTurn,
      onPress: () => {
        if (isResetTurn) {
          triggerArenaResetTurn(ctrl, host)
        } else if (ctrl.providedState) {
          restartArenaBattle(ctrl, host)
        } else {
          switchArenaPreset(ctrl, arena.presetIndex, host)
        }
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawKeycappedButton(ctx, rect, resetLabel, st, {
          variant: 'secondary',
          icon: vp.isLandscapePhone ? 'auto' : undefined,
          keycap: isResetTurn ? undefined : '⇧R',
          showKeycaps: vp.showKeycaps && !isResetTurn,
          size: vp.isPhone ? 11.5 : 12
        })
    }
  })

  const toolsBtn = boxNode({
    id: 'arena-tools-btn',
    style: { width: 44, height: rowH },
    widget: {
      type: 'button',
      label: 'Tools',
      selected: ctrl.toolsOpen || ctrl.combatLogOpen,
      onPress: () => toggleArenaTools(ctrl, host),
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawIconButton(ctx, rect, 'gauge', st, { active: ctrl.toolsOpen || ctrl.combatLogOpen })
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
        resetBtn,
        toolsBtn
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
  }, [backBtn, presetsNode, turnApPill, undoBtn, resetBtn, toolsBtn])

  return { node, height: topRowH }
}

function resolveGuidedCoachHint(
  ctrl: ArenaControllerState,
  vp: ViewportProfile
): { readonly text: string; readonly accent: string } | null {
  const { arena } = ctrl
  const verb = vp.isTouchPrimary ? 'Tap' : 'Click'
  const aliveAllies = arena.units.filter((u) => u.team === 'ally' && u.alive)
  const anyActed = aliveAllies.some((u) => u.acted)
  const allActed = aliveAllies.length > 0 && aliveAllies.every((u) => u.acted)
  const selectedHero = ctrl.selectedHeroId ? getArenaUnit(arena, ctrl.selectedHeroId) : aliveAllies[0]

  if (ctrl.armed.kind === 'skill' && selectedHero) {
    const spec = getArenaHeroSkills(selectedHero)?.[ctrl.armed.skillIndex]
    const hint = spec
      ? `${spec.name} (Beat ${spec.beat}): ${verb} a highlighted tile to queue — fires on GO!`
      : `${verb} a highlighted target tile to queue`
    return { text: hint, accent: COLOR.ally }
  }

  if (ctrl.armed.kind === 'card') {
    const cardCopy: Readonly<Record<ArenaUsableCardId, string>> = {
      deploy_prism: `Deploy Prism (1 AP): ${verb} a tile to bend enemy/ally beams 90°`,
      deploy_pulse: `Deploy Pulse (1 AP): ${verb} a tile — shoving or hitting it chains 2 DMG + push`,
      gale_shift: `Gale Shift (1 AP): ${verb} any unit or shard to slide it 2 tiles`,
      prism_twist: `Prism Twist (0 AP): ${verb} a Prism Shard to rotate its beam bend 90°`,
      twin_twist: `Twin Twist (1 AP): ${verb} any Prism Shard to rotate ALL Prism Shards 90°`,
      phase_swap: `Phase Swap (1 AP): ${verb} an ally or shard, then pick a swap partner`,
      aftershock: `Aftershock (1 AP): ${verb} an enemy, then pick an open direction to push 1`,
      shatter_command: `Shatter Command (1 AP): ${verb} a Pulse Shard to detonate it remotely`
    }
    return { text: cardCopy[ctrl.armed.cardId], accent: COLOR.ap }
  }

  if (allActed) {
    return {
      text: arena.stageId === 'border_watch'
        ? `All heroes queued! Hit GO! to resolve Beats ① → ② → ③ — Undo is always free.`
        : `All heroes queued — play a Tactic Card, re-aim a skill, or hit GO! to resolve Beats ① → ② → ③.`,
      accent: COLOR.good
    }
  }

  if (arena.stageId === 'border_watch') {
    if (!anyActed && arena.turn === 1) {
      return {
        text: `${verb} Shield Ram (1) or the Orc Brute to shove him into the water!`,
        accent: COLOR.accentHi
      }
    }
    return {
      text: `Shove enemies into water or walls for bonus damage — Undo (Z) is always free.`,
      accent: COLOR.accent
    }
  }

  if (ctrl.armed.kind === 'move') {
    return {
      text: `Move: ${verb} any highlighted move tile — step clear of red enemy telegraph lines`,
      accent: COLOR.good
    }
  }

  return {
    text: `${verb} a Hero, pick a Skill or Tactic Card, and hover any tile for an exact 0-RNG preview.`,
    accent: COLOR.ally
  }
}

const TIMELINE_BEAT_GLYPH: Readonly<Record<1 | 2 | 3, string>> = {
  1: '①',
  2: '②',
  3: '③'
}

function formatTimelineChipLabel(entry: ArenaTimelineEntry, portraitPhone: boolean): string {
  const lastWord = entry.name.split(' ').pop() ?? entry.name
  const short = portraitPhone
    ? lastWord.slice(0, 4)
    : lastWord.length > 10
      ? lastWord.slice(0, 10)
      : lastWord
  return `${TIMELINE_BEAT_GLYPH[entry.beat]} ${short}`
}

function buildTimelineStrip(
  ctrl: ArenaControllerState,
  vp: ViewportProfile,
  safeW: number,
  topOffset: number
): { readonly node: LayoutNode; readonly height: number } | null {
  if (ctrl.arena.phase !== 'player' || ctrl.enemyPlayback !== null) return null
  const preview = resolveArenaHoverPreview(ctrl)
  const sourceState = preview && preview.valid ? preview.afterState : ctrl.arena
  const entries = getResolvedTurnOrder(sourceState)
  if (entries.length === 0) return null
  const committedIds = new Set(getResolvedTurnOrder(ctrl.arena).map((e) => e.unitId))

  const stripH = vp.isLandscapePhone ? 24 : vp.isPortraitPhone ? 26 : 28
  const maxStripW = Math.min(safeW, vp.isPortraitPhone ? safeW : 620)
  const labels = entries.map((e) => formatTimelineChipLabel(e, vp.isPortraitPhone))

  const node = boxNode({
    id: 'arena-timeline-strip',
    style: {
      anchor: 'top',
      inset: [0, topOffset],
      width: maxStripW,
      height: stripH
    },
    widget: {
      type: 'panel',
      blocksPointer: false,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        let fontSize = vp.isPortraitPhone ? 9 : vp.isLandscapePhone ? 9.5 : 10.5
        let chipPadX = vp.isPortraitPhone ? 5 : 7
        let gap = vp.isPortraitPhone ? 3 : 5
        const outerPadX = vp.isPortraitPhone ? 6 : 10

        const measureChips = (fs: number, pad: number): number[] =>
          labels.map((lbl) => Math.ceil(measureText(ctx, lbl, fs, 900, true) + pad * 2))

        let chipWidths = measureChips(fontSize, chipPadX)
        let totalChipsW = chipWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, chipWidths.length - 1) * gap
        const availW = Math.max(40, rect.width - outerPadX * 2)

        if (totalChipsW > availW) {
          fontSize = Math.max(7.5, fontSize - 1)
          chipPadX = Math.max(3, chipPadX - 2)
          gap = Math.max(2, gap - 1)
          chipWidths = measureChips(fontSize, chipPadX)
          totalChipsW = chipWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, chipWidths.length - 1) * gap
          if (totalChipsW > availW) {
            const gapsW = Math.max(0, chipWidths.length - 1) * gap
            const scale = Math.max(0.4, (availW - gapsW) / Math.max(1, totalChipsW - gapsW))
            chipWidths = chipWidths.map((w) => Math.max(22, Math.floor(w * scale)))
            totalChipsW = chipWidths.reduce((sum, w) => sum + w, 0) + gapsW
          }
        }

        const pillW = Math.min(rect.width, Math.ceil(totalChipsW + outerPadX * 2))
        const pillX = Math.round(rect.x + (rect.width - pillW) / 2)
        const pillR = Math.round(rect.height / 2)

        ctx.save()
        rr(ctx, pillX, rect.y, pillW, rect.height, pillR)
        ctx.fillStyle = '#0e1529e6'
        ctx.fill()
        ctx.lineWidth = 1.6
        ctx.strokeStyle = COLOR.outline
        ctx.stroke()

        rr(ctx, pillX + 1, rect.y + 1, pillW - 2, rect.height - 2, Math.max(2, pillR - 1))
        ctx.lineWidth = 1
        ctx.strokeStyle = '#ffffff1c'
        ctx.stroke()

        const chipH = Math.max(14, rect.height - 6)
        const chipY = Math.round(rect.y + (rect.height - chipH) / 2)
        const chipR = Math.round(chipH / 2)
        let cursorX = Math.round(pillX + (pillW - totalChipsW) / 2)

        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]
          const cw = chipWidths[i]
          const isAlly = entry.team === 'ally'
          const isPreviewOnly = isAlly && !committedIds.has(entry.unitId)
          rr(ctx, cursorX, chipY, cw, chipH, chipR)
          ctx.fillStyle = isPreviewOnly ? '#0e365288' : isAlly ? '#0e3652' : '#471522'
          ctx.fill()
          ctx.lineWidth = 1.2
          ctx.strokeStyle = isPreviewOnly ? '#5ceeffaa' : isAlly ? '#5ceeff' : '#ff5266'
          if (isPreviewOnly) ctx.setLineDash([3, 2])
          ctx.stroke()
          if (isPreviewOnly) ctx.setLineDash([])

          drawText(ctx, labels[i], cursorX + cw / 2, chipY + chipH / 2 + 0.5, {
            size: fontSize,
            weight: 900,
            color: isPreviewOnly ? '#b8efffcc' : isAlly ? '#d9f8ff' : '#ffd9de',
            align: 'center',
            maxW: Math.max(12, cw - 4),
            display: true
          })
          cursorX += cw + gap
        }
        ctx.restore()
      }
    }
  })

  return { node, height: stripH }
}

function buildContextBanner(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  topOffset: number,
  tutorialOpen = false
): LayoutNode | null {
  const pillH = vp.isTouchPrimary || vp.isPhone ? 44 : 36
  const maxBannerW = Math.min(safeW, vp.isPortraitPhone ? safeW : 620)

  if (ctrl.enemyPlayback) {
    const pb = ctrl.enemyPlayback
    const beat = pb.phase === 'beat' ? pb.beats[pb.beatIndex] : undefined
    const isAllyBeat = beat?.team === 'ally'
    const label = beat
      ? isAllyBeat
        ? `BEAT ${beat.beat} · ${beat.attackerName} acts!`
        : `BEAT ${beat.beat} · ${beat.attackerName} attacks!`
      : 'NEXT TURN · Enemies advancing...'
    const accent = beat ? (isAllyBeat ? COLOR.ally : COLOR.danger) : COLOR.accent
    return boxNode({
      id: 'arena-enemy-turn-pill',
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
          drawHintPill(ctx, rect, label, accent)
      }
    })
  }

  if (ctrl.arena.phase !== 'player') return null

  const preview = resolveArenaHoverPreview(ctrl)

  if (preview && preview.valid) {
    const accent = getPreviewAccent(preview)
    const previewSummary = formatArenaPreviewSummary(ctrl.arena, preview, vp.isTouchPrimary)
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
              drawHintPill(ctx, rect, previewSummary, accent)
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
          drawHintPill(ctx, rect, previewSummary, accent)
      }
    })
  }

  const twoStepPrompt = ctrl.armed.kind === 'card'
    ? ctrl.armed.cardId === 'gale_shift' && ctrl.armed.shiftTarget
      ? uiCopy(vp.isTouchPrimary, 'Gale Shift: Click adjacent tile to slide 2', 'Gale Shift: Tap adjacent tile to slide 2')
      : ctrl.armed.cardId === 'aftershock' && ctrl.armed.shiftTarget
        ? uiCopy(vp.isTouchPrimary, 'Aftershock: Click adjacent tile to push 1', 'Aftershock: Tap adjacent tile to push 1')
        : ctrl.armed.cardId === 'phase_swap' && ctrl.armed.swapFirst
          ? uiCopy(vp.isTouchPrimary, 'Phase Swap: Click second ally or shard', 'Phase Swap: Tap second ally or shard')
          : null
    : null

  if (twoStepPrompt) {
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
            drawHintPill(ctx, rect, twoStepPrompt, COLOR.ap)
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
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawArenaToast(ctx, rect, ctrl.toastText, ctrl.toastKind)
      }
    })
  }

  if (tutorialOpen) return null

  const coach = resolveGuidedCoachHint(ctrl, vp)
  if (coach && !vp.isLandscapePhone) {
    return boxNode({
      id: 'arena-coach-pill',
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
          drawHintPill(ctx, rect, coach.text, coach.accent)
      }
    })
  }

  return null
}

function buildBottomDock(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  portraits?: Readonly<Record<string, CanvasImageSource>>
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
    const portrait = hero.heroId ? portraits?.[hero.heroId] : undefined
    return boxNode({
      id: `arena-hero-${idx}`,
      style: vp.isPortraitPhone
        ? { grow: 1, height: heroBtnH }
        : vp.isLandscapePhone
          ? { width: 100, height: heroBtnH }
          : { width: 142, height: heroBtnH },
      widget: {
        type: 'button',
        label: hero.name,
        selected: isSelected,
        disabled: !hero.alive || arena.phase !== 'player',
        onPress: () => selectArenaHero(ctrl, hero.id, host),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawHeroPill(ctx, rect, hero, isSelected, st, compact, portrait)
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

  const canAct = Boolean(selectedHero && selectedHero.alive && arena.phase === 'player')
  const BEAT_GLYPH_HUD: Readonly<Record<1 | 2 | 3, string>> = { 1: '①', 2: '②', 3: '③' }
  const skillIndices: readonly (0 | 1)[] = [0, 1]
  const skillNodes: LayoutNode[] = skillIndices.map((skillIdx) => {
    const spec = skills ? skills[skillIdx] : undefined
    const lockedSkill = !arena.allowedSkillIndices.includes(skillIdx)
    const isQueued = Boolean(selectedHero?.queuedSkill && selectedHero.queuedSkill.skillIndex === skillIdx)
    const title = lockedSkill ? '???' : spec ? `${spec.name} ${BEAT_GLYPH_HUD[spec.beat]}` : `Skill ${skillIdx + 1}`
    const subtitle = lockedSkill
      ? ''
      : spec
        ? isQueued
          ? vp.isPortraitPhone
            ? 'QUEUED · Cancel'
            : 'QUEUED • Re-aim / Cancel'
          : vp.isPortraitPhone
            ? spec.damage > 0
              ? `${spec.damage} DMG · R${spec.range}`
              : `Range ${spec.range}`
            : spec.damage > 0
              ? `Beat ${spec.beat} • ${spec.damage} DMG • R${spec.range}`
              : `Beat ${spec.beat} • Range ${spec.range}`
        : ''
    const armed = ctrl.armed.kind === 'skill' && ctrl.armed.skillIndex === skillIdx && canAct && !lockedSkill
    const skillDisabled = lockedSkill ? arena.phase !== 'player' : !canAct || !spec
    return boxNode({
      id: `arena-skill-${skillIdx}`,
      style: { grow: 1, height: actionBtnH },
      widget: {
        type: 'button',
        label: title,
        selected: armed || isQueued,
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
              accent: lockedSkill ? COLOR.muted : isQueued ? COLOR.good : skillIdx === 0 ? COLOR.accent : COLOR.ally
            },
            { ...st, selected: armed || isQueued, disabled: skillDisabled || lockedSkill }
          )
      }
    })
  })

  const aliveAlliesCount = arena.units.filter((u) => u.team === 'ally' && u.alive).length
  const queuedAlliesCount = arena.units.filter((u) => u.team === 'ally' && u.alive && u.queuedSkill).length
  const goLabel = queuedAlliesCount > 0
    ? vp.isPortraitPhone
      ? `GO! ${queuedAlliesCount}`
      : `GO! (${queuedAlliesCount}/${aliveAlliesCount})`
    : 'GO!'

  const endTurnNode = boxNode({
    id: 'arena-end-turn',
    style: {
      width: vp.isPortraitPhone ? 76 : vp.isLandscapePhone ? 96 : 128,
      height: actionBtnH
    },
    widget: {
      type: 'button',
      label: goLabel,
      primary: true,
      disabled: arena.phase !== 'player',
      onPress: () => {
        triggerArenaEndTurn(ctrl, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawKeycappedButton(ctx, rect, goLabel, st, {
          variant: 'primary',
          keycap: 'Space',
          showKeycaps: vp.showKeycaps,
          size: vp.isPhone ? 12 : 13.5
        })
    }
  })

  const dockCardIds = getArenaDockCardIds(arena)
  const showCardRow = dockCardIds.length > 0
  const cardNodes: LayoutNode[] = showCardRow ? dockCardIds.map((cardId, slotIdx) => {
    const card = ARENA_USABLE_CARD_BY_ID[cardId]
    const usableIds: readonly string[] = arena.usableCardIds
    const lockedCard = !usableIds.includes(card.id)
    const playable = isCardPlayable(ctrl, card)
    const armed = ctrl.armed.kind === 'card' && ctrl.armed.cardId === card.id && !lockedCard
    const used = card.id !== 'prism_twist' && arena.usedCardsThisTurn.includes(card.id)
    const effectiveCost = getArenaCardEffectiveCost(arena, card.id)
    const label = lockedCard ? '???' : vp.isPhone ? CARD_SHORT_LABELS[card.id] : card.name
    const costLabel = lockedCard ? '' : used ? 'USED' : `${effectiveCost}AP`
    const sub = lockedCard
      ? ''
      : vp.isPortraitPhone
        ? costLabel
        : CARD_SUBTITLES[card.id]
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
              badgeColor: used ? COLOR.faint : effectiveCost === 0 ? COLOR.good : COLOR.ap,
              keycap: CARD_SLOT_KEYCAPS[slotIdx],
              showKeycaps: vp.showKeycaps,
              accent: lockedCard ? COLOR.muted : effectiveCost === 0 ? COLOR.good : COLOR.ap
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
  const modalW = Math.min(safeW - 16, 456)
  const btnH = vp.isPhone || vp.isTouchPrimary ? 44 : 44
  const modalH = compact ? Math.min(safeH - 12, 260) : Math.min(safeH - 24, 306)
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
  const totalEnemies = arena.units.filter((u) => u.team === 'enemy').length
  const koCount = arena.units.filter((u) => u.team === 'enemy' && !u.alive).length
  const totalGold = progress?.gold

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
        drawButton(ctx, rect, label, st, { variant, icon, size: 12 })
    }
  })

  const hasNextPrimary = Boolean(isVictory && nextUnlocked && nextStage)
  const actionButtons: LayoutNode[] = isVictory
    ? [
        ...(hasNextPrimary && nextStage
          ? [makeButton('arena-outcome-next', 'Next Stage', 'primary', () => {
              host.onCampaignNext?.(nextStage.stageId)
            }, 'play')]
          : []),
        makeButton('arena-outcome-continue', 'Campaign Map', hasNextPrimary ? 'secondary' : 'primary', () => {
          host.onCampaignContinue?.()
        }, 'map'),
        makeButton('arena-outcome-replay', 'Replay', 'secondary', () => {
          host.onCampaignReplay?.()
        }, 'rotate-left')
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
      style: { padding: compact ? [10, 14] : [16, 20], gap: compact ? 6 : 8, align: 'stretch' }
    }, [
      boxNode({
        id: 'arena-outcome-title',
        style: { height: compact ? 28 : 34 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawLabel(ctx, rect, isVictory ? 'VICTORY' : 'DEFEAT', {
              size: compact ? 21 : TYPE.h2,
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
        style: { height: 16 },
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
        id: 'arena-outcome-stats-row',
        style: { height: compact ? 38 : 44 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.sm)
            const cols = totalGold !== undefined ? 3 : 2
            const topY = rect.y + rect.height * 0.32
            const botY = rect.y + rect.height * 0.72
            const drawStat = (idx: number, label: string, val: string, color: string) => {
              const cx = rect.x + (rect.width * (idx + 0.5)) / cols
              drawText(ctx, label, cx, topY, {
                size: 9,
                weight: 900,
                color: COLOR.faint,
                align: 'center',
                display: true
              })
              drawText(ctx, val, cx, botY, {
                size: 13.5,
                weight: 900,
                color,
                align: 'center',
                display: true,
                stroke: true
              })
            }
            drawStat(0, 'TURNS', `${arena.turn}`, COLOR.accentHi)
            drawStat(1, 'KOs', `${koCount}/${totalEnemies}`, isVictory ? COLOR.good : COLOR.text)
            if (totalGold !== undefined) {
              drawStat(2, 'TOTAL GOLD', `${totalGold}g`, COLOR.accent)
            }
          }
        }
      }),
      boxNode({
        id: 'arena-outcome-reward',
        style: { height: compact ? 44 : 52 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            drawParagraph(ctx, summary, rect.x + 10, rect.y + 5, Math.max(30, rect.width - 20), Math.max(18, rect.height - 10), {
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

function computeArenaDockHeight(ctrl: ArenaControllerState, vp: ViewportProfile): number {
  const showCardRow = getArenaDockCardIds(ctrl.arena).length > 0
  const heroBtnH = vp.isPhone ? 44 : 52
  const actionBtnH = vp.isPhone ? 44 : 52
  const cardBtnH = 44
  if (vp.isPortraitPhone) {
    return heroBtnH + actionBtnH + 5 + 14 + (showCardRow ? cardBtnH + 5 : 0)
  }
  if (vp.isLandscapePhone) {
    return actionBtnH + 6 + (showCardRow ? cardBtnH + 3 : 0)
  }
  return actionBtnH + 20 + (showCardRow ? cardBtnH + 8 : 0)
}

function buildArenaInspectorCard(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  bottomOffset: number
): LayoutNode | null {
  if (!ctrl.inspectedCell || ctrl.enemyPlayback !== null || ctrl.arena.phase !== 'player') return null
  const { col, row: r } = ctrl.inspectedCell
  const { arena } = ctrl
  const unit = getArenaUnitAt(arena, col, r)
  const shard = getArenaShardAt(arena, col, r)
  const cell = arena.cells[r]?.[col]

  let title = ''
  let subtitle = ''
  let body = ''
  let accent: string = COLOR.ally

  if (unit && unit.alive) {
    title = `${unit.name} · HP ${unit.hp}/${unit.maxHp}`
    if (unit.team === 'enemy') {
      accent = COLOR.danger
      const beatStr = unit.beat ? `Beat ${unit.beat}` : 'Enemy'
      const tg = unit.telegraph
      const kindLabel = tg
        ? tg.kind === 'line'
          ? 'Line Beam'
          : tg.kind === 'aoe'
            ? 'Area Blast'
            : 'Melee Strike'
        : 'Telegraph'
      const dmg = tg?.damage ?? unit.telegraphDamage ?? 4
      subtitle = `${beatStr} · ${kindLabel} · ${dmg} DMG`
      body = 'Shove off-line, into walls/cliffs, or into water/lava/chasm to cancel its attack.'
    } else {
      subtitle = `Ally · Move ${unit.move}`
      body = unit.acted ? 'Already acted this turn.' : 'Ready to act this turn.'
    }
  } else if (shard) {
    accent = COLOR.ap
    if (shard.kind === 'prism') {
      title = 'Prism Shard'
      subtitle = `Refracts Beams 90° (Facing ${shard.facing.toUpperCase()})`
      body = 'Any ally or enemy beam hitting this Prism bends 90° clockwise. Use Prism Twist to rotate.'
    } else {
      title = 'Pulse Shard'
      subtitle = 'Volatile Detonator · 2 DMG + Push'
      body = 'When hit or pushed, explodes in all 4 cardinal directions for 2 DMG and knockback — chains with other Pulses.'
    }
  } else if (cell) {
    const tLabel = TERRAIN_LABEL[cell.terrain] ?? cell.terrain
    title = `${tLabel} Tile`
    subtitle = cell.elevation > 0 ? `Elevation +${cell.elevation}` : cell.walkable ? 'Walkable' : 'Impassable'
    if (cell.terrain === 'water' || cell.terrain === 'lava' || cell.terrain === 'void') {
      accent = COLOR.danger
      body = cell.terrain === 'water'
        ? 'Water hazard — knocking any unit in causes an instant WATER KO!'
        : cell.terrain === 'lava'
          ? 'Lava hazard — knocking any unit in causes an instant LAVA KO!'
          : 'Chasm — knocking any unit off causes an instant CHASM KO!'
    } else if (cell.terrain === 'pillar') {
      accent = COLOR.accent
      body = 'Solid obstacle — blocks movement and beams. Slamming a unit into it deals +2 Wall Slam DMG.'
    } else if (cell.elevation > 0) {
      accent = COLOR.accent
      body = 'High ground — knocking a unit off a ledge onto lower ground deals +2 Cliff Drop DMG.'
    } else {
      body = 'Open ground — safe for movement and shard deployment.'
    }
  } else {
    return null
  }

  const cardW = Math.min(safeW - 12, vp.isPortraitPhone ? safeW - 8 : 440)
  const cardH = vp.isLandscapePhone ? 74 : 84

  return overlay({
    id: 'arena-inspector-card',
    style: {
      anchor: 'bottom',
      inset: [0, bottomOffset],
      width: cardW,
      height: cardH
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawSurface(ctx, rect, {
          r: RADIUS.md,
          lipH: 3,
          fill: '#1f2b4a',
          fillBot: '#141d35',
          border: accent
        })
        rr(ctx, rect.x + 3, rect.y + 4, 4, Math.max(8, rect.height - 11), 2)
        ctx.fillStyle = accent
        ctx.fill()
        const textX = rect.x + 14
        const textW = Math.max(40, rect.width - 58)
        drawText(ctx, title, textX, rect.y + 15, {
          size: 12,
          weight: 900,
          color: COLOR.text,
          maxW: textW,
          display: true,
          stroke: true,
          strokeWidth: 2
        })
        drawText(ctx, subtitle, textX, rect.y + 31, {
          size: 10,
          weight: 800,
          color: accent,
          maxW: textW,
          display: true
        })
        drawParagraph(ctx, body, textX, rect.y + 40, textW, Math.max(20, rect.height - 46), {
          size: 10,
          weight: 700,
          color: COLOR.muted,
          lineHeight: 12.5,
          display: false
        })
      }
    }
  }, [
    boxNode({
      id: 'arena-inspector-close',
      style: {
        anchor: 'top-right',
        inset: [6, 6],
        width: 36,
        height: 36
      },
      widget: {
        type: 'button',
        label: 'Close inspector',
        onPress: () => dismissArenaInspector(ctrl, host),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawIconButton(ctx, rect, 'close', st, { active: false })
      }
    })
  ])
}

function buildArenaToolsPopover(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  topOffset: number,
  session?: CrownshardSession
): LayoutNode | null {
  if (!ctrl.toolsOpen) return null
  const popW = 224
  const btnH = vp.isTouchPrimary ? 44 : 36
  const popH = btnH * 4 + 34
  const musicOn = session ? session.audio.isMusicEnabled() : true

  return boxNode({
    id: 'arena-tools-popover',
    style: {
      anchor: 'top-right',
      inset: [4, topOffset],
      width: popW,
      height: popH
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPanel(ctx, rect, { r: RADIUS.md, lipH: 3 })
    }
  }, [
    column({
      id: 'arena-tools-col',
      style: { padding: 8, gap: 6, align: 'stretch' }
    }, [
      boxNode({
        id: 'arena-tool-log',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: 'Combat Log',
          onPress: () => toggleArenaCombatLog(ctrl, host),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, `Combat Log (${ctrl.combatLog.length})`, st, {
              variant: 'secondary',
              icon: 'scroll',
              size: 11.5
            })
        }
      }),
      boxNode({
        id: 'arena-tool-music',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: musicOn ? 'Music: On' : 'Music: Off',
          onPress: () => {
            if (session) {
              session.audio.unlock()
              session.audio.setMusic(!session.audio.isMusicEnabled())
              host.onChanged()
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, musicOn ? 'Music: On' : 'Music: Off', st, {
              variant: 'secondary',
              icon: musicOn ? 'music' : 'mute',
              size: 11.5
            })
        }
      }),
      row({ id: 'arena-tool-cam-row', style: { height: btnH, gap: 4 } }, [
        boxNode({
          id: 'arena-tool-cam-left',
          style: { grow: 1, height: btnH },
          widget: {
            type: 'button',
            label: 'Camera Left',
            onPress: () => {
              session?.scene.snapCameraYaw(-1)
              host.onChanged()
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Left', st, { variant: 'secondary', icon: 'rotate-left', size: 10.5 })
          }
        }),
        boxNode({
          id: 'arena-tool-cam-reset',
          style: { grow: 1, height: btnH },
          widget: {
            type: 'button',
            label: 'Reset Camera',
            onPress: () => {
              session?.scene.resetCamera()
              host.onChanged()
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Reset', st, { variant: 'secondary', size: 10.5 })
          }
        }),
        boxNode({
          id: 'arena-tool-cam-right',
          style: { grow: 1, height: btnH },
          widget: {
            type: 'button',
            label: 'Camera Right',
            onPress: () => {
              session?.scene.snapCameraYaw(1)
              host.onChanged()
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Right', st, { variant: 'secondary', icon: 'rotate-right', size: 10.5 })
          }
        })
      ]),
      boxNode({
        id: 'arena-tool-pause',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: 'Pause',
          onPress: () => setArenaPaused(ctrl, true, host),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, 'Pause', st, { variant: 'ghost', icon: 'pause', size: 11.5 })
        }
      })
    ])
  ])
}

function buildArenaCombatLogPanel(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number,
  safeH: number,
  topOffset: number
): LayoutNode | null {
  if (!ctrl.combatLogOpen) return null
  const panelW = Math.min(safeW - 12, 340)
  const panelH = Math.min(safeH - topOffset - 90, vp.isLandscapePhone ? 180 : 250)
  const lines = ctrl.combatLog.length > 0
    ? ctrl.combatLog.slice(-10).reverse()
    : ['No actions recorded yet this battle.']

  return boxNode({
    id: 'arena-combat-log-panel',
    style: {
      anchor: 'top-right',
      inset: [4, topOffset],
      width: panelW,
      height: Math.max(120, panelH)
    },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawPanel(ctx, rect, { r: RADIUS.md, lipH: 3 })
        drawText(ctx, 'COMBAT LOG', rect.x + 12, rect.y + 18, {
          size: 11,
          weight: 900,
          color: COLOR.accentHi,
          display: true
        })
        const lineH = 17
        let y = rect.y + 38
        for (const entry of lines) {
          if (y > rect.y + rect.height - 14) break
          drawText(ctx, entry, rect.x + 12, y, {
            size: 10.5,
            weight: 700,
            color: entry.startsWith('Enemy') ? '#ff9aa8' : COLOR.text,
            maxW: rect.width - 24
          })
          y += lineH
        }
      }
    }
  }, [
    boxNode({
      id: 'arena-combat-log-close',
      style: {
        anchor: 'top-right',
        inset: [4, 4],
        width: 34,
        height: 34
      },
      widget: {
        type: 'button',
        label: 'Close combat log',
        onPress: () => toggleArenaCombatLog(ctrl, host),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawIconButton(ctx, rect, 'close', st, { active: false })
      }
    })
  ])
}

function buildArenaPauseModal(
  ctrl: ArenaControllerState,
  host: ArenaControllerHost,
  vp: ViewportProfile,
  safeW: number
): LayoutNode[] {
  if (!ctrl.paused) return []
  const modalW = Math.min(safeW - 24, 320)
  const btnH = vp.isTouchPrimary ? 44 : 40
  const modalH = btnH * 3 + 96
  const scrim = boxNode({
    id: 'arena-pause-scrim',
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
    id: 'arena-pause-modal',
    style: { anchor: 'center', width: modalW, height: modalH },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, COLOR.accent)
    }
  }, [
    column({
      id: 'arena-pause-col',
      style: { padding: [16, 18], gap: 8, align: 'stretch' }
    }, [
      boxNode({
        id: 'arena-pause-title',
        style: { height: 32 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawLabel(ctx, rect, 'PAUSED', {
              size: 20,
              weight: 900,
              color: COLOR.accentHi,
              align: 'center',
              display: true,
              stroke: true,
              strokeWidth: 2.8
            })
        }
      }),
      boxNode({
        id: 'arena-pause-resume',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: 'Resume',
          primary: true,
          onPress: () => setArenaPaused(ctrl, false, host),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, 'Resume', st, { variant: 'primary', icon: 'play', size: 12.5 })
        }
      }),
      boxNode({
        id: 'arena-pause-restart',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: 'Restart Stage',
          onPress: () => {
            setArenaPaused(ctrl, false, host)
            if (ctrl.providedState) restartArenaBattle(ctrl, host)
            else switchArenaPreset(ctrl, ctrl.arena.presetIndex, host)
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, 'Restart Stage', st, { variant: 'secondary', icon: 'rotate-left', size: 12 })
        }
      }),
      boxNode({
        id: 'arena-pause-exit',
        style: { height: btnH },
        widget: {
          type: 'button',
          label: ctrl.source === 'campaign' ? 'Campaign Map' : 'Exit Arena',
          onPress: () => {
            setArenaPaused(ctrl, false, host)
            host.onExitToTitle()
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, ctrl.source === 'campaign' ? 'Campaign Map' : 'Exit Arena', st, {
              variant: 'ghost',
              icon: 'chevron-left',
              size: 12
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

  const tutorialNodes: LayoutNode[] = []
  if (
    session &&
    !ctrl.paused &&
    ctrl.enemyPlayback === null &&
    ctrl.outcomeDelayTimer <= 0 &&
    ctrl.arena.phase === 'player'
  ) {
    if (session.arenaTutorialChoiceOpen) {
      tutorialNodes.push(buildArenaTutorialChoiceModal(session, vp, w, h))
    } else {
      const arenaTip = getActiveScreenDiscoveryTip(session.state.campaign, 'battle')
      if (arenaTip) {
        tutorialNodes.push(buildGuidedTutorialOverlay(session, 'battle', arenaTip, vp, w, h))
      }
    }
  }
  const tutorialOpen = tutorialNodes.length > 0

  const topBar = buildTopBar(ctrl, host, vp, safeW)
  const topOffset = topBar.height + (vp.isLandscapePhone ? 4 : 6)
  const timelineStrip = buildTimelineStrip(ctrl, vp, safeW, topOffset)
  const bannerTopOffset = timelineStrip
    ? topOffset + timelineStrip.height + (vp.isLandscapePhone ? 3 : 4)
    : topOffset
  const banner = buildContextBanner(ctrl, host, vp, safeW, bannerTopOffset, tutorialOpen)
  const bottomDock = buildBottomDock(ctrl, host, vp, safeW, session?.portraits)
  const dockH = computeArenaDockHeight(ctrl, vp)
  const inspectorCard = buildArenaInspectorCard(ctrl, host, vp, safeW, dockH + 6)
  const toolsPopover = buildArenaToolsPopover(ctrl, host, vp, topOffset, session)
  const combatLogPanel = buildArenaCombatLogPanel(ctrl, host, vp, safeW, safeH, topOffset)

  const hudChildren: LayoutNode[] = [topBar.node]
  if (timelineStrip) hudChildren.push(timelineStrip.node)
  if (banner) hudChildren.push(banner)
  if (inspectorCard) hudChildren.push(inspectorCard)
  hudChildren.push(bottomDock)
  if (toolsPopover) hudChildren.push(toolsPopover)
  if (combatLogPanel) hudChildren.push(combatLogPanel)

  const safeLayer = overlay({
    id: 'arena-safe-layer',
    style: {
      anchor: 'fill',
      padding: [vp.safeArea.top, vp.safeArea.right, vp.safeArea.bottom, vp.safeArea.left]
    }
  }, hudChildren)

  const outcomeNodes =
    ctrl.enemyPlayback !== null || ctrl.outcomeDelayTimer > 0
      ? []
      : buildOutcomeModal(ctrl, host, vp, safeW, safeH)
  const pauseNodes = buildArenaPauseModal(ctrl, host, vp, safeW)
  const rootNodes: LayoutNode[] = [safeLayer, ...tutorialNodes, ...outcomeNodes, ...pauseNodes]

  return overlay({ id: 'arena-root', style: { anchor: 'fill' } }, rootNodes)
}
