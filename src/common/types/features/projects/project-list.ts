import type { ProjectListing, ProjectError } from '../../storage/project';

export type ProjectListState = ProjectListLoading | ProjectListReady | ProjectListFailed;

export interface ProjectListLoading {
  status: 'loading';
}

export interface ProjectListReady {
  status: 'ready';
  listings: ProjectListing[];
}

export interface ProjectListFailed {
  status: 'failed';
  error: ProjectError;
}

export interface ProjectListHandle {
  list: ProjectListState;
  reload(): void;
}
