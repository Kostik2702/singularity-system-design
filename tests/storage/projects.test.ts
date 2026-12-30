// @vitest-environment node
// Project scenarios on memory and on a temp folder of the disk; files are read past the product with JSON.parse.
// See docs/code/storage.md, "Operations on a project".
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectListing } from '@/common/types/storage/projects/project';
import {
  createProject,
  createSchema,
  deleteSchema,
  listProjects,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY } from '@/storage/testing/clock';
import { BACKENDS, CLOCK_1, CLOCK_2, ISO_2, json, leftoverTempDirs, type Backend } from './support';

const opened: Backend[] = [];

async function fresh(create: () => Promise<Backend>): Promise<{ backend: Backend; root: string }> {
  const backend = await create();

  opened.push(backend);

  return { backend, root: backend.adapter.join(backend.root, 'projects') };
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

function errorOf(result: { ok: boolean; error?: unknown }): {
  code: string;
  path: string;
  schemaId?: string;
  storageCode?: string;
  formatErrors?: unknown[];
} {
  if (result.ok) {
    throw new Error('expected a failure, got ok');
  }

  return result.error as never;
}

function manifestEntries(listing: ProjectListing[]): { dir: string; name: string }[] {
  return listing.flatMap((project) =>
    'manifest' in project ? [{ dir: project.dir, name: project.manifest.name }] : [],
  );
}

async function createTwoSchemas(adapter: StorageAdapter, project: Project) {
  const first = unwrap(await createSchema({ adapter, project }, 'Old name', CLOCK_1));
  const second = unwrap(await createSchema({ adapter, project: first.project }, 'Other', CLOCK_1));
  const before = second.project;

  return { first, before, entryBefore: before.manifest.schemas[0] };
}

async function schemaFileNames(adapter: StorageAdapter, dir: string) {
  return (await adapter.list(adapter.join(dir, 'schemas'))).map((entry) => entry.name);
}

describe.each(BACKENDS)('projects, $name', ({ create }) => {
  describe('create, list, open', () => {
    it('createProject in a missing root creates the root, the project folder, project.json and schemas/', async () => {
      const { backend, root } = await fresh(create);

      expect(await backend.adapter.exists(root)).toBe(false);
      const project = unwrap(
        await createProject(backend.adapter, { root, name: 'Chat App' }, CLOCK_1),
      );

      expect(project.dir).toBe(backend.adapter.join(root, 'chat-app'));
      const onDisk = json(await backend.readRaw(backend.adapter.join(project.dir, 'project.json')));

      expect(onDisk).toEqual({
        id: expect.any(String),
        formatVersion: 1,
        name: 'Chat App',
        createdAt: SECOND_DAY,
        updatedAt: SECOND_DAY,
        schemas: [],
      });
      expect((onDisk['id'] as string).length).toBeGreaterThan(0);
      expect(await backend.adapter.list(project.dir)).toEqual([
        { name: 'project.json', kind: 'file' },
        { name: 'schemas', kind: 'dir' },
      ]);
      expect(await backend.adapter.list(backend.adapter.join(project.dir, 'schemas'))).toEqual([]);
    });

    it('a project appears in the list and opens with the same manifest', async () => {
      const { backend, root } = await fresh(create);
      const created = unwrap(
        await createProject(backend.adapter, { root, name: 'Chat App' }, CLOCK_1),
      );
      const listing = unwrap(await listProjects(backend.adapter, root));

      expect(listing).toHaveLength(1);
      expect(manifestEntries(listing)).toEqual([{ dir: created.dir, name: 'Chat App' }]);

      const reopened = unwrap(await openProject(backend.adapter, created.dir));

      expect(reopened.dir).toBe(created.dir);
      expect(reopened.manifest.name).toBe('Chat App');
      expect(reopened.manifest.id).toBe(created.manifest.id);
      expect(reopened.manifest.schemas).toEqual([]);
      expect(reopened.manifest.createdAt).toBe(SECOND_DAY);
    });

    it('the title is trimmed at the ends; the manifest keeps the inside as typed', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(
        await createProject(backend.adapter, { root, name: '   Мой чат  ' }, CLOCK_1),
      );

      expect(project.manifest.name).toBe('Мой чат');
      const onDisk = json(await backend.readRaw(backend.adapter.join(project.dir, 'project.json')));

      expect(onDisk['name']).toBe('Мой чат');
      // The project folder is a safe name: Latin letters, digits and hyphens only.
      expect(project.dir.slice(root.length + 1)).toMatch(/^[a-z0-9-]+$/);
    });

    it('two projects with one name get different folders and ids, both open', async () => {
      const { backend, root } = await fresh(create);
      const first = unwrap(
        await createProject(backend.adapter, { root, name: 'Chat App' }, CLOCK_1),
      );
      const second = unwrap(
        await createProject(backend.adapter, { root, name: 'Chat App' }, CLOCK_1),
      );
      const third = unwrap(
        await createProject(backend.adapter, { root, name: 'chat app' }, CLOCK_1),
      );
      const dirs = [first.dir, second.dir, third.dir];

      expect(new Set(dirs).size).toBe(3);
      expect(new Set([first.manifest.id, second.manifest.id, third.manifest.id]).size).toBe(3);
      expect(first.dir).toBe(backend.adapter.join(root, 'chat-app'));

      const listing = unwrap(await listProjects(backend.adapter, root));

      expect(listing.map((project) => project.dir).sort()).toEqual([...dirs].sort());

      for (const dir of dirs) {
        expect(unwrap(await openProject(backend.adapter, dir)).manifest.schemas).toEqual([]);
      }

      // The first project is not overwritten by the second creation
      expect(
        json(await backend.readRaw(backend.adapter.join(first.dir, 'project.json')))['id'],
      ).toBe(first.manifest.id);
    });

    it('Cyrillic titles and titles with dangerous characters do not escape the root', async () => {
      const { backend, root } = await fresh(create);

      for (const name of ['../escape', 'a/b\\c', '???', 'Чат-приложение']) {
        const project = unwrap(await createProject(backend.adapter, { root, name }, CLOCK_1));

        expect(project.dir.startsWith(`${root}/`)).toBe(true);
        expect(project.dir.slice(root.length + 1)).not.toMatch(/[/\\.]/);
        expect(project.manifest.name).toBe(name);
      }

      const names = (await backend.adapter.list(root)).map((entry) => entry.name);

      expect(names).toHaveLength(4);
      expect(await backend.adapter.exists(backend.adapter.join(backend.root, 'escape'))).toBe(
        false,
      );
      expect(await backend.adapter.exists(backend.adapter.join(backend.root, '..', 'escape'))).toBe(
        false,
      );
    });

    it('an empty title: invalid_name, nothing is created in the root', async () => {
      const { backend, root } = await fresh(create);

      await backend.adapter.mkdir(root);

      for (const name of ['', '   ', '\t\n']) {
        const result = await createProject(backend.adapter, { root, name }, CLOCK_1);

        expect(errorOf(result).code).toBe('invalid_name');
      }

      expect(await backend.adapter.list(root)).toEqual([]);
    });

    it('createProject when the root is a file: an error, not ok', async () => {
      const { backend, root } = await fresh(create);

      await backend.adapter.writeText(root, 'i am a file');
      const result = await createProject(backend.adapter, { root, name: 'X' }, CLOCK_1);

      expect(result.ok).toBe(false);
      expect(await backend.readRaw(root)).toBe('i am a file');
    });

    it('listProjects: a missing root (first run) gives an empty list, the root is not created', async () => {
      const { backend, root } = await fresh(create);

      expect(unwrap(await listProjects(backend.adapter, root))).toEqual([]);
      expect(await backend.adapter.exists(root)).toBe(false);
    });

    it('listProjects: the root is a file, an error, not an empty list', async () => {
      const { backend, root } = await fresh(create);

      await backend.adapter.writeText(root, 'file');
      const result = await listProjects(backend.adapter, root);

      expect(result.ok).toBe(false);
      expect(errorOf(result).path).toBe(root);
    });

    it('openProject: no folder gives not_found with the path; a folder without project.json gives not_found', async () => {
      const { backend, root } = await fresh(create);
      const missing = backend.adapter.join(root, 'nothing');
      const openOfMissing = await openProject(backend.adapter, missing);

      expect(errorOf(openOfMissing).code).toBe('not_found');
      expect(errorOf(openOfMissing).path).toBe(backend.adapter.join(missing, 'project.json'));
      await backend.adapter.mkdir(missing);
      expect(errorOf(await openProject(backend.adapter, missing)).code).toBe('not_found');
    });
  });

  describe('stray files and folders in the projects root', () => {
    it('do not break the list: it holds exactly the real projects, with no errors for foreign items', async () => {
      const { backend, root } = await fresh(create);
      const real = unwrap(await createProject(backend.adapter, { root, name: 'Real' }, CLOCK_1));

      await backend.adapter.writeText(backend.adapter.join(root, 'README.txt'), 'hello');
      await backend.adapter.writeText(backend.adapter.join(root, '.DS_Store'), '\u0000\u0001');
      await backend.adapter.writeText(
        backend.adapter.join(root, 'project.json'),
        '{"not":"a project"}',
      );
      await backend.adapter.mkdir(backend.adapter.join(root, 'empty-folder'));
      await backend.adapter.mkdir(backend.adapter.join(root, 'notes', 'deep'));
      await backend.adapter.writeText(backend.adapter.join(root, 'notes', 'a.md'), '# note');
      await backend.adapter.mkdir(backend.adapter.join(root, 'only-schemas', 'schemas'));

      const listing = unwrap(await listProjects(backend.adapter, root));

      expect(listing).toEqual([{ dir: real.dir, manifest: real.manifest }]);
    });

    it('foreign files are not overwritten by operations on a project', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'Real' }, CLOCK_1));

      await backend.adapter.writeText(backend.adapter.join(root, 'README.txt'), 'keep me');
      await backend.adapter.writeText(backend.adapter.join(project.dir, 'notes.txt'), 'mine');
      const made = unwrap(await createSchema({ adapter: backend.adapter, project }, 'S', CLOCK_2));

      unwrap(
        await deleteSchema(
          { adapter: backend.adapter, project: made.project },
          made.schema.id,
          CLOCK_2,
        ),
      );
      expect(await backend.readRaw(backend.adapter.join(root, 'README.txt'))).toBe('keep me');
      expect(await backend.readRaw(backend.adapter.join(project.dir, 'notes.txt'))).toBe('mine');
    });

    it('litter in schemas/ (a foreign file, a torn temporary) does not stop creating a schema with that name', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const stray = backend.adapter.join(project.dir, 'schemas', 'overview.json');

      await backend.adapter.writeText(stray, 'not mine');
      const made = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'Overview', CLOCK_2),
      );
      const file = made.project.manifest.schemas[0]?.file ?? '';

      expect(file).not.toBe('schemas/overview.json');
      expect(await backend.readRaw(stray)).toBe('not mine');
      expect(await backend.adapter.exists(backend.adapter.join(project.dir, file))).toBe(true);
    });
  });

  describe('damaged files', () => {
    it('a broken project.json of one project: it is marked corrupt, the others open', async () => {
      const { backend, root } = await fresh(create);
      const good1 = unwrap(await createProject(backend.adapter, { root, name: 'Alpha' }, CLOCK_1));
      const bad = unwrap(await createProject(backend.adapter, { root, name: 'Bravo' }, CLOCK_1));
      const good2 = unwrap(
        await createProject(backend.adapter, { root, name: 'Charlie' }, CLOCK_1),
      );

      await backend.adapter.writeText(
        backend.adapter.join(bad.dir, 'project.json'),
        '{"formatVersion": 1, "na',
      );

      const listing = unwrap(await listProjects(backend.adapter, root));

      expect(listing).toHaveLength(3);
      expect(manifestEntries(listing)).toEqual([
        { dir: good1.dir, name: 'Alpha' },
        { dir: good2.dir, name: 'Charlie' },
      ]);
      const broken = listing.find((project) => project.dir === bad.dir);

      expect(broken).toBeDefined();
      expect(broken && 'error' in broken ? broken.error.code : 'ok').toBe('corrupt');
      expect(broken && 'error' in broken ? broken.error.path : '').toBe(
        backend.adapter.join(bad.dir, 'project.json'),
      );

      expect(unwrap(await openProject(backend.adapter, good1.dir)).manifest.name).toBe('Alpha');
      expect(unwrap(await openProject(backend.adapter, good2.dir)).manifest.name).toBe('Charlie');
      expect(errorOf(await openProject(backend.adapter, bad.dir)).code).toBe('corrupt');
    });

    it.each([
      ['empty file', ''],
      ['array instead of object', '[]'],
      ['required fields missing', '{"formatVersion":1}'],
      [
        'numeric name',
        '{"formatVersion":1,"id":"p","name":5,"createdAt":"x","updatedAt":"x","schemas":[]}',
      ],
      ['not JSON', 'hello'],
    ])(
      'project.json "%s" is corrupt, with a description of the format errors',
      async (_label, text) => {
        const { backend, root } = await fresh(create);
        const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));

        await backend.adapter.writeText(backend.adapter.join(project.dir, 'project.json'), text);
        const error = errorOf(await openProject(backend.adapter, project.dir));

        expect(error.code).toBe('corrupt');
        expect(error.formatErrors?.length ?? 0).toBeGreaterThan(0);
      },
    );

    it('project.json with a newer format version: newer_version, the neighbours open', async () => {
      const { backend, root } = await fresh(create);
      const oldProject = unwrap(
        await createProject(backend.adapter, { root, name: 'Old' }, CLOCK_1),
      );
      const future = unwrap(
        await createProject(backend.adapter, { root, name: 'Future' }, CLOCK_1),
      );

      await backend.adapter.writeText(
        backend.adapter.join(future.dir, 'project.json'),
        JSON.stringify({
          formatVersion: 99,
          id: 'p',
          name: 'F',
          createdAt: SECOND_DAY,
          updatedAt: SECOND_DAY,
          schemas: [],
        }),
      );
      const listing = unwrap(await listProjects(backend.adapter, root));
      const entry = listing.find((project) => project.dir === future.dir);

      expect(entry && 'error' in entry ? entry.error.code : 'ok').toBe('newer_version');
      expect(manifestEntries(listing)).toEqual([{ dir: oldProject.dir, name: 'Old' }]);
    });

    it('a damaged schema file: loadSchema gives corrupt, the other schemas of the project are read', async () => {
      const { backend, root } = await fresh(create);
      let project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const firstCreated = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'One', CLOCK_1),
      );
      const secondCreated = unwrap(
        await createSchema(
          { adapter: backend.adapter, project: firstCreated.project },
          'Two',
          CLOCK_1,
        ),
      );

      project = secondCreated.project;
      const file1 = project.manifest.schemas[0]?.file ?? '';

      await backend.adapter.writeText(backend.adapter.join(project.dir, file1), '{ truncated');
      expect(errorOf(await loadSchema(backend.adapter, project, firstCreated.schema.id)).code).toBe(
        'corrupt',
      );
      expect(unwrap(await loadSchema(backend.adapter, project, secondCreated.schema.id)).name).toBe(
        'Two',
      );
    });

    it('a schema file deleted by hand: loadSchema gives not_found', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'One', CLOCK_1),
      );
      const file = made.project.manifest.schemas[0]?.file ?? '';

      await backend.adapter.remove(backend.adapter.join(project.dir, file));
      expect(errorOf(await loadSchema(backend.adapter, made.project, made.schema.id)).code).toBe(
        'not_found',
      );
    });
  });

  describe('schemas', () => {
    it('createSchema: a file in schemas/, an entry in project.json, an empty schema of kind architecture', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'System overview', CLOCK_2),
      );

      const { name, kind, nodes, edges } = made.schema;

      expect({ name, kind, nodes, edges }).toEqual({
        name: 'System overview',
        kind: 'architecture',
        nodes: [],
        edges: [],
      });
      const entry = made.project.manifest.schemas[0];

      expect([entry?.id, entry?.name]).toEqual([made.schema.id, 'System overview']);
      expect(entry?.file).toMatch(/^schemas\/[a-z0-9-]+\.json$/);

      const manifest = json(
        await backend.readRaw(backend.adapter.join(project.dir, 'project.json')),
      );

      expect(manifest['schemas']).toEqual([
        { id: made.schema.id, file: entry?.file, name: 'System overview', updatedAt: ISO_2 },
      ]);
      expect(manifest['updatedAt']).toBe(ISO_2);
      expect(manifest['createdAt']).toBe(SECOND_DAY);
      const file = json(
        await backend.readRaw(backend.adapter.join(project.dir, entry?.file ?? '?')),
      );

      expect(file).toMatchObject({
        formatVersion: 1,
        id: made.schema.id,
        kind: 'architecture',
        name: 'System overview',
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      });
      // The Project that was passed in is left as it was
      expect([project.manifest.schemas, project.manifest.updatedAt]).toEqual([[], SECOND_DAY]);
    });

    it('schemas go in creation order; equal names get different files and ids', async () => {
      const { backend, root } = await fresh(create);
      let project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const ids: string[] = [];

      for (const name of ['Same', 'Same', 'Other', 'same']) {
        const made = unwrap(
          await createSchema({ adapter: backend.adapter, project }, name, CLOCK_1),
        );

        project = made.project;
        ids.push(made.schema.id);
      }

      expect(project.manifest.schemas.map((entry) => entry.name)).toEqual([
        'Same',
        'Same',
        'Other',
        'same',
      ]);
      expect(project.manifest.schemas.map((entry) => entry.id)).toEqual(ids);
      expect(new Set(ids).size).toBe(4);
      const files = project.manifest.schemas.map((entry) => entry.file);

      expect(new Set(files.map((file) => file.toLowerCase())).size).toBe(4);
      const onDisk = (await backend.adapter.list(backend.adapter.join(project.dir, 'schemas'))).map(
        (entry) => `schemas/${entry.name}`,
      );

      expect(onDisk.sort()).toEqual([...files].sort());
      const reopened = unwrap(await openProject(backend.adapter, project.dir));

      expect(reopened.manifest.schemas).toEqual(project.manifest.schemas);
    });

    it('createSchema: an empty name gives invalid_name, no files or entries are added', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const before = await backend.tree(project.dir);

      for (const name of ['', '  ']) {
        expect(
          errorOf(await createSchema({ adapter: backend.adapter, project }, name, CLOCK_2)).code,
        ).toBe('invalid_name');
      }

      expect(await backend.tree(project.dir)).toEqual(before);
    });

    it('renameSchema: the name changes in the manifest and the schema file, the file name and id do not', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const { first, before, entryBefore } = await createTwoSchemas(backend.adapter, project);
      const filesBefore = await schemaFileNames(backend.adapter, before.dir);

      const naming = { schemaId: first.schema.id, name: 'Совсем новое имя' };
      const renamed = unwrap(
        await renameSchema({ adapter: backend.adapter, project: before }, naming, CLOCK_2),
      );

      expect(renamed.manifest.schemas[0]?.name).toBe('Совсем новое имя');
      expect(renamed.manifest.schemas[0]?.file).toBe(entryBefore?.file);
      expect(renamed.manifest.schemas[0]?.id).toBe(first.schema.id);
      expect(renamed.manifest.schemas[1]).toEqual(before.manifest.schemas[1]);

      const manifest = json(
        await backend.readRaw(backend.adapter.join(before.dir, 'project.json')),
      );

      expect(manifest['updatedAt']).toBe(ISO_2);
      expect((manifest['schemas'] as { name: string; file: string }[])[0]).toEqual({
        id: first.schema.id,
        file: entryBefore?.file,
        name: 'Совсем новое имя',
        updatedAt: ISO_2,
      });
      const file = json(
        await backend.readRaw(backend.adapter.join(before.dir, entryBefore?.file ?? '?')),
      );

      expect(file['name']).toBe('Совсем новое имя');
      expect(file['id']).toBe(first.schema.id);
      expect(await schemaFileNames(backend.adapter, before.dir)).toEqual(filesBefore);
      expect(unwrap(await loadSchema(backend.adapter, renamed, first.schema.id)).name).toBe(
        'Совсем новое имя',
      );
    });

    it('renameSchema: refusals, empty name, unknown id; nothing is written', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'One', CLOCK_1),
      );
      const before = await backend.tree(project.dir);

      expect(
        errorOf(
          await renameSchema(
            { adapter: backend.adapter, project: made.project },
            { schemaId: made.schema.id, name: '  ' },
            CLOCK_2,
          ),
        ).code,
      ).toBe('invalid_name');
      const missing = errorOf(
        await renameSchema(
          { adapter: backend.adapter, project: made.project },
          { schemaId: 'sch_nope', name: 'X' },
          CLOCK_2,
        ),
      );

      expect(missing.code).toBe('schema_not_found');
      expect(missing.schemaId).toBe('sch_nope');
      expect(await backend.tree(project.dir)).toEqual(before);
    });

    it('deleteSchema: the entry and the file are gone, the other schemas are intact', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const created = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'A', CLOCK_1),
      );
      const otherCreated = unwrap(
        await createSchema({ adapter: backend.adapter, project: created.project }, 'C', CLOCK_1),
      );
      const fileA = otherCreated.project.manifest.schemas[0]?.file ?? '';
      const fileC = otherCreated.project.manifest.schemas[1]?.file ?? '';
      const keepBytes = await backend.readRaw(backend.adapter.join(project.dir, fileC));

      const after = unwrap(
        await deleteSchema(
          { adapter: backend.adapter, project: otherCreated.project },
          created.schema.id,
          CLOCK_2,
        ),
      );

      expect(after.manifest.schemas.map((entry) => entry.id)).toEqual([otherCreated.schema.id]);
      expect(await backend.adapter.exists(backend.adapter.join(project.dir, fileA))).toBe(false);
      expect(await backend.readRaw(backend.adapter.join(project.dir, fileC))).toBe(keepBytes);
      const manifest = json(
        await backend.readRaw(backend.adapter.join(project.dir, 'project.json')),
      );

      expect((manifest['schemas'] as { id: string }[]).map((schema) => schema.id)).toEqual([
        otherCreated.schema.id,
      ]);
      expect(manifest['updatedAt']).toBe(ISO_2);

      const again = await deleteSchema(
        { adapter: backend.adapter, project: after },
        created.schema.id,
        CLOCK_2,
      );

      expect(errorOf(again).code).toBe('schema_not_found');
      expect(errorOf(await loadSchema(backend.adapter, after, created.schema.id)).code).toBe(
        'schema_not_found',
      );
    });

    it('deleteSchema: an unknown id gives schema_not_found, nothing is touched', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(await createSchema({ adapter: backend.adapter, project }, 'A', CLOCK_1));
      const before = await backend.tree(project.dir);
      const error = errorOf(
        await deleteSchema(
          { adapter: backend.adapter, project: made.project },
          'sch_nope',
          CLOCK_2,
        ),
      );

      expect(error.code).toBe('schema_not_found');
      expect(error.path).toBe(project.dir);
      expect(await backend.tree(project.dir)).toEqual(before);
    });

    it('a deleted schema can be created again with the same name', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const created = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'A', CLOCK_1),
      );
      const gone = unwrap(
        await deleteSchema(
          { adapter: backend.adapter, project: created.project },
          created.schema.id,
          CLOCK_1,
        ),
      );
      const again = unwrap(
        await createSchema({ adapter: backend.adapter, project: gone }, 'A', CLOCK_1),
      );

      expect(again.schema.id).not.toBe(created.schema.id);
      expect(again.project.manifest.schemas).toHaveLength(1);
      expect(unwrap(await loadSchema(backend.adapter, again.project, again.schema.id)).name).toBe(
        'A',
      );
    });

    it('saveSchema: the file content equals the passed schema, the manifest name comes from the schema', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(
        await createSchema({ adapter: backend.adapter, project }, 'Draft', CLOCK_1),
      );
      const edited = {
        ...made.schema,
        name: 'Final',
        nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
        layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
      };
      const saved = unwrap(
        await saveSchema({ adapter: backend.adapter, project: made.project }, edited, CLOCK_2),
      );

      expect(saved.manifest.schemas[0]?.name).toBe('Final');
      expect(saved.manifest.updatedAt).toBe(ISO_2);

      const file = made.project.manifest.schemas[0]?.file ?? '';
      const onDisk = json(await backend.readRaw(backend.adapter.join(project.dir, file)));

      expect(onDisk['name']).toBe('Final');
      expect(onDisk['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);
      expect(onDisk['layout']).toEqual({ nodes: { n_ui: { x: 72, y: 268 } }, edges: {} });
      const manifest = json(
        await backend.readRaw(backend.adapter.join(project.dir, 'project.json')),
      );

      expect((manifest['schemas'] as { name: string }[])[0]?.name).toBe('Final');
      const reloaded = unwrap(await loadSchema(backend.adapter, saved, made.schema.id));

      expect(reloaded.nodes.map((node) => node.id)).toEqual(['n_ui']);
    });

    it('saveSchema: a schema not from the project gives schema_not_found, no files are added', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const made = unwrap(await createSchema({ adapter: backend.adapter, project }, 'A', CLOCK_1));
      const before = await backend.tree(project.dir);
      const stranger = { ...made.schema, id: 'sch_stranger' };

      expect(
        errorOf(
          await saveSchema({ adapter: backend.adapter, project: made.project }, stranger, CLOCK_2),
        ).code,
      ).toBe('schema_not_found');
      expect(await backend.tree(project.dir)).toEqual(before);
    });
  });

  describe('unsafe paths in the manifest (unsafe_path)', () => {
    const BAD_FILES = [
      '../outside.json',
      'schemas/../../outside.json',
      '/abs/outside.json',
      '.',
      'outside.json',
      'schemas//x.json',
    ];

    it.each(BAD_FILES)(
      'file=%j: load/save/rename/delete return unsafe_path and do not touch outside files',
      async (file) => {
        const { backend, root } = await fresh(create);
        const created = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
        const made = unwrap(
          await createSchema({ adapter: backend.adapter, project: created }, 'A', CLOCK_1),
        );
        const project: Project = {
          dir: made.project.dir,
          manifest: {
            ...made.project.manifest,
            schemas: [{ id: made.schema.id, file, name: 'A' }],
          },
        };
        const bait = backend.adapter.join(root, 'outside.json');

        await backend.adapter.writeText(bait, 'BAIT');
        const baitInsideProject = backend.adapter.join(project.dir, 'outside.json');

        await backend.adapter.writeText(baitInsideProject, 'BAIT2');
        const before = await backend.tree(root);

        expect(errorOf(await loadSchema(backend.adapter, project, made.schema.id)).code).toBe(
          'unsafe_path',
        );
        expect(
          errorOf(await saveSchema({ adapter: backend.adapter, project }, made.schema, CLOCK_2))
            .code,
        ).toBe('unsafe_path');
        expect(
          errorOf(
            await renameSchema(
              { adapter: backend.adapter, project },
              { schemaId: made.schema.id, name: 'N' },
              CLOCK_2,
            ),
          ).code,
        ).toBe('unsafe_path');
        expect(
          errorOf(
            await deleteSchema({ adapter: backend.adapter, project }, made.schema.id, CLOCK_2),
          ).code,
        ).toBe('unsafe_path');
        expect(await backend.tree(root)).toEqual(before);
      },
    );
  });

  describe('operations do not mutate the passed Project', () => {
    it('createSchema, renameSchema, deleteSchema, saveSchema return a new value', async () => {
      const { backend, root } = await fresh(create);
      const project = unwrap(await createProject(backend.adapter, { root, name: 'P' }, CLOCK_1));
      const frozen = JSON.stringify(project);
      const made = unwrap(await createSchema({ adapter: backend.adapter, project }, 'A', CLOCK_2));

      expect(JSON.stringify(project)).toBe(frozen);
      const afterMade = JSON.stringify(made.project);
      const renamed = unwrap(
        await renameSchema(
          { adapter: backend.adapter, project: made.project },
          { schemaId: made.schema.id, name: 'B' },
          CLOCK_2,
        ),
      );

      expect(JSON.stringify(made.project)).toBe(afterMade);
      const saved = unwrap(
        await saveSchema(
          { adapter: backend.adapter, project: renamed },
          { ...made.schema, name: 'C' },
          CLOCK_2,
        ),
      );

      expect(JSON.stringify(renamed)).not.toBe(JSON.stringify(saved));
      const afterRenamed = JSON.stringify(renamed);

      unwrap(
        await deleteSchema({ adapter: backend.adapter, project: renamed }, made.schema.id, CLOCK_2),
      );
      expect(JSON.stringify(renamed)).toBe(afterRenamed);
    });
  });
});
