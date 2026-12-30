import type {
  ChangePatches,
  HistoryEntry,
  HistoryScope,
  HistoryState,
  MergePolicy,
  StampedHistoryChange,
} from '@/common/types/editor/history';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { PARTS } from './stamps';

export function findMergeTarget(
  state: HistoryState,
  merge: MergePolicy | null,
  time: number,
): HistoryEntry | null {
  if (state.mergeTarget === null || merge === null) {
    return null;
  }

  if (state.mergeTarget.mergeKey !== merge.key) {
    return null;
  }

  const isRecent = time - state.mergeTarget.time <= state.mergeWindow;

  return merge.isGesture || isRecent ? state.mergeTarget : null;
}

export function continueStep(
  state: HistoryState,
  step: HistoryEntry,
  change: StampedHistoryChange,
): void {
  for (const part of PARTS) {
    const added = change.patches[part];

    if (added === undefined) {
      continue;
    }

    const old = step.patches[part];

    if (old === undefined) {
      // first touched by the merge: the part was in the state it is now before this change
      step.patches[part] = copyPatches(added);
      step.before[part] = state.current[part];
    } else {
      appendPatches(old, added);
    }

    step.after[part] = change.after[part];
  }

  step.scope = mergeScope(step.scope, change.scope);
  step.time = change.time;
}

/** A merge rewrites the lists of the entry, never the object of the caller. */
export function copyPatches({ undo, redo }: ChangePatches): ChangePatches {
  return { undo, redo };
}

function appendPatches(old: ChangePatches, added: ChangePatches): void {
  // the inverse of the later change runs first
  old.undo = [...added.undo, ...old.undo];
  old.redo = [...old.redo, ...added.redo];
}

function mergeScope(first: HistoryScope, second: HistoryScope): HistoryScope {
  if (first.kind !== DOC_PART.contracts || second.kind !== DOC_PART.contracts) {
    return first.kind === DOC_PART.schema ? first : second;
  }

  return { kind: DOC_PART.contracts, edges: [...new Set([...first.edges, ...second.edges])] };
}
