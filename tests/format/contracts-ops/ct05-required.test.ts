// SSD-500 recheck 1 (A + item 3): '' and undefined in setContractValue on EVERY key of every form and part.
// Expectations come from the Zod schemas of forms/** (my own walk via safeParse, not isOptional/required.ts) and
// from a hand table read from forms/*.ts; the coder's constants are only compared against them.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../../src/common/types/model/contracts/selection';
import { ModelError } from '../../../src/model/ops/errors';
import {
  AsyncContractSchema,
  DataContractSchema,
  GenericContractSchema,
  GrpcContractSchema,
  HttpContractSchema,
  WebSocketContractSchema,
  readContract,
} from '../../../src/model/contracts/forms';
import {
  isRequiredKey,
  REQUIRED_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_PART_KEYS,
  REQUIRED_PART_KEYS,
  setContractValue,
} from '../../../src/model/contracts';

type Z = {
  _zod: { def: Record<string, unknown> };
  safeParse: (v: unknown) => { success: boolean };
};
type Step = string | number | { id: string };
const SCHEMAS: Record<string, Z> = {
  http: HttpContractSchema as unknown as Z,
  websocket: WebSocketContractSchema as unknown as Z,
  grpc: GrpcContractSchema as unknown as Z,
  async: AsyncContractSchema as unknown as Z,
  data: DataContractSchema as unknown as Z,
  generic: GenericContractSchema as unknown as Z,
};
const def = (s: Z) => s._zod.def;
const unwrap = (s: Z): Z => (def(s)['type'] === 'optional' ? unwrap(def(s)['innerType'] as Z) : s);
const shapeOf = (s: Z): Record<string, Z> => def(unwrap(s))['shape'] as Record<string, Z>;
const isReq = (s: Z) => !s.safeParse(undefined).success;
const takesText = (s: Z) => s.safeParse('').success;

let seq = 0;

function sample(s: Z): unknown {
  const u = unwrap(s);
  const d = def(u);

  switch (d['type']) {
    case 'object': {
      const o: Record<string, unknown> = {};

      for (const [k, v] of Object.entries(shapeOf(u))) {
        o[k] = k === 'id' ? `p${seq++}` : sample(v);
      }

      return o;
    }

    case 'array':
      return [sample(d['element'] as Z)];
    case 'literal':
      return (d['values'] as unknown[])[0];
    case 'enum':
      return Object.values(d['entries'] as Record<string, string>)[0];
    case 'string':
      return 'v';
    case 'number':
      return 1;
    case 'boolean':
      return true;
    default:
      throw new Error(`no sample for ${String(d['type'])}`);
  }
}

interface Slot {
  parent: Step[];
  key: string;
  schema: Z;
  where: string; // 'contract' or the kind path
}

// Every key of every object of the full sample, with the Zod schema of that key.
function slots(s: Z, value: unknown, parent: Step[], where: string, out: Slot[]): Slot[] {
  const shape = shapeOf(s);

  for (const [k, ks] of Object.entries(shape)) {
    out.push({ parent, key: k, schema: ks, where });
    const u = unwrap(ks);
    const v = (value as Record<string, unknown>)[k];

    if (def(u)['type'] === 'object') {
      slots(u, v, [...parent, k], `${where}.${k}`, out);
    }

    if (def(u)['type'] === 'array' && def(def(u)['element'] as Z)['type'] === 'object') {
      const item = (v as Record<string, unknown>[])[0]!;

      slots(
        def(u)['element'] as Z,
        item,
        [...parent, k, { id: item['id'] as string }],
        `${where}.${k}[]`,
        out,
      );
    }
  }

  return out;
}

const g = {
  nodes: [
    { id: 's', type: 'service', name: 's' },
    { id: 't', type: 'service', name: 't' },
  ],
  edges: [{ id: 'e', type: 'http', from: { node: 's' }, to: { node: 't' } }],
} as unknown as SchemaGraph;

const at = (root: unknown, path: Step[]): Record<string, unknown> => {
  let cur = root as unknown;

  for (const st of path) {
    cur =
      typeof st === 'object'
        ? (cur as { id: string }[]).find((x) => x.id === st.id)
        : (cur as Record<string | number, unknown>)[st];
  }

  return cur as Record<string, unknown>;
};

const stats = { accepted: 0, removed: 0, keptEmpty: 0, refused: 0, slots: 0 };

describe.each(Object.keys(SCHEMAS))('form %s: every key × "" / undefined', (form) => {
  const schema = SCHEMAS[form]!;
  const contract = sample(schema) as Record<string, unknown>;
  const all = slots(schema, contract, [], 'contract', []);

  it('control: the full sample is valid for the schema and readable; walk found parts', () => {
    expect(schema.safeParse(contract).success).toBe(true);
    expect((readContract(contract as never) as { known: boolean }).known).toBe(true);
    expect(all.filter((s) => s.parent.length > 0).length).toBeGreaterThan(3);
  });

  for (const slot of all) {
    for (const value of ['', undefined]) {
      const name = `${slot.where}.${slot.key} = ${JSON.stringify(value) ?? 'undefined'}`;

      it(name, () => {
        stats.slots += 1;
        const doc = {
          formatVersion: 1,
          schemaId: 's',
          edges: { e: [structuredClone(contract)] },
        } as unknown as ContractsFile;
        const before = JSON.stringify(doc);
        const path = [...slot.parent, slot.key];
        const never = slot.key === 'id' || (slot.parent.length === 0 && slot.key === 'form');
        const required = isReq(slot.schema);
        const call = () =>
          produce(doc, (d) =>
            setContractValue(d, g, {
              edgeId: 'e',
              contractId: contract['id'] as string,
              path,
              value,
            }),
          );

        if (never || (required && !takesText(slot.schema))) {
          stats.refused += 1;
          let err: unknown = null;

          try {
            call();
          } catch (e) {
            err = e;
          }

          expect(err).toBeInstanceOf(ModelError);
          expect((err as ModelError).code).toBe('invalid_path');
          // a plain object (no draft) is left as it was: the check runs before the first write
          const plain = structuredClone(doc);

          expect(() =>
            setContractValue(plain, g, {
              edgeId: 'e',
              contractId: contract['id'] as string,
              path,
              value,
            }),
          ).toThrow(ModelError);
          expect(JSON.stringify(plain)).toBe(before);
          expect(JSON.stringify(doc)).toBe(before);

          return;
        }

        stats.accepted += 1;
        const next = call();
        const after = (next.edges['e'] as Record<string, unknown>[])[0]!;
        // expected document built by hand from the sample
        const expected = structuredClone(contract);

        if (required) {
          at(expected, slot.parent)[slot.key] = '';
          stats.keptEmpty += 1;
        } else {
          delete at(expected, slot.parent)[slot.key];
          stats.removed += 1;
        }

        expect(after).toEqual(expected);
        expect(Object.hasOwn(at(after, slot.parent), slot.key)).toBe(required);
        expect((readContract(after as never) as { known: boolean }).known).toBe(true);
      });
    }
  }
});

describe('hand table from forms/*.ts vs Zod vs the coder constants', () => {
  // read by me from forms/{http,websocket,grpc,async,data,generic,parts}.ts; "!" = type takes no ''
  const HAND_CONTRACT: Record<string, string[]> = {
    http: ['method', 'path'],
    websocket: ['message!'],
    grpc: ['service', 'method', 'call'],
    async: ['name', 'direction!'],
    data: ['operation', 'object'],
    generic: ['operation'],
  };
  const HAND_PART: Record<string, string[]> = {
    field: ['name', 'type'],
    code: [],
    httpResponse: [],
    grpcPart: [],
    grpcError: ['status'],
    wsMessage: ['name', 'direction!'],
    wsReply: ['name', 'direction!'],
    responsibility: [],
  };
  const mark = (k: string, s: Z) => (takesText(s) ? k : `${k}!`);

  it('Zod (contract level, without id/form) equals the hand table', () => {
    for (const [form, schema] of Object.entries(SCHEMAS)) {
      const got = Object.entries(shapeOf(schema))
        .filter(([k, s]) => k !== 'id' && k !== 'form' && isReq(s))
        .map(([k, s]) => mark(k, s));

      expect(got.sort(), form).toEqual([...HAND_CONTRACT[form]!].sort());
    }
  });
  it('coder REQUIRED_CONTRACT_KEYS / NON_TEXT equal the hand table', () => {
    for (const form of Object.keys(HAND_CONTRACT)) {
      const req = [...(REQUIRED_CONTRACT_KEYS as Record<string, readonly string[]>)[form]!];
      const nonText =
        (REQUIRED_NON_TEXT_CONTRACT_KEYS as Record<string, readonly string[] | undefined>)[form] ??
        [];
      const got = req.map((k) => (nonText.includes(k) ? `${k}!` : k));

      expect(got.sort(), form).toEqual([...HAND_CONTRACT[form]!].sort());

      for (const k of nonText) {
        expect(req, `${form}.${k} non-text but not required`).toContain(k);
      }
    }
  });
  it('coder REQUIRED_PART_KEYS / NON_TEXT equal the hand table (all kinds, nothing extra)', () => {
    expect(Object.keys(REQUIRED_PART_KEYS).sort()).toEqual(Object.keys(HAND_PART).sort());

    for (const kind of Object.keys(HAND_PART)) {
      const req = [...(REQUIRED_PART_KEYS as Record<string, readonly string[]>)[kind]!];
      const nonText =
        (REQUIRED_NON_TEXT_PART_KEYS as Record<string, readonly string[] | undefined>)[kind] ?? [];
      const got = req.map((k) => (nonText.includes(k) ? `${k}!` : k));

      expect(got.sort(), kind).toEqual([...HAND_PART[kind]!].sort());
    }
  });
  it('isRequiredKey (public, no product consumer yet) answers by the hand table at the contract level', () => {
    for (const [form, keys] of Object.entries(HAND_CONTRACT)) {
      for (const k of keys) {
        expect(isRequiredKey(form, [], k.replace('!', '')), `${form}.${k}`).toBe(true);
      }

      expect(isRequiredKey(form, [], 'description'), `${form}.description`).toBe(false);
      expect(isRequiredKey(form, [], 'x-unknown'), `${form}.x-unknown`).toBe(false);
    }

    expect(isRequiredKey('no-such-form', [], 'path')).toBe(false);
  });
  it('control: populations of the walk (computed from the schemas, independent of test order)', () => {
    const pop = { slots: 0, refused: 0, keptEmpty: 0, removed: 0 };

    for (const schema of Object.values(SCHEMAS)) {
      for (const sl of slots(schema, sample(schema), [], 'contract', [])) {
        pop.slots += 2;
        const never = sl.key === 'id' || (sl.parent.length === 0 && sl.key === 'form');

        if (never || (isReq(sl.schema) && !takesText(sl.schema))) {
          pop.refused += 2;
        } else if (isReq(sl.schema)) {
          pop.keptEmpty += 2;
        } else {
          pop.removed += 2;
        }
      }
    }

    expect(pop.slots).toBeGreaterThan(150);
    expect(pop.refused).toBeGreaterThan(20);
    expect(pop.keptEmpty).toBeGreaterThan(20);
    expect(pop.removed).toBeGreaterThan(50);
  });
});

describe('neighbours of the rule', () => {
  const http = () => ({
    id: 'h',
    form: 'http',
    method: 'GET',
    path: '/a',
    'x-future': 'k',
    responsibility: { from: 'a', form: 'q' },
  });
  const run = (c: Record<string, unknown>, path: Step[], value: unknown) =>
    produce(
      { formatVersion: 1, schemaId: 's', edges: { e: [c] } } as unknown as ContractsFile,
      (d) => setContractValue(d, g, { edgeId: 'e', contractId: 'h', path, value }),
    ).edges['e']![0] as Record<string, unknown>;

  it('form at the top is refused for any value, not only blank', () => {
    expect(() => run(http(), ['form'], 'async')).toThrow(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });
  it('form deeper is an ordinary key (removed by "")', () => {
    expect(run(http(), ['responsibility', 'form'], '')['responsibility']).toEqual({ from: 'a' });
  });
  it('unknown key at the top is removed by ""', () => {
    expect(Object.hasOwn(run(http(), ['x-future'], ''), 'x-future')).toBe(false);
  });
  it('blank-looking spaces on a required key are written as they are', () => {
    expect(run(http(), ['path'], '  ')['path']).toBe('  ');
  });
  it('an absent required text key gets "" (and the contract becomes readable)', () => {
    const c = http() as Record<string, unknown>;

    delete c['path'];
    const after = run(c, ['path'], undefined);

    expect(after['path']).toBe('');
    expect((readContract(after as never) as { known: boolean }).known).toBe(true);
  });
  it('index steps are parts too: ["body", 0, "name"] = "" keeps "", ["body", 0, "description"] = "" removes', () => {
    const c = { ...http(), body: [{ id: 'f', name: 'n', type: 't', description: 'd' }] };

    expect(run(c, ['body', 0, 'name'], '')['body']).toEqual([
      { id: 'f', name: '', type: 't', description: 'd' },
    ]);
    expect(run(c, ['body', 0, 'description'], '')['body']).toEqual([
      { id: 'f', name: 'n', type: 't' },
    ]);
    expect(() => run(c, ['body', 0, 'id'], '')).toThrow(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });
  it('catalog 5: prototype names as form / as an unknown key do not crash the requirement lookup', () => {
    for (const form of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const c = { id: 'h', form, path: '/a', name: 'n' };

      expect(Object.hasOwn(run(c, ['path'], ''), 'path'), form).toBe(false);
    }

    expect(Object.hasOwn(run({ ...http(), toString: 'x' }, ['toString'], ''), 'toString')).toBe(
      false,
    );
    expect(run({ ...http(), valueOf: { name: 'x' } }, ['valueOf', 'name'], '')['valueOf']).toEqual(
      {},
    );
  });
  it('a contract of an unknown form: "" removes any key (no schema to keep)', () => {
    const c = { id: 'h', form: 'x-new', path: '/a' };

    expect(Object.hasOwn(run(c, ['path'], ''), 'path')).toBe(false);
  });
});
