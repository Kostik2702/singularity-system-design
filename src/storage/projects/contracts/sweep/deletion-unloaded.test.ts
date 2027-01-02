import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, deleteSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';

const chunk = vi.hoisted(() => ({ isMissing: true }));

vi.mock('./deletion', async (importOriginal) => {
  if (chunk.isMissing) {
    throw new Error('The chunk did not load');
  }

  return importOriginal<typeof import('./deletion')>();
});

async function shopOfOrders() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
  const made = unwrap(await createSchema({ adapter: storage, project: created }, 'Orders'));

  storage.log.length = 0;

  return { storage, project: made.project, id: made.schema.id };
}

describe('the code of the deletion does not load', () => {
  it('deletes nothing and asks the disk nothing, and the next deletion goes through', async () => {
    const { storage, project, id } = await shopOfOrders();
    const sheet = '/p/shop/schemas/orders.json';

    const refused = await deleteSchema({ adapter: storage, project }, id);

    expect(refused).toMatchObject({
      ok: false,
      error: { code: 'io', path: '/p/shop/project.json' },
    });
    expect(storage.log).toEqual([]);
    chunk.isMissing = false;

    const again = await deleteSchema({ adapter: storage, project }, id);

    expect(unwrap(again).manifest.schemas).toEqual([]);
    expect(await storage.exists(sheet)).toBe(false);
  });
});
