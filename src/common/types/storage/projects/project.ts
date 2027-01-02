import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { StorageErrorCode } from '@/common/types/storage/errors';
import type { FormatError } from '@/common/types/storage/serialization/format-error';
import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';

/**
 * What each code means, and what the writers and the contracts functions add, is tabled in
 * docs/code/core-types.md.
 */
export type ProjectErrorCode =
  | typeof PROJECT_ERROR.notFound
  | typeof PROJECT_ERROR.corrupt
  | typeof PROJECT_ERROR.newerVersion
  | typeof PROJECT_ERROR.io
  | typeof PROJECT_ERROR.invalidName
  | typeof PROJECT_ERROR.schemaNotFound
  | typeof PROJECT_ERROR.unsafePath
  | typeof PROJECT_ERROR.manifestUnreadable
  | typeof PROJECT_ERROR.projectMismatch;

export type ContractsErrorCode =
  typeof PROJECT_ERROR.contractsPathConflict | typeof PROJECT_ERROR.schemaMismatch;

export interface ProjectError {
  code: ProjectErrorCode | ContractsErrorCode;
  /** The file or folder the failure is about; the project folder for `invalid_name` and `schema_not_found`. */
  path: string;
  /** For `corrupt` and `newer_version`: what the format check reported. */
  formatErrors?: FormatError[];
  /** For `manifest_unreadable`: why `project.json` cannot be read (`path` is that file). */
  reason?:
    typeof PROJECT_ERROR.corrupt | typeof PROJECT_ERROR.newerVersion | typeof PROJECT_ERROR.io;
  /**
   * From `saveSchema`, with any code: the failure came after this save wrote the file of the schema, so the disk may
   * hold what was given; mostly only the record in `project.json` is missing.
   */
  isSchemaWritten?: true;
  /** `saveSchema` with `shouldWriteOnlyMissing` left the schema file as it lay. */
  isSheetKept?: true;
  /**
   * With `isSchemaWritten`: `project.json` names another file for this schema than the one written, or has lost the
   * entry together with that file, so what the project will open is not known.
   */
  hasSchemaMoved?: true;
  /**
   * The failed call was for a schema that is gone: `project.json` has no entry of it and its file is not
   * its own, or the file alone is missing. When each call says so: docs/code/core-types.md.
   */
  isSchemaLost?: true;
  /**
   * The call saw on disk, where the file of this part goes, something foreign or newer: what the caller holds of the
   * part is not there. Each case: docs/code/core-types.md.
   */
  foreignAt?: typeof DOC_PART.schema | typeof DOC_PART.contracts;
  /**
   * Schemas of the caller's copy that this call found lost: `project.json` reads without their entry and
   * their file is gone or another's. Absent when none was found, also when nothing was judged.
   */
  gone?: readonly string[];
  /**
   * From `loadSchema` and `renameSchema`: the schema asked for is one of `gone`, it was removed from the project
   * outside this window. Not so for one whose file alone is erased while `project.json` keeps the entry.
   */
  isRemoved?: true;
  /**
   * For `corrupt` of a schema file that holds something else than this schema, and `schema_mismatch` of a write over a
   * contracts file there. `name`: the schema it is, empty when none is to name; `isListed`: the project has it.
   */
  holds?: MisplacedSchema;
  /** For `io`: the code of the underlying `StorageError`. */
  storageCode?: StorageErrorCode;
  /**
   * For `io` from `setAsideContracts`: a read before the first write failed (`path` is the unread file). Without it
   * the failure is of a write, or of an operation that does not tell the two apart.
   */
  isReading?: true;
  /** For `schema_not_found`; for `schema_mismatch` the id found in the document or in the file at `path`. */
  schemaId?: string;
  /** For `contracts_path_conflict`: the name of the schema whose file the contracts path is. */
  ownerName?: string;
  /** For `contracts_path_conflict`: the id of that schema (names of schemas are not unique in a project). */
  ownerId?: string;
  /** For `contracts_path_conflict`: 'contracts' when the owner's own contracts file is this one. */
  clash?: typeof DOC_PART.contracts;
  /**
   * For `contracts_path_conflict` with `clash: 'contracts'`: the schema file of that entry, as `project.json` writes
   * it.
   */
  ownerFile?: string;
}

export interface MisplacedSchema {
  name: string;
  isListed: boolean;
}

/** What a write that passed tells beside its value: it speaks of this one call, so it is no part of `Project`. */
export interface WriteSigns {
  /**
   * From `saveSchema`: the schema had no entry in `project.json`, and its file was not its own. From `saveContracts`:
   * the schema file is not there; the contracts are written, `project.json` is not, and the schema is to be saved next.
   */
  isLost?: true;
  /**
   * The ids of the schemas whose entries this write of `project.json` brought back, all of them when
   * there was no `project.json`. `saveSchema` names its schema also when it put the file where there
   * was none. Absent when there is none.
   */
  restored?: readonly string[];
  /** `saveSchema` with `shouldWriteOnlyMissing` left the schema file as it lay. */
  isSheetKept?: true;
  /**
   * The ids of the schemas of the caller's copy that are lost: this write of `project.json` left them
   * out, and the project returned keeps them in memory only. A write of `project.json` without it
   * found none.
   */
  gone?: readonly string[];
}

export type ProjectResult<Value> = ProjectSuccess<Value> | ProjectFailure;

export interface ProjectSuccess<Value> extends WriteSigns {
  ok: true;
  value: Value;
}

export interface ProjectFailure {
  ok: false;
  error: ProjectError;
}

/**
 * `orphanLayout`: how many entries of `layout` without a node or an edge were left out of the schema;
 * absent when none.
 */
export type FileReadResult<Value> = ProjectResult<Value> & OrphanLayoutNote;

export interface OrphanLayoutNote {
  orphanLayout?: number;
}

/** A file of a deleted schema that was left because a sheet of another schema lies in it. */
export interface KeptFile {
  /** The schema inside. */
  ownerId: string;
  /**
   * Its name, as `ownerTitle` gives it. Of a schema that is not in the project, the name the file itself gives,
   * `''` without one.
   */
  owner: string;
  path: string;
  /** The name to give it back, as `nameToRestore` gives it; none for a schema that is not in the project. */
  file?: string;
}

/** A schema file that several entries of `project.json` named: which stayed, which were left out. */
export interface SharedSchemaFile {
  /** As `project.json` writes it. */
  file: string;
  kept: string;
  /** In the order of `project.json`. */
  removed: readonly string[];
}

/** A project as it was read; `shared`: absent when no entry was left out. */
export type ProjectOpenResult = ProjectResult<Project> & SharedFilesNote;

export interface SharedFilesNote {
  shared?: readonly SharedSchemaFile[];
}

export type ProjectListing = Project | UnreadableProject;

export interface UnreadableProject {
  dir: string;
  error: ProjectError;
}

/** Operations return a new value, never mutate it. */
export interface Project {
  /** Folder of the project, built with `adapter.join`. */
  dir: string;
  manifest: ProjectFile;
}

/** Time source for `updatedAt` / `createdAt`; tests pass a fixed one. */
export interface ClockOptions {
  now?: () => Date;
}

export interface CreatedSchema {
  project: Project;
  schema: SchemaFile;
}

export interface DeleteSchemaOptions extends ClockOptions {
  onKept?: (kept: KeptFile) => void;
}

export interface SaveSchemaOptions extends ClockOptions {
  /**
   * The save of an unedited schema that the window holds as removed: only what the disk lacks is
   * written. Each case: docs/code/core-types.md.
   */
  shouldWriteOnlyMissing?: boolean;
  /**
   * The texts of the sheet the window knows: any other lying where the sheet goes is copied first. Without it the
   * sheet is written as it is. The answer then carries `sheet` (`SheetOutcome`).
   */
  known?: KnownSheet;
}
