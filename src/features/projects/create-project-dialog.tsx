import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type {
  CreateProjectActionsProps,
  CreateProjectButtonProps,
  CreateProjectDialogProps,
  CreateProjectMessagesProps,
} from '../../common/types/features/projects/create-project-dialog';
import type { ProjectError } from '../../common/types/storage/project';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Icon } from '../../ui/components/icon';
import { Input, isComposingKey } from '../../ui/components/input';
import { useTranslation } from '../../i18n';
import { createProject } from '../../storage/projects';
import { useAppContext } from '../app-context';
import { nameKey } from './same-names';
import { alertClass } from './styles';

export function CreateProjectButton({
  testId = 'create-project',
  openedBy,
  onOpen,
}: CreateProjectButtonProps) {
  const { t } = useTranslation();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);

  return (
    <Button
      ref={setButton}
      variant="primary"
      className="h-control-md px-3.5 font-semibold"
      data-testid={testId}
      aria-haspopup="dialog"
      aria-expanded={button !== null && openedBy === button}
      onClick={(event) => {
        // WebKit gives a clicked button no focus, and the focus is to come back here.
        event.currentTarget.focus();
        onOpen(event.currentTarget);
      }}
    >
      <Icon name="plus" />
      {t('projects.createProject')}
    </Button>
  );
}

/** The id of the text that describes the name field: the error wins over the hint. */
function describingId(missing: boolean, errorId: string, duplicate: boolean, duplicateId: string) {
  if (missing) {
    return errorId;
  }

  if (duplicate) {
    return duplicateId;
  }

  return undefined;
}

export function CreateProjectDialog({
  existingNames,
  onCreated,
  openedBy,
  onOpenedByChange,
}: CreateProjectDialogProps) {
  const { t } = useTranslation();
  const { storage, projectsRoot } = useAppContext();
  const [opener, setOpener] = useOpener(openedBy, onOpenedByChange);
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

  const close = () => {
    // Not left to the Dialog: the autoFocus of the name field is earlier than its record of the opener.
    // After the window is gone, and nothing if the button is gone too.
    setTimeout(() => {
      if (opener?.isConnected) {
        opener.focus();
      }
    });
    setOpener(null);
    setName('');
    setCreateError(null);
    setNameMissing(false);
  };

  const submit = async () => {
    if (!canCreate) {
      setNameMissing(true);

      return;
    }

    if (inFlight.current) {
      return;
    }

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

    close();
    onCreated(result.value);
  };

  return (
    <>
      <CreateProjectButton openedBy={opener} onOpen={setOpener} />
      <Dialog
        open={opener !== null}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        title={t('projects.createProject')}
        actions={
          <CreateProjectActions
            disabled={!canCreate || creating}
            creating={creating}
            onCreate={() => void submit()}
          />
        }
      >
        <Input
          label={t('projects.create.name')}
          value={name}
          autoFocus
          aria-invalid={nameMissing || undefined}
          aria-describedby={describingId(nameMissing, errorId, duplicate, duplicateId)}
          onChange={(event) => {
            setName(event.target.value);
            setCreateError(null);
            setNameMissing(false);
          }}
          onKeyDown={(event) => submitOnEnter(event, submit)}
        />
        <CreateProjectMessages
          nameMissing={nameMissing}
          errorId={errorId}
          duplicate={duplicate}
          duplicateId={duplicateId}
          createError={createError}
          projectsRoot={projectsRoot}
        />
      </Dialog>
    </>
  );
}

/** The button that opened the window: kept by the screen when it has more than one, else here. */
function useOpener(
  openedBy: CreateProjectDialogProps['openedBy'],
  onOpenedByChange: CreateProjectDialogProps['onOpenedByChange'],
) {
  const [ownOpenedBy, setOwnOpenedBy] = useState<HTMLButtonElement | null>(null);
  const opener = openedBy === undefined ? ownOpenedBy : openedBy;
  const setOpener = onOpenedByChange ?? setOwnOpenedBy;

  return [opener, setOpener] as const;
}

function CreateProjectActions({ disabled, creating, onCreate }: CreateProjectActionsProps) {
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

function submitOnEnter(event: KeyboardEvent<HTMLInputElement>, submit: () => Promise<void>): void {
  if (event.key !== KEYBOARD_KEY.enter || isComposingKey(event)) {
    return;
  }

  event.preventDefault();

  // The repeats of a held Enter (also of the one that ended a composition) are not a new press.
  if (event.repeat) {
    return;
  }

  void submit();
}

/** What is said under the name field: the missing name, a name already taken, a failed creation. */
function CreateProjectMessages({
  nameMissing,
  errorId,
  duplicate,
  duplicateId,
  createError,
  projectsRoot,
}: CreateProjectMessagesProps) {
  const { t } = useTranslation();

  return (
    <>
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
    </>
  );
}
