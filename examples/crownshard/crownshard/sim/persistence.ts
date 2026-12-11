import { CHAPTERS, CHAPTER_BY_ID, ENEMY_SPECS, EQUIPMENT_BY_ID, HERO_LIST, PLAYABLE_CHAPTERS } from '../data.ts'
import { sanitizeHeroEquipmentFamilies } from '../equip-families.ts'
import { normalizeEquipUpgradeLevel } from '../gear-upgrade.ts'
import { backfillDiscoveredEnemiesFromStages, discoverBattleEnemiesInCodex, normalizeDiscoveredEnemies } from '../codex.ts'
import { MAX_COMBAT_LOG_ENTRIES, sanitizeCombatLogEntries } from '../combat-log.ts'
import { getActiveBattleBondPairs, sanitizeActiveBattleBondPairs, sanitizeHeroBonds } from '../hero-bonds.ts'
import { CRACKED_PILLAR_DEFAULT_HP } from '../destructible-cover.ts'
import { BARRICADE_DEFAULT_HP, KO_COUNTDOWN_TURNS, MAX_HEIGHT_LEVEL, MAX_POISON_STACKS, cellHeightLevel, defaultTerrainHeightLevel, facingToYaw, isUnitDowned, terrainElevation, terrainWalkable } from '../types.ts'
import type { BattleAtmosphere, BattleCellSnapshot, BattleObjectiveKind, EndlessBlessingId, BattleObjectiveSnapshot, BattleObjectiveState, BattleSaveSnapshot, BattleState, BattleUnit, BattleUnitSnapshot, BattleWeatherId, BiomeId, CampaignState, DifficultyLevel, EnemyArchetypeId, FacingDir, GameState, GridCell, GridCoord, HeroClassId, OwnedEquipCard, OwnedHeroCard, OwnedTacticCard, SaveData, SavedCampaignState, StageDifficultyTier, StageMutatorId, TileTerrain, TimeOfDayId, WorldEventKind } from '../types.ts'
import { isBattleWeatherId, isTimeOfDayId, resolveBattleAtmosphere } from '../weather.ts'
import { normalizeHeroLevel, normalizeHeroXp } from '../leveling.ts'
import { computeFootprintWorldCenter, getFootprintCellsAt, getUnitFootprintCells, getUnitFootprintSize } from '../expansion-act2.ts'
import { CROWNLESS_DEEP_MAX_FLOOR, getGauntletMaxRounds, normalizeCrownlessDeepFloorCleared } from '../expansion-endgame.ts'
import { checkDiscoveryTipForBattle, normalizeSeenTips } from '../discovery-tips.ts'
import { DEFAULT_BATTLE_SPEED, normalizeBattleSpeed } from '../auto-battle.ts'
import { isStageDifficultyTier, isStageMutatorId, normalizeStageMutators, sanitizeClearedStageTiers } from '../mutators.ts'
import { cloneStageMechanicState, createInitialStageMechanicState, normalizeOakhavenExchange, validateStageMechanicSnapshot } from '../expansion-act1.ts'
import { sanitizeClaimedMasteryMilestones, sanitizeClaimedStageMasteryChests, sanitizeStageMastery } from '../mastery.ts'
import { abandonEndlessRun, cloneEndlessRunState, isEndlessBlessingId, normalizeEndlessBlessings, sanitizeEndlessRunState } from '../endless-roguelite.ts'
import { cloneWorldMapEvent, isWorldEventKind, sanitizeWorldMapEvents } from '../world-events.ts'
import { cloneBossTelegraphs, validateBossTelegraphs } from '../boss-telegraphs.ts'
import { sanitizeHeroSubSpec, sanitizeHeroTier4Spec } from '../sub-specializations.ts'
import { clamp, isCellInBounds, isGeyserEruptingOnTurn } from './core.ts'
import { isStageUnlocked, getNextRecommendedStage, createInitialCampaign } from './campaign.ts'
import { refreshHighlights } from './battle-grid.ts'
import { buildBattleObjective, computeDeployTiles } from './battle-setup.ts'

export const SAVE_KEY = 'ridgetop.crownshard.save.v1'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

const TERRAIN_LOOKUP: ReadonlyMap<string, TileTerrain> = new Map<string, TileTerrain>([
  ['grass', 'grass'],
  ['stone', 'stone'],
  ['hill', 'hill'],
  ['bridge', 'bridge'],
  ['water', 'water'],
  ['shrine', 'shrine'],
  ['pillar', 'pillar'],
  ['cracked_pillar', 'cracked_pillar'],
  ['lava', 'lava'],
  ['snow', 'snow'],
  ['darkstone', 'darkstone'],
  ['stairs', 'stairs'],
  ['void', 'void'],
  ['lava_geyser', 'lava_geyser'],
  ['ice', 'ice'],
  ['cursed_altar', 'cursed_altar'],
  ['tall_grass', 'tall_grass'],
  ['barricade', 'barricade']
])

const BIOME_LOOKUP: ReadonlyMap<string, BiomeId> = new Map<string, BiomeId>([
  ['meadow', 'meadow'],
  ['river', 'river'],
  ['crypt', 'crypt'],
  ['frost', 'frost'],
  ['volcano', 'volcano'],
  ['throne', 'throne'],
  ['dunes', 'dunes'],
  ['aether', 'aether'],
  ['expanse', 'expanse']
])

const FACING_LOOKUP: ReadonlyMap<string, FacingDir> = new Map<string, FacingDir>([
  ['n', 'n'],
  ['s', 's'],
  ['e', 'e'],
  ['w', 'w']
])

const HERO_ID_LOOKUP: ReadonlyMap<string, HeroClassId> = new Map<string, HeroClassId>(
  HERO_LIST.map(h => [h.id, h.id])
)

const ENEMY_ID_LOOKUP: ReadonlyMap<string, EnemyArchetypeId> = new Map<string, EnemyArchetypeId>([
  ['goblin', 'goblin'],
  ['bone_archer', 'bone_archer'],
  ['orc_brute', 'orc_brute'],
  ['bog_shaman', 'bog_shaman'],
  ['crypt_knight', 'crypt_knight'],
  ['frost_golem', 'frost_golem'],
  ['eclipse_archon', 'eclipse_archon'],
  ['ember_pyromancer', 'ember_pyromancer'],
  ['ice_wraith', 'ice_wraith'],
  ['bone_necromancer', 'bone_necromancer'],
  ['bone_thrall', 'bone_thrall'],
  ['river_troll', 'river_troll'],
  ['briar_warlord', 'briar_warlord'],
  ['mire_matriarch', 'mire_matriarch'],
  ['ash_inquisitor', 'ash_inquisitor'],
  ['frost_jarl', 'frost_jarl'],
  ['magma_warden', 'magma_warden'],
  ['dune_sovereign_boss', 'dune_sovereign_boss'],
  ['astral_warden_boss', 'astral_warden_boss'],
  ['unbroken_crown_boss', 'unbroken_crown_boss'],
  ['lich_vaelen', 'lich_vaelen'],
  ['frostwyrm_rimefang', 'frostwyrm_rimefang'],
  ['ignis_titan', 'ignis_titan'],
  ['abyssal_sentinel', 'abyssal_sentinel']
])

function toDifficultyLevel(raw: number): DifficultyLevel {
  const n = clamp(Math.floor(raw), 1, 8)
  if (n === 1) return 1
  if (n === 2) return 2
  if (n === 3) return 3
  if (n === 4) return 4
  if (n === 5) return 5
  if (n === 6) return 6
  if (n === 7) return 7
  return 8
}

function toStarTier(raw: number): 1 | 2 | 3 | 4 {
  if (!Number.isFinite(raw)) return 1
  const s = clamp(Math.round(raw), 1, 4)
  if (s === 1) return 1
  if (s === 2) return 2
  if (s === 3) return 3
  return 4
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function cloneCampaignFromSave(c: SavedCampaignState, fallbackSeed: number): CampaignState {
  const rawCount = Number.isFinite(c.chaptersCleared) ? clamp(Math.floor(c.chaptersCleared), 0, PLAYABLE_CHAPTERS.length) : 0
  const clearedStageIds: string[] = Array.isArray(c.clearedStageIds)
    ? c.clearedStageIds.filter((id): id is string => typeof id === 'string' && Boolean(CHAPTER_BY_ID[id]) && !CHAPTER_BY_ID[id].comingSoon)
    : PLAYABLE_CHAPTERS.slice(0, rawCount).map(ch => ch.id)
  const dedupCleared = Array.from(new Set(clearedStageIds))
  const cloned: CampaignState = {
    seed: Number.isFinite(c.seed) ? (c.seed >>> 0) || 1337 : fallbackSeed,
    nextUid: Number.isFinite(c.nextUid) && c.nextUid > 0 ? Math.floor(c.nextUid) : 100,
    gold: Number.isFinite(c.gold) && c.gold >= 0 ? Math.floor(c.gold) : 100,
    dust: isFiniteNum(c.dust) && c.dust >= 0 ? Math.floor(c.dust) : 0,
    shards: isFiniteNum(c.shards) && c.shards >= 0 ? Math.floor(c.shards) : 0,
    chaptersCleared: dedupCleared.length,
    clearedStageIds: dedupCleared,
    clearedStageTiers: sanitizeClearedStageTiers(c.clearedStageTiers, dedupCleared),
    stageMastery: sanitizeStageMastery(c.stageMastery, dedupCleared),
    claimedStageMasteryChests: sanitizeClaimedStageMasteryChests(c.claimedStageMasteryChests),
    claimedMasteryMilestones: sanitizeClaimedMasteryMilestones(c.claimedMasteryMilestones),
    selectedStageId: typeof c.selectedStageId === 'string' && CHAPTER_BY_ID[c.selectedStageId]
      ? c.selectedStageId
      : CHAPTERS[0].id,
    endlessBest: Number.isFinite(c.endlessBest) ? Math.max(0, Math.floor(c.endlessBest)) : 0,
    endlessRun: sanitizeEndlessRunState(c.endlessRun),
    crownlessDeepFloor: normalizeCrownlessDeepFloorCleared(c.crownlessDeepFloor),
    ...(isFiniteNum(c.crownlessDeepSelectedFloor)
      ? {
          crownlessDeepSelectedFloor: clamp(
            Math.floor(c.crownlessDeepSelectedFloor),
            1,
            Math.min(CROWNLESS_DEEP_MAX_FLOOR, normalizeCrownlessDeepFloorCleared(c.crownlessDeepFloor) + 1)
          )
        }
      : {}),
    ...(c.crownlessDeepRewardClaimed === true ? { crownlessDeepRewardClaimed: true } : {}),
    battlesWon: Number.isFinite(c.battlesWon) ? Math.max(0, Math.floor(c.battlesWon)) : 0,
    packsOpened: Number.isFinite(c.packsOpened) ? Math.max(0, Math.floor(c.packsOpened)) : 0,
    packsSinceEpic: isFiniteNum(c.packsSinceEpic) ? Math.max(0, Math.floor(c.packsSinceEpic)) : 0,
    packsSinceLegendary: isFiniteNum(c.packsSinceLegendary) ? Math.max(0, Math.floor(c.packsSinceLegendary)) : 0,
    heroes: c.heroes.map(h => {
      const level = normalizeHeroLevel(h.level)
      const xp = normalizeHeroXp(level, h.xp)
      const stars = toStarTier(h.stars)
      const subSpecId = sanitizeHeroSubSpec(h.heroId, stars, h.subSpecId)
      const tier4SpecId = sanitizeHeroTier4Spec(h.heroId, stars, subSpecId, h.tier4SpecId)
      return {
        uid: h.uid,
        heroId: h.heroId,
        stars,
        ...(subSpecId !== undefined ? { subSpecId } : {}),
        ...(tier4SpecId !== undefined ? { tier4SpecId } : {}),
        level,
        xp,
        weaponUid: h.weaponUid,
        armorUid: h.armorUid,
        relicUid: h.relicUid,
        locked: h.locked === true
      }
    }),
    equipment: Array.isArray(c.equipment)
      ? c.equipment.map(e => {
          const upgradeLevel = normalizeEquipUpgradeLevel(e.upgradeLevel)
          return {
            uid: e.uid,
            equipId: e.equipId,
            slot: e.slot,
            locked: e.locked === true,
            ...(upgradeLevel > 0 ? { upgradeLevel } : {})
          }
        })
      : [],
    tactics: Array.isArray(c.tactics) ? c.tactics.map(t => ({ ...t })) : [],
    ...(Array.isArray(c.activeTacticDeckUids)
      ? { activeTacticDeckUids: c.activeTacticDeckUids.filter((u): u is string => typeof u === 'string') }
      : {}),
    squadUids: Array.isArray(c.squadUids) && c.squadUids.length ? c.squadUids.slice() : [c.heroes[0].uid],
    selectedCampHeroUid: c.selectedCampHeroUid ?? c.heroes[0].uid,
    lastPackReveal: [],
    seenTips: normalizeSeenTips(c.seenTips),
    tipsDisabled: c.tipsDisabled === true,
    actionCameraEnabled: c.actionCameraEnabled !== false,
    discoveredEnemies: normalizeDiscoveredEnemies(c.discoveredEnemies, dedupCleared),
    battleSpeed: normalizeBattleSpeed(c.battleSpeed),
    oakhavenExchange: normalizeOakhavenExchange(
      c.oakhavenExchange,
      Number.isFinite(c.battlesWon) ? Math.max(0, Math.floor(c.battlesWon)) : 0
    ),
    worldEvents: sanitizeWorldMapEvents(c.worldEvents),
    heroBonds: sanitizeHeroBonds(c.heroBonds)
  }
  sanitizeHeroEquipmentFamilies(cloned)
  if (!isStageUnlocked(cloned, cloned.selectedStageId)) {
    cloned.selectedStageId = getNextRecommendedStage(cloned).id
  }
  return cloned
}

const OBJECTIVE_KIND_LOOKUP: ReadonlyMap<string, BattleObjectiveKind> = new Map<string, BattleObjectiveKind>([
  ['rout', 'rout'],
  ['assassinate', 'assassinate'],
  ['defend', 'defend'],
  ['seize', 'seize']
])

function serializeObjective(obj: BattleObjectiveState): BattleObjectiveSnapshot {
  return {
    kind: obj.kind,
    label: obj.label,
    description: obj.description,
    ...(obj.targetEnemyUid !== undefined ? { targetEnemyUid: obj.targetEnemyUid } : {}),
    ...(obj.targetName !== undefined ? { targetName: obj.targetName } : {}),
    ...(obj.targetTurns !== undefined ? { targetTurns: obj.targetTurns } : {}),
    ...(obj.protectTile !== undefined ? { protectTile: { col: obj.protectTile.col, row: obj.protectTile.row } } : {}),
    ...(obj.protectLabel !== undefined ? { protectLabel: obj.protectLabel } : {}),
    ...(obj.protectBreached ? { protectBreached: true } : {}),
    ...(obj.goalTile !== undefined ? { goalTile: { col: obj.goalTile.col, row: obj.goalTile.row } } : {}),
    ...(obj.goalLabel !== undefined ? { goalLabel: obj.goalLabel } : {}),
    ...(obj.seized ? { seized: true } : {}),
    ...(obj.chestTiles.length > 0 ? { chestTiles: obj.chestTiles.map(c => ({ col: c.col, row: c.row })) } : {}),
    ...(obj.claimedChests.length > 0 ? { claimedChests: obj.claimedChests.map(c => ({ col: c.col, row: c.row })) } : {}),
    ...(obj.requiredChests > 0 ? { requiredChests: obj.requiredChests } : {}),
    ...(obj.turnLimit !== undefined ? { turnLimit: obj.turnLimit } : {}),
    roundsElapsed: obj.roundsElapsed
  }
}

function validateCoord(raw: unknown, cols: number, rows: number): GridCoord | null {
  if (!isRecord(raw) || !isFiniteNum(raw.col) || !isFiniteNum(raw.row)) return null
  const col = Math.floor(raw.col)
  const row = Math.floor(raw.row)
  if (!isCellInBounds(col, row, cols, rows)) return null
  return { col, row }
}

function validateObjectiveSnapshot(
  raw: unknown,
  cols: number,
  rows: number
): BattleObjectiveSnapshot | null {
  if (!isRecord(raw)) return null
  const kind = typeof raw.kind === 'string' ? OBJECTIVE_KIND_LOOKUP.get(raw.kind) : undefined
  if (!kind) return null
  if (typeof raw.label !== 'string' || typeof raw.description !== 'string') return null
  if (!isFiniteNum(raw.roundsElapsed) || raw.roundsElapsed < 0) return null

  const targetEnemyUid = typeof raw.targetEnemyUid === 'string' && raw.targetEnemyUid.length > 0 ? raw.targetEnemyUid : undefined
  const targetName = typeof raw.targetName === 'string' && raw.targetName.length > 0 ? raw.targetName : undefined
  const targetTurns = isFiniteNum(raw.targetTurns) && raw.targetTurns > 0 ? Math.floor(raw.targetTurns) : undefined
  const protectTile = raw.protectTile !== undefined ? validateCoord(raw.protectTile, cols, rows) ?? undefined : undefined
  const protectLabel = typeof raw.protectLabel === 'string' && raw.protectLabel.length > 0 ? raw.protectLabel : undefined
  const protectBreached = raw.protectBreached === true
  const goalTile = raw.goalTile !== undefined ? validateCoord(raw.goalTile, cols, rows) ?? undefined : undefined
  const goalLabel = typeof raw.goalLabel === 'string' && raw.goalLabel.length > 0 ? raw.goalLabel : undefined
  const seized = raw.seized === true

  const chestTiles: GridCoord[] = []
  if (Array.isArray(raw.chestTiles)) {
    for (const item of raw.chestTiles) {
      const c = validateCoord(item, cols, rows)
      if (c) chestTiles.push(c)
    }
  }
  const claimedChests: GridCoord[] = []
  if (Array.isArray(raw.claimedChests)) {
    for (const item of raw.claimedChests) {
      const c = validateCoord(item, cols, rows)
      if (c) claimedChests.push(c)
    }
  }
  const requiredChests = isFiniteNum(raw.requiredChests) && raw.requiredChests >= 0 ? Math.floor(raw.requiredChests) : 0
  const turnLimit = isFiniteNum(raw.turnLimit) && raw.turnLimit > 0 ? Math.floor(raw.turnLimit) : undefined

  return {
    kind,
    label: raw.label,
    description: raw.description,
    ...(targetEnemyUid !== undefined ? { targetEnemyUid } : {}),
    ...(targetName !== undefined ? { targetName } : {}),
    ...(targetTurns !== undefined ? { targetTurns } : {}),
    ...(protectTile !== undefined ? { protectTile } : {}),
    ...(protectLabel !== undefined ? { protectLabel } : {}),
    ...(protectBreached ? { protectBreached: true } : {}),
    ...(goalTile !== undefined ? { goalTile } : {}),
    ...(goalLabel !== undefined ? { goalLabel } : {}),
    ...(seized ? { seized: true } : {}),
    ...(chestTiles.length > 0 ? { chestTiles } : {}),
    ...(claimedChests.length > 0 ? { claimedChests } : {}),
    ...(requiredChests > 0 ? { requiredChests } : {}),
    ...(turnLimit !== undefined ? { turnLimit } : {}),
    roundsElapsed: Math.floor(raw.roundsElapsed)
  }
}

export function serializeBattleState(
  battle: BattleState | null,
  rngSeed?: number
): BattleSaveSnapshot | null {
  if (!battle) return null
  if (battle.phase !== 'player' && battle.phase !== 'enemy') return null
  const hasAliveAlly = battle.units.some(u => u.alive && u.team === 'ally')
  const hasAliveEnemy = battle.units.some(u => u.alive && u.team === 'enemy')
  if (!hasAliveAlly || !hasAliveEnemy) return null

  const occupied = new Set<string>()
  for (const u of battle.units) {
    if ((u.alive || isUnitDowned(u)) && u.path.length === 0) {
      for (const fc of getUnitFootprintCells(u)) {
        occupied.add(`${fc.col},${fc.row}`)
      }
    }
  }

  let enemyMidMoveReset = false
  const units: BattleUnitSnapshot[] = battle.units.map(u => {
    const fpSize = getUnitFootprintSize(u)
    let col = u.col
    let row = u.row
    if (u.alive && u.path.length > 0) {
      const dest = u.path[u.path.length - 1]
      const destCells = getFootprintCellsAt(dest.col, dest.row, fpSize)
      const destValid = destCells.every(
        fc => isCellInBounds(fc.col, fc.row, battle.cols, battle.rows) && !occupied.has(`${fc.col},${fc.row}`)
      )
      if (destValid) {
        col = dest.col
        row = dest.row
        for (const fc of destCells) occupied.add(`${fc.col},${fc.row}`)
      } else {
        for (const fc of getFootprintCellsAt(col, row, fpSize)) occupied.add(`${fc.col},${fc.row}`)
      }
      if (battle.phase === 'enemy' && u.uid === battle.activeUnitUid && !u.acted) {
        enemyMidMoveReset = true
      }
    }
    const snap: BattleUnitSnapshot = {
      uid: u.uid,
      team: u.team,
      name: u.name,
      ...(u.heroId !== undefined ? { heroId: u.heroId } : {}),
      ...(u.subSpecId !== undefined ? { subSpecId: u.subSpecId } : {}),
      ...(u.tier4SpecId !== undefined ? { tier4SpecId: u.tier4SpecId } : {}),
      ...(u.enemyId !== undefined ? { enemyId: u.enemyId } : {}),
      stars: u.stars,
      level: normalizeHeroLevel(u.level),
      isBoss: u.isBoss,
      ...(u.bossPhase !== undefined ? { bossPhase: u.bossPhase } : {}),
      ...(fpSize > 1 ? { footprintSize: fpSize } : {}),
      ...(u.summonerUid !== undefined ? { summonerUid: u.summonerUid } : {}),
      ...(u.weaponId !== undefined ? { weaponId: u.weaponId } : {}),
      ...(u.weaponUpgrade && u.weaponUpgrade > 0 ? { weaponUpgrade: normalizeEquipUpgradeLevel(u.weaponUpgrade) } : {}),
      ...(u.armorId !== undefined ? { armorId: u.armorId } : {}),
      ...(u.armorUpgrade && u.armorUpgrade > 0 ? { armorUpgrade: normalizeEquipUpgradeLevel(u.armorUpgrade) } : {}),
      ...(u.relicId !== undefined ? { relicId: u.relicId } : {}),
      ...(u.relicUpgrade && u.relicUpgrade > 0 ? { relicUpgrade: normalizeEquipUpgradeLevel(u.relicUpgrade) } : {}),
      col,
      row,
      facing: battle.facingPicker?.unitUid === u.uid ? battle.facingPicker.originalFacing : u.facing,
      hp: u.hp,
      maxHp: u.maxHp,
      shield: u.shield,
      atk: u.atk,
      def: u.def,
      speed: u.speed,
      ct: u.ct,
      move: u.move,
      jump: u.jump,
      range: u.range,
      crit: u.crit,
      lifesteal: u.lifesteal,
      moved: u.moved,
      acted: u.acted,
      alive: u.alive,
      downed: isUnitDowned(u),
      koCountdown: isUnitDowned(u) ? u.koCountdown : 0,
      burnTurns: u.burnTurns,
      slowTurns: u.slowTurns,
      stunTurns: u.stunTurns,
      empowerTurns: u.empowerTurns,
      tauntTurns: u.tauntTurns,
      hasteTurns: u.hasteTurns,
      poisonStacks: u.poisonStacks,
      ...(u.stunImmuneTurns && u.stunImmuneTurns > 0 ? { stunImmuneTurns: Math.floor(u.stunImmuneTurns) } : {}),
      ...(u.counterUsedThisCycle ? { counterUsedThisCycle: true } : {}),
      ...(u.pincerUsedThisCycle ? { pincerUsedThisCycle: true } : {}),
      ...(u.bondFollowUpUsedThisCycle ? { bondFollowUpUsedThisCycle: true } : {}),
      ...(u.conduitUsedThisTurn ? { conduitUsedThisTurn: true } : {}),
      ...(u.momentumUsedThisTurn ? { momentumUsedThisTurn: true } : {}),
      cooldowns: [u.cooldowns[0], u.cooldowns[1], u.cooldowns[2]],
      ...(u.crownbladeKoUsed ? { crownbladeKoUsed: true } : {})
    }
    return snap
  })

  const cells: BattleCellSnapshot[][] = battle.cells.map(row =>
    row.map(cell => ({
      terrain: cell.terrain,
      heightLevel: cellHeightLevel(cell),
      ...(cell.shrineUsed ? { shrineUsed: true } : {}),
      ...(cell.barricadeHp !== undefined ? { barricadeHp: cell.barricadeHp } : {}),
      ...(cell.barricadeMaxHp !== undefined ? { barricadeMaxHp: cell.barricadeMaxHp } : {}),
      ...(cell.pillarHp !== undefined ? { pillarHp: cell.pillarHp } : {}),
      ...(cell.pillarMaxHp !== undefined ? { pillarMaxHp: cell.pillarMaxHp } : {}),
      ...(cell.coverShattered ? { coverShattered: cell.coverShattered } : {}),
      ...(cell.geyserActive !== undefined ? { geyserActive: cell.geyserActive } : {}),
      ...(cell.altarUsed !== undefined ? { altarUsed: cell.altarUsed } : {})
    }))
  )

  return {
    version: 1,
    stageId: battle.stageId,
    chapterIndex: battle.chapterIndex,
    endlessWave: battle.endlessWave,
    ...(battle.endlessBlessings && battle.endlessBlessings.length > 0
      ? { endlessBlessings: battle.endlessBlessings.slice() }
      : {}),
    ...(battle.phoenixGraceUsed ? { phoenixGraceUsed: true } : {}),
    ...(battle.activeWorldEventId !== undefined ? { activeWorldEventId: battle.activeWorldEventId } : {}),
    ...(battle.activeWorldEventKind !== undefined ? { activeWorldEventKind: battle.activeWorldEventKind } : {}),
    ...(battle.activeWorldEventTitle !== undefined ? { activeWorldEventTitle: battle.activeWorldEventTitle } : {}),
    ...(battle.gauntletRound !== undefined ? { gauntletRound: battle.gauntletRound } : {}),
    ...(battle.gauntletMaxRounds !== undefined ? { gauntletMaxRounds: battle.gauntletMaxRounds } : {}),
    ...(battle.abyssFloor !== undefined ? { abyssFloor: battle.abyssFloor } : {}),
    difficulty: battle.difficulty,
    difficultyTier: battle.difficultyTier,
    mutators: battle.mutators.slice(),
    cols: battle.cols,
    rows: battle.rows,
    biome: battle.biome,
    weather: battle.weather,
    timeOfDay: battle.timeOfDay,
    cells,
    units,
    turn: battle.turn,
    phase: battle.phase,
    activeUnitUid: battle.activeUnitUid,
    selectedUnitUid: battle.selectedUnitUid,
    ap: battle.ap,
    maxAp: battle.maxAp,
    drawPile: battle.drawPile.slice(),
    hand: battle.hand.slice(),
    discardPile: battle.discardPile.slice(),
    tacticsPlayed: battle.tacticsPlayed,
    ...(battle.tacticPlayedThisTurn ? { tacticPlayedThisTurn: true } : {}),
    ...(battle.allyTurnsInRound && battle.allyTurnsInRound > 0 ? { allyTurnsInRound: Math.floor(battle.allyTurnsInRound) } : {}),
    ...(battle.pendingChestGold && battle.pendingChestGold > 0 ? { pendingChestGold: Math.floor(battle.pendingChestGold) } : {}),
    enemyDelay: battle.enemyDelay,
    enemyActedThisTurn: enemyMidMoveReset ? false : battle.enemyActedThisTurn,
    battleSpeed: normalizeBattleSpeed(battle.battleSpeed),
    ...(rngSeed !== undefined && Number.isFinite(rngSeed) ? { rngSeed: (rngSeed >>> 0) || 1337 } : {}),
    objective: serializeObjective(battle.objective),
    ...(battle.stageMechanic ? { stageMechanic: cloneStageMechanicState(battle.stageMechanic) } : {}),
    ...(battle.bossTelegraphs.length > 0 ? { bossTelegraphs: cloneBossTelegraphs(battle.bossTelegraphs) } : {}),
    xpEarnedByHero: { ...battle.xpEarnedByHero },
    heroStartLevelByUid: { ...battle.heroStartLevelByUid },
    ...(battle.heroKoCount > 0 ? { heroKoCount: Math.floor(battle.heroKoCount) } : {}),
    ...(battle.anyHeroFallen ? { anyHeroFallen: true } : {}),
    combatLog: battle.combatLog.slice(-MAX_COMBAT_LOG_ENTRIES).map(e => ({ ...e })),
    nextLogId: Math.max(1, Math.floor(battle.nextLogId || 1)),
    ...(battle.bondPairsActive.length > 0 ? { bondPairsActive: battle.bondPairsActive.map(p => ({ ...p })) } : {}),
    ...(battle.miracleTetherUsed ? { miracleTetherUsed: true } : {}),
    ...(battle.bondRelayApUsedRound !== undefined ? { bondRelayApUsedRound: Math.floor(battle.bondRelayApUsedRound) } : {}),
    ...(battle.bondSparkPairs && Object.keys(battle.bondSparkPairs).length > 0 ? { bondSparkPairs: { ...battle.bondSparkPairs } } : {}),
    ...(battle.banterCooldown > 0 ? { banterCooldown: Math.round(battle.banterCooldown * 100) / 100 } : {}),
    ...(battle.nextBanterId > 1 ? { nextBanterId: Math.floor(battle.nextBanterId) } : {})
  }
}

export function validateBattleSnapshot(raw: unknown): BattleSaveSnapshot | null {
  if (!isRecord(raw)) return null
  if (raw.version !== 1) return null

  const stageId = typeof raw.stageId === 'string' ? raw.stageId : ''
  const chapter = CHAPTER_BY_ID[stageId]
  if (!chapter) return null

  if (!isFiniteNum(raw.chapterIndex) || raw.chapterIndex < 0 || raw.chapterIndex >= CHAPTERS.length) return null
  const chapterIndex = chapter.index

  if (!isFiniteNum(raw.endlessWave) || raw.endlessWave < 0) return null
  const endlessWave = Math.floor(raw.endlessWave)

  let endlessBlessings: EndlessBlessingId[] | undefined
  if (raw.endlessBlessings !== undefined) {
    if (!Array.isArray(raw.endlessBlessings)) return null
    for (const item of raw.endlessBlessings) {
      if (!isEndlessBlessingId(item)) return null
    }
    const normBlessings = normalizeEndlessBlessings(raw.endlessBlessings)
    if (normBlessings.length > 0) endlessBlessings = normBlessings
  }
  if (raw.phoenixGraceUsed !== undefined && typeof raw.phoenixGraceUsed !== 'boolean') return null
  const phoenixGraceUsed = raw.phoenixGraceUsed === true ? true : undefined
  let activeWorldEventId: string | undefined
  if (raw.activeWorldEventId !== undefined) {
    if (typeof raw.activeWorldEventId !== 'string' || raw.activeWorldEventId.length === 0) return null
    activeWorldEventId = raw.activeWorldEventId
  }
  let activeWorldEventKind: WorldEventKind | undefined
  if (raw.activeWorldEventKind !== undefined) {
    if (!isWorldEventKind(raw.activeWorldEventKind)) return null
    activeWorldEventKind = raw.activeWorldEventKind
  }
  let activeWorldEventTitle: string | undefined
  if (raw.activeWorldEventTitle !== undefined) {
    if (typeof raw.activeWorldEventTitle !== 'string' || raw.activeWorldEventTitle.length === 0) return null
    activeWorldEventTitle = raw.activeWorldEventTitle
  }

  let gauntletRound: number | undefined
  let gauntletMaxRounds: number | undefined
  if (raw.gauntletMaxRounds !== undefined) {
    if (!isFiniteNum(raw.gauntletMaxRounds) || raw.gauntletMaxRounds < 1) return null
    gauntletMaxRounds = clamp(Math.floor(raw.gauntletMaxRounds), 1, 10)
  }
  if (raw.gauntletRound !== undefined) {
    if (!isFiniteNum(raw.gauntletRound) || raw.gauntletRound < 1) return null
    const maxR = gauntletMaxRounds ?? Math.max(1, getGauntletMaxRounds(stageId))
    gauntletRound = clamp(Math.floor(raw.gauntletRound), 1, maxR)
    if (gauntletMaxRounds === undefined && maxR > 1) gauntletMaxRounds = maxR
  }
  let abyssFloor: number | undefined
  if (raw.abyssFloor !== undefined) {
    if (!isFiniteNum(raw.abyssFloor) || raw.abyssFloor < 1) return null
    abyssFloor = clamp(Math.floor(raw.abyssFloor), 1, CROWNLESS_DEEP_MAX_FLOOR)
  }

  const rawDiff = isFiniteNum(raw.difficulty) ? raw.difficulty : chapter.difficulty
  const difficulty: DifficultyLevel = toDifficultyLevel(rawDiff)

  let difficultyTier: StageDifficultyTier = 'normal'
  if (raw.difficultyTier !== undefined) {
    if (!isStageDifficultyTier(raw.difficultyTier)) return null
    difficultyTier = raw.difficultyTier
  }
  let mutators: StageMutatorId[] = []
  if (raw.mutators !== undefined) {
    if (!Array.isArray(raw.mutators)) return null
    for (const item of raw.mutators) {
      if (!isStageMutatorId(item)) return null
    }
    mutators = normalizeStageMutators(raw.mutators)
  }

  const biome = typeof raw.biome === 'string' ? BIOME_LOOKUP.get(raw.biome) : undefined
  if (!biome) return null

  let weather: BattleWeatherId | undefined
  if (raw.weather !== undefined) {
    if (!isBattleWeatherId(raw.weather)) return null
    weather = raw.weather
  }
  let timeOfDay: TimeOfDayId | undefined
  if (raw.timeOfDay !== undefined) {
    if (!isTimeOfDayId(raw.timeOfDay)) return null
    timeOfDay = raw.timeOfDay
  }

  if (!isFiniteNum(raw.cols) || !isFiniteNum(raw.rows)) return null
  const cols = Math.floor(raw.cols)
  const rows = Math.floor(raw.rows)
  if (cols < 2 || cols > 32 || rows < 2 || rows > 32) return null

  if (!Array.isArray(raw.cells) || raw.cells.length !== rows) return null
  const cells: BattleCellSnapshot[][] = []
  for (let r = 0; r < rows; r++) {
    const rawRow = raw.cells[r]
    if (!Array.isArray(rawRow) || rawRow.length !== cols) return null
    const line: BattleCellSnapshot[] = []
    for (let c = 0; c < cols; c++) {
      const rawCell = rawRow[c]
      if (!isRecord(rawCell) || typeof rawCell.terrain !== 'string') return null
      const terrain = TERRAIN_LOOKUP.get(rawCell.terrain)
      if (!terrain) return null
      const rawH = rawCell.heightLevel
      if (rawH !== undefined && !isFiniteNum(rawH)) return null
      const heightLevel = terrain === 'void'
        ? -1
        : rawH !== undefined
          ? clamp(Math.round(rawH), 0, MAX_HEIGHT_LEVEL)
          : defaultTerrainHeightLevel(terrain)
      const barricadeMaxHp = isFiniteNum(rawCell.barricadeMaxHp) && rawCell.barricadeMaxHp > 0
        ? Math.max(1, Math.round(rawCell.barricadeMaxHp))
        : (terrain === 'barricade' ? BARRICADE_DEFAULT_HP : undefined)
      const barricadeHp = isFiniteNum(rawCell.barricadeHp)
        ? clamp(Math.round(rawCell.barricadeHp), 0, barricadeMaxHp ?? BARRICADE_DEFAULT_HP)
        : (terrain === 'barricade' ? BARRICADE_DEFAULT_HP : undefined)
      const pillarMaxHp = isFiniteNum(rawCell.pillarMaxHp) && rawCell.pillarMaxHp > 0
        ? Math.max(1, Math.round(rawCell.pillarMaxHp))
        : (terrain === 'cracked_pillar' ? CRACKED_PILLAR_DEFAULT_HP : undefined)
      const pillarHp = isFiniteNum(rawCell.pillarHp)
        ? clamp(Math.round(rawCell.pillarHp), 0, pillarMaxHp ?? CRACKED_PILLAR_DEFAULT_HP)
        : (terrain === 'cracked_pillar' ? CRACKED_PILLAR_DEFAULT_HP : undefined)
      const coverShattered = rawCell.coverShattered === 'pillar' || rawCell.coverShattered === 'barricade'
        ? rawCell.coverShattered
        : undefined
      const geyserActive = typeof rawCell.geyserActive === 'boolean'
        ? rawCell.geyserActive
        : (terrain === 'lava_geyser' ? false : undefined)
      const altarUsed = typeof rawCell.altarUsed === 'boolean'
        ? rawCell.altarUsed
        : (terrain === 'cursed_altar' ? false : undefined)
      line.push({
        terrain,
        heightLevel,
        ...(rawCell.shrineUsed === true ? { shrineUsed: true } : {}),
        ...(barricadeHp !== undefined ? { barricadeHp } : {}),
        ...(barricadeMaxHp !== undefined ? { barricadeMaxHp } : {}),
        ...(pillarHp !== undefined ? { pillarHp } : {}),
        ...(pillarMaxHp !== undefined ? { pillarMaxHp } : {}),
        ...(coverShattered ? { coverShattered } : {}),
        ...(geyserActive !== undefined ? { geyserActive } : {}),
        ...(altarUsed !== undefined ? { altarUsed } : {})
      })
    }
    cells.push(line)
  }

  if (raw.phase !== 'player' && raw.phase !== 'enemy') return null
  const phase = raw.phase

  if (!isFiniteNum(raw.turn) || raw.turn < 1) return null
  const turn = Math.floor(raw.turn)

  if (!isFiniteNum(raw.maxAp) || !isFiniteNum(raw.ap)) return null
  const maxAp = clamp(Math.floor(raw.maxAp), 1, 12)
  const ap = clamp(Math.floor(raw.ap), 0, maxAp)

  if (!Array.isArray(raw.units) || raw.units.length === 0) return null
  const seenUids = new Set<string>()
  const occupied = new Set<string>()
  const units: BattleUnitSnapshot[] = []
  let aliveAllies = 0
  let aliveEnemies = 0

  for (const item of raw.units) {
    if (!isRecord(item)) return null
    if (typeof item.uid !== 'string' || item.uid.length === 0 || seenUids.has(item.uid)) return null
    seenUids.add(item.uid)

    if (item.team !== 'ally' && item.team !== 'enemy') return null
    const team = item.team

    if (typeof item.name !== 'string' || item.name.length === 0) return null

    let heroId: HeroClassId | undefined
    let enemyId: EnemyArchetypeId | undefined
    if (team === 'ally') {
      const parsedHero = typeof item.heroId === 'string' ? HERO_ID_LOOKUP.get(item.heroId) : undefined
      if (!parsedHero) return null
      heroId = parsedHero
    } else {
      const parsedEnemy = typeof item.enemyId === 'string' ? ENEMY_ID_LOOKUP.get(item.enemyId) : undefined
      if (!parsedEnemy) return null
      enemyId = parsedEnemy
    }

    if (!isFiniteNum(item.stars)) return null
    const stars = toStarTier(item.stars)
    if (item.level !== undefined && !isFiniteNum(item.level)) return null
    const unitLevel = item.level !== undefined ? normalizeHeroLevel(item.level) : 1
    const isBoss = Boolean(item.isBoss)
    if (item.bossPhase !== undefined && !isFiniteNum(item.bossPhase)) return null
    const bossPhase = item.bossPhase !== undefined ? clamp(Math.floor(item.bossPhase), 1, 4) : undefined

    if (!isFiniteNum(item.col) || !isFiniteNum(item.row)) return null
    const col = Math.floor(item.col)
    const row = Math.floor(item.row)
    if (!isCellInBounds(col, row, cols, rows)) return null

    const facing = typeof item.facing === 'string' ? FACING_LOOKUP.get(item.facing) : undefined
    if (!facing) return null

    if (
      !isFiniteNum(item.maxHp) || item.maxHp < 1 ||
      !isFiniteNum(item.hp) ||
      !isFiniteNum(item.shield) ||
      !isFiniteNum(item.atk) ||
      !isFiniteNum(item.def) ||
      !isFiniteNum(item.speed) ||
      !isFiniteNum(item.ct) ||
      !isFiniteNum(item.move) ||
      !isFiniteNum(item.jump) ||
      !isFiniteNum(item.range) ||
      !isFiniteNum(item.crit) ||
      !isFiniteNum(item.lifesteal) ||
      !isFiniteNum(item.burnTurns) ||
      !isFiniteNum(item.slowTurns) ||
      !isFiniteNum(item.stunTurns) ||
      !isFiniteNum(item.empowerTurns) ||
      (item.tauntTurns !== undefined && !isFiniteNum(item.tauntTurns)) ||
      (item.hasteTurns !== undefined && !isFiniteNum(item.hasteTurns)) ||
      (item.poisonStacks !== undefined && !isFiniteNum(item.poisonStacks))
    ) {
      return null
    }
    if (typeof item.alive !== 'boolean' || typeof item.moved !== 'boolean' || typeof item.acted !== 'boolean') {
      return null
    }
    if (item.downed !== undefined && typeof item.downed !== 'boolean') return null
    if (item.koCountdown !== undefined && !isFiniteNum(item.koCountdown)) return null
    if (!Array.isArray(item.cooldowns) || item.cooldowns.length !== 3) return null
    const cd0 = item.cooldowns[0]
    const cd1 = item.cooldowns[1]
    const cd2 = item.cooldowns[2]
    if (!isFiniteNum(cd0) || !isFiniteNum(cd1) || !isFiniteNum(cd2)) return null

    const maxHp = Math.max(1, Math.round(item.maxHp))
    const alive = item.alive && item.hp > 0
    const hp = alive ? clamp(Math.round(item.hp), 1, maxHp) : 0
    const rawCountdown = isFiniteNum(item.koCountdown) ? clamp(Math.floor(item.koCountdown), 0, KO_COUNTDOWN_TURNS) : 0
    const downed = !alive && team === 'ally' && item.downed === true && rawCountdown > 0
    const koCountdown = downed ? rawCountdown : 0

    const rawFp = item.footprintSize
    if (rawFp !== undefined && rawFp !== 1 && rawFp !== 2) return null
    const footprintSize: 1 | 2 = rawFp === 2
      ? 2
      : rawFp === 1
        ? 1
        : (enemyId && ENEMY_SPECS[enemyId]?.footprintSize === 2 ? 2 : 1)

    if (alive || downed) {
      const fpCells = getFootprintCellsAt(col, row, footprintSize)
      for (const fc of fpCells) {
        if (!isCellInBounds(fc.col, fc.row, cols, rows)) return null
        if (cells[fc.row][fc.col].terrain === 'void') return null
        const posKey = `${fc.col},${fc.row}`
        if (occupied.has(posKey)) return null
        occupied.add(posKey)
      }
    }
    if (alive) {
      if (team === 'ally') aliveAllies++
      else aliveEnemies++
    }

    const weaponId = typeof item.weaponId === 'string' && EQUIPMENT_BY_ID[item.weaponId] ? item.weaponId : undefined
    const weaponUpgrade = weaponId !== undefined ? normalizeEquipUpgradeLevel(item.weaponUpgrade) : 0
    const armorId = typeof item.armorId === 'string' && EQUIPMENT_BY_ID[item.armorId] ? item.armorId : undefined
    const armorUpgrade = armorId !== undefined ? normalizeEquipUpgradeLevel(item.armorUpgrade) : 0
    const relicId = typeof item.relicId === 'string' && EQUIPMENT_BY_ID[item.relicId] ? item.relicId : undefined
    const relicUpgrade = relicId !== undefined ? normalizeEquipUpgradeLevel(item.relicUpgrade) : 0
    const summonerUid = typeof item.summonerUid === 'string' && item.summonerUid.length > 0 ? item.summonerUid : undefined
    const subSpecId = team === 'ally' && heroId !== undefined
      ? sanitizeHeroSubSpec(heroId, stars, item.subSpecId)
      : undefined
    const tier4SpecId = team === 'ally' && heroId !== undefined
      ? sanitizeHeroTier4Spec(heroId, stars, subSpecId, item.tier4SpecId)
      : undefined

    units.push({
      uid: item.uid,
      team,
      name: item.name,
      ...(heroId !== undefined ? { heroId } : {}),
      ...(subSpecId !== undefined ? { subSpecId } : {}),
      ...(tier4SpecId !== undefined ? { tier4SpecId } : {}),
      ...(enemyId !== undefined ? { enemyId } : {}),
      stars,
      level: unitLevel,
      isBoss,
      ...(bossPhase !== undefined ? { bossPhase } : {}),
      ...(footprintSize > 1 ? { footprintSize } : {}),
      ...(summonerUid !== undefined ? { summonerUid } : {}),
      ...(weaponId !== undefined ? { weaponId } : {}),
      ...(weaponUpgrade > 0 ? { weaponUpgrade } : {}),
      ...(armorId !== undefined ? { armorId } : {}),
      ...(armorUpgrade > 0 ? { armorUpgrade } : {}),
      ...(relicId !== undefined ? { relicId } : {}),
      ...(relicUpgrade > 0 ? { relicUpgrade } : {}),
      col,
      row,
      facing,
      hp,
      maxHp,
      shield: Math.max(0, Math.round(item.shield)),
      atk: Math.max(1, Math.round(item.atk)),
      def: Math.max(0, Math.round(item.def)),
      speed: clamp(Math.round(item.speed), 1, 50),
      ct: clamp(item.ct, 0, 1000),
      move: clamp(Math.round(item.move), 1, 12),
      jump: clamp(Math.round(item.jump), 0, 8),
      range: clamp(Math.round(item.range), 1, 12),
      crit: clamp(item.crit, 0, 1),
      lifesteal: clamp(item.lifesteal, 0, 1),
      moved: item.moved,
      acted: item.acted,
      alive,
      downed,
      koCountdown,
      burnTurns: Math.max(0, Math.floor(item.burnTurns)),
      slowTurns: Math.max(0, Math.floor(item.slowTurns)),
      stunTurns: Math.max(0, Math.floor(item.stunTurns)),
      empowerTurns: Math.max(0, Math.floor(item.empowerTurns)),
      tauntTurns: item.tauntTurns !== undefined ? Math.max(0, Math.floor(item.tauntTurns)) : 0,
      hasteTurns: item.hasteTurns !== undefined ? Math.max(0, Math.floor(item.hasteTurns)) : 0,
      poisonStacks: item.poisonStacks !== undefined ? clamp(Math.floor(item.poisonStacks), 0, MAX_POISON_STACKS) : 0,
      ...(isFiniteNum(item.stunImmuneTurns) && item.stunImmuneTurns > 0 ? { stunImmuneTurns: Math.floor(item.stunImmuneTurns) } : {}),
      ...(item.counterUsedThisCycle === true ? { counterUsedThisCycle: true } : {}),
      ...(item.pincerUsedThisCycle === true ? { pincerUsedThisCycle: true } : {}),
      ...(item.bondFollowUpUsedThisCycle === true ? { bondFollowUpUsedThisCycle: true } : {}),
      ...(item.conduitUsedThisTurn === true ? { conduitUsedThisTurn: true } : {}),
      ...(item.momentumUsedThisTurn === true ? { momentumUsedThisTurn: true } : {}),
      cooldowns: [
        Math.max(0, Math.floor(cd0)),
        Math.max(0, Math.floor(cd1)),
        Math.max(0, Math.floor(cd2))
      ],
      ...(item.crownbladeKoUsed === true ? { crownbladeKoUsed: true } : {})
    })
  }

  if (aliveAllies === 0 || aliveEnemies === 0) return null

  const activeUnitUid = typeof raw.activeUnitUid === 'string' ? raw.activeUnitUid : null
  const activeUnit = activeUnitUid ? units.find(u => u.uid === activeUnitUid && u.alive) : undefined
  if (!activeUnit) return null
  if (phase === 'player' && activeUnit.team !== 'ally') return null
  if (phase === 'enemy' && activeUnit.team !== 'enemy') return null

  const rawSelectedUid = typeof raw.selectedUnitUid === 'string' ? raw.selectedUnitUid : null
  const selectedUnitUid = rawSelectedUid && units.some(u => u.uid === rawSelectedUid && u.alive)
    ? rawSelectedUid
    : activeUnitUid

  if (!Array.isArray(raw.drawPile) || !Array.isArray(raw.hand) || !Array.isArray(raw.discardPile)) return null
  const drawPile = raw.drawPile.filter((s): s is string => typeof s === 'string' && s.length > 0)
  const hand = raw.hand.filter((s): s is string => typeof s === 'string' && s.length > 0)
  const discardPile = raw.discardPile.filter((s): s is string => typeof s === 'string' && s.length > 0)

  const tacticsPlayed = isFiniteNum(raw.tacticsPlayed) ? Math.max(0, Math.floor(raw.tacticsPlayed)) : 0
  const enemyDelay = isFiniteNum(raw.enemyDelay) ? clamp(raw.enemyDelay, 0, 2) : 0.34
  const enemyActedThisTurn = typeof raw.enemyActedThisTurn === 'boolean' ? raw.enemyActedThisTurn : false
  const battleSpeed = raw.battleSpeed !== undefined ? normalizeBattleSpeed(raw.battleSpeed) : undefined
  const rngSeed = isFiniteNum(raw.rngSeed) ? ((raw.rngSeed >>> 0) || 1337) : undefined
  const objective = raw.objective !== undefined ? validateObjectiveSnapshot(raw.objective, cols, rows) ?? undefined : undefined
  const stageMechanic = validateStageMechanicSnapshot(raw.stageMechanic)
  const bossTelegraphs = validateBossTelegraphs(raw.bossTelegraphs, cols, rows)
  let xpEarnedByHero: Record<string, number> | undefined
  if (isRecord(raw.xpEarnedByHero)) {
    xpEarnedByHero = {}
    for (const [k, v] of Object.entries(raw.xpEarnedByHero)) {
      if (isFiniteNum(v) && v >= 0) xpEarnedByHero[k] = Math.floor(v)
    }
  }
  let heroStartLevelByUid: Record<string, number> | undefined
  if (isRecord(raw.heroStartLevelByUid)) {
    heroStartLevelByUid = {}
    for (const [k, v] of Object.entries(raw.heroStartLevelByUid)) {
      if (isFiniteNum(v)) heroStartLevelByUid[k] = normalizeHeroLevel(v)
    }
  }
  const combatLog = raw.combatLog !== undefined ? sanitizeCombatLogEntries(raw.combatLog) : undefined
  const heroKoCount = isFiniteNum(raw.heroKoCount) && raw.heroKoCount >= 0 ? Math.floor(raw.heroKoCount) : undefined
  const anyHeroFallen = raw.anyHeroFallen === true ? true : undefined
  const maxLogId = combatLog ? combatLog.reduce((m, e) => (e.id > m ? e.id : m), 0) : 0
  const nextLogId = isFiniteNum(raw.nextLogId) && raw.nextLogId >= 1
    ? Math.max(Math.floor(raw.nextLogId), maxLogId + 1)
    : (combatLog !== undefined ? Math.max(1, maxLogId + 1) : undefined)
  const bondPairsActive = raw.bondPairsActive !== undefined ? sanitizeActiveBattleBondPairs(raw.bondPairsActive) : undefined
  const banterCooldown = isFiniteNum(raw.banterCooldown) && raw.banterCooldown >= 0
    ? Math.min(30, raw.banterCooldown)
    : undefined
  const nextBanterId = isFiniteNum(raw.nextBanterId) && raw.nextBanterId >= 1
    ? Math.floor(raw.nextBanterId)
    : undefined

  return {
    version: 1,
    stageId,
    chapterIndex,
    endlessWave,
    ...(endlessBlessings !== undefined ? { endlessBlessings } : {}),
    ...(phoenixGraceUsed ? { phoenixGraceUsed: true } : {}),
    ...(activeWorldEventId !== undefined ? { activeWorldEventId } : {}),
    ...(activeWorldEventKind !== undefined ? { activeWorldEventKind } : {}),
    ...(activeWorldEventTitle !== undefined ? { activeWorldEventTitle } : {}),
    ...(gauntletRound !== undefined ? { gauntletRound } : {}),
    ...(gauntletMaxRounds !== undefined ? { gauntletMaxRounds } : {}),
    ...(abyssFloor !== undefined ? { abyssFloor } : {}),
    difficulty,
    difficultyTier,
    mutators,
    cols,
    rows,
    biome,
    ...(weather !== undefined ? { weather } : {}),
    ...(timeOfDay !== undefined ? { timeOfDay } : {}),
    cells,
    units,
    turn,
    phase,
    activeUnitUid,
    selectedUnitUid,
    ap,
    maxAp,
    drawPile,
    hand,
    discardPile,
    tacticsPlayed,
    enemyDelay,
    enemyActedThisTurn,
    ...(battleSpeed !== undefined ? { battleSpeed } : {}),
    ...(rngSeed !== undefined ? { rngSeed } : {}),
    ...(objective !== undefined ? { objective } : {}),
    ...(stageMechanic !== undefined ? { stageMechanic } : {}),
    ...(bossTelegraphs !== undefined ? { bossTelegraphs } : {}),
    ...(xpEarnedByHero !== undefined ? { xpEarnedByHero } : {}),
    ...(heroStartLevelByUid !== undefined ? { heroStartLevelByUid } : {}),
    ...(heroKoCount !== undefined ? { heroKoCount } : {}),
    ...(anyHeroFallen !== undefined ? { anyHeroFallen } : {}),
    ...(combatLog !== undefined ? { combatLog } : {}),
    ...(nextLogId !== undefined ? { nextLogId } : {}),
    ...(bondPairsActive !== undefined && bondPairsActive.length > 0 ? { bondPairsActive } : {}),
    ...(raw.miracleTetherUsed === true ? { miracleTetherUsed: true } : {}),
    ...(isFiniteNum(raw.bondRelayApUsedRound) ? { bondRelayApUsedRound: Math.floor(raw.bondRelayApUsedRound) } : {}),
    ...(isRecord(raw.bondSparkPairs) ? { bondSparkPairs: sanitizeHeroBonds(raw.bondSparkPairs) } : {}),
    ...(banterCooldown !== undefined ? { banterCooldown } : {}),
    ...(nextBanterId !== undefined ? { nextBanterId } : {}),
    ...(raw.tacticPlayedThisTurn === true ? { tacticPlayedThisTurn: true } : {}),
    ...(isFiniteNum(raw.allyTurnsInRound) && raw.allyTurnsInRound > 0 ? { allyTurnsInRound: Math.floor(raw.allyTurnsInRound) } : {}),
    ...(isFiniteNum(raw.pendingChestGold) && raw.pendingChestGold > 0 ? { pendingChestGold: Math.floor(raw.pendingChestGold) } : {})
  }
}

export function restoreBattleState(state: GameState, snapshot: unknown): boolean {
  const valid = validateBattleSnapshot(snapshot)
  if (!valid) return false

  if (valid.rngSeed !== undefined) {
    state.campaign.seed = (valid.rngSeed >>> 0) || 1337
  }
  state.campaign.selectedStageId = valid.stageId

  const cells: GridCell[][] = valid.cells.map((rowCells, row) =>
    rowCells.map((c, col) => ({
      col,
      row,
      terrain: c.terrain,
      elevation: terrainElevation(c.terrain, c.heightLevel),
      walkable: terrainWalkable(c.terrain),
      heightLevel: c.heightLevel,
      ...(c.shrineUsed ? { shrineUsed: true } : {}),
      ...(c.barricadeHp !== undefined ? { barricadeHp: c.barricadeHp } : c.terrain === 'barricade' ? { barricadeHp: BARRICADE_DEFAULT_HP } : {}),
      ...(c.barricadeMaxHp !== undefined ? { barricadeMaxHp: c.barricadeMaxHp } : c.terrain === 'barricade' ? { barricadeMaxHp: BARRICADE_DEFAULT_HP } : {}),
      ...(c.pillarHp !== undefined ? { pillarHp: c.pillarHp } : c.terrain === 'cracked_pillar' ? { pillarHp: CRACKED_PILLAR_DEFAULT_HP } : {}),
      ...(c.pillarMaxHp !== undefined ? { pillarMaxHp: c.pillarMaxHp } : c.terrain === 'cracked_pillar' ? { pillarMaxHp: CRACKED_PILLAR_DEFAULT_HP } : {}),
      ...(c.coverShattered ? { coverShattered: c.coverShattered } : {}),
      ...(c.geyserActive !== undefined ? { geyserActive: c.geyserActive } : c.terrain === 'lava_geyser' ? { geyserActive: isGeyserEruptingOnTurn(valid.turn) } : {}),
      ...(c.altarUsed !== undefined ? { altarUsed: c.altarUsed } : c.terrain === 'cursed_altar' ? { altarUsed: false } : {})
    }))
  )

  const units: BattleUnit[] = valid.units.map(u => {
    const fpSize: 1 | 2 = u.footprintSize === 2 || (u.enemyId && ENEMY_SPECS[u.enemyId]?.footprintSize === 2) ? 2 : 1
    const [wx, wy, wz] = computeFootprintWorldCenter(
      { cells, cols: valid.cols, rows: valid.rows },
      u.col,
      u.row,
      fpSize
    )
    return {
      uid: u.uid,
      team: u.team,
      name: u.name,
      ...(u.heroId !== undefined ? { heroId: u.heroId } : {}),
      ...(u.subSpecId !== undefined ? { subSpecId: u.subSpecId } : {}),
      ...(u.tier4SpecId !== undefined ? { tier4SpecId: u.tier4SpecId } : {}),
      ...(u.enemyId !== undefined ? { enemyId: u.enemyId } : {}),
      stars: u.stars,
      level: normalizeHeroLevel(u.level),
      isBoss: u.isBoss,
      ...(u.bossPhase !== undefined ? { bossPhase: u.bossPhase } : {}),
      ...(fpSize > 1 ? { footprintSize: fpSize } : {}),
      ...(u.summonerUid !== undefined ? { summonerUid: u.summonerUid } : {}),
      ...(u.weaponId !== undefined ? { weaponId: u.weaponId } : {}),
      ...(u.weaponUpgrade && u.weaponUpgrade > 0 ? { weaponUpgrade: normalizeEquipUpgradeLevel(u.weaponUpgrade) } : {}),
      ...(u.armorId !== undefined ? { armorId: u.armorId } : {}),
      ...(u.armorUpgrade && u.armorUpgrade > 0 ? { armorUpgrade: normalizeEquipUpgradeLevel(u.armorUpgrade) } : {}),
      ...(u.relicId !== undefined ? { relicId: u.relicId } : {}),
      ...(u.relicUpgrade && u.relicUpgrade > 0 ? { relicUpgrade: normalizeEquipUpgradeLevel(u.relicUpgrade) } : {}),
      col: u.col,
      row: u.row,
      x: wx,
      y: wy,
      z: wz,
      yaw: facingToYaw(u.facing),
      facing: u.facing,
      path: [],
      moveProgress: 0,
      hp: u.hp,
      maxHp: u.maxHp,
      shield: u.shield,
      atk: u.atk,
      def: u.def,
      speed: u.speed,
      ct: u.ct,
      move: u.move,
      jump: u.jump,
      range: u.range,
      crit: u.crit,
      lifesteal: u.lifesteal,
      moved: u.moved,
      acted: u.acted,
      alive: u.alive,
      downed: Boolean(!u.alive && u.downed && (u.koCountdown ?? 0) > 0),
      koCountdown: !u.alive && u.downed ? Math.max(0, u.koCountdown ?? 0) : 0,
      burnTurns: u.burnTurns,
      slowTurns: u.slowTurns,
      stunTurns: u.stunTurns,
      empowerTurns: u.empowerTurns,
      tauntTurns: u.tauntTurns ?? 0,
      hasteTurns: u.hasteTurns ?? 0,
      poisonStacks: u.poisonStacks ?? 0,
      ...(u.stunImmuneTurns && u.stunImmuneTurns > 0 ? { stunImmuneTurns: u.stunImmuneTurns } : {}),
      ...(u.counterUsedThisCycle ? { counterUsedThisCycle: true } : {}),
      ...(u.pincerUsedThisCycle ? { pincerUsedThisCycle: true } : {}),
      ...(u.bondFollowUpUsedThisCycle ? { bondFollowUpUsedThisCycle: true } : {}),
      ...(u.conduitUsedThisTurn ? { conduitUsedThisTurn: true } : {}),
      ...(u.momentumUsedThisTurn ? { momentumUsedThisTurn: true } : {}),
      cooldowns: [u.cooldowns[0], u.cooldowns[1], u.cooldowns[2]],
      animState: 'idle',
      animTimer: 0,
      hitFlash: 0,
      lungeX: 0,
      lungeZ: 0,
      ...(u.crownbladeKoUsed ? { crownbladeKoUsed: true } : {})
    }
  })

  // Keep only tactic card UIDs that exist in campaign.tactics, deduplicated across piles
  const ownedTactics = new Set(state.campaign.tactics.map(t => t.uid))
  const usedTactics = new Set<string>()
  const filterPile = (pile: readonly string[]): string[] => {
    const out: string[] = []
    for (const uid of pile) {
      if (!ownedTactics.has(uid) || usedTactics.has(uid)) continue
      usedTactics.add(uid)
      out.push(uid)
    }
    return out
  }
  const hand = filterPile(valid.hand)
  const drawPile = filterPile(valid.drawPile)
  const discardPile = filterPile(valid.discardPile)

  const chapter = CHAPTER_BY_ID[valid.stageId] ?? CHAPTERS[valid.chapterIndex] ?? CHAPTERS[0]
  const restoredObjective: BattleObjectiveState = valid.objective
    ? {
        kind: valid.objective.kind,
        label: valid.objective.label,
        description: valid.objective.description,
        ...(valid.objective.targetEnemyUid !== undefined ? { targetEnemyUid: valid.objective.targetEnemyUid } : {}),
        ...(valid.objective.targetName !== undefined ? { targetName: valid.objective.targetName } : {}),
        ...(valid.objective.targetTurns !== undefined ? { targetTurns: valid.objective.targetTurns } : {}),
        ...(valid.objective.protectTile !== undefined ? { protectTile: { ...valid.objective.protectTile } } : {}),
        ...(valid.objective.protectLabel !== undefined ? { protectLabel: valid.objective.protectLabel } : {}),
        protectBreached: Boolean(valid.objective.protectBreached),
        ...(valid.objective.goalTile !== undefined ? { goalTile: { ...valid.objective.goalTile } } : {}),
        ...(valid.objective.goalLabel !== undefined ? { goalLabel: valid.objective.goalLabel } : {}),
        seized: Boolean(valid.objective.seized),
        chestTiles: (valid.objective.chestTiles ?? []).map(c => ({ col: c.col, row: c.row })),
        claimedChests: (valid.objective.claimedChests ?? []).map(c => ({ col: c.col, row: c.row })),
        requiredChests: valid.objective.requiredChests ?? 0,
        ...(valid.objective.turnLimit !== undefined ? { turnLimit: valid.objective.turnLimit } : {}),
        roundsElapsed: valid.objective.roundsElapsed
      }
    : buildBattleObjective(chapter, units, valid.endlessWave)
  const deployTiles = computeDeployTiles(chapter, cells, restoredObjective)
  const fallbackAtmosphere: BattleAtmosphere = resolveBattleAtmosphere({
    stageId: valid.stageId,
    biome: valid.biome,
    endlessWave: valid.endlessWave,
    seed: state.campaign.seed,
    chapterWeather: chapter.weather,
    chapterTimeOfDay: chapter.timeOfDay
  })
  const restoredWeather: BattleWeatherId = valid.weather ?? fallbackAtmosphere.weather
  const restoredTimeOfDay: TimeOfDayId = valid.timeOfDay ?? fallbackAtmosphere.timeOfDay

  const battle: BattleState = {
    stageId: valid.stageId,
    chapterIndex: valid.chapterIndex,
    endlessWave: valid.endlessWave,
    ...(valid.endlessBlessings && valid.endlessBlessings.length > 0
      ? { endlessBlessings: valid.endlessBlessings.slice() }
      : {}),
    ...(valid.phoenixGraceUsed ? { phoenixGraceUsed: true } : {}),
    ...(valid.activeWorldEventId !== undefined ? { activeWorldEventId: valid.activeWorldEventId } : {}),
    ...(valid.activeWorldEventKind !== undefined ? { activeWorldEventKind: valid.activeWorldEventKind } : {}),
    ...(valid.activeWorldEventTitle !== undefined ? { activeWorldEventTitle: valid.activeWorldEventTitle } : {}),
    ...(valid.gauntletRound !== undefined ? { gauntletRound: valid.gauntletRound } : {}),
    ...(valid.gauntletMaxRounds !== undefined ? { gauntletMaxRounds: valid.gauntletMaxRounds } : {}),
    ...(valid.abyssFloor !== undefined ? { abyssFloor: valid.abyssFloor } : {}),
    difficulty: valid.difficulty,
    difficultyTier: valid.difficultyTier ?? 'normal',
    mutators: valid.mutators ? valid.mutators.slice() : [],
    cols: valid.cols,
    rows: valid.rows,
    biome: valid.biome,
    weather: restoredWeather,
    timeOfDay: restoredTimeOfDay,
    cells,
    units,
    deployTiles,
    objective: restoredObjective,
    ...(valid.stageMechanic !== undefined
      ? { stageMechanic: cloneStageMechanicState(valid.stageMechanic) }
      : valid.activeWorldEventId === undefined && createInitialStageMechanicState(valid.stageId) !== undefined
        ? { stageMechanic: createInitialStageMechanicState(valid.stageId) }
        : {}),
    bossTelegraphs: valid.bossTelegraphs
      ? cloneBossTelegraphs(valid.bossTelegraphs).filter(tg => units.some(u => u.uid === tg.casterUid && u.alive))
      : [],
    turn: valid.turn,
    phase: valid.phase,
    activeUnitUid: valid.activeUnitUid,
    selectedUnitUid: valid.selectedUnitUid,
    turnOrder: [],
    armedSkillIndex: null,
    armedTacticUid: null,
    ap: valid.ap,
    maxAp: valid.maxAp,
    drawPile,
    hand,
    discardPile,
    tacticsPlayed: valid.tacticsPlayed,
    ...(valid.tacticPlayedThisTurn ? { tacticPlayedThisTurn: true } : {}),
    ...(valid.allyTurnsInRound && valid.allyTurnsInRound > 0 ? { allyTurnsInRound: valid.allyTurnsInRound } : {}),
    ...(valid.pendingChestGold && valid.pendingChestGold > 0 ? { pendingChestGold: valid.pendingChestGold } : {}),
    moveTiles: [],
    targetTiles: [],
    moveAttackTiles: [],
    moveUndo: null,
    oaTriggeredUids: [],
    facingPicker: null,
    pendingAction: null,
    enemyDelay: valid.phase === 'enemy' ? Math.max(0.25, valid.enemyDelay) : 0,
    enemyActedThisTurn: valid.enemyActedThisTurn,
    battleSpeed: valid.battleSpeed !== undefined
      ? normalizeBattleSpeed(valid.battleSpeed)
      : normalizeBattleSpeed(state.campaign.battleSpeed),
    autoBattle: false,
    autoBattleDelay: 0,
    floatingNumbers: [],
    nextFloatId: 1,
    combatLog: valid.combatLog ? valid.combatLog.slice(-MAX_COMBAT_LOG_ENTRIES).map(e => ({ ...e })) : [],
    nextLogId: Math.max(
      valid.nextLogId ?? 1,
      (valid.combatLog ? valid.combatLog.reduce((m, e) => (e.id > m ? e.id : m), 0) : 0) + 1,
      1
    ),
    bannerText: '',
    bannerTimer: 0,
    objectiveIntroTimer: 0,
    objectiveIntroDuration: 0,
    shake: 0,
    xpEarnedByHero: valid.xpEarnedByHero ? { ...valid.xpEarnedByHero } : {},
    heroStartLevelByUid: valid.heroStartLevelByUid
      ? { ...valid.heroStartLevelByUid }
      : Object.fromEntries(units.filter(u => u.team === 'ally').map(u => [u.uid, normalizeHeroLevel(u.level)])),
    heroKoCount: Math.max(
      valid.heroKoCount ?? 0,
      units.filter(u => u.team === 'ally' && !u.alive && !isUnitDowned(u)).length
    ),
    anyHeroFallen: Boolean(
      valid.anyHeroFallen ||
      (valid.heroKoCount ?? 0) > 0 ||
      units.some(u => u.team === 'ally' && !u.alive && !isUnitDowned(u))
    ),
    reward: null,
    activeTipId: null,
    tipQueue: [],
    activeBanter: null,
    banterCooldown: valid.banterCooldown ?? 0,
    nextBanterId: Math.max(1, valid.nextBanterId ?? 1),
    bondPairsActive: valid.bondPairsActive && valid.bondPairsActive.length > 0
      ? valid.bondPairsActive.map(p => ({ ...p }))
      : getActiveBattleBondPairs(
          state.campaign.heroBonds,
          units.filter(u => u.team === 'ally' && u.heroId !== undefined).map(u => u.heroId).filter((id): id is HeroClassId => id !== undefined)
        ),
    ...(valid.miracleTetherUsed ? { miracleTetherUsed: true } : {}),
    ...(valid.bondRelayApUsedRound !== undefined ? { bondRelayApUsedRound: valid.bondRelayApUsedRound } : {}),
    ...(valid.bondSparkPairs ? { bondSparkPairs: { ...valid.bondSparkPairs } } : {})
  }

  state.battle = battle
  state.sounds = []
  state.vfx = []
  discoverBattleEnemiesInCodex(state.campaign, units)
  refreshHighlights(battle, state.campaign)
  checkDiscoveryTipForBattle(state)
  return true
}

export function abandonBattle(state: GameState): boolean {
  if (!state.battle) return false
  if (state.battle.endlessWave > 0) {
    abandonEndlessRun(state)
  }
  state.battle = null
  return true
}

export interface BattleTurnBoundaryTracker {
  lastKey: string | null
}

export function createTurnBoundaryTracker(): BattleTurnBoundaryTracker {
  return { lastKey: null }
}

export function battleTurnBoundaryKey(battle: BattleState | null): string | null {
  if (!battle) return null
  if (battle.phase !== 'player' && battle.phase !== 'enemy') return null
  return `${battle.stageId}:${battle.activeWorldEventId ?? ''}:${battle.endlessWave}:${battle.gauntletRound ?? 0}:${battle.abyssFloor ?? 0}:${battle.turn}:${battle.phase}:${battle.activeUnitUid ?? ''}`
}

export function syncTurnBoundaryTracker(
  tracker: BattleTurnBoundaryTracker,
  battle: BattleState | null
): void {
  tracker.lastKey = battleTurnBoundaryKey(battle)
}

/**
 * Pure turn-boundary detector for mid-battle auto-save.
 * Fires once per turn boundary (battle start, player turn start, enemy turn start)
 * and never fires on idle frames within the same turn.
 */
export function shouldAutoSaveOnTurnBoundary(
  tracker: BattleTurnBoundaryTracker,
  battle: BattleState | null
): boolean {
  const key = battleTurnBoundaryKey(battle)
  if (key === null) {
    tracker.lastKey = null
    return false
  }
  if (key === tracker.lastKey) return false
  tracker.lastKey = key
  return true
}

export function hydrateSave(state: GameState, save: SaveData | null | undefined, fallbackSeed = 1337): boolean {
  if (!save || save.version !== 1 || !save.campaign || !Array.isArray(save.campaign.heroes) || save.campaign.heroes.length === 0) {
    return false
  }
  state.campaign = cloneCampaignFromSave(save.campaign, fallbackSeed)
  state.battle = null
  state.sounds = []
  state.vfx = []
  if (save.activeBattle) {
    restoreBattleState(state, save.activeBattle)
  }
  return true
}

export function createInitialState(seed = 1337, save?: SaveData | null): GameState {
  const state: GameState = {
    time: 0,
    campaign: createInitialCampaign(seed),
    battle: null,
    sounds: [],
    vfx: []
  }
  if (save) {
    hydrateSave(state, save, seed)
  }
  return state
}

export function serializeSave(state: GameState): SaveData {
  const activeBattle = serializeBattleState(state.battle, state.campaign.seed)
  return {
    version: 1,
    campaign: {
      ...state.campaign,
      endlessRun: cloneEndlessRunState(state.campaign.endlessRun),
      clearedStageIds: state.campaign.clearedStageIds.slice(),
      clearedStageTiers: sanitizeClearedStageTiers(state.campaign.clearedStageTiers, state.campaign.clearedStageIds),
      stageMastery: sanitizeStageMastery(state.campaign.stageMastery, state.campaign.clearedStageIds),
      claimedStageMasteryChests: sanitizeClaimedStageMasteryChests(state.campaign.claimedStageMasteryChests),
      claimedMasteryMilestones: sanitizeClaimedMasteryMilestones(state.campaign.claimedMasteryMilestones),
      heroes: state.campaign.heroes.map(h => {
        const level = normalizeHeroLevel(h.level)
        const xp = normalizeHeroXp(level, h.xp)
        const stars = toStarTier(h.stars)
        const subSpecId = sanitizeHeroSubSpec(h.heroId, stars, h.subSpecId)
        const tier4SpecId = sanitizeHeroTier4Spec(h.heroId, stars, subSpecId, h.tier4SpecId)
        return {
          uid: h.uid,
          heroId: h.heroId,
          stars,
          ...(subSpecId !== undefined ? { subSpecId } : {}),
          ...(tier4SpecId !== undefined ? { tier4SpecId } : {}),
          level,
          xp,
          weaponUid: h.weaponUid,
          armorUid: h.armorUid,
          relicUid: h.relicUid,
          ...(h.locked ? { locked: true } : {})
        }
      }),
      equipment: state.campaign.equipment.map(e => {
        const upgradeLevel = normalizeEquipUpgradeLevel(e.upgradeLevel)
        return {
          uid: e.uid,
          equipId: e.equipId,
          slot: e.slot,
          ...(upgradeLevel > 0 ? { upgradeLevel } : {}),
          ...(e.locked ? { locked: true } : {})
        }
      }),
      tactics: state.campaign.tactics.map(t => ({ ...t })),
      ...(Array.isArray(state.campaign.activeTacticDeckUids)
        ? { activeTacticDeckUids: state.campaign.activeTacticDeckUids.slice() }
        : {}),
      squadUids: state.campaign.squadUids.slice(),
      lastPackReveal: [],
      seenTips: normalizeSeenTips(state.campaign.seenTips),
      tipsDisabled: state.campaign.tipsDisabled === true,
      actionCameraEnabled: state.campaign.actionCameraEnabled !== false,
      discoveredEnemies: normalizeDiscoveredEnemies(state.campaign.discoveredEnemies),
      battleSpeed: normalizeBattleSpeed(state.campaign.battleSpeed),
      oakhavenExchange: normalizeOakhavenExchange(state.campaign.oakhavenExchange, state.campaign.battlesWon),
      worldEvents: (state.campaign.worldEvents ?? []).map(cloneWorldMapEvent),
      heroBonds: sanitizeHeroBonds(state.campaign.heroBonds)
    },
    activeBattle
  }
}

export function loadSave(storage: StorageLike | null | undefined): SaveData | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(SAVE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    if (!('version' in parsed) || parsed.version !== 1) return null
    if (!('campaign' in parsed) || typeof parsed.campaign !== 'object' || parsed.campaign === null) return null
    const camp = parsed.campaign
    if (!('heroes' in camp) || !Array.isArray(camp.heroes) || camp.heroes.length === 0) return null
    const chaptersCleared = 'chaptersCleared' in camp && typeof camp.chaptersCleared === 'number' ? camp.chaptersCleared : 0
    const clearedStageIds = 'clearedStageIds' in camp && Array.isArray(camp.clearedStageIds)
      ? camp.clearedStageIds.filter((id): id is string => typeof id === 'string' && Boolean(CHAPTER_BY_ID[id]) && !CHAPTER_BY_ID[id].comingSoon)
      : PLAYABLE_CHAPTERS.slice(0, clamp(Math.floor(chaptersCleared), 0, PLAYABLE_CHAPTERS.length)).map(ch => ch.id)
    const selectedStageId = 'selectedStageId' in camp && typeof camp.selectedStageId === 'string' && CHAPTER_BY_ID[camp.selectedStageId]
      ? camp.selectedStageId
      : CHAPTERS[0].id
    const activeBattle = 'activeBattle' in parsed ? validateBattleSnapshot(parsed.activeBattle) : null
    const loadedHeroes: OwnedHeroCard[] = camp.heroes
      .filter((h): h is OwnedHeroCard => typeof h === 'object' && h !== null && 'uid' in h && 'heroId' in h)
      .map(h => {
        const level = normalizeHeroLevel(h.level)
        const xp = normalizeHeroXp(level, h.xp)
        const stars = toStarTier(h.stars)
        const subSpecId = sanitizeHeroSubSpec(h.heroId, stars, h.subSpecId)
        const tier4SpecId = sanitizeHeroTier4Spec(h.heroId, stars, subSpecId, h.tier4SpecId)
        return {
          uid: h.uid,
          heroId: h.heroId,
          stars,
          ...(subSpecId !== undefined ? { subSpecId } : {}),
          ...(tier4SpecId !== undefined ? { tier4SpecId } : {}),
          level,
          xp,
          weaponUid: h.weaponUid,
          armorUid: h.armorUid,
          relicUid: h.relicUid,
          locked: h.locked === true
        }
      })
    const loadedEquipment: OwnedEquipCard[] = 'equipment' in camp && Array.isArray(camp.equipment)
      ? camp.equipment
        .filter((e): e is OwnedEquipCard => typeof e === 'object' && e !== null && 'uid' in e && 'equipId' in e)
        .map(e => {
          const upgradeLevel = normalizeEquipUpgradeLevel(e.upgradeLevel)
          return {
            uid: e.uid,
            equipId: e.equipId,
            slot: e.slot,
            locked: e.locked === true,
            ...(upgradeLevel > 0 ? { upgradeLevel } : {})
          }
        })
      : []
    sanitizeHeroEquipmentFamilies({ heroes: loadedHeroes, equipment: loadedEquipment })
    return {
      version: 1,
      campaign: {
        seed: 'seed' in camp && typeof camp.seed === 'number' ? camp.seed : 1337,
        nextUid: 'nextUid' in camp && typeof camp.nextUid === 'number' ? camp.nextUid : 100,
        gold: 'gold' in camp && typeof camp.gold === 'number' ? camp.gold : 100,
        dust: 'dust' in camp && isFiniteNum(camp.dust) && camp.dust >= 0 ? Math.floor(camp.dust) : 0,
        shards: 'shards' in camp && isFiniteNum(camp.shards) && camp.shards >= 0 ? Math.floor(camp.shards) : 0,
        chaptersCleared: clearedStageIds.length,
        clearedStageIds,
        clearedStageTiers: sanitizeClearedStageTiers(
          'clearedStageTiers' in camp ? camp.clearedStageTiers : undefined,
          clearedStageIds
        ),
        stageMastery: sanitizeStageMastery(
          'stageMastery' in camp ? camp.stageMastery : undefined,
          clearedStageIds
        ),
        claimedStageMasteryChests: sanitizeClaimedStageMasteryChests(
          'claimedStageMasteryChests' in camp ? camp.claimedStageMasteryChests : undefined
        ),
        claimedMasteryMilestones: sanitizeClaimedMasteryMilestones(
          'claimedMasteryMilestones' in camp ? camp.claimedMasteryMilestones : undefined
        ),
        selectedStageId,
        endlessBest: 'endlessBest' in camp && typeof camp.endlessBest === 'number' ? camp.endlessBest : 0,
        endlessRun: 'endlessRun' in camp ? sanitizeEndlessRunState(camp.endlessRun) : null,
        crownlessDeepFloor: 'crownlessDeepFloor' in camp ? normalizeCrownlessDeepFloorCleared(camp.crownlessDeepFloor) : 0,
        ...('crownlessDeepSelectedFloor' in camp && isFiniteNum(camp.crownlessDeepSelectedFloor)
          ? {
              crownlessDeepSelectedFloor: clamp(
                Math.floor(camp.crownlessDeepSelectedFloor),
                1,
                Math.min(
                  CROWNLESS_DEEP_MAX_FLOOR,
                  ('crownlessDeepFloor' in camp ? normalizeCrownlessDeepFloorCleared(camp.crownlessDeepFloor) : 0) + 1
                )
              )
            }
          : {}),
        ...('crownlessDeepRewardClaimed' in camp && camp.crownlessDeepRewardClaimed === true
          ? { crownlessDeepRewardClaimed: true }
          : {}),
        battlesWon: 'battlesWon' in camp && typeof camp.battlesWon === 'number' ? camp.battlesWon : 0,
        packsOpened: 'packsOpened' in camp && typeof camp.packsOpened === 'number' ? camp.packsOpened : 0,
        packsSinceEpic: 'packsSinceEpic' in camp && isFiniteNum(camp.packsSinceEpic) && camp.packsSinceEpic >= 0 ? Math.floor(camp.packsSinceEpic) : 0,
        packsSinceLegendary: 'packsSinceLegendary' in camp && isFiniteNum(camp.packsSinceLegendary) && camp.packsSinceLegendary >= 0 ? Math.floor(camp.packsSinceLegendary) : 0,
        heroes: loadedHeroes,
        equipment: loadedEquipment,
        tactics: 'tactics' in camp && Array.isArray(camp.tactics)
          ? camp.tactics.filter((t): t is OwnedTacticCard => typeof t === 'object' && t !== null && 'uid' in t && 'tacticId' in t)
          : [],
        ...('activeTacticDeckUids' in camp && Array.isArray(camp.activeTacticDeckUids)
          ? { activeTacticDeckUids: camp.activeTacticDeckUids.filter((u): u is string => typeof u === 'string') }
          : {}),
        squadUids: 'squadUids' in camp && Array.isArray(camp.squadUids)
          ? camp.squadUids.filter((u): u is string => typeof u === 'string')
          : [],
        selectedCampHeroUid: 'selectedCampHeroUid' in camp && typeof camp.selectedCampHeroUid === 'string'
          ? camp.selectedCampHeroUid
          : null,
        lastPackReveal: [],
        seenTips: 'seenTips' in camp ? normalizeSeenTips(camp.seenTips) : [],
        tipsDisabled: 'tipsDisabled' in camp ? camp.tipsDisabled === true : false,
        actionCameraEnabled: 'actionCameraEnabled' in camp ? camp.actionCameraEnabled !== false : true,
        discoveredEnemies: 'discoveredEnemies' in camp
          ? normalizeDiscoveredEnemies(camp.discoveredEnemies, clearedStageIds)
          : backfillDiscoveredEnemiesFromStages(clearedStageIds),
        battleSpeed: 'battleSpeed' in camp ? normalizeBattleSpeed(camp.battleSpeed) : DEFAULT_BATTLE_SPEED,
        oakhavenExchange: normalizeOakhavenExchange(
          'oakhavenExchange' in camp ? camp.oakhavenExchange : undefined,
          'battlesWon' in camp && typeof camp.battlesWon === 'number' ? camp.battlesWon : 0
        ),
        worldEvents: 'worldEvents' in camp ? sanitizeWorldMapEvents(camp.worldEvents) : [],
        heroBonds: 'heroBonds' in camp ? sanitizeHeroBonds(camp.heroBonds) : {}
      },
      activeBattle
    }
  } catch {
    return null
  }
}

export function persistSave(
  storage: StorageLike | null | undefined,
  state: GameState,
  fallbackActiveBattle?: BattleSaveSnapshot | null
): void {
  if (!storage) return
  try {
    const data = serializeSave(state)
    if (!state.battle && !data.activeBattle && fallbackActiveBattle) {
      data.activeBattle = fallbackActiveBattle
    }
    storage.setItem(SAVE_KEY, JSON.stringify(data))
  } catch { /* Quota or private mode */ }
}

export function clearSave(storage: StorageLike | null | undefined): void {
  if (!storage) return
  try {
    storage.removeItem?.(SAVE_KEY)
  } catch { /* Ignore */ }
}
