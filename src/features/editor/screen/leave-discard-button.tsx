import type { LeaveDialogProps } from '@/common/types/features/editor/screen/leave-dialog';
import { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';

export function LeaveDiscardButton({ onAnswer }: Pick<LeaveDialogProps, 'onAnswer'>) {
  const { t } = useTranslation();

  return (
    <Button
      variant="danger"
      data-testid="leave-discard"
      onClick={() => onAnswer(LEAVE_ANSWER.discard)}
    >
      {t('closing.discard')}
    </Button>
  );
}
