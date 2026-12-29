import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { StorageErrorCode } from './errors';
import type { FormatError } from './format-error';

/**
 * | code               | situation                                                                   |
 * | ------------------ | --------------------------------------------------------------------------- |
 * | `not_found`        | a folder or file the operation needs is missing (`path` says which)         |
 * | `corrupt`          | the file is not valid JSON or does not match the format (`formatErrors`)    |
 * | `newer_version`    | the file has a `formatVersion` newer than this build supports               |
 * | `io`               | any other storage failure (`storageCode` is the adapter's code)             |
 * | `invalid_name`     | the name is empty after trimming                                            |
 * | `schema_not_found` | no schema with this id in the project (`schemaId`)                          |
 * | `unsafe_path`      | the manifest names a schema file outside `schemas/` (`..`, absolute, `.`)   |
 *
 * The writers add `manifest_unreadable`: `project.json` is there but cannot be read (`reason`: `corrupt`, `newer_version`
 * or `io`; `path` is the file) and is left as it is; a missing one is not this error, the write creates it.
 *
 * The writers, and a failed `loadSchema`, give `project_mismatch`: the `project.json` in the folder has another `id`,
 * so another project lies there (`path` is that file). Nothing in the folder is written, created or removed; only what
 * an operation wrote before that file appeared stays.
 *
 * The contracts functions (`storage/projects/contracts.ts`) add `contracts_path_conflict`: the path of the schema's contracts file is
 * the file of a schema of `project.json` (`path`, `ownerName`; `ownerFile` too for a shared contracts file); no file
 * of the schema is left changed; "Start over" gives it without `ownerName` when the file it was told about is another
 * by now. The other one is `schema_mismatch`, nothing written: `doc.schemaId` is not the schema the call is for
 * (`path` is the contracts file, `schemaId` the id in the document); the schema file holds another schema (`path` is
 * that file, `schemaId` the id there); the contracts file the write moved to is that of another schema (`path`,
 * `schemaId` its owner). The two are kept apart from `ProjectErrorCode`, but `saveSchema` and `renameSchema` give
 * `schema_mismatch` too, for the schema file.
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
  schemaWritten?: true;
  /** `saveSchema` with `onlyGone` left the schema file as it lay (G-56). */
  sheetKept?: true;
  /**
   * With `schemaWritten`: `project.json` names another file for this schema than the one written, or has lost the
   * entry together with that file, so what the project will open is not known.
   */
  schemaMoved?: true;
  /**
   * The failed call was for a schema that the `project.json` read for it has no entry of, and whose file is not its
   * own: gone, of another schema, or one that does not say whose it is. Also for a schema whose file alone is not
   * there, with or without an entry or `project.json` (SSD-877). From `saveSchema` with any code of such a run, for the
   * missing file alone only once this save has put one there. From the writes of the contracts only with a refusal the
   * loss leads to (`schema_not_found`, `contracts_path_conflict`, `schema_mismatch` of the schema file), not with `io`,
   * `newer_version` or a failed write.
   */
  schemaLost?: true;
  /**
   * The ids of the schemas of the caller's copy that this call found lost: `project.json` reads and has no entry of
   * them, and their file is gone or another's (SSD-835). Absent when none was found, also when nothing was judged.
   */
  gone?: readonly string[];
  /**
   * From `loadSchema` and `renameSchema`: the schema asked for is one of `gone`, it was removed from the project
   * outside this window. Not so for one whose file alone is erased while `project.json` keeps the entry.
   */
  removed?: true;
  /**
   * For `corrupt` of a schema file that holds something else than this schema (SSD-790). `name`: the schema it is,
   * empty when there is none to name; `listed`: the project has that schema.
   */
  holds?: MisplacedSchema;
  /** For `io`: the code of the underlying `StorageError`. */
  storageCode?: StorageErrorCode;
  /**
   * For `io` from `setAsideContracts`: a read before the first write failed (`path` is the unread file). Without it
   * the failure is of a write, or of an operation that does not tell the two apart.
   */
  reading?: true;
  /** For `schema_not_found`; for `schema_mismatch` the id found in the document or in the file at `path`. */
  schemaId?: string;
  /** For `contracts_path_conflict`: the name of the schema whose file the contracts path is. */
  ownerName?: string;
  /** For `contracts_path_conflict`: the id of that schema (names of schemas are not unique in a project). */
  ownerId?: string;
  /** For `contracts_path_conflict`: 'contracts' when the owner's own contracts file is this one (two entries, one C). */
  clash?: typeof DOC_PART.contracts;
  /** For `contracts_path_conflict` with `clash: 'contracts'`: the schema file of that entry, as `project.json` writes it. */
  ownerFile?: string;
}

/** The schema that lies in a file in place of the one asked for. */
export interface MisplacedSchema {
  name: string;
  listed: boolean;
}

/** What a write that passed tells beside its value: it speaks of this one call, so it is no part of `Project`. */
export interface WriteSigns {
  /**
   * From `saveSchema`: the schema had no entry in `project.json`, and its file was not its own. From `saveContracts`:
   * the schema file is not there; the contracts are written, `project.json` is not, and the schema is to be saved next.
   */
  lost?: true;
  /**
   * The ids of the schemas whose entries this write of `project.json` brought back, all of them when there was no
   * `project.json`. `saveSchema` names its schema also when it put the file where there was none (SSD-877). Absent when
   * there is none.
   */
  restored?: readonly string[];
  /** `saveSchema` with `onlyGone` left the schema file as it lay (G-56). */
  sheetKept?: true;
  /**
   * The ids of the schemas of the caller's copy that are lost (SSD-835): this write of `project.json` left them out,
   * and the project returned keeps them in memory only. A write of `project.json` without it found none.
   */
  gone?: readonly string[];
}

export type ProjectResult<T> = ProjectSuccess<T> | ProjectFailure;

export interface ProjectSuccess<T> extends WriteSigns {
  ok: true;
  value: T;
}

export interface ProjectFailure {
  ok: false;
  error: ProjectError;
}

/**
 * A file as it was read; `orphanLayout`: how many entries of `layout` without a node or an edge were left out of the
 * schema, absent when none (SSD-186).
 */
export type FileReadResult<T> = ProjectResult<T> & OrphanLayoutNote;

export interface OrphanLayoutNote {
  orphanLayout?: number;
}

/** A file of a deleted schema that was left because another schema of the project lies in it (SSD-790). */
export interface KeptFile {
  /** The schema inside. */
  ownerId: string;
  /** Its name, as `ownerTitle` gives it. */
  owner: string;
  /** Where the file lies. */
  path: string;
  /** The name to give it back, as `nameToRestore` gives it. */
  file: string;
}

/** A schema file that several entries of `project.json` named: which schema stayed, which were left out (SSD-796). */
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

/** One folder of the projects root: a project, or the reason it could not be read. */
export type ProjectListing = Project | UnreadableProject;

export interface UnreadableProject {
  dir: string;
  error: ProjectError;
}

/** A project on disk: its folder and the parsed `project.json`. Operations return a new value, never mutate it. */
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
   * `onlyGone` (SSD-835, G-44, G-53): the save of an unedited schema that the window holds as removed; only what the disk
   * lacks is written. Its own file and its entry are there: nothing, and the value is the `project` given. Its own file
   * without an entry: the entry alone, the schema is in `restored`, and a refusal carries no `schemaWritten`. Both
   * answers, passed or failed, carry `sheetKept`: the file stays as it lay. A file that does not say whose it is is not
   * its own (G-57): saved as without `onlyGone`.
   */
  onlyGone?: boolean;
}
