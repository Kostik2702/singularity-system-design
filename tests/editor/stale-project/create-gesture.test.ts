// SSD-878 (tester), through the session: a type of the palette, a link or a field worked on by the very press that began
// a creation. S-5, S-9, S-15, S-17, S-19, S-22 (the window), S-26, S-30 of the ticket and what the lead asked to try by
// events. The rest is worked with the real mouse in tests/e2e/save/create-gesture.spec.ts. X is open, Z is the new one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OF_Z, guardOf, takeOut } from './move';
import { XC, edited } from './stage';
import {
  MANIFEST,
  NEW,
  P0,
  P1,
  X,
  busy,
  creating,
  listed,
  mouse,
  onDisk,
  openName,
  questions,
  shift,
  unsaved,
} from './create-edit';
import type { Stage } from './create-edit';

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const send = (type: string) => document.dispatchEvent(new Event(type, { bubbles: true }));
/** A type is taken from the palette, as Chromium tells it: the pointer is cancelled at once, the drag goes on. */
const take = () => {
  mouse.press();

  return { dragged: () => (mouse.move(), send('dragstart'), mouse.cancel()) };
};

const dropped = () => (send('drop'), send('dragend'));

afterEach(async () => {
  if (!vi.isFakeTimers()) {
    vi.useFakeTimers();
  }

  dropped();
  mouse.move(0);
  mouse.release();
  await pass(10);
  vi.useRealTimers();
});

/** What the screen does with the kept types: once nothing runs, those of the open session go onto its sheet. */
function drawn(s: Stage): Stage {
  let n = 0;

  s.session.subscribe(() => {
    const now = s.session.getSnapshot();

    if (now.isBusy || now.session === null) {
      return;
    }

    for (const { type, at } of s.session.takeLater?.(now.session.key) ?? []) {
      n += 1;
      s.dispatch({
        type: 'addNode',
        args: { id: `n_new${n}`, type, name: type, position: at ?? { x: 10 * n, y: 10 * n } },
      });
    }
  });

  return s;
}

const world = async (options: Parameters<typeof edited>[0] = {}) => {
  const s = drawn(await edited(options));

  vi.useFakeTimers();

  return s;
};

/** A press on a type while something runs; `false`: the screen would add it to the open schema at once. */
const choose = (s: Stage) => s.session.addLater?.({ type: 'queue' }) ?? false;
const types = (s: Stage) => s.editor().schema.nodes.map((n) => n.type);
const typesIn = async (s: Stage, file: string) =>
  (JSON.parse(await s.w.get(file)) as { nodes: { type: string }[] }).nodes.map((n) => n.type);
const OF_X = ['client', 'service'];
const notice = (s: Stage) => s.session.getSnapshot().notice;

describe('S-9 the end of the drag got lost', () => {
  it('X stays for as long as it takes; the first move without a button opens an empty Z', async () => {
    const s = await world();
    const press = take();
    const done = s.session.create('new');

    press.dragged();
    await pass(3000);
    expect(await s.w.has(NEW), 'Z is on the disk already').toBe(true);
    expect([openName(s), busy(s)]).toEqual(['x', true]);

    mouse.move(0);
    await pass(10);
    expect(await done).toEqual({ ok: true });
    expect([openName(s), busy(s), types(s)]).toEqual(['new', false, []]);
    s.session.leave();
    await pass(10);
    expect(s.onLeave).toHaveBeenCalledTimes(1);
  });

  it('a key does not end it, and the way out chosen meanwhile goes once, after it', async () => {
    const s = await world();
    const press = take();

    void s.session.create('new');
    press.dragged();
    await pass(50);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    s.session.leave();
    await pass(2000);
    expect([openName(s), s.onLeave.mock.calls.length]).toEqual(['x', 0]);
    mouse.move(0);
    await pass(10);
    expect(s.onLeave).toHaveBeenCalledTimes(1);
  });

  it('`drop` came, `dragend` did not: the type is kept, the first move opens Z with it', async () => {
    const s = await world();
    const press = take();

    void s.session.create('new');
    press.dragged();
    await pass(1500);
    send('drop');
    expect(choose(s)).toBe(true);
    await pass(20);
    mouse.move(0);
    await pass(10);
    expect([openName(s), busy(s), types(s)]).toEqual(['new', false, ['queue']]);
  });

  it('the window is closed meanwhile: its question comes after 5 s, and it waits no longer than the drag', async () => {
    const s = await world();
    const press = take();

    void s.session.create('new');
    press.dragged();
    await pass(50);
    const { guard, close } = guardOf(s);
    const closing = close();

    await pass(5500);
    expect(guard.getState().open).toBe(true);
    guard.answer('wait');
    await pass(3000);
    expect(openName(s)).toBe('x');
    mouse.move(0);
    await pass(10);
    await closing.done;
    expect(closing.stopped()).toBe(false);
    expect([openName(s), busy(s)]).toEqual(['new', false]);
  });

  it.each(['create', 'rename'] as const)(
    'nothing of it is left for the next %s by Enter',
    async (next) => {
      const s = await world();
      const press = take();

      void s.session.create('new');
      press.dragged();
      await pass(50);
      mouse.move(0);
      await pass(10);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const done =
        next === 'create' ? s.session.create('next') : s.session.rename(s.open().schemaId, 'next');

      await pass(10);
      expect(await done).toEqual({ ok: true });
      expect([busy(s), types(s)]).toEqual([false, []]);
      expect((await listed(s)).filter((n) => n === 'next')).toHaveLength(1);
    },
  );
});

describe('the press that is held while the creation or the renaming goes on', () => {
  it('a second press during the creation is let go outside the window: Z opens within 1 s', async () => {
    const s = await world();

    mouse.press();
    void s.session.create('new');
    mouse.release();
    mouse.press();
    await pass(900);
    expect(openName(s)).toBe('x');
    await pass(300);
    expect([openName(s), busy(s)]).toEqual(['new', false]);
  });
  it('a second press after the first is let go: Z does not open under it, however fast the disk is', async () => {
    const s = drawn(await edited());

    mouse.press();
    const { go } = await creating(s);

    vi.useFakeTimers();
    mouse.release();
    await pass(10);
    mouse.press();
    mouse.move();
    go();
    await pass(500);
    expect([openName(s), busy(s)]).toEqual(['x', true]);
    expect(choose(s)).toBe(true);
    mouse.release();
    await pass(10);
    expect([openName(s), types(s)]).toEqual(['new', ['queue']]);
  });
  it('the right button pressed beside the left one: Z waits for both', async () => {
    const s = await world();

    mouse.press();
    void s.session.create('new');
    mouse.move();
    mouse.more(3);
    await pass(2000);
    mouse.less(2);
    await pass(2000);
    expect(openName(s)).toBe('x');
    mouse.release();
    await pass(10);
    expect(openName(s)).toBe('new');
  });
  it('a renaming by a press outside: the drag is waited for, the type goes to X once', async () => {
    const s = await world();
    const press = take();

    void s.session.rename(X.id, 'renamed');
    press.dragged();
    await pass(4000);
    expect(busy(s)).toBe(true);
    send('drop');
    expect(choose(s)).toBe(true);
    send('dragend');
    await pass(10);
    expect(await listed(s)).toContain('renamed');
    expect([busy(s), types(s)]).toEqual([false, [...OF_X, 'queue']]);
  });
});

it('S-5 a type chosen while X is written before the creation goes to Z', async () => {
  const s = await world({ autosave: true });

  shift(s);
  let kept = false;

  s.st.before('writeText', X.file, 1, () => void (kept = choose(s)));
  void s.session.create('new');
  await pass(50);
  expect(kept).toBe(true);
  expect([openName(s), types(s)]).toEqual(['new', ['queue']]);
  expect((await onDisk(s)).place).toEqual(P1);
  expect(await typesIn(s, X.file)).toEqual(OF_X);
});

it('S-15 autosave, every write of X is refused: asked once, at the release; "Save" puts the type into Z', async () => {
  const s = await world({ autosave: true });

  shift(s);
  s.st.break('writeText', X.file);
  const asked = questions(s);
  const press = take();
  const done = s.session.create('new');

  press.dragged();
  await pass(1200);
  expect([asked(), openName(s)]).toEqual([0, 'x']);
  send('drop');
  expect(choose(s)).toBe(true);
  send('dragend');
  await pass(10);
  expect(asked()).toBe(1);
  s.st.mend();
  s.session.answerLeave('save');
  await pass(50);
  expect(await done).toEqual({ ok: true });
  expect([openName(s), types(s), asked()]).toEqual(['new', ['queue'], 1]);
  expect((await onDisk(s)).place).toEqual(P1);
});

it.each([
  ['an edit of the sheet', (s: Stage) => shift(s)],
  ['the refused write', () => {}],
])('FR-7 every write of X is refused and X stays by %s', async (_, act) => {
  const s = await world({ autosave: true });

  s.dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'Edited' } });
  s.st.break('writeText', X.file);
  const asked = questions(s);

  mouse.press();
  void s.session.create('new');
  act(s);
  mouse.release();
  await pass(10);
  const stays = _ === 'an edit of the sheet';

  expect(asked()).toBe(stays ? 0 : 1);

  if (!stays) {
    return s.session.answerLeave('cancel');
  }

  expect([openName(s), busy(s), unsaved(s)]).toEqual(['x', false, true]);
  expect(await listed(s)).toContain('new');
  await pass(5000);
  expect(s.status()).toBe('error');
});

describe('S-17 Z did not open: the type is nowhere and does not come up at the next creation', () => {
  const other = (s: Stage) =>
    s.w.raw().then((raw) => s.w.put(MANIFEST, JSON.stringify({ ...raw, id: 'prj_other' })));
  const ROWS: Record<
    string,
    {
      autosave: boolean;
      hinder(s: Stage): unknown;
      reply?: 'cancel' | 'save';
      notice: unknown;
      mend(s: Stage): unknown;
    }
  > = {
    'the write is refused': {
      autosave: true,
      hinder: (s) => s.st.break('writeText', NEW),
      notice: { kind: 'create' },
      mend: (s) => s.st.mend(),
    },
    'another project is in the folder': {
      autosave: true,
      hinder: other,
      notice: { kind: 'create', error: { code: 'project_mismatch' } },
      mend: () => {},
    },
    'project.json cannot be read': {
      autosave: true,
      hinder: (s) => s.st.break('readText', MANIFEST),
      notice: { kind: 'create' },
      mend: (s) => s.st.mend(),
    },
    'not saved, "Cancel"': {
      autosave: false,
      hinder: shift,
      reply: 'cancel',
      notice: null,
      mend: () => {},
    },
    'not saved, "Save" is refused': {
      autosave: false,
      hinder: (s) => (shift(s), s.st.break('writeText', X.file)),
      reply: 'save',
      notice: { kind: 'unsaved' },
      mend: (s) => s.st.mend(),
    },
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const row = ROWS[name]!;
    const s = await world({ autosave: row.autosave });
    const x = s.open();
    const manifest = await s.w.get(MANIFEST);
    const files = await s.w.names();

    await row.hinder(s);
    mouse.press();
    const done = s.session.create('new');

    expect(choose(s)).toBe(true);
    mouse.release();
    await pass(10);

    if (row.reply) {
      s.session.answerLeave(row.reply);
    }

    await pass(50);
    expect((await done).ok).toBe(false);
    expect(s.open()).toBe(x);
    expect(types(s)).toEqual(OF_X);
    expect(await typesIn(s, X.file)).toEqual(OF_X);
    expect(await s.w.names()).toEqual(files);

    if (row.notice === null) {
      expect(notice(s)).toBeNull();
    } else {
      expect(notice(s)).toMatchObject(row.notice as object);
    }

    expect(unsaved(s)).toBe(!row.autosave);

    await row.mend(s);
    await s.w.put(MANIFEST, manifest);
    void s.session.create('new');
    await pass(10);

    if (s.question()) {
      s.session.answerLeave('discard');
    }

    await pass(50);
    expect([openName(s), types(s)]).toEqual(['new', []]);
  });
});

it('S-19 Z is made, X stays because its contracts are not written: the type is nowhere', async () => {
  const s = await world();
  const x = s.open();

  await takeOut(s, [XC]);
  s.st.break('writeText', XC);
  mouse.press();
  void s.session.create('new');
  expect(choose(s)).toBe(true);
  mouse.release();
  await pass(50);
  expect(s.open()).toBe(x);
  expect(types(s)).toEqual(OF_X);
  expect(await listed(s)).toContain('new');
  expect(await typesIn(s, NEW)).toEqual([]);
  expect(notice(s) !== null || s.status() === 'error', 'the refusal is told').toBe(true);

  s.st.mend();
  void s.session.create('next');
  await pass(10);

  if (s.question()) {
    s.session.answerLeave('save');
  }

  await pass(50);
  expect([openName(s), types(s)]).toEqual(['next', []]);
});

describe('S-22 the window is closed right after the drop, autosave', () => {
  it('the window closes, the node is in the file of Z', async () => {
    const s = await edited({ autosave: true });

    drawn(s);
    const { done, go } = await creating(s);

    expect(choose(s)).toBe(true);
    const { guard, close } = guardOf(s, true);
    const closing = close();

    go();
    await done;
    await closing.done;
    expect(guard.getState().open).toBe(false);
    expect(await typesIn(s, NEW)).toEqual(['queue']);
    expect(await typesIn(s, X.file)).toEqual(OF_X);
  });
});

// The lists of the actions without a gesture were taken by this very file on 45e43ca, before the change of the ticket.
describe('S-26, S-30 the journal of the storage', () => {
  const CREATE = [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/new.json',
    'readText project.json',
    'writeText project.json',
  ];
  const SHEET = (file: string) => [
    'readText project.json',
    `readBytes ${file}`,
    `writeText ${file}`,
    'readText project.json',
    'writeText project.json',
  ];
  const ROWS: Record<string, [(s: Stage) => unknown, string[], string[]]> = {
    '"+" and Enter': [(s) => void s.session.create('new'), CREATE, []],
    '"+" and a click on the empty sheet': [
      (s) => (mouse.press(), void s.session.create('new'), mouse.release()),
      CREATE,
      [],
    ],
    '"+" and a link that stays in X': [
      (s) => {
        mouse.press();
        void s.session.create('new');
        setTimeout(() => {
          s.dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'Edited' } });
          mouse.release();
        }, 100);
      },
      [...CREATE, ...SHEET(X.file)],
      OF_X,
    ],
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const [act, calls, shown] = ROWS[name]!;
    const s = await edited({ autosave: true });

    vi.useFakeTimers();
    act(s);
    await pass(3000);
    expect(s.calls()).toEqual(calls);
    expect(types(s)).toEqual(shown);
  });
  it.each(['X is saved', 'X has an edit that is not written yet'])(
    'a type dragged after "+", %s: X is written only for its own edit, Z once more for the node',
    async (name) => {
      const s = await world({ autosave: true });
      const other = name !== 'X is saved';
      const x = await s.w.get(X.file);

      if (other) {
        shift(s);
      }

      const press = take();

      void s.session.create('new');
      press.dragged();
      await pass(500);
      send('drop');
      expect(choose(s)).toBe(true);
      send('dragend');
      await pass(3000);
      expect(s.calls()).toEqual([...(other ? SHEET(X.file) : []), ...CREATE, ...SHEET(NEW)]);
      expect(await typesIn(s, NEW)).toEqual(['queue']);
      expect(await typesIn(s, X.file)).toEqual(OF_X);
      expect((await onDisk(s)).place).toEqual(other ? P1 : P0);

      if (!other) {
        expect(await s.w.get(X.file)).toBe(x);
      }

      expect((await listed(s)).filter((n) => n === 'new')).toHaveLength(1);
      expect(await s.w.has(OF_Z[0])).toBe(true);
    },
  );
});

// The second check. A type is offered at every access to the storage and at every news of the session, so also at the
// last moment before the operation ends; what was accepted must be on one sheet, each once.
describe('FR-1, FR-2, FR-8, FR-11 a type accepted at any moment', () => {
  /** Offers a type at every news and at every write; the number of those accepted. */
  const offering = (s: Stage) => {
    let accepted = 0;
    const offer = () => {
      if (busy(s) && choose(s)) {
        accepted += 1;
      }
    };

    s.session.subscribe(offer);

    for (const file of [X.file, NEW, MANIFEST]) {
      for (const nth of [1, 2]) {
        s.st.before('writeText', file, nth, async () => {
          offer();
          await new Promise((resolve) => setTimeout(resolve, 20));
          offer();
        });
      }
    }

    return () => accepted;
  };

  const queues = (n: number) => Array<string>(n).fill('queue');

  it.each([
    ['let go before the write ends', 5],
    ['let go after the write ended', 300],
    ['let go after the limit of 1 s', 1500],
  ])('a renaming by a press outside, %s: all are in X', async (_name, ms) => {
    const s = await world();
    const count = offering(s);

    mouse.press();
    const done = s.session.rename(X.id, 'renamed');

    await pass(ms);
    mouse.release();
    await pass(1500);
    expect(await done).toEqual({ ok: true });
    expect(count()).toBeGreaterThan(1);
    expect(busy(s)).toBe(false);
    expect(await listed(s)).toContain('renamed');
    expect(types(s)).toEqual([...OF_X, ...queues(count())]);
  });

  it('a creation: all are in Z, none in X', async () => {
    const s = await world();
    const count = offering(s);

    mouse.press();
    void s.session.create('new');
    await pass(5);
    mouse.release();
    await pass(1500);
    expect(count()).toBeGreaterThan(2);
    expect([openName(s), busy(s), types(s)]).toEqual(['new', false, queues(count())]);
    expect(await typesIn(s, X.file)).toEqual(OF_X);
  });

  it.each(['rename', 'remove', 'select', 'create'] as const)(
    'a creation that failed: none anywhere, and the next %s does not bring them back',
    async (next) => {
      const s = await world();

      s.st.break('writeText', NEW);
      let accepted = 0;
      const stop = s.session.subscribe(() => {
        if (busy(s) && choose(s)) {
          accepted += 1;
        }
      });

      mouse.press();
      const done = s.session.create('new');

      choose(s);
      mouse.release();
      await pass(100);
      stop();
      expect(accepted).toBeGreaterThan(0);
      expect(await done).toMatchObject({ ok: false });
      expect([openName(s), types(s)]).toEqual(['x', OF_X]);

      s.st.mend();
      const other = s.session.getSnapshot().project.manifest.schemas.find((e) => e.id !== X.id)!;

      if (next === 'rename') {
        mouse.press();
        void s.session.rename(X.id, 'renamed');
        mouse.release();
      } else if (next === 'remove') {
        void s.session.remove(other.id);
      } else if (next === 'select') {
        s.session.select(other.id);
      } else {
        void s.session.create('new');
      }

      await pass(200);
      expect(busy(s)).toBe(false);
      expect(types(s)).not.toContain('queue');
      expect(await typesIn(s, X.file)).toEqual(OF_X);
    },
  );
});

describe('FR-11 the window is closed right after a renaming by a press outside', () => {
  it.each([true, false])('autosave %s: the node is written, or it is asked about', async (auto) => {
    const s = await world({ autosave: auto });
    const { guard, close } = guardOf(s, auto);

    mouse.press();
    void s.session.rename(X.id, 'renamed');
    await pass(100);
    expect(choose(s), 'the write is over, the button is still down').toBe(true);
    const closing = close();

    mouse.release();
    await pass(100);

    if (!auto) {
      expect(guard.getState().open).toBe(true);
      expect(types(s)).toEqual([...OF_X, 'queue']);
      guard.answer('save');
      await pass(100);
    }

    await closing.done;
    expect(closing.stopped()).toBe(false);
    expect(await typesIn(s, X.file)).toEqual([...OF_X, 'queue']);
  });
});

describe('FR-7 no autosave, the press that began the creation went to "Save"', () => {
  it.each([
    ['is written at once', 0, false, 0],
    ['is written for 3 s', 3000, false, 0],
    ['is refused at once', 0, true, 1],
    ['is refused after 3 s', 3000, true, 1],
  ])('X %s', async (_name, ms, refused, questionsAsked) => {
    const s = await world({ autosave: false });

    shift(s);
    const asked = questions(s);
    let first = true;

    s.st.before('writeText', X.file, 1, async () => {
      if (!first) {
        return;
      }

      first = false;
      await new Promise((resolve) => setTimeout(resolve, ms));

      if (refused) {
        throw new Error('full');
      }
    });
    mouse.press();
    void s.session.create('new');
    await pass(400);
    expect([asked(), openName(s)]).toEqual([0, 'x']);
    mouse.release();
    void s.open().persistence.save();
    await pass(ms + 500);
    expect(asked()).toBe(questionsAsked);

    if (refused) {
      expect([openName(s), unsaved(s)]).toEqual(['x', true]);
      s.session.answerLeave('discard');
      await pass(100);
      expect((await onDisk(s)).place).toEqual(P0);
    } else {
      expect((await onDisk(s)).place).toEqual(P1);
    }

    expect([openName(s), busy(s)]).toEqual(['new', false]);
    expect(asked()).toBe(questionsAsked);
  });
});
