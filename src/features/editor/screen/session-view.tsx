import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { Canvas, CanvasProvider, useCanvasApi } from '../../../canvas';
import {
  EditorProvider,
  deleteSelection,
  useEditor,
  type EditorCommand,
  type EditorSelection,
  type EditorStore,
} from '../../../editor';
import { useTranslation } from '../../../i18n';
import { newId } from '../../../model';
import type { EdgePatch, ModelError, NodePatch } from '../../../model/ops';
import { getNodeType, isNodeTypeKey } from '../../../model/registry';
import { useAppContext } from '../../app-context';
import { ExportDialog } from '../../export';
import { TitleBlock } from '../../sheet-stamp';
import { Inspector, useInspectorView } from '../inspector';
import { StatusBar, type SaveState } from '../status-bar';
import { TopBar } from '../top-bar';
import { AlertBar } from './alert-bar';
import { newNodePosition } from './add-node';
import { noticeText, saveErrorText } from './errors';
import { LeftColumn } from './left-column';
import { useEditorShortcuts } from './shortcuts';
import type { EditorSession, Session } from './use-editor-session';

const NEVER_CHANGES = () => () => {};

export interface SessionViewProps {
  model: EditorSession;
  session: Session;
  autosave: boolean;
  onToggleAutosave(): void;
}

/** The editor with an open schema. The key makes every opening start from a clean subtree. */
export function SessionView(props: SessionViewProps) {
  return (
    <EditorProvider key={props.session.key} store={props.session.store}>
      <CanvasProvider>
        <SessionContent {...props} />
      </CanvasProvider>
    </EditorProvider>
  );
}

type InspectorPaneProps = Omit<ComponentProps<typeof Inspector>, 'schema' | 'selection'> & {
  store: EditorStore;
};

/**
 * The inspector follows the selection and what it shows about it, not every edit of the sheet. The
 * handlers it gets must stay the same between draws of the screen, or the memo here would be for nothing.
 */
const InspectorPane = memo(function InspectorPane({ store, ...props }: InspectorPaneProps) {
  const { schema, selection } = useInspectorView(store);
  return <Inspector schema={schema} selection={selection} {...props} />;
});

/**
 * The export dialog takes the schema to write out. It is subscribed to the schema only while it is
 * open: a closed dialog is not drawn again for every edit of the sheet.
 */
function ExportHost({
  open,
  store,
  schemaName,
  ...props
}: Omit<ComponentProps<typeof ExportDialog>, 'schema'> & {
  store: EditorStore;
  schemaName: string;
}) {
  const schema = useSyncExternalStore(
    open ? store.subscribe : NEVER_CHANGES,
    () => store.getState().schema,
  );
  const exportSchema = useMemo(() => ({ ...schema, name: schemaName }), [schema, schemaName]);
  return <ExportDialog open={open} schema={exportSchema} {...props} />;
}

function SessionContent({ model, session, autosave, onToggleAutosave }: SessionViewProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, busy, notice, report } = model;
  const { store, persistence } = session;
  // Only what the screen itself shows: the schema and the selection are read where they are used.
  const sheetName = useEditor((state) => state.schema.name);
  const nodeCount = useEditor((state) => state.schema.nodes.length);
  const edgeCount = useEditor((state) => state.schema.edges.length);
  const canUndo = useEditor((state) => state.canUndo);
  const canRedo = useEditor((state) => state.canRedo);
  const dispatch = useEditor((state) => state.dispatch);
  const canvas = useCanvasApi();
  const saveState: SaveState = useSyncExternalStore(
    persistence.subscribe,
    () => persistence.status,
  );
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  const [exportOpen, setExportOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  const schemas = project.manifest.schemas;
  const entryIndex = schemas.findIndex((entry) => entry.id === session.schemaId);
  // The name in the project list is the current one: a rename does not touch the editor's copy.
  const schemaName = schemas[entryIndex]?.name ?? sheetName;

  const run = useCallback(
    (command: EditorCommand): boolean => {
      const result = dispatch(command);
      if (!result.ok) report({ kind: 'rejected', error: result.error });
      return result.ok;
    },
    [dispatch, report],
  );

  const onCommandRejected = useCallback(
    (error: ModelError) => report({ kind: 'rejected', error }),
    [report],
  );

  const save = () => void persistence.save();
  // Same for the keys and the buttons: no history moves while a switch is under way.
  const undo = () => {
    if (!busy) store.getState().undo();
  };
  const redo = () => {
    if (!busy) store.getState().redo();
  };
  useEditorShortcuts({ undo, redo, save }, true);

  const addNode = (type: string) => {
    if (!isNodeTypeKey(type)) return;
    const rect = sheetRef.current?.getBoundingClientRect();
    const center = canvas.screenToSheet({
      x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
      y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
    });
    run({
      type: 'addNode',
      args: {
        id: newId('n'),
        type,
        name: getNodeType(type).label,
        position: newNodePosition(store.getState().schema, center, type),
      },
    });
  };

  const updateNode = useCallback(
    (id: string, patch: NodePatch) => void run({ type: 'updateNode', id, patch }),
    [run],
  );
  const updateEdge = useCallback(
    (id: string, patch: EdgePatch) => void run({ type: 'updateEdge', id, patch }),
    [run],
  );
  const resetBends = useCallback(
    (id: string) => void run({ type: 'setEdgeWaypoints', id, waypoints: [] }),
    [run],
  );
  const deleteTarget = useCallback(
    (target: EditorSelection) => deleteSelection(store.getState().schema, target, run),
    [store, run],
  );
  const selectTarget = useCallback(
    (next: EditorSelection) => store.getState().select(next),
    [store],
  );

  return (
    <div className="flex h-screen flex-col bg-canvas text-body text-text">
      <TopBar
        projectName={project.manifest.name}
        schemaName={schemaName}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onSave={save}
        onExport={() => setExportOpen(true)}
        onOpenSettings={openSettings}
        onBack={model.leave}
      />
      <div className="flex min-h-0 flex-1">
        <LeftColumn
          schemas={schemas}
          activeId={session.schemaId}
          onSelect={model.select}
          onCreate={model.create}
          onRename={model.rename}
          onDelete={model.remove}
          onAdd={addNode}
        />
        <main className="flex min-w-0 shrink basis-140 grow-999 flex-col">
          {notice ? (
            <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
          ) : null}
          {saveState === 'error' ? <AlertBar message={saveErrorText(t, saveError)} /> : null}
          <div ref={sheetRef} inert={busy} className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
              <Canvas onCommandRejected={onCommandRejected} />
            </div>
            <TitleBlock
              projectName={project.manifest.name}
              schemaName={schemaName}
              index={entryIndex + 1}
              total={schemas.length}
              modified={schemas[entryIndex]?.updatedAt ?? project.manifest.updatedAt}
            />
          </div>
        </main>
        <div inert={busy} className="flex min-w-75 flex-1 overflow-y-auto">
          <InspectorPane
            store={store}
            onUpdateNode={updateNode}
            onUpdateEdge={updateEdge}
            onResetBends={resetBends}
            onDelete={deleteTarget}
            onSelect={selectTarget}
          />
        </div>
      </div>
      <StatusBar
        saveState={saveState}
        autosave={autosave}
        onToggleAutosave={onToggleAutosave}
        nodeCount={nodeCount}
        edgeCount={edgeCount}
        zoomPercent={canvas.zoomPercent}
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
      />
    </div>
  );
}
