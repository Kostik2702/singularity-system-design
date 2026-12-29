import type { Project, SharedSchemaFile, ProjectError } from '../../storage/project';

export interface EditorScreenProps {
  /** Folder of the project to open. */
  dir: string;
  onBack(): void;
}

export type ProjectRead = ProjectReadLoading | ProjectReadReady | ProjectReadFailed;

export interface ProjectReadLoading {
  status: 'loading';
}

export interface ProjectReadReady {
  status: 'ready';
  project: Project;
  shared?: readonly SharedSchemaFile[];
}

export interface ProjectReadFailed {
  status: 'failed';
  error: ProjectError;
}

export interface LoadedEditorScreenProps extends Pick<EditorScreenProps, 'onBack'> {
  project: Project;
}
