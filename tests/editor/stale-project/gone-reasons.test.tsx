// What the person is told when a schema was taken out of the project, and when it was not. Texts are typed by hand.
import { screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import { theirTree, treeOf, lay } from '@tests/storage/foreign-project/support';
import {
  MANIFEST,
  SCHEMA_Q,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  contractsAt,
  idsOnDisk,
  occupy,
  take,
} from '@tests/storage/stale-project/gone';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';
import type { Language } from '@/common/types/i18n/languages';
import { saveStatusState } from '@/features/app-context/test-support';
import {
  REMOVED,
  active,
  alerts,
  blocked,
  body,
  drop,
  editName,
  enter,
  listed,
  move,
  nameField,
  opener,
  placeHere,
  quiet,
  refusal,
  rename,
  shut,
  startOver,
  toContracts,
} from './gone-room';
import type { Room } from './gone-room';

beforeAll(() => stubSheetDom());

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(shut);

const [nameX, nameY, nameZ, nameV] = [SCHEMA_X.name, SCHEMA_Y.name, SCHEMA_Z.name, SCHEMA_V.name];
const XYZ = [SCHEMA_X, SCHEMA_Y, SCHEMA_Z];
const CONTRACTS_PATH_X = contractsAt(SCHEMA_X);
const OPEN: Record<Language, string> = {
  ru: 'Не удалось открыть схему «Оплата».',
  en: 'Could not open the diagram “Оплата”.',
  uk: 'Не вдалося відкрити схему «Оплата».',
};
const ADVICE = /Проверьте, что|проверьте, что|Восстановите/;

function folderRefusal(world: World) {
  return `Не удалось начать заново: проверьте, что папка доступна для записи. Файл: ${world.path(CONTRACTS_PATH_X)}. Файл контрактов не изменён.`;
}

function told() {
  return waitFor(() => expect(alerts()).toHaveLength(1));
}

function answered() {
  return waitFor(() => expect(refusal()).not.toBeNull());
}

describe('S-20 the reason of a refusal for a schema taken out of the project', () => {
  /** X open with an edit not saved yet. */
  const dirty = async (language: Language = 'ru') => {
    const room = await enter({ seeds: XYZ, autosave: false, language });

    return { ...room, x: move() };
  };

  const whole = async (world: World, before: Record<string, string>, at: number) => {
    expect(await world.snap()).toEqual(before);
    expect(placeHere()).toBe(at);
  };

  it.each(['ru', 'en', 'uk'] as Language[])(
    'Y is pressed, X without edits: %s',
    async (language) => {
      const { world, user } = await enter({ seeds: XYZ, language });

      await take(world, SCHEMA_Y);
      const before = await world.snap();

      await user.click(opener(nameY));
      await told();
      expect(alerts()).toEqual([`${OPEN[language]} ${REMOVED[language]}`]);
      expect(await world.snap()).toEqual(before);
      expect(active()).toBe(nameX);
      expect(listed()).toEqual([nameX, nameZ]);
      // the message is of this action: it goes with the next one, the schema does not come back
      await user.click(opener(nameZ));
      await waitFor(() => expect(active()).toBe(nameZ));
      expect(alerts()).toEqual([]);
      expect(listed()).toEqual([nameX, nameZ]);
    },
  );

  it('Y is pressed, another schema is at its path', async () => {
    const { world, user } = await enter({ seeds: XYZ });

    await occupy(world, SCHEMA_Y);
    const before = await world.snap();

    await user.click(opener(nameY));
    await told();
    expect(alerts()).toEqual([`${OPEN.ru} ${REMOVED.ru}`]);
    expect(await world.snap()).toEqual(before);
    expect(active()).toBe(nameX);
    expect(listed()).toEqual([nameX, nameZ]);
  });

  it.each([
    ['Y', SCHEMA_Y, [nameX, nameZ]],
    ['X, the open one', SCHEMA_X, [nameX, nameY, nameZ]],
  ] as const)('%s is renamed', async (_label, gone, left) => {
    const { world, user, x: at } = await dirty();

    await take(world, gone);
    const before = await world.snap();

    await rename(user, gone.name, 'Счета');
    await told();
    expect(alerts()).toEqual([`Не удалось переименовать схему. ${REMOVED.ru}`]);
    expect(nameField().value).toBe('Счета');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual(left));
    expect(active()).toBe(nameX);
    await whole(world, before, at);
  });

  it.each([
    ['X was taken out', (world: World) => take(world, SCHEMA_X)],
    ['only x.json was erased', (world: World) => world.remove(SCHEMA_X.file)],
  ])('«Начать заново»: %s', async (_label, does) => {
    const { world, user } = await enter({
      seeds: XYZ,
      autosave: false,
      prepare: (at) => at.put(CONTRACTS_PATH_X, 'not json'),
    });
    const at = move();

    await toContracts(user);
    expect(blocked()).toBe(true);
    await does(world);
    const before = await world.snap();

    await startOver(user);
    await answered();
    expect(refusal()).toBe(REMOVED.ru);
    expect(body().split(REMOVED.ru)).toHaveLength(2);
    expect(blocked()).toBe(true);
    await whole(world, before, at);
    await user.click(screen.getAllByRole('button', { name: 'К схеме' })[0]!);
    await waitFor(() => expect(listed()).toEqual([nameX, nameY, nameZ]));
    expect(active()).toBe(nameX);
  });
});

describe('S-21 every other refusal keeps its words', () => {
  const file = (world: World, one: Seed) => world.path(one.file);
  const readRefusal = (path: string) =>
    `Проверьте, что файл на месте и доступен для чтения. Файл: ${path}`;

  type Row = [
    string,
    (world: World) => Promise<unknown>,
    'opens' | 'renames',
    (world: World) => string,
  ];
  const ROWS: Row[] = [
    [
      'y.json is damaged',
      (world) => world.put(SCHEMA_Y.file, 'not json'),
      'opens',
      (world) =>
        `${OPEN.ru} Файл повреждён. Восстановите его из копии или удалите. Путь: ${file(world, SCHEMA_Y)}`,
    ],
    [
      'y.json is erased',
      (world) => world.remove(SCHEMA_Y.file),
      'opens',
      (world) => `${OPEN.ru} ${readRefusal(file(world, SCHEMA_Y))}`,
    ],
    [
      'y.json is erased',
      (world) => world.remove(SCHEMA_Y.file),
      'renames',
      (world) =>
        `Не удалось переименовать схему. Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ${file(world, SCHEMA_Y)}`,
    ],
    [
      'y.json is erased, project.json is damaged',
      async (world) => {
        await world.remove(SCHEMA_Y.file);
        await world.put(MANIFEST, '<<<<<<<');
      },
      'opens',
      (world) => `${OPEN.ru} ${readRefusal(file(world, SCHEMA_Y))}`,
    ],
  ];

  it.each(
    ROWS.map(
      ([label, does, act, message]) =>
        [`${label}, the person ${act} it`, { does, act, message }] as const,
    ),
  )('%s', async (_label, { does, act, message }) => {
    const { world, user } = await enter({ seeds: XYZ });

    await does(world);

    if (act === 'opens') {
      await user.click(opener(nameY));
    } else {
      await rename(user, nameY, 'Счета');
    }

    await told();
    expect(alerts()).toEqual([message(world)]);
    expect(body()).not.toContain(REMOVED.ru);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([nameX, nameY, nameZ]));
    expect(active()).toBe(nameX);
  });

  /** The view of X is blocked: its contracts file is not there. */
  const missing = async (): Promise<Room> => {
    const room = await enter({ seeds: XYZ, prepare: (world) => world.remove(CONTRACTS_PATH_X) });

    await toContracts(room.user);
    expect(blocked()).toBe(true);

    return room;
  };

  it('«Начать заново»: Q took the path of the contracts', async () => {
    const { world, user } = await missing();

    await occupy(
      world,
      { ...SCHEMA_X, file: CONTRACTS_PATH_X },
      { by: { ...SCHEMA_Q, name: 'Q', id: 'sch_q' } },
    );
    await world.edit((all) => [
      { id: SCHEMA_X.id, name: SCHEMA_X.name, file: SCHEMA_X.file },
      ...all,
    ]);
    await startOver(user);
    await answered();
    expect(refusal()).toBe(
      `Путь ${world.path(CONTRACTS_PATH_X)} занят файлом схемы «Q». Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
    );
    expect(refusal()).not.toMatch(/папка/);
  });

  it('«Начать заново»: x.json was replaced by the file of another schema', async () => {
    const { world, user } = await missing();

    await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_t', 'Третья')));
    const before = await world.snap();

    await startOver(user);
    await answered();
    expect(refusal()).toBe(
      `Файл ${world.path(SCHEMA_X.file)} записан для другой схемы. Похоже, файлы схем переставили вручную.`,
    );
    expect(await world.snap()).toEqual(before);
  });

  it('«Начать заново»: the folder cannot be written', async () => {
    const { world, tap, user } = await missing();

    tap.break('writeText', CONTRACTS_PATH_X);
    await startOver(user);
    await answered();
    expect(refusal()).toBe(folderRefusal(world));
    // the reason does not stay from the last time
    tap.mend();
    await startOver(user);
    await waitFor(() => expect(blocked()).toBe(false));
    expect(alerts()).toEqual([]);
  });

  it('S-36 the reason of «Начать заново» changes with the cause and goes with it', async () => {
    const { world, user } = await missing();
    const sheet = await world.get(SCHEMA_X.file);
    const entries = await world.entries();

    await world.put(CONTRACTS_PATH_X, toJsonText(schemaOf('sch_q', 'Q')));
    await world.edit((all) => [...all, { id: 'sch_q', name: 'Q', file: CONTRACTS_PATH_X }]);
    await startOver(user);
    await answered();
    expect(refusal()).toContain(`Путь ${world.path(CONTRACTS_PATH_X)} занят файлом схемы «Q».`);
    await take(world, SCHEMA_X);
    await startOver(user);
    await waitFor(() => expect(refusal()).toBe(REMOVED.ru));
    await world.put(SCHEMA_X.file, sheet);
    await world.remove(CONTRACTS_PATH_X);
    await world.edit(() => entries);
    await startOver(user);
    await waitFor(() => expect(blocked()).toBe(false));
    expect(alerts()).toEqual([]);
    expect(body()).not.toContain(REMOVED.ru);
    expect(JSON.parse(await world.get(CONTRACTS_PATH_X))).toMatchObject({
      schemaId: SCHEMA_X.id,
      edges: {},
    });
  });
});

describe('S-22 after the open schema is deleted the nearest one that is left opens', () => {
  const ROWS: [string, Seed[], Seed, Seed[], string, string[]][] = [
    ['Y before', XYZ, SCHEMA_X, [SCHEMA_Y], nameZ, [nameZ]],
    ['Z before', XYZ, SCHEMA_Y, [SCHEMA_Z], nameX, [nameX]],
    [
      'X and Z before',
      [SCHEMA_V, SCHEMA_X, SCHEMA_Y, SCHEMA_Z],
      SCHEMA_Y,
      [SCHEMA_X, SCHEMA_Z],
      nameV,
      [nameV],
    ],
  ];

  it.each(
    ROWS.map(
      ([label, seeds, open, gone, next, left]) =>
        [label, { seeds, open, gone, next, left }] as const,
    ),
  )('%s the deletion of the open one (%#)', async (_, { seeds, open, gone, next, left }) => {
    const { world, user } = await enter({ seeds, autosave: false });

    if (open.id !== seeds[0]!.id) {
      await user.click(opener(open.name));
      await waitFor(() => expect(active()).toBe(open.name));
    }

    await take(world, ...gone);
    await drop(user, open.name);
    await waitFor(() => expect(active()).toBe(next));
    expect(listed()).toEqual(left);
    quiet();
    expect((await world.names()).filter((name) => !name.includes('.contracts.'))).toEqual(
      left.map((name) =>
        [SCHEMA_X, SCHEMA_Y, SCHEMA_Z, SCHEMA_V]
          .find((seed) => seed.name === name)!
          .file.replace('schemas/', ''),
      ),
    );
  });

  it('Y is taken out between the write of the deletion and the reading of Y', async () => {
    const { world, tap, user } = await enter({ seeds: XYZ, autosave: false });

    tap.before({ op: 'readText', ends: SCHEMA_Y.file, nth: 1 }, () => take(world, SCHEMA_Y));
    await drop(user, nameX);
    await waitFor(() => expect(active()).toBe(nameZ));
    expect(listed()).toEqual([nameZ]);
    quiet();
  });

  it('Y and Z are taken out: the empty project with the button that makes a schema', async () => {
    const { world, user } = await enter({ seeds: XYZ, autosave: false });

    await take(world, SCHEMA_Y, SCHEMA_Z);
    await drop(user, nameX);
    await waitFor(() => expect(listed()).toEqual([]));
    await waitFor(() => expect(screen.queryByTestId('title-block')).toBeNull());
    quiet();
    expect(screen.getAllByRole('button', { name: /Создать схему/ }).length).toBeGreaterThan(0);
  });

  it('y.json is damaged: the reason is told, nothing else is opened', async () => {
    const { world, user } = await enter({ seeds: XYZ, autosave: false });

    await world.put(SCHEMA_Y.file, 'not json');
    await drop(user, nameX);
    await told();
    expect(alerts()[0]).toBe(
      `${OPEN.ru} Файл повреждён. Восстановите его из копии или удалите. Путь: ${world.path(SCHEMA_Y.file)}`,
    );
    expect(listed()).toEqual([nameY, nameZ]);
    expect(active()).toBeNull();
  });
});

describe('S-23 the folder holds another project: nobody is lost', () => {
  const MISMATCH = 'В этой папке теперь другой проект';
  const swap = async (world: World) => {
    await world.inner.remove(world.dir);
    await lay(world.inner, world.dir, theirTree());

    return treeOf(world.inner, world.dir);
  };

  const ACTS: Record<string, (room: Room) => Promise<unknown>> = {
    'edits X': async () => {
      move();
      await waitFor(() => expect(saveStatusState()).toBe('error'));
    },
    'presses Y': ({ user }) => user.click(opener(nameY)),
    'renames Y': async ({ user }) => {
      await editName(user, nameY, 'Счета');
      await user.keyboard('{Enter}');
    },
  };

  it.each(Object.keys(ACTS))('the person %s', async (label) => {
    const room = await enter({ seeds: XYZ });
    const theirs = await swap(room.world);

    await ACTS[label]!(room);
    await waitFor(() => expect(alerts().join()).toContain(MISMATCH));
    expect(body()).not.toContain(REMOVED.ru);
    await room.user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([nameX, nameY, nameZ]));
    expect(active()).toBe(nameX);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await treeOf(room.world.inner, room.world.dir)).toEqual(theirs);
  });

  it('the person confirms «Начать заново»', async () => {
    const { world, user } = await enter({
      seeds: XYZ,
      prepare: (at) => at.put(CONTRACTS_PATH_X, 'not json'),
    });

    await toContracts(user);
    const theirs = await swap(world);

    await startOver(user);
    await answered();
    expect(refusal()).toContain(MISMATCH);
    expect(body()).not.toContain(REMOVED.ru);
    expect(await treeOf(world.inner, world.dir)).toEqual(theirs);
    await user.click(screen.getAllByRole('button', { name: 'К схеме' })[0]!);
    await waitFor(() => expect(listed()).toEqual([nameX, nameY, nameZ]));
  });
});

it('the control: the same advice is found where a refusal does give it', async () => {
  const { world, user } = await enter({ seeds: XYZ });

  await world.remove(SCHEMA_Y.file);
  await user.click(opener(nameY));
  await told();
  expect(alerts()[0]).toMatch(ADVICE);
  expect(within(document.body).queryByText(REMOVED.ru)).toBeNull();
  expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id]);
  expect(`${OPEN.ru} ${REMOVED.ru}`).not.toMatch(ADVICE);
});

it.each([
  ['the sheet', SCHEMA_X.file],
  ['the contracts', contractsAt(SCHEMA_X)],
])(
  '«Начать заново», %s cannot be read: nobody is sent to check the folder is writable',
  async (_, file) => {
    const { tap, user } = await enter({
      seeds: XYZ,
      prepare: (at) => at.put(CONTRACTS_PATH_X, 'not json'),
    });

    await toContracts(user);
    tap.break('readBytes', file);
    await startOver(user);
    await answered();
    expect(refusal()).not.toContain('доступна для записи');
  },
);
