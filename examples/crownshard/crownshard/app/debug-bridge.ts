import { focusDioramaOnStage } from '../world-map-3d.ts'
import { buyPack, canUndoMove, computeCombatForecast, computeDeckValue, countBattleDestructibleCover, countUniqueTelegraphTiles, countUpgradedEquipment, craftEquipment, craftHero, getActiveDiscoveryTip, getCodexProgress, getEquipUpgradePreview, getEquipmentByUid, getHeroActiveGearSetIds, getHeroByUid, getHeroEquipFamily, getMaxLivingBossPhase, getObjectiveProgressText, getPackPityStatus, getSquadBondSummary, getTotalBondRanks, moveDeployUnit, needsSubSpecChoice, needsTier4SpecChoice, normalizeEquipUpgradeLevel, rotateDeployUnit, selectHeroSubSpec, selectHeroTier4Spec, selectTile, setAutoBattle, setBattleSpeed, swapDeployUnit } from '../simulation.ts'
import type { CodexTab } from '../simulation.ts'
import { isUnitDowned } from '../types.ts'
import type { BattleSpeedMultiplier, FacingDir, HeroClassId, HeroSubSpecId, HeroTier4SpecId, PackId } from '../types.ts'
import { isWorldMapRevealed } from '../progression-unlocks.ts'
import { getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import { ACT_ID_ALIASES, syncUi, openWorldMap, openCamp, openCodex, runBestFit, saveNow, resumeSavedBattle, discardResumableBattle, dismissCurrentDiscoveryTip, skipAllTipsNow, resetDiscoveryTipsNow, getVisibleTutorialScreen } from './session.ts'
import type { CrownshardSession, CampTab } from './session.ts'
import { skipPackCeremony, startPackCeremony } from './ceremonies.ts'
import { confirmDeployAndStart, performUndoMove, toggleDangerZone, toggleCombatLog, handleToggleBattleSpeed, handleToggleAutoBattle, resolveActiveForecast } from './battle-controller.ts'

export function installDebugBridge(s: CrownshardSession): void {
  const renderUiNow = () => syncUi(s, true)
    s.ui.exposeGlobal({
      property: ['__ridgetopUi', '__CROWNSHARD__'],
      aliases: ACT_ID_ALIASES,
      onAct: () => {
        s.uiDirty = true
        s.hudRev++
      },
      renderNow: phase => {
        if (phase === 'before') syncUi(s, false)
        else if (s.uiDirty || s.ui.dirty) syncUi(s, true)
      },
      getState: () => ({
        screen: s.screen,
        campTab: s.campTab,
        activeGuidedTipId: (() => {
          const tutScreen = getVisibleTutorialScreen(s)
          if (!tutScreen) return null
          return (tutScreen === 'battle'
            ? getActiveDiscoveryTip(s.state)
            : getActiveScreenDiscoveryTip(s.state.campaign, tutScreen))?.id ?? null
        })(),
        tutorialStepIndex: s.tutorialStepIndex,
        worldFlyInActive: Boolean(s.pendingWorldFlyIn),
        sceneTransitionActive: Boolean(s.sceneTransition),
        backend: s.renderer.name,
        showPerfPanel: s.showPerfPanel,
        fps: Math.round(s.perf.snapshot().fps),
        gold: s.state.campaign.gold,
        dust: s.state.campaign.dust,
        shards: s.state.campaign.shards,
        packsSinceEpic: s.state.campaign.packsSinceEpic,
        packsSinceLegendary: s.state.campaign.packsSinceLegendary,
        pity: getPackPityStatus(s.state.campaign),
        chaptersCleared: s.state.campaign.chaptersCleared,
        clearedStageIds: s.state.campaign.clearedStageIds.slice(),
        clearedStageTiers: { ...s.state.campaign.clearedStageTiers },
        selectedStageId: s.state.campaign.selectedStageId,
        worldInspectorTab: s.activeWorldInspectorTab,
        worldEventsCount: s.state.campaign.worldEvents.length,
        selectedWorldEventId: s.selectedWorldEventId,
        activeWorldEventId: s.state.battle?.activeWorldEventId ?? null,
        battleDifficultyTier: s.state.battle?.difficultyTier ?? null,
        battleMutators: s.state.battle ? s.state.battle.mutators.slice() : [],
        battleWeather: s.state.battle?.weather ?? null,
        battleTimeOfDay: s.state.battle?.timeOfDay ?? null,
        weatherInspectorOpen: s.weatherInspectorOpen,
        packAnimPhase: s.packAnim?.phase ?? null,
        resultAnimTime: Math.round(s.resultAnimTime * 100) / 100,
        heroesCount: s.state.campaign.heroes.length,
        equipmentCount: s.state.campaign.equipment.length,
        tacticsCount: s.state.campaign.tactics.length,
        deckValue: computeDeckValue(s.state.campaign),
        battlePhase: s.state.battle?.phase ?? null,
        battleObjective: s.state.battle ? { kind: s.state.battle.objective.kind, label: s.state.battle.objective.label, progress: getObjectiveProgressText(s.state.battle) } : null,
        deployTilesCount: s.state.battle?.deployTiles.length ?? 0,
        battleCols: s.state.battle?.cols ?? 0,
        battleRows: s.state.battle?.rows ?? 0,
        battleTurn: s.state.battle?.turn ?? 0,
        battleAp: s.state.battle?.ap ?? 0,
        activeUnitUid: s.state.battle?.activeUnitUid ?? null,
        facingPicker: s.state.battle?.facingPicker ? { ...s.state.battle.facingPicker } : null,
        hoveredTurnUnitUid: s.hoveredTurnUnitUid,
        hoveredArmoryEquipUid: s.hoveredArmoryEquipUid,
        inspectedArmoryEquipUid: s.inspectedArmoryEquipUid,
        selectedEquipUpgradeLevel: (() => {
          const uid = s.inspectedArmoryEquipUid ?? s.hoveredArmoryEquipUid
          const eq = getEquipmentByUid(s.state.campaign, uid)
          return eq ? normalizeEquipUpgradeLevel(eq.upgradeLevel) : null
        })(),
        upgradedEquipCount: countUpgradedEquipment(s.state.campaign),
        canUpgradeSelectedEquip: (() => {
          const uid = s.inspectedArmoryEquipUid ?? s.hoveredArmoryEquipUid
          const preview = uid ? getEquipUpgradePreview(s.state.campaign, uid) : null
          return Boolean(preview && (preview.canFuseDuplicate || preview.canGoldReforge))
        })(),
        selectedHeroEquipFamily: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h ? getHeroEquipFamily(h.heroId) : null
        })(),
        selectedHeroActiveSets: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h ? getHeroActiveGearSetIds(s.state.campaign, h) : []
        })(),
        selectedHeroSubSpecId: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h?.subSpecId ?? null
        })(),
        selectedHeroTier4SpecId: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h?.tier4SpecId ?? null
        })(),
        selectedHeroNeedsSubSpec: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h ? needsSubSpecChoice(h) : false
        })(),
        selectedHeroNeedsTier4Spec: (() => {
          const h = getHeroByUid(s.state.campaign, s.state.campaign.selectedCampHeroUid) ?? s.state.campaign.heroes[0]
          return h ? needsTier4SpecChoice(h) : false
        })(),
        armoryCompatibleFilter: s.armoryCompatibleFilter,
        turnOrder: s.state.battle?.turnOrder.map(t => t.name) ?? [],
        battleAlliesAlive: s.state.battle ? s.state.battle.units.filter(u => u.alive && u.team === 'ally').length : 0,
        battleAlliesDowned: s.state.battle ? s.state.battle.units.filter(u => isUnitDowned(u)).length : 0,
        battleEnemiesAlive: s.state.battle ? s.state.battle.units.filter(u => u.alive && u.team === 'enemy').length : 0,
        destructibleCoverCount: countBattleDestructibleCover(s.state.battle).intactCount,
        shatteredCoverCount: countBattleDestructibleCover(s.state.battle).shatteredCount,
        activeTipId: getActiveDiscoveryTip(s.state)?.id ?? null,
        seenTips: s.state.campaign.seenTips.slice(),
        tipsDisabled: s.state.campaign.tipsDisabled === true,
        discoveredEnemies: s.state.campaign.discoveredEnemies.slice(),
        codexTab: s.codexTab,
        codexProgress: getCodexProgress(s.state.campaign),
        hasResumableBattle: Boolean(s.resumableBattle),
        resumableBattleTurn: s.resumableBattle?.turn ?? 0,
        resumableBattleStageId: s.resumableBattle?.stageId ?? null,
        moveAttackTargets: s.state.battle ? s.state.battle.moveAttackTiles.map(t => ({ col: t.col, row: t.row, fromCol: t.fromCol, fromRow: t.fromRow })) : [],
        canUndoMove: canUndoMove(s.state.battle),
        dangerZoneOn: s.dangerZoneOn,
        bossTelegraphCount: s.state.battle ? s.state.battle.bossTelegraphs.length : 0,
        bossTelegraphTilesCount: s.state.battle ? countUniqueTelegraphTiles(s.state.battle.bossTelegraphs) : 0,
        bossPhaseMax: s.state.battle ? getMaxLivingBossPhase(s.state.battle) : 0,
        battleSpeed: s.state.battle?.battleSpeed ?? s.state.campaign.battleSpeed,
        autoBattle: s.state.battle?.autoBattle ?? false,
        activeBondPairsCount: s.state.battle ? s.state.battle.bondPairsActive.length : getSquadBondSummary(s.state.campaign).length,
        totalBondRanks: getTotalBondRanks(s.state.campaign.heroBonds),
        activeBanterText: s.state.battle?.activeBanter?.text ?? null,
        mobileHandOpen: s.mobileHandOpen,
        campCollapsed: s.mobileCampCollapsed,
        focusMode: s.focusMode,
        turnTimelineExpanded: s.turnTimelineExpanded,
        inputModality: s.modalityTracker.getModality(),
        worldMapRevealed: isWorldMapRevealed(s.state.campaign),
        cameraZoom: Math.round(s.scene.getCameraZoom() * 1000) / 1000,
        cameraYaw: Math.round(s.scene.getCameraYaw() * 1000) / 1000,
        gridCursor: {
          active: s.gridCursor.active,
          col: s.gridCursor.col,
          row: s.gridCursor.row,
          inputMode: s.gridCursor.inputMode
        }
      }),
      extra: {
        perf: () => s.perf.snapshot(),
        perfLog: () => s.perfLogger.getHistory(),
        openWorldMap: (stageId?: string) => {
          openWorldMap(s, stageId)
          renderUiNow()
        },
        setWorldMapView: (panX: number, panY: number, zoom: number) => {
          focusDioramaOnStage(s.worldMap3DCam, panX, panY, zoom, true)
          s.uiDirty = true
          renderUiNow()
        },
        openCamp: (tab: CampTab = 'squad') => {
          openCamp(s, tab)
          renderUiNow()
        },
        openCodex: (tab?: CodexTab) => {
          openCodex(s, tab)
          renderUiNow()
        },
        skipPackAnim: () => {
          skipPackCeremony(s)
          renderUiNow()
        },
        zoom: (z: number) => {
          s.scene.setCameraZoom(z)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return s.scene.getCameraZoom()
        },
        snapCameraYaw: (steps: number) => {
          const yaw = s.scene.snapCameraYaw(steps)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return yaw
        },
        setCameraYaw: (rad: number, instant = false) => {
          const yaw = s.scene.setCameraYaw(rad, instant)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return yaw
        },
        autoEquip: (heroUid?: string) => {
          const uid = heroUid ?? s.state.campaign.selectedCampHeroUid ?? s.state.campaign.heroes[0]?.uid
          if (!uid) return 0
          const count = runBestFit(s, uid)
          renderUiNow()
          return count
        },
        selectHeroSubSpec: (subSpecId: HeroSubSpecId, heroUid?: string) => {
          const uid = heroUid ?? s.state.campaign.selectedCampHeroUid ?? s.state.campaign.heroes[0]?.uid
          if (!uid) return false
          const ok = selectHeroSubSpec(s.state, uid, subSpecId)
          if (ok) { saveNow(s); s.uiDirty = true; renderUiNow() }
          return ok
        },
        selectHeroTier4Spec: (tier4SpecId: HeroTier4SpecId, heroUid?: string) => {
          const uid = heroUid ?? s.state.campaign.selectedCampHeroUid ?? s.state.campaign.heroes[0]?.uid
          if (!uid) return false
          const ok = selectHeroTier4Spec(s.state, uid, tier4SpecId)
          if (ok) { saveNow(s); s.uiDirty = true; renderUiNow() }
          return ok
        },
        selectTile: (col: number, row: number) => {
          s.lockedForecastCell = null
          const ok = selectTile(s.state, col, row)
          if (ok) { s.uiDirty = true; s.hudRev++; renderUiNow() }
          return ok
        },
        confirmDeployment: () => {
          const ok = confirmDeployAndStart(s)
          if (ok) renderUiNow()
          return ok
        },
        moveDeployUnit: (unitUid: string, col: number, row: number) => {
          const ok = moveDeployUnit(s.state, unitUid, col, row)
          if (ok) { s.uiDirty = true; s.hudRev++; renderUiNow() }
          return ok
        },
        swapDeployUnit: (uidA: string, uidB: string) => {
          const ok = swapDeployUnit(s.state, uidA, uidB)
          if (ok) { s.uiDirty = true; s.hudRev++; renderUiNow() }
          return ok
        },
        rotateDeployUnit: (unitUid?: string, dir?: FacingDir) => {
          const ok = rotateDeployUnit(s.state, unitUid, dir)
          if (ok) { s.uiDirty = true; s.hudRev++; renderUiNow() }
          return ok
        },
        undoMove: () => {
          const ok = performUndoMove(s)
          if (ok) renderUiNow()
          return ok
        },
        toggleDangerZone: () => {
          toggleDangerZone(s)
          renderUiNow()
          return s.dangerZoneOn
        },
        toggleCombatLog: () => {
          toggleCombatLog(s)
          renderUiNow()
          return s.combatLogOpen
        },
        toggleBattleSpeed: () => {
          const next = handleToggleBattleSpeed(s)
          renderUiNow()
          return next
        },
        setBattleSpeed: (speed: BattleSpeedMultiplier) => {
          const next = setBattleSpeed(s.state, speed)
          saveNow(s)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return next
        },
        toggleAutoBattle: () => {
          const next = handleToggleAutoBattle(s)
          renderUiNow()
          return next
        },
        setAutoBattle: (enabled: boolean) => {
          const next = setAutoBattle(s.state, enabled)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return next
        },
        previewTile: (col: number, row: number) => {
          const fc = computeCombatForecast(s.state, col, row)
          if (!fc) {
            s.lockedForecastCell = null
            s.scene.setForecast(null)
            s.uiDirty = true
            s.hudRev++
            renderUiNow()
            return null
          }
          s.lockedForecastCell = { col, row }
          s.mobileHandOpen = false
          s.scene.setForecast(fc)
          s.uiDirty = true
          s.hudRev++
          renderUiNow()
          return fc
        },
        forecast: () => resolveActiveForecast(s),
        buyPack: (id: PackId) => {
          const res = buyPack(s.state, id)
          if (res) {
            saveNow(s)
            startPackCeremony(s, id, res)
            s.uiDirty = true
            renderUiNow()
          }
          return Boolean(res)
        },
        craftHero: (heroId: HeroClassId) => {
          const card = craftHero(s.state, heroId)
          if (card) {
            saveNow(s)
            s.uiDirty = true
            renderUiNow()
          }
          return Boolean(card)
        },
        craftEquipment: (equipId: string) => {
          const card = craftEquipment(s.state, equipId)
          if (card) {
            saveNow(s)
            s.uiDirty = true
            renderUiNow()
          }
          return Boolean(card)
        },
        resumeBattle: () => {
          const ok = resumeSavedBattle(s)
          renderUiNow()
          return ok
        },
        abandonBattle: () => {
          discardResumableBattle(s)
          renderUiNow()
        },
        saveNow: () => {
          saveNow(s)
        },
        dismissTip: () => {
          const ok = dismissCurrentDiscoveryTip(s)
          renderUiNow()
          return ok
        },
        skipAllTips: () => {
          skipAllTipsNow(s)
          renderUiNow()
        },
        resetTips: () => {
          resetDiscoveryTipsNow(s)
          renderUiNow()
        }
      }
    })
}
