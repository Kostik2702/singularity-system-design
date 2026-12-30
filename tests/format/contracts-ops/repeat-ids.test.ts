// Model operations when part and contract ids repeat. Expectations are counted by hand: a part is recognised by the
// unknown key `mark`, a contract by its place on the link.
import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import {
  addContractPart,
  emptyContractsFile,
  joinQueueMessage,
  moveContractPart,
  partAddresses,
  partStep,
  removeContractPart,
  setContractValue,
  usageCount,
} from '@/model/contracts';
import { CONTRACT_FORMS, readContract } from '@/model/contracts/forms';
import { queueGroupOf } from '@/model/contracts/queue';
import { serializeContracts } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';

enablePatches();

const graph = {
  nodes: [
    createNode('s1', 'service'),
    createNode('q', 'queue'),
    createNode('s2', 'service'),
    createNode('s3', 'service'),
  ],
  edges: [
    createEdgeBetween('e1', 'async', { from: 's1', to: 'q' }),
    createEdgeBetween('e2', 'async', { from: 'q', to: 's2' }),
    createEdgeBetween('e3', 'async', { from: 'q', to: 's3' }),
    createEdgeBetween('web', 'http', { from: 's1', to: 's2' }),
  ],
} as unknown as SchemaGraph;

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return { ...emptyContractsFile('sch_1'), edges } as ContractsFile;
}

/** Also checks that undo and redo restore the content and the file text exactly */
function run(doc: ContractsFile, op: (draft: ContractsFile) => void): ContractsFile {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile);
  });
  const undone = applyPatches(next, inverse);

  expect(undone).toEqual(doc);
  expect(serializeContracts(undone)).toBe(serializeContracts(doc));
  expect(applyPatches(undone, patches)).toEqual(next);

  return next;
}

/** `p:A` is a part with id `p` and content A, kept in `mark` */
function parts(spec: string, extra: (mark: string) => RawRecord = () => ({})): RawRecord[] {
  return spec
    .split(' ')
    .filter((text) => text !== '')
    .map((text) => {
      const [id, mark] = text.split(':') as [string, string];

      return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
    });
}

function show(list: unknown): string {
  return (list as RawRecord[])
    .map((part) => `${String(part['id'])}:${String(part['mark'])}`)
    .join(' ');
}

/** The address the screen builds for the part at `place` */
function getAddress(list: unknown, place: number) {
  return partAddresses((list as RawRecord[]).map((part) => part['id'] as string))[place]!;
}

function http(extra: RawRecord): RawRecord {
  return { id: 'h', form: 'http', method: 'GET', path: '/x', ...extra };
}

const web = { edgeId: 'web', contractId: 'h' };

function at(doc: ContractsFile, edgeId: string, place = 0) {
  return (doc.edges[edgeId] as unknown as RawRecord[])[place]!;
}

describe('editing the value of the second part with the same id', () => {
  it.each<[string, { contract: RawRecord; key: string; field: string; value: unknown }]>([
    [
      'an HTTP response',
      { contract: http({}), key: 'responses', field: 'description', value: 'new' },
    ],
    [
      'an HTTP response, the code',
      { contract: http({}), key: 'responses', field: 'status', value: 503 },
    ],
    [
      'an HTTP response, the example',
      { contract: http({}), key: 'responses', field: 'example', value: '{}' },
    ],
    [
      'a reply message',
      {
        contract: { id: 'h', form: 'websocket', message: { name: 'm', direction: 'forward' } },
        key: 'replies',
        field: 'direction',
        value: 'backward',
      },
    ],
    [
      'a gRPC error',
      {
        contract: { id: 'h', form: 'grpc', service: 's', method: 'm', call: 'unary' },
        key: 'errors',
        field: 'status',
        value: 'ABORTED',
      },
    ],
    [
      'a Data error',
      {
        contract: { id: 'h', form: 'data', operation: 'read', object: 'o' },
        key: 'errors',
        field: 'code',
        value: 'E9',
      },
    ],
    ['a request field, the name', { contract: http({}), key: 'query', field: 'name', value: 'x' }],
    [
      'a request field, the type',
      { contract: http({}), key: 'query', field: 'type', value: 'number' },
    ],
    [
      'a request field, the required flag',
      { contract: http({}), key: 'query', field: 'required', value: true },
    ],
  ])('%s', (_name, { contract, key, field, value }) => {
    const list = parts('p:A p:B');
    const doc = docOf({ web: [{ ...contract, [key]: list }] });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { ...web, path: [key, 1, field], value }),
    );

    expect(at(next, 'web')[key]).toEqual([list[0], { ...list[1], [field]: value }]);
  });
});

describe('removal and order', () => {
  it.each([
    ['p:A p:B', 1, 'p:A'],
    ['p:A p:B', 0, 'p:B'],
    ['p:A p:B p:C', 1, 'p:A p:C'],
    ['p:A p:B p:C', 2, 'p:A p:B'],
    ['p:A q:C p:B', 2, 'p:A q:C'],
    ['q:C p:A p:B', 1, 'q:C p:B'],
  ])('[%s], "Delete" at place %i', (was, place, becomes) => {
    for (const key of ['responses', 'query']) {
      const list = parts(was);
      const next = run(docOf({ web: [http({ [key]: list })] }), (draft) =>
        removeContractPart(draft, graph, { ...web, path: [key], partId: getAddress(list, place) }),
      );

      expect(show(at(next, 'web')[key])).toBe(becomes);
    }
  });

  for (const { was, from, to, becomes } of [
    { was: 'p:A p:B', from: 1, to: 0, becomes: 'p:B p:A' },
    { was: 'p:A p:B', from: 0, to: 1, becomes: 'p:B p:A' },
    { was: 'p:A q:C p:B', from: 2, to: 1, becomes: 'p:A p:B q:C' },
    { was: 'p:A p:B p:C', from: 1, to: 2, becomes: 'p:A p:C p:B' },
    { was: 'p:A p:B q:C', from: 2, to: 1, becomes: 'p:A q:C p:B' },
  ]) {
    it(`[${was}], from place ${from} to ${to}`, () => {
      const list = parts(was);
      const next = run(docOf({ web: [http({ responses: list })] }), (draft) =>
        moveContractPart(draft, graph, {
          ...web,
          path: ['responses'],
          partId: getAddress(list, from),
          to,
        }),
      );

      expect(show(at(next, 'web')['responses'])).toBe(becomes);
    });
  }
});

describe('a duplicate inside a duplicate', () => {
  const body = (card: string) => parts(`f:${card}X f:${card}Y`);
  const start = () =>
    docOf({
      web: [
        http({
          responses: [
            { id: 'p', mark: 'A', body: body('a') },
            { id: 'p', mark: 'B', body: body('b') },
          ],
        }),
      ],
    });
  const inBody: ContractPath = ['responses', 1, 'body'];

  it.each<[string, { op: (draft: ContractsFile) => void; order: string; lastName: string }]>([
    [
      'renaming',
      {
        op: (draft) =>
          setContractValue(draft, graph, { ...web, path: [...inBody, 1, 'name'], value: 'new' }),
        order: 'f:bX f:bY',
        lastName: 'new',
      },
    ],
    [
      'removing',
      {
        op: (draft) => removeContractPart(draft, graph, { ...web, path: inBody, partId: 1 }),
        order: 'f:bX',
        lastName: 'nbX',
      },
    ],
    [
      'moving up',
      {
        op: (draft) => moveContractPart(draft, graph, { ...web, path: inBody, partId: 1, to: 0 }),
        order: 'f:bY f:bX',
        lastName: 'nbX',
      },
    ],
  ])('%s', (_name, { op, order, lastName }) => {
    const cards = at(run(start(), op), 'web')['responses'] as RawRecord[];

    expect(cards[0]).toEqual({ id: 'p', mark: 'A', body: body('a') });
    const list = cards[1]!['body'] as RawRecord[];

    expect(show(list)).toBe(order);
    expect(list.at(-1)!['name']).toBe(lastName);
  });
});

describe('long work matches the reference', () => {
  /** `mulberry32`: the same sequence for the same seed */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  type Patches = Parameters<typeof applyPatches>[1];

  interface Done {
    undo: Patches;
    redo: Patches;
    before: RawRecord[];
    after: RawRecord[];
  }

  interface Counts {
    set: number;
    remove: number;
    move: number;
    add: number;
    undo: number;
    redo: number;
    repeats: number;
  }

  interface Session {
    nextInteger: (count: number) => number;
    model: RawRecord[]; // The reference model: a plain array
    doc: ContractsFile;
    done: Done[];
    undone: Done[];
    seen: Counts;
    nextMark: number;
  }

  interface Drawn {
    step: number;
    place: number;
    partId: ReturnType<typeof getAddress> | '';
    kind: number;
  }

  const counts = (): Counts => ({
    set: 0,
    remove: 0,
    move: 0,
    add: 0,
    undo: 0,
    redo: 0,
    repeats: 0,
  });
  const made = (nextInteger: Session['nextInteger'], i: number): RawRecord => ({
    id: 'pqr'[nextInteger(3)]!,
    name: `n${i}`,
    type: 'string',
    mark: i,
  });

  function act(session: Session, op: (draft: ContractsFile) => void, after: RawRecord[]): void {
    const [next, patches, inverse] = produceWithPatches(session.doc, (draft) =>
      op(draft as ContractsFile),
    );

    session.doc = next;
    session.done.push({ undo: inverse, redo: patches, before: session.model, after });
    session.undone.length = 0;
    session.model = after;
  }

  function setName(session: Session, { step, place, partId }: Drawn): void {
    const value = `s${step}`;
    const after = session.model.map((part, index) =>
      index === place ? { ...part, name: value } : part,
    );
    const path = ['query', partStep(partId as Parameters<typeof partStep>[0]), 'name'];

    session.seen.set += 1;
    act(session, (draft) => setContractValue(draft, graph, { ...web, path, value }), after);
  }

  function removeAt(session: Session, { place, partId }: Drawn): void {
    const after = session.model.filter((_, index) => index !== place);
    const args = { ...web, path: ['query'], partId: partId as Exclude<Drawn['partId'], ''> };

    session.seen.remove += 1;
    act(session, (draft) => removeContractPart(draft, graph, args), after);
  }

  function moveFrom(session: Session, { place, partId }: Drawn): void {
    const to = session.nextInteger(session.model.length);
    const after = session.model.filter((_, index) => index !== place);
    const args = { ...web, path: ['query'], partId: partId as Exclude<Drawn['partId'], ''>, to };

    session.seen.move += 1;
    after.splice(to, 0, session.model[place]!);
    act(session, (draft) => moveContractPart(draft, graph, args), after);
  }

  // The application only ever adds a new id: repeats come from the starting list
  function addPart(session: Session, { step }: Drawn): void {
    const part = { ...made(session.nextInteger, session.nextMark++), id: `new${step}` };

    session.seen.add += 1;
    act(session, (draft) => addContractPart(draft, graph, { ...web, path: ['query'], part }), [
      ...session.model,
      part,
    ]);
  }

  function undoLast(session: Session): void {
    const last = session.done.pop()!;

    session.seen.undo += 1;
    session.doc = applyPatches(session.doc, last.undo);
    session.undone.push(last);
    session.model = last.before;
  }

  function redoLast(session: Session): void {
    const last = session.undone.pop()!;

    session.seen.redo += 1;
    session.doc = applyPatches(session.doc, last.redo);
    session.done.push(last);
    session.model = last.after;
  }

  function changeList(session: Session, drawn: Drawn) {
    const { length } = session.model;

    if (drawn.kind < 4 && length > 0) {
      setName(session, drawn);
    } else if (drawn.kind < 6 && length > 0) {
      removeAt(session, drawn);
    } else if (drawn.kind < 8 && length > 1) {
      moveFrom(session, drawn);
    } else if (drawn.kind < 9) {
      addPart(session, drawn);
    } else {
      return false;
    }

    return true;
  }

  function playStep(session: Session, step: number): void {
    const place = session.nextInteger(session.model.length);
    const partId = session.model.length > 0 ? getAddress(session.model, place) : '';

    if (typeof partId === 'number') {
      session.seen.repeats += 1;
    }

    const drawn = { step, place, partId, kind: session.nextInteger(12) };

    if (changeList(session, drawn)) {
      return;
    }

    if (drawn.kind < 11 && session.done.length > 0) {
      undoLast(session);
    } else if (session.undone.length > 0) {
      redoLast(session);
    }
  }

  function startSession(seed: number): Session {
    const nextRandom = random(seed);
    const nextInteger = (count: number) => Math.floor(nextRandom() * count);
    const model = Array.from({ length: 2 + nextInteger(7) }, (_, i) => made(nextInteger, i));
    const doc = docOf({ web: [http({ query: structuredClone(model) })] });

    return { nextInteger, model, doc, done: [], undone: [], seen: counts(), nextMark: 100 };
  }

  function play(seed: number) {
    const session = startSession(seed);
    const first = structuredClone(session.model);
    const start = session.doc;

    for (let i = 0; i < 200; i++) {
      playStep(session, i);
      expect(at(session.doc, 'web')['query'] ?? []).toEqual(session.model);
    }

    const { done, seen } = session;
    let { doc } = session;
    const end = JSON.stringify(doc);

    while (done.length > 0) {
      doc = applyPatches(doc, done.pop()!.undo);
    }

    expect(doc).toEqual(start);
    expect(at(doc, 'web')['query']).toEqual(first);

    return { end, seen };
  }

  it('100 seeds of 200 actions each; a rerun gives the same', () => {
    const total = counts();

    for (let seed = 1; seed <= 100; seed++) {
      const { end, seen } = play(seed);

      if (seed <= 10) {
        expect(play(seed).end).toBe(end);
      }

      for (const key of Object.keys(total) as (keyof typeof total)[]) {
        total[key] += seen[key];
      }
    }

    // Control: every kind of action happened, and repeated ids were among the addresses
    for (const count of Object.values(total)) {
      expect(count).toBeGreaterThan(300);
    }
  });
});

describe('warning paths', () => {
  const warnings = (contract: RawRecord) =>
    CONTRACT_FORMS[(contract as { form: 'http' }).form]
      .warnings(contract as never)
      .map((warning) => `${warning.code} ${JSON.stringify(warning.path)}`);
  const named = (...names: string[]) => names.map((name) => ({ id: 'p', name, type: 'string' }));
  const first = '{"id":"p"}';

  it('a field without a name and a repeated name', () => {
    expect(warnings(http({ query: named('id', '') }))).toEqual([
      'field_no_name ["query",1,"name"]',
    ]);
    expect(warnings(http({ query: named('', 'id') }))).toEqual([
      `field_no_name ["query",${first},"name"]`,
    ]);
    expect(warnings(http({ query: named('id', 'id', 'at') }))).toEqual([
      `duplicate_field ["query",${first},"name"]`,
      'duplicate_field ["query",1,"name"]',
    ]);
  });

  it.each<[string, (fields: RawRecord[]) => RawRecord, string]>([
    [
      'response headers',
      (headers) =>
        http({
          responses: [
            { id: 'p', headers: named('a') },
            { id: 'p', headers },
          ],
        }),
      '["responses",1,"headers",{"id":"p"},"name"]',
    ],
    [
      'response body',
      (body) =>
        http({
          responses: [
            { id: 'p', body: named('a') },
            { id: 'p', body },
          ],
        }),
      '["responses",1,"body",{"id":"p"},"name"]',
    ],
    [
      'reply message fields',
      (fields) => ({
        id: 'w',
        form: 'websocket',
        message: { name: 'm', direction: 'forward' },
        replies: [
          { id: 'p', name: 'r', direction: 'forward', fields: named('a') },
          { id: 'p', name: 's', direction: 'forward', fields },
        ],
      }),
      '["replies",1,"fields",{"id":"p"},"name"]',
    ],
  ])('a nested block of the second card: %s', (_name, make, path) => {
    expect(warnings(make(named('')))).toEqual([`field_no_name ${path}`]);
  });

  it('gRPC statuses: a warning on the second and the third', () => {
    const errors = [
      { id: 'p', status: 'NOT_FOUND' },
      { id: 'p', status: 'INTERNAL' },
      { id: 'q', status: 'INTERNAL' },
    ];

    expect(
      warnings({ id: 'g', form: 'grpc', service: 's', method: 'm', call: 'unary', errors }),
    ).toEqual([
      'duplicate_status ["errors",1,"status"]',
      'duplicate_status ["errors",{"id":"q"},"status"]',
    ]);
  });
});

interface MessageHead {
  id: string;
  name: string;
  content: string;
}

function message({ id, name, content }: MessageHead, extra: RawRecord = {}): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    description: content,
    ...extra,
  };
}

describe('copies change in the same place', () => {
  const ids = { e1: ['x', 'y', 'z'], e2: ['p', 'p', 'q'], e3: ['z', 'q', 'q'] } as const;

  type Edge = keyof typeof ids;
  const letters = ['A', 'B', 'C'];
  const payload = (edge: Edge) => parts(ids[edge].map((id, i) => `${id}:${letters[i]}`).join(' '));
  const start = () =>
    docOf(
      Object.fromEntries(
        (Object.keys(ids) as Edge[]).map((edgeId) => [
          edgeId,
          [
            message(
              { id: `m_${edgeId}`, name: 'Order', content: 'same' },
              { payload: payload(edgeId) },
            ),
          ],
        ]),
      ),
    );
  const describeAt = (place: number) => (list: RawRecord[]) =>
    list.map((part, i) => (i === place ? { ...part, description: 'new' } : part));

  interface Change {
    edge: Edge;
    action: string;
    place: number;
    expected: (list: RawRecord[]) => RawRecord[];
  }

  const changes: Change[] = [
    { edge: 'e2', action: 'describe', place: 1, expected: describeAt(1) },
    {
      edge: 'e2',
      action: 'delete',
      place: 1,
      expected: ([first, , contract]) => [first!, contract!],
    },
    {
      edge: 'e2',
      action: 'move up',
      place: 1,
      expected: ([first, second, contract]) => [second!, first!, contract!],
    },
    { edge: 'e2', action: 'describe', place: 2, expected: describeAt(2) },
    {
      edge: 'e3',
      action: 'move down',
      place: 1,
      expected: ([first, second, contract]) => [first!, contract!, second!],
    },
    {
      edge: 'e1',
      action: 'delete',
      place: 1,
      expected: ([first, , contract]) => [first!, contract!],
    },
    {
      edge: 'e2',
      action: 'add',
      place: 0,
      expected: (list) => [...list, { id: 'new', name: '', type: 'string' }],
    },
  ];

  for (const { edge, action, place, expected } of changes) {
    it(`${edge}: ${action}, place ${place}`, () => {
      const address = { edgeId: edge, contractId: `m_${edge}` };
      const path = ['payload'];
      const partId = getAddress(payload(edge), place);
      const next = run(start(), (draft) => {
        if (action === 'describe') {
          const step = partStep(partId);

          setContractValue(draft, graph, {
            ...address,
            path: [...path, step, 'description'],
            value: 'new',
          });
        } else if (action === 'delete') {
          removeContractPart(draft, graph, { ...address, path, partId });
        } else if (action === 'add') {
          const part = { id: 'new', name: '', type: 'string' };

          addContractPart(draft, graph, { ...address, path, part });
        } else {
          moveContractPart(draft, graph, {
            ...address,
            path,
            partId,
            to: action === 'move up' ? 0 : 2,
          });
        }
      });

      for (const edgeId of Object.keys(ids) as Edge[]) {
        expect(at(next, edgeId)['payload'], edgeId).toEqual(expected(payload(edgeId)));
        expect(usageCount(graph, next, { edgeId, contractId: `m_${edgeId}` }), edgeId).toBe(3);
      }
    });
  }
});

describe('an entry with a different makeup is a different message', () => {
  it.each<[string, RawRecord[]]>([
    ['reverse order', parts('p:B p:A')],
    ['shorter', parts('p:A')],
    ['longer', parts('p:A p:B p:C')],
    ['required: false', parts('p:A p:B', (mark) => (mark === 'B' ? { required: false } : {}))],
  ])('%s', (_name, other) => {
    const same = () => parts('p:A p:B');
    const doc = docOf({
      e1: [message({ id: 'm1', name: 'Order', content: 'd' }, { payload: same() })],
      e2: [message({ id: 'm2', name: 'Order', content: 'd' }, { payload: same() })],
      e3: [message({ id: 'm3', name: 'Order', content: 'd' }, { payload: other })],
    });

    expect(queueGroupOf(graph, doc, { edgeId: 'e2', contractId: 'm2' })).toMatchObject({
      hasConflict: true,
      copies: [{ edgeId: 'e1' }, { edgeId: 'e2' }],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: ['payload', 1, 'description'],
        value: 'new',
      }),
    );
    const [first, second] = same();

    for (const edgeId of ['e1', 'e2']) {
      expect(at(next, edgeId)['payload']).toEqual([first, { ...second, description: 'new' }]);
    }

    expect(next.edges['e3']).toBe(doc.edges['e3']);
  });
});

/** Places of the records that differ from the original, like `e1[1]` */
function changed(before: ContractsFile, after: ContractsFile): string[] {
  return Object.keys(before.edges).flatMap((edgeId) =>
    before.edges[edgeId]!.flatMap((contract, i) => {
      const isSame = JSON.stringify(contract) === JSON.stringify(after.edges[edgeId]![i]);

      return isSame ? [] : [`${edgeId}[${i}]`];
    }),
  );
}

describe('a repeated contract id does not send an edit into another message', () => {
  const other = (id: string, form: string): RawRecord => ({ id, form, description: 'B' });

  it.each<
    [
      string,
      { edges: Record<string, unknown[]>; edgeId: string; contractId: string; expected: string[] },
    ]
  >([
    [
      '1',
      {
        edges: {
          e1: [message({ id: 'm2', name: 'Order', content: 'B' })],
          e2: [
            message({ id: 'm1', name: 'Order', content: 'A' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
        },
        edgeId: 'e2',
        contractId: 'm1',
        expected: ['e2[0]'],
      },
    ],
    [
      '2',
      {
        edges: {
          e1: [
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[1]', 'e2[0]'],
      },
    ],
    [
      '3',
      {
        edges: {
          e1: [
            { ...http({}), id: 'm1', description: 'B' },
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e1',
        contractId: 'm1',
        expected: ['e1[0]'],
      },
    ],
    [
      '4',
      {
        edges: {
          e1: [other('m1', 'future'), message({ id: 'm1', name: 'Order', content: 'B' })],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[1]', 'e2[0]'],
      },
    ],
    [
      '5',
      {
        edges: {
          e1: [
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            message({ id: 'm1', name: 'Sent', content: 'C' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[2]', 'e2[0]'],
      },
    ],
    [
      '6',
      {
        edges: {
          e1: [
            null,
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            { form: 'async', name: 'x' },
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[3]', 'e2[0]'],
      },
    ],
    [
      '7',
      {
        edges: {
          e1: [
            message({ id: 'm2', name: 'Paid', content: 'A' }),
            message({ id: 'm2', name: 'Order', content: 'B' }),
          ],
          e2: [
            message({ id: 'm1', name: 'Paid', content: 'D' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
            message({ id: 'm3', name: 'Order', content: 'B' }),
          ],
        },
        edgeId: 'e2',
        contractId: 'm3',
        expected: ['e1[1]', 'e2[1]', 'e2[2]'],
      },
    ],
  ])('row %s', (_label, { edges, edgeId, contractId, expected }) => {
    const doc = docOf(edges);
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: ['description'], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(expected);
  });
});

describe('clearing a shared field when a copy is a repeat of an id', () => {
  // A cleared key is removed by replacing the whole record, and the replacement must land on the copy, not on the first
  // one
  const full = (id: string, name: string, mark: string): RawRecord =>
    message(
      { id, name, content: `d${mark}` },
      {
        title: `t${mark}`,
        example: `x${mark}`,
        payload: parts('p:A p:B', () => ({ description: `f${mark}` })),
      },
    );
  const start = () =>
    docOf({
      e1: [full('m1', 'Paid', 'A'), full('m3', 'Sent', 'C'), full('m1', 'Order', 'B')],
      e2: [full('m2', 'Order', 'B')],
    });
  const without = (raw: RawRecord, key: string): RawRecord =>
    Object.fromEntries(Object.entries(raw).filter(([keyName]) => keyName !== key));

  it.each(['description', 'example', 'title', 'channel', 'payload'])('key %s', (key) => {
    const doc = start();
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: [key],
        value: key === 'payload' ? undefined : '',
      }),
    );
    const expected = docOf({
      e1: [at(doc, 'e1', 0), at(doc, 'e1', 1), without(at(doc, 'e1', 2), key)],
      e2: [without(at(doc, 'e2'), key)],
    });

    expect(serializeContracts(next)).toBe(serializeContracts(expected));
    expect(next.edges['e1']![0]).toBe(doc.edges['e1']![0]);
    expect(usageCount(graph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
  });

  it('description of the second payload part: cleared in both copies, the first entry and first parts unchanged', () => {
    const doc = start();
    const path = ['payload', 1, 'description'];
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId: 'e2', contractId: 'm2', path, value: '' }),
    );

    expect(changed(doc, next)).toEqual(['e1[2]', 'e2[0]']);

    for (const raw of [at(next, 'e1', 2), at(next, 'e2')]) {
      const [first, second] = full('x', 'Order', 'B')['payload'] as RawRecord[];

      expect(raw['payload']).toEqual([first, without(second!, 'description')]);
    }
  });
});

describe('joining a message next to a repeated id', () => {
  // `joinQueueMessage` replaces the whole record too
  const empty = (id: string, name: string): RawRecord => {
    const raw = message({ id, name, content: '' });

    delete raw['description'];

    return raw;
  };

  it('the first entry with this id gets the content in its place, neighbours and the repeat unchanged', () => {
    const doc = docOf({
      e1: [
        message({ id: 'm9', name: 'Paid', content: 'A' }),
        empty('m1', 'Order'),
        message({ id: 'm1', name: 'Sent', content: 'C' }),
      ],
      e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e1', contractId: 'm1' }),
    );

    expect(next.edges['e1']).toEqual([
      message({ id: 'm9', name: 'Paid', content: 'A' }),
      message({ id: 'm1', name: 'Order', content: 'B' }),
      message({ id: 'm1', name: 'Sent', content: 'C' }),
    ]);
    expect(next.edges['e2']).toBe(doc.edges['e2']);
  });

  it('the source is a repeat entry of another edge: its content is taken, not that of the first one with this id', () => {
    const doc = docOf({
      e1: [
        message({ id: 'm1', name: 'Paid', content: 'A' }),
        message({ id: 'm1', name: 'Order', content: 'B' }),
      ],
      e2: [message({ id: 'm9', name: 'Sent', content: 'C' }), empty('m2', 'Order')],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e2', contractId: 'm2' }),
    );

    expect(next.edges['e2']).toEqual([
      message({ id: 'm9', name: 'Sent', content: 'C' }),
      message({ id: 'm2', name: 'Order', content: 'B' }),
    ]);
    expect(next.edges['e1']).toBe(doc.edges['e1']);
  });
});

describe('an entry and its repeat are copies of one message', () => {
  it.each<[string, { edgeId: string; contractId: string; key: string }]>([
    ['e2, description', { edgeId: 'e2', contractId: 'm2', key: 'description' }],
    ['the first e1, description', { edgeId: 'e1', contractId: 'm1', key: 'description' }],
    ['e2, name', { edgeId: 'e2', contractId: 'm2', key: 'name' }],
    ['the first e1, channel', { edgeId: 'e1', contractId: 'm1', key: 'channel' }],
  ])('%s', (_name, { edgeId, contractId, key }) => {
    const doc = docOf({
      e1: [
        message({ id: 'm1', name: 'Order', content: 'A' }),
        message({ id: 'm1', name: 'Order', content: 'A' }),
      ],
      e2: [message({ id: 'm2', name: 'Order', content: 'A' })],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: [key], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(['e1[0]', 'e1[1]', 'e2[0]']);
    expect(
      Object.values(next.edges).map((list) => (list as Contract[]).map((contract) => contract.id)),
    ).toEqual([['m1', 'm1'], ['m2']]);
    expect(queueGroupOf(graph, next, { edgeId, contractId })).toMatchObject({ hasConflict: false });
    // 2 because a repeated id on one link counts that link once
    expect(usageCount(graph, next, { edgeId, contractId })).toBe(2);
  });
});

interface Shape {
  form: string;
  base: RawRecord;
}

describe('the place on screen equals the place in the file', () => {
  // The screen takes the place from the contract as read, so a part that reading could skip makes the whole contract
  // unreadable: editing is closed and places cannot shift.
  const LISTS: Record<string, [RawRecord, string[]]> = {
    http: [{ method: 'GET', path: '/x' }, ['pathParams', 'query', 'headers', 'body', 'responses']],
    grpc: [
      { service: 's', method: 'm', call: 'unary' },
      ['metadata', 'request.fields', 'response.fields', 'errors'],
    ],
    websocket: [
      { message: { name: 'm', direction: 'forward' } },
      ['message.fields', 'replies', 'errors'],
    ],
    async: [{ name: 'n', direction: 'forward' }, ['headers', 'payload', 'errors']],
    data: [{ operation: 'read', object: 'o' }, ['condition', 'data', 'result', 'errors']],
    generic: [{ operation: 'o' }, ['input', 'output', 'errors']],
  };
  const good = ({ id, mark }: { id?: unknown; mark: string }): RawRecord => ({
    id,
    name: mark,
    type: 'string',
    status: undefined,
    direction: 'forward',
    mark,
  });
  const cases = Object.entries(LISTS).flatMap(([form, [base, lists]]) =>
    lists.map((path): [string, string, RawRecord] => [form, path, base]),
  );
  const contractWith = ({ form, base }: Shape, path: string, list: unknown[]): RawRecord => {
    const contract = structuredClone({ id: 'c', form, ...base }) as RawRecord;
    const keys = path.split('.');
    let holder = contract;

    for (const keyName of keys.slice(0, -1)) {
      holder = (holder[keyName] ??= {}) as RawRecord;
    }

    const status = form === 'grpc' && path === 'errors' ? 'INTERNAL' : undefined;

    holder[keys.at(-1)!] = list.map((part) => {
      if (part === null || typeof part !== 'object' || Array.isArray(part)) {
        return part;
      }

      return JSON.parse(JSON.stringify({ ...part, status })) as RawRecord;
    });

    return contract;
  };

  it.each(cases)('%s, %s', (form, path, base) => {
    const known = (list: unknown[]) =>
      readContract(contractWith({ form, base }, path, list)).isKnown;

    // Control: a repeated id is readable, also with an unknown key
    expect(known([good({ id: 'p', mark: 'A' }), good({ id: 'p', mark: 'B' })])).toBe(true);

    for (const bad of [
      null,
      'text',
      5,
      [],
      good({ mark: 'X' }),
      good({ id: 1, mark: 'X' }),
      good({ id: '', mark: 'X' }),
    ]) {
      expect(
        known([good({ id: 'p', mark: 'A' }), bad, good({ id: 'p', mark: 'B' })]),
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it('a copy with a part without an id changes in the same place as the open entry', () => {
    const noId = parts('p:A p:B').map((part) => {
      delete part['id'];

      return part;
    });
    const doc = docOf({
      e1: [message({ id: 'm1', name: 'Order', content: 'd' }, { payload: noId })],
      e2: [message({ id: 'm2', name: 'Order', content: 'd' }, { payload: parts('p:A p:B') })],
    });
    const inSecondEdge = { edgeId: 'e2', contractId: 'm2', path: ['payload'], partId: 1 };
    const next = run(doc, (draft) => removeContractPart(draft, graph, inSecondEdge));

    expect(at(next, 'e1')['payload']).toEqual([noId[0]]);
    expect(show(at(next, 'e2')['payload'])).toBe('p:A');
  });
});
