// SSD-958 (tester): a button held on the sheet while a name, a deletion of another schema or a creation is confirmed by a
// key, through the session. X is open; Y and Beta are the other schemas, Zulu is created. Expectations come from
// FR-1…FR-4, NFR-1, G-1…G-8 and the scenarios S-3…S-6, S-8, S-9 of the ticket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

/** The nodes of X on the disk, once the autosave has done its work. */
async function inFile(world: World) {
  if (world.settings.autosave) {
    await world.session.unsavedWork.flush();
  }

  return (
    (await world.files.json(CONTRACTS_PATH_X.file)) as { nodes: { name: string }[] }
  ).nodes.map((node) => node.name);
}

function onSheet(world: World) {
  return Object.values(world.now().session!.store.getState().schema.nodes).map((node) => node.name);
}

/** The sheet takes the mouse: it is not shown as unavailable. */
function live(world: World) {
  return !world.now().isBusy || world.now().isUnlocked === true;
}

function sheet(world: World) {
  return [world.open(), world.now().isBusy, world.now().isUnlocked === true];
}

function fake() {
  return vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

describe('S-3: the gesture changes nothing, the new schema is opened after the release', () => {
  it.each(['a link dropped on an empty place', 'the view is moved'])('%s', async (what) => {
    const world = await createWorld();

    await mouse.down(what === 'the view is moved' ? 'pane' : 'node');
    mouse.move('pane');
    const created = world.session.create('Zulu');

    await calm();
    expect(await world.onDisk()).toContain('Zulu');
    mouse.move();
    await calm();
    expect(sheet(world)).toEqual(['X', true, true]);
    await mouse.up();
    expect(await created).toEqual({ ok: true });
    await calm();
    expect(sheet(world)).toEqual(['Zulu', false, false]);
    expect(world.disk.writesOf(CONTRACTS_PATH_X.file)).toBe(0);
    expect([world.now().leaveQuestion, world.now().notice]).toEqual([null, null]);
  });
});

describe('S-4: what ends the wait', () => {
  const held = async () => {
    const world = await createWorld();

    fake();
    void mouse.down('node');
    await vi.advanceTimersByTimeAsync(20);

    return world;
  };

  it('a creation, the mouse moves after 0.5 s and is held 5 s more', async () => {
    const world = await held();
    const end = vi.fn();

    void world.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(500);
    mouse.move();

    for (let i = 0; i < 5; i += 1) {
      await vi.advanceTimersByTimeAsync(1000);
      expect(sheet(world)).toEqual(['X', true, true]);
    }

    expect(await world.onDisk()).toContain('Zulu');
    expect(end).not.toHaveBeenCalled();
  });
  it('a creation, the mouse stands still for 10 minutes', async () => {
    const world = await held();
    const end = vi.fn();

    void world.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sheet(world)).toEqual(['X', true, true]);
    expect(await world.onDisk()).toContain('Zulu');
    expect(world.names()).toContain('Zulu');
    expect(end).not.toHaveBeenCalled();
    void mouse.up();
    await vi.advanceTimersByTimeAsync(50);
    expect(world.open()).toBe('Zulu');
    expect(end).toHaveBeenCalledWith({ ok: true });
  });
  it('a renaming, the release is lost: live until a move without a button', async () => {
    const world = await createWorld();

    await mouse.down('node');
    const gate = world.stop('writeText', 'project.json');
    const renamed = world.session.rename(A.id, 'Zed');

    await calm();
    mouse.lose();
    await calm();
    expect(sheet(world)).toEqual(['X', true, true]);
    mouse.move();
    await calm();
    expect(sheet(world)).toEqual(['X', true, false]);
    gate.release();
    await renamed;
    expect(sheet(world)).toEqual(['X', false, false]);
  });
});

describe('S-5: the open schema is deleted while a node is held', () => {
  const gone = async (world: World) => {
    await calm();
    expect(world.open()).toBe('Y');
    expect(await world.onDisk()).toEqual(['Y', 'Beta']);
    await expect(world.files.json(CONTRACTS_PATH_X.file)).rejects.toThrow();
    expect(world.now().notice).toBeNull();
    expect(sheet(world)).toEqual(['Y', false, false]);
  };

  it('the release comes when X is removed and Y is still being read', async () => {
    const world = await createWorld();

    await mouse.down('node');
    const gate = world.stop('readText', 'schemas/y.json');
    const removed = world.session.remove(CONTRACTS_PATH_X.id);

    await calm();
    expect(gate.reached()).toBe(true);
    expect(live(world)).toBe(false);
    await mouse.up();
    await calm();
    expect(live(world)).toBe(false);
    gate.release();
    await removed;
    await gone(world);
  });
  it('a renaming of Y, then the deletion: live under the first, closed under the second', async () => {
    const world = await createWorld();

    await mouse.down('node');
    const first = world.stop('writeText', 'project.json');

    void world.session.rename(A.id, 'Y');
    await calm();
    expect(first.reached()).toBe(true);
    const removed = world.session.remove(CONTRACTS_PATH_X.id);

    await calm();
    expect(sheet(world)).toEqual(['X', true, true]);
    const second = world.stop('writeText', 'project.json');

    first.release();
    await calm();
    expect(second.reached()).toBe(true);
    expect(live(world)).toBe(false);
    await mouse.up();
    await calm(2_000);
    expect(live(world)).toBe(false);
    second.release();
    await removed;
    await gone(world);
  });
});

describe('S-6: the sheet while the name of Y is being written', () => {
  const writing = async (world: World) => {
    const gate = world.stop('writeText', 'project.json');
    const done = world.session.rename(A.id, 'Zed');

    await calm();
    expect(gate.reached()).toBe(true);

    return async () => {
      gate.release();
      await done;
      expect(sheet(world)).toEqual(['X', false, false]);
    };
  };

  it('no button: closed', async () => {
    const world = await createWorld();
    const end = await writing(world);

    expect(sheet(world)).toEqual(['X', true, false]);
    await end();
  });
  it.each([
    ['an empty place', false],
    ['a link let go on Beta', true],
  ] as const)('held %s: after the release live %s', async (_, edits) => {
    const world = await createWorld();

    await mouse.down(edits ? 'node' : 'pane');
    const end = await writing(world);

    expect(sheet(world)).toEqual(['X', true, true]);
    await mouse.up({ drop: edits ? () => world.addNode('linked') : undefined });
    await calm();
    expect(sheet(world)).toEqual(['X', true, edits]);
    await end();
  });
  it.each(['header', 'list', 'inspector', 'window'] as const)(
    'a button held on the %s: closed',
    async (place) => {
      const world = await createWorld();

      await mouse.down(place);
      const end = await writing(world);

      expect(sheet(world)).toEqual(['X', true, false]);
      await end();
      await mouse.up();
    },
  );
});

describe('S-8: autosave off, X is changed, a creation with a node in hand', () => {
  it.each([
    ['save', true, ['earlier']],
    ['discard', true, []],
    ['cancel', false, []],
  ] as const)('the question is answered "%s"', async (answer, made, written) => {
    const world = await createWorld({ autosave: false });
    const before = await inFile(world);

    world.addNode('earlier');
    await mouse.down('node');
    void world.session.create('Zulu');
    await calm();
    // the question does not wait for the release
    expect(world.now().leaveQuestion?.name).toBe('X');
    world.session.answerLeave(answer);
    await calm();
    expect(live(world)).toBe(true);
    // NFR-1: the new schema is on the disk before the release
    expect((await world.onDisk()).includes('Zulu')).toBe(made);
    await mouse.up({ drop: () => world.addNode('moved') });
    await calm();
    expect(sheet(world)).toEqual(['X', false, false]);
    expect(world.now().leaveQuestion).toBeNull();
    expect(onSheet(world)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    expect(world.names().includes('Zulu')).toBe(made);
    expect((await world.onDisk()).includes('Zulu')).toBe(made);
    expect(await inFile(world)).toEqual([...before, ...written]);
  });
});

describe('S-9: the disk is called the same with and without a button', () => {
  const acts: [string, (world: World) => Promise<unknown>][] = [
    ['the name of Y', (world) => world.session.rename(A.id, 'Zed')],
    ['the deletion of Beta', (world) => world.session.remove(world.entryB.id)],
    ['the creation of Zulu', (world) => world.session.create('Zulu')],
  ];

  it.each(acts)('%s', async (_, act) => {
    const log = async (held: boolean) => {
      const world = await createWorld();

      if (held) {
        await mouse.down('pane');
      }

      const done = act(world);

      await calm();

      if (held) {
        await mouse.up();
      }

      expect(await done).toEqual({ ok: true });
      await calm();
      // the ids and the names made from them differ from run to run
      const same = world
        .calls()
        .map((call) => call.replace(/(sch_|tmp)[\w-]+/g, '$1*').replace(world.entryB.id, '*'));

      world.session.dispose();

      return same;
    };

    const without = await log(false);

    expect(without.filter((call) => call.startsWith('writeText')).length).toBeGreaterThan(0);
    expect(await log(true)).toEqual(without);
  });
});

// Beyond the scenarios: what a second press, another button and a queue do.
describe('beside the scenarios', () => {
  it.each(['right', 'middle'] as const)('the %s button held on the sheet', async (button) => {
    const world = await createWorld();

    await mouse.down('pane', button);
    void world.session.create('Zulu');
    await calm(1_200);
    expect(sheet(world)).toEqual(['X', true, true]);
    await mouse.up({ button });
    await calm();
    expect(sheet(world)).toEqual(['Zulu', false, false]);
  });
  it('pressed again after the release, the operation still runs: the next one keeps it live', async () => {
    const world = await createWorld();

    await mouse.down('node');
    const first = world.stop('writeText', 'project.json');

    void world.session.rename(A.id, 'Zed');
    await calm();
    void world.session.rename(world.entryB.id, 'Gamma');
    await mouse.up({ drop: () => world.addNode('one') });
    await calm();
    await mouse.down('node');
    const second = world.stop('writeText', 'project.json');

    first.release();
    await calm();
    expect(second.reached()).toBe(true);
    expect(sheet(world)).toEqual(['X', true, true]);
    await mouse.up({ drop: () => world.addNode('two') });
    second.release();
    await calm();
    expect(await inFile(world)).toEqual(expect.arrayContaining(['one', 'two']));
    expect(await world.onDisk()).toEqual(['X', 'Zed', 'Gamma']);
  });
  it('a creation, the first gesture changes X, a second one is in hand: X stays with both', async () => {
    const world = await createWorld();

    await mouse.down('node');
    void world.session.create('Zulu');
    await calm();
    await mouse.up({ drop: () => world.addNode('one') });
    await calm();
    expect(sheet(world)).toEqual(['X', false, false]);
    await mouse.down('node');
    await mouse.up({ drop: () => world.addNode('two') });
    await calm();
    expect(await inFile(world)).toEqual(expect.arrayContaining(['one', 'two']));
  });
  it('the window is closed while a creation waits: it goes after the release, with the change', async () => {
    const world = await createWorld();

    await mouse.down('node');
    void world.session.create('Zulu');
    await calm();
    const closing = world.close();

    await calm();
    expect(closing.done()).toBe(false);
    await mouse.up({ drop: () => world.addNode('moved') });
    await calm();
    expect(closing.done()).toBe(true);
    expect(await inFile(world)).toContain('moved');
  });
});

describe('a node removed by a key while a creation is being written (FR-7 of SSD-822)', () => {
  it.each([true, false])('a button held on the sheet: %s', async (held) => {
    const world = await createWorld();

    world.addNode('kept');
    await calm();
    await world.session.unsavedWork.flush();

    if (held) {
      await mouse.down('pane');
    }

    const gate = world.stop('writeText', 'project.json');

    void world.session.create('Zulu');
    await calm();
    expect(gate.reached()).toBe(true);
    world
      .now()
      .session!.store.getState()
      .dispatch({ type: 'removeNodes', ids: ['n_kept'] });
    // a sheet closed for the keys takes nothing; a held one is live, and X with a change stays
    expect(onSheet(world).includes('kept')).toBe(!held);
    gate.release();
    await calm();

    if (held) {
      await mouse.up();
    }

    await calm();
    expect(world.open()).toBe(held ? 'X' : 'Zulu');
    expect((await inFile(world)).includes('kept')).toBe(!held);
  });
});
