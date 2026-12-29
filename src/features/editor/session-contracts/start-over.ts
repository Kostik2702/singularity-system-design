import type { ContractsBlock } from '../../../common/types/editor/store';
import type { ContractsStartOverResult } from '../../../common/types/features/contracts/contracts-screen';
import type {
  AsideCopy,
  SeenWriteFailure,
} from '../../../common/types/features/editor/session-contracts';
import type {
  LandedStartOver,
  SessionContractsContext,
} from '../../../common/types/features/editor/session-contracts-context';
import type { ContractsWriteFailure, SetAsideValue } from '../../../common/types/storage/contracts';
import type { ProjectError, ProjectResult } from '../../../common/types/storage/project';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { CONTRACTS_OWNERSHIP } from '../../../common/constants/storage/contracts-ownership';
import { CONTRACTS_LOAD_RESULT } from '../../../common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { CONTRACTS_ASIDE_CAUSE } from '../../../common/constants/features/contracts-aside-cause';
import { emptyContractsFile } from '../../../model/contracts/light';
import { setAsideContracts } from '../../../storage/projects';
import { ProjectOpError } from '../screen/errors';
import { keepForLater, takeCopy } from './aside';
import { oursAt, queueContractsWrite, watchOptionsOf } from './on-disk';

/** "Start over" for a blocked phase (`SessionContracts.startOver`). */
export async function startContractsOver(
  context: SessionContractsContext,
  refused?: (error: ProjectError) => void,
): Promise<ContractsStartOverResult | null> {
  const { storage, store, schemaId, isCurrent } = context;

  if (!isCurrent() || context.starting) {
    return null;
  }

  const phase = store.getState().contracts;

  if (phase.kind !== CONTRACTS_PHASE.blocked) {
    return null;
  }

  context.starting = true;

  try {
    const seen: SeenWriteFailure = {};
    const result = await queueContractsWrite(context, seen, (current) =>
      setAsideContracts(storage, current, schemaId, {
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

    return finishStartOver(context, phase.block, landed, seen.failure);
  } finally {
    context.starting = false;
  }
}

/** Null when the empty file was not written. */
function landedOf(
  context: SessionContractsContext,
  result: ProjectResult<SetAsideValue>,
  failure: ContractsWriteFailure | undefined,
): LandedStartOver | null {
  if (result.ok) {
    return { made: result.value, doc: result.value.doc };
  }

  // only the stamp failed: the disk holds the empty file and the copy, the phase follows the disk
  if (failure?.written) {
    return { made: failure, doc: emptyContractsFile(context.schemaId) };
  }

  return null;
}

/**
 * Keeps the copy of the failed call and tells why, to whoever has words for it. Throws a `ProjectOpError` when
 * `project.json` is unreadable or of another project.
 */
function refuseStartOver(
  context: SessionContractsContext,
  failure: ContractsWriteFailure | undefined,
  refused: ((error: ProjectError) => void) | undefined,
): void {
  keepForLater(context, failure);
  // an unreadable or foreign project.json is not "the folder is not writable": the screen tells the reason
  // (SSD-715, SSD-799)
  const code = failure?.error.code;

  if (code === PROJECT_ERROR.manifestUnreadable || code === PROJECT_ERROR.projectMismatch) {
    throw new ProjectOpError(failure!.error);
  }

  // the panel's own words are about a folder that is not writable: only a failed write is that (G-41)
  const error = failure?.error;

  if (error && (error.code !== PROJECT_ERROR.io || error.reading)) {
    refused?.(error);
  }
}

/** The disk has the empty file: the base, the message of the copy and the phase follow it. */
function finishStartOver(
  context: SessionContractsContext,
  block: ContractsBlock,
  landed: LandedStartOver,
  failure: ContractsWriteFailure | undefined,
): ContractsStartOverResult {
  const { queue, store, isCurrent } = context;

  // after a repeat the file is read before the next write (SSD-864)
  context.base = failure?.repeated
    ? { kind: CONTRACTS_OWNERSHIP.unsure }
    : oursAt(context, queue.project());
  // the copy of a call that did not land is named now (FR-5)
  const copy = takeCopy(context, landed.made);

  if (isCurrent()) {
    // a file that appeared after the read is copied also when the block was "not found"; the dialog of a
    // corrupt or foreign file does not name the copy, so its path is told here, once (С-21)
    if (copy !== null) {
      tellStartedOver(context, block, copy);
    }

    // the user went back meanwhile: the disk is right, the next entry reads it
    if (context.inView && store.getState().contracts.kind === CONTRACTS_PHASE.blocked) {
      const token = store.getState().beginContractsLoad();

      store
        .getState()
        .settleContractsLoad(token, { kind: CONTRACTS_LOAD_RESULT.doc, doc: landed.doc });
    }
  }

  return { copy: copy?.path ?? null };
}

/** `block`: that of the phase "Start over" was asked in. */
function tellStartedOver(
  context: SessionContractsContext,
  block: ContractsBlock,
  copy: AsideCopy,
): void {
  const { onAside } = context;
  // a known owner is named whatever the panel was; `dropped` is the reason of an earlier write's copy
  const appeared =
    copy.dropped ||
    (block.code === CONTRACTS_READ_FAILURE.missing && typeof copy.other !== 'object');

  if (appeared) {
    onAside({ path: copy.path, dropped: copy.dropped }, CONTRACTS_ASIDE_CAUSE.appeared);
  } else {
    onAside(copy, CONTRACTS_ASIDE_CAUSE.startedOver);
  }
}
