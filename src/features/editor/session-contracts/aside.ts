import type {
  AsideCopy,
  MadeCopy,
} from '@/common/types/features/editor/session-contracts/session-contracts';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/editor/contracts-aside-cause';

// The reason is kept with its copy
function copyAt(path: string, made: MadeCopy): AsideCopy {
  const { hasDropped, other, isChanged, hasRepeatedKey } = made;

  return { path, hasDropped, other, isChanged, hasRepeatedKey };
}

/**
 * The copy of a call that failed before the contracts were written waits for the call that passes.
 */
export function keepForLater(context: SessionContractsContext, made: MadeCopy | undefined): void {
  if (made?.aside) {
    context.pendingAside = copyAt(made.aside, made);
  }
}

/** The copy this call made, else the one no call has named yet. */
export function takeCopy(context: SessionContractsContext, made: MadeCopy): AsideCopy | null {
  const copy = made.aside === null ? context.pendingAside : copyAt(made.aside, made);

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
