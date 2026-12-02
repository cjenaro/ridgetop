import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { StageDifficultyTier, StageMutatorId, TurnOrderActionPreview, TurnPreviewEntry } from '../types.ts'
import type { BossTelegraphHudSummary } from '../boss-telegraphs.ts'
import { STAGE_MUTATOR_SPECS, STAGE_TIER_SPECS } from '../mutators.ts'
import { COLOR, RADIUS } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { drawSurface, drawIcon, drawText, rr, drawChip, drawPortraitTile, measureText, drawCurrencyBadge } from './primitives.ts'

// ===========================================================================
// Battle HUD (Chunky Game Plates, Segmented HP, Angled Unit Frame, Cards)
// ===========================================================================

export interface ObjectiveHudDrawInfo {
  readonly kind: 'rout' | 'assassinate' | 'defend' | 'seize'
  readonly label: string
  readonly progressText: string
  readonly urgent?: boolean
  readonly compact?: boolean
}

export function drawObjectiveBadge(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  info: ObjectiveHudDrawInfo
) {
  const accent = info.urgent
    ? COLOR.danger
    : info.kind === 'assassinate'
      ? '#ff6b78'
      : info.kind === 'defend'
        ? '#5eeeff'
        : info.kind === 'seize'
          ? COLOR.accentHi
          : '#8de8b0'
  const fillTop = info.urgent
    ? '#4a1b2b'
    : info.kind === 'assassinate'
      ? '#3d1c2b'
      : info.kind === 'defend'
        ? '#18374a'
        : info.kind === 'seize'
          ? '#3d3018'
          : '#1c3330'
  const fillBot = info.urgent ? '#2d101b' : '#141d34'
  drawSurface(ctx, rect, { r: RADIUS.md, lipH: 3, fill: fillTop, fillBot })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 3) / 2
  const iconR = info.compact ? 9 : 10.5
  const iconX = x + iconR + 7
  ctx.beginPath()
  ctx.arc(iconX, cy, iconR, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.6
  ctx.stroke()

  const iconName: IconName = info.kind === 'assassinate'
    ? 'target'
    : info.kind === 'defend'
      ? 'shield'
      : info.kind === 'seize'
        ? 'flag'
        : 'sword'
  drawIcon(ctx, iconName, iconX, cy, iconR * 1.15, accent)

  const textX = iconX + iconR + 7
  const maxW = Math.max(40, w - (textX - x) - 8)
  drawText(ctx, info.progressText, textX, cy + 0.5, {
    size: info.compact ? 10.5 : 11.5,
    weight: 900,
    color: info.urgent ? '#ffd6dc' : '#ffffff',
    maxW,
    display: true,
    stroke: true,
    strokeWidth: 2
  })
}

export interface BattleObjectiveIntroInfo {
  readonly kind: 'rout' | 'assassinate' | 'defend' | 'seize'
  readonly label: string
  readonly description: string
  readonly remaining: number
  readonly duration: number
}

/**
 * Animated battle-start mission objective banner that slides/scales in,
 * sweeps a subtle highlight, and auto-dismisses smoothly without blocking input.
 */
export function drawBattleObjectiveIntro(
  ctx: CanvasRenderingContext2D,
  viewWidth: number,
  viewHeight: number,
  info: BattleObjectiveIntroInfo
) {
  if (info.remaining <= 0 || info.duration <= 0) return
  const duration = Math.max(0.6, info.duration)
  const remaining = Math.max(0, Math.min(duration, info.remaining))
  const elapsed = duration - remaining
  const progress = Math.max(0, Math.min(1, remaining / duration))

  const enterDur = 0.36
  const exitDur = 0.5
  let alpha = 1
  let yOffset = 0
  let scale = 1
  let ruleExpand = 1

  if (elapsed < enterDur) {
    const p = elapsed / enterDur
    const ease = 1 - Math.pow(1 - p, 3)
    alpha = ease
    yOffset = (1 - ease) * -22
    scale = 0.93 + 0.07 * ease
    ruleExpand = ease
  } else if (remaining < exitDur) {
    const p = 1 - remaining / exitDur
    const ease = p * p
    alpha = Math.max(0, 1 - ease)
    yOffset = -14 * ease
    scale = 1 - 0.03 * ease
    ruleExpand = Math.max(0, 1 - ease)
  }

  if (alpha <= 0.01) return

  const accent = info.kind === 'assassinate'
    ? '#ff6b78'
    : info.kind === 'defend'
      ? '#5eeeff'
      : info.kind === 'seize'
        ? COLOR.accentHi
        : '#8de8b0'
  const accentSoft = info.kind === 'assassinate'
    ? '#ffd3d8'
    : info.kind === 'defend'
      ? '#cff8ff'
      : info.kind === 'seize'
        ? '#fff0c4'
        : '#d7ffe8'
  const fillTop = info.kind === 'assassinate'
    ? '#421729'
    : info.kind === 'defend'
      ? '#14364a'
      : info.kind === 'seize'
        ? '#423115'
        : '#18362e'
  const fillBot = info.kind === 'assassinate'
    ? '#1f0b15'
    : info.kind === 'defend'
      ? '#0c1c2e'
      : info.kind === 'seize'
        ? '#1f170b'
        : '#0d1c1d'
  const kindTag = info.kind === 'assassinate'
    ? 'ASSASSINATE'
    : info.kind === 'defend'
      ? 'DEFEND'
      : info.kind === 'seize'
        ? 'SEIZE'
        : 'ROUT'
  const iconName: IconName = info.kind === 'assassinate'
    ? 'target'
    : info.kind === 'defend'
      ? 'shield'
      : info.kind === 'seize'
        ? 'flag'
        : 'sword'

  const isNarrow = viewWidth < 460
  const isCompactH = viewHeight < 480
  const cardW = Math.min(viewWidth - 28, isNarrow ? 310 : 410)
  const cardH = isNarrow || isCompactH ? 74 : 84
  const cx = viewWidth * 0.5
  const baseY = isCompactH ? 54 : isNarrow ? 156 : 104
  const cy = baseY + cardH * 0.5 + yOffset

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)

  // Soft outer aura behind the mission card
  const auraGrad = ctx.createRadialGradient(0, 0, cardH * 0.2, 0, 0, cardW * 0.62)
  auraGrad.addColorStop(0, `${accent}30`)
  auraGrad.addColorStop(1, `${accent}00`)
  ctx.fillStyle = auraGrad
  ctx.fillRect(-cardW * 0.65, -cardH * 0.85, cardW * 1.3, cardH * 1.7)

  // Expanding decorative side rule lines
  const ruleLen = Math.round((isNarrow ? 24 : 56) * ruleExpand)
  if (ruleLen > 4) {
    ctx.strokeStyle = `${accent}aa`
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-cardW * 0.5 - 8, 0)
    ctx.lineTo(-cardW * 0.5 - 8 - ruleLen, 0)
    ctx.moveTo(cardW * 0.5 + 8, 0)
    ctx.lineTo(cardW * 0.5 + 8 + ruleLen, 0)
    ctx.stroke()
  }

  const rect: LayoutRect = { x: -cardW * 0.5, y: -cardH * 0.5, width: cardW, height: cardH }
  drawSurface(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: fillTop, fillBot })

  // Crisp accent border + diagonal sheen sweep clipped to the card
  ctx.save()
  rr(ctx, rect.x, rect.y, rect.width, rect.height - 4, RADIUS.lg)
  ctx.clip()

  const sheenWindow = Math.max(0.2, duration - enterDur - exitDur)
  const sheenP = (elapsed - enterDur * 0.5) / (sheenWindow * 0.85)
  if (sheenP >= -0.2 && sheenP <= 1.2) {
    const sx = rect.x + sheenP * (rect.width + 120) - 60
    const sheenGrad = ctx.createLinearGradient(sx - 44, rect.y, sx + 44, rect.y + rect.height)
    sheenGrad.addColorStop(0, 'rgba(255,255,255,0)')
    sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.14)')
    sheenGrad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = sheenGrad
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  }

  // Auto-dismiss progress strip along the bottom edge
  const barH = 3
  const barY = rect.y + rect.height - 4 - barH
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fillRect(rect.x, barY, rect.width, barH)
  ctx.fillStyle = accent
  ctx.fillRect(rect.x, barY, Math.max(0, rect.width * progress), barH)
  ctx.restore()

  // Accent rim stroke
  ctx.save()
  rr(ctx, rect.x + 0.75, rect.y + 0.75, rect.width - 1.5, rect.height - 5.5, RADIUS.lg - 0.5)
  ctx.strokeStyle = `${accent}cc`
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.restore()

  // Left objective medallion
  const iconR = isNarrow ? 17 : 20
  const iconX = rect.x + iconR + 14
  const iconY = -2
  const pulse = 1 + Math.sin(elapsed * 6.5) * 0.05
  ctx.save()
  ctx.beginPath()
  ctx.arc(iconX, iconY, iconR * pulse, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 2.2
  ctx.stroke()
  drawIcon(ctx, iconName, iconX, iconY, iconR * 1.15, accent)
  ctx.restore()

  // Text stack: Eyebrow -> Headline -> Description
  const textX = iconX + iconR + 12
  const textMaxW = Math.max(80, rect.x + rect.width - textX - 14)

  drawText(ctx, `OBJECTIVE · ${kindTag}`, textX, rect.y + (isNarrow ? 16 : 18), {
    size: isNarrow ? 9.5 : 10.5,
    weight: 900,
    color: accent,
    maxW: textMaxW,
    display: true
  })

  drawText(ctx, info.label, textX, rect.y + (isNarrow ? 36 : 41), {
    size: isNarrow ? 14 : 16.5,
    weight: 900,
    color: '#ffffff',
    maxW: textMaxW,
    display: true,
    stroke: true,
    strokeWidth: 2.5
  })

  if (info.description) {
    drawText(ctx, info.description, textX, rect.y + (isNarrow ? 55 : 62), {
      size: isNarrow ? 10 : 11,
      weight: 700,
      color: accentSoft,
      maxW: textMaxW
    })
  }

  ctx.restore()
}

/** Compact top-left battle HUD bar displaying active Heroic/Mythic tier and stage mutator badges. */
export function drawChallengeHudBadges(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  tier: StageDifficultyTier,
  mutators: readonly StageMutatorId[],
  compact = false
) {
  if (tier === 'normal' && mutators.length === 0) return
  const tierSpec = STAGE_TIER_SPECS[tier]
  const fillTop = tier === 'mythic' ? '#3a1b4f' : tier === 'veteran' ? '#4a2e14' : '#1b294a'
  const fillBot = tier === 'mythic' ? '#201033' : tier === 'veteran' ? '#29190b' : '#131d36'
  drawSurface(ctx, rect, { r: RADIUS.md, lipH: 3, fill: fillTop, fillBot, border: tier === 'normal' ? undefined : tierSpec.accentHex })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 3) / 2
  const chipH = compact ? 16 : 18
  let cx = x + 6
  const maxX = x + w - 6

  if (tier !== 'normal') {
    const tLabel = compact ? tierSpec.shortLabel : tierSpec.label.toUpperCase()
    const tBg = tier === 'mythic' ? '#5e248a' : '#7a4510'
    const cw = drawChip(ctx, cx, cy - chipH / 2, tLabel, {
      h: chipH,
      size: compact ? 8.5 : 9,
      color: tier === 'mythic' ? '#f5d4ff' : '#ffe49e',
      bg: tBg,
      border: tierSpec.accentHex
    })
    cx += cw + 4
  }

  for (const mId of mutators) {
    const mSpec = STAGE_MUTATOR_SPECS[mId]
    const estW = mSpec.shortLabel.length * 5.8 + 14
    if (cx + estW > maxX) break
    const cw = drawChip(ctx, cx, cy - chipH / 2, mSpec.shortLabel, {
      h: chipH,
      size: compact ? 8 : 8.5,
      color: mSpec.accentHex,
      bg: '#12192e',
      border: mSpec.accentHex
    })
    cx += cw + 4
  }
}

export function drawDeployHeroChip(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: {
    readonly name: string
    readonly facing: string
    readonly portrait?: CanvasImageSource
    readonly selected: boolean
    readonly compact?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const active = opts.selected || st.selected
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: st.pressed ? 1 : 3,
    fill: active ? '#2b4d7c' : st.hovered ? '#283960' : '#1d2846',
    fillBot: active ? '#1a3254' : '#141c34',
    border: active ? COLOR.accent : undefined
  })
  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 3) / 2
  const pSize = Math.min(h - 10, opts.compact ? 28 : 34)
  if (opts.portrait) {
    drawPortraitTile(ctx, x + 5, cy - pSize / 2, pSize, opts.portrait, { ring: active ? COLOR.accentHi : COLOR.ally })
  }
  const tx = x + (opts.portrait ? pSize + 10 : 8)
  const shortName = opts.name.split(' ').pop() ?? opts.name
  drawText(ctx, shortName, tx, cy - 5, {
    size: opts.compact ? 10.5 : 11.5,
    weight: 900,
    color: active ? COLOR.accentHi : '#ffffff',
    maxW: Math.max(24, w - (tx - x) - 6)
  })
  drawText(ctx, `FACE ${opts.facing.toUpperCase()}`, tx, cy + 7, {
    size: opts.compact ? 8.5 : 9,
    weight: 800,
    color: active ? '#9cecff' : COLOR.muted,
    maxW: Math.max(24, w - (tx - x) - 6)
  })
}

export function drawBattleInfo(ctx: CanvasRenderingContext2D, rect: LayoutRect, chapter: string, gold: number) {
  drawSurface(ctx, rect, { r: RADIUS.lg, lipH: 4 })
  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 4) / 2
  // Gold flag badge on left
  ctx.beginPath()
  ctx.arc(x + 19, cy, 11, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawIcon(ctx, 'flag', x + 19, cy, 12, COLOR.accentHi)

  const goldStr = `${gold}`
  const coinBadgeW = Math.round(measureText(ctx, goldStr, 12.5, 800, true) + 38)
  drawText(ctx, chapter, x + 36, cy + 0.5, {
    size: 13,
    weight: 900,
    maxW: w - 42 - coinBadgeW,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
  drawCurrencyBadge(ctx, x + w - coinBadgeW - 8, cy, goldStr, 'coin', 24)
}

export function drawToolbarBg(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  drawSurface(ctx, rect, { r: RADIUS.lg, lipH: 4 })
}

/** Compact glowing Boss Telegraph warning pill shown in the battle HUD when danger tiles are marked. */
export function drawBossTelegraphBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  summary: BossTelegraphHudSummary,
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  const r = Math.min(RADIUS.md, h / 2)
  const accent =
    summary.element === 'frost' ? '#7fe8ff'
      : summary.element === 'fire' ? '#ff9642'
        : summary.element === 'holy' ? '#ffe078'
          : summary.element === 'arcane' ? '#c89cff'
            : '#ff6ec7'
  const topFill =
    summary.element === 'frost' ? '#133f5ce8'
      : summary.element === 'fire' ? '#5e1e12e8'
        : summary.element === 'holy' ? '#52380ee8'
          : summary.element === 'arcane' ? '#361b5ce8'
            : '#591432e8'
  const botFill =
    summary.element === 'frost' ? '#0b2438f2'
      : summary.element === 'fire' ? '#38100af2'
        : summary.element === 'holy' ? '#332208f2'
          : summary.element === 'arcane' ? '#200f3af2'
            : '#340b1ef2'

  ctx.save()
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = COLOR.outline
  ctx.fill()

  const faceH = Math.max(8, h - 2)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const grad = ctx.createLinearGradient(0, y, 0, y + faceH)
  grad.addColorStop(0, topFill)
  grad.addColorStop(1, botFill)
  ctx.fillStyle = grad
  ctx.fill()

  // Crisp glowing left accent bar
  rr(ctx, x + 2, y + 3, 4, Math.max(6, faceH - 6), 2)
  ctx.fillStyle = accent
  ctx.fill()

  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(2, r - 1))
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.6
  ctx.stroke()

  const cy = y + faceH / 2
  drawText(ctx, summary.text, x + 11, cy + 0.5, {
    size: compact ? 9.5 : 10.5,
    weight: 900,
    color: '#fff6fa',
    maxW: Math.max(32, w - 18),
    display: true,
    shadow: true
  })
  ctx.restore()
}

/** Glowing active Auto-Battle HUD pill showing current speed & stop hint. */
export function drawAutoBattlePill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  speed: 1 | 2,
  st: CanvasWidgetDrawState = { hovered: false, pressed: false, focused: false, selected: true, disabled: false },
  compact = false,
  isTouch = false
) {
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 1.5 : 0)
  const drawH = Math.max(12, h - (pressed ? 1.5 : 0))
  const r = Math.min(RADIUS.md, drawH / 2)

  ctx.save()
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = '#0d3d2f'
  ctx.fill()

  const faceH = Math.max(8, drawH - 3)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const grad = ctx.createLinearGradient(0, y, 0, y + faceH)
  grad.addColorStop(0, hot ? '#3be6a6' : '#25c488')
  grad.addColorStop(1, hot ? '#1ca673' : '#138259')
  ctx.fillStyle = grad
  ctx.fill()

  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(2, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()

  const cy = y + faceH / 2
  drawIcon(ctx, 'auto', x + 14, cy, compact ? 11 : 12.5, '#07241a')
  const label = compact
    ? `AUTO ${speed}x · TAP STOP`
    : isTouch
      ? `AUTO-BATTLE ${speed}x · TAP TO STOP`
      : `AUTO-BATTLE ${speed}x · B / ESC STOP`
  drawText(ctx, label, x + 25, cy + 0.5, {
    size: compact ? 9.5 : 10.5,
    weight: 900,
    color: '#062118',
    maxW: Math.max(24, w - 32),
    display: true
  })
  ctx.restore()
}

export function drawTimelineBg(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  drawSurface(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: '#2c3a61', fillBot: '#1b2540' })
}

export interface TurnTokenDrawOpts {
  /** True when this unit is spotlighted via hovering any matching token in the turn-order bar. */
  spotlighted?: boolean
  /** True when this slot is the active hero's projected landing slot in a CT preview. */
  projectedSlot?: boolean
  /** Optional short badge shown on a projected slot (e.g. 'NEXT #2' or '+40 CT'). */
  projectedBadge?: string
  /** Accent color for projected slot highlight. */
  projectedAccent?: string
  /** True when this slot was the full-spend baseline slot shifted earlier by Waiting. */
  wasBaselineSlot?: boolean
  /** Subtle dimming for non-matching tokens while another unit is spotlighted. */
  dimmed?: boolean
}

export interface TurnOrderCalloutInfo {
  readonly name: string
  readonly team: 'ally' | 'enemy'
  readonly hp: number
  readonly maxHp: number
  readonly shield: number
  readonly ct: number
  readonly speed: number
  readonly slotIndex: number
  readonly isCurrent: boolean
}

export interface TurnTimelinePreviewOpts {
  /** Active hero portrait drawn inside the ghost/projected token marker. */
  readonly activePortrait?: CanvasImageSource
  /** Total visible slots in the top bar. */
  readonly slotCount: number
  /** Width of each turn token slot in px. */
  readonly tokenW: number
  /** Horizontal gap between token slots in px. */
  readonly gap: number
  /** Horizontal inner padding of the timeline container in px. */
  readonly padX: number
  /** Optional animation time in seconds (for smooth pulse; falls back to 0 in headless tests). */
  readonly time?: number
}

export function drawTurnToken(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  entry: TurnPreviewEntry,
  portrait: CanvasImageSource | undefined,
  st: CanvasWidgetDrawState,
  opts: TurnTokenDrawOpts = {}
) {
  const team = entry.team === 'ally' ? COLOR.ally : COLOR.enemy
  const current = entry.isCurrent
  const spotlighted = Boolean(st.hovered || opts.spotlighted)
  const projectedSlot = Boolean(opts.projectedSlot)
  const lift = st.pressed ? 1 : spotlighted ? -3 : projectedSlot ? -1.5 : 0
  const labelH = 15
  const s = Math.min(rect.width - 2, rect.height - labelH + (current ? 1 : 2))
  const x = rect.x + (rect.width - s) / 2
  const y = rect.y + lift

  ctx.save()
  if (opts.dimmed && !spotlighted && !current && !projectedSlot) {
    ctx.globalAlpha *= 0.62
  }

  if (spotlighted) {
    const spotGlow = entry.team === 'ally' ? '#5ce1ffbb' : '#ff7b54bb'
    const spotRing = entry.team === 'ally' ? '#7cf0ff' : '#ff9c6e'
    ctx.save()
    ctx.shadowColor = spotGlow
    ctx.shadowBlur = 14
    rr(ctx, x - 2.5, y - 2.5, s + 5, s + 5, s * 0.25)
    ctx.fillStyle = spotRing
    ctx.fill()
    ctx.restore()
  } else if (current) {
    ctx.save()
    ctx.shadowColor = COLOR.glow
    ctx.shadowBlur = 12
    rr(ctx, x - 1, y - 1, s + 2, s + 2, s * 0.24)
    ctx.fillStyle = COLOR.accent
    ctx.fill()
    ctx.restore()
  } else if (projectedSlot) {
    const pAccent = opts.projectedAccent ?? COLOR.ap
    ctx.save()
    ctx.shadowColor = `${pAccent}99`
    ctx.shadowBlur = 10
    rr(ctx, x - 1.5, y - 1.5, s + 3, s + 3, s * 0.24)
    ctx.strokeStyle = pAccent
    ctx.lineWidth = 2.2
    ctx.stroke()
    ctx.restore()
  }

  drawPortraitTile(ctx, x, y, s, portrait, {
    ring: spotlighted
      ? (entry.team === 'ally' ? '#8cf4ff' : '#ffaa7a')
      : projectedSlot
        ? (opts.projectedAccent ?? COLOR.ap)
        : current
          ? COLOR.accentHi
          : team,
    ringW: spotlighted || current ? 3 : projectedSlot ? 2.6 : 2.2,
    r: s * 0.22,
    bg: entry.team === 'ally' ? '#365f99' : '#7a3040',
    dim: Boolean(opts.wasBaselineSlot && !projectedSlot)
  })

  if (opts.wasBaselineSlot && !projectedSlot) {
    ctx.save()
    ctx.setLineDash([4, 3])
    rr(ctx, x - 1, y - 1, s + 2, s + 2, s * 0.22)
    ctx.strokeStyle = '#ff9c6eaa'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.restore()
  }

  // Bottom plaque: golden NOW ribbon, projected badge, or dark-outlined speed badge
  if (current) {
    const pw = Math.min(rect.width, 38)
    const py = y + s - 4
    rr(ctx, rect.x + (rect.width - pw) / 2, py, pw, 15, 7)
    const g = ctx.createLinearGradient(0, py, 0, py + 15)
    g.addColorStop(0, COLOR.accentHi)
    g.addColorStop(1, COLOR.accentLo)
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    drawText(ctx, 'NOW', rect.x + rect.width / 2, py + 8, {
      size: 9,
      weight: 900,
      color: COLOR.accentText,
      align: 'center',
      display: true
    })
  } else if (projectedSlot && opts.projectedBadge) {
    const pw = Math.min(rect.width + 6, Math.max(36, measureText(ctx, opts.projectedBadge, 8.5, 900, true) + 10))
    const py = y + s - 3
    const pAccent = opts.projectedAccent ?? COLOR.ap
    rr(ctx, rect.x + (rect.width - pw) / 2, py, pw, 14, 7)
    ctx.fillStyle = pAccent
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawText(ctx, opts.projectedBadge, rect.x + rect.width / 2, py + 7.5, {
      size: 8.5,
      weight: 900,
      color: COLOR.ink,
      align: 'center',
      display: true
    })
  } else {
    const pw = 34
    const py = y + s - 2
    rr(ctx, rect.x + (rect.width - pw) / 2, py, pw, 14, 7)
    ctx.fillStyle = spotlighted ? '#24345c' : COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = spotlighted ? (entry.team === 'ally' ? '#7cf0ff' : '#ff9c6e') : COLOR.outline
    ctx.lineWidth = 1.5
    ctx.stroke()
    drawIcon(ctx, 'bolt', rect.x + rect.width / 2 - 8, py + 7, 8, COLOR.accent)
    drawText(ctx, `${entry.speed}`, rect.x + rect.width / 2 - 2, py + 7.5, {
      size: 9.5,
      weight: 900,
      color: '#e8f0ff',
      display: true
    })
  }
  ctx.restore()
}

/** Compact floating callout strip beneath the turn-order bar when hovering a unit token. */
export function drawTurnOrderCallout(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  info: TurnOrderCalloutInfo
) {
  const accent = info.team === 'ally' ? COLOR.ally : COLOR.enemy
  drawSurface(ctx, rect, {
    r: rect.height / 2,
    lipH: 3,
    fill: '#233052',
    fillBot: '#151e36',
    border: accent,
    glow: `${accent}55`
  })
  const cy = rect.y + (rect.height - 3) / 2
  let cx = rect.x + 12

  // Team dot
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx + 4, cy, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.restore()
  cx += 14

  // Unit name
  const nameW = drawText(ctx, info.name, cx, cy + 0.5, {
    size: 11.5,
    weight: 900,
    color: '#ffffff',
    display: true,
    maxW: Math.max(60, rect.width * 0.34),
    shadow: true
  })
  cx += nameW + 8

  // Rank chip (ACTING NOW or #N)
  const rankLabel = info.isCurrent ? 'NOW' : `#${info.slotIndex + 1}`
  const rankW = drawChip(ctx, cx, cy - 8.5, rankLabel, {
    h: 17,
    size: 9.5,
    bg: info.isCurrent ? COLOR.accent : '#1b2645',
    border: info.isCurrent ? COLOR.outline : accent,
    color: info.isCurrent ? COLOR.accentText : accent
  })
  cx += rankW + 8

  // HP / Shield / CT / SPD readout
  const shieldPart = info.shield > 0 ? `+${info.shield}` : ''
  const statText = `HP ${info.hp}/${info.maxHp}${shieldPart} · CT ${Math.round(info.ct)}/100 · SPD ${info.speed}`
  drawText(ctx, statText, cx, cy + 0.5, {
    size: 10.5,
    weight: 800,
    color: COLOR.muted,
    maxW: Math.max(40, rect.x + rect.width - cx - 10)
  })
}

/**
 * Draws the dashed connector arc + ghost/projected hero token directly over the top turn-order bar
 * when hovering Wait, Strike/Skill, or a board move/attack target.
 */
export function drawTurnTimelinePreviewOverlay(
  ctx: CanvasRenderingContext2D,
  barRect: LayoutRect,
  preview: TurnOrderActionPreview,
  opts: TurnTimelinePreviewOpts
) {
  if (opts.slotCount < 2) return
  const isBonus = preview.ctSaved > 0
  const accent = isBonus ? COLOR.ap : '#ff9a44'
  const glow = isBonus ? '#5ce1ffaa' : '#ff9a44aa'

  // Slot 0 is NOW; projectedIndex 0 = acts next (slot 1), etc.
  const rawTargetSlot = preview.projectedIndex >= 0 ? 1 + preview.projectedIndex : opts.slotCount - 1
  const clampedSlot = Math.max(1, Math.min(opts.slotCount - 1, rawTargetSlot))
  const overflowRight = preview.projectedIndex < 0 || rawTargetSlot >= opts.slotCount

  const slotCenterX = (idx: number) =>
    barRect.x + opts.padX + idx * (opts.tokenW + opts.gap) + opts.tokenW * 0.5

  const startX = slotCenterX(0)
  // If Wait shifted the hero ahead of another unit, place ghost right at the left edge of the shifted slot
  // so it visually inserts ahead of the unit it overtook; otherwise center on the landing slot.
  const shiftInsert = preview.slotsGained > 0 && !overflowRight
  const endX = overflowRight
    ? barRect.x + barRect.width - 14
    : shiftInsert
      ? barRect.x + opts.padX + clampedSlot * (opts.tokenW + opts.gap) - opts.gap * 0.5
      : slotCenterX(clampedSlot)

  const topY = barRect.y + 4
  const arcPeakY = Math.max(2, topY - 12)
  const pulse = 0.5 + 0.5 * Math.sin((opts.time ?? 0) * 6.5)

  ctx.save()

  // Dashed connector arc from NOW (slot 0) to projected landing spot
  ctx.save()
  ctx.shadowColor = glow
  ctx.shadowBlur = 8
  ctx.strokeStyle = accent
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  ctx.setLineDash([5, 4])
  ctx.beginPath()
  ctx.moveTo(startX, topY + 2)
  ctx.quadraticCurveTo((startX + endX) * 0.5, arcPeakY, endX, topY + 3)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  // Origin dot on NOW slot
  ctx.beginPath()
  ctx.arc(startX, topY + 2, 3.8, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.accentHi
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Vertical dashed insertion beam + ghost mini-portrait at projected landing position
  const ghostS = Math.min(26, Math.max(20, opts.tokenW * 0.48))
  const gx = Math.max(barRect.x + 4, Math.min(barRect.x + barRect.width - ghostS - 4, endX - ghostS * 0.5))
  const gy = barRect.y + (barRect.height - ghostS) * 0.5 - 3

  if (shiftInsert) {
    ctx.save()
    ctx.strokeStyle = accent
    ctx.lineWidth = 2.2
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    ctx.moveTo(endX, barRect.y + 5)
    ctx.lineTo(endX, barRect.y + barRect.height - 5)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()
  }

  // Downward caret above landing spot
  ctx.beginPath()
  ctx.moveTo(endX, topY + 8)
  ctx.lineTo(endX - 5, topY + 1)
  ctx.lineTo(endX + 5, topY + 1)
  ctx.closePath()
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.4
  ctx.stroke()

  // Ghost projected hero portrait marker
  ctx.save()
  ctx.globalAlpha = 0.88 + pulse * 0.12
  ctx.shadowColor = glow
  ctx.shadowBlur = 10
  drawPortraitTile(ctx, gx, gy, ghostS, opts.activePortrait, {
    ring: accent,
    ringW: 2.2,
    r: ghostS * 0.25,
    bg: '#234a7a'
  })
  ctx.restore()

  // Dashed outer ring around the ghost marker to unmistakably mark it as a projection
  ctx.save()
  ctx.setLineDash([3.5, 2.5])
  rr(ctx, gx - 2, gy - 2, ghostS + 4, ghostS + 4, ghostS * 0.28)
  ctx.strokeStyle = '#ffffffdd'
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.restore()

  ctx.restore()
}

/** Tactical CT Shift Preview summary pill shown beneath the top turn-order bar. */
export function drawTurnOrderPreviewBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  preview: TurnOrderActionPreview,
  waitComparison?: TurnOrderActionPreview | null
) {
  const isBonus = preview.ctSaved > 0
  const accent = isBonus ? COLOR.ap : '#ff9a44'
  drawSurface(ctx, rect, {
    r: rect.height / 2,
    lipH: 3,
    fill: isBonus ? '#1e3557' : '#3a293f',
    fillBot: isBonus ? '#12213b' : '#23172b',
    border: accent,
    glow: `${accent}55`
  })
  const cy = rect.y + (rect.height - 3) / 2
  let cx = rect.x + 10

  // Action chip: WAIT +40 CT / MOVE +20 CT / ACT +20 CT / FULL TURN
  const actionLabel = preview.actionKind === 'wait'
    ? (preview.ctSaved > 0 ? `WAIT +${preview.ctSaved} CT` : 'END TURN')
    : preview.actionKind === 'move_only'
      ? (preview.ctSaved > 0 ? `MOVE +${preview.ctSaved} CT` : 'MOVE')
      : preview.actionKind === 'act'
        ? (preview.ctSaved > 0 ? `ACT +${preview.ctSaved} CT` : 'ACT -100 CT')
        : 'MOVE+ACT -100 CT'

  const chipW = drawChip(ctx, cx, cy - 8.5, actionLabel, {
    h: 17,
    size: 9.5,
    bg: accent,
    border: COLOR.outline,
    color: COLOR.ink
  })
  cx += chipW + 8

  const nextRank = preview.projectedIndex >= 0 ? `#${preview.projectedIndex + 1}` : '#9+'
  const rankText = isBonus ? `NEXT ${nextRank}` : `${nextRank} AFTER ACT`
  const rankW = drawText(ctx, rankText, cx, cy + 0.5, {
    size: 11.5,
    weight: 900,
    color: '#ffffff',
    display: true,
    shadow: true
  })
  cx += rankW + 8

  const avail = rect.x + rect.width - cx - 10
  if (preview.slotsGained > 0 && avail >= 66) {
    const gainText = `▲ +${preview.slotsGained} SLOT${preview.slotsGained > 1 ? 'S' : ''}`
    const gw = drawChip(ctx, cx, cy - 8.5, gainText, {
      h: 17,
      size: 9.5,
      bg: '#133d2c',
      border: COLOR.good,
      color: COLOR.good
    })
    cx += gw + 6
    const rem = rect.x + rect.width - cx - 10
    if (preview.baselineIndex >= 0 && rem >= 60) {
      drawText(ctx, `vs #${preview.baselineIndex + 1} act`, cx, cy + 0.5, {
        size: 10,
        weight: 800,
        color: COLOR.muted,
        maxW: rem
      })
    }
  } else if (!isBonus && waitComparison && waitComparison.ctSaved > 0 && avail >= 72) {
    const waitRank = waitComparison.projectedIndex >= 0 ? `#${waitComparison.projectedIndex + 1}` : '#9+'
    const cmpText = waitComparison.slotsGained > 0
      ? `WAIT → ${waitRank} (▲${waitComparison.slotsGained})`
      : `WAIT +${waitComparison.ctSaved} CT → ${waitRank}`
    drawText(ctx, cmpText, cx, cy + 0.5, {
      size: 10,
      weight: 800,
      color: COLOR.ap,
      maxW: avail
    })
  } else if (avail >= 52) {
    drawText(ctx, `CT ${Math.round(preview.remainingCt)}/100`, cx, cy + 0.5, {
      size: 10,
      weight: 800,
      color: COLOR.muted,
      maxW: avail
    })
  }
}
