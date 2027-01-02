import type { History, HistoryOptions, HistoryState } from '@/common/types/editor/history';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { recordChange } from './record';
import {
  countSteps,
  hasDifferentSteps,
  isDirtyPart,
  hasUnsavedSchemaEdit,
  markLinkedWritten,
  markSaved,
  resetHistory,
} from './saved';
import { PARTS } from './stamps';
import { lastScope, redoLast, undoLast } from './undo-redo';

export function createHistory(options: HistoryOptions): History {
  const state = createHistoryState(options);

  return {
    record: (change) => recordChange(state, change),
    undo: () => undoLast(state),
    redo: () => redoLast(state),
    peekUndo: () => lastScope(state.undoStack),
    peekRedo: () => lastScope(state.redoStack),
    markSaved: (part) => markSaved(state, part),
    linkedMark: () => new Set(state.applied),
    markLinkedWritten: (part, mark, isRecordFailed) =>
      markLinkedWritten(state, { part, mark, isRecordFailed }),
    reset: () => resetHistory(state),
    revision: (part) => state.current[part],
    isDirtyPart: (part) => isDirtyPart(state, part),
    hasUnsavedSchemaEdit: () => hasUnsavedSchemaEdit(state),
    steps: (part) => countSteps(state, part),
    hasLinkedStep: (part) => hasDifferentSteps(state.applied, state.savedApplied[part]),
    hasHalfSavedLink: () =>
      hasDifferentSteps(
        state.savedApplied[DOC_PART.contracts],
        state.savedApplied[DOC_PART.schema],
      ),

    get canUndo() {
      return state.undoStack.length > 0;
    },
    get canRedo() {
      return state.redoStack.length > 0;
    },
    get isDirty() {
      return PARTS.some((part) => isDirtyPart(state, part));
    },
  };
}

function createHistoryState({ limit, mergeWindow }: HistoryOptions): HistoryState {
  return {
    limit,
    mergeWindow,
    undoStack: [],
    redoStack: [],
    stampCounter: 0,
    entryCounter: 0,
    current: { schema: 0, contracts: 0 },
    saved: { schema: 0, contracts: 0 },
    mergeTarget: null,
    applied: new Set(),
    savedApplied: { schema: new Set(), contracts: new Set() },
    unrecorded: { schema: false, contracts: false },
  };
}
