import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ContractsFrameParts } from '../../../common/types/features/contracts/contracts-screen';
import type {
  ContractsBranchProps,
  ContractsBranchFrameProps,
} from '../../../common/types/features/editor/contracts-branch';
import type { ContractSelection } from '../../../common/types/model/contracts/selection';
import { scopeIn, useEditor } from '../../../editor';
import { CONTRACTS_NS, useTranslation } from '../../../i18n';
import { chainMessages, contractCount, queueEndOf, selectionEdges } from '../../../model/contracts';
import { useAppContext } from '../../app-context';
import { StatusBar } from '../status-bar';
import { TopBar } from '../top-bar';
import { EditorLayout } from './editor-layout';
import { edgesLabel } from './edges-label';
import { ExportHost } from './export-host';
import { FrameAlerts } from './frame-alerts';
import { useEditorShortcuts } from './shortcuts';
import type { Announcement } from '../../../common/types/features/contracts/announcer';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { CONTRACT_ENTRY_KIND } from '../../../common/constants/model/contract-entry-kind';
import { DRAFT_FLUSH_REQUEST } from '../../../common/constants/features/draft-flush-request';
import type { ValueOf } from '../../../common/types/shared/value-of';
import { HISTORY_STEP } from '../../../common/constants/editor/history-step';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';

// The one place where the editor takes the contracts feature: by `import()` only (FR-125, NFR-07).
const ContractsScreen = lazy(() =>
  import('../../contracts').then((module) => ({ default: module.ContractsScreen })),
);

/** The number the status bar shows: the contracts of the selection, the messages of a queue or of a chain; null while there is nothing to count. */
function useSummary(selection: ContractSelection, ready: boolean) {
  const { t } = useTranslation(CONTRACTS_NS, { useSuspense: false });
  const schema = useEditor((state) => state.schema);
  const phase = useEditor((state) => state.contracts);

  return useMemo(() => {
    if (phase.kind !== CONTRACTS_PHASE.ready) {
      return null;
    }

    let count: number;
    let messages: boolean;

    if (selection.kind === CONTRACT_ENTRY_KIND.chain) {
      count = chainMessages(schema, phase.doc, selection).items.length;
      messages = true;
    } else {
      const edge = schema.edges.find((e) => e.id === selection.edgeId);

      count = edge === undefined ? 0 : contractCount(edge);
      messages = edge !== undefined && queueEndOf(schema, edge) !== null;
    }

    if (count === 0 || !ready) {
      return null;
    }

    return t(messages ? 'messageCount' : 'count', { count });
  }, [schema, phase, selection, ready, t]);
}

/**
 * The contracts view inside the frame of the editor: the path, the bars, the status line without zoom and
 * the export. The sheet is not here: this branch has no canvas and no provider of it (FR-123).
 */
export function ContractsBranch(props: ContractsBranchProps) {
  const { model, session, selection, onSelectionChange, onExit } = props;
  const { store, contracts } = session;
  const { unsavedWork } = model;

  // The window is going away while a name or channel of a queue message is half typed (FR-98): the guard of the
  // window puts the draft into the document first. The feature is taken by `import()` like above (it is in the
  // cache by now), and the hook lives as long as the view does.
  useEffect(() => {
    let mounted = true;
    let release: (() => void) | null = null;

    // A chunk that failed to load leaves no flusher: there is no draft in a feature that never started.
    void import('../../contracts')
      .then((module) => {
        release = () => module.flushContractDrafts(DRAFT_FLUSH_REQUEST.release);

        if (mounted) {
          unsavedWork.setDraftFlusher((request) => module.flushContractDrafts(request));
        }
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
      // a hold that the unmounted view can no longer be released from would stay on for the next one
      release?.();
      unsavedWork.setDraftFlusher(null);
    };
  }, [unsavedWork]);
  const schemas = model.project.manifest.schemas;
  const schemaNameOf = useCallback(
    (id: string) => schemas.find((entry) => entry.id === id)?.name,
    [schemas],
  );
  // FR-5: undo and redo of this view are told to the reader by the screen, which owns the status line
  const { t: tStep } = useTranslation();
  const [step, setStep] = useState<Pick<Announcement, 'id' | 'text'> | null>(null);
  const onStep = useCallback(
    (kind: ValueOf<typeof HISTORY_STEP>, edgeIds: readonly string[]) => {
      const edge = edgesLabel(store.getState().schema, edgeIds);
      const text = tStep(kind === HISTORY_STEP.undo ? 'contracts.undone' : 'contracts.redone', {
        edge,
      });

      setStep((previous) => ({ id: (previous?.id ?? 0) + 1, text }));
    },
    [store, tStep],
  );
  const renderFrame = (parts: ContractsFrameParts): ReactNode => (
    <ContractsFrame {...props} parts={parts} onStep={onStep} />
  );

  return (
    <Suspense
      fallback={
        <ContractsFrame
          {...props}
          onStep={onStep}
          parts={{
            trail: [],
            level: CONTRACTS_LEVEL.list,
            // the same empty busy region as the screen gives before its namespace is loaded; the feature cannot be imported here statically
            content: (
              <div
                data-testid="contracts-pending"
                aria-busy="true"
                className="min-h-0 flex-1 bg-canvas"
              />
            ),
          }}
        />
      }
    >
      <ContractsScreen
        store={store}
        selection={selection}
        onSelectionChange={onSelectionChange}
        onExit={onExit}
        onRetry={() => void contracts.retry()}
        onStartOver={contracts.startOver}
        schemaNameOf={schemaNameOf}
        // one condition for the buttons of the top bar and "Undo" of an announcement
        historyHeld={() => model.busy || (props.reversalHeld?.() ?? false)}
        step={step}
        onStep={onStep}
        renderFrame={renderFrame}
      />
    </Suspense>
  );
}

function ContractsFrame({
  model,
  session,
  autosave,
  onToggleAutosave,
  selection,
  parts,
  reversalHeld,
  reversalPending,
  exportOpen = false,
  onExportOpen,
  onStep,
}: ContractsBranchFrameProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, busy } = model;
  const { store, persistence } = session;
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const edges = selectionEdges(selection);
  // FR-84: a step counts here only when it changes the contracts of the selection
  const undoHere = useEditor((state) => state.canUndo && scopeIn(state.undoScope, edges));
  const redoHere = useEditor((state) => state.canRedo && scopeIn(state.redoScope, edges));
  const undoElsewhere = useEditor((state) => state.canUndo && !scopeIn(state.undoScope, edges));
  const redoElsewhere = useEditor((state) => state.canRedo && !scopeIn(state.redoScope, edges));
  const schemaName = useEditor((state) => state.schema.name);
  const entry = project.manifest.schemas.find((e) => e.id === session.schemaId);
  const name = entry?.name ?? schemaName;
  const summary = useSummary(selection, parts.trail.length > 0);

  const take = (kind: ValueOf<typeof HISTORY_STEP>) => {
    const state = store.getState();

    if (busy || reversalHeld?.()) {
      return;
    }

    const scope = kind === HISTORY_STEP.undo ? state.undoScope : state.redoScope;
    const can = kind === HISTORY_STEP.undo ? state.canUndo : state.canRedo;

    // `edges` in the scope is for the compiler: `scopeIn` is true only for a step of the contracts
    if (!can || scope === null || !scopeIn(scope, edges) || !('edges' in scope)) {
      return;
    }

    state[kind]();
    onStep(kind, scope.edges);
  };

  const undo = () => take(HISTORY_STEP.undo);
  const redo = () => take(HISTORY_STEP.redo);
  const save = () => void persistence.save();

  // the sheet's keys (zoom, select all) are not here: they are left to the system
  useEditorShortcuts({ undo, redo, save });

  return (
    <EditorLayout
      top={
        <TopBar
          projectName={project.manifest.name}
          schemaName={name}
          trail={parts.trail}
          canUndo={undoHere}
          canRedo={redoHere}
          undoHint={undoElsewhere ? t('contracts.undoElsewhere') : undefined}
          redoHint={redoElsewhere ? t('contracts.undoElsewhere') : undefined}
          historyHeld={reversalPending}
          onUndo={undo}
          onRedo={redo}
          onSave={save}
          onExport={() => onExportOpen?.(true)}
          onOpenSettings={openSettings}
          onBack={model.leave}
        />
      }
      alerts={<FrameAlerts model={model} session={session} />}
      center={
        <div inert={busy} className="flex min-h-28 flex-1 flex-col">
          {parts.content}
        </div>
      }
      bottom={
        <>
          <StatusBar
            saveState={saveState}
            autosave={autosave}
            onToggleAutosave={onToggleAutosave}
            summary={summary}
            escHint={t(
              parts.level === CONTRACTS_LEVEL.detail
                ? 'contracts.escHint.detail'
                : 'contracts.escHint.list',
            )}
            announcement={parts.status}
          />
          <ExportHost
            open={exportOpen}
            onClose={() => onExportOpen?.(false)}
            project={project}
            store={store}
            schemaName={name}
            readContracts={session.contracts.readForExport}
          />
        </>
      }
    />
  );
}
