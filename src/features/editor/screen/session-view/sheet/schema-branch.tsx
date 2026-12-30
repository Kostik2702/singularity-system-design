import { useRef } from 'react';
import { useCanvasApi, useClearPlacement } from '@/canvas';
import type { SchemaBranchProps } from '@/common/types/features/editor/screen/session-view';
import { useTranslation } from '@/i18n';
import { useAppContext } from '@/features/app-context';
import { EditorLayout } from '@/features/editor/screen/editor-layout';
import { FrameAlerts } from '@/features/editor/screen/frame-alerts';
import { useSessionCommands } from '@/features/editor/screen/use-session-commands';
import { InspectorPane } from './inspector-pane';
import { SheetBottom } from './sheet-bottom';
import { SheetCenter } from './sheet-center';
import { SheetTopBar } from './sheet-top-bar';
import { useBlurWhenBusy } from './use-blur-when-busy';
import { useHistoryAnnouncement } from './use-history-announcement';
import { useReturnFocus } from './use-return-focus';
import { useSheetFacts } from './use-sheet-facts';
import { useSheetLinks } from './use-sheet-links';
import { useSheetShortcuts } from './use-sheet-shortcuts';

export function SchemaBranch(props: SchemaBranchProps) {
  const { model, session, isActive, returns, reversal, onExportOpen } = props;
  const { t } = useTranslation();
  const { openSettings } = useAppContext();
  const { project, report, takeLater } = model;
  // Closed to pointer and keys while an operation runs, unless the press that began it is still
  // being carried through
  const isBusy = model.isBusy && !model.isUnlocked;
  const { store } = session;
  const facts = useSheetFacts(session, project);
  const canvas = useCanvasApi();
  const sheetRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLDListElement>(null);
  const measureCorner = useClearPlacement(sheetRef, stampRef);

  const commands = useSessionCommands({
    session,
    isBusy,
    report,
    canvas,
    sheetRef,
    measureCorner,
    reversal,
  });
  const { announcement, stepWithMessage } = useHistoryAnnouncement({ store, commands, t });

  useSheetShortcuts({
    isActive,
    isBusy,
    store,
    canvas,
    onStep: stepWithMessage,
    onSave: commands.save,
  });

  useBlurWhenBusy(sheetRef, isBusy);

  const openContracts = useSheetLinks({
    canvas,
    onEnterContracts: props.onEnterContracts,
    addNode: commands.addNode,
    addRef: props.addRef,
    isModelBusy: model.isBusy,
    takeLater,
    sessionKey: session.key,
  });

  useReturnFocus(returns);

  return (
    <EditorLayout
      // The top and the bottom go past the hidden wrapper of a sheet held under the contracts view:
      // not drawn then
      top={
        <SheetTopBar
          isActive={isActive}
          model={model}
          facts={facts}
          isHistoryHeld={reversal.isPending}
          onStep={stepWithMessage}
          onSave={commands.save}
          onExportOpen={onExportOpen}
          onOpenSettings={openSettings}
        />
      }
      alerts={<FrameAlerts model={model} session={session} />}
      center={
        <SheetCenter
          model={model}
          sheetRef={sheetRef}
          stampRef={stampRef}
          isBusy={isBusy}
          onCommandRejected={commands.onCommandRejected}
          initialViewport={props.initialViewport}
          facts={facts}
        />
      }
      right={
        <InspectorPane
          store={store}
          onUpdateNode={commands.updateNode}
          onUpdateEdge={commands.updateEdge}
          onResetBends={commands.resetBends}
          onReverseEdge={commands.reverseEdge}
          isReversePending={commands.isReversePending}
          onDelete={commands.deleteTarget}
          onSelect={commands.selectTarget}
          onOpenContracts={openContracts}
        />
      }
      isRightInert={isBusy}
      bottom={
        <SheetBottom
          isActive={isActive}
          model={model}
          session={session}
          isAutosaveOn={props.isAutosaveOn}
          onToggleAutosave={props.onToggleAutosave}
          facts={facts}
          announcement={announcement?.text}
          canvas={canvas}
          isExportOpen={props.isExportOpen}
          onExportOpen={onExportOpen}
        />
      }
    />
  );
}
