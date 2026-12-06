# agents.control.md — using the Freebuff CLI as a worker subagent

This file is the control prompt for an **orchestrating agent**. It explains how to start
the Freebuff MCP worker server from this checkout and how to delegate small, atomic coding
tasks to it.

The worker is a real Freebuff agent (same models, same tools) restricted to one task and a
fixed list of writable files. The orchestrator plans and reviews; the worker edits.

---

## 1. Prerequisites

- The worker needs Freebuff credentials. Either the machine has run `freebuff login`, or
  `CODEBUFF_API_KEY` is set in the environment.
- Run from **your own clone** of this repository. Use the source launcher, not the npm
  `freebuff` on `PATH` (that is a self-updating release wrapper and does not contain the
  `--mcp` server).
- `bun` must be available (Freebuff Desktop ships its own).

No build step is required for the worker: it runs straight from `cli/src`.

---

## 2. Start the server

The server is stdio-only. `stdout` is the MCP protocol channel; every log line the CLI
prints goes to `stderr`, so keep both streams separate.

```bash
# from anywhere; point --cwd at the project the worker should edit
bash <path-to-this-repo>/cli/bin/freebuff-dev --mcp
```

`freebuff-dev --mcp` is equivalent to:

```bash
bun --cwd <repo>/cli src/entry.ts --mcp
```

The launcher is a local, gitignored convenience script (`cli/bin/` is ignored). On a fresh
clone, use the `bun --cwd ... src/entry.ts --mcp` form directly, or recreate the script with
`chmod +x`.

The server uses the directory it was started in as the default project root. Prefer passing
an explicit `cwd` on every tool call instead of relying on the start directory.

### MCP client configuration

```json
{
  "mcpServers": {
    "freebuff-worker": {
      "command": "bash",
      "args": ["C:/path/to/freebuff/cli/bin/freebuff-dev", "--mcp"],
      "env": { "CODEBUFF_API_KEY": "<set only if not logged in>" }
    }
  }
}
```

On Windows, `bash` means Git Bash. If you launch from a POSIX shell that is already
available, adjust `command`/`args` accordingly; do not point it at the npm release binary.

---

## 3. The one tool: `run_worker_task`

```json
{
  "task": "string — the exact change, specific enough to finish in a few steps",
  "target_files": ["relative/path.ts", "src/feature/"],
  "allowed_tools": ["read_files", "str_replace"],
  "max_steps": 6,
  "cwd": "C:/path/to/project"
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `task` | yes | One atomic job. State the file, the current behaviour, the wanted behaviour, and the constraint. |
| `target_files` | yes | Paths relative to `cwd` the worker may **write**. A trailing `/` allows the whole directory. Absolute paths are accepted. |
| `allowed_tools` | no | Subset of the safe tool list. Defaults to all of it. |
| `max_steps` | no | Agent step cap, 1–24, default 6. A safety cap, not a budget. |
| `cwd` | no | Project root. Defaults to the server's start directory. |

**Writable tools:** `write_file`, `str_replace`, `apply_patch`.
**Read-only tools:** `read_files`, `code_search`, `glob`, `list_directory`, `think_deeply`, `end_turn`.

**Always refused** (even if requested, they come back under `ignored tools`):
`spawn_agents`, `ask_user`, `run_terminal_command`, `web_search`, `read_url`, `browser_logs`,
`generate_image`, `render_ui`, `gravity_index`, `propose_*`, `write_todos`, `create_plan`,
and every other agent-control tool.

Enforcement is at the filesystem layer, not in the prompt: writes, deletes and directory
creation outside `target_files` fail, and each attempt is reported as a policy violation.

---

## 4. How the orchestrator should use it

1. **Plan first.** Split the work into atomic jobs yourself. One tool call = one job, one
   reviewable diff.
2. **Be explicit about files.** List every file the job may touch, including new files. If a
   job needs a file you did not list, it will be refused — that is the gate working, not a
   bug. Widen the list in the next call instead of asking the worker to improvise.
3. **Name the tools.** Read-only jobs (`allowed_tools: ["read_files","code_search","glob"]`)
   are cheap and safe for investigation; edit jobs get write tools only when the target list
   is exact.
4. **Keep `max_steps` small.** 3–6 for a single-file fix. If a job needs more, the task is
   too big — split it.
5. **Read the report before continuing.** The worker reports files changed, tool order and
   anything it could not do. Do not assume success from an exit status.
6. **Verify yourself.** Run the project's own check (typecheck, focused test, build). The
   worker cannot run terminal commands, so it cannot prove anything about the build.
7. **Never retry blindly.** On `FAILED`, read `message`, `policy violations` and
   `out-of-scope` warnings, then adjust the task or the target list.

### Example calls

Investigate, then fix one file:

```json
{ "task": "In cli/src/mcp/worker-policy.ts, explain how a trailing slash in target_files is handled, quoting the relevant lines. Change nothing.", "target_files": [], "allowed_tools": ["read_files", "code_search"], "cwd": "C:/work/project" }
```

```json
{ "task": "Add a bounds check to createPathPolicy so an empty target_files list throws instead of producing an empty policy. Keep the change minimal and update no other function.", "target_files": ["cli/src/mcp/worker-policy.ts"], "allowed_tools": ["read_files", "str_replace"], "max_steps": 4, "cwd": "C:/work/project" }
```

Note that read-only investigations still require a non-empty `target_files`; pass the files
you expect it to look at (they are simply never written).

---

## 5. Reading the result

```
COMPLETED: <worker's report>
tools: read_files, str_replace
tool calls: read_files -> str_replace -> end_turn
duration: 8213ms
```

Additional sections when relevant:

- `ignored tools: …` — you asked for a blocked or unknown tool; it was dropped.
- `policy violations (refused writes):` — the worker tried to write outside `target_files`.
  Treat as a scope breach: inspect the target list and re-issue the task.
- `WARNING: changed files outside target_files:` — `git status` shows changes outside the
  policy (excluding `.freebuff/` and `.git/`). Usually a pre-existing dirty tree or a
  command run outside the worker; check before blaming the worker.

`isError` is set only when the run failed or the request was malformed.

---

## 6. Failure modes

| Symptom | Cause | Action |
| --- | --- | --- |
| `No Freebuff credentials found` | Not logged in, no `CODEBUFF_API_KEY` | `freebuff login` on that machine, or set the key for the server process |
| stdout is garbled / client cannot handshake | A log line reached stdout | Start via `freebuff-dev --mcp` (redirects logging to stderr); never wrap it in a command that echoes to stdout |
| Every edit refused | `target_files` does not match the real path | Paths are resolved against `cwd`; use repo-relative paths and check case on Windows |
| `Unknown tool` | Client called something other than `run_worker_task` | List tools; the server exposes exactly one |
| Task fails repeatedly | Scope too small or task too big | Split it, or widen the target list |

---

## 7. Interactive mode (not for orchestration)

Without `--mcp`, the launcher starts the normal Freebuff TUI in the current directory:

```bash
bash <path-to-this-repo>/cli/bin/freebuff-dev
```

Use it for a human-driven session only. An orchestrator must use `--mcp`: it cannot drive the
TUI, and the TUI has no `target_files` gate.
