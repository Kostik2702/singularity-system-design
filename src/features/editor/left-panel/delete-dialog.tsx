import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog, DialogClose } from '../../../ui/components/dialog';
import type { DeleteSchemaDialogProps } from '../../../common/types/features/editor/delete-dialog';

/** Вопрос об удалении схемы; отдельно от списка: его открывают и вне его (SSD-835). */
export function DeleteSchemaDialog({
  schemas,
  schema,
  onConfirm,
  onClose,
}: DeleteSchemaDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={schema !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title={t('editor.left.deleteDiagram')}
      description={t('editor.left.deleteDiagramConfirm', {
        name: schema?.name ?? '',
        index: schemas.findIndex((other) => other.id === schema?.id) + 1,
        total: schemas.length,
      })}
      actions={
        <>
          <DialogClose asChild>
            <Button>{t('common.cancel')}</Button>
          </DialogClose>
          <Button
            variant="danger"
            onClick={() => {
              if (schema) {
                onConfirm(schema);
              }

              onClose();
            }}
          >
            {t('common.delete')}
          </Button>
        </>
      }
    />
  );
}
