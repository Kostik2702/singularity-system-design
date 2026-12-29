import type { ContractsBlock } from '../../editor/store';
import type { ProjectError } from '../../storage/project';
import type { Translate } from './translate';
import type { ValueOf } from '../../shared/value-of';
import type { START_OVER_COPY } from '../../../constants/features/start-over-copy';

export type BlockCode = ContractsBlock['code'];

/** Кнопки панели блокировки для одной причины. */
export interface BlockedPanelActions {
  retry: boolean;
  startOver: ValueOf<typeof START_OVER_COPY> | null;
}

export interface BlockedPanelProps {
  block: ContractsBlock;
  schemaName: string;
  /** Имя схемы-владельца для `foreign` и `conflict`; без имени у `foreign` свой текст, у `conflict` - id. */
  ownerName: string | undefined;
  retrying: boolean;
  startFailed: boolean;
  /** Отказ «Начать заново» с причиной (не сбой записи): она вместо общей фразы о папке (SSD-715, SSD-835). */
  startRefusal?: ProjectError | null;
  t: Translate;
  onRetry: () => void;
  onStartOver: () => Promise<void>;
  onExit: () => void;
}
