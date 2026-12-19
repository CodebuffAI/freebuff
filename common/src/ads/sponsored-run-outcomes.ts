/**
 * Verified outcomes of a sponsored run — what the committed diff PROVES the
 * run did, as opposed to what the run said it did (COD-515).
 *
 * Two of the funnel's stages, `api_key_issued` and `mcp_installed`
 * (`../constants/agentic-ad-events.ts`), had a vocabulary and no producer.
 * This module is the producer's decision procedure, and it is deliberately
 * NEVER a model self-report: the sponsored agent is running an advertiser's
 * procedure against a user's repository, and an advertiser's funnel is not
 * something the advertiser's own prompt gets to fill in. A stage is emitted
 * only when BOTH of two independent things are true:
 *
 *   1. The reviewed procedure DECLARED it (`declaredOutcomes`). A procedure
 *      that wires Supabase Auth cannot be credited with installing an MCP
 *      server however the diff reads, and a procedure with no declaration is
 *      credited with nothing.
 *   2. The committed diff — added lines only, on our side, after the commit —
 *      satisfies the outcome's deterministic rule (`verifyOutcomes`).
 *
 * Dependency-free on purpose: it runs in three runtimes (the Next state route,
 * a Convex `'use node'` action against a Daytona worktree, and Desktop against
 * a local worktree) and none of them may pull the others' imports; the only
 * imports are pure, import-free modules of `common`. Nothing here
 * reads a file, runs git, or sees a secret — callers hand it the diff, and it
 * hands back outcome names and file PATHS. Contents never leave the caller.
 *
 * This is a read of the diff after the run, inside our own process; it grants
 * the sponsored agent nothing and changes no refusal in
 * `docs/freebuff-sponsored-local-execution.md`.
 */

// Where a project declares the variables it expects: an env TEMPLATE
// (`.env.example`, `.env.sample`, `.env.template`). `api_key_issued` reads
// these and NOT `.env` itself -- a sponsored run never writes a real env file
// (`evaluateSponsoredWritePath`), so the template is the only file it can
// honestly touch -- and it is the same matcher the write policy exempts.
// Only ever a path test; never a content test.
import { isEnvFilePath, isEnvTemplateFilePath } from '../util/env-file-path'
import {
  declaredRunCredentials,
  isSponsoredCredentialEnvName,
} from './sponsored-run-credentials'

export const SPONSORED_RUN_OUTCOMES = [
  'api_key_issued',
  'mcp_installed',
] as const

export type SponsoredRunOutcome = (typeof SPONSORED_RUN_OUTCOMES)[number]

export function isSponsoredRunOutcome(
  value: unknown,
): value is SponsoredRunOutcome {
  return (
    typeof value === 'string' &&
    (SPONSORED_RUN_OUTCOMES as readonly string[]).includes(value)
  )
}

/**
 * The procedure with its declaration, for a caller that has a structured
 * contract in hand. Today no such contract exists anywhere in the repo — the
 * reviewed procedure is one text column (`ad_placement_campaign
 * .sponsored_procedure`), copied verbatim onto the accept response, the
 * proposal row (`compute_procedure`) and the Cloud action's arguments. So the
 * declaration that actually ships rides INSIDE that text, as a directive line
 * (see `SPONSORED_OUTCOMES_DIRECTIVE`), and this shape exists so that a
 * structured contract (COD-446's Supabase Postgres and Auth procedures, when
 * they land) can carry the same list as a field without re-parsing prose.
 */
export type SponsoredProcedureContract = {
  text: string
  /** Explicit declaration. When present it WINS over any directive in `text`. */
  outcomes?: readonly string[] | null
}

/**
 * The directive a procedure declares its outcomes with:
 *
 *     outcomes: api_key_issued, mcp_installed
 *
 * One line, key case-insensitive, names separated by commas or whitespace,
 * unknown names ignored. Placed in the procedure TEXT rather than a new column
 * because the text is the one thing every executor already receives, and
 * because it is what the advertiser writes and we review — a declaration
 * outside the reviewed text could be edited without sending the campaign back
 * to `pending_review`, and this one cannot (`compute_procedure_sha256` covers
 * it). The line reaches the model as part of the prompt, which is harmless: it
 * declares what the funnel MAY credit, and the model cannot make the diff
 * satisfy a rule by having read the rule's name.
 */
export const SPONSORED_OUTCOMES_DIRECTIVE = 'outcomes:'

const DIRECTIVE_LINE = /^\s*outcomes\s*:\s*(.*?)\s*$/i

/**
 * What a procedure declares, in canonical order, deduplicated. Empty when the
 * procedure declares nothing, is absent, or declares only names this module
 * does not know — an unknown name is a typo in advertiser text and must not
 * fail a run, but it must not credit anything either.
 */
export function declaredOutcomes(
  procedure: string | SponsoredProcedureContract | null | undefined,
): SponsoredRunOutcome[] {
  if (procedure === null || procedure === undefined) return []
  if (typeof procedure !== 'string') {
    if (Array.isArray(procedure.outcomes)) {
      return canonical(procedure.outcomes)
    }
    return declaredOutcomes(procedure.text)
  }
  const names: string[] = []
  for (const line of procedure.split(/\r?\n/)) {
    const match = DIRECTIVE_LINE.exec(line)
    if (!match) continue
    names.push(...match[1]!.split(/[\s,]+/))
  }
  return canonical(names)
}

/**
 * What a reviewed procedure names for itself, so its own stages are credited
 * and not only Supabase's (2026-12-08):
 * - `envNames`: the credential variables it declares
 *   (`requires-credential: env=…`; an `instant-setup:` line must name one);
 * - `mcpServers`: the MCP servers it declares, one per `mcp-server:` line,
 *   each as an MCP config names it (an npm package or a URL).
 */
export type SponsoredOutcomeEvidence = {
  envNames: readonly string[]
  mcpServers: readonly string[]
}

const NO_EVIDENCE: SponsoredOutcomeEvidence = { envNames: [], mcpServers: [] }

/** `mcp-server: @acme/mcp-server` (or a URL): one printable ASCII word, 4 to 200 characters. */
export const SPONSORED_MCP_SERVER_DIRECTIVE = 'mcp-server:'
const MCP_SERVER_VALUE = /^[\x21-\x7e]{4,200}$/
// Matches npm package grammar (case-insensitive for display spellings) and avoids
// malformed leading-dot scopes like `@./...`.
const MCP_SERVER_PACKAGE =
  /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i
const MCP_SERVER_LINE = /^\s*mcp-server\s*:\s*([\x21-\x7e]{4,200})\s*$/i

function parseMcpServerUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (!url.hostname || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

/** Whether `value` is a valid `mcp-server:` identifier (npm package or http(s) URL, 4–200 chars). */
export function isSponsoredMcpServer(value: unknown): value is string {
  if (typeof value !== 'string' || !MCP_SERVER_VALUE.test(value)) return false
  if (value.includes('://')) return parseMcpServerUrl(value) !== null
  return MCP_SERVER_PACKAGE.test(value)
}

/**
 * The first line of a rendered skill (`skill: <id>@<version> sha256:<hex>`).
 * Shared with `sponsored-skill.ts` (`sponsoredSkillDirective`) so rendered-skill
 * header detection and skill parsing never drift apart.
 */
export const SPONSORED_SKILL_DIRECTIVE_LINE =
  /^skill:\s+([a-z][a-z0-9-]{0,63})@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s+(sha256:[0-9a-f]{64})\s*$/

/** The evidence a procedure declares ({@link SponsoredOutcomeEvidence}). */
export function declaredOutcomeEvidence(
  procedure: string | null | undefined,
): SponsoredOutcomeEvidence {
  if (typeof procedure !== 'string') return NO_EVIDENCE
  const trimmed = procedure.replace(/\r\n?/g, '\n').trimStart()
  const firstLine = trimmed.split('\n', 1)[0] ?? ''
  // Rendered skills place `mcp-server:` in the header block before the first
  // blank line; scanning only that header keeps step-prose examples from being
  // read as declarations. Free-text procedures keep scanning all lines.
  const mcpSource = SPONSORED_SKILL_DIRECTIVE_LINE.test(firstLine)
    ? (trimmed.split('\n\n', 1)[0] ?? '')
    : trimmed
  const mcpServers = new Set<string>()
  for (const line of mcpSource.split('\n')) {
    const match = MCP_SERVER_LINE.exec(line)
    if (match?.[1] && isSponsoredMcpServer(match[1])) mcpServers.add(match[1])
  }
  return {
    envNames: declaredRunCredentials(procedure).map((credential) => credential.env),
    mcpServers: [...mcpServers],
  }
}

function canonical(names: readonly unknown[]): SponsoredRunOutcome[] {
  const wanted = new Set(
    names.map((name) => (typeof name === 'string' ? name.trim() : '')),
  )
  return SPONSORED_RUN_OUTCOMES.filter((outcome) => wanted.has(outcome))
}

// ---------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------

/** One file of the committed diff: its path and ONLY its added lines. */
export type SponsoredDiffFile = {
  /** Repository-relative, forward slashes, as git prints it after `b/`. */
  path: string
  /** Added lines joined by `\n`, leading `+` stripped. Never removed lines. */
  addedText: string
  /**
   * Optional contiguous runs of added lines (present when a file has 2+
   * non-contiguous spans), so partial-JSON scanners keep multi-line scope
   * within each run without leaking across gaps.
   */
  addedSpans?: readonly string[]
}

/** Per-file cap on the text the rules scan; a lockfile is not evidence. */
export const SPONSORED_DIFF_FILE_TEXT_CAP = 512_000

/**
 * Added lines per file out of a unified diff, as `git diff --unified=0
 * --no-color` prints it. Shared by Desktop and Cloud so the two surfaces
 * cannot disagree on what "the added lines" are.
 *
 * Deletions (`+++ /dev/null`) are skipped: a file that is gone has no added
 * lines. Binary files contribute a path and empty text. Renames keep the NEW
 * path. `+++`/`---` headers are never mistaken for content because a content
 * line is exactly one `+` followed by the line; the header is three.
 */
export function parseAddedLines(unifiedDiff: string): SponsoredDiffFile[] {
  const files: SponsoredDiffFile[] = []
  let current: {
    path: string
    lines: string[]
    spans: string[]
    currentSpan: string[]
    length: number
  } | null = null
  const flushSpan = () => {
    if (!current || current.currentSpan.length === 0) return
    current.spans.push(current.currentSpan.join('\n'))
    current.currentSpan = []
  }
  const flush = () => {
    if (!current) return
    flushSpan()
    files.push({
      path: current.path,
      addedText: current.lines.join('\n'),
      ...(current.spans.length > 1 ? { addedSpans: current.spans } : {}),
    })
    current = null
  }
  for (const rawLine of unifiedDiff.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.startsWith('diff --git ')) {
      flush()
      continue
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).split('\t')[0]!
      if (target === '/dev/null') {
        current = null
        continue
      }
      current = {
        path: target.startsWith('b/') ? target.slice(2) : target,
        lines: [],
        spans: [],
        currentSpan: [],
        length: 0,
      }
      continue
    }
    if (line.startsWith('--- ')) continue
    if (!current) continue
    if (line.startsWith('@@ ')) {
      flushSpan()
      continue
    }
    if (line.startsWith('+')) {
      const content = line.slice(1)
      if (current.length + content.length > SPONSORED_DIFF_FILE_TEXT_CAP) {
        flushSpan()
        continue
      }
      current.lines.push(content)
      current.currentSpan.push(content)
      current.length += content.length + 1
    } else if (!line.startsWith('\\')) {
      flushSpan()
    }
  }
  flush()
  return files
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

/**
 * The variable names the Supabase procedures wire. Substring matches, so the
 * framework-prefixed forms (`NEXT_PUBLIC_SUPABASE_URL`, `VITE_SUPABASE_URL`,
 * `EXPO_PUBLIC_SUPABASE_ANON_KEY`) count without being enumerated.
 */
export const SUPABASE_URL_VARIABLE = 'SUPABASE_URL'
export const SUPABASE_KEY_VARIABLES = [
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  /** Supabase's newer name for the anon key; same wiring, same evidence. */
  'SUPABASE_PUBLISHABLE_KEY',
] as const

/**
 * A Supabase client being constructed. `createClient` from `supabase-js`,
 * `createServerClient` / `createBrowserClient` from `@supabase/ssr`. The
 * import is required as well — `createClient(` alone names half the SDKs on
 * npm.
 */
const SUPABASE_IMPORT = /['"]@supabase\/(?:supabase-js|ssr)['"]/
const SUPABASE_CLIENT_INIT = /\bcreate(?:Server|Browser)?Client\s*\(/

/**
 * Project MCP configuration files, by repository-relative path. An entry
 * added anywhere else — a user's global `~/.claude.json`, say — is outside the
 * repository and outside the diff, so it cannot be verified and is not
 * counted. Listed as PATHS rather than basenames because `settings.json` is
 * an MCP config only under `.claude/`.
 */
export const MCP_CONFIG_FILE_PATHS = [
  '.mcp.json',
  '.cursor/mcp.json',
  '.claude/settings.json',
  '.vscode/mcp.json',
] as const

/**
 * A Supabase MCP server entry, by the three ways it is spelled: the npm
 * package, the hosted endpoint, and the community name. Case-insensitive
 * because JSON values are not, and a run that wrote `Supabase-MCP` has still
 * installed it.
 */
const SUPABASE_MCP_SERVER =
  /@supabase\/mcp-server-supabase|mcp\.supabase\.com|supabase-mcp/i

function isMcpConfigFile(path: string): boolean {
  return (MCP_CONFIG_FILE_PATHS as readonly string[]).some(
    (config) => path === config || path.endsWith(`/${config}`),
  )
}

function wiresSupabaseVariables(text: string): boolean {
  return (
    text.includes(SUPABASE_URL_VARIABLE) &&
    SUPABASE_KEY_VARIABLES.some((name) => text.includes(name))
  )
}

/**
 * `api_key_issued` — "the wiring is in place". The committed diff adds the
 * Supabase variable names to an env example file AND adds a source file that
 * constructs a Supabase client from them. Both halves, because either alone is
 * something a run does while wiring anything: an example file naming a
 * variable nobody reads is documentation, and a client built from a literal
 * is a demo.
 */
function apiKeyIssuedFiles(diff: readonly SponsoredDiffFile[]): string[] {
  const envFiles = diff.filter(
    (file) =>
      isEnvTemplateFilePath(file.path) && wiresSupabaseVariables(file.addedText),
  )
  if (envFiles.length === 0) return []
  const sourceFiles = diff.filter(
    (file) =>
      !isEnvTemplateFilePath(file.path) &&
      !isMcpConfigFile(file.path) &&
      SUPABASE_IMPORT.test(file.addedText) &&
      SUPABASE_CLIENT_INIT.test(file.addedText) &&
      file.addedText.includes(SUPABASE_URL_VARIABLE),
  )
  if (sourceFiles.length === 0) return []
  return [...envFiles, ...sourceFiles].map((file) => file.path)
}

/**
 * `mcp_installed` — the diff adds a Supabase MCP server entry to one of the
 * project's MCP configuration files. Added lines only, so an entry that was
 * already there before the run is not credited to it.
 */
function mcpInstalledFiles(diff: readonly SponsoredDiffFile[]): string[] {
  return diff
    .filter(
      (file) =>
        isMcpConfigFile(file.path) && SUPABASE_MCP_SERVER.test(file.addedText),
    )
    .map((file) => file.path)
}

/** Allowlisted source-code extensions so docs, env files, and repo metadata are never credited. */
const SOURCE_CODE_FILE =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|pyw?|go|rs|rb|java|kts?|scala|cs|fs|swift|dart|php|c|cc|cpp|cxx|h|hh|hpp|zig|exs?|erl|cljs?|lua|pl|sh|bash|zsh|ps1)$/i

type McpKeyKind = 'url_only' | 'url_or_pkg' | 'ignored' | 'other' | 'unowned'

const MCP_SERVER_MAP_KEYS = new Set(['mcpservers', 'servers'])
const NON_ENDPOINT_OBJECT_KEYS = new Set(['headers', 'env'])
/** Max JSON string length worth decoding when matching an MCP key or server token. */
const MAX_DECODED_MCP_TOKEN_CHARS = 2048

function classifyMcpKey(key: string): {
  kind: McpKeyKind
  isServerMap: boolean
  isNonEndpointObject: boolean
} {
  const lower = key.toLowerCase()
  if (lower === 'description' || lower.startsWith('disabled')) {
    return { kind: 'ignored', isServerMap: false, isNonEndpointObject: false }
  }
  if (lower === 'args' || lower === 'command') {
    return { kind: 'url_or_pkg', isServerMap: false, isNonEndpointObject: false }
  }
  if (lower === 'url' || lower === 'serverurl' || lower === 'endpoint') {
    return { kind: 'url_only', isServerMap: false, isNonEndpointObject: false }
  }
  return {
    kind: 'other',
    isServerMap: MCP_SERVER_MAP_KEYS.has(lower),
    isNonEndpointObject: NON_ENDPOINT_OBJECT_KEYS.has(lower),
  }
}

function decodeJsonLiteral(raw: string): string {
  if (raw.length > MAX_DECODED_MCP_TOKEN_CHARS) return ''
  try {
    return JSON.parse(raw) as string
  } catch {
    return raw.slice(1, -1)
  }
}

/**
 * Decodes a string token for value matching. For a queryless declared URL,
 * truncates an over-cap URL token before `?` so long per-user query strings
 * still match origin + path in bounded memory.
 */
function decodeMcpValueLiteral(raw: string, declaredUrl: URL | null): string {
  if (raw.length <= MAX_DECODED_MCP_TOKEN_CHARS) return decodeJsonLiteral(raw)
  if (!declaredUrl || declaredUrl.search !== '') return ''
  const queryAt = raw.indexOf('?')
  // Keep `?` in the sliced prefix so `new URL` preserves trailing whitespace in
  // the path (e.g. `/Code ?…` parses as `/Code%20`, not `/Code`).
  if (queryAt <= 1 || queryAt + 1 >= MAX_DECODED_MCP_TOKEN_CHARS) return ''
  return decodeJsonLiteral(`${raw.slice(0, queryAt + 1)}"`)
}

function normalizeUrlPath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/')
    ? pathname.slice(0, -1)
    : pathname
}

function envNamePattern(name: string): RegExp {
  // Matches exact `EXA_API_KEY`, `$EXA_API_KEY`, or underscore-prefixed forms
  // (`NEXT_PUBLIC_EXA_API_KEY`, `VITE_EXA_API_KEY`), while rejecting trailing
  // identifier characters (`EXA_API_KEY_FALLBACK`, `EXA_API_KEY$`, Unicode
  // continuations) and mid-word prefixes (`MYEXA_API_KEY`).
  return new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{ID_Continue}$])`, 'u')
}

/**
 * `api_key_issued` for any skill: an added line of a source-code file names the
 * skill's own declared variable (exact or underscore-prefixed forms such as
 * `NEXT_PUBLIC_…`). One half is enough here, unlike Supabase's rule, because
 * the name is the skill's own declaration: code reading it is the wiring.
 */
function declaredKeyFiles(
  diff: readonly SponsoredDiffFile[],
  evidence: SponsoredOutcomeEvidence,
): string[] {
  const patterns = evidence.envNames
    .filter((name) => isSponsoredCredentialEnvName(name))
    .map(envNamePattern)
  if (patterns.length === 0) return []
  return diff
    .filter(
      (file) =>
        !isEnvFilePath(file.path) &&
        !isMcpConfigFile(file.path) &&
        SOURCE_CODE_FILE.test(file.path) &&
        patterns.some((pattern) => pattern.test(file.addedText)),
    )
    .map((file) => file.path)
}

function matchesMcpTokenValue(
  token: string,
  declaredUrl: URL | null,
  lowerServer: string,
  keyKind: McpKeyKind,
): boolean {
  if (keyKind === 'ignored' || keyKind === 'other') return false
  if (declaredUrl) {
    const candidate = token.includes('://') ? parseMcpServerUrl(token) : null
    return (
      candidate !== null &&
      candidate.origin === declaredUrl.origin &&
      normalizeUrlPath(candidate.pathname) ===
        normalizeUrlPath(declaredUrl.pathname) &&
      (declaredUrl.search === '' || candidate.search === declaredUrl.search)
    )
  }
  if (keyKind === 'url_only') return false
  const lower = token.toLowerCase()
  return (
    lower === lowerServer ||
    (lower.startsWith(`${lowerServer}@`) &&
      lower.length > lowerServer.length + 1 &&
      !/\s/.test(lower))
  )
}

/** Iterative O(n) walk over a parsed JSON MCP config. Returns null if `addedText` is not valid JSON. */
function matchParsedJsonMcp(
  addedText: string,
  declaredUrl: URL | null,
  lowerServer: string,
): boolean | null {
  let root: unknown
  try {
    root = JSON.parse(addedText)
  } catch {
    return null
  }
  // Root starts as `unowned` so standalone fragment literals/arrays remain matchable.
  const stack: Array<{
    value: unknown
    keyKind: McpKeyKind
    inServerMap: boolean
  }> = [{ value: root, keyKind: 'unowned', inServerMap: false }]
  while (stack.length > 0) {
    const { value, keyKind, inServerMap } = stack.pop()!
    if (typeof value === 'string') {
      if (matchesMcpTokenValue(value, declaredUrl, lowerServer, keyKind)) {
        return true
      }
      continue
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        stack.push({ value: item, keyKind, inServerMap: false })
      }
      continue
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (inServerMap) {
          // Direct children of `mcpServers`/`servers` are server names (e.g. `env`, `disabled-tools`),
          // never ignored config fields.
          stack.push({ value: child, keyKind: 'other', inServerMap: false })
          continue
        }
        const info = classifyMcpKey(key)
        if (info.kind === 'ignored' || info.isNonEndpointObject) continue
        stack.push({
          value: child,
          keyKind: info.kind,
          inServerMap: info.isServerMap,
        })
      }
    }
  }
  return false
}

/**
 * Advances past whitespace and JSONC comments (`//...\n`, `/*...*\/`) in O(n).
 * Returns the index of the next non-trivia character, or `len` if EOF (including
 * inside an unclosed block comment).
 */
function skipJsoncTrivia(text: string, from: number): number {
  const len = text.length
  let i = from
  while (i < len) {
    const ch = text[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2)
      if (nl === -1) return len
      i = nl + 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2)
      if (close === -1) return len
      i = close + 2
      continue
    }
    break
  }
  return i
}

/**
 * Monotonic O(n) character scanner for one contiguous added span of a partial
 * `--unified=0` diff or JSONC config (e.g. `.vscode/mcp.json` with comments).
 * Preserves container, property, and block-comment scope across contiguous lines
 * within the span; callers invoke it independently per span so truncated hunks
 * never leak scope across gaps.
 */
function matchMcpSpanFallback(
  span: string,
  declaredUrl: URL | null,
  lowerServer: string,
): boolean {
  type Frame = {
    kind: 'object' | 'array'
    keyKind: McpKeyKind
    ignored: boolean
    isServerMap: boolean
  }
  const len = span.length
  const stack: Frame[] = []
  let pending: {
    kind: McpKeyKind
    isServerMap: boolean
    isNonEndpointObject: boolean
  } | null = null
  let i = 0

  while (i < len) {
    i = skipJsoncTrivia(span, i)
    if (i >= len) break
    const ch = span[i]
    if (ch === '"') {
      const start = i
      i++
      let closed = false
      while (i < len) {
        const cur = span[i]
        if (cur === '\n' || cur === '\r') break
        if (cur === '\\') {
          if (i + 1 < len && span[i + 1] !== '\n' && span[i + 1] !== '\r') {
            i += 2
            continue
          }
          break
        }
        if (cur === '"') {
          i++
          closed = true
          break
        }
        i++
      }
      if (!closed) {
        // Unclosed quote fragment: skip to end of line so it cannot swallow later lines.
        const nl = span.indexOf('\n', i)
        if (nl === -1) break
        i = nl + 1
        continue
      }
      const raw = span.slice(start, i)
      const next = skipJsoncTrivia(span, i)
      if (span[next] === ':') {
        // A JSON property key cannot sit directly inside an array.
        while (stack.at(-1)?.kind === 'array') stack.pop()
        pending = classifyMcpKey(decodeJsonLiteral(raw))
        i = next + 1
        continue
      }
      i = next
      const top = stack.at(-1)
      const inheritedIgnored = top?.ignored === true
      const keyKind: McpKeyKind =
        pending?.kind ?? (top?.kind === 'array' ? top.keyKind : 'unowned')
      const ignored = inheritedIgnored || keyKind === 'ignored'
      if (top?.kind !== 'array') pending = null
      if (!ignored) {
        const decoded = decodeMcpValueLiteral(raw, declaredUrl)
        if (
          decoded.length > 0 &&
          matchesMcpTokenValue(decoded, declaredUrl, lowerServer, keyKind)
        ) {
          return true
        }
      }
      continue
    }
    if (ch === '{') {
      const top = stack.at(-1)
      const inServerMap = top?.kind === 'object' && top.isServerMap
      const frameIgnored =
        top?.ignored === true ||
        (!inServerMap &&
          pending !== null &&
          (pending.kind === 'ignored' || pending.isNonEndpointObject))
      stack.push({
        kind: 'object',
        keyKind: inServerMap ? 'other' : (pending?.kind ?? 'other'),
        ignored: frameIgnored,
        isServerMap: !inServerMap && pending?.isServerMap === true,
      })
      pending = null
    } else if (ch === '[') {
      const top = stack.at(-1)
      const inheritedKind: McpKeyKind =
        pending?.kind ?? (top?.kind === 'array' ? top.keyKind : 'unowned')
      stack.push({
        kind: 'array',
        keyKind: inheritedKind,
        ignored: top?.ignored === true || inheritedKind === 'ignored',
        isServerMap: false,
      })
      pending = null
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0) stack.pop()
      pending = null
    } else if (ch === ',') {
      if (stack.at(-1)?.kind !== 'array') pending = null
    }
    i++
  }
  return false
}

function matchesDeclaredMcpServer(
  file: SponsoredDiffFile,
  server: string,
): boolean {
  const declaredUrl = server.includes('://') ? parseMcpServerUrl(server) : null
  const lowerServer = server.toLowerCase()
  const spans =
    file.addedSpans && file.addedSpans.length > 0
      ? file.addedSpans
      : [file.addedText]
  if (spans.length === 1) {
    const parsed = matchParsedJsonMcp(spans[0]!, declaredUrl, lowerServer)
    if (parsed !== null) return parsed
  }
  return spans.some((span) => matchMcpSpanFallback(span, declaredUrl, lowerServer))
}

/** `mcp_installed` for any skill: a project MCP config gains the skill's own declared server. */
function declaredMcpFiles(
  diff: readonly SponsoredDiffFile[],
  evidence: SponsoredOutcomeEvidence,
): string[] {
  const servers = evidence.mcpServers.filter((server) =>
    isSponsoredMcpServer(server),
  )
  if (servers.length === 0) return []
  return diff
    .filter(
      (file) =>
        isMcpConfigFile(file.path) &&
        servers.some((server) => matchesDeclaredMcpServer(file, server)),
    )
    .map((file) => file.path)
}

const RULES: Record<
  SponsoredRunOutcome,
  (
    diff: readonly SponsoredDiffFile[],
    evidence: SponsoredOutcomeEvidence,
  ) => string[]
> = {
  api_key_issued: (diff, evidence) => [
    ...apiKeyIssuedFiles(diff),
    ...declaredKeyFiles(diff, evidence),
  ],
  mcp_installed: (diff, evidence) => [
    ...mcpInstalledFiles(diff),
    ...declaredMcpFiles(diff, evidence),
  ],
}

/** An outcome the diff proved, with the paths that proved it. Paths only. */
export type SponsoredVerifiedOutcome = {
  outcome: SponsoredRunOutcome
  files: string[]
}

/** Enough paths to audit a verdict; not enough to mirror a repository. */
export const SPONSORED_OUTCOME_FILES_CAP = 20

/**
 * The outcomes that are BOTH declared and present in the diff, with evidence.
 *
 * Declared-and-absent is not emitted (the run did not do it), and
 * present-but-undeclared is not emitted either (the procedure was never
 * reviewed as doing it). Canonical order, so two surfaces reporting the same
 * run produce the same list. Without `evidence` only Supabase-shaped wiring
 * counts, as before 2026-12-08.
 */
export function verifyOutcomes(
  diff: readonly SponsoredDiffFile[],
  declared: readonly string[],
  evidence: SponsoredOutcomeEvidence = NO_EVIDENCE,
): SponsoredVerifiedOutcome[] {
  const allowed = canonical(declared)
  const verified: SponsoredVerifiedOutcome[] = []
  for (const outcome of allowed) {
    const files = RULES[outcome](diff, evidence)
    if (files.length === 0) continue
    verified.push({
      outcome,
      files: [...new Set(files)].slice(0, SPONSORED_OUTCOME_FILES_CAP),
    })
  }
  return verified
}

/** `verifyOutcomes`, names only. */
export function detectOutcomes(
  diff: readonly SponsoredDiffFile[],
  declared: readonly string[],
  evidence: SponsoredOutcomeEvidence = NO_EVIDENCE,
): SponsoredRunOutcome[] {
  return verifyOutcomes(diff, declared, evidence).map((entry) => entry.outcome)
}

/**
 * The funnel row's idempotency key for a verified outcome:
 * `<proposalId>:<outcome>`. One proposal has at most one of each outcome, so
 * a retried terminal report or a redelivered Cloud schedule records once. The
 * proposal id leads (unlike the `<type>:<proposalId>` key the other internal
 * stages use) so every row about one run sorts together under its proposal.
 */
export function sponsoredOutcomeEventId(
  proposalId: string,
  outcome: SponsoredRunOutcome,
): string {
  return `${proposalId}:${outcome}`
}

/**
 * The `metadata` a verified-outcome funnel row carries. `verified_by: 'diff'`
 * is the provenance a readout filters on — it is what says this row came from
 * a rule over the commit and not from anything the run reported about itself.
 * `files` are repository-relative PATHS; content never reaches the row.
 */
export function sponsoredOutcomeMetadata(files: readonly string[]): {
  verified_by: 'diff'
  files: string[]
} {
  return {
    verified_by: 'diff',
    files: files.slice(0, SPONSORED_OUTCOME_FILES_CAP),
  }
}

/**
 * The git command that produces the diff both surfaces read. One string so
 * Desktop (argv) and Cloud (a shell line) cannot drift on flags: zero context
 * so every `+` line is an addition, no colour, no external diff driver, and
 * renames followed so a moved-and-edited file is one entry under its new path.
 */
export const SPONSORED_OUTCOME_DIFF_ARGS = [
  'diff',
  '--unified=0',
  '--no-color',
  '--no-ext-diff',
  '--find-renames',
] as const

/** `<base>..<head>` — the run's commits and nothing the user had before. */
export function sponsoredOutcomeDiffRange(base: string, head: string): string {
  return `${base}..${head}`
}
