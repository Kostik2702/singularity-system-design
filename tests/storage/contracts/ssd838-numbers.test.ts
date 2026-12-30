// @vitest-environment node
// A contracts file keeps every number the app cannot hold. Texts are compared, as `JSON.parse` loses such numbers;
// they are built by an indenter of the test and exact decimal arithmetic, never by the code under test.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { describeContract } from '@/model/contracts/describe';
import {
  CONTRACT_FORM_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
} from '@/model/contracts/keys';
import { readContract } from '@/model/contracts/read';
import { queueGroupOf } from '@/model/contracts/queue';
import { createContractsMarkdown } from '@/export/contracts/render';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  openProject,
  saveSchema,
} from '@/storage/projects';
import {
  parseContractsFile,
  parseProjectFile,
  parseSchemaFile,
  serializeContracts,
  serializeContractsSliced,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';

type Json = Record<string, unknown>;

/** A number as it is spelled in the file: stands in a document of the test until `pretty` takes its quotes off. */
function normalize(text: string): string {
  return `§${text}§`;
}

const DANGEROUS = [
  '12345678901234567890',
  '9007199254740993',
  '0.1234567890123456789',
  '1e400',
  '-1e400',
  '1e-400',
  '-0',
];

/** `n0`…`n6`, a number under each key. */
function numbers(): Json {
  return Object.fromEntries(DANGEROUS.map((literal, i) => [`n${i}`, normalize(literal)]));
}

function deep(): Json {
  return { list: [[{ inner: DANGEROUS.map(normalize) }]] };
}

/** The canonical text: 2 spaces, LF; the keys must be given in the order of the file. */
function pretty(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2).replace(/"§([^"§]*)§"/g, '$1')}\n`;
}

const NEIGHBOUR = {
  id: 'cn',
  form: 'http',
  title: 'Сосед',
  description: 'old',
  method: 'GET',
  path: '/n',
};

/** Every name the mark could be seen by. */
function expectNoMark(text: string) {
  expect(text).not.toContain('\\u0000');
  expect(text).not.toContain('\u0000');
  expect(text).not.toContain('[object Object]');
}

async function openWorld(textOf: ((schemaId: string) => string) | null) {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const made = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));

  project = made.project;
  const beta = unwrap(await createSchema({ adapter: storage, project }, 'Beta'));

  project = beta.project;
  const id = made.schema.id;
  const edge = (key: string, type: string, { from, to }: { from: string; to: string }) => ({
    id: key,
    type,
    from: { node: from },
    to: { node: to },
  });
  const edges = [
    edge('e1', 'http', { from: 'a', to: 'b' }),
    edge('e2', 'http', { from: 'b', to: 'c' }),
    edge('q1', 'async', { from: 'a', to: 'q' }),
    edge('q2', 'async', { from: 'q', to: 'b' }),
    edge('q3', 'async', { from: 'q', to: 'c' }),
  ];
  const nodes = ['a', 'b', 'c'].map((key) => ({ id: key, type: 'service', name: key }));
  const schema = blankSchema({
    id,
    name: 'Alpha',
    nodes: [...nodes, { id: 'q', type: 'queue', name: 'Queue' }],
    edges,
    layout: {
      nodes: Object.fromEntries(['a', 'b', 'c', 'q'].map((key, i) => [key, { x: i * 200, y: 0 }])),
      edges: {},
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema));
  const entry = project.manifest.schemas.find((listedEntry) => listedEntry.id === id)!;
  const contractsPath = storage.join(project.dir, contractsFileOf(entry.file));
  const text = textOf === null ? null : textOf(id);

  if (text !== null) {
    await storage.writeText(contractsPath, text);
  }

  const start = async () => {
    const session = createProjectSession({
      storage,
      initial: unwrap(await openProject(storage, project.dir)),
      isAutosaveOn: () => false,
      onLeave: () => {},
    });

    session.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    return session;
  };

  let session = await start();
  const open = () => session.getSnapshot().session!;
  const store = () => open().store.getState();

  type Command = Parameters<ReturnType<typeof store>['dispatch']>[0];
  const world = {
    id,
    betaId: beta.schema.id,
    text,
    contractsPath,
    storage,
    open,
    store,
    select: (key: string) => session.select(key),
    enter: () => open().contracts.enter(),
    phase: () => store().contracts,
    doc: (): ContractsFile => {
      const phase = store().contracts;

      if (phase.kind !== 'ready') {
        throw new Error(JSON.stringify(phase));
      }

      return phase.doc;
    },
    do: (command: Command) => store().dispatch(command),
    set: (
      { edgeId, contractId }: { edgeId: string; contractId: string },
      key: string,
      value: string,
    ) => store().dispatch({ type: 'setContractValue', edgeId, contractId, path: [key], value }),
    save: () => open().persistence.save(),
    disk: (path = contractsPath) => storage.readText(path),
    copies: async () =>
      (await storage.list(storage.join(project.dir, 'schemas')))
        .map((listedEntry) => listedEntry.name)
        .filter((name) => name.endsWith('.bak.json'))
        .map((name) => storage.join(project.dir, `schemas/${name}`)),
    moveNode: (x: number) => store().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x, y: 9 }] }),
    /** The project closed and opened again. */
    reopen: async () => {
      session = await start();
    },
  };

  return world;
}

function fileOf(id: string, edges: Record<string, unknown[]>, top: Json = {}): string {
  return pretty({ formatVersion: 1, schemaId: id, edges, ...top });
}

function http(id: string, extra: Json = {}): Json {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/a',
    ...extra,
  };
}

/** The neighbour on `e1`, the contracts of the case on `e2`. */
function withNeighbour(contracts: unknown[], top: Json = {}) {
  return (id: string) => fileOf(id, { e1: [NEIGHBOUR], e2: contracts }, top);
}

function editNeighbour(text: string): string {
  return text.replace('"description": "old"', '"description": "new"');
}

describe('S-1, S-8: an edit of the neighbour changes nothing else in the file', () => {
  const field = (extra: Json) => ({ id: 'f', name: 'n', type: 'string', ...extra });
  const PLACES: [string, unknown[], Json?][] = [
    ['keys of a contract of the form «soap»', [{ form: 'soap', id: 's', ...numbers() }]],
    ['a list in a list in an object of «soap»', [{ a: deep(), form: 'soap', id: 's' }]],
    ['an unknown key of an HTTP contract with a broken body', [http('h', { body: 7, x: deep() })]],
    ['an unknown key of a good HTTP contract', [http('h', { ...numbers(), x: deep() })]],
    [
      'an unknown key of a field, a response and the responsibility',
      [
        {
          id: 'h',
          form: 'http',
          responsibility: { from: 'one', to: 'two', ...numbers() },
          method: 'GET',
          path: '/a',
          body: [field(numbers())],
          responses: [{ id: 'r', status: 200, body: [field(deep())], ...numbers() }],
        },
      ],
    ],
    ['unknown keys of the root', [http('h')], { ...numbers(), x: deep() }],
    ['the list of the edge, in the place of a contract', DANGEROUS.map(normalize)],
  ];

  it.each(PLACES)('%s', async (_name, contracts, top) => {
    const world = await openWorld(withNeighbour(contracts, top));

    for (const literal of DANGEROUS) {
      expect(world.text).toMatch(new RegExp(`[ ]${literal.replace('.', '\\.')}[,\n]`));
    }

    await world.enter();
    expect(world.open().persistence.hasSettledContracts()).toBe(true);
    await world.save();
    expect(await world.disk()).toBe(world.text);
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
    // the second round: the file the app wrote is read and written again
    await world.reopen();
    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'old');
    await world.save();
    expect(await world.disk()).toBe(world.text);
  });

  it('S-8: texts and keys that look like numbers or end with a backslash stay as they are, in the six forms', async () => {
    const example = '{"a": 12345678901234567890, "b": "\\\\"}';
    const odd = { '12345678901234567890': '1e400', z: 'ends with \\', zz: 'a "-0" \\"1e400' };
    const list = [
      http('h', { example, ...odd }),
      { id: 'g', form: 'grpc', service: 'S', method: 'M', call: 'unary', ...odd },
      { id: 'w', form: 'websocket', message: { name: 'm', direction: 'forward', example }, ...odd },
      { id: 'a', form: 'async', name: 'm', direction: 'forward', example, ...odd },
      { id: 'd', form: 'data', operation: 'read', object: 'o', example, ...odd },
      { id: 'x', form: 'generic', operation: 'o', inputExample: example, ...odd },
    ];
    const world = await openWorld(withNeighbour(list));
    const before = await world.disk();

    await world.enter();
    expect(world.doc().edges['e2']!.map((contract) => readContract(contract).isKnown)).toEqual(
      list.map(() => true),
    );
    await world.save();
    expect(await world.disk()).toBe(before);
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(before));
  });
});

/** Every known key of every form and of every part filled, so that each place of a contract can be tried. */
const FULL: Record<string, Json> = (() => {
  const field = (id: string) => ({
    id,
    name: 'n',
    type: 'string',
    required: true,
    description: 'd',
  });
  const base = (form: string) => ({
    id: 'c',
    form,
    title: 't',
    description: 'd',
    responsibility: { from: 'f', to: 't' },
  });
  const codes = [{ id: 'k', code: '1', description: 'd' }];
  const part = { message: 'M', fields: [field('gf')], example: '{}' };

  return {
    http: {
      ...base('http'),
      method: 'GET',
      path: '/a',
      pathParams: [field('a')],
      query: [field('b')],
      headers: [field('c')],
      contentType: 'x',
      body: [field('d')],
      example: '{}',
      responses: [
        {
          id: 'r',
          status: 200,
          description: 'd',
          headers: [field('e')],
          body: [field('f')],
          example: '{}',
        },
      ],
    },
    grpc: {
      ...base('grpc'),
      service: 'S',
      method: 'M',
      call: 'unary',
      metadata: [field('a')],
      request: part,
      response: part,
      errors: [{ id: 'k', status: 'NOT_FOUND', description: 'd' }],
    },
    websocket: {
      ...base('websocket'),
      path: '/w',
      message: { name: 'm', direction: 'forward', fields: [field('a')], example: '{}' },
      replies: [
        {
          id: 'r',
          name: 'm',
          direction: 'backward',
          when: 'w',
          fields: [field('b')],
          example: '{}',
        },
      ],
      errors: codes,
    },
    async: {
      ...base('async'),
      name: 'm',
      channel: 'c',
      direction: 'forward',
      headers: [field('a')],
      payload: [field('b')],
      example: '{}',
      errors: codes,
    },
    data: {
      ...base('data'),
      operation: 'read',
      object: 'o',
      condition: [field('a')],
      conditionText: 't',
      data: [field('b')],
      result: [field('c')],
      example: '{}',
      errors: codes,
      consistency: 'c',
    },
    generic: {
      ...base('generic'),
      operation: 'o',
      input: [field('a')],
      inputExample: '{}',
      output: [field('b')],
      outputExample: '{}',
      errors: codes,
    },
  };
})();

type Step = string | number;

/** The path of every value inside `value`, the parts and the leaves. */
function placesOf(value: unknown, path: Step[] = []): Step[][] {
  if (typeof value !== 'object' || value === null) {
    return path.length === 0 ? [] : [path];
  }

  const inner = Object.keys(value).flatMap((key) =>
    placesOf((value as Json)[key], [...path, Array.isArray(value) ? Number(key) : key]),
  );

  return path.length === 0 ? inner : [path, ...inner];
}

function replaced(value: Json, path: readonly Step[], by: unknown): Json {
  const copy = structuredClone(value);
  let at: Json = copy;

  for (const step of path.slice(0, -1)) {
    at = at[step] as Json;
  }

  at[path[path.length - 1]!] = by;

  return copy;
}

/** The first contract of `e` after a read, and the text of the file after a write. */
function round(contract: unknown): { contract: unknown; written: string; file: string } {
  const file = fileOf('s', { e: [contract] });
  const read = parseContractsFile(file);

  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }

  return { contract: read.data.edges['e']![0], written: serializeContracts(read.data), file };
}

describe('S-2: a number in the place of a known part', () => {
  it('the sample fills every key of every form and part', () => {
    for (const form of CONTRACT_FORM_KEYS) {
      expect(Object.keys(FULL[form]!).sort()).toEqual([...CONTRACT_FORM_WRITE_KEYS[form]].sort());
      expect(round(FULL[form]).written).toBe(round(FULL[form]).file);
    }

    const grpc = FULL['grpc']!['request'] as Json;

    expect(Object.keys(grpc).sort()).toEqual([...CONTRACT_PART_KEYS.grpcPart].sort());
    const response = (FULL['http']!['responses'] as Json[])[0]!;

    expect(Object.keys(response).sort()).toEqual([...CONTRACT_PART_KEYS.httpResponse].sort());
  });

  it.each(CONTRACT_FORM_KEYS)(
    '%s: at any place inside, any number: a damaged contract, read-only, the number is in its place',
    (form) => {
      const places = placesOf(FULL[form]);

      expect(places.length).toBeGreaterThan(15);
      expect(readContract(round(FULL[form]).contract).isKnown).toBe(true);

      for (const place of places) {
        for (const literal of ['1e400', '-0', '12345678901234567890']) {
          const { contract, written, file } = round(
            replaced(FULL[form]!, place, normalize(literal)),
          );
          const where = `${place.join('.')} = ${literal}`;
          const read = readContract(contract);

          expect(read.isKnown, where).toBe(false);
          expect(describeContract(read, 'http').flags.isUnknownForm, where).toBe(true);

          // a contract whose `form` is the number has no form: all its keys are written by code units
          if (place[0] === 'form') {
            expect(written, where).toContain(`"form": ${literal},`);
          } else {
            expect(written, where).toBe(file);
          }

          expectNoMark(written);
        }
      }
    },
  );

  it('the neighbour is edited, the damaged contract keeps its number and refuses to be a form', async () => {
    const list = [
      { id: 'w', form: 'websocket', message: normalize('1e400') },
      { id: 'g', form: 'grpc', service: 'S', method: 'M', call: 'unary', request: normalize('-0') },
      { id: 'h1', form: 'http', responsibility: normalize('1e400'), method: 'GET', path: '/a' },
      http('h2', { body: [normalize('12345678901234567890')] }),
      http('h3', { responses: [{ id: 'r', status: normalize('12345678901234567890') }] }),
    ];
    const world = await openWorld(withNeighbour(list));

    await world.enter();
    expect(world.doc().edges['e2']!.map((contract) => readContract(contract).isKnown)).toEqual(
      list.map(() => false),
    );
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
  });
});

// The value of a number text, exactly: `digits` without zeros at the end times ten to the power.
function decimal(text: string): string {
  const [, sign, whole, fraction = '', power = '0'] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(text)!;
  let digits = BigInt(whole! + fraction);

  if (digits === 0n) {
    return `${sign}0`;
  }

  let exponent = BigInt(power) - BigInt(fraction.length);

  while (digits % 10n === 0n) {
    digits /= 10n;
    exponent += 1n;
  }

  return `${sign}${digits}e${exponent}`;
}

/** The characters of the file, unless the app writes the same decimal value. */
function kept(text: string): string {
  const written = JSON.stringify(Number(text));

  return written !== 'null' && decimal(written) === decimal(text) ? written : text;
}

describe('S-3: which numbers keep their characters', () => {
  it.each([
    ['4.9e-324', '4.9e-324'],
    ['1.7976931348623159e308', '1.7976931348623159e308'],
    ['0.1000000000000000055', '0.1000000000000000055'],
    ['-0.0', '-0.0'],
    ['1E400', '1E400'],
    ['9007199254740992', '9007199254740992'],
    ['100000000000000000000', '100000000000000000000'],
    ['5e-324', '5e-324'],
    ['1e23', '1e+23'],
    ['1.50e2', '150'],
    ['1.0', '1'],
    ['0e999999999', '0'],
  ])('%s -> %s', (before, after) => {
    expect(kept(before)).toBe(after); // the reference of the random check agrees with the table of the ticket
    const rowOf = (value: string) => ({ form: 'soap', id: 's', x: normalize(value) });

    expect(round(rowOf(before)).written).toBe(fileOf('s', { e: [rowOf(after)] }));
  });
});

// mulberry32: the same seed gives the same sample on every run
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
    case 0: // around 2^53 and its multiples
      return `${sign}${(1n << BigInt(53 + random.nextInteger(12))) + BigInt(random.nextInteger(9) - 4)}`;
    case 1: // subnormal
      return `${sign}${1 + random.nextInteger(9)}.${digits(1 + random.nextInteger(20))}e-${300 + random.nextInteger(30)}`;
    case 2: // near the overflow
      return `${sign}1.79769313486231${digits(1 + random.nextInteger(8))}${random.pick(['e', 'E+'])}${306 + random.nextInteger(4)}`;
    case 3: // zeros at the ends
      return `${sign}${1 + random.nextInteger(999)}${zeros}.${zeros}${random.pick(['', digits(3)])}0`;
    case 4: // zero in any spelling
      return `${sign}0${random.pick(['', `.${zeros}0`])}${random.pick(['', `${exponent}${random.nextInteger(500)}`])}`;
    case 5: // what the app writes itself, spelled in its way and in others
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
    case 6: // a small fraction with zeros in front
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
  it('each number is written by G-7, no more and no fewer keep their characters', () => {
    const random = createRandom(SEED);
    const list = Array.from({ length: RUNS * 4 }, () => randomNumber(random));
    const { written } = round({ form: 'soap', id: 's', x: list.map(normalize) });

    expect(written).toBe(
      fileOf('s', { e: [{ form: 'soap', id: 's', x: list.map((text) => normalize(kept(text))) }] }),
    );
    // controls: the sample has many of both kinds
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

describe('S-4, S-5, S-6: the operations carry the numbers', () => {
  const extra = () => ({ future: normalize(DANGEROUS[0]!), futureList: DANGEROUS.map(normalize) });
  const MESSAGE = {
    id: 'm1',
    form: 'async',
    description: 'same',
    name: 'Made',
    channel: 'ch',
    direction: 'forward',
  };
  const copyId = 'copy';

  const duplicated = [
    ['soap', 'e2', { form: 'soap', ...extra(), id: 's', title: 'T' }, { title: 'T (c)' }],
    ['HTTP', 'e2', http('h', extra()), {}],
    ['a message of a queue', 'q1', { ...MESSAGE, ...extra() }, { name: 'Made2' }],
  ] as const;

  it.each(
    duplicated.map(([name, edgeId, own, changed]) => [name, { edgeId, own, changed }] as const),
  )(
    'S-4 %s: duplicated, the copy removed, opened again',
    async (_name, { edgeId, own, changed }) => {
      const contract = own as Json;
      const world = await openWorld((id) => fileOf(id, { [edgeId]: [contract] }));

      await world.enter();
      world.do({
        type: 'duplicateContract',
        edgeId,
        contractId: contract['id'] as string,
        newId: copyId,
        titleSuffix: '(c)',
        queueNameSuffix: '2',
      });
      await world.save();
      const copy = { ...contract, id: copyId, ...changed };

      expect(await world.disk()).toBe(fileOf(world.id, { [edgeId]: [contract, copy] }));
      world.do({ type: 'removeContract', edgeId, contractId: copyId });
      await world.save();
      await world.reopen();
      await world.enter();
      world.do({ type: 'addContract', edgeId: 'e1', contract: http('new') as unknown as Contract });
      await world.save();
      expect(await world.disk()).toBe(
        fileOf(world.id, { e1: [http('new')], [edgeId]: [contract] }),
      );
    },
  );

  it('S-5: removed, undone, edited, undone, redone, opened again', async () => {
    const known = { id: 'h', form: 'http', title: 'T' };
    const file = (id: string, own: Json, neighbour = NEIGHBOUR) =>
      fileOf(id, { e1: [neighbour], e2: [own, { form: 'soap', ...extra(), id: 's' }] });
    const start = { ...known, method: 'GET', path: '/a', ...extra() };
    const world = await openWorld((id) => file(id, start));

    await world.enter();
    world.do({ type: 'removeContract', edgeId: 'e2', contractId: 'h' });
    world.do({ type: 'removeContract', edgeId: 'e2', contractId: 's' });
    await world.save();
    expect(await world.disk()).toBe(fileOf(world.id, { e1: [NEIGHBOUR] }));
    world.store().undo();
    world.store().undo();
    await world.save();
    expect(await world.disk()).toBe(world.text);
    world.set({ edgeId: 'e2', contractId: 'h' }, 'path', '/b');
    world.set({ edgeId: 'e2', contractId: 'h' }, 'description', 'D');
    await world.save();
    const edited = { ...known, description: 'D', method: 'GET', path: '/b', ...extra() };

    expect(await world.disk()).toBe(file(world.id, edited));
    world.store().undo();
    world.store().undo();
    await world.save();
    expect(await world.disk()).toBe(world.text);
    world.store().redo();
    world.store().redo();
    await world.save();
    expect(await world.disk()).toBe(file(world.id, edited));
    await world.reopen();
    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(file(world.id, edited, { ...NEIGHBOUR, description: 'new' }));
  });

  it('S-6: a message of three edges has its number on each, and is one message in the spec', async () => {
    const big = { future: normalize('12345678901234567890') };
    const message = (id: string, description: string) => ({ ...MESSAGE, id, description, ...big });
    const world = await openWorld((id) =>
      fileOf(id, { q1: [message('m1', 'old')], q2: [message('m2', 'old')] }),
    );

    await world.enter();
    world.set({ edgeId: 'q1', contractId: 'm1' }, 'description', 'Fresh words');
    world.do({
      type: 'attachQueueMessage',
      edgeId: 'q3',
      newId: 'm3',
      source: { edgeId: 'q1', contractId: 'm1' },
      role: 'reads',
    });
    await world.save();
    const { schema } = world.store();

    expect(await world.disk()).toBe(
      fileOf(world.id, {
        q1: [message('m1', 'Fresh words')],
        q2: [message('m2', 'Fresh words')],
        q3: [message('m3', 'Fresh words')],
      }),
    );
    const group = queueGroupOf(schema, world.doc(), { edgeId: 'q3', contractId: 'm3' })!;

    expect([group.copies.length, group.hasConflict]).toEqual([3, false]);
    const names = new Map(schema.nodes.map((node) => [node.id, node.name] as const));
    const spec = createContractsMarkdown(RU_LABELS)
      .render(schema, world.doc(), names)
      .flat()
      .join('\n');

    expect(spec.split('Fresh words')).toHaveLength(2);
    expectNoMark(spec);
  });

  it('G-13: copies with the number spelled differently are different messages, both are kept', async () => {
    const message = (id: string, number: string) => ({ ...MESSAGE, id, future: normalize(number) });
    const world = await openWorld((id) =>
      fileOf(id, { q1: [message('m1', '1e400')], q2: [message('m2', '1E400')] }),
    );

    await world.enter();
    const group = queueGroupOf(world.store().schema, world.doc(), {
      edgeId: 'q1',
      contractId: 'm1',
    })!;

    expect([group.copies.length, group.hasConflict]).toEqual([1, true]);
  });

  it('a reversed edge, a removed node with its edges, undo, another schema and back', async () => {
    const contract = {
      id: 'h',
      form: 'http',
      responsibility: { from: 'one', to: 'two', ...numbers() },
      method: 'GET',
      path: '/a',
      ...extra(),
    };
    const damaged = {
      id: 'd',
      form: 'http',
      responsibility: normalize('-0'),
      method: 'GET',
      path: '/a',
    };
    const world = await openWorld((id) => fileOf(id, { e2: [contract, damaged] }));

    await world.enter();
    world.do({ type: 'reverseEdge', id: 'e2' });
    await world.save();
    const turned = { ...contract, responsibility: { from: 'two', to: 'one', ...numbers() } };

    expect(await world.disk()).toBe(fileOf(world.id, { e2: [turned, damaged] }));
    world.store().undo();
    world.do({ type: 'removeNodes', ids: ['c'] });
    await world.save();
    world.store().undo();
    await world.save();
    expect(world.store().schema.edges.some((edge) => edge.id === 'e2')).toBe(true);
    expect(await world.disk()).toBe(world.text);
    world.open().contracts.leave();
    world.select(world.betaId);
    await expect.poll(() => world.store().schema.id).toBe(world.betaId);
    world.select(world.id);
    await expect.poll(() => world.store().schema.id).toBe(world.id);
    await world.enter();
    world.set({ edgeId: 'e2', contractId: 'h' }, 'path', '/b');
    await world.save();
    expect(await world.disk()).toBe(
      world.text!.replace('"path": "/a",\n        "future"', '"path": "/b",\n        "future"'),
    );
  });
});

function reasonOf(world: Awaited<ReturnType<typeof openWorld>>): unknown {
  const phase = world.phase();

  if (phase.kind !== 'blocked') {
    return phase.kind;
  }

  const { block } = phase;

  return [block.code, 'reason' in block ? block.reason : undefined];
}

/** The schema is changed and saved with the contracts blocked: the file keeps its bytes. */
async function expectUntouched(world: Awaited<ReturnType<typeof openWorld>>) {
  world.moveNode(77);
  await world.save();
  expect(await world.disk()).toBe(world.text);
}

describe('S-9…S-12: a file that is not read, or read as before', () => {
  it.each(['12345678901234567890.', '0012345678901234567890', '+1e400', '1e400x', '1e'])(
    'S-9: %s on line 7 stays wrong, the line is the one of the file',
    async (wrong) => {
      const world = await openWorld(
        (id) =>
          `{\n"schemaId": "${id}",\n"a": 12345678901234567890,\n"formatVersion": 1,\n"edges": {},\n"b": 1,\n"c": ${wrong}\n}`,
      );

      await world.enter();
      expect(reasonOf(world)).toEqual(['corrupt', { kind: 'json', line: 7 }]);
      await expectUntouched(world);
    },
  );

  const root = (id: string, version: string, { edges = '{}', key = '"formatVersion"' } = {}) =>
    `{${key}: ${version}, "schemaId": "${id}", "edges": ${edges}}`;

  it.each([
    ['a version of 20 digits', (id: string) => root(id, '12345678901234567890'), 'newer_version'],
    [
      'the same under an escaped key',
      (id: string) => root(id, '12345678901234567890', { key: '"format\\u0056ersion"' }),
      'newer_version',
    ],
    ['the version 1e400', (id: string) => root(id, '1e400'), 'formatVersion'],
    ['a file that is 1e400', () => '1e400', ''],
    ['edges is 1e400', (id: string) => root(id, '1', { edges: '1e400' }), 'edges'],
  ])('S-10: %s', async (_name, text, outcome) => {
    const world = await openWorld(text);

    await world.enter();
    expect(reasonOf(world)).toEqual(
      outcome === 'newer_version'
        ? [outcome, undefined]
        : ['corrupt', { kind: 'shape', at: outcome }],
    );

    if (outcome === 'newer_version') {
      expect(await world.open().contracts.startOver()).toBeNull();
    }

    await expectUntouched(world);
  });

  it('S-10: a «formatVersion» of a contract is an unknown key of it', async () => {
    const soap = { form: 'soap', formatVersion: normalize('12345678901234567890'), id: 's' };
    const world = await openWorld(withNeighbour([soap]));

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
  });

  it('S-10: a number under 2000 lists', async () => {
    let value: unknown = normalize('1e400');

    for (let i = 0; i < 2000; i++) {
      value = [value];
    }

    const world = await openWorld(withNeighbour([{ form: 'soap', id: 's', x: value }]));

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    // not `toBe`: a difference of texts of 4 MB is not to be printed
    expect((await world.disk()) === editNeighbour(world.text!)).toBe(true);
  });

  const MARK = '"\\u0000n"';
  const soapWith = (id: string, inside: string) =>
    `{"formatVersion":1,"schemaId":"${id}","edges":{"e2":[{"form":"soap","id":"s",${inside}}]}}`;

  it.each([
    [
      'in the root',
      (id: string) => `{${MARK}:"1","formatVersion":1,"schemaId":"${id}","edges":{}}`,
      '',
    ],
    [
      'as the id of an edge',
      (id: string) => `{"formatVersion":1,"schemaId":"${id}","edges":{${MARK}:[]}}`,
      'edges',
    ],
    ['alone in an object', (id: string) => soapWith(id, `"x":{${MARK}:"1e400"}`), 'edges.e2[0].x'],
    [
      'next to other keys',
      (id: string) => soapWith(id, `"x":{"a":1,${MARK}:"1"}`),
      'edges.e2[0].x',
    ],
    [
      'spelled with escapes, in a list, next to a number of its own',
      (id: string) => soapWith(id, `"y":1e400,"x":[0,{"\\u0000\\u006e":"1e400"}]`),
      'edges.e2[0].x[1]',
    ],
  ])('S-11: a file with the key of the mark %s is refused and kept', async (_name, text, at) => {
    const world = await openWorld(text);

    await world.enter();
    expect(reasonOf(world)).toEqual(['corrupt', { kind: 'shape', at }]);
    await expectUntouched(world);
    const started = await world.open().contracts.startOver();

    expect(await world.disk(started!.copy!)).toBe(world.text);
    expect(await world.disk()).toBe(fileOf(world.id, {}));
  });

  it('S-12: the name of the mark as a text is a text', async () => {
    const contract = { id: 'h', form: 'http', description: '\u0000n', method: 'GET', path: '/a' };
    const world = await openWorld(
      withNeighbour([contract, { form: 'soap', id: 's', x: ['\u0000n', normalize('-0')] }]),
    );

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
  });

  it('S-12: a newer version goes before the key of the mark, wrong JSON goes before both', async () => {
    const world = await openWorld((id) => soapWith(id, `${MARK}:"1"`).replace('n":1', 'n":2'));

    await world.enter();
    expect(reasonOf(world)).toEqual(['newer_version', undefined]);
    expect(await world.open().contracts.startOver()).toBeNull();
    await expectUntouched(world);
    const otherWorld = await openWorld(
      (id) =>
        `{\n"formatVersion": 1,\n${MARK}: 1,\n"schemaId": "${id}",\n"edges": {},\n"b": 1,\n"c": [1,]\n}`,
    );

    await otherWorld.enter();
    expect(reasonOf(otherWorld)).toEqual(['corrupt', { kind: 'json', line: 7 }]);
    await expectUntouched(otherWorld);
  });
});

/** A schema file with its own number at a known and at an unknown place. */
function keptSchema(extra: Json = {}) {
  const node = { id: 'a', type: 'service', name: 'A' };
  const edge = { id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'a' } };
  const props = {
    big: normalize('12345678901234567890'),
    inf: normalize('1e400'),
    ...extra,
    zero: normalize('-0'),
  };
  const layout = { nodes: { a: { x: 0, y: 0 } }, edges: {} };
  const head = { formatVersion: 1, id: 's', kind: 'architecture', name: 'S' };

  return pretty({
    ...head,
    nodes: [{ ...node, props }],
    edges: [{ ...edge, future: normalize('12345678901234567890') }],
    layout,
  });
}

function keptProject(extra: Json = {}) {
  const at = '2020-01-02T00:00:00.000Z';
  const known = {
    formatVersion: 1,
    id: 'p',
    name: 'P',
    createdAt: at,
    updatedAt: at,
    schemas: [],
  };

  return pretty({ ...known, future: { big: normalize('12345678901234567890'), ...extra } });
}

describe('S-13, S-14, S-15: what is written elsewhere', () => {
  it('S-13: the spec has neither the mark nor the numbers of a contract it could not read', async () => {
    const soap = {
      description: normalize('1e400'),
      form: 'soap',
      id: 's',
      responsibility: { from: normalize('-0'), to: 'Второй отвечает' },
      title: normalize('12345678901234567890'),
    };
    const world = await openWorld(withNeighbour([soap, normalize('1e400')]));

    await world.enter();
    const doc = unwrap(await world.open().contracts.readForExport())!;
    const { schema } = world.store();
    const names = new Map(schema.nodes.map((node) => [node.id, node.name] as const));
    const spec = createContractsMarkdown(RU_LABELS).render(schema, doc, names).flat().join('\n');

    expect(spec).toContain('Сосед');
    expect(spec).toContain('Второй отвечает');
    expect(spec).toContain('Новый контракт');
    expect(spec).toContain('незнакомая форма');
    expectNoMark(spec);

    for (const literal of ['1e400', '-0', '12345678901234567890']) {
      expect(spec).not.toContain(literal);
    }

    const description = describeContract(readContract(world.doc().edges['e2']![0]), 'http');

    expect([description.title, description.flags.isUnknownForm]).toEqual([null, true]);
  });

  it('S-14: the schema file and project.json keep their numbers too, an object with the key of the mark is refused (SSD-844)', () => {
    const own = { '\u0000n': '1e400' };
    const read = parseSchemaFile(keptSchema());

    expect(read.ok && serializeSchema(read.data)).toBe(keptSchema());
    expect(parseSchemaFile(keptSchema({ own }))).toMatchObject({
      ok: false,
      errors: [{ code: 'reserved_key', path: 'nodes[0].props.own' }],
    });
    const project = parseProjectFile(keptProject());

    expect(project.ok && serializeProject(project.data)).toBe(keptProject());
    expect(parseProjectFile(keptProject({ own }))).toMatchObject({
      ok: false,
      errors: [{ code: 'reserved_key', path: 'future.own' }],
    });
  });

  it('S-15: a file that appeared is copied by its bytes', async () => {
    const world = await openWorld(null);

    await world.enter();
    const mine = http('mine') as unknown as Contract;

    world.do({ type: 'addContract', edgeId: 'e1', contract: mine });
    const soap = `{"id":"s","form":"soap","x":[1.0,-0,\t1e400,12345678901234567890]}`;
    const theirs = `{"schemaId":"${world.id}",\r\n "formatVersion":1,"edges":{"e2":[${soap}]}}`;

    await world.storage.writeText(world.contractsPath, theirs);
    await world.save();
    const copies = await world.copies();

    expect(copies).toHaveLength(1);
    expect(await world.disk(copies[0]!)).toBe(theirs);
    expect(await world.disk()).toBe(fileOf(world.id, { e1: [http('mine')] }));
  });
});
