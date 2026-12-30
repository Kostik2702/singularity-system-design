// Typing merges by the rules of the properties panel, so the edge of the window is compared with a node field. The
// suite has its own fixture and model of history, apart from the test support of the code under test.
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { blankSchema } from '@/model/fixtures';
import { HISTORY_LIMIT, MERGE_WINDOW_MS, createEditorStore, isInScope } from '@/editor/core/store';
import { serializeContracts } from '@/storage/serialization';

interface Ends {
  from: string;
  to: string;
}

function createEdge(id: string, { from, to }: Ends, count?: number) {
  const edge = { id, type: 'http', from: { node: from }, to: { node: to } };

  if (count === undefined) {
    return edge;
  }

  return { ...edge, contractCount: count };
}

function schema(): SchemaFile {
  return blankSchema({
    name: 'S',
    nodes: [
      { id: 'web', type: 'service', name: 'Web App' },
      { id: 'auth', type: 'service', name: 'Auth Service' },
      { id: 'bill', type: 'service', name: 'Billing' },
    ],
    edges: [
      createEdge('e_auth', { from: 'web', to: 'auth' }, 1),
      createEdge('e_bill', { from: 'auth', to: 'bill' }, 1),
    ],
    layout: {
      nodes: { web: { x: 0, y: 0 }, auth: { x: 100, y: 0 }, bill: { x: 200, y: 0 } },
      edges: {},
    },
  });
}

function doc(): ContractsFile {
  return {
    formatVersion: 1,
    schemaId: schema().id,
    edges: {
      e_auth: [
        { id: 'c_tok', form: 'http', method: 'POST', path: '/oauth/token', title: 'Выдача токена' },
      ],
      e_bill: [{ id: 'c_bill', form: 'http', method: 'GET', path: '/bill' }],
    },
  } as unknown as ContractsFile;
}

function loaded() {
  let time = 1_000_000;
  const clock = {
    now: () => time,
    set: (value: number) => {
      time = value;

      return time;
    },
    advance: (ms: number) => {
      time += ms;

      return time;
    },
  };
  const store = createEditorStore(schema(), { now: clock.now });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: doc() });

  return { store, clock };
}

function docText(store: EditorStore): string {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`contracts are ${phase.kind}`);
  }

  return serializeContracts(phase.doc);
}

interface ContractTarget {
  edgeId: string;
  contractId: string;
}

function valueOf(store: EditorStore, { edgeId, contractId }: ContractTarget, key: string): unknown {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`contracts are ${phase.kind}`);
  }

  const found = (phase.doc.edges[edgeId] ?? []).find(
    (contract) => (contract as { id: string }).id === contractId,
  );

  return (found as Record<string, unknown> | undefined)?.[key];
}

function ok(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  if (!result.ok) {
    throw new Error(`refused: ${result.error.code}`);
  }
}

function setDescription(
  { edgeId, contractId }: ContractTarget,
  value: string,
  key = 'description',
): EditorCommand {
  return {
    type: 'setContractValue',
    edgeId,
    contractId,
    path: [key],
    value,
  };
}

function moveWeb(x: number): EditorCommand {
  return {
    type: 'moveNodes',
    moves: [{ id: 'web', x, y: 0 }],
  };
}

describe('H1 S-14.2 / S-14.4 / S-14.5: what the contracts view of an edge may undo', () => {
  it('H1.1 S-14.2: a node move is the last step -> scopeIn false for every edge; the schema step stays', () => {
    const { store } = loaded();

    ok(store, moveWeb(40));
    const state = store.getState();

    expect(state.canUndo).toBe(true);
    expect(state.undoScope).toEqual({ kind: 'schema' });
    expect(isInScope(state.undoScope, ['e_auth'])).toBe(false);
    expect(isInScope(state.undoScope, ['e_auth', 'e_bill'])).toBe(false);
  });

  it('H1.2 S-14.4: a contract step of another edge is not undoable from this one; from its own edge it is', () => {
    const { store } = loaded();

    ok(store, {
      type: 'addContract',
      edgeId: 'e_bill',
      contract: { id: 'c_new', form: 'http', method: 'GET', path: '/n' } as never,
    });
    const state = store.getState();

    expect(isInScope(state.undoScope, ['e_auth'])).toBe(false);
    expect(isInScope(state.undoScope, ['e_bill'])).toBe(true);
  });

  it('H1.3 "the schema step is not undone": schema step, then a contract step; the view undoes one, then stops', () => {
    const { store } = loaded();

    ok(store, moveWeb(40));
    const afterMove = store.getState().schema;

    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'выдаёт токен'));
    // the view of e_auth gates its Undo by scopeIn: the first press is allowed
    expect(isInScope(store.getState().undoScope, ['e_auth'])).toBe(true);
    store.getState().undo();
    expect(
      valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description'),
    ).toBeUndefined();
    // the move is still applied and the next step is outside the view
    expect(store.getState().schema).toBe(afterMove);
    expect(store.getState().schema.layout.nodes.web).toMatchObject({ x: 40 });
    expect(isInScope(store.getState().undoScope, ['e_auth'])).toBe(false);
    expect(store.getState().undoScope).toEqual({ kind: 'schema' });
  });

  it('H1.4 S-14.5: load, select and settle write no history (Undo stays inactive)', () => {
    const { store } = loaded();

    store.getState().select({ nodes: [], edges: ['e_auth'] });
    store.getState().select({ nodes: [], edges: [] });
    const state = store.getState();

    expect([state.canUndo, state.canRedo, state.isDirty, state.undoScope]).toEqual([
      false,
      false,
      false,
      null,
    ]);
  });
});

describe('H2 ticket scenario: undo back to the saved state makes the contracts part clean', () => {
  it('H2.1 saved -> edit the description -> undo: contracts clean, schema untouched (reference and rev)', () => {
    const { store } = loaded();

    store.getState().markSaved('contracts');
    const schemaBefore = store.getState();
    const text0 = docText(store);

    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'новое описание'));
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(store.getState().hasUnsavedSchema).toBe(false);
    store.getState().undo();
    const afterUndo = store.getState();

    expect(docText(store)).toBe(text0);
    expect(afterUndo.hasUnsavedContracts).toBe(false);
    expect(afterUndo.isDirty).toBe(false);
    expect(afterUndo.hasUnsavedSchema).toBe(false);
    expect(afterUndo.schema).toBe(schemaBefore.schema);
    expect(afterUndo.schemaRevision).toBe(schemaBefore.schemaRevision);
    expect(afterUndo.contractsRevision).toBe(schemaBefore.contractsRevision);
  });

  it('H2.2 negative: saved AFTER the edit, then undo -> the part is dirty (the disk holds the edit)', () => {
    const { store } = loaded();

    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'новое описание'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasUnsavedContracts).toBe(false);
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(store.getState().hasUnsavedSchema).toBe(false);
  });
});

describe('H3 С-11 / S-15.1 / S-15.2: removing an edge with contracts and undoing it', () => {
  it('H3.1 the contracts document is not touched by the removal; undo brings the edge back with its index', () => {
    const { store } = loaded();
    const text0 = docText(store);
    const contractsRevisionBefore = store.getState().contractsRevision;

    ok(store, { type: 'removeEdges', ids: ['e_auth'] });
    let state = store.getState();

    expect(state.schema.edges.map((edge) => edge.id)).toEqual(['e_bill']);
    expect(docText(store)).toBe(text0);
    expect(state.contractsRevision).toBe(contractsRevisionBefore);
    expect(state.hasUnsavedContracts).toBe(false);
    expect(state.undoScope).toEqual({ kind: 'schema' });
    store.getState().undo();
    state = store.getState();
    expect(state.schema.edges.find((edge) => edge.id === 'e_auth')?.contractCount).toBe(1);
    expect(docText(store)).toBe(text0);
    store.getState().redo();
    expect(store.getState().schema.edges.some((edge) => edge.id === 'e_auth')).toBe(false);
    expect(docText(store)).toBe(text0);
  });
});

interface Edit {
  isContract: boolean;
}

describe('H4 FR-31 input merge boundaries (MERGE_WINDOW_MS)', () => {
  // How many undos a run of edits with these gaps takes: the contract field and the node name of the panel.
  function entries(gaps: number[], { isContract }: Edit): number {
    const { store, clock } = loaded();

    gaps.forEach((gap, i) => {
      clock.advance(gap);
      ok(
        store,
        isContract
          ? setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, `v${i}`)
          : { type: 'updateNode', id: 'web', patch: { name: `v${i}` } },
      );
    });
    let count = 0;

    while (store.getState().canUndo && count < 50) {
      store.getState().undo();
      count += 1;
    }

    return count;
  }

  it('H4.0 FR-31 differential: every gap pattern gives the contract field as many entries as the panel field', () => {
    const WINDOW_MS = MERGE_WINDOW_MS;
    const patterns = [
      [0, WINDOW_MS - 1, WINDOW_MS],
      [0, WINDOW_MS, WINDOW_MS + 1],
      [0, WINDOW_MS + 1, WINDOW_MS + 1],
      [0, 1, 1, WINDOW_MS + 1, 0],
      [0, WINDOW_MS, WINDOW_MS, WINDOW_MS],
    ];
    const got = patterns.map((pattern) => [
      entries(pattern, { isContract: true }),
      entries(pattern, { isContract: false }),
    ]);

    expect(got.map(([fromContract]) => fromContract)).toEqual(
      got.map(([, fromPanel]) => fromPanel),
    );
    // control: the patterns are not all one entry
    expect(new Set(got.map(([fromContract]) => fromContract)).size).toBeGreaterThan(1);
  });

  it(`H4.1 a gap of ${MERGE_WINDOW_MS} ms merges (as in the panel), a gap of ${MERGE_WINDOW_MS + 1} ms is a new entry`, () => {
    const { store, clock } = loaded();

    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'a'));
    clock.advance(MERGE_WINDOW_MS);
    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'ab'));
    clock.advance(MERGE_WINDOW_MS + 1);
    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'abc'));
    store.getState().undo();
    expect(valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description')).toBe('ab');
    store.getState().undo();
    expect(
      valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description'),
    ).toBeUndefined();
    expect(store.getState().canUndo).toBe(false);
  });

  it('H4.2 the window counts from the LAST keystroke: ten keystrokes 900 ms apart are one entry', () => {
    const { store, clock } = loaded();

    for (let i = 1; i <= 10; i += 1) {
      ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'x'.repeat(i)));
      clock.advance(900);
    }

    store.getState().undo();
    expect(
      valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description'),
    ).toBeUndefined();
    expect(store.getState().canUndo).toBe(false);
  });

  it('H4.3 another field, another contract, or an undo in between: a new entry inside the window', () => {
    const { store } = loaded();

    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'a'));
    ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, 'T', 'title'));
    ok(store, setDescription({ edgeId: 'e_bill', contractId: 'c_bill' }, 'b'));
    store.getState().undo();
    expect(
      valueOf(store, { edgeId: 'e_bill', contractId: 'c_bill' }, 'description'),
    ).toBeUndefined();
    expect(valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'title')).toBe('T');
    store.getState().undo();
    expect(valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'title')).toBe(
      'Выдача токена',
    );
    expect(valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description')).toBe('a');
  });
});

describe(`H5 eviction by HISTORY_LIMIT (${HISTORY_LIMIT})`, () => {
  it('H5.1 LIMIT + 1 contract steps: LIMIT undos are possible, the first step stays applied, the part stays dirty', () => {
    const { store, clock } = loaded();

    for (let i = 0; i <= HISTORY_LIMIT; i += 1) {
      ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, `v${i}`));
      clock.advance(MERGE_WINDOW_MS + 1); // never merges
    }

    let undos = 0;

    while (store.getState().canUndo) {
      store.getState().undo();
      undos += 1;

      if (undos > HISTORY_LIMIT + 5) {
        break;
      }
    }

    expect(undos).toBe(HISTORY_LIMIT);
    expect(valueOf(store, { edgeId: 'e_auth', contractId: 'c_tok' }, 'description')).toBe('v0');
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(store.getState().hasUnsavedSchema).toBe(false);
  });

  it(`H5.2 control: exactly LIMIT steps undo back to the loaded document and a clean part`, () => {
    const { store, clock } = loaded();
    const text0 = docText(store);

    for (let i = 0; i < HISTORY_LIMIT; i += 1) {
      ok(store, setDescription({ edgeId: 'e_auth', contractId: 'c_tok' }, `v${i}`));
      clock.advance(MERGE_WINDOW_MS + 1);
    }

    while (store.getState().canUndo) {
      store.getState().undo();
    }

    expect(docText(store)).toBe(text0);
    expect(store.getState().hasUnsavedContracts).toBe(false);
  });
});

// Gaps around the merge window, in a run long enough to evict history entries.

function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Snap = Record<string, string | undefined>;
interface ModelEntry {
  key: string | null;
  time: number;
  before: Snap;
  after: Snap;
}
const KEYS = [
  'e_auth/c_tok/description',
  'e_auth/c_tok/title',
  'e_bill/c_bill/description',
  'schema/name',
];
const GAPS = [0, 1, 500, MERGE_WINDOW_MS - 1, MERGE_WINDOW_MS, MERGE_WINDOW_MS + 1, 5000];

function snapOf(store: EditorStore): Snap {
  const out: Snap = {};

  for (const keyName of KEYS) {
    const [edgeId, contractId, field] = keyName.split('/') as [string, string, string];

    out[keyName] =
      edgeId === 'schema'
        ? store.getState().schema.name
        : (valueOf(store, { edgeId, contractId }, field) as string | undefined);
  }

  return out;
}

interface ModelRun {
  random: () => number;
  store: EditorStore;
  clock: ReturnType<typeof loaded>['clock'];
  current: ReturnType<typeof snapOf>;
  undo: ModelEntry[];
  redo: ModelEntry[];
  isOpen: boolean; // the top entry may still take a merge
  count: number;
}

interface Stats {
  merged: number;
  splitAtWindow: number;
  evicted: number;
  undos: number;
  redos: number;
  nonMergeable: number;
}

function startRun(seed: number): ModelRun {
  const random = seededRandom(seed);
  const { store, clock } = loaded();

  return {
    random,
    store,
    clock,
    current: snapOf(store),
    undo: [],
    redo: [],
    isOpen: false,
    count: 0,
  };
}

function undoStep(run: ModelRun, stats: Stats) {
  run.store.getState().undo();
  const entry = run.undo.pop();

  if (entry) {
    run.redo.push(entry);
    run.current = entry.before;
    stats.undos += 1;
    run.isOpen = false;
  }
}

function redoStep(run: ModelRun, stats: Stats) {
  run.store.getState().redo();
  const entry = run.redo.pop();

  if (entry) {
    run.undo.push(entry);
    run.current = entry.after;
    stats.redos += 1;
    // a redo does not reopen the entry; a redo with nothing to redo leaves the merge as it was
    run.isOpen = false;
  }
}

/** Sends one edit and returns its merge key. */
function sendEdit(run: ModelRun, stats: Stats, roll: number): string | null {
  const isMergeable = roll >= 0.15;
  const keyName = KEYS[Math.floor(run.random() * KEYS.length)] ?? KEYS[0]!;

  run.count += 1;
  const value = `t${run.count}`;

  if (isMergeable) {
    const [edgeId, contractId, field] = keyName.split('/') as [string, string, string];

    ok(
      run.store,
      edgeId === 'schema'
        ? { type: 'renameSchema', name: value }
        : setDescription({ edgeId, contractId }, value, field),
    );

    return keyName;
  }

  // a multi-field node patch never merges (null key)
  ok(run.store, { type: 'updateNode', id: 'web', patch: { name: value, description: value } });
  stats.nonMergeable += 1;

  return null;
}

/** The entry the next edit of the same key may still join, if there is one. */
function findOpenTop(run: ModelRun, key: string | null): ModelEntry | null {
  const top = run.undo.at(-1);

  if (!run.isOpen || key === null || top?.key !== key) {
    return null;
  }

  return top;
}

function recordEntry(run: ModelRun, stats: Stats, entry: ModelEntry) {
  const top = findOpenTop(run, entry.key);

  if (top && entry.time - top.time <= MERGE_WINDOW_MS) {
    top.after = entry.after;
    top.time = entry.time;
    stats.merged += 1;

    return;
  }

  if (top && entry.time - top.time === MERGE_WINDOW_MS + 1) {
    stats.splitAtWindow += 1;
  }

  run.undo.push(entry);

  if (run.undo.length > HISTORY_LIMIT) {
    run.undo.shift();
    stats.evicted += 1;
  }
}

function editStep(run: ModelRun, stats: Stats, roll: number) {
  const gap = GAPS[Math.floor(run.random() * GAPS.length)] ?? 0;

  run.clock.advance(gap);
  const now = run.clock.now();
  const key = sendEdit(run, stats, roll);
  const after = snapOf(run.store);

  recordEntry(run, stats, { key, time: now, before: run.current, after });
  run.redo = [];
  run.isOpen = true;
  run.current = after;
}

function runStep(run: ModelRun, stats: Stats) {
  const roll = run.random();

  if (roll < 0.08) {
    undoStep(run, stats);
  } else if (roll < 0.12) {
    redoStep(run, stats);
  } else {
    editStep(run, stats, roll);
  }
}

function expectSameAsModel({ store, current, undo, redo }: ModelRun, where: string) {
  expect(snapOf(store), where).toEqual(current);
  expect(store.getState().canUndo, where).toBe(undo.length > 0);
  expect(store.getState().canRedo, where).toBe(redo.length > 0);
}

// the whole chain: every undo lands on the model's `before`, and no more undos than the model has
function expectWholeChain({ store, undo }: ModelRun, seed: number) {
  while (undo.length > 0) {
    const entry = undo.pop()!;

    store.getState().undo();
    expect(snapOf(store), `seed ${seed} chain`).toEqual(entry.before);
  }

  expect(store.getState().canUndo, `seed ${seed} bottom`).toBe(false);
}

describe('H6 Р-14 extended (review SSD-512 F7): merge window and HISTORY_LIMIT against an own history model', () => {
  it('H6.1 60 sequences x 320 ops: state after every op and the full undo chain equal the model', () => {
    const stats = { merged: 0, splitAtWindow: 0, evicted: 0, undos: 0, redos: 0, nonMergeable: 0 };

    for (let seed = 1; seed <= 60; seed += 1) {
      const run = startRun(seed);

      for (let op = 0; op < 320; op += 1) {
        runStep(run, stats);
        expectSameAsModel(run, `seed ${seed} op ${op}`);
      }

      expectWholeChain(run, seed);
    }

    // control: the population exercised the risks
    expect(stats.merged).toBeGreaterThan(500);
    expect(stats.splitAtWindow).toBeGreaterThan(20);
    expect(stats.evicted).toBeGreaterThan(100);
    expect(stats.undos).toBeGreaterThan(500);
    expect(stats.nonMergeable).toBeGreaterThan(200);
  });
});
