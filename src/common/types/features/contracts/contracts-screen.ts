import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import type { ContractsBlock, EditorStore } from '@/common/types/editor/store';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { ProjectError } from '@/common/types/storage/projects/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import type { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { AnnouncementAction, Announcer, HistoryStepNotice } from './announcer';
import type { ContractEditActions } from './edit/edit-actions';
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
  isEditing: boolean;
}

export interface ContractsScreenFullProps extends ContractsScreenProps {
  /** True while the history must not move: "Undo" of an announcement does nothing then. */
  isHistoryHeld?(): boolean;
  /** A new `id` is a new step. */
  step?: HistoryStepNotice | null;
  /** "Undo" of an announcement ran a step on these edges; the answer comes back as `step`. */
  onStep?(kind: ValueOf<typeof HISTORY_STEP>, edgeIds: readonly string[]): void;
}

export interface ContractEditBar {
  addLabel: string;
  /** False in an empty list, which has an "Add" of its own. */
  shouldShowAdd: boolean;
  onAdd: () => void;
  /** Only a contract of a known form can be edited. */
  isEditable: boolean;
  hasRow: boolean;
  /** Only a contract with an id in the file can be duplicated and deleted. */
  hasId: boolean;
  isEditing: boolean;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** A part of the top bar path after the project: a button with `onActivate`, else text. */
export interface TrailItem {
  label: string;
  isMonospace?: boolean;
  onActivate?: () => void;
}

export interface ContractsFrameParts {
  trail: readonly TrailItem[];
  /**
   * Decides where Esc leads, for the hint of the status bar; the length of `trail` does not tell
   * it.
   */
  level: ValueOf<typeof CONTRACTS_LEVEL>;
  content: ReactNode;
  /** Announcements for the screen reader: the frame puts them into the `role="status"` region. */
  status?: ReactNode;
}

export interface ContractsScreenProps {
  store: EditorStore;
  selection: ContractSelection;
  onSelectionChange(next: ContractSelection): void;
  /** "Back to diagram", and Esc from the list. */
  onExit(): void;
  /** Passed from the editor: the contracts feature does not import features/editor. */
  onRetry(): void;
  /**
   * Null when it failed; `copy` is null when there was nothing to copy. `refused` gets the reason
   * before the null, except for a failed write.
   */
  onStartOver(refused?: (error: ProjectError) => void): Promise<ContractsStartOverResult | null>;
  /**
   * Names the open schema and the owner of the file in `foreign` and `conflict` blocks. Without a
   * record the open one takes its title from the document, and the owner shows its id.
   */
  schemaNameOf?(id: string): string | undefined;
  renderFrame(parts: ContractsFrameParts): ReactNode;
}

/**
 * `copy` is the path of the copy of the former contracts file; null when there was nothing to copy.
 */
export interface ContractsStartOverResult {
  copy: string | null;
}

export interface ContractListFilter {
  key: string;
  text: string;
}

/** The block reason at which "Try again" was pressed. */
export interface ContractsRetryOrigin {
  block: ContractsBlock | null;
}

/** `index` counts from 1. */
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
  onPrevious: () => void;
  onNext: () => void;
}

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

export interface ContractsScreenContext extends ContractsScreenContextInput {
  readonly canEdit: boolean;
  readonly addLabel: string;
  /** `null` - there is no filter field, and the filter does not act. */
  readonly filter: string | null;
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

export interface ContractRowInGroup {
  readonly row: ContractListRow;
  readonly group: ContractListGroup;
}

export interface PositionStepsProps {
  position: ListPosition | null;
  t: Translate;
  onPrevious: () => void;
  onNext: () => void;
}

export type ContractsShown = Pick<
  ContractsScreenView,
  'isLoaded' | 'kind' | 'total' | 'row' | 'level'
>;

/** A contract of a chain that is opened on one of its connections. */
export interface ChainRow {
  readonly row: ContractListRow;
  readonly queue: SliceQueue;
}
