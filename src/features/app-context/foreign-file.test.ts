import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KeptFile, ProjectError } from '@/common/types/storage/projects/project';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadSchema,
  renameSchema,
} from '@/storage/projects';
import { projectErrorText } from './project-error-text';

async function createStage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
  const ids: string[] = [];

  for (const name of ['Orders', 'Payments']) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name));

    project = made.project;
    ids.push(made.schema.id);
  }

  const [first, second] = ids as [string, string];
  const path = (file: string) => `${project.dir}/schemas/${file}`;
  const text = (file: string) => storage.inner.readText(path(file));
  const put = (file: string, value: string) => storage.inner.writeText(path(file), value);
  const manifest = async (change: (json: { schemas: Entry[] }) => void) => {
    const at = `${project.dir}/project.json`;
    const json = JSON.parse(await storage.inner.readText(at)) as { schemas: Entry[] };

    change(json);
    await storage.inner.writeText(at, JSON.stringify(json));
  };

  return { storage, project, firstId: first, secondId: second, path, text, put, manifest };
}

interface Entry {
  id: string;
  file: string;
  name: string;
}

type Stage = Awaited<ReturnType<typeof createStage>>;

/** A whole JSON with its own id whose edge points nowhere. */
function broken(schema: string): string {
  return JSON.stringify({
    ...(JSON.parse(schema) as object),
    edges: [{ id: 'e', from: 'x', to: 'y' }],
  });
}

function outsider(schema: string, name: string): string {
  return JSON.stringify({ ...(JSON.parse(schema) as object), id: 'sch_stranger', name });
}

function contractsOf(id: string): string {
  return JSON.stringify({ formatVersion: 1, schemaId: id });
}

beforeAll(async () => {
  await initI18n('ru');
});

afterAll(async () => {
  await setLanguage('ru');
});

function told(error: ProjectError, stage: Stage) {
  return projectErrorText(i18n.t.bind(i18n), error, 'read').replaceAll(
    stage.path('orders.json'),
    '<path>',
  );
}

const FOREIGN =
  'В файле <path> лежит другая схема, «Payments». Похоже, файлы схем переставили или скопировали вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.';
const OUTSIDER =
  'В файле <path> лежит другая схема, «Чужая», и в этом проекте её нет. Похоже, файл заменили вне приложения. Если схема «Чужая» нужна, сохраните копию файла в другой папке. Затем верните прежний файл, например из git, и попробуйте ещё раз.';
const NOT_THIS =
  'В файле <path> лежит не эта схема. Похоже, файлы проекта переставили вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.';

describe('the file of a schema holds something else', () => {
  const contents: [string, (stage: Stage) => Promise<string>, string][] = [
    ['a whole schema of the project', (stage) => stage.text('payments.json'), FOREIGN],
    ['a broken one', async (stage) => broken(await stage.text('payments.json')), FOREIGN],
    ['a stranger', async (stage) => outsider(await stage.text('payments.json'), 'Чужая'), OUTSIDER],
    [
      'a broken stranger',
      async (stage) => broken(outsider(await stage.text('payments.json'), 'Чужая')),
      OUTSIDER,
    ],
    [
      'a nameless stranger',
      async (stage) => outsider(await stage.text('payments.json'), '  '),
      NOT_THIS,
    ],
    ['contracts of another', async (stage) => contractsOf(stage.secondId), NOT_THIS],
    ['its own contracts', async (stage) => contractsOf(stage.firstId), NOT_THIS],
    [
      'a copy of project.json',
      async (stage) => stage.storage.inner.readText(`${stage.project.dir}/project.json`),
      NOT_THIS,
    ],
  ];

  it.each(contents)('opening tells of %s', async (_, content, expected) => {
    const stage = await createStage();

    await stage.put('orders.json', await content(stage));

    const result = await loadSchema(stage.storage, stage.project, stage.firstId);

    if (result.ok) {
      throw new Error('opened');
    }

    expect(result.error.code).toBe('corrupt');
    expect(told(result.error, stage)).toBe(expected);
  });

  it.each([
    ['not JSON', '{ no'],
    ['empty', ''],
    ['an id that cannot be decoded', '{"id":"sch_\uFFFD","nodes":[]}'],
    ['an empty id', '{"id":"","nodes":[]}'],
  ])('keeps the text of a damaged file for %s', async (_, content) => {
    const stage = await createStage();

    await stage.put('orders.json', content);

    const result = await loadSchema(stage.storage, stage.project, stage.firstId);

    if (result.ok) {
      throw new Error('opened');
    }

    expect(result.error).toEqual(
      expect.not.objectContaining({ holds: expect.anything() as unknown }),
    );
    expect(told(result.error, stage)).toContain('Файл повреждён');
  });

  it('keeps the text of a damaged file for its own broken file', async () => {
    const stage = await createStage();

    await stage.put('orders.json', broken(await stage.text('orders.json')));

    const result = await loadSchema(stage.storage, stage.project, stage.firstId);

    expect(result).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(result).not.toHaveProperty('error.holds');
  });

  it('takes a schema that only project.json on disk knows for one of the project', async () => {
    const stage = await createStage();

    await stage.manifest((json) =>
      json.schemas.push({ id: 'sch_stranger', file: 'schemas/e.json', name: 'Из git' }),
    );
    await stage.put('orders.json', outsider(await stage.text('payments.json'), 'Чужая'));

    const result = await loadSchema(stage.storage, stage.project, stage.firstId);

    expect(result).toHaveProperty('error.holds', { name: 'Из git', isListed: true });
  });

  it.each([
    [
      'a broken schema of the project',
      async (stage: Stage) => broken(await stage.text('payments.json')),
      FOREIGN,
    ],
    ['contracts of another', async (stage: Stage) => contractsOf(stage.secondId), NOT_THIS],
  ])('a refused renaming tells of %s', async (_, content, expected) => {
    const stage = await createStage();
    const lying = await content(stage);

    await stage.put('orders.json', lying);

    const result = await renameSchema(
      { adapter: stage.storage, project: stage.project },
      { schemaId: stage.firstId, name: 'New' },
    );

    if (result.ok) {
      throw new Error('renamed');
    }

    expect(told(result.error, stage)).toBe(expected);
    expect(await stage.text('orders.json')).toBe(lying);
  });
});

describe('a file of a deleted schema that was kept', () => {
  const remove = async (stage: Stage) => {
    const kept: KeptFile[] = [];

    unwrap(
      await deleteSchema({ adapter: stage.storage, project: stage.project }, stage.firstId, {
        onKept: (file) => kept.push(file),
      }),
    );

    return kept;
  };

  it.each([
    ['whole', (text: string) => text],
    ['broken', broken],
  ])('is told when it holds another schema of the project, %s', async (_, change) => {
    const stage = await createStage();

    await stage.put('orders.json', change(await stage.text('payments.json')));

    expect(await remove(stage)).toEqual([
      {
        ownerId: stage.secondId,
        owner: 'Payments',
        path: stage.path('orders.json'),
        file: 'payments.json',
      },
    ]);
  });

  it('names the whole path when the two records are in different folders', async () => {
    const stage = await createStage();

    await stage.put('orders.json', await stage.text('payments.json'));

    await stage.manifest((json) => {
      json.schemas[1]!.file = 'schemas/sub/payments.json';
    });

    await stage.storage.inner.mkdir(stage.path('sub'));
    await stage.put('sub/payments.json', await stage.text('payments.json'));

    expect((await remove(stage))[0]?.file).toBe('schemas/sub/payments.json');
  });

  it('names the owner as the list shows it after the deletion, by its file when it has no name', async () => {
    const stage = await createStage();

    await stage.put('orders.json', await stage.text('payments.json'));

    await stage.manifest((json) => {
      json.schemas[1]!.name = 'Renamed';
    });

    expect((await remove(stage))[0]?.owner).toBe('Renamed');

    const blank = await createStage();

    await blank.put('orders.json', await blank.text('payments.json'));

    await blank.manifest((json) => {
      json.schemas[1]!.name = '  ';
    });

    expect((await remove(blank))[0]?.owner).toBe('payments');
  });

  it.each<[string, (stage: Stage) => Promise<unknown>]>([
    ['its own file', async () => {}],
    ['contracts of another', (stage) => stage.put('orders.json', contractsOf(stage.secondId))],
    [
      'the file of the record of its owner',
      async (stage) => {
        await stage.put('orders.json', await stage.text('payments.json'));

        await stage.manifest((json) => {
          json.schemas.shift();
          json.schemas[0]!.file = 'schemas/orders.json';
        });
      },
    ],
  ])('is not told of %s', async (_, arrange) => {
    const stage = await createStage();

    await arrange(stage);

    expect(await remove(stage)).toEqual([]);
  });

  it.each([
    [
      'a stranger',
      {
        owner: 'Чужая',
        ownerIdOf: () => 'sch_stranger',
        arrange: async (stage: Stage) =>
          stage.put('orders.json', outsider(await stage.text('orders.json'), 'Чужая')),
      },
    ],
    [
      'a schema whose record was taken out of project.json',
      {
        owner: 'Payments',
        ownerIdOf: (stage: Stage) => stage.secondId,
        arrange: async (stage: Stage) => {
          await stage.put('orders.json', await stage.text('payments.json'));
          await stage.storage.inner.remove(stage.path('payments.json'));
          await stage.manifest((json) => json.schemas.pop());
        },
      },
    ],
  ])('is told of %s, with no file name to give back', async (_, { owner, ownerIdOf, arrange }) => {
    const stage = await createStage();

    await arrange(stage);

    const kept = await remove(stage);

    expect(kept).toStrictEqual([
      { ownerId: ownerIdOf(stage), owner, path: stage.path('orders.json') },
    ]);
  });
});
