import type { TFunction } from 'i18next';
import { useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';
import type { CloseGuard } from './close-guard';

/** The failed project operation an error carries, found by shape (the editor screen's class is off limits to this layer). */
function projectErrorOf(error: Error): { code: string; path: string } | null {
  const inner = (error as { projectError?: unknown }).projectError;
  if (typeof inner !== 'object' || inner === null) return null;
  const { code, path } = inner as { code?: unknown; path?: unknown };
  return typeof code === 'string' && typeof path === 'string' ? { code, path } : null;
}

/** Why the project operation failed, in words; empty when the error carries no project failure. */
export function failureReason(t: TFunction, error: Error): string {
  const failure = projectErrorOf(error);
  if (failure === null) return '';
  const key =
    failure.code === 'corrupt'
      ? 'errors.fileCorrupted'
      : failure.code === 'newer_version'
        ? 'errors.fileTooNew'
        : 'errors.writeFailed';
  return t(key, { path: failure.path });
}

/** The question when the window is asked to close with unsaved changes. */
export function CloseGuardDialog({ guard }: { guard: CloseGuard }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(guard.subscribe, guard.getState);
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = state.error ? failureReason(t, state.error) : '';
  const kind = state.kind;
  const description =
    kind === 'slow'
      ? t('closing.slowDescription')
      : kind === 'operation'
        ? t('closing.operationDescription')
        : t('closing.description');
  return (
    <Dialog
      open={state.open}
      // Esc and a click outside: "Cancel", and while waiting for a write only "Keep waiting" (never closes)
      onOpenChange={(next) => {
        if (!next) guard.answer(kind === 'slow' ? 'wait' : 'cancel');
      }}
      title={t('closing.title')}
      // The marker sits on the visible description text, so a visibility wait on it passes while the window is open
      description={<span data-testid="close-guard-dialog">{description}</span>}
      actions={
        kind === undefined ? (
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
        ) : (
          <>
            <Button
              variant="quiet"
              data-testid={kind === 'slow' ? 'close-guard-wait' : 'close-guard-cancel'}
              onClick={() => guard.answer(kind === 'slow' ? 'wait' : 'cancel')}
            >
              {kind === 'slow' ? t('closing.keepWaiting') : t('closing.cancel')}
            </Button>
            <Button
              variant="danger"
              data-testid="close-guard-close-anyway"
              onClick={() => guard.answer('discard')}
            >
              {t('closing.closeAnyway')}
            </Button>
          </>
        )
      }
    >
      {state.error ? (
        <p role="alert" className="text-body text-danger">
          {kind === 'operation'
            ? reason
            : reason
              ? `${t('closing.failed')} ${reason}`
              : t('closing.failed')}
        </p>
      ) : null}
    </Dialog>
  );
}
