import { boxNode, column, overlay, row } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { CHAPTERS, DIFFICULTY_META, EQUIPMENT_BY_ID, HERO_SPECS, PLAYABLE_CHAPTERS, RARITY_META } from '../data.ts'
import { STAGE_TIER_SPECS, areDiscoveryTipsEnabled, computeChallengeRewards, formatAbyssFloorLabel, formatEndlessBiomeLabel, getChapterObjectiveSummary, getCrownlessDeepFloorSpec, getSelectedCrownlessDeepFloor, isCrownlessDeepStage, isEndlessBossWave, isStageCleared, isActionCameraEnabled } from '../simulation.ts'
import { drawButton, drawControlHints, drawDevVersionPill, drawLabel, drawLetterbox, drawLootRow, drawModal, drawSettingRow, drawSheet, drawSpeakerPortrait, drawStoryHeading, drawTitleCard, drawTitleLogo, COLOR, TYPE } from '../ui-art.ts'
import type { IconName } from '../ui-art.ts'
import { formatDevVersionLabel } from '../ota-ui.ts'
import { TITLE_HINTS_TOUCH, TITLE_HINTS, SPEAKER_PORTRAIT, getViewportProfile, formatResumableBattleLabel, resumeSavedBattle, discardResumableBattle, startCampaign, startNewArenaCampaign, onPressDevVersionPill, openArenaCampaignMap, openArenaCampaignStage, ensureArenaCampaign, openWorldMap, launchBattle, setScreen, showToast, togglePerfOverlay, toggleMusic, toggleMute, toggleActionCameraSetting, toggleDiscoveryTipsSetting, resetDiscoveryTipsNow, retreatFromBattle } from '../app/session.ts'
import { ARENA_CAMPAIGN_STAGES } from '../arena-campaign.ts'
import type { CrownshardSession } from '../app/session.ts'
import { getStageChallenge } from '../app/world-map-controller.ts'

export type ScreenSession = CrownshardSession

const TITLE_HINTS_ARENA: readonly (readonly [string, string])[] = [
  ['Arrows / Click', 'Cursor / Move'],
  ['Enter / 1-4', 'Act / Skills'],
  ['[ / ]', 'Snap 90°'],
  ['Space / F', 'Wait / Face']
]

let tipsResetFeedbackUntil = 0
let newCampaignConfirmUntil = 0

function isNewCampaignConfirmActive(): boolean {
  return Date.now() < newCampaignConfirmUntil
}

function onPressNewArenaCampaign(s: ScreenSession): void {
  if (isNewCampaignConfirmActive()) {
    newCampaignConfirmUntil = 0
    startNewArenaCampaign(s)
    return
  }
  newCampaignConfirmUntil = Date.now() + 3500
  showToast(s, 'Click again to reset progress and start from Stage 1')
  s.uiDirty = true
  if (typeof s.hudRev === 'number') s.hudRev++
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    window.setTimeout(() => {
      if (!isNewCampaignConfirmActive()) {
        s.uiDirty = true
        if (typeof s.hudRev === 'number') s.hudRev++
      }
    }, 3550)
  }
}

function triggerReplayTutorialsFeedback(s: ScreenSession): void {
  resetDiscoveryTipsNow(s)
  tipsResetFeedbackUntil = Date.now() + 2000
  showToast(s, 'Tutorials reset!')
  s.uiDirty = true
  if (typeof s.hudRev === 'number') s.hudRev++
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    window.setTimeout(() => {
      s.uiDirty = true
      if (typeof s.hudRev === 'number') s.hudRev++
    }, 2050)
  }
}

function isTipsResetFeedbackActive(): boolean {
  return Date.now() < tipsResetFeedbackUntil
}

  // =========================================================================
  // TITLE SCREEN
  // =========================================================================

  export function buildTitleTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const mobile = vp.isPortraitPhone
    const narrow = w < 480
    const shortH = vp.isLandscapePhone || h < 480
    const touchTargets = vp.isPhone || vp.isTouchPrimary
    const compactDesktop = !shortH && !narrow && !touchTargets
    const hasBattleSave = Boolean(s.resumableBattle)
    const hasSave = hasBattleSave || Boolean(s.existingSave && (s.existingSave.campaign.battlesWon > 0 || s.existingSave.campaign.packsOpened > 0))
    const playLabel = hasSave
      ? `Continue (${s.state.campaign.clearedStageIds.length}/${PLAYABLE_CHAPTERS.length})`
      : 'Begin Campaign'
    const resumeLabel = s.resumableBattle
      ? formatResumableBattleLabel(s, s.resumableBattle, mobile || shortH)
      : ''

    const logoH = shortH
      ? Math.min(104, Math.round(h * 0.28))
      : narrow
        ? Math.min(108, Math.round(h * 0.14))
        : compactDesktop
          ? Math.min(118, Math.round(h * 0.17))
          : Math.min(132, Math.round(h * 0.2))
    const cardW = narrow
      ? Math.min(w - 20, 440)
      : Math.min(w - 28, shortH ? (s.arenaSupported ? 560 : 460) : 560)
    const btnH = touchTargets ? 44 : compactDesktop ? 42 : 46
    const settingH = touchTargets ? 44 : compactDesktop ? 32 : 40
    const devVersionLabel = formatDevVersionLabel(s.otaState.status, {
      isLocalWeb: s.isLocalWebHost,
      checking: s.otaState.checking
    })
    const tipsResetActive = isTipsResetFeedbackActive()

    const settingButton = (
      id: string,
      label: string,
      drawTitle: string,
      icon: IconName,
      on: boolean,
      onPress: () => void,
      fullWidth = false
    ): LayoutNode => boxNode({
      id, style: fullWidth ? { height: settingH } : { grow: 1, height: settingH },
      widget: {
        type: 'button',
        label,
        onPress,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
          ctx, rect, drawTitle, icon, on, st
        )
      }
    })

    const shardProgress = s.arenaSupported ? s.arenaCampaign?.progress : null
    const shardClearedCount = shardProgress?.clearedStageIds.length ?? 0
    const hasShardProgress = Boolean(
      shardProgress && (shardProgress.clearedStageIds.length > 0 || shardProgress.openedPackCount > 0 || shardProgress.gold > 0)
    )
    const shardPrimaryLabel = hasShardProgress
      ? `Continue (${shardClearedCount}/${ARENA_CAMPAIGN_STAGES.length})`
      : 'Shard Campaign'

    const tipsResetButton = (height: number, grow?: number): LayoutNode => boxNode({
      id: 'cs-tips-reset',
      style: grow !== undefined ? { grow, height } : { height },
      widget: {
        type: 'button',
        label: tipsResetActive ? 'Tutorials reset!' : 'Replay Tutorials',
        onPress: () => triggerReplayTutorialsFeedback(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          tipsResetActive ? 'Tutorials reset!' : 'Replay Tutorials',
          st,
          {
            variant: tipsResetActive ? 'success' : 'secondary',
            icon: tipsResetActive ? 'check' : undefined,
            size: compactDesktop ? 11.5 : 12.5
          }
        )
      }
    })

    const devVersionButton = (label: string, height: number, grow?: number): LayoutNode => boxNode({
      id: 'cs-dev-version',
      style: grow !== undefined ? { grow, height } : { height },
      widget: {
        type: 'button',
        label,
        onPress: () => onPressDevVersionPill(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawDevVersionPill(
          ctx, rect, label, st, { highlight: Boolean(s.otaState.pending) }
        )
      }
    })

    const shardSettings: LayoutNode[] = []
    let devVersionInline = false
    if (s.arenaSupported) {
      if (narrow) {
        shardSettings.push(
          settingButton('cs-music', 'Music', 'Music', 'music', s.audio.isMusicEnabled(), () => toggleMusic(s), true),
          settingButton('cs-mute', 'Audio', 'Master Audio', s.audio.isMuted() ? 'mute' : 'volume', !s.audio.isMuted(), () => toggleMute(s), true),
          settingButton('cs-tips-toggle', 'Tutorials', 'Tutorials', 'sparkle', areDiscoveryTipsEnabled(s.state.campaign), () => toggleDiscoveryTipsSetting(s), true),
          settingButton('cs-setting-action-camera', 'Action Camera', 'Action Camera', 'target', isActionCameraEnabled(s.state.campaign), () => toggleActionCameraSetting(s), true)
        )
        if (!shortH) {
          shardSettings.push(tipsResetButton(settingH))
        }
      } else {
        shardSettings.push(
          row({ id: 't-settings-a', style: { height: settingH, gap: 6 } }, [
            settingButton('cs-music', 'Music', 'Music', 'music', s.audio.isMusicEnabled(), () => toggleMusic(s)),
            settingButton('cs-mute', 'Audio', 'Master Audio', s.audio.isMuted() ? 'mute' : 'volume', !s.audio.isMuted(), () => toggleMute(s))
          ]),
          row({ id: 't-settings-b', style: { height: settingH, gap: 6 } }, [
            settingButton('cs-tips-toggle', 'Tutorials', 'Tutorials', 'sparkle', areDiscoveryTipsEnabled(s.state.campaign), () => toggleDiscoveryTipsSetting(s)),
            settingButton('cs-setting-action-camera', 'Action Camera', 'Action Camera', 'target', isActionCameraEnabled(s.state.campaign), () => toggleActionCameraSetting(s))
          ])
        )
        if (!shortH) {
          if (compactDesktop && devVersionLabel) {
            devVersionInline = true
            shardSettings.push(row({ id: 't-settings-c', style: { height: 28, gap: 6 } }, [
              tipsResetButton(28, 1),
              devVersionButton(devVersionLabel, 28, 1)
            ]))
          } else {
            shardSettings.push(row({ id: 't-settings-c', style: { height: settingH, gap: 6 } }, [
              tipsResetButton(settingH, 1)
            ]))
          }
        }
      }
    }

    const shardCampaignBtn = (fullWidth: boolean): LayoutNode => boxNode({
      id: 'cs-arena-campaign',
      style: fullWidth ? { height: btnH } : { grow: 1.5, height: btnH },
      widget: {
        type: 'button',
        label: shardPrimaryLabel,
        primary: true,
        onPress: () => {
          const ctrl = ensureArenaCampaign(s)
          const started = ctrl.progress.clearedStageIds.length > 0 || ctrl.progress.openedPackCount > 0 || ctrl.progress.gold > 0
          if (started) openArenaCampaignMap(s)
          else openArenaCampaignStage(s, 'border_watch')
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx, rect, shardPrimaryLabel, st, { variant: 'primary', icon: hasShardProgress ? 'map' : 'play', size: shortH ? 14 : 15 }
        )
      }
    })

    const shardMapBtn = (fullWidth: boolean): LayoutNode => boxNode({
      id: 'cs-arena-map-shortcut',
      style: fullWidth ? { height: btnH } : { grow: 1, height: btnH },
      widget: {
        type: 'button',
        label: 'Campaign Map',
        onPress: () => openArenaCampaignMap(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx, rect, 'Campaign Map', st, { variant: 'secondary', icon: 'map', size: shortH ? 12.5 : 13 }
        )
      }
    })

    const confirmNewActive = isNewCampaignConfirmActive()
    const newCampaignLabel = confirmNewActive ? 'Confirm New?' : 'New Campaign'
    const shardNewBtn = (grow: number): LayoutNode => boxNode({
      id: 'cs-arena-new',
      style: { grow, height: btnH },
      widget: {
        type: 'button',
        label: newCampaignLabel,
        onPress: () => onPressNewArenaCampaign(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          newCampaignLabel,
          st,
          {
            variant: confirmNewActive ? 'danger' : 'secondary',
            icon: confirmNewActive ? 'retreat' : 'auto',
            size: shortH ? 12 : 12.5
          }
        )
      }
    })

    const shardActionNodes: LayoutNode[] = narrow
      ? (hasShardProgress
        ? [
            shardCampaignBtn(true),
            row({ id: 't-shard-secondary', style: { height: btnH, gap: 8 } }, [
              shardMapBtn(false),
              shardNewBtn(1)
            ])
          ]
        : [shardCampaignBtn(true), shardMapBtn(true)])
      : [
          row(
            { id: 't-shard-actions', style: { height: btnH, gap: 8 } },
            hasShardProgress
              ? [shardCampaignBtn(false), shardMapBtn(false), shardNewBtn(0.95)]
              : [shardCampaignBtn(false), shardMapBtn(false)]
          )
        ]

    const showDesc = !shortH && (!narrow || h >= 680)
    const desktopHints = s.arenaSupported ? TITLE_HINTS_ARENA : TITLE_HINTS

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'title-banner',
        style: { anchor: 'top', width: Math.min(w - 24, 580), height: logoH, inset: shortH ? 8 : narrow ? 12 : compactDesktop ? 14 : 18, respectSafeArea: true },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTitleLogo(ctx, rect)
        }
      }),
      column({
        id: 'title-card',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 26, exit: false },
        style: {
          anchor: 'bottom',
          width: cardW,
          inset: shortH ? 10 : narrow ? 10 : compactDesktop ? 12 : 16,
          padding: shortH ? [10, 14] : narrow ? [10, 12] : compactDesktop ? [10, 14] : [14, 16],
          gap: shortH ? 6 : narrow ? 6 : compactDesktop ? 6 : 10,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawTitleCard(ctx, rect)
        }
      }, [
        ...(showDesc ? [boxNode({
          id: 't-desc',
          style: { height: narrow ? 38 : compactDesktop ? 26 : 34 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
              ctx,
              rect,
              s.arenaSupported
                ? 'Read telegraphed beams, shove foes into chasms, bend rays with Prisms, and chain Pulse blasts.'
                : 'Tactical grid combat meets deckbuilding. Collect relic gear, unseal card packs, and ascend heroes to Tier 3.',
              { size: compactDesktop ? 11.5 : 12, weight: 500, color: COLOR.muted, align: 'center', wrap: true, lineHeight: compactDesktop ? 13.5 : 15.5 }
            )
          }
        })] : []),
        ...(!s.arenaSupported && hasBattleSave ? [row({ id: 't-resume', style: { height: btnH, gap: 8 } }, [
          boxNode({
            id: 'cs-resume-battle', style: { grow: 2.5, height: btnH },
            widget: {
              type: 'button',
              label: resumeLabel,
              primary: true,
              onPress: () => resumeSavedBattle(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, resumeLabel, st, { variant: 'primary', icon: 'sword', size: shortH || mobile ? 12.5 : 13.5 }
              )
            }
          }),
          boxNode({
            id: 'cs-abandon-battle', style: { grow: 1, height: btnH },
            widget: {
              type: 'button',
              label: 'Abandon',
              onPress: () => discardResumableBattle(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Abandon', st, { variant: 'danger', icon: 'retreat', size: shortH || mobile ? 12 : 12.5 }
              )
            }
          })
        ])] : []),
        ...(s.arenaSupported ? [...shardActionNodes, ...shardSettings] : [row({ id: 't-actions', style: { height: btnH, gap: 10 } }, [
          boxNode({
            id: 'cs-play', style: { grow: 1.5, height: btnH },
            widget: {
              type: 'button',
              label: playLabel,
              primary: !hasBattleSave,
              onPress: () => startCampaign(s, false),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, playLabel, st, {
                  variant: hasBattleSave ? 'secondary' : 'primary',
                  icon: hasBattleSave ? 'map' : 'play',
                  size: shortH ? 14 : 15
                }
              )
            }
          }),
          boxNode({
            id: 'cs-new', hidden: !hasSave, style: { grow: 0.9, height: btnH },
            widget: {
              type: 'button',
              label: 'New Run',
              onPress: () => startCampaign(s, true),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'New Run', st, { variant: 'secondary', size: 13 }
              )
            }
          })
        ])]),
        ...(devVersionLabel && !devVersionInline ? [devVersionButton(devVersionLabel, touchTargets ? 44 : 24)] : []),
        ...(mobile || shortH || narrow ? [] : [boxNode({
          id: 't-help',
          style: { height: 18 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawControlHints(ctx, rect, vp.isTouchPrimary ? TITLE_HINTS_TOUCH : desktopHints)
          }
        })])
      ])
    ])
  }

  // =========================================================================
  // STORY BRIEFING (CINEMATIC LETTERBOX OVER LIVE 3D DIORAMA)
  // =========================================================================

  export function buildStoryTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const mobile = w < 640
    const shortH = h < 480
    const ch = CHAPTERS[s.pendingChapter]
    const alreadyCleared = s.pendingEndless === 0 && isStageCleared(s.state.campaign, ch.id)
    const eq = ch.rewardEquipId ? EQUIPMENT_BY_ID[ch.rewardEquipId] : undefined
    const hero = ch.rewardHeroId ? HERO_SPECS[ch.rewardHeroId] : undefined
    const speakerIcon = s.portraits[SPEAKER_PORTRAIT[ch.introSpeaker] ?? 'knight']
    const gridCols = ch.grid[0]?.length ?? 8
    const gridRows = ch.grid.length
    const diffMeta = DIFFICULTY_META[ch.difficulty]
    const storyChallenge = alreadyCleared
      ? getStageChallenge(s, ch.id)
      : s.DEFAULT_STAGE_CHALLENGE
    const storyTierSpec = STAGE_TIER_SPECS[storyChallenge.tier]
    const storyRewards = alreadyCleared
      ? computeChallengeRewards(ch.replayGold, ch.difficulty, storyChallenge.tier, storyChallenge.mutators)
      : null
    const storyAbyssSpec = s.pendingEndless === 0 && isCrownlessDeepStage(ch.id)
      ? getCrownlessDeepFloorSpec(getSelectedCrownlessDeepFloor(s.state.campaign))
      : null
    const endlessBiomeLabel = formatEndlessBiomeLabel(ch.biome)
    const endlessBlessingCount = s.state.campaign.endlessRun?.activeBlessings.length ?? 0
    const header = s.pendingEndless > 0
      ? `Endless Wave ${s.pendingEndless} · ${endlessBiomeLabel}`
      : storyAbyssSpec
        ? `${ch.title} — ${formatAbyssFloorLabel(storyAbyssSpec.floor)}`
        : ch.title
    const challengeTag = alreadyCleared && (storyChallenge.tier !== 'normal' || storyChallenge.mutators.length > 0)
      ? ` · ${storyTierSpec.label.toUpperCase()}${storyChallenge.mutators.length > 0 ? ` +${storyChallenge.mutators.length} MUT` : ''}`
      : ''
    const kicker = s.pendingEndless > 0
      ? `${ch.title} · ${gridCols}x${gridRows}${isEndlessBossWave(s.pendingEndless) ? ' · BOSS WAVE' : ''}${endlessBlessingCount > 0 ? ` · ${endlessBlessingCount} Blessings` : ''}`
      : storyAbyssSpec
        ? `${storyAbyssSpec.title} · ${storyAbyssSpec.modifierSummary}`
        : `${ch.subtitle} · ${gridCols}x${gridRows} · Diff ${diffMeta.short}${challengeTag}`
    const desc = s.pendingEndless > 0
      ? (isEndlessBossWave(s.pendingEndless)
          ? `A ${endlessBiomeLabel} Boss commands this Endless wave! Vanquish the host to draft a temporary Run Blessing for Wave ${s.pendingEndless + 1}.`
          : `Rotating Roguelite Endless wave across the ${endlessBiomeLabel}. Clear the wave to draft 1 of 3 Run Blessings.`)
      : `"${ch.introText}"`

    const lootItems: { icon: IconName; text: string; color?: string }[] = []
    if (s.pendingEndless > 0) {
      lootItems.push(
        { icon: 'coin', text: `+${130 + s.pendingEndless * 35}g`, color: COLOR.accentHi },
        { icon: 'bag', text: 'Weighted Gear', color: '#9fd3ff' },
        { icon: 'users', text: 'Weighted Hero', color: '#9ff0c4' }
      )
    } else if (alreadyCleared && storyRewards) {
      lootItems.push(
        {
          icon: 'coin',
          text: storyRewards.goldBonusPct > 0
            ? `+${storyRewards.replayGold}g (+${storyRewards.goldBonusPct}%)`
            : `+${storyRewards.replayGold}g (Replay)`,
          color: COLOR.accentHi
        },
        {
          icon: 'cards',
          text: storyRewards.dropTierLabel,
          color: storyChallenge.tier === 'mythic' ? '#e5adff' : storyChallenge.tier === 'veteran' ? '#ffd285' : '#9fd3ff'
        }
      )
      if (storyRewards.bonusDust > 0 || storyRewards.bonusShards > 0) {
        lootItems.push({
          icon: 'sparkle',
          text: `+${storyRewards.bonusDust} Dust · +${storyRewards.bonusShards} Shd`,
          color: '#a3f7d0'
        })
      } else {
        lootItems.push({ icon: 'check', text: 'Specials Claimed', color: COLOR.muted })
      }
    } else {
      const objSum = getChapterObjectiveSummary(ch)
      const objIcon: IconName = objSum.kind === 'assassinate'
        ? 'target'
        : objSum.kind === 'defend'
          ? 'shield'
          : objSum.kind === 'seize'
            ? 'flag'
            : 'sword'
      const objColor = objSum.kind === 'assassinate'
        ? '#ff8590'
        : objSum.kind === 'defend'
          ? '#7cf0ff'
          : objSum.kind === 'seize'
            ? COLOR.accentHi
            : '#9ff0c4'
      lootItems.push({ icon: objIcon, text: objSum.short, color: objColor })
      lootItems.push({ icon: 'coin', text: `+${ch.rewardGold}g`, color: COLOR.accentHi })
      if (eq) lootItems.push({ icon: 'bag', text: `${eq.name} (1x)`, color: RARITY_META[eq.rarity].hex })
      if (hero) lootItems.push({ icon: 'users', text: `${hero.name} (1x)`, color: '#9ff0c4' })
    }

    const topBarH = shortH ? 62 : mobile ? 92 : 104
    const bottomBarH = shortH ? 182 : mobile ? 268 : 226
    const contentW = Math.min(w - 24, 760)
    const portraitS = shortH ? 52 : mobile ? 58 : 80
    const dialogH = shortH ? 58 : mobile ? 96 : 84
    const actH = shortH ? 44 : 46

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'story-letterbox',
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLetterbox(ctx, rect, topBarH + 20, bottomBarH + 28)
        }
      }),
      // Top chapter title in upper letterbox bar
      boxNode({
        id: 'st-head',
        transition: { preset: 'slideDown', spring: 'sheet', distance: 18 },
        style: { anchor: 'top', width: contentW, height: shortH ? 48 : 64, inset: shortH ? 6 : mobile ? 14 : 20, respectSafeArea: true },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawStoryHeading(ctx, rect, kicker, header)
        }
      }),
      // Bottom cinematic dialogue bar
      column({
        id: 'story-modal',
        transition: { preset: 'slideUp', spring: 'sheet', distance: 28 },
        style: { anchor: 'bottom', width: contentW, inset: shortH ? 8 : mobile ? 14 : 20, padding: shortH ? [10, 14] : [14, 18], gap: shortH ? 7 : 12, respectSafeArea: true },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSheet(ctx, rect)
        }
      }, [
        row({ id: 'st-dialog', style: { height: dialogH, gap: shortH ? 10 : 14, align: 'center' } }, [
          ...(speakerIcon ? [boxNode({
            id: 'st-portrait', style: { width: portraitS, height: portraitS },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSpeakerPortrait(ctx, rect, speakerIcon)
            }
          })] : []),
          column({ id: 'st-lines', style: { grow: 1, gap: shortH ? 2 : 4 } }, [
            boxNode({
              id: 'st-spk', style: { height: 16 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                  ctx, rect, ch.introSpeaker, { size: shortH ? 11 : 12, weight: 800, color: COLOR.accent, upper: true, spacing: 1.4 }
                )
              }
            }),
            boxNode({
              id: 'st-text', style: { height: shortH ? 40 : mobile ? 72 : 58 },
              widget: {
                type: 'panel',
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                  ctx, rect, desc, { size: shortH ? 12 : mobile ? 12.5 : 14, weight: 500, color: COLOR.text, wrap: true, lineHeight: shortH ? 15.5 : mobile ? 17 : 19 }
                )
              }
            })
          ])
        ]),
        boxNode({
          id: 'st-loot', style: { height: shortH ? 22 : 26 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLootRow(ctx, rect, lootItems, mobile ? 'left' : 'center')
          }
        }),
        row({ id: 'st-actions', style: { height: actH, gap: 10 } }, [
          boxNode({
            id: 'cs-story-back', style: { grow: 1, height: actH },
            widget: {
              type: 'button',
              label: 'World Map',
              onPress: () => openWorldMap(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, mobile ? 'Map' : 'World Map', st, { variant: 'secondary', icon: 'map', size: shortH ? 12 : 13 }
              )
            }
          }),
          boxNode({
            id: 'cs-story-go', style: { grow: 1.5, height: actH },
            widget: {
              type: 'button',
              label: 'Deploy Squad',
              primary: true,
              onPress: () => launchBattle(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, alreadyCleared ? 'Replay Battle' : 'Deploy Squad', st, { variant: 'primary', icon: 'sword', size: shortH ? 14 : 15 }
              )
            }
          })
        ])
      ])
    ])
  }

  // =========================================================================
  // PAUSE MODAL
  // =========================================================================

  export function buildPausedTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const ultraShortH = vp.isLandscapePhone || h < 420
    const shortH = vp.isPhone || h < 520
    const rowH = ultraShortH ? 32 : shortH ? 36 : 42
    const btnH = ultraShortH ? 38 : shortH ? 42 : 46
    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      boxNode({ id: 'p-scrim', transition: { preset: 'fade', spring: 'gentle' }, style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'p-card',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.92 },
        style: {
          anchor: 'center',
          width: Math.min(w - Math.max(24, vp.safeArea.left + vp.safeArea.right + 16), 360),
          padding: ultraShortH ? 12 : shortH ? 14 : 22,
          gap: ultraShortH ? 6 : shortH ? 7 : 10,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, COLOR.accent)
        }
      }, [
        boxNode({
          id: 'p-title', style: { height: ultraShortH ? 24 : shortH ? 26 : 34 },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
              ctx, rect, 'Battle Paused', { size: shortH ? 19 : TYPE.h2 - 2, weight: 850, align: 'center', display: true }
            )
          }
        }),
        boxNode({
          id: 'cs-resume', style: { height: btnH },
          widget: {
            type: 'button', label: 'Resume Battle', primary: true, onPress: () => setScreen(s, 'battle'),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, 'Resume Battle', st, { variant: 'primary', icon: 'play', size: 14 }
            )
          }
        }),
        boxNode({
          id: 'cs-perf', style: { height: rowH },
          widget: {
            type: 'button', label: 'FPS Overlay', onPress: () => togglePerfOverlay(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
              ctx, rect, 'Performance Overlay', 'gauge', s.showPerfPanel, st
            )
          }
        }),
        boxNode({
          id: 'cs-music', style: { height: rowH },
          widget: {
            type: 'button', label: 'Music', onPress: () => toggleMusic(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
              ctx, rect, 'Background Music', 'music', s.audio.isMusicEnabled(), st
            )
          }
        }),
        boxNode({
          id: 'cs-mute', style: { height: rowH },
          widget: {
            type: 'button', label: 'Audio', onPress: () => toggleMute(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
              ctx, rect, 'Master Audio', s.audio.isMuted() ? 'mute' : 'volume', !s.audio.isMuted(), st
            )
          }
        }),
        boxNode({
          id: 'cs-setting-action-camera', style: { height: rowH },
          widget: {
            type: 'button', label: 'Action Camera', onPress: () => toggleActionCameraSetting(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
              ctx, rect, 'Action Camera', 'target', isActionCameraEnabled(s.state.campaign), st
            )
          }
        }),
        row({ id: 'p-tips-row', style: { height: rowH, gap: 6 } }, [
          boxNode({
            id: 'cs-tips-toggle', style: { grow: 1, height: rowH },
            widget: {
              type: 'button', label: 'Tutorials', onPress: () => toggleDiscoveryTipsSetting(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawSettingRow(
                ctx, rect, 'Tutorials', 'sparkle', areDiscoveryTipsEnabled(s.state.campaign), st
              )
            }
          }),
          boxNode({
            id: 'cs-tips-reset', style: { width: 76, height: rowH },
            widget: {
              type: 'button', label: 'Replay Tutorials', onPress: () => resetDiscoveryTipsNow(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Replay', st, { variant: 'secondary', size: 11.5 }
              )
            }
          })
        ]),
        ...(s.arenaSupported ? [] : [boxNode({
          id: 'cs-retreat', style: { height: rowH },
          widget: {
            type: 'button', label: 'Retreat to Camp', onPress: () => retreatFromBattle(s),
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, 'Retreat to Camp', st, { variant: 'danger', icon: 'retreat', size: 13 }
            )
          }
        })])
      ])
    ])
  }
