import type { TFunction } from 'i18next';
import type { LeaveDialogProps } from '../../../common/types/features/editor/leave-dialog';
import type { LeaveQuestion } from '../../../common/types/features/editor/project-session';
import { LEAVE_ANSWER } from '../../../common/constants/features/leave-answer';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { errorReason } from '../../app-context';
import { LeaveDiscardButton } from './leave-discard-button';

function failureText(t: TFunction, question: LeaveQuestion): string {
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = errorReason(t, question.error);
  // Beside that half the contracts are said to be written: the words stay those of the diagram
  const isOfContracts = question.contractsRefused && question.linkedHalfSaved !== true;
  const failed = t(isOfContracts ? 'closing.failedContracts' : 'closing.failed');

  return reason ? `${failed} ${reason}` : failed;
}

/** The question before a schema with changes that would be lost is left: the same three answers as when the window closes. */
export function LeaveDialog({ question, onAnswer }: LeaveDialogProps) {
  const { t } = useTranslation();
  // Half of a linked step is on disk (С-27): leaving without saving would keep the halves apart
  const isHalfSaved = question?.linkedHalfSaved === true;

  // Esc and a click outside: "Cancel"
  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onAnswer(LEAVE_ANSWER.cancel);
    }
  }

  return (
    <Dialog
      open={question !== null}
      onOpenChange={handleOpenChange}
      title={t('closing.leaveTitle')}
      description={
        <>
          <span data-testid="leave-dialog-text">
            {t('closing.leaveDescription', { name: question?.name ?? '' })}
          </span>
          {isHalfSaved ? (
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
          {isHalfSaved ? null : <LeaveDiscardButton onAnswer={onAnswer} />}
          <Button
            variant="primary"
            data-testid="leave-save"
            autoFocus={isHalfSaved}
            onClick={() => onAnswer(LEAVE_ANSWER.save)}
          >
            {t('closing.save')}
          </Button>
        </>
      }
    >
      {question?.error ? (
        <p role="alert" className="text-body text-danger">
          {failureText(t, question)}
        </p>
      ) : null}
    </Dialog>
  );
}
