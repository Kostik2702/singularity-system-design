import type { ChangeTypeDialogProps } from '../../../common/types/features/editor/change-type-dialog';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { describeTypeChange } from './type-change-text';

export function ChangeTypeDialog(props: ChangeTypeDialogProps) {
  const { schema, node, edges, pendingType, onCancel, onConfirm } = props;
  const { t } = useTranslation();

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onCancel();
    }
  }

  return (
    <Dialog
      open={pendingType !== null}
      onOpenChange={handleOpenChange}
      data-testid="change-type-confirm"
      title={t('editor.inspector.changeType.title')}
      description={describeTypeChange(t, { schema, node, edges, pendingType })}
      actions={
        <>
          <Button variant="quiet" data-testid="change-type-confirm-cancel" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" data-testid="change-type-confirm-ok" onClick={onConfirm}>
            {t('editor.inspector.changeType.confirm')}
          </Button>
        </>
      }
    />
  );
}
