import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { EquipFamily, EquipSlot, EquipmentSpec, HeroSpec, OwnedHeroCard, Rarity } from '../types.ts'
import { ARMORY_STAT_ORDER, formatStatDelta, formatStatValue } from '../armory-diff.ts'
import type { EquipmentStatDiff } from '../armory-diff.ts'
import { RARITY_META } from '../data.ts'
import { EQUIP_FAMILY_META, getEquipFamily, getHeroEquipFamily } from '../equip-families.ts'
import { GEAR_SET_SPECS, getEquipSetSpec } from '../gear-sets.ts'
import type { GearSetProgress } from '../gear-sets.ts'
import { MAX_EQUIP_UPGRADE, formatUpgradedEquipSummary, normalizeEquipUpgradeLevel } from '../gear-upgrade.ts'
import type { EquipUpgradePreview } from '../gear-upgrade.ts'
import { heroLevelProgress } from '../leveling.ts'
import { getEquipEffect } from '../passives.ts'
import type { EquipEffectSpec } from '../passives.ts'
import { COLOR, RADIUS } from './tokens.ts'
import { drawIcon, drawText, drawCurrencyBadge, drawSurface, rr, drawPortraitTile, drawBar, drawStars, drawChip, drawFocusRing, measureText, drawWell, drawCornerRibbon, fitWithin } from './primitives.ts'
import { drawEquipIcon } from './illustrations.ts'

// ===========================================================================
// Vanguard Camp (Chunky Currency Counters, Character Roster, Armory, Packs)
// ===========================================================================

export function drawCampHeader(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  gold: number,
  deckValue: number,
  compact: boolean,
  forgeBalances?: { dust: number; shards: number }
) {
  const { x, y, width: w, height: h } = rect
  const cy = y + h / 2
  const title = compact && w < 165 ? 'Camp' : 'Vanguard Camp'

  // Bold emblem disc + dark-outlined title
  ctx.beginPath()
  ctx.arc(x + 16, cy, 13, 0, Math.PI * 2)
  const g = ctx.createLinearGradient(0, cy - 13, 0, cy + 13)
  g.addColorStop(0, COLOR.accentHi)
  g.addColorStop(1, COLOR.accentLo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()
  drawIcon(ctx, 'camp', x + 16, cy, 14, COLOR.accentText)

  const tw = drawText(ctx, title, x + 36, cy + 0.5, {
    size: compact ? 16 : 20,
    weight: 900,
    display: true,
    maxW: Math.max(40, w - 40),
    stroke: true,
    strokeWidth: 3.2
  })
  let cx = x + 36 + tw + 14
  if (cx + 76 > x + w) return
  cx += drawCurrencyBadge(ctx, cx, cy, `${gold}`, 'coin', 28) + 8
  if (forgeBalances && !compact && cx + 150 < x + w) {
    cx += drawCurrencyBadge(ctx, cx, cy, `${forgeBalances.dust}`, 'dust', 26) + 8
    if (cx + 76 < x + w) {
      cx += drawCurrencyBadge(ctx, cx, cy, `${forgeBalances.shards}`, 'shards', 26) + 8
    }
  }
  if (!compact && cx + 106 < x + w) {
    drawCurrencyBadge(ctx, cx, cy, `${deckValue}g`, 'deck', 26)
  }
}

export function drawChapterPicker(ctx: CanvasRenderingContext2D, rect: LayoutRect, label: string, sub: string) {
  const { x, y, width: w, height: h } = rect
  drawText(ctx, sub, x + w / 2, y + h * 0.28, { size: 9.5, weight: 900, color: COLOR.accentHi, align: 'center', upper: true, spacing: 1, maxW: w, display: true })
  drawText(ctx, label, x + w / 2, y + h * 0.70, { size: 13, weight: 900, align: 'center', maxW: w, display: true, stroke: true, strokeWidth: 2 })
}

function drawLockMedallion(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius = 7.5) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  const g = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius)
  g.addColorStop(0, COLOR.accentHi)
  g.addColorStop(1, COLOR.accentLo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.stroke()
  drawIcon(ctx, 'lock', cx, cy + 0.5, radius * 1.12, COLOR.accentText)
  ctx.restore()
}

export function drawHeroRosterCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    hero: OwnedHeroCard
    spec: HeroSpec
    portrait?: CanvasImageSource
    inSquad: boolean
    copies: number
    need: number
    readyMerge: boolean
    token?: boolean
    locked?: boolean
    subSpecTitle?: string
    needsSubSpec?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const meta = RARITY_META[o.spec.rarity]
  const isLocked = o.locked ?? Boolean(o.hero.locked)
  const { x, width: w, height: h } = rect
  const pressed = st.pressed
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = h - (pressed ? 2 : 0)
  const hot = st.hovered || st.focused
  const r = RADIUS.md

  ctx.save()
  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: pressed ? 1 : 3,
    fill: st.selected ? '#4c659e' : hot ? '#3d5180' : '#2d3b61',
    fillBot: st.selected ? '#2e406e' : '#1e2845',
    rim: st.selected ? COLOR.accentHi : isLocked ? COLOR.accent + '88' : '#ffffff24',
    shadow: false
  })
  if (st.selected) {
    rr(ctx, x + 2, y + 2, w - 4, drawH - 4, Math.max(1, r - 2))
    ctx.strokeStyle = COLOR.accent
    ctx.lineWidth = 2.2
    ctx.stroke()
  }

  const faceH = drawH - (pressed ? 1 : 3)
  const prog = heroLevelProgress(o.hero.level, o.hero.xp)
  const lvText = `Lv.${prog.level}`
  if (o.token) {
    const ps = Math.min(w - 10, faceH - 20)
    const px = x + (w - ps) / 2
    drawPortraitTile(ctx, px, y + 3, ps, o.portrait, { ring: isLocked ? COLOR.accent : meta.hex, ringW: 2 })
    drawBar(ctx, px + 2, y + 3 + ps + 1.5, Math.max(8, ps - 4), 3.5, prog.ratio, prog.isMaxLevel ? COLOR.accent : COLOR.ap, COLOR.wellDeep)
    drawStars(ctx, x + w / 2, y + faceH - 6.5, o.hero.stars, 4, 7.5, 'center')
    drawChip(ctx, x + 3, y + 3, lvText, { h: 13, size: 7.5, color: '#a8f2ff', bg: '#102442e8', border: COLOR.outline })
    if (o.inSquad) {
      ctx.beginPath()
      ctx.arc(x + w - 8, y + 8, 5, 0, Math.PI * 2)
      ctx.fillStyle = COLOR.good
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    if (o.readyMerge || o.needsSubSpec) {
      ctx.beginPath()
      ctx.arc(x + w - 8, y + 20, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = o.needsSubSpec ? COLOR.accentHi : COLOR.accent
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    if (isLocked) {
      drawLockMedallion(ctx, x + w - 9, y + faceH - 18, 6.5)
    }
    ctx.restore()
    if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
    return
  }

  const ps = faceH - 10
  drawPortraitTile(ctx, x + 6, y + 5, ps, o.portrait, { ring: isLocked ? COLOR.accent : meta.hex, ringW: 2 })
  if (isLocked) {
    drawLockMedallion(ctx, x + 6 + ps - 4, y + 5 + ps - 4, 7)
  }
  const tx = x + ps + 14
  const right = x + w - 10
  let rightUsed = 0
  if (o.inSquad) {
    rightUsed += drawChip(ctx, right, y + faceH * 0.28 - 8, 'SQUAD', { h: 16, size: 8, color: '#072e17', bg: COLOR.good, border: COLOR.outline, align: 'right' }) + 4
  }
  rightUsed += drawChip(ctx, right - rightUsed, y + faceH * 0.28 - 8, lvText, {
    h: 16,
    size: 8.5,
    color: prog.isMaxLevel ? COLOR.accentHi : '#8ef5ff',
    bg: '#132b4f',
    border: COLOR.outline,
    align: 'right'
  }) + 4
  drawText(ctx, o.spec.name, tx, y + faceH * 0.28, { size: 13, weight: 900, maxW: Math.max(12, right - tx - rightUsed), display: true, stroke: true, strokeWidth: 2 })
  const sw = drawStars(ctx, tx, y + faceH * 0.62, o.hero.stars, 4, 8.5)
  const famMeta = EQUIP_FAMILY_META[getHeroEquipFamily(o.spec.id)]
  let starCursor = tx + sw + 6
  const famLabel = w >= 245 ? famMeta.shortLabel : famMeta.compactLabel
  const famEstW = measureText(ctx, famLabel, 7.5, 900, true) + 12
  if (starCursor + famEstW + 34 < right) {
    starCursor += drawChip(ctx, starCursor, y + faceH * 0.62 - 7, famLabel, {
      h: 14,
      size: 7.5,
      color: famMeta.accentHex,
      bg: famMeta.bgHex,
      border: famMeta.accentHex + '88'
    }) + 5
  }
  if (o.needsSubSpec) {
    drawChip(ctx, right, y + faceH * 0.62 - 7, o.hero.stars >= 4 && o.hero.subSpecId ? '4★ PICK!' : '3★ PICK!', {
      h: 14,
      size: 7.5,
      color: COLOR.accentText,
      bg: COLOR.accent,
      border: COLOR.outline,
      align: 'right'
    })
  } else if (o.hero.stars < 4 && o.need > 0 && (o.hero.stars < 3 || o.readyMerge || o.copies > 1)) {
    const bx = starCursor + 2
    const bw = Math.max(0, right - bx - 30)
    if (bw > 16) drawBar(ctx, bx, y + faceH * 0.62 - 3, bw, 6, o.copies / o.need, o.readyMerge ? COLOR.accent : COLOR.ally)
    drawText(ctx, `${o.copies}/${o.need}`, right, y + faceH * 0.62 + 0.5, { size: 9.5, weight: 900, color: o.readyMerge ? COLOR.accentHi : COLOR.muted, align: 'right', display: true })
  } else if (o.subSpecTitle) {
    drawText(ctx, o.subSpecTitle.toUpperCase(), right, y + faceH * 0.62 + 0.5, {
      size: 8.5,
      weight: 900,
      color: COLOR.accentHi,
      align: 'right',
      maxW: Math.max(24, right - starCursor - 4),
      display: true
    })
  } else {
    drawText(ctx, 'MAX', right, y + faceH * 0.62 + 0.5, { size: 9.5, weight: 900, color: COLOR.accentHi, align: 'right', display: true })
  }
  const xpBarW = Math.max(0, right - tx)
  if (xpBarW > 18) {
    drawBar(ctx, tx, y + faceH - 6.5, xpBarW, 4, prog.ratio, prog.isMaxLevel ? COLOR.accent : COLOR.ap, COLOR.wellDeep)
  }
  ctx.restore()
  if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
}

export function drawHeroHeader(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: { name: string; title: string; stars: number; rarity: Rarity; power: number; portrait?: CanvasImageSource; inSquad: boolean; level?: number; xp?: number; locked?: boolean; equipFamily?: EquipFamily; gearSets?: readonly GearSetProgress[]; hasSubSpec?: boolean; needsSubSpec?: boolean }
) {
  const meta = RARITY_META[o.rarity]
  const prog = heroLevelProgress(o.level, o.xp)
  const { x, y, width: w, height: h } = rect
  const ps = h
  drawPortraitTile(ctx, x, y, ps, o.portrait, { ring: o.locked ? COLOR.accent : meta.hex, ringW: 2.5, bg: '#3e598c' })
  if (o.locked) {
    drawLockMedallion(ctx, x + ps - 5, y + ps - 5, 7.5)
  }
  const tx = x + ps + 12
  const powerW = 86
  const midRight = x + w - powerW
  const lvLabel = `Lv.${prog.level}`
  const lvW = drawChip(ctx, midRight, y + h * 0.24 - 8.5, lvLabel, {
    h: 17,
    size: 9.5,
    color: prog.isMaxLevel ? COLOR.accentHi : '#8ef5ff',
    bg: '#132b4f',
    border: COLOR.outline,
    align: 'right'
  })
  drawText(ctx, o.name, tx, y + h * 0.24, { size: 18, weight: 900, maxW: Math.max(20, midRight - tx - lvW - 6), display: true, stroke: true, strokeWidth: 3 })
  const sw = drawStars(ctx, tx, y + h * 0.58, o.stars, 4, 11.5)
  let cx = tx + sw + 8
  cx += drawChip(ctx, cx, y + h * 0.58 - 8.5, o.title, {
    h: 17,
    size: 9.5,
    color: o.hasSubSpec ? COLOR.accentHi : '#ffffff',
    bg: o.hasSubSpec ? '#3a2d14' : '#2c3d66',
    border: o.hasSubSpec ? COLOR.accent : COLOR.outline
  }) + 5
  if (o.equipFamily) {
    const fam = EQUIP_FAMILY_META[o.equipFamily]
    const famFullW = measureText(ctx, fam.shortLabel, 9, 800, true) + 14
    const famCompactW = measureText(ctx, fam.compactLabel, 8.5, 800, true) + 12
    if (cx + famFullW < midRight) {
      cx += drawChip(ctx, cx, y + h * 0.58 - 8.5, fam.shortLabel, { h: 17, size: 9, color: fam.accentHex, bg: fam.bgHex, border: fam.accentHex + '99' }) + 5
    } else if (cx + famCompactW < midRight) {
      cx += drawChip(ctx, cx, y + h * 0.58 - 8.5, fam.compactLabel, { h: 17, size: 8.5, color: fam.accentHex, bg: fam.bgHex, border: fam.accentHex + '99' }) + 5
    }
  }
  if (o.gearSets && o.gearSets.length > 0) {
    const topSet = o.gearSets[0]
    const setChipLabel = `${Math.min(topSet.equippedCount, topSet.requiredCount)}/${topSet.requiredCount} ${topSet.spec.tag}`
    const setChipW = measureText(ctx, setChipLabel, 8.5, 900, true) + 14
    if (cx + setChipW < midRight) {
      cx += drawChip(ctx, cx, y + h * 0.58 - 8.5, setChipLabel, {
        h: 17,
        size: 8.5,
        color: topSet.active ? topSet.spec.accentHex : COLOR.muted,
        bg: topSet.active ? topSet.spec.bgHex : COLOR.wellDeep,
        border: topSet.active ? topSet.spec.accentHex + 'cc' : topSet.spec.accentHex + '66'
      }) + 5
    }
  }
  if (cx + 64 < midRight) {
    cx += drawChip(ctx, cx, y + h * 0.58 - 8.5, meta.label, { h: 17, size: 9.5, color: meta.hex, bg: COLOR.wellDeep, border: COLOR.outline }) + 5
  }
  if (o.locked && cx + 60 < midRight) {
    drawChip(ctx, cx, y + h * 0.58 - 8.5, 'LOCKED', { h: 17, size: 9, icon: 'lock', color: COLOR.accentText, bg: COLOR.accent, border: COLOR.outline })
  }

  // Compact XP progress bar + readout along the bottom edge of the inspector header
  const xpText = prog.isMaxLevel ? 'MAX LV' : `${prog.xp}/${prog.xpForNext} XP`
  const xpTextW = Math.round(measureText(ctx, xpText, 9, 800, true)) + 4
  const xpBarW = Math.max(0, midRight - tx - xpTextW - 6)
  if (xpBarW > 18) {
    drawBar(ctx, tx, y + h - 7, xpBarW, 5.5, prog.ratio, prog.isMaxLevel ? COLOR.accent : COLOR.ap, COLOR.wellDeep)
  }
  drawText(ctx, xpText, midRight, y + h - 4, {
    size: 9,
    weight: 800,
    color: prog.isMaxLevel ? COLOR.accentHi : '#8ef5ff',
    align: 'right',
    display: true
  })

  // Power crest badge on right
  const pw = 76
  rr(ctx, x + w - pw, y + 2, pw, h - 4, 10)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  drawText(ctx, 'POWER', x + w - pw / 2, y + h * 0.3, { size: 9, weight: 900, color: COLOR.muted, align: 'center', spacing: 1, display: true })
  drawText(ctx, `${o.power}`, x + w - pw / 2, y + h * 0.68, { size: 19, weight: 900, color: COLOR.accentHi, align: 'center', display: true, stroke: true, strokeWidth: 2.6 })
}

export function drawEquipFamilyPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  family: EquipFamily,
  o: { prefix?: string; countText?: string; compact?: boolean } = {}
) {
  const fam = EQUIP_FAMILY_META[family]
  const { x, y, width: w, height: h } = rect
  ctx.save()
  rr(ctx, x, y, w, h, RADIUS.sm)
  ctx.fillStyle = fam.bgHex
  ctx.fill()
  ctx.strokeStyle = fam.accentHex + 'aa'
  ctx.lineWidth = 1.6
  ctx.stroke()

  const label = o.compact && w < 126 ? fam.compactLabel : fam.shortLabel
  const mainText = o.prefix ? `${o.prefix}${label}` : label
  if (o.countText && w >= 120) {
    const cntW = measureText(ctx, o.countText, 9, 800, true) + 10
    drawText(ctx, mainText, x + 8, y + h / 2 + 0.5, {
      size: o.compact ? 9.5 : 10,
      weight: 900,
      color: fam.accentHex,
      maxW: Math.max(24, w - cntW - 12),
      display: true
    })
    drawText(ctx, o.countText, x + w - 8, y + h / 2 + 0.5, {
      size: 9,
      weight: 800,
      color: COLOR.muted,
      align: 'right',
      maxW: cntW,
      display: true
    })
  } else {
    drawText(ctx, mainText, x + w / 2, y + h / 2 + 0.5, {
      size: o.compact ? 9.5 : 10,
      weight: 900,
      color: fam.accentHex,
      align: 'center',
      maxW: Math.max(20, w - 10),
      display: true
    })
  }
  ctx.restore()
}

/**
 * Compact active/partial 2-piece gear set banner for Camp Armory & Squad inspector.
 * Highlights active `2/2` set perks with themed accents, or shows `1/2` progress hints cleanly
 * on both desktop and narrow mobile viewports (`375x667`, `390x844`, `844x390`).
 */
export function drawGearSetBanner(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  progress: readonly GearSetProgress[],
  compact = false
) {
  const { x, y, width: w, height: h } = rect
  if (w < 60 || h < 16 || progress.length === 0) return

  const primary = progress[0]
  const isActive = primary.active
  const accent = primary.spec.accentHex
  const bg = isActive ? primary.spec.bgHex : '#141d36'

  ctx.save()
  rr(ctx, x, y, w, h, RADIUS.sm)
  ctx.fillStyle = bg
  ctx.fill()
  ctx.strokeStyle = isActive ? accent + 'cc' : accent + '55'
  ctx.lineWidth = isActive ? 1.6 : 1.2
  ctx.stroke()

  // Crisp left accent bar
  rr(ctx, x + 3, y + 3, 3, Math.max(8, h - 6), 1.5)
  ctx.fillStyle = isActive ? accent : accent + '88'
  ctx.fill()

  const cy = y + h / 2
  const chipH = Math.min(16, h - 4)
  let cx = x + 10
  const maxRight = x + w - 8

  const badgeText = isActive
    ? `2/2 ${primary.spec.tag}`
    : `${primary.equippedCount}/${primary.requiredCount} ${primary.spec.tag}`
  const badgeW = drawChip(ctx, cx, cy - chipH / 2, badgeText, {
    h: chipH,
    size: compact ? 8 : 8.5,
    color: isActive ? accent : '#cfdcf5',
    bg: isActive ? '#0c1324aa' : '#0f162b',
    border: isActive ? accent + 'bb' : accent + '66'
  })
  cx += badgeW + 6

  // If no set is active and hero has a second partial 1/2 set, show its pill too if plenty of room
  if (!isActive && progress.length > 1 && w >= 310) {
    const second = progress[1]
    const secText = `${second.equippedCount}/${second.requiredCount} ${second.spec.tag}`
    const secEstW = measureText(ctx, secText, compact ? 8 : 8.5, 900, true) + 12
    if (cx + secEstW + 80 < maxRight) {
      cx += drawChip(ctx, cx, cy - chipH / 2, secText, {
        h: chipH,
        size: compact ? 8 : 8.5,
        color: second.spec.accentHex,
        bg: '#0f162b',
        border: second.spec.accentHex + '66'
      }) + 6
    }
  }

  const availW = maxRight - cx
  if (availW >= 36) {
    const detailText = isActive
      ? compact || w < 380
        ? `★ ${primary.spec.perkName}: ${primary.spec.shortPerk}`
        : `★ ${primary.spec.name} (${primary.spec.perkName}): ${primary.spec.shortPerk}`
      : compact || w < 380
        ? `1 more ${primary.spec.shortName} -> ${primary.spec.perkName}`
        : `Equip 1 more ${primary.spec.shortName} piece for ${primary.spec.perkName} (${primary.spec.shortPerk})`
    drawText(ctx, detailText, cx, cy + 0.5, {
      size: compact || w < 380 ? 9 : 10,
      weight: isActive ? 800 : 700,
      color: isActive ? '#f4f8ff' : COLOR.muted,
      maxW: availW,
      display: isActive,
      shadow: isActive
    })
  }
  ctx.restore()
}

export function drawEquipCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    slot: EquipSlot
    spec?: EquipmentSpec
    effect?: EquipEffectSpec
    ownerText?: string
    equippedOnSelected?: boolean
    upgradeLevel?: number
    locked?: boolean
    incompatible?: boolean
    incompatibleLabel?: string
    showFamilyBadge?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const spec = o.spec
  const effect = o.effect ?? (spec ? getEquipEffect(spec.id) ?? undefined : undefined)
  const meta = spec ? RARITY_META[spec.rarity] : undefined
  const upLvl = normalizeEquipUpgradeLevel(o.upgradeLevel)
  const isMaxUp = upLvl >= MAX_EQUIP_UPGRADE
  const isLocked = Boolean(o.locked)
  const isIncompatible = Boolean(o.incompatible)
  const { x, width: w, height: h } = rect
  const pressed = st.pressed && !isIncompatible
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = h - (pressed ? 2 : 0)
  const hot = st.hovered || st.focused
  const r = RADIUS.md
  const on = st.selected || o.equippedOnSelected

  const narrowSlot = w < 138
  ctx.save()
  if (!spec) {
    drawWell(ctx, { x, y, width: w, height: drawH }, r)
    const slotName = o.slot[0].toUpperCase() + o.slot.slice(1)
    if (narrowSlot) {
      const cy = y + drawH * 0.38
      ctx.beginPath()
      ctx.arc(x + w / 2, cy, 11, 0, Math.PI * 2)
      ctx.fillStyle = hot ? '#364975' : '#1d2742'
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.6
      ctx.stroke()
      drawIcon(ctx, 'plus', x + w / 2, cy, 10, hot ? COLOR.accentHi : COLOR.muted)
      drawText(ctx, slotName, x + w / 2, y + drawH - 10, { size: 10, weight: 800, color: COLOR.muted, align: 'center', maxW: w - 8, display: true })
    } else {
      const is = Math.min(drawH - 14, 32)
      ctx.beginPath()
      ctx.arc(x + 8 + is / 2, y + drawH / 2, is / 2, 0, Math.PI * 2)
      ctx.fillStyle = hot ? '#364975' : '#1d2742'
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.6
      ctx.stroke()
      drawIcon(ctx, 'plus', x + 8 + is / 2, y + drawH / 2, is * 0.45, hot ? COLOR.accentHi : COLOR.muted)
      drawText(ctx, `Empty ${slotName}`, x + is + 16, y + drawH / 2 - (drawH >= 42 ? 7 : 0), { size: 12, weight: 800, color: COLOR.muted, maxW: w - is - 22, display: true })
      if (drawH >= 42) drawText(ctx, 'Browse Armory', x + is + 16, y + drawH / 2 + 8, { size: 10, weight: 700, color: COLOR.faint, maxW: w - is - 22 })
    }
    ctx.restore()
    if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
    return
  }

  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: pressed ? 1 : 3,
    fill: isIncompatible ? (hot ? '#242b42' : '#1c2236') : on ? '#4a5f94' : hot ? '#3d507d' : '#2c3a61',
    fillBot: isIncompatible ? '#141828' : on ? '#2d3f6b' : '#1d2745',
    rim: isIncompatible ? '#ff6b7a44' : isLocked ? COLOR.accent + '99' : '#ffffff24',
    shadow: false
  })
  if (on || isLocked) {
    rr(ctx, x + 2, y + 2, w - 4, drawH - 4, Math.max(1, r - 2))
    ctx.strokeStyle = isIncompatible ? '#ff6b7a66' : on ? COLOR.accent : COLOR.accent + '88'
    ctx.lineWidth = on ? 2 : 1.5
    ctx.stroke()
  }

  const faceH = drawH - (pressed ? 1 : 3)
  const setSpec = getEquipSetSpec(spec.id)
  if (narrowSlot) {
    const is = Math.min(faceH - 22, 24)
    const ix = x + (w - is) / 2
    const iy = y + 4
    rr(ctx, ix, iy, is, is, 6)
    const ig = ctx.createLinearGradient(0, iy, 0, iy + is)
    ig.addColorStop(0, (meta?.hex ?? '#888888') + 'aa')
    ig.addColorStop(1, '#141c33')
    ctx.fillStyle = ig
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawEquipIcon(ctx, spec.slot, spec.id, spec.accentHex, ix + is / 2, iy + is / 2, is * 0.36)
    if (isLocked) {
      drawLockMedallion(ctx, x + 10, y + 10, 6.2)
    } else if (setSpec) {
      const tagEstW = measureText(ctx, setSpec.tag, 7, 900, true) + 8
      if (ix - (x + 4) >= tagEstW + 2) {
        drawChip(ctx, x + 4, y + 4, setSpec.tag, {
          h: 13,
          size: 7,
          color: setSpec.accentHex,
          bg: setSpec.bgHex,
          border: setSpec.accentHex + 'aa'
        })
      }
    }
    if (upLvl > 0) {
      drawChip(ctx, x + w - 4, y + 12, `+${upLvl}`, {
        h: 13,
        size: 8.5,
        color: isMaxUp ? '#fff099' : '#ffd278',
        bg: isMaxUp ? '#4f3108' : '#3a240e',
        border: isMaxUp ? '#ffcb57' : '#e89835',
        align: 'right'
      })
    }
    drawText(ctx, spec.name, x + w / 2, y + faceH - 9, {
      size: 10,
      weight: 900,
      align: 'center',
      maxW: w - 8,
      display: true,
      shadow: true
    })
    drawCornerRibbon(ctx, x, y, w, faceH + 1, r, meta?.hex ?? '#888', 11)
    ctx.restore()
    if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
    return
  }
  const is = Math.min(faceH - 10, 38)
  const ix = x + 6
  const iy = y + (faceH - is) / 2
  ctx.save()
  if (isIncompatible) ctx.globalAlpha = 0.58
  rr(ctx, ix, iy, is, is, RADIUS.sm)
  const ig = ctx.createLinearGradient(0, iy, 0, iy + is)
  ig.addColorStop(0, (meta?.hex ?? '#888888') + 'aa')
  ig.addColorStop(1, '#141c33')
  ctx.fillStyle = ig
  ctx.fill()
  ctx.strokeStyle = isIncompatible ? '#ff6b7a88' : isLocked ? COLOR.accent : COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawEquipIcon(ctx, spec.slot, spec.id, spec.accentHex, ix + is / 2, iy + is / 2, is * 0.36)
  ctx.restore()
  if (isLocked) {
    drawLockMedallion(ctx, ix + is - 3, iy + is - 3, 7)
  }

  const tx = ix + is + 9
  const right = x + w - 9
  const twoLine = faceH >= 38
  const threeLine = Boolean(effect) && faceH >= 47
  const chipY = threeLine ? y + 4 : y + faceH / 2 - (twoLine ? 16 : 8.5)
  const famMeta = EQUIP_FAMILY_META[getEquipFamily(spec.id)]

  let rightUsed = 0
  if (isIncompatible) {
    const lockText = w < 248 ? famMeta.compactLabel : (o.incompatibleLabel ?? `${famMeta.shortLabel} only`)
    rightUsed += drawChip(ctx, right, chipY, lockText, {
      h: 16,
      size: 8.5,
      icon: 'lock',
      color: '#ff9ca6',
      bg: '#381622',
      border: '#ff576899',
      align: 'right'
    }) + 4
  } else if (o.ownerText) {
    rightUsed += drawChip(ctx, right, chipY, fitWithin(ctx, o.ownerText, 56, 9.5), {
      h: 16,
      size: 9,
      color: o.ownerText === 'Bag' ? COLOR.muted : '#ffffff',
      bg: o.ownerText === 'Bag' ? COLOR.wellDeep : COLOR.allyDark,
      border: COLOR.outline,
      align: 'right'
    }) + 4
  } else if (on) {
    const chkY = threeLine ? y + 12 : y + faceH / 2 - (twoLine ? 8 : 0)
    ctx.beginPath()
    ctx.arc(right - 8, chkY, 8, 0, Math.PI * 2)
    ctx.fillStyle = COLOR.accent
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawIcon(ctx, 'check', right - 8, chkY, 9, COLOR.accentText)
    rightUsed += 22
  }

  if (upLvl > 0) {
    rightUsed += drawChip(ctx, right - rightUsed, chipY, `+${upLvl}`, {
      h: 16,
      size: 9,
      color: isMaxUp ? '#fff099' : '#ffd278',
      bg: isMaxUp ? '#4f3108' : '#3a240e',
      border: isMaxUp ? '#ffcb57' : '#e89835',
      align: 'right'
    }) + 4
  }

  if (setSpec) {
    const setEstW = measureText(ctx, setSpec.tag, 7.5, 900, true) + 12
    if (right - rightUsed - tx - setEstW >= 56) {
      rightUsed += drawChip(ctx, right - rightUsed, chipY, setSpec.tag, {
        h: 16,
        size: 7.5,
        color: isIncompatible ? '#9eb0cf' : setSpec.accentHex,
        bg: isIncompatible ? '#1d2438' : setSpec.bgHex,
        border: isIncompatible ? '#5c6a8888' : setSpec.accentHex + 'bb',
        align: 'right'
      }) + 4
    }
  }

  const showFam = o.showFamilyBadge !== false && !isIncompatible
  if (showFam) {
    const famLabel = w >= 290 ? famMeta.shortLabel : famMeta.compactLabel
    const famEstW = measureText(ctx, famLabel, 8, 800, true) + 14
    if (right - rightUsed - tx - famEstW >= 68) {
      rightUsed += drawChip(ctx, right - rightUsed, chipY, famLabel, {
        h: 16,
        size: 8,
        color: famMeta.accentHex,
        bg: famMeta.bgHex,
        border: famMeta.accentHex + '88',
        align: 'right'
      }) + 4
    }
  }

  const nameY = threeLine ? y + 11.5 : y + faceH / 2 - (twoLine ? 8 : 0)
  const statDesc = upLvl > 0 ? formatUpgradedEquipSummary(spec, upLvl) : spec.desc
  drawText(ctx, spec.name, tx, nameY, {
    size: 12,
    weight: 900,
    color: isIncompatible ? '#9eb0cf' : COLOR.text,
    maxW: Math.max(36, right - tx - rightUsed - 2),
    display: true,
    shadow: true
  })
  if (threeLine && effect) {
    drawText(ctx, statDesc, tx, y + 25.5, { size: 9.5, weight: 600, color: isIncompatible ? COLOR.faint : upLvl > 0 ? '#ffe099' : COLOR.muted, maxW: right - tx })
    drawText(ctx, `★ ${effect.name}: ${effect.shortLabel}`, tx, y + 38.5, {
      size: 9.5,
      weight: 800,
      color: isIncompatible ? COLOR.faint : effect.accentHex,
      maxW: right - tx,
      display: true
    })
  } else if (twoLine) {
    const subText = isIncompatible && o.ownerText && o.ownerText !== 'Bag'
      ? `${statDesc} · Held by ${o.ownerText}`
      : effect ? `${statDesc} · ★ ${effect.shortLabel}` : statDesc
    drawText(ctx, subText, tx, y + faceH / 2 + 8.5, {
      size: 10,
      weight: 600,
      color: isIncompatible ? COLOR.faint : effect ? effect.accentHex : upLvl > 0 ? '#ffe099' : COLOR.muted,
      maxW: right - tx
    })
  }
  drawCornerRibbon(ctx, x, y, w, faceH + 1, r, isIncompatible ? '#5c6a88' : (meta?.hex ?? '#888'), 13)
  ctx.restore()
  if (st.focused) drawFocusRing(ctx, x, y, w, drawH, r)
}

/**
 * Live Armory equipment comparison dock showing candidate vs current slot (or Empty Slot),
 * cross-hero swap notice, net power delta, and green/red ▲/▼ stat diffs across all 7 stats.
 */
export function drawArmoryStatDiffPanel(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  diff: EquipmentStatDiff
) {
  const { x, y, width: w, height: h } = rect
  if (w < 40 || h < 34) return

  const candMeta = RARITY_META[diff.candidateRarity]
  const isLockedClass = !diff.compatible
  const rimColor = isLockedClass
    ? COLOR.danger
    : diff.isAlreadyEquipped
      ? COLOR.accent
      : diff.netPowerDelta > 0
        ? COLOR.good
        : diff.netPowerDelta < 0
          ? COLOR.danger
          : COLOR.borderHi

  ctx.save()
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: isLockedClass ? '#2b1c2e' : '#233054',
    fillBot: isLockedClass ? '#1b1222' : '#151d36',
    rim: rimColor + '88',
    border: COLOR.outline,
    glow: diff.isAlreadyEquipped ? undefined : rimColor + '33'
  })

  // Crisp inner colored border highlight
  rr(ctx, x + 2, y + 2, w - 4, h - 5, Math.max(2, RADIUS.md - 2))
  ctx.strokeStyle = rimColor + 'aa'
  ctx.lineWidth = 1.4
  ctx.stroke()

  const padX = w < 420 ? 8 : 10
  const padY = h < 66 ? 4 : 6
  const innerW = w - padX * 2
  const headerH = h < 66 ? 17 : 20
  const headerCy = y + padY + headerH / 2

  // Right-aligned Power delta badge (+ optional cross-hero swap pill)
  let rightCursor = x + w - padX
  const pwrText = isLockedClass
    ? 'CLASS LOCKED'
    : diff.isAlreadyEquipped
      ? 'EQUIPPED'
      : diff.netPowerDelta > 0
        ? `▲ +${diff.netPowerDelta} PWR`
        : diff.netPowerDelta < 0
          ? `▼ ${diff.netPowerDelta} PWR`
          : '±0 PWR'
  const pwrColor = isLockedClass
    ? '#ff8e9b'
    : diff.isAlreadyEquipped
      ? COLOR.accentHi
      : diff.netPowerDelta > 0
        ? '#52f598'
        : diff.netPowerDelta < 0
          ? '#ff6b7a'
          : COLOR.muted
  const pwrBg = isLockedClass
    ? '#3f1520'
    : diff.isAlreadyEquipped
      ? '#382a14'
      : diff.netPowerDelta > 0
        ? '#123824'
        : diff.netPowerDelta < 0
          ? '#3f1520'
          : COLOR.wellDeep
  const pwrW = drawChip(ctx, rightCursor, headerCy - 9, pwrText, {
    h: 18,
    size: 9.5,
    icon: isLockedClass ? 'lock' : undefined,
    color: pwrColor,
    bg: pwrBg,
    border: isLockedClass ? COLOR.danger : diff.isAlreadyEquipped ? COLOR.accent : diff.netPowerDelta !== 0 ? pwrColor : COLOR.outline,
    align: 'right'
  })
  rightCursor -= pwrW + 6

  const hasActivatedSet = !isLockedClass && diff.activatedSets.length > 0
  const hasDeactivatedSet = !isLockedClass && diff.deactivatedSets.length > 0
  const hasSetDelta = hasActivatedSet || hasDeactivatedSet
  const showDedicatedSetStrip = hasSetDelta && h >= 64

  if (hasSetDelta && !showDedicatedSetStrip) {
    const setChipLabel = hasActivatedSet
      ? `+ 2pc ${GEAR_SET_SPECS[diff.activatedSets[0]].shortName}!`
      : `- 2pc ${GEAR_SET_SPECS[diff.deactivatedSets[0]].shortName}`
    const setChipEstW = measureText(ctx, setChipLabel, 8.5, 900, true) + 14
    if (rightCursor - (x + padX + 120) >= setChipEstW) {
      const setChipW = drawChip(ctx, rightCursor, headerCy - 9, setChipLabel, {
        h: 18,
        size: 8.5,
        color: hasActivatedSet ? '#52f598' : '#ff8e9b',
        bg: hasActivatedSet ? '#123824' : '#3f1520',
        border: hasActivatedSet ? '#52f598cc' : '#ff6b7acc',
        align: 'right'
      })
      rightCursor -= setChipW + 6
    }
  }

  if (!isLockedClass && diff.currentOwnerName && w >= 420) {
    const swapLabel = `⇄ Held by ${diff.currentOwnerName}`
    const swapW = drawChip(ctx, rightCursor, headerCy - 9, swapLabel, {
      h: 18,
      size: 9,
      color: '#ffe299',
      bg: '#382c16',
      border: '#d99a26',
      align: 'right'
    })
    rightCursor -= swapW + 6
  }

  // Left side: Slot badge + "Comparing: Candidate vs Current (or Empty Slot)"
  let leftCursor = x + padX
  const slotW = drawChip(ctx, leftCursor, headerCy - 9, diff.slot.toUpperCase(), {
    h: 18,
    size: 9,
    color: candMeta.hex,
    bg: COLOR.wellDeep,
    border: candMeta.hex + '99'
  })
  leftCursor += slotW + 7

  const vsLabel = diff.currentItemName ?? 'Empty Slot'
  const headerText = isLockedClass
    ? `${diff.candidateName} — Cannot equip on ${diff.heroName}`
    : diff.isAlreadyEquipped
      ? `Equipped: ${diff.candidateName} (${diff.heroName})`
      : diff.currentOwnerName && w < 420
        ? `${diff.candidateName} vs ${vsLabel} (⇄ ${diff.currentOwnerName})`
        : `Comparing: ${diff.candidateName} vs ${vsLabel}`
  const headerMaxW = Math.max(40, rightCursor - leftCursor)
  drawText(ctx, headerText, leftCursor, headerCy + 0.5, {
    size: w < 420 ? 10.5 : 11.5,
    weight: 800,
    color: isLockedClass ? '#ffd0d6' : COLOR.text,
    maxW: headerMaxW,
    display: true,
    shadow: true
  })

  // Optional Set Bonus activation / deactivation callout strip
  let statsY = y + padY + headerH + (h < 66 ? 2 : 4)
  if (showDedicatedSetStrip) {
    const stripH = h < 70 ? 14 : 16
    const actSpec = hasActivatedSet ? GEAR_SET_SPECS[diff.activatedSets[0]] : null
    const deactSpec = hasDeactivatedSet ? GEAR_SET_SPECS[diff.deactivatedSets[0]] : null
    const stripBg = actSpec ? '#133626' : '#3d1623'
    const stripBorder = actSpec ? '#52f598bb' : '#ff6b7abb'
    const stripColor = actSpec ? '#7effb8' : '#ff9ca6'
    let stripText = ''
    if (actSpec && deactSpec) {
      stripText = w < 440
        ? `+ 2pc ${actSpec.shortName}: ${actSpec.perkName} · - 2pc ${deactSpec.shortName}`
        : `+ 2pc ${actSpec.shortName}: ${actSpec.perkName} · Breaks 2pc ${deactSpec.shortName}`
    } else if (actSpec) {
      stripText = w < 460
        ? `+ 2pc ${actSpec.shortName}: ${actSpec.perkName}`
        : `+ 2pc ${actSpec.shortName}: ${actSpec.perkName} (${actSpec.shortPerk})`
    } else if (deactSpec) {
      stripText = `- Loses 2pc ${deactSpec.shortName}: ${deactSpec.perkName}`
    }
    rr(ctx, x + padX, statsY, innerW, stripH, RADIUS.xs)
    ctx.fillStyle = stripBg
    ctx.fill()
    ctx.strokeStyle = stripBorder
    ctx.lineWidth = 1.2
    ctx.stroke()
    drawText(ctx, stripText, x + padX + 7, statsY + stripH / 2 + 0.5, {
      size: w < 420 || h < 70 ? 8.5 : 9.5,
      weight: 900,
      color: stripColor,
      maxW: innerW - 14,
      display: true
    })
    statsY += stripH + (h < 70 ? 2 : 4)
  }

  // Stat-diff grid across all 7 stats (or Lock Banner when class-incompatible)
  const statsH = Math.max(20, y + h - 5 - statsY)
  if (isLockedClass) {
    rr(ctx, x + padX, statsY, innerW, statsH, RADIUS.sm)
    ctx.fillStyle = '#331522'
    ctx.fill()
    ctx.strokeStyle = '#ff576888'
    ctx.lineWidth = 1.4
    ctx.stroke()
    const reasonText = diff.incompatibilityReason ?? 'Incompatible class family'
    drawText(ctx, reasonText, x + w / 2, statsY + statsH / 2 + 0.5, {
      size: w < 420 ? 10 : 11,
      weight: 800,
      color: '#ff9ca6',
      align: 'center',
      maxW: innerW - 18,
      display: true
    })
    ctx.restore()
    return
  }
  const twoRow = w < 520 && statsH >= 38

  const drawStatRow = (
    items: readonly (typeof ARMORY_STAT_ORDER)[number][],
    rowY: number,
    rowH: number
  ) => {
    const gap = w < 460 ? 4 : 5
    const availW = innerW - gap * (items.length - 1)
    let totalWeight = 0
    for (const meta of items) {
      const entry = diff.stats[meta.key]
      totalWeight += entry.delta !== 0 ? 1.55 : 0.78
    }
    let sx = x + padX
    for (const meta of items) {
      const entry = diff.stats[meta.key]
      const changed = entry.delta !== 0
      const weight = changed ? 1.55 : 0.78
      const cellW = (availW * weight) / totalWeight
      const positive = entry.delta > 0
      const cellBg = changed ? (positive ? '#143828' : '#3d1623') : '#12192d'
      const cellBorder = changed ? (positive ? COLOR.good : COLOR.danger) : '#2a3759'
      const arrowColor = positive ? '#52f598' : '#ff6b7a'

      rr(ctx, sx, rowY, cellW, rowH, RADIUS.xs)
      ctx.fillStyle = cellBg
      ctx.fill()
      ctx.strokeStyle = cellBorder
      ctx.lineWidth = changed ? 1.6 : 1.1
      ctx.stroke()

      const statLabel = cellW < 62 ? meta.shortLabel : meta.label
      if (changed) {
        const deltaStr = formatStatDelta(entry.delta, meta.isPercent, true)
        const showBeforeAfter = cellW >= 112
        const cy = rowY + rowH / 2 + 0.5
        if (cellW >= 78) {
          drawText(ctx, statLabel, sx + 6, cy, {
            size: 9,
            weight: 900,
            color: '#d9e6ff',
            display: true
          })
          const textRight = sx + cellW - 6
          if (showBeforeAfter) {
            const afterStr = `${formatStatValue(entry.before, meta.isPercent)}→${formatStatValue(entry.after, meta.isPercent)}`
            drawText(ctx, `${deltaStr} (${afterStr})`, textRight, cy, {
              size: 10,
              weight: 900,
              color: arrowColor,
              align: 'right',
              maxW: cellW - 42,
              display: true,
              shadow: true
            })
          } else {
            drawText(ctx, deltaStr, textRight, cy, {
              size: 10.5,
              weight: 900,
              color: arrowColor,
              align: 'right',
              maxW: cellW - 36,
              display: true,
              shadow: true
            })
          }
        } else {
          drawText(ctx, statLabel, sx + cellW / 2, rowY + rowH * 0.30, {
            size: 8,
            weight: 800,
            color: '#d9e6ff',
            align: 'center',
            maxW: cellW - 4,
            display: true
          })
          drawText(ctx, deltaStr, sx + cellW / 2, rowY + rowH * 0.72, {
            size: 9.5,
            weight: 900,
            color: arrowColor,
            align: 'center',
            maxW: cellW - 4,
            display: true,
            shadow: true
          })
        }
      } else {
        // Compact, muted zero-delta cell
        if (cellW >= 54) {
          const cy = rowY + rowH / 2 + 0.5
          drawText(ctx, statLabel, sx + 5, cy, {
            size: 8.5,
            weight: 700,
            color: COLOR.faint,
            display: true
          })
          drawText(ctx, '0', sx + cellW - 5, cy, {
            size: 9.5,
            weight: 700,
            color: '#5f7099',
            align: 'right',
            display: true
          })
        } else {
          drawText(ctx, statLabel, sx + cellW / 2, rowY + rowH * 0.34, {
            size: 7.5,
            weight: 700,
            color: COLOR.faint,
            align: 'center',
            maxW: cellW - 3,
            display: true
          })
          drawText(ctx, '0', sx + cellW / 2, rowY + rowH * 0.72, {
            size: 8.5,
            weight: 700,
            color: '#5f7099',
            align: 'center',
            display: true
          })
        }
      }
      sx += cellW + gap
    }
  }

  if (twoRow) {
    const rowGap = 4
    const rowH = Math.floor((statsH - rowGap) / 2)
    drawStatRow(ARMORY_STAT_ORDER.slice(0, 4), statsY, rowH)
    drawStatRow(ARMORY_STAT_ORDER.slice(4), statsY + rowH + rowGap, rowH)
  } else {
    drawStatRow(ARMORY_STAT_ORDER, statsY, statsH)
  }

  ctx.restore()
}

/**
 * Compact Armory Temper / Reforge preview strip showing current -> next temper level
 * and exact before -> after stat gains (`ATK 5 -> 6`, `HP 14 -> 17`, etc.) or `MAX +5`.
 */
export function drawArmoryTemperBar(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  preview: EquipUpgradePreview,
  o: { compact?: boolean } = {}
) {
  const { x, y, width: w, height: h } = rect
  if (w < 60 || h < 18) return
  const isMax = preview.isMaxLevel
  const rimColor = isMax ? COLOR.accent : '#f09d38'
  const padX = w < 380 ? 7 : 9

  ctx.save()
  drawSurface(ctx, rect, {
    r: RADIUS.sm,
    lipH: 2,
    fill: isMax ? '#332714' : '#24233d',
    fillBot: isMax ? '#1f170c' : '#151629',
    rim: rimColor + '77',
    border: COLOR.outline,
    shadow: false
  })

  const cy = y + (h - 2) / 2 + 0.5
  let cursor = x + padX
  const badgeText = isMax
    ? `MAX +${MAX_EQUIP_UPGRADE}`
    : `+${preview.currentLevel}→+${preview.nextLevel}`
  const chipH = Math.min(h - 4, 18)
  const badgeW = drawChip(ctx, cursor, y + (h - 2 - chipH) / 2, badgeText, {
    h: chipH,
    size: o.compact || w < 380 ? 8.5 : 9,
    color: isMax ? '#fff099' : '#ffd278',
    bg: isMax ? '#52340a' : '#3d260e',
    border: isMax ? '#ffcb57' : '#e89835'
  })
  cursor += badgeW + 7

  const rightBound = x + w - padX
  const availW = Math.max(32, rightBound - cursor)

  if (isMax) {
    const maxSummary = `Max Temper (+${MAX_EQUIP_UPGRADE}) · ${formatUpgradedEquipSummary(preview.spec, preview.currentLevel)}`
    drawText(ctx, maxSummary, cursor, cy, {
      size: o.compact || w < 380 ? 9.5 : 10.5,
      weight: 800,
      color: '#ffe896',
      maxW: availW,
      display: true,
      shadow: true
    })
  } else {
    const parts = preview.statDeltas.map(d => {
      const suf = d.isPercent ? '%' : ''
      return `${d.label} ${d.before}${suf}→${d.after}${suf}`
    })
    const prefix = w >= 420 && !o.compact ? 'Temper: ' : ''
    const summaryText = parts.length > 0 ? `${prefix}${parts.join(' · ')}` : `Temper to +${preview.nextLevel}`
    drawText(ctx, summaryText, cursor, cy, {
      size: o.compact || w < 380 ? 9.5 : 10.5,
      weight: 800,
      color: '#7ef7b2',
      maxW: availW,
      display: true,
      shadow: true
    })
  }

  ctx.restore()
}
