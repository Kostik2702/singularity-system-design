import { beforeAll, describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { i18n, initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { nextTask } from '@/storage/testing/tasks';
import { noticeText } from '@/features/editor/screen/errors';
import { createProjectSession } from '@/features/editor/screen/project-session';

/** `Orders`, `Payments` and `Stock`; the files of the first two swapped before `open` is opened. */
async function swapped(open: 'Orders' | 'Stock') {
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
  const [textA, textB] = [await storage.readText(first), await storage.readText(second)];

  await storage.writeText(first, textB);
  await storage.writeText(second, textA);

  return { session, ids, firstPath: first, state: () => session.getSnapshot() };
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
      `Схема «Orders» удалена, а файл ${stage.firstPath} оставлен: в нём лежит схема «Payments». Если схема «Payments» не открывается, верните этому файлу имя payments.json.`,
    );
    // The neighbour of the open one is the owner, and it does not open: its own refusal does not replace this
    expect(stage.state().session?.schemaId).toBe(open === 'Orders' ? undefined : stage.ids.Stock);
  });

  it('goes with the deletion of the owner', async () => {
    const stage = await swapped('Stock');

    await stage.session.remove(stage.ids.Orders!);

    await stage.session.remove(stage.ids.Payments!);

    expect(stage.state().notice).toBeNull();
  });
});
