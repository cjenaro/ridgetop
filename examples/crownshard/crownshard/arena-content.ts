import type {
  BiomeId,
  EnemyArchetypeId,
  FacingDir,
  GridCell,
  GridCoord,
  HeroClassId,
  TileTerrain
} from './types.ts'

export const ARENA_COLS = 7
export const ARENA_ROWS = 6
export const ARENA_MAX_AP = 2
export const ARENA_WALL_SLAM_DMG = 2
export const ARENA_COLLISION_DMG = 2
export const ARENA_CLIFF_DROP_DMG = 2
export const ARENA_PULSE_BLAST_DMG = 2
export const ARENA_ENEMY_TELEGRAPH_DMG = 4
export const ARENA_KINETIC_LEG_RANGE = 4
export const ARENA_DEPLOY_RANGE = 4
export const ARENA_MAX_PRISM_TWISTS_PER_TURN = 6

export const CARDINAL_DIRS: readonly FacingDir[] = ['n', 'e', 's', 'w']

export type ArenaPresetId = 'causeway' | 'prism_bastion' | 'caldera_drop' | 'prism_gambit'
export type ArenaHeroKey = 'aldric' | 'vesper' | 'lyra'
export type ArenaSkillId =
  | 'shield_ram'
  | 'strike'
  | 'meteor'
  | 'gravity_well'
  | 'kinetic_shot'
  | 'beacon_swap'
export type ArenaCardId = 'deploy_prism' | 'deploy_pulse' | 'gale_shift' | 'prism_twist'
export type ArenaPackCardId = 'twin_twist' | 'phase_swap' | 'aftershock' | 'shatter_command'
export type ArenaUsableCardId = ArenaCardId | ArenaPackCardId
export type ArenaShardKind = 'prism' | 'pulse'
export type ArenaTelegraphKind = 'melee' | 'line' | 'aoe'
export type ArenaPhase = 'player' | 'victory' | 'defeat'

export interface ArenaSkillSpec {
  readonly id: ArenaSkillId
  readonly index: 0 | 1
  readonly beat: 1 | 2 | 3
  readonly name: string
  readonly desc: string
  readonly range: number
  readonly damage: number
}

export interface ArenaCardSpec {
  readonly id: ArenaCardId
  readonly name: string
  readonly cost: number
  readonly desc: string
  readonly needsDir: boolean
}

export interface ArenaPackCardSpec {
  readonly id: ArenaPackCardId
  readonly name: string
  readonly cost: number
  readonly desc: string
  readonly needsDir: boolean
}

export type ArenaUsableCardSpec = ArenaCardSpec | ArenaPackCardSpec

export interface ArenaShard {
  readonly id: string
  readonly kind: ArenaShardKind
  col: number
  row: number
  facing: FacingDir
}

export interface ArenaTelegraph {
  readonly sourceUnitId: string
  readonly beat: 1 | 2 | 3
  readonly kind: ArenaTelegraphKind
  readonly damage: number
  readonly targetCol: number
  readonly targetRow: number
  readonly dir: FacingDir
}

export interface ArenaTelegraphTrace {
  readonly cells: GridCoord[]
  readonly bends: GridCoord[]
  readonly hitUnitId?: string
  readonly hitShardId?: string
  readonly finalDir: FacingDir
}

export interface ArenaQueuedSkill {
  readonly skillIndex: 0 | 1
  readonly skillId: ArenaSkillId
  readonly beat: 1 | 2 | 3
  readonly targetCol: number
  readonly targetRow: number
  readonly dir: FacingDir
}

export interface ArenaTimelineEntry {
  readonly unitId: string
  readonly team: 'ally' | 'enemy'
  readonly name: string
  readonly beat: 1 | 2 | 3
  readonly orderInBeat: number
  readonly beatCount: number
  readonly band: number
}

export interface ArenaUnit {
  readonly id: string
  readonly team: 'ally' | 'enemy'
  readonly name: string
  readonly heroKey?: ArenaHeroKey
  readonly heroId?: HeroClassId
  readonly enemyId?: EnemyArchetypeId
  col: number
  row: number
  x: number
  y: number
  z: number
  facing: FacingDir
  yaw: number
  hp: number
  maxHp: number
  move: number
  alive: boolean
  moved: boolean
  acted: boolean
  queuedSkill?: ArenaQueuedSkill
  readonly beat?: 1 | 2 | 3
  readonly telegraphKind?: ArenaTelegraphKind
  readonly telegraphDamage?: number
  telegraph?: ArenaTelegraph
}

export interface ArenaPresetHeroSpawn {
  readonly key: ArenaHeroKey
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
}

export interface ArenaPresetEnemySpawn {
  readonly id: string
  readonly enemyId: EnemyArchetypeId
  readonly name: string
  readonly hp: number
  readonly beat: 1 | 2 | 3
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
  readonly telegraphKind: ArenaTelegraphKind
  readonly telegraphTargetCol: number
  readonly telegraphTargetRow: number
  readonly telegraphDir: FacingDir
}

export interface ArenaPresetShardSpawn {
  readonly id: string
  readonly kind: ArenaShardKind
  readonly col: number
  readonly row: number
  readonly facing: FacingDir
}

export interface ArenaPresetSpec {
  readonly index: 0 | 1 | 2 | 3
  readonly id: ArenaPresetId
  readonly title: string
  readonly subtitle: string
  readonly biome: BiomeId
  readonly cols: number
  readonly rows: number
  readonly terrain: readonly (readonly TileTerrain[])[]
  readonly heights: readonly (readonly number[])[]
  readonly heroes: readonly ArenaPresetHeroSpawn[]
  readonly enemies: readonly ArenaPresetEnemySpawn[]
  readonly shards: readonly ArenaPresetShardSpawn[]
}

export type ArenaSimEvent =
  | { readonly kind: 'move'; readonly unitId: string; readonly fromCol: number; readonly fromRow: number; readonly toCol: number; readonly toRow: number }
  | { readonly kind: 'skill'; readonly unitId: string; readonly skillId: ArenaSkillId; readonly col: number; readonly row: number }
  | { readonly kind: 'skill_queued'; readonly unitId: string; readonly skillId: ArenaSkillId; readonly beat: 1 | 2 | 3; readonly col: number; readonly row: number; readonly dir: FacingDir }
  | { readonly kind: 'skill_cancelled'; readonly unitId: string }
  | { readonly kind: 'hero_beat'; readonly unitId: string; readonly beat: 1 | 2 | 3; readonly skillId: ArenaSkillId; readonly col: number; readonly row: number; readonly dir: FacingDir }
  | { readonly kind: 'card'; readonly cardId: ArenaUsableCardId; readonly col: number; readonly row: number; readonly dir?: FacingDir }
  | { readonly kind: 'beam'; readonly sourceId: string; readonly cells: readonly GridCoord[]; readonly bends: readonly GridCoord[]; readonly finalDir: FacingDir }
  | { readonly kind: 'damage'; readonly unitId: string; readonly amount: number; readonly hpAfter: number; readonly reason: string }
  | { readonly kind: 'ko'; readonly unitId: string; readonly reason: string }
  | { readonly kind: 'chasm_ko'; readonly unitId: string; readonly col: number; readonly row: number; readonly terrain: TileTerrain }
  | { readonly kind: 'slide'; readonly subjectKind: 'unit' | 'shard'; readonly subjectId: string; readonly fromCol: number; readonly fromRow: number; readonly toCol: number; readonly toRow: number }
  | { readonly kind: 'wall_slam'; readonly subjectKind: 'unit' | 'shard'; readonly subjectId: string; readonly col: number; readonly row: number; readonly damage: number }
  | { readonly kind: 'collision'; readonly subjectKind: 'unit' | 'shard'; readonly subjectId: string; readonly targetUnitId: string; readonly damage: number }
  | { readonly kind: 'cliff_drop'; readonly subjectKind: 'unit' | 'shard'; readonly subjectId: string; readonly col: number; readonly row: number; readonly damage: number }
  | { readonly kind: 'prism_rotate'; readonly shardId: string; readonly facingBefore: FacingDir; readonly facingAfter: FacingDir }
  | { readonly kind: 'pulse_detonate'; readonly shardId: string; readonly col: number; readonly row: number; readonly damage: number }
  | { readonly kind: 'shard_deploy'; readonly shardId: string; readonly shardKind: ArenaShardKind; readonly col: number; readonly row: number; readonly facing: FacingDir }
  | { readonly kind: 'shard_destroyed'; readonly shardId: string; readonly shardKind: ArenaShardKind; readonly col: number; readonly row: number; readonly reason: string }
  | { readonly kind: 'swap'; readonly unitId: string; readonly targetKind: 'unit' | 'shard'; readonly targetId: string; readonly fromCol: number; readonly fromRow: number; readonly toCol: number; readonly toRow: number }
  | { readonly kind: 'enemy_beat'; readonly unitId: string; readonly beat: 1 | 2 | 3; readonly telegraphKind: ArenaTelegraphKind; readonly cells: readonly GridCoord[]; readonly bends: readonly GridCoord[] }
  | { readonly kind: 'turn_start'; readonly turn: number }
  | { readonly kind: 'victory'; readonly turn: number }
  | { readonly kind: 'defeat'; readonly turn: number }

export type ArenaAction =
  | { readonly kind: 'move'; readonly unitId: string; readonly col: number; readonly row: number }
  | { readonly kind: 'skill'; readonly unitId: string; readonly skillIndex: 0 | 1; readonly col: number; readonly row: number }
  | { readonly kind: 'cancel_skill'; readonly unitId: string }
  | {
      readonly kind: 'card'
      readonly cardId: ArenaUsableCardId
      readonly col: number
      readonly row: number
      readonly dir?: FacingDir
      readonly pairCol?: number
      readonly pairRow?: number
    }
  | { readonly kind: 'end_turn' }

export interface ArenaLegalAction {
  readonly id: string
  readonly label: string
  readonly action: ArenaAction
}

export interface ArenaUnitDelta {
  readonly unitId: string
  readonly name: string
  readonly team: 'ally' | 'enemy'
  readonly hpBefore: number
  readonly hpAfter: number
  readonly aliveBefore: boolean
  readonly aliveAfter: boolean
  readonly fromCol: number
  readonly fromRow: number
  readonly toCol: number
  readonly toRow: number
}

export interface ArenaShardDelta {
  readonly shardId: string
  readonly kind: ArenaShardKind
  readonly status: 'added' | 'removed' | 'changed'
  readonly fromCol?: number
  readonly fromRow?: number
  readonly toCol?: number
  readonly toRow?: number
  readonly facingBefore?: FacingDir
  readonly facingAfter?: FacingDir
}

export interface ArenaProjectedTelegraph {
  readonly unitId: string
  readonly beat: 1 | 2 | 3
  readonly telegraph: ArenaTelegraph
  readonly trace: ArenaTelegraphTrace
}

export interface ArenaActionResult {
  readonly valid: boolean
  readonly events: ArenaSimEvent[]
  readonly summary: string
}

export interface ArenaActionPreview {
  readonly valid: boolean
  readonly beforeState: ArenaState
  readonly afterState: ArenaState
  readonly events: ArenaSimEvent[]
  readonly summary: string
  readonly unitDeltas: ArenaUnitDelta[]
  readonly shardDeltas: ArenaShardDelta[]
  readonly projectedTelegraphs: ArenaProjectedTelegraph[]
}

export interface ArenaSnapshot {
  readonly turn: number
  readonly phase: ArenaPhase
  readonly ap: number
  readonly maxAp: number
  readonly usedCardsThisTurn: ArenaUsableCardId[]
  readonly prismTwistsUsed: number
  readonly selectedHeroId: string | null
  readonly nextShardSeq: number
  readonly units: ArenaUnit[]
  readonly shards: ArenaShard[]
  readonly allowedSkillIndices?: readonly (0 | 1)[]
  readonly usableCardIds?: readonly ArenaUsableCardId[]
  readonly perksByHero?: Readonly<Record<ArenaHeroKey, string | null>>
  readonly relicsByHero?: Readonly<Record<ArenaHeroKey, string | null>>
  readonly stageId?: string | null
  readonly pocketPrismFreeUsed?: boolean
  readonly windCharmFirstGaleUsed?: boolean
  readonly swiftBeaconUsedThisTurn?: boolean
}

export interface ArenaRestartBase {
  readonly cells: GridCell[][]
  readonly units: ArenaUnit[]
  readonly shards: ArenaShard[]
  readonly selectedHeroId: string | null
  readonly nextShardSeq: number
}

export interface ArenaState {
  readonly presetIndex: 0 | 1 | 2 | 3
  readonly presetId: ArenaPresetId
  readonly title: string
  readonly subtitle: string
  readonly biome: BiomeId
  readonly cols: number
  readonly rows: number
  readonly cells: GridCell[][]
  turn: number
  phase: ArenaPhase
  ap: number
  maxAp: number
  usedCardsThisTurn: ArenaUsableCardId[]
  prismTwistsUsed: number
  selectedHeroId: string | null
  nextShardSeq: number
  units: ArenaUnit[]
  shards: ArenaShard[]
  undoStack: ArenaSnapshot[]
  turnStartSnapshot: ArenaSnapshot
  allowedSkillIndices: readonly (0 | 1)[]
  usableCardIds: readonly ArenaUsableCardId[]
  perksByHero: Readonly<Record<ArenaHeroKey, string | null>>
  relicsByHero: Readonly<Record<ArenaHeroKey, string | null>>
  stageId: string | null
  pocketPrismFreeUsed: boolean
  windCharmFirstGaleUsed: boolean
  swiftBeaconUsedThisTurn: boolean
  readonly restartBase: ArenaRestartBase
}

export interface HeroTemplate {
  readonly key: ArenaHeroKey
  readonly id: string
  readonly name: string
  readonly heroId: HeroClassId
  readonly maxHp: number
  readonly move: number
}

export const HERO_TEMPLATES: Readonly<Record<ArenaHeroKey, HeroTemplate>> = {
  aldric: { key: 'aldric', id: 'hero_aldric', name: 'Aldric', heroId: 'knight', maxHp: 6, move: 3 },
  vesper: { key: 'vesper', id: 'hero_vesper', name: 'Vesper', heroId: 'mage', maxHp: 5, move: 3 },
  lyra: { key: 'lyra', id: 'hero_lyra', name: 'Lyra', heroId: 'archer', maxHp: 5, move: 3 }
}

export const ARENA_HERO_SKILLS: Readonly<Record<ArenaHeroKey, readonly [ArenaSkillSpec, ArenaSkillSpec]>> = {
  aldric: [
    {
      id: 'shield_ram',
      index: 0,
      beat: 2,
      name: 'Shield Ram',
      desc: 'Beat 2 · Range 1. Deal 1 DMG and push target 2 tiles (slides Shards cleanly).',
      range: 1,
      damage: 1
    },
    {
      id: 'strike',
      index: 1,
      beat: 1,
      name: 'Strike',
      desc: 'Beat 1 · Range 1. Fast 2 DMG hit, shatter Pulse Shards, or rotate Prism Shards 90° CW.',
      range: 1,
      damage: 2
    }
  ],
  vesper: [
    {
      id: 'meteor',
      index: 0,
      beat: 2,
      name: 'Meteor',
      desc: 'Beat 2 · Range 3. Heavy center 1 DMG (or trigger Shard) + radial Push 1 on 4 adjacent tiles.',
      range: 3,
      damage: 1
    },
    {
      id: 'gravity_well',
      index: 1,
      beat: 2,
      name: 'Gravity Well',
      desc: 'Beat 2 · Range 3. Radial Pull 1 inward on all 4 orthogonal adjacent tiles toward center.',
      range: 3,
      damage: 0
    }
  ],
  lyra: [
    {
      id: 'kinetic_shot',
      index: 0,
      beat: 1,
      name: 'Kinetic Shot',
      desc: 'Beat 1 · Range 4 cardinal beam (bends 90° through Prisms). Fast 1 DMG + Push 1 along final beam.',
      range: 4,
      damage: 1
    },
    {
      id: 'beacon_swap',
      index: 1,
      beat: 1,
      name: 'Beacon Swap',
      desc: 'Beat 1 · Range 3. Fast swap positions with any living ally or Shard at the target tile.',
      range: 3,
      damage: 0
    }
  ]
}

export const ARENA_CARDS: readonly ArenaCardSpec[] = [
  {
    id: 'deploy_prism',
    name: 'Deploy Prism',
    cost: 1,
    desc: 'Place a Prism Shard on an empty walkable tile within range 4 of any hero.',
    needsDir: false
  },
  {
    id: 'deploy_pulse',
    name: 'Deploy Pulse',
    cost: 1,
    desc: 'Place an explosive Pulse Shard on an empty walkable tile within range 4 of any hero.',
    needsDir: false
  },
  {
    id: 'gale_shift',
    name: 'Gale Shift',
    cost: 1,
    desc: 'Range 4. Slide an ally or Shard 2 tiles, or nudge an enemy 1 tile in a cardinal direction.',
    needsDir: true
  },
  {
    id: 'prism_twist',
    name: 'Prism Twist',
    cost: 0,
    desc: 'Rotate any Prism Shard on the board 90° clockwise.',
    needsDir: false
  }
]

export const ARENA_CARD_BY_ID: Readonly<Record<ArenaCardId, ArenaCardSpec>> = {
  deploy_prism: ARENA_CARDS[0],
  deploy_pulse: ARENA_CARDS[1],
  gale_shift: ARENA_CARDS[2],
  prism_twist: ARENA_CARDS[3]
}

export const ARENA_PACK_CARDS: readonly ArenaPackCardSpec[] = [
  {
    id: 'twin_twist',
    name: 'Twin Twist',
    cost: 1,
    desc: 'Rotate ALL Prism Shards on the board 90° clockwise at once.',
    needsDir: false
  },
  {
    id: 'phase_swap',
    name: 'Phase Swap',
    cost: 1,
    desc: 'Swap any two allies, or an ally and a Shard, anywhere on the board.',
    needsDir: false
  },
  {
    id: 'aftershock',
    name: 'Aftershock',
    cost: 1,
    desc: 'Push any enemy 1 tile in a chosen cardinal direction and deal 1 DMG.',
    needsDir: true
  },
  {
    id: 'shatter_command',
    name: 'Shatter Command',
    cost: 1,
    desc: 'Remotely detonate any Pulse Shard on the board.',
    needsDir: false
  }
]

export const ARENA_USABLE_CARDS: readonly ArenaUsableCardSpec[] = [
  ...ARENA_CARDS,
  ...ARENA_PACK_CARDS
]

export const ARENA_USABLE_CARD_BY_ID: Readonly<Record<ArenaUsableCardId, ArenaUsableCardSpec>> = {
  deploy_prism: ARENA_CARDS[0],
  deploy_pulse: ARENA_CARDS[1],
  gale_shift: ARENA_CARDS[2],
  prism_twist: ARENA_CARDS[3],
  twin_twist: ARENA_PACK_CARDS[0],
  phase_swap: ARENA_PACK_CARDS[1],
  aftershock: ARENA_PACK_CARDS[2],
  shatter_command: ARENA_PACK_CARDS[3]
}

export const ARENA_DEFAULT_SKILL_INDICES: readonly (0 | 1)[] = [0, 1]
export const ARENA_DEFAULT_USABLE_CARD_IDS: readonly ArenaUsableCardId[] = [
  'deploy_prism',
  'deploy_pulse',
  'gale_shift',
  'prism_twist'
]

export function createEmptyHeroTextRecord(): Record<ArenaHeroKey, string | null> {
  return { aldric: null, vesper: null, lyra: null }
}

export function cloneHeroTextRecord(
  record: Readonly<Record<ArenaHeroKey, string | null>>
): Record<ArenaHeroKey, string | null> {
  return { aldric: record.aldric, vesper: record.vesper, lyra: record.lyra }
}

export const ARENA_PRESETS: readonly [ArenaPresetSpec, ArenaPresetSpec, ArenaPresetSpec, ArenaPresetSpec] = [
  {
    index: 0,
    id: 'causeway',
    title: 'The Broken Causeway',
    subtitle: 'Elevated ridge, river chasms, and a Prism rail trap',
    biome: 'meadow',
    cols: ARENA_COLS,
    rows: ARENA_ROWS,
    terrain: [
      ['void', 'water', 'hill', 'hill', 'hill', 'water', 'void'],
      ['void', 'water', 'hill', 'hill', 'hill', 'water', 'void'],
      ['water', 'water', 'bridge', 'bridge', 'stone', 'grass', 'water'],
      ['grass', 'grass', 'stone', 'stone', 'stone', 'grass', 'water'],
      ['grass', 'grass', 'grass', 'stone', 'stone', 'grass', 'water'],
      ['void', 'grass', 'grass', 'grass', 'grass', 'void', 'void']
    ],
    heights: [
      [-1, 0, 2, 2, 2, 0, -1],
      [-1, 0, 1, 1, 1, 0, -1],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [-1, 0, 0, 0, 0, -1, -1]
    ],
    heroes: [
      { key: 'aldric', col: 3, row: 3, facing: 'n' },
      { key: 'lyra', col: 2, row: 3, facing: 'n' },
      { key: 'vesper', col: 2, row: 4, facing: 'e' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 7,
        beat: 1,
        col: 3,
        row: 2,
        facing: 's',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 3,
        telegraphDir: 's'
      },
      {
        id: 'enemy_2',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 5,
        beat: 2,
        col: 4,
        row: 0,
        facing: 's',
        telegraphKind: 'line',
        telegraphTargetCol: 4,
        telegraphTargetRow: 1,
        telegraphDir: 's'
      },
      {
        id: 'enemy_3',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 6,
        beat: 3,
        col: 5,
        row: 3,
        facing: 'w',
        telegraphKind: 'aoe',
        telegraphTargetCol: 2,
        telegraphTargetRow: 3,
        telegraphDir: 'w'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 4, row: 4, facing: 'w' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 3, row: 0, facing: 's' }
    ]
  },
  {
    index: 1,
    id: 'prism_bastion',
    title: 'Prism Bastion',
    subtitle: 'Double 90° frost refraction and Pulse domino terraces',
    biome: 'frost',
    cols: ARENA_COLS,
    rows: ARENA_ROWS,
    terrain: [
      ['void', 'void', 'snow', 'snow', 'snow', 'void', 'void'],
      ['void', 'stone', 'ice', 'stone', 'ice', 'stone', 'void'],
      ['void', 'stone', 'ice', 'stone', 'ice', 'stone', 'void'],
      ['water', 'stone', 'ice', 'stone', 'ice', 'stone', 'water'],
      ['water', 'stone', 'stone', 'stone', 'stone', 'stone', 'water'],
      ['void', 'void', 'stone', 'stone', 'stone', 'void', 'void']
    ],
    heights: [
      [-1, -1, 2, 2, 2, -1, -1],
      [-1, 1, 1, 1, 1, 1, -1],
      [-1, 1, 1, 1, 1, 1, -1],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [-1, -1, 0, 0, 0, -1, -1]
    ],
    heroes: [
      { key: 'aldric', col: 5, row: 3, facing: 'n' },
      { key: 'vesper', col: 2, row: 4, facing: 'n' },
      { key: 'lyra', col: 3, row: 4, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 5,
        beat: 1,
        col: 3,
        row: 0,
        facing: 's',
        telegraphKind: 'line',
        telegraphTargetCol: 3,
        telegraphTargetRow: 1,
        telegraphDir: 's'
      },
      {
        id: 'enemy_2',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 7,
        beat: 2,
        col: 5,
        row: 2,
        facing: 's',
        telegraphKind: 'melee',
        telegraphTargetCol: 5,
        telegraphTargetRow: 3,
        telegraphDir: 's'
      },
      {
        id: 'enemy_3',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 6,
        beat: 3,
        col: 1,
        row: 2,
        facing: 's',
        telegraphKind: 'aoe',
        telegraphTargetCol: 3,
        telegraphTargetRow: 4,
        telegraphDir: 's'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 3, row: 3, facing: 'w' },
      { id: 'shard_prism_2', kind: 'prism', col: 2, row: 3, facing: 's' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 2, row: 2, facing: 's' }
    ]
  },
  {
    index: 2,
    id: 'caldera_drop',
    title: 'Caldera Drop',
    subtitle: 'Multi-tier volcanic cliffs, downhill bowling, and Meteor scatters',
    biome: 'volcano',
    cols: ARENA_COLS,
    rows: ARENA_ROWS,
    terrain: [
      ['lava', 'darkstone', 'darkstone', 'darkstone', 'darkstone', 'darkstone', 'lava'],
      ['lava', 'stone', 'stone', 'stone', 'stone', 'stone', 'lava'],
      ['lava', 'darkstone', 'darkstone', 'bridge', 'darkstone', 'darkstone', 'lava'],
      ['lava', 'lava', 'stone', 'stone', 'stone', 'lava', 'lava'],
      ['void', 'darkstone', 'stone', 'stone', 'stone', 'darkstone', 'void'],
      ['void', 'void', 'stone', 'stone', 'stone', 'void', 'void']
    ],
    heights: [
      [0, 2, 2, 2, 2, 2, 0],
      [0, 1, 1, 1, 1, 1, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [-1, 0, 0, 0, 0, 0, -1],
      [-1, -1, 0, 0, 0, -1, -1]
    ],
    heroes: [
      { key: 'aldric', col: 3, row: 3, facing: 'n' },
      { key: 'lyra', col: 2, row: 3, facing: 'n' },
      { key: 'vesper', col: 4, row: 4, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 7,
        beat: 1,
        col: 3,
        row: 2,
        facing: 's',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 3,
        telegraphDir: 's'
      },
      {
        id: 'enemy_2',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 5,
        beat: 2,
        col: 5,
        row: 0,
        facing: 's',
        telegraphKind: 'line',
        telegraphTargetCol: 5,
        telegraphTargetRow: 1,
        telegraphDir: 's'
      },
      {
        id: 'enemy_3',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 6,
        beat: 3,
        col: 1,
        row: 0,
        facing: 's',
        telegraphKind: 'aoe',
        telegraphTargetCol: 2,
        telegraphTargetRow: 3,
        telegraphDir: 's'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 5, row: 4, facing: 'w' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 2, row: 0, facing: 's' },
      { id: 'shard_pulse_2', kind: 'pulse', col: 4, row: 0, facing: 's' }
    ]
  },
  {
    index: 3,
    id: 'prism_gambit',
    title: 'The Prism Gambit',
    subtitle: 'Resist the flashy Meteor bait — quiet Pulse setup, Gravity chain, and 90° Throne beam refraction',
    biome: 'throne',
    cols: ARENA_COLS,
    rows: ARENA_ROWS,
    terrain: [
      ['pillar', 'pillar', 'pillar', 'void', 'void', 'void', 'pillar'],
      ['darkstone', 'darkstone', 'darkstone', 'void', 'void', 'darkstone', 'stone'],
      ['pillar', 'pillar', 'void', 'void', 'pillar', 'darkstone', 'pillar'],
      ['void', 'void', 'void', 'pillar', 'darkstone', 'darkstone', 'darkstone'],
      ['void', 'void', 'void', 'void', 'pillar', 'stone', 'pillar'],
      ['void', 'stone', 'stone', 'void', 'stone', 'stone', 'void']
    ],
    heights: [
      [2, 2, 2, -1, -1, -1, 2],
      [2, 2, 2, -1, -1, 2, 0],
      [2, 2, -1, -1, 2, 2, 2],
      [-1, -1, -1, 2, 2, 2, 2],
      [-1, -1, -1, -1, 2, 0, 2],
      [-1, 0, 0, -1, 0, 0, -1]
    ],
    heroes: [
      { key: 'vesper', col: 6, row: 1, facing: 'w' },
      { key: 'lyra', col: 4, row: 5, facing: 'e' },
      { key: 'aldric', col: 2, row: 5, facing: 'e' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 6,
        beat: 1,
        col: 0,
        row: 1,
        facing: 'e',
        telegraphKind: 'line',
        telegraphTargetCol: 1,
        telegraphTargetRow: 1,
        telegraphDir: 'e'
      },
      {
        id: 'enemy_2',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 7,
        beat: 2,
        col: 6,
        row: 3,
        facing: 'n',
        telegraphKind: 'aoe',
        telegraphTargetCol: 6,
        telegraphTargetRow: 1,
        telegraphDir: 'n'
      },
      {
        id: 'enemy_3',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 7,
        beat: 3,
        col: 5,
        row: 1,
        facing: 'e',
        telegraphKind: 'melee',
        telegraphTargetCol: 6,
        telegraphTargetRow: 1,
        telegraphDir: 'e'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 5, row: 5, facing: 'n' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 5, row: 2, facing: 's' }
    ]
  }
]

export function rotateFacingCW(dir: FacingDir): FacingDir {
  if (dir === 'n') return 'e'
  if (dir === 'e') return 's'
  if (dir === 's') return 'w'
  return 'n'
}

export function oppositeFacing(dir: FacingDir): FacingDir {
  if (dir === 'n') return 's'
  if (dir === 's') return 'n'
  if (dir === 'e') return 'w'
  return 'e'
}

export function refractBeamDirection(inDir: FacingDir, prismFacing: FacingDir): FacingDir {
  if (prismFacing !== inDir && prismFacing !== oppositeFacing(inDir)) {
    return prismFacing
  }
  return rotateFacingCW(inDir)
}

