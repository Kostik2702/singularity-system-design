// SSD-473 (CT-T3): saving by parts on the real editor store — order S then C, one part failing (С-04, С-05,
// S-16.16), the part a command writes (NFR-06, S-16.8, S-16.9), revisions (К-08), contractsSettled, autosave
// (S-16.1) and a document outside `ready`. Expectations: 7.6, 3.2.6 С-04/С-05, the S-16 scenarios; the disk is
// a fake that records every write, so "written / not written" is observed, not inferred.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import { blankSchema } from '../../../src/model/fixtures';
import { createEditorStore } from '../../../src/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '../../../src/editor/persistence';
import { serializeContracts, serializeSchema } from '../../../src/storage/serialization';

afterEach(() => {
  vi.useRealTimers();
});

function schema(): SchemaFile {
  const e = (id: string, from: string, to: string) => ({
    id,
    type: 'http',
    from: { node: from },
    to: { node: to },
    contractCount: 1,
  });

  return blankSchema({
    name: 'S',
    nodes: [
      { id: 'web', type: 'service', name: 'Web App' },
      { id: 'auth', type: 'service', name: 'Auth Service' },
    ],
    edges: [e('e1', 'web', 'auth'), e('e2', 'auth', 'web')],
    layout: { nodes: { web: { x: 0, y: 0 }, auth: { x: 100, y: 0 } }, edges: {} },
  });
}

const doc = (): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId: schema().id,
    edges: {
      e1: [{ id: 'c1', form: 'http', method: 'POST', path: '/oauth/token' }],
      e2: [{ id: 'c2', form: 'http', method: 'GET', path: '/back' }],
    },
  }) as unknown as ContractsFile;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));

  return { promise, resolve };
}

function setup(opts: { load?: boolean; autosave?: boolean } = {}) {
  const store: EditorStore = createEditorStore(schema());

  if (opts.load !== false) {
    const t = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(t, { kind: 'doc', doc: doc() });
  }

  const disk = { schema: null as string | null, contracts: null as string | null };
  const log: string[] = [];
  const fail = { schema: false, contracts: false };
  const gate: { schema: Promise<void> | null; contracts: Promise<void> | null } = {
    schema: null,
    contracts: null,
  };
  const write = (part: 'schema' | 'contracts', text: string) => async () => {
    if (gate[part]) {
      await gate[part];
    }

    if (fail[part]) {
      log.push(`${part}!`);

      throw new Error(`${part} write failed`);
    }

    log.push(part);
    disk[part] = text;
  };

  const p = createPersistence({
    store,
    saveSchema: (s) => write('schema', serializeSchema(s))(),
    saveContracts: (d) => write('contracts', serializeContracts(d))(),
    getAutosave: () => opts.autosave === true,
  });
  const ok = (cmd: EditorCommand) => {
    const r = store.getState().dispatch(cmd);

    if (!r.ok) {
      throw new Error(r.error.code);
    }
  };

  const memText = () => {
    const c = store.getState().contracts;

    return c.kind === 'ready' ? serializeContracts(c.doc) : null;
  };

  return { store, p, disk, log, fail, gate, ok, memText };
}

const addOn = (edgeId: string, id: string): EditorCommand => ({
  type: 'addContract',
  edgeId,
  contract: { id, form: 'http', method: 'GET', path: '/me' } as never,
});
const setDesc = (value: string, contractId = 'c1', edgeId = 'e1'): EditorCommand => ({
  type: 'setContractValue',
  edgeId,
  contractId,
  path: ['description'],
  value,
});
const move: EditorCommand = { type: 'moveNodes', moves: [{ id: 'web', x: 50, y: 5 }] };

describe('PP1 which part a command writes and in which order', () => {
  it('PP1.1 a count-changing contract command: schema first, then contracts; both texts are the store state', async () => {
    const t = setup();

    t.ok(addOn('e1', 'c_new'));
    expect([t.store.getState().schemaDirty, t.store.getState().contractsDirty]).toEqual([
      true,
      true,
    ]);
    await t.p.save();
    expect(t.log).toEqual(['schema', 'contracts']);
    expect(t.disk.schema).toBe(serializeSchema(t.store.getState().schema));
    expect(JSON.parse(t.disk.schema!).edges[0].contractCount).toBe(2);
    expect(t.disk.contracts).toBe(t.memText());
    expect(t.p.status).toBe('saved');
    expect(t.store.getState().isDirty).toBe(false);
  });

  it('PP1.2 S-16.9 / NFR-06: a value edit writes the contracts file only', async () => {
    const t = setup();

    t.ok(setDesc('d'));
    await t.p.save();
    expect(t.log).toEqual(['contracts']);
    expect(t.disk.schema).toBeNull();
  });

  it('PP1.3 S-16.8: a node move writes the schema file only', async () => {
    const t = setup();

    t.ok(move);
    await t.p.save();
    expect(t.log).toEqual(['schema']);
    expect(t.disk.contracts).toBeNull();
  });

  it('PP1.4 a document outside ready is never written: unloaded contracts, a schema edit writes the schema only', async () => {
    const t = setup({ load: false });

    t.ok(move);
    await t.p.save();
    expect(t.log).toEqual(['schema']);
    expect(t.p.contractsSettled()).toBe(true);
  });

  it('PP1.5 nothing unsaved: save writes nothing', async () => {
    const t = setup();

    await t.p.save();
    expect(t.log).toEqual([]);
  });
});

describe('PP2 С-04 / С-05 / S-16.16: one part fails, the other is written, a retry writes only the unsaved one', () => {
  it('PP2.1 С-04: the schema write fails -> contracts written, status error, retry writes the schema only', async () => {
    const t = setup();

    t.ok(addOn('e1', 'c_new'));
    t.fail.schema = true;
    await t.p.save();
    expect(t.log).toEqual(['schema!', 'contracts']);
    expect(t.disk.contracts).toBe(t.memText());
    expect(t.disk.schema).toBeNull();
    expect(t.p.status).toBe('error');
    expect(t.p.lastError).not.toBeNull();
    expect(t.store.getState().schemaDirty).toBe(true);
    expect(t.store.getState().contractsDirty).toBe(false);
    expect(t.p.contractsSettled()).toBe(true);
    t.fail.schema = false;
    t.log.length = 0;
    await t.p.save();
    expect(t.log).toEqual(['schema']);
    expect(t.p.status).toBe('saved');
    expect(t.p.lastError).toBeNull();
  });

  it('PP2.2 С-05 / S-16.16: the contracts write fails -> schema written, edits kept unsaved, retry writes contracts only', async () => {
    const t = setup();

    t.ok(move);
    t.ok(setDesc('новое'));
    t.fail.contracts = true;
    await t.p.save();
    expect(t.log).toEqual(['schema', 'contracts!']);
    expect(t.disk.schema).toBe(serializeSchema(t.store.getState().schema));
    expect(t.disk.contracts).toBeNull();
    expect(t.p.status).toBe('error');
    expect(t.store.getState().schemaDirty).toBe(false);
    expect(t.store.getState().contractsDirty).toBe(true);
    expect(t.p.contractsSettled()).toBe(false);
    t.fail.contracts = false;
    t.log.length = 0;
    await t.p.save();
    expect(t.log).toEqual(['contracts']);
    expect(t.disk.contracts).toBe(t.memText());
    expect(t.p.status).toBe('saved');
    expect(t.p.contractsSettled()).toBe(true);
  });

  it('PP2.3 S-16.6: a failed write keeps the edit in the store (nothing rolled back)', async () => {
    const t = setup();

    t.ok(setDesc('правка'));
    const before = t.memText();

    t.fail.contracts = true;
    await t.p.save();
    expect(t.memText()).toBe(before);
    expect(t.p.hasUnsavedChanges()).toBe(true);
  });
});

describe('PP3 К-08: "saved" by the revision of the part, contractsSettled during a write', () => {
  it('PP3.1 an edit while the contracts write runs: not marked for the old revision, a second write takes the edit', async () => {
    const t = setup();
    const g = deferred();

    t.gate.contracts = g.promise;
    t.ok(setDesc('x'));
    const saving = t.p.save();

    await Promise.resolve();
    expect(t.p.contractsSettled()).toBe(false);
    t.ok(setDesc('y', 'c2', 'e2'));
    t.gate.contracts = null;
    g.resolve();
    await saving;
    expect(t.log).toEqual(['contracts', 'contracts']);
    expect(t.disk.contracts).toBe(t.memText());
    expect(t.disk.contracts).toContain('"y"');
    expect(t.store.getState().contractsDirty).toBe(false);
    expect(t.p.contractsSettled()).toBe(true);
  });

  it('PP3.5 between the first write (old revision) and the second: the part stays dirty, no "saved"', async () => {
    const t = setup();
    const g1 = deferred();
    const g2 = deferred();

    t.gate.contracts = g1.promise;
    t.ok(setDesc('x'));
    const statuses: string[] = [];

    t.p.subscribe(() => statuses.push(t.p.status));
    const saving = t.p.save();

    await Promise.resolve();
    t.ok(setDesc('y', 'c2', 'e2'));
    t.gate.contracts = g2.promise; // the second write waits here
    g1.resolve();
    await vi.waitFor(() => expect(t.log).toEqual(['contracts']));
    // the disk holds 'x' only; the store holds 'y' as well
    expect(t.disk.contracts).not.toContain('"y"');
    expect(t.store.getState().contractsDirty).toBe(true);
    expect(t.p.contractsSettled()).toBe(false);
    expect(statuses).not.toContain('saved');
    g2.resolve();
    await saving;
    expect(t.log).toEqual(['contracts', 'contracts']);
    expect(t.store.getState().contractsDirty).toBe(false);
  });

  it('PP3.2 edit and undo back while the write runs: same revision as the written one -> saved after ONE write', async () => {
    const t = setup();
    const g = deferred();

    t.gate.contracts = g.promise;
    t.ok(setDesc('x'));
    const written = t.memText();
    const saving = t.p.save();

    await Promise.resolve();
    t.ok(setDesc('y', 'c2', 'e2'));
    t.store.getState().undo();
    expect(t.memText()).toBe(written);
    g.resolve();
    await saving;
    expect(t.log).toEqual(['contracts']);
    expect(t.disk.contracts).toBe(written);
    expect(t.store.getState().contractsDirty).toBe(false);
    expect(t.p.status).toBe('saved');
  });

  it('PP3.3 undo of the written edit while the write runs: the disk ends equal to the store (the undone state is written)', async () => {
    const t = setup();
    const g = deferred();

    t.gate.contracts = g.promise;
    t.ok(setDesc('x'));
    const saving = t.p.save();

    await Promise.resolve();
    t.store.getState().undo(); // back to the loaded state: clean in the store, but the disk is about to get 'x'
    t.gate.contracts = null;
    g.resolve();
    await saving;
    await t.p.saveAll();
    expect(t.disk.contracts).toBe(t.memText());
    expect(t.disk.contracts).not.toContain('"x"');
    expect(t.p.hasUnsavedChanges()).toBe(false);
  });

  it('PP3.4 a schema write running does not unsettle clean contracts; a contracts write running does', async () => {
    const t = setup();
    const g = deferred();

    t.gate.schema = g.promise;
    t.ok(move);
    const saving = t.p.save();

    await Promise.resolve();
    expect(t.p.contractsSettled()).toBe(true);
    g.resolve();
    await saving;
    expect(t.log).toEqual(['schema']);
  });
});

describe('PP4 S-16.1 autosave of a contract edit', () => {
  it('PP4.1 nothing before the quiet period, the contracts written right after it, with the new path', async () => {
    vi.useFakeTimers();
    const t = setup({ autosave: true });

    t.ok(addOn('e2', 'c_me'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 1);
    expect(t.log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await t.p.flush();
    expect(t.log).toEqual(['schema', 'contracts']);
    const written = JSON.parse(t.disk.contracts!) as ContractsFile;

    expect(
      (written.edges.e2 as unknown as { id: string; path: string }[]).map((c) => c.path),
    ).toEqual(['/back', '/me']);
    expect(t.p.status).toBe('saved');
  });
});
