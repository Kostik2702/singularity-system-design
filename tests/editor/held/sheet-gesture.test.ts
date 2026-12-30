// SSD-952 (tester): a way out chosen with a button held on the sheet, through the session. X is open; Y and Beta are the
// other schemas. Expectations come from FR-1…FR-5 and the scenarios S-3, S-5…S-8 of the ticket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { DIR } from '@tests/editor/reopen/support';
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

const inFile = async (w: World, file = X.file) =>
  ((await w.files.json(file)) as { nodes: { name: string }[] }).nodes.map((n) => n.name);
const onSheet = (w: World) =>
  Object.values(w.now().session!.store.getState().schema.nodes).map((n) => n.name);
const readsOfY = (w: World) => w.calls().filter((c) => /^read/.test(c) && c.endsWith('y.json'));
/** The sheet takes the end of the gesture: it is open and not shown as unavailable. */
const live = (w: World): boolean =>
  w.open() === 'X' && (!w.now().isBusy || w.now().isUnlocked === true);
/** Nothing is left behind by the wait: the operation is over and the sheet is as usual. */
const free = (w: World) => {
  expect([w.now().isBusy, w.now().isUnlocked === true]).toEqual([false, false]);
};

/** The end of the gesture; a sheet that is not there takes nothing. */
const drop =
  (w: World, name = 'moved') =>
  () => {
    if (live(w)) {
      w.addNode(name);
    }
  };

describe('S-3: every write of X after the release is refused', () => {
  it('X stays with the change, the question names the reason, Y is not read', async () => {
    const w = await world();
    const before = await inFile(w);

    w.disk.before = (op, path, stage) => {
      if (stage === 'call' && op === 'writeText' && path.endsWith(X.file)) {
        throw new StorageError('io', 'refused', { path });
      }
    };

    await m.down('node');
    w.session.select(A.id);
    await calm();
    expect(w.now().leaveQuestion).toBeNull();
    await m.up(drop(w));
    await calm();

    expect(w.open()).toBe('X');
    expect(onSheet(w)).toContain('moved');
    expect(w.now().leaveQuestion?.name).toBe('X');
    expect(w.now().leaveQuestion?.error).not.toBeNull();
    expect(await inFile(w)).toEqual(before);
    expect(readsOfY(w)).toEqual([]);

    w.disk.before = null;
    w.session.answerLeave('save');
    await calm();
    expect(w.open()).toBe('Y');
    expect(await inFile(w)).toContain('moved');
    free(w);
  });
});

describe('S-5: the release ends the wait, not the time and not another button', () => {
  const held = async () => {
    const w = await world();

    await m.down('node');
    w.session.select(A.id);
    await calm();
    expect(live(w)).toBe(true);

    return w;
  };

  const arrived = async (w: World) => {
    await calm();
    expect(w.open()).toBe('Y');
    expect(await inFile(w)).toContain('moved');
    free(w);
  };

  it.each([1_100, 5_000, 600_000])('held still for %i ms', async (ms) => {
    const w = await world();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    void m.down('node');
    await vi.advanceTimersByTimeAsync(1);
    w.session.select(A.id);
    await vi.advanceTimersByTimeAsync(ms);
    expect(live(w)).toBe(true);
    vi.useRealTimers();
    m.move();
    await m.up(drop(w));
    await arrived(w);
  });

  it('the right one pressed too and let go first', async () => {
    const w = await held();

    await m.down('node', 'right');
    await m.up(undefined, 'right');
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w));
    await arrived(w);
  });

  it('the right one pressed too and let go last', async () => {
    const w = await held();

    await m.down('node', 'right');
    await m.up(drop(w));
    await calm();
    expect(w.open()).toBe('X');
    await m.up(undefined, 'right');
    await arrived(w);
  });

  it.each(['list', 'header', 'inspector'] as const)(
    'the right one pressed over the %s before the choice',
    async (place) => {
      const w = await world();

      await m.down('node');
      await m.down(place, 'right');
      w.session.select(A.id);
      await calm();
      expect(live(w)).toBe(true);
      m.move('node');
      await m.up(undefined, 'right');
      await calm();
      expect(live(w)).toBe(true);
      await m.up(drop(w));
      await arrived(w);
    },
  );

  it('a release that never came: the first move without a button', async () => {
    const w = await held();

    m.lose();
    await calm();
    expect(w.open()).toBe('X');
    m.move();
    await calm();
    expect(w.open()).toBe('Y');
    free(w);
  });

  it('let go and pressed again at once: the second press is waited for too', async () => {
    const w = await held();

    void m.up(drop(w));
    await m.down('node');
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w, 'second'));
    await arrived(w);
    expect(await inFile(w)).toContain('second');
  });
});

describe('S-6: the question about earlier changes, the node still in hand', () => {
  const asked = async () => {
    const w = await world({ autosave: false });

    w.addNode('earlier');
    await m.down('node');
    w.session.select(A.id);
    await calm();
    expect(w.now().leaveQuestion?.name).toBe('X');

    return w;
  };

  it('"Save" takes the end of the gesture with it', async () => {
    const w = await asked();

    w.session.answerLeave('save');
    await calm();
    expect(live(w)).toBe(true);
    expect(w.disk.writes()).toBe(0);
    await m.up(drop(w));
    await calm();
    expect([w.open(), w.now().leaveQuestion]).toEqual(['Y', null]);
    expect(await inFile(w)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(w);
  });
  it('"Do not save" gives the end of the gesture up too', async () => {
    const w = await asked();
    const before = await inFile(w);

    w.session.answerLeave('discard');
    await calm();
    await m.up(drop(w));
    await calm();
    expect([w.open(), w.now().leaveQuestion]).toEqual(['Y', null]);
    expect(await inFile(w)).toEqual(before);
    expect(w.disk.writesOf(X.file)).toBe(0);
    free(w);
  });
  it('"Cancel" leaves X with both', async () => {
    const w = await asked();

    w.session.answerLeave('cancel');
    await calm();
    await m.up(drop(w));
    await calm();
    expect([w.open(), w.now().leaveQuestion]).toEqual(['X', null]);
    expect(onSheet(w)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    expect(w.disk.writes()).toBe(0);
    free(w);
  });
});

describe('S-7: another choice while the node is held', () => {
  const choices: [what: string, choose: (w: World) => void, end: string][] = [
    ['the same again', (w: World) => w.session.select(A.id), 'Y'],
    ['the third one', (w: World) => w.session.select(w.b.id), 'Beta'],
    ['the open one', (w: World) => w.session.select(X.id), 'X'],
    ['the projects', (w: World) => w.session.leave(), 'projects'],
    ['Y gets another name', (w: World) => void w.session.rename(A.id, 'Zed'), 'Zed'],
  ];

  it.each(choices)('%s', async (_, choose, end) => {
    const w = await world();

    await m.down('node');
    w.session.select(A.id);
    await calm();
    choose(w);
    await calm();
    expect(live(w)).toBe(true);
    expect(w.onLeave).not.toHaveBeenCalled();
    await m.up(drop(w));
    await calm();

    if (end === 'projects') {
      expect(w.onLeave).toHaveBeenCalledTimes(1);
    } else {
      expect(w.open()).toBe(end);
      expect(w.onLeave).not.toHaveBeenCalled();
    }

    expect(w.now().leaveQuestion).toBeNull();
    expect(w.now().notice).toBeNull();
    expect(await inFile(w)).toContain('moved');
    free(w);
  });
});

describe('S-8: the way out meets another work with the disk', () => {
  it('an earlier change of X is being written', async () => {
    const w = await world();

    w.addNode('earlier');
    const gate = w.stop('writeText', X.file);

    void w.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);
    await m.down('node');
    w.session.select(A.id);
    await calm();
    gate.release();
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w));
    await calm();
    expect(w.open()).toBe('Y');
    expect(await inFile(w)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(w);
  });
  it('another schema is being renamed', async () => {
    const w = await world();

    await m.down('node');
    const gate = w.stop('writeText', 'project.json');

    void w.session.rename(w.b.id, 'Zed');
    await calm();
    expect(gate.reached()).toBe(true);
    w.session.select(A.id);
    gate.release();
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w));
    await calm();
    expect(w.open()).toBe('Y');
    expect(await w.onDisk()).toContain('Zed');
    expect(await inFile(w)).toContain('moved');
    free(w);
  });
  it('another program has taken X off the list and removed its file', async () => {
    const w = await world();
    const list = w.disk.inner.join(DIR, 'project.json');
    const manifest = JSON.parse(await w.disk.inner.readText(list)) as { schemas: { id: string }[] };

    manifest.schemas = manifest.schemas.filter((e) => e.id !== X.id);
    await w.disk.inner.writeText(list, JSON.stringify(manifest));
    await w.disk.inner.remove(w.disk.inner.join(DIR, X.file));
    await m.down('node');
    w.session.select(A.id);
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w));
    await calm();
    expect(w.open()).toBe('Y');
    const kept = (await w.files.manifest()).schemas.filter((e) => e.name === 'X');

    expect(kept).toHaveLength(1);
    expect(await inFile(w, kept[0]!.file)).toContain('moved');
    // the window "brought back" names it
    expect(w.now().returned).toEqual([kept[0]!.id]);
    free(w);
  });
});

describe('beside the scenarios', () => {
  it.each(['header', 'list', 'inspector', 'window'] as const)(
    'a button held on the %s keeps nobody',
    async (place) => {
      const w = await world();

      w.addNode('earlier');
      await m.down(place);
      w.session.select(A.id);
      await calm();
      expect(w.open()).toBe('Y');
      expect(await inFile(w)).toContain('earlier');
      free(w);
      await m.up();
    },
  );
  it('the sheet is closed again as soon as the button is up', async () => {
    const w = await world();

    await m.down('node');
    w.session.select(A.id);
    await calm();
    const gate = w.stop('writeText', X.file);

    await m.up(drop(w));
    await calm();
    expect(gate.reached()).toBe(true);
    expect([w.open(), w.now().isBusy, w.now().isUnlocked === true]).toEqual(['X', true, false]);
    gate.release();
    await calm();
    expect(w.open()).toBe('Y');
    free(w);
  });
  it('the window is closed during the wait: it goes after the release, with the change', async () => {
    const w = await world();

    await m.down('node');
    w.session.select(A.id);
    await calm();
    const closing = w.close();

    await calm();
    expect(closing.done()).toBe(false);
    await m.up(drop(w));
    await calm();
    expect(closing.done()).toBe(true);
    expect(await inFile(w)).toContain('moved');
  });
});

// The way out decides anew at the release: what a key has started during the wait is waited for (FR-5 of SSD-822).
describe('a write started during the wait', () => {
  const ways = ['Y', 'projects'] as const;
  const begun = async (autosave: boolean, to: (typeof ways)[number]) => {
    const w = await world({ autosave });

    await m.down('pane');

    if (to === 'Y') {
      w.session.select(A.id);
    } else {
      w.session.leave();
    }

    await calm();
    w.addNode('by a key');
    const gate = w.stop('writeText', X.file);

    void w.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);

    return {
      w,
      gate,
      gone: () => (to === 'Y' ? w.open() === 'Y' : w.onLeave.mock.calls.length > 0),
    };
  };

  const cases = [true, false].flatMap((autosave) => ways.map((to) => [autosave, to] as const));

  it.each(cases)('it passes: autosave %s, %s', async (autosave, to) => {
    const { w, gate, gone } = await begun(autosave, to);

    await m.up();
    await calm();
    expect([w.now().leaveQuestion, gone()]).toEqual([null, false]);
    gate.release();
    await calm();
    expect([w.now().leaveQuestion, gone()]).toEqual([null, true]);
    expect(await inFile(w)).toContain('by a key');
    expect(w.disk.writesOf(X.file)).toBe(1);
    free(w);
  });
  it.each(cases)('every write is refused: autosave %s, %s', async (autosave, to) => {
    const { w, gate, gone } = await begun(autosave, to);
    const before = await inFile(w);

    await m.up();
    await calm();
    expect([w.now().leaveQuestion, gone()]).toEqual([null, false]);
    w.disk.failOn('writeText', X.file);
    gate.fail();
    await calm();
    expect([w.open(), gone()]).toEqual(['X', false]);
    expect(w.now().leaveQuestion?.name).toBe('X');
    expect(w.now().leaveQuestion?.error).not.toBeNull();
    expect(onSheet(w)).toContain('by a key');
    expect(await inFile(w)).toEqual(before);
    w.disk.mend();
    w.session.answerLeave('save');
    await calm();
    expect(gone()).toBe(true);
    expect(await inFile(w)).toContain('by a key');
    free(w);
  });
  it('the gesture ends while it runs: both changes are on the disk, nothing is asked', async () => {
    const { w, gate, gone } = await begun(false, 'Y');

    await m.up(drop(w));
    await calm();
    gate.release();
    await calm();
    expect([w.now().leaveQuestion, gone()]).toEqual([null, true]);
    expect(await inFile(w)).toEqual(expect.arrayContaining(['by a key', 'moved']));
    free(w);
  });
  it('it is over before the gesture ends: the question is about the gesture only', async () => {
    const { w, gate, gone } = await begun(false, 'Y');

    gate.release();
    await calm();
    expect(live(w)).toBe(true);
    await m.up(drop(w));
    await calm();
    expect([w.now().leaveQuestion?.name, gone()]).toEqual(['X', false]);
    expect(await inFile(w)).toContain('by a key');
    expect(await inFile(w)).not.toContain('moved');
  });
  it('"Save" is the answer about earlier changes, then a write is started', async () => {
    const w = await world({ autosave: false });

    w.addNode('earlier');
    await m.down('pane');
    w.session.select(A.id);
    await calm();
    w.session.answerLeave('save');
    await calm();
    const gate = w.stop('writeText', X.file);

    void w.session.unsavedWork.save();
    await calm();
    expect(gate.reached()).toBe(true);
    await m.up(drop(w));
    await calm();
    expect(w.open()).toBe('X');
    gate.release();
    await calm();
    expect([w.open(), w.now().leaveQuestion, w.now().notice]).toEqual(['Y', null, null]);
    expect(await inFile(w)).toEqual(expect.arrayContaining(['earlier', 'moved']));
    free(w);
  });
});

// NFR-2: a creation and a renaming keep their own rule (SSD-382, SSD-878). They are written at once, whatever is pressed;
// the end waits for the release of the press that confirmed them, 1 s at most when the mouse stands still. SSD-958: a
// creation confirmed by a key waits for a button held on the sheet without a limit.
describe('NFR-2: a name is confirmed, the button is held on the node and never let go', () => {
  const acts: [what: string, name: string, act: (w: World) => Promise<unknown>][] = [
    ['a creation', 'Zulu', (w) => w.session.create('Zulu')],
    ['a renaming of the open one', 'Zed', (w) => w.session.rename(X.id, 'Zed')],
    ['a renaming of another one', 'Zed', (w) => w.session.rename(A.id, 'Zed')],
  ];
  const by = ['the press itself', 'Enter'] as const;

  it.each(acts.flatMap(([what, name, act]) => by.map((how) => [what, how, name, act] as const)))(
    '%s by %s',
    async (what, how, name, act) => {
      const w = await world();

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      void m.down('node');

      // Enter comes in a later task than the press
      if (how === 'Enter') {
        await vi.advanceTimersByTimeAsync(50);
      }

      const end = vi.fn();

      void act(w).then(end);
      await vi.advanceTimersByTimeAsync(500);
      expect(m.held()).toBe(true);
      const entry = (await w.files.manifest()).schemas.find((e) => e.name === name);

      expect(entry).toBeDefined();
      expect(await w.files.json(entry!.file)).toMatchObject({ name });

      if (how === 'the press itself') {
        expect(w.now().isBusy).toBe(true);
      }

      await vi.advanceTimersByTimeAsync(600);
      expect(m.held()).toBe(true);

      // SSD-958, G-7: a creation confirmed by a key shows the new schema at the release only, however late
      if (what === 'a creation' && how === 'Enter') {
        await vi.advanceTimersByTimeAsync(600_000);
        expect(end).not.toHaveBeenCalled();
        expect([w.open(), w.now().isBusy, w.now().isUnlocked === true]).toEqual(['X', true, true]);
        void m.up();
        await vi.advanceTimersByTimeAsync(50);
      }

      expect(end).toHaveBeenCalledWith({ ok: true });
      free(w);
      expect(w.open()).toBe(what === 'a renaming of another one' ? 'X' : name);
      expect([w.now().leaveQuestion, w.now().notice]).toEqual([null, null]);
    },
  );
});

describe('NFR-2 and SSD-958: a button held beside the sheet holds a creation by Enter 1 s at most', () => {
  it.each(['header', 'list', 'inspector'] as const)('held on the %s', async (place) => {
    const w = await world();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    void m.down(place);
    await vi.advanceTimersByTimeAsync(50);
    const end = vi.fn();

    void w.session.create('Zulu').then(end);
    await vi.advanceTimersByTimeAsync(1100);
    expect(m.held()).toBe(true);
    expect(end).toHaveBeenCalledWith({ ok: true });
    expect(w.open()).toBe('Zulu');
    free(w);
  });
});
