import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { serializeContracts, serializeContractsSliced } from './index';
import { perf500Contracts, randomContractsFile } from './test-support';

// The sliced text is the text of `serializeContracts`, byte for byte: the file on disk must not depend on how it
// was written (NFR-19). The clock is faked where a test counts slices: every read of it moves it by one millisecond.

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

function stepClock(stepMs: number): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += stepMs;

    return now;
  });
}

/** A fake `yieldToMain` that counts its calls. */
function counter() {
  const calls = { count: 0 };

  return {
    calls,
    yieldToMain: () => {
      calls.count += 1;

      return Promise.resolve();
    },
  };
}

function docWith(edges: unknown, extra: Record<string, unknown> = {}): ContractsFile {
  return { formatVersion: 1, schemaId: 'sch_1', edges, ...extra } as ContractsFile;
}

function entries(count: number): Record<string, unknown[]> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `e_${i + 1}`,
      [{ id: `c_${i + 1}`, form: 'http', method: 'GET', path: `/a/${i + 1}` }],
    ]),
  );
}

describe('serializeContractsSliced: the same bytes', () => {
  it('PERF500-C of S0: the text of serializeContracts, in slices of 8 ms', async () => {
    const doc = perf500Contracts();
    const expected = serializeContracts(doc);

    // control: the sample is the size S0 measured (about 14 MB), not a small stand-in
    expect(expected.length).toBeGreaterThan(12_000_000);
    expect(expected.length).toBeLessThan(16_000_000);

    stepClock(1);
    const { calls, yieldToMain } = counter();
    const text = await serializeContractsSliced(doc, { yieldToMain });

    expect(text === expected).toBe(true);
    // 700 edges, one millisecond per entry: a slice of 8 entries, 87 yields, the last 4 entries without one
    expect(calls.count).toBe(87);
  });

  it('50 random documents, with a yield after every entry and with the default slice', async () => {
    let withEdges = 0;
    let withUnknownForm = 0;

    for (let seed = 1; seed <= 50; seed++) {
      const doc = randomContractsFile(seed);
      const expected = serializeContracts(doc);

      if (Object.keys(doc.edges).length > 0) {
        withEdges += 1;
      }

      if (expected.includes('unknown-form')) {
        withUnknownForm += 1;
      }

      expect(
        await serializeContractsSliced(doc, { sliceMs: 0, yieldToMain: async () => {} }),
        `seed ${seed}`,
      ).toBe(expected);
      expect(await serializeContractsSliced(doc), `seed ${seed}`).toBe(expected);
    }

    // control: the sample met what the equality is about
    expect(withEdges).toBeGreaterThanOrEqual(40);
    expect(withUnknownForm).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ['no edges', docWith({})],
    ['one edge', docWith(entries(1))],
    ['an edge without contracts', docWith({ e_1: [] })],
    [
      'edge ids out of order, integer-like and non-ASCII',
      docWith({ e_b: [], '10': [], '9': [], Ё: [], e_a: [] }),
    ],
    [
      'an unknown top-level key, before and after the known ones',
      docWith(entries(3), { a_first: 1, z_last: [1, { b: 2, a: 3 }] }),
    ],
    ['an entry with an undefined value', docWith({ e_1: undefined, e_2: [] })],
    [
      'an edge entry that is not an array',
      docWith({ e_1: { not: 'a list' }, e_2: 'text', e_3: null }),
    ],
  ])('%s', async (_name, doc) => {
    const expected = serializeContracts(doc);

    expect(await serializeContractsSliced(doc, { sliceMs: 0, yieldToMain: async () => {} })).toBe(
      expected,
    );
  });

  it.each([
    ['edges is an array', []],
    ['edges is null', null],
    ['edges is a string', 'text'],
    ['edges is missing', undefined],
  ])('a damaged file kept as it came: %s', async (_name, edges) => {
    const doc = docWith(edges);
    const { calls, yieldToMain } = counter();

    expect(await serializeContractsSliced(doc, { sliceMs: 0, yieldToMain })).toBe(
      serializeContracts(doc),
    );
    expect(calls.count).toBe(0);
  });
});

describe('serializeContractsSliced: the slices', () => {
  it('gives the thread back after every 8 ms of work by default, between entries of edges', async () => {
    stepClock(1);
    const { calls, yieldToMain } = counter();

    await serializeContractsSliced(docWith(entries(20)), { yieldToMain });
    expect(calls.count).toBe(2); // after the 8th and the 16th entry
  });

  it('sliceMs sets the slice', async () => {
    stepClock(1);
    const { calls, yieldToMain } = counter();

    await serializeContractsSliced(docWith(entries(20)), { sliceMs: 4, yieldToMain });
    expect(calls.count).toBe(5);
  });

  it('does not yield when the work is shorter than a slice', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const { calls, yieldToMain } = counter();

    await serializeContractsSliced(docWith(entries(500)), { yieldToMain });
    expect(calls.count).toBe(0);
  });

  it('stays pending while the yield is pending, and finishes with the same text after it', async () => {
    stepClock(10);
    const doc = docWith(entries(3));
    let release = (): void => {};
    let first = true;
    let reached = (): void => {};
    const atFirstYield = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let settled = false;
    const done = serializeContractsSliced(doc, {
      yieldToMain: () => {
        if (!first) {
          return Promise.resolve();
        }

        first = false;
        reached();

        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    }).then((text) => {
      settled = true;

      return text;
    });

    await atFirstYield;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    release();
    expect(await done).toBe(serializeContracts(doc));
  });

  it('a rejected yield rejects the call; nothing is returned', async () => {
    stepClock(10);
    await expect(
      serializeContractsSliced(docWith(entries(2)), {
        yieldToMain: () => Promise.reject(new Error('stop')),
      }),
    ).rejects.toThrow('stop');
  });

  it('yields through setTimeout when there is no scheduler.yield', async () => {
    stepClock(10);
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const doc = docWith(entries(3));

    expect(await serializeContractsSliced(doc)).toBe(serializeContracts(doc));
    expect(timeout).toHaveBeenCalledTimes(3);
  });

  it('prefers scheduler.yield when the page has it', async () => {
    stepClock(10);
    const yielded = vi.fn(() => Promise.resolve());

    (globalThis as { scheduler?: unknown }).scheduler = { yield: yielded };
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const doc = docWith(entries(3));

    expect(await serializeContractsSliced(doc)).toBe(serializeContracts(doc));
    expect(yielded).toHaveBeenCalledTimes(3);
    expect(timeout).not.toHaveBeenCalled();
  });
});
