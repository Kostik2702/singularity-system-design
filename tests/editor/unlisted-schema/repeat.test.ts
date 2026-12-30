import { describe, expect, it } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import {
  MANIFEST,
  ORDERS,
  enterShop,
  enterUnlisted,
  keptNotice,
  manifestWrites,
  noticeOf,
  watchNotices,
} from './room';

describe('the deletion of an unlisted schema asked for again', () => {
  it('succeeds twice with one write while the first still runs', async () => {
    const room = await enterUnlisted();
    const notices = watchNotices(room);
    const held = deferred();

    room.storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, () => held.promise);
    const first = room.session.remove(ORDERS.id);
    const second = room.session.remove(ORDERS.id);

    held.release();

    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(manifestWrites(room)).toBe(1);
    expect(noticeOf(room)).toEqual(keptNotice());
    expect(notices).toEqual(['deletedFileKept']);
  });

  it('leaves every file as it was when project.json is refused', async () => {
    const room = await enterUnlisted();
    const before = await room.folder.snap();

    room.storage.break('writeText', MANIFEST);
    const result = await room.session.remove(ORDERS.id);

    expect(result).toMatchObject({ ok: false });
    expect(noticeOf(room)).toMatchObject({ kind: 'delete' });
    expect(await room.folder.snap()).toEqual(before);
  });

  it('passes after a refused one and names the schema', async () => {
    const room = await enterUnlisted();

    room.storage.break('writeText', MANIFEST);
    await room.session.remove(ORDERS.id);
    room.storage.mend();
    const answer = room.session.remove(ORDERS.id);

    await expect(answer).resolves.toEqual({ ok: true });
    expect(noticeOf(room)).toEqual(keptNotice());
  });
});

describe('the deletion of a schema the window never had', () => {
  it('is refused and touches no file', async () => {
    const room = await enterShop();
    const before = await room.folder.snap();
    const error = { code: 'schema_not_found', schemaId: 'sch_none' };

    const result = await room.session.remove('sch_none');

    expect(result).toMatchObject({ ok: false, error });
    expect(noticeOf(room)).toMatchObject({ kind: 'delete', error });
    expect(await room.folder.snap()).toEqual(before);
  });
});
