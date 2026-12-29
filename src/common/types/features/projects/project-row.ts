import type { ProjectListing, Project } from '../../storage/project';

export interface ProjectRowProps {
  listing: ProjectListing;
  /** `nameKey`s of the project names that occur more than once in the list. */
  repeated: ReadonlySet<string>;
  onOpen(project: Project): void;
}

export interface FolderNameProps {
  name: string;
}

export interface FolderNameParts {
  head: string;
  tail: string;
}
