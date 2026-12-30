// SSD-952 (tester): a way out chosen with a button held on the sheet, through the session. X is open; Y and Beta are the
// other schemas. Expectations come from FR-1…FR-5 and the scenarios S-3, S-5…S-8 of the ticket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { DIR } from '@tests/editor/reopen/support';
import { A, CONTRACTS_PATH_X, calm, createWorld, type World } from './support';
import { mountMouse, type Mouse } from './sheet-press';

let mouse: Mouse;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mouse = mountMouse();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // the watch of the pointer is one for all the sessions of the file
  await mouse.down('header');
  await mouse.up();
});

async function inFile(world: World, file = CONTRACTS_PATH_X.file) {
  return ((await world.files.json(file)) as { nodes: { name: string }[] }).nodes.map(
    (node) => node.name,
  );
}

function onSheet(world: World) {
  return Object.values(world.now().session!.store.getState().schema.nodes).map((node) => node.name);
}

function readsOfY(world: World) {
  return world.calls().filter((call) => /^read/.test(call) && call.endsWith('y.json'));
}

/** The sheet takes the end of the gesture: it is open and not shown as unavailable. */
function isLive(world: World): boolean {
  return world.open() === 'X' && (!world.now().isBusy || world.now().isUnlocked === true);
}

/** Nothing is left behind by the wait: the operation is over and the sheet is as usual. */
function free(world: World) {
  expect([world.now().isBusy, world.now().isUnlocked === true]).toEqual([false, false]);
}

/** The end of the gesture; a sheet that is not there takes nothing. */
function drop(world: World, name = 'moved') {
  return () => {
    if (isLive(world)) {
      world.addNode(name);
    }
  };
}

describe('S-3: every write of X after the release is refused', () => {
  it('X stays with the change, the question names the reason, Y is not read', async () => {
    const world = await createWorld();
    const before = await inFile(world);

    world.disk.before = (op, path, stage) => {
      if (stage === 'call' && op === 'writeText' && path.endsWith(CONTRACTS_PATH_X.file)) {
        throw new StorageError('io', 'refused', { path });
      }
    };

    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    expect(world.now().leaveQuestion).toBeNull();
    await mouse.up({ drop: drop(world) });
    await calm();

    expect(world.open()).toBe('X');
    expect(onSheet(world)).toContain('moved');
    expect(world.now().leaveQuestion?.name).toBe('X');
    expect(world.now().leaveQuestion?.error).not.toBeNull();
    expect(await inFile(world)).toEqual(before);
    expect(readsOfY(world)).toEqual([]);

    world.disk.before = null;
    world.session.answerLeave('save');
    await calm();
    expect(world.open()).toBe('Y');
    expect(await inFile(world)).toContain('moved');
    free(world);
  });
});

describe('S-5: the release ends the wait, not the time and not another button', () => {
  const held = async () => {
    const world = await createWorld();

    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    expect(isLive(world)).toBe(true);

    return world;
  };

  const arrived = async (world: World) => {
    await calm();
    expect(world.open()).toBe('Y');
    expect(await inFile(world)).toContain('moved');
    free(world);
  };

  it.each([1_100, 5_000, 600_000])('held still for %i ms', async (ms) => {
    const world = await createWorld();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    void mouse.down('node');
    await vi.advanceTimersByTimeAsync(1);
    world.session.select(A.id);
    await vi.advanceTimersByTimeAsync(ms);
    expect(isLive(world)).toBe(true);
    vi.useRealTimers();
    mouse.move();
    await mouse.up({ drop: drop(world) });
    await arrived(world);
  });

  it('the right one pressed too and let go first', async () => {
    const world = await held();

    await mouse.down('node', 'right');
    await mouse.up({ button: 'right' });
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world) });
    await arrived(world);
  });

  it('the right one pressed too and let go last', async () => {
    const world = await held();

    await mouse.down('node', 'right');
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(world.open()).toBe('X');
    await mouse.up({ button: 'right' });
    await arrived(world);
  });

  it.each(['list', 'header', 'inspector'] as const)(
    'the right one pressed over the %s before the choice',
    async (place) => {
      const world = await createWorld();

      await mouse.down('node');
      await mouse.down(place, 'right');
      world.session.select(A.id);
      await calm();
      expect(isLive(world)).toBe(true);
      mouse.move('node');
      await mouse.up({ button: 'right' });
      await calm();
      expect(isLive(world)).toBe(true);
      await mouse.up({ drop: drop(world) });
      await arrived(world);
    },
  );

  it('a release that never came: the first move without a button', async () => {
    const world = await held();

    mouse.lose();
    await calm();
    expect(world.open()).toBe('X');
    mouse.move();
    await calm();
    expect(world.open()).toBe('Y');
    free(world);
  });

  it('let go and pressed again at once: the second press is waited for too', async () => {
    const world = await held();

    void mouse.up({ drop: drop(world) });
    await mouse.down('node');
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world, 'second') });
    await arrived(world);
    expect(await inFile(world)).toContain('second');
  });
});

describe('S-6: the question about earlier changes, the node still in hand', () => {
  const asked = async () => {
    const world = await createWorld({ autosave: false });

    world.addNode('earlier');
    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    expect(world.now().leaveQuestion?.name).toBe('X');

    return world;
  };

  it('"Save" takes the end of the gesture with it', async () => {
    const world = await asked();

    world.session.answerLeave('save');
    await calm();
    expect(isLive(world)).toBe(true);
    expect(world.disk.writes()).toBe(0);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect([world.open(), world.now().leaveQuestion]).toEqual(['Y', null]);
    expect(await inFile(world)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(world);
  });
  it('"Do not save" gives the end of the gesture up too', async () => {
    const world = await asked();
    const before = await inFile(world);

    world.session.answerLeave('discard');
    await calm();
    await mouse.up({ drop: drop(world) });
    await calm();
    expect([world.open(), world.now().leaveQuestion]).toEqual(['Y', null]);
    expect(await inFile(world)).toEqual(before);
    expect(world.disk.writesOf(CONTRACTS_PATH_X.file)).toBe(0);
    free(world);
  });
  it('"Cancel" leaves X with both', async () => {
    const world = await asked();

    world.session.answerLeave('cancel');
    await calm();
    await mouse.up({ drop: drop(world) });
    await calm();
    expect([world.open(), world.now().leaveQuestion]).toEqual(['X', null]);
    expect(onSheet(world)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    expect(world.disk.writes()).toBe(0);
    free(world);
  });
});

describe('S-7: another choice while the node is held', () => {
  const choices: [what: string, choose: (world: World) => void, end: string][] = [
    ['the same again', (world: World) => world.session.select(A.id), 'Y'],
    ['the third one', (world: World) => world.session.select(world.entryB.id), 'Beta'],
    ['the open one', (world: World) => world.session.select(CONTRACTS_PATH_X.id), 'X'],
    ['the projects', (world: World) => world.session.leave(), 'projects'],
    [
      'Y gets another name',
      (world: World) => {
        void world.session.rename(A.id, 'Zed');
      },
      'Zed',
    ],
  ];

  it.each(choices)('%s', async (_, choose, end) => {
    const world = await createWorld();

    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    choose(world);
    await calm();
    expect(isLive(world)).toBe(true);
    expect(world.onLeave).not.toHaveBeenCalled();
    await mouse.up({ drop: drop(world) });
    await calm();

    if (end === 'projects') {
      expect(world.onLeave).toHaveBeenCalledTimes(1);
    } else {
      expect(world.open()).toBe(end);
      expect(world.onLeave).not.toHaveBeenCalled();
    }

    expect(world.now().leaveQuestion).toBeNull();
    expect(world.now().notice).toBeNull();
    expect(await inFile(world)).toContain('moved');
    free(world);
  });
});

describe('S-8: the way out meets another work with the disk', () => {
  it('an earlier change of X is being written', async () => {
    const world = await createWorld();

    world.addNode('earlier');
    const gate = world.stop('writeText', CONTRACTS_PATH_X.file);

    void world.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);
    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    gate.release();
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(world.open()).toBe('Y');
    expect(await inFile(world)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(world);
  });
  it('another schema is being renamed', async () => {
    const world = await createWorld();

    await mouse.down('node');
    const gate = world.stop('writeText', 'project.json');

    void world.session.rename(world.entryB.id, 'Zed');
    await calm();
    expect(gate.reached()).toBe(true);
    world.session.select(A.id);
    gate.release();
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(world.open()).toBe('Y');
    expect(await world.onDisk()).toContain('Zed');
    expect(await inFile(world)).toContain('moved');
    free(world);
  });
  it('another program has taken X off the list and removed its file', async () => {
    const world = await createWorld();
    const list = world.disk.inner.join(DIR, 'project.json');
    const manifest = JSON.parse(await world.disk.inner.readText(list)) as {
      schemas: { id: string }[];
    };

    manifest.schemas = manifest.schemas.filter((schema) => schema.id !== CONTRACTS_PATH_X.id);
    await world.disk.inner.writeText(list, JSON.stringify(manifest));
    await world.disk.inner.remove(world.disk.inner.join(DIR, CONTRACTS_PATH_X.file));
    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(world.open()).toBe('Y');
    const kept = (await world.files.manifest()).schemas.filter(
      (listedEntry) => listedEntry.name === 'X',
    );

    expect(kept).toHaveLength(1);
    expect(await inFile(world, kept[0]!.file)).toContain('moved');
    // the window "brought back" names it
    expect(world.now().returned).toEqual([kept[0]!.id]);
    free(world);
  });
});

describe('beside the scenarios', () => {
  it.each(['header', 'list', 'inspector', 'window'] as const)(
    'a button held on the %s keeps nobody',
    async (place) => {
      const world = await createWorld();

      world.addNode('earlier');
      await mouse.down(place);
      world.session.select(A.id);
      await calm();
      expect(world.open()).toBe('Y');
      expect(await inFile(world)).toContain('earlier');
      free(world);
      await mouse.up();
    },
  );
  it('the sheet is closed again as soon as the button is up', async () => {
    const world = await createWorld();

    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    const gate = world.stop('writeText', CONTRACTS_PATH_X.file);

    await mouse.up({ drop: drop(world) });
    await calm();
    expect(gate.reached()).toBe(true);
    expect([world.open(), world.now().isBusy, world.now().isUnlocked === true]).toEqual([
      'X',
      true,
      false,
    ]);
    gate.release();
    await calm();
    expect(world.open()).toBe('Y');
    free(world);
  });
  it('the window is closed during the wait: it goes after the release, with the change', async () => {
    const world = await createWorld();

    await mouse.down('node');
    world.session.select(A.id);
    await calm();
    const closing = world.close();

    await calm();
    expect(closing.done()).toBe(false);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(closing.done()).toBe(true);
    expect(await inFile(world)).toContain('moved');
  });
});

// The way out decides anew at the release: what a key has started during the wait is waited for (FR-5 of SSD-822).
describe('a write started during the wait', () => {
  const ways = ['Y', 'projects'] as const;
  const begun = async (autosave: boolean, to: (typeof ways)[number]) => {
    const world = await createWorld({ autosave });

    await mouse.down('pane');

    if (to === 'Y') {
      world.session.select(A.id);
    } else {
      world.session.leave();
    }

    await calm();
    world.addNode('by a key');
    const gate = world.stop('writeText', CONTRACTS_PATH_X.file);

    void world.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);

    return {
      world,
      gate,
      gone: () => (to === 'Y' ? world.open() === 'Y' : world.onLeave.mock.calls.length > 0),
    };
  };

  const cases = [true, false].flatMap((autosave) => ways.map((to) => [autosave, to] as const));

  it.each(cases)('it passes: autosave %s, %s', async (autosave, to) => {
    const { world, gate, gone } = await begun(autosave, to);

    await mouse.up();
    await calm();
    expect([world.now().leaveQuestion, gone()]).toEqual([null, false]);
    gate.release();
    await calm();
    expect([world.now().leaveQuestion, gone()]).toEqual([null, true]);
    expect(await inFile(world)).toContain('by a key');
    expect(world.disk.writesOf(CONTRACTS_PATH_X.file)).toBe(1);
    free(world);
  });
  it.each(cases)('every write is refused: autosave %s, %s', async (autosave, to) => {
    const { world, gate, gone } = await begun(autosave, to);
    const before = await inFile(world);

    await mouse.up();
    await calm();
    expect([world.now().leaveQuestion, gone()]).toEqual([null, false]);
    world.disk.failOn('writeText', CONTRACTS_PATH_X.file);
    gate.fail();
    await calm();
    expect([world.open(), gone()]).toEqual(['X', false]);
    expect(world.now().leaveQuestion?.name).toBe('X');
    expect(world.now().leaveQuestion?.error).not.toBeNull();
    expect(onSheet(world)).toContain('by a key');
    expect(await inFile(world)).toEqual(before);
    world.disk.mend();
    world.session.answerLeave('save');
    await calm();
    expect(gone()).toBe(true);
    expect(await inFile(world)).toContain('by a key');
    free(world);
  });
  it('the gesture ends while it runs: both changes are on the disk, nothing is asked', async () => {
    const { world, gate, gone } = await begun(false, 'Y');

    await mouse.up({ drop: drop(world) });
    await calm();
    gate.release();
    await calm();
    expect([world.now().leaveQuestion, gone()]).toEqual([null, true]);
    expect(await inFile(world)).toEqual(expect.arrayContaining(['by a key', 'moved']));
    free(world);
  });
  it('it is over before the gesture ends: the question is about the gesture only', async () => {
    const { world, gate, gone } = await begun(false, 'Y');

    gate.release();
    await calm();
    expect(isLive(world)).toBe(true);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect([world.now().leaveQuestion?.name, gone()]).toEqual(['X', false]);
    expect(await inFile(world)).toContain('by a key');
    expect(await inFile(world)).not.toContain('moved');
  });
  it('"Save" is the answer about earlier changes, then a write is started', async () => {
    const world = await createWorld({ autosave: false });

    world.addNode('earlier');
    await mouse.down('pane');
    world.session.select(A.id);
    await calm();
    world.session.answerLeave('save');
    await calm();
    const gate = world.stop('writeText', CONTRACTS_PATH_X.file);

    void world.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);
    await mouse.up({ drop: drop(world) });
    await calm();
    expect(world.open()).toBe('X');
    gate.release();
    await calm();
    expect([world.open(), world.now().leaveQuestion, world.now().notice]).toEqual([
      'Y',
      null,
      null,
    ]);
    expect(await inFile(world)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(world);
  });
});

// NFR-2: a creation and a renaming keep their own rule (SSD-382, SSD-878). They are written at once, whatever is pressed;
// the end waits for the release of the press that confirmed them, 1 s at most when the mouse stands still. SSD-958: a
// creation confirmed by a key waits for a button held on the sheet without a limit.
describe('NFR-2: a name is confirmed, the button is held on the node and never let go', () => {
  const acts: [what: string, name: string, act: (world: World) => Promise<unknown>][] = [
    ['a creation', 'Zulu', (world) => world.session.create('Zulu')],
    [
      'a renaming of the open one',
      'Zed',
      (world) => world.session.rename(CONTRACTS_PATH_X.id, 'Zed'),
    ],
    ['a renaming of another one', 'Zed', (world) => world.session.rename(A.id, 'Zed')],
  ];
  const by = ['the press itself', 'Enter'] as const;

  it.each(acts.flatMap(([what, name, act]) => by.map((how) => [what, how, name, act] as const)))(
    '%s by %s',
    async (what, how, name, act) => {
      const world = await createWorld();

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      void mouse.down('node');

      // Enter comes in a later task than the press
      if (how === 'Enter') {
        await vi.advanceTimersByTimeAsync(50);
      }

      const end = vi.fn();

      void act(world).then(end);
      await vi.advanceTimersByTimeAsync(500);
      expect(mouse.held()).toBe(true);
      const entry = (await world.files.manifest()).schemas.find(
        (listedEntry) => listedEntry.name === name,
      );

      expect(entry).toBeDefined();
      expect(await world.files.json(entry!.file)).toMatchObject({ name });

      if (how === 'the press itself') {
        expect(world.now().isBusy).toBe(true);
      }

      await vi.advanceTimersByTimeAsync(600);
      expect(mouse.held()).toBe(true);

      // SSD-958, G-7: a creation confirmed by a key shows the new schema at the release only, however late
      if (what === 'a creation' && how === 'Enter') {
        await vi.advanceTimersByTimeAsync(600_000);
        expect(end).not.toHaveBeenCalled();
        expect([world.open(), world.now().isBusy, world.now().isUnlocked === true]).toEqual([
          'X',
          true,
          true,
        ]);
        void mouse.up();
        await vi.advanceTimersByTimeAsync(50);
      }

      expect(end).toHaveBeenCalledWith({ ok: true });
      free(world);
      expect(world.open()).toBe(what === 'a renaming of another one' ? 'X' : name);
      expect([world.now().leaveQuestion, world.now().notice]).toEqual([null, null]);
    },
  );
});

describe('NFR-2 and SSD-958: a button held beside the sheet holds a creation by Enter 1 s at most', () => {
  it.each(['header', 'list', 'inspector'] as const)('held on the %s', async (place) => {
    const world = await createWorld();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    void mouse.down(place);
    await vi.advanceTimersByTimeAsync(50);
    const end = vi.fn();

    void world.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(1100);
    expect(mouse.held()).toBe(true);
    expect(end).toHaveBeenCalledWith({ ok: true });
    expect(world.open()).toBe('Zulu');
    free(world);
  });
});
