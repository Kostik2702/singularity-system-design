import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { Translate } from './translate';

export interface PickDialogProps {
  groups: readonly QueueMessageGroup[];
  queueName: string;
  t: Translate;
  /** `null` - новое сообщение; иначе источник общего содержимого. */
  onConfirm: (source: EdgeContractRef | null) => void;
  onClose: () => void;
}
