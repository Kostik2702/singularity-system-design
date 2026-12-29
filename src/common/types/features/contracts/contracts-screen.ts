import type { ReactNode } from 'react';
import type { ContractsBlock, EditorStore } from '../../editor/store';
import type { ContractSelection } from '../../model/contracts/selection';
import type { ProjectError } from '../../storage/project';
import type { HistoryStepNotice } from './announcer';
import type { Translate } from './translate';
import type { ValueOf } from '../../shared/value-of';
import type { CONTRACTS_LEVEL } from '../../../constants/features/contracts-level';
import type { HISTORY_STEP } from '../../../constants/editor/history-step';

export type ContractsLevel = ValueOf<typeof CONTRACTS_LEVEL>;

export interface ContractsNav {
  key: string;
  level: ContractsLevel;
  rowKey: string | null;
  /** Деталь открыта в режиме правки (FR-22). */
  editing: boolean;
}

export interface ContractsScreenFullProps extends ContractsScreenProps {
  /** True while the history must not move: "Undo" of an announcement does nothing then. */
  historyHeld?(): boolean;
  /** A step of the history the reader is to hear about (FR-5); a new `id` is a new step. */
  step?: HistoryStepNotice | null;
  /** "Undo" of an announcement ran a step on these edges; the answer comes back as `step`. */
  onStep?(kind: ValueOf<typeof HISTORY_STEP>, edgeIds: readonly string[]): void;
}

export interface ContractEditBar {
  addLabel: string;
  /** В пустом списке «Добавить» стоит в самом списке (FR-14). */
  showAdd: boolean;
  onAdd: () => void;
  /** «Изменить» есть только у контракта известной формы (FR-95). */
  editable: boolean;
  hasRow: boolean;
  /** Дублировать и удалить можно только контракт с id в файле (SSD-649). */
  hasId: boolean;
  editing: boolean;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Звено пути в верхней панели после проекта: текст или кнопка (`onActivate`). */
export interface TrailItem {
  label: string;
  mono?: boolean;
  onActivate?: () => void;
}

export interface ContractsFrameParts {
  trail: readonly TrailItem[];
  /** Уровень вида: от него зависит, куда ведёт Esc (подсказка в строке состояния); из длины `trail` не выводится. */
  level: ValueOf<typeof CONTRACTS_LEVEL>;
  content: ReactNode;
  /** Объявления диктору (FR-122): рамка кладёт узел в область `role="status"` строки состояния. */
  status?: ReactNode;
}

export interface ContractsScreenProps {
  store: EditorStore;
  selection: ContractSelection;
  /** FR-79: переход на другую выборку (связь цепочки). */
  onSelectionChange(next: ContractSelection): void;
  /** FR-06: «К схеме» и Esc со списка. */
  onExit(): void;
  /** Действия панели блокировки (4.5); фича контрактов не импортирует features/editor. */
  onRetry(): void;
  /**
   * `null` - не вышло; `copy` - путь копии файла или `null`, если копировать было нечего (CT-14).
   * `refused` получает причину отказа до `null`, кроме неудачной записи (SSD-835).
   */
  onStartOver(refused?: (error: ProjectError) => void): Promise<ContractsStartOverResult | null>;
  /**
   * Имя схемы по записи проекта: им названы открытая схема и владелец файла в блокировках `foreign` и `conflict`.
   * Нет записи: у открытой берётся название из документа, у владельца показывается id.
   */
  schemaNameOf?(id: string): string | undefined;
  renderFrame(parts: ContractsFrameParts): ReactNode;
}

/** `copy` - путь копии прежнего файла контрактов; `null`, если копировать было нечего. */
export interface ContractsStartOverResult {
  copy: string | null;
}

/** Текст фильтра списка и выборка, под которой его набрали. */
export interface ContractListFilter {
  key: string;
  text: string;
}

/** Причина блокировки, при которой нажали «Повторить». */
export interface ContractsRetryOrigin {
  block: ContractsBlock | null;
}

/** Место среди соседей: номер и общее число. */
export interface ListPosition {
  index: number;
  total: number;
}

export interface ActionRowProps {
  level: ContractsLevel;
  t: Translate;
  readOnly: boolean;
  edit: ContractEditBar | undefined;
  position: ListPosition | null;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
}
