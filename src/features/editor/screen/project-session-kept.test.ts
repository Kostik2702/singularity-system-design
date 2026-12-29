import { beforeAll, describe, expect, it } from 'vitest';
import '../../../editor/core/contract-commands';
import { i18n, initI18n } from '../../../i18n';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '../../../storage/projects';
import { unwrap } from '../../../storage/testing/results';
import { noticeText } from './errors';
import { createProjectSession } from './project-session';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** `Orders`, `Payments` and `Stock`; the files of the first two swapped before `open` is opened. */
async function swapped(open: 'Orders' | 'Stock') {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, '/p', 'Shop'));
  const ids: Record<string, string> = {};

  for (const name of ['Orders', 'Payments', 'Stock']) {
    const made = unwrap(await createSchema(storage, project, name));

    project = made.project;
    ids[name] = made.schema.id;
  }

  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => false,
    onLeave: () => {},
  });

  session.start();
  const wait = async () => {
    for (let i = 0; i < 50 && session.getSnapshot().loading; i += 1) {
      await settle();
    }
  };

  await wait();

  if (open !== 'Orders') {
    session.select(ids[open]!);

    for (let i = 0; i < 50 && session.getSnapshot().session?.schemaId !== ids[open]; i += 1) {
      await settle();
    }
  }

  const a = `${project.dir}/schemas/orders.json`;
  const b = `${project.dir}/schemas/payments.json`;
  const [textA, textB] = [await storage.readText(a), await storage.readText(b)];

  await storage.writeText(a, textB);
  await storage.writeText(b, textA);

  return { session, ids, a, state: () => session.getSnapshot() };
}

describe('the message about a kept file (SSD-790)', () => {
  beforeAll(async () => {
    await initI18n('ru');
  });

  it.each(['Orders', 'Stock'] as const)('stands after a deletion with %s open', async (open) => {
    const s = await swapped(open);

    await s.session.remove(s.ids.Orders!);

    const notice = s.state().notice;

    expect(notice).toMatchObject({ kind: 'deletedFileKept', ownerId: s.ids.Payments });
    expect(noticeText(i18n.t.bind(i18n), notice!)).toBe(
      `Схема «Orders» удалена, а файл ${s.a} оставлен: в нём лежит схема «Payments». Если схема «Payments» не открывается, верните этому файлу имя payments.json.`,
    );
    // the neighbour of the open one is the owner, and it does not open: its own refusal does not replace this
    expect(s.state().session?.schemaId).toBe(open === 'Orders' ? undefined : s.ids.Stock);
  });

  it('goes with the deletion of the owner', async () => {
    const s = await swapped('Stock');

    await s.session.remove(s.ids.Orders!);

    await s.session.remove(s.ids.Payments!);

    expect(s.state().notice).toBeNull();
  });
});
