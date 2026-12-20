import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import {
  resolveBinaryDir,
  resolveBinaryPath,
  selfInvocation,
} from '../self-path'

const dir = mkdtempSync(join(tmpdir(), 'self-path-'))
const binary = join(dir, 'freebuff')
const loader = join(dir, 'ld-musl-aarch64.so.1')
writeFileSync(binary, '')
writeFileSync(loader, '')
const env = {
  FREEBUFF_BINARY_PATH: binary,
  FREEBUFF_LOADER_PATH: loader,
  FREEBUFF_LIBRARY_PATH: dir,
}

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('self-path under ELF loader launch', () => {
  test('env binary path wins over loader execPath', () => {
    expect(resolveBinaryPath(env, loader)).toBe(binary)
    expect(resolveBinaryDir(env, loader)).toBe(dir)
  })

  test('falls back to execPath without a valid env binary path', () => {
    expect(resolveBinaryPath({}, '/usr/bin/freebuff')).toBe('/usr/bin/freebuff')
    expect(
      resolveBinaryPath({ FREEBUFF_BINARY_PATH: '/nope/freebuff' }, loader),
    ).toBe(loader)
    expect(
      resolveBinaryPath({ FREEBUFF_BINARY_PATH: 'relative' }, loader),
    ).toBe(loader)
    expect(
      resolveBinaryDir({ FREEBUFF_BINARY_PATH: '/nope/freebuff' }, loader),
    ).toBe(join(loader, '..'))
  })

  test('self-invocation goes through the loader with --library-path', () => {
    expect(selfInvocation(['--broker'], env, loader)).toEqual({
      executable: loader,
      args: ['--library-path', dir, binary, '--broker'],
    })
  })

  test('self-invocation omits --library-path when no library path is set', () => {
    expect(
      selfInvocation(
        ['--broker'],
        { FREEBUFF_BINARY_PATH: binary, FREEBUFF_LOADER_PATH: loader },
        loader,
      ),
    ).toEqual({
      executable: loader,
      args: [binary, '--broker'],
    })
  })

  test('direct launch respawns the binary itself', () => {
    expect(selfInvocation(['--broker'], {}, binary)).toEqual({
      executable: binary,
      args: ['--broker'],
    })
  })

  test('loader is ignored unless it is absolute, exists, and binary differs', () => {
    expect(
      selfInvocation(
        ['--broker'],
        { FREEBUFF_BINARY_PATH: binary, FREEBUFF_LOADER_PATH: 'relative-loader' },
        loader,
      ),
    ).toEqual({ executable: binary, args: ['--broker'] })
    expect(
      selfInvocation(
        ['--broker'],
        {
          FREEBUFF_BINARY_PATH: binary,
          FREEBUFF_LOADER_PATH: join(dir, 'missing-loader'),
        },
        loader,
      ),
    ).toEqual({ executable: binary, args: ['--broker'] })
    expect(
      selfInvocation(
        ['--broker'],
        { FREEBUFF_LOADER_PATH: loader, FREEBUFF_LIBRARY_PATH: dir },
        loader,
      ),
    ).toEqual({ executable: loader, args: ['--broker'] })
  })
})
