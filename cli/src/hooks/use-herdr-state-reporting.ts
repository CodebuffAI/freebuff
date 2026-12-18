import { useEffect, useMemo } from 'react'

import {
  getCurrentChatId,
  subscribeCurrentChatId,
  tryGetProjectRoot,
} from '../project-files'
import { useChatStore } from '../state/chat-store'
import { useFreebuffChatStore } from '../state/freebuff-chat-store'
import { useLoginStore } from '../state/login-store'
import { getHerdrClient } from '../utils/herdr'
import { getProgramStatusReporter } from '../utils/program-status'
import {
  createHerdrReportGate,
  createHerdrSessionTracker,
  sharedHerdrQueueTracker,
  startHerdrStateReporting,
} from '../utils/herdr-state'

import type { HerdrClient } from '../utils/herdr'
import type { HerdrSurface } from '../utils/herdr-state'

/**
 * Report Freebuff's state to herdr (when running in a herdr pane) from
 * subscription points: the chat store (working / ask-user), the login
 * store (login error), the message-queue tracker (queued / paused /
 * processing, published by the chat runtime), session admission, and
 * the app's top-level surface. State
 * reports also carry the session identity (`--agent-session-id` = the
 * chatId) and resume command, so a herdr server restart returns to the
 * same chat; chat switches re-report the session. Outside herdr the
 * client is disabled and this hook does nothing.
 */
export const useHerdrStateReporting = (
  surface: HerdrSurface,
  session: { continueChat: boolean; continueChatId?: string },
  client: HerdrClient = getHerdrClient(),
): void => {
  // One tracker per app mount, surviving surface changes: the initial
  // chat is the --continue id when given (known before login/load), a
  // fresh id for a new chat, or unknown for a bare --continue until the
  // continue-load names it via subscribeCurrentChatId.
  const sessionTracker = useMemo(
    () =>
      createHerdrSessionTracker({
        initialChatId: session.continueChat
          ? (session.continueChatId ?? null)
          : getCurrentChatId(),
        subscribeChatId: subscribeCurrentChatId,
      }),
    // Initial session identity is decided once, on first mount.
    [],
  )

  // One debounce gate per app mount, surviving surface changes: a
  // restarted reporting instance must not reset the idle debounce and
  // report idle mid-turn (see HerdrReportGate).
  const reportGate = useMemo(() => createHerdrReportGate(), [])

  useEffect(
    () =>
      startHerdrStateReporting({
        surface,
        client,
        gate: reportGate,
        chatStore: useChatStore,
        loginStore: useLoginStore,
        queueStore: sharedHerdrQueueTracker,
        admissionStore: useFreebuffChatStore,
        session: sessionTracker,
        getCwd: () => tryGetProjectRoot(),
        onState: ({ state, kind }) =>
          getProgramStatusReporter().report(state, kind),
      }),
    [surface, client, sessionTracker, reportGate],
  )
}
