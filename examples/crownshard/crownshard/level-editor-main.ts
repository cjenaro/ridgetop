import {
  ARENA_CURVE_BANDS,
  ARENA_SOLVER_BUDGETS,
  ARENA_SOLVER_LEGACY_BUDGET,
  blueprintFromPreset,
  createArenaStateFromBlueprint,
  evaluateArenaBlueprint,
  generateCandidateBlueprint,
  mineCuratedLevels,
  parseBlueprint,
  serializeBlueprint
} from './arena-level-gen.ts'
import type {
  ArenaCurveBand,
  ArenaEvaluation,
  ArenaLevelBlueprint,
  ArenaSolverBudget,
  MineCuratedLevelsStats,
  MinedLevelEntry
} from './arena-level-gen.ts'
import {
  ARENA_CAMPAIGN_STAGES,
  getStageAllowedCards,
  getStageAllowedSkills
} from './arena-campaign.ts'
import type {
  ArenaCampaignCurveBand,
  ArenaCampaignStageIndex,
  ArenaCampaignStageSpec
} from './arena-campaign.ts'
import { ARENA_PRESETS, getProjectedTelegraphs } from './arena-sim.ts'
import type {
  ArenaCardId,
  ArenaHeroKey,
  ArenaTelegraphKind
} from './arena-sim.ts'
import type {
  BiomeId,
  EnemyArchetypeId,
  FacingDir,
  GridCoord,
  TileTerrain,
  WorldRegionId
} from './types.ts'
import { facingVector } from './types.ts'

const STORAGE_KEY = 'crownshard_editor_blueprint'
const COLS = 7
const ROWS = 6
const CELL_W = 96
const CELL_H = 88
const PAD_X = 24
const PAD_Y = 24
const CANVAS_W = PAD_X * 2 + COLS * CELL_W
const CANVAS_H = PAD_Y * 2 + ROWS * CELL_H

type EditorTool =
  | { readonly kind: 'terrain'; readonly terrain: TileTerrain }
  | { readonly kind: 'height'; readonly height: 0 | 1 | 2 }
  | { readonly kind: 'hero'; readonly heroKey: 'aldric' | 'vesper' | 'lyra'; readonly facing: FacingDir }
  | { readonly kind: 'enemy'; readonly enemyId: EnemyArchetypeId; readonly beat: 1 | 2 | 3; readonly telegraphKind: ArenaTelegraphKind; readonly dir: FacingDir }
  | { readonly kind: 'shard'; readonly shardKind: 'prism' | 'pulse'; readonly facing: FacingDir }
  | { readonly kind: 'erase' }

interface EditorState {
  blueprint: ArenaLevelBlueprint
  tool: EditorTool
  evaluation: ArenaEvaluation | null
  mining: readonly MinedLevelEntry[]
  mineStats: MineCuratedLevelsStats | null
  deepenStep: number
  selectedCell: GridCoord | null
  hoverCell: GridCoord | null
  toast: string
}

const DEEPER_MAX_NODES = 3600
const DEEPER_MAX_TURNS = 6
const DEEPER_MAX_DEPTH = 18
const DEEPER_MAX_STEP = 3

function solverBaseBudget(blueprint: ArenaLevelBlueprint): ArenaSolverBudget {
  if (blueprint.curveBand) return ARENA_SOLVER_BUDGETS[blueprint.curveBand]
  return ARENA_SOLVER_LEGACY_BUDGET
}

function deeperSolverBudget(base: ArenaSolverBudget, step: number): ArenaSolverBudget {
  const factor = step + 1
  return {
    maxNodes: Math.min(DEEPER_MAX_NODES, Math.max(base.maxNodes * factor, base.maxNodes + 320)),
    maxTurns: Math.min(DEEPER_MAX_TURNS, base.maxTurns + step * 2),
    maxDepth: Math.min(DEEPER_MAX_DEPTH, base.maxDepth + step * 4)
  }
}

const TERRAIN_OPTIONS: readonly TileTerrain[] = [
  'grass',
  'stone',
  'hill',
  'bridge',
  'void',
  'water',
  'lava',
  'pillar'
]
const TERRAIN_SET: ReadonlySet<string> = new Set<TileTerrain>(TERRAIN_OPTIONS)
const BIOME_OPTIONS: readonly BiomeId[] = ['meadow', 'frost', 'volcano', 'crypt', 'throne']
const BIOME_SET: ReadonlySet<string> = new Set<BiomeId>(BIOME_OPTIONS)

const BEAT_BADGES: Readonly<Record<1 | 2 | 3, string>> = { 1: '①', 2: '②', 3: '③' }

const ENEMY_DEFAULTS: Readonly<Record<string, { readonly name: string; readonly hp: number }>> = {
  orc_brute: { name: 'Orc Brute', hp: 7 },
  bone_archer: { name: 'Bone Archer', hp: 5 },
  ember_pyromancer: { name: 'Ember Pyromancer', hp: 6 }
}

const HERO_LABELS: Readonly<Record<string, string>> = {
  aldric: 'A',
  vesper: 'V',
  lyra: 'L'
}

const HERO_NAMES: Readonly<Record<string, string>> = {
  aldric: 'Aldric',
  vesper: 'Vesper',
  lyra: 'Lyra'
}

const ALL_ARENA_CARD_IDS: readonly ArenaCardId[] = [
  'deploy_prism',
  'deploy_pulse',
  'gale_shift',
  'prism_twist'
]

const CURVE_BAND_COLORS: Readonly<Record<ArenaCurveBand, string>> = {
  teaching: '#68e39c',
  intermediate: '#5de4ff',
  challenge: '#ffd166',
  catharsis: '#ff9b6b',
  gambit: '#c77dff'
}

interface CampaignCurvePoint {
  readonly stageIndex: ArenaCampaignStageIndex
  readonly stageId: string
  readonly curveBand: ArenaCampaignCurveBand
  readonly difficulty: number
  readonly inferredBand: ArenaCurveBand | 'undetermined'
}

let campaignCurvePointsCache: readonly CampaignCurvePoint[] | null = null

function getCampaignCurvePoints(): readonly CampaignCurvePoint[] {
  if (campaignCurvePointsCache) return campaignCurvePointsCache
  const points: CampaignCurvePoint[] = []
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const blueprint: ArenaLevelBlueprint = {
      id: stage.stageId,
      title: stage.title,
      subtitle: stage.subtitle,
      biome: stage.biome,
      cols: stage.cols,
      rows: stage.rows,
      terrain: stage.terrain,
      heights: stage.heights,
      heroes: stage.heroes,
      enemies: stage.enemies,
      shards: stage.shards,
      allowedCards: getStageAllowedCards(stage),
      allowedSkillIndices: getStageAllowedSkills(stage),
      curveBand: stage.curveBand
    }
    const evaluation = evaluateArenaBlueprint(blueprint)
    points.push({
      stageIndex: stage.stageIndex,
      stageId: stage.stageId,
      curveBand: stage.curveBand,
      difficulty: evaluation.cognitiveDifficulty,
      inferredBand: evaluation.inferredBand
    })
  }
  campaignCurvePointsCache = points
  return points
}

function stageIndexForBand(band: ArenaCampaignCurveBand): ArenaCampaignStageIndex {
  if (band === 'teaching') return 0
  if (band === 'intermediate') return 2
  if (band === 'challenge') return 4
  if (band === 'catharsis') return 5
  return 6
}

function bandCurveSlot(band: ArenaCampaignCurveBand): number {
  const points = getCampaignCurvePoints()
  let sum = 0
  let count = 0
  for (const point of points) {
    if (point.curveBand === band) {
      sum += point.stageIndex
      count += 1
    }
  }
  if (count === 0) return 0
  return sum / count
}

function regionForBiome(biome: BiomeId): WorldRegionId {
  if (biome === 'river') return 'silverfen'
  if (biome === 'crypt') return 'ashen_catacombs'
  if (biome === 'frost') return 'frostspire'
  if (biome === 'volcano') return 'emberwaste'
  if (biome === 'throne') return 'eclipse_dominion'
  if (biome === 'dunes') return 'sunbleached_dunes'
  if (biome === 'aether') return 'aether_isles'
  if (biome === 'expanse') return 'shattered_expanse'
  return 'solis_vale'
}

function rewardGoldForBand(band: ArenaCampaignCurveBand): number {
  if (band === 'teaching') return 50
  if (band === 'intermediate') return 90
  if (band === 'challenge') return 135
  if (band === 'catharsis') return 180
  return 260
}

function isFacingDir(value: unknown): value is FacingDir {
  return value === 'n' || value === 'e' || value === 's' || value === 'w'
}

function isCurveBand(value: unknown): value is ArenaCurveBand {
  return (
    value === 'teaching' ||
    value === 'intermediate' ||
    value === 'challenge' ||
    value === 'catharsis' ||
    value === 'gambit'
  )
}

function isTerrainOption(value: unknown): value is TileTerrain {
  return typeof value === 'string' && TERRAIN_SET.has(value)
}

function isBiomeId(value: unknown): value is BiomeId {
  return typeof value === 'string' && BIOME_SET.has(value)
}

function isHeroKey(value: unknown): value is 'aldric' | 'vesper' | 'lyra' {
  return value === 'aldric' || value === 'vesper' || value === 'lyra'
}

function isEnemyChoice(value: unknown): value is EnemyArchetypeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ENEMY_DEFAULTS, value)
}

function isTelegraphKind(value: unknown): value is ArenaTelegraphKind {
  return value === 'melee' || value === 'line' || value === 'aoe'
}

function isShardKind(value: unknown): value is 'prism' | 'pulse' {
  return value === 'prism' || value === 'pulse'
}

function isBeat(value: unknown): value is 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function getById(id: string): HTMLElement | null {
  return document.getElementById(id)
}

function getButton(id: string): HTMLButtonElement | null {
  const el = getById(id)
  return el instanceof HTMLButtonElement ? el : null
}

function getSelect(id: string): HTMLSelectElement | null {
  const el = getById(id)
  return el instanceof HTMLSelectElement ? el : null
}

function getInput(id: string): HTMLInputElement | null {
  const el = getById(id)
  return el instanceof HTMLInputElement ? el : null
}

function getCanvas(id: string): HTMLCanvasElement | null {
  const el = getById(id)
  return el instanceof HTMLCanvasElement ? el : null
}

function setText(id: string, text: string): void {
  const el = getById(id)
  if (el) el.textContent = text
}

function facingArrow(dir: FacingDir): string {
  if (dir === 'n') return '↑'
  if (dir === 'e') return '→'
  if (dir === 's') return '↓'
  return '←'
}

function facingFromSelect(select: HTMLSelectElement | null): FacingDir {
  const raw = select ? select.value : 'n'
  return isFacingDir(raw) ? raw : 'n'
}

function defaultBlueprint(): ArenaLevelBlueprint {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = parseBlueprint(stored)
      if (parsed) return parsed
    }
  } catch {
    // localStorage can be unavailable in hardened browser contexts.
  }
  return blueprintFromPreset(ARENA_PRESETS[0])
}

function withTerrain(bp: ArenaLevelBlueprint, col: number, row: number, terrain: TileTerrain): ArenaLevelBlueprint {
  const terrainRows = bp.terrain.map((line, r) =>
    r === row ? line.map((tile, c) => (c === col ? terrain : tile)) : [...line]
  )
  const heightRows = bp.heights.map((line, r) =>
    r === row
      ? line.map((value, c) => {
          if (c !== col) return value
          if (terrain === 'void') return -1
          return value < 0 ? 0 : value
        })
      : [...line]
  )
  return { ...bp, terrain: terrainRows, heights: heightRows }
}

function withHeight(bp: ArenaLevelBlueprint, col: number, row: number, height: 0 | 1 | 2): ArenaLevelBlueprint {
  const currentTerrain = bp.terrain[row]?.[col] ?? 'stone'
  const nextTerrain =
    currentTerrain === 'void'
      ? bp.terrain.map((line, r) => (r === row ? line.map((tile, c) => (c === col ? 'stone' : tile)) : [...line]))
      : bp.terrain.map((line) => [...line])
  const heightRows = bp.heights.map((line, r) =>
    r === row ? line.map((value, c) => (c === col ? height : value)) : [...line]
  )
  return { ...bp, terrain: nextTerrain, heights: heightRows }
}

function nextId(prefix: string, existingIds: readonly string[]): string {
  let index = 1
  while (existingIds.includes(`${prefix}_${index}`)) index += 1
  return `${prefix}_${index}`
}

function enemyTargetFor(
  cols: number,
  rows: number,
  col: number,
  row: number,
  kind: ArenaTelegraphKind,
  dir: FacingDir
): { col: number; row: number } {
  const [dc, dr] = facingVector(dir)
  const distance = kind === 'aoe' ? 2 : 1
  return {
    col: clampInt(col + dc * distance, 0, cols - 1),
    row: clampInt(row + dr * distance, 0, rows - 1)
  }
}

function applyToolToCell(state: EditorState, col: number, row: number): void {
  const bp = state.blueprint
  const tool = state.tool
  const heroAt = bp.heroes.find((h) => h.col === col && h.row === row)
  const enemyAt = bp.enemies.find((e) => e.col === col && e.row === row)
  const shardAt = bp.shards.find((s) => s.col === col && s.row === row)

  if (tool.kind === 'terrain') {
    state.blueprint = withTerrain(bp, col, row, tool.terrain)
    return
  }
  if (tool.kind === 'height') {
    state.blueprint = withHeight(bp, col, row, tool.height)
    return
  }
  if (tool.kind === 'hero') {
    const otherHeroes = bp.heroes.filter(
      (h) => !(h.col === col && h.row === row) && h.key !== tool.heroKey
    )
    state.blueprint = {
      ...bp,
      heroes: [...otherHeroes, { key: tool.heroKey, col, row, facing: tool.facing }]
    }
    return
  }
  if (tool.kind === 'enemy') {
    const defaults = ENEMY_DEFAULTS[tool.enemyId] ?? { name: 'Enemy', hp: 6 }
    const target = enemyTargetFor(bp.cols, bp.rows, col, row, tool.telegraphKind, tool.dir)
    if (enemyAt) {
      state.blueprint = {
        ...bp,
        enemies: bp.enemies.map((enemy) =>
          enemy.id === enemyAt.id
            ? {
                ...enemy,
                enemyId: tool.enemyId,
                name: defaults.name,
                hp: defaults.hp,
                beat: tool.beat,
                col,
                row,
                facing: tool.dir,
                telegraphKind: tool.telegraphKind,
                telegraphTargetCol: target.col,
                telegraphTargetRow: target.row,
                telegraphDir: tool.dir
              }
            : enemy
        )
      }
    } else {
      if (bp.enemies.length >= 5) {
        state.toast = 'Enemy limit reached (5)'
        return
      }
      const id = nextId('enemy', bp.enemies.map((e) => e.id))
      state.blueprint = {
        ...bp,
        enemies: [
          ...bp.enemies,
          {
            id,
            enemyId: tool.enemyId,
            name: defaults.name,
            hp: defaults.hp,
            beat: tool.beat,
            col,
            row,
            facing: tool.dir,
            telegraphKind: tool.telegraphKind,
            telegraphTargetCol: target.col,
            telegraphTargetRow: target.row,
            telegraphDir: tool.dir
          }
        ]
      }
    }
    return
  }
  if (tool.kind === 'shard') {
    if (shardAt) {
      state.blueprint = {
        ...bp,
        shards: bp.shards.map((shard) =>
          shard.id === shardAt.id
            ? { ...shard, kind: tool.shardKind, col, row, facing: tool.facing }
            : shard
        )
      }
    } else {
      if (bp.shards.length >= 6) {
        state.toast = 'Shard limit reached (6)'
        return
      }
      const id = nextId(`shard_${tool.shardKind}`, bp.shards.map((s) => s.id))
      state.blueprint = {
        ...bp,
        shards: [...bp.shards, { id, kind: tool.shardKind, col, row, facing: tool.facing }]
      }
    }
    return
  }

  // Erase: remove entity first, otherwise reset terrain tile.
  if (shardAt) {
    state.blueprint = { ...bp, shards: bp.shards.filter((s) => s.id !== shardAt.id) }
    return
  }
  if (enemyAt) {
    state.blueprint = { ...bp, enemies: bp.enemies.filter((e) => e.id !== enemyAt.id) }
    return
  }
  if (heroAt) {
    state.blueprint = { ...bp, heroes: bp.heroes.filter((h) => h.key !== heroAt.key) }
    return
  }
  state.blueprint = withTerrain(withHeight(bp, col, row, 0), col, row, 'stone')
}

function cellFromEvent(canvas: HTMLCanvasElement, event: MouseEvent): GridCoord | null {
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const scaleX = canvas.width / rect.width
  const scaleY = canvas.height / rect.height
  const x = (event.clientX - rect.left) * scaleX
  const y = (event.clientY - rect.top) * scaleY
  const col = Math.floor((x - PAD_X) / CELL_W)
  const row = Math.floor((y - PAD_Y) / CELL_H)
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null
  return { col, row }
}

function elevationColor(terrain: TileTerrain, height: number): string {
  if (terrain === 'void') return '#0b0d12'
  if (terrain === 'water') return '#17364d'
  if (terrain === 'lava') return '#5c2214'
  if (terrain === 'pillar') return '#34384a'
  if (terrain === 'bridge') return height >= 1 ? '#726044' : '#5c4e38'
  if (height >= 2) return '#7b5b2d'
  if (height === 1) return '#4d5131'
  return '#273428'
}

function terrainBadge(terrain: TileTerrain): string {
  if (terrain === 'void') return 'VOID'
  if (terrain === 'water') return 'WATER'
  if (terrain === 'lava') return 'LAVA'
  if (terrain === 'pillar') return 'PILLAR'
  return terrain.toUpperCase()
}

function drawBoard(canvas: HTMLCanvasElement, state: EditorState): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const bp = state.blueprint
  const arena = createArenaStateFromBlueprint(bp)

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#0d1119'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // Cells & elevation
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const x = PAD_X + col * CELL_W
      const y = PAD_Y + row * CELL_H
      const terrain = bp.terrain[row]?.[col] ?? 'stone'
      const height = terrain === 'void' ? -1 : (bp.heights[row]?.[col] ?? 0)
      ctx.fillStyle = elevationColor(terrain, height)
      ctx.fillRect(x + 2, y + 2, CELL_W - 4, CELL_H - 4)

      ctx.strokeStyle = state.selectedCell && state.selectedCell.col === col && state.selectedCell.row === row ? '#ffd166' : '#1d2533'
      ctx.lineWidth = state.selectedCell && state.selectedCell.col === col && state.selectedCell.row === row ? 2.5 : 1
      ctx.strokeRect(x + 2, y + 2, CELL_W - 4, CELL_H - 4)

      ctx.fillStyle = 'rgba(238, 244, 255, 0.75)'
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillText(terrainBadge(terrain), x + 10, y + 9)

      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)'
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'right'
      ctx.fillText(terrain === 'void' ? '—' : `H${height}`, x + CELL_W - 10, y + 9)

      // Subtle height step hatch for elevated terraces
      if (terrain !== 'void' && height >= 1) {
        ctx.strokeStyle = height >= 2 ? 'rgba(255, 214, 130, 0.35)' : 'rgba(211, 232, 150, 0.22)'
        ctx.beginPath()
        ctx.moveTo(x + 10, y + CELL_H - 10)
        ctx.lineTo(x + 10 + height * 16, y + CELL_H - 10)
        ctx.stroke()
      }
    }
  }

  // Live refracted telegraph beams
  const projected = getProjectedTelegraphs(arena)
  const beatColors: Readonly<Record<1 | 2 | 3, string>> = {
    1: 'rgba(255, 107, 107, 0.9)',
    2: 'rgba(255, 159, 67, 0.9)',
    3: 'rgba(178, 107, 255, 0.9)'
  }
  for (const proj of projected) {
    const source = arena.units.find((u) => u.id === proj.unitId)
    if (!source) continue
    const color = beatColors[proj.beat]
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 3
    ctx.setLineDash(proj.telegraph.kind === 'line' ? [] : [6, 5])

    let prevCol = source.col
    let prevRow = source.row
    for (const cell of proj.trace.cells) {
      const x1 = PAD_X + (prevCol + 0.5) * CELL_W
      const y1 = PAD_Y + (prevRow + 0.5) * CELL_H
      const x2 = PAD_X + (cell.col + 0.5) * CELL_W
      const y2 = PAD_Y + (cell.row + 0.5) * CELL_H
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()

      ctx.fillStyle = color
      ctx.globalAlpha = proj.telegraph.kind === 'aoe' ? 0.22 : 0.12
      ctx.fillRect(PAD_X + cell.col * CELL_W + 4, PAD_Y + cell.row * CELL_H + 4, CELL_W - 8, CELL_H - 8)
      ctx.globalAlpha = 1
      prevCol = cell.col
      prevRow = cell.row
    }

    if (proj.trace.cells.length > 0) {
      const last = proj.trace.cells[proj.trace.cells.length - 1]
      if (last) {
        const cx = PAD_X + (last.col + 0.5) * CELL_W
        const cy = PAD_Y + (last.row + 0.5) * CELL_H
        const [dc, dr] = facingVector(proj.trace.finalDir)
        ctx.beginPath()
        ctx.moveTo(cx + dc * 17, cy + dr * 17)
        ctx.lineTo(cx - dr * 8, cy - dc * 8)
        ctx.lineTo(cx + dr * 8, cy + dc * 8)
        ctx.closePath()
        ctx.fill()
      }
    }
    ctx.setLineDash([])
  }

  // Shards
  for (const shard of bp.shards) {
    const cx = PAD_X + (shard.col + 0.5) * CELL_W
    const cy = PAD_Y + (shard.row + 0.5) * CELL_H
    ctx.save()
    ctx.translate(cx, cy)
    if (shard.kind === 'prism') {
      ctx.fillStyle = '#5de4ff'
      ctx.strokeStyle = '#d9fbff'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(0, -18)
      ctx.lineTo(16, 0)
      ctx.lineTo(0, 18)
      ctx.lineTo(-16, 0)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    } else {
      ctx.fillStyle = '#ff8a3d'
      ctx.strokeStyle = '#ffe0bd'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(0, 0, 14, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.fillStyle = '#07101a'
    ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(shard.kind === 'prism' ? '◆' : '✹', 0, 1)
    ctx.restore()
    ctx.fillStyle = '#eaf6ff'
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(facingArrow(shard.facing), cx + 24, cy - 22)
  }

  // Heroes
  for (const hero of bp.heroes) {
    const cx = PAD_X + (hero.col + 0.5) * CELL_W
    const cy = PAD_Y + (hero.row + 0.5) * CELL_H
    ctx.fillStyle = '#2f80ed'
    ctx.strokeStyle = '#b9dcff'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(cx, cy - 6, 19, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#f4fbff'
    ctx.font = '800 16px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(HERO_LABELS[hero.key] ?? '?', cx, cy - 5)
    ctx.fillStyle = '#d7e6ff'
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText(HERO_NAMES[hero.key] ?? hero.key, cx, cy + 24)
    ctx.fillStyle = '#ffd166'
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(facingArrow(hero.facing), cx + 24, cy - 22)
  }

  // Enemies
  for (const enemy of bp.enemies) {
    const cx = PAD_X + (enemy.col + 0.5) * CELL_W
    const cy = PAD_Y + (enemy.row + 0.5) * CELL_H
    ctx.fillStyle = '#c43b4b'
    ctx.strokeStyle = '#ffd0d6'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(cx, cy - 6, 19, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#fff5f6'
    ctx.font = '800 13px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(BEAT_BADGES[enemy.beat], cx, cy - 4)
    ctx.fillStyle = '#ffd9dd'
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText(enemy.name, cx, cy + 24)

    // Beat badge pill in the cell corner
    ctx.fillStyle = 'rgba(196, 59, 75, 0.95)'
    ctx.beginPath()
    ctx.arc(PAD_X + enemy.col * CELL_W + CELL_W - 16, PAD_Y + enemy.row * CELL_H + 16, 12, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = '700 12px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText(BEAT_BADGES[enemy.beat], PAD_X + enemy.col * CELL_W + CELL_W - 16, PAD_Y + enemy.row * CELL_H + 17)
    // Telegraph direction marker
    ctx.fillStyle = '#ff9b9b'
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(facingArrow(enemy.telegraphDir), cx - 25, cy - 21)
  }

  // Hover outline
  if (state.hoverCell) {
    const x = PAD_X + state.hoverCell.col * CELL_W
    const y = PAD_Y + state.hoverCell.row * CELL_H
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.8)'
    ctx.lineWidth = 2
    ctx.strokeRect(x + 3, y + 3, CELL_W - 6, CELL_H - 6)
  }
}

function renderStatus(state: EditorState): void {
  const bp = state.blueprint
  setText('bp-title', bp.title)
  setText('bp-subtitle', bp.subtitle)
  setText(
    'bp-meta',
    `id: ${bp.id} · ${bp.biome} · ${bp.cols}×${bp.rows} · heroes ${bp.heroes.length} · enemies ${bp.enemies.length} · shards ${bp.shards.length}${bp.curveBand ? ` · target ${bp.curveBand}` : ''}`
  )
  const toast = getById('editor-toast')
  if (toast) toast.textContent = state.toast
}

function solverOutcomeText(ev: ArenaEvaluation): string {
  if (ev.solverOutcome === 'solved') {
    return `Solved — clean winning line found in ${ev.minSteps} step${ev.minSteps === 1 ? '' : 's'} (${ev.nodesExpanded} nodes)`
  }
  if (ev.solverOutcome === 'exhausted') {
    return `Exhausted — full search within the turn limit found no clean win (${ev.nodesExpanded} nodes, ${ev.solverBudget.maxTurns}-turn limit)`
  }
  return `Search limited — stopped at its search limit (${ev.nodesExpanded}/${ev.solverBudget.maxNodes} nodes, ${ev.solverBudget.maxTurns}-turn limit); solvability undetermined`
}

function formatBandMatch(blueprint: ArenaLevelBlueprint, ev: ArenaEvaluation): string {
  if (blueprint.curveBand === undefined) return 'band n/a'
  if (ev.inferredBand === 'undetermined') return 'band undetermined'
  return ev.inferredBand === blueprint.curveBand
    ? `band ${blueprint.curveBand} match`
    : `band off (${blueprint.curveBand}→${ev.inferredBand})`
}

function formatBandFitComponents(blueprint: ArenaLevelBlueprint, ev: ArenaEvaluation): string {
  const orderPct = Math.round(ev.orderSensitivity * 100)
  const quiet = ev.quietSetupRequired ? 'yes' : 'no'
  return `lines ${ev.distinctWinningLines} · order ${orderPct}% · quiet ${quiet} · ${formatBandMatch(blueprint, ev)}`
}

function renderEvaluation(state: EditorState): void {
  const ev = state.evaluation
  const verdictEl = getById('eval-verdict')
  if (verdictEl) {
    const undetermined = ev ? ev.solverOutcome === 'search-limited' : false
    verdictEl.textContent = ev
      ? undetermined
        ? 'UNDETERMINED'
        : ev.verdict === 'accept'
          ? 'ACCEPT'
          : 'REJECT'
      : '—'
    verdictEl.className = `verdict-pill ${
      ev ? (undetermined ? 'undetermined' : ev.verdict === 'accept' ? 'accept' : 'reject') : 'idle'
    }`
  }
  if (!ev) {
    setText('eval-quality', '—')
    setText('eval-difficulty', '—')
    setText('eval-band', '—')
    setText('eval-naive', 'Not evaluated')
    setText('eval-onestep', 'Not evaluated')
    setText('eval-solver', 'Not evaluated')
    setText('eval-lines', '—')
    setText('eval-sensitivity', '—')
    setText('eval-quiet', '—')
    setText('eval-tags', '—')
    setText('eval-reasons', 'Press Evaluate Level to run the strategy-verified solver.')
    setText('eval-line', '—')
    return
  }
  setText(
    'eval-quality',
    `${ev.qualityScore} / 100 · ${formatBandFitComponents(state.blueprint, ev)}`
  )
  setText(
    'eval-difficulty',
    ev.difficultyMeasured ? `${ev.cognitiveDifficulty} / 100` : 'Undetermined — not measured'
  )
  setText(
    'eval-band',
    ev.inferredBand === 'undetermined'
      ? 'Undetermined — not inferred'
      : `${ev.inferredBand}${ev.quietSetupRequired ? ' · quiet setup' : ''}`
  )
  setText(
    'eval-naive',
    `${ev.naiveWinsClean ? 'CLEAN WIN' : 'FAILS'} — ${ev.naiveOutcome}`
  )
  setText(
    'eval-onestep',
    `${ev.oneStepWinsClean ? 'CLEAN WIN' : 'FAILS'} — ${ev.oneStepOutcome}`
  )
  setText('eval-solver', solverOutcomeText(ev))
  setText('eval-lines', `${ev.distinctWinningLines}`)
  setText('eval-sensitivity', `${Math.round(ev.orderSensitivity * 100)}%`)
  setText('eval-quiet', ev.quietSetupRequired ? 'Yes — quiet 0-dmg opening' : 'No')
  setText(
    'eval-tags',
    ev.strategiesTriggered.length > 0 ? ev.strategiesTriggered.join(' · ') : 'none'
  )
  const lineEl = getById('eval-line')
  if (lineEl) {
    lineEl.innerHTML = ''
    if (ev.sampleWinningLine.length === 0) {
      lineEl.textContent = 'No verified clean winning line.'
    } else {
      const ordered = document.createElement('ol')
      ordered.className = 'line-list'
      for (const step of ev.sampleWinningLine) {
        const li = document.createElement('li')
        li.textContent = step
        ordered.appendChild(li)
      }
      lineEl.appendChild(ordered)
    }
  }
  const reasonsEl = getById('eval-reasons')
  if (reasonsEl) {
    reasonsEl.innerHTML = ''
    const list = document.createElement('ul')
    list.className = 'reason-list'
    for (const reason of ev.reasons) {
      const li = document.createElement('li')
      li.textContent = reason
      li.className = reason.startsWith('search-limited')
        ? 'warn'
        : reason.startsWith('tactical') || reason.startsWith('myopic') || reason.startsWith('quiet') || reason.startsWith('order') || reason.startsWith('strategies')
          ? 'good'
          : 'bad'
      list.appendChild(li)
    }
    reasonsEl.appendChild(list)
  }
}

function renderMiningSummary(state: EditorState): void {
  const summaryEl = getById('mine-summary')
  if (!summaryEl) return
  const stats = state.mineStats
  if (!stats) {
    summaryEl.textContent = 'No mining run yet.'
    return
  }
  summaryEl.textContent =
    `${stats.generated} generated · ${stats.accepted} accepted · ` +
    `${stats.undetermined} undetermined (search-limited) · ` +
    `${stats.rejectedForReason} rejected for a stated reason · ` +
    `${stats.duplicates} duplicates · ${Math.round(stats.acceptRate * 100)}% accept`
}

function renderMining(state: EditorState): void {
  renderMiningSummary(state)
  const listEl = getById('mine-list')
  if (!listEl) return
  listEl.innerHTML = ''
  if (state.mining.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'empty-note'
    empty.textContent = 'No curated candidates yet. Press “Mine Batch (24)”.'
    listEl.appendChild(empty)
    return
  }
  state.mining.forEach((entry, index) => {
    const card = document.createElement('button')
    card.type = 'button'
    card.className = 'mine-card'
    const title = document.createElement('div')
    title.className = 'mine-title'
    title.textContent = `${index + 1}. ${entry.blueprint.title}`
    const meta = document.createElement('div')
    meta.className = 'mine-meta'
    const ev = entry.evaluation
    meta.textContent =
      `Band fit ${ev.qualityScore}/100 (${formatBandFitComponents(entry.blueprint, ev)}) · ` +
      `${ev.inferredBand} · ${entry.blueprint.biome}`
    const tags = document.createElement('div')
    tags.className = 'mine-tags'
    tags.textContent = entry.evaluation.strategiesTriggered.join(' · ') || 'no strategy tag'
    card.append(title, meta, tags)
    card.addEventListener('click', () => {
      state.blueprint = entry.blueprint
      state.evaluation = entry.evaluation
      state.deepenStep = 0
      state.selectedCell = null
      state.toast = `Loaded curated level: ${entry.blueprint.title}`
      const canvas = getCanvas('editor-grid')
      if (canvas) drawBoard(canvas, state)
      renderStatus(state)
      renderEvaluation(state)
      renderCampaignCurve(state)
    })
    listEl.appendChild(card)
  })
}

function formatBlueprintTs(bp: ArenaLevelBlueprint): string {
  const cleaned: ArenaLevelBlueprint = {
    id: bp.id,
    title: bp.title,
    subtitle: bp.subtitle,
    biome: bp.biome,
    cols: bp.cols,
    rows: bp.rows,
    terrain: bp.terrain,
    heights: bp.heights,
    heroes: bp.heroes,
    enemies: bp.enemies,
    shards: bp.shards,
    ...(bp.allowedCards ? { allowedCards: bp.allowedCards } : {}),
    ...(bp.allowedSkillIndices ? { allowedSkillIndices: bp.allowedSkillIndices } : {}),
    ...(bp.curveBand ? { curveBand: bp.curveBand } : {})
  }
  return `export const customArenaBlueprint = ${JSON.stringify(cleaned, null, 2)} satisfies ArenaLevelBlueprint\n`
}

export function formatCampaignStageTs(
  bp: ArenaLevelBlueprint,
  evaluation: ArenaEvaluation | null
): string {
  const evaluatedBand =
    evaluation && evaluation.inferredBand !== 'undetermined' ? evaluation.inferredBand : undefined
  const band: ArenaCampaignCurveBand = bp.curveBand ?? evaluatedBand ?? 'intermediate'
  const allowedSkillIndices: (0 | 1)[] = bp.allowedSkillIndices
    ? [...bp.allowedSkillIndices]
    : [0, 1]
  const allowedCards: ArenaCardId[] = bp.allowedCards
    ? [...bp.allowedCards]
    : [...ALL_ARENA_CARD_IDS]
  const seenHeroes = new Set<ArenaHeroKey>()
  const unlockedHeroes: ArenaHeroKey[] = []
  for (const hero of bp.heroes) {
    if (seenHeroes.has(hero.key)) continue
    seenHeroes.add(hero.key)
    unlockedHeroes.push(hero.key)
  }
  const stage: ArenaCampaignStageSpec = {
    stageIndex: stageIndexForBand(band),
    stageId: bp.id,
    region: regionForBiome(bp.biome),
    title: bp.title,
    subtitle: bp.subtitle,
    curveBand: band,
    mechanicIntroTitle: 'Custom Tactics Briefing',
    mechanicIntroTip:
      'Read every enemy beat, then combine hero skills with shard geometry to clear the board with all deployed heroes standing.',
    unlockedHeroes,
    allowedSkillIndices,
    allowedCards,
    rewardGold: rewardGoldForBand(band),
    biome: bp.biome,
    cols: bp.cols,
    rows: bp.rows,
    terrain: bp.terrain,
    heights: bp.heights,
    heroes: bp.heroes,
    enemies: bp.enemies,
    shards: bp.shards
  }
  return `export const customCampaignStage = ${JSON.stringify(stage, null, 2)} satisfies ArenaCampaignStageSpec\n`
}

function renderCampaignCurve(state: EditorState): void {
  const canvas = getCanvas('campaign-curve')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const points = getCampaignCurvePoints()
  const width = canvas.width
  const height = canvas.height
  const padLeft = 38
  const padRight = 18
  const padTop = 24
  const padBottom = 40
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom
  const maxStage = Math.max(1, points.length - 1)

  const yFor = (value: number): number => {
    const clamped = clampInt(value, 0, 100)
    return padTop + (1 - clamped / 100) * plotH
  }
  const xForSlot = (slot: number): number => padLeft + (plotW * slot) / maxStage

  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#0d1119'
  ctx.fillRect(0, 0, width, height)

  // Grid lines + y-axis labels.
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let value = 0; value <= 100; value += 25) {
    const y = yFor(value)
    ctx.strokeStyle = value === 0 ? 'rgba(140, 160, 189, 0.4)' : 'rgba(140, 160, 189, 0.14)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(padLeft, y)
    ctx.lineTo(width - padRight, y)
    ctx.stroke()
    ctx.fillStyle = 'rgba(140, 160, 189, 0.85)'
    ctx.fillText(String(value), padLeft - 8, y)
  }

  // Bars colored by curve band.
  const barWidth = Math.min(28, Math.max(14, plotW / Math.max(8, points.length * 2)))
  const baseline = yFor(0)
  for (let i = 0; i < points.length; i++) {
    const point = points[i]
    if (!point) continue
    const x = xForSlot(point.stageIndex)
    const y = yFor(point.difficulty)
    ctx.fillStyle = CURVE_BAND_COLORS[point.curveBand]
    ctx.globalAlpha = 0.22
    ctx.fillRect(x - barWidth / 2, y, barWidth, baseline - y)
    ctx.globalAlpha = 1
  }

  // Campaign curve polyline + stage dots.
  ctx.strokeStyle = 'rgba(207, 231, 255, 0.55)'
  ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = 0; i < points.length; i++) {
    const point = points[i]
    if (!point) continue
    const x = xForSlot(point.stageIndex)
    const y = yFor(point.difficulty)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()

  for (const point of points) {
    const x = xForSlot(point.stageIndex)
    const y = yFor(point.difficulty)
    const color = CURVE_BAND_COLORS[point.curveBand]
    ctx.fillStyle = '#0d1119'
    ctx.beginPath()
    ctx.arc(x, y, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = color
    ctx.strokeStyle = '#eaf6ff'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(x, y, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#e7eefb'
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(String(point.difficulty), x, y - 10)

    ctx.fillStyle = 'rgba(140, 160, 189, 0.95)'
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textBaseline = 'top'
    ctx.fillText(`S${point.stageIndex}`, x, height - padBottom + 6)
    ctx.fillStyle = 'rgba(140, 160, 189, 0.72)'
    ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.fillText(point.stageId, x, height - padBottom + 19, 72)
  }

  // Accepted candidates from the most recent Mine Batch as dots by band.
  for (let i = 0; i < state.mining.length; i++) {
    const entry = state.mining[i]
    if (!entry) continue
    const band = entry.evaluation.inferredBand
    if (band === 'undetermined') continue
    const slot = bandCurveSlot(band)
    const jitter = ((i % 5) - 2) * 0.045
    const x = xForSlot(Math.max(0, Math.min(points.length - 1, slot + jitter)))
    const y = yFor(entry.evaluation.cognitiveDifficulty)
    ctx.fillStyle = CURVE_BAND_COLORS[band]
    ctx.globalAlpha = 0.78
    ctx.beginPath()
    ctx.arc(x, y, 3.6, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = 'rgba(8, 12, 18, 0.85)'
    ctx.lineWidth = 1
    ctx.stroke()
  }

  // Current editor level marker + neighbor gap/spike check.
  const note = getById('campaign-curve-note')
  const evaluation = state.evaluation
  if (!evaluation) {
    if (note) {
      note.textContent =
        'Current level is not evaluated yet — press Evaluate Level to mark it on the campaign curve.'
    }
    return
  }

  const band = evaluation.inferredBand
  if (band === 'undetermined' || !evaluation.difficultyMeasured) {
    if (note) {
      note.textContent =
        `Editor level: difficulty and band undetermined — solver stopped at its search limit ` +
        `(${evaluation.nodesExpanded}/${evaluation.solverBudget.maxNodes} nodes, ` +
        `${evaluation.solverBudget.maxTurns}-turn limit). Press “Evaluate deeper” for a larger budget.`
    }
    return
  }
  const slot = bandCurveSlot(band)
  const x = xForSlot(Math.max(0, Math.min(points.length - 1, slot)))
  const y = yFor(evaluation.cognitiveDifficulty)

  ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(x, padTop)
  ctx.lineTo(x, baseline)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(Math.PI / 4)
  ctx.fillStyle = '#ffd166'
  ctx.strokeStyle = '#0d1119'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.rect(-7, -7, 14, 14)
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  ctx.fillStyle = '#ffd166'
  ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.fillText(`LEVEL ${evaluation.cognitiveDifficulty}`, x, Math.max(padTop + 6, y - 14))

  const nearestSlot = Math.round(slot)
  const neighborValues: number[] = []
  if (nearestSlot > 0) {
    const left = points[nearestSlot - 1]
    if (left) neighborValues.push(left.difficulty)
  }
  if (nearestSlot < points.length - 1) {
    const right = points[nearestSlot + 1]
    if (right) neighborValues.push(right.difficulty)
  }
  const neighborAverage =
    neighborValues.length > 0
      ? neighborValues.reduce((sum, value) => sum + value, 0) / neighborValues.length
      : evaluation.cognitiveDifficulty
  const delta = evaluation.cognitiveDifficulty - neighborAverage
  let flag = 'in line with neighbors'
  if (neighborValues.length > 0 && delta >= 12) {
    flag = `SPIKE +${Math.round(delta)} vs neighbors`
  } else if (neighborValues.length > 0 && delta <= -12) {
    flag = `GAP ${Math.round(delta)} vs neighbors`
  }
  const targetMismatch =
    state.blueprint.curveBand && state.blueprint.curveBand !== evaluation.inferredBand
      ? ` · target ${state.blueprint.curveBand} mismatch`
      : ''
  if (note) {
    const neighborText = neighborValues.length > 0 ? neighborValues.join('/') : '—'
    note.textContent =
      `Editor level: difficulty ${evaluation.cognitiveDifficulty} (${evaluation.inferredBand}) · ` +
      `neighbors ${neighborText} · ${flag}${targetMismatch}`
  }
}

function copyText(text: string, state: EditorState, label: string): void {
  const fallback = (): void => {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
      document.execCommand('copy')
      state.toast = `${label} copied`
    } catch {
      state.toast = `Copy failed for ${label}`
    }
    document.body.removeChild(area)
    renderStatus(state)
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(
      () => {
        state.toast = `${label} copied`
        renderStatus(state)
      },
      () => {
        fallback()
      }
    )
  } else {
    fallback()
  }
}

function buildToolFromButton(button: HTMLButtonElement, state: EditorState): EditorTool | null {
  const kind = button.dataset.tool
  if (kind === 'terrain') {
    const terrain = button.dataset.terrain
    if (isTerrainOption(terrain)) return { kind: 'terrain', terrain }
  }
  if (kind === 'height') {
    const raw = Number(button.dataset.height)
    if (raw === 0 || raw === 1 || raw === 2) return { kind: 'height', height: raw }
  }
  if (kind === 'hero') {
    const heroKey = button.dataset.hero
    if (isHeroKey(heroKey)) {
      const facingSelect = getSelect('hero-facing')
      const fallbackFacing = state.blueprint.heroes.find((h) => h.key === heroKey)?.facing ?? 'n'
      return {
        kind: 'hero',
        heroKey,
        facing: facingSelect ? facingFromSelect(facingSelect) : fallbackFacing
      }
    }
  }
  if (kind === 'enemy') {
    const archetypeSelect = getSelect('enemy-archetype')
    const beatSelect = getSelect('enemy-beat')
    const kindSelect = getSelect('enemy-kind')
    const dirSelect = getSelect('enemy-dir')
    const rawEnemy = archetypeSelect ? archetypeSelect.value : 'orc_brute'
    const rawBeat = beatSelect ? Number(beatSelect.value) : 1
    const rawKind = kindSelect ? kindSelect.value : 'melee'
    const dir = facingFromSelect(dirSelect)
    const enemyId = isEnemyChoice(rawEnemy) ? rawEnemy : 'orc_brute'
    const beat = isBeat(rawBeat) ? rawBeat : 1
    const telegraphKind = isTelegraphKind(rawKind) ? rawKind : 'melee'
    return { kind: 'enemy', enemyId, beat, telegraphKind, dir }
  }
  if (kind === 'shard') {
    const kindSelect = getSelect('shard-kind')
    const dirSelect = getSelect('shard-facing')
    const rawKind = kindSelect ? kindSelect.value : 'prism'
    const shardKind = isShardKind(rawKind) ? rawKind : 'prism'
    return { kind: 'shard', shardKind, facing: facingFromSelect(dirSelect) }
  }
  if (kind === 'erase') return { kind: 'erase' }
  return null
}

function markActiveTool(buttons: readonly HTMLButtonElement[], state: EditorState): void {
  for (const button of buttons) {
    const kind = button.dataset.tool
    const active =
      kind === state.tool.kind &&
      (kind !== 'terrain' || button.dataset.terrain === (state.tool.kind === 'terrain' ? state.tool.terrain : '')) &&
      (kind !== 'height' || Number(button.dataset.height) === (state.tool.kind === 'height' ? state.tool.height : -1)) &&
      (kind !== 'hero' || button.dataset.hero === (state.tool.kind === 'hero' ? state.tool.heroKey : ''))
    button.classList.toggle('active', active)
  }
}

function redraw(canvas: HTMLCanvasElement, state: EditorState): void {
  drawBoard(canvas, state)
  renderStatus(state)
}

function syncFromBlueprintUi(state: EditorState): void {
  const bandSelect = getSelect('gen-band')
  if (bandSelect && state.blueprint.curveBand) {
    bandSelect.value = state.blueprint.curveBand
  }
  const biomeSelect = getSelect('gen-biome')
  if (biomeSelect && BIOME_OPTIONS.some((biome) => biome === state.blueprint.biome)) {
    biomeSelect.value = state.blueprint.biome
  }
}

function bindEditor(): void {
  const canvas = getCanvas('editor-grid')
  if (!canvas) return
  canvas.width = CANVAS_W
  canvas.height = CANVAS_H

  const state: EditorState = {
    blueprint: defaultBlueprint(),
    tool: { kind: 'terrain', terrain: 'grass' },
    evaluation: null,
    mining: [],
    mineStats: null,
    deepenStep: 0,
    selectedCell: null,
    hoverCell: null,
    toast: 'Paint terrain, place units, or generate a seeded diorama.'
  }

  const toolButtons: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-tool]')
  )

  for (const button of toolButtons) {
    button.addEventListener('click', () => {
      const tool = buildToolFromButton(button, state)
      if (!tool) return
      state.tool = tool
      markActiveTool(toolButtons, state)
      state.toast = `Tool: ${tool.kind}`
      renderStatus(state)
    })
  }
  markActiveTool(toolButtons, state)

  // Sync tool controls when enemy/shard selectors change.
  const toolControlIds = ['hero-facing', 'enemy-archetype', 'enemy-beat', 'enemy-kind', 'enemy-dir', 'shard-kind', 'shard-facing']
  for (const id of toolControlIds) {
    const control = getSelect(id)
    if (!control) continue
    control.addEventListener('change', () => {
      if (state.tool.kind === 'enemy' || state.tool.kind === 'shard' || state.tool.kind === 'hero') {
        const activeButton =
          state.tool.kind === 'enemy'
            ? toolButtons.find((b) => b.dataset.tool === 'enemy')
            : state.tool.kind === 'shard'
              ? toolButtons.find((b) => b.dataset.tool === 'shard')
              : toolButtons.find((b) => b.dataset.tool === 'hero' && b.dataset.hero === (state.tool.kind === 'hero' ? state.tool.heroKey : ''))
        if (activeButton) {
          const updated = buildToolFromButton(activeButton, state)
          if (updated) state.tool = updated
        }
      }
    })
  }

  canvas.addEventListener('mousemove', (event) => {
    const cell = cellFromEvent(canvas, event)
    if (
      (cell && state.hoverCell && cell.col === state.hoverCell.col && cell.row === state.hoverCell.row) ||
      (!cell && !state.hoverCell)
    ) {
      return
    }
    state.hoverCell = cell
    drawBoard(canvas, state)
  })
  canvas.addEventListener('mouseleave', () => {
    state.hoverCell = null
    drawBoard(canvas, state)
  })
  canvas.addEventListener('click', (event) => {
    const cell = cellFromEvent(canvas, event)
    if (!cell) return
    state.selectedCell = cell
    applyToolToCell(state, cell.col, cell.row)
    state.evaluation = null
    state.deepenStep = 0
    redraw(canvas, state)
    renderEvaluation(state)
    renderCampaignCurve(state)
    const existing = getById('editor-status-note')
    if (existing) existing.textContent = `Cell (${cell.col}, ${cell.row}) → ${state.tool.kind}`
  })

  // Load preset shortcuts
  const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-preset]'))
  for (const button of presetButtons) {
    button.addEventListener('click', () => {
      const rawIndex = Number(button.dataset.preset)
      if (rawIndex >= 0 && rawIndex < ARENA_PRESETS.length) {
        let presetIndex = 0
        if (rawIndex === 1) presetIndex = 1
        else if (rawIndex === 2) presetIndex = 2
        else if (rawIndex === 3) presetIndex = 3
        const preset = ARENA_PRESETS[presetIndex]
        if (preset) {
          state.blueprint = blueprintFromPreset(preset)
          state.evaluation = null
          state.deepenStep = 0
          state.selectedCell = null
          state.toast = `Loaded preset: ${preset.title}`
          redraw(canvas, state)
          renderEvaluation(state)
          renderCampaignCurve(state)
          syncFromBlueprintUi(state)
        }
      }
    })
  }

  const runEvaluation = (deeper: boolean): void => {
    if (deeper) {
      state.deepenStep = Math.min(DEEPER_MAX_STEP, state.deepenStep + 1)
    } else {
      state.deepenStep = 0
    }
    const baseBudget = solverBaseBudget(state.blueprint)
    const budget = deeper ? deeperSolverBudget(baseBudget, state.deepenStep) : baseBudget
    const options = deeper
      ? {
          maxNodes: budget.maxNodes,
          maxTurns: budget.maxTurns,
          maxDepth: budget.maxDepth
        }
      : {}
    state.evaluation = evaluateArenaBlueprint(state.blueprint, options)
    const ev = state.evaluation
    const outcomeLabel =
      ev.solverOutcome === 'solved'
        ? 'SOLVED'
        : ev.solverOutcome === 'exhausted'
          ? 'EXHAUSTED'
          : 'SEARCH-LIMITED'
    state.toast = deeper
      ? `Evaluated deeper (${budget.maxNodes} nodes, ${budget.maxTurns} turns): ${outcomeLabel}`
      : `Evaluated: ${ev.verdict.toUpperCase()} · solver ${outcomeLabel} · Band fit ${ev.qualityScore}/100 (${formatBandFitComponents(state.blueprint, ev)})`
    renderStatus(state)
    renderEvaluation(state)
    renderCampaignCurve(state)
    drawBoard(canvas, state)
  }
  const evaluate = (): void => {
    runEvaluation(false)
  }

  const evaluateButton = getButton('btn-evaluate')
  if (evaluateButton) evaluateButton.addEventListener('click', evaluate)
  const evaluateDeeperButton = getButton('btn-evaluate-deeper')
  if (evaluateDeeperButton) {
    evaluateDeeperButton.addEventListener('click', () => {
      runEvaluation(true)
    })
  }

  const generateButton = getButton('btn-generate')
  if (generateButton) {
    generateButton.addEventListener('click', () => {
      const seedInput = getInput('gen-seed')
      const seed = seedInput ? Number(seedInput.value) : 1
      const bandSelect = getSelect('gen-band')
      const rawBand = bandSelect ? bandSelect.value : 'gambit'
      const band = isCurveBand(rawBand) ? rawBand : undefined
      const biomeSelect = getSelect('gen-biome')
      const rawBiome = biomeSelect ? biomeSelect.value : ''
      const biome = isBiomeId(rawBiome) ? rawBiome : undefined
      const bp = generateCandidateBlueprint(
        Number.isFinite(seed) ? seed : 1,
        {
          ...(band ? { targetBand: band } : {}),
          ...(biome ? { biome } : {})
        }
      )
      state.blueprint = bp
      state.evaluation = null
      state.deepenStep = 0
      state.selectedCell = null
      state.toast = `Generated seeded blueprint #${Number.isFinite(seed) ? seed : 1}`
      redraw(canvas, state)
      renderEvaluation(state)
      evaluate()
    })
  }

  const mineButton = getButton('btn-mine')
  if (mineButton) {
    mineButton.addEventListener('click', () => {
      const seedInput = getInput('gen-seed')
      const seed = seedInput ? Number(seedInput.value) : 1
      const bandSelect = getSelect('gen-band')
      const rawBand = bandSelect ? bandSelect.value : 'gambit'
      const band = isCurveBand(rawBand) ? rawBand : undefined
      const biomeSelect = getSelect('gen-biome')
      const rawBiome = biomeSelect ? biomeSelect.value : ''
      const biome = isBiomeId(rawBiome) ? rawBiome : undefined
      state.toast = 'Mining curated candidates…'
      renderStatus(state)
      const result = mineCuratedLevels({
        seed: Number.isFinite(seed) ? seed : 1,
        candidateCount: 24,
        ...(band ? { targetBand: band } : {}),
        ...(biome ? { biome } : {})
      })
      state.mining = result.accepted
      state.mineStats = result.stats
      state.toast =
        `Mined ${result.accepted.length} accepted · ${result.undeterminedCount} undetermined · ` +
        `${result.rejectedForReasonCount} rejected for a stated reason · ${result.stats.duplicates} duplicates ` +
        `(${Math.round(result.stats.acceptRate * 100)}% accept)`
      renderMining(state)
      renderStatus(state)
      renderCampaignCurve(state)
    })
  }

  const copyJson = getButton('btn-copy-json')
  if (copyJson) {
    copyJson.addEventListener('click', () => {
      copyText(serializeBlueprint(state.blueprint), state, 'Blueprint JSON')
    })
  }
  const copyTs = getButton('btn-copy-ts')
  if (copyTs) {
    copyTs.addEventListener('click', () => {
      copyText(formatBlueprintTs(state.blueprint), state, 'TypeScript preset')
    })
  }
  const copyStage = getButton('btn-copy-stage')
  if (copyStage) {
    copyStage.addEventListener('click', () => {
      copyText(
        formatCampaignStageTs(state.blueprint, state.evaluation),
        state,
        'Campaign stage TS'
      )
    })
  }
  const playtest = getButton('btn-playtest')
  if (playtest) {
    playtest.addEventListener('click', () => {
      const json = serializeBlueprint(state.blueprint)
      try {
        window.localStorage.setItem(STORAGE_KEY, json)
      } catch {
        // Ignore storage failures; the game side reads the blueprint from storage.
      }
      const url = '/?arena=blueprint'
      const opened = window.open(url, '_blank', 'noopener')
      state.toast = opened
        ? `Blueprint saved to localStorage (${STORAGE_KEY}) and opened in 3D Arena`
        : `Blueprint saved to localStorage (${STORAGE_KEY}) — open “/?arena=blueprint” to playtest`
      renderStatus(state)
    })
  }

  // Band selector options are statically present; ensure defaults are valid.
  const bandSelect = getSelect('gen-band')
  if (bandSelect && !isCurveBand(bandSelect.value)) bandSelect.value = 'gambit'
  for (const band of ARENA_CURVE_BANDS) {
    if (bandSelect && !Array.from(bandSelect.options).some((option) => option.value === band)) {
      const option = document.createElement('option')
      option.value = band
      option.textContent = band
      bandSelect.appendChild(option)
    }
  }

  syncFromBlueprintUi(state)
  renderMining(state)
  renderEvaluation(state)
  redraw(canvas, state)
  evaluate()
}

function main(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindEditor()
    })
  } else {
    bindEditor()
  }
}

main()
