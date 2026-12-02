import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { CombatForecast, CombatForecastAlt, ElementalComboPreview } from '../types.ts'
import { formatCoverForecastBadge } from '../destructible-cover.ts'
import { COLOR, RADIUS } from './tokens.ts'
import { drawSurface, drawPortraitTile, rr, drawIcon, drawText, measureText, drawChip, drawWell, drawKeycap } from './primitives.ts'
import { statusChipStyle } from './shared-widgets.ts'

// ===========================================================================
// Pre-Attack Combat Forecast Card & Skill Comparison Chips
// ===========================================================================

function comboBadgeStyle(combo: ElementalComboPreview): { text: string; bg: string; color: string; border: string } {
  if (combo.id === 'shatter') {
    return { text: combo.badgeText, bg: '#1a4f7a', color: '#ffe66e', border: '#7ef0ff' }
  }
  if (combo.id === 'freeze') {
    return { text: combo.badgeText, bg: '#0f4c75', color: '#c8f8ff', border: '#84e8ff' }
  }
  if (combo.id === 'wildfire') {
    return { text: combo.badgeText, bg: '#8a2708', color: '#ffdf78', border: '#ff8f38' }
  }
  return { text: combo.badgeText, bg: '#3f5908', color: '#c8ff5c', border: '#ff8f38' }
}

/**
 * Chunky stylized Tactics Combat Forecast banner ("X -> Y", projected damage/crit range,
 * segmented HP preview with pulsing damage chunk + KO stamp, high ground & status badges).
 */
export function drawCombatForecast(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  fc: CombatForecast,
  o: {
    attackerPortrait?: CanvasImageSource
    targetPortrait?: CanvasImageSource
    compact?: boolean
    locked?: boolean
    isTouch?: boolean
  } = {}
) {
  const isRevive = Boolean(fc.isRevive)
  const isHeal = isRevive || (!fc.isOffensive && fc.targetTeam === 'ally')
  const isEmpty = fc.emptyTileTarget || fc.targetTeam === 'none'
  const showCounterWarn = !isEmpty && !isHeal && Boolean(fc.canCounter && (fc.counterDmg ?? 0) > 0)
  const showCounterAvoid = !isEmpty && !isHeal && !showCounterWarn && (fc.counterAvoidReason === 'flank' || fc.counterAvoidReason === 'backstab')
  const comboStyle = fc.elementalCombo ? comboBadgeStyle(fc.elementalCombo) : null
  const accent = fc.friendlyFire
    ? '#ff4588'
    : isRevive
      ? COLOR.accent
      : fc.lethalNormal
        ? '#ff5768'
        : showCounterWarn && fc.counterLethal
          ? '#ff5768'
          : comboStyle
            ? comboStyle.border
            : isHeal
            ? COLOR.good
            : isEmpty
              ? COLOR.muted
              : fc.requiresMove ? '#ff9f38' : COLOR.accent
  drawSurface(ctx, rect, {
    r: RADIUS.lg,
    lipH: 4,
    fill: fc.friendlyFire ? '#47223d' : '#2b3961',
    fillBot: fc.friendlyFire ? '#261224' : '#18223d',
    rim: accent + 'aa'
  })

  const { x, y, width: w } = rect
  const pad = o.compact ? 8 : 10
  const ps = o.compact ? 30 : 34
  const topY = y + pad

  // Left: Attacker portrait
  drawPortraitTile(ctx, x + pad, topY, ps, o.attackerPortrait, {
    ring: COLOR.ally,
    ringW: 2.2,
    r: 8,
    bg: '#365f99'
  })

  const isCoverDirectTarget = !isEmpty && fc.targetUid === null && (fc.damagedCoverCount ?? 0) > 0
  // Right: Target portrait, Destructible Cover emblem, or Empty Ground crosshair tile
  const rpx = x + w - pad - ps
  if (isEmpty) {
    rr(ctx, rpx, topY, ps, ps, 8)
    ctx.fillStyle = '#1b243d'
    ctx.fill()
    ctx.strokeStyle = comboStyle ? comboStyle.border : '#6c7ea8'
    ctx.lineWidth = 2
    ctx.stroke()
    drawIcon(ctx, 'target', rpx + ps / 2, topY + ps / 2, ps * 0.56, comboStyle ? comboStyle.color : COLOR.muted)
  } else if (isCoverDirectTarget) {
    rr(ctx, rpx, topY, ps, ps, 8)
    ctx.fillStyle = fc.willShatterCover ? '#5c2814' : '#3a3447'
    ctx.fill()
    ctx.strokeStyle = fc.willShatterCover ? '#ff8a3d' : '#c9a66b'
    ctx.lineWidth = 2.2
    ctx.stroke()
    drawIcon(ctx, 'shield', rpx + ps / 2, topY + ps / 2, ps * 0.54, fc.willShatterCover ? '#ffd180' : '#dfe4f2')
  } else {
    drawPortraitTile(ctx, rpx, topY, ps, o.targetPortrait, {
      ring: fc.friendlyFire ? '#ff5ca8' : isHeal ? COLOR.good : COLOR.enemy,
      ringW: 2.2,
      r: 8,
      bg: fc.friendlyFire ? '#6e2249' : isHeal ? '#235e46' : '#7a3040'
    })
  }

  // Center header: "Attacker -> Target" + action pill
  const midX = x + pad + ps + 8
  const midW = w - (pad + ps + 8) * 2
  const cx = midX + midW / 2
  const attShort = fc.attackerName.split(' ').pop() ?? fc.attackerName
  const tgtShort = fc.targetName
  drawText(ctx, `${attShort}  >  ${tgtShort}`, cx, topY + 9, {
    size: o.compact ? 11.5 : 12.5,
    weight: 900,
    color: fc.friendlyFire ? '#ffc2dd' : '#ffffff',
    align: 'center',
    maxW: midW,
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })

  // Action + tactical modifier chips (priority: Elemental Combo / OA Risk / Revive / Friendly Fire / Pincer / Backstab / Flank first!)
  const tags: { text: string; bg: string; color: string; border?: string }[] = []
  if (comboStyle) {
    tags.push(comboStyle)
  }
  if (fc.opportunityAttacks && fc.opportunityAttacks.triggers.length > 0) {
    const oa = fc.opportunityAttacks
    const oaLabel = oa.lethal
      ? `⚠ OA LETHAL!`
      : oa.totalHpLoss > 0
        ? `⚠ OA -${oa.totalHpLoss} HP`
        : `⚠ OA BLK`
    tags.push({
      text: oaLabel,
      bg: oa.lethal ? '#8c1424' : '#7a2c0e',
      color: oa.lethal ? '#ffd6dc' : '#ffd28a'
    })
  }
  if (isRevive) {
    tags.push({
      text: fc.reviveKoCountdown ? `REVIVE · KO ${fc.reviveKoCountdown}` : 'REVIVE!',
      bg: '#6e4d08',
      color: '#ffe88a'
    })
  }
  if (fc.friendlyFire) {
    tags.push({
      text: fc.friendlyFireCount > 1 ? `ALLY HIT x${fc.friendlyFireCount}!` : 'FRIENDLY FIRE!',
      bg: '#8a1647',
      color: '#ffd4e6'
    })
  }
  const hasPincer = Boolean(fc.pincerAssisterUid && (fc.pincerDmg ?? 0) > 0)
  if (hasPincer && fc.pincerDmg) {
    const allyShort = (fc.pincerAssisterName ?? 'Ally').split(' ').pop() ?? 'Ally'
    const heartPrefix = fc.bondPincerBonus ? '♥ ' : ''
    const fullLabel = `${heartPrefix}PINCER +${fc.pincerDmg} (${allyShort})`
    const fullW = Math.round(measureText(ctx, fullLabel, 8.5, 900, true) + 12)
    tags.push({
      text: fullW <= midW + 6 ? fullLabel : `${heartPrefix}PINCER +${fc.pincerDmg}`,
      bg: '#7a4d04',
      color: '#ffe878',
      border: fc.bondPincerBonus ? '#ff99cc' : '#ffd45c'
    })
  }
  if (fc.bondCombo) {
    const bc = fc.bondCombo
    const fullCombo = `♥ BOND · ${bc.badgeText.replace(/^♥/, '')}`
    const fullComboW = Math.round(measureText(ctx, fullCombo, 8.5, 900, true) + 12)
    const badgeW = Math.round(measureText(ctx, bc.badgeText, 8.5, 900, true) + 12)
    const ultraCompact = bc.bonusDmg > 0
      ? `♥R${bc.rank} +${bc.bonusDmg}`
      : bc.ctGain > 0
        ? `♥R${bc.rank} +${bc.ctGain}CT`
        : `♥R${bc.rank} BOND`
    const comboText = fullComboW <= midW + 6
      ? fullCombo
      : badgeW <= midW + 6
        ? bc.badgeText
        : ultraCompact
    tags.push({
      text: comboText,
      bg: bc.rank >= 3 ? '#6b1d4a' : '#57183c',
      color: bc.rank >= 3 ? '#ffe89c' : '#ffd1e8',
      border: bc.rank >= 3 ? '#ffd978' : '#ff8ec4'
    })
  } else if (fc.bondAssistRank && fc.bondAssistAtkPct && fc.isOffensive && !isEmpty) {
    const bondLabel = fc.bondAssistCritPct
      ? `♥+5% BOND · +${fc.bondAssistCritPct}% CRIT`
      : `♥+${fc.bondAssistAtkPct}% BOND`
    const fullBondW = Math.round(measureText(ctx, bondLabel, 8.5, 900, true) + 12)
    tags.push({
      text: fullBondW <= midW + 6 ? bondLabel : `♥+${fc.bondAssistAtkPct}% BOND`,
      bg: '#661a44',
      color: fc.bondAssistRank >= 3 ? '#ffe89c' : '#ffd1e8',
      border: fc.bondAssistRank >= 3 ? '#ffd978' : '#ff8ec4'
    })
  }
  if (fc.isOffensive && !isEmpty) {
    if (fc.attackArc === 'back') tags.push({ text: 'BACKSTAB +30%', bg: '#5e1a6e', color: '#ffbaff' })
    else if (fc.attackArc === 'flank') tags.push({ text: 'FLANK +15%', bg: '#6e450a', color: '#ffe078' })
  }
  if (fc.displacementPreview) {
    const dp = fc.displacementPreview
    if (dp.kind === 'swap') {
      tags.push({
        text: dp.moved ? 'SWAP' : 'SWAP BLOCKED',
        bg: dp.moved ? '#4e2778' : '#3a2d4a',
        color: dp.moved ? '#e8c4ff' : '#b8aec9'
      })
    } else {
      const verb = dp.kind === 'pull' ? 'PULL' : 'PUSH'
      const isLedge = dp.collidedWith === 'void' || dp.collidedWith === 'water' || dp.collidedWith === 'lava'
      const pushLabel = dp.collidedWith !== 'none' && dp.collisionDmg > 0
        ? `${verb} ${dp.distance} → ${isLedge ? 'LEDGE' : 'COLLIDE'} +${dp.collisionDmg}`
        : `${verb} ${dp.distance}${dp.iceSlid ? ' +ICE' : ''}`
      tags.push({
        text: pushLabel,
        bg: dp.collisionDmg > 0 ? '#7d3012' : '#16586b',
        color: dp.collisionDmg > 0 ? '#ffd08a' : '#9ef7ff'
      })
      if (dp.fallDmg > 0) {
        tags.push({ text: `FALL +${dp.fallDmg}`, bg: '#7a2514', color: '#ffc285' })
      }
      if (dp.hazardKind === 'lava_geyser') {
        tags.push({ text: 'GEYSER!', bg: '#8a230e', color: '#ffbd7a' })
      } else if (dp.hazardKind === 'cursed_altar') {
        tags.push({ text: 'ALTAR!', bg: '#5a1e78', color: '#ebb8ff' })
      }
      if (dp.causesStun) {
        tags.push({ text: '+STUN', bg: '#6e5208', color: '#ffe88a' })
      }
    }
  }
  const coverBadge = formatCoverForecastBadge(fc, o.compact)
  if (coverBadge) {
    tags.push({
      text: coverBadge,
      bg: fc.willShatterCover ? '#823110' : '#5e4516',
      color: fc.willShatterCover ? '#ffe29e' : '#f5d48c',
      border: fc.willShatterCover ? '#ff9642' : '#c99b44'
    })
  }
  tags.push({
    text: fc.actionName.toUpperCase(),
    bg: fc.mode === 'strike' ? '#3d4f80' : fc.mode === 'tactic' ? '#633487' : '#1b558a',
    color: '#ffffff'
  })
  if (fc.requiresMove) tags.push({ text: 'MOVE+HIT', bg: '#7d4408', color: '#ffd98a' })
  if (fc.elevationDiff > 0) {
    const pct = fc.elevationDiff >= 3 ? 35 : fc.elevationDiff === 2 ? 28 : 20
    tags.push({ text: `HIGH +${pct}%`, bg: '#6e5208', color: COLOR.accentHi })
  } else if (fc.elevationDiff < 0 && fc.isOffensive) {
    const pct = fc.elevationDiff <= -2 ? -15 : -8
    tags.push({ text: `UPHILL ${pct}%`, bg: '#5e2c26', color: '#ffb5a8' })
  }
  if (fc.coverBonus > 0 && fc.isOffensive) {
    tags.push({ text: `COVER +${fc.coverBonus} DEF`, bg: '#27466b', color: '#a8dcff' })
  }
  if (fc.terrainDefBonus !== 0 && fc.isOffensive) {
    tags.push({
      text: fc.terrainDefBonus > 0 ? `TERRAIN +${fc.terrainDefBonus}` : `EXPOSED ${fc.terrainDefBonus}`,
      bg: fc.terrainDefBonus > 0 ? '#2b4752' : '#69341a',
      color: fc.terrainDefBonus > 0 ? '#a8e6e2' : '#ffd1a3'
    })
  }
  if (fc.empowered) tags.push({ text: 'BUFF +35%', bg: '#6e5208', color: COLOR.accentHi })
  if (fc.weatherNote && fc.isOffensive) {
    const isNerf = (fc.weatherDamageMul ?? 1) < 1
    const isDusk = fc.weatherNote.startsWith('DUSK')
    tags.push({
      text: fc.weatherNote,
      bg: isDusk ? '#522559' : isNerf ? '#422c4a' : '#164666',
      color: isDusk ? '#ffb580' : isNerf ? '#ffb8c6' : '#9ef0ff',
      border: isDusk ? '#ff9c63' : isNerf ? '#ff8ca6' : '#69c9ff'
    })
  }
  if (fc.targetTaunting) tags.push({ text: 'TAUNT', bg: '#8a241b', color: '#ffd4c2' })
  if (fc.aoeTargets > 1) tags.push({ text: `AOE x${fc.aoeTargets}`, bg: '#6e2336', color: '#ffd0d6' })
  if (fc.status) tags.push(statusChipStyle(fc.status))
  if (fc.selfStatus && fc.selfStatus !== fc.status) tags.push(statusChipStyle(fc.selfStatus, '+'))

  const chipH = 15
  const chipY = topY + 19
  let tagTotal = 0
  const measured = tags.map(t => {
    const cw = Math.round(measureText(ctx, t.text, 8.5, 900, true) + 12)
    return { ...t, cw }
  })
  const visibleTags: typeof measured = []
  for (const t of measured) {
    const nextW = tagTotal + (visibleTags.length > 0 ? 4 : 0) + t.cw
    if (nextW <= midW + 6) {
      visibleTags.push(t)
      tagTotal = nextW
    }
  }
  let tx = cx - tagTotal / 2
  for (const t of visibleTags) {
    drawChip(ctx, tx, chipY, t.text, { h: chipH, size: 8.5, color: t.color, bg: t.bg, border: t.border ?? COLOR.outline })
    tx += t.cw + 4
  }

  // Divider well for damage readout + projected HP bar
  const wellY = topY + ps + 6
  const wellH = o.compact ? 42 : 46
  drawWell(ctx, { x: x + pad, y: wellY, width: w - pad * 2, height: wellH }, RADIUS.sm)

  const innerX = x + pad + 8
  const innerW = w - pad * 2 - 16

  if (isEmpty) {
    if (fc.elementalCombo?.id === 'wildfire') {
      drawText(ctx, 'WILDFIRE SPREAD', innerX, wellY + 15, {
        size: o.compact ? 12 : 13,
        weight: 900,
        color: '#ffad42',
        maxW: innerW * 0.65,
        display: true
      })
      drawText(ctx, `${fc.elementalCombo.affectedTiles.length} GRASS TILES`, innerX + innerW, wellY + 15, {
        size: 10,
        weight: 800,
        color: '#ffdf78',
        align: 'right',
        display: true
      })
      drawText(ctx, 'Ignites connected tall grass (10 Fire DMG + Burn)', innerX, wellY + wellH - 11, {
        size: 9.5,
        weight: 700,
        color: '#ffd0a6',
        maxW: innerW,
        display: true
      })
      return
    }
    drawText(ctx, 'NO TARGETS IN AREA', innerX, wellY + 15, {
      size: o.compact ? 12 : 13,
      weight: 900,
      color: COLOR.muted,
      maxW: innerW * 0.65,
      display: true
    })
    drawText(ctx, fc.selfShield > 0 ? `+${fc.selfShield} SELF SHD` : 'FREE TARGET', innerX + innerW, wellY + 15, {
      size: 10,
      weight: 800,
      color: fc.selfShield > 0 ? COLOR.ap : COLOR.faint,
      align: 'right',
      display: true
    })
    drawText(
      ctx,
      o.isTouch
        ? 'Tap to cast on empty ground anyway (spends action & cooldown)'
        : 'Click to cast on empty ground anyway (spends action & cooldown)',
      innerX,
      wellY + wellH - 11,
      {
      size: 9.5,
      weight: 700,
      color: COLOR.faint,
      maxW: innerW,
      display: true
    })
    return
  }

  if (isHeal) {
    const parts: string[] = []
    if (isRevive) parts.push(`REVIVE +${fc.healAmount} HP`)
    else if (fc.healAmount > 0) parts.push(`+${fc.healAmount} HP`)
    if (fc.shieldAmount > 0) parts.push(`+${fc.shieldAmount} SHD`)
    drawText(ctx, parts.join('  ') || 'SUPPORT', innerX, wellY + 14, {
      size: o.compact ? 13.5 : 15.5,
      weight: 900,
      color: isRevive ? '#ffe88a' : COLOR.good,
      maxW: innerW * 0.62,
      display: true,
      stroke: true,
      strokeWidth: 2.6
    })
    drawText(ctx, isRevive ? `KO -> ${fc.targetHpAfterNormal} HP` : `HP ${fc.targetHpBefore} -> ${fc.targetHpAfterNormal}`, innerX + innerW, wellY + 14, {
      size: 11,
      weight: 900,
      color: isRevive ? '#ffe88a' : '#b8ffda',
      align: 'right',
      maxW: innerW * 0.38,
      display: true
    })
  } else {
    const totalBonusDmg = (fc.pincerDmg && fc.pincerDmg > 0 ? fc.pincerDmg : 0)
      + (fc.displacementPreview?.totalBonusDmg ?? 0)
      + (fc.elementalCombo?.bonusDamage ?? 0)
    const bonusSuffix = totalBonusDmg > 0 ? ` (+${totalBonusDmg})` : ''
    const dmgStr = fc.critChance > 0 && fc.critDmg > fc.normalDmg
      ? `${fc.normalDmg}-${fc.critDmg}${bonusSuffix} DMG`
      : `${fc.normalDmg}${bonusSuffix} DMG`
    drawText(ctx, dmgStr, innerX, wellY + 14, {
      size: o.compact ? 14 : 16.5,
      weight: 900,
      color: fc.lethalNormal ? '#ff7c89' : comboStyle ? comboStyle.color : COLOR.accentHi,
      maxW: innerW * 0.56,
      display: true,
      stroke: true,
      strokeWidth: 2.8
    })

    // Right side of damage row: KO stamp or Crit % / Self-Shield
    const rightX = innerX + innerW
    if (fc.lethalNormal) {
      drawChip(ctx, rightX, wellY + 5, isCoverDirectTarget ? 'SHATTER!' : 'KO!', {
        h: 18,
        size: 10,
        color: '#ffffff',
        bg: isCoverDirectTarget ? '#c44d16' : COLOR.danger,
        border: COLOR.outline,
        align: 'right'
      })
    } else if (fc.lethalCrit) {
      drawChip(ctx, rightX, wellY + 5, `CRIT KO ${Math.round(fc.critChance * 100)}%`, {
        h: 18,
        size: 9,
        color: COLOR.accentText,
        bg: COLOR.accent,
        border: COLOR.outline,
        align: 'right'
      })
    } else if (fc.critChance > 0) {
      drawText(ctx, `CRIT ${Math.round(fc.critChance * 100)}%${fc.selfShield > 0 ? `  +${fc.selfShield} SHD` : ''}`, rightX, wellY + 14, {
        size: 10,
        weight: 800,
        color: COLOR.muted,
        align: 'right',
        maxW: innerW * 0.46,
        display: true
      })
    } else if (fc.selfShield > 0) {
      drawText(ctx, `+${fc.selfShield} SELF SHD`, rightX, wellY + 14, {
        size: 10,
        weight: 800,
        color: COLOR.ap,
        align: 'right',
        maxW: innerW * 0.46,
        display: true
      })
    }
  }

  // Projected Target HP Bar (shows remaining HP + pulsing preview delta!)
  const barY = wellY + wellH - 14
  const barH = 9
  const hpText = isHeal
    ? `${fc.targetHpAfterNormal}/${fc.targetMaxHp}`
    : `${fc.targetHpBefore} -> ${fc.targetHpAfterNormal}${fc.targetShieldBefore > 0 ? ` (SHD ${fc.targetShieldBefore})` : ''}`
  const hpTextW = Math.min(innerW * 0.44, measureText(ctx, hpText, 9.5, 800, true) + 6)
  const barW = Math.max(60, innerW - hpTextW - 6)

  rr(ctx, innerX, barY, barW, barH, 4.5)
  ctx.fillStyle = COLOR.wellDeep
  ctx.fill()

  const maxHp = Math.max(1, fc.targetMaxHp)
  const beforeRatio = Math.max(0, Math.min(1, fc.targetHpBefore / maxHp))
  const afterRatio = Math.max(0, Math.min(1, fc.targetHpAfterNormal / maxHp))
  const pulse = 0.65 + 0.35 * Math.sin(performance.now() / 160)

  if (isHeal) {
    if (afterRatio > 0) {
      rr(ctx, innerX + 1, barY + 1, Math.max(4, (barW - 2) * afterRatio), barH - 2, 3.5)
      ctx.fillStyle = `rgba(62, 224, 127, ${pulse.toFixed(2)})`
      ctx.fill()
    }
    if (beforeRatio > 0) {
      rr(ctx, innerX + 1, barY + 1, Math.max(4, (barW - 2) * beforeRatio), barH - 2, 3.5)
      ctx.fillStyle = COLOR.goodLo
      ctx.fill()
    }
  } else {
    // Pulsing amber-gold damage loss preview
    if (beforeRatio > 0) {
      rr(ctx, innerX + 1, barY + 1, Math.max(4, (barW - 2) * beforeRatio), barH - 2, 3.5)
      ctx.fillStyle = `rgba(255, 200, 59, ${pulse.toFixed(2)})`
      ctx.fill()
    }
    // Remaining HP after normal hit
    if (afterRatio > 0) {
      rr(ctx, innerX + 1, barY + 1, Math.max(4, (barW - 2) * afterRatio), barH - 2, 3.5)
      ctx.fillStyle = COLOR.enemy
      ctx.fill()
    }
  }
  rr(ctx, innerX, barY, barW, barH, 4.5)
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.stroke()

  drawText(ctx, hpText, innerX + innerW, barY + barH / 2 + 0.5, {
    size: 9.5,
    weight: 900,
    color: fc.lethalNormal ? '#ff8a96' : '#dce6ff',
    align: 'right',
    maxW: hpTextW,
    display: true
  })

  // Counter-Attack Warning / Avoidance Strip
  if (showCounterWarn || showCounterAvoid) {
    const stripY = wellY + wellH + 4
    const stripH = 18
    const hasStripRoom = stripY + stripH <= y + rect.height - 2
    if (showCounterWarn) {
      const dmg = fc.counterDmg ?? 0
      const lethal = Boolean(fc.counterLethal)
      const label = lethal ? 'COUNTER LETHAL!' : `COUNTER -${dmg} HP`
      const bg = lethal ? '#8a1628' : '#733510'
      const border = lethal ? '#ff6b7a' : '#ffad42'
      const textCol = lethal ? '#ffd9de' : '#ffe2a8'
      if (hasStripRoom) {
        const sx = x + pad
        const sw = w - pad * 2
        ctx.save()
        rr(ctx, sx, stripY, sw, stripH, 6)
        ctx.fillStyle = bg
        ctx.fill()
        ctx.strokeStyle = border
        ctx.lineWidth = 1.6
        ctx.stroke()
        drawIcon(ctx, lethal ? 'skull' : 'sword', sx + 11, stripY + stripH / 2, 10, textCol)
        drawText(ctx, label, sx + 21, stripY + stripH / 2 + 0.5, {
          size: 9.5,
          weight: 900,
          color: textCol,
          maxW: sw - 82,
          display: true,
          shadow: true
        })
        drawText(ctx, lethal ? `-${dmg} HP` : 'FRONTAL', sx + sw - 7, stripY + stripH / 2 + 0.5, {
          size: 8.5,
          weight: 900,
          color: lethal ? '#ff99a5' : '#ffc978',
          align: 'right',
          display: true
        })
        ctx.restore()
      } else {
        drawChip(ctx, x + w - pad, wellY - 11, label, {
          h: 16,
          size: 8.5,
          color: textCol,
          bg,
          border,
          align: 'right'
        })
      }
    } else if (showCounterAvoid) {
      const avoidTag = fc.counterAvoidReason === 'backstab' ? 'NO COUNTER (BACKSTAB)' : 'NO COUNTER (FLANK)'
      const bg = '#15402c'
      const border = '#3ee07f'
      const textCol = '#a8ffd0'
      if (hasStripRoom) {
        const sx = x + pad
        const sw = w - pad * 2
        ctx.save()
        rr(ctx, sx, stripY, sw, stripH, 6)
        ctx.fillStyle = bg
        ctx.fill()
        ctx.strokeStyle = border
        ctx.lineWidth = 1.4
        ctx.stroke()
        drawIcon(ctx, 'check', sx + 11, stripY + stripH / 2, 9.5, textCol)
        drawText(ctx, avoidTag, sx + 21, stripY + stripH / 2 + 0.5, {
          size: 9,
          weight: 900,
          color: textCol,
          maxW: sw - 28,
          display: true
        })
        ctx.restore()
      } else {
        drawChip(ctx, x + w - pad, wellY - 11, avoidTag, {
          h: 16,
          size: 8.5,
          color: textCol,
          bg,
          border,
          align: 'right'
        })
      }
    }
  }
}

/** Clickable Strike vs Skill comparison chip rendered inside the Combat Forecast card. */
export function drawForecastAltChip(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  alt: CombatForecastAlt,
  st: CanvasWidgetDrawState,
  opts?: { readonly hideKeycap?: boolean }
) {
  const active = alt.active
  const hot = st.hovered || st.focused
  const pressed = st.pressed
  const { x, width: w, height: h } = rect
  const y = rect.y + (pressed ? 1.5 : 0)
  const drawH = h - (pressed ? 1.5 : 0)
  const r = RADIUS.sm

  drawSurface(ctx, { x, y, width: w, height: drawH }, {
    r,
    lipH: pressed ? 1 : 2.5,
    fill: active ? '#4a62a0' : hot ? '#3a4e7d' : '#243154',
    fillBot: active ? '#2b3d6e' : '#18223d',
    rim: active ? COLOR.accentHi : '#ffffff22',
    shadow: false
  })
  if (active) {
    rr(ctx, x + 1.5, y + 1.5, w - 3, drawH - 3, Math.max(2, r - 1))
    ctx.strokeStyle = COLOR.accent
    ctx.lineWidth = 2
    ctx.stroke()
  }

  const faceH = drawH - (pressed ? 1 : 2.5)
  const cy = y + faceH / 2
  const showKeycap = !opts?.hideKeycap && Boolean(alt.keycap)
  if (showKeycap) {
    drawKeycap(ctx, x + 5, cy - 7.5, alt.keycap, 15)
  }

  const valStr = alt.isRevive
    ? `REV +${alt.healAmount}`
    : alt.healAmount > 0
      ? `+${alt.healAmount} HP`
      : alt.lethalNormal
        ? `${alt.normalDmg} KO!`
        : alt.critDmg > alt.normalDmg
          ? `${alt.normalDmg}-${alt.critDmg}`
          : `${alt.normalDmg}`
  const valCol = alt.isRevive ? '#ffe88a' : alt.healAmount > 0 ? COLOR.good : alt.lethalNormal ? '#ff7c89' : COLOR.accentHi
  const valW = Math.min(w * 0.44, measureText(ctx, valStr, 10.5, 900, true) + 6)
  const nameX = showKeycap ? x + 24 : x + 8

  drawText(ctx, alt.name, nameX, cy + 0.5, {
    size: 10.5,
    weight: 900,
    color: active ? '#ffffff' : '#d2ddf7',
    maxW: Math.max(24, w - (nameX - x) - 6 - valW),
    display: true,
    shadow: true
  })
  drawText(ctx, valStr, x + w - 6, cy + 0.5, {
    size: 10.5,
    weight: 900,
    color: valCol,
    align: 'right',
    maxW: valW,
    display: true,
    stroke: true,
    strokeWidth: 1.8
  })
}
