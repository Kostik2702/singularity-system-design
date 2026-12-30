import { describe, expect, it } from 'vitest';
import { ContractsFileSchema } from '@/model/contracts/file';
import {
  CONTRACT_FORM_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  DATA_OPERATIONS,
  GRPC_CALLS,
  GRPC_STATUSES,
  HTTP_METHODS,
} from '@/model/contracts/keys';
import { readContract } from '@/model/contracts/read';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { ContractDocSchema } from './doc-schema';

// A small deterministic generator (mulberry32): the same seed gives the same documents on every run.
function seededRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  const nextInteger = (limit: number) => Math.floor(next() * limit);
  const pick = <Item>(xs: readonly Item[]): Item => xs[nextInteger(xs.length)]!;
  const chance = (probability: number) => next() < probability;

  return { next, nextInteger, pick, chance };
}

type RandomSource = ReturnType<typeof seededRandom>;

const WORDS = ['id', 'login', 'order', 'пользователь', 'a.b', 'items[].sku', '', ' x ', 'ключ'];
const TEXTS = ['', 'text', '{"a": 1}', 'не JSON', 'line\nbreak ', '[1, 2'];

function generate(random: RandomSource) {
  let counter = 0;
  const id = (prefix: string) => `${prefix}_${(counter++).toString(36)}`;
  const text = () => random.pick(TEXTS);
  const opt = <Value>(make: () => Value): Value | undefined =>
    random.chance(0.7) ? make() : undefined;
  const put = (target: RawRecord, key: string, value: unknown) => {
    if (value !== undefined) {
      target[key] = value;
    }

    return target;
  };

  const field = (): RawRecord =>
    put(
      put(
        {
          id: id('p'),
          name: random.pick(WORDS),
          type: random.pick(['string', 'integer', 'any', 'future-type']),
        },
        'required',
        opt(() => random.chance(0.5)),
      ),
      'description',
      opt(text),
    );
  const fields = () => opt(() => Array.from({ length: random.nextInteger(4) }, field));
  const code = (): RawRecord =>
    put(
      put(
        { id: id('p') },
        'code',
        opt(() => random.pick(['404', 'not_found', '4401', ''])),
      ),
      'description',
      opt(text),
    );
  const codes = () => opt(() => Array.from({ length: random.nextInteger(3) }, code));
  const dir = () => random.pick(['forward', 'backward'] as const);
  const base = (form: string): RawRecord => {
    const contract: RawRecord = { id: id('c'), form };

    put(contract, 'title', opt(text));
    put(contract, 'description', opt(text));
    put(
      contract,
      'responsibility',
      opt(() => put(put({}, 'from', opt(text)), 'to', opt(text))),
    );

    return contract;
  };

  const makers: Record<string, () => RawRecord> = {
    http: () => {
      const contract = {
        ...base('http'),
        method: random.pick(HTTP_METHODS),
        path: random.pick(['/a', 'b', '', '/o/{id}']),
      };

      put(contract, 'pathParams', fields());
      put(contract, 'query', fields());
      put(contract, 'headers', fields());
      put(contract, 'contentType', opt(text));
      put(contract, 'body', fields());
      put(contract, 'example', opt(text));

      put(
        contract,
        'responses',
        opt(() =>
          Array.from({ length: random.nextInteger(5) }, () => {
            const result: RawRecord = { id: id('p') };

            put(
              result,
              'status',
              opt(() => random.pick([100, 200, 204, 302, 400, 404, 500, 99, 200.5])),
            );
            put(result, 'description', opt(text));
            put(result, 'headers', fields());
            put(result, 'body', fields());
            put(result, 'example', opt(text));

            return result;
          }),
        ),
      );

      return contract;
    },
    grpc: () => {
      const contract = {
        ...base('grpc'),
        service: random.pick(['', 'Auth', 'a.v1.Auth']),
        method: random.pick(['', 'Login']),
        call: random.pick(GRPC_CALLS),
      };

      put(contract, 'metadata', fields());
      const createPart = (): RawRecord => {
        const part: RawRecord = {};

        put(part, 'message', opt(text));
        put(part, 'fields', fields());
        put(part, 'example', opt(text));

        return part;
      };

      put(contract, 'request', opt(createPart));
      put(contract, 'response', opt(createPart));
      put(
        contract,
        'errors',
        opt(() =>
          Array.from({ length: random.nextInteger(3) }, () =>
            put({ id: id('p'), status: random.pick(GRPC_STATUSES) }, 'description', opt(text)),
          ),
        ),
      );

      return contract;
    },
    websocket: () => {
      const contract = {
        ...base('websocket'),
        message: put(
          put({ name: random.pick(['', 'chat.send']), direction: dir() }, 'fields', fields()),
          'example',
          opt(text),
        ),
      };

      put(contract, 'path', opt(text));

      put(
        contract,
        'replies',
        opt(() =>
          Array.from({ length: random.nextInteger(3) }, () => {
            const reply: RawRecord = {
              id: id('p'),
              name: random.pick(['ack', 'event']),
              direction: dir(),
            };

            put(reply, 'when', opt(text));
            put(reply, 'fields', fields());
            put(reply, 'example', opt(text));

            return reply;
          }),
        ),
      );

      put(contract, 'errors', codes());

      return contract;
    },
    async: () => {
      const contract = {
        ...base('async'),
        name: random.pick(['', 'OrderCreated']),
        direction: dir(),
      };

      put(contract, 'channel', opt(text));
      put(contract, 'headers', fields());
      put(contract, 'payload', fields());
      put(contract, 'example', opt(text));
      put(contract, 'errors', codes());

      return contract;
    },
    data: () => {
      const contract = {
        ...base('data'),
        operation: random.pick(DATA_OPERATIONS),
        object: random.pick(['', 'orders']),
      };

      put(contract, 'condition', fields());
      put(contract, 'conditionText', opt(text));
      put(contract, 'data', fields());
      put(contract, 'result', fields());
      put(contract, 'example', opt(text));
      put(contract, 'errors', codes());
      put(contract, 'consistency', opt(text));

      return contract;
    },
    generic: () => {
      const contract = { ...base('generic'), operation: random.pick(['', 'Upload']) };

      put(contract, 'input', fields());
      put(contract, 'output', fields());
      put(contract, 'inputExample', opt(text));
      put(contract, 'outputExample', opt(text));
      put(contract, 'errors', codes());

      return contract;
    },
  };
  const createContract = () => makers[random.pick(CONTRACT_FORM_KEYS)]!();
  // Breaks one contract in a way that the full schema must notice but the envelope must not.
  const damage = (contract: RawRecord): RawRecord => {
    const keys = Object.keys(contract).filter((keyName) => keyName !== 'form');
    const copy = { ...contract };

    switch (random.nextInteger(4)) {
      case 0:
        delete copy[random.pick(keys)];

        return copy;
      case 1:
        copy[random.pick(keys)] = random.pick([7, null, [], {}, true]);

        return copy;
      case 2:
        copy.form = 'form-of-a-newer-version';

        return copy;
      default:
        return { ...copy, unknown: { deep: [1, { x: null }] } };
    }
  };

  const doc = (isDamaged: boolean): RawRecord => {
    const edges: Record<string, unknown[]> = {};
    // 1 to 4 edges, never none; most edges hold a few contracts, some up to 20
    const edgeCount = 1 + random.nextInteger(4);

    for (let index = 0; index < edgeCount; index++) {
      const size = random.chance(0.3) ? 6 + random.nextInteger(15) : 1 + random.nextInteger(5);

      edges[id('e')] = Array.from({ length: size }, () => {
        const contract = createContract();

        return isDamaged && random.chance(0.4) ? damage(contract) : contract;
      });
    }

    const out: RawRecord = { formatVersion: 1, schemaId: id('sch'), edges };

    if (random.chance(0.3)) {
      out.futureKey = { a: [1] };
    }

    return out;
  };

  return { doc, contract: createContract };
}

type PartName = keyof typeof CONTRACT_PART_KEYS;

interface SeenKeys {
  form: Map<string, Set<string>>;
  part: Map<PartName, Set<string>>;
}

const FIELD_BLOCKS = [
  'pathParams',
  'query',
  'headers',
  'body',
  'metadata',
  'condition',
  'data',
  'result',
  'input',
  'output',
  'payload',
];

function contractsOf(docs: RawRecord[]) {
  return docs.flatMap((doc) =>
    Object.values(doc.edges as Record<string, unknown[]>)
      .flat()
      .map((raw) => ({ doc, raw })),
  );
}

/** Whether the full schema takes the contract on its own, in the envelope of its document. */
function isCleanIn(doc: object, raw: unknown): boolean {
  return ContractDocSchema.safeParse({ ...doc, edges: { e: [raw] } }).success;
}

function mark<Key>(seen: Map<Key, Set<string>>, keyName: Key, value: RawRecord) {
  const set = seen.get(keyName) ?? new Set<string>();

  for (const key of Object.keys(value)) {
    set.add(key);
  }

  seen.set(keyName, set);
}

function listOf(value: unknown): RawRecord[] {
  return Array.isArray(value) ? (value as RawRecord[]) : [];
}

function oneOf(value: unknown): RawRecord[] {
  return value && typeof value === 'object' && !Array.isArray(value) ? [value as RawRecord] : [];
}

function markFields(seen: SeenKeys, value: unknown) {
  listOf(value).forEach((field) => mark(seen.part, 'field', field));
}

function markResponses(seen: SeenKeys, contract: RawRecord) {
  for (const result of listOf(contract.responses)) {
    mark(seen.part, 'httpResponse', result);
    markFields(seen, result.headers);
    markFields(seen, result.body);
  }
}

function markGrpcParts(seen: SeenKeys, contract: RawRecord) {
  for (const part of [...oneOf(contract.request), ...oneOf(contract.response)]) {
    mark(seen.part, 'grpcPart', part);
    markFields(seen, part.fields);
  }
}

function markWebSocketParts(seen: SeenKeys, contract: RawRecord) {
  oneOf(contract.message).forEach((message) => {
    mark(seen.part, 'wsMessage', message);
    markFields(seen, message.fields);
  });

  for (const reply of listOf(contract.replies)) {
    mark(seen.part, 'wsReply', reply);
    markFields(seen, reply.fields);
  }
}

/** Notes the keys of a contract and of every part it has. */
function markContract(seen: SeenKeys, contract: RawRecord) {
  const errorPart: PartName = contract.form === 'grpc' ? 'grpcError' : 'code';

  mark(seen.form, contract.form as string, contract);
  oneOf(contract.responsibility).forEach((value) => mark(seen.part, 'responsibility', value));
  FIELD_BLOCKS.forEach((fieldBlock) => markFields(seen, contract[fieldBlock]));
  listOf(contract.errors).forEach((error) => mark(seen.part, errorPart, error));

  if (contract.form === 'http') {
    markResponses(seen, contract);
  }

  if (contract.form === 'grpc') {
    markGrpcParts(seen, contract);
  }

  if (contract.form === 'websocket') {
    markWebSocketParts(seen, contract);
  }
}

describe('ContractDocSchema and ContractsFileSchema', () => {
  const random = seededRandom(460);
  const generated = generate(random);
  const docs = Array.from({ length: 400 }, (_, i) => generated.doc(i % 2 === 1));

  it('whatever passes the full schema passes the envelope (property over 400 random documents)', () => {
    let full = 0;
    let envelopeOnly = 0;

    for (const doc of docs) {
      const isAcceptedByDoc = ContractDocSchema.safeParse(doc).success;
      const isAcceptedByFile = ContractsFileSchema.safeParse(doc).success;

      if (isAcceptedByDoc) {
        full++;
        expect(isAcceptedByFile, JSON.stringify(doc)).toBe(true);
        // the envelope hands the document on without losing a key
        expect(ContractsFileSchema.parse(doc)).toStrictEqual(doc);
      } else if (isAcceptedByFile) {
        envelopeOnly++;
      }
    }

    // controls: the sample has both kinds, so the implication was not checked on one side only
    expect(docs.length).toBeGreaterThanOrEqual(200);
    expect(full).toBeGreaterThanOrEqual(100);
    expect(envelopeOnly).toBeGreaterThanOrEqual(50);
  });

  it('the generated sample covers all six forms and every contract of a clean document reads as known', () => {
    const forms = new Set<string>();

    for (const { doc, raw } of contractsOf(docs)) {
      const read = readContract(raw);

      if (isCleanIn(doc, raw)) {
        expect(read.isKnown, JSON.stringify(raw)).toBe(true);
        forms.add((raw as RawRecord).form as string);
      }
    }

    expect([...forms].sort()).toEqual([...CONTRACT_FORM_KEYS].sort());
  });

  it('the sample is not hollow: few empty documents, edges of up to 20 contracts, mostly more than 5 somewhere', () => {
    const sizes = docs
      .flatMap((doc) => Object.values(doc.edges as Record<string, unknown[]>))
      .map((list) => list.length);
    const empty = docs.filter((doc) =>
      Object.values(doc.edges as Record<string, unknown[]>).every((list) => list.length === 0),
    );
    const full = docs.filter((doc) => ContractDocSchema.safeParse(doc).success);

    expect(full.length).toBeGreaterThanOrEqual(100);
    expect(empty.filter((item) => full.includes(item)).length).toBeLessThanOrEqual(
      full.length * 0.1,
    );
    expect(Math.max(...sizes)).toBe(20);
    expect(sizes.filter((size) => size > 5).length).toBeGreaterThanOrEqual(50);
  });

  it('every key of every form and of every part is written at least once by a clean contract', () => {
    const seen: SeenKeys = { form: new Map(), part: new Map() };

    for (const { doc, raw } of contractsOf(docs)) {
      if (isCleanIn(doc, raw)) {
        markContract(seen, raw as RawRecord);
      }
    }

    for (const form of CONTRACT_FORM_KEYS) {
      expect([...(seen.form.get(form) ?? [])].sort(), form).toEqual(
        expect.arrayContaining([...CONTRACT_FORM_WRITE_KEYS[form]]),
      );
    }

    for (const part of Object.keys(CONTRACT_PART_KEYS) as PartName[]) {
      expect([...(seen.part.get(part) ?? [])].sort(), part).toEqual(
        expect.arrayContaining([...CONTRACT_PART_KEYS[part]]),
      );
    }
  });

  it('the full schema does refuse a damaged contract and a form it does not know (control: it can say no)', () => {
    const ok = {
      formatVersion: 1,
      schemaId: 's',
      edges: { e: [{ id: 'c', form: 'generic', operation: 'x' }] },
    };

    expect(ContractDocSchema.safeParse(ok).success).toBe(true);

    for (const bad of [
      { id: 'c', form: 'generic' },
      { id: 'c', form: 'graphql' },
      { id: 'c', form: 'http', method: 1, path: '' },
    ]) {
      const doc = { ...ok, edges: { e: [bad] } };

      expect(ContractDocSchema.safeParse(doc).success).toBe(false);
      expect(ContractsFileSchema.safeParse(doc).success).toBe(true);
    }
  });
});
