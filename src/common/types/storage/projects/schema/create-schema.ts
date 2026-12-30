import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { ClockOptions, Project } from '@/common/types/storage/projects/project';

export interface SchemaCreation {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly name: string;
  readonly options: ClockOptions | undefined;
}

/** The file of a new schema as it was written first: `base` is the stem its name is made from. */
export interface NewSchemaFile {
  base: string;
  schema: SchemaFile;
  path: string;
}

/** What the name of a new schema file is chosen against besides the project in memory. */
export interface SchemasOnDisk {
  /** The entries of `schemas/`. */
  names: readonly Pick<StorageEntry, 'name'>[];
  /** `project.json` as it lies there, `null` without one. */
  disk: Project['manifest'] | null;
}
