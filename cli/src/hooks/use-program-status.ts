/**
 * Reports the CLI's lifecycle to terminals that understand OSC 7501.
 *
 * `isChainInProgress` covers a whole turn (including subagents and queued
 * follow-ups); `askUserState` overrides it while Freebuff waits for an answer.
 * A finished turn whose message carries `userError`, or whose last message is
 * an error notice, reports `error` rather than `done`.
 */

import { useEffect, useRef } from 'react'

import { useChatStore } from '../state/chat-store'
import {
  nextProgramStatusUpdate,
  reportBlocked,
  reportDone,
  reportError,
  reportIdle,
  reportWorking,
} from '../utils/program-status'

export function useProgramStatus(): void {
  const isChainInProgress = useChatStore((state) => state.isChainInProgress)
  const isAsking = useChatStore((state) => state.askUserState !== null)
  const hasError = useChatStore((state) => {
    const lastMessage = state.messages[state.messages.length - 1]
    return Boolean(lastMessage?.userError || lastMessage?.variant === 'error')
  })
  const wasWorkingRef = useRef(false)

  useEffect(() => {
    const next = nextProgramStatusUpdate({
      isChainInProgress,
      isAsking,
      wasWorking: wasWorkingRef.current,
      hasError,
    })
    wasWorkingRef.current = next.wasWorking

    switch (next.update.state) {
      case 'blocked':
        reportBlocked(next.update.kind)
        break
      case 'working':
        reportWorking()
        break
      case 'done':
        reportDone()
        break
      case 'error':
        reportError()
        break
      case 'idle':
        reportIdle()
        break
    }
  }, [hasError, isAsking, isChainInProgress])
}
