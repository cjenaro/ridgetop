// External seam: explicit named re-exports over ./sim/* and existing pure Crownshard modules.
// Keep explicit named re-exports (no `export *`) for Ridgetop ts-to-gd Godot compiler compatibility.

export { EQUIP_FAMILY_META, EQUIP_FAMILY_ORDER, HERO_EQUIP_FAMILY, canHeroEquipItem, getEquipCompatibilityReason, getEquipFamily, getEquipFamilyMeta, getEquipShortLockLabel, getHeroEquipFamily, getHeroEquipFamilyMeta, sanitizeHeroEquipmentFamilies } from './equip-families.ts'
export type { EquipFamilyMeta } from './equip-families.ts'
export { EQUIP_REFORGE_BASE_GOLD, EQUIP_UPGRADE_RARITY_FACTOR, EQUIP_UPGRADE_STAT_STEP, MAX_EQUIP_UPGRADE, computeUpgradedEquipStats, countUpgradedEquipment, findEligibleFuseDuplicate, findEligibleFuseDuplicates, formatEquipDisplayName, formatUpgradedEquipSummary, getEquipUpgradeCosts, getEquipUpgradePreview, getUpgradedEquipSalvageYield, normalizeEquipUpgradeLevel, upgradeEquipWithDuplicate, upgradeEquipWithGold } from './gear-upgrade.ts'
export type {
  EquipUpgradeCosts, EquipUpgradePreview, EquipUpgradeResult, EquipUpgradeStatDelta,
  EquipUpgradeStatKey, UpgradedEquipStats
} from './gear-upgrade.ts'
export { EPIC_PITY_THRESHOLD, EQUIP_CRAFT_COST, EQUIP_SALVAGE_DUST, HERO_CRAFT_COST, HERO_SALVAGE_SHARDS, LEGENDARY_PITY_THRESHOLD, MAX_HERO_OVERFLOW_SHARDS, canCraftEquipment, canCraftHero, craftEquipment, craftHero, getCraftableEquipment, getCraftableHeroes, getDuplicateMaxHeroShards, getEquipCraftCost, getEquipSalvageDust, getHeroCraftCost, getHeroSalvageShards, getPackPityStatus, hasMaxedHero, resolvePackPityFloor, selectProtectedEquipment, selectProtectedHero, updatePackPityCounters } from './forge.ts'
export { ALL_ENEMY_IDS, ENEMY_CODEX_META, HERO_CODEX_META, backfillDiscoveredEnemiesFromStages, discoverBattleEnemiesInCodex, discoverEnemyInCodex, getBestiaryEntries, getBestiaryEntry, getCodexProgress, getEnemyEncounterStages, getEquipCodexEntries, getEquipCodexEntry, getEquipmentDropStages, getHeroCodexEntries, getHeroCodexEntry, getHeroRecruitmentStages, getPackSourcesForRarity, isEnemyDiscovered, isEquipDiscovered, isHeroDiscovered, isValidEnemyArchetypeId, normalizeDiscoveredEnemies } from './codex.ts'
export type {
  CodexProgress, CodexStageRef, CodexTab, EnemyCodexCategory, EnemyCodexEntry, EnemyCodexMeta,
  EquipCodexEntry, HeroCodexEntry, HeroCodexMeta
} from './codex.ts'
export { BOSS_REMATCH_REWARD_SCALE, EARLY_STANDARD_ONLY_STAGE_IDS, MAIN_STORY_STAGE_IDS, WORLD_EVENTS_MIN_CLEARED_STAGES, areAdvancedBattleToolsUnlocked, areMutatorsUnlockedForStage, areSecondaryCurrenciesVisible, areWorldEventsUnlocked, buildBossRematchEnemies, getAllowedChallengeTiers, getCampaignWins, getUnlockedCampTabs, getWorldMapStageVisibility, isBossArchetypeId, isBossRematchSkirmish, isBulkSalvageUnlocked, isCampTabUnlocked, isCampUnlocked, isCodexUnlocked, isGearTemperingUnlocked, isMainStoryRoad, isMainStoryStage, isMasteryUnlocked, isSquadBondsUnlocked, isStageBossEncounter, isWorldMapRevealed, shouldLaunchDirectlyIntoBattle1 } from './progression-unlocks.ts'
export type { CampTabId, WorldMapStageVisibility } from './progression-unlocks.ts'
export { COMBAT_LOG_ACCENT, COMBAT_LOG_CATEGORIES, MAX_COMBAT_LOG_ENTRIES, appendCombatLog, formatCombatLogLine, formatComboLog, formatDamageLog, formatHazardLog, formatHealLog, formatKoLog, formatReactionLog, formatStatusLog, getMaxCombatLogScroll, getRecentCombatLog, sanitizeCombatLogEntries } from './combat-log.ts'
export type {
  AppendCombatLogOptions, CombatLogCategory, CombatLogEntry, ComboLogOptions, DamageLogOptions,
  HazardLogOptions, HealLogOptions, KoLogOptions, ReactionLogOptions, StatusLogOptions
} from './combat-log.ts'
export { BANTER_COOLDOWN_SECONDS, BANTER_DURATION_SECONDS, BOND_ASSIST_RANGE, BOND_ATK_MUL, BOND_CRIT_BONUS, BOND_DEF_MUL, BOND_PINCER_MUL, BOND_RANK_THRESHOLDS, BOND_RANK_TITLES, BOND_SPARKS_PER_BONUS_BATTLE, HERO_BOND_ROLE, HERO_DISPLAY_NAMES, HERO_SHORT_NAMES, MAX_BANTER_TEXT_LENGTH, MIRACLE_TETHER_HP_RATIO, MIRACLE_TETHER_RANGE, MIRACLE_TETHER_SHIELD, UNBROKEN_RESOLVE_CT, bondPairKey, computePincerPairBondMultiplier, computeUnitBondAssist, findDualCounterPartner, findMiracleTetherCleric, findUnbrokenResolvePartners, formatCompactBondChip, formatSquadBondChip, getActiveBattleBondPairs, getBondBattles, getBondRank, getBondRankFromBattles, getBondRankTitle, getHeroBondRole, getNextBondThreshold, getPairBondComboId, getSquadBondSummary, getTotalBondRanks, hasPhalanxCoverIgnore, parseBondPairKey, recordBattleBondSpark, recordSquadBattleBonds, resolveBondedTacticPreview, sanitizeActiveBattleBondPairs, sanitizeHeroBonds, stepBattleBanter, triggerBattleBanter } from './hero-bonds.ts'
export type {
  BondAssistPartner, BondedTacticResolveOptions, TriggerBattleBanterOptions, UnitBondAssistResult
} from './hero-bonds.ts'
export { computePincerAssistDamage, findPincerAssisters, isPincerMeleeSkill } from './pincer.ts'
export { COUNTER_DAMAGE_MULTIPLIER, COUNTER_MIN_DAMAGE, canCounterAttack, computeCounterDamage, getCounterAvoidReason, isMeleeSkillEligibleForCounter } from './counter-attack.ts'
export type { CounterDamageOptions, CounterDamageResult, CounterEligibilityOptions } from './counter-attack.ts'
export {
  COVER_HEAVY_DAMAGE_MUL, COVER_HEAVY_POWER_MUL, COVER_HEAVY_RAW_THRESHOLD,
  CRACKED_PILLAR_DEFAULT_HP, applyCoverCellDamage, computeCoverDamage,
  countBattleDestructibleCover, formatCoverForecastBadge, formatCoverTooltip,
  getCoverDamageRatio, getCoverHp, getCoverLabel, getDestructibleCoverKind,
  isBarricadeCell, isCrackedPillarCell, isDestructibleCover, isHeavyCoverHit,
  previewCoverDamageOnCells
} from './destructible-cover.ts'
export type { BattleCoverCounts, CoverDamageCalc, CoverDamageOptions, CoverDamageOutcome, CoverForecastSummary } from './destructible-cover.ts'
export {
  canEvadeZoneOfControl, computeOpportunityAttackDamage, computeZocPerimeterTiles,
  formatOpportunityWarning, hasZoneOfControl, previewPathOpportunityAttacks
} from './zoc.ts'
export { ARCANE_CONDUIT_SPLASH_RATIO, CHAMPION_KO_CT_SURGE, EQUIP_EFFECTS, HERO_PASSIVES, MAX_TACTIC_COPIES_PER_DECK, MAX_TACTIC_DECK, MIN_TACTIC_DECK, RECOMMENDED_MIN_TACTIC_DECK, SHIELD_WALL_DEF_BONUS, autoBuildTacticDeck, computeShieldWallDefBonus, computeTacticDeckCurve, getActiveTacticDeckUids, getEquipEffect, getHeroPassive, ignoresSnowMoveCost, toggleTacticInDeck, unitTerrainMoveCost } from './passives.ts'
export type { EquipEffectSpec, HeroPassiveSpec, TacticDeckCurve } from './passives.ts'
export { GEAR_SET_ORDER, GEAR_SET_SPECS, computeGearSetCombatBonuses, computeGearSetStatBonuses, getEquipSetId, getEquipSetSpec, getGearSetSpec, getHeroActiveGearSetIds, getHeroActiveGearSets, getHeroGearSetProgress, getItemsInGearSet, getLoadoutGearSetProgress, getUnitActiveGearSets, getUnitGearSetProgress } from './gear-sets.ts'
export type {
  ActiveGearSetInfo, GearSetCombatBonus, GearSetCombatRule, GearSetProgress, GearSetSpec, GearSetStatBonus
} from './gear-sets.ts'
export { BATTLE_WEATHER_IDS, TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, WEATHER_SPECS, computeWeatherCombatModifiers, computeWeatherLighting, defaultAtmosphereForBiome, formatWeatherHudLabel, isBattleWeatherId, isTimeOfDayId, resolveBattleAtmosphere, weatherSlowDurationBonus } from './weather.ts'
export type {
  BaseLightingStyle, ResolveAtmosphereInput, ShiftedBattleLighting, WeatherCombatModifiers, WeatherSpec
} from './weather.ts'
export { MAX_HERO_LEVEL, XP_ACTION_BOSS_KO, XP_ACTION_DAMAGE, XP_ACTION_KO, XP_ACTION_REVIVE, XP_ACTION_SUPPORT, XP_MERGE_TRANSFER_RATIO, XP_VICTORY_BASE, XP_VICTORY_PER_DIFFICULTY, XP_VICTORY_SURVIVAL_BONUS, grantHeroXp, heroLevelProgress, levelStatBonuses, normalizeHeroLevel, normalizeHeroXp, totalXpForLevel, victoryXpBonus, xpRequiredForLevel } from './leveling.ts'
export type { GrantHeroXpResult, HeroLevelProgress, LevelStatBonuses } from './leveling.ts'
export { BIOME_ENEMY_ARCHETYPES, ICE_WRAITH_CHILLED_BONUS_MUL, MINIBOSS_SPECIAL_COOLDOWN, NECROMANCER_SUMMON_CAP, NECROMANCER_SUMMON_COOLDOWN, PYROMANCER_NOVA_COOLDOWN, REGIONAL_MINIBOSS_ARCHETYPES, RIVER_TROLL_REGEN_AMOUNT, RIVER_TROLL_SLAM_COOLDOWN, canSummonerRaiseMinion, chooseEnemySpecialMove, computeEnemyArchetypeDamageMul, countActiveSummonsFor, createSummonedEnemyUnit, evaluateTurnStartRegeneration, findBestSummonTile, generateSummonUid, getEnemyAttackElement, getEnemyBasicAttackStatus, getEnemyBiomeAffinity, getEnemyProjectileStyle, isRegeneratingArchetype, isRegionalMiniBoss, isSummonerArchetype } from './enemy-archetypes.ts'
export type {
  EnemyBasicStatusEffect, EnemySpecialDecision, EnemySpecialMoveKind, TurnStartRegenResult
} from './enemy-archetypes.ts'
export { ASTRAL_RIFT_DAMAGE, ASTRAL_RIFT_PERIOD, FRONTIER_BIOMES, FRONTIER_BOSS_IDS, FRONTIER_STAGE_IDS, LIGHTNING_CONDUIT_DAMAGE, LIGHTNING_CONDUIT_PERIOD, SANDSTORM_GUST_DAMAGE, SANDSTORM_GUST_PERIOD, UNBROKEN_CROWN_PHASE2_ATK_BONUS, UNBROKEN_CROWN_PHASE2_BANNER, UNBROKEN_CROWN_PHASE2_EMPOWER_TURNS, UNBROKEN_CROWN_PHASE2_HASTE_TURNS, UNBROKEN_CROWN_PHASE2_HP_RATIO, UNBROKEN_CROWN_PHASE2_SHIELD, UNBROKEN_CROWN_PHASE2_SUMMON_COUNT, applyFrontierBossPhaseTransition, computeAstralRiftStrikes, computeLightningConduitStrikes, computeSandstormGustStrikes, evaluateFrontierRoundHazard, findFrontierSummonTiles, getFrontierHazardKind, getUnbrokenCrownPhase2Config, isFrontierBiome, isFrontierBoss, shouldTriggerUnbrokenCrownPhase2 } from './expansion-frontier.ts'
export type {
  FrontierBossPhaseConfig, FrontierBossPhaseResult, FrontierHazardKind,
  FrontierHazardStrike, FrontierRoundHazardResult
} from './expansion-frontier.ts'
export { ACT2_EXPANSION_STAGE_IDS, FROSTWYRM_BREATH_COOLDOWN, FROSTWYRM_BREATH_RANGE, FROSTWYRM_WING_BUFFET_COOLDOWN, FROSTWYRM_WING_BUFFET_KNOCKBACK, LICH_VAELEN_SOUL_NOVA_COOLDOWN, LICH_VAELEN_SUMMON_CAP, LICH_VAELEN_SUMMON_COOLDOWN, chooseFrostwyrmSpecial, chooseLichVaelenSoulNova, closestFootprintCell, computeFootprintMoveTiles, computeFootprintWorldCenter, computeGlacialBreathCells, distanceBetweenUnits, distanceToUnitFootprint, findFootprintPath, getFootprintCellsAt, getInnateStageMutators, getUnitFootprintCells, getUnitFootprintSize, getUnitPerimeterCells, isCellAdjacentToUnit, isFrostwyrmArchetype, isLichVaelenArchetype, isValidFootprintAnchor, mergeInnateStageMutators, unitOccupiesCell } from './expansion-act2.ts'
export type { FrostwyrmSpecialPlan, LichSoulNovaSpec } from './expansion-act2.ts'
export { BRIMSTONE_MAW_STAGE_ID, CINDER_ARENA_INTER_ROUND_AP_BONUS, CINDER_ARENA_INTER_ROUND_HEAL_RATIO, CINDER_ARENA_MAX_ROUNDS, CINDER_ARENA_STAGE_ID, CINDER_ARENA_WAVES, CROWNLESS_DEEP_FLOOR10_BONUS_DUST, CROWNLESS_DEEP_FLOOR10_BONUS_SHARDS, CROWNLESS_DEEP_FLOOR10_LEGEND_EQUIP, CROWNLESS_DEEP_FLOOR10_LEGEND_HERO, CROWNLESS_DEEP_FLOORS, CROWNLESS_DEEP_MAX_FLOOR, CROWNLESS_DEEP_STAGE_ID, IGNIS_TITAN_GEYSER_IGNITE_RADIUS, STARFALL_ATOLL_FIRST_CLEAR_DUST, STARFALL_ATOLL_FIRST_CLEAR_SHARDS, STARFALL_ATOLL_STAGE_ID, applyGauntletInterRoundRecovery, canAdvanceGauntletRound, createGauntletWaveUnits, findOpenGauntletSpawnTile, formatAbyssFloorLabel, getCrownlessDeepFloorSpec, getGauntletMaxRounds, getGauntletWaveSpec, getMaxSelectableCrownlessDeepFloor, getNextCrownlessDeepFloor, getSelectedCrownlessDeepFloor, getStarfallFirstClearBonus, igniteNearbyLavaGeysers, isCrownlessDeepStage, isGauntletStage, normalizeCrownlessDeepFloorCleared, resolveCrownlessDeepVictoryRewards, setSelectedCrownlessDeepFloor } from './expansion-endgame.ts'
export type {
  CrownlessDeepFloorSpec, CrownlessDeepRewardPlan, GauntletRecoveryResult, GauntletWaveSpec
} from './expansion-endgame.ts'
export {
  findBulkSalvageableCommonDupes, isEquipLocked, isHeroLocked,
  previewBulkSalvageCommonDupes, toggleEquipLock, toggleHeroLock
} from './inventory-ops.ts'
export type { BulkSalvagePreview, BulkSalvageResult } from './inventory-ops.ts'
export { DISCOVERY_TIPS, DISCOVERY_TIP_BY_ID, DISCOVERY_TIP_IDS, areDiscoveryTipsEnabled, checkDiscoveryTipForBattle, detectBattleDiscoveryTips, dismissDiscoveryTip, enqueueDiscoveryTip, getActiveDiscoveryTip, getDiscoveryTipBody, getDiscoveryTipHotkey, getDiscoveryTipSpec, getGuidedStepActionPrompt, getGuidedStepBody, getGuidedStepHotkey, getTutorialSteps, hasSeenDiscoveryTip, isDiscoveryTipId, normalizeSeenTips, resetDiscoveryTips, setDiscoveryTipsEnabled, skipAllDiscoveryTips, triggerDiscoveryTip } from './discovery-tips.ts'
export type {
  DiscoveryTipCategory, DiscoveryTipIcon, DiscoveryTipSpec, DiscoveryTipTriggerContext, GuidedTutorialStep, SpotlightTargetKind
} from './discovery-tips.ts'
export {
  ACTION_CAMERA_2X_RATE, ACTION_CAMERA_CUES, ACTION_CAMERA_EPS,
  ACTION_CAMERA_MAX_FOCUS_X, ACTION_CAMERA_MAX_FOCUS_Y, ACTION_CAMERA_MAX_FOCUS_Z,
  cancelActionCamera, createActionCameraState, isActionCameraActive,
  isActionCameraEnabled, setActionCameraEnabled, stepActionCamera, triggerActionCameraCue
} from './action-camera.ts'
export type { ActionCameraCueConfig, ActionCameraCueKind, ActionCameraState } from './action-camera.ts'
export { AUTO_BATTLE_POST_ACT_DELAY, AUTO_BATTLE_THINK_DELAY, DEFAULT_BATTLE_SPEED, chooseBestTurnEndFacing, collectAutoBattleCandidates, findAutoBattleProvokingTaunters, formatBattleSpeedLabel, nextBattleSpeed, normalizeBattleSpeed, planAutoBattleAction, scaleBattleDt } from './auto-battle.ts'
export type { AutoBattleActionKind, AutoBattleActionPlan } from './auto-battle.ts'
export { ARCANE_SURGE_EXTRA_CD_TICK, ARCANE_SURGE_MAX_AP_BONUS, ARCANE_SURGE_START_AP_BONUS, BLOOD_MOON_DAMAGE_MUL, BLOOD_MOON_MELEE_DRAIN, FOG_OF_WAR_VISION_RADIUS, IRON_VANGUARD_DEF_BONUS, IRON_VANGUARD_SHIELD_RATIO, STAGE_DIFFICULTY_TIERS, STAGE_MUTATOR_IDS, STAGE_MUTATOR_SPECS, STAGE_TIER_SPECS, VENOM_MIST_POISON_STACKS, arcaneSurgeApBonuses, baseReplayWeightsForDifficulty, computeChallengeRewards, computeIronVanguardShield, computeScaledEnemyStats, cooldownTickStep, getCampaignDifficultyScaling, getHighestClearedStageTier, getStageMutatorSpec, getStageTierSpec, getTierReinforcementArchetypes, hasMutator, isEnemyShrouded, isStageDifficultyTier, isStageMutatorId, isTileRevealedInFog, isUnitVisibleToPlayer, mutatorDamageMultiplier, mutatorMeleeDrainBonus, normalizeStageDifficultyTier, normalizeStageMutators, recordClearedStageTier, resolveStageChallenge, sanitizeClearedStageTiers, stageTierRank } from './mutators.ts'
export type {
  ChallengeRewardSummary, ResolvedStageChallenge, ScaledEnemyStats,
  StageMutatorSpec, StageTierSpec
} from './mutators.ts'
export { EMERALD_DELTA_STAGE_ID, EMERALD_TIDE_FORD_TILES, EMERALD_TIDE_PERIOD, EMERALD_TIDE_SPLASH_DAMAGE, GALEWIND_GUST_PERIOD, GALEWIND_MIN_HEIGHT, GALEWIND_PUSH_DIR, GALEWIND_STAGE_ID, MONASTERY_MAX_ALIVE_ENEMIES, MONASTERY_REINFORCEMENT_ROUNDS, MONASTERY_WAVE_SPECS, OAKHAVEN_EXCHANGE_DEALS, OAKHAVEN_PATRON_DISCOUNT_PCT, OAKHAVEN_STAGE_ID, SOLIS_MONASTERY_STAGE_ID, applyAct1StageRoundBoundary, applyEmeraldDeltaTide, applyGalewindGust, buyOakhavenDeal, canBuyOakhavenDeal, cloneStageMechanicState, createInitialStageMechanicState, findNearestDryShoreTile, getAct1StageMechanicStatus, getMonasteryPendingWaveRound, getOakhavenDealCost, getOakhavenExchangeCycle, getOakhavenExchangeDeal, getOakhavenExchangeOffer, getOakhavenExchangeOffers, hasOakhavenPatronDiscount, isEmeraldDeltaFordTile, isEmeraldTideHighOnRound, isGalewindGustImminent, isOakhavenExchangeUnlocked, normalizeOakhavenExchange, shouldTriggerGalewindGust, spawnMonasteryReinforcements, validateStageMechanicSnapshot } from './expansion-act1.ts'
export type {
  Act1RoundBoundarySummary, Act1StageMechanicHudStatus, EmeraldTideResult, GalewindGustResult,
  MonasteryReinforcementSpawnSpec, MonasteryWaveResult, MonasteryWaveSpec,
  OakhavenExchangeDealSpec, OakhavenExchangeOffer, OakhavenPurchaseResult
} from './expansion-act1.ts'
export { MASTERY_MILESTONES, MAX_STAGE_MASTERY_STARS, canClaimMasteryMilestone, canClaimStageMasteryChest, claimMasteryMilestone, claimStageMasteryChest, createEmptyStageMasteryRecord, didFinishWithZeroHeroKos, evaluateAndRecordBattleMastery, getBattleHeroKoCount, getBattleTurnsTaken, getClaimableMasteryMilestones, getMasteryMilestoneSpec, getMaxMasteryStars, getNextMasteryMilestone, getStageMasteryChestReward, getStageMasteryObjectives, getStageMasteryRecord, getStageMasteryTurnLimit, getThreeStarStageCount, getTotalMasteryStars, hasClaimedMasteryMilestone, hasClaimedStageMasteryChest, sanitizeClaimedMasteryMilestones, sanitizeClaimedStageMasteryChests, sanitizeStageMastery } from './mastery.ts'
export type { MasteryMilestoneClaimResult, StageMasteryChestClaimResult } from './mastery.ts'
export type {
  BattleMasteryEvaluation, MasteryMilestoneSpec, StageMasteryChestReward,
  StageMasteryObjectiveId, StageMasteryObjectiveSpec, StageMasteryRecord, StageMasteryStars
} from './types.ts'
export { ENDLESS_BIOME_POOLS, ENDLESS_BIOME_ROTATION, ENDLESS_BLESSINGS, ENDLESS_BLESSING_BY_ID, ENDLESS_BLESSING_IDS, ENDLESS_BLESSING_RARITY_META, ENDLESS_BOSS_WAVE_INTERVAL, ENDLESS_DRAFT_CHOICES, abandonEndlessRun, applyEndlessBlessingsToUnit, buildEndlessWaveEnemies, canTriggerPhoenixGrace, cloneEndlessRunState, computeEndlessAttackerDamageMultiplier, computeEndlessBlessingModifiers, computeEndlessTurnStartRegen, draftEndlessBlessing, formatEndlessBiomeLabel, generateEndlessBlessingDraft, getEndlessBlessingSpec, isEndlessBiomeId, isEndlessBlessingId, isEndlessBossWave, normalizeEndlessBlessings, prepareEndlessVictoryDraft, sanitizeEndlessRunState, selectEndlessWaveStage, shouldEndlessApplyBurnOnCrit, startEndlessRun } from './endless-roguelite.ts'
export type {
  EndlessBiomePoolSpec, EndlessBlessingIcon, EndlessBlessingModifiers,
  EndlessBlessingSpec, EndlessWaveStageSelection
} from './endless-roguelite.ts'
export { MAX_WORLD_EVENTS, WORLD_EVENT_AMBUSH_DURATION, WORLD_EVENT_GAUNTLET_DURATION, WORLD_EVENT_KINDS, WORLD_EVENT_MERCHANT_DURATION, buildWorldEventChapterSpec, buyWorldEventOffer, cloneWorldMapEvent, getEligibleWorldEventRoads, getWorldMapEventById, isWorldEventKind, removeWorldMapEvent, resolveWorldEventVictoryReward, sanitizeWorldMapEvents, tickWorldMapEvents } from './world-events.ts'
export type {
  WorldEventPurchaseResult, WorldEventRoadCandidate, WorldEventTickResult,
  WorldEventVictoryRewardPlan
} from './world-events.ts'
export { BOSS_PHASE2_HP_RATIO, BOSS_TELEGRAPH_AUTO_AVOID_PENALTY, applyBossPhaseShift, chooseBossTelegraphPlan, clearBossTelegraphsForCaster, cloneBossTelegraphs, collectDueBossTelegraphs, computeBossTelegraphCells, countUniqueTelegraphTiles, createBossTelegraphZone, formatBossTelegraphHudSummary, getBossPhaseShiftSpec, getBossTelegraphElement, getMaxLivingBossPhase, getTelegraphsAtCell, hasPendingBossTelegraph, shouldTriggerBossPhaseShift, telegraphElementToComboElement, usesSecondaryTelegraphCadence, validateBossTelegraphs } from './boss-telegraphs.ts'
export type {
  BossPhaseShiftResult, BossPhaseShiftSpec, BossTelegraphHudSummary,
  BossTelegraphPattern, BossTelegraphPlan
} from './boss-telegraphs.ts'
export {
  ALL_HERO_SUB_SPEC_IDS,
  ALL_HERO_TIER4_SPEC_IDS,
  HERO_SUB_SPECS,
  HERO_TIER4_SPECS,
  getAllHeroTier4SpecsForHero,
  getEffectiveHeroSkill,
  getEffectiveHeroTitle,
  getHeroLineageLabel,
  getHeroSubSpecById,
  getHeroSubSpecOptions,
  getHeroTier4SpecById,
  getHeroTier4SpecOptions,
  isValidSubSpecForHero,
  isValidTier4SpecForHero,
  needsAnyEvolutionChoice,
  needsSubSpecChoice,
  needsTier4SpecChoice,
  sanitizeHeroSubSpec,
  sanitizeHeroTier4Spec,
  selectHeroSubSpec,
  selectHeroTier4Spec
} from './sub-specializations.ts'
export type { HeroSubSpec, HeroSubSpecStatBonus, HeroTier4Spec } from './sub-specializations.ts'
export type { BattleSpeedMultiplier, HeroStarTier, HeroSubSpecId, HeroTier4SpecId, PackPityStatus } from './types.ts'
export { applyDisplacement, resolveDisplacementPreview } from './forced-movement.ts'
export { classifyElement, classifyHazardElement, collectWildfirePatch, previewElementalCombo, triggerElementalCombo } from './elemental-combos.ts'
export { KO_COUNTDOWN_TURNS, isUnitActive, isUnitDowned } from './types.ts'
export {
  computeCardValue,
  isIntactBarricade,
  isGeyserEruptingOnTurn,
  syncLavaGeysers,
  unitAt,
  downedHeroAt,
  unitOrDownedAt,
  getUnitByUid,
  isCellInBounds,
  isChestClaimed,
  effectiveSpeed,
  DAMAGE_DEF_HALF_POINT,
  CRIT_DAMAGE_MULTIPLIER,
  MAX_COMBAT_CRIT_CHANCE,
  capOffensiveMultiplier,
  computeMitigatedDamage,
  computeUnitMaxShield,
  computeScaledSkillHeal,
  computePoisonDamage,
  computeTurnOrderPreview,
  computeTurnActionCtCost,
  previewTurnOrderAfterAction,
  getHeroSkill,
  computeReviveHp
} from './sim/core.ts'
export {
  isStageCleared,
  isStageUnlocked,
  isEndlessUnlocked,
  getStageUnlockHint,
  getNextRecommendedStage,
  computeSquadPower,
  maxSquadSize,
  getEquipmentByUid,
  getHeroByUid,
  getTacticByUid,
  findEquipOwner,
  computeHeroStats,
  computeDeckValue,
  getMergeCandidates,
  canMergeHero,
  mergeHero,
  equipItem,
  unequipItem,
  scoreEquipmentForHero,
  findBestFitUpgrades,
  autoEquipBestFit,
  toggleSquadMember,
  salvageHeroCard,
  salvageEquipCard,
  bulkSalvageCommonDupes,
  createInitialCampaign
} from './sim/campaign.ts'
export type { ComputedHeroStats } from './sim/campaign.ts'
export {
  canBuyPack,
  buyPack
} from './sim/packs.ts'
export {
  canTraverseStep,
  elevationDamageMultiplier,
  effectiveAttackRange,
  isIndirectSkill,
  hasLineOfSight,
  computeCoverBonus,
  computeMoveTiles,
  computeEnemyThreat,
  computeDangerZone,
  findGridPath,
  computeAttackArc,
  attackArcModifiers,
  setUnitFacing,
  rotateActiveUnitFacing,
  evaluateFacingExposure,
  evaluateAllFacingExposures,
  chooseOptimalTurnEndFacing,
  beginWaitFacingPicker,
  previewWaitFacing,
  cancelWaitFacingPicker,
  computeTargetTiles,
  computeTacticTargetTiles,
  getPatternCells,
  computeMoveAttackTiles,
  refreshHighlights
} from './sim/battle-grid.ts'
export {
  computeDeployTiles,
  buildBattleObjective,
  evaluateBattleObjective,
  getObjectiveProgressText,
  getChapterObjectiveSummary,
  isDeployTile,
  moveDeployUnit,
  swapDeployUnit,
  rotateDeployUnit,
  BATTLE_OBJECTIVE_INTRO_DURATION,
  dismissBattleObjectiveIntro
} from './sim/battle-setup.ts'
export type { StartBattleOptions } from './sim/battle-setup.ts'
export {
  SAVE_KEY,
  serializeBattleState,
  validateBattleSnapshot,
  restoreBattleState,
  abandonBattle,
  createTurnBoundaryTracker,
  battleTurnBoundaryKey,
  syncTurnBoundaryTracker,
  shouldAutoSaveOnTurnBoundary,
  hydrateSave,
  createInitialState,
  serializeSave,
  loadSave,
  persistSave,
  clearSave
} from './sim/persistence.ts'
export type { StorageLike, BattleTurnBoundaryTracker } from './sim/persistence.ts'
export {
  computeCombatForecast
} from './sim/battle-forecast.ts'
export {
  applyStatus
} from './sim/battle-effects.ts'
export {
  findProvokingTaunters
} from './sim/battle-ai.ts'
export {
  confirmDeployment,
  beginBattleFromDeploy,
  startWorldEventBattle,
  startStageBattle,
  startChapterBattle,
  confirmWaitFacingPicker,
  selectHeroByUid,
  armSkill,
  armTacticCard,
  selectTile,
  lockMoveUndo,
  canUndoMove,
  undoMove,
  endPlayerTurn,
  setBattleSpeed,
  toggleBattleSpeed,
  setAutoBattle,
  toggleAutoBattle,
  cancelAutoBattle,
  executeAutoBattlePlan,
  executeAutoBattleStep,
  stepGame
} from './sim/battle-turn.ts'

// Arena pure modules
export { ARENA_COLS, ARENA_ROWS, ARENA_MAX_AP, ARENA_WALL_SLAM_DMG, ARENA_COLLISION_DMG, ARENA_CLIFF_DROP_DMG, ARENA_PULSE_BLAST_DMG, ARENA_ENEMY_TELEGRAPH_DMG, ARENA_KINETIC_LEG_RANGE, ARENA_DEPLOY_RANGE, ARENA_MAX_PRISM_TWISTS_PER_TURN, CARDINAL_DIRS, HERO_TEMPLATES, ARENA_HERO_SKILLS, ARENA_CARDS, ARENA_CARD_BY_ID, ARENA_PACK_CARDS, ARENA_USABLE_CARDS, ARENA_USABLE_CARD_BY_ID, ARENA_DEFAULT_SKILL_INDICES, ARENA_DEFAULT_USABLE_CARD_IDS, createEmptyHeroTextRecord, cloneHeroTextRecord, ARENA_PRESETS, rotateFacingCW, oppositeFacing, refractBeamDirection } from './arena-content.ts'
export type { ArenaPresetId, ArenaHeroKey, ArenaSkillId, ArenaCardId, ArenaPackCardId, ArenaUsableCardId, ArenaShardKind, ArenaTelegraphKind, ArenaPhase, ArenaSkillSpec, ArenaCardSpec, ArenaPackCardSpec, ArenaUsableCardSpec, ArenaShard, ArenaQueuedSkill, ArenaTimelineEntry, ArenaTelegraph, ArenaTelegraphTrace, ArenaUnit, ArenaPresetHeroSpawn, ArenaPresetEnemySpawn, ArenaPresetShardSpawn, ArenaPresetSpec, ArenaSimEvent, ArenaAction, ArenaLegalAction, ArenaUnitDelta, ArenaShardDelta, ArenaProjectedTelegraph, ArenaActionResult, ArenaActionPreview, ArenaSnapshot, ArenaRestartBase, ArenaState, HeroTemplate } from './arena-content.ts'
export { isInBounds, isChasmTerrain, isBeamBlockingTerrain, manhattan, getCell, getCellHeight, syncUnitTransform, cloneTelegraph, cloneQueuedSkill, cloneUnit, cloneShard, cloneCell, captureSnapshot, cloneSnapshot, restoreSnapshot, cloneRestartBase, buildPresetCells, clampPresetIndex, createArenaState, cloneArenaState, getArenaUnit, getArenaUnitAt, getArenaShardAt, getArenaHeroSkills, getUnitPerkId, getUnitRelicId, hasAliveAllyRelic, isKnockbackImmune, getArenaCardEffectiveCost } from './arena-state.ts'
export { traceBeamPath, traceTelegraphPath, getProjectedTelegraphs } from './arena-beam.ts'
export { dealUnitDamage, rotatePrismShard, removeShard, syncEnemyMeleeTelegraph, detonatePulseShard, applyImpulse, applyImpulseInternal } from './arena-impulse.ts'
export { getArenaMoveTiles, findArenaMovePath, getArenaSkillTargetTiles, getPhaseSwapEndpoints, resolvePhaseSwap, getArenaCardTargetTiles } from './arena-movement.ts'
export type { ArenaSwapEndpoint, ResolvedPhaseSwap } from './arena-movement.ts'
export { checkBattleOutcome, getFrontlineBand, compareTimelineTiebreak, getResolvedTurnOrder, resolveEnemyTurn } from './arena-ai.ts'
export { applyArenaActionCore } from './arena-actions.ts'
export { executeArenaAction, playArenaCard, previewArenaAction, undoArenaStep, resetArenaTurn, restartArena, listLegalArenaActions } from './arena-runtime.ts'
export { ARENA_CAMPAIGN_STAGES, ARENA_CAMPAIGN_STAGE_BY_ID, getArenaCampaignStage, isArenaCampaignStageUnlocked, getNextArenaCampaignStage, getStageAllowedSkills, getStageAllowedCards, createArenaStateForCampaignStage } from './arena-campaign.ts'
export type { ArenaCampaignStageIndex, ArenaCampaignCurveBand, ArenaCampaignPackId, ArenaDiegeticNudge, ArenaCampaignStageSpec } from './arena-campaign.ts'
export { ARENA_CORE_HERO_KEYS, ARENA_CORE_CARD_IDS, MIN_ARENA_DECK_SIZE, MAX_ARENA_DECK_SIZE, ARENA_THEMED_PACK_COST, ARENA_THEMED_PACK_DROPS, ARENA_PACK_COMPLETION_REFUND_RATIO, ARENA_REPLAY_GOLD_RATIO, ARENA_HERO_BASE_PERKS, ARENA_HERO_PERKS, ARENA_HERO_PERK_LIST, ARENA_HERO_PERK_BY_ID, ARENA_RELICS, ARENA_RELIC_BY_ID, ARENA_EXTENDED_CARDS, ARENA_CARD_EXTENDED_BY_ID, ARENA_THEMED_PACKS, ARENA_THEMED_PACK_BY_ID, getArenaPackItemKind, getArenaPackItemName, createInitialArenaProgress, isArenaPackItemOwned, isArenaPackComplete, openThemedArenaPack, toggleArenaDeckCard, equipArenaHeroPerk, canHeroEquipRelic, equipArenaHeroRelic, applyArenaLoadout, recordArenaStageClear, serializeArenaProgress, deserializeArenaProgress } from './arena-perks.ts'
export type { ArenaExtendedCardId, ArenaRelicId, ArenaHeroPerkId, ArenaThemedPackId, ArenaPackItemKind, ArenaPackItemId, ArenaHeroPerkEffect, ArenaHeroBasePerkSpec, ArenaHeroPerkSpec, ArenaRelicEffect, ArenaRelicSpec, ArenaCardTargeting, ArenaExtendedCardSpec, ArenaThemedPackSpec, ArenaProgressState, ArenaPackOpenOptions, ArenaPackOpenOptionsArg, ArenaPackOpenResult, ArenaDeckToggleResult, ArenaPerkEquipResult, ArenaRelicEquipResult, ArenaStageClearResult } from './arena-perks.ts'
export { ARENA_PROGRESS_SAVE_KEY, loadArenaProgress, saveArenaProgress } from './arena-progress-store.ts'
export { ARENA_LEVEL_COLS, ARENA_LEVEL_ROWS, ARENA_STRATEGY_TAGS, ARENA_CURVE_BANDS, ARENA_SOLVER_LEGACY_BUDGET, ARENA_SOLVER_BUDGETS, clampInt, cloneUnitForSnapshot, cloneShardForSnapshot, createArenaStateFromBlueprint, blueprintFromPreset, serializeBlueprint, parseBlueprint, createSeededRng, hashString, blueprintLayoutHash } from './arena-level-blueprint.ts'
export type { ArenaStrategyTag, ArenaCurveBand, ArenaSolverOutcome, ArenaSolverBudget, ArenaBlueprintHero, ArenaBlueprintEnemy, ArenaBlueprintShard, ArenaLevelBlueprint } from './arena-level-blueprint.ts'
export { generateCandidateBlueprint } from './arena-level-generator.ts'
export type { GenerateCandidateOptions } from './arena-level-generator.ts'
export { isSkillAllowed, gameActionId, actionLabel, serializeStateCore, aliveAlliesCount, isCleanVictory, outcomeText, applyActionFast, summarizeDeltas, prioritizeLegalActions } from './arena-level-search.ts'
export type { FastApplyResult, DeltaSummary } from './arena-level-search.ts'
export { runNaiveGreedy, runOneStepAgent } from './arena-level-agents.ts'
export { solveTacticalLines, computeOrderSensitivity, analyzeWinningLine } from './arena-level-solver.ts'
export type { WinningLine, SolverResult, LineAnalysis } from './arena-level-solver.ts'
export { evaluateArenaBlueprint } from './arena-level-evaluator.ts'
export { ARENA_MIN_DISTINCT_WINNING_LINES } from './arena-level-evaluator.ts'
export type { EvaluateArenaOptions, ArenaEvaluation } from './arena-level-evaluator.ts'
export { mineCuratedLevels } from './arena-level-miner.ts'
export type { MineCuratedLevelsOptions, MinedLevelEntry, MineCuratedLevelsStats, MineCuratedLevelsResult } from './arena-level-miner.ts'
export { createArenaDecisionAgent } from './arena-decision-agent.ts'
export type { ArenaDecisionAgentHost } from './arena-decision-agent.ts'
