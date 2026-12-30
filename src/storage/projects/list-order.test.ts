// The order of listProjects, and that listing writes nothing. Expectations are written by hand from the rules of the UX
// review (docs/ux-review/2026-12-12-ux-epic.md), never taken from the code.
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { clockAt } from '@/storage/testing/clock';
import { createProject, createSchema, listProjects, saveSchema } from './index';

const ROOT = '/projects';

async function snapshot(
  adapter: StorageAdapter,
  dir: string,
  out: string[] = [],
): Promise<string[]> {
  const isPresent = await adapter.exists(dir);

  if (!isPresent) {
    return out;
  }

  for (const entry of await adapter.list(dir)) {
    const path = adapter.join(dir, entry.name);

    if (entry.kind === 'dir') {
      out.push(`dir ${path}`);
      await snapshot(adapter, path, out);
    } else {
      out.push(`file ${path} ${await adapter.readText(path)}`);
    }
  }

  return out.sort();
}

describe('SSD-361: listProjects order (UX-08)', () => {
  it('A-2: a project saved later rises above one created later, even when its folder name sorts last', async () => {
    const storage = new MemoryStorage();
    // folder order alone would give [b-created, z-saved]; the date order must give the opposite
    const otherProject = unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'z-saved' },
        clockAt('2026-03-01T00:00:00.000Z'),
      ),
    );

    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'b-created' },
        clockAt('2026-03-02T00:00:00.000Z'),
      ),
    );
    let listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/b-created', '/projects/z-saved']);

    const made = unwrap(
      await createSchema(
        { adapter: storage, project: otherProject },
        'S',
        clockAt('2026-03-02T00:00:00.000Z'),
      ),
    );

    unwrap(
      await saveSchema(
        { adapter: storage, project: made.project },
        { ...made.schema, nodes: [] } as SchemaFile,
        clockAt('2026-03-03T00:00:00.000Z'),
      ),
    );
    listing = unwrap(await listProjects(storage, ROOT));
    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/z-saved', '/projects/b-created']);
  });

  it('A-3: dates are compared as instants, not as text (time-zone offsets)', async () => {
    const storage = new MemoryStorage();

    // 10:00+05:00 is 05:00Z, earlier than 06:00Z, although its text sorts higher
    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'offset' },
        clockAt('2026-01-01T00:00:00.000Z'),
      ),
    );
    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'zulu' },
        clockAt('2026-01-01T00:00:00.000Z'),
      ),
    );
    const write = async (dir: string, updatedAt: string) => {
      const path = `${ROOT}/${dir}/project.json`;
      const manifest = JSON.parse(await storage.readText(path)) as Record<string, unknown>;

      await storage.writeText(path, JSON.stringify({ ...manifest, updatedAt }));
    };

    await write('offset', '2026-01-01T10:00:00+05:00');
    await write('zulu', '2026-01-01T06:00:00Z');
    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/zulu', '/projects/offset']);
  });

  it('A-4: broken and newer-version projects are listed (not hidden), after every readable one, by folder name', async () => {
    const storage = new MemoryStorage();

    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'old' },
        clockAt('2020-01-01T00:00:00.000Z'),
      ),
    );
    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'new' },
        clockAt('2026-06-01T00:00:00.000Z'),
      ),
    );
    await storage.mkdir('/projects/a-newer');
    await storage.writeText('/projects/a-newer/project.json', '{ "formatVersion": 99 }');
    await storage.mkdir('/projects/0-broken');
    await storage.writeText('/projects/0-broken/project.json', '{ nope');
    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => [entry.dir, 'error' in entry ? 'error' : 'ok'])).toEqual([
      ['/projects/new', 'ok'],
      ['/projects/old', 'ok'],
      ['/projects/0-broken', 'error'],
      ['/projects/a-newer', 'error'],
    ]);
  });

  it('A-5: listing writes nothing: the whole tree (incl. updatedAt) is byte-equal before and after, twice', async () => {
    const storage = new MemoryStorage();

    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'one' },
        clockAt('2026-01-01T00:00:00.000Z'),
      ),
    );
    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'two' },
        clockAt('2026-01-02T00:00:00.000Z'),
      ),
    );
    await storage.mkdir('/projects/broken');
    await storage.writeText('/projects/broken/project.json', '{ nope');
    const before = await snapshot(storage, ROOT);

    // control: the snapshot sees a manifest's updatedAt, so a rewrite of it would show
    expect(before.some((line) => /"updatedAt":\s*"2026-01-02T00:00:00\.000Z"/.test(line))).toBe(
      true,
    );
    unwrap(await listProjects(storage, ROOT));
    unwrap(await listProjects(storage, ROOT));
    expect(await snapshot(storage, ROOT)).toEqual(before);
  });

  it('A-5 control: the snapshot does change when a project is written (the check is not blind)', async () => {
    const storage = new MemoryStorage();

    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'one' },
        clockAt('2026-01-01T00:00:00.000Z'),
      ),
    );
    const before = await snapshot(storage, ROOT);

    unwrap(
      await createProject(
        storage,
        { root: ROOT, name: 'two' },
        clockAt('2026-01-02T00:00:00.000Z'),
      ),
    );
    expect(await snapshot(storage, ROOT)).not.toEqual(before);
  });
});
