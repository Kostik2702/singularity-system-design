import type { ContractsBlock } from '@/common/types/editor/store';
import type { ProjectError } from '@/common/types/storage/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { START_OVER_COPY } from '@/common/constants/features/start-over-copy';
import type { Translate } from './translate';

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

/** The keys of the text and the title of the panel, and the values they take. */
export interface BlockedTexts {
  key: string;
  titleKey: string;
  params: Record<string, unknown>;
}

export interface StartOverDialogProps {
  kind: BlockedPanelActions['startOver'];
  isOpen: boolean;
  onOpenChange: (isNextOpen: boolean) => void;
  onConfirm: () => void;
  isRetrying: boolean;
  schemaName: string;
  t: Translate;
}

export interface StartFailureProps {
  refusal: ProjectError | null | undefined;
  path: string;
  t: Translate;
}
