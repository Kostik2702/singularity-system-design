import type {
  HistoryChange,
  HistoryEntry,
  HistoryState,
  PartPatches,
  PartStamps,
  StampedHistoryChange,
} from '../../../common/types/editor/history';
import { DOC_PART } from '../../../common/constants/model/doc-part';
import { continueStep, copyPatches, findMergeTarget } from './merge';
import { PARTS, setCurrentStamps, stampParts } from './stamps';

/** A new change: it joins the step the merge policy allows, otherwise it starts a step of its own. */
export function recordChange(state: HistoryState, change: HistoryChange): void {
  const stamped: StampedHistoryChange = { ...change, after: stampParts(state, change.patches) };
  const target = findMergeTarget(state, change.merge, change.time);

  if (target === null) {
    startStep(state, stamped);
  } else {
    continueStep(state, target, stamped);
  }

  setCurrentStamps(state, stamped.after);
}

/** A linked (reversal) entry that is applied now is remembered by its id. */
export function addIfReversal(state: HistoryState, entry: HistoryEntry): void {
  if (entry.scope.kind === DOC_PART.reversal) {
    state.applied.add(entry.id);
  }
}

/** The change is a step of its own, the one that the next change may join. */
function startStep(state: HistoryState, change: StampedHistoryChange): void {
  // a new change cuts off the redo branch
  state.redoStack = [];
  const entry = createEntry(state, change);

  pushStep(state, entry);
  state.mergeTarget = entry;
}

function createEntry(
  state: HistoryState,
  { patches, merge, time, scope, after }: StampedHistoryChange,
): HistoryEntry {
  const before: Partial<PartStamps> = {};
  const own: PartPatches = {};

  for (const part of PARTS) {
    const change = patches[part];

    if (change !== undefined) {
      before[part] = state.current[part];
      own[part] = copyPatches(change);
    }
  }

  state.entryCounter += 1;

  return {
    id: state.entryCounter,
    patches: own,
    before,
    after,
    scope,
    mergeKey: merge === null ? null : merge.key,
    gesture: merge !== null && merge.gesture,
    time,
  };
}

/** Puts a new step on the undo stack; the oldest one is dropped when the limit is passed. */
function pushStep(state: HistoryState, entry: HistoryEntry): void {
  state.undoStack.push(entry);
  addIfReversal(state, entry);

  if (state.undoStack.length > state.limit) {
    state.undoStack.shift();
  }
}
