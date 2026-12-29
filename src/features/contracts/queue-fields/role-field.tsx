import type { QueueRole } from '../../../common/types/model/contracts/queue';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { QUEUE_ROLE } from '../../../common/constants/model/queue-role';
import { directionFor, queueRole } from '../../../model/contracts';
import { SegmentedControl } from '../../../ui/components/segmented';
import { useEdit } from '../edit-context';

/** Роль участника на этой связи: «публикует» / «читает»; это направление сообщения, только этой связи (FR-68). */
export function RoleField() {
  const ctx = useEdit();
  const { t, queue } = ctx;

  if (queue === null) {
    return null;
  }

  const direction =
    ctx.raw['direction'] === MESSAGE_DIRECTION.backward
      ? MESSAGE_DIRECTION.backward
      : MESSAGE_DIRECTION.forward;
  const label = t('form.role', { node: queue.participant });

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl<QueueRole>
        aria-label={label}
        options={[
          { value: QUEUE_ROLE.publishes, label: t('role.publishes') },
          { value: QUEUE_ROLE.reads, label: t('role.reads') },
        ]}
        value={queueRole(direction, queue.end)}
        onValueChange={(role) => ctx.set(['direction'], directionFor(role, queue.end))}
      />
    </div>
  );
}
