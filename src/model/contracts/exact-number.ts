import type { MarkSearchEntry, ScannedJsonText } from '@/common/types/model/contracts/exact-number';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { formatPath } from '@/model/schema/parse';

// A number the app would write differently (`1e400`, `-0`) is read as a mark, a plain object that immer and
// structuredClone keep. JSON spells its NUL only as `\u0000`; a file with such a key of its own is refused.
const MARK = '\u0000n';

/** It is no id either: ids are written as keys. */
export const EXACT_NUMBER_KEY: string = MARK;

export function isExactNumber(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, MARK);
}

/** Loops, not a regexp, over the zeros: it stays linear. */
function significant(token: string): string {
  const digits = token.replace(/e.*/i, '').replace(/\D/g, '');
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
 * The sign of zero included. `parsed` is the same for both texts, so equal digits mean an equal power of ten
 * too: another one would be another number.
 */
function isKeptByNumber(token: string): boolean {
  const parsed = Number(token);
  const written = String(parsed);

  if (written === token) {
    return true;
  }

  return (
    Number.isFinite(parsed) && !Object.is(parsed, -0) && significant(token) === significant(written)
  );
}

const NUMBER = /[-+.eE\d]+/y;
const QUOTE_CODE = 34;
const MINUS_CODE = 45;
const ZERO_CODE = 48;
const NINE_CODE = 57;
const COLON_CODE = 58;
const BACKSLASH_CODE = 92;

/** `json` must be valid. */
export function markExactNumbers(json: string): string {
  return scanJsonText(json).marked;
}

/** `json` must be valid. Every pair has exactly one colon outside the strings. */
export function scanJsonText(json: string): ScannedJsonText {
  let marked = '';
  let done = 0;
  let pairCount = 0;

  // By character codes: `json[i]` makes a string of each character, several times slower in JavaScriptCore
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i);

    if (code === QUOTE_CODE) {
      i = closingQuote(json, i);
    } else if (code === MINUS_CODE || (code >= ZERO_CODE && code <= NINE_CODE)) {
      const token = requireNumberToken(json, i);

      if (!isKeptByNumber(token)) {
        marked += `${json.slice(done, i)}{"\\u0000n":"${token}"}`;
        done = i + token.length;
      }

      i += token.length - 1;
    } else if (code === COLON_CODE) {
      pairCount++;
    }
  }

  return { marked: done === 0 ? json : marked + json.slice(done), pairCount };
}

function requireNumberToken(json: string, from: number): string {
  NUMBER.lastIndex = from;

  const token = NUMBER.exec(json)?.[0];

  if (token === undefined) {
    throw new Error(`No JSON number at position ${from}`);
  }

  return token;
}

function closingQuote(json: string, open: number): number {
  let at = open + 1;
  let code = json.charCodeAt(at);

  while (code !== QUOTE_CODE) {
    at += code === BACKSLASH_CODE ? 2 : 1;
    code = json.charCodeAt(at);
  }

  return at;
}

/** The key of the mark is left out of the path: it is never shown. Iterative: nesting depth is not ours to limit. */
export function ownMarkPath(input: unknown): string | null {
  // An entry knows the one it came from and its own key: the path is put together for a mark alone
  const queue: MarkSearchEntry[] = [{ value: input, parent: null, key: '' }];

  // The queue grows while it is walked
  for (const entry of queue) {
    const { value } = entry;

    if (isExactNumber(value)) {
      const path: PropertyKey[] = [];

      for (let at = entry; at.parent !== null; at = at.parent) {
        path.push(at.key);
      }

      return formatPath(path.reverse());
    }

    if (typeof value !== 'object' || value === null) {
      continue;
    }

    for (const [key, child] of Object.entries(value)) {
      queue.push({ value: child, parent: entry, key: Array.isArray(value) ? Number(key) : key });
    }
  }

  return null;
}

/** Walks `data`, so what the model dropped does not come back; the format's own numbers stay. Iterative. */
export function keepExactNumbers(
  data: object,
  marked: object,
  isOwnNumber: (path: readonly string[]) => boolean,
): void {
  const stack: [RawRecord, RawRecord, string[]][] = [[data as RawRecord, marked as RawRecord, []]];

  let top = stack.pop();

  while (top !== undefined) {
    const [to, from, at] = top;

    for (const key of Object.keys(to)) {
      const value = to[key];
      const mark = from[key];

      if (isObject(value) && isObject(mark)) {
        stack.push([value as RawRecord, mark as RawRecord, [...at, key]]);
      } else if (typeof value === 'number' && isExactNumber(mark) && !isOwnNumber([...at, key])) {
        to[key] = mark;
      }
    }

    top = stack.pop();
  }
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

export function unmarkExactNumbers(json: string): string {
  return json.includes('"\\u0000n"')
    ? json.replace(/\{\s*"\\u0000n":\s*"([^"]*)"\s*\}/g, '$1')
    : json;
}
