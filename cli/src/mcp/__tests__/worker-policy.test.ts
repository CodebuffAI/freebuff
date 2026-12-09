import path from 'path'

import { describe, expect, test } from 'bun:test'

import { createGuardedFileSystem } from '../worker-fs'
import {
  createPathPolicy,
  isDirectoryAllowed,
  isPathAllowed,
} from '../worker-policy'

import type { CodebuffFileSystem } from '@codebuff/common/types/filesystem'

const cwd = process.platform === 'win32' ? 'C:\\repo' : '/repo'

describe('worker path policy', () => {
  test('allows an exact target file and refuses siblings', () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/a.ts'] })
    expect(isPathAllowed(policy, 'src/a.ts')).toBe(true)
    expect(isPathAllowed(policy, `${cwd}/src/a.ts`)).toBe(true)
    expect(isPathAllowed(policy, 'src/b.ts')).toBe(false)
    expect(isPathAllowed(policy, '../outside.ts')).toBe(false)
  })

  test('a trailing slash allows the whole directory, not a lookalike', () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/mcp/'] })
    expect(isPathAllowed(policy, 'src/mcp/server.ts')).toBe(true)
    expect(isPathAllowed(policy, 'src/mcp/deep/thing.ts')).toBe(true)
    expect(isPathAllowed(policy, 'src/mcp-extra/thing.ts')).toBe(false)
  })

  test('mkdir is allowed for an ancestor of a target file', () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/new/dir/a.ts'] })
    expect(isDirectoryAllowed(policy, 'src/new/dir')).toBe(true)
    expect(isDirectoryAllowed(policy, 'src/new')).toBe(true)
    expect(isDirectoryAllowed(policy, 'other')).toBe(false)
  })

  test('mkdir above cwd is refused even when a target sits below it', () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/a.ts'] })
    expect(isDirectoryAllowed(policy, 'src')).toBe(true)
    expect(isDirectoryAllowed(policy, '..')).toBe(false)
    expect(isDirectoryAllowed(policy, path.dirname(cwd))).toBe(false)
  })
})

describe('guarded file system', () => {
  function fakeFs(
    writes: string[],
    deletes: string[],
    mkdirs: string[] = [],
  ): CodebuffFileSystem {
    return {
      readFile: (async () => '') as unknown as CodebuffFileSystem['readFile'],
      readdir: (async () => []) as unknown as CodebuffFileSystem['readdir'],
      stat: (async () => ({})) as unknown as CodebuffFileSystem['stat'],
      writeFile: (async (target: unknown) => {
        writes.push(String(target))
      }) as unknown as CodebuffFileSystem['writeFile'],
      unlink: (async (target: unknown) => {
        deletes.push(String(target))
      }) as unknown as CodebuffFileSystem['unlink'],
      mkdir: (async (target: unknown) => {
        mkdirs.push(String(target))
      }) as unknown as CodebuffFileSystem['mkdir'],
    }
  }

  test('permits an allowed write and blocks one outside the list', async () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/a.ts'] })
    const writes: string[] = []
    const deletes: string[] = []
    const guarded = createGuardedFileSystem({ fs: fakeFs(writes, deletes), policy })

    await guarded.fs.writeFile(`${cwd}/src/a.ts`, 'ok')
    expect(writes).toEqual([`${cwd}/src/a.ts`])

    let blocked = false
    try {
      await guarded.fs.writeFile(`${cwd}/src/b.ts`, 'nope')
    } catch {
      blocked = true
    }
    expect(blocked).toBe(true)
    expect(writes).toHaveLength(1)
    expect(guarded.violations).toHaveLength(1)
    expect(guarded.violations[0]).toContain('src/b.ts')
  })

  test('blocks deleting a file outside the list', async () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/a.ts'] })
    const writes: string[] = []
    const deletes: string[] = []
    const guarded = createGuardedFileSystem({ fs: fakeFs(writes, deletes), policy })

    await expect(guarded.fs.unlink(`${cwd}/src/other.ts`)).rejects.toThrow()
    expect(deletes).toEqual([])
    expect(guarded.violations[0]).toContain('delete refused')
  })

  test('blocks creating a directory above cwd', async () => {
    const policy = createPathPolicy({ cwd, targetFiles: ['src/a.ts'] })
    const writes: string[] = []
    const deletes: string[] = []
    const mkdirs: string[] = []
    const guarded = createGuardedFileSystem({
      fs: fakeFs(writes, deletes, mkdirs),
      policy,
    })

    await guarded.fs.mkdir(`${cwd}/src`, { recursive: true })
    expect(mkdirs).toEqual([`${cwd}/src`])

    await expect(guarded.fs.mkdir(`${cwd}/..`)).rejects.toThrow()
    expect(mkdirs).toHaveLength(1)
    expect(guarded.violations[0]).toContain('mkdir refused')
  })
})
