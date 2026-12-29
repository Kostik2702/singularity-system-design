// SSD-835, FR-13, FR-14, FR-15, FR-22, FR-25 (tester): S-20 … S-23 and S-36 at the screen of the application: what the
// person is told when a schema was taken out of the project, and when it was not. The texts are typed by hand.
import { screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import { theirTree, treeOf, lay } from '../../storage/foreign-project/support';
import {
  MANIFEST,
  Q,
  V,
  X,
  Y,
  Z,
  contractsAt,
  idsOnDisk,
  occupy,
  take,
} from '../../storage/stale-project/gone';
import { schemaOf, text } from '../../storage/stale-project/support';
import type { Seed, World } from '../../storage/stale-project/support';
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
  state,
  toContracts,
} from './gone-room';
import type { Lang, Room } from './gone-room';

beforeAll(() => stubSheetDom());
afterAll(() => void vi.unstubAllGlobals());
afterEach(shut);

const [x, y, z, v] = [X.name, Y.name, Z.name, V.name];
const XYZ = [X, Y, Z];
const XC = contractsAt(X);
const OPEN: Record<Lang, string> = {
  ru: 'Не удалось открыть схему «Оплата».',
  en: 'Could not open the diagram “Оплата”.',
  uk: 'Не вдалося відкрити схему «Оплата».',
};
const ADVICE = /Проверьте, что|проверьте, что|Восстановите/;
const FOLDER = (w: World) =>
  `Не удалось начать заново: проверьте, что папка доступна для записи. Файл: ${w.path(XC)}. Файл контрактов не изменён.`;
const told = () => waitFor(() => expect(alerts()).toHaveLength(1));
const answered = () => waitFor(() => expect(refusal()).not.toBeNull());

describe('S-20 the reason of a refusal for a schema taken out of the project', () => {
  /** X open with an edit not saved yet. */
  const dirty = async (language: Lang = 'ru') => {
    const room = await enter({ seeds: XYZ, autosave: false, language });

    return { ...room, x: move() };
  };

  const whole = async (w: World, before: Record<string, string>, at: number) => {
    expect(await w.snap()).toEqual(before);
    expect(placeHere()).toBe(at);
  };

  it.each(['ru', 'en', 'uk'] as Lang[])('Y is pressed, X without edits: %s', async (language) => {
    const { w, user } = await enter({ seeds: XYZ, language });

    await take(w, Y);
    const before = await w.snap();

    await user.click(opener(y));
    await told();
    expect(alerts()).toEqual([`${OPEN[language]} ${REMOVED[language]}`]);
    expect(await w.snap()).toEqual(before);
    expect(active()).toBe(x);
    expect(listed()).toEqual([x, z]);
    // the message is of this action: it goes with the next one, the schema does not come back
    await user.click(opener(z));
    await waitFor(() => expect(active()).toBe(z));
    expect(alerts()).toEqual([]);
    expect(listed()).toEqual([x, z]);
  });

  it('Y is pressed, another schema is at its path', async () => {
    const { w, user } = await enter({ seeds: XYZ });

    await occupy(w, Y);
    const before = await w.snap();

    await user.click(opener(y));
    await told();
    expect(alerts()).toEqual([`${OPEN.ru} ${REMOVED.ru}`]);
    expect(await w.snap()).toEqual(before);
    expect(active()).toBe(x);
    expect(listed()).toEqual([x, z]);
  });

  it.each([
    ['Y', Y, [x, z]],
    ['X, the open one', X, [x, y, z]],
  ] as const)('%s is renamed', async (_label, gone, left) => {
    const { w, user, x: at } = await dirty();

    await take(w, gone);
    const before = await w.snap();

    await rename(user, gone.name, 'Счета');
    await told();
    expect(alerts()).toEqual([`Не удалось переименовать схему. ${REMOVED.ru}`]);
    expect(nameField().value).toBe('Счета');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual(left));
    expect(active()).toBe(x);
    await whole(w, before, at);
  });

  it.each([
    ['X was taken out', (w: World) => take(w, X)],
    ['only x.json was erased', (w: World) => w.remove(X.file)],
  ])('«Начать заново»: %s', async (_label, does) => {
    const { w, user } = await enter({
      seeds: XYZ,
      autosave: false,
      prepare: (at) => at.put(XC, 'not json'),
    });
    const at = move();

    await toContracts(user);
    expect(blocked()).toBe(true);
    await does(w);
    const before = await w.snap();

    await startOver(user);
    await answered();
    expect(refusal()).toBe(REMOVED.ru);
    expect(body().split(REMOVED.ru)).toHaveLength(2);
    expect(blocked()).toBe(true);
    await whole(w, before, at);
    await user.click(screen.getAllByRole('button', { name: 'К схеме' })[0]!);
    await waitFor(() => expect(listed()).toEqual([x, y, z]));
    expect(active()).toBe(x);
  });
});

describe('S-21 every other refusal keeps its words', () => {
  const file = (w: World, one: Seed) => w.path(one.file);
  const READ = (path: string) =>
    `Проверьте, что файл на месте и доступен для чтения. Файл: ${path}`;

  type Row = [string, (w: World) => Promise<unknown>, 'opens' | 'renames', (w: World) => string];
  const ROWS: Row[] = [
    [
      'y.json is damaged',
      (w) => w.put(Y.file, 'not json'),
      'opens',
      (w) =>
        `${OPEN.ru} Файл повреждён. Восстановите его из копии или удалите. Путь: ${file(w, Y)}`,
    ],
    ['y.json is erased', (w) => w.remove(Y.file), 'opens', (w) => `${OPEN.ru} ${READ(file(w, Y))}`],
    [
      'y.json is erased',
      (w) => w.remove(Y.file),
      'renames',
      (w) =>
        `Не удалось переименовать схему. Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ${file(w, Y)}`,
    ],
    [
      'y.json is erased, project.json is damaged',
      async (w) => (await w.remove(Y.file), await w.put(MANIFEST, '<<<<<<<')),
      'opens',
      (w) => `${OPEN.ru} ${READ(file(w, Y))}`,
    ],
  ];

  it.each(ROWS.map(([label, ...row]) => [`${label}, the person ${row[1]} it`, ...row] as const))(
    '%s',
    async (_label, does, act, message) => {
      const { w, user } = await enter({ seeds: XYZ });

      await does(w);

      if (act === 'opens') {
        await user.click(opener(y));
      } else {
        await rename(user, y, 'Счета');
      }

      await told();
      expect(alerts()).toEqual([message(w)]);
      expect(body()).not.toContain(REMOVED.ru);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(listed()).toEqual([x, y, z]));
      expect(active()).toBe(x);
    },
  );

  /** The view of X is blocked: its contracts file is not there. */
  const missing = async (): Promise<Room> => {
    const room = await enter({ seeds: XYZ, prepare: (w) => w.remove(XC) });

    await toContracts(room.user);
    expect(blocked()).toBe(true);

    return room;
  };

  it('«Начать заново»: Q took the path of the contracts', async () => {
    const { w, user } = await missing();

    await occupy(w, { ...X, file: XC }, { ...Q, name: 'Q', id: 'sch_q' });
    await w.edit((all) => [{ id: X.id, name: X.name, file: X.file }, ...all]);
    await startOver(user);
    await answered();
    expect(refusal()).toBe(
      `Путь ${w.path(XC)} занят файлом схемы «Q». Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
    );
    expect(refusal()).not.toMatch(/папка/);
  });
  it('«Начать заново»: x.json was replaced by the file of another schema', async () => {
    const { w, user } = await missing();

    await w.put(X.file, text(schemaOf('sch_t', 'Третья')));
    const before = await w.snap();

    await startOver(user);
    await answered();
    expect(refusal()).toBe(
      `Файл ${w.path(X.file)} записан для другой схемы. Похоже, файлы схем переставили вручную.`,
    );
    expect(await w.snap()).toEqual(before);
  });
  it('«Начать заново»: the folder cannot be written', async () => {
    const { w, tap, user } = await missing();

    tap.break('writeText', XC);
    await startOver(user);
    await answered();
    expect(refusal()).toBe(FOLDER(w));
    // the reason does not stay from the last time
    tap.mend();
    await startOver(user);
    await waitFor(() => expect(blocked()).toBe(false));
    expect(alerts()).toEqual([]);
  });

  it('S-36 the reason of «Начать заново» changes with the cause and goes with it', async () => {
    const { w, user } = await missing();
    const sheet = await w.get(X.file);
    const entries = await w.entries();

    await w.put(XC, text(schemaOf('sch_q', 'Q')));
    await w.edit((all) => [...all, { id: 'sch_q', name: 'Q', file: XC }]);
    await startOver(user);
    await answered();
    expect(refusal()).toContain(`Путь ${w.path(XC)} занят файлом схемы «Q».`);
    await take(w, X);
    await startOver(user);
    await waitFor(() => expect(refusal()).toBe(REMOVED.ru));
    await w.put(X.file, sheet);
    await w.remove(XC);
    await w.edit(() => entries);
    await startOver(user);
    await waitFor(() => expect(blocked()).toBe(false));
    expect(alerts()).toEqual([]);
    expect(body()).not.toContain(REMOVED.ru);
    expect(JSON.parse(await w.get(XC))).toMatchObject({ schemaId: X.id, edges: {} });
  });
});

describe('S-22 after the open schema is deleted the nearest one that is left opens', () => {
  const ROWS: [string, Seed[], Seed, Seed[], string, string[]][] = [
    ['Y before', XYZ, X, [Y], z, [z]],
    ['Z before', XYZ, Y, [Z], x, [x]],
    ['X and Z before', [V, X, Y, Z], Y, [X, Z], v, [v]],
  ];

  it.each(ROWS)(
    '%s the deletion of the open one (%#)',
    async (_l, seeds, open, gone, next, left) => {
      const { w, user } = await enter({ seeds, autosave: false });

      if (open.id !== seeds[0]!.id) {
        await user.click(opener(open.name));
        await waitFor(() => expect(active()).toBe(open.name));
      }

      await take(w, ...gone);
      await drop(user, open.name);
      await waitFor(() => expect(active()).toBe(next));
      expect(listed()).toEqual(left);
      quiet();
      expect((await w.names()).filter((n) => !n.includes('.contracts.'))).toEqual(
        left.map((name) => [X, Y, Z, V].find((s) => s.name === name)!.file.replace('schemas/', '')),
      );
    },
  );

  it('Y is taken out between the write of the deletion and the reading of Y', async () => {
    const { w, tap, user } = await enter({ seeds: XYZ, autosave: false });

    tap.before('readText', Y.file, 1, () => take(w, Y));
    await drop(user, x);
    await waitFor(() => expect(active()).toBe(z));
    expect(listed()).toEqual([z]);
    quiet();
  });

  it('Y and Z are taken out: the empty project with the button that makes a schema', async () => {
    const { w, user } = await enter({ seeds: XYZ, autosave: false });

    await take(w, Y, Z);
    await drop(user, x);
    await waitFor(() => expect(listed()).toEqual([]));
    await waitFor(() => expect(screen.queryByTestId('title-block')).toBeNull());
    quiet();
    expect(screen.getAllByRole('button', { name: /Создать схему/ }).length).toBeGreaterThan(0);
  });

  it('y.json is damaged: the reason is told, nothing else is opened', async () => {
    const { w, user } = await enter({ seeds: XYZ, autosave: false });

    await w.put(Y.file, 'not json');
    await drop(user, x);
    await told();
    expect(alerts()[0]).toBe(
      `${OPEN.ru} Файл повреждён. Восстановите его из копии или удалите. Путь: ${w.path(Y.file)}`,
    );
    expect(listed()).toEqual([y, z]);
    expect(active()).toBeNull();
  });
});

describe('S-23 the folder holds another project: nobody is lost', () => {
  const MISMATCH = 'В этой папке теперь другой проект';
  const swap = async (w: World) => {
    await w.inner.remove(w.dir);
    await lay(w.inner, w.dir, theirTree());

    return treeOf(w.inner, w.dir);
  };

  const ACTS: Record<string, (room: Room) => Promise<unknown>> = {
    'edits X': async () => {
      move();
      await waitFor(() => expect(state()).toBe('error'));
    },
    'presses Y': ({ user }) => user.click(opener(y)),
    'renames Y': async ({ user }) => {
      await editName(user, y, 'Счета');
      await user.keyboard('{Enter}');
    },
  };

  it.each(Object.keys(ACTS))('the person %s', async (label) => {
    const room = await enter({ seeds: XYZ });
    const theirs = await swap(room.w);

    await ACTS[label]!(room);
    await waitFor(() => expect(alerts().join()).toContain(MISMATCH));
    expect(body()).not.toContain(REMOVED.ru);
    await room.user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([x, y, z]));
    expect(active()).toBe(x);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await treeOf(room.w.inner, room.w.dir)).toEqual(theirs);
  });
  it('the person confirms «Начать заново»', async () => {
    const { w, user } = await enter({ seeds: XYZ, prepare: (at) => at.put(XC, 'not json') });

    await toContracts(user);
    const theirs = await swap(w);

    await startOver(user);
    await answered();
    expect(refusal()).toContain(MISMATCH);
    expect(body()).not.toContain(REMOVED.ru);
    expect(await treeOf(w.inner, w.dir)).toEqual(theirs);
    await user.click(screen.getAllByRole('button', { name: 'К схеме' })[0]!);
    await waitFor(() => expect(listed()).toEqual([x, y, z]));
  });
});

it('the control: the same advice is found where a refusal does give it', async () => {
  const { w, user } = await enter({ seeds: XYZ });

  await w.remove(Y.file);
  await user.click(opener(y));
  await told();
  expect(alerts()[0]).toMatch(ADVICE);
  expect(within(document.body).queryByText(REMOVED.ru)).toBeNull();
  expect(await idsOnDisk(w)).toEqual([X.id, Y.id, Z.id]);
  expect(`${OPEN.ru} ${REMOVED.ru}`).not.toMatch(ADVICE);
});

it.each([
  ['the sheet', X.file],
  ['the contracts', contractsAt(X)],
])(
  '«Начать заново», %s cannot be read: nobody is sent to check the folder is writable',
  async (_l, file) => {
    const { tap, user } = await enter({ seeds: XYZ, prepare: (at) => at.put(XC, 'not json') });

    await toContracts(user);
    tap.break('readBytes', file);
    await startOver(user);
    await answered();
    expect(refusal()).not.toContain('доступна для записи');
  },
);
