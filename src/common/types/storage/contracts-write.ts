import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from './adapter';
import type {
  AsideMarks,
  ContractsBase,
  ContractsWriteOptions,
  ContractsWritePlace,
  DiskFile,
  MoveTrail,
  SetAsideOptions,
  UnrecordedWritePlace,
} from './contracts';
import type { MovedFileRefusal } from './manifest';
import type { ClockOptions, Project } from './project';
import type { SchemaInStorage } from './project-place';

/** What a call that writes C is made for, and its clock. */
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
  readonly options: ContractsWriteOptions | undefined;
  ran: boolean;
  /** The copy the repeat takes: the one of the first run, else the one of an earlier call. */
  reuseAside: string | null | undefined;
}

/** What one call of `setAsideContracts` holds, through its repeat. */
export interface ContractsStartOver {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  readonly options: SetAsideOptions | undefined;
  /** The file the user was told about: only the first run answers for it. */
  told: string | undefined;
  ran: boolean;
  /** The copy the repeat takes: the one of the first run, else the one of an earlier call. */
  reuseAside: string | null | undefined;
}

/** One run of a write of C, from the place it goes to. */
export interface ContractsRun {
  place: ContractsWritePlace;
  onMoved: MovedFileRefusal;
  trail: MoveTrail;
}

export interface ContractsSaveRun extends ContractsRun {
  place: UnrecordedWritePlace;
  /** What lies at the path is not taken for what this window knows. */
  doubted: boolean;
}

export interface StartOverRun extends ContractsRun {
  /** The file the user was told about is not the one this write goes to. */
  elsewhere: boolean;
  /** The path of the disk may not be the one the user sees as this schema's: another's contracts stay. */
  doubted: boolean;
}

/** The copy a write made before it, null when none was made, and what is said of it. */
export interface CopyBeforeWrite {
  aside: string | null;
  /** Of that copy: it held contracts of edges the session never had (SSD-893), or was not this schema's file. */
  why?: AsideMarks;
}

/** What is to become of the file that lies at the path: written over, and copied first unless `replaced`. */
export interface LyingVerdict {
  onDisk: DiskFile;
  replaced: boolean;
  /** It holds contracts of edges the session never had: copied first all the same (SSD-893). */
  dropped: boolean;
}

/** The own file of a window without edits, to be compared with the document. */
export interface LyingComparison {
  onDisk: DiskFile;
  found: ContractsFile;
  keep: true | undefined;
  dropped: boolean;
}
