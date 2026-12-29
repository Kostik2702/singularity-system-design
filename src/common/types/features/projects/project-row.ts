import type { ProjectListing, Project } from '@/common/types/storage/project';

export interface ProjectRowProps {
  listing: ProjectListing;
  /** `nameKey`s of the project names that occur more than once in the list. */
  repeated: ReadonlySet<string>;
  onOpen(project: Project): void;
}

export interface ProjectNameProps {
  name: string;
  /** The folder of the project; shown when the name is not the only one. */
  dir: string;
  isRepeated: boolean;
}

export interface FolderNameProps {
  name: string;
}

export interface FolderNameParts {
  head: string;
  tail: string;
}
