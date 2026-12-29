import { customAlphabet } from 'nanoid';
import { RESERVED_ID } from '@/common/constants/model/reserved-id';

const ID_LENGTH_CHARS = 8;

const generate = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', ID_LENGTH_CHARS);

/** Existing files hold ids with these prefixes, so the values are fixed. They are not validated on parse. */
export const ID_PREFIX = {
  project: 'prj',
  schema: 'sch',
  node: 'n',
  edge: 'e',
  gesture: 'g',
  contract: 'c',
  part: 'p',
} as const;

// `z.record` drops a "__proto__" key, and Immer's `applyPatches` refuses a path through "constructor" or
// "prototype", so these are no ids anywhere in the format. See docs/code/model.md.
export const RESERVED_IDS: ReadonlySet<string> = new Set([
  RESERVED_ID.proto,
  RESERVED_ID.constructor,
  RESERVED_ID.prototype,
]);

export function isReservedId(id: string): boolean {
  return RESERVED_IDS.has(id);
}

/** The prefix is a convention of the generator, not validated on parse. */
export function newId(prefix: string): string {
  return `${prefix}_${generate()}`;
}
