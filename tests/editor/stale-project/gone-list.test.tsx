// SSD-835, FR-10 (tester): S-14 … S-18 at the screen of the application: which schemas the list shows, what counts by
// it, and that a row in use does not go from under the hands. S-19 needs a browser: tests/e2e/save/schemas-gone-list.spec.ts.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import { deferred } from '../../../src/features/app-context/test-support';
import {
  MANIFEST,
  Q,
  V,
  X,
  Y,
  Z,
  dropEntry,
  idsOnDisk,
  occupy,
  take,
} from '../../storage/stale-project/gone';
import { schemaOf, text } from '../../storage/stale-project/support';
import type { Seed } from '../../storage/stale-project/support';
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
afterAll(() => void vi.unstubAllGlobals());
afterEach(shut);

const [x, y, z, v] = [X.name, Y.name, Z.name, V.name];
const stamp = () => screen.getByTestId('title-block').textContent!;

describe('S-14 lost schemas that are not open leave the list in silence', () => {
  const save = ({ w }: Room) => autosaved(w);
  const ROWS: [string, Seed[], string, (room: Room) => Promise<unknown>, string[]][] = [
    ['Y', [Y], 'edits X', save, [x, z, v]],
    ['Y and Z', [Y, Z], 'edits X', save, [x, v]],
    ['Y, Z and V', [Y, Z, V], 'edits X', save, [x]],
    ['Y', [Y], 'renames Z', ({ user }) => rename(user, z, 'Новая'), [x, 'Новая', v]],
    ['Y', [Y], 'deletes Z', ({ user }) => drop(user, z), [x, v]],
    ['Y', [Y], 'creates W', ({ user }) => create(user, 'Ещё'), [x, z, v, 'Ещё']],
  ];

  it.each(
    ROWS.map(
      ([label, gone, act, ...rest]) =>
        [`${label} taken out: the person ${act}`, gone, ...rest] as const,
    ),
  )('%s', async (_l, gone, does, left) => {
    const room = await enter();

    await take(room.w, ...gone);
    expect(listed()).toEqual([x, y, z, v]);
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
    await take(w, Y, Z);
    send({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value: 'правка',
    });
    await waitFor(async () => expect(await w.get('schemas/x.contracts.json')).toContain('правка'));
    await waitFor(async () => expect(await idsOnDisk(w)).toEqual([X.id, V.id]));
    await user.click(screen.getByRole('button', { name: 'К схеме' }));
    await waitFor(() => expect(listed()).toEqual([x, v]));
    quiet();
  });

  it('another schema has the file of Y and an entry: it is listed, Y is not', async () => {
    const { w } = await enter();

    await occupy(w, Y);
    const theirs = await w.get(Y.file);

    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual([x, z, v, Q.name]));
    quiet();
    expect(await w.get(Y.file)).toBe(theirs);
  });

  it('AC-10 the open one stays while it is open and goes when it is left', async () => {
    const { w, user } = await enter({ autosave: false });

    await take(w, X, Y);
    await rename(user, z, 'Новая');
    // the entry the disk does not have goes last (as before the ticket)
    await waitFor(() => expect(listed()).toEqual(['Новая', v, x]));
    expect(active()).toBe(x);
    await select(user, 'Новая');
    expect(listed()).toEqual(['Новая', v]);
    expect(alerts()).toEqual([]);
    expect(await idsOnDisk(w)).toEqual([Z.id, V.id]);
  });
});

describe.each(['memory', 'disk'] as const)('S-15 everything counts what is seen: %s', (kind) => {
  async function lost(): Promise<Room> {
    const room = await enter({ kind, seeds: [X, Y, Z] });

    await take(room.w, Y);
    expect(stamp()).toContain('1 из 3');
    await autosaved(room.w);
    await waitFor(() => expect(listed()).toEqual([x, z]));

    return room;
  }

  it('the stamp of the sheet, both sheets', async () => {
    const { user } = await lost();

    expect(stamp()).toContain('1 из 2');
    await select(user, z);
    expect(stamp()).toContain('2 из 2');
  });
  it('the question of a deletion', async () => {
    const { user } = await lost();

    expect((await askDelete(user, z)).textContent).toContain(`Удалить схему «${z}» (2 из 2)?`);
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
    await user.type(nameField(), z);
    expect(document.body.textContent).toContain('Схема с таким названием уже есть.');
    await user.clear(nameField());
    await user.type(nameField(), `${y}{Enter}`);
    await waitFor(() => expect(listed()).toEqual([x, z, y]));
    await waitFor(() => expect(active()).toBe(y));
    const made = (await w.entries()).find((e) => e.name === y)!;

    expect(made.id).not.toBe(Y.id);
    expect(made.file).not.toBe(Y.file);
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

    expect(index).toContain(z);
    expect(index).not.toContain(y);
  });
});

describe('S-16 a schema that is back on the disk is in the list again', () => {
  it.each<[string, Partial<Seed>, string[]]>([
    ['under the same file', {}, [y, x, z]],
    [
      'under a new name and in y-2.json',
      { name: 'Счета', file: 'schemas/y-2.json' },
      ['Счета', x, z],
    ],
  ])('%s', async (_label, more, list) => {
    const { w, user } = await enter({ seeds: [X, Y, Z] });

    await take(w, Y);
    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual([x, z]));
    const back = { ...Y, ...more };
    const sheet = schemaOf(back.id, back.name) as unknown as { layout: { nodes: object } };

    sheet.layout.nodes = { ...sheet.layout.nodes, n_1: { x: 777, y: 0 } };
    await w.put(back.file, text(sheet));
    await w.edit((all) => [{ id: back.id, name: back.name, file: back.file }, ...all]);
    await autosaved(w);
    await waitFor(() => expect(listed()).toEqual(list));
    quiet();
    await select(user, back.name);
    // what is on the sheet is what was put back, and an edit of it goes to the file it is in now
    move();
    await waitFor(async () => expect(await placeOf(w, back.file)).not.toBe(777));
    expect(Object.fromEntries(await w.places())[Y.id]).toBe(back.file);
    expect(active()).toBe(back.name);
    expect(alerts()).toEqual([]);
  });
});

describe('S-17 a schema that is on the disk, or cannot be judged, stays in the list', () => {
  const ROWS: [string, (room: Room) => Promise<unknown>, boolean][] = [
    ['only y.json was erased', ({ w }) => w.remove(Y.file), true],
    ['only the entry was removed', ({ w }) => dropEntry(w, Y), true],
    [
      'the entry was removed, y.json is damaged',
      async ({ w }) => (await dropEntry(w, Y), await w.put(Y.file, 'not json')),
      true,
    ],
    [
      'the entry was removed, y.json cannot be read',
      async ({ w, tap }) => (await dropEntry(w, Y), tap.break('readBytes', Y.file)),
      true,
    ],
    ['project.json is damaged', ({ w }) => w.put(MANIFEST, '<<<<<<< HEAD'), false],
    ['project.json was erased', ({ w }) => w.remove(MANIFEST), true],
  ];

  it.each(ROWS)('%s', async (_label, does, passes) => {
    const room = await enter({ seeds: [X, Y, Z] });

    await does(room);
    await rename(room.user, z, 'Новая');

    if (passes) {
      await waitFor(() => expect(listed()).toHaveLength(3));
      await waitFor(() => expect(listed()).toContain('Новая'));
      expect([...listed()].sort()).toEqual([x, y, 'Новая'].sort());
      expect((await idsOnDisk(room.w)).sort()).toEqual([X.id, Y.id, Z.id].sort());
      quiet();
    } else {
      await waitFor(() => expect(alerts().join()).toContain('Не удалось переименовать схему.'));
      expect(alerts().join()).toContain('project.json не читается');
      expect(alerts().join()).not.toContain(REMOVED.ru);
      await room.user.keyboard('{Escape}');
      await waitFor(() => expect(listed()).toEqual([x, y, z]));
    }
  });
});

describe('S-18 a row with an open field or question does not go from under the hands', () => {
  /** The write of X waits while the row of Y is taken into use; Y is taken out meanwhile. */
  async function held(open: (user: Room['user']) => Promise<unknown>) {
    const room = await enter({ seeds: [X, Y, Z] });
    const { w, tap, user } = room;
    const gate = deferred();
    const reached = vi.fn();

    await take(w, Y);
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
      X.id,
      'field',
      Z.id,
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
    await waitFor(() => expect(listed()).toEqual([x, z]));
  });
  it('the field, Escape: the row goes, nothing is written, the focus is on the next row', async () => {
    const { w, user, before } = await held(field);

    inField();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([x, z]));
    expect(screen.queryByTestId('schema-name-editor')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener(z)));
    expect(await w.snap()).toEqual(before);
    quiet();
  });
  it('the question, «Отмена»: the row goes', async () => {
    const { user } = await held((u) => askDelete(u, y));
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain(`Удалить схему «${y}» (2 из 3)?`);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // the row is under the question: the application behind a modal window is hidden from roles
    expect(document.querySelector(`[data-schema-id="${Y.id}"]`)).not.toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(listed()).toEqual([x, z]));
    await waitFor(() => expect(document.activeElement).toBe(opener(z)));
    quiet();
  });
  it('the question, «Удалить»: the row goes, no error, the other files are whole', async () => {
    const { w, user, before } = await held((u) => askDelete(u, y));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([x, z]));
    await waitFor(() => expect(document.activeElement).toBe(opener(z)));
    quiet();
    const after = await w.snap();

    for (const file of [X.file, Z.file, 'schemas/x.contracts.json', 'schemas/z.contracts.json']) {
      expect(after[file], file).toBe(before[file]);
    }

    expect(await idsOnDisk(w)).toEqual([X.id, Z.id]);
  });
  it('the question about Y whose path another schema took: «Удалить» does not touch that schema', async () => {
    const { w, user } = await enter({ seeds: [X, Y, Z] });

    await occupy(w, Y);
    const theirs = await w.get(Y.file);
    const dialog = await askDelete(user, y);

    await user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([x, z, Q.name]));
    quiet();
    expect(await w.get(Y.file)).toBe(theirs);
    expect(await idsOnDisk(w)).toEqual([X.id, Z.id, Q.id]);
  });
});

describe('the question of a deletion moved out of the list looks and works as before', () => {
  it('its words, its buttons, the focus, Escape, and a held Enter', async () => {
    const { w, user } = await enter({ seeds: [X, Y, Z], autosave: false });
    const dialog = await askDelete(user, y);

    expect(within(dialog).getByRole('heading').textContent).toBe('Удалить схему');
    expect(dialog.textContent).toContain(
      `Удалить схему «${y}» (2 из 3)? Это действие нельзя отменить.`,
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Отмена', 'Удалить']);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(listed()).toEqual([x, y, z]);
    expect(await idsOnDisk(w)).toEqual([X.id, Y.id, Z.id]);
    // the focus is where the question took it from
    const trash = within(item(y)).getByRole('button', { name: 'Удалить схему' });

    await waitFor(() => expect(document.activeElement).toBe(trash));
    await drop(user, y);
    await waitFor(() => expect(listed()).toEqual([x, z]));
    await waitFor(() => expect(document.activeElement).toBe(opener(z)));
    expect(active()).toBe(x);
  });
});

it('a schema whose id has a quote in it leaves the list as any other, the focus goes on', async () => {
  const odd: Seed = { ...Y, id: 'a"]b' };
  const { w, user } = await enter({ seeds: [X, odd, Z] });
  const errors: string[] = [];
  const raised = (event: ErrorEvent) => (event.preventDefault(), void errors.push(event.message));
  const thrown = (cause: unknown) => void errors.push(String(cause));

  window.addEventListener('error', raised);
  process.on('uncaughtException', thrown);

  try {
    await take(w, odd);
    opener(y).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(listed()).toEqual([x, z]));
    await waitFor(() => expect(document.activeElement).toBe(opener(z)));
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener('error', raised);
    process.off('uncaughtException', thrown);
  }
});
