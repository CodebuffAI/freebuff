# Freebuff

English | [简体中文](./README.zh-CN.md)

**The largest free AI coding agent, used by over a million developers.** Free unlimited usage of powerful coding models funded by ads — no subscription, credit card, or API key required.

[Freebuff](https://freebuff.com) brings specialized coding agents, full-stack web deployment, and frontier-level models (including DeepSeek V4.1 Flash, performing at Claude Opus 5 level on benchmarks) to your desktop, browser, terminal, and phone — alongside [Buffy](https://freebuff.com/buffy), Freebuff's free unlimited personal AI assistant. Built by the team behind [Codebuff](https://codebuff.com) and backed by Y Combinator.

## Choose your Freebuff

| Product | What it does | Get started |
| --- | --- | --- |
| **Freebuff Desktop** | Run parallel coding agents locally on macOS, Windows, and Linux | [Download Freebuff Desktop](https://freebuff.com) |
| **Freebuff Code & CLI** | Code from desktop, phone, or any terminal beside your editor (`npm install -g freebuff`) | [Explore Freebuff Code](https://freebuff.com/code) |
| **Freebuff Browser Workspace** | Code, build and deploy apps, and chat with AI in your browser with zero install | [Open in browser](https://freebuff.com/app) |
| **Freebuff Website & App Builder** | Build and host full-stack apps and websites for free with sign-in and a built-in database | [Build a website](https://freebuff.com/website-builder) |
| **Freebuff Chat** | Research, plan, and create editable docs, spreadsheets, dashboards, and slide decks | [Start a chat](https://freebuff.com/chat) |
| **Buffy by Freebuff** | Free unlimited personal AI assistant that orders, books, replies, and follows up across Gmail, Calendar, Slack, Notion, and GitHub | [Meet Buffy](https://freebuff.com/buffy) |

The Freebuff apps for iOS and Android let you follow and continue your chats from your phone, including chats running on your computer while Freebuff Desktop is open: download on the [App Store](https://apps.apple.com/us/app/freebuff/id6808416358) or [Google Play](https://play.google.com/store/apps/details?id=com.freebuff.app).

## Quick start

Run Freebuff in any project from your terminal:

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

Then describe what you want. Freebuff finds the relevant files, makes changes, and runs the checks that matter for your project. See the full [Freebuff documentation](https://freebuff.com/docs) ([docs mirror](https://docs.freebuff.page/)) for desktop, CLI, GitHub, skills, MCP servers, and deployment guides.

## How Freebuff compares

| Capability | Freebuff | Subscription IDE / CLI agents (Cursor, Claude Code, GitHub Copilot) | BYOK open-source CLI agents (Cline, OpenCode, Aider) | Hosted app builders (Bolt.new, Lovable, Replit) |
| --- | --- | --- | --- | --- |
| **Included coding models** | Free unlimited usage funded by ads — no credit card or API key | Monthly per-seat subscription or usage metering | Bring your own API key or local model | Monthly subscription or message caps |
| **Surfaces** | Desktop (macOS, Windows, Linux), terminal CLI, browser workspace, iOS & Android | IDE or terminal only | IDE extension or terminal only | Browser only |
| **Full-stack hosting & deploy** | Built-in preview, production deploy, domains, auth, and database ([publish docs](https://freebuff.com/docs/publish)) | External hosting required | External hosting required | Built-in hosting behind paid tiers |
| **Parallel agents & isolation** | Native git worktrees, cloud VMs, and cloud browsers | Varies by tool | Manual setup | Cloud workspace |
| **Existing tools & accounts** | Run locally installed Claude Code & Codex tabs, connect ChatGPT subscription, or use MCP servers | Provider-locked | Multi-provider via your API keys | Platform-locked |

## Models

Freebuff includes a curated catalog of leading coding models for free unlimited use in the regular picker:

| Model | Access | Best for |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | Free unlimited | DeepSeek V4.1 Flash at full speed, 1M context; performs at Claude Opus 5 level on benchmarks |
| **DeepSeek V4.1 Flash** | Free unlimited | The same DeepSeek model at a steady speed, 1M context |
| **DeepSeek V4.1 Flash Efficient** | Free unlimited | The same DeepSeek model in efficient mode; default in Chat mode |
| **Solar Pro 4** | Free unlimited | Upstage's larger, stronger model; 500K context, text only |
| **Solar Mini 4.5** | Free unlimited | Upstage's fast, compact model; 500K context, text only |
| **Beam 1.0**, **Glyph Cluster**, and **Nemotron 3.5 Lightning** | Free unlimited | Free experimental models; 256K context |

**Gemini 3.1 Flash Lite** powers specialist tasks such as file finding and research behind the scenes rather than appearing in the main picker. Models may serve from a quantized (`Q8_0`) build.

Freebuff Desktop can also run locally installed Claude Code and Codex agents in tabs using your existing provider account, or connect your ChatGPT subscription or own API keys; those connected models are separate from Freebuff's included free catalog.

## How Freebuff works

Freebuff uses 9 specialized subagents instead of sending every task through one model and one prompt. Depending on the task, agents gather context, plan, edit or research, run tools, and review the result.

- **Codebase context** — File-finding agents map the relevant parts of a project before editing.
- **Implementation and review** — Agents divide work, make changes, run commands, and review their own diffs with per-turn undo.
- **Research and browser use** — Agents investigate documentation and test applications in a real browser.
- **Parallel local work** — Desktop isolates concurrent agents in separate git worktrees.
- **Built-in hosting** — The browser workspace and website builder provide sandboxes, live previews, and one-click publishing with auth and database support.

## Free unlimited access

Freebuff is completely free and unlimited in every country, funded by ads inside the app: no subscription, credit card, or API key is required.

Freebuff shows any model-specific data-use notice in the picker before you start.

<!-- BEGIN GENERATED FREEBUFF DATA USE -->

**Is my data used to train AI?** Some models and features collect limited data for advertising, AI training, and sharing or selling with third parties.

**How is my data used and stored?** Freebuff uses your messages, agent traces, and files to run the service and respond to your requests. We may analyze this data, and how you use the app, to personalize ads and train ad models. We do not give separately uploaded files, project files, or connected repositories to advertising providers. Restricted partners may evaluate repositories you connect to Freebuff Cloud, but cannot otherwise use, broadly share, or train on them. See the Privacy Policy for details.

**Does Freebuff read files outside my project?** No, with a few exceptions, such as files an agent reads in the conversation, files you share, and settings like your agent instructions and skills. See the Privacy Policy for details.

See the [Privacy Policy](https://freebuff.com/privacy-policy) for complete details.

<!-- END GENERATED FREEBUFF DATA USE -->

## Contributing

Freebuff is a TypeScript monorepo built with Bun. Contributions to the products, agents, tools, documentation, and underlying runtime are welcome.

Local development requires Docker and a configured `.env.local`; see the
[Contributing Guide](./CONTRIBUTING.md) before starting the services.

```bash
git clone https://github.com/CodebuffAI/freebuff.git
cd freebuff
bun install
bun up
```

Start the CLI separately with:

```bash
bun dev
```

See the [Contributing Guide](./CONTRIBUTING.md), [development guide](./docs/development.md), and [testing guide](./docs/testing.md) for environment setup and the checks to run before opening a pull request.

## Agent framework

Freebuff runs on the open multi-agent framework in this repository. The framework handles orchestration, tools, and the SDK. To build custom agents or embed them in another application, see the [agents and tools guide](./docs/agents-and-tools.md) and [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk).

## Unified multi-function agent

This repository also bundles a unified agent entrypoint (`agent.py`) that combines:

- **code** — Freebuff coding agent (TypeScript CLI, LLM via OpenRouter/Codebuff)
- **chat/hermes** — Hermes Agent (general-purpose agent, OpenRouter-backed)
- **scan/osint** — User Scanner (OSINT username/email scanner)
- **gateway** — Hermes gateway (Telegram/Discord/Slack/etc.)

Run any capability:

```bash
python3 agent.py setup        # once: bootstrap Hermes' pm env (stages uv + Python 3.14)
python3 agent.py code --help  # Freebuff coding CLI (bun)
python3 agent.py chat         # Hermes interactive agent (OpenRouter)
python3 agent.py scan --help  # User Scanner
python3 agent.py gateway --help  # Hermes messaging gateway (python -m gateway.run)
```

Set `OPENROUTER_API_KEY` (and optionally `CODEBUFF_API_KEY`) in a `.env` file at the repo root. See `.env.example`.

Hermes' core dependencies are gated on Python >= 3.14, so the system Python
(3.12) cannot run it. `python3 agent.py setup` runs
`vendor/hermes-agent/setup-hermes.sh`, which stages a pinned `uv` and a
Python 3.14 interpreter under `~/.hermes/tools/` and installs the hash-verified
dependency set. `agent.py` then auto-detects that interpreter for
`chat`/`hermes`/`gateway`. If the launcher step prints
"launcher publication failed", the tools are still usable through `agent.py`.

Notes:
- Hermes still needs a model provider: set `OPENROUTER_API_KEY` (or run
  `hermes model` / `hermes auth add` inside its env) before `chat`/`gateway`.
- Bundled `cua-driver` (computer-use) is optional and needs `libX11`; it is
  skipped on headless machines without affecting the rest.
- The `hermes` shell command refuses to run when the checkout is reached
  through a symlinked path; `agent.py` invokes `cli.py` directly instead.

## Links

- [Website](https://freebuff.com)
- [Documentation](https://freebuff.com/docs) ([docs.freebuff.page](https://docs.freebuff.page/))
- [Freebuff Code](https://freebuff.com/code)
- [Freebuff Website Builder](https://freebuff.com/website-builder)
- [Buffy Personal AI Assistant](https://freebuff.com/buffy)
- [Trust & safety](https://freebuff.com/trust)
- [npm package (`freebuff`)](https://www.npmjs.com/package/freebuff)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
