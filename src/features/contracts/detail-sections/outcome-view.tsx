import type {
  DetailOutcomeViewProps,
  EdgeEndNames,
} from '../../../common/types/features/contracts/contract-detail';
import type { MessageDirection } from '../../../common/types/model/contracts/contract';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { Tag } from '../../../ui/components/tag';

/** Стороны сообщения по направлению относительно стрелки связи. */
function directionText(direction: MessageDirection, ends: EdgeEndNames): string {
  return direction === MESSAGE_DIRECTION.forward
    ? `${ends.from} → ${ends.to}`
    : `${ends.to} → ${ends.from}`;
}

export function OutcomeView({ item, ends, children }: DetailOutcomeViewProps) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
      <div className="flex items-center gap-2">
        {item.code.trim() === '' ? null : <Tag tone={item.tone}>{item.code}</Tag>}
        {item.direction === undefined ? null : (
          <span className="text-body text-muted">{directionText(item.direction, ends)}</span>
        )}
        <span className="text-body text-muted">{item.description}</span>
      </div>
      {children}
    </div>
  );
}
