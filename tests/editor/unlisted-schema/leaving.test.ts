import { describe, expect, it, vi } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import { shop } from '@tests/storage/foreign-file/support';
import {
  MANIFEST,
  ORDERS,
  PAYMENTS,
  begin,
  enterUnlisted,
  noticeOf,
  openId,
  until,
  watchNotices,
} from './room';

/** The deletion of the unlisted schema has reached the disk and is held there. */
async function holdRemoval() {
  const room = await enterUnlisted();
  const held = deferred();
  const reached = vi.fn();

  room.storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, () => {
    reached();

    return held.promise;
  });

  const removed = room.session.remove(ORDERS.id);

  await until(() => expect(reached).toHaveBeenCalled());

  return { room, removed, release: held.release };
}

describe('the way out taken while an unlisted schema is being deleted', () => {
  it('waits for the answer of the deletion and its message', async () => {
    const { room, removed, release } = await holdRemoval();
    const notices = watchNotices(room);

    room.session.leave();
    expect(room.onLeave).not.toHaveBeenCalled();
    release();

    await expect(removed).resolves.toEqual({ ok: true });
    await until(() => expect(room.onLeave).toHaveBeenCalledTimes(1));
    expect(notices).toEqual(['deletedFileKept']);
  });

  it('does not lose the answer when the screen is closed under it', async () => {
    const { room, removed, release } = await holdRemoval();

    room.session.dispose();
    release();

    await expect(removed).resolves.toEqual({ ok: true });
    expect((await room.folder.entries()).map((entry) => entry.id)).not.toContain(ORDERS.id);
  });

  it('shows no message in the project opened next', async () => {
    const { room, removed, release } = await holdRemoval();

    room.session.dispose();
    const next = await begin(await shop());

    release();
    await expect(removed).resolves.toEqual({ ok: true });
    await until(() => expect(openId(next)).toBe(ORDERS.id));

    expect(noticeOf(next)).toBeNull();
    expect(await next.folder.fileOf(PAYMENTS.id)).toBe(PAYMENTS.file);
  });
});
