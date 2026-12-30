import { describe, expect, it } from 'vitest';
import { deferred, drain } from '@/features/app-context/test-support';
import { shop } from '@tests/storage/foreign-file/support';
import {
  ORDERS,
  PAYMENTS,
  STOCK,
  STOCK_CONTRACTS,
  begin,
  choose,
  dropEntry,
  enterShop,
  enterUnlisted,
  keptNotice,
  listedIds,
  noticeOf,
  openId,
  putPaymentsOverOrders,
  refuseManifestOnce,
  until,
  watchNotices,
} from './room';

describe('a schema that left the list before its deletion', () => {
  it('is deleted, and the message names it', async () => {
    const room = await enterUnlisted();

    const answer = room.session.remove(ORDERS.id);

    await expect(answer).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice());
    expect(room.session.getSnapshot().isBusy).toBe(false);
    expect(openId(room)).toBe(STOCK.id);
  });

  it('is named when a refused renaming took it off the list just before', async () => {
    const room = await enterShop();
    const held = deferred();
    const listsAtRefusal: string[][] = [];

    await dropEntry(room.folder, ORDERS.id);
    await putPaymentsOverOrders(room.folder);

    room.session.subscribe(() => {
      if (noticeOf(room)?.kind === 'rename') {
        listsAtRefusal.push(listedIds(room));
      }
    });

    refuseManifestOnce(room.storage, held.promise);
    const renamed = room.session.rename(STOCK.id, 'Склад 2');
    const removed = room.session.remove(ORDERS.id);

    held.release();

    expect(await renamed).toMatchObject({ ok: false });
    await expect(removed).resolves.toEqual({ ok: true });
    expect(listsAtRefusal[0]).toEqual([PAYMENTS.id, STOCK.id]);
    expect(noticeOf(room)).toEqual(keptNotice());
  });

  it('gives the open schema its contracts back with its record', async () => {
    const room = await enterUnlisted();
    const contracts = await room.folder.get(STOCK_CONTRACTS);

    await dropEntry(room.folder, STOCK.id);
    await room.folder.remove(STOCK_CONTRACTS);

    const answer = room.session.remove(ORDERS.id);

    await expect(answer).resolves.toEqual({ ok: true });
    expect(await room.folder.fileOf(STOCK.id)).toBe(STOCK.file);
    expect(contracts).toContain('edited');
    expect(await room.folder.has(STOCK_CONTRACTS)).toBe(true);
    expect(JSON.parse(await room.folder.get(STOCK_CONTRACTS))).toEqual(JSON.parse(contracts));
    expect(noticeOf(room)).toEqual(keptNotice());
  });
});

describe('a schema that left the list while the sheet still waited for it', () => {
  it('gives the sheet to the next one, and its late file is not told of', async () => {
    const held = deferred();
    const room = await begin(await shop(), (storage) =>
      storage.before({ op: 'readText', ends: ORDERS.file, nth: 1 }, () => held.promise),
    );
    const notices = watchNotices(room);

    await until(() =>
      expect(room.storage.log.some((call) => call.path.endsWith(ORDERS.file))).toBe(true),
    );
    await dropEntry(room.folder, ORDERS.id);
    await putPaymentsOverOrders(room.folder);
    refuseManifestOnce(room.storage);
    await room.session.rename(STOCK.id, 'Склад 2');
    expect(listedIds(room)).toEqual([PAYMENTS.id, STOCK.id]);

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    held.release();
    await drain();

    expect(openId(room)).toBe(PAYMENTS.id);
    expect(noticeOf(room)).toEqual(keptNotice());
    expect(notices).not.toContain('load');
  });
});

describe('the window after such a deletion', () => {
  async function workOn() {
    const room = await enterUnlisted();

    await expect(room.session.remove(ORDERS.id)).resolves.toEqual({ ok: true });
    const renamed = await room.session.rename(STOCK.id, 'Склад 2');

    await choose(room, PAYMENTS.id);

    return { room, renamed };
  }

  it('renames and opens the others', async () => {
    const { room, renamed } = await workOn();

    expect(renamed).toEqual({ ok: true });
    expect(openId(room)).toBe(PAYMENTS.id);
    expect((await room.folder.entries()).map((entry) => entry.name)).toEqual(['Оплата', 'Склад 2']);
  });

  it('does not show the deleted one when the project is opened again', async () => {
    const { room } = await workOn();

    room.session.dispose();
    const again = await begin(room.folder);

    await until(() => expect(openId(again)).toBe(PAYMENTS.id));
    const { schemas } = again.session.getSnapshot().project.manifest;

    expect(schemas.map((entry) => entry.name)).toEqual(['Оплата', 'Склад 2']);
  });
});
