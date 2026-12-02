import type { CanvasWidgetDrawState, LayoutRect } from 'ridgetop/ui'
import type { BattleWeatherId, ChapterSpec, DifficultyLevel, LandmarkKind, StageDifficultyTier, StageMasteryChestReward, StageMasteryObjectiveSpec, StageMasteryRecord, StageMasteryStars, StageMutatorId, TimeOfDayId, WorldMapEvent } from '../types.ts'
import { DIFFICULTY_META } from '../data.ts'
import { STAGE_MUTATOR_SPECS, STAGE_TIER_SPECS, stageTierRank } from '../mutators.ts'
import { WEATHER_SPECS } from '../weather.ts'
import { RADIUS, COLOR, nestedRadius } from './tokens.ts'
import type { IconName } from './tokens.ts'
import { drawSurface, drawText, measureText, rr, drawIcon, hash1, drawStarShape, drawFacetedGem, drawChip, drawStars, drawFocusRing, drawWell, drawOverline } from './primitives.ts'
import { drawWeatherIcon } from './illustrations.ts'
import { WORLD_MAP_W, WORLD_MAP_H, isMapLand, islandOf, worldMapScale, getBakedSolisMap, REGION_POLYS, drawMapShip } from './world-map-art.ts'
import type { WorldMapViewport } from './world-map-art.ts'

/** World Map stage drawer segmented button for Normal | Veteran | Mythic difficulty tiers. */
export function drawStageTierSegment(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  tier: StageDifficultyTier,
  opts: {
    readonly selected: boolean
    readonly clearedUpTo?: StageDifficultyTier | null
    readonly compact?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const spec = STAGE_TIER_SPECS[tier]
  const active = opts.selected || st.selected
  const fillTop = active
    ? (tier === 'mythic' ? '#6e2ea8' : tier === 'veteran' ? '#9e5c14' : '#2d5794')
    : st.hovered ? '#2d3d66' : '#1b2644'
  const fillBot = active
    ? (tier === 'mythic' ? '#3d1666' : tier === 'veteran' ? '#5c3108' : '#1b355e')
    : '#121a30'
  drawSurface(ctx, rect, {
    r: RADIUS.sm,
    lipH: st.pressed ? 1 : 3,
    fill: fillTop,
    fillBot,
    border: active ? spec.accentHex : st.hovered ? COLOR.borderHi : COLOR.outline
  })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 3) / 2
  const clearedThis = Boolean(opts.clearedUpTo && stageTierRank(opts.clearedUpTo) >= spec.rank && tier !== 'normal')
  const titleText = spec.label
  const foeTag = spec.extraEnemies > 0 ? `+${spec.extraEnemies} Foe${spec.extraEnemies > 1 ? 's' : ''} · ` : ''
  const subText = tier === 'normal' ? '1.0x' : `${foeTag}+${spec.goldBonusPct}%g`

  drawText(ctx, titleText, x + w / 2, opts.compact ? cy - 3.5 : cy - 5, {
    size: opts.compact ? 10 : 11,
    weight: 900,
    color: active ? '#ffffff' : spec.accentHex,
    align: 'center',
    maxW: w - 10,
    display: true
  })
  drawText(ctx, clearedThis ? `${subText} ★` : subText, x + w / 2, opts.compact ? cy + 6.5 : cy + 7.5, {
    size: opts.compact ? 8 : 8.5,
    weight: 800,
    color: active ? (tier === 'mythic' ? '#f2ccff' : tier === 'veteran' ? '#ffe5a3' : '#cce8ff') : COLOR.muted,
    align: 'center',
    maxW: w - 8
  })
}

/** World Map stage drawer compact toggle chip for a tactical stage mutator. */
export function drawMutatorChipButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  mutatorId: StageMutatorId,
  opts: {
    readonly active: boolean
    readonly compact?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const spec = STAGE_MUTATOR_SPECS[mutatorId]
  const on = opts.active
  drawSurface(ctx, rect, {
    r: RADIUS.sm,
    lipH: st.pressed ? 1 : 2,
    fill: on ? '#2a355c' : st.hovered ? '#232e4f' : '#151e36',
    fillBot: on ? '#1a223d' : '#0f1629',
    border: on ? spec.accentHex : st.hovered ? COLOR.border : COLOR.outline
  })

  const { x, y, width: w, height: h } = rect
  const cy = y + (h - 2) / 2
  // Accent dot
  ctx.beginPath()
  ctx.arc(x + 9, cy, 3.2, 0, Math.PI * 2)
  ctx.fillStyle = on ? spec.accentHex : '#4d5d82'
  ctx.fill()

  const bonusStr = `+${spec.goldBonusPct}%`
  const bonusW = opts.compact ? 24 : 28
  drawText(ctx, opts.compact ? spec.shortLabel : spec.label, x + 16, cy + 0.5, {
    size: opts.compact ? 8.5 : 9.5,
    weight: on ? 900 : 700,
    color: on ? '#ffffff' : COLOR.muted,
    maxW: Math.max(24, w - 20 - bonusW)
  })
  drawText(ctx, bonusStr, x + w - 6, cy + 0.5, {
    size: opts.compact ? 8 : 8.5,
    weight: 900,
    color: on ? spec.accentHex : COLOR.faint,
    align: 'right'
  })
}

const BIOME_MAP_COLOR: Record<ChapterSpec['biome'], { readonly fill: string; readonly ring: string; readonly label: string }> = {
  meadow: { fill: '#3f8a4b', ring: '#7be078', label: 'Meadow' },
  river: { fill: '#2c7699', ring: '#6cd9ff', label: 'River' },
  crypt: { fill: '#48406e', ring: '#9f87ff', label: 'Crypt' },
  frost: { fill: '#4a81ad', ring: '#a8ecff', label: 'Frost' },
  volcano: { fill: '#8c3728', ring: '#ff8a4c', label: 'Volcano' },
  throne: { fill: '#572770', ring: '#e878ff', label: 'Throne' },
  dunes: { fill: '#b57f38', ring: '#ffda78', label: 'Dunes' },
  aether: { fill: '#3f76b5', ring: '#8cf4ff', label: 'Aether' },
  expanse: { fill: '#341e5e', ring: '#ffd259', label: 'Expanse' }
}

export function drawDifficultyBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  difficulty: DifficultyLevel,
  opts: { align?: 'left' | 'right' | 'center'; h?: number; showLabel?: boolean } = {}
) {
  const meta = DIFFICULTY_META[difficulty]
  const h = opts.h ?? 22
  const pipCount = 5
  const pipR = h * 0.19
  const pipGap = pipR * 2.5
  const isBeyond = difficulty > 5
  const pipsW = isBeyond ? h * 0.72 : pipCount * pipGap + 2
  const labelText = opts.showLabel ? `${meta.label} (${meta.short})` : `TIER ${meta.short}`
  const textW = measureText(ctx, labelText, Math.round(h * 0.48), 900, true)
  const w = Math.round(textW + pipsW + 22)
  const left = opts.align === 'right' ? x - w : opts.align === 'center' ? x - w / 2 : x

  ctx.save()
  rr(ctx, left, y, w, h, h / 2)
  ctx.fillStyle = meta.bgHex
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2
  ctx.stroke()
  rr(ctx, left + 1.5, y + 1.5, w - 3, h - 3, Math.max(2, h / 2 - 1.5))
  ctx.strokeStyle = meta.hex + '88'
  ctx.lineWidth = 1.2
  ctx.stroke()

  const cy = y + h / 2
  if (isBeyond) {
    drawIcon(ctx, difficulty >= 8 ? 'crown' : 'skull', left + 10 + pipsW * 0.4, cy, h * 0.58, meta.hex)
  } else {
    for (let i = 0; i < pipCount; i++) {
      const px = left + 10 + i * pipGap + pipR
      ctx.beginPath()
      ctx.arc(px, cy, pipR, 0, Math.PI * 2)
      ctx.fillStyle = i < difficulty ? meta.hex : '#131a2e'
      ctx.fill()
      ctx.strokeStyle = COLOR.outline
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
  }
  drawText(ctx, labelText, left + 14 + pipsW, cy + 0.5, {
    size: Math.round(h * 0.48),
    weight: 900,
    color: meta.hex,
    display: true
  })
  ctx.restore()
  return w
}

interface WorldMapRoad {
  readonly from: ChapterSpec
  readonly to: ChapterSpec
  readonly x0: number
  readonly y0: number
  readonly cx: number
  readonly cy: number
  readonly x1: number
  readonly y1: number
  readonly sea: boolean
  /** Curve parameter where the lane's ship marker floats (always over open water). */
  readonly shipT: number
}

let cachedWorldMapRoads: { readonly chapters: readonly ChapterSpec[]; readonly roads: readonly WorldMapRoad[] } | null = null

/**
 * Route every prerequisite -> stage connection once, in map pixel space.
 * Each road picks the gentlest bend that keeps it clear of unrelated medallions, and is classified as a
 * sea lane purely from how much of it crosses open water.
 */
function getWorldMapRoads(chapters: readonly ChapterSpec[]): readonly WorldMapRoad[] {
  if (cachedWorldMapRoads && cachedWorldMapRoads.chapters === chapters) return cachedWorldMapRoads.roads
  const W = WORLD_MAP_W
  const H = WORLD_MAP_H
  const byId = new Map(chapters.map(ch => [ch.id, ch]))
  const roads: WorldMapRoad[] = []
  const quad = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, t: number) => {
    const it = 1 - t
    return { x: it * it * x0 + 2 * it * t * cx + t * t * x1, y: it * it * y0 + 2 * it * t * cy + t * t * y1 }
  }
  for (const ch of chapters) {
    for (const reqId of ch.requires) {
      const from = byId.get(reqId)
      if (!from) continue
      const x0 = from.mapX * W
      const y0 = from.mapY * H
      const x1 = ch.mapX * W
      const y1 = ch.mapY * H
      const dx = x1 - x0
      const dy = y1 - y0
      const len = Math.max(1, Math.hypot(dx, dy))
      const nx = -dy / len
      const ny = dx / len
      const mx = (x0 + x1) * 0.5
      const my = (y0 + y1) * 0.5
      let best = { score: -Infinity, cx: mx, cy: my }
      for (const k of [0.06, -0.06, 0.14, -0.14, 0.22, -0.22, 0.3, -0.3, 0.38, -0.38]) {
        const cx = mx + nx * k * len
        const cy = my + ny * k * len
        let clearance = Infinity
        for (let t = 0.06; t <= 0.94; t += 0.02) {
          const p = quad(x0, y0, cx, cy, x1, y1, t)
          for (const o of chapters) {
            if (o === ch || o === from) continue
            // Medallion + name plaque footprint (plaque hangs below the pin)
            const ox = (p.x - o.mapX * W) / 78
            const oy = (p.y - (o.mapY * H + 26)) / 64
            clearance = Math.min(clearance, Math.hypot(ox, oy))
          }
        }
        const score = Math.min(clearance, 1.5) - Math.abs(k) * 0.9
        if (score > best.score) best = { score, cx, cy }
      }
      // Sea lane whenever the two ends sit on different landmasses, or the route spends real time over water
      let water = 0
      let shipT = 0.5
      const samples = 24
      for (let i = 1; i < samples; i++) {
        const t = i / samples
        const p = quad(x0, y0, best.cx, best.cy, x1, y1, t)
        if (!isMapLand(p.x / W, p.y / H)) {
          water++
          if (water === 1 || Math.abs(t - 0.5) < Math.abs(shipT - 0.5)) shipT = t
        }
      }
      const sea = islandOf(from.mapX, from.mapY) !== islandOf(ch.mapX, ch.mapY) || water / (samples - 1) > 0.22
      roads.push({ from, to: ch, x0, y0, cx: best.cx, cy: best.cy, x1, y1, sea, shipT })
    }
  }
  cachedWorldMapRoads = { chapters, roads }
  return roads
}

/** Draw the baked Solis atlas, inked region names, roads & sea lanes, and drifting cloud shadows. */
export function drawWorldMapCanvas(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  vp: WorldMapViewport,
  time: number,
  chapters: readonly ChapterSpec[],
  clearedSet: ReadonlySet<string>,
  unlockedSet: ReadonlySet<string>
) {
  const { x, y, width: w, height: h } = rect
  const scale = worldMapScale(rect, vp.zoom)
  const mapDrawW = WORLD_MAP_W * scale
  const mapDrawH = WORLD_MAP_H * scale
  const mapLeft = x + w * 0.5 - vp.panX * mapDrawW
  const mapTop = y + h * 0.5 - vp.panY * mapDrawH

  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // Dark chart-table backdrop beyond the atlas sheet
  const table = ctx.createRadialGradient(x + w * 0.5, y + h * 0.5, Math.min(w, h) * 0.2, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.8)
  table.addColorStop(0, '#1a3346')
  table.addColorStop(1, '#0c1824')
  ctx.fillStyle = table
  ctx.fillRect(x, y, w, h)

  const baked = getBakedSolisMap(chapters)
  if (baked) {
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 8
    ctx.fillStyle = '#152c3d'
    ctx.fillRect(mapLeft, mapTop, mapDrawW, mapDrawH)
    ctx.restore()
    ctx.drawImage(baked, mapLeft, mapTop, mapDrawW, mapDrawH)
  }

  const sx = (mx: number) => mapLeft + mx * scale
  const sy = (my: number) => mapTop + my * scale

  // Inked region names sit UNDER the roads so routes always read as continuous
  for (const reg of REGION_POLYS) {
    const px = mapLeft + reg.labelX * mapDrawW
    const py = mapTop + reg.labelY * mapDrawH
    const titleSz = Math.max(8, Math.round(reg.labelSize * 1.3 * scale))
    const subSz = Math.max(7, Math.round(titleSz * 0.5))
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(reg.labelAngle)
    ctx.globalAlpha = 0.86
    drawText(ctx, reg.label, 0, -subSz * 0.35, {
      size: titleSz,
      weight: 900,
      color: reg.textCol,
      align: 'center',
      spacing: titleSz * 0.2,
      display: true,
      stroke: 'rgba(250, 238, 206, 0.7)',
      strokeWidth: Math.max(2, titleSz * 0.22)
    })
    drawText(ctx, reg.subLabel, 0, titleSz * 0.62, {
      size: subSz,
      weight: 900,
      color: reg.future ? '#8c2046' : 'rgba(70, 52, 30, 0.92)',
      align: 'center',
      spacing: subSz * 0.25,
      display: true,
      stroke: 'rgba(250, 238, 206, 0.6)',
      strokeWidth: Math.max(1.6, subSz * 0.2)
    })
    ctx.restore()
  }

  const quadPoint = (
    x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, t: number
  ) => {
    const it = 1 - t
    const px = it * it * x0 + 2 * it * t * cx + t * t * x1
    const py = it * it * y0 + 2 * it * t * cy + t * t * y1
    const tx = 2 * it * (cx - x0) + 2 * t * (x1 - cx)
    const ty = 2 * it * (cy - y0) + 2 * t * (y1 - cy)
    return { x: px, y: py, ang: Math.atan2(ty, tx) }
  }

  const drawRoadChevron = (px: number, py: number, ang: number, sz: number, fill: string) => {
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(ang)
    ctx.beginPath()
    ctx.moveTo(sz, 0)
    ctx.lineTo(-sz * 0.72, -sz * 0.72)
    ctx.lineTo(-sz * 0.28, 0)
    ctx.lineTo(-sz * 0.72, sz * 0.72)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.strokeStyle = '#1e1209'
    ctx.lineWidth = Math.max(1.2, sz * 0.25)
    ctx.stroke()
    ctx.restore()
  }

  const z = Math.max(0.72, vp.zoom)
  const roads = getWorldMapRoads(chapters)
  // Paint order: future trails -> locked -> active -> cleared, so live progress is never buried
  const rank = (r: WorldMapRoad) => {
    if (r.to.comingSoon) return 0
    const fromCleared = clearedSet.has(r.from.id)
    if (fromCleared && clearedSet.has(r.to.id)) return 3
    if (fromCleared && unlockedSet.has(r.to.id)) return 2
    return 1
  }
  const ordered = [...roads].sort((a, b) => rank(a) - rank(b))

  for (const road of ordered) {
    const x0 = sx(road.x0)
    const y0 = sy(road.y0)
    const cx = sx(road.cx)
    const cy = sy(road.cy)
    const x1 = sx(road.x1)
    const y1 = sy(road.y1)
    const minX = Math.min(x0, cx, x1)
    const maxX = Math.max(x0, cx, x1)
    const minY = Math.min(y0, cy, y1)
    const maxY = Math.max(y0, cy, y1)
    if (maxX < x - 20 || minX > x + w + 20 || maxY < y - 20 || minY > y + h + 20) continue

    const r = rank(road)
    const isSoon = r === 0
    const completedRoad = r === 3
    const activeRoad = r === 2

    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.quadraticCurveTo(cx, cy, x1, y1)

    if (road.sea) {
      // Nautical shipping lane: dark halo + parchment dashes, with a little ship riding the lane
      ctx.setLineDash([9 * z, 8 * z])
      if (activeRoad) ctx.lineDashOffset = -time * 26
      ctx.strokeStyle = 'rgba(8, 20, 32, 0.6)'
      ctx.lineWidth = 5.4 * z
      ctx.stroke()
      ctx.strokeStyle = completedRoad || activeRoad ? '#ffe484' : isSoon ? 'rgba(236, 222, 186, 0.78)' : '#efe0b8'
      ctx.lineWidth = 2.6 * z
      ctx.stroke()
      ctx.setLineDash([])
      const t = activeRoad ? 0.2 + ((time * 0.08) % 0.6) : road.shipT
      const mid = quadPoint(x0, y0, cx, cy, x1, y1, t)
      drawMapShip(ctx, mid.x, mid.y + 3 * z, 11 * z, Math.cos(mid.ang) < 0, activeRoad || completedRoad ? '#ffe484' : '#f3e6c4')
    } else if (completedRoad) {
      // Cleared royal highway: ink border, gold paving, cream highlight
      ctx.strokeStyle = 'rgba(18, 10, 4, 0.3)'
      ctx.lineWidth = 10.5 * z
      ctx.stroke()
      ctx.strokeStyle = '#24160a'
      ctx.lineWidth = 7.8 * z
      ctx.stroke()
      ctx.strokeStyle = '#efb835'
      ctx.lineWidth = 4.6 * z
      ctx.stroke()
      ctx.strokeStyle = '#fff3c4'
      ctx.lineWidth = 1.6 * z
      ctx.stroke()
    } else if (activeRoad) {
      // Frontier road: glowing vermilion trail with marching dashes and a chevron pointing onward
      ctx.strokeStyle = 'rgba(255, 170, 70, 0.28)'
      ctx.lineWidth = 15 * z
      ctx.stroke()
      ctx.strokeStyle = '#24160a'
      ctx.lineWidth = 8.4 * z
      ctx.stroke()
      ctx.strokeStyle = '#e8622c'
      ctx.lineWidth = 5.2 * z
      ctx.stroke()
      ctx.setLineDash([9 * z, 8 * z])
      ctx.lineDashOffset = -time * 32
      ctx.strokeStyle = '#fff094'
      ctx.lineWidth = 2.4 * z
      ctx.stroke()
      ctx.setLineDash([])
      const animT = 0.28 + ((time * 0.38) % 0.48)
      const chev = quadPoint(x0, y0, cx, cy, x1, y1, animT)
      drawRoadChevron(chev.x, chev.y, chev.ang, 6 * z, '#fff29e')
    } else if (isSoon) {
      // Uncharted trail: a light dotted path, clearly secondary to playable roads
      ctx.setLineDash([0.1, 7 * z])
      ctx.strokeStyle = 'rgba(255, 244, 214, 0.5)'
      ctx.lineWidth = 5 * z
      ctx.stroke()
      ctx.strokeStyle = 'rgba(74, 48, 26, 0.85)'
      ctx.lineWidth = 3.2 * z
      ctx.stroke()
    } else {
      // Locked dirt road: inked edges, packed-earth fill and stitched centre line
      ctx.strokeStyle = 'rgba(30, 18, 8, 0.22)'
      ctx.lineWidth = 9.5 * z
      ctx.stroke()
      ctx.strokeStyle = '#3a2614'
      ctx.lineWidth = 6.8 * z
      ctx.stroke()
      ctx.strokeStyle = '#cfa877'
      ctx.lineWidth = 4.2 * z
      ctx.stroke()
      ctx.setLineDash([5 * z, 6 * z])
      ctx.strokeStyle = '#7b5532'
      ctx.lineWidth = 1.4 * z
      ctx.stroke()
    }
    ctx.restore()
  }

  // Gentle drifting cloud shadows over the chart
  for (let i = 0; i < 6; i++) {
    const cxp = x + (((hash1(i * 6.3) + time * (0.008 + i * 0.002)) % 1.25) - 0.12) * w
    const cyp = y + hash1(i * 9.1) * h
    ctx.save()
    ctx.globalAlpha = 0.06
    ctx.beginPath()
    ctx.ellipse(cxp, cyp, 110 * vp.zoom, 36 * vp.zoom, -0.1, 0, Math.PI * 2)
    ctx.ellipse(cxp + 60 * vp.zoom, cyp - 14 * vp.zoom, 70 * vp.zoom, 26 * vp.zoom, -0.1, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()
}

export interface ProjectedRegionBanner {
  readonly name: string
  readonly tierRange: string
  readonly x: number
  readonly y: number
  readonly accentHex: string
  readonly futureFrontier?: boolean
}

/**
 * Lightweight translucent cartographic overlay for the live 3D Solis World Map diorama.
 * Leaves the center completely clear so the sculpted 3D miniature world shines through!
 */
export function drawWorldMap3DOverlay(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: {
    readonly time: number
    readonly zoom: number
    readonly yaw: number
    readonly flyInProgress: number
    readonly regionBanners: readonly ProjectedRegionBanner[]
    readonly compact?: boolean
  }
) {
  const { x, y, width: w, height: h } = rect
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // Subtle dark cartographic edge vignette framing the 3D tabletop
  const vig = ctx.createRadialGradient(
    x + w * 0.5, y + h * 0.5, Math.min(w, h) * 0.34,
    x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.72
  )
  vig.addColorStop(0, 'rgba(10, 18, 32, 0)')
  vig.addColorStop(0.75, 'rgba(10, 18, 32, 0.10)')
  vig.addColorStop(1, 'rgba(6, 12, 24, 0.44)')
  ctx.fillStyle = vig
  ctx.fillRect(x, y, w, h)

  // Subtle projected 3D region title banners floating cleanly above each biome
  const scaleFactor = Math.max(0.72, Math.min(1.25, opts.zoom * 0.92))
  const baseTitleSz = (opts.compact ? 10 : 12.5) * scaleFactor
  const subSz = Math.max(7.5, baseTitleSz * 0.62)
  for (const reg of opts.regionBanners) {
    if (reg.x < x - 90 || reg.x > x + w + 90 || reg.y < y + 48 || reg.y > y + h - 28) continue
    ctx.save()
    ctx.globalAlpha = 0.84 * (1 - opts.flyInProgress * 0.85)
    drawText(ctx, reg.name.toUpperCase(), reg.x, reg.y - subSz * 0.3, {
      size: baseTitleSz,
      weight: 900,
      color: reg.futureFrontier ? '#f5d2e8' : '#fff5dc',
      align: 'center',
      spacing: baseTitleSz * 0.14,
      display: true,
      stroke: 'rgba(10, 16, 28, 0.86)',
      strokeWidth: Math.max(2.6, baseTitleSz * 0.28)
    })
    drawText(ctx, reg.tierRange.toUpperCase(), reg.x, reg.y + baseTitleSz * 0.62, {
      size: subSz,
      weight: 800,
      color: reg.accentHex,
      align: 'center',
      spacing: subSz * 0.18,
      display: true,
      stroke: 'rgba(10, 16, 28, 0.82)',
      strokeWidth: Math.max(2, subSz * 0.25)
    })
    ctx.restore()
  }

  // Translucent brass compass rose watermark tucked in the bottom-left corner
  if (!opts.compact && w >= 720 && h >= 440) {
    const cr = 26
    const cx = x + 44
    const cy = y + h - 44
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-opts.yaw)
    ctx.globalAlpha = 0.56 * (1 - opts.flyInProgress)
    ctx.strokeStyle = 'rgba(246, 214, 134, 0.72)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(0, 0, cr, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, 0, cr * 0.72, 0, Math.PI * 2)
    ctx.stroke()
    // 4 cardinal compass needles
    for (let i = 0; i < 4; i++) {
      ctx.save()
      ctx.rotate((i * Math.PI) / 2)
      ctx.beginPath()
      ctx.moveTo(0, -cr * 0.94)
      ctx.lineTo(4.2, -3.5)
      ctx.lineTo(0, 0)
      ctx.lineTo(-4.2, -3.5)
      ctx.closePath()
      ctx.fillStyle = i === 0 ? '#ffd86b' : 'rgba(230, 214, 178, 0.72)'
      ctx.fill()
      ctx.restore()
    }
    drawText(ctx, 'N', 0, -cr - 8, {
      size: 9.5, weight: 900, color: '#ffe494', align: 'center', display: true,
      stroke: 'rgba(8, 12, 22, 0.85)', strokeWidth: 2.2
    })
    ctx.restore()
  }

  // Smooth golden bloom/vignette ease during battle deploy camera fly-in
  if (opts.flyInProgress > 0.01) {
    const p = Math.min(1, Math.max(0, opts.flyInProgress))
    const bloom = Math.pow(p, 1.8)
    const g = ctx.createRadialGradient(
      x + w * 0.5, y + h * 0.5, Math.min(w, h) * (0.32 * (1 - bloom * 0.55)),
      x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.78
    )
    g.addColorStop(0, `rgba(255, 236, 168, ${(bloom * 0.52).toFixed(3)})`)
    g.addColorStop(0.55, `rgba(255, 206, 98, ${(bloom * 0.28).toFixed(3)})`)
    g.addColorStop(1, `rgba(18, 14, 28, ${(bloom * 0.45).toFixed(3)})`)
    ctx.fillStyle = g
    ctx.fillRect(x, y, w, h)
  }

  ctx.restore()
}

/** Miniature FFTA / Summerlands hand-inked landmark silhouette drawn inside each World Map medallion! */
function drawLandmarkArt(ctx: CanvasRenderingContext2D, kind: LandmarkKind, cx: number, cy: number, r: number, color: string) {
  ctx.save()
  ctx.fillStyle = color
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 1.6
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  if (kind === 'watchtower' || kind === 'citadel' || kind === 'town') {
    // Battlement keep / tower silhouette
    const tw = kind === 'watchtower' ? r * 0.66 : r * 1.15
    const th = r * 0.92
    ctx.beginPath()
    ctx.rect(cx - tw * 0.5, cy - th * 0.35, tw, th * 0.88)
    ctx.fill(); ctx.stroke()
    // Crenellations
    const merlons = kind === 'watchtower' ? 2 : 3
    const mw = tw / (merlons * 2 - 1)
    for (let i = 0; i < merlons; i++) {
      ctx.fillRect(cx - tw * 0.5 + i * mw * 2, cy - th * 0.62, mw, th * 0.3)
      ctx.strokeRect(cx - tw * 0.5 + i * mw * 2, cy - th * 0.62, mw, th * 0.3)
    }
    // Arched gate
    ctx.fillStyle = '#141a2b'
    ctx.beginPath()
    ctx.arc(cx, cy + th * 0.52, tw * 0.2, Math.PI, 0)
    ctx.fill()
  } else if (kind === 'bridge') {
    // Stone twin-arch bridge
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.72, cy - r * 0.16)
    ctx.lineTo(cx + r * 0.72, cy - r * 0.16)
    ctx.lineTo(cx + r * 0.72, cy + r * 0.45)
    ctx.lineTo(cx + r * 0.44, cy + r * 0.45)
    ctx.arc(cx + r * 0.22, cy + r * 0.45, r * 0.22, 0, Math.PI, true)
    ctx.arc(cx - r * 0.22, cy + r * 0.45, r * 0.22, 0, Math.PI, true)
    ctx.lineTo(cx - r * 0.72, cy + r * 0.45)
    ctx.closePath()
    ctx.fill(); ctx.stroke()
  } else if (kind === 'shrine') {
    // Radiant Torii / Sun Temple arch + glowing crystal
    ctx.fillRect(cx - r * 0.52, cy - r * 0.35, r * 0.2, r * 0.85)
    ctx.fillRect(cx + r * 0.32, cy - r * 0.35, r * 0.2, r * 0.85)
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.75, cy - r * 0.32)
    ctx.lineTo(cx, cy - r * 0.72)
    ctx.lineTo(cx + r * 0.75, cy - r * 0.32)
    ctx.closePath()
    ctx.fill(); ctx.stroke()
    drawStarShape(ctx, cx, cy + r * 0.08, r * 0.26, r * 0.11, 4)
    ctx.fillStyle = '#fff5b8'; ctx.fill()
  } else if (kind === 'crypt' || kind === 'ruins') {
    drawIcon(ctx, 'skull', cx, cy, r * 1.15, color)
  } else if (kind === 'vault' || kind === 'foundry') {
    drawIcon(ctx, 'chest', cx, cy, r * 1.12, color)
  } else if (kind === 'pass' || kind === 'peak') {
    // Jagged twin mountain peak emblem
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.74, cy + r * 0.5)
    ctx.lineTo(cx - r * 0.16, cy - r * 0.62)
    ctx.lineTo(cx + r * 0.18, cy + r * 0.04)
    ctx.lineTo(cx + r * 0.42, cy - r * 0.38)
    ctx.lineTo(cx + r * 0.78, cy + r * 0.5)
    ctx.closePath()
    ctx.fill(); ctx.stroke()
  } else if (kind === 'forest') {
    // Twin miniature trees
    ctx.beginPath()
    ctx.arc(cx - r * 0.24, cy - r * 0.12, r * 0.38, 0, Math.PI * 2)
    ctx.arc(cx + r * 0.26, cy - r * 0.04, r * 0.34, 0, Math.PI * 2)
    ctx.arc(cx, cy - r * 0.36, r * 0.36, 0, Math.PI * 2)
    ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#5c3c24'
    ctx.fillRect(cx - r * 0.1, cy + r * 0.16, r * 0.2, r * 0.36)
  } else if (kind === 'lake' || kind === 'atoll') {
    // Crystal island over wave ripple
    drawFacetedGem(ctx, cx, cy - r * 0.12, r * 0.44, '#ffffff', color)
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.62, cy + r * 0.44)
    ctx.quadraticCurveTo(cx, cy + r * 0.24, cx + r * 0.62, cy + r * 0.44)
    ctx.strokeStyle = '#a8f2ff'; ctx.lineWidth = 2.2; ctx.stroke()
  } else if (kind === 'gate' || kind === 'arena') {
    // Obsidian spiked arch
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.66, cy + r * 0.52)
    ctx.lineTo(cx - r * 0.52, cy - r * 0.56)
    ctx.lineTo(cx, cy - r * 0.28)
    ctx.lineTo(cx + r * 0.52, cy - r * 0.56)
    ctx.lineTo(cx + r * 0.66, cy + r * 0.52)
    ctx.closePath()
    ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#ff8040'
    ctx.beginPath()
    ctx.arc(cx, cy + r * 0.2, r * 0.24, Math.PI, 0)
    ctx.fill()
  } else if (kind === 'throne') {
    drawIcon(ctx, 'crown', cx, cy, r * 1.22, color)
  } else {
    // Abyssal whirlpool spiral
    ctx.strokeStyle = color
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 1.65)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.3, Math.PI * 0.6, Math.PI * 2.15)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function drawWorldMapNode(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  stage: ChapterSpec,
  opts: {
    unlocked: boolean
    cleared: boolean
    clearedTier?: StageDifficultyTier | null
    masteryStars?: StageMasteryStars
    masteryChestReady?: boolean
    selected: boolean
    time: number
    compact?: boolean
    showLabel?: boolean
    zoom?: number
    isNextStory?: boolean
    isSideQuest?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const { x, y, width: w } = rect
  const cx = x + w / 2
  const isSoon = Boolean(stage.comingSoon)
  const hot = st.hovered || st.focused || opts.selected
  const zoom = opts.zoom ?? 1
  const frontier = !isSoon && opts.unlocked && !opts.cleared
  const zoomedOutPin = zoom < 1.08 && !hot && !frontier
  const r = zoomedOutPin
    ? (opts.unlocked ? 8.5 : 6.5)
    : opts.compact
      ? ((!opts.unlocked && !hot && zoom < 1.42) ? 10.5 : 15.5)
      : stage.kind === 'boss' ? 23 : stage.kind !== 'story' ? 20 : 18
  const cy = y + (opts.compact ? 19 : 25)
  const biomeCol = BIOME_MAP_COLOR[stage.biome]
  const diffMeta = DIFFICULTY_META[stage.difficulty]

  // Minimal map dot when scrolled far out (standard map LOD behavior so zoomed-out continent stays uncluttered)
  if (zoomedOutPin) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = opts.cleared ? '#2f8a5b' : opts.unlocked ? biomeCol.fill : '#232c44'
    ctx.fill()
    ctx.strokeStyle = opts.cleared ? '#9ef5c6' : '#0b1020'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.restore()
    return
  }

  ctx.save()

  // Pulsing beacon halo on unlocked frontier nodes & selected node (golden for main story, calmer sky-teal for side roads)
  if (frontier || opts.selected) {
    const isSide = Boolean(opts.isSideQuest) && !opts.isNextStory
    const pulseAmp = isSide ? 0.06 : 0.12
    const pulse = 1 + Math.sin(opts.time * (isSide ? 3.2 : 4.5) + stage.index) * pulseAmp
    ctx.beginPath()
    ctx.arc(cx, cy, (r + (isSide ? 5.5 : 7.5)) * pulse, 0, Math.PI * 2)
    ctx.fillStyle = opts.selected
      ? 'rgba(255, 232, 128, 0.36)'
      : isSide
        ? 'rgba(110, 210, 240, 0.20)'
        : stage.kind === 'boss' ? 'rgba(255, 82, 102, 0.28)' : 'rgba(255, 200, 59, 0.28)'
    ctx.fill()
    ctx.strokeStyle = opts.selected
      ? COLOR.accentHi
      : isSide
        ? '#73c9e8'
        : frontier ? COLOR.accent : biomeCol.ring
    ctx.lineWidth = opts.selected ? 2.6 : isSide ? 1.5 : 2.0
    ctx.stroke()
  }

  // Ground pedestal shadow (FFTA medallion feel!)
  ctx.beginPath()
  ctx.ellipse(cx, cy + r * 0.85, r * 0.92, r * 0.34, 0, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(18, 12, 8, 0.44)'
  ctx.fill()

  // Medallion shape: octagon for treasure/vault, hex for special/town, shield-circle for story/boss
  ctx.beginPath()
  if (stage.kind === 'special' || stage.kind === 'treasure' || stage.kind === 'town') {
    const sides = stage.kind === 'treasure' ? 8 : 6
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 - Math.PI / 2
      const px = cx + Math.cos(a) * (r + 1)
      const py = cy + Math.sin(a) * (r + 1)
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
  }

  const grad = ctx.createLinearGradient(cx, cy - r, cx, cy + r)
  if (isSoon) {
    grad.addColorStop(0, hot ? '#6b5a4a' : '#4f4238')
    grad.addColorStop(1, '#29211c')
  } else if (!opts.unlocked) {
    grad.addColorStop(0, '#3e465c')
    grad.addColorStop(1, '#1e2333')
  } else {
    grad.addColorStop(0, hot ? biomeCol.ring : biomeCol.fill)
    grad.addColorStop(1, '#172038')
  }
  ctx.fillStyle = grad
  ctx.fill()

  ctx.lineWidth = 2.6
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx, cy, r - 3.2, 0, Math.PI * 2)
  ctx.strokeStyle = isSoon
    ? '#a68c6d'
    : !opts.unlocked
      ? '#626f8c'
      : opts.selected ? COLOR.accentHi : opts.cleared ? COLOR.good : diffMeta.hex
  ctx.lineWidth = opts.selected ? 2.4 : 1.7
  ctx.stroke()

  // Miniature landmark artwork inside medallion
  const artCol = isSoon
    ? '#d9c3a3'
    : !opts.unlocked
      ? '#8e9bb8'
      : stage.kind === 'boss' ? '#ff9ea8'
      : stage.kind === 'treasure' || stage.kind === 'special' ? COLOR.accentHi
      : '#f7f2e4'
  drawLandmarkArt(ctx, stage.landmark, cx, cy, r * 0.78, artCol)

  // Top-right status badge: Cleared Check / Unclaimed Special Star / Locked Padlock / SOON Wax Seal!
  if (isSoon) {
    drawChip(ctx, cx + r + 10, cy - r - 3, 'SOON', {
      h: 14,
      size: 7.5,
      color: '#fff4d6',
      bg: '#6e3226',
      border: COLOR.outline,
      align: 'right'
    })
  } else if (opts.cleared) {
    const bx = cx + r * 0.72
    const by = cy - r * 0.68
    const badgeFill = opts.clearedTier === 'mythic'
      ? '#c86bff'
      : opts.clearedTier === 'veteran'
        ? '#ffb84d'
        : COLOR.good
    const badgeIcon: IconName = opts.clearedTier === 'mythic' || opts.clearedTier === 'veteran' ? 'star' : 'check'
    ctx.beginPath()
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = badgeFill
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    drawIcon(ctx, badgeIcon, bx, by, 8.5, '#130c24')
  } else if (!opts.unlocked) {
    const bx = cx + r * 0.72
    const by = cy - r * 0.68
    ctx.beginPath()
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = '#232a3d'
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawIcon(ctx, 'lock', bx, by, 8, '#a0aec9')
  } else if (stage.kind !== 'story') {
    const bx = cx + r * 0.72
    const by = cy - r * 0.68
    ctx.beginPath()
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = COLOR.accent
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.8
    ctx.stroke()
    drawIcon(ctx, 'star', bx, by, 8.5, COLOR.accentText)
  }

  // Top-left difficulty pip (hidden on peaceful town hubs and compact locked pins)
  if (stage.kind !== 'town' && (!opts.compact || opts.unlocked || hot)) {
    const dx = cx - r * 0.74
    const dy = cy - r * 0.68
    const pipW = stage.difficulty >= 6 ? 18 : 14.5
    rr(ctx, dx - pipW / 2, dy - 7.4, pipW, 14.8, 7.4)
    ctx.fillStyle = isSoon ? (stage.difficulty >= 6 ? diffMeta.bgHex : '#3b2e24') : opts.unlocked ? diffMeta.bgHex : '#1b2133'
    ctx.fill()
    ctx.strokeStyle = COLOR.outline
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawText(ctx, `${stage.difficulty}`, dx, dy + 0.5, {
      size: 8.8,
      weight: 900,
      color: isSoon ? (stage.difficulty >= 6 ? diffMeta.hex : '#d9be98') : opts.unlocked ? diffMeta.hex : '#7886a6',
      align: 'center',
      display: true
    })
  }

  // Crisp parchment/slate name ribbon below the medallion (decluttered on compact/zoomed-out maps)
  const plaqueY = cy + r + 3
  const plaqueH = opts.compact ? 15 : 18
  const shouldDrawLabel = (opts.showLabel ?? true) || hot
  if (shouldDrawLabel) {
    const plaqueW = Math.min(w, Math.max(66, measureText(ctx, stage.title, opts.compact ? 8.8 : 10, 900, true) + 12))
    const plaqueX = cx - plaqueW / 2
    rr(ctx, plaqueX, plaqueY, plaqueW, plaqueH, 5)
    ctx.fillStyle = opts.selected
      ? '#35497a'
      : isSoon ? 'rgba(42, 32, 24, 0.88)' : !opts.unlocked ? 'rgba(20, 26, 43, 0.88)' : 'rgba(24, 34, 58, 0.92)'
    ctx.fill()
    ctx.strokeStyle = opts.selected ? COLOR.accentHi : isSoon ? '#8f7454' : COLOR.outline
    ctx.lineWidth = opts.selected ? 2 : 1.5
    ctx.stroke()
    drawText(ctx, stage.title, cx, plaqueY + plaqueH / 2 + 0.5, {
      size: opts.compact ? 8.8 : 10,
      weight: 900,
      color: isSoon ? '#e0cca8' : !opts.unlocked ? '#9aa7c4' : opts.selected ? COLOR.accentHi : '#ffffff',
      align: 'center',
      maxW: plaqueW - 8,
      display: true
    })
  }

  // Crisp 3-star mastery pips pill directly beneath cleared World Map pins
  if (!isSoon && opts.cleared) {
    const stars = opts.masteryStars ?? 1
    const starSize = opts.compact ? 7.8 : 9.2
    const pillW = opts.compact ? 36 : 44
    const pillH = opts.compact ? 11.5 : 13.5
    const pillX = cx - pillW / 2
    const pillY = shouldDrawLabel ? plaqueY + plaqueH + 1.5 : cy + r + 3
    rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
    ctx.fillStyle = opts.masteryChestReady ? '#3a2b0d' : 'rgba(13, 19, 36, 0.92)'
    ctx.fill()
    ctx.strokeStyle = opts.masteryChestReady
      ? COLOR.accentHi
      : stars === 3
        ? '#e5a825'
        : COLOR.outline
    ctx.lineWidth = opts.masteryChestReady ? 1.7 : 1.3
    ctx.stroke()
    drawStars(ctx, cx, pillY + pillH / 2 + 0.2, stars, 3, starSize, 'center', COLOR.accent)
  }

  if (st.focused) drawFocusRing(ctx, cx - r - 2, cy - r - 2, r * 2 + 4, r * 2 + 4, r + 2)
  ctx.restore()
}

/** Compact 3-star Stage Mastery checklist panel rendered inside the World Map stage inspector. */
export function drawStageMasteryChecklist(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: {
    record: StageMasteryRecord
    objectives: readonly StageMasteryObjectiveSpec[]
    chestReward: StageMasteryChestReward
    chestClaimable: boolean
    chestClaimed: boolean
    compact?: boolean
  }
) {
  drawWell(ctx, rect, nestedRadius(RADIUS.xl, 10))
  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2))
  ctx.clip()

  const px = rect.x + 9
  const pw = Math.max(20, rect.width - 18)
  const compact = Boolean(opts.compact)
  const headY = rect.y + (compact ? 10 : 12)

  // Header: Overline + 3 star pips + right-side chest/best turns badge
  const labelW = drawOverline(ctx, 'Mastery', px, headY, 72, COLOR.accentHi)
  drawStars(ctx, px + labelW + 8, headY, opts.record.stars, 3, compact ? 9 : 10.5, 'left', COLOR.accent)

  const rightStatus = opts.chestClaimed
    ? { text: '3★ CLAIMED', color: '#8ef5b4', bg: '#153826' }
    : opts.chestClaimable
      ? { text: '3★ CHEST READY!', color: COLOR.accentText, bg: COLOR.accent }
      : opts.record.bestTurns !== undefined
        ? { text: `BEST ${opts.record.bestTurns}T`, color: '#b7d4ff', bg: '#1b2745' }
        : { text: `+${opts.chestReward.gold}g · +${opts.chestReward.dust}D`, color: '#e9d399', bg: '#262018' }
  drawChip(ctx, rect.x + rect.width - 8, rect.y + (compact ? 3 : 4), rightStatus.text, {
    h: compact ? 14 : 16,
    size: compact ? 7.8 : 8.5,
    color: rightStatus.color,
    bg: rightStatus.bg,
    align: 'right'
  })

  if (compact) {
    // Ultra-compact 3-column inline strip evenly distributed across the full width
    const rowY = rect.y + 28
    const n = opts.objectives.length
    for (let i = 0; i < n; i++) {
      const obj = opts.objectives[i]
      const align: 'left' | 'center' | 'right' = i === 0 ? 'left' : i === n - 1 ? 'right' : 'center'
      const cx = i === 0 ? px : i === n - 1 ? px + pw : px + pw * 0.5
      const shortLabel = obj.id === 'clear'
        ? 'Clear'
        : obj.id === 'no_ko'
          ? '0 KOs'
          : obj.label.replace(/^Win in /, '').replace(/^Hold intact /, '')
      const textCol = obj.completed ? '#d9ffe8' : '#b8c8ea'
      drawText(ctx, `${obj.completed ? '✓' : '○'} ${shortLabel}`, cx, rowY, {
        size: 9.2,
        weight: obj.completed ? 800 : 700,
        color: textCol,
        align,
        maxW: pw / 3 - 2
      })
    }
  } else {
    // Crisp 3-row checklist on desktop (or 2-line + chest row if claimable)
    const startY = rect.y + 26
    const stepY = opts.chestClaimable ? 12.5 : 13.5
    for (let i = 0; i < opts.objectives.length; i++) {
      const obj = opts.objectives[i]
      const ry = startY + i * stepY
      const mark = obj.completed ? '✓' : '○'
      drawText(ctx, mark, px + 1, ry, {
        size: 10.5,
        weight: 900,
        color: obj.completed ? COLOR.good : '#62739c'
      })
      drawText(ctx, obj.label, px + 14, ry, {
        size: 10.2,
        weight: obj.completed ? 800 : 600,
        color: obj.completed ? '#e6fff0' : COLOR.muted,
        maxW: pw - 18
      })
    }
  }

  ctx.restore()
}

function drawWorldEventEmblem(
  ctx: CanvasRenderingContext2D,
  kind: WorldMapEvent['kind'],
  cx: number,
  cy: number,
  r: number
) {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (kind === 'wandering_merchant') {
    // Golden spoked caravan wheel
    const wheelR = r * 0.66
    ctx.strokeStyle = '#3b2004'
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = '#fff0a6'
    ctx.lineWidth = 2.0
    ctx.beginPath()
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2)
    ctx.stroke()

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(a) * wheelR, cy + Math.sin(a) * wheelR)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(cx, cy, wheelR * 0.28, 0, Math.PI * 2)
    ctx.fillStyle = '#ffcb57'
    ctx.fill()
    ctx.strokeStyle = '#3b2004'
    ctx.lineWidth = 1.4
    ctx.stroke()
  } else if (kind === 'goblin_ambush') {
    // Crossed bounty daggers
    const len = r * 0.72
    const drawBlade = (dir: number) => {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(dir * Math.PI * 0.25)
      // Blade
      ctx.beginPath()
      ctx.moveTo(0, -len)
      ctx.lineTo(len * 0.24, -len * 0.15)
      ctx.lineTo(0, len * 0.18)
      ctx.lineTo(-len * 0.24, -len * 0.15)
      ctx.closePath()
      ctx.fillStyle = '#fff1e6'
      ctx.fill()
      ctx.strokeStyle = '#2b0b0e'
      ctx.lineWidth = 1.5
      ctx.stroke()
      // Crossguard + pommel
      ctx.strokeStyle = '#ffcb57'
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(-len * 0.34, len * 0.18)
      ctx.lineTo(len * 0.34, len * 0.18)
      ctx.stroke()
      ctx.strokeStyle = '#d98348'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.moveTo(0, len * 0.22)
      ctx.lineTo(0, len * 0.66)
      ctx.stroke()
      ctx.restore()
    }
    drawBlade(-1)
    drawBlade(1)
  } else {
    // Glowing hourglass gauntlet emblem
    const hw = r * 0.48
    const hh = r * 0.64
    ctx.fillStyle = '#f2e4ff'
    ctx.strokeStyle = '#1b0c30'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(cx - hw, cy - hh)
    ctx.lineTo(cx + hw, cy - hh)
    ctx.lineTo(cx + hw * 0.22, cy)
    ctx.lineTo(cx + hw, cy + hh)
    ctx.lineTo(cx - hw, cy + hh)
    ctx.lineTo(cx - hw * 0.22, cy)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    // Golden sand inside bulbs
    ctx.fillStyle = '#ffcb57'
    ctx.beginPath()
    ctx.moveTo(cx - hw * 0.62, cy - hh * 0.55)
    ctx.lineTo(cx + hw * 0.62, cy - hh * 0.55)
    ctx.lineTo(cx, cy - hh * 0.08)
    ctx.closePath()
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(cx - hw * 0.72, cy + hh * 0.88)
    ctx.lineTo(cx + hw * 0.72, cy + hh * 0.88)
    ctx.lineTo(cx, cy + hh * 0.32)
    ctx.closePath()
    ctx.fill()
    // Caps
    ctx.strokeStyle = '#ffcb57'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(cx - hw * 1.15, cy - hh)
    ctx.lineTo(cx + hw * 1.15, cy - hh)
    ctx.moveTo(cx - hw * 1.15, cy + hh)
    ctx.lineTo(cx + hw * 1.15, cy + hh)
    ctx.stroke()
  }

  ctx.restore()
}

/** Animated glowing temporary World Map event medallion (Caravan / Ambush / Gauntlet + remaining turns badge). */
export function drawWorldMapEventNode(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  event: WorldMapEvent,
  opts: {
    selected: boolean
    time: number
    compact?: boolean
  },
  st: CanvasWidgetDrawState
) {
  const { x, y, width: w } = rect
  const cx = x + w / 2
  const r = opts.compact ? 14 : 17
  const cy = y + r + 5
  const hot = st.hovered || st.focused || opts.selected
  const pulse = 1 + Math.sin(opts.time * 5.2 + event.mapX * 19) * 0.14

  const palette = event.kind === 'wandering_merchant'
    ? {
        top: hot ? '#ffe280' : '#f2b838',
        bot: '#663c0d',
        ring: '#fff2b0',
        glow: 'rgba(255, 206, 84, 0.36)',
        shortTitle: opts.compact ? 'Caravan' : 'Relic Caravan'
      }
    : event.kind === 'goblin_ambush'
      ? {
          top: hot ? '#ff8b66' : '#e0533c',
          bot: '#4f151b',
          ring: '#ffb899',
          glow: 'rgba(255, 96, 68, 0.36)',
          shortTitle: opts.compact ? 'Ambush' : 'Goblin Ambush'
        }
      : {
          top: hot ? '#d49eff' : '#9c5ef0',
          bot: '#2c1552',
          ring: '#e6c8ff',
          glow: 'rgba(176, 112, 255, 0.38)',
          shortTitle: opts.compact ? 'Gauntlet' : 'Vanguard Trial'
        }

  ctx.save()

  // Pulsing beacon aura (always live so temporary events pop on cleared roads)
  ctx.beginPath()
  ctx.arc(cx, cy, (r + 7.5) * pulse, 0, Math.PI * 2)
  ctx.fillStyle = opts.selected ? 'rgba(255, 240, 148, 0.44)' : palette.glow
  ctx.fill()
  ctx.strokeStyle = opts.selected ? COLOR.accentHi : palette.ring
  ctx.lineWidth = opts.selected ? 2.6 : 1.7
  ctx.stroke()

  // Orbiting glint dot
  const orbitA = opts.time * 2.4 + event.mapY * 14
  ctx.beginPath()
  ctx.arc(cx + Math.cos(orbitA) * (r + 5), cy + Math.sin(orbitA) * (r + 5), 2.3, 0, Math.PI * 2)
  ctx.fillStyle = '#fff9d6'
  ctx.fill()

  // Pedestal shadow
  ctx.beginPath()
  ctx.ellipse(cx, cy + r * 0.88, r * 0.86, r * 0.32, 0, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(14, 10, 6, 0.48)'
  ctx.fill()

  // Ornate rotated-diamond / rounded medallion body
  ctx.beginPath()
  if (event.kind === 'wandering_merchant') {
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
  } else {
    const sides = event.kind === 'goblin_ambush' ? 8 : 6
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 - Math.PI / 2
      const px = cx + Math.cos(a) * (r + 1.2)
      const py = cy + Math.sin(a) * (r + 1.2)
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
  }
  const grad = ctx.createLinearGradient(cx, cy - r, cx, cy + r)
  grad.addColorStop(0, palette.top)
  grad.addColorStop(1, palette.bot)
  ctx.fillStyle = grad
  ctx.fill()
  ctx.lineWidth = 2.4
  ctx.strokeStyle = COLOR.outline
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2)
  ctx.strokeStyle = opts.selected ? COLOR.accentHi : palette.ring
  ctx.lineWidth = opts.selected ? 2.2 : 1.5
  ctx.stroke()

  // Event-specific icon (wheel / crossed daggers / hourglass)
  drawWorldEventEmblem(ctx, event.kind, cx, cy, r * 0.82)

  // Remaining duration badge (e.g. "3t") at top-right
  const urgent = event.expiresAfterBattles <= 1
  const turnsLabel = `${Math.max(1, event.expiresAfterBattles)}t`
  const bx = cx + r * 0.78
  const by = cy - r * 0.72
  const bw = 20
  const bh = 14
  rr(ctx, bx - bw / 2, by - bh / 2, bw, bh, 7)
  ctx.fillStyle = urgent ? '#c92a3e' : '#182442'
  ctx.fill()
  ctx.strokeStyle = urgent ? '#ffd6d6' : palette.ring
  ctx.lineWidth = 1.5
  ctx.stroke()
  drawText(ctx, turnsLabel, bx, by + 0.5, {
    size: 8.5,
    weight: 900,
    color: urgent ? '#ffffff' : COLOR.accentHi,
    align: 'center',
    display: true
  })

  // Name ribbon below medallion
  const plaqueY = cy + r + 3
  const plaqueH = opts.compact ? 15 : 17
  const plaqueW = Math.min(w, Math.max(66, measureText(ctx, palette.shortTitle, opts.compact ? 8.5 : 9.5, 900, true) + 12))
  const plaqueX = cx - plaqueW / 2
  rr(ctx, plaqueX, plaqueY, plaqueW, plaqueH, 5)
  ctx.fillStyle = opts.selected ? '#3d2c5e' : 'rgba(26, 20, 42, 0.94)'
  ctx.fill()
  ctx.strokeStyle = opts.selected ? COLOR.accentHi : palette.ring
  ctx.lineWidth = opts.selected ? 2 : 1.5
  ctx.stroke()
  drawText(ctx, palette.shortTitle, cx, plaqueY + plaqueH / 2 + 0.5, {
    size: opts.compact ? 8.5 : 9.5,
    weight: 900,
    color: opts.selected ? COLOR.accentHi : '#fff4d6',
    align: 'center',
    maxW: plaqueW - 8,
    display: true
  })

  if (st.focused) drawFocusRing(ctx, cx - r - 2, cy - r - 2, r * 2 + 4, r * 2 + 4, r + 2)
  ctx.restore()
}

/**
 * Compact Stage Weather Preview chip for the World Map Stage Inspector / Briefing.
 * Returns rendered chip width.
 */
export function drawWeatherPreviewChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  weather: BattleWeatherId,
  timeOfDay: TimeOfDayId,
  opts: { readonly h?: number; readonly maxW?: number } = {}
): number {
  const spec = WEATHER_SPECS[weather]
  const h = opts.h ?? 20
  const label = weather === 'clear' ? `${spec.name}` : `${spec.name}`
  const textW = Math.round(measureText(ctx, label, 9.2, 800, true))
  const w = Math.min(opts.maxW ?? 140, Math.max(48, textW + 28))
  rr(ctx, x, y, w, h, h * 0.5)
  ctx.fillStyle = spec.bgTopHex
  ctx.fill()
  ctx.strokeStyle = spec.borderHex + 'cc'
  ctx.lineWidth = 1.4
  ctx.stroke()

  drawWeatherIcon(ctx, x + 11, y + h * 0.5, 11.5, weather, timeOfDay)
  drawText(ctx, label, x + 21, y + h * 0.5 + 0.5, {
    size: 9.2,
    weight: 800,
    color: spec.accentHex,
    maxW: Math.max(18, w - 26),
    display: true
  })
  return w
}
