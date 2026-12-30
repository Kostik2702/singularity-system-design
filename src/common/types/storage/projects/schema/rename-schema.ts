import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { FormatResult } from '@/common/types/storage/serialization/format-error';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ClockOptions, Project, ProjectResult } from '@/common/types/storage/projects/project';

export interface SchemaNaming {
  schemaId: string;
  name: string;
}

export interface SchemaRename {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  readonly name: string;
  readonly options: ClockOptions | undefined;
}

/** `file`, `path` and `read` (the bytes) are those of memory until `project.json` names another file. */
export interface RenameRun {
  title: string;
  index: number;
  file: string;
  path: string;
  read: ProjectResult<Uint8Array>;
  moved: MovedFileRefusal;
}

export interface RenameFound {
  readable: ProjectResult<ProjectFile | null>;
  disk: ProjectFile | null;
  entry: ProjectSchemaEntry | undefined;
  lost: string[];
}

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
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.hasSeenEntry`). */
  hasSeenEntry: boolean;
}
