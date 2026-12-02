/**
 * Keep stdout for ACP JSON-RPC only.
 *
 * `serveAcp` gives `process.stdout` to the newline-delimited JSON transport, so
 * any other write there corrupts the protocol stream and the host drops the
 * connection. The CLI logger already writes to its log file and OpenTUI never
 * mounts on this path, which leaves `console`: `log`, `info`, `debug`, `trace`,
 * `dir` and `table` all default to stdout (`warn` and `error` are already
 * stderr).
 *
 * Installed at the top of the `--acp` branch in index.tsx, before auth,
 * analytics, direnv or config work can log — not only once the transport
 * exists, or a stray debug line from startup is already on the wire.
 *
 * `process.stdout.write` itself is deliberately not patched: the transport
 * writes through it, so redirecting it would redirect the protocol.
 */
let installed = false

export function redirectConsoleToStderr(): void {
  if (installed) return
  installed = true
  const toStderr = (...args: unknown[]) => console.error(...args)
  console.log = toStderr
  console.info = toStderr
  console.debug = toStderr
  console.trace = toStderr
  console.dir = toStderr
  console.table = toStderr
}
