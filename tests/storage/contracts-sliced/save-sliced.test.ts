import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts } from '@/storage/projects/contracts/contracts';
import { createProject, createSchema } from '@/storage/projects/projects';
import { FIRST_DAY, clockAt, mockSlowClock } from '@/storage/testing/clock';
import { readBase } from '@/storage/testing/contracts-base';

// A failed yield of the sliced serializer is a failed write, never a partial file.

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(
    await createProject(storage, { root: '/projects', name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', clockAt(FIRST_DAY)),
  );

  return {
    storage,
    project,
    schema,
    contractsPath: '/projects/chat-app/schemas/orders.contracts.json',
  };
}

function docOf(schemaId: string, tag: string, count: number): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `e_${i}`,
        [{ id: `c_${i}`, form: 'http', path: `/${tag}/${i}` }],
      ]),
    ),
  };
}

describe('saveContracts in slices', () => {
  it('the yield fails after two slices: io error, no writeText at all, the previous file stays', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: first, base: { kind: 'absent' } },
        clockAt(FIRST_DAY),
      ),
    );
    const before = await storage.readText(contractsPath);
    const base = await readBase(storage, saved.project, schema.id);

    expect(before).toBe(serializeContracts(first));
    const writesBefore = storage.log.filter((call) => call.op === 'writeText').length;

    mockSlowClock();
    let count = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => (++count === 3 ? Promise.reject(new Error('page gone')) : Promise.resolve()),
    };
    const result = await saveContracts(
      { adapter: storage, project: saved.project },
      { schemaId: schema.id, doc: docOf(schema.id, 'v1', 6), base },
    );

    expect(count).toBe(3);
    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: contractsPath } });
    expect(storage.log.filter((call) => call.op === 'writeText').length).toBe(writesBefore);
    expect(await storage.readText(contractsPath)).toBe(before);
  });

  it('control for the failing yield: the same call with a working yield writes the new text', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: first, base: { kind: 'absent' } },
        clockAt(FIRST_DAY),
      ),
    );
    const base = await readBase(storage, saved.project, schema.id);

    mockSlowClock();
    let count = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => {
        count++;

        return Promise.resolve();
      },
    };

    const next = docOf(schema.id, 'v1', 6);

    unwrap(
      await saveContracts(
        { adapter: storage, project: saved.project },
        { schemaId: schema.id, doc: next, base },
      ),
    );
    expect(count).toBe(6);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(next));
  });

  it('without scheduler.yield (WebKit of Tauri): a zero timeout lets a page task run before the write', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    mockSlowClock();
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
        doc: docOf(schema.id, 'v', 3),
        base: {
          kind: 'absent',
        },
      },
    );

    order.push('sync after call');
    setTimeout(() => order.push('page task'), 0);
    unwrap(await saving);
    expect(order).toEqual(['sync after call', 'page task', 'write']);
  });
});
