# Freebuff

**The largest free AI coding agent, used by over a million developers.** Free unlimited usage of powerful coding models funded by ads — no subscription, no credit card, no API key. Start in seconds.

An AI coding agent that runs in your terminal, on [Desktop](https://freebuff.com) (macOS, Windows, Linux), in your [browser](https://freebuff.com/app), and on [iOS](https://apps.apple.com/us/app/freebuff/id6808416358) and [Android](https://play.google.com/store/apps/details?id=com.freebuff.app) — describe what you want, and Freebuff edits your code, runs commands, tests changes, and deploys full-stack apps with [Freebuff Website Builder](https://freebuff.com/website-builder).

## Install

```bash
npm install -g freebuff
```

## Usage

```bash
cd ~/my-project
freebuff
```

### Older Intel Macs (without AVX2)

The npm launcher automatically switches to the `darwin-x64-baseline` build if
the standard Intel binary exits with an illegal-instruction error (`SIGILL`).
To select that build before the first launch:

```bash
FREEBUFF_BINARY_TARGET=darwin-x64-baseline freebuff
```

For manual installation, download `freebuff-darwin-x64-baseline.tar.gz` from the
[Freebuff CLI releases](https://github.com/CodebuffAI/codebuff-community/releases?q=freebuff-v)
and keep the extracted `freebuff` binary and `tree-sitter.wasm` together.

### Termux (Android, arm64)

`npm install -g freebuff` works in [Termux](https://termux.dev) on arm64
phones: the launcher downloads the `android-arm64` build, a musl binary
bundled with its loader and libraries (Termux's bionic libc cannot run the
glibc Linux build).

## Why Freebuff?

**Free unlimited usage of frontier-level models** — Freebuff's default free model, DeepSeek V4.1 Flash, performs at Claude Opus 5 level on benchmarks (74.2 vs 74.0 on DeepSWE v1.1). The regular CLI picker includes DeepSeek V4.1 Flash Fast, DeepSeek V4.1 Flash, DeepSeek V4.1 Flash Efficient, Solar Pro 4, Solar Mini 4.5, Beam 1.0, Nemotron 3.5 Lightning, and Glyph Cluster for free unlimited use.

**Fast** — 5–10× speed up. 3–5× tokens per second compared to Claude, plus context gathering in seconds.

**Loaded** — 9 specialized subagents including codebase file-picking, code review, web research, and browser testing.

**Full-stack & multi-platform** — Use the same free account in your terminal, [Desktop](https://freebuff.com/code), [browser workspace](https://freebuff.com/app), [Website Builder](https://freebuff.com/website-builder), and [Buffy personal AI assistant](https://freebuff.com/buffy).

## FAQ

**How can it be free?** Freebuff is supported by ads. Advertisers pay for the models so developers get free unlimited usage with no credit card, subscription, or API key.

**What models do you use?** The regular picker includes DeepSeek V4.1 Flash Fast, DeepSeek V4.1 Flash, DeepSeek V4.1 Flash Efficient, Solar Pro 4, Solar Mini 4.5, Beam 1.0, Nemotron 3.5 Lightning, and Glyph Cluster for free unlimited use. Run `/model` in the CLI to see the current picker. Models may serve from a quantized (`Q8_0`) build.

**Which countries is Freebuff available in?** All countries worldwide. See [freebuff.com](https://freebuff.com) and the [documentation](https://freebuff.com/docs) for details.

<!-- BEGIN GENERATED FREEBUFF DATA USE -->

**Is my data used to train AI?** Some models and features collect limited data for advertising, AI training, and sharing or selling with third parties.

**How is my data used and stored?** Freebuff uses your messages, agent traces, and files to run the service and respond to your requests. We may analyze this data, and how you use the app, to personalize ads and train ad models. We do not give separately uploaded files, project files, or connected repositories to advertising providers. Restricted partners may evaluate repositories you connect to Freebuff Cloud, but cannot otherwise use, broadly share, or train on them. See the Privacy Policy for details.

**Does Freebuff read files outside my project?** No, with a few exceptions, such as files an agent reads in the conversation, files you share, and settings like your agent instructions and skills. See the Privacy Policy for details.

See the [Privacy Policy](https://freebuff.com/privacy-policy) for complete details.

<!-- END GENERATED FREEBUFF DATA USE -->

## Links

- [Website](https://freebuff.com)
- [Documentation](https://freebuff.com/docs) ([docs.freebuff.page](https://docs.freebuff.page/))
- [Freebuff Code](https://freebuff.com/code)
- [Freebuff Website Builder](https://freebuff.com/website-builder)
- [Buffy Personal AI Assistant](https://freebuff.com/buffy)
- [Trust & safety](https://freebuff.com/trust)
- [GitHub](https://github.com/CodebuffAI/freebuff)
