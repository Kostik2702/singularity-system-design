// What the random runs count, with the keys that the test bounds.
import type { Run } from './shapes';

export type Counts = Record<string, number>;

/** The file with that edge came after the last read of an entry or of a write, so the window never saw it */
export const UNSEEN = 'limit: a lying edge, not seen';

/** Contracts put there after the last look before the write: nobody could copy them */
export const UNSEEN_CONTRACTS = 'limit: contracts, not seen';

/** Put there between a write of the window and its ask for the mark: the mark is taken for the one of its own file */
export const TAKEN_FOR_OWN = 'limit: contracts, taken for the own ones';

/** Edited contracts went over the ones another program put there, after a copy */
export const CHANGED_COPIED = 'edited over changed contracts, copied';

/** Writes of the window that were refused over what lay in the place of the sheet of X */
export const REFUSED_FOREIGN = 'refused over the sheet of another schema';
export const REFUSED_NEWER = 'refused over a newer sheet';

/** And over the contracts of another schema or newer ones, in the place of those of X */
export const REFUSED_CONTRACTS = 'refused over the contracts there';

/** A refusal of another kind, by the disk say, came after one over what is not of X: the first is not forgotten */
export const OUTLIVES = 'refused, then refused for another reason';

/** With nothing edited the sheet that another program had put back was left as it lay */
export const RETURNED_STAYS = 'unedited, the returned sheet stays';

/** The disk held an edit undone since, so the save is an ordinary one, over a returned sheet too */
export const LAGGING = 'limit: the disk lagged, the returned sheet is written over';

/** An edit undone since lies on the disk, and the window does not say "saved" */
export const LAG_WAITS = 'the disk lags behind the window, and it waits';

/** Asked to save an X that is gone, the window only adds what the disk lacks, whatever lags */
export const LAG_LEFT = 'limit: the disk lagged, and only what it lacked was added';

/** Something failed between that write and its record, so it was not a good one */
export const LAG_UNRECORDED = 'let: the write of an undone edit was not recorded';

/** A refused sheet cannot be written, so "Don't save" lets X go with its record back and its contracts as they lie */
export const GIVEN_UP = 'let: "Don’t save" over a refused sheet, X is closed as it lies';

/** An edit goes over a returned sheet of another version; that it was copied is asked by `copy-rules.ts` */
export const EDITED_OVER = 'let: an edit over a returned sheet of another version';

/** The sheet written over was unknown to the window and lies in a copy */
export const SHEET_COPIED = 'an unknown sheet, copied and written over';

/** The sheet written over was the own one or the same in other bytes */
export const KNOWN_NOT_COPIED = 'a known sheet, written over with no copy';

/** A write of the sheet landed and answered with an error, then its edit was undone: the disk keeps it */
export const LANDED_UNDONE = 'limit: an undone edit landed with an error';

/** Put there after the last look before the write: nobody could copy it */
export const UNSEEN_SHEET = 'limit: a sheet, not seen';

export function note({ counts }: Run, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}
