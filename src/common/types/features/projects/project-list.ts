import type { ProjectListing, ProjectError } from '@/common/types/storage/projects/project';
import type { LOAD_STATUS } from '@/common/constants/features/load-status';

export type ProjectListState = ProjectListLoading | ProjectListReady | ProjectListFailed;

export interface ProjectListLoading {
  status: typeof LOAD_STATUS.loading;
}

export interface ProjectListReady {
  status: typeof LOAD_STATUS.ready;
  listings: ProjectListing[];
}

export interface ProjectListFailed {
  status: typeof LOAD_STATUS.failed;
  error: ProjectError;
}

export interface ProjectListHandle {
  list: ProjectListState;
  reload(): void;
}
