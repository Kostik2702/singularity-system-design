// The choice of Y waits for both the return of X and the button that is down in the header;
// the wait itself writes nothing, and a creation does the same.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageError } from '@/storage/errors';
import { CONTRACTS_PATH_X, SCHEMA_X, SCHEMA_Z as fixtureY, lose, createRoom } from './loss';
import type { Stage } from './loss';
import { park } from './move';
import { waitUntil } from './stage';

function nap(ms = 60) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let header: HTMLElement;

function fire(type: string, buttons: number, on: Element | Document = header) {
  return on.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));
}

function press() {
  return fire('mousedown', 1);
}

function release() {
  return fire('mouseup', 0);
}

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
async function choosing(isSaved: boolean) {
  const stage = await createRoom();

  await lose(stage, 'whole');
  await stage.session.rename(fixtureY.id, 'Y1');
  stage.storage.log = [];
  const gate = () => {
    let open: (ok: boolean) => void = () => {};
    let reach = () => {};
    const passed = new Promise<boolean>((resolve) => {
      open = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      reach = resolve;
    });
    const at = async () => {
      reach();

      const isPassed = await passed;

      if (!isPassed) {
        throw new StorageError('io', 'refused once', {});
      }
    };

    return { at, reached, go: () => open(true), fail: () => open(false) };
  };

  const [read, write] = [gate(), gate()];

  stage.storage.before({ op: 'readText', ends: fixtureY.file, nth: 1 }, read.at);
  stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, write.at);
  stage.session.select(fixtureY.id);
  await read.reached;

  if (isSaved) {
    void stage.save();
    await write.reached;
  }

  return { stage, read, write };
}

function openId(stage: Stage) {
  return stage.open().schemaId;
}

function writes(stage: Stage) {
  return stage.calls().filter((call) => /^(write|remove)/.test(call));
}

/** What «Save» alone writes for a lost X: nobody goes anywhere. */
async function plainSave() {
  const stage = await createRoom();

  await lose(stage, 'whole');
  await stage.session.rename(fixtureY.id, 'Y1');
  stage.storage.log = [];
  await stage.save();
  expect(writes(stage)).toContain(`writeText ${CONTRACTS_PATH_X}`);

  return writes(stage);
}

async function opened(stage: Stage, { isNothingWritten } = { isNothingWritten: false }) {
  const wrote = isNothingWritten ? [] : await plainSave();

  await waitUntil(() => expect(openId(stage)).toBe(fixtureY.id));
  await waitUntil(() => expect(stage.session.getSnapshot().isBusy).toBe(false));
  expect(writes(stage)).toEqual(wrote);
  expect(stage.question()).toBeNull();
  expect(stage.session.getSnapshot().notice).toBeNull();
}

describe('a button down in the header while X is written', () => {
  it('held longer than the limit: Y opens after the write, the release is not needed', async () => {
    const { stage, read, write } = await choosing(true);

    press();
    read.go();
    await nap(1300);
    expect(openId(stage)).toBe(SCHEMA_X.id);
    write.go();
    await opened(stage);
  });

  it('pressed for the second time while the write stands: Y waits for that release too', async () => {
    const { stage, read, write } = await choosing(true);

    press();
    read.go();
    await nap();
    release();
    await nap();
    press();
    write.go();
    await nap(300);
    expect(openId(stage)).toBe(SCHEMA_X.id);
    release();
    await opened(stage);
  });

  it('pressed for the first time while the write stands, released outside the window', async () => {
    const { stage, read, write } = await choosing(true);

    read.go();
    await nap();
    press();
    write.go();
    await nap(300);
    expect(openId(stage)).toBe(SCHEMA_X.id);
    // the release never comes: the limit of 1 s
    await opened(stage);
  });

  it('the click of the held button saves X: the write is waited for, and it is the only one', async () => {
    const { stage, read, write } = await choosing(false);

    press();
    read.go();
    await nap();
    release();
    void stage.save();
    await write.reached;
    await nap();
    expect(openId(stage)).toBe(SCHEMA_X.id);
    write.go();
    await opened(stage);
  });

  it('the click of the second press saves X as well, and that write is refused: X stays', async () => {
    const { stage, read, write } = await choosing(true);

    press();
    read.go();
    await nap();
    release();
    await nap();
    press();
    // nothing is left of the first refusal but the second one
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    release();
    void stage.save();
    write.fail();
    await waitUntil(() => expect(stage.session.getSnapshot().isBusy).toBe(false));
    expect(openId(stage)).toBe(SCHEMA_X.id);
    expect(stage.status()).toBe('error');
    stage.storage.mend();
    await stage.save();
    expect(await stage.titleOnDisk()).toBe('loaded');
  });

  it('nothing is saved, the button is held longer than the limit: Y opens, nothing is written', async () => {
    const { stage, read } = await choosing(false);

    press();
    read.go();
    await nap(300);
    expect(openId(stage)).toBe(SCHEMA_X.id);
    await opened(stage, { isNothingWritten: true });
  });
});

describe('a creation, a button down in the header while the contracts of X are written', () => {
  /** X is lost and saved while N is written; `write` holds its contracts, `sheet` the file of N. */
  async function startCreating(isSaved = true) {
    const stage = await createRoom();

    await lose(stage, 'whole');
    await stage.session.rename(fixtureY.id, 'Y1');
    const openSession = stage.open();
    const sheet = park(stage, 'schemas/n.json');
    const write = park(stage, CONTRACTS_PATH_X);
    let isEnded = false;
    const done = stage.session.create('N').then((result) => {
      isEnded = true;

      return result;
    });

    await sheet.reached;

    if (isSaved) {
      void openSession.persistence.save();
    }

    sheet.go();

    if (isSaved) {
      await write.reached;
    }

    await nap();
    const name = () =>
      stage.session
        .getSnapshot()
        .project.manifest.schemas.find((entry) => entry.id === openId(stage))?.name;
    const expectX = () => expect(stage.open()).toBe(openSession);

    return { stage, openSession, write, done, name, expectX, ended: () => isEnded };
  }

  type Creating = Awaited<ReturnType<typeof startCreating>>;
  const created = async ({ stage, done, name }: Creating) => {
    expect(await done).toEqual({ ok: true });
    await waitUntil(() => expect(name()).toBe('N'));
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: false, notice: null });
    expect(stage.question()).toBeNull();
  };

  it('N is not opened under the button, the release opens it, the contracts are on the disk', async () => {
    const creating = await startCreating();

    creating.expectX();
    press();
    creating.write.go();
    await nap(300);
    creating.expectX();
    expect(await creating.stage.titleOnDisk()).toBe('loaded');
    release();
    await created(creating);
    expect(await creating.stage.titleOnDisk()).toBe('loaded');
  });

  it('the release never comes: N opens at the limit of 1 s, not later', async () => {
    const creating = await startCreating();

    press();
    creating.write.go();
    const from = Date.now();

    await nap(500);
    creating.expectX();
    await created(creating);
    expect(Date.now() - from).toBeLessThan(2500);
  });

  it('released and pressed again while the write stands: the second release is waited for too', async () => {
    const creating = await startCreating();

    press();
    await nap();
    release();
    await nap();
    press();
    creating.write.go();
    await nap(300);
    creating.expectX();
    release();
    await created(creating);
  });

  it('released before the write ends: N opens at its end, the button adds no wait', async () => {
    const creating = await startCreating();

    press();
    await nap();
    release();
    await nap(200);
    creating.expectX();
    creating.write.go();
    await created(creating);
  });

  it('the click of the button saves X again: N waits for that write', async () => {
    const creating = await startCreating();

    press();
    creating.write.go();
    await nap(200);
    creating.expectX();
    creating.stage.retitle('again');
    const second = park(creating.stage, CONTRACTS_PATH_X);

    release();
    void creating.openSession.persistence.save();
    await second.reached;
    await nap(100);
    creating.expectX();
    second.go();
    await creating.done;
    expect(await creating.stage.titleOnDisk()).toBe('again');
  });

  it('that write is refused: X stays with its contracts, the creation ends', async () => {
    const creating = await startCreating();

    press();
    creating.write.go();
    await nap(200);
    // nothing of X is changed since: the refusal alone keeps it
    creating.stage.storage.break('writeText', SCHEMA_X.file);
    creating.stage.move(555);
    release();
    void creating.openSession.persistence.save();
    expect(await creating.done).toEqual({ ok: true });
    creating.expectX();
    expect(creating.stage.status()).toBe('error');
    creating.stage.storage.mend();
    await creating.openSession.persistence.save();
    expect((await creating.stage.nodeOnDisk()).x).toBe(555);
  });

  it('nothing of X is written: the button down in the header is waited for as before', async () => {
    const creating = await startCreating(false);

    release();
    await created(creating);
    const again = creating.stage.session.create('M');

    press();
    await nap(300);
    expect(creating.name()).toBe('N');
    release();
    expect(await again).toEqual({ ok: true });
    expect(creating.name()).toBe('M');
  });

  it('X has changes and "Don\'t save" is the answer: N waits for the button, X on the disk is as it was', async () => {
    const stage = await createRoom();
    const before = await stage.nodeOnDisk();

    stage.move(555);
    const openSession = stage.open();
    const sheet = park(stage, 'schemas/n.json');
    const done = stage.session.create('N');

    await waitUntil(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    await sheet.reached;
    press();
    sheet.go();
    await nap(300);
    expect(stage.open()).toBe(openSession);
    release();
    expect(await done).toEqual({ ok: true });
    expect(stage.open()).not.toBe(openSession);
    expect(await stage.nodeOnDisk()).toEqual(before);
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: false, notice: null });
  });

  it('the window is closed while the button is down: it waits for the write and for no more than the limit', async () => {
    const creating = await startCreating();

    press();
    let isClosed = false;
    const closing = creating.stage.session.unsavedWork.flush().then(() => {
      isClosed = true;

      return isClosed;
    });

    await nap(200);
    expect(isClosed).toBe(false);
    creating.write.go();
    const from = Date.now();

    await closing;
    expect(Date.now() - from).toBeLessThan(2500);
    expect(creating.ended()).toBe(true);
    expect(await creating.stage.titleOnDisk()).toBe('loaded');
  });
});
