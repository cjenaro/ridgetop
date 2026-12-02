import { HERO_SPECS } from './data.ts'
import type {
  GameState,
  HeroClassId,
  HeroStarTier,
  HeroSubSpecId,
  HeroTier4SpecId,
  OwnedHeroCard,
  SkillSpec
} from './types.ts'

export interface HeroSubSpecStatBonus {
  readonly hp?: number
  readonly atk?: number
  readonly def?: number
  readonly speed?: number
  readonly move?: number
  readonly range?: number
  readonly crit?: number
  readonly lifesteal?: number
}

export interface HeroSubSpec {
  readonly id: HeroSubSpecId
  readonly heroId: HeroClassId
  readonly title: string
  readonly roleTag: string
  readonly summary: string
  readonly statSummary: string
  readonly accentHex: string
  readonly bonuses: HeroSubSpecStatBonus
  readonly ultimate: SkillSpec
}

export interface HeroTier4Spec {
  readonly id: HeroTier4SpecId
  readonly heroId: HeroClassId
  readonly parentSubSpecId: HeroSubSpecId
  readonly title: string
  readonly roleTag: string
  readonly summary: string
  readonly statSummary: string
  readonly accentHex: string
  readonly bonuses: HeroSubSpecStatBonus
  readonly ultimate: SkillSpec
}

export const HERO_SUB_SPECS: Record<HeroClassId, readonly [HeroSubSpec, HeroSubSpec]> = {
  knight: [
    {
      id: 'knight_templar',
      heroId: 'knight',
      title: 'Templar',
      roleTag: 'Holy Vanguard',
      summary: 'Cross cleave, +22 Shield & heals self + adjacent allies 16 HP.',
      statSummary: '+12 HP · +2 DEF',
      accentHex: '#ffdf6e',
      bonuses: { hp: 12, def: 2 },
      ultimate: {
        id: 'aegis_judgment',
        name: 'Aegis Judgment',
        tier: 3,
        desc: 'Holy cross cleave (150% ATK), +22 Shield & heals self & adjacent allies 16 HP.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.5,
        flatBonus: 8,
        healAmount: 16,
        shieldAmount: 22,
        allyAuraHeal: 16,
        ignoreArmor: 0.4,
        vfx: 'holy'
      }
    },
    {
      id: 'knight_juggernaut',
      heroId: 'knight',
      title: 'Juggernaut',
      roleTag: 'Line Breaker',
      summary: '165% ATK cross shatter + Stun + Push 1 tile.',
      statSummary: '+4 ATK · +16 HP',
      accentHex: '#ff9654',
      bonuses: { atk: 4, hp: 16 },
      ultimate: {
        id: 'solar_cleave',
        name: 'Crown Cleave',
        tier: 3,
        desc: 'Shatter nearby foes (165% ATK), Stun 1 turn & Push 1 tile.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.65,
        flatBonus: 8,
        healAmount: 0,
        shieldAmount: 14,
        ignoreArmor: 0.35,
        status: 'stun',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'holy'
      }
    }
  ],
  archer: [
    {
      id: 'archer_sharpshooter',
      heroId: 'archer',
      title: 'Sharpshooter',
      roleTag: 'Executioner',
      summary: 'Range 6 lethal snipe (210% ATK, ignores 100% DEF).',
      statSummary: '+3 ATK · +10% Crit · +1 RNG',
      accentHex: '#66e09e',
      bonuses: { atk: 3, crit: 0.10, range: 1 },
      ultimate: {
        id: 'hawks_snipe',
        name: 'Hawk Snipe',
        tier: 3,
        desc: 'Cross-field lethal shot (210% ATK, ignores all armor).',
        range: 6,
        cooldown: 3,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.1,
        flatBonus: 10,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        vfx: 'arrow'
      }
    },
    {
      id: 'archer_stormwarden',
      heroId: 'archer',
      title: 'Stormwarden',
      roleTag: 'Controller',
      summary: '3x3 range 5 storm (155% ATK) + Slow + Push 1 tile.',
      statSummary: '+2 ATK · +2 SPD',
      accentHex: '#63d2ff',
      bonuses: { atk: 2, speed: 2 },
      ultimate: {
        id: 'tempest_barrage',
        name: 'Tempest Barrage',
        tier: 3,
        desc: '3x3 range 5 storm of arrows (155% ATK), Slow & Push 1 tile.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.55,
        flatBonus: 6,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 0.45,
        status: 'slow',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'arrow'
      }
    }
  ],
  mage: [
    {
      id: 'mage_pyromancer',
      heroId: 'mage',
      title: 'Pyromancer',
      roleTag: 'AoE Burner',
      summary: '3x3 meteor tempest (175% ATK, 80% pierce) + Burn.',
      statSummary: '+4 ATK · +6% Crit',
      accentHex: '#ff7d47',
      bonuses: { atk: 4, crit: 0.06 },
      ultimate: {
        id: 'starfall',
        name: 'Starfall Storm',
        tier: 3,
        desc: '3x3 meteor tempest (175% ATK, ignores 80% DEF, Burn).',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.75,
        flatBonus: 8,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 0.8,
        status: 'burn',
        vfx: 'fire'
      }
    },
    {
      id: 'mage_archmage',
      heroId: 'mage',
      title: 'Archmage',
      roleTag: 'Arcane Tactician',
      summary: 'Cross range 4 (185% ATK, 100% pierce) + Pull 1 + Empower.',
      statSummary: '+2 ATK · +3 SPD · +10 HP',
      accentHex: '#b983ff',
      bonuses: { atk: 2, speed: 3, hp: 10 },
      ultimate: {
        id: 'astral_singularity',
        name: 'Astral Singularity',
        tier: 3,
        desc: 'Arcane cross (185% ATK, ignores 100% DEF), Pull 1 tile & Empower self.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 1.85,
        flatBonus: 8,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        selfStatus: 'empower',
        displacement: { kind: 'pull', distance: 1 },
        vfx: 'arcane'
      }
    }
  ],
  cleric: [
    {
      id: 'cleric_oracle',
      heroId: 'cleric',
      title: 'Radiant Oracle',
      roleTag: 'Master Healer',
      summary: '3x3 smite (155% ATK) + ally heal/revive & shield.',
      statSummary: '+16 HP · +2 DEF',
      accentHex: '#ffe17a',
      bonuses: { hp: 16, def: 2 },
      ultimate: {
        id: 'dawns_judgment',
        name: 'Dawn Judgment',
        tier: 3,
        desc: 'Smite 3x3 enemies (155% ATK) & heal or revive nearby allies.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.55,
        flatBonus: 8,
        healAmount: 22,
        shieldAmount: 10,
        ignoreArmor: 0.7,
        canRevive: true,
        reviveHpRatio: 0.55,
        vfx: 'holy'
      }
    },
    {
      id: 'cleric_inquisitor',
      heroId: 'cleric',
      title: 'Solar Inquisitor',
      roleTag: 'Smite Battlemage',
      summary: 'Range 4 cross (185% ATK, 85% pierce) + Burn + 14 Shield.',
      statSummary: '+5 ATK · +10% Crit',
      accentHex: '#ff9d47',
      bonuses: { atk: 5, crit: 0.10 },
      ultimate: {
        id: 'solar_lance',
        name: 'Solar Lance',
        tier: 3,
        desc: 'Range 4 radiant cross (185% ATK, ignores 85% DEF), Burn & +14 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 1.85,
        flatBonus: 10,
        healAmount: 0,
        shieldAmount: 14,
        ignoreArmor: 0.85,
        status: 'burn',
        vfx: 'holy'
      }
    }
  ],
  rogue: [
    {
      id: 'rogue_nightblade',
      heroId: 'rogue',
      title: 'Nightblade',
      roleTag: 'Crit Finisher',
      summary: '225% ATK lethal execution + Empower + 14 self-heal.',
      statSummary: '+4 ATK · +12% Crit',
      accentHex: '#d07bff',
      bonuses: { atk: 4, crit: 0.12 },
      ultimate: {
        id: 'phantom_exec',
        name: 'Phantom Finisher',
        tier: 3,
        desc: 'Devastating 225% ATK strike, +14 self-heal & gain Empower.',
        range: 3,
        cooldown: 3,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.25,
        flatBonus: 12,
        healAmount: 14,
        shieldAmount: 0,
        ignoreArmor: 0.85,
        status: 'empower',
        vfx: 'shadow'
      }
    },
    {
      id: 'rogue_shadowdancer',
      heroId: 'rogue',
      title: 'Shadow Dancer',
      roleTag: 'Venom Duelist',
      summary: 'Range 3 cross (165% ATK) + Poison x3 + Swap + Haste.',
      statSummary: '+2 SPD · +1 MOV · +10 HP',
      accentHex: '#5ef2b6',
      bonuses: { speed: 2, move: 1, hp: 10 },
      ultimate: {
        id: 'venom_waltz',
        name: 'Venom Waltz',
        tier: 3,
        desc: 'Range 3 shadow cross (165% ATK), Poison x3, Swap positions & gain Haste.',
        range: 3,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.65,
        flatBonus: 8,
        healAmount: 0,
        shieldAmount: 10,
        ignoreArmor: 0.55,
        status: 'poison',
        statusStacks: 3,
        selfStatus: 'haste',
        displacement: { kind: 'swap', distance: 1 },
        vfx: 'shadow'
      }
    }
  ],
  paladin: [
    {
      id: 'paladin_crusader',
      heroId: 'paladin',
      title: 'Dawn Crusader',
      roleTag: 'Wrathful Striker',
      summary: '3x3 radiant wrath (190% ATK) + Stun + self heal/shield.',
      statSummary: '+5 ATK · +8% Crit',
      accentHex: '#ffbe55',
      bonuses: { atk: 5, crit: 0.08 },
      ultimate: {
        id: 'solar_verdict',
        name: 'Solar Verdict',
        tier: 3,
        desc: 'Unleash 3x3 radiant wrath (190% ATK) & stun foes.',
        range: 2,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.9,
        flatBonus: 10,
        healAmount: 16,
        shieldAmount: 16,
        ignoreArmor: 0.65,
        status: 'stun',
        vfx: 'holy'
      }
    },
    {
      id: 'paladin_sentinel',
      heroId: 'paladin',
      title: 'Bastion Sentinel',
      roleTag: 'Unbreakable Tank',
      summary: 'Self aura +42 Shield, +22 Heal, Taunt & Empower allies.',
      statSummary: '+24 HP · +3 DEF',
      accentHex: '#7cc4ff',
      bonuses: { hp: 24, def: 3 },
      ultimate: {
        id: 'immortal_bastion',
        name: 'Immortal Bastion',
        tier: 3,
        desc: 'Fortify self & adjacent allies (+42 Shield, +22 Heal, Empower) & Taunt foes.',
        range: 0,
        cooldown: 3,
        target: 'self',
        pattern: 'aura',
        powerMul: 0,
        flatBonus: 0,
        healAmount: 22,
        shieldAmount: 42,
        ignoreArmor: 0,
        status: 'empower',
        selfStatus: 'taunt',
        vfx: 'holy'
      }
    }
  ],
  cryomancer: [
    {
      id: 'cryomancer_frostweaver',
      heroId: 'cryomancer',
      title: 'Frostweaver',
      roleTag: 'Deep-Freeze Nuker',
      summary: '3x3 deep freeze (195% ATK, 85% pierce) + Stun.',
      statSummary: '+4 ATK · +8% Crit',
      accentHex: '#7ae8ff',
      bonuses: { atk: 4, crit: 0.08 },
      ultimate: {
        id: 'absolute_zero',
        name: 'Absolute Zero',
        tier: 3,
        desc: '3x3 deep freeze (195% ATK, Stuns all enemies!).',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.95,
        flatBonus: 10,
        healAmount: 0,
        shieldAmount: 12,
        ignoreArmor: 0.85,
        status: 'stun',
        vfx: 'frost'
      }
    },
    {
      id: 'cryomancer_glacier_lord',
      heroId: 'cryomancer',
      title: 'Glacier Lord',
      roleTag: 'Frost Bulwark',
      summary: 'Range 3 cross (160% ATK) + Slow + 26 Shield to self & allies.',
      statSummary: '+20 HP · +3 DEF',
      accentHex: '#6ea8ff',
      bonuses: { hp: 20, def: 3 },
      ultimate: {
        id: 'glacial_fortress',
        name: 'Glacial Fortress',
        tier: 3,
        desc: 'Range 3 frost cross (160% ATK), Slow foes & +26 Shield to self & adjacent allies.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 1.6,
        flatBonus: 8,
        healAmount: 0,
        shieldAmount: 26,
        allyAuraShield: 26,
        ignoreArmor: 0.7,
        status: 'slow',
        vfx: 'frost'
      }
    }
  ],
  champion: [
    {
      id: 'champion_sunlord',
      heroId: 'champion',
      title: 'Sunlord',
      roleTag: 'Sovereign Obliterator',
      summary: '3x3 golden shockwave (240% ATK) + Stun + 28 Shield.',
      statSummary: '+5 ATK · +10% Crit',
      accentHex: '#ffe066',
      bonuses: { atk: 5, crit: 0.10 },
      ultimate: {
        id: 'crownbreaker',
        name: 'Crownbreaker',
        tier: 3,
        desc: 'Cataclysmic 3x3 golden shockwave (240% ATK, Stun).',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.4,
        flatBonus: 16,
        healAmount: 20,
        shieldAmount: 28,
        ignoreArmor: 0.9,
        status: 'stun',
        vfx: 'holy'
      }
    },
    {
      id: 'champion_starforged',
      heroId: 'champion',
      title: 'Starforged',
      roleTag: 'Relentless Duelist',
      summary: 'Range 3 cross (210% ATK) + Burn + Haste + 30 Shield.',
      statSummary: '+22 HP · +2 SPD · +10% Drain',
      accentHex: '#ff7d54',
      bonuses: { hp: 22, speed: 2, lifesteal: 0.10 },
      ultimate: {
        id: 'radiant_tempest',
        name: 'Radiant Tempest',
        tier: 3,
        desc: 'Range 3 blazing cross (210% ATK), Burn, gain Haste & +30 Shield.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.1,
        flatBonus: 12,
        healAmount: 12,
        shieldAmount: 30,
        ignoreArmor: 0.75,
        status: 'burn',
        selfStatus: 'haste',
        vfx: 'fire'
      }
    }
  ]
}

export const HERO_TIER4_SPECS: Record<HeroSubSpecId, readonly [HeroTier4Spec, HeroTier4Spec]> = {
  knight_templar: [
    {
      id: 'knight_high_paladin',
      heroId: 'knight',
      parentSubSpecId: 'knight_templar',
      title: 'High Paladin',
      roleTag: 'Sanctuary Bulwark',
      summary: 'Radiant cross (170% ATK), +34 Shield & heals self + allies 26 HP.',
      statSummary: '+22 HP · +3 DEF',
      accentHex: '#fff08a',
      bonuses: { hp: 22, def: 3 },
      ultimate: {
        id: 'sanctuary_verdict',
        name: 'Sanctuary Verdict',
        tier: 4,
        desc: 'Radiant cross cleave (170% ATK), +34 Shield & heals self + adjacent allies 26 HP.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.7,
        flatBonus: 12,
        healAmount: 26,
        shieldAmount: 34,
        allyAuraHeal: 26,
        allyAuraShield: 18,
        ignoreArmor: 0.5,
        vfx: 'holy'
      }
    },
    {
      id: 'knight_dawnbreaker',
      heroId: 'knight',
      parentSubSpecId: 'knight_templar',
      title: 'Dawnbreaker',
      roleTag: 'Radiant Smiter',
      summary: 'Holy cross (195% ATK, 75% pierce) + Burn + 26 Shield.',
      statSummary: '+6 ATK · +14 HP · +8% Crit',
      accentHex: '#ffc15e',
      bonuses: { atk: 6, hp: 14, crit: 0.08 },
      ultimate: {
        id: 'dawnbreaker_nova',
        name: 'Dawnbreaker Nova',
        tier: 4,
        desc: 'Blazing holy cross (195% ATK, 75% pierce), Burn & +26 Shield.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.95,
        flatBonus: 12,
        healAmount: 16,
        shieldAmount: 26,
        ignoreArmor: 0.75,
        status: 'burn',
        vfx: 'holy'
      }
    }
  ],
  knight_juggernaut: [
    {
      id: 'knight_colossus',
      heroId: 'knight',
      parentSubSpecId: 'knight_juggernaut',
      title: 'Colossus',
      roleTag: 'Seismic Wall',
      summary: '3x3 quake (185% ATK) + Stun + Push 1 + 26 Shield.',
      statSummary: '+28 HP · +3 DEF',
      accentHex: '#ffaa64',
      bonuses: { hp: 28, def: 3 },
      ultimate: {
        id: 'colossus_quake',
        name: 'Colossus Quake',
        tier: 4,
        desc: 'Seismic 3x3 shatter (185% ATK), Stun 1 turn, Push 1 tile & +26 Shield.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'area3',
        powerMul: 1.85,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 26,
        ignoreArmor: 0.5,
        status: 'stun',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'holy'
      }
    },
    {
      id: 'knight_warmaster',
      heroId: 'knight',
      parentSubSpecId: 'knight_juggernaut',
      title: 'Warmaster',
      roleTag: 'Armor Breaker',
      summary: 'Cross cleave (215% ATK, 80% pierce) + Stun + Empower.',
      statSummary: '+8 ATK · +10% Crit',
      accentHex: '#ff6e4a',
      bonuses: { atk: 8, crit: 0.10 },
      ultimate: {
        id: 'warmaster_ruin',
        name: 'Warmaster Ruin',
        tier: 4,
        desc: 'Shattering cross cleave (215% ATK, 80% pierce), Stun & Empower self.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 2.15,
        flatBonus: 14,
        healAmount: 0,
        shieldAmount: 18,
        ignoreArmor: 0.8,
        status: 'stun',
        selfStatus: 'empower',
        vfx: 'slash'
      }
    }
  ],
  archer_sharpshooter: [
    {
      id: 'archer_sniper',
      heroId: 'archer',
      parentSubSpecId: 'archer_sharpshooter',
      title: 'Sniper',
      roleTag: 'Apex Assassin',
      summary: 'Range 7 lethal shot (255% ATK, 100% pierce) + Empower.',
      statSummary: '+5 ATK · +14% Crit · +1 RNG',
      accentHex: '#52ffb8',
      bonuses: { atk: 5, crit: 0.14, range: 1 },
      ultimate: {
        id: 'deadeye_execution',
        name: 'Horizon Snipe',
        tier: 4,
        desc: 'Extreme range 7 shot (255% ATK, ignores 100% DEF) & Empower self.',
        range: 7,
        cooldown: 3,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.55,
        flatBonus: 16,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        selfStatus: 'empower',
        vfx: 'arrow'
      }
    },
    {
      id: 'archer_marksman',
      heroId: 'archer',
      parentSubSpecId: 'archer_sharpshooter',
      title: 'Marksman',
      roleTag: 'Rapid Precision',
      summary: 'Range 6 precision shot (225% ATK, 100% pierce) + Haste.',
      statSummary: '+4 ATK · +12% Crit · +3 SPD',
      accentHex: '#94f56e',
      bonuses: { atk: 4, crit: 0.12, speed: 3 },
      ultimate: {
        id: 'marksman_fusillade',
        name: 'Precision Volley',
        tier: 4,
        desc: 'Range 6 armor-piercing shot (225% ATK, 100% pierce) & gain Haste.',
        range: 6,
        cooldown: 2,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.25,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        selfStatus: 'haste',
        vfx: 'arrow'
      }
    }
  ],
  archer_stormwarden: [
    {
      id: 'archer_tempest',
      heroId: 'archer',
      parentSubSpecId: 'archer_stormwarden',
      title: 'Tempest',
      roleTag: 'Storm Sovereign',
      summary: 'Range 6 3x3 hurricane (190% ATK, 65% pierce) + Slow + Push 1.',
      statSummary: '+5 ATK · +2 SPD · +1 RNG',
      accentHex: '#59e3ff',
      bonuses: { atk: 5, speed: 2, range: 1 },
      ultimate: {
        id: 'tempest_cataclysm',
        name: 'Hurricane Rain',
        tier: 4,
        desc: 'Range 6 3x3 arrow hurricane (190% ATK, 65% pierce), Slow & Push 1 tile.',
        range: 6,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.9,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 0.65,
        status: 'slow',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'arrow'
      }
    },
    {
      id: 'archer_galebound',
      heroId: 'archer',
      parentSubSpecId: 'archer_stormwarden',
      title: 'Galebound',
      roleTag: 'Wind Skirmisher',
      summary: 'Range 5 cross gale (180% ATK) + Slow + Push 1 + Haste.',
      statSummary: '+3 ATK · +4 SPD · +1 MOV',
      accentHex: '#7ef2e6',
      bonuses: { atk: 3, speed: 4, move: 1 },
      ultimate: {
        id: 'galebound_surge',
        name: 'Gale Surge',
        tier: 4,
        desc: 'Range 5 wind cross (180% ATK, 60% pierce), Slow, Push 1 & gain Haste.',
        range: 5,
        cooldown: 2,
        target: 'tile',
        pattern: 'cross',
        powerMul: 1.8,
        flatBonus: 10,
        healAmount: 0,
        shieldAmount: 12,
        ignoreArmor: 0.6,
        status: 'slow',
        selfStatus: 'haste',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'arrow'
      }
    }
  ],
  mage_pyromancer: [
    {
      id: 'mage_infernalist',
      heroId: 'mage',
      parentSubSpecId: 'mage_pyromancer',
      title: 'Infernalist',
      roleTag: 'Cataclysm Burner',
      summary: '3x3 apocalypse (215% ATK, 90% pierce) + Burn.',
      statSummary: '+6 ATK · +10% Crit',
      accentHex: '#ff5d33',
      bonuses: { atk: 6, crit: 0.10 },
      ultimate: {
        id: 'infernal_apocalypse',
        name: 'Infernal Apocalypse',
        tier: 4,
        desc: '3x3 meteor cataclysm (215% ATK, 90% pierce) & Burn.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.15,
        flatBonus: 14,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 0.9,
        status: 'burn',
        vfx: 'fire'
      }
    },
    {
      id: 'mage_cinderlord',
      heroId: 'mage',
      parentSubSpecId: 'mage_pyromancer',
      title: 'Cinderlord',
      roleTag: 'Molten Piercer',
      summary: 'Range 5 molten cross (225% ATK, 100% pierce) + Burn + Empower.',
      statSummary: '+5 ATK · +1 RNG · +12 HP',
      accentHex: '#ff9642',
      bonuses: { atk: 5, range: 1, hp: 12 },
      ultimate: {
        id: 'cinder_lance',
        name: 'Molten Sovereign',
        tier: 4,
        desc: 'Range 5 molten cross (225% ATK, 100% pierce), Burn & Empower self.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.25,
        flatBonus: 14,
        healAmount: 0,
        shieldAmount: 14,
        ignoreArmor: 1.0,
        status: 'burn',
        selfStatus: 'empower',
        vfx: 'fire'
      }
    }
  ],
  mage_archmage: [
    {
      id: 'mage_chronomancer',
      heroId: 'mage',
      parentSubSpecId: 'mage_archmage',
      title: 'Chronomancer',
      roleTag: 'Time Controller',
      summary: 'Range 5 3x3 rift (195% ATK, 100% pierce) + Slow + Pull 1 + Haste.',
      statSummary: '+3 ATK · +5 SPD · +14 HP',
      accentHex: '#9c94ff',
      bonuses: { atk: 3, speed: 5, hp: 14 },
      ultimate: {
        id: 'chrono_collapse',
        name: 'Chrono Collapse',
        tier: 4,
        desc: 'Range 5 3x3 time rift (195% ATK, 100% pierce), Slow, Pull 1 & gain Haste.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.95,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 14,
        ignoreArmor: 1.0,
        status: 'slow',
        selfStatus: 'haste',
        displacement: { kind: 'pull', distance: 1 },
        vfx: 'arcane'
      }
    },
    {
      id: 'mage_voidcaller',
      heroId: 'mage',
      parentSubSpecId: 'mage_archmage',
      title: 'Voidcaller',
      roleTag: 'True-Damage Nova',
      summary: 'Range 5 cross singularity (235% ATK, 100% pierce) + Pull 1 + Empower.',
      statSummary: '+6 ATK · +10% Crit · +2 SPD',
      accentHex: '#d470ff',
      bonuses: { atk: 6, crit: 0.10, speed: 2 },
      ultimate: {
        id: 'void_singularity',
        name: 'Void Singularity',
        tier: 4,
        desc: 'Range 5 arcane cross (235% ATK, 100% pierce), Pull 1 & Empower self.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.35,
        flatBonus: 16,
        healAmount: 0,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        selfStatus: 'empower',
        displacement: { kind: 'pull', distance: 1 },
        vfx: 'arcane'
      }
    }
  ],
  cleric_oracle: [
    {
      id: 'cleric_seraphim',
      heroId: 'cleric',
      parentSubSpecId: 'cleric_oracle',
      title: 'Seraphim',
      roleTag: 'Immortal Resurrector',
      summary: '3x3 smite (175% ATK) + revive allies (80% HP) + 34 Heal + 22 Shield.',
      statSummary: '+26 HP · +3 DEF',
      accentHex: '#fff3a1',
      bonuses: { hp: 26, def: 3 },
      ultimate: {
        id: 'seraphim_grace',
        name: 'Seraphim Grace',
        tier: 4,
        desc: '3x3 radiant smite (175% ATK), revive allies at 80% HP, +34 Heal & +22 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.75,
        flatBonus: 12,
        healAmount: 34,
        shieldAmount: 22,
        ignoreArmor: 0.8,
        canRevive: true,
        reviveHpRatio: 0.8,
        vfx: 'holy'
      }
    },
    {
      id: 'cleric_lightbringer',
      heroId: 'cleric',
      parentSubSpecId: 'cleric_oracle',
      title: 'Lightbringer',
      roleTag: 'Radiant Enchanter',
      summary: '3x3 smite (185% ATK) + revive allies (65% HP), +28 Heal & Empower.',
      statSummary: '+18 HP · +4 ATK · +2 SPD',
      accentHex: '#ffd86b',
      bonuses: { hp: 18, atk: 4, speed: 2 },
      ultimate: {
        id: 'lightbringer_chorus',
        name: 'Chorus of Dawn',
        tier: 4,
        desc: '3x3 smite (185% ATK), revive allies (65% HP), +28 Heal, +20 Shield & Empower.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.85,
        flatBonus: 12,
        healAmount: 28,
        shieldAmount: 20,
        allyAuraShield: 20,
        ignoreArmor: 0.8,
        selfStatus: 'empower',
        canRevive: true,
        reviveHpRatio: 0.65,
        vfx: 'holy'
      }
    }
  ],
  cleric_inquisitor: [
    {
      id: 'cleric_sunfire_zealot',
      heroId: 'cleric',
      parentSubSpecId: 'cleric_inquisitor',
      title: 'Sunfire Zealot',
      roleTag: 'Purging Battlemage',
      summary: 'Range 5 solar cross (225% ATK, 95% pierce) + Burn + 20 Shield.',
      statSummary: '+7 ATK · +14% Crit',
      accentHex: '#ff8a3d',
      bonuses: { atk: 7, crit: 0.14 },
      ultimate: {
        id: 'sunfire_edict',
        name: 'Sunfire Edict',
        tier: 4,
        desc: 'Range 5 radiant cross (225% ATK, 95% pierce), Burn & +20 Shield.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.25,
        flatBonus: 14,
        healAmount: 0,
        shieldAmount: 20,
        ignoreArmor: 0.95,
        status: 'burn',
        vfx: 'holy'
      }
    },
    {
      id: 'cleric_justicar',
      heroId: 'cleric',
      parentSubSpecId: 'cleric_inquisitor',
      title: 'Justicar',
      roleTag: 'Radiant Arbiter',
      summary: 'Range 4 cross judgment (210% ATK, 100% pierce) + Stun + 24 Shield.',
      statSummary: '+5 ATK · +18 HP · +2 DEF',
      accentHex: '#ffba52',
      bonuses: { atk: 5, hp: 18, def: 2 },
      ultimate: {
        id: 'justicar_sentence',
        name: 'Final Sentence',
        tier: 4,
        desc: 'Range 4 judgment cross (210% ATK, 100% pierce), Stun & +24 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.1,
        flatBonus: 14,
        healAmount: 10,
        shieldAmount: 24,
        ignoreArmor: 1.0,
        status: 'stun',
        vfx: 'holy'
      }
    }
  ],
  rogue_nightblade: [
    {
      id: 'rogue_assassin',
      heroId: 'rogue',
      parentSubSpecId: 'rogue_nightblade',
      title: 'Assassin',
      roleTag: 'Apex Executioner',
      summary: '275% ATK lethal execution (100% pierce) + Empower + 18 Heal.',
      statSummary: '+6 ATK · +16% Crit · +2 SPD',
      accentHex: '#e170ff',
      bonuses: { atk: 6, crit: 0.16, speed: 2 },
      ultimate: {
        id: 'shadow_guillotine',
        name: 'Shadow Guillotine',
        tier: 4,
        desc: 'Lethal 275% ATK execution (100% pierce), +18 self-heal & Empower.',
        range: 3,
        cooldown: 3,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.75,
        flatBonus: 18,
        healAmount: 18,
        shieldAmount: 0,
        ignoreArmor: 1.0,
        selfStatus: 'empower',
        vfx: 'shadow'
      }
    },
    {
      id: 'rogue_reaper',
      heroId: 'rogue',
      parentSubSpecId: 'rogue_nightblade',
      title: 'Reaper',
      roleTag: 'Blood Finisher',
      summary: '245% ATK strike (90% pierce) + 30 Heal + 12 Shield + Empower.',
      statSummary: '+5 ATK · +16 HP · +14% Drain',
      accentHex: '#ff5e8e',
      bonuses: { atk: 5, hp: 16, lifesteal: 0.14 },
      ultimate: {
        id: 'crimson_harvest',
        name: 'Crimson Harvest',
        tier: 4,
        desc: '245% ATK draining execution (90% pierce), +30 self-heal & Empower.',
        range: 3,
        cooldown: 3,
        target: 'enemy',
        pattern: 'single',
        powerMul: 2.45,
        flatBonus: 16,
        healAmount: 30,
        shieldAmount: 12,
        ignoreArmor: 0.9,
        selfStatus: 'empower',
        vfx: 'shadow'
      }
    }
  ],
  rogue_shadowdancer: [
    {
      id: 'rogue_phantom',
      heroId: 'rogue',
      parentSubSpecId: 'rogue_shadowdancer',
      title: 'Phantom',
      roleTag: 'Mirage Blitz',
      summary: 'Range 4 cross (195% ATK, 75% pierce) + Poison x3 + Swap + Haste.',
      statSummary: '+4 SPD · +1 MOV · +16 HP',
      accentHex: '#4dffcf',
      bonuses: { speed: 4, move: 1, hp: 16 },
      ultimate: {
        id: 'phantom_mirage',
        name: 'Phantom Mirage',
        tier: 4,
        desc: 'Range 4 shadow cross (195% ATK, 75% pierce), Poison x3, Swap & Haste.',
        range: 4,
        cooldown: 2,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.95,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 18,
        ignoreArmor: 0.75,
        status: 'poison',
        statusStacks: 3,
        selfStatus: 'haste',
        displacement: { kind: 'swap', distance: 1 },
        vfx: 'shadow'
      }
    },
    {
      id: 'rogue_venomlord',
      heroId: 'rogue',
      parentSubSpecId: 'rogue_shadowdancer',
      title: 'Venomlord',
      roleTag: 'Plague Master',
      summary: 'Range 3 3x3 venom bloom (185% ATK) + Poison x4 + 16 Shield.',
      statSummary: '+5 ATK · +2 SPD · +12 HP',
      accentHex: '#7aff66',
      bonuses: { atk: 5, speed: 2, hp: 12 },
      ultimate: {
        id: 'venom_cataclysm',
        name: 'Plague Bloom',
        tier: 4,
        desc: 'Range 3 3x3 toxic burst (185% ATK, 70% pierce), Poison x4 & +16 Shield.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.85,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 16,
        ignoreArmor: 0.7,
        status: 'poison',
        statusStacks: 4,
        vfx: 'shadow'
      }
    }
  ],
  paladin_crusader: [
    {
      id: 'paladin_valkyrie',
      heroId: 'paladin',
      parentSubSpecId: 'paladin_crusader',
      title: 'Valkyrie',
      roleTag: 'Winged Striker',
      summary: 'Range 3 3x3 wrath (220% ATK, 80% pierce) + Stun + Haste.',
      statSummary: '+6 ATK · +3 SPD · +1 MOV',
      accentHex: '#ffd46e',
      bonuses: { atk: 6, speed: 3, move: 1 },
      ultimate: {
        id: 'valkyrie_descent',
        name: 'Valkyrie Descent',
        tier: 4,
        desc: 'Range 3 3x3 radiant wrath (220% ATK, 80% pierce), Stun, +22 Heal & Haste.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.2,
        flatBonus: 14,
        healAmount: 22,
        shieldAmount: 22,
        ignoreArmor: 0.8,
        status: 'stun',
        selfStatus: 'haste',
        vfx: 'holy'
      }
    },
    {
      id: 'paladin_sunbringer',
      heroId: 'paladin',
      parentSubSpecId: 'paladin_crusader',
      title: 'Sunbringer',
      roleTag: 'Solar Obliterator',
      summary: '3x3 solar wrath (235% ATK, 85% pierce) + Burn + 20 Heal + 24 Shield.',
      statSummary: '+8 ATK · +12% Crit',
      accentHex: '#ff9642',
      bonuses: { atk: 8, crit: 0.12 },
      ultimate: {
        id: 'sunbringer_flare',
        name: 'Solar Reckoning',
        tier: 4,
        desc: '3x3 blazing wrath (235% ATK, 85% pierce), Burn, +20 Heal & +24 Shield.',
        range: 2,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.35,
        flatBonus: 16,
        healAmount: 20,
        shieldAmount: 24,
        ignoreArmor: 0.85,
        status: 'burn',
        vfx: 'holy'
      }
    }
  ],
  paladin_sentinel: [
    {
      id: 'paladin_aegis_warden',
      heroId: 'paladin',
      parentSubSpecId: 'paladin_sentinel',
      title: 'Aegis Warden',
      roleTag: 'Team Citadel',
      summary: 'Aura +62 Shield, +34 Heal, Empower allies & Taunt foes.',
      statSummary: '+34 HP · +4 DEF',
      accentHex: '#8cd4ff',
      bonuses: { hp: 34, def: 4 },
      ultimate: {
        id: 'aegis_citadel',
        name: 'Aegis Citadel',
        tier: 4,
        desc: 'Fortify self & adjacent allies (+62 Shield, +34 Heal, Empower) & Taunt.',
        range: 0,
        cooldown: 3,
        target: 'self',
        pattern: 'aura',
        powerMul: 0,
        flatBonus: 0,
        healAmount: 34,
        shieldAmount: 62,
        ignoreArmor: 0,
        status: 'empower',
        selfStatus: 'taunt',
        vfx: 'holy'
      }
    },
    {
      id: 'paladin_ironclad',
      heroId: 'paladin',
      parentSubSpecId: 'paladin_sentinel',
      title: 'Ironclad',
      roleTag: 'Unbreakable Bastion',
      summary: 'Cross counter-slam (185% ATK) + 52 Shield + 24 Heal + Taunt.',
      statSummary: '+30 HP · +5 DEF · +3 ATK',
      accentHex: '#a3c6ff',
      bonuses: { hp: 30, def: 5, atk: 3 },
      ultimate: {
        id: 'ironclad_bulwark',
        name: 'Ironclad Bulwark',
        tier: 4,
        desc: 'Radiant cross slam (185% ATK), +52 Shield, +24 Heal & Taunt foes.',
        range: 1,
        cooldown: 3,
        target: 'enemy',
        pattern: 'cross',
        powerMul: 1.85,
        flatBonus: 12,
        healAmount: 24,
        shieldAmount: 52,
        allyAuraShield: 28,
        ignoreArmor: 0.5,
        selfStatus: 'taunt',
        vfx: 'holy'
      }
    }
  ],
  cryomancer_frostweaver: [
    {
      id: 'cryomancer_permafrost',
      heroId: 'cryomancer',
      parentSubSpecId: 'cryomancer_frostweaver',
      title: 'Permafrost',
      roleTag: 'Eternal Freeze',
      summary: 'Range 5 3x3 freeze (230% ATK, 95% pierce) + Stun + 20 Shield.',
      statSummary: '+6 ATK · +10% Crit · +1 RNG',
      accentHex: '#66f2ff',
      bonuses: { atk: 6, crit: 0.10, range: 1 },
      ultimate: {
        id: 'eternal_zero',
        name: 'Eternal Zero',
        tier: 4,
        desc: 'Range 5 3x3 deep freeze (230% ATK, 95% pierce), Stuns all foes & +20 Shield.',
        range: 5,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.3,
        flatBonus: 16,
        healAmount: 0,
        shieldAmount: 20,
        ignoreArmor: 0.95,
        status: 'stun',
        vfx: 'frost'
      }
    },
    {
      id: 'cryomancer_rimeblade',
      heroId: 'cryomancer',
      parentSubSpecId: 'cryomancer_frostweaver',
      title: 'Rimeblade',
      roleTag: 'Shatter Executioner',
      summary: 'Range 4 frost cross (245% ATK, 100% pierce) + Stun + Empower.',
      statSummary: '+7 ATK · +14% Crit · +2 SPD',
      accentHex: '#94d9ff',
      bonuses: { atk: 7, crit: 0.14, speed: 2 },
      ultimate: {
        id: 'rimeblade_shatter',
        name: 'Glacial Shatter',
        tier: 4,
        desc: 'Range 4 piercing frost cross (245% ATK, 100% pierce), Stun & Empower.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.45,
        flatBonus: 16,
        healAmount: 0,
        shieldAmount: 16,
        ignoreArmor: 1.0,
        status: 'stun',
        selfStatus: 'empower',
        vfx: 'frost'
      }
    }
  ],
  cryomancer_glacier_lord: [
    {
      id: 'cryomancer_avalanche',
      heroId: 'cryomancer',
      parentSubSpecId: 'cryomancer_glacier_lord',
      title: 'Avalanche',
      roleTag: 'Glacial Crusher',
      summary: 'Range 4 3x3 crush (195% ATK) + Slow + Push 1 + 32 Ally Shield.',
      statSummary: '+24 HP · +4 ATK · +2 DEF',
      accentHex: '#73b9ff',
      bonuses: { hp: 24, atk: 4, def: 2 },
      ultimate: {
        id: 'avalanche_surge',
        name: 'Avalanche Surge',
        tier: 4,
        desc: 'Range 4 3x3 glacial crush (195% ATK, 80% pierce), Slow, Push 1 & +32 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 1.95,
        flatBonus: 12,
        healAmount: 0,
        shieldAmount: 32,
        allyAuraShield: 32,
        ignoreArmor: 0.8,
        status: 'slow',
        displacement: { kind: 'knockback', distance: 1 },
        vfx: 'frost'
      }
    },
    {
      id: 'cryomancer_winterguard',
      heroId: 'cryomancer',
      parentSubSpecId: 'cryomancer_glacier_lord',
      title: 'Winterguard',
      roleTag: 'Frost Bastion',
      summary: 'Range 4 frost cross (185% ATK) + Slow + 44 Shield to self & allies.',
      statSummary: '+30 HP · +4 DEF',
      accentHex: '#a3d5ff',
      bonuses: { hp: 30, def: 4 },
      ultimate: {
        id: 'winterguard_aegis',
        name: 'Winterguard Aegis',
        tier: 4,
        desc: 'Range 4 frost cross (185% ATK, 80% pierce), Slow & +44 Shield to self & allies.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 1.85,
        flatBonus: 12,
        healAmount: 14,
        shieldAmount: 44,
        allyAuraShield: 44,
        ignoreArmor: 0.8,
        status: 'slow',
        vfx: 'frost'
      }
    }
  ],
  champion_sunlord: [
    {
      id: 'champion_solar_sovereign',
      heroId: 'champion',
      parentSubSpecId: 'champion_sunlord',
      title: 'Solar Sovereign',
      roleTag: 'Apex Worldbreaker',
      summary: 'Range 4 3x3 shockwave (280% ATK, 100% pierce) + Stun + 38 Shield.',
      statSummary: '+8 ATK · +14% Crit · +16 HP',
      accentHex: '#ffec70',
      bonuses: { atk: 8, crit: 0.14, hp: 16 },
      ultimate: {
        id: 'solar_sovereignty',
        name: 'Solar Sovereignty',
        tier: 4,
        desc: 'Range 4 3x3 sovereign shockwave (280% ATK, 100% pierce), Stun & +38 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.8,
        flatBonus: 22,
        healAmount: 26,
        shieldAmount: 38,
        ignoreArmor: 1.0,
        status: 'stun',
        vfx: 'holy'
      }
    },
    {
      id: 'champion_crownbreaker',
      heroId: 'champion',
      parentSubSpecId: 'champion_sunlord',
      title: 'Crownbreaker',
      roleTag: 'Boss Obliterator',
      summary: 'Range 3 cross (275% ATK, 100% pierce) + Stun + Empower.',
      statSummary: '+8 ATK · +14% Crit',
      accentHex: '#ffc23d',
      bonuses: { atk: 8, crit: 0.14 },
      ultimate: {
        id: 'apex_crownbreaker',
        name: 'Shatter the Crown',
        tier: 4,
        desc: 'Range 3 cataclysmic cross (275% ATK, 100% pierce), Stun & Empower self.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.75,
        flatBonus: 20,
        healAmount: 20,
        shieldAmount: 28,
        ignoreArmor: 1.0,
        status: 'stun',
        selfStatus: 'empower',
        vfx: 'holy'
      }
    }
  ],
  champion_starforged: [
    {
      id: 'champion_astral_blade',
      heroId: 'champion',
      parentSubSpecId: 'champion_starforged',
      title: 'Astral Blade',
      roleTag: 'Immortal Duelist',
      summary: 'Range 4 cross (250% ATK, 90% pierce) + Burn + Haste + 16% Drain.',
      statSummary: '+28 HP · +4 SPD · +16% Drain',
      accentHex: '#ff8a66',
      bonuses: { hp: 28, speed: 4, lifesteal: 0.16 },
      ultimate: {
        id: 'astral_tempest',
        name: 'Astral Tempest',
        tier: 4,
        desc: 'Range 4 starfire cross (250% ATK, 90% pierce), Burn, Haste & +38 Shield.',
        range: 4,
        cooldown: 3,
        target: 'tile',
        pattern: 'cross',
        powerMul: 2.5,
        flatBonus: 18,
        healAmount: 24,
        shieldAmount: 38,
        ignoreArmor: 0.9,
        status: 'burn',
        selfStatus: 'haste',
        vfx: 'fire'
      }
    },
    {
      id: 'champion_nova_knight',
      heroId: 'champion',
      parentSubSpecId: 'champion_starforged',
      title: 'Nova Knight',
      roleTag: 'Starfire Juggernaut',
      summary: 'Range 3 3x3 nova (245% ATK, 85% pierce) + Burn + 44 Shield.',
      statSummary: '+34 HP · +6 ATK · +3 DEF',
      accentHex: '#ff6947',
      bonuses: { hp: 34, atk: 6, def: 3 },
      ultimate: {
        id: 'supernova_aegis',
        name: 'Supernova Aegis',
        tier: 4,
        desc: 'Range 3 3x3 starfire nova (245% ATK, 85% pierce), Burn & +44 Shield.',
        range: 3,
        cooldown: 3,
        target: 'tile',
        pattern: 'area3',
        powerMul: 2.45,
        flatBonus: 18,
        healAmount: 18,
        shieldAmount: 44,
        allyAuraShield: 24,
        ignoreArmor: 0.85,
        status: 'burn',
        vfx: 'fire'
      }
    }
  ]
}

const SUB_SPEC_BY_ID: ReadonlyMap<string, HeroSubSpec> = new Map(
  Object.values(HERO_SUB_SPECS)
    .flatMap(pair => pair)
    .map(spec => [spec.id, spec])
)

const TIER4_SPEC_BY_ID: ReadonlyMap<string, HeroTier4Spec> = new Map(
  Object.values(HERO_TIER4_SPECS)
    .flatMap(pair => pair)
    .map(spec => [spec.id, spec])
)

export const ALL_HERO_SUB_SPEC_IDS: readonly HeroSubSpecId[] = Object.values(HERO_SUB_SPECS)
  .flatMap(pair => pair)
  .map(spec => spec.id)

export const ALL_HERO_TIER4_SPEC_IDS: readonly HeroTier4SpecId[] = Object.values(HERO_TIER4_SPECS)
  .flatMap(pair => pair)
  .map(spec => spec.id)

export function getHeroSubSpecOptions(heroId: HeroClassId): readonly [HeroSubSpec, HeroSubSpec] {
  return HERO_SUB_SPECS[heroId]
}

export function getHeroTier4SpecOptions(subSpecId: HeroSubSpecId): readonly [HeroTier4Spec, HeroTier4Spec] {
  return HERO_TIER4_SPECS[subSpecId]
}

export function getAllHeroTier4SpecsForHero(heroId: HeroClassId): readonly HeroTier4Spec[] {
  const [branchA, branchB] = HERO_SUB_SPECS[heroId]
  return [...HERO_TIER4_SPECS[branchA.id], ...HERO_TIER4_SPECS[branchB.id]]
}

export function getHeroSubSpecById(subSpecId: HeroSubSpecId | undefined): HeroSubSpec | null {
  if (!subSpecId) return null
  return SUB_SPEC_BY_ID.get(subSpecId) ?? null
}

export function getHeroTier4SpecById(tier4SpecId: HeroTier4SpecId | undefined): HeroTier4Spec | null {
  if (!tier4SpecId) return null
  return TIER4_SPEC_BY_ID.get(tier4SpecId) ?? null
}

export function isValidSubSpecForHero(heroId: HeroClassId, subSpecId: unknown): subSpecId is HeroSubSpecId {
  if (typeof subSpecId !== 'string') return false
  const spec = SUB_SPEC_BY_ID.get(subSpecId)
  return spec !== undefined && spec.heroId === heroId
}

export function isValidTier4SpecForHero(
  heroId: HeroClassId,
  subSpecId: HeroSubSpecId | undefined,
  tier4SpecId: unknown
): tier4SpecId is HeroTier4SpecId {
  if (!subSpecId || typeof tier4SpecId !== 'string') return false
  const spec = TIER4_SPEC_BY_ID.get(tier4SpecId)
  return spec !== undefined && spec.heroId === heroId && spec.parentSubSpecId === subSpecId
}

export function sanitizeHeroSubSpec(
  heroId: HeroClassId,
  stars: HeroStarTier,
  subSpecId: unknown
): HeroSubSpecId | undefined {
  if (stars < 3) return undefined
  return isValidSubSpecForHero(heroId, subSpecId) ? subSpecId : undefined
}

export function sanitizeHeroTier4Spec(
  heroId: HeroClassId,
  stars: HeroStarTier,
  subSpecId: HeroSubSpecId | undefined,
  tier4SpecId: unknown
): HeroTier4SpecId | undefined {
  if (stars < 4 || !subSpecId) return undefined
  return isValidTier4SpecForHero(heroId, subSpecId, tier4SpecId) ? tier4SpecId : undefined
}

export function getEffectiveHeroTitle(
  heroId: HeroClassId,
  stars: HeroStarTier,
  subSpecId?: HeroSubSpecId,
  tier4SpecId?: HeroTier4SpecId
): string {
  if (stars >= 4 && isValidTier4SpecForHero(heroId, subSpecId, tier4SpecId)) {
    const t4 = getHeroTier4SpecById(tier4SpecId)
    if (t4) return t4.title
  }
  if (stars >= 3 && isValidSubSpecForHero(heroId, subSpecId)) {
    const spec = getHeroSubSpecById(subSpecId)
    if (spec) return spec.title
  }
  return HERO_SPECS[heroId].title
}

export function getHeroLineageLabel(
  heroId: HeroClassId,
  stars: HeroStarTier,
  subSpecId?: HeroSubSpecId,
  tier4SpecId?: HeroTier4SpecId
): string {
  const base = HERO_SPECS[heroId].title
  const t3 = stars >= 3 && isValidSubSpecForHero(heroId, subSpecId) ? getHeroSubSpecById(subSpecId) : null
  const t4 = stars >= 4 && t3 && isValidTier4SpecForHero(heroId, t3.id, tier4SpecId) ? getHeroTier4SpecById(tier4SpecId) : null
  if (t4 && t3) return `${base} › ${t3.title} › ${t4.title}`
  if (t3) return `${base} › ${t3.title}`
  return base
}

export function getEffectiveHeroSkill(
  heroId: HeroClassId,
  skillIndex: number,
  subSpecId?: HeroSubSpecId,
  tier4SpecId?: HeroTier4SpecId
): SkillSpec | null {
  if (skillIndex < 0 || skillIndex > 2) return null
  if (skillIndex === 2) {
    if (isValidTier4SpecForHero(heroId, subSpecId, tier4SpecId)) {
      const t4 = getHeroTier4SpecById(tier4SpecId)
      if (t4) return t4.ultimate
    }
    if (isValidSubSpecForHero(heroId, subSpecId)) {
      const subSpec = getHeroSubSpecById(subSpecId)
      if (subSpec) return subSpec.ultimate
    }
  }
  return HERO_SPECS[heroId].skills[skillIndex] ?? null
}

export function needsSubSpecChoice(hero: Pick<OwnedHeroCard, 'stars' | 'subSpecId'>): boolean {
  return hero.stars >= 3 && getHeroSubSpecById(hero.subSpecId) === null
}

export function needsTier4SpecChoice(hero: Pick<OwnedHeroCard, 'stars' | 'subSpecId' | 'tier4SpecId'>): boolean {
  return hero.stars >= 4 && getHeroSubSpecById(hero.subSpecId) !== null && getHeroTier4SpecById(hero.tier4SpecId) === null
}

export function needsAnyEvolutionChoice(hero: Pick<OwnedHeroCard, 'stars' | 'subSpecId' | 'tier4SpecId'>): boolean {
  return needsSubSpecChoice(hero) || needsTier4SpecChoice(hero)
}

/**
 * Permanently locks a 3★+ hero into one of its two Tier-3 class branches.
 * Once chosen on a hero card, the branch cannot be swapped.
 */
export function selectHeroSubSpec(
  state: GameState,
  heroUid: string,
  subSpecId: HeroSubSpecId
): boolean {
  const hero = state.campaign.heroes.find(h => h.uid === heroUid)
  if (!hero || hero.stars < 3) return false
  if (hero.subSpecId !== undefined && isValidSubSpecForHero(hero.heroId, hero.subSpecId)) {
    return false
  }
  if (!isValidSubSpecForHero(hero.heroId, subSpecId)) return false
  hero.subSpecId = subSpecId
  state.sounds.push({ kind: 'equip' })
  return true
}

/**
 * Permanently locks a 4★ hero into one of the two Tier-4 capstones under its Tier-3 branch.
 * Once chosen on a hero card, the capstone cannot be swapped.
 */
export function selectHeroTier4Spec(
  state: GameState,
  heroUid: string,
  tier4SpecId: HeroTier4SpecId
): boolean {
  const hero = state.campaign.heroes.find(h => h.uid === heroUid)
  if (!hero || hero.stars < 4) return false
  if (!hero.subSpecId || !isValidSubSpecForHero(hero.heroId, hero.subSpecId)) return false
  if (hero.tier4SpecId !== undefined && isValidTier4SpecForHero(hero.heroId, hero.subSpecId, hero.tier4SpecId)) {
    return false
  }
  if (!isValidTier4SpecForHero(hero.heroId, hero.subSpecId, tier4SpecId)) return false
  hero.tier4SpecId = tier4SpecId
  state.sounds.push({ kind: 'equip' })
  return true
}
