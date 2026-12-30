// SSD-958 (tester): a button held on the sheet while a name, a deletion of another schema or a creation is confirmed by a
// key, through the session. X is open; Y and Beta are the other schemas, Zulu is created. Expectations come from
// FR-1…FR-4, NFR-1, G-1…G-8 and the scenarios S-3…S-6, S-8, S-9 of the ticket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { A, X, calm, world, type World } from './support';
import { mouse, type Mouse } from './sheet-press';

let m: Mouse;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m = mouse();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // the watch of the pointer is one for all the sessions of the file
  await m.down('header');
  await m.up();
});

/** The nodes of X on the disk, once the autosave has done its work. */
const inFile = async (w: World) => {
  if (w.settings.autosave) {
    await w.session.unsavedWork.flush();
  }

  return ((await w.files.json(X.file)) as { nodes: { name: string }[] }).nodes.map((n) => n.name);
};

const onSheet = (w: World) =>
  Object.values(w.now().session!.store.getState().schema.nodes).map((n) => n.name);
/** The sheet takes the mouse: it is not shown as unavailable. */
const live = (w: World) => !w.now().isBusy || w.now().isUnlocked === true;
const sheet = (w: World) => [w.open(), w.now().isBusy, w.now().isUnlocked === true];
const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

describe('S-3: the gesture changes nothing, the new schema is opened after the release', () => {
  it.each(['a link dropped on an empty place', 'the view is moved'])('%s', async (what) => {
    const w = await world();

    await m.down(what === 'the view is moved' ? 'pane' : 'node');
    m.move('pane');
    const created = w.session.create('Zulu');

    await calm();
    expect(await w.onDisk()).toContain('Zulu');
    m.move();
    await calm();
    expect(sheet(w)).toEqual(['X', true, true]);
    await m.up();
    expect(await created).toEqual({ ok: true });
    await calm();
    expect(sheet(w)).toEqual(['Zulu', false, false]);
    expect(w.disk.writesOf(X.file)).toBe(0);
    expect([w.now().leaveQuestion, w.now().notice]).toEqual([null, null]);
  });
});

describe('S-4: what ends the wait', () => {
  const held = async () => {
    const w = await world();

    fake();
    void m.down('node');
    await vi.advanceTimersByTimeAsync(20);

    return w;
  };

  it('a creation, the mouse moves after 0.5 s and is held 5 s more', async () => {
    const w = await held();
    const end = vi.fn();

    void w.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(500);
    m.move();

    for (let i = 0; i < 5; i += 1) {
      await vi.advanceTimersByTimeAsync(1000);
      expect(sheet(w)).toEqual(['X', true, true]);
    }

    expect(await w.onDisk()).toContain('Zulu');
    expect(end).not.toHaveBeenCalled();
  });
  it('a creation, the mouse stands still for 10 minutes', async () => {
    const w = await held();
    const end = vi.fn();

    void w.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sheet(w)).toEqual(['X', true, true]);
    expect(await w.onDisk()).toContain('Zulu');
    expect(w.names()).toContain('Zulu');
    expect(end).not.toHaveBeenCalled();
    void m.up();
    await vi.advanceTimersByTimeAsync(50);
    expect(w.open()).toBe('Zulu');
    expect(end).toHaveBeenCalledWith({ ok: true });
  });
  it('a renaming, the release is lost: live until a move without a button', async () => {
    const w = await world();

    await m.down('node');
    const gate = w.stop('writeText', 'project.json');
    const renamed = w.session.rename(A.id, 'Zed');

    await calm();
    m.lose();
    await calm();
    expect(sheet(w)).toEqual(['X', true, true]);
    m.move();
    await calm();
    expect(sheet(w)).toEqual(['X', true, false]);
    gate.release();
    await renamed;
    expect(sheet(w)).toEqual(['X', false, false]);
  });
});

describe('S-5: the open schema is deleted while a node is held', () => {
  const gone = async (w: World) => {
    await calm();
    expect(w.open()).toBe('Y');
    expect(await w.onDisk()).toEqual(['Y', 'Beta']);
    await expect(w.files.json(X.file)).rejects.toThrow();
    expect(w.now().notice).toBeNull();
    expect(sheet(w)).toEqual(['Y', false, false]);
  };

  it('the release comes when X is removed and Y is still being read', async () => {
    const w = await world();

    await m.down('node');
    const gate = w.stop('readText', 'schemas/y.json');
    const removed = w.session.remove(X.id);

    await calm();
    expect(gate.reached()).toBe(true);
    expect(live(w)).toBe(false);
    await m.up();
    await calm();
    expect(live(w)).toBe(false);
    gate.release();
    await removed;
    await gone(w);
  });
  it('a renaming of Y, then the deletion: live under the first, closed under the second', async () => {
    const w = await world();

    await m.down('node');
    const first = w.stop('writeText', 'project.json');

    void w.session.rename(A.id, 'Y');
    await calm();
    expect(first.reached()).toBe(true);
    const removed = w.session.remove(X.id);

    await calm();
    expect(sheet(w)).toEqual(['X', true, true]);
    const second = w.stop('writeText', 'project.json');

    first.release();
    await calm();
    expect(second.reached()).toBe(true);
    expect(live(w)).toBe(false);
    await m.up();
    await calm(2_000);
    expect(live(w)).toBe(false);
    second.release();
    await removed;
    await gone(w);
  });
});

describe('S-6: the sheet while the name of Y is being written', () => {
  const writing = async (w: World) => {
    const gate = w.stop('writeText', 'project.json');
    const done = w.session.rename(A.id, 'Zed');

    await calm();
    expect(gate.reached()).toBe(true);

    return async () => {
      gate.release();
      await done;
      expect(sheet(w)).toEqual(['X', false, false]);
    };
  };

  it('no button: closed', async () => {
    const w = await world();
    const end = await writing(w);

    expect(sheet(w)).toEqual(['X', true, false]);
    await end();
  });
  it.each([
    ['an empty place', false],
    ['a link let go on Beta', true],
  ] as const)('held %s: after the release live %s', async (_, edits) => {
    const w = await world();

    await m.down(edits ? 'node' : 'pane');
    const end = await writing(w);

    expect(sheet(w)).toEqual(['X', true, true]);
    await m.up(edits ? () => w.addNode('linked') : undefined);
    await calm();
    expect(sheet(w)).toEqual(['X', true, edits]);
    await end();
  });
  it.each(['header', 'list', 'inspector', 'window'] as const)(
    'a button held on the %s: closed',
    async (place) => {
      const w = await world();

      await m.down(place);
      const end = await writing(w);

      expect(sheet(w)).toEqual(['X', true, false]);
      await end();
      await m.up();
    },
  );
});

describe('S-8: autosave off, X is changed, a creation with a node in hand', () => {
  it.each([
    ['save', true, ['earlier']],
    ['discard', true, []],
    ['cancel', false, []],
  ] as const)('the question is answered "%s"', async (answer, made, written) => {
    const w = await world({ autosave: false });
    const before = await inFile(w);

    w.addNode('earlier');
    await m.down('node');
    void w.session.create('Zulu');
    await calm();
    // the question does not wait for the release
    expect(w.now().leaveQuestion?.name).toBe('X');
    w.session.answerLeave(answer);
    await calm();
    expect(live(w)).toBe(true);
    // NFR-1: the new schema is on the disk before the release
    expect((await w.onDisk()).includes('Zulu')).toBe(made);
    await m.up(() => w.addNode('moved'));
    await calm();
    expect(sheet(w)).toEqual(['X', false, false]);
    expect(w.now().leaveQuestion).toBeNull();
    expect(onSheet(w)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    expect(w.names().includes('Zulu')).toBe(made);
    expect((await w.onDisk()).includes('Zulu')).toBe(made);
    expect(await inFile(w)).toEqual([...before, ...written]);
  });
});

describe('S-9: the disk is called the same with and without a button', () => {
  const acts: [string, (w: World) => Promise<unknown>][] = [
    ['the name of Y', (w) => w.session.rename(A.id, 'Zed')],
    ['the deletion of Beta', (w) => w.session.remove(w.b.id)],
    ['the creation of Zulu', (w) => w.session.create('Zulu')],
  ];

  it.each(acts)('%s', async (_, act) => {
    const log = async (held: boolean) => {
      const w = await world();

      if (held) {
        await m.down('pane');
      }

      const done = act(w);

      await calm();

      if (held) {
        await m.up();
      }

      expect(await done).toEqual({ ok: true });
      await calm();
      // the ids and the names made from them differ from run to run
      const same = w.calls().map((c) => c.replace(/(sch_|tmp)[\w-]+/g, '$1*').replace(w.b.id, '*'));

      w.session.dispose();

      return same;
    };

    const without = await log(false);

    expect(without.filter((c) => c.startsWith('writeText')).length).toBeGreaterThan(0);
    expect(await log(true)).toEqual(without);
  });
});

// Beyond the scenarios: what a second press, another button and a queue do.
describe('beside the scenarios', () => {
  it.each(['right', 'middle'] as const)('the %s button held on the sheet', async (button) => {
    const w = await world();

    await m.down('pane', button);
    void w.session.create('Zulu');
    await calm(1_200);
    expect(sheet(w)).toEqual(['X', true, true]);
    await m.up(undefined, button);
    await calm();
    expect(sheet(w)).toEqual(['Zulu', false, false]);
  });
  it('pressed again after the release, the operation still runs: the next one keeps it live', async () => {
    const w = await world();

    await m.down('node');
    const first = w.stop('writeText', 'project.json');

    void w.session.rename(A.id, 'Zed');
    await calm();
    void w.session.rename(w.b.id, 'Gamma');
    await m.up(() => w.addNode('one'));
    await calm();
    await m.down('node');
    const second = w.stop('writeText', 'project.json');

    first.release();
    await calm();
    expect(second.reached()).toBe(true);
    expect(sheet(w)).toEqual(['X', true, true]);
    await m.up(() => w.addNode('two'));
    second.release();
    await calm();
    expect(await inFile(w)).toEqual(expect.arrayContaining(['one', 'two']));
    expect(await w.onDisk()).toEqual(['X', 'Zed', 'Gamma']);
  });
  it('a creation, the first gesture changes X, a second one is in hand: X stays with both', async () => {
    const w = await world();

    await m.down('node');
    void w.session.create('Zulu');
    await calm();
    await m.up(() => w.addNode('one'));
    await calm();
    expect(sheet(w)).toEqual(['X', false, false]);
    await m.down('node');
    await m.up(() => w.addNode('two'));
    await calm();
    expect(await inFile(w)).toEqual(expect.arrayContaining(['one', 'two']));
  });
  it('the window is closed while a creation waits: it goes after the release, with the change', async () => {
    const w = await world();

    await m.down('node');
    void w.session.create('Zulu');
    await calm();
    const closing = w.close();

    await calm();
    expect(closing.done()).toBe(false);
    await m.up(() => w.addNode('moved'));
    await calm();
    expect(closing.done()).toBe(true);
    expect(await inFile(w)).toContain('moved');
  });
});

describe('a node removed by a key while a creation is being written (FR-7 of SSD-822)', () => {
  it.each([true, false])('a button held on the sheet: %s', async (held) => {
    const w = await world();

    w.addNode('kept');
    await calm();
    await w.session.unsavedWork.flush();

    if (held) {
      await m.down('pane');
    }

    const gate = w.stop('writeText', 'project.json');

    void w.session.create('Zulu');
    await calm();
    expect(gate.reached()).toBe(true);
    w.now()
      .session!.store.getState()
      .dispatch({ type: 'removeNodes', ids: ['n_kept'] });
    // a sheet closed for the keys takes nothing; a held one is live, and X with a change stays
    expect(onSheet(w).includes('kept')).toBe(!held);
    gate.release();
    await calm();

    if (held) {
      await m.up();
    }

    await calm();
    expect(w.open()).toBe(held ? 'X' : 'Zulu');
    expect((await inFile(w)).includes('kept')).toBe(!held);
  });
});
