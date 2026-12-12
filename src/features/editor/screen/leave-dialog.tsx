import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { errorReason } from '../../app-context';
import type { LeaveAnswer, LeaveQuestion } from './project-session';

export interface LeaveDialogProps {
  /** Null: no question, the dialog is closed. */
  question: LeaveQuestion | null;
  onAnswer(answer: LeaveAnswer): void;
}

/** The question before a schema with changes that would be lost is left: the same three answers as when the window closes. */
export function LeaveDialog({ question, onAnswer }: LeaveDialogProps) {
  const { t } = useTranslation();
  // Made at render time so a language switch applies; the technical `message` is never shown
  const reason = question?.error ? errorReason(t, question.error) : '';
  return (
    <Dialog
      open={question !== null}
      // Esc and a click outside: "Cancel"
      onOpenChange={(next) => {
        if (!next) onAnswer('cancel');
      }}
      title={t('closing.leaveTitle')}
      description={
        <span data-testid="leave-dialog-text">
          {t('closing.leaveDescription', { name: question?.name ?? '' })}
        </span>
      }
      data-testid="leave-dialog"
      actions={
        <>
          <Button variant="quiet" data-testid="leave-cancel" onClick={() => onAnswer('cancel')}>
            {t('closing.cancel')}
          </Button>
          <Button variant="danger" data-testid="leave-discard" onClick={() => onAnswer('discard')}>
            {t('closing.discard')}
          </Button>
          <Button variant="primary" data-testid="leave-save" onClick={() => onAnswer('save')}>
            {t('closing.save')}
          </Button>
        </>
      }
    >
      {question?.error ? (
        <p role="alert" className="text-body text-danger">
          {reason ? `${t('closing.failed')} ${reason}` : t('closing.failed')}
        </p>
      ) : null}
    </Dialog>
  );
}
