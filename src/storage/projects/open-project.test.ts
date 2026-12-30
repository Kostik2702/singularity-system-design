import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, clockAt } from '@/storage/testing/clock';
import { createSchema, openProject, renameSchema } from './index';
import { setup } from './testing/project-room';

describe('openProject', () => {
  it('reports not_found for a missing folder', async () => {
    const result = await openProject(new MemoryStorage(), '/projects/none');

    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: '/projects/none/project.json' },
    });
  });

  it('reports corrupt with the format errors for broken JSON', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": ');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'corrupt',
        path: '/projects/p/project.json',
        formatErrors: [{ code: 'invalid_json' }],
      },
    });
  });

  it('reports corrupt for a file that is JSON but not a project', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": 1, "name": 5 }');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'corrupt',
        formatErrors: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_shape', path: 'name' }),
        ]),
      },
    });
  });

  it('reports newer_version for a file from a newer build', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": 2 }');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'newer_version', formatErrors: [{ code: 'newer_version' }] },
    });
  });

  it('reports io when project.json is a folder', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p/project.json');
    const result = await openProject(storage, '/projects/p');

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/p/project.json', storageCode: 'io' },
    });
  });
});

/**
 * A disk whose text write goes through a temporary file next to the target, as the desktop command does: the write
 * fails when its temporary file is gone by the time of the rename. `park` stops the next write in between.
 */
class TempFileStorage extends MemoryStorage {
  private parked: Promise<void> | null = null;

  park(): () => void {
    let release = () => {};

    this.parked = new Promise<void>((resolve) => {
      release = resolve;
    });

    return release;
  }

  override async writeText(path: string, text: string): Promise<void> {
    const cut = path.lastIndexOf('/') + 1;
    const temp = `${path.slice(0, cut)}.${path.slice(cut)}.k1a.tmp`;

    await super.writeText(temp, text);
    const parked = this.parked;

    this.parked = null;
    await parked;
    await super.remove(temp);
    await super.writeText(path, text);
  }
}

describe('the cleanup at open and a write of the project started after the open', () => {
  it.each([
    ['the read of project.json', 'readText', '/projects/chat-app/project.json'],
    ['the listing of the project folder', 'list', '/projects/chat-app'],
  ] as const)(
    'an open parked on %s removes no temporary file of that write',
    async (_at, op, held) => {
      const disk = new TempFileStorage();
      const storage = new ScriptedStorage(disk);
      const { project } = await setup(storage);
      const created = unwrap(
        await createSchema({ adapter: storage, project }, 'X', clockAt(SECOND_DAY)),
      );

      const parked = storage.hold(op, (path) => path === held);
      const opening = openProject(storage, project.dir);

      await parked.reached;
      const finishWrite = disk.park();
      const renaming = renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: created.schema.id, name: 'Y' },
        clockAt(THIRD_DAY),
      );

      await new Promise((resolve) => setTimeout(resolve, 0));
      parked.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      finishWrite();

      await expect(renaming).resolves.toMatchObject({ ok: true });
      await expect(opening).resolves.toMatchObject({ ok: true });
      expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      const reopened = unwrap(await openProject(storage, project.dir));

      expect(reopened.manifest.schemas.map((entry) => entry.name)).toEqual(['Y']);
    },
  );
});
