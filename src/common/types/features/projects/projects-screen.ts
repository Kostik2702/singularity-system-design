import type { Project } from '../../storage/project';

export interface ProjectsScreenProps {
  onOpen(project: Project): void;
  /** A window is open above the screen: the focus is its own. */
  covered?: boolean;
}

export interface ProjectsFooterProps {
  /** The projects folder could not be read. */
  listFailed: boolean;
  /** The last change of the folder was not saved. */
  folderFailed: boolean;
  projectsRoot: string;
  onChangeFolder(): void;
}
