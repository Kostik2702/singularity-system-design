import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { createProject, createSchema } from '@/storage/projects/projects';

const DIR = '/p/chat';
const MANIFEST = `${DIR}/project.json`;

/** Another window records two schemas, whose files are not on disk, once the first schema file is written. */
class TakenByAnother extends MemoryStorage {
  private isTaken = false;

  override async writeText(path: string, text: string) {
    await super.writeText(path, text);

    if (this.isTaken || path !== `${DIR}/schemas/orders.json`) {
      return;
    }

    this.isTaken = true;
    const manifest = JSON.parse(await this.readText(MANIFEST));
    const entry = (id: string, file: string) => ({
      id,
      file,
      name: id,
      updatedAt: manifest.updatedAt,
    });

    manifest.schemas = [
      entry('sch_a', 'schemas/orders.json'),
      entry('sch_b', 'schemas/orders-2.json'),
    ];
    await super.writeText(MANIFEST, JSON.stringify(manifest));
  }
}

describe('createSchema: another window takes the name between the two reads', () => {
  it('moves to a name that no entry of the other window holds, its file absent or not', async () => {
    const storage = new TakenByAnother();
    const project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));

    const made = unwrap(await createSchema({ adapter: storage, project }, 'Orders'));

    const mine = made.project.manifest.schemas.find((entry) => entry.id === made.schema.id);

    expect(mine?.file).toBe('schemas/orders-3.json');
    await expect(storage.exists(`${DIR}/schemas/orders-2.json`)).resolves.toBe(false);
  });
});
