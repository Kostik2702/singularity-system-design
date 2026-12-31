// @vitest-environment node
// One copy for every version that is written over, and what the entries, the exits and the reversal change in it.
import { afterEach, describe, expect, it } from 'vitest';
import { guardedWindow } from '@tests/editor/reverse-edge/leave-wait/window-close';
import { waitUntil } from '@tests/editor/stale-project/orphan/room';
import {
  CONTRACTS_PATH_X,
  COPY_PATH,
  NEWER,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  WITH_ORPHAN,
  addContract,
  cleanUp,
  createRoom,
  enterRoom,
  expectCopies,
  fileOf,
  latin,
  putCopyBack,
  putTheirs,
  reverse,
  saveTitle,
  seenOf,
  sourceOfEdge,
  theirs,
} from './support';
import type { Edges, Room } from './support';

afterEach(cleanUp);

describe('one version written over is one copy', () => {
  it('six autosaves after it, then the same version is put back', async () => {
    const room = await enterRoom({ autosave: true });
    const autosaved = async (title: string) => {
      room.title(title);
      await waitUntil(async () => expect(await room.titles()).toEqual({ e1: [title] }));
      await waitUntil(() => expect(room.status()).toBe('saved'));
    };

    await putTheirs(room);

    for (const title of ['1', '2', '3', '4', '5', '6']) {
      await autosaved(title);
    }

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: '6' });
    await putTheirs(room);
    await autosaved('7');

    const { copies, bars } = await seenOf(room);

    expect(copies).toEqual([latin(theirs()), latin(theirs())]);
    expect(bars).toHaveLength(2);
    const paths = room.bars().map((bar) => bar.path);

    expect(new Set(paths).size).toBe(2);
  }, 30_000);

  it('versions the window read or wrote before the last one are copied when they come back', async () => {
    const room = await enterRoom();

    await saveTitle(room, 'one');
    const first = await room.world.get(CONTRACTS_PATH_X);

    await saveTitle(room, 'two');
    await putTheirs(room, fileOf(OWN));
    await saveTitle(room, 'three');
    await expectCopies(room, { files: [fileOf(OWN)], reasons: ['changed'], title: 'three' });
    await putTheirs(room, first);
    await saveTitle(room, 'four');

    await expectCopies(room, {
      files: [fileOf(OWN), first],
      reasons: ['changed', 'changed'],
      title: 'four',
    });
  });
});

describe('a file that was left as it is', () => {
  const OTHER = theirs('left');

  it.each<[string, { file: Edges; comes: string | null; reason: string }]>([
    ['another version', { file: OWN, comes: OTHER, reason: 'changed' }],
    [
      'another version, the one read had more edges',
      { file: WITH_ORPHAN, comes: OTHER, reason: 'changed' },
    ],
    [
      'the very file with contracts of an edge that is not there',
      { file: WITH_ORPHAN, comes: null, reason: 'dropped edges' },
    ],
  ])('%s is copied by the first edit', async (_what, { file, comes, reason }) => {
    const room = await enterRoom({ file });
    const sheet = await room.world.get(SCHEMA_X.file);
    const lies = comes ?? fileOf(file);

    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await room.world.remove(SCHEMA_X.file);
    expect(await room.session.rename(SCHEMA_Z.id, 'Z two')).toEqual({ ok: true });
    await room.world.put(SCHEMA_X.file, sheet);

    if (comes !== null) {
      await putTheirs(room, comes);
    }

    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.disk()).toBe(latin(lies));
    expect(await seenOf(room)).toEqual({ copies: [], bars: [], named: [] });
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [lies], reasons: [reason], title: 'mine' });
  });

  it('"Start over" over a mended file: the file is copied, and once more when it is put back', async () => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    room.leave();
    await putTheirs(room, '{"formatVersion":1,');
    await room.enter();
    expect(room.phase()).toBe('blocked');
    await putTheirs(room, OTHER);
    await room.open().contracts.startOver();
    expect(await room.copies()).toEqual([latin(OTHER)]);
    const bars = room.bars().length;

    await putCopyBack(room);
    addContract(room);
    await room.save();

    expect(await room.copies()).toEqual([latin(OTHER)]);
    expect(room.bars().slice(bars)).toEqual([
      {
        kind: 'contractsAside',
        path: room.world.path((await room.copyNames())[0] ?? ''),
        isChanged: true,
      },
    ]);
  });
});

describe('an edge turned round lands whole or not at all', () => {
  it.each([
    [
      'a newer version lies there',
      { lies: NEWER, broken: null, comes: fileOf(OWN), copies: [] as string[] },
    ],
    ['the copy fails', { lies: theirs(), broken: COPY_PATH, comes: null, copies: [theirs()] }],
  ])('%s', async (_what, { lies, broken, comes, copies }) => {
    const room = await enterRoom();
    const sheet = await room.disk(SCHEMA_X.file);

    await putTheirs(room, lies);

    if (broken !== null) {
      room.calls.failNext('writeBytes', broken);
    }

    await reverse(room);
    await room.save();
    expect(room.status()).toBe('error');
    expect({ sheet: await room.disk(SCHEMA_X.file), file: await room.disk() }).toEqual({
      sheet,
      file: latin(lies),
    });

    if (comes !== null) {
      await putTheirs(room, comes);
    }

    await room.save();

    expect(room.status()).toBe('saved');
    expect(await sourceOfEdge(room)).toBe('n_2');
    expect(await room.disk()).not.toBe(latin(fileOf(OWN)));
    expect(await room.copies()).toEqual(copies.map(latin));
  });

  it('from the diagram, with no entry into the view: a change after the read is copied', async () => {
    const room = await createRoom({ file: OWN });

    await reverse(room);
    await putTheirs(room);
    await room.save();

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'c1' });
    expect(await sourceOfEdge(room)).toBe('n_2');
  });
});

describe('the person leaves right after the edit', () => {
  async function editedOver() {
    const room = await enterRoom({ autosave: true });

    await putTheirs(room);
    room.title('mine');

    return room;
  }

  async function expectWritten(room: Room) {
    await waitUntil(async () => expect(await room.titles()).toEqual({ e1: ['mine'] }));
    expect(await room.copies()).toEqual([latin(theirs())]);
  }

  it('the window is closed: no question, no bar', async () => {
    const room = await editedOver();
    const { closeWindow, windowAsked } = guardedWindow(room.session, { autosave: true });
    const request = closeWindow();

    await waitUntil(() => expect(request.state).toBe('closed'));

    await expectWritten(room);
    expect(windowAsked.filter((kind) => kind === 'unsaved')).toEqual([]);
  });

  it('to the list of projects: no error', async () => {
    const room = await editedOver();

    room.session.leave();
    await expectWritten(room);

    // The bar may stand for the moment the screen is still there; nothing else is said
    expect(room.shown.filter((notice) => notice.kind !== 'contractsAside')).toEqual([]);
  });

  it('to another diagram: the bar stands over it', async () => {
    const room = await editedOver();

    room.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    await waitUntil(() => expect(room.bars()).toHaveLength(1));

    await expectWritten(room);
    expect(await seenOf(room)).toEqual({
      copies: [latin(theirs())],
      bars: ['changed'],
      named: [latin(theirs())],
    });
    expect(room.notice()).toMatchObject({ kind: 'contractsAside', isChanged: true });
  });
});
