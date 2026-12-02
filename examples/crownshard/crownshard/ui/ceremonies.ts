import type { LayoutRect } from 'ridgetop/ui'
import type { BattleHeroXpGain, BattleMasteryEvaluation, EquipSlot, PackRevealItem, PackSpec, Rarity, SkillSpec, TacticCardSpec } from '../types.ts'
import { RARITY_META, RARITY_ORDER } from '../data.ts'
import { COLOR, RADIUS, TIER_COLOR } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { easeOutCubic, rr, drawText, drawSurface, drawIcon, hash1, drawStarShape, easeOutBack, drawStars, drawChip, drawPortraitTile, drawBar } from './primitives.ts'
import { drawEquipIcon, drawSkillIcon } from './illustrations.ts'
import { drawShardMark, drawRevealCard, drawResultHeadline, drawRewardRow } from './shared-widgets.ts'

// ===========================================================================
// PACK OPENING LOTTERY CEREMONY & 3D CARD FLIP ANIMATION
// ===========================================================================

const LOTTERY_STRIP_RARITIES: readonly Rarity[] = [
  'common', 'uncommon', 'common', 'rare', 'common', 'uncommon', 'common', 'epic',
  'common', 'uncommon', 'rare', 'common', 'uncommon', 'common', 'legendary', 'common',
  'uncommon', 'rare', 'common', 'uncommon'
]

export function drawPackCeremonyBackdrop(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: {
    pack: PackSpec
    bestRarity: Rarity
    elapsed: number
    phase: 'spin' | 'reveal'
    cards: readonly PackRevealItem[]
  }
) {
  const { x, y, width: w, height: h } = rect
  const cx = x + w / 2
  const cy = y + h * 0.44
  const bestMeta = RARITY_META[opts.bestRarity]
  const spinDur = 1.35
  const u = Math.min(1, opts.elapsed / spinDur)

  ctx.save()
  // Dramatic dark velvet backdrop
  ctx.fillStyle = 'rgba(7, 10, 22, 0.95)'
  ctx.fillRect(x, y, w, h)

  // Rotating celebratory sunburst rays tinted by pack / best pulled rarity!
  const rayAlpha = opts.phase === 'reveal'
    ? 0.24
    : 0.08 + u * 0.28
  const rayColor = u > 0.65 || opts.phase === 'reveal' ? bestMeta.hex : opts.pack.accentHex
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(opts.elapsed * (opts.phase === 'spin' ? 1.4 : 0.35))
  const rayCount = opts.bestRarity === 'legendary' ? 16 : opts.bestRarity === 'epic' ? 12 : 10
  const maxR = Math.hypot(w, h) * 0.65
  for (let i = 0; i < rayCount; i++) {
    const a0 = (i / rayCount) * Math.PI * 2
    const a1 = a0 + (Math.PI / rayCount) * 0.72
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.arc(0, 0, maxR, a0, a1)
    ctx.closePath()
    const rg = ctx.createRadialGradient(0, 0, 12, 0, 0, maxR)
    rg.addColorStop(0, rayColor)
    rg.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalAlpha = rayAlpha
    ctx.fillStyle = rg
    ctx.fill()
  }
  ctx.restore()

  // Phase 1: Pack Seal Charge + Lottery Rarity Reel!
  if (opts.phase === 'spin') {
    const ease = easeOutCubic(u)
    const shakeAmt = (2 + u * 11) * (1 - Math.max(0, (u - 0.92) / 0.08))
    const sx = Math.sin(opts.elapsed * 58) * shakeAmt
    const sy = Math.cos(opts.elapsed * 64) * shakeAmt * 0.6

    // Charging booster pack emblem above the lottery reel
    const packW = 92
    const packH = 114
    const packScale = 1 + Math.sin(u * Math.PI) * 0.16 + (u > 0.88 ? (u - 0.88) * 3.5 : 0)
    ctx.save()
    ctx.translate(cx + sx, cy - 86 + sy)
    ctx.scale(packScale, packScale)
    ctx.shadowColor = rayColor
    ctx.shadowBlur = 18 + u * 30
    rr(ctx, -packW / 2, -packH / 2, packW, packH, 14)
    const pg = ctx.createLinearGradient(0, -packH / 2, 0, packH / 2)
    pg.addColorStop(0, opts.pack.accentHex)
    pg.addColorStop(1, '#18223d')
    ctx.fillStyle = pg
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = COLOR.outline
    ctx.stroke()
    // Foil crimp stripes
    ctx.fillStyle = '#ffffff44'
    ctx.fillRect(-packW / 2 + 8, -packH / 2 + 8, packW - 16, 6)
    ctx.fillRect(-packW / 2 + 8, packH / 2 - 14, packW - 16, 6)
    drawShardMark(ctx, 0, -4, 24)
    drawText(ctx, 'UNSEALING...', 0, 34, { size: 10, weight: 900, color: '#ffffff', align: 'center', display: true, stroke: true })
    ctx.restore()

    // Horizontal Lottery Rarity Reel!
    const reelW = Math.min(w - 48, 520)
    const reelH = 74
    const reelX = cx - reelW / 2
    const reelY = cy + 16
    drawSurface(ctx, { x: reelX, y: reelY, width: reelW, height: reelH }, {
      r: RADIUS.lg,
      lipH: 4,
      fill: '#1b2644',
      fillBot: '#0f162a',
      glow: rayColor + '88'
    })

    const tileW = 86
    const tileGap = 8
    const stride = tileW + tileGap
    const targetIdx = 22
    const scrollTiles = ease * targetIdx
    const bestIndex = RARITY_ORDER.indexOf(opts.bestRarity)

    ctx.save()
    rr(ctx, reelX + 5, reelY + 5, reelW - 10, reelH - 13, RADIUS.md)
    ctx.clip()

    for (let i = -4; i <= targetIdx + 5; i++) {
      const tx = cx + (i - scrollTiles) * stride - tileW / 2
      if (tx + tileW < reelX || tx > reelX + reelW) continue
      const tileRarity: Rarity = i === targetIdx
        ? opts.bestRarity
        : LOTTERY_STRIP_RARITIES[((i % LOTTERY_STRIP_RARITIES.length) + LOTTERY_STRIP_RARITIES.length) % LOTTERY_STRIP_RARITIES.length]
      const meta = RARITY_META[tileRarity]
      const distFromCenter = Math.abs((tx + tileW / 2) - cx)
      const centered = distFromCenter < tileW * 0.55

      rr(ctx, tx, reelY + 10, tileW, reelH - 22, 9)
      const tg = ctx.createLinearGradient(0, reelY + 10, 0, reelY + reelH - 12)
      tg.addColorStop(0, centered ? meta.hex : meta.bgHex)
      tg.addColorStop(1, '#121a30')
      ctx.fillStyle = tg
      ctx.fill()
      ctx.strokeStyle = centered ? '#ffffff' : meta.hex
      ctx.lineWidth = centered ? 2.4 : 1.6
      ctx.stroke()

      drawIcon(ctx, tileRarity === 'legendary' ? 'crown' : tileRarity === 'epic' ? 'sparkle' : 'gem', tx + tileW / 2, reelY + 26, 16, centered ? '#ffffff' : meta.hex)
      drawText(ctx, meta.short, tx + tileW / 2, reelY + 47, {
        size: 11,
        weight: 900,
        color: centered ? '#ffffff' : meta.hex,
        align: 'center',
        display: true,
        stroke: centered
      })
    }

    // Left/right drum vignette fade
    const lf = ctx.createLinearGradient(reelX, 0, reelX + 64, 0)
    lf.addColorStop(0, '#0b1020ee'); lf.addColorStop(1, '#0b102000')
    ctx.fillStyle = lf; ctx.fillRect(reelX, reelY, 64, reelH)
    const rf = ctx.createLinearGradient(reelX + reelW - 64, 0, reelX + reelW, 0)
    rf.addColorStop(0, '#0b102000'); rf.addColorStop(1, '#0b1020ee')
    ctx.fillStyle = rf; ctx.fillRect(reelX + reelW - 64, reelY, 64, reelH)
    ctx.restore()

    // Golden center lottery needle pointers (top & bottom)
    ctx.fillStyle = COLOR.accentHi
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx, reelY + 14); ctx.lineTo(cx - 10, reelY - 3); ctx.lineTo(cx + 10, reelY - 3); ctx.closePath()
    ctx.fill(); ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx, reelY + reelH - 16); ctx.lineTo(cx - 10, reelY + reelH + 1); ctx.lineTo(cx + 10, reelY + reelH + 1); ctx.closePath()
    ctx.fill(); ctx.stroke()

    // Teaser text underneath
    const hint = u > 0.78 && bestIndex >= 2
      ? `${bestMeta.label.toUpperCase()} PULL INCOMING!`
      : `Drawing ${opts.cards.length} cards from ${opts.pack.name}...`
    drawText(ctx, hint, cx, reelY + reelH + 24, {
      size: 14,
      weight: 900,
      color: u > 0.78 && bestIndex >= 2 ? bestMeta.hex : COLOR.muted,
      align: 'center',
      display: true,
      stroke: true
    })
  } else {
    // Phase 2: Burst flash fading out smoothly after unseal!
    const revealElapsed = Math.max(0, opts.elapsed - spinDur)
    if (revealElapsed < 0.38) {
      const flash = (1 - revealElapsed / 0.38) * 0.36
      ctx.fillStyle = bestMeta.hex
      ctx.globalAlpha = flash
      ctx.fillRect(x, y, w, h)
      ctx.globalAlpha = 1
    }
    // Floating celebration sparkles matching best pulled rarity
    const sparkCount = opts.bestRarity === 'legendary' ? 28 : opts.bestRarity === 'epic' ? 20 : 12
    for (let i = 0; i < sparkCount; i++) {
      const spx = x + hash1(i * 4.7) * w
      const spy = y + ((hash1(i * 9.3) - opts.elapsed * (0.08 + hash1(i * 2.1) * 0.08)) % 1 + 1) % 1 * h
      const sz = 3 + (i % 3) * 1.8
      ctx.save()
      ctx.globalAlpha = 0.45 + Math.sin(opts.elapsed * 5 + i) * 0.35
      drawStarShape(ctx, spx, spy, sz, sz * 0.42, 4)
      ctx.fillStyle = i % 2 === 0 ? bestMeta.hex : '#ffffff'
      ctx.fill()
      ctx.restore()
    }
  }
  ctx.restore()
}

export function drawAnimatedRevealCard(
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
  },
  anim: {
    enterT: number   // 0..1 spring arrival
    flipT: number    // 0 = face down, 0..1 = flipping, 1 = face up
    elapsed: number
    hovered?: boolean
  }
) {
  const meta = RARITY_META[o.rarity]
  const rarityIdx = RARITY_ORDER.indexOf(o.rarity)
  const enterScale = anim.enterT < 1 ? 0.25 + 0.75 * easeOutBack(anim.enterT) : 1
  const flipClamped = Math.max(0, Math.min(1, anim.flipT))
  const scaleX = Math.max(0.03, Math.abs(Math.cos(flipClamped * Math.PI)))
  const faceUp = flipClamped >= 0.5
  const liftY = (1 - Math.min(1, anim.enterT)) * 36 + (anim.hovered && !faceUp ? -5 : 0)

  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2 + liftY

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(enterScale * scaleX, enterScale)
  const localRect: LayoutRect = { x: -rect.width / 2, y: -rect.height / 2, width: rect.width, height: rect.height }

  if (!faceUp) {
    // Face-down ornate Crownshard card back with teasing rarity aura!
    const { x, y, width: w, height: h } = localRect
    const r = RADIUS.lg
    const auraPulse = 10 + Math.sin(anim.elapsed * 6.5) * 6
    ctx.save()
    ctx.shadowColor = rarityIdx >= 2 ? meta.hex : '#5ca8ff88'
    ctx.shadowBlur = rarityIdx >= 3 ? 28 + auraPulse : rarityIdx >= 2 ? 18 + auraPulse * 0.5 : 10
    rr(ctx, x, y, w, h, r)
    ctx.fillStyle = rarityIdx >= 2 ? meta.hex : '#4e6396'
    ctx.fill()
    ctx.restore()

    rr(ctx, x + 4, y + 4, w - 8, h - 8, Math.max(3, r - 3))
    const bg = ctx.createLinearGradient(0, y, 0, y + h)
    bg.addColorStop(0, '#2a3a66')
    bg.addColorStop(1, '#121a30')
    ctx.fillStyle = bg
    ctx.fill()

    // Ornate diamond filigree inside card back
    ctx.strokeStyle = (rarityIdx >= 2 ? meta.hex : COLOR.accent) + '88'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, y + 18); ctx.lineTo(x + w - 16, 0); ctx.lineTo(0, y + h - 18); ctx.lineTo(x + 16, 0); ctx.closePath()
    ctx.stroke()

    drawShardMark(ctx, 0, -6, Math.min(w, h) * 0.16)
    drawText(ctx, 'TAP TO FLIP', 0, y + h - 22, {
      size: 10,
      weight: 900,
      color: rarityIdx >= 2 ? meta.hex : COLOR.accentHi,
      align: 'center',
      display: true
    })

    rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(1, r - 1))
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2.4
    ctx.stroke()
  } else {
    drawRevealCard(ctx, localRect, o)
    // Bright diagonal sheen sweep right after flipping face-up!
    const sweepT = (flipClamped - 0.5) * 2
    if (sweepT > 0 && sweepT < 1) {
      ctx.save()
      rr(ctx, localRect.x + 2, localRect.y + 2, localRect.width - 4, localRect.height - 4, RADIUS.lg - 2)
      ctx.clip()
      const sx = localRect.x - localRect.width * 0.6 + sweepT * localRect.width * 2.2
      const sg = ctx.createLinearGradient(sx - 28, localRect.y, sx + 28, localRect.y + localRect.height)
      sg.addColorStop(0, 'rgba(255,255,255,0)')
      sg.addColorStop(0.5, 'rgba(255,255,255,0.62)')
      sg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = sg
      ctx.fillRect(localRect.x, localRect.y, localRect.width, localRect.height)
      ctx.restore()
    }
  }
  ctx.restore()

  // Radial flip burst particles around the card when it flips open!
  if (flipClamped >= 0.5 && flipClamped < 0.99) {
    const bt = (flipClamped - 0.5) * 2
    const pCount = rarityIdx >= 4 ? 18 : rarityIdx >= 3 ? 14 : rarityIdx >= 2 ? 10 : 6
    const maxDist = Math.max(rect.width, rect.height) * (0.48 + rarityIdx * 0.08)
    ctx.save()
    for (let i = 0; i < pCount; i++) {
      const a = (i / pCount) * Math.PI * 2 + 0.3
      const dist = maxDist * easeOutCubic(bt)
      const px = cx + Math.cos(a) * dist
      const py = cy + Math.sin(a) * dist
      const sz = (1 - bt) * (4 + rarityIdx * 1.4)
      ctx.globalAlpha = 1 - bt
      drawStarShape(ctx, px, py, sz, sz * 0.45, 4)
      ctx.fillStyle = i % 2 === 0 ? meta.hex : '#ffffff'
      ctx.fill()
    }
    ctx.restore()
  }
}

// ===========================================================================
// VICTORY CELEBRATION & DEFEAT GRIM ANIMATIONS
// ===========================================================================

const CONFETTI_COLORS = ['#ffe680', '#ffc83b', '#42c2ff', '#5cf294', '#ff7096', '#c87dff'] as const

export function drawVictoryBackdrop(ctx: CanvasRenderingContext2D, rect: LayoutRect, elapsed: number) {
  const { x, y, width: w, height: h } = rect
  const cx = x + w / 2
  const cy = y + h * 0.46
  const fadeIn = Math.min(1, elapsed / 0.35)

  ctx.save()
  // Warm golden-tinted dark scrim
  ctx.fillStyle = `rgba(10, 14, 28, ${0.68 * fadeIn})`
  ctx.fillRect(x, y, w, h)

  // Rotating golden sunburst rays behind the Victory modal
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(elapsed * 0.24)
  const rayCount = 14
  const maxR = Math.hypot(w, h) * 0.65
  for (let i = 0; i < rayCount; i++) {
    const a0 = (i / rayCount) * Math.PI * 2
    const a1 = a0 + (Math.PI / rayCount) * 0.65
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.arc(0, 0, maxR, a0, a1)
    ctx.closePath()
    const rg = ctx.createRadialGradient(0, 0, 20, 0, 0, maxR)
    rg.addColorStop(0, 'rgba(255, 224, 112, 0.32)')
    rg.addColorStop(0.55, 'rgba(255, 190, 58, 0.10)')
    rg.addColorStop(1, 'rgba(255, 190, 58, 0)')
    ctx.globalAlpha = fadeIn
    ctx.fillStyle = rg
    ctx.fill()
  }
  ctx.restore()

  // Cascading festive confetti ribbons & golden rising stars!
  for (let i = 0; i < 42; i++) {
    const seedX = hash1(i * 11.3)
    const speedY = 0.14 + hash1(i * 5.9) * 0.18
    const phase = hash1(i * 17.1)
    const py = y + ((phase + elapsed * speedY) % 1.15 - 0.1) * h
    const px = x + seedX * w + Math.sin(elapsed * 2.6 + i * 1.9) * 24
    const rot = elapsed * (2.5 + (i % 4)) + i
    const col = CONFETTI_COLORS[i % CONFETTI_COLORS.length]
    const cw = 6 + (i % 4) * 2
    const ch = 3 + (i % 3) * 1.5

    ctx.save()
    ctx.globalAlpha = fadeIn * 0.85
    ctx.translate(px, py)
    ctx.rotate(rot)
    ctx.scale(1, Math.cos(elapsed * 6 + i))
    ctx.fillStyle = col
    ctx.fillRect(-cw / 2, -ch / 2, cw, ch)
    ctx.restore()
  }

  for (let i = 0; i < 14; i++) {
    const sx = x + hash1(i * 23.7) * w
    const sy = y + (1 - ((hash1(i * 13.1) + elapsed * 0.12) % 1)) * h
    const sz = 4 + (i % 3) * 2
    ctx.save()
    ctx.globalAlpha = fadeIn * (0.4 + Math.sin(elapsed * 4 + i) * 0.35)
    drawStarShape(ctx, sx, sy, sz, sz * 0.42, 4)
    ctx.fillStyle = '#fff2a6'
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

export function drawDefeatBackdrop(ctx: CanvasRenderingContext2D, rect: LayoutRect, elapsed: number) {
  const { x, y, width: w, height: h } = rect
  const cx = x + w / 2
  const cy = y + h * 0.5
  const creep = easeOutCubic(Math.min(1, elapsed / 0.75))
  const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.4)

  ctx.save()
  // Heavy grim slate-obsidian darkness
  ctx.fillStyle = `rgba(7, 6, 14, ${0.78 * creep})`
  ctx.fillRect(x, y, w, h)

  // Creeping crimson dread vignette pulsing from screen edges
  const vig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.16, cx, cy, Math.hypot(w, h) * 0.62)
  vig.addColorStop(0, 'rgba(20, 8, 16, 0)')
  vig.addColorStop(0.68, `rgba(92, 14, 28, ${(0.24 + pulse * 0.08) * creep})`)
  vig.addColorStop(1, `rgba(145, 16, 36, ${(0.58 + pulse * 0.12) * creep})`)
  ctx.fillStyle = vig
  ctx.fillRect(x, y, w, h)

  // Slow creeping bottom ash mist wave
  const fogH = h * 0.28
  const fog = ctx.createLinearGradient(0, y + h - fogH, 0, y + h)
  fog.addColorStop(0, 'rgba(18, 8, 18, 0)')
  fog.addColorStop(1, `rgba(38, 10, 18, ${0.78 * creep})`)
  ctx.fillStyle = fog
  ctx.fillRect(x, y + h - fogH, w, fogH)

  // Sinking ash flakes and dying red embers drifting downward
  for (let i = 0; i < 36; i++) {
    const isEmber = i % 5 === 0
    const speedY = isEmber ? 0.06 + hash1(i * 7.7) * 0.07 : 0.08 + hash1(i * 4.3) * 0.1
    const py = y + ((hash1(i * 19.3) + elapsed * speedY) % 1.1 - 0.05) * h
    const px = x + hash1(i * 8.1) * w + Math.sin(elapsed * 1.1 + i * 2.3) * 18
    const r = isEmber ? 2.2 : 2.5 + (i % 3) * 1.1

    ctx.save()
    ctx.globalAlpha = creep * (isEmber ? 0.55 + Math.sin(elapsed * 5 + i) * 0.3 : 0.34)
    ctx.beginPath()
    ctx.arc(px, py, r, 0, Math.PI * 2)
    ctx.fillStyle = isEmber ? '#ff5247' : '#8a8499'
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

export function drawResultHeadlineAnimated(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  title: string,
  sub: string,
  won: boolean,
  elapsed: number
) {
  const cx = rect.x + rect.width / 2
  const pop = won ? easeOutBack(Math.min(1, elapsed / 0.42)) : easeOutCubic(Math.min(1, elapsed / 0.5))
  const shakeX = !won && elapsed < 0.35 ? Math.sin(elapsed * 65) * (1 - elapsed / 0.35) * 6 : 0

  ctx.save()
  ctx.translate(cx + shakeX, rect.y + rect.height * 0.5)
  ctx.scale(won ? pop : 1, won ? pop : 1)
  ctx.translate(-cx, -(rect.y + rect.height * 0.5))

  if (won) {
    // Gleaming golden crown emblem above victory text
    const emblemSize = rect.height <= 48 ? 12 : 15
    drawShardMark(ctx, cx, rect.y - (rect.height <= 48 ? 8 : 10), emblemSize)
  } else {
    // Cracked somber crimson emblem above defeat text
    ctx.save()
    const ey = rect.y - (rect.height <= 48 ? 7 : 8)
    const er = rect.height <= 48 ? 11.5 : 14
    ctx.beginPath()
    ctx.arc(cx, ey, er, 0, Math.PI * 2)
    ctx.fillStyle = '#38121d'
    ctx.fill()
    ctx.strokeStyle = COLOR.enemy
    ctx.lineWidth = 2.2
    ctx.stroke()
    drawIcon(ctx, 'skull', cx, ey, er, '#ff8d99')
    // Fracture lightning crack across emblem
    ctx.beginPath()
    ctx.moveTo(cx - er * 0.7, ey - er * 0.85); ctx.lineTo(cx - 2, ey - 2); ctx.lineTo(cx + 3, ey + 2); ctx.lineTo(cx + er * 0.65, ey + er * 0.9)
    ctx.strokeStyle = '#ff4d63'
    ctx.lineWidth = 1.8
    ctx.stroke()
    ctx.restore()
  }

  drawResultHeadline(ctx, rect, title, sub, won)
  ctx.restore()
}

export function drawRewardRowAnimated(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: { icon?: IconName; portrait?: CanvasImageSource; title: string; detail: string; color: string; badge?: string },
  revealT: number
) {
  const t = Math.max(0, Math.min(1, revealT))
  if (t <= 0.01) return
  const slide = (1 - easeOutCubic(t)) * 22
  ctx.save()
  ctx.globalAlpha = Math.min(1, t * 1.4)
  ctx.translate(slide, 0)
  drawRewardRow(ctx, rect, o)
  // Brief celebratory gleam sweep as the reward locks in
  if (t > 0.2 && t < 0.95) {
    const u = (t - 0.2) / 0.75
    ctx.save()
    rr(ctx, rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 4, RADIUS.md)
    ctx.clip()
    const sx = rect.x - 40 + u * (rect.width + 80)
    const g = ctx.createLinearGradient(sx - 24, rect.y, sx + 24, rect.y + rect.height)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.34)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
    ctx.restore()
  }
  ctx.restore()
}

/** Victory modal 3-star Stage Mastery breakdown banner with animated reveal. */
export function drawVictoryMasteryAnimated(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  mastery: BattleMasteryEvaluation,
  revealT: number
) {
  const t = Math.max(0, Math.min(1, revealT))
  if (t <= 0.01) return
  const eased = easeOutCubic(t)
  const slide = (1 - eased) * 18

  ctx.save()
  ctx.globalAlpha = Math.min(1, t * 1.4)
  ctx.translate(slide, 0)
  const golden = mastery.totalStars === 3 || mastery.newlyEarnedStars > 0
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: golden ? '#35446b' : '#253459',
    fillBot: golden ? '#1c2645' : '#17213c',
    border: golden ? COLOR.accent : COLOR.outline,
    shadow: false
  })

  const { x, y, width: w, height: h } = rect
  const compact = h <= 48
  const topY = y + (compact ? 14 : 18)

  // 3 big stars on the left
  const starsW = drawStars(ctx, x + 12, topY, mastery.totalStars, 3, compact ? 12 : 14.5, 'left', COLOR.accent)
  const titleX = x + 12 + starsW + 10

  // Status badge on the right
  const badge = mastery.chestUnlockedNow
    ? { text: '3★ CHEST READY!', color: COLOR.accentText, bg: COLOR.accent }
    : mastery.newlyUnlockedMilestones.length > 0
      ? { text: `★ ${mastery.newlyUnlockedMilestones[0]}★ MILESTONE!`, color: COLOR.accentText, bg: COLOR.accentHi }
      : mastery.newlyEarnedStars > 0
        ? { text: `+${mastery.newlyEarnedStars} NEW ★`, color: '#072b16', bg: COLOR.good }
        : mastery.totalStars === 3
          ? { text: '3★ MASTERED', color: COLOR.accentHi, bg: '#2c2410' }
          : { text: `${mastery.totalStars}/3 ★`, color: COLOR.muted, bg: '#18213a' }
  const badgeW = drawChip(ctx, x + w - 10, topY - (compact ? 8 : 9), badge.text, {
    h: compact ? 16 : 18,
    size: compact ? 8.5 : 9.2,
    color: badge.color,
    bg: badge.bg,
    align: 'right'
  })

  drawText(ctx, `Stage Mastery ${mastery.totalStars}/3`, titleX, topY + 0.5, {
    size: compact ? 11.5 : 13,
    weight: 900,
    color: golden ? COLOR.accentHi : '#ffffff',
    maxW: Math.max(40, w - (titleX - x) - badgeW - 18),
    display: true,
    shadow: true
  })

  // Bottom 3-criteria breakdown strip
  const critY = y + h - (compact ? 12 : 15)
  const criteria = [
    { ok: mastery.cleared, text: 'Clear' },
    { ok: mastery.noKo, text: mastery.noKo ? '0 Hero KOs' : `${mastery.heroKoCount} Hero KO` },
    { ok: mastery.underPar, text: `${mastery.turnsTaken}/${mastery.turnPar} Turns` }
  ]
  const colW = (w - 24) / 3
  for (let i = 0; i < criteria.length; i++) {
    const c = criteria[i]
    const cx = x + 12 + i * colW
    drawText(ctx, `${c.ok ? '✓' : '✗'} ${c.text}`, cx, critY, {
      size: compact ? 9.5 : 10.5,
      weight: 800,
      color: c.ok ? '#8ef5b4' : '#ff9ca6',
      maxW: colW - 6
    })
  }

  ctx.restore()
}

/** Victory summary strip displaying each deployed hero's Lv.N, +XP gain, XP bar, and LEVEL UP! badge. */
export function drawHeroXpSummaryAnimated(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  gains: readonly BattleHeroXpGain[],
  portraits: Readonly<Record<string, CanvasImageSource | undefined>>,
  revealT: number
) {
  if (gains.length === 0) return
  const t = Math.max(0, Math.min(1, revealT))
  if (t <= 0.01) return
  const eased = easeOutCubic(t)
  const slide = (1 - eased) * 18

  ctx.save()
  ctx.globalAlpha = Math.min(1, t * 1.4)
  ctx.translate(slide, 0)
  drawSurface(ctx, rect, { r: RADIUS.md, lipH: 3, fill: '#26365c', fillBot: '#192340', shadow: false })

  const { x, y, width: w, height: h } = rect
  const faceH = h - 3
  const pad = 7
  const gap = 6
  const cols = gains.length
  const colW = (w - pad * 2 - gap * (cols - 1)) / cols
  const ps = Math.min(34, Math.max(22, faceH - 22))

  for (let i = 0; i < cols; i++) {
    const g = gains[i]
    const cx = x + pad + i * (colW + gap)
    const leveled = g.levelsGained > 0
    rr(ctx, cx, y + 4, colW, faceH - 8, RADIUS.sm)
    ctx.fillStyle = leveled ? '#2c3d68' : COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = leveled ? COLOR.accent : COLOR.outline
    ctx.lineWidth = leveled ? 1.8 : 1.5
    ctx.stroke()

    const px = cx + 5
    const py = y + 8
    drawPortraitTile(ctx, px, py, ps, portraits[g.uid] ?? portraits[g.heroId], {
      ring: leveled ? COLOR.accentHi : COLOR.ally,
      ringW: 2,
      r: 7
    })

    const tx = px + ps + 6
    const tw = Math.max(12, cx + colW - 5 - tx)
    drawText(ctx, `Lv.${g.newLevel}`, tx, py + 7, {
      size: 11,
      weight: 900,
      color: leveled ? COLOR.accentHi : '#ffffff',
      maxW: tw,
      display: true,
      shadow: true
    })
    drawText(ctx, `+${g.xpGained} XP`, tx, py + 19, {
      size: 10,
      weight: 800,
      color: '#7ef0ff',
      maxW: tw,
      display: true
    })
    if (leveled) {
      drawText(ctx, 'LEVEL UP!', tx, py + 30, {
        size: 8.5,
        weight: 900,
        color: COLOR.accentHi,
        maxW: tw,
        display: true,
        shadow: true
      })
    }

    const ratio = g.isMaxLevel ? 1 : (g.xpForNext > 0 ? Math.min(1, g.currentXp / g.xpForNext) : 1)
    drawBar(
      ctx,
      cx + 5,
      y + faceH - 10,
      Math.max(12, colW - 10),
      5,
      ratio * eased,
      leveled || g.isMaxLevel ? COLOR.accent : COLOR.ap,
      '#0b1020'
    )
  }

  ctx.restore()
}

// =========================================================================
// HERO ASCENSION MERGE CEREMONY & RARE EQUIP FANFARE
// =========================================================================

/** Total length of the ascension / equip fanfare before it auto-dismisses. */
export const FANFARE_DURATION = 4.2

export interface FanfareDrawOpts {
  readonly kind: 'ascend' | 'equip'
  readonly elapsed: number
  readonly title: string
  readonly subtitle: string
  readonly accent: string
  readonly portrait?: CanvasImageSource
  /** Ascension only: new star count and the skill it unlocked. */
  readonly stars?: 1 | 2 | 3 | 4
  readonly skill?: { readonly tier: 1 | 2 | 3 | 4; readonly name: string; readonly desc: string; readonly vfx: SkillSpec['vfx']; readonly skillId: string }
  /** Equip only: the item being equipped. */
  readonly item?: { readonly slot: EquipSlot; readonly equipId: string; readonly accentHex: string; readonly rarityLabel: string }
}

function fanfareCard(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, accent: string, portrait: CanvasImageSource | undefined, alpha: number) {
  ctx.save()
  ctx.globalAlpha = alpha
  rr(ctx, cx - w / 2, cy - h / 2, w, h, 12)
  const g = ctx.createLinearGradient(0, cy - h / 2, 0, cy + h / 2)
  g.addColorStop(0, '#3a4c78')
  g.addColorStop(1, '#141c33')
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = accent
  ctx.stroke()
  if (portrait) {
    const ps = Math.min(w, h) * 0.86
    ctx.save()
    rr(ctx, cx - w / 2 + 4, cy - h / 2 + 4, w - 8, h - 8, 9)
    ctx.clip()
    ctx.drawImage(portrait, cx - ps / 2, cy - ps / 2 - h * 0.04, ps, ps)
    ctx.restore()
  }
  ctx.restore()
}

/**
 * Full-screen ceremony: for 'ascend', three ghost copies fly in and fuse in a light beam into the
 * upgraded hero card, stars pop in, then the newly unlocked skill slides up; for 'equip' an
 * Epic/Legendary item bursts onto a rarity sunburst with a shimmer sweep.
 */
export function drawFanfare(ctx: CanvasRenderingContext2D, rect: LayoutRect, o: FanfareDrawOpts) {
  const { x, y, width: w, height: h } = rect
  const t = o.elapsed
  const cx = x + w / 2
  const compact = h < 520 || w < 560
  const cy = y + h * (compact ? 0.40 : 0.38)
  const fadeIn = Math.min(1, t / 0.25)
  const fadeOut = Math.min(1, Math.max(0, (FANFARE_DURATION - t) / 0.4))
  const a = fadeIn * fadeOut
  const fuseT = o.kind === 'ascend' ? 0.75 : 0.18

  ctx.save()
  ctx.fillStyle = `rgba(6, 9, 20, ${0.80 * a})`
  ctx.fillRect(x, y, w, h)

  // Rotating rarity/tier sunburst after the fusion moment
  const burst = Math.max(0, Math.min(1, (t - fuseT) / 0.35))
  if (burst > 0) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(t * 0.3)
    const maxR = Math.hypot(w, h) * 0.6
    const rays = 16
    for (let i = 0; i < rays; i++) {
      const a0 = (i / rays) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, maxR * easeOutCubic(burst), a0, a0 + (Math.PI / rays) * 0.6)
      ctx.closePath()
      const rg = ctx.createRadialGradient(0, 0, 10, 0, 0, maxR)
      rg.addColorStop(0, `${o.accent}66`)
      rg.addColorStop(1, `${o.accent}00`)
      ctx.globalAlpha = a
      ctx.fillStyle = rg
      ctx.fill()
    }
    ctx.restore()
  }

  const cardW = compact ? 104 : 136
  const cardH = cardW * 1.32

  if (o.kind === 'ascend') {
    // Phase 1: three ghost copies converge, spinning, trailing light
    if (t < fuseT) {
      const u = easeOutCubic(t / fuseT)
      const starts: readonly (readonly [number, number])[] = [[-w * 0.42, -h * 0.1], [w * 0.42, -h * 0.1], [0, h * 0.5]]
      for (let i = 0; i < 3; i++) {
        const sx = cx + starts[i][0] * (1 - u)
        const sy = cy + starts[i][1] * (1 - u)
        ctx.save()
        ctx.translate(sx, sy)
        ctx.rotate((1 - u) * (i - 1) * 1.4)
        fanfareCard(ctx, 0, 0, cardW * 0.82, cardH * 0.82, o.accent, o.portrait, a * (0.45 + 0.4 * u))
        ctx.restore()
        // energy trail
        ctx.save()
        ctx.globalAlpha = a * 0.5
        ctx.strokeStyle = o.accent
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(sx, sy)
        ctx.lineTo(cx + starts[i][0] * (1 - u * 0.6), cy + starts[i][1] * (1 - u * 0.6))
        ctx.stroke()
        ctx.restore()
      }
    }
    // Phase 2: fusion beam + white flash
    const beamT = (t - fuseT + 0.12) / 0.7
    if (beamT > 0 && beamT < 1) {
      const bw = cardW * 0.9 * Math.sin(beamT * Math.PI)
      const bg = ctx.createLinearGradient(cx - bw / 2, 0, cx + bw / 2, 0)
      bg.addColorStop(0, 'rgba(255,255,255,0)')
      bg.addColorStop(0.5, `rgba(255, 246, 210, ${0.9 * a})`)
      bg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = bg
      ctx.fillRect(cx - bw / 2, y, bw, h)
    }
    const flash = t > fuseT ? Math.max(0, 1 - (t - fuseT) / 0.3) : 0
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 250, 225, ${0.55 * flash * a})`
      ctx.fillRect(x, y, w, h)
    }
  }

  // Phase 3: hero card / item pops in
  const popT = Math.max(0, (t - fuseT) / 0.45)
  if (popT > 0) {
    const pop = easeOutBack(popT)
    ctx.save()
    ctx.translate(cx, cy + Math.sin(t * 2.2) * 3)
    ctx.scale(pop, pop)
    if (o.kind === 'ascend') {
      fanfareCard(ctx, 0, 0, cardW, cardH, o.accent, o.portrait, a)
    } else if (o.item) {
      ctx.globalAlpha = a
      ctx.beginPath()
      ctx.arc(0, 0, cardW * 0.52, 0, Math.PI * 2)
      const ig = ctx.createRadialGradient(0, 0, 4, 0, 0, cardW * 0.52)
      ig.addColorStop(0, '#2a3760')
      ig.addColorStop(1, '#0f1528')
      ctx.fillStyle = ig
      ctx.fill()
      ctx.lineWidth = 4
      ctx.strokeStyle = o.accent
      ctx.stroke()
      drawEquipIcon(ctx, o.item.slot, o.item.equipId, o.item.accentHex, 0, 0, cardW * 0.36)
      // diagonal shimmer sweep across the medallion
      const sweep = ((t - fuseT) * 0.8) % 1.6 - 0.3
      ctx.save()
      ctx.beginPath()
      ctx.arc(0, 0, cardW * 0.5, 0, Math.PI * 2)
      ctx.clip()
      const sx = (sweep - 0.5) * cardW * 1.6
      const sg = ctx.createLinearGradient(sx - 18, -cardW, sx + 18, cardW)
      sg.addColorStop(0, 'rgba(255,255,255,0)')
      sg.addColorStop(0.5, 'rgba(255,255,255,0.55)')
      sg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = sg
      ctx.fillRect(-cardW, -cardW, cardW * 2, cardW * 2)
      ctx.restore()
    }
    ctx.restore()

    // Stars pop in one by one under the card
    if (o.kind === 'ascend' && o.stars) {
      const starY = cy + cardH / 2 + (compact ? 16 : 22)
      const size = compact ? 18 : 24
      const gap = size * 1.25
      for (let i = 0; i < o.stars; i++) {
        const st = Math.max(0, Math.min(1, (t - fuseT - 0.25 - i * 0.16) / 0.3))
        if (st <= 0) continue
        const s = easeOutBack(st)
        const sx = cx + (i - (o.stars - 1) / 2) * gap
        ctx.save()
        ctx.globalAlpha = a
        ctx.translate(sx, starY)
        ctx.scale(s, s)
        drawStarShape(ctx, 0, 0, size * 0.54, size * 0.25)
        ctx.fillStyle = COLOR.accent
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = COLOR.outline
        ctx.stroke()
        ctx.restore()
      }
    }
  }

  // Titles
  const textT = Math.max(0, Math.min(1, (t - fuseT - 0.1) / 0.35))
  if (textT > 0) {
    const ty = cy - cardH / 2 - (compact ? 34 : 46)
    ctx.save()
    ctx.globalAlpha = a * textT
    drawText(ctx, o.title, cx, ty - 14 * (1 - textT), { size: compact ? 22 : 30, display: true, align: 'center', color: o.accent, stroke: true, upper: true, spacing: 1.5, maxW: w - 24 })
    drawText(ctx, o.subtitle, cx, ty + (compact ? 22 : 28), { size: compact ? 12 : 14, align: 'center', color: COLOR.text, shadow: true, maxW: w - 24 })
    ctx.restore()
  }

  // Newly unlocked skill showcase slides up
  if (o.kind === 'ascend' && o.skill) {
    const sT = Math.max(0, Math.min(1, (t - fuseT - 0.85) / 0.45))
    if (sT > 0) {
      const pw = Math.min(w - 32, compact ? 300 : 380)
      const ph = compact ? 62 : 74
      const px = cx - pw / 2
      const py = cy + cardH / 2 + (compact ? 38 : 52) + (1 - easeOutCubic(sT)) * 40
      ctx.save()
      ctx.globalAlpha = a * sT
      rr(ctx, px, py, pw, ph, 12)
      ctx.fillStyle = '#121a30ee'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = TIER_COLOR[o.skill.tier]
      ctx.stroke()
      const ir = ph * 0.32
      ctx.beginPath()
      ctx.arc(px + ph / 2, py + ph / 2, ir + 4, 0, Math.PI * 2)
      ctx.fillStyle = '#0b1020'
      ctx.fill()
      drawSkillIcon(ctx, o.skill.vfx, o.skill.skillId, px + ph / 2, py + ph / 2, ir)
      drawText(ctx, 'NEW SKILL UNLOCKED', px + ph, py + ph * 0.26, { size: 10, color: TIER_COLOR[o.skill.tier], spacing: 1.2 })
      drawText(ctx, o.skill.name, px + ph, py + ph * 0.50, { size: compact ? 14 : 16, display: true, maxW: pw - ph - 12 })
      drawText(ctx, o.skill.desc, px + ph, py + ph * 0.76, { size: 10.5, weight: 600, color: COLOR.muted, maxW: pw - ph - 12 })
      ctx.restore()
    }
  }

  // Rising sparkles
  for (let i = 0; i < 22; i++) {
    const sx = x + hash1(i * 9.7) * w
    const sy = y + (1 - ((hash1(i * 3.3) + t * (0.12 + hash1(i * 1.7) * 0.1)) % 1)) * h
    ctx.save()
    ctx.globalAlpha = a * burst * (0.35 + Math.sin(t * 5 + i) * 0.3)
    drawStarShape(ctx, sx, sy, 5 + (i % 3) * 2, 2, 4)
    ctx.fillStyle = i % 3 === 0 ? '#ffffff' : o.accent
    ctx.fill()
    ctx.restore()
  }

  if (t > 1.6) {
    ctx.globalAlpha = a * (0.5 + Math.sin(t * 4) * 0.25)
    drawText(ctx, 'Tap to continue', cx, y + h - (compact ? 22 : 34), { size: 11, align: 'center', color: COLOR.muted })
  }
  ctx.restore()
}
