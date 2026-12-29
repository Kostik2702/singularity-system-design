import type { TFunction } from 'i18next';
import { useSyncExternalStore } from 'react';
import type { CloseGuardDialogProps, CloseQuestion } from '../common/types/app/close-guard';
import { CLOSE_QUESTION } from '../common/constants/app/close-question';
import { CLOSE_ANSWER } from '../common/constants/app/close-answer';
import { errorReason } from '../features/app-context';
import { useTranslation } from '../i18n';
import { Button } from '../ui/components/button';
import { Dialog } from '../ui/components/dialog';

/** The text of the window, by the question that is open. */
function closingDescription(t: TFunction, kind: CloseQuestion | undefined): string {
  if (kind === CLOSE_QUESTION.slow) {
    return t('closing.slowDescription');
  }

  if (kind === CLOSE_QUESTION.operation) {
    return t('closing.operationDescription');
  }

  return t('closing.description');
}

/** The words of an error: of a failed operation its reason alone, else what failed, and why if known. */
function closingError(kind: CloseQuestion | undefined, failed: string, reason: string): string {
  if (kind === CLOSE_QUESTION.operation) {
    return reason;
  }

  if (reason) {
    return `${failed} ${reason}`;
  }

  return failed;
}

/** Why the last write or the operation failed, in words; empty without an error. */
function reasonOf(t: TFunction, error: Error | null): string {
  return error ? errorReason(t, error) : '';
}

/** The question when the window is asked to close with unsaved changes. */
export function CloseGuardDialog({ guard }: CloseGuardDialogProps) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(guard.subscribe, guard.getState);
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = reasonOf(t, state.error);
  const kind = state.kind;
  const description = closingDescription(t, kind);
  // Half of a linked step is on disk (С-27): only "Cancel" and "Save" (the usual question only)
  const halfSaved = state.linkedHalfSaved === true;
  // Beside the half of a reversal the contracts are said to be written: the words stay those of the diagram
  const failed = t(
    state.contractsRefused && !halfSaved ? 'closing.failedContracts' : 'closing.failed',
  );

  return (
    <Dialog
      open={state.open}
      // Esc and a click outside: "Cancel", and while waiting for a write only "Keep waiting" (never closes)
      onOpenChange={(next) => {
        if (!next) {
          guard.answer(kind === CLOSE_QUESTION.slow ? CLOSE_ANSWER.wait : CLOSE_ANSWER.cancel);
        }
      }}
      title={t('closing.title')}
      // The marker sits on the visible description text, so a visibility wait on it passes while the window is open
      description={
        <>
          <span data-testid="close-guard-dialog">{description}</span>
          {halfSaved ? (
            <span className="mt-2 block" data-testid="close-guard-linked">
              {t('closing.linkedHalfSavedDescription')}
            </span>
          ) : null}
        </>
      }
      actions={
        kind === undefined ? (
          <>
            <Button
              variant="quiet"
              data-testid="close-guard-cancel"
              disabled={state.busy}
              onClick={() => guard.answer(CLOSE_ANSWER.cancel)}
            >
              {t('closing.cancel')}
            </Button>
            {halfSaved ? null : (
              <Button
                variant="danger"
                data-testid="close-guard-discard"
                disabled={state.busy}
                onClick={() => guard.answer(CLOSE_ANSWER.discard)}
              >
                {t('closing.discard')}
              </Button>
            )}
            <Button
              variant="primary"
              data-testid="close-guard-save"
              autoFocus={halfSaved}
              disabled={state.busy}
              onClick={() => guard.answer(CLOSE_ANSWER.save)}
            >
              {state.busy ? t('closing.saving') : t('closing.save')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="quiet"
              data-testid={kind === CLOSE_QUESTION.slow ? 'close-guard-wait' : 'close-guard-cancel'}
              onClick={() =>
                guard.answer(kind === CLOSE_QUESTION.slow ? CLOSE_ANSWER.wait : CLOSE_ANSWER.cancel)
              }
            >
              {kind === CLOSE_QUESTION.slow ? t('closing.keepWaiting') : t('closing.cancel')}
            </Button>
            <Button
              variant="danger"
              data-testid="close-guard-close-anyway"
              onClick={() => guard.answer(CLOSE_ANSWER.discard)}
            >
              {t('closing.closeAnyway')}
            </Button>
          </>
        )
      }
    >
      {state.error ? (
        <p role="alert" className="text-body text-danger">
          {closingError(kind, failed, reason)}
        </p>
      ) : null}
    </Dialog>
  );
}
