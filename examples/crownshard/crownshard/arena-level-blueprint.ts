import {
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_MAX_AP
} from './arena-sim.ts'
import type {
  ArenaCardId,
  ArenaPresetId,
  ArenaPresetSpec,
  ArenaShard,
  ArenaSnapshot,
  ArenaState,
  ArenaTelegraph,
  ArenaUnit,
  ArenaUsableCardId
} from './arena-sim.ts'
import {
  facingToYaw,
  gridToWorld,
  terrainElevation,
  terrainWalkable
} from './types.ts'
import type {
  BiomeId,
  EnemyArchetypeId,
  FacingDir,
  GridCell,
  HeroClassId,
  TileTerrain
} from './types.ts'

export const ARENA_LEVEL_COLS = 7
export const ARENA_LEVEL_ROWS = 6

export type ArenaStrategyTag =
  | 'cliff_push'
  | 'prism_refract_ff'
  | 'pulse_domino'
  | 'meteor_scatter'
  | 'swap_rescue'
  | 'quiet_gambit'

export const ARENA_STRATEGY_TAGS: readonly ArenaStrategyTag[] = [
  'cliff_push',
  'prism_refract_ff',
  'pulse_domino',
  'meteor_scatter',
  'swap_rescue',
  'quiet_gambit'
]

export type ArenaCurveBand = 'teaching' | 'intermediate' | 'challenge' | 'catharsis' | 'gambit'

export const ARENA_CURVE_BANDS: readonly ArenaCurveBand[] = [
  'teaching',
  'intermediate',
  'challenge',
  'catharsis',
  'gambit'
]

export type ArenaSolverOutcome = 'solved' | 'exhausted' | 'search-limited'

export interface ArenaSolverBudget {
  readonly maxNodes: number
  readonly maxTurns: number
  readonly maxDepth: number
}

export const ARENA_SOLVER_LEGACY_BUDGET: ArenaSolverBudget = {
  maxNodes: 800,
  maxTurns: 3,
  maxDepth: 11
}

export const ARENA_SOLVER_BUDGETS: Readonly<Record<ArenaCurveBand, ArenaSolverBudget>> = {
  teaching: { maxNodes: 520, maxTurns: 3, maxDepth: 12 },
  intermediate: { maxNodes: 1200, maxTurns: 4, maxDepth: 16 },
  challenge: { maxNodes: 1300, maxTurns: 3, maxDepth: 16 },
  catharsis: { maxNodes: 1400, maxTurns: 3, maxDepth: 16 },
  gambit: { maxNodes: 1600, maxTurns: 4, maxDepth: 18 }
}

export interface ArenaBlueprintHero {
  readonly key: 'aldric' | 'vesper' | 'lyra'
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
}

export interface ArenaBlueprintEnemy {
  readonly id: string
  readonly enemyId: EnemyArchetypeId
  readonly name: string
  readonly hp: number
  readonly beat: 1 | 2 | 3
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
  readonly telegraphKind: 'melee' | 'line' | 'aoe'
  readonly telegraphTargetCol: number
  readonly telegraphTargetRow: number
  readonly telegraphDir: FacingDir
}

export interface ArenaBlueprintShard {
  readonly id: string
  readonly kind: 'prism' | 'pulse'
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
}

export interface ArenaLevelBlueprint {
  readonly id: string
  readonly title: string
  readonly subtitle: string
  readonly biome: BiomeId
  readonly cols: number
  readonly rows: number
  readonly terrain: readonly (readonly TileTerrain[])[]
  readonly heights: readonly (readonly number[])[]
  readonly heroes: readonly ArenaBlueprintHero[]
  readonly enemies: readonly ArenaBlueprintEnemy[]
  readonly shards: readonly ArenaBlueprintShard[]
  readonly allowedCards?: readonly ArenaCardId[]
  readonly allowedSkillIndices?: readonly (0 | 1)[]
  readonly curveBand?: ArenaCurveBand
}

const HERO_TEMPLATES: Readonly<
  Record<
    'aldric' | 'vesper' | 'lyra',
    { readonly key: 'aldric' | 'vesper' | 'lyra'; readonly id: string; readonly name: string; readonly heroId: HeroClassId; readonly maxHp: number; readonly move: number }
  >
> = {
  aldric: { key: 'aldric', id: 'hero_aldric', name: 'Aldric', heroId: 'knight', maxHp: 6, move: 3 },
  vesper: { key: 'vesper', id: 'hero_vesper', name: 'Vesper', heroId: 'mage', maxHp: 5, move: 3 },
  lyra: { key: 'lyra', id: 'hero_lyra', name: 'Lyra', heroId: 'archer', maxHp: 5, move: 3 }
}

const VALID_TERRAINS: ReadonlySet<string> = new Set<TileTerrain>([
  'grass',
  'stone',
  'hill',
  'bridge',
  'water',
  'shrine',
  'pillar',
  'cracked_pillar',
  'lava',
  'snow',
  'darkstone',
  'stairs',
  'void',
  'lava_geyser',
  'ice',
  'cursed_altar',
  'tall_grass',
  'barricade'
])

const VALID_BIOMES: ReadonlySet<string> = new Set<BiomeId>([
  'meadow',
  'river',
  'crypt',
  'frost',
  'volcano',
  'throne',
  'dunes',
  'aether',
  'expanse'
])

const VALID_FACINGS: ReadonlySet<string> = new Set<FacingDir>(['n', 's', 'e', 'w'])

const VALID_HERO_KEYS: ReadonlySet<string> = new Set(['aldric', 'vesper', 'lyra'])

const VALID_ENEMY_IDS: ReadonlySet<string> = new Set<EnemyArchetypeId>([
  'goblin',
  'bone_archer',
  'orc_brute',
  'bog_shaman',
  'crypt_knight',
  'frost_golem',
  'eclipse_archon',
  'ember_pyromancer',
  'ice_wraith',
  'bone_necromancer',
  'bone_thrall',
  'river_troll',
  'briar_warlord',
  'mire_matriarch',
  'ash_inquisitor',
  'frost_jarl',
  'magma_warden',
  'dune_sovereign_boss',
  'astral_warden_boss',
  'unbroken_crown_boss',
  'lich_vaelen',
  'frostwyrm_rimefang',
  'ignis_titan',
  'abyssal_sentinel'
])

const VALID_SHARD_KINDS: ReadonlySet<string> = new Set(['prism', 'pulse'])

const VALID_TELEGRAPH_KINDS: ReadonlySet<string> = new Set(['melee', 'line', 'aoe'])

const VALID_CARD_IDS: ReadonlySet<string> = new Set<ArenaCardId>([
  'deploy_prism',
  'deploy_pulse',
  'gale_shift',
  'prism_twist'
])

const VALID_CURVE_BANDS: ReadonlySet<string> = new Set<ArenaCurveBand>(ARENA_CURVE_BANDS)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTileTerrain(value: unknown): value is TileTerrain {
  return typeof value === 'string' && VALID_TERRAINS.has(value)
}

function isBiomeId(value: unknown): value is BiomeId {
  return typeof value === 'string' && VALID_BIOMES.has(value)
}

function isFacingDir(value: unknown): value is FacingDir {
  return typeof value === 'string' && VALID_FACINGS.has(value)
}

function isHeroKey(value: unknown): value is ArenaBlueprintHero['key'] {
  return typeof value === 'string' && VALID_HERO_KEYS.has(value)
}

function isEnemyArchetypeId(value: unknown): value is EnemyArchetypeId {
  return typeof value === 'string' && VALID_ENEMY_IDS.has(value)
}

function isShardKind(value: unknown): value is ArenaBlueprintShard['kind'] {
  return typeof value === 'string' && VALID_SHARD_KINDS.has(value)
}

function isTelegraphKind(value: unknown): value is ArenaBlueprintEnemy['telegraphKind'] {
  return typeof value === 'string' && VALID_TELEGRAPH_KINDS.has(value)
}

function isCardId(value: unknown): value is ArenaCardId {
  return typeof value === 'string' && VALID_CARD_IDS.has(value)
}

function isCurveBand(value: unknown): value is ArenaCurveBand {
  return typeof value === 'string' && VALID_CURVE_BANDS.has(value)
}

function isBeat(value: unknown): value is 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3
}

function isSkillIndex(value: unknown): value is 0 | 1 {
  return value === 0 || value === 1
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function resolvePresetIdentity(id: string): { readonly index: 0 | 1 | 2 | 3; readonly presetId: ArenaPresetId } {
  if (id === 'causeway') return { index: 0, presetId: 'causeway' }
  if (id === 'prism_bastion') return { index: 1, presetId: 'prism_bastion' }
  if (id === 'caldera_drop') return { index: 2, presetId: 'caldera_drop' }
  if (id === 'prism_gambit') return { index: 3, presetId: 'prism_gambit' }
  return { index: 0, presetId: 'causeway' }
}

function cloneTelegraph(t: ArenaTelegraph | undefined): ArenaTelegraph | undefined {
  if (!t) return undefined
  return {
    sourceUnitId: t.sourceUnitId,
    beat: t.beat,
    kind: t.kind,
    damage: t.damage,
    targetCol: t.targetCol,
    targetRow: t.targetRow,
    dir: t.dir
  }
}

export function cloneUnitForSnapshot(u: ArenaUnit): ArenaUnit {
  return {
    id: u.id,
    team: u.team,
    name: u.name,
    heroKey: u.heroKey,
    heroId: u.heroId,
    enemyId: u.enemyId,
    col: u.col,
    row: u.row,
    x: u.x,
    y: u.y,
    z: u.z,
    facing: u.facing,
    yaw: u.yaw,
    hp: u.hp,
    maxHp: u.maxHp,
    move: u.move,
    alive: u.alive,
    moved: u.moved,
    acted: u.acted,
    queuedSkill: u.queuedSkill ? { ...u.queuedSkill } : undefined,
    beat: u.beat,
    telegraphKind: u.telegraphKind,
    telegraphDamage: u.telegraphDamage,
    telegraph: cloneTelegraph(u.telegraph)
  }
}

export function cloneShardForSnapshot(s: ArenaShard): ArenaShard {
  return {
    id: s.id,
    kind: s.kind,
    col: s.col,
    row: s.row,
    facing: s.facing
  }
}

function buildBlueprintCells(blueprint: ArenaLevelBlueprint): GridCell[][] {
  const cells: GridCell[][] = []
  for (let row = 0; row < blueprint.rows; row++) {
    const rowCells: GridCell[] = []
    for (let col = 0; col < blueprint.cols; col++) {
      const terrain = blueprint.terrain[row]?.[col] ?? 'stone'
      const rawH = blueprint.heights[row]?.[col] ?? 0
      const heightLevel = terrain === 'void' ? -1 : rawH
      rowCells.push({
        col,
        row,
        terrain,
        elevation: terrainElevation(terrain, heightLevel),
        walkable: terrainWalkable(terrain),
        heightLevel
      })
    }
    cells.push(rowCells)
  }
  return cells
}

export function createArenaStateFromBlueprint(blueprint: ArenaLevelBlueprint): ArenaState {
  const cols = Math.max(1, Math.floor(blueprint.cols))
  const rows = Math.max(1, Math.floor(blueprint.rows))
  const cells = buildBlueprintCells(blueprint)
  const identity = resolvePresetIdentity(blueprint.id)

  const units: ArenaUnit[] = []
  for (const hSpawn of blueprint.heroes) {
    const tpl = HERO_TEMPLATES[hSpawn.key]
    const cell = cells[hSpawn.row]?.[hSpawn.col]
    const elev = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(hSpawn.col, hSpawn.row, elev, cols, rows)
    units.push({
      id: tpl.id,
      team: 'ally',
      name: tpl.name,
      heroKey: tpl.key,
      heroId: tpl.heroId,
      col: hSpawn.col,
      row: hSpawn.row,
      x,
      y,
      z,
      facing: hSpawn.facing,
      yaw: facingToYaw(hSpawn.facing),
      hp: tpl.maxHp,
      maxHp: tpl.maxHp,
      move: tpl.move,
      alive: true,
      moved: false,
      acted: false
    })
  }

  for (const eSpawn of blueprint.enemies) {
    const cell = cells[eSpawn.row]?.[eSpawn.col]
    const elev = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(eSpawn.col, eSpawn.row, elev, cols, rows)
    units.push({
      id: eSpawn.id,
      team: 'enemy',
      name: eSpawn.name,
      enemyId: eSpawn.enemyId,
      col: eSpawn.col,
      row: eSpawn.row,
      x,
      y,
      z,
      facing: eSpawn.facing,
      yaw: facingToYaw(eSpawn.facing),
      hp: eSpawn.hp,
      maxHp: eSpawn.hp,
      move: 2,
      alive: true,
      moved: false,
      acted: false,
      beat: eSpawn.beat,
      telegraphKind: eSpawn.telegraphKind,
      telegraphDamage: ARENA_ENEMY_TELEGRAPH_DMG,
      telegraph: {
        sourceUnitId: eSpawn.id,
        beat: eSpawn.beat,
        kind: eSpawn.telegraphKind,
        damage: ARENA_ENEMY_TELEGRAPH_DMG,
        targetCol: eSpawn.telegraphTargetCol,
        targetRow: eSpawn.telegraphTargetRow,
        dir: eSpawn.telegraphDir
      }
    })
  }

  const shards: ArenaShard[] = blueprint.shards.map((s) => ({
    id: s.id,
    kind: s.kind,
    col: s.col,
    row: s.row,
    facing: s.facing
  }))

  const firstUnit = units[0]
  const selectedHeroId = firstUnit ? firstUnit.id : null
  const nextShardSeq = shards.length + 1
  const allowedSkillIndices: readonly (0 | 1)[] = blueprint.allowedSkillIndices
    ? [...blueprint.allowedSkillIndices]
    : [0, 1]
  const usableCardIds: readonly ArenaUsableCardId[] = blueprint.allowedCards
    ? [...blueprint.allowedCards]
    : ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist']
  const emptySnap: ArenaSnapshot = {
    turn: 1,
    phase: 'player',
    ap: ARENA_MAX_AP,
    maxAp: ARENA_MAX_AP,
    usedCardsThisTurn: [],
    prismTwistsUsed: 0,
    selectedHeroId,
    nextShardSeq,
    units: [],
    shards: []
  }

  const state: ArenaState = {
    presetIndex: identity.index,
    presetId: identity.presetId,
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    biome: blueprint.biome,
    cols,
    rows,
    cells,
    turn: 1,
    phase: 'player',
    ap: ARENA_MAX_AP,
    maxAp: ARENA_MAX_AP,
    usedCardsThisTurn: [],
    prismTwistsUsed: 0,
    selectedHeroId,
    nextShardSeq,
    units,
    shards,
    undoStack: [],
    turnStartSnapshot: emptySnap,
    allowedSkillIndices,
    usableCardIds,
    perksByHero: { aldric: null, vesper: null, lyra: null },
    relicsByHero: { aldric: null, vesper: null, lyra: null },
    stageId: null,
    pocketPrismFreeUsed: false,
    windCharmFirstGaleUsed: false,
    swiftBeaconUsedThisTurn: false,
    restartBase: {
      cells: cells.map((row) => row.map((cell) => ({ ...cell }))),
      units: units.map(cloneUnitForSnapshot),
      shards: shards.map(cloneShardForSnapshot),
      selectedHeroId,
      nextShardSeq
    }
  }

  state.turnStartSnapshot = {
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    maxAp: state.maxAp,
    usedCardsThisTurn: [...state.usedCardsThisTurn],
    prismTwistsUsed: state.prismTwistsUsed,
    selectedHeroId: state.selectedHeroId,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map(cloneUnitForSnapshot),
    shards: state.shards.map(cloneShardForSnapshot),
    allowedSkillIndices: [...state.allowedSkillIndices],
    usableCardIds: [...state.usableCardIds],
    perksByHero: { ...state.perksByHero },
    relicsByHero: { ...state.relicsByHero },
    stageId: state.stageId,
    pocketPrismFreeUsed: state.pocketPrismFreeUsed,
    windCharmFirstGaleUsed: state.windCharmFirstGaleUsed,
    swiftBeaconUsedThisTurn: state.swiftBeaconUsedThisTurn
  }

  return state
}

export function blueprintFromPreset(preset: ArenaPresetSpec): ArenaLevelBlueprint {
  return {
    id: preset.id,
    title: preset.title,
    subtitle: preset.subtitle,
    biome: preset.biome,
    cols: preset.cols,
    rows: preset.rows,
    terrain: preset.terrain.map((row) => [...row]),
    heights: preset.heights.map((row) => [...row]),
    heroes: preset.heroes.map((hero) => ({
      key: hero.key,
      col: hero.col,
      row: hero.row,
      facing: hero.facing
    })),
    enemies: preset.enemies.map((enemy) => ({
      id: enemy.id,
      enemyId: enemy.enemyId,
      name: enemy.name,
      hp: enemy.hp,
      beat: enemy.beat,
      col: enemy.col,
      row: enemy.row,
      facing: enemy.facing,
      telegraphKind: enemy.telegraphKind,
      telegraphTargetCol: enemy.telegraphTargetCol,
      telegraphTargetRow: enemy.telegraphTargetRow,
      telegraphDir: enemy.telegraphDir
    })),
    shards: preset.shards.map((shard) => ({
      id: shard.id,
      kind: shard.kind,
      col: shard.col,
      row: shard.row,
      facing: shard.facing
    }))
  }
}

export function serializeBlueprint(blueprint: ArenaLevelBlueprint): string {
  return JSON.stringify({
    id: blueprint.id,
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    biome: blueprint.biome,
    cols: blueprint.cols,
    rows: blueprint.rows,
    terrain: blueprint.terrain,
    heights: blueprint.heights,
    heroes: blueprint.heroes,
    enemies: blueprint.enemies,
    shards: blueprint.shards,
    ...(blueprint.allowedCards ? { allowedCards: blueprint.allowedCards } : {}),
    ...(blueprint.allowedSkillIndices ? { allowedSkillIndices: blueprint.allowedSkillIndices } : {}),
    ...(blueprint.curveBand ? { curveBand: blueprint.curveBand } : {})
  })
}

function parseTerrainGrid(value: unknown, cols: number, rows: number): TileTerrain[][] | null {
  if (!Array.isArray(value) || value.length !== rows) return null
  const grid: TileTerrain[][] = []
  for (const rowValue of value) {
    if (!Array.isArray(rowValue) || rowValue.length !== cols) return null
    const row: TileTerrain[] = []
    for (const cellValue of rowValue) {
      if (!isTileTerrain(cellValue)) return null
      row.push(cellValue)
    }
    grid.push(row)
  }
  return grid
}

function parseHeightGrid(value: unknown, cols: number, rows: number): number[][] | null {
  if (!Array.isArray(value) || value.length !== rows) return null
  const grid: number[][] = []
  for (const rowValue of value) {
    if (!Array.isArray(rowValue) || rowValue.length !== cols) return null
    const row: number[] = []
    for (const cellValue of rowValue) {
      if (typeof cellValue !== 'number' || !Number.isFinite(cellValue)) return null
      row.push(clampInt(cellValue, -1, 4))
    }
    grid.push(row)
  }
  return grid
}

function parseBlueprintHero(value: unknown): ArenaBlueprintHero | null {
  if (!isRecord(value)) return null
  if (!isHeroKey(value.key) || !isFacingDir(value.facing)) return null
  if (typeof value.col !== 'number' || typeof value.row !== 'number') return null
  return {
    key: value.key,
    col: Math.floor(value.col),
    row: Math.floor(value.row),
    facing: value.facing
  }
}

function parseBlueprintEnemy(value: unknown): ArenaBlueprintEnemy | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !isEnemyArchetypeId(value.enemyId) || typeof value.name !== 'string') return null
  if (typeof value.hp !== 'number' || !Number.isFinite(value.hp)) return null
  if (!isBeat(value.beat) || !isTelegraphKind(value.telegraphKind)) return null
  if (
    typeof value.col !== 'number' ||
    typeof value.row !== 'number' ||
    typeof value.telegraphTargetCol !== 'number' ||
    typeof value.telegraphTargetRow !== 'number'
  ) {
    return null
  }
  if (!isFacingDir(value.facing) || !isFacingDir(value.telegraphDir)) return null
  return {
    id: value.id,
    enemyId: value.enemyId,
    name: value.name,
    hp: Math.max(1, Math.floor(value.hp)),
    beat: value.beat,
    col: Math.floor(value.col),
    row: Math.floor(value.row),
    facing: value.facing,
    telegraphKind: value.telegraphKind,
    telegraphTargetCol: Math.floor(value.telegraphTargetCol),
    telegraphTargetRow: Math.floor(value.telegraphTargetRow),
    telegraphDir: value.telegraphDir
  }
}

function parseBlueprintShard(value: unknown): ArenaBlueprintShard | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !isShardKind(value.kind) || !isFacingDir(value.facing)) return null
  if (typeof value.col !== 'number' || typeof value.row !== 'number') return null
  return {
    id: value.id,
    kind: value.kind,
    col: Math.floor(value.col),
    row: Math.floor(value.row),
    facing: value.facing
  }
}

export function parseBlueprint(json: string): ArenaLevelBlueprint | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (
    typeof parsed.id !== 'string' ||
    typeof parsed.title !== 'string' ||
    typeof parsed.subtitle !== 'string' ||
    !isBiomeId(parsed.biome) ||
    typeof parsed.cols !== 'number' ||
    typeof parsed.rows !== 'number'
  ) {
    return null
  }
  const cols = Math.floor(parsed.cols)
  const rows = Math.floor(parsed.rows)
  if (cols < 1 || cols > 24 || rows < 1 || rows > 24) return null

  const terrain = parseTerrainGrid(parsed.terrain, cols, rows)
  const heights = parseHeightGrid(parsed.heights, cols, rows)
  if (!terrain || !heights) return null

  if (!Array.isArray(parsed.heroes) || !Array.isArray(parsed.enemies) || !Array.isArray(parsed.shards)) return null

  const heroes: ArenaBlueprintHero[] = []
  for (const item of parsed.heroes) {
    const hero = parseBlueprintHero(item)
    if (!hero) return null
    if (hero.col < 0 || hero.col >= cols || hero.row < 0 || hero.row >= rows) return null
    heroes.push(hero)
  }

  const enemies: ArenaBlueprintEnemy[] = []
  for (const item of parsed.enemies) {
    const enemy = parseBlueprintEnemy(item)
    if (!enemy) return null
    if (enemy.col < 0 || enemy.col >= cols || enemy.row < 0 || enemy.row >= rows) return null
    enemies.push(enemy)
  }

  const shards: ArenaBlueprintShard[] = []
  for (const item of parsed.shards) {
    const shard = parseBlueprintShard(item)
    if (!shard) return null
    if (shard.col < 0 || shard.col >= cols || shard.row < 0 || shard.row >= rows) return null
    shards.push(shard)
  }

  let allowedCards: readonly ArenaCardId[] | undefined
  if (parsed.allowedCards !== undefined) {
    if (!Array.isArray(parsed.allowedCards)) return null
    const cards: ArenaCardId[] = []
    for (const item of parsed.allowedCards) {
      if (!isCardId(item)) return null
      cards.push(item)
    }
    allowedCards = cards
  }

  let allowedSkillIndices: readonly (0 | 1)[] | undefined
  if (parsed.allowedSkillIndices !== undefined) {
    if (!Array.isArray(parsed.allowedSkillIndices)) return null
    const skills: (0 | 1)[] = []
    for (const item of parsed.allowedSkillIndices) {
      if (!isSkillIndex(item)) return null
      skills.push(item)
    }
    allowedSkillIndices = skills
  }

  let curveBand: ArenaCurveBand | undefined
  if (parsed.curveBand !== undefined) {
    if (!isCurveBand(parsed.curveBand)) return null
    curveBand = parsed.curveBand
  }

  return {
    id: parsed.id,
    title: parsed.title,
    subtitle: parsed.subtitle,
    biome: parsed.biome,
    cols,
    rows,
    terrain,
    heights,
    heroes,
    enemies,
    shards,
    ...(allowedCards ? { allowedCards } : {}),
    ...(allowedSkillIndices ? { allowedSkillIndices } : {}),
    ...(curveBand ? { curveBand } : {})
  }
}

// ============================================================================
// Seeded PRNG + blueprint hash helpers
// ============================================================================

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashString(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function canonicalTerrainCode(terrain: TileTerrain): string {
  if (terrain === 'void' || terrain === 'water' || terrain === 'lava') return 'c'
  if (terrain === 'pillar' || terrain === 'cracked_pillar' || terrain === 'barricade') return 'b'
  return 'w'
}

export function blueprintLayoutHash(blueprint: ArenaLevelBlueprint): string {
  const terrainKey = blueprint.terrain.map((row) => row.map(canonicalTerrainCode).join('')).join('/')
  const heightsKey = blueprint.heights.map((row) => row.join(',')).join('/')
  const heroesKey = blueprint.heroes.map((h) => `${h.key}:${h.col},${h.row}:${h.facing}`).join(';')
  const enemiesKey = blueprint.enemies
    .map(
      (e) =>
        `${e.enemyId}:${e.hp}@${e.col},${e.row}:${e.facing}:${e.beat}:${e.telegraphKind}:${e.telegraphTargetCol},${e.telegraphTargetRow}:${e.telegraphDir}`
    )
    .join(';')
  const shardsKey = blueprint.shards.map((s) => `${s.kind}@${s.col},${s.row}:${s.facing}`).join(';')
  const parts: string[] = [terrainKey, heightsKey, heroesKey, enemiesKey, shardsKey]
  return hashString(parts.join('|')).toString(16).padStart(8, '0')
}
