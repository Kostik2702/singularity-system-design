// Model operations when part and contract ids repeat. Expectations are counted by hand: a part is recognised by the
// unknown key `mark`, a contract by its place on the link.
import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import {
  addContractPart,
  moveContractPart,
  partStep,
  removeContractPart,
  setContractValue,
} from '@/model/contracts';
import { CONTRACT_FORMS } from '@/model/contracts/forms';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { graph, docOf, run, parts, show, getAddress, http, at } from './repeat-ids-graph';

enablePatches();

const web = { edgeId: 'web', contractId: 'h' };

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
