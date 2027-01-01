import type { CodebuffClient } from './client'
import type { RunOptions, CodebuffClientOptions } from './run'
import type { RunState } from './run-state'

export type TeamRunTask = {
  /** Caller-chosen id, returned with the result for matching. */
  id: string
  run: RunOptions & CodebuffClientOptions
}

export type TeamRunResult =
  | { id: string; ok: true; runState: RunState }
  | { id: string; ok: false; error: unknown }

export type RunTeamOptions = {
  /** How many runs may be in flight at once. Defaults to all tasks. */
  maxConcurrency?: number
  /** Aborting this signal aborts every task still running. */
  signal?: AbortSignal
}

/**
 * Run several independent agents at the same time, in the same working
 * directory. Each task gets its own RunState. Results keep the input order.
 * A failure in one task does not cancel the others; it is returned in that
 * task's result with `ok: false`.
 */
export async function runTeam(
  client: CodebuffClient,
  tasks: TeamRunTask[],
  options: RunTeamOptions = {},
): Promise<TeamRunResult[]> {
  const results = new Array<TeamRunResult>(tasks.length)
  if (tasks.length === 0) return results

  const limit = Math.max(
    1,
    Math.min(options.maxConcurrency ?? tasks.length, tasks.length),
  )
  const parentSignal = options.signal
  let nextIndex = 0

  const runOne = async (task: TeamRunTask): Promise<TeamRunResult> => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (parentSignal?.aborted) controller.abort()
    else parentSignal?.addEventListener('abort', abort, { once: true })
    const taskSignal = task.run.signal
    const taskAbort = () => controller.abort()
    if (taskSignal?.aborted) controller.abort()
    else taskSignal?.addEventListener('abort', taskAbort, { once: true })

    try {
      if (controller.signal.aborted) {
        throw new DOMException('The run was aborted', 'AbortError')
      }
      const runState = await client.run({
        ...task.run,
        signal: controller.signal,
      })
      return { id: task.id, ok: true, runState }
    } catch (error) {
      return { id: task.id, ok: false, error }
    } finally {
      parentSignal?.removeEventListener('abort', abort)
      taskSignal?.removeEventListener('abort', taskAbort)
    }
  }

  const worker = async () => {
    while (true) {
      const index = nextIndex++
      const task = tasks[index]
      if (!task) return
      results[index] = await runOne(task)
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()))
  return results
}
