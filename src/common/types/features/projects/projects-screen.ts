import type { Project, ProjectListing } from '@/common/types/storage/projects/project';
import type { ProjectListState } from './project-list';

export interface ProjectsScreenProps {
  onOpen(project: Project): void;
  /** A window is open above the screen: the focus is its own. */
  isCovered?: boolean;
}

export interface ProjectsEmptyProps {
  /** `null` while the window of a new project is closed. */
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
  hasFolderFailed: boolean;
  projectsRoot: string;
  onChangeFolder(): void;
}
