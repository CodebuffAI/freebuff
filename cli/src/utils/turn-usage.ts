import type { AgentUsageData } from '@codebuff/common/types/contracts/llm'
import type { ChatTurnUsage } from '../types/chat'

/**
 * Sums one turn's provider usage receipts into the object written to
 * `metadata.usage` in chat-messages.json, which usage trackers (ccusage and
 * others) read per assistant message.
 *
 * Key names follow those trackers: the SDK's `cachedInputTokens` is recorded as
 * `cacheReadInputTokens`, and a turn's cache write count is not in the receipt,
 * so it is left out. Reasoning tokens are only recorded when every receipt of
 * the turn reported them, so the sum is never a half count.
 */
export function createTurnUsageAccumulator() {
  let usage: ChatTurnUsage | undefined
  let everyReceiptHadReasoning = true

  return {
    add(receipt: AgentUsageData): void {
      everyReceiptHadReasoning &&=
        receipt.reasoningOutputTokens !== undefined
      const next: ChatTurnUsage = {
        inputTokens: (usage?.inputTokens ?? 0) + receipt.inputTokens,
        outputTokens: (usage?.outputTokens ?? 0) + receipt.outputTokens,
        cacheReadInputTokens:
          (usage?.cacheReadInputTokens ?? 0) + receipt.cachedInputTokens,
        totalTokens: (usage?.totalTokens ?? 0) + receipt.totalTokens,
      }
      if (everyReceiptHadReasoning) {
        next.reasoningOutputTokens =
          (usage?.reasoningOutputTokens ?? 0) +
          (receipt.reasoningOutputTokens ?? 0)
      }
      usage = next
    },

    /** The turn's sum so far, or undefined before the first receipt. */
    get(): ChatTurnUsage | undefined {
      return usage
    },
  }
}
