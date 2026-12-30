import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import {
  createProject,
  createSchema,
  deleteSchema,
  listProjects,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects/index';
import {
  ROOT,
  deepFreeze,
  setup,
  names,
  isSchemaFile,
} from '@/storage/projects/testing/project-room';

describe('loadSchema and saveSchema', () => {
  it('refuses a file whose id differs from its manifest entry, and leaves every file alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Alpha', clockAt(SECOND_DAY)),
    );
    const original = '/projects/chat-app/schemas/alpha.json';
    const copy = '/projects/chat-app/schemas/copy.json';

    await storage.writeText(copy, await storage.readText(original));
    const manifestPath = '/projects/chat-app/project.json';
    const manifest = JSON.parse(await storage.readText(manifestPath)) as {
      schemas: { id: string; file: string; name: string; updatedAt: string }[];
    };

    manifest.schemas.push({
      id: 'sch_copy0001',
      file: 'schemas/copy.json',
      name: 'Copy',
      updatedAt: SECOND_DAY,
    });
    await storage.writeText(manifestPath, JSON.stringify(manifest));
    const reopened = unwrap(await openProject(storage, project.dir));
    const before = await storage.readText(original);
    const copyBefore = await storage.readText(copy);

    const result = await loadSchema(storage, reopened, 'sch_copy0001');

    const holds = { name: created.schema.name, isListed: true };

    expect(result).toEqual({ ok: false, error: { code: 'corrupt', path: copy, holds } });
    expect(await storage.readText(original)).toBe(before);
    expect(await storage.readText(copy)).toBe(copyBefore);
    expect(unwrap(await loadSchema(storage, reopened, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('saves a schema, sets updatedAt in project.json, and reads it back', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    deepFreeze(created.project);
    const edited: SchemaFile = {
      ...created.schema,
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    expect(saved.manifest).toEqual({
      ...created.project.manifest,
      updatedAt: THIRD_DAY,
      schemas: [
        { id: edited.id, file: 'schemas/overview.json', name: 'Overview', updatedAt: THIRD_DAY },
      ],
    });
    expect(created.project.manifest.updatedAt).toBe(SECOND_DAY);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.updatedAt).toBe(THIRD_DAY);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);
  });

  it('a changed schema.name goes into project.json and the file; openProject returns it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: created.project },
        'Other',
        clockAt(SECOND_DAY),
      ),
    );
    const edited: SchemaFile = { ...created.schema, name: 'Big picture' };

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: second.project }, edited, clockAt(THIRD_DAY)),
    );

    expect(saved.manifest.schemas).toEqual([
      {
        id: created.schema.id,
        file: 'schemas/overview.json',
        name: 'Big picture',
        updatedAt: THIRD_DAY,
      },
      { id: second.schema.id, file: 'schemas/other.json', name: 'Other', updatedAt: SECOND_DAY },
    ]);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest).toEqual(saved.manifest);
    expect(reopened.manifest.schemas[0]?.name).toBe('Big picture');
    expect(unwrap(await loadSchema(storage, reopened, edited.id)).name).toBe('Big picture');
  });

  it('refuses a schema that is not in the project, without creating a file', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const stranger: SchemaFile = {
      formatVersion: 1,
      id: 'sch_stranger',
      kind: 'architecture',
      name: 'Stranger',
      nodes: [],
      edges: [],
      layout: { nodes: {}, edges: {} },
    };
    const before = await storage.readText('/projects/chat-app/project.json');

    const result = await saveSchema({ adapter: storage, project }, stranger, clockAt(THIRD_DAY));

    expect(result).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_stranger' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('a failed write leaves the old file and the old updatedAt', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isSchemaFile, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project: created.project },
      { ...created.schema, name: 'Changed' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id))).toEqual(
      created.schema,
    );
  });

  it('when project.json fails, the schema file keeps the new data and the next save aligns the name', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited: SchemaFile = {
      ...created.schema,
      name: 'Big picture',
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project: created.project },
      edited,
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);

    const healed = unwrap(
      await saveSchema({ adapter: storage, project: reopened }, edited, clockAt(FOURTH_DAY)),
    );

    expect(healed.manifest.schemas[0]?.name).toBe('Big picture');
    expect(unwrap(await openProject(storage, project.dir))).toEqual(healed);
  });

  it('loadSchema: unknown id, missing file, broken file, newer file', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const id = created.schema.id;

    expect(await loadSchema(storage, created.project, 'sch_nope')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', schemaId: 'sch_nope' },
    });

    await storage.writeText(file, '{ "formatVersion": 2, "id": "x" }');
    expect(await loadSchema(storage, created.project, id)).toMatchObject({
      ok: false,
      error: { code: 'newer_version', path: file },
    });

    await storage.writeText(file, '[]');
    expect(await loadSchema(storage, created.project, id)).toMatchObject({
      ok: false,
      error: { code: 'corrupt', path: file, formatErrors: [{ code: 'invalid_shape' }] },
    });

    await storage.remove(file);
    expect(await loadSchema(storage, created.project, id)).toEqual({
      ok: false,
      error: { code: 'not_found', path: file },
    });
  });

  describe('a manifest entry that points outside schemas/', () => {
    const cases = [
      '../outside.json',
      '/outside.json',
      'schemas/../outside.json',
      'schemas/./a.json',
      'schemas/',
      'schemas',
      'other/a.json',
      '',
    ];

    it.each(cases)(
      'is refused by every operation, nothing is read, written or removed: %j',
      async (file) => {
        const storage = new MemoryStorage();
        const { project } = await setup(storage);

        await storage.writeText('/projects/outside.json', 'precious');
        const tainted: Project = {
          dir: project.dir,
          manifest: { ...project.manifest, schemas: [{ id: 'sch_bad', file, name: 'Bad' }] },
        };
        const schema: SchemaFile = {
          formatVersion: 1,
          id: 'sch_bad',
          kind: 'architecture',
          name: 'Bad',
          nodes: [],
          edges: [],
          layout: { nodes: {}, edges: {} },
        };
        const before = await storage.readText('/projects/chat-app/project.json');

        const results = [
          await loadSchema(storage, tainted, 'sch_bad'),
          await saveSchema({ adapter: storage, project: tainted }, schema, clockAt(THIRD_DAY)),
          await renameSchema(
            { adapter: storage, project: tainted },
            { schemaId: 'sch_bad', name: 'New' },
            clockAt(THIRD_DAY),
          ),
          await deleteSchema({ adapter: storage, project: tainted }, 'sch_bad', clockAt(THIRD_DAY)),
        ];

        for (const result of results) {
          expect(result).toMatchObject({
            ok: false,
            error: { code: 'unsafe_path', schemaId: 'sch_bad' },
          });
        }

        expect(await storage.readText('/projects/outside.json')).toBe('precious');
        expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
        expect(await names(storage, '/projects/chat-app')).toEqual(['project.json', 'schemas']);
      },
    );
  });
});

describe('the whole round trip', () => {
  it('create a project, two schemas, rename one, delete one, read everything again', async () => {
    const firstDayClock = clockAt(FIRST_DAY);
    const time = clockAt(SECOND_DAY);
    const later = clockAt(THIRD_DAY);
    const last = clockAt(FOURTH_DAY);
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, firstDayClock),
    );
    const overview = unwrap(await createSchema({ adapter: storage, project }, 'Overview', time));
    const messages = unwrap(
      await createSchema({ adapter: storage, project: overview.project }, 'Message exchange', time),
    );
    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: messages.project },
        { schemaId: messages.schema.id, name: 'Messages' },
        later,
      ),
    );
    const final = unwrap(
      await deleteSchema({ adapter: storage, project: renamed }, overview.schema.id, last),
    );

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toHaveLength(1);
    expect(listing[0]).toEqual({ dir: '/projects/chat-app', manifest: final.manifest });
    expect(final.manifest.updatedAt).toBe(FOURTH_DAY);
    expect(final.manifest.createdAt).toBe(FIRST_DAY);
    expect(final.manifest.schemas).toEqual([
      {
        id: messages.schema.id,
        file: 'schemas/message-exchange.json',
        name: 'Messages',
        updatedAt: THIRD_DAY,
      },
    ]);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['message-exchange.json']);
    expect(unwrap(await loadSchema(storage, final, messages.schema.id))).toEqual({
      ...messages.schema,
      name: 'Messages',
    });
  });
});
