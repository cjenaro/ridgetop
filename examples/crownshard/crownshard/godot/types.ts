import type { Vec3 } from 'ridgetop'
import type { CodexTab } from '../codex.ts'
import type { CampTabId } from '../progression-unlocks.ts'
import type { StorageLike } from '../sim/persistence.ts'
import type {
  BattleMasteryEvaluation,
  BiomeId,
  CombatForecast,
  GameState,
  GridCoord,
  PackRevealItem,
  StageDifficultyTier
} from '../types.ts'
import type { WorldMap3DCamera } from '../world-map-3d.ts'

export interface GodotNodeHandle {
  readonly __node?: true
}

export interface GodotMeshPoolHandle {
  begin_frame(): void
  acquire(
    pos: readonly number[],
    scl: number | readonly number[],
    rot: number | readonly number[],
    col?: string | readonly number[]
  ): GodotNodeHandle
  end_frame(): void
  dispose(): void
}

export interface GodotParticlesHandle {
  spawn(opts: Record<string, unknown>): void
  arc(opts: Record<string, unknown>): void
  step(dt: number): void
  clear(): void
  dispose(): void
}

export interface GodotRuntimeBridge {
  readonly storage: StorageLike
  set_ridgetop_shader_enabled(enabled: boolean): void
  set_camera(opts: Record<string, unknown>): void
  set_lighting(opts: Record<string, unknown>): void
  set_clear_color(col: string | readonly number[]): void
  set_sky_gradient(top: string | readonly number[], horizon: string | readonly number[], bottom?: string | readonly number[]): void
  load_texture(texName: string): unknown
  has_texture?(texName: string): boolean
  load_font?(fontName: string): unknown
  load_shader(shaderName: string): unknown
  set_backdrop_shader(shaderName: string | null, uniforms?: Record<string, unknown>): void
  set_post_shader(shaderName: string | null, uniforms?: Record<string, unknown>): void
  create_canvas2d_layer(layerName?: string, zIndex?: number): unknown
  create_group(name: string, parent?: GodotNodeHandle | null): GodotNodeHandle
  spawn_model(modelName: string, pos?: readonly number[], parent?: GodotNodeHandle | null): GodotNodeHandle | null
  spawn_model_at(
    modelName: string,
    pos: readonly number[],
    scl?: number | readonly number[],
    rot?: number | readonly number[],
    parent?: GodotNodeHandle | null
  ): GodotNodeHandle | null
  set_node_transform(
    node: GodotNodeHandle | null,
    pos: readonly number[],
    scl?: number | readonly number[],
    rot?: number | readonly number[]
  ): void
  set_node_visible(node: GodotNodeHandle | null, visible: boolean): void
  set_model_tint(
    node: GodotNodeHandle | null,
    tint: string | readonly number[],
    emissionColor?: string | readonly number[] | null,
    emissionEnergy?: number
  ): void
  free_node(node: GodotNodeHandle | null): void
  create_mesh_pool(meshSpec: string, blend?: string, unlit?: number, parent?: GodotNodeHandle | null): GodotMeshPoolHandle
  create_particles(maxParticles?: number, parent?: GodotNodeHandle | null): GodotParticlesHandle
  world_to_screen(pos: readonly number[]): readonly [number, number] | null
  project_ray(screenPos: readonly [number, number]): { readonly origin: Vec3; readonly direction: Vec3 } | null
  raycast_plane(screenPos: readonly [number, number], planeY?: number): Vec3 | null
  play_sfx(clipName: string, volume?: number, pitch?: number, busName?: string): boolean
  set_ambient_bed(bedId: string, opts: Record<string, unknown>): void
  set_muted(muted: boolean): void
  is_muted(): boolean
}

export interface GodotViewportSize {
  readonly x: number
  readonly y: number
}

export interface GodotInputSample {
  readonly x: number
  readonly z: number
  readonly leftJust: boolean
  readonly rightJust: boolean
  readonly upJust: boolean
  readonly downJust: boolean
  readonly confirm: boolean
  readonly cancel: boolean
  readonly confirmJust: boolean
  readonly cancelJust: boolean
  readonly actionXJust: boolean
  readonly actionYJust: boolean
  readonly shoulderPrevJust: boolean
  readonly shoulderNextJust: boolean
  readonly camX: number
  readonly camY: number
  readonly width: number
  readonly height: number
}

export type GodotScreenId = 'title' | 'world' | 'camp' | 'codex' | 'story' | 'battle' | 'paused' | 'victory' | 'defeat'

export type GodotUiItem = Record<string, unknown>

export interface BiomeVisualStyle {
  readonly sky: readonly number[]
  readonly fog: readonly number[]
  readonly fogNear: number
  readonly fogFar: number
  readonly lightDir: Vec3
  readonly lightColor: readonly number[]
  readonly ambient: number
  readonly skyBounce: Vec3
  readonly groundBounce: Vec3
  readonly propGlow: readonly number[]
  readonly baseStone?: readonly number[]
}

export interface GodotGameData {
  readonly models?: readonly string[]
  readonly textures?: readonly string[]
  readonly shaders?: readonly string[]
  readonly fonts?: readonly string[]
  readonly stageBraziers?: Readonly<Record<string, readonly Vec3[]>>
  readonly biomes?: Readonly<Record<BiomeId, BiomeVisualStyle>>
}

export interface GodotSession {
  state: GameState
  readonly gameData: GodotGameData
  screen: GodotScreenId
  codexReturnScreen: 'world' | 'camp'
  campTab: CampTabId
  selectedHeroUid: string | null
  armorySlot: 'weapon' | 'armor' | 'relic'
  codexTab: CodexTab
  codexPage: number
  worldStageIndex: number
  selectedTier: StageDifficultyTier
  worldMapCam: WorldMap3DCamera
  cursor: GridCoord
  dockMode: boolean
  dpadRepeatTimer: number
  dpadLastDirX: number
  dpadLastDirZ: number
  cameraYaw: number
  cameraYawTarget: number
  cameraPitch: number
  cameraZoom: number
  cameraPanX?: number
  cameraPanZ?: number
  campFraming?: 'title' | 'camp' | 'armory' | 'story' | 'world'
  hoveredCell?: GridCoord | null
  activeForecast?: CombatForecast | null
  dangerZoneVisible?: boolean
  inspectedEnemyUid?: string | null
  spotlightUnitUid?: string | null
  selectedWorldEventId?: string | null
  toastText: string
  toastTimer: number
  lastPackReveal: readonly PackRevealItem[]
  lastMasteryEval: BattleMasteryEvaluation | null
  resumableStageId: string | null
  viewportW: number
  viewportH: number
  animTime: number
  fireFlickerTimer: number
  weatherTimer: number
  weatherSeed: number
}
