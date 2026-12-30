import { Suspense } from 'react';
import { DOC_PART } from '@/common/constants/model/doc-part';
import type { ContractsPaneProps } from '@/common/types/features/editor/screen/session-view';
import { ViewBoundary } from '@/features/editor/screen/view-boundary';
import { ContractsBranch } from './lazy-contracts-branch';

export function ContractsPane(props: ContractsPaneProps) {
  const { view, onFailed, onSelectionChange, onExit, reversal, ...host } = props;

  if (view.kind !== DOC_PART.contracts) {
    return null;
  }

  return (
    <ViewBoundary onError={onFailed}>
      <Suspense fallback={null}>
        <ContractsBranch
          {...host}
          selection={view.selection}
          onSelectionChange={onSelectionChange}
          onExit={onExit}
          isReversalHeld={reversal.isHeld}
          isReversalPending={reversal.isPending}
        />
      </Suspense>
    </ViewBoundary>
  );
}
