import { formatPath } from '../schema/parse';

// A number of a contracts file that the app would write differently (`12345678901234567890`, `1e400`, `-0`) is read
// as a mark: a plain object with its text, so that immer, history and structuredClone keep it. The NUL in the key can
// only be spelled `\u0000` in JSON, and a file that has this key of its own is refused.
const MARK = '\u0000n';

export const isExactNumber = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, MARK);

/** Digits of a JSON number without the zeros at both ends; loops, not a regexp, over the zeros: it stays linear. */
function significant(token: string): string {
  const digits = token.split(/e/i)[0]!.replace(/\D/g, '');
  let from = 0;
  let to = digits.length;
  while (digits[from] === '0') from++;
  while (to > from && digits[to - 1] === '0') to--;
  return digits.slice(from, to);
}

/**
 * Whether the app writes the same value back, the sign of zero included. `n` is the same for both texts, so equal
 * digits mean an equal power of ten too: another one would be another number.
 */
function keptByNumber(token: string): boolean {
  const n = Number(token);
  const written = String(n);
  if (written === token) return true;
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
      while ((next = json.charCodeAt(++i)) !== 34) if (next === 92) i++;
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
  const queue: [unknown, PropertyKey[]][] = [[input, []]];
  // the queue grows while it is walked
  for (const [value, path] of queue) {
    if (isExactNumber(value)) return formatPath(path);
    if (typeof value !== 'object' || value === null) continue;
    for (const [key, child] of Object.entries(value)) {
      queue.push([child, [...path, Array.isArray(value) ? Number(key) : key]]);
    }
  }
  return null;
}

/** JSON text written with an indent, every mark in it as its number. */
export const unmarkExactNumbers = (json: string): string =>
  json.includes('"\\u0000n"') ? json.replace(/\{\n *"\\u0000n": "([^"]*)"\n *\}/g, '$1') : json;
