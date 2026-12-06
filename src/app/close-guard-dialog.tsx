import { useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';
import type { CloseGuard } from './close-guard';

/** The question when the window is asked to close with unsaved changes. */
export function CloseGuardDialog({ guard }: { guard: CloseGuard }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(guard.subscribe, guard.getState);
  return (
    <Dialog
      open={state.open}
      // Esc and a click outside are the same as the "Cancel" button
      onOpenChange={(next) => {
        if (!next) guard.answer('cancel');
      }}
      title={t('closing.title')}
      // The marker sits on the visible description text, so a visibility wait on it passes while the window is open
      description={<span data-testid="close-guard-dialog">{t('closing.description')}</span>}
      actions={
        <>
          <Button
            variant="quiet"
            data-testid="close-guard-cancel"
            disabled={state.busy}
            onClick={() => guard.answer('cancel')}
          >
            {t('closing.cancel')}
          </Button>
          <Button
            variant="danger"
            data-testid="close-guard-discard"
            disabled={state.busy}
            onClick={() => guard.answer('discard')}
          >
            {t('closing.discard')}
          </Button>
          <Button
            variant="primary"
            data-testid="close-guard-save"
            disabled={state.busy}
            onClick={() => guard.answer('save')}
          >
            {state.busy ? t('closing.saving') : t('closing.save')}
          </Button>
        </>
      }
    >
      {state.error ? (
        <p role="alert" className="text-body text-danger">
          {t('closing.failed')} {state.error.message}
        </p>
      ) : null}
    </Dialog>
  );
}
