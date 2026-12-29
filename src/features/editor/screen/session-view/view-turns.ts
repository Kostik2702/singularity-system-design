import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import { DOC_PART } from '../../../../common/constants/model/doc-part';
import type { Viewport } from '../../../../common/types/canvas/canvas-api';
import type {
  ViewEntryContext,
  ViewExitContext,
} from '../../../../common/types/features/editor/session-view';
import type { ContractSelection } from '../../../../common/types/model/contracts/selection';
import { selectionEdges } from '../../../../model';
import { withViewCode } from './view-code';

/** After the next paint, in a task of its own. */
export function afterPaint(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run, 0);
  });

  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

export function leaveContracts(context: ViewExitContext) {
  const { session, onContracts, current, setState } = context;
  const left = current.current;

  if (left.kind !== DOC_PART.contracts) {
    return;
  }

  current.current = { kind: DOC_PART.schema };
  // the document is let go before the sheet takes its memory back (3.4); the selection is the one the view had
  session.contracts.leave();
  session.store.getState().select({ nodes: [], edges: [...selectionEdges(left.selection)] });
  setState((previous) => ({
    ...previous,
    view: { kind: DOC_PART.schema },
    holdSheet: false,
    returns: previous.returns + 1,
  }));
  onContracts(null);
}

function showContracts(
  context: ViewEntryContext,
  selection: ContractSelection,
  viewport: Viewport,
) {
  const { session, onContracts, current, isEntering, setState } = context;

  isEntering.current = false;
  current.current = { kind: DOC_PART.contracts, selection };
  setState((previous) => ({
    ...previous,
    view: { kind: DOC_PART.contracts, selection },
    holdSheet: true,
    returnViewport: viewport,
  }));
  onContracts(session.key);
}

/** From the sheet to the contracts view, once the code of the view is there. */
export function enterContracts(
  context: ViewEntryContext,
  selection: ContractSelection,
  viewport: Viewport,
) {
  const { session, model, current, isEntering } = context;

  if (isEntering.current || current.current.kind === DOC_PART.contracts) {
    return;
  }

  isEntering.current = true;
  // the read of the file goes on while the code of the view comes and the sheet goes
  // a failed chunk of the session part fails `withViewCode` too, which reports it
  session.contracts.enter().catch(() => undefined);
  withViewCode(
    () => showContracts(context, selection, viewport),
    () => {
      isEntering.current = false;
      session.contracts.leave();
      model.report({ kind: NOTICE_KIND.viewFailed });
    },
  );
}
