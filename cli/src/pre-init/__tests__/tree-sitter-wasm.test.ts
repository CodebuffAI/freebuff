import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'

import {
  resolveTreeSitterWasmSibling,
  treeSitterWasmCandidates,
} from '../tree-sitter-wasm-sibling'

const dirs: string[] = []

function makeDirWithWasm(name: string, withWasm = true): string {
  const dir = mkdtempSync(join(tmpdir(), `tree-sitter-wasm-${name}-`))
  dirs.push(dir)
  const binary = join(dir, 'freebuff')
  writeFileSync(binary, '')
  if (withWasm) writeFileSync(join(dir, 'tree-sitter.wasm'), '')
  return binary
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('tree-sitter wasm sibling resolution', () => {
  test('without FREEBUFF_BINARY_PATH the candidates stay argv0 then execPath', () => {
    const argv0 = makeDirWithWasm('argv0')
    const execPath = makeDirWithWasm('exec')
    expect(
      treeSitterWasmCandidates({
        envBinaryPath: undefined,
        argv0,
        execPath,
      }),
    ).toEqual([
      join(dirname(argv0), 'tree-sitter.wasm'),
      join(dirname(execPath), 'tree-sitter.wasm'),
    ])
  })

  test('without FREEBUFF_BINARY_PATH resolution still prefers argv0 then execPath', () => {
    const argv0 = makeDirWithWasm('argv0-missing-wasm', false)
    const execPath = makeDirWithWasm('exec-with-wasm')
    expect(
      resolveTreeSitterWasmSibling({
        envBinaryPath: undefined,
        argv0,
        execPath,
      }),
    ).toBe(join(dirname(execPath), 'tree-sitter.wasm'))
  })

  test('FREEBUFF_BINARY_PATH is tried before argv0 and execPath', () => {
    const envBinary = makeDirWithWasm('env-binary')
    const argv0 = makeDirWithWasm('argv0-second')
    const execPath = makeDirWithWasm('exec-third')
    expect(
      treeSitterWasmCandidates({
        envBinaryPath: envBinary,
        argv0,
        execPath,
      }),
    ).toEqual([
      join(dirname(envBinary), 'tree-sitter.wasm'),
      join(dirname(argv0), 'tree-sitter.wasm'),
      join(dirname(execPath), 'tree-sitter.wasm'),
    ])
    expect(
      resolveTreeSitterWasmSibling({
        envBinaryPath: envBinary,
        argv0,
        execPath,
      }),
    ).toBe(join(dirname(envBinary), 'tree-sitter.wasm'))
  })

  test('FREEBUFF_BINARY_PATH finds the sibling wasm when argv0 and execPath miss', () => {
    const envBinary = makeDirWithWasm('env-only')
    const argv0 = makeDirWithWasm('argv0-no-wasm', false)
    const execPath = makeDirWithWasm('exec-no-wasm', false)
    expect(
      resolveTreeSitterWasmSibling({
        envBinaryPath: envBinary,
        argv0,
        execPath,
      }),
    ).toBe(join(dirname(envBinary), 'tree-sitter.wasm'))
  })
})
