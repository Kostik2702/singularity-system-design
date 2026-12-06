import type { ProjectFile } from '../../model';

export { EditorScreen } from './screen';

/** Structurally the same as the project type of src/storage/projects. */
export type EditorProject = { dir: string; manifest: ProjectFile };

export interface EditorScreenProps {
  project: EditorProject;
  onBack(): void;
}
