/**
 * A folder's device identity and its binding id: how a computer's folder is
 * named to Cloud's device bridge (docs/desktop/device-execution.md). Desktop
 * and the CLI both enroll folders, so both derive them here. Node-only.
 */
import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import { deviceIdentity } from './device-execution'

import type { BigIntStats } from 'node:fs'

export type FolderStat = (
  path: string,
  options: { bigint: true },
) => Promise<Pick<BigIntStats, 'dev' | 'ino' | 'isDirectory'>>

export type FolderIdentity = { path: string; dev: string; ino: string }

/** The identities a client already bound folders with. */
export type FolderIdentityRecords = {
  read(): readonly FolderIdentity[]
  /** Keeps one identity per path; nothing is written when it is unchanged. */
  remember(identity: FolderIdentity): void
}

/**
 * A folder's identity: its canonical path, filesystem device number and inode.
 *
 * The device number (`st_dev`) is the number the OS gave the mounted filesystem at boot, not a
 * property of the disk. Linux numbers btrfs subvolumes, ZFS datasets, device-mapper volumes (LVM,
 * LUKS) and NVMe partitions in the order they appear, and macOS numbers APFS volumes by the order
 * their disk nodes were made, so an untouched folder can come back after a reboot with another
 * number. Windows reports the volume serial number, which a reboot does not change. Until this
 * kept the recorded number, such a folder lost its approval at the next launch (`folder-replaced`)
 * and its chats were refused as "The local checkout changed": 223 of about 2,000 Linux and 695 of
 * about 3,900 macOS Desktop users in the three days to 2026-11-10, against 282 of about 28,000 on
 * Windows, nearly all within a minute of launch.
 *
 * So on macOS and Linux a folder at the same path with the same inode as a recorded identity keeps
 * the recorded device number, and with it its approval and binding. A new inode (the folder was
 * deleted and created again, re-cloned, restored) or a new path is still a different folder. A
 * volume's own root is left alone: every volume mounted at one place has the same root inode.
 */
export async function deviceFolderIdentity(
  path: string,
  readStat: FolderStat = stat,
  records?: FolderIdentityRecords,
  platform: NodeJS.Platform = process.platform,
): Promise<FolderIdentity> {
  const canonicalPath = await realpath(path)
  const identity = await readStat(canonicalPath, { bigint: true })
  if (!identity.isDirectory()) throw new Error('Local folder is unavailable')
  const current = { path: canonicalPath, dev: identity.dev.toString(), ino: identity.ino.toString() }
  if (!records || platform === 'win32') return current
  let recorded: FolderIdentity | undefined
  try {
    recorded = records.read().find(known => known.path === current.path && known.ino === current.ino)
  } catch {
    return current
  }
  if (!recorded || recorded.dev === current.dev) return current
  const parent = dirname(current.path)
  if (parent === current.path) return current
  try {
    if ((await readStat(parent, { bigint: true })).dev.toString() !== current.dev) return current
  } catch {
    return current
  }
  return { ...current, dev: recorded.dev }
}

// Keep the original JSON hash for IDs that were represented exactly by the old
// number format. Large IDs must stay strings: rounding them can bind two
// different directories to the same identity.
function bindingIdPart(id: string) {
  const numeric = Number(id)
  return Number.isSafeInteger(numeric) ? numeric : id
}

export function deviceFolderBinding(apiHost: string, accountId: string, installId: string,
  folder: { path: string; dev: string; ino: string }) {
  return deviceIdentity(createHash('sha256').update(JSON.stringify([
    apiHost, accountId, installId, folder.path, bindingIdPart(folder.dev), bindingIdPart(folder.ino),
  ])).digest('hex'))
}
