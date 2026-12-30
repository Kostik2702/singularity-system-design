import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from './project';

export interface ProjectPlace {
  readonly adapter: StorageAdapter;
  readonly dir: string;
}

export interface ProjectInStorage {
  readonly adapter: StorageAdapter;
  readonly project: Project;
}

/** One schema of such a project, listed there or not. */
export interface SchemaInStorage extends ProjectInStorage {
  readonly schemaId: string;
}
