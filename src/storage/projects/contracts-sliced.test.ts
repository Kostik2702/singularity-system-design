import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts } from './contracts';
import { createProject, createSchema } from './projects';

// saveContracts writes the file in slices (CT-15): the page gets control back between the entries of `edges`
// while the text is built, and the file is the same bytes as before.

const ROOT = '/projects';
const T0 = '2026-01-01T00:00:00.000Z';

function at(iso: string): { now: () => Date } {
  return { now: () => new Date(iso) };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, at(T0)));
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', at(T0)),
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

/** Every read of the clock moves it by 10 ms: each entry of `edges` fills a slice. */
function slowClock(): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += 10;

    return now;
  });
}

describe('saveContracts in slices', () => {
  it('gives the thread back between the entries of edges before the file is written', async () => {
    slowClock();
    const { storage, project, schema, contractsPath } = await setup();
    const yielded = vi.fn(() => Promise.resolve());

    (globalThis as { scheduler?: unknown }).scheduler = { yield: yielded };
    const doc = docOf(schema.id, 5);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        at(T0),
      ),
    );

    expect(yielded).toHaveBeenCalledTimes(5);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(doc));
  });

  it('a task of the page runs before the write: the write waits for the slices, not the other way round', async () => {
    slowClock();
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
    slowClock();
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
    slowClock();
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
