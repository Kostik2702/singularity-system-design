// @vitest-environment node
// Random numbers and contracts files, checked against the reference of the test.
import { describe, expect, it } from 'vitest';
import {
  parseContractsFile,
  serializeContracts,
  serializeContractsSliced,
} from '@/storage/serialization';
import { normalize, fileOf, round, kept } from './world';

// `mulberry32`: the same seed gives the same sample on every run
function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  const nextInteger = (max: number) => Math.floor(next() * max);

  return { nextInteger, pick: <Item>(xs: readonly Item[]): Item => xs[nextInteger(xs.length)]! };
}

type Random = ReturnType<typeof createRandom>;

function randomNumber(random: Random): string {
  const digits = (length: number) => Array.from({ length }, () => random.nextInteger(10)).join('');
  const sign = random.pick(['', '', '-']);
  const zeros = '0'.repeat(random.nextInteger(30));
  const exponent =
    random.pick(['e', 'E']) + random.pick(['', '+', '-']) + '0'.repeat(random.nextInteger(4));

  switch (random.nextInteger(9)) {
    case 0: // Around 2^53 and its multiples
      return `${sign}${(1n << BigInt(53 + random.nextInteger(12))) + BigInt(random.nextInteger(9) - 4)}`;
    case 1: // Subnormal
      return `${sign}${1 + random.nextInteger(9)}.${digits(1 + random.nextInteger(20))}e-${300 + random.nextInteger(30)}`;
    case 2: // Near the overflow
      return `${sign}1.79769313486231${digits(1 + random.nextInteger(8))}${random.pick(['e', 'E+'])}${306 + random.nextInteger(4)}`;
    case 3: // Zeros at the ends
      return `${sign}${1 + random.nextInteger(999)}${zeros}.${zeros}${random.pick(['', digits(3)])}0`;
    case 4: // Zero in any spelling
      return `${sign}0${random.pick(['', `.${zeros}0`])}${random.pick(['', `${exponent}${random.nextInteger(500)}`])}`;
    case 5: // What the app writes itself, spelled in its way and in others
      return random.pick([
        (value: number) => String(value),
        (value: number) => value.toExponential(),
        (value: number) => value.toExponential(16 + random.nextInteger(8)),
        (value: number) => value.toPrecision(17 + random.nextInteger(20)),
      ])(
        Number(
          `${sign}${1 + random.nextInteger(9)}.${digits(random.nextInteger(17))}e${random.nextInteger(60) - 30}`,
        ),
      );
    case 6: // A small fraction with zeros in front
      return `${sign}0.${zeros}${digits(1 + random.nextInteger(25))}`;
    case 7:
      return `${sign}${1 + random.nextInteger(9)}${digits(random.nextInteger(30))}${random.pick(['', `.${digits(1 + random.nextInteger(20))}`])}`;
    default:
      return `${sign}${1 + random.nextInteger(9)}${random.pick(['', `.${digits(1 + random.nextInteger(20))}`])}${exponent}${random.nextInteger(420)}`;
  }
}

/** A text of a string or a key, spelled at random; the same letters are likely to look like a number or an escape. */
function randomText(random: Random): string {
  const bits = ['1e400', '-0', '12345678901234567890', '\\\\', '\\"', '\\u0022', '\\u005c', '\\/'];
  const more = [
    '\\n',
    '\\ud800',
    '😀',
    '\\ud83d\\ude00',
    ' ',
    '{',
    '}',
    '[',
    ':',
    ',',
    'ключ',
    'a',
  ];

  return `"${Array.from({ length: random.nextInteger(6) }, () => random.pick([...bits, ...more])).join('')}"`;
}

/**
 * A random value: `text` as another program could spell it, `canonical` as the app must write it at `depth`.
 * The two are built side by side, so nothing here parses JSON the way the code under test does.
 */
function randomValue(random: Random, depth: number): { text: string; canonical: string } {
  const space = () => random.pick(['', '', ' ', '\n', '\r\n', '\t', '  ']);
  const pad = '  '.repeat(depth + 1);
  const end = '  '.repeat(depth);
  const kind = depth > 7 ? random.nextInteger(5) : random.nextInteger(9);

  if (kind < 3) {
    const number = randomNumber(random);

    return { text: number, canonical: kept(number) };
  }

  if (kind === 3) {
    const text = randomText(random);

    return { text, canonical: JSON.stringify(JSON.parse(text)) };
  }

  if (kind === 4) {
    const text = random.pick(['true', 'false', 'null']);

    return { text, canonical: text };
  }

  const items = Array.from({ length: random.nextInteger(5) }, () => randomValue(random, depth + 1));

  if (kind < 7) {
    return {
      text: `[${space()}${items.map((item) => item.text).join(`${space()},${space()}`)}${space()}]`,
      canonical:
        items.length === 0
          ? '[]'
          : `[\n${items.map((item) => pad + item.canonical).join(',\n')}\n${end}]`,
    };
  }

  // The last letter of a key is never an escape: JSON.parse of Node 24 alone can read the key `"k\n"` as `k\`.
  const spelled = items.map((item) => [`${randomText(random).slice(0, -1)}z"`, item] as const);
  const keyed = new Map(spelled.map(([key, item]) => [JSON.parse(key) as string, item]));
  const sorted = [...keyed.keys()].sort();

  return {
    text: `{${space()}${spelled
      .map(([key, item]) => `${key}${space()}:${space()}${item.text}`)
      .join(`${space()},${space()}`)}${space()}}`,
    canonical:
      keyed.size === 0
        ? '{}'
        : `{\n${sorted
            .map((key) => `${pad}${JSON.stringify(key)}: ${keyed.get(key)!.canonical}`)
            .join(',\n')}\n${end}}`,
  };
}

const RUNS = Number(process.env['SSD838_RUNS'] ?? 1500);
const SEED = Number(process.env['SSD838_SEED'] ?? 838);

describe('random files against the reference of the test', () => {
  it('each number is written, no more and no fewer keep their characters', () => {
    const random = createRandom(SEED);
    const list = Array.from({ length: RUNS * 4 }, () => randomNumber(random));
    const { written } = round({ form: 'soap', id: 's', x: list.map(normalize) });

    expect(written).toBe(
      fileOf('s', { e: [{ form: 'soap', id: 's', x: list.map((text) => normalize(kept(text))) }] }),
    );
    // Controls: the sample has many of both kinds
    const same = list.filter((text) => kept(text) === text && String(Number(text)) !== text).length;

    expect(same).toBeGreaterThan(RUNS);
    expect(list.length - same).toBeGreaterThan(RUNS / 2);
  });

  it('a whole file: any value, any spacing, a BOM, in one piece and in slices, twice', async () => {
    const random = createRandom(SEED + 1);

    for (let i = 0; i < RUNS; i++) {
      const sample = randomValue(random, 4);
      const top = randomValue(random, 1);
      const text =
        `${random.pick(['', '\uFEFF'])}${random.pick(['', ' ', '\r\n'])}{"x":${top.text},"edges":{"e":[{"x":${sample.text},` +
        `"id":"s","form":"soap"}]},"schemaId":"s","formatVersion":1}${random.pick(['', '\n'])}`;
      const expected = `{
  "formatVersion": 1,
  "schemaId": "s",
  "edges": {
    "e": [
      {
        "form": "soap",
        "id": "s",
        "x": ${sample.canonical}
      }
    ]
  },
  "x": ${top.canonical}
}
`;
      const read = parseContractsFile(text);

      if (!read.ok) {
        throw new Error(`${text}\n${JSON.stringify(read.errors)}`);
      }

      expect(serializeContracts(read.data), text).toBe(expected);
      expect(await serializeContractsSliced(read.data, { sliceMs: i % 2 }), text).toBe(expected);
      const again = parseContractsFile(expected);

      expect(again.ok && serializeContracts(again.data), text).toBe(expected);
    }
  });
});
