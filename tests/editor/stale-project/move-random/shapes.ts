// The shapes of the state that the parts of a random run pass to each other.
import type { RawEntry, World } from '@tests/storage/stale-project/support';
import type { Event, Meddler } from '@tests/storage/stale-project/meddler';
import type { Stage } from '@tests/editor/stale-project/stage';
import { docOf } from '@tests/editor/stale-project/move';
import type { Counts } from './counts';
import type { Kind, Step } from './draw';
import type { Landings } from './landing';

export interface Sheet {
  id: string;
  edges: { from: { node: string } }[];
  layout: { nodes: { n_1: { x: number } } };
}

export interface SheetFile extends Sheet {
  formatVersion: number;
}

export interface Doc {
  schemaId: string;
  edges: { e_1?: { responsibility: { from?: string } }[] };
}

export interface Setting {
  autosave: boolean;
  isLying: boolean;
}

export interface RunInput extends Setting {
  steps: readonly Step[];
  counts: Counts;
}

/** The texts of X as the window first saved them. */
export interface FirstTexts {
  schemaText: string;
  contracts: string;
}

export interface BareSave {
  from: number;
  schema: number;
  contracts: number;
}

export interface LeftThere {
  there: string;
  doc: string;
}

export interface Pass {
  at: number;
  isDirty: boolean;
  /** The sheet in the window then. */
  sheet: string;
  /** The clock when it ended; `Infinity` while it runs. */
  until: number;
}

/** What the window knows of the sheet of X, counted from its calls. */
export interface SheetKnowledge {
  /** How many events have been gone over. */
  judgedCount: number;
  /** The text X was opened with or the one written last. */
  confirmed: string | null;
  /** The text whose write landed and answered with an error. */
  attempted: string | null;
  /** What was confirmed before the last write, until `project.json` is written after it. */
  beforeWrite: string | null;
  /** The unknown sheets written over. */
  erasures: { content: string; at: number; hasAnswered: boolean }[];
}

/** One run: the window, the other program, the counters, what was handed out and what was asked to be saved. */
export interface Run extends Setting {
  counts: Counts;
  /** `outside()` acts past the window: with the tap under it only the calls of the window are numbered */
  meddler: Meddler;
  stage: Stage;
  room: World;
  manifest: string;
  ofSchemaZ: string;
  first: FirstTexts;
  /** How many times the other program has acted: it marks what it puts. */
  outsideCount: number;
  /** Contents this window did not write: each is put once. */
  foreign: Set<string>;
  /** The other program put another x.json there, and the window has not saved its sheet over it since. */
  isSheetTheirs: boolean;
  /**
   * The events of the renames of X: a refused one leaves its file written and is told by a notice, not by the status.
   */
  renames: Set<Event>;
  title: number;
  /** "Don't save" was answered while the contracts were unsaved: X may stay on the disk without them. */
  isGivenUp: boolean;
  /** The sheets that the disk may get with autosave off: those it had, and those the user asked to save. */
  asked: Set<string>;
  /**
   * A save asked for while X was gone and nothing of it was edited (the bar stood): the event it began with and the
   * revisions. It goes on, refused or not, until something is edited or a save has passed.
   */
  bare: BareSave | null;
  left: LeftThere | null;
  /** Writes with an edit undone since that a save of a gone X was let to leave on the disk. */
  leftLagging: Set<Event>;
  /** The clock at the start of every step. */
  starts: number[];
  /**
   * When a save began and whether the sheet was edited by then: with autosave off, a silent pass that brings X back
   * takes an edit made inside it along, one that begins over an edited sheet must not.
   */
  passes: Pass[];
  followed: unknown;
  /** The clock when X was last opened: what the window knew of its files before is gone. */
  openedAt: number;
  /** The user in the middle of an action asks for a save, or the step does. */
  isSaving: boolean;
  /**
   * X was left by "Don't save" after its entry was taken out, so what was written before promises no entry,
   * until this window writes X anew or puts the entry back. The sheet on the disk is still judged.
   */
  givenUpAt: number;
  isLacking: boolean;
  /** How many events the check of the lying edge has gone over. */
  judgedEvents: number;
  /**
   * The loaded pair was a half already: another program turned one file. Both ends change sides together all the same,
   * so a half of a reversal of this window looks like a whole pair.
   */
  isHalfLoaded: boolean;
  landings: Landings;
  sheetKnowledge: SheetKnowledge;
}

export interface Scene {
  all: RawEntry[];
  sheetFile: string;
  windowContractsPath: string;
}

export interface Change {
  owner: string | undefined;
  isNewer: boolean;
  isContractsPath: boolean;
  isSettled: boolean;
  files: Map<string, string>;
}

export interface Judging {
  kind: Kind | undefined;
  isSettled: boolean;
  files: Map<string, string>;
}

export interface Judged extends Judging {
  /** The place of the event among all of them. */
  index: number;
}

export interface Beside {
  doc: ReturnType<typeof docOf>;
  lies: string | undefined;
  put: Event | undefined;
}

export interface Written {
  path: string;
  outside: number;
  isCameBack: boolean;
}

/** The sheet or the contracts of X, in a form that two of them are compared by. */
export interface Part {
  name: 'sheet' | 'contracts';
  path: string;
  now: string;
  read: (content: string | null) => string | null;
}

export interface Seen {
  files: Map<string, string>;
  sheetFile: string;
  path: string;
  outside: number;
  back: number;
}

/** One step of a run: what was there before the action, and what the action has found out about itself. */
export interface Turn {
  step: Step;
  i: number;
  label: string;
  from: number;
  doc: ReturnType<typeof docOf>;
  isSettled: boolean;
  session: ReturnType<Stage['open']>;
  isPressed: boolean;
  /** The way out was taken. */
  isEnded: boolean;
  /** X was deleted by the user. */
  isGone: boolean;
  /** The run ends with this step. */
  isOver?: boolean;
}

export interface CameBack {
  entry: RawEntry;
  at: number;
}

export interface Echo {
  event: Event;
  i: number;
}

export interface OwnEcho extends Echo {
  own: Event[];
}

export interface Replacement {
  mine: Event;
  event: Event;
}

export interface Cut {
  step: Step;
  i: number;
}

export interface Begun {
  sheetFile: string;
  began: { from: number };
}
