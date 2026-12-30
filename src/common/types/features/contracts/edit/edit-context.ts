import type { NewContractPart } from '@/common/types/editor/contract-commands';
import type { EdgeEndKey } from '@/common/types/model/contracts/contract';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import type {
  ContractPath,
  ContractPartAddress,
} from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';

export interface QueueInfo {
  end: EdgeEndKey;
  /**
   * Queue connections carrying the message; 1 means one connection, which may hold several copies.
   */
  groupSize: number;
  /** Another group has the same channel and name but another content. */
  hasConflict: boolean;
  /** The participant of the connection, not the queue: the label of the role. */
  participant: string;
  /** True right after it was joined to an existing message. */
  isJoined: boolean;
}

/** The commands reach the store through `run` of the screen. */
export interface ContractEditCommands {
  set(path: ContractPath, value: unknown): void;
  addPart(path: ContractPath, part: NewContractPart & RawRecord): void;
  removePart(path: ContractPath, partId: ContractPartAddress): void;
  movePart(path: ContractPath, partId: ContractPartAddress, to: number): void;
  /** Name or channel of a queue message: one command, then the check for a match. */
  fixMessage(path: ContractPath, value: string): void;
}

/**
 * The reference changes only with the contract, connection or language, so memoized cells do not
 * redraw while a neighbouring field is typed in.
 */
export interface ContractEditCommandsContext extends ContractEditCommands {
  t: Translate;
}

/** Changes with every edit; a field takes only its own slice of it (`useEditSelect`). */
export interface ContractEditData {
  edge: SliceEdge;
  contractId: string;
  raw: RawRecord;
  warnings: readonly ContractWarning[];
  /** The first empty required field: it takes the focus on creation. */
  firstKey: string;
  queue: QueueInfo | null;
  /** The connection already has a message with the same name, channel and direction. */
  isDuplicateMessage: boolean;
}

/** The read side: fields subscribe to their own slice, not to the whole object. */
export interface ContractEditDataStore {
  get(): ContractEditData;
  subscribe(listener: () => void): () => void;
}

/**
 * The write side, owned by the form: `put` during render, so readers of the same pass see it;
 * `notify` after commit.
 */
export interface ContractEditDataSource extends ContractEditDataStore {
  put(data: ContractEditData): void;
  notify(): void;
}

export type ContractEditContext = ContractEditCommandsContext & ContractEditData;

export interface ContractEditSliceCache<Slice> {
  data: ContractEditData;
  select: (data: ContractEditData) => Slice;
  value: Slice;
}
