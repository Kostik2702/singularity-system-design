import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import type { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import type {
  ProjectError,
  ClockOptions,
  Project,
  ProjectSuccess,
  KeptFile,
  ProjectResult,
} from '@/common/types/storage/projects/project';

/**
 * What lay on disk when the contracts were loaded or started over; decides whether the first write
 * needs a copy. The kinds and their flags: docs/code/core-types.md.
 */
export type ContractsBase =
  OwnContractsBase | AbsentContracts | LeftoverContracts | UnsureContractsBase;

export interface OwnContractsBase {
  kind: typeof CONTRACTS_OWNERSHIP.ours;
  file?: string;
}

export interface UnsureContractsBase {
  kind: typeof CONTRACTS_OWNERSHIP.unsure;
  isUntouched?: true;
  shouldKeep?: true;
  seen?: ContractsSeen;
}

/**
 * A text of this schema's file that the window read or wrote, and whether it holds contracts of edges
 * the session never had. The same text on disk is not parsed again.
 */
export interface ContractsSeen {
  text?: string;
  hasDropped: boolean;
}

/** What `saveContracts` writes: the document of the schema, over what `base` says lay there. */
export interface ContractsToSave {
  schemaId: string;
  doc: ContractsFile;
  base: ContractsBase;
}

export interface ContractsLoadOptions {
  shouldIncludeText?: true;
}

export type ContractsLoad =
  OwnContractsLoad | AbsentContracts | LeftoverContracts | ForeignContractsLoad;

/** `text`: that of the file, given only with `shouldIncludeText`. */
export interface OwnContractsLoad {
  kind: typeof CONTRACTS_OWNERSHIP.ours;
  doc: ContractsFile;
  text?: string;
}

export interface AbsentContracts {
  kind: typeof CONTRACTS_OWNERSHIP.absent;
}

/**
 * The file of a schema that is not in the project: read as absent. The first write replaces it after a copy
 * (`saveContracts`).
 */
export interface LeftoverContracts {
  kind: typeof CONTRACTS_OWNERSHIP.leftover;
  ownerId: string;
}

/** The file of another live schema of the project: not touched. */
export interface ForeignContractsLoad {
  kind: typeof CONTRACTS_OWNERSHIP.foreign;
  ownerId: string;
}

/**
 * Whose a copied file is when it is not this schema's: `owner`, a schema of the project, gets it back
 * under the name `file`; `unknown`: there is nobody to name.
 */
export type ForeignFileOwner = NamedFileOwner | typeof SCHEMA_OWNER.unknown;

export type NamedFileOwner = Pick<KeptFile, 'owner' | 'file'>;

/** What is said of a copy besides its path: both are of the very bytes that were copied. */
export interface AsideMarks {
  hasDropped?: true;
  other?: ForeignFileOwner;
}

export type ContractsWriteResult<Value> = ProjectSuccess<Value> | ContractsWriteFailure;

/**
 * A write of the contracts that did not finish. `isWritten`: the file is on disk, so the base of the
 * caller is `ours` and it is not copied again. The other fields: docs/code/core-types.md.
 */
export interface ContractsWriteFailure extends AsideMarks {
  ok: false;
  error: ProjectError;
  isWritten: boolean;
  aside: string | null;
  isRepeated?: true;
}

/**
 * `reuseAside`: the copy of an earlier failed write, kept while its bytes still match. `known`:
 * contracts of other edges are copied before they are written over.
 * See docs/code/core-types.md.
 */
export interface ContractsWriteOptions extends ClockOptions {
  reuseAside?: string | null;
  known?: ReadonlySet<string>;
  onFile?: (text: string, hasDropped: boolean) => void;
}

/**
 * `file`: the contracts file the user was told about before "Start over" (relative to the project folder, as
 * `ContractsBase.file`). When the write would go to another one by now, it is refused.
 */
export interface SetAsideOptions extends ContractsWriteOptions {
  file?: string;
}

export interface ContractsWriteValue extends AsideMarks {
  project: Project;
  aside: string | null;
}

export type ContractsSaveResult = ContractsWriteResult<ContractsWriteValue>;

export type SetAsideResult = ContractsWriteResult<SetAsideValue>;

export interface SetAsideValue extends ContractsWriteValue {
  doc: ContractsFile;
}

export interface ContractsPlace {
  /** Path of the contracts file relative to the project folder, '/' separated. */
  file: string;
  path: string;
}

/** The place of the contracts file for a write, and what its owner check needs from the `project.json` read for it. */
export interface ContractsWritePlace extends ContractsPlace {
  /** The `file` of the schema: the one of `project.json`, of memory when it has no entry there. */
  schemaFile: string;
  /** The schemas of the project now: those of `project.json` and the one the call is for. */
  live: Project['manifest']['schemas'];
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.hasSeenEntry`). */
  hasSeenEntry: boolean;
}

/** `isUnrecorded`: `project.json` has no entry of the schema. */
export interface UnrecordedWritePlace extends ContractsWritePlace {
  isUnrecorded?: true;
}

export interface AsideSource {
  file: string;
  bytes: Uint8Array;
}

export interface AsideTarget {
  dir: string;
  stem: string;
}

export interface SchemaStamp {
  stamped: ProjectResult<Project>;
  isWritten: boolean;
}

/** What lay on disk: the bytes (what a copy is made of) and the text the adapters would give for them. */
export interface DiskFile {
  bytes: Uint8Array;
  text: string;
}

/** The last move noticed by one operation: the schema file named then (else the one written beside) and the text. */
export interface MoveTrail {
  move?: NoticedMove;
}

export interface NoticedMove {
  file: string;
  text: string;
}
