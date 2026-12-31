// @vitest-environment node
// The path of a schema corrected or its files changed in the middle of an operation of the session.
import { describe, expect, it } from 'vitest';
import { createInstance } from 'i18next';
import ru from '@/i18n/locales/ru.json';
import { errorReason } from '@/features/app-context';
import { contractsFileOf } from '@/storage/projects';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  part,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import { waitUntil } from './stage';
import {
  settle,
  openScreen,
  type Screen,
  nodesIn,
  reversed,
  out,
  retitle,
  CONTRACTS_PATH_X,
  SIDES,
  inTheMiddle,
} from './session-window';

const MOVED_SHEET_PATH = 'schemas/moved.json';
const MXC = 'schemas/moved.contracts.json';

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

describe('through the session: the path of X is corrected in the middle of an operation', () => {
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
      await waitUntil(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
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
      expect(await backupCopies(screen.world)).toEqual([]);
      // The next write knows its file: it is not read again, nothing is copied
      screen.storage.log = [];
      retitle(screen, 'second');
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(
        screen.storage.log
          .filter((call) => call.path === screen.world.path(MXC))
          .map((call) => call.op),
      ).toEqual(['fileMark', 'writeText', 'fileMark']);
      expect(await screen.world.get(MXC)).toContain('second');
      expect(await backupCopies(screen.world)).toEqual([]);
    },
  );

  it.each(SIDES)('the reversal of an edge, %s its contracts are written', async (side) => {
    const screen = await openScreen({ autosave: false });

    await reversed(screen, async () => {});
    inTheMiddle(screen, { side, file: CONTRACTS_PATH_X }, () => moveX(screen.world));
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(screen.open().persistence.hasSettledContracts()).toBe(true);
    // Both halves are in the files the entry names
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
        (await backupCopies(screen.world)).map((copy) => screen.world.get(`schemas/${copy}`)),
      );

      expect(kept).toContain('{oops');
    },
  );
});

describe('through the session: the repeat is refused, the edit stays in the window', () => {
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
    // The path is put right: the same edit is saved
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

it('through the session: a rename, x.json is of D on the second read: D is whole, next edit in moved.json', async () => {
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

describe('the file of X holds another schema, X of a newer format, or cannot be read', () => {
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
    waitUntil(() => expect(['saved', 'error']).toContain(screen.status()));
  /** The words of the red strip. */
  const strip = async (screen: Screen): Promise<string> => {
    const i18n = createInstance();

    await i18n.init({ lng: 'ru', resources: { ru: { translation: ru } } });

    return errorReason(i18n.t, screen.open().persistence.lastError);
  };

  it('the refusal is seen, the edit stays and is saved when the files are back', async () => {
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
    await waitUntil(() => expect(screen.question()).not.toBeNull());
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
    ['of a newer format', newer, 'newer_version'],
    ['cannot be read', unreadable, 'io'],
    ['a folder is there', folder, 'io'],
    ['the files of X and Z are swapped', swapped, 'schema_mismatch'],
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

      // Pressed twice: the repeat is refused in the same way and leaves nothing either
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

  it('the files are back before the user leaves: both halves are written', async () => {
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
