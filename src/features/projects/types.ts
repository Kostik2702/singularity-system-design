import type { ProjectFile } from '../../model';

/** Structurally the same as the project type of src/storage/projects. */
export type OpenedProject = { dir: string; manifest: ProjectFile };
