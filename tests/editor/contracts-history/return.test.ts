// The expectations come from the contracts schema file and the Zod forms, a second implementation. A list or object
// value that the strict schema rejects is let through by the store, and is not tested here.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractCommand } from '@/common/types/editor/contract-commands';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { setContractValue } from '@/model/contracts';
import { readContract } from '@/model/contracts/read';
import { createEditorStore } from '@/editor/core/store';
import { DEFAULT_COUNTS, createDoc, createField, http, buildSchema } from './support';

type Step = string | number | { id: string };

function docOf(store: EditorStore): ContractsFile {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return phase.doc;
}

function ok(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  if (!result.ok) {
    throw result.error;
  }
}

interface ContractTarget {
  edgeId: string;
  contractId: string;
}

function set(
  { edgeId, contractId }: ContractTarget,
  path: Step[],
  value: unknown,
): ContractCommand {
  return {
    type: 'setContractValue',
    edgeId,
    contractId,
    path,
    value,
  };
}

function countOf(schema: SchemaFile, id: string) {
  return schema.edges.find((edge) => edge.id === id)?.contractCount ?? 0;
}

function lengthOf(doc: ContractsFile, id: string) {
  return (doc.edges[id] ?? []).length;
}

function positionOf(store: EditorStore) {
  const state = store.getState();

  return [
    state.schemaRevision,
    state.contractsRevision,
    state.canUndo,
    state.canRedo,
    state.hasUnsavedSchema,
    state.hasUnsavedContracts,
  ];
}

function field(id: string) {
  return { id, name: id, type: 'string', required: true, description: 'd' };
}

function codes(id: string) {
  return [{ id, code: 'C', description: 'd' }];
}

/** One complete contract of each form (checked against the Zod form first). */
const SAMPLES: Record<string, Record<string, unknown>> = {
  http: {
    id: 'h',
    form: 'http',
    title: 't',
    description: 'd',
    responsibility: { from: 'a', to: 'b' },
    method: 'GET',
    path: '/x',
    pathParams: [field('pp')],
    query: [field('q')],
    headers: [field('hd')],
    contentType: 'json',
    body: [field('b')],
    example: 'e',
    responses: [
      {
        id: 'r1',
        status: 200,
        description: 'ok',
        headers: [field('rh')],
        body: [field('rb')],
        example: 'e',
      },
    ],
  },
  grpc: {
    id: 'g',
    form: 'grpc',
    title: 't',
    service: 'S',
    method: 'M',
    call: 'unary',
    metadata: [field('m')],
    request: { message: 'Req', fields: [field('rq')], example: 'e' },
    response: { message: 'Res', fields: [field('rs')], example: 'e' },
    errors: [{ id: 'ge', status: 'NOT_FOUND', description: 'd' }],
  },
  websocket: {
    id: 'w',
    form: 'websocket',
    path: '/ws',
    message: { name: 'M', direction: 'forward', fields: [field('wf')], example: 'e' },
    replies: [
      {
        id: 'rp',
        name: 'R',
        direction: 'backward',
        when: 'w',
        fields: [field('rf')],
        example: 'e',
      },
    ],
    errors: codes('we'),
  },
  async: {
    id: 'a',
    form: 'async',
    name: 'N',
    channel: 'ch',
    direction: 'forward',
    headers: [field('ah')],
    payload: [field('ap')],
    example: 'e',
    errors: codes('ae'),
  },
  data: {
    id: 'd',
    form: 'data',
    operation: 'read',
    object: 'o',
    condition: [field('dc')],
    conditionText: 't',
    data: [field('dd')],
    result: [field('dr')],
    example: 'e',
    errors: codes('de'),
    consistency: 'strong',
  },
  generic: {
    id: 'x',
    form: 'generic',
    operation: 'op',
    input: [field('gi')],
    inputExample: 'e',
    output: [field('go')],
    outputExample: 'e',
    errors: codes('xe'),
  },
};

/** Every key path present in a sample (a part of a list is stepped into by its id). */
function pathsOf(node: Record<string, unknown>, prefix: Step[] = []): Step[][] {
  const out: Step[][] = [];

  for (const [key, value] of Object.entries(node)) {
    if (key === 'id' || (prefix.length === 0 && key === 'form')) {
      continue;
    }

    const path = [...prefix, key];

    out.push(path);

    if (Array.isArray(value)) {
      for (const item of value) {
        out.push(
          ...pathsOf(item as Record<string, unknown>, [
            ...path,
            { id: (item as { id: string }).id },
          ]),
        );
      }
    } else if (typeof value === 'object' && value !== null) {
      out.push(...pathsOf(value as Record<string, unknown>, path));
    }
  }

  return out;
}

function sampleDoc(form: string): ContractsFile {
  return {
    formatVersion: 1,
    schemaId: 'sch_1',
    edges: { ...createDoc().edges, plain: [structuredClone(SAMPLES[form])] },
  } as unknown as ContractsFile;
}

function loadedWith(doc: ContractsFile, schema: SchemaFile = buildSchema()) {
  let time = 1_000_000;
  const store = createEditorStore(schema, {
    now: () => {
      time += 10_000;

      return time;
    },
  });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc });

  return store;
}

const PALETTE: unknown[] = [
  'txt',
  true,
  false,
  0,
  200,
  1.5,
  -1,
  NaN,
  Infinity,
  'forward',
  'backward',
  [],
  [{}],
  [field('zz')],
  {},
  { a: 1 },
  null,
];

describe('R1 return item 1: a value of the wrong type is refused without a trace', () => {
  const CASES: { kind: string; form: string; path: Step[]; bad: unknown[] }[] = [
    { kind: 'text (form key)', form: 'http', path: ['path'], bad: [42, true, null, ['x'], {}] },
    { kind: 'text (common key)', form: 'http', path: ['title'], bad: [7, false] },
    {
      kind: 'text (field)',
      form: 'http',
      path: ['pathParams', { id: 'pp' }, 'name'],
      bad: [false, 3],
    },
    { kind: 'text (field, index step)', form: 'http', path: ['pathParams', 0, 'type'], bad: [1] },
    {
      kind: 'text (nested field)',
      form: 'http',
      path: ['responses', { id: 'r1' }, 'headers', { id: 'rh' }, 'type'],
      bad: [1, null],
    },
    {
      kind: 'text (grpc error status)',
      form: 'grpc',
      path: ['errors', { id: 'ge' }, 'status'],
      bad: [404],
    },
    { kind: 'text (grpc part message)', form: 'grpc', path: ['request', 'message'], bad: [true] },
    {
      kind: 'boolean',
      form: 'http',
      path: ['pathParams', { id: 'pp' }, 'required'],
      bad: ['true', 1, null, 'false'],
    },
    {
      kind: 'number',
      form: 'http',
      path: ['responses', { id: 'r1' }, 'status'],
      bad: ['200', NaN, Infinity, -Infinity, null, true],
    },
    {
      kind: 'direction',
      form: 'async',
      path: ['direction'],
      bad: ['up', 'Forward', 1, null, true],
    },
    {
      kind: 'direction (ws message)',
      form: 'websocket',
      path: ['message', 'direction'],
      bad: ['sideways'],
    },
    {
      kind: 'direction (ws reply)',
      form: 'websocket',
      path: ['replies', { id: 'rp' }, 'direction'],
      bad: [0],
    },
    { kind: 'list', form: 'http', path: ['pathParams'], bad: ['x', {}, 1, null, true] },
    { kind: 'list (errors)', form: 'grpc', path: ['errors'], bad: [{ id: 'z' }] },
    { kind: 'object', form: 'http', path: ['responsibility'], bad: ['x', [], null, 3] },
    { kind: 'object (ws message)', form: 'websocket', path: ['message'], bad: [[], 'M'] },
    { kind: 'object (grpc request)', form: 'grpc', path: ['request'], bad: ['Req'] },
  ];

  for (const testCase of CASES) {
    for (const value of testCase.bad) {
      it(`${testCase.kind} ${JSON.stringify(testCase.path)} <- ${String(value)}: invalid_path, nothing published, no step`, () => {
        const store = loadedWith(sampleDoc(testCase.form));
        const id = SAMPLES[testCase.form]!['id'] as string;

        // a real step before: the refusal must not add a phantom one on top of it
        ok(store, set({ edgeId: 'plain', contractId: id }, ['description'], 'before'));
        const before = store.getState();
        const positionBefore = positionOf(store);
        const result = store
          .getState()
          .dispatch(set({ edgeId: 'plain', contractId: id }, testCase.path, value));

        expect(result.ok).toBe(false);
        expect(result.ok ? null : result.error.code).toBe('invalid_path');
        expect(store.getState()).toBe(before); // no publish at all
        expect(positionOf(store)).toEqual(positionBefore);
        store.getState().undo();
        expect((docOf(store).edges.plain![0] as Record<string, unknown>)['description']).toBe(
          (SAMPLES[testCase.form]! as Record<string, unknown>)['description'],
        );
        expect(store.getState().canUndo).toBe(false);
        // the next right command works
        ok(store, set({ edgeId: 'plain', contractId: id }, ['description'], 'after'));
        expect(store.getState().canUndo).toBe(true);
      });
    }
  }
});

describe('R2 return item 1: right values pass as before', () => {
  const RIGHT: { name: string; form: string; path: Step[]; value: unknown; expect: unknown }[] = [
    { name: 'text', form: 'http', path: ['path'], value: '/z', expect: '/z' },
    { name: "'' required text keeps ''", form: 'http', path: ['path'], value: '', expect: '' },
    {
      name: "'' optional text removes",
      form: 'http',
      path: ['title'],
      value: '',
      expect: undefined,
    },
    {
      name: 'undefined optional removes',
      form: 'http',
      path: ['example'],
      value: undefined,
      expect: undefined,
    },
    {
      name: "'' field name (required in a part) keeps ''",
      form: 'http',
      path: ['pathParams', { id: 'pp' }, 'name'],
      value: '',
      expect: '',
    },
    {
      name: 'boolean false',
      form: 'http',
      path: ['pathParams', { id: 'pp' }, 'required'],
      value: false,
      expect: false,
    },
    {
      name: 'number 0',
      form: 'http',
      path: ['responses', { id: 'r1' }, 'status'],
      value: 0,
      expect: 0,
    },
    {
      name: 'number 1.5',
      form: 'http',
      path: ['responses', { id: 'r1' }, 'status'],
      value: 1.5,
      expect: 1.5,
    },
    {
      name: 'direction backward',
      form: 'async',
      path: ['direction'],
      value: 'backward',
      expect: 'backward',
    },
    { name: 'list []', form: 'http', path: ['query'], value: [], expect: [] },
    {
      name: 'object',
      form: 'http',
      path: ['responsibility'],
      value: { from: 'z' },
      expect: { from: 'z' },
    },
    {
      name: 'enumeration as any text (method)',
      form: 'http',
      path: ['method'],
      value: 'BREW',
      expect: 'BREW',
    },
    { name: 'key outside the table', form: 'http', path: ['x-new'], value: 5, expect: 5 },
    {
      name: 'grpc error status text',
      form: 'grpc',
      path: ['errors', { id: 'ge' }, 'status'],
      value: 'OK',
      expect: 'OK',
    },
  ];

  for (const testCase of RIGHT) {
    it(`${testCase.name}: one step, value lands, undo returns it`, () => {
      const store = loadedWith(sampleDoc(testCase.form));
      const id = SAMPLES[testCase.form]!['id'] as string;
      const docBefore = docOf(store);
      const result = store
        .getState()
        .dispatch(set({ edgeId: 'plain', contractId: id }, testCase.path, testCase.value));

      expect(result.ok).toBe(true);
      let node: unknown = docOf(store).edges.plain![0];

      for (const step of testCase.path) {
        if (node === undefined) {
          break;
        }

        if (typeof step === 'object') {
          node = (node as { id: string }[]).find((point) => point.id === step.id);
        } else {
          node = (node as Record<string | number, unknown>)[step];
        }
      }

      expect(node).toEqual(testCase.expect);
      expect(store.getState().hasUnsavedContracts).toBe(true);
      store.getState().undo();
      expect(docOf(store)).toEqual(docBefore);
      expect(store.getState().canUndo).toBe(false);
    });
  }
});

function idOf(form: string) {
  return SAMPLES[form]!['id'] as string;
}

/** What the Zod form says about the contract after the write made by the model alone (no type check). */
function judgeByForm(form: string, path: Step[], value: unknown) {
  const id = idOf(form);
  const doc = sampleDoc(form);

  try {
    const next = produce(doc, (draft) =>
      setContractValue(draft as ContractsFile, buildSchema(), {
        edgeId: 'plain',
        contractId: id,
        path,
        value,
      }),
    );

    return { isModelThrown: false, isFormAccepted: readContract(next.edges.plain![0]).isKnown };
  } catch {
    return { isModelThrown: true, isFormAccepted: false };
  }
}

/** A leak: the store takes a value the form rejects; a false refusal: it refuses one the form takes. */
function tryWrite(form: string, path: Step[], value: unknown) {
  const id = idOf(form);
  const { isModelThrown, isFormAccepted } = judgeByForm(form, path, value);
  const store = loadedWith(sampleDoc(form));
  const result = store.getState().dispatch(set({ edgeId: 'plain', contractId: id }, path, value));

  if (result.ok) {
    const isKnownAfter = readContract(docOf(store).edges.plain![0]).isKnown;

    return { isAccepted: true, isLeak: !isKnownAfter, isFalseRefusal: false };
  }

  return { isAccepted: false, isLeak: false, isFalseRefusal: !isModelThrown && isFormAccepted };
}

function writesOf(form: string) {
  return pathsOf(SAMPLES[form]!).flatMap((path) => PALETTE.map((value) => ({ path, value })));
}

describe('R3 return item 1 against the Zod forms (second implementation), every key x a palette', () => {
  it('no false refusal; every accepted value the form rejects is a list/object (fork 3)', () => {
    const falseRefusals: string[] = [];
    const leaks: string[] = [];
    let accepted = 0;
    let refused = 0;

    for (const form of Object.keys(SAMPLES)) {
      expect(readContract(SAMPLES[form]).isKnown, form).toBe(true);

      for (const { path, value } of writesOf(form)) {
        const where = `${form} ${JSON.stringify(path)} <- ${JSON.stringify(value) ?? String(value)}`;
        const write = tryWrite(form, path, value);

        if (write.isAccepted) {
          accepted++;
        } else {
          refused++;
        }

        if (write.isLeak) {
          leaks.push(where);
        }

        if (write.isFalseRefusal) {
          falseRefusals.push(where);
        }
      }
    }

    expect(accepted).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(200);
    expect(falseRefusals).toEqual([]);
    // scalar leaks would mean the type table is wrong; list/object contents are the declared fork 3
    const scalarLeaks = leaks.filter((leak) => !/<- [[{]/.test(leak));

    expect(scalarLeaks).toEqual([]);
  });
});

describe('R4 return item 2: walk throws outside ready, and only for a step of the contracts', () => {
  for (const phase of ['unloaded', 'loading', 'blocked'] as const) {
    it(`undo of a contract step with the contracts ${phase} throws; nothing is published`, () => {
      const store = loadedWith(createDoc());

      ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));

      const unready = {
        blocked: { kind: 'blocked' as const, block: { kind: 'corrupt' } as never },
        loading: { kind: 'loading' as const, token: 1 },
        unloaded: { kind: 'unloaded' as const },
      };
      const contracts = unready[phase];

      store.setState({ contracts: contracts as never });
      const before = store.getState();

      expect(() => store.getState().undo()).toThrow(
        new RegExp(`cannot be applied: the contracts are ${phase}`),
      );
      expect(store.getState().schema).toBe(before.schema);
      expect(store.getState().contracts).toBe(before.contracts);
    });
  }

  it('redo of a contract step with the contracts unloaded throws', () => {
    const store = loadedWith(createDoc());

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().undo();
    store.setState({ contracts: { kind: 'unloaded' } });
    expect(() => store.getState().redo()).toThrow(/the contracts are unloaded/);
  });
  it('negative: a schema-only step undoes fine while unloaded (no throw)', () => {
    const store = createEditorStore(buildSchema());

    ok(store, { type: 'renameSchema', name: 'Other' });
    expect(() => store.getState().undo()).not.toThrow();
    expect(store.getState().schema.name).toBe(buildSchema().name);
  });
  it('negative: a contract step undoes fine while ready (no throw)', () => {
    const store = loadedWith(createDoc());

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    expect(() => store.getState().undo()).not.toThrow();
    expect((docOf(store).edges.web![0] as { path: string }).path).toBe('/x');
  });
});

describe('R5 return item 3 (С-18): an undo/redo in ready brings an edge back with the index of C, outside the history', () => {
  /** The same sequence on a schema whose index for `web` is `webCount`. */
  function run(webCount: number, doc: ContractsFile = createDoc()) {
    const store = createEditorStore(buildSchema({ ...DEFAULT_COUNTS, web: webCount }));

    ok(store, { type: 'removeEdges', ids: ['web'] });
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc });

    return store;
  }

  it('K7.6: stale 5, C holds 2 -> after undo in ready the index is 2; positions equal those of a store with a right index', () => {
    const stale = run(5);
    const right = run(2);
    const doc = docOf(stale);

    stale.getState().undo();
    right.getState().undo();
    expect(lengthOf(docOf(stale), 'web')).toBe(2);
    expect(countOf(stale.getState().schema, 'web')).toBe(2);
    expect(docOf(stale)).toBe(doc);
    expect(positionOf(stale)).toEqual(positionOf(right));
    expect(stale.getState().schema).toEqual(right.getState().schema);
    // redo removes it again, undo brings it back reconciled again
    stale.getState().redo();
    expect(stale.getState().schema.edges.some((edge) => edge.id === 'web')).toBe(false);
    stale.getState().undo();
    expect(countOf(stale.getState().schema, 'web')).toBe(2);
    expect(positionOf(stale)).toEqual(positionOf(right));
  });
  it('stale 9 (review probe), C holds 2 -> 2', () => {
    const store = run(9);

    store.getState().undo();
    expect(countOf(store.getState().schema, 'web')).toBe(2);
  });
  it('stale 3, C holds none for web -> no contractCount after undo', () => {
    const doc = createDoc();

    delete (doc.edges as Record<string, unknown>).web;
    const store = run(3, doc);

    store.getState().undo();
    const web = store.getState().schema.edges.find((edge) => edge.id === 'web')!;

    expect(web).toBeDefined();
    expect('contractCount' in web).toBe(false);
  });
  it('redo of an added edge whose record C kept (added and undone in the session) -> index of C', () => {
    const store = createEditorStore(buildSchema());

    ok(store, {
      type: 'addEdge',
      args: { id: 'fresh', type: 'http', from: 'order', to: 'billing' },
    });
    store.getState().undo();
    const disk = createDoc();

    (disk.edges as Record<string, unknown[]>).fresh = [http('f1'), http('f2'), http('f3')];
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: disk });
    const positionBefore = positionOf(store);

    store.getState().redo();
    expect(countOf(store.getState().schema, 'fresh')).toBe(3);
    // outside the history: the same positions as a plain redo would give
    const positionAfter = positionOf(store);

    expect([positionAfter[2], positionAfter[3]]).toEqual([true, false]);
    expect(positionAfter[1]).toBe(positionBefore[1]); // contractsRev unchanged by a schema-only step
  });
  it('unloaded: undo returns the stale index (no document), the next load reconciles it', () => {
    const store = createEditorStore(buildSchema({ ...DEFAULT_COUNTS, web: 5 }));

    ok(store, { type: 'removeEdges', ids: ['web'] });
    store.getState().undo();
    expect(countOf(store.getState().schema, 'web')).toBe(5);
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    expect(countOf(store.getState().schema, 'web')).toBe(2);
  });
  it('a contract step after the reconciled undo is recorded and undone normally (index follows C)', () => {
    const store = run(5);

    store.getState().undo();
    ok(store, { type: 'removeContract', edgeId: 'web', contractId: 'h1' });
    expect(countOf(store.getState().schema, 'web')).toBe(1);
    store.getState().undo();
    expect(countOf(store.getState().schema, 'web')).toBe(2);
    expect(lengthOf(docOf(store), 'web')).toBe(2);
    // the reconciled undo of the removal is not a record: the redo of it was cut by the new step
    expect([store.getState().canUndo, store.getState().canRedo]).toEqual([false, true]);
    expect(() => {
      while (store.getState().canRedo) {
        store.getState().redo();
      }
    }).not.toThrow();
    expect(countOf(store.getState().schema, 'web')).toBe(1);
  });
});

describe('E5 prototype keys at the store level (catalog 5)', () => {
  it('__proto__ / constructor / prototype as the last key: refused, nothing published, no pollution', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const store = loadedWith(createDoc());
      const before = store.getState();
      const result = store
        .getState()
        .dispatch(set({ edgeId: 'web', contractId: 'h1' }, [key], { polluted: true }));

      expect(result.ok, key).toBe(false);
      expect(store.getState()).toBe(before);
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    }
  });
  it('toString as a key outside the table: written as an own key (looseObject), no crash', () => {
    const store = loadedWith(createDoc());
    const result = store
      .getState()
      .dispatch(set({ edgeId: 'web', contractId: 'h1' }, ['toString'], 'x'));

    expect(result.ok).toBe(true);
    expect(Object.hasOwn(docOf(store).edges.web![0] as object, 'toString')).toBe(true);
  });
  it('settle drops orphan records keyed __proto__ / constructor from a parsed file; no pollution', () => {
    const disk = JSON.parse(
      JSON.stringify(createDoc()).replace(
        '"edges":{',
        '"edges":{"__proto__":[{"id":"z","form":"http","method":"GET","path":"/p","polluted":1}],"constructor":[{"id":"y","form":"http","method":"GET","path":"/c"}],',
      ),
    ) as ContractsFile;

    expect(Object.hasOwn(disk.edges, '__proto__')).toBe(true); // control: the specimen is present
    const store = loadedWith(disk);
    const doc = docOf(store);

    expect(Object.hasOwn(doc.edges, '__proto__')).toBe(false);
    expect(Object.hasOwn(doc.edges, 'constructor')).toBe(false);
    expect(Object.keys(doc.edges).sort()).toEqual(['in', 'out', 'pay', 'plain', 'web']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('fixture sanity', () => {
  it('field helper unchanged', () =>
    expect(createField('a')).toEqual({ id: 'a', name: 'a', type: 'string' }));
});

describe("R2b '' on a key that takes no text goes to the model (clearing), not to the type check", () => {
  const CASES: { name: string; form: string; path: Step[]; ok: boolean }[] = [
    {
      name: 'optional flag of a field: removed',
      form: 'http',
      path: ['pathParams', { id: 'pp' }, 'required'],
      ok: true,
    },
    {
      name: 'optional status of a response: removed',
      form: 'http',
      path: ['responses', { id: 'r1' }, 'status'],
      ok: true,
    },
    { name: 'optional block of fields: removed', form: 'http', path: ['query'], ok: true },
    { name: 'optional object: removed', form: 'http', path: ['responsibility'], ok: true },
    {
      name: 'required direction of an async message: the model refuses',
      form: 'async',
      path: ['direction'],
      ok: false,
    },
  ];

  for (const testCase of CASES) {
    it(testCase.name, () => {
      const store = loadedWith(sampleDoc(testCase.form));
      const id = SAMPLES[testCase.form]!['id'] as string;
      const result = store
        .getState()
        .dispatch(set({ edgeId: 'plain', contractId: id }, testCase.path, ''));

      expect(result.ok).toBe(testCase.ok);

      if (testCase.ok) {
        const parent = testCase.path.slice(0, -1);
        let node: unknown = docOf(store).edges.plain![0];

        for (const step of parent) {
          if (typeof step === 'object') {
            node = (node as { id: string }[]).find((point) => point.id === step.id);
          } else {
            node = (node as Record<string | number, unknown>)[step];
          }
        }

        expect(
          Object.hasOwn(node as object, testCase.path[testCase.path.length - 1] as string),
        ).toBe(false);
      }
    });
  }
});
