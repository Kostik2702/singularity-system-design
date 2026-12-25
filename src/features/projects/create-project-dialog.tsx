import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Icon } from '../../ui/components/icon';
import { Input, isComposingKey } from '../../ui/components/input';
import { useTranslation } from '../../i18n';
import { createProject } from '../../storage/projects';
import type { Project, ProjectError } from '../../storage/projects';
import { useAppContext } from '../app-context';
import { nameKey } from './same-names';
import { alertClass } from './styles';

export interface CreateProjectDialogProps {
  /** Names of the projects that were read; a name equal to one of them (`nameKey`) gets a warning. */
  existingNames: readonly string[];
  onCreated(project: Project): void;
  /** `data-testid` of the trigger button; a second trigger on the same screen needs its own. */
  triggerTestId?: string;
}

export function CreateProjectDialog({
  existingNames,
  onCreated,
  triggerTestId = 'create-project',
}: CreateProjectDialogProps) {
  const { t } = useTranslation();
  const { storage, projectsRoot } = useAppContext();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<ProjectError | null>(null);
  const [nameMissing, setNameMissing] = useState(false);
  const [creating, setCreating] = useState(false);
  // A ref, not only state: two triggers in one tick both see the same stale `creating`.
  const inFlight = useRef(false);
  const errorId = useId();
  const duplicateId = useId();

  const canCreate = name.trim() !== '';
  const duplicate =
    canCreate && existingNames.some((existing) => nameKey(existing) === nameKey(name));

  const handleDialogChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setName('');
      setCreateError(null);
      setNameMissing(false);
    }
  };

  const submit = async () => {
    if (!canCreate) {
      setNameMissing(true);
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setCreating(true);
    let result: Awaited<ReturnType<typeof createProject>>;
    try {
      result = await createProject(storage, projectsRoot, name);
    } finally {
      inFlight.current = false;
      setCreating(false);
    }
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    handleDialogChange(false);
    onCreated(result.value);
  };

  const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || isComposingKey(event)) return;
    event.preventDefault();
    // The repeats of a held Enter (also of the one that ended a composition) are not a new press.
    if (event.repeat) return;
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
          data-testid={triggerTestId}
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
          <Button
            variant="primary"
            disabled={!canCreate || creating}
            aria-busy={creating || undefined}
            onClick={() => void submit()}
          >
            {t('common.create')}
          </Button>
        </>
      }
    >
      <Input
        label={t('projects.create.name')}
        value={name}
        autoFocus
        aria-invalid={nameMissing || undefined}
        aria-describedby={nameMissing ? errorId : duplicate ? duplicateId : undefined}
        onChange={(event) => {
          setName(event.target.value);
          setCreateError(null);
          setNameMissing(false);
        }}
        onKeyDown={onNameKeyDown}
      />
      {nameMissing ? (
        <p id={errorId} role="alert" className={alertClass}>
          {t('projects.create.nameRequired')}
        </p>
      ) : null}
      {duplicate ? (
        <p id={duplicateId} role="status" className="text-body text-muted">
          {t('projects.create.duplicate')}
        </p>
      ) : null}
      {createError ? (
        <p role="alert" className={alertClass}>
          {t('projects.createFailed')} {t('errors.folderHint')}
          <span className="mt-1 block truncate font-mono text-mono" data-testid="create-error-path">
            {t('projects.folder')}: {projectsRoot}
          </span>
        </p>
      ) : null}
    </Dialog>
  );
}
