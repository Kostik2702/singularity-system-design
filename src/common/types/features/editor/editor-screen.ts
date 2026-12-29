import type { Project, SharedSchemaFile, ProjectError } from '@/common/types/storage/project';
import type { LOAD_STATUS } from '@/common/constants/features/load-status';

export interface EditorScreenProps {
  /** Folder of the project to open. */
  dir: string;
  onBack(): void;
}

export type ProjectRead = ProjectReadLoading | ProjectReadReady | ProjectReadFailed;

export interface ProjectReadLoading {
  status: typeof LOAD_STATUS.loading;
}

export interface ProjectReadReady {
  status: typeof LOAD_STATUS.ready;
  project: Project;
  shared?: readonly SharedSchemaFile[];
}

export interface ProjectReadFailed {
  status: typeof LOAD_STATUS.failed;
  error: ProjectError;
}

export interface LoadedEditorScreenProps extends Pick<EditorScreenProps, 'onBack'> {
  project: Project;
}
