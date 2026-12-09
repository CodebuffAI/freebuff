# Poke Code 1000

**Poke Code 1000** is Roblox Tableboard Studios' fork of [opencode](https://github.com/anomalyco/opencode), the open source coding agent. The repo keeps the freebuff name; the core is opencode.

### This fork

- **Keyless, live**: opencode reads the `.opencode/` config, so the `jenslys/opencode-gemini-auth` plugin gives Google-account sign-in on first run, no API key to paste.
- **Free and unlimited, live**: no usage limits added by the fork; your Google account's own Gemini quotas apply.
- **Gemini 3.8 Flash everywhere, live**: the default model, small model and every agent and command run `google/gemini-3.8-flash`, with warming on so the model cache stays hot between turns.
- **Luau tooling for Roblox**: the tableboard agent, `/luau`, `/poke`, `/ship`, the ship-systems skill (alarm and safety systems), the speed and smarts rules, the pokecode theme and luau-lsp wired for `.luau` and `.lua`.
- **Version**: 1000, the fork's own version marker (Poke Code 1000).
- **Track**: main tracks the opencode base (upstream dev; the backup branch is `opencode-base` at [Zephplays134/opencode](https://github.com/Zephplays134/opencode)). The freebuff core this repo carried earlier is preserved in history (through commit fe76772) and at [CodebuffAI/freebuff](https://github.com/CodebuffAI/freebuff).
- Freebuff's own README is kept as [FREEBUFF-README.md](./FREEBUFF-README.md); the opencode base README with the fork sections is kept as [OPCODE-README.md](./OPCODE-README.md).

### Spec block

```
Poke Code 1000 — Roblox Tableboard Studios' fork of opencode
version: 1000
free · keyless (Google sign-in via jenslys/opencode-gemini-auth, no API key) · no usage limits added by the fork (your Google quotas apply)
model: google/gemini-3.8-flash everywhere · warming on
install: npm install -g @opencode/cli
addon (.opencode/, live config): tableboard agent · /luau · /poke · /ship · ship-systems skill (alarm and safety systems) · speed rules · smarts rules · pokecode theme · luau-lsp
core: opencode (upstream dev) · freebuff core era: preserved in history and at CodebuffAI/freebuff
```

### Built-ins

Every built-in extra lives in `.opencode/` and is live config on the opencode core:

- **tableboard agent** (`.opencode/agent/tableboard.md`): Roblox Luau copilot for Tableboard Studios projects.
- **/luau** (`.opencode/command/luau.md`): Roblox-specific code review.
- **/poke** (`.opencode/command/poke.md`): reports the fork's state in one format.
- **/ship** (`.opencode/command/ship.md`): scaffolds Cruise Ship Simulator Luau modules straight from the ship-systems skill architecture.
- **ship-systems skill** (`.opencode/skills/ship-systems/`): Cruise Ship Simulator alarm and safety-system architecture for the Spirit class.
- **speed rules** (`.opencode/rules/speed.md`): batch reads, one-pass multi-file edits, no re-reading unchanged files, terse replies.
- **smarts rules** (`.opencode/rules/smarts.md`): follow the codebase's existing patterns, handle unhappy paths, run tests before claiming done, smallest change that works.
- **pokecode theme** (`.opencode/themes/pokecode.json`): the fork's amber-on-navy look, set in `.opencode/tui.json`.

### Install

```bash
npm install -g @opencode/cli
cd ~/my-project
opencode
```

Sign in with your Google account on first run; no API key is needed (the keyless plugin in `.opencode/opencode.jsonc` handles it).

To run the fork from source:

```bash
git clone https://github.com/Zephplays134/freebuff
cd freebuff
bun install
bun run dev
```

### Information

- **Is it free?** Yes: no caps are added by the fork, and your Google account's own Gemini quotas govern volume.
- **Do I need an API key?** No: sign in with your Google account on first run.
- **Why the opencode core?** opencode reads the `.opencode/` config, so the Poke addon is live, not just preserved: keyless Google sign-in, Gemini 3.8 Flash everywhere, warming and the Luau tooling all take effect. The freebuff core ran its own free models and ignored that config.
- **Where did the freebuff core go?** In this repo's history (through commit fe76772), on the `opencode-base` backup branch, and at CodebuffAI/freebuff upstream; FREEBUFF-README.md is kept for reference.
- **What version is this?** Poke Code 1000: the fork's version marker is 1000, carried in the README, the spec block and the description.
- **Where is Safety Mark 58?** Not in this fork; it lives in the separate Tableboard Mark-LI repo.
