// SSD-517 tester (T517-P), moved by SSD-473 (CT-T3) per the lead's note SSD-517 F2.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveContracts } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { createPersistence } from '@/editor/persistence/persistence';

// SSD-517 criterion 3, own scenarios: an edit while the sliced write waits between slices is never marked saved.
// Oracle: the revision rule of CT-13 (К-08) — "saved" only for the revision the write started with.

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

function docOf(schemaId: string, tag: string, count = 6): ContractsFile {
  return {
    ...emptyContractsFile(schemaId),
    edges: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `e_${i}`,
        [{ id: `c_${i}`, form: 'http', path: `/${tag}/${i}` }],
      ]),
    ),
  };
}

async function setup() {
  const storage = new MemoryStorage();
  const made = await createProject(
    storage,
    { root: '/projects', name: 'P' },
    { now: () => new Date(0) },
  );

  if (!made.ok) {
    throw new Error('project');
  }

  const outcome = await createSchema({ adapter: storage, project: made.value }, 'S', {
    now: () => new Date(0),
  });

  if (!outcome.ok) {
    throw new Error('schema');
  }

  const { project, schema } = outcome.value;
  const contractsPath = '/projects/p/schemas/s.contracts.json';
  const marked: { part: DocPart; revision: number }[] = [];
  const listeners = new Set<(state: PersistableState, previous: PersistableState) => void>();
  let state: PersistableState = {
    schema: blankSchema({ name: 'v0' }),
    contracts: { kind: 'ready', doc: docOf(schema.id, 'v0') },
    hasUnsavedSchema: false,
    hasUnsavedContracts: true,
    schemaEpoch: 0,
    schemaRevision: 0,
    contractsRevision: 1,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: (part) => {
      marked.push({ part, revision: state.contractsRevision });

      if (part === 'contracts') {
        set({ hasUnsavedContracts: false });
      }
    },
  };
  const set = (patch: Partial<PersistableState>) => {
    const previous = state;

    state = { ...state, ...patch };

    for (const listener of [...listeners]) {
      listener(state, previous);
    }
  };

  const store: PersistableStore = {
    getState: () => state,
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
  };
  const edit = (tag: string) =>
    set({
      contracts: { kind: 'ready', doc: docOf(schema.id, tag) },
      hasUnsavedContracts: true,
      contractsRevision: state.contractsRevision + 1,
    });
  const written: string[] = [];
  const persistence = createPersistence({
    store,
    saveSchema: () => Promise.resolve(),
    saveContracts: async (doc) => {
      const outcome = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      );

      if (!outcome.ok) {
        throw new Error(outcome.error.code);
      }

      written.push(await storage.readText(contractsPath));
    },
    isAutosaveOn: () => false,
  });
  // every status the UI would see, with the revision and the disk text at that moment
  const seen: { status: string; revision: number; dirty: boolean }[] = [];

  persistence.subscribe(() =>
    seen.push({
      status: persistence.status,
      revision: state.contractsRevision,
      dirty: state.hasUnsavedContracts,
    }),
  );

  return {
    storage,
    contractsPath,
    persistence,
    marked,
    edit,
    get: () => state,
    schemaId: schema.id,
    written,
    seen,
    set,
  };
}

function everyEntryFillsASlice(): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += 10;

    return now;
  });
}

function onYield(listener: (count: number) => void | Promise<void>) {
  let count = 0;

  (globalThis as { scheduler?: unknown }).scheduler = { yield: async () => listener(++count) };
}

describe('T517-P edit during a sliced write', () => {
  for (const step of [1, 3, 6]) {
    it(`T517-P1.${step} an edit at yield ${step} of 6: no "saved" for the old revision; the final disk is the edit`, async () => {
      everyEntryFillsASlice();
      const { persistence, marked, edit, schemaId, written, seen, storage, contractsPath } =
        await setup();

      onYield((count) => {
        if (count === step) {
          edit('v1');
        }
      });
      await persistence.save();
      expect(written[0]).toBe(serializeContracts(docOf(schemaId, 'v0')));
      expect(marked).toEqual([{ part: 'contracts', revision: 2 }]);
      // never "saved" while the store held rev 2 but the disk only rev 1
      expect(
        seen
          .filter((seenState) => seenState.status === 'saved')
          .every((seenState) => !seenState.dirty),
      ).toBe(true);
      expect(written).toHaveLength(2);
      expect(await storage.readText(contractsPath)).toBe(serializeContracts(docOf(schemaId, 'v1')));
      expect(persistence.status).toBe('saved');
    });
  }

  it('T517-P2 several edits during one write (yields 1, 2, 5): one more write with the last one, marked once', async () => {
    everyEntryFillsASlice();
    const { persistence, marked, edit, schemaId, written, storage, contractsPath } = await setup();

    onYield((count) => {
      if (count === 1) {
        edit('v1');
      }

      if (count === 2) {
        edit('v2');
      }

      if (count === 5) {
        edit('v3');
      }
    });
    await persistence.save();
    expect(marked).toEqual([{ part: 'contracts', revision: 4 }]);
    expect(written[0]).toBe(serializeContracts(docOf(schemaId, 'v0')));
    expect(written.at(-1)).toBe(serializeContracts(docOf(schemaId, 'v3')));
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(docOf(schemaId, 'v3')));
  });

  it('T517-P3 the write fails after a yield and an edit: error, nothing marked, disk unchanged', async () => {
    everyEntryFillsASlice();
    const { persistence, marked, edit, storage, contractsPath } = await setup();
    const read = () =>
      storage.readText(contractsPath).catch((error: Error) => `ABSENT ${error.message}`);
    const before = await read();

    expect(before).toMatch(/^ABSENT/);
    onYield((count) => {
      if (count === 2) {
        edit('v1');
      }

      if (count === 3) {
        throw new Error('yield failed');
      }
    });
    await persistence.save();
    expect(marked).toEqual([]);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError).not.toBeNull();
    expect(await read()).toBe(before);
    expect(persistence.hasSettledContracts()).toBe(false);
  });

  it('T517-P4 undo back to the saved content during the write (a new revision): not marked for the old one', async () => {
    everyEntryFillsASlice();
    const { persistence, marked, edit, schemaId, written } = await setup();

    onYield((count) => {
      if (count === 2) {
        edit('v1');
      }

      if (count === 4) {
        // undo: same text as the snapshot, but another revision
        edit('v0');
      }
    });
    await persistence.save();
    expect(marked).toEqual([{ part: 'contracts', revision: 3 }]);
    expect(written.every((text) => text === serializeContracts(docOf(schemaId, 'v0')))).toBe(true);
    expect(persistence.status).toBe('saved');
  });

  it('T517-P5 control: no edit -> one write, marked for rev 1, status saved', async () => {
    everyEntryFillsASlice();
    const { persistence, marked, written } = await setup();

    onYield(() => {});
    await persistence.save();
    expect(marked).toEqual([{ part: 'contracts', revision: 1 }]);
    expect(written).toHaveLength(1);
    expect(persistence.status).toBe('saved');
  });
});
