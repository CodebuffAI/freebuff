/**
 * Settings > Storage on Desktop: what Freebuff keeps on this computer, by kind, and each chat's
 * worktree (freebuff-desktop/src/server/services/storage, docs/desktop/storage.md). The page asks
 * through `freebuffHost.storage`; sizes arrive while `measuring`, so it asks again until they have.
 */

/** In the order the page lists them when their sizes tie. */
export const STORAGE_CATEGORIES = [
  'worktrees',
  'projects',
  'agents',
  'browser',
  'cache',
  'other',
] as const

export type StorageCategoryId = (typeof STORAGE_CATEGORIES)[number]

export type StorageWorktree = {
  /** Its chat's id, the only handle the page passes back. The page names the chat from Cloud. */
  chatId: string
  /** The chat's title on this computer, when it has one of its own. */
  title: string | null
  /** The project folder's name. */
  project: string
  branch: string | null
  /** Space it takes on disk; null until it has been measured, or when it could not be. */
  bytes: number | null
  /** When its chat last sent or finished a turn, or was made (ms). */
  lastActiveAt: number | null
  /**
   * `running`: a turn is using it, so it stays. `detached`: its project folder is gone, so its
   * changes cannot be saved to a branch before it goes. Otherwise `idle`.
   */
  state: 'idle' | 'running' | 'detached'
}

export type StorageReport = {
  /** Sizes are still being measured: ask again for the rest. */
  measuring: boolean
  /** Bytes per kind; null until measured. */
  categories: { id: StorageCategoryId; bytes: number | null }[]
  worktrees: StorageWorktree[]
}

export type StorageRemoveResult = {
  removed: string[]
  failed: { chatId: string; message: string }[]
}

/** Chat ids are UUIDs; anything else never reaches the orchestrator. */
export const STORAGE_CHAT_ID = /^[a-zA-Z0-9-]{8,64}$/
/** At most this many worktrees in one Clean up. */
export const STORAGE_REMOVE_LIMIT = 200
