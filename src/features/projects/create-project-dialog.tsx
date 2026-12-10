import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Icon } from '../../ui/components/icon';
import { Input } from '../../ui/components/input';
import { useTranslation } from '../../i18n';
import { createProject } from '../../storage/projects';
import type { ProjectError } from '../../storage/projects';
import { projectErrorText, useAppContext } from '../app-context';
import { alertClass } from './styles';

export function CreateProjectDialog({ onCreated }: { onCreated(): void }) {
  const { t } = useTranslation();
  const { storage, projectsRoot } = useAppContext();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<ProjectError | null>(null);

  const canCreate = name.trim() !== '';

  const handleDialogChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setName('');
      setCreateError(null);
    }
  };

  const submit = async () => {
    if (!canCreate) return;
    const result = await createProject(storage, projectsRoot, name);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    handleDialogChange(false);
    onCreated();
  };

  const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void submit();
  };

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={handleDialogChange}
      trigger={
        <Button
          variant="primary"
          className="h-control-md px-3.5 font-semibold"
          data-testid="create-project"
        >
          <Icon name="plus" />
          {t('projects.createProject')}
        </Button>
      }
      title={t('projects.createProject')}
      actions={
        <>
          <DialogClose asChild>
            <Button variant="quiet">{t('common.cancel')}</Button>
          </DialogClose>
          <Button variant="primary" disabled={!canCreate} onClick={() => void submit()}>
            {t('common.create')}
          </Button>
        </>
      }
    >
      <Input
        label={t('projects.create.name')}
        value={name}
        autoFocus
        onChange={(event) => {
          setName(event.target.value);
          setCreateError(null);
        }}
        onKeyDown={onNameKeyDown}
      />
      {createError ? (
        <p role="alert" className={alertClass}>
          {projectErrorText(t, createError, 'write')}
        </p>
      ) : null}
    </Dialog>
  );
}
