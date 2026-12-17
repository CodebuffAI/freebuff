import { useEffect } from 'react'

import { useChatStore } from '../state/chat-store'
import { useLoginStore } from '../state/login-store'
import { getHerdrClient } from '../utils/herdr'
import { startHerdrStateReporting } from '../utils/herdr-state'

import type { HerdrClient } from '../utils/herdr'
import type { HerdrSurface } from '../utils/herdr-state'

/**
 * Report Freebuff's state to herdr (when running in a herdr pane) from a
 * single subscription point: the chat store (working / ask-user), the
 * login store (login error) and the app's top-level surface. Outside
 * herdr the client is disabled and this hook does nothing.
 */
export const useHerdrStateReporting = (
  surface: HerdrSurface,
  client: HerdrClient = getHerdrClient(),
): void => {
  useEffect(
    () =>
      startHerdrStateReporting({
        surface,
        client,
        chatStore: useChatStore,
        loginStore: useLoginStore,
      }),
    [surface, client],
  )
}
