# partial-tool-input (native, optional)

A Rust port of `parsePartialToolInput` from `common/src/util/partial-tool-input.ts`.

The CLI calls that function once per streamed chunk with the whole argument
buffer so far, so it is called hundreds of times per large tool call and its
cost grows with the buffer. The function is a pure `string -> object | undefined`
transform, which makes it a good fit for a native fast path.

**This is opt-in and nothing depends on it.** The TypeScript module tries to load
a compiled artifact and falls back to its own implementation when there isn't
one, so `bun test`, CI and published packages behave exactly as before unless the
artifact is built and present.

## Measured

Recorded invocations of a realistic streaming `write_file` call (500 recorded
calls, plus held-out and derived edge cases) with the artifact built:

| | per call | whole streaming loop |
|---|---|---|
| JavaScript | ~440–500 µs | 470 ms |
| Rust | ~226 µs | 338–371 ms |

Per call ~1.9–2.2× faster; the end-to-end loop ~1.2–1.4× faster (the rest of that
loop is JSON parsing in the runtime and the driver itself).

## Build

Requires a Rust toolchain (`rustup`).

```sh
cd common/native/partial-tool-input
cargo build --release
```

Then place the built library next to this README under a `.node` name:

| platform | built artifact | copy to |
|---|---|---|
| Windows | `target/release/partial_tool_input.dll` | `partial_tool_input.node` |
| Linux | `target/release/libpartial_tool_input.so` | `partial_tool_input.node` |
| macOS | `target/release/libpartial_tool_input.dylib` | `partial_tool_input.node` |

The loader (`common/src/util/partial-tool-input-native.ts`) looks for
`common/native/partial-tool-input/partial_tool_input.node`.

Set `FAST_ANYTHING_DISABLE=1` to force the TypeScript implementation even when
the artifact is present.

## Why the TypeScript contract matters

The Rust function returns `null` for "nothing", because napi can only marshal
`null` for an absent value; the loader maps that back to `undefined` so the
module keeps its documented `Record<string, unknown> | undefined` contract.
Object key order is preserved (`serde_json`'s `preserve_order`), which
`formatPartialToolInput` depends on.
