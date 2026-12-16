import {
  ARENA_PRESETS,
  oppositeFacing
} from './arena-sim.ts'
import type { ArenaCardId } from './arena-sim.ts'
import type {
  ArenaBlueprintEnemy,
  ArenaBlueprintHero,
  ArenaBlueprintShard,
  ArenaCurveBand,
  ArenaLevelBlueprint,
  ArenaStrategyTag
} from './arena-level-blueprint.ts'
import {
  ARENA_CURVE_BANDS,
  ARENA_LEVEL_COLS,
  ARENA_LEVEL_ROWS,
  blueprintFromPreset,
  createSeededRng,
  hashString
} from './arena-level-blueprint.ts'
import { facingVector, terrainWalkable } from './types.ts'
import type { BiomeId, FacingDir, TileTerrain } from './types.ts'

// Seeded Procedural Candidate Generator
// ============================================================================

export interface GenerateCandidateOptions {
  readonly biome?: BiomeId
  readonly targetBand?: ArenaCurveBand
  readonly targetStrategies?: readonly ArenaStrategyTag[]
  readonly title?: string
}

const GENERATOR_BIOMES: readonly BiomeId[] = ['meadow', 'frost', 'volcano', 'crypt', 'throne']
const GENERATOR_DIRS: readonly FacingDir[] = ['n', 'e', 's', 'w']
const VARIATION_ATTEMPTS = 8
const HERO_JITTER_RADIUS = 2
const ENEMY_JITTER_RADIUS = 1
const SHARD_JITTER_RADIUS = 2

interface VariationProfile {
  readonly heroJitter: number
  readonly enemyJitter: number
  readonly shardJitter: number
  readonly prismFacingJitter: number
  readonly maxHeightMutations: number
}

const VARIATION_PROFILES: Readonly<Record<ArenaCurveBand, VariationProfile>> = {
  teaching: { heroJitter: 0.12, enemyJitter: 0.12, shardJitter: 0.2, prismFacingJitter: 0.2, maxHeightMutations: 2 },
  intermediate: { heroJitter: 0.12, enemyJitter: 0.12, shardJitter: 0.2, prismFacingJitter: 0.2, maxHeightMutations: 2 },
  challenge: { heroJitter: 0.12, enemyJitter: 0.12, shardJitter: 0.2, prismFacingJitter: 0.2, maxHeightMutations: 2 },
  catharsis: { heroJitter: 0.06, enemyJitter: 0.06, shardJitter: 0.1, prismFacingJitter: 0.15, maxHeightMutations: 1 },
  gambit: { heroJitter: 0.04, enemyJitter: 0.04, shardJitter: 0.06, prismFacingJitter: 0.12, maxHeightMutations: 1 }
}

interface BiomeTerrainPalette {
  readonly low: TileTerrain
  readonly alt: TileTerrain
  readonly stone: TileTerrain
  readonly chasm: TileTerrain
  readonly high: TileTerrain
}

const BIOME_PALETTES: Readonly<Record<string, BiomeTerrainPalette>> = {
  meadow: { low: 'grass', alt: 'tall_grass', stone: 'stone', chasm: 'water', high: 'grass' },
  frost: { low: 'snow', alt: 'ice', stone: 'stone', chasm: 'water', high: 'snow' },
  volcano: { low: 'darkstone', alt: 'stone', stone: 'stone', chasm: 'lava', high: 'darkstone' },
  crypt: { low: 'darkstone', alt: 'stairs', stone: 'stone', chasm: 'void', high: 'darkstone' },
  throne: { low: 'darkstone', alt: 'stone', stone: 'stone', chasm: 'void', high: 'darkstone' },
  river: { low: 'grass', alt: 'tall_grass', stone: 'stone', chasm: 'water', high: 'grass' },
  dunes: { low: 'stone', alt: 'stone', stone: 'stone', chasm: 'void', high: 'stone' },
  aether: { low: 'stone', alt: 'stairs', stone: 'stone', chasm: 'void', high: 'stone' },
  expanse: { low: 'darkstone', alt: 'stone', stone: 'stone', chasm: 'lava', high: 'darkstone' }
}

function paletteForBiome(biome: BiomeId): BiomeTerrainPalette {
  return BIOME_PALETTES[biome] ?? BIOME_PALETTES.meadow
}

function mapTerrainForBiome(
  terrain: TileTerrain,
  biome: BiomeId,
  row: number,
  col: number,
  seed: number
): TileTerrain {
  if (terrain === 'void') return 'void'
  if (terrain === 'water' || terrain === 'lava') {
    if (terrain === 'water' && (biome === 'meadow' || biome === 'frost')) return 'water'
    if (terrain === 'lava' && (biome === 'volcano' || biome === 'expanse')) return 'lava'
    return paletteForBiome(biome).chasm
  }
  if (terrain === 'pillar' || terrain === 'cracked_pillar' || terrain === 'barricade') return terrain
  if (terrain === 'bridge') return 'bridge'
  const palette = paletteForBiome(biome)
  const hash = (hashString(`${seed}:${row}:${col}`) % 11)
  if (terrain === 'stone' || terrain === 'darkstone') {
    if (hash === 0) return palette.alt
    return palette.stone
  }
  if (hash === 0) return palette.alt
  if (hash === 1 || hash === 2) return palette.low
  return palette.stone === palette.low ? palette.low : palette.stone
}

function rotateBlueprint180(blueprint: ArenaLevelBlueprint): ArenaLevelBlueprint {
  const cols = blueprint.cols
  const rows = blueprint.rows
  const terrain: TileTerrain[][] = []
  const heights: number[][] = []
  for (let row = 0; row < rows; row++) {
    const terrainRow: TileTerrain[] = []
    const heightRow: number[] = []
    for (let col = 0; col < cols; col++) {
      const srcRow = rows - 1 - row
      const srcCol = cols - 1 - col
      terrainRow.push(blueprint.terrain[srcRow]?.[srcCol] ?? 'stone')
      heightRow.push(blueprint.heights[srcRow]?.[srcCol] ?? 0)
    }
    terrain.push(terrainRow)
    heights.push(heightRow)
  }
  const flipCol = (c: number): number => cols - 1 - c
  const flipRow = (r: number): number => rows - 1 - r
  return {
    id: blueprint.id,
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    biome: blueprint.biome,
    cols,
    rows,
    terrain,
    heights,
    heroes: blueprint.heroes.map((h) => ({
      key: h.key,
      col: flipCol(h.col),
      row: flipRow(h.row),
      facing: oppositeFacing(h.facing)
    })),
    enemies: blueprint.enemies.map((e) => ({
      id: e.id,
      enemyId: e.enemyId,
      name: e.name,
      hp: e.hp,
      beat: e.beat,
      col: flipCol(e.col),
      row: flipRow(e.row),
      facing: oppositeFacing(e.facing),
      telegraphKind: e.telegraphKind,
      telegraphTargetCol: flipCol(e.telegraphTargetCol),
      telegraphTargetRow: flipRow(e.telegraphTargetRow),
      telegraphDir: oppositeFacing(e.telegraphDir)
    })),
    shards: blueprint.shards.map((s) => ({
      id: s.id,
      kind: s.kind,
      col: flipCol(s.col),
      row: flipRow(s.row),
      facing: oppositeFacing(s.facing)
    })),
    ...(blueprint.allowedCards ? { allowedCards: blueprint.allowedCards } : {}),
    ...(blueprint.allowedSkillIndices ? { allowedSkillIndices: blueprint.allowedSkillIndices } : {}),
    ...(blueprint.curveBand ? { curveBand: blueprint.curveBand } : {})
  }
}

function rewriteBlueprintPalette(blueprint: ArenaLevelBlueprint, biome: BiomeId, seed: number): ArenaLevelBlueprint {
  const mappedTerrain = blueprint.terrain.map((row, r) =>
    row.map((tile, c) => mapTerrainForBiome(tile, biome, r, c, seed))
  )
  const mappedHeights = blueprint.heights.map((row, r) =>
    row.map((value, c) => (mappedTerrain[r]?.[c] === 'void' ? -1 : Math.max(0, value)))
  )
  return {
    id: blueprint.id,
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    biome,
    cols: blueprint.cols,
    rows: blueprint.rows,
    terrain: mappedTerrain,
    heights: mappedHeights,
    heroes: blueprint.heroes.map((h) => ({ ...h })),
    enemies: blueprint.enemies.map((e) => ({ ...e })),
    shards: blueprint.shards.map((s) => ({ ...s })),
    ...(blueprint.allowedCards ? { allowedCards: blueprint.allowedCards } : {}),
    ...(blueprint.allowedSkillIndices ? { allowedSkillIndices: blueprint.allowedSkillIndices } : {}),
    ...(blueprint.curveBand ? { curveBand: blueprint.curveBand } : {})
  }
}

interface BandTemplateSpec {
  readonly presetIndex: 0 | 1 | 2 | 3
  readonly enemyMask: number
  readonly shardMask: number
  readonly allowedCards?: readonly ArenaCardId[]
  readonly allowedSkillIndices?: readonly (0 | 1)[]
}

const BAND_TEMPLATES: Readonly<Record<ArenaCurveBand, readonly BandTemplateSpec[]>> = {
  teaching: [
    { presetIndex: 1, enemyMask: 3, shardMask: 1, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 0, enemyMask: 6, shardMask: 0 },
    { presetIndex: 1, enemyMask: 3, shardMask: 0, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 2, enemyMask: 6, shardMask: 0 }
  ],
  intermediate: [
    { presetIndex: 0, enemyMask: 3, shardMask: 1, allowedSkillIndices: [1] },
    { presetIndex: 1, enemyMask: 7, shardMask: 4 },
    { presetIndex: 0, enemyMask: 3, shardMask: 0, allowedCards: ['gale_shift', 'prism_twist'], allowedSkillIndices: [1] },
    { presetIndex: 1, enemyMask: 5, shardMask: 6, allowedCards: ['gale_shift', 'prism_twist'] }
  ],
  challenge: [
    { presetIndex: 2, enemyMask: 7, shardMask: 3, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 2, enemyMask: 7, shardMask: 1, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 0, enemyMask: 7, shardMask: 3, allowedCards: ['deploy_prism', 'deploy_pulse', 'prism_twist'] },
    { presetIndex: 2, enemyMask: 5, shardMask: 7, allowedCards: ['deploy_prism', 'deploy_pulse', 'prism_twist'] },
    { presetIndex: 2, enemyMask: 7, shardMask: 3, allowedCards: ['gale_shift'] }
  ],
  catharsis: [
    { presetIndex: 3, enemyMask: 6, shardMask: 2, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 3, enemyMask: 6, shardMask: 3, allowedCards: ['gale_shift'] },
    { presetIndex: 1, enemyMask: 7, shardMask: 7, allowedCards: ['gale_shift', 'prism_twist'] }
  ],
  gambit: [
    { presetIndex: 3, enemyMask: 7, shardMask: 3 },
    { presetIndex: 3, enemyMask: 6, shardMask: 0, allowedCards: ['gale_shift', 'prism_twist'] },
    { presetIndex: 3, enemyMask: 7, shardMask: 3, allowedSkillIndices: [1] },
    { presetIndex: 3, enemyMask: 6, shardMask: 0, allowedCards: ['prism_twist'] }
  ]
}
const STRATEGY_BAND_PREFERENCE: Readonly<Record<ArenaStrategyTag, readonly ArenaCurveBand[]>> = {
  cliff_push: ['intermediate', 'challenge', 'teaching'],
  prism_refract_ff: ['gambit', 'challenge', 'catharsis'],
  pulse_domino: ['challenge', 'intermediate', 'teaching'],
  meteor_scatter: ['intermediate', 'challenge', 'catharsis'],
  swap_rescue: ['catharsis', 'intermediate', 'teaching'],
  quiet_gambit: ['gambit']
}

const TITLE_WORDS: readonly string[] = [
  'Ashen',
  'Broken',
  'Crimson',
  'Frozen',
  'Gilded',
  'Hollow',
  'Shifting',
  'Silent',
  'Verdant',
  'Warden'
]

const TITLE_NOUNS: readonly string[] = [
  'Causeway',
  'Bastion',
  'Caldera',
  'Gambit',
  'Terrace',
  'Reliquary',
  'Threshold',
  'Spire',
  'Vault',
  'Crossing'
]

const BAND_SUBTITLES: Readonly<Record<ArenaCurveBand, string>> = {
  teaching: 'Clean sightlines and a readable first push for new tacticians',
  intermediate: 'Layered elevation with a comfortable two-step tactical line',
  challenge: 'Refracted beams and narrow footing reward careful ordering',
  catharsis: 'A dramatic multi-shard payoff for confident play',
  gambit: 'Resist the flashy bait; a quiet setup unlocks the true line'
}

function beatForIndex(index: number): 1 | 2 | 3 {
  if (index <= 0) return 1
  if (index === 1) return 2
  return 3
}

function buildBlueprintFromTemplate(spec: BandTemplateSpec, band: ArenaCurveBand): ArenaLevelBlueprint {
  const base = blueprintFromPreset(ARENA_PRESETS[spec.presetIndex])
  const selectedEnemies = base.enemies
    .filter((_enemy, index) => (spec.enemyMask & (1 << index)) !== 0)
    .sort((a, b) => a.beat - b.beat)
  const enemies: ArenaBlueprintEnemy[] = selectedEnemies.map((enemy, index) => ({
    ...enemy,
    id: `enemy_${index + 1}`,
    beat: beatForIndex(index)
  }))
  const shards = base.shards.filter((_shard, index) => (spec.shardMask & (1 << index)) !== 0)
  return {
    id: base.id,
    title: base.title,
    subtitle: base.subtitle,
    biome: base.biome,
    cols: base.cols,
    rows: base.rows,
    terrain: base.terrain,
    heights: base.heights,
    heroes: base.heroes,
    enemies,
    shards,
    ...(spec.allowedCards ? { allowedCards: spec.allowedCards } : {}),
    ...(spec.allowedSkillIndices ? { allowedSkillIndices: spec.allowedSkillIndices } : {}),
    curveBand: band
  }
}

function chooseGeneratorBand(
  rng: () => number,
  targetBand: ArenaCurveBand | undefined,
  targetStrategies: readonly ArenaStrategyTag[] | undefined
): ArenaCurveBand {
  if (targetBand) return targetBand
  if (targetStrategies && targetStrategies.length > 0) {
    const tag = targetStrategies[Math.floor(rng() * targetStrategies.length) % targetStrategies.length]
    if (tag) {
      const prefs = STRATEGY_BAND_PREFERENCE[tag]
      if (prefs && prefs.length > 0) {
        return prefs[Math.floor(rng() * prefs.length) % prefs.length] ?? 'intermediate'
      }
    }
  }
  return ARENA_CURVE_BANDS[Math.floor(rng() * ARENA_CURVE_BANDS.length) % ARENA_CURVE_BANDS.length] ?? 'intermediate'
}

// ----------------------------------------------------------------------------
// Seeded variation: algebraic transforms plus local, connectivity-safe edits.
// The original template's jump-connected regions must stay connected, and all
// spawns must remain legal, so every mutation is validated before acceptance.
// ----------------------------------------------------------------------------

function cellKey(col: number, row: number): string {
  return `${col},${row}`
}

function randomFacing(rng: () => number): FacingDir {
  return GENERATOR_DIRS[Math.floor(rng() * GENERATOR_DIRS.length) % GENERATOR_DIRS.length] ?? 'n'
}

interface NearbyCell {
  readonly col: number
  readonly row: number
  readonly dCol: number
  readonly dRow: number
}

function nearbyWalkableCells(
  blueprint: ArenaLevelBlueprint,
  col: number,
  row: number,
  radius: number,
  occupied: ReadonlySet<string>
): NearbyCell[] {
  const cells: NearbyCell[] = []
  for (let dRow = -radius; dRow <= radius; dRow++) {
    for (let dCol = -radius; dCol <= radius; dCol++) {
      const distance = Math.abs(dCol) + Math.abs(dRow)
      if (distance === 0 || distance > radius) continue
      const nextCol = col + dCol
      const nextRow = row + dRow
      if (nextCol < 0 || nextCol >= blueprint.cols || nextRow < 0 || nextRow >= blueprint.rows) continue
      const terrain = blueprint.terrain[nextRow]?.[nextCol]
      if (!terrain || !terrainWalkable(terrain)) continue
      if (occupied.has(cellKey(nextCol, nextRow))) continue
      cells.push({ col: nextCol, row: nextRow, dCol, dRow })
    }
  }
  return cells
}

function pickCell<T>(cells: readonly T[], rng: () => number): T | undefined {
  if (cells.length === 0) return undefined
  return cells[Math.floor(rng() * cells.length) % cells.length]
}

function applyHeightMutations(
  terrain: readonly (readonly TileTerrain[])[],
  heights: number[][],
  occupied: ReadonlySet<string>,
  rng: () => number,
  maxHeightMutations: number
): boolean {
  const mutationCount =
    Math.floor(rng() * (maxHeightMutations + 1)) % (maxHeightMutations + 1)
  const mutated = new Set<string>()
  let changed = false
  for (let i = 0; i < mutationCount; i++) {
    const candidates: Array<{ readonly col: number; readonly row: number }> = []
    for (let row = 0; row < heights.length; row++) {
      for (let col = 0; col < (heights[row]?.length ?? 0); col++) {
        const key = cellKey(col, row)
        if (mutated.has(key) || occupied.has(key)) continue
        if (terrain[row]?.[col] === 'void') continue
        candidates.push({ col, row })
      }
    }
    const cell = pickCell(candidates, rng)
    if (!cell) break
    const current = heights[cell.row]?.[cell.col]
    if (current === undefined) continue
    const choices: number[] = []
    if (current > 0) choices.push(current - 1)
    if (current < 2) choices.push(current + 1)
    const next = pickCell(choices, rng)
    if (next === undefined) continue
    if (heights[cell.row]) heights[cell.row][cell.col] = next
    mutated.add(cellKey(cell.col, cell.row))
    changed = true
  }
  return changed
}

function varyBlueprint(
  blueprint: ArenaLevelBlueprint,
  rng: () => number,
  profile: VariationProfile
): ArenaLevelBlueprint {
  const terrain = blueprint.terrain.map((row) => [...row])
  const heights = blueprint.heights.map((row) => [...row])
  const occupied = new Set<string>()
  for (const hero of blueprint.heroes) occupied.add(cellKey(hero.col, hero.row))
  for (const enemy of blueprint.enemies) occupied.add(cellKey(enemy.col, enemy.row))
  for (const shard of blueprint.shards) occupied.add(cellKey(shard.col, shard.row))

  const heroes: ArenaBlueprintHero[] = []
  for (const hero of blueprint.heroes) {
    occupied.delete(cellKey(hero.col, hero.row))
    let col = hero.col
    let row = hero.row
    if (rng() < profile.heroJitter) {
      const pick = pickCell(
        nearbyWalkableCells(blueprint, hero.col, hero.row, HERO_JITTER_RADIUS, occupied),
        rng
      )
      if (pick) {
        col = pick.col
        row = pick.row
      }
    }
    occupied.add(cellKey(col, row))
    heroes.push({
      key: hero.key,
      col,
      row,
      facing: randomFacing(rng)
    })
  }

  const enemies: ArenaBlueprintEnemy[] = []
  for (const enemy of blueprint.enemies) {
    occupied.delete(cellKey(enemy.col, enemy.row))
    let col = enemy.col
    let row = enemy.row
    let telegraphTargetCol = enemy.telegraphTargetCol
    let telegraphTargetRow = enemy.telegraphTargetRow
    if (rng() < profile.enemyJitter) {
      const pick = pickCell(
        nearbyWalkableCells(blueprint, enemy.col, enemy.row, ENEMY_JITTER_RADIUS, occupied),
        rng
      )
      if (pick) {
        const nextTargetCol = enemy.telegraphTargetCol + pick.dCol
        const nextTargetRow = enemy.telegraphTargetRow + pick.dRow
        if (
          nextTargetCol >= 0 &&
          nextTargetCol < blueprint.cols &&
          nextTargetRow >= 0 &&
          nextTargetRow < blueprint.rows
        ) {
          col = pick.col
          row = pick.row
          telegraphTargetCol = nextTargetCol
          telegraphTargetRow = nextTargetRow
        }
      }
    }
    occupied.add(cellKey(col, row))
    enemies.push({
      id: enemy.id,
      enemyId: enemy.enemyId,
      name: enemy.name,
      hp: enemy.hp,
      beat: enemy.beat,
      col,
      row,
      facing: randomFacing(rng),
      telegraphKind: enemy.telegraphKind,
      telegraphTargetCol,
      telegraphTargetRow,
      telegraphDir: enemy.telegraphDir
    })
  }

  const shards: ArenaBlueprintShard[] = []
  for (const shard of blueprint.shards) {
    occupied.delete(cellKey(shard.col, shard.row))
    let col = shard.col
    let row = shard.row
    if (rng() < profile.shardJitter) {
      const pick = pickCell(
        nearbyWalkableCells(blueprint, shard.col, shard.row, SHARD_JITTER_RADIUS, occupied),
        rng
      )
      if (pick) {
        col = pick.col
        row = pick.row
      }
    }
    let facing = shard.facing
    if (shard.kind === 'pulse' || rng() < profile.prismFacingJitter) {
      facing = randomFacing(rng)
    }
    occupied.add(cellKey(col, row))
    shards.push({
      id: shard.id,
      kind: shard.kind,
      col,
      row,
      facing
    })
  }

  applyHeightMutations(terrain, heights, occupied, rng, profile.maxHeightMutations)

  return {
    ...blueprint,
    terrain,
    heights,
    heroes,
    enemies,
    shards
  }
}

function blueprintComponents(blueprint: ArenaLevelBlueprint): ReadonlyMap<string, number> {
  const componentByCell = new Map<string, number>()
  let componentId = 0
  for (let row = 0; row < blueprint.rows; row++) {
    for (let col = 0; col < blueprint.cols; col++) {
      const terrain = blueprint.terrain[row]?.[col]
      if (!terrain || !terrainWalkable(terrain)) continue
      const startKey = cellKey(col, row)
      if (componentByCell.has(startKey)) continue
      const queue: Array<{ readonly col: number; readonly row: number }> = [{ col, row }]
      componentByCell.set(startKey, componentId)
      let head = 0
      while (head < queue.length) {
        const current = queue[head]
        head += 1
        if (!current) continue
        const currentHeight = blueprint.heights[current.row]?.[current.col] ?? 0
        for (const direction of GENERATOR_DIRS) {
          const [dCol, dRow] = facingVector(direction)
          const nextCol = current.col + dCol
          const nextRow = current.row + dRow
          if (nextCol < 0 || nextCol >= blueprint.cols || nextRow < 0 || nextRow >= blueprint.rows) continue
          const nextTerrain = blueprint.terrain[nextRow]?.[nextCol]
          if (!nextTerrain || !terrainWalkable(nextTerrain)) continue
          const nextHeight = blueprint.heights[nextRow]?.[nextCol] ?? 0
          if (Math.abs(nextHeight - currentHeight) > 1) continue
          const nextKey = cellKey(nextCol, nextRow)
          if (componentByCell.has(nextKey)) continue
          componentByCell.set(nextKey, componentId)
          queue.push({ col: nextCol, row: nextRow })
        }
      }
      componentId += 1
    }
  }
  return componentByCell
}

function preservesWalkableConnectivity(
  base: ArenaLevelBlueprint,
  candidate: ArenaLevelBlueprint
): boolean {
  const baseComponents = blueprintComponents(base)
  const candidateComponents = blueprintComponents(candidate)
  const splitComponents = new Map<number, Set<number>>()
  for (const [key, baseComponent] of baseComponents) {
    const candidateComponent = candidateComponents.get(key)
    if (candidateComponent === undefined) continue
    let members = splitComponents.get(baseComponent)
    if (!members) {
      members = new Set<number>()
      splitComponents.set(baseComponent, members)
    }
    members.add(candidateComponent)
  }
  for (const members of splitComponents.values()) {
    if (members.size > 1) return false
  }
  return true
}

function blueprintIsValidVariation(
  base: ArenaLevelBlueprint,
  candidate: ArenaLevelBlueprint
): boolean {
  if (candidate.cols !== base.cols || candidate.rows !== base.rows) return false
  if (candidate.cols !== ARENA_LEVEL_COLS || candidate.rows !== ARENA_LEVEL_ROWS) return false
  if (candidate.heroes.length !== base.heroes.length) return false
  if (candidate.enemies.length !== base.enemies.length) return false
  if (candidate.shards.length !== base.shards.length) return false
  for (let row = 0; row < candidate.rows; row++) {
    if ((candidate.terrain[row]?.length ?? 0) !== candidate.cols) return false
    if ((candidate.heights[row]?.length ?? 0) !== candidate.cols) return false
    for (let col = 0; col < candidate.cols; col++) {
      const terrain = candidate.terrain[row]?.[col]
      const height = candidate.heights[row]?.[col]
      if (!terrain || height === undefined || !Number.isFinite(height)) return false
      if (terrain === 'void') {
        if (height !== -1) return false
      } else if (!Number.isInteger(height) || height < 0 || height > 2) {
        return false
      }
    }
  }
  const occupied = new Set<string>()
  const checkCell = (col: number, row: number): boolean => {
    if (col < 0 || col >= candidate.cols || row < 0 || row >= candidate.rows) return false
    const terrain = candidate.terrain[row]?.[col]
    if (!terrain || !terrainWalkable(terrain)) return false
    const key = cellKey(col, row)
    if (occupied.has(key)) return false
    occupied.add(key)
    return true
  }
  for (const hero of candidate.heroes) {
    if (!checkCell(hero.col, hero.row)) return false
  }
  for (const enemy of candidate.enemies) {
    if (!checkCell(enemy.col, enemy.row)) return false
    if (
      enemy.telegraphTargetCol < 0 ||
      enemy.telegraphTargetCol >= candidate.cols ||
      enemy.telegraphTargetRow < 0 ||
      enemy.telegraphTargetRow >= candidate.rows
    ) {
      return false
    }
  }
  for (const shard of candidate.shards) {
    if (!checkCell(shard.col, shard.row)) return false
  }
  return preservesWalkableConnectivity(base, candidate)
}

function buildCandidateFromTemplate(
  template: BandTemplateSpec,
  band: ArenaCurveBand,
  normalizedSeed: number,
  rng: () => number,
  opts: GenerateCandidateOptions
): ArenaLevelBlueprint {
  const controller = opts.targetStrategies && opts.targetStrategies.length > 0 ? opts.targetStrategies[0] : undefined
  let blueprint = buildBlueprintFromTemplate(template, band)
  const basePresetId = blueprint.id

  if (rng() < 0.5) {
    blueprint = rotateBlueprint180(blueprint)
  }

  const biome = opts.biome ?? GENERATOR_BIOMES[Math.floor(rng() * GENERATOR_BIOMES.length) % GENERATOR_BIOMES.length] ?? 'meadow'
  blueprint = rewriteBlueprintPalette(blueprint, biome, normalizedSeed)

  const titleWord = TITLE_WORDS[Math.floor(rng() * TITLE_WORDS.length) % TITLE_WORDS.length] ?? 'Shifting'
  const titleNoun = TITLE_NOUNS[Math.floor(rng() * TITLE_NOUNS.length) % TITLE_NOUNS.length] ?? 'Crossing'
  const title = opts.title ?? `${titleWord} ${titleNoun}`
  const subtitle = `${BAND_SUBTITLES[band]}${controller ? ` · ${controller}` : ''}`

  const paletteBase = blueprint
  let varied = paletteBase
  for (let attempt = 0; attempt < VARIATION_ATTEMPTS; attempt++) {
    const attemptSeed = (normalizedSeed + Math.imul(attempt, 0x9e3779b1)) >>> 0
    const variationRng = createSeededRng(attemptSeed ^ 0x85ebca6b)
    const candidate = varyBlueprint(paletteBase, variationRng, VARIATION_PROFILES[band])
    if (blueprintIsValidVariation(paletteBase, candidate)) {
      varied = candidate
      break
    }
  }

  const id = `gen_${basePresetId}_${band}_${normalizedSeed.toString(16)}`

  return {
    id,
    title,
    subtitle,
    biome,
    cols: varied.cols,
    rows: varied.rows,
    terrain: varied.terrain,
    heights: varied.heights,
    heroes: varied.heroes,
    enemies: varied.enemies,
    shards: varied.shards,
    ...(varied.allowedCards ? { allowedCards: varied.allowedCards } : {}),
    ...(varied.allowedSkillIndices ? { allowedSkillIndices: varied.allowedSkillIndices } : {}),
    curveBand: band
  }
}

export function generateCandidateBlueprint(seed: number, opts: GenerateCandidateOptions = {}): ArenaLevelBlueprint {
  const normalizedSeed = Math.floor(Number.isFinite(seed) ? seed : 0) >>> 0
  const rng = createSeededRng(normalizedSeed ^ 0x9e3779b9)
  const band = opts.targetBand ?? chooseGeneratorBand(rng, undefined, opts.targetStrategies)
  const templates = BAND_TEMPLATES[band]
  const template = templates[normalizedSeed % templates.length] ?? BAND_TEMPLATES.intermediate[0]
  if (!template) {
    const fallbackSpec: BandTemplateSpec = { presetIndex: 0, enemyMask: 7, shardMask: 3 }
    const fallback = buildBlueprintFromTemplate(fallbackSpec, 'intermediate')
    return {
      ...fallback,
      curveBand: 'intermediate'
    }
  }
  return buildCandidateFromTemplate(template, band, normalizedSeed, rng, opts)
}
