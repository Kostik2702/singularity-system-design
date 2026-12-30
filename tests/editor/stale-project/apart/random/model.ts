// @vitest-environment node
// The model of the windows «saved separately»: which wait, which is open, and what an action does to them.
import type { RawEntry } from '@tests/storage/stale-project/support';
import { isLost } from './disk';
import { note, now } from './run';
import type { Run } from './run';

/** What the person did and what it asked for. */
export interface Action {
  dirty: string | null;
  pressed: string | null;
  /** The schema the step asks for: one that is away is refused, and the refusal names all that are. */
  target: string | null;
  isOpening: boolean;
  /** The schema the step asks to delete. */
  toDelete?: string;
}

/** What the model is told of an action once it has ended. */
export interface Seen {
  action: Action;
  before: Map<string, boolean>;
  recorded: Set<string>;
  hasLearned: boolean;
  hasNamedAll: boolean;
  alone: string | null;
}

export function look(run: Run) {
  const isFailed = now(run).session?.persistence.status === 'error';

  if (run.isHindered || isFailed) {
    return;
  }

  if (run.open === null && run.waiting.length > 0) {
    run.open = run.waiting[0]!;
    run.shownByModel.push(run.open);
  }

  const next = now(run).returned[0];

  if (run.window === null && next !== undefined) {
    run.window = next;
    run.shown.push(next);
  }
}

export function close(run: Run) {
  if (run.window !== null) {
    run.session.takeReturned(run.window);
  }

  run.waiting = run.waiting.filter((id) => id !== run.open);
  run.window = null;
  run.open = null;
}

function noteReturn(run: Run, id: string) {
  note(run, 'returned');

  if (run.half.has(id)) {
    note(run, 'returned by a repeat');
  }

  if (run.waiting.includes(id)) {
    note(run, 'merged');
  } else {
    run.waiting.push(id);
  }
}

function isReturn(run: Run, id: string, { action, recorded, before }: Seen) {
  const isBack = !recorded.has(id) && (before.get(id) || run.half.has(id));
  const isOwnSave = action.dirty === id || run.half.has(id);

  return isBack && !run.asked.has(id) && isOwnSave;
}

export function followEntry(run: Run, entry: RawEntry, seen: Seen) {
  const { id } = entry;
  const { pressed } = seen.action;

  if (isReturn(run, id, seen)) {
    noteReturn(run, id);
  }

  run.fileOf.set(id, entry.file);

  // A button whose save was refused is still remembered, so the repeat of it is silent too
  if (seen.hasLearned || (pressed === id && now(run).session?.persistence.status === 'saved')) {
    run.half.delete(id);
    run.asked.delete(id);
  }
}

export async function followAway(run: Run, id: string, seen: Seen) {
  // A refused deletion does not name the schema it deletes: its write leaves it out, so nothing has judged it
  const isRefusedDeletion = !seen.hasLearned && id === seen.action.toDelete;
  const isNamed = seen.hasNamedAll && !isRefusedDeletion;

  // The window has learned that it is away again
  if (!isNamed && id !== seen.alone) {
    return;
  }

  const isAway = await isLost(run, id, run.fileOf.get(id)!);

  if (!isAway) {
    return;
  }

  if (run.waiting.includes(id)) {
    note(run, 'taken away while it waited');
  }

  run.waiting = run.waiting.filter((other) => other !== id);

  if (run.open === id) {
    run.open = null;
  }
}

export async function followRefusedSave(run: Run, id: string, seen: Seen) {
  if (!seen.before.get(id)) {
    return;
  }

  const isAway = await isLost(run, id, run.fileOf.get(id)!);

  if (!isAway) {
    // The refusal says that it is away: the window waits for the entry
    run.half.add(id);
    run.waiting = run.waiting.filter((other) => other !== id);
  }
}
