import type { FormatFailure } from './format-error';
import type { RawFile } from './migrations';

/** Whether the format has a number of its own at `path`; such a number stays a number. */
export type IsOwnNumber = (path: readonly string[]) => boolean;

export type RawReadResult = RawReadSuccess | FormatFailure;

/** A file read and migrated to the current version; `version`: the one it had on disk. */
export interface RawReadSuccess {
  ok: true;
  raw: RawFile;
  body: string;
  version: number;
}
