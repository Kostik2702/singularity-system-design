// @vitest-environment node
// A session over a real folder: the open schema is X, `e1` is its edge, `e2` lies in the contracts file and not in the
// sheet.
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BACKUP,
  BOTH,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  createCall,
  fileOf,
  expectKeptOnce,
  latin,
  createRoom,
  sheetOf,
  sweepRooms,
  waitUntil,
} from './room';
import type { Edges, Room } from './room';

afterEach(sweepRooms);

/** Entered with the lying edge read and `e1` edited, not saved yet. */
async function editedRoom(options: Parameters<typeof createRoom>[0] = {}): Promise<Room> {
  const room = await createRoom(options);

  await room.enter();
  expect(room.phase()).toBe('ready');
  room.title('mine');

  return room;
}

const OLD = latin(fileOf(BOTH));

/** The bar about the only copy: the file was changed outside, and no contracts of other edges are named. */
async function changedBar(room: Room) {
  const [name] = await room.copyNames();

  return { kind: 'contractsAside', path: room.world.path(name ?? ''), isChanged: true };
}

/** Z is renamed in the window, so the window looks at project.json and learns that X is gone. */
async function looksRound(room: Room) {
  expect(await room.session.rename(SCHEMA_Z.id, 'Z two')).toEqual({ ok: true });
}

describe('the first write lays a copy and shows the bar, the second does neither', () => {
  const GONE: Edges = { e1: [createCall('c1')], e9: [createCall('c9')] };
  const FROM: [string, () => Promise<Room>, Edges][] = [
    [
      'the branch of git that is open lacks e2, the contracts are in no commit',
      async () => {
        const room = await createRoom({
          first: async ({ dir, put }) => {
            const git = (...args: string[]) =>
              execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
                cwd: dir,
                stdio: 'pipe',
                env: {
                  ...process.env,
                  GIT_CONFIG_GLOBAL: '/dev/null',
                  GIT_CONFIG_SYSTEM: '/dev/null',
                },
              }).toString();

            await put('.gitignore', '*.contracts.json\n');
            git('init', '-q', '-b', 'main');
            git('add', '-A');
            git('commit', '-qm', 'without e2');
            git('checkout', '-qb', 'feature');
            await put(SCHEMA_X.file, sheetOf(['e1', 'e2']));
            git('commit', '-qam', 'e2');
            git('checkout', '-q', 'main');
            expect(git('status', '--porcelain')).toBe('');
          },
        });

        await room.enter();

        return room;
      },
      BOTH,
    ],
    [
      'e2 was added outside to both files while the window was open, before the view was entered',
      async () => {
        const room = await createRoom({ file: { e1: [createCall('c1')] } });

        await room.world.put(SCHEMA_X.file, sheetOf(['e1', 'e2']));
        await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
        await room.enter();

        return room;
      },
      BOTH,
    ],
    [
      'e2 was deleted in the application in the session before',
      async () => {
        const room = await createRoom({ sheet: ['e1', 'e2'] });

        room.remove('e2');
        await room.save();
        expect(room.status()).toBe('saved');
        expect(await room.disk()).toBe(OLD);
        await room.restart();
        await room.enter();

        return room;
      },
      BOTH,
    ],
    [
      'e2 led to a note and was dropped when the schema was opened',
      async () => {
        const room = await createRoom({ note: 'e2' });

        expect(room.editor().schema.edges.map((edge) => edge.id)).toEqual(['e1']);
        await room.enter();

        return room;
      },
      BOTH,
    ],
    [
      'between two entries the file was changed: another lying edge instead of e2',
      async () => {
        const room = await createRoom();

        await room.enter();
        room.leave();
        await room.world.put(CONTRACTS_PATH_X, fileOf(GONE));
        await room.enter();

        return room;
      },
      GONE,
    ],
    [
      'the first read was cancelled half-way by leaving the view',
      async () => {
        const room = await createRoom();
        let go = () => {};
        const gate = new Promise<void>((resolve) => {
          go = resolve;
        });

        room.calls.before('readText', CONTRACTS_PATH_X, () => gate);
        const first = room.enter();

        await waitUntil(() =>
          expect(room.onContractsPath()).toEqual([
            `fileMark ${CONTRACTS_PATH_X}`,
            `readText ${CONTRACTS_PATH_X}`,
          ]),
        );
        room.leave();
        go();
        await first;
        expect(room.phase()).toBe('unloaded');
        await room.enter();

        return room;
      },
      BOTH,
    ],
    [
      'the file was damaged, was mended outside, "Try again"',
      async () => {
        const room = await createRoom({ file: '{"formatVersion":1,' });

        await room.enter();
        expect(room.phase()).toBe('blocked');
        await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
        await room.open().contracts.retry();

        return room;
      },
      BOTH,
    ],
  ];

  it.each(FROM)('%s', async (_what, prepare, lay) => {
    const room = await prepare();

    expect(room.phase()).toBe('ready');
    const was = latin(fileOf(lay));

    expect(await room.disk()).toBe(was);
    room.title('mine');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was, titles: { e1: ['mine'] } });
    room.title('again');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was, titles: { e1: ['again'] } });
  });
});

describe('what lies on the disk at the moment of the write is copied', () => {
  it('the file was replaced, e2 is still in it: the copy is the new file', async () => {
    const room = await editedRoom();
    // A BOM, CRLF and a key the application does not know: the copy is bytes, not a document written anew
    const theirs = `\uFEFF${fileOf({ e1: [createCall('c1', 'theirs')], e2: [createCall('c2', 'new')] }, SCHEMA_X.id, { 'x-team': 'ї' }).replaceAll('\n', '\r\n')}`;

    await room.world.put(CONTRACTS_PATH_X, theirs);
    await room.save();
    await expectKeptOnce(room, { was: latin(theirs), titles: { e1: ['mine'] } });
  });

  it('the file was replaced, e2 is not in it any more: the bar says it was changed, not that e2 is lost', async () => {
    const room = await editedRoom();
    const theirs = fileOf({ e1: [createCall('c1', 'theirs')] });

    await room.world.put(CONTRACTS_PATH_X, theirs);
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([latin(theirs)]);
    expect(room.shown).toEqual([await changedBar(room)]);
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it('the file was replaced, only e2 is gone from it: nothing is lost, no copy, no bar', async () => {
    const room = await editedRoom();

    await room.world.put(CONTRACTS_PATH_X, fileOf({ e1: [createCall('c1')] }));
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([]);
    expect(room.shown).toEqual([]);
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it('project.json gave the schema another file name: the copy is of the file that is written', async () => {
    const room = await editedRoom();
    const MOVED_CONTRACTS_PATH = 'schemas/moved.contracts.json';
    const theirs = fileOf({ ...BOTH, e2: [createCall('c2', 'in the new place')] });

    await room.world.move(SCHEMA_X.file, 'schemas/moved.json');
    await room.world.remove(CONTRACTS_PATH_X);
    await room.world.put(MOVED_CONTRACTS_PATH, theirs);
    await room.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
      ),
    );
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, {
      was: latin(theirs),
      titles: { e1: ['mine'] },
      relativePath: MOVED_CONTRACTS_PATH,
    });
    expect((await room.copyNames())[0]).toMatch(/^schemas\/moved\.contracts\./);
    expect(await room.world.has(CONTRACTS_PATH_X)).toBe(false);
  });
});

describe('the copy cannot be made, the file is whole', () => {
  it.each([
    ['the read of the contracts file', 'readBytes', CONTRACTS_PATH_X],
    ['the list of the folder', 'list', 'schemas'],
    ['the write of the copy', 'writeBytes', BACKUP],
  ] as const)('%s fails', async (_what, op, file) => {
    const room = await editedRoom();

    room.calls.failNext(op, file);
    await room.save();
    expect(await room.disk()).toBe(OLD);
    expect(await room.copies()).toEqual([]);
    expect(room.status()).toBe('error');
    expect(room.error()).toBe('io');
    expect(room.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(room.bars()).toEqual([]);
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
  });
});

describe('one loss is one copy and one bar', () => {
  const again = async (room: Room) => {
    room.title('again');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['again'] } });
  };

  it('the view was left and entered again in the middle of the write', async () => {
    const room = await editedRoom();
    let back: Promise<void> | undefined;

    room.calls.before('writeText', CONTRACTS_PATH_X, () => {
      room.leave();
      back = room.enter();
    });

    await room.save();
    expect(back).toBeDefined();
    await back;
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
    await again(room);
  });

  it('the copy is there, the contracts failed: the bar waits for the write that passes', async () => {
    const room = await editedRoom();

    room.calls.failNext('writeText', CONTRACTS_PATH_X);
    await room.save();
    expect(room.status()).toBe('error');
    expect(await room.copies()).toEqual([OLD]);
    expect(await room.disk()).toBe(OLD);
    expect(room.bars()).toEqual([]);
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
    await again(room);
  });

  it.each([
    ['the read of project.json before the mark', 'readText'],
    ['the write of project.json', 'writeText'],
  ] as const)('the contracts are there, %s failed: the bar comes with the error', async (_, op) => {
    const room = await editedRoom();

    room.calls.before('writeText', CONTRACTS_PATH_X, () => room.calls.failNext(op, 'project.json'));
    await room.save();
    expect(room.status()).toBe('error');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
    await again(room);
  });

  it('autosave, another schema was chosen in the middle of the write: the bar is over that one', async () => {
    const room = await editedRoom({ autosave: true });

    room.calls.before('writeText', CONTRACTS_PATH_X, () => room.session.select(SCHEMA_Z.id));
    void room.open().persistence.save();
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    expect(await room.copies()).toEqual([OLD]);
    await waitUntil(() => expect(room.bars()).toHaveLength(1));
    expect(room.notice()).toMatchObject({ kind: 'contractsAside', hasDropped: true });
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
    room.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_X.id));
    await room.enter();
    await again(room);
  });
});

describe('a refusal and the return of the schema do not call the copy off', () => {
  it('the write was refused: another schema lay in the place of the sheet; it came back', async () => {
    const room = await editedRoom();
    const sheet = await room.world.get(SCHEMA_X.file);

    await room.world.put(SCHEMA_X.file, sheetOf(['e1'], 'sch_other'));
    await room.save();
    expect(room.status()).toBe('error');
    expect(room.error()).toBe('schema_mismatch');
    expect(await room.disk()).toBe(OLD);
    expect(await room.copies()).toEqual([]);
    await room.world.put(SCHEMA_X.file, sheet);
    room.title('again');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['again'] } });
  });

  it('the sheet was gone and came back, "Save" left both files as they lay', async () => {
    const room = await createRoom();

    await room.enter();
    const sheet = await room.world.get(SCHEMA_X.file);

    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await room.world.remove(SCHEMA_X.file);
    await looksRound(room);
    await room.world.put(SCHEMA_X.file, sheet);
    const from = room.calls.log.length;

    await room.save();
    expect(room.status()).toBe('saved');
    // The window looked at the file with e2 and left it
    expect(room.onContractsPath(from)).toContain(`readBytes ${CONTRACTS_PATH_X}`);
    expect(await room.disk()).toBe(OLD);
    expect(await room.world.get(SCHEMA_X.file)).toBe(sheet);
    expect(await room.copies()).toEqual([]);
    room.title('mine');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
  });

  it('e2 came with the files that were brought back, "Save" left them as they lay', async () => {
    const room = await createRoom({ file: { e1: [createCall('c1')] } });

    await room.enter();
    const sheet = await room.world.get(SCHEMA_X.file);

    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await room.world.remove(SCHEMA_X.file);
    await room.world.remove(CONTRACTS_PATH_X);
    await looksRound(room);
    await room.world.put(SCHEMA_X.file, sheet);
    await room.world.put(CONTRACTS_PATH_X, fileOf(BOTH));
    const from = room.calls.log.length;

    await room.save();
    expect(room.status()).toBe('saved');
    expect(room.onContractsPath(from)).toContain(`readBytes ${CONTRACTS_PATH_X}`);
    expect(await room.disk()).toBe(OLD);
    expect(await room.copies()).toEqual([]);
    room.title('mine');
    await room.save();
    expect(room.status()).toBe('saved');
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['mine'] } });
  });
});

describe('the copy was put back in its place while the window was open', () => {
  it.each([
    ['the view was not left', ['e1'], () => {}],
    [
      'the view was left and entered again',
      ['e1'],
      async (room: Room) => {
        room.leave();
        await room.enter();
      },
    ],
    [
      'another edge of this session with contracts was deleted between the edits',
      ['e1', 'e3'],
      (room: Room) => room.remove('e3'),
    ],
  ] as const)('%s', async (_what, sheet, more) => {
    const lay = sheet.length === 2 ? { ...BOTH, e3: [createCall('c3')] } : BOTH;
    const room = await editedRoom({ sheet, file: lay });

    await room.save();
    expect(await room.copies()).toEqual([latin(fileOf(lay))]);
    const [copy] = await room.copyNames();

    await room.world.move(copy!, CONTRACTS_PATH_X);
    expect(await room.copies()).toEqual([]);
    await more(room);
    room.title('last');
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([latin(fileOf(lay))]);
    expect(room.bars()).toHaveLength(2);
    expect(room.notice()).toEqual({
      kind: 'contractsAside',
      path: room.world.path((await room.copyNames())[0]!),
      hasDropped: true,
    });
    expect((await room.titles()).e1).toEqual(['last']);
    expect(Object.keys(await room.titles())).not.toContain('e2');
  });
});

describe('an edge deleted in this session is not a lying one', () => {
  const OWN: Edges = { e1: [createCall('c1')], e3: [createCall('c3')] };
  const expectQuietSave = async (room: Room, relativePath = CONTRACTS_PATH_X) => {
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([]);
    expect(room.bars()).toEqual([]);
    expect((await room.titles(relativePath)).e1).toEqual(['mine']);
  };

  /** `e3` is deleted, the write was refused for another schema in the place of the sheet, the sheet is back. */
  const refusedRoom = async () => {
    const room = await createRoom({ sheet: ['e1', 'e3'], file: OWN });

    await room.enter();
    room.remove('e3');
    room.title('first');
    const sheet = await room.world.get(SCHEMA_X.file);

    await room.world.put(SCHEMA_X.file, sheetOf(['e1'], 'sch_other'));
    await room.save();
    expect(room.error()).toBe('schema_mismatch');
    await room.world.put(SCHEMA_X.file, sheet);
    room.title('mine');

    return room;
  };

  it('the write before was refused, the file is what it was: written with no look at it', async () => {
    const room = await refusedRoom();
    const from = room.calls.log.length;

    await room.save();
    expect(room.onContractsPath(from)).toEqual([
      `fileMark ${CONTRACTS_PATH_X}`,
      `writeText ${CONTRACTS_PATH_X}`,
      `fileMark ${CONTRACTS_PATH_X}`,
    ]);
    await expectQuietSave(room);
  });

  it('the write before was refused, the same file was put anew: it is read, nothing is copied', async () => {
    const room = await refusedRoom();

    await room.world.put(CONTRACTS_PATH_X, fileOf(OWN));
    const from = room.calls.log.length;

    await room.save();
    expect(room.onContractsPath(from)).toEqual([
      `fileMark ${CONTRACTS_PATH_X}`,
      `readBytes ${CONTRACTS_PATH_X}`,
      `fileMark ${CONTRACTS_PATH_X}`,
      `writeText ${CONTRACTS_PATH_X}`,
      `fileMark ${CONTRACTS_PATH_X}`,
    ]);
    await expectQuietSave(room);
  });

  it('the write before was refused, the file with it was changed: the copy is of a changed file', async () => {
    const room = await refusedRoom();
    const theirs = fileOf({ ...OWN, e1: [createCall('c1', 'theirs')] });

    await room.world.put(CONTRACTS_PATH_X, theirs);
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.copies()).toEqual([latin(theirs)]);
    expect(room.shown).toEqual([await changedBar(room)]);
    expect((await room.titles()).e1).toEqual(['mine']);
  });

  it('the schema got another file name together with its contracts', async () => {
    const room = await createRoom({ sheet: ['e1', 'e3'], file: OWN });

    await room.enter();
    room.remove('e3');
    await room.world.move(SCHEMA_X.file, 'schemas/moved.json');
    await room.world.move(CONTRACTS_PATH_X, 'schemas/moved.contracts.json');
    await room.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
      ),
    );
    room.title('mine');
    await room.save();
    expect(room.onContractsPath()).toContain('readBytes schemas/moved.contracts.json');
    await expectQuietSave(room, 'schemas/moved.contracts.json');
  });
});

interface Journalled {
  options: Parameters<typeof createRoom>[0];
  act: (room: Room) => Promise<void>;
  journal: string[];
}

describe('nothing to erase: no copy, no bar, no read more', () => {
  const MARK = `fileMark ${CONTRACTS_PATH_X}`;
  const READ = `readText ${CONTRACTS_PATH_X}`;
  const WRITE = `writeText ${CONTRACTS_PATH_X}`;
  const ENTER = [MARK, READ];
  /** The mark is asked right before the write and right after it. */
  const SAVE = [MARK, WRITE, MARK];
  const edit = async (room: Room, title: string) => {
    room.title(title);
    await room.save();
    expect(room.status()).toBe('saved');
    expect(await room.titles()).toMatchObject({ e1: [title] });
  };

  it.each<[string, Journalled]>([
    [
      'every edge of the file is in the sheet: two edits',
      {
        options: { sheet: ['e1', 'e2'] },
        act: async (room) => {
          await room.enter();
          await edit(room, 'mine');
          await edit(room, 'again');
        },
        journal: [...ENTER, ...SAVE, ...SAVE],
      },
    ],
    [
      'the list of the lying edge is empty',
      {
        options: { file: { e1: [createCall('c1')], e2: [] } },
        act: async (room) => {
          await room.enter();
          await edit(room, 'mine');
        },
        journal: [...ENTER, ...SAVE],
      },
    ],
    [
      'e2 is deleted before the view is entered',
      {
        options: { sheet: ['e1', 'e2'] },
        act: async (room) => {
          room.remove('e2');
          await room.enter();
          await edit(room, 'mine');
        },
        journal: [...ENTER, ...SAVE],
      },
    ],
    [
      'e2 is deleted after the view is entered',
      {
        options: { sheet: ['e1', 'e2'] },
        act: async (room) => {
          await room.enter();
          room.remove('e2');
          await edit(room, 'mine');
        },
        journal: [...ENTER, ...SAVE],
      },
    ],
    [
      'a lying edge, the contracts are only looked at and exported',
      {
        options: {},
        act: async (room) => {
          await room.enter();
          room.leave();
          expect(await room.open().contracts.readForExport()).toMatchObject({ ok: true });
          await room.save();
          expect(await room.disk()).toBe(OLD);
        },
        journal: [...ENTER, READ],
      },
    ],
  ])('%s', async (_what, { options, act, journal }) => {
    const room = await createRoom(options);

    await act(room);
    expect(room.onContractsPath()).toEqual(journal);
    expect(await room.copies()).toEqual([]);
    expect(room.shown).toEqual([]);
  });

  it('a lying edge: the first write adds a read, a list and a copy, those after it add nothing', async () => {
    const room = await createRoom();

    await room.enter();
    await edit(room, 'one');
    await edit(room, 'two');
    await edit(room, 'three');
    const LOOK = `readBytes ${CONTRACTS_PATH_X}`;

    expect(room.onContractsPath()).toEqual([
      ...ENTER,
      ...[MARK, LOOK, 'list schemas', `writeBytes ${BACKUP}`, ...SAVE],
      ...SAVE,
      ...SAVE,
    ]);
  });
});

describe('what lies in the place of the file is not of this schema: the write is refused', () => {
  it.each([
    [
      'contracts of X of a newer format',
      fileOf(BOTH, SCHEMA_X.id, { formatVersion: 99 }),
      'newer_version',
    ],
    ['contracts of another schema of the project', fileOf(BOTH, SCHEMA_Z.id), 'schema_mismatch'],
  ])('%s', async (_what, theirs, code) => {
    const room = await editedRoom();

    await room.world.put(CONTRACTS_PATH_X, theirs);
    await room.save();
    expect(await room.disk()).toBe(latin(theirs));
    expect(await room.copies()).toEqual([]);
    expect(room.bars()).toEqual([]);
    expect(room.status()).toBe('error');
    expect(room.error()).toBe(code);
    expect(room.open().persistence.hasUnsavedChanges()).toBe(true);
    const phase = room.editor().contracts;

    expect(phase.kind === 'ready' && phase.doc.edges.e1).toMatchObject([{ title: 'mine' }]);
  });
});

interface Failure {
  fail: ((room: Room) => void) | null;
  after: object;
  copies: number;
  bars: number;
}

describe('an edge is turned round while a lying edge is in the file', () => {
  const FULL = [
    `readBytes ${CONTRACTS_PATH_X}`,
    `writeBytes ${BACKUP}`,
    `writeText ${CONTRACTS_PATH_X}`,
    'writeText project.json',
    `writeText ${SCHEMA_X.file}`,
    'writeText project.json',
  ];
  const halves = async (room: Room) => {
    const sheet = JSON.parse(await room.world.get(SCHEMA_X.file)) as {
      edges: { from: { node: string } }[];
    };
    const doc = JSON.parse(await room.world.get(CONTRACTS_PATH_X)) as {
      edges: { e1: { responsibility: object }[] };
    };

    return { from: sheet.edges[0]!.from.node, side: doc.edges.e1[0]!.responsibility };
  };

  const WAS = { from: 'n_1', side: { from: 'A' } };
  const TURNED = { from: 'n_2', side: { to: 'A' } };

  it.each<[string, Failure]>([
    ['nothing', { fail: null, after: TURNED, copies: 1, bars: 1 }],
    [
      'the copy',
      { fail: (room) => room.calls.failNext('writeBytes', BACKUP), after: WAS, copies: 0, bars: 0 },
    ],
    [
      'the contracts',
      {
        fail: (room) => room.calls.failNext('writeText', CONTRACTS_PATH_X),
        after: WAS,
        copies: 1,
        bars: 0,
      },
    ],
    [
      'project.json after the contracts',
      {
        fail: (room) =>
          room.calls.before('writeText', CONTRACTS_PATH_X, () =>
            room.calls.failNext('writeText', 'project.json'),
          ),
        after: { ...WAS, side: TURNED.side },
        copies: 1,
        bars: 1,
      },
    ],
    [
      'the sheet',
      {
        fail: (room) => room.calls.failNext('writeText', SCHEMA_X.file),
        after: { ...WAS, side: TURNED.side },
        copies: 1,
        bars: 1,
      },
    ],
  ])('fails: %s', async (_what, { fail, after, copies, bars }) => {
    const room = await createRoom();

    await room
      .open()
      .contracts.withContracts(() => room.dispatch({ type: 'reverseEdge', id: 'e1' }));
    const from = room.calls.log.length;

    fail?.(room);
    await room.save();
    expect(await halves(room)).toEqual(after);
    expect(await room.copies()).toEqual(Array(copies).fill(OLD));
    expect(room.bars()).toHaveLength(bars);
    expect(room.status()).toBe(fail === null ? 'saved' : 'error');

    if (fail === null) {
      expect(
        room.calls.log
          .slice(from)
          .filter((call) => /^write/.test(call) || call === `readBytes ${CONTRACTS_PATH_X}`),
      ).toEqual(FULL);
    }

    await room.save();
    expect(room.status()).toBe('saved');
    expect(await halves(room)).toEqual(TURNED);
    await expectKeptOnce(room, { was: OLD, titles: { e1: ['c1'] } });
  });
});
