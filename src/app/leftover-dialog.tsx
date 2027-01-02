import type { LeftoverDialogProps } from '@/common/types/app/leftover-dialog';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import { WINDOW_ONLY_PART } from '@/common/constants/editor/window-only-part';
import { errorReason } from '@/features/app-context';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';

// Beside an edit of the sheet the title stays: the screen is gone, and the edit is lost too
const WINDOW_ONLY_TITLES = {
  [WINDOW_ONLY_PART.schema]: 'closing.leftSchemaTitle',
  [WINDOW_ONLY_PART.contracts]: 'closing.leftContractsTitle',
  [WINDOW_ONLY_PART.contractsWithSheetEdit]: 'closing.leftTitle',
} as const satisfies Record<WindowOnlyPart, string>;

const WINDOW_ONLY_DESCRIPTIONS = {
  [WINDOW_ONLY_PART.schema]: ['closing.leftSchemaDescription'],
  [WINDOW_ONLY_PART.contracts]: ['closing.leftContractsDescription'],
  [WINDOW_ONLY_PART.contractsWithSheetEdit]: [
    'closing.leftDescription',
    'closing.leftContractsDescription',
  ],
} as const satisfies Record<WindowOnlyPart, readonly string[]>;

/** A screen went away with its last changes unwritten and the write failed: the user is told. */
export function LeftoverDialog({ leftover, onClose }: LeftoverDialogProps) {
  const { t } = useTranslation();
  const reason = leftover === null ? '' : errorReason(t, leftover.error);
  const part = leftover?.windowOnlyPart;
  const title = part ? WINDOW_ONLY_TITLES[part] : 'closing.leftTitle';
  const keys = part ? WINDOW_ONLY_DESCRIPTIONS[part] : (['closing.leftDescription'] as const);
  const description = keys.map((key) => t(key)).join(' ');

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onClose();
    }
  }

  return (
    <Dialog
      open={leftover !== null}
      onOpenChange={handleOpenChange}
      title={t(title)}
      description={<span data-testid="left-unsaved-dialog">{description}</span>}
      actions={
        <Button variant="primary" onClick={onClose}>
          {t('common.done')}
        </Button>
      }
    >
      {reason ? (
        <p role="alert" className="text-body text-danger">
          {reason}
        </p>
      ) : null}
    </Dialog>
  );
}
