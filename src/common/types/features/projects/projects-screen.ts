import type { Project, ProjectListing } from '@/common/types/storage/project';
import type { ProjectListState } from './project-list';

export interface ProjectsScreenProps {
  onOpen(project: Project): void;
  /** A window is open above the screen: the focus is its own. */
  covered?: boolean;
}

export interface ProjectsEmptyProps {
  /** The button that opened the window of a new project, `null` while it is closed. */
  openedBy: HTMLButtonElement | null;
  onOpen(button: HTMLButtonElement): void;
}

export interface ProjectsListProps {
  listings: ProjectListing[];
  /** `nameKey`s of the project names that occur more than once in the list. */
  repeated: ReadonlySet<string>;
  onOpen(project: Project): void;
}

export interface ProjectsFooterProps {
  /** Nothing is drawn while the list is being read; a failed reading is told of here. */
  listStatus: ProjectListState['status'];
  /** The last change of the folder was not saved. */
  folderFailed: boolean;
  projectsRoot: string;
  onChangeFolder(): void;
}
