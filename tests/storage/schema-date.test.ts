// @vitest-environment node
// Дата изменения схемы (SSD-80; docs/concept-and-poc-plan.md §6): необязательное поле `updatedAt` записи схемы в
// project.json. Ожидания — литералы от фиксированных часов, написаны руками по спецификации; манифест и файлы схем
// читаются напрямую и разбираются JSON.parse. Память и диск.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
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
import {
  CLOCK_1,
  CLOCK_2,
  createBackend,
  failWriteAt,
  ISO_1,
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
  await Promise.all(opened.splice(0).map((b) => b.cleanup()));
});
afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

interface Setup {
  b: Backend;
  faulty: ScriptedStorage;
  project: Project;
  idA: string;
  idB: string;
  fileA: string;
  fileB: string;
}

/** Проект с двумя схемами: A создана при ISO_1, B при ISO_2; updatedAt проекта = ISO_2. */
async function setup(name: 'memory' | 'disk'): Promise<Setup> {
  let faulty: ScriptedStorage | undefined;
  const b = await createBackend(name, (inner) => (faulty = new ScriptedStorage(inner)));

  opened.push(b);

  if (faulty === undefined) {
    throw new Error('wrapper was not installed');
  }

  const root = b.adapter.join(b.root, 'projects');
  const created = unwrap(await createProject(b.adapter, { root, name: 'Chat' }, CLOCK_1));
  const a = unwrap(await createSchema({ adapter: b.adapter, project: created }, 'Alpha', CLOCK_1));
  const c = unwrap(await createSchema({ adapter: b.adapter, project: a.project }, 'Beta', CLOCK_2));

  return {
    b,
    faulty,
    project: c.project,
    idA: a.schema.id,
    idB: c.schema.id,
    fileA: c.project.manifest.schemas[0]?.file ?? '',
    fileB: c.project.manifest.schemas[1]?.file ?? '',
  };
}

const manifestPath = (s: { b: Backend; project: Project }): string =>
  s.b.adapter.join(s.project.dir, 'project.json');

async function readManifest(s: { b: Backend; project: Project }): Promise<Record<string, unknown>> {
  return json(await s.b.readRaw(manifestPath(s)));
}

async function readEntries(s: {
  b: Backend;
  project: Project;
}): Promise<Record<string, unknown>[]> {
  return (await readManifest(s))['schemas'] as Record<string, unknown>[];
}

/** Даты записей по порядку; undefined — поля нет. */
async function datesOnDisk(s: { b: Backend; project: Project }): Promise<unknown[]> {
  return (await readEntries(s)).map((e) => e['updatedAt']);
}

describe.each(['memory', 'disk'] as const)('дата изменения схемы, %s', (name) => {
  describe('создание', () => {
    it('createSchema ставит дату записи = моменту создания, у другой схемы она прежняя', async () => {
      const s = await setup(name);

      expect(await datesOnDisk(s)).toEqual([ISO_1, ISO_2]);
      const third = unwrap(
        await createSchema({ adapter: s.b.adapter, project: s.project }, 'Gamma', CLOCK_3),
      );

      expect(third.project.manifest.schemas.map((e) => e.updatedAt)).toEqual([ISO_1, ISO_2, ISO_3]);
      const onDisk = await readEntries({ b: s.b, project: third.project });

      expect(onDisk[2]).toEqual({
        id: third.schema.id,
        file: third.project.manifest.schemas[2]?.file,
        name: 'Gamma',
        updatedAt: ISO_3,
      });
      expect(onDisk.map((e) => e['updatedAt'])).toEqual([ISO_1, ISO_2, ISO_3]);
      expect((await readManifest({ b: s.b, project: third.project }))['updatedAt']).toBe(ISO_3);
    });
  });

  describe('сохранение и переименование меняют дату только своей схемы', () => {
    it('saveSchema(A): у A дата = updatedAt проекта = новое время, у B прежний литерал', async () => {
      const s = await setup(name);
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idA));
      const saved = unwrap(
        await saveSchema(
          { adapter: s.b.adapter, project: s.project },
          { ...model, nodes: [{ id: 'n_ui', type: 'client', name: 'UI' }] },
          CLOCK_3,
        ),
      );

      expect(saved.manifest.schemas.map((e) => e.updatedAt)).toEqual([ISO_3, ISO_2]);
      const manifest = await readManifest({ b: s.b, project: saved });

      expect(manifest['updatedAt']).toBe(ISO_3);
      expect(await datesOnDisk(s)).toEqual([ISO_3, ISO_2]);
    });

    it('saveSchema(B): симметрично, дата A остаётся прежней', async () => {
      const s = await setup(name);
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idB));

      unwrap(
        await saveSchema(
          { adapter: s.b.adapter, project: s.project },
          { ...model, name: 'Beta 2' },
          CLOCK_3,
        ),
      );
      expect(await datesOnDisk(s)).toEqual([ISO_1, ISO_3]);
    });

    it('renameSchema(A): у A дата = updatedAt проекта = новое время, у B прежний литерал', async () => {
      const s = await setup(name);
      const renamed = unwrap(
        await renameSchema(
          { adapter: s.b.adapter, project: s.project },
          { schemaId: s.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );

      expect(renamed.manifest.schemas.map((e) => e.updatedAt)).toEqual([ISO_4, ISO_2]);
      const manifest = await readManifest({ b: s.b, project: renamed });

      expect(manifest['updatedAt']).toBe(ISO_4);
      expect(await datesOnDisk(s)).toEqual([ISO_4, ISO_2]);
      expect((await readEntries(s)).map((e) => e['name'])).toEqual(['Alpha 2', 'Beta']);
    });

    it('последовательность: save(A) при ISO_3, затем rename(B) при ISO_4 — даты независимы', async () => {
      const s = await setup(name);
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idA));
      const afterSave = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: s.project }, model, CLOCK_3),
      );

      unwrap(
        await renameSchema(
          { adapter: s.b.adapter, project: afterSave },
          { schemaId: s.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );
      expect(await datesOnDisk(s)).toEqual([ISO_3, ISO_4]);
      expect((await readManifest(s))['updatedAt']).toBe(ISO_4);
    });
  });

  describe('удаление', () => {
    it('deleteSchema не меняет даты остальных схем', async () => {
      const s = await setup(name);
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idA));
      const p1 = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: s.project }, model, CLOCK_3),
      );
      const third = unwrap(
        await createSchema({ adapter: s.b.adapter, project: p1 }, 'Gamma', CLOCK_4),
      );

      expect(await datesOnDisk({ b: s.b, project: third.project })).toEqual([ISO_3, ISO_2, ISO_4]);

      const after = unwrap(
        await deleteSchema({ adapter: s.b.adapter, project: third.project }, s.idB, CLOCK_5),
      );

      expect(after.manifest.schemas.map((e) => e.updatedAt)).toEqual([ISO_3, ISO_4]);
      expect(await datesOnDisk({ b: s.b, project: after })).toEqual([ISO_3, ISO_4]);
      expect((await readEntries({ b: s.b, project: after })).map((e) => e['id'])).toEqual([
        s.idA,
        third.schema.id,
      ]);
    });
  });

  describe('проект, записанный до появления поля', () => {
    /** project.json руками, текстом: у записей нет updatedAt. */
    async function legacy(): Promise<Setup> {
      const s = await setup(name);
      const text = JSON.stringify(
        {
          formatVersion: 1,
          id: s.project.manifest.id,
          name: 'Chat',
          createdAt: ISO_1,
          updatedAt: ISO_2,
          schemas: [
            { id: s.idA, file: s.fileA, name: 'Alpha' },
            { id: s.idB, file: s.fileB, name: 'Beta' },
          ],
        },
        null,
        2,
      );

      await s.b.adapter.writeText(manifestPath(s), text);

      return { ...s, project: unwrap(await openProject(s.b.adapter, s.project.dir)) };
    }

    it('открывается и читается без ошибок, у записей поля нет', async () => {
      const s = await legacy();
      const opened1 = unwrap(await openProject(s.b.adapter, s.project.dir));

      expect(opened1.manifest.formatVersion).toBe(1);
      expect(opened1.manifest.schemas).toHaveLength(2);

      for (const entry of opened1.manifest.schemas) {
        expect(entry.updatedAt).toBeUndefined();
      }

      const listing = unwrap(
        await listProjects(s.b.adapter, s.b.adapter.join(s.b.root, 'projects')),
      );

      expect(listing).toHaveLength(1);
      expect('manifest' in (listing[0] ?? {})).toBe(true);
      expect(unwrap(await loadSchema(s.b.adapter, opened1, s.idA)).name).toBe('Alpha');
    });

    it('после saveSchema(A) поле есть только у A; у B ключа нет, остальные ключи прежние', async () => {
      const s = await legacy();
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idA));

      unwrap(await saveSchema({ adapter: s.b.adapter, project: s.project }, model, CLOCK_3));
      const entries = await readEntries(s);

      expect(entries).toEqual([
        { id: s.idA, file: s.fileA, name: 'Alpha', updatedAt: ISO_3 },
        { id: s.idB, file: s.fileB, name: 'Beta' },
      ]);
      expect('updatedAt' in (entries[1] ?? {})).toBe(false);
      expect((await readManifest(s))['formatVersion']).toBe(1);
    });

    it('после renameSchema(B) поле есть только у B', async () => {
      const s = await legacy();

      unwrap(
        await renameSchema(
          { adapter: s.b.adapter, project: s.project },
          { schemaId: s.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );
      expect(await readEntries(s)).toEqual([
        { id: s.idA, file: s.fileA, name: 'Alpha' },
        { id: s.idB, file: s.fileB, name: 'Beta 2', updatedAt: ISO_4 },
      ]);
    });

    it('deleteSchema в таком проекте не добавляет поле оставшейся схеме', async () => {
      const s = await legacy();

      unwrap(await deleteSchema({ adapter: s.b.adapter, project: s.project }, s.idB, CLOCK_5));
      expect(await readEntries(s)).toEqual([{ id: s.idA, file: s.fileA, name: 'Alpha' }]);
    });
  });

  describe('формат записи', () => {
    it('formatVersion остаётся 1; неизвестные поля записи сохраняются, порядок ключей: id, file, name, затем по кодовым единицам', async () => {
      const s = await setup(name);

      await s.b.adapter.writeText(
        manifestPath(s),
        JSON.stringify({
          formatVersion: 1,
          id: s.project.manifest.id,
          name: 'Chat',
          createdAt: ISO_1,
          updatedAt: ISO_2,
          schemas: [
            { zeta: [1, 2], id: s.idA, color: 'red', file: s.fileA, name: 'Alpha' },
            { id: s.idB, file: s.fileB, name: 'Beta', note: 'keep', updatedAt: ISO_2 },
          ],
        }),
      );
      const reopened = unwrap(await openProject(s.b.adapter, s.project.dir));
      const model = unwrap(await loadSchema(s.b.adapter, reopened, s.idA));
      const saved = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: reopened }, model, CLOCK_3),
      );

      unwrap(
        await renameSchema(
          { adapter: s.b.adapter, project: saved },
          { schemaId: s.idB, name: 'Beta 2' },
          CLOCK_4,
        ),
      );

      const entries = await readEntries(s);

      expect(entries).toEqual([
        {
          id: s.idA,
          file: s.fileA,
          name: 'Alpha',
          color: 'red',
          zeta: [1, 2],
          updatedAt: ISO_3,
        },
        { id: s.idB, file: s.fileB, name: 'Beta 2', note: 'keep', updatedAt: ISO_4 },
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
      expect((await readManifest(s))['formatVersion']).toBe(1);
    });
  });

  describe('файл схемы не содержит даты', () => {
    it('ни после создания, сохранения, ни после переименования нет ключа updatedAt', async () => {
      const s = await setup(name);
      const model = unwrap(await loadSchema(s.b.adapter, s.project, s.idA));
      const saved = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: s.project }, model, CLOCK_3),
      );

      unwrap(
        await renameSchema(
          { adapter: s.b.adapter, project: saved },
          { schemaId: s.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );

      for (const file of [s.fileA, s.fileB]) {
        const text = await s.b.readRaw(s.b.adapter.join(s.project.dir, file));
        const parsed = json(text);

        expect('updatedAt' in parsed).toBe(false);
        expect(text).not.toContain('updatedAt');
        expect(parsed['formatVersion']).toBe(1);
      }
    });

    it('повторное сохранение той же модели при других часах даёт байт в байт тот же файл', async () => {
      const s = await setup(name);
      const model = {
        ...unwrap(await loadSchema(s.b.adapter, s.project, s.idA)),
        nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
        layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
      };
      const p1 = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: s.project }, model, CLOCK_3),
      );
      const path = s.b.adapter.join(s.project.dir, s.fileA);
      const first = await s.b.readRaw(path);

      expect(json(first)['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);
      expect(await datesOnDisk(s)).toEqual([ISO_3, ISO_2]);

      unwrap(await saveSchema({ adapter: s.b.adapter, project: p1 }, model, CLOCK_5));
      expect(await s.b.readRaw(path)).toBe(first);
      // Дата при этом сдвинулась: различие часов реально дошло до продукта.
      expect(await datesOnDisk(s)).toEqual([ISO_5, ISO_2]);
    });
  });

  describe('отказ записи project.json', () => {
    it('saveSchema: файл схемы с новыми данными, манифест и дата на диске прежние; повтор ставит дату', async () => {
      const s = await setup(name);
      const manifestBefore = await s.b.readRaw(manifestPath(s));
      const model = {
        ...unwrap(await loadSchema(s.b.adapter, s.project, s.idA)),
        nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
        layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
      };

      failWriteAt(s.faulty, 2);
      const result = await saveSchema({ adapter: s.faulty, project: s.project }, model, CLOCK_3);

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');

      expect(await s.b.readRaw(manifestPath(s))).toBe(manifestBefore);
      expect(await datesOnDisk(s)).toEqual([ISO_1, ISO_2]);
      expect((await readManifest(s))['updatedAt']).toBe(ISO_2);
      const fileText = await s.b.readRaw(s.b.adapter.join(s.project.dir, s.fileA));

      expect(json(fileText)['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);

      // Контроль: тот же вызов без отказа дату ставит.
      unwrap(await saveSchema({ adapter: s.faulty, project: s.project }, model, CLOCK_4));
      expect(await datesOnDisk(s)).toEqual([ISO_4, ISO_2]);
    });

    it('renameSchema: файл схемы откатан, манифест, имя и дата на диске прежние; повтор ставит дату', async () => {
      const s = await setup(name);
      const manifestBefore = await s.b.readRaw(manifestPath(s));
      const filePath = s.b.adapter.join(s.project.dir, s.fileA);
      const fileBefore = await s.b.readRaw(filePath);

      failWriteAt(s.faulty, 2);
      const result = await renameSchema(
        { adapter: s.faulty, project: s.project },
        { schemaId: s.idA, name: 'Alpha 2' },
        CLOCK_4,
      );

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');

      expect(await s.b.readRaw(manifestPath(s))).toBe(manifestBefore);
      expect(await s.b.readRaw(filePath)).toBe(fileBefore);
      expect(json(fileBefore)['name']).toBe('Alpha');
      expect(await datesOnDisk(s)).toEqual([ISO_1, ISO_2]);
      expect((await readEntries(s)).map((e) => e['name'])).toEqual(['Alpha', 'Beta']);

      unwrap(
        await renameSchema(
          { adapter: s.faulty, project: s.project },
          { schemaId: s.idA, name: 'Alpha 2' },
          CLOCK_4,
        ),
      );
      expect(await datesOnDisk(s)).toEqual([ISO_4, ISO_2]);
    });
  });
});
