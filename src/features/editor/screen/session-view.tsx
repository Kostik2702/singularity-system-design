import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { Canvas, CanvasProvider, useCanvasApi, useClearPlacement } from '../../../canvas';
import { EditorProvider, useEditor, type EditorStore } from '../../../editor';
import { useTranslation } from '../../../i18n';
import { useAppContext } from '../../app-context';
import { ExportDialog } from '../../export';
import { TitleBlock } from '../../sheet-stamp';
import { Inspector, useInspectorView } from '../inspector';
import { StatusBar } from '../status-bar';
import { TopBar } from '../top-bar';
import { AlertBar } from './alert-bar';
import { EditorLayout } from './editor-layout';
import { noticeText, saveErrorText } from './errors';
import { LeftColumn } from './left-column';
import { useEditorShortcuts } from './shortcuts';
import type { EditorSession, Session } from './use-editor-session';
import { useSessionCommands } from './use-session-commands';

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
  const canvas = useCanvasApi();
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  const [exportOpen, setExportOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLDListElement>(null);
  const cornerAt = useClearPlacement(sheetRef, stampRef);

  const schemas = project.manifest.schemas;
  const entryIndex = schemas.findIndex((entry) => entry.id === session.schemaId);
  // The name in the project list is the current one: a rename does not touch the editor's copy.
  const schemaName = schemas[entryIndex]?.name ?? sheetName;

  const commands = useSessionCommands({ session, busy, report, canvas, sheetRef, cornerAt });
  const selectAll = useCallback(() => {
    // while the sheet is being switched the store is the old one's: nothing to select there
    if (busy) return;
    const { schema, select } = store.getState();
    select({
      nodes: schema.nodes.map((node) => node.id),
      edges: schema.edges.map((edge) => edge.id),
    });
  }, [store, busy]);
  useEditorShortcuts({
    undo: commands.undo,
    redo: commands.redo,
    save: commands.save,
    selectAll,
    zoomIn: canvas.zoomIn,
    zoomOut: canvas.zoomOut,
    zoomReset: canvas.zoomReset,
    zoomFit: canvas.fitView,
  });

  return (
    <EditorLayout
      top={
        <TopBar
          projectName={project.manifest.name}
          schemaName={schemaName}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={commands.undo}
          onRedo={commands.redo}
          onSave={commands.save}
          onExport={() => setExportOpen(true)}
          onOpenSettings={openSettings}
          onBack={model.leave}
        />
      }
      left={
        <LeftColumn
          schemas={schemas}
          activeId={session.schemaId}
          onSelect={model.select}
          onCreate={model.create}
          onRename={model.rename}
          onDelete={model.remove}
          onAdd={commands.addNode}
        />
      }
      alerts={
        <>
          {notice ? (
            <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
          ) : null}
          {saveState === 'error' ? <AlertBar message={saveErrorText(t, saveError)} /> : null}
        </>
      }
      center={
        <div ref={sheetRef} inert={busy} className="relative min-h-0 flex-1">
          <div className="absolute inset-0">
            <Canvas onCommandRejected={commands.onCommandRejected} keepClearOf={stampRef} />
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
      }
      right={
        <InspectorPane
          store={store}
          onUpdateNode={commands.updateNode}
          onUpdateEdge={commands.updateEdge}
          onResetBends={commands.resetBends}
          onDelete={commands.deleteTarget}
          onSelect={commands.selectTarget}
        />
      }
      rightInert={busy}
      bottom={
        <>
          <StatusBar
            saveState={saveState}
            autosave={autosave}
            onToggleAutosave={onToggleAutosave}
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
          />
        </>
      }
    />
  );
}
