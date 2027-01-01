import { MAX_AGENT_STEPS_DEFAULT } from '@codebuff/common/constants/agents'
import * as fs from 'fs'
import * as path from 'path'
import { create } from 'zustand'

import { useChatStore } from './chat-store'
import { getCodebuffClient } from '../utils/codebuff-client'
import { AGENT_MODE_TO_COST_MODE } from '../utils/constants'
import { getAgentIdForMode } from '../utils/freebuff-agent-selection'
import { getConfigDir } from '../utils/auth'
import { writeFileAtomic } from '../utils/write-file-atomic'
import { logger } from '../utils/logger'
import { loadAgentDefinitions } from '../utils/local-agent-registry'
import {
  classifyTeamFailure,
  type TeamFailureKind,
} from '../utils/team-failure'
import { getProjectRoot } from '../project-files'

import type { PrintModeEvent } from '@codebuff/common/types/print-mode'
import type { StoreApi } from 'zustand'

export type TeamAgentStatus = 'running' | 'done' | 'error' | 'cancelled'

export type TeamAgentLogEntry =
  | { kind: 'tool'; text: string; at: number }
  | { kind: 'subagent'; text: string; at: number }
  | { kind: 'error'; text: string; at: number }
  | { kind: 'info'; text: string; at: number }

export type TeamAgent = {
  id: string
  name: string
  goalId: string
  goal: string
  status: TeamAgentStatus
  createdAt: number
  finishedAt?: number
  /** Text streamed by the agent's root model. */
  output: string
  log: TeamAgentLogEntry[]
  finalOutput?: string
  error?: string
  /** Failure class, when this agent failed (see classifyTeamFailure). */
  failureKind?: TeamFailureKind
  /** Automatic retries already used. */
  attempt?: number
  agentType: string
}

export type TeamGoalStatus = 'active' | 'done' | 'cancelled'

export type TeamGoal = {
  id: string
  text: string
  status: TeamGoalStatus
  createdAt: number
  agentId: string
}

/** What the agents of the team share with each other. */
export type TeamMemoryEntry = {
  goalId: string
  agentId: string
  goal: string
  status: TeamAgentStatus
  summary: string
  finishedAt: number
}

export type PersistedTeamState = {
  agents: TeamAgent[]
  goals: TeamGoal[]
  memory: TeamMemoryEntry[]
}

export type TeamPersistence = {
  load: () => Partial<PersistedTeamState> | null
  save: (state: PersistedTeamState) => void
}

export type TeamAgentRunContext = {
  agent: TeamAgent
  goal: TeamGoal
  prompt: string
  signal: AbortSignal
  onOutput: (chunk: string) => void
  onLog: (entry: TeamAgentLogEntry) => void
}

export type TeamAgentRunResult =
  | { ok: true; finalOutput?: string }
  | { ok: false; error: string }

export type TeamAgentRunner = (
  context: TeamAgentRunContext,
) => Promise<TeamAgentRunResult>

export type RetryTimer = { cancel: () => void }

export type TeamStoreDeps = {
  persistence: TeamPersistence
  runAgent: TeamAgentRunner
  now?: () => number
  setTimer?: (callback: () => void, delayMs: number) => RetryTimer
  retryDelayMs?: number
  maxRetries?: number
  getAgentType?: () => string
}

export const MAX_TEAM_AGENT_RETRIES = 1
export const TEAM_AGENT_RETRY_DELAY_MS = 750
const TEAM_PERSIST_DEBOUNCE_MS = 1500

type TeamState = {
  agents: TeamAgent[]
  goals: TeamGoal[]
  createGoal: (text: string) => TeamGoal
  startGoalAgent: (goalId: string) => void
  spawnTeamAgent: (goalText: string) => TeamGoal
  stopAgent: (agentId: string) => void
  stopAll: () => void
  completeGoal: (goalId: string) => void
  cancelGoal: (goalId: string) => void
  clearFinished: () => void
}

const short = (text: string, max = 48) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`

function defaultSetTimer(
  callback: () => void,
  delayMs: number,
): RetryTimer {
  const handle = setTimeout(callback, delayMs)
  ;(handle as { unref?: () => void }).unref?.()
  return { cancel: () => clearTimeout(handle) }
}

function getTeamStatePath(): string {
  return path.join(getConfigDir(), 'team-agents.json')
}

function createFilePersistence(): TeamPersistence {
  return {
    load() {
      try {
        const file = getTeamStatePath()
        if (!fs.existsSync(file)) return null
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<
          Record<keyof PersistedTeamState, unknown>
        >
        return {
          agents: Array.isArray(parsed.agents)
            ? (parsed.agents as TeamAgent[])
            : [],
          goals: Array.isArray(parsed.goals)
            ? (parsed.goals as TeamGoal[])
            : [],
          memory: Array.isArray(parsed.memory)
            ? (parsed.memory as TeamMemoryEntry[])
            : [],
        }
      } catch (error) {
        logger.debug(
          { error: error instanceof Error ? error.message : String(error) },
          '[team] Could not load saved team state',
        )
        return null
      }
    },
    save(state) {
      try {
        const dir = getConfigDir()
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
        writeFileAtomic(
          getTeamStatePath(),
          JSON.stringify(
            {
              version: 1,
              agents: state.agents.map((agent) => ({
                ...agent,
                output: agent.output.slice(-20_000),
              })),
              goals: state.goals,
              memory: state.memory.slice(-20),
            },
            null,
            2,
          ),
        )
      } catch (error) {
        logger.debug(
          { error: error instanceof Error ? error.message : String(error) },
          '[team] Could not save team state',
        )
      }
    },
  }
}

function buildGoalPrompt(params: {
  goalId: string
  agentId: string
  goalText: string
  agents: TeamAgent[]
  goals: TeamGoal[]
  memory: TeamMemoryEntry[]
}): string {
  const { goalId, agentId, goalText, agents, goals, memory } = params
  const otherGoals = goals
    .filter((goal) => goal.id !== goalId && goal.status === 'active')
    .map((goal) => {
      const agent = agents.find((entry) => entry.id === goal.agentId)
      return `- ${goal.text} (${agent?.status ?? goal.status})`
    })
  const recent = memory.slice(-6)
  const context: string[] = [
    'You are one agent in a team working in the same project folder. Do not overwrite work owned by another active goal without saying so. Finish with a concise report of what you changed and verified.',
  ]
  if (otherGoals.length > 0) {
    context.push(`Other active goals in this team:\n${otherGoals.join('\n')}`)
  }
  if (recent.length > 0) {
    context.push(
      `Recent results from the team:\n${recent
        .map(
          (entry) =>
            `- [${entry.status}] ${short(entry.goal, 80)}: ${short(entry.summary || '(no output)', 300)}`,
        )
        .join('\n')}`,
    )
  }
  context.push(`Goal (${agentId}):\n${goalText}`)
  return context.join('\n\n')
}

/** The default runner: the selected Freebuff pickup root in free cost mode. */
async function runFreebuffGoalAgent(
  context: TeamAgentRunContext,
): Promise<TeamAgentRunResult> {
  // Team agents are free-only: they always run the selected Freebuff pickup
  // root in free cost mode. A BYOK connection belongs to the user's paid
  // provider, not to this team.
  const client = await getCodebuffClient({})
  if (!client) {
    return {
      ok: false,
      error: 'Not authenticated. Log in to Freebuff to run team agents.',
    }
  }
  const agentDefinitions = loadAgentDefinitions()
  const agentMode = useChatStore.getState().agentMode
  let streamed = ''
  const result = await client.run({
    agent: context.agent.agentType,
    prompt: context.prompt,
    cwd: getProjectRoot(),
    agentDefinitions,
    maxAgentSteps: MAX_AGENT_STEPS_DEFAULT,
    signal: context.signal,
    costMode: AGENT_MODE_TO_COST_MODE[agentMode],
    overrideTools: {
      // Background agents must never block on an interactive question.
      ask_user: async () => [{ type: 'json', value: { skipped: true } }],
    },
    handleStreamChunk: (chunk) => {
      if (typeof chunk === 'string' && chunk) {
        streamed += chunk
        context.onOutput(chunk)
      }
    },
    handleEvent: (event: PrintModeEvent) => {
      if (event.type === 'tool_call') {
        context.onLog({
          kind: 'tool',
          text: `tool ${event.toolName}`,
          at: Date.now(),
        })
      } else if (event.type === 'subagent_start') {
        context.onLog({
          kind: 'subagent',
          text: `started ${event.name ?? event.agentType}`,
          at: Date.now(),
        })
      } else if (event.type === 'subagent_finish') {
        context.onLog({
          kind: 'subagent',
          text: `finished ${event.name ?? event.agentType}`,
          at: Date.now(),
        })
      } else if (event.type === 'error') {
        context.onLog({
          kind: 'error',
          text: event.message,
          at: Date.now(),
        })
      }
    },
  })
  if (result.output.type === 'error') {
    return { ok: false, error: result.output.message }
  }
  const finalOutput =
    streamed.trim() ||
    (result.output.type === 'structuredOutput'
      ? JSON.stringify(result.output.value)
      : '')
  return { ok: true, finalOutput: finalOutput || undefined }
}

export function createTeamStore(deps: TeamStoreDeps) {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? defaultSetTimer
  const retryDelayMs = deps.retryDelayMs ?? TEAM_AGENT_RETRY_DELAY_MS
  const maxRetries = deps.maxRetries ?? MAX_TEAM_AGENT_RETRIES
  const getAgentType = deps.getAgentType ?? getAgentIdForMode

  let agentCounter = 0
  let goalCounter = 0
  let teamMemory: TeamMemoryEntry[] = []
  let persistTimer: RetryTimer | null = null
  const controllers = new Map<string, AbortController>()
  const retryTimers = new Map<string, RetryTimer>()

  const loaded = deps.persistence.load() ?? {}
  const restoredAgents = (
    Array.isArray(loaded.agents) ? loaded.agents : []
  ).map((agent) =>
    agent.status === 'running'
      ? {
          ...agent,
          status: 'error' as const,
          error: 'The CLI closed before this agent finished.',
          finishedAt: agent.finishedAt ?? now(),
        }
      : agent,
  )
  const restoredGoals = Array.isArray(loaded.goals) ? loaded.goals : []
  teamMemory = Array.isArray(loaded.memory)
    ? loaded.memory.slice(-20)
    : []
  for (const agent of restoredAgents) {
    const n = Number.parseInt(agent.id.replace(/^agent-/, ''), 10)
    if (Number.isFinite(n)) agentCounter = Math.max(agentCounter, n)
  }
  for (const goal of restoredGoals) {
    const n = Number.parseInt(goal.id.replace(/^goal-/, ''), 10)
    if (Number.isFinite(n)) goalCounter = Math.max(goalCounter, n)
  }

  let store!: StoreApi<TeamState>
  const getState = () => store.getState()

  const nextAgentId = (): string => {
    agentCounter += 1
    return `agent-${agentCounter}`
  }

  const nextGoalId = (): string => {
    goalCounter += 1
    return `goal-${goalCounter}`
  }

  const persistNow = (): void => {
    if (persistTimer) {
      persistTimer.cancel()
      persistTimer = null
    }
    try {
      const { agents, goals } = getState()
      deps.persistence.save({
        agents,
        goals,
        memory: teamMemory.slice(-20),
      })
    } catch (error) {
      logger.debug(
        { error: error instanceof Error ? error.message : String(error) },
        '[team] Could not save team state',
      )
    }
  }

  const schedulePersist = (): void => {
    if (persistTimer) persistTimer.cancel()
    persistTimer = setTimer(() => {
      persistTimer = null
      persistNow()
    }, TEAM_PERSIST_DEBOUNCE_MS)
  }

  const rememberTeamResult = (agent: TeamAgent): void => {
    const summary = (agent.finalOutput || agent.error || agent.output || '')
      .trim()
      .slice(-4000)
    teamMemory = [
      ...teamMemory,
      {
        goalId: agent.goalId,
        agentId: agent.id,
        goal: agent.goal,
        status: agent.status,
        summary,
        finishedAt: agent.finishedAt ?? now(),
      },
    ].slice(-20)
  }

  const updateAgent = (
    agentId: string,
    updater: (agent: TeamAgent) => TeamAgent,
  ): void => {
    getState() // ensure the store is initialized before the first update
    store.setState((state) => ({
      agents: state.agents.map((agent) =>
        agent.id === agentId ? updater(agent) : agent,
      ),
    }))
  }

  const appendLog = (agentId: string, entry: TeamAgentLogEntry): void => {
    updateAgent(agentId, (agent) => ({
      ...agent,
      log: [...agent.log, entry].slice(-80),
    }))
  }

  const finishAgent = (
    agentId: string,
    patch: Partial<TeamAgent> & { status: TeamAgentStatus },
  ): void => {
    controllers.delete(agentId)
    retryTimers.get(agentId)?.cancel()
    retryTimers.delete(agentId)
    const existing = getState().agents.find((agent) => agent.id === agentId)
    if (!existing || existing.status !== 'running') return
    const updated: TeamAgent = {
      ...existing,
      ...patch,
      finishedAt: now(),
    }
    updateAgent(agentId, () => updated)
    if (updated.status !== 'running') rememberTeamResult(updated)
    const goalStatus: TeamGoalStatus =
      patch.status === 'done'
        ? 'done'
        : patch.status === 'cancelled'
          ? 'cancelled'
          : 'active'
    if (goalStatus !== 'active') {
      store.setState((state) => ({
        goals: state.goals.map((goal) =>
          goal.agentId === agentId ? { ...goal, status: goalStatus } : goal,
        ),
      }))
    }
    persistNow()
  }

  const runTeamAgent = async (agentId: string, goalText: string): Promise<void> => {
    const found = getState().agents.find((agent) => agent.id === agentId)
    if (!found) return
    const controller = new AbortController()
    controllers.set(agentId, controller)
    updateAgent(agentId, (agent) => ({
      ...agent,
      status: 'running',
      createdAt: agent.createdAt || now(),
    }))
    const currentAgent = getState().agents.find((agent) => agent.id === agentId)!
    const goal: TeamGoal = getState().goals.find(
      (entry) => entry.id === currentAgent.goalId,
    ) ?? {
      id: currentAgent.goalId,
      text: goalText,
      status: 'active',
      createdAt: currentAgent.createdAt,
      agentId,
    }
    const prompt = buildGoalPrompt({
      goalId: currentAgent.goalId,
      agentId,
      goalText,
      agents: getState().agents,
      goals: getState().goals,
      memory: teamMemory,
    })
    try {
      const result = await deps.runAgent({
        agent: currentAgent,
        goal,
        prompt,
        signal: controller.signal,
        onOutput: (chunk) => {
          if (!chunk) return
          updateAgent(agentId, (agent) => ({
            ...agent,
            output: (agent.output + chunk).slice(-200_000),
          }))
        },
        onLog: (entry) => appendLog(agentId, entry),
      })
      if (controller.signal.aborted) {
        finishAgent(agentId, { status: 'cancelled' })
        return
      }
      if (!result.ok) {
        handleAgentFailure(agentId, goalText, result.error)
        return
      }
      finishAgent(agentId, {
        status: 'done',
        finalOutput: result.finalOutput,
      })
    } catch (error) {
      if (controller.signal.aborted) {
        finishAgent(agentId, { status: 'cancelled' })
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      logger.error({ error }, '[team] Background agent failed')
      handleAgentFailure(agentId, goalText, message)
    }
  }

  /**
   * Records a failed teammate, classifies the failure, and retries once when the
   * failure is transient. Non-retryable failures end as `error` with their kind
   * so the `/agents` panel and the team memory can show what actually happened.
   */
  const handleAgentFailure = (
    agentId: string,
    goal: string,
    message: string,
  ): void => {
    if (controllers.get(agentId)?.signal.aborted) {
      finishAgent(agentId, { status: 'cancelled' })
      return
    }
    const failure = classifyTeamFailure(message)
    const agent = getState().agents.find((entry) => entry.id === agentId)
    const attempt = agent?.attempt ?? 0
    if (failure.retryable && attempt < maxRetries) {
      updateAgent(agentId, (current) => ({
        ...current,
        status: 'running',
        attempt: attempt + 1,
        log: [
          ...current.log,
          {
            kind: 'info' as const,
            text: `transient failure (${failure.kind}); retrying (${attempt + 1}/${maxRetries})`,
            at: now(),
          },
        ].slice(-80),
      }))
      controllers.delete(agentId)
      retryTimers.get(agentId)?.cancel()
      const timer = setTimer(() => {
        retryTimers.delete(agentId)
        const current = getState().agents.find((entry) => entry.id === agentId)
        if (current?.status === 'running') void runTeamAgent(agentId, goal)
      }, retryDelayMs)
      retryTimers.set(agentId, timer)
      persistNow()
      return
    }
    finishAgent(agentId, {
      status: 'error',
      error: message,
      failureKind: failure.kind,
    })
  }

  const makeAgent = (goal: TeamGoal): TeamAgent => ({
    id: nextAgentId(),
    name: short(goal.text.split('\n')[0] || 'agent', 28),
    goalId: goal.id,
    goal: goal.text,
    status: 'running',
    createdAt: now(),
    output: '',
    log: [],
    agentType: getAgentType(),
  })

  const makeGoal = (text: string): TeamGoal => ({
    id: nextGoalId(),
    text: text.trim(),
    status: 'active',
    createdAt: now(),
    agentId: '',
  })

  const useTeamStore = create<TeamState>()((set, get) => ({
    agents: restoredAgents,
    goals: restoredGoals,

    createGoal: (text) => {
      const goal = makeGoal(text)
      set((state) => ({ goals: [...state.goals, goal] }))
      persistNow()
      return goal
    },

    startGoalAgent: (goalId) => {
      const goal = get().goals.find((entry) => entry.id === goalId)
      if (!goal) return
      const agent = makeAgent(goal)
      set((state) => ({
        agents: [...state.agents, agent],
        goals: state.goals.map((entry) =>
          entry.id === goalId ? { ...entry, agentId: agent.id } : entry,
        ),
      }))
      persistNow()
      void runTeamAgent(agent.id, goal.text)
    },

    spawnTeamAgent: (goalText) => {
      const goal = makeGoal(goalText)
      set((state) => ({ goals: [...state.goals, goal] }))
      get().startGoalAgent(goal.id)
      return {
        ...goal,
        agentId:
          get().goals.find((entry) => entry.id === goal.id)?.agentId ?? '',
      }
    },

    stopAgent: (agentId) => {
      controllers.get(agentId)?.abort()
      controllers.delete(agentId)
      retryTimers.get(agentId)?.cancel()
      retryTimers.delete(agentId)
      const agent = get().agents.find((entry) => entry.id === agentId)
      if (agent && agent.status === 'running') {
        const cancelled: TeamAgent = {
          ...agent,
          status: 'cancelled',
          finishedAt: now(),
        }
        updateAgent(agentId, () => cancelled)
        rememberTeamResult(cancelled)
      }
      if (agent) {
        set((state) => ({
          goals: state.goals.map((goal) =>
            goal.agentId === agentId && goal.status === 'active'
              ? { ...goal, status: 'cancelled' }
              : goal,
          ),
        }))
      }
      persistNow()
    },

    stopAll: () => {
      // Include agents waiting for a scheduled retry, which have no controller
      // yet.
      for (const agent of get().agents) {
        if (agent.status === 'running') get().stopAgent(agent.id)
      }
    },

    completeGoal: (goalId) => {
      const goal = get().goals.find((entry) => entry.id === goalId)
      if (!goal) return
      if (goal.agentId) get().stopAgent(goal.agentId)
      set((state) => ({
        goals: state.goals.map((entry) =>
          entry.id === goalId ? { ...entry, status: 'done' } : entry,
        ),
      }))
      persistNow()
    },

    cancelGoal: (goalId) => {
      const goal = get().goals.find((entry) => entry.id === goalId)
      if (!goal) return
      if (goal.agentId) get().stopAgent(goal.agentId)
      set((state) => ({
        goals: state.goals.map((entry) =>
          entry.id === goalId ? { ...entry, status: 'cancelled' } : entry,
        ),
      }))
      persistNow()
    },

    clearFinished: () => {
      set((state) => ({
        agents: state.agents.filter((agent) => agent.status === 'running'),
      }))
      persistNow()
    },
  }))

  store = useTeamStore
  useTeamStore.subscribe((state, prev) => {
    if (state.agents !== prev.agents || state.goals !== prev.goals) {
      schedulePersist()
    }
  })

  return {
    useTeamStore,
    getMemory: () => [...teamMemory],
  }
}

const defaultTeamStore = createTeamStore({
  persistence: createFilePersistence(),
  runAgent: runFreebuffGoalAgent,
})

export const useTeamStore = defaultTeamStore.useTeamStore

export function getTeamAgentById(agentId: string): TeamAgent | undefined {
  return useTeamStore.getState().agents.find((agent) => agent.id === agentId)
}

export function getTeamMemory(): TeamMemoryEntry[] {
  return defaultTeamStore.getMemory()
}

export function formatTeamSummary(): string {
  const { agents, goals } = useTeamStore.getState()
  if (goals.length === 0) {
    return 'No goals yet. Use `/goal <text>` to start an agent on a goal.'
  }
  const lines = goals.map((goal) => {
    const agent = agents.find((entry) => entry.id === goal.agentId)
    const status = agent ? agent.status : goal.status
    return `• ${goal.id} [${status}] ${short(goal.text, 80)}${agent ? ` (${agent.id})` : ''}`
  })
  const active = agents.filter((agent) => agent.status === 'running').length
  return `Goals (${goals.length}, ${active} running):\n${lines.join('\n')}`
}
