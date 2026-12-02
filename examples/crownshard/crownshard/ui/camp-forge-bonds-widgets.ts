import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { ActiveBattleBondPair, EquipFamily, EquipSlot, PackPityStatus, PackSpec, Rarity, TacticCardSpec } from '../types.ts'
import { formatCompactBondChip, formatSquadBondChip } from '../hero-bonds.ts'
import { RARITY_META } from '../data.ts'
import { EQUIP_FAMILY_META } from '../equip-families.ts'
import { EPIC_PITY_THRESHOLD, LEGENDARY_PITY_THRESHOLD } from '../forge.ts'
import { RECOMMENDED_MIN_TACTIC_DECK } from '../passives.ts'
import type { TacticDeckCurve } from '../passives.ts'
import type { HeroSubSpec } from '../sub-specializations.ts'
import { COLOR, RADIUS } from './tokens.ts'
import { drawChip, drawText, drawOverline, drawSurface, rr, drawFocusRing, measureText, drawApCrystal, drawCornerRibbon, drawFacetedGem, draw3DCoin, drawBar, drawCurrencyBadge, drawPortraitTile, drawIcon } from './primitives.ts'
import { drawEquipIcon } from './illustrations.ts'

/** Header bar for the 3-Star Mastery Path Picker in Camp Squad. */
export function drawSubSpecHeader(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: { needsChoice: boolean; activeTitle?: string; animTime?: number; tier?: 3 | 4; locked?: boolean }
) {
  const { x, y, width: w, height: h } = rect
  const cy = y + h * 0.5
  const tier = o.tier ?? 3
  if (o.needsChoice) {
    const pulse = 0.5 + 0.5 * Math.sin((o.animTime ?? 0) * 4.5)
    const badgeW = drawChip(ctx, x, y + (h - 15) * 0.5, tier === 4 ? 'PICK 4★ CAPSTONE!' : 'PICK 3★ BRANCH!', {
      h: 15,
      size: 8.5,
      color: COLOR.accentText,
      bg: pulse > 0.5 ? COLOR.accentHi : COLOR.accent,
      border: COLOR.outline
    })
    const hintX = x + badgeW + 6
    const hintW = w - badgeW - 8
    if (hintW > 52) {
      drawText(ctx, tier === 4 ? 'Permanent 4★ evolution choice' : 'Permanent 3★ class split', hintX, cy + 0.5, {
        size: 9.5,
        weight: 700,
        color: '#ffe8a3',
        maxW: hintW
      })
    }
    return
  }
  drawOverline(ctx, tier === 4 ? '4★ Capstone' : '3★ Class Branch', x, cy, w * 0.58)
  if (o.activeTitle) {
    drawText(ctx, `${o.activeTitle}${o.locked ? ' · Locked' : ''}`, x + w, cy + 0.5, {
      size: 9,
      weight: 700,
      color: COLOR.accentHi,
      align: 'right',
      maxW: w * 0.54
    })
  }
}

/** Selectable 3-Star/4-Star Evolution Card (sq-subspec-0 / sq-subspec-1) for Camp Squad. */
export function drawSubSpecCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  spec: Pick<HeroSubSpec, 'title' | 'roleTag' | 'summary' | 'statSummary' | 'accentHex' | 'ultimate'>,
  st: CanvasWidgetDrawState,
  o: { active: boolean; needsChoice: boolean; animTime?: number }
) {
  const { x, width: w, height: h } = rect
  const lockedOut = !o.active && st.disabled
  const pressed = st.pressed && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = h - (pressed ? 2 : 0)
  const hot = (st.hovered || st.focused) && !st.disabled
  const r = RADIUS.md
  const pulse = o.needsChoice ? 0.5 + 0.5 * Math.sin((o.animTime ?? 0) * 4.5) : 0

  ctx.save()
  if (lockedOut) ctx.globalAlpha *= 0.48
  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: pressed ? 1 : 3,
    fill: o.active ? '#4a3d1f' : lockedOut ? '#1a2338' : hot ? '#364a78' : '#253459',
    fillBot: o.active ? '#2b2210' : lockedOut ? '#121828' : '#18223d',
    rim: o.active ? COLOR.accentHi : lockedOut ? '#ffffff22' : o.needsChoice ? (pulse > 0.45 ? COLOR.accentHi : spec.accentHex) : hot ? spec.accentHex + 'cc' : spec.accentHex + '66',
    shadow: false
  })

  if (o.active) {
    rr(ctx, x + 1.5, y + 1.5, w - 3, drawH - 3, Math.max(2, r - 1.5))
    ctx.strokeStyle = COLOR.accent
    ctx.lineWidth = 2.4
    ctx.stroke()
  } else if (o.needsChoice) {
    rr(ctx, x + 2, y + 2, w - 4, drawH - 4, Math.max(2, r - 2))
    ctx.strokeStyle = pulse > 0.5 ? COLOR.accent + 'cc' : spec.accentHex + '88'
    ctx.lineWidth = 1.6
    ctx.stroke()
  }

  const faceH = Math.max(12, drawH - (pressed ? 1 : 3))
  // Left accent strip
  rr(ctx, x + 3, y + 5, 3.5, Math.max(8, faceH - 10), 2)
  ctx.fillStyle = o.active ? COLOR.accentHi : lockedOut ? '#60708e' : spec.accentHex
  ctx.fill()

  const padL = 11
  const padR = 7
  const tx = x + padL
  const right = x + w - padR
  const compact = faceH < 56

  // Row 1: Mastery Title + ACTIVE/LOCKED badge (or roleTag on wide cards)
  const topY = y + (compact ? 11 : 13)
  let rightUsed = 0
  if (o.active) {
    rightUsed = drawChip(ctx, right, topY - 7, 'LOCKED IN', {
      h: 14,
      size: 7.5,
      color: COLOR.accentText,
      bg: COLOR.accentHi,
      border: COLOR.outline,
      align: 'right'
    }) + 4
  } else if (lockedOut) {
    rightUsed = drawChip(ctx, right, topY - 7, 'SEALED', {
      h: 14,
      size: 7.5,
      color: COLOR.muted,
      bg: '#101829',
      border: '#ffffff24',
      align: 'right'
    }) + 4
  } else if (w >= 210) {
    rightUsed = drawChip(ctx, right, topY - 7, spec.roleTag.toUpperCase(), {
      h: 14,
      size: 7,
      color: spec.accentHex,
      bg: '#121b33',
      border: spec.accentHex + '66',
      align: 'right'
    }) + 4
  }
  drawText(ctx, spec.title, tx, topY, {
    size: compact ? 11 : 12,
    weight: 900,
    color: o.active ? '#fff5d1' : '#ffffff',
    maxW: Math.max(28, right - tx - rightUsed),
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  // Row 2: Stat bonus pill
  const midY = y + (compact ? faceH * 0.5 : faceH * 0.49)
  const pillH = compact ? 14 : 15
  drawChip(ctx, tx, midY - pillH * 0.5, spec.statSummary, {
    h: pillH,
    size: compact ? 7.5 : 8,
    color: spec.accentHex,
    bg: '#111a30',
    border: spec.accentHex + '77'
  })

  // Row 3: Ultimate skill name & concise summary
  const botY = y + faceH - (compact ? 8 : 10)
  const ultLine = w >= 225
    ? `★ ${spec.ultimate.name}: ${spec.summary}`
    : `★ ${spec.ultimate.name}`
  drawText(ctx, ultLine, tx, botY, {
    size: compact ? 8.5 : 9.5,
    weight: 700,
    color: o.active ? '#ffe8a8' : '#cfe0ff',
    maxW: Math.max(30, right - tx)
  })

  ctx.restore()
  if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Curated Tactic Deck Builder header showing Deck: N/12 and AP cost curve. */
export function drawTacticDeckHeader(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  curve: TacticDeckCurve,
  ownedCount: number
) {
  const { x, y, width: w, height: h } = rect
  const cy = y + h / 2
  const healthy = curve.total >= RECOMMENDED_MIN_TACTIC_DECK && curve.total <= curve.max
  const deckColor = healthy ? COLOR.good : COLOR.accentHi

  let cx = x + 2
  cx += drawChip(ctx, cx, cy - 11, `DECK: ${curve.total} / ${curve.max}`, {
    h: 22,
    size: 10.5,
    color: healthy ? '#072e17' : COLOR.accentText,
    bg: deckColor,
    border: COLOR.outline
  }) + 8

  if (cx + 78 < x + w) {
    cx += drawChip(ctx, cx, cy - 10, `OWNED ${ownedCount}`, {
      h: 20,
      size: 9.5,
      color: COLOR.muted,
      bg: COLOR.wellDeep,
      border: COLOR.outline
    }) + 6
  }
  if (cx + 80 < x + w) {
    cx += drawChip(ctx, cx, cy - 10, `AVG ${curve.avgCost.toFixed(1)} AP`, {
      h: 20,
      size: 9.5,
      color: COLOR.ap,
      bg: '#14294a',
      border: COLOR.outline
    }) + 8
  }

  // AP curve pills [0 AP, 1 AP, 2+ AP]
  const buckets: readonly [string, number, string][] = [
    ['0 AP', curve.byCost[0], '#6ee09e'],
    ['1 AP', curve.byCost[1], '#69c2ff'],
    ['2+ AP', curve.byCost[2], '#d482ff']
  ]
  for (const [lbl, cnt, col] of buckets) {
    const label = `${lbl}: ${cnt}`
    const estW = measureText(ctx, label, 9, 800, true) + 14
    if (cx + estW > x + w - 4) break
    cx += drawChip(ctx, cx, cy - 9.5, label, {
      h: 19,
      size: 9,
      color: col,
      bg: COLOR.wellDeep,
      border: COLOR.outline
    }) + 5
  }
}

/** Curated Tactic Deck toggleable card row in Camp. */
export function drawTacticDeckCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: { spec: TacticCardSpec; inDeck: boolean },
  st: CanvasWidgetDrawState
) {
  const meta = RARITY_META[o.spec.rarity]
  const { x, width: w, height: h } = rect
  const pressed = st.pressed
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(12, h - (pressed ? 2 : 0))
  const hot = st.hovered || st.focused
  const r = RADIUS.md

  ctx.save()
  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: pressed ? 1 : 3,
    fill: o.inDeck ? (hot ? '#425d94' : '#334a7a') : (hot ? '#2d3b5e' : '#202b47'),
    fillBot: o.inDeck ? '#23355c' : '#161e36',
    rim: o.inDeck ? COLOR.good + 'aa' : '#ffffff1c',
    shadow: false
  })
  if (o.inDeck) {
    rr(ctx, x + 2, y + 2, w - 4, drawH - 4, Math.max(1, r - 2))
    ctx.strokeStyle = COLOR.good
    ctx.lineWidth = 2
    ctx.stroke()
  }

  const faceH = drawH - (pressed ? 1 : 3)
  const cy = y + faceH / 2
  // AP crystal on left
  drawApCrystal(ctx, x + 20, cy, Math.min(13, faceH * 0.32), true, `${o.spec.cost}`)

  const tx = x + 38
  const right = x + w - 9
  const badgeText = o.inDeck ? 'IN DECK' : 'BENCH'
  const badgeW = 58
  const twoLine = faceH >= 40
  drawText(ctx, o.spec.name, tx, twoLine ? y + faceH * 0.34 : cy, {
    size: 12,
    weight: 900,
    color: o.inDeck ? '#ffffff' : COLOR.muted,
    maxW: Math.max(40, right - tx - badgeW - 6),
    display: true,
    shadow: o.inDeck
  })
  if (twoLine) {
    drawText(ctx, o.spec.desc, tx, y + faceH * 0.72, {
      size: 9.5,
      weight: 600,
      color: o.inDeck ? '#d2e0ff' : COLOR.faint,
      maxW: Math.max(40, right - tx - 4)
    })
  }
  drawChip(ctx, right, twoLine ? y + 6 : cy - 8.5, badgeText, {
    h: 17,
    size: 8.5,
    color: o.inDeck ? '#072e17' : COLOR.muted,
    bg: o.inDeck ? COLOR.good : COLOR.wellDeep,
    border: COLOR.outline,
    align: 'right'
  })
  drawCornerRibbon(ctx, x, y, w, faceH + 1, r, meta.hex, 12)
  ctx.restore()
  if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Tactile foil-wrapped game Booster Pack card with bold 3D price button & rarity ribbon. */
export function drawBoosterPack(ctx: CanvasRenderingContext2D, rect: LayoutRect, pack: PackSpec, st: CanvasWidgetDrawState, gold: number) {
  const affordable = !st.disabled
  const pressed = st.pressed && affordable
  const lift = st.disabled ? 0 : pressed ? 2 : st.hovered ? -4 : 0
  const { x, width: w, height: h } = rect
  const y = rect.y + lift
  const r = RADIUS.lg
  const hot = (st.hovered || st.focused) && affordable
  const lip = pressed ? 1 : 4

  ctx.save()
  ctx.save()
  ctx.shadowColor = hot ? pack.accentHex : '#05081499'
  ctx.shadowBlur = hot ? 18 : 10
  ctx.shadowOffsetY = 5
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = COLOR.outline
  ctx.fill()
  ctx.restore()

  // Extruded lip
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = '#12182b'
  ctx.fill()

  const faceH = h - lip
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + faceH)
  g.addColorStop(0, pack.accentHex)
  g.addColorStop(0.55, '#2b3c66')
  g.addColorStop(1, '#18223d')
  ctx.fillStyle = g
  ctx.fill()

  // Animated diagonal foil glint
  ctx.save()
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  ctx.clip()
  const t = (performance.now() / 2400) % 1
  const sx = x - w + t * w * 3
  const sheen = ctx.createLinearGradient(sx, y, sx + w * 0.5, y + faceH)
  sheen.addColorStop(0, '#ffffff00')
  sheen.addColorStop(0.5, hot ? '#ffffff38' : '#ffffff1a')
  sheen.addColorStop(1, '#ffffff00')
  ctx.fillStyle = sheen
  ctx.fillRect(x, y, w, faceH)
  ctx.restore()

  // Corner rarity ribbon + thick dark ink border
  drawCornerRibbon(ctx, x, y, w, faceH + 1, r, pack.accentHex, 20)
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.4
  ctx.stroke()

  const priceH = 28
  const tall = faceH >= 116
  const artCy = tall ? y + (faceH - priceH - 42) * 0.46 + 4 : y + faceH / 2
  const artS = tall ? Math.min(w * 0.16, (faceH - priceH - 42) * 0.28) : Math.min(faceH * 0.32, 20)
  const artCx = tall ? x + w / 2 : x + 16 + artS * 1.25

  // Fan of dark-outlined stylized cards (side cards behind, hero gem card in front!)
  for (const i of [-1, 1, 0]) {
    ctx.save()
    ctx.translate(artCx + i * artS * 0.56, artCy + Math.abs(i) * artS * 0.12)
    ctx.rotate(i * 0.22)
    rr(ctx, -artS * 0.64, -artS, artS * 1.28, artS * 2, artS * 0.2)
    ctx.fillStyle = i === 0 ? pack.accentHex : '#43588a'
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2
    ctx.stroke()
    if (i === 0) {
      drawFacetedGem(ctx, 0, 0, artS * 0.48, '#ffffff', pack.accentHex)
    }
    ctx.restore()
  }

  if (tall) {
    drawText(ctx, pack.name, x + w / 2, y + faceH - priceH - 34, {
      size: 15,
      weight: 900,
      align: 'center',
      maxW: w - 16,
      display: true,
      stroke: true,
      strokeWidth: 2.8
    })
    drawText(ctx, pack.subtitle, x + w / 2, y + faceH - priceH - 16, { size: 10.5, weight: 700, color: '#dce6ff', align: 'center', maxW: w - 12 })

    // Chunky 3D coin price button
    const py = y + faceH - priceH - 8
    const label = affordable ? `${pack.cost}` : `Need ${pack.cost - gold}g`
    rr(ctx, x + 12, py, w - 24, priceH, priceH / 2)
    ctx.fillStyle = affordable ? COLOR.accentLip : '#12182b'
    ctx.fill()
    rr(ctx, x + 13, py + 1, w - 26, priceH - 4, priceH / 2 - 1)
    const pg = ctx.createLinearGradient(0, py, 0, py + priceH)
    pg.addColorStop(0, affordable ? (hot ? '#fff09c' : COLOR.accentHi) : '#314066')
    pg.addColorStop(1, affordable ? COLOR.accentLo : '#1f2a47')
    ctx.fillStyle = pg
    ctx.fill()
    rr(ctx, x + 12.5, py + 0.5, w - 25, priceH - 1, priceH / 2)
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2
    ctx.stroke()

    const tw = measureText(ctx, label, 13, 900, true) + 20
    const sx2 = x + w / 2 - tw / 2
    draw3DCoin(ctx, sx2 + 7, py + (priceH - 2) / 2, 7.5)
    drawText(ctx, label, sx2 + 19, py + (priceH - 2) / 2 + 0.5, {
      size: 13,
      weight: 900,
      color: affordable ? COLOR.accentText : COLOR.muted,
      maxW: w - 46,
      display: true
    })
  } else {
    const label = `${pack.cost}g`
    const pw = Math.max(58, measureText(ctx, label, 11.5, 900, true) + 28)
    const ph = 26
    const px = x + w - pw - 10
    const py = y + (faceH - ph) / 2
    const tx = artCx + artS * 1.45
    const textMax = Math.max(36, px - tx - 8)
    drawText(ctx, pack.name, tx, y + faceH / 2 - 8, { size: 13, weight: 900, maxW: textMax, display: true, stroke: true, strokeWidth: 2.2 })
    drawText(ctx, pack.subtitle, tx, y + faceH / 2 + 8, { size: 10, weight: 700, color: '#d0dcf5', maxW: textMax })

    rr(ctx, px, py, pw, ph, ph / 2)
    ctx.fillStyle = affordable ? COLOR.accentLip : COLOR.wellDeep
    ctx.fill()
    rr(ctx, px + 1, py + 1, pw - 2, ph - 3, ph / 2 - 1)
    ctx.fillStyle = affordable ? (hot ? COLOR.accentHi : COLOR.accent) : '#2a3759'
    ctx.fill()
    rr(ctx, px + 0.5, py + 0.5, pw - 1, ph - 1, ph / 2)
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    draw3DCoin(ctx, px + 12, py + ph / 2 - 0.5, 6.5)
    drawText(ctx, label, px + 22, py + ph / 2, { size: 11.5, weight: 900, color: affordable ? COLOR.accentText : COLOR.muted, display: true })
  }
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, h, r)
}

/**
 * Visible Pack Pity Counter banner showing remaining packs until guaranteed Epic+ and Legendary drops
 * with crisp segmented progress bars.
 */
export function drawPityBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  pity: PackPityStatus,
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  if (w < 40 || h < 18) return

  const epicRatio = Math.max(0, Math.min(1, pity.packsSinceEpic / EPIC_PITY_THRESHOLD))
  const legRatio = Math.max(0, Math.min(1, pity.packsSinceLegendary / LEGENDARY_PITY_THRESHOLD))
  const epicHot = pity.epicIn <= 1
  const legHot = pity.legendaryIn <= 1

  ctx.save()
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 2,
    fill: '#232d52',
    fillBot: '#151c36',
    rim: legHot ? '#ffcb5788' : epicHot ? '#c87dff88' : '#7590c844',
    shadow: false
  })

  const padX = compact ? 10 : 14
  const epicWord = pity.epicIn === 1 ? 'pack' : 'packs'
  const legWord = pity.legendaryIn === 1 ? 'pack' : 'packs'
  const headline = compact
    ? `Epic in ${pity.epicIn} ${epicWord} · Leg in ${pity.legendaryIn} ${legWord}`
    : `Pity Guarantee: Epic in ${pity.epicIn} ${epicWord} · Legendary in ${pity.legendaryIn} ${legWord}`

  const barRowY = y + h - 14
  const headlineY = y + (h >= 36 ? 12 : h * 0.34)
  drawText(ctx, headline, x + padX, headlineY, {
    size: compact ? 10 : 11,
    weight: 900,
    color: legHot ? '#ffe078' : epicHot ? '#e5bfff' : '#dce6ff',
    maxW: w - padX * 2,
    display: true,
    shadow: true
  })

  const halfGap = compact ? 10 : 18
  const colW = Math.max(40, (w - padX * 2 - halfGap) / 2)
  const labelW = compact ? 52 : 76

  // Epic segmented meter
  const ex = x + padX
  drawText(ctx, compact ? `EP ${pity.packsSinceEpic}/${EPIC_PITY_THRESHOLD}` : `EPIC ${pity.packsSinceEpic}/${EPIC_PITY_THRESHOLD}`, ex, barRowY + 4, {
    size: 9.5,
    weight: 900,
    color: epicHot ? '#f0ccff' : '#c87dff',
    display: true,
    maxW: labelW
  })
  const eBarW = Math.max(24, colW - labelW - 4)
  drawBar(ctx, ex + labelW + 2, barRowY, eBarW, 8, epicRatio, '#c87dff', COLOR.wellDeep, Math.min(10, EPIC_PITY_THRESHOLD))

  // Legendary segmented meter
  const lx = ex + colW + halfGap
  drawText(ctx, compact ? `LG ${pity.packsSinceLegendary}/${LEGENDARY_PITY_THRESHOLD}` : `LEG ${pity.packsSinceLegendary}/${LEGENDARY_PITY_THRESHOLD}`, lx, barRowY + 4, {
    size: 9.5,
    weight: 900,
    color: legHot ? '#fff0a6' : '#ffcb57',
    display: true,
    maxW: labelW
  })
  const lBarW = Math.max(24, colW - labelW - 4)
  drawBar(ctx, lx + labelW + 2, barRowY, lBarW, 8, legRatio, '#ffcb57', COLOR.wellDeep, 8)

  ctx.restore()
}

/** Armory Forge currency strip showing current Arcane Dust and Hero Shards balances. */
export function drawForgeBalanceBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  dust: number,
  shards: number,
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  if (w < 40 || h < 20) return
  const cy = y + h / 2

  ctx.save()
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 2,
    fill: '#232e54',
    fillBot: '#151c36',
    rim: '#8c69d666',
    shadow: false
  })

  let cx = x + 8
  const badgeH = Math.min(26, h - 6)
  cx += drawCurrencyBadge(ctx, cx, cy, compact ? `${dust}` : `${dust} Dust`, 'dust', badgeH) + 8
  cx += drawCurrencyBadge(ctx, cx, cy, compact ? `${shards}` : `${shards} Shards`, 'shards', badgeH) + 10

  const remW = x + w - cx - 10
  if (!compact && remW > 120) {
    drawText(ctx, 'Salvage gear → Dust · Heroes / Max ★ → Shards', cx, cy + 0.5, {
      size: 10,
      weight: 700,
      color: COLOR.muted,
      maxW: remW
    })
  }
  ctx.restore()
}

/** Armory Forge craftable Hero / Equipment recipe card. */
export function drawForgeRecipeCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    kind: 'hero' | EquipSlot
    rarity: Rarity
    name: string
    subtitle: string
    refId: string
    accentHex?: string
    portrait?: CanvasImageSource
    ownedCount: number
    maxed?: boolean
    cost: number
    currency: 'dust' | 'shards'
    affordable: boolean
    equipFamily?: EquipFamily
  },
  st?: CanvasWidgetDrawState
) {
  const meta = RARITY_META[o.rarity]
  const { x, y, width: w, height: h } = rect
  const hot = Boolean(st?.hovered || st?.focused)
  const r = RADIUS.md

  ctx.save()
  drawSurface(ctx, rect, {
    r,
    lipH: 3,
    fill: hot ? '#3a4d7a' : '#2a385e',
    fillBot: '#1c2642',
    rim: o.affordable ? meta.hex + '66' : '#ffffff14',
    shadow: false
  })

  const faceH = h - 3
  const is = Math.min(faceH - 10, 38)
  const ix = x + 6
  const iy = y + (faceH - is) / 2

  if (o.kind === 'hero') {
    drawPortraitTile(ctx, ix, iy, is, o.portrait, { ring: meta.hex, ringW: 2, r: 8 })
  } else {
    rr(ctx, ix, iy, is, is, RADIUS.sm)
    const ig = ctx.createLinearGradient(0, iy, 0, iy + is)
    ig.addColorStop(0, meta.hex + 'aa')
    ig.addColorStop(1, '#141c33')
    ctx.fillStyle = ig
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    drawEquipIcon(ctx, o.kind, o.refId, o.accentHex ?? meta.hex, ix + is / 2, iy + is / 2, is * 0.36)
  }

  const tx = ix + is + 9
  const right = x + w - 10
  const statusText = o.maxed ? 'MAX ★' : o.ownedCount > 0 ? `Owned x${o.ownedCount}` : 'Unowned'
  const statusColor = o.maxed ? '#7ae7ff' : o.ownedCount > 0 ? '#b8ffd6' : COLOR.accentHi
  const statusBg = o.maxed ? '#13314a' : o.ownedCount > 0 ? '#143627' : '#362712'

  const twoLine = faceH >= 40
  const chipY = y + faceH / 2 - (twoLine ? 16 : 8)
  let rightUsed = 0
  rightUsed += drawChip(ctx, right, chipY, statusText, {
    h: 16, size: 8.5, color: statusColor, bg: statusBg, border: COLOR.outline, align: 'right'
  }) + 4
  rightUsed += drawChip(ctx, right - rightUsed, chipY, meta.short, {
    h: 16, size: 8.5, color: meta.hex, bg: COLOR.wellDeep, border: COLOR.outline, align: 'right'
  }) + 4
  if (o.equipFamily) {
    const fam = EQUIP_FAMILY_META[o.equipFamily]
    const famLabel = w >= 340 ? fam.shortLabel : fam.compactLabel
    const famEstW = measureText(ctx, famLabel, 8, 800, true) + 12
    if (right - rightUsed - tx - famEstW >= 72) {
      rightUsed += drawChip(ctx, right - rightUsed, chipY, famLabel, {
        h: 16, size: 8, color: fam.accentHex, bg: fam.bgHex, border: fam.accentHex + '88', align: 'right'
      }) + 4
    }
  }

  drawText(ctx, o.name, tx, y + faceH / 2 - (twoLine ? 8 : 0), {
    size: 12,
    weight: 900,
    color: '#ffffff',
    maxW: Math.max(30, right - tx - rightUsed - 2),
    display: true,
    shadow: true
  })

  if (twoLine) {
    drawText(ctx, o.subtitle, tx, y + faceH / 2 + 8.5, {
      size: 10,
      weight: 600,
      color: COLOR.muted,
      maxW: Math.max(40, right - tx)
    })
  }

  drawCornerRibbon(ctx, x, y, w, faceH + 1, r, meta.hex, 12)
  ctx.restore()
}

/**
 * Compact Camp Squad Bonds summary pill/strip showing active bonded pairs in the current squad.
 * Strictly clamped to `rect.width` so narrow mobile viewports never clip or overflow.
 */
export function drawSquadBondsStrip(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  pairs: readonly ActiveBattleBondPair[],
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  if (w < 60 || h < 18) return
  const hasPairs = pairs.length > 0

  rr(ctx, x, y, w, h, RADIUS.sm)
  ctx.fillStyle = hasPairs ? '#2c1c39e6' : '#161e34d8'
  ctx.fill()
  ctx.strokeStyle = hasPairs ? '#ff8ec488' : '#4a5c8a66'
  ctx.lineWidth = 1.4
  ctx.stroke()

  const midY = y + h * 0.5
  const padX = compact ? 7 : 9
  drawIcon(ctx, 'heart', x + padX + 5, midY, compact ? 10 : 11, hasPairs ? '#ff8ec4' : '#7c8db5')
  const title = compact ? 'BONDS' : 'SQUAD BONDS'
  const titleSize = compact ? 8.5 : 9
  const titleW = Math.round(measureText(ctx, title, titleSize, 900, true))
  drawText(ctx, title, x + padX + 14, midY + 0.5, {
    size: titleSize,
    weight: 900,
    color: hasPairs ? '#ffb5db' : COLOR.muted,
    display: true
  })

  let cx = x + padX + 14 + titleW + (compact ? 6 : 9)
  const rightEdge = x + w - padX
  const availW = rightEdge - cx
  if (availW <= 20) return

  if (!hasPairs) {
    const hint = compact
      ? 'Deploy heroes together to forge Bonds'
      : 'Deploy heroes together to forge Bonds (+5% ATK/DEF assist)'
    drawText(ctx, hint, cx, midY + 0.5, {
      size: compact ? 9 : 10,
      weight: 600,
      color: COLOR.faint,
      maxW: availW
    })
    return
  }

  const chipH = Math.min(18, h - 5)
  const chipY = Math.round(midY - chipH * 0.5)
  let shown = 0
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i]
    const label = compact ? formatCompactBondChip(p) : formatSquadBondChip(p)
    const chipW = Math.round(measureText(ctx, label, compact ? 8 : 8.5, 900, true) + 12)
    const remainingPairs = pairs.length - (i + 1)
    const reserveOverflow = remainingPairs > 0 ? 30 : 0
    if (cx + chipW + reserveOverflow > rightEdge) {
      if (shown === 0) {
        const fallbackText = formatCompactBondChip(p)
        drawText(ctx, fallbackText, cx, midY + 0.5, {
          size: 8.5,
          weight: 900,
          color: '#ffd1e8',
          maxW: rightEdge - cx,
          display: true
        })
      } else {
        const moreLabel = `+${pairs.length - shown}`
        const moreW = Math.round(measureText(ctx, moreLabel, 8, 900, true) + 10)
        if (cx + moreW <= rightEdge) {
          drawChip(ctx, cx, chipY, moreLabel, {
            h: chipH,
            size: 8,
            color: '#ffd1e8',
            bg: '#4f1838',
            border: '#ff8ec4'
          })
        }
      }
      break
    }
    const isRank3 = p.rank >= 3
    const drawn = drawChip(ctx, cx, chipY, label, {
      h: chipH,
      size: compact ? 8 : 8.5,
      color: isRank3 ? '#ffe89c' : '#ffd4ea',
      bg: isRank3 ? '#66430a' : '#5e1a40',
      border: isRank3 ? '#ffd978' : '#ff8ec4'
    })
    cx += drawn + 5
    shown++
  }
}
