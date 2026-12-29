import { errorReason } from '../features/app-context';
import { useTranslation } from '../i18n';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';
import type { LeftoverDialogProps } from '../common/types/app/leftover-dialog';

/** A screen went away with its last changes unwritten and the write failed: the user is told. */
export function LeftoverDialog({ leftover, onClose }: LeftoverDialogProps) {
  const { t } = useTranslation();
  const reason = leftover === null ? '' : errorReason(t, leftover.error);

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onClose();
    }
  }

  return (
    <Dialog
      open={leftover !== null}
      onOpenChange={handleOpenChange}
      title={t('closing.leftTitle')}
      description={<span data-testid="left-unsaved-dialog">{t('closing.leftDescription')}</span>}
      actions={
        <Button variant="primary" onClick={onClose}>
          {t('common.done')}
        </Button>
      }
    >
      {reason ? (
        <p role="alert" className="text-body text-danger">
          {reason}
        </p>
      ) : null}
    </Dialog>
  );
}
