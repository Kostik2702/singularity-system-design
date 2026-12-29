// SSD-946 (tester): the choice of Y waits both for the return of X and for the button that is down in the header (SSD-924).
// Whatever comes first, Y opens once nothing is written and nothing is pressed; the wait itself writes nothing. A creation
// does the same: the new schema does not take the place of the button that is down (G-27 of SSD-924).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageError } from '../../../src/storage/errors';
import { XC, X, Z as Y, lose, room } from './loss';
import type { Stage } from './loss';
import { park } from './move';
import { until } from './stage';

const nap = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

let header: HTMLElement;
const fire = (type: string, buttons: number, on: Element | Document = header) =>
  on.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));
const press = () => fire('mousedown', 1);
const release = () => fire('mouseup', 0);

beforeEach(() => {
  header = document.createElement('div');
  header.setAttribute('data-top-bar', '');
  document.body.append(header);
});
afterEach(async () => {
  release();
  await nap(10);
  header.remove();
});

/** X is lost, Y is chosen and its reading stands until `read`; the write of the contracts of X stands until `write`. */
async function choosing(saved: boolean) {
  const s = await room();

  await lose(s, 'whole');
  await s.session.rename(Y.id, 'Y1');
  s.st.log = [];
  const gate = () => {
    let open: (ok: boolean) => void = () => {};
    let reach = () => {};
    const passed = new Promise<boolean>((resolve) => (open = resolve));
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const at = async () => {
      reach();

      if (!(await passed)) {
        throw new StorageError('io', 'refused once', {});
      }
    };

    return { at, reached, go: () => open(true), fail: () => open(false) };
  };

  const [read, write] = [gate(), gate()];

  s.st.before('readText', Y.file, 1, read.at);
  s.st.before('writeText', XC, 1, write.at);
  s.session.select(Y.id);
  await read.reached;

  if (saved) {
    void s.save();
    await write.reached;
  }

  return { s, read, write };
}

const isOpen = (s: Stage) => s.open().schemaId;
const writes = (s: Stage) => s.calls().filter((c) => /^(write|remove)/.test(c));
/** What «Save» alone writes for a lost X: nobody goes anywhere. */
const plainSave = async () => {
  const s = await room();

  await lose(s, 'whole');
  await s.session.rename(Y.id, 'Y1');
  s.st.log = [];
  await s.save();
  expect(writes(s)).toContain(`writeText ${XC}`);

  return writes(s);
};

const opened = async (s: Stage, nothing = false) => {
  const wrote = nothing ? [] : await plainSave();

  await until(() => expect(isOpen(s)).toBe(Y.id));
  await until(() => expect(s.session.getSnapshot().busy).toBe(false));
  expect(writes(s)).toEqual(wrote);
  expect(s.question()).toBeNull();
  expect(s.session.getSnapshot().notice).toBeNull();
};

describe('a button down in the header while X is written', () => {
  it('held longer than the limit: Y opens after the write, the release is not needed', async () => {
    const { s, read, write } = await choosing(true);

    press();
    read.go();
    await nap(1300);
    expect(isOpen(s)).toBe(X.id);
    write.go();
    await opened(s);
  });

  it('pressed for the second time while the write stands: Y waits for that release too', async () => {
    const { s, read, write } = await choosing(true);

    press();
    read.go();
    await nap();
    release();
    await nap();
    press();
    write.go();
    await nap(300);
    expect(isOpen(s)).toBe(X.id);
    release();
    await opened(s);
  });

  it('pressed for the first time while the write stands, released outside the window', async () => {
    const { s, read, write } = await choosing(true);

    read.go();
    await nap();
    press();
    write.go();
    await nap(300);
    expect(isOpen(s)).toBe(X.id);
    // the release never comes: the limit of 1 s
    await opened(s);
  });

  it('the click of the held button saves X: the write is waited for, and it is the only one', async () => {
    const { s, read, write } = await choosing(false);

    press();
    read.go();
    await nap();
    release();
    void s.save();
    await write.reached;
    await nap();
    expect(isOpen(s)).toBe(X.id);
    write.go();
    await opened(s);
  });

  it('the click of the second press saves X as well, and that write is refused: X stays', async () => {
    const { s, read, write } = await choosing(true);

    press();
    read.go();
    await nap();
    release();
    await nap();
    press();
    // nothing is left of the first refusal but the second one
    s.st.break('writeText', XC);
    release();
    void s.save();
    write.fail();
    await until(() => expect(s.session.getSnapshot().busy).toBe(false));
    expect(isOpen(s)).toBe(X.id);
    expect(s.status()).toBe('error');
    s.st.mend();
    await s.save();
    expect(await s.titleOnDisk()).toBe('loaded');
  });

  it('nothing is saved, the button is held longer than the limit: Y opens, nothing is written', async () => {
    const { s, read } = await choosing(false);

    press();
    read.go();
    await nap(300);
    expect(isOpen(s)).toBe(X.id);
    await opened(s, true);
  });
});

describe('a creation, a button down in the header while the contracts of X are written', () => {
  /** X is lost and saved while N is written; `write` holds its contracts, `sheet` the file of N. */
  async function creating(saved = true) {
    const s = await room();

    await lose(s, 'whole');
    await s.session.rename(Y.id, 'Y1');
    const x = s.open();
    const sheet = park(s, 'schemas/n.json');
    const write = park(s, XC);
    let ended = false;
    const done = s.session.create('N').then((result) => ((ended = true), result));

    await sheet.reached;

    if (saved) {
      void x.persistence.save();
    }

    sheet.go();

    if (saved) {
      await write.reached;
    }

    await nap();
    const name = () =>
      s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === isOpen(s))?.name;
    const isX = () => expect(s.open()).toBe(x);

    return { s, x, write, done, name, isX, ended: () => ended };
  }

  type Creating = Awaited<ReturnType<typeof creating>>;
  const created = async ({ s, done, name }: Creating) => {
    expect(await done).toEqual({ ok: true });
    await until(() => expect(name()).toBe('N'));
    expect(s.session.getSnapshot()).toMatchObject({ busy: false, notice: null });
    expect(s.question()).toBeNull();
  };

  it('N is not opened under the button, the release opens it, the contracts are on the disk', async () => {
    const c = await creating();

    c.isX();
    press();
    c.write.go();
    await nap(300);
    c.isX();
    expect(await c.s.titleOnDisk()).toBe('loaded');
    release();
    await created(c);
    expect(await c.s.titleOnDisk()).toBe('loaded');
  });

  it('the release never comes: N opens at the limit of 1 s, not later', async () => {
    const c = await creating();

    press();
    c.write.go();
    const from = Date.now();

    await nap(500);
    c.isX();
    await created(c);
    expect(Date.now() - from).toBeLessThan(2500);
  });

  it('released and pressed again while the write stands: the second release is waited for too', async () => {
    const c = await creating();

    press();
    await nap();
    release();
    await nap();
    press();
    c.write.go();
    await nap(300);
    c.isX();
    release();
    await created(c);
  });

  it('released before the write ends: N opens at its end, the button adds no wait', async () => {
    const c = await creating();

    press();
    await nap();
    release();
    await nap(200);
    c.isX();
    c.write.go();
    await created(c);
  });

  it('the click of the button saves X again: N waits for that write', async () => {
    const c = await creating();

    press();
    c.write.go();
    await nap(200);
    c.isX();
    c.s.retitle('again');
    const second = park(c.s, XC);

    release();
    void c.x.persistence.save();
    await second.reached;
    await nap(100);
    c.isX();
    second.go();
    await c.done;
    expect(await c.s.titleOnDisk()).toBe('again');
  });

  it('that write is refused: X stays with its contracts, the creation ends', async () => {
    const c = await creating();

    press();
    c.write.go();
    await nap(200);
    // nothing of X is changed since: the refusal alone keeps it
    c.s.st.break('writeText', X.file);
    c.s.move(555);
    release();
    void c.x.persistence.save();
    expect(await c.done).toEqual({ ok: true });
    c.isX();
    expect(c.s.status()).toBe('error');
    c.s.st.mend();
    await c.x.persistence.save();
    expect((await c.s.nodeOnDisk()).x).toBe(555);
  });

  it('nothing of X is written: the button down in the header is waited for as before', async () => {
    const c = await creating(false);

    release();
    await created(c);
    const again = c.s.session.create('M');

    press();
    await nap(300);
    expect(c.name()).toBe('N');
    release();
    expect(await again).toEqual({ ok: true });
    expect(c.name()).toBe('M');
  });

  it('X has changes and "Don\'t save" is the answer: N waits for the button, X on the disk is as it was', async () => {
    const s = await room();
    const before = await s.nodeOnDisk();

    s.move(555);
    const x = s.open();
    const sheet = park(s, 'schemas/n.json');
    const done = s.session.create('N');

    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    await sheet.reached;
    press();
    sheet.go();
    await nap(300);
    expect(s.open()).toBe(x);
    release();
    expect(await done).toEqual({ ok: true });
    expect(s.open()).not.toBe(x);
    expect(await s.nodeOnDisk()).toEqual(before);
    expect(s.session.getSnapshot()).toMatchObject({ busy: false, notice: null });
  });

  it('the window is closed while the button is down: it waits for the write and for no more than the limit', async () => {
    const c = await creating();

    press();
    let closed = false;
    const closing = c.s.session.unsavedWork.flush().then(() => (closed = true));

    await nap(200);
    expect(closed).toBe(false);
    c.write.go();
    const from = Date.now();

    await closing;
    expect(Date.now() - from).toBeLessThan(2500);
    expect(c.ended()).toBe(true);
    expect(await c.s.titleOnDisk()).toBe('loaded');
  });
});
