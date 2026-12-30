import { describe, expect, it } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import { shop } from '@tests/storage/foreign-file/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  MANIFEST,
  ORDERS,
  PAYMENTS,
  begin,
  enterShop,
  keptNotice,
  listedIds,
  noticeOf,
  putPaymentsOverOrders,
  saveContractsEdit,
  unlistOrders,
  until,
} from './room';

function renameOutside(folder: World, name: string): Promise<void> {
  return folder.edit((entries) =>
    entries.map((entry) => (entry.id === ORDERS.id ? { ...entry, name } : entry)),
  );
}

describe('the name in the message after a renaming past the window', () => {
  it('is the new one when the window had read it before the schema left the list', async () => {
    const room = await enterShop();

    await renameOutside(room.folder, 'Заявки');
    await saveContractsEdit(room, 'first');
    await unlistOrders(room);
    await putPaymentsOverOrders(room.folder);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice('Заявки'));
  });

  it('is the one the window knows when it had not read the new one', async () => {
    const room = await enterShop();

    await renameOutside(room.folder, 'Заявки');
    await putPaymentsOverOrders(room.folder);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice('Заказы'));
  });

  it('is the new one when a write that stood before the deletion brought it', async () => {
    const room = await enterShop();
    const held = deferred();

    await renameOutside(room.folder, 'Заявки');
    await putPaymentsOverOrders(room.folder);
    room.storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, () => held.promise);
    const saved = saveContractsEdit(room);

    await until(() =>
      expect(room.storage.log.some((call) => call.path.endsWith(MANIFEST))).toBe(true),
    );
    const removed = room.session.remove(ORDERS.id);

    held.release();
    await saved;

    await expect(removed).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice('Заявки'));
  });
});

describe('an unlisted schema with a blank name', () => {
  it.each([
    ['empty', ''],
    ['of spaces', '   '],
  ])('is deleted with the message when the name is %s', async (_name, name) => {
    const room = await enterShop();

    await renameOutside(room.folder, name);
    await saveContractsEdit(room, 'first');
    await unlistOrders(room);
    await putPaymentsOverOrders(room.folder);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toMatchObject({ kind: 'deletedFileKept', ownerId: PAYMENTS.id });
  });
});

describe('an unlisted schema that was the only one', () => {
  it('is deleted from an empty list, and the message names it', async () => {
    const folder = await shop([ORDERS]);
    const room = await begin(folder, (storage) =>
      storage.before({ op: 'readText', ends: ORDERS.file, nth: 1 }, async () => {
        await folder.edit(() => []);
        await folder.remove(ORDERS.file);
      }),
    );

    await until(() => expect(room.session.getSnapshot().isLoading).toBe(false));
    expect(listedIds(room)).toEqual([]);
    const { id, file, name } = PAYMENTS;
    const otherShop = await shop();
    const content = await otherShop.get(file);

    await folder.put(file, content);
    await folder.put(ORDERS.file, content);
    await folder.edit(() => [{ id, file, name }]);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice());
    expect(listedIds(room)).toEqual([PAYMENTS.id]);
  });
});
