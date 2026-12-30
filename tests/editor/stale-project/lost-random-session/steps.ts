// @vitest-environment node
// The steps of a random run: all chance of a run is drawn before it.
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X } from '@tests/editor/stale-project/stage';

const EDITS = ['contracts', 'contracts', 'sheet', 'both', 'nothing', 'rename Z'] as const;
const THERE = ['nothing', 'nothing', 'Z', 'gone', 'junk', 'newer'] as const;
const FAILS = [CONTRACTS_PATH_X, 'project.json', SCHEMA_X.file] as const;

/** What another program leaves at the path of the contracts; `nothing` removes the file. */
export type Left = (typeof THERE)[number];

export interface Step {
  edit: (typeof EDITS)[number];
  /** What lies at the path after the writes of the contracts number 1 and 2. */
  after: (Left | null)[];
  /** The write that fails from the first interference on. */
  fails: (typeof FAILS)[number] | null;
  /** Only when the last save was refused in doubt: put there between the saves. */
  between: Left | null;
}

export function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;

  return {
    edit: pick(EDITS),
    after: [random() < 0.6 ? pick(THERE) : null, random() < 0.4 ? pick(THERE) : null],
    fails: random() < 0.2 ? pick(FAILS) : null,
    between: random() < 0.3 ? pick(THERE) : null,
  };
}
