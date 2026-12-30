// @vitest-environment node
// The steps of a random run: all chance of a run is drawn before it.
import type { RawEntry } from '@tests/storage/stale-project/support';

const KINDS = [
  'take',
  'take',
  'put',
  'put other',
  'put files',
  'put entry',
  'erase file',
  'erase entry',
  'edit',
  'edit',
  'edit',
  'save',
  'save',
  'save',
  'open',
  'open',
  'create',
  'rename',
  'delete',
  'button',
  'button',
  'refuse the record',
  'refuse the sheet',
  'hinder',
  'hinder',
  'free',
  'keep',
  'keep',
] as const;

export interface Step {
  kind: (typeof KINDS)[number];
  /** Which schema, by a number that the step takes modulo what there is. */
  at: number;
}

export function draw(random: () => number): Step {
  return {
    kind: KINDS[Math.floor(random() * KINDS.length)]!,
    at: Math.floor(random() * 1000),
  };
}

/** A step together with what the disk and the window list when it is taken. */
export interface Turn extends Step {
  entries: RawEntry[];
  listed: readonly { id: string; name: string }[];
}

export function pickAt<Item>(all: readonly Item[], at: number): Item | undefined {
  return all[at % all.length];
}
