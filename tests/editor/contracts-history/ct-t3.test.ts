// SSD-473 (CT-T3): history by parts at the store level — S-14.2, S-14.4, S-14.5, S-15.1/S-15.2 (С-11), the
// ticket-level scenario "undo to the saved state makes the part clean", and the Р-14 extension of the review
// SSD-512 F7: input merge (MERGE_WINDOW_MS) and eviction by HISTORY_LIMIT against an own model of the history.
// Expectations: FR-31 (typing merges "by the same rules as the properties panel": the oracle of the boundary is a
// differential against a node field of the panel, and v0.1.0 merges a gap of exactly the window), FR-83/FR-84
// (scopeIn), 3.2.6 С-11, 7.4; own fixture, no coder test support.
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import { blankSchema } from '../../../src/model/fixtures';
import {
  HISTORY_LIMIT,
  MERGE_WINDOW_MS,
  createEditorStore,
  scopeIn,
} from '../../../src/editor/core/store';
import { serializeContracts } from '../../../src/storage/serialization';

const edge = (id: string, from: string, to: string, count?: number) => ({
  id,
  type: 'http',
  from: { node: from },
  to: { node: to },
  ...(count === undefined ? {} : { contractCount: count }),
});

function schema(): SchemaFile {
  return blankSchema({
    name: 'S',
    nodes: [
      { id: 'web', type: 'service', name: 'Web App' },
      { id: 'auth', type: 'service', name: 'Auth Service' },
      { id: 'bill', type: 'service', name: 'Billing' },
    ],
    edges: [edge('e_auth', 'web', 'auth', 1), edge('e_bill', 'auth', 'bill', 1)],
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
  let t = 1_000_000;
  const clock = { now: () => t, set: (v: number) => (t = v), advance: (ms: number) => (t += ms) };
  const store = createEditorStore(schema(), { now: clock.now });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: doc() });

  return { store, clock };
}

const docText = (store: EditorStore): string => {
  const c = store.getState().contracts;

  if (c.kind !== 'ready') {
    throw new Error(`contracts are ${c.kind}`);
  }

  return serializeContracts(c.doc);
};

const valueOf = (store: EditorStore, edgeId: string, contractId: string, key: string): unknown => {
  const c = store.getState().contracts;

  if (c.kind !== 'ready') {
    throw new Error(`contracts are ${c.kind}`);
  }

  const rec = (c.doc.edges[edgeId] ?? []).find((r) => (r as { id: string }).id === contractId);

  return (rec as Record<string, unknown> | undefined)?.[key];
};

const ok = (store: EditorStore, cmd: EditorCommand) => {
  const r = store.getState().dispatch(cmd);

  if (!r.ok) {
    throw new Error(`refused: ${r.error.code}`);
  }
};

const setDesc = (
  edgeId: string,
  contractId: string,
  value: string,
  key = 'description',
): EditorCommand => ({
  type: 'setContractValue',
  edgeId,
  contractId,
  path: [key],
  value,
});
const moveWeb = (x: number): EditorCommand => ({
  type: 'moveNodes',
  moves: [{ id: 'web', x, y: 0 }],
});

describe('H1 S-14.2 / S-14.4 / S-14.5: what the contracts view of an edge may undo', () => {
  it('H1.1 S-14.2: a node move is the last step -> scopeIn false for every edge; the schema step stays', () => {
    const { store } = loaded();

    ok(store, moveWeb(40));
    const s = store.getState();

    expect(s.canUndo).toBe(true);
    expect(s.undoScope).toEqual({ kind: 'schema' });
    expect(scopeIn(s.undoScope, ['e_auth'])).toBe(false);
    expect(scopeIn(s.undoScope, ['e_auth', 'e_bill'])).toBe(false);
  });

  it('H1.2 S-14.4: a contract step of another edge is not undoable from this one; from its own edge it is', () => {
    const { store } = loaded();

    ok(store, {
      type: 'addContract',
      edgeId: 'e_bill',
      contract: { id: 'c_new', form: 'http', method: 'GET', path: '/n' } as never,
    });
    const s = store.getState();

    expect(scopeIn(s.undoScope, ['e_auth'])).toBe(false);
    expect(scopeIn(s.undoScope, ['e_bill'])).toBe(true);
  });

  it('H1.3 "the schema step is not undone": schema step, then a contract step; the view undoes one, then stops', () => {
    const { store } = loaded();

    ok(store, moveWeb(40));
    const afterMove = store.getState().schema;

    ok(store, setDesc('e_auth', 'c_tok', 'выдаёт токен'));
    // the view of e_auth gates its Undo by scopeIn: the first press is allowed
    expect(scopeIn(store.getState().undoScope, ['e_auth'])).toBe(true);
    store.getState().undo();
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBeUndefined();
    // the move is still applied and the next step is outside the view
    expect(store.getState().schema).toBe(afterMove);
    expect(store.getState().schema.layout.nodes.web).toMatchObject({ x: 40 });
    expect(scopeIn(store.getState().undoScope, ['e_auth'])).toBe(false);
    expect(store.getState().undoScope).toEqual({ kind: 'schema' });
  });

  it('H1.4 S-14.5: load, select and settle write no history (Undo stays inactive)', () => {
    const { store } = loaded();

    store.getState().select({ nodes: [], edges: ['e_auth'] });
    store.getState().select({ nodes: [], edges: [] });
    const s = store.getState();

    expect([s.canUndo, s.canRedo, s.isDirty, s.undoScope]).toEqual([false, false, false, null]);
  });
});

describe('H2 ticket scenario: undo back to the saved state makes the contracts part clean', () => {
  it('H2.1 saved -> edit the description -> undo: contracts clean, schema untouched (reference and rev)', () => {
    const { store } = loaded();

    store.getState().markSaved('contracts');
    const s0 = store.getState();
    const text0 = docText(store);

    ok(store, setDesc('e_auth', 'c_tok', 'новое описание'));
    expect(store.getState().contractsDirty).toBe(true);
    expect(store.getState().schemaDirty).toBe(false);
    store.getState().undo();
    const s2 = store.getState();

    expect(docText(store)).toBe(text0);
    expect(s2.contractsDirty).toBe(false);
    expect(s2.isDirty).toBe(false);
    expect(s2.schemaDirty).toBe(false);
    expect(s2.schema).toBe(s0.schema);
    expect(s2.schemaRev).toBe(s0.schemaRev);
    expect(s2.contractsRev).toBe(s0.contractsRev);
  });

  it('H2.2 negative: saved AFTER the edit, then undo -> the part is dirty (the disk holds the edit)', () => {
    const { store } = loaded();

    ok(store, setDesc('e_auth', 'c_tok', 'новое описание'));
    store.getState().markSaved('contracts');
    expect(store.getState().contractsDirty).toBe(false);
    store.getState().undo();
    expect(store.getState().contractsDirty).toBe(true);
    expect(store.getState().schemaDirty).toBe(false);
  });
});

describe('H3 С-11 / S-15.1 / S-15.2: removing an edge with contracts and undoing it', () => {
  it('H3.1 the contracts document is not touched by the removal; undo brings the edge back with its index', () => {
    const { store } = loaded();
    const text0 = docText(store);
    const c0 = store.getState().contractsRev;

    ok(store, { type: 'removeEdges', ids: ['e_auth'] });
    let s = store.getState();

    expect(s.schema.edges.map((e) => e.id)).toEqual(['e_bill']);
    expect(docText(store)).toBe(text0);
    expect(s.contractsRev).toBe(c0);
    expect(s.contractsDirty).toBe(false);
    expect(s.undoScope).toEqual({ kind: 'schema' });
    store.getState().undo();
    s = store.getState();
    expect(s.schema.edges.find((e) => e.id === 'e_auth')?.contractCount).toBe(1);
    expect(docText(store)).toBe(text0);
    store.getState().redo();
    expect(store.getState().schema.edges.some((e) => e.id === 'e_auth')).toBe(false);
    expect(docText(store)).toBe(text0);
  });
});

describe('H4 FR-31 input merge boundaries (MERGE_WINDOW_MS)', () => {
  // How many undos a run of edits with these gaps takes: the contract field and the node name of the panel.
  function entries(gaps: number[], contract: boolean): number {
    const { store, clock } = loaded();

    gaps.forEach((gap, i) => {
      clock.advance(gap);
      ok(
        store,
        contract
          ? setDesc('e_auth', 'c_tok', `v${i}`)
          : { type: 'updateNode', id: 'web', patch: { name: `v${i}` } },
      );
    });
    let n = 0;

    while (store.getState().canUndo && n < 50) {
      store.getState().undo();
      n += 1;
    }

    return n;
  }

  it('H4.0 FR-31 differential: every gap pattern gives the contract field as many entries as the panel field', () => {
    const W = MERGE_WINDOW_MS;
    const patterns = [
      [0, W - 1, W],
      [0, W, W + 1],
      [0, W + 1, W + 1],
      [0, 1, 1, W + 1, 0],
      [0, W, W, W],
    ];
    const got = patterns.map((g) => [entries(g, true), entries(g, false)]);

    expect(got.map(([c]) => c)).toEqual(got.map(([, p]) => p));
    // control: the patterns are not all one entry
    expect(new Set(got.map(([c]) => c)).size).toBeGreaterThan(1);
  });

  it(`H4.1 a gap of ${MERGE_WINDOW_MS} ms merges (as in the panel), a gap of ${MERGE_WINDOW_MS + 1} ms is a new entry`, () => {
    const { store, clock } = loaded();

    ok(store, setDesc('e_auth', 'c_tok', 'a'));
    clock.advance(MERGE_WINDOW_MS);
    ok(store, setDesc('e_auth', 'c_tok', 'ab'));
    clock.advance(MERGE_WINDOW_MS + 1);
    ok(store, setDesc('e_auth', 'c_tok', 'abc'));
    store.getState().undo();
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBe('ab');
    store.getState().undo();
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBeUndefined();
    expect(store.getState().canUndo).toBe(false);
  });

  it('H4.2 the window counts from the LAST keystroke: ten keystrokes 900 ms apart are one entry', () => {
    const { store, clock } = loaded();

    for (let i = 1; i <= 10; i += 1) {
      ok(store, setDesc('e_auth', 'c_tok', 'x'.repeat(i)));
      clock.advance(900);
    }

    store.getState().undo();
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBeUndefined();
    expect(store.getState().canUndo).toBe(false);
  });

  it('H4.3 another field, another contract, or an undo in between: a new entry inside the window', () => {
    const { store } = loaded();

    ok(store, setDesc('e_auth', 'c_tok', 'a'));
    ok(store, setDesc('e_auth', 'c_tok', 'T', 'title'));
    ok(store, setDesc('e_bill', 'c_bill', 'b'));
    store.getState().undo();
    expect(valueOf(store, 'e_bill', 'c_bill', 'description')).toBeUndefined();
    expect(valueOf(store, 'e_auth', 'c_tok', 'title')).toBe('T');
    store.getState().undo();
    expect(valueOf(store, 'e_auth', 'c_tok', 'title')).toBe('Выдача токена');
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBe('a');
  });
});

describe(`H5 eviction by HISTORY_LIMIT (${HISTORY_LIMIT})`, () => {
  it('H5.1 LIMIT + 1 contract steps: LIMIT undos are possible, the first step stays applied, the part stays dirty', () => {
    const { store, clock } = loaded();

    for (let i = 0; i <= HISTORY_LIMIT; i += 1) {
      ok(store, setDesc('e_auth', 'c_tok', `v${i}`));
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
    expect(valueOf(store, 'e_auth', 'c_tok', 'description')).toBe('v0');
    expect(store.getState().contractsDirty).toBe(true);
    expect(store.getState().schemaDirty).toBe(false);
  });

  it(`H5.2 control: exactly LIMIT steps undo back to the loaded document and a clean part`, () => {
    const { store, clock } = loaded();
    const text0 = docText(store);

    for (let i = 0; i < HISTORY_LIMIT; i += 1) {
      ok(store, setDesc('e_auth', 'c_tok', `v${i}`));
      clock.advance(MERGE_WINDOW_MS + 1);
    }

    while (store.getState().canUndo) {
      store.getState().undo();
    }

    expect(docText(store)).toBe(text0);
    expect(store.getState().contractsDirty).toBe(false);
  });
});

// ---- Р-14 extension: random typing with gaps around the window, schema renames, undo/redo, long enough to evict.

function rng(seed: number) {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Snap = Record<string, string | undefined>;
interface MEntry {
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

  for (const k of KEYS) {
    const [e, c, f] = k.split('/') as [string, string, string];

    out[k] =
      e === 'schema'
        ? store.getState().schema.name
        : (valueOf(store, e, c, f) as string | undefined);
  }

  return out;
}

describe('H6 Р-14 extended (review SSD-512 F7): merge window and HISTORY_LIMIT against an own history model', () => {
  it('H6.1 60 sequences x 320 ops: state after every op and the full undo chain equal the model', () => {
    const stats = { merged: 0, splitAtWindow: 0, evicted: 0, undos: 0, redos: 0, nonMergeable: 0 };

    for (let seed = 1; seed <= 60; seed += 1) {
      const r = rng(seed);
      const { store, clock } = loaded();
      let cur = snapOf(store);
      const undo: MEntry[] = [];
      let redo: MEntry[] = [];
      let open = false; // the top entry may still take a merge
      let n = 0;

      for (let op = 0; op < 320; op += 1) {
        const roll = r();
        const where = `seed ${seed} op ${op}`;

        if (roll < 0.08) {
          store.getState().undo();
          const e = undo.pop();

          if (e) {
            redo.push(e);
            cur = e.before;
            stats.undos += 1;
            open = false;
          }
        } else if (roll < 0.12) {
          store.getState().redo();
          const e = redo.pop();

          if (e) {
            undo.push(e);
            cur = e.after;
            stats.redos += 1;
            // a redo does not reopen the entry; a redo with nothing to redo leaves the merge as it was
            open = false;
          }
        } else {
          const gap = GAPS[Math.floor(r() * GAPS.length)] ?? 0;

          clock.advance(gap);
          const now = clock.now();
          const mergeable = roll >= 0.15;
          const k = KEYS[Math.floor(r() * KEYS.length)] ?? KEYS[0]!;
          const value = `t${(n += 1)}`;
          let key: string | null;

          if (!mergeable) {
            // a multi-field node patch never merges (null key)
            ok(store, {
              type: 'updateNode',
              id: 'web',
              patch: { name: value, description: value },
            });
            key = null;
            stats.nonMergeable += 1;
          } else {
            const [e, c, f] = k.split('/') as [string, string, string];

            ok(
              store,
              e === 'schema' ? { type: 'renameSchema', name: value } : setDesc(e, c, value, f),
            );
            key = k;
          }

          const after = snapOf(store);
          const top = undo.at(-1);

          if (open && top && key !== null && top.key === key && now - top.time <= MERGE_WINDOW_MS) {
            top.after = after;
            top.time = now;
            stats.merged += 1;
          } else {
            if (
              open &&
              top &&
              key !== null &&
              top.key === key &&
              now - top.time === MERGE_WINDOW_MS + 1
            ) {
              stats.splitAtWindow += 1;
            }

            undo.push({ key, time: now, before: cur, after });

            if (undo.length > HISTORY_LIMIT) {
              undo.shift();
              stats.evicted += 1;
            }
          }

          redo = [];
          open = true;
          cur = after;
        }

        expect(snapOf(store), where).toEqual(cur);
        expect(store.getState().canUndo, where).toBe(undo.length > 0);
        expect(store.getState().canRedo, where).toBe(redo.length > 0);
      }

      // the whole chain: every undo lands on the model's `before`, and no more undos than the model has
      while (undo.length > 0) {
        const e = undo.pop()!;

        store.getState().undo();
        expect(snapOf(store), `seed ${seed} chain`).toEqual(e.before);
      }

      expect(store.getState().canUndo, `seed ${seed} bottom`).toBe(false);
    }

    // §2 control: the population exercised the risks
    expect(stats.merged).toBeGreaterThan(500);
    expect(stats.splitAtWindow).toBeGreaterThan(20);
    expect(stats.evicted).toBeGreaterThan(100);
    expect(stats.undos).toBeGreaterThan(500);
    expect(stats.nonMergeable).toBeGreaterThan(200);
  });
});
