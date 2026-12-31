import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ClockOptions, Project } from '@/common/types/storage/projects/project';
import type { SchemaInStorage } from '@/common/types/storage/projects/project-place';
import type {
  AsideMarks,
  ContractsBase,
  ContractsSaveResult,
  ContractsWriteOptions,
  ContractsWritePlace,
  MoveTrail,
  OwnContractsBase,
  SetAsideOptions,
  UnrecordedWritePlace,
} from './contracts';

export interface ContractsCall extends SchemaInStorage {
  readonly options: ClockOptions | undefined;
}

/** What one call of `saveContracts` holds, through its repeat. */
export interface ContractsSaving {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  readonly doc: ContractsFile;
  readonly base: ContractsBase;
  readonly isUntouched: true | undefined;
  readonly shouldKeep: true | undefined;
  readonly options: ContractsWriteOptions | undefined;
  hasRun: boolean;
  /** Texts of documents, made in slices and once a call. */
  readonly texts: Map<ContractsFile, string>;
  /** The copies this call made, in the order made. */
  readonly copies: MadeContractsCopy[];
  hasCalledWrite: boolean;
  /** What this call's reading changed of the base: a known document found, or the mark lost. */
  recognized: OwnContractsBase | undefined;
  /** What the last run wrote. */
  written: OwnContractsBase | undefined;
}

export interface MadeContractsCopy {
  path: string;
  bytes: Uint8Array;
  why: AsideMarks;
}

/** What one call of `setAsideContracts` holds, through its repeat. */
export interface ContractsStartOver {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  readonly options: SetAsideOptions | undefined;
  /** The file the user was told about: only the first run answers for it. */
  told: string | undefined;
  hasRun: boolean;
  /** The copy the repeat takes: the one of the first run, else the one of an earlier call. */
  reuseAside: string | null | undefined;
  /** What was written last. */
  written: OwnContractsBase | undefined;
}

export interface ContractsRun {
  place: ContractsWritePlace;
  onMoved: MovedFileRefusal;
  trail: MoveTrail;
}

export interface ContractsSaveRun extends ContractsRun {
  place: UnrecordedWritePlace;
  /** Contracts of another schema of the project at the path are refused, not copied. */
  isInDoubt: boolean;
  /** The text of the document to write. */
  text: string;
}

export interface StartOverRun extends ContractsRun {
  /** The file the user was told about is not the one this write goes to. */
  isElsewhere: boolean;
  /** The path of the disk may not be the one the user sees as this schema's: another's contracts stay. */
  isInDoubt: boolean;
}

/** The copy a write made before it, null when none was made, and what is said of it. */
export interface CopyBeforeWrite {
  aside: string | null;
  /** Of that copy: it held contracts of edges the session never had, or was not this schema's file. */
  why?: AsideMarks;
}

/** `mark`: what the disk said of the file right before it is read. */
export interface ReadRound {
  mark: string | null;
  /** The file changed under the first reading: what follows is written without asking again. */
  isLast: boolean;
}

/** A text equal to the one to write (`isWanted`), or to that of `found`, a document the window knows. */
export interface KnownText {
  isWanted: boolean;
  found?: ContractsFile;
}

/** What is to become of the file that lies at the path. */
export interface LyingVerdict {
  /** What lies there is a content the window knows, or the one it is writing. */
  isKnown?: true;
  /** The answer that ends the run: nothing is copied or written. */
  end?: ContractsSaveResult;
  /** A copy is made first, and this is said of it. */
  copyWhy?: AsideMarks;
  /** A document the window knows lies there. */
  found?: ContractsFile;
}
