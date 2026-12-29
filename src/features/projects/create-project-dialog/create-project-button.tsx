import { useState, type MouseEvent } from 'react';
import type { CreateProjectButtonProps } from '../../../common/types/features/projects/create-project-dialog';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';

export function CreateProjectButton({
  testId = 'create-project',
  openedBy,
  onOpen,
}: CreateProjectButtonProps) {
  const { t } = useTranslation();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);

  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    // WebKit gives a clicked button no focus, and the focus is to come back here.
    event.currentTarget.focus();
    onOpen(event.currentTarget);
  }

  return (
    <Button
      ref={setButton}
      variant="primary"
      className="h-control-md px-3.5 font-semibold"
      data-testid={testId}
      aria-haspopup="dialog"
      aria-expanded={button !== null && openedBy === button}
      onClick={handleClick}
    >
      <Icon name="plus" />
      {t('projects.createProject')}
    </Button>
  );
}
