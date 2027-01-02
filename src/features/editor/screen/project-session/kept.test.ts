import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { nextTask } from '@/storage/testing/tasks';
import { noticeText } from '@/features/editor/screen/errors';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';

/** A project of `Orders`, `Payments` and `Stock` with `open` on the screen. */
async function shop(open: 'Orders' | 'Stock') {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
  const ids: Record<string, string> = {};

  for (const name of ['Orders', 'Payments', 'Stock']) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name));

    project = made.project;
    ids[name] = made.schema.id;
  }

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();
  const wait = async () => {
    for (let i = 0; i < 50 && session.getSnapshot().isLoading; i += 1) {
      await nextTask();
    }
  };

  await wait();

  if (open !== 'Orders') {
    session.select(ids[open]!);

    for (let i = 0; i < 50 && session.getSnapshot().session?.schemaId !== ids[open]; i += 1) {
      await nextTask();
    }
  }

  const first = `${project.dir}/schemas/orders.json`;
  const second = `${project.dir}/schemas/payments.json`;

  return {
    storage,
    session,
    ids,
    dir: project.dir,
    first,
    second,
    state: () => session.getSnapshot(),
  };
}

/** `shop` with the files of `Orders` and `Payments` swapped. */
async function swapped(open: 'Orders' | 'Stock') {
  const stage = await shop(open);
  const { storage, first, second } = stage;
  const [textA, textB] = [await storage.readText(first), await storage.readText(second)];

  await storage.writeText(first, textB);
  await storage.writeText(second, textA);

  return stage;
}

function shown(notice: EditorNotice | null): string {
  return notice === null ? '' : noticeText(i18n.t.bind(i18n), notice);
}

function removeNamed({ session, ids }: Awaited<ReturnType<typeof shop>>, name: string) {
  return session.remove(ids[name] ?? '');
}

describe('the message about a kept file', () => {
  beforeAll(async () => {
    await initI18n('ru');
  });

  it.each(['Orders', 'Stock'] as const)('stands after a deletion with %s open', async (open) => {
    const stage = await swapped(open);

    await stage.session.remove(stage.ids.Orders!);

    const notice = stage.state().notice;

    expect(notice).toMatchObject({ kind: 'deletedFileKept', ownerId: stage.ids.Payments });
    expect(noticeText(i18n.t.bind(i18n), notice!)).toBe(
      `Схема «Orders» удалена, а файл ${stage.first} оставлен: в нём лежит схема «Payments». Если схема «Payments» не открывается, верните этому файлу имя payments.json.`,
    );
    // The neighbour of the open one is the owner, and it does not open: its own refusal does not replace this
    expect(stage.state().session?.schemaId).toBe(open === 'Orders' ? undefined : stage.ids.Stock);
  });

  it('goes with the deletion of the owner', async () => {
    const stage = await shop('Stock');

    await stage.storage.writeText(stage.first, await stage.storage.readText(stage.second));
    await stage.session.remove(stage.ids.Orders!);

    await stage.session.remove(stage.ids.Payments!);

    expect(stage.state().notice).toBeNull();
  });

  it('gives way to the message about the second file kept', async () => {
    const stage = await swapped('Stock');

    await removeNamed(stage, 'Orders');

    await removeNamed(stage, 'Payments');

    expect(shown(stage.state().notice)).toBe(
      `Схема «Payments» удалена, а файл ${stage.second} оставлен: в нём лежит другая схема, «Orders», и в этом проекте её нет.`,
    );
  });
});

const FOREIGN = JSON.stringify({ formatVersion: 1, id: 'sch_z', name: 'Чужая', nodes: [] });

const WORDS = [
  [
    'ru',
    (path: string) =>
      `Схема «Orders» удалена, а файл ${path} оставлен: в нём лежит другая схема, «Чужая», и в этом проекте её нет.`,
  ],
  [
    'en',
    (path: string) =>
      `The diagram “Orders” was deleted, but the file ${path} was kept: it holds another diagram, “Чужая”, which is not in this project.`,
  ],
  [
    'uk',
    (path: string) =>
      `Схему «Orders» видалено, а файл ${path} залишено: у ньому лежить інша схема, «Чужая», і в цьому проєкті її немає.`,
  ],
] as const;

describe('the message about a kept sheet of a schema that is not in the project', () => {
  beforeAll(async () => {
    await initI18n('ru');
  });

  afterAll(() => setLanguage('ru'));

  it.each(['orders.json', 'orders.contracts.json'])(
    'stands in three languages, the sheet lying at %s',
    async (file) => {
      const stage = await shop('Stock');
      const path = `${stage.dir}/schemas/${file}`;

      await stage.storage.writeText(path, FOREIGN);

      await removeNamed(stage, 'Orders');

      for (const [language, words] of WORDS) {
        await setLanguage(language);
        expect(shown(stage.state().notice)).toBe(words(path));
      }

      expect(stage.state().notice?.kind).toBe('deletedFileKept');
      expect(await stage.storage.readText(path)).toBe(FOREIGN);
    },
  );
});
