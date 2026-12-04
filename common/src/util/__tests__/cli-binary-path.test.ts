import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'

import {
  bundleInvocation,
  isElfLoaderPath,
  resolveBundlePath,
} from '../cli-binary-path'

function withProcessState(
  argv: string[],
  execPath: string,
  fn: () => void,
): void {
  const originalArgv = process.argv.slice()
  const originalExecPath = process.execPath
  process.argv = argv.slice()
  process.execPath = execPath
  try {
    fn()
  } finally {
    process.argv = originalArgv
    process.execPath = originalExecPath
  }
}

describe('isElfLoaderPath', () => {
  test('recognizes common ELF loaders', () => {
    expect(isElfLoaderPath('/x/ld.so')).toBe(true)
    expect(isElfLoaderPath('/x/ld-linux-aarch64.so.1')).toBe(true)
    expect(isElfLoaderPath('/x/ld-musl-x86_64.so.1')).toBe(true)
    expect(isElfLoaderPath('/x/freebuff')).toBe(false)
  })

  test('recognizes versioned and architecture-specific loaders', () => {
    expect(isElfLoaderPath('/lib/ld-2.31.so')).toBe(true)
    expect(isElfLoaderPath('/lib64/ld64.so.2')).toBe(true)
    expect(isElfLoaderPath('/lib/ld.so.1')).toBe(true)
    expect(isElfLoaderPath('/lib/ld-uClibc.so.0')).toBe(true)
    expect(isElfLoaderPath('C:\\x\\ld-linux-x86-64.so.2')).toBe(true)
  })

  test('does not mistake bundles with similar names for loaders', () => {
    expect(isElfLoaderPath('/x/ld-tool')).toBe(false)
    expect(isElfLoaderPath('/x/old.so')).toBe(false)
    expect(isElfLoaderPath('/x/freebuff-ld.so')).toBe(false)
    expect(isElfLoaderPath('')).toBe(false)
  })
})

describe('resolveBundlePath', () => {
  test('direct exec: uses argv[0] when it exists', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bundle-'))
    const bundle = path.join(dir, 'freebuff')
    writeFileSync(bundle, '')
    try {
      withProcessState([bundle], bundle, () => {
        expect(resolveBundlePath()).toBe(path.resolve(bundle))
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('loader exec: finds bundle among argv', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bundle-'))
    const bundle = path.join(dir, 'freebuff')
    writeFileSync(bundle, '')
    const loader = '/opt/glibc/lib/ld-linux-aarch64.so.1'
    const libdir = path.join(dir, 'lib')
    try {
      withProcessState(
        [loader, '--library-path', libdir, bundle],
        loader,
        () => {
          expect(resolveBundlePath()).toBe(path.resolve(bundle))
        },
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('falls back to process.execPath when no bundle is found', () => {
    const loader = '/opt/glibc/lib/ld-linux-aarch64.so.1'
    withProcessState([loader, '--library-path', '/tmp/lib'], loader, () => {
      expect(resolveBundlePath()).toBe(loader)
    })
  })
})

describe('bundleInvocation', () => {
  test('direct exec: executable is bundle, trailing args only', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bundle-'))
    const bundle = path.join(dir, 'freebuff')
    writeFileSync(bundle, '')
    try {
      withProcessState([bundle], bundle, () => {
        const inv = bundleInvocation(['--terminal-command-broker'])
        expect(inv.executable).toBe(path.resolve(bundle))
        expect(inv.args).toEqual(['--terminal-command-broker'])
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('loader exec: re-executes through loader preserving its args', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bundle-'))
    const bundle = path.join(dir, 'freebuff')
    writeFileSync(bundle, '')
    const loader = '/opt/glibc/lib/ld-linux-aarch64.so.1'
    const libdir = path.join(dir, 'lib')
    try {
      withProcessState(
        [loader, '--library-path', libdir, bundle, 'user-prompt'],
        loader,
        () => {
          const inv = bundleInvocation(['--terminal-command-broker'])
          expect(inv.executable).toBe(loader)
          expect(inv.args).toEqual([
            '--library-path',
            libdir,
            path.resolve(bundle),
            '--terminal-command-broker',
          ])
        },
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
