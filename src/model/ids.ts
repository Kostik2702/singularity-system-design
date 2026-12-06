import { customAlphabet } from 'nanoid';

const generate = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 8);

/** `prefix_` + 8 characters from [a-z0-9]. The prefix is a convention of the generator, not validated on parse. */
export function newId(prefix: string): string {
  return `${prefix}_${generate()}`;
}
