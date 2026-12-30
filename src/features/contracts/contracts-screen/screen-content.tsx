import type { ReactNode } from 'react';
import type {
  ContractsContentInput,
  ContractsScreenContext,
} from '@/common/types/features/contracts/contracts-screen';
import type { ContractsPhaseKind } from '@/common/types/features/contracts/slice';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import { CONTRACT_LIST_KIND } from '@/common/constants/features/contracts/contract-list-kind';
import { PickDialog } from '@/features/contracts/pick-dialog';
import { SidesHeader } from '@/features/contracts/sides-header';
import { ActionRow } from './action-row';
import { editBarOf } from './edit-bar';
import { goBack, openIndexOf, stepBy } from './navigation';
import { addMessage } from './row-actions';

function isReading(phase: ContractsPhaseKind): boolean {
  return phase === CONTRACTS_PHASE.loading || phase === CONTRACTS_PHASE.unloaded;
}

function actionRowOf(screen: ContractsScreenContext): ReactNode {
  const { t, slice, view } = screen;
  const { row, level, total } = view;

  return (
    <ActionRow
      level={level}
      t={t}
      readOnly={slice.selection.kind === CONTRACT_LIST_KIND.chain}
      edit={editBarOf(screen)}
      position={row === undefined ? null : { index: openIndexOf(view) + 1, total }}
      onBack={() => goBack(screen)}
      onPrevious={() => stepBy(screen, -1)}
      onNext={() => stepBy(screen, 1)}
    />
  );
}

function pickerOf(screen: ContractsScreenContext): ReactNode {
  const { t, slice, edit, view } = screen;
  const [first] = slice.edges;

  if (!view.isPicking || first === undefined) {
    return null;
  }

  return (
    <PickDialog
      groups={edit.pickable(first)}
      queueName={slice.queue?.name ?? ''}
      t={t}
      onConfirm={(source) => addMessage(screen, source)}
      onClose={() => view.setPicking(false)}
    />
  );
}

export function contentOf({ screen, body }: ContractsContentInput): ReactNode {
  const { t, slice, phase, view, focus } = screen;

  return (
    // `relative`: hidden `sr-only` labels are placed from this area, or they scroll the whole page.
    <div
      ref={focus.rootRef}
      className="relative min-h-0 flex-1 overflow-auto scroll-pt-12 bg-canvas p-5"
    >
      <div
        data-testid="contracts-view"
        data-level={view.level}
        data-phase={phase}
        className="mx-auto flex w-full max-w-240 flex-col gap-3 rounded-lg border border-border bg-panel p-4"
      >
        {actionRowOf(screen)}
        {view.level === CONTRACTS_LEVEL.list ? (
          <SidesHeader edges={slice.edges} queue={slice.queue} t={t} />
        ) : null}
        <div aria-busy={isReading(phase) ? true : undefined} className="flex flex-col gap-3">
          {body}
        </div>
        {pickerOf(screen)}
      </div>
    </div>
  );
}
