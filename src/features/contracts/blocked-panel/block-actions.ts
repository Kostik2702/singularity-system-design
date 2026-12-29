import type {
  BlockCode,
  BlockedPanelActions,
} from '../../../common/types/features/contracts/blocked-panel';
import { START_OVER_COPY } from '../../../common/constants/features/start-over-copy';

/** Кнопки панели по причине (ux.md §2.5): у `conflict` и `newer_version` нет «Начать заново». */
export const BLOCK_ACTIONS: Readonly<Record<BlockCode, BlockedPanelActions>> = {
  missing: { retry: true, startOver: START_OVER_COPY.plain },
  corrupt: { retry: true, startOver: START_OVER_COPY.copy },
  foreign: { retry: false, startOver: START_OVER_COPY.copy },
  newer_version: { retry: false, startOver: null },
  io: { retry: true, startOver: null },
  conflict: { retry: false, startOver: null },
};
