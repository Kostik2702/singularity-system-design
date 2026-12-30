import type { ContractsBlock } from '@/common/types/editor/store';
import type { ProjectError } from '@/common/types/storage/projects/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { START_OVER_COPY } from '@/common/constants/features/contracts/start-over-copy';
import type { Translate } from './translate';

export type BlockCode = ContractsBlock['code'];

export interface BlockedPanelActions {
  canRetry: boolean;
  startOver: ValueOf<typeof START_OVER_COPY> | null;
}

export interface BlockedPanelProps {
  block: ContractsBlock;
  schemaName: string;
  /**
   * For `foreign` and `conflict`. Without a name `foreign` has its own text and `conflict` shows
   * the id.
   */
  ownerName: string | undefined;
  isTrying: boolean;
  hasStartFailed: boolean;
  /**
   * Why "Start over" was refused, when not by a failed write: shown instead of the words about the
   * folder.
   */
  startRefusal?: ProjectError | null;
  t: Translate;
  onRetry: () => void;
  onStartOver: () => Promise<void>;
  onExit: () => void;
}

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
