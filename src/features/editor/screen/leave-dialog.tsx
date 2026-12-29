import type { LeaveDialogProps } from '../../../common/types/features/editor/leave-dialog';
import { LEAVE_ANSWER } from '../../../common/constants/features/leave-answer';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { errorReason } from '../../app-context';

/** The question before a schema with changes that would be lost is left: the same three answers as when the window closes. */
export function LeaveDialog({ question, onAnswer }: LeaveDialogProps) {
  const { t } = useTranslation();
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = question?.error ? errorReason(t, question.error) : '';
  // Half of a linked step is on disk (С-27): leaving without saving would keep the halves apart
  const halfSaved = question?.linkedHalfSaved === true;
  // Beside that half the contracts are said to be written: the words stay those of the diagram
  const failed = t(
    question?.contractsRefused && !halfSaved ? 'closing.failedContracts' : 'closing.failed',
  );

  return (
    <Dialog
      open={question !== null}
      // Esc and a click outside: "Cancel"
      onOpenChange={(next) => {
        if (!next) {
          onAnswer(LEAVE_ANSWER.cancel);
        }
      }}
      title={t('closing.leaveTitle')}
      description={
        <>
          <span data-testid="leave-dialog-text">
            {t('closing.leaveDescription', { name: question?.name ?? '' })}
          </span>
          {halfSaved ? (
            <span className="mt-2 block" data-testid="leave-dialog-linked">
              {t('closing.linkedHalfSavedDescription')}
            </span>
          ) : null}
        </>
      }
      data-testid="leave-dialog"
      actions={
        <>
          <Button
            variant="quiet"
            data-testid="leave-cancel"
            onClick={() => onAnswer(LEAVE_ANSWER.cancel)}
          >
            {t('closing.cancel')}
          </Button>
          {halfSaved ? null : (
            <Button
              variant="danger"
              data-testid="leave-discard"
              onClick={() => onAnswer(LEAVE_ANSWER.discard)}
            >
              {t('closing.discard')}
            </Button>
          )}
          <Button
            variant="primary"
            data-testid="leave-save"
            autoFocus={halfSaved}
            onClick={() => onAnswer(LEAVE_ANSWER.save)}
          >
            {t('closing.save')}
          </Button>
        </>
      }
    >
      {question?.error ? (
        <p role="alert" className="text-body text-danger">
          {reason ? `${failed} ${reason}` : failed}
        </p>
      ) : null}
    </Dialog>
  );
}
