import type { MouseEvent } from 'react';
import type { SavedApartDialogProps } from '@/common/types/features/editor/screen/saved-apart';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';

export function SavedApartDialog({ shown, name, onKeep, onDelete }: SavedApartDialogProps) {
  const { t } = useTranslation();

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      onKeep();
    }
  }

  // The second click of a double one does not answer the window
  function handleKeep(event: MouseEvent) {
    if (event.detail < 2) {
      onKeep();
    }
  }

  function handleDelete(event: MouseEvent) {
    if (event.detail < 2) {
      onDelete();
    }
  }

  return (
    <Dialog
      open={shown !== null}
      onOpenChange={handleOpenChange}
      title={t('editor.screen.savedApart.title')}
      description={
        <>
          {t('editor.screen.savedApart.text', { name })}
          {shown?.isMissingContracts ? ` ${t('editor.screen.savedApart.noContracts')}` : null}
        </>
      }
      actions={
        <>
          <Button onClick={handleKeep}>{t('editor.screen.savedApart.keep')}</Button>
          <Button variant="danger" onClick={handleDelete}>
            {t('editor.left.deleteDiagram')}
          </Button>
        </>
      }
    />
  );
}
