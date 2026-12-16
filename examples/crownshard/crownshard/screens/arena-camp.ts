import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CORE_HERO_KEYS,
  ARENA_EXTENDED_CARDS,
  ARENA_HERO_PERKS,
  ARENA_RELICS,
  ARENA_THEMED_PACKS,
  MAX_ARENA_DECK_SIZE,
  MIN_ARENA_DECK_SIZE,
  getArenaPackItemName,
  isArenaPackComplete,
  isArenaPackItemOwned
} from '../arena-perks.ts'
import type { ArenaPackOpenResult, ArenaProgressState } from '../arena-perks.ts'
import { buyPack, equipPerk, equipRelic, setCampTab, toggleDeck } from '../app/arena-campaign-controller.ts'
import type {
  ArenaCampaignControllerState,
  ArenaCampaignHost
} from '../app/arena-campaign-controller.ts'
import {
  COLOR,
  RADIUS,
  drawButton,
  drawIcon,
  drawLabel,
  drawPanel,
  drawParagraph,
  drawSurface,
  drawTab,
  drawText,
  drawWell,
  rr
} from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

type CampPackSpec = (typeof ARENA_THEMED_PACKS)[number]
type CampPackItemId = CampPackSpec['pool'][number]
type CampExtendedCardSpec = (typeof ARENA_EXTENDED_CARDS)[number]
type CampRelicSpec = (typeof ARENA_RELICS)[number]
type CampPerkSpec = (typeof ARENA_HERO_PERKS)[CampHeroKey][number]
type CampHeroKey = keyof ArenaProgressState['heroPerks']

const HERO_LABELS: Readonly<Record<CampHeroKey, string>> = {
  aldric: 'Aldric',
  vesper: 'Vesper',
  lyra: 'Lyra'
}

function campCopy(vp: ViewportProfile, desktopText: string, touchText: string): string {
  return uiCopy(!vp.showKeycaps, desktopText, touchText)
}

function drawGoldPill(ctx: CanvasRenderingContext2D, rect: LayoutRect, gold: number): void {
  drawSurface(ctx, rect, {
    r: RADIUS.md,
    lipH: 3,
    fill: '#243154',
    fillBot: '#18223d'
  })
  const cy = rect.y + (rect.height - 3) / 2
  drawIcon(ctx, 'coin', rect.x + 19, cy, 14, COLOR.accent)
  drawText(ctx, `${gold}`, rect.x + 34, cy + 0.5, {
    size: 12,
    weight: 900,
    color: COLOR.accentHi,
    maxW: Math.max(18, rect.width - 42),
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
  drawText(ctx, 'gold', rect.x + rect.width - 7, cy + 0.5, {
    size: 8.5,
    weight: 800,
    color: COLOR.muted,
    align: 'right',
    display: true
  })
}

function formatLastPackResult(result: ArenaPackOpenResult | null): string {
  if (!result) return 'No pack opened yet — clear stages and spend gold on themed packs.'
  if (!result.ok) {
    if (result.reason === 'insufficient_gold') return 'Not enough gold to open that pack.'
    if (result.reason === 'unknown_pack') return 'That pack is unavailable.'
    return 'Pack opening failed.'
  }
  if (result.items.length === 0 && result.packCompleted) {
    return `Pack complete — refunded ${result.goldRefunded} gold.`
  }
  const names = result.items.map((itemId) => getArenaPackItemName(itemId)).join(', ')
  const complete = result.packCompleted ? ' — pack complete!' : ''
  const refund = result.goldRefunded > 0 ? ` (+${result.goldRefunded}g refund)` : ''
  return names.length > 0
    ? `Last pack: ${names}${complete}${refund}`
    : `Pack opened${complete}${refund}`
}

function drawStatusBar(ctx: CanvasRenderingContext2D, rect: LayoutRect, text: string, accent: boolean): void {
  drawWell(ctx, rect, 7)
  drawText(ctx, text, rect.x + 9, rect.y + rect.height / 2 + 0.5, {
    size: 9.5,
    weight: 800,
    color: accent ? COLOR.accentHi : COLOR.muted,
    maxW: Math.max(20, rect.width - 18),
    display: true
  })
}

function drawPackPoolRow(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  progress: ArenaProgressState,
  itemId: CampPackItemId
): void {
  const owned = isArenaPackItemOwned(progress, itemId)
  const { x, y, width: w, height: h } = rect
  const cy = y + h / 2
  rr(ctx, x, y, w, h, 5)
  ctx.fillStyle = owned ? '#1b3340' : '#151d33'
  ctx.fill()
  rr(ctx, x, y, w, h, 5)
  ctx.strokeStyle = owned ? '#2f7a66' : '#263350'
  ctx.lineWidth = 1.4
  ctx.stroke()
  drawIcon(ctx, owned ? 'check' : 'lock', x + 9, cy, 8.5, owned ? COLOR.good : COLOR.faint)
  const label = owned ? getArenaPackItemName(itemId) : '???'
  drawText(ctx, label, x + 19, cy + 0.5, {
    size: h < 18 ? 8.5 : 9.5,
    weight: 800,
    color: owned ? COLOR.text : COLOR.faint,
    maxW: Math.max(16, w - 64),
    display: true
  })
  drawText(ctx, owned ? 'OWNED' : 'LOCKED', x + w - 6, cy + 0.5, {
    size: 7.5,
    weight: 900,
    color: owned ? COLOR.good : COLOR.faint,
    align: 'right',
    display: true
  })
}

function drawPackCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  pack: CampPackSpec,
  progress: ArenaProgressState
): void {
  const complete = isArenaPackComplete(progress, pack.id)
  drawPanel(ctx, rect, {
    r: RADIUS.lg,
    lipH: 4,
    glow: complete ? '#3ee07f66' : undefined
  })
}

function buildPackCard(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  pack: CampPackSpec
): LayoutNode {
  const { progress } = ctrl
  const complete = isArenaPackComplete(progress, pack.id)
  const affordable = progress.gold >= pack.cost
  const itemRows = pack.pool.map((itemId) => boxNode({
    id: `arena-pack-${pack.id}-item-${itemId}`,
    style: { grow: 1 },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPackPoolRow(ctx, rect, progress, itemId)
    }
  }))

  return boxNode({
    id: `arena-pack-card-${pack.id}`,
    style: { grow: 1 },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPackCard(ctx, rect, pack, progress)
    }
  }, [
    column({
      id: `arena-pack-col-${pack.id}`,
      style: { padding: [6, 7, 5, 7], gap: 3 }
    }, [
      boxNode({
        id: `arena-pack-header-${pack.id}`,
        style: { height: 22 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const cy = rect.y + rect.height / 2 + 0.5
            drawText(ctx, pack.name, rect.x, cy, {
              size: 12,
              weight: 900,
              color: COLOR.text,
              maxW: Math.max(30, rect.width - 56),
              display: true,
              stroke: true,
              strokeWidth: 2.2
            })
            drawText(ctx, `${pack.cost}g`, rect.x + rect.width, cy, {
              size: 11,
              weight: 900,
              color: complete ? COLOR.good : COLOR.accentHi,
              align: 'right',
              display: true,
              stroke: true,
              strokeWidth: 2
            })
          }
        }
      }),
      boxNode({
        id: `arena-pack-desc-${pack.id}`,
        style: { height: 24 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawParagraph(ctx, pack.desc, rect.x, rect.y, rect.width, rect.height, {
              size: 8.8,
              weight: 700,
              color: COLOR.muted,
              lineHeight: 10.5,
              display: true
            })
          }
        }
      }),
      column({
        id: `arena-pack-pool-${pack.id}`,
        style: { grow: 1, gap: 2 }
      }, itemRows),
      boxNode({
        id: `arena-pack-open-${pack.id}`,
        style: { height: 44 },
        widget: {
          type: 'button',
          label: `Open ${pack.name} (${pack.cost}g)`,
          primary: affordable,
          onPress: () => {
            buyPack(ctrl, pack.id, host)
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
            drawButton(ctx, rect, `Open (${pack.cost}g)`, st, {
              variant: affordable ? 'primary' : 'secondary',
              icon: 'cards',
              size: 12
            })
        }
      })
    ])
  ])
}

function buildPacksBody(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  portrait: boolean
): LayoutNode {
  const resultStrip = boxNode({
    id: 'arena-camp-pack-result',
    style: { height: 20 },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        const ok = ctrl.lastPackResult !== null && ctrl.lastPackResult.ok
        drawWell(ctx, rect, 7)
        drawText(ctx, formatLastPackResult(ctrl.lastPackResult), rect.x + 9, rect.y + rect.height / 2 + 0.5, {
          size: 9,
          weight: 800,
          color: ok ? COLOR.good : COLOR.muted,
          maxW: Math.max(20, rect.width - 18),
          display: true
        })
      }
    }
  })
  const cards = ARENA_THEMED_PACKS.map((pack) => buildPackCard(ctrl, host, pack))
  const cardsNode = portrait
    ? column({ id: 'arena-camp-packs-list', style: { grow: 1, gap: 6 } }, cards)
    : row({ id: 'arena-camp-packs-row', style: { grow: 1, gap: 6 } }, cards)
  return column({
    id: 'arena-camp-packs-body',
    style: { grow: 1, gap: 4 }
  }, [resultStrip, cardsNode])
}

function drawDeckCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  card: CampExtendedCardSpec,
  owned: boolean,
  inDeck: boolean,
  selected: boolean,
  st: CanvasWidgetDrawState
): void {
  const { x, y, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const drawY = y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const faceH = Math.max(6, drawH - (pressed ? 1 : 3))

  ctx.save()
  if (!owned) ctx.globalAlpha *= 0.82
  drawSurface(ctx, { x, y: drawY, width: w, height: drawH }, {
    r: RADIUS.md,
    lipH: pressed ? 1 : 3,
    fill: selected ? '#3f68ad' : hot ? '#3d5182' : owned ? '#2b3a61' : '#1b233c',
    fillBot: selected ? '#234482' : hot ? '#2b3a61' : owned ? '#1b2645' : '#131a2e',
    border: selected ? COLOR.accentHi : owned ? COLOR.outline : '#2a3554',
    glow: selected ? COLOR.glow : undefined
  })

  const cx = x + w / 2
  const cy = drawY + faceH / 2
  if (!owned) {
    drawIcon(ctx, 'lock', cx, cy - 9, 14, COLOR.faint)
    drawText(ctx, '???', cx, cy + 7, {
      size: 15,
      weight: 900,
      color: COLOR.muted,
      align: 'center',
      display: true,
      stroke: true,
      strokeWidth: 2.2
    })
    ctx.restore()
    return
  }

  const pad = 7
  drawText(ctx, card.name, x + pad, drawY + 13, {
    size: w < 150 ? 10 : 11,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.text,
    maxW: Math.max(24, w - pad * 2 - 32),
    display: true,
    stroke: true,
    strokeWidth: 2
  })
  drawText(ctx, `${card.cost} AP`, x + w - pad, drawY + 13, {
    size: 8.8,
    weight: 900,
    color: card.cost === 0 ? COLOR.good : COLOR.ap,
    align: 'right',
    display: true,
    stroke: true,
    strokeWidth: 1.8
  })
  const descTop = drawY + 23
  const descH = Math.max(10, drawY + faceH - descTop - 15)
  drawParagraph(ctx, card.desc, x + pad, descTop, Math.max(20, w - pad * 2), descH, {
    size: w < 150 ? 7.6 : 8.4,
    weight: 700,
    color: selected ? '#e6eeff' : COLOR.muted,
    lineHeight: 9.8,
    display: true
  })
  drawText(ctx, inDeck ? 'IN DECK' : 'BENCHED', x + pad, drawY + faceH - 9, {
    size: 8,
    weight: 900,
    color: inDeck ? COLOR.good : COLOR.faint,
    display: true
  })
  if (inDeck) {
    drawIcon(ctx, 'check', x + w - pad - 6, drawY + faceH - 9, 9, COLOR.good)
  }
  ctx.restore()
}

function buildDeckCard(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  card: CampExtendedCardSpec,
  width: number
): LayoutNode {
  const owned = ctrl.progress.ownedCards.includes(card.id)
  const inDeck = ctrl.progress.deck.includes(card.id)
  return boxNode({
    id: `arena-deck-card-${card.id}`,
    style: { width },
    widget: {
      type: 'button',
      label: owned ? `${card.name} (${inDeck ? 'In Deck' : 'Bench'})` : '???',
      selected: owned && inDeck,
      disabled: !owned,
      onPress: () => {
        toggleDeck(ctrl, card.id, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawDeckCard(ctx, rect, card, owned, inDeck, owned && inDeck, st)
    }
  })
}

function buildDeckBody(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  portrait: boolean,
  containerWidth: number
): LayoutNode {
  const deckCount = ctrl.progress.deck.length
  const countText = `Deck ${deckCount}/${MIN_ARENA_DECK_SIZE}..${MAX_ARENA_DECK_SIZE}`
  const hintText = campCopy(
    vp,
    'Click a card to toggle it in your deck',
    'Tap a card to toggle it in your deck'
  )
  const header = boxNode({
    id: 'arena-deck-header',
    style: { height: 22 },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        drawWell(ctx, rect, 7)
        const cy = rect.y + rect.height / 2 + 0.5
        drawText(ctx, countText, rect.x + 9, cy, {
          size: 10.5,
          weight: 900,
          color: COLOR.accentHi,
          display: true,
          stroke: true,
          strokeWidth: 2
        })
        drawText(ctx, hintText, rect.x + rect.width - 9, cy, {
          size: 8.8,
          weight: 700,
          color: COLOR.muted,
          align: 'right',
          maxW: Math.max(20, rect.width - 118),
          display: true
        })
      }
    }
  })

  const cols = portrait ? 2 : 4
  const gap = 6
  const usableW = Math.max(0, containerWidth - gap * (cols - 1))
  const baseWidth = Math.floor(usableW / cols)
  const lastWidth = usableW - baseWidth * (cols - 1)
  const columnWidths: number[] = []
  for (let col = 0; col < cols; col += 1) {
    columnWidths.push(col === cols - 1 ? lastWidth : baseWidth)
  }
  const rows: LayoutNode[] = []
  for (let start = 0; start < ARENA_EXTENDED_CARDS.length; start += cols) {
    const slice = ARENA_EXTENDED_CARDS.slice(start, start + cols)
    const children: LayoutNode[] = slice.map((card, col) =>
      buildDeckCard(ctrl, host, card, columnWidths[col] ?? baseWidth)
    )
    while (children.length < cols) {
      const padWidth = columnWidths[children.length] ?? baseWidth
      children.push(boxNode({ id: `arena-deck-pad-${start}-${children.length}`, style: { width: padWidth } }))
    }
    rows.push(row({
      id: `arena-deck-row-${start / cols}`,
      style: { grow: 1, gap }
    }, children))
  }

  return column({
    id: 'arena-camp-deck-body',
    style: { grow: 1, gap: 6 }
  }, [header, ...rows])
}

function drawItemButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  name: string,
  desc: string,
  locked: boolean,
  selected: boolean,
  st: CanvasWidgetDrawState
): void {
  const { x, y, width: w, height: h } = rect
  const pressed = st.pressed && !st.disabled
  const hot = (st.hovered || st.focused) && !st.disabled
  const drawY = y + (pressed ? 2 : 0)
  const drawH = Math.max(8, h - (pressed ? 2 : 0))
  const lip = pressed ? 1 : 3
  const faceH = Math.max(6, drawH - lip)
  const cx = x + w / 2
  const cy = drawY + faceH / 2

  ctx.save()
  if (locked) ctx.globalAlpha *= 0.78
  drawSurface(ctx, { x, y: drawY, width: w, height: drawH }, {
    r: RADIUS.sm,
    lipH: lip,
    fill: selected ? '#3f68ad' : hot ? '#3d5182' : locked ? '#1b233c' : '#2b3a61',
    fillBot: selected ? '#234482' : hot ? '#2b3a61' : locked ? '#131a2e' : '#1b2645',
    border: selected ? COLOR.accentHi : locked ? '#2a3554' : COLOR.outline,
    glow: selected ? COLOR.glow : undefined
  })

  if (locked) {
    drawIcon(ctx, 'lock', cx, cy - 6, 11, COLOR.faint)
    drawText(ctx, '???', cx, cy + 7, {
      size: h < 46 ? 11 : 13,
      weight: 900,
      color: COLOR.muted,
      align: 'center',
      display: true,
      stroke: true,
      strokeWidth: 2
    })
    ctx.restore()
    return
  }

  const pad = 5
  const nameMaxW = Math.max(14, w - pad * 2 - (selected ? 13 : 0))
  drawText(ctx, name, x + pad, drawY + 11, {
    size: w < 96 ? 8.6 : 9.8,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.text,
    maxW: nameMaxW,
    display: true,
    stroke: true,
    strokeWidth: 1.8
  })
  if (selected) {
    drawIcon(ctx, 'check', x + w - 12, drawY + 11, 9.5, COLOR.accentHi)
  }
  const descTop = drawY + 19
  const descH = Math.max(9, drawY + faceH - descTop - 3)
  drawParagraph(ctx, desc, x + pad, descTop, Math.max(18, w - pad * 2), descH, {
    size: w < 96 ? 6.9 : 7.5,
    weight: 700,
    color: selected ? '#e6eeff' : COLOR.muted,
    lineHeight: 8.6,
    display: true
  })
  ctx.restore()
}

function buildPerkButton(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  heroKey: CampHeroKey,
  perk: CampPerkSpec
): LayoutNode {
  const owned = ctrl.progress.unlockedPerks.includes(perk.id)
  const equipped = ctrl.progress.heroPerks[heroKey] === perk.id
  return boxNode({
    id: `arena-perk-${heroKey}-${perk.id}`,
    style: { grow: 1, height: 54 },
    widget: {
      type: 'button',
      label: owned ? `${perk.name}${equipped ? ' (Equipped)' : ''}` : '???',
      selected: equipped,
      disabled: !owned,
      onPress: () => {
        equipPerk(ctrl, heroKey, equipped ? null : perk.id, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawItemButton(ctx, rect, perk.name, perk.desc, !owned, equipped, st)
    }
  })
}

function buildRelicButton(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  heroKey: CampHeroKey,
  relic: CampRelicSpec
): LayoutNode {
  const owned = ctrl.progress.unlockedRelics.includes(relic.id)
  const equipped = ctrl.progress.heroRelics[heroKey] === relic.id
  return boxNode({
    id: `arena-relic-${heroKey}-${relic.id}`,
    style: { grow: 1 },
    widget: {
      type: 'button',
      label: owned ? `${relic.name}${equipped ? ' (Equipped)' : ''}` : '???',
      selected: equipped,
      disabled: !owned,
      onPress: () => {
        equipRelic(ctrl, heroKey, equipped ? null : relic.id, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawItemButton(ctx, rect, relic.name, relic.desc, !owned, equipped, st)
    }
  })
}

function buildHeroColumn(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  rawHeroKey: (typeof ARENA_CORE_HERO_KEYS)[number]
): LayoutNode {
  const heroKey: CampHeroKey = rawHeroKey
  const heroLabel = HERO_LABELS[heroKey]
  const branch = ARENA_HERO_PERKS[heroKey]
  const equippedRelicId = ctrl.progress.heroRelics[heroKey]
  const equippedRelic = equippedRelicId
    ? ARENA_RELICS.find((relic) => relic.id === equippedRelicId)
    : undefined
  const relicLabelRight = equippedRelic ? equippedRelic.name : 'None'

  const relicButtons = ARENA_RELICS.map((relic) => buildRelicButton(ctrl, host, heroKey, relic))
  const relicRows: LayoutNode[] = []
  for (let start = 0; start < relicButtons.length; start += 3) {
    const slice = relicButtons.slice(start, start + 3)
    const children: LayoutNode[] = [...slice]
    while (children.length < 3) children.push(spacerNode(1))
    relicRows.push(row({
      id: `arena-relic-row-${heroKey}-${start / 3}`,
      style: { grow: 1, gap: 4 }
    }, children))
  }

  return boxNode({
    id: `arena-hero-col-${heroKey}`,
    style: { grow: 1 },
    widget: {
      type: 'panel',
      blocksPointer: true,
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
        drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4 })
    }
  }, [
    column({
      id: `arena-hero-inner-${heroKey}`,
      style: { padding: [6, 7, 5, 7], gap: 3 }
    }, [
      boxNode({
        id: `arena-hero-header-${heroKey}`,
        style: { height: 18 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawText(ctx, heroLabel, rect.x, rect.y + rect.height / 2 + 0.5, {
              size: 12,
              weight: 900,
              color: COLOR.text,
              display: true,
              stroke: true,
              strokeWidth: 2.2
            })
            drawText(ctx, 'Arena Loadout', rect.x + rect.width, rect.y + rect.height / 2 + 0.5, {
              size: 8.5,
              weight: 800,
              color: COLOR.faint,
              align: 'right',
              display: true
            })
          }
        }
      }),
      boxNode({
        id: `arena-perk-label-${heroKey}`,
        style: { height: 12 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawLabel(ctx, rect, 'PERK BRANCH', {
              size: 8.5,
              weight: 900,
              color: COLOR.accentHi,
              display: true
            })
        }
      }),
      row({
        id: `arena-perk-row-${heroKey}`,
        style: { height: 54, gap: 4 }
      }, branch.map((perk) => buildPerkButton(ctrl, host, heroKey, perk))),
      boxNode({
        id: `arena-relic-label-${heroKey}`,
        style: { height: 12 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const cy = rect.y + rect.height / 2 + 0.5
            drawText(ctx, 'RELIC', rect.x, cy, {
              size: 8.5,
              weight: 900,
              color: COLOR.accentHi,
              display: true
            })
            drawText(ctx, relicLabelRight, rect.x + rect.width, cy, {
              size: 8.2,
              weight: 800,
              color: equippedRelic ? COLOR.good : COLOR.faint,
              align: 'right',
              maxW: Math.max(24, rect.width - 40),
              display: true
            })
          }
        }
      }),
      ...relicRows
    ])
  ])
}

function buildPerksBody(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  portrait: boolean
): LayoutNode {
  const heroColumns = ARENA_CORE_HERO_KEYS.map((heroKey) => buildHeroColumn(ctrl, host, heroKey))
  return portrait
    ? column({ id: 'arena-camp-perks-body', style: { grow: 1, gap: 6 } }, heroColumns)
    : row({ id: 'arena-camp-perks-body', style: { grow: 1, gap: 6 } }, heroColumns)
}

function buildTabsRow(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost
): LayoutNode {
  const tabs: readonly { readonly id: 'packs' | 'deck' | 'perks'; readonly label: string }[] = [
    { id: 'packs', label: 'Packs' },
    { id: 'deck', label: 'Deck' },
    { id: 'perks', label: 'Perks & Relics' }
  ]
  const nodes = tabs.map((tab) => {
    const active = ctrl.campTab === tab.id
    return boxNode({
      id: `arena-camp-tab-${tab.id}`,
      style: { grow: 1, height: 44 },
      widget: {
        type: 'button',
        label: tab.label,
        selected: active,
        onPress: () => {
          setCampTab(ctrl, tab.id, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawTab(ctx, rect, tab.label, { ...st, selected: active })
      }
    })
  })
  return row({ id: 'arena-camp-tabs', style: { height: 44, gap: 6 } }, nodes)
}

export function buildArenaCampTree(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  w: number,
  _h: number
): LayoutNode {
  const portrait = vp.isPortraitPhone || w < 560
  const safe = vp.safeArea
  const safeW = Math.max(0, w - safe.left - safe.right)

  const header = row({
    id: 'arena-camp-header',
    style: { height: 44, gap: 6, align: 'center' }
  }, [
    boxNode({
      id: 'arena-camp-back',
      style: { width: 82, height: 44 },
      widget: {
        type: 'button',
        label: 'Back',
        onPress: () => {
          host.onSound?.('tap')
          if (host.onOpenMap) host.onOpenMap()
          else host.onExitToTitle()
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawButton(ctx, rect, 'Back', st, {
            variant: 'ghost',
            icon: 'chevron-left',
            size: 12
          })
      }
    }),
    boxNode({
      id: 'arena-camp-title',
      style: { grow: 1, height: 44 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          drawSurface(ctx, rect, {
            r: RADIUS.md,
            lipH: 3,
            fill: '#2d426d',
            fillBot: '#1c2947'
          })
          drawText(ctx, 'ARENA CAMP', rect.x + 12, rect.y + 16, {
            size: 14,
            weight: 900,
            color: COLOR.text,
            display: true,
            stroke: true,
            strokeWidth: 2.4
          })
          drawText(ctx, 'Packs, Tactic Deck, Perks & Relics', rect.x + 12, rect.y + 31, {
            size: 9.5,
            weight: 700,
            color: COLOR.muted,
            maxW: Math.max(24, rect.width - 24),
            display: true
          })
        }
      }
    }),
    boxNode({
      id: 'arena-camp-gold',
      style: { width: 98, height: 44 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawGoldPill(ctx, rect, ctrl.progress.gold)
      }
    })
  ])

  const tabs = buildTabsRow(ctrl, host)

  let statusDefault = ''
  if (ctrl.campTab === 'packs') {
    statusDefault = campCopy(
      vp,
      'Click Open to spend gold on a themed pack',
      'Tap Open to spend gold on a themed pack'
    )
  } else if (ctrl.campTab === 'deck') {
    statusDefault = `Deck ${ctrl.progress.deck.length}/${MIN_ARENA_DECK_SIZE}..${MAX_ARENA_DECK_SIZE} — ${campCopy(
      vp,
      'Click a card to toggle it',
      'Tap a card to toggle it'
    )}`
  } else {
    statusDefault = campCopy(
      vp,
      'Click an owned perk or relic to equip it',
      'Tap an owned perk or relic to equip it'
    )
  }

  const status = boxNode({
    id: 'arena-camp-status',
    style: { height: 22 },
    widget: {
      type: 'panel',
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
        const showingToast = ctrl.toastText.length > 0
        drawStatusBar(ctx, rect, showingToast ? ctrl.toastText : statusDefault, showingToast)
      }
    }
  })

  let body: LayoutNode
  if (ctrl.campTab === 'packs') body = buildPacksBody(ctrl, host, portrait)
  else if (ctrl.campTab === 'deck') body = buildDeckBody(ctrl, host, vp, portrait, safeW)
  else body = buildPerksBody(ctrl, host, portrait)

  return overlay({ id: 'arena-camp-root', style: { anchor: 'fill' } }, [
    column({
      id: 'arena-camp-safe-layer',
      style: {
        anchor: 'fill',
        padding: [safe.top, safe.right, safe.bottom, safe.left],
        gap: 4
      }
    }, [header, tabs, status, body])
  ])
}
