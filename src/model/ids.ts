import { customAlphabet } from 'nanoid';
import { RESERVED_ID } from '../common/constants/model/reserved-id';

const ID_LENGTH_CHARS = 8;

const generate = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', ID_LENGTH_CHARS);

/**
 * Prefixes of generated ids, one per kind of thing that gets an id. Part of the format's look
 * (`prj_`, `sch_`), not validated on parse. Values are fixed: existing files hold ids with these prefixes.
 */
export const ID_PREFIX = {
  project: 'prj',
  schema: 'sch',
  node: 'n',
  edge: 'e',
  gesture: 'g',
  contract: 'c',
  part: 'p',
} as const;

// z.record silently drops a "__proto__" key, so a layout entry under that id would be lost on load.
// "constructor" and "prototype" are reserved too: Immer's applyPatches refuses a patch whose path passes
// through them, so undo/redo of a layout edit under such an id would fail. Reserved for the whole format:
// the file parser rejects them, and the operations refuse to create them.
export const RESERVED_IDS: ReadonlySet<string> = new Set([
  RESERVED_ID.proto,
  RESERVED_ID.constructor,
  RESERVED_ID.prototype,
]);

export function isReservedId(id: string): boolean {
  return RESERVED_IDS.has(id);
}

/** `prefix_` + 8 characters from [a-z0-9]. The prefix is a convention of the generator, not validated on parse. */
export function newId(prefix: string): string {
  return `${prefix}_${generate()}`;
}
