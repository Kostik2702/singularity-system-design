import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KeptFile, ProjectError } from '@/common/types/storage/project';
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

async function stage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
  const ids: string[] = [];

  for (const name of ['Orders', 'Payments']) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name));

    project = made.project;
    ids.push(made.schema.id);
  }

  const [a, b] = ids as [string, string];
  const path = (file: string) => `${project.dir}/schemas/${file}`;
  const text = (file: string) => storage.inner.readText(path(file));
  const put = (file: string, value: string) => storage.inner.writeText(path(file), value);
  const manifest = async (change: (json: { schemas: Entry[] }) => void) => {
    const at = `${project.dir}/project.json`;
    const json = JSON.parse(await storage.inner.readText(at)) as { schemas: Entry[] };

    change(json);
    await storage.inner.writeText(at, JSON.stringify(json));
  };

  return { storage, project, a, b, path, text, put, manifest };
}

type Entry = { id: string; file: string; name: string };
type Stage = Awaited<ReturnType<typeof stage>>;

/** A whole JSON with its own id whose edge points nowhere. */
const broken = (schema: string): string =>
  JSON.stringify({ ...(JSON.parse(schema) as object), edges: [{ id: 'e', from: 'x', to: 'y' }] });
const outsider = (schema: string, name: string): string =>
  JSON.stringify({ ...(JSON.parse(schema) as object), id: 'sch_stranger', name });
const contractsOf = (id: string): string => JSON.stringify({ formatVersion: 1, schemaId: id });

beforeAll(async () => {
  await initI18n('ru');
});
afterAll(async () => {
  await setLanguage('ru');
});
const told = (error: ProjectError, s: Stage) =>
  projectErrorText(i18n.t.bind(i18n), error, 'read').replaceAll(s.path('orders.json'), '<path>');

const FOREIGN =
  'В файле <path> лежит другая схема, «Payments». Похоже, файлы схем переставили или скопировали вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.';
const OUTSIDER =
  'В файле <path> лежит другая схема, «Чужая», и в этом проекте её нет. Похоже, файл заменили вне приложения. Если схема «Чужая» нужна, сохраните копию файла в другой папке. Затем верните прежний файл, например из git, и попробуйте ещё раз.';
const NOT_THIS =
  'В файле <path> лежит не эта схема. Похоже, файлы проекта переставили вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.';

describe('the file of a schema holds something else (SSD-790)', () => {
  const contents: [string, (s: Stage) => Promise<string>, string][] = [
    ['a whole schema of the project', (s) => s.text('payments.json'), FOREIGN],
    ['a broken one', async (s) => broken(await s.text('payments.json')), FOREIGN],
    ['a stranger', async (s) => outsider(await s.text('payments.json'), 'Чужая'), OUTSIDER],
    [
      'a broken stranger',
      async (s) => broken(outsider(await s.text('payments.json'), 'Чужая')),
      OUTSIDER,
    ],
    ['a nameless stranger', async (s) => outsider(await s.text('payments.json'), '  '), NOT_THIS],
    ['contracts of another', async (s) => contractsOf(s.b), NOT_THIS],
    ['its own contracts', async (s) => contractsOf(s.a), NOT_THIS],
    [
      'a copy of project.json',
      async (s) => s.storage.inner.readText(`${s.project.dir}/project.json`),
      NOT_THIS,
    ],
  ];

  it.each(contents)('opening tells of %s', async (_, content, expected) => {
    const s = await stage();

    await s.put('orders.json', await content(s));

    const result = await loadSchema(s.storage, s.project, s.a);

    if (result.ok) {
      throw new Error('opened');
    }

    expect(result.error.code).toBe('corrupt');
    expect(told(result.error, s)).toBe(expected);
  });

  it.each([
    ['not JSON', '{ no'],
    ['empty', ''],
    ['an id that cannot be decoded', '{"id":"sch_\uFFFD","nodes":[]}'],
    ['an empty id', '{"id":"","nodes":[]}'],
  ])('keeps the text of a damaged file for %s', async (_, content) => {
    const s = await stage();

    await s.put('orders.json', content);

    const result = await loadSchema(s.storage, s.project, s.a);

    if (result.ok) {
      throw new Error('opened');
    }

    expect(result.error).toEqual(
      expect.not.objectContaining({ holds: expect.anything() as unknown }),
    );
    expect(told(result.error, s)).toContain('Файл повреждён');
  });

  it('keeps the text of a damaged file for its own broken file', async () => {
    const s = await stage();

    await s.put('orders.json', broken(await s.text('orders.json')));

    const result = await loadSchema(s.storage, s.project, s.a);

    expect(result).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(result).not.toHaveProperty('error.holds');
  });

  it('takes a schema that only project.json on disk knows for one of the project', async () => {
    const s = await stage();

    await s.manifest((json) =>
      json.schemas.push({ id: 'sch_stranger', file: 'schemas/e.json', name: 'Из git' }),
    );
    await s.put('orders.json', outsider(await s.text('payments.json'), 'Чужая'));

    const result = await loadSchema(s.storage, s.project, s.a);

    expect(result).toHaveProperty('error.holds', { name: 'Из git', isListed: true });
  });

  it.each([
    [
      'a broken schema of the project',
      async (s: Stage) => broken(await s.text('payments.json')),
      FOREIGN,
    ],
    ['contracts of another', async (s: Stage) => contractsOf(s.b), NOT_THIS],
  ])('a refused renaming tells of %s', async (_, content, expected) => {
    const s = await stage();
    const lying = await content(s);

    await s.put('orders.json', lying);

    const result = await renameSchema(
      { adapter: s.storage, project: s.project },
      { schemaId: s.a, name: 'New' },
    );

    if (result.ok) {
      throw new Error('renamed');
    }

    expect(told(result.error, s)).toBe(expected);
    expect(await s.text('orders.json')).toBe(lying);
  });
});

describe('a file of a deleted schema that was kept (SSD-790)', () => {
  const remove = async (s: Stage) => {
    const kept: KeptFile[] = [];

    unwrap(
      await deleteSchema({ adapter: s.storage, project: s.project }, s.a, {
        onKept: (file) => kept.push(file),
      }),
    );

    return kept;
  };

  it.each([
    ['whole', (text: string) => text],
    ['broken', broken],
  ])('is told when it holds another schema of the project, %s', async (_, change) => {
    const s = await stage();

    await s.put('orders.json', change(await s.text('payments.json')));

    expect(await remove(s)).toEqual([
      { ownerId: s.b, owner: 'Payments', path: s.path('orders.json'), file: 'payments.json' },
    ]);
  });

  it('names the whole path when the two records are in different folders', async () => {
    const s = await stage();

    await s.put('orders.json', await s.text('payments.json'));
    await s.manifest((json) => {
      json.schemas[1]!.file = 'schemas/sub/payments.json';
    });
    await s.storage.inner.mkdir(s.path('sub'));
    await s.put('sub/payments.json', await s.text('payments.json'));

    expect((await remove(s))[0]?.file).toBe('schemas/sub/payments.json');
  });

  it('names the owner as the list shows it after the deletion, by its file when it has no name', async () => {
    const s = await stage();

    await s.put('orders.json', await s.text('payments.json'));
    await s.manifest((json) => {
      json.schemas[1]!.name = 'Renamed';
    });
    expect((await remove(s))[0]?.owner).toBe('Renamed');

    const blank = await stage();

    await blank.put('orders.json', await blank.text('payments.json'));
    await blank.manifest((json) => {
      json.schemas[1]!.name = '  ';
    });
    expect((await remove(blank))[0]?.owner).toBe('payments');
  });

  it.each<[string, (s: Stage) => Promise<unknown>]>([
    ['its own file', async () => {}],
    [
      'a stranger',
      async (s) => s.put('orders.json', outsider(await s.text('orders.json'), 'Чужая')),
    ],
    ['contracts of another', (s) => s.put('orders.json', contractsOf(s.b))],
    [
      'a schema whose record was taken out of project.json',
      async (s) => {
        await s.put('orders.json', await s.text('payments.json'));
        await s.storage.inner.remove(s.path('payments.json'));
        await s.manifest((json) => json.schemas.pop());
      },
    ],
    [
      'the file of the record of its owner',
      async (s) => {
        await s.put('orders.json', await s.text('payments.json'));
        await s.manifest((json) => {
          json.schemas.shift();
          json.schemas[0]!.file = 'schemas/orders.json';
        });
      },
    ],
  ])('is not told of %s', async (_, arrange) => {
    const s = await stage();

    await arrange(s);

    expect(await remove(s)).toEqual([]);
  });
});
