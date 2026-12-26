import { describe, expect, test } from 'bun:test'

import { createProjectFence } from '../tools/project-confinement'

import type { CodebuffFileSystem } from '@codebuff/common/types/filesystem'

/** A fake fs whose async realpath mimics Bun's drive-relative result on Windows. */
function fakeFs(overrides: Record<string, string> = {}): CodebuffFileSystem {
  return {
    realpath: async (p: string) => overrides[p] ?? p,
  } as unknown as CodebuffFileSystem
}

describe('createProjectFence on a Windows drive root', () => {
  test('resolves paths when realpath returns the drive-relative form C:', async () => {
    const fence = createProjectFence({
      projectRoot: 'C:\\',
      fs: fakeFs({ 'C:\\': 'C:' }),
      platform: 'win32',
    })

    await expect(fence.resolve('Users/me/app/file.ts')).resolves.toBe(
      'C:\\Users\\me\\app\\file.ts',
    )
    await expect(fence.resolve('D:\\secret.txt')).resolves.toBeNull()
  })

  test('normalizes a drive-relative projectRoot before resolving it', async () => {
    const fence = createProjectFence({
      projectRoot: 'C:',
      fs: fakeFs({ 'C:\\': 'C:' }),
      platform: 'win32',
    })

    await expect(fence.resolve('Users/me/app/file.ts')).resolves.toBe(
      'C:\\Users\\me\\app\\file.ts',
    )
  })
})
