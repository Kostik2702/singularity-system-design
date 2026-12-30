// @vitest-environment node
// An edit of a neighbour keeps every number the app cannot hold, at unknown places and in place of a known part.
import { describe, expect, it } from 'vitest';
import { describeContract } from '@/model/contracts/describe';
import {
  CONTRACT_FORM_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
} from '@/model/contracts/keys';
import { readContract } from '@/model/contracts/read';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { expectNoMark } from '@tests/storage/support';
import {
  normalize,
  DANGEROUS,
  numbers,
  openWorld,
  fileOf,
  http,
  withNeighbour,
  editNeighbour,
  round,
  kept,
} from './world';

function deep(): RawRecord {
  return { list: [[{ inner: DANGEROUS.map(normalize) }]] };
}

describe('an edit of the neighbour changes nothing else in the file', () => {
  const field = (extra: RawRecord) => ({ id: 'f', name: 'n', type: 'string', ...extra });
  const PLACES: [string, unknown[], RawRecord?][] = [
    ['keys of a contract of the form "soap"', [{ form: 'soap', id: 's', ...numbers() }]],
    ['a list in a list in an object of "soap"', [{ a: deep(), form: 'soap', id: 's' }]],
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
    // The second round: the file the app wrote is read and written again
    await world.reopen();
    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'old');
    await world.save();
    expect(await world.disk()).toBe(world.text);
  });

  it('texts and keys that look like numbers or end with a backslash stay as they are, in the six forms', async () => {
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
const FULL: Record<string, RawRecord> = (() => {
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
    placesOf((value as RawRecord)[key], [...path, Array.isArray(value) ? Number(key) : key]),
  );

  return path.length === 0 ? inner : [path, ...inner];
}

function replaced(value: RawRecord, path: readonly Step[], by: unknown): RawRecord {
  const copy = structuredClone(value);
  let at: RawRecord = copy;

  for (const step of path.slice(0, -1)) {
    at = at[step] as RawRecord;
  }

  at[path[path.length - 1]!] = by;

  return copy;
}

describe('a number in the place of a known part', () => {
  it('the sample fills every key of every form and part', () => {
    for (const form of CONTRACT_FORM_KEYS) {
      expect(Object.keys(FULL[form]!).sort()).toEqual([...CONTRACT_FORM_WRITE_KEYS[form]].sort());
      expect(round(FULL[form]).written).toBe(round(FULL[form]).file);
    }

    const grpc = FULL['grpc']!['request'] as RawRecord;

    expect(Object.keys(grpc).sort()).toEqual([...CONTRACT_PART_KEYS.grpcPart].sort());
    const response = (FULL['http']!['responses'] as RawRecord[])[0]!;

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

          // A contract whose `form` is the number has no form: all its keys are written by code units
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

describe('which numbers keep their characters', () => {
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
    expect(kept(before)).toBe(after); // The reference of the random check agrees with the table of expected values
    const rowOf = (value: string) => ({ form: 'soap', id: 's', x: normalize(value) });

    expect(round(rowOf(before)).written).toBe(fileOf('s', { e: [rowOf(after)] }));
  });
});
