import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { isTempFileName } from '@/storage/adapters/temp-file-name';
import { fake, fsModule, ipc } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { unwrap } from '@/storage/testing/results';
import { createProject, createSchema, listProjects, openProject } from './index';

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const ROOT = '/work/projects';

const LEFTOVERS = ['.project.json.k1a.tmp', '.extra.json.zz9.tmp'];
const SCHEMA_LEFTOVERS = ['.a.json.k1b.tmp', '.b.json.k2.tmp'];

/** A project with one schema, leftover temporary files in the root and in schemas/, and files that are not ours. */
async function setup(): Promise<{ storage: StorageAdapter; project: Project; schemaFile: string }> {
  fake.reset();
  const storage = createTauriStorage();
  const created = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }));
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Main'),
  );
  const dir = project.dir;
  const schemasDir = storage.join(dir, 'schemas');

  for (const name of LEFTOVERS) {
    await storage.writeText(storage.join(dir, name), 'partial');
  }

  for (const name of SCHEMA_LEFTOVERS) {
    await storage.writeText(storage.join(schemasDir, name), 'partial');
  }

  for (const folder of [dir, schemasDir]) {
    await storage.writeText(storage.join(folder, 'notes.tmp'), 'mine');
    await storage.writeText(storage.join(folder, '.DS_Store'), 'mac');
    await storage.writeText(storage.join(folder, '.gitignore'), 'x');
    await storage.writeText(storage.join(folder, '.hidden.tmp'), 'two dots only');
  }

  await storage.mkdir(storage.join(dir, 'nested'));
  await storage.writeText(storage.join(dir, 'nested', '.deep.json.k3.tmp'), 'not recursed');
  await storage.mkdir(storage.join(schemasDir, '.dirnamed.k4.tmp'));
  const entry = project.manifest.schemas.find((listedEntry) => listedEntry.id === schema.id);

  return { storage, project, schemaFile: entry?.file ?? '' };
}

/** The paths the adapter asked the `remove_entry` command to remove, sorted. */
function removedPaths(): string[] {
  return ipc.invoke.mock.calls
    .filter(([command]) => command === 'remove_entry')
    .map(([, args]) => (args as { path: string }).path)
    .sort();
}

const FOREIGN_ROOT = [
  '.DS_Store',
  '.gitignore',
  '.hidden.tmp',
  'nested',
  'notes.tmp',
  'project.json',
  'schemas',
];
const FOREIGN_SCHEMAS = ['.DS_Store', '.dirnamed.k4.tmp', '.gitignore', '.hidden.tmp', 'notes.tmp'];

describe('isTempFileName', () => {
  it('accepts the names the write command makes and nothing else', () => {
    expect(isTempFileName('.project.json.k1a.tmp')).toBe(true);
    expect(isTempFileName('.a.txt.x1.tmp')).toBe(true);
    // As the Rust command names it: pid, nanoseconds and counter in hex, apart by `g`.
    expect(isTempFileName('.a.txt.14ebbg18eef51dbdacf8c8g4.tmp')).toBe(true);

    for (const name of [
      'notes.tmp',
      '.hidden.tmp',
      '.DS_Store',
      '.gitignore',
      'a.json',
      '.a.json.K1.tmp',
      '.a.json..tmp',
      '.a.json.k1.tmp.bak',
    ]) {
      expect(isTempFileName(name), name).toBe(false);
    }
  });
});

describe('openProject with the Tauri adapter: leftover temporary files', () => {
  beforeEach(() => fake.reset());

  it('removes our leftovers from the project folder and schemas/, keeps everything else, returns the same project', async () => {
    const { storage, project, schemaFile } = await setup();

    expect(fake.names(project.dir)).toEqual([...FOREIGN_ROOT, ...LEFTOVERS].sort());
    ipc.invoke.mockClear();

    const opened = unwrap(await openProject(storage, project.dir));

    expect(opened).toEqual(project);
    // Exactly our leftovers go through the command; the plugin's remove is not used.
    expect(removedPaths()).toEqual(
      [
        ...LEFTOVERS.map((leftover) => `${project.dir}/${leftover}`),
        ...SCHEMA_LEFTOVERS.map((schemaLeftover) => `${project.dir}/schemas/${schemaLeftover}`),
      ].sort(),
    );
    expect(fsModule.remove).not.toHaveBeenCalled();
    expect(fake.names(project.dir)).toEqual(FOREIGN_ROOT);
    const schemaName = schemaFile.split('/').pop() ?? '';

    expect(fake.names(storage.join(project.dir, 'schemas'))).toEqual(
      [...FOREIGN_SCHEMAS, schemaName].sort(),
    );
    expect(fake.names(storage.join(project.dir, 'nested'))).toEqual(['.deep.json.k3.tmp']);
    expect(await storage.readText(storage.join(project.dir, schemaFile))).toContain('"Main"');
  });

  it('a project without schemas/ opens as before', async () => {
    const { storage, project } = await setup();

    await storage.remove(storage.join(project.dir, 'schemas'));

    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
    expect(fake.names(project.dir)).toEqual(FOREIGN_ROOT.filter((name) => name !== 'schemas'));
  });

  it('a failed removal does not fail openProject or change its result; the other leftovers still go', async () => {
    const { storage, project } = await setup();

    fake.failOn('remove_entry', (path) => path.endsWith('/.project.json.k1a.tmp'));
    ipc.invoke.mockClear();

    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
    // The refused removal was attempted through the command, and the others were still asked for.
    expect(removedPaths()).toContain(`${project.dir}/.project.json.k1a.tmp`);
    expect(removedPaths()).toHaveLength(LEFTOVERS.length + SCHEMA_LEFTOVERS.length);
    expect(fake.names(project.dir)).toContain('.project.json.k1a.tmp');
    expect(fake.names(project.dir)).not.toContain('.extra.json.zz9.tmp');
    expect(fake.names(storage.join(project.dir, 'schemas'))).not.toContain('.a.json.k1b.tmp');
  });

  it('a failed listing does not fail openProject or change its result', async () => {
    const { storage, project } = await setup();

    fake.failOn('readDir', (path) => path.endsWith('/schemas'));

    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
    expect(fake.names(project.dir)).toEqual(FOREIGN_ROOT);
    expect(fake.names(storage.join(project.dir, 'schemas'))).toContain('.a.json.k1b.tmp');
  });

  it('a project that cannot be read is not cleaned', async () => {
    const { storage, project } = await setup();

    await storage.writeText(storage.join(project.dir, 'project.json'), '{ not json');

    const opened = await openProject(storage, project.dir);

    expect(opened.ok).toBe(false);
    expect(fake.names(project.dir)).toContain('.project.json.k1a.tmp');
  });

  it('listProjects removes nothing', async () => {
    const { storage, project } = await setup();
    const before = [fake.names(project.dir), fake.names(storage.join(project.dir, 'schemas'))];

    ipc.invoke.mockClear();

    const listed = unwrap(await listProjects(storage, ROOT));

    expect(listed).toHaveLength(1);
    expect(removedPaths()).toEqual([]);
    expect(fsModule.remove).not.toHaveBeenCalled();
    expect([fake.names(project.dir), fake.names(storage.join(project.dir, 'schemas'))]).toEqual(
      before,
    );
  });
});

describe('createSchema with the Tauri adapter: the project folder is gone', () => {
  beforeEach(() => fake.reset());

  it('returns not_found after the folder was deleted, and creates nothing', async () => {
    const storage = createTauriStorage();
    const project = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }));

    await storage.remove(project.dir);
    expect(removedPaths()).toContain(project.dir);
    fsModule.mkdir.mockClear();
    ipc.invoke.mockClear();

    const result = await createSchema({ adapter: storage, project }, 'Second');

    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: `${project.dir}/project.json` },
    });
    expect(await storage.exists(project.dir)).toBe(false);
    expect(fake.names(ROOT)).toEqual([]);
    expect(fsModule.mkdir).not.toHaveBeenCalled();
    // Every write goes through the write command and every removal through remove_entry; none was attempted.
    expect(ipc.invoke).not.toHaveBeenCalled();
  });

  it('returns not_found after the folder was renamed, and leaves the renamed folder as it was', async () => {
    const storage = createTauriStorage();
    const project = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }));

    await fsModule.rename(project.dir, `${project.dir}-old`);
    const renamed = [fake.names(`${project.dir}-old`), fake.names(`${project.dir}-old/schemas`)];

    const result = await createSchema({ adapter: storage, project }, 'Second');

    expect(result.ok ? 'ok' : result.error.code).toBe('not_found');
    expect(await storage.exists(project.dir)).toBe(false);
    expect(fake.names(ROOT)).toEqual([`${project.dir.split('/').pop()}-old`]);
    expect([fake.names(`${project.dir}-old`), fake.names(`${project.dir}-old/schemas`)]).toEqual(
      renamed,
    );
  });

  it('works as before in a live project', async () => {
    const storage = createTauriStorage();
    const project = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }));

    const { project: next, schema } = unwrap(
      await createSchema({ adapter: storage, project }, 'Second'),
    );

    expect(next.manifest.schemas.map((listedEntry) => listedEntry.id)).toEqual([schema.id]);
    expect(fake.names(`${project.dir}/schemas`)).toEqual(['second.json']);
  });

  it('works when project.json exists but schemas/ does not', async () => {
    const storage = createTauriStorage();
    const project = unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }));

    await storage.remove(`${project.dir}/schemas`);

    const { schema } = unwrap(await createSchema({ adapter: storage, project }, 'Second'));

    expect(schema.name).toBe('Second');
    expect(fake.names(`${project.dir}/schemas`)).toEqual(['second.json']);
  });
});
