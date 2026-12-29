import type { StartOverDialogProps } from '../../../common/types/features/contracts/blocked-panel';
import { START_OVER_COPY } from '../../../common/constants/features/start-over-copy';
import { I18N_NAMESPACE } from '../../../common/constants/i18n/i18n-namespace';
import { Button } from '../../../ui/components/button';
import { Dialog, DialogClose } from '../../../ui/components/dialog';

/** "Start over" with its question; nothing when the reason of the block does not allow it. */
export function StartOverDialog({
  kind,
  isOpen,
  onOpenChange,
  onConfirm,
  isRetrying,
  schemaName,
  t,
}: StartOverDialogProps) {
  if (kind === null) {
    return null;
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={onOpenChange}
      trigger={
        <Button variant="danger" data-focus="startOver" aria-disabled={isRetrying || undefined}>
          {t('blocked.startOver')}
        </Button>
      }
      title={t('startOver.title')}
      description={t(
        kind === START_OVER_COPY.copy ? 'startOver.textBackup' : 'startOver.textMissing',
        { schema: schemaName },
      )}
      actions={
        <>
          <DialogClose asChild>
            <Button>{t('common.cancel', { ns: I18N_NAMESPACE.translation })}</Button>
          </DialogClose>
          <Button variant="danger" onClick={onConfirm}>
            {t('startOver.confirm')}
          </Button>
        </>
      }
    />
  );
}
