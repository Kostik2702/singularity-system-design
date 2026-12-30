import { Notice } from '@/ui/components/notice';
import { useEdit } from '@/features/contracts/edit/edit-context';

export function QueueNotices() {
  const { t, queue } = useEdit();

  if (queue === null) {
    return null;
  }

  return (
    <>
      {queue.groupSize > 1 ? (
        <Notice view="inline" tone="info">
          {t('queue.sharedUsage', { count: queue.groupSize })}
        </Notice>
      ) : null}
      {queue.isJoined ? (
        <Notice view="inline" tone="info">
          {t('queue.joined')}
        </Notice>
      ) : null}
    </>
  );
}
