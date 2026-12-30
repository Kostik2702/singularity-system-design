import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, clockAt, mockSlowClock } from '@/storage/testing/clock';
import { createProject, createSchema } from '@/storage/projects/projects';
import { saveContracts } from './contracts';

// `saveContracts` writes in slices: the page gets control back between the entries of `edges`, and the file is the same
// bytes.

const ROOT = '/projects';

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', clockAt(FIRST_DAY)),
  );

  storage.log.length = 0;

  return {
    storage,
    project,
    schema,
    contractsPath: '/projects/chat-app/schemas/orders.contracts.json',
  };
}

function docOf(schemaId: string, edgeCount: number): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: Object.fromEntries(
      Array.from({ length: edgeCount }, (_, i) => [
        `e_${i + 1}`,
        [{ id: `c_${i + 1}`, form: 'http', method: 'GET', path: `/a/${i + 1}` }],
      ]),
    ),
  };
}

describe('saveContracts in slices', () => {
  it('gives the thread back between the entries of edges before the file is written', async () => {
    mockSlowClock();
    const { storage, project, schema, contractsPath } = await setup();
    const yielded = vi.fn(() => Promise.resolve());

    (globalThis as { scheduler?: unknown }).scheduler = { yield: yielded };
    const doc = docOf(schema.id, 5);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(FIRST_DAY),
      ),
    );

    expect(yielded).toHaveBeenCalledTimes(5);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(doc));
  });

  it('a task of the page runs before the write: the write waits for the slices, not the other way round', async () => {
    mockSlowClock();
    const { storage, project, schema, contractsPath } = await setup();
    const order: string[] = [];
    const write = storage.writeText.bind(storage);

    vi.spyOn(storage, 'writeText').mockImplementation((path, text) => {
      if (path === contractsPath) {
        order.push('write');
      }

      return write(path, text);
    });

    const saving = saveContracts(
      { adapter: storage, project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id, 3),
        base: {
          kind: 'ours',
        },
      },
    );

    setTimeout(() => order.push('page task'), 0);
    unwrap(await saving);

    expect(order).toEqual(['page task', 'write']);
  });

  it('writes are still one after the other under the queue of the project', async () => {
    mockSlowClock();
    const { storage, project, schema, contractsPath } = await setup();
    const first = docOf(schema.id, 6);
    const second = docOf(schema.id, 2);

    const saves = [
      saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: first, base: { kind: 'ours' } },
      ),
      saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: second, base: { kind: 'ours' } },
      ),
    ];

    for (const result of await Promise.all(saves)) {
      unwrap(result);
    }

    const writes = storage.log.filter(
      (call) => call.op === 'writeText' && call.path === contractsPath,
    );

    expect(writes).toHaveLength(2);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(second));
  });

  it('a document that cannot be serialized is an io error and nothing is written', async () => {
    mockSlowClock();
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id, 3);

    Object.defineProperty(doc.edges['e_2']![0], 'path', {
      enumerable: true,
      get: () => {
        throw new Error('broken getter');
      },
    });

    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc, base: { kind: 'ours' } },
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: contractsPath } });
    expect(storage.log.filter((call) => call.op === 'writeText')).toEqual([]);
  });
});
