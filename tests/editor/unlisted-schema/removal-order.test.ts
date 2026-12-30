// What the session has already done about a deleted schema while it still sees to the contracts of the open one.
import { describe, expect, it } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import {
  MANIFEST,
  ORDERS,
  PAYMENTS,
  STOCK,
  STOCK_CONTRACTS,
  dropEntry,
  enterUnlisted,
  noticeOf,
  until,
} from './room';

describe('a deletion that brings the open schema back to the list', () => {
  it('has dropped the message about the deleted schema before the contracts are seen to', async () => {
    const room = await enterUnlisted();
    const held = deferred();
    let isReached = false;

    room.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, () =>
      dropEntry(room.folder, STOCK.id),
    );

    room.storage.before({ op: 'readBytes', ends: STOCK_CONTRACTS, nth: 1 }, async () => {
      isReached = true;
      await held.promise;
    });

    // the second deletion waits its turn behind the first one, so it keeps the message of the first
    const first = room.session.remove(ORDERS.id);
    const second = room.session.remove(PAYMENTS.id);

    await until(() => expect(isReached).toBe(true));
    const noticeDuringWait = noticeOf(room);

    held.release();

    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(noticeDuringWait).toBeNull();
  });
});
