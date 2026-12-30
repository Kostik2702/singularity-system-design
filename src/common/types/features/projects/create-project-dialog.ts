import type { Project, ProjectError } from '@/common/types/storage/projects/project';

export interface CreateProjectDialogProps {
  /** Names of the projects that were read; an equal one (`nameKey`) gets a warning. */
  existingNames: readonly string[];
  onCreated(project: Project): void;
  /**
   * Null while closed. A screen with several such buttons passes it; without it the component keeps
   * the state itself.
   */
  openedBy?: HTMLButtonElement | null;
  onOpenedByChange?(button: HTMLButtonElement | null): void;
}

export interface CreateProjectButtonProps {
  /** A second button on the same screen needs its own. */
  testId?: string;
  openedBy: HTMLButtonElement | null;
  onOpen(button: HTMLButtonElement): void;
}

export interface NameFieldNotes {
  isNameMissing: boolean;
  errorId: string;
  isDuplicate: boolean;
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
  isCreating: boolean;
  onCreate(): void;
}
