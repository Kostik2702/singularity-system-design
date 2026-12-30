// @vitest-environment node
import { toExactDecimal } from '@tests/storage/support';
import { DANGEROUS } from './documents';

// Random files: the text of a file and the text the app must write are built side by side.

export function plain(text: string): string {
  return JSON.stringify(Number(text));
}

export function isDangerous(text: string): boolean {
  return plain(text) === 'null' || toExactDecimal(plain(text)) !== toExactDecimal(text);
}

/** Mulberry32: the same seed gives the same files. */
export function createRandom(seed: number) {
  let state = seed;
  const nextInteger = (max: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * max);
  };

  return { nextInteger, pick: <Item>(xs: readonly Item[]): Item => xs[nextInteger(xs.length)]! };
}

type Random = ReturnType<typeof createRandom>;

const EDGE_NUMBERS = [
  ...DANGEROUS,
  '9007199254740992',
  '9007199254740991',
  '1.7976931348623157e308',
  '1.7976931348623159e308',
  '5e-324',
  '2e-324',
  '0.1000000000000000055',
  '1E400',
  '-0.0',
  '-0e5',
  '0e999',
  '1.0',
  '1E5',
  '1e23',
  '100000000000000000000',
  '3.0000000000000000001',
];

export function randomNumber(random: Random): string {
  if (random.nextInteger(3) === 0) {
    return random.pick(EDGE_NUMBERS);
  }

  const digits = (length: number) => Array.from({ length }, () => random.nextInteger(10)).join('');
  const whole = random.pick(['0', `${1 + random.nextInteger(9)}${digits(random.nextInteger(22))}`]);
  const fraction = random.pick(['', '', `.${digits(1 + random.nextInteger(22))}`]);
  const power = random.pick([
    '',
    '',
    '',
    `${random.pick(['e', 'E'])}${random.pick(['', '+', '-'])}${random.nextInteger(330)}`,
  ]);

  return `${random.pick(['', '', '-'])}${whole}${fraction}${power}`;
}

/** `text` as another program could spell it, `canonical` as the app must write it. */
export interface Spelled {
  text: string;
  canonical: string;
}

export function same(text: string): Spelled {
  return { text, canonical: text };
}

export function string(value: string): Spelled {
  return same(JSON.stringify(value));
}

export interface Kit {
  random: Random;
  /** A number of a place the app does not know. */
  foreign: () => Spelled;
  dangerous: number;
}

function space(random: Random) {
  return random.pick(['', '', '', ' ', '\n', '\r\n', '\t ']);
}

/** Keys that mean something at other places of the format, keys like numbers, prototype names. */
const KEYS = [
  'x',
  'y',
  'contractCount',
  'formatVersion',
  'waypoints',
  'nodes',
  'edges',
  'layout',
  'props',
  'id',
  'schemas',
  '10',
  '9',
  '0',
  '12345678901234567890',
  '1e400',
  'constructor',
  'toString',
  'length',
  'Ключ',
  'a b',
  'q"\\',
];

/** `known` are in the order of the format, the rest follow by code units; `gone` is in the file and not written. */
interface ObjectKeys {
  known: [string, Spelled][];
  unknown: [string, Spelled][];
  gone?: [string, Spelled][];
}

export function object(
  { random }: Kit,
  depth: number,
  { known, unknown, gone = [] }: ObjectKeys,
): Spelled {
  const members: [string, Spelled][] = [];

  for (const member of [...known, ...unknown, ...gone]) {
    members.splice(random.nextInteger(members.length + 1), 0, member);
  }

  // A repeat of a key before the one that counts
  if (members.length > 0 && random.nextInteger(4) === 0) {
    const at = random.nextInteger(members.length);
    const other = random.pick(['1e400', '7', '"text"', '[-0]', '{"x":1e400}']);

    members.splice(random.nextInteger(at + 1), 0, [members[at]![0], same(other)]);
  }

  const spelledKey = (key: string) =>
    random.nextInteger(8) === 0 && /^[a-z]/.test(key)
      ? `"\\u${key.charCodeAt(0).toString(16).padStart(4, '0')}${JSON.stringify(key).slice(2)}`
      : JSON.stringify(key);
  const written = [...known, ...unknown.sort(([first], [second]) => (first < second ? -1 : 1))];
  const pad = '  '.repeat(depth + 1);
  const body = written.map(([key, value]) => `${pad}${JSON.stringify(key)}: ${value.canonical}`);

  return {
    text: `{${space(random)}${members
      .map(
        ([key, member]) =>
          `${spelledKey(key)}${space(random)}:${space(random)}${member.text}${space(random)}`,
      )
      .join(`,${space(random)}`)}}`,
    canonical: body.length === 0 ? '{}' : `{\n${body.join(',\n')}\n${'  '.repeat(depth)}}`,
  };
}

export function list({ random }: Kit, depth: number, items: Spelled[]): Spelled {
  const pad = '  '.repeat(depth + 1);

  return {
    text: `[${space(random)}${items.map((item) => item.text).join(`${space(random)},${space(random)}`)}${space(random)}]`,
    canonical:
      items.length === 0
        ? '[]'
        : `[\n${items.map((item) => pad + item.canonical).join(',\n')}\n${'  '.repeat(depth)}]`,
  };
}

function anyValue(kit: Kit, depth: number, level = 0): Spelled {
  const { random } = kit;
  const kind = random.nextInteger(level > 2 ? 6 : 10);

  if (kind < 4) {
    return kit.foreign();
  }

  if (kind === 4) {
    return string(
      random.pick(['1e400', '{"n": 12345678901234567890}', '\\', '"', '\u0000n', '-0', '{\n']),
    );
  }

  if (kind === 5) {
    return same(random.pick(['true', 'false', 'null']));
  }

  if (kind < 8) {
    return list(
      kit,
      depth,
      Array.from({ length: random.nextInteger(4) }, () => anyValue(kit, depth + 1, level + 1)),
    );
  }

  return object(kit, depth, {
    known: [],
    unknown: foreignKeys(kit, depth, { own: [], level: level + 1 }),
  });
}

/** Up to three keys the object does not know, `own` are the ones it does. */
export function foreignKeys(
  kit: Kit,
  depth: number,
  { own, level = 0 }: { own: readonly string[]; level?: number },
): [string, Spelled][] {
  const keys = new Set(
    Array.from({ length: kit.random.nextInteger(4) }, () => kit.random.pick(KEYS)),
  );

  return [...keys]
    .filter((key) => !own.includes(key))
    .map((key) => [key, anyValue(kit, depth + 1, level)]);
}

export function coordinate(kit: Kit): Spelled {
  let text = randomNumber(kit.random);

  while (plain(text) === 'null') {
    text = randomNumber(kit.random);
  }

  return { text, canonical: plain(text) };
}
