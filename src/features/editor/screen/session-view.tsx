import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type RefObject,
} from 'react';
import {
  acceptsNodeDrag,
  Canvas,
  CanvasProvider,
  NODE_TYPE_MIME,
  useCanvasApi,
  useClearPlacement,
  type Viewport,
} from '../../../canvas';
import { EditorProvider, useEditor, type EditorState, type EditorStore } from '../../../editor';
import { useTranslation } from '../../../i18n';
import { selectionEdges, type ContractSelection } from '../../../model';
import { useAppContext } from '../../app-context';
import { TitleBlock } from '../../sheet-stamp';
import { Inspector, useInspectorView, type EntryBlocked } from '../inspector';
import { StatusBar } from '../status-bar';
import { TopBar } from '../top-bar';
import { edgesLabel } from './edges-label';
import { EditorLayout } from './editor-layout';
import { ExportHost } from './export-host';
import { FrameAlerts } from './frame-alerts';
import { LeftColumn } from './left-column';
import { useEditorShortcuts } from './shortcuts';
import type { EditorSession, Session } from './use-editor-session';
import { useReversalGate, useSessionCommands, type ReversalGate } from './use-session-commands';
import { ViewBoundary } from './view-boundary';

// The code of the contracts view (frame, strings, view itself) is loaded at the first entry (FR-125).
const ContractsBranch = lazy(() =>
  import('./contracts-branch').then((module) => ({ default: module.ContractsBranch })),
);

export interface SessionViewProps {
  model: EditorSession;
  session: Session;
  autosave: boolean;
  onToggleAutosave(): void;
}

interface ColumnFocus {
  /** The type of the palette item of the left column that holds the focus. */
  item: string | null;
  /** The latest input of the left column was a key. */
  byKey: boolean;
}

interface ColumnRefs {
  columnScrollRef: RefObject<number>;
  columnFocusRef: RefObject<ColumnFocus>;
}

/** The editor with an open schema. The key makes every opening start from a clean subtree. */
export function SessionView(props: SessionViewProps) {
  // above the key: the left column of a schema just created keeps the scroll of the one before it (SSD-878)
  const columnScrollRef = useRef(0);
  // and the focus that stands on an item of its palette, when the keyboard put it there
  const columnFocusRef = useRef<ColumnFocus>({ item: null, byKey: false });
  return (
    <EditorProvider key={props.session.key} store={props.session.store}>
      <ViewSwitch {...props} columnScrollRef={columnScrollRef} columnFocusRef={columnFocusRef} />
    </EditorProvider>
  );
}

/** Which of the two views of the open schema is shown (architecture 3.4); not a step of the history (FR-87). */
type EditorView = { kind: 'schema' } | { kind: 'contracts'; selection: ContractSelection };

interface SwitchState {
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

/** After the next paint, in a task of its own. */
function afterPaint(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/**
 * One mark for the window, set once all of the code of the view has come: a later entry does not wait for the
 * promise of the load, or the browser draws one more frame of the sheet before the view changes. The entry sets
 * it, not `loadContractsView`: one more step in that chain changes the order of the messages about a failed load.
 */
let viewCodeLoaded = false;

/** The code of the view: the editor's own part of it and the feature; both are one import away once loaded. */
const loadContractsView = () =>
  Promise.all([
    import('./contracts-branch'),
    import('../../contracts'),
    import('./session-contracts'),
  ]);

/**
 * One session, two views. The sheet and its provider live only in the schema branch; the contracts branch
 * has none (FR-123). The state of the switch is the React state of the subtree of the session: a switch of
 * the schema starts again from the schema view (FR-09).
 */
function ViewSwitch(props: SessionViewProps & ColumnRefs) {
  const { model, session } = props;
  const [state, setState] = useState<SwitchState>({
    view: { kind: 'schema' },
    holdSheet: false,
    returnViewport: null,
    returns: 0,
  });
  const { view } = state;
  // above both views: the sheet is taken down under the contracts view while a reversal may still wait
  const reversal = useReversalGate();
  const current = useRef<EditorView>(view);
  const entering = useRef(false);

  useEffect(() => {
    if (!state.holdSheet) return;
    return afterPaint(() => setState((s) => ({ ...s, holdSheet: false })));
  }, [state.holdSheet]);

  const exit = useCallback(() => {
    const was = current.current;
    if (was.kind !== 'contracts') return;
    current.current = { kind: 'schema' };
    // the document is let go before the sheet takes its memory back (3.4); the selection is the one the view had
    session.contracts.leave();
    session.store.getState().select({ nodes: [], edges: [...selectionEdges(was.selection)] });
    setState((s) => ({ ...s, view: { kind: 'schema' }, holdSheet: false, returns: s.returns + 1 }));
  }, [session]);

  const enter = useCallback(
    (selection: ContractSelection, viewport: Viewport) => {
      if (entering.current || current.current.kind === 'contracts') return;
      entering.current = true;
      // the read of the file goes on while the code of the view comes and the sheet goes
      // a failed chunk of the session part fails `loadContractsView` too, which reports it
      session.contracts.enter().catch(() => undefined);
      const show = () => {
        entering.current = false;
        current.current = { kind: 'contracts', selection };
        setState((s) => ({
          ...s,
          view: { kind: 'contracts', selection },
          holdSheet: true,
          returnViewport: viewport,
        }));
      };
      if (viewCodeLoaded) show();
      else
        loadContractsView().then(
          () => {
            viewCodeLoaded = true;
            show();
          },
          () => {
            entering.current = false;
            session.contracts.leave();
            model.report({ kind: 'viewFailed' });
          },
        );
    },
    [session, model],
  );

  const select = useCallback((next: ContractSelection) => {
    current.current = { kind: 'contracts', selection: next };
    setState((s) => ({ ...s, view: { kind: 'contracts', selection: next } }));
  }, []);

  const failed = useCallback(() => {
    exit();
    model.report({ kind: 'viewFailed' });
  }, [exit, model]);

  return (
    <>
      {view.kind === 'schema' || state.holdSheet ? (
        <div
          hidden={view.kind !== 'schema'}
          className={view.kind === 'schema' ? 'contents' : undefined}
        >
          <CanvasProvider>
            <SchemaBranch
              {...props}
              active={view.kind === 'schema'}
              initialViewport={state.returnViewport ?? undefined}
              returns={state.returns}
              onEnterContracts={enter}
              reversal={reversal}
            />
          </CanvasProvider>
        </div>
      ) : null}
      {view.kind === 'contracts' ? (
        <ViewBoundary onError={failed}>
          <Suspense fallback={null}>
            <ContractsBranch
              {...props}
              selection={view.selection}
              onSelectionChange={select}
              onExit={exit}
              reversalHeld={reversal.isHeld}
              reversalPending={reversal.pending}
            />
          </Suspense>
        </ViewBoundary>
      ) : null}
    </>
  );
}

type InspectorPaneProps = Omit<
  ComponentProps<typeof Inspector>,
  'schema' | 'selection' | 'entry' | 'contractsBlocked'
> & {
  store: EditorStore;
};

/** ux.md 2.5: "!" in `danger`, in `warning` for a file of a newer version; the number is back once the phase is not `blocked`. */
const blockedOf = (state: EditorState): EntryBlocked =>
  state.contracts.kind !== 'blocked'
    ? null
    : state.contracts.block.code === 'newer_version'
      ? 'warning'
      : 'danger';

/**
 * The inspector follows the selection and what it shows about it, not every edit of the sheet. The
 * handlers it gets must stay the same between draws of the screen, or the memo here would be for nothing.
 */
const InspectorPane = memo(function InspectorPane({ store, ...props }: InspectorPaneProps) {
  const { schema, selection, entry } = useInspectorView(store);
  const blocked = useSyncExternalStore(store.subscribe, () => blockedOf(store.getState()));
  return (
    <Inspector
      schema={schema}
      selection={selection}
      entry={entry}
      contractsBlocked={blocked}
      {...props}
    />
  );
});

const ANNOUNCEMENT_MS = 6000;

interface SchemaBranchProps extends SessionViewProps, ColumnRefs {
  /** False while the branch is only kept for one more task under the contracts view: its keys are not its own then. */
  active: boolean;
  initialViewport: Viewport | undefined;
  returns: number;
  onEnterContracts(selection: ContractSelection, viewport: Viewport): void;
  reversal: ReversalGate;
}

function SchemaBranch({
  model,
  session,
  autosave,
  onToggleAutosave,
  active,
  initialViewport,
  returns,
  onEnterContracts,
  reversal,
  columnScrollRef,
  columnFocusRef,
}: SchemaBranchProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, report, takeLater, holdOpen } = model;
  // closed to the pointer and the keys: an operation runs and the press that began it is not being carried through
  const busy = model.busy && !model.unlocked;
  const { store, persistence } = session;
  // Only what the screen itself shows: the schema and the selection are read where they are used.
  const sheetName = useEditor((state) => state.schema.name);
  const nodeCount = useEditor((state) => state.schema.nodes.length);
  const edgeCount = useEditor((state) => state.schema.edges.length);
  const canUndo = useEditor((state) => state.canUndo);
  const canRedo = useEditor((state) => state.canRedo);
  const canvas = useCanvasApi();
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const [exportOpen, setExportOpen] = useState(false);
  // from the press, the loading of the window and its failure included (SSD-905)
  useEffect(() => (exportOpen ? holdOpen?.() : undefined), [exportOpen, holdOpen]);
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLDListElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const measureCorner = useClearPlacement(sheetRef, stampRef);

  const schemas = project.manifest.schemas;
  const entryIndex = schemas.findIndex((entry) => entry.id === session.schemaId);
  // The name in the project list is the current one: a rename does not touch the editor's copy.
  const schemaName = schemas[entryIndex]?.name ?? sheetName;

  const commands = useSessionCommands({
    session,
    busy,
    report,
    canvas,
    sheetRef,
    measureCorner,
    reversal,
  });
  const selectAll = useCallback(() => {
    // while the sheet is being switched the store is the old one's: nothing to select there
    if (busy) return;
    const { schema, select } = store.getState();
    select({
      nodes: schema.nodes.map((node) => node.id),
      edges: schema.edges.map((edge) => edge.id),
    });
  }, [store, busy]);

  // FR-85: the schema view undoes any step; one that changed contracts says so
  const stepWithMessage = (step: 'undo' | 'redo') => {
    const state = store.getState();
    const scope = step === 'undo' ? state.undoScope : state.redoScope;
    // no step (the sheet is being switched, a reversal waits for the contracts): nothing to announce
    if (!commands[step]()) return;
    if (scope?.kind !== 'contracts' && scope?.kind !== 'reversal') return;
    // after the step: a reversal reads as the edge now is, "back to A → B" after an undo, "now B → A" after a redo
    const label = edgesLabel(store.getState().schema, scope.edges);
    const key =
      scope.kind === 'reversal'
        ? step === 'undo'
          ? 'contracts.reverseUndone'
          : 'contracts.reverseRedone'
        : step === 'undo'
          ? 'contracts.undone'
          : 'contracts.redone';
    setAnnouncement((previous) => ({
      id: (previous?.id ?? 0) + 1,
      text: t(key, { edge: label }),
    }));
  };
  useEffect(() => {
    if (announcement === null) return;
    const timer = setTimeout(() => setAnnouncement(null), ANNOUNCEMENT_MS);
    return () => clearTimeout(timer);
  }, [announcement]);

  useEditorShortcuts(
    active
      ? {
          undo: () => stepWithMessage('undo'),
          redo: () => stepWithMessage('redo'),
          save: commands.save,
          selectAll,
          zoomIn: canvas.zoomIn,
          zoomOut: canvas.zoomOut,
          zoomReset: canvas.zoomReset,
          zoomFit: canvas.fitView,
        }
      : {},
  );

  // `inert` takes the focus off only at the next frame: a key before it would still reach the node
  useLayoutEffect(() => {
    if (busy && sheetRef.current?.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
  }, [busy]);

  // The handler keeps its identity: the inspector is memoised on it.
  const latest = useRef({ canvas, onEnterContracts, addNode: commands.addNode });
  useEffect(() => {
    latest.current = { canvas, onEnterContracts, addNode: commands.addNode };
  });
  const openContracts = useCallback(
    (selection: ContractSelection) =>
      latest.current.onEnterContracts(selection, latest.current.canvas.getViewport()),
    [],
  );

  // True until the screen of this schema first stands with nothing running: its left column is a new one till then.
  const newColumnRef = useRef(true);
  // the types of the palette chosen while this schema was being created or renamed
  useEffect(() => {
    if (model.busy) return;
    const isNew = newColumnRef.current;
    newColumnRef.current = false;
    const nodes = takeLater?.(session.key);
    const left = columnRef.current;
    const column = left?.firstElementChild;
    if (column && isNew) {
      // only a column built for the schema just created takes over the scroll of the one before it (FR-16)
      if (nodes && column.scrollTop === 0) column.scrollTop = columnScrollRef.current;
      // what was noted is of the column before: it says nothing from here on
      columnScrollRef.current = column.scrollTop;
    }
    if (!nodes) return;
    for (const { type, at } of nodes) latest.current.addNode(type, at);
    // the item the keyboard left the focus on, chosen or not: the next Enter must not leave the project
    const { item, byKey } = columnFocusRef.current;
    if (isNew && item !== null && byKey)
      left
        ?.querySelector<HTMLElement>(`[data-node-type="${item}"]`)
        ?.focus({ preventScroll: true });
  }, [model.busy, takeLater, session.key, columnScrollRef, columnFocusRef]);

  // back from the contracts view: the button that led there takes the focus (FR-119)
  useEffect(() => {
    if (returns === 0) return;
    document.querySelector<HTMLElement>('[data-testid="contracts-entry"]')?.focus();
  }, [returns]);

  return (
    <EditorLayout
      top={
        <TopBar
          projectName={project.manifest.name}
          schemaName={schemaName}
          canUndo={canUndo}
          canRedo={canRedo}
          historyHeld={reversal.pending}
          onUndo={() => stepWithMessage('undo')}
          onRedo={() => stepWithMessage('redo')}
          onSave={commands.save}
          onExport={() => setExportOpen(true)}
          onOpenSettings={openSettings}
          onBack={model.leave}
        />
      }
      left={
        <div
          ref={columnRef}
          className="contents"
          onScrollCapture={(event) => {
            // the column's own scroll only: a long text in the name field scrolls the field, and that comes here too
            const column = event.currentTarget.firstElementChild;
            if (column && event.target === column) columnScrollRef.current = column.scrollTop;
          }}
          onKeyDownCapture={() => {
            columnFocusRef.current.byKey = true;
          }}
          onMouseDownCapture={() => {
            columnFocusRef.current.byKey = false;
          }}
          onFocusCapture={(event) => {
            columnFocusRef.current.item = event.target.getAttribute('data-node-type');
          }}
          // Where the focus goes is taken at the blur: a fast disk opens the new schema before it lands there. An item
          // that goes away with its screen sends no blur (React is silent during a commit) and stays noted.
          onBlurCapture={(event) => {
            columnFocusRef.current.item =
              (event.relatedTarget as Element | null)?.getAttribute('data-node-type') ?? null;
          }}
        >
          <LeftColumn
            schemas={schemas}
            activeId={session.schemaId}
            onSelect={model.select}
            onCreate={model.create}
            onRename={model.rename}
            onDelete={model.remove}
            holdOpen={holdOpen}
            onAdd={(type) => {
              if (!model.addLater?.({ type })) commands.addNode(type);
            }}
          />
        </div>
      }
      alerts={<FrameAlerts model={model} session={session} />}
      center={
        // around the sheet, not on it: an inert sheet gets no drop. "copy" here only while a type would be kept
        // for later; otherwise the sheet answers, or the guard of the window when it is closed (SSD-947)
        <div
          // the title block needs this much not to lie on the red bars (SSD-914)
          className="flex min-h-28 flex-1 flex-col"
          onDragOver={(event) => {
            if (!acceptsNodeDrag(event) || !model.takesLater?.()) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDropCapture={(event) => {
            const type = event.dataTransfer.getData(NODE_TYPE_MIME);
            const at = { x: event.clientX, y: event.clientY };
            if (type === '' || !model.addLater?.({ type, at })) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div ref={sheetRef} inert={busy} className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
              <Canvas
                onCommandRejected={commands.onCommandRejected}
                keepClearOf={stampRef}
                initialViewport={initialViewport}
              />
            </div>
            <TitleBlock
              ref={stampRef}
              projectName={project.manifest.name}
              schemaName={schemaName}
              index={entryIndex + 1}
              total={schemas.length}
              modified={schemas[entryIndex]?.updatedAt ?? project.manifest.updatedAt}
            />
          </div>
        </div>
      }
      right={
        <InspectorPane
          store={store}
          onUpdateNode={commands.updateNode}
          onUpdateEdge={commands.updateEdge}
          onResetBends={commands.resetBends}
          onReverseEdge={commands.reverseEdge}
          reversePending={commands.reversePending}
          onDelete={commands.deleteTarget}
          onSelect={commands.selectTarget}
          onOpenContracts={openContracts}
        />
      }
      rightInert={busy}
      bottom={
        <>
          <StatusBar
            saveState={saveState}
            autosave={autosave}
            onToggleAutosave={onToggleAutosave}
            announcement={announcement?.text}
            nodeCount={nodeCount}
            edgeCount={edgeCount}
            zoomPercent={canvas.zoomPercent}
            canZoomIn={canvas.canZoomIn}
            canZoomOut={canvas.canZoomOut}
            onZoomIn={canvas.zoomIn}
            onZoomOut={canvas.zoomOut}
            onFit={canvas.fitView}
          />
          <ExportHost
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            project={project}
            store={store}
            schemaName={schemaName}
            readContracts={session.contracts.readForExport}
          />
        </>
      }
    />
  );
}
