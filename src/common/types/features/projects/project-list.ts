import type { ProjectListing, ProjectError } from '../../storage/project';

export type ProjectListState =
  | { status: 'loading' }
  | { status: 'ready'; listings: ProjectListing[] }
  | { status: 'failed'; error: ProjectError };
