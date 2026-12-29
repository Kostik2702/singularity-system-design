import { useState } from 'react';
import type { PickDialogProps } from '../../common/types/features/contracts/pick-dialog';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import type { RadioCardOption } from '../../common/types/ui/radio-card';
import { I18N_NAMESPACE } from '../../common/constants/i18n/i18n-namespace';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { RadioCard } from '../../ui/components/radio-card';

const NEW = 'new';

/**
 * «Добавить сообщение» на связи очереди (FR-72): новое или одно из сообщений очереди, описанных на других её связях.
 * Показываются имя и канал; участников и связей нет (S-12.9).
 */
export function PickDialog({ groups, queueName, t, onConfirm, onClose }: PickDialogProps) {
  const [choice, setChoice] = useState<string>(NEW);

  function handleConfirm() {
    const chosen = groups.find((_, i) => String(i) === choice);

    onConfirm(chosen === undefined ? null : chosen.sample);
  }

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onClose();
    }
  }

  return (
    <Dialog
      open
      onOpenChange={handleOpenChange}
      title={t('queue.pickTitle')}
      description={t('queue.pickText', { queue: queueName })}
      data-testid="pick-message-dialog"
      scrollBody={groups.length > 0}
      actions={
        <>
          <DialogClose asChild>
            <Button>{t('common.cancel', { ns: I18N_NAMESPACE.translation })}</Button>
          </DialogClose>
          <Button variant="primary" onClick={handleConfirm}>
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
          ...groups.map(groupOption),
        ]}
      />
    </Dialog>
  );
}

/** A message without a channel gets a card without a second line. */
function groupOption({ key }: QueueMessageGroup, index: number): RadioCardOption {
  const option: RadioCardOption = { value: String(index), title: key.name };

  if (key.channel.trim() !== '') {
    option.description = key.channel;
  }

  return option;
}
