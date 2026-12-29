import type { EncodeSlicedOptions, KeyedTaskQueue } from '@/common/types/storage/encode-sliced';
import { yieldToEventLoop } from '@/storage/serialization/serialize';

/**
 * A text up to this many characters is encoded in one call: about 4 ms on Chromium, a few times that on WebKit,
 * and nothing to give back in between (NFR-21a, small files). A longer one, a 12 MB contracts file, took one task of
 * ~50 ms (NFR-21b), so it goes through `encodeTextSliced`.
 */
export const SLICED_ABOVE_CHARS = 1_048_576;

/** A piece of this many characters is about 1 ms on Chromium: the overshoot of a slice stays within a few ms. */
const CHUNK_CHARS = 262_144;

const DEFAULT_SLICE_MS = 8;

const encoder = new TextEncoder();

const HIGH_SURROGATE_MIN_CODE = 0xd800;
const HIGH_SURROGATE_MAX_CODE = 0xdbff;
const LOW_SURROGATE_MIN_CODE = 0xdc00;
const LOW_SURROGATE_MAX_CODE = 0xdfff;

function isHighSurrogate(code: number): boolean {
  return code >= HIGH_SURROGATE_MIN_CODE && code <= HIGH_SURROGATE_MAX_CODE;
}

function isLowSurrogate(code: number): boolean {
  return code >= LOW_SURROGATE_MIN_CODE && code <= LOW_SURROGATE_MAX_CODE;
}

function isInsidePair(text: string, at: number): boolean {
  return (
    at < text.length &&
    isHighSurrogate(text.charCodeAt(at - 1)) &&
    isLowSurrogate(text.charCodeAt(at))
  );
}

/** Where the piece that begins at `start` ends: a surrogate pair is never cut in two. */
function pieceEnd(text: string, start: number, chunkChars: number): number {
  const end = Math.min(start + chunkChars, text.length);

  return isInsidePair(text, end) ? end + 1 : end;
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
    const end = pieceEnd(text, start, chunkChars);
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
export function orderedByKey(): KeyedTaskQueue {
  const tails = new Map<string, Promise<void>>();
  const ordered = <Result>(key: string, task: () => Promise<Result>): Promise<Result> => {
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
