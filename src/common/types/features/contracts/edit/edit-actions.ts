import type { Dispatch, SetStateAction } from 'react';
import type { EditorState, EditorStore } from '@/common/types/editor/store';
import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { AnnouncementAction } from '@/common/types/features/contracts/announcer';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { ContractsSlice, SliceEdge } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { ContractEditData, ContractEditCommands } from './edit-context';

export type QueueCopies = QueueMessageGroup['copies'];

export interface ContractEditActions {
  /** `null` when the contract cannot be read by its own form. */
  dataFor(row: ContractListRow, edge: SliceEdge): ContractEditData | null;
  /**
   * The same reference while the contract is the same; the commands read the latest closures of the
   * screen.
   */
  commandsFor(edgeId: string, contractId: string): ContractEditCommands;
  addContract(edge: SliceEdge): string | null;
  addMessage(edge: SliceEdge, source: EdgeContractRef | null): string | null;
  duplicate(edge: SliceEdge, contractId: string): string | null;
  remove(edge: SliceEdge, contractId: string): boolean;
  move(edge: SliceEdge, contractId: string, to: number): void;
  /**
   * For the pick dialog: queue messages described on other connections, without participant names.
   */
  pickable(edge: SliceEdge): readonly QueueMessageGroup[];
  clearJoined(): void;
}

export interface JoinedContract {
  id: string;
  revision: number;
}

export type EditAnnounce = (text: string, action?: AnnouncementAction) => void;

/**
 * One render's values for the edit actions. Field commands and the undo button read those of the
 * last commit.
 */
export interface EditActionsContext {
  readonly store: EditorStore;
  readonly slice: ContractsSlice;
  readonly t: Translate;
  readonly announce: EditAnnounce;
  readonly isHistoryHeld: (() => boolean) | undefined;
  /** `isHistoryHeld` of the last commit, not of this render. */
  readonly isHistoryHeldNow: () => boolean | undefined;
  readonly joined: JoinedContract | null;
  readonly setJoined: Dispatch<SetStateAction<JoinedContract | null>>;
  /** The document of this render: the groups of the slice were counted on it. */
  readonly sliceDoc: ContractsFile | null;
  readonly sliceSchema: EditorState['schema'];
}

export interface CountedMessage {
  edge: Pick<SliceEdge, 'id' | 'queueEnd'>;
  contractId: string;
}

export interface QueueCopiesChange {
  before: QueueCopies;
  after: QueueCopies;
}

/** A new name or channel of a queue message. */
export interface MessageFix {
  path: ContractPath;
  value: string;
}

/** What the edit actions of the screen are made from. */
export interface EditActionsSources {
  store: EditorStore;
  slice: ContractsSlice;
  t: Translate;
  announce: EditAnnounce;
  isHistoryHeld?: (() => boolean) | undefined;
}

/** A contract of a connection of the screen. */
export interface SliceContractRef {
  edge: SliceEdge;
  contractId: string;
}
