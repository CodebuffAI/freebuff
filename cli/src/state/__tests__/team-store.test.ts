import { describe, expect, test } from 'bun:test'

import {
  createTeamStore,
  type PersistedTeamState,
  type TeamAgent,
  type TeamAgentRunContext,
  type TeamAgentRunResult,
  type TeamGoal,
  type TeamMemoryEntry,
  type TeamPersistence,
  type TeamStoreDeps,
  type RetryTimer,
} from '../team-store'

type PendingTimer = {
  id: number
  delayMs: number
  callback: () => void
  cancelled: boolean
}

function createHarness(options?: {
  loaded?: Partial<PersistedTeamState> | null
  runAgent?: (context: TeamAgentRunContext) => Promise<TeamAgentRunResult>
  maxRetries?: number
  retryDelayMs?: number
}) {
  const saves: PersistedTeamState[] = []
  const timers: PendingTimer[] = []
  let nextTimerId = 0
  let now = 1000

  const persistence: TeamPersistence = {
    load: () => options?.loaded ?? null,
    save: (state) => {
      saves.push(
        JSON.parse(JSON.stringify(state)) as PersistedTeamState,
      )
    },
  }

  const runCalls: TeamAgentRunContext[] = []
  const runAgent =
    options?.runAgent ??
    (async () => ({ ok: true as const, finalOutput: 'done work' }))

  const deps: TeamStoreDeps = {
    persistence,
    runAgent: async (context) => {
      runCalls.push(context)
      return runAgent(context)
    },
    now: () => now,
    setTimer: (callback, delayMs): RetryTimer => {
      const timer: PendingTimer = {
        id: nextTimerId++,
        delayMs,
        callback,
        cancelled: false,
      }
      timers.push(timer)
      return {
        cancel: () => {
          timer.cancelled = true
        },
      }
    },
    retryDelayMs: options?.retryDelayMs ?? 50,
    maxRetries: options?.maxRetries ?? 1,
    getAgentType: () => 'test-agent',
  }

  const store = createTeamStore(deps)
  const settle = async () => {
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const tick = (predicate?: (timer: PendingTimer) => boolean) => {
    const timer = timers.find(
      (entry) =>
        !entry.cancelled && (!predicate || predicate(entry)),
    )
    expect(timer).toBeDefined()
    timer!.cancelled = true
    timer!.callback()
  }
  const advance = (ms: number) => {
    now += ms
  }

  return {
    ...store,
    saves,
    timers,
    runCalls,
    settle,
    tick,
    advance,
    setNow: (value: number) => {
      now = value
    },
  }
}

function restoredAgent(overrides?: Partial<TeamAgent>): TeamAgent {
  return {
    id: 'agent-3',
    name: 'saved agent',
    goalId: 'goal-2',
    goal: 'saved goal',
    status: 'running',
    createdAt: 10,
    output: 'partial',
    log: [],
    agentType: 'test-agent',
    ...overrides,
  }
}

function restoredGoal(overrides?: Partial<TeamGoal>): TeamGoal {
  return {
    id: 'goal-2',
    text: 'saved goal',
    status: 'active',
    createdAt: 10,
    agentId: 'agent-3',
    ...overrides,
  }
}

describe('createTeamStore', () => {
  test('restores persisted state, fails interrupted agents and keeps ids unique', async () => {
    const memory: TeamMemoryEntry = {
      goalId: 'goal-2',
      agentId: 'agent-3',
      goal: 'saved goal',
      status: 'done',
      summary: 'old result',
      finishedAt: 20,
    }
    const h = createHarness({
      loaded: {
        agents: [restoredAgent()],
        goals: [restoredGoal()],
        memory: [memory],
      },
    })

    const [restored] = h.useTeamStore.getState().agents
    expect(restored.status).toBe('error')
    expect(restored.error).toBe('The CLI closed before this agent finished.')
    expect(restored.finishedAt).toBe(1000)
    expect(h.getMemory()).toEqual([memory])

    const goal = h.useTeamStore.getState().createGoal('fresh goal')
    expect(goal.id).toBe('goal-3')
    h.useTeamStore.getState().startGoalAgent(goal.id)
    await h.settle()
    expect(h.useTeamStore.getState().agents.at(-1)?.id).toBe('agent-4')
    expect(h.saves.at(-1)?.goals.map((entry) => entry.id)).toEqual([
      'goal-2',
      'goal-3',
    ])
  })

  test('persists streamed output and logs through the debounced save', async () => {
    let finish!: (result: TeamAgentRunResult) => void
    const h = createHarness({
      runAgent: (context) => {
        context.onOutput('hello ')
        context.onOutput('world')
        context.onLog({ kind: 'tool', text: 'read_files', at: 1 })
        return new Promise<TeamAgentRunResult>((resolve) => {
          finish = resolve
        })
      },
    })

    const goal = h.useTeamStore.getState().spawnTeamAgent('ship feature')
    await h.settle()
    const running = h.useTeamStore.getState().agents[0]
    expect(running.output).toBe('hello world')
    expect(running.log).toEqual([{ kind: 'tool', text: 'read_files', at: 1 }])
    expect(h.saves).toHaveLength(1) // persistNow from spawnTeamAgent

    h.tick((timer) => timer.delayMs === 1500)
    expect(h.saves).toHaveLength(2)
    expect(h.saves[1].agents[0].output).toBe('hello world')

    finish({ ok: true, finalOutput: 'shipped' })
    await h.settle()
    const finished = h.useTeamStore.getState()
    expect(finished.agents[0].status).toBe('done')
    expect(finished.goals.find((entry) => entry.id === goal.id)?.status).toBe(
      'done',
    )
    expect(h.getMemory()).toHaveLength(1)
    expect(h.getMemory()[0]).toMatchObject({
      goalId: goal.id,
      status: 'done',
      summary: 'shipped',
    })
    expect(h.saves.at(-1)?.memory[0].summary).toBe('shipped')
  })

  test('retries a transient failure once and completes when the retry succeeds', async () => {
    let attempt = 0
    const h = createHarness({
      retryDelayMs: 25,
      runAgent: async () => {
        attempt += 1
        if (attempt === 1) {
          return { ok: false, error: 'fetch failed: ECONNRESET' }
        }
        return { ok: true, finalOutput: 'second try works' }
      },
    })

    const goal = h.useTeamStore.getState().spawnTeamAgent('flaky task')
    await h.settle()
    expect(attempt).toBe(1)
    const waiting = h.useTeamStore.getState().agents[0]
    expect(waiting.status).toBe('running')
    expect(waiting.attempt).toBe(1)
    expect(waiting.log.at(-1)?.text).toContain('transient failure (transient)')
    expect(h.runCalls).toHaveLength(1)

    h.tick((timer) => timer.delayMs === 25)
    await h.settle()
    expect(h.runCalls).toHaveLength(2)
    const finished = h.useTeamStore.getState().agents[0]
    expect(finished.status).toBe('done')
    expect(finished.finalOutput).toBe('second try works')
    expect(
      h.useTeamStore
        .getState()
        .goals.find((entry) => entry.id === goal.id)?.status,
    ).toBe('done')
  })

  test('gives up after the retry budget and records the failure kind', async () => {
    let attempt = 0
    const h = createHarness({
      maxRetries: 1,
      runAgent: async () => {
        attempt += 1
        return { ok: false, error: '502 Bad Gateway' }
      },
    })

    h.useTeamStore.getState().spawnTeamAgent('always flaky')
    await h.settle()
    h.tick((timer) => timer.delayMs === 50)
    await h.settle()
    expect(attempt).toBe(2)
    const agent = h.useTeamStore.getState().agents[0]
    expect(agent.status).toBe('error')
    expect(agent.error).toBe('502 Bad Gateway')
    expect(agent.failureKind).toBe('transient')
    expect(h.timers.filter((timer) => timer.delayMs === 50)).toHaveLength(1)
  })

  test('does not retry a non-retryable auth failure', async () => {
    const h = createHarness({
      runAgent: async () => ({
        ok: false,
        error: 'Not authenticated. Log in to Freebuff.',
      }),
    })

    h.useTeamStore.getState().spawnTeamAgent('needs login')
    await h.settle()
    const state = h.useTeamStore.getState()
    expect(state.agents[0].status).toBe('error')
    expect(state.agents[0].failureKind).toBe('auth')
    expect(state.goals[0].status).toBe('active')
    expect(h.timers.filter((timer) => timer.delayMs === 50)).toHaveLength(0)
  })

  test('stopAgent aborts the run and keeps it cancelled even if the runner resolves', async () => {
    let signal!: AbortSignal
    let resolveRun!: (result: TeamAgentRunResult) => void
    const h = createHarness({
      runAgent: (context) => {
        signal = context.signal
        return new Promise<TeamAgentRunResult>((resolve) => {
          resolveRun = resolve
        })
      },
    })

    h.useTeamStore.getState().spawnTeamAgent('cancel me')
    await h.settle()
    const agentId = h.useTeamStore.getState().agents[0].id
    h.useTeamStore.getState().stopAgent(agentId)
    expect(signal.aborted).toBe(true)
    expect(h.useTeamStore.getState().agents[0].status).toBe('cancelled')
    expect(h.useTeamStore.getState().goals[0].status).toBe('cancelled')

    resolveRun({ ok: true, finalOutput: 'late result' })
    await h.settle()
    expect(h.useTeamStore.getState().agents[0].status).toBe('cancelled')
    expect(h.getMemory().at(-1)?.status).toBe('cancelled')
  })

  test('stopAll cancels agents waiting for a retry timer', async () => {
    let attempts = 0
    const h = createHarness({
      runAgent: async () => {
        attempts += 1
        return { ok: false, error: 'stream interrupted' }
      },
    })

    h.useTeamStore.getState().spawnTeamAgent('first')
    h.useTeamStore.getState().spawnTeamAgent('second')
    await h.settle()
    expect(attempts).toBe(2)

    h.useTeamStore.getState().stopAll()
    const state = h.useTeamStore.getState()
    expect(state.agents.every((agent) => agent.status === 'cancelled')).toBe(
      true,
    )
    expect(state.goals.every((goal) => goal.status === 'cancelled')).toBe(true)

    // The retry timers are cancelled, so firing nothing leaves attempts flat.
    for (const timer of h.timers) {
      if (timer.delayMs === 50) expect(timer.cancelled).toBe(true)
    }
    expect(attempts).toBe(2)
  })

  test('goal commands stop active agents and clearFinished keeps running ones', async () => {
    const pending: Array<() => void> = []
    const h = createHarness({
      runAgent: () =>
        new Promise<TeamAgentRunResult>((resolve) => {
          pending.push(() => resolve({ ok: true, finalOutput: 'ok' }))
        }),
    })

    const doneGoal = h.useTeamStore.getState().spawnTeamAgent('goal one')
    const cancelledGoal = h.useTeamStore.getState().spawnTeamAgent('goal two')
    const runningGoal = h.useTeamStore.getState().spawnTeamAgent('goal three')
    await h.settle()

    h.useTeamStore.getState().completeGoal(doneGoal.id)
    h.useTeamStore.getState().cancelGoal(cancelledGoal.id)
    const state = h.useTeamStore.getState()
    expect(state.goals.find((g) => g.id === doneGoal.id)?.status).toBe('done')
    expect(state.goals.find((g) => g.id === cancelledGoal.id)?.status).toBe(
      'cancelled',
    )
    expect(state.goals.find((g) => g.id === runningGoal.id)?.status).toBe(
      'active',
    )
    expect(state.agents.map((agent) => agent.status)).toEqual([
      'cancelled',
      'cancelled',
      'running',
    ])

    state.clearFinished()
    expect(h.useTeamStore.getState().agents).toHaveLength(1)
    expect(h.useTeamStore.getState().agents[0].goal).toBe('goal three')
    for (const resolve of pending) resolve()
    await h.settle()
  })

  test('passes other active goals and recent team memory to the runner prompt', async () => {
    const h = createHarness({
      runAgent: async () => ({ ok: true, finalOutput: 'reported' }),
      loaded: {
        agents: [],
        goals: [
          restoredGoal({
            id: 'goal-1',
            text: 'existing background work',
            agentId: 'agent-1',
          }),
        ],
        memory: [
          {
            goalId: 'goal-0',
            agentId: 'agent-0',
            goal: 'earlier task',
            status: 'done',
            summary: 'earlier summary',
            finishedAt: 5,
          },
        ],
      },
    })

    h.useTeamStore.getState().spawnTeamAgent('new task')
    await h.settle()
    const prompt = h.runCalls[0].prompt
    expect(prompt).toContain('existing background work')
    expect(prompt).toContain('earlier task')
    expect(prompt).toContain('earlier summary')
    expect(prompt).toContain('new task')
  })

  test('loads nothing and recovers when persistence is empty', async () => {
    const h = createHarness({ loaded: null })
    expect(h.useTeamStore.getState().agents).toEqual([])
    expect(h.useTeamStore.getState().goals).toEqual([])
    expect(h.getMemory()).toEqual([])
  })
})
