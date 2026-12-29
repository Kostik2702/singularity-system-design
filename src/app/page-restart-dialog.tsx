import { useTranslation } from '../i18n';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';
import type { PageRestartDialogProps } from '../common/types/app/page-restart-dialog';

/** The page crashed with a project open and started over: the user is told and may go back to it. */
export function PageRestartDialog({ open, onBack, onOpen }: PageRestartDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      // Esc and a click outside: the same as "Back to projects"
      onOpenChange={(next) => {
        if (!next) {
          onBack();
        }
      }}
      title={t('app.restarted.title')}
      description={t('app.restarted.text')}
      actions={
        <>
          <Button variant="quiet" onClick={onBack}>
            {t('app.restarted.back')}
          </Button>
          <Button variant="primary" autoFocus onClick={onOpen}>
            {t('app.restarted.open')}
          </Button>
        </>
      }
    />
  );
}
