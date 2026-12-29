import type { DocPart } from '../../common/types/editor/doc-part';
import type {
  ChangePatches,
  History,
  HistoryChange,
  HistoryEntry,
  HistoryOptions,
  HistoryScope,
  HistoryState,
  MergePolicy,
  PartPatches,
  PartStamps,
} from '../../common/types/editor/history';
import { DOC_PART } from '../../common/constants/model/doc-part';

const PARTS: readonly DocPart[] = [DOC_PART.schema, DOC_PART.contracts];

export function createHistory(options: HistoryOptions): History {
  const state = createHistoryState(options);

  return {
    record: (patches, merge, time, scope) => recordChange(state, { patches, merge, time, scope }),
    undo: () => undoLast(state),
    redo: () => redoLast(state),
    peekUndo: () => lastScope(state.undoStack),
    peekRedo: () => lastScope(state.redoStack),
    markSaved: (part) => markSaved(state, part),
    linkedMark: () => new Set(state.applied),
    markLinkedWritten: (part, mark, recordFailed) =>
      markLinkedWritten(state, part, mark, recordFailed),
    reset: () => resetHistory(state),
    rev: (part) => state.current[part],
    isDirtyPart: (part) => isDirtyPart(state, part),
    steps: (part) => countSteps(state, part),
    linkedSince: (part) => haveDifferentSteps(state.applied, state.savedApplied[part]),
    linkedHalfSaved: () =>
      haveDifferentSteps(state.savedApplied.contracts, state.savedApplied.schema),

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

/** A new change: it joins the step the merge policy allows, otherwise it starts a step of its own. */
function recordChange(state: HistoryState, change: HistoryChange): void {
  const after = stampParts(state, change.patches);
  const target = findMergeTarget(state, change.merge, change.time);

  if (target === null) {
    startStep(state, change, after);
  } else {
    continueStep(state, target, change, after);
  }

  setCurrentStamps(state, change.patches, after);
}

function touchedParts(patches: PartPatches): DocPart[] {
  return PARTS.filter((part) => patches[part] !== undefined);
}

function nextStamp(state: HistoryState): number {
  return ++state.stampCounter;
}

/** New stamps for the states that the change puts its parts in. */
function stampParts(state: HistoryState, patches: PartPatches): Partial<PartStamps> {
  const stamps: Partial<PartStamps> = {};

  for (const part of touchedParts(patches)) {
    stamps[part] = nextStamp(state);
  }

  return stamps;
}

function setCurrentStamps(
  state: HistoryState,
  patches: PartPatches,
  stamps: Partial<PartStamps>,
): void {
  for (const part of touchedParts(patches)) {
    state.current[part] = stamps[part]!;
  }
}

/** The step the change joins, or null when it starts a step of its own. */
function findMergeTarget(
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

  return merge.gesture || isRecent ? state.mergeTarget : null;
}

/** The change joins the step: one undo takes back both. */
function continueStep(
  state: HistoryState,
  step: HistoryEntry,
  change: HistoryChange,
  after: Partial<PartStamps>,
): void {
  for (const part of touchedParts(change.patches)) {
    joinPartPatches(step, part, change.patches[part]!, state.current[part]);
    step.after[part] = after[part];
  }

  step.scope = mergeScope(step.scope, change.scope);
  step.time = change.time;
}

function joinPartPatches(
  step: HistoryEntry,
  part: DocPart,
  added: ChangePatches,
  stampBefore: number,
): void {
  const old = step.patches[part];

  if (old === undefined) {
    // first touched by the merge: the part was in the state it is now before this change
    step.patches[part] = copyPatches(added);
    step.before[part] = stampBefore;

    return;
  }

  // the inverse of the later change runs first
  old.undo = [...added.undo, ...old.undo];
  old.redo = [...old.redo, ...added.redo];
}

/** A copy: a merge rewrites the lists of the entry, never the caller's object. */
function copyPatches({ undo, redo }: ChangePatches): ChangePatches {
  return { undo, redo };
}

function mergeScope(a: HistoryScope, b: HistoryScope): HistoryScope {
  if (a.kind !== DOC_PART.contracts || b.kind !== DOC_PART.contracts) {
    return a.kind === DOC_PART.schema ? a : b;
  }

  return { kind: DOC_PART.contracts, edges: [...new Set([...a.edges, ...b.edges])] };
}

/** The change is a step of its own, the one that the next change may join. */
function startStep(state: HistoryState, change: HistoryChange, after: Partial<PartStamps>): void {
  // a new change cuts off the redo branch
  state.redoStack = [];
  const entry = createEntry(state, change, after);

  pushStep(state, entry);
  state.mergeTarget = entry;
}

function createEntry(
  state: HistoryState,
  { patches, merge, time, scope }: HistoryChange,
  after: Partial<PartStamps>,
): HistoryEntry {
  const before: Partial<PartStamps> = {};
  const own: PartPatches = {};

  for (const part of touchedParts(patches)) {
    before[part] = state.current[part];
    own[part] = copyPatches(patches[part]!);
  }

  return {
    id: ++state.entryCounter,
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

/** A linked (reversal) entry that is applied now is remembered by its id. */
function addIfReversal(state: HistoryState, entry: HistoryEntry): void {
  if (entry.scope.kind === DOC_PART.reversal) {
    state.applied.add(entry.id);
  }
}

function undoLast(state: HistoryState): PartPatches | null {
  const entry = state.undoStack.pop();

  if (entry === undefined) {
    return null;
  }

  state.redoStack.push(entry);
  state.applied.delete(entry.id);
  setCurrentStamps(state, entry.patches, entry.before);
  state.mergeTarget = null;

  return entry.patches;
}

function redoLast(state: HistoryState): PartPatches | null {
  const entry = state.redoStack.pop();

  if (entry === undefined) {
    return null;
  }

  state.undoStack.push(entry);
  addIfReversal(state, entry);
  setCurrentStamps(state, entry.patches, entry.after);

  return entry.patches;
}

function lastScope(stack: readonly HistoryEntry[]): HistoryScope | null {
  return stack.at(-1)?.scope ?? null;
}

function markSaved(state: HistoryState, part: DocPart): void {
  state.saved[part] = state.current[part];
  state.savedApplied[part] = new Set(state.applied);
  state.unrecorded[part] = false;
  const target = state.mergeTarget;

  if (target !== null && !target.gesture && target.patches[part] !== undefined) {
    state.mergeTarget = null;
  }
}

function markLinkedWritten(
  state: HistoryState,
  part: DocPart,
  mark: ReadonlySet<number>,
  recordFailed?: boolean,
): void {
  state.savedApplied[part] = new Set(mark);

  if (recordFailed === true) {
    state.unrecorded[part] = true;
  }
}

function resetHistory(state: HistoryState): void {
  state.undoStack = [];
  state.redoStack = [];
  state.mergeTarget = null;
  state.applied.clear();

  for (const part of PARTS) {
    state.current[part] = nextStamp(state);
    state.saved[part] = state.current[part];
    state.savedApplied[part] = new Set();
    state.unrecorded[part] = false;
  }
}

function isDirtyPart(state: HistoryState, part: DocPart): boolean {
  return state.current[part] !== state.saved[part] || state.unrecorded[part];
}

/** Entries (undo + redo) that touch the part. */
function countSteps(state: HistoryState, part: DocPart): number {
  const touchesPart = (entry: HistoryEntry) => entry.patches[part] !== undefined;

  return state.undoStack.filter(touchesPart).length + state.redoStack.filter(touchesPart).length;
}

/** Whether some reversal step is applied in one of the two states and not in the other. */
function haveDifferentSteps(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return [...a, ...b].some((id) => a.has(id) !== b.has(id));
}
