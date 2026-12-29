import type { EdgeContractRef } from '../../model/contracts/contract';
import type { QueueMessageGroup } from '../../model/contracts/queue';
import type { ContractEditData, ContractEditCommands } from './edit-context';
import type { ContractListRow } from './rows';
import type { SliceEdge } from './slice';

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
