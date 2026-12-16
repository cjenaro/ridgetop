import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_PROGRESS_SAVE_KEY,
  loadArenaProgress,
  saveArenaProgress
} from '../examples/crownshard/crownshard/arena-progress-store.ts'
import type { StorageLike } from '../examples/crownshard/crownshard/arena-progress-store.ts'
import { createInitialArenaProgress } from '../examples/crownshard/crownshard/arena-perks.ts'

interface MemoryStorage extends StorageLike {
  readonly store: Map<string, string>
}

function createMemoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    store,
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key) ?? null : null
    },
    setItem(key: string, value: string): void {
      store.set(key, value)
    },
    removeItem(key: string): void {
      store.delete(key)
    }
  }
}

test('store: save and load round-trips full arena progress under the v1 key', () => {
  const storage = createMemoryStorage()
  const progress = createInitialArenaProgress(4242)
  progress.gold = 333
  progress.openedPackCount = 2
  progress.ownedCards.push('twin_twist')
  progress.deck.push('twin_twist')
  progress.unlockedRelics.push('iron_greaves')
  progress.unlockedPerks.push('juggernaut_ram')
  progress.heroPerks.aldric = 'juggernaut_ram'
  progress.heroRelics.vesper = 'iron_greaves'
  progress.clearedStageIds.push('border_watch')

  assert.equal(saveArenaProgress(storage, progress), true)
  assert.equal(storage.store.has(ARENA_PROGRESS_SAVE_KEY), true)
  assert.deepEqual(loadArenaProgress(storage), progress)
})

test('store: corrupt JSON returns a fresh progress state without throwing', () => {
  const storage = createMemoryStorage({ [ARENA_PROGRESS_SAVE_KEY]: '{not valid json' })
  const loaded = loadArenaProgress(storage)
  assert.deepEqual(loaded, createInitialArenaProgress())
  assert.equal(loaded.gold, 0)
  assert.deepEqual(loaded.clearedStageIds, [])
})

test('store: null or undefined storage loads fresh state and refuses to save', () => {
  const fresh = createInitialArenaProgress()
  assert.deepEqual(loadArenaProgress(null), fresh)
  assert.deepEqual(loadArenaProgress(undefined), fresh)
  assert.deepEqual(loadArenaProgress(createMemoryStorage()), fresh)
  assert.equal(saveArenaProgress(null, fresh), false)
  assert.equal(saveArenaProgress(undefined, fresh), false)
})

test('store: failed reads and writes return safe fallbacks and never throw', () => {
  const progress = createInitialArenaProgress()
  const failingWrite: StorageLike = {
    getItem() {
      return null
    },
    setItem() {
      throw new Error('quota exceeded')
    }
  }
  assert.equal(saveArenaProgress(failingWrite, progress), false)

  const failingRead: StorageLike = {
    getItem() {
      throw new Error('private mode')
    },
    setItem() {
      // no-op
    }
  }
  assert.deepEqual(loadArenaProgress(failingRead), createInitialArenaProgress())
})
