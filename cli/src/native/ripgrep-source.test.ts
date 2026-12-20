import { describe, expect, test } from 'bun:test'

import { resolveRipgrepSource } from './ripgrep-source'

describe('ripgrep source precedence', () => {
  test('dev mode ignores CODEBUFF_RG_PATH and uses the SDK bundled ripgrep', () => {
    expect(resolveRipgrepSource({}, '/usr/bin')).toEqual({ kind: 'bundled' })
    expect(
      resolveRipgrepSource(
        { CODEBUFF_RG_PATH: '/opt/launcher/rg' },
        '/usr/bin',
      ),
    ).toEqual({ kind: 'bundled' })
  })

  test('compiled mode honors CODEBUFF_RG_PATH', () => {
    expect(
      resolveRipgrepSource(
        { CODEBUFF_IS_BINARY: 'true', CODEBUFF_RG_PATH: '/opt/launcher/rg' },
        '/data/cache',
      ),
    ).toEqual({ kind: 'env', path: '/opt/launcher/rg' })
  })

  test('compiled mode without CODEBUFF_RG_PATH extracts beside the resolved binary', () => {
    expect(
      resolveRipgrepSource({ CODEBUFF_IS_BINARY: 'true' }, '/data/cache'),
    ).toEqual({ kind: 'extract', binaryDir: '/data/cache' })
  })
})
