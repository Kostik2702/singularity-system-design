import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { createProject, createSchema, listProjects, saveSchema } from './index';
import { ROOT } from './testing/project-room';

describe('listProjects', () => {
  it('returns [] for an empty root', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir(ROOT);
    expect(unwrap(await listProjects(storage, ROOT))).toEqual([]);
  });

  it('lists projects newest first by updatedAt; broken entries go last by folder name; strangers are skipped', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(SECOND_DAY)),
    );
    const otherProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'c' }, clockAt(FOURTH_DAY)),
    );
    const nextProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'd' }, clockAt(THIRD_DAY)),
    );

    await storage.mkdir('/projects/b');
    await storage.writeText('/projects/b/project.json', 'not json at all');
    await storage.mkdir('/projects/0-newer');
    await storage.writeText('/projects/0-newer/project.json', '{ "formatVersion": 2 }');
    await storage.writeText('/projects/notes.txt', 'a stranger file');
    await storage.writeText('/projects/project.json', '{}');
    await storage.mkdir('/projects/empty-folder');
    await storage.mkdir('/projects/folder-with-stuff');
    await storage.writeText('/projects/folder-with-stuff/readme.md', 'hi');

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toEqual([
      { dir: '/projects/c', manifest: otherProject.manifest },
      { dir: '/projects/d', manifest: nextProject.manifest },
      { dir: '/projects/a', manifest: project.manifest },
      {
        dir: '/projects/0-newer',
        error: expect.objectContaining({ code: 'newer_version' }),
      },
      {
        dir: '/projects/b',
        error: {
          code: 'corrupt',
          path: '/projects/b/project.json',
          formatErrors: [{ code: 'invalid_json', line: 1, message: expect.any(String) }],
        },
      },
    ]);
  });

  it('puts projects with the same updatedAt in folder-name order', async () => {
    const storage = new MemoryStorage();

    for (const name of ['c', 'a', 'b']) {
      await createProject(storage, { root: ROOT, name }, clockAt(SECOND_DAY));
    }

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual([
      '/projects/a',
      '/projects/b',
      '/projects/c',
    ]);
  });

  it('puts a project saved later above one created earlier, whatever the folder names', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(FIRST_DAY)),
    );

    unwrap(await createProject(storage, { root: ROOT, name: 'b' }, clockAt(SECOND_DAY)));
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited = { ...created.schema, nodes: [] } as SchemaFile;

    unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/a', '/projects/b']);
    expect((listing[0] as Project).manifest.updatedAt).toBe(THIRD_DAY);
  });

  it('lists the project with an unparsable updatedAt after the dated ones, before the broken ones', async () => {
    const storage = new MemoryStorage();

    unwrap(await createProject(storage, { root: ROOT, name: 'dated' }, clockAt(FIRST_DAY)));
    const odd = unwrap(
      await createProject(storage, { root: ROOT, name: 'odd' }, clockAt(FIRST_DAY)),
    );

    await storage.writeText(
      '/projects/odd/project.json',
      JSON.stringify({ ...odd.manifest, updatedAt: 'yesterday-ish' }),
    );
    await storage.mkdir('/projects/aaa-broken');
    await storage.writeText('/projects/aaa-broken/project.json', 'nope');

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual([
      '/projects/dated',
      '/projects/odd',
      '/projects/aaa-broken',
    ]);
  });

  it('reports an unreadable manifest as an entry, not as a failure of the whole list', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p/project.json');
    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toEqual([
      {
        dir: '/projects/p',
        error: { code: 'io', path: '/projects/p/project.json', storageCode: 'io' },
      },
    ]);
  });

  it('returns [] when the root does not exist (first run)', async () => {
    expect(await listProjects(new MemoryStorage(), ROOT)).toEqual({ ok: true, value: [] });
  });

  it('fails with io when listing the root is refused', async () => {
    const storage = createScriptedStorage();

    storage.failOn('list', { times: Infinity });
    expect(await listProjects(storage, ROOT)).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'io' },
    });
  });

  it('does not throw when exists fails for one project: that entry has an error, the rest are listed', async () => {
    const storage = createScriptedStorage();

    storage.failOn('exists', {
      match: (path) => path === '/projects/b/project.json',
      times: Infinity,
    });
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(FIRST_DAY)),
    );

    unwrap(await createProject(storage, { root: ROOT, name: 'b' }, clockAt(FIRST_DAY)));
    const otherProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'c' }, clockAt(SECOND_DAY)),
    );

    const result = await listProjects(storage, ROOT);

    expect(unwrap(result)).toEqual([
      { dir: '/projects/c', manifest: otherProject.manifest },
      { dir: '/projects/a', manifest: project.manifest },
      {
        dir: '/projects/b',
        error: { code: 'io', path: '/projects/b/project.json', storageCode: 'io' },
      },
    ]);
  });

  it('fails with io when the root is a file', async () => {
    const storage = new MemoryStorage();

    await storage.writeText(ROOT, 'file');
    const result = await listProjects(storage, ROOT);

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'not_a_directory' },
    });
  });
});
