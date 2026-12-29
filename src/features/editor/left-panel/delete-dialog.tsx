import type { ProjectSchemaEntry } from '../../../common/types/model/schema/project-file';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Dialog, DialogClose } from '../../../ui/components/dialog';

/** Вопрос об удалении схемы; отдельно от списка: его открывают и вне его (SSD-835). */
export function DeleteSchemaDialog({
  schemas,
  schema,
  onConfirm,
  onClose,
}: {
  /** Список, в котором вопрос называет место схемы: «N из M». */
  schemas: readonly ProjectSchemaEntry[];
  /** О какой схеме спрашивают; null - вопрос закрыт. */
  schema: ProjectSchemaEntry | null;
  onConfirm(schema: ProjectSchemaEntry): void;
  /** После любого ответа, после `onConfirm`. */
  onClose(): void;
}) {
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
