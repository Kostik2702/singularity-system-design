import { yieldToEventLoop } from '../serialization/serialize';

/**
 * A text up to this many characters is encoded in one call: about 4 ms on Chromium, a few times that on WebKit,
 * and nothing to give back in between (NFR-21a, small files). A longer one, a 12 MB contracts file, took one task of
 * ~50 ms (NFR-21b), so it goes through `encodeTextSliced`.
 */
export const SLICED_ABOVE_CHARS = 1 << 20;

/** A piece of this many characters is about 1 ms on Chromium: the overshoot of a slice stays within a few ms. */
const CHUNK_CHARS = 1 << 18;

const DEFAULT_SLICE_MS = 8;

const encoder = new TextEncoder();

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

export interface EncodeSlicedOptions {
  /** The main thread is given back once a slice has run this long (default 8 ms, as `serializeContractsSliced`). */
  sliceMs?: number;
  yieldToMain?: () => Promise<void>;
  /** Test seams: the size of a piece and the length above which the text is cut at all. */
  chunkChars?: number;
  slicedAboveChars?: number;
}

/**
 * `new TextEncoder().encode(text)`, byte for byte, with the main thread given back between pieces once a slice has
 * run `sliceMs`. A piece never ends inside a surrogate pair; a lone surrogate encodes to U+FFFD wherever it falls,
 * so the pieces join to what one call gives. A text of `slicedAboveChars` or fewer characters is encoded at once.
 */
export async function encodeTextSliced(
  text: string,
  options: EncodeSlicedOptions = {},
): Promise<Uint8Array> {
  const {
    sliceMs = DEFAULT_SLICE_MS,
    yieldToMain = yieldToEventLoop,
    chunkChars = CHUNK_CHARS,
    slicedAboveChars = SLICED_ABOVE_CHARS,
  } = options;

  if (text.length <= slicedAboveChars) {
    return encoder.encode(text);
  }

  let sliceStart = performance.now();
  const giveBackWhenDue = async (): Promise<void> => {
    if (performance.now() - sliceStart < sliceMs) {
      return;
    }

    await yieldToMain();
    sliceStart = performance.now();
  };

  const pieces: Uint8Array[] = [];
  let total = 0;

  for (let start = 0; start < text.length;) {
    let end = Math.min(start + chunkChars, text.length);

    if (
      end < text.length &&
      isHighSurrogate(text.charCodeAt(end - 1)) &&
      isLowSurrogate(text.charCodeAt(end))
    ) {
      end += 1;
    }

    const piece = encoder.encode(text.slice(start, end));

    pieces.push(piece);
    total += piece.length;
    start = end;
    await giveBackWhenDue();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const piece of pieces) {
    bytes.set(piece, offset);
    offset += piece.length;
    await giveBackWhenDue();
  }

  return bytes;
}

export interface OrderedByKey {
  <T>(key: string, task: () => Promise<T>): Promise<T>;
  /**
   * Resolves (never rejects) when every task of the key called before now has finished, failed or not; `undefined`
   * when the key is idle, so a caller can skip the wait and keep its turn.
   */
  settled(key: string): Promise<void> | undefined;
}

/**
 * The key of a path for `orderedByKey`: the segments between the slashes, so `//a//b/` and `/a/b` are one key. Only
 * ever too coarse (two paths one key means they wait for each other), never too fine for the spellings of one path.
 */
export function pathKey(path: string): string {
  return `/${path
    .split('/')
    .filter((segment) => segment !== '')
    .join('/')}`;
}

/**
 * Runs the tasks of one key one after another, in the order of the calls, whatever the time each takes: a long write
 * that is still being encoded must not land after a short one begun later. The first task of an idle key starts at
 * once, in the same turn. A failed task does not stop the next one.
 */
export function orderedByKey(): OrderedByKey {
  const tails = new Map<string, Promise<void>>();
  const ordered = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = tails.get(key);
    const run = previous === undefined ? task() : previous.then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );

    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    });

    return run;
  };

  return Object.assign(ordered, { settled: (key: string) => tails.get(key) });
}
