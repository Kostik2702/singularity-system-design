import { Notice } from '@/ui/components/notice';
import { useEdit } from '@/features/contracts/edit-context';

/** Общее сообщение (FR-70) и «описание подставлено» (FR-71): уведомления над полями. */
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
      {queue.joined ? (
        <Notice view="inline" tone="info">
          {t('queue.joined')}
        </Notice>
      ) : null}
    </>
  );
}
