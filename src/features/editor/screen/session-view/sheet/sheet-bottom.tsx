import type { SheetBottomProps } from '@/common/types/features/editor/screen/session-view';
import { StatusBar } from '@/features/editor/status-bar';
import { ExportHost } from '@/features/editor/screen/export-host';

export function SheetBottom(props: SheetBottomProps) {
  const { isActive, model, session, isAutosaveOn, onToggleAutosave } = props;
  const { facts, announcement, canvas, isExportOpen, onExportOpen } = props;
  const { saveState, nodeCount, edgeCount, schemaName } = facts;

  if (!isActive) {
    return null;
  }

  return (
    <>
      <StatusBar
        saveState={saveState}
        isAutosaveOn={isAutosaveOn}
        onToggleAutosave={onToggleAutosave}
        announcement={announcement}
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
        // While another schema is on its way the window waits for it
        open={isExportOpen && !model.isSwitching}
        onClose={() => onExportOpen(false)}
        project={model.project}
        store={session.store}
        schemaName={schemaName}
        readContracts={session.contracts.readForExport}
      />
    </>
  );
}
