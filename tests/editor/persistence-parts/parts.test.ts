// SSD-473 (CT-T3): saving by parts on the real editor store — order S then C, one part failing (С-04, С-05,
// S-16.16), the part a command writes (NFR-06, S-16.8, S-16.9), revisions (К-08), contractsSettled, autosave
// (S-16.1) and a document outside `ready`. Expectations: 7.6, 3.2.6 С-04/С-05, the S-16 scenarios; the disk is
// a fake that records every write, so "written / not written" is observed, not inferred.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '@/editor/persistence';
import { serializeContracts, serializeSchema } from '@/storage/serialization';

afterEach(() => {
  vi.useRealTimers();
});

function schema(): SchemaFile {
  const edge = (id: string, from: string, to: string) => ({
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
    edges: [edge('e1', 'web', 'auth'), edge('e2', 'auth', 'web')],
    layout: { nodes: { web: { x: 0, y: 0 }, auth: { x: 100, y: 0 } }, edges: {} },
  });
}

function createDoc(): ContractsFile {
  return {
    formatVersion: 1,
    schemaId: schema().id,
    edges: {
      e1: [{ id: 'c1', form: 'http', method: 'POST', path: '/oauth/token' }],
      e2: [{ id: 'c2', form: 'http', method: 'GET', path: '/back' }],
    },
  } as unknown as ContractsFile;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

function setup(options: { load?: boolean; autosave?: boolean } = {}) {
  const store: EditorStore = createEditorStore(schema());

  if (options.load !== false) {
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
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

  const persistence = createPersistence({
    store,
    saveSchema: (stage) => write('schema', serializeSchema(stage))(),
    saveContracts: (doc) => write('contracts', serializeContracts(doc))(),
    isAutosaveOn: () => options.autosave === true,
  });
  const ok = (command: EditorCommand) => {
    const result = store.getState().dispatch(command);

    if (!result.ok) {
      throw new Error(result.error.code);
    }
  };

  const memText = () => {
    const phase = store.getState().contracts;

    return phase.kind === 'ready' ? serializeContracts(phase.doc) : null;
  };

  return { store, persistence, disk, log, fail, gate, ok, memText };
}

function addOn(edgeId: string, id: string): EditorCommand {
  return {
    type: 'addContract',
    edgeId,
    contract: { id, form: 'http', method: 'GET', path: '/me' } as never,
  };
}

function setDescription(value: string, contractId = 'c1', edgeId = 'e1'): EditorCommand {
  return {
    type: 'setContractValue',
    edgeId,
    contractId,
    path: ['description'],
    value,
  };
}

const move: EditorCommand = { type: 'moveNodes', moves: [{ id: 'web', x: 50, y: 5 }] };

describe('PP1 which part a command writes and in which order', () => {
  it('PP1.1 a count-changing contract command: schema first, then contracts; both texts are the store state', async () => {
    const stage = setup();

    stage.ok(addOn('e1', 'c_new'));
    expect([
      stage.store.getState().hasUnsavedSchema,
      stage.store.getState().hasUnsavedContracts,
    ]).toEqual([true, true]);
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema', 'contracts']);
    expect(stage.disk.schema).toBe(serializeSchema(stage.store.getState().schema));
    expect(JSON.parse(stage.disk.schema!).edges[0].contractCount).toBe(2);
    expect(stage.disk.contracts).toBe(stage.memText());
    expect(stage.persistence.status).toBe('saved');
    expect(stage.store.getState().isDirty).toBe(false);
  });

  it('PP1.2 S-16.9 / NFR-06: a value edit writes the contracts file only', async () => {
    const stage = setup();

    stage.ok(setDescription('d'));
    await stage.persistence.save();
    expect(stage.log).toEqual(['contracts']);
    expect(stage.disk.schema).toBeNull();
  });

  it('PP1.3 S-16.8: a node move writes the schema file only', async () => {
    const stage = setup();

    stage.ok(move);
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema']);
    expect(stage.disk.contracts).toBeNull();
  });

  it('PP1.4 a document outside ready is never written: unloaded contracts, a schema edit writes the schema only', async () => {
    const stage = setup({ load: false });

    stage.ok(move);
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema']);
    expect(stage.persistence.hasSettledContracts()).toBe(true);
  });

  it('PP1.5 nothing unsaved: save writes nothing', async () => {
    const stage = setup();

    await stage.persistence.save();
    expect(stage.log).toEqual([]);
  });
});

describe('PP2 С-04 / С-05 / S-16.16: one part fails, the other is written, a retry writes only the unsaved one', () => {
  it('PP2.1 С-04: the schema write fails -> contracts written, status error, retry writes the schema only', async () => {
    const stage = setup();

    stage.ok(addOn('e1', 'c_new'));
    stage.fail.schema = true;
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema!', 'contracts']);
    expect(stage.disk.contracts).toBe(stage.memText());
    expect(stage.disk.schema).toBeNull();
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.lastError).not.toBeNull();
    expect(stage.store.getState().hasUnsavedSchema).toBe(true);
    expect(stage.store.getState().hasUnsavedContracts).toBe(false);
    expect(stage.persistence.hasSettledContracts()).toBe(true);
    stage.fail.schema = false;
    stage.log.length = 0;
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema']);
    expect(stage.persistence.status).toBe('saved');
    expect(stage.persistence.lastError).toBeNull();
  });

  it('PP2.2 С-05 / S-16.16: the contracts write fails -> schema written, edits kept unsaved, retry writes contracts only', async () => {
    const stage = setup();

    stage.ok(move);
    stage.ok(setDescription('новое'));
    stage.fail.contracts = true;
    await stage.persistence.save();
    expect(stage.log).toEqual(['schema', 'contracts!']);
    expect(stage.disk.schema).toBe(serializeSchema(stage.store.getState().schema));
    expect(stage.disk.contracts).toBeNull();
    expect(stage.persistence.status).toBe('error');
    expect(stage.store.getState().hasUnsavedSchema).toBe(false);
    expect(stage.store.getState().hasUnsavedContracts).toBe(true);
    expect(stage.persistence.hasSettledContracts()).toBe(false);
    stage.fail.contracts = false;
    stage.log.length = 0;
    await stage.persistence.save();
    expect(stage.log).toEqual(['contracts']);
    expect(stage.disk.contracts).toBe(stage.memText());
    expect(stage.persistence.status).toBe('saved');
    expect(stage.persistence.hasSettledContracts()).toBe(true);
  });

  it('PP2.3 S-16.6: a failed write keeps the edit in the store (nothing rolled back)', async () => {
    const stage = setup();

    stage.ok(setDescription('правка'));
    const before = stage.memText();

    stage.fail.contracts = true;
    await stage.persistence.save();
    expect(stage.memText()).toBe(before);
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
  });
});

describe('PP3 К-08: "saved" by the revision of the part, contractsSettled during a write', () => {
  it('PP3.1 an edit while the contracts write runs: not marked for the old revision, a second write takes the edit', async () => {
    const stage = setup();
    const gate = deferred();

    stage.gate.contracts = gate.promise;
    stage.ok(setDescription('x'));
    const saving = stage.persistence.save();

    await Promise.resolve();
    expect(stage.persistence.hasSettledContracts()).toBe(false);
    stage.ok(setDescription('y', 'c2', 'e2'));
    stage.gate.contracts = null;
    gate.resolve();
    await saving;
    expect(stage.log).toEqual(['contracts', 'contracts']);
    expect(stage.disk.contracts).toBe(stage.memText());
    expect(stage.disk.contracts).toContain('"y"');
    expect(stage.store.getState().hasUnsavedContracts).toBe(false);
    expect(stage.persistence.hasSettledContracts()).toBe(true);
  });

  it('PP3.5 between the first write (old revision) and the second: the part stays dirty, no "saved"', async () => {
    const stage = setup();
    const g1 = deferred();
    const g2 = deferred();

    stage.gate.contracts = g1.promise;
    stage.ok(setDescription('x'));
    const statuses: string[] = [];

    stage.persistence.subscribe(() => statuses.push(stage.persistence.status));
    const saving = stage.persistence.save();

    await Promise.resolve();
    stage.ok(setDescription('y', 'c2', 'e2'));
    stage.gate.contracts = g2.promise; // the second write waits here
    g1.resolve();
    await vi.waitFor(() => expect(stage.log).toEqual(['contracts']));
    // the disk holds 'x' only; the store holds 'y' as well
    expect(stage.disk.contracts).not.toContain('"y"');
    expect(stage.store.getState().hasUnsavedContracts).toBe(true);
    expect(stage.persistence.hasSettledContracts()).toBe(false);
    expect(statuses).not.toContain('saved');
    g2.resolve();
    await saving;
    expect(stage.log).toEqual(['contracts', 'contracts']);
    expect(stage.store.getState().hasUnsavedContracts).toBe(false);
  });

  it('PP3.2 edit and undo back while the write runs: same revision as the written one -> saved after ONE write', async () => {
    const stage = setup();
    const gate = deferred();

    stage.gate.contracts = gate.promise;
    stage.ok(setDescription('x'));
    const written = stage.memText();
    const saving = stage.persistence.save();

    await Promise.resolve();
    stage.ok(setDescription('y', 'c2', 'e2'));
    stage.store.getState().undo();
    expect(stage.memText()).toBe(written);
    gate.resolve();
    await saving;
    expect(stage.log).toEqual(['contracts']);
    expect(stage.disk.contracts).toBe(written);
    expect(stage.store.getState().hasUnsavedContracts).toBe(false);
    expect(stage.persistence.status).toBe('saved');
  });

  it('PP3.3 undo of the written edit while the write runs: the disk ends equal to the store (the undone state is written)', async () => {
    const stage = setup();
    const gate = deferred();

    stage.gate.contracts = gate.promise;
    stage.ok(setDescription('x'));
    const saving = stage.persistence.save();

    await Promise.resolve();
    stage.store.getState().undo(); // back to the loaded state: clean in the store, but the disk is about to get 'x'
    stage.gate.contracts = null;
    gate.resolve();
    await saving;
    await stage.persistence.saveAll();
    expect(stage.disk.contracts).toBe(stage.memText());
    expect(stage.disk.contracts).not.toContain('"x"');
    expect(stage.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('PP3.4 a schema write running does not unsettle clean contracts; a contracts write running does', async () => {
    const stage = setup();
    const gate = deferred();

    stage.gate.schema = gate.promise;
    stage.ok(move);
    const saving = stage.persistence.save();

    await Promise.resolve();
    expect(stage.persistence.hasSettledContracts()).toBe(true);
    gate.resolve();
    await saving;
    expect(stage.log).toEqual(['schema']);
  });
});

describe('PP4 S-16.1 autosave of a contract edit', () => {
  it('PP4.1 nothing before the quiet period, the contracts written right after it, with the new path', async () => {
    vi.useFakeTimers();
    const stage = setup({ autosave: true });

    stage.ok(addOn('e2', 'c_me'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 1);
    expect(stage.log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await stage.persistence.flush();
    expect(stage.log).toEqual(['schema', 'contracts']);
    const written = JSON.parse(stage.disk.contracts!) as ContractsFile;

    expect(
      (written.edges.e2 as unknown as { id: string; path: string }[]).map(
        (contracts) => contracts.path,
      ),
    ).toEqual(['/back', '/me']);
    expect(stage.persistence.status).toBe('saved');
  });
});
