// A palette type, a link or a field worked on by the very press that began a creation; X is open, Z is new.
// The rest needs the real mouse: tests/e2e/save/create/gesture/.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { warmDeletionCode } from '@/features/editor/screen/testing/warm-deletion';
import { advanceTime } from '@/storage/testing/tasks';
import { OF_SCHEMA_Z, guardOf, takeOut } from '@tests/editor/stale-project/move';
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import {
  MANIFEST,
  NEW,
  START_PLACE,
  MOVED_PLACE,
  SCHEMA_X,
  busy,
  creating,
  listed,
  mouse,
  onDisk,
  openName,
  questions,
  shift,
  unsaved,
} from './edit';
import type { Stage } from './edit';

beforeAll(warmDeletionCode);

function send(type: string) {
  return document.dispatchEvent(new Event(type, { bubbles: true }));
}

/** A type is taken from the palette, as Chromium tells it: the pointer is cancelled at once, the drag goes on. */
function take() {
  mouse.press();

  return {
    dragged: () => {
      mouse.move();
      send('dragstart');
      mouse.cancel();
    },
  };
}

function dropped() {
  send('drop');
  send('dragend');
}

afterEach(async () => {
  if (!vi.isFakeTimers()) {
    vi.useFakeTimers();
  }

  dropped();
  mouse.move(0);
  mouse.release();
  await advanceTime(10);
  vi.useRealTimers();
});

/** What the screen does with the kept types: once nothing runs, those of the open session go onto its sheet. */
function drawn(stage: Stage): Stage {
  let count = 0;

  stage.session.subscribe(() => {
    const now = stage.session.getSnapshot();

    if (now.isBusy || now.session === null) {
      return;
    }

    for (const { type, at } of stage.session.takeLater?.(now.session.key) ?? []) {
      count += 1;
      stage.dispatch({
        type: 'addNode',
        args: {
          id: `n_new${count}`,
          type,
          name: type,
          position: at ?? { x: 10 * count, y: 10 * count },
        },
      });
    }
  });

  return stage;
}

async function createWorld(options: Parameters<typeof edited>[0] = {}) {
  const stage = drawn(await edited(options));

  vi.useFakeTimers();

  return stage;
}

/** A press on a type while something runs; `false`: the screen would add it to the open schema at once. */
function choose(stage: Stage) {
  return stage.session.addLater?.({ type: 'queue' }) ?? false;
}

function types(stage: Stage) {
  return stage.editor().schema.nodes.map((node) => node.type);
}

async function typesIn(stage: Stage, file: string) {
  return (JSON.parse(await stage.world.get(file)) as { nodes: { type: string }[] }).nodes.map(
    (node) => node.type,
  );
}

const OF_X = ['client', 'service'];

function notice(stage: Stage) {
  return stage.session.getSnapshot().notice;
}

describe('the end of the drag got lost', () => {
  it('X stays for as long as it takes; the first move without a button opens an empty Z', async () => {
    const stage = await createWorld();
    const press = take();
    const done = stage.session.create('new');

    press.dragged();
    await advanceTime(3000);
    expect(await stage.world.has(NEW), 'Z is on the disk already').toBe(true);
    expect([openName(stage), busy(stage)]).toEqual(['x', true]);

    mouse.move(0);
    await advanceTime(10);
    expect(await done).toEqual({ ok: true });
    expect([openName(stage), busy(stage), types(stage)]).toEqual(['new', false, []]);
    stage.session.leave();
    await advanceTime(10);
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('a key does not end it, and the way out chosen meanwhile goes once, after it', async () => {
    const stage = await createWorld();
    const press = take();

    void stage.session.create('new');
    press.dragged();
    await advanceTime(50);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    stage.session.leave();
    await advanceTime(2000);
    expect([openName(stage), stage.onLeave.mock.calls.length]).toEqual(['x', 0]);
    mouse.move(0);
    await advanceTime(10);
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('`drop` came, `dragend` did not: the type is kept, the first move opens Z with it', async () => {
    const stage = await createWorld();
    const press = take();

    void stage.session.create('new');
    press.dragged();
    await advanceTime(1500);
    send('drop');
    expect(choose(stage)).toBe(true);
    await advanceTime(20);
    mouse.move(0);
    await advanceTime(10);
    expect([openName(stage), busy(stage), types(stage)]).toEqual(['new', false, ['queue']]);
  });

  it('the window is closed meanwhile: its question comes after 5 s, and it waits no longer than the drag', async () => {
    const stage = await createWorld();
    const press = take();

    void stage.session.create('new');
    press.dragged();
    await advanceTime(50);
    const { guard, close } = guardOf(stage);
    const closing = close();

    await advanceTime(5500);
    expect(guard.getState().open).toBe(true);
    guard.answer('wait');
    await advanceTime(3000);
    expect(openName(stage)).toBe('x');
    mouse.move(0);
    await advanceTime(10);
    await closing.done;
    expect(closing.stopped()).toBe(false);
    expect([openName(stage), busy(stage)]).toEqual(['new', false]);
  });

  it.each(['create', 'rename'] as const)(
    'nothing of it is left for the next %s by Enter',
    async (next) => {
      const stage = await createWorld();
      const press = take();

      void stage.session.create('new');
      press.dragged();
      await advanceTime(50);
      mouse.move(0);
      await advanceTime(10);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const done =
        next === 'create'
          ? stage.session.create('next')
          : stage.session.rename(stage.open().schemaId, 'next');

      await advanceTime(10);
      expect(await done).toEqual({ ok: true });
      expect([busy(stage), types(stage)]).toEqual([false, []]);
      expect((await listed(stage)).filter((title) => title === 'next')).toHaveLength(1);
    },
  );
});

describe('the press that is held while the creation or the renaming goes on', () => {
  it('a second press during the creation is let go outside the window: Z opens within 1 s', async () => {
    const stage = await createWorld();

    mouse.press();
    void stage.session.create('new');
    mouse.release();
    mouse.press();
    await advanceTime(900);
    expect(openName(stage)).toBe('x');
    await advanceTime(300);
    expect([openName(stage), busy(stage)]).toEqual(['new', false]);
  });

  it('a second press after the first is let go: Z does not open under it, however fast the disk is', async () => {
    const stage = drawn(await edited());

    mouse.press();
    const { go } = await creating(stage);

    vi.useFakeTimers();
    mouse.release();
    await advanceTime(10);
    mouse.press();
    mouse.move();
    go();
    await advanceTime(500);
    expect([openName(stage), busy(stage)]).toEqual(['x', true]);
    expect(choose(stage)).toBe(true);
    mouse.release();
    await advanceTime(10);
    expect([openName(stage), types(stage)]).toEqual(['new', ['queue']]);
  });

  it('the right button pressed beside the left one: Z waits for both', async () => {
    const stage = await createWorld();

    mouse.press();
    void stage.session.create('new');
    mouse.move();
    mouse.more(3);
    await advanceTime(2000);
    mouse.less(2);
    await advanceTime(2000);
    expect(openName(stage)).toBe('x');
    mouse.release();
    await advanceTime(10);
    expect(openName(stage)).toBe('new');
  });

  it('a renaming by a press outside: the drag is waited for, the type goes to X once', async () => {
    const stage = await createWorld();
    const press = take();

    void stage.session.rename(SCHEMA_X.id, 'renamed');
    press.dragged();
    await advanceTime(4000);
    expect(busy(stage)).toBe(true);
    send('drop');
    expect(choose(stage)).toBe(true);
    send('dragend');
    await advanceTime(10);
    expect(await listed(stage)).toContain('renamed');
    expect([busy(stage), types(stage)]).toEqual([false, [...OF_X, 'queue']]);
  });
});

it('a type chosen while X is written before the creation goes to Z', async () => {
  const stage = await createWorld({ autosave: true });

  shift(stage);
  let isKept = false;

  stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () => {
    isKept = choose(stage);
  });

  void stage.session.create('new');
  await advanceTime(50);
  expect(isKept).toBe(true);
  expect([openName(stage), types(stage)]).toEqual(['new', ['queue']]);
  expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
  expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
});

it('autosave, every write of X is refused: asked once, at the release; "Save" puts the type into Z', async () => {
  const stage = await createWorld({ autosave: true });

  shift(stage);
  stage.storage.break('writeText', SCHEMA_X.file);
  const asked = questions(stage);
  const press = take();
  const done = stage.session.create('new');

  press.dragged();
  await advanceTime(1200);
  expect([asked(), openName(stage)]).toEqual([0, 'x']);
  send('drop');
  expect(choose(stage)).toBe(true);
  send('dragend');
  await advanceTime(10);
  expect(asked()).toBe(1);
  stage.storage.mend();
  stage.session.answerLeave('save');
  await advanceTime(50);
  expect(await done).toEqual({ ok: true });
  expect([openName(stage), types(stage), asked()]).toEqual(['new', ['queue'], 1]);
  expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
});

it.each([
  ['an edit of the sheet', (stage: Stage) => shift(stage)],
  ['the refused write', () => {}],
])('every write of X is refused and X stays by %s', async (_, act) => {
  const stage = await createWorld({ autosave: true });

  stage.dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'Edited' } });
  stage.storage.break('writeText', SCHEMA_X.file);
  const asked = questions(stage);

  mouse.press();
  void stage.session.create('new');
  act(stage);
  mouse.release();
  await advanceTime(10);
  const shouldStay = _ === 'an edit of the sheet';

  expect(asked()).toBe(shouldStay ? 0 : 1);

  if (!shouldStay) {
    return stage.session.answerLeave('cancel');
  }

  expect([openName(stage), busy(stage), unsaved(stage)]).toEqual(['x', false, true]);
  expect(await listed(stage)).toContain('new');
  await advanceTime(5000);
  expect(stage.status()).toBe('error');
});

describe('Z did not open: the type is nowhere and does not come up at the next creation', () => {
  const other = (stage: Stage) =>
    stage.world
      .raw()
      .then((raw) => stage.world.put(MANIFEST, JSON.stringify({ ...raw, id: 'prj_other' })));
  const ROWS: Record<
    string,
    {
      autosave: boolean;
      hinder(stage: Stage): unknown;
      reply?: 'cancel' | 'save';
      notice: unknown;
      mend(stage: Stage): unknown;
    }
  > = {
    'the write is refused': {
      autosave: true,
      hinder: (stage) => stage.storage.break('writeText', NEW),
      notice: { kind: 'create' },
      mend: (stage) => stage.storage.mend(),
    },
    'another project is in the folder': {
      autosave: true,
      hinder: other,
      notice: { kind: 'create', error: { code: 'project_mismatch' } },
      mend: () => {},
    },
    'project.json cannot be read': {
      autosave: true,
      hinder: (stage) => stage.storage.break('readText', MANIFEST),
      notice: { kind: 'create' },
      mend: (stage) => stage.storage.mend(),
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
      hinder: (stage) => {
        shift(stage);
        stage.storage.break('writeText', SCHEMA_X.file);
      },
      reply: 'save',
      notice: { kind: 'unsaved' },
      mend: (stage) => stage.storage.mend(),
    },
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const row = ROWS[name]!;
    const stage = await createWorld({ autosave: row.autosave });
    const opened = stage.open();
    const manifest = await stage.world.get(MANIFEST);
    const files = await stage.world.names();

    await row.hinder(stage);
    mouse.press();
    const done = stage.session.create('new');

    expect(choose(stage)).toBe(true);
    mouse.release();
    await advanceTime(10);

    if (row.reply) {
      stage.session.answerLeave(row.reply);
    }

    await advanceTime(50);
    expect((await done).ok).toBe(false);
    expect(stage.open()).toBe(opened);
    expect(types(stage)).toEqual(OF_X);
    expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
    expect(await stage.world.names()).toEqual(files);

    if (row.notice === null) {
      expect(notice(stage)).toBeNull();
    } else {
      expect(notice(stage)).toMatchObject(row.notice as object);
    }

    expect(unsaved(stage)).toBe(!row.autosave);

    await row.mend(stage);
    await stage.world.put(MANIFEST, manifest);
    void stage.session.create('new');
    await advanceTime(10);

    if (stage.question()) {
      stage.session.answerLeave('discard');
    }

    await advanceTime(50);
    expect([openName(stage), types(stage)]).toEqual(['new', []]);
  });
});

it('Z is made, X stays because its contracts are not written: the type is nowhere', async () => {
  const stage = await createWorld();
  const opened = stage.open();

  await takeOut(stage, [CONTRACTS_PATH_X]);
  stage.storage.break('writeText', CONTRACTS_PATH_X);
  mouse.press();
  void stage.session.create('new');
  expect(choose(stage)).toBe(true);
  mouse.release();
  await advanceTime(50);
  expect(stage.open()).toBe(opened);
  expect(types(stage)).toEqual(OF_X);
  expect(await listed(stage)).toContain('new');
  expect(await typesIn(stage, NEW)).toEqual([]);
  expect(notice(stage) !== null || stage.status() === 'error', 'the refusal is told').toBe(true);

  stage.storage.mend();
  void stage.session.create('next');
  await advanceTime(10);

  if (stage.question()) {
    stage.session.answerLeave('save');
  }

  await advanceTime(50);
  expect([openName(stage), types(stage)]).toEqual(['next', []]);
});

describe('the window is closed right after the drop, autosave', () => {
  it('the window closes, the node is in the file of Z', async () => {
    const stage = await edited({ autosave: true });

    drawn(stage);
    const { done, go } = await creating(stage);

    expect(choose(stage)).toBe(true);
    const { guard, close } = guardOf(stage, { isAutosaveOn: true });
    const closing = close();

    go();
    await done;
    await closing.done;
    expect(guard.getState().open).toBe(false);
    expect(await typesIn(stage, NEW)).toEqual(['queue']);
    expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
  });
});

// The lists of the actions without a gesture were taken by this very file on 45e43ca.
describe('the journal of the storage', () => {
  const CREATE = [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/new.json',
    'readText project.json',
    'writeText project.json',
  ];
  const sheetWriteLog = (file: string) => [
    'readText project.json',
    `readBytes ${file}`,
    `writeText ${file}`,
    'readText project.json',
    'writeText project.json',
  ];
  const ROWS: Record<string, [(stage: Stage) => unknown, string[], string[]]> = {
    '"+" and Enter': [
      (stage) => {
        void stage.session.create('new');
      },
      CREATE,
      [],
    ],
    '"+" and a click on the empty sheet': [
      (stage) => {
        mouse.press();
        void stage.session.create('new');
        mouse.release();
      },
      CREATE,
      [],
    ],
    '"+" and a link that stays in X': [
      (stage) => {
        mouse.press();
        void stage.session.create('new');

        setTimeout(() => {
          stage.dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'Edited' } });
          mouse.release();
        }, 100);
      },
      [...CREATE, ...sheetWriteLog(SCHEMA_X.file)],
      OF_X,
    ],
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const [act, calls, shown] = ROWS[name]!;
    const stage = await edited({ autosave: true });

    vi.useFakeTimers();
    act(stage);
    await advanceTime(3000);
    expect(stage.calls()).toEqual(calls);
    expect(types(stage)).toEqual(shown);
  });

  it.each(['X is saved', 'X has an edit that is not written yet'])(
    'a type dragged after "+", %s: X is written only for its own edit, Z once more for the node',
    async (name) => {
      const stage = await createWorld({ autosave: true });
      const isOther = name !== 'X is saved';
      const textX = await stage.world.get(SCHEMA_X.file);

      if (isOther) {
        shift(stage);
      }

      const press = take();

      void stage.session.create('new');
      press.dragged();
      await advanceTime(500);
      send('drop');
      expect(choose(stage)).toBe(true);
      send('dragend');
      await advanceTime(3000);
      const before = isOther ? sheetWriteLog(SCHEMA_X.file) : [];

      expect(stage.calls()).toEqual([...before, ...CREATE, ...sheetWriteLog(NEW)]);
      expect(await typesIn(stage, NEW)).toEqual(['queue']);
      expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
      expect((await onDisk(stage)).place).toEqual(isOther ? MOVED_PLACE : START_PLACE);

      if (!isOther) {
        expect(await stage.world.get(SCHEMA_X.file)).toBe(textX);
      }

      expect((await listed(stage)).filter((title) => title === 'new')).toHaveLength(1);
      expect(await stage.world.has(OF_SCHEMA_Z[0])).toBe(true);
    },
  );
});

// The second check. A type is offered at every access to the storage and at every news of the session, so also at the
// last moment before the operation ends; what was accepted must be on one sheet, each once.
describe('a type accepted at any moment', () => {
  /** Offers a type at every news and at every write; the number of those accepted. */
  const offering = (stage: Stage) => {
    let accepted = 0;
    const offer = () => {
      if (busy(stage) && choose(stage)) {
        accepted += 1;
      }
    };

    stage.session.subscribe(offer);

    for (const file of [SCHEMA_X.file, NEW, MANIFEST]) {
      for (const nth of [1, 2]) {
        stage.storage.before({ op: 'writeText', ends: file, nth }, async () => {
          offer();
          await new Promise((resolve) => setTimeout(resolve, 20));
          offer();
        });
      }
    }

    return () => accepted;
  };

  const queues = (count: number) => Array<string>(count).fill('queue');

  it.each([
    ['let go before the write ends', 5],
    ['let go after the write ended', 300],
    ['let go after the limit of 1 s', 1500],
  ])('a renaming by a press outside, %s: all are in X', async (_name, ms) => {
    const stage = await createWorld();
    const count = offering(stage);

    mouse.press();
    const done = stage.session.rename(SCHEMA_X.id, 'renamed');

    await advanceTime(ms);
    mouse.release();
    await advanceTime(1500);
    expect(await done).toEqual({ ok: true });
    expect(count()).toBeGreaterThan(1);
    expect(busy(stage)).toBe(false);
    expect(await listed(stage)).toContain('renamed');
    expect(types(stage)).toEqual([...OF_X, ...queues(count())]);
  });

  it('a creation: all are in Z, none in X', async () => {
    const stage = await createWorld();
    const count = offering(stage);

    mouse.press();
    void stage.session.create('new');
    await advanceTime(5);
    mouse.release();
    await advanceTime(1500);
    expect(count()).toBeGreaterThan(2);
    expect([openName(stage), busy(stage), types(stage)]).toEqual(['new', false, queues(count())]);
    expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
  });

  it.each(['rename', 'remove', 'select', 'create'] as const)(
    'a creation that failed: none anywhere, and the next %s does not bring them back',
    async (next) => {
      const stage = await createWorld();

      stage.storage.break('writeText', NEW);
      let accepted = 0;
      const stop = stage.session.subscribe(() => {
        if (busy(stage) && choose(stage)) {
          accepted += 1;
        }
      });

      mouse.press();
      const done = stage.session.create('new');

      choose(stage);
      mouse.release();
      await advanceTime(100);
      stop();
      expect(accepted).toBeGreaterThan(0);
      expect(await done).toMatchObject({ ok: false });
      expect([openName(stage), types(stage)]).toEqual(['x', OF_X]);

      stage.storage.mend();
      const other = stage.session
        .getSnapshot()
        .project.manifest.schemas.find((entry) => entry.id !== SCHEMA_X.id)!;

      if (next === 'rename') {
        mouse.press();
        void stage.session.rename(SCHEMA_X.id, 'renamed');
        mouse.release();
      } else if (next === 'remove') {
        void stage.session.remove(other.id);
      } else if (next === 'select') {
        stage.session.select(other.id);
      } else {
        void stage.session.create('new');
      }

      await advanceTime(200);
      expect(busy(stage)).toBe(false);
      expect(types(stage)).not.toContain('queue');
      expect(await typesIn(stage, SCHEMA_X.file)).toEqual(OF_X);
    },
  );
});

describe('the window is closed right after a renaming by a press outside', () => {
  it.each([true, false])(
    'autosave %s: the node is written, or it is asked about',
    async (isAutosaveOn) => {
      const stage = await createWorld({ autosave: isAutosaveOn });
      const { guard, close } = guardOf(stage, { isAutosaveOn });

      mouse.press();
      void stage.session.rename(SCHEMA_X.id, 'renamed');
      await advanceTime(100);
      expect(choose(stage), 'the write is over, the button is still down').toBe(true);
      const closing = close();

      mouse.release();
      await advanceTime(100);

      if (!isAutosaveOn) {
        expect(guard.getState().open).toBe(true);
        expect(types(stage)).toEqual([...OF_X, 'queue']);
        guard.answer('save');
        await advanceTime(100);
      }

      await closing.done;
      expect(closing.stopped()).toBe(false);
      expect(await typesIn(stage, SCHEMA_X.file)).toEqual([...OF_X, 'queue']);
    },
  );
});

describe('no autosave, the press that began the creation went to "Save"', () => {
  const WRITES = [
    ['is written at once', { ms: 0, refused: false, questionsAsked: 0 }],
    ['is written for 3 s', { ms: 3000, refused: false, questionsAsked: 0 }],
    ['is refused at once', { ms: 0, refused: true, questionsAsked: 1 }],
    ['is refused after 3 s', { ms: 3000, refused: true, questionsAsked: 1 }],
  ] as const;

  it.each(WRITES)('X %s', async (_name, { ms, refused, questionsAsked }) => {
    const stage = await createWorld({ autosave: false });

    shift(stage);
    const asked = questions(stage);
    let isFirst = true;

    stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, async () => {
      if (!isFirst) {
        return;
      }

      isFirst = false;
      await new Promise((resolve) => setTimeout(resolve, ms));

      if (refused) {
        throw new Error('full');
      }
    });

    mouse.press();
    void stage.session.create('new');
    await advanceTime(400);
    expect([asked(), openName(stage)]).toEqual([0, 'x']);
    mouse.release();
    void stage.open().persistence.save();
    await advanceTime(ms + 500);
    expect(asked()).toBe(questionsAsked);

    if (refused) {
      expect([openName(stage), unsaved(stage)]).toEqual(['x', true]);
      stage.session.answerLeave('discard');
      await advanceTime(100);
      expect((await onDisk(stage)).place).toEqual(START_PLACE);
    } else {
      expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
    }

    expect([openName(stage), busy(stage)]).toEqual(['new', false]);
    expect(asked()).toBe(questionsAsked);
  });
});
