// The model of one run of actions while the first schema is read, and the disk of its project.
import { vi } from 'vitest';
import type {
  Session,
  ProjectSession,
} from '@/common/types/features/editor/session/project-session';
import { LateDisk, folder } from '@tests/editor/first-load/support';

/** How often the runs met what they are for: a run that never met it would prove nothing. */
export const met = {
  openedByItself: 0,
  openedAfterAnAction: 0,
  readOverAnotherSchema: 0,
  readOverAnEdit: 0,
  readInAnAction: 0,
  readUnderTheQuestion: 0,
  readUnderThePointer: 0,
  failedAlone: 0,
  failedOverAnother: 0,
  deletedWhileAwaited: 0,
  clickedWhileAwaited: 0,
  readAgain: 0,
  leftWhileRead: 0,
  discarded: 0,
  autosaveOff: 0,
  strictMode: 0,
  clickWaited: 0,
  windowWhileRead: 0,
  deletedBehindAnAction: 0,
  renamedBehindAnAction: 0,
  wayOutCalledOff: 0,
  left: 0,
};

/** Met about once in 2000 runs: the two runs at the end of the file are kept so that the set meets them. */
export const rare = { clickedADeleted: 0, deletedUnderTheQuestionBehind: 0 };

export function pointer(type: 'pointerdown' | 'pointerup') {
  document.dispatchEvent(new Event(type, { bubbles: true }));

  if (type === 'pointerup') {
    vi.advanceTimersByTime(1);
  }
}

interface Kept {
  what: string;
  end: (well: boolean) => void;
}

/** The disk of the model: the texts of the schemas are read at once, the answers and the writes may be kept. */
export class ModelDisk extends LateDisk {
  keep: ((what: string) => Promise<void> | void) | null = null;
  override async readText(path: string): Promise<string> {
    const text = await super.readText(path);

    if (/\/schemas\/[^/]*(?<!\.contracts)\.json$/.test(path)) {
      await this.keep?.(`read ${path}`);
    }

    return text;
  }
}

export type Snapshot = ReturnType<ProjectSession['getSnapshot']>;

/** What the user has asked for since nothing was under way. */
interface Asked {
  chosen: Set<string>;
  isCreated: boolean;
  removed: Set<string>;
}

interface Edit {
  name: string;
  of: Session;
}

/** One run: what the model keeps beside the session it drives. */
export interface Model {
  seed: number;
  random: () => number;
  trace: string[];
  disk: ModelDisk;
  files: ReturnType<typeof folder>;
  session: ProjectSession;
  parked: Kept[];
  // StrictMode calls `start` twice: two reads of X that nobody asked for
  isStrict: boolean;
  starts: number;
  xRead: { left: number; isWell: boolean; isFailed: boolean };
  isChaos: boolean;
  settings: { autosave: boolean };
  leftCount: number;
  /** "To the projects" is the latest choice, and nothing was begun after it. */
  isLeaving: boolean;
  asked: Asked;
  known: Set<string>;
  edits: Edit[];
  discarded: Set<Session>;
  removed: Set<string>;
  openedOnce: Set<Session>;
  previous: Snapshot;
  hasEverOpened: boolean;
  /** Ordinary openings of X, and ordinary reads of it that failed. */
  xByUser: number;
  xFailedForUser: number;
  /** The click on a row while a creation or a rename runs: it is carried out when that one is done. */
  waiting: string | null;
  problems: string[];
  pending: Set<Promise<unknown>>;
  isPressed: boolean;
  count: number;
  // A renaming or a deletion confirmed while any action, or what was confirmed behind it, runs is carried out in its
  // turn, whether or not the question about the open schema stands.
  behind: number;
  deletions: Map<string, number>;
}

export function pick(model: Model, total: number) {
  return Math.floor(model.random() * total);
}

export function say(model: Model, what: string) {
  return `seed ${model.seed}: ${what}\n${model.trace.join(' | ')}`;
}

export function check(model: Model, isHeld: boolean, what: string) {
  if (!isHeld) {
    model.problems.push(say(model, what));
  }
}

export function now(model: Model): Snapshot {
  return model.session.getSnapshot();
}
