import {
  ARENA_DEFAULT_SKILL_INDICES,
  ARENA_DEFAULT_USABLE_CARD_IDS,
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_HERO_SKILLS,
  ARENA_MAX_AP,
  ARENA_PRESETS,
  ARENA_USABLE_CARD_BY_ID,
  HERO_TEMPLATES,
  cloneHeroTextRecord,
  createEmptyHeroTextRecord
} from './arena-content.ts'
import type {
  ArenaPresetSpec,
  ArenaQueuedSkill,
  ArenaRestartBase,
  ArenaShard,
  ArenaSkillSpec,
  ArenaSnapshot,
  ArenaState,
  ArenaTelegraph,
  ArenaUnit,
  ArenaUsableCardId
} from './arena-content.ts'
import {
  cellHeightLevel,
  facingToYaw,
  gridToWorld,
  terrainElevation,
  terrainWalkable
} from './types.ts'
import type { GridCell, TileTerrain } from './types.ts'

export function isInBounds(state: Pick<ArenaState, 'cols' | 'rows'>, col: number, row: number): boolean {
  return col >= 0 && col < state.cols && row >= 0 && row < state.rows
}

export function isChasmTerrain(terrain: TileTerrain): boolean {
  return terrain === 'void' || terrain === 'water' || terrain === 'lava'
}

export function isBeamBlockingTerrain(terrain: TileTerrain): boolean {
  return terrain === 'pillar' || terrain === 'cracked_pillar' || terrain === 'barricade'
}

export function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2)
}

export function getCell(state: Pick<ArenaState, 'cols' | 'rows' | 'cells'>, col: number, row: number): GridCell | null {
  if (!isInBounds(state, col, row)) return null
  return state.cells[row]?.[col] ?? null
}

export function getCellHeight(state: Pick<ArenaState, 'cols' | 'rows' | 'cells'>, col: number, row: number): number {
  const cell = getCell(state, col, row)
  return cell ? cellHeightLevel(cell) : 0
}

export function syncUnitTransform(state: Pick<ArenaState, 'cols' | 'rows' | 'cells'>, unit: ArenaUnit): void {
  const cell = getCell(state, unit.col, unit.row)
  const elev = cell ? cell.elevation : 0
  const [x, y, z] = gridToWorld(unit.col, unit.row, elev, state.cols, state.rows)
  unit.x = x
  unit.y = y
  unit.z = z
  unit.yaw = facingToYaw(unit.facing)
}

export function cloneTelegraph(t: ArenaTelegraph | undefined): ArenaTelegraph | undefined {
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

export function cloneQueuedSkill(q: ArenaQueuedSkill | undefined): ArenaQueuedSkill | undefined {
  if (!q) return undefined
  return {
    skillIndex: q.skillIndex,
    skillId: q.skillId,
    beat: q.beat,
    targetCol: q.targetCol,
    targetRow: q.targetRow,
    dir: q.dir
  }
}

export function cloneUnit(u: ArenaUnit): ArenaUnit {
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
    queuedSkill: cloneQueuedSkill(u.queuedSkill),
    beat: u.beat,
    telegraphKind: u.telegraphKind,
    telegraphDamage: u.telegraphDamage,
    telegraph: cloneTelegraph(u.telegraph)
  }
}

export function cloneShard(s: ArenaShard): ArenaShard {
  return {
    id: s.id,
    kind: s.kind,
    col: s.col,
    row: s.row,
    facing: s.facing
  }
}

export function cloneCell(c: GridCell): GridCell {
  return {
    col: c.col,
    row: c.row,
    terrain: c.terrain,
    elevation: c.elevation,
    walkable: c.walkable,
    heightLevel: c.heightLevel
  }
}

export function captureSnapshot(state: ArenaState): ArenaSnapshot {
  return {
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    maxAp: state.maxAp,
    usedCardsThisTurn: [...state.usedCardsThisTurn],
    prismTwistsUsed: state.prismTwistsUsed,
    selectedHeroId: state.selectedHeroId,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map(cloneUnit),
    shards: state.shards.map(cloneShard),
    allowedSkillIndices: [...state.allowedSkillIndices],
    usableCardIds: [...state.usableCardIds],
    perksByHero: cloneHeroTextRecord(state.perksByHero),
    relicsByHero: cloneHeroTextRecord(state.relicsByHero),
    stageId: state.stageId,
    pocketPrismFreeUsed: state.pocketPrismFreeUsed,
    windCharmFirstGaleUsed: state.windCharmFirstGaleUsed,
    swiftBeaconUsedThisTurn: state.swiftBeaconUsedThisTurn
  }
}

export function cloneSnapshot(snap: ArenaSnapshot): ArenaSnapshot {
  return {
    turn: snap.turn,
    phase: snap.phase,
    ap: snap.ap,
    maxAp: snap.maxAp,
    usedCardsThisTurn: [...snap.usedCardsThisTurn],
    prismTwistsUsed: snap.prismTwistsUsed,
    selectedHeroId: snap.selectedHeroId,
    nextShardSeq: snap.nextShardSeq,
    units: snap.units.map(cloneUnit),
    shards: snap.shards.map(cloneShard),
    ...(snap.allowedSkillIndices !== undefined
      ? { allowedSkillIndices: [...snap.allowedSkillIndices] }
      : {}),
    ...(snap.usableCardIds !== undefined ? { usableCardIds: [...snap.usableCardIds] } : {}),
    ...(snap.perksByHero !== undefined
      ? { perksByHero: cloneHeroTextRecord(snap.perksByHero) }
      : {}),
    ...(snap.relicsByHero !== undefined
      ? { relicsByHero: cloneHeroTextRecord(snap.relicsByHero) }
      : {}),
    ...(snap.stageId !== undefined ? { stageId: snap.stageId } : {}),
    ...(snap.pocketPrismFreeUsed !== undefined
      ? { pocketPrismFreeUsed: snap.pocketPrismFreeUsed }
      : {}),
    ...(snap.windCharmFirstGaleUsed !== undefined
      ? { windCharmFirstGaleUsed: snap.windCharmFirstGaleUsed }
      : {}),
    ...(snap.swiftBeaconUsedThisTurn !== undefined
      ? { swiftBeaconUsedThisTurn: snap.swiftBeaconUsedThisTurn }
      : {})
  }
}

export function restoreSnapshot(state: ArenaState, snap: ArenaSnapshot): void {
  state.turn = snap.turn
  state.phase = snap.phase
  state.ap = snap.ap
  state.maxAp = snap.maxAp
  state.usedCardsThisTurn = [...snap.usedCardsThisTurn]
  state.prismTwistsUsed = snap.prismTwistsUsed
  state.selectedHeroId = snap.selectedHeroId
  state.nextShardSeq = snap.nextShardSeq
  state.units = snap.units.map(cloneUnit)
  state.shards = snap.shards.map(cloneShard)
  if (snap.allowedSkillIndices !== undefined) {
    state.allowedSkillIndices = [...snap.allowedSkillIndices]
  }
  if (snap.usableCardIds !== undefined) {
    state.usableCardIds = [...snap.usableCardIds]
  }
  if (snap.perksByHero !== undefined) {
    state.perksByHero = cloneHeroTextRecord(snap.perksByHero)
  }
  if (snap.relicsByHero !== undefined) {
    state.relicsByHero = cloneHeroTextRecord(snap.relicsByHero)
  }
  if (snap.stageId !== undefined) {
    state.stageId = snap.stageId
  }
  if (snap.pocketPrismFreeUsed !== undefined) {
    state.pocketPrismFreeUsed = snap.pocketPrismFreeUsed
  }
  if (snap.windCharmFirstGaleUsed !== undefined) {
    state.windCharmFirstGaleUsed = snap.windCharmFirstGaleUsed
  }
  if (snap.swiftBeaconUsedThisTurn !== undefined) {
    state.swiftBeaconUsedThisTurn = snap.swiftBeaconUsedThisTurn
  }
}

export function cloneRestartBase(base: ArenaRestartBase): ArenaRestartBase {
  return {
    cells: base.cells.map((row) => row.map(cloneCell)),
    units: base.units.map(cloneUnit),
    shards: base.shards.map(cloneShard),
    selectedHeroId: base.selectedHeroId,
    nextShardSeq: base.nextShardSeq
  }
}

export function buildPresetCells(preset: ArenaPresetSpec): GridCell[][] {
  const cells: GridCell[][] = []
  for (let row = 0; row < preset.rows; row++) {
    const rowCells: GridCell[] = []
    for (let col = 0; col < preset.cols; col++) {
      const terrain = preset.terrain[row]?.[col] ?? 'stone'
      const rawH = preset.heights[row]?.[col] ?? 0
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

export function clampPresetIndex(presetIndex: number): 0 | 1 | 2 | 3 {
  if (presetIndex <= 0) return 0
  if (presetIndex === 1) return 1
  if (presetIndex === 2) return 2
  return 3
}

export function createArenaState(presetIndex = 0): ArenaState {
  const idx = clampPresetIndex(presetIndex)
  const preset = ARENA_PRESETS[idx]
  const cells = buildPresetCells(preset)

  const units: ArenaUnit[] = []
  for (const hSpawn of preset.heroes) {
    const tpl = HERO_TEMPLATES[hSpawn.key]
    const cell = cells[hSpawn.row]?.[hSpawn.col]
    const elev = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(hSpawn.col, hSpawn.row, elev, preset.cols, preset.rows)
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

  for (const eSpawn of preset.enemies) {
    const cell = cells[eSpawn.row]?.[eSpawn.col]
    const elev = cell ? cell.elevation : 0
    const [x, y, z] = gridToWorld(eSpawn.col, eSpawn.row, elev, preset.cols, preset.rows)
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

  const shards: ArenaShard[] = preset.shards.map((s) => ({
    id: s.id,
    kind: s.kind,
    col: s.col,
    row: s.row,
    facing: s.facing
  }))

  const dummySnap: ArenaSnapshot = {
    turn: 1,
    phase: 'player',
    ap: ARENA_MAX_AP,
    maxAp: ARENA_MAX_AP,
    usedCardsThisTurn: [],
    prismTwistsUsed: 0,
    selectedHeroId: units[0]?.id ?? null,
    nextShardSeq: shards.length + 1,
    units: [],
    shards: []
  }

  const selectedHeroId = units[0]?.id ?? null
  const nextShardSeq = shards.length + 1
  const state: ArenaState = {
    presetIndex: idx,
    presetId: preset.id,
    title: preset.title,
    subtitle: preset.subtitle,
    biome: preset.biome,
    cols: preset.cols,
    rows: preset.rows,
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
    turnStartSnapshot: dummySnap,
    allowedSkillIndices: [...ARENA_DEFAULT_SKILL_INDICES],
    usableCardIds: [...ARENA_DEFAULT_USABLE_CARD_IDS],
    perksByHero: createEmptyHeroTextRecord(),
    relicsByHero: createEmptyHeroTextRecord(),
    stageId: null,
    pocketPrismFreeUsed: false,
    windCharmFirstGaleUsed: false,
    swiftBeaconUsedThisTurn: false,
    restartBase: {
      cells: cells.map((row) => row.map(cloneCell)),
      units: units.map(cloneUnit),
      shards: shards.map(cloneShard),
      selectedHeroId,
      nextShardSeq
    }
  }

  state.turnStartSnapshot = captureSnapshot(state)
  return state
}

export function cloneArenaState(state: ArenaState): ArenaState {
  return {
    presetIndex: state.presetIndex,
    presetId: state.presetId,
    title: state.title,
    subtitle: state.subtitle,
    biome: state.biome,
    cols: state.cols,
    rows: state.rows,
    cells: state.cells.map((row) => row.map(cloneCell)),
    turn: state.turn,
    phase: state.phase,
    ap: state.ap,
    maxAp: state.maxAp,
    usedCardsThisTurn: [...state.usedCardsThisTurn],
    prismTwistsUsed: state.prismTwistsUsed,
    selectedHeroId: state.selectedHeroId,
    nextShardSeq: state.nextShardSeq,
    units: state.units.map(cloneUnit),
    shards: state.shards.map(cloneShard),
    undoStack: state.undoStack.map(cloneSnapshot),
    turnStartSnapshot: cloneSnapshot(state.turnStartSnapshot),
    allowedSkillIndices: [...state.allowedSkillIndices],
    usableCardIds: [...state.usableCardIds],
    perksByHero: cloneHeroTextRecord(state.perksByHero),
    relicsByHero: cloneHeroTextRecord(state.relicsByHero),
    stageId: state.stageId,
    pocketPrismFreeUsed: state.pocketPrismFreeUsed,
    windCharmFirstGaleUsed: state.windCharmFirstGaleUsed,
    swiftBeaconUsedThisTurn: state.swiftBeaconUsedThisTurn,
    restartBase: cloneRestartBase(state.restartBase)
  }
}

export function getArenaUnit(state: ArenaState, unitId: string): ArenaUnit | undefined {
  return state.units.find((u) => u.id === unitId)
}

export function getArenaUnitAt(state: ArenaState, col: number, row: number): ArenaUnit | undefined {
  return state.units.find((u) => u.alive && u.col === col && u.row === row)
}

export function getArenaShardAt(state: ArenaState, col: number, row: number): ArenaShard | undefined {
  return state.shards.find((s) => s.col === col && s.row === row)
}

export function getArenaHeroSkills(unit: ArenaUnit): readonly [ArenaSkillSpec, ArenaSkillSpec] | null {
  if (!unit.heroKey) return null
  return ARENA_HERO_SKILLS[unit.heroKey]
}

export function getUnitPerkId(state: ArenaState, unit: ArenaUnit): string | null {
  if (!unit.heroKey) return null
  return state.perksByHero?.[unit.heroKey] ?? null
}

export function getUnitRelicId(state: ArenaState, unit: ArenaUnit): string | null {
  if (!unit.heroKey) return null
  return state.relicsByHero?.[unit.heroKey] ?? null
}

export function hasAliveAllyRelic(state: ArenaState, relicId: string): boolean {
  for (const unit of state.units) {
    if (unit.team !== 'ally' || !unit.alive) continue
    if (getUnitRelicId(state, unit) === relicId) return true
  }
  return false
}

export function isKnockbackImmune(state: ArenaState, unit: ArenaUnit): boolean {
  if (getUnitRelicId(state, unit) === 'iron_greaves') return true
  if (unit.heroKey === 'aldric' && getUnitPerkId(state, unit) === 'living_wall') return true
  return false
}

export function getArenaCardEffectiveCost(state: ArenaState, cardId: ArenaUsableCardId): number {
  const spec = ARENA_USABLE_CARD_BY_ID[cardId]
  if (!spec) return 0
  if (
    cardId === 'deploy_prism' &&
    !state.pocketPrismFreeUsed &&
    hasAliveAllyRelic(state, 'pocket_prism')
  ) {
    return 0
  }
  return spec.cost
}

