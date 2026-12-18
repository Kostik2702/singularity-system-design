// The fake `remove_entry` repeats the refusal of the Rust command on a key that is `emptyOnly` in another spelling
// (SSD-430, remove_entry.rs `misspells`), so a test that sends such a key cannot pass on a fake that removes the folder.
import { beforeEach, describe, expect, it } from 'vitest';
import { fake, ipc } from './fake-plugin-fs';

describe('fake remove_entry: the key that is emptyOnly in another spelling', () => {
  beforeEach(() => {
    fake.reset();
  });

  it.each(['EmptyOnly', 'empty_only', 'empty-only', 'EMPTYONLY'])(
    '%s: BadRequest, nothing is removed',
    async (spelling) => {
      await expect(ipc.invoke('remove_entry', { path: '/work', [spelling]: true })).rejects.toBe(
        'emptyOnly must be spelled exactly emptyOnly',
      );
      expect(fake.names('/')).toContain('work');
    },
  );

  it('emptyOnly as it is: as before (a full folder is not_empty and stays, an empty one goes)', async () => {
    await ipc.invoke('write_file_atomic', new Uint8Array([1]), {
      headers: { path: '%2Fwork%2Ff' },
    });
    await expect(
      ipc.invoke('remove_entry', { path: '/work', emptyOnly: true }),
    ).rejects.toMatchObject({
      code: 'not_empty',
    });
    expect(fake.names('/work')).toEqual(['f']);
    await ipc.invoke('remove_entry', { path: '/work/f' });
    await ipc.invoke('remove_entry', { path: '/work', emptyOnly: true });
    expect(fake.names('/')).not.toContain('work');
  });

  it.each(['emptyOnly ', 'ｅmptyOnly', 'émptyOnly', 'empty.Only', 'empty Only', 'empty__Only_x'])(
    '%j is not a double: no refusal for that reason, the key is ignored and the whole removal happens',
    async (notDouble) => {
      await ipc.invoke('remove_entry', { path: '/work', [notDouble]: true });
      expect(fake.names('/')).not.toContain('work');
    },
  );
});
