import { useState } from 'react';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { RadioCard } from '../../ui/components/radio-card';

const NEW = 'new';

/**
 * «Добавить сообщение» на связи очереди (FR-72): новое или одно из сообщений очереди, описанных на других её связях.
 * Показываются имя и канал; участников и связей нет (S-12.9).
 */
export function PickDialog({
  groups,
  queueName,
  t,
  onConfirm,
  onClose,
}: {
  groups: readonly QueueMessageGroup[];
  queueName: string;
  t: Translate;
  /** `null` - новое сообщение; иначе источник общего содержимого. */
  onConfirm: (source: { edgeId: string; contractId: string } | null) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<string>(NEW);
  const confirm = () => {
    const group = groups.find((_, i) => String(i) === choice);

    onConfirm(group === undefined ? null : group.sample);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title={t('queue.pickTitle')}
      description={t('queue.pickText', { queue: queueName })}
      data-testid="pick-message-dialog"
      scrollBody={groups.length > 0}
      actions={
        <>
          <DialogClose asChild>
            <Button>{t('common.cancel', { ns: 'translation' })}</Button>
          </DialogClose>
          <Button variant="primary" onClick={confirm}>
            {t('queue.pickConfirm')}
          </Button>
        </>
      }
    >
      <RadioCard
        aria-label={t('queue.pickTitle')}
        value={choice}
        onValueChange={setChoice}
        options={[
          { value: NEW, title: t('queue.pickNew'), description: t('queue.pickNewText') },
          ...groups.map((g, i) => ({
            value: String(i),
            title: g.key.name,
            ...(g.key.channel.trim() === '' ? {} : { description: g.key.channel }),
          })),
        ]}
      />
    </Dialog>
  );
}
