import type { RawRecord } from '../../common/types/shared/raw-record';
import { formatPath } from '../schema/parse';

// A number of a project file that the app would write differently (`12345678901234567890`, `1e400`, `-0`) is read
// as a mark: a plain object with its text, so that immer, history and structuredClone keep it. The NUL in the key can
// only be spelled `\u0000` in JSON, and a file that has this key of its own is refused.
const MARK = '\u0000n';

/** The name of the key of a mark: it is no id either, ids are written as keys. */
export const EXACT_NUMBER_KEY: string = MARK;

export const isExactNumber = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, MARK);

/** Digits of a JSON number without the zeros at both ends; loops, not a regexp, over the zeros: it stays linear. */
function significant(token: string): string {
  const digits = token.split(/e/i)[0]!.replace(/\D/g, '');
  let from = 0;
  let to = digits.length;

  while (digits[from] === '0') {
    from++;
  }

  while (to > from && digits[to - 1] === '0') {
    to--;
  }

  return digits.slice(from, to);
}

/**
 * Whether the app writes the same value back, the sign of zero included. `n` is the same for both texts, so equal
 * digits mean an equal power of ten too: another one would be another number.
 */
function keptByNumber(token: string): boolean {
  const n = Number(token);
  const written = String(n);

  if (written === token) {
    return true;
  }

  return Number.isFinite(n) && !Object.is(n, -0) && significant(token) === significant(written);
}

const NUMBER = /[-+.eE\d]+/y;

/** `json`, which must be valid, with every number the app cannot keep turned into a mark; unchanged when none is. */
export function markExactNumbers(json: string): string {
  let marked = '';
  let done = 0;

  // by character codes: `json[i]` makes a string of each character, several times slower in JavaScriptCore
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);

    if (c === 34) {
      // to the closing quote (34), stepping over what a backslash (92) escapes
      let next;

      while ((next = json.charCodeAt(++i)) !== 34) {
        if (next === 92) {
          i++;
        }
      }
    } else if (c === 45 || (c >= 48 && c <= 57)) {
      // a minus or a digit
      NUMBER.lastIndex = i;
      const token = NUMBER.exec(json)![0];

      if (!keptByNumber(token)) {
        marked += `${json.slice(done, i)}{"\\u0000n":"${token}"}`;
        done = i + token.length;
      }

      i += token.length - 1;
    }
  }

  return done === 0 ? json : marked + json.slice(done);
}

/**
 * Path of an object that has the key of the mark, or null; asked of a file as it is written. The key is left out of
 * the path: it is never shown. Iterative: nesting depth is not ours to limit.
 */
export function ownMarkPath(input: unknown): string | null {
  // an entry knows the one it came from and its own key: the path is put together for a mark alone
  const queue: [value: unknown, from: number, key: PropertyKey][] = [[input, 0, '']];

  // the queue grows while it is walked
  for (const [place, [value]] of queue.entries()) {
    if (isExactNumber(value)) {
      const path: PropertyKey[] = [];

      for (let at = place; at > 0; at = queue[at]![1]) {
        path.push(queue[at]![2]);
      }

      return formatPath(path.reverse());
    }

    if (typeof value !== 'object' || value === null) {
      continue;
    }

    for (const [key, child] of Object.entries(value)) {
      queue.push([child, place, Array.isArray(value) ? Number(key) : key]);
    }
  }

  return null;
}

/**
 * Puts into `data` the marks that `marked` (the same file, read from the marked text) has at the same places, except
 * where the format has a number of its own. Walks `data`, so what the model dropped does not come back. Iterative.
 */
export function keepExactNumbers(
  data: object,
  marked: object,
  isOwnNumber: (path: readonly string[]) => boolean,
): void {
  const stack: [RawRecord, RawRecord, string[]][] = [[data as RawRecord, marked as RawRecord, []]];

  for (let top; (top = stack.pop());) {
    const [to, from, at] = top;

    for (const key of Object.keys(to)) {
      const value = to[key];
      const mark = from[key];

      if (typeof value === 'number') {
        if (isExactNumber(mark) && !isOwnNumber([...at, key])) {
          to[key] = mark;
        }
      } else if (typeof value === 'object' && value && typeof mark === 'object' && mark) {
        stack.push([value as RawRecord, mark as RawRecord, [...at, key]]);
      }
    }
  }
}

/** JSON text, indented or on one line, every mark in it as its number. */
export const unmarkExactNumbers = (json: string): string =>
  json.includes('"\\u0000n"') ? json.replace(/\{\s*"\\u0000n":\s*"([^"]*)"\s*\}/g, '$1') : json;
