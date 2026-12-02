import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import type { EquipmentStatDiff } from '../armory-diff.ts'
import { DIFFICULTY_META, EQUIPMENT_BY_ID, PACK_LIST, RARITY_ORDER, TACTIC_BY_ID } from '../data.ts'
import { MAX_EQUIP_UPGRADE, MAX_TACTIC_DECK, MIN_TACTIC_DECK, autoBuildTacticDeck, buyPack, canBuyPack, canCraftEquipment, canCraftHero, computeDeckValue, computeTacticDeckCurve, craftEquipment, craftHero, findEquipOwner, getActiveTacticDeckUids, getCraftableEquipment, getCraftableHeroes, getEquipCraftCost, getEquipFamily, getHeroByUid, getHeroCraftCost, getHeroEquipFamily, getPackPityStatus, hasMaxedHero, isStageUnlocked, toggleTacticInDeck, upgradeEquipWithDuplicate, upgradeEquipWithGold } from '../simulation.ts'
import type { EquipUpgradePreview } from '../simulation.ts'
import type { OwnedHeroCard } from '../types.ts'
import { drawArmoryStatDiffPanel, drawArmoryTemperBar, drawBoosterPack, drawButton, drawCampHeader, drawChapterPicker, drawEmptyNote, drawForgeBalanceBanner, drawForgeRecipeCard, drawLabel, drawPanel, drawPityBanner, drawRevealCard, drawSegmentTrack, drawSheet, drawTab, drawTacticDeckCard, drawTacticDeckHeader, drawToast, drawTopFade, COLOR, RADIUS, nestedRadius, drawFanfare } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import { areSecondaryCurrenciesVisible, getUnlockedCampTabs, isBulkSalvageUnlocked, isCodexUnlocked, isGearTemperingUnlocked, isSquadBondsUnlocked } from '../progression-unlocks.ts'
import type { CampTabId } from '../progression-unlocks.ts'
import { checkDiscoveryTipForCamp, getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import { toCampTabId, fromCampTabId, FORGE_CATEGORIES, getViewportProfile, saveNow, showToast, setCampTab, clearArmoryHover, openCodex, openWorldMap, openStory } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'
import { startPackCeremony, dismissFanfare } from '../app/ceremonies.ts'
import { getSelectedStage } from '../app/world-map-controller.ts'
import { buildPackCeremonyOverlay } from './result.ts'
import { buildScreenDiscoveryTipNode } from './overlays.ts'
import { buildCampSquadOrArmoryBody } from './camp-squad-armory.ts'

export type ScreenSession = CrownshardSession

  // =========================================================================
  // VANGUARD CAMP (BOTTOM GLASS SHEET KEEPING THE 3D DIORAMA OPEN ABOVE!)
  // =========================================================================

  export function buildCampTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const camp = s.state.campaign
    const shortH = vp.isLandscapePhone || h < 480
    const mobile = vp.isPortraitPhone || (!shortH && w < 720)
    const isPhone = vp.isPhone || mobile || shortH
    const wide = w >= 980 && !shortH
    const deckValue = computeDeckValue(camp)

    // P2: Progressive Camp Disclosure
    const unlockedCampTabIds = getUnlockedCampTabs(camp)
    const effectiveUnlockedTabs: readonly CampTabId[] = unlockedCampTabIds.length > 0 ? unlockedCampTabIds : ['squad']
    if (!effectiveUnlockedTabs.includes(toCampTabId(s.campTab))) {
      s.campTab = fromCampTabId(effectiveUnlockedTabs[0] ?? 'squad')
    }
    const bondsUnlocked = isSquadBondsUnlocked(camp)
    const temperingUnlocked = isGearTemperingUnlocked(camp)
    const bulkSalvageUnlocked = isBulkSalvageUnlocked(camp)
    const showSecondaryCurrencies = areSecondaryCurrenciesVisible(camp)
    const codexUnlocked = isCodexUnlocked(camp)

    const safeHoriz = vp.safeArea.left + vp.safeArea.right
    const sheetW = Math.min(w - Math.max(isPhone ? 12 : 24, safeHoriz + 8), 1120)
    // Keep upper ~48% of viewport open on desktop so the live 3D campfire + squad shine!
    // On phone, allow collapsing the sheet down to the tab bar to inspect the 3D squad!
    const squadSelHero: OwnedHeroCard | undefined =
      s.campTab === 'squad' ? (getHeroByUid(camp, camp.selectedCampHeroUid) ?? camp.heroes[0]) : undefined
    const has3StarSquadHero = Boolean(squadSelHero && squadSelHero.stars >= 3)
    const collapsed = isPhone && s.mobileCampCollapsed
    let sheetH = collapsed
      ? 62
      : mobile
        ? (has3StarSquadHero ? Math.min(h - 112, 576) : Math.min(h - 118, 496))
        : shortH
          ? Math.min(h - 56, 326)
          : wide
            ? Math.min(Math.max(326, Math.round(h * 0.49)), 376)
            : (has3StarSquadHero ? Math.min(h - 90, Math.max(368, Math.round(h * 0.52))) : Math.min(Math.max(326, Math.round(h * 0.49)), 376))

    let bodyNode: LayoutNode
    let activeArmoryDiff: EquipmentStatDiff | null = null
    let activeArmoryUpgradePreview: EquipUpgradePreview | null = null
    let armorySelectedHero: OwnedHeroCard | undefined
    let confirmInspectedArmoryEquip: (() => void) | null = null
    if (s.campTab !== 'armory') {
      s.armoryEquipIdByWidget.clear()
    }

    const squadOrArmory = buildCampSquadOrArmoryBody({ s, camp, shortH, mobile, isPhone, wide, w, has3StarSquadHero, bondsUnlocked, temperingUnlocked, bulkSalvageUnlocked })
    armorySelectedHero = squadOrArmory.armorySelectedHero
    activeArmoryDiff = squadOrArmory.activeArmoryDiff
    activeArmoryUpgradePreview = squadOrArmory.activeArmoryUpgradePreview
    confirmInspectedArmoryEquip = squadOrArmory.confirmInspectedArmoryEquip
    if (squadOrArmory.bodyNode) {
      bodyNode = squadOrArmory.bodyNode
    } else if (s.campTab === 'deck') {
      // Curated Tactic Deck Builder (6..12 active battle cards)
      const activeUids = getActiveTacticDeckUids(camp)
      const activeSet = new Set<string>(activeUids)
      const curve = computeTacticDeckCurve(camp)
      const sortedTactics = camp.tactics.slice().sort((a, b) => {
        const aIn = activeSet.has(a.uid) ? 0 : 1
        const bIn = activeSet.has(b.uid) ? 0 : 1
        if (aIn !== bIn) return aIn - bIn
        const sa = TACTIC_BY_ID[a.tacticId]
        const sb = TACTIC_BY_ID[b.tacticId]
        const ra = sa ? RARITY_ORDER.indexOf(sa.rarity) : 0
        const rb = sb ? RARITY_ORDER.indexOf(sb.rarity) : 0
        if (rb !== ra) return rb - ra
        const ca = sa?.cost ?? 1
        const cb = sb?.cost ?? 1
        if (ca !== cb) return ca - cb
        return a.tacticId.localeCompare(b.tacticId)
      })
      const cols = mobile ? 1 : 2
      const rowsPerPage = mobile ? 4 : shortH ? 2 : 3
      const perPage = cols * rowsPerPage
      const maxPage = Math.max(0, Math.ceil(sortedTactics.length / perPage) - 1)
      s.deckPage = Math.min(s.deckPage, maxPage)
      const shown = sortedTactics.slice(s.deckPage * perPage, s.deckPage * perPage + perPage)
      const cardH = shortH ? 46 : 52

      const deckRows: LayoutNode[] = []
      for (let i = 0; i < shown.length; i += cols) {
        const slice = shown.slice(i, i + cols)
        const cards: LayoutNode[] = slice.map((item, j) => {
          const spec = TACTIC_BY_ID[item.tacticId]
          const inDeck = activeSet.has(item.uid)
          return boxNode({
            id: `deck-card-${i + j}`,
            style: { grow: 1, height: cardH },
            widget: {
              type: 'button',
              label: spec ? `${spec.name} (${inDeck ? 'In Deck' : 'Bench'})` : item.tacticId,
              selected: inDeck,
              onPress: () => {
                s.audio.unlock()
                if (toggleTacticInDeck(s.state, item.uid)) {
                  saveNow(s)
                  const nowIn = getActiveTacticDeckUids(camp).includes(item.uid)
                  showToast(s, `${nowIn ? 'Added' : 'Benched'} ${spec?.name ?? 'tactic'} (${getActiveTacticDeckUids(camp).length}/${MAX_TACTIC_DECK}).`)
                  s.uiDirty = true
                } else if (inDeck) {
                  showToast(s, `Deck needs at least ${Math.min(MIN_TACTIC_DECK, camp.tactics.length)} tactic cards.`)
                } else {
                  showToast(s, `Battle deck is full (${MAX_TACTIC_DECK}/${MAX_TACTIC_DECK}). Bench a card first.`)
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
                if (spec) drawTacticDeckCard(ctx, rect, { spec, inDeck }, st)
              }
            }
          })
        })
        while (cards.length < cols) cards.push(spacerNode(1))
        deckRows.push(row({ id: `deck-row-${i}`, style: { height: cardH, gap: 8 } }, cards))
      }

      if (deckRows.length === 0) {
        deckRows.push(boxNode({
          id: 'deck-empty', style: { height: 76 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, 'No tactic cards owned yet. Open Card Decks to collect tactics.')
          }
        }))
      }

      bodyNode = column({ id: 'camp-deck-body', style: { grow: 1, gap: 8 } }, [
        row({ id: 'deck-top-bar', style: { height: 34, gap: 8, align: 'center' } }, [
          boxNode({
            id: 'deck-header', style: { grow: 1, height: 34 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTacticDeckHeader(ctx, rect, curve, camp.tactics.length)
            }
          }),
          boxNode({
            id: 'cs-deck-autobuild', style: { width: mobile ? 104 : 122, height: 34 },
            widget: {
              type: 'button',
              label: 'Auto-Build',
              disabled: camp.tactics.length === 0,
              onPress: () => {
                s.audio.unlock()
                const built = autoBuildTacticDeck(s.state)
                saveNow(s)
                showToast(s, `Auto-built balanced ${built.length}-card Tactic Deck!`)
                s.uiDirty = true
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Auto-Build', st, { variant: 'success', icon: 'sparkle', size: 11 }
              )
            }
          })
        ]),
        ...deckRows,
        spacerNode(1),
        row({ id: 'deck-pager', hidden: maxPage === 0, style: { height: 28, gap: 8, align: 'center' } }, [
          boxNode({
            id: 'deck-prev', style: { width: 88, height: 28 },
            widget: {
              type: 'button', label: 'Prev', disabled: s.deckPage <= 0,
              onPress: () => { s.deckPage--; s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Prev', st, { variant: 'secondary', size: 11 })
            }
          }),
          boxNode({
            id: 'deck-pg', style: { width: 58, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, `${s.deckPage + 1} / ${maxPage + 1}`, { size: 11, color: COLOR.muted, align: 'center' })
            }
          }),
          boxNode({
            id: 'deck-next', style: { width: 88, height: 28 },
            widget: {
              type: 'button', label: 'Next', disabled: s.deckPage >= maxPage,
              onPress: () => { s.deckPage++; s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Next', st, { variant: 'secondary', size: 11 })
            }
          }),
          spacerNode(1),
          boxNode({
            id: 'deck-hint', style: { width: mobile ? 140 : 240, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                ctx,
                rect,
                uiCopy(vp.isTouchPrimary, 'Click cards to toggle In Deck / Bench (8–12 ideal)', 'Tap cards to toggle In Deck / Bench (8–12 ideal)'),
                { size: 10.5, color: COLOR.muted, align: 'right' }
              )
            }
          })
        ])
      ])
    } else if (s.campTab === 'forge') {
      // Armory Forge: craft targeted Heroes (Hero Shards) & Weapons / Armor / Relics (Arcane Dust)
      const cols = mobile ? 1 : 2
      const rowsPerPage = mobile ? 4 : shortH ? 2 : 3
      const perPage = cols * rowsPerPage
      const cardH = shortH ? 46 : 52

      const isHeroes = s.forgeCategory === 'heroes'
      const heroRecipes = isHeroes ? getCraftableHeroes() : []
      const equipRecipes = s.forgeCategory === 'heroes' ? [] : getCraftableEquipment(s.forgeCategory)
      const totalItems = isHeroes ? heroRecipes.length : equipRecipes.length
      const maxPage = Math.max(0, Math.ceil(totalItems / perPage) - 1)
      s.forgePage = Math.min(s.forgePage, maxPage)

      const recipeRows: LayoutNode[] = []
      if (isHeroes) {
        const shown = heroRecipes.slice(s.forgePage * perPage, s.forgePage * perPage + perPage)
        for (let i = 0; i < shown.length; i += cols) {
          const slice = shown.slice(i, i + cols)
          const cards: LayoutNode[] = slice.map((spec, j) => {
            const cost = getHeroCraftCost(spec.id)
            const affordable = canCraftHero(camp, spec.id)
            const ownedCount = camp.heroes.filter(h => h.heroId === spec.id).length
            const maxed = hasMaxedHero(camp, spec.id)
            return row({ id: `forge-h-row-${i + j}`, style: { grow: 1, gap: 6 } }, [
              boxNode({
                id: `forge-h-card-${i + j}`, style: { grow: 1, height: cardH },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawForgeRecipeCard(ctx, rect, {
                    kind: 'hero',
                    rarity: spec.rarity,
                    name: `${spec.name} (${spec.title})`,
                    subtitle: `HP ${spec.maxHp} · ATK ${spec.atk} · DEF ${spec.def} · SPD ${spec.speed}`,
                    refId: spec.id,
                    portrait: s.portraits[spec.id],
                    ownedCount,
                    maxed,
                    cost,
                    currency: 'shards',
                    affordable,
                    equipFamily: getHeroEquipFamily(spec.id)
                  })
                }
              }),
              boxNode({
                id: `cs-forge-hero-${spec.id}`, style: { width: 88, height: cardH },
                widget: {
                  type: 'button',
                  label: `Craft ${spec.name} (${cost} Shards)`,
                  disabled: !affordable,
                  onPress: () => {
                    s.audio.unlock()
                    const crafted = craftHero(s.state, spec.id)
                    if (crafted) {
                      saveNow(s)
                      showToast(s, `Forged ${spec.name} (${spec.title}) for ${cost} Hero Shards!`)
                      s.uiDirty = true
                    }
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Craft', st, {
                      variant: affordable ? 'primary' : 'secondary',
                      icon: 'gem',
                      sub: `${cost} Shards`,
                      size: 11
                    }
                  )
                }
              })
            ])
          })
          while (cards.length < cols) cards.push(spacerNode(1))
          recipeRows.push(row({ id: `forge-row-${i}`, style: { height: cardH, gap: 8 } }, cards))
        }
      } else {
        const shown = equipRecipes.slice(s.forgePage * perPage, s.forgePage * perPage + perPage)
        for (let i = 0; i < shown.length; i += cols) {
          const slice = shown.slice(i, i + cols)
          const cards: LayoutNode[] = slice.map((spec, j) => {
            const cost = getEquipCraftCost(spec.id)
            const affordable = canCraftEquipment(camp, spec.id)
            const ownedCount = camp.equipment.filter(e => e.equipId === spec.id).length
            return row({ id: `forge-e-row-${i + j}`, style: { grow: 1, gap: 6 } }, [
              boxNode({
                id: `forge-e-card-${i + j}`, style: { grow: 1, height: cardH },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawForgeRecipeCard(ctx, rect, {
                    kind: spec.slot,
                    rarity: spec.rarity,
                    name: spec.name,
                    subtitle: spec.desc,
                    refId: spec.id,
                    accentHex: spec.accentHex,
                    ownedCount,
                    cost,
                    currency: 'dust',
                    affordable,
                    equipFamily: getEquipFamily(spec.id)
                  })
                }
              }),
              boxNode({
                id: `cs-forge-equip-${spec.id}`, style: { width: 88, height: cardH },
                widget: {
                  type: 'button',
                  label: `Craft ${spec.name} (${cost} Dust)`,
                  disabled: !affordable,
                  onPress: () => {
                    s.audio.unlock()
                    const crafted = craftEquipment(s.state, spec.id)
                    if (crafted) {
                      saveNow(s)
                      showToast(s, `Forged ${spec.name} for ${cost} Arcane Dust!`)
                      s.uiDirty = true
                    }
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Craft', st, {
                      variant: affordable ? 'primary' : 'secondary',
                      icon: 'sparkle',
                      sub: `${cost} Dust`,
                      size: 11
                    }
                  )
                }
              })
            ])
          })
          while (cards.length < cols) cards.push(spacerNode(1))
          recipeRows.push(row({ id: `forge-row-${i}`, style: { height: cardH, gap: 8 } }, cards))
        }
      }

      const forgeBalanceNode = boxNode({
        id: 'forge-balances',
        style: mobile ? { height: 34 } : { grow: 1.15, height: 34 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawForgeBalanceBanner(ctx, rect, camp.dust, camp.shards, mobile)
        }
      })

      const forgeCatStrip = row({
        id: 'forge-cats',
        style: mobile ? { height: 34, padding: 3, gap: 4 } : { grow: 1, height: 34, padding: 3, gap: 4 },
        widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect) }
      }, FORGE_CATEGORIES.map(cat => {
        const label = cat === 'heroes' ? 'Heroes' : cat === 'weapon' ? 'Weapons' : cat === 'armor' ? 'Armor' : 'Relics'
        return boxNode({
          id: `forge-cat-${cat}`, style: { grow: 1, height: 28 },
          widget: {
            type: 'button',
            label,
            selected: s.forgeCategory === cat,
            onPress: () => { s.forgeCategory = cat; s.forgePage = 0; s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, label, st)
          }
        })
      }))

      bodyNode = column({ id: 'camp-forge-body', style: { grow: 1, gap: 8 } }, [
        ...(mobile
          ? [forgeBalanceNode, forgeCatStrip]
          : [row({ id: 'forge-top-controls', style: { height: 34, gap: 8, align: 'center' } }, [forgeBalanceNode, forgeCatStrip])]),
        ...recipeRows,
        spacerNode(1),
        row({ id: 'forge-pager', hidden: maxPage === 0, style: { height: 28, gap: mobile ? 6 : 8, align: 'center' } }, [
          boxNode({
            id: 'forge-prev', style: { width: mobile ? 66 : 88, height: 28 },
            widget: {
              type: 'button', label: 'Prev', disabled: s.forgePage <= 0,
              onPress: () => { s.forgePage--; s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Prev', st, { variant: 'secondary', size: 11 })
            }
          }),
          boxNode({
            id: 'forge-pg', style: { width: mobile ? 44 : 58, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, `${s.forgePage + 1} / ${maxPage + 1}`, { size: 11, color: COLOR.muted, align: 'center' })
            }
          }),
          boxNode({
            id: 'forge-next', style: { width: mobile ? 66 : 88, height: 28 },
            widget: {
              type: 'button', label: 'Next', disabled: s.forgePage >= maxPage,
              onPress: () => { s.forgePage++; s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Next', st, { variant: 'secondary', size: 11 })
            }
          }),
          ...(mobile ? [] : [spacerNode(1)]),
          boxNode({
            id: 'forge-count', style: mobile ? { grow: 1, height: 28 } : { width: 150, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                ctx,
                rect,
                mobile
                  ? `${totalItems} · ${isHeroes ? `${camp.shards}S` : `${camp.dust}D`}`
                  : `${totalItems} recipes · ${isHeroes ? `${camp.shards} Shards` : `${camp.dust} Dust`}`,
                { size: 11, color: COLOR.muted, align: 'right' }
              )
            }
          })
        ])
      ])
    } else {
      // Booster Card Decks, Pity Counter & Pack Reveal
      const hasReveal = camp.lastPackReveal.length > 0 && !s.packAnim
      const pity = getPackPityStatus(camp)
      const pityH = hasReveal ? (shortH ? 32 : 38) : (shortH ? 36 : 42)
      const packH = hasReveal ? (shortH ? 48 : 56) : (shortH ? 116 : mobile ? 136 : 158)
      const packCards: LayoutNode[] = PACK_LIST.map(pack => {
        const affordable = canBuyPack(camp, pack.id)
        return boxNode({
          id: `cs-buy-${pack.id}`,
          style: { grow: 1, height: packH },
          widget: {
            type: 'button',
            label: `${pack.name} (${pack.cost}g)`,
            disabled: !affordable,
            onPress: () => {
              s.audio.unlock()
              const pulled = buyPack(s.state, pack.id)
              if (pulled) {
                saveNow(s)
                startPackCeremony(s, pack.id, pulled)
                const totalShards = pulled.reduce((acc, c) => acc + (c.convertedShards ?? 0), 0)
                const shardMsg = totalShards > 0 ? ` (+${totalShards} excess Shards)` : ''
                showToast(s, `Opened ${pack.name} - ${pulled.length} cards unsealed${shardMsg}.`)
                s.uiDirty = true
              }
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawBoosterPack(ctx, rect, pack, st, camp.gold)
          }
        })
      })

      const pityBannerNode = boxNode({
        id: 'cs-pity-banner',
        style: { height: pityH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPityBanner(ctx, rect, pity, mobile)
        }
      })

      const revealH = shortH ? 124 : mobile ? 156 : 152
      const revealSection: LayoutNode[] = hasReveal
        ? [
            row({ id: 'rev-row', style: { height: revealH, gap: 10 } }, camp.lastPackReveal.map((card, idx) => {
              const cardPortrait = card.kind === 'hero' ? s.portraits[card.refId] : undefined
              const tacticSpec = card.kind === 'tactic' ? TACTIC_BY_ID[card.refId] : undefined
              const equipSpec = (card.kind === 'weapon' || card.kind === 'armor' || card.kind === 'relic')
                ? EQUIPMENT_BY_ID[card.refId]
                : undefined
              return boxNode({
                id: `rev-card-${idx}`,
                style: { grow: 1, height: revealH },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRevealCard(ctx, rect, {
                    rarity: card.rarity,
                    kind: card.kind,
                    refId: card.refId,
                    name: card.name,
                    detail: card.detail,
                    value: card.value,
                    isNew: card.isNew,
                    stars: card.stars,
                    convertedShards: card.convertedShards,
                    pityTriggered: card.pityTriggered,
                    portrait: cardPortrait,
                    tacticSpec,
                    equipAccent: equipSpec?.accentHex
                  })
                }
              })
            }))
          ]
        : [
            boxNode({
              id: 'dk-odds', style: { height: 20 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                  ctx,
                  rect,
                  `Duplicate Protection active · Unowned Rare+ prioritized · 4★ maxed dupes → Hero Shards · Packs: ${camp.packsOpened}`,
                  { size: 10, color: COLOR.muted, align: 'center' }
                )
              }
            })
          ]

      bodyNode = column({ id: 'camp-decks-body', style: { grow: 1, gap: 8 } }, [
        pityBannerNode,
        row({ id: 'dk-packs', style: { height: packH, gap: 10 } }, packCards),
        ...revealSection
      ])
    }

    const selectedStage = getSelectedStage(s)
    const battleLabel = s.pendingEndless > 0
      ? `Endless Wave ${s.pendingEndless}`
      : selectedStage.title
    const chapterSub = s.pendingEndless > 0 ? 'Arena' : `Diff ${DIFFICULTY_META[selectedStage.difficulty].short} · ${selectedStage.subtitle}`
    const packOverlayNodes: LayoutNode[] = s.packAnim ? [buildPackCeremonyOverlay(s, w, h, s.packAnim)] : []
    const activeFanfare = s.fanfare
    if (activeFanfare) {
      packOverlayNodes.push(boxNode({
        id: 'cs-fanfare',
        style: { anchor: 'fill' },
        widget: {
          type: 'button',
          label: 'Continue',
          onPress: () => dismissFanfare(s),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawFanfare(ctx, rect, activeFanfare)
        }
      }))
    }

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      // Subtle top fade for crisp readability over the 3D sky
      boxNode({
        id: 'camp-top-fade',
        style: { anchor: 'top', width: w, height: 84 },
        widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTopFade(ctx, rect, 0.58) }
      }),

      // Floating Top Bar (leaves the center 3D campfire diorama wide open!)
      row({
        id: 'camp-top',
        style: { anchor: 'top', width: sheetW, height: shortH ? 38 : 48, inset: shortH ? [6, 6] : [12, 10], gap: 8, align: 'center', respectSafeArea: true }
      }, [
        boxNode({
          id: 'cp-title',
          style: { grow: 1, height: shortH ? 36 : 42 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawCampHeader(
              ctx,
              rect,
              camp.gold,
              deckValue,
              isPhone,
              showSecondaryCurrencies ? { dust: camp.dust, shards: camp.shards } : undefined
            )
          }
        }),
        ...(codexUnlocked ? [boxNode({
          id: 'cs-camp-codex',
          style: { width: vp.isPortraitPhone ? 76 : isPhone ? 90 : mobile ? 92 : 108, height: shortH ? 34 : 38 },
          widget: {
            type: 'button',
            label: 'Codex',
            onPress: () => { s.audio.unlock(); openCodex(s) },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, 'Codex', st, { variant: 'secondary', icon: 'scroll', trailing: !vp.showKeycaps || isPhone ? undefined : 'C', size: isPhone ? 11.5 : 12.5 }
            )
          }
        })] : []),
        // World Map + Quick Deploy bar
        ...(() => {
          const chapterBarH = shortH ? 38 : 42
          const chapterBarPadV = shortH ? 3 : 4
          const chapterBarPadH = shortH ? 4 : 5
          const chapterBtnH = chapterBarH - chapterBarPadV * 2
          const chapterBarGap = isPhone ? 4 : 6
          const showChapterLabel = !isPhone
          const campBattleBtnW = vp.isPortraitPhone ? 68 : isPhone ? 112 : mobile ? 94 : 118
          const campFightBtnW = vp.isPortraitPhone ? 70 : isPhone ? 78 : mobile ? 76 : 84
          const chapterBarW = showChapterLabel
            ? 344
            : campBattleBtnW + campFightBtnW + chapterBarGap + chapterBarPadH * 2
          const chapterBtnR = nestedRadius(RADIUS.lg, chapterBarPadH)
          return [row({
            id: 'cp-chapter-bar',
            style: { width: chapterBarW, height: chapterBarH, padding: [chapterBarPadV, chapterBarPadH], gap: chapterBarGap, align: 'center' },
            widget: {
              type: 'panel',
              blocksPointer: true,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.lg })
            }
          }, [
            ...(showChapterLabel ? [boxNode({
              id: 'cp-ch-label', style: { grow: 1, height: chapterBtnH },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawChapterPicker(ctx, rect, battleLabel, chapterSub)
              }
            })] : []),
            boxNode({
              id: 'cs-camp-battle', style: { width: campBattleBtnW, height: chapterBtnH },
              widget: {
                type: 'button',
                label: 'World Map',
                primary: true,
                onPress: () => { s.audio.unlock(); openWorldMap(s) },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, vp.isPortraitPhone || mobile ? 'Map' : 'World Map', st, { variant: 'primary', icon: 'map', r: chapterBtnR, size: isPhone ? 11.5 : 13 }
                )
              }
            }),
            boxNode({
              id: 'cs-camp-quick-fight', style: { width: campFightBtnW, height: chapterBtnH },
              widget: {
                type: 'button',
                label: 'Fight',
                disabled: !isStageUnlocked(camp, selectedStage),
                onPress: () => {
                  s.audio.unlock()
                  openStory(s, selectedStage.index, s.pendingEndless)
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Fight', st, { variant: 'success', icon: 'sword', r: chapterBtnR, size: isPhone ? 11.5 : 12.5 }
                )
              }
            })
          ])]
        })()
      ]),

      // Floating Armory Live Stat-Diff & Temper / Reforge Dock above the bottom sheet
      ...(() => {
        const diff = activeArmoryDiff
        const upPreview = activeArmoryUpgradePreview
        if (s.campTab !== 'armory' || !diff || collapsed || s.packAnim) return []
        const hasSetDelta = diff.compatible && (diff.activatedSets.length > 0 || diff.deactivatedSets.length > 0)
        const diffH = (shortH ? 42 : mobile ? 72 : 60) + (hasSetDelta ? (shortH ? 14 : 18) : 0)
        const temperGap = shortH ? 3 : 4
        const temperBtnH = shortH ? 26 : mobile ? 32 : 34
        const temperBlockH = upPreview ? (mobile ? 22 + 4 + temperBtnH : temperBtnH) : 0
        const totalDockH = diffH + (upPreview ? temperGap + temperBlockH : 0)
        if (mobile) {
          sheetH = Math.min(sheetH, Math.max(240, h - 78 - totalDockH - 16))
        } else if (shortH) {
          // Keep landscape phone (844x390) inventory sheet readable while docking diff/temper cleanly above it
          sheetH = Math.min(sheetH, Math.max(204, h - 58 - totalDockH))
        }
        const dockW = Math.min(sheetW, mobile ? sheetW : 820)
        const showTouchConfirm = Boolean(
          s.inspectedArmoryEquipUid && diff.compatible && !diff.isAlreadyEquipped && armorySelectedHero && confirmInspectedArmoryEquip
        )
        const confirmAction = confirmInspectedArmoryEquip
        const confirmLabel = diff.currentOwnerName ? 'Swap' : 'Equip'
        const dockInsetBottom = sheetH + (isPhone ? 10 : 16)

        const topRowNode: LayoutNode = showTouchConfirm && confirmAction
          ? row({ id: 'arm-diff-top', style: { height: diffH, gap: 6, align: 'stretch' } }, [
              boxNode({
                id: 'arm-diff-panel',
                style: { grow: 1, height: diffH },
                widget: {
                  type: 'panel',
                  blocksPointer: true,
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawArmoryStatDiffPanel(ctx, rect, diff)
                }
              }),
              column({ id: 'arm-diff-actions', style: { width: mobile ? 76 : 92, height: diffH, gap: shortH ? 2 : 4 } }, [
                boxNode({
                  id: 'arm-confirm-equip',
                  style: { grow: 1 },
                  widget: {
                    type: 'button',
                    label: confirmLabel,
                    primary: true,
                    onPress: () => confirmAction(),
                    draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                      ctx, rect, confirmLabel, st, { variant: 'success', icon: 'check', size: 11.5 }
                    )
                  }
                }),
                boxNode({
                  id: 'arm-dismiss-diff',
                  style: { height: 22 },
                  widget: {
                    type: 'button',
                    label: 'Cancel',
                    onPress: () => { clearArmoryHover(s, true); s.uiDirty = true },
                    draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                      ctx, rect, 'Cancel', st, { variant: 'secondary', size: 9.5 }
                    )
                  }
                })
              ])
            ])
          : boxNode({
              id: 'arm-diff-panel',
              style: { height: diffH },
              widget: {
                type: 'panel',
                blocksPointer: Boolean(upPreview),
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawArmoryStatDiffPanel(ctx, rect, diff)
              }
            })

        if (!upPreview) {
          return [
            column({
              id: 'arm-diff-dock',
              transition: { preset: 'slideUp', spring: 'snappy', distance: 18 },
              style: { anchor: 'bottom', width: dockW, height: totalDockH, inset: [isPhone ? 6 : 12, dockInsetBottom], gap: 0, respectSafeArea: true }
            }, [topRowNode])
          ]
        }

        const runTemperFeedback = (resName: string, methodLabel: string, goldSpent: number) => {
          s.inspectedArmoryEquipUid = upPreview.equipUid
          const eqOwner = findEquipOwner(s.state.campaign, upPreview.equipUid) ?? armorySelectedHero
          if (eqOwner) {
            s.scene.triggerCampEquipFlourish(eqOwner.uid, upPreview.spec.slot, COLOR.accent)
          }
          saveNow(s)
          showToast(s, `Tempered ${resName} (${methodLabel} -${goldSpent}g)!`)
        }

        const showFuseBtn = !upPreview.isMaxLevel && upPreview.eligibleDuplicateCount > 0
        const fuseShortText = mobile
          ? `Fuse +1 · ${upPreview.fuseGoldCost}g (${upPreview.eligibleDuplicateCount})`
          : shortH
            ? `Fuse +1 (${upPreview.fuseGoldCost}g · ${upPreview.eligibleDuplicateCount})`
            : `Fuse Dupe (+1) · ${upPreview.fuseGoldCost}g (${upPreview.eligibleDuplicateCount})`
        const fuseBtnNode = showFuseBtn
          ? [boxNode({
              id: 'arm-fuse-upgrade',
              style: mobile
                ? { grow: 1, height: temperBtnH }
                : { width: shortH && w < 740 ? 136 : shortH ? 156 : 196, height: temperBtnH },
              widget: {
                type: 'button',
                label: `Fuse Dupe (+1) · ${upPreview.fuseGoldCost}g (${upPreview.eligibleDuplicateCount} dupe${upPreview.eligibleDuplicateCount === 1 ? '' : 's'})`,
                disabled: !upPreview.canFuseDuplicate,
                onPress: () => {
                  s.audio.unlock()
                  const res = upgradeEquipWithDuplicate(s.state, upPreview.equipUid)
                  if (res) {
                    runTemperFeedback(res.displayName, 'Dupe Fuse', res.goldSpent)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, fuseShortText, st, {
                    variant: upPreview.canFuseDuplicate ? 'success' : 'secondary',
                    icon: 'up',
                    size: mobile || shortH ? 9.5 : 10.5
                  }
                )
              }
            })]
          : []

        const goldLabel = upPreview.isMaxLevel
          ? `MAX +${MAX_EQUIP_UPGRADE}`
          : `Temper +${upPreview.nextLevel} (${upPreview.reforgeGoldCost}g)`
        const goldBtnNode = boxNode({
          id: 'arm-gold-upgrade',
          style: mobile
            ? { grow: 1, height: temperBtnH }
            : { width: shortH && w < 740 ? 124 : shortH ? 138 : 162, height: temperBtnH },
          widget: {
            type: 'button',
            label: goldLabel,
            primary: upPreview.canGoldReforge,
            disabled: upPreview.isMaxLevel || !upPreview.canGoldReforge,
            onPress: () => {
              s.audio.unlock()
              const res = upgradeEquipWithGold(s.state, upPreview.equipUid)
              if (res) {
                runTemperFeedback(res.displayName, 'Reforge', res.goldSpent)
              }
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, goldLabel, st, {
                variant: upPreview.isMaxLevel ? 'secondary' : upPreview.canGoldReforge ? 'primary' : 'secondary',
                icon: upPreview.isMaxLevel ? 'star' : 'sparkle',
                size: mobile || shortH ? 9.5 : 10.5
              }
            )
          }
        })

        const dismissBtnNodes = !showTouchConfirm && s.inspectedArmoryEquipUid
          ? [boxNode({
              id: 'arm-dismiss-diff',
              style: { width: mobile ? 32 : shortH ? 30 : 34, height: temperBtnH },
              widget: {
                type: 'button',
                label: 'Close',
                onPress: () => { clearArmoryHover(s, true); s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, '×', st, { variant: 'secondary', size: 13 }
                )
              }
            })]
          : []

        const temperStripNode: LayoutNode = mobile
          ? column({ id: 'arm-temper-wrap', style: { height: temperBlockH, gap: 4 } }, [
              boxNode({
                id: 'arm-temper-panel',
                style: { height: 22 },
                widget: {
                  type: 'panel',
                  blocksPointer: true,
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawArmoryTemperBar(ctx, rect, upPreview, { compact: true })
                }
              }),
              row({ id: 'arm-temper-actions', style: { height: temperBtnH, gap: 6, align: 'center' } }, [
                ...fuseBtnNode,
                goldBtnNode,
                ...dismissBtnNodes
              ])
            ])
          : row({ id: 'arm-temper-row', style: { height: temperBtnH, gap: 6, align: 'center' } }, [
              boxNode({
                id: 'arm-temper-panel',
                style: { grow: 1, height: temperBtnH },
                widget: {
                  type: 'panel',
                  blocksPointer: true,
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawArmoryTemperBar(ctx, rect, upPreview, { compact: shortH })
                }
              }),
              ...fuseBtnNode,
              goldBtnNode,
              ...dismissBtnNodes
            ])

        return [
          column({
            id: 'arm-diff-dock',
            transition: { preset: 'slideUp', spring: 'snappy', distance: 18 },
            style: { anchor: 'bottom', width: dockW, height: totalDockH, inset: [isPhone ? 6 : 12, dockInsetBottom], gap: temperGap, respectSafeArea: true }
          }, [
            topRowNode,
            temperStripNode
          ])
        ]
      })(),

      // Floating Toast above the bottom sheet (and above Armory diff dock if visible),
      // clamped cleanly below the top Gold / Map / Fight bar on compact & phone viewports.
      ...(s.campToast ? (() => {
        const rawToastInsetBottom = sheetH + 18 + (s.campTab === 'armory' && activeArmoryDiff && !collapsed && !s.packAnim
          ? (shortH ? 92 : mobile ? 140 : 106) + (activeArmoryDiff.compatible && (activeArmoryDiff.activatedSets.length > 0 || activeArmoryDiff.deactivatedSets.length > 0) ? 18 : 0)
          : 0)
        const topBarBottom = (shortH ? 38 + 6 : 48 + 10) + (isPhone ? 16 : 0)
        const maxToastInsetBottom = Math.max(12, h - 32 - (topBarBottom + 6))
        const toastInsetBottom = Math.min(rawToastInsetBottom, maxToastInsetBottom)
        return [boxNode({
          id: 'camp-toast',
          transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
          style: {
            anchor: 'bottom',
            width: Math.min(sheetW - 24, 520),
            height: 32,
            inset: [8, toastInsetBottom],
            respectSafeArea: true
          },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawToast(ctx, rect, s.campToast)
          }
        })]
      })() : []),

      // Bottom Glass Sheet Drawer
      column({
        id: 'camp-modal',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 28 },
        style: {
          anchor: 'bottom',
          width: sheetW,
          height: sheetH,
          inset: isPhone ? 6 : 12,
          padding: collapsed ? [10, 12] : shortH && s.campTab === 'armory' && activeArmoryDiff ? [6, 12, 6, 12] : shortH ? [10, 12, 10, 12] : [14, 14, 14, 14],
          gap: shortH && s.campTab === 'armory' && activeArmoryDiff ? 4 : shortH ? 6 : 10,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
        }
      }, [
        // Segmented control tab bar (+ 3D peek collapse button on phones; P2: filtered by unlocked tabs)
        row({ id: 'camp-tabs-row', style: { height: shortH ? 36 : isPhone ? 42 : 38, gap: 6, align: 'center' } }, [
          row({
            id: 'camp-tabs',
            style: { grow: 1, height: shortH ? 36 : isPhone ? 42 : 38, padding: 3, gap: 4 },
            widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect) }
          }, [
            ...(effectiveUnlockedTabs.includes('squad') ? [boxNode({
              id: 'cs-tab-squad', style: { grow: 1, height: shortH ? 30 : isPhone ? 36 : 32 },
              widget: {
                type: 'button',
                label: 'Squad',
                selected: s.campTab === 'squad',
                onPress: () => { setCampTab(s, 'squad'); s.mobileCampCollapsed = false; s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, 'Squad', st, {
                  icon: 'users',
                  count: mobile ? undefined : `${camp.heroes.length}`
                })
              }
            })] : []),
            ...(effectiveUnlockedTabs.includes('armory') ? [boxNode({
              id: 'cs-tab-armory', style: { grow: 1, height: shortH ? 30 : isPhone ? 36 : 32 },
              widget: {
                type: 'button',
                label: 'Armory',
                selected: s.campTab === 'armory',
                onPress: () => { setCampTab(s, 'armory'); s.mobileCampCollapsed = false; s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, vp.isPortraitPhone ? 'Gear' : 'Armory', st, {
                  icon: 'bag',
                  count: mobile ? undefined : `${camp.equipment.length}`
                })
              }
            })] : []),
            ...(effectiveUnlockedTabs.includes('deck') ? [boxNode({
              id: 'cs-tab-deck', style: { grow: 1, height: shortH ? 30 : isPhone ? 36 : 32 },
              widget: {
                type: 'button',
                label: 'Tactic Deck',
                selected: s.campTab === 'deck',
                onPress: () => { setCampTab(s, 'deck'); s.mobileCampCollapsed = false; s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, isPhone ? 'Deck' : 'Tactic Deck', st, {
                  icon: 'cards',
                  count: mobile ? undefined : `${getActiveTacticDeckUids(camp).length}/${MAX_TACTIC_DECK}`
                })
              }
            })] : []),
            ...(effectiveUnlockedTabs.includes('forge') ? [boxNode({
              id: 'cs-tab-forge', style: { grow: 1, height: shortH ? 30 : isPhone ? 36 : 32 },
              widget: {
                type: 'button',
                label: 'Forge',
                selected: s.campTab === 'forge',
                onPress: () => { setCampTab(s, 'forge'); s.mobileCampCollapsed = false; s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, 'Forge', st, {
                  icon: 'sparkle',
                  count: mobile ? undefined : `${camp.dust + camp.shards}`
                })
              }
            })] : []),
            ...(effectiveUnlockedTabs.includes('packs') ? [boxNode({
              id: 'cs-tab-decks', style: { grow: 1, height: shortH ? 30 : isPhone ? 36 : 32 },
              widget: {
                type: 'button',
                label: 'Card Decks',
                selected: s.campTab === 'decks',
                onPress: () => { setCampTab(s, 'decks'); s.mobileCampCollapsed = false; s.uiDirty = true },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, isPhone ? 'Packs' : 'Card Decks', st, {
                  icon: 'sparkle',
                  count: mobile ? undefined : `${camp.gold}g`
                })
              }
            })] : [])
          ]),
          ...(isPhone ? [boxNode({
            id: 'cs-camp-toggle', style: { width: 54, height: shortH ? 36 : 42 },
            widget: {
              type: 'button',
              label: collapsed ? 'Open' : '3D',
              onPress: () => { s.mobileCampCollapsed = !s.mobileCampCollapsed; s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, collapsed ? 'Open' : '3D', st, { variant: collapsed ? 'primary' : 'secondary', size: 11 }
              )
            }
          })] : [])
        ]),
        ...(collapsed ? [] : [bodyNode])
      ]),
      // Camp Discovery Tip (ridgetop-5hr.2 / 5hr.3) — floats cleanly above bottom sheet without blocking primary CTAs
      ...(() => {
        if (collapsed || s.packAnim || activeFanfare || (s.campTab === 'armory' && Boolean(activeArmoryDiff))) return []
        const campTip = checkDiscoveryTipForCamp(camp, {
          activeTab: toCampTabId(s.campTab),
          has3StarHero: camp.heroes.some(hero => hero.stars >= 3),
          hasSetPiece: camp.equipment.some(eq => Boolean(EQUIPMENT_BY_ID[eq.equipId]?.setId)),
          bondsUnlocked,
          temperingUnlocked
        }) ?? getActiveScreenDiscoveryTip(camp, 'camp')
        if (!campTip) return []
        const tipTopY = (shortH ? 48 : 64)
        const availAboveSheet = h - sheetH - (isPhone ? 16 : 28) - tipTopY
        if (availAboveSheet < 104) return []
        const tipW = Math.min(w - (isPhone ? 16 : 24), isPhone ? 312 : 340)
        return [buildScreenDiscoveryTipNode(s, 'camp', campTip, vp, {
          anchor: 'top-left',
          width: tipW,
          inset: [isPhone ? 8 : 12, tipTopY]
        })]
      })(),
      ...packOverlayNodes
    ])
  }

