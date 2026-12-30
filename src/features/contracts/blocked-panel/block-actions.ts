import type {
  BlockCode,
  BlockedPanelActions,
} from '@/common/types/features/contracts/blocked-panel';
import { START_OVER_COPY } from '@/common/constants/features/contracts/start-over-copy';

/**
 * No "Start over" for `conflict`, where it cannot help: the path belongs to another schema.
 * Nor for `newer_version`: a file of a newer app version is never overwritten.
 */
export const BLOCK_ACTIONS: Readonly<Record<BlockCode, BlockedPanelActions>> = {
  missing: { canRetry: true, startOver: START_OVER_COPY.plain },
  corrupt: { canRetry: true, startOver: START_OVER_COPY.withCopy },
  foreign: { canRetry: false, startOver: START_OVER_COPY.withCopy },
  newer_version: { canRetry: false, startOver: null },
  io: { canRetry: true, startOver: null },
  conflict: { canRetry: false, startOver: null },
};
