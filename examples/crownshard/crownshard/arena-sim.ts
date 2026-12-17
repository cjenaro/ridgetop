// External seam: explicit named re-exports over the split arena-* rule modules.
// Keep explicit named re-exports (no `export *`) for Ridgetop ts-to-gd Godot compiler compatibility.

export {
  ARENA_COLS,
  ARENA_ROWS,
  ARENA_MAX_AP,
  ARENA_WALL_SLAM_DMG,
  ARENA_COLLISION_DMG,
  ARENA_CLIFF_DROP_DMG,
  ARENA_PULSE_BLAST_DMG,
  ARENA_ENEMY_TELEGRAPH_DMG,
  ARENA_KINETIC_LEG_RANGE,
  ARENA_DEPLOY_RANGE,
  ARENA_MAX_PRISM_TWISTS_PER_TURN,
  ARENA_HERO_SKILLS,
  ARENA_CARDS,
  ARENA_CARD_BY_ID,
  ARENA_PACK_CARDS,
  ARENA_USABLE_CARDS,
  ARENA_USABLE_CARD_BY_ID,
  ARENA_DEFAULT_SKILL_INDICES,
  ARENA_DEFAULT_USABLE_CARD_IDS,
  ARENA_PRESETS,
  rotateFacingCW,
  oppositeFacing,
  refractBeamDirection
} from './arena-content.ts'
export type {
  ArenaPresetId,
  ArenaHeroKey,
  ArenaSkillId,
  ArenaCardId,
  ArenaPackCardId,
  ArenaUsableCardId,
  ArenaShardKind,
  ArenaTelegraphKind,
  ArenaPhase,
  ArenaSkillSpec,
  ArenaCardSpec,
  ArenaPackCardSpec,
  ArenaUsableCardSpec,
  ArenaShard,
  ArenaQueuedSkill,
  ArenaTimelineEntry,
  ArenaTelegraph,
  ArenaTelegraphTrace,
  ArenaUnit,
  ArenaPresetHeroSpawn,
  ArenaPresetEnemySpawn,
  ArenaPresetShardSpawn,
  ArenaPresetSpec,
  ArenaSimEvent,
  ArenaAction,
  ArenaLegalAction,
  ArenaUnitDelta,
  ArenaShardDelta,
  ArenaProjectedTelegraph,
  ArenaActionResult,
  ArenaActionPreview,
  ArenaSnapshot,
  ArenaRestartBase,
  ArenaState
} from './arena-content.ts'
export {
  createArenaState,
  cloneArenaState,
  getArenaUnit,
  getArenaUnitAt,
  getArenaShardAt,
  getArenaHeroSkills
} from './arena-state.ts'
export {
  getFrontlineBand,
  compareTimelineTiebreak,
  getResolvedTurnOrder
} from './arena-ai.ts'
export {
  traceBeamPath,
  traceTelegraphPath,
  getProjectedTelegraphs
} from './arena-beam.ts'
export {
  applyImpulse
} from './arena-impulse.ts'
export {
  getArenaMoveTiles,
  findArenaMovePath,
  getArenaSkillTargetTiles,
  getArenaCardTargetTiles
} from './arena-movement.ts'
export {
  executeArenaAction,
  playArenaCard,
  previewArenaAction,
  undoArenaStep,
  resetArenaTurn,
  restartArena,
  listLegalArenaActions
} from './arena-runtime.ts'
