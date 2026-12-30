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
import { ContractDocSchema } from './doc-schema';

// A small deterministic generator (mulberry32): the same seed gives the same documents on every run.
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const chance = (p: number) => next() < p;

  return { next, int, pick, chance };
}

type Rng = ReturnType<typeof rng>;
type Json = Record<string, unknown>;

const WORDS = ['id', 'login', 'order', 'пользователь', 'a.b', 'items[].sku', '', ' x ', 'ключ'];
const TEXTS = ['', 'text', '{"a": 1}', 'не JSON', 'line\nbreak ', '[1, 2'];

function gen(r: Rng) {
  let counter = 0;
  const id = (p: string) => `${p}_${(counter++).toString(36)}`;
  const text = () => r.pick(TEXTS);
  const opt = <T>(make: () => T): T | undefined => (r.chance(0.7) ? make() : undefined);
  const put = (obj: Json, key: string, value: unknown) => {
    if (value !== undefined) {
      obj[key] = value;
    }

    return obj;
  };

  const field = (): Json =>
    put(
      put(
        {
          id: id('p'),
          name: r.pick(WORDS),
          type: r.pick(['string', 'integer', 'any', 'future-type']),
        },
        'required',
        opt(() => r.chance(0.5)),
      ),
      'description',
      opt(text),
    );
  const fields = () => opt(() => Array.from({ length: r.int(4) }, field));
  const code = (): Json =>
    put(
      put(
        { id: id('p') },
        'code',
        opt(() => r.pick(['404', 'not_found', '4401', ''])),
      ),
      'description',
      opt(text),
    );
  const codes = () => opt(() => Array.from({ length: r.int(3) }, code));
  const dir = () => r.pick(['forward', 'backward'] as const);
  const base = (form: string): Json => {
    const c: Json = { id: id('c'), form };

    put(c, 'title', opt(text));
    put(c, 'description', opt(text));
    put(
      c,
      'responsibility',
      opt(() => put(put({}, 'from', opt(text)), 'to', opt(text))),
    );

    return c;
  };

  const makers: Record<string, () => Json> = {
    http: () => {
      const c = {
        ...base('http'),
        method: r.pick(HTTP_METHODS),
        path: r.pick(['/a', 'b', '', '/o/{id}']),
      };

      put(c, 'pathParams', fields());
      put(c, 'query', fields());
      put(c, 'headers', fields());
      put(c, 'contentType', opt(text));
      put(c, 'body', fields());
      put(c, 'example', opt(text));
      put(
        c,
        'responses',
        opt(() =>
          Array.from({ length: r.int(5) }, () => {
            const res: Json = { id: id('p') };

            put(
              res,
              'status',
              opt(() => r.pick([100, 200, 204, 302, 400, 404, 500, 99, 200.5])),
            );
            put(res, 'description', opt(text));
            put(res, 'headers', fields());
            put(res, 'body', fields());
            put(res, 'example', opt(text));

            return res;
          }),
        ),
      );

      return c;
    },
    grpc: () => {
      const c = {
        ...base('grpc'),
        service: r.pick(['', 'Auth', 'a.v1.Auth']),
        method: r.pick(['', 'Login']),
        call: r.pick(GRPC_CALLS),
      };

      put(c, 'metadata', fields());
      const part = (): Json => {
        const p: Json = {};

        put(p, 'message', opt(text));
        put(p, 'fields', fields());
        put(p, 'example', opt(text));

        return p;
      };

      put(c, 'request', opt(part));
      put(c, 'response', opt(part));
      put(
        c,
        'errors',
        opt(() =>
          Array.from({ length: r.int(3) }, () =>
            put({ id: id('p'), status: r.pick(GRPC_STATUSES) }, 'description', opt(text)),
          ),
        ),
      );

      return c;
    },
    websocket: () => {
      const c = {
        ...base('websocket'),
        message: put(
          put({ name: r.pick(['', 'chat.send']), direction: dir() }, 'fields', fields()),
          'example',
          opt(text),
        ),
      };

      put(c, 'path', opt(text));
      put(
        c,
        'replies',
        opt(() =>
          Array.from({ length: r.int(3) }, () => {
            const reply: Json = { id: id('p'), name: r.pick(['ack', 'event']), direction: dir() };

            put(reply, 'when', opt(text));
            put(reply, 'fields', fields());
            put(reply, 'example', opt(text));

            return reply;
          }),
        ),
      );
      put(c, 'errors', codes());

      return c;
    },
    async: () => {
      const c = { ...base('async'), name: r.pick(['', 'OrderCreated']), direction: dir() };

      put(c, 'channel', opt(text));
      put(c, 'headers', fields());
      put(c, 'payload', fields());
      put(c, 'example', opt(text));
      put(c, 'errors', codes());

      return c;
    },
    data: () => {
      const c = {
        ...base('data'),
        operation: r.pick(DATA_OPERATIONS),
        object: r.pick(['', 'orders']),
      };

      put(c, 'condition', fields());
      put(c, 'conditionText', opt(text));
      put(c, 'data', fields());
      put(c, 'result', fields());
      put(c, 'example', opt(text));
      put(c, 'errors', codes());
      put(c, 'consistency', opt(text));

      return c;
    },
    generic: () => {
      const c = { ...base('generic'), operation: r.pick(['', 'Upload']) };

      put(c, 'input', fields());
      put(c, 'output', fields());
      put(c, 'inputExample', opt(text));
      put(c, 'outputExample', opt(text));
      put(c, 'errors', codes());

      return c;
    },
  };
  const contract = () => makers[r.pick(CONTRACT_FORM_KEYS)]!();
  // Breaks one contract in a way that the full schema must notice but the envelope must not.
  const damage = (c: Json): Json => {
    const keys = Object.keys(c).filter((k) => k !== 'form');
    const copy = { ...c };

    switch (r.int(4)) {
      case 0:
        delete copy[r.pick(keys)];

        return copy;
      case 1:
        copy[r.pick(keys)] = r.pick([7, null, [], {}, true]);

        return copy;
      case 2:
        copy.form = 'form-of-a-newer-version';

        return copy;
      default:
        return { ...copy, unknown: { deep: [1, { x: null }] } };
    }
  };

  const doc = (damaged: boolean): Json => {
    const edges: Record<string, unknown[]> = {};
    // 1 to 4 edges, never none; most edges hold a few contracts, some up to 20
    const edgeCount = 1 + r.int(4);

    for (let e = 0; e < edgeCount; e++) {
      const size = r.chance(0.3) ? 6 + r.int(15) : 1 + r.int(5);

      edges[id('e')] = Array.from({ length: size }, () => {
        const c = contract();

        return damaged && r.chance(0.4) ? damage(c) : c;
      });
    }

    const out: Json = { formatVersion: 1, schemaId: id('sch'), edges };

    if (r.chance(0.3)) {
      out.futureKey = { a: [1] };
    }

    return out;
  };

  return { doc, contract };
}

describe('ContractDocSchema and ContractsFileSchema', () => {
  const r = rng(460);
  const g = gen(r);
  const docs = Array.from({ length: 400 }, (_, i) => g.doc(i % 2 === 1));

  it('whatever passes the full schema passes the envelope (property over 400 random documents)', () => {
    let full = 0;
    let envelopeOnly = 0;

    for (const doc of docs) {
      const byDoc = ContractDocSchema.safeParse(doc).success;
      const byFile = ContractsFileSchema.safeParse(doc).success;

      if (byDoc) {
        full++;
        expect(byFile, JSON.stringify(doc)).toBe(true);
        // the envelope hands the document on without losing a key
        expect(ContractsFileSchema.parse(doc)).toStrictEqual(doc);
      } else if (byFile) {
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

    for (const doc of docs) {
      for (const list of Object.values(doc.edges as Record<string, unknown[]>)) {
        for (const raw of list) {
          const read = readContract(raw);

          if (ContractDocSchema.safeParse({ ...doc, edges: { e: [raw] } }).success) {
            expect(read.isKnown, JSON.stringify(raw)).toBe(true);
            forms.add((raw as Json).form as string);
          }
        }
      }
    }

    expect([...forms].sort()).toEqual([...CONTRACT_FORM_KEYS].sort());
  });

  it('the sample is not hollow: few empty documents, edges of up to 20 contracts, mostly more than 5 somewhere', () => {
    const sizes = docs
      .flatMap((d) => Object.values(d.edges as Record<string, unknown[]>))
      .map((l) => l.length);
    const empty = docs.filter((d) =>
      Object.values(d.edges as Record<string, unknown[]>).every((l) => l.length === 0),
    );
    const full = docs.filter((d) => ContractDocSchema.safeParse(d).success);

    expect(full.length).toBeGreaterThanOrEqual(100);
    expect(empty.filter((d) => full.includes(d)).length).toBeLessThanOrEqual(full.length * 0.1);
    expect(Math.max(...sizes)).toBe(20);
    expect(sizes.filter((n) => n > 5).length).toBeGreaterThanOrEqual(50);
  });

  it('every key of every form and of every part is written at least once by a clean contract', () => {
    type PartName = keyof typeof CONTRACT_PART_KEYS;
    const seenForm = new Map<string, Set<string>>();
    const seenPart = new Map<PartName, Set<string>>();
    const mark = <K>(m: Map<K, Set<string>>, k: K, o: Json) => {
      const set = m.get(k) ?? new Set<string>();

      for (const key of Object.keys(o)) {
        set.add(key);
      }

      m.set(k, set);
    };

    const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
    const one = (v: unknown): Json[] =>
      v && typeof v === 'object' && !Array.isArray(v) ? [v as Json] : [];
    const fieldsIn = (v: unknown) => arr(v).forEach((f) => mark(seenPart, 'field', f));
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

    for (const doc of docs) {
      for (const list of Object.values(doc.edges as Record<string, unknown[]>)) {
        for (const raw of list) {
          if (!ContractDocSchema.safeParse({ ...doc, edges: { e: [raw] } }).success) {
            continue;
          }

          const c = raw as Json;

          mark(seenForm, c.form as string, c);
          one(c.responsibility).forEach((o) => mark(seenPart, 'responsibility', o));
          FIELD_BLOCKS.forEach((k) => fieldsIn(c[k]));

          if (c.form === 'http') {
            for (const res of arr(c.responses)) {
              mark(seenPart, 'httpResponse', res);
              fieldsIn(res.headers);
              fieldsIn(res.body);
            }
          }

          if (c.form === 'grpc') {
            for (const part of [...one(c.request), ...one(c.response)]) {
              mark(seenPart, 'grpcPart', part);
              fieldsIn(part.fields);
            }

            arr(c.errors).forEach((e) => mark(seenPart, 'grpcError', e));
          } else {
            arr(c.errors).forEach((e) => mark(seenPart, 'code', e));
          }

          if (c.form === 'websocket') {
            one(c.message).forEach((m) => {
              mark(seenPart, 'wsMessage', m);
              fieldsIn(m.fields);
            });

            for (const reply of arr(c.replies)) {
              mark(seenPart, 'wsReply', reply);
              fieldsIn(reply.fields);
            }
          }
        }
      }
    }

    for (const form of CONTRACT_FORM_KEYS) {
      expect([...(seenForm.get(form) ?? [])].sort(), form).toEqual(
        expect.arrayContaining([...CONTRACT_FORM_WRITE_KEYS[form]]),
      );
    }

    for (const part of Object.keys(CONTRACT_PART_KEYS) as PartName[]) {
      expect([...(seenPart.get(part) ?? [])].sort(), part).toEqual(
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
