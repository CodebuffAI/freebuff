# Poke Code 1000

**Poke Code 1000** is Roblox Tableboard Studios' fork of [Freebuff](https://github.com/CodebuffAI/freebuff), the free coding agent.

### This fork

- **Free and unlimited**: Freebuff Code is free, with a catalog of leading coding models, remote sessions and free cloud VMs. The fork adds no usage caps of its own; Freebuff's own free tier governs volume.
- **Keyless**: sign in with your Freebuff account on first run, no API key to paste.
- **Version**: 1000, the fork's own version marker (Poke Code 1000).
- **Install**: `npm install -g freebuff`, then run `freebuff` in your project.
- **Luau tooling for Roblox**: the tableboard agent, `/luau`, `/poke`, `/ship` and the ship-systems skill (alarm and safety systems) ride in `.opencode/`, along with the speed and smarts rules and the pokecode theme.
- **Track**: this fork tracks [CodebuffAI/freebuff](https://github.com/CodebuffAI/freebuff) directly; the opencode-era fork, with the full fork history and the `opencode-base` branch, lives at [Zephplays134/opencode](https://github.com/Zephplays134/opencode).
- Freebuff's own README lives in [FREEBUFF-README.md](./FREEBUFF-README.md).

### Spec block

```
Poke Code 1000 — Roblox Tableboard Studios' fork of freebuff (Apache-2.0)
version: 1000
free · keyless (Freebuff account sign-in, no API key) · no usage limits added by the fork
install: npm install -g freebuff
addon (.opencode/): tableboard agent · /luau · /poke · /ship · ship-systems skill (alarm and safety systems) · speed rules · smarts rules · pokecode theme
upstream: CodebuffAI/freebuff · opencode era: Zephplays134/opencode
```

### Built-ins

Every built-in extra lives in `.opencode/`, carried over from the opencode era:

- **tableboard agent** (`.opencode/agent/tableboard.md`): Roblox Luau copilot for Tableboard Studios projects.
- **/luau** (`.opencode/command/luau.md`): Roblox-specific code review.
- **/poke** (`.opencode/command/poke.md`): reports the fork's state in one format.
- **/ship** (`.opencode/command/ship.md`): scaffolds Cruise Ship Simulator Luau modules straight from the ship-systems skill architecture.
- **ship-systems skill** (`.opencode/skills/ship-systems/`): Cruise Ship Simulator alarm and safety-system architecture for the Spirit class.
- **speed rules** (`.opencode/rules/speed.md`): batch reads, one-pass multi-file edits, no re-reading unchanged files, terse replies.
- **smarts rules** (`.opencode/rules/smarts.md`): follow the codebase's existing patterns, handle unhappy paths, run tests before claiming done, smallest change that works.
- **pokecode theme** (`.opencode/themes/pokecode.json`): the fork's amber-on-navy look.

### Install

The freebuff CLI installs from npm (free, keyless, no API key):

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

To build the fork's code base from source (it is upstream freebuff plus the addon):

```bash
git clone https://github.com/Zephplays134/freebuff
cd freebuff
bun install
bun run build:freebuff
```

### Quick start

1. Install Freebuff Code: `npm install -g freebuff`, then run `freebuff` in your project.
2. Sign in with your Freebuff account; no API key is needed.
3. Desktop and mobile: [download at freebuff.com/code](https://freebuff.com/code), or continue on the web.

### Information

- **Is it free?** Yes: Freebuff Code is free, with free models, remote sessions and free cloud VMs. The fork adds no caps of its own; Freebuff's own free tier governs usage volume.
- **Do I need an API key?** No: sign in with your Freebuff account on first run.
- **What is in the addon?** The `.opencode/` folder carries the Poke Code addon from the opencode era: the tableboard agent, `/luau`, `/poke` and `/ship`, the ship-systems skill, the speed and smarts rules and the pokecode theme.
- **Does the freebuff CLI read the addon config?** No: the freebuff CLI runs its own free models and does not take the `.opencode/` config; the addon is preserved here from the opencode era, as it is in the opencode fork.
- **What version is this?** Poke Code 1000: the fork's version marker is 1000, carried in the README, the spec block and the description, and freebuff/package.json's version is 1000.0.0.
- **Does the CLI have daily limits?** No: a search across the whole tree found no daily limit, usage, allowance or throttling code in the freebuff CLI's source; there is nothing in the code to remove.
- **Where do real limits live?** On Freebuff's own servers (freebuff-private), not in this code base; no fork edit can reach them. The CLI is keyless (Freebuff account sign-in, no API key) and free, and the fork adds no caps.
- **Whose limits apply?** The CLI's own source carries no limit code: six whole-tree searches (limit, usage, quota, credits, throttling, exceeded, billing, 429 and more) found zero hits, so there is nothing in the code to remove. Freebuff's free tier is governed by Freebuff's own servers. To run on your own quotas instead, connect your own API key (BYOK, `sdk/src/byok.ts`); connected models are separate from Freebuff's included free catalog.
- **How does this relate to the opencode fork?** Zephplays134/opencode holds the same code base with the full fork history and the `opencode-base` branch; this fork tracks CodebuffAI/freebuff directly.
