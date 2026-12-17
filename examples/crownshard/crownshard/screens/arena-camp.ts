import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CORE_HERO_KEYS,
  ARENA_EXTENDED_CARDS,
  ARENA_HERO_PERKS,
  ARENA_HERO_PERK_LIST,
  ARENA_RELICS,
  ARENA_THEMED_PACKS,
  ARENA_THEMED_PACK_BY_ID,
  MAX_ARENA_DECK_SIZE,
  MIN_ARENA_DECK_SIZE,
  canHeroEquipRelic,
  getArenaPackItemKind,
  getArenaPackItemName,
  isArenaPackComplete,
  isArenaPackItemOwned
} from '../arena-perks.ts'
import type {
  ArenaExtendedCardId,
  ArenaPackOpenResult,
  ArenaProgressState,
  ArenaThemedPackId
} from '../arena-perks.ts'
import type { PackSpec } from '../types.ts'
import { buyPack, equipPerk, equipRelic, setCampTab, toggleDeck } from '../app/arena-campaign-controller.ts'
import type {
  ArenaCampaignControllerState,
  ArenaCampaignHost
} from '../app/arena-campaign-controller.ts'
import {
  COLOR,
  RADIUS,
  drawBoosterPack,
  drawButton,
  drawChip,
  drawIcon,
  drawLabel,
  drawModal,
  drawPanel,
  drawParagraph,
  drawPortraitTile,
  drawRevealCard,
  drawSegmentTrack,
  drawSheet,
  drawSurface,
  drawTab,
  drawText,
  drawToast,
  drawTopFade,
  measureText
} from '../ui-art.ts'
import type { IconName } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'

type CampPackSpec = (typeof ARENA_THEMED_PACKS)[number]
type CampPackItemId = CampPackSpec['pool'][number]
type CampExtendedCardSpec = (typeof ARENA_EXTENDED_CARDS)[number]
type CampRelicSpec = (typeof ARENA_RELICS)[number]
type CampPerkSpec = (typeof ARENA_HERO_PERKS)[CampHeroKey][number]
type CampHeroKey = keyof ArenaProgressState['heroPerks']

export type ArenaCampPortraits = Readonly<Record<string, CanvasImageSource | undefined>>

const HERO_LABELS: Readonly<Record<CampHeroKey, string>> = {
  aldric: 'Aldric',
  vesper: 'Vesper',
  lyra: 'Lyra'
}

const HERO_PORTRAIT_KEYS: Readonly<Record<CampHeroKey, string>> = {
  aldric: 'knight',
  vesper: 'mage',
  lyra: 'archer'
}

const PACK_VISUALS: Readonly<
  Record<
    ArenaThemedPackId,
    { readonly packId: PackSpec['id']; readonly accentHex: string; readonly subtitle: string }
  >
> = {
  prism_pack: {
    packId: 'recruit',
    accentHex: '#4ec8ff',
    subtitle: 'Refraction, rotation & Prism geometry'
  },
  seismic_pack: {
    packId: 'vanguard',
    accentHex: '#ff8a3d',
    subtitle: 'Collision, detonation & Seismic force'
  },
  tempest_pack: {
    packId: 'sovereign',
    accentHex: '#b478ff',
    subtitle: 'Swap, tempest wind & opening tempo'
  }
}

interface ActivePackReveal {
  readonly packName: string
  readonly result: ArenaPackOpenResult
}

const activePackRevealByCtrl = new WeakMap<ArenaCampaignControllerState, ActivePackReveal>()

interface PackItemDisplayMeta {
  readonly name: string
  readonly kind: 'card' | 'perk' | 'relic'
  readonly kindLabel: 'Card' | 'Perk' | 'Relic'
  readonly kindColor: string
  readonly icon: IconName
  readonly ownerHeroKey: CampHeroKey | null
  readonly ownerLabel: string | null
  readonly desc: string
}

function getPackItemDisplayMeta(itemId: CampPackItemId): PackItemDisplayMeta {
  const kind = getArenaPackItemKind(itemId)
  if (kind === 'card') {
    const card = ARENA_EXTENDED_CARDS.find((entry) => entry.id === itemId)
    return {
      name: card ? card.name : getArenaPackItemName(itemId),
      kind: 'card',
      kindLabel: 'Card',
      kindColor: COLOR.ap,
      icon: 'cards',
      ownerHeroKey: null,
      ownerLabel: null,
      desc: card ? card.desc : ''
    }
  }
  if (kind === 'relic') {
    const relic = ARENA_RELICS.find((entry) => entry.id === itemId)
    return {
      name: relic ? relic.name : getArenaPackItemName(itemId),
      kind: 'relic',
      kindLabel: 'Relic',
      kindColor: COLOR.accentHi,
      icon: 'gem',
      ownerHeroKey: null,
      ownerLabel: null,
      desc: relic ? relic.desc : ''
    }
  }
  const perk = ARENA_HERO_PERK_LIST.find((entry) => entry.id === itemId)
  return {
    name: perk ? perk.name : getArenaPackItemName(itemId),
    kind: 'perk',
    kindLabel: 'Perk',
    kindColor: COLOR.good,
    icon: 'sparkle',
    ownerHeroKey: perk ? perk.heroKey : null,
    ownerLabel: perk ? HERO_LABELS[perk.heroKey] : null,
    desc: perk ? perk.desc : ''
  }
}

interface DeckCardVisualMeta {
  readonly icon: IconName
  readonly tag: string
  readonly accent: string
  readonly shape: 'prism' | 'pulse' | 'medallion'
}

const DECK_CARD_VISUALS: Readonly<Record<ArenaExtendedCardId, DeckCardVisualMeta>> = {
  deploy_prism: { icon: 'sparkle', tag: 'Shard', accent: '#5ceeff', shape: 'prism' },
  deploy_pulse: { icon: 'bolt', tag: 'Shard', accent: '#ff8c4a', shape: 'pulse' },
  gale_shift: { icon: 'fast-forward', tag: 'Force', accent: '#68d5ff', shape: 'medallion' },
  prism_twist: { icon: 'rotate-right', tag: 'Shard', accent: '#ffe266', shape: 'prism' },
  twin_twist: { icon: 'rotate-right', tag: 'Shard', accent: '#ffe266', shape: 'prism' },
  phase_swap: { icon: 'sparkle', tag: 'Swap', accent: '#c485ff', shape: 'medallion' },
  aftershock: { icon: 'target', tag: 'Force', accent: '#ff6e7a', shape: 'medallion' },
  shatter_command: { icon: 'crit', tag: 'Shard', accent: '#ffba42', shape: 'pulse' }
}

function campCopy(vp: ViewportProfile, desktopText: string, touchText: string): string {
  return uiCopy(!vp.showKeycaps, desktopText, touchText)
}

function toBoosterPackSpec(pack: CampPackSpec): PackSpec {
  const visual = PACK_VISUALS[pack.id]
  return {
    id: visual.packId,
    name: pack.name,
    subtitle: visual.subtitle,
    cost: pack.cost,
    cardsPerPack: pack.drops,
    guaranteedMinRarity: 'rare',
    weights: { common: 0, uncommon: 0, rare: 1, epic: 0, legendary: 0 },
    accentHex: visual.accentHex
  }
}

function countPackOwned(progress: ArenaProgressState, pack: CampPackSpec): number {
  let owned = 0
  for (const itemId of pack.pool) {
    if (isArenaPackItemOwned(progress, itemId)) owned += 1
  }
  return owned
}

function countTotalPackItems(progress: ArenaProgressState): { readonly owned: number; readonly total: number } {
  let owned = 0
  let total = 0
  for (const pack of ARENA_THEMED_PACKS) {
    total += pack.pool.length
    owned += countPackOwned(progress, pack)
  }
  return { owned, total }
}

function drawVanguardCampTitle(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  compact: boolean
): void {
  const { x, y, width: w, height: h } = rect
  const cy = y + h / 2
  const r = compact ? 11.5 : 13.5
  const discX = x + r + 2

  ctx.save()
  ctx.beginPath()
  ctx.arc(discX, cy, r, 0, Math.PI * 2)
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r)
  g.addColorStop(0, COLOR.accentHi)
  g.addColorStop(1, COLOR.accentLo)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = COLOR.outline
  ctx.lineWidth = 2.2
  ctx.stroke()
  drawIcon(ctx, 'camp', discX, cy, compact ? 12 : 14, COLOR.accentText)

  const titleX = discX + r + 9
  drawText(ctx, 'VANGUARD CAMP', titleX, cy + 0.5, {
    size: compact ? 15 : 19,
    weight: 900,
    color: COLOR.text,
    maxW: Math.max(40, w - (titleX - x) - 4),
    display: true,
    stroke: true,
    strokeWidth: 3.2
  })
  ctx.restore()
}

function drawGoldPill(ctx: CanvasRenderingContext2D, rect: LayoutRect, gold: number): void {
  drawSurface(ctx, rect, {
    r: Math.min(RADIUS.md, rect.height / 2),
    lipH: 3,
    fill: '#243154',
    fillBot: '#18223d'
  })
  const cy = rect.y + (rect.height - 3) / 2
  drawIcon(ctx, 'coin', rect.x + 18, cy, 14, COLOR.accent)
  drawText(ctx, `${gold}g`, rect.x + 33, cy + 0.5, {
    size: 13,
    weight: 900,
    color: COLOR.accentHi,
    maxW: Math.max(18, rect.width - 42),
    display: true,
    stroke: true,
    strokeWidth: 2.2
  })
}

function formatLastPackResult(result: ArenaPackOpenResult | null): string {
  if (!result) return 'No pack opened yet — clear stages and spend gold on foil booster packs.'
  if (!result.ok) {
    if (result.reason === 'insufficient_gold') return 'Not enough gold to open that pack.'
    if (result.reason === 'unknown_pack') return 'That pack is unavailable.'
    return 'Pack opening failed.'
  }
  if (result.items.length === 0 && result.packCompleted) {
    return `Pack complete — refunded ${result.goldRefunded}g.`
  }
  const names = result.items.map((itemId) => getArenaPackItemName(itemId)).join(', ')
  const complete = result.packCompleted ? ' — pack complete!' : ''
  const refund = result.goldRefunded > 0 ? ` (+${result.goldRefunded}g refund)` : ''
  return names.length > 0
    ? `Last pack: ${names}${complete}${refund}`
    : `Pack opened${complete}${refund}`
}

function buildBoosterPackButton(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  pack: CampPackSpec,
  compact: boolean
): LayoutNode {
  const { progress } = ctrl
  const owned = countPackOwned(progress, pack)
  const total = pack.pool.length
  const complete = isArenaPackComplete(progress, pack.id)
  const affordable = progress.gold >= pack.cost
  const boosterSpec = toBoosterPackSpec(pack)

  return boxNode({
    id: `arena-pack-open-${pack.id}`,
    style: { grow: 1 },
    widget: {
      type: 'button',
      label: `Open ${pack.name} (${pack.cost}g)`,
      primary: affordable && !complete,
      onPress: () => {
        const ok = buyPack(ctrl, pack.id, host)
        if (ok && ctrl.lastPackResult?.ok) {
          activePackRevealByCtrl.set(ctrl, { packName: pack.name, result: ctrl.lastPackResult })
          host.onChanged()
        }
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
        const visualState: CanvasWidgetDrawState = affordable ? st : { ...st, disabled: true }
        drawBoosterPack(ctx, rect, boosterSpec, visualState, progress.gold)

        // Overlay progress badge & gold cost chip without cluttering the foil art
        const lift = visualState.disabled ? 0 : visualState.pressed ? 2 : visualState.hovered ? -4 : 0
        const topY = rect.y + lift + (compact ? 6 : 8)
        const progressLabel = complete ? `${owned}/${total} COMPLETE` : `${owned}/${total} collected`
        drawChip(ctx, rect.x + 8, topY, progressLabel, {
          h: compact ? 16 : 18,
          size: compact ? 8 : 8.5,
          color: complete ? '#072e17' : '#e6f0ff',
          bg: complete ? COLOR.good : '#10182be8',
          border: complete ? COLOR.outline : `${boosterSpec.accentHex}99`
        })

        // Show explicit pack cost chip in top-right when affordable (since tall drawBoosterPack omits 'g')
        if (affordable && rect.height >= 120) {
          drawChip(ctx, rect.x + rect.width - 8, topY, `${pack.cost}g`, {
            h: compact ? 16 : 18,
            size: compact ? 8 : 8.5,
            color: COLOR.accentHi,
            bg: '#10182be8',
            border: `${COLOR.accent}99`,
            align: 'right'
          })
        }
      }
    }
  })
}

function buildPacksBody(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  portrait: boolean,
  shortH: boolean
): LayoutNode {
  const cards = ARENA_THEMED_PACKS.map((pack) =>
    buildBoosterPackButton(ctrl, host, pack, shortH || portrait)
  )
  const packGrid = portrait
    ? column({ id: 'arena-camp-packs-grid', style: { grow: 1, gap: 8 } }, cards)
    : row({ id: 'arena-camp-packs-grid', style: { grow: 1, gap: shortH ? 8 : 12 } }, cards)

  const footerText = ctrl.toastText.length > 0 && shortH
    ? ctrl.toastText
    : ctrl.lastPackResult
      ? formatLastPackResult(ctrl.lastPackResult)
      : `Duplicate protection active · 2 new unlocks per pack · ${formatLastPackResult(null)}`

  return column({ id: 'arena-camp-packs-body', style: { grow: 1, gap: shortH ? 4 : 8 } }, [
    packGrid,
    boxNode({
      id: 'arena-camp-packs-note',
      style: { height: shortH ? 16 : 18 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawLabel(ctx, rect, footerText, {
            size: shortH ? 9 : 10,
            weight: 700,
            color: ctrl.lastPackResult?.ok ? COLOR.accentHi : COLOR.muted,
            align: 'center'
          })
      }
    })
  ])
}

function drawDeckCardEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  visual: DeckCardVisualMeta
): void {
  ctx.save()
  ctx.beginPath()
  if (visual.shape === 'prism') {
    ctx.moveTo(cx, cy - radius)
    ctx.lineTo(cx + radius * 0.88, cy)
    ctx.lineTo(cx, cy + radius)
    ctx.lineTo(cx - radius * 0.88, cy)
    ctx.closePath()
  } else if (visual.shape === 'pulse') {
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i - Math.PI / 6
      const px = cx + Math.cos(a) * radius
      const py = cy + Math.sin(a) * radius
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
  } else {
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  }
  ctx.fillStyle = `${visual.accent}24`
  ctx.fill()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = `${visual.accent}bb`
  ctx.stroke()

  drawIcon(ctx, visual.icon, cx, cy, Math.round(radius * 0.95), visual.accent)
  ctx.restore()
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
  const lip = pressed ? 1 : 3
  const faceH = Math.max(6, drawH - lip)

  ctx.save()
  if (!owned) ctx.globalAlpha *= 0.8
  drawSurface(ctx, { x, y: drawY, width: w, height: drawH }, {
    r: RADIUS.md,
    lipH: lip,
    fill: selected ? '#3b5f9e' : hot ? '#384c7c' : owned ? '#28365b' : '#19223b',
    fillBot: selected ? '#213d75' : hot ? '#26365e' : owned ? '#192340' : '#12192c',
    border: selected ? COLOR.good : owned ? COLOR.outline : '#2a3554',
    glow: selected ? '#3ee07f44' : undefined
  })

  const cx = x + w / 2
  const cy = drawY + faceH / 2
  if (!owned) {
    const packName = card.packId ? ARENA_THEMED_PACK_BY_ID[card.packId].name : ''
    drawIcon(ctx, 'lock', cx, cy - (packName ? 13 : 8), 13, COLOR.faint)
    drawText(ctx, '???', cx, cy + (packName ? 2 : 7), {
      size: 13.5,
      weight: 900,
      color: COLOR.muted,
      align: 'center',
      display: true,
      stroke: true,
      strokeWidth: 2
    })
    if (packName) {
      drawText(ctx, packName, cx, cy + 17, {
        size: 8.5,
        weight: 800,
        color: COLOR.faint,
        align: 'center',
        maxW: Math.max(24, w - 12),
        display: true
      })
    }
    ctx.restore()
    return
  }

  const pad = 7
  const visual = DECK_CARD_VISUALS[card.id]

  // Top row: icon + card name + AP badge
  const iconR = 10
  drawDeckCardEmblem(ctx, x + pad + iconR, drawY + 14, iconR, visual)
  const apText = `${card.cost} AP`
  const apColor = card.cost === 0 ? COLOR.good : COLOR.ap
  const apChipW = Math.ceil(measureText(ctx, apText, 8, 900, true)) + 10
  drawChip(ctx, x + w - pad - apChipW, drawY + 6, apText, {
    h: 15,
    size: 8,
    color: apColor,
    bg: '#10182b',
    border: `${apColor}aa`
  })
  const nameX = x + pad + iconR * 2 + 6
  drawText(ctx, card.name, nameX, drawY + 14.5, {
    size: w < 165 ? 9.8 : 11,
    weight: 900,
    color: selected ? '#ffffff' : COLOR.text,
    maxW: Math.max(24, x + w - pad - apChipW - nameX - 4),
    display: true,
    stroke: true,
    strokeWidth: 2
  })

  // Middle: concise effect text
  const descTop = drawY + 29
  const footerH = 19
  const descH = Math.max(10, drawY + faceH - descTop - footerH)
  drawParagraph(ctx, card.desc, x + pad, descTop, Math.max(20, w - pad * 2), descH, {
    size: w < 165 ? 7.8 : 8.8,
    weight: 700,
    color: selected ? '#e6eeff' : COLOR.muted,
    lineHeight: w < 165 ? 9.8 : 11,
    display: true
  })

  // Bottom row: category tag + IN DECK / BENCH badge
  const botY = drawY + faceH - 17
  drawChip(ctx, x + pad, botY, visual.tag, {
    h: 13,
    size: 7.2,
    color: visual.accent,
    bg: '#10182b',
    border: `${visual.accent}88`
  })
  drawChip(ctx, x + w - pad, botY - 1, inDeck ? 'IN DECK' : 'BENCH', {
    h: 15,
    size: 7.8,
    color: inDeck ? '#072e17' : COLOR.muted,
    bg: inDeck ? COLOR.good : COLOR.wellDeep,
    border: COLOR.outline,
    align: 'right'
  })
  ctx.restore()
}

function buildDeckCard(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  card: CampExtendedCardSpec
): LayoutNode {
  const owned = ctrl.progress.ownedCards.includes(card.id)
  const inDeck = ctrl.progress.deck.includes(card.id)
  return boxNode({
    id: `arena-deck-card-${card.id}`,
    style: { grow: 1 },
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
  shortH: boolean
): LayoutNode {
  const cols = portrait ? 2 : 4
  const gap = shortH ? 6 : 8
  const rows: LayoutNode[] = []
  for (let start = 0; start < ARENA_EXTENDED_CARDS.length; start += cols) {
    const slice = ARENA_EXTENDED_CARDS.slice(start, start + cols)
    const children: LayoutNode[] = slice.map((card) => buildDeckCard(ctrl, host, card))
    while (children.length < cols) children.push(spacerNode(1))
    rows.push(
      row(
        {
          id: `arena-deck-row-${start / cols}`,
          style: { grow: 1, gap }
        },
        children
      )
    )
  }

  const deckHeaderText = `Deck: ${ctrl.progress.deck.length} / ${MAX_ARENA_DECK_SIZE} (min ${MIN_ARENA_DECK_SIZE})`
  const hintText = campCopy(vp, 'Click a card to toggle In Deck / Bench', 'Tap a card to toggle In Deck / Bench')

  return column(
    {
      id: 'arena-camp-deck-body',
      style: { grow: 1, gap: shortH ? 5 : 8 }
    },
    [
      boxNode({
        id: 'arena-deck-header',
        style: { height: shortH ? 20 : 24 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const cy = rect.y + rect.height / 2
            const healthy =
              ctrl.progress.deck.length >= MIN_ARENA_DECK_SIZE &&
              ctrl.progress.deck.length <= MAX_ARENA_DECK_SIZE
            drawChip(ctx, rect.x, cy - 9, deckHeaderText, {
              h: 18,
              size: 9.5,
              color: healthy ? '#072e17' : COLOR.accentText,
              bg: healthy ? COLOR.good : COLOR.accentHi,
              border: COLOR.outline
            })
            if (rect.width >= 340) {
              drawText(ctx, hintText, rect.x + rect.width, cy + 0.5, {
                size: 9.5,
                weight: 700,
                color: COLOR.muted,
                align: 'right',
                maxW: Math.max(40, rect.width - 170),
                display: true
              })
            }
          }
        }
      }),
      ...rows
    ]
  )
}

function drawItemButton(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  name: string,
  desc: string,
  locked: boolean,
  selected: boolean,
  st: CanvasWidgetDrawState,
  sourcePackName?: string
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
    fill: selected ? '#3f68ad' : hot ? '#3d5182' : locked ? '#19223b' : '#2a385e',
    fillBot: selected ? '#234482' : hot ? '#2b3a61' : locked ? '#12192c' : '#1a2542',
    border: selected ? COLOR.accentHi : locked ? '#2a3554' : COLOR.outline,
    glow: selected ? COLOR.glow : undefined
  })

  if (locked) {
    const showPack = Boolean(sourcePackName && faceH >= 36)
    drawIcon(ctx, 'lock', cx, cy - (showPack ? 11 : 6), 9.5, COLOR.faint)
    drawText(ctx, '???', cx, cy + (showPack ? 1 : 6.5), {
      size: h < 48 ? 10 : 11.5,
      weight: 900,
      color: COLOR.muted,
      align: 'center',
      display: true,
      stroke: true,
      strokeWidth: 2
    })
    if (showPack && sourcePackName) {
      drawText(ctx, sourcePackName, cx, cy + 13, {
        size: w < 90 ? 6.8 : 7.5,
        weight: 800,
        color: COLOR.faint,
        align: 'center',
        maxW: Math.max(18, w - 8),
        display: true
      })
    }
    ctx.restore()
    return
  }

  const pad = 5
  const nameMaxW = Math.max(14, w - pad * 2 - (selected ? 13 : 0))
  drawText(ctx, name, x + pad, drawY + 11, {
    size: w < 96 ? 8.5 : 9.8,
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
    size: w < 96 ? 6.9 : 7.6,
    weight: 700,
    color: selected ? '#e6eeff' : COLOR.muted,
    lineHeight: 8.8,
    display: true
  })
  ctx.restore()
}

function buildPerkButton(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  heroKey: CampHeroKey,
  perk: CampPerkSpec,
  height: number
): LayoutNode {
  const owned = ctrl.progress.unlockedPerks.includes(perk.id)
  const equipped = ctrl.progress.heroPerks[heroKey] === perk.id
  return boxNode({
    id: `arena-perk-${heroKey}-${perk.id}`,
    style: { grow: 1, height },
    widget: {
      type: 'button',
      label: owned ? `${perk.name}${equipped ? ' (Equipped)' : ''}` : '???',
      selected: equipped,
      disabled: !owned,
      onPress: () => {
        equipPerk(ctrl, heroKey, equipped ? null : perk.id, host)
      },
      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
        drawItemButton(
          ctx,
          rect,
          perk.name,
          perk.desc,
          !owned,
          equipped,
          st,
          ARENA_THEMED_PACK_BY_ID[perk.packId].name
        )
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
        drawItemButton(
          ctx,
          rect,
          relic.name,
          relic.desc,
          !owned,
          equipped,
          st,
          ARENA_THEMED_PACK_BY_ID[relic.packId].name
        )
    }
  })
}

function buildHeroColumn(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  rawHeroKey: (typeof ARENA_CORE_HERO_KEYS)[number],
  shortH: boolean,
  portraits?: ArenaCampPortraits
): LayoutNode {
  const heroKey: CampHeroKey = rawHeroKey
  const heroLabel = HERO_LABELS[heroKey]
  const portrait = portraits ? portraits[HERO_PORTRAIT_KEYS[heroKey]] : undefined
  const branch = ARENA_HERO_PERKS[heroKey]
  const equippedRelicId = ctrl.progress.heroRelics[heroKey]
  const equippedRelic = equippedRelicId
    ? ARENA_RELICS.find((relic) => relic.id === equippedRelicId)
    : undefined
  const relicLabelRight = equippedRelic ? equippedRelic.name : 'None'

  // Respect hero-specific relic restrictions (e.g. Lyra-only Prism Lens)
  const eligibleRelics = ARENA_RELICS.filter((relic) => canHeroEquipRelic(relic.id, heroKey))
  const relicButtons = eligibleRelics.map((relic) => buildRelicButton(ctrl, host, heroKey, relic))
  const relicRows: LayoutNode[] = []
  for (let start = 0; start < relicButtons.length; start += 3) {
    const slice = relicButtons.slice(start, start + 3)
    const children: LayoutNode[] = [...slice]
    while (children.length < 3) children.push(spacerNode(1))
    relicRows.push(
      row(
        {
          id: `arena-relic-row-${heroKey}-${start / 3}`,
          style: { grow: 1, gap: 4 }
        },
        children
      )
    )
  }

  const headerH = shortH ? 24 : 30
  const perkH = shortH ? 46 : 58
  return boxNode(
    {
      id: `arena-hero-col-${heroKey}`,
      style: { grow: 1 },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
          drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 3 })
      }
    },
    [
      column(
        {
          id: `arena-hero-inner-${heroKey}`,
          style: { padding: shortH ? [5, 6, 4, 6] : [7, 8, 6, 8], gap: shortH ? 3 : 5 }
        },
        [
          boxNode({
            id: `arena-hero-header-${heroKey}`,
            style: { height: headerH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                const cy = rect.y + rect.height / 2 + 0.5
                const ps = shortH ? 22 : 28
                drawPortraitTile(ctx, rect.x, rect.y + (rect.height - ps) / 2, ps, portrait, {
                  ring: COLOR.ally,
                  ringW: 2
                })
                const nameX = rect.x + ps + 7
                drawText(ctx, heroLabel, nameX, cy, {
                  size: shortH ? 12 : 13.5,
                  weight: 900,
                  color: COLOR.text,
                  display: true,
                  stroke: true,
                  strokeWidth: 2.2
                })
                const activePerkId = ctrl.progress.heroPerks[heroKey]
                const activePerk = activePerkId
                  ? branch.find((entry) => entry.id === activePerkId)
                  : undefined
                drawText(ctx, activePerk ? activePerk.name : 'No Perk', rect.x + rect.width, cy, {
                  size: 8.5,
                  weight: 800,
                  color: activePerk ? COLOR.accentHi : COLOR.faint,
                  align: 'right',
                  maxW: Math.max(30, rect.width - (nameX - rect.x) - 54),
                  display: true
                })
              }
            }
          }),
          boxNode({
            id: `arena-perk-label-${heroKey}`,
            style: { height: 11 },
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
          row(
            {
              id: `arena-perk-row-${heroKey}`,
              style: { height: perkH, gap: 4 }
            },
            branch.map((perk) => buildPerkButton(ctrl, host, heroKey, perk, perkH))
          ),
          boxNode({
            id: `arena-relic-label-${heroKey}`,
            style: { height: 11 },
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
        ]
      )
    ]
  )
}

const portraitHeroByCtrl = new WeakMap<ArenaCampaignControllerState, (typeof ARENA_CORE_HERO_KEYS)[number]>()

function buildPerksBody(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  portrait: boolean,
  shortH: boolean,
  portraits?: ArenaCampPortraits
): LayoutNode {
  if (portrait) {
    const selectedHero = portraitHeroByCtrl.get(ctrl) ?? 'aldric'
    const heroSelector = row(
      { id: 'arena-camp-hero-tabs', style: { height: 44, gap: 6 } },
      ARENA_CORE_HERO_KEYS.map((heroKey) => {
        const active = heroKey === selectedHero
        const label = HERO_LABELS[heroKey]
        return boxNode({
          id: `arena-camp-hero-tab-${heroKey}`,
          style: { grow: 1, height: 44 },
          widget: {
            type: 'button',
            label,
            selected: active,
            onPress: () => {
              portraitHeroByCtrl.set(ctrl, heroKey)
              host.onSound?.('tap')
              host.onChanged()
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawTab(ctx, rect, label, { ...st, selected: active })
          }
        })
      })
    )
    return column(
      { id: 'arena-camp-perks-body', style: { grow: 1, gap: 8 } },
      [heroSelector, buildHeroColumn(ctrl, host, selectedHero, false, portraits)]
    )
  }
  const heroColumns = ARENA_CORE_HERO_KEYS.map((heroKey) =>
    buildHeroColumn(ctrl, host, heroKey, shortH, portraits)
  )
  return row({ id: 'arena-camp-perks-body', style: { grow: 1, gap: shortH ? 6 : 8 } }, heroColumns)
}

function drawPackRevealItemCard(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  itemId: CampPackItemId,
  portraits?: ArenaCampPortraits
): void {
  const meta = getPackItemDisplayMeta(itemId)
  const heroPortrait =
    meta.ownerHeroKey && portraits ? portraits[HERO_PORTRAIT_KEYS[meta.ownerHeroKey]] : undefined

  drawRevealCard(ctx, rect, {
    rarity: meta.kind === 'relic' ? 'legendary' : meta.kind === 'perk' ? 'epic' : 'rare',
    kind: meta.kind === 'perk' ? 'hero' : meta.kind === 'relic' ? 'relic' : 'tactic',
    refId: itemId,
    name: meta.name,
    detail: meta.ownerLabel ? `${meta.ownerLabel} · ${meta.desc}` : meta.desc,
    value: 60,
    isNew: true,
    portrait: heroPortrait,
    equipAccent: meta.kindColor
  })

  // Render crisp emblem in art frame when drawRevealCard has no portrait/equip illustration
  if (meta.kind === 'card' || (meta.kind === 'perk' && !heroPortrait)) {
    const artH = Math.round(rect.height * 0.52)
    const cx = rect.x + rect.width / 2
    const cy = rect.y + 3.5 + artH * 0.48
    const radius = Math.min(24, Math.max(14, Math.floor(artH * 0.28)))
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = `${meta.kindColor}28`
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = meta.kindColor
    ctx.stroke()
    drawIcon(ctx, meta.icon, cx, cy, Math.round(radius * 1.05), '#ffffff')
    ctx.restore()
  }
}

function buildPackRevealModal(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  w: number,
  h: number,
  portraits?: ArenaCampPortraits
): LayoutNode | null {
  const activeReveal = activePackRevealByCtrl.get(ctrl)
  if (ctrl.campTab !== 'packs' || !activeReveal || !activeReveal.result.ok) return null
  const { packName, result } = activeReveal

  const dismiss = () => {
    activePackRevealByCtrl.delete(ctrl)
    host.onSound?.('tap')
    host.onChanged()
  }

  const modalW = Math.min(w - 28, 560)
  const compact = h < 440
  const cardH = compact ? 168 : 220
  const headline =
    result.items.length === 0 && result.packCompleted
      ? `${packName} Complete!`
      : `${packName} Unsealed!`
  const subline =
    result.packCompleted && result.goldRefunded > 0
      ? `Pack complete! Refunded +${result.goldRefunded}g`
      : result.packCompleted
        ? 'Pack complete — every item in this pack is now unlocked!'
        : result.goldRefunded > 0
          ? `Includes +${result.goldRefunded}g completion refund`
          : 'Unlocked and ready in your Deck or Perks & Relics tab.'

  const itemCards: LayoutNode[] =
    result.items.length > 0
      ? result.items.map((itemId, idx) =>
          boxNode({
            id: `arena-pack-reveal-item-${idx}`,
            style: { grow: 1, height: cardH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
                drawPackRevealItemCard(ctx, rect, itemId, portraits)
            }
          })
        )
      : [
          boxNode({
            id: 'arena-pack-reveal-refund',
            style: { grow: 1, height: compact ? 88 : 112 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawSurface(ctx, rect, {
                  r: RADIUS.md,
                  lipH: 3,
                  fill: '#234a3f',
                  fillBot: '#153029',
                  border: COLOR.good
                })
                const cx = rect.x + rect.width / 2
                const cy = rect.y + rect.height / 2
                drawIcon(ctx, 'coin', cx, cy - 14, 18, COLOR.accentHi)
                drawText(ctx, `+${result.goldRefunded}g Refunded`, cx, cy + 12, {
                  size: 14,
                  weight: 900,
                  color: COLOR.accentHi,
                  align: 'center',
                  display: true,
                  stroke: true,
                  strokeWidth: 2.2
                })
              }
            }
          })
        ]

  return overlay({ id: 'arena-pack-reveal-overlay', style: { anchor: 'fill' } }, [
    boxNode({
      id: 'arena-pack-reveal-scrim',
      style: { anchor: 'fill' },
      widget: {
        type: 'panel',
        scrim: true,
        blocksPointer: true
      }
    }),
    column(
      {
        id: 'arena-pack-reveal-modal',
        style: {
          anchor: 'center',
          width: modalW,
          padding: compact ? [12, 14] : [16, 18],
          gap: compact ? 8 : 12
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, COLOR.accent)
        }
      },
      [
        boxNode({
          id: 'arena-pack-reveal-head',
          style: { height: compact ? 22 : 28 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
              drawLabel(ctx, rect, headline, {
                size: compact ? 15 : 18,
                weight: 900,
                color: COLOR.accentHi,
                align: 'center',
                display: true
              })
          }
        }),
        row(
          {
            id: 'arena-pack-reveal-items',
            style: { height: result.items.length > 0 ? cardH : compact ? 88 : 112, gap: 10 }
          },
          itemCards
        ),
        boxNode({
          id: 'arena-pack-reveal-sub',
          style: { height: 18 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
              drawLabel(ctx, rect, subline, {
                size: 9.5,
                weight: 700,
                color: result.packCompleted ? COLOR.good : COLOR.muted,
                align: 'center',
                display: true
              })
          }
        }),
        boxNode({
          id: 'arena-pack-reveal-close',
          style: { height: 44 },
          widget: {
            type: 'button',
            label: 'Continue',
            primary: true,
            onPress: dismiss,
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
              drawButton(ctx, rect, 'Continue', st, {
                variant: 'primary',
                icon: 'check',
                size: 13
              })
          }
        })
      ]
    )
  ])
}

function buildSegmentedTabs(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  compact: boolean,
  isTouch: boolean
): LayoutNode {
  const packTotals = countTotalPackItems(ctrl.progress)
  const perkCount = ctrl.progress.unlockedPerks.length + ctrl.progress.unlockedRelics.length
  const totalPerksAndRelics = ARENA_HERO_PERK_LIST.length + ARENA_RELICS.length
  const tabBtnH = isTouch ? 44 : 34
  const trackPad = 3
  const trackH = tabBtnH + trackPad * 2

  const tabs: readonly {
    readonly id: 'packs' | 'deck' | 'perks'
    readonly label: string
    readonly icon: IconName
    readonly count: string
  }[] = [
    {
      id: 'packs',
      label: 'Packs',
      icon: 'sparkle',
      count: `${packTotals.owned}/${packTotals.total}`
    },
    {
      id: 'deck',
      label: 'Deck',
      icon: 'cards',
      count: `${ctrl.progress.deck.length}/${MAX_ARENA_DECK_SIZE}`
    },
    {
      id: 'perks',
      label: 'Perks & Relics',
      icon: 'users',
      count: `${perkCount}/${totalPerksAndRelics}`
    }
  ]

  const nodes = tabs.map((tab) => {
    const active = ctrl.campTab === tab.id
    return boxNode({
      id: `arena-camp-tab-${tab.id}`,
      style: { grow: 1, height: tabBtnH },
      widget: {
        type: 'button',
        label: tab.label,
        selected: active,
        onPress: () => {
          setCampTab(ctrl, tab.id, host)
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
          drawTab(ctx, rect, tab.label, { ...st, selected: active }, {
            icon: tab.icon,
            count: compact ? undefined : tab.count
          })
      }
    })
  })

  return row(
    {
      id: 'arena-camp-tabs',
      style: { height: trackH, padding: trackPad, gap: 4 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect)
      }
    },
    nodes
  )
}

export function buildArenaCampTree(
  ctrl: ArenaCampaignControllerState,
  host: ArenaCampaignHost,
  vp: ViewportProfile,
  w: number,
  h: number,
  portraits?: ArenaCampPortraits
): LayoutNode {
  const shortH = vp.isLandscapePhone || h < 480
  const portrait = vp.isPortraitPhone || (!shortH && w < 720)
  const isTouch = vp.isPhone || vp.isTouchPrimary || shortH || portrait
  const safe = vp.safeArea
  const safeHoriz = safe.left + safe.right
  const safeVert = safe.top + safe.bottom

  const sheetW = shortH
    ? Math.max(0, w - safeHoriz)
    : portrait
      ? Math.max(0, w - Math.max(12, safeHoriz + 8))
      : Math.min(w - Math.max(24, safeHoriz + 8), 1080)

  // Desktop: anchor bottom sheet to leave the upper ~48% OPEN for the live 3D campfire + 3 heroes!
  // Landscape phone (844x390): compact full-height layout with >= 44px touch targets.
  const topBarH = 44
  const topInsetY = shortH ? safe.top : Math.max(10, safe.top)
  const bottomInsetY = shortH ? safe.bottom : Math.max(12, safe.bottom)
  const sheetH = shortH
    ? Math.max(200, h - safeVert - topBarH - 4)
    : portrait
      ? Math.min(h - topBarH - safeVert - 48, 560)
      : Math.min(Math.max(326, Math.round(h * 0.49)), 380)

  const headerBar = row(
    {
      id: 'arena-camp-header',
      style: {
        anchor: 'top',
        width: sheetW,
        height: topBarH,
        inset: [shortH ? safe.left : 12, topInsetY],
        gap: 8,
        align: 'center'
      }
    },
    [
      boxNode({
        id: 'arena-camp-back',
        style: { width: shortH ? 82 : 92, height: topBarH },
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
              variant: 'secondary',
              icon: 'chevron-left',
              size: 12
            })
        }
      }),
      boxNode({
        id: 'arena-camp-title',
        style: { grow: 1, height: topBarH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawVanguardCampTitle(ctx, rect, shortH || portrait)
        }
      }),
      boxNode({
        id: 'arena-camp-gold',
        style: { width: shortH ? 96 : 112, height: topBarH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) =>
            drawGoldPill(ctx, rect, ctrl.progress.gold)
        }
      })
    ]
  )

  const tabs = buildSegmentedTabs(ctrl, host, portrait, isTouch)

  let body: LayoutNode
  if (ctrl.campTab === 'packs') body = buildPacksBody(ctrl, host, portrait, shortH)
  else if (ctrl.campTab === 'deck') body = buildDeckBody(ctrl, host, vp, portrait, shortH)
  else body = buildPerksBody(ctrl, host, portrait, shortH, portraits)

  const bottomSheet = column(
    {
      id: 'arena-camp-sheet',
      transition: { preset: 'slideUp', spring: 'sheet', distance: 24 },
      style: {
        anchor: 'bottom',
        width: sheetW,
        height: sheetH,
        inset: [shortH ? safe.left : 12, bottomInsetY],
        padding: shortH ? [6, 8, 6, 8] : [12, 14, 12, 14],
        gap: shortH ? 4 : 10
      },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
      }
    },
    [tabs, body]
  )

  const layers: LayoutNode[] = [
    boxNode({
      id: 'arena-camp-top-fade',
      style: { anchor: 'top', width: w, height: shortH ? 58 : 84 },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTopFade(ctx, rect, 0.58)
      }
    }),
    headerBar
  ]

  if (ctrl.toastText.length > 0 && (!shortH || ctrl.campTab !== 'packs')) {
    layers.push(
      boxNode({
        id: 'arena-camp-toast',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
        style: shortH
          ? {
              anchor: 'top',
              width: Math.min(w - 180, 420),
              height: 30,
              inset: [0, 8]
            }
          : {
              anchor: 'bottom',
              width: Math.min(sheetW - 24, 520),
              height: 32,
              inset: [12, sheetH + bottomInsetY + 12]
            },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToast(ctx, rect, ctrl.toastText)
        }
      })
    )
  }

  layers.push(bottomSheet)

  const revealModal = buildPackRevealModal(ctrl, host, w, h, portraits)
  if (revealModal) layers.push(revealModal)

  return overlay({ id: 'arena-camp-root', style: { anchor: 'fill' } }, layers)
}
