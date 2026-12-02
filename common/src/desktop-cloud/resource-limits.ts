/** Stable product messages, also used when Desktop imports Cloud history. */
export const CLOUD_RESOURCE_MESSAGE =
  'Your cloud environment has reached its resource limit. Open this chat in the Desktop app to continue locally.'
export const CLOUD_RESOURCE_PENDING =
  'Your cloud environment has reached its resource limit. Your files are being saved for recovery. Open this chat in the Desktop app to continue locally.'
export const CLOUD_RESOURCE_MOVE_REASON =
  'The cloud environment is running low on resources. Continue the same task locally, preserving completed work and checking any interrupted command before retrying it.'
export const CLOUD_RESOURCE_EVENT = 'resource_limit'
/** A limited-access free account past its daily Cloud VM hours (web large-cap.ts `limitedVmS`).
 *  It refuses new turns only: Files, its downloads, a GitHub push and a move to the
 *  computer stay open, and the workspace's card for it offers them. */
export const LIMITED_VM_CAP_MESSAGE =
  'You’ve used today’s 3 Cloud hours. They reset at midnight in your local timezone. Your work stays in this chat: you can still push it to GitHub, download it from Files, or move the chat to your computer with Freebuff Desktop. A plan lifts the limit.'
/** Recognises the cap refusal by its opening, which every wording of it has kept, so
 *  a workspace and a server deployed apart still agree. */
export const isLimitedVmCapMessage = (message: string | null | undefined) =>
  !!message?.startsWith('You’ve used today’s 3 Cloud hours.')
export type CloudResourceKind =
  | 'disk'
  | 'memory'
  | 'cpu'
  | 'processes'
  | 'files'
  | 'time'
export const isCloudResourceMessage = (message: string | null | undefined) =>
  message === CLOUD_RESOURCE_MESSAGE || message === CLOUD_RESOURCE_PENDING

/**
 * Limits a running process hits, not the project itself: a watcher holding too
 * many files open, a burst of processes or threads, a memory spike, a build that
 * kept the CPU busy. The chat's saved copy restores without the processes that
 * tripped it, so the chat may run in Cloud again, at most
 * CLOUD_RESOURCE_RESTARTS_PER_DAY times a day. Only a full disk (the files
 * themselves are the problem) still keeps a chat out of Cloud. Web-only users
 * had no way back from these at all (Lescence, Brendan, 11-04). CPU joined on
 * 11-26: Agent 37 VM chats were held to one CPU (#12044), so ordinary builds
 * stopped about 550 chats for good on 11-25; the daily cap still bounds a miner.
 */
export const CLOUD_RESTARTABLE_RESOURCES: readonly CloudResourceKind[] = ['files', 'processes', 'memory', 'cpu']
export const cloudResourceRestarts = (kind: string | null | undefined) =>
  (CLOUD_RESTARTABLE_RESOURCES as readonly string[]).includes(kind ?? '')
/** Restarts after a restartable trip, per chat per rolling day; past it the chat waits or goes to Desktop. */
export const CLOUD_RESOURCE_RESTARTS_PER_DAY = 3
/** The failed run's error after a restartable trip, for clients that cannot move the chat locally. */
export const CLOUD_RESOURCE_RESTART_MESSAGE =
  'Cloud stopped this turn at a resource limit and saved this chat’s files. Send a message to continue it in Cloud from those files; whatever was running (dev servers, watchers) is not started again.'
/** A send while the restartable trip's copy is still being saved. */
export const CLOUD_RESOURCE_SAVING_MESSAGE =
  'Cloud is still saving this chat’s files after its resource limit. Send again in a few minutes to continue it in Cloud.'
export const CLOUD_RESOURCE_RESTART_LIMIT_MESSAGE =
  `Cloud stopped this chat at a resource limit ${CLOUD_RESOURCE_RESTARTS_PER_DAY} times in the last day, so it can’t restart in Cloud until a day after the first stop. Its files are saved with this chat, and the Freebuff Desktop app can continue it now (open the chat there and choose Local).`

/** Which limit was hit, in plain words, and what usually takes that resource. */
const RESOURCE_EXPLANATIONS: Record<
  CloudResourceKind,
  { what: string; advice: string }
> = {
  disk: {
    what: "Cloud stopped this turn because the project's disk is almost full (under 2 GB free).",
    advice:
      'Build output and large folders such as node_modules usually take the space; remove what you no longer need before running this project in Cloud again.',
  },
  memory: {
    what: 'Cloud stopped this turn because its computer ran out of memory.',
    advice:
      'A dev server, build or test run that keeps growing is the usual cause; stop it, or split the task into smaller steps, before running this project in Cloud again.',
  },
  cpu: {
    what: 'Cloud stopped this turn because the project kept the CPU fully busy for 20 minutes without a break.',
    advice:
      'A runaway build, loop or background job is the usual cause; stop it before running this project in Cloud again.',
  },
  processes: {
    what: 'Cloud stopped this turn because the project is running too many processes.',
    advice:
      'Dev servers and watchers left running are the usual cause; stop the ones you no longer need before running this project in Cloud again.',
  },
  files: {
    what: 'Cloud stopped this turn because a process has too many files open.',
    advice:
      'A file watcher over a huge folder is the usual cause; stop it before running this project in Cloud again.',
  },
  time: {
    what: 'Cloud stopped this turn because it passed the two-hour limit for one turn.',
    advice: 'Send the work as smaller steps.',
  },
}

/**
 * The runner's last reading of the chat's resources (its `ResourceUsage`), as
 * far as the transcript note uses it. Every field is optional: a stop found in
 * an error message may come before any reading.
 */
export type CloudResourceReading = {
  available?: number
  memory?: number
  memoryInactiveFile?: number
  memoryLimit?: number
  pids?: number
  pidLimit?: number
  projectPids?: number
  projectPidLimit?: number
  fdPercent?: number
  fdComm?: string
}

const count = (value: number) => Math.round(value).toLocaleString('en-US')
const gigabytes = (bytes: number) => {
  const value = bytes / 1024 ** 3
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} GB`
}
const finite = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/**
 * The limit and how much of it was in use, in one sentence, so a note never
 * says only "a resource limit": users could not tell a watcher from a full
 * disk, or how far over they were. Usage below half the limit (an OOM kill
 * has already freed the memory, a fork failure the processes) is left out
 * rather than shown next to a limit it seems not to reach.
 */
export function cloudResourceUsage(
  kind: CloudResourceKind,
  reading: CloudResourceReading | null | undefined,
): string | null {
  if (!reading) return null
  if (kind === 'disk')
    return finite(reading.available) ? `At the last check it had ${gigabytes(reading.available)} free.` : null
  if (kind === 'memory') {
    const limit = reading.memoryLimit
    if (!finite(limit) || limit === 0) return null
    const used = finite(reading.memory) ? Math.max(0, reading.memory - (reading.memoryInactiveFile ?? 0)) : 0
    return used >= limit / 2
      ? `Its memory limit is ${gigabytes(limit)}, and ${gigabytes(used)} was in use at the last check.`
      : `Its memory limit is ${gigabytes(limit)}.`
  }
  if (kind === 'processes') {
    // The chat and its project each have a cap; name the one nearer its limit,
    // which is the one that stopped the turn (a chat's own cap is a quarter of
    // its project's, so naming the project's quoted a limit never reached).
    const share = (used: number | undefined, limit: number | undefined) =>
      finite(limit) && limit > 0 ? (finite(used) ? used : 0) / limit : -1
    const project = share(reading.projectPids, reading.projectPidLimit) >= share(reading.pids, reading.pidLimit)
    const limit = project ? reading.projectPidLimit : reading.pidLimit
    const used = project ? reading.projectPids : reading.pids
    if (!finite(limit) || limit === 0) return null
    return finite(used) && used >= limit / 2
      ? `Its limit is ${count(limit)} processes and threads, and ${count(used)} were running at the last check.`
      : `Its limit is ${count(limit)} processes and threads.`
  }
  if (kind === 'files') {
    if (!finite(reading.fdPercent) || reading.fdPercent === 0) return null
    // A process name from the user's VM: keep it to a short, plain token.
    const name = (reading.fdComm ?? '').replace(/[^\w.+@:-]/g, '').slice(0, 32)
    return `At the last check ${name ? `the process “${name}”` : 'one process'} had ${Math.min(100, Math.round(reading.fdPercent))}% of its open-file limit in use.`
  }
  return null
}

/**
 * Where the files went, for a run whose client cannot move it to this computer
 * (web). Recovery takes the chat's files out of Cloud into a copy only Desktop
 * reads; a new Cloud chat starts from the project's source, not from them, and
 * deleting the chat purges the copy. "Your files are saved" alone sent web users
 * to a new chat that was empty (2026-10-28).
 */
export const CLOUD_RESOURCE_FILES_WHERE =
  'They stay with this chat, and the Freebuff Desktop app can continue from them on your computer (open the chat there and choose Local). A new chat starts from your project, not from these files, and deleting this chat deletes them.'

/** Where the files went after a restartable trip (`cloudResourceRestarts`). */
export const CLOUD_RESOURCE_RESTART_WHERE =
  'Send a message here to continue this chat in Cloud from them; whatever was running is not started again. The Freebuff Desktop app can also continue them on your computer (open the chat there and choose Local).'

/**
 * The transcript note written next to a resource-limit failure: which limit,
 * whether the files are already safe, what to clean up. CLOUD_RESOURCE_MESSAGE
 * itself stays the fixed sentence Desktop builds compare against
 * (`isCloudResourceMessage`), so the explanation travels as a text event.
 * `movesLocally` is false when the run's client cannot continue it locally.
 */
export function cloudResourceExplanation(
  kind: CloudResourceKind,
  recovered: boolean,
  movesLocally = true,
  reading?: CloudResourceReading | null,
): string {
  const { advice } = RESOURCE_EXPLANATIONS[kind]
  const usage = cloudResourceUsage(kind, reading)
  const what = usage ? `${RESOURCE_EXPLANATIONS[kind].what} ${usage}` : RESOURCE_EXPLANATIONS[kind].what
  const files = recovered
    ? 'Your files are saved.'
    : 'Your files are being saved for recovery; this can take a few minutes.'
  if (movesLocally) return `${what} ${files} ${advice}`
  return cloudResourceRestarts(kind)
    ? `${what} ${files} ${CLOUD_RESOURCE_RESTART_WHERE} ${advice}`
    : `${what} ${files} ${CLOUD_RESOURCE_FILES_WHERE} ${advice}`
}
