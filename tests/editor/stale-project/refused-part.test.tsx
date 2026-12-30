// SSD-938 (tester), S-1 to S-7: the red bar names the part whose write was refused, not the part edited in the window.
// The application itself over a project in memory: the real store, writer, persistence and screen; only the storage
// refuses. The texts are typed by hand from docs/contracts/ux.md («Ошибка сохранения контрактов») and the ticket.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { toJsonText } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  TITLE,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  alerts,
  enter,
  is,
  listed,
  move,
  rename,
  retitle,
  select,
  shut,
  store,
  takeOut,
  ready,
  toContracts,
} from './apart-room';
import type { Language, Options, Room } from './apart-room';

afterEach(shut);

const MANIFEST = 'project.json';
const OF_CONTRACTS = 'Не удалось сохранить контракты схемы.';
const OF_SCHEMA = 'Не удалось сохранить схему.';
const REASON = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ';

/** X is open, the autosave is off. */
function open(options: Options = {}): Promise<Room> {
  return enter({ autosave: false, prepare: twoSided, ...options });
}

/** The contract of X says something of a side, so a reversal of its edge changes both files. */
async function twoSided(world: World) {
  const doc = JSON.parse(await world.get(CONTRACTS_PATH_X)) as { edges: { e_1: object[] } };

  doc.edges.e_1[0] = { ...doc.edges.e_1[0], responsibility: { from: 'A' } };
  await world.put(CONTRACTS_PATH_X, toJsonText(doc));
}

const BACK: Record<Language, string> = { ru: 'К схеме', en: 'Back to schema', uk: 'До схеми' };

/** The title of the contract is edited in the contracts view, and the person is back at the sheet. */
async function edit({ user }: Room, title: string, language: Language = 'ru') {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  const back = () => screen.findAllByRole('button', { name: BACK[language], hidden: true });

  await back();
  await ready();
  retitle(title);
  await user.click((await back())[0]!);
  await screen.findByTestId('title-block');
}

/** The contracts were edited and saved by this window: they stay loaded. */
async function loaded(options: Options = {}): Promise<Room> {
  const room = await open(options);

  await edit(room, 'saved');
  await press(room);
  await is('saved');
  expect(store().contracts.kind).toBe('ready');

  return room;
}

function refuse({ tap }: Room, ...ends: string[]) {
  for (const one of ends) {
    tap.break('writeText', one);
  }
}

function mend({ tap }: Room) {
  tap.mend();
}

function partOf(path: string) {
  if (path.endsWith(CONTRACTS_PATH_X)) {
    return ['contracts'];
  }

  if (path.endsWith(SCHEMA_X.file)) {
    return ['sheet'];
  }

  return [];
}

/** What was asked to be written since `from`, by the part. */
function wrote({ tap }: Room, from = 0): string[] {
  return tap.log
    .slice(from)
    .filter((one) => one.op === 'writeText')
    .map(({ path }) => path)
    .flatMap(partOf);
}

/** «Сохранить» of the view on the screen: the sheet stays hidden under the contracts. */
function press({ user }: Room) {
  return user.click(screen.getAllByTestId('btn-save').find((one) => !one.closest('[hidden]'))!);
}

/** «Сохранить» that is refused; gives the parts it asked to write. */
async function saveRefused(room: Room): Promise<string[]> {
  const from = room.tap.log.length;

  await press(room);
  await is('error');

  return wrote(room, from);
}

function undo({ user }: Room) {
  return user.click(screen.getByTestId('btn-undo'));
}

/** «Развернуть связь» in the inspector. */
async function reverse({ user }: Room) {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  await user.click(await screen.findByTestId('inspector-reverse'));
  await waitFor(() => expect(store().hasUnsavedLink).toBe(true));
}

/** Another program: the record of X is gone from project.json, its contracts are erased, the sheet lies. */
async function lose({ world }: Room) {
  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  await world.remove(CONTRACTS_PATH_X);
}

/** Another action writes project.json, and the record of X is back. */
async function bringBack({ world, user }: Room, to = 'Склады') {
  await rename(user, 'Доставка', to);
  await waitFor(() => expect(listed()).toContain(to));
  await waitFor(async () => expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file));
}

/** One bar, all of its text: the part, the reason, the path. */
function barIs(text: string, file: string) {
  const all = alerts();

  expect(all).toHaveLength(1);
  expect(all[0]!.slice(0, text.length + 1 + REASON.length)).toBe(`${text} ${REASON}`);
  expect(all[0]!.slice(-file.length)).toBe(file);
}

function barOfContracts() {
  barIs(OF_CONTRACTS, CONTRACTS_PATH_X);
}

function barOfSchema(file: string = SCHEMA_X.file) {
  barIs(OF_SCHEMA, file);
}

describe('S-1 the contracts alone were refused: the bar speaks of them', () => {
  /** A contract is edited, the record of X went and came back without the contracts. */
  async function returned(): Promise<Room> {
    const room = await open();

    await edit(room, 't1');
    await lose(room);
    await bringBack(room);
    expect(await room.world.has(CONTRACTS_PATH_X)).toBe(false);

    return room;
  }

  it.each(['Схема', 'Контракты'])('the edit undone, the view «%s»', async (view) => {
    const room = await returned();

    await undo(room);
    expect(store()).toMatchObject({ hasUnsavedContracts: false, hasUnsavedSchema: false });

    if (view === 'Контракты') {
      await toContracts();
    }

    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['contracts']);
    barOfContracts();
  });
  it('the edit stands', async () => {
    const room = await returned();

    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['contracts']);
    barOfContracts();
  });
  it('a reversal, the sheet was not written', async () => {
    const room = await open();

    await reverse(room);
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['contracts']);
    expect(store()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedSchema: true });
    barOfContracts();
  });
});

describe('S-2 the sheet was refused: the bar speaks of the schema', () => {
  it('the sheet edited, its write refused', async () => {
    const room = await open();

    move();
    refuse(room, SCHEMA_X.file);
    expect(await saveRefused(room)).toEqual(['sheet']);
    barOfSchema();
  });
  it('both edited, both refused: the path is that of the sheet (SSD-943, FR-2)', async () => {
    const room = await open();

    await edit(room, 't1');
    move();
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['sheet', 'contracts']);
    barOfSchema();
  });
  it('the sheet written, its record in project.json refused', async () => {
    const room = await open();

    move();
    refuse(room, MANIFEST);
    expect(await saveRefused(room)).toEqual(['sheet']);
    barOfSchema(MANIFEST);
  });
  it('the contracts alone edited, refused for the lost X, and the sheet after them', async () => {
    const room = await open();

    await edit(room, 't1');
    // the sheet is taken with the record: one that lies as it was would not be written
    await takeOut(room.world, SCHEMA_X);
    refuse(room, SCHEMA_X.file);
    expect(await saveRefused(room)).toEqual(['sheet']);
    expect(store()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedSchema: false });
    barOfSchema();
  });
});

describe('S-3 an edit after the refusal does not change the text', () => {
  it('the contracts refused, then a node is moved', async () => {
    const room = await open();

    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    await saveRefused(room);
    barOfContracts();
    const before = alerts();
    const from = room.tap.log.length;

    move();
    expect(store()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedSchema: true });
    expect(alerts()).toEqual(before);
    expect(wrote(room, from)).toEqual([]);
  });
  it('both refused, then the edit of the sheet is undone', async () => {
    const room = await open();

    await edit(room, 't1');
    move();
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    await saveRefused(room);
    barOfSchema();
    const before = alerts();
    const from = room.tap.log.length;

    await undo(room);
    expect(store()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedSchema: false });
    expect(alerts()).toEqual(before);
    expect(wrote(room, from)).toEqual([]);
  });
});

describe('S-4 how long an earlier refusal of the sheet counts', () => {
  it('a reversal: the contracts written, the sheet refused; then the contracts refused: the schema', async () => {
    const room = await open();

    await reverse(room);
    refuse(room, SCHEMA_X.file);
    expect(await saveRefused(room)).toEqual(['contracts', 'sheet']);
    barOfSchema();
    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['contracts']);
    barOfSchema();
  });
  it('both refused, the edit of the sheet undone; then the contracts refused: the contracts', async () => {
    const room = await open();

    await edit(room, 't1');
    move();
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    await saveRefused(room);
    await undo(room);
    expect(await saveRefused(room)).toEqual(['contracts']);
    barOfContracts();
  });
  it('the sheet refused, undone, the bar gone, edited anew; the contracts beside the returned X refused: the contracts', async () => {
    const room = await loaded();

    move();
    refuse(room, SCHEMA_X.file);
    await saveRefused(room);
    await undo(room);
    await is('saved');
    expect(alerts()).toEqual([]);
    move();
    await lose(room);
    refuse(room, CONTRACTS_PATH_X);
    const from = room.tap.log.length;

    await bringBack(room);
    await is('error');
    expect(new Set(wrote(room, from))).toEqual(new Set(['contracts']));
    expect(store().hasUnsavedSchema).toBe(true);
    barOfContracts();
  });
});

describe('S-5 a retry that passes', () => {
  it('takes the bar away, and the next refusal chooses the text anew', async () => {
    const room = await open();

    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    await saveRefused(room);
    barOfContracts();
    mend(room);
    await press(room);
    await is('saved');
    expect(alerts()).toEqual([]);
    expect(screen.getByTestId('save-status').textContent).toContain('Сохранено');
    expect(await room.world.get(CONTRACTS_PATH_X)).toContain('"title": "t1"');
    move();
    refuse(room, SCHEMA_X.file);
    await saveRefused(room);
    barOfSchema();
  });
});

describe('S-6 the texts are as they were', () => {
  const TEXTS: Record<Language, string> = {
    ru: 'Не удалось сохранить контракты схемы.',
    en: "Could not save the diagram's contracts.",
    uk: 'Не вдалося зберегти контракти схеми.',
  };

  it.each(Object.keys(TITLE) as Language[])(
    '%s: the contracts refused, their edit undone',
    async (language) => {
      const room = await open({ language });

      await edit(room, 't1', language);
      await lose(room);
      // the names of the schemas are data, but the field of the name is found by its label: the action goes by the row
      const label = { ru: 'Переименовать', en: 'Rename', uk: 'Перейменувати' }[language];
      const rows = screen.getAllByTestId('schema-item');
      const row = rows.find((one) => one.textContent!.includes('Доставка'))!;

      await room.user.click(
        [...row.querySelectorAll('button')].find(
          (button) => button.getAttribute('aria-label') === label,
        )!,
      );
      await room.user.keyboard('{Control>}a{/Control}Склады{Enter}');
      await waitFor(async () => expect(await room.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file));
      await undo(room);
      refuse(room, CONTRACTS_PATH_X);
      expect(await saveRefused(room)).toEqual(['contracts']);
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0]!.slice(0, TEXTS[language].length + 1)).toBe(`${TEXTS[language]} `);
      expect(alerts()[0]!.slice(-CONTRACTS_PATH_X.length)).toBe(CONTRACTS_PATH_X);
    },
  );
});

describe('S-7 the contracts are written alone, the sheet is unsaved', () => {
  it('the refused contracts of a reversal undone: no bar, «Не сохранено»', async () => {
    const room = await open();

    move();
    await reverse(room);
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['contracts']);
    barOfContracts();
    await undo(room);
    expect(store()).toMatchObject({ hasUnsavedContracts: false, hasUnsavedSchema: true });
    mend(room);
    await lose(room);
    await bringBack(room);
    await waitFor(async () => expect(await room.world.has(CONTRACTS_PATH_X)).toBe(true));
    await is('dirty');
    expect(alerts()).toEqual([]);
    expect(screen.getByTestId('save-status').textContent).toContain('Не сохранено');
  });
  it('the refused sheet: the bar of the schema stays, «Ошибка сохранения»', async () => {
    const room = await loaded();

    move();
    refuse(room, SCHEMA_X.file);
    await saveRefused(room);
    barOfSchema();
    const before = alerts();

    await lose(room);
    await bringBack(room);
    await waitFor(async () => expect(await room.world.has(CONTRACTS_PATH_X)).toBe(true));
    await is('error');
    expect(alerts()).toEqual(before);
    expect(screen.getByTestId('save-status').textContent).toContain('Ошибка сохранения');
  });
});

describe('beyond the scenarios', () => {
  it('the autosave: each refused cycle says what it refused, the one that passes takes the bar away', async () => {
    const room = await open({ autosave: true });

    refuse(room, CONTRACTS_PATH_X);
    await edit(room, 't1');
    await is('error');
    barOfContracts();
    // the next edit starts the timer again: the sheet is written, the contracts are refused again
    let from = room.tap.log.length;

    move();
    await waitFor(() => expect(wrote(room, from)).toEqual(['sheet', 'contracts']));
    await is('error');
    barOfContracts();
    refuse(room, SCHEMA_X.file);
    from = room.tap.log.length;
    move();
    await waitFor(() => expect(wrote(room, from)).toEqual(['sheet', 'contracts']));
    await is('error');
    barOfSchema();
    mend(room);
    move();
    await is('saved');
    expect(alerts()).toEqual([]);
  });
  it('two refusals in a row, each of the other part', async () => {
    const room = await open();

    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    await saveRefused(room);
    barOfContracts();
    move();
    mend(room);
    refuse(room, SCHEMA_X.file);
    expect(await saveRefused(room)).toEqual(['sheet', 'contracts']);
    barOfSchema();
    await edit(room, 't2');
    mend(room);
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveRefused(room)).toEqual(['sheet', 'contracts']);
    barOfContracts();
  });
  it('another schema is chosen: the bar stays with X, does not go to Y and does not wait for the return', async () => {
    const room = await open();

    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    await saveRefused(room);
    await room.user.click(screen.getAllByText(SCHEMA_Y.name)[0]!);
    await room.user.click(await screen.findByTestId('leave-cancel'));
    barOfContracts();
    await room.user.click(screen.getAllByText(SCHEMA_Y.name)[0]!);
    await room.user.click(await screen.findByTestId('leave-discard'));
    await waitFor(() => expect(store().schema.id).toBe(SCHEMA_Y.id));
    expect(alerts()).toEqual([]);
    mend(room);
    await select(room.user, SCHEMA_X.name);
    await waitFor(() => expect(store().schema.id).toBe(SCHEMA_X.id));
    expect(alerts()).toEqual([]);
    move();
    refuse(room, SCHEMA_X.file);
    await saveRefused(room);
    barOfSchema();
  });
  it('the red bar has nothing to close it with', async () => {
    const room = await open();

    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    await saveRefused(room);
    const bar = screen.getByRole('alert');

    expect(bar.textContent).toContain(OF_CONTRACTS);
    expect(bar.querySelectorAll('button')).toHaveLength(0);
  });
});
