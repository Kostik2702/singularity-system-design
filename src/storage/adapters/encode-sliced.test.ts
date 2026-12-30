import { afterEach, describe, expect, it, vi } from 'vitest';
import { SLICED_ABOVE_CHARS, encodeTextSliced, orderedByKey, pathKey } from './encode-sliced';

function reference(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Byte for byte; compared as numbers because jsdom's `Uint8Array` is not the realm of `TextEncoder`'s. */
function expectSameBytes(actual: Uint8Array, text: string): void {
  const expected = reference(text);

  expect(actual.length).toBe(expected.length);
  let firstDifference = -1;

  for (let i = 0; i < expected.length && firstDifference < 0; i++) {
    if (actual[i] !== expected[i]) {
      firstDifference = i;
    }
  }

  expect(firstDifference).toBe(-1);
}

/** mulberry32: the same strings on every run. */
function random(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// 1, 2, 3 and 4 bytes, a pair, and the lone halves of a pair
const ALPHABET = ['a', 'Z', '\n', 'é', 'я', '€', '漢', '😀', '\u{1d11e}', '\ud83d', '\ude00'];

function randomText(next: () => number, length: number): string {
  let text = '';

  for (let i = 0; i < length; i++) {
    text += ALPHABET[Math.floor(next() * ALPHABET.length)];
  }

  return text;
}

function noYield() {
  return Promise.resolve();
}

describe('encodeTextSliced: the bytes', () => {
  // a piece of 2 characters and everything cut at once: every boundary of a short text is tried
  const cut = { chunkChars: 2, slicedAboveChars: 0, yieldToMain: noYield };

  it.each([
    ['empty', ''],
    ['ASCII', 'hello world'],
    ['2-byte', 'привіт, світе'],
    ['3-byte', '€€€漢字'],
    ['4-byte pairs only', '😀😀😀😀😀'],
    ['a pair at the odd boundary', 'a😀b'],
    ['a pair at the even boundary', 'ab😀c'],
    ['a lone high surrogate before a letter', 'x\ud83dy'],
    ['a lone low surrogate', 'x\ude00y'],
    ['two highs then a low', '\ud83d😀'],
    ['a high at the very end', 'ab\ud83d'],
    ['a pair at the very end', 'ab😀'],
  ])('%s: equal to TextEncoder', async (_name, text) => {
    expectSameBytes(await encodeTextSliced(text, cut), text);
  });

  it('random strings of every kind of character, at pieces of 1 to 5 characters', async () => {
    const next = random(615);

    for (let round = 0; round < 400; round++) {
      const text = randomText(next, Math.floor(next() * 40));
      const chunkChars = 2 + Math.floor(next() * 4);
      const bytes = await encodeTextSliced(text, { ...cut, chunkChars });

      expectSameBytes(bytes, text);
    }
  });

  it('the pieces of a text with a pair on every boundary', async () => {
    const text = 'a' + '😀'.repeat(50);

    for (const chunkChars of [2, 3, 4, 5]) {
      expectSameBytes(await encodeTextSliced(text, { ...cut, chunkChars }), text);
    }
  });

  it('exactly at the threshold is encoded at once, one character more is cut', async () => {
    const yieldToMain = vi.fn(noYield);
    const slow = vi.spyOn(performance, 'now');
    let clock = 0;

    slow.mockImplementation(() => {
      clock += 100;

      return clock;
    }); // every check finds the slice over

    try {
      const options = { chunkChars: 4, slicedAboveChars: 20, yieldToMain, sliceMs: 8 };
      const at = 'é'.repeat(20);

      expectSameBytes(await encodeTextSliced(at, options), at);
      expect(yieldToMain).not.toHaveBeenCalled();
      const over = 'é'.repeat(21);

      expectSameBytes(await encodeTextSliced(over, options), over);
      expect(yieldToMain).toHaveBeenCalled();
    } finally {
      slow.mockRestore();
    }
  });

  it('a text over the real threshold of random characters', async () => {
    const next = random(7);
    const text = randomText(next, SLICED_ABOVE_CHARS + 1000);

    expectSameBytes(await encodeTextSliced(text, { yieldToMain: noYield }), text);
  });
});

describe('encodeTextSliced: giving the main thread back', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Every call of the clock costs `step` ms: a piece, and a copy of one, takes `step`. */
  function steppedClock(step: number): () => number {
    let clock = 0;

    vi.spyOn(performance, 'now').mockImplementation(() => {
      clock += step;

      return clock;
    });

    return () => clock;
  }

  it('a short text never gives the thread back, even when the clock says the slice is long over', async () => {
    steppedClock(1000);
    const yieldToMain = vi.fn(noYield);

    await encodeTextSliced('a'.repeat(SLICED_ABOVE_CHARS), { yieldToMain });
    expect(yieldToMain).not.toHaveBeenCalled();
  });

  it('a long text gives it back, and not after every piece', async () => {
    // a call of the clock is 1 ms; a piece has 2 calls (the check) apart: a slice of 8 ms is about 4 pieces
    steppedClock(1);
    const yieldToMain = vi.fn(noYield);
    const text = 'a'.repeat(400);

    await encodeTextSliced(text, { chunkChars: 10, slicedAboveChars: 0, sliceMs: 8, yieldToMain });
    const pieces = 40;

    expect(yieldToMain.mock.calls.length).toBeGreaterThan(2);
    expect(yieldToMain.mock.calls.length).toBeLessThan(pieces);
  });

  it('a slice that never reaches sliceMs gives nothing back', async () => {
    steppedClock(0.001);
    const yieldToMain = vi.fn(noYield);

    await encodeTextSliced('a'.repeat(400), {
      chunkChars: 10,
      slicedAboveChars: 0,
      sliceMs: 8,
      yieldToMain,
    });
    expect(yieldToMain).not.toHaveBeenCalled();
  });

  it('the time between two returns of the thread is a slice and a piece, not the text', async () => {
    // fake time: every call of the clock is 1 ms, so the check is the same on any machine and under any load
    const now = steppedClock(1);
    const sliceMs = 8;
    const text = 'a'.repeat(1000) + 'я'.repeat(1000) + '€'.repeat(1000);
    let since = now();
    let longest = 0;
    let given = 0;
    const yieldToMain = async () => {
      longest = Math.max(longest, now() - since);
      given += 1;
      since = now();
    };

    const bytes = await encodeTextSliced(text, {
      chunkChars: 10,
      slicedAboveChars: 0,
      yieldToMain,
      sliceMs,
    });

    longest = Math.max(longest, now() - since);
    expectSameBytes(bytes, text);
    expect(given).toBeGreaterThan(3000 / 10 / 8);
    expect(longest).toBeLessThanOrEqual(sliceMs + 2);
  });

  it('the threshold is 1 Mi characters: at 1048576 the text is encoded at once, one more is cut', async () => {
    steppedClock(1000);
    const yieldToMain = vi.fn(noYield);

    await encodeTextSliced('a'.repeat(1048576), { yieldToMain });
    expect(yieldToMain).not.toHaveBeenCalled();
    await encodeTextSliced('a'.repeat(1048577), { yieldToMain });
    expect(yieldToMain).toHaveBeenCalled();
  });
});

describe('orderedByKey', () => {
  it('runs the tasks of one key in the order of the calls, the slower first', async () => {
    const ordered = orderedByKey();
    const log: string[] = [];
    const slow = ordered('k', async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      log.push('slow');
    });
    const quick = ordered('k', async () => {
      log.push('quick');
    });

    await Promise.all([slow, quick]);
    expect(log).toEqual(['slow', 'quick']);
  });

  it('does not make different keys wait for each other', async () => {
    const ordered = orderedByKey();
    const log: string[] = [];
    const slow = ordered('a', async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      log.push('a');
    });
    const quick = ordered('b', async () => {
      log.push('b');
    });

    await Promise.all([slow, quick]);
    expect(log).toEqual(['b', 'a']);
  });

  it('starts the task of an idle key in the same turn', () => {
    const ordered = orderedByKey();
    let isStarted = false;

    void ordered('k', async () => {
      isStarted = true;
    });
    expect(isStarted).toBe(true);
  });

  it('a failed task rejects its caller and does not stop the next one', async () => {
    const ordered = orderedByKey();
    const failed = ordered('k', async () => {
      throw new Error('boom');
    });
    const next = ordered('k', async () => 'fine');

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('fine');
  });
});

describe('orderedByKey: settled', () => {
  it('is undefined for an idle key and never makes the caller wait for it', () => {
    const ordered = orderedByKey();

    expect(ordered.settled('k')).toBeUndefined();
  });

  it('resolves after the tasks called before it, failed or not, and not for a task called after', async () => {
    const ordered = orderedByKey();
    const log: string[] = [];
    const failing = ordered('k', async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      log.push('failing');

      throw new Error('boom');
    });

    void failing.catch(() => undefined);
    const waiting = ordered.settled('k')?.then(() => log.push('settled'));
    const later = ordered('k', async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      log.push('later');
    });

    await waiting;
    expect(log).toEqual(['failing', 'settled']);
    await later;
  });

  it('is undefined again once the chain has run out', async () => {
    const ordered = orderedByKey();

    await ordered('k', async () => undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(ordered.settled('k')).toBeUndefined();
  });
});

describe('pathKey', () => {
  it.each([
    ['/a/b', '/a/b'],
    ['//a//b', '/a/b'],
    ['/a/b/', '/a/b'],
    ['a/b', '/a/b'],
    ['/', '/'],
    ['', '/'],
    ['//', '/'],
    ['C:/a//b/', '/C:/a/b'],
  ])('%j is %j', (path, key) => {
    expect(pathKey(path)).toBe(key);
  });

  it('keeps a name that differs only in case or by a dot apart', () => {
    expect(pathKey('/a/B')).not.toBe(pathKey('/a/b'));
    expect(pathKey('/a/b.')).not.toBe(pathKey('/a/b'));
  });
});
