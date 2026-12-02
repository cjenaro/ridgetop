import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import { ENDLESS_BLESSING_RARITY_META } from '../endless-roguelite.ts'
import type { EndlessBlessingSpec } from '../endless-roguelite.ts'
import { COLOR, TYPE, RADIUS } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { font, setSpacing, drawSurface, drawText, drawSheet, measureText, drawKeycap, drawChip, drawPortraitTile, drawIcon, rr, drawFocusRing, drawParagraph } from './primitives.ts'
import { drawShardMark } from './shared-widgets.ts'

export function drawTitleLogo(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  const { x, y, width: w, height: h } = rect
  const cx = x + w / 2

  const markS = Math.min(24, h * 0.19)
  drawShardMark(ctx, cx, y + markS + 4, markS)

  let size = Math.min(62, w / 6.6, h * 0.44)
  ctx.save()
  ctx.font = font(size, 900, true)
  setSpacing(ctx, size * 0.04)
  const measuredTitleW = ctx.measureText('CROWNSHARD').width + Math.max(7, size * 0.16)
  const maxTitleW = Math.max(120, w - 28)
  if (measuredTitleW > maxTitleW) {
    size = Math.max(24, size * (maxTitleW / measuredTitleW))
    ctx.font = font(size, 900, true)
    setSpacing(ctx, size * 0.04)
  }
  const wy = y + markS * 2 + 12 + size * 0.46
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  // 3D extruded dark-bronze depth layer
  ctx.lineWidth = Math.max(7, size * 0.16)
  ctx.strokeStyle = COLOR.outline
  ctx.strokeText('CROWNSHARD', cx, wy + 5)
  ctx.fillStyle = COLOR.accentLip
  ctx.fillText('CROWNSHARD', cx, wy + 4)

  // Primary bold ink outline + gold-cream vertical gradient
  ctx.lineWidth = Math.max(6, size * 0.14)
  ctx.strokeStyle = COLOR.outline
  ctx.strokeText('CROWNSHARD', cx, wy)
  const g = ctx.createLinearGradient(0, wy - size * 0.48, 0, wy + size * 0.48)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(0.45, '#fff0b3')
  g.addColorStop(1, '#f5a11b')
  ctx.fillStyle = g
  ctx.fillText('CROWNSHARD', cx, wy)
  setSpacing(ctx, 0)
  ctx.restore()

  // Stylized angled game subtitle ribbon plaque
  const sub = 'TACTICS  •  CARDS  •  HEROES'
  const subSpacing = w < 380 ? 1 : 2
  const subSize = Math.max(9.5, Math.round(size * 0.2))
  ctx.font = font(subSize, 900, true)
  setSpacing(ctx, subSpacing)
  const subMeasuredW = ctx.measureText(sub).width
  setSpacing(ctx, 0)
  const rw = Math.min(w - 16, Math.ceil(subMeasuredW) + 36)
  const rh = 22
  const ry = wy + size * 0.56
  drawSurface(ctx, { x: cx - rw / 2, y: ry, width: rw, height: rh }, {
    r: rh / 2,
    fill: '#2c3c66',
    fillBot: '#1b2645',
    lipH: 2,
    shadow: true
  })
  drawText(ctx, sub, cx, ry + rh / 2, {
    size: subSize,
    weight: 900,
    color: COLOR.accentHi,
    align: 'center',
    spacing: subSpacing,
    maxW: rw - 20,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
}

export function drawTitleCard(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  drawSheet(ctx, rect)
}

/** Row of tactile keycap + label hints. */
export function drawControlHints(ctx: CanvasRenderingContext2D, rect: LayoutRect, items: readonly (readonly [string, string])[]) {
  const size = 18
  const parts = items.map(([k, label]) => ({ k, label, w: Math.max(size, measureText(ctx, k, 10, 900, true) + 10) + 6 + measureText(ctx, label, 11, 700) }))
  const gap = 14
  let shown = parts
  while (shown.length > 1 && shown.reduce((s, p) => s + p.w, 0) + gap * (shown.length - 1) > rect.width) shown = shown.slice(0, -1)
  const total = shown.reduce((s, p) => s + p.w, 0) + gap * (shown.length - 1)
  let cx = rect.x + (rect.width - total) / 2
  const cy = rect.y + rect.height / 2
  for (const p of shown) {
    const kw = drawKeycap(ctx, cx, cy - size / 2, p.k, size)
    drawText(ctx, p.label, cx + kw + 6, cy + 0.5, { size: 11, weight: 700, color: COLOR.muted, shadow: true })
    cx += p.w + gap
  }
}

// ===========================================================================
// Story Briefing (Cinematic Letterbox + Stylized Dialogue Frame)
// ===========================================================================

export function drawLetterbox(ctx: CanvasRenderingContext2D, rect: LayoutRect, topH: number, bottomH: number) {
  const { x, y, width: w, height: h } = rect
  ctx.fillStyle = 'rgba(7, 10, 20, 0.16)'
  ctx.fillRect(x, y, w, h)
  const t = ctx.createLinearGradient(0, y, 0, y + topH)
  t.addColorStop(0, 'rgba(9, 13, 26, 0.94)')
  t.addColorStop(0.72, 'rgba(9, 13, 26, 0.78)')
  t.addColorStop(1, 'rgba(9, 13, 26, 0)')
  ctx.fillStyle = t
  ctx.fillRect(x, y, w, topH)
  const by = y + h - bottomH
  const b = ctx.createLinearGradient(0, by, 0, y + h)
  b.addColorStop(0, 'rgba(9, 13, 26, 0)')
  b.addColorStop(Math.min(0.32, 60 / Math.max(1, bottomH)), 'rgba(9, 13, 26, 0.80)')
  b.addColorStop(1, 'rgba(9, 13, 26, 0.96)')
  ctx.fillStyle = b
  ctx.fillRect(x, by, w, bottomH)
}

export function drawStoryHeading(ctx: CanvasRenderingContext2D, rect: LayoutRect, kicker: string, title: string) {
  const cx = rect.x + rect.width / 2
  const size = Math.min(TYPE.h2 + 4, Math.max(18, rect.width / 20))
  // Subtitle ribbon badge
  drawChip(ctx, cx, rect.y + 1, kicker.toUpperCase(), {
    h: 19,
    size: 10,
    color: COLOR.accentHi,
    bg: '#243154',
    border: COLOR.outline,
    align: 'center'
  })
  drawText(ctx, title, cx, rect.y + 24 + size * 0.62, {
    size,
    weight: 900,
    align: 'center',
    display: true,
    maxW: rect.width,
    stroke: true,
    strokeWidth: 4
  })
}

export function drawSpeakerPortrait(ctx: CanvasRenderingContext2D, rect: LayoutRect, portrait: CanvasImageSource | undefined) {
  const s = Math.min(rect.width, rect.height)
  const x = rect.x + (rect.width - s) / 2
  const y = rect.y + (rect.height - s) / 2
  drawPortraitTile(ctx, x, y, s, portrait, { ring: COLOR.accent, ringW: 3, r: s * 0.2, bg: '#486094' })
}

/** Tactile 3D game ON/OFF toggle plate (replaces web iOS toggle switch!). */
export function drawSettingRow(ctx: CanvasRenderingContext2D, rect: LayoutRect, label: string, icon: IconName, on: boolean, st: CanvasWidgetDrawState) {
  const { x, width: w, height: h } = rect
  const y = rect.y + (st.pressed ? 2 : 0)
  const drawH = h - (st.pressed ? 2 : 0)
  const hot = st.hovered || st.focused

  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r: RADIUS.md,
    lipH: st.pressed ? 1 : 3,
    fill: hot ? '#3d5180' : '#2d3c63',
    fillBot: '#1f2a47',
    shadow: false
  })
  const cy = y + (drawH - (st.pressed ? 1 : 3)) / 2
  drawIcon(ctx, icon, x + 22, cy, 16, on ? COLOR.accentHi : COLOR.muted)
  drawText(ctx, label, x + 42, cy + 0.5, { size: 13, weight: 800, maxW: w - 118, display: true, shadow: true })

  // Chunky tactile ON / OFF pill switch
  const sw = 54
  const sh = 24
  const sx = x + w - sw - 10
  const sy = cy - sh / 2
  rr(ctx, sx, sy, sw, sh, 8)
  ctx.fillStyle = on ? COLOR.goodLip : '#12182b'
  ctx.fill()
  rr(ctx, sx + 1, sy + 1, sw - 2, sh - 3, 7)
  const sg = ctx.createLinearGradient(0, sy, 0, sy + sh)
  sg.addColorStop(0, on ? COLOR.good : '#435582')
  sg.addColorStop(1, on ? COLOR.goodLo : '#293554')
  ctx.fillStyle = sg
  ctx.fill()
  rr(ctx, sx + 1, sy + 1, sw - 2, sh - 2, 7.5)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  drawText(ctx, on ? 'ON' : 'OFF', sx + sw / 2, sy + (sh - 2) / 2 + 0.5, {
    size: 10.5,
    weight: 900,
    color: on ? '#ffffff' : COLOR.muted,
    align: 'center',
    display: true,
    stroke: on ? '#07381c' : false
  })
  if (st.focused) drawFocusRing(ctx, x, y, w, drawH, RADIUS.md)
}

/**
 * Sleek Roguelite Endless Blessing Draft Card (1-of-3 Victory Draft Modal).
 * Features rarity glow aura, icon medallion, rarity pill, title, and concise effect description.
 */
export function drawEndlessBlessingCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  spec: EndlessBlessingSpec,
  st: CanvasWidgetDrawState,
  compact = false
) {
  const rarity = ENDLESS_BLESSING_RARITY_META[spec.rarity]
  const hovered = st.hovered || st.focused
  const pressed = st.pressed
  const liftY = pressed ? 2 : hovered ? -2 : 0
  const cardRect: LayoutRect = {
    x: rect.x,
    y: rect.y + liftY,
    width: rect.width,
    height: rect.height
  }

  ctx.save()
  if (hovered || spec.rarity === 'epic' || spec.rarity === 'legendary') {
    ctx.shadowColor = rarity.glowHex
    ctx.shadowBlur = hovered ? 18 : spec.rarity === 'legendary' ? 12 : 7
  }
  drawSurface(ctx, cardRect, {
    r: RADIUS.md,
    lipH: 4,
    fill: hovered ? '#273558' : rarity.bgHex,
    fillBot: '#12192d',
    border: hovered ? '#ffffff' : rarity.hex
  })
  ctx.shadowBlur = 0

  const { x, y, width: w, height: h } = cardRect
  const innerH = h - 4

  // Subtle top rarity sheen bar
  rr(ctx, x + 3, y + 3, w - 6, compact ? 16 : 20, RADIUS.sm)
  const bandGrad = ctx.createLinearGradient(x, y, x + w, y)
  bandGrad.addColorStop(0, `${rarity.hex}36`)
  bandGrad.addColorStop(0.5, `${rarity.hex}18`)
  bandGrad.addColorStop(1, `${rarity.hex}36`)
  ctx.fillStyle = bandGrad
  ctx.fill()

  // Rarity chip centered at top
  const chipH = compact ? 13 : 15
  const chipW = Math.round(measureText(ctx, rarity.label, compact ? 7.5 : 8.2, 900, true) + 12)
  drawChip(ctx, x + (w - chipW) * 0.5, y + (compact ? 5 : 6), rarity.label, {
    h: chipH,
    size: compact ? 7.5 : 8.2,
    color: rarity.hex,
    bg: '#0f1629',
    border: rarity.hex
  })

  // Circular icon medallion
  const iconR = compact ? 13 : 16
  const iconCy = y + (compact ? 35 : 42)
  const iconCx = x + w * 0.5
  ctx.beginPath()
  ctx.arc(iconCx, iconCy, iconR + 2, 0, Math.PI * 2)
  ctx.fillStyle = `${spec.accentHex}28`
  ctx.fill()
  ctx.beginPath()
  ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2)
  ctx.fillStyle = '#0f1629'
  ctx.fill()
  ctx.strokeStyle = spec.accentHex
  ctx.lineWidth = hovered ? 2.2 : 1.7
  ctx.stroke()
  drawIcon(ctx, spec.icon, iconCx, iconCy, compact ? 14 : 17, spec.accentHex)

  // Title
  const titleY = iconCy + iconR + (compact ? 11 : 14)
  drawText(ctx, spec.name, x + w * 0.5, titleY, {
    size: compact ? 10.5 : 12,
    weight: 900,
    color: '#ffffff',
    align: 'center',
    maxW: w - 12,
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  // Concise stat pill
  const tagY = titleY + (compact ? 9 : 11)
  const tagH = compact ? 14 : 16
  const tagW = Math.min(w - 14, Math.round(measureText(ctx, spec.shortLabel, compact ? 8 : 8.8, 800, true) + 12))
  drawChip(ctx, x + (w - tagW) * 0.5, tagY, spec.shortLabel, {
    h: tagH,
    size: compact ? 8 : 8.8,
    color: spec.accentHex,
    bg: '#10182b',
    border: `${spec.accentHex}aa`
  })

  // Wrapped description
  const descTop = tagY + tagH + (compact ? 4 : 6)
  const descBottom = y + innerH - (compact ? 16 : 20)
  const descMaxH = Math.max(12, descBottom - descTop)
  if (descMaxH >= 14) {
    drawParagraph(ctx, spec.desc, x + 8, descTop, w - 16, descMaxH, {
      size: compact ? 9 : 9.8,
      weight: 600,
      color: COLOR.muted,
      align: 'center',
      lineHeight: compact ? 11.5 : 13,
      valign: 'top'
    })
  }

  // Bottom Claim callout bar
  const ctaY = y + innerH - (compact ? 14 : 17)
  drawText(ctx, hovered ? 'CLAIM BLESSING' : 'SELECT', x + w * 0.5, ctaY + 4, {
    size: compact ? 8 : 8.8,
    weight: 900,
    color: hovered ? COLOR.accentHi : rarity.hex,
    align: 'center',
    display: true,
    spacing: 0.6
  })

  if (st.focused) {
    drawFocusRing(ctx, x - 1, y - 1, w + 2, h + 2, RADIUS.md + 1)
  }
  ctx.restore()
}
