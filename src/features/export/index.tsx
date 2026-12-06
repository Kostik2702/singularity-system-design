import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Button } from '../../ui/components/button';
import { useTranslation } from '../../i18n';
import type { ProjectFile, SchemaFile } from '../../model';

export interface ExportDialogProps {
  open: boolean;
  onClose(): void;
  /** Structurally the same as the project type of src/storage/projects. */
  project: { dir: string; manifest: ProjectFile };
  schema: SchemaFile;
}

/** Placeholder: replaced by the export-dialog ticket. */
export function ExportDialog({ open, onClose }: ExportDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('export.title')}
      actions={
        <DialogClose asChild>
          <Button>{t('common.done')}</Button>
        </DialogClose>
      }
    />
  );
}
