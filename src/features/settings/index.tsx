import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Button } from '../../ui/components/button';
import { useTranslation } from '../../i18n';

export interface SettingsDialogProps {
  open: boolean;
  onClose(): void;
}

/** Placeholder: replaced by the settings ticket. */
export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('settings.title')}
      actions={
        <DialogClose asChild>
          <Button>{t('common.done')}</Button>
        </DialogClose>
      }
    />
  );
}
