import type {
  BlockCode,
  BlockedPanelActions,
} from '@/common/types/features/contracts/blocked-panel';
import { START_OVER_COPY } from '@/common/constants/features/start-over-copy';

/** No "Start over" for `conflict`, where it cannot help: the path belongs to another schema.
 *  Nor for `newer_version`: a file of a newer app version is never overwritten. */
export const BLOCK_ACTIONS: Readonly<Record<BlockCode, BlockedPanelActions>> = {
  missing: { retry: true, startOver: START_OVER_COPY.plain },
  corrupt: { retry: true, startOver: START_OVER_COPY.copy },
  foreign: { retry: false, startOver: START_OVER_COPY.copy },
  newer_version: { retry: false, startOver: null },
  io: { retry: true, startOver: null },
  conflict: { retry: false, startOver: null },
};
