import { useState } from 'react';
import type { ContractsBlock } from '@/common/types/editor/store';
import type {
  ContractsRetryContext,
  ContractsRetryOrigin,
  ContractsRetryState,
} from '@/common/types/features/contracts/contracts-screen';
import type { ContractsPhaseKind } from '@/common/types/features/contracts/slice';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { ProjectOpError } from '@/features/app-context';

const TOLD_REFUSALS: readonly string[] = [
  PROJECT_ERROR.manifestUnreadable,
  PROJECT_ERROR.projectMismatch,
];

/** Each refusal is a new object, so identity tells it from the one "Retry" started from. */
export function isBlockedAnew(
  retryFrom: ContractsRetryOrigin,
  phase: ContractsPhaseKind,
  block: ContractsBlock | null,
): boolean {
  return phase === CONTRACTS_PHASE.blocked && block !== retryFrom.block;
}

function isRetryRunning(
  retryFrom: ContractsRetryOrigin | null,
  phase: ContractsPhaseKind,
  block: ContractsBlock | null,
): boolean {
  if (retryFrom === null || phase === CONTRACTS_PHASE.ready) {
    return false;
  }

  return !isBlockedAnew(retryFrom, phase, block);
}

export function useRetryState(
  phase: ContractsPhaseKind,
  block: ContractsBlock | null,
): ContractsRetryState {
  const [retryFrom, setRetryFrom] = useState<ContractsRetryOrigin | null>(null);
  const [isStartFailed, setStartFailed] = useState(false);
  const [startRefusal, setStartRefusal] = useState<ProjectError | null>(null);
  const [lastBlock, setLastBlock] = useState<ContractsBlock | null>(block);

  if (block !== null && block !== lastBlock) {
    setLastBlock(block);
  }

  return {
    retryFrom,
    setRetryFrom,
    isStartFailed,
    setStartFailed,
    startRefusal,
    setStartRefusal,
    shownBlock: block ?? lastBlock,
    isRetrying: isRetryRunning(retryFrom, phase, block),
  };
}

export function retryRead({ block, retry, onRetry }: ContractsRetryContext): void {
  retry.setStartFailed(false);
  retry.setRetryFrom({ block });
  onRetry();
}

function toldRefusalOf(error: unknown): ProjectError | null {
  const isTold = error instanceof ProjectOpError && TOLD_REFUSALS.includes(error.projectError.code);

  return isTold ? error.projectError : null;
}

export async function startOver({
  t,
  retry,
  announce,
  requestFocus,
  onStartOver,
}: ContractsRetryContext): Promise<void> {
  retry.setStartFailed(false);
  retry.setStartRefusal(null);
  let done: Awaited<ReturnType<typeof onStartOver>>;

  try {
    done = await onStartOver(retry.setStartRefusal);
  } catch (error) {
    // `project.json` is unreadable or of another project:
    // show the refusal itself, not "check the folder".
    const refusal = toldRefusalOf(error);

    if (refusal === null) {
      throw error;
    }

    retry.setStartRefusal(refusal);
    done = null;
  }

  if (done === null) {
    retry.setStartFailed(true);
    requestFocus({ kind: FOCUS_TARGET.startOver });

    return;
  }

  announce(t('announce.startedOver'));
  requestFocus({ kind: FOCUS_TARGET.first });
}
