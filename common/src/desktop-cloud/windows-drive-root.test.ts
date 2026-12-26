import { describe, expect, test } from 'bun:test'

import { normalizeWindowsDriveRoot, realpathNormalized } from './windows-drive-root'

describe('normalizeWindowsDriveRoot', () => {
  test('appends the separator to a drive-only path on Windows', () => {
    expect(normalizeWindowsDriveRoot('C:', 'win32')).toBe('C:\\')
    expect(normalizeWindowsDriveRoot('d:', 'win32')).toBe('d:\\')
  })

  test('leaves rooted and ordinary paths alone', () => {
    expect(normalizeWindowsDriveRoot('C:\\', 'win32')).toBe('C:\\')
    expect(normalizeWindowsDriveRoot('C:\\Users\\me', 'win32')).toBe('C:\\Users\\me')
    expect(normalizeWindowsDriveRoot('\\\\server\\share', 'win32')).toBe('\\\\server\\share')
    expect(normalizeWindowsDriveRoot('relative\\path', 'win32')).toBe('relative\\path')
  })

  test('is a no-op off Windows', () => {
    expect(normalizeWindowsDriveRoot('C:', 'linux')).toBe('C:')
    expect(normalizeWindowsDriveRoot('/tmp', 'darwin')).toBe('/tmp')
  })
})

describe('realpathNormalized', () => {
  test('normalizes the realpath result', async () => {
    const realpath = async (path: string) => (path === 'C:\\' ? 'C:' : path)
    await expect(realpathNormalized(realpath, 'C:\\', 'win32')).resolves.toBe('C:\\')
    await expect(realpathNormalized(realpath, 'C:\\src', 'win32')).resolves.toBe('C:\\src')
  })

  test('passes through off Windows', async () => {
    const realpath = async (path: string) => path
    await expect(realpathNormalized(realpath, '/var', 'linux')).resolves.toBe('/var')
  })
})
