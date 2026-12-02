import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { BattleBanterEntry, BattleUnit, BattleWeatherId, CombatLogEntry, EndlessBlessingId, FacingDir, FacingExposureLevel, SkillSpec, TacticCardSpec, TimeOfDayId } from '../types.ts'
import { HERO_SHORT_NAMES } from '../hero-bonds.ts'
import type { UnitBondAssistResult } from '../hero-bonds.ts'
import { getMaxCombatLogScroll, getRecentCombatLog } from '../combat-log.ts'
import { ENDLESS_BLESSING_BY_ID } from '../endless-roguelite.ts'
import { RARITY_META } from '../data.ts'
import { getUnitActiveGearSets } from '../gear-sets.ts'
import { getHeroPassive } from '../passives.ts'
import { TIME_OF_DAY_LABELS, WEATHER_SPECS, formatWeatherHudLabel } from '../weather.ts'
import { COLOR, RADIUS, nestedRadius, TIER_COLOR } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { drawSurface, rr, drawPortraitTile, drawText, measureText, drawChip, hpBarColor, drawBar, drawIcon, drawKeycap, drawStars, drawFocusRing, drawApCrystal, drawParagraph, drawCornerRibbon, drawButton, drawLabel } from './primitives.ts'
import { drawSkillIcon, drawTacticIllustration, drawWeatherIcon } from './illustrations.ts'
import type { StatusBadgeSpec } from './shared-widgets.ts'

function getUnitStatusBadges(unit: BattleUnit): StatusBadgeSpec[] {
  const badges: StatusBadgeSpec[] = []
  if (unit.tauntTurns > 0) badges.push({ text: 'TAUNT', bg: '#8a241b', color: '#ffd4c2' })
  if (unit.hasteTurns > 0) badges.push({ text: 'HASTE', bg: '#115e57', color: '#b8fff2' })
  if (unit.poisonStacks > 0) badges.push({ text: `PSN x${unit.poisonStacks}`, bg: '#2d5414', color: '#d8ff9e' })
  if (unit.burnTurns > 0) badges.push({ text: 'BURN', bg: '#7a340e', color: '#ffd5a3' })
  if (unit.slowTurns > 0) badges.push({ text: 'SLOW', bg: '#184b6e', color: '#c2f0ff' })
  if (unit.stunTurns > 0) badges.push({ text: 'STUN', bg: '#6e540c', color: '#fff2a6' })
  if (unit.empowerTurns > 0) badges.push({ text: 'BUFF', bg: '#61450b', color: '#ffe899' })
  return badges
}

export function drawUnitCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  unit: BattleUnit | undefined,
  portrait: CanvasImageSource | undefined,
  speedValue: number,
  roleLabel: string,
  xpProgress?: { readonly xp: number; readonly xpForNext: number; readonly ratio: number; readonly isMaxLevel: boolean },
  bondAssist?: UnitBondAssistResult
) {
  const ally = !unit || unit.team === 'ally'
  const isBossPhase2 = Boolean(unit && unit.isBoss && (unit.bossPhase ?? 1) >= 2)
  const team = ally ? COLOR.ally : isBossPhase2 ? '#ff4f79' : COLOR.enemy
  drawSurface(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: isBossPhase2 ? '#46223c' : '#32426b', fillBot: isBossPhase2 ? '#291326' : '#202c4a' })
  if (!unit) return

  const { x, y, width: w, height: h } = rect
  const faceH = h - 4
  const tightCompact = faceH < 60
  const pad = tightCompact ? 6 : 9
  const compact = faceH < 84

  // Glowing side accent strip on left edge (signature tactical HUD detail!)
  rr(ctx, x - 2, y + (tightCompact ? 10 : 12), 5, Math.min(36, Math.max(16, faceH - (tightCompact ? 20 : 24))), 2.5)
  ctx.fillStyle = isBossPhase2 ? COLOR.accent : team
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.stroke()

  const ps = compact ? Math.max(28, faceH - pad * 2) : Math.min(48, faceH * 0.42)
  const px = x + pad + 2
  const py = y + pad
  drawPortraitTile(ctx, px, py, ps, portrait, { ring: isBossPhase2 ? COLOR.accent : team, ringW: 2.5, r: nestedRadius(RADIUS.lg, pad), bg: ally ? '#38629e' : isBossPhase2 ? '#6b1c3c' : '#7a3040' })

  // Overlapping circular Star-Tier medallion at bottom-right of portrait
  if (unit.team === 'ally') {
    const br = compact ? 9 : 10
    const bx = px + ps - 3
    const by = py + ps - 3
    ctx.beginPath()
    ctx.arc(bx, by, br, 0, Math.PI * 2)
    ctx.fillStyle = team
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(bx, by, br - 2.6, 0, Math.PI * 2)
    ctx.fillStyle = COLOR.wellDeep
    ctx.fill()
    drawText(ctx, `${unit.stars}`, bx, by + 0.5, { size: compact ? 10 : 10.5, weight: 900, color: COLOR.accentHi, align: 'center', display: true })
  }

  const tx = px + ps + 10
  const tw = x + w - pad - tx
  const compactHpText = compact ? `${unit.hp}/${unit.maxHp}` : ''
  const compactHpW = compact ? Math.ceil(measureText(ctx, compactHpText, 11, 900, true)) + 10 : 0
  const nameMaxW = compact ? Math.max(44, tw - compactHpW) : tw
  const nameY = tightCompact ? py + 7 : py + 9
  const chipY = tightCompact ? py + 16 : py + 20
  const chipH = tightCompact ? 14 : 16
  drawText(ctx, unit.name, tx, nameY, { size: compact ? 13 : 14, weight: 900, maxW: nameMaxW, display: true, stroke: true, strokeWidth: 2.4 })
  const roleW = drawChip(ctx, tx, chipY, roleLabel.toUpperCase(), {
    h: chipH,
    size: tightCompact ? 8 : 8.5,
    color: ally ? '#b8e8ff' : isBossPhase2 ? '#ffe078' : '#ffd0d6',
    bg: ally ? '#16355e' : isBossPhase2 ? '#6b1630' : '#541826',
    border: isBossPhase2 ? COLOR.accent : COLOR.outline
  })
  const badgeMaxX = x + w - pad
  let badgeX = tx + roleW + 4
  if (isBossPhase2 && !roleLabel.toUpperCase().includes('PHASE')) {
    const p2Label = 'PHASE II'
    const p2EstW = Math.round(measureText(ctx, p2Label, 8.5, 900, true) + 12)
    if (badgeX + p2EstW <= badgeMaxX) {
      const p2W = drawChip(ctx, badgeX, chipY, p2Label, {
        h: chipH,
        size: tightCompact ? 8 : 8.5,
        color: '#ffe078',
        bg: '#6e142f',
        border: COLOR.accent
      })
      badgeX += p2W + 3
    }
  }
  const lvLabel = `Lv.${unit.level ?? 1}`
  const lvEstW = Math.round(measureText(ctx, lvLabel, 8.5, 800, true) + 12)
  if (badgeX + lvEstW <= badgeMaxX) {
    const lvW = drawChip(ctx, badgeX, chipY, lvLabel, {
      h: chipH,
      size: tightCompact ? 8 : 8.5,
      color: ally ? '#8ef5ff' : '#ffd6a8',
      bg: ally ? '#112a4a' : '#4a1d28',
      border: COLOR.outline
    })
    badgeX += lvW + 3
  }
  if (ally) {
    const activeSets = getUnitActiveGearSets(unit)
    for (const s of activeSets) {
      const setLabel = `2pc ${s.spec.tag}`
      const setEstW = Math.round(measureText(ctx, setLabel, 8, 900, true) + 12)
      if (badgeX + setEstW > badgeMaxX) break
      const drawnW = drawChip(ctx, badgeX, py + 20, setLabel, {
        h: 16,
        size: 8,
        color: s.spec.accentHex,
        bg: s.spec.bgHex,
        border: s.spec.accentHex + 'bb'
      })
      badgeX += drawnW + 3
    }
  }
  if (ally && bondAssist && bondAssist.active && bondAssist.highestRank >= 1) {
    const fullBondLabel = '+5% BOND'
    const shortBondLabel = '♥+5%'
    const fullEstW = Math.round(measureText(ctx, fullBondLabel, 8, 900, true) + 12)
    const shortEstW = Math.round(measureText(ctx, shortBondLabel, 8, 900, true) + 10)
    const bondLabel = !compact && badgeX + fullEstW <= badgeMaxX ? fullBondLabel : shortBondLabel
    const bondEstW = bondLabel === fullBondLabel ? fullEstW : shortEstW
    if (badgeX + bondEstW <= badgeMaxX) {
      const bondW = drawChip(ctx, badgeX, py + 20, bondLabel, {
        h: 16,
        size: 8,
        color: bondAssist.highestRank >= 3 ? '#ffe89c' : '#ffd1e8',
        bg: '#661a44',
        border: bondAssist.highestRank >= 3 ? '#ffd978' : '#ff8ec4'
      })
      badgeX += bondW + 3
    }
  }
  const unitBadges = getUnitStatusBadges(unit)
  for (const b of unitBadges) {
    const estW = Math.round(measureText(ctx, b.text, 8, 800, true) + 12)
    if (badgeX + estW > badgeMaxX) break
    const drawnW = drawChip(ctx, badgeX, py + 20, b.text, {
      h: 16,
      size: 8,
      color: b.color,
      bg: b.bg,
      border: COLOR.outline
    })
    badgeX += drawnW + 3
  }

  const hpRatio = unit.hp / Math.max(1, unit.maxHp)
  const [hpHi] = hpBarColor(hpRatio, !ally)
  const barX = compact ? tx : x + pad + 2
  const barW = compact ? tw : w - pad * 2 - 2
  const barH = tightCompact ? 9 : 11
  const barY = compact ? Math.min(py + 38, y + faceH - barH - 4) : py + ps + 6

  // Segmented chunky HP bar!
  drawBar(ctx, barX, barY, barW, barH, hpRatio, hpHi, COLOR.wellDeep, compact ? 8 : 10)
  if (unit.shield > 0) {
    const sr = Math.min(1, unit.shield / Math.max(1, unit.maxHp))
    rr(ctx, barX + 1, barY + barH + 2, Math.max(6, (barW - 2) * sr), 4, 2)
    ctx.fillStyle = COLOR.ap
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.2
    ctx.stroke()
  }

  if (compact) {
    drawText(ctx, `${unit.hp}/${unit.maxHp}`, x + w - pad, py + 9, {
      size: 11,
      weight: 900,
      color: COLOR.accentHi,
      align: 'right',
      display: true,
      stroke: true,
      strokeWidth: 2
    })
    if (ally && xpProgress && barW > 24) {
      const xpY = barY + barH + (unit.shield > 0 ? 7 : 3)
      if (xpY + 4 <= y + faceH - 2) {
        drawBar(ctx, barX, xpY, barW, 4, xpProgress.ratio, xpProgress.isMaxLevel ? COLOR.accent : COLOR.ap, COLOR.wellDeep)
      }
    }
    return
  }

  // Crisp HP readout + shield + Innate Passive tag (or compact XP bar)
  const passive = unit.heroId ? getHeroPassive(unit.heroId) : null
  const showXpBar = ally && xpProgress !== undefined && barW >= 96
  const xpBarW = showXpBar ? Math.min(60, Math.max(36, Math.round(barW * 0.28))) : 0
  const hpText = `HP ${unit.hp}/${unit.maxHp}${unit.shield > 0 ? ` +${unit.shield}` : ''}`
  const passiveTagW = !showXpBar && passive && barW >= 150 ? Math.min(barW * 0.52, measureText(ctx, `★ ${passive.name}`, 9, 800, true) + 6) : 0
  drawText(ctx, hpText, barX + 2, barY + barH + 10, {
    size: 10.5,
    weight: 900,
    color: '#e8f0ff',
    maxW: Math.max(40, barW - (showXpBar ? xpBarW + 8 : passiveTagW ? passiveTagW + 6 : 4)),
    display: true,
    shadow: true
  })
  if (showXpBar && xpProgress) {
    const xpBarX = barX + barW - xpBarW
    drawBar(ctx, xpBarX, barY + barH + 7, xpBarW, 6, xpProgress.ratio, xpProgress.isMaxLevel ? COLOR.accent : COLOR.ap, COLOR.wellDeep)
  } else if (passive && passiveTagW > 0) {
    drawText(ctx, `★ ${passive.name}`, barX + barW - 2, barY + barH + 10, {
      size: 9,
      weight: 900,
      color: passive.accentHex,
      align: 'right',
      maxW: passiveTagW,
      display: true,
      shadow: true
    })
  }

  // Chunky outlined stat pills along bottom
  const stats: [IconName, number, string][] = [['sword', unit.atk, '#ffaa54'], ['shield', unit.def, '#69c2ff'], ['bolt', speedValue, '#ffe066']]
  const cw = (barW - 8) / 3
  const cy = y + faceH - pad - 10
  if (cy - 10 < barY + barH + 15) return
  if (passive && cy - 24 > barY + barH + 17) {
    const passiveLine = showXpBar ? `★ ${passive.name}: ${passive.shortLabel}` : passive.shortLabel
    drawText(ctx, passiveLine, barX + 2, barY + barH + 22, {
      size: 8.5,
      weight: 700,
      color: showXpBar ? passive.accentHex : COLOR.muted,
      maxW: barW - 4
    })
  }
  stats.forEach(([icon, val, col], i) => {
    const cx = barX + i * (cw + 4)
    rr(ctx, cx, cy - 10.5, cw, 21, 7)
    ctx.fillStyle = COLOR.wellDeep
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    drawIcon(ctx, icon, cx + 12, cy, 11, col)
    drawText(ctx, `${val}`, cx + 22, cy + 0.5, { size: 12, weight: 900, maxW: cw - 24, display: true })
  })
}

/** Chunky arcade/tactics skill button with physical press depth, colored tier bar, and keycap badge. */
export function drawSkillTile(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    name: string
    subtitle: string
    keycap?: string
    hideKeycap?: boolean
    vfx: 'strike' | SkillSpec['vfx']
    skillId: string
    tier?: 1 | 2 | 3 | 4
    unlocked: boolean
    cooldown: number
  },
  st: CanvasWidgetDrawState
) {
  const tierColor = TIER_COLOR[o.tier ?? 0]
  const armed = st.selected && !st.disabled
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const lip = pressed ? 1 : 4
  const y = rect.y + (pressed ? 3 : 0)
  const drawH = Math.max(10, rect.height - (pressed ? 3 : 0))
  const { x, width: w } = rect
  const r = RADIUS.md

  ctx.save()
  if (armed) {
    ctx.save()
    ctx.shadowColor = tierColor
    ctx.shadowBlur = 16
    rr(ctx, x, y, w, drawH, r)
    ctx.fillStyle = tierColor
    ctx.fill()
    ctx.restore()
  }

  // Extruded lip
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = armed ? COLOR.accentLip : '#141c33'
  ctx.fill()

  // Main face
  const faceH = Math.max(6, drawH - lip)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  if (armed) {
    g.addColorStop(0, '#465d96')
    g.addColorStop(1, '#263661')
  } else {
    g.addColorStop(0, hot ? '#4c6296' : '#394b75')
    g.addColorStop(1, hot ? '#334570' : '#243254')
  }
  ctx.fillStyle = g
  ctx.fill()

  // Colored top accent bar when armed or unlocked
  if (armed) {
    rr(ctx, x + 2, y + 2, w - 4, faceH - 3, Math.max(2, r - 2))
    ctx.strokeStyle = tierColor
    ctx.lineWidth = 2.6
    ctx.stroke()
  } else {
    rr(ctx, x + 3, y + 2, w - 6, Math.max(3, faceH * 0.34), Math.max(1, r - 2))
    ctx.fillStyle = '#ffffff22'
    ctx.fill()
  }

  // Dark ink outer outline
  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()

  const dim = !o.unlocked || st.disabled
  const showName = faceH >= 52
  const iconR = Math.min(w * 0.21, (showName ? faceH - 20 : faceH) * 0.29)
  const icx = x + w / 2
  const icy = showName ? y + (faceH - 16) * 0.5 + 1 : y + faceH / 2

  ctx.save()
  if (dim) ctx.globalAlpha *= 0.42
  // Carved dark icon medallion with colored rim
  ctx.beginPath()
  ctx.arc(icx, icy, iconR * 1.38, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()
  ctx.strokeStyle = tierColor
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawSkillIcon(ctx, o.vfx, o.skillId, icx, icy, iconR)
  ctx.restore()

  if (!o.unlocked) {
    drawIcon(ctx, 'lock', icx, icy, iconR * 1.15, '#e0e7fa')
  } else if (o.cooldown > 0) {
    ctx.beginPath()
    ctx.arc(icx, icy, iconR * 1.38, 0, Math.PI * 2)
    ctx.fillStyle = '#090d1ac8'
    ctx.fill()
    drawText(ctx, `${o.cooldown}`, icx, icy + 1, { size: Math.round(iconR * 1.25), weight: 900, align: 'center', display: true, stroke: true })
  }
  if (showName) {
    drawText(ctx, o.name, icx, y + faceH - 8.5, {
      size: w < 78 ? 9.5 : 11,
      weight: 900,
      color: dim ? COLOR.faint : '#ffffff',
      align: 'center',
      maxW: w - 6,
      display: true,
      stroke: !dim,
      strokeWidth: 2
    })
  }
  if (w >= 62 && !o.hideKeycap && o.keycap) {
    drawKeycap(ctx, x + 5, y + 5, o.keycap, w < 78 ? 13 : 15, dim)
  }
  if (o.tier) {
    if (o.unlocked) {
      ctx.beginPath()
      ctx.arc(x + w - 10, y + 10, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = tierColor
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.5
      ctx.stroke()
    } else {
      drawStars(ctx, x + w - 8, y + 12, o.tier, o.tier, w < 74 ? 6.2 : 7, 'right', '#c8d4f0')
    }
  }
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, drawH, r)
}

/** Chunky vertical AP crystal gauge with 3D glowing gems. */
export function drawApMeter(ctx: CanvasRenderingContext2D, rect: LayoutRect, ap: number, maxAp: number) {
  const { x, y, width: w, height: h } = rect
  drawSurface(ctx, rect, { r: nestedRadius(RADIUS.xl, 8), lipH: 4, fill: '#223b66', fillBot: '#152545', rim: '#66d9ff66' })
  const cx = x + w / 2
  const faceH = h - 4
  const big = Math.min(24, w * 0.52, faceH * 0.36)
  const apLabelY = y + Math.max(9, Math.round(faceH * 0.16))
  drawText(ctx, 'AP', cx, apLabelY, { size: 9, weight: 900, color: COLOR.ap, align: 'center', spacing: 1.2, display: true, stroke: true, strokeWidth: 2 })
  const pipR = Math.min(6, (faceH - 40 - big) / (maxAp * 2.5))
  if (pipR >= 2.8) {
    drawText(ctx, `${ap}`, cx, y + 16 + big * 0.56, { size: big, weight: 900, align: 'center', display: true, stroke: true, strokeWidth: 3.2 })
    const total = maxAp * pipR * 2.5
    let py = y + faceH - 7 - total + pipR * 1.25
    for (let i = maxAp - 1; i >= 0; i--) {
      drawApCrystal(ctx, cx, py, pipR * 1.25, i < ap)
      py += pipR * 2.5
    }
  } else {
    drawText(ctx, `${ap}`, cx, y + Math.round(faceH * 0.52), { size: big, weight: 900, align: 'center', display: true, stroke: true, strokeWidth: 3.2 })
    drawText(ctx, `/ ${maxAp}`, cx, y + faceH - Math.max(8, Math.round(faceH * 0.15)), { size: 9.5, weight: 800, color: COLOR.muted, align: 'center', display: true })
  }
}

/**
 * Collectible Game Tactic Card:
 * Thick dark-outlined card body, diagonal corner rarity ribbon, full-bleed art window,
 * vibrant solid-colored name plaque, and oversized 3D blue AP cost gem!
 */
export function drawTacticCard(ctx: CanvasRenderingContext2D, rect: LayoutRect, spec: TacticCardSpec, st: CanvasWidgetDrawState) {
  const meta = RARITY_META[spec.rarity]
  const active = (st.hovered || st.selected) && !st.disabled
  const lift = st.disabled ? 0 : st.pressed ? 2 : st.selected ? -10 : st.hovered ? -6 : 0
  const { x, width: w, height: h } = rect
  const y = rect.y + lift
  const r = RADIUS.md

  ctx.save()
  if (st.disabled) ctx.globalAlpha *= 0.52

  // Card drop shadow / golden armed glow
  ctx.save()
  ctx.shadowColor = st.selected && !st.disabled ? COLOR.accent : active ? meta.hex : '#050814aa'
  ctx.shadowBlur = st.selected ? 18 : active ? 14 : 8
  ctx.shadowOffsetY = active ? 7 : 4
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = COLOR.outline
  ctx.fill()
  ctx.restore()

  // Card metallic frame body
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = st.selected && !st.disabled ? COLOR.accent : '#34456e'
  ctx.fill()

  const inset = 3.5
  const showDesc = h >= 116 && w >= 78
  const nameH = 22
  const artH = Math.round(showDesc ? h * 0.46 : h - nameH - inset * 2)

  // Clipped inner card content
  ctx.save()
  rr(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(3, r - 2))
  ctx.clip()
  drawTacticIllustration(ctx, spec.id, x + inset, y + inset, w - inset * 2, artH)
  // Dark text backdrop below illustration
  ctx.fillStyle = '#18213b'
  ctx.fillRect(x + inset, y + inset + artH, w - inset * 2, h - artH)
  ctx.restore()

  // Colored name ribbon plaque across the art-to-text seam
  const bannerY = y + inset + artH - (showDesc ? 9 : 2)
  rr(ctx, x + 5, bannerY, w - 10, 20, 6)
  ctx.fillStyle = st.selected && !st.disabled ? COLOR.accent : meta.hex
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.8
  ctx.stroke()
  drawText(ctx, spec.name, x + w / 2, bannerY + 10.5, {
    size: w < 84 ? 10 : 11,
    weight: 900,
    color: st.selected && !st.disabled ? COLOR.accentText : '#ffffff',
    align: 'center',
    maxW: w - 16,
    display: true,
    stroke: !(st.selected && !st.disabled),
    strokeWidth: 2.2
  })

  if (showDesc) {
    drawParagraph(ctx, spec.desc, x + 8, bannerY + 22, w - 16, y + h - bannerY - 26, {
      size: 10,
      weight: 700,
      color: '#dce6ff',
      align: 'center',
      valign: 'middle',
      lineHeight: 12.5
    })
  }

  // Diagonal corner rarity ribbon (signature Image 3 card touch!)
  drawCornerRibbon(ctx, x, y, w, h, r, meta.hex, 20)

  // Thick dark ink outer border
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(1, r - 1))
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.4
  ctx.stroke()

  // Oversized 3D faceted AP cost gem overlapping top-left corner
  drawApCrystal(ctx, x + 12, y + 12, 11.5, !st.disabled, `${spec.cost}`)
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, h, r)
}

/** Chunky golden Wait / End Turn arcade button (or pulsing crimson Enemy Turn plate / Wait-to-Face confirm). */
export function drawEndTurnButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  o: {
    isPlayerTurn: boolean
    ctBonus: number
    facingPicker?: { facing: FacingDir; exposureLevel: FacingExposureLevel } | null
    hideKeycap?: boolean
    isTouch?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const { x, width: w, height: h } = rect
  const r = RADIUS.lg
  const showKeycap = !o.hideKeycap && !o.isTouch
  if (!o.isPlayerTurn) {
    drawSurface(ctx, rect, { r, lipH: 4, fill: '#6e2233', fillBot: '#471522', lip: '#2b0b14' })
    const cx = x + w / 2
    const t = (performance.now() / 280) % 3
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.arc(cx - 12 + i * 12, rect.y + h / 2 - 10, 4, 0, Math.PI * 2)
      ctx.fillStyle = Math.floor(t) === i ? '#ff8f9b' : '#2b0b14'
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    drawText(ctx, 'Enemy Turn', cx, rect.y + h / 2 + 10, { size: 12, weight: 900, color: '#ffd0d6', align: 'center', maxW: w - 10, display: true, stroke: true })
    return
  }

  const fp = o.facingPicker
  if (fp) {
    const variant = fp.exposureLevel === 'back' ? 'danger' : fp.exposureLevel === 'flank' ? 'primary' : 'success'
    drawButton(ctx, rect, '', st, { variant, r })
    const pressed = st.pressed && !st.disabled
    const y = rect.y + (pressed ? 3 : 0)
    const faceH = h - 4
    const cx = x + w / 2
    const tall = faceH >= 80
    const txtColor = variant === 'primary' ? COLOR.accentText : '#ffffff'
    const dirLabel = `Face ${fp.facing.toUpperCase()}`
    if (tall) drawIcon(ctx, 'check', cx, y + faceH * 0.27, 20, txtColor)
    drawText(ctx, dirLabel, cx, tall ? y + faceH * 0.54 : y + faceH / 2 - (o.ctBonus > 0 ? 7 : 0), {
      size: w < 100 ? 14 : 17,
      weight: 900,
      color: txtColor,
      align: 'center',
      display: true,
      maxW: w - 10,
      stroke: variant !== 'primary'
    })
    const sub = fp.exposureLevel === 'back'
      ? 'BACK RISK'
      : fp.exposureLevel === 'flank'
        ? 'FLANK'
        : o.ctBonus > 0
          ? `+${o.ctBonus} CT`
          : 'Confirm'
    const cy = tall ? y + faceH * 0.79 : y + faceH / 2 + 11
    drawChip(ctx, cx, cy - 8.5, sub, {
      h: 17,
      size: 9.5,
      bg: '#090d1a44',
      border: '#ffffff55',
      color: txtColor,
      align: 'center'
    })
    if (tall && showKeycap) drawKeycap(ctx, x + w - 45, y + 6, 'Space', 15)
    return
  }

  const label = o.ctBonus > 0 ? 'Wait' : 'End Turn'
  drawButton(ctx, rect, '', st, { variant: 'primary', r })
  const pressed = st.pressed && !st.disabled
  const y = rect.y + (pressed ? 3 : 0)
  const faceH = h - (pressed ? 4 : 4)
  const cx = x + w / 2
  const tall = faceH >= 80
  if (tall) drawIcon(ctx, 'hourglass', cx, y + faceH * 0.30, 22, COLOR.accentText)
  drawText(ctx, label, cx, tall ? y + faceH * 0.56 : y + faceH / 2 - (o.ctBonus > 0 ? 7 : 0), {
    size: w < 100 ? 15 : 18,
    weight: 900,
    color: COLOR.accentText,
    align: 'center',
    display: true,
    maxW: w - 10
  })
  if (o.ctBonus > 0) {
    const cy = tall ? y + faceH * 0.80 : y + faceH / 2 + 11
    drawChip(ctx, cx, cy - 8.5, `+${o.ctBonus} CT`, { h: 17, size: 10, bg: '#2b160030', border: '#2b160066', color: COLOR.accentText, align: 'center' })
  }
  if (tall && showKeycap) drawKeycap(ctx, x + w - 45, y + 6, 'Space', 15)
}

// ===========================================================================
// Collapsible Battle Combat Log HUD
// ===========================================================================

export interface CombatLogToggleOpts {
  readonly open: boolean
  readonly unreadCount: number
  readonly totalCount: number
  readonly compact?: boolean
  readonly hideKeycap?: boolean
  readonly isTouch?: boolean
}

/** Compact HUD toggle pill for the collapsible Combat Log with unread/entry count badge. */
export function drawCombatLogToggleButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  st: CanvasWidgetDrawState,
  opts: CombatLogToggleOpts
) {
  const { x, width: w, height: h } = rect
  if (w < 8 || h < 8) return
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const y = rect.y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const r = Math.min(RADIUS.md, drawH / 2)
  const lip = pressed ? 1 : 3

  ctx.save()
  // Base lip
  rr(ctx, x, y, w, drawH, r)
  ctx.fillStyle = opts.open ? COLOR.accentLip : '#101628'
  ctx.fill()

  // Face
  const faceH = Math.max(4, drawH - lip)
  rr(ctx, x + 1, y + 1, w - 2, faceH - 1, Math.max(2, r - 1))
  const g = ctx.createLinearGradient(0, y, 0, y + faceH)
  if (opts.open) {
    g.addColorStop(0, hot ? '#fff09c' : COLOR.accentHi)
    g.addColorStop(1, COLOR.accentLo)
  } else {
    g.addColorStop(0, hot ? '#3d5180ee' : '#263459e6')
    g.addColorStop(1, hot ? '#263459ee' : '#16203be8')
  }
  ctx.fillStyle = g
  ctx.fill()

  // Top gloss
  rr(ctx, x + 3, y + 2, w - 6, Math.max(2, faceH * 0.4), Math.max(1, r - 2))
  ctx.fillStyle = '#ffffff26'
  ctx.fill()

  // Crisp ink outline
  rr(ctx, x + 1, y + 1, w - 2, drawH - 2, Math.max(1, r - 1))
  ctx.strokeStyle = opts.open ? COLOR.outline : (opts.unreadCount > 0 ? '#ffc83bcc' : COLOR.outline)
  ctx.lineWidth = 2
  ctx.stroke()

  const cy = y + faceH / 2
  const fg = opts.open ? COLOR.accentText : '#f2f6ff'
  const iconSize = Math.min(13, faceH * 0.56)
  const iconX = x + 13
  drawIcon(ctx, 'scroll', iconX, cy, iconSize, fg)

  const showBadge = !opts.open && (opts.unreadCount > 0 || opts.totalCount > 0)
  const badgeVal = opts.unreadCount > 0 ? opts.unreadCount : opts.totalCount
  const badgeText = badgeVal > 99 ? '99+' : String(badgeVal)
  const badgeW = showBadge ? Math.max(18, Math.round(measureText(ctx, badgeText, 9.5, 900, true) + 10)) : 0
  const label = opts.compact || opts.hideKeycap || opts.isTouch ? 'Log' : 'Log L'
  const labelX = iconX + iconSize * 0.55 + 6
  const maxLabelW = Math.max(20, w - (labelX - x) - (showBadge ? badgeW + 10 : 8))
  drawText(ctx, label, labelX, cy + 0.5, {
    size: opts.compact ? 10.5 : 11,
    weight: 900,
    color: fg,
    maxW: maxLabelW,
    display: true,
    stroke: !opts.open,
    strokeWidth: 2
  })

  if (showBadge) {
    const bh = Math.min(16, faceH - 6)
    const bx = x + w - badgeW - 6
    const by = cy - bh / 2
    rr(ctx, bx, by, badgeW, bh, bh / 2)
    ctx.fillStyle = opts.unreadCount > 0 ? COLOR.accent : '#141c33'
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.4
    ctx.stroke()
    drawText(ctx, badgeText, bx + badgeW / 2, cy + 0.5, {
      size: 9.5,
      weight: 900,
      color: opts.unreadCount > 0 ? COLOR.accentText : COLOR.muted,
      align: 'center',
      display: true
    })
  }
  ctx.restore()
  if (st.focused && !st.disabled) drawFocusRing(ctx, x, y, w, drawH, r)
}

export interface CombatLogPanelOpts {
  readonly scrollOffset?: number
  readonly visibleRows?: number
  readonly compact?: boolean
  readonly title?: string
  readonly headerControlsWidth?: number
}

const COMBAT_LOG_ROW_TEXT_COLOR: Readonly<Record<CombatLogEntry['category'], string>> = {
  attack: '#f5f7ff',
  crit: '#fff1a8',
  heal: '#c6ffe0',
  status: '#e5d4ff',
  combo: '#bff8ff',
  reaction: '#ffe0b5',
  hazard: '#ffd0ba',
  ko: '#ffc2cc',
  system: '#c4d4f2'
}

/** Translucent dark-glass collapsible Combat Log panel with category accents, turn chips, and scroll indicator. */
export function drawCombatLogPanel(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  entries: readonly CombatLogEntry[],
  opts: CombatLogPanelOpts = {}
) {
  const { x, y, width: w, height: h } = rect
  if (w < 40 || h < 40) return
  const compact = Boolean(opts.compact)
  const r = RADIUS.lg
  const headerH = compact ? 26 : 28
  const pad = compact ? 6 : 8

  ctx.save()
  // Soft drop shadow
  ctx.save()
  ctx.shadowColor = '#050814aa'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 5
  rr(ctx, x, y, w, h, r)
  ctx.fillStyle = '#090d1ad8'
  ctx.fill()
  ctx.restore()

  // Translucent dark-glass body
  rr(ctx, x, y, w, h, r)
  const bg = ctx.createLinearGradient(0, y, 0, y + h)
  bg.addColorStop(0, '#18233fe8')
  bg.addColorStop(1, '#0d1326f2')
  ctx.fillStyle = bg
  ctx.fill()

  // Subtle top bevel highlight
  ctx.save()
  rr(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1))
  ctx.clip()
  const gloss = ctx.createLinearGradient(0, y, 0, y + headerH + 6)
  gloss.addColorStop(0, '#7590c833')
  gloss.addColorStop(1, '#7590c800')
  ctx.fillStyle = gloss
  ctx.fillRect(x + 1, y + 1, w - 2, headerH + 6)
  ctx.restore()

  // Steel-blue inner rim + dark outer ink border
  rr(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(0, r - 1.5))
  ctx.strokeStyle = '#6c86bf88'
  ctx.lineWidth = 1.25
  ctx.stroke()
  rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()

  // Header strip
  const headerCy = y + headerH * 0.5 + 1
  drawIcon(ctx, 'scroll', x + pad + 7, headerCy, compact ? 11 : 12.5, COLOR.accentHi)
  const titleText = opts.title ?? 'COMBAT LOG'
  const controlsReserve = opts.headerControlsWidth ?? 78
  const titleX = x + pad + 18
  drawText(ctx, titleText, titleX, headerCy + 0.5, {
    size: compact ? 10 : 11,
    weight: 900,
    color: COLOR.accentHi,
    spacing: 0.9,
    display: true,
    stroke: true,
    strokeWidth: 2,
    maxW: Math.max(40, w - controlsReserve - 54)
  })

  // Recessed inner well for entries
  const wellX = x + pad
  const wellY = y + headerH + 2
  const wellW = Math.max(20, w - pad * 2)
  const wellH = Math.max(20, h - headerH - pad - 2)
  rr(ctx, wellX, wellY, wellW, wellH, RADIUS.sm)
  ctx.fillStyle = '#080d1ad4'
  ctx.fill()
  ctx.strokeStyle = '#33456e99'
  ctx.lineWidth = 1.2
  ctx.stroke()

  const rowH = compact ? 20 : 22
  const innerPad = 4
  const visibleRows = opts.visibleRows ?? Math.max(1, Math.floor((wellH - innerPad * 2) / rowH))
  const total = entries.length
  const maxScroll = getMaxCombatLogScroll(total, visibleRows)
  const scrollOffset = Math.max(0, Math.min(maxScroll, Math.floor(opts.scrollOffset ?? 0)))

  // Compact range / count pill in header
  const countLabel = total === 0
    ? '0'
    : scrollOffset > 0
      ? `${Math.max(1, total - scrollOffset - visibleRows + 1)}-${total - scrollOffset}/${total}`
      : `${total}`
  const countRightX = x + w - pad - controlsReserve - 2
  if (countRightX > titleX + 68) {
    drawChip(ctx, countRightX, headerCy - 8, countLabel, {
      h: 16,
      size: 9,
      align: 'right',
      bg: '#111a33cc',
      color: scrollOffset > 0 ? COLOR.accentHi : COLOR.muted,
      border: scrollOffset > 0 ? COLOR.accentLo : '#3d517d'
    })
  }

  if (total === 0) {
    drawText(ctx, 'No combat events yet.', wellX + wellW / 2, wellY + wellH / 2, {
      size: compact ? 10.5 : 11.5,
      weight: 600,
      color: COLOR.faint,
      align: 'center'
    })
    ctx.restore()
    return
  }

  const visible = getRecentCombatLog(entries, visibleRows, scrollOffset)
  const hasScrollbar = total > visibleRows
  const contentW = wellW - innerPad * 2 - (hasScrollbar ? 7 : 0)

  ctx.save()
  rr(ctx, wellX + 1, wellY + 1, wellW - 2, wellH - 2, Math.max(1, RADIUS.sm - 1))
  ctx.clip()

  for (let i = 0; i < visible.length; i++) {
    const entry = visible[i]
    const ry = wellY + innerPad + i * rowH
    const rcy = ry + rowH * 0.5

    // Subtle zebra tint
    if (i % 2 === 1) {
      rr(ctx, wellX + innerPad, ry + 1, contentW, rowH - 2, 4)
      ctx.fillStyle = '#ffffff0a'
      ctx.fill()
    }

    // Category accent bar
    rr(ctx, wellX + innerPad + 2, ry + 3, 3, rowH - 6, 1.5)
    ctx.fillStyle = entry.accentHex
    ctx.fill()

    // Turn chip
    const turnTag = `T${entry.turn}`
    const chipW = Math.max(compact ? 22 : 24, Math.round(measureText(ctx, turnTag, 9, 900, true) + 8))
    const chipH = compact ? 14 : 15
    const chipX = wellX + innerPad + 9
    const chipY = rcy - chipH * 0.5
    rr(ctx, chipX, chipY, chipW, chipH, 4)
    ctx.fillStyle = '#141e38'
    ctx.fill()
    ctx.strokeStyle = `${entry.accentHex}aa`
    ctx.lineWidth = 1.1
    ctx.stroke()
    drawText(ctx, turnTag, chipX + chipW * 0.5, rcy + 0.5, {
      size: 9,
      weight: 900,
      color: entry.accentHex,
      align: 'center',
      display: true
    })

    // Entry text
    const textX = chipX + chipW + 6
    const maxTextW = Math.max(24, wellX + innerPad + contentW - textX - 4)
    drawText(ctx, entry.text, textX, rcy + 0.5, {
      size: compact ? 10.5 : 11.2,
      weight: entry.category === 'crit' || entry.category === 'combo' || entry.category === 'ko' ? 800 : 700,
      color: COMBAT_LOG_ROW_TEXT_COLOR[entry.category],
      maxW: maxTextW,
      shadow: true
    })
  }
  ctx.restore()

  // Compact vertical scrollbar track & thumb when log exceeds visible rows
  if (hasScrollbar) {
    const trackX = wellX + wellW - 6
    const trackY = wellY + innerPad + 2
    const trackH = Math.max(12, wellH - innerPad * 2 - 4)
    rr(ctx, trackX, trackY, 3, trackH, 1.5)
    ctx.fillStyle = '#1f2c4d'
    ctx.fill()

    const thumbRatio = Math.min(1, visibleRows / total)
    const thumbH = Math.max(12, Math.round(trackH * thumbRatio))
    const scrollFrac = maxScroll > 0 ? 1 - scrollOffset / maxScroll : 1
    const thumbY = trackY + Math.round((trackH - thumbH) * scrollFrac)
    rr(ctx, trackX, thumbY, 3, thumbH, 1.5)
    ctx.fillStyle = scrollOffset > 0 ? COLOR.accentHi : '#7590c8'
    ctx.fill()
  }

  ctx.restore()
}

/**
 * Compact Battle HUD pill displaying active Endless Run Blessings count and short chips.
 */
export function drawEndlessBlessingsHudPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  blessings: readonly EndlessBlessingId[],
  compact = false
) {
  if (blessings.length === 0) return
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: '#2b2048',
    fillBot: '#17122c',
    border: '#ffcb57aa'
  })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 3) * 0.5
  const chipH = compact ? 15 : 17
  let cx = x + 6
  const maxX = x + w - 6

  // Count badge
  const countLabel = compact ? `${blessings.length}` : `BLESS ${blessings.length}`
  const countW = drawChip(ctx, cx, cy - chipH * 0.5, countLabel, {
    h: chipH,
    size: compact ? 8 : 8.5,
    color: '#ffe680',
    bg: '#4b3314',
    border: '#ffcb57'
  })
  cx += countW + 4

  let shown = 0
  for (let i = 0; i < blessings.length; i++) {
    const spec = ENDLESS_BLESSING_BY_ID[blessings[i]]
    if (!spec) continue
    const label = spec.shortLabel
    const estW = Math.round(measureText(ctx, label, compact ? 7.8 : 8.2, 800, true) + 12)
    const remainingAfter = blessings.length - i - 1
    const overflowReserve = remainingAfter > 0 ? 28 : 0
    if (cx + estW + overflowReserve > maxX) break
    const cw = drawChip(ctx, cx, cy - chipH * 0.5, label, {
      h: chipH,
      size: compact ? 7.8 : 8.2,
      color: spec.accentHex,
      bg: '#12182d',
      border: spec.accentHex
    })
    cx += cw + 4
    shown++
  }

  const hidden = blessings.length - shown
  if (hidden > 0 && cx + 22 <= maxX) {
    drawChip(ctx, cx, cy - chipH * 0.5, `+${hidden}`, {
      h: chipH,
      size: compact ? 8 : 8.5,
      color: '#ffe680',
      bg: '#2c224a',
      border: '#ffcb57'
    })
  }
}

/**
 * Sleek tappable Battle HUD Weather / Time-of-Day pill.
 * Shows "Rain · -15% Fire / +15% Frost" on desktop/tablet and a compact "Rain" badge on phones.
 */
export function drawWeatherHudPill(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  weather: BattleWeatherId,
  timeOfDay: TimeOfDayId,
  opts: {
    readonly compact?: boolean
    readonly expanded?: boolean
  },
  st: CanvasWidgetDrawState
): void {
  const spec = WEATHER_SPECS[weather]
  const compact = Boolean(opts.compact)
  const expanded = Boolean(opts.expanded || st.selected)
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: st.pressed ? 1 : 2.5,
    fill: st.hovered || expanded ? spec.bgTopHex : spec.bgTopHex,
    fillBot: spec.bgBotHex,
    border: expanded || st.hovered ? spec.accentHex : spec.borderHex + '99'
  })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 2) * 0.5
  const iconSize = compact ? 13 : 15
  drawWeatherIcon(ctx, x + (compact ? 12 : 14), cy, iconSize, weather, timeOfDay)

  const label = formatWeatherHudLabel(weather, timeOfDay, compact)
  const textX = x + (compact ? 23 : 27)
  const rightReserve = compact ? 16 : 18
  drawText(ctx, label, textX, cy + 3.5, {
    size: compact ? 9.5 : 10,
    weight: 800,
    color: weather === 'clear' ? '#eef4ff' : spec.accentHex,
    maxW: Math.max(24, w - (textX - x) - rightReserve),
    display: true
  })

  // Tiny inspect chevron indicator on right edge
  drawText(ctx, expanded ? '▴' : '▾', x + w - 8, cy + 3.2, {
    size: 9,
    weight: 900,
    color: spec.accentHex,
    align: 'right'
  })
}

/**
 * Compact tap-to-inspect Weather rules popover card rendered cleanly inside viewport bounds.
 */
export function drawWeatherDetailCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  weather: BattleWeatherId,
  timeOfDay: TimeOfDayId,
  compact = false
): void {
  const spec = WEATHER_SPECS[weather]
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: spec.bgTopHex + 'f5',
    fillBot: spec.bgBotHex + 'fa',
    border: spec.accentHex
  })

  const { x, y, width: w, height: h } = rect
  const pad = compact ? 8 : 10
  drawWeatherIcon(ctx, x + pad + 8, y + pad + 8, 16, weather, timeOfDay)
  drawText(ctx, `${spec.name.toUpperCase()} · ${TIME_OF_DAY_LABELS[timeOfDay].toUpperCase()}`, x + pad + 22, y + pad + 12, {
    size: compact ? 10 : 11,
    weight: 900,
    color: spec.accentHex,
    maxW: w - pad * 2 - 24,
    display: true
  })

  drawText(ctx, spec.ruleSummary, x + pad, y + pad + 28, {
    size: compact ? 9.5 : 10,
    weight: 800,
    color: '#ffffff',
    maxW: w - pad * 2
  })

  drawLabel(
    ctx,
    { x: x + pad, y: y + pad + 35, width: w - pad * 2, height: Math.max(24, h - pad * 2 - 35) },
    spec.detailDesc,
    {
      size: compact ? 9.5 : 10,
      weight: 600,
      color: '#dce8ff',
      wrap: true,
      lineHeight: compact ? 12.5 : 13.5
    }
  )
}

/**
 * Sleek comic/tactical Battle Banter speech pill rendered during combat for bonded hero pairs.
 * Strictly non-blocking (`blocksPointer: false`) and compact so mobile viewports stay unobstructed.
 */
export function drawBattleBanterToast(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  banter: BattleBanterEntry,
  opts: { readonly portrait?: CanvasImageSource; readonly compact?: boolean } = {}
) {
  const { x, y, width: w, height: h } = rect
  if (w < 60 || h < 28) return
  const compact = Boolean(opts.compact || h <= 44 || w < 360)
  const fadeIn = Math.min(1, Math.max(0, banter.age / 0.22))
  const remaining = Math.max(0, banter.duration - banter.age)
  const fadeOut = Math.min(1, remaining / 0.45)
  const alpha = Math.max(0.05, Math.min(fadeIn, fadeOut))

  const isRank3 = banter.bondRank >= 3
  const rimCol = isRank3 ? '#ffd978' : banter.bondRank === 2 ? '#ff9fd0' : '#f07cb8'
  const badgeBg = isRank3 ? '#6b470c' : '#631b43'
  const badgeCol = isRank3 ? '#ffe89c' : '#ffd4ea'

  ctx.save()
  ctx.globalAlpha = alpha

  drawSurface(ctx, rect, {
    r: Math.min(14, h * 0.36),
    lipH: 3,
    fill: '#2c1f3de8',
    fillBot: '#18142bf2',
    rim: rimCol + 'cc'
  })

  // Left accent bar
  rr(ctx, x - 1.5, y + 8, 4, Math.max(14, h - 19), 2)
  ctx.fillStyle = rimCol
  ctx.fill()

  const pad = compact ? 6 : 8
  const ps = Math.min(compact ? 30 : 34, h - pad * 2 - 2)
  const px = x + pad + 2
  const py = y + Math.round((h - 3 - ps) * 0.5)
  if (opts.portrait) {
    drawPortraitTile(ctx, px, py, ps, opts.portrait, {
      ring: rimCol,
      ringW: 2,
      r: 8,
      bg: '#42224c'
    })
  } else {
    rr(ctx, px, py, ps, ps, 8)
    ctx.fillStyle = '#42224c'
    ctx.fill()
    ctx.strokeStyle = rimCol
    ctx.lineWidth = 2
    ctx.stroke()
    drawIcon(ctx, 'heart', px + ps * 0.5, py + ps * 0.5, ps * 0.52, rimCol)
  }

  const tx = px + ps + (compact ? 7 : 9)
  const maxTextW = Math.max(40, x + w - pad - tx)
  const nameY = y + (compact ? 12 : 13.5)
  const quipY = y + (compact ? h - 13.5 : h - 14.5)

  const speakerLabel = compact ? HERO_SHORT_NAMES[banter.speakerHeroId] : banter.speakerName
  const rankLabel = `♥ R${banter.bondRank}`
  const rankW = Math.round(measureText(ctx, rankLabel, 8.5, 900, true) + 11)
  const partnerLabel = `w/ ${HERO_SHORT_NAMES[banter.partnerHeroId]}`
  const partnerW = Math.round(measureText(ctx, partnerLabel, 8.5, 700, true) + 6)
  const nameMaxW = Math.max(40, maxTextW - rankW - 6)
  const speakerW = Math.min(nameMaxW, Math.round(measureText(ctx, speakerLabel, compact ? 10.5 : 11.5, 900, true)))

  drawText(ctx, speakerLabel, tx, nameY, {
    size: compact ? 10.5 : 11.5,
    weight: 900,
    color: '#ffeaf5',
    maxW: nameMaxW,
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  const rankX = tx + speakerW + 6
  const drawnRankW = drawChip(ctx, rankX, nameY - 7.5, rankLabel, {
    h: 15,
    size: 8.5,
    color: badgeCol,
    bg: badgeBg,
    border: rimCol
  })

  if (rankX + drawnRankW + 6 + partnerW <= x + w - pad) {
    drawText(ctx, partnerLabel, x + w - pad, nameY, {
      size: 8.5,
      weight: 700,
      color: '#c8b4dc',
      align: 'right',
      maxW: partnerW + 4,
      display: true
    })
  }

  drawText(ctx, `"${banter.text}"`, tx, quipY, {
    size: compact ? 10.5 : 11.5,
    weight: 750,
    color: '#ffffff',
    maxW: maxTextW,
    shadow: true
  })

  ctx.restore()
}
