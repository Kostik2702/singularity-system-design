// SSD-517 tester (T517-S), moved by SSD-473 (CT-T3) per the lead's note SSD-517 F2.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts } from '@/storage/projects/contracts';
import { createProject, createSchema } from '@/storage/projects/projects';

// SSD-517: saveContracts over the sliced serializer — a failed yield is a failed write, never a partial file.

function at(iso: string): { now: () => Date } {
  return { now: () => new Date(iso) };
}

const T0 = '2026-01-01T00:00:00.000Z';

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(
    await createProject(storage, { root: '/projects', name: 'Chat App' }, at(T0)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', at(T0)),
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

function everyEntryFillsASlice(): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += 10;

    return now;
  });
}

describe('T517-S saveContracts in slices', () => {
  it('T517-S1 the yield fails after two slices: io error, no writeText at all, the previous file stays', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: first, base: { kind: 'absent' } },
        at(T0),
      ),
    );
    const before = await storage.readText(contractsPath);

    expect(before).toBe(serializeContracts(first));
    const writesBefore = storage.log.filter((call) => call.op === 'writeText').length;

    everyEntryFillsASlice();
    let count = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => (++count === 3 ? Promise.reject(new Error('page gone')) : Promise.resolve()),
    };
    const result = await saveContracts(
      { adapter: storage, project: saved.project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id, 'v1', 6),
        base: {
          kind: 'ours',
        },
      },
    );

    expect(count).toBe(3);
    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: contractsPath } });
    expect(storage.log.filter((call) => call.op === 'writeText').length).toBe(writesBefore);
    expect(await storage.readText(contractsPath)).toBe(before);
  });

  it('T517-S2 control for S1: the same call with a working yield writes the new text', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: first, base: { kind: 'absent' } },
        at(T0),
      ),
    );

    everyEntryFillsASlice();
    let count = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => (count++, Promise.resolve()),
    };
    const next = docOf(schema.id, 'v1', 6);

    unwrap(
      await saveContracts(
        { adapter: storage, project: saved.project },
        { schemaId: schema.id, doc: next, base: { kind: 'ours' } },
      ),
    );
    expect(count).toBe(6);
    expect(await storage.readText(contractsPath)).toBe(serializeContracts(next));
  });

  it('T517-S3 without scheduler.yield (WebKit of Tauri): a zero timeout lets a page task run before the write', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    everyEntryFillsASlice();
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
