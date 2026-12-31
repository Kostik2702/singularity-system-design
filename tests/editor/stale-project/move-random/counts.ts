// What the random runs count, with the keys that the test bounds.
import type { Run } from './shapes';

export type Counts = Record<string, number>;

/** "saved" over the file that a write was refused for, at the most in 400 runs */
export const REFUSED = 'let: "Undo" after a refused write says "saved"';

/** The file with that edge came after the last read of an entry or of a write, so the window never saw it */
export const UNSEEN = 'limit: a lying edge, not seen';

/** Contracts put there after the last look before the write: nobody could copy them */
export const UNSEEN_CONTRACTS = 'limit: contracts, not seen';

/** Put there between a write of the window and its ask for the mark: the mark is taken for the one of its own file */
export const TAKEN_FOR_OWN = 'limit: contracts, taken for the own ones';

/** Edited contracts went over the ones another program put there, after a copy */
export const CHANGED_COPIED = 'edited over changed contracts, copied';

export function note({ counts }: Run, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}
