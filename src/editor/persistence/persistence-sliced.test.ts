import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveContracts } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { createPersistence } from './persistence';

// CT-15, criterion 3: an edit made while the sliced write of the contracts waits (the page has the thread back)
// must not be marked saved (К-08); the snapshot written is the one the write started with.

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

function docOf(schemaId: string, name: string, edgeCount = 5): ContractsFile {
  return {
    ...emptyContractsFile(schemaId),
    edges: Object.fromEntries(
      Array.from({ length: edgeCount }, (_, i) => [
        `e_${i + 1}`,
        [{ id: `c_${i + 1}`, form: 'http', method: 'GET', path: `/${name}/${i + 1}` }],
      ]),
    ),
  };
}

async function setup() {
  const storage = new MemoryStorage();
  const created = await createProject(
    storage,
    { root: '/projects', name: 'P' },
    { now: () => new Date(0) },
  );

  if (!created.ok) {
    throw new Error('project');
  }

  const made = await createSchema({ adapter: storage, project: created.value }, 'S', {
    now: () => new Date(0),
  });

  if (!made.ok) {
    throw new Error('schema');
  }

  const { project, schema } = made.value;
  const contractsPath = '/projects/p/schemas/s.contracts.json';

  const marked: DocPart[] = [];
  const markedAtWriteStart: number[] = [];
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
      marked.push(part);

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
  const editContracts = (name: string) =>
    set({
      contracts: { kind: 'ready', doc: docOf(schema.id, name) },
      hasUnsavedContracts: true,
      contractsRevision: state.contractsRevision + 1,
    });
  const persistence = createPersistence({
    store,
    saveSchema: () => Promise.resolve(),
    saveContracts: async (doc) => {
      markedAtWriteStart.push(marked.length);
      const result = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      );

      if (!result.ok) {
        throw new Error(result.error.code);
      }
    },
    isAutosaveOn: () => false,
  });

  return {
    storage,
    contractsPath,
    persistence,
    marked,
    markedAtWriteStart,
    editContracts,
    get: () => state,
    schemaId: schema.id,
  };
}

/** Every read of the clock moves it by 10 ms: each entry of `edges` fills a slice. */
function slowClock(): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += 10;

    return now;
  });
}

describe('a sliced write of the contracts and the revision of the part', () => {
  it('an edit while the page has the thread back: the first write does not mark the part, the repeated one does', async () => {
    slowClock();
    const {
      storage,
      contractsPath,
      persistence,
      marked,
      markedAtWriteStart,
      editContracts,
      schemaId,
    } = await setup();
    const diskAfterFirstWrite: string[] = [];
    let yields = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: async () => {
        yields += 1;

        if (yields === 2) {
          editContracts('v1');
        }

        // the first write is over when the second one starts: what was on disk by then is its text
        if (yields === 6) {
          diskAfterFirstWrite.push(await storage.readText(contractsPath));
        }
      },
    };

    await persistence.save();

    // two writes: the edit made during the first one is not lost, and nothing was marked between them
    expect(markedAtWriteStart).toEqual([0, 0]);
    expect(diskAfterFirstWrite).toEqual([serializeContracts(docOf(schemaId, 'v0'))]);
    expect(marked).toEqual(['contracts']);
    expect(persistence.status).toBe('saved');
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(docOf(schemaId, 'v1')));
  });

  it('no edit during the write: the part is marked saved (the guard does not fire on the normal path)', async () => {
    slowClock();
    const { storage, contractsPath, persistence, marked, schemaId } = await setup();
    let yields = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => {
        yields += 1;

        return Promise.resolve();
      },
    };

    await persistence.save();

    expect(yields).toBe(5);
    expect(marked).toEqual(['contracts']);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(docOf(schemaId, 'v0')));
  });
});
