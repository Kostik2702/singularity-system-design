import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from './adapter';
import type { FormatResult } from './format-error';
import type { MovedFileRefusal } from './manifest';
import type { ClockOptions, Project, ProjectResult } from './project';

/** What one call of `renameSchema` is given. */
export interface SchemaRename {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  readonly name: string;
  readonly options: ClockOptions | undefined;
}

/**
 * What one run of a rename holds. `file`, `path` and `read` (the bytes of the file) are those of memory until
 * `project.json` names another file.
 */
export interface RenameRun {
  title: string;
  index: number;
  file: string;
  path: string;
  read: ProjectResult<Uint8Array>;
  moved: MovedFileRefusal;
}

/** What a run of a rename knows once `project.json` was read. */
export interface RenameFound {
  readable: ProjectResult<ProjectFile | null>;
  disk: ProjectFile | null;
  entry: ProjectSchemaEntry | undefined;
  lost: string[];
}

/** The schema file of a rename as it was read, for the question whether it is still this schema's. */
export interface RenamedSheet {
  parsed: FormatResult<SchemaFile>;
  before: Uint8Array;
  file: string;
}

/** The schema file that passed every check before its name is written. */
export interface RenameChecked {
  data: SchemaFile;
  /** The bytes of the file as read, for the rollback. */
  before: Uint8Array;
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.seen`). */
  seen: boolean;
}
