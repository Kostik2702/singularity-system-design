import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import type { ContractsBlock, EditorStore } from '@/common/types/editor/store';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { ProjectError } from '@/common/types/storage/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACTS_LEVEL } from '@/common/constants/features/contracts-level';
import type { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { AnnouncementAction, Announcer, HistoryStepNotice } from './announcer';
import type { ContractEditActions } from './edit-actions';
import type { ContractListPlaces, FocusTarget } from './focus';
import type {
  ContractDetailModel,
  ContractListGroup,
  ContractListModel,
  ContractListRow,
} from './rows';
import type { ContractsPhaseKind, ContractsSlice, SliceQueue } from './slice';
import type { Translate } from './translate';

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

/** What the view shows in this render: the level, the open row, the list and the text of its filter. */
export interface ContractsScreenView {
  readonly selectedKey: string;
  /** The filter text typed under this selection. */
  readonly typed: string;
  readonly current: ContractsNav;
  readonly setNav: Dispatch<SetStateAction<ContractsNav>>;
  readonly listing: ContractListModel | null;
  readonly detail: ContractDetailModel | null;
  readonly isLoaded: boolean;
  readonly kind: ContractListModel['kind'] | undefined;
  readonly total: number;
  readonly row: ContractListRow | undefined;
  readonly level: ContractsLevel;
  /** How many times the open contract vanished; a new number is a new announcement. */
  readonly goneCount: number;
  readonly isPicking: boolean;
  readonly setPicking: Dispatch<SetStateAction<boolean>>;
  readonly setFilterState: Dispatch<SetStateAction<ContractListFilter>>;
}

/** The places of the list of one selection. */
export type ContractSelectionPlaces = ContractListPlaces & Pick<ContractsNav, 'key'>;

export interface ContractsViewFocus {
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly placesRef: RefObject<ContractSelectionPlaces | null>;
  /** The next entry into the list is not announced. */
  readonly shouldSkipListRef: RefObject<boolean>;
  readonly focusRequest: FocusTarget;
  readonly requestFocus: (target: FocusTarget) => void;
}

export interface ContractsScreenContextInput {
  readonly t: Translate;
  readonly slice: ContractsSlice;
  readonly phase: ContractsPhaseKind;
  readonly edit: ContractEditActions;
  readonly view: ContractsScreenView;
  readonly focus: ContractsViewFocus;
  readonly onExit: () => void;
  readonly onSelectionChange: (next: ContractSelection) => void;
}

/** What the actions and the markup of the view take from one render. */
export interface ContractsScreenContext extends ContractsScreenContextInput {
  readonly canEdit: boolean;
  readonly addLabel: string;
  /** `null` - there is no filter field, and the filter does not act. */
  readonly filter: string | null;
  /** The list under the typed filter. */
  readonly visible: ContractListModel | null;
}

export interface ContractsRetryState {
  readonly retryFrom: ContractsRetryOrigin | null;
  readonly setRetryFrom: Dispatch<SetStateAction<ContractsRetryOrigin | null>>;
  readonly isStartFailed: boolean;
  readonly setStartFailed: Dispatch<SetStateAction<boolean>>;
  readonly startRefusal: ProjectError | null;
  readonly setStartRefusal: Dispatch<SetStateAction<ProjectError | null>>;
  /** The block of this render, or the last one there was: the panel stays while the read is repeated. */
  readonly shownBlock: ContractsBlock | null;
  readonly isRetrying: boolean;
}

/** What "Retry" and "Start over" of the panel work with. */
export interface ContractsRetryContext {
  readonly t: Translate;
  readonly block: ContractsBlock | null;
  readonly retry: ContractsRetryState;
  readonly announce: Announcer['announce'];
  readonly requestFocus: (target: FocusTarget) => void;
  readonly onRetry: ContractsScreenProps['onRetry'];
  readonly onStartOver: ContractsScreenProps['onStartOver'];
}

export interface ContractsScreenViewInput {
  readonly slice: ContractsSlice;
  readonly selection: ContractSelection;
  readonly phase: ContractsPhaseKind;
}

export interface ContractsScreenEffectsInput {
  readonly screen: ContractsScreenContext;
  readonly store: EditorStore;
  readonly block: ContractsBlock | null;
  readonly retryFrom: ContractsRetryOrigin | null;
  readonly announcer: Announcer;
  readonly said: HistoryStepNotice | null | undefined;
}

export interface BlockedAgainInput {
  readonly phase: ContractsPhaseKind;
  readonly block: ContractsBlock | null;
  readonly retryFrom: ContractsRetryOrigin | null;
  readonly announce: Announcer['announce'];
  readonly t: Translate;
  readonly rootRef: ContractsViewFocus['rootRef'];
}

export interface ContractsBodyInput {
  readonly screen: ContractsScreenContext;
  readonly retryContext: ContractsRetryContext;
  readonly schemaName: string;
  readonly schemaNameOf: ContractsScreenProps['schemaNameOf'];
}

export interface ContractsContentInput {
  readonly screen: ContractsScreenContext;
  readonly body: ReactNode;
}

export interface ContractsStatusInput {
  readonly announcer: Announcer;
  readonly store: EditorStore;
  readonly onStep: ContractsScreenFullProps['onStep'];
  readonly onFocusLost: (lost: AnnouncementAction) => void;
}

/** A row of the list and the group it stands in. */
export interface ContractRowInGroup {
  readonly row: ContractListRow;
  readonly group: ContractListGroup;
}

export interface PositionStepsProps {
  position: ListPosition | null;
  t: Translate;
  onPrev: () => void;
  onNext: () => void;
}

/** What the two models of the slice say about the screen. */
export type ContractsShown = Pick<
  ContractsScreenView,
  'isLoaded' | 'kind' | 'total' | 'row' | 'level'
>;

/** A contract of a chain that is opened on one of its connections. */
export interface ChainRow {
  readonly row: ContractListRow;
  readonly queue: SliceQueue;
}
