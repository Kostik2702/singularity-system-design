import type { Project, SharedSchemaFile, ProjectError } from '../../storage/project';

export interface EditorScreenProps {
  /** Folder of the project to open. */
  dir: string;
  onBack(): void;
}

export type ProjectRead =
  | { status: 'loading' }
  | { status: 'ready'; project: Project; shared?: readonly SharedSchemaFile[] }
  | { status: 'failed'; error: ProjectError };
