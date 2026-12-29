import type { Project, ProjectError } from '@/common/types/storage/project';

export interface CreateProjectDialogProps {
  /** Names of the projects that were read; a name equal to one of them (`nameKey`) gets a warning. */
  existingNames: readonly string[];
  onCreated(project: Project): void;
  /**
   * The button that opened the window, `null` while it is closed. Passed by a screen with more than one
   * such button (`CreateProjectButton`); without it the component keeps the state itself.
   */
  openedBy?: HTMLButtonElement | null;
  onOpenedByChange?(button: HTMLButtonElement | null): void;
}

export interface CreateProjectButtonProps {
  /** `data-testid`; a second button on the same screen needs its own. */
  testId?: string;
  openedBy: HTMLButtonElement | null;
  onOpen(button: HTMLButtonElement): void;
}

/** What the name field is described by: the missing name, a name already taken, and the ids of the two texts. */
export interface NameFieldNotes {
  nameMissing: boolean;
  errorId: string;
  duplicate: boolean;
  duplicateId: string;
}

export interface CreationFailureProps {
  projectsRoot: string;
}

export interface CreateProjectMessagesProps extends NameFieldNotes {
  createError: ProjectError | null;
  projectsRoot: string;
}

export interface CreateProjectActionsProps {
  disabled: boolean;
  creating: boolean;
  onCreate(): void;
}
