import type { LayoutRect } from 'ridgetop/ui'
import type { Rarity, SkillSpec, StatusKind, TacticCardSpec } from '../types.ts'
import type { DiscoveryTipSpec } from '../discovery-tips.ts'
import { RARITY_META } from '../data.ts'
import type { HeroPassiveSpec } from '../passives.ts'
import { COLOR, TYPE, RADIUS, nestedRadius, TIER_COLOR } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { drawFacetedGem, measureText, drawOverline, drawChip, fitWithin, drawSurface, drawText, rr, drawIcon, drawParagraph, drawWell, drawStars, drawCornerRibbon, drawPortraitTile } from './primitives.ts'
import { drawSkillIcon, drawTacticIllustration, drawEquipIcon } from './illustrations.ts'

// ===========================================================================
// Title Screen Logo & Plaque
// ===========================================================================

export function drawShardMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
  ctx.save()
  ctx.shadowColor = '#05081499'
  ctx.shadowBlur = 10
  ctx.shadowOffsetY = 3
  // Chunky dark-outlined 3D crown silhouette
  ctx.beginPath()
  ctx.moveTo(cx - s, cy + s * 0.48)
  ctx.lineTo(cx - s * 1.06, cy - s * 0.36)
  ctx.lineTo(cx - s * 0.46, cy + s * 0.04)
  ctx.lineTo(cx, cy - s * 0.84)
  ctx.lineTo(cx + s * 0.46, cy + s * 0.04)
  ctx.lineTo(cx + s * 1.06, cy - s * 0.36)
  ctx.lineTo(cx + s, cy + s * 0.48)
  ctx.closePath()
  const g = ctx.createLinearGradient(0, cy - s, 0, cy + s * 0.5)
  g.addColorStop(0, '#fff4b8')
  g.addColorStop(0.55, COLOR.accent)
  g.addColorStop(1, COLOR.accentLo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
  ctx.lineWidth = 2.6
  ctx.lineJoin = 'round'
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()
  // Glowing cyan crystal shard in center
  drawFacetedGem(ctx, cx, cy + s * 0.02, s * 0.36, '#9ef0ff', '#188ae0')
  ctx.restore()
}

export function drawLootRow(ctx: CanvasRenderingContext2D, rect: LayoutRect, items: readonly { icon: IconName; text: string; color?: string }[], align: 'left' | 'center' = 'left') {
  const h = Math.min(26, rect.height)
  const y = rect.y + (rect.height - h) / 2
  const labelW = measureText(ctx, 'SPOILS', TYPE.micro, 900, true) + 16
  const widths = items.map(it => measureText(ctx, it.text, Math.round(h * 0.46), 800, true) + h * 0.65 + 4 + h * 0.78)
  const total = labelW + widths.reduce((s, v) => s + v + 6, 0)
  let x = align === 'center' ? rect.x + Math.max(0, (rect.width - total) / 2) : rect.x
  drawOverline(ctx, 'Spoils', x, y + h / 2 + 0.5)
  x += labelW
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (x + Math.min(widths[i], 60) > rect.x + rect.width) break
    const w = drawChip(ctx, x, y, fitWithin(ctx, it.text, rect.x + rect.width - x - h * 1.4, Math.round(h * 0.46)), {
      icon: it.icon,
      h,
      color: it.color ?? COLOR.text,
      bg: '#1c2642',
      border: COLOR.outline
    })
    x += w + 6
  }
}

/**
 * Stylized RPG Unit Frame (inspired by classic angled armor-plate HP HUDs):
 * Chunky square portrait housing with glowing side accent tab, overlapping circular
 * Star-Tier badge, dynamic color-shifting segmented HP bar, shield/CT micro-bars,
 * and dark-outlined stat badges.
 */
export interface StatusBadgeSpec {
  readonly text: string
  readonly bg: string
  readonly color: string
}

export function statusChipStyle(status: StatusKind, prefix = ''): StatusBadgeSpec {
  if (status === 'taunt') return { text: `${prefix}TAUNT`, bg: '#8a241b', color: '#ffd4c2' }
  if (status === 'haste') return { text: `${prefix}HASTE`, bg: '#115e57', color: '#b8fff2' }
  if (status === 'poison') return { text: `${prefix}POISON`, bg: '#2d5414', color: '#d8ff9e' }
  if (status === 'burn') return { text: `${prefix}BURN`, bg: '#7a340e', color: '#ffd5a3' }
  if (status === 'slow') return { text: `${prefix}SLOW`, bg: '#184b6e', color: '#c2f0ff' }
  if (status === 'stun') return { text: `${prefix}STUN`, bg: '#6e540c', color: '#fff2a6' }
  return { text: `${prefix}BUFF`, bg: '#61450b', color: '#ffe899' }
}

export function drawHintPill(ctx: CanvasRenderingContext2D, rect: LayoutRect, text: string, accent: string) {
  drawSurface(ctx, rect, { r: rect.height / 2, lipH: 3, fill: '#2a385c', fillBot: '#1b2440' })
  const cy = rect.y + (rect.height - 3) / 2
  ctx.beginPath()
  ctx.arc(rect.x + 15, cy, 5, 0, Math.PI * 2)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.stroke()
  drawText(ctx, text, rect.x + 28, cy + 0.5, { size: 12, weight: 800, maxW: rect.width - 42, display: true, shadow: true })
}

export interface TutorialSpotlightBackdropOpts {
  readonly spotlight?: LayoutRect | null
  readonly cardRect?: LayoutRect | null
  readonly accentHex?: string
  readonly pulse?: number
}

function addRoundedRectSubpath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5))
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

/**
 * Full-screen dimmed tutorial backdrop with an optional glowing spotlight cutout
 * around the highlighted UI element or battlefield region.
 */
export function drawTutorialSpotlightBackdrop(
  ctx: CanvasRenderingContext2D,
  viewport: LayoutRect,
  opts: TutorialSpotlightBackdropOpts = {}
) {
  const { x: vx, y: vy, width: vw, height: vh } = viewport
  if (vw <= 0 || vh <= 0) return
  const accent = opts.accentHex || COLOR.accentHi
  const pulse = Math.max(0, Math.min(1, opts.pulse ?? 0.5))
  const spot = opts.spotlight

  ctx.save()
  if (spot && spot.width > 8 && spot.height > 8) {
    const pad = 6
    const sx = Math.max(vx + 2, spot.x - pad)
    const sy = Math.max(vy + 2, spot.y - pad)
    const sw = Math.min(vw - (sx - vx) - 2, spot.width + pad * 2)
    const sh = Math.min(vh - (sy - vy) - 2, spot.height + pad * 2)
    if (sw <= 4 || sh <= 4) {
      ctx.fillStyle = 'rgba(5, 8, 20, 0.72)'
      ctx.fillRect(vx, vy, vw, vh)
      ctx.restore()
      return
    }
    const sr = Math.min(RADIUS.lg, sw * 0.25, sh * 0.25)

    // Dim the entire screen except the spotlight cutout using evenodd winding
    ctx.beginPath()
    ctx.rect(vx, vy, vw, vh)
    addRoundedRectSubpath(ctx, sx, sy, sw, sh, sr)
    ctx.fillStyle = 'rgba(5, 8, 20, 0.76)'
    ctx.fill('evenodd')

    // Soft pulsing outer halo around the spotlight (smooth alpha ramp)
    const haloAlpha = Math.round(52 + pulse * 44).toString(16).padStart(2, '0')
    ctx.beginPath()
    addRoundedRectSubpath(ctx, sx - 1.5, sy - 1.5, sw + 3, sh + 3, sr + 2)
    ctx.strokeStyle = `${accent}${haloAlpha}`
    ctx.lineWidth = 5 + pulse * 3
    ctx.stroke()

    // Crisp inner highlight border
    ctx.beginPath()
    addRoundedRectSubpath(ctx, sx, sy, sw, sh, sr)
    ctx.strokeStyle = accent
    ctx.lineWidth = 2.2
    ctx.stroke()

    // Tactical corner brackets for clear visual focus
    const cornerLen = Math.max(8, Math.min(16, Math.min(sw, sh) * 0.22))
    const inset = 3
    ctx.strokeStyle = '#ffffffcc'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.beginPath()
    // Top-left
    ctx.moveTo(sx - inset, sy - inset + cornerLen)
    ctx.lineTo(sx - inset, sy - inset)
    ctx.lineTo(sx - inset + cornerLen, sy - inset)
    // Top-right
    ctx.moveTo(sx + sw + inset - cornerLen, sy - inset)
    ctx.lineTo(sx + sw + inset, sy - inset)
    ctx.lineTo(sx + sw + inset, sy - inset + cornerLen)
    // Bottom-left
    ctx.moveTo(sx - inset, sy + sh + inset - cornerLen)
    ctx.lineTo(sx - inset, sy + sh + inset)
    ctx.lineTo(sx - inset + cornerLen, sy + sh + inset)
    // Bottom-right
    ctx.moveTo(sx + sw + inset - cornerLen, sy + sh + inset)
    ctx.lineTo(sx + sw + inset, sy + sh + inset)
    ctx.lineTo(sx + sw + inset, sy + sh + inset - cornerLen)
    ctx.stroke()

    // Directional connector pointer from tutorial card to spotlight using exact ray-AABB exits
    const card = opts.cardRect
    if (card && card.width > 20 && card.height > 20) {
      const spotCx = sx + sw * 0.5
      const spotCy = sy + sh * 0.5
      const cardCx = card.x + card.width * 0.5
      const cardCy = card.y + card.height * 0.5
      const dx = spotCx - cardCx
      const dy = spotCy - cardCy
      const dist = Math.hypot(dx, dy)
      if (dist > 24) {
        const ux = dx / dist
        const uy = dy / dist
        const absUx = Math.max(1e-4, Math.abs(ux))
        const absUy = Math.max(1e-4, Math.abs(uy))
        const tCard = Math.min((card.width * 0.5 + 3) / absUx, (card.height * 0.5 + 3) / absUy)
        const tSpot = Math.min((sw * 0.5 + 8) / absUx, (sh * 0.5 + 8) / absUy)
        const cardAnchorX = cardCx + ux * tCard
        const cardAnchorY = cardCy + uy * tCard
        const targetX = spotCx - ux * tSpot
        const targetY = spotCy - uy * tSpot
        // Forward-projection guard: never draw if card overlaps spotlight
        const forwardDist = (targetX - cardAnchorX) * ux + (targetY - cardAnchorY) * uy
        if (forwardDist > 12) {
          const bounce = (pulse - 0.5) * 4
          const tipX = targetX + ux * bounce
          const tipY = targetY + uy * bounce
          ctx.strokeStyle = `${accent}cc`
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.moveTo(cardAnchorX, cardAnchorY)
          ctx.lineTo(tipX, tipY)
          ctx.stroke()

          // Arrowhead pointing at the spotlight
          const headLen = 8
          const angle = Math.atan2(tipY - cardAnchorY, tipX - cardAnchorX)
          ctx.fillStyle = accent
          ctx.beginPath()
          ctx.moveTo(tipX, tipY)
          ctx.lineTo(tipX - headLen * Math.cos(angle - 0.45), tipY - headLen * Math.sin(angle - 0.45))
          ctx.lineTo(tipX - headLen * Math.cos(angle + 0.45), tipY - headLen * Math.sin(angle + 0.45))
          ctx.closePath()
          ctx.fill()
        }
      }
    }
  } else {
    ctx.fillStyle = 'rgba(5, 8, 20, 0.72)'
    ctx.fillRect(vx, vy, vw, vh)
  }
  ctx.restore()
}

export interface DiscoveryTipCardOpts {
  readonly compact?: boolean
  readonly queuedCount?: number
  readonly isTouch?: boolean
  readonly stepIndex?: number
  readonly stepCount?: number
  readonly actionPrompt?: string
  /** Let the title wrap onto a second line instead of being ellipsized (for narrow cards). */
  readonly titleWrap?: boolean
}

/**
 * Guided Tutorial / Discovery Tip callout card.
 * Renders the outer 3D-beveled slate card, left accent bar, icon medallion, step progress dots,
 * title, wrapped body, optional action prompt strip, and optional hotkey pill while leaving the
 * bottom strip open for the interactive Skip All / Back / Next / Got it buttons.
 */
export function drawDiscoveryTipCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  tip: DiscoveryTipSpec,
  o: DiscoveryTipCardOpts = {}
) {
  const { x, y, width: w, height: h } = rect
  if (w < 40 || h < 40) return
  const compact = Boolean(o.compact)
  const accent = tip.accentHex || COLOR.accentHi
  const stepCount = o.stepCount && o.stepCount > 1 ? o.stepCount : 1
  const stepIndex = Math.max(0, Math.min(stepCount - 1, o.stepIndex ?? 0))
  const isMultiStep = stepCount > 1

  // Outer card plate with subtle glowing rim
  drawSurface(ctx, rect, {
    r: RADIUS.lg,
    lipH: 4,
    fill: '#233156',
    fillBot: '#141c34',
    lip: '#0d1324',
    rim: `${accent}aa`,
    glow: `${accent}44`
  })

  // Crisp glowing left category stripe
  const stripeW = 4
  ctx.save()
  rr(ctx, x + 5, y + 8, stripeW, Math.max(12, h - 20), 2)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.restore()

  // Icon medallion
  const iconSize = compact ? 26 : 30
  const iconX = x + 16
  const iconY = y + (compact ? 10 : 12)
  ctx.save()
  rr(ctx, iconX, iconY, iconSize, iconSize, RADIUS.sm)
  ctx.fillStyle = '#121a30'
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.restore()
  drawIcon(ctx, tip.icon, iconX + iconSize / 2, iconY + iconSize / 2, compact ? 15 : 17, accent)

  // Step progress dots in top-right when multi-step
  let topRightReserve = 12
  if (isMultiStep) {
    const dotH = 5
    const activeW = 14
    const dotW = 5
    const dotGap = 4
    const totalDotsW = (stepCount - 1) * dotW + activeW + (stepCount - 1) * dotGap
    let dx = x + w - 12 - totalDotsW
    const dy = iconY + 3
    ctx.save()
    for (let i = 0; i < stepCount; i++) {
      const cw = i === stepIndex ? activeW : dotW
      rr(ctx, dx, dy, cw, dotH, 2.5)
      ctx.fillStyle = i === stepIndex ? accent : i < stepIndex ? `${accent}99` : '#384b78'
      ctx.fill()
      dx += cw + dotGap
    }
    ctx.restore()
    topRightReserve = totalDotsW + 20
  }

  // Optional compact hotkey chip in top-right corner when single-step and space allows
  const showHotkeyChip = Boolean(tip.hotkeyHint && !isMultiStep && !compact && !o.isTouch && w >= 280)
  if (showHotkeyChip && tip.hotkeyHint) {
    topRightReserve = Math.max(topRightReserve, Math.min(130, tip.hotkeyHint.length * 6.2 + 22))
  }

  // Header kicker + Title
  const textX = iconX + iconSize + 10
  const kickerW = Math.max(40, w - (textX - x) - topRightReserve)
  const textW = Math.max(40, w - (textX - x) - 12)
  const categoryLabel = tip.category.toUpperCase()
  const kicker = isMultiStep
    ? `GUIDE · STEP ${stepIndex + 1} / ${stepCount}`
    : o.queuedCount && o.queuedCount > 0
      ? `GUIDE · ${categoryLabel} (+${o.queuedCount})`
      : `GUIDE · ${categoryLabel}`

  drawOverline(ctx, kicker, textX, iconY + 6, kickerW, accent)

  // A narrow card (beside the arena board) wraps the title onto a second line rather than cutting it.
  const titleSize = compact ? 12.5 : 14
  const titleY = iconY + (compact ? 20 : 22)
  const titleLineH = Math.round(titleSize * 1.3)
  const titleLines: string[] = []
  if (o.titleWrap) {
    let line = ''
    for (const word of tip.title.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (!line || measureText(ctx, next, titleSize, 900, true) <= textW) line = next
      else {
        titleLines.push(line)
        line = word
      }
    }
    titleLines.push(line)
  } else {
    titleLines.push(tip.title)
  }
  const shownTitleLines = titleLines.slice(0, o.titleWrap ? 2 : 1)
  shownTitleLines.forEach((line, i) => {
    drawText(ctx, line, textX, titleY + i * titleLineH, {
      size: titleSize,
      weight: 900,
      color: COLOR.text,
      maxW: textW,
      display: true,
      shadow: true
    })
  })
  const titleExtra = (shownTitleLines.length - 1) * titleLineH

  if (showHotkeyChip && tip.hotkeyHint) {
    drawChip(ctx, x + w - 10, iconY - 1, tip.hotkeyHint, {
      h: 16,
      size: 9,
      color: '#dce8ff',
      bg: '#141d36',
      border: '#3a4e7c',
      align: 'right'
    })
  }

  // Body paragraph positioned above optional action prompt & bottom action row
  const bodyY = iconY + iconSize + (compact ? 6 : 8) + titleExtra
  const footerReserve = o.isTouch ? 56 : compact ? 48 : 44
  const promptH = o.actionPrompt ? (compact ? 22 : 24) : 0
  const promptGap = o.actionPrompt ? 6 : 0
  const bodyH = Math.max(24, h - (bodyY - y) - footerReserve - promptH - promptGap)
  drawParagraph(ctx, tip.body, x + 16, bodyY, Math.max(40, w - 28), bodyH, {
    size: compact ? 11 : 12,
    weight: 650,
    color: '#d8e4ff',
    lineHeight: compact ? 14.5 : 16,
    shadow: true
  })

  // Optional highlighted action prompt strip
  if (o.actionPrompt) {
    const py = y + h - footerReserve - promptH - 2
    const px = x + 14
    const pw = Math.max(40, w - 28)
    ctx.save()
    rr(ctx, px, py, pw, promptH, RADIUS.sm)
    ctx.fillStyle = '#0f1830'
    ctx.fill()
    ctx.strokeStyle = `${accent}66`
    ctx.lineWidth = 1.2
    ctx.stroke()
    rr(ctx, px + 3, py + 4, 3, promptH - 8, 1.5)
    ctx.fillStyle = accent
    ctx.fill()
    ctx.restore()
    drawText(ctx, o.actionPrompt, px + 11, py + promptH * 0.5 + 0.5, {
      size: compact ? 10 : 10.5,
      weight: 800,
      color: '#f2f6ff',
      maxW: pw - 18,
      shadow: true
    })
  }

  // Subtle horizontal divider above the interactive footer buttons
  const divY = y + h - footerReserve + 1
  if (divY > bodyY + 10) {
    ctx.save()
    ctx.strokeStyle = '#33467066'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x + 14, divY)
    ctx.lineTo(x + w - 14, divY)
    ctx.stroke()
    ctx.restore()
  }
}

export function drawEmptyNote(ctx: CanvasRenderingContext2D, rect: LayoutRect, text: string, accent?: string) {
  drawWell(ctx, rect, nestedRadius(RADIUS.xl, 10))
  drawParagraph(ctx, text, rect.x + 12, rect.y + 6, rect.width - 24, rect.height - 12, {
    size: 12,
    weight: 700,
    color: accent ? '#ffc9cf' : COLOR.muted,
    align: 'center',
    valign: 'middle'
  })
}

export interface StatStripItem {
  readonly icon: IconName
  readonly label: string
  readonly value: string
  readonly color: string
  /** Optional live Armory hover stat delta (positive = upgrade, negative = downgrade). */
  readonly delta?: number
  /** Optional formatted delta badge (e.g. "▲+5", "▼-2", "▲+8%"). */
  readonly deltaText?: string
}

export function drawStatStrip(ctx: CanvasRenderingContext2D, rect: LayoutRect, stats: readonly StatStripItem[]) {
  const { x, y, width: w, height: h } = rect
  if (stats.length === 0) return
  const gap = stats.length >= 7 ? 5 : 6
  const cw = (w - gap * (stats.length - 1)) / stats.length
  const showLabel = cw >= 58
  stats.forEach((s, i) => {
    const cx = x + i * (cw + gap)
    const delta = s.delta ?? 0
    const hasDelta = delta !== 0
    const deltaColor = delta > 0 ? '#52f598' : '#ff6b7a'
    const deltaText = hasDelta
      ? (s.deltaText ?? (delta > 0 ? `▲+${delta}` : `▼${delta}`))
      : ''

    rr(ctx, cx, y, cw, h, RADIUS.sm)
    ctx.fillStyle = hasDelta ? (delta > 0 ? '#163528' : '#3a1824') : '#1f2b4a'
    ctx.fill()
    ctx.strokeStyle = hasDelta ? (delta > 0 ? COLOR.good : COLOR.danger) : COLOR.outline
    ctx.lineWidth = hasDelta ? 2 : 1.8
    ctx.stroke()

    if (showLabel) {
      drawIcon(ctx, s.icon, cx + 12, y + h / 2, 12.5, hasDelta ? deltaColor : s.color)
      const valX = cx + 23
      const rightX = cx + cw - 5
      if (hasDelta) {
        if (cw >= 82) {
          drawText(ctx, s.value, valX, y + h / 2 - (h >= 30 ? 5.5 : 0) + 0.5, {
            size: 12.5, weight: 900, maxW: Math.max(18, cw * 0.36), display: true, shadow: true
          })
          drawText(ctx, deltaText, rightX, y + h / 2 - (h >= 30 ? 5.5 : 0) + 0.5, {
            size: 10.5, weight: 900, color: deltaColor, align: 'right', maxW: Math.max(24, cw - 46), display: true, shadow: true
          })
          if (h >= 30) {
            drawText(ctx, s.label, valX, y + h / 2 + 8, {
              size: 8.5, weight: 800, color: COLOR.muted, upper: true, spacing: 0.6, maxW: cw - 28, display: true
            })
          }
        } else {
          drawText(ctx, s.value, valX, y + h * 0.32, {
            size: 11.5, weight: 900, maxW: cw - 26, display: true, shadow: true
          })
          drawText(ctx, deltaText, valX, y + h * 0.72, {
            size: 9.5, weight: 900, color: deltaColor, maxW: cw - 26, display: true, shadow: true
          })
        }
      } else {
        drawText(ctx, s.value, valX, y + h / 2 - (h >= 34 ? 6 : 0) + 0.5, { size: 13, weight: 900, maxW: cw - 28, display: true, shadow: true })
        if (h >= 34) drawText(ctx, s.label, valX, y + h / 2 + 8.5, { size: 8.5, weight: 800, color: COLOR.muted, upper: true, spacing: 0.6, maxW: cw - 28, display: true })
      }
    } else if (hasDelta) {
      drawText(ctx, s.value, cx + cw / 2, y + h * 0.30, { size: 10.5, weight: 900, align: 'center', maxW: cw - 4, display: true })
      drawText(ctx, deltaText, cx + cw / 2, y + h * 0.73, { size: 9, weight: 900, color: deltaColor, align: 'center', maxW: cw - 4, display: true, shadow: true })
    } else {
      drawIcon(ctx, s.icon, cx + cw / 2, y + h * 0.32, 11, s.color)
      drawText(ctx, s.value, cx + cw / 2, y + h * 0.72, { size: 11, weight: 900, align: 'center', maxW: cw - 4, display: true })
    }
  })
}

export function drawSkillRow(ctx: CanvasRenderingContext2D, rect: LayoutRect, o: { tier: 1 | 2 | 3 | 4; name: string; desc: string; unlocked: boolean; vfx: SkillSpec['vfx']; skillId: string }) {
  const { x, y, width: w, height: h } = rect
  const color = TIER_COLOR[o.tier]
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 2,
    fill: o.unlocked ? '#334675' : '#202a45',
    fillBot: o.unlocked ? '#223054' : '#161e33',
    rim: o.unlocked ? color + '88' : '#ffffff14',
    shadow: false
  })
  const faceH = h - 2
  const is = faceH - 10
  const icx = x + 6 + is / 2
  const icy = y + faceH / 2
  ctx.beginPath()
  ctx.arc(icx, icy, is / 2, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = o.unlocked ? color : COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  if (o.unlocked) drawSkillIcon(ctx, o.vfx, o.skillId, icx, icy, is * 0.34)
  else drawIcon(ctx, 'lock', icx, icy, is * 0.44, COLOR.faint)

  const tx = x + is + 14
  const sw = o.tier >= 4 ? 46 : 38
  const twoLine = faceH >= 38
  drawText(ctx, o.name, tx, icy - (twoLine ? 8 : 0), {
    size: 12,
    weight: 900,
    color: o.unlocked ? '#ffffff' : COLOR.muted,
    maxW: twoLine ? w - is - 24 - sw : 130,
    display: true,
    shadow: o.unlocked
  })
  if (twoLine) {
    drawText(ctx, o.desc, tx, icy + 8.5, { size: 10.5, weight: 600, color: o.unlocked ? '#d0dbf5' : COLOR.faint, maxW: w - is - 24 })
  } else {
    const nw = Math.min(130, measureText(ctx, o.name, 12, 900, true))
    drawText(ctx, o.desc, tx + nw + 8, icy + 0.5, { size: 10.5, weight: 600, color: o.unlocked ? '#d0dbf5' : COLOR.faint, maxW: x + w - (tx + nw + 8) - sw - 6 })
  }
  drawStars(ctx, x + w - 8, twoLine ? y + 12 : icy, o.tier, o.tier, 8.5, 'right', o.unlocked ? color : '#55658a')
}

/** Innate Hero Passive banner for Camp Hero Inspector. */
export function drawPassiveBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  passive: HeroPassiveSpec,
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 2,
    fill: '#2b3d66',
    fillBot: '#1b2644',
    rim: passive.accentHex + 'aa',
    shadow: false
  })
  const faceH = Math.max(8, h - 2)
  // Colored left accent strip
  rr(ctx, x + 2, y + 4, 4, Math.max(6, faceH - 8), 2)
  ctx.fillStyle = passive.accentHex
  ctx.fill()

  const twoLine = !compact && faceH >= 34
  const tx = x + 12
  if (twoLine) {
    const chipW = drawChip(ctx, tx, y + 4, 'INNATE', {
      h: 15,
      size: 8,
      color: COLOR.accentText,
      bg: passive.accentHex,
      border: COLOR.outline
    })
    drawText(ctx, passive.name, tx + chipW + 6, y + 12, {
      size: 11.5,
      weight: 900,
      color: '#ffffff',
      maxW: Math.max(30, w - chipW - 24),
      display: true,
      shadow: true
    })
    drawText(ctx, passive.desc, tx, y + 28, {
      size: 10,
      weight: 600,
      color: '#d4e2ff',
      maxW: Math.max(30, w - 18)
    })
  } else {
    const chipW = drawChip(ctx, tx, y + (faceH - 15) / 2, 'INNATE', {
      h: 15,
      size: 8,
      color: COLOR.accentText,
      bg: passive.accentHex,
      border: COLOR.outline
    })
    const label = `${passive.name} · ${passive.shortLabel}`
    drawText(ctx, label, tx + chipW + 6, y + faceH / 2 + 0.5, {
      size: 10.5,
      weight: 800,
      color: '#e8f0ff',
      maxW: Math.max(30, w - chipW - 22),
      display: true
    })
  }
}

/** Collectible Game Reveal Card with diagonal rarity ribbon & vibrant name plaque. */
export function drawRevealCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    rarity: Rarity
    kind: 'hero' | 'weapon' | 'armor' | 'relic' | 'tactic'
    refId: string
    name: string
    detail: string
    value: number
    isNew: boolean
    stars?: number
    convertedShards?: number
    pityTriggered?: 'epic' | 'legendary'
    portrait?: CanvasImageSource
    tacticSpec?: TacticCardSpec
    equipAccent?: string
  }
) {
  const meta = RARITY_META[o.rarity]
  const { x, y, width: w, height: h } = rect
  const r = RADIUS.lg
  const shiny = o.rarity === 'legendary' || o.rarity === 'epic'

  ctx.save()
  ctx.save()
  ctx.shadowColor = shiny ? meta.hex : '#05081499'
  ctx.shadowBlur = shiny ? 20 : 10
  ctx.shadowOffsetY = 5
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = COLOR.outline
  ctx.fill()
  ctx.restore()

  // Metallic rarity frame
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = meta.hex
  ctx.fill()

  const inset = 3.5
  const artH = Math.round(h * 0.52)
  ctx.save()
  rr(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(3, r - 2))
  ctx.clip()
  if (o.kind === 'tactic' && o.tacticSpec) {
    drawTacticIllustration(ctx, o.tacticSpec.id, x + inset, y + inset, w - inset * 2, artH)
  } else {
    const bg = ctx.createRadialGradient(x + w / 2, y + artH * 0.45, 6, x + w / 2, y + artH / 2, w * 0.72)
    bg.addColorStop(0, meta.hex)
    bg.addColorStop(1, '#1a2542')
    ctx.fillStyle = bg
    ctx.fillRect(x + inset, y + inset, w - inset * 2, artH)
    if (o.kind === 'hero' && o.portrait) {
      const s = Math.min(w * 0.84, artH * 0.96)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(o.portrait, x + (w - s) / 2, y + inset + artH - s, s, s)
    } else if (o.kind !== 'hero' && o.kind !== 'tactic') {
      drawEquipIcon(ctx, o.kind, o.refId, o.equipAccent ?? meta.hex, x + w / 2, y + inset + artH * 0.5, Math.min(w, artH) * 0.34)
    }
    if (o.kind === 'hero' && o.stars && o.stars >= 2) {
      const starLabel = o.stars >= 3 ? `${'★'.repeat(o.stars)} BRANCH` : `${'★'.repeat(o.stars)}`
      drawChip(ctx, x + w - inset - 4, y + inset + 4, starLabel, {
        h: 15,
        size: 8,
        color: COLOR.accentText,
        bg: o.stars >= 3 ? '#ff9d3b' : COLOR.accentHi,
        border: COLOR.outline,
        align: 'right'
      })
    }
  }
  // Lower card info tray
  ctx.fillStyle = '#1b2542'
  ctx.fillRect(x + inset, y + inset + artH, w - inset * 2, h - artH)
  ctx.restore()

  // Vibrant colored name ribbon across center seam
  const bannerY = y + inset + artH - 10
  rr(ctx, x + 10, bannerY, w - 20, 22, 8)
  ctx.fillStyle = meta.hex
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  drawText(ctx, o.name, x + w / 2, bannerY + 11.5, {
    size: 12.5,
    weight: 900,
    color: '#ffffff',
    align: 'center',
    maxW: w - 28,
    display: true,
    stroke: true,
    strokeWidth: 2.4
  })

  const kindLabel = o.kind === 'hero' ? 'Hero' : o.kind === 'tactic' ? 'Tactic' : o.kind[0].toUpperCase() + o.kind.slice(1)
  drawText(ctx, `${meta.label} ${kindLabel}`, x + w / 2, bannerY + 30, { size: 9, weight: 900, color: meta.hex, align: 'center', upper: true, spacing: 0.8, maxW: w - 14, display: true })
  drawParagraph(ctx, o.detail, x + 10, bannerY + 36, w - 20, y + h - bannerY - 58, {
    size: 10,
    weight: o.convertedShards ? 900 : 700,
    color: o.convertedShards ? '#9ceeff' : '#d8e3ff',
    align: 'center',
    lineHeight: 12.5
  })

  // Bottom value / shard conversion badge
  if (o.convertedShards && o.convertedShards > 0) {
    drawChip(ctx, x + w / 2, y + h - 22, `+${o.convertedShards} SHARDS`, {
      icon: 'gem', h: 18, size: 9.5, color: '#9ceeff', bg: '#152b4a', border: COLOR.outline, align: 'center'
    })
  } else {
    drawChip(ctx, x + w / 2, y + h - 22, `${o.value}g`, { icon: 'coin', h: 18, size: 10, color: COLOR.accentHi, bg: COLOR.wellDeep, border: COLOR.outline, align: 'center' })
  }

  drawCornerRibbon(ctx, x, y, w, h, r, meta.hex, 22)
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.4
  ctx.stroke()

  let badgeY = y + 8
  if (o.convertedShards && o.convertedShards > 0) {
    drawChip(ctx, x + 8, badgeY, 'MAX ★', { h: 18, size: 9, color: '#072236', bg: '#7ae7ff', border: COLOR.outline })
    badgeY += 20
  } else if (o.isNew) {
    drawChip(ctx, x + 8, badgeY, 'NEW', { h: 18, size: 9.5, color: COLOR.accentText, bg: COLOR.accentHi, border: COLOR.outline })
    badgeY += 20
  }
  if (o.pityTriggered) {
    const pityColor = o.pityTriggered === 'legendary' ? '#ffcb57' : '#d79eff'
    drawChip(ctx, x + 8, badgeY, 'PITY', {
      h: 17, size: 8.5, color: o.pityTriggered === 'legendary' ? COLOR.accentText : '#1e0b36', bg: pityColor, border: COLOR.outline
    })
  }
  ctx.restore()
}

// ===========================================================================
// Results & Pause Modals
// ===========================================================================

export function drawResultHeadline(ctx: CanvasRenderingContext2D, rect: LayoutRect, title: string, sub: string, won: boolean) {
  const cx = rect.x + rect.width / 2
  const color = won ? COLOR.accent : COLOR.enemy
  const compact = rect.height <= 48
  const chipH = compact ? 16 : 19
  const chipY = rect.y + (compact ? 1 : 2)
  drawChip(ctx, cx, chipY, sub.toUpperCase(), {
    h: chipH,
    size: compact ? 8.5 : 9.5,
    color: won ? COLOR.accentText : '#ffffff',
    bg: color,
    border: COLOR.outline,
    align: 'center'
  })
  const titleTop = chipY + chipH + (compact ? 3 : 5)
  const availH = Math.max(14, rect.y + rect.height - titleTop - 1)
  const size = Math.min(32, availH * 0.86, rect.width / Math.max(6, title.length * 0.62))
  const ty = titleTop + availH * 0.5
  drawText(ctx, title, cx, ty, {
    size,
    weight: 900,
    color: won ? COLOR.accentHi : '#ff9ca6',
    align: 'center',
    display: true,
    maxW: rect.width,
    stroke: true,
    strokeWidth: compact ? 3.5 : 4.5
  })
}

export function drawRewardRow(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: { icon?: IconName; portrait?: CanvasImageSource; title: string; detail: string; color: string; badge?: string }
) {
  const { x, y, width: w, height: h } = rect
  drawSurface(ctx, rect, { r: RADIUS.md, lipH: 3, fill: '#2c3b63', fillBot: '#1d2745', shadow: false })
  const faceH = h - 3
  const compact = faceH <= 35
  const is = Math.max(18, faceH - (compact ? 8 : 10))
  const iconY = y + Math.round((faceH - is) / 2)
  if (o.portrait) {
    drawPortraitTile(ctx, x + 6, iconY, is, o.portrait, { ring: o.color, ringW: 2 })
  } else {
    rr(ctx, x + 6, iconY, is, is, RADIUS.sm)
    ctx.fillStyle = COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = o.color
    ctx.lineWidth = 2
    ctx.stroke()
    if (o.icon) drawIcon(ctx, o.icon, x + 6 + is / 2, iconY + is / 2, is * 0.52, o.color)
  }
  const tx = x + is + (compact ? 12 : 16)
  const badgeFontSize = compact ? 8 : 9
  const badgeH = compact ? 15 : 17
  const badgeW = o.badge ? measureText(ctx, o.badge, badgeFontSize, 800, true) + (compact ? 16 : 20) : 0
  const titleOffset = compact ? 6.5 : 8
  const detailOffset = compact ? 7.5 : 8.5
  drawText(ctx, o.title, tx, y + faceH / 2 - titleOffset, {
    size: compact ? 11.5 : 13,
    weight: 900,
    color: o.color,
    maxW: Math.max(40, w - (tx - x) - 10 - badgeW),
    display: true,
    shadow: true
  })
  drawText(ctx, o.detail, tx, y + faceH / 2 + detailOffset, {
    size: compact ? 10 : 11,
    weight: 600,
    color: '#d0dcf5',
    maxW: Math.max(40, w - (tx - x) - 10)
  })
  if (o.badge) {
    const badgeY = Math.max(y + 3, y + faceH / 2 - (compact ? badgeH / 2 + 5 : 17))
    drawChip(ctx, x + w - 8, badgeY, o.badge, {
      h: badgeH,
      size: badgeFontSize,
      color: COLOR.accentText,
      bg: COLOR.accent,
      border: COLOR.outline,
      align: 'right'
    })
  }
}
