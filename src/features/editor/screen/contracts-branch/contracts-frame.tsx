import { useSyncExternalStore } from 'react';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import type { ContractsBranchFrameProps } from '@/common/types/features/editor/screen/contracts-branch';
import { useEditor } from '@/editor';
import { useTranslation } from '@/i18n';
import { selectionEdges } from '@/model/contracts';
import { useAppContext } from '@/features/app-context';
import { StatusBar } from '@/features/editor/status-bar';
import { TopBar } from '@/features/editor/top-bar';
import { EditorLayout } from '@/features/editor/screen/editor-layout';
import { ExportHost } from '@/features/editor/screen/export-host';
import { FrameAlerts } from '@/features/editor/screen/frame-alerts';
import { useEditorShortcuts } from '@/features/editor/screen/shortcuts';
import { useContractsHistory } from './use-contracts-history';
import { useSummary } from './use-summary';

export function ContractsFrame({
  model,
  session,
  isAutosaveOn,
  onToggleAutosave,
  selection,
  parts,
  isReversalHeld,
  isReversalPending,
  isExportOpen = false,
  onExportOpen,
  onStep,
}: ContractsBranchFrameProps) {
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, isBusy } = model;
  const { store, persistence } = session;
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const edges = selectionEdges(selection);
  const history = useContractsHistory({ store, edges, isBusy, isReversalHeld, onStep });
  const schemaName = useEditor((state) => state.schema.name);
  const entry = project.manifest.schemas.find((candidate) => candidate.id === session.schemaId);
  const name = entry?.name ?? schemaName;
  const summary = useSummary(selection, parts.trail.length > 0);
  const { undo, redo } = history;

  function save() {
    void persistence.save();
  }

  // The sheet's keys (zoom, select all) are not here: they are left to the system
  useEditorShortcuts({ undo, redo, save });

  return (
    <EditorLayout
      top={
        <TopBar
          projectName={project.manifest.name}
          schemaName={name}
          trail={parts.trail}
          canUndo={history.canUndoHere}
          canRedo={history.canRedoHere}
          undoHint={history.canUndoElsewhere ? t('contracts.undoElsewhere') : undefined}
          redoHint={history.canRedoElsewhere ? t('contracts.undoElsewhere') : undefined}
          isHistoryHeld={isReversalPending}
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
        <div inert={isBusy} className="flex min-h-28 flex-1 flex-col">
          {parts.content}
        </div>
      }
      bottom={
        <>
          <StatusBar
            saveState={saveState}
            isAutosaveOn={isAutosaveOn}
            onToggleAutosave={onToggleAutosave}
            summary={summary}
            escapeHint={t(
              parts.level === CONTRACTS_LEVEL.detail
                ? 'contracts.escHint.detail'
                : 'contracts.escHint.list',
            )}
            announcement={parts.status}
          />
          <ExportHost
            open={isExportOpen}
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
