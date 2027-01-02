import type { TFunction } from 'i18next';
import type { LeaveDialogProps } from '@/common/types/features/editor/screen/leave-dialog';
import type { LeaveQuestion } from '@/common/types/features/editor/session/project-session';
import { WINDOW_ONLY_PART } from '@/common/constants/editor/window-only-part';
import { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { errorReason, failedSaveText } from '@/features/app-context';
import { LeaveDiscardButton } from './leave-discard-button';

const USUAL_TEXTS = {
  title: 'closing.leaveTitle',
  descriptions: ['closing.leaveDescription'],
} as const;

// The sentences of `descriptions` are said one after another
const WINDOW_ONLY_TEXTS = {
  [WINDOW_ONLY_PART.schema]: {
    title: 'closing.leaveSchemaTitle',
    descriptions: ['closing.leaveSchemaDescription'],
  },
  [WINDOW_ONLY_PART.contracts]: {
    title: 'closing.leaveContractsTitle',
    descriptions: ['closing.leaveContractsDescription'],
  },
  [WINDOW_ONLY_PART.contractsWithSheetEdit]: {
    title: 'closing.leaveTitle',
    descriptions: ['closing.leaveDescription', 'closing.leaveContractsDescription'],
  },
} as const;

function failureText(t: TFunction, question: LeaveQuestion): string {
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = errorReason(t, question.error);
  const failed = failedSaveText(t, question);

  return reason ? `${failed} ${reason}` : failed;
}

/** The same three answers as when the window closes. */
export function LeaveDialog({ question, onAnswer }: LeaveDialogProps) {
  const { t } = useTranslation();
  // Half of a linked step is on disk: leaving without saving would keep the halves apart
  const isHalfSaved = question?.hasHalfSavedLink === true;
  const part = question?.windowOnlyPart;
  const texts = part ? WINDOW_ONLY_TEXTS[part] : USUAL_TEXTS;
  const name = question?.name ?? '';
  const description = texts.descriptions.map((key) => t(key, { name })).join(' ');

  // Esc and a click outside mean "Cancel"
  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onAnswer(LEAVE_ANSWER.cancel);
    }
  }

  return (
    <Dialog
      open={question !== null}
      onOpenChange={handleOpenChange}
      title={t(texts.title)}
      description={
        <>
          <span data-testid="leave-dialog-text">{description}</span>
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
