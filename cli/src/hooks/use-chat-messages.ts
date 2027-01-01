/**
 * Extracted chat messages hook.
 * Handles message tree building, pagination, and collapse state management.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  setAllBlocksCollapsedState,
  hasAnyExpandedBlocks,
} from '../utils/collapse-helpers'
import { buildMessageTree } from '../utils/message-tree-utils'
import {
  getMessagePaginationWindow,
  loadPreviousMessageWindow,
} from '../utils/message-pagination'

import type { ChatMessage, ContentBlock } from '../types/chat'

/**
 * Options for useChatMessages hook.
 */
export interface UseChatMessagesOptions {
  /** Current messages array from store */
  messages: ChatMessage[]
  /** Setter for messages */
  setMessages: (
    value: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[]),
  ) => void
}

/**
 * Return type for useChatMessages hook.
 */
export interface UseChatMessagesReturn {
  /** Map of parent ID to child messages */
  messageTree: Map<string, ChatMessage[]>
  /** Messages without a parent (root level) */
  topLevelMessages: ChatMessage[]
  /** Paginated visible messages from top level */
  visibleTopLevelMessages: ChatMessage[]
  /** Count of hidden messages due to pagination */
  hiddenMessageCount: number
  /** Handler to toggle collapsed state of a block */
  handleCollapseToggle: (id: string) => void
  /** Returns true if user is currently collapsing (to prevent auto-scroll) */
  isUserCollapsing: () => boolean
  /** Handler to load more previous messages */
  handleLoadPreviousMessages: () => void
  /** Handler to toggle all collapsed/expanded state in all AI responses */
  handleToggleAll: () => void
}

/**
 * Custom hook that encapsulates message handling logic.
 * Extracts message tree building, pagination, and collapse management.
 *
 * @param options - Messages array and setter from store
 * @returns Message tree, pagination state, and handlers
 */
export function useChatMessages({
  messages,
  setMessages,
}: UseChatMessagesOptions): UseChatMessagesReturn {
  // Number of older top-level messages hidden by pagination. Null means the
  // reader has not loaded older messages yet, so the newest batch is shown.
  const [hiddenMessageCount, setHiddenMessageCount] = useState<number | null>(
    null,
  )

  // Reset pagination when the conversation changes or is cleared.
  const firstMessageId = messages[0]?.id
  useEffect(() => {
    setHiddenMessageCount(null)
  }, [firstMessageId])

  // Ref to track user-initiated collapse (prevents auto-scroll during collapse)
  const isUserCollapsingRef = useRef<boolean>(false)

  /**
   * Returns true if user is currently collapsing.
   * Used by scroll management to prevent auto-scroll during collapse.
   */
  const isUserCollapsing = useCallback(() => {
    return isUserCollapsingRef.current
  }, [])

  /**
   * Toggles the collapsed state of a block or agent message.
   * Handles both top-level agent messages and nested content blocks.
   */
  const handleCollapseToggle = useCallback(
    (id: string) => {
      // Set flag to prevent auto-scroll during user-initiated collapse
      isUserCollapsingRef.current = true

      // Find and toggle the block's isCollapsed property
      setMessages((prevMessages) => {
        return prevMessages.map((message) => {
          // Handle agent variant messages
          if (message.variant === 'agent' && message.id === id) {
            const wasCollapsed = message.metadata?.isCollapsed ?? false
            return {
              ...message,
              metadata: {
                ...message.metadata,
                isCollapsed: !wasCollapsed,
                userOpened: wasCollapsed, // Mark as user-opened if expanding
              },
            }
          }

          // Handle blocks within messages
          if (!message.blocks) return message

          const updateBlocksRecursively = (
            blocks: ContentBlock[],
          ): ContentBlock[] => {
            let foundTarget = false
            const result = blocks.map((block) => {
              // Handle thinking blocks - just match by thinkingId
              if (block.type === 'text' && block.thinkingId === id) {
                foundTarget = true
                const isExpanded = block.thinkingCollapseState === 'expanded'
                return {
                  ...block,
                  thinkingCollapseState: isExpanded
                    ? ('preview' as const)
                    : ('expanded' as const),
                  userOpened: !isExpanded, // Mark as user-opened if expanding
                }
              }

              // Handle agent blocks
              if (block.type === 'agent' && block.agentId === id) {
                foundTarget = true
                const wasCollapsed = block.isCollapsed ?? false
                return {
                  ...block,
                  isCollapsed: !wasCollapsed,
                  userOpened: wasCollapsed, // Mark as user-opened if expanding
                }
              }

              // Handle tool blocks
              if (block.type === 'tool' && block.toolCallId === id) {
                foundTarget = true
                const wasCollapsed = block.isCollapsed ?? false
                return {
                  ...block,
                  isCollapsed: !wasCollapsed,
                  userOpened: wasCollapsed, // Mark as user-opened if expanding
                }
              }

              // Handle agent-list blocks
              if (block.type === 'agent-list' && block.id === id) {
                foundTarget = true
                const wasCollapsed = block.isCollapsed ?? false
                return {
                  ...block,
                  isCollapsed: !wasCollapsed,
                  userOpened: wasCollapsed, // Mark as user-opened if expanding
                }
              }

              // Recursively update nested blocks inside agent blocks
              if (block.type === 'agent' && block.blocks) {
                const updatedBlocks = updateBlocksRecursively(block.blocks)
                // Only create new block if nested blocks actually changed
                if (updatedBlocks !== block.blocks) {
                  foundTarget = true
                  return {
                    ...block,
                    blocks: updatedBlocks,
                  }
                }
              }

              return block
            })

            // Return original array reference if nothing changed
            return foundTarget ? result : blocks
          }

          return {
            ...message,
            blocks: updateBlocksRecursively(message.blocks),
          }
        })
      })

      // Reset flag after state update completes.
      // Uses setTimeout(0) to defer until after React's batched state updates
      // have been applied, ensuring the flag stays true during the render cycle.
      setTimeout(() => {
        isUserCollapsingRef.current = false
      }, 0)
    },
    [setMessages],
  )

  /**
   * Toggles all collapsible blocks in all AI responses.
   * Primary action is to collapse all. Only expands if everything is already collapsed.
   */
  const handleToggleAll = useCallback(() => {
    isUserCollapsingRef.current = true

    setMessages((prevMessages) => {
      // Primary action: collapse all open blocks
      // Only expand if everything is already collapsed
      const allCollapsed = !hasAnyExpandedBlocks(prevMessages)
      const shouldCollapse = !allCollapsed
      return setAllBlocksCollapsedState(prevMessages, shouldCollapse)
    })

    // Reset flag after state update completes.
    // Uses setTimeout(0) to defer until after React's batched state updates
    // have been applied, ensuring the flag stays true during the render cycle.
    setTimeout(() => {
      isUserCollapsingRef.current = false
    }, 0)
  }, [setMessages])

  // Build message tree from flat messages array. A row that exists only to
  // HOLD a sponsored proposal's state is not drawn: the proposal renders in
  // the dock above the composer, one slot for one ad, and a second copy in the
  // transcript would be an ad scrolling past twice.
  const { tree: messageTree, topLevelMessages } = useMemo(
    () =>
      buildMessageTree(
        messages.filter(
          (message) =>
            !(
              message.content === '' &&
              message.blocks?.length &&
              message.blocks.every(
                (block) => block.type === 'sponsored-proposal',
              )
            ),
        ),
      ),
    [messages],
  )

  /**
   * Loads one more batch of previous messages.
   */
  const handleLoadPreviousMessages = useCallback(() => {
    setHiddenMessageCount((prev) =>
      loadPreviousMessageWindow(topLevelMessages.length, prev),
    )
  }, [topLevelMessages.length])

  // Compute visible messages slice (from the end).
  const pagination = useMemo(
    () =>
      getMessagePaginationWindow(
        topLevelMessages.length,
        hiddenMessageCount,
      ),
    [topLevelMessages.length, hiddenMessageCount],
  )
  const visibleTopLevelMessages = useMemo(
    () =>
      pagination.hiddenCount === 0
        ? topLevelMessages
        : topLevelMessages.slice(pagination.hiddenCount),
    [topLevelMessages, pagination.hiddenCount],
  )

  return {
    messageTree,
    topLevelMessages,
    visibleTopLevelMessages,
    hiddenMessageCount: pagination.hiddenCount,
    handleCollapseToggle,
    isUserCollapsing,
    handleLoadPreviousMessages,
    handleToggleAll,
  }
}
