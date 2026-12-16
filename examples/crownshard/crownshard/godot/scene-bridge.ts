import {
  multiply,
  perspective,
  quaternionFromEuler,
  screenToRay,
  view,
  worldToScreen
} from 'ridgetop'
import type { Color, Matrix, Vec3 } from 'ridgetop'
import {
  cancelActionCamera,
  createActionCameraState,
  isActionCameraActive,
  isActionCameraEnabled,
  stepActionCamera,
  triggerActionCameraCue
} from '../action-camera.ts'
import type { ActionCameraState } from '../action-camera.ts'
import { CHAPTERS, TACTIC_BY_ID } from '../data.ts'
import { HERO_EQUIP_FAMILY } from '../equip-families.ts'
import {
  cameraRelativePanDelta,
  facingPickerAnchor,
  normalizeCameraYaw,
  pickCellFromRay,
  projectWorldMapPoint,
  shortestYawDelta,
  snapYawStep,
  stepCameraYaw
} from '../scene/camera-math.ts'
import {
  computeCombatForecast,
  computeDangerZone,
  computeEnemyThreat,
  computeZocPerimeterTiles,
  evaluateAllFacingExposures,
  findGridPath,
  getCoverDamageRatio,
  getEquipmentByUid,
  getHeroByUid,
  getHeroSkill,
  getNextRecommendedStage,
  getPatternCells,
  getStageMasteryRecord,
  getTacticByUid,
  getUnitByUid,
  getUnitFootprintCells,
  getUnitFootprintSize,
  getWorldMapStageVisibility,
  hasMutator,
  isBarricadeCell,
  isChestClaimed,
  isCrackedPillarCell,
  isDestructibleCover,
  isEnemyShrouded,
  isIntactBarricade,
  isStageCleared,
  isStageUnlocked,
  isTileRevealedInFog,
  isUnitDowned,
  previewPathOpportunityAttacks,
  unitAt,
  unitOrDownedAt
} from '../simulation.ts'
import {
  BARRICADE_DEFAULT_HP,
  FACING_DIRS,
  TILE_SIZE,
  facingToYaw,
  gridToWorld,
  vectorToFacing
} from '../types.ts'
import type {
  BattleState,
  BattleUnit,
  BossTelegraphElement,
  CombatForecast,
  DangerZoneMap,
  EnemyThreatMap,
  FacingDir,
  FacingExposureLevel,
  FlankThreatTile,
  GridCoord,
  HeroClassId,
  OwnedHeroCard,
  VfxEvent
} from '../types.ts'
import { computeWeatherLighting } from '../weather.ts'
import {
  buildDioramaLandmarks,
  computeDioramaCameraVectors,
  startDioramaFlyIn,
  stepDioramaCamera,
  worldMapNormToDiorama
} from '../world-map-3d.ts'
import type { DioramaStageLandmark, WorldMap3DCamera } from '../world-map-3d.ts'
import type {
  GodotMeshPoolHandle,
  GodotNodeHandle,
  GodotParticlesHandle,
  GodotRuntimeBridge,
  GodotSession
} from './types.ts'

export { projectWorldMapPoint }

const FOV_TACTICAL_RAD = Math.PI / 3.9
const DEFAULT_CAMERA_PITCH = 0.72
const MIN_CAMERA_PITCH = 0.28
const MAX_CAMERA_PITCH = 1.38
const MIN_CAMERA_ZOOM = 0.58
const MAX_CAMERA_ZOOM = 1.38

// Exact Crownshard Web 3D Scene Palette Constants (matches scene/mesh-bank.ts 1:1)
const C_SHADOW_DISC: Color = [0.14, 0.17, 0.30, 0.30]
const C_SHADOW_DISC_DIM: Color = [0.14, 0.17, 0.30, 0.16]
const C_MOVE_TILE: Color = [0.22, 0.80, 1.0, 0.34]
const C_MOVE_BORDER: Color = [0.84, 0.97, 1.0, 0.94]
const C_DEPLOY_TILE: Color = [0.16, 0.54, 1.0, 0.36]
const C_DEPLOY_TILE_HOVER: Color = [0.34, 0.86, 1.0, 0.48]
const C_DEPLOY_BORDER: Color = [0.58, 0.90, 1.0, 0.96]
const C_DEPLOY_SEL_RING: Color = [1.0, 0.88, 0.36, 0.98]
const C_OBJ_SEIZE_TILE: Color = [1.0, 0.82, 0.22, 0.34]
const C_OBJ_SEIZE_GOLD: Color = [1.0, 0.90, 0.38, 0.98]
const C_OBJ_SEIZE_BEAM: Color = [1.0, 0.86, 0.34, 0.22]
const C_OBJ_DEFEND_TILE: Color = [0.22, 0.90, 0.96, 0.30]
const C_OBJ_DEFEND_CYAN: Color = [0.34, 0.96, 1.0, 0.96]
const C_OBJ_DEFEND_BEAM: Color = [0.32, 0.92, 0.96, 0.20]
const C_OBJ_DEFEND_BREACH: Color = [1.0, 0.22, 0.26, 0.96]
const C_OBJ_ASSASSINATE: Color = [1.0, 0.22, 0.32, 0.98]
const C_OBJ_CHEST_GOLD: Color = [1.0, 0.831, 0.310, 1.0]
const C_ATTACK_TILE: Color = [1.0, 0.32, 0.14, 0.42]
const C_ATTACK_MARK: Color = [1.0, 0.94, 0.80, 0.98]
const C_FREE_RANGE_TILE: Color = [0.76, 0.86, 1.0, 0.12]
const C_FREE_RANGE_MARK: Color = [0.86, 0.92, 1.0, 0.42]
const C_FRIENDLY_FIRE_TILE: Color = [0.98, 0.18, 0.58, 0.56]
const C_FRIENDLY_FIRE_MARK: Color = [1.0, 0.92, 0.97, 0.98]
const C_MOVE_ATTACK_TILE: Color = [1.0, 0.68, 0.10, 0.42]
const C_MOVE_ATTACK_MARK: Color = [1.0, 0.96, 0.72, 0.98]
const C_ALLY_TARGET: Color = [0.24, 0.92, 0.74, 0.38]
const C_ALLY_MARK: Color = [0.94, 1.0, 0.97, 0.98]
const C_AOE_PREVIEW: Color = [1.0, 0.84, 0.24, 0.42]
const C_AOE_MARK: Color = [1.0, 0.97, 0.78, 0.98]
const C_DANGER_TILE: Color = [0.96, 0.34, 0.16, 0.22]
const C_DANGER_TILE_HIGH: Color = [0.96, 0.24, 0.16, 0.30]
const C_DANGER_HATCH: Color = [1.0, 0.72, 0.30, 0.56]
const C_DANGER_CORNER: Color = [1.0, 0.56, 0.22, 0.74]
const C_FOG_TILE: Color = [0.09, 0.11, 0.22, 0.66]
const C_FOG_MIST: Color = [0.22, 0.19, 0.38, 0.34]
const C_ENEMY_MOVE_TILE: Color = [0.92, 0.54, 0.14, 0.24]
const C_ENEMY_MOVE_DASH: Color = [1.0, 0.82, 0.36, 0.90]
const C_ENEMY_REACH_TILE: Color = [0.98, 0.22, 0.18, 0.28]
const C_ENEMY_REACH_HATCH: Color = [1.0, 0.62, 0.34, 0.82]
const C_FLANK_WARN: Color = [1.0, 0.78, 0.16, 0.96]
const C_BACKSTAB_WARN: Color = [1.0, 0.24, 0.66, 0.98]
const C_ZOC_PERIMETER: Color = [1.0, 0.44, 0.14, 0.16]
const C_ZOC_PERIMETER_MARK: Color = [1.0, 0.60, 0.22, 0.56]
const C_MOVE_PATH_STEP: Color = [0.46, 0.94, 1.0, 0.92]
const C_OA_WARN_TILE: Color = [1.0, 0.30, 0.10, 0.52]
const C_OA_WARN_MARK: Color = [1.0, 0.78, 0.22, 0.98]
const C_OA_ARC: Color = [1.0, 0.36, 0.14, 0.98]
const C_OA_SENTINEL_RING: Color = [1.0, 0.42, 0.14, 0.96]
const C_HOVER_TILE: Color = [1.0, 0.98, 0.90, 0.28]
const C_HOVER_BORDER: Color = [1.0, 1.0, 1.0, 0.98]
const C_APPROACH_RING: Color = [0.42, 0.95, 1.0, 0.96]
const C_TARGET_RETICLE: Color = [1.0, 0.32, 0.22, 0.96]
const C_EMPTY_RETICLE: Color = [0.76, 0.84, 0.98, 0.78]
const C_FORECAST_ARC: Color = [1.0, 0.80, 0.26, 0.94]
const C_FORECAST_ALLY_ARC: Color = [0.44, 0.98, 0.68, 0.94]
const C_FORECAST_FF_ARC: Color = [1.0, 0.34, 0.68, 0.96]
const C_PINCER_GOLD: Color = [1.0, 0.86, 0.32, 0.98]
const C_PINCER_CYAN: Color = [0.34, 0.96, 0.94, 0.96]
const C_DISPLACE_PUSH: Color = [0.34, 0.96, 1.0, 0.96]
const C_DISPLACE_HAZARD: Color = [1.0, 0.42, 0.16, 0.98]
const C_DISPLACE_SWAP: Color = [0.80, 0.50, 1.0, 0.96]
const C_FACING_ALLY: Color = [0.64, 0.95, 1.0, 0.96]
const C_FACING_ENEMY: Color = [1.0, 0.48, 0.22, 0.96]
const C_PICKER_SAFE: Color = [0.30, 0.96, 0.74, 0.96]
const C_PICKER_SAFE_DIM: Color = [0.26, 0.80, 0.66, 0.62]
const C_PICKER_FLANK: Color = [1.0, 0.74, 0.16, 0.98]
const C_PICKER_FLANK_DIM: Color = [0.96, 0.64, 0.14, 0.66]
const C_PICKER_BACK: Color = [1.0, 0.24, 0.28, 0.98]
const C_PICKER_BACK_DIM: Color = [0.94, 0.22, 0.26, 0.70]
const C_PICKER_SEL_RING: Color = [1.0, 0.94, 0.56, 0.98]
const C_PICKER_CONFIRM: Color = [1.0, 0.88, 0.34, 0.96]
const C_ACTIVE_RING: Color = [1.0, 0.85, 0.32, 0.96]
const C_SELECT_RING: Color = [0.70, 0.94, 1.0, 0.82]
const C_ENEMY_RING: Color = [0.98, 0.32, 0.30, 0.78]
const C_ALLY_RING: Color = [0.40, 0.82, 1.0, 0.62]
const C_SPOTLIGHT_ALLY: Color = [0.38, 0.94, 1.0, 0.96]
const C_SPOTLIGHT_ALLY_BEAM: Color = [0.42, 0.94, 1.0, 0.24]
const C_SPOTLIGHT_ENEMY: Color = [1.0, 0.48, 0.30, 0.96]
const C_SPOTLIGHT_ENEMY_BEAM: Color = [1.0, 0.44, 0.28, 0.24]
const C_SPOTLIGHT_GOLD: Color = [1.0, 0.92, 0.46, 0.94]
const C_STAR2_GOLD: Color = [0.961, 0.784, 0.298, 1.0]
const C_STAR3_HALO: Color = [1.0, 0.88, 0.44, 0.86]
const C_FIRE_CORE: Color = [1.0, 0.561, 0.220, 1.0]
const C_FIRE_TIP: Color = [1.0, 0.914, 0.502, 1.0]
const C_FROST: Color = [0.518, 0.910, 1.0, 1.0]
const C_HOLY: Color = [1.0, 0.941, 0.627, 1.0]
const C_SHADOW: Color = [0.800, 0.392, 1.0, 1.0]
const C_TAUNT: Color = [1.0, 0.349, 0.267, 1.0]
const C_HASTE: Color = [0.259, 0.961, 0.831, 1.0]
const C_POISON: Color = [0.553, 1.0, 0.310, 1.0]
const C_VENOM: Color = [0.706, 0.298, 1.0, 1.0]
const C_SHIELD: Color = [0.46, 0.86, 1.0, 0.38]
const C_ALLY_MOTE: Color = [1.0, 0.898, 0.541, 1.0]
const C_ENEMY_MOTE: Color = [1.0, 0.541, 0.431, 1.0]
const C_GRASS_BLADE: Color = [0.286, 0.639, 0.329, 1.0]
const C_GRASS_TIP: Color = [0.447, 0.788, 0.420, 1.0]
const C_CURSE_DIM: Color = [0.290, 0.235, 0.369, 1.0]
const C_ICE_SHEEN: Color = [0.82, 0.97, 1.0, 0.42]
const C_GEYSER_RING: Color = [1.0, 0.44, 0.16, 0.85]
const C_GEYSER_WARN: Color = [1.0, 0.52, 0.18, 0.45]
const C_ALTAR_RING: Color = [0.80, 0.36, 1.0, 0.78]
const C_COVER_SHATTER_RING: Color = [1.0, 0.42, 0.16, 0.98]
const C_COVER_HIT_RING: Color = [1.0, 0.78, 0.24, 0.94]
const C_KO_3: Color = [1.0, 0.78, 0.24, 0.94]
const C_KO_2: Color = [1.0, 0.48, 0.16, 0.96]
const C_KO_1: Color = [1.0, 0.22, 0.24, 0.98]
const C_REVIVE_TILE: Color = [1.0, 0.82, 0.28, 0.44]
const C_REVIVE_MARK: Color = [1.0, 0.96, 0.78, 0.98]
const C_CURSOR_NORMAL: Color = [1.0, 0.86, 0.28, 0.98]
const C_CURSOR_NORMAL_GLOW: Color = [1.0, 0.94, 0.56, 0.92]
const C_CURSOR_ATTACK: Color = [1.0, 0.34, 0.24, 0.98]
const C_CURSOR_ATTACK_GLOW: Color = [1.0, 0.58, 0.34, 0.94]
const C_CURSOR_ALLY: Color = [0.24, 0.96, 0.78, 0.98]
const C_CURSOR_ALLY_GLOW: Color = [0.58, 1.0, 0.88, 0.92]
const C_CURSOR_DEPLOY: Color = [0.30, 0.86, 1.0, 0.98]
const C_CURSOR_DEPLOY_GLOW: Color = [0.68, 0.96, 1.0, 0.94]
const C_PHASE2_AURA_CRIMSON: Color = [1.0, 0.22, 0.46, 0.92]
const C_PHASE2_AURA_GOLD: Color = [1.0, 0.84, 0.30, 0.94]
const C_WM_STAFF: Color = [0.910, 0.847, 0.690, 1.0]
const C_WM_PIN_SELECTED: Color = [1.0, 0.910, 0.439, 1.0]
const C_WM_PIN_FRONTIER: Color = [1.0, 0.745, 0.231, 1.0]
const C_WM_PIN_BOSS: Color = [1.0, 0.278, 0.412, 1.0]
const C_WM_PIN_CLEARED: Color = [0.282, 0.839, 0.553, 1.0]
const C_WM_PIN_LOCKED: Color = [0.420, 0.459, 0.549, 1.0]
const C_WM_PIN_SOON: Color = [0.639, 0.451, 0.859, 1.0]
const C_WM_WATER_GLINT: Color = [0.64, 0.92, 1.0, 0.72]
const C_WM_MAGMA_GLOW: Color = [1.0, 0.455, 0.149, 1.0]
const C_WM_AETHER_CRYSTAL: Color = [0.486, 0.941, 1.0, 1.0]
const C_WM_EVENT_AMBUSH: Color = [1.0, 0.271, 0.345, 1.0]
const C_WM_EVENT_GAUNTLET: Color = [0.769, 0.439, 1.0, 1.0]

const TELEGRAPH_PALETTE: Record<BossTelegraphElement, {
  readonly wash: Color
  readonly hatch: Color
  readonly border: Color
  readonly ring: Color
  readonly rune: Color
  readonly beam: Color
}> = {
  shadow: {
    wash: [0.88, 0.12, 0.42, 0.44],
    hatch: [1.0, 0.32, 0.68, 0.76],
    border: [1.0, 0.28, 0.56, 0.96],
    ring: [0.96, 0.34, 1.0, 0.96],
    rune: [1.0, 0.44, 0.86, 0.98],
    beam: [0.92, 0.22, 0.68, 0.22]
  },
  fire: {
    wash: [0.98, 0.22, 0.08, 0.44],
    hatch: [1.0, 0.54, 0.16, 0.78],
    border: [1.0, 0.36, 0.12, 0.98],
    ring: [1.0, 0.74, 0.22, 0.96],
    rune: [1.0, 0.66, 0.24, 0.98],
    beam: [1.0, 0.36, 0.14, 0.24]
  },
  frost: {
    wash: [0.16, 0.70, 1.0, 0.40],
    hatch: [0.68, 0.96, 1.0, 0.78],
    border: [0.42, 0.92, 1.0, 0.98],
    ring: [0.82, 0.98, 1.0, 0.96],
    rune: [0.66, 0.95, 1.0, 0.98],
    beam: [0.36, 0.88, 1.0, 0.22]
  },
  holy: {
    wash: [1.0, 0.72, 0.14, 0.40],
    hatch: [1.0, 0.92, 0.46, 0.76],
    border: [1.0, 0.84, 0.28, 0.98],
    ring: [1.0, 0.94, 0.54, 0.96],
    rune: [1.0, 0.88, 0.42, 0.98],
    beam: [1.0, 0.84, 0.30, 0.22]
  },
  arcane: {
    wash: [0.56, 0.24, 1.0, 0.42],
    hatch: [0.80, 0.56, 1.0, 0.78],
    border: [0.72, 0.44, 1.0, 0.98],
    ring: [0.88, 0.68, 1.0, 0.96],
    rune: [0.84, 0.58, 1.0, 0.98],
    beam: [0.68, 0.38, 1.0, 0.22]
  }
}

interface UnitNodeEntry {
  readonly node: GodotNodeHandle
  readonly modelKey: string
  yaw: number
  lastCol: number
  lastRow: number
  lastElev: number
  landT: number
  landAmp: number
  lastFlashKey: number
}

interface CoverNodeEntry {
  readonly node: GodotNodeHandle
  readonly kindKey: string
  lastPulseBucket: number
}

export interface GodotSceneState {
  readonly campRoot: GodotNodeHandle
  readonly campHeroRoot: GodotNodeHandle
  readonly campFireCoreNode: GodotNodeHandle | null
  readonly campFireTipNode: GodotNodeHandle | null
  readonly campShadowPool: GodotMeshPoolHandle
  readonly campRingAlphaPool: GodotMeshPoolHandle
  readonly campRingAddPool: GodotMeshPoolHandle
  readonly campCrownPool: GodotMeshPoolHandle

  readonly worldRoot: GodotNodeHandle
  readonly worldWindmillNode: GodotNodeHandle | null
  readonly worldPolePool: GodotMeshPoolHandle
  readonly worldFlagPool: GodotMeshPoolHandle
  readonly worldCrownPool: GodotMeshPoolHandle
  readonly worldRingAddPool: GodotMeshPoolHandle
  readonly worldCrystalPool: GodotMeshPoolHandle
  readonly worldGlintPool: GodotMeshPoolHandle
  readonly worldSwordsPool: GodotMeshPoolHandle
  readonly worldMerchantPool: GodotMeshPoolHandle

  readonly battleRoot: GodotNodeHandle
  readonly shadowPool: GodotMeshPoolHandle
  readonly tileQuadPool: GodotMeshPoolHandle
  readonly tileFramePool: GodotMeshPoolHandle
  readonly tileFrameAddPool: GodotMeshPoolHandle
  readonly tileDotPool: GodotMeshPoolHandle
  readonly tileCrossPool: GodotMeshPoolHandle
  readonly tileCrossAddPool: GodotMeshPoolHandle
  readonly tileSwordsPool: GodotMeshPoolHandle
  readonly tileCornersPool: GodotMeshPoolHandle
  readonly tilePlusPool: GodotMeshPoolHandle
  readonly tileDiamondPool: GodotMeshPoolHandle
  readonly tileHatchPool: GodotMeshPoolHandle
  readonly tileDangerCornersPool: GodotMeshPoolHandle
  readonly tileDashedPool: GodotMeshPoolHandle
  readonly flankChevronPool: GodotMeshPoolHandle
  readonly facingArrowPool: GodotMeshPoolHandle
  readonly facingPool: GodotMeshPoolHandle
  readonly facingAddPool: GodotMeshPoolHandle
  readonly ringAlphaPool: GodotMeshPoolHandle
  readonly ringAddPool: GodotMeshPoolHandle
  readonly crystalOpaquePool: GodotMeshPoolHandle
  readonly crystalAddPool: GodotMeshPoolHandle
  readonly crownPool: GodotMeshPoolHandle
  readonly spotlightPool: GodotMeshPoolHandle
  readonly grassTuftPool: GodotMeshPoolHandle
  readonly conePool: GodotMeshPoolHandle
  readonly pebbleAlphaPool: GodotMeshPoolHandle
  readonly cursorBracketsPool: GodotMeshPoolHandle

  readonly particles: GodotParticlesHandle
  readonly landmarks: readonly DioramaStageLandmark[]
  readonly actionCam: ActionCameraState

  lastMatrix: Matrix
  campShift: number
  armoryFocusW: number
  armoryFocusX: number
  armoryFocusZ: number
  cameraYawActual: number
  cameraPitchActual: number
  cameraZoomActual: number
  cameraPanX: number
  cameraPanZ: number
  lastBoardCols: number
  lastBoardRows: number
  localShake: number
  moteTimer: number
  hazardParticleTimer: number

  hoveredCell: GridCoord | null
  activeForecast: CombatForecast | null
  dangerZoneVisible: boolean
  inspectedEnemyUid: string | null
  spotlightUnitUid: string | null

  campHeroNodes: Map<string, UnitNodeEntry>
  knownModels: Set<string>
  loadedStageKey: string
  stageBoardNode: GodotNodeHandle | null
  coverNodes: Map<string, CoverNodeEntry>
  chestNodes: Map<string, GodotNodeHandle>
  battleUnitNodes: Map<string, UnitNodeEntry>
  appliedLightingKey: string
  activeSubScene: 'camp' | 'world' | 'battle' | ''
}

export function createGodotSceneState(rt: GodotRuntimeBridge): GodotSceneState {
  rt.set_ridgetop_shader_enabled(true)

  // 1. Camp Diorama + 2 Counter-Spinning Campfire Flames + Unit Shadow/Halo Pools
  const campRoot = rt.create_group('CampSceneRoot')
  rt.spawn_model('camp', [0, 0, 0], campRoot)
  const campHeroRoot = rt.create_group('CampHeroes', campRoot)
  const campFireCoreNode = rt.spawn_model_at('fx_crystal', [0, 0.32, 2.0], [0.34, 0.50, 0.34], 0, campRoot)
  if (campFireCoreNode) {
    rt.set_model_tint(campFireCoreNode, C_FIRE_CORE, C_FIRE_CORE, 0.95)
  }
  const campFireTipNode = rt.spawn_model_at('fx_crystal', [0, 0.42, 2.0], [0.20, 0.32, 0.20], 0, campRoot)
  if (campFireTipNode) {
    rt.set_model_tint(campFireTipNode, C_FIRE_TIP, C_FIRE_TIP, 0.98)
  }
  const campShadowPool = rt.create_mesh_pool('fx_shadow_disc', 'alpha', 0.95, campRoot)
  const campRingAlphaPool = rt.create_mesh_pool('fx_ring', 'alpha', 0.95, campRoot)
  const campRingAddPool = rt.create_mesh_pool('fx_ring', 'additive', 0.96, campRoot)
  const campCrownPool = rt.create_mesh_pool('fx_crown', 'opaque', 0.85, campRoot)

  // 2. World Map Diorama + Waving Pennant & Dynamic Landmark Pools
  const worldRoot = rt.create_group('WorldMapSceneRoot')
  rt.spawn_model('world_map', [0, 0, 0], worldRoot)
  const worldWindmillNode = rt.spawn_model('fx_windmill_blades', [0, 0, 0], worldRoot)
  if (worldWindmillNode) rt.set_node_visible(worldWindmillNode, false)
  const worldPolePool = rt.create_mesh_pool('fx_pennant_pole', 'opaque', 0.25, worldRoot)
  const worldFlagPool = rt.create_mesh_pool('fx_pennant_flag', 'opaque', 0.85, worldRoot)
  const worldCrownPool = rt.create_mesh_pool('fx_crown', 'opaque', 0.95, worldRoot)
  const worldRingAddPool = rt.create_mesh_pool('fx_ring', 'additive', 0.96, worldRoot)
  const worldCrystalPool = rt.create_mesh_pool('fx_crystal', 'opaque', 0.96, worldRoot)
  const worldGlintPool = rt.create_mesh_pool('fx_tile_quad', 'additive', 0.95, worldRoot)
  const worldSwordsPool = rt.create_mesh_pool('fx_tile_swords', 'alpha', 0.96, worldRoot)
  const worldMerchantPool = rt.create_mesh_pool('fx_merchant_wagon', 'opaque', 0.35, worldRoot)

  // 3. Battle Scene + Complete Colorblind-Safe Tactical Overlay Mesh Pools
  const battleRoot = rt.create_group('BattleSceneRoot')
  const shadowPool = rt.create_mesh_pool('fx_shadow_disc', 'alpha', 0.95, battleRoot)
  const tileQuadPool = rt.create_mesh_pool('fx_tile_quad', 'alpha', 0.94, battleRoot)
  const tileFramePool = rt.create_mesh_pool('fx_tile_frame', 'alpha', 0.96, battleRoot)
  const tileFrameAddPool = rt.create_mesh_pool('fx_tile_frame', 'additive', 0.98, battleRoot)
  const tileDotPool = rt.create_mesh_pool('fx_tile_dot', 'alpha', 0.96, battleRoot)
  const tileCrossPool = rt.create_mesh_pool('fx_tile_cross', 'alpha', 0.98, battleRoot)
  const tileCrossAddPool = rt.create_mesh_pool('fx_tile_cross', 'additive', 0.98, battleRoot)
  const tileSwordsPool = rt.create_mesh_pool('fx_tile_swords', 'alpha', 0.98, battleRoot)
  const tileCornersPool = rt.create_mesh_pool('fx_tile_corners', 'alpha', 0.96, battleRoot)
  const tilePlusPool = rt.create_mesh_pool('fx_tile_plus', 'alpha', 0.98, battleRoot)
  const tileDiamondPool = rt.create_mesh_pool('fx_tile_diamond', 'alpha', 0.96, battleRoot)
  const tileHatchPool = rt.create_mesh_pool('fx_tile_hatch', 'alpha', 0.95, battleRoot)
  const tileDangerCornersPool = rt.create_mesh_pool('fx_tile_danger_corners', 'alpha', 0.95, battleRoot)
  const tileDashedPool = rt.create_mesh_pool('fx_tile_dashed', 'alpha', 0.96, battleRoot)
  const flankChevronPool = rt.create_mesh_pool('fx_flank_chevron', 'alpha', 0.98, battleRoot)
  const facingArrowPool = rt.create_mesh_pool('fx_facing_arrow', 'alpha', 0.98, battleRoot)
  const facingPool = rt.create_mesh_pool('fx_facing', 'alpha', 0.98, battleRoot)
  const facingAddPool = rt.create_mesh_pool('fx_facing', 'additive', 1.0, battleRoot)
  const ringAlphaPool = rt.create_mesh_pool('fx_ring', 'alpha', 0.95, battleRoot)
  const ringAddPool = rt.create_mesh_pool('fx_ring', 'additive', 0.98, battleRoot)
  const crystalOpaquePool = rt.create_mesh_pool('fx_crystal', 'opaque', 0.96, battleRoot)
  const crystalAddPool = rt.create_mesh_pool('fx_crystal', 'additive', 1.0, battleRoot)
  const crownPool = rt.create_mesh_pool('fx_crown', 'opaque', 0.92, battleRoot)
  const spotlightPool = rt.create_mesh_pool('fx_spotlight', 'additive', 0.96, battleRoot)
  const grassTuftPool = rt.create_mesh_pool('fx_grass_tuft', 'opaque', 0.08, battleRoot)
  const conePool = rt.create_mesh_pool('fx_cone', 'opaque', 0.98, battleRoot)
  const pebbleAlphaPool = rt.create_mesh_pool('fx_pebble', 'alpha', 0.95, battleRoot)
  const cursorBracketsPool = rt.create_mesh_pool('fx_cursor', 'opaque', 0.92, battleRoot)

  const particles = rt.create_particles(360)
  const landmarks = buildDioramaLandmarks().stages
  const lastMatrix = multiply(perspective(FOV_TACTICAL_RAD, 16 / 9, 0.5, 120), view([0, 12, 13], [0, 0, 0]))

  return {
    campRoot,
    campHeroRoot,
    campFireCoreNode,
    campFireTipNode,
    campShadowPool,
    campRingAlphaPool,
    campRingAddPool,
    campCrownPool,

    worldRoot,
    worldWindmillNode,
    worldPolePool,
    worldFlagPool,
    worldCrownPool,
    worldRingAddPool,
    worldCrystalPool,
    worldGlintPool,
    worldSwordsPool,
    worldMerchantPool,

    battleRoot,
    shadowPool,
    tileQuadPool,
    tileFramePool,
    tileFrameAddPool,
    tileDotPool,
    tileCrossPool,
    tileCrossAddPool,
    tileSwordsPool,
    tileCornersPool,
    tilePlusPool,
    tileDiamondPool,
    tileHatchPool,
    tileDangerCornersPool,
    tileDashedPool,
    flankChevronPool,
    facingArrowPool,
    facingPool,
    facingAddPool,
    ringAlphaPool,
    ringAddPool,
    crystalOpaquePool,
    crystalAddPool,
    crownPool,
    spotlightPool,
    grassTuftPool,
    conePool,
    pebbleAlphaPool,
    cursorBracketsPool,

    particles,
    landmarks,
    actionCam: createActionCameraState(),

    lastMatrix,
    campShift: 0,
    armoryFocusW: 0,
    armoryFocusX: 0,
    armoryFocusZ: -0.35,
    cameraYawActual: 0,
    cameraPitchActual: DEFAULT_CAMERA_PITCH,
    cameraZoomActual: 1.0,
    cameraPanX: 0,
    cameraPanZ: 0,
    lastBoardCols: 11,
    lastBoardRows: 8,
    localShake: 0,
    moteTimer: 0,
    hazardParticleTimer: 0,

    hoveredCell: null,
    activeForecast: null,
    dangerZoneVisible: false,
    inspectedEnemyUid: null,
    spotlightUnitUid: null,

    campHeroNodes: new Map(),
    knownModels: new Set(),
    loadedStageKey: '',
    stageBoardNode: null,
    coverNodes: new Map(),
    chestNodes: new Map(),
    battleUnitNodes: new Map(),
    appliedLightingKey: '',
    activeSubScene: ''
  }
}

export function getLastMatrix(scene: GodotSceneState): Matrix {
  return scene.lastMatrix
}

export function projectWorldPoint(
  scene: GodotSceneState,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number
): { x: number; y: number; depth: number } | null {
  return worldToScreen(scene.lastMatrix, x, y, z, width, height)
}

export function pickCellAt(
  scene: GodotSceneState,
  battle: Pick<BattleState, 'cells' | 'cols' | 'rows'> | null,
  cssX: number,
  cssY: number,
  width: number,
  height: number
): GridCoord | null {
  if (!battle) return null
  const ray = screenToRay(scene.lastMatrix, cssX, cssY, width, height)
  if (!ray) return null
  return pickCellFromRay(battle, ray.origin, ray.direction)
}

export function pickFacingPickerAt(
  scene: GodotSceneState,
  battle: BattleState | null,
  cssX: number,
  cssY: number,
  width: number,
  height: number
): 'confirm' | FacingDir | null {
  if (!battle || !battle.facingPicker || battle.phase !== 'player') return null
  const unit = getUnitByUid(battle, battle.facingPicker.unitUid)
  if (!unit || !unit.alive) return null

  const centerPt = worldToScreen(scene.lastMatrix, unit.x, unit.y + 0.25, unit.z, width, height)
  const anchors: { kind: 'confirm' | FacingDir; x: number; y: number }[] = []
  if (centerPt) anchors.push({ kind: 'confirm', x: centerPt.x, y: centerPt.y })

  let stepSum = 0
  let stepCount = 0
  for (const dir of FACING_DIRS) {
    const [ax, ay, az] = facingPickerAnchor(battle, unit, dir)
    const pt = worldToScreen(scene.lastMatrix, ax, ay, az, width, height)
    if (!pt) continue
    anchors.push({ kind: dir, x: pt.x, y: pt.y })
    if (centerPt) {
      stepSum += Math.hypot(pt.x - centerPt.x, pt.y - centerPt.y)
      stepCount += 1
    }
  }

  const avgStep = stepCount > 0 ? stepSum / stepCount : 72
  const hitRadius = Math.max(26, Math.min(66, avgStep * 0.46))
  let bestKind: 'confirm' | FacingDir | null = null
  let bestDist = hitRadius
  for (const a of anchors) {
    const d = Math.hypot(cssX - a.x, cssY - a.y)
    if (d <= bestDist) {
      bestDist = d
      bestKind = a.kind
    }
  }
  if (bestKind) return bestKind

  const cell = pickCellAt(scene, battle, cssX, cssY, width, height)
  if (!cell) return null
  const dc = cell.col - unit.col
  const dr = cell.row - unit.row
  if (dc === 0 && dr === 0) return 'confirm'
  if (Math.abs(dc) + Math.abs(dr) === 1) {
    return vectorToFacing(dc, dr, battle.facingPicker.previewFacing)
  }
  return null
}

export function triggerWorldMapFlyIn(
  cam: WorldMap3DCamera,
  stageId: string,
  mapX: number,
  mapY: number,
  aspect = 16 / 9
): void {
  startDioramaFlyIn(cam, stageId, mapX, mapY, aspect)
}

export function computeBattleCameraPanBounds(zoom: number, cols: number, rows: number): readonly [number, number] {
  const zoomBonus = Math.max(0, (1.12 - zoom) * 8.5)
  const boardPanX = Math.max(0, (cols - 8) * TILE_SIZE * 0.42)
  const boardPanZ = Math.max(0, (rows - 6) * TILE_SIZE * 0.42)
  return [
    Math.max(1.8, boardPanX + zoomBonus),
    Math.max(1.6, boardPanZ + zoomBonus)
  ]
}

export function panGodotBattleCamera(scene: GodotSceneState, s: GodotSession, dx: number, dz: number): void {
  cancelActionCamera(scene.actionCam)
  const [maxPanX, maxPanZ] = computeBattleCameraPanBounds(s.cameraZoom, scene.lastBoardCols, scene.lastBoardRows)
  const [worldDx, worldDz] = cameraRelativePanDelta(dx, dz, scene.cameraYawActual)
  scene.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, scene.cameraPanX + worldDx))
  scene.cameraPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, scene.cameraPanZ + worldDz))
  s.cameraPanX = scene.cameraPanX
  s.cameraPanZ = scene.cameraPanZ
}

export function resetGodotBattleCamera(scene: GodotSceneState, s: GodotSession): void {
  cancelActionCamera(scene.actionCam)
  s.cameraYawTarget = scene.cameraYawActual + shortestYawDelta(scene.cameraYawActual, 0)
  s.cameraPitch = DEFAULT_CAMERA_PITCH
  s.cameraZoom = 1.0
  scene.cameraPanX = 0
  scene.cameraPanZ = 0
  s.cameraPanX = 0
  s.cameraPanZ = 0
}

export function snapGodotBattleCameraYaw(scene: GodotSceneState, s: GodotSession, steps: number): number {
  cancelActionCamera(scene.actionCam)
  s.cameraYawTarget = snapYawStep(s.cameraYawTarget, steps)
  return normalizeCameraYaw(s.cameraYawTarget)
}

export function isGodotBattleCameraAnimating(scene: GodotSceneState, s: GodotSession): boolean {
  return (
    Math.abs(s.cameraYawTarget - scene.cameraYawActual) > 1e-3 ||
    Math.abs(s.cameraPitch - scene.cameraPitchActual) > 1e-3 ||
    Math.abs(s.cameraZoom - scene.cameraZoomActual) > 1e-3 ||
    isActionCameraActive(scene.actionCam)
  )
}

function ensureKnownModels(s: GodotSession, scene: GodotSceneState): void {
  if (scene.knownModels.size > 0) return
  const list = s.gameData.models
  if (!list) return
  for (let i = 0; i < list.length; i++) {
    scene.knownModels.add(list[i])
  }
}

function resolveHeroModelName(
  scene: GodotSceneState,
  heroId: HeroClassId,
  stars: number,
  weaponId: string | undefined
): string {
  if (weaponId) {
    const weaponKey = `${heroId}_w_${weaponId}`
    if (scene.knownModels.size === 0 || scene.knownModels.has(weaponKey)) {
      const fam = HERO_EQUIP_FAMILY[heroId]
      if (fam) return weaponKey
    }
  }
  if (stars >= 3) {
    const s3 = `${heroId}_s3`
    if (scene.knownModels.size === 0 || scene.knownModels.has(s3)) return s3
  }
  if (stars === 2) {
    const s2 = `${heroId}_s2`
    if (scene.knownModels.size === 0 || scene.knownModels.has(s2)) return s2
  }
  return heroId
}

function computeUnitScale(unit: BattleUnit): number {
  if (unit.enemyId === 'frostwyrm_rimefang') return 1.78
  if (unit.enemyId === 'unbroken_crown_boss') return unit.bossPhase === 2 ? 1.48 : 1.42
  if (unit.enemyId === 'ignis_titan') return 1.46
  if (unit.enemyId === 'eclipse_archon') return 1.38
  if (
    unit.enemyId === 'dune_sovereign_boss' ||
    unit.enemyId === 'astral_warden_boss' ||
    unit.enemyId === 'lich_vaelen'
  ) {
    return 1.36
  }
  if (unit.isBoss) return 1.32
  if (unit.enemyId === 'frost_golem' || unit.enemyId === 'river_troll') return 1.24
  if (unit.enemyId === 'abyssal_sentinel') return 1.18
  if (unit.enemyId === 'goblin' || unit.enemyId === 'bone_thrall') return 0.90
  if (unit.stars === 4) return 1.18
  if (unit.stars === 3) return 1.12
  if (unit.stars === 2) return 1.05
  return 1.0
}

function nextSceneRand(s: GodotSession): number {
  s.weatherSeed = (Math.imul(s.weatherSeed, 1664525) + 1013904223) >>> 0
  return (s.weatherSeed & 0xffffff) / 0x1000000
}

function styleColorForVfx(style: string): Color {
  if (style === 'fire') return [1.0, 0.48, 0.16, 0.95]
  if (style === 'frost') return [0.46, 0.90, 1.0, 0.95]
  if (style === 'holy' || style === 'gold') return [1.0, 0.88, 0.38, 0.95]
  if (style === 'arcane') return [0.68, 0.46, 1.0, 0.95]
  if (style === 'shadow') return [0.88, 0.30, 0.86, 0.95]
  if (style === 'arrow') return [0.96, 0.86, 0.56, 0.95]
  return [1.0, 0.94, 0.82, 0.92]
}

function spawnRadialBurst(
  s: GodotSession,
  particles: GodotParticlesHandle,
  at: Vec3,
  col: Color,
  count: number,
  speed: number,
  meshName = 'fx_crystal'
): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + nextSceneRand(s) * 0.4
    const up = 1.6 + nextSceneRand(s) * 2.2
    particles.spawn({
      mesh: meshName,
      blend: 'additive',
      alphaFade: true,
      position: [at[0], at[1] + 0.45, at[2]],
      velocity: [Math.cos(a) * speed, up, Math.sin(a) * speed],
      gravity: 5.2,
      spin: 7.5,
      scale: [0.13, 0.17, 0.13],
      endScale: 0.04,
      color: col,
      unlit: 1.0,
      life: 0.48
    })
  }
}

export function consumeBattleVfxEvents(
  s: GodotSession,
  scene: GodotSceneState
): void {
  const queue: VfxEvent[] = s.state.vfx
  if (!queue.length) return
  const battle = s.state.battle
  const speed = battle?.battleSpeed === 2 ? 2 : 1
  const camEnabled = isActionCameraEnabled(s.state.campaign)

  for (const ev of queue) {
    if (ev.kind === 'projectile') {
      scene.particles.arc({
        mesh: ev.style === 'arrow' ? 'fx_arrow' : 'fx_crystal',
        blend: ev.style === 'arrow' ? 'opaque' : 'additive',
        from: [ev.from[0], ev.from[1] + 0.85, ev.from[2]],
        to: [ev.to[0], ev.to[1] + 0.75, ev.to[2]],
        peak: ev.style === 'arrow' ? 1.35 : 1.05,
        scale: ev.style === 'arrow' ? [0.65, 0.65, 0.65] : [0.22, 0.28, 0.22],
        spin: ev.style === 'arrow' ? 0.0 : 6.0,
        color: styleColorForVfx(ev.style),
        unlit: 1.0,
        duration: 0.30
      })
    } else if (ev.kind === 'burst') {
      spawnRadialBurst(s, scene.particles, ev.at, styleColorForVfx(ev.style), 10, 2.1)
    } else if (ev.kind === 'impact') {
      const defender = battle ? getUnitByUid(battle, ev.uid) : undefined
      if (defender) {
        const hitAt: Vec3 = [defender.x, defender.y, defender.z]
        if (ev.crit) {
          scene.localShake = Math.max(scene.localShake, 0.20)
          spawnRadialBurst(s, scene.particles, hitAt, C_STAR2_GOLD, 12, 2.5)
        } else if (ev.blocked) {
          spawnRadialBurst(s, scene.particles, hitAt, [0.58, 0.86, 1.0, 0.92], 8, 1.7)
        }
      }
    } else if (ev.kind === 'camera_cue') {
      if (battle && camEnabled) {
        triggerActionCameraCue(scene.actionCam, ev.cue, ev.at, speed, true)
      }
    } else if (ev.kind === 'skill') {
      spawnRadialBurst(s, scene.particles, ev.at, styleColorForVfx(ev.style), 14, 2.6)
      for (const cellAt of ev.cells) {
        spawnRadialBurst(s, scene.particles, cellAt, styleColorForVfx(ev.style), 6, 1.8)
      }
    } else if (ev.kind === 'tactic') {
      spawnRadialBurst(s, scene.particles, ev.at, styleColorForVfx(ev.style), 12, 2.5)
    } else if (ev.kind === 'special') {
      spawnRadialBurst(s, scene.particles, ev.at, C_SHADOW, 14, 2.6)
      for (const cellAt of ev.cells) {
        spawnRadialBurst(s, scene.particles, cellAt, C_SHADOW, 6, 1.9)
      }
    } else if (ev.kind === 'pincer') {
      spawnRadialBurst(s, scene.particles, ev.targetPos, C_STAR2_GOLD, 12, 2.4)
    } else if (ev.kind === 'displace') {
      spawnRadialBurst(s, scene.particles, ev.to, [0.86, 0.78, 0.64, 0.92], 8, 1.8, 'fx_pebble')
      if (ev.collided && ev.collided !== 'none') {
        scene.localShake = Math.max(scene.localShake, 0.24)
      }
    } else if (ev.kind === 'heal' || ev.kind === 'revive') {
      spawnRadialBurst(s, scene.particles, ev.at, [0.34, 0.96, 0.68, 0.95], ev.kind === 'revive' ? 16 : 10, 1.7)
    } else if (ev.kind === 'shield') {
      spawnRadialBurst(s, scene.particles, ev.at, [0.42, 0.88, 1.0, 0.95], 10, 1.6)
    } else if (ev.kind === 'ko') {
      scene.localShake = Math.max(scene.localShake, ev.isBoss ? 0.32 : 0.16)
      spawnRadialBurst(s, scene.particles, ev.at, ev.isBoss ? C_SHADOW : [1.0, 0.32, 0.38, 0.95], ev.isBoss ? 22 : 12, 2.8)
    } else if (ev.kind === 'levelup') {
      spawnRadialBurst(s, scene.particles, ev.at, [1.0, 0.86, 0.32, 0.98], 14, 2.2)
    } else if (ev.kind === 'cover_shatter') {
      scene.localShake = Math.max(scene.localShake, ev.heavy ? 0.32 : 0.24)
      spawnRadialBurst(s, scene.particles, ev.at, [0.88, 0.72, 0.50, 0.94], 14, 2.4, 'fx_pebble')
    } else if (ev.kind === 'combo') {
      spawnRadialBurst(s, scene.particles, ev.at, [1.0, 0.64, 0.24, 0.98], 14, 2.7)
    }
  }
  queue.length = 0
}

function beginCampPools(scene: GodotSceneState): void {
  scene.campShadowPool.begin_frame()
  scene.campRingAlphaPool.begin_frame()
  scene.campRingAddPool.begin_frame()
  scene.campCrownPool.begin_frame()
}

function endCampPools(scene: GodotSceneState): void {
  scene.campShadowPool.end_frame()
  scene.campRingAlphaPool.end_frame()
  scene.campRingAddPool.end_frame()
  scene.campCrownPool.end_frame()
}

function beginWorldPools(scene: GodotSceneState): void {
  scene.worldPolePool.begin_frame()
  scene.worldFlagPool.begin_frame()
  scene.worldCrownPool.begin_frame()
  scene.worldRingAddPool.begin_frame()
  scene.worldCrystalPool.begin_frame()
  scene.worldGlintPool.begin_frame()
  scene.worldSwordsPool.begin_frame()
  scene.worldMerchantPool.begin_frame()
}

function endWorldPools(scene: GodotSceneState): void {
  scene.worldPolePool.end_frame()
  scene.worldFlagPool.end_frame()
  scene.worldCrownPool.end_frame()
  scene.worldRingAddPool.end_frame()
  scene.worldCrystalPool.end_frame()
  scene.worldGlintPool.end_frame()
  scene.worldSwordsPool.end_frame()
  scene.worldMerchantPool.end_frame()
}

function beginBattlePools(scene: GodotSceneState): void {
  scene.shadowPool.begin_frame()
  scene.tileQuadPool.begin_frame()
  scene.tileFramePool.begin_frame()
  scene.tileFrameAddPool.begin_frame()
  scene.tileDotPool.begin_frame()
  scene.tileCrossPool.begin_frame()
  scene.tileCrossAddPool.begin_frame()
  scene.tileSwordsPool.begin_frame()
  scene.tileCornersPool.begin_frame()
  scene.tilePlusPool.begin_frame()
  scene.tileDiamondPool.begin_frame()
  scene.tileHatchPool.begin_frame()
  scene.tileDangerCornersPool.begin_frame()
  scene.tileDashedPool.begin_frame()
  scene.flankChevronPool.begin_frame()
  scene.facingArrowPool.begin_frame()
  scene.facingPool.begin_frame()
  scene.facingAddPool.begin_frame()
  scene.ringAlphaPool.begin_frame()
  scene.ringAddPool.begin_frame()
  scene.crystalOpaquePool.begin_frame()
  scene.crystalAddPool.begin_frame()
  scene.crownPool.begin_frame()
  scene.spotlightPool.begin_frame()
  scene.grassTuftPool.begin_frame()
  scene.conePool.begin_frame()
  scene.pebbleAlphaPool.begin_frame()
  scene.cursorBracketsPool.begin_frame()
}

function endBattlePools(scene: GodotSceneState): void {
  scene.shadowPool.end_frame()
  scene.tileQuadPool.end_frame()
  scene.tileFramePool.end_frame()
  scene.tileFrameAddPool.end_frame()
  scene.tileDotPool.end_frame()
  scene.tileCrossPool.end_frame()
  scene.tileCrossAddPool.end_frame()
  scene.tileSwordsPool.end_frame()
  scene.tileCornersPool.end_frame()
  scene.tilePlusPool.end_frame()
  scene.tileDiamondPool.end_frame()
  scene.tileHatchPool.end_frame()
  scene.tileDangerCornersPool.end_frame()
  scene.tileDashedPool.end_frame()
  scene.flankChevronPool.end_frame()
  scene.facingArrowPool.end_frame()
  scene.facingPool.end_frame()
  scene.facingAddPool.end_frame()
  scene.ringAlphaPool.end_frame()
  scene.ringAddPool.end_frame()
  scene.crystalOpaquePool.end_frame()
  scene.crystalAddPool.end_frame()
  scene.crownPool.end_frame()
  scene.spotlightPool.end_frame()
  scene.grassTuftPool.end_frame()
  scene.conePool.end_frame()
  scene.pebbleAlphaPool.end_frame()
  scene.cursorBracketsPool.end_frame()
}

function switchSubScene(scene: GodotSceneState, next: 'camp' | 'world' | 'battle', rt: GodotRuntimeBridge): void {
  if (scene.activeSubScene === next) return
  if (scene.activeSubScene === 'camp') {
    beginCampPools(scene)
    endCampPools(scene)
  } else if (scene.activeSubScene === 'world') {
    beginWorldPools(scene)
    endWorldPools(scene)
  } else if (scene.activeSubScene === 'battle') {
    beginBattlePools(scene)
    endBattlePools(scene)
  }
  scene.activeSubScene = next
  rt.set_node_visible(scene.campRoot, next === 'camp')
  rt.set_node_visible(scene.worldRoot, next === 'world')
  rt.set_node_visible(scene.battleRoot, next === 'battle')
}

// =========================================================================
// 1. TITLE & CAMP DIORAMA (1:1 Web diorama-renderer.ts renderCamp)
// =========================================================================

function updateCampScene(
  s: GodotSession,
  scene: GodotSceneState,
  rt: GodotRuntimeBridge,
  dt: number
): void {
  ensureKnownModels(s, scene)
  switchSubScene(scene, 'camp', rt)
  beginCampPools(scene)

  const framing = s.campFraming ?? (
    s.screen === 'camp'
      ? (s.campTab === 'armory' ? 'armory' : 'camp')
      : 'title'
  )
  const isArmory = framing === 'armory'
  const campShiftTarget = framing === 'camp' || isArmory ? 1 : 0
  scene.campShift += (campShiftTarget - scene.campShift) * Math.min(1, dt * 6)

  const flameScale = 0.34 + Math.sin(s.animTime * 10) * 0.045
  const firePulse = Math.max(0, Math.min(1, (flameScale - 0.295) / 0.09))
  const armoryDim = isArmory ? 1 : 0
  const flicker = Math.sin(s.animTime * 9.5) * 0.10 + Math.sin(s.animTime * 16.3) * 0.06

  if (scene.appliedLightingKey !== 'camp') {
    scene.appliedLightingKey = 'camp'
    rt.set_ambient_bed('wind', { gain: 0.03, frequency: 340 })
    rt.set_ambient_bed('hearth', { gain: 0.045, frequency: 250 })
  }

  rt.set_lighting({
    direction: [-0.52, 0.76, 0.46],
    ambient: 0.46,
    color: [1.0, 0.93, 0.80],
    skyColor: [0.64, 0.74, 0.94],
    groundColor: [0.46, 0.38, 0.30],
    rimColor: [1.0, 0.86, 0.56],
    rimStrength: 0.30,
    fogColor: [0.28, 0.36, 0.48],
    fogNear: 22,
    fogFar: 64,
    points: [
      { position: [0, 0.85, 2.0], color: [1.0, 0.64, 0.28], radius: 8.2, intensity: 1.35 + flicker },
      { position: [0, 1.55, -2.55], color: [1.0, 0.88, 0.48], radius: 6.8, intensity: 0.95 },
      { position: [-3.3, 1.5, -1.4], color: [1.0, 0.84, 0.44], radius: 5.5, intensity: 0.78 },
      { position: [3.3, 1.5, -1.4], color: [1.0, 0.84, 0.44], radius: 5.5, intensity: 0.78 }
    ],
    shadows: {
      enabled: true,
      center: [0, 0, 0],
      extent: 10.5,
      strength: 0.40,
      color: [0.18, 0.22, 0.38]
    }
  })

  rt.set_backdrop_shader('camp_backdrop', {
    uCampShift: scene.campShift,
    uFirePulse: firePulse,
    uArmoryDim: armoryDim
  })
  rt.set_post_shader('camp_post', {
    uCampShift: scene.campShift,
    uFirePulse: firePulse,
    uArmoryDim: armoryDim
  })

  // 2 counter-spinning 3D crystalMesh campfire flames + rising embers
  if (scene.campFireCoreNode) {
    rt.set_node_transform(
      scene.campFireCoreNode,
      [0, 0.32, 2.0],
      [flameScale, flameScale * 1.48, flameScale],
      s.animTime * 2.2
    )
  }
  if (scene.campFireTipNode) {
    rt.set_node_transform(
      scene.campFireTipNode,
      [0, 0.42, 2.0],
      [flameScale * 0.58, flameScale * 0.95, flameScale * 0.58],
      -s.animTime * 2.6
    )
  }

  s.fireFlickerTimer += dt
  if (s.fireFlickerTimer >= 0.14) {
    s.fireFlickerTimer = 0
    const a = (s.animTime * 4.7) % (Math.PI * 2)
    scene.particles.spawn({
      mesh: 'fx_crystal',
      blend: 'additive',
      alphaFade: true,
      position: [Math.cos(a) * 0.16, 0.24, 2.0 + Math.sin(a) * 0.16],
      velocity: [Math.cos(a) * 0.32, 1.38, Math.sin(a) * 0.32],
      gravity: -0.2,
      scale: [0.12, 0.16, 0.12],
      endScale: 0.04,
      color: C_FIRE_TIP,
      unlit: 0.98,
      life: 0.62
    })
  }

  // Exact Web shallow V-line squad placement
  const squad: OwnedHeroCard[] = []
  for (const uid of s.state.campaign.squadUids) {
    const hero = getHeroByUid(s.state.campaign, uid)
    if (hero) squad.push(hero)
  }
  const activeHeroUid = s.selectedHeroUid ?? s.state.campaign.selectedCampHeroUid
  const selectedCampHero = activeHeroUid ? getHeroByUid(s.state.campaign, activeHeroUid) : undefined
  const count = squad.length

  interface CampDisplayHero {
    readonly hero: OwnedHeroCard
    readonly x: number
    readonly z: number
    readonly yaw: number
    readonly isSelected: boolean
  }
  const displayed: CampDisplayHero[] = []
  let focusGoalX = 0
  let focusGoalZ = -0.35
  let selectedInSquad = false

  for (let i = 0; i < count; i++) {
    const hero = squad[i]
    const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * 2
    const hx = offset * 2.35
    const hz = -0.35 + Math.abs(offset) * 0.55
    const isSelected = hero.uid === activeHeroUid
    if (isSelected) {
      selectedInSquad = true
      focusGoalX = hx
      focusGoalZ = hz
    }
    const yaw = isSelected && isArmory
      ? Math.sin(s.animTime * 0.65) * 0.42
      : Math.atan2(-hx, 2.2 - hz)
    displayed.push({ hero, x: hx, z: hz, yaw, isSelected })
  }

  if (selectedCampHero && !selectedInSquad && isArmory) {
    const bx = 0
    const bz = 0.78
    focusGoalX = bx
    focusGoalZ = bz
    displayed.push({
      hero: selectedCampHero,
      x: bx,
      z: bz,
      yaw: Math.sin(s.animTime * 0.65) * 0.42,
      isSelected: true
    })
  }

  const w = s.viewportW
  const h = s.viewportH
  const aspect = Math.max(0.32, w / Math.max(1, h))
  scene.armoryFocusW += ((isArmory ? 1 : 0) - scene.armoryFocusW) * Math.min(1, dt * 7)
  scene.armoryFocusX += (focusGoalX - scene.armoryFocusX) * Math.min(1, dt * 8)
  scene.armoryFocusZ += (focusGoalZ - scene.armoryFocusZ) * Math.min(1, dt * 8)

  const orbit = Math.sin(s.animTime * 0.20) * (0.22 * (1 - scene.armoryFocusW * 0.65))
  const baseDist = aspect < 0.85
    ? 6.1 / Math.max(0.45, aspect)
    : (h < 480 ? 9.4 : 8.4) + scene.campShift * 0.6
  const armoryDist = aspect < 0.85 ? 5.2 / Math.max(0.50, aspect) : h < 480 ? 5.4 : 4.9
  const dist = baseDist + (armoryDist - baseDist) * scene.armoryFocusW
  const baseEyeY = (aspect < 0.85 ? 5.2 : 4.3) + scene.campShift * 0.55
  const armoryEyeY = aspect < 0.85 ? 2.85 : 2.45
  const eyeY = baseEyeY + (armoryEyeY - baseEyeY) * scene.armoryFocusW
  const baseTargetY = 0.46 - scene.campShift * (aspect < 0.85 ? 1.85 : h < 480 ? 0.6 : 1.15)
  const armoryTargetY = aspect < 0.85 ? 0.12 : h < 480 ? 0.42 : 0.26
  const targetY = baseTargetY + (armoryTargetY - baseTargetY) * scene.armoryFocusW
  const baseTargetZ = -0.35 + scene.campShift * 0.65
  const targetX = scene.armoryFocusX * scene.armoryFocusW
  const targetZ = baseTargetZ + (scene.armoryFocusZ - baseTargetZ) * scene.armoryFocusW
  const eye: Vec3 = [
    targetX + Math.sin(orbit) * dist,
    eyeY,
    targetZ + Math.cos(orbit) * dist + (1.3 * (1 - scene.armoryFocusW))
  ]
  const target: Vec3 = [targetX, targetY, targetZ]

  scene.lastMatrix = multiply(perspective(FOV_TACTICAL_RAD, aspect, 0.5, 90), view(eye, target))
  rt.set_camera({
    projection: 'perspective',
    fovRad: FOV_TACTICAL_RAD,
    near: 0.5,
    far: 90,
    position: eye,
    target
  })

  const activeUids = new Set<string>()
  for (let i = 0; i < displayed.length; i++) {
    const item = displayed[i]
    const hero = item.hero
    activeUids.add(hero.uid)
    const scale = hero.stars === 4 ? 1.24 : hero.stars === 3 ? 1.16 : hero.stars === 2 ? 1.07 : 1.0
    const weaponId = getEquipmentByUid(s.state.campaign, hero.weaponUid)?.equipId
    const modelName = resolveHeroModelName(scene, hero.heroId, hero.stars, weaponId)
    const bob = Math.sin(s.animTime * 2.2 + i * 1.3) * 0.018

    let entry = scene.campHeroNodes.get(hero.uid)
    if (!entry || entry.modelKey !== modelName) {
      if (entry) rt.free_node(entry.node)
      const spawned = rt.spawn_model(modelName, [item.x, 0.04, item.z], scene.campHeroRoot)
        ?? rt.spawn_model(hero.heroId, [item.x, 0.04, item.z], scene.campHeroRoot)
      if (spawned) {
        entry = {
          node: spawned,
          modelKey: modelName,
          yaw: item.yaw,
          lastCol: 0,
          lastRow: 0,
          lastElev: 0,
          landT: 1,
          landAmp: 0,
          lastFlashKey: 0
        }
        scene.campHeroNodes.set(hero.uid, entry)
      }
    }
    if (entry) {
      rt.set_node_visible(entry.node, true)
      rt.set_node_transform(entry.node, [item.x, 0.04 + bob, item.z], [scale, scale, scale], item.yaw)
    }

    // Ground contact shadow disc
    const shadowR = 0.58 * scale
    scene.campShadowPool.acquire([item.x, 0.046, item.z], [shadowR, 1, shadowR], 0, C_SHADOW_DISC)

    if (item.isSelected && s.screen === 'camp') {
      const ringR = (isArmory ? 0.80 + Math.sin(s.animTime * 4.5) * 0.04 : 0.72) * scale
      scene.campRingAlphaPool.acquire([item.x, 0.065, item.z], [ringR, 1, ringR], s.animTime * 1.0, C_ACTIVE_RING)
      if (isArmory) {
        scene.campRingAddPool.acquire([item.x, 0.075, item.z], [ringR * 1.18, 1, ringR * 1.18], -s.animTime * 1.6, C_STAR3_HALO)
      }
    }
    if (hero.stars >= 2) {
      const crownY = (1.72 + Math.sin(s.animTime * 3.0 + i) * 0.05) * scale
      scene.campCrownPool.acquire([item.x, crownY, item.z], [0.28, 0.22, 0.28], s.animTime, C_STAR2_GOLD)
    }
    if (hero.stars >= 3) {
      scene.campRingAddPool.acquire([item.x, 0.08, item.z], [0.80 * scale, 1, 0.80 * scale], -s.animTime * 1.3, C_STAR3_HALO)
    }
  }

  for (const [uid, entry] of scene.campHeroNodes.entries()) {
    if (!activeUids.has(uid)) {
      rt.set_node_visible(entry.node, false)
    }
  }

  endCampPools(scene)
}

// =========================================================================
// 2. 3D WORLD MAP DIORAMA (1:1 Web diorama-renderer.ts renderWorldMap3D)
// =========================================================================

const AETHER_CRYSTALS: readonly (readonly [number, number])[] = [
  [0.81, 0.28],
  [0.86, 0.18],
  [0.91, 0.24],
  [0.94, 0.32],
  [0.84, 0.33]
]

const MAGMA_SPOTS: readonly (readonly [number, number])[] = [
  [0.60, 0.63],
  [0.71, 0.57],
  [0.65, 0.62],
  [0.85, 0.78]
]

const WATER_GLINT_SPOTS: readonly (readonly [number, number, boolean])[] = [
  [0.27, 0.37, true],
  [0.25, 0.50, true],
  [0.23, 0.68, true],
  [0.08, 0.72, false],
  [0.78, 0.52, false],
  [0.52, 0.88, false]
]

function updateWorldMapScene(
  s: GodotSession,
  scene: GodotSceneState,
  rt: GodotRuntimeBridge,
  dt: number
): void {
  switchSubScene(scene, 'world', rt)
  beginWorldPools(scene)

  if (scene.appliedLightingKey !== 'world') {
    scene.appliedLightingKey = 'world'
    rt.set_backdrop_shader('world_backdrop', {})
    rt.set_post_shader('world_post', {})
    rt.set_lighting({
      direction: [-0.46, 0.82, 0.34],
      ambient: 0.50,
      color: [1.0, 0.95, 0.84],
      skyColor: [0.58, 0.76, 0.96],
      groundColor: [0.36, 0.32, 0.28],
      rimColor: [1.0, 0.86, 0.58],
      rimStrength: 0.26,
      fogColor: [0.08, 0.14, 0.22],
      fogNear: 52,
      fogFar: 185,
      points: [
        { position: [3.8, 2.1, 1.8], color: [1.0, 0.45, 0.16], radius: 7.5, intensity: 1.1 },
        { position: [10.6, 3.6, -4.4], color: [0.46, 0.90, 1.0], radius: 8.0, intensity: 1.05 },
        { position: [5.6, 2.4, -1.8], color: [0.85, 0.38, 1.0], radius: 6.5, intensity: 0.95 }
      ],
      shadows: {
        enabled: true,
        center: [0, 0.4, 0],
        extent: 17.5,
        strength: 0.34,
        color: [0.12, 0.18, 0.32]
      }
    })
    rt.set_ambient_bed('wind', { gain: 0.04, frequency: 410 })
    rt.set_ambient_bed('hearth', { gain: 0.0, frequency: 240 })
  }

  stepDioramaCamera(s.worldMapCam, dt)
  const aspect = Math.max(0.32, s.viewportW / Math.max(1, s.viewportH))
  const camVecs = computeDioramaCameraVectors(s.worldMapCam, aspect)
  scene.lastMatrix = multiply(perspective(camVecs.fov, aspect, 0.5, 240), view(camVecs.eye, camVecs.target))
  rt.set_camera({
    projection: 'perspective',
    fovRad: camVecs.fov,
    near: 0.5,
    far: 240,
    position: camVecs.eye,
    target: camVecs.target
  })

  const t = s.animTime
  const camp = s.state.campaign
  const selectedCh = CHAPTERS[s.worldStageIndex] ?? CHAPTERS[0]
  const recommendedStage = getNextRecommendedStage(camp)
  const selectedEventId = s.selectedWorldEventId ?? null
  let windmillVisible = false

  for (let i = 0; i < CHAPTERS.length && i < scene.landmarks.length; i++) {
    const ch = CHAPTERS[i]
    const lm = scene.landmarks[i]
    if (!lm) continue
    if (getWorldMapStageVisibility(camp, ch) === 'hidden') continue

    const [sx, sy, sz] = lm.position
    const unlocked = !ch.comingSoon && isStageUnlocked(camp, ch.id)
    const cleared = isStageCleared(camp, ch.id)
    const mastery = getStageMasteryRecord(camp, ch.id)
    const isSelected = ch.id === selectedCh.id && !selectedEventId
    const isRecommended = ch.id === recommendedStage.id

    const pinCol = isSelected
      ? C_WM_PIN_SELECTED
      : ch.comingSoon
        ? C_WM_PIN_SOON
        : !unlocked
          ? C_WM_PIN_LOCKED
          : ch.kind === 'boss'
            ? C_WM_PIN_BOSS
            : cleared
              ? C_WM_PIN_CLEARED
              : C_WM_PIN_FRONTIER

    const px = sx + 0.34
    const pz = sz + 0.16
    const poleH = isSelected ? 1.18 : lm.isBoss ? 1.06 : 0.88
    const wave = Math.sin(t * 3.8 + i * 0.85) * 0.30
    scene.worldPolePool.acquire([px, sy + poleH * 0.5, pz], [0.045, poleH, 0.045], 0, C_WM_STAFF)
    scene.worldFlagPool.acquire([px, sy + poleH - 0.14, pz + Math.sin(wave) * 0.05], [1, 1, 1], wave, pinCol)

    if (mastery.stars >= 3) {
      scene.worldCrownPool.acquire(
        [sx, sy + 1.24 + Math.sin(t * 2.8 + i) * 0.08, sz],
        [0.34, 0.26, 0.34],
        t * 1.4 + i,
        C_WM_PIN_SELECTED
      )
    }

    if (isSelected || isRecommended) {
      const pulse = 1 + Math.sin(t * 4.6 + i) * 0.14
      const ringR = (isSelected ? 0.96 : 0.78) * pulse
      scene.worldRingAddPool.acquire(
        [sx, sy + 0.07, sz],
        [ringR, 1, ringR],
        t * (isSelected ? 1.2 : -0.9),
        isSelected ? C_ACTIVE_RING : C_STAR3_HALO
      )
    }

    if (ch.id === 'galewind_windmill' && scene.worldWindmillNode) {
      windmillVisible = true
      rt.set_node_visible(scene.worldWindmillNode, true)
      rt.set_node_transform(
        scene.worldWindmillNode,
        [sx, sy + 0.56, sz + 0.20],
        1.0,
        quaternionFromEuler(0, 0, t * 2.4)
      )
    }
  }
  if (!windmillVisible && scene.worldWindmillNode) {
    rt.set_node_visible(scene.worldWindmillNode, false)
  }

  // Floating Aether Isle crystals
  for (let i = 0; i < AETHER_CRYSTALS.length; i++) {
    const [ax, ay, az] = worldMapNormToDiorama(AETHER_CRYSTALS[i][0], AETHER_CRYSTALS[i][1])
    const bob = Math.sin(t * 2.2 + i * 1.3) * 0.18
    scene.worldCrystalPool.acquire([ax, ay + 1.05 + bob, az], [0.20, 0.44, 0.20], t * 1.1 + i, C_WM_AETHER_CRYSTAL)
  }

  // Emberwaste volcanic magma glow crystals
  for (let i = 0; i < MAGMA_SPOTS.length; i++) {
    const [mx, my, mz] = worldMapNormToDiorama(MAGMA_SPOTS[i][0], MAGMA_SPOTS[i][1])
    const pulse = 0.24 + Math.sin(t * 4.2 + i * 1.7) * 0.07
    scene.worldCrystalPool.acquire([mx, my + 0.22, mz], [pulse, pulse * 1.25, pulse], t * 0.8 + i, C_WM_MAGMA_GLOW)
  }

  // Shimmering river & ocean water glint highlights
  for (let i = 0; i < WATER_GLINT_SPOTS.length; i++) {
    const [gx, gy, isRiver] = WATER_GLINT_SPOTS[i]
    const [wx, wy, wz] = worldMapNormToDiorama(gx, gy)
    const drift = Math.sin(t * 1.8 + i * 2.1) * 0.26
    const sz = 0.30 + Math.sin(t * 3.1 + i) * 0.08
    scene.worldGlintPool.acquire(
      [wx + drift, isRiver ? Math.max(0.18, wy + 0.11) : 0.12, wz],
      [sz * 1.3, 1, sz * 0.42],
      0.2,
      C_WM_WATER_GLINT
    )
  }

  // Dynamic World Map Event markers along cleared roads
  const events = camp.worldEvents ?? []
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    const [ex, ey, ez] = worldMapNormToDiorama(ev.mapX, ev.mapY)
    const baseY = Math.max(0.24, ey)
    const isEvSel = selectedEventId === ev.id
    const bob = Math.sin(t * 3.6 + i * 1.4) * 0.10
    const pulse = (isEvSel ? 0.86 : 0.66) + Math.sin(t * 4.8 + i) * 0.10

    if (ev.kind === 'wandering_merchant') {
      scene.worldMerchantPool.acquire([ex, baseY + bob * 0.3, ez], [1, 1, 1], t * 0.4)
      scene.worldRingAddPool.acquire([ex, baseY + 0.08, ez], [pulse, 1, pulse], t * 1.2, C_ACTIVE_RING)
    } else if (ev.kind === 'goblin_ambush') {
      scene.worldSwordsPool.acquire([ex, baseY + 0.12, ez], [0.95, 1, 0.95], t * 0.6, C_WM_EVENT_AMBUSH)
      scene.worldCrystalPool.acquire([ex, baseY + 0.56 + bob, ez], [0.22, 0.48, 0.22], -t * 2.2, C_WM_EVENT_AMBUSH)
      scene.worldRingAddPool.acquire([ex, baseY + 0.09, ez], [pulse, 1, pulse], -t * 1.6, C_OBJ_ASSASSINATE)
    } else {
      scene.worldCrystalPool.acquire([ex, baseY + 0.42 + bob, ez], [0.24, 0.44, 0.24], t * 2.4, C_WM_EVENT_GAUNTLET)
      scene.worldCrystalPool.acquire([ex, baseY + 0.80 + bob, ez], [0.20, 0.36, 0.20], -t * 2.4, C_WM_PIN_SELECTED)
      scene.worldRingAddPool.acquire([ex, baseY + 0.09, ez], [pulse, 1, pulse], t * 1.8, C_ALTAR_RING)
    }
  }

  endWorldPools(scene)
}

// =========================================================================
// 3. TACTICAL BATTLE SCENE (1:1 Web battle-renderer.ts + unit-vfx.ts)
// =========================================================================

function syncBattleStageAndLighting(
  s: GodotSession,
  scene: GodotSceneState,
  battle: BattleState,
  rt: GodotRuntimeBridge
): void {
  const stageKey = `${battle.stageId}:${battle.biome}:${battle.cols}x${battle.rows}:${battle.endlessWave}`
  if (scene.loadedStageKey !== stageKey) {
    scene.loadedStageKey = stageKey
    if (scene.stageBoardNode) {
      rt.free_node(scene.stageBoardNode)
      scene.stageBoardNode = null
    }
    for (const entry of scene.coverNodes.values()) rt.free_node(entry.node)
    scene.coverNodes.clear()
    for (const n of scene.chestNodes.values()) rt.free_node(n)
    scene.chestNodes.clear()

    scene.stageBoardNode = rt.spawn_model(`stage_${battle.stageId}`, [0, 0, 0], scene.battleRoot)
      ?? rt.spawn_model('stage_border_watch', [0, 0, 0], scene.battleRoot)
    scene.appliedLightingKey = ''
    scene.cameraPanX = 0
    scene.cameraPanZ = 0
    cancelActionCamera(scene.actionCam, true)
  }

  const lightKey = `battle:${battle.stageId}:${battle.biome}:${battle.weather}:${battle.timeOfDay}`
  if (scene.appliedLightingKey !== lightKey) {
    scene.appliedLightingKey = lightKey
    const biomeCfg = s.gameData.biomes?.[battle.biome]
    if (biomeCfg) {
      const shifted = computeWeatherLighting(
        {
          sky: [biomeCfg.sky[0] ?? 0.1, biomeCfg.sky[1] ?? 0.15, biomeCfg.sky[2] ?? 0.25, 1],
          fog: [biomeCfg.fog[0] ?? 0.15, biomeCfg.fog[1] ?? 0.2, biomeCfg.fog[2] ?? 0.3],
          lightDir: biomeCfg.lightDir,
          lightColor: [biomeCfg.lightColor[0] ?? 1, biomeCfg.lightColor[1] ?? 0.96, biomeCfg.lightColor[2] ?? 0.9],
          ambient: biomeCfg.ambient,
          skyBounce: biomeCfg.skyBounce,
          groundBounce: biomeCfg.groundBounce,
          shadowTint: [0.12, 0.14, 0.24]
        },
        battle.weather,
        battle.timeOfDay
      )
      const skyTop: Vec3 = [
        Math.max(0.03, shifted.skyBounce[0] * 0.48),
        Math.max(0.04, shifted.skyBounce[1] * 0.52),
        Math.max(0.08, shifted.skyBounce[2] * 0.62)
      ]
      const wFloat = battle.weather === 'rain' ? 1 : battle.weather === 'blizzard' ? 2 : battle.weather === 'dusk' ? 3 : 0
      const todFloat = battle.timeOfDay === 'dusk' ? 1 : battle.timeOfDay === 'night' ? 2 : 0
      rt.set_backdrop_shader('battle_backdrop', {
        uSkyTop: skyTop,
        uSkyBot: shifted.fog,
        uWeather: wFloat,
        uTimeOfDay: todFloat
      })
      rt.set_post_shader(battle.weather !== 'clear' ? 'battle_post' : null, {
        uWeather: wFloat
      })

      const braziers = s.gameData.stageBraziers?.[battle.stageId] ?? []
      const baseIntensity =
        battle.biome === 'crypt' || battle.biome === 'volcano' || battle.biome === 'throne' || battle.biome === 'expanse'
          ? 1.18
          : battle.biome === 'aether'
            ? 0.96
            : battle.biome === 'dunes'
              ? 0.84
              : 0.72
      const points: Array<Record<string, unknown>> = []
      for (let i = 0; i < Math.min(4, braziers.length); i++) {
        points.push({
          position: braziers[i],
          color: [biomeCfg.propGlow[0] ?? 1, biomeCfg.propGlow[1] ?? 0.8, biomeCfg.propGlow[2] ?? 0.4],
          radius: 7.2,
          intensity: baseIntensity * shifted.pointIntensityMul
        })
      }
      const shadowScale = Math.max(1, Math.max(battle.cols / 8, battle.rows / 6))
      rt.set_lighting({
        direction: shifted.lightDir,
        ambient: shifted.ambient,
        color: shifted.lightColor,
        skyColor: shifted.skyBounce,
        groundColor: shifted.groundBounce,
        rimColor: [biomeCfg.propGlow[0] ?? 1, biomeCfg.propGlow[1] ?? 0.8, biomeCfg.propGlow[2] ?? 0.4],
        rimStrength: shifted.rimStrength,
        fogColor: shifted.fog,
        fogNear: shifted.fogNear,
        fogFar: shifted.fogFar,
        points,
        shadows: {
          enabled: true,
          center: [0, 0, 0],
          extent: 12.5 * shadowScale,
          strength: shifted.shadowStrength,
          color: shifted.shadowTint
        }
      })
    }
    rt.set_ambient_bed('wind', {
      gain: battle.weather === 'blizzard' || battle.weather === 'rain' ? 0.065 : 0.035,
      frequency: battle.weather === 'blizzard' ? 620 : 360
    })
    rt.set_ambient_bed('hearth', { gain: 0.0, frequency: 240 })
  }
}

function stepWeatherParticles(
  s: GodotSession,
  scene: GodotSceneState,
  battle: BattleState,
  dt: number
): void {
  if (battle.weather === 'clear') return
  s.weatherTimer += Math.min(dt, 0.05)
  const spanX = battle.cols * TILE_SIZE * 0.62 + 1.4
  const spanZ = battle.rows * TILE_SIZE * 0.62 + 1.4
  if (battle.weather === 'rain' && s.weatherTimer >= 0.035) {
    s.weatherTimer = 0
    for (let i = 0; i < 4; i++) {
      scene.particles.spawn({
        mesh: 'cylinder',
        blend: 'alpha',
        alphaFade: true,
        position: [(nextSceneRand(s) * 2 - 1) * spanX, 6.2 + nextSceneRand(s) * 2.6, (nextSceneRand(s) * 2 - 1) * spanZ],
        velocity: [-2.1, -12.8, 0.75],
        gravity: 2.2,
        scale: [0.026, 0.56, 0.026],
        endScale: 0.9,
        color: [0.74, 0.90, 1.0, 0.56],
        unlit: 0.85,
        life: 0.52
      })
    }
    scene.particles.spawn({
      mesh: 'fx_ring',
      blend: 'alpha',
      alphaFade: true,
      position: [(nextSceneRand(s) * 2 - 1) * (spanX - 0.8), 0.04, (nextSceneRand(s) * 2 - 1) * (spanZ - 0.8)],
      velocity: [0, 0.02, 0],
      scale: [0.09, 1, 0.09],
      endScale: 3.4,
      color: [0.76, 0.92, 1.0, 0.44],
      unlit: 0.78,
      life: 0.30
    })
  } else if (battle.weather === 'blizzard' && s.weatherTimer >= 0.042) {
    s.weatherTimer = 0
    for (let i = 0; i < 4; i++) {
      const rx = (nextSceneRand(s) * 2 - 1) * spanX + 2.2
      const rz = (nextSceneRand(s) * 2 - 1) * spanZ - 0.8
      const ry = 4.6 + nextSceneRand(s) * 3.4
      const swirl = Math.sin(s.animTime * 2.4 + rx * 0.5) * 0.8
      const sz = 0.065 + nextSceneRand(s) * 0.055
      scene.particles.spawn({
        mesh: 'fx_pebble',
        blend: 'alpha',
        alphaFade: true,
        position: [rx, ry, rz],
        velocity: [-4.2 - nextSceneRand(s) * 1.4, -2.1 - nextSceneRand(s) * 0.8, 1.2 + swirl],
        spin: 4.5,
        scale: [sz, sz, sz],
        endScale: 0.55,
        color: [0.90, 0.97, 1.0, 0.84],
        unlit: 0.9,
        life: 1.45
      })
    }
  } else if (battle.weather === 'dusk' && s.weatherTimer >= 0.095) {
    s.weatherTimer = 0
    const isEmber = nextSceneRand(s) < 0.38
    const driftAngle = s.animTime * 1.3 + nextSceneRand(s) * Math.PI * 2
    scene.particles.spawn({
      mesh: 'fx_crystal',
      blend: 'additive',
      alphaFade: true,
      position: [(nextSceneRand(s) * 2 - 1) * spanX, 0.35 + nextSceneRand(s) * 1.65, (nextSceneRand(s) * 2 - 1) * spanZ],
      velocity: [Math.cos(driftAngle) * 0.42, 0.32 + nextSceneRand(s) * 0.28, Math.sin(driftAngle) * 0.36],
      spin: 2.8,
      scale: isEmber ? [0.048, 0.062, 0.048] : [0.058, 0.058, 0.058],
      endScale: 0.25,
      color: isEmber ? [1.0, 0.54, 0.36, 0.78] : [1.0, 0.80, 0.38, 0.88],
      unlit: 1.0,
      life: 1.9
    })
  }
}

const GRASS_TUFTS: readonly (readonly [number, number, number])[] = [
  [-0.46, -0.42, 0.52],
  [0.44, -0.38, 0.48],
  [-0.44, 0.42, 0.50],
  [0.46, 0.40, 0.54],
  [0.02, -0.48, 0.46]
]

function syncBattleTerrainProps(
  s: GodotSession,
  scene: GodotSceneState,
  battle: BattleState,
  rt: GodotRuntimeBridge,
  dt: number
): void {
  scene.hazardParticleTimer += dt
  const emitHazardSparks = scene.hazardParticleTimer >= 0.16
  if (emitHazardSparks) scene.hazardParticleTimer = 0

  const liveCoverKeys = new Set<string>()
  for (let row = 0; row < battle.rows; row++) {
    const rowCells = battle.cells[row]
    if (!rowCells) continue
    for (let col = 0; col < battle.cols; col++) {
      const cell = rowCells[col]
      if (!cell || cell.terrain === 'void') continue
      const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
      const phase = col * 1.7 + row * 2.3

      const isBarr = isIntactBarricade(cell) || isBarricadeCell(cell)
      const isPill = isCrackedPillarCell(cell)
      const shatteredKind = !isBarr && !isPill ? cell.coverShattered : undefined

      if (isBarr || isPill || shatteredKind) {
        const key = `${col},${row}`
        const kindKey = isBarr
          ? 'prop_barricade'
          : isPill
            ? 'prop_cracked_pillar'
            : shatteredKind === 'pillar'
              ? 'prop_rubble_stone'
              : 'prop_rubble_wood'
        liveCoverKeys.add(key)
        let entry = scene.coverNodes.get(key)
        if (!entry || entry.kindKey !== kindKey) {
          if (entry) rt.free_node(entry.node)
          const spawned = rt.spawn_model(kindKey, [wx, wy, wz], scene.battleRoot)
          if (spawned) {
            entry = { node: spawned, kindKey, lastPulseBucket: -1 }
            scene.coverNodes.set(key, entry)
          }
        }
        if (entry) {
          if (isBarr) {
            const maxHp = cell.barricadeMaxHp ?? BARRICADE_DEFAULT_HP
            const hp = cell.barricadeHp ?? maxHp
            const dmgFrac = Math.max(0, Math.min(1, 1 - hp / Math.max(1, maxHp)))
            const hScale = 1 - dmgFrac * 0.24
            const tilt = dmgFrac * 0.18
            rt.set_node_transform(entry.node, [wx, wy, wz], [1, hScale, 1], [tilt, 0, tilt * 0.5])
          } else if (isPill) {
            const dmgFrac = getCoverDamageRatio(cell)
            const critical = dmgFrac >= 0.5
            const hScale = 1 - dmgFrac * 0.18
            const lean = dmgFrac * 0.12
            rt.set_node_transform(entry.node, [wx, wy, wz], [1, hScale, 1], [lean * 0.6, 0, -lean * 0.8])
            const bucket = critical ? 2 : dmgFrac > 0.01 ? 1 : 0
            if (entry.lastPulseBucket !== bucket) {
              entry.lastPulseBucket = bucket
              if (critical) {
                rt.set_model_tint(entry.node, [1.0, 0.88, 0.82, 1.0], [1.0, 0.42, 0.16], 0.55)
              } else if (bucket === 1) {
                rt.set_model_tint(entry.node, [1.0, 0.95, 0.90, 1.0], [1.0, 0.56, 0.18], 0.22)
              } else {
                rt.set_model_tint(entry.node, [1, 1, 1, 1], null, 0)
              }
            }
          } else {
            rt.set_node_transform(entry.node, [wx, wy, wz], 1.0, 0)
          }
        }
      } else if (cell.terrain === 'lava_geyser') {
        const pulse = 0.5 + 0.5 * Math.sin(s.animTime * 5.2 + phase)
        if (cell.geyserActive) {
          const jetH = 1.05 + Math.sin(s.animTime * 14 + phase) * 0.18
          const jetR = 0.34 + pulse * 0.08
          scene.conePool.acquire([wx, wy + jetH * 0.46, wz], [jetR, jetH, jetR], s.animTime * 2.4, C_FIRE_CORE)
          scene.crystalAddPool.acquire([wx, wy + jetH * 0.62, wz], [jetR * 0.72, jetH * 0.78, jetR * 0.72], -s.animTime * 3.8, C_FIRE_TIP)
          scene.ringAddPool.acquire([wx, wy + 0.06, wz], [0.66 + pulse * 0.08, 1, 0.66 + pulse * 0.08], s.animTime * 2.2, C_GEYSER_RING)
          if (emitHazardSparks) {
            const a = s.animTime * 4.5 + phase
            scene.particles.spawn({
              mesh: 'fx_crystal',
              blend: 'additive',
              alphaFade: true,
              position: [wx + Math.cos(a) * 0.22, wy + 0.35, wz + Math.sin(a) * 0.22],
              velocity: [Math.cos(a) * 0.5, 2.2 + pulse * 0.8, Math.sin(a) * 0.5],
              gravity: 2.2,
              spin: 9,
              scale: [0.11, 0.15, 0.11],
              endScale: 0.05,
              color: C_FIRE_TIP,
              unlit: 1,
              life: 0.58
            })
          }
        } else {
          const glowS = 0.22 + pulse * 0.07
          scene.crystalOpaquePool.acquire([wx, wy + 0.11, wz], [glowS * 1.4, glowS * 0.7, glowS * 1.4], s.animTime * 0.9, C_FIRE_CORE)
          scene.ringAlphaPool.acquire([wx, wy + 0.045, wz], [0.50 + pulse * 0.06, 1, 0.50 + pulse * 0.06], -s.animTime * 0.8, C_GEYSER_WARN)
        }
      } else if (cell.terrain === 'cursed_altar') {
        if (!cell.altarUsed) {
          const hover = 0.74 + Math.sin(s.animTime * 3.6 + phase) * 0.09
          const rPulse = 0.58 + Math.sin(s.animTime * 4.4 + phase) * 0.06
          scene.crystalOpaquePool.acquire([wx, wy + hover, wz - 0.54], [0.22, 0.38, 0.22], s.animTime * 2.1 + phase, C_SHADOW)
          scene.crystalAddPool.acquire([wx, wy + hover, wz - 0.54], [0.32, 0.48, 0.32], -s.animTime * 1.6, C_SHADOW)
          scene.ringAddPool.acquire([wx, wy + 0.06, wz], [rPulse, 1, rPulse], -s.animTime * 1.5, C_ALTAR_RING)
        } else {
          scene.crystalOpaquePool.acquire([wx, wy + 0.34, wz - 0.54], [0.16, 0.22, 0.16], phase, C_CURSE_DIM)
        }
      } else if (cell.terrain === 'ice') {
        const shimmer = 0.5 + 0.5 * Math.sin(s.animTime * 2.8 + phase)
        const glint = 0.14 + shimmer * 0.09
        scene.tileQuadPool.acquire([wx, wy + 0.022, wz], [TILE_SIZE * 0.68, 1, TILE_SIZE * 0.16], 0.78, C_ICE_SHEEN)
        scene.crystalAddPool.acquire([wx - 0.42, wy + 0.05, wz + 0.38], [glint, glint * 0.55, glint], s.animTime * 0.8 + phase, C_FROST)
      } else if (cell.terrain === 'tall_grass') {
        const sway = Math.sin(s.animTime * 2.5 + phase) * 0.14
        for (let i = 0; i < GRASS_TUFTS.length; i++) {
          const [ox, oz, h] = GRASS_TUFTS[i]
          const lean = sway + Math.sin(s.animTime * 3.1 + phase + i) * 0.05
          scene.grassTuftPool.acquire(
            [wx + ox, wy + h * 0.48, wz + oz],
            [1, h, 1],
            quaternionFromEuler(lean, phase + i * 1.2, lean * 0.7),
            i % 2 === 0 ? C_GRASS_BLADE : C_GRASS_TIP
          )
        }
      }
    }
  }

  for (const [key, entry] of scene.coverNodes.entries()) {
    if (!liveCoverKeys.has(key)) {
      rt.free_node(entry.node)
      scene.coverNodes.delete(key)
    }
  }

  // Unclaimed treasure chests + golden rings & hovering crystals
  const liveChests = new Set<string>()
  const chestTiles = battle.objective.chestTiles ?? []
  const objPulse = 1 + Math.sin(s.animTime * 4.8) * 0.065
  for (let i = 0; i < chestTiles.length; i++) {
    const ct = chestTiles[i]
    if (isChestClaimed(battle.objective, ct.col, ct.row)) continue
    const key = `${ct.col},${ct.row}`
    liveChests.add(key)
    const cell = battle.cells[ct.row]?.[ct.col]
    const elev = cell ? cell.elevation : 0
    const [cx, cy, cz] = gridToWorld(ct.col, ct.row, elev, battle.cols, battle.rows)
    const bob = Math.sin(s.animTime * 3.6 + i * 1.4) * 0.04
    let node = scene.chestNodes.get(key)
    if (!node) {
      const spawned = rt.spawn_model('prop_chest', [cx, cy, cz], scene.battleRoot)
      if (spawned) {
        node = spawned
        scene.chestNodes.set(key, spawned)
      }
    }
    if (node) {
      rt.set_node_transform(node, [cx, cy + 0.02 + bob, cz], 1.0, Math.sin(s.animTime * 0.9 + i) * 0.22)
    }
    scene.tileQuadPool.acquire([cx, cy + 0.025, cz], [TILE_SIZE * 0.76, 1, TILE_SIZE * 0.76], 0, C_OBJ_SEIZE_TILE)
    scene.ringAddPool.acquire([cx, cy + 0.042, cz], [0.58 * objPulse, 1, 0.58 * objPulse], s.animTime * 1.8 + i, C_OBJ_SEIZE_GOLD)
    scene.crystalAddPool.acquire([cx, cy + 0.68 + bob * 1.5, cz], [0.14, 0.22, 0.14], s.animTime * 3.2 + i, C_OBJ_CHEST_GOLD)
  }
  for (const [key, node] of scene.chestNodes.entries()) {
    if (!liveChests.has(key)) {
      rt.free_node(node)
      scene.chestNodes.delete(key)
    }
  }
}

function syncBattleOverlaysAndUnits(
  s: GodotSession,
  scene: GodotSceneState,
  battle: BattleState,
  rt: GodotRuntimeBridge,
  dt: number
): void {
  const time = s.animTime
  const isBattleActive = battle.phase === 'deploy' || battle.phase === 'player' || battle.phase === 'enemy'
  const hovCell = s.hoveredCell !== undefined ? s.hoveredCell : (scene.hoveredCell ?? s.cursor)
  const dangerOn = s.dangerZoneVisible !== undefined ? s.dangerZoneVisible : scene.dangerZoneVisible
  const inspectedUid = s.inspectedEnemyUid !== undefined ? s.inspectedEnemyUid : scene.inspectedEnemyUid
  const spotlightUid = s.spotlightUnitUid !== undefined ? s.spotlightUnitUid : scene.spotlightUnitUid

  // 0. Enemy Danger Zone & Inspected/Hovered Enemy Threat Overlays
  let dangerZone: DangerZoneMap | null = null
  let focusedThreat: EnemyThreatMap | null = null
  if (isBattleActive) {
    let focusUid: string | null = null
    if (inspectedUid) {
      const u = getUnitByUid(battle, inspectedUid)
      if (u && u.team === 'enemy' && !isEnemyShrouded(battle, u)) focusUid = u.uid
    }
    if (!focusUid && hovCell && hovCell.row < battle.rows && hovCell.col < battle.cols) {
      const hovUnit = unitAt(battle, hovCell.col, hovCell.row)
      if (hovUnit && hovUnit.team === 'enemy' && !isEnemyShrouded(battle, hovUnit)) focusUid = hovUnit.uid
    }
    if (!focusUid && battle.selectedUnitUid) {
      const selUnit = getUnitByUid(battle, battle.selectedUnitUid)
      if (selUnit && selUnit.team === 'enemy' && !isEnemyShrouded(battle, selUnit)) focusUid = selUnit.uid
    }

    if (dangerOn) {
      dangerZone = computeDangerZone(battle)
      for (const tile of dangerZone.tiles) {
        const cell = battle.cells[tile.row]?.[tile.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
        const wash = tile.threatCount >= 2 ? C_DANGER_TILE_HIGH : C_DANGER_TILE
        scene.tileQuadPool.acquire([wx, wy + 0.014, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, wash)
        scene.tileHatchPool.acquire([wx, wy + 0.018, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_DANGER_HATCH)
        scene.tileDangerCornersPool.acquire([wx, wy + 0.020, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_DANGER_CORNER)
      }
    }

    if (focusUid) {
      focusedThreat = computeEnemyThreat(battle, focusUid)
      for (const tile of focusedThreat.moveTiles) {
        const cell = battle.cells[tile.row]?.[tile.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
        scene.tileQuadPool.acquire([wx, wy + 0.016, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_ENEMY_MOVE_TILE)
        scene.tileDashedPool.acquire([wx, wy + 0.021, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_MOVE_DASH)
      }
      for (const tile of focusedThreat.attackTiles) {
        const cell = battle.cells[tile.row]?.[tile.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
        scene.tileQuadPool.acquire([wx, wy + 0.017, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_REACH_TILE)
        scene.tileHatchPool.acquire([wx, wy + 0.022, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_REACH_HATCH)
      }
      for (const origin of focusedThreat.flankOriginTiles) {
        const cell = battle.cells[origin.row]?.[origin.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(origin.col, origin.row, cell.elevation, battle.cols, battle.rows)
        const yaw = Math.atan2(origin.fromCol - origin.col, origin.fromRow - origin.row)
        scene.flankChevronPool.acquire(
          [wx, wy + 0.036, wz],
          [TILE_SIZE * 0.56, 1, TILE_SIZE * 0.56],
          yaw,
          origin.arc === 'back' ? C_BACKSTAB_WARN : C_FLANK_WARN
        )
      }
    }
  }

  // 0.15 Boss 1-Turn-Ahead Glowing AoE Telegraphs (wash + hatch + border + warning ring + 4 corner runes + spotlight shaft)
  if (isBattleActive && battle.bossTelegraphs.length > 0) {
    const cornerOff = TILE_SIZE * 0.36
    const corners: readonly (readonly [number, number])[] = [
      [-cornerOff, -cornerOff],
      [cornerOff, -cornerOff],
      [-cornerOff, cornerOff],
      [cornerOff, cornerOff]
    ]
    for (const zone of battle.bossTelegraphs) {
      const pal = TELEGRAPH_PALETTE[zone.element]
      const speed = zone.turnsRemaining <= 1 ? 7.6 : 4.4
      const pulse = 0.5 + 0.5 * Math.sin(time * speed)
      const ringScale = 0.58 + 0.14 * pulse
      for (let ci = 0; ci < zone.cells.length; ci++) {
        const tc = zone.cells[ci]
        const cell = battle.cells[tc.row]?.[tc.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(tc.col, tc.row, cell.elevation, battle.cols, battle.rows)
        scene.tileQuadPool.acquire([wx, wy + 0.028, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, pal.wash)
        scene.tileHatchPool.acquire([wx, wy + 0.034, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, pal.hatch)
        scene.tileFrameAddPool.acquire([wx, wy + 0.039, wz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, pal.border)
        scene.ringAddPool.acquire(
          [wx, wy + 0.045, wz],
          [TILE_SIZE * 0.52 * ringScale, 1, TILE_SIZE * 0.52 * ringScale],
          time * (ci % 2 === 0 ? 2.2 : -2.2),
          pal.ring
        )
        for (let k = 0; k < 4; k++) {
          const [ox, oz] = corners[k]
          const lift = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(time * 5.2 + ci * 0.7 + k * 1.4))
          const spireH = 0.22 + 0.18 * pulse
          scene.crystalAddPool.acquire([wx + ox, wy + lift, wz + oz], [0.09, spireH, 0.09], time * 2.0 + k, pal.rune)
        }
        if (ci === 0) {
          const beamW = 0.62 + 0.12 * pulse
          const beamH = zone.phase >= 2 ? 2.6 : 2.0
          scene.spotlightPool.acquire([wx, wy + 0.05, wz], [beamW, beamH, beamW], time * 1.1, pal.beam)
        }
      }
    }
  }

  // 0.25 Fog of War mutator shroud tiles
  if (hasMutator(battle, 'fog_of_war')) {
    for (let row = 0; row < battle.rows; row++) {
      for (let col = 0; col < battle.cols; col++) {
        const cell = battle.cells[row]?.[col]
        if (!cell || cell.terrain === 'void') continue
        if (isTileRevealedInFog(battle, col, row)) continue
        const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
        const drift = Math.sin(time * 1.4 + col * 1.1 + row * 1.7) * 0.04
        scene.tileQuadPool.acquire([wx, wy + 0.042, wz], [TILE_SIZE * 0.98, 1, TILE_SIZE * 0.98], 0, C_FOG_TILE)
        scene.tileQuadPool.acquire([wx + drift, wy + 0.26, wz - drift], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FOG_MIST)
      }
    }
  }

  // 0.5 Pre-Battle Deployment Spawn Zones
  if (battle.phase === 'deploy') {
    const deployPulse = 1 + Math.sin(time * 4.2) * 0.035
    for (const tile of battle.deployTiles) {
      const cell = battle.cells[tile.row]?.[tile.col]
      if (!cell || cell.terrain === 'void') continue
      const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
      const isHov = Boolean(hovCell && hovCell.col === tile.col && hovCell.row === tile.row)
      const occ = unitAt(battle, tile.col, tile.row)
      const isSelHero = Boolean(occ && occ.team === 'ally' && occ.uid === battle.selectedUnitUid)
      scene.tileQuadPool.acquire([wx, wy + 0.024, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, isHov ? C_DEPLOY_TILE_HOVER : C_DEPLOY_TILE)
      scene.tileFramePool.acquire([wx, wy + 0.032, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, isSelHero ? C_DEPLOY_SEL_RING : C_DEPLOY_BORDER)
      if (!occ) {
        scene.tileCornersPool.acquire([wx, wy + 0.035, wz], [TILE_SIZE * 0.84 * deployPulse, 1, TILE_SIZE * 0.84 * deployPulse], 0, C_DEPLOY_BORDER)
        scene.tileDotPool.acquire([wx, wy + 0.036, wz], [TILE_SIZE * 0.72, 1, TILE_SIZE * 0.72], 0, C_DEPLOY_BORDER)
      } else if (isSelHero) {
        const ringPulse = 0.78 + Math.sin(time * 6.5) * 0.06
        scene.ringAddPool.acquire([wx, wy + 0.056, wz], [ringPulse, 1, ringPulse], time * 2.0, C_DEPLOY_SEL_RING)
      }
    }
  }

  // 0.6 3D Mission Objective Markers (Seize Goal Beacon, Defend Relic Ward, Assassinate Target Crown)
  if (isBattleActive) {
    const obj = battle.objective
    const objPulse = 1 + Math.sin(time * 4.8) * 0.065

    if (obj.kind === 'seize' && obj.goalTile) {
      const gCell = battle.cells[obj.goalTile.row]?.[obj.goalTile.col]
      if (gCell && gCell.terrain !== 'void') {
        const [gx, gy, gz] = gridToWorld(obj.goalTile.col, obj.goalTile.row, gCell.elevation, battle.cols, battle.rows)
        scene.tileQuadPool.acquire([gx, gy + 0.026, gz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_OBJ_SEIZE_TILE)
        scene.tileDiamondPool.acquire([gx, gy + 0.038, gz], [TILE_SIZE * 0.90 * objPulse, 1, TILE_SIZE * 0.90 * objPulse], 0, C_OBJ_SEIZE_GOLD)
        scene.ringAddPool.acquire([gx, gy + 0.048, gz], [0.76 * objPulse, 1, 0.76 * objPulse], time * 1.6, C_OBJ_SEIZE_GOLD)
        scene.ringAddPool.acquire([gx, gy + 0.054, gz], [0.54, 1, 0.54], -time * 2.2, C_STAR3_HALO)
        scene.spotlightPool.acquire([gx, gy + 0.05, gz], [0.74, 2.8, 0.74], time * 0.6, C_OBJ_SEIZE_BEAM)
        scene.crownPool.acquire([gx, gy + 1.55 + Math.sin(time * 3.4) * 0.14, gz], [0.42, 0.34, 0.42], time * 1.4, C_OBJ_SEIZE_GOLD)
      }
    }

    if (obj.kind === 'defend' && obj.protectTile) {
      const pCell = battle.cells[obj.protectTile.row]?.[obj.protectTile.col]
      if (pCell && pCell.terrain !== 'void') {
        const [px, py, pz] = gridToWorld(obj.protectTile.col, obj.protectTile.row, pCell.elevation, battle.cols, battle.rows)
        const wardCol = obj.protectBreached ? C_OBJ_DEFEND_BREACH : C_OBJ_DEFEND_CYAN
        scene.tileQuadPool.acquire([px, py + 0.026, pz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_OBJ_DEFEND_TILE)
        scene.tileCornersPool.acquire([px, py + 0.036, pz], [TILE_SIZE * 0.92 * objPulse, 1, TILE_SIZE * 0.92 * objPulse], 0, wardCol)
        scene.ringAddPool.acquire([px, py + 0.048, pz], [0.80 * objPulse, 1, 0.80 * objPulse], time * 1.5, wardCol)
        scene.ringAddPool.acquire([px, py + 0.056, pz], [0.58, 1, 0.58], -time * 2.0, C_OBJ_SEIZE_GOLD)
        scene.spotlightPool.acquire([px, py + 0.05, pz], [0.82, 2.5, 0.82], -time * 0.55, C_OBJ_DEFEND_BEAM)
        for (let i = 0; i < 3; i++) {
          const a = time * 2.1 + (i / 3) * Math.PI * 2
          scene.crystalAddPool.acquire(
            [px + Math.cos(a) * 0.64, py + 0.95 + Math.sin(time * 3.8 + i) * 0.14, pz + Math.sin(a) * 0.64],
            [0.12, 0.20, 0.12],
            a,
            i === 0 ? C_OBJ_SEIZE_GOLD : wardCol
          )
        }
      }
    }

    if (obj.kind === 'assassinate' && obj.targetEnemyUid) {
      const targetUnit = getUnitByUid(battle, obj.targetEnemyUid)
      if (targetUnit && targetUnit.alive) {
        const tScale = targetUnit.isBoss ? 1.38 : 1.06
        const ringR = 0.86 * tScale * objPulse
        scene.ringAddPool.acquire([targetUnit.x, targetUnit.y + 0.054, targetUnit.z], [ringR, 1, ringR], -time * 2.2, C_OBJ_ASSASSINATE)
        scene.tileDiamondPool.acquire([targetUnit.x, targetUnit.y + 0.058, targetUnit.z], [TILE_SIZE * 0.96 * objPulse, 1, TILE_SIZE * 0.96 * objPulse], 0, C_OBJ_ASSASSINATE)
        const crownY = targetUnit.y + (targetUnit.isBoss ? 2.55 : 2.05) + Math.sin(time * 4.5) * 0.10
        scene.crownPool.acquire([targetUnit.x, crownY, targetUnit.z], [0.36 * tScale, 0.30 * tScale, 0.36 * tScale], time * 1.8, C_OBJ_ASSASSINATE)
      }
    }
  }

  // 1. Move Tiles: Quad + Hollow Square Frame + Center Dot
  for (const tile of battle.moveTiles) {
    const cell = battle.cells[tile.row]?.[tile.col]
    if (!cell || cell.terrain === 'void') continue
    const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
    scene.tileQuadPool.acquire([wx, wy + 0.024, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_TILE)
    scene.tileFramePool.acquire([wx, wy + 0.032, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_MOVE_BORDER)
    scene.tileDotPool.acquire([wx, wy + 0.034, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_BORDER)
  }

  const activeUnit = getUnitByUid(battle, battle.activeUnitUid)
  const noUnitsMoving = !battle.units.some(u => u.path.length > 0)

  // 1b. Enemy Zone of Control (ZoC) Perimeter Markings
  if (battle.phase === 'player' && activeUnit && activeUnit.alive && !activeUnit.moved && !battle.facingPicker && noUnitsMoving) {
    const zocTiles = computeZocPerimeterTiles(battle, 'enemy')
    for (const zt of zocTiles) {
      const zCell = battle.cells[zt.row]?.[zt.col]
      if (!zCell || zCell.terrain === 'void') continue
      const [zx, zy, zz] = gridToWorld(zt.col, zt.row, zCell.elevation, battle.cols, battle.rows)
      scene.tileQuadPool.acquire([zx, zy + 0.020, zz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ZOC_PERIMETER)
      scene.tileDangerCornersPool.acquire([zx, zy + 0.028, zz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_ZOC_PERIMETER_MARK)
    }
  }

  const armedSkill = activeUnit && battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0
    ? getHeroSkill(activeUnit, battle.armedSkillIndex)
    : null
  const armedTactic = battle.armedTacticUid
    ? (() => {
        const owned = getTacticByUid(s.state.campaign, battle.armedTacticUid)
        return owned ? TACTIC_BY_ID[owned.tacticId] : null
      })()
    : null
  const isAllyTarget = Boolean(
    (armedSkill && (armedSkill.target === 'ally' || armedSkill.target === 'self')) ||
    (armedTactic && (armedTactic.target === 'ally' || armedTactic.target === 'any'))
  )
  const canReviveArmed = Boolean(armedSkill?.canRevive || armedTactic?.canRevive)
  const bracketPulse = 1 + Math.sin(time * 6.0) * 0.045

  // 2. Direct Target Tiles (+ for Ally/Revive, X + Corners for Attack, subtle Corners for empty range)
  for (const tile of battle.targetTiles) {
    const cell = battle.cells[tile.row]?.[tile.col]
    if (!cell || cell.terrain === 'void') continue
    const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
    const occupant = canReviveArmed ? unitOrDownedAt(battle, tile.col, tile.row) : unitAt(battle, tile.col, tile.row)
    const isDownedRevive = Boolean(canReviveArmed && occupant && occupant.team === 'ally' && isUnitDowned(occupant))
    if (armedSkill) {
      const recommended = isDownedRevive || (isAllyTarget
        ? Boolean(occupant && occupant.team === 'ally')
        : Boolean((occupant && occupant.team === 'enemy') || isIntactBarricade(cell)))
      if (!recommended) {
        scene.tileQuadPool.acquire([wx, wy + 0.028, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FREE_RANGE_TILE)
        scene.tileCornersPool.acquire([wx, wy + 0.036, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FREE_RANGE_MARK)
        continue
      }
    }
    if (isDownedRevive) {
      scene.tileQuadPool.acquire([wx, wy + 0.034, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_REVIVE_TILE)
      scene.tilePlusPool.acquire([wx, wy + 0.044, wz], [TILE_SIZE * 0.88 * bracketPulse, 1, TILE_SIZE * 0.88 * bracketPulse], 0, C_REVIVE_MARK)
      scene.tileCornersPool.acquire([wx, wy + 0.042, wz], [TILE_SIZE * 0.90 * bracketPulse, 1, TILE_SIZE * 0.90 * bracketPulse], 0, C_REVIVE_MARK)
    } else if (isAllyTarget) {
      scene.tileQuadPool.acquire([wx, wy + 0.032, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ALLY_TARGET)
      scene.tilePlusPool.acquire([wx, wy + 0.042, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ALLY_MARK)
      scene.tileCornersPool.acquire([wx, wy + 0.040, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ALLY_MARK)
    } else {
      scene.tileQuadPool.acquire([wx, wy + 0.032, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ATTACK_TILE)
      scene.tileCrossPool.acquire([wx, wy + 0.044, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ATTACK_MARK)
      scene.tileCornersPool.acquire([wx, wy + 0.042, wz], [TILE_SIZE * 0.90 * bracketPulse, 1, TILE_SIZE * 0.90 * bracketPulse], 0, C_ATTACK_MARK)
    }
  }

  // 3. Move+Attack Reachable Targets: Bold Diamond + Corner Brackets + Rotating Ring
  for (const tile of battle.moveAttackTiles) {
    const cell = battle.cells[tile.row]?.[tile.col]
    if (!cell || cell.terrain === 'void') continue
    const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
    scene.tileQuadPool.acquire([wx, wy + 0.030, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, isAllyTarget ? C_ALLY_TARGET : C_MOVE_ATTACK_TILE)
    const markPool = isAllyTarget ? scene.tilePlusPool : scene.tileDiamondPool
    const markCol = isAllyTarget ? C_ALLY_MARK : C_MOVE_ATTACK_MARK
    markPool.acquire([wx, wy + 0.042, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, markCol)
    scene.tileCornersPool.acquire([wx, wy + 0.040, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, markCol)
    const pulse = 0.60 + Math.sin(time * 5.5) * 0.05
    scene.ringAlphaPool.acquire([wx, wy + 0.044, wz], [pulse, 1, pulse], time * 1.4, C_FORECAST_ARC)
  }

  // 4. Flank / Backstab Threat Markers on Exposed Hero Tiles
  if (isBattleActive && (focusedThreat || dangerZone)) {
    const flankWarnings = new Map<string, FlankThreatTile>()
    const addWarning = (ft: FlankThreatTile) => {
      const key = `${ft.col},${ft.row}`
      const prev = flankWarnings.get(key)
      if (!prev || (ft.arc === 'back' && prev.arc !== 'back')) {
        flankWarnings.set(key, ft)
      }
    }
    if (dangerZone) {
      for (const et of dangerZone.enemyThreats) {
        for (const ft of et.flankThreatTiles) addWarning(ft)
      }
    }
    if (focusedThreat) {
      for (const ft of focusedThreat.flankThreatTiles) addWarning(ft)
    }
    const warnPulse = 1 + Math.sin(time * 7.0) * 0.06
    for (const ft of flankWarnings.values()) {
      const cell = battle.cells[ft.row]?.[ft.col]
      if (!cell || cell.terrain === 'void') continue
      const [wx, wy, wz] = gridToWorld(ft.col, ft.row, cell.elevation, battle.cols, battle.rows)
      const warnCol = ft.arc === 'back' ? C_BACKSTAB_WARN : C_FLANK_WARN
      scene.tileDiamondPool.acquire([wx, wy + 0.050, wz], [TILE_SIZE * 0.92 * warnPulse, 1, TILE_SIZE * 0.92 * warnPulse], 0, warnCol)
      const inDx = ft.col - ft.fromCol
      const inDz = ft.row - ft.fromRow
      const dirLen = Math.hypot(inDx, inDz) || 1
      const yaw = Math.atan2(inDx, inDz)
      const ox = wx - (inDx / dirLen) * TILE_SIZE * 0.34
      const oz = wz - (inDz / dirLen) * TILE_SIZE * 0.34
      scene.flankChevronPool.acquire([ox, wy + 0.054, oz], [TILE_SIZE * 0.62 * warnPulse, 1, TILE_SIZE * 0.62 * warnPulse], yaw, warnCol)
    }
  }

  // 5. On-Board 4-Way Wait-to-Face Directional Picker
  let pickerUnitUid: string | null = null
  let pickerPreviewExposure: FacingExposureLevel | null = null
  if (battle.facingPicker && battle.phase === 'player') {
    const pickerUnit = getUnitByUid(battle, battle.facingPicker.unitUid)
    if (pickerUnit && pickerUnit.alive && pickerUnit.path.length === 0) {
      pickerUnitUid = pickerUnit.uid
      const exposures = evaluateAllFacingExposures(battle, pickerUnit.uid)
      pickerPreviewExposure = exposures[battle.facingPicker.previewFacing].level

      const cPulse = 0.80 + Math.sin(time * 6.5) * 0.055
      scene.ringAlphaPool.acquire([pickerUnit.x, pickerUnit.y + 0.052, pickerUnit.z], [cPulse, 1, cPulse], time * 1.6, C_PICKER_CONFIRM)
      scene.ringAddPool.acquire([pickerUnit.x, pickerUnit.y + 0.062, pickerUnit.z], [cPulse * 1.12, 1, cPulse * 1.12], -time * 2.1, C_PICKER_SEL_RING)

      for (const dir of FACING_DIRS) {
        const [ax, ay, az] = facingPickerAnchor(battle, pickerUnit, dir)
        const exp = exposures[dir]
        const isSel = battle.facingPicker.previewFacing === dir
        const dirYaw = facingToYaw(dir)
        const arrowCol = exp.level === 'back'
          ? (isSel ? C_PICKER_BACK : C_PICKER_BACK_DIM)
          : exp.level === 'flank'
            ? (isSel ? C_PICKER_FLANK : C_PICKER_FLANK_DIM)
            : (isSel ? C_PICKER_SAFE : C_PICKER_SAFE_DIM)
        const padScale = isSel ? 0.60 + Math.sin(time * 7.5) * 0.04 : 0.48
        const arrowScale = isSel ? 1.12 + Math.sin(time * 7.5) * 0.06 : 0.86

        scene.ringAlphaPool.acquire([ax, ay - 0.02, az], [padScale, 1, padScale], isSel ? time * 2.2 : 0, isSel ? C_PICKER_SEL_RING : arrowCol)
        if (exp.level === 'back') {
          scene.tileCrossPool.acquire([ax, ay - 0.012, az], [TILE_SIZE * 0.56, 1, TILE_SIZE * 0.56], 0, arrowCol)
        } else if (exp.level === 'flank') {
          scene.tileDiamondPool.acquire([ax, ay - 0.012, az], [TILE_SIZE * 0.62, 1, TILE_SIZE * 0.62], 0, arrowCol)
        }
        scene.facingArrowPool.acquire([ax, ay + 0.01, az], [arrowScale, 1, arrowScale], dirYaw, arrowCol)
        if (isSel) {
          scene.ringAddPool.acquire([ax, ay + 0.02, az], [padScale * 1.18, 1, padScale * 1.18], -time * 2.8, arrowCol)
          scene.crystalAddPool.acquire([ax, ay + 0.42 + Math.sin(time * 6.5) * 0.08, az], [0.11, 0.17, 0.11], time * 3.2, arrowCol)
        }
      }
    }
  }

  // Resolve Combat Forecast automatically from explicit session/scene forecast or cursor/hover cell
  const explicitFc = s.activeForecast !== undefined ? s.activeForecast : scene.activeForecast
  const activeForecast = battle.facingPicker
    ? null
    : explicitFc ?? (
        s.screen === 'battle' && battle.phase === 'player' && hovCell
          ? computeCombatForecast(s.state, hovCell.col, hovCell.row)
          : null
      )

  const previewCell = battle.facingPicker
    ? null
    : activeForecast
      ? { col: activeForecast.targetCol, row: activeForecast.targetRow }
      : hovCell

  if (
    previewCell &&
    (battle.phase === 'player' || battle.phase === 'deploy') &&
    previewCell.row >= 0 &&
    previewCell.row < battle.rows &&
    previewCell.col >= 0 &&
    previewCell.col < battle.cols
  ) {
    const hCell = battle.cells[previewCell.row]?.[previewCell.col]
    if (hCell && hCell.terrain !== 'void') {
      const [hx, hy, hz] = gridToWorld(previewCell.col, previewCell.row, hCell.elevation, battle.cols, battle.rows)
      scene.tileQuadPool.acquire([hx, hy + 0.042, hz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_HOVER_TILE)
      scene.tileFramePool.acquire([hx, hy + 0.054, hz], [TILE_SIZE * 0.94, 1, TILE_SIZE * 0.94], 0, C_HOVER_BORDER)
    }

    const isValidPreviewTarget =
      battle.targetTiles.some(t => t.col === previewCell.col && t.row === previewCell.row) ||
      battle.moveAttackTiles.some(t => t.col === previewCell.col && t.row === previewCell.row)
    if (isValidPreviewTarget && (armedSkill || armedTactic)) {
      const pattern = armedSkill ? armedSkill.pattern : armedTactic ? armedTactic.pattern : 'single'
      const previewCells = pattern === 'cross' || pattern === 'area3' || pattern === 'aura'
        ? getPatternCells(previewCell.col, previewCell.row, pattern, battle.cols, battle.rows)
        : [previewCell]
      const isOffensiveSkill = Boolean(armedSkill && armedSkill.powerMul > 0)
      const isOffensiveTactic = Boolean(armedTactic && armedTactic.damage > 0)
      const coverPreviewMap = new Map<string, boolean>()
      if (activeForecast?.coverHits) {
        for (const ch of activeForecast.coverHits) {
          coverPreviewMap.set(`${ch.col},${ch.row}`, ch.willShatter)
        }
      }
      for (const pc of previewCells) {
        const c = battle.cells[pc.row]?.[pc.col]
        if (!c || c.terrain === 'void') continue
        const [px, py, pz] = gridToWorld(pc.col, pc.row, c.elevation, battle.cols, battle.rows)
        const occ = unitAt(battle, pc.col, pc.row)
        const isFriendlyHit = isOffensiveSkill && Boolean(
          occ && occ.team === 'ally' &&
          !(activeUnit && occ.uid === activeUnit.uid && !(previewCell.col === activeUnit.col && previewCell.row === activeUnit.row))
        )
        const isCoverHit = (isOffensiveSkill || isOffensiveTactic) && isDestructibleCover(c)
        if (isFriendlyHit) {
          scene.tileQuadPool.acquire([px, py + 0.052, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_FRIENDLY_FIRE_TILE)
          scene.tileCrossPool.acquire([px, py + 0.058, pz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_FRIENDLY_FIRE_MARK)
          scene.tileFramePool.acquire([px, py + 0.056, pz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_FRIENDLY_FIRE_MARK)
        } else if (isCoverHit) {
          const willShatter = coverPreviewMap.get(`${pc.col},${pc.row}`) === true
          const pulse = 1 + Math.sin(time * (willShatter ? 8.5 : 5.5)) * 0.06
          const ringCol = willShatter ? C_COVER_SHATTER_RING : C_COVER_HIT_RING
          scene.tileQuadPool.acquire([px, py + 0.048, pz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, willShatter ? C_ATTACK_TILE : C_AOE_PREVIEW)
          scene.tileCornersPool.acquire([px, py + 0.056, pz], [TILE_SIZE * 0.94 * pulse, 1, TILE_SIZE * 0.94 * pulse], 0, ringCol)
          scene.ringAddPool.acquire([px, py + 0.060, pz], [0.74 * pulse, 1, 0.74 * pulse], -time * 2.6, ringCol)
        } else if (pattern === 'cross' || pattern === 'area3' || pattern === 'aura') {
          scene.tileQuadPool.acquire([px, py + 0.046, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_AOE_PREVIEW)
          scene.tileDiamondPool.acquire([px, py + 0.052, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_AOE_MARK)
        }
      }
    }
  }

  // 5b. 3D Tactical Grid Cursor (sculpted 4-corner brackets + additive frame/diamond + bobbing pointer crystal)
  if (s.screen === 'battle' && !battle.facingPicker && (battle.phase === 'player' || battle.phase === 'deploy')) {
    const cCol = Math.max(0, Math.min(battle.cols - 1, s.cursor.col))
    const cRow = Math.max(0, Math.min(battle.rows - 1, s.cursor.row))
    const cCell = battle.cells[cRow]?.[cCol]
    const cElev = cCell && cCell.terrain !== 'void' ? cCell.elevation : 0
    const [cx, cy, cz] = gridToWorld(cCol, cRow, cElev, battle.cols, battle.rows)
    const cursorPulse = 1 + Math.sin(time * 6.4) * 0.055
    const bob = Math.sin(time * 5.2) * 0.07
    const isTargetHit = battle.targetTiles.some(t => t.col === cCol && t.row === cRow) ||
      battle.moveAttackTiles.some(t => t.col === cCol && t.row === cRow)
    const mode = battle.phase === 'deploy'
      ? 'deploy'
      : isTargetHit
        ? (isAllyTarget ? 'ally' : 'attack')
        : 'normal'
    const primaryCol = mode === 'attack'
      ? C_CURSOR_ATTACK
      : mode === 'ally'
        ? C_CURSOR_ALLY
        : mode === 'deploy'
          ? C_CURSOR_DEPLOY
          : C_CURSOR_NORMAL
    const glowCol = mode === 'attack'
      ? C_CURSOR_ATTACK_GLOW
      : mode === 'ally'
        ? C_CURSOR_ALLY_GLOW
        : mode === 'deploy'
          ? C_CURSOR_DEPLOY_GLOW
          : C_CURSOR_NORMAL_GLOW
    const cursorUnit = unitOrDownedAt(battle, cCol, cRow)
    const pointerHeight = cursorUnit ? (cursorUnit.isBoss ? 2.68 : 2.18) : 0.72

    scene.cursorBracketsPool.acquire(
      [cx, cy + 0.055, cz],
      [TILE_SIZE * 0.98 * cursorPulse, 1, TILE_SIZE * 0.98 * cursorPulse],
      0,
      primaryCol
    )
    scene.tileFrameAddPool.acquire([cx, cy + 0.062, cz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, glowCol)
    scene.tileDiamondPool.acquire(
      [cx, cy + 0.068, cz],
      [TILE_SIZE * 0.76 * cursorPulse, 1, TILE_SIZE * 0.76 * cursorPulse],
      0,
      glowCol
    )
    scene.crystalAddPool.acquire([cx, cy + pointerHeight + bob, cz], [0.14, 0.24, 0.14], time * 3.1, primaryCol)
  }

  // 6. Pre-Attack 3D Tactical Forecast: Lock-On Reticle, Approach Breadcrumbs, 8-Bead Parabolic Arc, Pincer & Bond Arcs
  if (activeForecast && battle.phase === 'player' && noUnitsMoving) {
    const fc = activeForecast
    const isHelpful = fc.isRevive || (!fc.isOffensive && fc.targetTeam === 'ally')
    const arcCol = fc.friendlyFire
      ? C_FORECAST_FF_ARC
      : fc.isRevive
        ? C_SPOTLIGHT_GOLD
        : isHelpful
          ? C_FORECAST_ALLY_ARC
          : fc.emptyTileTarget
            ? C_EMPTY_RETICLE
            : C_FORECAST_ARC
    const reticleCol = fc.friendlyFire
      ? C_FRIENDLY_FIRE_TILE
      : fc.isRevive
        ? C_SPOTLIGHT_GOLD
        : isHelpful
          ? C_ALLY_TARGET
          : fc.emptyTileTarget
            ? C_EMPTY_RETICLE
            : C_TARGET_RETICLE
    const tCell = battle.cells[fc.targetRow]?.[fc.targetCol]
    if (tCell) {
      const [tx, ty, tz] = gridToWorld(fc.targetCol, fc.targetRow, tCell.elevation, battle.cols, battle.rows)
      const rPulse = 0.72 + Math.sin(time * 7.5) * 0.08
      scene.ringAddPool.acquire([tx, ty + 0.056, tz], [rPulse, 1, rPulse], -time * 2.4, reticleCol)
      scene.crystalOpaquePool.acquire([tx, ty + 2.05 + Math.sin(time * 6.5) * 0.12, tz], [0.16, 0.26, 0.16], time * 3.4, reticleCol)

      if (fc.requiresMove && fc.path.length > 0) {
        const aCell = battle.cells[fc.approachRow]?.[fc.approachCol]
        if (aCell) {
          const [ax, ay, az] = gridToWorld(fc.approachCol, fc.approachRow, aCell.elevation, battle.cols, battle.rows)
          const landPulse = 0.62 + Math.sin(time * 6.0) * 0.06
          scene.ringAddPool.acquire([ax, ay + 0.052, az], [landPulse, 1, landPulse], time * 1.8, C_APPROACH_RING)
        }
        for (let i = 0; i < fc.path.length; i++) {
          const step = fc.path[i]
          const sc = battle.cells[step.row]?.[step.col]
          if (!sc) continue
          const [sx, sy, sz] = gridToWorld(step.col, step.row, sc.elevation, battle.cols, battle.rows)
          const bob = Math.sin(time * 6.0 - i * 0.9) * 0.05
          scene.crystalAddPool.acquire([sx, sy + 0.24 + bob, sz], [0.12, 0.12, 0.12], time * 2.5 + i, C_APPROACH_RING)
        }
      }

      const fromCell = battle.cells[fc.approachRow]?.[fc.approachCol]
      if (fromCell) {
        const [fx, fy, fz] = gridToWorld(fc.approachCol, fc.approachRow, fromCell.elevation, battle.cols, battle.rows)
        const dx = tx - fx
        const dz = tz - fz
        const dist = Math.hypot(dx, dz)
        if (dist > 0.2) {
          const peak = Math.min(1.85, 0.55 + dist * 0.24)
          const beadCount = 8
          const flow = (time * 1.35) % 1
          for (let i = 0; i < beadCount; i++) {
            const u = (i + flow) / beadCount
            if (u < 0.06 || u > 0.96) continue
            const bx = fx + dx * u
            const bz = fz + dz * u
            const by = (fy + 0.92) + ((ty + 0.85) - (fy + 0.92)) * u + Math.sin(u * Math.PI) * peak
            const sz = 0.09 + Math.sin(u * Math.PI) * 0.06
            scene.crystalAddPool.acquire([bx, by, bz], [sz, sz, sz], time * 4 + i, arcCol)
          }
        }

        // Pincer / Follow-Up 3D visual assist arc
        if (fc.pincerAssisterUid && fc.pincerFromCol !== undefined && fc.pincerFromRow !== undefined) {
          const pCell = battle.cells[fc.pincerFromRow]?.[fc.pincerFromCol]
          if (pCell) {
            const [px, py, pz] = gridToWorld(fc.pincerFromCol, fc.pincerFromRow, pCell.elevation, battle.cols, battle.rows)
            const pPulse = 0.70 + Math.sin(time * 7.2) * 0.07
            scene.ringAddPool.acquire([px, py + 0.056, pz], [pPulse, 1, pPulse], time * 2.6, C_PINCER_GOLD)
            scene.ringAddPool.acquire([px, py + 0.062, pz], [pPulse * 0.74, 1, pPulse * 0.74], -time * 3.4, C_PINCER_CYAN)
            scene.crystalAddPool.acquire([px, py + 1.98 + Math.sin(time * 6.8 + 1.2) * 0.10, pz], [0.14, 0.22, 0.14], -time * 3.6, C_PINCER_GOLD)
            const pdx = tx - px
            const pdz = tz - pz
            const pDist = Math.hypot(pdx, pdz)
            if (pDist > 0.2) {
              const pPeak = Math.min(1.65, 0.62 + pDist * 0.22)
              const pFlow = (time * 1.6) % 1
              for (let i = 0; i < 8; i++) {
                const u = (i + pFlow) / 8
                if (u < 0.06 || u > 0.96) continue
                const bx = px + pdx * u
                const bz = pz + pdz * u
                const by = (py + 0.94) + ((ty + 0.85) - (py + 0.94)) * u + Math.sin(u * Math.PI) * pPeak
                const sz = 0.10 + Math.sin(u * Math.PI) * 0.06
                scene.crystalAddPool.acquire([bx, by, bz], [sz, sz, sz], -time * 4.6 + i, i % 2 === 0 ? C_PINCER_GOLD : C_PINCER_CYAN)
              }
            }
          }
        }

        // Bonded Tactic 3D tether arc
        if (fc.bondCombo) {
          const bc = fc.bondCombo
          const bCell = battle.cells[bc.partnerRow]?.[bc.partnerCol]
          if (bCell) {
            const [bx0, by0, bz0] = gridToWorld(bc.partnerCol, bc.partnerRow, bCell.elevation, battle.cols, battle.rows)
            const bPulse = 0.72 + Math.sin(time * 6.8 + 0.8) * 0.07
            const bondRose: Color = [1.0, 0.48, 0.76, 1.0]
            scene.ringAddPool.acquire([bx0, by0 + 0.058, bz0], [bPulse, 1, bPulse], time * 2.4, bondRose)
            scene.ringAddPool.acquire([bx0, by0 + 0.064, bz0], [bPulse * 0.76, 1, bPulse * 0.76], -time * 3.1, C_PINCER_GOLD)
            const destX = fc.isOffensive ? tx : fx
            const destY = fc.isOffensive ? ty : fy
            const destZ = fc.isOffensive ? tz : fz
            const bdx = destX - bx0
            const bdz = destZ - bz0
            const bDist = Math.hypot(bdx, bdz)
            if (bDist > 0.2) {
              const bPeak = Math.min(1.7, 0.65 + bDist * 0.20)
              const bFlow = (time * 1.55) % 1
              for (let i = 0; i < 8; i++) {
                const u = (i + bFlow) / 8
                if (u < 0.06 || u > 0.96) continue
                const px = bx0 + bdx * u
                const pz = bz0 + bdz * u
                const py = (by0 + 0.96) + ((destY + 0.88) - (by0 + 0.96)) * u + Math.sin(u * Math.PI) * bPeak
                const sz = 0.10 + Math.sin(u * Math.PI) * 0.06
                scene.crystalAddPool.acquire([px, py, pz], [sz, sz, sz], time * 4.2 + i, i % 2 === 0 ? bondRose : C_PINCER_GOLD)
              }
            }
          }
        }
      }
    }
  }

  // 7. Move-Path Breadcrumbs, Opportunity Attack Crossed-Swords & Forced-Displacement Trail
  if (battle.phase === 'player' && activeUnit && activeUnit.alive && !battle.facingPicker && noUnitsMoving) {
    let candidatePath: readonly GridCoord[] = []
    let drawMoveBreadcrumbs = false
    let oaPreview = activeForecast?.opportunityAttacks ?? null

    if (activeForecast && activeForecast.requiresMove && activeForecast.path.length > 0) {
      candidatePath = activeForecast.path
      if (!oaPreview) oaPreview = previewPathOpportunityAttacks(battle, activeUnit, candidatePath)
    } else if (
      !activeForecast &&
      !activeUnit.moved &&
      hovCell &&
      battle.moveTiles.some(t => t.col === hovCell.col && t.row === hovCell.row)
    ) {
      candidatePath = findGridPath(battle, activeUnit, hovCell.col, hovCell.row)
      drawMoveBreadcrumbs = candidatePath.length > 0
      if (candidatePath.length > 0) oaPreview = previewPathOpportunityAttacks(battle, activeUnit, candidatePath)
    }

    const provokedStepSet = new Set<number>()
    if (oaPreview) {
      for (const tr of oaPreview.triggers) provokedStepSet.add(tr.stepIndex)
    }

    if (drawMoveBreadcrumbs && candidatePath.length > 0) {
      const dest = candidatePath[candidatePath.length - 1]
      const destCell = battle.cells[dest.row]?.[dest.col]
      if (destCell && destCell.terrain !== 'void') {
        const [dx, dy, dz] = gridToWorld(dest.col, dest.row, destCell.elevation, battle.cols, battle.rows)
        const ringPulse = 0.58 + Math.sin(time * 6.0) * 0.05
        scene.ringAddPool.acquire(
          [dx, dy + 0.052, dz],
          [ringPulse, 1, ringPulse],
          time * 1.8,
          provokedStepSet.size > 0 ? C_OA_WARN_MARK : C_APPROACH_RING
        )
      }
      for (let i = 0; i < candidatePath.length; i++) {
        const step = candidatePath[i]
        const sc = battle.cells[step.row]?.[step.col]
        if (!sc || sc.terrain === 'void') continue
        const [sx, sy, sz] = gridToWorld(step.col, step.row, sc.elevation, battle.cols, battle.rows)
        const bob = Math.sin(time * 6.2 - i * 0.85) * 0.05
        const provoked = provokedStepSet.has(i)
        const stepSz = provoked ? 0.16 : 0.11
        scene.crystalAddPool.acquire(
          [sx, sy + 0.24 + bob, sz],
          [stepSz, stepSz, stepSz],
          time * 2.8 + i,
          provoked ? C_OA_ARC : C_MOVE_PATH_STEP
        )
      }
    }

    if (oaPreview && oaPreview.triggers.length > 0) {
      const oaPulse = 1 + Math.sin(time * 8.5) * 0.075
      const oaFlow = (time * 1.65) % 1
      for (const trig of oaPreview.triggers) {
        const fromCell = battle.cells[trig.fromRow]?.[trig.fromCol]
        const attCell = battle.cells[trig.attackerRow]?.[trig.attackerCol]
        if (!fromCell || fromCell.terrain === 'void') continue
        const [px, py, pz] = gridToWorld(trig.fromCol, trig.fromRow, fromCell.elevation, battle.cols, battle.rows)
        scene.tileQuadPool.acquire([px, py + 0.050, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_OA_WARN_TILE)
        scene.tileSwordsPool.acquire([px, py + 0.058, pz], [TILE_SIZE * 0.84 * oaPulse, 1, TILE_SIZE * 0.84 * oaPulse], 0, C_OA_WARN_MARK)
        scene.ringAddPool.acquire([px, py + 0.055, pz], [0.66 * oaPulse, 1, 0.66 * oaPulse], -time * 2.6, C_OA_ARC)

        if (attCell && attCell.terrain !== 'void') {
          const [ax, ay, az] = gridToWorld(trig.attackerCol, trig.attackerRow, attCell.elevation, battle.cols, battle.rows)
          scene.ringAddPool.acquire([ax, ay + 0.056, az], [0.74 * oaPulse, 1, 0.74 * oaPulse], time * 2.8, C_OA_SENTINEL_RING)
          const adx = px - ax
          const adz = pz - az
          for (let b = 0; b < 6; b++) {
            const u = (b + oaFlow) / 6
            if (u < 0.08 || u > 0.94) continue
            const bx = ax + adx * u
            const bz = az + adz * u
            const by = (ay + 0.82) + ((py + 0.56) - (ay + 0.82)) * u + Math.sin(u * Math.PI) * 0.68
            const bsz = 0.085 + Math.sin(u * Math.PI) * 0.055
            scene.crystalAddPool.acquire([bx, by, bz], [bsz, bsz, bsz], time * 4.5 + b, C_OA_ARC)
          }
        }
      }
    }

    if (activeForecast?.displacementPreview) {
      const dp = activeForecast.displacementPreview
      const dFromCell = battle.cells[dp.fromRow]?.[dp.fromCol]
      const dToCell = battle.cells[dp.toRow]?.[dp.toCol]
      if (dFromCell && dToCell) {
        const [dsx, dsy, dsz] = gridToWorld(dp.fromCol, dp.fromRow, dFromCell.elevation, battle.cols, battle.rows)
        const [dex, dey, dez] = gridToWorld(dp.toCol, dp.toRow, dToCell.elevation, battle.cols, battle.rows)
        const hasCombo = dp.collisionDmg > 0 || dp.fallDmg > 0 || dp.hazardKind === 'lava_geyser' || dp.hazardKind === 'cursed_altar'
        const dispCol = dp.kind === 'swap' ? C_DISPLACE_SWAP : hasCombo ? C_DISPLACE_HAZARD : C_DISPLACE_PUSH
        const ddx = dex - dsx
        const ddz = dez - dsz
        const dDist = Math.hypot(ddx, ddz)
        if (dp.moved && dDist > 0.15) {
          const slideYaw = Math.atan2(ddx, ddz)
          const stepBeads = Math.max(4, Math.min(10, Math.round(dDist * 3)))
          const flow = (time * 1.9) % 1
          const arcPeak = dp.kind === 'swap' ? 0.78 : dp.fallDrop >= 2 ? 0.42 : 0.18
          for (let i = 0; i < stepBeads; i++) {
            const u = (i + flow) / stepBeads
            if (u < 0.08 || u > 0.96) continue
            const bx = dsx + ddx * u
            const bz = dsz + ddz * u
            const by = (dsy + 0.24) + ((dey + 0.24) - (dsy + 0.24)) * u + Math.sin(u * Math.PI) * arcPeak
            scene.facingAddPool.acquire([bx, by, bz], [0.58, 1, 0.58], slideYaw, dispCol)
          }
          const landR = 0.66 + Math.sin(time * 7.0) * 0.07
          scene.ringAddPool.acquire([dex, dey + 0.062, dez], [landR, 1, landR], time * 2.2, dispCol)
          scene.facingAddPool.acquire([dex, dey + 0.068, dez], [0.95, 1, 0.95], slideYaw, dispCol)
          if (dp.kind === 'swap') {
            scene.ringAddPool.acquire([dsx, dsy + 0.064, dsz], [landR * 0.92, 1, landR * 0.92], -time * 2.2, C_DISPLACE_SWAP)
          }
        }
        if (dp.collidedWith !== 'none' && dp.collidedCell) {
          const cCell = battle.cells[dp.collidedCell.row]?.[dp.collidedCell.col]
          if (cCell) {
            const cElev = cCell.terrain === 'void' ? dToCell.elevation : cCell.elevation
            const [cx, cy, cz] = gridToWorld(dp.collidedCell.col, dp.collidedCell.row, cElev, battle.cols, battle.rows)
            const warnPulse = 0.72 + Math.sin(time * 9.0) * 0.09
            scene.ringAddPool.acquire([cx, cy + 0.07, cz], [warnPulse, 1, warnPulse], -time * 3.0, C_DISPLACE_HAZARD)
            scene.tileCrossAddPool.acquire([cx, cy + 0.074, cz], [TILE_SIZE * 0.76, 1, TILE_SIZE * 0.76], 0, C_DISPLACE_HAZARD)
          }
        }
      }
    }
  }

  // Spiral turn motes around active unit
  if (activeUnit && activeUnit.alive && activeUnit.path.length === 0 && (battle.phase === 'player' || battle.phase === 'enemy')) {
    scene.moteTimer += dt
    while (scene.moteTimer >= 0.12) {
      scene.moteTimer -= 0.12
      const a = time * 5.3
      scene.particles.spawn({
        mesh: 'fx_crystal',
        blend: 'additive',
        alphaFade: true,
        position: [activeUnit.x + Math.cos(a) * 0.48, activeUnit.y + 0.10, activeUnit.z + Math.sin(a) * 0.48],
        velocity: [-Math.sin(a) * 0.35, 0.90, Math.cos(a) * 0.35],
        spin: 6,
        scale: [0.06, 0.09, 0.06],
        endScale: 0.02,
        color: activeUnit.team === 'ally' ? C_ALLY_MOTE : C_ENEMY_MOTE,
        unlit: 1.0,
        life: 0.95
      })
    }
  }

  // 8. Units, Ground Contact Shadows, Rings, Facing Chevrons, Boss Auras & Status Effects
  const seenUids = new Set<string>()
  for (let i = 0; i < battle.units.length; i++) {
    const u: BattleUnit = battle.units[i]
    const downed = isUnitDowned(u)
    if (!u.alive && !downed) continue
    seenUids.add(u.uid)

    const modelKey = u.team === 'ally' && u.heroId
      ? resolveHeroModelName(scene, u.heroId, u.stars, u.weaponId)
      : (u.enemyId ?? 'goblin')

    let entry = scene.battleUnitNodes.get(u.uid)
    if (!entry || entry.modelKey !== modelKey) {
      if (entry) rt.free_node(entry.node)
      const fallbackId = u.heroId ?? u.enemyId ?? 'goblin'
      const spawned = rt.spawn_model(modelKey, [u.x, u.y, u.z], scene.battleRoot)
        ?? rt.spawn_model(fallbackId, [u.x, u.y, u.z], scene.battleRoot)
      if (spawned) {
        entry = {
          node: spawned,
          modelKey,
          yaw: u.yaw,
          lastCol: u.col,
          lastRow: u.row,
          lastElev: u.y,
          landT: 1,
          landAmp: 0,
          lastFlashKey: -1
        }
        scene.battleUnitNodes.set(u.uid, entry)
      }
    }
    if (!entry) continue
    rt.set_node_visible(entry.node, true)

    const fpSize = getUnitFootprintSize(u)
    const scale = computeUnitScale(u)
    const shrouded = isEnemyShrouded(battle, u)

    // Smooth yaw turn + elevation leap arc + landing squash
    entry.yaw += normalizeCameraYaw(u.yaw - entry.yaw) * Math.min(1, dt * 14)
    let extraY = 0
    if (u.path.length > 0) {
      const next = u.path[0]
      const e0 = battle.cells[u.row]?.[u.col]?.elevation ?? u.y
      const e1 = battle.cells[next.row]?.[next.col]?.elevation ?? u.y
      const de = Math.abs(e1 - e0)
      if (de > 0.1) {
        extraY = Math.sin(Math.min(1, u.moveProgress) * Math.PI) * (0.22 + de * 0.45)
      } else {
        extraY = Math.abs(Math.sin(time * 14.0 + i)) * 0.12
      }
    } else if (!downed) {
      extraY = Math.sin(time * 2.6 + i * 1.1) * 0.018
    }

    if (u.col !== entry.lastCol || u.row !== entry.lastRow) {
      const elev = battle.cells[u.row]?.[u.col]?.elevation ?? u.y
      entry.landT = 0
      entry.landAmp = Math.abs(elev - entry.lastElev) > 0.1 ? 0.16 : 0.07
      entry.lastCol = u.col
      entry.lastRow = u.row
      entry.lastElev = elev
    }
    entry.landT += dt
    const squash = entry.landT < 0.2 ? Math.sin((entry.landT / 0.2) * Math.PI) * entry.landAmp : 0
    const hoverY = u.enemyId === 'ice_wraith'
      ? 0.14 + Math.sin(time * 3.4 + i) * 0.08
      : u.enemyId === 'lich_vaelen'
        ? 0.09 + Math.sin(time * 2.6 + i) * 0.05
        : 0

    const px = u.x + u.lungeX
    const pz = u.z + u.lungeZ
    const py = u.y + extraY + hoverY
    const rot = downed ? [1.25, entry.yaw, 0.15] : entry.yaw
    rt.set_node_transform(
      entry.node,
      [px, py + 0.02, pz],
      [scale * (1 + squash * 0.6), scale * (1 - squash), scale * (1 + squash * 0.6)],
      rot
    )

    // Material tint (hit flash, Fog shroud, KO downed, acted dim, or crisp full color)
    const flashing = u.hitFlash > 0.02
    const actedDim = u.team === 'ally' && u.moved && u.acted && battle.phase === 'player' && battle.activeUnitUid !== u.uid
    const flashKey = flashing ? 4 : shrouded ? 3 : downed ? 2 : actedDim ? 1 : 0
    if (entry.lastFlashKey !== flashKey) {
      entry.lastFlashKey = flashKey
      if (flashing) {
        rt.set_model_tint(entry.node, [1.0, 1.0, 1.0, 1.0], [1.0, 0.92, 0.85], 1.4)
      } else if (shrouded) {
        rt.set_model_tint(entry.node, [0.22, 0.28, 0.46, 0.42], null, 0)
      } else if (downed) {
        rt.set_model_tint(entry.node, [0.68, 0.58, 0.56, 0.76], null, 0)
      } else if (actedDim) {
        rt.set_model_tint(entry.node, [0.76, 0.80, 0.88, 1.0], null, 0)
      } else {
        rt.set_model_tint(entry.node, [1.0, 1.0, 1.0, 1.0], null, 0)
      }
    }

    // Ground contact shadow disc
    const shadowR = (fpSize === 2 ? 1.55 : 0.58 * scale) * (1 - Math.min(0.35, extraY * 0.5))
    scene.shadowPool.acquire([px, u.y + 0.022, pz], [shadowR, 1, shadowR], 0, shrouded ? C_SHADOW_DISC_DIM : C_SHADOW_DISC)

    // Downed KO countdown halo + floating crystal
    if (downed) {
      const cd = Math.max(1, Math.min(3, u.koCountdown))
      const koCol = cd === 1 ? C_KO_1 : cd === 2 ? C_KO_2 : C_KO_3
      const pulseSpeed = cd === 1 ? 8.5 : cd === 2 ? 6.0 : 4.2
      const pulseR = (0.72 + Math.sin(time * pulseSpeed) * 0.075) * scale
      const haloY = u.y + 0.055
      scene.ringAddPool.acquire([u.x, haloY, u.z], [pulseR, 1, pulseR], time * (cd === 1 ? 2.6 : 1.5), koCol)
      scene.ringAddPool.acquire([u.x, haloY + 0.02, u.z], [pulseR * 0.68, 1, pulseR * 0.68], -time * 2.1, C_HOLY)
      const crystalY = u.y + 1.18 * scale + Math.sin(time * pulseSpeed * 0.8) * 0.09
      scene.crystalAddPool.acquire([u.x, crystalY, u.z], [0.16 * scale, 0.28 * scale, 0.16 * scale], time * 3.0, koCol)
      for (let k = 0; k < cd; k++) {
        const a = time * 2.2 + (k / cd) * Math.PI * 2
        scene.crystalAddPool.acquire(
          [u.x + Math.cos(a) * 0.44 * scale, crystalY - 0.16, u.z + Math.sin(a) * 0.44 * scale],
          [0.08 * scale, 0.12 * scale, 0.08 * scale],
          -time * 3.6 + k,
          koCol
        )
      }
      continue
    }

    if (shrouded) {
      const fogPulse = (0.68 + Math.sin(time * 2.2 + u.col + u.row) * 0.08) * scale
      scene.ringAlphaPool.acquire([px, u.y + 0.05, pz], [fogPulse, 1, fogPulse], time * 0.4, C_FOG_MIST)
      continue
    }

    const isActive = u.uid === battle.activeUnitUid
    const isSelected = u.uid === battle.selectedUnitUid
    const ringColor = isActive ? C_ACTIVE_RING : isSelected ? C_SELECT_RING : u.team === 'ally' ? C_ALLY_RING : C_ENEMY_RING
    const ringScale = (isActive ? 0.68 + Math.sin(time * 6) * 0.045 : 0.54) * scale

    // Colorblind-safe unit rings: hollow ring on Allies, bold Diamond on Enemies, 4 footprint diamonds on 2x2 Bosses
    if (fpSize === 2) {
      const fpCells = getUnitFootprintCells(u)
      for (const fc of fpCells) {
        const fCell = battle.cells[fc.row]?.[fc.col]
        if (!fCell) continue
        const [fxw, fyw, fzw] = gridToWorld(fc.col, fc.row, fCell.elevation, battle.cols, battle.rows)
        scene.tileDiamondPool.acquire([fxw, fyw + 0.040, fzw], [TILE_SIZE * 0.72, 1, TILE_SIZE * 0.72], 0, ringColor)
      }
      scene.ringAddPool.acquire([px, u.y + 0.046, pz], [TILE_SIZE * 0.98, 1, TILE_SIZE * 0.98], time * 0.5, ringColor)
    } else if (u.team === 'enemy') {
      scene.tileDiamondPool.acquire([px, u.y + 0.040, pz], [ringScale * 2.5, 1, ringScale * 2.5], 0, ringColor)
    } else {
      scene.ringAlphaPool.acquire([px, u.y + 0.038, pz], [ringScale, 1, ringScale], time * (isActive ? 1.1 : 0), ringColor)
    }

    // Directional facing chevron on ALL living unshrouded units
    const unitPickerExp = u.uid === pickerUnitUid ? pickerPreviewExposure : null
    const facingCol = unitPickerExp === 'back'
      ? C_PICKER_BACK
      : unitPickerExp === 'flank'
        ? C_PICKER_FLANK
        : unitPickerExp === 'safe'
          ? C_PICKER_SAFE
          : isActive
            ? C_ACTIVE_RING
            : u.team === 'ally'
              ? C_FACING_ALLY
              : C_FACING_ENEMY
    const chevronS = (unitPickerExp ? 1.28 + Math.sin(time * 7.0) * 0.08 : isActive ? 1.16 : 0.96) * scale
    scene.facingPool.acquire([px, u.y + 0.046, pz], [chevronS, 1, chevronS], facingToYaw(u.facing), facingCol)

    // Star-tier crowns/halos & shield barrier
    if (u.team === 'ally' && u.stars >= 2) {
      const crownY = py + (1.72 + Math.sin(time * 3.4) * 0.05) * scale
      scene.crownPool.acquire([px, crownY, pz], [0.28, 0.22, 0.28], time * 1.1, C_STAR2_GOLD)
    }
    if (u.team === 'ally' && u.stars >= 3) {
      scene.ringAddPool.acquire([px, u.y + 0.056, pz], [0.76 * scale, 1, 0.76 * scale], -time * 1.4, C_STAR3_HALO)
    }
    if (u.shield > 0) {
      scene.ringAddPool.acquire([px, py + 0.56 * scale, pz], [0.58 * scale, 1, 0.58 * scale], time * 1.8, C_SHIELD)
    }

    // Turn-order hover spotlight beacon shaft
    if (spotlightUid && u.uid === spotlightUid) {
      const spotCol = u.team === 'ally' ? C_SPOTLIGHT_ALLY : C_SPOTLIGHT_ENEMY
      const beamCol = u.team === 'ally' ? C_SPOTLIGHT_ALLY_BEAM : C_SPOTLIGHT_ENEMY_BEAM
      const pulse = 1 + Math.sin(time * 7.2) * 0.08
      const beamH = (u.isBoss ? 4.2 : 3.4) * scale
      const beamW = (u.isBoss ? 1.15 : 0.92) * scale * (1 + Math.sin(time * 5.0) * 0.05)
      scene.ringAddPool.acquire([px, u.y + 0.062, pz], [0.88 * scale * pulse, 1, 0.88 * scale * pulse], time * 2.2, spotCol)
      scene.ringAddPool.acquire([px, u.y + 0.068, pz], [0.64 * scale, 1, 0.64 * scale], -time * 2.8, C_SPOTLIGHT_GOLD)
      scene.spotlightPool.acquire([px, u.y + 0.05, pz], [beamW, beamH, beamW], time * 0.65, beamCol)
      const haloY = py + (u.isBoss ? 2.55 : 2.12) * scale + Math.sin(time * 6.0) * 0.08
      scene.ringAddPool.acquire([px, haloY, pz], [0.54 * scale * pulse, 1, 0.54 * scale * pulse], -time * 2.6, C_SPOTLIGHT_GOLD)
      scene.crystalAddPool.acquire([px, haloY + 0.24, pz], [0.14 * scale, 0.24 * scale, 0.14 * scale], time * 3.8, spotCol)
    }

    // Status Auras (Burn, Slow, Empower, Taunt, Haste, Poison, Stun)
    if (u.burnTurns > 0) {
      for (let k = 0; k < 3; k++) {
        const a = time * 2.2 + (k / 3) * Math.PI * 2
        const fl = 0.16 + Math.sin(time * 26 + k * 2.3) * 0.04
        scene.crystalAddPool.acquire([px + Math.cos(a) * 0.24 * scale, u.y + 0.16, pz + Math.sin(a) * 0.24 * scale], [fl, fl * 1.9, fl], a, C_FIRE_CORE)
      }
    }
    if (u.slowTurns > 0) {
      for (let k = 0; k < 2; k++) {
        const h = 0.22 + k * 0.32 + Math.sin(time * 2.4 + k * 1.7) * 0.05
        const r = (0.44 - k * 0.06) * scale
        scene.ringAddPool.acquire([px, u.y + h * scale, pz], [r, 1, r], time * (k ? -1.4 : 1.1), [0.52, 0.91, 1.0, 0.72])
      }
    }
    if (u.empowerTurns > 0) {
      const r = (0.62 + Math.sin(time * 5) * 0.05) * scale
      const h = (time * 0.9) % 1
      scene.ringAddPool.acquire([px, u.y + 0.06, pz], [r, 1, r], -time * 1.8, [1.0, 0.84, 0.36, 0.8])
      scene.ringAddPool.acquire([px, u.y + 0.10 + h * 1.5 * scale, pz], [r * (1 - h * 0.4), 1, r * (1 - h * 0.4)], time, [1.0, 0.9, 0.5, 0.7 * (1 - h)])
    }
    if (u.tauntTurns > 0) {
      const pulse = 1 + Math.sin(time * 6.4) * 0.08
      scene.ringAddPool.acquire([px, u.y + 0.075, pz], [0.72 * scale * pulse, 1, 0.72 * scale * pulse], time * 1.6, [C_TAUNT[0], C_TAUNT[1], C_TAUNT[2], 0.88])
      for (let k = 0; k < 4; k++) {
        const a = time * 1.9 + (k / 4) * Math.PI * 2
        const sr = 0.62 * scale
        const sy = u.y + (0.48 + Math.sin(time * 5 + k * 1.5) * 0.08) * scale
        scene.crystalAddPool.acquire(
          [px + Math.sin(a) * sr, sy, pz + Math.cos(a) * sr],
          [0.10 * scale, 0.24 * scale, 0.10 * scale],
          quaternionFromEuler(0.45, a, 0),
          k % 2 === 0 ? C_TAUNT : C_STAR2_GOLD
        )
      }
    }
    if (u.hasteTurns > 0) {
      const r0 = (0.58 + Math.sin(time * 8.5) * 0.04) * scale
      scene.ringAddPool.acquire([px, u.y + 0.14 * scale, pz], [r0, 1, r0], time * 4.8, [C_HASTE[0], C_HASTE[1], C_HASTE[2], 0.82])
      scene.ringAddPool.acquire([px, u.y + 0.62 * scale, pz], [r0 * 0.82, 1, r0 * 0.82], -time * 5.6, [0.76, 1.0, 0.94, 0.68])
    }
    if (u.poisonStacks > 0) {
      const pr = (0.46 + Math.sin(time * 4.2) * 0.04) * scale
      scene.ringAddPool.acquire([px, u.y + 0.068, pz], [pr, 1, pr], -time * 1.4, [C_POISON[0], C_POISON[1], C_POISON[2], 0.72])
      const orbCount = Math.min(5, Math.max(2, u.poisonStacks + 1))
      for (let k = 0; k < orbCount; k++) {
        const ph = (time * 0.95 + k / orbCount) % 1
        const a = time * 2.0 + (k / orbCount) * Math.PI * 2
        const r = (0.30 + Math.sin(ph * Math.PI) * 0.16) * scale
        const sz = (0.08 + Math.sin(ph * Math.PI) * 0.06) * scale
        const pCol: Color = k % 2 === 0
          ? [C_POISON[0], C_POISON[1], C_POISON[2], 0.88 * (1 - ph * 0.35)]
          : [C_VENOM[0], C_VENOM[1], C_VENOM[2], 0.85 * (1 - ph * 0.35)]
        scene.pebbleAlphaPool.acquire([px + Math.cos(a) * r, u.y + (0.18 + ph * 1.25) * scale, pz + Math.sin(a) * r], [sz, sz, sz], a, pCol)
      }
    }
    if (u.stunTurns > 0) {
      for (let k = 0; k < 3; k++) {
        const a = time * 4 + (k / 3) * Math.PI * 2
        scene.crystalOpaquePool.acquire([px + Math.cos(a) * 0.3, py + 1.7 * scale, pz + Math.sin(a) * 0.3], [0.08, 0.10, 0.08], a, C_FIRE_TIP)
      }
    }

    // Boss Orbiting Crystals & Phase 2 Crimson/Gold Aura
    if (u.isBoss) {
      const isPhase2 = (u.bossPhase ?? 1) >= 2
      const bossCrystalCol = u.enemyId === 'magma_warden' || u.enemyId === 'ignis_titan' ? C_FIRE_CORE
        : u.enemyId === 'frost_jarl' || u.enemyId === 'frostwyrm_rimefang' || u.enemyId === 'astral_warden_boss' ? C_FROST
        : u.enemyId === 'mire_matriarch' || u.enemyId === 'lich_vaelen' ? C_POISON
        : u.enemyId === 'briar_warlord' || u.enemyId === 'dune_sovereign_boss' ? C_STAR2_GOLD
        : u.enemyId === 'unbroken_crown_boss' && isPhase2 ? C_STAR2_GOLD
        : C_SHADOW
      const orbitR = fpSize === 2 ? 1.48 : 0.94
      const crystalCount = isPhase2 ? 5 : 3
      const crystalScale = isPhase2 ? 0.23 : 0.20
      const crystalHeight = isPhase2 ? 0.35 : 0.30
      for (let k = 0; k < crystalCount; k++) {
        const a = time * (isPhase2 ? 2.5 : 1.6) + (k / crystalCount) * Math.PI * 2
        const col = isPhase2 && k % 2 === 1
          ? (u.enemyId === 'unbroken_crown_boss' ? C_SHADOW : C_PHASE2_AURA_CRIMSON)
          : bossCrystalCol
        scene.crystalOpaquePool.acquire(
          [px + Math.cos(a) * orbitR, py + (fpSize === 2 ? 1.55 : 1.18) + Math.sin(time * (isPhase2 ? 4.4 : 3) + k) * 0.15, pz + Math.sin(a) * orbitR],
          [crystalScale, crystalHeight, crystalScale],
          a,
          col
        )
      }
      if (isPhase2) {
        const auraPulse = 1 + Math.sin(time * 5.2) * 0.09
        const baseRingR = (fpSize === 2 ? 1.52 : 0.96) * auraPulse
        scene.ringAddPool.acquire([px, u.y + 0.058, pz], [baseRingR, 1, baseRingR], time * 1.8, C_PHASE2_AURA_CRIMSON)
        scene.ringAddPool.acquire([px, u.y + 0.068, pz], [baseRingR * 0.78, 1, baseRingR * 0.78], -time * 2.4, C_PHASE2_AURA_GOLD)
        const crownHaloY = py + (fpSize === 2 ? 2.18 : 1.78) * scale + Math.sin(time * 4.5) * 0.08
        const crownHaloR = (fpSize === 2 ? 0.88 : 0.54) * (1 + Math.sin(time * 6.0) * 0.06)
        scene.ringAddPool.acquire([px, crownHaloY, pz], [crownHaloR, 1, crownHaloR], -time * 2.8, C_PHASE2_AURA_GOLD)
      }
    }
  }

  for (const [uid, entry] of scene.battleUnitNodes.entries()) {
    if (!seenUids.has(uid)) {
      rt.free_node(entry.node)
      scene.battleUnitNodes.delete(uid)
    }
  }
}

export function updateGodotScene(
  s: GodotSession,
  scene: GodotSceneState,
  rt: GodotRuntimeBridge,
  dt: number
): void {
  ensureKnownModels(s, scene)
  const battle = s.state.battle
  const fxDt = battle?.battleSpeed === 2 ? dt * 2 : dt
  scene.particles.step(fxDt)

  if (s.screen === 'world' || s.screen === 'codex') {
    updateWorldMapScene(s, scene, rt, dt)
    return
  }

  if ((s.screen === 'battle' || s.screen === 'paused' || s.screen === 'victory' || s.screen === 'defeat') && battle) {
    switchSubScene(scene, 'battle', rt)
    beginBattlePools(scene)

    syncBattleStageAndLighting(s, scene, battle, rt)
    consumeBattleVfxEvents(s, scene)
    syncBattleTerrainProps(s, scene, battle, rt, dt)
    if (s.screen === 'battle') {
      stepWeatherParticles(s, scene, battle, dt)
    }
    syncBattleOverlaysAndUnits(s, scene, battle, rt, fxDt)

    // Exact Web battle-renderer.ts:317-368 Camera Orbit + Pan + Shake + Action Camera
    scene.localShake = Math.max(0, scene.localShake - fxDt * 1.6)
    const shake = battle.shake + scene.localShake
    const shakeX = shake > 0 ? Math.sin(s.animTime * 48) * shake * 0.18 : 0
    const shakeY = shake > 0 ? Math.cos(s.animTime * 54) * shake * 0.12 : 0

    const clampedPitch = Math.max(MIN_CAMERA_PITCH, Math.min(MAX_CAMERA_PITCH, s.cameraPitch))
    const clampedZoom = Math.max(MIN_CAMERA_ZOOM, Math.min(MAX_CAMERA_ZOOM, s.cameraZoom))
    scene.cameraZoomActual += (clampedZoom - scene.cameraZoomActual) * Math.min(1, dt * 14)
    scene.cameraPitchActual += (clampedPitch - scene.cameraPitchActual) * Math.min(1, dt * 14)
    scene.cameraYawActual = stepCameraYaw(scene.cameraYawActual, s.cameraYawTarget, dt)
    if (Math.abs(s.cameraYawTarget - scene.cameraYawActual) < 1e-4) {
      scene.cameraYawActual = normalizeCameraYaw(s.cameraYawTarget)
      s.cameraYawTarget = scene.cameraYawActual
    }
    s.cameraYaw = scene.cameraYawActual

    if (!isActionCameraEnabled(s.state.campaign) && scene.actionCam.cue !== null) {
      cancelActionCamera(scene.actionCam)
    }
    stepActionCamera(scene.actionCam, dt, battle.battleSpeed)

    scene.lastBoardCols = battle.cols
    scene.lastBoardRows = battle.rows
    if (s.cameraPanX !== undefined) scene.cameraPanX = s.cameraPanX
    if (s.cameraPanZ !== undefined) scene.cameraPanZ = s.cameraPanZ
    const [maxPanX, maxPanZ] = computeBattleCameraPanBounds(scene.cameraZoomActual, battle.cols, battle.rows)
    scene.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, scene.cameraPanX))
    scene.cameraPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, scene.cameraPanZ))

    const w = s.viewportW
    const h = s.viewportH
    const aspect = Math.max(0.32, w / Math.max(1, h))
    const isPhonePortrait = aspect < 0.85
    const isPhoneLandscape = !isPhonePortrait && h < 480
    const boardScale = Math.min(1.36, Math.max(0.92, Math.max(battle.cols / 9.2, battle.rows / 6.8)))
    const baseDist = (isPhonePortrait
      ? 14.4 / Math.max(0.40, aspect)
      : isPhoneLandscape ? 15.0
      : aspect < 1.15 ? 16.5 : 14.2) * boardScale
    const baseEyeY = isPhonePortrait ? baseDist * 0.78 : (isPhoneLandscape ? 12.2 : 11.8) * boardScale
    const baseHoriz = baseDist * 0.92 + (isPhonePortrait ? 2.0 : 1.2)
    const effectiveZoom = Math.max(MIN_CAMERA_ZOOM * 0.85, scene.cameraZoomActual * scene.actionCam.currentZoom)
    const orbitRadius = Math.hypot(baseHoriz, baseEyeY) * effectiveZoom
    const horizDist = Math.cos(scene.cameraPitchActual) * orbitRadius
    const eyeY = Math.sin(scene.cameraPitchActual) * orbitRadius
    const camYaw = scene.cameraYawActual + scene.actionCam.currentYaw
    const sinYaw = Math.sin(camYaw)
    const cosYaw = Math.cos(camYaw)
    const baseTargetOffset = isPhonePortrait ? 0.9 : isPhoneLandscape ? 0.72 : 0.35
    const target: Vec3 = [
      scene.cameraPanX + sinYaw * baseTargetOffset + scene.actionCam.currentFocus[0],
      -0.2 + scene.actionCam.currentFocus[1],
      scene.cameraPanZ + cosYaw * baseTargetOffset + scene.actionCam.currentFocus[2]
    ]
    const eye: Vec3 = [
      target[0] + sinYaw * horizDist + cosYaw * shakeX,
      eyeY + scene.actionCam.currentFocus[1] * 0.65 + shakeY,
      target[2] + cosYaw * horizDist - sinYaw * shakeX
    ]

    scene.lastMatrix = multiply(perspective(FOV_TACTICAL_RAD, aspect, 0.5, 220), view(eye, target))
    rt.set_camera({
      projection: 'perspective',
      fovRad: FOV_TACTICAL_RAD,
      near: 0.5,
      far: 220,
      position: eye,
      target
    })

    endBattlePools(scene)
    return
  }

  updateCampScene(s, scene, rt, dt)
}

export function raycastBattleCell(
  s: GodotSession,
  rt: GodotRuntimeBridge,
  screenX: number,
  screenY: number
): GridCoord | null {
  const battle = s.state.battle
  if (!battle) return null
  const ray = rt.project_ray([screenX, screenY])
  if (!ray) return null
  return pickCellFromRay(battle, ray.origin, ray.direction)
}
