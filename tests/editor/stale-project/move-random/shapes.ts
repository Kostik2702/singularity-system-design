// @vitest-environment node
// The shapes of the state that the parts of a random run pass to each other.
import type { RawEntry } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import type { Stage } from '@tests/editor/stale-project/stage';
import { docOf } from '@tests/editor/stale-project/move';
import type { Kind, Step } from './draw';

export interface Sheet {
  id: string;
  edges: { from: { node: string } }[];
  layout: { nodes: { n_1: { x: number } } };
}
export interface Doc {
  schemaId: string;
  edges: { e_1?: { responsibility: { from?: string } }[] };
}

export interface Setting {
  autosave: boolean;
  isLying: boolean;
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

export interface Others {
  path: string;
  back: number;
}

export interface Refusal {
  doc: ReturnType<typeof docOf>;
  wrote: number;
}

export interface Seen {
  files: Map<string, string>;
  sheetFile: string;
  path: string;
  outside: number;
  back: number;
  unseen: (path: string) => boolean;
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

export interface Cut {
  step: Step;
  i: number;
}

export interface Begun {
  sheetFile: string;
  began: { from: number };
}
