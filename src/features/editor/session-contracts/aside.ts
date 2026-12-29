import type { AsideCopy, MadeCopy } from '../../../common/types/features/editor/session-contracts';
import type { SessionContractsContext } from '../../../common/types/features/editor/session-contracts-context';
import { CONTRACTS_ASIDE_CAUSE } from '../../../common/constants/features/contracts-aside-cause';

/** The copy of a call that failed before C was written: it waits for the call that passes. */
export function keepForLater(context: SessionContractsContext, made: MadeCopy | undefined): void {
  if (made?.aside) {
    context.pendingAside = { path: made.aside, dropped: made.dropped, other: made.other };
  }
}

/** The copy to name: the one this call made, else the one no call has named yet (FR-5). */
export function takeCopy(context: SessionContractsContext, made: MadeCopy): AsideCopy | null {
  const copy =
    made.aside === null
      ? context.pendingAside
      : { path: made.aside, dropped: made.dropped, other: made.other };

  context.pendingAside = null;

  return copy;
}

/** Once C has landed. */
export function tellAside(context: SessionContractsContext, made: MadeCopy): void {
  const { isCurrent, onAside } = context;
  const copy = takeCopy(context, made);

  if (copy !== null && isCurrent()) {
    onAside(copy, CONTRACTS_ASIDE_CAUSE.appeared);
  }
}
