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
} from './project';

/**
 * What lay on disk when the contracts were loaded (or after "Start over"); decides whether the first write needs a
 * copy. `ours` with `file` (the contracts file, relative to the project folder, that was read or written last): a write
 * to another path reads what lies there first. Without `file` no read is made. `unsure`: a write was refused and what
 * lies there may be another's by now, so it is read by the rules of a write that moved to another path (G-39); it is
 * also the base of a window that saw contracts of edges it does not have, with `seen` (SSD-893).
 * With `untouched` (FR-3) the window has no edits of the contracts of its own: a file of this schema that says the same
 * is not written again, one that says otherwise is copied first. With `keep` (G-53, G-56) nothing is edited at all and the sheet on the disk is left, so a file
 * of this schema is not written whatever it says.
 */
export type ContractsBase =
  OwnContractsBase | AbsentContracts | LeftoverContracts | UnsureContractsBase;

export interface OwnContractsBase {
  kind: typeof CONTRACTS_OWNERSHIP.ours;
  file?: string;
}

export interface UnsureContractsBase {
  kind: typeof CONTRACTS_OWNERSHIP.unsure;
  untouched?: true;
  keep?: true;
  seen?: ContractsSeen;
}

/**
 * A text of the file of this schema that the window read or wrote, and whether it holds contracts of edges the session
 * never had. The same text on disk is not parsed again (NFR-21б).
 */
export interface ContractsSeen {
  text?: string;
  dropped: boolean;
}

export type ContractsLoad =
  OwnContractsLoad | AbsentContracts | LeftoverContracts | ForeignContractsLoad;

/** `text`: that of the file, given only when `loadContracts` is asked for it. */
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
 * Whose a copied file is when it is not this schema's (SSD-968): `owner`, a schema of the project, gets it back under
 * the name `file`; `unknown`: there is nobody to name.
 */
export type ForeignFileOwner = NamedFileOwner | typeof SCHEMA_OWNER.unknown;

export type NamedFileOwner = Pick<KeptFile, 'owner' | 'file'>;

/** What is said of a copy besides its path: both are of the very bytes that were copied. */
export interface AsideMarks {
  dropped?: true;
  other?: ForeignFileOwner;
}

export type ContractsWriteResult<T> = ProjectSuccess<T> | ContractsWriteFailure;

/**
 * A write of the contracts that did not finish. `written`: the contracts file itself already lies on disk and only
 * the stamp in `project.json` failed, so the caller's base is `ours` and the file is not to be copied again.
 * `aside`: the path of the copy made before the failure, null when none was made; `dropped`: the copied file held
 * contracts of edges that are not in `known`. `repeated`: the call was run once more (`writeContracts`) and failed, so
 * another writer had a hand in the files while it ran.
 */
export interface ContractsWriteFailure extends AsideMarks {
  ok: false;
  error: ProjectError;
  written: boolean;
  aside: string | null;
  repeated?: true;
}

/**
 * `reuseAside`: the copy that an earlier write of C made and then failed (`written: false`, `aside`). It is kept
 * instead of making another copy of the same file, when it is a copy of the contracts file of this schema (in its
 * folder, named `<stem>.<stamp>[-n].bak.json`, case aside) and its bytes are the bytes of the file that lies there
 * now; a file that changed since, and any other path, gets a copy of its own, as before.
 * `known`: the ids of the edges the session has had; contracts of another edge in a file that was read are copied
 * before they are written over. `onFile`: told each text of the file of this schema the call read or wrote.
 */
export interface ContractsWriteOptions extends ClockOptions {
  reuseAside?: string | null;
  known?: ReadonlySet<string>;
  onFile?: (text: string, dropped: boolean) => void;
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

/** The place of C for a write, and what the check of its owner needs from the `project.json` read for it. */
export interface ContractsWritePlace extends ContractsPlace {
  /** The `file` of the schema: the one of `project.json`, of memory when it has no entry there. */
  schemaFile: string;
  /** The schemas of the project now: those of `project.json` and the one the call is for. */
  live: Project['manifest']['schemas'];
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.seen`). */
  seen: boolean;
}

/** `unrecorded`: `project.json` has no entry of the schema. */
export interface UnrecordedWritePlace extends ContractsWritePlace {
  unrecorded?: true;
}

/** What a copy of a contracts file is made of: the file of the project and its bytes. */
export interface AsideSource {
  file: string;
  bytes: Uint8Array;
}

/** The folder a copy of a contracts file goes to and the stem of its name. */
export interface AsideTarget {
  dir: string;
  stem: string;
}

export interface SchemaStamp {
  stamped: ProjectResult<Project>;
  written: boolean;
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
