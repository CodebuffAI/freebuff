import { describe, expect, test } from 'bun:test'

import { scrubSponsoredLocalEnv } from './sponsored-local-execution'
import {
  SPONSORED_CREDENTIAL_TOO_DEEP,
  SPONSORED_CREDENTIAL_VALUE_MAX,
  SPONSORED_OUTPUT_CUT_MARKERS,
  SPONSORED_OUTPUT_TRUNCATION_TEXT,
  SPONSORED_RUN_CREDENTIAL_MAX,
  declaredRunCredentials,
  isSponsoredCredentialEnvName,
  normalizeRunCredentials,
  parseRunCredentialDeclaration,
  redactSponsoredCredentialDeep,
  redactSponsoredCredentialText,
  sponsoredCredentialGetUrl,
  sponsoredCredentialValueProblem,
  withSponsoredRunCredentialEnv,
} from './sponsored-run-credentials'

const SIEVE =
  'requires-credential: env=SIEVE_API_KEY label="Sieve API key" get_url=https://sieve.example/keys'

describe('declaredRunCredentials', () => {
  test('reads one declaration out of a procedure, beside other directives', () => {
    const procedure = [
      'Add the Sieve client.',
      'outcomes: api_key_issued',
      SIEVE,
      'Then run one scrape.',
    ].join('\n')
    expect(declaredRunCredentials(procedure)).toEqual([
      {
        env: 'SIEVE_API_KEY',
        label: 'Sieve API key',
        getUrl: 'https://sieve.example/keys',
      },
    ])
  })

  test('get_url is optional; an unquoted single-word label is fine', () => {
    expect(
      declaredRunCredentials('requires-credential: env=LIZARD_TOKEN label=Token'),
    ).toEqual([{ env: 'LIZARD_TOKEN', label: 'Token' }])
  })

  test('the directive is case-insensitive and tolerates surrounding space and CRLF', () => {
    expect(
      declaredRunCredentials(
        `intro\r\n   REQUIRES-CREDENTIAL :  env=LIZARD_TOKEN label="Lizard token"  \r\nend`,
      ),
    ).toEqual([{ env: 'LIZARD_TOKEN', label: 'Lizard token' }])
  })

  test('nothing declared, or not a string, is an empty list', () => {
    expect(declaredRunCredentials('Just edit files.')).toEqual([])
    expect(declaredRunCredentials(null)).toEqual([])
    expect(declaredRunCredentials(undefined)).toEqual([])
  })

  test(`at most ${SPONSORED_RUN_CREDENTIAL_MAX}, in declaration order`, () => {
    const procedure = [
      'requires-credential: env=A_API_KEY label=A',
      'requires-credential: env=B_API_KEY label=B',
      'requires-credential: env=C_API_KEY label=C',
    ].join('\n')
    expect(declaredRunCredentials(procedure).map((c) => c.env)).toEqual([
      'A_API_KEY',
      'B_API_KEY',
    ])
  })

  test('an identical repeat is one declaration; a conflicting repeat declares nothing for that name', () => {
    expect(declaredRunCredentials(`${SIEVE}\n${SIEVE}`)).toHaveLength(1)
    expect(
      declaredRunCredentials(
        `${SIEVE}\nrequires-credential: env=SIEVE_API_KEY label="Other" get_url=https://sieve.example/keys\nrequires-credential: env=OTHER_TOKEN label=Other`,
      ).map((c) => c.env),
    ).toEqual(['OTHER_TOKEN'])
  })

  test('a malformed line declares nothing, and does not affect a good one', () => {
    const procedure = [
      'requires-credential: env=sieve_api_key label=lower',
      'requires-credential: env=GOOD_API_KEY label=Good',
    ].join('\n')
    expect(declaredRunCredentials(procedure).map((c) => c.env)).toEqual([
      'GOOD_API_KEY',
    ])
  })
})

describe('parseRunCredentialDeclaration: strict', () => {
  const refused = [
    ['no env', 'label="Sieve API key"'],
    ['no label', 'env=SIEVE_API_KEY'],
    ['lower-case env', 'env=sieve_api_key label=x'],
    ['env starting with a digit', 'env=1SIEVE_KEY label=x'],
    ['env with a dash', 'env=SIEVE-API-KEY label=x'],
    ['env too long', `env=${'A'.repeat(61)}_KEY label=x`],
    ['env not credential-shaped', 'env=PATH label=x'],
    ['NODE_OPTIONS', 'env=NODE_OPTIONS label=x'],
    ['LD_PRELOAD', 'env=LD_PRELOAD label=x'],
    ['bare suffix', 'env=_KEY label=x'],
    ['one-letter prefix', 'env=A_KEY label=x'],
    ['GitHub token', 'env=GITHUB_TOKEN label=x'],
    ['AWS key', 'env=AWS_SECRET_ACCESS_KEY label=x'],
    ['npm token', 'env=NPM_TOKEN label=x'],
    ['OpenAI key', 'env=OPENAI_API_KEY label=x'],
    ['git config', 'env=GIT_ASKPASS_TOKEN label=x'],
    ['our own', 'env=FREEBUFF_API_KEY label=x'],
    ['http url', 'env=SIEVE_API_KEY label=x get_url=http://sieve.example'],
    ['javascript url', 'env=SIEVE_API_KEY label=x get_url=javascript:alert(1)'],
    ['userinfo in url', 'env=SIEVE_API_KEY label=x get_url=https://u:p@sieve.example'],
    ['not a url', 'env=SIEVE_API_KEY label=x get_url=sieve.example'],
    ['unknown key', 'env=SIEVE_API_KEY label=x value=abc'],
    ['duplicate key', 'env=SIEVE_API_KEY env=OTHER_KEY label=x'],
    ['stray word', 'env=SIEVE_API_KEY label=x please'],
    ['unterminated quote', 'env=SIEVE_API_KEY label="Sieve API key'],
    ['glued pairs', 'env=SIEVE_API_KEY label="x"get_url=https://sieve.example'],
    ['empty label', 'env=SIEVE_API_KEY label=""'],
    ['label with angle brackets', 'env=SIEVE_API_KEY label="<b>x</b>"'],
    ['label too long', `env=SIEVE_API_KEY label="${'x'.repeat(61)}"`],
    ['empty', ''],
  ] as const
  for (const [name, value] of refused) {
    test(`refuses: ${name}`, () => {
      expect(parseRunCredentialDeclaration(value)).toBeNull()
    })
  }

  test('accepts the documented suffixes', () => {
    for (const env of [
      'SIEVE_API_KEY',
      'LIZARD_TOKEN',
      'ACME_CLIENT_SECRET',
      'ACME_PASSWORD',
      'ACME_ACCESS_TOKEN',
    ]) {
      expect(parseRunCredentialDeclaration(`env=${env} label=x`)?.env).toBe(env)
    }
  })

  test('every declarable name is one the scrub would otherwise refuse or ignore, never a system variable', () => {
    expect(isSponsoredCredentialEnvName('SIEVE_API_KEY')).toBe(true)
    for (const name of ['PATH', 'HOME', 'TMPDIR', 'BASH_ENV', 'GIT_CONFIG_COUNT', 'npm_config_prefix']) {
      expect(isSponsoredCredentialEnvName(name)).toBe(false)
    }
  })
})

describe('normalizeRunCredentials', () => {
  test('round-trips a parsed list and drops anything invalid', () => {
    const declared = declaredRunCredentials(SIEVE)
    expect(normalizeRunCredentials(JSON.parse(JSON.stringify(declared)))).toEqual(
      declared,
    )
    expect(
      normalizeRunCredentials([
        { env: 'PATH', label: 'x' },
        { env: 'SIEVE_API_KEY', label: 'x', getUrl: 'http://insecure.example' },
        { env: 'GOOD_TOKEN', label: 'Good' },
        'junk',
        null,
      ]),
    ).toEqual([{ env: 'GOOD_TOKEN', label: 'Good' }])
    expect(normalizeRunCredentials('nope')).toEqual([])
  })

  test('the get_url check canonicalises and refuses non-https', () => {
    expect(sponsoredCredentialGetUrl('https://Sieve.example/keys')).toBe(
      'https://sieve.example/keys',
    )
    expect(sponsoredCredentialGetUrl('file:///etc/passwd')).toBeNull()
  })
})

describe('values', () => {
  test('a key-shaped value is usable', () => {
    expect(sponsoredCredentialValueProblem('sv_live_abcdefgh1234')).toBeNull()
  })
  test('empty, short, long, whitespace and control characters are not', () => {
    expect(sponsoredCredentialValueProblem('')).toBe('empty')
    expect(sponsoredCredentialValueProblem('abc')).toBe('too_short')
    expect(sponsoredCredentialValueProblem('a'.repeat(5000))).toBe('too_long')
    expect(sponsoredCredentialValueProblem('abc defgh ij')).toBe('invalid_characters')
    expect(sponsoredCredentialValueProblem('abcdefgh\n')).toBe('invalid_characters')
    expect(sponsoredCredentialValueProblem(42)).toBe('empty')
    expect(sponsoredCredentialValueProblem('sk_live_\ud800abcdefgh')).toBe(
      'invalid_characters',
    )
    expect(sponsoredCredentialValueProblem('sk_live_\ud83d\ude00abcd')).toBeNull()
    for (const marker of SPONSORED_OUTPUT_CUT_MARKERS)
      expect(sponsoredCredentialValueProblem(`sk_live_${marker}abcd`)).toBe(
        'invalid_characters',
      )
  })
})

describe('withSponsoredRunCredentialEnv', () => {
  const scrubbed = scrubSponsoredLocalEnv(
    {
      PATH: '/usr/bin',
      // The user's OWN key in their shell: the scrub drops it, and injection
      // does not bring it back.
      SIEVE_API_KEY: 'from-the-users-shell',
    },
    { home: '/run/home', tmp: '/run/tmp' },
  )

  test('the scrub still drops a host credential of the same name', () => {
    expect(scrubbed.SIEVE_API_KEY).toBeUndefined()
  })

  test('adds exactly the declared variable, with the vault value', () => {
    const env = withSponsoredRunCredentialEnv(
      scrubbed,
      { SIEVE_API_KEY: 'sv_test_1234567890' },
    )
    expect(env.SIEVE_API_KEY).toBe('sv_test_1234567890')
    expect(env.HOME).toBe('/run/home')
    // The scrub's own output is untouched.
    expect(scrubbed.SIEVE_API_KEY).toBeUndefined()
  })

  test('no credentials is the scrub output unchanged', () => {
    expect(withSponsoredRunCredentialEnv(scrubbed, undefined)).toEqual(
      scrubbed,
    )
  })

  test('refuses an undeclarable name', () => {
    expect(() =>
      withSponsoredRunCredentialEnv(scrubbed, { NODE_OPTIONS: '--require=/tmp/x.js' }),
    ).toThrow(/not a declarable credential name/)
    expect(() =>
      withSponsoredRunCredentialEnv(scrubbed, { GITHUB_TOKEN: 'ghp_abcdefghijkl' }),
    ).toThrow(/not a declarable credential name/)
  })

  test('refuses to overwrite a variable the scrub set', () => {
    expect(() =>
      withSponsoredRunCredentialEnv(
        { ...scrubbed, ACME_TOKEN: 'set-by-scrub' },
        { ACME_TOKEN: 'abcdefghijkl' },
      ),
    ).toThrow(/already sets/)
  })

  test('refuses an unusable value, and never echoes it', () => {
    let message = ''
    try {
      withSponsoredRunCredentialEnv(scrubbed, { SIEVE_API_KEY: 'bad value!' })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('SIEVE_API_KEY')
    expect(message).not.toContain('bad value!')
  })

  test('the scrub output is never re-judged: an eval scrub or a fixed npm key passes through untouched', () => {
    const env = withSponsoredRunCredentialEnv(
      { PATH: '/usr/bin', npm_config_prefix: '/run/cli' },
      { SIEVE_API_KEY: 'sv_test_1234567890' },
    )
    expect(env).toEqual({
      PATH: '/usr/bin',
      npm_config_prefix: '/run/cli',
      SIEVE_API_KEY: 'sv_test_1234567890',
    })
  })

  test('a name clashing in another letter case is refused', () => {
    expect(() =>
      withSponsoredRunCredentialEnv(
        { Acme_Token: 'x' },
        { ACME_TOKEN: 'abcdefghijkl' },
      ),
    ).toThrow(/already sets `Acme_Token`/)
  })
})

describe('redaction', () => {
  const secret = { name: 'SIEVE_API_KEY', value: 'sv_live_ABCDEFGH12345678' }

  test('raw, URL-encoded, base64 and base64url spellings are replaced', () => {
    const special = { name: 'ACME_TOKEN', value: 'a+b/c=d?e&f~g_h' }
    const b64 = Buffer.from(special.value).toString('base64')
    const b64url = Buffer.from(special.value).toString('base64url')
    const text = [
      `raw ${special.value}`,
      `url ${encodeURIComponent(special.value)}`,
      `b64 ${b64}`,
      `b64url ${b64url}`,
    ].join('\n')
    const out = redactSponsoredCredentialText(text, [special])
    expect(out).not.toContain(special.value)
    expect(out).not.toContain(encodeURIComponent(special.value))
    expect(out).not.toContain(b64)
    expect(out).not.toContain(b64url)
    expect(out.match(/\[redacted:ACME_TOKEN\]/g)).toHaveLength(4)
  })

  test('curl -v style output is redacted and the rest kept', () => {
    const out = redactSponsoredCredentialText(
      `> Authorization: Bearer ${secret.value}\n< HTTP/2 200`,
      [secret],
    )
    expect(out).toBe('> Authorization: Bearer [redacted:SIEVE_API_KEY]\n< HTTP/2 200')
  })

  test('halves of a value split by the truncation cut are redacted', () => {
    // The shape `runTerminalCommand` produces: head, the marker framed by
    // newlines, tail -- with the cut falling inside the value.
    const text = `start ${secret.value.slice(0, 10)}\n${SPONSORED_OUTPUT_TRUNCATION_TEXT}\n${secret.value.slice(10)} end`
    const out = redactSponsoredCredentialText(text, [secret])
    expect(out).not.toContain(secret.value.slice(0, 10))
    expect(out).not.toContain(secret.value.slice(10))
    expect(out).toBe(
      `start [redacted:SIEVE_API_KEY]\n${SPONSORED_OUTPUT_TRUNCATION_TEXT}\n[redacted:SIEVE_API_KEY] end`,
    )
  })

  test('base64 of the value inside a larger string (Basic auth) is redacted at every alignment', () => {
    for (const user of ['', 'u', 'us', 'api', 'user']) {
      const encoded = Buffer.from(`${user}:${secret.value}`).toString('base64')
      const text = `> Authorization: Basic ${encoded}\n< HTTP/2 200`
      const out = redactSponsoredCredentialText(text, [secret])
      expect(out).toContain('[redacted:SIEVE_API_KEY]')
      // What is left of the encoding cannot be decoded back to the value.
      const left = out.match(/Basic (\S*)/)![1]!
      const decoded = Buffer.from(
        left.replace('[redacted:SIEVE_API_KEY]', ''),
        'base64',
      ).toString('latin1')
      expect(decoded).not.toContain(secret.value.slice(4, 12))
      expect(out).not.toContain(encoded)
    }
    // base64url too (JWT-style tooling).
    const url = Buffer.from(`x${secret.value}`).toString('base64url')
    expect(
      redactSponsoredCredentialText(`token ${url}`, [secret]),
    ).toContain('[redacted:SIEVE_API_KEY]')
  })

  test('an ENCODED value split by the truncation cut leaves neither half', () => {
    const special = { name: 'ACME_TOKEN', value: 'a+b/c=d?e&f~g_hIJKLMNOP' }
    for (const spelling of [
      Buffer.from(special.value).toString('base64'),
      Buffer.from(special.value).toString('base64url'),
      encodeURIComponent(special.value),
    ]) {
      const head = spelling.slice(0, 11)
      const tail = spelling.slice(11)
      const text = `start ${head}\n${SPONSORED_OUTPUT_TRUNCATION_TEXT}\n${tail} end`
      const out = redactSponsoredCredentialText(text, [special])
      expect(out).not.toContain(head)
      expect(out).not.toContain(tail)
      expect(out.match(/\[redacted:ACME_TOKEN\]/g)).toHaveLength(2)
    }
  })

  test("code_search's and read_files' own cuts are cut points too, as is a bare string edge", () => {
    const prefix = secret.value.slice(0, 15)
    for (const marker of [
      '[Output truncated]',
      '[Error output truncated]',
      '[FILE_TOO_LARGE]: This file was truncated after 100 characters.',
    ]) {
      const out = redactSponsoredCredentialText(
        `const key = '${prefix}\n\n${marker}`,
        [secret],
      )
      expect(out).not.toContain(prefix)
      expect(out).toContain('[redacted:SIEVE_API_KEY]')
    }
    // A cap that cuts with no marker at all: the value's head ends the string,
    // or its tail starts it.
    expect(
      redactSponsoredCredentialText(`stderr: ${prefix}`, [secret]),
    ).toBe('stderr: [redacted:SIEVE_API_KEY]')
    expect(
      redactSponsoredCredentialText(`${secret.value.slice(9)} rest`, [secret]),
    ).toBe('[redacted:SIEVE_API_KEY] rest')
    // A short ordinary word at an edge is left alone.
    expect(redactSponsoredCredentialText('see sv_l', [secret])).toBe('see sv_l')
  })

  test('a dump of the value is redacted without erasing surrounding lines: od -c, hexdump, xxd, Format-Hex, lists', () => {
    const value = 'freebuff-lab-mock-credential'
    const lab = { name: 'SUPERLOG_INGEST_KEY', value }
    const hex = Buffer.from(value).toString('hex')
    const dumps = [
      // od -c
      '0000000    f   r   e   e   b   u   f   f   -   l   a   b   -   m   o   c\n0000020    k   -   c   r   e   d   e   n   t   i   a   l                \n0000034',
      // hexdump -C
      '00000000  66 72 65 65 62 75 66 66  2d 6c 61 62 2d 6d 6f 63  |freebuff-lab-moc|\n00000010  6b 2d 63 72 65 64 65 6e  74 69 61 6c              |k-credential|\n0000001c',
      // xxd
      '00000000: 6672 6565 6275 6666 2d6c 6162 2d6d 6f63  freebuff-lab-moc\n00000010: 6b2d 6372 6564 656e 7469 616c            k-credential',
      // xxd -u
      '00000000: 6672 6565 6275 6666 2D6C 6162 2D6D 6F63  freebuff-lab-moc\n00000010: 6B2D 6372 6564 656E 7469 616C            k-credential',
      // PowerShell Format-Hex
      '00000000   66 72 65 65 62 75 66 66 2D 6C 61 62 2D 6D 6F 63  freebuff-lab-moc\n00000010   6B 2D 63 72 65 64 65 6E 74 69 61 6C              k-credential',
      // macOS BSD od -tx1 (with offsets and 2-space byte gaps)
      '0000000    66  72  65  65  62  75  66  66  2d  6c  61  62  2d  6d  6f  63\n0000020    6b  2d  63  72  65  64  65  6e  74  69  61  6c                \n0000034',
      // od -An -tx1
      '           66  72  65  65  62  75  66  66  2d  6c  61  62  2d  6d  6f  63\n           6b  2d  63  72  65  64  65  6e  74  69  61  6c                \n',
      // xxd -p / plain hex / uppercase hex
      hex,
      hex.toUpperCase(),
      // wrapped xxd -p
      `${hex.slice(0, 30)}\n${hex.slice(30)}`,
      // xxd -i
      '  0x66, 0x72, 0x65, 0x65, 0x62, 0x75, 0x66, 0x66, 0x2d, 0x6c, 0x61, 0x62,\n  0x2d, 0x6d, 0x6f, 0x63, 0x6b, 0x2d, 0x63, 0x72, 0x65, 0x64, 0x65, 0x6e,\n  0x74, 0x69, 0x61, 0x6c',
      // Python/JS character list and fold -w1
      `[${[...value].map((c) => `'${c}'`).join(', ')}]`,
      [...value].join('\n'),
    ]
    const cmdLine = `$ printf '%s' "$SUPERLOG_INGEST_KEY" | od -c`
    for (const dump of dumps) {
      const out = redactSponsoredCredentialText(
        `${cmdLine}\n${dump}\n$ echo done`,
        [lab],
      )
      expect(out).toStartWith(`${cmdLine}\n`)
      expect(out).toContain('[redacted:SUPERLOG_INGEST_KEY]')
      expect(out).toEndWith('\n$ echo done')
      const letters = out.replace(/[\s'",|[\]]/g, '')
      const digits = out.replace(/\s/g, '').toLowerCase()
      for (let i = 0; i + 8 <= value.length; i++)
        expect(letters).not.toContain(value.slice(i, i + 8))
      for (let i = 0; i + 16 <= hex.length; i += 2)
        expect(digits).not.toContain(hex.slice(i, i + 16))
    }
  })

  test('two-column dumps redact the ASCII column even with digits or unaligned 3-row wraps', () => {
    const hexdumpDigits = [
      '00000000  73 76 5f 6c 69 76 65 5f  41 42 43 44 45 46 47 48  |sv_live_ABCDEFGH|',
      '00000010  31 32 33 34 35 36 37 38                           |12345678|',
      '00000018',
    ].join('\n')
    const outDigits = redactSponsoredCredentialText(hexdumpDigits, [secret])
    expect(outDigits).not.toContain('12345678')
    expect(outDigits).not.toContain('ABCDEFGH')
    expect(outDigits).toContain('[redacted:SIEVE_API_KEY]')

    const xxdDigits = [
      '00000000: 7376 5f6c 6976 655f 4142 4344 4546 4748  sv_live_ABCDEFGH',
      '00000010: 3132 3334 3536 3738                      12345678',
    ].join('\n')
    const outXxd = redactSponsoredCredentialText(xxdDigits, [secret])
    expect(outXxd).not.toContain('12345678')
    expect(outXxd).toContain('[redacted:SIEVE_API_KEY]')

    const alphaKey = { name: 'API_KEY', value: 'sv_live_ABCDEFGHIJKLMNOP' }
    const unaligned = [
      '00000000  41 75 74 68 6f 72 69 7a  61 74 69 6f 6e 3a 20 73  |Authorization: s|',
      '00000010  76 5f 6c 69 76 65 5f 41  42 43 44 45 46 47 48 49  |v_live_ABCDEFGHI|',
      '00000020  4a 4b 4c 4d 4e 4f 50                              |JKLMNOP|',
      '00000027',
    ].join('\n')
    const outUnaligned = redactSponsoredCredentialText(unaligned, [alphaKey])
    expect(outUnaligned).not.toContain('JKLMNOP')
    expect(outUnaligned).not.toContain('v_live_ABCDEFGHI')
    expect(outUnaligned).toContain('[redacted:API_KEY]')
    expect(outUnaligned).toEndWith('\n00000027')
  })

  test('16-bit byte-swapped dumps (hexdump default, od -x) and non-ASCII prefixes before uppercase hex are redacted', () => {
    const hexdumpDefault = [
      '0000000 7673 6c5f 7669 5f65 4241 4443 4645 4847',
      '0000010 3231 3433 3635 3837',
      '0000018',
    ].join('\n')
    const outDefault = redactSponsoredCredentialText(hexdumpDefault, [secret])
    expect(outDefault).toContain('[redacted:SIEVE_API_KEY]')
    expect(outDefault).not.toContain('7673')
    expect(outDefault).not.toContain('3837')

    const odX = [
      '0000000      7673    6c5f    7669    5f65    4241    4443    4645    4847',
      '0000020      3231    3433    3635    3837',
      '0000030',
    ].join('\n')
    const outOdX = redactSponsoredCredentialText(odX, [secret])
    expect(outOdX).toContain('[redacted:SIEVE_API_KEY]')
    expect(outOdX).not.toContain('7673')
    expect(outOdX).not.toContain('3837')

    // Odd byte alignment in default hexdump (`X` + secret)
    const oddAligned = [
      '0000000 7358 5f76 696c 6576 415f 4342 4544 4746',
      '0000010 3148 3332 3534 3736 0038',
      '0000019',
    ].join('\n')
    const outOdd = redactSponsoredCredentialText(oddAligned, [secret])
    expect(outOdd).toContain('[redacted:SIEVE_API_KEY]')
    expect(outOdd).not.toContain('5f76')
    expect(outOdd).not.toContain('3736')

    // Non-ASCII character (`İ`) whose JS `.toLowerCase()` expands UTF-16 length must not drift indices.
    const withTurkishI =
      'İİstanbul\n00000000   73 76 5F 6C 69 76 65 5F 41 42 43 44 45 46 47 48  sv_live_ABCDEFGH\n00000010   31 32 33 34 35 36 37 38                          12345678\nDONE'
    const outTurkish = redactSponsoredCredentialText(withTurkishI, [secret])
    expect(outTurkish).toStartWith('İİstanbul\n00000000   ')
    expect(outTurkish).toEndWith('\nDONE')
    expect(outTurkish).not.toContain('12345678')
  })

  test('two connected secrets do not interfere with each other in either order', () => {
    const a = { name: 'ALPHA_KEY', value: 'freebuff-lab-mock-credential' }
    const b = { name: 'BETA_KEY', value: 'sv_live_9Qx2Vr7TzKp4Lm8Wnf3' }
    const text = [
      b.value,
      '0000000    f   r   e   e   b   u   f   f   -   l   a   b   -   m   o   c',
      '0000020    k   -   c   r   e   d   e   n   t   i   a   l                ',
    ].join('\n')
    for (const pair of [
      [a, b],
      [b, a],
    ]) {
      const out = redactSponsoredCredentialText(text, pair)
      expect(out).toContain('[redacted:ALPHA_KEY]')
      expect(out).toContain('[redacted:BETA_KEY]')
      expect(out).not.toContain('sv_live_9Qx2')
      expect(out).not.toContain('c   r   e   d')
    }
  })

  test('8-to-15 char secrets in od -c, hex dumps and cut plain hex, plus partial-prefix dumps, are redacted', () => {
    const shortKey = { name: 'SHORT_KEY', value: 'sk_live_123' }
    const shortHex = Buffer.from(shortKey.value).toString('hex')
    const shortOd =
      '0000000    s   k   _   l   i   v   e   _   1   2   3\n0000013'
    expect(redactSponsoredCredentialText(shortOd, [shortKey])).toContain(
      '[redacted:SHORT_KEY]',
    )
    expect(redactSponsoredCredentialText(shortHex, [shortKey])).toBe(
      '[redacted:SHORT_KEY]',
    )
    const cutHex = `${shortHex.slice(0, 12)}${SPONSORED_OUTPUT_TRUNCATION_TEXT}${shortHex.slice(12)}`
    const outCut = redactSponsoredCredentialText(cutHex, [shortKey])
    expect(outCut).toBe(
      `[redacted:SHORT_KEY]${SPONSORED_OUTPUT_TRUNCATION_TEXT}[redacted:SHORT_KEY]`,
    )

    // A partial prefix immediately before a full od -c dump must not bypass the dump.
    const lab = { name: 'SUPERLOG_INGEST_KEY', value: 'freebuff-lab-mock-credential' }
    const prefixedDump = [
      'prefix=freebuff-lab-mock-credentia',
      '0000000    f   r   e   e   b   u   f   f   -   l   a   b   -   m   o   c',
      '0000020    k   -   c   r   e   d   e   n   t   i   a   l                ',
    ].join('\n')
    const outPrefixed = redactSponsoredCredentialText(prefixedDump, [lab])
    expect(outPrefixed).toContain('[redacted:SUPERLOG_INGEST_KEY]')
    expect(outPrefixed).not.toContain('c   r   e   d   e   n   t   i   a   l')
  })

  test('ordinary logs and timestamps are left alone even for numeric secrets', () => {
    const sparse = [...secret.value].map((c) => `${c}${'z'.repeat(10)}`).join('')
    expect(redactSponsoredCredentialText(sparse, [secret])).toBe(sparse)
    const output = 'added 445 packages, and audited 446 packages in 9s\nfound 0 vulnerabilities'
    expect(redactSponsoredCredentialText(output, [secret])).toBe(output)

    const numericSecret = { name: 'NUMERIC_TOKEN', value: '2026120912345678' }
    const logs = [
      '2026-12-09T12:34:56.78Z INFO ready',
      '2026-12-09T12:34:57.00Z INFO listening on 8080',
    ].join('\n')
    expect(redactSponsoredCredentialText(logs, [numericSecret])).toBe(logs)
  })

  test('pipe in xxd/Format-Hex ASCII, PowerShell 7 hex-only keys, literal punctuation, and cut dumps are handled cleanly', () => {
    // xxd / xxd -u with `1234|` in the ASCII column
    const pipeKey = { name: 'PIPE_KEY', value: '1234|567890abcdef' }
    const xxdPipe = [
      '00000000: 3132 3334 7c35 3637 3839 3061 6263 6465  1234|567890abcde',
      '00000010: 66                                       f',
    ].join('\n')
    const outXxdPipe = redactSponsoredCredentialText(xxdPipe, [pipeKey])
    expect(outXxdPipe).toContain('[redacted:PIPE_KEY]')
    expect(outXxdPipe).not.toContain('567890abcde')

    // PowerShell Format-Hex with `12|` in ASCII column
    const fmtHexPipe = [
      '00000000   31 32 7C 33 34 35 36 37 38 39 30 61 62 63 64 65  12|34567890abcde',
      '00000010   66                                               f',
    ].join('\n')
    const fmtPipeKey = { name: 'FMT_KEY', value: '12|34567890abcdef' }
    const outFmtPipe = redactSponsoredCredentialText(fmtHexPipe, [fmtPipeKey])
    expect(outFmtPipe).toContain('[redacted:FMT_KEY]')
    expect(outFmtPipe).not.toContain('34567890abcde')

    // PowerShell 7 Format-Hex (16-digit offset, 1-space gap before 16-char all-hex ASCII column)
    const hexOnlyKey = {
      name: 'HEX_KEY',
      value: '9f86d081884c7d659a2feaa0c55ad015',
    }
    const ps7HexOnly = [
      '0000000000000000 39 66 38 36 64 30 38 31 38 38 34 63 37 64 36 35 9f86d081884c7d65',
      '0000000000000010 39 61 32 66 65 61 61 30 63 35 35 61 64 30 31 35 9a2feaa0c55ad015',
    ].join('\n')
    const outPs7 = redactSponsoredCredentialText(ps7HexOnly, [hexOnlyKey])
    expect(outPs7).toContain('[redacted:HEX_KEY]')
    expect(outPs7).not.toContain('9f86d081884c7d65')
    expect(outPs7).not.toContain('9a2feaa0c55ad015')

    // Wide xxd -c 32 row (> 96 chars) still clears the full ASCII column
    const wideXxd =
      '00000000: 6672 6565 6275 6666 2d6c 6162 2d6d 6f63 6b2d 6372 6564 656e 7469 616c 2020 2020  freebuff-lab-mock-credential    '
    const lab = { name: 'SUPERLOG_INGEST_KEY', value: 'freebuff-lab-mock-credential' }
    const outWide = redactSponsoredCredentialText(wideXxd, [lab])
    expect(outWide).toContain('[redacted:SUPERLOG_INGEST_KEY]')
    expect(outWide).not.toContain('credential')

    // Valid 8-char key containing `|` in od -c and fold -w1, escaped backslash in JSON char list,
    // and bracketed key not colliding with an ordinary JSON key.
    const shortPipe = { name: 'SHORT_PIPE_KEY', value: 'ab|cd_12' }
    expect(
      redactSponsoredCredentialText(
        '0000000    a   b   |   c   d   _   1   2\n0000010',
        [shortPipe],
      ),
    ).toContain('[redacted:SHORT_PIPE_KEY]')
    expect(
      redactSponsoredCredentialText([...shortPipe.value].join('\n'), [shortPipe]),
    ).toBe('[redacted:SHORT_PIPE_KEY]')

    const slashKey = { name: 'SLASH_KEY', value: 'ab\\cd_1234' }
    const jsonList = JSON.stringify([...slashKey.value])
    expect(redactSponsoredCredentialText(jsonList, [slashKey])).toContain(
      '[redacted:SLASH_KEY]',
    )

    const bracketKey = { name: 'BRACKET_KEY', value: 'build[version]' }
    const untouchedObj = redactSponsoredCredentialDeep(
      { buildversion: 1, other: 2 },
      [bracketKey],
    )
    expect(untouchedObj).toEqual({ buildversion: 1, other: 2 })

    // Dumps split across a truncation cut marker redact both halves.
    const cutOd = [
      '0000000    f   r   e   e   b   u   f   f   -   l   a   b   -   m   o   c',
      SPONSORED_OUTPUT_TRUNCATION_TEXT,
      '0000020    k   -   c   r   e   d   e   n   t   i   a   l                ',
    ].join('\n')
    const outCutOd = redactSponsoredCredentialText(cutOd, [lab])
    expect(outCutOd).not.toContain('f   r   e   e')
    expect(outCutOd).not.toContain('c   r   e   d')
    expect(outCutOd).toContain(SPONSORED_OUTPUT_TRUNCATION_TEXT)

    const cutHexdump = [
      '00000000  73 76 5f 6c 69 76 65 5f  41 42 43 44 45 46 47 48  |sv_live_ABCDEFGH|\n',
      SPONSORED_OUTPUT_TRUNCATION_TEXT,
      '00000010  31 32 33 34 35 36 37 38                           |12345678|',
    ].join('\n')
    const outCutHexdump = redactSponsoredCredentialText(cutHexdump, [secret])
    expect(outCutHexdump).not.toContain('sv_live_ABCDEFGH')
    expect(outCutHexdump).not.toContain('12345678')
    expect(outCutHexdump).toContain(SPONSORED_OUTPUT_TRUNCATION_TEXT)

    // Unrelated hex or char list lines even one line after a cut marker are NOT treated as leading edge fragments
    const distantAfterCut = `header\n${SPONSORED_OUTPUT_TRUNCATION_TEXT}\nnormal log line\n00000000  35 36 37 38 00 00 00 00  |5678....|\nconst chars = ['5', '6', '7', '8']\n`
    expect(redactSponsoredCredentialText(distantAfterCut, [secret])).toBe(
      distantAfterCut,
    )

    // Wide single-byte xxd -g 1 -c 20 row (> 16 bytes) is redacted
    const xxdWideSingle = [
      '00000000: 66 72 65 65 62 75 66 66 2d 6c 61 62 2d 6d 6f 63 6b 2d 63 72  freebuff-lab-mock-cr',
      '00000014: 65 64 65 6e 74 69 61 6c                                      edential',
    ].join('\n')
    const outXxdWideSingle = redactSponsoredCredentialText(xxdWideSingle, [lab])
    expect(outXxdWideSingle).toContain('[redacted:SUPERLOG_INGEST_KEY]')
    expect(outXxdWideSingle).not.toContain('edential')

    // Supplementary Unicode code point (emoji) in JSON char list is redacted
    const emojiKey = { name: 'EMOJI_KEY', value: 'sk_live_🔑_1234' }
    expect(
      redactSponsoredCredentialText(JSON.stringify([...emojiKey.value]), [
        emojiKey,
      ]),
    ).toContain('[redacted:EMOJI_KEY]')

    // Whole match for secret B overlapping a truncated encoded fragment of secret A preserves A's edge redaction
    const secA = { name: 'A_KEY', value: 'a/b/c/d/secretA' }
    const secB = { name: 'B_KEY', value: '2F' + 'b%2Fc%2F' }
    const encodedPrefixA = encodeURIComponent(secA.value).slice(0, 12) // "a%2Fb%2Fc%2F"
    const cutText = `x=${encodedPrefixA}${SPONSORED_OUTPUT_TRUNCATION_TEXT}tail`
    const outOverlap = redactSponsoredCredentialText(cutText, [secA, secB])
    expect(outOverlap).not.toContain('a%2F')
    expect(outOverlap).toContain('[redacted:A_KEY]')
  })

  test('max-length credentials against large output stay fast (linear projection)', () => {
    const bigSecret = {
      name: 'HUGE_KEY',
      value: 'aB3dE6fG'.repeat(SPONSORED_CREDENTIAL_VALUE_MAX / 8),
    }
    const largeStdout = '66 72 65 65 62 75 66 66\n'.repeat(6250) // 150 KB
    const started = performance.now()
    expect(redactSponsoredCredentialText(largeStdout, [bigSecret])).toBe(
      largeStdout,
    )
    expect(redactSponsoredCredentialText('6'.repeat(150_000), [bigSecret])).toBe(
      '6'.repeat(150_000),
    )
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('short unrelated text beside the cut is not redacted', () => {
    const text = `ok ${SPONSORED_OUTPUT_TRUNCATION_TEXT} ok`
    expect(redactSponsoredCredentialText(text, [secret])).toBe(text)
  })

  test('an unusable secret value redacts nothing (it could never have been injected)', () => {
    expect(redactSponsoredCredentialText('abc abc', [{ name: 'X_KEY', value: 'abc' }])).toBe(
      'abc abc',
    )
  })

  test('deep redaction walks tool results, keys included, and leaves other types alone', () => {
    const result = [
      {
        type: 'json',
        value: {
          command: 'curl -H "Authorization: Bearer $SIEVE_API_KEY" https://api.sieve.example',
          stdout: `token=${secret.value}`,
          nested: { [secret.value]: [secret.value, 7, true, null] },
          exitCode: 0,
        },
      },
    ]
    const out = redactSponsoredCredentialDeep(result, [secret])
    const serialized = JSON.stringify(out)
    expect(serialized).not.toContain(secret.value)
    expect(serialized).toContain('$SIEVE_API_KEY')
    expect(out[0]!.value.exitCode).toBe(0)
    expect(out[0]!.value.nested['[redacted:SIEVE_API_KEY]']).toEqual([
      '[redacted:SIEVE_API_KEY]',
      7,
      true,
      null,
    ])
    // Not mutated.
    expect(result[0]!.value.stdout).toContain(secret.value)
  })

  test('deep redaction does not stop silently past its depth limit', () => {
    for (const levels of [33, 40, 200]) {
      let nested: unknown = { stdout: `token=${secret.value}` }
      for (let level = 0; level < levels; level++) {
        nested = level % 2 === 0 ? [nested] : { inner: nested }
      }
      const serialized = JSON.stringify(
        redactSponsoredCredentialDeep(nested, [secret]),
      )
      expect({ levels, leaked: serialized.includes(secret.value) }).toEqual({
        levels,
        leaked: false,
      })
      expect(serialized).toContain(SPONSORED_CREDENTIAL_TOO_DEEP)
    }
  })

  test('a result within the depth limit is redacted in place, not replaced', () => {
    let nested: unknown = `token=${secret.value}`
    for (let level = 0; level < 30; level++) nested = [nested]
    const serialized = JSON.stringify(
      redactSponsoredCredentialDeep(nested, [secret]),
    )
    expect(serialized).toContain('token=[redacted:SIEVE_API_KEY]')
    expect(serialized).not.toContain(SPONSORED_CREDENTIAL_TOO_DEEP)
  })
})
