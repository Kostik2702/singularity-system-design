import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';

// `./contracts` is not part of the first load. The factory runs when the module is first evaluated, so the counter says
// whether anything imported it.
const evaluated = vi.hoisted(() => ({ count: 0 }));

vi.mock('./contracts', async (importOriginal) => {
  evaluated.count += 1;

  return importOriginal<typeof import('./contracts')>();
});

const ROOT = '/projects';
const at = { now: () => new Date('2026-01-01T00:00:00.000Z') };

beforeEach(() => {
  evaluated.count = 0;
});

/** `storage` that notes the name of every member taken from it. */
function watched(storage: MemoryStorage): { adapter: MemoryStorage; taken: string[] } {
  const taken: string[] = [];
  const adapter = new Proxy(storage, {
    get(target, key) {
      taken.push(String(key));
      const value: unknown = Reflect.get(target, key);

      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return { adapter, taken };
}

describe('the storage of contracts is loaded on the first call', () => {
  it('the project operations never load it, openProject included', async () => {
    const { createProject, createSchema, deleteSchema, openProject, renameSchema, saveSchema } =
      await import('@/storage/projects/index');
    const storage = new MemoryStorage();
    const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat' }, at));
    const made = unwrap(await createSchema({ adapter: storage, project: created }, 'A', at));

    await storage.writeText(
      `${created.dir}/schemas/gone.contracts.json`,
      '{"schemaId":"sch_gone"}',
    );
    unwrap(await saveSchema({ adapter: storage, project: made.project }, made.schema, at));
    unwrap(
      await renameSchema(
        { adapter: storage, project: made.project },
        { schemaId: made.schema.id, name: 'B' },
        at,
      ),
    );
    const opened = unwrap(await openProject(storage, created.dir));

    unwrap(await deleteSchema({ adapter: storage, project: opened }, made.schema.id, at));

    expect((await storage.list(`${created.dir}/schemas`)).map((entry) => entry.name)).toEqual([
      'gone.contracts.json',
    ]);
    expect(evaluated.count).toBe(0);
  });

  it('loadContracts, saveContracts and setAsideContracts load it, once', async () => {
    const { createProject, createSchema, loadContracts, saveContracts, setAsideContracts } =
      await import('@/storage/projects/index');
    const storage = new MemoryStorage();
    const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat' }, at));
    const made = unwrap(await createSchema({ adapter: storage, project: created }, 'A', at));
    const id = made.schema.id;

    expect(evaluated.count).toBe(0);

    expect(unwrap(await loadContracts({ adapter: storage, project: made.project }, id))).toEqual({
      kind: 'absent',
    });
    expect(evaluated.count).toBe(1);

    const doc = { formatVersion: 1, schemaId: id, edges: {} } as never;

    unwrap(
      await saveContracts(
        { adapter: storage, project: made.project },
        { schemaId: id, doc, base: { kind: 'absent' } },
        at,
      ),
    );
    unwrap(await setAsideContracts({ adapter: storage, project: made.project }, id, at));
    expect(evaluated.count).toBe(1);
  });
});

describe('the loaded code is called at once', () => {
  it('each of the three reaches the storage before the call returns', async () => {
    const { createProject, createSchema, loadContracts, saveContracts, setAsideContracts } =
      await import('@/storage/projects/index');
    const storage = new MemoryStorage();
    const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat' }, at));
    const made = unwrap(await createSchema({ adapter: storage, project: created }, 'A', at));
    const id = made.schema.id;
    const doc = { formatVersion: 1, schemaId: id, edges: {} } as never;

    unwrap(await loadContracts({ adapter: storage, project: made.project }, id));
    const { adapter, taken } = watched(storage);
    // No `await` between the call and the check: an `import()` of any kind would leave `taken` empty
    const reached = async <Value>(call: () => Promise<Value>): Promise<Value> => {
      taken.length = 0;
      const pending = call();

      expect(taken).not.toEqual([]);

      return pending;
    };

    unwrap(await reached(() => loadContracts({ adapter, project: made.project }, id)));
    unwrap(
      await reached(() =>
        saveContracts(
          { adapter, project: made.project },
          { schemaId: id, doc, base: { kind: 'absent' } },
          at,
        ),
      ),
    );
    unwrap(await reached(() => setAsideContracts({ adapter, project: made.project }, id, at)));
  });

  it('a failed load of the code is not remembered: the next call loads it again', async () => {
    // A fresh registry, where nothing is loaded yet and the first load of the code fails
    vi.resetModules();
    let attempts = 0;

    vi.doMock('./contracts', async () => {
      attempts += 1;

      if (attempts === 1) {
        throw new Error('chunk not loaded');
      }

      return vi.importActual<typeof import('./contracts')>('./contracts');
    });

    const { createProject, createSchema, loadContracts } = await import('@/storage/projects/index');
    const fresh = await import('@/storage/adapters/memory/memory-storage');
    const storage = new fresh.MemoryStorage();
    const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat' }, at));
    const made = unwrap(await createSchema({ adapter: storage, project: created }, 'A', at));

    await expect(
      loadContracts({ adapter: storage, project: made.project }, made.schema.id),
    ).rejects.toThrow();
    expect(
      unwrap(await loadContracts({ adapter: storage, project: made.project }, made.schema.id)),
    ).toEqual({
      kind: 'absent',
    });
    expect(attempts).toBe(2);
  });
});
