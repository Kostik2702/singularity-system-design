import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { NodePatch, EdgePatch } from '@/common/types/model/operation-args';
import type { ContractsEntryBlocked } from './contracts-entry';
import type { InspectorSchema, InspectorEntry } from './inspector-view';

export interface InspectorProps {
  /** Только узлы и связи: панель не читает раскладку, и ей достаточно среза схемы. */
  schema: InspectorSchema;
  selection: EditorSelection;
  /** Патч содержит только изменённые поля; `props` приходит целиком (старые значения плюс правка). */
  onUpdateNode(id: string, patch: NodePatch): void;
  onUpdateEdge(id: string, patch: EdgePatch): void;
  /** Удаляет всё выделение: один узел, одну связь или несколько элементов. */
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
  /** Возвращает связь к автомаршруту (один шаг истории); кнопка есть только у связи с изломами. */
  onResetBends?(id: string): void;
  /**
   * Разворачивает связь (один шаг истории). Возвращает промис, пока читаются контракты; без обработчика кнопки нет.
   */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /** A reversal waits for the contracts: the button of every edge is busy meanwhile. */
  reversePending?: boolean;
  /** Whether and how the selection opens the contracts view; without it (or without `onOpenContracts`) the panel has no contracts entry. */
  entry?: InspectorEntry;
  /** The contracts of the open schema are blocked in this session: "!" on the entry. */
  contractsBlocked?: ContractsEntryBlocked;
  onOpenContracts?(selection: ContractSelection): void;
}
