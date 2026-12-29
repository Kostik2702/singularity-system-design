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
  type ReactNode,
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
import { EditorFrame, EditorLayout } from './editor-layout';
import { ExportHost } from './export-host';
import { FrameAlerts } from './frame-alerts';
import { LeftColumn } from './left-column';
import { somethingBegun } from './project-session';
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

/** What stands above the key of the session, for the subtree below it. */
interface Kept {
  /** How the palette of the column adds a type to the open sheet. */
  addRef: RefObject<((type: string) => void) | null>;
  exportOpen: boolean;
  onExportOpen(open: boolean): void;
  /** The session `key` shows its contracts (no left column there); null: back on the sheet. */
  onContracts(key: number | null): void;
}

/**
 * The editor. The key makes every opening start from a clean subtree; the left column and the wish to export stand
 * above it, so what is begun there outlives a change of the schema (SSD-924). `children`: shown with no schema open.
 */
export function SessionView({
  session,
  children,
  ...props
}: Omit<SessionViewProps, 'session'> & { session: Session | null; children?: ReactNode }) {
  const { model } = props;
  const { holdOpen } = model;
  const addRef = useRef<((type: string) => void) | null>(null);
  const [contractsOf, onContracts] = useState<number | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const onExportOpen = useCallback((open: boolean) => {
    // "Export" begins something: a way out of the project chosen before it is off (SSD-949)
    if (open) {
      somethingBegun();
    }

    setExportOpen(open);
  }, []);
  // "Export" was pressed while another schema was on its way: it is of that one, and of none that did not come
  const [exportWaits, setExportWaits] = useState(false);

  if (model.switching) {
    if (exportOpen && !exportWaits) {
      setExportWaits(true);
    }
  } else if (exportWaits) {
    setExportWaits(false);

    if (model.missed) {
      onExportOpen(false);
    }
  }

  if (exportOpen && session === null) {
    onExportOpen(false);
  }

  // from the press, the loading of the window and its failure included (SSD-905)
  useEffect(() => (exportOpen ? holdOpen?.() : undefined), [exportOpen, holdOpen]);
  // Where the focus was going inside the column when the schema changed: a fast disk opens the new one between the blur
  // of a field and the focus of what comes next, and the project button of the new top bar takes it on the way (SSD-878).
  const headingRef = useRef<HTMLElement | null>(null);
  const key = session?.key;

  useEffect(() => {
    if (headingRef.current?.isConnected) {
      headingRef.current.focus({ preventScroll: true });
    }

    headingRef.current = null;
  }, [key]);

  return (
    <EditorFrame
      left={
        session !== null && contractsOf === session.key ? null : (
          <div
            className="contents"
            onBlurCapture={(event) => {
              const to = event.relatedTarget;

              headingRef.current =
                to instanceof HTMLElement && event.currentTarget.contains(to) ? to : null;
            }}
            onFocusCapture={() => {
              headingRef.current = null;
            }}
          >
            <LeftColumn
              schemas={model.project.manifest.schemas}
              activeId={session?.schemaId ?? null}
              onSelect={model.select}
              onCreate={model.create}
              onRename={model.rename}
              onDelete={model.remove}
              holdFirst={session === null ? model.holdFirst : undefined}
              holdOpen={holdOpen}
              onAdd={
                session === null
                  ? undefined
                  : (type) => {
                      if (!model.addLater?.({ type })) {
                        addRef.current?.(type);
                      }
                    }
              }
            />
          </div>
        )
      }
    >
      {session === null ? (
        children
      ) : (
        <EditorProvider key={session.key} store={session.store}>
          <ViewSwitch
            {...props}
            session={session}
            addRef={addRef}
            exportOpen={exportOpen}
            onExportOpen={onExportOpen}
            onContracts={onContracts}
          />
        </EditorProvider>
      )}
    </EditorFrame>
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
function ViewSwitch(props: SessionViewProps & Kept) {
  const { model, session, onContracts } = props;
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
    if (!state.holdSheet) {
      return;
    }

    return afterPaint(() => setState((s) => ({ ...s, holdSheet: false })));
  }, [state.holdSheet]);

  const exit = useCallback(() => {
    const was = current.current;

    if (was.kind !== 'contracts') {
      return;
    }

    current.current = { kind: 'schema' };
    // the document is let go before the sheet takes its memory back (3.4); the selection is the one the view had
    session.contracts.leave();
    session.store.getState().select({ nodes: [], edges: [...selectionEdges(was.selection)] });
    setState((s) => ({ ...s, view: { kind: 'schema' }, holdSheet: false, returns: s.returns + 1 }));
    onContracts(null);
  }, [session, onContracts]);

  const enter = useCallback(
    (selection: ContractSelection, viewport: Viewport) => {
      if (entering.current || current.current.kind === 'contracts') {
        return;
      }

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
        onContracts(session.key);
      };

      if (viewCodeLoaded) {
        show();
      } else {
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
      }
    },
    [session, model, onContracts],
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
const blockedOf = (state: EditorState): EntryBlocked => {
  if (state.contracts.kind !== 'blocked') {
    return null;
  }

  return state.contracts.block.code === 'newer_version' ? 'warning' : 'danger';
};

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

/** What a step that changed contracts says: by what it changed, then by which way it went. */
const ANNOUNCEMENT_KEYS = {
  reversal: { undo: 'contracts.reverseUndone', redo: 'contracts.reverseRedone' },
  contracts: { undo: 'contracts.undone', redo: 'contracts.redone' },
} as const;

interface SchemaBranchProps extends SessionViewProps, Kept {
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
  addRef,
  exportOpen,
  onExportOpen,
}: SchemaBranchProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, report, takeLater } = model;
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
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLDListElement>(null);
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
    if (busy) {
      return;
    }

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
    if (!commands[step]()) {
      return;
    }

    if (scope?.kind !== 'contracts' && scope?.kind !== 'reversal') {
      return;
    }

    // after the step: a reversal reads as the edge now is, "back to A → B" after an undo, "now B → A" after a redo
    const label = edgesLabel(store.getState().schema, scope.edges);
    const key = ANNOUNCEMENT_KEYS[scope.kind][step];

    setAnnouncement((previous) => ({
      id: (previous?.id ?? 0) + 1,
      text: t(key, { edge: label }),
    }));
  };

  useEffect(() => {
    if (announcement === null) {
      return;
    }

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
    if (busy && sheetRef.current?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
  }, [busy]);

  // The handler keeps its identity: the inspector is memoised on it.
  const latest = useRef({ canvas, onEnterContracts, addNode: commands.addNode });

  useEffect(() => {
    latest.current = { canvas, onEnterContracts, addNode: commands.addNode };
  });
  // the palette stands above the key: it adds to the sheet that is open at the moment of the press
  useLayoutEffect(() => {
    addRef.current = commands.addNode;

    return () => {
      addRef.current = null;
    };
  });
  const openContracts = useCallback(
    (selection: ContractSelection) =>
      latest.current.onEnterContracts(selection, latest.current.canvas.getViewport()),
    [],
  );

  // the types of the palette chosen while this schema was being created or renamed
  useEffect(() => {
    if (model.busy) {
      return;
    }

    for (const { type, at } of takeLater?.(session.key) ?? []) {
      latest.current.addNode(type, at);
    }
  }, [model.busy, takeLater, session.key]);

  // back from the contracts view: the button that led there takes the focus (FR-119)
  useEffect(() => {
    if (returns === 0) {
      return;
    }

    document.querySelector<HTMLElement>('[data-testid="contracts-entry"]')?.focus();
  }, [returns]);

  return (
    <EditorLayout
      // the top and the bottom go past the hidden wrapper of a sheet held under the contracts view: not drawn then
      top={
        !active ? null : (
          <TopBar
            projectName={project.manifest.name}
            schemaName={schemaName}
            canUndo={canUndo}
            canRedo={canRedo}
            historyHeld={reversal.pending}
            onUndo={() => stepWithMessage('undo')}
            onRedo={() => stepWithMessage('redo')}
            onSave={commands.save}
            onExport={() => onExportOpen(true)}
            onOpenSettings={openSettings}
            onBack={model.leave}
          />
        )
      }
      alerts={<FrameAlerts model={model} session={session} />}
      center={
        // around the sheet, not on it: an inert sheet gets no drop. "copy" here only while a type would be kept
        // for later; otherwise the sheet answers, or the guard of the window when it is closed (SSD-947)
        <div
          // the title block needs this much not to lie on the red bars (SSD-914)
          className="flex min-h-28 flex-1 flex-col"
          onDragOver={(event) => {
            if (!acceptsNodeDrag(event) || !model.takesLater?.()) {
              return;
            }

            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDropCapture={(event) => {
            const type = event.dataTransfer.getData(NODE_TYPE_MIME);
            const at = { x: event.clientX, y: event.clientY };

            if (type === '' || !model.addLater?.({ type, at })) {
              return;
            }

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
        !active ? null : (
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
              // while another schema is on its way the window waits for it
              open={exportOpen && !model.switching}
              onClose={() => onExportOpen(false)}
              project={project}
              store={store}
              schemaName={schemaName}
              readContracts={session.contracts.readForExport}
            />
          </>
        )
      }
    />
  );
}
