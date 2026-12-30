import type { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';

/**
 * `hold` / `release`: the window asks about closing; meanwhile a draft of a group > 1 stays in its
 * field.
 */
export type DraftFlushRequest =
  DraftFlushReason | typeof DRAFT_FLUSH_REQUEST.hold | typeof DRAFT_FLUSH_REQUEST.release;

/**
 * A queue name or channel whose field goes without blur. A group of one commits; a bigger one is
 * asked about on `save` (Ctrl/Cmd+S) and dropped, like "Revert", on `leave` (window close).
 */
export type DraftFlushReason = typeof DRAFT_FLUSH_REQUEST.save | typeof DRAFT_FLUSH_REQUEST.leave;
