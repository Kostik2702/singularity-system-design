import { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { SheetTopBarProps } from '@/common/types/features/editor/screen/session-view';
import { TopBar } from '@/features/editor/top-bar';

export function SheetTopBar(props: SheetTopBarProps) {
  const { isActive, model, facts, isHistoryHeld } = props;
  const { onStep, onSave, onExportOpen, onOpenSettings } = props;

  if (!isActive) {
    return null;
  }

  return (
    <TopBar
      projectName={model.project.manifest.name}
      schemaName={facts.schemaName}
      canUndo={facts.canUndo}
      canRedo={facts.canRedo}
      isHistoryHeld={isHistoryHeld}
      onUndo={() => onStep(HISTORY_STEP.undo)}
      onRedo={() => onStep(HISTORY_STEP.redo)}
      onSave={onSave}
      onExport={() => onExportOpen(true)}
      onOpenSettings={onOpenSettings}
      onBack={model.leave}
    />
  );
}
