import type { StorageAdapter } from './adapter';
import type { Project } from './project';

/** The folder of a project and the storage it lies in. */
export interface ProjectPlace {
  readonly adapter: StorageAdapter;
  readonly dir: string;
}

/** A project the caller holds and the storage it lies in. */
export interface ProjectInStorage {
  readonly adapter: StorageAdapter;
  readonly project: Project;
}

/** One schema of such a project, listed there or not. */
export interface SchemaInStorage extends ProjectInStorage {
  readonly schemaId: string;
}
