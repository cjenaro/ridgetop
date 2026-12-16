import {
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_MAX_AP
} from './arena-sim.ts'
import type {
  ArenaCardId,
  ArenaHeroKey,
  ArenaPresetEnemySpawn,
  ArenaPresetHeroSpawn,
  ArenaPresetId,
  ArenaPresetShardSpawn,
  ArenaShard,
  ArenaSnapshot,
  ArenaState,
  ArenaUnit
} from './arena-sim.ts'
import {
  facingToYaw,
  gridToWorld,
  terrainElevation,
  terrainWalkable
} from './types.ts'
import type {
  BiomeId,
  GridCell,
  HeroClassId,
  TileTerrain,
  WorldRegionId
} from './types.ts'

export type ArenaCampaignStageIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6
export type ArenaCampaignCurveBand =
  | 'teaching'
  | 'intermediate'
  | 'challenge'
  | 'catharsis'
  | 'gambit'
export type ArenaCampaignPackId = 'prism_pack' | 'seismic_pack' | 'tempest_pack'

export interface ArenaCampaignStageSpec {
  readonly stageIndex: ArenaCampaignStageIndex
  readonly stageId: string
  readonly region: WorldRegionId
  readonly title: string
  readonly subtitle: string
  readonly curveBand: ArenaCampaignCurveBand
  readonly mechanicIntroTitle: string
  readonly mechanicIntroTip: string
  readonly unlockedHeroes: readonly ArenaHeroKey[]
  readonly allowedSkillIndices: readonly (0 | 1)[]
  readonly allowedCards: readonly ArenaCardId[]
  readonly rewardGold: number
  readonly rewardPackId?: ArenaCampaignPackId
  readonly biome: BiomeId
  readonly cols: number
  readonly rows: number
  readonly terrain: readonly (readonly TileTerrain[])[]
  readonly heights: readonly (readonly number[])[]
  readonly heroes: readonly ArenaPresetHeroSpawn[]
  readonly enemies: readonly ArenaPresetEnemySpawn[]
  readonly shards: readonly ArenaPresetShardSpawn[]
}

interface CampaignHeroTemplate {
  readonly key: ArenaHeroKey
  readonly id: string
  readonly name: string
  readonly heroId: HeroClassId
  readonly maxHp: number
  readonly move: number
}

const CAMPAIGN_HERO_TEMPLATES: Readonly<Record<ArenaHeroKey, CampaignHeroTemplate>> = {
  aldric: { key: 'aldric', id: 'hero_aldric', name: 'Aldric', heroId: 'knight', maxHp: 6, move: 3 },
  vesper: { key: 'vesper', id: 'hero_vesper', name: 'Vesper', heroId: 'mage', maxHp: 5, move: 3 },
  lyra: { key: 'lyra', id: 'hero_lyra', name: 'Lyra', heroId: 'archer', maxHp: 5, move: 3 }
}

export const ARENA_CAMPAIGN_STAGES: readonly ArenaCampaignStageSpec[] = [
  {
    stageIndex: 0,
    stageId: 'border_watch',
    region: 'solis_vale',
    title: 'Border Watch',
    subtitle: 'Sunlit Meadow Outpost',
    curveBand: 'teaching',
    mechanicIntroTitle: 'Telegraphs & Shove Drops',
    mechanicIntroTip:
      'Enemy beats ① ② mark exact danger tiles before they strike. Move out of red lanes, then Shield Ram or Kinetic Shot foes off ledges and into water for instant KOs.',
    unlockedHeroes: ['aldric', 'lyra'],
    allowedSkillIndices: [0],
    allowedCards: [],
    rewardGold: 40,
    biome: 'meadow',
    cols: 7,
    rows: 6,
    terrain: [
      ['grass', 'grass', 'grass', 'hill', 'hill', 'water', 'water'],
      ['grass', 'grass', 'stone', 'stone', 'hill', 'water', 'water'],
      ['grass', 'grass', 'stone', 'stone', 'grass', 'water', 'water'],
      ['grass', 'grass', 'grass', 'stone', 'grass', 'grass', 'grass'],
      ['grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'grass'],
      ['void', 'grass', 'grass', 'grass', 'grass', 'grass', 'void']
    ],
    heights: [
      [0, 0, 0, 1, 1, 0, 0],
      [0, 0, 0, 1, 1, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [-1, 0, 0, 0, 0, 0, -1]
    ],
    heroes: [
      { key: 'aldric', col: 3, row: 2, facing: 'e' },
      { key: 'lyra', col: 4, row: 4, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 7,
        beat: 1,
        col: 4,
        row: 2,
        facing: 'w',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 2,
        telegraphDir: 'w'
      },
      {
        id: 'enemy_2',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 4,
        beat: 2,
        col: 4,
        row: 0,
        facing: 's',
        telegraphKind: 'line',
        telegraphTargetCol: 4,
        telegraphTargetRow: 1,
        telegraphDir: 's'
      }
    ],
    shards: []
  },
  {
    stageIndex: 1,
    stageId: 'miller_ford',
    region: 'solis_vale',
    title: "Millers' Ford",
    subtitle: 'Twin Creek Crossing',
    curveBand: 'teaching',
    mechanicIntroTitle: 'Meteor & Friendly Fire',
    mechanicIntroTip:
      'Meteor scatters all four adjacent tiles — allies included! Shove a Brute into an Archer beam lane and let the beat ① shot strike its own ally.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0],
    allowedCards: [],
    rewardGold: 60,
    biome: 'meadow',
    cols: 7,
    rows: 6,
    terrain: [
      ['grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'water'],
      ['grass', 'grass', 'stone', 'stone', 'grass', 'grass', 'water'],
      ['grass', 'grass', 'stone', 'stone', 'grass', 'grass', 'water'],
      ['grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'water'],
      ['grass', 'grass', 'grass', 'grass', 'grass', 'grass', 'water'],
      ['void', 'grass', 'grass', 'grass', 'grass', 'grass', 'void']
    ],
    heights: [
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0],
      [-1, 0, 0, 0, 0, 0, -1]
    ],
    heroes: [
      { key: 'aldric', col: 3, row: 2, facing: 'e' },
      { key: 'lyra', col: 4, row: 0, facing: 'w' },
      { key: 'vesper', col: 2, row: 3, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 4,
        beat: 2,
        col: 2,
        row: 1,
        facing: 's',
        telegraphKind: 'melee',
        telegraphTargetCol: 2,
        telegraphTargetRow: 2,
        telegraphDir: 's'
      },
      {
        id: 'enemy_2',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 3,
        beat: 1,
        col: 0,
        row: 0,
        facing: 'e',
        telegraphKind: 'line',
        telegraphTargetCol: 1,
        telegraphTargetRow: 0,
        telegraphDir: 'e'
      },
      {
        id: 'enemy_3',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 6,
        beat: 3,
        col: 5,
        row: 2,
        facing: 'w',
        telegraphKind: 'aoe',
        telegraphTargetCol: 4,
        telegraphTargetRow: 2,
        telegraphDir: 'w'
      }
    ],
    shards: []
  },
  {
    stageIndex: 2,
    stageId: 'sunken_bridge',
    region: 'silverfen',
    title: 'Sunken Bridge',
    subtitle: 'Misty River Crossing',
    curveBand: 'intermediate',
    mechanicIntroTitle: 'Pulse Shards & Gale Shift',
    mechanicIntroTip:
      'Gale Shift slides any unit or Shard two tiles. Detonating a Pulse Shard blasts all four neighbors — line up the target before setting it off.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0],
    allowedCards: ['gale_shift'],
    rewardGold: 80,
    rewardPackId: 'seismic_pack',
    biome: 'river',
    cols: 7,
    rows: 6,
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
      { id: 'shard_pulse_1', kind: 'pulse', col: 3, row: 0, facing: 's' }
    ]
  },
  {
    // pressureArchetype: prism-lane timing — overlapping crypt beats seal the center, and a 0-AP Prism Twist redirects the archer's lane into the Pulse, clearing both guards before the trapped Vesper takes the follow-up beat
    stageIndex: 3,
    stageId: 'lantern_crypt',
    region: 'ashen_catacombs',
    title: 'Lantern Crypt',
    subtitle: 'Torchlit Catacomb Vault',
    curveBand: 'intermediate',
    mechanicIntroTitle: 'Prism Bend & Twist',
    mechanicIntroTip:
      'Prism Twist rotates any Prism Shard 90° for 0 AP. Bend a Bone Archer beam into a foe or a Pulse Shard so the enemy fires the first shot.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0],
    allowedCards: ['gale_shift', 'prism_twist'],
    rewardGold: 105,
    rewardPackId: 'prism_pack',
    biome: 'crypt',
    cols: 7,
    rows: 6,
    terrain: [
      ['stone', 'stone', 'stone', 'stone', 'stone', 'stone', 'stone'],
      ['stone', 'stone', 'darkstone', 'pillar', 'stone', 'stone', 'stone'],
      ['stone', 'darkstone', 'darkstone', 'stone', 'darkstone', 'darkstone', 'stone'],
      ['stone', 'stone', 'stone', 'stone', 'stone', 'pillar', 'stone'],
      ['stone', 'darkstone', 'pillar', 'darkstone', 'darkstone', 'darkstone', 'stone'],
      ['stone', 'stone', 'stone', 'stone', 'stone', 'stone', 'stone']
    ],
    heights: [
      [1, 1, 1, 1, 1, 1, 1],
      [2, 3, 4, 0, 4, 3, 2],
      [1, 4, 4, 1, 4, 4, 1],
      [1, 1, 2, 2, 1, 0, 2],
      [1, 2, 0, 4, 4, 4, 3],
      [1, 1, 1, 1, 1, 1, 1]
    ],
    heroes: [
      { key: 'aldric', col: 6, row: 2, facing: 'n' },
      { key: 'lyra', col: 3, row: 5, facing: 'n' },
      { key: 'vesper', col: 4, row: 3, facing: 'w' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 7,
        beat: 1,
        col: 0,
        row: 2,
        facing: 'e',
        telegraphKind: 'line',
        telegraphTargetCol: 1,
        telegraphTargetRow: 2,
        telegraphDir: 'e'
      },
      {
        id: 'enemy_2',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 3,
        beat: 2,
        col: 2,
        row: 3,
        facing: 'e',
        telegraphKind: 'melee',
        telegraphTargetCol: 3,
        telegraphTargetRow: 3,
        telegraphDir: 'e'
      },
      {
        id: 'enemy_3',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 3,
        beat: 3,
        col: 3,
        row: 4,
        facing: 'w',
        telegraphKind: 'aoe',
        telegraphTargetCol: 5,
        telegraphTargetRow: 5,
        telegraphDir: 'w'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 3, row: 2, facing: 'n' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 3, row: 3, facing: 's' }
    ]
  },
  {
    // pressureArchetype: terrace decoy chain — split frost ledges force Gale Shift and Gravity Well grouping around the central pool, and detonating the wrong Pulse to set up a chain exposes trapped Vesper to the finishing beat
    stageIndex: 4,
    stageId: 'frostspire_pass',
    region: 'frostspire',
    title: 'Frostspire Pass',
    subtitle: 'Glacial Alpine Ridge',
    curveBand: 'challenge',
    mechanicIntroTitle: 'Strike, Gravity Well & Beacon Swap',
    mechanicIntroTip:
      'All Skill 2 abilities and four Tactic Cards are now open. Pull foes together with Gravity Well, swap with a Shard via Beacon Swap, and Deploy your own Prisms and Pulses.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0, 1],
    allowedCards: ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist'],
    rewardGold: 135,
    rewardPackId: 'prism_pack',
    biome: 'frost',
    cols: 7,
    rows: 6,
    terrain: [
      ['snow', 'snow', 'snow', 'snow', 'snow', 'snow', 'snow'],
      ['stone', 'snow', 'ice', 'snow', 'snow', 'snow', 'snow'],
      ['snow', 'snow', 'snow', 'water', 'pillar', 'snow', 'ice'],
      ['snow', 'snow', 'ice', 'pillar', 'snow', 'pillar', 'stone'],
      ['snow', 'snow', 'snow', 'ice', 'snow', 'snow', 'pillar'],
      ['snow', 'snow', 'stone', 'snow', 'ice', 'snow', 'snow']
    ],
    heights: [
      [2, 2, 2, 1, 1, 1, 1],
      [2, 2, 1, 1, 1, 1, 1],
      [1, 1, 0, 0, 0, 1, 2],
      [1, 1, 1, 0, 1, 0, 2],
      [1, 1, 1, 1, 1, 1, 0],
      [1, 1, 0, 1, 2, 1, 1]
    ],
    heroes: [
      { key: 'aldric', col: 1, row: 5, facing: 'n' },
      { key: 'lyra', col: 6, row: 5, facing: 'n' },
      { key: 'vesper', col: 4, row: 3, facing: 'n' }
    ],
    enemies: [
      {
        id: 'enemy_1',
        enemyId: 'bone_archer',
        name: 'Bone Archer',
        hp: 7,
        beat: 2,
        col: 2,
        row: 2,
        facing: 'w',
        telegraphKind: 'line',
        telegraphTargetCol: 1,
        telegraphTargetRow: 2,
        telegraphDir: 'w'
      },
      {
        id: 'enemy_2',
        enemyId: 'ember_pyromancer',
        name: 'Ember Pyromancer',
        hp: 4,
        beat: 1,
        col: 1,
        row: 0,
        facing: 's',
        telegraphKind: 'aoe',
        telegraphTargetCol: 4,
        telegraphTargetRow: 3,
        telegraphDir: 's'
      },
      {
        id: 'enemy_3',
        enemyId: 'orc_brute',
        name: 'Orc Brute',
        hp: 5,
        beat: 3,
        col: 5,
        row: 4,
        facing: 'w',
        telegraphKind: 'melee',
        telegraphTargetCol: 4,
        telegraphTargetRow: 4,
        telegraphDir: 'w'
      }
    ],
    shards: [
      { id: 'shard_prism_1', kind: 'prism', col: 0, row: 1, facing: 'w' },
      { id: 'shard_pulse_1', kind: 'pulse', col: 4, row: 4, facing: 's' }
    ]
  },
  {
    stageIndex: 5,
    stageId: 'obsidian_gate',
    region: 'emberwaste',
    title: 'Obsidian Gate',
    subtitle: 'Volcanic Ember Bastion',
    curveBand: 'catharsis',
    mechanicIntroTitle: 'Caldera Catharsis',
    mechanicIntroTip:
      'Chain downhill cliff drops for bonus momentum, then set off Pulse Shards for a multi-tier domino wipe. Every hero skill and Tactic Card is in play — enjoy the fireworks.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0, 1],
    allowedCards: ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist'],
    rewardGold: 180,
    rewardPackId: 'seismic_pack',
    biome: 'volcano',
    cols: 7,
    rows: 6,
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
    // pressureArchetype: quiet-gambit rescue — greed kills here, so turn one is a zero-damage Prism Twist and Deploy setup before the Gravity-Well beam-refraction rescue chain
    stageIndex: 6,
    stageId: 'eclipse_throne',
    region: 'eclipse_dominion',
    title: 'Eclipse Throne',
    subtitle: 'Boss: Archon Malakor',
    curveBand: 'gambit',
    mechanicIntroTitle: 'The Prism Gambit',
    mechanicIntroTip:
      'Greed kills here. Open with a quiet 0-damage setup turn using Prism Twist and Deployed Shards, then spring a multi-step Gravity-Well and beam-refraction chain that leaves all heroes standing.',
    unlockedHeroes: ['aldric', 'lyra', 'vesper'],
    allowedSkillIndices: [0, 1],
    allowedCards: ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist'],
    rewardGold: 260,
    rewardPackId: 'tempest_pack',
    biome: 'throne',
    cols: 7,
    rows: 6,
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

const campaignStageById: Record<string, ArenaCampaignStageSpec> = {}
for (const stage of ARENA_CAMPAIGN_STAGES) {
  campaignStageById[stage.stageId] = stage
}

export const ARENA_CAMPAIGN_STAGE_BY_ID: Readonly<Record<string, ArenaCampaignStageSpec>> =
  campaignStageById

export function getArenaCampaignStage(stageIdOrIndex: string | number): ArenaCampaignStageSpec {
  if (typeof stageIdOrIndex === 'number') {
    for (const stage of ARENA_CAMPAIGN_STAGES) {
      if (stage.stageIndex === stageIdOrIndex) return stage
    }
  } else {
    const stage = ARENA_CAMPAIGN_STAGE_BY_ID[stageIdOrIndex]
    if (stage) return stage
  }
  throw new Error(`Unknown Shard-Tactics campaign stage: ${String(stageIdOrIndex)}`)
}

export function isArenaCampaignStageUnlocked(
  clearedIds: readonly string[],
  stageId: string
): boolean {
  const stage = ARENA_CAMPAIGN_STAGE_BY_ID[stageId]
  if (!stage) return false
  if (stage.stageIndex === 0) return true
  const previous = getArenaCampaignStage(stage.stageIndex - 1)
  return clearedIds.includes(previous.stageId)
}

export function getNextArenaCampaignStage(clearedIds: readonly string[]): ArenaCampaignStageSpec {
  let fallback = ARENA_CAMPAIGN_STAGES[0]
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    fallback = stage
    if (!clearedIds.includes(stage.stageId)) return stage
  }
  return fallback
}

function resolveCampaignStage(
  stage: ArenaCampaignStageSpec | string | number
): ArenaCampaignStageSpec {
  if (typeof stage === 'string' || typeof stage === 'number') {
    return getArenaCampaignStage(stage)
  }
  return stage
}

export function getStageAllowedSkills(
  stage: ArenaCampaignStageSpec | string | number
): readonly (0 | 1)[] {
  return resolveCampaignStage(stage).allowedSkillIndices
}

export function getStageAllowedCards(
  stage: ArenaCampaignStageSpec | string | number
): readonly ArenaCardId[] {
  return resolveCampaignStage(stage).allowedCards
}

function campaignPresetIndex(stageIndex: ArenaCampaignStageIndex): 0 | 1 | 2 | 3 {
  if (stageIndex === 4) return 1
  if (stageIndex === 5) return 2
  if (stageIndex === 6) return 3
  return 0
}

function campaignPresetId(stageIndex: ArenaCampaignStageIndex): ArenaPresetId {
  if (stageIndex === 4) return 'prism_bastion'
  if (stageIndex === 5) return 'caldera_drop'
  if (stageIndex === 6) return 'prism_gambit'
  return 'causeway'
}

function buildCampaignCells(stage: ArenaCampaignStageSpec): GridCell[][] {
  const cells: GridCell[][] = []
  for (let row = 0; row < stage.rows; row++) {
    const rowCells: GridCell[] = []
    for (let col = 0; col < stage.cols; col++) {
      const terrain = stage.terrain[row]?.[col] ?? 'stone'
      const rawHeight = stage.heights[row]?.[col] ?? 0
      const heightLevel = terrain === 'void' ? -1 : rawHeight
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

function cloneCampaignShard(shard: ArenaShard): ArenaShard {
  return {
    id: shard.id,
    kind: shard.kind,
    col: shard.col,
    row: shard.row,
    facing: shard.facing
  }
}

function cloneCampaignUnit(unit: ArenaUnit): ArenaUnit {
  return {
    id: unit.id,
    team: unit.team,
    name: unit.name,
    heroKey: unit.heroKey,
    heroId: unit.heroId,
    enemyId: unit.enemyId,
    col: unit.col,
    row: unit.row,
    x: unit.x,
    y: unit.y,
    z: unit.z,
    facing: unit.facing,
    yaw: unit.yaw,
    hp: unit.hp,
    maxHp: unit.maxHp,
    move: unit.move,
    alive: unit.alive,
    moved: unit.moved,
    acted: unit.acted,
    beat: unit.beat,
    telegraphKind: unit.telegraphKind,
    telegraphDamage: unit.telegraphDamage,
    telegraph: unit.telegraph
      ? {
          sourceUnitId: unit.telegraph.sourceUnitId,
          beat: unit.telegraph.beat,
          kind: unit.telegraph.kind,
          damage: unit.telegraph.damage,
          targetCol: unit.telegraph.targetCol,
          targetRow: unit.telegraph.targetRow,
          dir: unit.telegraph.dir
        }
      : undefined
  }
}

function captureCampaignSnapshot(state: ArenaState): ArenaSnapshot {
  return {
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    maxAp: state.maxAp,
    usedCardsThisTurn: [...state.usedCardsThisTurn],
    prismTwistsUsed: state.prismTwistsUsed,
    selectedHeroId: state.selectedHeroId,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map(cloneCampaignUnit),
    shards: state.shards.map(cloneCampaignShard),
    allowedSkillIndices: [...state.allowedSkillIndices],
    usableCardIds: [...state.usableCardIds],
    perksByHero: { ...state.perksByHero },
    relicsByHero: { ...state.relicsByHero },
    stageId: state.stageId,
    pocketPrismFreeUsed: state.pocketPrismFreeUsed,
    windCharmFirstGaleUsed: state.windCharmFirstGaleUsed
  }
}

export function createArenaStateForCampaignStage(stageIdOrIndex: string | number): ArenaState {
  const stage = getArenaCampaignStage(stageIdOrIndex)
  const cells = buildCampaignCells(stage)

  const units: ArenaUnit[] = []
  for (const heroSpawn of stage.heroes) {
    const template = CAMPAIGN_HERO_TEMPLATES[heroSpawn.key]
    const cell = cells[heroSpawn.row]?.[heroSpawn.col]
    const elevation = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(heroSpawn.col, heroSpawn.row, elevation, stage.cols, stage.rows)
    units.push({
      id: template.id,
      team: 'ally',
      name: template.name,
      heroKey: template.key,
      heroId: template.heroId,
      col: heroSpawn.col,
      row: heroSpawn.row,
      x,
      y,
      z,
      facing: heroSpawn.facing,
      yaw: facingToYaw(heroSpawn.facing),
      hp: template.maxHp,
      maxHp: template.maxHp,
      move: template.move,
      alive: true,
      moved: false,
      acted: false
    })
  }

  for (const enemySpawn of stage.enemies) {
    const cell = cells[enemySpawn.row]?.[enemySpawn.col]
    const elevation = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(enemySpawn.col, enemySpawn.row, elevation, stage.cols, stage.rows)
    units.push({
      id: enemySpawn.id,
      team: 'enemy',
      name: enemySpawn.name,
      enemyId: enemySpawn.enemyId,
      col: enemySpawn.col,
      row: enemySpawn.row,
      x,
      y,
      z,
      facing: enemySpawn.facing,
      yaw: facingToYaw(enemySpawn.facing),
      hp: enemySpawn.hp,
      maxHp: enemySpawn.hp,
      move: 2,
      alive: true,
      moved: false,
      acted: false,
      beat: enemySpawn.beat,
      telegraphKind: enemySpawn.telegraphKind,
      telegraphDamage: ARENA_ENEMY_TELEGRAPH_DMG,
      telegraph: {
        sourceUnitId: enemySpawn.id,
        beat: enemySpawn.beat,
        kind: enemySpawn.telegraphKind,
        damage: ARENA_ENEMY_TELEGRAPH_DMG,
        targetCol: enemySpawn.telegraphTargetCol,
        targetRow: enemySpawn.telegraphTargetRow,
        dir: enemySpawn.telegraphDir
      }
    })
  }

  const shards: ArenaShard[] = stage.shards.map((shardSpawn) => ({
    id: shardSpawn.id,
    kind: shardSpawn.kind,
    col: shardSpawn.col,
    row: shardSpawn.row,
    facing: shardSpawn.facing
  }))

  const selectedHeroId = units[0]?.id ?? null
  const nextShardSeq = shards.length + 1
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
    presetIndex: campaignPresetIndex(stage.stageIndex),
    presetId: campaignPresetId(stage.stageIndex),
    title: stage.title,
    subtitle: stage.subtitle,
    biome: stage.biome,
    cols: stage.cols,
    rows: stage.rows,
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
    allowedSkillIndices: [...stage.allowedSkillIndices],
    usableCardIds: [...stage.allowedCards],
    perksByHero: { aldric: null, vesper: null, lyra: null },
    relicsByHero: { aldric: null, vesper: null, lyra: null },
    stageId: stage.stageId,
    pocketPrismFreeUsed: false,
    windCharmFirstGaleUsed: false,
    restartBase: {
      cells: cells.map((row) => row.map((cell) => ({ ...cell }))),
      units: units.map(cloneCampaignUnit),
      shards: shards.map(cloneCampaignShard),
      selectedHeroId,
      nextShardSeq
    }
  }
  state.turnStartSnapshot = captureCampaignSnapshot(state)
  return state
}
