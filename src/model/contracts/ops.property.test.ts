import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaFile, SchemaNode } from '@/common/types/model/schema/schema';
import { ModelError } from '@/model/ops/errors';
import { syncContractCounts } from './counts';
import { emptyContractsFile } from './file';
import * as ops from './ops';
import { isNamed, queueGroupOf, queueMembers, queueMessages, hasSameContent } from './queue';

enablePatches();

// Properties over generated documents: the generator is a seeded PRNG, so a failure repeats.

function rng(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const int = (r: Rand, n: number) => Math.floor(r() * n);
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[int(r, xs.length)]!;
const chance = (r: Rand, p: number) => r() < p;

interface Case {
  graph: SchemaGraph;
  doc: ContractsFile;
  next(prefix: string): string;
}

// '' and '  ' are names too: a message without one belongs to no group (owner decision)
const NAMES = ['Created', 'Paid', 'Shipped', 'Рождён', '\u{1F600}', '', '  '];
const CHANNELS = [undefined, 'orders', 'billing'];
const TYPES = ['async', 'async', 'async', 'http', 'grpc', 'data', 'generic', 'mystery'];

function generate(seed: number): Case {
  const r = rng(seed);
  let counter = 0;
  const next = (prefix: string) => `${prefix}${counter++}`;
  const nodes: SchemaNode[] = [
    ...['s1', 's2', 's3', 's4'].map((id) => ({ id, type: 'service', name: id })),
    ...['q1', 'q2'].map((id) => ({ id, type: 'queue', name: id })),
    { id: 'db', type: 'database', name: 'db' },
  ];
  const edges: SchemaEdge[] = Array.from({ length: 5 + int(r, 9) }, (_, i) => ({
    id: `e${i}`,
    type: pick(r, TYPES),
    from: { node: pick(r, nodes).id },
    to: { node: pick(r, nodes).id },
  }));
  const field = () => ({ id: next('p'), name: pick(r, ['id', 'total', 'at']), type: 'string' });
  const content = (name: string) => {
    const base = chance(r, 0.7);

    return base
      ? {
          title: `T ${name}`,
          description: 'shared',
          payload: [{ id: next('p'), name: 'id', type: 'string' }],
        }
      : { title: next('T'), ...(chance(r, 0.5) ? { payload: [field(), field()] } : {}) };
  };

  const message = () => {
    const name = pick(r, NAMES);
    const channel = pick(r, CHANNELS);

    return {
      id: next('c'),
      form: 'async',
      name,
      ...(channel === undefined ? {} : { channel }),
      direction: pick(r, ['forward', 'backward']),
      ...(chance(r, 0.3) ? { responsibility: { from: next('r') } } : {}),
      ...content(name),
    };
  };

  const other = () =>
    pick(r, [
      () => ({
        id: next('c'),
        form: 'http',
        method: 'GET',
        path: '/x',
        body: [field(), field()],
        responses: [{ id: next('p'), status: 200, headers: [field()] }],
      }),
      () => ({ id: next('c'), form: 'grpc', service: 's', method: 'm', call: 'unary' }),
      () => ({ id: next('c'), form: 'generic', operation: 'op', input: [field()] }),
      () => ({ id: next('c'), form: 'future', x: 1 }),
      () => 'junk',
    ])();
  const docEdges: Record<string, unknown[]> = {};

  for (const e of edges) {
    if (chance(r, 0.25)) {
      continue;
    }

    docEdges[e.id] = chance(r, 0.1)
      ? []
      : Array.from({ length: 1 + int(r, 4) }, () => (chance(r, 0.6) ? message() : other()));
  }

  // The same message written by hand on another edge: equal data, other ids of the parts (SSD-526)
  for (const e of edges) {
    for (const m of asRecords(docEdges[e.id])) {
      if (m['form'] !== 'async' || !Array.isArray(m['payload']) || !chance(r, 0.9)) {
        continue;
      }

      const queues = [e.from.node, e.to.node].filter((n) => n.startsWith('q'));
      const near = edges.filter((x) => queues.some((q) => x.from.node === q || x.to.node === q));

      if (near.length === 0) {
        continue;
      }

      const to = pick(r, near).id;
      const sibling = {
        ...structuredClone(m),
        id: next('c'),
        payload: (m['payload'] as Record<string, unknown>[]).map((p) => ({ ...p, id: next('p') })),
      };

      docEdges[to] = [...(docEdges[to] ?? []), sibling];
    }
  }

  if (chance(r, 0.5)) {
    docEdges['orphan'] = [message()];
  }

  return {
    graph: { nodes, edges },
    doc: { ...emptyContractsFile('sch_p'), edges: docEdges },
    next,
  };
}

interface Step {
  name: string;
  edgeIds: string[];
  /** The contract whose content, name or parts are edited: its group may be written to as well. */
  target?: { edgeId: string; contractId: string };
  run: (d: Draft<ContractsFile>) => void;
}

const asRecords = (xs: readonly unknown[] | undefined): Record<string, unknown>[] =>
  (xs ?? []).filter(
    (c): c is Record<string, unknown> =>
      typeof c === 'object' &&
      c !== null &&
      !Array.isArray(c) &&
      typeof (c as { id?: unknown }).id === 'string',
  );

/** A random valid call of one operation, or null when the document has nothing to apply it to. */
function step(kind: string, c: Case, doc: ContractsFile, r: Rand): Step | null {
  const g = c.graph;
  const withContracts = g.edges.filter((e) => asRecords(doc.edges[e.id]).length > 0);
  const anyContract = () => {
    if (withContracts.length === 0) {
      return null;
    }

    const e = pick(r, withContracts);

    return { e, c: pick(r, asRecords(doc.edges[e.id])) };
  };

  const partLists = ['payload', 'headers', 'body', 'input', 'query'];

  switch (kind) {
    case 'addContract': {
      const e = pick(r, g.edges);
      const ids = asRecords(doc.edges[e.id]);
      const queueish = chance(r, 0.6);
      const contract = (queueish
        ? {
            id: c.next('c'),
            form: 'async',
            name: pick(r, NAMES),
            direction: pick(r, ['forward', 'backward']),
            ...(chance(r, 0.5) ? { channel: pick(r, CHANNELS) } : {}),
          }
        : { id: c.next('c'), form: 'http', method: 'GET', path: '/n' }) as unknown as Contract;
      const after = ids.length > 0 && chance(r, 0.5) ? (pick(r, ids)['id'] as string) : undefined;

      return {
        name: kind,
        edgeIds: [e.id],
        run: (d) =>
          ops.addContract(d, g, {
            edgeId: e.id,
            contract,
            ...(after === undefined ? {} : { after }),
          }),
      };
    }

    case 'setContractValue': {
      const t = anyContract();

      if (t === null) {
        return null;
      }

      const lists = partLists.filter(
        (k) => Array.isArray(t.c[k]) && (t.c[k] as unknown[]).length > 0,
      );
      const choices: { path: (string | number | { id: string })[]; value: unknown }[] = [
        { path: ['title'], value: pick(r, ['', 'New', '  x\n ', undefined]) },
        { path: ['description'], value: pick(r, ['', 'text\n\n', undefined]) },
        { path: ['example'], value: pick(r, ['', '{"a":1}\n']) },
        { path: ['responsibility', 'to'], value: pick(r, ['', 'owner']) },
        { path: ['name'], value: pick(r, NAMES) },
        { path: ['channel'], value: pick(r, ['', 'orders', 'billing']) },
        { path: ['direction'], value: pick(r, ['forward', 'backward']) },
        { path: [pick(r, partLists)], value: [{ id: c.next('p'), name: 'n', type: 'string' }] },
      ];

      for (const k of lists) {
        const part = pick(r, t.c[k] as { id: string }[]);

        choices.push({ path: [k, { id: part.id }, 'description'], value: pick(r, ['', 'd']) });
        choices.push({
          path: [k, int(r, (t.c[k] as unknown[]).length), 'name'],
          value: pick(r, ['', 'nn']),
        });
      }

      const ch = pick(r, choices);

      return {
        name: kind,
        edgeIds: [t.e.id],
        target: { edgeId: t.e.id, contractId: t.c['id'] as string },
        run: (d) =>
          ops.setContractValue(d, g, { edgeId: t.e.id, contractId: t.c['id'] as string, ...ch }),
      };
    }

    case 'removeContract': {
      const t = anyContract();

      return t === null
        ? null
        : {
            name: kind,
            edgeIds: [t.e.id],
            run: (d) =>
              ops.removeContract(d, g, { edgeId: t.e.id, contractId: t.c['id'] as string }),
          };
    }

    case 'duplicateContract': {
      const t = anyContract();

      if (t === null) {
        return null;
      }

      const newId = c.next('d');

      return {
        name: kind,
        edgeIds: [t.e.id],
        run: (d) =>
          ops.duplicateContract(d, g, {
            edgeId: t.e.id,
            contractId: t.c['id'] as string,
            newId,
            titleSuffix: '(копия)',
            queueNameSuffix: 'Copy',
          }),
      };
    }

    case 'moveContract': {
      const t = anyContract();

      if (t === null) {
        return null;
      }

      const to = int(
        r,
        asRecords(doc.edges[t.e.id]).length === (doc.edges[t.e.id] as unknown[]).length
          ? (doc.edges[t.e.id] as unknown[]).length
          : 1,
      );

      return {
        name: kind,
        edgeIds: [t.e.id],
        run: (d) =>
          ops.moveContract(d, g, {
            edgeId: t.e.id,
            contractId: t.c['id'] as string,
            to: Math.min(to, (doc.edges[t.e.id] as unknown[]).length - 1),
          }),
      };
    }

    case 'addContractPart': {
      const t = anyContract();

      if (t === null) {
        return null;
      }

      const base = { edgeId: t.e.id, contractId: t.c['id'] as string, path: [pick(r, partLists)] };
      const part = { id: c.next('p'), name: 'added', type: 'string' };

      return {
        name: kind,
        edgeIds: [t.e.id],
        target: { edgeId: t.e.id, contractId: t.c['id'] as string },
        run: (d) => ops.addContractPart(d, g, { ...base, part }),
      };
    }

    case 'removeContractPart':
    case 'moveContractPart': {
      const candidates = withContracts.flatMap((e) =>
        asRecords(doc.edges[e.id]).flatMap((ct) =>
          partLists
            .filter(
              (k) =>
                Array.isArray(ct[k]) &&
                (ct[k] as { id?: unknown }[]).some((p) => typeof p?.id === 'string'),
            )
            .map((k) => ({ e, ct, k })),
        ),
      );

      if (candidates.length === 0) {
        return null;
      }

      const { e, ct, k } = pick(r, candidates);
      const arr = ct[k] as { id?: unknown }[];
      const part = pick(
        r,
        arr.filter((p) => typeof p?.id === 'string'),
      );
      const base = { edgeId: e.id, contractId: ct['id'] as string, path: [k] };

      if (kind === 'removeContractPart') {
        return {
          name: kind,
          edgeIds: [e.id],
          target: { edgeId: e.id, contractId: ct['id'] as string },
          run: (d) => ops.removeContractPart(d, g, { ...base, partId: part.id as string }),
        };
      }

      return {
        name: kind,
        edgeIds: [e.id],
        target: { edgeId: e.id, contractId: ct['id'] as string },
        run: (d) =>
          ops.moveContractPart(d, g, {
            ...base,
            partId: part.id as string,
            to: int(r, arr.length),
          }),
      };
    }

    case 'joinQueueMessage': {
      const t = anyContract();

      return t === null
        ? null
        : {
            name: kind,
            edgeIds: [t.e.id],
            run: (d) =>
              ops.joinQueueMessage(d, g, { edgeId: t.e.id, contractId: t.c['id'] as string }),
          };
    }

    case 'attachQueueMessage': {
      const queues = g.nodes.filter((n) => n.type === 'queue');
      const q = pick(r, queues);
      const members = queueMembers(g, doc, q.id).filter((m) => isNamed(m.name));
      const targets = g.edges.filter(
        (e) =>
          (e.from.node === q.id) !== (e.to.node === q.id) &&
          !queues.some((n) => n.id !== q.id && (n.id === e.from.node || n.id === e.to.node)),
      );

      if (members.length === 0 || targets.length === 0) {
        return null;
      }

      const src = pick(r, members);
      const target = pick(r, targets);
      const newId = c.next('a');

      return {
        name: kind,
        edgeIds: [target.id],
        run: (d) =>
          ops.attachQueueMessage(d, g, {
            edgeId: target.id,
            newId,
            source: { edgeId: src.copy.edgeId, contractId: src.copy.contractId },
            role: pick(r, ['publishes', 'reads']),
          }),
      };
    }
  }

  return null;
}

const KINDS = [
  'addContract',
  'setContractValue',
  'removeContract',
  'duplicateContract',
  'moveContract',
  'addContractPart',
  'removeContractPart',
  'moveContractPart',
  'joinQueueMessage',
  'attachQueueMessage',
];

const fileText = (doc: ContractsFile): string =>
  JSON.stringify({
    ...doc,
    edges: Object.fromEntries(Object.entries(doc.edges).sort(([a], [b]) => (a < b ? -1 : 1))),
  });

/** Reverse patches restore the source byte for byte (the key of an edge that goes with its last contract: in the order of the file). */
function expectUndoExact(
  before: ContractsFile,
  after: ContractsFile,
  inverse: Parameters<typeof applyPatches>[1],
  patches: Parameters<typeof applyPatches>[1],
) {
  const back = applyPatches(after, inverse);

  expect(fileText(back)).toBe(fileText(before));

  if (Object.keys(after.edges).length >= Object.keys(before.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(before));
  }

  expect(JSON.stringify(applyPatches(before, patches))).toBe(JSON.stringify(after));
}

/**
 * What an operation may touch (3.5): the edges it names, and for an edit of a queue message the edges of the group
 * found BEFORE the edit. Every patch starts at `['edges', <such an edge>]`; the rest of the document, every other
 * edge and, inside these edges, every contract outside the group are the same as before. Returns how many
 * per-contract checks of the target's edges it made: a length per edge, an exemption or a comparison per contract
 * (0 when the step has no target or the loop did not run).
 */
function expectInScope(
  c: Case,
  before: ContractsFile,
  after: ContractsFile,
  patches: Patch[],
  s: Step,
): number {
  const group =
    s.target === undefined
      ? null
      : queueGroupOf(c.graph, before, { edgeId: s.target.edgeId, contractId: s.target.contractId });
  const members = new Set(
    s.target === undefined
      ? []
      : [
          `${s.target.edgeId}/${s.target.contractId}`,
          ...(group?.copies ?? []).map((cp) => `${cp.edgeId}/${cp.contractId}`),
        ],
  );
  const allowed = new Set([...s.edgeIds, ...[...members].map((m) => m.split('/')[0]!)]);

  for (const p of patches) {
    expect(p.path[0], `${s.name}: ${JSON.stringify(p.path)}`).toBe('edges');
    expect(allowed.has(p.path[1] as string), `${s.name}: ${JSON.stringify(p.path)}`).toBe(true);
  }

  const { edges: beforeEdges, ...beforeRest } = before;
  const { edges: afterEdges, ...afterRest } = after;

  expect(afterRest).toEqual(beforeRest);

  for (const id of new Set([...Object.keys(beforeEdges), ...Object.keys(afterEdges)])) {
    if (allowed.has(id)) {
      continue;
    }

    expect(afterEdges[id]).toBe(beforeEdges[id]);
  }

  if (s.target === undefined) {
    return 0;
  }

  let compared = 0;

  for (const id of allowed) {
    const was = (beforeEdges[id] ?? []) as { id?: string }[];
    const now = (afterEdges[id] ?? []) as unknown[];

    expect(now).toHaveLength(was.length);
    compared += 1;
    was.forEach((raw, i) => {
      compared += 1;

      if (!members.has(`${id}/${raw.id}`)) {
        expect(now[i]).toEqual(raw);
      }
    });
  }

  return compared;
}

/** The data of a message without ids of the parts and without own keys, written here and not taken from the model. */
function dataOf(value: unknown, inArray = false): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => dataOf(v, true));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([k, v]) => v !== undefined && !(inArray && k === 'id'))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, dataOf(v)]),
  );
}

const OWN = new Set(['id', 'form', 'direction', 'responsibility', 'channel', 'name']);
const sharedData = (raw: Record<string, unknown>) =>
  JSON.stringify(dataOf(Object.fromEntries(Object.entries(raw).filter(([k]) => !OWN.has(k)))));

/** Part ids of the copies of a group that differ from each other: the generator must produce such groups. */
function groupsWithOtherIds(g: SchemaGraph, doc: ContractsFile): number {
  let n = 0;

  for (const q of queueIds(g)) {
    const members = queueMembers(g, doc, q);

    for (const grp of queueMessages(g, doc, q)) {
      const texts = new Set(
        grp.copies.map((cp) =>
          JSON.stringify(
            members.find((m) => m.copy.edgeId === cp.edgeId && m.copy.contractId === cp.contractId)!
              .raw['payload'] ?? null,
          ),
        ),
      );

      if (texts.size > 1) {
        n += 1;
      }
    }
  }

  return n;
}

const queueIds = (g: SchemaGraph) => g.nodes.filter((n) => n.type === 'queue').map((n) => n.id);

/** Every copy is in exactly one group; the copies of a group have one key and equal shared content. */
function expectGroupsSound(g: SchemaGraph, doc: ContractsFile) {
  for (const q of queueIds(g)) {
    const members = queueMembers(g, doc, q);
    const groups = queueMessages(g, doc, q);
    const seen = groups.flatMap((x) => x.copies.map((cp) => `${cp.edgeId}/${cp.contractId}`));

    expect(seen.length).toBe(new Set(seen).size);
    expect([...seen].sort()).toEqual(
      members.map((m) => `${m.copy.edgeId}/${m.copy.contractId}`).sort(),
    );

    for (const grp of groups) {
      const ms = grp.copies.map((cp) =>
        members.find((m) => m.copy.edgeId === cp.edgeId && m.copy.contractId === cp.contractId)!,
      );

      for (const m of ms) {
        expect([m.channel, m.name]).toEqual([grp.key.channel, grp.key.name]);
        expect(hasSameContent(m.raw, ms[0]!.raw)).toBe(true);
        // the invariant of SSD-526, checked by a comparison that is not the model's: equal data without part ids
        expect(sharedData(m.raw)).toBe(sharedData(ms[0]!.raw));
      }

      // a message without a name is in no group with others
      if (!isNamed(grp.key.name)) {
        expect(grp.copies).toHaveLength(1);
      }
    }
  }
}

describe('the reverse patches of every operation restore the document byte for byte (NFR-17)', () => {
  const DOCS = 250;

  for (const kind of KINDS) {
    it(`${kind}: ${DOCS} generated documents`, () => {
      let applied = 0;

      for (let seed = 1; seed <= DOCS; seed++) {
        const c = generate(seed * 7919);
        const r = rng(seed);
        const s = step(kind, c, c.doc, r);

        if (s === null) {
          continue;
        }

        const [next, patches, inverse] = produceWithPatches(c.doc, s.run);

        expectUndoExact(c.doc, next, inverse, patches);
        expectInScope(c, c.doc, next, patches, s);
        applied += 1;
      }

      // the control: the generator gives the operation something to do in most documents
      expect(applied).toBeGreaterThanOrEqual(DOCS * 0.6);
    });
  }

  it('the borders: an empty document, an edge without contracts, an empty list, an orphan', () => {
    const c = generate(1);
    const edgeId = c.graph.edges[0]!.id;
    const empty = emptyContractsFile('sch_p');

    for (const doc of [
      empty,
      { ...empty, edges: { [edgeId]: [] } },
      { ...empty, edges: { ghost: [{ id: 'x', form: 'http', method: 'GET', path: '/' }] } },
    ]) {
      const contract = { id: 'n1', form: 'http', method: 'GET', path: '/' } as unknown as Contract;
      const [next, patches, inverse] = produceWithPatches(doc, (d) =>
        ops.addContract(d, c.graph, { edgeId, contract }),
      );

      expectUndoExact(doc, next, inverse, patches);
      const [n2, p2, i2] = produceWithPatches(next, (d) =>
        ops.removeContract(d, c.graph, { edgeId, contractId: 'n1' }),
      );

      expectUndoExact(next, n2, i2, p2);
      expect(Object.keys(n2.edges)).not.toContain(edgeId);
    }
  });
});

const SCOPE_SHARE = 0.3;

describe('a random sequence of operations keeps the data sound', () => {
  for (const seed of [11, 22, 33, 44]) {
    it(`seed ${seed}: 500 operations`, () => {
      const c = generate(seed);
      const r = rng(seed * 31);
      let doc = c.doc;
      const schema: SchemaFile = {
        formatVersion: 1,
        id: 'sch_p',
        kind: 'architecture',
        name: 'p',
        ...c.graph,
        layout: { nodes: {}, edges: {} },
      };
      let done = 0;
      let reachedGroups = 0;
      let unnamed = 0;
      let groupEdits = 0;
      let scopeDeep = 0;
      let otherIds = 0;
      let guard = 0;

      while (done < 500 && guard++ < 5000) {
        const s = step(pick(r, KINDS), c, doc, r);

        if (s === null) {
          continue;
        }

        const groupsBefore = queueIds(c.graph).flatMap((q) => queueMessages(c.graph, doc, q));
        const [next, patches, inverse] = produceWithPatches(doc, s.run);

        expectUndoExact(doc, next, inverse, patches);
        // counted at the call: the step has a target AND the loop of per-contract comparisons made at least one
        const compared = expectInScope(c, doc, next, patches, s);

        if (s.target !== undefined) {
          // every edge the step names had its length compared and every contract of it passed the per-contract check
          // (the edges of the group come on top)
          const named = new Set([...s.edgeIds, s.target.edgeId]);
          const least = [...named].reduce((n, id) => n + 1 + (doc.edges[id]?.length ?? 0), 0);

          expect(compared, `${s.name}: per-contract checks`).toBeGreaterThanOrEqual(least);

          if (compared >= 1) {
            scopeDeep += 1;
          }
        }

        expectGroupsSound(c.graph, next);

        // Р-03: copies that were one message are still one message after an edit of shared content, a name or a
        // block; unless the name became blank: a message without a name is in no group, each copy stands alone
        if (s.name === 'setContractValue' || s.name.endsWith('Part')) {
          const where = new Map<string, number>();

          queueIds(c.graph)
            .flatMap((q) => queueMessages(c.graph, next, q))
            .forEach((g, i) =>
              g.copies.forEach((cp) => where.set(`${cp.edgeId}/${cp.contractId}`, i)),
            );

          for (const before of groupsBefore) {
            const homes = new Set(
              before.copies.map((cp) => where.get(`${cp.edgeId}/${cp.contractId}`)),
            );
            const named = isNamed(
              queueMembers(c.graph, next, before.key.queueId).find(
                (m) => m.copy.contractId === before.copies[0]!.contractId,
              )!.name,
            );

            expect(homes.size).toBe(named ? 1 : before.copies.length);
          }
        }

        otherIds += groupsWithOtherIds(c.graph, doc);
        reachedGroups += groupsBefore.filter((g) => g.copies.length > 1).length;
        unnamed += groupsBefore.filter((g) => !isNamed(g.key.name)).length;

        if (
          s.target !== undefined &&
          (queueGroupOf(c.graph, doc, { edgeId: s.target.edgeId, contractId: s.target.contractId })
            ?.copies.length ?? 0) > 1
        ) {
          groupEdits += 1;
        }

        // the index: after any operation the reconciliation makes it equal to the document
        const synced = produceWithPatches(schema, (d) => syncContractCounts(d, next))[0];

        for (const e of synced.edges) {
          const n = (next.edges[e.id] ?? []).length;

          expect(e.contractCount ?? 0).toBe(n);
        }

        const scoped = produceWithPatches(schema, (d) => syncContractCounts(d, next, s.edgeIds))[0];

        for (const id of s.edgeIds) {
          expect(scoped.edges.find((e) => e.id === id)!.contractCount ?? 0).toBe(
            (next.edges[id] ?? []).length,
          );
        }

        doc = next;
        done += 1;
      }

      expect(done).toBe(500);
      // the control: the sequence did meet messages that share a queue
      expect(reachedGroups).toBeGreaterThan(50);
      // the controls of the scope check and of the rule for a message without a name: both happened
      expect(unnamed).toBeGreaterThan(20);
      expect(groupEdits).toBeGreaterThan(5);
      // the control of SSD-526: the sequence did meet groups whose copies have other ids of the parts
      expect(otherIds).toBeGreaterThan(20);
      // the control of the early return in expectInScope: steps without a target are legal, but the per-contract
      // check of the target must have run in a real share of the steps
      expect(
        scopeDeep,
        `the per-contract scope check ran in ${scopeDeep} of ${done} steps`,
      ).toBeGreaterThanOrEqual(done * SCOPE_SHARE);
    });
  }

  it('an operation that fails changes nothing (the draft is not half written)', () => {
    let rejected = 0;

    for (let seed = 1; seed <= 200; seed++) {
      const c = generate(seed * 104729);
      const r = rng(seed);
      const t = asRecords(Object.values(c.doc.edges).flat() as unknown[])[0];
      const edge = c.graph.edges.find((e) => asRecords(c.doc.edges[e.id]).some((x) => x === t));

      if (t === undefined || edge === undefined) {
        continue;
      }

      const bad: Step[] = [
        {
          name: 'a',
          edgeIds: [],
          run: (d) =>
            ops.setContractValue(d, c.graph, {
              edgeId: edge.id,
              contractId: t['id'] as string,
              path: [pick(r, ['title', 'payload']), { id: 'zz' }, 'x'],
              value: 'v',
            }),
        },
        {
          name: 'b',
          edgeIds: [],
          run: (d) =>
            ops.addContractPart(d, c.graph, {
              edgeId: edge.id,
              contractId: t['id'] as string,
              path: ['payload'],
              part: { id: '' },
            }),
        },
        {
          name: 'c',
          edgeIds: [],
          run: (d) =>
            ops.moveContractPart(d, c.graph, {
              edgeId: edge.id,
              contractId: t['id'] as string,
              path: ['payload'],
              partId: 'zz',
              to: 0,
            }),
        },
        {
          name: 'd',
          edgeIds: [],
          run: (d) =>
            ops.duplicateContract(d, c.graph, {
              edgeId: edge.id,
              contractId: t['id'] as string,
              newId: t['id'] as string,
              titleSuffix: 's',
              queueNameSuffix: 'c',
            }),
        },
        {
          name: 'e',
          edgeIds: [],
          run: (d) =>
            ops.moveContract(d, c.graph, {
              edgeId: edge.id,
              contractId: t['id'] as string,
              to: 999,
            }),
        },
      ];

      for (const s of bad) {
        const copy = structuredClone(c.doc) as Draft<ContractsFile>;
        const before = JSON.stringify(copy);

        expect(() => s.run(copy)).toThrow(ModelError);
        expect(JSON.stringify(copy)).toBe(before);
        rejected += 1;
      }
    }

    expect(rejected).toBeGreaterThan(500);
  });
});
