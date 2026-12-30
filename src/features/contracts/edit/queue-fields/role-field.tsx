import type { QueueRole } from '@/common/types/model/contracts/queue';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import { directionFor, queueRole } from '@/model/contracts';
import { SegmentedControl } from '@/ui/components/segmented';
import { useEdit } from '@/features/contracts/edit/edit-context';

/** A role is stored as the message direction, so it belongs to this connection only. */
export function RoleField() {
  const context = useEdit();
  const { t, queue } = context;

  if (queue === null) {
    return null;
  }

  const direction =
    context.raw['direction'] === MESSAGE_DIRECTION.backward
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
        onValueChange={(role) => context.set(['direction'], directionFor(role, queue.end))}
      />
    </div>
  );
}
