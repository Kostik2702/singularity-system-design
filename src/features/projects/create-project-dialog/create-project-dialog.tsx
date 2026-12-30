import { useId, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import type {
  CreateProjectDialogProps,
  NameFieldNotes,
} from '@/common/types/features/projects/create-project-dialog';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { Dialog } from '@/ui/components/dialog';
import { Input, isComposingKey } from '@/ui/components/input';
import { useTranslation } from '@/i18n';
import { createProject } from '@/storage/projects';
import { useAppContext } from '@/features/app-context';
import { nameKey } from '@/features/projects/same-names';
import { CreateProjectActions } from './create-project-actions';
import { CreateProjectButton } from './create-project-button';
import { CreateProjectMessages } from './create-project-messages';

/** The id of the text that describes the name field: the error wins over the hint. */
function describingId({ isNameMissing, errorId, isDuplicate, duplicateId }: NameFieldNotes) {
  if (isNameMissing) {
    return errorId;
  }

  if (isDuplicate) {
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
  const [isNameMissing, setNameMissing] = useState(false);
  const [isCreating, setCreating] = useState(false);
  // A ref, not only state: two triggers in one tick both see the same stale `isCreating`.
  const isInFlight = useRef(false);
  const errorId = useId();
  const duplicateId = useId();

  const canCreate = name.trim() !== '';
  const isDuplicate =
    canCreate && existingNames.some((existing) => nameKey(existing) === nameKey(name));

  function close() {
    returnFocusTo(opener);
    setOpener(null);
    setName('');
    setCreateError(null);
    setNameMissing(false);
  }

  async function submit() {
    if (!canCreate) {
      setNameMissing(true);

      return;
    }

    if (isInFlight.current) {
      return;
    }

    isInFlight.current = true;
    setCreating(true);
    let result: Awaited<ReturnType<typeof createProject>>;

    try {
      result = await createProject(storage, { root: projectsRoot, name });
    } finally {
      isInFlight.current = false;
      setCreating(false);
    }

    if (!result.ok) {
      setCreateError(result.error);

      return;
    }

    close();
    onCreated(result.value);
  }

  function handleOpenChange(open: boolean) {
    if (!open) {
      close();
    }
  }

  function handleCreate() {
    void submit();
  }

  function handleNameChange(event: ChangeEvent<HTMLInputElement>) {
    setName(event.target.value);
    setCreateError(null);
    setNameMissing(false);
  }

  return (
    <>
      <CreateProjectButton openedBy={opener} onOpen={setOpener} />
      <Dialog
        open={opener !== null}
        onOpenChange={handleOpenChange}
        title={t('projects.createProject')}
        actions={
          <CreateProjectActions
            disabled={!canCreate || isCreating}
            isCreating={isCreating}
            onCreate={handleCreate}
          />
        }
      >
        <Input
          label={t('projects.create.name')}
          value={name}
          autoFocus
          aria-invalid={isNameMissing || undefined}
          aria-describedby={describingId({ isNameMissing, errorId, isDuplicate, duplicateId })}
          onChange={handleNameChange}
          onKeyDown={(event) => submitOnEnter(event, submit)}
        />
        <CreateProjectMessages
          isNameMissing={isNameMissing}
          errorId={errorId}
          isDuplicate={isDuplicate}
          duplicateId={duplicateId}
          createError={createError}
          projectsRoot={projectsRoot}
        />
      </Dialog>
    </>
  );
}

// Not left to the Dialog: the autoFocus of the name field is earlier than its record of the opener.
function returnFocusTo(opener: HTMLButtonElement | null): void {
  // After the window is gone, and nothing if the button is gone too.
  setTimeout(() => {
    if (opener?.isConnected) {
      opener.focus();
    }
  });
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
