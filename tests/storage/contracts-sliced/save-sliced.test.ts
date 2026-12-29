// SSD-517 tester (T517-S), moved by SSD-473 (CT-T3) per the lead's note SSD-517 F2.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../src/storage/serialization';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { saveContracts } from '../../../src/storage/projects/contracts';
import { createProject, createSchema } from '../../../src/storage/projects/projects';

// SSD-517: saveContracts over the sliced serializer — a failed yield is a failed write, never a partial file.

const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });
const T0 = '2026-01-01T00:00:00.000Z';

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { scheduler?: unknown }).scheduler;
});

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, '/projects', 'Chat App', at(T0)));
  const { project, schema } = unwrap(await createSchema(storage, created, 'Orders', at(T0)));

  return { storage, project, schema, cPath: '/projects/chat-app/schemas/orders.contracts.json' };
}

const docOf = (schemaId: string, tag: string, n: number): ContractsFile => ({
  formatVersion: 1,
  schemaId,
  edges: Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `e_${i}`,
      [{ id: `c_${i}`, form: 'http', path: `/${tag}/${i}` }],
    ]),
  ),
});

const everyEntryFillsASlice = (): void => {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
};

describe('T517-S saveContracts in slices', () => {
  it('T517-S1 the yield fails after two slices: io error, no writeText at all, the previous file stays', async () => {
    const { storage, project, schema, cPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(storage, project, schema.id, first, { kind: 'absent' }, at(T0)),
    );
    const before = await storage.readText(cPath);

    expect(before).toBe(serializeContracts(first));
    const writesBefore = storage.log.filter((c) => c.op === 'writeText').length;

    everyEntryFillsASlice();
    let n = 0;

    (globalThis as { scheduler?: unknown }).scheduler = {
      yield: () => (++n === 3 ? Promise.reject(new Error('page gone')) : Promise.resolve()),
    };
    const result = await saveContracts(
      storage,
      saved.project,
      schema.id,
      docOf(schema.id, 'v1', 6),
      {
        kind: 'ours',
      },
    );

    expect(n).toBe(3);
    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: cPath } });
    expect(storage.log.filter((c) => c.op === 'writeText').length).toBe(writesBefore);
    expect(await storage.readText(cPath)).toBe(before);
  });

  it('T517-S2 control for S1: the same call with a working yield writes the new text', async () => {
    const { storage, project, schema, cPath } = await setup();
    const first = docOf(schema.id, 'v0', 4);
    const saved = unwrap(
      await saveContracts(storage, project, schema.id, first, { kind: 'absent' }, at(T0)),
    );

    everyEntryFillsASlice();
    let n = 0;

    (globalThis as { scheduler?: unknown }).scheduler = { yield: () => (n++, Promise.resolve()) };
    const next = docOf(schema.id, 'v1', 6);

    unwrap(await saveContracts(storage, saved.project, schema.id, next, { kind: 'ours' }));
    expect(n).toBe(6);
    expect(await storage.readText(cPath)).toBe(serializeContracts(next));
  });

  it('T517-S3 without scheduler.yield (WebKit of Tauri): a zero timeout lets a page task run before the write', async () => {
    const { storage, project, schema, cPath } = await setup();

    everyEntryFillsASlice();
    const order: string[] = [];
    const write = storage.writeText.bind(storage);

    vi.spyOn(storage, 'writeText').mockImplementation((path, text) => {
      if (path === cPath) {
        order.push('write');
      }

      return write(path, text);
    });
    const saving = saveContracts(storage, project, schema.id, docOf(schema.id, 'v', 3), {
      kind: 'absent',
    });

    order.push('sync after call');
    setTimeout(() => order.push('page task'), 0);
    unwrap(await saving);
    expect(order).toEqual(['sync after call', 'page task', 'write']);
  });
});
