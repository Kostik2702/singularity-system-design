import type { ContractsBlock } from '@/common/types/editor/store';
import type { ContractsStartOverResult } from '@/common/types/features/contracts/contracts-screen';
import type {
  AsideCopy,
  SeenWriteFailure,
} from '@/common/types/features/editor/session-contracts/session-contracts';
import type {
  LandedStartOver,
  SessionContractsContext,
} from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type {
  ContractsWriteFailure,
  SetAsideValue,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { CONTRACTS_LOAD_RESULT } from '@/common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/editor/contracts-aside-cause';
import { emptyContractsFile } from '@/model/contracts/light';
import { setAsideContracts } from '@/storage/projects';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { keepForLater, takeCopy } from './aside';
import { oursAt, queueContractsWrite, watchOptionsOf } from './on-disk';

/** See `SessionContracts.startOver` in docs/code/contracts-state.md. */
export async function startContractsOver(
  context: SessionContractsContext,
  refused?: (error: ProjectError) => void,
): Promise<ContractsStartOverResult | null> {
  const { storage, store, schemaId, isCurrent } = context;

  if (!isCurrent() || context.isStartingOver) {
    return null;
  }

  const phase = store.getState().contracts;

  if (phase.kind !== CONTRACTS_PHASE.blocked) {
    return null;
  }

  context.isStartingOver = true;

  try {
    const seen: SeenWriteFailure = {};
    const result = await queueContractsWrite(context, seen, (current) =>
      setAsideContracts({ adapter: storage, project: current }, schemaId, {
        reuseAside: context.pendingAside?.path,
        file: context.told,
        ...watchOptionsOf(context),
      }),
    );
    const landed = landedOf(context, result, seen.failure);

    if (landed === null) {
      refuseStartOver(context, seen.failure, refused);

      return null;
    }

    return finishStartOver(context, phase.block, landed);
  } finally {
    context.isStartingOver = false;
  }
}

/** `null` when the empty file was not written. */
function landedOf(
  context: SessionContractsContext,
  result: ProjectResult<SetAsideValue>,
  failure: ContractsWriteFailure | undefined,
): LandedStartOver | null {
  const isRepeated = failure?.isRepeated === true;

  if (result.ok) {
    return { made: result.value, doc: result.value.doc, isRepeated };
  }

  // Only the stamp failed: the disk holds the empty file and the copy, the phase follows the disk
  if (failure?.isWritten) {
    return { made: failure, doc: emptyContractsFile(context.schemaId), isRepeated };
  }

  return null;
}

/**
 * Keeps the copy of the failed call and tells why, to whoever has words for it. Throws a
 * `ProjectOpError` when `project.json` is unreadable or of another project.
 */
function refuseStartOver(
  context: SessionContractsContext,
  failure: ContractsWriteFailure | undefined,
  refused: ((error: ProjectError) => void) | undefined,
): void {
  keepForLater(context, failure);
  const error = failure?.error;

  // An unreadable or foreign `project.json` is not "the folder is not writable": the screen tells
  // the reason
  if (
    error?.code === PROJECT_ERROR.manifestUnreadable ||
    error?.code === PROJECT_ERROR.projectMismatch
  ) {
    throw new ProjectOpError(error);
  }

  // The panel's own words are about a folder that is not writable: only a failed write is that
  if (error && (error.code !== PROJECT_ERROR.io || error.isReading)) {
    refused?.(error);
  }
}

function finishStartOver(
  context: SessionContractsContext,
  block: ContractsBlock,
  landed: LandedStartOver,
): ContractsStartOverResult {
  const { queue, store, isCurrent } = context;

  // After a repeat the file is read before the next write
  context.base = landed.isRepeated
    ? { kind: CONTRACTS_OWNERSHIP.unsure }
    : oursAt(context, queue.project());
  // The copy of a call that did not land is named now
  const copy = takeCopy(context, landed.made);

  if (isCurrent()) {
    // A file that appeared after the read is copied also for a "not found" block. The dialog of a
    // corrupt or foreign file does not name the copy, so its path is told here, once.
    if (copy !== null) {
      tellStartedOver(context, block, copy);
    }

    // The user went back meanwhile: the disk is right, the next entry reads it
    if (context.isInView && store.getState().contracts.kind === CONTRACTS_PHASE.blocked) {
      const token = store.getState().beginContractsLoad();

      store
        .getState()
        .settleContractsLoad(token, { kind: CONTRACTS_LOAD_RESULT.doc, doc: landed.doc });
    }
  }

  return { copy: copy?.path ?? null };
}

/** `block` is that of the phase "Start over" was asked in. */
function tellStartedOver(
  context: SessionContractsContext,
  block: ContractsBlock,
  copy: AsideCopy,
): void {
  const { onAside } = context;
  // A known owner is named whatever the panel was; `hasDropped` is the reason of an earlier write's
  // copy
  const hasAppeared =
    copy.hasDropped ||
    (block.code === CONTRACTS_READ_FAILURE.missing && typeof copy.other !== 'object');

  if (hasAppeared) {
    onAside({ path: copy.path, hasDropped: copy.hasDropped }, CONTRACTS_ASIDE_CAUSE.appeared);
  } else {
    onAside(copy, CONTRACTS_ASIDE_CAUSE.startedOver);
  }
}
