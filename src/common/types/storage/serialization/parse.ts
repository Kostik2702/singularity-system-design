import type { ParseResult } from '@/common/types/model/schema/parse-result';
import type { FormatFailure } from './format-error';
import type { MigrationTable, RawFile } from './migrations';

/** Whether the format has a number of its own at `path`; such a number stays a number. */
export type IsOwnNumber = (path: readonly string[]) => boolean;

export type RawReadResult = RawReadSuccess | FormatFailure;

/** A file read and migrated to the current version; `version`: the one it had on disk. */
export interface RawReadSuccess {
  ok: true;
  raw: RawFile;
  body: string;
  version: number;
  /** One object of the file writes a key twice: only the last entry was read. Contracts and schema files only. */
  hasRepeatedKey?: true;
  /** The text with its exact numbers marked, when the read of a schema file has made it. */
  marked?: string;
}

export interface RawTree {
  tree: RawFile;
  hasRepeatedKey: boolean;
  marked?: string;
}

/** The walk over a text that `JSON.parse` refused: `at` is the next character to look at. */
export interface JsonScan {
  readonly text: string;
  at: number;
}

export type JsonTextResult = JsonTextSuccess | FormatFailure;

export interface JsonTextSuccess {
  ok: true;
  json: unknown;
}

export type EnvelopeResult = EnvelopeSuccess | FormatFailure;

export interface EnvelopeSuccess {
  ok: true;
  root: RawFile;
  version: number;
}

/** How a kind of file is brought to its current version; `isOwnNumber` null: the contracts file. */
export interface RawFormat {
  readonly migrations: MigrationTable;
  readonly target: number;
  readonly isOwnNumber: IsOwnNumber | null;
  /** A schema file; the contracts file is counted without it. */
  readonly isRepeatCounted?: true;
}

export interface FileFormat<Model> extends RawFormat {
  readonly parseModel: (input: unknown) => ParseResult<Model>;
}
