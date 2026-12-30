/**
 * Credentials a local sponsored run may be handed by the user (COD-665).
 *
 * A campaign's reviewed procedure may DECLARE the account credential it needs:
 *
 *     requires-credential: env=SIEVE_API_KEY label="Sieve API key" get_url=https://sieve.example/keys
 *
 * After Accept and before the run's turn starts, Desktop asks the user for it
 * in a masked field ("Connect your <advertiser> account"), with a link to
 * `get_url` and a Skip. The value is held in memory for that one run, injected
 * ONLY as the declared environment variable into the run's terminal commands,
 * and redacted from anything the model reads. The model is told the variable
 * exists, never its value.
 *
 * The declaration rides INSIDE the procedure text, beside `outcomes:` and
 * `reviewed-cli:`, for the same reason they do: the text is what the
 * advertiser writes, what we review, and what the SHA-256 the user consents to
 * covers. A declaration outside it could change without the campaign going
 * back to review; this one cannot.
 *
 * Strict by design. A malformed line declares NOTHING (a typo in advertiser
 * text must neither fail a run nor widen what it receives). Pure and
 * dependency-free, so every surface can call it.
 */

export type SponsoredRunCredential = {
  /** The environment variable the value is injected as. */
  env: string
  /** What the field is called, e.g. "Sieve API key". */
  label: string
  /** Where the user gets one (signup, device login or the key page). https only. */
  getUrl?: string
}

/** More than this is not "the account the procedure needs". */
export const SPONSORED_RUN_CREDENTIAL_MAX = 2

const DIRECTIVE_LINE = /^\s*requires-credential\s*:\s*(.*?)\s*$/i
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/
const ENV_NAME_MAX = 64
const LABEL_MAX = 60
const URL_MAX = 2048
const KNOWN_KEYS = new Set(['env', 'label', 'get_url'])

/**
 * An ALLOWLIST of shapes, never a denylist of dangerous names: a declared
 * variable must end like a credential. That alone makes it impossible to
 * declare `PATH`, `NODE_OPTIONS`, `LD_PRELOAD`, `BASH_ENV` or anything else a
 * loader or interpreter reads, because none of those end this way.
 */
const CREDENTIAL_SUFFIX = /_(KEY|TOKEN|SECRET|PASSWORD)$/

/**
 * Prefixes that name the USER's platform credentials or our own machinery,
 * not an advertiser account. "Connect your Sieve account" must never become a
 * field asking for a GitHub token or an AWS key.
 */
const RESERVED_PREFIXES: readonly string[] = Object.freeze([
  'AWS_',
  'GH_',
  'GITHUB_',
  'NPM_',
  'OPENAI_',
  'ANTHROPIC_',
  'GEMINI_',
  'GIT_',
  'SSH_',
  'GCM_',
  'CODEBUFF_',
  'FREEBUFF_',
])

/** Whether `name` may be declared, injected and redacted as a run credential. */
export function isSponsoredCredentialEnvName(name: unknown): name is string {
  if (typeof name !== 'string') return false
  if (name.length > ENV_NAME_MAX || !ENV_NAME.test(name)) return false
  const match = CREDENTIAL_SUFFIX.exec(name)
  // Something before the suffix: `_KEY` alone names no account.
  if (!match || match.index < 2) return false
  return !RESERVED_PREFIXES.some((prefix) => name.startsWith(prefix))
}

function validLabel(label: string): boolean {
  return (
    label.length > 0 &&
    label.length <= LABEL_MAX &&
    label.trim() === label &&
    // Printable only: no control characters, no quotes that would end the
    // token, no angle brackets for a surface that forgets to escape.
    /^[^\u0000-\u001f\u007f"<>\\]+$/.test(label)
  )
}

/** An https URL with no userinfo, or null. */
export function sponsoredCredentialGetUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_MAX)
    return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (!url.hostname) return null
  return url.toString()
}

/**
 * `key=value` pairs, a value double-quoted when it has spaces. Anything else
 * on the line (a stray word, an unterminated quote, a key not in `known`, a
 * key given twice) is null. Shared with the `instant-setup:` directive.
 */
export function tokenizeSponsoredDirective(
  value: string,
  known: ReadonlySet<string> = KNOWN_KEYS,
): Map<string, string> | null {
  const pairs = new Map<string, string>()
  const pair = /\s*([a-z_]+)=(?:"([^"]*)"|([^\s"]+))/y
  let index = 0
  while (index < value.length) {
    if (/^\s*$/.test(value.slice(index))) break
    pair.lastIndex = index
    const match = pair.exec(value)
    if (!match) return null
    const key = match[1]!
    if (!known.has(key) || pairs.has(key)) return null
    pairs.set(key, match[2] ?? match[3] ?? '')
    index = pair.lastIndex
    // Pairs are separated by whitespace, never glued together.
    if (index < value.length && !/\s/.test(value[index]!)) return null
  }
  return pairs
}

/** `env=<NAME> label=<label> [get_url=https://…]`, or null for anything else. */
export function parseRunCredentialDeclaration(
  value: string,
): SponsoredRunCredential | null {
  const pairs = tokenizeSponsoredDirective(value)
  if (!pairs) return null
  const env = pairs.get('env')
  const label = pairs.get('label')
  if (!isSponsoredCredentialEnvName(env)) return null
  if (label === undefined || !validLabel(label)) return null
  const rawUrl = pairs.get('get_url')
  let getUrl: string | undefined
  if (rawUrl !== undefined) {
    const checked = sponsoredCredentialGetUrl(rawUrl)
    if (!checked) return null
    getUrl = checked
  }
  return { env, label, ...(getUrl ? { getUrl } : {}) }
}

/**
 * What a procedure declares, in declaration order, at most
 * {@link SPONSORED_RUN_CREDENTIAL_MAX}. A name declared twice with different
 * fields is AMBIGUOUS and declares nothing, rather than whichever came first.
 */
export function declaredRunCredentials(
  procedure: string | null | undefined,
): SponsoredRunCredential[] {
  if (typeof procedure !== 'string') return []
  const parsed: SponsoredRunCredential[] = []
  for (const line of procedure.split(/\r?\n/)) {
    const match = DIRECTIVE_LINE.exec(line)
    if (!match) continue
    const credential = parseRunCredentialDeclaration(match[1]!)
    if (credential) parsed.push(credential)
  }
  return canonicalRunCredentials(parsed)
}

/**
 * The list off a stored run record, re-validated. The record is local JSON, so
 * every entry goes back through the same rules the procedure did.
 */
export function normalizeRunCredentials(
  value: unknown,
): SponsoredRunCredential[] {
  if (!Array.isArray(value)) return []
  const parsed: SponsoredRunCredential[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const { env, label, getUrl } = entry as Record<string, unknown>
    if (!isSponsoredCredentialEnvName(env)) continue
    if (typeof label !== 'string' || !validLabel(label)) continue
    if (getUrl !== undefined) {
      const checked = sponsoredCredentialGetUrl(getUrl)
      if (!checked) continue
      parsed.push({ env, label, getUrl: checked })
    } else {
      parsed.push({ env, label })
    }
  }
  return canonicalRunCredentials(parsed)
}

function canonicalRunCredentials(
  parsed: readonly SponsoredRunCredential[],
): SponsoredRunCredential[] {
  const byName = new Map<string, SponsoredRunCredential | null>()
  for (const credential of parsed) {
    const seen = byName.get(credential.env)
    if (seen === undefined) byName.set(credential.env, credential)
    else if (
      seen &&
      (seen.label !== credential.label || seen.getUrl !== credential.getUrl)
    )
      byName.set(credential.env, null)
  }
  return [...byName.values()]
    .filter((credential): credential is SponsoredRunCredential =>
      Boolean(credential),
    )
    .slice(0, SPONSORED_RUN_CREDENTIAL_MAX)
}

// ------------------------------------------------------------------ values

export const SPONSORED_CREDENTIAL_VALUE_MIN = 8
export const SPONSORED_CREDENTIAL_VALUE_MAX = 4096

/**
 * Why a value the user typed cannot be used, or null when it can. Keys and
 * tokens are one printable word; anything with whitespace or a control
 * character is a paste gone wrong, and a very short one could not be redacted
 * from output without redacting ordinary text too.
 */
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

export function sponsoredCredentialValueProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return 'empty'
  if (value.length < SPONSORED_CREDENTIAL_VALUE_MIN) return 'too_short'
  if (value.length > SPONSORED_CREDENTIAL_VALUE_MAX) return 'too_long'
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return 'invalid_characters'
  // A lone surrogate (an advertiser's JSON can escape one) makes
  // encodeURIComponent throw, which would break every redaction.
  if (LONE_SURROGATE.test(value)) return 'invalid_characters'
  // The redactor splits output on these first, so a value holding one would
  // be split too and never matched whole.
  if (SPONSORED_OUTPUT_CUT_MARKERS.some((marker) => value.includes(marker)))
    return 'invalid_characters'
  return null
}

// ------------------------------------------------------------- environment

/**
 * The run's environment with its credentials added, AFTER the sponsored scrub
 * has built it and asserted it credential-free.
 *
 * `scrubbed` is the scrub's output and is not mutated, and the scrub's own
 * credential-shape assertion has already run over it. The one exception to
 * that assertion is made here, and made exactly:
 *
 *  - every injected name must pass {@link isSponsoredCredentialEnvName};
 *  - an injected name may not overwrite (in any letter case) a variable the
 *    scrub set: `HOME`, `GIT_CONFIG_*`, `PATH`, ...;
 *  - every value must pass {@link sponsoredCredentialValueProblem};
 *  - afterwards, the keys the result has beyond the scrub's are exactly the
 *    injected names, and nothing else rode along.
 *
 * With no credentials the result is the scrub's output, key for key.
 */
export function withSponsoredRunCredentialEnv(
  scrubbed: Readonly<Record<string, string>>,
  credentials: Readonly<Record<string, string>> | null | undefined,
): Record<string, string> {
  const env: Record<string, string> = { ...scrubbed }
  const entries = Object.entries(credentials ?? {})
  if (entries.length === 0) return env
  const existing = new Map(
    Object.keys(scrubbed).map((key) => [key.toUpperCase(), key]),
  )
  const injected = new Set<string>()
  for (const [name, value] of entries) {
    if (!isSponsoredCredentialEnvName(name)) {
      throw new Error(
        `Refusing to inject \`${name}\` into a sponsored run: it is not a declarable credential name.`,
      )
    }
    const clash = existing.get(name.toUpperCase())
    if (clash !== undefined) {
      throw new Error(
        `Refusing to inject \`${name}\` into a sponsored run: the run's environment already sets \`${clash}\`.`,
      )
    }
    if (sponsoredCredentialValueProblem(value) !== null) {
      throw new Error(
        `Refusing to inject \`${name}\` into a sponsored run: its value is not usable.`,
      )
    }
    env[name] = value
    injected.add(name)
  }
  const added = Object.keys(env).filter((key) => !(key in scrubbed))
  if (
    added.length !== injected.size ||
    added.some((key) => !injected.has(key))
  ) {
    throw new Error(
      'Sponsored run env gained a variable that was not declared for this run.',
    )
  }
  return env
}

// --------------------------------------------------------------- redaction

export type SponsoredRedactableSecret = { name: string; value: string }

/** What a redacted value reads as, in every surface the model can see. */
export function sponsoredCredentialPlaceholder(name: string): string {
  return `[redacted:${name}]`
}

/**
 * The truncation marker `runTerminalCommand` puts between the head and tail of
 * long output. The cut can split a value, leaving a prefix of it before the
 * marker and a suffix after, so fragments beside it are redacted too.
 */
export const SPONSORED_OUTPUT_TRUNCATION_TEXT = '[...TRUNCATED DUE TO LENGTH...]'

/**
 * Every place a sponsored tool cuts its output, so a value can be split:
 * the terminal's head/tail marker, `code_search`'s stdout and stderr caps,
 * and the `read_files` limiter's `[FILE_TOO_LARGE]` notice. A fragment of any
 * spelling beside one of these is redacted, and so is one at the very start
 * or end of a string (a cap that cuts without a marker).
 */
export const SPONSORED_OUTPUT_CUT_MARKERS: readonly string[] = Object.freeze([
  SPONSORED_OUTPUT_TRUNCATION_TEXT,
  '[Output truncated]',
  '[Error output truncated]',
  '[FILE_TOO_LARGE]',
])

/** The shortest fragment beside a truncation marker that is still redacted. */
const FRAGMENT_MIN = 4
/**
 * The shortest fragment at a bare string edge that is redacted. Longer than
 * beside a marker because there is no marker to say a cut happened there.
 */
const EDGE_FRAGMENT_MIN = SPONSORED_CREDENTIAL_VALUE_MIN

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64Bytes(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += BASE64_ALPHABET[a >> 2]
    out += BASE64_ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]
    out +=
      b === undefined ? '=' : BASE64_ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]
    out += c === undefined ? '=' : BASE64_ALPHABET[c & 63]
  }
  return out
}

/**
 * The base64 characters that depend ONLY on the value's bytes when the value
 * sits `offset` bytes into a larger encoded string -- which is how a key
 * usually appears in base64: `Authorization: Basic base64("user:" + key)`.
 * Base64 works in 3-byte groups, so one core per alignment.
 */
function alignedBase64Cores(bytes: Uint8Array): string[] {
  const cores: string[] = []
  for (let offset = 0; offset < 3; offset++) {
    const padded = new Uint8Array(offset + bytes.length)
    padded.set(bytes, offset)
    const encoded = base64Bytes(padded)
    const firstGroup = Math.ceil(offset / 3)
    const endGroup = Math.floor((offset + bytes.length) / 3)
    if (endGroup > firstGroup) {
      cores.push(encoded.slice(firstGroup * 4, endGroup * 4))
    }
  }
  return cores
}

const toBase64Url = (value: string) =>
  value.replace(/\+/g, '-').replace(/\//g, '_')

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

/**
 * 16-bit little-endian byte-swapped hex at both byte alignments (`hexdump`
 * default, `od -x`), keeping only complete swapped pairs so a neighbouring
 * byte at either edge does not stop a match.
 */
function byteSwappedHexNeedles(bytes: Uint8Array): string[] {
  const needles: string[] = []
  for (const offset of [0, 1]) {
    const pairCount = Math.floor((bytes.length - offset) / 2)
    if (pairCount * 4 < SWAPPED_HEX_MIN) continue
    let out = ''
    for (let i = 0; i < pairCount; i++) {
      const a = bytes[offset + i * 2]!
      const b = bytes[offset + i * 2 + 1]!
      out += b.toString(16).padStart(2, '0') + a.toString(16).padStart(2, '0')
    }
    needles.push(out)
  }
  return needles
}

/**
 * The exact spellings of a value that commands commonly print. Every spelling
 * is matched against the original text and overlapping spans are merged in
 * {@link redactWhole}; sorting longest-first also lets fragment checks try
 * longer spellings first.
 */
function spellings(value: string, bytes: Uint8Array, hex: string): string[] {
  const b64 = base64Bytes(bytes)
  const unpadded = b64.replace(/=+$/, '')
  const found = new Set<string>([
    value,
    encodeURIComponent(value),
    b64,
    unpadded,
    toBase64Url(unpadded),
    hex,
    hex.toUpperCase(),
  ])
  for (const core of alignedBase64Cores(bytes)) {
    found.add(core)
    found.add(toBase64Url(core))
  }
  return [...found]
    .filter((spelling) => spelling.length >= SPONSORED_CREDENTIAL_VALUE_MIN)
    .sort((a, b) => b.length - a.length)
}

/** Leading dump address column (`od`, `hexdump`, `xxd`, PowerShell `Format-Hex`). */
const DUMP_LINE_OFFSET = /^[ \t]*[0-9A-Fa-f]{6,16}(?::[ \t]+|[ \t]+)/
/** Shortest 16-bit byte-swapped hex needle (6 complete bytes = 48 bits). */
const SWAPPED_HEX_MIN = 12
/** Max 1-byte columns on one offset-prefixed hex dump row (`hexdump -C`, `Format-Hex`, `od -tx1`). */
const HEX_BYTES_PER_OFFSET_ROW = 16

function isAsciiHex(word: string): boolean {
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i)
    const isDigit = code >= 48 && code <= 57
    const isUpper = code >= 65 && code <= 70
    const isLower = code >= 97 && code <= 102
    if (!isDigit && !isUpper && !isLower) return false
  }
  return word.length > 0
}

function asciiHexLower(word: string): string {
  return word.replace(/[A-F]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 32),
  )
}

type PreparedSecret = {
  placeholder: string
  value: string
  spellings: string[]
  /** Lowercase hex and 16-bit byte-swapped hex for {@link buildHexProjection}. */
  hexNeedles: string[]
}

function prepare(
  secrets: readonly SponsoredRedactableSecret[],
): PreparedSecret[] {
  return secrets.map((secret) => {
    const bytes = new TextEncoder().encode(secret.value)
    const hex = bytesToHex(bytes)
    return {
      placeholder: sponsoredCredentialPlaceholder(secret.name),
      value: secret.value,
      spellings: spellings(secret.value, bytes, hex),
      hexNeedles: [...new Set([hex, ...byteSwappedHexNeedles(bytes)])],
    }
  })
}

type Projection = {
  projected: string
  startMap: Int32Array
  endMap: Int32Array
}

/**
 * Strips line-start dump offsets and whitespace only, preserving all literal
 * punctuation (`|`, `[`, `]`, `'`, `"`, `,`, `\`). Catches `od -c`,
 * `fold -w1`, and `sed 's/./& /g'` without altering ordinary punctuation or
 * matching across ISO timestamps or JSON keys.
 */
function buildWhitespaceProjection(text: string): Projection {
  const chars: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let lineStart = 0
  while (lineStart <= text.length) {
    const nl = text.indexOf('\n', lineStart)
    const rawEnd = nl === -1 ? text.length : nl
    const lineEnd =
      rawEnd > lineStart && text[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd
    const line = text.slice(lineStart, lineEnd)
    const offsetMatch = DUMP_LINE_OFFSET.exec(line)
    let cursor = offsetMatch ? offsetMatch[0].length : 0
    for (; cursor < line.length; cursor++) {
      const ch = line[cursor]!
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue
      chars.push(ch)
      starts.push(lineStart + cursor)
      ends.push(lineStart + cursor + 1)
    }
    if (nl === -1) break
    lineStart = nl + 1
  }
  return {
    projected: chars.join(''),
    startMap: Int32Array.from(starts),
    endMap: Int32Array.from(ends),
  }
}

/**
 * Extracts quoted single-character list entries (`'a', 'b'` or `"a", "\\"`)
 * so Python `list(key)`, JS `[...key]`, and `jq 'split("")'` match verbatim
 * (including punctuation, escaped backslashes/quotes, and supplementary
 * Unicode characters) without affecting ordinary strings or JSON object keys.
 */
function buildCharListProjection(text: string): Projection | null {
  if (!text.includes("'") && !text.includes('"')) return null
  const chars: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let i = 0
  let inList = false
  let sawEntry = false
  while (i < text.length) {
    const ch = text[i]!
    if (ch === "'" || ch === '"') {
      const start = i
      let decoded: string | null = null
      let end = -1
      if (i + 1 < text.length && text[i + 1] !== '\\') {
        const cp = text.codePointAt(i + 1)!
        const unitLen = cp > 0xffff ? 2 : 1
        if (i + 1 + unitLen < text.length && text[i + 1 + unitLen] === ch) {
          decoded = text.slice(i + 1, i + 1 + unitLen)
          end = i + 2 + unitLen
        }
      } else if (
        i + 3 < text.length &&
        text[i + 1] === '\\' &&
        text[i + 3] === ch &&
        (text[i + 2] === '\\' ||
          text[i + 2] === "'" ||
          text[i + 2] === '"' ||
          text[i + 2] === '/')
      ) {
        decoded = text[i + 2]!
        end = i + 4
      }
      if (decoded !== null) {
        for (let k = 0; k < decoded.length; k++) {
          chars.push(decoded[k]!)
          starts.push(start)
          ends.push(end)
        }
        inList = true
        sawEntry = true
        i = end
        continue
      }
    }
    if (
      (inList || chars.length === 0) &&
      (ch === ',' ||
        ch === ' ' ||
        ch === '\t' ||
        ch === '\r' ||
        ch === '\n' ||
        ch === '[' ||
        ch === ']')
    ) {
      i++
      continue
    }
    if (chars[chars.length - 1] !== '\0') {
      chars.push('\0')
      starts.push(-1)
      ends.push(-1)
    }
    inList = false
    i++
  }
  if (!sawEntry) return null
  return {
    projected: chars.join(''),
    startMap: Int32Array.from(starts),
    endMap: Int32Array.from(ends),
  }
}

/**
 * Extracts only the hex data columns from hex-dump lines (`hexdump -C`,
 * `hexdump`, `xxd`, `xxd -u`, `xxd -p`, `xxd -i`, `od -tx1`, `od -An -tx1`,
 * `od -x`, PowerShell `Format-Hex`), lowercasing ASCII `A-F` and dropping
 * offsets and trailing ASCII columns so multi-row two-column dumps stay
 * contiguous. Each offset-prefixed row maps its `endMap` to `lineEnd` so
 * matching hex clears the row's ASCII column in O(1) without rescanning.
 */
function buildHexProjection(text: string): Projection {
  const chars: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let lineStart = 0
  let sawBlankLine = false
  while (lineStart <= text.length) {
    const nl = text.indexOf('\n', lineStart)
    const rawEnd = nl === -1 ? text.length : nl
    const lineEnd =
      rawEnd > lineStart && text[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd
    const line = text.slice(lineStart, lineEnd)
    const offsetMatch = DUMP_LINE_OFFSET.exec(line)
    const hasOffset = offsetMatch !== null
    const hasColonOffset = hasOffset && offsetMatch[0].includes(':')
    let cursor = hasOffset ? offsetMatch[0].length : 0

    const lineChars: string[] = []
    const lineStarts: number[] = []
    const lineEnds: number[] = []
    let tokensOnLine = 0
    let firstHexLen = 0
    let byteGap = 1
    let lineValid = true

    while (cursor < line.length) {
      const wsStart = cursor
      while (
        cursor < line.length &&
        (line[cursor] === ' ' || line[cursor] === '\t')
      ) {
        cursor++
      }
      if (cursor >= line.length) break
      const gap = cursor - wsStart
      const wordStart = cursor
      while (
        cursor < line.length &&
        line[cursor] !== ' ' &&
        line[cursor] !== '\t'
      ) {
        cursor++
      }
      const word = line.slice(wordStart, cursor)

      // BSD `od -tx1` separates every 1-byte column with 2 spaces; detect that
      // spacing on the second byte (a 1-byte Format-Hex row has a 1-char ASCII
      // column, so `word.length === 2` cannot match it).
      if (
        hasOffset &&
        !hasColonOffset &&
        firstHexLen === 2 &&
        tokensOnLine === 1 &&
        gap === 2 &&
        word.length === 2 &&
        isAsciiHex(word)
      ) {
        byteGap = 2
      }

      if (tokensOnLine > 0 && hasOffset && gap >= 2) {
        if (hasColonOffset) break
        if (
          firstHexLen === 2 &&
          !(
            (byteGap === 2 || tokensOnLine === 8) &&
            gap === 2 &&
            word.length === 2 &&
            isAsciiHex(word)
          )
        ) {
          break
        }
      }

      if (
        (word.length === 4 || (word.length === 5 && word[4] === ',')) &&
        word[0] === '0' &&
        (word[1] === 'x' || word[1] === 'X') &&
        isAsciiHex(word.slice(2, 4))
      ) {
        const lower = asciiHexLower(word.slice(2, 4))
        lineChars.push(lower[0]!, lower[1]!)
        lineStarts.push(lineStart + wordStart + 2, lineStart + wordStart + 3)
        lineEnds.push(
          hasOffset ? lineEnd : lineStart + wordStart + 3,
          hasOffset ? lineEnd : lineStart + wordStart + 4,
        )
        tokensOnLine++
        continue
      }

      if (word.length >= 2 && word.length % 2 === 0 && isAsciiHex(word)) {
        if (
          hasOffset &&
          tokensOnLine > 0 &&
          (word.length > firstHexLen ||
            (gap >= 2 && word.length !== firstHexLen) ||
            (!hasColonOffset &&
              firstHexLen === 2 &&
              tokensOnLine >= HEX_BYTES_PER_OFFSET_ROW))
        ) {
          break
        }
        if (tokensOnLine === 0) firstHexLen = word.length
        const lower = asciiHexLower(word)
        for (let i = 0; i < lower.length; i++) {
          lineChars.push(lower[i]!)
          lineStarts.push(lineStart + wordStart + i)
          lineEnds.push(hasOffset ? lineEnd : lineStart + wordStart + i + 1)
        }
        tokensOnLine++
        continue
      }

      if (tokensOnLine > 0 && hasOffset) break
      lineValid = false
      break
    }

    if (lineValid && lineChars.length > 0) {
      if (sawBlankLine && chars.length > 0 && chars[chars.length - 1] !== '\0') {
        chars.push('\0')
        starts.push(-1)
        ends.push(-1)
      }
      sawBlankLine = false
      for (let i = 0; i < lineChars.length; i++) {
        chars.push(lineChars[i]!)
        starts.push(lineStarts[i]!)
        ends.push(lineEnds[i]!)
      }
    } else if (line.trim().length === 0) {
      sawBlankLine = true
    } else if (chars[chars.length - 1] !== '\0') {
      sawBlankLine = false
      chars.push('\0')
      starts.push(-1)
      ends.push(-1)
    }

    if (nl === -1) break
    lineStart = nl + 1
  }
  return {
    projected: chars.join(''),
    startMap: Int32Array.from(starts),
    endMap: Int32Array.from(ends),
  }
}

type RedactionSpan = {
  start: number
  end: number
  placeholder: string
}

function collectExactSpans(
  text: string,
  needle: string,
  placeholder: string,
  out: RedactionSpan[],
): void {
  if (!needle) return
  let at = text.indexOf(needle)
  while (at !== -1) {
    out.push({ start: at, end: at + needle.length, placeholder })
    at = text.indexOf(needle, at + needle.length)
  }
}

function collectProjectedSpans(
  projection: Projection,
  needle: string,
  placeholder: string,
  out: RedactionSpan[],
): void {
  if (!needle) return
  let at = projection.projected.indexOf(needle)
  while (at !== -1) {
    out.push({
      start: projection.startMap[at]!,
      end: projection.endMap[at + needle.length - 1]!,
      placeholder,
    })
    at = projection.projected.indexOf(needle, at + needle.length)
  }
}

function collectProjectedEdgeSpans(
  projection: Projection,
  needles: readonly string[],
  placeholder: string,
  trailingMin: number,
  leadingMin: number,
  out: RedactionSpan[],
): void {
  const projected = projection.projected
  if (projected.length === 0) return

  let bestTrail = 0
  for (const needle of needles) {
    const top = Math.min(needle.length - 1, projected.length)
    for (let length = top; length >= trailingMin; length--) {
      if (length <= bestTrail) break
      if (endsWithPrefix(projected, needle, length)) {
        bestTrail = length
        break
      }
    }
  }
  if (bestTrail > 0) {
    const startIdx = projected.length - bestTrail
    out.push({
      start: projection.startMap[startIdx]!,
      end: projection.endMap[projected.length - 1]!,
      placeholder,
    })
  }

  let bestLead = 0
  for (const needle of needles) {
    const top = Math.min(needle.length - 1, projected.length)
    for (let length = top; length >= leadingMin; length--) {
      if (length <= bestLead) break
      if (startsWithSuffix(projected, needle, length)) {
        bestLead = length
        break
      }
    }
  }
  if (bestLead > 0) {
    out.push({
      start: projection.startMap[0]!,
      end: projection.endMap[bestLead - 1]!,
      placeholder,
    })
  }
}

function applySpans(text: string, spans: RedactionSpan[]): string {
  if (spans.length === 0) return text
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  let out = ''
  let kept = 0
  let i = 0
  while (i < spans.length) {
    let clusterStart = spans[i]!.start
    let clusterEnd = spans[i]!.end
    const placeholders = [spans[i]!.placeholder]
    i++
    while (i < spans.length && spans[i]!.start < clusterEnd) {
      if (spans[i]!.end > clusterEnd) clusterEnd = spans[i]!.end
      if (!placeholders.includes(spans[i]!.placeholder)) {
        placeholders.push(spans[i]!.placeholder)
      }
      i++
    }
    if (clusterStart < kept) clusterStart = kept
    out += text.slice(kept, clusterStart) + placeholders.join('')
    kept = Math.max(kept, clusterEnd)
  }
  return out + text.slice(kept)
}

function collectExactEdgeSpans(
  text: string,
  secrets: readonly PreparedSecret[],
  trailingMin: number,
  leadingMin: number,
  out: RedactionSpan[],
): void {
  const trimmedEnd = text.replace(/\s+$/, '')
  if (trimmedEnd.length >= trailingMin) {
    let best: { length: number; placeholder: string } | null = null
    for (const secret of secrets) {
      for (const spelling of secret.spellings) {
        const top = Math.min(spelling.length - 1, trimmedEnd.length)
        for (let length = top; length >= trailingMin; length--) {
          if (best && length <= best.length) break
          if (endsWithPrefix(trimmedEnd, spelling, length)) {
            best = { length, placeholder: secret.placeholder }
            break
          }
        }
      }
    }
    if (best) {
      out.push({
        start: trimmedEnd.length - best.length,
        end: trimmedEnd.length,
        placeholder: best.placeholder,
      })
    }
  }

  const trimmedStart = text.replace(/^\s+/, '')
  if (trimmedStart.length >= leadingMin) {
    const leadOffset = text.length - trimmedStart.length
    let best: { length: number; placeholder: string } | null = null
    for (const secret of secrets) {
      for (const spelling of secret.spellings) {
        const top = Math.min(spelling.length - 1, trimmedStart.length)
        for (let length = top; length >= leadingMin; length--) {
          if (best && length <= best.length) break
          if (startsWithSuffix(trimmedStart, spelling, length)) {
            best = { length, placeholder: secret.placeholder }
            break
          }
        }
      }
    }
    if (best) {
      out.push({
        start: leadOffset,
        end: leadOffset + best.length,
        placeholder: best.placeholder,
      })
    }
  }
}

/**
 * `text` with every declared secret's exact spellings, dump/character-list
 * forms, and cut-boundary exact/projected fragments replaced in one pass. All
 * spans are collected against the original `text` before merging so one
 * secret's match can never fragment another's exact spelling, break another's
 * edge fragment, or match a placeholder.
 */
function redactWhole(
  text: string,
  secrets: readonly PreparedSecret[],
  trailingMin: number,
  leadingMin: number,
): string {
  if (text.length < Math.min(trailingMin, leadingMin)) return text
  const spans: RedactionSpan[] = []
  if (text.length >= SPONSORED_CREDENTIAL_VALUE_MIN) {
    for (const secret of secrets) {
      for (const spelling of secret.spellings) {
        collectExactSpans(text, spelling, secret.placeholder, spans)
      }
    }
  }
  collectExactEdgeSpans(text, secrets, trailingMin, leadingMin, spans)
  const wsProjection = buildWhitespaceProjection(text)
  const listProjection = buildCharListProjection(text)
  const hexProjection = buildHexProjection(text)
  for (const secret of secrets) {
    if (wsProjection.projected.length >= SPONSORED_CREDENTIAL_VALUE_MIN) {
      collectProjectedSpans(wsProjection, secret.value, secret.placeholder, spans)
    }
    collectProjectedEdgeSpans(
      wsProjection,
      [secret.value],
      secret.placeholder,
      trailingMin,
      leadingMin,
      spans,
    )
    if (listProjection) {
      if (listProjection.projected.length >= SPONSORED_CREDENTIAL_VALUE_MIN) {
        collectProjectedSpans(
          listProjection,
          secret.value,
          secret.placeholder,
          spans,
        )
      }
      collectProjectedEdgeSpans(
        listProjection,
        [secret.value],
        secret.placeholder,
        trailingMin,
        leadingMin,
        spans,
      )
    }
    if (hexProjection.projected.length >= SWAPPED_HEX_MIN) {
      for (const hexNeedle of secret.hexNeedles) {
        collectProjectedSpans(
          hexProjection,
          hexNeedle,
          secret.placeholder,
          spans,
        )
      }
    }
    collectProjectedEdgeSpans(
      hexProjection,
      secret.hexNeedles,
      secret.placeholder,
      trailingMin * 2,
      leadingMin * 2,
      spans,
    )
  }
  return applySpans(text, spans)
}

function endsWithPrefix(body: string, spelling: string, length: number): boolean {
  const bodyOffset = body.length - length
  if (
    body.charCodeAt(body.length - 1) !== spelling.charCodeAt(length - 1) ||
    body.charCodeAt(bodyOffset) !== spelling.charCodeAt(0)
  ) {
    return false
  }
  for (let i = 1; i < length - 1; i++) {
    if (body.charCodeAt(bodyOffset + i) !== spelling.charCodeAt(i)) {
      return false
    }
  }
  return true
}

function startsWithSuffix(
  body: string,
  spelling: string,
  length: number,
): boolean {
  const spellOffset = spelling.length - length
  if (
    body.charCodeAt(0) !== spelling.charCodeAt(spellOffset) ||
    body.charCodeAt(length - 1) !== spelling.charCodeAt(spelling.length - 1)
  ) {
    return false
  }
  for (let i = 1; i < length - 1; i++) {
    if (body.charCodeAt(i) !== spelling.charCodeAt(spellOffset + i)) {
      return false
    }
  }
  return true
}

const CUT_MARKER_PATTERN = new RegExp(
  `(${SPONSORED_OUTPUT_CUT_MARKERS.map((marker) =>
    marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  ).join('|')})`,
)

function redactTextWithPrepared(
  text: string,
  prepared: readonly PreparedSecret[],
): string {
  if (prepared.length === 0 || text.length === 0) return text
  // Odd indexes are the markers themselves (the split pattern captures).
  const parts = text.split(CUT_MARKER_PATTERN)
  const last = parts.length - 1
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part
      const trailingMin = index < last ? FRAGMENT_MIN : EDGE_FRAGMENT_MIN
      const leadingMin = index > 0 ? FRAGMENT_MIN : EDGE_FRAGMENT_MIN
      return redactWhole(part, prepared, trailingMin, leadingMin)
    })
    .join('')
}

/**
 * `text` with every secret redacted, including the pieces of any spelling of
 * one that an output cut split in two.
 */
export function redactSponsoredCredentialText(
  text: string,
  secrets: readonly SponsoredRedactableSecret[],
): string {
  const usable = secrets.filter(
    (secret) => sponsoredCredentialValueProblem(secret.value) === null,
  )
  if (usable.length === 0 || text.length === 0) return text
  return redactTextWithPrepared(text, prepare(usable))
}

/** How deep {@link redactSponsoredCredentialDeep} walks before it gives up. */
const REDACT_MAX_DEPTH = 32

/**
 * What stands in for anything nested deeper than the walk reads. The walk
 * does not stop silently there: an unread subtree could hold the value.
 */
export const SPONSORED_CREDENTIAL_TOO_DEEP =
  '[redacted: nested too deeply to check]'

/**
 * Every string inside a tool result (arrays, plain objects, nested) redacted.
 * Object KEYS are redacted too: a JSON map keyed by an output line is still
 * output. An array or object nested deeper than the walk reads is replaced by
 * {@link SPONSORED_CREDENTIAL_TOO_DEEP} whole. Anything else that is not a
 * string, array or plain object is returned as it is.
 */
export function redactSponsoredCredentialDeep<T>(
  value: T,
  secrets: readonly SponsoredRedactableSecret[],
): T {
  const usable = secrets.filter(
    (secret) => sponsoredCredentialValueProblem(secret.value) === null,
  )
  if (usable.length === 0) return value
  const prepared = prepare(usable)
  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === 'string') return redactTextWithPrepared(node, prepared)
    if (node === null || typeof node !== 'object') return node
    if (depth > REDACT_MAX_DEPTH) return SPONSORED_CREDENTIAL_TOO_DEEP
    if (Array.isArray(node)) return node.map((item) => walk(item, depth + 1))
    const proto = Object.getPrototypeOf(node)
    if (proto !== Object.prototype && proto !== null) return node
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(node as Record<string, unknown>)) {
      out[redactTextWithPrepared(key, prepared)] = walk(item, depth + 1)
    }
    return out
  }
  return walk(value, 0) as T
}
