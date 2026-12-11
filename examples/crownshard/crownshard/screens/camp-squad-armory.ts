import { boxNode, column, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { computeEquipmentStatDiff, formatCompactStatDelta } from '../armory-diff.ts'
import type { EquipmentStatDiff } from '../armory-diff.ts'
import { EQUIPMENT_BY_ID, HERO_MERGE_GOLD_COST, HERO_SPECS, MERGE_COPIES_REQUIRED, RARITY_META, RARITY_ORDER } from '../data.ts'
import { GEAR_SET_SPECS, bulkSalvageCommonDupes, canHeroEquipItem, canMergeHero, computeHeroStats, equipItem, findBestFitUpgrades, findEquipOwner, formatEquipDisplayName, getEffectiveHeroSkill, getEffectiveHeroTitle, getEquipCompatibilityReason, getEquipEffect, getEquipShortLockLabel, getEquipUpgradePreview, getEquipmentByUid, getHeroActiveGearSetIds, getHeroByUid, getHeroEquipFamily, getHeroEquipFamilyMeta, getHeroGearSetProgress, getHeroLineageLabel, getHeroPassive, getHeroSalvageShards, getHeroSubSpecOptions, getHeroTier4SpecOptions, getMergeCandidates, getSquadBondSummary, getUpgradedEquipSalvageYield, maxSquadSize, mergeHero, needsAnyEvolutionChoice, needsSubSpecChoice, needsTier4SpecChoice, previewBulkSalvageCommonDupes, salvageEquipCard, salvageHeroCard, selectHeroSubSpec, selectHeroTier4Spec, toggleEquipLock, toggleHeroLock, toggleSquadMember, unequipItem } from '../simulation.ts'
import type { EquipUpgradePreview } from '../simulation.ts'
import type { OwnedEquipCard, OwnedHeroCard } from '../types.ts'
import { drawButton, drawEmptyNote, drawEquipCard, drawEquipFamilyPill, drawGearSetBanner, drawHeroHeader, drawHeroRosterCard, drawIconButton, drawLabel, drawOverline, drawPassiveBanner, drawPortraitTile, drawSegmentTrack, drawSkillRow, drawSquadBondsStrip, drawStatStrip, drawSubSpecCard, drawSubSpecHeader, drawTab, drawWell, COLOR, TIER_COLOR } from '../ui-art.ts'
import type { IconName, StatStripItem } from '../ui-art.ts'
import { ARMORY_FILTERS, heroCardPortrait, saveNow, showToast, runBestFit, setCampTab, clearArmoryHover } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'
import { startAscensionFanfare, startEquipFanfare } from '../app/ceremonies.ts'

export interface CampSquadOrArmoryParams {
  s: CrownshardSession
  camp: CrownshardSession["state"]["campaign"]
  shortH: boolean
  mobile: boolean
  isPhone: boolean
  wide: boolean
  w: number
  has3StarSquadHero: boolean
  bondsUnlocked: boolean
  temperingUnlocked: boolean
  bulkSalvageUnlocked: boolean
}

export interface CampSquadOrArmoryResult {
  bodyNode: LayoutNode | null
  armorySelectedHero: OwnedHeroCard | undefined
  activeArmoryDiff: EquipmentStatDiff | null
  activeArmoryUpgradePreview: EquipUpgradePreview | null
  confirmInspectedArmoryEquip: (() => void) | null
}

export function buildCampSquadOrArmoryBody(p: CampSquadOrArmoryParams): CampSquadOrArmoryResult {
  const { s, camp, shortH, mobile, isPhone, wide, w, has3StarSquadHero, bondsUnlocked, temperingUnlocked, bulkSalvageUnlocked } = p
  let bodyNode: LayoutNode | null = null
  let armorySelectedHero: OwnedHeroCard | undefined
  let activeArmoryDiff: EquipmentStatDiff | null = null
  let activeArmoryUpgradePreview: EquipUpgradePreview | null = null
  let confirmInspectedArmoryEquip: (() => void) | null = null
    if (s.campTab === 'squad') {
      const selHero: OwnedHeroCard | undefined =
        getHeroByUid(camp, camp.selectedCampHeroUid) ?? camp.heroes[0]
      const sortedHeroes = camp.heroes.slice().sort((a, b) => {
        const aIn = camp.squadUids.includes(a.uid) ? 0 : 1
        const bIn = camp.squadUids.includes(b.uid) ? 0 : 1
        if (aIn !== bIn) return aIn - bIn
        if (b.stars !== a.stars) return b.stars - a.stars
        return a.heroId.localeCompare(b.heroId)
      })
      const perPage = shortH ? 3 : mobile ? 5 : 4
      const maxPage = Math.max(0, Math.ceil(sortedHeroes.length / perPage) - 1)
      s.rosterPage = Math.min(s.rosterPage, maxPage)
      const visibleHeroes = sortedHeroes.slice(s.rosterPage * perPage, s.rosterPage * perPage + perPage)

      const rosterButtons: LayoutNode[] = visibleHeroes.map((hero, idx) => {
        const spec = HERO_SPECS[hero.heroId]
        const effectiveTitle = getEffectiveHeroTitle(hero.heroId, hero.stars, hero.subSpecId, hero.tier4SpecId)
        const subSpecTitle = hero.stars >= 3 && hero.subSpecId ? effectiveTitle : undefined
        const needsSubSpec = needsAnyEvolutionChoice(hero)
        const inSquad = camp.squadUids.includes(hero.uid)
        const copies = getMergeCandidates(camp, hero.uid).length
        const need = hero.stars === 4 ? 0 : MERGE_COPIES_REQUIRED[hero.stars]
        const readyMerge = canMergeHero(camp, hero.uid)
        const portrait = heroCardPortrait(s, hero)
        return boxNode({
          id: `camp-hero-${idx}`,
          style: mobile ? { grow: 1, height: has3StarSquadHero ? 56 : 64 } : { height: shortH ? 42 : 48 },
          widget: {
            type: 'button',
            label: `${spec.name} (${effectiveTitle})`,
            selected: selHero?.uid === hero.uid,
            onPress: () => {
              s.audio.unlock()
              camp.selectedCampHeroUid = hero.uid
              s.ui.setScroll('camp-inspector-col', { y: 0 })
              s.ui.setScroll('camp-skills-col', { y: 0 })
              s.uiDirty = true
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawHeroRosterCard(ctx, rect, {
              hero, spec, portrait, inSquad, copies, need, readyMerge, token: mobile, subSpecTitle, needsSubSpec
            }, st)
          }
        })
      })

      const pagerNode = row({ id: 'cr-pager', hidden: maxPage === 0, style: { height: 26, gap: 6, align: 'center' } }, [
        boxNode({
          id: 'cr-prev', style: { grow: 1, height: 26 },
          widget: {
            type: 'button', label: 'Prev', disabled: s.rosterPage <= 0,
            onPress: () => { s.rosterPage--; s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Prev', st, { variant: 'ghost', size: 11 })
          }
        }),
        boxNode({
          id: 'cr-pg', style: { width: 46, height: 26 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, `${s.rosterPage + 1}/${maxPage + 1}`, { size: 11, color: COLOR.muted, align: 'center' })
          }
        }),
        boxNode({
          id: 'cr-next', style: { grow: 1, height: 26 },
          widget: {
            type: 'button', label: 'Next', disabled: s.rosterPage >= maxPage,
            onPress: () => { s.rosterPage++; s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Next', st, { variant: 'ghost', size: 11 })
          }
        })
      ])

      if (selHero) {
        const spec = HERO_SPECS[selHero.heroId]
        const stats = computeHeroStats(camp, selHero)
        const inSquad = camp.squadUids.includes(selHero.uid)
        const copies = getMergeCandidates(camp, selHero.uid).length
        const need = selHero.stars === 4 ? 0 : MERGE_COPIES_REQUIRED[selHero.stars]
        const mergeCost = selHero.stars === 4 ? 0 : HERO_MERGE_GOLD_COST[selHero.stars]
        const canMerge = canMergeHero(camp, selHero.uid)
        const weapon = getEquipmentByUid(camp, selHero.weaponUid)
        const armor = getEquipmentByUid(camp, selHero.armorUid)
        const relic = getEquipmentByUid(camp, selHero.relicUid)
        const wSpec = weapon ? EQUIPMENT_BY_ID[weapon.equipId] : undefined
        const aSpec = armor ? EQUIPMENT_BY_ID[armor.equipId] : undefined
        const rSpec = relic ? EQUIPMENT_BY_ID[relic.equipId] : undefined
        const salvageVal = RARITY_META[spec.rarity].salvage * (selHero.stars === 4 ? 8 : selHero.stars === 3 ? 4 : selHero.stars === 2 ? 2 : 1)
        const heroPortrait = heroCardPortrait(s, selHero)
        const heroGearSets = getHeroGearSetProgress(camp, selHero)

        const narrowActions = (mobile && w < 420) || (shortH && w < 720)
        const mergeLabel = selHero.stars >= 4
          ? 'Max Tier'
          : selHero.stars === 3 && needsSubSpecChoice(selHero)
            ? 'Pick 3★ Branch'
            : canMerge
              ? `Ascend (${copies}/${need}) · ${mergeCost}g`
              : copies >= need
                ? `Need ${mergeCost}g (${copies}/${need})`
                : `Merge (${copies}/${need}) · ${mergeCost}g`
        const mergeBtnText = narrowActions
          ? (selHero.stars >= 4
              ? 'Max'
              : selHero.stars === 3 && needsSubSpecChoice(selHero)
                ? '3★ Spec'
                : canMerge
                  ? `Ascend ${mergeCost}g`
                  : copies >= need
                    ? `${mergeCost}g`
                    : `Merge ${copies}/${need}`)
          : mergeLabel
        const squadLabel = inSquad ? 'Bench' : `Deploy (${camp.squadUids.length}/${maxSquadSize(camp)})`
        const squadBtnText = narrowActions && !inSquad
          ? `Deploy ${camp.squadUids.length}/${maxSquadSize(camp)}`
          : squadLabel

        const statItems: { icon: IconName; label: string; value: string; color: string }[] = [
          { icon: 'heart', label: 'HP', value: `${stats.maxHp}`, color: COLOR.good },
          { icon: 'sword', label: 'ATK', value: `${stats.atk}`, color: '#ffb36b' },
          { icon: 'shield', label: 'DEF', value: `${stats.def}`, color: '#8fc8ff' },
          { icon: 'bolt', label: 'SPD', value: `${stats.speed}`, color: '#ffe27a' },
          { icon: 'boot', label: 'MOV', value: `${stats.move}`, color: '#c4b5ff' },
          { icon: 'crit', label: 'CRIT', value: `${Math.round(stats.crit * 100)}%`, color: '#ff8da1' }
        ]

        const is3Star = selHero.stars >= 3
        const is4Star = selHero.stars >= 4
        const heroTitle = getEffectiveHeroTitle(selHero.heroId, selHero.stars, selHero.subSpecId, selHero.tier4SpecId)
        const heroLineage = getHeroLineageLabel(selHero.heroId, selHero.stars, selHero.subSpecId, selHero.tier4SpecId)
        const needsSubSpec = needsSubSpecChoice(selHero)
        const needsTier4 = needsTier4SpecChoice(selHero)
        const needsAnyEvo = needsSubSpec || needsTier4
        const headerH = is3Star && shortH ? 38 : is3Star && mobile ? 44 : shortH ? 42 : 50
        const headerNode = boxNode({
          id: 'ins-head', style: { height: headerH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawHeroHeader(ctx, rect, {
              name: spec.name,
              title: heroTitle,
              stars: selHero.stars,
              level: selHero.level,
              xp: selHero.xp,
              rarity: spec.rarity,
              power: stats.powerScore,
              portrait: heroPortrait,
              inSquad,
              locked: Boolean(selHero.locked),
              equipFamily: getHeroEquipFamily(selHero.heroId),
              gearSets: heroGearSets,
              hasSubSpec: Boolean(is3Star && selHero.subSpecId),
              needsSubSpec: needsAnyEvo
            })
          }
        })

        const statsH = is3Star && shortH ? 28 : is3Star && mobile ? 30 : shortH ? 30 : mobile ? 34 : 38
        const statsNode = boxNode({
          id: 'ins-stats', style: { height: statsH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawStatStrip(ctx, rect, statItems)
          }
        })

        const actRowH = is3Star && shortH ? 30 : is3Star && mobile ? 32 : shortH ? 32 : 36
        const actionsNode = row({ id: 'ins-actions', style: { height: actRowH, gap: mobile || shortH ? 5 : 8 } }, [
          boxNode({
            id: 'cs-merge-hero', style: { grow: narrowActions ? 1.55 : 1.4, height: actRowH },
            widget: {
              type: 'button',
              label: mergeLabel,
              primary: canMerge,
              disabled: !canMerge,
              onPress: () => {
                s.audio.unlock()
                if (mergeHero(s.state, selHero.uid)) {
                  saveNow(s)
                  s.scene.triggerCampEquipFlourish(selHero.uid, undefined, TIER_COLOR[selHero.stars])
                  startAscensionFanfare(s, selHero)
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, mergeBtnText, st, { variant: canMerge ? 'success' : 'secondary', icon: 'up', size: narrowActions ? 10.5 : 12 }
              )
            }
          }),
          boxNode({
            id: 'cs-toggle-squad', style: { grow: narrowActions ? 1.0 : 1.1, height: actRowH },
            widget: {
              type: 'button',
              label: squadLabel,
              disabled: inSquad ? camp.squadUids.length <= 1 : camp.squadUids.length >= maxSquadSize(camp),
              onPress: () => {
                s.audio.unlock()
                if (toggleSquadMember(s.state, selHero.uid)) {
                  saveNow(s)
                  s.uiDirty = true
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, squadBtnText, st, { variant: inSquad ? 'secondary' : 'primary', size: narrowActions ? 10.5 : 12 }
              )
            }
          }),
          boxNode({
            id: 'cs-lock-hero', style: { width: narrowActions ? 32 : mobile ? 36 : 40, height: actRowH },
            widget: {
              type: 'button',
              label: selHero.locked ? 'Unlock Hero' : 'Lock Hero',
              selected: Boolean(selHero.locked),
              onPress: () => {
                s.audio.unlock()
                if (toggleHeroLock(s.state, selHero.uid)) {
                  saveNow(s)
                  showToast(s, selHero.locked ? `Locked ${spec.name}.` : `Unlocked ${spec.name}.`)
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(
                ctx, rect, selHero.locked ? 'lock' : 'unlock', st, { active: Boolean(selHero.locked) }
              )
            }
          }),
          boxNode({
            id: 'cs-salvage-hero', style: { width: narrowActions ? 70 : mobile ? 78 : shortH ? 78 : 104, height: actRowH },
            widget: {
              type: 'button',
              label: selHero.locked
                ? 'Locked'
                : `+${salvageVal}g +${getHeroSalvageShards(HERO_SPECS[selHero.heroId].rarity, selHero.stars)} Shards`,
              disabled: Boolean(selHero.locked) || camp.heroes.length <= 1 || (inSquad && camp.squadUids.length <= 1),
              onPress: () => {
                s.audio.unlock()
                const heroSpec = HERO_SPECS[selHero.heroId]
                const shardsYield = getHeroSalvageShards(heroSpec.rarity, selHero.stars)
                const g = salvageHeroCard(s.state, selHero.uid)
                if (g > 0) {
                  saveNow(s)
                  showToast(s, `Salvaged ${heroSpec.name} for +${g}g & +${shardsYield} Hero Shards.`)
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, selHero.locked ? 'Locked' : `+${salvageVal}g`, st,
                selHero.locked
                  ? { variant: 'secondary', icon: 'lock', size: 10.5 }
                  : {
                      variant: 'danger',
                      icon: 'sell',
                      sub: `+${getHeroSalvageShards(HERO_SPECS[selHero.heroId].rarity, selHero.stars)} Shards`,
                      size: 10.5
                    }
              )
            }
          })
        ])

        const bestFitUpgrades = findBestFitUpgrades(camp, selHero.uid)
        const bestFitCount = bestFitUpgrades.length
        const bestFitLabel = bestFitCount > 0 ? `Best Fit (+${bestFitCount})` : 'Best Fit'
        const gearHeaderLabel = !wide && heroGearSets.length > 0
          ? heroGearSets[0].active
            ? `Equipped Gear · 2/2 ${heroGearSets[0].spec.tag}: ${heroGearSets[0].spec.perkName}`
            : `Equipped Gear · 1/2 ${heroGearSets[0].spec.tag}`
          : 'Equipped Gear'
        const gearHeaderH = 24
        const gearHeaderRow = row({ id: 'ins-eq-head', style: { height: gearHeaderH, gap: 8, align: 'center' } }, [
          boxNode({
            id: 'ins-eq-lbl', style: { grow: 1, height: gearHeaderH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawOverline(ctx, gearHeaderLabel, rect.x, rect.y + gearHeaderH * 0.5, rect.width)
            }
          }),
          boxNode({
            id: 'cs-auto-equip', style: { width: bestFitCount > 0 ? 114 : 88, height: gearHeaderH },
            widget: {
              type: 'button',
              label: bestFitLabel,
              disabled: bestFitCount === 0,
              onPress: () => {
                s.audio.unlock()
                runBestFit(s, selHero.uid)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, bestFitLabel, st, { variant: bestFitCount > 0 ? 'success' : 'secondary', icon: 'sparkle', size: 10.5 }
              )
            }
          })
        ])

        const gearH = is3Star && shortH ? 36 : is3Star && mobile ? 40 : shortH ? 40 : mobile ? 44 : 48
        const gearRow = row({ id: 'ins-eq-row', style: { height: gearH, gap: 6 } }, [
          boxNode({
            id: 'eq-slot-weapon', style: { grow: 1, height: gearH },
            widget: {
              type: 'button',
              label: wSpec ? formatEquipDisplayName(wSpec, weapon?.upgradeLevel) : 'Empty Weapon',
              onPress: () => {
                if (wSpec) { unequipItem(s.state, selHero.uid, 'weapon'); saveNow(s); s.uiDirty = true }
                else { setCampTab(s, 'armory'); s.armorySlotFilter = 'weapon'; s.uiDirty = true }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEquipCard(ctx, rect, { slot: 'weapon', spec: wSpec, upgradeLevel: weapon?.upgradeLevel, locked: Boolean(weapon?.locked) }, st)
            }
          }),
          boxNode({
            id: 'eq-slot-armor', style: { grow: 1, height: gearH },
            widget: {
              type: 'button',
              label: aSpec ? formatEquipDisplayName(aSpec, armor?.upgradeLevel) : 'Empty Armor',
              onPress: () => {
                if (aSpec) { unequipItem(s.state, selHero.uid, 'armor'); saveNow(s); s.uiDirty = true }
                else { setCampTab(s, 'armory'); s.armorySlotFilter = 'armor'; s.uiDirty = true }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEquipCard(ctx, rect, { slot: 'armor', spec: aSpec, upgradeLevel: armor?.upgradeLevel, locked: Boolean(armor?.locked) }, st)
            }
          }),
          boxNode({
            id: 'eq-slot-relic', style: { grow: 1, height: gearH },
            widget: {
              type: 'button',
              label: rSpec ? formatEquipDisplayName(rSpec, relic?.upgradeLevel) : 'Empty Relic',
              onPress: () => {
                if (rSpec) { unequipItem(s.state, selHero.uid, 'relic'); saveNow(s); s.uiDirty = true }
                else { setCampTab(s, 'armory'); s.armorySlotFilter = 'relic'; s.uiDirty = true }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEquipCard(ctx, rect, { slot: 'relic', spec: rSpec, upgradeLevel: relic?.upgradeLevel, locked: Boolean(relic?.locked) }, st)
            }
          })
        ])

        const passive = getHeroPassive(selHero.heroId)
        const passiveNode: LayoutNode | null = passive
          ? boxNode({
              id: 'ins-passive',
              style: { height: is3Star && wide ? 32 : wide ? 40 : is3Star && mobile ? 24 : shortH ? 24 : 28 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPassiveBanner(ctx, rect, passive, !wide || is3Star)
              }
            })
          : null

        const tier4Options = is4Star && selHero.subSpecId ? getHeroTier4SpecOptions(selHero.subSpecId) : null
        const subSpecOptions = is3Star && !tier4Options ? getHeroSubSpecOptions(selHero.heroId) : null
        const subSpecHeaderH = 15
        const subSpecCardH = wide ? 68 : shortH ? 54 : mobile ? 66 : 62
        const subSpecPickerNode: LayoutNode | null = tier4Options
          ? column({ id: 'sq-subspec-wrap', style: { height: subSpecHeaderH + 3 + subSpecCardH, gap: 3 } }, [
              boxNode({
                id: 'sq-subspec-hdr',
                style: { height: subSpecHeaderH },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSubSpecHeader(ctx, rect, {
                    needsChoice: needsTier4,
                    activeTitle: selHero.tier4SpecId ? heroLineage : undefined,
                    animTime: s.state.time,
                    tier: 4,
                    locked: Boolean(selHero.tier4SpecId)
                  })
                }
              }),
              row({ id: 'sq-subspec-row', style: { height: subSpecCardH, gap: 6 } }, tier4Options.map((opt, idx) => {
                const isActivePath = selHero.tier4SpecId === opt.id
                const isLockedOut = Boolean(selHero.tier4SpecId && selHero.tier4SpecId !== opt.id)
                return boxNode({
                  id: `sq-subspec-${idx}`,
                  style: { grow: 1, height: subSpecCardH },
                  widget: {
                    type: 'button',
                    label: `${opt.title} (${opt.statSummary}) — ${opt.ultimate.name}`,
                    selected: isActivePath,
                    disabled: isLockedOut || isActivePath,
                    onPress: () => {
                      s.audio.unlock()
                      if (selectHeroTier4Spec(s.state, selHero.uid, opt.id)) {
                        saveNow(s)
                        s.scene.triggerCampEquipFlourish(selHero.uid, undefined, opt.accentHex)
                        showToast(s, `${spec.name} ascended into ${opt.title} (${opt.ultimate.name})!`)
                        s.uiDirty = true
                      }
                    },
                    draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSubSpecCard(
                      ctx,
                      rect,
                      opt,
                      st,
                      { active: isActivePath, needsChoice: needsTier4, animTime: s.state.time }
                    )
                  }
                })
              }))
            ])
          : subSpecOptions
            ? column({ id: 'sq-subspec-wrap', style: { height: subSpecHeaderH + 3 + subSpecCardH, gap: 3 } }, [
                boxNode({
                  id: 'sq-subspec-hdr',
                  style: { height: subSpecHeaderH },
                  widget: {
                    type: 'panel',
                    draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSubSpecHeader(ctx, rect, {
                      needsChoice: needsSubSpec,
                      activeTitle: selHero.subSpecId ? heroLineage : undefined,
                      animTime: s.state.time,
                      tier: 3,
                      locked: Boolean(selHero.subSpecId)
                    })
                  }
                }),
                row({ id: 'sq-subspec-row', style: { height: subSpecCardH, gap: 6 } }, subSpecOptions.map((opt, idx) => {
                  const isActivePath = selHero.subSpecId === opt.id
                  const isLockedOut = Boolean(selHero.subSpecId && selHero.subSpecId !== opt.id)
                  return boxNode({
                    id: `sq-subspec-${idx}`,
                    style: { grow: 1, height: subSpecCardH },
                    widget: {
                      type: 'button',
                      label: `${opt.title} (${opt.statSummary}) — ${opt.ultimate.name}`,
                      selected: isActivePath,
                      disabled: isLockedOut || isActivePath,
                      onPress: () => {
                        s.audio.unlock()
                        if (selectHeroSubSpec(s.state, selHero.uid, opt.id)) {
                          saveNow(s)
                          s.scene.triggerCampEquipFlourish(selHero.uid, undefined, opt.accentHex)
                          showToast(s, `${spec.name} locked ${opt.title} (${opt.ultimate.name})!`)
                          s.uiDirty = true
                        }
                      },
                      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSubSpecCard(
                        ctx,
                        rect,
                        opt,
                        st,
                        { active: isActivePath, needsChoice: needsSubSpec, animTime: s.state.time }
                      )
                    }
                  })
                }))
              ])
            : null

        const skillRowH = is3Star && wide ? 34 : wide ? 42 : is3Star && shortH ? 24 : shortH ? 28 : is3Star && mobile ? 24 : mobile ? 28 : 34
        const skillNodes: LayoutNode[] = spec.skills.map((baseSkill, i) => {
          const sk = getEffectiveHeroSkill(
            selHero.heroId,
            i,
            is3Star ? selHero.subSpecId : undefined,
            is4Star ? selHero.tier4SpecId : undefined
          ) ?? baseSkill
          const unlocked = selHero.stars >= sk.tier
          return boxNode({
            id: `ins-sk-${i}`, style: { height: skillRowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSkillRow(ctx, rect, {
                tier: sk.tier,
                name: sk.name,
                desc: sk.desc,
                unlocked,
                vfx: sk.vfx,
                skillId: sk.id
              })
            }
          })
        })

        const squadBondPairs = bondsUnlocked ? getSquadBondSummary(camp) : []
        const squadBondsNodes: LayoutNode[] = bondsUnlocked
          ? [boxNode({
              id: 'camp-squad-bonds',
              style: { height: wide ? 26 : shortH ? 22 : 24 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSquadBondsStrip(
                  ctx,
                  rect,
                  squadBondPairs,
                  !wide
                )
              }
            })]
          : []

        if (mobile) {
          bodyNode = column({ id: 'camp-squad-body', style: { grow: 1, gap: is3Star ? 4 : 5 } }, [
            row({ id: 'camp-roster-row', style: { height: has3StarSquadHero ? 56 : 64, gap: 6 } }, rosterButtons),
            pagerNode,
            ...squadBondsNodes,
            column({
              id: 'camp-inspector-col',
              style: { grow: 1, gap: is3Star ? 4 : 5, padding: is3Star ? 8 : 9, overflow: 'scroll' },
              widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWell(ctx, rect) }
            }, [
              headerNode,
              statsNode,
              ...(passiveNode ? [passiveNode] : []),
              actionsNode,
              gearHeaderRow,
              gearRow,
              ...(subSpecPickerNode ? [subSpecPickerNode] : []),
              ...skillNodes
            ])
          ])
        } else if (wide || shortH) {
          // 3-column sheet for desktop AND landscape phones so skills (ins-sk-0..2) never clip below the bottom!
          const rosterW = wide ? 228 : w < 720 ? 128 : w < 860 ? 156 : 176
          const colGap = wide ? 10 : 6
          const colPad = wide ? 10 : 7
          bodyNode = row({ id: 'camp-squad-body', style: { grow: 1, gap: colGap } }, [
            column({ id: 'camp-roster-col', style: { width: rosterW, gap: wide ? 6 : 4 } }, [
              boxNode({
                id: 'cr-title', style: { height: 14 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawOverline(
                    ctx,
                    wide ? `Roster ${camp.heroes.length}  -  Squad ${camp.squadUids.length}/${maxSquadSize(camp)}` : `Squad ${camp.squadUids.length}/${maxSquadSize(camp)}`,
                    rect.x,
                    rect.y + 7,
                    rect.width
                  )
                }
              }),
              ...rosterButtons,
              spacerNode(1),
              ...(shortH ? squadBondsNodes : []),
              pagerNode
            ]),
            column({
              id: 'camp-inspector-col',
              style: { grow: shortH && w < 720 ? 1.45 : shortH ? 1.32 : 1.25, gap: wide ? 6 : 4, padding: colPad },
              widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWell(ctx, rect) }
            }, [
              headerNode,
              statsNode,
              actionsNode,
              gearHeaderRow,
              gearRow,
              ...(wide && heroGearSets.length > 0
                ? [boxNode({
                    id: 'ins-gear-sets',
                    style: { height: 24 },
                    widget: {
                      type: 'panel',
                      draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawGearSetBanner(ctx, rect, heroGearSets, false)
                    }
                  })]
                : []),
              ...(wide ? squadBondsNodes : [])
            ]),
            column({
              id: 'camp-skills-col',
              style: { grow: 0.95, gap: is3Star || shortH ? 4 : 5, padding: colPad, overflow: 'scroll' },
              widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWell(ctx, rect) }
            }, [
              ...(passiveNode ? [passiveNode] : []),
              ...(subSpecPickerNode ? [subSpecPickerNode] : []),
              boxNode({
                id: 'ins-sk-lbl', style: { height: 13 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawOverline(ctx, 'Skill Ascension', rect.x, rect.y + 6.5, rect.width)
                }
              }),
              ...skillNodes,
              ...(is3Star || shortH ? [] : [
                spacerNode(1),
                boxNode({
                  id: 'ins-sk-tip', style: { height: 15 },
                  widget: {
                    type: 'panel',
                    draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                      ctx, rect, 'Merge 3 matching copies per tier (up to 4★ Capstone)', { size: 10, color: COLOR.faint }
                    )
                  }
                })
              ])
            ])
          ])
        } else {
          // Medium tablet / landscape phone: 2 columns
          bodyNode = row({ id: 'camp-squad-body', style: { grow: 1, gap: shortH && w < 740 ? 6 : 10 } }, [
            column({ id: 'camp-roster-col', style: { width: shortH && w < 740 ? 186 : 214, gap: 5 } }, [
              boxNode({
                id: 'cr-title', style: { height: 14 },
                widget: {
                  type: 'panel',
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawOverline(
                    ctx, `Squad ${camp.squadUids.length}/${maxSquadSize(camp)}`, rect.x, rect.y + 7, rect.width
                  )
                }
              }),
              ...rosterButtons,
              spacerNode(1),
              ...squadBondsNodes,
              pagerNode
            ]),
            column({
              id: 'camp-inspector-col',
              style: { grow: 1, gap: 4, padding: shortH ? 7 : 9, overflow: 'scroll' },
              widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawWell(ctx, rect) }
            }, [
              headerNode,
              statsNode,
              ...(passiveNode ? [passiveNode] : []),
              actionsNode,
              gearHeaderRow,
              gearRow,
              ...(subSpecPickerNode ? [subSpecPickerNode] : []),
              ...skillNodes
            ])
          ])
        }
      } else {
        bodyNode = boxNode({
          id: 'camp-empty', style: { grow: 1 },
          widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, 'No heroes recruited yet.') }
        })
      }
    } else if (s.campTab === 'armory') {
      const selHero = getHeroByUid(camp, camp.selectedCampHeroUid) ?? camp.heroes[0]
      armorySelectedHero = selHero
      if (s.hoveredArmoryEquipUid && !getEquipmentByUid(camp, s.hoveredArmoryEquipUid)) {
        s.hoveredArmoryEquipUid = null
      }
      if (s.inspectedArmoryEquipUid && !getEquipmentByUid(camp, s.inspectedArmoryEquipUid)) {
        s.inspectedArmoryEquipUid = null
      }
      const previewArmoryEquipUid = s.hoveredArmoryEquipUid ?? s.inspectedArmoryEquipUid
      activeArmoryDiff = selHero && previewArmoryEquipUid
        ? computeEquipmentStatDiff(camp, selHero.uid, previewArmoryEquipUid)
        : null
      activeArmoryUpgradePreview = temperingUnlocked && previewArmoryEquipUid
        ? getEquipUpgradePreview(camp, previewArmoryEquipUid)
        : null

      const equipArmoryItem = (item: OwnedEquipCard) => {
        if (!selHero) return
        const spec = EQUIPMENT_BY_ID[item.equipId]
        const displayName = spec ? formatEquipDisplayName(spec, item.upgradeLevel) : item.equipId
        if (!canHeroEquipItem(selHero.heroId, item.equipId)) {
          const reason = getEquipCompatibilityReason(selHero.heroId, item.equipId)
          showToast(s, reason ?? `Cannot equip ${displayName} on ${HERO_SPECS[selHero.heroId].name}.`)
          return
        }
        const wasOnSel = findEquipOwner(camp, item.uid)?.uid === selHero.uid
        const setsBefore = getHeroActiveGearSetIds(camp, selHero)
        if (equipItem(s.state, selHero.uid, item.uid)) {
          s.inspectedArmoryEquipUid = item.uid
          saveNow(s)
          s.scene.triggerCampEquipFlourish(selHero.uid, item.slot, spec?.accentHex)
          const setsAfter = getHeroActiveGearSetIds(camp, selHero)
          const newSetId = setsAfter.find(id => !setsBefore.includes(id))
          const eqEff = spec ? getEquipEffect(spec.id) : null
          const baseMsg = eqEff
            ? `Equipped ${displayName} (${eqEff.name}: ${eqEff.shortLabel}) on ${HERO_SPECS[selHero.heroId].name}.`
            : `Equipped ${displayName} on ${HERO_SPECS[selHero.heroId].name}.`
          showToast(s, 
            newSetId
              ? `${baseMsg} ★ 2pc ${GEAR_SET_SPECS[newSetId].shortName}: ${GEAR_SET_SPECS[newSetId].perkName}!`
              : baseMsg
          )
          if (!wasOnSel) startEquipFanfare(s, selHero, item.equipId)
        }
      }

      if (s.inspectedArmoryEquipUid && selHero) {
        const inspectedItem = getEquipmentByUid(camp, s.inspectedArmoryEquipUid)
        if (inspectedItem && canHeroEquipItem(selHero.heroId, inspectedItem.equipId)) {
          confirmInspectedArmoryEquip = () => {
            s.audio.unlock()
            equipArmoryItem(inspectedItem)
          }
        }
      }

      const squadHeroes = camp.squadUids
        .map(uid => getHeroByUid(camp, uid))
        .filter((hero): hero is OwnedHeroCard => Boolean(hero))
      const slotMatched: OwnedEquipCard[] = camp.equipment.filter(
        e => s.armorySlotFilter === 'all' || e.slot === s.armorySlotFilter
      )
      const compatibleCount = selHero
        ? slotMatched.filter(e => canHeroEquipItem(selHero.heroId, e.equipId)).length
        : slotMatched.length
      const filtered: OwnedEquipCard[] = (
        s.armoryCompatibleFilter === 'compatible' && selHero
          ? slotMatched.filter(e => canHeroEquipItem(selHero.heroId, e.equipId))
          : slotMatched.slice()
      ).sort((a, b) => {
        if (selHero) {
          const aCompat = canHeroEquipItem(selHero.heroId, a.equipId) ? 0 : 1
          const bCompat = canHeroEquipItem(selHero.heroId, b.equipId) ? 0 : 1
          if (aCompat !== bCompat) return aCompat - bCompat
          const aOn = findEquipOwner(camp, a.uid)?.uid === selHero.uid ? 0 : 1
          const bOn = findEquipOwner(camp, b.uid)?.uid === selHero.uid ? 0 : 1
          if (aOn !== bOn) return aOn - bOn
        }
        const aSpec = EQUIPMENT_BY_ID[a.equipId]
        const bSpec = EQUIPMENT_BY_ID[b.equipId]
        const aRank = aSpec ? RARITY_ORDER.indexOf(aSpec.rarity) : -1
        const bRank = bSpec ? RARITY_ORDER.indexOf(bSpec.rarity) : -1
        if (bRank !== aRank) return bRank - aRank
        return a.equipId.localeCompare(b.equipId)
      })
      const cols = mobile ? 1 : 2
      const rowsPerPage = mobile ? 3 : shortH ? 2 : 3
      const perPage = cols * rowsPerPage
      const maxPage = Math.max(0, Math.ceil(filtered.length / perPage) - 1)
      s.armoryPage = Math.min(s.armoryPage, maxPage)
      const shown = filtered.slice(s.armoryPage * perPage, s.armoryPage * perPage + perPage)

      s.armoryEquipIdByWidget.clear()
      const itemRows: LayoutNode[] = []
      const cardH = shortH ? (activeArmoryDiff ? 38 : 42) : mobile ? 46 : 44
      for (let i = 0; i < shown.length; i += cols) {
        const slice = shown.slice(i, i + cols)
        const cards: LayoutNode[] = slice.map((item, j) => {
          const widgetId = `arm-equip-${i + j}`
          s.armoryEquipIdByWidget.set(widgetId, item.uid)
          const spec = EQUIPMENT_BY_ID[item.equipId]
          const meta = spec ? RARITY_META[spec.rarity] : RARITY_META.common
          const displayName = spec ? formatEquipDisplayName(spec, item.upgradeLevel) : item.equipId
          const salvageYield = spec
            ? getUpgradedEquipSalvageYield(spec, item.upgradeLevel)
            : { gold: meta.salvage, dust: 0 }
          const owner = findEquipOwner(camp, item.uid)
          const equippedOnSel = owner?.uid === selHero?.uid
          const isInspected = s.inspectedArmoryEquipUid === item.uid
          const compatible = selHero ? canHeroEquipItem(selHero.heroId, item.equipId) : true
          const shortLockLabel = !compatible ? getEquipShortLockLabel(item.equipId) : undefined
          const ownerLabel = owner ? HERO_SPECS[owner.heroId].name : 'Bag'
          return row({ id: `arm-card-${i + j}`, style: { grow: 1, gap: mobile ? 5 : 6 } }, [
            boxNode({
              id: widgetId, style: { grow: 1, height: cardH },
              widget: {
                type: 'button',
                label: compatible
                  ? displayName
                  : `${displayName} (${shortLockLabel ?? 'Locked'})`,
                disabled: !compatible,
                selected: compatible && (equippedOnSel || isInspected),
                onPress: () => {
                  s.audio.unlock()
                  if (!selHero || !compatible) return
                  if (equippedOnSel) {
                    s.inspectedArmoryEquipUid = item.uid
                    s.uiDirty = true
                    return
                  }
                  if (s.lastPointerType === 'touch' && !isInspected) {
                    s.inspectedArmoryEquipUid = item.uid
                    s.uiDirty = true
                    return
                  }
                  equipArmoryItem(item)
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawEquipCard(ctx, rect, {
                  slot: item.slot,
                  spec,
                  effect: spec ? getEquipEffect(spec.id) ?? undefined : undefined,
                  ownerText: equippedOnSel ? undefined : ownerLabel,
                  equippedOnSelected: equippedOnSel,
                  upgradeLevel: item.upgradeLevel,
                  locked: Boolean(item.locked),
                  incompatible: !compatible,
                  incompatibleLabel: shortLockLabel
                }, st)
              }
            }),
            boxNode({
              id: `arm-lock-${i + j}`, style: { width: mobile ? 36 : 40, height: cardH },
              widget: {
                type: 'button',
                label: item.locked ? `Unlock ${displayName}` : `Lock ${displayName}`,
                selected: Boolean(item.locked),
                onPress: () => {
                  s.audio.unlock()
                  if (toggleEquipLock(s.state, item.uid)) {
                    saveNow(s)
                    showToast(s, item.locked ? `Locked ${displayName}.` : `Unlocked ${displayName}.`)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(
                  ctx, rect, item.locked ? 'lock' : 'unlock', st, { active: Boolean(item.locked) }
                )
              }
            }),
            boxNode({
              id: `arm-sell-${i + j}`, style: { width: mobile ? 58 : 74, height: cardH },
              widget: {
                type: 'button',
                label: item.locked
                  ? 'Locked'
                  : `Salvage +${salvageYield.gold}g +${salvageYield.dust} Dust`,
                disabled: Boolean(item.locked),
                onPress: () => {
                  s.audio.unlock()
                  const dustYield = salvageYield.dust
                  const g = salvageEquipCard(s.state, item.uid)
                  if (g > 0) {
                    if (s.hoveredArmoryEquipUid === item.uid) s.hoveredArmoryEquipUid = null
                    if (s.inspectedArmoryEquipUid === item.uid) s.inspectedArmoryEquipUid = null
                    saveNow(s)
                    showToast(s, `Salvaged ${displayName} for +${g}g & +${dustYield} Arcane Dust.`)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, item.locked ? 'Locked' : `+${salvageYield.gold}g`, st,
                  item.locked
                    ? { variant: 'secondary', icon: 'lock', size: 10 }
                    : {
                        variant: 'danger',
                        sub: `+${salvageYield.dust} Dust`,
                        size: mobile ? 10 : 10.5
                      }
                )
              }
            })
          ])
        })
        while (cards.length < cols) cards.push(spacerNode(1))
        itemRows.push(row({ id: `arm-row-${i}`, style: { height: cardH, gap: 8 } }, cards))
      }

      if (itemRows.length === 0) {
        const emptyMsg = s.armoryCompatibleFilter === 'compatible' && selHero
          ? `No compatible ${getHeroEquipFamilyMeta(selHero.heroId).shortLabel} gear in this slot. Switch to All Gear or Forge.`
          : 'No equipment in this slot yet. Win battles or open Card Decks.'
        itemRows.push(boxNode({
          id: 'arm-empty', style: { height: 76 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEmptyNote(ctx, rect, emptyMsg)
          }
        }))
      }

      const armBestCount = selHero ? findBestFitUpgrades(camp, selHero.uid).length : 0
      const armBestLabel = armBestCount > 0 ? `Best Fit (+${armBestCount})` : 'Best Fit'
      const armPortrait = heroCardPortrait(s, selHero)
      const selHeroFamily = selHero ? getHeroEquipFamily(selHero.heroId) : 'universal'
      const armHeroPortraitNode = boxNode({
        id: 'arm-sel-portrait',
        style: { width: shortH ? 32 : 34, height: shortH ? 32 : 34 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPortraitTile(
            ctx, rect.x, rect.y, Math.min(rect.width, rect.height), armPortrait, {
              ring: selHero ? RARITY_META[HERO_SPECS[selHero.heroId].rarity].hex : COLOR.accent,
              ringW: 2,
              r: 8
            }
          )
        }
      })
      const armHeroStrip = row({
        id: 'arm-hero-strip',
        style: { grow: mobile ? 1 : 1.15, height: shortH ? 32 : 34, padding: 3, gap: 4 },
        widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect) }
      }, squadHeroes.map((hero, idx) => {
        const label = HERO_SPECS[hero.heroId].name.split(' ').pop() ?? HERO_SPECS[hero.heroId].name
        return boxNode({
          id: `arm-h-${idx}`, style: { grow: 1, height: shortH ? 26 : 28 },
          widget: {
            type: 'button',
            label,
            selected: selHero?.uid === hero.uid,
            onPress: () => { camp.selectedCampHeroUid = hero.uid; s.armoryPage = 0; clearArmoryHover(s, true); s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, label, st)
          }
        })
      }))
      const narrowPhone = w < 430
      const shortSlotTabs = narrowPhone || shortH
      const armFilterStrip = row({
        id: 'arm-filters',
        style: { grow: 1, height: shortH ? 32 : mobile ? 32 : 34, padding: 3, gap: 4 },
        widget: { type: 'panel', draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect) }
      }, ARMORY_FILTERS.map(slot => {
        const label = slot === 'all'
          ? 'All'
          : shortSlotTabs
            ? (slot === 'weapon' ? 'Wep' : slot === 'armor' ? 'Arm' : 'Rel')
            : slot[0].toUpperCase() + slot.slice(1)
        return boxNode({
          id: `arm-f-${slot}`, style: { grow: 1, height: shortH || mobile ? 26 : 28 },
          widget: {
            type: 'button',
            label,
            selected: s.armorySlotFilter === slot,
            onPress: () => { s.armorySlotFilter = slot; s.armoryPage = 0; clearArmoryHover(s, true); s.uiDirty = true },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(ctx, rect, label, st)
          }
        })
      }))
      const compatActive = s.armoryCompatibleFilter === 'compatible'
      const compatLabel = compatActive ? 'Compatible' : (mobile || shortH ? 'All Gear' : 'All Gear')
      const compactLandscapeArmory = shortH && w < 780
      const armCompatToggleBtn = boxNode({
        id: 'arm-compat-toggle',
        style: { width: mobile ? 96 : compactLandscapeArmory ? 74 : shortH ? 84 : 96, height: shortH ? 32 : mobile ? 32 : 34 },
        widget: {
          type: 'button',
          label: compatLabel,
          selected: compatActive,
          onPress: () => {
            s.audio.unlock()
            s.armoryCompatibleFilter = compatActive ? 'all' : 'compatible'
            s.armoryPage = 0
            clearArmoryHover(s, true)
            s.uiDirty = true
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, compatLabel, st, { variant: compatActive ? 'primary' : 'secondary', size: mobile || shortH ? 10 : 10.5 }
          )
        }
      })
      const armHeroFamilyNode = boxNode({
        id: 'arm-hero-family',
        style: mobile
          ? { grow: 1, height: 28 }
          : { width: shortH ? 96 : 112, height: shortH ? 32 : 34 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawEquipFamilyPill(ctx, rect, selHeroFamily, {
            prefix: mobile ? 'Gear: ' : undefined,
            countText: mobile ? `${compatibleCount}/${slotMatched.length}` : undefined,
            compact: isPhone
          })
        }
      })
      const armBestBtn = boxNode({
        id: 'cs-auto-equip', style: { width: mobile ? (armBestCount > 0 ? 94 : 74) : compactLandscapeArmory ? (armBestCount > 0 ? 84 : 68) : shortH ? (armBestCount > 0 ? 96 : 74) : (armBestCount > 0 ? 114 : 88), height: shortH ? 32 : 34 },
        widget: {
          type: 'button',
          label: armBestLabel,
          disabled: !selHero || armBestCount === 0,
          onPress: () => {
            s.audio.unlock()
            if (selHero) {
              clearArmoryHover(s, true)
              runBestFit(s, selHero.uid)
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, armBestLabel, st, { variant: armBestCount > 0 ? 'success' : 'secondary', icon: 'sparkle', size: mobile || shortH ? 10 : 11 }
          )
        }
      })
      const bulkPreview = previewBulkSalvageCommonDupes(camp)
      const bulkLabel = bulkPreview.count > 0
        ? mobile || shortH
          ? `Salvage ${bulkPreview.count} (+${bulkPreview.totalGold}g)`
          : `Salvage ${bulkPreview.count} (+${bulkPreview.totalGold}g +${bulkPreview.totalDust} Dust)`
        : mobile || shortH
          ? 'Salvage Dupes'
          : 'Salvage Common Dupes'
      const armBulkSalvageBtn = boxNode({
        id: 'cs-bulk-salvage',
        style: {
          width: mobile
            ? (bulkPreview.count > 0 ? 148 : 114)
            : compactLandscapeArmory
              ? (bulkPreview.count > 0 ? 104 : 88)
              : shortH
                ? (bulkPreview.count > 0 ? 132 : 104)
                : wide
                  ? (bulkPreview.count > 0 ? 210 : 156)
                  : (bulkPreview.count > 0 ? 182 : 138),
          height: mobile ? 28 : shortH ? 32 : 34
        },
        widget: {
          type: 'button',
          label: bulkLabel,
          disabled: bulkPreview.count === 0,
          onPress: () => {
            s.audio.unlock()
            const res = bulkSalvageCommonDupes(s.state)
            if (res.salvagedCount > 0) {
              if (s.hoveredArmoryEquipUid && !getEquipmentByUid(s.state.campaign, s.hoveredArmoryEquipUid)) {
                s.hoveredArmoryEquipUid = null
              }
              if (s.inspectedArmoryEquipUid && !getEquipmentByUid(s.state.campaign, s.inspectedArmoryEquipUid)) {
                s.inspectedArmoryEquipUid = null
              }
              saveNow(s)
              showToast(s, 
                res.totalDust > 0
                  ? `Salvaged ${res.salvagedCount} common ${res.salvagedCount === 1 ? 'dupe' : 'dupes'} for +${res.totalGold}g & +${res.totalDust} Arcane Dust.`
                  : `Salvaged ${res.salvagedCount} common ${res.salvagedCount === 1 ? 'dupe' : 'dupes'} for +${res.totalGold}g.`
              )
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, bulkLabel, st, { variant: bulkPreview.count > 0 ? 'danger' : 'secondary', icon: 'sell', size: mobile || shortH ? 9.5 : 10.5 }
          )
        }
      })

      const armHeroStats = selHero ? computeHeroStats(camp, selHero) : null
      const liveDiff = activeArmoryDiff && activeArmoryDiff.compatible && !activeArmoryDiff.isAlreadyEquipped ? activeArmoryDiff : null
      const armStatItems: StatStripItem[] = armHeroStats
        ? [
            {
              icon: 'heart', label: 'HP', value: `${armHeroStats.maxHp}`, color: COLOR.good,
              delta: liveDiff?.stats.maxHp.delta,
              deltaText: liveDiff && liveDiff.stats.maxHp.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.maxHp.delta) : undefined
            },
            {
              icon: 'sword', label: 'ATK', value: `${armHeroStats.atk}`, color: '#ffb36b',
              delta: liveDiff?.stats.atk.delta,
              deltaText: liveDiff && liveDiff.stats.atk.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.atk.delta) : undefined
            },
            {
              icon: 'shield', label: 'DEF', value: `${armHeroStats.def}`, color: '#8fc8ff',
              delta: liveDiff?.stats.def.delta,
              deltaText: liveDiff && liveDiff.stats.def.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.def.delta) : undefined
            },
            {
              icon: 'bolt', label: 'SPD', value: `${armHeroStats.speed}`, color: '#ffe27a',
              delta: liveDiff?.stats.speed.delta,
              deltaText: liveDiff && liveDiff.stats.speed.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.speed.delta) : undefined
            },
            {
              icon: 'boot', label: 'MOV', value: `${armHeroStats.move}`, color: '#c4b5ff',
              delta: liveDiff?.stats.move.delta,
              deltaText: liveDiff && liveDiff.stats.move.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.move.delta) : undefined
            },
            {
              icon: 'target', label: 'RNG', value: `${armHeroStats.range}`, color: '#6dd9ff',
              delta: liveDiff?.stats.range.delta,
              deltaText: liveDiff && liveDiff.stats.range.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.range.delta) : undefined
            },
            {
              icon: 'crit', label: 'CRIT', value: `${Math.round(armHeroStats.crit * 100)}%`, color: '#ff8da1',
              delta: liveDiff?.stats.crit.delta,
              deltaText: liveDiff && liveDiff.stats.crit.delta !== 0 ? formatCompactStatDelta(liveDiff.stats.crit.delta, true) : undefined
            }
          ]
        : []
      const armHeroStatsNode = armStatItems.length > 0
        ? [boxNode({
            id: 'arm-hero-stats',
            style: { height: shortH ? 28 : mobile ? 30 : 34 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawStatStrip(ctx, rect, armStatItems)
            }
          })]
        : []

      const selHeroGearSets = selHero ? getHeroGearSetProgress(camp, selHero) : []
      const armGearSetNode = selHeroGearSets.length > 0
        ? [boxNode({
            id: 'arm-gear-sets',
            style: { height: shortH ? 20 : mobile ? 22 : 24 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawGearSetBanner(ctx, rect, selHeroGearSets, mobile || shortH)
            }
          })]
        : []

      const hideArmorySubBarsForShortDiff = Boolean(shortH && activeArmoryDiff)
      const bulkSalvageNodes: LayoutNode[] = bulkSalvageUnlocked ? [armBulkSalvageBtn] : []
      bodyNode = column({ id: 'camp-armory-body', style: { grow: 1, gap: shortH ? 4 : mobile ? 5 : 6 } }, [
        ...(mobile
          ? [
              row({ id: 'arm-top-m1', style: { height: 34, gap: 5, align: 'center' } }, [armHeroPortraitNode, armHeroStrip, armBestBtn]),
              row({ id: 'arm-top-m2', style: { height: 32, gap: 5, align: 'center' } }, [armFilterStrip, armCompatToggleBtn]),
              row({ id: 'arm-top-m3', style: { height: 28, gap: 5, align: 'center' } }, [armHeroFamilyNode, ...bulkSalvageNodes])
            ]
          : compactLandscapeArmory
            ? [
                row({ id: 'arm-top-controls', style: { height: 32, gap: 4, align: 'center' } }, [armHeroStrip, armFilterStrip, armCompatToggleBtn, armBestBtn, ...bulkSalvageNodes])
              ]
            : [
                row({ id: 'arm-top-controls', style: { height: shortH ? 32 : 34, gap: shortH ? 5 : 6, align: 'center' } }, [armHeroPortraitNode, armHeroStrip, armHeroFamilyNode, armFilterStrip, armCompatToggleBtn, armBestBtn, ...bulkSalvageNodes])
              ]),
        ...(hideArmorySubBarsForShortDiff ? [] : armHeroStatsNode),
        ...(hideArmorySubBarsForShortDiff ? [] : armGearSetNode),
        ...itemRows,
        spacerNode(1),
        row({ id: 'arm-pager', hidden: maxPage === 0, style: { height: 28, gap: mobile ? 6 : 8, align: 'center' } }, [
          boxNode({
            id: 'arm-prev', style: { width: mobile ? 66 : 88, height: 28 },
            widget: {
              type: 'button', label: 'Prev', disabled: s.armoryPage <= 0,
              onPress: () => { s.armoryPage--; clearArmoryHover(s, true); s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Prev', st, { variant: 'secondary', size: 11 })
            }
          }),
          boxNode({
            id: 'arm-pg', style: { width: mobile ? 44 : 58, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, `${s.armoryPage + 1} / ${maxPage + 1}`, { size: 11, color: COLOR.muted, align: 'center' })
            }
          }),
          boxNode({
            id: 'arm-next', style: { width: mobile ? 66 : 88, height: 28 },
            widget: {
              type: 'button', label: 'Next', disabled: s.armoryPage >= maxPage,
              onPress: () => { s.armoryPage++; clearArmoryHover(s, true); s.uiDirty = true },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(ctx, rect, 'Next', st, { variant: 'secondary', size: 11 })
            }
          }),
          ...(mobile ? [] : [spacerNode(1)]),
          boxNode({
            id: 'arm-count', style: mobile ? { grow: 1, height: 28 } : { width: 120, height: 28 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, `${filtered.length} items`, { size: 11, color: COLOR.muted, align: 'right' })
            }
          })
        ])
      ])
  }
  return {
    bodyNode,
    armorySelectedHero,
    activeArmoryDiff,
    activeArmoryUpgradePreview,
    confirmInspectedArmoryEquip
  }
}
