// @vitest-environment node
// The screen of a project (window 1) while another window deletes, renames or moves schemas, also in the middle of a
// save and of "Start over". The files are read past the application.
import { describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import ru from '@/i18n/locales/ru.json';
import { errorReason } from '@/features/app-context';
import { createCloseGuard } from '@/app/close-guard';
import { contractsFileOf } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';

function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 10 });
}

function settle() {
  return new Promise<void>((resolve) => setTimeout(resolve, 20));
}

/** Window 1 as a session of the screen, its first schema open. */
async function openScreen(options: { autosave: boolean; seeds?: Seed[] }) {
  const world = await memoryWorld(options.seeds ?? [SCHEMA_X, SCHEMA_Z]);

  // the index of the schemas promises the contract that is in the file
  for (const seed of options.seeds ?? [SCHEMA_X, SCHEMA_Z]) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));
    await world.put(seed.file, toJsonText(schema));
    // a reversal turns the responsibility round, so both files change
    const contracts = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    contracts.edges.e_1 = contracts.edges.e_1!.map((contract) => ({
      ...contract,
      responsibility: { from: 'A' },
    }));
    await world.put(contractsFileOf(seed.file), toJsonText(contracts));
  }

  const { storage, project } = await world.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => options.autosave,
    onLeave,
  });

  session.start();
  await until(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    isAutosaveOn: () => options.autosave,
  });

  return {
    world,
    storage,
    session,
    open,
    onLeave,
    guard,
    status: () => open().persistence.status,
    question: () => session.getSnapshot().leaveQuestion,
    dispatch: (command: unknown) =>
      open()
        .store.getState()
        .dispatch(command as never),
    /** An edit that is seen in the file: one more node. */
    mark: (name: string, id: string) =>
      expect(
        open()
          .store.getState()
          .dispatch({
            type: 'addNode',
            args: { id, type: 'service', name, position: { x: 900, y: 0 } },
          }),
      ).toMatchObject({ ok: true }),
    /** The window is asked to close; `stopped` says whether it stays. */
    close: () => {
      const preventDefault = vi.fn();
      const done = guard.onCloseRequest({ preventDefault } as never);

      return { done, stopped: () => preventDefault.mock.calls.length > 0 };
    },
  };
}

type Screen = Awaited<ReturnType<typeof openScreen>>;

async function nodesIn(world: World, file: string): Promise<string[]> {
  return (JSON.parse(await world.get(file)) as { nodes: { name: string }[] }).nodes.map(
    (node) => node.name,
  );
}

it('S-5 repeated saves make no more copies, also after window 2 deletes X once more', async () => {
  const screen = await openScreen({ autosave: true });
  const { world } = screen;
  const { idY } = await namesake(world);
  const before = await world.snap();
  const names = await world.names();

  for (const index of [1, 2, 3]) {
    screen.mark(`edit ${index}`, `n_e${index}`);
    await until(() => expect(screen.status()).toBe('saved'));
  }

  expect((await world.names()).filter((name) => !names.includes(name))).toEqual(['x-2.json']);
  expect(await nodesIn(world, 'schemas/x-2.json')).toEqual(
    expect.arrayContaining(['edit 1', 'edit 2', 'edit 3']),
  );

  const two = await world.open();

  ok(await two.drop(SCHEMA_X.id));
  expect(await world.has('schemas/x-2.json')).toBe(false);
  screen.mark('edit 4', 'n_e4');
  await until(() => expect(screen.status()).toBe('saved'));
  const places = await world.places();

  expect(places.filter(([id]) => id === SCHEMA_X.id)).toHaveLength(1);
  const holders = [];

  for (const file of (await world.names()).filter((name) => !name.includes('contracts'))) {
    const content = await world.get(`schemas/${file}`);

    if (JSON.parse(content).id === SCHEMA_X.id) {
      holders.push(`schemas/${file}`);
    }
  }

  expect(holders).toEqual([await world.fileOf(SCHEMA_X.id)]);
  expect(await nodesIn(world, holders[0]!)).toContain('edit 4');
  expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
  expect(await world.fileOf(idY)).toBe(SCHEMA_X.file);
  await world.healthy();
}, 20_000);

describe('S-7 the edit is not saved yet and X is left', () => {
  it.each<[string, (screen: Screen) => Promise<void>]>([
    [
      'to Z',
      async (screen) => {
        screen.session.select(SCHEMA_Z.id);
        await until(() => expect(screen.open().schemaId).toBe(SCHEMA_Z.id));
      },
    ],
    [
      'to the list of projects',
      async (screen) => {
        screen.session.leave();
        await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      },
    ],
    [
      'with the window',
      async (screen) => {
        const asked = vi.fn();

        screen.guard.subscribe(() => screen.guard.getState().open && asked());
        const closing = screen.close();

        await closing.done;
        expect(closing.stopped()).toBe(false);
        expect(asked).not.toHaveBeenCalled();
      },
    ],
  ])('%s: no question, nothing is lost', async (_label, go) => {
    const screen = await openScreen({ autosave: true });
    const { idY } = await namesake(screen.world);
    const before = await screen.world.snap();

    screen.mark('late edit', 'n_late');
    expect(screen.status()).toBe('dirty');
    await go(screen);
    expect(screen.question()).toBeNull();
    expect(part(await screen.world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const project = await screen.world.healthy();

    expect(
      project.manifest.schemas
        .filter((entry) => entry.name === 'x')
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([SCHEMA_X.id, idY].sort());
    expect(await nodesIn(screen.world, (await screen.world.fileOf(SCHEMA_X.id))!)).toContain(
      'late edit',
    );
  });
});

it('S-9 X is deleted in this window and its autosave comes late: X does not come back', async () => {
  const screen = await openScreen({ autosave: true });

  screen.mark('late edit', 'n_late');
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  // the deletion is under way: it waits before its write of project.json
  screen.storage.before({ op: 'writeText', ends: 'project.json', nth: 1 }, () => held);
  const removed = screen.session.remove(SCHEMA_X.id);

  await until(() => expect(screen.status()).toBe('saving')); // the timer of the autosave fired
  release();
  expect(await removed).toEqual({ ok: true });
  await settle();
  expect((await screen.world.places()).map(([id]) => id)).toEqual([SCHEMA_Z.id]);
  expect(screen.session.getSnapshot().project.manifest.schemas.map((entry) => entry.id)).toEqual([
    SCHEMA_Z.id,
  ]);
  expect(await screen.world.names()).toEqual(['z.contracts.json', 'z.json']);
  await screen.world.healthy();
});

it('S-18 the name another window gave to Z is not taken back', async () => {
  const screen = await openScreen({ autosave: false });

  ok(await (await screen.world.open()).rename(SCHEMA_Z.id, 'Новое имя'));
  screen.mark('edit of X', 'n_x');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  screen.session.select(SCHEMA_Z.id);
  await until(() => expect(screen.open().schemaId).toBe(SCHEMA_Z.id));
  screen.mark('edit of Z', 'n_z');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_Z.id)?.name).toBe(
    'Новое имя',
  );
  expect(JSON.parse(await screen.world.get(SCHEMA_Z.file)).name).toBe('Новое имя');
  expect(await nodesIn(screen.world, SCHEMA_Z.file)).toContain('edit of Z');
});

/** The contracts are open, the edge that has them is reversed. */
async function reversed(screen: Screen, arrange: (screen: Screen) => Promise<unknown>) {
  await screen.open().contracts.enter();
  expect(screen.open().store.getState().contracts.kind).toBe('ready');
  await arrange(screen);
  expect(screen.dispatch({ type: 'reverseEdge', id: 'e_1' })).toMatchObject({ ok: true });
  expect(screen.open().persistence.hasSettledContracts()).toBe(false);

  return screen.world.snap();
}

const out = {
  async leave(screen: Screen): Promise<void> {
    screen.session.leave();
    await until(() => expect(screen.question()).not.toBeNull());
    expect(screen.question()!.hasHalfSavedLink ?? false).toBe(false);
    screen.session.answerLeave('discard');
    await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
  },
  async close(screen: Screen): Promise<void> {
    const closing = screen.close();

    await until(() => expect(screen.guard.getState().open).toBe(true));
    expect(screen.guard.getState().hasHalfSavedLink ?? false).toBe(false);
    screen.guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  },
};

/** Both files of X as they lie at `file`: the arrow is turned, and the contracts with it; the entry names the file. */
async function expectReversedOnDisk(screen: Screen, file: string): Promise<void> {
  expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
    file,
    name: 'x',
  });
  const schema = JSON.parse(await screen.world.get(file));

  expect(schema.id).toBe(SCHEMA_X.id);
  expect(schema.edges[0]).toMatchObject({ from: { node: 'n_2' }, to: { node: 'n_1' } });
  const doc = JSON.parse(await screen.world.get(contractsFileOf(file)));

  expect(doc.schemaId).toBe(SCHEMA_X.id);
  expect(doc.edges.e_1[0].responsibility).toEqual({ to: 'A' });
}

/** The ways out when nothing is unsaved: no question. */
const quietly = {
  async leave(screen: Screen): Promise<void> {
    screen.session.leave();
    await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
    expect(screen.question()).toBeNull();
  },
  async close(screen: Screen): Promise<void> {
    const closing = screen.close();

    await closing.done;
    expect(screen.guard.getState().open).toBe(false);
    expect(closing.stopped()).toBe(false);
  },
};

// one save puts the schema and its contracts on the disk, where it used to be refused
describe('S-21 the reversal of an edge in a schema that window 2 deleted is saved, and the user can go', () => {
  const rows: [string, string, (screen: Screen) => Promise<unknown>][] = [
    ['the namesake', 'schemas/x-2.json', (screen) => namesake(screen.world)],
    [
      'window 2 deleted X',
      SCHEMA_X.file,
      async (screen) => ok(await (await screen.world.open()).drop(SCHEMA_X.id)),
    ],
  ];

  it.each(
    rows.flatMap(([label, file, arrange]) =>
      (['leave', 'close'] as const).map((way) => [label, way, { file, arrange }] as const),
    ),
  )('%s, %s', async (_label, way, { file, arrange }) => {
    const screen = await openScreen({ autosave: false });
    const before = await reversed(screen, arrange);

    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(screen.open().persistence.lastError).toBeNull();
    await expectReversedOnDisk(screen, file);
    const after = await screen.world.snap();

    for (const [name, content] of Object.entries(before)) {
      if (name !== 'project.json') {
        expect(after[name], name).toBe(content);
      }
    }

    expect(await copies(screen.world)).toEqual([]);
    await quietly[way](screen);
    expect(await screen.world.snap()).toEqual(after);
    await screen.world.healthy();
  });
});

describe('S-38 the reversal of an edge is refused: "Don’t save" lets the user out', () => {
  const lost = (world: World) =>
    world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  const newer = async (screen: Screen) => {
    await lost(screen.world);
    await screen.world.put(
      SCHEMA_X.file,
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 }),
    );
  };

  const unreadable = async (screen: Screen) => {
    await lost(screen.world);
    screen.storage.break('readBytes', SCHEMA_X.file);
    screen.storage.break('readText', SCHEMA_X.file);
  };

  const rows: [string, (screen: Screen) => Promise<unknown>][] = [
    ['S-38 the entry is gone, x.json is of a newer format', newer],
    ['S-38 the entry is gone, x.json cannot be read', unreadable],
  ];

  it.each(
    rows.flatMap(([label, arrange]) =>
      (['leave', 'close'] as const).map((way) => [label, way, arrange] as const),
    ),
  )('%s, %s', async (_label, way, arrange) => {
    const screen = await openScreen({ autosave: false });
    const before = await reversed(screen, arrange);

    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    expect(await screen.world.snap()).toEqual(before);
    await out[way](screen);
    expect(await screen.world.snap()).toEqual(before);
  });
});

const WHEN: ('before' | 'after')[] = ['before', 'after'];

it('the path is taken while the reversed contracts are being written: X is saved beside, Y is whole', async () => {
  for (const when of WHEN) {
    const screen = await openScreen({ autosave: false });

    await reversed(screen, async () => {});
    let ofY = '';
    let idY = '';
    const act = async () => {
      const two = await screen.world.open();

      ok(await two.drop(SCHEMA_X.id));
      idY = ok(await two.create('x')).schema.id;
      ofY = await screen.world.get(SCHEMA_X.file);
    };

    if (when === 'before') {
      screen.storage.before({ op: 'writeText', ends: 'schemas/x.contracts.json', nth: 1 }, act);
    } else {
      screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, act);
    }

    await screen.open().persistence.save();
    expect(screen.status(), when).toBe('saved');
    // nothing of X is left beside the schema of Y
    expect(await screen.world.has('schemas/x.contracts.json'), when).toBe(false);
    expect(await screen.world.get(SCHEMA_X.file), when).toBe(ofY);
    expect(await screen.world.fileOf(idY), when).toBe(SCHEMA_X.file);
    await expectReversedOnDisk(screen, 'schemas/x-2.json');
    expect(await copies(screen.world), when).toEqual([]);
    await quietly.leave(screen);
    await screen.world.healthy();
  }
});

const CONTRACTS_PATH_A = 'schemas/a.contracts.json';
const CONTRACTS_PATH_B = 'schemas/b.contracts.json';

function retitle(screen: Screen, value: string) {
  expect(
    screen.dispatch({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value,
    }),
  ).toMatchObject({ ok: true });
}

async function swapSchemas(world: World) {
  await world.swap(SCHEMA_A.file, SCHEMA_B.file);
  await world.edit((all) =>
    all.map((entry) => {
      if (entry.id === SCHEMA_A.id) {
        return { ...entry, file: SCHEMA_B.file };
      }

      if (entry.id === SCHEMA_B.id) {
        return { ...entry, file: SCHEMA_A.file };
      }

      return entry;
    }),
  );
}

async function copies(world: World) {
  return (await world.names()).filter((name) => name.endsWith('.bak.json'));
}

describe('S-50 through the session: the contracts of B lie at the corrected path', () => {
  it.each<[string, (screen: Screen) => Promise<unknown>]>([
    ['nothing else was done', async () => {}],
    [
      'the third schema was renamed in this window',
      async (screen) =>
        expect(await screen.session.rename(SCHEMA_D.id, 'New')).toEqual({ ok: true }),
    ],
  ])('the contracts of A are edited: %s', async (_label, earlier) => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_D] });

    await screen.open().contracts.enter();
    await swapSchemas(screen.world);
    await earlier(screen);
    const before = part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B]);

    retitle(screen, 'edited');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    expect(part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B])).toEqual(before);
    expect(await copies(screen.world)).toEqual([]);
  });

  it.each<[string, (screen: Screen) => Promise<unknown>]>([
    [
      'after an earlier write',
      async (screen) => {
        await screen.open().contracts.enter();
        retitle(screen, 'earlier');
        await screen.open().persistence.save();
        expect(screen.status()).toBe('saved');
      },
    ],
    [
      'after a write whose stamp failed',
      async (screen) => {
        await screen.open().contracts.enter();
        retitle(screen, 'earlier');
        screen.storage.break('writeText', 'project.json');
        await screen.open().persistence.save();
        expect(screen.status()).toBe('error');
        screen.storage.mend();
      },
    ],
    [
      'after "Start over"',
      async (screen) => {
        await screen.world.put(CONTRACTS_PATH_A, '{oops');
        await screen.open().contracts.enter();
        expect(await screen.open().contracts.startOver()).not.toBeNull();
        expect(
          screen.dispatch({
            type: 'addContract',
            edgeId: 'e_1',
            contract: { id: 'c_1', form: 'http', method: 'GET', path: '/n' },
          }),
        ).toMatchObject({ ok: true });
      },
    ],
  ])('the window remembers the file %s', async (_label, earlier) => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_D] });

    await earlier(screen);
    await swapSchemas(screen.world);
    const before = part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B]);

    retitle(screen, 'edited');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    expect(part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B])).toEqual(before);
  });

  it('A is blocked by a broken file and is started over: refused, B keeps its contracts', async () => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_D] });

    await screen.world.put(CONTRACTS_PATH_A, '{oops');
    await screen.open().contracts.enter();
    expect(screen.open().store.getState().contracts.kind).toBe('blocked');
    await swapSchemas(screen.world);
    const before = await screen.world.snap();

    await screen
      .open()
      .contracts.startOver()
      .catch(() => null);
    expect(await screen.world.snap()).toEqual(before);
    expect(screen.open().store.getState().contracts.kind).toBe('blocked');
  });
});

it.each<[string, string]>([
  ['not JSON', '{oops'],
  ['of a schema that is not in the project', toJsonText(contractsOf('sch_gone'))],
])(
  'S-51 through the session: the file at the corrected path is %s: one copy, told once',
  async (_, there) => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B] });

    await screen.open().contracts.enter();
    const MOVED = 'schemas/moved.contracts.json';

    await screen.world.move(SCHEMA_A.file, 'schemas/moved.json');
    await screen.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
      ),
    );
    await screen.world.put(MOVED, there);
    retitle(screen, 'first');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(JSON.parse(await screen.world.get(MOVED))).toMatchObject({ schemaId: SCHEMA_A.id });
    const backups = await copies(screen.world);

    expect(backups).toHaveLength(1);
    expect(await screen.world.get(`schemas/${backups[0]}`)).toBe(there);
    expect(screen.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: screen.world.path(`schemas/${backups[0]}`),
      other: 'unknown',
    });
    screen.storage.log = [];
    retitle(screen, 'second');
    await screen.open().persistence.save();
    expect(await copies(screen.world)).toEqual(backups);
    expect(
      screen.storage.log
        .filter((call) => call.path === screen.world.path(MOVED))
        .map((call) => call.op),
    ).toEqual(['writeText']);
    expect(JSON.stringify(JSON.parse(await screen.world.get(MOVED)))).toContain('second');
  },
);

it('Р-24 is gone: the reversal goes through at once, and so do its undo with an edit and the reversal again', async () => {
  const screen = await openScreen({ autosave: false });

  await reversed(screen, async () => ok(await (await screen.world.open()).drop(SCHEMA_X.id)));
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  await expectReversedOnDisk(screen, SCHEMA_X.file);
  screen.open().store.getState().undo();
  screen.mark('edit', 'n_edit');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
  expect(JSON.parse(await screen.world.get(SCHEMA_X.file)).edges[0].from).toEqual({ node: 'n_1' });
  expect(JSON.parse(await screen.world.get(CONTRACTS_PATH_X)).edges.e_1[0].responsibility).toEqual({
    from: 'A',
  });
  screen.dispatch({ type: 'reverseEdge', id: 'e_1' });
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  await expectReversedOnDisk(screen, SCHEMA_X.file);
});

const MOVED_SHEET_PATH = 'schemas/moved.json';
const MXC = 'schemas/moved.contracts.json';
const CONTRACTS_PATH_X = 'schemas/x.contracts.json';

interface MoveOptions {
  isMovingFiles?: boolean;
}

/** Another program moves both files of X and corrects its path; nothing is there when `files` is false. */
async function moveX(
  world: World,
  file = MOVED_SHEET_PATH,
  { isMovingFiles = true }: MoveOptions = {},
): Promise<void> {
  if (isMovingFiles) {
    await world.move(SCHEMA_X.file, file);
    await world.move(CONTRACTS_PATH_X, contractsFileOf(file));
  }

  await world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file } : entry)),
  );
}

const SIDES = ['before', 'after'] as const;

type Side = (typeof SIDES)[number];

interface Moment {
  side: Side;
  file: string;
}

/** Right before the write of `file`, or between it and the second read of project.json. */
function inTheMiddle(screen: Screen, { side, file }: Moment, act: () => Promise<unknown>): void {
  if (side === 'before') {
    screen.storage.before({ op: 'writeText', ends: file, nth: 1 }, async () => {
      await act();
    });
  } else {
    screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await act();
    });
  }
}

describe('S-52 through the session: the path of X is corrected in the middle of an operation', () => {
  it.each(SIDES)(
    'a save of the sheet, %s the write: saved, and so is the next edit',
    async (side) => {
      const screen = await openScreen({ autosave: false });

      screen.mark('first', 'n_1st');
      inTheMiddle(screen, { side, file: SCHEMA_X.file }, () => moveX(screen.world));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(await screen.world.fileOf(SCHEMA_X.id)).toBe(MOVED_SHEET_PATH);
      expect(await nodesIn(screen.world, MOVED_SHEET_PATH)).toContain('first');
      expect(await screen.world.has(SCHEMA_X.file)).toBe(false);
      screen.mark('second', 'n_2nd');
      await screen.open().persistence.save();
      expect(await nodesIn(screen.world, MOVED_SHEET_PATH)).toEqual(
        expect.arrayContaining(['first', 'second']),
      );
      expect(await screen.world.has(SCHEMA_X.file)).toBe(false);
      screen.session.leave();
      await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      await screen.world.healthy();
    },
  );

  it.each(SIDES)(
    'an edit of the contracts, %s the write: the window remembers the new file',
    async (side) => {
      const screen = await openScreen({ autosave: false });

      await screen.open().contracts.enter();
      retitle(screen, 'first');
      inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, () => moveX(screen.world));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(await screen.world.get(MXC)).toContain('first');
      expect(await screen.world.has(CONTRACTS_PATH_X)).toBe(false);
      expect(await copies(screen.world)).toEqual([]);
      // the next write knows its file: it is not read again, nothing is copied
      screen.storage.log = [];
      retitle(screen, 'second');
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(
        screen.storage.log
          .filter((call) => call.path === screen.world.path(MXC))
          .map((call) => call.op),
      ).toEqual(['writeText']);
      expect(await screen.world.get(MXC)).toContain('second');
      expect(await copies(screen.world)).toEqual([]);
    },
  );

  it.each(SIDES)('the reversal of an edge, %s its contracts are written', async (side) => {
    const screen = await openScreen({ autosave: false });

    await reversed(screen, async () => {});
    inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, () => moveX(screen.world));
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(screen.open().persistence.hasSettledContracts()).toBe(true);
    // both halves are in the files the entry names
    expect(JSON.parse(await screen.world.get(MOVED_SHEET_PATH)).edges[0]).toMatchObject({
      from: { node: 'n_2' },
      to: { node: 'n_1' },
    });
    expect(JSON.parse(await screen.world.get(MXC)).edges.e_1[0].responsibility).toEqual({
      to: 'A',
    });
    expect((await screen.world.names()).filter((name) => name.startsWith('x'))).toEqual([]);
    await screen.world.healthy();
  });

  it.each(SIDES)('a rename, %s the write: one name in both files', async (side) => {
    const screen = await openScreen({ autosave: false });

    inTheMiddle(screen, { side, file: SCHEMA_X.file }, () => moveX(screen.world));
    expect(await screen.session.rename(SCHEMA_X.id, 'New')).toEqual({ ok: true });
    expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
      file: MOVED_SHEET_PATH,
      name: 'New',
    });
    expect(JSON.parse(await screen.world.get(MOVED_SHEET_PATH)).name).toBe('New');
    expect(await screen.world.has(SCHEMA_X.file)).toBe(false);
  });

  it.each(SIDES)(
    '"Start over", %s the write: empty contracts, the broken file in a copy',
    async (side) => {
      const screen = await openScreen({ autosave: false });

      await screen.world.put(CONTRACTS_PATH_X, '{oops');
      await screen.open().contracts.enter();
      expect(screen.open().store.getState().contracts.kind).toBe('blocked');
      inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, () => moveX(screen.world));
      expect(await screen.open().contracts.startOver()).not.toBeNull();
      expect(screen.open().store.getState().contracts.kind).toBe('ready');
      expect(JSON.parse(await screen.world.get(MXC))).toMatchObject({
        schemaId: SCHEMA_X.id,
        edges: {},
      });
      const kept = await Promise.all(
        (await copies(screen.world)).map((copy) => screen.world.get(`schemas/${copy}`)),
      );

      expect(kept).toContain('{oops');
    },
  );
});

describe('S-53 through the session: the repeat is refused, the edit stays in the window', () => {
  it.each(SIDES)('a save, the new path leads out of schemas/ (%s the write)', async (side) => {
    const screen = await openScreen({ autosave: false });

    screen.mark('edit', 'n_edit');
    inTheMiddle(screen, { side, file: SCHEMA_X.file }, () =>
      moveX(screen.world, '../x.json', { isMovingFiles: false }),
    );
    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    expect(
      await screen.world.inner.exists(screen.world.inner.join(screen.world.root, 'x.json')),
    ).toBe(false);
    // the path is put right: the same edit is saved
    await moveX(screen.world, SCHEMA_X.file, { isMovingFiles: false });
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
  });

  it.each(SIDES)(
    'a reversal, the new contracts path is of another schema (%s the write): "Don’t save" lets the user out',
    async (side) => {
      const screen = await openScreen({ autosave: false });

      await reversed(screen, async () => {});
      inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, async () => {
        await screen.world.put(
          'schemas/x-3.contracts.json',
          toJsonText(schemaOf(SCHEMA_D.id, SCHEMA_D.name)),
        );
        await moveX(screen.world, 'schemas/x-3.json', { isMovingFiles: false });
        await screen.world.edit((all) => [
          ...all,
          { id: SCHEMA_D.id, file: 'schemas/x-3.contracts.json', name: SCHEMA_D.name },
        ]);
      });
      await screen.open().persistence.save();
      expect(screen.status()).toBe('error');
      expect(JSON.parse(await screen.world.get('schemas/x-3.contracts.json')).id).toBe(SCHEMA_D.id);
      await out[side === 'before' ? 'leave' : 'close'](screen);
    },
  );
});

describe('S-58 through the session: window 2 deletes X with its files when the file is already written', () => {
  const dropX = async (screen: Screen) => ok(await (await screen.world.open()).drop(SCHEMA_X.id));

  it.each([true, false])(
    'a save of the sheet (autosave %s): saved, no question',
    async (isAutosaveOn) => {
      const screen = await openScreen({ autosave: isAutosaveOn });

      inTheMiddle(screen, { side: 'after', file: SCHEMA_X.file }, () => dropX(screen));
      screen.mark('hours of work', 'n_edit');

      if (!isAutosaveOn) {
        await screen.open().persistence.save();
      }

      await until(() => expect(['saved', 'error']).toContain(screen.status()));
      expect(screen.status()).toBe('saved');
      screen.session.leave();
      await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      expect(screen.question()).toBeNull();
      expect(
        (await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id),
      ).toMatchObject({
        file: SCHEMA_X.file,
        name: 'x',
      });
      expect(await screen.world.has(SCHEMA_X.file)).toBe(true);
      expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('hours of work');
      await screen.world.healthy();
    },
  );

  it('a rename: refused, the window keeps the name, the next save brings X back', async () => {
    const screen = await openScreen({ autosave: false });

    inTheMiddle(screen, { side: 'after', file: SCHEMA_X.file }, () => dropX(screen));
    expect(await screen.session.rename(SCHEMA_X.id, 'New')).toMatchObject({ ok: false });
    expect(await screen.world.places()).toEqual([[SCHEMA_Z.id, SCHEMA_Z.file]]);
    expect(await screen.world.names()).toEqual(['z.contracts.json', 'z.json']);
    screen.mark('edit', 'n_edit');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
      name: 'x',
    });
    expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
    await screen.world.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'an edit of the contracts: saved at once with the schema, no question (%s)',
    async (way) => {
      const screen = await openScreen({ autosave: false });

      await screen.open().contracts.enter();
      retitle(screen, 'work');
      inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(screen.open().persistence.hasSettledContracts()).toBe(true);
      expect((await screen.world.places()).sort()).toEqual([
        [SCHEMA_X.id, SCHEMA_X.file],
        [SCHEMA_Z.id, SCHEMA_Z.file],
      ]);
      expect(JSON.parse(await screen.world.get(SCHEMA_X.file)).id).toBe(SCHEMA_X.id);
      expect(JSON.parse(await screen.world.get(CONTRACTS_PATH_X)).edges.e_1[0].title).toBe('work');
      const after = await screen.world.snap();

      await quietly[way](screen);
      expect(await screen.world.snap()).toEqual(after);
      await screen.world.healthy();
    },
  );

  it('an edit of the contracts, X is taken out, then one of the sheet: both are on the disk', async () => {
    const screen = await openScreen({ autosave: false });

    await screen.open().contracts.enter();
    retitle(screen, 'work');
    inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await screen.world.get(CONTRACTS_PATH_X)).toContain('work');
    screen.mark('edit', 'n_edit');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
    expect(await screen.world.get(CONTRACTS_PATH_X)).toContain('work');
    await screen.world.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'the reversal of an edge: both halves are on the disk after one save, no question (%s)',
    async (way) => {
      const screen = await openScreen({ autosave: false });

      await reversed(screen, async () => {});
      inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(screen.open().persistence.hasSettledContracts()).toBe(true);
      expect(await screen.world.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      await expectReversedOnDisk(screen, SCHEMA_X.file);
      await quietly[way](screen);
      await screen.world.healthy();
    },
  );

  it('"Start over": refused, the broken file is in a copy, the contracts stay blocked', async () => {
    const screen = await openScreen({ autosave: false });

    await screen.world.put(CONTRACTS_PATH_X, '{oops');
    await screen.open().contracts.enter();
    inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
    await screen
      .open()
      .contracts.startOver()
      .catch(() => null);
    expect(screen.open().store.getState().contracts.kind).toBe('blocked');
    expect(await screen.world.places()).toEqual([[SCHEMA_Z.id, SCHEMA_Z.file]]);
    const kept = await Promise.all(
      (await copies(screen.world)).map((copy) => screen.world.get(`schemas/${copy}`)),
    );

    expect(kept).toEqual(['{oops']);
  });
});

it('S-57 through the session: a rename, x.json is of D by the second read: D is whole, the next edit is in moved.json', async () => {
  const screen = await openScreen({ autosave: false });
  const theirs = toJsonText(schemaOf(SCHEMA_D.id, SCHEMA_D.name, 'work of D'));

  inTheMiddle(screen, { side: 'after', file: SCHEMA_X.file }, async () => {
    await moveX(screen.world);
    await screen.world.put(SCHEMA_X.file, theirs);
    await screen.world.edit((all) => [
      ...all,
      { id: SCHEMA_D.id, file: SCHEMA_X.file, name: SCHEMA_D.name },
    ]);
  });
  expect(await screen.session.rename(SCHEMA_X.id, 'New')).toEqual({ ok: true });
  expect(await screen.world.get(SCHEMA_X.file)).toBe(theirs);
  screen.mark('edit', 'n_edit');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  expect(await nodesIn(screen.world, MOVED_SHEET_PATH)).toContain('edit');
  expect(JSON.parse(await screen.world.get(MOVED_SHEET_PATH)).name).toBe('New');
  expect(await screen.world.get(SCHEMA_X.file)).toBe(theirs);
  await screen.world.healthy();
});

describe('SSD-829 the file of X holds another schema, X of a newer format, or cannot be read', () => {
  const swapped = (screen: Screen) => screen.world.swap(SCHEMA_X.file, SCHEMA_Z.file);
  const newer = (screen: Screen) =>
    screen.world.put(
      SCHEMA_X.file,
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 }),
    );
  const unreadable = async (screen: Screen) => {
    screen.storage.break('readBytes', SCHEMA_X.file);
    screen.storage.break('readText', SCHEMA_X.file);
  };

  const folder = async (screen: Screen) => {
    await screen.world.remove(SCHEMA_X.file);
    await screen.world.inner.mkdir(screen.world.path(SCHEMA_X.file));
  };

  /** The autosave has had its answer, whichever. */
  const ended = (screen: Screen) =>
    until(() => expect(['saved', 'error']).toContain(screen.status()));
  /** The words of the red strip. */
  const strip = async (screen: Screen): Promise<string> => {
    const i18n = createInstance();

    await i18n.init({ lng: 'ru', resources: { ru: { translation: ru } } });

    return errorReason(i18n.t, screen.open().persistence.lastError);
  };

  it('S-22 the refusal is seen, the edit stays and is saved when the files are back', async () => {
    const screen = await openScreen({ autosave: true, seeds: [SCHEMA_A, SCHEMA_B] });

    await screen.world.swap(SCHEMA_A.file, SCHEMA_B.file);
    const before = await screen.world.snap();

    screen.mark('edit', 'n_edit');
    await ended(screen);
    expect(screen.status()).toBe('error');
    expect(await strip(screen)).toContain(
      `Файл ${screen.world.path(SCHEMA_A.file)} записан для другой схемы`,
    );
    const nodes = () =>
      screen
        .open()
        .store.getState()
        .schema.nodes.map((node) => node.name);

    expect(nodes()).toContain('edit');
    screen.session.select(SCHEMA_B.id);
    await until(() => expect(screen.question()).not.toBeNull());
    screen.session.answerLeave('cancel');
    await settle();
    expect({ question: screen.question(), schemaId: screen.open().schemaId }).toEqual({
      question: null,
      schemaId: SCHEMA_A.id,
    });
    expect(nodes()).toContain('edit');
    expect(await screen.world.snap()).toEqual(before);
    await screen.world.swap(SCHEMA_A.file, SCHEMA_B.file);
    const ofSchemaB = await screen.world.get(SCHEMA_B.file);

    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await nodesIn(screen.world, SCHEMA_A.file)).toContain('edit');
    const written = JSON.parse(await screen.world.get(SCHEMA_A.file));
    const otherFile = await screen.world.get(SCHEMA_B.file);

    expect({ id: written.id, otherFile }).toEqual({ id: SCHEMA_A.id, otherFile: ofSchemaB });
  });

  const REFUSALS: [string, (screen: Screen) => Promise<unknown>, string][] = [
    ['S-39 of a newer format', newer, 'newer_version'],
    ['S-39 cannot be read', unreadable, 'io'],
    ['S-39 a folder is there', folder, 'io'],
    ['S-47 the files of X and Z are swapped', swapped, 'schema_mismatch'],
  ];
  const cases = REFUSALS.flatMap(([label, arrange, code]) =>
    (['leave', 'close'] as const).flatMap((way) =>
      [false, true].map((isAutosaveOn) => ({ label, way, isAutosaveOn, code, arrange })),
    ),
  );

  for (const { label, way, isAutosaveOn, code, arrange } of cases) {
    it(`${label}: the reversal is refused, "Don’t save" lets the user out (${way}, autosave ${isAutosaveOn})`, async () => {
      const screen = await openScreen({ autosave: isAutosaveOn });
      const before = await reversed(screen, arrange);

      if (isAutosaveOn) {
        await ended(screen);
        expect(screen.status()).toBe('error');
      }

      // pressed twice: the repeat is refused in the same way and leaves nothing either
      for (let i = 0; i < 2; i += 1) {
        await screen.open().persistence.save();
        expect(screen.status()).toBe('error');
        expect(screen.open().persistence.lastError).toMatchObject({ projectError: { code } });
        expect(await screen.world.snap()).toEqual(before);
      }

      await out[way](screen);
      expect(await screen.world.snap()).toEqual(before);
    });
  }

  it('S-47 the files are back before the user leaves: both halves are written', async () => {
    const screen = await openScreen({ autosave: false });

    await reversed(screen, swapped);
    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    await swapped(screen);
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(JSON.parse(await screen.world.get(SCHEMA_X.file)).edges[0]).toMatchObject({
      from: { node: 'n_2' },
    });
    expect(
      JSON.parse(await screen.world.get(CONTRACTS_PATH_X)).edges.e_1[0].responsibility,
    ).toEqual({ to: 'A' });
  });

  it.each([
    ['Z', 'schema_mismatch', toJsonText(schemaOf(SCHEMA_Z.id, 'z', 'theirs'))],
    [
      'X of a newer format',
      'newer_version',
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 }),
    ],
  ])(
    'the path is corrected in the middle of the reversal, %s is there: no half under the entry, the user gets out',
    async (_, code, there) => {
      for (const side of SIDES) {
        for (const way of ['leave', 'close'] as const) {
          const screen = await openScreen({ autosave: false });

          await reversed(screen, async () => {});
          let left: Record<string, string> = {};

          inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, async () => {
            await screen.world.put(MOVED_SHEET_PATH, there);
            await screen.world.put(MXC, toJsonText(contractsOf(SCHEMA_Z.id, '/theirs')));
            await moveX(screen.world, MOVED_SHEET_PATH, { isMovingFiles: false });
            left = await screen.world.snap();
          });
          await screen.open().persistence.save();
          expect(screen.status()).toBe('error');
          expect(screen.open().persistence.lastError).toMatchObject({ projectError: { code } });
          const names = [MOVED_SHEET_PATH, MXC, SCHEMA_X.file, 'project.json'];

          expect(part(await screen.world.snap(), names)).toEqual(part(left, names));
          await out[way](screen);
          expect(part(await screen.world.snap(), names)).toEqual(part(left, names));
        }
      }
    },
  );

  it('a rename from the list: refused with the reason, the window keeps the name', async () => {
    const screen = await openScreen({ autosave: false });

    await swapped(screen);
    const before = await screen.world.snap();

    expect(await screen.session.rename(SCHEMA_X.id, 'New')).toMatchObject({ ok: false });
    expect(await screen.world.snap()).toEqual(before);
    expect(
      screen.session
        .getSnapshot()
        .project.manifest.schemas.find((entry) => entry.id === SCHEMA_X.id)?.name,
    ).toBe('x');
  });
});

describe('G-51 "Start over" is about the file the user was told about', () => {
  const kindOf = (screen: Screen) => screen.open().store.getState().contracts.kind;
  const startOver = (screen: Screen) =>
    screen
      .open()
      .contracts.startOver()
      .catch(() => null);
  const learns = async (screen: Screen) =>
    expect(await screen.session.rename(SCHEMA_D.id, 'New')).toEqual({ ok: true });
  const blockedSchemaA = async (content = '{told') => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_D] });

    await screen.world.put(CONTRACTS_PATH_A, content);
    await screen.open().contracts.enter();
    expect(kindOf(screen)).toBe('blocked');

    return screen;
  };

  const expectRefusedNow = async (screen: Screen) => {
    const before = await screen.world.snap();

    expect(await startOver(screen)).toBeNull();
    expect(await screen.world.snap()).toEqual(before);
    expect(kindOf(screen)).toBe('blocked');
  };

  it('the entries of A and B were swapped with their files, a third schema was renamed: B keeps its contracts', async () => {
    const screen = await blockedSchemaA();

    await swapSchemas(screen.world);
    await learns(screen);
    await expectRefusedNow(screen);
    // and once more: the refusal does not make the new file the one that was told
    await expectRefusedNow(screen);
  });

  it('the swap comes in the middle of that rename', async () => {
    const screen = await blockedSchemaA();

    screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
      swapSchemas(screen.world),
    );
    await learns(screen);
    expect(
      screen.session
        .getSnapshot()
        .project.manifest.schemas.find((entry) => entry.id === SCHEMA_A.id)?.file,
    ).toBe(SCHEMA_B.file);
    await expectRefusedNow(screen);
  });

  const MOVED_SHEET_PATH = 'schemas/moved.json';
  const MAC = 'schemas/moved.contracts.json';
  /** A moved, its broken contracts with it; another broken file lies at the new path. */
  const moveSchemaA = async (screen: Screen, there: string | null) => {
    await screen.world.move(SCHEMA_A.file, MOVED_SHEET_PATH);

    if (there !== null) {
      await screen.world.put(MAC, there);
    }

    await screen.world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: MOVED_SHEET_PATH } : entry)),
    );
  };

  it.each<[string, (screen: Screen) => Promise<unknown>]>([
    ['"Retry"', (screen) => screen.open().contracts.retry()],
    [
      'the way back to the sheet and in again',
      async (screen) => {
        screen.open().contracts.leave();
        await screen.open().contracts.enter();
      },
    ],
    [
      'the export of the contracts for memory (withContracts)',
      (screen) => screen.open().contracts.withContracts(() => null),
    ],
    [
      'another schema and back',
      async (screen) => {
        screen.session.select(SCHEMA_B.id);
        await until(() => expect(screen.open().schemaId).toBe(SCHEMA_B.id));
        screen.session.select(SCHEMA_A.id);
        await until(() => expect(screen.open().schemaId).toBe(SCHEMA_A.id));
        await screen.open().contracts.enter();
      },
    ],
  ])('told anew by %s: the file of now is started over', async (_, again) => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    await expectRefusedNow(screen);
    await again(screen);
    expect(kindOf(screen)).toBe('blocked');
    const done = await startOver(screen);

    expect(done).not.toBeNull();
    expect(await screen.world.inner.readText(done!.copy!)).toBe('{there');
    expect(JSON.parse(await screen.world.get(MAC))).toMatchObject({
      schemaId: SCHEMA_A.id,
      edges: {},
    });
    expect(await screen.world.get(CONTRACTS_PATH_A)).toBe('{told');
  });

  it('a load that did not reach the screen does not change what was told', async () => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    // the user goes in and back before the file is read: the last word on the screen is still that of a.contracts.json
    let release = (): void => {};

    screen.storage.before(
      { op: 'readText', ends: 'moved.contracts.json', nth: 1 },
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const loading = screen.open().contracts.retry();

    await settle();
    screen.open().contracts.leave();
    release();
    await loading;

    if (kindOf(screen) === 'blocked') {
      await expectRefusedNow(screen);
    } else {
      expect(await startOver(screen)).toBeNull();
    }

    expect(await screen.world.get(MAC)).toBe('{there');
  });

  it('the export reads the file without telling about it: what was told stays', async () => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    expect(await screen.open().contracts.readForExport()).toMatchObject({ ok: false });
    await expectRefusedNow(screen);
  });

  it('nobody interferes: the file told about is started over, twice in a row', async () => {
    const screen = await blockedSchemaA();

    expect((await startOver(screen))?.copy).toMatch(/a\.contracts\..*\.bak\.json$/);
    expect(kindOf(screen)).toBe('ready');
    screen.open().contracts.leave();
    await screen.world.put(CONTRACTS_PATH_A, '{again');
    await screen.open().contracts.enter();
    expect(kindOf(screen)).toBe('blocked');
    expect(await startOver(screen)).not.toBeNull();
    expect(await copies(screen.world)).toHaveLength(2);
  });
});

it('control: `markOf` reads the node by which the storage suites know an edit', () => {
  expect(markOf(schemaOf('sch_1', 'n', 'seen') as never)).toBe('seen');
});
