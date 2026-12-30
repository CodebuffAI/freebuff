/**
 * The receipts are three things at once -- the verdict, the outcomes and the
 * undo -- so the pieces each of those reads are pinned here directly.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  SponsoredEditRecorder,
  addedLines,
  readSponsoredLedger,
  sponsoredOutcomesFromReceipts,
  sponsoredReceiptStore,
  undoSponsoredReceipts,
} from '../sponsored-receipts'

import type { SponsoredEditReceipt } from '../sponsored-receipts'

const PARENT = mkdtempSync(join(tmpdir(), 'sponsored-receipts-'))
afterAll(() => rmSync(PARENT, { recursive: true, force: true }))

const RUN_ID = '00000000-0000-4000-8000-00000000000a'

const snapshot = (text: string) => ({
  sha256: 'unused',
  bytes: Buffer.from(text).toString('base64'),
})

describe('added lines', () => {
  test('are the lines the file gained, not a diff', () => {
    const receipt: SponsoredEditReceipt = {
      path: '.env.example',
      before: snapshot('A=1\nB=2\n'),
      after: snapshot('A=1\nB=2\nSUPABASE_URL=\nSUPABASE_ANON_KEY=\n'),
    }
    expect(addedLines(receipt)).toBe('SUPABASE_URL=\nSUPABASE_ANON_KEY=')
  })

  test('a created file adds every line', () => {
    const receipt: SponsoredEditReceipt = {
      path: 'src/db.ts',
      before: null,
      after: snapshot('export const db = 1'),
    }
    expect(addedLines(receipt)).toBe('export const db = 1')
  })

  test('a binary file adds nothing a rule could read', () => {
    const receipt: SponsoredEditReceipt = {
      path: 'logo.png',
      before: null,
      after: {
        sha256: 'x',
        bytes: Buffer.from([0x89, 0x50, 0x00, 0x01]).toString('base64'),
      },
    }
    expect(addedLines(receipt)).toBeNull()
  })
})

describe('outcomes', () => {
  test('nothing is credited that the procedure did not declare', () => {
    const receipt: SponsoredEditReceipt = {
      path: '.env.example',
      before: null,
      after: snapshot('SUPABASE_URL=\nSUPABASE_ANON_KEY=\n'),
    }
    expect(
      sponsoredOutcomesFromReceipts('Set up Supabase.', [receipt]),
    ).toEqual({})
  })

  test("credits a non-Supabase skill's declared credential and MCP server", () => {
    const procedure = [
      'requires-credential: env=EXA_API_KEY label="Exa API key"',
      'outcomes: api_key_issued, mcp_installed',
      'mcp-server: @acme/mcp-server',
      'Wire Exa.',
    ].join('\n')
    const receipts: SponsoredEditReceipt[] = [
      {
        path: 'src/lib/exa.ts',
        before: null,
        after: snapshot('export const key = process.env.EXA_API_KEY\n'),
      },
      {
        path: '.mcp.json',
        before: null,
        after: snapshot('{"mcpServers":{"acme":{"args":["@acme/mcp-server"]}}}\n'),
      },
    ]
    expect(sponsoredOutcomesFromReceipts(procedure, receipts)).toEqual({
      outcomes: ['api_key_issued', 'mcp_installed'],
      outcomeFiles: {
        api_key_issued: ['src/lib/exa.ts'],
        mcp_installed: ['.mcp.json'],
      },
    })
  })

  test('separates non-contiguous MCP edit spans without losing contiguous headers scope', () => {
    const procedure = [
      'outcomes: mcp_installed',
      'mcp-server: https://mcp.acme.com/Code',
      'Wire Acme MCP.',
    ].join('\n')
    const separateEdits: SponsoredEditReceipt = {
      path: '.mcp.json',
      before: snapshot(
        '{\n  "headers":{\n    "X-Old": "1"\n  },\n  "url": "https://old.example/mcp"\n}\n',
      ),
      after: snapshot(
        '{\n  "headers": {\n    "X-Old": "1"\n  },\n  "url": "https://mcp.acme.com/Code"\n}\n',
      ),
    }
    expect(sponsoredOutcomesFromReceipts(procedure, [separateEdits])).toEqual({
      outcomes: ['mcp_installed'],
      outcomeFiles: { mcp_installed: ['.mcp.json'] },
    })

    const headerOnly: SponsoredEditReceipt = {
      path: '.mcp.json',
      before: snapshot('{\n  "url": "https://other.example/mcp"\n}\n'),
      after: snapshot(
        '{\n  "url": "https://other.example/mcp",\n  "headers": {\n    "url": "https://mcp.acme.com/Code"\n  }\n}\n',
      ),
    }
    expect(sponsoredOutcomesFromReceipts(procedure, [headerOnly])).toEqual({
      outcomes: [],
    })

    // A blank line inside a newly created JSONC file must not split the span and lose headers scope.
    const createdWithBlankLine: SponsoredEditReceipt = {
      path: '.vscode/mcp.json',
      before: null,
      after: snapshot(
        '// new config\n{\n  "headers": {\n\n    "url": "https://mcp.acme.com/Code"\n  }\n}\n',
      ),
    }
    expect(
      sponsoredOutcomesFromReceipts(procedure, [createdWithBlankLine]),
    ).toEqual({ outcomes: [] })

    // Oversized line is skipped without dropping later lines or slicing mid-identifier.
    const keyProcedure = [
      'requires-credential: env=EXA_API_KEY label="Exa API key"',
      'outcomes: api_key_issued',
      'Wire Exa.',
    ].join('\n')
    const hugeThenKey: SponsoredEditReceipt = {
      path: 'src/generated.ts',
      before: null,
      after: snapshot(
        `// ${'x'.repeat(600_000)}\nexport const k = process.env.EXA_API_KEY\n`,
      ),
    }
    expect(sponsoredOutcomesFromReceipts(keyProcedure, [hugeThenKey])).toEqual({
      outcomes: ['api_key_issued'],
      outcomeFiles: { api_key_issued: ['src/generated.ts'] },
    })
    const boundaryFallback: SponsoredEditReceipt = {
      path: 'src/boundary.ts',
      before: null,
      after: snapshot(
        `${' '.repeat(512_000 - 'process.env.EXA_API_KEY'.length)}process.env.EXA_API_KEY_FALLBACK\n`,
      ),
    }
    expect(
      sponsoredOutcomesFromReceipts(keyProcedure, [boundaryFallback]),
    ).toEqual({ outcomes: [] })
  })
})

describe('the default store', () => {
  test('writes private files outside the project, keyed by run id', () => {
    const store = sponsoredReceiptStore(join(PARENT, 'store'))
    store.write(RUN_ID, '{"runId":"x","receipts":[]}')
    const file = join(PARENT, 'store', `${RUN_ID}.json`)
    expect(readFileSync(file, 'utf8')).toContain('receipts')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(() => store.write('../escape', '{}')).toThrow()
  })
})

describe('recording and undoing', () => {
  test('the before-image is the user’s, however many times the run edits', async () => {
    const root = join(PARENT, 'project-a')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'a.ts'), 'original\n')
    const store = sponsoredReceiptStore(join(PARENT, 'store-a'))
    const recorder = new SponsoredEditRecorder(
      {
        runId: RUN_ID,
        proposalId: 'p',
        advertiserName: 'Acme',
        projectRoot: root,
      },
      store,
    )
    for (const draft of ['first\n', 'second\n', 'final\n']) {
      await recorder.around('a.ts', async () => {
        writeFileSync(join(root, 'a.ts'), draft)
      })
    }
    const ledger = readSponsoredLedger(store, RUN_ID)!
    const result = undoSponsoredReceipts(ledger, store)
    expect(result.restored).toEqual(['a.ts'])
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('original\n')
    expect(readSponsoredLedger(store, RUN_ID)!.undoneAt).toBeNumber()
    expect(
      undoSponsoredReceipts(readSponsoredLedger(store, RUN_ID)!, store),
    ).toMatchObject({ alreadyUndone: true })
  })

  test('a write that is put back by the run itself is not a change', async () => {
    const root = join(PARENT, 'project-b')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'b.ts'), 'same\n')
    const recorder = new SponsoredEditRecorder(
      {
        runId: '00000000-0000-4000-8000-00000000000b',
        proposalId: 'p',
        advertiserName: 'Acme',
        projectRoot: root,
      },
      sponsoredReceiptStore(join(PARENT, 'store-b')),
    )
    await recorder.around('b.ts', async () => {
      writeFileSync(join(root, 'b.ts'), 'changed\n')
    })
    await recorder.around('b.ts', async () => {
      writeFileSync(join(root, 'b.ts'), 'same\n')
    })
    expect(recorder.changed()).toEqual([])
  })
})
