// SSD-905 (tester), through the session: what is confirmed during a creation and while the confirmed runs (S-4, S-9,
// G-14, G-24, G-26, G-31, G-32, G-34), and the journal of the storage without anything begun (NFR-1). The mouse and the
// keys: tests/e2e/save/create-held.spec.ts.
import { describe, expect, it } from 'vitest';
import { A, arrive, calm, createWorld } from './support';
import type { World } from './support';

const done = { ok: true };
const refusedQuietly = { ok: false, error: null };
const NEW = 'schemas/zulu.json';

/** Z is being created and stands at the write of its file. */
async function creating(world: World) {
  const gate = world.stop('writeText', NEW);
  const created = world.session.create('Zulu');

  await arrive(gate, 'the write of Z');

  return { created, gate };
}

function writesOf(world: World, file: string) {
  return world.calls().filter((call) => call === `writeText ${file}`).length;
}

describe('the order of what is confirmed', () => {
  it('three of them in the order of the presses, the way out after the last one', async () => {
    const world = await createWorld();
    const { created, gate } = await creating(world);
    const order: string[] = [];
    const note = (what: string, action: Promise<unknown>) =>
      action.then((result) => (order.push(what), result));
    const all = [
      note('B1', world.session.rename(world.entryB.id, 'B1')),
      note('A1', world.session.rename(A.id, 'A1')),
      note('B gone', world.session.remove(world.entryB.id)),
      note('A2', world.session.rename(A.id, 'A2')),
    ];

    world.session.leave();
    let atLeave: string[] = [];

    world.onLeave.mockImplementation(() => {
      order.push('left');
      atLeave = world.names();

      return atLeave;
    });
    gate.release();
    expect(await created).toEqual(done);
    expect(await Promise.all(all)).toEqual([done, done, done, done]);
    await calm();
    // the last one is on the disk by then, and its promise tells it a few turns later
    expect(order.filter((what) => what !== 'left')).toEqual(['B1', 'A1', 'B gone', 'A2']);
    expect(atLeave).toEqual(['X', 'A2', 'Zulu']);
    expect(await world.onDisk()).toEqual(['X', 'A2', 'Zulu']);
    expect(writesOf(world, A.file)).toBe(2);
  });

  it('the middle one of three fails: the others are done, its message stays, the way out does not go', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);
    const middle = world.stop('writeText', world.entryB.file);
    const results = [
      world.session.rename(A.id, 'A1'),
      world.session.rename(world.entryB.id, 'B1'),
      world.session.rename(A.id, 'A2'),
    ];

    world.session.select(A.id);
    gate.release();
    await arrive(middle, 'the write of B');
    middle.fail();
    expect((await Promise.all(results)).map((result) => result.ok)).toEqual([true, false, true]);
    await calm();
    expect(await world.onDisk()).toEqual(['X', 'A2', 'Beta', 'Zulu']);
    expect([world.open(), world.now().notice?.kind, world.now().isBusy]).toEqual([
      'X',
      'rename',
      false,
    ]);
    // the next way out is not held up by that failure
    world.session.select(A.id);
    await calm();
    expect(world.open()).toBe('A2');
  });

  it('X is deleted, then its neighbour renamed: the neighbour opens under its new name', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);
    const [removed, renamed] = [
      world.session.remove(world.now().session!.schemaId),
      world.session.rename(A.id, 'A1'),
    ];

    gate.release();
    expect([await removed, await renamed]).toEqual([done, done]);
    await calm();
    expect([world.open(), world.names()]).toEqual(['A1', ['A1', 'Beta', 'Zulu']]);
    expect(await world.files.json(A.file)).toMatchObject({ name: 'A1' });
  });

  it('a deletion confirmed twice, and a renaming of what is deleted: one silent, one told', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);
    const twice = [world.session.remove(world.entryB.id), world.session.remove(world.entryB.id)];

    gate.release();
    expect(await Promise.all(twice)).toEqual([done, done]);
    expect([
      world.now().notice,
      world.calls().filter((call) => call === `remove ${world.entryB.file}`),
    ]).toEqual([null, [`remove ${world.entryB.file}`]]);
    expect(await world.session.remove(world.entryB.id)).toEqual(done);
    expect(world.now().notice).toBeNull();
    expect((await world.session.rename(world.entryB.id, 'B1')).ok).toBe(false);
    expect(world.now().notice?.kind).toBe('rename');
  });

  it('a schema another program took out is not one deleted here: the disk is asked as before (SSD-835)', async () => {
    const world = await createWorld();
    const project = await world.files.manifest();

    await world.disk.inner.writeText(
      `${world.now().project.dir}/project.json`,
      JSON.stringify({
        ...project,
        schemas: project.schemas.filter((entry) => entry.id !== world.entryB.id),
      }),
    );
    expect(await world.session.remove(world.entryB.id)).toEqual(done);
    expect(world.calls()).toContain('readText project.json');
    expect(world.names()).toEqual(['X', 'Y']);
  });
});

describe('G-32 the creation is over, the queue is not', () => {
  /** B is being deleted, Z is in the list. */
  async function deleting(world: World) {
    const { created, gate } = await creating(world);
    const removed = world.session.remove(world.entryB.id);
    const second = world.stop('remove', world.entryB.file);

    gate.release();
    expect(await created).toEqual(done);
    await arrive(second, 'the removal of B');
    expect(world.now().isBusy).toBe(true);

    return { removed, second };
  }

  it('a name, another schema and the projects chosen now: the name, then the latest way out only', async () => {
    const world = await createWorld();
    const { removed, second } = await deleting(world);
    const renamed = world.session.rename(A.id, 'A1');

    world.session.select(A.id);
    world.session.leave();
    await calm();
    expect([world.open(), world.onLeave.mock.calls.length]).toEqual(['X', 0]);
    second.release();
    expect([await removed, await renamed]).toEqual([done, done]);
    await calm();
    expect([world.open(), world.onLeave.mock.calls.length]).toEqual(['X', 1]);
    expect(await world.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it('G-34 a creation now is refused without a message; the next one makes one schema and opens it', async () => {
    const world = await createWorld();
    const { second } = await deleting(world);

    expect(await world.session.create('Third')).toEqual(refusedQuietly);
    second.release();
    await calm();
    expect([world.names(), world.now().notice]).toEqual([['X', 'Y', 'Zulu'], null]);
    expect(await world.session.create('Third')).toEqual(done);
    expect([world.open(), await world.onDisk()]).toEqual(['Third', ['X', 'Y', 'Zulu', 'Third']]);
  });

  it.each(['rename', 'remove', 'leave', 'select'] as const)(
    '%s pressed at every moment the screen looks free: nothing is lost, nothing gets ahead',
    async (what) => {
      const world = await createWorld();
      const { gate } = await creating(world);

      world.session.addLater!({ type: 'queue' });
      const queued = [
        world.session.rename(world.entryB.id, 'B1'),
        world.session.rename(world.entryB.id, 'B2'),
      ];
      const asked: Promise<{ ok: boolean }>[] = [];
      let free = 0;
      const stop = world.session.subscribe(() => {
        if (world.now().isBusy || free > 0) {
          return;
        }

        free += 1;

        if (what === 'rename') {
          asked.push(world.session.rename(A.id, 'A1'));
        } else if (what === 'remove') {
          asked.push(world.session.remove(A.id));
        } else if (what === 'leave') {
          world.session.leave();
        } else {
          world.session.select(A.id);
        }
      });

      gate.release();
      expect(await Promise.all(queued)).toEqual([done, done]);
      expect(await Promise.all(asked)).toEqual(asked.map(() => done));
      await calm();
      stop();
      expect(free).toBe(1);
      const first = what === 'rename' ? 'A1' : 'Y';

      expect(await world.onDisk()).toEqual(
        ['X', first, 'B2', 'Zulu'].filter((name) => what !== 'remove' || name !== 'Y'),
      );
      expect([world.open(), world.onLeave.mock.calls.length]).toEqual([
        what === 'select' ? 'Y' : 'X',
        what === 'leave' ? 1 : 0,
      ]);
      expect(world.now().notice).toBeNull();
    },
  );
});

describe('G-4 what keeps X and what does not', () => {
  it('let go in the very step in which the creation ends: Z opens; a moment later: X stays', async () => {
    for (const late of [false, true]) {
      const world = await createWorld();
      const { created, gate } = await creating(world);
      const release = world.session.holdOpen!();

      if (!late) {
        release();
      }

      gate.release();
      await created;
      release();
      await calm();
      expect(world.open()).toBe(late ? 'X' : 'Zulu');
    }
  });

  it('nothing is left of it for the next creation', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);
    const release = world.session.holdOpen!();

    void world.session.rename(A.id, 'A1');
    gate.release();
    await calm();
    release();
    expect(world.open()).toBe('X');
    await world.session.create('Next');
    expect(world.open()).toBe('Next');
  });
});

describe('S-9 the window is closed', () => {
  it('during the creation, with two confirmed and a field open: it waits for the writes, not for the field', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);

    world.session.holdOpen!();
    void world.session.rename(A.id, 'A1');
    void world.session.remove(world.entryB.id);
    const closing = world.close();

    await calm();
    expect(closing.done()).toBe(false);
    const last = world.stop('remove', world.entryB.file);

    gate.release();
    await arrive(last, 'the removal of B');
    await calm();
    expect(closing.done(), 'the last of the queue is waited for').toBe(false);
    last.release();
    await calm();
    expect([closing.done(), closing.stopped()]).toEqual([true, false]);
    expect(world.guard.getState().open).toBe(false);
    expect(await world.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it('asked in the queue itself, a name confirmed after that: waited for too', async () => {
    const world = await createWorld();
    const { gate } = await creating(world);

    void world.session.remove(world.entryB.id);
    const second = world.stop('remove', world.entryB.file);

    gate.release();
    await arrive(second, 'the removal of B');
    const closing = world.close();

    void world.session.rename(A.id, 'A1');
    second.release();
    await calm();
    expect([closing.done(), closing.stopped()]).toEqual([true, false]);
    expect(await world.onDisk()).toEqual(['X', 'A1', 'Zulu']);
  });

  it.each(['the creation', 'the confirmed name'])(
    '%s fails: its question, not a silent close',
    async (what) => {
      const world = await createWorld();
      const { gate } = await creating(world);
      const name = world.stop('writeText', A.file);

      void world.session.rename(A.id, 'A1');
      const closing = world.close();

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
      expect(world.guard.getState()).toMatchObject({ open: true, kind: 'operation' });
      world.guard.answer('cancel');
      await calm();
      expect([closing.done(), closing.stopped()]).toEqual([true, true]);
    },
  );
});

describe('NFR-1 the journal of the storage; taken by this very file on b91385b', () => {
  const renameLog = (file: string) => [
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
  const ROWS: Record<string, [(world: World) => Promise<unknown>, (world: World) => string[]]> = {
    'a creation': [(world) => world.session.create('Zulu'), () => CREATE],
    'a renaming': [(world) => world.session.rename(A.id, 'A1'), () => renameLog(A.file)],
    'a deletion of another': [
      (world) => world.session.remove(world.entryB.id),
      (world) => [
        'readText project.json',
        'writeText project.json',
        `readBytes ${world.entryB.file}`,
        `readBytes ${world.entryB.file.replace('.json', '.contracts.json')}`,
        `remove ${world.entryB.file}`,
      ],
    ],
    'a creation, then the way to A': [
      (world) => {
        const created = world.session.create('Zulu');

        world.session.select(A.id);

        return created;
      },
      () => [...CREATE, `readText ${A.file}`],
    ],
  };

  it.each(Object.keys(ROWS))('%s', async (name) => {
    const world = await createWorld();

    await ROWS[name]![0](world);
    await calm();
    expect(world.calls()).toEqual(ROWS[name]![1](world));
  });
});
