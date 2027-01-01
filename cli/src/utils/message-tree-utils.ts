import type { ChatMessage } from '../types/chat'

export interface MessageTree {
  tree: Map<string, ChatMessage[]>
  topLevelMessages: ChatMessage[]
}

export interface MessageTreeSnapshot extends MessageTree {
  messages: ChatMessage[]
}

// A row that exists only to HOLD a sponsored proposal's state is not drawn:
// the proposal renders in the dock above the composer, one slot for one ad,
// and a second copy in the transcript would be an ad scrolling past twice.
const isHiddenMessage = (message: ChatMessage): boolean => {
  if (message.content !== '' || !message.blocks?.length) return false
  return message.blocks.every((block) => block.type === 'sponsored-proposal')
}

const buildMessageTreeFull = (messages: ChatMessage[]): MessageTreeSnapshot => {
  const tree = new Map<string, ChatMessage[]>()
  const topLevelMessages: ChatMessage[] = []

  for (const message of messages) {
    if (!message || isHiddenMessage(message)) continue
    if (message.parentId) {
      const siblings = tree.get(message.parentId)
      if (siblings) {
        siblings.push(message)
      } else {
        tree.set(message.parentId, [message])
      }
    } else {
      topLevelMessages.push(message)
    }
  }

  return { tree, topLevelMessages, messages }
}

const collectChangedMessages = (
  messages: ChatMessage[],
  start: number,
  end: number,
  topLevelMessages: ChatMessage[],
  childrenByParent: Map<string, ChatMessage[]>,
): void => {
  for (let i = start; i < end; i++) {
    const message = messages[i]
    if (!message || isHiddenMessage(message)) continue
    if (message.parentId) {
      const siblings = childrenByParent.get(message.parentId)
      if (siblings) {
        siblings.push(message)
      } else {
        childrenByParent.set(message.parentId, [message])
      }
    } else {
      topLevelMessages.push(message)
    }
  }
}

const spliceMessages = (
  list: ChatMessage[],
  start: number,
  deleteCount: number,
  insert: ChatMessage[],
): ChatMessage[] => {
  if (deleteCount === insert.length) {
    let unchanged = true
    for (let i = 0; i < deleteCount; i++) {
      if (list[start + i] !== insert[i]) {
        unchanged = false
        break
      }
    }
    if (unchanged) return list
  }
  const next = list.slice()
  next.splice(start, deleteCount, ...insert)
  return next
}

const matchesSlice = (
  list: ChatMessage[],
  start: number,
  slice: ChatMessage[],
): boolean => {
  if (start < 0 || start + slice.length > list.length) return false
  for (let i = 0; i < slice.length; i++) {
    if (list[start + i] !== slice[i]) return false
  }
  return true
}

/**
 * Builds the parent -> children map and top-level message list.
 *
 * Pass the previous snapshot to reuse unchanged entries so a streamed chunk
 * does not filter or rebuild the whole transcript.
 */
export function buildMessageTree(
  messages: ChatMessage[],
  previous?: MessageTreeSnapshot,
): MessageTreeSnapshot {
  if (!previous) return buildMessageTreeFull(messages)
  if (previous.messages === messages) return previous

  const previousMessages = previous.messages
  const minLength = Math.min(previousMessages.length, messages.length)
  let prefix = 0
  while (prefix < minLength && previousMessages[prefix] === messages[prefix]) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < minLength - prefix &&
    previousMessages[previousMessages.length - 1 - suffix] ===
      messages[messages.length - 1 - suffix]
  ) {
    suffix++
  }

  const previousChangedEnd = previousMessages.length - suffix
  const nextChangedEnd = messages.length - suffix

  const oldTopLevel: ChatMessage[] = []
  const newTopLevel: ChatMessage[] = []
  const oldChildren = new Map<string, ChatMessage[]>()
  const newChildren = new Map<string, ChatMessage[]>()

  collectChangedMessages(
    previousMessages,
    prefix,
    previousChangedEnd,
    oldTopLevel,
    oldChildren,
  )
  collectChangedMessages(
    messages,
    prefix,
    nextChangedEnd,
    newTopLevel,
    newChildren,
  )

  const affectedParents = new Set<string>([
    ...oldChildren.keys(),
    ...newChildren.keys(),
  ])

  // The common suffix sits at the end of both transcripts, so its top-level
  // messages and each parent's children are the last entries of the previous
  // lists. Counting them gives the splice position without searching for a
  // message reference that may appear more than once.
  let suffixTopLevelCount = 0
  const suffixChildCounts = new Map<string, number>()
  if (suffix > 0) {
    for (let i = previousChangedEnd; i < previousMessages.length; i++) {
      const message = previousMessages[i]
      if (!message || isHiddenMessage(message)) continue
      if (message.parentId) {
        if (affectedParents.has(message.parentId)) {
          suffixChildCounts.set(
            message.parentId,
            (suffixChildCounts.get(message.parentId) ?? 0) + 1,
          )
        }
      } else {
        suffixTopLevelCount++
      }
    }
  }

  let topLevelMessages = previous.topLevelMessages
  if (oldTopLevel.length > 0 || newTopLevel.length > 0) {
    const start =
      topLevelMessages.length - suffixTopLevelCount - oldTopLevel.length
    if (!matchesSlice(topLevelMessages, start, oldTopLevel)) {
      return buildMessageTreeFull(messages)
    }
    topLevelMessages = spliceMessages(
      topLevelMessages,
      start,
      oldTopLevel.length,
      newTopLevel,
    )
  }

  let tree = previous.tree
  if (affectedParents.size > 0) {
    const nextTree = new Map(tree)
    let treeChanged = false
    for (const parentId of affectedParents) {
      const oldSiblings = oldChildren.get(parentId) ?? []
      const newSiblings = newChildren.get(parentId) ?? []
      const existing = tree.get(parentId)
      const siblings = existing ?? []
      const start =
        siblings.length -
        (suffixChildCounts.get(parentId) ?? 0) -
        oldSiblings.length
      if (!matchesSlice(siblings, start, oldSiblings)) {
        return buildMessageTreeFull(messages)
      }
      const updated = spliceMessages(
        siblings,
        start,
        oldSiblings.length,
        newSiblings,
      )
      if (updated.length === 0) {
        nextTree.delete(parentId)
        treeChanged = true
      } else if (updated !== existing) {
        nextTree.set(parentId, updated)
        treeChanged = true
      }
    }
    if (treeChanged) tree = nextTree
  }

  return { tree, topLevelMessages, messages }
}
