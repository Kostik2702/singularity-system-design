// The code of a deletion is loaded when a deletion is asked for: what the session does when it does not load, and when
// the project is left while it loads.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import { start, until } from '@tests/editor/foreign-file/session-room';
import { SCHEMA_A, SCHEMA_B, SCHEMA_D } from '@tests/storage/foreign-file/support';

const chunk = { load: () => Promise.resolve() };

// A factory registered anew is asked anew: in every test the chunk loads as for the first time
beforeEach(() => {
  vi.resetModules();
  chunk.load = () => Promise.resolve();

  vi.doMock('@/storage/projects/contracts/sweep/deletion', async (importOriginal) => {
    await chunk.load();

    return importOriginal<object>();
  });
});

describe('the chunk does not load', () => {
  it('the open A stays open with its edit, the folder is as it was, the second attempt deletes', async () => {
    const room = await start();
    const before = await room.world.snap();
    const { store, persistence } = room.session.getSnapshot().session ?? expect.fail('no sheet');

    store.getState().dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'mine' } });
    chunk.load = () => Promise.reject(new Error('the chunk is not there'));

    expect(await room.remove(SCHEMA_A.id)).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(room.notice()).toMatchObject({ kind: 'delete', error: { code: 'io' } });
    expect({ list: room.list(), open: room.openId() }).toEqual({
      list: [SCHEMA_A.id, SCHEMA_B.id, SCHEMA_D.id],
      open: SCHEMA_A.id,
    });
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(await room.world.snap()).toEqual(before);

    chunk.load = () => Promise.resolve();

    expect(await room.remove(SCHEMA_A.id)).toEqual({ ok: true });
    expect(room.list()).toEqual([SCHEMA_B.id, SCHEMA_D.id]);
    expect(room.notice()).toBeNull();
  });
});

describe('the project is left while the chunk loads', () => {
  it.each(['leave', 'dispose'] as const)('%s: the deletion is carried to the end', async (way) => {
    const room = await start();

    await room.choose(SCHEMA_D.id);
    const gate = deferred();

    chunk.load = () => gate.promise;
    const removing = room.remove(SCHEMA_A.id);

    room.session[way]();
    expect(await room.world.has(SCHEMA_A.file)).toBe(true);
    gate.release();

    expect(await removing).toEqual({ ok: true });
    await until(() => expect(room.onLeave).toHaveBeenCalledTimes(way === 'leave' ? 1 : 0));
    expect(await room.world.names()).toEqual([
      'b.contracts.json',
      'b.json',
      'd.contracts.json',
      'd.json',
    ]);
    expect((await room.world.places()).map(([id]) => id)).toEqual([SCHEMA_B.id, SCHEMA_D.id]);
  });
});
