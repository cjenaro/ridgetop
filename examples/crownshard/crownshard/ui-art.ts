// External seam: re-exports Crownshard Canvas 2D UI modules from ./ui/*

export {
  FONT,
  FONT_DISPLAY,
  FONT_MONO,
  COLOR,
  RADIUS,
  SPACE,
  TYPE,
  nestedRadius,
  TIER_COLOR,
  UI_THEME_PALETTE
} from './ui/tokens.ts'
export type { IconName, ButtonVariant } from './ui/tokens.ts'
export {
  font,
  rr,
  fitText,
  drawText,
  measureText,
  drawParagraph,
  drawSurface,
  drawFocusRing,
  drawStars,
  drawBar,
  drawKeycap,
  drawChip,
  drawOverline,
  drawPortraitTile,
  drawIcon,
  drawButton,
  drawIconButton,
  drawCameraCompassButton,
  drawTab,
  drawSegmentTrack,
  drawPanel,
  drawWell,
  drawModal,
  drawSheet,
  drawTopFade,
  drawBottomFade,
  drawLabel,
  drawToast,
  drawDevVersionPill,
  drawOtaUpdateBanner,
  drawApCrystal
} from './ui/primitives.ts'
export type { TextOpts, SurfaceOpts, ButtonOpts } from './ui/primitives.ts'
export {
  drawEquipIcon,
  drawWeatherIcon
} from './ui/illustrations.ts'
export {
  drawLootRow,
  drawHintPill,
  drawTutorialSpotlightBackdrop,
  drawDiscoveryTipCard,
  drawEmptyNote,
  drawStatStrip,
  drawSkillRow,
  drawPassiveBanner,
  drawRevealCard,
  drawResultHeadline,
  drawRewardRow
} from './ui/shared-widgets.ts'
export type { TutorialSpotlightBackdropOpts, DiscoveryTipCardOpts, StatStripItem } from './ui/shared-widgets.ts'
export {
  WORLD_MAP_W,
  WORLD_MAP_H,
  worldMapScale,
  worldMapToScreen
} from './ui/world-map-art.ts'
export type { WorldMapViewport } from './ui/world-map-art.ts'
export {
  drawTitleLogo,
  drawTitleCard,
  drawControlHints,
  drawLetterbox,
  drawStoryHeading,
  drawSpeakerPortrait,
  drawSettingRow,
  drawEndlessBlessingCard
} from './ui/title-story-result.ts'
export {
  drawObjectiveBadge,
  drawBattleObjectiveIntro,
  drawChallengeHudBadges,
  drawDeployHeroChip,
  drawBattleInfo,
  drawToolbarBg,
  drawBossTelegraphBanner,
  drawAutoBattlePill,
  drawTimelineBg,
  drawTurnToken,
  drawTurnOrderCallout,
  drawTurnTimelinePreviewOverlay,
  drawTurnOrderPreviewBanner
} from './ui/battle-hud-widgets.ts'
export type { ObjectiveHudDrawInfo, BattleObjectiveIntroInfo, TurnTokenDrawOpts, TurnOrderCalloutInfo, TurnTimelinePreviewOpts } from './ui/battle-hud-widgets.ts'
export {
  drawUnitCard,
  drawSkillTile,
  drawApMeter,
  drawTacticCard,
  drawEndTurnButton,
  drawCombatLogToggleButton,
  drawCombatLogPanel,
  drawEndlessBlessingsHudPill,
  drawWeatherHudPill,
  drawWeatherDetailCard,
  drawBattleBanterToast
} from './ui/battle-unit-widgets.ts'
export type { CombatLogToggleOpts, CombatLogPanelOpts } from './ui/battle-unit-widgets.ts'
export {
  drawCombatForecast,
  drawForecastAltChip
} from './ui/combat-forecast-widget.ts'
export {
  drawCampHeader,
  drawChapterPicker,
  drawHeroRosterCard,
  drawHeroHeader,
  drawEquipFamilyPill,
  drawGearSetBanner,
  drawEquipCard,
  drawArmoryStatDiffPanel,
  drawArmoryTemperBar
} from './ui/camp-armory-widgets.ts'
export {
  drawSubSpecHeader,
  drawSubSpecCard,
  drawTacticDeckHeader,
  drawTacticDeckCard,
  drawBoosterPack,
  drawPityBanner,
  drawForgeBalanceBanner,
  drawForgeRecipeCard,
  drawSquadBondsStrip
} from './ui/camp-forge-bonds-widgets.ts'
export {
  drawStageTierSegment,
  drawMutatorChipButton,
  drawDifficultyBadge,
  drawWorldMapCanvas,
  drawWorldMap3DOverlay,
  drawWorldMapNode,
  drawStageMasteryChecklist,
  drawWorldMapEventNode,
  drawWeatherPreviewChip
} from './ui/world-map-widgets.ts'
export type { ProjectedRegionBanner } from './ui/world-map-widgets.ts'
export {
  drawPackCeremonyBackdrop,
  drawAnimatedRevealCard,
  drawVictoryBackdrop,
  drawDefeatBackdrop,
  drawResultHeadlineAnimated,
  drawRewardRowAnimated,
  drawVictoryMasteryAnimated,
  drawHeroXpSummaryAnimated,
  FANFARE_DURATION,
  drawFanfare
} from './ui/ceremonies.ts'
export type { FanfareDrawOpts } from './ui/ceremonies.ts'
export {
  drawCodexSilhouetteTile,
  drawCodexHeader,
  drawCodexEntryCard,
  drawCodexEnemyDetail,
  drawCodexHeroDetail,
  drawCodexEquipDetail
} from './ui/codex-widgets.ts'
export type { CodexListEntry } from './ui/codex-widgets.ts'
