import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import { FONT_DISPLAY, FONT, TYPE, COLOR, RADIUS, nestedRadius } from './tokens.ts'
import type { IconName, ButtonVariant } from './tokens.ts'

// ===========================================================================
// Core Game UI Primitives
// ===========================================================================

export function font(size: number, weight = 700, display = false) {
  return `${weight} ${size}px ${display ? FONT_DISPLAY : FONT}`
}

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5))
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

export function drawStarShape(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number, points = 5) {
  ctx.beginPath()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR
    const angle = (i * Math.PI) / points - Math.PI / 2
    const px = cx + Math.cos(angle) * r
    const py = cy + Math.sin(angle) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

export function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`
}

/** Shorten `text` with an ellipsis so it fits in `maxW` at the current font. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  if (maxW <= 0) return ''
  if (ctx.measureText(text).width <= maxW) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ctx.measureText(text.slice(0, mid).trimEnd() + '...').width <= maxW) lo = mid
    else hi = mid - 1
  }
  return lo <= 0 ? '' : text.slice(0, lo).trimEnd() + '...'
}

export interface TextOpts {
  size?: number
  weight?: number
  color?: string
  align?: CanvasTextAlign
  baseline?: CanvasTextBaseline
  maxW?: number
  display?: boolean
  spacing?: number
  upper?: boolean
  /** Draw crisp dark game-UI ink stroke around glyphs (default false; pass true or hex). */
  stroke?: boolean | string
  strokeWidth?: number
  /** Draw hard 1.5px dark game drop shadow (default false). */
  shadow?: boolean
}

/** Single line of bold game-styled text, ellipsized cleanly to maxW. Returns drawn width. */
export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, o: TextOpts = {}) {
  const size = o.size ?? TYPE.body
  ctx.font = font(size, o.weight ?? 700, o.display)
  setSpacing(ctx, o.spacing ?? 0)
  ctx.textAlign = o.align ?? 'left'
  ctx.textBaseline = o.baseline ?? 'middle'
  const str = o.upper ? text.toUpperCase() : text
  const shown = o.maxW !== undefined ? fitText(ctx, str, o.maxW) : str
  if (o.stroke) {
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.lineWidth = o.strokeWidth ?? Math.max(2.4, size * 0.2)
    ctx.strokeStyle = typeof o.stroke === 'string' ? o.stroke : COLOR.outline
    ctx.strokeText(shown, x, y + 0.5)
    ctx.restore()
  } else if (o.shadow) {
    ctx.fillStyle = '#070b18cc'
    ctx.fillText(shown, x, y + 1.5)
  }
  ctx.fillStyle = o.color ?? COLOR.text
  ctx.fillText(shown, x, y)
  const w = ctx.measureText(shown).width
  setSpacing(ctx, 0)
  return w
}

export function measureText(ctx: CanvasRenderingContext2D, text: string, size: number, weight = 700, display = false) {
  ctx.font = font(size, weight, display)
  return ctx.measureText(text).width
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    const words = para.trim().split(/\s+/).filter(Boolean)
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= maxW || !line) line = next
      else {
        lines.push(line)
        line = word
      }
    }
    lines.push(line)
  }
  return lines
}

/** Wrapped paragraph clipped to the box with an ellipsis on the last visible line. Returns used height. */
export function drawParagraph(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  o: TextOpts & { lineHeight?: number; valign?: 'top' | 'middle' } = {}
) {
  const size = o.size ?? TYPE.body
  ctx.font = font(size, o.weight ?? 600, o.display)
  ctx.textBaseline = 'middle'
  const align = o.align ?? 'left'
  ctx.textAlign = align
  const lh = o.lineHeight ?? Math.round(size * 1.35)
  const lines = wrapLines(ctx, text, w)
  const maxLines = Math.max(1, Math.floor(h / lh))
  const shown = lines.slice(0, maxLines)
  if (lines.length > maxLines) {
    const trimmed = shown[maxLines - 1].replace(/[.…\s]+$/, '')
    const withEllipsis = `${trimmed}…`
    shown[maxLines - 1] = ctx.measureText(withEllipsis).width <= w
      ? withEllipsis
      : fitText(ctx, `${trimmed}…`, w)
  }
  const total = shown.length * lh
  const startY = (o.valign === 'middle' ? y + Math.max(0, (h - total) / 2) : y) + lh / 2
  const tx = align === 'center' ? x + w / 2 : align === 'right' ? x + w : x
  shown.forEach((line, i) => {
    const ly = startY + i * lh
    if (o.shadow) {
      ctx.fillStyle = '#070b18aa'
      ctx.fillText(line, tx, ly + 1.2)
    }
    ctx.fillStyle = o.color ?? COLOR.text
    ctx.fillText(line, tx, ly)
  })
  return total
}

export interface SurfaceOpts {
  r?: number
  fill?: string
  fillBot?: string
  lip?: string
  lipH?: number
  border?: string
  rim?: string
  shadow?: boolean
  highlight?: boolean
  glow?: string
  alpha?: number
}

/**
 * Chunky 3D-beveled game plate: solid dark-ink outer border, physical extruded bottom lip,
 * metallic/slate vertical gradient, and crisp inner top rim highlight.
 */
export function drawSurface(ctx: CanvasRenderingContext2D, rect: LayoutRect, o: SurfaceOpts = {}) {
  const { x, y, width: w, height: h } = rect
  if (w < 2 || h < 2) return
  const r = Math.min(o.r ?? RADIUS.lg, w * 0.5, h * 0.5)
  const lipH = o.lipH ?? (h >= 34 ? 4 : 2)
  const topCol = o.fill ?? COLOR.surfaceTop
  const botCol = o.fillBot ?? (o.fill ? o.fill : COLOR.surfaceBot)
  const lipCol = o.lip ?? COLOR.surfaceLip

  ctx.save()
  if (o.alpha !== undefined) ctx.globalAlpha *= o.alpha

  // Grounded drop shadow
  if (o.shadow !== false || o.glow) {
    ctx.save()
    ctx.shadowColor = o.glow ?? '#05081499'
    ctx.shadowBlur = o.glow ? 16 : 14
    ctx.shadowOffsetY = o.glow ? 0 : 5
    rr(ctx, x, y, w, h, r)
    ctx.fillStyle = COLOR.outline
    ctx.fill()
    ctx.restore()
  }

  // Extruded lower thickness (base lip)
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = lipCol
  ctx.fill()

  // Main raised plate face
  const faceH = Math.max(2, h - lipH)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(0, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  g.addColorStop(0, topCol)
  g.addColorStop(1, botCol)
  ctx.fillStyle = g
  ctx.fill()

  // Crisp inner top bevel highlight
  if (o.highlight !== false && faceH > 12) {
    ctx.save()
    rr(ctx, x + 2, y + 2, w - 4, faceH - 3, Math.max(0, r - 2))
    ctx.clip()
    const hi = ctx.createLinearGradient(0, y + 2, 0, y + Math.min(faceH * 0.55, 22))
    hi.addColorStop(0, '#ffffff26')
    hi.addColorStop(1, '#ffffff00')
    ctx.fillStyle = hi
    ctx.fillRect(x + 2, y + 2, w - 4, Math.min(faceH * 0.55, 22))
    ctx.restore()
    rr(ctx, x + 2, y + 2, w - 4, faceH - 3, Math.max(0, r - 2))
    ctx.strokeStyle = o.rim ?? '#ffffff24'
    ctx.lineWidth = 1.25
    ctx.stroke()
  }

  // Bold dark-ink game outline
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1))
  ctx.strokeStyle = o.border ?? COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.restore()
}

/** Diagonal corner rarity ribbon clipped cleanly to a card's top-right corner. */
export function drawCornerRibbon(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string, size = 22) {
  ctx.save()
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1))
  ctx.clip()
  ctx.beginPath()
  ctx.moveTo(x + w - size, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + size)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(x + w - size, y)
  ctx.lineTo(x + w, y + size)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  // Thin highlight stripe parallel to edge
  ctx.beginPath()
  ctx.moveTo(x + w - size + 5, y)
  ctx.lineTo(x + w, y + size - 5)
  ctx.strokeStyle = '#ffffff55'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.restore()
}

/** Stylized illustrated 3D gold coin or faceted crystal overlapping a chunky dark counter pill. */
export function drawCurrencyBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  text: string,
  kind: 'coin' | 'gem' | 'deck' | 'dust' | 'shards',
  h = 26
) {
  const pillH = Math.max(20, h - 2)
  const pillY = cy - pillH / 2
  const textW = measureText(ctx, text, 12, 800, true)
  const iconR = Math.min(pillH * 0.36, 9.5)
  const pillX = x
  const icx = pillX + Math.round(iconR + 6)
  const textX = icx + Math.round(iconR + 5)
  const pillW = Math.round((textX - pillX) + textW + 10)

  ctx.save()
  // Recessed dark counter bar with steel rim & thick ink border
  rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  rr(ctx, pillX + 1.5, pillY + 1.5, pillW - 3, pillH - 3, pillH / 2 - 1)
  ctx.strokeStyle = kind === 'dust' ? '#8c5ad9' : kind === 'shards' ? '#3d99d6' : '#4e6394'
  ctx.lineWidth = 1.5
  ctx.stroke()
  rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()

  // Crisp emblem neatly seated inside the pill
  if (kind === 'coin') {
    draw3DCoin(ctx, icx, cy, iconR)
  } else if (kind === 'gem') {
    drawFacetedGem(ctx, icx, cy, iconR, '#66ff9e', '#17a654')
  } else if (kind === 'dust') {
    drawFacetedGem(ctx, icx, cy, iconR, '#e0a8ff', '#7c3aed')
  } else if (kind === 'shards') {
    drawFacetedGem(ctx, icx, cy, iconR, '#7ae7ff', '#1d82d9')
  } else {
    // Deck badge disc
    ctx.beginPath()
    ctx.arc(icx, cy, iconR * 0.92, 0, Math.PI * 2)
    const g = ctx.createLinearGradient(0, cy - iconR, 0, cy + iconR)
    g.addColorStop(0, '#5ef0a0')
    g.addColorStop(1, '#1a9c58')
    ctx.fillStyle = g
    ctx.fill()
    ctx.lineWidth = 1.8
    ctx.strokeStyle = COLOR.outline
    ctx.stroke()
    drawIcon(ctx, 'cards', icx, cy, iconR * 1.05, '#072b16')
  }

  drawText(ctx, text, textX, cy + 0.5, {
    size: 12,
    weight: 900,
    color: kind === 'coin'
      ? COLOR.accentHi
      : kind === 'deck'
        ? '#b8ffd6'
        : kind === 'dust'
          ? '#e5bfff'
          : kind === 'shards'
            ? '#9ceeff'
            : '#ffffff',
    display: true,
    stroke: true,
    strokeWidth: 2.6
  })
  ctx.restore()
  return pillX - x + pillW
}

export function draw3DCoin(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save()
  // Outer thick ink shadow
  ctx.beginPath()
  ctx.arc(cx, cy + 1.2, r, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.outline
  ctx.fill()
  // Rim
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.95, 0, Math.PI * 2)
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r)
  g.addColorStop(0, '#fff2a6')
  g.addColorStop(0.45, '#ffc83b')
  g.addColorStop(1, '#d97706')
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()
  // Inner recessed coin face
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.66, 0, Math.PI * 2)
  const ig = ctx.createLinearGradient(cx, cy - r, cx, cy + r)
  ig.addColorStop(0, '#e3870e')
  ig.addColorStop(1, '#ffd966')
  ctx.fillStyle = ig
  ctx.fill()
  // Tiny crown stamp in center
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.34, cy + r * 0.22)
  ctx.lineTo(cx - r * 0.38, cy - r * 0.18)
  ctx.lineTo(cx - r * 0.14, cy + r * 0.02)
  ctx.lineTo(cx, cy - r * 0.28)
  ctx.lineTo(cx + r * 0.14, cy + r * 0.02)
  ctx.lineTo(cx + r * 0.38, cy - r * 0.18)
  ctx.lineTo(cx + r * 0.34, cy + r * 0.22)
  ctx.closePath()
  ctx.fillStyle = '#fff5bd'
  ctx.fill()
  ctx.restore()
}

export function drawFacetedGem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, hi: string, lo: string) {
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r * 0.82, cy - r * 0.28)
  ctx.lineTo(cx + r * 0.82, cy + r * 0.32)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r * 0.82, cy + r * 0.32)
  ctx.lineTo(cx - r * 0.82, cy - r * 0.28)
  ctx.closePath()
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(0.28, hi)
  g.addColorStop(1, lo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()
  // Inner center facet highlight
  ctx.beginPath()
  ctx.moveTo(cx, cy - r * 0.56)
  ctx.lineTo(cx + r * 0.44, cy - r * 0.1)
  ctx.lineTo(cx, cy + r * 0.56)
  ctx.lineTo(cx - r * 0.44, cy - r * 0.1)
  ctx.closePath()
  ctx.fillStyle = '#ffffff55'
  ctx.fill()
  ctx.restore()
}

export function drawFocusRing(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.save()
  rr(ctx, x - 3, y - 3, w + 6, h + 6, r + 3)
  ctx.strokeStyle = COLOR.accentHi
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.restore()
}

export function drawStars(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  filled: number,
  total = 3,
  size = 11,
  align: 'left' | 'center' | 'right' = 'left',
  color: string = COLOR.accent
) {
  const gap = size * 1.15
  const width = gap * (total - 1) + size
  const start = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x
  ctx.save()
  for (let i = 0; i < total; i++) {
    const cx = start + size / 2 + i * gap
    drawStarShape(ctx, cx, cy, size * 0.54, size * 0.25)
    ctx.fillStyle = i < filled ? color : '#283559'
    ctx.fill()
    ctx.lineWidth = 1.4
    ctx.strokeStyle = i < filled ? COLOR.outline : '#5e74ab'
    ctx.stroke()
  }
  ctx.restore()
  return width
}

/** Dynamic health color: green -> warm amber -> danger red (like classic tactical RPGs). */
export function hpBarColor(ratio: number, isEnemy = false): [string, string] {
  if (isEnemy) return ['#ff6b7a', '#cf2539']
  if (ratio <= 0.3) return ['#ff6373', '#d42438']
  if (ratio <= 0.6) return ['#ffba42', '#e07b0c']
  return ['#5cf294', '#1cb85c']
}

export function drawBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  color: string,
  track: string = COLOR.wellDeep,
  segments = 0
) {
  const r = Math.min(h / 2, 6)
  ctx.save()
  // Recessed dark track with crisp ink border
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = track
  ctx.fill()

  const clamped = Math.max(0, Math.min(1, ratio))
  if (segments > 0 && w >= segments * 6) {
    const pad = 2
    const gap = 2
    const segW = (w - pad * 2 - gap * (segments - 1)) / segments
    const lit = clamped * segments
    for (let i = 0; i < segments; i++) {
      const sx = x + pad + i * (segW + gap)
      const sy = y + pad
      const sh = Math.max(2, h - pad * 2)
      const fillAmt = Math.max(0, Math.min(1, lit - i))
      rr(ctx, sx, sy, segW, sh, 2.5)
      ctx.fillStyle = '#202b47'
      ctx.fill()
      if (fillAmt > 0.05) {
        rr(ctx, sx, sy, Math.max(2, segW * fillAmt), sh, 2.5)
        ctx.fillStyle = color
        ctx.fill()
        // Gloss top strip
        rr(ctx, sx, sy, Math.max(2, segW * fillAmt), Math.max(1, sh * 0.42), 2)
        ctx.fillStyle = '#ffffff44'
        ctx.fill()
      }
    }
  } else {
    const fw = clamped * (w - 3)
    if (fw > 1) {
      rr(ctx, x + 1.5, y + 1.5, Math.max(h - 3, fw), h - 3, Math.max(1, r - 1))
      ctx.fillStyle = color
      ctx.fill()
      if (h >= 6) {
        rr(ctx, x + 2, y + 2, Math.max(h - 4, fw - 1), Math.max(1.5, (h - 3) * 0.42), Math.max(1, r - 1))
        ctx.fillStyle = '#ffffff4c'
        ctx.fill()
      }
    }
  }

  rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.restore()
}

export function drawKeycap(ctx: CanvasRenderingContext2D, x: number, y: number, key: string, size = 17, dim = false) {
  const w = Math.max(size, measureText(ctx, key, size * 0.58, 900, true) + size * 0.56)
  ctx.save()
  if (dim) ctx.globalAlpha *= 0.5
  // Chunky physical keycap with 2px lip
  rr(ctx, x, y, w, size, 5)
  ctx.fillStyle = '#12182b'
  ctx.fill()
  rr(ctx, x + 1, y + 1, w - 2, size - 3, 4)
  ctx.fillStyle = '#3c4e78'
  ctx.fill()
  rr(ctx, x + 1, y + 1, w - 2, size - 2, 4.5)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.stroke()
  drawText(ctx, key, x + w / 2, y + (size - 2) / 2 + 0.5, {
    size: Math.round(size * 0.58),
    weight: 900,
    color: '#f2f6ff',
    align: 'center',
    display: true
  })
  ctx.restore()
  return w
}

/** Chunky outlined game badge chip with optional icon. Returns its width. */
export function drawChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  o: { color?: string; bg?: string; icon?: IconName; h?: number; size?: number; align?: 'left' | 'right' | 'center'; border?: string } = {}
) {
  const h = o.h ?? 20
  const size = o.size ?? Math.round(h * 0.54)
  const iconW = o.icon ? h * 0.62 + 4 : 0
  const w = Math.round(measureText(ctx, text, size, 800, true) + iconW + h * 0.78)
  const left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x
  ctx.save()
  rr(ctx, left, y, w, h, h / 2)
  ctx.fillStyle = o.bg ?? '#1c2642'
  ctx.fill()
  ctx.strokeStyle = o.border ?? COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  const color = o.color ?? COLOR.text
  let tx = left + h * 0.38
  if (o.icon) {
    drawIcon(ctx, o.icon, tx + h * 0.3, y + h / 2, h * 0.6, color)
    tx += iconW
  }
  drawText(ctx, text, tx, y + h / 2 + 0.5, { size, weight: 800, color, display: true })
  ctx.restore()
  return w
}

export function drawOverline(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW?: number, color: string = COLOR.accentHi) {
  return drawText(ctx, text, x, y, { size: TYPE.micro, weight: 900, color, upper: true, spacing: 1.2, maxW, display: true, shadow: true })
}

/** Chunky dark-outlined portrait tile with beveled colored border & radial studio backdrop. */
export function drawPortraitTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  portrait: CanvasImageSource | undefined,
  o: { ring?: string; r?: number; ringW?: number; dim?: boolean; bg?: string } = {}
) {
  const r = o.r ?? Math.round(size * 0.22)
  ctx.save()
  // Outer thick ink frame
  rr(ctx, x, y, size, size, r)
  const g = ctx.createRadialGradient(x + size * 0.5, y + size * 0.35, size * 0.08, x + size * 0.5, y + size * 0.5, size * 0.78)
  g.addColorStop(0, o.bg ?? '#455b8f')
  g.addColorStop(1, '#151d33')
  ctx.fillStyle = g
  ctx.fill()
  ctx.save()
  ctx.clip()
  if (portrait) {
    ctx.imageSmoothingEnabled = false
    const s = size * 1.06
    ctx.drawImage(portrait, x + (size - s) / 2, y + (size - s) * 0.3, s, s)
  }
  // Subtle top gloss
  const gl = ctx.createLinearGradient(0, y, 0, y + size * 0.35)
  gl.addColorStop(0, '#ffffff24')
  gl.addColorStop(1, '#ffffff00')
  ctx.fillStyle = gl
  ctx.fillRect(x, y, size, size * 0.35)
  if (o.dim) {
    ctx.fillStyle = '#090d1aa6'
    ctx.fillRect(x, y, size, size)
  }
  ctx.restore()
  // Colored team/rarity bezel inside dark outer outline
  rr(ctx, x + 2, y + 2, size - 4, size - 4, Math.max(0, r - 2))
  ctx.strokeStyle = o.ring ?? COLOR.borderHi
  ctx.lineWidth = o.ringW ?? 2.2
  ctx.stroke()
  rr(ctx, x + 0.5, y + 0.5, size - 1, size - 1, r)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Bold Game Vector Icon Set
// ---------------------------------------------------------------------------

export function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, cx: number, cy: number, size: number, color: string) {
  const s = size / 2
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(1.8, size * 0.15)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  switch (name) {
    case 'chevron-left':
      ctx.moveTo(cx + s * 0.32, cy - s * 0.62); ctx.lineTo(cx - s * 0.34, cy); ctx.lineTo(cx + s * 0.32, cy + s * 0.62); ctx.stroke(); break
    case 'chevron-right':
      ctx.moveTo(cx - s * 0.32, cy - s * 0.62); ctx.lineTo(cx + s * 0.34, cy); ctx.lineTo(cx - s * 0.32, cy + s * 0.62); ctx.stroke(); break
    case 'chevron-up':
      ctx.moveTo(cx - s * 0.62, cy + s * 0.32); ctx.lineTo(cx, cy - s * 0.34); ctx.lineTo(cx + s * 0.62, cy + s * 0.32); ctx.stroke(); break
    case 'chevron-down':
      ctx.moveTo(cx - s * 0.62, cy - s * 0.32); ctx.lineTo(cx, cy + s * 0.34); ctx.lineTo(cx + s * 0.62, cy - s * 0.32); ctx.stroke(); break
    case 'arrow-right':
      ctx.moveTo(cx - s * 0.7, cy); ctx.lineTo(cx + s * 0.6, cy); ctx.moveTo(cx + s * 0.1, cy - s * 0.5); ctx.lineTo(cx + s * 0.65, cy); ctx.lineTo(cx + s * 0.1, cy + s * 0.5); ctx.stroke(); break
    case 'up':
      ctx.moveTo(cx, cy + s * 0.7); ctx.lineTo(cx, cy - s * 0.6); ctx.moveTo(cx - s * 0.5, cy - s * 0.1); ctx.lineTo(cx, cy - s * 0.65); ctx.lineTo(cx + s * 0.5, cy - s * 0.1); ctx.stroke(); break
    case 'pause':
      rr(ctx, cx - s * 0.58, cy - s * 0.68, s * 0.4, s * 1.36, s * 0.14); ctx.fill()
      rr(ctx, cx + s * 0.18, cy - s * 0.68, s * 0.4, s * 1.36, s * 0.14); ctx.fill(); break
    case 'play':
      ctx.moveTo(cx - s * 0.42, cy - s * 0.68); ctx.lineTo(cx + s * 0.64, cy); ctx.lineTo(cx - s * 0.42, cy + s * 0.68); ctx.closePath(); ctx.fill(); break
    case 'fast-forward':
      ctx.moveTo(cx - s * 0.82, cy - s * 0.62); ctx.lineTo(cx - s * 0.04, cy); ctx.lineTo(cx - s * 0.82, cy + s * 0.62); ctx.closePath(); ctx.fill()
      ctx.beginPath()
      ctx.moveTo(cx + s * 0.02, cy - s * 0.62); ctx.lineTo(cx + s * 0.84, cy); ctx.lineTo(cx + s * 0.02, cy + s * 0.62); ctx.closePath(); ctx.fill(); break
    case 'auto':
      ctx.arc(cx, cy, s * 0.62, -Math.PI * 0.85, Math.PI * 0.15)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx + s * 0.34, cy - s * 0.24); ctx.lineTo(cx + s * 0.66, cy + s * 0.18); ctx.lineTo(cx + s * 0.18, cy + s * 0.22); ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx, cy, s * 0.62, Math.PI * 0.15, Math.PI * 1.15)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx - s * 0.34, cy + s * 0.24); ctx.lineTo(cx - s * 0.66, cy - s * 0.18); ctx.lineTo(cx - s * 0.18, cy - s * 0.22); ctx.stroke(); break
    case 'music':
      ctx.moveTo(cx - s * 0.25, cy + s * 0.45); ctx.lineTo(cx - s * 0.25, cy - s * 0.65); ctx.lineTo(cx + s * 0.6, cy - s * 0.8); ctx.lineTo(cx + s * 0.6, cy + s * 0.3); ctx.stroke()
      ctx.beginPath(); ctx.ellipse(cx - s * 0.48, cy + s * 0.5, s * 0.28, s * 0.22, -0.3, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.ellipse(cx + s * 0.37, cy + s * 0.35, s * 0.28, s * 0.22, -0.3, 0, Math.PI * 2); ctx.fill(); break
    case 'volume':
    case 'mute':
      ctx.moveTo(cx - s * 0.8, cy - s * 0.3); ctx.lineTo(cx - s * 0.4, cy - s * 0.3); ctx.lineTo(cx + s * 0.05, cy - s * 0.72); ctx.lineTo(cx + s * 0.05, cy + s * 0.72); ctx.lineTo(cx - s * 0.4, cy + s * 0.3); ctx.lineTo(cx - s * 0.8, cy + s * 0.3); ctx.closePath(); ctx.fill()
      ctx.beginPath()
      if (name === 'volume') { ctx.arc(cx + s * 0.1, cy, s * 0.5, -0.8, 0.8); ctx.moveTo(cx + s * 0.38, cy - s * 0.62); ctx.arc(cx + s * 0.1, cy, s * 0.82, -0.8, 0.8) }
      else { ctx.moveTo(cx + s * 0.35, cy - s * 0.35); ctx.lineTo(cx + s * 0.85, cy + s * 0.35); ctx.moveTo(cx + s * 0.85, cy - s * 0.35); ctx.lineTo(cx + s * 0.35, cy + s * 0.35) }
      ctx.stroke(); break
    case 'gauge':
      ctx.arc(cx, cy + s * 0.25, s * 0.78, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.25); ctx.lineTo(cx + s * 0.42, cy - s * 0.3); ctx.stroke(); break
    case 'rotate-left':
    case 'rotate-right': {
      const dir = name === 'rotate-left' ? -1 : 1
      ctx.arc(cx, cy, s * 0.62, dir < 0 ? -0.3 : Math.PI + 0.3, dir < 0 ? Math.PI * 1.35 : -Math.PI * 0.35, dir < 0)
      ctx.stroke()
      const ax = cx + dir * s * 0.6
      const ay = cy - s * 0.18
      ctx.beginPath(); ctx.moveTo(ax - dir * s * 0.02, ay - s * 0.5); ctx.lineTo(ax + dir * s * 0.02, ay + s * 0.08); ctx.lineTo(ax - dir * s * 0.55, ay - s * 0.05); ctx.stroke(); break
    }
    case 'sword':
      ctx.moveTo(cx - s * 0.7, cy + s * 0.7); ctx.lineTo(cx + s * 0.7, cy - s * 0.7); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(cx - s * 0.55, cy + s * 0.05); ctx.lineTo(cx - s * 0.05, cy + s * 0.55); ctx.stroke(); break
    case 'shield':
      ctx.moveTo(cx, cy - s * 0.8); ctx.lineTo(cx + s * 0.7, cy - s * 0.5); ctx.quadraticCurveTo(cx + s * 0.7, cy + s * 0.45, cx, cy + s * 0.82); ctx.quadraticCurveTo(cx - s * 0.7, cy + s * 0.45, cx - s * 0.7, cy - s * 0.5); ctx.closePath(); ctx.fill(); break
    case 'heart':
      ctx.moveTo(cx, cy + s * 0.75)
      ctx.bezierCurveTo(cx - s * 1.1, cy - s * 0.05, cx - s * 0.55, cy - s * 0.95, cx, cy - s * 0.35)
      ctx.bezierCurveTo(cx + s * 0.55, cy - s * 0.95, cx + s * 1.1, cy - s * 0.05, cx, cy + s * 0.75)
      ctx.fill(); break
    case 'boot':
      ctx.moveTo(cx - s * 0.35, cy - s * 0.8); ctx.lineTo(cx - s * 0.35, cy + s * 0.5); ctx.lineTo(cx + s * 0.7, cy + s * 0.5); ctx.lineTo(cx + s * 0.6, cy + s * 0.1); ctx.lineTo(cx + s * 0.15, cy); ctx.lineTo(cx + s * 0.15, cy - s * 0.8); ctx.closePath(); ctx.fill(); break
    case 'bolt':
      ctx.moveTo(cx + s * 0.15, cy - s * 0.9); ctx.lineTo(cx - s * 0.55, cy + s * 0.12); ctx.lineTo(cx - s * 0.02, cy + s * 0.12); ctx.lineTo(cx - s * 0.18, cy + s * 0.9); ctx.lineTo(cx + s * 0.55, cy - s * 0.15); ctx.lineTo(cx + s * 0.02, cy - s * 0.15); ctx.closePath(); ctx.fill(); break
    case 'target':
      ctx.arc(cx, cy, s * 0.7, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.24, 0, Math.PI * 2); ctx.fill(); break
    case 'crit':
      drawStarShape(ctx, cx, cy, s * 0.88, s * 0.34, 4); ctx.fill(); break
    case 'star':
      drawStarShape(ctx, cx, cy, s * 0.92, s * 0.42, 5); ctx.fill(); break
    case 'coin':
      draw3DCoin(ctx, cx, cy, s * 0.9); break
    case 'gem':
      drawFacetedGem(ctx, cx, cy, s * 0.95, color, COLOR.outline); break
    case 'hourglass':
      ctx.moveTo(cx - s * 0.6, cy - s * 0.8); ctx.lineTo(cx + s * 0.6, cy - s * 0.8); ctx.lineTo(cx - s * 0.6, cy + s * 0.8); ctx.lineTo(cx + s * 0.6, cy + s * 0.8); ctx.closePath(); ctx.stroke(); break
    case 'lock':
      rr(ctx, cx - s * 0.64, cy - s * 0.1, s * 1.28, s * 0.98, s * 0.2); ctx.fill()
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.12, s * 0.42, Math.PI, 0); ctx.stroke(); break
    case 'unlock':
      rr(ctx, cx - s * 0.64, cy - s * 0.1, s * 1.28, s * 0.98, s * 0.2); ctx.fill()
      ctx.beginPath(); ctx.arc(cx + s * 0.22, cy - s * 0.26, s * 0.42, Math.PI, Math.PI * 1.82); ctx.stroke(); break
    case 'check':
      ctx.moveTo(cx - s * 0.6, cy); ctx.lineTo(cx - s * 0.15, cy + s * 0.5); ctx.lineTo(cx + s * 0.65, cy - s * 0.5); ctx.stroke(); break
    case 'plus':
      ctx.moveTo(cx - s * 0.6, cy); ctx.lineTo(cx + s * 0.6, cy); ctx.moveTo(cx, cy - s * 0.6); ctx.lineTo(cx, cy + s * 0.6); ctx.stroke(); break
    case 'minus':
      ctx.moveTo(cx - s * 0.6, cy); ctx.lineTo(cx + s * 0.6, cy); ctx.stroke(); break
    case 'sparkle':
      ctx.moveTo(cx, cy - s * 0.85); ctx.quadraticCurveTo(cx + s * 0.14, cy - s * 0.14, cx + s * 0.85, cy)
      ctx.quadraticCurveTo(cx + s * 0.14, cy + s * 0.14, cx, cy + s * 0.85)
      ctx.quadraticCurveTo(cx - s * 0.14, cy + s * 0.14, cx - s * 0.85, cy)
      ctx.quadraticCurveTo(cx - s * 0.14, cy - s * 0.14, cx, cy - s * 0.85)
      ctx.closePath(); ctx.fill(); break
    case 'flag':
      ctx.moveTo(cx - s * 0.55, cy + s * 0.85); ctx.lineTo(cx - s * 0.55, cy - s * 0.8); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(cx - s * 0.5, cy - s * 0.8); ctx.lineTo(cx + s * 0.72, cy - s * 0.46); ctx.lineTo(cx - s * 0.5, cy - s * 0.1); ctx.closePath(); ctx.fill(); break
    case 'users':
      ctx.arc(cx - s * 0.25, cy - s * 0.35, s * 0.32, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.arc(cx - s * 0.25, cy + s * 0.75, s * 0.62, Math.PI, 0); ctx.fill()
      ctx.beginPath(); ctx.arc(cx + s * 0.45, cy - s * 0.25, s * 0.26, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.arc(cx + s * 0.5, cy + s * 0.72, s * 0.45, Math.PI, 0); ctx.fill(); break
    case 'bag':
      rr(ctx, cx - s * 0.7, cy - s * 0.35, s * 1.4, s * 1.15, s * 0.22); ctx.fill()
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.35, s * 0.36, Math.PI, 0); ctx.stroke(); break
    case 'cards':
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.22)
      rr(ctx, -s * 0.75, -s * 0.72, s * 0.95, s * 1.35, s * 0.14); ctx.stroke(); ctx.restore()
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(0.18)
      rr(ctx, -s * 0.2, -s * 0.68, s * 0.95, s * 1.35, s * 0.14); ctx.fill(); ctx.restore(); break
    case 'camp':
      ctx.moveTo(cx - s * 0.85, cy + s * 0.72); ctx.lineTo(cx, cy - s * 0.78); ctx.lineTo(cx + s * 0.85, cy + s * 0.72); ctx.closePath(); ctx.fill()
      ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.72); ctx.lineTo(cx, cy + s * 0.05); ctx.strokeStyle = COLOR.outline; ctx.lineWidth = Math.max(2, s * 0.28); ctx.stroke(); break
    case 'sell':
      draw3DCoin(ctx, cx, cy, s * 0.88); break
    case 'retreat':
      ctx.moveTo(cx + s * 0.7, cy); ctx.lineTo(cx - s * 0.6, cy); ctx.moveTo(cx - s * 0.1, cy - s * 0.5); ctx.lineTo(cx - s * 0.65, cy); ctx.lineTo(cx - s * 0.1, cy + s * 0.5); ctx.stroke(); break
    case 'map':
      ctx.moveTo(cx - s * 0.8, cy - s * 0.55); ctx.lineTo(cx - s * 0.25, cy - s * 0.78); ctx.lineTo(cx + s * 0.25, cy - s * 0.52); ctx.lineTo(cx + s * 0.8, cy - s * 0.75)
      ctx.lineTo(cx + s * 0.8, cy + s * 0.55); ctx.lineTo(cx + s * 0.25, cy + s * 0.78); ctx.lineTo(cx - s * 0.25, cy + s * 0.52); ctx.lineTo(cx - s * 0.8, cy + s * 0.75)
      ctx.closePath(); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(cx - s * 0.25, cy - s * 0.78); ctx.lineTo(cx - s * 0.25, cy + s * 0.52)
      ctx.moveTo(cx + s * 0.25, cy - s * 0.52); ctx.lineTo(cx + s * 0.25, cy + s * 0.78); ctx.stroke(); break
    case 'skull':
      ctx.arc(cx, cy - s * 0.12, s * 0.66, Math.PI * 0.85, Math.PI * 2.15)
      ctx.lineTo(cx + s * 0.44, cy + s * 0.72); ctx.lineTo(cx - s * 0.44, cy + s * 0.72); ctx.closePath(); ctx.fill()
      ctx.fillStyle = COLOR.outline
      ctx.beginPath(); ctx.arc(cx - s * 0.24, cy - s * 0.1, s * 0.16, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.arc(cx + s * 0.24, cy - s * 0.1, s * 0.16, 0, Math.PI * 2); ctx.fill(); break
    case 'crown':
      ctx.moveTo(cx - s * 0.78, cy + s * 0.52); ctx.lineTo(cx - s * 0.84, cy - s * 0.34); ctx.lineTo(cx - s * 0.34, cy + s * 0.04)
      ctx.lineTo(cx, cy - s * 0.76); ctx.lineTo(cx + s * 0.34, cy + s * 0.04); ctx.lineTo(cx + s * 0.84, cy - s * 0.34)
      ctx.lineTo(cx + s * 0.78, cy + s * 0.52); ctx.closePath(); ctx.fill(); break
    case 'chest':
      rr(ctx, cx - s * 0.78, cy - s * 0.56, s * 1.56, s * 1.18, s * 0.22); ctx.fill()
      ctx.strokeStyle = COLOR.outline; ctx.lineWidth = Math.max(1.6, size * 0.12)
      ctx.beginPath(); ctx.moveTo(cx - s * 0.78, cy - s * 0.06); ctx.lineTo(cx + s * 0.78, cy - s * 0.06); ctx.stroke()
      ctx.fillStyle = COLOR.accentHi; ctx.fillRect(cx - s * 0.18, cy - s * 0.2, s * 0.36, s * 0.34); break
    case 'scroll':
      rr(ctx, cx - s * 0.68, cy - s * 0.78, s * 1.36, s * 1.56, s * 0.22); ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx - s * 0.38, cy - s * 0.34); ctx.lineTo(cx + s * 0.38, cy - s * 0.34)
      ctx.moveTo(cx - s * 0.38, cy); ctx.lineTo(cx + s * 0.38, cy)
      ctx.moveTo(cx - s * 0.38, cy + s * 0.34); ctx.lineTo(cx + s * 0.18, cy + s * 0.34)
      ctx.stroke(); break
    case 'close':
      ctx.moveTo(cx - s * 0.54, cy - s * 0.54); ctx.lineTo(cx + s * 0.54, cy + s * 0.54)
      ctx.moveTo(cx + s * 0.54, cy - s * 0.54); ctx.lineTo(cx - s * 0.54, cy + s * 0.54)
      ctx.stroke(); break
  }
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Tactile 3D Game Buttons
// ---------------------------------------------------------------------------

export interface ButtonOpts {
  variant?: ButtonVariant
  size?: number
  icon?: IconName
  sub?: string
  r?: number
  align?: 'center' | 'left'
  trailing?: string
}

/** Chunky 3D-extruded game button with thick dark ink border, top gloss, and physical press depression. */
export function drawButton(ctx: CanvasRenderingContext2D, rect: LayoutRect, label: string, st: CanvasWidgetDrawState, o: ButtonOpts = {}) {
  const variant = o.variant ?? 'secondary'
  const r = Math.min(o.r ?? RADIUS.md, rect.height / 2)
  const hot = (st.hovered || st.focused) && !st.disabled
  const pressed = st.pressed && !st.disabled
  const lip = variant === 'ghost' ? 2 : pressed ? 1 : 4
  const pressShift = pressed ? 3 : 0
  const { x, width: w, height: h } = rect
  const y = rect.y + pressShift
  const drawH = Math.max(8, h - pressShift)

  ctx.save()
  if (st.disabled) ctx.globalAlpha *= 0.48

  let hi = '#576fa8'
  let lo = '#394b78'
  let lipCol = '#1e2947'
  let textColor: string = COLOR.text
  let strokeText: boolean | string = COLOR.outline

  if (variant === 'primary') {
    hi = hot ? '#fff09c' : COLOR.accentHi
    lo = hot ? '#ffaa1d' : COLOR.accentLo
    lipCol = COLOR.accentLip
    textColor = COLOR.accentText
    strokeText = false
  } else if (variant === 'success') {
    hi = hot ? '#85ffbd' : COLOR.good
    lo = hot ? '#26cc70' : COLOR.goodLo
    lipCol = COLOR.goodLip
    textColor = '#ffffff'
    strokeText = '#07381c'
  } else if (variant === 'danger') {
    hi = hot ? '#ff8c98' : COLOR.danger
    lo = hot ? '#e03449' : COLOR.dangerLo
    lipCol = COLOR.dangerLip
    textColor = '#ffffff'
    strokeText = '#4d0a13'
  } else if (variant === 'ghost') {
    hi = hot || st.selected ? '#4a5f91' : '#2d3b5e'
    lo = hot || st.selected ? '#35456e' : '#202b47'
    lipCol = '#12182b'
    textColor = hot || st.selected ? '#ffffff' : COLOR.muted
    strokeText = false
  } else if (st.selected) {
    hi = '#58bfff'
    lo = '#2678d9'
    lipCol = '#144485'
    textColor = '#ffffff'
    strokeText = '#0c264d'
  } else if (hot) {
    hi = '#6681bd'
    lo = '#465c91'
  }

  // Drop shadow under button
  if (!pressed && !st.disabled) {
    ctx.save()
    ctx.shadowColor = variant === 'primary' && hot ? '#ffc83b88' : '#05081499'
    ctx.shadowBlur = variant === 'primary' && hot ? 14 : 8
    ctx.shadowOffsetY = 3
    rr(ctx, x, y, w, drawH, r)
    ctx.fillStyle = COLOR.outline
    ctx.fill()
    ctx.restore()
  }

  // Extruded lower lip
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = lipCol
  ctx.fill()

  // Main glossy face
  const faceH = Math.max(4, drawH - lip)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  g.addColorStop(0, hi)
  g.addColorStop(1, lo)
  ctx.fillStyle = g
  ctx.fill()

  // Top candy gloss curve
  rr(ctx, x + 3, y + 2.5, w - 6, Math.max(3, faceH * 0.42), Math.max(2, r - 2))
  ctx.fillStyle = variant === 'primary' ? '#ffffff58' : '#ffffff2c'
  ctx.fill()

  // Crisp dark ink outer border
  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()

  const size = o.size ?? Math.max(11, Math.min(15, Math.round(faceH * 0.38)))
  const iconSize = Math.round(size * 1.15)
  const hasSub = Boolean(o.sub) && faceH >= 34
  const centerY = y + faceH / 2
  const labelY = hasSub ? centerY - size * 0.44 : centerY + 0.5
  const textW = measureText(ctx, label, size, 850, true)
  const gap = o.icon && label ? 7 : 0
  const contentW = Math.min(w - 18, textW + (o.icon ? iconSize + gap : 0))
  let cx = o.align === 'left' ? x + 14 : x + (w - contentW) / 2
  if (o.icon) {
    drawIcon(ctx, o.icon, cx + iconSize / 2, hasSub ? centerY : labelY, iconSize, textColor)
    cx += iconSize + gap
  }
  if (label) {
    drawText(ctx, label, cx, labelY, {
      size,
      weight: 900,
      color: textColor,
      maxW: Math.max(8, x + w - 10 - cx),
      display: true,
      stroke: strokeText,
      strokeWidth: 2.6
    })
  }
  if (hasSub && o.sub) {
    drawText(ctx, o.sub, cx, centerY + size * 0.62, {
      size: Math.max(9.5, size - 2.5),
      weight: 800,
      color: variant === 'danger' ? '#ffe0e4' : textColor,
      maxW: Math.max(8, x + w - 10 - cx),
      display: true
    })
  }
  if (o.trailing) {
    drawText(ctx, o.trailing, x + w - 12, centerY + 0.5, { size: size - 1, weight: 800, color: textColor, align: 'right', display: true })
  }
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Chunky tactile square/pill icon button (toolbar). */
export function drawIconButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  icon: IconName | null,
  st: CanvasWidgetDrawState,
  o: { active?: boolean; label?: string; color?: string } = {}
) {
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const r = Math.min(RADIUS.sm + 2, drawH / 2)
  const lip = pressed ? 1 : 3

  ctx.save()
  if (st.disabled) ctx.globalAlpha *= 0.45

  // Base lip
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = o.active ? COLOR.accentLip : '#141c33'
  ctx.fill()

  // Face
  const faceH = Math.max(4, drawH - lip)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  if (o.active) {
    g.addColorStop(0, hot ? '#fff09c' : COLOR.accentHi)
    g.addColorStop(1, COLOR.accentLo)
  } else {
    g.addColorStop(0, hot ? '#647db8' : '#4a5f91')
    g.addColorStop(1, hot ? '#44598c' : '#314169')
  }
  ctx.fillStyle = g
  ctx.fill()

  // Top gloss
  rr(ctx, x + 3, y + 2, w - 6, Math.max(2, faceH * 0.4), Math.max(1, r - 2))
  ctx.fillStyle = '#ffffff33'
  ctx.fill()

  // Dark ink outline
  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()

  const color = o.color ?? (o.active ? COLOR.accentText : '#ffffff')
  const cy = y + faceH / 2
  if (icon && o.label) {
    const iw = faceH * 0.46
    const tw = measureText(ctx, o.label, 11, 900, true)
    const start = x + (w - iw - 4 - tw) / 2
    drawIcon(ctx, icon, start + iw / 2, cy, iw, color)
    drawText(ctx, o.label, start + iw + 4, cy + 0.5, { size: 11, weight: 900, color, display: true, stroke: !o.active })
  } else if (icon) {
    drawIcon(ctx, icon, x + w / 2, cy, Math.min(w, faceH) * 0.5, color)
  } else if (o.label) {
    drawText(ctx, o.label, x + w / 2, cy + 0.5, { size: 11, weight: 900, color, align: 'center', maxW: w - 8, display: true })
  }
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Compact live camera compass dial button showing North relative to the battle camera's 360-degree yaw. */
export function drawCameraCompassButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  yawRad: number,
  heading: 'N' | 'W' | 'S' | 'E',
  st: CanvasWidgetDrawState
) {
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const r = Math.min(RADIUS.sm + 2, drawH / 2)
  const lip = pressed ? 1 : 3

  ctx.save()
  if (st.disabled) ctx.globalAlpha *= 0.45

  // Base lip
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = '#141c33'
  ctx.fill()

  // Face
  const faceH = Math.max(4, drawH - lip)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  g.addColorStop(0, hot ? '#5770ab' : '#3a4d7a')
  g.addColorStop(1, hot ? '#394c7a' : '#243154')
  ctx.fillStyle = g
  ctx.fill()

  // Dark ink outline
  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()

  // Recessed compass dial
  const cx = x + w / 2
  const cy = y + faceH / 2
  const dialR = Math.max(7, Math.min(w, faceH) * 0.41)
  ctx.beginPath()
  ctx.arc(cx, cy, dialR, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = hot ? COLOR.accentHi : COLOR.border
  ctx.lineWidth = 1.4
  ctx.stroke()

  // Rotating North / South diamond needle (+yawRad rotates North tip clockwise to match screen-space North)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(yawRad)
  const tip = dialR * 0.78
  const side = dialR * 0.28
  // North half (bright coral-gold pointer)
  ctx.beginPath()
  ctx.moveTo(0, -tip)
  ctx.lineTo(side, 0)
  ctx.lineTo(-side, 0)
  ctx.closePath()
  ctx.fillStyle = heading === 'N' ? COLOR.accentHi : COLOR.danger
  ctx.fill()
  // South half (cool steel tail)
  ctx.beginPath()
  ctx.moveTo(0, tip * 0.82)
  ctx.lineTo(side * 0.85, 0)
  ctx.lineTo(-side * 0.85, 0)
  ctx.closePath()
  ctx.fillStyle = '#6f85b8'
  ctx.fill()
  ctx.restore()

  // Crisp heading badge at bottom-right corner of the compass button
  drawText(ctx, heading, x + w - 5, y + faceH - 5, {
    size: 8.5,
    weight: 900,
    color: heading === 'N' ? COLOR.accentHi : '#e6eeff',
    align: 'right',
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Popped-out 3D game tab button (replaces flat web segmented control). */
export function drawTab(ctx: CanvasRenderingContext2D, rect: LayoutRect, label: string, st: CanvasWidgetDrawState, o: { icon?: IconName; count?: string } = {}) {
  const { x, width: w, height: h } = rect
  const y = rect.y + (st.pressed && !st.selected ? 1 : 0)
  const r = nestedRadius(RADIUS.md, 3)
  const hot = st.hovered || st.focused
  ctx.save()

  if (st.selected) {
    // Active raised tactile gold-accented blue-steel game tab
    rr(ctx, x, y, w, h, r)
    ctx.fillStyle = COLOR.accentLip
    ctx.fill()
    rr(ctx, x + 1, y + 1, w - 2, h - 4, Math.max(2, r - 1))
    const g = ctx.createLinearGradient(0, y, 0, y + h - 3)
    g.addColorStop(0, COLOR.accentHi)
    g.addColorStop(1, COLOR.accentLo)
    ctx.fillStyle = g
    ctx.fill()
    rr(ctx, x + 3, y + 2, w - 6, Math.max(3, (h - 4) * 0.4), Math.max(1, r - 2))
    ctx.fillStyle = '#ffffff50'
    ctx.fill()
    rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(1, r - 1))
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2
    ctx.stroke()
  } else {
    rr(ctx, x + 1, y + 2, w - 2, h - 3, r)
    ctx.fillStyle = hot ? '#3a4c78' : '#243152'
    ctx.fill()
    rr(ctx, x + 1, y + 2, w - 2, h - 3, r)
    ctx.strokeStyle = hot ? '#6b85bd' : '#101628'
    ctx.lineWidth = 1.6
    ctx.stroke()
  }

  const cy = y + (st.selected ? (h - 3) / 2 : h / 2 + 1)
  const textColor = st.selected ? COLOR.accentText : hot ? '#ffffff' : COLOR.muted
  const size = h < 30 ? 11.5 : 13
  const countW = o.count ? measureText(ctx, o.count, 10, 900, true) + 14 : 0
  const showIcon = Boolean(o.icon) && w >= (o.count ? 124 : 84)
  const iconW = showIcon ? 19 : 0
  const availTextW = Math.max(24, w - (showIcon ? 16 : 8) - iconW - (countW ? countW + 6 : 0))
  const textW = Math.min(measureText(ctx, label, size, 900, true), availTextW)
  let cx = x + (w - (iconW + textW + (countW ? countW + 6 : 0))) / 2
  if (showIcon && o.icon) {
    drawIcon(ctx, o.icon, cx + 7, cy, 14, st.selected ? COLOR.accentText : hot ? COLOR.accentHi : COLOR.muted)
    cx += iconW
  }
  drawText(ctx, label, cx, cy + 0.5, { size, weight: 900, color: textColor, maxW: availTextW, display: true })
  if (o.count) {
    const bx = cx + textW + 6
    rr(ctx, bx, cy - 8.5, countW, 17, 8.5)
    ctx.fillStyle = st.selected ? '#2b160030' : COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = st.selected ? '#2b160055' : COLOR.outline
    ctx.lineWidth = 1.4
    ctx.stroke()
    drawText(ctx, o.count, bx + countW / 2, cy + 0.5, {
      size: 10,
      weight: 900,
      color: st.selected ? COLOR.accentText : COLOR.accentHi,
      align: 'center',
      display: true
    })
  }
  ctx.restore()
  if (st.focused) {
    ctx.save()
    rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(2, r - 1))
    ctx.strokeStyle = COLOR.accentHi
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
  }
}

export function drawSegmentTrack(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  const r = RADIUS.md
  rr(ctx, rect.x, rect.y, rect.width, rect.height, r)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  rr(ctx, rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
}

// ===========================================================================
// Game Panels, Carved Wells, Modals, & Console Trays
// ===========================================================================

export function drawPanel(ctx: CanvasRenderingContext2D, rect: LayoutRect, o: SurfaceOpts = {}) {
  drawSurface(ctx, rect, o)
}

/** Carved recessed inner socket well (deep game relief inside a steel plate). */
export function drawWell(ctx: CanvasRenderingContext2D, rect: LayoutRect, r: number = RADIUS.md) {
  const { x, y, width: w, height: h } = rect
  ctx.save()
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = COLOR.well
  ctx.fill()
  // Inner top shadow for recessed depth
  ctx.save()
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1))
  ctx.clip()
  const sh = ctx.createLinearGradient(0, y, 0, y + 12)
  sh.addColorStop(0, '#050814aa')
  sh.addColorStop(1, '#05081400')
  ctx.fillStyle = sh
  ctx.fillRect(x, y, w, 12)
  ctx.restore()
  // Bottom inner catch-light
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1))
  ctx.strokeStyle = '#3f528066'
  ctx.lineWidth = 1.5
  ctx.stroke()
  // Dark outer seam
  rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()
}

/** Chunky beveled game dialog frame with gold/crimson crest trim & corner rivets. */
export function drawModal(ctx: CanvasRenderingContext2D, rect: LayoutRect, accent: string = COLOR.accent) {
  drawSurface(ctx, rect, { r: RADIUS.xl, lipH: 6 })
  const { x, y, width: w, height: h } = rect
  ctx.save()
  // Decorative top header accent bar (like Image 3's yellow-orange brackets)
  const capW = Math.min(w * 0.44, 140)
  const cx = x + (w - capW) / 2
  rr(ctx, cx, y - 4, capW, 10, 5)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()
  // Side hardware studs (tucked cleanly into frame corners clear of inner buttons)
  for (const sx of [x + 9, x + w - 9]) {
    for (const sy of [y + 9, y + h - 11]) {
      ctx.beginPath()
      ctx.arc(sx, sy, 2.3, 0, Math.PI * 2)
      ctx.fillStyle = '#5e75ab'
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.3
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** Chunky tactical war-console bottom sheet with steel top trim & golden corner brackets. */
export function drawSheet(ctx: CanvasRenderingContext2D, rect: LayoutRect) {
  drawSurface(ctx, rect, { r: RADIUS.xl, lipH: 5 })
  const { x, y, width: w } = rect
  ctx.save()
  // Center metallic crest tab perched cleanly on the top edge
  const tabW = 68
  rr(ctx, x + (w - tabW) / 2, y - 4, tabW, 10, 5)
  const g = ctx.createLinearGradient(0, y - 4, 0, y + 6)
  g.addColorStop(0, COLOR.accentHi)
  g.addColorStop(1, COLOR.accentLo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  // Left/right cyan tech/arcane accent notches along top edge
  for (const nx of [x + 26, x + w - 50]) {
    rr(ctx, nx, y - 2, 24, 5, 2.5)
    ctx.fillStyle = COLOR.ally
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
  }
  ctx.restore()
}

/** Top-of-screen readability gradient. */
export function drawTopFade(ctx: CanvasRenderingContext2D, rect: LayoutRect, strength = 0.55) {
  const g = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.height)
  g.addColorStop(0, `rgba(9, 13, 26, ${strength})`)
  g.addColorStop(1, 'rgba(9, 13, 26, 0)')
  ctx.fillStyle = g
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
}

export function drawBottomFade(ctx: CanvasRenderingContext2D, rect: LayoutRect, strength = 0.6) {
  const g = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.height)
  g.addColorStop(0, 'rgba(9, 13, 26, 0)')
  g.addColorStop(1, `rgba(9, 13, 26, ${strength})`)
  ctx.fillStyle = g
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
}

export function drawLabel(ctx: CanvasRenderingContext2D, rect: LayoutRect, text: string, o: TextOpts & { wrap?: boolean; lineHeight?: number } = {}) {
  if (o.wrap) {
    drawParagraph(ctx, text, rect.x, rect.y, rect.width, rect.height, { ...o, valign: 'middle' })
    return
  }
  const align = o.align ?? 'left'
  const x = align === 'center' ? rect.x + rect.width / 2 : align === 'right' ? rect.x + rect.width : rect.x
  drawText(ctx, text, x, rect.y + rect.height / 2 + 0.5, { ...o, maxW: rect.width })
}

export function drawToast(ctx: CanvasRenderingContext2D, rect: LayoutRect, text: string) {
  ctx.font = font(TYPE.label, 800, true)
  const w = Math.min(rect.width, ctx.measureText(text).width + 48)
  const x = rect.x + (rect.width - w) / 2
  drawSurface(ctx, { x, y: rect.y, width: w, height: rect.height }, {
    r: rect.height / 2,
    fill: '#2e406b',
    fillBot: '#1d2947',
    lipH: 3
  })
  // Green check badge circle
  ctx.beginPath()
  ctx.arc(x + 17, rect.y + (rect.height - 3) / 2, 8.5, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.good
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawIcon(ctx, 'check', x + 17, rect.y + (rect.height - 3) / 2, 10, '#07331a')
  drawText(ctx, text, x + 31, rect.y + (rect.height - 3) / 2 + 0.5, {
    size: TYPE.label,
    weight: 800,
    maxW: w - 42,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
}

/** Compact beveled pill for showing the dev/local build version on the Title screen. */
export function drawDevVersionPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  label: string,
  st: CanvasWidgetDrawState,
  opts: { highlight?: boolean } = {}
) {
  const hot = st.hovered || st.focused
  const y = rect.y + (st.pressed ? 1 : 0)
  const drawH = rect.height - (st.pressed ? 1 : 0)
  ctx.font = font(10.5, 800, true)
  const pillW = Math.min(rect.width, Math.max(110, ctx.measureText(label).width + 22))
  const px = rect.x + (rect.width - pillW) / 2
  rr(ctx, px, y, pillW, drawH, drawH / 2)
  ctx.fillStyle = opts.highlight
    ? (hot ? '#3b4f7d' : '#2b3b62')
    : (hot ? '#243152' : '#151e36d8')
  ctx.fill()
  ctx.strokeStyle = opts.highlight ? COLOR.accent : (hot ? '#6e87bd' : '#354873')
  ctx.lineWidth = opts.highlight ? 1.8 : 1.4
  ctx.stroke()
  drawText(ctx, label, rect.x + rect.width / 2, y + drawH / 2 + 0.5, {
    size: 10.5,
    weight: 800,
    color: opts.highlight ? COLOR.accentHi : COLOR.muted,
    align: 'center',
    maxW: pillW - 14,
    display: true
  })
}

/** Dismissable top banner container for OTA "Update available" notification. */
export function drawOtaUpdateBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: { title: string; subtitle?: string }
) {
  drawSurface(ctx, rect, {
    r: RADIUS.lg,
    lipH: 3,
    fill: '#2e416e',
    fillBot: '#1c2847',
    border: COLOR.accent,
    shadow: true
  })
  const faceH = rect.height - 3
  const iconCx = rect.x + 20
  const iconCy = rect.y + faceH / 2
  ctx.save()
  ctx.beginPath()
  ctx.arc(iconCx, iconCy, 11, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.accent
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawIcon(ctx, 'sparkle', iconCx, iconCy, 12, COLOR.accentText)
  ctx.restore()

  const textX = rect.x + 38
  const maxTextW = Math.max(60, rect.width - 192)
  if (opts.subtitle) {
    drawText(ctx, opts.title, textX, rect.y + faceH / 2 - 6.5, {
      size: 12,
      weight: 900,
      color: COLOR.accentHi,
      maxW: maxTextW,
      display: true,
      shadow: true
    })
    drawText(ctx, opts.subtitle, textX, rect.y + faceH / 2 + 7.5, {
      size: 10,
      weight: 700,
      color: '#cddaf5',
      maxW: maxTextW
    })
  } else {
    drawText(ctx, opts.title, textX, rect.y + faceH / 2 + 0.5, {
      size: 12.5,
      weight: 900,
      color: COLOR.accentHi,
      maxW: maxTextW,
      display: true,
      shadow: true
    })
  }
}

export function fitWithin(ctx: CanvasRenderingContext2D, text: string, maxW: number, size: number) {
  ctx.font = font(size, 800, true)
  return fitText(ctx, text, maxW)
}

/** Faceted 3D AP gem with crisp ink outline. */
export function drawApCrystal(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, filled: boolean, numeral?: string) {
  ctx.save()
  if (filled) {
    drawFacetedGem(ctx, cx, cy, radius, '#6ce6ff', '#1674d6')
  } else {
    ctx.beginPath()
    ctx.moveTo(cx, cy - radius)
    ctx.lineTo(cx + radius * 0.82, cy - radius * 0.28)
    ctx.lineTo(cx + radius * 0.82, cy + radius * 0.32)
    ctx.lineTo(cx, cy + radius)
    ctx.lineTo(cx - radius * 0.82, cy + radius * 0.32)
    ctx.lineTo(cx - radius * 0.82, cy - radius * 0.28)
    ctx.closePath()
    ctx.fillStyle = COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
  }
  if (numeral !== undefined) {
    drawText(ctx, numeral, cx, cy + 0.5, { size: Math.round(radius * 1.1), weight: 900, color: '#ffffff', align: 'center', display: true, stroke: true })
  }
  ctx.restore()
}

// ===========================================================================
// WORLD MAP OVERWORLD & STAGE NODES
// ===========================================================================

export function hash1(n: number): number {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return 1 - (1 - c) * (1 - c) * (1 - c)
}

export function easeOutBack(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2)
}
