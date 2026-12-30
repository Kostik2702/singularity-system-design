import type {
  AsideCopy,
  MadeCopy,
} from '@/common/types/features/editor/session-contracts/session-contracts';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/editor/contracts-aside-cause';

/**
 * The copy of a call that failed before the contracts were written waits for the call that passes.
 */
export function keepForLater(context: SessionContractsContext, made: MadeCopy | undefined): void {
  if (made?.aside) {
    context.pendingAside = { path: made.aside, hasDropped: made.hasDropped, other: made.other };
  }
}

/** The copy this call made, else the one no call has named yet. */
export function takeCopy(context: SessionContractsContext, made: MadeCopy): AsideCopy | null {
  const copy =
    made.aside === null
      ? context.pendingAside
      : { path: made.aside, hasDropped: made.hasDropped, other: made.other };

  context.pendingAside = null;

  return copy;
}

/** Call once the contracts have landed. */
export function tellAside(context: SessionContractsContext, made: MadeCopy): void {
  const { isCurrent, onAside } = context;
  const copy = takeCopy(context, made);

  if (copy !== null && isCurrent()) {
    onAside(copy, CONTRACTS_ASIDE_CAUSE.appeared);
  }
}
