import { createMockFs } from '@codebuff/common/testing/mocks/filesystem'
import { createMockLogger } from '@codebuff/common/testing/mocks/logger'
import { describe, it, expect } from 'bun:test'

import { loadAncestorKnowledgeFiles } from '../run-state'

const MOCK_CWD = '/project/sub'

const load = (
  files: Record<string, string>,
): Promise<Record<string, string>> =>
  loadAncestorKnowledgeFiles({
    fs: createMockFs({ files }),
    logger: createMockLogger(),
    cwd: MOCK_CWD,
    homeDir: '/home/user',
  })

describe('loadAncestorKnowledgeFiles', () => {
  it('should return empty object when no knowledge files exist', async () => {
    const result = await load({})
    expect(Object.keys(result)).toHaveLength(0)
  })

  it('should load AGENTS.md from cwd', async () => {
    const result = await load({ '/project/sub/AGENTS.md': '# sub agents' })
    expect(result).toEqual({ 'AGENTS.md': '# sub agents' })
  })

  it('should walk up to parent AGENTS.md', async () => {
    const result = await load({ '/project/AGENTS.md': '# root agents' })
    expect(result).toEqual({ '../AGENTS.md': '# root agents' })
  })

  it('should walk up multiple levels', async () => {
    const result = await load({ '/AGENTS.md': '# top' })
    expect(result['../../AGENTS.md']).toBe('# top')
  })

  it('should prefer AGENTS.md over CLAUDE.md in the same directory', async () => {
    const result = await load({
      '/project/sub/AGENTS.md': '# agents',
      '/project/sub/CLAUDE.md': '# claude',
    })
    expect(result['AGENTS.md']).toBe('# agents')
    expect(result['CLAUDE.md']).toBeUndefined()
  })

  it('should fall back to CLAUDE.md when AGENTS.md is absent', async () => {
    const result = await load({ '/project/sub/CLAUDE.md': '# claude' })
    expect(result).toEqual({ 'CLAUDE.md': '# claude' })
  })

  it('should collect .claude/CLAUDE.md in addition to top-level file', async () => {
    const result = await load({
      '/project/sub/AGENTS.md': '# agents',
      '/project/sub/.claude/CLAUDE.md': '# claude dir',
    })
    expect(result['AGENTS.md']).toBe('# agents')
    expect(result['.claude/CLAUDE.md']).toBe('# claude dir')
  })

  it('should collect ancestor .claude/CLAUDE.md', async () => {
    const result = await load({
      '/project/.claude/CLAUDE.md': '# parent claude dir',
    })
    expect(result['../.claude/CLAUDE.md']).toBe('# parent claude dir')
  })

  it('should not treat the home directory as a project directory', async () => {
    const result = await loadAncestorKnowledgeFiles({
      fs: createMockFs({ files: { '/home/user/AGENTS.md': '# home' } }),
      logger: createMockLogger(),
      cwd: '/home/user/project',
      homeDir: '/home/user',
    })
    expect(result['../AGENTS.md']).toBeUndefined()
  })

  it('should stop at filesystem root', async () => {
    const result = await load({ '/AGENTS.md': '# top' })
    expect(Object.keys(result).length).toBeGreaterThan(0)
  })

  it('should handle readFile failures gracefully', async () => {
    // No files at all; mock throws for every read.
    const result = await load({})
    expect(Object.keys(result)).toHaveLength(0)
  })

  it('should stop at a VCS root (.git directory) and not walk above it', async () => {
    const result = await loadAncestorKnowledgeFiles({
      fs: createMockFs({
        files: {
          '/project/sub/AGENTS.md': '# sub',
          '/project/AGENTS.md': '# project',
          '/AGENTS.md': '# outside repo',
        },
        directories: { '/project/.git': [] },
      }),
      logger: createMockLogger(),
      cwd: '/project/sub',
      homeDir: '/home/user',
    })
    expect(result['AGENTS.md']).toBe('# sub')
    expect(result['../AGENTS.md']).toBe('# project')
    expect(result['../../AGENTS.md']).toBeUndefined()
  })

  it('should stop at cwd when cwd itself is a VCS root', async () => {
    const result = await loadAncestorKnowledgeFiles({
      fs: createMockFs({
        files: { '/project/sub/AGENTS.md': '# sub' },
        directories: { '/project/sub/.git': [] },
      }),
      logger: createMockLogger(),
      cwd: '/project/sub',
      homeDir: '/home/user',
    })
    expect(result['AGENTS.md']).toBe('# sub')
    expect(Object.keys(result)).toHaveLength(1)
  })

  it('should treat a .git file (worktree) as a VCS root', async () => {
    const result = await loadAncestorKnowledgeFiles({
      fs: createMockFs({
        files: {
          '/project/sub/AGENTS.md': '# sub',
          '/project/AGENTS.md': '# project',
          '/AGENTS.md': '# outside',
          '/project/.git': 'gitdir: /elsewhere',
        },
      }),
      logger: createMockLogger(),
      cwd: '/project/sub',
      homeDir: '/home/user',
    })
    expect(result['../AGENTS.md']).toBe('# project')
    expect(result['../../AGENTS.md']).toBeUndefined()
  })

  it('should load nothing when cwd equals homeDir', async () => {
    const result = await loadAncestorKnowledgeFiles({
      fs: createMockFs({ files: { '/home/user/AGENTS.md': '# home' } }),
      logger: createMockLogger(),
      cwd: '/home/user',
      homeDir: '/home/user',
    })
    expect(Object.keys(result)).toHaveLength(0)
  })
})
