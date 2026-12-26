/**
 * Pagination for the transcript's top-level messages.
 *
 * By default only the newest batch is shown. Once the reader loads older
 * messages, the number of hidden messages stays fixed as new messages arrive,
 * so sending a message does not hide a message the reader just revealed.
 */
export const MESSAGE_BATCH_SIZE = 6

export interface MessagePaginationWindow {
  hiddenCount: number
  visibleCount: number
}

/**
 * Compute the visible window for `total` top-level messages.
 *
 * `hiddenCount` is null until the reader loads older messages. In that state
 * the window follows the newest batch. Once set, it is clamped to the messages
 * that exist, so a shrinking transcript never leaves a negative window.
 */
export function getMessagePaginationWindow(
  total: number,
  hiddenCount: number | null,
  batchSize: number = MESSAGE_BATCH_SIZE,
): MessagePaginationWindow {
  const maxHidden = Math.max(0, total - batchSize)
  const hidden =
    hiddenCount === null
      ? maxHidden
      : Math.min(Math.max(0, hiddenCount), maxHidden)
  return { hiddenCount: hidden, visibleCount: total - hidden }
}

/** Hide one more batch of older messages, never below zero. */
export function loadPreviousMessageWindow(
  total: number,
  hiddenCount: number | null,
  batchSize: number = MESSAGE_BATCH_SIZE,
): number {
  const current =
    hiddenCount === null ? Math.max(0, total - batchSize) : hiddenCount
  return Math.max(0, current - batchSize)
}
