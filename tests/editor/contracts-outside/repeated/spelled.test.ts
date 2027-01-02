// @vitest-environment node
// Files that are spelled in an unusual way and have no key twice: nothing is copied and nothing is read once more.
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanUp,
  createRoom,
  enterRoom,
  expectCopies,
  expectQuiet,
  putTheirs,
  saveTitle,
  takeJournal,
} from '@tests/editor/contracts-outside/support';
import { SPELLINGS, swap } from './files';

afterEach(cleanUp);

describe('no key is written twice', () => {
  it.each(SPELLINGS)('%s, before the entry: the write reads nothing', async (_what, file) => {
    const room = await createRoom({ file: file.spelled });

    await room.enter();
    expect(takeJournal(room)).toBe('mark read');
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe('mark write mark');
    await expectQuiet(room, 'mine');
  });

  it.each(SPELLINGS)('%s, later: read, known and not copied', async (_what, { spelled, plain }) => {
    const room = await enterRoom({ file: plain });

    await putTheirs(room, `${spelled} `);
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe('mark read mark write mark');
    await expectQuiet(room, 'mine');
  });

  it.each(SPELLINGS)('%s, with a change in it: copied as changed', async (_what, file) => {
    const room = await enterRoom({ file: file.plain });
    const theirs = swap(file.spelled, '/c1"', '/theirs"');

    await putTheirs(room, theirs);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [theirs], reasons: ['changed'], title: 'mine' });
  });
});
