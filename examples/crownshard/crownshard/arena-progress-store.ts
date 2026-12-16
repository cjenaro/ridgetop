import { deserializeArenaProgress, serializeArenaProgress } from './arena-perks.ts'
import type { ArenaProgressState } from './arena-perks.ts'
import type { StorageLike } from './sim/persistence.ts'

/**
 * Pure persistence adapter for the Shard-campaign Arena progression state.
 * Storage is injected so this module stays free of browser globals.
 */

export type { StorageLike } from './sim/persistence.ts'

export const ARENA_PROGRESS_SAVE_KEY = 'crownshard.arenaProgress.v1'

/** Load Arena progress. Never throws; missing storage or corrupt JSON yields a fresh state. */
export function loadArenaProgress(storage: StorageLike | null | undefined): ArenaProgressState {
  if (!storage) return deserializeArenaProgress(null)
  try {
    const raw = storage.getItem(ARENA_PROGRESS_SAVE_KEY)
    if (raw === null) return deserializeArenaProgress(null)
    return deserializeArenaProgress(raw)
  } catch {
    return deserializeArenaProgress(null)
  }
}

/** Persist Arena progress. Returns false on quota/private-mode/storage failure and never throws. */
export function saveArenaProgress(
  storage: StorageLike | null | undefined,
  progress: ArenaProgressState
): boolean {
  if (!storage) return false
  try {
    storage.setItem(ARENA_PROGRESS_SAVE_KEY, serializeArenaProgress(progress))
    return true
  } catch {
    return false
  }
}
