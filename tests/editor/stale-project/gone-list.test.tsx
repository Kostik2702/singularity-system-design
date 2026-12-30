// SSD-835, FR-10 (tester): S-14 … S-18 at the screen of the application: which schemas the list shows, what counts by
// it, and that a row in use does not go from under the hands. S-19 needs a browser: tests/e2e/save/schemas-gone-list.spec.ts.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import { deferred } from '@/features/app-context/test-support';
import {
  MANIFEST,
  SCHEMA_Q,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  dropEntry,
  idsOnDisk,
  occupy,
  take,
} from '@tests/storage/stale-project/gone';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';
import {
  REMOVED,
  active,
  alerts,
  askDelete,
  autosaved,
  create,
  drop,
  editName,
  enter,
  item,
  listed,
  move,
  nameField,
  opener,
  placeOf,
  quiet,
  rename,
  select,
  send,
  shut,
  state,
  toContracts,
} from './gone-room';
import type { Room } from './gone-room';

beforeAll(() => stubSheetDom());
afterAll(() => {
  vi.unstubAllGlobals();
});
afterEach(shut);

const [x, y, zName, vName] = [SCHEMA_X.name, SCHEMA_Y.name, SCHEMA_Z.name, SCHEMA_V.name];

function stamp() {
  return screen.getByTestId('title-block').textContent!;
}

describe('S-14 lost schemas that are not open leave the list in silence', () => {
  const save = ({ w }: Room) => autosaved(w);
  const ROWS: [string, Seed[], string, (room: Room) => Promise<unknown>, string[]][] = [
    ['Y', [SCHEMA_Y], 'edits X', save, [x, zName, vName]],
    ['Y and Z', [SCHEMA_Y, SCHEMA_Z], 'edits X', save, [x, vName]],
    ['Y, Z and V', [SCHEMA_Y, SCHEMA_Z, SCHEMA_V], 'edits X', save, [x]],
    ['Y', [SCHEMA_Y], 'renames Z', ({ user }) => rename(user, zName, 'Новая'), [x, 'Новая', vName]],
    ['Y', [SCHEMA_Y], 'deletes Z', ({ user }) => drop(user, zName), [x, vName]],
    ['Y', [SCHEMA_Y], 'creates W', ({ user }) => create(user, 'Ещё'), [x, zName, vName, 'Ещё']],
  ];

  it.each(
    ROWS.map(
      ([label, gone, act, ...rest]) =>
        [`${label} taken out: the person ${act}`, gone, ...rest] as const,
    ),
  )('%s', async (_l, gone, does, left) => {
    const room = await enter();

    await take(room.w, ...gone);
    expect(listed()).toEqual([x, y, zName, vName]);
    await does(room);
    await waitFor(() => expect(listed()).toEqual(left));
    quiet();
    const ids = await idsOnDisk(room.w);

    for (const one of gone) {
      expect(ids).not.toContain(one.id);
    }

    await waitFor(() => expect(state()).toBe('saved'));
  });

  it('Y and Z taken out: the person changes a contract of X, and it is saved', async () => {
    const { w, user } = await enter();

    await toContracts(user);
    await take(w, SCHEMA_Y, SCHEMA_Z);
    send({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value: 'правка',
    });
    await waitFor(async () => expect(await w.get('schemas/x.contracts.json')).toContain('правка'));
    await waitFor(async () => expect(await idsOnDisk(w)).toEqual([SCHEMA_X.id, SCHEMA_V.id]));
    await user.click(screen.getByRole('button', { name: 'К схеме' }));
    await waitFor(() => expect(listed()).toEqual([x, vName]));
    quiet();
  });

  it('another schema has the file of Y and an entry: it is listed, Y is not', async () => {
    const { w } = await enter();

    await occupy(w, SCHEMA_Y);
    const theirs = await w.get(SCHEMA_Y.file);

    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual([x, zName, vName, SCHEMA_Q.name]));
    quiet();
    expect(await w.get(SCHEMA_Y.file)).toBe(theirs);
  });

  it('AC-10 the open one stays while it is open and goes when it is left', async () => {
    const { w, user } = await enter({ autosave: false });

    await take(w, SCHEMA_X, SCHEMA_Y);
    await rename(user, zName, 'Новая');
    // the entry the disk does not have goes last (as before the ticket)
    await waitFor(() => expect(listed()).toEqual(['Новая', vName, x]));
    expect(active()).toBe(x);
    await select(user, 'Новая');
    expect(listed()).toEqual(['Новая', vName]);
    expect(alerts()).toEqual([]);
    expect(await idsOnDisk(w)).toEqual([SCHEMA_Z.id, SCHEMA_V.id]);
  });
});

describe.each(['memory', 'disk'] as const)('S-15 everything counts what is seen: %s', (kind) => {
  async function lost(): Promise<Room> {
    const room = await enter({ kind, seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await take(room.w, SCHEMA_Y);
    expect(stamp()).toContain('1 из 3');
    await autosaved(room.w);
    await waitFor(() => expect(listed()).toEqual([x, zName]));

    return room;
  }

  it('the stamp of the sheet, both sheets', async () => {
    const { user } = await lost();

    expect(stamp()).toContain('1 из 2');
    await select(user, zName);
    expect(stamp()).toContain('2 из 2');
  });
  it('the question of a deletion', async () => {
    const { user } = await lost();

    expect((await askDelete(user, zName)).textContent).toContain(
      `Удалить схему «${zName}» (2 из 2)?`,
    );
  });
  it('the name offered for a new one', async () => {
    const { user } = await lost();

    await user.click(screen.getByTestId('create-schema'));
    expect(nameField().value).toBe('Схема 3');
  });
  it('a new schema of the name of Y: no warning, and not at the path of Y', async () => {
    const { w, user } = await lost();

    await user.click(screen.getByTestId('create-schema'));
    await user.clear(nameField());
    await user.type(nameField(), y);
    expect(document.body.textContent).not.toContain('Схема с таким названием уже есть.');
    // the control: the warning is there for a name that is in the list
    await user.clear(nameField());
    await user.type(nameField(), zName);
    expect(document.body.textContent).toContain('Схема с таким названием уже есть.');
    await user.clear(nameField());
    await user.type(nameField(), `${y}{Enter}`);
    await waitFor(() => expect(listed()).toEqual([x, zName, y]));
    await waitFor(() => expect(active()).toBe(y));
    const made = (await w.entries()).find((entry) => entry.name === y)!;

    expect(made.id).not.toBe(SCHEMA_Y.id);
    expect(made.file).not.toBe(SCHEMA_Y.file);
  });
  it('the export of the whole project', async () => {
    const { w, user } = await lost();
    const exported = async () => {
      await user.click(screen.getByRole('button', { name: /Экспорт/ }));
      await user.click(await screen.findByText('Весь проект'));
      await user.click(screen.getByTestId('export-run'));
    };

    await exported();
    await screen.findByTestId('export-success');
    expect(screen.queryByTestId('export-error')).toBeNull();
    const files = screen.getAllByTestId('export-result-file').map((one) => one.textContent);

    expect(files).toEqual(['x.md', 'z.md', 'index.md']);
    const index = await w.inner.readText(w.inner.join(w.dir, 'export', 'index.md'));

    expect(index).toContain(zName);
    expect(index).not.toContain(y);
  });
});

describe('S-16 a schema that is back on the disk is in the list again', () => {
  it.each<[string, Partial<Seed>, string[]]>([
    ['under the same file', {}, [y, x, zName]],
    [
      'under a new name and in y-2.json',
      { name: 'Счета', file: 'schemas/y-2.json' },
      ['Счета', x, zName],
    ],
  ])('%s', async (_label, more, list) => {
    const { w, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await take(w, SCHEMA_Y);
    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    const back = { ...SCHEMA_Y, ...more };
    const sheet = schemaOf(back.id, back.name) as unknown as { layout: { nodes: object } };

    sheet.layout.nodes = { ...sheet.layout.nodes, n_1: { x: 777, y: 0 } };
    await w.put(back.file, toJsonText(sheet));
    await w.edit((all) => [{ id: back.id, name: back.name, file: back.file }, ...all]);
    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual(list));
    quiet();
    await select(user, back.name);
    // what is on the sheet is what was put back, and an edit of it goes to the file it is in now
    move();
    await waitFor(async () => expect(await placeOf(w, back.file)).not.toBe(777));
    expect(Object.fromEntries(await w.places())[SCHEMA_Y.id]).toBe(back.file);
    expect(active()).toBe(back.name);
    expect(alerts()).toEqual([]);
  });
});

describe('S-17 a schema that is on the disk, or cannot be judged, stays in the list', () => {
  const ROWS: [string, (room: Room) => Promise<unknown>, boolean][] = [
    ['only y.json was erased', ({ w }) => w.remove(SCHEMA_Y.file), true],
    ['only the entry was removed', ({ w }) => dropEntry(w, SCHEMA_Y), true],
    [
      'the entry was removed, y.json is damaged',
      async ({ w }) => (await dropEntry(w, SCHEMA_Y), await w.put(SCHEMA_Y.file, 'not json')),
      true,
    ],
    [
      'the entry was removed, y.json cannot be read',
      async ({ w, tap }) => (await dropEntry(w, SCHEMA_Y), tap.break('readBytes', SCHEMA_Y.file)),
      true,
    ],
    ['project.json is damaged', ({ w }) => w.put(MANIFEST, '<<<<<<< HEAD'), false],
    ['project.json was erased', ({ w }) => w.remove(MANIFEST), true],
  ];

  it.each(ROWS)('%s', async (_label, does, passes) => {
    const room = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await does(room);
    await rename(room.user, zName, 'Новая');

    if (passes) {
      await waitFor(() => expect(listed()).toHaveLength(3));
      await waitFor(() => expect(listed()).toContain('Новая'));
      expect([...listed()].sort()).toEqual([x, y, 'Новая'].sort());
      expect((await idsOnDisk(room.w)).sort()).toEqual(
        [SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id].sort(),
      );
      quiet();
    } else {
      await waitFor(() => expect(alerts().join()).toContain('Не удалось переименовать схему.'));
      expect(alerts().join()).toContain('project.json не читается');
      expect(alerts().join()).not.toContain(REMOVED.ru);
      await room.user.keyboard('{Escape}');
      await waitFor(() => expect(listed()).toEqual([x, y, zName]));
    }
  });
});

describe('S-18 a row with an open field or question does not go from under the hands', () => {
  /** The write of X waits while the row of Y is taken into use; Y is taken out meanwhile. */
  async function held(open: (user: Room['user']) => Promise<unknown>) {
    const room = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });
    const { w, tap, user } = room;
    const gate = deferred();
    const reached = vi.fn();

    await take(w, SCHEMA_Y);
    tap.before('writeText', MANIFEST, 1, async () => {
      reached();
      await gate.promise;
    });
    move();
    await waitFor(() => expect(reached).toHaveBeenCalled());
    await open(user);
    await act(async () => {
      gate.release();
      await gate.promise;
    });
    await waitFor(() => expect(state()).toBe('saved'));

    return { ...room, before: await w.snap() };
  }

  const field = (user: Room['user']) => editName(user, y, 'Счета');
  const inField = () => {
    expect(nameField().value).toBe('Счета');
    expect(document.activeElement).toBe(nameField());
    // its place: after X, before Z
    const list = screen.getByTestId('schema-list');
    const order = [
      ...list.querySelectorAll('[data-testid="schema-item"], [data-testid="schema-name-editor"]'),
    ];

    expect(order.map((el) => (el as HTMLElement).dataset['schemaId'] ?? 'field')).toEqual([
      SCHEMA_X.id,
      'field',
      SCHEMA_Z.id,
    ]);
  };

  it('the field, Enter: the reason, the field stays with what was typed', async () => {
    const { w, user, before } = await held(field);

    inField();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0]).toBe(`Не удалось переименовать схему. ${REMOVED.ru}`);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    inField();
    expect(await w.snap()).toEqual(before);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([x, zName]));
  });
  it('the field, Escape: the row goes, nothing is written, the focus is on the next row', async () => {
    const { w, user, before } = await held(field);

    inField();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    expect(screen.queryByTestId('schema-name-editor')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener(zName)));
    expect(await w.snap()).toEqual(before);
    quiet();
  });
  it('the question, «Отмена»: the row goes', async () => {
    const { user } = await held((otherUser) => askDelete(otherUser, y));
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain(`Удалить схему «${y}» (2 из 3)?`);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // the row is under the question: the application behind a modal window is hidden from roles
    expect(document.querySelector(`[data-schema-id="${SCHEMA_Y.id}"]`)).not.toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    await waitFor(() => expect(document.activeElement).toBe(opener(zName)));
    quiet();
  });
  it('the question, «Удалить»: the row goes, no error, the other files are whole', async () => {
    const { w, user, before } = await held((otherUser) => askDelete(otherUser, y));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    await waitFor(() => expect(document.activeElement).toBe(opener(zName)));
    quiet();
    const after = await w.snap();

    for (const file of [
      SCHEMA_X.file,
      SCHEMA_Z.file,
      'schemas/x.contracts.json',
      'schemas/z.contracts.json',
    ]) {
      expect(after[file], file).toBe(before[file]);
    }

    expect(await idsOnDisk(w)).toEqual([SCHEMA_X.id, SCHEMA_Z.id]);
  });
  it('the question about Y whose path another schema took: «Удалить» does not touch that schema', async () => {
    const { w, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await occupy(w, SCHEMA_Y);
    const theirs = await w.get(SCHEMA_Y.file);
    const dialog = await askDelete(user, y);

    await user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([x, zName, SCHEMA_Q.name]));
    quiet();
    expect(await w.get(SCHEMA_Y.file)).toBe(theirs);
    expect(await idsOnDisk(w)).toEqual([SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_Q.id]);
  });
});

describe('the question of a deletion moved out of the list looks and works as before', () => {
  it('its words, its buttons, the focus, Escape, and a held Enter', async () => {
    const { w, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z], autosave: false });
    const dialog = await askDelete(user, y);

    expect(within(dialog).getByRole('heading').textContent).toBe('Удалить схему');
    expect(dialog.textContent).toContain(
      `Удалить схему «${y}» (2 из 3)? Это действие нельзя отменить.`,
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Отмена', 'Удалить']);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(listed()).toEqual([x, y, zName]);
    expect(await idsOnDisk(w)).toEqual([SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id]);
    // the focus is where the question took it from
    const trash = within(item(y)).getByRole('button', { name: 'Удалить схему' });

    await waitFor(() => expect(document.activeElement).toBe(trash));
    await drop(user, y);
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    await waitFor(() => expect(document.activeElement).toBe(opener(zName)));
    expect(active()).toBe(x);
  });
});

it('a schema whose id has a quote in it leaves the list as any other, the focus goes on', async () => {
  const odd: Seed = { ...SCHEMA_Y, id: 'a"]b' };
  const { w, user } = await enter({ seeds: [SCHEMA_X, odd, SCHEMA_Z] });
  const errors: string[] = [];
  const raised = (event: ErrorEvent) => (event.preventDefault(), void errors.push(event.message));
  const thrown = (cause: unknown) => {
    errors.push(String(cause));
  };

  window.addEventListener('error', raised);
  process.on('uncaughtException', thrown);

  try {
    await take(w, odd);
    opener(y).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(listed()).toEqual([x, zName]));
    await waitFor(() => expect(document.activeElement).toBe(opener(zName)));
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener('error', raised);
    process.off('uncaughtException', thrown);
  }
});
