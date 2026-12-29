import { Suspense, useCallback, type ReactNode } from 'react';
import { CONTRACTS_LEVEL } from '../../../../common/constants/features/contracts-level';
import type { ContractsFrameParts } from '../../../../common/types/features/contracts/contracts-screen';
import type { ContractsBranchProps } from '../../../../common/types/features/editor/contracts-branch';
import { ContractsFrame } from './contracts-frame';
import { ContractsScreen } from './lazy-screen';
import { useDraftFlusher } from './use-draft-flusher';
import { useStepAnnouncement } from './use-step-announcement';

/** The frame while the screen of the contracts is not there yet. */
function pendingParts(): ContractsFrameParts {
  return {
    trail: [],
    level: CONTRACTS_LEVEL.list,
    // the same empty busy region as the screen gives before its namespace is loaded; the feature cannot be imported here statically
    content: (
      <div data-testid="contracts-pending" aria-busy="true" className="min-h-0 flex-1 bg-canvas" />
    ),
  };
}

/**
 * The contracts view inside the frame of the editor: the path, the bars, the status line without zoom and
 * the export. The sheet is not here: this branch has no canvas and no provider of it (FR-123).
 */
export function ContractsBranch(props: ContractsBranchProps) {
  const { model, session, selection, onSelectionChange, onExit } = props;
  const { store, contracts } = session;

  useDraftFlusher(model.unsavedWork);

  const schemas = model.project.manifest.schemas;
  const schemaNameOf = useCallback(
    (id: string) => schemas.find((entry) => entry.id === id)?.name,
    [schemas],
  );
  const { step, onStep } = useStepAnnouncement(store);
  const renderFrame = (parts: ContractsFrameParts): ReactNode => (
    <ContractsFrame {...props} parts={parts} onStep={onStep} />
  );

  // one condition for the buttons of the top bar and "Undo" of an announcement
  function isHistoryHeld() {
    return model.busy || (props.reversalHeld?.() ?? false);
  }

  function retry() {
    void contracts.retry();
  }

  return (
    <Suspense fallback={<ContractsFrame {...props} onStep={onStep} parts={pendingParts()} />}>
      <ContractsScreen
        store={store}
        selection={selection}
        onSelectionChange={onSelectionChange}
        onExit={onExit}
        onRetry={retry}
        onStartOver={contracts.startOver}
        schemaNameOf={schemaNameOf}
        historyHeld={isHistoryHeld}
        step={step}
        onStep={onStep}
        renderFrame={renderFrame}
      />
    </Suspense>
  );
}
