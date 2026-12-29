import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { Translate } from './translate';

export interface PickDialogProps {
  groups: readonly QueueMessageGroup[];
  queueName: string;
  t: Translate;
  /** `null`: a new message; else the source of the shared content. */
  onConfirm: (source: EdgeContractRef | null) => void;
  onClose: () => void;
}
