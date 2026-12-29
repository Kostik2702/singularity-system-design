import type { CreateProjectActionsProps } from '../../../common/types/features/projects/create-project-dialog';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { DialogClose } from '../../../ui/components/dialog';

export function CreateProjectActions({ disabled, creating, onCreate }: CreateProjectActionsProps) {
  const { t } = useTranslation();

  return (
    <>
      <DialogClose asChild>
        <Button variant="quiet">{t('common.cancel')}</Button>
      </DialogClose>
      <Button
        variant="primary"
        disabled={disabled}
        aria-busy={creating || undefined}
        onClick={onCreate}
      >
        {t('common.create')}
      </Button>
    </>
  );
}
