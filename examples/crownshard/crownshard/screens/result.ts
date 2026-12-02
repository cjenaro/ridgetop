import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { CHAPTERS, EQUIPMENT_BY_ID, HERO_SPECS, PACK_BY_ID, RARITY_META, TACTIC_BY_ID } from '../data.ts'
import { CROWNLESS_DEEP_MAX_FLOOR, ENDLESS_BLESSING_BY_ID, STAGE_TIER_SPECS, abandonEndlessRun, buyPack, canBuyPack, formatAbyssFloorLabel, formatEndlessBiomeLabel, getHeroByUid, isEndlessBossWave } from '../simulation.ts'
import { drawAnimatedRevealCard, drawButton, drawDefeatBackdrop, drawEndlessBlessingCard, drawHeroXpSummaryAnimated, drawLabel, drawModal, drawPackCeremonyBackdrop, drawResultHeadlineAnimated, drawRewardRowAnimated, drawStoryHeading, drawVictoryBackdrop, drawVictoryMasteryAnimated, COLOR } from '../ui-art.ts'
import { PACK_SPIN_DURATION, PACK_FLIP_DURATION, saveNow, getViewportProfile, heroCardPortrait, pickEndlessBlessingAndAdvance, openCamp, openWorldMap, advanceAfterVictory, retryAfterDefeat } from '../app/session.ts'
import type { CrownshardSession, PackAnimState } from '../app/session.ts'
import { isPackCeremonyComplete, startPackCeremony, skipPackCeremony } from '../app/ceremonies.ts'

export type ScreenSession = CrownshardSession

  // =========================================================================
  // PACK OPENING LOTTERY CEREMONY OVERLAY
  // =========================================================================

  export function buildPackCeremonyOverlay(s: ScreenSession, w: number, h: number, anim: PackAnimState): LayoutNode {
    const mobile = w < 640
    const shortH = h < 480
    const pack = PACK_BY_ID[anim.packId]
    const allRevealed = isPackCeremonyComplete(s)
    const canBuyAgain = canBuyPack(s.state.campaign, anim.packId)
    const revealElapsed = Math.max(0, anim.elapsed - PACK_SPIN_DURATION)

    const stageW = Math.min(w - 24, 780)
    const cardH = shortH ? 170 : mobile ? 200 : 236
    const cardNodes: LayoutNode[] = anim.phase === 'reveal'
      ? anim.cards.map((card, idx) => {
          const cardPortrait = card.kind === 'hero' ? s.portraits[card.refId] : undefined
          const tacticSpec = card.kind === 'tactic' ? TACTIC_BY_ID[card.refId] : undefined
          const equipSpec = (card.kind === 'weapon' || card.kind === 'armor' || card.kind === 'relic')
            ? EQUIPMENT_BY_ID[card.refId]
            : undefined
          const enterT = Math.max(0, Math.min(1, (revealElapsed - idx * 0.08) / 0.36))
          const flipStart = anim.flipStartTimes[idx]
          const flipT = flipStart >= 0 ? Math.max(0, Math.min(1, (anim.elapsed - flipStart) / PACK_FLIP_DURATION)) : 0
          return boxNode({
            id: `pack-anim-card-${idx}`,
            style: { grow: 1, height: cardH },
            widget: {
              type: 'button',
              label: flipT >= 0.5 ? card.name : `Flip Card ${idx + 1}`,
              onPress: () => {
                if (anim.flipStartTimes[idx] < 0) {
                  anim.flipStartTimes[idx] = anim.elapsed
                  s.state.sounds.push({ kind: 'card', pitch: 1.05 + idx * 0.1 })
                  s.uiDirty = true
                }
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawAnimatedRevealCard(
                ctx,
                rect,
                {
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
                },
                { enterT, flipT, elapsed: anim.elapsed, hovered: st.hovered }
              )
            }
          })
        })
      : []

    const btnH = shortH ? 38 : 44
    return overlay({ id: 'pack-ceremony-root', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'pack-ceremony-bg',
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPackCeremonyBackdrop(ctx, rect, {
            pack,
            bestRarity: anim.bestRarity,
            elapsed: anim.elapsed,
            phase: anim.phase,
            cards: anim.cards
          })
        }
      }),
      ...(anim.phase === 'reveal' ? [
        column({
          id: 'pack-ceremony-cards',
          style: { anchor: 'center', width: stageW, height: (shortH ? 34 : 44) + cardH + (shortH ? 10 : 18), gap: shortH ? 10 : 18 }
        }, [
          boxNode({
            id: 'pack-ceremony-title',
            style: { width: stageW, height: shortH ? 34 : 44 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawStoryHeading(
                ctx,
                rect,
                pack.name,
                allRevealed ? 'Cards Unsealed!' : 'Revealing Spoils...'
              )
            }
          }),
          row({ id: 'pack-ceremony-row', style: { width: stageW, height: cardH, gap: mobile ? 6 : 12 } }, cardNodes)
        ])
      ] : []),
      row({
        id: 'pack-ceremony-actions',
        style: { anchor: 'bottom', width: Math.min(w - 24, 420), height: btnH, inset: shortH ? 12 : 26, gap: 10, respectSafeArea: true }
      }, allRevealed
        ? [
            ...(canBuyAgain ? [boxNode({
              id: 'cs-pack-again',
              style: { grow: 1, height: btnH },
              widget: {
                type: 'button',
                label: `Open Another (${pack.cost}g)`,
                onPress: () => {
                  s.audio.unlock()
                  const pulled = buyPack(s.state, anim.packId)
                  if (pulled) {
                    saveNow(s)
                    startPackCeremony(s, anim.packId, pulled)
                  }
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, `Another (${pack.cost}g)`, st, { variant: 'secondary', icon: 'cards', size: 13 }
                )
              }
            })] : []),
            boxNode({
              id: 'cs-pack-collect',
              style: { grow: 1.2, height: btnH },
              widget: {
                type: 'button',
                label: 'Collect Cards',
                primary: true,
                onPress: () => {
                  s.packAnim = null
                  s.uiDirty = true
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Collect Cards', st, { variant: 'primary', icon: 'check', size: 14 }
                )
              }
            })
          ]
        : [
            boxNode({
              id: 'cs-pack-skip',
              style: { grow: 1, height: btnH },
              widget: {
                type: 'button',
                label: 'Skip Animation',
                onPress: () => {
                  s.audio.unlock()
                  skipPackCeremony(s)
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Reveal All', st, { variant: 'secondary', icon: 'sparkle', size: 13 }
                )
              }
            })
          ])
    ])
  }

  // =========================================================================
  // VICTORY & DEFEAT MODALS (ANIMATED CELEBRATION / GRIM ATMOSPHERE)
  // =========================================================================

  export function buildResultTree(s: ScreenSession, w: number, h: number, won: boolean): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const landscapePhone = vp.isLandscapePhone || (h < 500 && w >= 620)
    const shortH = landscapePhone || h < 660
    const battle = s.state.battle
    const reward = battle?.reward
    const ch = CHAPTERS[battle?.chapterIndex ?? 0]
    const eqSpec = reward?.equipCard ? EQUIPMENT_BY_ID[reward.equipCard.equipId] : undefined
    const heroSpec = reward?.heroCard ? HERO_SPECS[reward.heroCard.heroId] : undefined
    const tacSpec = reward?.tacticCard ? TACTIC_BY_ID[reward.tacticCard.tacticId] : undefined
    const copies = reward?.heroCard
      ? s.state.campaign.heroes.filter(h => h.heroId === reward.heroCard?.heroId && h.stars === 1).length
      : 0

    const pendingRun = s.state.campaign.endlessRun
    const isResumedPendingDraft = won && !battle && Boolean(pendingRun && pendingRun.pendingDraft.length > 0)
    const endlessWaveNum = battle?.endlessWave || (isResumedPendingDraft ? (pendingRun?.currentWave ?? 1) : 0)
    const isEndlessResult = endlessWaveNum > 0
    const endlessBiomeLabel = battle
      ? formatEndlessBiomeLabel(battle.biome)
      : formatEndlessBiomeLabel(pendingRun?.lastBiome ?? 'throne')
    const pendingEndlessDraft = won && isEndlessResult
      ? (pendingRun?.pendingDraft ?? [])
      : []
    const hasBlessingDraft = pendingEndlessDraft.length > 0
    const eventTitle = reward?.worldEventTitle ?? battle?.activeWorldEventTitle
    const title = won
      ? (reward?.campaignWon
          ? 'Sunstone Crown Reforged'
          : reward?.abyssCompleted
            ? 'Crownless Deep Conquered!'
            : eventTitle
              ? 'Event Cleared!'
              : isEndlessResult
                ? `Wave ${endlessWaveNum} Cleared!`
                : 'Victory!')
      : 'Vanguard Defeated'
    const rewardTier = reward?.difficultyTier ?? battle?.difficultyTier ?? 'normal'
    const rewardMutCount = (reward?.mutators ?? battle?.mutators ?? []).length
    const challengeSubTag = rewardTier !== 'normal' || rewardMutCount > 0
      ? ` · ${STAGE_TIER_SPECS[rewardTier].label}${rewardMutCount > 0 ? ` +${rewardMutCount} Mut` : ''}`
      : (reward && !reward.firstClear && !eventTitle && endlessWaveNum === 0 && !battle?.abyssFloor ? ' · Replay' : '')
    const abyssSubTag = battle?.abyssFloor ? ` · ${formatAbyssFloorLabel(battle.abyssFloor)}` : ''
    const gauntletSubTag = battle?.gauntletMaxRounds ? ` · All ${battle.gauntletMaxRounds} Rounds Cleared` : ''
    const sub = eventTitle
      ? (won ? `${eventTitle} · Road Event Bounty` : `${eventTitle} · Regroup & Adapt`)
      : isEndlessResult
        ? (won
            ? `Endless Wave ${endlessWaveNum} · ${endlessBiomeLabel}${isEndlessBossWave(endlessWaveNum) ? ' · Boss Cleared' : ''}`
            : `Endless Wave ${endlessWaveNum} · ${endlessBiomeLabel} · Best W${s.state.campaign.endlessBest}`)
        : won
          ? `${ch.title}${abyssSubTag}${gauntletSubTag}${challengeSubTag}`
          : `${ch.title}${abyssSubTag} · Regroup & Adapt`
    const quote = isEndlessResult
      ? (won
          ? `Draft 1 of ${pendingEndlessDraft.length || 3} Run Blessings to carry into Wave ${endlessWaveNum + 1}.`
          : 'Your temporary Run Blessings have faded, but your Endless Best record remains. Regroup and begin a fresh ascent!')
      : won
        ? eventTitle
          ? (reward?.worldEventKind === 'timed_gauntlet'
              ? 'Vanguard Herald: "A commanding display of tactics! Claim your gauntlet shards and forged war spoils."'
              : 'Caravan Scout: "The road is safe again! Take this bounty gold and Arcane Dust for your swift defense."')
          : `${ch.outroSpeaker}: "${ch.outroText}"`
        : 'Return to Vanguard Camp to equip stronger gear, open booster decks, or merge 3 identical heroes to unlock Tier 2 skills.'

    const useTwoColLoot = landscapePhone && !hasBlessingDraft
    const rowH = hasBlessingDraft
      ? (landscapePhone ? 32 : shortH ? 34 : 36)
      : (landscapePhone ? 36 : shortH ? 38 : 44)
    let masteryNode: LayoutNode | null = null
    let xpNode: LayoutNode | null = null
    const lootNodes: LayoutNode[] = []
    if (won && reward) {
      const goldRollU = Math.max(0, Math.min(1, (s.resultAnimTime - 0.22) / 0.6))
      const shownGold = Math.round(reward.gold * (1 - Math.pow(1 - goldRollU, 3)))
      const rowReveal = (idx: number) => Math.max(0, Math.min(1, (s.resultAnimTime - (0.28 + idx * 0.16)) / 0.34))

      let rIdx = 0
      if (reward.masteryEarned) {
        const mastery = reward.masteryEarned
        const mIdx = rIdx++
        masteryNode = boxNode({
          id: 'res-mastery',
          style: { height: landscapePhone ? 44 : shortH ? 48 : 58 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawVictoryMasteryAnimated(
              ctx, rect, mastery, rowReveal(mIdx)
            )
          }
        })
      }
      const goldIdx = rIdx++
      lootNodes.push(
        boxNode({
          id: 'res-gold', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
              icon: 'coin',
              title: `+${shownGold} Gold`,
              detail: `Treasury total: ${s.state.campaign.gold}g`,
              color: COLOR.accentHi,
              badge: reward.worldEventId
                ? 'EVENT BOUNTY'
                : reward.firstClear
                  ? 'FIRST CLEAR'
                  : rewardTier !== 'normal'
                    ? STAGE_TIER_SPECS[rewardTier].label.toUpperCase()
                    : rewardMutCount > 0
                      ? 'MUTATED'
                      : 'REPLAY'
            }, rowReveal(goldIdx))
          }
        })
      )
      if ((reward.bonusDust ?? 0) > 0 || (reward.bonusShards ?? 0) > 0) {
        const bonusIdx = rIdx++
        const bDust = reward.bonusDust ?? 0
        const bShards = reward.bonusShards ?? 0
        lootNodes.push(
          boxNode({
            id: 'res-challenge-materials', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
                icon: 'sparkle',
                title: `+${bDust} Dust · +${bShards} Shards`,
                detail: `Forge spoils · Dust ${s.state.campaign.dust} · Shards ${s.state.campaign.shards}`,
                color: rewardTier === 'mythic' ? '#e5adff' : '#a3f7d0',
                badge: reward.worldEventId
                  ? 'EVENT SPOILS'
                  : rewardTier === 'mythic' ? 'MYTHIC BONUS' : rewardTier === 'veteran' ? 'HEROIC BONUS' : 'MUTATOR BONUS'
              }, rowReveal(bonusIdx))
            }
          })
        )
      }
      if (reward.equipCard && eqSpec) {
        const eqIdx = rIdx++
        lootNodes.push(
          boxNode({
            id: 'res-eq', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
                icon: 'bag',
                title: eqSpec.name,
                detail: eqSpec.desc,
                color: RARITY_META[eqSpec.rarity].hex,
                badge: reward.firstClear ? `1x ${RARITY_META[eqSpec.rarity].short}` : RARITY_META[eqSpec.rarity].label
              }, rowReveal(eqIdx))
            }
          })
        )
      }
      if (reward.heroCard && heroSpec) {
        const hIdx = rIdx++
        const heroId = reward.heroCard.heroId
        lootNodes.push(
          boxNode({
            id: 'res-hero', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
                portrait: s.portraits[heroId],
                title: `${heroSpec.name} (${heroSpec.title})`,
                detail: `Copies: ${copies}/3`,
                color: '#9ff0c4',
                badge: copies >= 3 ? 'READY TO MERGE' : reward.firstClear ? 'ONE-TIME' : 'REPLAY DROP'
              }, rowReveal(hIdx))
            }
          })
        )
      }
      if (reward.tacticCard && tacSpec) {
        const tIdx = rIdx++
        lootNodes.push(
          boxNode({
            id: 'res-tac', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
                icon: 'cards',
                title: tacSpec.name,
                detail: tacSpec.desc,
                color: RARITY_META[tacSpec.rarity].hex,
                badge: 'TACTIC'
              }, rowReveal(tIdx))
            }
          })
        )
      }
      if (reward.heroXpGains.length > 0) {
        const xpIdx = rIdx++
        const xpPortraits: Record<string, HTMLCanvasElement | undefined> = {}
        for (const g of reward.heroXpGains) {
          const ownedHero = getHeroByUid(s.state.campaign, g.uid)
          xpPortraits[g.uid] = ownedHero ? heroCardPortrait(s, ownedHero) : s.portraits[g.heroId]
        }
        xpNode = boxNode({
          id: 'res-xp', style: { height: landscapePhone ? 54 : shortH ? 58 : 70 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawHeroXpSummaryAnimated(
              ctx, rect, reward.heroXpGains, xpPortraits, rowReveal(xpIdx)
            )
          }
        })
      }
      if (reward.bondRankUps && reward.bondRankUps.length > 0) {
        const bIdx = rIdx++
        const firstBond = reward.bondRankUps[0]
        const bondTitle = reward.bondRankUps.length === 1
          ? `Bond R${firstBond.newRank}: ${firstBond.nameA} ♥ ${firstBond.nameB}`
          : `${reward.bondRankUps.length} Hero Bonds Forged!`
        const bondDetail = reward.bondRankUps.length === 1
          ? `${firstBond.rankTitle} · +5% Assist${firstBond.newRank >= 3 ? ', +10% Pincer' : firstBond.newRank >= 2 ? ', +5% Crit' : ''} & Banter`
          : reward.bondRankUps.slice(0, 3).map(b => `${b.nameA} ♥ ${b.nameB} R${b.newRank}`).join(' · ')
        lootNodes.push(boxNode({
          id: 'res-bonds', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
              icon: 'heart',
              title: bondTitle,
              detail: bondDetail,
              color: firstBond.newRank >= 3 ? '#ffd978' : '#ff8ec4',
              badge: `♥ R${firstBond.newRank}`
            }, rowReveal(bIdx))
          }
        }))
      }
      if (reward.unlockedSlot4) {
        const sIdx = rIdx++
        lootNodes.push(boxNode({
          id: 'res-slot4', style: { grow: useTwoColLoot ? 1 : 0, height: rowH },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawRewardRowAnimated(ctx, rect, {
              icon: 'users',
              title: '4th Squad Slot Unlocked',
              detail: 'Deploy four heroes together from Vanguard Camp.',
              color: COLOR.ap,
              badge: 'ONE-TIME'
            }, rowReveal(sIdx))
          }
        }))
      }
    }

    const rewardRows: LayoutNode[] = []
    if (masteryNode) rewardRows.push(masteryNode)
    if (useTwoColLoot && lootNodes.length >= 2) {
      for (let i = 0; i < lootNodes.length; i += 2) {
        const pair = lootNodes.slice(i, i + 2)
        if (pair.length === 2) {
          rewardRows.push(row({ id: `res-loot-row-${i}`, style: { height: rowH, gap: 6 } }, pair))
        } else {
          // Unpaired trailing row sits directly in the vertical column, so clear grow
          const solo = pair[0]
          rewardRows.push({ ...solo, style: { ...solo.style, grow: 0 } })
        }
      }
    } else {
      for (const node of lootNodes) {
        rewardRows.push(useTwoColLoot ? { ...node, style: { ...node.style, grow: 0 } } : node)
      }
    }
    if (xpNode) rewardRows.push(xpNode)

    const btnH = landscapePhone ? 40 : shortH ? 42 : 44
    const blessingCardH = landscapePhone ? 126 : shortH ? 132 : 164
    const blessingDraftNodes: LayoutNode[] = hasBlessingDraft
      ? [
          boxNode({
            id: 'res-blessing-header',
            style: { height: 18 },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                ctx,
                rect,
                `DRAFT 1 OF ${pendingEndlessDraft.length} RUN BLESSINGS · WAVE ${endlessWaveNum + 1}`,
                { size: 10.5, weight: 900, color: COLOR.accentHi, align: 'center', display: true, spacing: 0.8 }
              )
            }
          }),
          row(
            { id: 'res-blessings', style: { height: blessingCardH, gap: shortH ? 6 : 8 } },
            pendingEndlessDraft.slice(0, 3).map((bId, idx) => {
              const spec = ENDLESS_BLESSING_BY_ID[bId]
              return boxNode({
                id: `cs-blessing-${idx}`,
                style: { grow: 1, height: blessingCardH },
                widget: {
                  type: 'button',
                  label: `${spec.name}: ${spec.desc}`,
                  onPress: () => pickEndlessBlessingAndAdvance(s, bId),
                  draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) =>
                    drawEndlessBlessingCard(ctx, rect, spec, st, shortH || w < 560)
                }
              })
            })
          )
        ]
      : []

    const displayRewardRows = hasBlessingDraft ? rewardRows.slice(0, shortH ? 1 : h >= 680 ? 3 : 2) : rewardRows
    const safeHoriz = vp.safeArea.left + vp.safeArea.right
    const modalW = Math.min(
      w - Math.max(20, safeHoriz + 16),
      landscapePhone ? (hasBlessingDraft ? 680 : 720) : (hasBlessingDraft ? 592 : 512)
    )
    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'res-scrim',
        transition: { preset: 'fade', spring: 'gentle' },
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => won
            ? drawVictoryBackdrop(ctx, rect, s.resultAnimTime)
            : drawDefeatBackdrop(ctx, rect, s.resultAnimTime)
        }
      }),
      column({
        id: 'res-modal',
        transition: { preset: 'pop', spring: 'bouncy', scale: 0.9 },
        style: {
          anchor: 'center',
          width: modalW,
          padding: landscapePhone ? [10, 14] : shortH ? 14 : hasBlessingDraft ? 18 : 24,
          gap: landscapePhone ? 5 : shortH ? 7 : hasBlessingDraft ? 9 : 12,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, won ? COLOR.accent : COLOR.enemy)
        }
      }, [
        boxNode({
          id: 'res-title', style: { height: landscapePhone ? 46 : shortH ? 50 : 60 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawResultHeadlineAnimated(ctx, rect, title, sub, won, s.resultAnimTime)
          }
        }),
        ...((shortH && won) || hasBlessingDraft ? [] : [boxNode({
          id: 'res-story', style: { height: shortH ? 40 : 50 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
              ctx, rect, quote, { size: 12.5, weight: 500, color: COLOR.muted, align: 'center', wrap: true, lineHeight: 16.5 }
            )
          }
        })]),
        ...displayRewardRows,
        ...blessingDraftNodes,
        row({ id: 'res-btns', style: { height: btnH, gap: 8 } }, won ? (hasBlessingDraft ? [
          boxNode({
            id: 'cs-victory-camp', style: { grow: 1, height: btnH },
            widget: {
              type: 'button', label: 'Camp', onPress: () => openCamp(s, 'squad'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Camp', st, { variant: 'secondary', icon: 'camp', size: 13 }
              )
            }
          }),
          boxNode({
            id: 'cs-victory-abandon-run', style: { grow: 1, height: btnH },
            widget: {
              type: 'button', label: 'End Run', onPress: () => {
                abandonEndlessRun(s.state)
                saveNow(s)
                openWorldMap(s)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'End Run', st, { variant: 'secondary', icon: 'map', size: 13 }
              )
            }
          })
        ] : [
          boxNode({
            id: 'cs-victory-camp', style: { grow: 1, height: btnH },
            widget: {
              type: 'button', label: 'Camp', onPress: () => openCamp(s, 'squad'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Camp', st, { variant: 'secondary', icon: 'camp', size: 13 }
              )
            }
          }),
          boxNode({
            id: 'cs-victory-next', style: { grow: 1.4, height: btnH },
            widget: {
              type: 'button',
              label: (s.state.battle?.endlessWave ?? 0) > 0
                ? 'Next Wave'
                : (s.state.battle?.abyssFloor && s.state.battle.abyssFloor < CROWNLESS_DEEP_MAX_FLOOR)
                  ? `Floor ${s.state.battle.abyssFloor + 1}`
                  : 'World Map',
              primary: true,
              onPress: () => advanceAfterVictory(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
                const nextBtnLabel = (s.state.battle?.endlessWave ?? 0) > 0
                  ? 'Next Wave'
                  : (s.state.battle?.abyssFloor && s.state.battle.abyssFloor < CROWNLESS_DEEP_MAX_FLOOR)
                    ? `Floor ${s.state.battle.abyssFloor + 1}`
                    : 'World Map'
                const nextBtnIcon = ((s.state.battle?.endlessWave ?? 0) > 0 || (s.state.battle?.abyssFloor && s.state.battle.abyssFloor < CROWNLESS_DEEP_MAX_FLOOR))
                  ? 'arrow-right'
                  : 'map'
                drawButton(ctx, rect, nextBtnLabel, st, { variant: 'primary', icon: nextBtnIcon, size: 14 })
              }
            }
          })
        ]) : [
          boxNode({
            id: 'cs-world-map', style: { grow: 1, height: btnH },
            widget: {
              type: 'button', label: 'World Map', onPress: () => openWorldMap(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'World Map', st, { variant: 'secondary', icon: 'map', size: 12.5 }
              )
            }
          }),
          boxNode({
            id: 'cs-victory-camp', style: { grow: 1, height: btnH },
            widget: {
              type: 'button', label: 'Camp', onPress: () => openCamp(s, 'squad'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Camp', st, { variant: 'secondary', icon: 'camp', size: 12.5 }
              )
            }
          }),
          boxNode({
            id: 'cs-defeat-retry', style: { grow: 1.2, height: btnH },
            widget: {
              type: 'button', label: isEndlessResult ? 'New Run' : 'Retry', primary: true, onPress: () => retryAfterDefeat(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, isEndlessResult ? 'New Run' : 'Retry', st, { variant: 'primary', icon: 'play', size: 13.5 }
              )
            }
          })
        ])
      ])
    ])
  }
