import type {
  HistoryEntry,
  HistoryScope,
  HistoryState,
  PartPatches,
} from '../../../common/types/editor/history';
import { addIfReversal } from './record';
import { setCurrentStamps } from './stamps';

export function undoLast(state: HistoryState): PartPatches | null {
  const entry = state.undoStack.pop();

  if (entry === undefined) {
    return null;
  }

  state.redoStack.push(entry);
  state.applied.delete(entry.id);
  setCurrentStamps(state, entry.before);
  state.mergeTarget = null;

  return entry.patches;
}

export function redoLast(state: HistoryState): PartPatches | null {
  const entry = state.redoStack.pop();

  if (entry === undefined) {
    return null;
  }

  state.undoStack.push(entry);
  addIfReversal(state, entry);
  setCurrentStamps(state, entry.after);

  return entry.patches;
}

export function lastScope(stack: readonly HistoryEntry[]): HistoryScope | null {
  return stack.at(-1)?.scope ?? null;
}
