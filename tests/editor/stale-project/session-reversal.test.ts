// @vitest-environment node
// The reversal of an edge through the session when the schema is deleted or its path is taken.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SCHEMA_X,
  contractsOf,
  namesake,
  ok,
  part,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import { swapSchemaFiles } from '@tests/storage/stale-project/edits';
import {
  openScreen,
  type Screen,
  nodesIn,
  reversed,
  out,
  expectReversedOnDisk,
  quietly,
  CONTRACTS_PATH_A,
  retitle,
  CONTRACTS_PATH_X,
} from './session-window';

// One save puts the schema and its contracts on the disk, where it used to be refused
describe('the reversal of an edge in a schema that window 2 deleted is saved, and the user can go', () => {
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

    expect(await backupCopies(screen.world)).toEqual([]);
    await quietly[way](screen);
    expect(await screen.world.snap()).toEqual(after);
    await screen.world.healthy();
  });
});

describe('the reversal of an edge is refused: "Don’t save" lets the user out', () => {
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
    ['the entry is gone, x.json is of a newer format', newer],
    ['the entry is gone, x.json cannot be read', unreadable],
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
    // Nothing of X is left beside the schema of Y
    expect(await screen.world.has('schemas/x.contracts.json'), when).toBe(false);
    expect(await screen.world.get(SCHEMA_X.file), when).toBe(ofY);
    expect(await screen.world.fileOf(idY), when).toBe(SCHEMA_X.file);
    await expectReversedOnDisk(screen, 'schemas/x-2.json');
    expect(await backupCopies(screen.world), when).toEqual([]);
    await quietly.leave(screen);
    await screen.world.healthy();
  }
});

const CONTRACTS_PATH_B = 'schemas/b.contracts.json';

describe('through the session: the contracts of B lie at the corrected path', () => {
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
    await swapSchemaFiles(screen.world);
    await earlier(screen);
    const before = part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B]);

    retitle(screen, 'edited');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('error');
    expect(part(await screen.world.snap(), [CONTRACTS_PATH_A, CONTRACTS_PATH_B])).toEqual(before);
    expect(await backupCopies(screen.world)).toEqual([]);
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
    await swapSchemaFiles(screen.world);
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
    await swapSchemaFiles(screen.world);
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
  'through the session: the file at the corrected path is %s: one copy, told once',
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
    const backups = await backupCopies(screen.world);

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
    expect(await backupCopies(screen.world)).toEqual(backups);
    expect(
      screen.storage.log
        .filter((call) => call.path === screen.world.path(MOVED))
        .map((call) => call.op),
    ).toEqual(['fileMark', 'writeText', 'fileMark']);
    expect(JSON.stringify(JSON.parse(await screen.world.get(MOVED)))).toContain('second');
  },
);

it('the reversal goes through at once, and so do its undo with an edit and the reversal again', async () => {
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
