import type { HudPainter } from 'ridgetop'
import { ARENA_CAMPAIGN_STAGE_BY_ID } from '../arena-campaign.ts'
import { ARENA_KINETIC_LEG_RANGE, getArenaUnit, getProjectedTelegraphs, getResolvedTurnOrder, traceBeamPath } from '../arena-sim.ts'
import { getUnitRelicId } from '../arena-state.ts'
import type {
  ArenaActionPreview,
  ArenaProjectedTelegraph,
  ArenaShard,
  ArenaShardDelta,
  ArenaState,
  ArenaTimelineEntry,
  ArenaUnit,
  ArenaUnitDelta
} from '../arena-sim.ts'
import { facingVector, gridToWorld } from '../types.ts'
import type { FacingDir, GridCoord, TileTerrain } from '../types.ts'
import { COLOR, FONT_DISPLAY } from '../ui-art.ts'

export interface ArenaWorldHudProjector {
  project(x: number, y: number, z: number, width: number, height: number): { x: number; y: number } | null
  getArenaUnitVisualPos?(unitId: string): readonly [number, number, number] | null
}

import type { ArenaEnemyPlayback, ArenaFloatingCallout } from './arena-controller.ts'
import {
  getArenaPlaybackShards,
  getArenaPlaybackUnitPos,
  getArenaPlaybackUnits
} from './arena-controller.ts'

export interface ArenaWorldHudOptions {
  readonly hoveredCell: GridCoord | null
  readonly selectedHeroId: string | null
  readonly preview: ArenaActionPreview | null
  readonly floatingCallouts?: readonly ArenaFloatingCallout[]
  readonly enemyPlayback?: ArenaEnemyPlayback | null
}

interface ScreenPt {
  readonly x: number
  readonly y: number
}

interface CalloutTag {
  readonly text: string
  readonly fill: string
  readonly stroke: string
  readonly textColor: string
}

const BEAT_GLYPH: Readonly<Record<1 | 2 | 3, string>> = {
  1: '①',
  2: '②',
  3: '③'
}

const FACING_ARROW: Readonly<Record<FacingDir, string>> = {
  n: '↑',
  e: '→',
  s: '↓',
  w: '←'
}

function projectCell(
  state: ArenaState,
  projector: ArenaWorldHudProjector,
  col: number,
  row: number,
  yOffset: number,
  width: number,
  height: number
): ScreenPt | null {
  const cell = state.cells[row]?.[col]
  const elev = cell && cell.terrain !== 'void' ? cell.elevation : 0
  const [wx, wy, wz] = gridToWorld(col, row, elev, state.cols, state.rows)
  return projector.project(wx, wy + yOffset, wz, width, height)
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  fill: string,
  stroke: string,
  textColor: string,
  fontSize = 9.5,
  height = 16
): void {
  ctx.save()
  ctx.font = `900 ${fontSize}px ${FONT_DISPLAY}`
  const textW = ctx.measureText(text).width
  const pw = Math.max(30, Math.round(textW + 12))
  const ph = height
  const x = Math.round(cx - pw / 2)
  const y = Math.round(cy - ph / 2)
  const r = Math.round(ph / 2)

  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, pw, ph, r)
  else ctx.rect(x, y, pw, ph)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()

  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x + 1, y + 1, pw - 2, ph - 2, Math.max(1, r - 1))
  else ctx.rect(x + 1, y + 1, pw - 2, ph - 2)
  ctx.lineWidth = 1.2
  ctx.strokeStyle = stroke
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = textColor
  ctx.fillText(text, cx, cy + 0.5)
  ctx.restore()
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angle: number,
  size: number,
  fill: string,
  outline: string
): void {
  ctx.save()
  ctx.translate(tipX, tipY)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.moveTo(size * 0.5, 0)
  ctx.lineTo(-size * 0.85, -size * 0.62)
  ctx.lineTo(-size * 0.42, 0)
  ctx.lineTo(-size * 0.85, size * 0.62)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = outline
  ctx.stroke()
  ctx.restore()
}

function drawBendDiamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  fill: string
): void {
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(x, y - radius)
  ctx.lineTo(x + radius, y)
  ctx.lineTo(x, y + radius)
  ctx.lineTo(x - radius, y)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()
  ctx.restore()
}

function drawTelegraphLines(
  refState: ArenaState,
  telegraphs: readonly ArenaProjectedTelegraph[],
  projector: ArenaWorldHudProjector,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D,
  ghost: boolean,
  isPreview: boolean
): void {
  for (const pt of telegraphs) {
    const source = getArenaUnit(refState, pt.unitId)
    if (!source || !source.alive || pt.trace.cells.length === 0) continue

    const startPt = projector.project(source.x, source.y + 0.44, source.z, width, height)
    if (!startPt) continue

    const points: ScreenPt[] = [startPt]
    const bendScreenPts: ScreenPt[] = []
    if (pt.telegraph.kind === 'line') {
      for (const bend of pt.trace.bends) {
        const bp = projectCell(refState, projector, bend.col, bend.row, 0.44, width, height)
        if (bp) {
          points.push(bp)
          bendScreenPts.push(bp)
        }
      }
    }
    const endCell = pt.trace.cells[pt.trace.cells.length - 1]
    const endPt = projectCell(refState, projector, endCell.col, endCell.row, 0.36, width, height)
    if (!endPt) continue
    const lastAdded = points[points.length - 1]
    if (Math.hypot(endPt.x - lastAdded.x, endPt.y - lastAdded.y) > 2) {
      points.push(endPt)
    }
    if (points.length < 2) continue

    const hitUnit = pt.trace.hitUnitId ? getArenaUnit(refState, pt.trace.hitUnitId) : undefined
    const isFriendlyFire = Boolean(hitUnit && hitUnit.team === 'enemy')
    const isFriendlyFireKo = Boolean(isFriendlyFire && hitUnit && hitUnit.hp <= pt.telegraph.damage)
    const hasBend = pt.trace.bends.length > 0
    const hitsPulse = Boolean(
      pt.trace.hitShardId &&
      refState.shards.some((s) => s.id === pt.trace.hitShardId && s.kind === 'pulse')
    )

    const lineCol = isFriendlyFire
      ? '#3ef5a8'
      : hasBend
        ? '#5ceeff'
        : hitsPulse
          ? '#ffba42'
          : '#ff5266'
    const outlineCol = isFriendlyFire ? '#07241a' : '#1b0812'
    const strokeW = ghost ? 2.0 : isPreview ? 3.4 : 2.8

    ctx.save()
    ctx.globalAlpha = ghost ? 0.28 : 0.94
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    const isLob = pt.telegraph.kind === 'aoe' && points.length === 2
    const tracePath = () => {
      ctx.beginPath()
      ctx.moveTo(points[0].x, points[0].y)
      if (isLob) {
        const p0 = points[0]
        const p1 = points[1]
        const mx = (p0.x + p1.x) * 0.5
        const my = Math.min(p0.y, p1.y) - Math.max(24, Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.22)
        ctx.quadraticCurveTo(mx, my, p1.x, p1.y)
      } else {
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(points[i].x, points[i].y)
        }
      }
    }

    if (ghost) {
      ctx.setLineDash([5, 5])
    } else if (pt.telegraph.kind === 'aoe') {
      ctx.setLineDash([7, 4])
    }

    // Dark casing + vivid core stroke
    tracePath()
    ctx.strokeStyle = outlineCol
    ctx.lineWidth = strokeW + 2.8
    ctx.stroke()

    tracePath()
    ctx.strokeStyle = lineCol
    ctx.lineWidth = strokeW
    ctx.stroke()
    ctx.setLineDash([])

    // Arrowhead at target tip
    const prevPt = points[points.length - 2]
    const tipPt = points[points.length - 1]
    let tipAngle = Math.atan2(tipPt.y - prevPt.y, tipPt.x - prevPt.x)
    if (isLob) {
      const mx = (prevPt.x + tipPt.x) * 0.5
      const my = Math.min(prevPt.y, tipPt.y) - Math.max(24, Math.hypot(tipPt.x - prevPt.x, tipPt.y - prevPt.y) * 0.22)
      tipAngle = Math.atan2(tipPt.y - my, tipPt.x - mx)
    }
    drawArrowhead(ctx, tipPt.x, tipPt.y, tipAngle, ghost ? 6.5 : 9.0, lineCol, outlineCol)

    // Bend diamonds
    if (!ghost) {
      for (const bp of bendScreenPts) {
        drawBendDiamond(ctx, bp.x, bp.y, 5.5, isFriendlyFire ? '#7dffca' : '#ffe680')
      }
    }
    ctx.restore()

    // Unmistakable tag pills on refraction / friendly-fire / pulse detonation!
    if (!ghost) {
      const compact = height <= 430
      const narrow = compact || width < 640
      const pillOffsetY = compact ? 10 : 12
      const bendOffsetY = compact ? 13 : 16
      if (isFriendlyFire) {
        const tag = isFriendlyFireKo
          ? (narrow ? 'FF KO!' : 'FRIENDLY FIRE KO!')
          : (narrow ? `FF -${pt.telegraph.damage} DMG` : `FRIENDLY FIRE -${pt.telegraph.damage}`)
        const midX = (prevPt.x + tipPt.x) * 0.5
        const midY = (prevPt.y + tipPt.y) * 0.5 - pillOffsetY
        drawRoundedPill(ctx, midX, midY, tag, '#0b3d2cf0', '#4dffb5', '#d6ffed', compact ? 8.5 : 9.5, compact ? 14 : 17)
      } else if (hitsPulse) {
        const midX = (prevPt.x + tipPt.x) * 0.5
        const midY = (prevPt.y + tipPt.y) * 0.5 - pillOffsetY
        drawRoundedPill(ctx, midX, midY, 'PULSE!', '#5c240af0', '#ffba42', '#fff0b8', compact ? 8.5 : 9, compact ? 14 : 16)
      }

      if (hasBend && bendScreenPts.length > 0) {
        const firstBend = bendScreenPts[0]
        drawRoundedPill(ctx, firstBend.x, firstBend.y - bendOffsetY, 'BEND!', '#0f324df0', '#5ceeff', '#c8f9ff', compact ? 8 : 8.5, compact ? 13 : 15)
      }
    }
  }
}

function drawHeroPreviewBeams(
  arena: ArenaState,
  preview: ArenaActionPreview,
  projector: ArenaWorldHudProjector,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D
): void {
  for (const ev of preview.events) {
    if (ev.kind !== 'beam' || ev.cells.length === 0) continue
    const caster = getArenaUnit(arena, ev.sourceId)
    if (!caster) continue
    const startPt = projector.project(caster.x, caster.y + 0.50, caster.z, width, height)
    if (!startPt) continue

    const pts: ScreenPt[] = [startPt]
    const bendPts: ScreenPt[] = []
    for (const bend of ev.bends) {
      const bp = projectCell(arena, projector, bend.col, bend.row, 0.50, width, height)
      if (bp) {
        pts.push(bp)
        bendPts.push(bp)
      }
    }
    const endCell = ev.cells[ev.cells.length - 1]
    const endPt = projectCell(arena, projector, endCell.col, endCell.row, 0.45, width, height)
    if (!endPt) continue
    const last = pts[pts.length - 1]
    if (Math.hypot(endPt.x - last.x, endPt.y - last.y) > 2) pts.push(endPt)
    if (pts.length < 2) continue

    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.strokeStyle = '#1f1706'
    ctx.lineWidth = 5.6
    ctx.stroke()
    ctx.strokeStyle = '#ffe266'
    ctx.lineWidth = 3.0
    ctx.stroke()

    const pPrev = pts[pts.length - 2]
    const pTip = pts[pts.length - 1]
    drawArrowhead(ctx, pTip.x, pTip.y, Math.atan2(pTip.y - pPrev.y, pTip.x - pPrev.x), 9, '#ffe266', '#1f1706')
    for (const bp of bendPts) {
      drawBendDiamond(ctx, bp.x, bp.y, 5.5, '#7cf0ff')
    }
    ctx.restore()

    if (bendPts.length > 0) {
      const compact = height <= 430
      drawRoundedPill(
        ctx,
        bendPts[0].x,
        bendPts[0].y - (compact ? 13 : 16),
        'BEND!',
        '#0f324df0',
        '#ffe266',
        '#fff5b8',
        compact ? 8 : 8.5,
        compact ? 13 : 15
      )
    }
  }
}

function drawPreviewSlideArrows(
  arena: ArenaState,
  preview: ArenaActionPreview,
  projector: ArenaWorldHudProjector,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D
): void {
  const drawSlide = (fromCol: number, fromRow: number, toCol: number, toRow: number, col: string) => {
    const p0 = projectCell(arena, projector, fromCol, fromRow, 0.25, width, height)
    const p1 = projectCell(arena, projector, toCol, toRow, 0.25, width, height)
    if (!p0 || !p1 || Math.hypot(p1.x - p0.x, p1.y - p0.y) < 4) return
    ctx.save()
    ctx.setLineDash([5, 4])
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.lineTo(p1.x, p1.y)
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 4.5
    ctx.stroke()
    ctx.strokeStyle = col
    ctx.lineWidth = 2.4
    ctx.stroke()
    ctx.setLineDash([])
    drawArrowhead(ctx, p1.x, p1.y, Math.atan2(p1.y - p0.y, p1.x - p0.x), 7.5, col, COLOR.outline)
    ctx.restore()
  }

  for (const ud of preview.unitDeltas) {
    if (ud.fromCol !== ud.toCol || ud.fromRow !== ud.toRow) {
      drawSlide(ud.fromCol, ud.fromRow, ud.toCol, ud.toRow, ud.aliveAfter ? '#5ceeff' : '#ff5768')
    }
  }
  for (const sd of preview.shardDeltas) {
    if (
      sd.status === 'changed' &&
      sd.fromCol !== undefined &&
      sd.fromRow !== undefined &&
      sd.toCol !== undefined &&
      sd.toRow !== undefined &&
      (sd.fromCol !== sd.toCol || sd.fromRow !== sd.toRow)
    ) {
      drawSlide(sd.fromCol, sd.fromRow, sd.toCol, sd.toRow, '#5ceeff')
    }
  }
}

function drawBeatBadgeCapsule(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  cy: number,
  label: string,
  fill: string,
  stroke: string,
  textColor: string,
  compact: boolean
): void {
  const fontSize = compact ? 8.5 : 10
  const ph = compact ? 15 : 19
  ctx.save()
  ctx.font = `900 ${fontSize}px ${FONT_DISPLAY}`
  const textW = ctx.measureText(label).width
  const pw = Math.max(compact ? 24 : 30, Math.ceil(textW + (compact ? 7 : 9)))
  const x = Math.round(rightX - pw)
  const y = Math.round(cy - ph / 2)
  const rad = Math.round(ph / 2)

  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x - 1, y - 1, pw + 2, ph + 2, rad + 1)
  else ctx.rect(x - 1, y - 1, pw + 2, ph + 2)
  ctx.fillStyle = COLOR.outline
  ctx.fill()

  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, pw, ph, rad)
  else ctx.rect(x, y, pw, ph)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = compact ? 1.3 : 1.5
  ctx.strokeStyle = stroke
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = textColor
  ctx.fillText(label, x + pw / 2, cy + 0.5)
  ctx.restore()
}

function drawBeatBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  beat: 1 | 2 | 3,
  compact: boolean,
  subOrder?: number
): void {
  const r = compact ? 7.5 : 9.5
  if (subOrder !== undefined) {
    drawBeatBadgeCapsule(
      ctx,
      cx + r,
      cy,
      `${BEAT_GLYPH[beat]}·${subOrder}`,
      '#a8142d',
      COLOR.accent,
      COLOR.accentHi,
      compact
    )
    return
  }
  ctx.save()
  // Outer dark outline
  ctx.beginPath()
  ctx.arc(cx, cy, r + 1.2, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.outline
  ctx.fill()

  // Crimson core + bright gold rim
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#a8142d'
  ctx.fill()
  ctx.lineWidth = compact ? 1.4 : 1.6
  ctx.strokeStyle = COLOR.accent
  ctx.stroke()

  ctx.font = `900 ${compact ? 9.5 : 11}px ${FONT_DISPLAY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = COLOR.accentHi
  ctx.fillText(BEAT_GLYPH[beat], cx, cy + 0.5)
  ctx.restore()
}

function drawAllyBeatBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  beat: 1 | 2 | 3,
  compact: boolean,
  subOrder?: number
): void {
  const r = compact ? 7.2 : 9.0
  if (subOrder !== undefined) {
    drawBeatBadgeCapsule(
      ctx,
      cx + r,
      cy,
      `${BEAT_GLYPH[beat]}·${subOrder}`,
      '#0e4b6e',
      '#6be8ff',
      '#e8fcff',
      compact
    )
    return
  }
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r + 1.2, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.outline
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#0e4b6e'
  ctx.fill()
  ctx.lineWidth = compact ? 1.4 : 1.6
  ctx.strokeStyle = '#6be8ff'
  ctx.stroke()

  ctx.font = `900 ${compact ? 9.5 : 11}px ${FONT_DISPLAY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#e8fcff'
  ctx.fillText(BEAT_GLYPH[beat], cx, cy + 0.5)
  ctx.restore()
}

function drawLocalRadialPhysicsTicks(
  refState: ArenaState,
  targetCol: number,
  targetRow: number,
  mode: 'push' | 'pull',
  projector: ArenaWorldHudProjector,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D,
  ghost: boolean
): void {
  const centerPt = projectCell(refState, projector, targetCol, targetRow, 0.30, width, height)
  if (!centerPt) return
  const tickColor = mode === 'push' ? '#ffb347' : '#c485ff'
  const offsets: readonly (readonly [number, number])[] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0]
  ]
  ctx.save()
  ctx.globalAlpha = ghost ? 0.36 : 0.88
  ctx.lineCap = 'round'
  for (const [dc, dr] of offsets) {
    const nc = targetCol + dc
    const nr = targetRow + dr
    if (nc < 0 || nc >= refState.cols || nr < 0 || nr >= refState.rows) continue
    const adjPt = projectCell(refState, projector, nc, nr, 0.30, width, height)
    if (!adjPt) continue
    const dx = adjPt.x - centerPt.x
    const dy = adjPt.y - centerPt.y
    if (Math.hypot(dx, dy) < 6) continue

    const tStart = mode === 'push' ? 0.42 : 0.92
    const tEnd = mode === 'push' ? 0.92 : 0.42
    const x0 = centerPt.x + dx * tStart
    const y0 = centerPt.y + dy * tStart
    const x1 = centerPt.x + dx * tEnd
    const y1 = centerPt.y + dy * tEnd

    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 3.4
    ctx.stroke()
    ctx.strokeStyle = tickColor
    ctx.lineWidth = 1.8
    ctx.stroke()

    drawArrowhead(ctx, x1, y1, Math.atan2(y1 - y0, x1 - x0), 5.5, tickColor, COLOR.outline)
  }
  ctx.restore()
}

function drawQueuedHeroIntents(
  refState: ArenaState,
  projector: ArenaWorldHudProjector,
  width: number,
  height: number,
  ctx: CanvasRenderingContext2D,
  ghost: boolean
): void {
  for (const unit of refState.units) {
    if (unit.team !== 'ally' || !unit.alive || !unit.queuedSkill) continue
    const q = unit.queuedSkill
    const startPt = projector.project(unit.x, unit.y + 0.44, unit.z, width, height)
    if (!startPt) continue

    const points: ScreenPt[] = [startPt]
    const bendPts: ScreenPt[] = []
    if (q.skillId === 'kinetic_shot') {
      const beamRange = ARENA_KINETIC_LEG_RANGE + (getUnitRelicId(refState, unit) === 'prism_lens' ? 1 : 0)
      const trace = traceBeamPath(refState, unit.col, unit.row, q.dir, beamRange)
      for (const bend of trace.bends) {
        const bp = projectCell(refState, projector, bend.col, bend.row, 0.44, width, height)
        if (bp) {
          points.push(bp)
          bendPts.push(bp)
        }
      }
      const endCell = trace.cells[trace.cells.length - 1]
      if (endCell) {
        const endPt = projectCell(refState, projector, endCell.col, endCell.row, 0.36, width, height)
        if (endPt) points.push(endPt)
      }
    } else if (q.skillId === 'shield_ram' || q.skillId === 'strike') {
      const [dc, dr] = facingVector(q.dir)
      const aimCol = unit.col + dc
      const aimRow = unit.row + dr
      const endPt = projectCell(refState, projector, aimCol, aimRow, 0.36, width, height)
      if (endPt) points.push(endPt)
    } else {
      const endPt = projectCell(refState, projector, q.targetCol, q.targetRow, 0.36, width, height)
      if (endPt) points.push(endPt)
    }
    if (points.length < 2) continue

    ctx.save()
    ctx.globalAlpha = ghost ? 0.42 : 0.92
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.setLineDash([6, 4])

    ctx.beginPath()
    ctx.moveTo(points[0].x, points[0].y)
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    ctx.lineWidth = 4.2
    ctx.strokeStyle = '#091524cc'
    ctx.stroke()

    ctx.lineWidth = 2.2
    ctx.strokeStyle = '#6be8ff'
    ctx.stroke()
    ctx.setLineDash([])

    for (const bp of bendPts) {
      drawBendDiamond(ctx, bp.x, bp.y, 4.5, '#6be8ff')
    }

    const prev = points[points.length - 2]
    const tip = points[points.length - 1]
    const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x)
    drawArrowhead(ctx, tip.x, tip.y, angle, 7.5, '#6be8ff', COLOR.outline)

    if (q.skillId === 'meteor' || q.skillId === 'gravity_well') {
      drawLocalRadialPhysicsTicks(
        refState,
        q.targetCol,
        q.targetRow,
        q.skillId === 'meteor' ? 'push' : 'pull',
        projector,
        width,
        height,
        ctx,
        ghost
      )
    }

    if (!ghost) {
      drawAllyBeatBadge(ctx, tip.x, tip.y - 12, q.beat, true)
    }
    ctx.restore()
  }
}

function getShortUnitName(unit: ArenaUnit): string {
  return unit.name.length > 12 ? (unit.name.split(' ').pop() ?? unit.name) : unit.name
}

interface PlateRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

function rectsOverlap(a: PlateRect, b: PlateRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function rectsOverlapArea(a: PlateRect, b: PlateRect): number {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return ox > 0 && oy > 0 ? ox * oy : 0
}

function drawActedCheckBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  compact: boolean
): void {
  const r = compact ? 4.2 : 5
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r + 1, 0, Math.PI * 2)
  ctx.fillStyle = COLOR.outline
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#1b4738'
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = COLOR.good
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(cx - r * 0.45, cy + 0.2)
  ctx.lineTo(cx - r * 0.1, cy + r * 0.38)
  ctx.lineTo(cx + r * 0.48, cy - r * 0.35)
  ctx.lineWidth = compact ? 1.4 : 1.6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#d8ffe9'
  ctx.stroke()
  ctx.restore()
}

function measureUnitPlateRect(
  unit: ArenaUnit,
  pt: ScreenPt,
  ctx: CanvasRenderingContext2D,
  compact: boolean,
  offsetX: number,
  liftY: number,
  orderEntry?: ArenaTimelineEntry
): PlateRect {
  const maxHp = Math.max(1, unit.maxHp)
  const pipW = compact ? (maxHp > 6 ? 4 : 4.5) : (maxHp > 7 ? 6 : 8)
  const pipGap = compact ? 1 : 2
  const innerW = maxHp * pipW + (maxHp - 1) * pipGap
  const padX = compact ? 2 : 3
  const padY = compact ? 2 : 3
  const pipH = compact ? 5.5 : 8
  const frameW = innerW + padX * 2
  const frameH = pipH + padY * 2
  const plateX = pt.x + offsetX
  const frameX = Math.round(plateX - frameW / 2)
  const frameY = Math.round(pt.y - frameH / 2) - liftY
  const shortName = getShortUnitName(unit)
  const fontSize = compact ? 9 : 10
  const nameY = frameY - (compact ? 7.5 : 11)
  ctx.save()
  ctx.font = `900 ${fontSize}px ${FONT_DISPLAY}`
  const nameW = ctx.measureText(shortName).width
  ctx.restore()
  const actedExtraRight = unit.team === 'ally' && unit.acted ? (compact ? 11 : 13) : 0
  const hasBadge = (unit.team === 'enemy' && unit.beat !== undefined) || (unit.team === 'ally' && Boolean(unit.queuedSkill))
  const hasSubOrder = Boolean(orderEntry && orderEntry.beatCount > 1)
  const badgeExtra = hasBadge ? (hasSubOrder ? (compact ? 26 : 33) : (compact ? 16 : 20)) : 0
  const badgeLeft = frameX - badgeExtra
  const left = Math.min(badgeLeft, plateX - nameW / 2) - 1
  const right = Math.max(frameX + frameW, plateX + nameW / 2 + actedExtraRight) + 1
  const top = nameY - fontSize * 0.65 - 1
  const bottom = frameY + frameH + 1
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function drawUnitPlate(
  unit: ArenaUnit,
  pt: ScreenPt,
  g: HudPainter,
  ctx: CanvasRenderingContext2D,
  isSelected: boolean,
  unitDelta: ArenaUnitDelta | undefined,
  compact: boolean,
  offsetX: number,
  liftY: number,
  orderEntry?: ArenaTimelineEntry
): number {
  const maxHp = Math.max(1, unit.maxHp)
  const pipW = compact ? (maxHp > 6 ? 4 : 4.5) : (maxHp > 7 ? 6 : 8)
  const pipH = compact ? 5.5 : 8
  const pipGap = compact ? 1 : 2
  const innerW = maxHp * pipW + (maxHp - 1) * pipGap
  const padX = compact ? 2 : 3
  const padY = compact ? 2 : 3
  const frameW = innerW + padX * 2
  const frameH = pipH + padY * 2
  const plateX = pt.x + offsetX
  const frameX = Math.round(plateX - frameW / 2)
  const frameY = Math.round(pt.y - frameH / 2) - liftY

  // Thin leader tick from any displaced plate down to its unit head anchor
  if (offsetX !== 0 || liftY > 0) {
    const startX = plateX
    const startY = frameY + frameH
    const endX = pt.x
    const endY = pt.y + 3
    ctx.save()
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(startX, startY)
    ctx.lineTo(endX, endY)
    ctx.strokeStyle = '#0b1020cc'
    ctx.lineWidth = 2.6
    ctx.stroke()
    ctx.strokeStyle = isSelected
      ? COLOR.accent
      : unit.team === 'ally'
        ? '#7fd6ffcc'
        : '#ff8a99cc'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(endX, endY, 1.8, 0, Math.PI * 2)
    ctx.fillStyle = isSelected ? COLOR.accentHi : unit.team === 'ally' ? COLOR.ally : COLOR.enemy
    ctx.fill()
    ctx.restore()
  }

  const frameStroke = isSelected
    ? COLOR.accent
    : unit.team === 'ally'
      ? (unit.acted ? '#6f86b0' : COLOR.ally)
      : COLOR.enemy

  // Chunky recessed pip bar container
  g.panel(frameX, frameY, frameW, frameH, {
    fill: '#0a0f1fe8',
    stroke: frameStroke,
    radius: compact ? 3 : 4
  })

  // Crisp segmented HP pips (keep ally HP pips green/yellow/red even when acted)
  const hpRatio = unit.hp / maxHp
  for (let i = 0; i < maxHp; i++) {
    const px = frameX + padX + i * (pipW + pipGap)
    const py = frameY + padY
    const isFilled = i < unit.hp
    const isPreviewLost = Boolean(unitDelta && isFilled && i >= unitDelta.hpAfter)

    let pipFill = '#1b243d'
    if (isPreviewLost) {
      pipFill = '#ffd15c'
    } else if (isFilled) {
      if (unit.team === 'enemy') {
        pipFill = '#ff5266'
      } else if (hpRatio <= 0.25) {
        pipFill = COLOR.danger
      } else if (hpRatio <= 0.5) {
        pipFill = '#ffba42'
      } else {
        pipFill = COLOR.good
      }
    }

    ctx.save()
    ctx.fillStyle = pipFill
    ctx.fillRect(px, py, pipW, pipH)
    if (isPreviewLost) {
      ctx.strokeStyle = '#ff2942'
      ctx.lineWidth = 1.4
      ctx.strokeRect(px + 0.5, py + 0.5, pipW - 1, pipH - 1)
    } else if (isFilled) {
      ctx.fillStyle = '#ffffff48'
      ctx.fillRect(px + 1, py + 1, Math.max(1, pipW - 2), compact ? 1.5 : 2)
    }
    ctx.restore()
  }

  // Short name cleanly above the HP pip frame
  const shortName = getShortUnitName(unit)
  const nameY = frameY - (compact ? 7.5 : 11)
  ctx.save()
  ctx.font = `900 ${compact ? 9 : 10}px ${FONT_DISPLAY}`
  const nameW = ctx.measureText(shortName).width
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = compact ? 2.6 : 3.2
  ctx.lineJoin = 'round'
  ctx.strokeStyle = COLOR.outline
  ctx.strokeText(shortName, plateX, nameY)
  ctx.fillStyle = isSelected
    ? COLOR.accentHi
    : unit.team === 'ally'
      ? (unit.acted ? '#c4d4ee' : '#f0f7ff')
      : '#ffd4da'
  ctx.fillText(shortName, plateX, nameY)
  ctx.restore()

  // Small crisp check indicator next to acted ally names
  if (unit.team === 'ally' && unit.acted) {
    drawActedCheckBadge(ctx, plateX + nameW / 2 + (compact ? 6.5 : 8), nameY, compact)
  }

  // Numbered Beat badge (①, ②, ③) with same-Beat tiebreak sub-order (①·1, ①·2) when shared
  const subOrder = orderEntry && orderEntry.beatCount > 1 ? orderEntry.orderInBeat : undefined
  if (unit.team === 'enemy' && unit.beat !== undefined) {
    drawBeatBadge(ctx, frameX - (compact ? 9 : 11), frameY + frameH / 2, unit.beat, compact, subOrder)
  } else if (unit.team === 'ally' && unit.queuedSkill) {
    drawAllyBeatBadge(ctx, frameX - (compact ? 9 : 11), frameY + frameH / 2, unit.queuedSkill.beat, compact, subOrder)
  }

  // Return top Y edge of the plate so preview callouts stack cleanly above it
  return nameY - (compact ? 9 : 12)
}

function buildUnitPreviewCallouts(unitDelta: ArenaUnitDelta, preview: ArenaActionPreview): CalloutTag[] {
  const tags: CalloutTag[] = []
  let chasmKoTerrain: TileTerrain | null = null
  let hasSwap = false
  let hasMove = false
  let hasWallSlam = false
  let hasCliffDrop = false

  for (const ev of preview.events) {
    if (ev.kind === 'chasm_ko' && ev.unitId === unitDelta.unitId) chasmKoTerrain = ev.terrain
    if (ev.kind === 'swap' && (ev.unitId === unitDelta.unitId || ev.targetId === unitDelta.unitId)) hasSwap = true
    if (ev.kind === 'move' && ev.unitId === unitDelta.unitId) hasMove = true
    if (ev.kind === 'wall_slam' && ev.subjectKind === 'unit' && ev.subjectId === unitDelta.unitId) hasWallSlam = true
    if (ev.kind === 'cliff_drop' && ev.subjectKind === 'unit' && ev.subjectId === unitDelta.unitId) hasCliffDrop = true
  }

  if (chasmKoTerrain !== null) {
    const label = chasmKoTerrain === 'water'
      ? 'WATER KO!'
      : chasmKoTerrain === 'lava' || chasmKoTerrain === 'lava_geyser'
        ? 'LAVA KO!'
        : 'CHASM KO!'
    const fill = chasmKoTerrain === 'water'
      ? '#0e3554f2'
      : chasmKoTerrain === 'lava' || chasmKoTerrain === 'lava_geyser'
        ? '#6e200ef2'
        : '#6b1224f2'
    tags.push({ text: label, fill, stroke: '#ffd24d', textColor: '#fff2b2' })
    return tags
  }

  const dmg = unitDelta.hpBefore - unitDelta.hpAfter
  if (unitDelta.aliveBefore && !unitDelta.aliveAfter) {
    const label = dmg > 0 ? `-${dmg} KO!` : 'KO!'
    tags.push({ text: label, fill: '#6e1424f2', stroke: '#ffd24d', textColor: '#fff0b3' })
  } else if (dmg > 0) {
    const suffix = hasCliffDrop ? ' DROP' : hasWallSlam ? ' SLAM' : ''
    tags.push({ text: `-${dmg}${suffix}`, fill: '#571822ee', stroke: '#ff6e7a', textColor: '#ffd6db' })
  }

  if (unitDelta.fromCol !== unitDelta.toCol || unitDelta.fromRow !== unitDelta.toRow) {
    if (hasSwap) {
      tags.push({ text: 'SWAP', fill: '#351c5cee', stroke: '#c485ff', textColor: '#eed6ff' })
    } else if (hasMove) {
      tags.push({ text: 'MOVE', fill: '#143b5ce8', stroke: '#68c8ff', textColor: '#d9f2ff' })
    } else {
      tags.push({ text: 'SLIDE', fill: '#123854ee', stroke: '#5ceeff', textColor: '#ccf7ff' })
    }
  }

  return tags
}

function buildShardPreviewCallouts(shardDelta: ArenaShardDelta, preview: ArenaActionPreview): CalloutTag[] {
  const tags: CalloutTag[] = []
  let detonated = false
  let rotated = false
  let swapped = false

  for (const ev of preview.events) {
    if (ev.kind === 'pulse_detonate' && ev.shardId === shardDelta.shardId) detonated = true
    if (ev.kind === 'prism_rotate' && ev.shardId === shardDelta.shardId) rotated = true
    if (ev.kind === 'swap' && ev.targetKind === 'shard' && ev.targetId === shardDelta.shardId) swapped = true
  }

  if (detonated) {
    tags.push({ text: 'PULSE!', fill: '#6b220cf2', stroke: '#ffba42', textColor: '#fff0b8' })
  } else if (shardDelta.status === 'removed') {
    tags.push({ text: 'CHASM!', fill: '#592014ee', stroke: '#ff7a4a', textColor: '#ffe0c8' })
  }
  // Note: prism_rotate is merged directly into the gold-accented PRISM → badge below (no duplicate ROTATE stack)
  void rotated

  if (
    shardDelta.status === 'changed' &&
    shardDelta.fromCol !== undefined &&
    shardDelta.fromRow !== undefined &&
    shardDelta.toCol !== undefined &&
    shardDelta.toRow !== undefined &&
    (shardDelta.fromCol !== shardDelta.toCol || shardDelta.fromRow !== shardDelta.toRow)
  ) {
    if (swapped) {
      tags.push({ text: 'SWAP', fill: '#351c5cee', stroke: '#c485ff', textColor: '#eed6ff' })
    } else {
      tags.push({ text: 'SLIDE', fill: '#123854ee', stroke: '#5ceeff', textColor: '#ccf7ff' })
    }
  }

  return tags
}

function isShardInvolvedInPreview(shard: ArenaShard, preview: ArenaActionPreview): boolean {
  for (const sd of preview.shardDeltas) {
    if (sd.shardId === shard.id) return true
  }
  for (const pt of preview.projectedTelegraphs) {
    if (pt.trace.hitShardId === shard.id) return true
    for (const bend of pt.trace.bends) {
      if (bend.col === shard.col && bend.row === shard.row) return true
    }
  }
  for (const ev of preview.events) {
    if (ev.kind === 'beam') {
      for (const bend of ev.bends) {
        if (bend.col === shard.col && bend.row === shard.row) return true
      }
    }
  }
  return false
}

function drawDiegeticNudgePill(
  ctx: CanvasRenderingContext2D,
  targetX: number,
  targetY: number,
  label: string,
  accent: string,
  width: number,
  compact: boolean
): void {
  ctx.save()
  const fontSize = compact ? 10 : 11.5
  const ph = compact ? 20 : 24
  ctx.font = `900 ${fontSize}px ${FONT_DISPLAY}`
  const textW = ctx.measureText(label).width
  const pw = Math.max(48, Math.round(textW + (compact ? 16 : 20)))
  const minY = compact ? 72 : 108
  const bob = Math.sin(performance.now() * 0.005) * 4
  const cx = Math.max(pw / 2 + 8, Math.min(width - pw / 2 - 8, targetX))
  const cy = Math.max(minY, Math.round(targetY + bob))
  const x = Math.round(cx - pw / 2)
  const y = Math.round(cy - ph / 2)
  const r = Math.round(ph / 2)
  const triH = compact ? 6 : 7
  const triHalfW = compact ? 5 : 6
  const triX = Math.max(x + r, Math.min(x + pw - r, Math.round(targetX)))

  // Soft drop shadow behind pill
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
  ctx.shadowBlur = 10
  ctx.shadowOffsetY = 2
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, pw, ph, r)
  else ctx.rect(x, y, pw, ph)
  ctx.fillStyle = '#0e1529f2'
  ctx.fill()
  ctx.restore()

  // Dark outer casing
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, pw, ph, r)
  else ctx.rect(x, y, pw, ph)
  ctx.lineWidth = 2.4
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()

  // Accent inner border
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x + 0.5, y + 0.5, pw - 1, ph - 1, Math.max(1, r - 0.5))
  else ctx.rect(x + 0.5, y + 0.5, pw - 1, ph - 1)
  ctx.lineWidth = 1.7
  ctx.strokeStyle = accent
  ctx.stroke()

  // Downward pointer triangle aimed straight at the target unit/tile/shard
  ctx.beginPath()
  ctx.moveTo(triX - triHalfW, y + ph - 1)
  ctx.lineTo(triX, y + ph + triH)
  ctx.lineTo(triX + triHalfW, y + ph - 1)
  ctx.closePath()
  ctx.fillStyle = '#0e1529f2'
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(triX - triHalfW, y + ph - 0.5)
  ctx.lineTo(triX, y + ph + triH)
  ctx.lineTo(triX + triHalfW, y + ph - 0.5)
  ctx.lineWidth = 1.7
  ctx.lineJoin = 'round'
  ctx.strokeStyle = accent
  ctx.stroke()

  // Mask seam where triangle meets pill bottom edge
  ctx.fillStyle = '#0e1529f2'
  ctx.fillRect(triX - triHalfW + 1, y + ph - 2.5, Math.max(2, (triHalfW - 1) * 2), 3)

  // Crisp centered label
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 2.4
  ctx.lineJoin = 'round'
  ctx.strokeStyle = COLOR.outline
  ctx.strokeText(label, cx, cy + 0.5)
  ctx.fillStyle = '#f8fbff'
  ctx.fillText(label, cx, cy + 0.5)
  ctx.restore()
}

export function paintArenaWorldHud(
  arena: ArenaState,
  projector: ArenaWorldHudProjector,
  g: HudPainter,
  ctx: CanvasRenderingContext2D,
  opts: ArenaWorldHudOptions
): void {
  const width = g.width
  const height = g.height
  const compact = height <= 430
  const enemyPlayback = opts.enemyPlayback ?? null
  const preview = !enemyPlayback && opts.preview && opts.preview.valid ? opts.preview : null

  // 1. Projected 2D Telegraph Arrow Lines & Queued Hero Skill Intents (suppressed during playback)
  if (!enemyPlayback) {
    const liveTelegraphs = getProjectedTelegraphs(arena)
    if (preview) {
      drawTelegraphLines(arena, liveTelegraphs, projector, width, height, ctx, true, false)
      drawTelegraphLines(preview.afterState, preview.projectedTelegraphs, projector, width, height, ctx, false, true)
      drawQueuedHeroIntents(preview.afterState, projector, width, height, ctx, false)
      drawHeroPreviewBeams(arena, preview, projector, width, height, ctx)
      drawPreviewSlideArrows(arena, preview, projector, width, height, ctx)
    } else {
      drawTelegraphLines(arena, liveTelegraphs, projector, width, height, ctx, false, false)
      drawQueuedHeroIntents(arena, projector, width, height, ctx, false)
    }
  }

  // Index unit & shard preview deltas for fast lookup
  const unitDeltaMap = new Map<string, ArenaUnitDelta>()
  const shardDeltaMap = new Map<string, ArenaShardDelta>()
  if (preview) {
    for (const ud of preview.unitDeltas) unitDeltaMap.set(ud.unitId, ud)
    for (const sd of preview.shardDeltas) shardDeltaMap.set(sd.shardId, sd)
  }

  // 2. Soft Shard Badges (PRISM → / PULSE ✦) when hovered or involved in preview + Shard Callouts
  const shardWorldYOffset = compact ? 1.06 : 1.24
  const shardPillFont = compact ? 8.5 : 9
  const shardPillH = compact ? 14 : 16
  const shardCalloutStep = compact ? 15 : 18
  const visibleShards = enemyPlayback ? getArenaPlaybackShards(enemyPlayback, arena.shards) : arena.shards
  for (const shard of visibleShards) {
    const hovered = Boolean(opts.hoveredCell && opts.hoveredCell.col === shard.col && opts.hoveredCell.row === shard.row)
    const involved = Boolean(preview && isShardInvolvedInPreview(shard, preview))
    if (!hovered && !involved) continue

    const sp = projectCell(arena, projector, shard.col, shard.row, shardWorldYOffset, width, height)
    if (!sp) continue

    const sd = shardDeltaMap.get(shard.id)
    const shownFacing = sd?.facingAfter ?? shard.facing
    const isPrismRotated = Boolean(
      preview &&
      shard.kind === 'prism' &&
      preview.events.some((ev) => ev.kind === 'prism_rotate' && ev.shardId === shard.id)
    )
    if (shard.kind === 'prism') {
      drawRoundedPill(
        ctx,
        sp.x,
        sp.y,
        `PRISM ${FACING_ARROW[shownFacing]}`,
        isPrismRotated ? '#103a52f0' : '#0f2f46dc',
        isPrismRotated ? '#ffe266' : '#5ceeff',
        isPrismRotated ? '#fff4bd' : '#c2f8ff',
        shardPillFont,
        shardPillH
      )
    } else {
      drawRoundedPill(
        ctx,
        sp.x,
        sp.y,
        'PULSE ✦',
        '#4f1720dc',
        '#ff744a',
        '#ffdfd2',
        shardPillFont,
        shardPillH
      )
    }

    if (preview && sd) {
      const shardTags = buildShardPreviewCallouts(sd, preview)
      for (let i = 0; i < shardTags.length; i++) {
        const tag = shardTags[i]
        drawRoundedPill(
          ctx,
          sp.x,
          sp.y - shardCalloutStep - i * shardCalloutStep,
          tag.text,
          tag.fill,
          tag.stroke,
          tag.textColor,
          compact ? 8.5 : 9.5,
          shardPillH
        )
      }
    }
  }

  // Added shard deploy preview badge
  if (preview) {
    for (const sd of preview.shardDeltas) {
      if (sd.status !== 'added' || sd.toCol === undefined || sd.toRow === undefined) continue
      const sp = projectCell(arena, projector, sd.toCol, sd.toRow, shardWorldYOffset, width, height)
      if (!sp) continue
      if (sd.kind === 'prism') {
        const arrow = FACING_ARROW[sd.facingAfter ?? 'e']
        drawRoundedPill(ctx, sp.x, sp.y, `PRISM ${arrow}`, '#0f3852e8', '#7cf0ff', '#d6fbff', shardPillFont, shardPillH)
      } else {
        drawRoundedPill(ctx, sp.x, sp.y, 'PULSE ✦', '#591b22e8', '#ff8c4a', '#ffe4d1', shardPillFont, shardPillH)
      }
    }
  }

  // 3. Crisp Segmented HP Pips + Short Names + Numbered Beat Badges + Preview Delta Callouts
  const orderMap = new Map<string, ArenaTimelineEntry>()
  if (!enemyPlayback) {
    const orderSource = preview ? preview.afterState : arena
    for (const entry of getResolvedTurnOrder(orderSource)) {
      orderMap.set(entry.unitId, entry)
    }
  }
  const unitWorldYOffset = compact ? 1.58 : 1.92
  const calloutOffset = compact ? 3 : 4
  const calloutStep = compact ? 15 : 19
  const calloutFont = compact ? 8.5 : 9.5
  const calloutH = compact ? 14 : 17
  const midLift = compact ? 14 : 16
  const maxLift = 28
  const nudgeX = 24
  const candidates: readonly (readonly [number, number])[] = [
    [0, 0],
    [nudgeX, 0],
    [-nudgeX, 0],
    [0, midLift],
    [nudgeX, midLift],
    [-nudgeX, midLift],
    [0, maxLift],
    [nudgeX, maxLift],
    [-nudgeX, maxLift]
  ]
  const occupied: PlateRect[] = []
  const placements: { readonly unit: ArenaUnit; readonly pt: ScreenPt; readonly offsetX: number; readonly liftY: number }[] = []
  const visibleUnits = enemyPlayback ? getArenaPlaybackUnits(enemyPlayback, arena.units) : arena.units
  for (const unit of visibleUnits) {
    if (!unit.alive) continue
    const [ux, uy, uz] = enemyPlayback
      ? getArenaPlaybackUnitPos(enemyPlayback, unit.id, [unit.x, unit.y, unit.z])
      : (projector.getArenaUnitVisualPos?.(unit.id) ?? [unit.x, unit.y, unit.z])
    const pt = projector.project(ux, uy + unitWorldYOffset, uz, width, height)
    if (!pt) continue
    let bestOffsetX = 0
    let bestLiftY = 0
    const orderEntry = orderMap.get(unit.id)
    let bestBounds = measureUnitPlateRect(unit, pt, ctx, compact, 0, 0, orderEntry)
    let bestOverlap = Number.POSITIVE_INFINITY
    for (const [cx, cy] of candidates) {
      const bounds = measureUnitPlateRect(unit, pt, ctx, compact, cx, cy, orderEntry)
      let overlap = 0
      for (const placed of occupied) {
        if (rectsOverlap(placed, bounds)) {
          overlap += rectsOverlapArea(placed, bounds)
        }
      }
      if (overlap === 0) {
        bestOffsetX = cx
        bestLiftY = cy
        bestBounds = bounds
        bestOverlap = 0
        break
      }
      if (overlap < bestOverlap) {
        bestOverlap = overlap
        bestOffsetX = cx
        bestLiftY = cy
        bestBounds = bounds
      }
    }
    occupied.push(bestBounds)
    placements.push({ unit, pt, offsetX: bestOffsetX, liftY: bestLiftY })
  }
  for (const placement of placements) {
    const { unit, pt, offsetX, liftY } = placement
    const isSelected = unit.id === opts.selectedHeroId
    const ud = unitDeltaMap.get(unit.id)
    const calloutBaseY = drawUnitPlate(unit, pt, g, ctx, isSelected, ud, compact, offsetX, liftY, orderMap.get(unit.id))

    if (preview && ud) {
      const tags = buildUnitPreviewCallouts(ud, preview)
      for (let i = 0; i < tags.length; i++) {
        const tag = tags[i]
        drawRoundedPill(
          ctx,
          pt.x + offsetX,
          calloutBaseY - calloutOffset - i * calloutStep,
          tag.text,
          tag.fill,
          tag.stroke,
          tag.textColor,
          calloutFont,
          calloutH
        )
      }
    }
  }

  // 4. Animated Floating Combat Callouts (DMG, CHASM KO!, SLAM!, PULSE BLAST!, PRISM BEND!)
  const floating = opts.floatingCallouts
  if (floating && floating.length > 0) {
    const floatFont = compact ? 10.5 : 12
    const floatH = compact ? 18 : 22
    const minCalloutY = compact ? 74 : 108
    for (const c of floating) {
      const t = Math.min(1, Math.max(0, c.age / Math.max(0.1, c.duration)))
      const sp = projectCell(arena, projector, c.col, c.row, 1.85, width, height)
      if (!sp) continue
      const risePx = (compact ? 26 : 36) * (1 - (1 - t) * (1 - t))
      const alpha = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3)
      const calloutY = Math.max(minCalloutY, sp.y - risePx - c.stackIndex * (floatH + 3))
      ctx.save()
      ctx.globalAlpha *= alpha
      drawRoundedPill(
        ctx,
        sp.x,
        calloutY,
        c.text,
        c.fill,
        c.stroke,
        c.textColor,
        floatFont,
        floatH
      )
      ctx.restore()
    }
  }

  // 5. Diegetic Turn-1 World-Space Nudge Pill (vanishes immediately on hover preview or first action)
  if (
    arena.phase === 'player' &&
    arena.turn === 1 &&
    arena.undoStack.length === 0 &&
    !opts.enemyPlayback &&
    !preview &&
    arena.stageId
  ) {
    const stage = ARENA_CAMPAIGN_STAGE_BY_ID[arena.stageId]
    const nudge = stage?.diegeticNudge
    if (nudge) {
      const sp = projectCell(arena, projector, nudge.col, nudge.row, compact ? 2.55 : 2.95, width, height)
      if (sp) {
        drawDiegeticNudgePill(ctx, sp.x, sp.y - (compact ? 10 : 14), nudge.label, nudge.accent, width, compact)
      }
    }
  }
}
