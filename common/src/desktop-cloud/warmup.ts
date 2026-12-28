// A new Cloud chat's first turn opens on the user's computer, read-only, while the chat moves to
// Cloud (docs/cloud-moving-chats.md, "Warm-up"). Desktop enforces the read-only tools; Cloud
// decides when the turn moves. Shared so both sides speak the same refusal.

/**
 * What the model gets back for a tool that needs the sandbox before there is one: in a warm-up, in a
 * hosted Codex or Claude Code (hosted-cli/vm-executor.ts) and in the Freebuff agent (agent.ts).
 */
export const WARMUP_REFUSAL =
  'The cloud sandbox is still being created and will be ready shortly. This tool has NOT run: until ' +
  'the sandbox is ready you can only read and search the project. This is a startup delay, not a ' +
  'permission problem or a failure. Keep reading or planning, then try this tool again in a few ' +
  'seconds. Do not end the task or report it as blocked because of this.'

/** The answer Desktops before 2026-12-28 give. */
const WARMUP_REFUSAL_BEFORE =
  'Cloud workspace startup is still in progress. This tool has NOT run yet. This is a temporary ' +
  'startup delay, not a permission denial or a task failure. The tool will be available after ' +
  'the workspace is ready. Continue reading or inspecting, then retry this tool in a few seconds. ' +
  'Do not end the task or report that permissions blocked it; Freebuff will continue the run in Cloud.'

/** Whether a tool failed only because there is no sandbox yet, whichever Desktop says so. */
export const isWarmupRefusal = (error: unknown) =>
  error instanceof Error && (error.message === WARMUP_REFUSAL || error.message === WARMUP_REFUSAL_BEFORE)

/** Appended to the warm-up agent's instructions, in every harness. */
export const WARMUP_GUIDANCE = `This task runs in a cloud sandbox that is still being created. Until it is ready you can only read and search. A tool that changes something or runs a program answers that the sandbox is still being created: that is not a failure. Keep reading, then try the change again. Do not end your turn because of it.`

/** What a refused tool answers once the turn is moving to Cloud: the model never runs on. */
export const WARMUP_MOVED = 'This step continues in the cloud workspace, which is ready now.'

/** How long a tool that needs the sandbox waits for it before the agent hears WARMUP_REFUSAL. */
export const WARMUP_HOLD_MS = 15_000

/**
 * A native warm-up turn's journal record of a refused tool (device-harnesses.ts). Never shown:
 * the worker reads it to move the turn to Cloud once the chat has landed there.
 */
export const WARMUP_REFUSED_EVENT = 'warmup_refused'

/** Freebuff's own tools a warm-up may use: they read, ask or show, and change nothing. */
export const WARMUP_THREAD_TOOLS = new Set([
  'suggest_prompts',
  'ask_questions',
  'read_thread_context',
  'reveal_file',
  'terminal_list',
  'terminal_read',
  'preview_snapshot',
  'preview_screenshot',
  'preview_logs',
  'preview_status',
  'preview_wait',
  'sites_list',
  'sites_inspect',
])

/**
 * The Freebuff agent's device tools that only read. `run_terminal_command` is not one: Desktop
 * runs a warm-up command only when it inspects (warmupCommandRefusalReason) and refuses the rest.
 */
export const WARMUP_DEVICE_READ_TOOLS = new Set([
  'end_turn',
  'read_image',
  'read_files',
  'list_directory',
  'glob',
  'code_search',
  'process_list',
  'process_read',
])

/** Whether a warm-up refuses this device tool without looking at its input. */
export function warmupRefusesTool(name: string) {
  return !WARMUP_DEVICE_READ_TOOLS.has(name) && !WARMUP_THREAD_TOOLS.has(name) && name !== 'run_terminal_command'
}
