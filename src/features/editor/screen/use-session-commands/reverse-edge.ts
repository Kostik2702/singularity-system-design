import { LINKED_COMMAND } from '../../../../common/constants/editor/linked-command';
import { CONTRACTS_PHASE } from '../../../../common/constants/editor/contracts-phase';
import { CONTRACTS_READ_FAILURE } from '../../../../common/constants/editor/contracts-read-failure';
import { MODEL_OP_ERROR } from '../../../../common/constants/model/model-op-error';
import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import type { ContractsPhase, EditorState } from '../../../../common/types/editor/store';
import type { ReversalEnd } from '../../../../common/types/features/editor/project-session';
import type { EditorNotice } from '../../../../common/types/features/editor/screen-notices';
import type { ReverseEdgeContext } from '../../../../common/types/features/editor/session-commands';
import { duplicateOfEdge } from '../../../../canvas';
import { ModelError } from '../../../../model/ops';

/** Why the reversal of the edge `id` did not happen, as a notice; null when it did. A refusal changes nothing. */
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

  // an edge that is gone was removed by the user: nothing to keep them here for
  const isGone =
    refusal?.kind === NOTICE_KIND.rejected && refusal.error.code === MODEL_OP_ERROR.notFound;

  return { notice, refused: refusal !== null && !isGone, untold: false };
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

      // no result: the chunk of the contracts did not come, or the session is gone and the notice would be a stranger's
      if (isMounted.current) {
        report(lost);
      }

      return { notice: lost, refused: true, untold: !isMounted.current };
    })
    .finally(() => hold(false));

  // a thrown read is a refusal that nothing has told
  session.trackReversal?.(read.catch(() => ({ notice: lost, refused: true, untold: true })));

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
 * The reversal of an edge (FR-138). The store does not believe the index: whatever the edge says, a phase of the
 * contracts that is not `ready` is read first (3.5); except a file of a newer version, which is refused at once:
 * reading it again would give the same answer. Settled at once (undefined) when nothing is to be read, else
 * a promise for the time of the read.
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
