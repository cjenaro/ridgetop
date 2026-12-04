import {
  color,
  createMeshPool,
  crescentMesh,
  instances,
  mesh,
  quaternionFromEuler,
  renderRig,
  transpileGlslShader
} from 'ridgetop'
import type { InstanceBatch, JointPose, Mesh, Rig, ShaderMode, Vec3 } from 'ridgetop'
import { encodePng } from 'ridgetop/server'
import type { ResolvedGameAssets } from 'ridgetop/server'
import {
  BIOME_STYLES,
  ENEMY_RIGS,
  HERO_RIGS,
  bakePortraitPixels,
  buildCampDioramaBatches,
  buildStaticBoardBatches,
  collarRing,
  crispBevel,
  crownMesh,
  crystalMesh,
  flatRing,
  gableRoof,
  getHeroPortraitPixels,
  resolveHeroRig,
  roundPebble,
  smoothCone,
  smoothCyl,
  softBevel,
  stanceOffsetFor,
  taperTrunk,
  tileCapMesh,
  tileQuad
} from './art.ts'
import {
  BATTLE_WEATHER_BACKDROP_GLSL,
  BATTLE_WEATHER_POST_GLSL,
  WORLD_MAP_BACKDROP_GLSL,
  WORLD_MAP_WATER_POST_GLSL
} from './atmosphere-shaders.ts'
import { SFX_MOTIFS } from './audio.ts'
import { CAMP_BACKDROP_GLSL, CAMP_COMMON_GLSL, CAMP_POST_GLSL } from './camp-shaders.ts'
import { CHAPTERS, EQUIPMENT_LIST } from './data.ts'
import { HERO_EQUIP_FAMILY } from './equip-families.ts'
import { buildWorldMapDioramaBatches } from './scene/diorama-renderer.ts'
import {
  C_WM_EVENT_MERCHANT,
  C_WM_STAFF,
  C_WOOD_TIMBER,
  chestMarkerMesh,
  facingArrowMesh,
  facingChevronMesh,
  flankWarningChevronMesh,
  gridCursorBracketsMesh,
  spotlightBeamMesh,
  tileCornersMesh,
  tileCrossMesh,
  tileCrossedSwordsMesh,
  tileDangerCornersMesh,
  tileDashedFrameMesh,
  tileDiamondMesh,
  tileDotMesh,
  tileFrameMesh,
  tileHazardHatchMesh,
  tilePlusMesh
} from './scene/mesh-bank.ts'
import { defaultTerrainHeightLevel, terrainElevation, terrainWalkable } from './types.ts'
import type { ChapterSpec, EnemyArchetypeId, GridCell, HeroClassId } from './types.ts'
import { COLOR } from './ui-art.ts'
import { arrowMesh } from './vfx.ts'

const HERO_CLASS_IDS: readonly HeroClassId[] = [
  'knight',
  'archer',
  'mage',
  'cleric',
  'rogue',
  'paladin',
  'cryomancer',
  'champion'
]

const STAR_ASCENSION_TIERS: readonly (2 | 3 | 4)[] = [2, 3, 4]
const MODEL_STAR_TIERS: readonly (2 | 3)[] = [2, 3]

const ENEMY_ARCHETYPE_IDS: readonly EnemyArchetypeId[] = [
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
]

const shadowDiscMesh = (() => {
  const sides = 16
  const pos: number[] = []
  const idx: number[] = []
  pos.push(0, 0, 0)
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2
    pos.push(Math.cos(a), 0, Math.sin(a))
  }
  for (let i = 0; i < sides; i++) {
    const cur = 1 + i
    const nxt = 1 + ((i + 1) % sides)
    idx.push(0, nxt, cur, 0, cur, nxt)
  }
  return mesh(pos, idx)
})()

const slashArcMesh = crescentMesh(Math.PI * 0.95, 0.60, 1, 14)

function compileGodotShader(sources: string | readonly string[], mode: ShaderMode): string {
  const raw = transpileGlslShader(sources, 'gdshader', { mode }).code
  return raw.replace(
    /\bmat2\s*\(\s*([^,()]+)\s*,\s*([^,()]+)\s*,\s*([^,()]+)\s*,\s*([^,()]+)\s*\)/g,
    'mat2(vec2($1, $2), vec2($3, $4))'
  )
}

function buildStaticChapterCells(ch: ChapterSpec): GridCell[][] {
  const rows = ch.grid.length
  const cols = ch.grid[0]?.length ?? 10
  const out: GridCell[][] = []
  for (let row = 0; row < rows; row++) {
    const line: GridCell[] = []
    for (let col = 0; col < cols; col++) {
      const terrain = ch.grid[row]?.[col] ?? 'grass'
      const rawH = ch.heights?.[row]?.[col]
      const hLvl = terrain === 'void'
        ? -1
        : rawH !== undefined
          ? Math.max(0, Math.min(4, Math.round(rawH)))
          : defaultTerrainHeightLevel(terrain)
      line.push({
        col,
        row,
        terrain,
        elevation: terrainElevation(terrain, hLvl),
        walkable: terrainWalkable(terrain),
        heightLevel: hLvl
      })
    }
    out.push(line)
  }
  return out
}

function singleWhiteModel(m: Mesh, scale: Vec3 = [1, 1, 1], unlit = 0): InstanceBatch[] {
  const b = instances(m, 1)
  b.add([0, 0, 0], scale, 0, [1, 1, 1, 1], unlit)
  return [b]
}

function buildPennantFlagBatches(): InstanceBatch[] {
  const b = instances(crispBevel, 1)
  b.add([0.19, 0, 0], [0.36, 0.21, 0.045], 0, [1, 1, 1, 1], 0.85)
  return [b]
}

function buildWindmillBladesBatches(): InstanceBatch[] {
  const b = instances(crispBevel, 2)
  b.add([0, 0, 0], [0.64, 0.07, 0.04], 0, C_WM_STAFF, 0.35)
  b.add([0, 0, 0], [0.07, 0.64, 0.04], 0, C_WM_STAFF, 0.35)
  return [b]
}

function buildMerchantWagonBatches(): InstanceBatch[] {
  const hull = instances(softBevel, 1)
  const canopy = instances(gableRoof, 1)
  hull.add([0, 0.22, 0], [0.52, 0.24, 0.34], 0, C_WOOD_TIMBER, 0.30)
  canopy.add([0, 0.44, 0], [0.56, 0.22, 0.38], 0, C_WM_EVENT_MERCHANT, 0.88)
  return [hull, canopy]
}

function buildBarricadeBatches(): InstanceBatch[] {
  const stakes = instances(taperTrunk, 4)
  const braces = instances(softBevel, 2)
  const band = instances(crispBevel, 1)
  const stones = instances(roundPebble, 2)
  const timber = color('9e5f38')
  const dark = color('6e4026')
  const iron = color('48546b')
  for (let i = 0; i < 4; i++) {
    const ox = (i - 1.5) * 0.34
    const oz = i % 2 === 0 ? -0.10 : 0.10
    const sTilt = (i % 2 === 0 ? 1 : -1) * 0.06
    stakes.add(
      [ox, 0.50, oz],
      [0.18, 1.02, 0.18],
      quaternionFromEuler(sTilt, i * 0.4, sTilt * 0.5),
      i % 2 === 0 ? timber : dark
    )
  }
  braces.add([0, 0.42, 0], [1.32, 0.16, 0.22], quaternionFromEuler(0, 0, 0.22), timber)
  braces.add([0, 0.68, 0], [1.26, 0.14, 0.20], quaternionFromEuler(0, 0, -0.22), dark)
  band.add([0, 0.54, 0], [1.34, 0.10, 0.26], 0, iron)
  stones.add([-0.44, 0.08, 0.26], [0.22, 0.16, 0.20], 0.3, iron)
  stones.add([0.44, 0.08, -0.24], [0.20, 0.14, 0.22], 1.4, iron)
  return [stakes, braces, band, stones]
}

function buildCrackedPillarBatches(): InstanceBatch[] {
  const stone = instances(softBevel, 1)
  const cyl = instances(smoothCyl, 2)
  const ring = instances(collarRing, 1)
  const cap = instances(tileCapMesh, 1)
  const seams = instances(crispBevel, 2)
  const glow = instances(crystalMesh, 2)
  const pebbles = instances(roundPebble, 2)
  const baseStone = color('656e85')
  const midStone = color('8c94a8')
  const hiStone = color('aeb6c9')
  const fissure = color('262938')
  const crackGlow = color('ff8f2e')
  stone.add([0, 0.15, 0], [1.04, 0.26, 1.04], 0, baseStone)
  cyl.add([0, 0.52, 0], [0.39, 0.56, 0.39], 0.1, midStone)
  cyl.add([0, 0.98, 0], [0.36, 0.48, 0.36], 0.25, hiStone)
  ring.add([0, 0.74, 0], [0.45, 0.11, 0.45], 0, baseStone)
  cap.add([0, 1.28, 0], [0.86, 0.18, 0.86], 0.14, hiStone)
  seams.add([0.02, 0.74, 0.33], [0.09, 0.74, 0.08], quaternionFromEuler(0.06, 0.15, 0.42), fissure)
  seams.add([-0.31, 0.68, 0.04], [0.08, 0.64, 0.09], quaternionFromEuler(-0.38, 0.1, 0.08), fissure)
  glow.add([0.04, 0.76, 0.35], [0.065, 0.48, 0.055], quaternionFromEuler(0.04, 0.15, 0.42), crackGlow, 0.78)
  glow.add([-0.33, 0.70, 0.05], [0.055, 0.40, 0.065], quaternionFromEuler(-0.36, 0.1, 0.08), crackGlow, 0.78)
  pebbles.add([-0.48, 0.07, 0.34], [0.22, 0.13, 0.18], 0.4, midStone)
  pebbles.add([0.46, 0.06, -0.32], [0.19, 0.11, 0.21], 1.8, baseStone)
  return [stone, cyl, ring, cap, seams, glow, pebbles]
}

function buildRubbleBatches(isStone: boolean): InstanceBatch[] {
  const pebbles = instances(roundPebble, 3)
  const splinter = instances(softBevel, 1)
  const mainCol = isStone ? color('8c94a8') : color('6e4026')
  const accCol = isStone ? color('aeb6c9') : color('9e5f38')
  pebbles.add([-0.52, 0.05, -0.44], [0.24, 0.10, 0.20], 0.4, mainCol)
  pebbles.add([0.50, 0.04, 0.46], [0.22, 0.09, 0.18], 1.7, accCol)
  pebbles.add([0.48, 0.04, -0.46], [0.18, 0.08, 0.22], 2.5, mainCol)
  splinter.add([-0.44, 0.04, 0.48], [0.26, 0.07, 0.16], quaternionFromEuler(0.12, 0.6, 0.15), mainCol)
  return [pebbles, splinter]
}

function buildChestBatches(): InstanceBatch[] {
  const chest = instances(chestMarkerMesh, 1)
  const trim = instances(crispBevel, 2)
  chest.add([0, 0.03, 0], [0.92, 0.92, 0.92], 0, color('8c5228'), 0.22)
  trim.add([0, 0.28, 0], [0.64, 0.08, 0.46], 0, color('ffd44f'), 0.45)
  trim.add([0, 0.28, 0.22], [0.14, 0.14, 0.08], 0, color('ffe885'), 0.85)
  return [chest, trim]
}

/**
 * Assets consumed by `ridgetop package` (app icons, Godot GLB models, PNG portraits, `.gdshader`s, WAV motifs).
 * Exports camp & 3D world-map dioramas, 56 3D-baked bust portraits, 6 procedural backdrop/post shaders,
 * star-tier & weapon-variant heroes, all 24 enemy rigs, 33 sculpted stage boards, and every tactical 3D overlay mesh.
 */
export function resolvePackageAssets(): ResolvedGameAssets {
  const bakeRig = (rig: Rig, pose: Readonly<Record<string, JointPose>> = {}, yaw = 0): InstanceBatch[] => {
    const pool = createMeshPool(32)
    renderRig(rig, { position: [0, 0, 0], yaw, scale: 1 }, pose, pool)
    return pool.batches.filter(b => b.count > 0)
  }

  // 1. Complete 3D Models + Tactical & World-Map Overlay Meshes
  const models: Record<string, readonly InstanceBatch[]> = {
    camp: buildCampDioramaBatches(),
    world_map: buildWorldMapDioramaBatches(),
    prop_barricade: buildBarricadeBatches(),
    prop_cracked_pillar: buildCrackedPillarBatches(),
    prop_rubble_wood: buildRubbleBatches(false),
    prop_rubble_stone: buildRubbleBatches(true),
    prop_chest: buildChestBatches(),
    fx_cursor: singleWhiteModel(gridCursorBracketsMesh, [1, 1, 1], 0.92),
    fx_ring: singleWhiteModel(flatRing, [1, 1, 1], 0.95),
    fx_facing: singleWhiteModel(facingChevronMesh, [1, 1, 1], 0.96),
    fx_crown: singleWhiteModel(crownMesh, [1, 1, 1], 0.90),
    fx_crystal: singleWhiteModel(crystalMesh, [1, 1, 1], 0.95),
    fx_tile: singleWhiteModel(tileCapMesh, [1, 0.08, 1], 0.85),
    fx_tile_quad: singleWhiteModel(tileQuad, [1, 1, 1], 0.94),
    fx_tile_frame: singleWhiteModel(tileFrameMesh, [1, 1, 1], 0.96),
    fx_tile_dot: singleWhiteModel(tileDotMesh, [1, 1, 1], 0.96),
    fx_tile_cross: singleWhiteModel(tileCrossMesh, [1, 1, 1], 0.98),
    fx_tile_swords: singleWhiteModel(tileCrossedSwordsMesh, [1, 1, 1], 0.98),
    fx_tile_corners: singleWhiteModel(tileCornersMesh, [1, 1, 1], 0.96),
    fx_tile_plus: singleWhiteModel(tilePlusMesh, [1, 1, 1], 0.98),
    fx_tile_diamond: singleWhiteModel(tileDiamondMesh, [1, 1, 1], 0.96),
    fx_tile_hatch: singleWhiteModel(tileHazardHatchMesh, [1, 1, 1], 0.95),
    fx_tile_danger_corners: singleWhiteModel(tileDangerCornersMesh, [1, 1, 1], 0.95),
    fx_tile_dashed: singleWhiteModel(tileDashedFrameMesh, [1, 1, 1], 0.96),
    fx_flank_chevron: singleWhiteModel(flankWarningChevronMesh, [1, 1, 1], 0.98),
    fx_facing_arrow: singleWhiteModel(facingArrowMesh, [1, 1, 1], 0.98),
    fx_spotlight: singleWhiteModel(spotlightBeamMesh, [1, 1, 1], 0.96),
    fx_shadow_disc: singleWhiteModel(shadowDiscMesh, [1, 1, 1], 0.95),
    fx_grass_tuft: singleWhiteModel(smoothCone, [0.16, 1, 0.16], 0.08),
    fx_cone: singleWhiteModel(smoothCone, [1, 1, 1], 0.96),
    fx_pebble: singleWhiteModel(roundPebble, [1, 1, 1], 0.90),
    fx_arrow: singleWhiteModel(arrowMesh, [1, 1, 1], 0.90),
    fx_slash: singleWhiteModel(slashArcMesh, [1, 1, 1], 0.96),
    fx_pennant_pole: singleWhiteModel(smoothCyl, [1, 1, 1], 0.25),
    fx_pennant_flag: buildPennantFlagBatches(),
    fx_windmill_blades: buildWindmillBladesBatches(),
    fx_merchant_wagon: buildMerchantWagonBatches()
  }

  // Base 1*, 2* & 3* star-tier heroes + class-valid equipped weapon variants
  const weaponSpecs = EQUIPMENT_LIST.filter(eq => eq.slot === 'weapon')
  for (const id of HERO_CLASS_IDS) {
    const stance = stanceOffsetFor(id)
    models[id] = bakeRig(HERO_RIGS[id], stance)
    for (const stars of MODEL_STAR_TIERS) {
      models[`${id}_s${stars}`] = bakeRig(resolveHeroRig(id, { stars }), stance)
    }
    const heroFam = HERO_EQUIP_FAMILY[id]
    for (const wp of weaponSpecs) {
      if (wp.family === heroFam) {
        models[`${id}_w_${wp.id}`] = bakeRig(resolveHeroRig(id, { weaponId: wp.id }), stance)
      }
    }
  }

  for (const id of ENEMY_ARCHETYPE_IDS) {
    models[id] = bakeRig(ENEMY_RIGS[id], stanceOffsetFor(undefined, id))
  }

  const stageBraziers: Record<string, readonly Vec3[]> = {}
  for (const ch of CHAPTERS) {
    if (ch.comingSoon) continue
    const cells = buildStaticChapterCells(ch)
    const built = buildStaticBoardBatches(ch.biome, cells)
    models[`stage_${ch.id}`] = built.batches
    stageBraziers[ch.id] = built.brazierPositions
  }

  // 2. 56 Pre-Baked 96x96 3D Bust Portraits (8 base heroes + 24 enemies + 24 star-tier hero portraits)
  const textures: Record<string, Uint8Array> = {}
  const basePortraits = bakePortraitPixels(96)
  for (const [id, portrait] of Object.entries(basePortraits)) {
    textures[`portrait_${id}`] = encodePng(portrait.size, portrait.size, portrait.pixels)
  }
  for (const heroId of HERO_CLASS_IDS) {
    for (const stars of STAR_ASCENSION_TIERS) {
      const starPortrait = getHeroPortraitPixels(heroId, { stars }, 96)
      textures[`portrait_${heroId}_s${stars}`] = encodePng(starPortrait.size, starPortrait.size, starPortrait.pixels)
    }
  }

  // 3. 6 Transpiled Backdrop & Post-Process Godot 4 .gdshaders
  const shaders: Record<string, string> = {
    camp_backdrop: compileGodotShader([CAMP_COMMON_GLSL, CAMP_BACKDROP_GLSL], 'backdrop'),
    camp_post: compileGodotShader(CAMP_POST_GLSL, 'post'),
    world_backdrop: compileGodotShader([CAMP_COMMON_GLSL, WORLD_MAP_BACKDROP_GLSL], 'backdrop'),
    world_post: compileGodotShader([CAMP_COMMON_GLSL, WORLD_MAP_WATER_POST_GLSL], 'post'),
    battle_backdrop: compileGodotShader([CAMP_COMMON_GLSL, BATTLE_WEATHER_BACKDROP_GLSL], 'backdrop'),
    battle_post: compileGodotShader([CAMP_COMMON_GLSL, BATTLE_WEATHER_POST_GLSL], 'post')
  }

  return {
    title: 'Crownshard',
    icon: {
      batches: bakeRig(HERO_RIGS.knight, stanceOffsetFor('knight'), 0.5),
      span: 1.72,
      centerY: 0.92,
      background: '#0e1321',
      accent: COLOR.accent
    },
    models,
    textures,
    shaders,
    audio: SFX_MOTIFS,
    gameData: {
      game: 'crownshard',
      entry: 'crownshard/godot-entry.gd',
      units: {
        heroes: Object.keys(HERO_RIGS),
        enemies: Object.keys(ENEMY_RIGS)
      },
      stageBraziers,
      biomes: BIOME_STYLES,
      ambience: {
        wind: { type: 'lowpass', frequency: 360, q: 0.7, gain: 0.035 },
        hearth: { type: 'bandpass', frequency: 240, q: 1.1, gain: 0.025 }
      },
      theme: {
        surface: '#19233de8',
        surfaceAlt: '#26355af0',
        top: '#6e8bc844',
        border: '#4f689bcc',
        accent: COLOR.accent,
        accentText: COLOR.accentText,
        danger: '#e0485a',
        success: '#42d692',
        text: COLOR.text,
        muted: COLOR.muted,
        glow: COLOR.ap,
        scrim: '#090d19cc'
      }
    }
  }
}
