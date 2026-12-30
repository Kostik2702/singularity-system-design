// The time to read a contracts file grows no faster than the file. The page reads with the module the dev server gives,
// so nothing but the read is in the number.
import { expect, test } from '@playwright/test';

const MODULE = '/src/storage/serialization/index.ts';
/** The median of the doubled file against the median of the file. */
const LIMIT = 2.5;

type Kind = 'escapes' | 'contracts' | 'numbers' | 'digits';
/** `reads` of one sample: a file read in less than a millisecond is read many times, the clock has steps of 0.1 ms. */
const CASES: { kind: Kind; name: string; chars: number; reads: number }[] = [
  { kind: 'escapes', name: 'a text of 8 MB of \\n and \\"', chars: 8_000_000, reads: 1 },
  { kind: 'contracts', name: 'contracts of 12 MB', chars: 12_000_000, reads: 1 },
  // Not 100 thousand: the step from there to 200 thousand costs up to 2.4 times when the garbage collector has one
  // thread, the doublings after it cost 1.9. The pair of this case is 200 and 400 thousand.
  { kind: 'numbers', name: '200 thousand dangerous numbers', chars: 4_000_000, reads: 1 },
  { kind: 'digits', name: 'a number of 200 thousand digits', chars: 200_000, reads: 40 },
];

function median(values: readonly number[]): number {
  return [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)]!;
}

/** Runs in the page: the file of the kind `what` and the same file twice as big. */
function makeTexts(what: Kind): string[] {
  const file = (list: string) => `{"formatVersion":1,"schemaId":"s","edges":{"e":[${list}]}}`;
  const soap = (literal: string) => file(`{"form":"soap","id":"s","x":${literal}}`);
  const contract = (i: number) =>
    `{"id":"c${i}","form":"http","title":"Contract ${i}","description":"${'text \\"q\\" '.repeat(20)}",` +
    `"method":"GET","path":"/a/${i}","responses":[{"id":"r","status":200}],"future":{"a":[1,2.5,3]}}`;
  const make = (scale: number): string => {
    switch (what) {
      case 'escapes':
        return soap(`"${'\\n\\"'.repeat(2_097_152 * scale)}"`);
      case 'contracts': {
        const list: string[] = [];

        for (let i = 0, size = 0; size < 12_000_000 * scale; i++) {
          list.push(contract(i));
          size += list[i]!.length + 1;
        }

        return file(list.join(','));
      }

      case 'numbers':
        return soap(
          `[${Array<string>(200_000 * scale)
            .fill('12345678901234567890')
            .join(',')}]`,
        );
      default:
        return soap(`1.${'0'.repeat(200_000 * scale - 2)}1`);
    }
  };

  return [make(1), make(2)];
}

/** Runs in the page: times the two files in turn, five samples each after a warm-up one. */
async function timeReads([url, texts, count]: readonly [string, string[], number]) {
  const { parseContractsFile } = (await import(/* @vite-ignore */ url)) as {
    parseContractsFile: (text: string) => { ok: boolean };
  };
  const times: [number[], number[]] = [[], []];
  let ok = true;

  for (let i = 0; i <= 5; i++) {
    for (const textIndex of [0, 1] as const) {
      const startedAt = performance.now();

      for (let repeat = 0; repeat < count; repeat++) {
        ok = parseContractsFile(texts[textIndex]!).ok && ok;
      }

      if (i > 0) {
        times[textIndex].push(performance.now() - startedAt);
      }

      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return { ok, sizes: texts.map((text) => text.length), times };
}

for (const { kind, name, chars, reads } of CASES) {
  test(`S-16 ${name}: twice the file, at most ${LIMIT} times the time`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    const series = async () => {
      const texts = await page.evaluateHandle(makeTexts, kind);
      const result = await page.evaluate(timeReads, [MODULE, texts, reads] as const);

      await texts.dispose();

      return result;
    };

    const first = await series();

    // preconditions: both were read, the first is as big as the scenario says, the second is twice that
    expect(first.ok).toBe(true);
    expect(first.sizes[0]).toBeGreaterThan(chars);
    expect(first.sizes[1]! / first.sizes[0]!).toBeCloseTo(2, 1);
    const times = first.times;
    const ratio = () => median(times[1]) / median(times[0]);

    if (ratio() > LIMIT) {
      const second = await series();

      times[0].push(...second.times[0]);
      times[1].push(...second.times[1]);
    }

    console.log(
      `S-16 ${kind} x${reads}: ${median(times[0]).toFixed(1)} -> ${median(times[1]).toFixed(1)} ms, ratio ${ratio().toFixed(2)}`,
    );
    expect(ratio()).toBeLessThanOrEqual(LIMIT);
  });
}
