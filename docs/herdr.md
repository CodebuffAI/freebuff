# Freebuff inside herdr

This fork (`herdr-integration` branch) makes Freebuff report its agent state
natively to [herdr](https://herdr.dev), the terminal workspace manager for AI
coding agents, using herdr's public agent-reporting API. No herdr-side change
or Freebuff screen manifest is needed: the integration lives entirely in
Freebuff, and it activates only when Freebuff runs inside a herdr pane.

## What you get

Run this build inside an upstream herdr pane and the pane shows up as a
`freebuff` agent in herdr's sidebar, with live state:

| State     | When                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `working` | Starting up, a turn is running, streaming, retrying, or waiting on capacity                   |
| `blocked` | Freebuff needs you: ask-user question, login gate, project picker, or repository-trust prompt |
| `idle`    | At the prompt, nothing in flight                                                              |

That unlocks the usual herdr features for Freebuff panes:

- **Sidebar state** — see at a glance which Freebuff panes are working,
  blocked on you, or done.
- **Notifications** — herdr toasts when a background Freebuff finishes or
  gets blocked. Toasts are off by default in herdr; enable them in
  `~/.config/herdr/config.toml`:

  ```toml
  [ui.toast]
  delivery = "herdr"   # or "terminal" / "system"
  ```

- **`herdr agent wait`** — scripts can block until a Freebuff pane reaches a
  state, e.g. `herdr agent wait <pane> --until idle`.
- **Session restore** — Freebuff reports its chat id and a resume command
  (`freebuff --continue <chatId> --cwd <project>`) from the first report, so
  after a herdr server restart the pane relaunches into the same chat.
  Requires herdr >= 0.9.2. To turn restore off, set in herdr's config:

  ```toml
  [session]
  resume_agents_on_restore = false
  ```

On clean quit, Ctrl-C/SIGTERM, or a fatal error, Freebuff releases the pane
(`pane release-agent`) so the agent entry clears immediately instead of
lingering.

Outside herdr nothing changes: if `HERDR_ENV`, `HERDR_PANE_ID`, or
`HERDR_BIN_PATH` are missing, reporting is a no-op — no spawns, no errors,
identical startup and exit.

## Turn events

State reports alone cannot say _which_ turn finished, so Freebuff also
reports a typed, agent-owned turn lifecycle. State reports declare the
capability with `--turn-events` on `pane report-agent`, and each event
goes out as:

```bash
herdr pane report-turn-event <pane_id> --source freebuff --agent freebuff \
  --event <event> --turn-id <id> --seq <n> [--kind <kind>] \
  [--outcome <outcome>] [--message <text>]
```

| Event             | When                                                                            |
| ----------------- | ------------------------------------------------------------------------------- |
| `prompt_accepted` | Prompt enqueued (turn_id = queued message id)                                   |
| `turn_started`    | The turn's chain starts (dequeue + dispatch)                                    |
| `turn_blocked`    | The open turn blocks: `--kind question\|permission\|auth`                       |
| `turn_resumed`    | The blocked sub-state clears and the turn continues                             |
| `turn_completed`  | The turn ends: `--outcome done\|error\|cancelled`, before the idle state report |

Queued prompts each keep their own turn: a prompt removed before it
starts completes as `cancelled`, and completion with prompts queued
behind is exact (no idle debounce). A user-paused queue or failed
session admission reads `blocked` for the waiting turn; admission in
flight reads `working`, so the pane never flickers idle between Enter
and chain start. One prompt is one turn: a chain flap before the
queued prompt is dequeued (validation/title/admission) or inside its
still-processing dispatch never synthesizes or completes a turn.
Sponsored/background-wake turns have no user-queue enqueue point and
synthesize `prompt_accepted` + `turn_started` at chain start, unless a
user prompt is already accepted and queued, in which case no
synthesized turn is emitted ahead of it. If a synthesized turn is
already open when a user prompt is accepted — fresh-session admission
requeues a direct send under a new id — its `turn_completed` is held
until the queued turn completes, so it cannot settle a wait early.
`turn_id` is the queued message's id for user prompts,
otherwise the user message's id when available or generated per turn;
it is never reused. Events share the state reports'
monotonic `--seq`, are never coalesced or dropped (a queued
`turn_completed` survives release/exit), and idle is reported only
after `turn_completed` or as the initial/non-turn ready state (fresh
chat, login or project-picker resolved — those blocked surfaces have
no open turn and emit no turn events). An older herdr without the
subcommand/flag is detected from its unknown-command error: turn
events disable themselves for the process and state reporting
continues without `--turn-events`, so Freebuff can upgrade ahead of
herdr.

## Install

Download a release build from this fork's GitHub releases and put `freebuff`
(plus the sibling `tree-sitter.wasm`, which must stay next to the binary)
somewhere on your `PATH` ahead of stock Freebuff, or invoke it by path.
Resume-after-restart relaunches plain `freebuff`, so for restore to pick up
this build it should be the `freebuff` on `PATH`.

Platform status:

- **Linux x64** — verified end to end in upstream herdr 0.9.5 (states,
  ask-user blocked, release on quit/signals, restart restore, toasts).
- **Windows x64 / macOS arm64 / Linux arm64** — cross-compiled release
  builds are provided but not yet live-tested in a herdr pane. The reporting
  client uses argv-array process spawning (no shell), matching how herdr's
  official integrations invoke `$HERDR_BIN_PATH` on Windows.
- **Termux/Android** — upstream herdr does not support Termux (its installer
  rejects Android); Freebuff simply runs as a normal terminal there.

## Build from source

```bash
bun install
NEXT_PUBLIC_CB_ENVIRONMENT=prod \
NEXT_PUBLIC_CODEBUFF_APP_URL=https://www.codebuff.com \
NEXT_PUBLIC_SUPPORT_EMAIL=support@freebuff.com \
NEXT_PUBLIC_POSTHOG_API_KEY=ci-not-a-key \
NEXT_PUBLIC_POSTHOG_HOST_URL=https://us.i.posthog.com \
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=ci-not-a-key \
NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL=https://billing.stripe.com/p/login/test \
NEXT_PUBLIC_WEB_PORT=3000 \
bun freebuff/cli/build.ts 0.2.39-herdr.1
# binary: cli/bin/freebuff (+ cli/bin/tree-sitter.wasm sibling)
```

> **Warning:** `NEXT_PUBLIC_CODEBUFF_APP_URL` must be
> `https://www.codebuff.com`, not the apex `https://codebuff.com` used in
> CI smoke-test values. The apex 301-redirects to `www`, and `fetch` drops
> the `Authorization` header across that redirect, so token validation fails
> with 401 and the CLI loops at the login gate even with valid credentials.

Cross-compile with the build script's override variables, e.g. Windows:

```bash
OVERRIDE_TARGET=bun-windows-x64 OVERRIDE_PLATFORM=win32 OVERRIDE_ARCH=x64 \
bun freebuff/cli/build.ts 0.2.39-herdr.1
```

## How it works

- `cli/src/utils/herdr.ts` — the reporting client. Enabled only inside a
  herdr pane; spawns `$HERDR_BIN_PATH pane report-agent|report-agent-session|release-agent`
  with `--source freebuff --agent freebuff`, coalesces/dedupes reports,
  debounces idle after working/blocked (absorbs a turn-start flicker),
  validates the resume argv client-side, and never lets reporting delay or
  break the CLI (bounded timeouts, failures ignored).
- `cli/src/utils/herdr-state.ts` — derives `blocked > working > idle` from
  the chat/login stores plus the message-queue snapshot (published
  synchronously by the chat runtime) and session admission; drives the
  turn lifecycle and tracks the current chat id for session reports.
- A handful of call sites in `cli/src/index.tsx`, `cli/src/app.tsx`, the
  exit funnel (`cli/src/utils/exit-cleanly.ts`), and the fatal-error paths.
