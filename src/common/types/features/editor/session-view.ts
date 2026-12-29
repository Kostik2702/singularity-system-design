import type { TFunction } from 'i18next';
import type {
  ComponentProps,
  Dispatch,
  FocusEvent,
  ReactNode,
  RefObject,
  SetStateAction,
} from 'react';
import type { Inspector } from '@/features/editor/inspector';
import type { CanvasApi, Viewport } from '@/common/types/canvas/canvas-api';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import type { ModelError } from '@/model/ops';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { EditorSession } from './editor-session';
import type { Session } from './project-session';
import type { ReversalGate } from './session-commands';

export interface SessionViewProps {
  model: EditorSession;
  session: Session;
  autosave: boolean;
  onToggleAutosave(): void;
}

/** What stands above the key of the session, for the subtree below it. */
export interface SessionHost {
  /** How the palette of the column adds a type to the open sheet. */
  addRef: RefObject<((type: string) => void) | null>;
  exportOpen: boolean;
  onExportOpen(open: boolean): void;
  /** The session `key` shows its contracts (no left column there); null: back on the sheet. */
  onContracts(key: number | null): void;
}

/** Which of the two views of the open schema is shown (architecture 3.4); not a step of the history (FR-87). */
export type EditorView = SchemaEditorView | ContractsEditorView;

export interface SchemaEditorView {
  kind: typeof DOC_PART.schema;
}

export interface ContractsEditorView {
  kind: typeof DOC_PART.contracts;
  selection: ContractSelection;
}

export interface ViewSwitchState {
  view: EditorView;
  /**
   * The sheet is still mounted, hidden, right after the contracts view was shown: taking it down is a long
   * task (PERF500 ×4: 177 ms against the 120 ms of the entry, Р-01), and it goes to a task of its own.
   */
  holdSheet: boolean;
  /** The view of the sheet at the moment of the entry: `Canvas` gets it back when the sheet is drawn again (FR-06). */
  returnViewport: Viewport | null;
  /** Counts the returns to the schema: each one puts the focus on the contracts button (FR-119). */
  returns: number;
}

export interface InspectorPaneProps extends Omit<
  ComponentProps<typeof Inspector>,
  'schema' | 'selection' | 'entry' | 'contractsBlocked'
> {
  store: EditorStore;
}

export interface SchemaBranchProps extends SessionViewProps, SessionHost {
  /** False while the branch is only kept for one more task under the contracts view: its keys are not its own then. */
  active: boolean;
  initialViewport: Viewport | undefined;
  returns: number;
  onEnterContracts(selection: ContractSelection, viewport: Viewport): void;
  reversal: ReversalGate;
}

export interface MaybeSessionViewProps extends Omit<SessionViewProps, 'session'> {
  session: Session | null;
  children?: ReactNode;
}

export interface SessionColumnProps {
  model: EditorSession;
  session: Session | null;
  addRef: SessionHost['addRef'];
  onBlurCapture(event: FocusEvent<HTMLDivElement>): void;
  onFocusCapture(): void;
}

export interface ViewSwitchInput {
  model: EditorSession;
  session: Session;
  onContracts: SessionHost['onContracts'];
}

export interface ViewExitContext {
  readonly session: Session;
  readonly onContracts: SessionHost['onContracts'];
  /** The view as of now, ahead of the draw. */
  readonly current: RefObject<EditorView>;
  readonly setState: Dispatch<SetStateAction<ViewSwitchState>>;
}

export interface ViewEntryContext extends ViewExitContext {
  readonly model: EditorSession;
  /** The code of the view is on its way: a second press changes nothing. */
  readonly isEntering: RefObject<boolean>;
}

export interface SheetPaneProps extends SessionViewProps, SessionHost {
  switchState: ViewSwitchState;
  onEnterContracts: SchemaBranchProps['onEnterContracts'];
  reversal: ReversalGate;
}

export interface ContractsPaneProps extends SessionViewProps, SessionHost {
  view: EditorView;
  /** The view failed to draw. */
  onFailed(): void;
  onSelectionChange(next: ContractSelection): void;
  onExit(): void;
  reversal: ReversalGate;
}

export type HistoryStep = ValueOf<typeof HISTORY_STEP>;

export interface HistoryAnnouncementInput {
  store: EditorStore;
  /** Each says whether the step was made. */
  commands: Record<HistoryStep, () => boolean>;
  t: TFunction;
}

export interface SheetShortcutsInput {
  isActive: boolean;
  isBusy: boolean;
  store: EditorStore;
  canvas: CanvasApi;
  onStep(step: HistoryStep): void;
  onSave(): void;
}

export interface SheetLinksInput {
  canvas: CanvasApi;
  onEnterContracts: SchemaBranchProps['onEnterContracts'];
  addNode(type: string, at?: Point): void;
  addRef: SessionHost['addRef'];
  isModelBusy: EditorSession['busy'];
  takeLater: EditorSession['takeLater'];
  sessionKey: number;
}

/** What the screen reads about the open sheet to draw around it. */
export interface SheetFacts {
  nodeCount: number;
  edgeCount: number;
  canUndo: boolean;
  canRedo: boolean;
  saveState: PersistenceStatus;
  /** The place of the open schema in the list of the project. */
  entryIndex: number;
  schemaName: string;
}

export interface SheetTopBarProps {
  isActive: boolean;
  model: EditorSession;
  facts: SheetFacts;
  isHistoryHeld: boolean;
  onStep(step: HistoryStep): void;
  onSave(): void;
  onExportOpen(isOpen: boolean): void;
  onOpenSettings(): void;
}

export interface SheetCenterProps {
  model: EditorSession;
  sheetRef: RefObject<HTMLDivElement | null>;
  stampRef: RefObject<HTMLDListElement | null>;
  isBusy: boolean;
  onCommandRejected(error: ModelError): void;
  initialViewport: Viewport | undefined;
  facts: SheetFacts;
}

export interface SheetBottomProps {
  isActive: boolean;
  model: EditorSession;
  session: Session;
  isAutosaveOn: boolean;
  onToggleAutosave(): void;
  facts: SheetFacts;
  announcement: string | undefined;
  canvas: CanvasApi;
  isExportOpen: boolean;
  onExportOpen(isOpen: boolean): void;
}
