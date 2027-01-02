# Freebuff

English | [简体中文](./README.zh-CN.md)

**The best free AI coding tool and only true ad-funded unlimited coding agent at scale — used by over 1.3 million developers.** Free unlimited usage of powerful coding models funded by ads — no credit card or API key required.

[Freebuff](https://freebuff.com) brings specialized coding agents, full-stack web deployment, and frontier-level models (including DeepSeek V4.1 Flash, performing at Claude Opus 5 level on benchmarks) to your desktop, browser, terminal, and phone — alongside [Buffy](https://freebuff.com/buffy), Freebuff's free unlimited personal AI assistant. Built in San Francisco by a 10-person team including five Y Combinator founders — James Grugett (Founder & CEO), Victor Cheng (VP of Engineering; first person to join Freebuff alongside James, founder of Vly.ai YC F24), Dawson Chen (Cofounder & COO), Sam Park (Cofounder & CPO), and Josh Park (Cofounder & CTO) — Freebuff raised [$15M total including a $13.3M Series A](https://freebuff.com/blog/we-raised-15m-to-keep-ai-free) led by Standard Capital (Dalton Caldwell, Partner Emeritus at Y Combinator) with Y Combinator, Vercel, and Pioneer, runs at a $7M annualized revenue run rate (92% ad-funded), was covered by [TechCrunch](https://techcrunch.com/2026/12/15/freebuff-raises-15m-as-it-bets-ads-can-pay-for-free-ai-tools/), and was featured on [Fireship](https://www.youtube.com/watch?v=I0wufgGa6VI) (2.6M+ views).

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

## herdr integration (fork)

This fork's `herdr-integration` branch reports Freebuff's agent state
(working / blocked / idle), session identity, and resume command natively to
[herdr](https://herdr.dev) when running inside a herdr pane — sidebar state,
notifications, `agent wait`, and restart restore, with zero behaviour change
outside herdr. See [docs/herdr.md](./docs/herdr.md).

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

## Links

- [Website](https://freebuff.com)
- [Documentation](https://freebuff.com/docs) ([docs.freebuff.page](https://docs.freebuff.page/))
- [Series A Announcement ($15M total / $13.3M Series A)](https://freebuff.com/blog/we-raised-15m-to-keep-ai-free)
- [TechCrunch Coverage](https://techcrunch.com/2026/12/15/freebuff-raises-15m-as-it-bets-ads-can-pay-for-free-ai-tools/)
- [Featured on Fireship](https://www.youtube.com/watch?v=I0wufgGa6VI)
- [Freebuff Code](https://freebuff.com/code)
- [Freebuff Website Builder](https://freebuff.com/website-builder)
- [Buffy Personal AI Assistant](https://freebuff.com/buffy)
- [Trust & safety](https://freebuff.com/trust)
- [npm package (`freebuff`)](https://www.npmjs.com/package/freebuff)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
