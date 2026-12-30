import { LINKED_COMMAND } from '@/common/constants/editor/linked-command';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import type { ContractsPhase, EditorState } from '@/common/types/editor/store';
import type { ReversalEnd } from '@/common/types/features/editor/session/project-session';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { ReverseEdgeContext } from '@/common/types/features/editor/screen/session-commands';
import { duplicateOfEdge } from '@/canvas';
import { ModelError } from '@/model/ops';

/** `null` when the reversal happened. A refusal changes nothing. */
function reversalRefusal(
  dispatch: EditorState['dispatch'],
  phase: ContractsPhase,
  id: string,
): EditorNotice | null {
  if (phase.kind === CONTRACTS_PHASE.blocked) {
    return phase.block.code === CONTRACTS_READ_FAILURE.newerVersion
      ? { kind: NOTICE_KIND.reverseNewerVersion }
      : { kind: NOTICE_KIND.reverseBlocked, path: phase.block.path };
  }

  const result = dispatch({ type: LINKED_COMMAND.reverseEdge, id });

  if (result.ok) {
    return null;
  }

  return result.error.code === MODEL_OP_ERROR.unknownForm
    ? { kind: NOTICE_KIND.reverseUnknownForm }
    : { kind: NOTICE_KIND.rejected, error: result.error };
}

function reverseNow(context: ReverseEdgeContext, phase: ContractsPhase, id: string): ReversalEnd {
  const { store, report } = context;
  const refusal = reversalRefusal(store.getState().dispatch, phase, id);
  const twin = refusal === null ? duplicateOfEdge(store.getState().schema, id) : null;
  const notice: EditorNotice | null =
    twin === null ? refusal : { kind: NOTICE_KIND.duplicateEdgeRetyped, ...twin };

  if (notice !== null) {
    report(notice);
  }

  // An edge that is gone was removed by the user: nothing to keep them here for
  const isGone =
    refusal?.kind === NOTICE_KIND.rejected && refusal.error.code === MODEL_OP_ERROR.notFound;

  return { notice, isRefused: refusal !== null && !isGone, isUntold: false };
}

function reverseAfterRead(context: ReverseEdgeContext, id: string): Promise<void> {
  const { session, report, hold, isMounted } = context;

  hold(true);
  const lost: EditorNotice = {
    kind: NOTICE_KIND.rejected,
    error: new ModelError(MODEL_OP_ERROR.contractsUnavailable, 'The contracts are not loaded'),
  };
  const read = session.contracts
    .withContracts((phase) => reverseNow(context, phase, id))
    .then((done): ReversalEnd => {
      if (done) {
        return done;
      }

      // No result: the chunk of the contracts did not come, or the session is gone and the notice
      // would be a stranger's
      if (isMounted.current) {
        report(lost);
      }

      return { notice: lost, isRefused: true, isUntold: !isMounted.current };
    })
    .finally(() => hold(false));

  // A thrown read is a refusal that nothing has told
  session.trackReversal?.(read.catch(() => ({ notice: lost, isRefused: true, isUntold: true })));

  return read.then(() => undefined);
}

function isReadNeeded(phase: ContractsPhase): boolean {
  if (phase.kind === CONTRACTS_PHASE.ready) {
    return false;
  }

  return !(
    phase.kind === CONTRACTS_PHASE.blocked &&
    phase.block.code === CONTRACTS_READ_FAILURE.newerVersion
  );
}

/**
 * Contracts not `ready` are read first, whatever the edge says, except a newer-version file: it
 * would read the same. `undefined` when nothing is read, else a promise.
 */
export function startReversal(context: ReverseEdgeContext, id: string): Promise<void> | undefined {
  if (context.isHeld()) {
    return undefined;
  }

  const phase = context.store.getState().contracts;

  if (isReadNeeded(phase)) {
    return reverseAfterRead(context, id);
  }

  reverseNow(context, phase, id);

  return undefined;
}
