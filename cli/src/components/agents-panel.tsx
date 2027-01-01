import { useKeyboard } from '@opentui/react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { ClickableTitleBox } from './clickable-title-box'
import { useNow } from '../hooks/use-now'
import { useTheme } from '../hooks/use-theme'
import { useChatStore } from '../state/chat-store'
import { useTeamStore } from '../state/team-store'
import { isPlainEnterKey } from '../utils/terminal-enter-detection'
import { BORDER_CHARS } from '../utils/ui-constants'

import type { TeamAgentStatus } from '../state/team-store'
import type { KeyEvent } from '@opentui/core'

interface AgentsPanelProps {
  onClose: () => void
  maxVisibleRows?: number
}

type Row = {
  id: string
  name: string
  status: 'running' | 'idle' | TeamAgentStatus
  detail: string
  agentId?: string
}

const STATUS_MARK: Record<string, string> = {
  running: '●',
  idle: '○',
  done: '✓',
  error: '✗',
  cancelled: '⊘',
}

function windowStart(selected: number, total: number, visible: number): number {
  if (total <= visible) return 0
  return Math.max(0, Math.min(selected - Math.floor(visible / 2), total - visible))
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${seconds % 60}s`
}

export function AgentsPanel({ onClose, maxVisibleRows = 8 }: AgentsPanelProps) {
  const theme = useTheme()
  const now = useNow(1000)
  const agents = useTeamStore((state) => state.agents)
  const stopAgent = useTeamStore((state) => state.stopAgent)
  const clearFinished = useTeamStore((state) => state.clearFinished)
  const streamingAgents = useChatStore((state) => state.streamingAgents)
  const isChainInProgress = useChatStore((state) => state.isChainInProgress)
  const activeSubagents = useChatStore((state) => state.activeSubagents)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [expanded, setExpanded] = useState(false)

  const rows = useMemo<Row[]>(() => {
    const mainRunning = streamingAgents.size > 0 || isChainInProgress
    const mainDetail = activeSubagents.size
      ? `${activeSubagents.size} subagent${activeSubagents.size === 1 ? '' : 's'} running`
      : 'current conversation'
    return [
      {
        id: 'main',
        name: 'main agent',
        status: mainRunning ? 'running' : 'idle',
        detail: mainDetail,
      },
      ...agents.map((agent) => ({
        id: agent.id,
        name: `${agent.id} · ${agent.name}`,
        status: agent.status,
        detail: agent.goal,
        agentId: agent.id,
      })),
    ]
  }, [agents, streamingAgents, isChainInProgress, activeSubagents])

  useEffect(() => {
    if (selectedIndex >= rows.length) {
      setSelectedIndex(Math.max(0, rows.length - 1))
    }
  }, [rows.length, selectedIndex])

  const selectedRow = rows[selectedIndex]
  const selectedAgent = selectedRow?.agentId
    ? agents.find((agent) => agent.id === selectedRow.agentId)
    : undefined
  const runningCount = rows.filter((row) => row.status === 'running').length

  useKeyboard(
    useCallback(
      (key: KeyEvent) => {
        if (key.name === 'escape' || (key.ctrl && key.name === 'c')) {
          key.preventDefault()
          onClose()
          return
        }
        if (key.ctrl || key.meta || key.option || key.shift) return
        if (key.name === 'up') {
          key.preventDefault()
          setSelectedIndex((prev) => Math.max(0, prev - 1))
          return
        }
        if (key.name === 'down') {
          key.preventDefault()
          setSelectedIndex((prev) => Math.min(rows.length - 1, prev + 1))
          return
        }
        if (isPlainEnterKey(key)) {
          key.preventDefault()
          if (selectedAgent) setExpanded((prev) => !prev)
          return
        }
        if (key.name === 'x' || key.name === 's') {
          key.preventDefault()
          if (selectedAgent && selectedAgent.status === 'running') {
            stopAgent(selectedAgent.id)
          }
          return
        }
        if (key.name === 'c') {
          key.preventDefault()
          clearFinished()
          return
        }
      },
      [onClose, rows.length, selectedAgent, stopAgent, clearFinished],
    ),
  )

  const start = windowStart(selectedIndex, rows.length, maxVisibleRows)
  const visibleRows = rows.slice(start, start + maxVisibleRows)
  const outputLines = selectedAgent
    ? selectedAgent.output.trim().split('\n').slice(-8)
    : []
  const logLines = selectedAgent
    ? selectedAgent.log.slice(-3).map((entry) => `${entry.kind}: ${entry.text}`)
    : []

  return (
    <ClickableTitleBox
      title={` ▾ Agents — ${runningCount} running · ${agents.length} parallel `}
      titleAlignment="center"
      onTitleClick={onClose}
      style={{
        width: '100%',
        borderStyle: 'single',
        borderColor: theme.border,
        customBorderChars: BORDER_CHARS,
        paddingLeft: 1,
        paddingRight: 1,
        flexDirection: 'column',
      }}
    >
      {visibleRows.map((row, offset) => {
        const index = start + offset
        const isSelected = index === selectedIndex
        const isRunning = row.status === 'running'
        return (
          <text
            key={row.id}
            style={{
              fg: isSelected
                ? theme.info
                : isRunning
                  ? theme.foreground
                  : theme.muted,
              bg: isSelected ? theme.surface : undefined,
            }}
          >
            {(isSelected ? '❯ ' : '  ') +
              `${STATUS_MARK[row.status] ?? '•'} ${row.name} — ${row.status}${row.detail ? ` · ${row.detail}` : ''}`}
          </text>
        )
      })}
      {selectedAgent ? (
        <box style={{ flexDirection: 'column' }}>
          <text style={{ fg: theme.muted, wrapMode: 'word' }}>
            {selectedAgent.id} · {selectedAgent.agentType} ·{' '}
            {selectedAgent.status === 'running'
              ? `running for ${formatElapsed(now - selectedAgent.createdAt)}`
              : `finished at ${new Date(selectedAgent.finishedAt ?? selectedAgent.createdAt).toLocaleTimeString()}`}
            {selectedAgent.error
              ? ` · error${selectedAgent.failureKind ? ` (${selectedAgent.failureKind})` : ''}: ${selectedAgent.error}`
              : ''}
          </text>
          {logLines.map((line, index) => (
            <text key={index} style={{ fg: theme.muted, wrapMode: 'word' }}>
              {line}
            </text>
          ))}
          {expanded && outputLines.length > 0 ? (
            outputLines.map((line, index) => (
              <text key={index} style={{ fg: theme.foreground, wrapMode: 'word' }}>
                {line}
              </text>
            ))
          ) : selectedAgent.status === 'running' && outputLines.length > 0 ? (
            <text style={{ fg: theme.foreground, wrapMode: 'word' }}>
              {outputLines[outputLines.length - 1]}
            </text>
          ) : null}
        </box>
      ) : (
        <text style={{ fg: theme.muted, wrapMode: 'word' }}>
          The main agent runs in this conversation. /goal {'<'}text{'>'} starts
          parallel agents; each runs in the project folder.
        </text>
      )}
      <text style={{ fg: theme.muted, wrapMode: 'word' }}>
        ↑↓ select · Enter transcript · x stop · c clear finished · esc close
      </text>
    </ClickableTitleBox>
  )
}
