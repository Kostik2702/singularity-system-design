// SSD-905 (tester), through the session: what is confirmed during a creation and while the confirmed runs (S-4, S-9,
// G-14, G-24, G-26, G-31, G-32, G-34), and the journal of the storage without anything begun (NFR-1). The mouse and the
// keys: tests/e2e/save/create-held.spec.ts.
import { describe, expect, it } from 'vitest';
import { A, arrive, calm, world } from './support';
import type { World } from './support';

const done = { ok: true };
const refusedQuietly = { ok: false, error: null };
const NEW = 'schemas/zulu.json';

/** Z is being created and stands at the write of its file. */
async function creating(w: World) {
  const gate = w.stop('writeText', NEW);
  const created = w.session.create('Zulu');

  await arrive(gate, 'the write of Z');

  return { created, gate };
}

const writesOf = (w: World, file: string) =>
  w.calls().filter((c) => c === `writeText ${file}`).length;

describe('the order of what is confirmed', () => {
  it('three of them in the order of the presses, the way out after the last one', async () => {
    const w = await world();
    const { created, gate } = await creating(w);
    const order: string[] = [];
    const note = (what: string, action: Promise<unknown>) =>
      action.then((result) => (order.push(what), result));
    const all = [
      note('B1', w.session.rename(w.b.id, 'B1')),
      note('A1', w.session.rename(A.id, 'A1')),
      note('B gone', w.session.remove(w.b.id)),
      note('A2', w.session.rename(A.id, 'A2')),
    ];

    w.session.leave();
    let atLeave: string[] = [];

    w.onLeave.mockImplementation(() => (order.push('left'), (atLeave = w.names())));
    gate.release();
    expect(await created).toEqual(done);
    expect(await Promise.all(all)).toEqual([done, done, done, done]);
    await calm();
    // the last one is on the disk by then, and its promise tells it a few turns later
    expect(order.filter((what) => what !== 'left')).toEqual(['B1', 'A1', 'B gone', 'A2']);
    expect(atLeave).toEqual(['X', 'A2', 'Zulu']);
    expect(await w.onDisk()).toEqual(['X', 'A2', 'Zulu']);
    expect(writesOf(w, A.file)).toBe(2);
  });

  it('the middle one of three fails: the others are done, its message stays, the way out does not go', async () => {
    const w = await world();
    const { gate } = await creating(w);
    const middle = w.stop('writeText', w.b.file);
    const results = [
      w.session.rename(A.id, 'A1'),
      w.session.rename(w.b.id, 'B1'),
      w.session.rename(A.id, 'A2'),
    ];

    w.session.select(A.id);
    gate.release();
    await arrive(middle, 'the write of B');
    middle.fail();
    expect((await Promise.all(results)).map((r) => r.ok)).toEqual([true, false, true]);
    await calm();
    expect(await w.onDisk()).toEqual(['X', 'A2', 'Beta', 'Zulu']);
    expect([w.open(), w.now().notice?.kind, w.now().isBusy]).toEqual(['X', 'rename', false]);
    // the next way out is not held up by that failure
    w.session.select(A.id);
    await calm();
    expect(w.open()).toBe('A2');
  });

  it('X is deleted, then its neighbour renamed: the neighbour opens under its new name', async () => {
    const w = await world();
    const { gate } = await creating(w);
    const [removed, renamed] = [
      w.session.remove(w.now().session!.schemaId),
      w.session.rename(A.id, 'A1'),
    ];

    gate.release();
    expect([await removed, await renamed]).toEqual([done, done]);
    await calm();
    expect([w.open(), w.names()]).toEqual(['A1', ['A1', 'Beta', 'Zulu']]);
    expect(await w.files.json(A.file)).toMatchObject({ name: 'A1' });
  });

  it('a deletion confirmed twice, and a renaming of what is deleted: one silent, one told', async () => {
    const w = await world();
    const { gate } = await creating(w);
    const twice = [w.session.remove(w.b.id), w.session.remove(w.b.id)];

    gate.release();
    expect(await Promise.all(twice)).toEqual([done, done]);
    expect([w.now().notice, w.calls().filter((c) => c === `remove ${w.b.file}`)]).toEqual([
      null,
      [`remove ${w.b.file}`],
    ]);
    expect(await w.session.remove(w.b.id)).toEqual(done);
    expect(w.now().notice).toBeNull();
    expect((await w.session.rename(w.b.id, 'B1')).ok).toBe(false);
    expect(w.now().notice?.kind).toBe('rename');
  });

  it('a schema another program took out is not one deleted here: the disk is asked as before (SSD-835)', async () => {
    const w = await world();
    const project = await w.files.manifest();

    await w.disk.inner.writeText(
      `${w.now().project.dir}/project.json`,
      JSON.stringify({ ...project, schemas: project.schemas.filter((e) => e.id !== w.b.id) }),
    );
    expect(await w.session.remove(w.b.id)).toEqual(done);
    expect(w.calls()).toContain('readText project.json');
    expect(w.names()).toEqual(['X', 'Y']);
  });
});

describe('G-32 the creation is over, the queue is not', () => {
  /** B is being deleted, Z is in the list. */
  async function deleting(w: World) {
    const { created, gate } = await creating(w);
    const removed = w.session.remove(w.b.id);
    const second = w.stop('remove', w.b.file);

    gate.release();
    expect(await created).toEqual(done);
    await arrive(second, 'the removal of B');
    expect(w.now().isBusy).toBe(true);

    return { removed, second };
  }

  it('a name, another schema and the projects chosen now: the name, then the latest way out only', async () => {
    const w = await world();
    const { removed, second } = await deleting(w);
    const renamed = w.session.rename(A.id, 'A1');

    w.session.select(A.id);
    w.session.leave();
    await calm();
    expect([w.open(), w.onLeave.mock.calls.length]).toEqual(['X', 0]);
    second.release();
    expect([await removed, await renamed]).toEqual([done, done]);
    await calm();
    expect([w.open(), w.onLeave.mock.calls.length]).toEqual(['X', 1]);
    expect(await w.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it('G-34 a creation now is refused without a message; the next one makes one schema and opens it', async () => {
    const w = await world();
    const { second } = await deleting(w);

    expect(await w.session.create('Third')).toEqual(refusedQuietly);
    second.release();
    await calm();
    expect([w.names(), w.now().notice]).toEqual([['X', 'Y', 'Zulu'], null]);
    expect(await w.session.create('Third')).toEqual(done);
    expect([w.open(), await w.onDisk()]).toEqual(['Third', ['X', 'Y', 'Zulu', 'Third']]);
  });

  it.each(['rename', 'remove', 'leave', 'select'] as const)(
    '%s pressed at every moment the screen looks free: nothing is lost, nothing gets ahead',
    async (what) => {
      const w = await world();
      const { gate } = await creating(w);

      w.session.addLater!({ type: 'queue' });
      const queued = [w.session.rename(w.b.id, 'B1'), w.session.rename(w.b.id, 'B2')];
      const asked: Promise<{ ok: boolean }>[] = [];
      let free = 0;
      const stop = w.session.subscribe(() => {
        if (w.now().isBusy || free > 0) {
          return;
        }

        free += 1;

        if (what === 'rename') {
          asked.push(w.session.rename(A.id, 'A1'));
        } else if (what === 'remove') {
          asked.push(w.session.remove(A.id));
        } else if (what === 'leave') {
          w.session.leave();
        } else {
          w.session.select(A.id);
        }
      });

      gate.release();
      expect(await Promise.all(queued)).toEqual([done, done]);
      expect(await Promise.all(asked)).toEqual(asked.map(() => done));
      await calm();
      stop();
      expect(free).toBe(1);
      const first = what === 'rename' ? 'A1' : 'Y';

      expect(await w.onDisk()).toEqual(
        ['X', first, 'B2', 'Zulu'].filter((name) => what !== 'remove' || name !== 'Y'),
      );
      expect([w.open(), w.onLeave.mock.calls.length]).toEqual([
        what === 'select' ? 'Y' : 'X',
        what === 'leave' ? 1 : 0,
      ]);
      expect(w.now().notice).toBeNull();
    },
  );
});

describe('G-4 what keeps X and what does not', () => {
  it('let go in the very step in which the creation ends: Z opens; a moment later: X stays', async () => {
    for (const late of [false, true]) {
      const w = await world();
      const { created, gate } = await creating(w);
      const release = w.session.holdOpen!();

      if (!late) {
        release();
      }

      gate.release();
      await created;
      release();
      await calm();
      expect(w.open()).toBe(late ? 'X' : 'Zulu');
    }
  });

  it('nothing is left of it for the next creation', async () => {
    const w = await world();
    const { gate } = await creating(w);
    const release = w.session.holdOpen!();

    void w.session.rename(A.id, 'A1');
    gate.release();
    await calm();
    release();
    expect(w.open()).toBe('X');
    await w.session.create('Next');
    expect(w.open()).toBe('Next');
  });
});

describe('S-9 the window is closed', () => {
  it('during the creation, with two confirmed and a field open: it waits for the writes, not for the field', async () => {
    const w = await world();
    const { gate } = await creating(w);

    w.session.holdOpen!();
    void w.session.rename(A.id, 'A1');
    void w.session.remove(w.b.id);
    const closing = w.close();

    await calm();
    expect(closing.done()).toBe(false);
    const last = w.stop('remove', w.b.file);

    gate.release();
    await arrive(last, 'the removal of B');
    await calm();
    expect(closing.done(), 'the last of the queue is waited for').toBe(false);
    last.release();
    await calm();
    expect([closing.done(), closing.stopped()]).toEqual([true, false]);
    expect(w.guard.getState().open).toBe(false);
    expect(await w.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it('asked in the queue itself, a name confirmed after that: waited for too', async () => {
    const w = await world();
    const { gate } = await creating(w);

    void w.session.remove(w.b.id);
    const second = w.stop('remove', w.b.file);

    gate.release();
    await arrive(second, 'the removal of B');
    const closing = w.close();

    void w.session.rename(A.id, 'A1');
    second.release();
    await calm();
    expect([closing.done(), closing.stopped()]).toEqual([true, false]);
    expect(await w.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it.each(['the creation', 'the confirmed name'])(
    '%s fails: its question, not a silent close',
    async (what) => {
      const w = await world();
      const { gate } = await creating(w);
      const name = w.stop('writeText', A.file);

      void w.session.rename(A.id, 'A1');
      const closing = w.close();

      await calm();

      if (what === 'the creation') {
        gate.fail();
      } else {
        gate.release();
      }

      await arrive(name, 'the write of A');

      if (what === 'the creation') {
        name.release();
      } else {
        name.fail();
      }

      await calm();
      expect(closing.done()).toBe(false);
      expect(w.guard.getState()).toMatchObject({ open: true, kind: 'operation' });
      w.guard.answer('cancel');
      await calm();
      expect([closing.done(), closing.stopped()]).toEqual([true, true]);
    },
  );
});

describe('NFR-1 the journal of the storage; taken by this very file on b91385b', () => {
  const RENAME = (file: string) => [
    `readBytes ${file}`,
    'readText project.json',
    `writeText ${file}`,
    'readText project.json',
    'writeText project.json',
  ];
  const CREATE = [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/zulu.json',
    'readText project.json',
    'writeText project.json',
  ];
  const ROWS: Record<string, [(w: World) => Promise<unknown>, (w: World) => string[]]> = {
    'a creation': [(w) => w.session.create('Zulu'), () => CREATE],
    'a renaming': [(w) => w.session.rename(A.id, 'A1'), () => RENAME(A.file)],
    'a deletion of another': [
      (w) => w.session.remove(w.b.id),
      (w) => [
        'readText project.json',
        'writeText project.json',
        `readBytes ${w.b.file}`,
        `readBytes ${w.b.file.replace('.json', '.contracts.json')}`,
        `remove ${w.b.file}`,
      ],
    ],
    'a creation, then the way to A': [
      (w) => {
        const created = w.session.create('Zulu');

        w.session.select(A.id);

        return created;
      },
      () => [...CREATE, `readText ${A.file}`],
    ],
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const w = await world();

    await ROWS[name]![0](w);
    await calm();
    expect(w.calls()).toEqual(ROWS[name]![1](w));
  });
});
