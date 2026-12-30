// What the random runs count, with the keys that the test bounds.
import type { Run } from './shapes';

export type Counts = Record<string, number>;

/** "saved" over the file that a write was refused for, at the most in 400 runs */
export const REFUSED = 'let: "Undo" after a refused write says "saved"';

/** The file with that edge came after the last read of an entry or of a write, so the window never saw it */
export const UNSEEN = 'limit: a lying edge, not seen';

export function note({ counts }: Run, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}
