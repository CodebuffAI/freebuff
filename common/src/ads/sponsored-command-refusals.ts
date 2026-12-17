/**
 * Shell commands a sponsored run may not use, whatever the procedure says
 * (COD-665, interim).
 *
 * Command classes refused in every sponsored run:
 *
 * - `database`: dropping, resetting, wiping, rolling back or force-seeding a
 *   database, which may be one the user's main checkout (or production) uses;
 * - `container`: building, starting, stopping, removing or pushing containers
 *   and images, which may be the user's running services;
 * - `native_build`: running native mobile build, package-sync or device tools,
 *   which run the project's build scripts (unsandboxed on Windows) and can
 *   hang the run; the agent edits the files and the developer's next build
 *   runs them.
 *
 * The same walk also answers three more kinds:
 *
 * - `git`: a git subcommand that moves history or configuration, judged only
 *   when the caller asks for it (`sponsoredRefusedGitSubcommand`, in-place
 *   runs);
 * - `install`: a package-manager dependency install, judged only through
 *   `sponsoredInstallInvocation` (`commandInstallsDependencies`);
 * - `unverifiable`: a command line the walk could not finish reading —
 *   wrappers nested deeper than it follows, or a PowerShell `-File` /
 *   undecodable `-EncodedCommand`. It FAILS CLOSED: what the walk did not read
 *   is what it cannot vouch for.
 *
 * These are sentences the MODEL reads, answered before the command reaches a
 * shell.
 */

export type SponsoredCommandRefusalKind =
  | 'database'
  | 'container'
  | 'native_build'
  | 'git'
  | 'unverifiable'

export type SponsoredRefusedCommand = {
  kind: SponsoredCommandRefusalKind
  /** The invocation named in the refusal, e.g. `docker compose up`. */
  invocation: string
}

/**
 * `quoted` is true when any part of the word was quoted; `literal` when every
 * quoted part was single-quoted, so `$(…)` and backticks inside it are text;
 * `startsQuoted` when the word began with a quote (so `FOO="a b"` is an
 * assignment, while `"FOO=bar"` is not).
 */
type Token = {
  text: string
  quoted: boolean
  literal: boolean
  startsQuoted: boolean
}

/** How many wrappers deep the walk reads before it refuses the line. */
const MAX_DEPTH = 6

/** Which refusal classes the walk checks on a given pass. */
type Judge = {
  /** Whether to check database, container, native build, task-runner and SQL classes. */
  commandClasses: boolean
  /** Git subcommands to refuse; null when git is not being judged. */
  git: ReadonlySet<string> | null
  /** Whether to check package-manager dependency installs. */
  install: boolean
}

type WalkMatch =
  | SponsoredRefusedCommand
  | { kind: 'install'; invocation: string }

const COMMAND_CLASSES_ONLY: Judge = {
  commandClasses: true,
  git: null,
  install: false,
}

const INSTALL_ONLY: Judge = {
  commandClasses: false,
  git: null,
  install: true,
}

const TOO_DEEP: SponsoredRefusedCommand = {
  kind: 'unverifiable',
  invocation: `a command line with wrappers nested more than ${MAX_DEPTH} deep`,
}

// ------------------------------------------------------------------- lexing

/**
 * Split a command line into simple commands, respecting quotes.
 *
 * `;`, `&`, `|`, parentheses, braces, backticks, `$(` and newlines end a
 * command outside quotes; `&` inside a redirection (`2>&1`, `&>`) does not.
 */
function lexCommandLine(command: string): Token[][] {
  const segments: Token[][] = []
  let current: Token[] = []
  let text = ''
  let quoted = false
  let expands = false
  let startsQuoted = false
  let digitsOnly = true
  let inToken = false
  // A substitution where the command word belongs (`$(echo docker) …`,
  // `` `echo docker` … ``) splits into the inner line and the rest of the
  // line, and neither half is the command that runs. The marker segment
  // appended at the end lets the walk refuse the composed line while a
  // refused inner line still reports its own kind first.
  let headSubstitution = false
  const atCommandWord = () =>
    current.every(
      (token) =>
        !token.quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token.text),
    ) &&
    (!inToken || !text.includes('='))
  const endToken = () => {
    if (inToken)
      current.push({
        text,
        quoted,
        literal: quoted && !expands,
        startsQuoted,
      })
    text = ''
    quoted = false
    expands = false
    startsQuoted = false
    digitsOnly = true
    inToken = false
  }
  const endSegment = () => {
    endToken()
    if (current.length > 0) segments.push(current)
    current = []
  }
  for (let index = 0; index < command.length; index++) {
    const ch = command[index]!
    if (ch === '"' || ch === "'") {
      const close = command.indexOf(ch, index + 1)
      if (!inToken) startsQuoted = true
      text += command.slice(index + 1, close < 0 ? command.length : close)
      quoted = true
      digitsOnly = false
      if (ch === '"') expands = true
      inToken = true
      index = close < 0 ? command.length : close
      continue
    }
    if (ch === '\n' || ch === '\r') {
      endSegment()
      continue
    }
    if (/\s/.test(ch)) {
      endToken()
      continue
    }
    if (
      (ch === '&' &&
        (command[index - 1] === '>' || command[index - 1] === '<')) ||
      (ch === '|' && command[index - 1] === '>')
    ) {
      text += ch
      digitsOnly = false
      inToken = true
      continue
    }
    if (ch === '&' && command[index + 1] === '>') {
      if (inToken) endToken()
      text += ch
      digitsOnly = false
      inToken = true
      continue
    }
    if (
      (ch === '>' || ch === '<') &&
      inToken &&
      text.length > 0 &&
      !digitsOnly &&
      !text.endsWith('>') &&
      !text.endsWith('<') &&
      !text.endsWith('&')
    ) {
      endToken()
      text += ch
      digitsOnly = false
      inToken = true
      continue
    }
    if (ch === '`') {
      if (atCommandWord()) headSubstitution = true
      endSegment()
      continue
    }
    if (';&|(){}'.includes(ch)) {
      endSegment()
      continue
    }
    if (ch === '$' && command[index + 1] === '(') {
      if (atCommandWord()) headSubstitution = true
      endSegment()
      index++
      continue
    }
    const code = ch.charCodeAt(0)
    if (code < 48 || code > 57) digitsOnly = false
    text += ch
    inToken = true
  }
  endSegment()
  if (headSubstitution) {
    segments.push([{ text: '$(…)', quoted: false, literal: false }])
  }
  return segments
}

/**
 * `C:\Program Files\Docker\docker.exe` → `docker`; `bin/rails` → `rails`;
 * `prisma@5` → `prisma`.
 */
function commandName(token: string): string {
  const base = token.split(/[\\/]/).pop() ?? token
  return base
    .toLowerCase()
    .replace(/(.)@[^@]*$/, '$1')
    .replace(/\.(exe|cmd|bat|com|ps1)$/, '')
}

function isFlag(token: string): boolean {
  return token.startsWith('-')
}

function redirectStep(token: Token): 0 | 1 | 2 {
  if (!token.quoted && REDIRECT_OPERATOR.test(token.text)) return 2
  if (!token.startsQuoted && REDIRECT_ATTACHED.test(token.text)) return 1
  return 0
}

/**
 * The non-flag arguments, lowercased, with `--` dropped, and without the value
 * of any option in `valueOptions` (`prisma --schema x.prisma migrate reset`).
 */
function words(
  tokens: Token[],
  valueOptions: ReadonlySet<string> = NO_OPTIONS,
): string[] {
  const out: string[] = []
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    const step = redirectStep(token)
    if (step > 0) {
      index += step - 1
      continue
    }
    const text = token.text
    if (text === '--') continue
    if (isFlag(text)) {
      if (!text.includes('=') && valueOptions.has(text.toLowerCase())) index++
      continue
    }
    out.push(text.toLowerCase())
  }
  return out
}

const NO_OPTIONS: ReadonlySet<string> = new Set()

function flags(tokens: Token[]): string[] {
  return tokens
    .map((token) => token.text.toLowerCase())
    .filter((text) => isFlag(text))
}

// ---------------------------------------------------------------------- wsl

/** Windows Store distribution launchers; on Linux these can name other tools. */
const WSL_DISTRO_LAUNCHER =
  /^(ubuntu[\d.]*|debian|kali|opensuse[-\w.]*|sles[-\w.]*|oraclelinux[\w.]*|almalinux[\w.]*|fedoraremix|alpine)$/

/** WSL entry is allowed; inspect its command for the remaining refusals. */
function wslCommand(
  head: string,
  args: Token[],
  platform: string,
): Token[] | null {
  if (head === 'wsl') {
    let index = 0
    while (index < args.length) {
      const option = args[index]!.text
      if (option === '--' || option === '-e' || option === '--exec') {
        return args.slice(index + 1)
      }
      if (
        [
          '-d',
          '--distribution',
          '-u',
          '--user',
          '--cd',
          '--shell-type',
        ].includes(option)
      ) {
        index += 2
      } else if (option.startsWith('-')) {
        index++
      } else {
        break
      }
    }
    return args.slice(index)
  }
  if (platform === 'win32' && WSL_DISTRO_LAUNCHER.test(head)) {
    return args[0]?.text === 'run' ? args.slice(1) : []
  }
  return null
}

// ----------------------------------------------------------------- database

const SQL_CLIENTS: ReadonlySet<string> = new Set([
  'psql',
  'pgcli',
  'mysql',
  'mariadb',
  'mycli',
  'sqlite3',
  'sqlcmd',
  'cockroach',
  'mongo',
  'mongosh',
  'clickhouse-client',
  'turso',
  'wrangler',
])

const DESTRUCTIVE_SQL =
  /\b(?:drop\s+(?:database|schema|table|owned|column)\b|truncate\s+(?:table\s+)?[\w"`[]|dropdatabase\s*\()|\.drop\s*\(\s*\)|\.(?:deletemany|remove)\s*\(\s*\{\s*\}\s*\)/i

/**
 * `DELETE FROM users` with no `WHERE`: the table name followed by `;` or the
 * end of the text. See `linePassesDestructiveSql` for which texts are judged.
 */
const UNBOUNDED_DELETE = /\bdelete\s+from\s+[^\s;]+\s*(?:;|$)/i

/**
 * Commands that only SEARCH text. A line such as
 * `rg "drop table" migrations && psql -c "select 1"` mentions the SQL without
 * sending it, so their arguments are left out of the SQL judgement.
 */
const TEXT_SEARCH_COMMANDS: ReadonlySet<string> = new Set([
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'ack',
  'git',
  'findstr',
  'select-string',
  'sls',
])

type DatabaseRule = (args: Token[]) => string | null

const firstWordIs =
  (pattern: RegExp, valueOptions?: ReadonlySet<string>): DatabaseRule =>
  (args) => {
    const [first] = words(args, valueOptions)
    return first && pattern.test(first) ? first : null
  }

/** Options that take a separate value, so it is not read as the subcommand. */
const PRISMA_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--schema',
  '--config',
  '--name',
  '-n',
  '--url',
  '--file',
])
const DRIZZLE_VALUE_OPTIONS: ReadonlySet<string> = new Set(['--config'])
const ALEMBIC_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-c',
  '--config',
  '-n',
  '--name',
  '-x',
])
const SUPABASE_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--workdir',
  '--profile',
  '-o',
  '--output',
  '--project-ref',
  '--db-url',
  '--network-id',
  '--dns-resolver',
])

/** Django's `flush`, `reset_db` and `migrate <app> zero`. */
const djangoRule: DatabaseRule = (args) => {
  const list = words(args, new Set(['--settings', '--database']))
  const [first] = list
  if (first === 'flush' || first === 'reset_db') return first
  return first === 'migrate' && list.includes('zero') ? 'migrate … zero' : null
}

const anyWordIs =
  (pattern: RegExp): DatabaseRule =>
  (args) =>
    words(args).find((word) => pattern.test(word)) ?? null

const RAILS_DESTRUCTIVE =
  /^db:(drop|reset|purge|setup|truncate_all|rollback|schema:load|migrate:reset|migrate:redo|seed:replant)(:|$)/

const ARTISAN_DESTRUCTIVE = /^(migrate:(fresh|refresh|reset|rollback)|db:wipe)$/

/** Keyed by `commandName` of the executable, after runners are unwrapped. */
const DATABASE_RULES: ReadonlyMap<string, DatabaseRule> = new Map(
  Object.entries<DatabaseRule>({
    prisma: (args) => {
      const [first, second] = words(args, PRISMA_VALUE_OPTIONS)
      if (first === 'migrate' && second === 'reset') return 'migrate reset'
      const forced = flags(args).find((flag) =>
        /^--(force-reset|accept-data-loss)(=|$)/.test(flag),
      )
      return forced ? [first, second, forced].filter(Boolean).join(' ') : null
    },
    'drizzle-kit': firstWordIs(/^(push|drop)(:|$)/, DRIZZLE_VALUE_OPTIONS),
    dropdb: () => '',
    dropuser: () => '',
    mysqladmin: anyWordIs(/^drop$/),
    'redis-cli': anyWordIs(/^(flushall|flushdb)$/),
    knex: anyWordIs(/^migrate:(rollback|down)$/),
    sequelize: anyWordIs(/^db:(drop|migrate:undo(:all)?|seed:undo(:all)?)$/),
    'sequelize-cli': anyWordIs(
      /^db:(drop|migrate:undo(:all)?|seed:undo(:all)?)$/,
    ),
    rails: anyWordIs(RAILS_DESTRUCTIVE),
    rake: anyWordIs(RAILS_DESTRUCTIVE),
    artisan: (args) => {
      const [first] = words(args)
      if (!first) return null
      if (ARTISAN_DESTRUCTIVE.test(first)) return first
      const forced = flags(args).includes('--force')
      return forced && /^(migrate|db:seed)(:|$)/.test(first)
        ? `${first} --force`
        : null
    },
    'manage.py': djangoRule,
    'django-admin': djangoRule,
    alembic: firstWordIs(/^downgrade$/, ALEMBIC_VALUE_OPTIONS),
    mix: anyWordIs(/^ecto\.(drop|reset|rollback)$/),
    typeorm: anyWordIs(/^(schema:drop|schema:sync|migration:revert)$/),
    'typeorm-ts-node-commonjs': anyWordIs(
      /^(schema:drop|schema:sync|migration:revert)$/,
    ),
    'typeorm-ts-node-esm': anyWordIs(
      /^(schema:drop|schema:sync|migration:revert)$/,
    ),
    supabase: (args) => {
      const [first, second] = words(args, SUPABASE_VALUE_OPTIONS)
      return first === 'db' && second === 'reset' ? 'db reset' : null
    },
    flyway: anyWordIs(/^clean$/),
    liquibase: anyWordIs(/^(drop-all|dropall)$/),
    dotnet: (args) => {
      const [first, second, third, fourth] = words(args)
      if (first !== 'ef' || second !== 'database') return null
      if (third === 'drop') return 'ef database drop'
      // `update 0` reverts every migration.
      return third === 'update' && fourth === '0'
        ? 'ef database update 0'
        : null
    },
  }),
)

// `db` only as its own word or at an edge (`db:reset`, `dbreset`, `api-db`),
// so `feedback:reset` is not read as a database script.
const DB_SCRIPT_SUBJECT =
  /((^|[^a-z])db|db([^a-z]|$)|database|prisma|drizzle|schema|migrat|sql|postgres|mysql|mongo|redis|seed)/
const DB_SCRIPT_VERB =
  /(^|[:\-_])(reset|drop|fresh|wipe|nuke|purge|truncate|flush|push|rollback|down|undo|revert|clean|clear|destroy|recreate)([:\-_]|$)/

/**
 * A `package.json` script name that states a destructive database action
 * (`db:reset`, `db:push`, `prisma:reset`), or a seed forced past its guard.
 */
function refusedDatabaseScript(script: string, args: Token[]): boolean {
  const name = script.toLowerCase()
  if (!DB_SCRIPT_SUBJECT.test(name)) return false
  if (DB_SCRIPT_VERB.test(name)) return true
  const forcedFlags = flags(args)
  if (
    /seed/.test(name) &&
    forcedFlags.some((flag) => /^--force(=|$)/.test(flag))
  )
    return true
  return forcedFlags.some((flag) =>
    /^--(force-reset|accept-data-loss)(=|$)/.test(flag),
  )
}

const CONTAINER_SCRIPT_SUBJECT =
  /(^|[:\-_])(docker|compose|podman|container|containers)([:\-_]|$)/
const CONTAINER_SCRIPT_READ =
  /(^|[:\-_])(ps|logs|config|ls|images|version|status|lint)([:\-_]|$)/

/**
 * A script NAMED for a container action (`docker:up`, `compose:restart`,
 * `build:docker`), unless the name says it only reads (`docker:logs`). The
 * container class refuses everything but reads, and a script is the usual
 * way a repository spells `docker compose up`.
 */
function refusedContainerScript(script: string): boolean {
  const name = script.toLowerCase()
  return (
    CONTAINER_SCRIPT_SUBJECT.test(name) && !CONTAINER_SCRIPT_READ.test(name)
  )
}

// Only the conventional entry points (`android`, `ios`, `build:ios`,
// `expo:prebuild`, `pod-install`): `lint:android` or a bare `prebuild` (npm's
// pre-`build` hook) is usually not a native build.
const NATIVE_BUILD_SCRIPT =
  /^(((build|run)[:\-_])?(android|ios)|expo[:\-_]prebuild|pods?([:\-_]install)?)$/

/** The refusal for running the script or task `name`, or null. */
function refusedScript(
  runner: string,
  name: string,
  args: Token[],
): SponsoredRefusedCommand | null {
  if (refusedDatabaseScript(name, args)) {
    return { kind: 'database', invocation: `${runner} ${name}` }
  }
  if (refusedContainerScript(name)) {
    return { kind: 'container', invocation: `${runner} ${name}` }
  }
  // `npm run android` is `expo run:android` or `react-native run-android`.
  if (NATIVE_BUILD_SCRIPT.test(name.toLowerCase())) {
    return { kind: 'native_build', invocation: `${runner} ${name}` }
  }
  return null
}

// ---------------------------------------------------------------- container

const CONTAINER_ENGINES: ReadonlySet<string> = new Set([
  'docker',
  'podman',
  'nerdctl',
])
const COMPOSE_COMMANDS: ReadonlySet<string> = new Set([
  'docker-compose',
  'podman-compose',
])
const NATIVE_BUILD_TOOLS: ReadonlySet<string> = new Set([
  'gradle',
  'gradlew',
  'flutter',
  'dart',
  'pod',
  'xcodebuild',
  'swift',
  'carthage',
  'install-expo-modules',
  'pod-install',
])

/** Top-level engine subcommands that only read. Everything else is refused. */
const ENGINE_READ_ONLY: ReadonlySet<string> = new Set([
  'ps',
  'images',
  'logs',
  'inspect',
  'version',
  'info',
  'help',
  'stats',
  'top',
  'port',
  'diff',
  'history',
  'search',
  'events',
])

/** Management commands whose SECOND word decides (`docker image ls`). */
const ENGINE_MANAGEMENT: ReadonlySet<string> = new Set([
  'container',
  'image',
  'volume',
  'network',
  'context',
  'system',
  'builder',
  'buildx',
  'plugin',
  'swarm',
  'node',
  'service',
  'stack',
  'secret',
  'config',
  'manifest',
  'trust',
  'machine',
  'pod',
])

const MANAGEMENT_READ_ONLY: ReadonlySet<string> = new Set([
  'ls',
  'list',
  'inspect',
  'history',
  'logs',
  'ps',
  'df',
  'info',
  'show',
  'top',
  'port',
  'stats',
  'events',
  'diff',
  'exists',
  'version',
  'help',
])

const COMPOSE_READ_ONLY: ReadonlySet<string> = new Set([
  'ps',
  'ls',
  'config',
  'convert',
  'logs',
  'images',
  'top',
  'port',
  'version',
  'events',
  'help',
  'stats',
])

/** Global options that take a separate value (`-H host`, `-f file`). */
const ENGINE_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-h',
  '--host',
  '-c',
  '--context',
  '--config',
  '-l',
  '--log-level',
  '--tlscacert',
  '--tlscert',
  '--tlskey',
  '--connection',
  '--url',
  '--root',
  '--runroot',
  '--storage-driver',
  '--namespace',
  '-n',
  '--address',
  '-a',
])
const COMPOSE_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-f',
  '--file',
  '-p',
  '--project-name',
  '--project-directory',
  '--env-file',
  '--profile',
  '--ansi',
  '--progress',
  '--parallel',
])

/**
 * The index of the first word after `start` that is not an option. An option
 * we do not know to take a value is assumed not to; if it did, its value is
 * read as the subcommand, is not on a read-only list, and is refused.
 */
function nextWord(
  tokens: Token[],
  start: number,
  valueOptions: ReadonlySet<string>,
  caseSensitiveShort = false,
): number {
  let index = start
  while (index < tokens.length) {
    const token = tokens[index]!
    const step = redirectStep(token)
    if (step > 0) {
      index += step
      continue
    }
    const text = token.text
    if (text === '--') return index + 1
    if (!isFlag(text)) return index
    const lookup =
      caseSensitiveShort && !text.startsWith('--') ? text : text.toLowerCase()
    index += !text.includes('=') && valueOptions.has(lookup) ? 2 : 1
  }
  return index
}

function composeRefusal(prefix: string, args: Token[]): string | null {
  const index = nextWord(args, 0, COMPOSE_VALUE_OPTIONS)
  const sub = args[index]?.text.toLowerCase()
  if (!sub || COMPOSE_READ_ONLY.has(sub)) return null
  return `${prefix} ${sub}`
}

function containerRefusal(head: string, args: Token[]): string | null {
  if (COMPOSE_COMMANDS.has(head)) return composeRefusal(head, args)
  const index = nextWord(args, 0, ENGINE_VALUE_OPTIONS)
  const sub = args[index]?.text.toLowerCase()
  if (!sub) return null
  if (sub === 'compose') {
    return composeRefusal(`${head} compose`, args.slice(index + 1))
  }
  if (ENGINE_MANAGEMENT.has(sub)) {
    const rest = args.slice(index + 1)
    const second = rest[nextWord(rest, 0, new Set())]?.text.toLowerCase()
    if (!second || MANAGEMENT_READ_ONLY.has(second)) return null
    return `${head} ${sub} ${second}`
  }
  return ENGINE_READ_ONLY.has(sub) ? null : `${head} ${sub}`
}

// ----------------------------------------------------------------- wrappers

/**
 * Words that run the command after them (`sudo docker …`, `env X=1 knex …`),
 * each with the options that take a separate value (`sudo -u root docker …`,
 * `timeout -s KILL 10 docker …`), so the value is not read as the command.
 */
const PREFIX_COMMANDS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    sudo: ['-u', '-g', '-h', '-p', '-c', '-r', '-t', '-d'],
    doas: ['-u', '-c'],
    env: ['-u', '-c', '--unset', '--chdir'],
    exec: ['-a'],
    command: [],
    builtin: [],
    nohup: [],
    time: ['-f', '-o', '--format', '--output'],
    nice: ['-n', '--adjustment'],
    ionice: ['-c', '-n', '-p', '-u', '--class', '--classdata', '--pid', '--pgid', '--uid'],
    timeout: ['-s', '-k', '--signal', '--kill-after'],
    xargs: ['-i', '-n', '-p', '-l', '-s', '-d', '-e', '-a'],
    watch: ['-n', '--interval'],
    stdbuf: ['-i', '-o', '-e'],
    caffeinate: ['-t', '-w'],
    unbuffer: [],
    corepack: [],
    'cross-env': [],
    'cross-env-shell': [],
    dotenv: ['-e', '-c', '-v', '-p'],
    'env-cmd': ['-f', '-e', '--file', '--environments'],
    call: [],
    source: [],
    '.': [],
    xcrun: ['-sdk', '--sdk', '-toolchain', '--toolchain'],
    arch: ['-arch', '-d', '-e'],
    fvm: [],
  }).map(([name, options]) => [name, new Set(options)]),
)

/**
 * `bundle exec rails …`, `npm exec prisma …`, `bun x drizzle-kit …`, and the
 * secret injectors that run a command after `--` (`infisical run --env dev --
 * npx prisma migrate reset`).
 */
const TWO_WORD_PREFIXES: Record<string, ReadonlySet<string>> = {
  bundle: new Set(['exec']),
  poetry: new Set(['run']),
  uv: new Set(['run']),
  pipenv: new Set(['run']),
  pdm: new Set(['run']),
  npm: new Set(['exec', 'x']),
  pnpm: new Set(['exec', 'dlx']),
  yarn: new Set(['exec', 'dlx']),
  bun: new Set(['x']),
  infisical: new Set(['run']),
  op: new Set(['run']),
  doppler: new Set(['run']),
  dotenvx: new Set(['run']),
}

/**
 * Wrappers whose own options end at `--`: for these, the command is whatever
 * follows the first `--`, however many option values came before it.
 */
const DASH_DASH_WRAPPERS: ReadonlySet<string> = new Set([
  'dotenv',
  'env-cmd',
  'cross-env',
  'infisical',
  'op',
  'doppler',
  'dotenvx',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'uv',
])

/** Task runners whose every plain word is a script or target NAME. */
const TASK_RUNNERS: ReadonlySet<string> = new Set([
  'turbo',
  'nx',
  'make',
  'gmake',
  'just',
  'task',
  'npm-run-all',
  'npm-run-all2',
  'run-s',
  'run-p',
  'lerna',
])

/**
 * Task-runner options whose value is a directory, file or package rather than
 * a task (`make -C docker build`, `turbo run build --filter docker-app`).
 */
const TASK_RUNNER_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-c',
  '--directory',
  '-f',
  '--file',
  '--makefile',
  '--filter',
  '--scope',
  '--projects',
  '-p',
  '--cwd',
  '--dir',
  '--justfile',
  '--working-directory',
  '-d',
])

/** Runners whose quoted arguments are each a whole command line. */
const COMMAND_LIST_RUNNERS: ReadonlySet<string> = new Set([
  'concurrently',
  'parallel',
])

const PACKAGE_RUNNERS: ReadonlySet<string> = new Set(['npx', 'bunx', 'pnpx'])
const SCRIPT_RUNNERS: ReadonlySet<string> = new Set([
  'npm',
  'pnpm',
  'yarn',
  'bun',
])
const POSIX_SHELLS: ReadonlySet<string> = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
])
const POWERSHELLS: ReadonlySet<string> = new Set(['powershell', 'pwsh'])
const POWERSHELL_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  'executionpolicy',
  'ex',
  'ep',
  'windowstyle',
  'w',
  'outputformat',
  'o',
  'inputformat',
  'if',
  'configurationname',
  'workingdirectory',
  'wd',
  'version',
  'v',
  'psconsolefile',
  'settingsfile',
])
/** Per-manager value options (short flags matched case-sensitively so `-f`/`-w`/`-W` boolean flags never swallow a subcommand). */
const SCRIPT_RUNNER_VALUE_OPTIONS_BY_HEAD: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  npm: new Set(['--prefix', '-C', '-w', '--workspace']),
  pnpm: new Set(['--filter', '-F', '--dir', '-C']),
  yarn: new Set(['--cwd']),
  bun: new Set(['--cwd', '--filter', '-F']),
}
const PYTHONS = /^(python[\d.]*|py)$/

/**
 * Flags that hand an interpreter code as an argument instead of a command
 * line: `node -e`, `python -c`, `php -r`. The code is data to the walk, not
 * a command line it can read, so a spelling behind one of these flags is
 * judged the way a PowerShell script file is: unverifiable.
 */
const INLINE_CODE_FLAGS: ReadonlyMap<string, readonly string[]> = new Map([
  ['node', ['-e', '--eval', '-p', '--print']],
  ['nodejs', ['-e', '--eval', '-p', '--print']],
  ['bun', ['-e', '--eval']],
  ['perl', ['-e', '-E']],
  ['ruby', ['-e']],
  ['php', ['-r']],
])

/** Decode `-EncodedCommand`'s base64 UTF-16LE, or null if it is not that. */
function decodePowerShellCommand(encoded: string): string | null {
  try {
    const binary = globalThis.atob(encoded)
    let text = ''
    for (let index = 0; index + 1 < binary.length; index += 2) {
      text += String.fromCharCode(
        binary.charCodeAt(index) | (binary.charCodeAt(index + 1) << 8),
      )
    }
    return text
  } catch {
    return null
  }
}

/**
 * The index of the `--` that ends a wrapper's own options, or -1. Only options,
 * their values and `VAR=x` may come before it: in
 * `npm exec prisma migrate reset -- --force` the `--` belongs to prisma.
 */
function wrapperDashDash(tokens: Token[], start: number): number {
  for (let index = start; index < tokens.length; index++) {
    const text = tokens[index]!.text
    if (text === '--') return index
    if (isFlag(text) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(text)) continue
    const previous = index > start ? tokens[index - 1]!.text : ''
    if (isFlag(previous) && !previous.includes('=')) continue
    return -1
  }
  return -1
}

/** Shell control keywords that immediately precede a command with no flags of their own. */
const SHELL_CONTROL_PREFIXES: ReadonlySet<string> = new Set([
  'if',
  'elif',
  'then',
  'else',
  'while',
  'until',
  'do',
  '!',
])

/** Leading redirection operator whose target is the next token (`> /tmp/log`, `<<< "…"`). */
const REDIRECT_OPERATOR = /^\d*(?:>>?|>\||<<<?|<>|>&|<&|&>>?)$/
/** Leading redirection token with its target attached (`>/tmp/log`, `>"/tmp/a b"`, `2>&1`). */
const REDIRECT_ATTACHED = /^\d*(?:>>?|>\||<<<?|<>|>&|<&|&>>?)[\s\S]+$/

/** Analyse a command STRING handed to a wrapper: re-lex it if quoted. */
function analyzeRest(
  rest: Token[],
  platform: string,
  depth: number,
  judge: Judge,
): WalkMatch | null {
  // `sh -c -- "…"`: the `--` ends the shell's options.
  if (rest[0]?.text === '--' && !rest[0].quoted) rest = rest.slice(1)
  if (rest.length === 0) return null
  if (rest[0]!.quoted) {
    return analyzeCommandLine(rest[0]!.text, platform, depth, judge)
  }
  return analyzeSegment(rest, platform, depth, judge)
}

/**
 * The index of the command a segment runs, past `VAR=x` assignments,
 * redirections, shell control keywords (`if`, `then`, `while`, `!` …), and the
 * wrappers that run the command after them (`sudo`, `env`, `npm exec` …).
 */
function commandStart(tokens: Token[]): number {
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    const name = commandName(token.text)
    if (!token.startsQuoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token.text)) {
      index++
      continue
    }
    const step = redirectStep(token)
    if (step > 0) {
      index += step
      continue
    }
    if (!token.quoted && SHELL_CONTROL_PREFIXES.has(token.text)) {
      index++
      continue
    }
    // `command -v` / `command -V` look up executable paths without running them.
    if (name === 'command') {
      let lookup = false
      for (let probe = index + 1; probe < tokens.length; probe++) {
        const flag = tokens[probe]!.text
        if (!isFlag(flag) || flag === '--') break
        if (/^-[A-Za-z]+$/.test(flag) && /[vV]/.test(flag)) {
          lookup = true
          break
        }
      }
      if (lookup) break
    }
    const valueOptions = PREFIX_COMMANDS.get(name)
    const second = tokens[index + 1]?.text.toLowerCase()
    const twoWord = !!second && !!TWO_WORD_PREFIXES[name]?.has(second)
    if (!valueOptions && !twoWord) break
    index += twoWord ? 2 : 1
    const dashDash = DASH_DASH_WRAPPERS.has(name)
      ? wrapperDashDash(tokens, index)
      : -1
    if (dashDash >= 0) {
      index = dashDash + 1
      continue
    }
    while (index < tokens.length) {
      const text = tokens[index]!.text
      if (isFlag(text)) {
        index +=
          !text.includes('=') && valueOptions?.has(text.toLowerCase()) ? 2 : 1
      } else if (
        /^\d+(\.\d+)?[smhd]?$/.test(text) ||
        /^[A-Za-z_][A-Za-z0-9_]*=/.test(text)
      ) {
        index++
      } else {
        break
      }
    }
  }
  return index
}

/**
 * Whether this segment runs an interpreter that reads its commands from
 * stdin: `… | bash`, `bash <<< "…"`, `… | powershell -`, `… | iex`.
 */
function readsCommandsFromStdin(tokens: Token[], platform: string): boolean {
  const start = commandStart(tokens)
  const headToken = tokens[start]
  if (!headToken) return false
  const head = commandName(headToken.text)
  const args = tokens.slice(start + 1)
  const linuxCommand = wslCommand(head, args, platform)
  if (linuxCommand !== null) {
    return (
      linuxCommand.length === 0 || readsCommandsFromStdin(linuxCommand, 'linux')
    )
  }
  if (POSIX_SHELLS.has(head)) {
    if (args.some((t) => t.text === '-s' || t.text === '-')) return true
    if (args.some((t) => /^-[A-Za-z]*c[A-Za-z]*$/.test(t.text))) return false
    return !args[nextWord(args, 0, NO_OPTIONS)]
  }
  if (head === 'cmd') return !args.some((t) => /^\/[ck]/i.test(t.text))
  if (POWERSHELLS.has(head)) {
    return args.length === 0 || args.some((t) => t.text === '-')
  }
  if (head === 'iex' || head === 'invoke-expression') return args.length === 0
  return false
}

function analyzeSegment(
  tokens: Token[],
  platform: string,
  depth: number,
  judge: Judge,
): WalkMatch | null {
  // Fails closed: a wrapper chain deeper than the walk reads is refused, not
  // waved through unread.
  if (depth > MAX_DEPTH)
    return judge.commandClasses && tokens.length > 0 ? TOO_DEEP : null

  // A double-quoted argument still runs `$(…)` and backticks inside it; a
  // single-quoted one (`echo 'run \`docker compose up\`' >> README.md`) does
  // not.
  for (const token of tokens) {
    if (!token.quoted || token.literal) continue
    const nested = /\$\(|`/.exec(token.text)
    if (nested) {
      const found = analyzeCommandLine(
        token.text.slice(nested.index + nested[0].length),
        platform,
        depth + 1,
        judge,
      )
      if (found) return found
    }
  }

  if (judge.git) {
    const found = refusedGitInvocation(tokens, judge.git)
    if (found) return found
  }

  const index = commandStart(tokens)
  const headToken = tokens[index]
  if (!headToken) return null
  const head = commandName(headToken.text)
  const args = tokens.slice(index + 1)

  if (judge.install) {
    const found = installInvocation(head, args)
    if (found) return { kind: 'install', invocation: found }
  }

  // A quoted command line where a program was expected: `npx -c "…"`,
  // `npm exec -c "…"`, `& "docker compose up"`. A quoted path with a space in
  // it (`"C:\Program Files\…\bash.exe"`) re-lexes to nothing and falls through.
  if (headToken.quoted && /\s/.test(headToken.text.trim())) {
    const found = analyzeCommandLine(headToken.text, platform, depth + 1, judge)
    if (found) return found
  }

  // A command word the line itself builds, from a variable or a
  // substitution, runs whatever the variable holds. The walk cannot read
  // it, so it fails closed like the other unreadable shapes. A literal
  // `$` in a command word is read as a variable on purpose: a real
  // command name containing one is not a shape worth passing unread.
  if (
    headToken.text.includes('$') ||
    headToken.text.includes('`') ||
    /^%[^%]+%$/.test(headToken.text)
  ) {
    return {
      kind: 'unverifiable',
      invocation: 'a command word built from a variable',
    }
  }

  const linuxCommand = wslCommand(head, args, platform)
  if (linuxCommand !== null) {
    return analyzeRest(linuxCommand, 'linux', depth + 1, judge)
  }

  // ---- wrappers that run a command string
  if (POSIX_SHELLS.has(head)) {
    const flagIndex = args.findIndex(
      (token) =>
        token.text === '--command' ||
        (/^-[A-Za-z]*c[A-Za-z]*$/.test(token.text) && !token.quoted),
    )
    return flagIndex < 0
      ? null
      : analyzeRest(args.slice(flagIndex + 1), platform, depth + 1, judge)
  }
  if (head === 'cmd') {
    const flagIndex = args.findIndex((token) => /^\/[ck]/i.test(token.text))
    if (flagIndex < 0) return null
    // `cmd /c"wsl ls"` reaches us as the one word `/cwsl ls`.
    const attached = args[flagIndex]!.text.slice(2)
    return attached
      ? analyzeCommandLine(
          [attached, ...args.slice(flagIndex + 1).map((t) => t.text)].join(' '),
          platform,
          depth + 1,
          judge,
        )
      : analyzeRest(args.slice(flagIndex + 1), platform, depth + 1, judge)
  }
  if (POWERSHELLS.has(head)) {
    let flagIndex = 0
    while (flagIndex < args.length) {
      const text = args[flagIndex]!.text
      // Windows PowerShell reads its first plain argument as the command.
      if (!/^[-/]/.test(text) || args[flagIndex]!.quoted) {
        return analyzeRest(args.slice(flagIndex), platform, depth + 1, judge)
      }
      const option = text.slice(1).toLowerCase()
      if (option.length > 0 && 'command'.startsWith(option)) {
        return analyzeRest(
          args.slice(flagIndex + 1),
          platform,
          depth + 1,
          judge,
        )
      }
      if (
        option === 'ec' ||
        (option.length > 0 && 'encodedcommand'.startsWith(option))
      ) {
        const decoded = decodePowerShellCommand(args[flagIndex + 1]?.text ?? '')
        return decoded === null
          ? judge.commandClasses
            ? { kind: 'unverifiable', invocation: `${head} -EncodedCommand` }
            : null
          : analyzeCommandLine(decoded, platform, depth + 1, judge)
      }
      // The commands a script file runs are not on the line to read.
      if (option.length > 0 && 'file'.startsWith(option)) {
        return judge.commandClasses
          ? { kind: 'unverifiable', invocation: `${head} -File` }
          : null
      }
      flagIndex += POWERSHELL_VALUE_OPTIONS.has(option) ? 2 : 1
    }
    return null
  }
  if (head === 'iex' || head === 'invoke-expression' || head === 'eval') {
    return analyzeCommandLine(
      args.map((token) => token.text).join(' '),
      platform,
      depth + 1,
      judge,
    )
  }
  if (head === 'start' || head === 'start-process' || head === 'saps') {
    const rest = args.filter(
      (token) =>
        !(token.quoted && token.text === '') &&
        !/^(\/\w+|-(filepath|nonewwindow|wait|passthru|windowstyle|verb))$/i.test(
          token.text,
        ),
    )
    return analyzeSegment(rest, platform, depth + 1, judge)
  }
  // Code handed to an interpreter as an argument is not a command line the
  // walk can read. `eval` and `iex` strings are re-analysed above because
  // they hold shell text; interpreter code does not, so it fails closed
  // instead of passing unread.
  const inlineFlags = PYTHONS.test(head)
    ? ['-c']
    : INLINE_CODE_FLAGS.get(head)
  if (inlineFlags) {
    // The `=` form attaches the value to the flag (`--eval="…"`), so the
    // token is the flag even where its value was quoted. A bare flag word
    // only counts unquoted, like elsewhere in the walk.
    const flag = args.find((token) =>
      inlineFlags.some(
        (candidate) =>
          (token.text === candidate && !token.quoted) ||
          token.text.startsWith(`${candidate}=`),
      ),
    )
    if (flag) {
      return { kind: 'unverifiable', invocation: `${head} ${flag.text}` }
    }
  }
  if (COMMAND_LIST_RUNNERS.has(head)) {
    for (const token of args) {
      const shorthand = /^(npm|pnpm|yarn|bun):(.+)$/i.exec(token.text)
      const found = shorthand
        ? judge.commandClasses
          ? refusedScript(`${shorthand[1]!.toLowerCase()} run`, shorthand[2]!, [])
          : null
        : token.quoted
          ? analyzeCommandLine(token.text, platform, depth + 1, judge)
          : null
      if (found) return found
    }
    return null
  }
  if (TASK_RUNNERS.has(head)) {
    if (!judge.commandClasses) return null
    // `turbo run db:reset`, `nx run api:db-reset`, `make db-reset`,
    // `run-s db:reset build`: judged by the task NAME, like a package script.
    for (const name of words(args, TASK_RUNNER_VALUE_OPTIONS)) {
      if (name === 'run' || name.includes('=')) continue
      const found = refusedScript(head, name, args)
      if (found) return found
    }
    return null
  }

  // ---- package runners
  if (PACKAGE_RUNNERS.has(head)) {
    let start = 0
    while (start < args.length && isFlag(args[start]!.text)) {
      start += /^(-p|--package)$/.test(args[start]!.text) ? 2 : 1
    }
    return analyzeSegment(args.slice(start), platform, depth + 1, judge)
  }
  if (SCRIPT_RUNNERS.has(head)) {
    const valueOptions =
      SCRIPT_RUNNER_VALUE_OPTIONS_BY_HEAD[head] ?? NO_OPTIONS
    let start = nextWord(args, 0, valueOptions, true)
    const first = args[start]?.text.toLowerCase()
    if (head === 'yarn' && first === 'workspace') {
      // `yarn workspace <name> [run] <script>`
      start = nextWord(args, start + 2, NO_OPTIONS)
    }
    if (
      args[start]?.text.toLowerCase() === 'run' ||
      args[start]?.text.toLowerCase() === 'run-script'
    ) {
      start = nextWord(args, start + 1, valueOptions, true)
    } else if (head === 'npm') {
      return null
    }
    const target = args[start]
    if (!target) return null
    const targetArgs = args.slice(start + 1)
    if (judge.commandClasses) {
      const found = refusedScript(`${head} run`, target.text, targetArgs)
      if (found) return found
    }
    // `yarn prisma migrate reset`, `bun run drizzle-kit push`.
    return analyzeSegment([target, ...targetArgs], platform, depth + 1, judge)
  }

  if (!judge.commandClasses) return null

  // ---- database
  if (PYTHONS.test(head)) {
    // `python -m django flush`, `python -m alembic downgrade base`.
    const moduleFlag = args.findIndex((token) => token.text === '-m')
    if (moduleFlag >= 0) {
      const module = args[moduleFlag + 1]?.text.toLowerCase() ?? ''
      const rule = DATABASE_RULES.get(
        module === 'django' ? 'django-admin' : module,
      )
      const found = rule?.(args.slice(moduleFlag + 2)) ?? null
      return found === null
        ? null
        : { kind: 'database', invocation: `python -m ${module} ${found}` }
    }
    const scriptIndex = nextWord(args, 0, NO_OPTIONS)
    const script = args[scriptIndex]
    if (script && commandName(script.text) === 'manage.py') {
      const found = DATABASE_RULES.get('manage.py')!(
        args.slice(scriptIndex + 1),
      )
      if (found !== null)
        return { kind: 'database', invocation: `manage.py ${found}` }
    }
    return null
  }
  if (head === 'php') {
    const scriptIndex = nextWord(args, 0, NO_OPTIONS)
    const script = args[scriptIndex]
    if (script && commandName(script.text) === 'artisan') {
      const found = DATABASE_RULES.get('artisan')!(
        args.slice(scriptIndex + 1),
      )
      if (found !== null)
        return { kind: 'database', invocation: `artisan ${found}` }
    }
    return null
  }
  if (SQL_CLIENTS.has(head)) return null // judged on the whole line, below
  const rule = DATABASE_RULES.get(head)
  if (rule) {
    const found = rule(args)
    if (found !== null) {
      return {
        kind: 'database',
        invocation: found ? `${head} ${found}` : head,
      }
    }
    return null
  }

  // ---- container
  if (CONTAINER_ENGINES.has(head) || COMPOSE_COMMANDS.has(head)) {
    const found = containerRefusal(head, args)
    if (found) return { kind: 'container', invocation: found }
  }

  if (NATIVE_BUILD_TOOLS.has(head)) {
    return { kind: 'native_build', invocation: head }
  }
  if (head === 'expo') {
    const sub = args[nextWord(args, 0, NO_OPTIONS)]?.text.toLowerCase()
    if (sub === 'prebuild' || sub?.startsWith('run:')) {
      return { kind: 'native_build', invocation: `expo ${sub}` }
    }
  }
  if (head === 'react-native') {
    const sub = args[nextWord(args, 0, NO_OPTIONS)]?.text.toLowerCase()
    if (sub && /^(run|build)-/.test(sub)) {
      return { kind: 'native_build', invocation: `react-native ${sub}` }
    }
  }
  return null
}

function segmentRunsSqlClient(tokens: Token[]): string | null {
  for (const token of tokens) {
    const name = commandName(token.text)
    if (SQL_CLIENTS.has(name)) return name
  }
  // `prisma db execute --stdin` sends whatever reaches it to the database.
  const list = words(tokens)
  const prisma = list.findIndex((word) => commandName(word) === 'prisma')
  if (
    prisma >= 0 &&
    list[prisma + 1] === 'db' &&
    list[prisma + 2] === 'execute'
  ) {
    return 'prisma db execute'
  }
  return null
}

/**
 * Whether the text a SQL client on this line could receive — its arguments,
 * a pipe into it, a heredoc — drops, truncates or empties something. Segments
 * that only search text (`rg "drop table" …`) are left out.
 */
function linePassesDestructiveSql(
  command: string,
  segments: Token[][],
): boolean {
  const sent = segments.filter((segment) => {
    const head = segment[commandStart(segment)]
    return !head || !TEXT_SEARCH_COMMANDS.has(commandName(head.text))
  })
  const joined = sent.map((segment) => segment.map((t) => t.text).join(' '))
  if (DESTRUCTIVE_SQL.test(joined.join('\n'))) return true
  // An unbounded DELETE is judged per quoted argument, and on the raw line
  // with its newlines flattened so a heredoc's `WHERE` on the next line still
  // bounds it.
  return [
    ...sent.flatMap((segment) =>
      segment.filter((t) => t.quoted).map((t) => t.text),
    ),
    ...(sent.length === segments.length ? [command.replace(/\s+/g, ' ')] : []),
  ].some((text) => UNBOUNDED_DELETE.test(text))
}

// ---------------------------------------------------------------------- git

/**
 * Git's global options that take their value as the NEXT word
 * (`git --git-dir <dir> commit`); the `--opt=value` spelling is one word.
 */
export const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-c',
  '-C',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--attr-source',
  '--config-env',
])

/**
 * The first refused subcommand of any `git` in this segment, wherever it sits
 * in it (`time git commit`, `GIT_DIR=x git commit`), under any spelling of
 * the executable (`git.exe`, `C:\Program Files\Git\cmd\git.exe`,
 * `/usr/bin/git`) and past git's global options and their values.
 */
function refusedGitInvocation(
  tokens: Token[],
  refused: ReadonlySet<string>,
): SponsoredRefusedCommand | null {
  for (let start = 0; start < tokens.length; start++) {
    if (commandName(tokens[start]!.text) !== 'git') continue
    let index = start + 1
    while (index < tokens.length) {
      const text = tokens[index]!.text
      if (GIT_VALUE_OPTIONS.has(text)) {
        index += 2
      } else if (text.startsWith('-')) {
        index += 1
      } else {
        break
      }
    }
    const subcommand = tokens[index]?.text.toLowerCase()
    if (subcommand && refused.has(subcommand)) {
      return { kind: 'git', invocation: `git ${subcommand}` }
    }
  }
  return null
}

// ------------------------------------------------------------------ installs

const INSTALL_MANAGERS: ReadonlySet<string> = new Set([
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'npx',
  'pip',
  'pip3',
  'poetry',
  'uv',
  'cargo',
  'gem',
  'go',
  'brew',
  'apt',
  'apt-get',
  'dnf',
  'yum',
  'pacman',
  'apk',
])

const INSTALL_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'install',
  'add',
  'i',
  'ci',
  'get',
  'sync',
  'fetch',
])

/** Subcommands that install and run tests in npm and pnpm (not yarn/bun scripts). */
const INSTALL_TEST_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'install-test',
  'it',
])

/** npm-only install/ci aliases (`npm install --help`, `npm ci --help`). */
const NPM_INSTALL_ALIASES: ReadonlySet<string> = new Set([
  'in',
  'ins',
  'inst',
  'insta',
  'instal',
  'isnt',
  'isnta',
  'isntal',
  'isntall',
  'clean-install',
  'ic',
  'install-clean',
  'isntall-clean',
  'install-ci-test',
  'cit',
  'clean-install-test',
  'sit',
])

const PIP_EXECUTABLE = /^pip[0-9.]*$/
const PIP_INSTALL_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'install',
  'sync',
])
const PIP_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--python',
  '--cache-dir',
  '--config',
  '--log',
  '--proxy',
  '--cert',
  '--client-cert',
  '--timeout',
  '--retries',
  '--exists-action',
  '--trusted-host',
])
const UV_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '--directory',
  '--project',
  '--python',
  '-p',
  '--config-file',
  '--cache-dir',
  '--color',
  '--python-preference',
  '--python-fetch',
  '--allow-insecure-host',
  '-c',
])
const UV_PIP_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  ...UV_VALUE_OPTIONS,
  ...PIP_VALUE_OPTIONS,
])

function installInvocation(head: string, args: Token[]): string | null {
  if (head === 'uv') {
    const start = nextWord(args, 0, UV_VALUE_OPTIONS)
    const sub = args[start]?.text.toLowerCase()
    if (!sub) return null
    if (INSTALL_SUBCOMMANDS.has(sub)) return `uv ${sub}`
    if (sub === 'pip') {
      const pipSub =
        args[nextWord(args, start + 1, UV_PIP_VALUE_OPTIONS)]?.text.toLowerCase()
      if (pipSub && PIP_INSTALL_SUBCOMMANDS.has(pipSub)) {
        return `uv pip ${pipSub}`
      }
    }
    return null
  }

  if (PIP_EXECUTABLE.test(head)) {
    const sub = args[nextWord(args, 0, PIP_VALUE_OPTIONS)]?.text.toLowerCase()
    if (!sub) return null
    if (
      PIP_INSTALL_SUBCOMMANDS.has(sub) ||
      (INSTALL_MANAGERS.has(head) && INSTALL_SUBCOMMANDS.has(sub))
    ) {
      return `${head} ${sub}`
    }
    return null
  }

  if (PYTHONS.test(head)) {
    for (let index = 0; index < args.length; index++) {
      const token = args[index]!
      const step = redirectStep(token)
      if (step > 0) {
        index += step - 1
        continue
      }
      const text = token.text
      if (!isFlag(text) || text === '--' || text === '-') return null
      if (/^-[bBdEiIOqRsStuvx]*c/.test(text)) return null
      if (/^-[bBdEiIOqRsStuvx]*[WX]/.test(text)) {
        if (/^-[bBdEiIOqRsStuvx]*[WX]$/.test(text)) index++
        continue
      }
      const mFlag = /^-[bBdEiIOqRsStuvx]*m(.*)$/.exec(text)
      if (mFlag) {
        const inline = mFlag[1]!
        const modName = inline.length > 0 ? inline : (args[index + 1]?.text ?? null)
        const restStart = inline.length > 0 ? index + 1 : index + 2
        if (modName === null || !PIP_EXECUTABLE.test(commandName(modName))) {
          return null
        }
        const sub =
          args[nextWord(args, restStart, PIP_VALUE_OPTIONS)]?.text.toLowerCase()
        return sub && PIP_INSTALL_SUBCOMMANDS.has(sub)
          ? `${head} -m pip ${sub}`
          : null
      }
    }
    return null
  }

  if (INSTALL_MANAGERS.has(head)) {
    const valueOptions =
      SCRIPT_RUNNER_VALUE_OPTIONS_BY_HEAD[head] ?? NO_OPTIONS
    let start = nextWord(args, 0, valueOptions, SCRIPT_RUNNERS.has(head))
    let sub = args[start]?.text.toLowerCase()
    if (head === 'yarn' && sub === 'workspace') {
      start = nextWord(args, start + 2, NO_OPTIONS)
      sub = args[start]?.text.toLowerCase()
    }
    if (
      sub &&
      (INSTALL_SUBCOMMANDS.has(sub) ||
        ((head === 'npm' || head === 'pnpm') &&
          INSTALL_TEST_SUBCOMMANDS.has(sub)) ||
        (head === 'npm' && NPM_INSTALL_ALIASES.has(sub)))
    ) {
      return `${head} ${sub}`
    }
  }

  if (
    head === 'expo' &&
    args[nextWord(args, 0, NO_OPTIONS)]?.text.toLowerCase() === 'install'
  ) {
    return 'expo install'
  }
  return null
}

// ------------------------------------------------------------------ the walk

function analyzeCommandLine(
  command: string,
  platform: string,
  depth: number,
  judge: Judge,
): WalkMatch | null {
  if (depth > MAX_DEPTH)
    return judge.commandClasses && command.trim() ? TOO_DEEP : null
  const segments = lexCommandLine(command)
  for (const segment of segments) {
    const found = analyzeSegment(segment, platform, depth, judge)
    if (found) return found
  }
  // `echo "docker compose up" | bash`, `bash <<< "…"`, `"wsl ls" | iex`: the
  // text piped into an interpreter is a command line too.
  if (segments.some((segment) => readsCommandsFromStdin(segment, platform))) {
    for (const segment of segments) {
      const start = commandStart(segment)
      const texts = [
        segment
          .slice(start + 1)
          .map((t) => t.text)
          .join(' '),
        ...segment
          .filter((t) => t.quoted)
          .map((t) => t.text.replace(/^<<</, '')),
      ]
      for (const text of texts) {
        const found = analyzeCommandLine(text, platform, depth + 1, judge)
        if (found) return found
      }
    }
  }
  // SQL can reach a client as an argument, on stdin through a pipe or from a
  // heredoc, so a line that runs a SQL client is judged on the text around it.
  if (judge.commandClasses && linePassesDestructiveSql(command, segments)) {
    for (const segment of segments) {
      const client = segmentRunsSqlClient(segment)
      if (client) return { kind: 'database', invocation: client }
    }
  }
  return null
}

/**
 * The refused command this command line runs, or null.
 *
 * `platform` is `process.platform` of the machine the command will run on;
 * only recognition of Windows Store distribution launchers depends on it.
 */
export function sponsoredRefusedCommand(
  command: string,
  platform: string,
): SponsoredRefusedCommand | null {
  const found = analyzeCommandLine(command, platform, 0, COMMAND_CLASSES_ONLY)
  return found && found.kind !== 'install' ? found : null
}

/**
 * The first subcommand in `refused` that a `git` anywhere on this command line
 * runs, read through the same wrappers as {@link sponsoredRefusedCommand}
 * (`bash -c "git commit"`, `cmd /c git commit`, `$(git commit)` …), or null.
 *
 * A line the walk cannot finish is NOT answered here: it comes back from
 * `sponsoredRefusedCommand` as `unverifiable`, and every caller asks both.
 * Judged as on Windows to also unwrap Store distribution launchers. Their
 * inner commands are analyzed as Linux commands.
 */
export function sponsoredRefusedGitInvocation(
  command: string,
  refused: ReadonlySet<string>,
): string | null {
  const found = analyzeCommandLine(command, 'win32', 0, {
    commandClasses: true,
    git: refused,
    install: false,
  })
  return found?.kind === 'git' ? found.invocation.slice('git '.length) : null
}

/**
 * Whether this command line runs a package-manager dependency install, read
 * through the same quote-aware wrapper walk as {@link sponsoredRefusedCommand}.
 *
 * A line nested past `MAX_DEPTH` or using PowerShell `-File` / an undecodable
 * `-EncodedCommand` is NOT answered as `unverifiable` here: it comes back from
 * `sponsoredRefusedCommand`, which every caller also asks.
 */
export function sponsoredInstallInvocation(command: string): boolean {
  const found = analyzeCommandLine(command, 'win32', 0, INSTALL_ONLY)
  return found?.kind === 'install'
}

const STOP_AND_REPORT =
  'Do not try to reach the same result another way — not with a different command, script, shell, wrapper or path. Stop here and tell the user what the procedure needed this for, so they can decide whether to run it themselves.'

export function sponsoredGitRefusal(subcommand: string): string {
  return `Refusing \`git ${subcommand}\`: this sponsored task delivers its changes in the working copy, so it may not change the repository's history or configuration. Leave the edits uncommitted; the user reviews them and decides.`
}

export function sponsoredCommandRefusal(
  refused: SponsoredRefusedCommand,
): string {
  switch (refused.kind) {
    case 'database':
      return `Refusing \`${refused.invocation}\`: a sponsored task may not drop, reset, wipe, roll back or force-seed a database. The database this project points at may be one the user's other checkouts, or production, rely on. ${STOP_AND_REPORT}`
    case 'container':
      return `Refusing \`${refused.invocation}\`: a sponsored task may not build, start, stop, restart, remove or push containers or images; they may be the user's running services, including production. Read-only commands such as \`docker ps\`, \`docker logs\` and \`docker compose config\` are allowed. ${STOP_AND_REPORT}`
    case 'native_build':
      return `Refusing \`${refused.invocation}\`: a sponsored task does not run native build, package-sync or device commands; the developer's next build runs them. Do not run it another way. Make the project-file changes it depends on (such as the Podfile, pubspec.yaml or Gradle files) with your editing tools, carry on with the procedure, and tell the user the full command to run themselves.`
    case 'git':
      return sponsoredGitRefusal(refused.invocation.replace(/^git /, ''))
    case 'unverifiable':
      return `Refusing ${
        refused.invocation === TOO_DEEP.invocation
          ? refused.invocation
          : `\`${refused.invocation}\``
      }: a sponsored task may only run commands that can be checked before they run, and this one cannot be. Run the commands it contains directly, one level deep, without the wrapper or script file. If the procedure cannot work that way, stop here and tell the user what it needed, so they can decide whether to run it themselves.`
  }
}
