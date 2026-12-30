// @vitest-environment node
// The `updatedAt` of a schema entry in project.json, against literals of fixed clocks, on memory and on disk.
// See docs/code/storage.md, "`project.json`".
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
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
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { SECOND_DAY } from '@/storage/testing/clock';
import {
  CLOCK_1,
  CLOCK_2,
  createBackend,
  failWriteAt,
  ISO_2,
  json,
  leftoverTempDirs,
  type Backend,
} from './support';

const ISO_3 = '2026-03-04T05:06:07.000Z';
const ISO_4 = '2026-04-05T06:07:08.000Z';
const ISO_5 = '2026-05-06T07:08:09.000Z';
const CLOCK_3 = { now: () => new Date(ISO_3) };
const CLOCK_4 = { now: () => new Date(ISO_4) };
const CLOCK_5 = { now: () => new Date(ISO_5) };

const opened: Backend[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

interface Setup {
  backend: Backend;
  faulty: ScriptedStorage;
  project: Project;
  idA: string;
  idB: string;
  fileA: string;
  fileB: string;
}

/** A project with two schemas: A made at ISO_1, B at ISO_2, so `updatedAt` of the project is ISO_2. */
async function setup(name: 'memory' | 'disk'): Promise<Setup> {
  let faulty: ScriptedStorage | undefined;
  const backend = await createBackend(name, (inner) => {
    faulty = new ScriptedStorage(inner);

    return faulty;
  });

  opened.push(backend);

  if (faulty === undefined) {
    throw new Error('wrapper was not installed');
  }

  const root = backend.adapter.join(backend.root, 'projects');
  const created = unwrap(await createProject(backend.adapter, { root, name: 'Chat' }, CLOCK_1));
  const alphaCreated = unwrap(
    await createSchema({ adapter: backend.adapter, project: created }, 'Alpha', CLOCK_1),
  );
  const betaCreated = unwrap(
    await createSchema(
      { adapter: backend.adapter, project: alphaCreated.project },
      'Beta',
      CLOCK_2,
    ),
  );

  return {
    backend,
    faulty,
    project: betaCreated.project,
    idA: alphaCreated.schema.id,
    idB: betaCreated.schema.id,
    fileA: betaCreated.project.manifest.schemas[0]?.file ?? '',
    fileB: betaCreated.project.manifest.schemas[1]?.file ?? '',
  };
}

function manifestPath(stage: { backend: Backend; project: Project }): string {
  return stage.backend.adapter.join(stage.project.dir, 'project.json');
}

async function readManifest(stage: {
  backend: Backend;
  project: Project;
}): Promise<Record<string, unknown>> {
  return json(await stage.backend.readRaw(manifestPath(stage)));
}

async function readEntries(stage: {
  backend: Backend;
  project: Project;
}): Promise<Record<string, unknown>[]> {
  return (await readManifest(stage))['schemas'] as Record<string, unknown>[];
}

/** The dates of the entries in order; undefined where the field is absent. */
async function datesOnDisk(stage: { backend: Backend; project: Project }): Promise<unknown[]> {
  return (await readEntries(stage)).map((entry) => entry['updatedAt']);
}

async function writeForeignFields(stage: Setup) {
  await stage.backend.adapter.writeText(
    manifestPath(stage),
    JSON.stringify({
      formatVersion: 1,
      id: stage.project.manifest.id,
      name: 'Chat',
      createdAt: SECOND_DAY,
      updatedAt: ISO_2,
      schemas: [
        { zeta: [1, 2], id: stage.idA, color: 'red', file: stage.fileA, name: 'Alpha' },
        { id: stage.idB, file: stage.fileB, name: 'Beta', note: 'keep', updatedAt: ISO_2 },
      ],
    }),
  );
}

describe.each(['memory', 'disk'] as const)('schema modification date, %s', (name) => {
  describe('creation', () => {
    it('createSchema sets the entry date to the creation moment, the other schema keeps its own', async () => {
      const stage = await setup(name);

      expect(await datesOnDisk(stage)).toEqual([SECOND_DAY, ISO_2]);
      const third = unwrap(
        await createSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          'Gamma',
          CLOCK_3,
        ),
      );

      expect(third.project.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
        SECOND_DAY,
        ISO_2,
        ISO_3,
      ]);
      const onDisk = await readEntries({ backend: stage.backend, project: third.project });

      expect(onDisk[2]).toEqual({
        id: third.schema.id,
        file: third.project.manifest.schemas[2]?.file,
        name: 'Gamma',
        updatedAt: ISO_3,
      });
      expect(onDisk.map((entry) => entry['updatedAt'])).toEqual([SECOND_DAY, ISO_2, ISO_3]);
      expect(
        (await readManifest({ backend: stage.backend, project: third.project }))['updatedAt'],
      ).toBe(ISO_3);
    });
  });

  describe('saving and renaming change the date of their own schema only', () => {
    it("saveSchema(A): A's date = the project updatedAt = the new time, B keeps the earlier literal", async () => {
      const stage = await setup(name);
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA));
      const saved = unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          { ...model, nodes: [{ id: 'n_ui', type: 'client', name: 'UI' }] },
          CLOCK_3,
        ),
      );

      expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([ISO_3, ISO_2]);
      const manifest = await readManifest({ backend: stage.backend, project: saved });

      expect(manifest['updatedAt']).toBe(ISO_3);
      expect(await datesOnDisk(stage)).toEqual([ISO_3, ISO_2]);
    });

    it("saveSchema(B): symmetrically, A's date stays as it was", async () => {
      const stage = await setup(name);
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idB));

      unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          { ...model, name: 'Beta 2' },
          CLOCK_3,
        ),
      );
      expect(await datesOnDisk(stage)).toEqual([SECOND_DAY, ISO_3]);
    });

    it("renameSchema(A): A's date = the project updatedAt = the new time, B keeps the earlier literal", async () => {
      const stage = await setup(name);
      const renamed = unwrap(
        await renameSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          { schemaId: stage.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );

      expect(renamed.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([ISO_4, ISO_2]);
      const manifest = await readManifest({ backend: stage.backend, project: renamed });

      expect(manifest['updatedAt']).toBe(ISO_4);
      expect(await datesOnDisk(stage)).toEqual([ISO_4, ISO_2]);
      expect((await readEntries(stage)).map((entry) => entry['name'])).toEqual(['Alpha 2', 'Beta']);
    });

    it('a sequence: save(A) at ISO_3, then rename(B) at ISO_4, the dates are independent', async () => {
      const stage = await setup(name);
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA));
      const afterSave = unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          model,
          CLOCK_3,
        ),
      );

      unwrap(
        await renameSchema(
          { adapter: stage.backend.adapter, project: afterSave },
          { schemaId: stage.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );
      expect(await datesOnDisk(stage)).toEqual([ISO_3, ISO_4]);
      expect((await readManifest(stage))['updatedAt']).toBe(ISO_4);
    });
  });

  describe('removal', () => {
    it('deleteSchema does not change the dates of the other schemas', async () => {
      const stage = await setup(name);
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA));
      const savedProject = unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          model,
          CLOCK_3,
        ),
      );
      const third = unwrap(
        await createSchema(
          { adapter: stage.backend.adapter, project: savedProject },
          'Gamma',
          CLOCK_4,
        ),
      );

      expect(await datesOnDisk({ backend: stage.backend, project: third.project })).toEqual([
        ISO_3,
        ISO_2,
        ISO_4,
      ]);

      const after = unwrap(
        await deleteSchema(
          { adapter: stage.backend.adapter, project: third.project },
          stage.idB,
          CLOCK_5,
        ),
      );

      expect(after.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([ISO_3, ISO_4]);
      expect(await datesOnDisk({ backend: stage.backend, project: after })).toEqual([ISO_3, ISO_4]);
      expect(
        (await readEntries({ backend: stage.backend, project: after })).map((entry) => entry['id']),
      ).toEqual([stage.idA, third.schema.id]);
    });
  });

  describe('a project written before the field appeared', () => {
    /** `project.json` written by hand as text: its entries have no `updatedAt`. */
    async function legacy(): Promise<Setup> {
      const stage = await setup(name);
      const text = JSON.stringify(
        {
          formatVersion: 1,
          id: stage.project.manifest.id,
          name: 'Chat',
          createdAt: SECOND_DAY,
          updatedAt: ISO_2,
          schemas: [
            { id: stage.idA, file: stage.fileA, name: 'Alpha' },
            { id: stage.idB, file: stage.fileB, name: 'Beta' },
          ],
        },
        null,
        2,
      );

      await stage.backend.adapter.writeText(manifestPath(stage), text);

      return {
        ...stage,
        project: unwrap(await openProject(stage.backend.adapter, stage.project.dir)),
      };
    }

    it('opens and reads without errors, the entries have no such field', async () => {
      const stage = await legacy();
      const opened1 = unwrap(await openProject(stage.backend.adapter, stage.project.dir));

      expect(opened1.manifest.formatVersion).toBe(1);
      expect(opened1.manifest.schemas).toHaveLength(2);

      for (const entry of opened1.manifest.schemas) {
        expect(entry.updatedAt).toBeUndefined();
      }

      const listing = unwrap(
        await listProjects(
          stage.backend.adapter,
          stage.backend.adapter.join(stage.backend.root, 'projects'),
        ),
      );

      expect(listing).toHaveLength(1);
      expect('manifest' in (listing[0] ?? {})).toBe(true);
      expect(unwrap(await loadSchema(stage.backend.adapter, opened1, stage.idA)).name).toBe(
        'Alpha',
      );
    });

    it('after saveSchema(A) only A has the field; B has no key, the other keys are unchanged', async () => {
      const stage = await legacy();
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA));

      unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          model,
          CLOCK_3,
        ),
      );
      const entries = await readEntries(stage);

      expect(entries).toEqual([
        { id: stage.idA, file: stage.fileA, name: 'Alpha', updatedAt: ISO_3 },
        { id: stage.idB, file: stage.fileB, name: 'Beta' },
      ]);
      expect('updatedAt' in (entries[1] ?? {})).toBe(false);
      expect((await readManifest(stage))['formatVersion']).toBe(1);
    });

    it('after renameSchema(B) only B has the field', async () => {
      const stage = await legacy();

      unwrap(
        await renameSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          { schemaId: stage.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );
      expect(await readEntries(stage)).toEqual([
        { id: stage.idA, file: stage.fileA, name: 'Alpha' },
        { id: stage.idB, file: stage.fileB, name: 'Beta 2', updatedAt: ISO_4 },
      ]);
    });

    it('deleteSchema in such a project does not add the field to the remaining schema', async () => {
      const stage = await legacy();

      unwrap(
        await deleteSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          stage.idB,
          CLOCK_5,
        ),
      );
      expect(await readEntries(stage)).toEqual([
        { id: stage.idA, file: stage.fileA, name: 'Alpha' },
      ]);
    });
  });

  describe('write format', () => {
    it('formatVersion stays 1; unknown entry fields are kept, key order: id, file, name, then by code units', async () => {
      const stage = await setup(name);

      await writeForeignFields(stage);
      const reopened = unwrap(await openProject(stage.backend.adapter, stage.project.dir));
      const model = unwrap(await loadSchema(stage.backend.adapter, reopened, stage.idA));
      const saved = unwrap(
        await saveSchema({ adapter: stage.backend.adapter, project: reopened }, model, CLOCK_3),
      );

      unwrap(
        await renameSchema(
          { adapter: stage.backend.adapter, project: saved },
          { schemaId: stage.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );

      const entries = await readEntries(stage);

      expect(entries).toEqual([
        {
          id: stage.idA,
          file: stage.fileA,
          name: 'Alpha',
          color: 'red',
          zeta: [1, 2],
          updatedAt: ISO_3,
        },
        { id: stage.idB, file: stage.fileB, name: 'Beta 2', note: 'keep', updatedAt: ISO_4 },
      ]);
      expect(Object.keys(entries[0] ?? {})).toEqual([
        'id',
        'file',
        'name',
        'color',
        'updatedAt',
        'zeta',
      ]);
      expect(Object.keys(entries[1] ?? {})).toEqual(['id', 'file', 'name', 'note', 'updatedAt']);
      expect((await readManifest(stage))['formatVersion']).toBe(1);
    });
  });

  describe('the schema file holds no date', () => {
    it('there is no updatedAt key after creation, save or rename', async () => {
      const stage = await setup(name);
      const model = unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA));
      const saved = unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          model,
          CLOCK_3,
        ),
      );

      unwrap(
        await renameSchema(
          { adapter: stage.backend.adapter, project: saved },
          { schemaId: stage.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );

      for (const file of [stage.fileA, stage.fileB]) {
        const text = await stage.backend.readRaw(
          stage.backend.adapter.join(stage.project.dir, file),
        );
        const parsed = json(text);

        expect('updatedAt' in parsed).toBe(false);
        expect(text).not.toContain('updatedAt');
        expect(parsed['formatVersion']).toBe(1);
      }
    });

    it('saving the same model again under another clock gives the same file byte for byte', async () => {
      const stage = await setup(name);
      const model = {
        ...unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA)),
        nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
        layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
      };
      const savedProject = unwrap(
        await saveSchema(
          { adapter: stage.backend.adapter, project: stage.project },
          model,
          CLOCK_3,
        ),
      );
      const path = stage.backend.adapter.join(stage.project.dir, stage.fileA);
      const first = await stage.backend.readRaw(path);

      expect(json(first)['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);
      expect(await datesOnDisk(stage)).toEqual([ISO_3, ISO_2]);

      unwrap(
        await saveSchema({ adapter: stage.backend.adapter, project: savedProject }, model, CLOCK_5),
      );
      expect(await stage.backend.readRaw(path)).toBe(first);
      // And the date moved, so the difference of the clocks really reached the product
      expect(await datesOnDisk(stage)).toEqual([ISO_5, ISO_2]);
    });
  });

  describe('a failed project.json write', () => {
    it('saveSchema: the schema file has the new data, the manifest and date on disk are old; a retry sets the date', async () => {
      const stage = await setup(name);
      const manifestBefore = await stage.backend.readRaw(manifestPath(stage));
      const model = {
        ...unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.idA)),
        nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
        layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
      };

      failWriteAt(stage.faulty, 2);
      const result = await saveSchema(
        { adapter: stage.faulty, project: stage.project },
        model,
        CLOCK_3,
      );

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');

      expect(await stage.backend.readRaw(manifestPath(stage))).toBe(manifestBefore);
      expect(await datesOnDisk(stage)).toEqual([SECOND_DAY, ISO_2]);
      expect((await readManifest(stage))['updatedAt']).toBe(ISO_2);
      const fileText = await stage.backend.readRaw(
        stage.backend.adapter.join(stage.project.dir, stage.fileA),
      );

      expect(json(fileText)['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);

      // Control: the same call with no failure does set the date
      unwrap(await saveSchema({ adapter: stage.faulty, project: stage.project }, model, CLOCK_4));
      expect(await datesOnDisk(stage)).toEqual([ISO_4, ISO_2]);
    });

    it('renameSchema: the schema file is rolled back, manifest, name and date on disk are old; a retry sets the date', async () => {
      const stage = await setup(name);
      const manifestBefore = await stage.backend.readRaw(manifestPath(stage));
      const filePath = stage.backend.adapter.join(stage.project.dir, stage.fileA);
      const fileBefore = await stage.backend.readRaw(filePath);

      failWriteAt(stage.faulty, 2);
      const result = await renameSchema(
        { adapter: stage.faulty, project: stage.project },
        { schemaId: stage.idA, name: 'Alpha 2' },
        CLOCK_4,
      );

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');

      expect(await stage.backend.readRaw(manifestPath(stage))).toBe(manifestBefore);
      expect(await stage.backend.readRaw(filePath)).toBe(fileBefore);
      expect(json(fileBefore)['name']).toBe('Alpha');
      expect(await datesOnDisk(stage)).toEqual([SECOND_DAY, ISO_2]);
      expect((await readEntries(stage)).map((entry) => entry['name'])).toEqual(['Alpha', 'Beta']);

      unwrap(
        await renameSchema(
          { adapter: stage.faulty, project: stage.project },
          { schemaId: stage.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );
      expect(await datesOnDisk(stage)).toEqual([ISO_4, ISO_2]);
    });
  });
});
