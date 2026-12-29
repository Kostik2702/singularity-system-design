import type { Dispatch, SetStateAction } from 'react';
import type { EditorState, EditorStore } from '@/common/types/editor/store';
import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { AnnouncementAction } from './announcer';
import type { ContractEditData, ContractEditCommands } from './edit-context';
import type { ContractListRow } from './rows';
import type { ContractsSlice, SliceEdge } from './slice';
import type { Translate } from './translate';

export type QueueCopies = QueueMessageGroup['copies'];

export interface ContractEditActions {
  /** Данные полей правки для строки; `null`, если контракт читается не по своей форме. */
  dataFor(row: ContractListRow, edge: SliceEdge): ContractEditData | null;
  /** Команды правки контракта; ссылка стабильна, пока тот же контракт, и читает самые свежие замыкания экрана. */
  commandsFor(edgeId: string, contractId: string): ContractEditCommands;
  addContract(edge: SliceEdge): string | null;
  addMessage(edge: SliceEdge, source: EdgeContractRef | null): string | null;
  duplicate(edge: SliceEdge, contractId: string): string | null;
  remove(edge: SliceEdge, contractId: string): boolean;
  move(edge: SliceEdge, contractId: string, to: number): void;
  /** Другие сообщения очереди, описанные на других связях: для диалога выбора (FR-72), без имён участников. */
  pickable(edge: SliceEdge): readonly QueueMessageGroup[];
  clearJoined(): void;
}

export interface JoinedContract {
  id: string;
  rev: number;
}

export type EditAnnounce = (text: string, action?: AnnouncementAction) => void;

/**
 * То, из чего действия правки берут одну отрисовку: стор, срез, перевод и объявления. Команды полей и кнопка отмены
 * берут эти значения у последней фиксации.
 */
export interface EditActionsContext {
  readonly store: EditorStore;
  readonly slice: ContractsSlice;
  readonly t: Translate;
  readonly announce: EditAnnounce;
  readonly historyHeld: (() => boolean) | undefined;
  /** `historyHeld` последней фиксации, а не этой отрисовки. */
  readonly isHistoryHeldNow: () => boolean | undefined;
  readonly joined: JoinedContract | null;
  readonly setJoined: Dispatch<SetStateAction<JoinedContract | null>>;
  /** Документ и схема этой отрисовки: по ним посчитаны группы среза. */
  readonly sliceDoc: ContractsFile | null;
  readonly sliceSchema: EditorState['schema'];
}

/** The message a command is run over: its edge and its record. */
export interface CountedMessage {
  edge: Pick<SliceEdge, 'id' | 'queueEnd'>;
  contractId: string;
}

/** The copies of a message before a command and after it. */
export interface QueueCopiesChange {
  before: QueueCopies;
  after: QueueCopies;
}

/** A new name or channel of a queue message. */
export interface MessageFix {
  path: ContractPath;
  value: string;
}
