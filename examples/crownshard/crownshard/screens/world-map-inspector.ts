import { boxNode, column, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { ENEMY_SPECS, EQUIPMENT_BY_ID, HERO_SPECS, RARITY_META, TACTIC_BY_ID, WORLD_REGIONS } from '../data.ts'
import { CROWNLESS_DEEP_MAX_FLOOR, OAKHAVEN_STAGE_ID, STARFALL_ATOLL_FIRST_CLEAR_DUST, STARFALL_ATOLL_FIRST_CLEAR_SHARDS, STAGE_MUTATOR_IDS, STAGE_MUTATOR_SPECS, STAGE_TIER_SPECS, buyOakhavenDeal, buyWorldEventOffer, canClaimStageMasteryChest, claimStageMasteryChest, computeChallengeRewards, formatAbyssFloorLabel, getClaimableMasteryMilestones, getCrownlessDeepFloorSpec, getHighestClearedStageTier, getMaxMasteryStars, getMaxSelectableCrownlessDeepFloor, getNextMasteryMilestone, getOakhavenExchangeOffers, getSelectedCrownlessDeepFloor, getStageMasteryChestReward, getStageMasteryObjectives, getStageMasteryRecord, getStageUnlockHint, getTotalMasteryStars, hasClaimedStageMasteryChest, hasOakhavenPatronDiscount, isCrownlessDeepStage, isOakhavenExchangeUnlocked, resolveBattleAtmosphere, setSelectedCrownlessDeepFloor } from '../simulation.ts'
import type { ChapterSpec, EnemyArchetypeId, StageDifficultyTier, WorldMapEvent } from '../types.ts'
import type { ViewportProfile } from '../viewport-profile.ts'
import { drawButton, drawChip, drawDifficultyBadge, drawLabel, drawMutatorChipButton, drawOverline, drawPanel, drawPortraitTile, drawStageMasteryChecklist, drawStageTierSegment, drawTab, drawText, drawWeatherPreviewChip, drawWell, COLOR, RADIUS, measureText, nestedRadius } from '../ui-art.ts'
import type { IconName } from '../ui-art.ts'
import { showToast, saveNow, openStory, launchWorldEventBattle } from '../app/session.ts'
import type { CrownshardSession, WorldInspectorTab } from '../app/session.ts'
import { getStageChallenge, dismissWorldMapInspector, setStageTier, toggleStageMutator, triggerWorldDeployFlyIn } from '../app/world-map-controller.ts'

export interface WorldMapInspectorParams {
  s: CrownshardSession
  vp: ViewportProfile
  camp: CrownshardSession["state"]["campaign"]
  selected: ChapterSpec
  selectedSoon: boolean
  selectedUnlocked: boolean
  selectedCleared: boolean
  allowedTiers: readonly StageDifficultyTier[]
  mutatorsAllowed: boolean
  isBossRematch: boolean
  masteryUnlocked: boolean
  squadPower: number
  regionMeta: (typeof WORLD_REGIONS)[keyof typeof WORLD_REGIONS]
  selectedEvent: WorldMapEvent | null
  w: number
  h: number
  mobile: boolean
  shortH: boolean
  isCompact: boolean
  outerPad: number
  topH: number
}

export function buildWorldMapInspector(p: WorldMapInspectorParams) {
  const { s, vp, camp, selected, selectedSoon, selectedUnlocked, selectedCleared, allowedTiers, mutatorsAllowed, isBossRematch, masteryUnlocked, squadPower, regionMeta, selectedEvent, w, h, mobile, shortH, isCompact, outerPad, topH } = p
    const selectedIsAbyss = isCrownlessDeepStage(selected.id) && !selectedSoon
    const abyssMaxSelectable = getMaxSelectableCrownlessDeepFloor(camp)
    const abyssSelectedFloor = selectedIsAbyss ? getSelectedCrownlessDeepFloor(camp) : 1
    const abyssFloorSpec = selectedIsAbyss ? getCrownlessDeepFloorSpec(abyssSelectedFloor) : null
    const inspectEnemies = abyssFloorSpec ? abyssFloorSpec.enemies : selected.enemies
    const enemyCounts = new Map<EnemyArchetypeId, number>()
    for (const sp of inspectEnemies) {
      enemyCounts.set(sp.id, (enemyCounts.get(sp.id) ?? 0) + 1)
    }
    const enemyList = Array.from(enemyCounts.entries())
    const gridCols = (abyssFloorSpec ? abyssFloorSpec.grid[0]?.length : selected.grid[0]?.length) ?? 8
    const gridRows = abyssFloorSpec ? abyssFloorSpec.grid.length : selected.grid.length
    const inspectBiome = abyssFloorSpec ? abyssFloorSpec.biome : selected.biome
    const inspectDifficulty = abyssFloorSpec ? abyssFloorSpec.difficulty : selected.difficulty
    const biomeName = inspectBiome[0].toUpperCase() + inspectBiome.slice(1)
    const firstEq = selected.rewardEquipId ? EQUIPMENT_BY_ID[selected.rewardEquipId] : undefined
    const firstHero = selected.rewardHeroId ? HERO_SPECS[selected.rewardHeroId] : undefined

    const firstClearLoot: { icon: IconName; text: string; color?: string }[] = abyssFloorSpec
      ? [
          { icon: 'coin', text: `+${abyssFloorSpec.rewardGold}g`, color: abyssSelectedFloor <= camp.crownlessDeepFloor ? COLOR.faint : COLOR.accentHi },
          { icon: 'sparkle', text: `+${abyssFloorSpec.bonusDust} Dust · +${abyssFloorSpec.bonusShards} Shd`, color: '#a3f7d0' }
        ]
      : [
          { icon: 'coin', text: `+${selected.rewardGold}g`, color: selectedCleared ? COLOR.faint : COLOR.accentHi }
        ]
    if (abyssFloorSpec && abyssSelectedFloor === CROWNLESS_DEEP_MAX_FLOOR && firstEq) {
      firstClearLoot.push({
        icon: 'bag',
        text: firstEq.name,
        color: camp.crownlessDeepRewardClaimed ? COLOR.faint : RARITY_META[firstEq.rarity].hex
      })
    }
    if (abyssFloorSpec && abyssSelectedFloor === CROWNLESS_DEEP_MAX_FLOOR && firstHero) {
      firstClearLoot.push({
        icon: 'users',
        text: firstHero.name,
        color: camp.crownlessDeepRewardClaimed ? COLOR.faint : '#9ff0c4'
      })
    }
    if (!abyssFloorSpec && firstEq) {
      firstClearLoot.push({
        icon: 'bag',
        text: firstEq.name,
        color: selectedCleared ? COLOR.faint : RARITY_META[firstEq.rarity].hex
      })
    }
    if (!abyssFloorSpec && firstHero) {
      firstClearLoot.push({
        icon: 'users',
        text: firstHero.name,
        color: selectedCleared ? COLOR.faint : '#9ff0c4'
      })
    }
    if (!abyssFloorSpec && selected.id === 'starfall_atoll') {
      firstClearLoot.push({
        icon: 'sparkle',
        text: `+${STARFALL_ATOLL_FIRST_CLEAR_DUST} Dust · +${STARFALL_ATOLL_FIRST_CLEAR_SHARDS} Shd`,
        color: selectedCleared ? COLOR.faint : '#a3f7d0'
      })
    }
    if (selected.unlocksSlot4) {
      firstClearLoot.push({
        icon: 'star',
        text: '4th Slot',
        color: selectedCleared ? COLOR.faint : COLOR.ap
      })
    }

    const activeChallenge = selectedCleared && !selectedSoon
      ? getStageChallenge(s, selected.id)
      : s.DEFAULT_STAGE_CHALLENGE
    const activeTierSpec = STAGE_TIER_SPECS[activeChallenge.tier]
    const highestClearedTier = selectedCleared ? getHighestClearedStageTier(camp, selected.id) : null
    const challengeRewards = computeChallengeRewards(
      abyssFloorSpec ? abyssFloorSpec.replayGold : selected.replayGold,
      inspectDifficulty,
      activeChallenge.tier,
      activeChallenge.mutators
    )
    const effectiveRecPower = Math.round((abyssFloorSpec ? abyssFloorSpec.recommendedPower : selected.recommendedPower) * activeTierSpec.recommendedPowerMul)

    const replayLoot: { icon: IconName; text: string; color?: string }[] = [
      {
        icon: 'coin',
        text: challengeRewards.goldBonusPct > 0
          ? `+${challengeRewards.replayGold}g (+${challengeRewards.goldBonusPct}%)`
          : `+${challengeRewards.replayGold}g`,
        color: COLOR.accentHi
      },
      {
        icon: 'cards',
        text: challengeRewards.dropTierLabel,
        color: activeChallenge.tier === 'mythic' ? '#e5adff' : activeChallenge.tier === 'veteran' ? '#ffd285' : '#9fd3ff'
      }
    ]
    if (challengeRewards.bonusDust > 0 || challengeRewards.bonusShards > 0) {
      replayLoot.push({
        icon: 'sparkle',
        text: `+${challengeRewards.bonusDust} Dust · +${challengeRewards.bonusShards} Shd`,
        color: '#a3f7d0'
      })
    }

    const powerRatio = squadPower / Math.max(1, effectiveRecPower)
    const powerColor = powerRatio >= 1.0 ? COLOR.good : powerRatio >= 0.8 ? COLOR.accentHi : COLOR.danger
    const deployLabel = selectedSoon
      ? 'Coming Soon...'
      : !selectedUnlocked
        ? 'Locked'
        : selectedIsAbyss
          ? abyssSelectedFloor <= camp.crownlessDeepFloor
            ? `Replay Floor ${abyssSelectedFloor}`
            : `Descend Floor ${abyssSelectedFloor}`
          : selectedCleared
            ? activeChallenge.tier !== 'normal'
              ? `Deploy (${activeTierSpec.label})`
              : activeChallenge.mutators.length > 0
                ? `Deploy (${activeChallenge.mutators.length} Mut)`
                : 'Replay Battle'
            : 'Deploy to Battle'

    const showChallengeControls = selectedCleared && !selectedSoon && !selectedIsAbyss && allowedTiers.length > 1
    const showOakhavenExchange = selected.id === OAKHAVEN_STAGE_ID && !selectedSoon && isOakhavenExchangeUnlocked(camp)
    const oakhavenOffers = showOakhavenExchange ? getOakhavenExchangeOffers(camp) : []
    const oakhavenPatron = showOakhavenExchange && hasOakhavenPatronDiscount(camp)
    const showMasteryPanel = !selectedSoon && masteryUnlocked
    const selectedMastery = getStageMasteryRecord(camp, selected.id)
    const selectedMasteryObjectives = getStageMasteryObjectives(selected, selectedMastery)
    const selectedChestReward = getStageMasteryChestReward(selected)
    const selectedChestClaimable = masteryUnlocked && canClaimStageMasteryChest(camp, selected.id)
    const selectedChestClaimed = hasClaimedStageMasteryChest(camp, selected.id)
    const totalMasteryStars = getTotalMasteryStars(camp)
    const maxMasteryStars = getMaxMasteryStars()
    const claimableMilestones = masteryUnlocked ? getClaimableMasteryMilestones(camp) : []
    const nextReadyMilestone = claimableMilestones[0] ?? null
    const nextUpcomingMilestone = masteryUnlocked ? getNextMasteryMilestone(camp) : null

    if (selected.id !== s.lastInspectedStageId) {
      s.lastInspectedStageId = selected.id
      s.worldInspectorTab = 'overview'
    }

    const isPhoneTouch = vp.isPhone || vp.isTouchPrimary
    const narrowPhone = w < 520
    const inspW = mobile ? Math.min(w - 16, 460) : shortH && w < 740 ? 296 : 348
    const extraPanels = (showChallengeControls ? 1 : 0) + (showOakhavenExchange ? 1 : 0)
    const abyssExtraH = selectedIsAbyss ? 42 : 0
    const mobileTopBannersBottom = outerPad + topH + 10
      + Math.max(
        (s.resumableBattle ? (isCompact ? 48 : 54) : 0) + (nextReadyMilestone ? (isCompact ? 40 : 44) : 0),
        narrowPhone ? (isPhoneTouch ? 50 : 44) : 0
      )
    const inspTopInset = topH + outerPad + (shortH ? 6 : 10)
    const maxInspH = mobile
      ? Math.max(220, h - mobileTopBannersBottom - 16)
      : Math.max(220, h - inspTopInset - outerPad)

    const hideFoesForRoom = isCompact || extraPanels > 1 || (showChallengeControls && h < 700)
    const hideHintForRoom = isCompact && (extraPanels > 0 || selectedChestClaimable || selectedIsAbyss)

    const inspPadV = isCompact ? 16 : 22
    const inspGap = isCompact ? 5 : extraPanels > 0 ? 6 : 7
    const closeBtnSize = isPhoneTouch ? 44 : 32
    const headH = isPhoneTouch ? 44 : shortH ? 36 : isCompact ? 40 : 52
    const metaH = shortH ? 38 : isCompact ? 42 : 48
    const foesH = hideFoesForRoom ? 0 : (showChallengeControls ? 60 : 68)
    const masteryListH = shortH ? 36 : isCompact ? 38 : 62
    const masteryBtnH = isPhoneTouch ? 44 : isCompact ? 24 : 26
    const masteryH = showMasteryPanel
      ? (selectedChestClaimable ? masteryListH + 4 + masteryBtnH : masteryListH)
      : 0
    const abyssBarH = selectedIsAbyss && abyssFloorSpec ? (isPhoneTouch ? 44 : shortH ? 30 : isCompact ? 32 : 36) : 0
    const tierRowH = isPhoneTouch ? 44 : isCompact ? 28 : 34
    const mutRowH = isPhoneTouch ? 44 : isCompact ? 24 : 25
    const challengeH = showChallengeControls
      ? (isPhoneTouch
          ? (mutatorsAllowed ? 164 : 68)
          : isCompact ? 114 : 124)
      : 0
    const exchangeH = showOakhavenExchange ? (isCompact ? 62 : 70) : 0
    const rewardsMinH = shortH ? 52 : isCompact ? 58 : 76
    const hintH = hideHintForRoom ? 0 : 20
    const deployH = isPhoneTouch ? 44 : shortH ? 34 : isCompact ? 36 : 42

    const stackedHeights = [
      headH,
      metaH,
      ...(foesH > 0 ? [foesH] : []),
      ...(masteryH > 0 ? [masteryH] : []),
      ...(abyssBarH > 0 ? [abyssBarH] : []),
      ...(challengeH > 0 ? [challengeH] : []),
      ...(exchangeH > 0 ? [exchangeH] : []),
      rewardsMinH,
      ...(hintH > 0 ? [hintH] : []),
      deployH
    ]
    const stackedMinH = inspPadV
      + stackedHeights.reduce((sum, val) => sum + val, 0)
      + Math.max(0, stackedHeights.length - 1) * inspGap

    const canUseInspectorTabs = showChallengeControls || showOakhavenExchange
    const useInspectorTabs = canUseInspectorTabs && (isCompact || stackedMinH > maxInspH)
    const effectiveInspTab: WorldInspectorTab =
      s.worldInspectorTab === 'challenge' && !showChallengeControls
        ? 'overview'
        : s.worldInspectorTab === 'trade' && !showOakhavenExchange
          ? 'overview'
          : s.worldInspectorTab
    s.activeWorldInspectorTab = useInspectorTabs ? effectiveInspTab : 'all'

    const inspTabsH = useInspectorTabs ? (isPhoneTouch ? 44 : isCompact ? 26 : 30) : 0
    const activeChallengeCount = (activeChallenge.tier !== 'normal' ? 1 : 0) + activeChallenge.mutators.length
    const availableDealsCount = oakhavenOffers.filter(o => !o.purchasedThisCycle).length

    const inspH = useInspectorTabs
      ? (mobile
          ? Math.min(maxInspH, Math.max(isPhoneTouch ? 384 : 316, Math.min(isPhoneTouch ? 436 : 356, Math.round(h * (isPhoneTouch ? 0.58 : 0.50)))))
          : shortH
            ? Math.min(maxInspH, 348)
            : Math.min(maxInspH, 440))
      : mobile
        ? Math.min(maxInspH, Math.max(stackedMinH + 16, Math.round(h * (selectedIsAbyss ? 0.50 : 0.45))))
        : shortH
          ? Math.min(maxInspH, Math.max(stackedMinH + 12, 264))
          : Math.min(maxInspH, Math.max(stackedMinH + 24, (extraPanels > 1 ? 664 : extraPanels > 0 ? 648 : 548) + abyssExtraH + (selectedChestClaimable ? 26 : 0)))

    const showOverviewBody = !useInspectorTabs || effectiveInspTab === 'overview'
    const showChallengeBody = showChallengeControls && (!useInspectorTabs || effectiveInspTab === 'challenge')
    const showTradeBody = showOakhavenExchange && (!useInspectorTabs || effectiveInspTab === 'trade')

    const inspectorTabBarNodes: LayoutNode[] = useInspectorTabs
      ? [row({ id: 'wm-insp-tabs', style: { height: inspTabsH, gap: 4 } }, [
          boxNode({
            id: 'wm-insp-tab-overview',
            style: { grow: 1.12, height: inspTabsH },
            widget: {
              type: 'button',
              label: 'Battle Tab',
              selected: effectiveInspTab === 'overview',
              onPress: () => {
                s.audio.unlock()
                s.worldInspectorTab = 'overview'
                s.state.sounds.push({ kind: 'card', pitch: 1.02 })
                s.uiDirty = true
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx,
                rect,
                'Battle',
                st,
                { icon: 'sword', count: selectedChestClaimable ? '★' : undefined }
              )
            }
          }),
          ...(showChallengeControls ? [boxNode({
            id: 'wm-insp-tab-challenge',
            style: { grow: 1.2, height: inspTabsH },
            widget: {
              type: 'button',
              label: 'Challenge Tab',
              selected: effectiveInspTab === 'challenge',
              onPress: () => {
                s.audio.unlock()
                s.worldInspectorTab = 'challenge'
                s.state.sounds.push({ kind: 'card', pitch: 1.08 })
                s.uiDirty = true
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx,
                rect,
                'Challenge',
                st,
                { icon: 'skull', count: activeChallengeCount > 0 ? String(activeChallengeCount) : undefined }
              )
            }
          })] : []),
          ...(showOakhavenExchange ? [boxNode({
            id: 'wm-insp-tab-trade',
            style: { grow: 1, height: inspTabsH },
            widget: {
              type: 'button',
              label: 'Trade Tab',
              selected: effectiveInspTab === 'trade',
              onPress: () => {
                s.audio.unlock()
                s.worldInspectorTab = 'trade'
                s.state.sounds.push({ kind: 'coin', pitch: 1.08 })
                s.uiDirty = true
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx,
                rect,
                'Trade',
                st,
                { icon: 'coin', count: availableDealsCount > 0 ? String(availableDealsCount) : undefined }
              )
            }
          })] : [])
        ])]
      : []

    const oakhavenExchangeNodes: LayoutNode[] = !showTradeBody
      ? []
      : useInspectorTabs
        ? [column({
            id: 'wm-oakhaven-exchange',
            style: { grow: 1, minHeight: 120, padding: [6, 8], gap: 5 },
            widget: {
              type: 'panel',
              blocksPointer: true,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawWell(ctx, rect, RADIUS.md)
                drawOverline(
                  ctx,
                  oakhavenPatron
                    ? 'Guild Exchange · Patron -20%'
                    : 'Guild Exchange (Clear for -20%)',
                  rect.x + 8,
                  rect.y + 11,
                  Math.max(40, rect.width - 92),
                  oakhavenPatron ? '#ffcb57' : '#8fd4ff'
                )
                drawChip(ctx, rect.x + rect.width - 8, rect.y + 3, `${camp.gold}g`, {
                  icon: 'coin',
                  h: 17,
                  size: 9,
                  color: COLOR.accentHi,
                  bg: '#161f38',
                  align: 'right'
                })
              }
            }
          }, [
            boxNode({ style: { height: isCompact ? 16 : 18 } }),
            ...oakhavenOffers.map(offer => boxNode({
              id: `wm-oakhaven-${offer.deal.id}`,
              style: { grow: 1, minHeight: 28, maxHeight: 46 },
              widget: {
                type: 'button',
                label: `${offer.deal.shortLabel} (${offer.purchasedThisCycle ? 'Sold' : `${offer.cost}g`})`,
                disabled: !offer.canBuy,
                onPress: () => {
                  s.audio.unlock()
                  const res = buyOakhavenDeal(s.state, offer.deal.id)
                  if (res.ok) {
                    const gain = res.equipCard
                      ? EQUIPMENT_BY_ID[res.equipCard.equipId]?.name ?? 'Relic Card'
                      : res.dustGained > 0
                        ? `+${res.dustGained} Arcane Dust`
                        : `+${res.shardsGained} Hero Shards`
                    showToast(s, `Oakhaven Trade: ${gain} (-${res.goldSpent}g)`)
                    saveNow(s)
                    s.uiDirty = true
                    s.hudRev++
                  } else if (res.reason) {
                    showToast(s, res.reason)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
                  const hot = offer.canBuy && (st.hovered || st.focused)
                  drawPanel(ctx, rect, {
                    r: RADIUS.md,
                    lipH: 3,
                    fill: offer.purchasedThisCycle ? '#1a2033eb' : hot ? '#364978f2' : '#202d4ef0',
                    fillBot: offer.purchasedThisCycle ? '#111624f0' : '#141e38f5'
                  })
                  const pillW = isCompact ? 62 : 70
                  const pillH = Math.min(rect.height - 8, isCompact ? 22 : 26)
                  const pillX = rect.x + rect.width - pillW - 7
                  const pillY = rect.y + (rect.height - pillH - 2) * 0.5
                  const textMaxW = Math.max(60, pillX - rect.x - 16)
                  if (rect.height >= 38) {
                    drawText(ctx, offer.deal.name, rect.x + 9, rect.y + 13, {
                      size: 11,
                      weight: 900,
                      color: offer.purchasedThisCycle ? COLOR.faint : offer.deal.accentHex,
                      maxW: textMaxW,
                      display: true
                    })
                    drawText(
                      ctx,
                      offer.purchasedThisCycle ? 'Sold out until next victory' : offer.deal.shortLabel,
                      rect.x + 9,
                      rect.y + rect.height - 11,
                      {
                        size: 9,
                        weight: 700,
                        color: offer.purchasedThisCycle ? '#6e7c9e' : '#cbd8f7',
                        maxW: textMaxW
                      }
                    )
                  } else {
                    drawText(ctx, `${offer.deal.shortLabel} · ${offer.deal.name}`, rect.x + 9, rect.y + (rect.height - 2) * 0.5, {
                      size: 10.5,
                      weight: 800,
                      color: offer.purchasedThisCycle ? COLOR.faint : offer.deal.accentHex,
                      maxW: textMaxW,
                      display: true
                    })
                  }
                  drawButton(
                    ctx,
                    { x: pillX, y: pillY, width: pillW, height: pillH },
                    offer.purchasedThisCycle ? 'SOLD' : `${offer.cost}g`,
                    { ...st, disabled: !offer.canBuy },
                    {
                      variant: offer.purchasedThisCycle ? 'secondary' : offer.canBuy ? 'primary' : 'secondary',
                      icon: offer.purchasedThisCycle ? 'check' : 'coin',
                      size: 9.5
                    }
                  )
                }
              }
            }))
          ])]
        : [column({
            id: 'wm-oakhaven-exchange',
            style: { height: exchangeH, padding: [6, 8], gap: 4 },
            widget: {
              type: 'panel',
              blocksPointer: true,
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawWell(ctx, rect, RADIUS.md)
                drawOverline(
                  ctx,
                  oakhavenPatron
                    ? 'Oakhaven Guild Exchange · Patron -20%'
                    : 'Oakhaven Guild Exchange (Clear for -20%)',
                  rect.x + 8,
                  rect.y + 10,
                  rect.width - 16,
                  oakhavenPatron ? '#ffcb57' : '#8fd4ff'
                )
              }
            }
          }, [
            spacerNode(isCompact ? 9 : 11),
            row({ id: 'wm-oakhaven-deals', style: { height: isCompact ? 34 : 38, gap: 4 } }, oakhavenOffers.map(offer => boxNode({
              id: `wm-oakhaven-${offer.deal.id}`,
              style: { grow: 1, height: isCompact ? 34 : 38 },
              widget: {
                type: 'button',
                label: `${offer.deal.shortLabel} (${offer.purchasedThisCycle ? 'Sold' : `${offer.cost}g`})`,
                disabled: !offer.canBuy,
                onPress: () => {
                  s.audio.unlock()
                  const res = buyOakhavenDeal(s.state, offer.deal.id)
                  if (res.ok) {
                    const gain = res.equipCard
                      ? EQUIPMENT_BY_ID[res.equipCard.equipId]?.name ?? 'Relic Card'
                      : res.dustGained > 0
                        ? `+${res.dustGained} Arcane Dust`
                        : `+${res.shardsGained} Hero Shards`
                    showToast(s, `Oakhaven Trade: ${gain} (-${res.goldSpent}g)`)
                    saveNow(s)
                    s.uiDirty = true
                    s.hudRev++
                  } else if (res.reason) {
                    showToast(s, res.reason)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx,
                  rect,
                  offer.purchasedThisCycle ? 'SOLD' : `${offer.deal.shortLabel} · ${offer.cost}g`,
                  st,
                  {
                    variant: offer.purchasedThisCycle ? 'secondary' : offer.canBuy ? 'primary' : 'secondary',
                    size: isCompact ? 9.5 : 10
                  }
                )
              }
            })))
          ])]

    const stageInspectorPanel = column({
      id: 'wm-inspector',
      style: mobile
        ? { anchor: 'bottom', width: inspW, height: inspH, inset: [8, 8], padding: [8, 10], gap: inspGap, respectSafeArea: true }
        : shortH
          ? { anchor: 'top-right', width: inspW, height: inspH, inset: [outerPad, inspTopInset], padding: [8, 10], gap: inspGap, respectSafeArea: true }
          : { anchor: 'top-right', width: inspW, height: inspH, inset: [outerPad, inspTopInset], padding: [11, 13], gap: inspGap, respectSafeArea: true },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, {
          r: RADIUS.xl,
          lipH: 5,
          fill: selectedSoon ? '#332b29f2' : '#253354f0',
          fillBot: selectedSoon ? '#1c1718f5' : '#141d36f5'
        })
      }
    }, [
      // Header: Region + Special/Soon Badge + Stage Title + Close button
      row({ id: 'wm-st-head-row', style: { height: headH, gap: 6, align: 'start' } }, [
        boxNode({
          id: 'wm-st-head',
          style: { grow: 1, height: headH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
              const chipH = shortH ? 16 : 18
              const chipSize = shortH ? 8.5 : 9
              const tag = selectedSoon
                ? 'COMING SOON'
                : selectedIsAbyss
                  ? formatAbyssFloorLabel(abyssSelectedFloor)
                  : (selected.specialTag ?? regionMeta.name)
              const tagBg = selectedSoon ? '#6e3226'
                : selected.kind === 'boss' ? '#5e1a2a'
                : selected.kind === 'elite' ? '#4a2417'
                : selected.kind === 'treasure' ? '#4a3610'
                : selected.kind === 'special' ? '#1c4236'
                : '#1e2c4f'
              const tagCol = selectedSoon ? '#ffe6b8'
                : selected.kind === 'boss' ? '#ff9ea8'
                : selected.kind === 'elite' ? '#ffa266'
                : selected.kind === 'treasure' || selected.kind === 'special' ? COLOR.accentHi
                : COLOR.ally
              drawChip(ctx, rect.x, rect.y, tag.toUpperCase(), { h: chipH, size: chipSize, color: tagCol, bg: tagBg })
              if (selectedCleared) {
                drawChip(ctx, rect.x + rect.width, rect.y, 'CLEARED', {
                  h: chipH, size: chipSize, color: '#072b16', bg: COLOR.good, icon: 'check', align: 'right'
                })
              } else if (!selectedSoon && !selectedUnlocked) {
                drawChip(ctx, rect.x + rect.width, rect.y, 'LOCKED', {
                  h: chipH, size: chipSize, color: COLOR.muted, bg: '#222b42', icon: 'lock', align: 'right'
                })
              } else if (selected.specialTag || selectedIsAbyss || selectedSoon) {
                drawChip(ctx, rect.x + rect.width, rect.y, regionMeta.name.toUpperCase(), {
                  h: chipH, size: 8.5, color: '#d8e3ff', bg: '#161f38', align: 'right'
                })
              }
              drawText(ctx, selected.title, rect.x, rect.y + (shortH ? 28 : isCompact ? 31 : 38), {
                size: shortH ? 14.5 : isCompact ? 15.5 : 19,
                weight: 900,
                color: '#ffffff',
                maxW: rect.width,
                display: true,
                stroke: true,
                strokeWidth: 3
              })
            }
          }
        }),
        boxNode({
          id: 'wm-insp-close',
          style: { width: closeBtnSize, height: closeBtnSize },
          widget: {
            type: 'button',
            label: 'Close',
            onPress: () => {
              s.audio.unlock()
              dismissWorldMapInspector(s)
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, '✕', st, { variant: 'ghost', size: 13 }
            )
          }
        })
      ]),

      // Sub-tab bar when compact or stacked sections would overflow (keeps Battle / Challenge / Trade strictly inside viewport)
      ...inspectorTabBarNodes,

      // Difficulty + Arena Size + Recommended Power strip
      ...(showOverviewBody ? [boxNode({
        id: 'wm-st-meta',
        style: { height: metaH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            const topY = rect.y + (shortH ? 4 : 6)
            const badgeH = shortH ? 18 : 20
            const bw = drawDifficultyBadge(ctx, rect.x + 8, topY, inspectDifficulty, { h: badgeH, showLabel: true })
            const biomeChipW = drawChip(ctx, rect.x + 14 + bw, topY, selectedSoon ? biomeName : `${gridCols}x${gridRows} ${biomeName}`, {
              h: badgeH, size: shortH ? 9 : 9.5, color: '#dce8ff', bg: '#1e2b4a'
            })
            if (!selectedSoon) {
              const stageAtm = resolveBattleAtmosphere({
                stageId: selected.id,
                biome: selectedIsAbyss && abyssFloorSpec ? abyssFloorSpec.biome : selected.biome,
                chapterWeather: selected.weather,
                chapterTimeOfDay: selected.timeOfDay
              })
              const wx = rect.x + 14 + bw + biomeChipW + 6
              const availW = rect.x + rect.width - 8 - wx
              if (availW >= 54) {
                drawWeatherPreviewChip(ctx, wx, topY, stageAtm.weather, stageAtm.timeOfDay, {
                  h: badgeH,
                  maxW: availW
                })
              }
            }
            drawText(
              ctx,
              selectedSoon
                ? `${selected.subtitle} · In Development`
                : selectedIsAbyss && abyssFloorSpec
                  ? `${formatAbyssFloorLabel(abyssSelectedFloor)} · ${abyssFloorSpec.title} (Cleared ${camp.crownlessDeepFloor}/10)`
                  : `Squad Power ${squadPower} / Rec ${effectiveRecPower}`,
              rect.x + 10,
              rect.y + rect.height - (shortH ? 8 : 11),
              { size: shortH ? 10 : 10.5, weight: 800, color: selectedSoon ? '#f0cf99' : powerColor, maxW: rect.width - 20, display: true }
            )
          }
        }
      })] : []),

      // Hostile Forces OR Expansion Feature Teaser
      ...(showOverviewBody && !hideFoesForRoom ? [boxNode({
        id: 'wm-st-foes',
        style: { height: foesH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            if (selectedSoon) {
              drawOverline(ctx, 'Upcoming Expansion Preview', rect.x + 10, rect.y + 12, rect.width - 20, '#f5d193')
              drawLabel(
                ctx,
                { x: rect.x + 10, y: rect.y + 22, width: rect.width - 20, height: 42 },
                selected.soonNote ?? selected.introText,
                { size: 11.5, weight: 600, color: '#f2e6d0', wrap: true, lineHeight: 15 }
              )
              return
            }
            drawOverline(ctx, `Hostile Forces (${inspectEnemies.length})`, rect.x + 10, rect.y + 11, rect.width - 20)
            let ex = rect.x + 10
            const ps = showChallengeControls ? 34 : 38
            const ey = rect.y + 21
            for (const [eid, count] of enemyList) {
              if (ex + ps > rect.x + rect.width - 8) break
              const spec = ENEMY_SPECS[eid]
              drawPortraitTile(ctx, ex, ey, ps, s.portraits[eid], {
                ring: spec.isBoss ? COLOR.accent : COLOR.enemy,
                ringW: 2,
                bg: spec.isBoss ? '#59205e' : '#632535'
              })
              drawChip(ctx, ex + ps + 2, ey + ps - 13, `x${count}`, {
                h: 15, size: 8.5, color: '#ffffff', bg: '#151c33', align: 'right'
              })
              ex += ps + 10
            }
          }
        }
      })] : []),

      // 3-Star Stage Mastery Checklist + One-Click 3★ Mastery Chest Claim CTA
      ...(showOverviewBody && showMasteryPanel ? [column({
        id: 'wm-st-mastery',
        style: {
          height: masteryH,
          gap: 4
        }
      }, [
        boxNode({
          id: 'wm-st-mastery-list',
          style: { height: masteryListH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawStageMasteryChecklist(ctx, rect, {
              record: selectedMastery,
              objectives: selectedMasteryObjectives,
              chestReward: selectedChestReward,
              chestClaimable: selectedChestClaimable,
              chestClaimed: selectedChestClaimed,
              compact: isCompact
            })
          }
        }),
        ...(selectedChestClaimable ? [boxNode({
          id: 'cs-world-claim-mastery-chest',
          style: { height: masteryBtnH },
          widget: {
            type: 'button',
            label: `Claim 3★ Mastery Chest (+${selectedChestReward.gold}g, +${selectedChestReward.dust} Dust, +${selectedChestReward.shards} Shards)`,
            primary: true,
            onPress: () => {
              s.audio.unlock()
              const res = claimStageMasteryChest(s.state, selected.id)
              if (res.ok) {
                showToast(s, `3★ Mastery Chest: +${res.gold}g · +${res.dust} Dust · +${res.shards} Shards`)
                saveNow(s)
                s.uiDirty = true
                s.hudRev++
              } else if (res.reason) {
                showToast(s, res.reason)
              }
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx,
              rect,
              `Claim 3★ Chest (+${selectedChestReward.gold}g · +${selectedChestReward.dust}D · +${selectedChestReward.shards}S)`,
              st,
              { variant: 'primary', icon: 'chest', size: isCompact ? 9.5 : 10.5 }
            )
          }
        })] : [])
      ])] : []),

      // Crownless Deep 10-Floor Selector (push deeper or replay cleared floors)
      ...(showOverviewBody && selectedIsAbyss && abyssFloorSpec ? [row({
        id: 'wm-abyss-floor-bar',
        style: { height: abyssBarH, gap: 6 }
      }, [
        boxNode({
          id: 'wm-abyss-prev',
          style: { width: 34, height: abyssBarH },
          widget: {
            type: 'button',
            label: 'Previous Abyss Floor',
            disabled: abyssSelectedFloor <= 1,
            onPress: () => {
              setSelectedCrownlessDeepFloor(camp, abyssSelectedFloor - 1)
              saveNow(s)
              s.uiDirty = true
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, '<', st, { variant: 'secondary', size: 13 }
            )
          }
        }),
        boxNode({
          id: 'wm-abyss-floor-info',
          style: { grow: 1, height: abyssBarH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
              drawWell(ctx, rect, RADIUS.md)
              drawText(
                ctx,
                `${formatAbyssFloorLabel(abyssSelectedFloor)} · ${abyssFloorSpec.title}`,
                rect.x + rect.width * 0.5,
                rect.y + rect.height * 0.5 + 1,
                { size: isCompact ? 10 : 11, weight: 800, color: '#e5adff', align: 'center', maxW: rect.width - 12 }
              )
            }
          }
        }),
        boxNode({
          id: 'wm-abyss-next',
          style: { width: 34, height: abyssBarH },
          widget: {
            type: 'button',
            label: 'Next Abyss Floor',
            disabled: abyssSelectedFloor >= abyssMaxSelectable,
            onPress: () => {
              setSelectedCrownlessDeepFloor(camp, abyssSelectedFloor + 1)
              saveNow(s)
              s.uiDirty = true
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, '>', st, { variant: 'secondary', size: 13 }
            )
          }
        })
      ])] : []),

      // Cleared-Stage Heroic / Mythic Difficulty Tier & Tactical Mutator Selector
      ...(showChallengeBody ? [column({
        id: 'wm-st-challenge',
        style: shortH && useInspectorTabs && effectiveInspTab === 'challenge'
          ? { grow: 1, padding: [5, 7], gap: 4, overflow: 'scroll' }
          : { height: challengeH, padding: isCompact ? [5, 7] : [6, 8], gap: isCompact ? 4 : 5 },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            drawOverline(
              ctx,
              activeChallenge.mutators.length > 0
                ? `Challenge Tier · ${activeChallenge.mutators.length} Mutator${activeChallenge.mutators.length > 1 ? 's' : ''} (+${challengeRewards.goldBonusPct}%g)`
                : `Challenge Tier & Mutators (${challengeRewards.goldBonusPct > 0 ? `+${challengeRewards.goldBonusPct}%g` : 'Base'})`,
              rect.x + 8,
              rect.y + 10,
              rect.width - 16,
              activeChallenge.tier === 'mythic' ? '#e5adff' : activeChallenge.tier === 'veteran' ? '#ffd285' : '#8fd4ff'
            )
          }
        }
      }, [
        spacerNode(isCompact ? 9 : 11),
        row({ id: 'wm-tier-row', style: { height: tierRowH, gap: 5 } }, allowedTiers.map(tierId => boxNode({
          id: `wm-tier-${tierId}`,
          style: { grow: 1, height: tierRowH },
          widget: {
            type: 'button',
            label: `${STAGE_TIER_SPECS[tierId].label} Difficulty`,
            selected: activeChallenge.tier === tierId,
            onPress: () => setStageTier(s, selected.id, tierId),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawStageTierSegment(
              ctx,
              rect,
              tierId,
              { selected: activeChallenge.tier === tierId, clearedUpTo: highestClearedTier, compact: isCompact },
              st
            )
          }
        }))),
        ...(mutatorsAllowed ? [
          row({ id: 'wm-mut-row-1', style: { height: mutRowH, gap: 4 } }, STAGE_MUTATOR_IDS.slice(0, 3).map(mutId => boxNode({
            id: `wm-mut-${mutId}`,
            style: { grow: 1, height: mutRowH },
            widget: {
              type: 'button',
              label: STAGE_MUTATOR_SPECS[mutId].label,
              selected: activeChallenge.mutators.includes(mutId),
              onPress: () => toggleStageMutator(s, selected.id, mutId),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawMutatorChipButton(
                ctx,
                rect,
                mutId,
                { active: activeChallenge.mutators.includes(mutId), compact: true },
                st
              )
            }
          }))),
          row({ id: 'wm-mut-row-2', style: { height: mutRowH, gap: 4 } }, STAGE_MUTATOR_IDS.slice(3).map(mutId => boxNode({
            id: `wm-mut-${mutId}`,
            style: { grow: 1, height: mutRowH },
            widget: {
              type: 'button',
              label: STAGE_MUTATOR_SPECS[mutId].label,
              selected: activeChallenge.mutators.includes(mutId),
              onPress: () => toggleStageMutator(s, selected.id, mutId),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawMutatorChipButton(
                ctx,
                rect,
                mutId,
                { active: activeChallenge.mutators.includes(mutId), compact: isCompact },
                st
              )
            }
          })))
        ] : [])
      ])] : []),

      // Live Challenge Power + Bonus Replay Spoils preview inside Challenge sub-tab
      ...(useInspectorTabs && effectiveInspTab === 'challenge' && !(shortH && maxInspH < 340) ? [boxNode({
        id: 'wm-st-challenge-rewards',
        style: { grow: 1, minHeight: 50 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, RADIUS.md)
            ctx.save()
            ctx.beginPath()
            ctx.rect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2))
            ctx.clip()
            const px = rect.x + 9
            const pw = rect.width - 18
            drawText(
              ctx,
              `Squad Power ${squadPower} / Rec ${effectiveRecPower} (${activeTierSpec.label})`,
              px,
              rect.y + 12,
              { size: 10, weight: 800, color: powerColor, maxW: pw, display: true }
            )
            const chipH = shortH ? 18 : 20
            let rx = px
            let ry = rect.y + 24
            for (const item of replayLoot) {
              const estW = Math.min(pw, item.text.length * 6.5 + 34)
              if (rx > px && rx + estW > px + pw) {
                rx = px
                ry += chipH + 3
              }
              const cw = drawChip(ctx, rx, ry, item.text, {
                icon: item.icon,
                h: chipH,
                size: 9.5,
                color: item.color ?? COLOR.text,
                bg: '#1c2642',
                border: COLOR.outline
              })
              rx += cw + 5
            }
            ctx.restore()
          }
        }
      })] : []),

      // Oakhaven Guild Exchange (Free Trade Hub Supply Deals)
      ...oakhavenExchangeNodes,

      // Possible Rewards: One-Time First-Clear vs Replayable
      ...(showOverviewBody ? [boxNode({
        id: 'wm-st-rewards',
        style: { grow: 1, minHeight: rewardsMinH },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawWell(ctx, rect, nestedRadius(RADIUS.xl, 10))
            ctx.save()
            ctx.beginPath()
            ctx.rect(rect.x + 1, rect.y + 1, Math.max(0, rect.width - 2), Math.max(0, rect.height - 2))
            ctx.clip()
            const px = rect.x + 10
            const pw = rect.width - 20
            const tightWell = shortH || rect.height < 96
            const chipH = tightWell ? 16 : isCompact && showChallengeControls ? 19 : 22
            const chipFont = tightWell ? 8.8 : isCompact ? 9.5 : 10.5
            const compactClaimed = isCompact && selectedCleared
            drawOverline(
              ctx,
              selectedSoon
                ? 'Planned First-Clear Spoils'
                : selectedCleared ? 'First-Clear Special (Claimed)' : 'First-Clear Special (One-Time)',
              px,
              rect.y + (tightWell ? 9 : 12),
              pw,
              selectedCleared ? COLOR.faint : COLOR.accentHi
            )
            let cx = px
            let cy = rect.y + (tightWell ? 17 : 22)
            if (compactClaimed) {
              drawText(ctx, firstClearLoot.map(i => i.text).join(' · '), px, cy + (tightWell ? 3 : 5), {
                size: 9.5,
                weight: 700,
                color: COLOR.faint,
                maxW: pw
              })
              cy -= tightWell ? 10 : 8
            } else {
              for (const item of firstClearLoot) {
                const estW = Math.min(pw, item.text.length * (tightWell ? 5.6 : 6.8) + (tightWell ? 28 : 38))
                if (cx > px && cx + estW > px + pw) {
                  cx = px
                  cy += chipH + (tightWell ? 3 : 4)
                }
                const cw = drawChip(ctx, cx, cy, item.text, {
                  icon: item.icon,
                  h: chipH,
                  size: chipFont,
                  color: item.color ?? COLOR.text,
                  bg: '#1c2642',
                  border: COLOR.outline
                })
                cx += cw + (tightWell ? 4 : 5)
              }
            }

            const repTop = Math.max(cy + chipH + (tightWell ? 5 : 9), rect.y + rect.height * (compactClaimed ? 0.44 : 0.52))
            const availRepH = rect.y + rect.height - repTop
            if (availRepH < chipH + 14) {
              // Inline compact summary so Replay Spoils never clips off the bottom edge on short landscape viewports
              const repLabel = challengeRewards.goldBonusPct > 0
                ? `REPLAY (+${challengeRewards.goldBonusPct}%g): `
                : 'REPLAY: '
              const repSummary = replayLoot.map(i => i.text).join(' · ')
              const lblW = Math.ceil(measureText(ctx, repLabel, 8.8, 900, true)) + 2
              const lineY = Math.min(repTop + 5, rect.y + rect.height - 9)
              drawText(ctx, repLabel, px, lineY, {
                size: 8.8,
                weight: 900,
                color: activeChallenge.tier === 'mythic' ? '#e5adff' : activeChallenge.tier === 'veteran' ? '#ffd285' : '#8fd4ff',
                display: true
              })
              drawText(ctx, repSummary, px + lblW, lineY, {
                size: 9,
                weight: 700,
                color: COLOR.text,
                maxW: Math.max(30, pw - lblW)
              })
            } else {
              drawOverline(
                ctx,
                challengeRewards.goldBonusPct > 0
                  ? `Replay Spoils (+${challengeRewards.goldBonusPct}% Gold)`
                  : 'Replay Spoils (Repeatable)',
                px,
                repTop,
                pw,
                activeChallenge.tier === 'mythic' ? '#e5adff' : activeChallenge.tier === 'veteran' ? '#ffd285' : '#8fd4ff'
              )
              let rx = px
              let ry = repTop + (tightWell ? 7 : 9)
              for (const item of replayLoot) {
                const estW = Math.min(pw, item.text.length * (tightWell ? 5.6 : 6.5) + (tightWell ? 26 : 34))
                if (rx > px && rx + estW > px + pw) {
                  rx = px
                  ry += chipH + 3
                }
                const cw = drawChip(ctx, rx, ry, item.text, {
                  icon: item.icon,
                  h: chipH,
                  size: chipFont,
                  color: item.color ?? COLOR.text,
                  bg: '#1c2642',
                  border: COLOR.outline
                })
                rx += cw + (tightWell ? 4 : 5)
              }
            }
            ctx.restore()
          }
        }
      })] : []),

      // Boss-less rematch skirmish note (ridgetop-5hr.9) OR unlock hint / modifier blurb
      ...(showOverviewBody && (isBossRematch || !hideHintForRoom) ? [boxNode({
        id: 'wm-st-hint',
        style: { height: isBossRematch ? 22 : 20 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            if (isBossRematch) {
              drawChip(ctx, rect.x + rect.width * 0.5, rect.y + 1, 'Boss Defeated · Garrison Skirmish (60% Spoils)', {
                h: 20,
                size: isCompact ? 9 : 10,
                color: '#ffe0a3',
                bg: '#3d2816',
                border: '#c78c3a',
                align: 'center'
              })
              return
            }
            drawLabel(
              ctx,
              rect,
              selectedSoon
                ? `${regionMeta.name} · ${regionMeta.tierRange} · Planned Expansion`
                : !selectedUnlocked
                  ? getStageUnlockHint(selected)
                  : selected.modifierDesc ?? `${selected.subtitle} · ${selected.enemies.length} foes`,
              {
                size: 10.5,
                weight: 700,
                color: selectedSoon ? '#f0cf99' : !selectedUnlocked ? '#ff9ea8' : COLOR.muted,
                align: 'center'
              }
            )
          }
        }
      })] : []),

      // Deploy / Replay / Coming Soon CTA (always pinned inside viewport)
      boxNode({
        id: 'cs-world-deploy',
        style: { height: deployH },
        widget: {
          type: 'button',
          label: deployLabel,
          primary: selectedUnlocked,
          disabled: !selectedUnlocked,
          onPress: () => {
            if (!selectedUnlocked) return
            triggerWorldDeployFlyIn(s, selected.id, selected.mapX, selected.mapY, () => openStory(s, selected.index, 0))
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx,
            rect,
            deployLabel,
            st,
            {
              variant: !selectedUnlocked ? 'secondary' : selectedCleared ? 'success' : 'primary',
              icon: selectedSoon ? 'hourglass' : !selectedUnlocked ? 'lock' : 'sword',
              size: isCompact ? 13 : 14
            }
          )
        }
      })
    ])

    const buildEventInspectorPanel = (ev: WorldMapEvent): LayoutNode => {
      const evRegion = WORLD_REGIONS[ev.region]
      const evBiomeName = ev.biome[0].toUpperCase() + ev.biome.slice(1)
      const isMerchant = ev.kind === 'wandering_merchant'
      const evInspH = mobile
        ? Math.min(maxInspH, isMerchant ? (h < 680 ? 298 : 326) : (h < 680 ? 278 : 302))
        : Math.min(maxInspH, isMerchant ? 430 : 444)
      const tagLabel = isMerchant ? 'RELIC CARAVAN' : ev.kind === 'goblin_ambush' ? 'ROAD BOUNTY' : 'TIMED GAUNTLET'
      const tagBg = isMerchant ? '#4a3410' : ev.kind === 'goblin_ambush' ? '#571e18' : '#351b5c'
      const tagCol = isMerchant ? COLOR.accentHi : ev.kind === 'goblin_ambush' ? '#ff9e7d' : '#dfb3ff'
      const turnsChip = `${ev.expiresAfterBattles}t LEFT`
      const evPowerRatio = squadPower / Math.max(1, ev.recommendedPower)
      const evPowerColor = evPowerRatio >= 1.0 ? COLOR.good : evPowerRatio >= 0.8 ? COLOR.accentHi : COLOR.danger

      const evEnemyCounts = new Map<EnemyArchetypeId, number>()
      if (ev.enemies) {
        for (const sp of ev.enemies) {
          evEnemyCounts.set(sp.id, (evEnemyCounts.get(sp.id) ?? 0) + 1)
        }
      }
      const evEnemyList = Array.from(evEnemyCounts.entries())

      const merchantRows: LayoutNode[] = isMerchant
        ? (ev.offers ?? []).slice(0, 3).map((offer, idx) => {
            const canAfford = !offer.purchased && camp.gold >= offer.cost
            const rarMeta = RARITY_META[offer.rarity]
            return boxNode({
              id: `cs-event-buy-${idx}`,
              style: { height: isCompact ? 46 : 62 },
              widget: {
                type: 'button',
                label: offer.purchased ? `${offer.label} (Sold)` : `Buy ${offer.label} (${offer.cost}g)`,
                disabled: !canAfford,
                onPress: () => {
                  s.audio.unlock()
                  const res = buyWorldEventOffer(s.state, ev.id, idx)
                  if (res.ok) {
                    const gain = res.equipCard
                      ? EQUIPMENT_BY_ID[res.equipCard.equipId]?.name ?? offer.label
                      : res.tacticCard
                        ? TACTIC_BY_ID[res.tacticCard.tacticId]?.name ?? offer.label
                        : res.dustGained > 0
                          ? `+${res.dustGained} Arcane Dust`
                          : `+${res.shardsGained} Hero Shards`
                    showToast(s, 
                      res.eventCleared
                        ? `Caravan Bargain: ${gain} (-${res.goldSpent}g) · Caravan departed!`
                        : `Caravan Bargain: ${gain} (-${res.goldSpent}g)`
                    )
                    if (res.eventCleared) s.selectedWorldEventId = null
                    saveNow(s)
                    s.uiDirty = true
                    s.hudRev++
                  } else if (res.reason) {
                    showToast(s, res.reason)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
                  const hot = canAfford && (st.hovered || st.focused)
                  drawPanel(ctx, rect, {
                    r: RADIUS.md,
                    lipH: 3,
                    fill: offer.purchased ? '#1a2033eb' : hot ? '#364978f2' : '#202d4ef0',
                    fillBot: offer.purchased ? '#111624f0' : '#141e38f5'
                  })
                  const padX = 10
                  const pillW = isCompact ? 68 : 78
                  const pillH = isCompact ? 24 : 28
                  const pillX = rect.x + rect.width - pillW - 8
                  const pillY = rect.y + (rect.height - pillH - 2) * 0.5
                  const textMaxW = Math.max(80, pillX - rect.x - padX - 8)

                  drawText(ctx, offer.label, rect.x + padX, rect.y + (isCompact ? 15 : 21), {
                    size: isCompact ? 11.5 : 13,
                    weight: 900,
                    color: offer.purchased ? COLOR.faint : rarMeta.hex,
                    maxW: textMaxW,
                    display: true
                  })
                  drawText(
                    ctx,
                    offer.purchased
                      ? 'Purchased · Added to Camp'
                      : offer.originalCost > offer.cost
                        ? `Was ${offer.originalCost}g · ${offer.detail}`
                        : offer.detail,
                    rect.x + padX,
                    rect.y + (isCompact ? 31 : 41),
                    {
                      size: isCompact ? 9 : 10,
                      weight: 600,
                      color: offer.purchased ? '#6e7c9e' : '#c8d6f5',
                      maxW: textMaxW
                    }
                  )
                  drawButton(
                    ctx,
                    { x: pillX, y: pillY, width: pillW, height: pillH },
                    offer.purchased ? 'SOLD' : `${offer.cost}g`,
                    { ...st, disabled: !canAfford },
                    {
                      variant: offer.purchased ? 'secondary' : canAfford ? 'primary' : 'secondary',
                      icon: offer.purchased ? 'check' : 'coin',
                      size: isCompact ? 10 : 11
                    }
                  )
                }
              }
            })
          })
        : []

      const combatLoot: { icon: IconName; text: string; color: string }[] = []
      if (ev.rewardGold > 0) combatLoot.push({ icon: 'coin', text: `+${ev.rewardGold}g Bounty`, color: COLOR.accentHi })
      if (ev.rewardDust > 0) combatLoot.push({ icon: 'sparkle', text: `+${ev.rewardDust} Dust`, color: '#7ad4ff' })
      if (ev.rewardShards > 0) combatLoot.push({ icon: 'star', text: `+${ev.rewardShards} Shards`, color: '#dfb3ff' })
      if (ev.rewardEquipRarity) {
        combatLoot.push({
          icon: 'bag',
          text: `${RARITY_META[ev.rewardEquipRarity].label} Gear`,
          color: RARITY_META[ev.rewardEquipRarity].hex
        })
      } else if (ev.kind === 'goblin_ambush') {
        combatLoot.push({ icon: 'chest', text: '2 Supply Chests', color: '#ffe484' })
      }

      return column({
        id: 'wm-inspector',
        style: mobile
          ? { anchor: 'bottom', width: inspW, height: evInspH, inset: [8, 8], padding: [8, 10], gap: 5, respectSafeArea: true }
          : shortH
            ? { anchor: 'top-right', width: inspW, height: evInspH, inset: [outerPad, inspTopInset], padding: [8, 10], gap: 5, respectSafeArea: true }
            : { anchor: 'top-right', width: inspW, height: evInspH, inset: [outerPad, inspTopInset], padding: [13, 14], gap: 8, respectSafeArea: true },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, {
            r: RADIUS.xl,
            lipH: 5,
            fill: isMerchant ? '#362d4cf2' : '#2b244bf2',
            fillBot: '#141933f6'
          })
        }
      }, [
        // Event Header + Close button
        row({ id: 'wm-ev-head-row', style: { height: isCompact ? 40 : 50, gap: 6, align: 'start' } }, [
          boxNode({
            id: 'wm-ev-head',
            style: { grow: 1, height: isCompact ? 40 : 50 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawChip(ctx, rect.x, rect.y, tagLabel, { h: 18, size: 9, color: tagCol, bg: tagBg })
                drawChip(ctx, rect.x + rect.width, rect.y, turnsChip, {
                  h: 18,
                  size: 9,
                  color: ev.expiresAfterBattles <= 1 ? '#ffffff' : COLOR.accentHi,
                  bg: ev.expiresAfterBattles <= 1 ? '#a82235' : '#1b2647',
                  icon: 'hourglass',
                  align: 'right'
                })
                drawText(ctx, ev.title, rect.x, rect.y + (isCompact ? 31 : 37), {
                  size: isCompact ? 15 : 18.5,
                  weight: 900,
                  color: '#ffffff',
                  maxW: rect.width,
                  display: true,
                  stroke: true,
                  strokeWidth: 3
                })
              }
            }
          }),
          boxNode({
            id: 'wm-ev-close',
            style: { width: vp.isTouchPrimary ? 40 : 32, height: vp.isTouchPrimary ? 40 : 32 },
            widget: {
              type: 'button',
              label: 'Close',
              onPress: () => {
                s.audio.unlock()
                dismissWorldMapInspector(s)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, '✕', st, { variant: 'ghost', size: 13 }
              )
            }
          })
        ]),

        // Event Meta Strip
        boxNode({
          id: 'wm-ev-meta',
          style: { height: isCompact ? (isMerchant ? 36 : 42) : 46 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
              drawWell(ctx, rect, RADIUS.md)
              if (isMerchant) {
                drawChip(ctx, rect.x + 8, rect.y + 6, evRegion.name, { h: 19, size: 9, color: '#fff0c2', bg: '#423015' })
                drawChip(ctx, rect.x + rect.width - 8, rect.y + 6, `Gold: ${camp.gold}g`, {
                  icon: 'coin', h: 19, size: 9.5, color: COLOR.accentHi, bg: '#18223d', align: 'right'
                })
                if (!isCompact) {
                  drawText(ctx, 'Limited-time caravan deals · Disappears when sold out or expired', rect.x + 10, rect.y + rect.height - 9, {
                    size: 9.5, weight: 700, color: '#cbd8f7', maxW: rect.width - 20
                  })
                }
              } else {
                const bw = drawDifficultyBadge(ctx, rect.x + 8, rect.y + 5, ev.difficulty, { h: 19, showLabel: true })
                drawChip(ctx, rect.x + 14 + bw, rect.y + 5, `8x6 ${evBiomeName}`, {
                  h: 19, size: 9, color: '#dce8ff', bg: '#1e2b4a'
                })
                drawText(
                  ctx,
                  `Squad Power ${squadPower} / Rec ${ev.recommendedPower} · ${evRegion.name}`,
                  rect.x + 10,
                  rect.y + rect.height - 9,
                  { size: 10, weight: 800, color: evPowerColor, maxW: rect.width - 20, display: true }
                )
              }
            }
          }
        }),

        // Merchant 3 rotating bargains OR Combat Enemy + Reward Preview
        ...(isMerchant
          ? merchantRows
          : [
              boxNode({
                id: 'wm-ev-foes',
                style: { height: isCompact ? 54 : 70 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                    drawWell(ctx, rect, RADIUS.md)
                    drawOverline(ctx, `Event Forces (${ev.enemies?.length ?? 0})`, rect.x + 10, rect.y + 11, rect.width - 20)
                    let ex = rect.x + 10
                    const ey = rect.y + (isCompact ? 18 : 22)
                    const ps = isCompact ? 30 : 38
                    for (const [eid, count] of evEnemyList) {
                      if (ex + ps > rect.x + rect.width - 8) break
                      const spec = ENEMY_SPECS[eid]
                      drawPortraitTile(ctx, ex, ey, ps, s.portraits[eid], {
                        ring: spec.isBoss ? COLOR.accent : COLOR.enemy,
                        ringW: 2,
                        bg: spec.isBoss ? '#59205e' : '#632535'
                      })
                      drawChip(ctx, ex + ps + 2, ey + ps - 13, `x${count}`, {
                        h: 14, size: 8, color: '#ffffff', bg: '#151c33', align: 'right'
                      })
                      ex += ps + 10
                    }
                  }
                }
              }),
              boxNode({
                id: 'wm-ev-rewards',
                style: { grow: 1, minHeight: isCompact ? 56 : 92 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                    drawWell(ctx, rect, RADIUS.md)
                    const px = rect.x + 10
                    const pw = rect.width - 20
                    const chipH = isCompact ? 20 : 22
                    drawOverline(
                      ctx,
                      `Bounty Spoils · Expires in ${ev.expiresAfterBattles} Battle${ev.expiresAfterBattles === 1 ? '' : 's'}`,
                      px,
                      rect.y + 12,
                      pw,
                      COLOR.accentHi
                    )
                    let cx = px
                    let cy = rect.y + 22
                    for (const item of combatLoot) {
                      const estW = Math.min(pw, item.text.length * 6.8 + 38)
                      if (cx > px && cx + estW > px + pw) {
                        cx = px
                        cy += chipH + 4
                      }
                      const cw = drawChip(ctx, cx, cy, item.text, {
                        icon: item.icon,
                        h: chipH,
                        size: isCompact ? 9.5 : 10.5,
                        color: item.color,
                        bg: '#1c2642',
                        border: COLOR.outline
                      })
                      cx += cw + 5
                    }
                  }
                }
              })
            ]),

        // Footer Actions: Back to Stage + Deploy to Event (for combat events)
        isMerchant
          ? boxNode({
              id: 'wm-event-close',
              style: { height: isPhoneTouch ? 44 : isCompact ? 30 : 34 },
              widget: {
                type: 'button',
                label: 'Back to Stage',
                onPress: () => {
                  s.selectedWorldEventId = null
                  s.uiDirty = true
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Back to Stage', st, { variant: 'secondary', icon: 'map', size: isCompact ? 11.5 : 12.5 }
                )
              }
            })
          : row({ id: 'wm-event-cta-row', style: { height: deployH, gap: 6 } }, [
              boxNode({
                id: 'wm-event-close',
                style: { width: isCompact ? 68 : 80, height: deployH },
                widget: {
                  type: 'button',
                  label: 'Stage',
                  onPress: () => {
                    s.selectedWorldEventId = null
                    s.uiDirty = true
                  },
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Stage', st, { variant: 'secondary', size: isCompact ? 11.5 : 12.5 }
                  )
                }
              }),
              boxNode({
                id: 'cs-world-deploy-event',
                style: { grow: 1, height: deployH },
                widget: {
                  type: 'button',
                  label: 'Deploy to Event',
                  primary: true,
                  onPress: () => triggerWorldDeployFlyIn(s, ev.id, ev.mapX, ev.mapY, () => launchWorldEventBattle(s, ev.id)),
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                    ctx, rect, 'Deploy to Event', st, { variant: 'primary', icon: 'sword', size: isCompact ? 13 : 14 }
                  )
                }
              })
            ])
      ])
    }

    const inspectorPanel = selectedEvent ? buildEventInspectorPanel(selectedEvent) : stageInspectorPanel

  return { narrowPhone, nextReadyMilestone, inspW, maxInspH, inspH, inspTopInset, totalMasteryStars, maxMasteryStars, nextUpcomingMilestone, inspectorPanel }
}
