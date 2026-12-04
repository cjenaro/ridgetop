import type { HudPainter } from 'ridgetop'
import { TACTIC_BY_ID } from '../data.ts'
import { facingPickerAnchor } from '../scene/camera-math.ts'
import { computeDangerZone, computeEnemyThreat, computeZocPerimeterTiles, evaluateAllFacingExposures, formatCoverTooltip, formatOpportunityWarning, getCoverHp, getHeroSkill, getTacticByUid, getTelegraphsAtCell, getUnitByUid, isChestClaimed, isDeployTile, isDestructibleCover, isEnemyShrouded, unitAt } from '../simulation.ts'
import { FACING_DIRS, cellHeightLevel, gridToWorld, isUnitDowned } from '../types.ts'
import { COLOR, drawBattleObjectiveIntro } from '../ui-art.ts'
import { TERRAIN_LABEL } from './session.ts'
import type { CrownshardSession } from './session.ts'
import { resolveActiveForecast, resolveHoveredMoveOa } from './battle-controller.ts'

  // =========================================================================
  // WORLD-SPACE BATTLE HUD (HP BARS, FLOATING DAMAGE, TERRAIN PILL, BANNER)
  // =========================================================================

  export function paintHud(s: CrownshardSession, g: HudPainter, ctx: CanvasRenderingContext2D) {
    const battle = s.state.battle
    if (s.screen !== 'battle' || !battle) return

    const hovered = s.scene.getHoveredCell()
    const hoveredEnemy = hovered && hovered.row < battle.rows && hovered.col < battle.cols
      ? unitAt(battle, hovered.col, hovered.row)
      : undefined
    const selectedUnit = getUnitByUid(battle, battle.selectedUnitUid)
    const inspectedEnemy = hoveredEnemy?.team === 'enemy' && !isEnemyShrouded(battle, hoveredEnemy)
      ? hoveredEnemy
      : selectedUnit?.team === 'enemy' && !isEnemyShrouded(battle, selectedUnit)
        ? selectedUnit
        : undefined
    const dangerMap = s.dangerZoneOn ? computeDangerZone(battle) : null
    const allyFlankRisk = new Map<string, 'flank' | 'back'>()
    if (dangerMap) {
      for (const et of dangerMap.enemyThreats) {
        for (const ft of et.flankThreatTiles) {
          const prev = allyFlankRisk.get(ft.targetUid)
          if (!prev || ft.arc === 'back') allyFlankRisk.set(ft.targetUid, ft.arc)
        }
      }
    }
    if (inspectedEnemy) {
      const et = computeEnemyThreat(battle, inspectedEnemy.uid)
      for (const ft of et.flankThreatTiles) {
        const prev = allyFlankRisk.get(ft.targetUid)
        if (!prev || ft.arc === 'back') allyFlankRisk.set(ft.targetUid, ft.arc)
      }
    }

    const activeForOverlay = getUnitByUid(battle, battle.activeUnitUid)
    const armedSkillForOverlay = activeForOverlay && battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0
      ? getHeroSkill(activeForOverlay, battle.armedSkillIndex)
      : null
    const armedTacticForOverlay = battle.armedTacticUid
      ? (() => {
          const owned = getTacticByUid(s.state.campaign, battle.armedTacticUid)
          return owned ? TACTIC_BY_ID[owned.tacticId] : null
        })()
      : null
    const canReviveArmedOverlay = Boolean(armedSkillForOverlay?.canRevive || armedTacticForOverlay?.canRevive)

    for (const u of battle.units) {
      if (isUnitDowned(u)) {
        const projected = s.scene.project(u.x, u.y + 1.38, u.z, g.width, g.height)
        if (!projected) continue
        const cd = Math.max(1, Math.min(3, u.koCountdown))
        const shortName = u.name.split(' ').pop() ?? u.name
        const badgeFill = cd === 1 ? '#5e1422e8' : cd === 2 ? '#59260ae8' : '#4a3109e8'
        const badgeStroke = cd === 1 ? '#ff4d63' : cd === 2 ? '#ff943b' : '#ffd24d'
        const badgeText = cd === 1 ? '#ffd0d6' : cd === 2 ? '#ffe0bd' : '#fff0b3'
        const koLabel = `☠ KO ${cd}`
        const pw = 66
        const ph = 22
        const px = Math.round(projected.x - pw / 2)
        const py = Math.round(projected.y - ph / 2)

        g.text(shortName, projected.x, py - 12.5, { fill: '#080c18', size: 10, weight: 900, align: 'center' })
        g.text(shortName, projected.x, py - 14, { fill: badgeText, size: 10, weight: 900, align: 'center' })

        g.panel(px, py, pw, ph, { fill: badgeFill, stroke: badgeStroke, radius: 10 })
        g.text(koLabel, projected.x, py + 4.5, { fill: badgeText, size: 11, weight: 900, align: 'center' })

        // 3 countdown pip dots under the pill
        const pipGap = 9
        const pipStartX = projected.x - pipGap
        for (let i = 0; i < 3; i++) {
          const lit = i < cd
          g.panel(Math.round(pipStartX + i * pipGap - 3), py + ph + 3, 6, 4, {
            fill: lit ? badgeStroke : '#1b243b',
            radius: 2
          })
        }
        if (canReviveArmedOverlay) {
          const rw = 54
          g.panel(Math.round(projected.x - rw / 2), py + ph + 10, rw, 15, {
            fill: '#144a38e8',
            stroke: '#ffe378',
            radius: 7
          })
          g.text('REVIVE', projected.x, py + ph + 12.5, { fill: '#ffe88a', size: 8.5, weight: 900, align: 'center' })
        }
        continue
      }
      if (!u.alive) continue
      if (isEnemyShrouded(battle, u)) continue
      const projected = s.scene.project(u.x, u.y + (u.isBoss ? 2.28 : 1.92), u.z, g.width, g.height)
      if (!projected) continue
      const isActive = u.uid === battle.activeUnitUid
      const isSpotlight = u.uid === s.hoveredTurnUnitUid
      const isHoveredOrSelected = Boolean((hoveredEnemy && hoveredEnemy.uid === u.uid) || u.uid === battle.selectedUnitUid)
      const isEnemyTurn = battle.phase === 'enemy'
      const isBossPhase2 = u.isBoss && (u.bossPhase ?? 1) >= 2
      const showFullPlate = isActive || isSpotlight || isHoveredOrSelected || (u.isBoss && !isEnemyTurn) || isBossPhase2

      const bw = u.isBoss ? (showFullPlate ? 86 : 64) : (showFullPlate ? 62 : 44)
      const barH = showFullPlate ? 7 : 5
      const bx = Math.round(projected.x - bw / 2)
      const by = Math.round(projected.y - 14)
      const hpRatio = Math.max(0, Math.min(1, u.hp / Math.max(1, u.maxHp)))

      // Only show nameplate pill on the active, hovered/selected, spotlighted, or phase-2 boss unit
      if (showFullPlate) {
        const shortName = u.team === 'ally' ? (u.name.split(' ').pop() ?? u.name) : u.name
        const tag = u.team === 'ally' && u.stars > 1
          ? `${shortName} T${u.stars}`
          : isBossPhase2
            ? `${shortName} · P2`
            : shortName
        const spotRank = isSpotlight && s.hoveredTurnSlotIdx >= 0 ? (s.hoveredTurnSlotIdx === 0 ? ' · NOW' : ` · #${s.hoveredTurnSlotIdx + 1}`) : ''
        const fullTag = `${tag}${spotRank}`
        const nameW = Math.max(bw + 6, fullTag.length * 6.5 + 14)
        g.panel(Math.round(projected.x - nameW / 2), by - 20, Math.round(nameW), 16, {
          fill: isSpotlight ? (u.team === 'ally' ? '#1b4768e6' : '#572230e6') : isBossPhase2 ? '#5c1430e6' : '#1b2745e0',
          stroke: isSpotlight ? (u.team === 'ally' ? '#7cf0ff' : '#ff9c6e') : isActive ? COLOR.accent : u.team === 'ally' ? '#5cb8ff88' : '#ff5e6e88',
          radius: 8
        })
        g.text(fullTag, projected.x, by - 16.5, {
          fill: isSpotlight ? '#ffffff' : isBossPhase2 ? '#ffe078' : isActive ? COLOR.accentHi : u.team === 'ally' ? '#f2f7ff' : '#ffd2d6',
          size: 10,
          weight: 900,
          align: 'center'
        })
      }

      // Clean HP + Shield (+ CT on focused unit only)
      ctx.save()
      if (!showFullPlate && isEnemyTurn) ctx.globalAlpha *= 0.72
      const frameH = showFullPlate ? barH + 5 : barH + 2
      g.panel(bx - 1, by - 1, bw + 2, frameH, {
        fill: '#0b1020d8',
        stroke: isSpotlight ? (u.team === 'ally' ? '#7cf0ff' : '#ff9c6e') : isBossPhase2 ? COLOR.accent : isActive ? COLOR.accent : showFullPlate ? (u.team === 'ally' ? '#5cb8ff' : '#ff5e6e') : '#1c2744',
        radius: 4
      })
      g.panel(bx, by, bw, barH, { fill: '#18213b', radius: 2.5 })
      const fillW = Math.round(bw * hpRatio)
      if (fillW > 0) {
        const hpFill = u.team === 'enemy' ? COLOR.enemy : hpRatio <= 0.3 ? COLOR.danger : hpRatio <= 0.6 ? '#ffba42' : COLOR.good
        g.panel(bx, by, fillW, barH, { fill: hpFill, radius: 2.5 })
        if (showFullPlate) {
          g.panel(bx + 1, by + 1, Math.max(2, fillW - 2), 2, { fill: '#ffffff3c', radius: 1 })
        }
      }
      if (u.shield > 0) {
        const shRatio = Math.min(1, u.shield / Math.max(1, u.maxHp))
        g.panel(bx, by + Math.max(2, barH - 3), Math.max(4, Math.round(bw * shRatio)), 2.5, { fill: COLOR.ap, radius: 1 })
      }
      if (showFullPlate) {
        const ctRatio = Math.max(0, Math.min(1, u.ct / 100))
        const ctW = Math.round(bw * ctRatio)
        if (ctW > 0) g.panel(bx, by + barH + 1, ctW, 2, { fill: COLOR.accentHi, radius: 1 })
      }

      // Compact colored status dots instead of wide text pills covering the character model
      const statusDots: string[] = []
      if (u.burnTurns > 0) statusDots.push('#fb923c')
      if (u.poisonStacks > 0) statusDots.push('#4ade80')
      if (u.slowTurns > 0) statusDots.push('#38bdf8')
      if (u.stunTurns > 0) statusDots.push('#c084fc')
      if (u.empowerTurns > 0) statusDots.push('#facc15')
      if (u.hasteTurns > 0) statusDots.push('#2dd4bf')
      if (u.tauntTurns > 0) statusDots.push('#fb7185')
      if (statusDots.length) {
        const dotS = 5
        const dotGap = 3
        const totalW = statusDots.length * dotS + (statusDots.length - 1) * dotGap
        const startX = Math.round(projected.x - totalW / 2)
        const dotY = by + frameH + 2
        for (let i = 0; i < statusDots.length; i++) {
          g.panel(startX + i * (dotS + dotGap), dotY, dotS, dotS, {
            fill: statusDots[i],
            stroke: '#090d1a',
            radius: 3
          })
        }
      }
      ctx.restore()

      // Flank/Backstab threat badge sits cleanly ABOVE the HP bar (only when Danger Zone / enemy inspection is active)
      const flankRisk = u.team === 'ally' ? allyFlankRisk.get(u.uid) : undefined
      if (flankRisk) {
        const warnText = flankRisk === 'back' ? 'BACK!' : 'FLANK'
        const ww = warnText.length * 6 + 12
        const wy = showFullPlate ? by - 36 : by - 18
        g.panel(Math.round(projected.x - ww / 2), wy, Math.round(ww), 14, {
          fill: flankRisk === 'back' ? '#5e1438e8' : '#4a320ce8',
          stroke: flankRisk === 'back' ? '#ff5ca8' : '#ffd15c',
          radius: 7
        })
        g.text(warnText, projected.x, wy + 2.5, {
          fill: flankRisk === 'back' ? '#ffd6ec' : '#fff0b3',
          size: 8.5,
          weight: 900,
          align: 'center'
        })
      }
    }

    // Clear-zone floating combat popups: lifted above the HP bar lane, de-overlapped per cell,
    // with spring-pop scale and distinct pill badges for CRIT/FLANK/status tags.
    const cellPopupSlots = new Map<string, number>()
    const orderedFloats = battle.floatingNumbers.slice().sort((a, b) => {
      const aNum = /^[-+]\d/.test(a.text) ? 0 : 1
      const bNum = /^[-+]\d/.test(b.text) ? 0 : 1
      return aNum - bNum || a.id - b.id
    })
    for (const fn of orderedFloats) {
      const p = s.scene.project(fn.x, fn.y + 0.55, fn.z, g.width, g.height)
      if (!p) continue
      const key = `${Math.round(fn.x * 1.4)},${Math.round(fn.z * 1.4)}`
      const slot = cellPopupSlots.get(key) ?? 0
      cellPopupSlots.set(key, slot + 1)

      const lifeT = Math.max(0, Math.min(1, fn.age / Math.max(0.05, fn.duration)))
      const alpha = lifeT > 0.72 ? Math.max(0, (1 - lifeT) / 0.28) : Math.min(1, lifeT / 0.08)
      const popScale = lifeT < 0.14
        ? 0.72 + 0.42 * Math.sin((lifeT / 0.14) * (Math.PI * 0.7))
        : 1
      const px = p.x + (slot % 2 === 1 ? 6 : slot >= 2 ? -6 : 0)
      const py = p.y - slot * 22 - lifeT * 14
      const isNumeric = /^[-+]\d/.test(fn.text)

      ctx.save()
      ctx.globalAlpha *= alpha
      ctx.translate(px, py)
      ctx.scale(popScale, popScale)
      if (isNumeric) {
        const fontSize = fn.text.startsWith('-') && fn.color.toLowerCase().includes('ff') ? 20 : 18
        ctx.font = `900 ${fontSize}px "Avenir Next", system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.lineWidth = 4
        ctx.strokeStyle = '#080c18'
        ctx.strokeText(fn.text, 0, 0)
        ctx.fillStyle = fn.color
        ctx.fillText(fn.text, 0, 0)
      } else {
        const tag = fn.text.toUpperCase()
        const pw = Math.max(44, Math.round(tag.length * 6.2 + 14))
        const ph = 17
        ctx.beginPath()
        if (typeof ctx.roundRect === 'function') ctx.roundRect(-pw / 2, -ph / 2, pw, ph, 8.5)
        else ctx.rect(-pw / 2, -ph / 2, pw, ph)
        ctx.fillStyle = '#12182de8'
        ctx.fill()
        ctx.lineWidth = 1.4
        ctx.strokeStyle = fn.color
        ctx.stroke()
        ctx.font = '900 9.5px "Avenir Next", system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = fn.color
        ctx.fillText(tag, 0, 0.5)
      }
      ctx.restore()
    }

    // Diegetic Ground Facing Compass Ring (zero text pills covering the character model!)
    if (battle.facingPicker && battle.phase === 'player') {
      const pickerUnit = getUnitByUid(battle, battle.facingPicker.unitUid)
      if (pickerUnit && pickerUnit.alive) {
        const exposures = evaluateAllFacingExposures(battle, pickerUnit.uid)
        const previewExp = exposures[battle.facingPicker.previewFacing]
        const ringColor = previewExp.level === 'back'
          ? COLOR.danger
          : previewExp.level === 'flank'
            ? '#ffaa2b'
            : COLOR.good

        // Translucent ground compass ring around hero's feet
        ctx.save()
        ctx.beginPath()
        const ringSegs = 20
        const ringR = 0.62
        let started = false
        for (let i = 0; i <= ringSegs; i++) {
          const a = (i / ringSegs) * Math.PI * 2
          const rp = s.scene.project(
            pickerUnit.x + Math.cos(a) * ringR,
            pickerUnit.y + 0.08,
            pickerUnit.z + Math.sin(a) * ringR,
            g.width,
            g.height
          )
          if (!rp) continue
          if (!started) { ctx.moveTo(rp.x, rp.y); started = true }
          else ctx.lineTo(rp.x, rp.y)
        }
        ctx.closePath()
        ctx.strokeStyle = ringColor
        ctx.globalAlpha = 0.72
        ctx.lineWidth = 2.4
        ctx.stroke()
        ctx.restore()

        const centerP = s.scene.project(pickerUnit.x, pickerUnit.y + 0.08, pickerUnit.z, g.width, g.height)
        for (const dir of FACING_DIRS) {
          const [ax, ay, az] = facingPickerAnchor(battle, pickerUnit, dir)
          const p = s.scene.project(ax, ay + 0.08, az, g.width, g.height)
          if (!p || !centerP) continue
          const exp = exposures[dir]
          const isSel = battle.facingPicker.previewFacing === dir
          const col = exp.level === 'back'
            ? COLOR.danger
            : exp.level === 'flank'
              ? '#ffaa2b'
              : isSel
                ? COLOR.good
                : '#8cb4ff'
          const ang = Math.atan2(p.y - centerP.y, p.x - centerP.x)
          const sz = isSel ? 11 : 7
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(ang)
          ctx.beginPath()
          ctx.moveTo(sz, 0)
          ctx.lineTo(-sz * 0.75, -sz * 0.7)
          ctx.lineTo(-sz * 0.35, 0)
          ctx.lineTo(-sz * 0.75, sz * 0.7)
          ctx.closePath()
          ctx.fillStyle = col
          ctx.globalAlpha = isSel ? 0.96 : 0.62
          ctx.fill()
          ctx.lineWidth = isSel ? 1.8 : 1.2
          ctx.strokeStyle = '#090d1a'
          ctx.stroke()
          ctx.restore()

          // Only show a single compact risk chip on the actively previewed direction if exposed
          if (isSel && exp.level !== 'safe') {
            const tag = exp.level === 'back' ? 'BACK!' : 'FLANK'
            const pw = tag.length * 6 + 12
            const bx = Math.round(p.x - pw / 2)
            const by = Math.round(p.y - 24)
            g.panel(bx, by, pw, 15, {
              fill: exp.level === 'back' ? '#5e1422e8' : '#57370ce8',
              stroke: col,
              radius: 7.5
            })
            g.text(tag, p.x, by + 3, {
              fill: exp.level === 'back' ? '#ffd0d4' : '#ffe2a6',
              size: 8.5,
              weight: 900,
              align: 'center'
            })
          }
        }
      }
    }

    // World-space Objective Marker Labels (SEIZE, CHEST, DEFEND, TARGET)
    if (battle.phase === 'deploy' || battle.phase === 'player' || battle.phase === 'enemy') {
      const obj = battle.objective
      if (obj.kind === 'seize' && obj.goalTile) {
        const gCell = battle.cells[obj.goalTile.row]?.[obj.goalTile.col]
        if (gCell && gCell.terrain !== 'void') {
          const [gx, gy, gz] = gridToWorld(obj.goalTile.col, obj.goalTile.row, gCell.elevation, battle.cols, battle.rows)
          const p = s.scene.project(gx, gy + 1.95, gz, g.width, g.height)
          if (p) {
            const label = 'SEIZE'
            const pw = 54
            g.panel(Math.round(p.x - pw / 2), Math.round(p.y - 10), pw, 18, { fill: '#3d2f12e8', stroke: COLOR.accentHi, radius: 9 })
            g.text(label, p.x, Math.round(p.y - 5.5), { fill: COLOR.accentHi, size: 9.5, weight: 900, align: 'center' })
          }
        }
      }
      if (obj.kind === 'seize' && obj.chestTiles.length > 0) {
        for (const ct of obj.chestTiles) {
          if (isChestClaimed(obj, ct.col, ct.row)) continue
          const cCell = battle.cells[ct.row]?.[ct.col]
          if (!cCell || cCell.terrain === 'void') continue
          const [cx, cy, cz] = gridToWorld(ct.col, ct.row, cCell.elevation, battle.cols, battle.rows)
          const p = s.scene.project(cx, cy + 1.05, cz, g.width, g.height)
          if (p) {
            const pw = 52
            g.panel(Math.round(p.x - pw / 2), Math.round(p.y - 9), pw, 17, { fill: '#3d2a12e4', stroke: '#ffd44f', radius: 8 })
            g.text('CHEST', p.x, Math.round(p.y - 5), { fill: '#ffe585', size: 9, weight: 900, align: 'center' })
          }
        }
      }
      if (obj.kind === 'defend' && obj.protectTile) {
        const pCell = battle.cells[obj.protectTile.row]?.[obj.protectTile.col]
        if (pCell && pCell.terrain !== 'void') {
          const [px, py, pz] = gridToWorld(obj.protectTile.col, obj.protectTile.row, pCell.elevation, battle.cols, battle.rows)
          const p = s.scene.project(px, py + 1.85, pz, g.width, g.height)
          if (p) {
            const label = obj.protectBreached ? 'BREACHED!' : 'DEFEND'
            const pw = obj.protectBreached ? 72 : 62
            g.panel(Math.round(p.x - pw / 2), Math.round(p.y - 10), pw, 18, {
              fill: obj.protectBreached ? '#5c1420e8' : '#12394ae8',
              stroke: obj.protectBreached ? COLOR.danger : '#5eeeff',
              radius: 9
            })
            g.text(label, p.x, Math.round(p.y - 5.5), { fill: obj.protectBreached ? '#ffd6dc' : '#b8f8ff', size: 9.5, weight: 900, align: 'center' })
          }
        }
      }
      if (obj.kind === 'assassinate' && obj.targetEnemyUid) {
        const tUnit = getUnitByUid(battle, obj.targetEnemyUid)
        if (tUnit && tUnit.alive && !isEnemyShrouded(battle, tUnit)) {
          const p = s.scene.project(tUnit.x, tUnit.y + (tUnit.isBoss ? 2.95 : 2.45), tUnit.z, g.width, g.height)
          if (p) {
            const pw = 62
            g.panel(Math.round(p.x - pw / 2), Math.round(p.y - 10), pw, 18, { fill: '#571524e8', stroke: '#ff5266', radius: 9 })
            g.text('TARGET', p.x, Math.round(p.y - 5.5), { fill: '#ffd4da', size: 9.5, weight: 900, align: 'center' })
          }
        }
      }
    }

    // World-space subtle HP bar & shatter indicator for hovered, damaged, or AoE-targeted destructible cover
    if (battle.phase === 'deploy' || battle.phase === 'player' || battle.phase === 'enemy') {
      const fcForCover = resolveActiveForecast(s)
      const forecastCoverMap = new Map<string, { willShatter: boolean; hpAfter: number }>()
      if (fcForCover?.coverHits) {
        for (const ch of fcForCover.coverHits) {
          forecastCoverMap.set(`${ch.col},${ch.row}`, { willShatter: ch.willShatter, hpAfter: ch.hpAfter })
        }
      }
      for (let r = 0; r < battle.rows; r++) {
        for (let c = 0; c < battle.cols; c++) {
          const cell = battle.cells[r]?.[c]
          if (!cell || !isDestructibleCover(cell)) continue
          const hpInfo = getCoverHp(cell)
          if (!hpInfo) continue
          const isHov = Boolean(hovered && hovered.col === c && hovered.row === r)
          const fcHit = forecastCoverMap.get(`${c},${r}`)
          const isDamaged = hpInfo.hp < hpInfo.maxHp
          if (!isHov && !isDamaged && !fcHit) continue
          const [wx, wy, wz] = gridToWorld(c, r, cell.elevation, battle.cols, battle.rows)
          const barHeightOff = hpInfo.kind === 'cracked_pillar' ? 1.62 : 1.24
          const p = s.scene.project(wx, wy + barHeightOff, wz, g.width, g.height)
          if (!p) continue
          const bw = g.width < 480 ? 40 : 48
          const bx = Math.round(p.x - bw / 2)
          const by = Math.round(p.y - 6)
          const ratio = Math.max(0, Math.min(1, hpInfo.hp / Math.max(1, hpInfo.maxHp)))
          const willShatter = Boolean(fcHit?.willShatter)
          g.panel(bx - 2, by - 2, bw + 4, 10, {
            fill: '#0b1020e6',
            stroke: willShatter ? '#ff6b42' : hpInfo.kind === 'cracked_pillar' ? '#d4b888' : '#c9884a',
            radius: 4
          })
          g.panel(bx, by, bw, 6, { fill: '#1a2238', radius: 2 })
          const fw = Math.round(bw * ratio)
          if (fw > 0) {
            const fillCol = willShatter ? '#ff5c42' : ratio <= 0.5 ? '#ff9c38' : '#e0bd72'
            g.panel(bx, by, fw, 6, { fill: fillCol, radius: 2 })
          }
          if (fcHit) {
            const tag = willShatter ? 'SHATTER!' : `${hpInfo.hp}→${fcHit.hpAfter}`
            const tw = Math.max(46, Math.round(tag.length * 6.0 + 10))
            g.panel(Math.round(p.x - tw / 2), by - 16, tw, 13, {
              fill: willShatter ? '#6e1e12eb' : '#3d2c12e8',
              stroke: willShatter ? '#ff7a4a' : '#ffbf54',
              radius: 6
            })
            g.text(tag, p.x, by - 13.5, {
              fill: willShatter ? '#ffe0c4' : '#ffeaad',
              size: 8.5,
              weight: 900,
              align: 'center'
            })
          }
        }
      }
    }

    if (hovered && !battle.facingPicker && g.width >= 660) {
      const cell = battle.cells[hovered.row]?.[hovered.col]
      if (cell && cell.terrain !== 'void') {
        const coverTip = formatCoverTooltip(cell, g.width < 880)
        const baseDesc = coverTip ?? (TERRAIN_LABEL[cell.terrain] ?? cell.terrain)
        const stateSuffix = coverTip
          ? ''
          : cell.terrain === 'lava_geyser'
            ? (cell.geyserActive ? ' [ERUPTING!]' : ' [Dormant]')
            : cell.terrain === 'cursed_altar'
              ? (cell.altarUsed ? ' [Spent]' : ' [Active Pact]')
              : cell.coverShattered
                ? ' [Rubble]'
                : ''
        const desc = `${baseDesc}${stateSuffix}`
        const hLvl = cellHeightLevel(cell)
        const dzTile = dangerMap?.tiles.find(t => t.col === hovered.col && t.row === hovered.row)
        const deployTag = battle.phase === 'deploy' && isDeployTile(battle, hovered.col, hovered.row) ? ' · DEPLOY ZONE' : ''
        const activeForecastForTip = resolveActiveForecast(s)
        const hoveredOa = resolveHoveredMoveOa(s, activeForecastForTip)
        const enemyZocTiles = battle.phase === 'player' ? computeZocPerimeterTiles(battle, 'enemy') : []
        const inEnemyZoc = enemyZocTiles.some(z => z.col === hovered.col && z.row === hovered.row)
        const oaTag = hoveredOa && hoveredOa.triggers.length > 0
          ? ` · ${formatOpportunityWarning(hoveredOa)}`
          : inEnemyZoc
            ? ' · ENEMY ZoC'
            : ''
        const hoveredTelegraphs = getTelegraphsAtCell(battle.bossTelegraphs, hovered.col, hovered.row)
        const telegraphTag = hoveredTelegraphs.length > 0
          ? ` · ⚠ ${hoveredTelegraphs[0].label}!`
          : ''
        const threatTag = dzTile
          ? dzTile.hasBackstabRisk
            ? ` · Threat x${dzTile.threatCount} BACKSTAB!`
            : dzTile.hasFlankRisk
              ? ` · Threat x${dzTile.threatCount} FLANK!`
              : ` · Threat x${dzTile.threatCount}`
          : ''
        const text = `${desc} · H${hLvl} (${hovered.col + 1},${hovered.row + 1})${deployTag}${oaTag}${telegraphTag}${threatTag}`
        const maxTipW = Math.min(560, Math.max(180, g.width - 20))
        const pw = Math.min(maxTipW, Math.max(148, text.length * 6.6 + 24))
        const py = g.height < 480 ? g.height - 134 : g.height - 178
        const hasOaWarn = Boolean(hoveredOa && hoveredOa.triggers.length > 0)
        const hasTgWarn = hoveredTelegraphs.length > 0
        g.panel(10, py, pw, 28, {
          fill: hasTgWarn ? '#591432' : hasOaWarn ? '#4a1d14' : dzTile ? '#3d1e2e' : deployTag ? '#1b365e' : coverTip ? '#3b2e1e' : '#253357',
          stroke: hasTgWarn ? '#ff6ec7' : hasOaWarn ? '#ff7a2b' : dzTile ? '#ff7d6b' : deployTag ? '#68c8ff' : coverTip ? '#e6b86a' : COLOR.borderHi,
          radius: 10
        })
        g.text(text, 22, py + 8, { fill: hasTgWarn ? '#ffe0f2' : hasOaWarn ? '#ffe2b8' : coverTip ? '#fff2d1' : '#ffffff', size: 11.5, weight: 800, maxWidth: pw - 24 })
      }
    }

    if (battle.objectiveIntroTimer > 0 && battle.objectiveIntroDuration > 0) {
      drawBattleObjectiveIntro(ctx, g.width, g.height, {
        kind: battle.objective.kind,
        label: battle.objective.label,
        description: battle.objective.description,
        remaining: battle.objectiveIntroTimer,
        duration: battle.objectiveIntroDuration
      })
    }

    if (battle.bannerTimer > 0 && battle.bannerText) {
      const isNarrowPhone = g.width < 430
      const isPhoneW = g.width < 660
      const isCompactH = g.height < 480
      const isBossBanner =
        battle.bannerText.includes('Phase II') ||
        battle.bannerText.includes('PHASE 2') ||
        battle.bannerText.includes('SOLAR ECLIPSE') ||
        battle.bannerText.startsWith('⚠')
      if (battle.objectiveIntroTimer > 0 && !isBossBanner) {
        // Avoid overlapping the animated battle-start objective intro card
      } else {
        const bannerFont = isNarrowPhone ? 11.5 : isPhoneW || isCompactH ? 13 : 15
        const bh = isNarrowPhone ? 32 : isCompactH ? 32 : 38
        const bw = Math.min(g.width - 24, Math.max(isNarrowPhone ? 196 : 240, Math.round(battle.bannerText.length * (bannerFont * 0.66) + 36)))
        const bx = Math.max(12, Math.round((g.width - bw) / 2))
        const by = isPhoneW ? 176 : isCompactH ? 58 : 92
        const textY = by + Math.round((bh - bannerFont) * 0.5)
        g.panel(bx, by, bw, bh, {
          fill: isBossBanner ? '#4f142e' : '#283863',
          stroke: isBossBanner ? '#ff70a6' : COLOR.accent,
          radius: Math.min(14, Math.round(bh * 0.4))
        })
        g.text(battle.bannerText, g.width / 2, textY + 1.5, {
          fill: '#090d1a',
          size: bannerFont,
          weight: 900,
          align: 'center',
          maxWidth: bw - 20
        })
        g.text(battle.bannerText, g.width / 2, textY, {
          fill: isBossBanner ? '#ffe078' : COLOR.accentHi,
          size: bannerFont,
          weight: 900,
          align: 'center',
          maxWidth: bw - 20
        })
      }
    }
  }
