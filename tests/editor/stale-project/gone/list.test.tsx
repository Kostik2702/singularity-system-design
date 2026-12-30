// Which schemas the list shows at the screen, and that a row in use does not go from under the hands.
// What needs a browser is in tests/e2e/save/schemas-gone-list.spec.ts.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import { deferred, saveStatusState } from '@/features/app-context/test-support';
import {
  MANIFEST,
  SCHEMA_Q,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  idsOnDisk,
  occupy,
  take,
} from '@tests/storage/stale-project/gone';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';
import { dropEntries } from '@tests/storage/stale-project/edits';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';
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
  quiet,
  rename,
  select,
  send,
  shut,
  toContracts,
} from './room';
import type { Room } from './room';

beforeAll(() => stubSheetDom());

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(shut);

const [nameX, nameY, nameZ, nameV] = [SCHEMA_X.name, SCHEMA_Y.name, SCHEMA_Z.name, SCHEMA_V.name];

function stamp() {
  return screen.getByTestId('title-block').textContent!;
}

describe('S-14 lost schemas that are not open leave the list in silence', () => {
  const save = ({ world }: Room) => autosaved(world);
  const ROWS: [string, Seed[], string, (room: Room) => Promise<unknown>, string[]][] = [
    ['Y', [SCHEMA_Y], 'edits X', save, [nameX, nameZ, nameV]],
    ['Y and Z', [SCHEMA_Y, SCHEMA_Z], 'edits X', save, [nameX, nameV]],
    ['Y, Z and V', [SCHEMA_Y, SCHEMA_Z, SCHEMA_V], 'edits X', save, [nameX]],
    [
      'Y',
      [SCHEMA_Y],
      'renames Z',
      ({ user }) => rename(user, nameZ, 'Новая'),
      [nameX, 'Новая', nameV],
    ],
    ['Y', [SCHEMA_Y], 'deletes Z', ({ user }) => drop(user, nameZ), [nameX, nameV]],
    ['Y', [SCHEMA_Y], 'creates W', ({ user }) => create(user, 'Ещё'), [nameX, nameZ, nameV, 'Ещё']],
  ];

  it.each(
    ROWS.map(
      ([label, gone, act, ...rest]) =>
        [`${label} taken out: the person ${act}`, { gone, does: rest[0], left: rest[1] }] as const,
    ),
  )('%s', async (_, { gone, does, left }) => {
    const room = await enter();

    await take(room.world, ...gone);
    expect(listed()).toEqual([nameX, nameY, nameZ, nameV]);
    await does(room);
    await waitFor(() => expect(listed()).toEqual(left));
    quiet();
    const ids = await idsOnDisk(room.world);

    for (const one of gone) {
      expect(ids).not.toContain(one.id);
    }

    await waitFor(() => expect(saveStatusState()).toBe('saved'));
  });

  it('Y and Z taken out: the person changes a contract of X, and it is saved', async () => {
    const { world, user } = await enter();

    await toContracts(user);
    await take(world, SCHEMA_Y, SCHEMA_Z);
    send({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value: 'правка',
    });
    await waitFor(async () =>
      expect(await world.get('schemas/x.contracts.json')).toContain('правка'),
    );
    await waitFor(async () => expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_V.id]));
    await user.click(screen.getByRole('button', { name: 'К схеме' }));
    await waitFor(() => expect(listed()).toEqual([nameX, nameV]));
    quiet();
  });

  it('another schema has the file of Y and an entry: it is listed, Y is not', async () => {
    const { world } = await enter();

    await occupy(world, SCHEMA_Y);
    const theirs = await world.get(SCHEMA_Y.file);

    await autosaved(world);
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ, nameV, SCHEMA_Q.name]));
    quiet();
    expect(await world.get(SCHEMA_Y.file)).toBe(theirs);
  });

  it('AC-10 the open one stays while it is open and goes when it is left', async () => {
    const { world, user } = await enter({ autosave: false });

    await take(world, SCHEMA_X, SCHEMA_Y);
    await rename(user, nameZ, 'Новая');
    // The entry the disk does not have goes last (as before the ticket)
    await waitFor(() => expect(listed()).toEqual(['Новая', nameV, nameX]));
    expect(active()).toBe(nameX);
    await select(user, 'Новая');
    expect(listed()).toEqual(['Новая', nameV]);
    expect(alerts()).toEqual([]);
    expect(await idsOnDisk(world)).toEqual([SCHEMA_Z.id, SCHEMA_V.id]);
  });
});

describe.each(['memory', 'disk'] as const)('S-15 everything counts what is seen: %s', (kind) => {
  async function lost(): Promise<Room> {
    const room = await enter({ kind, seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await take(room.world, SCHEMA_Y);
    expect(stamp()).toContain('1 из 3');
    await autosaved(room.world);
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));

    return room;
  }

  it('the stamp of the sheet, both sheets', async () => {
    const { user } = await lost();

    expect(stamp()).toContain('1 из 2');
    await select(user, nameZ);
    expect(stamp()).toContain('2 из 2');
  });

  it('the question of a deletion', async () => {
    const { user } = await lost();

    expect((await askDelete(user, nameZ)).textContent).toContain(
      `Удалить схему «${nameZ}» (2 из 2)?`,
    );
  });

  it('the name offered for a new one', async () => {
    const { user } = await lost();

    await user.click(screen.getByTestId('create-schema'));
    expect(nameField().value).toBe('Схема 3');
  });

  it('a new schema of the name of Y: no warning, and not at the path of Y', async () => {
    const { world, user } = await lost();

    await user.click(screen.getByTestId('create-schema'));
    await user.clear(nameField());
    await user.type(nameField(), nameY);
    expect(document.body.textContent).not.toContain('Схема с таким названием уже есть.');
    // The control: the warning is there for a name that is in the list
    await user.clear(nameField());
    await user.type(nameField(), nameZ);
    expect(document.body.textContent).toContain('Схема с таким названием уже есть.');
    await user.clear(nameField());
    await user.type(nameField(), `${nameY}{Enter}`);
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ, nameY]));
    await waitFor(() => expect(active()).toBe(nameY));
    const made = (await world.entries()).find((entry) => entry.name === nameY)!;

    expect(made.id).not.toBe(SCHEMA_Y.id);
    expect(made.file).not.toBe(SCHEMA_Y.file);
  });

  it('the export of the whole project', async () => {
    const { world, user } = await lost();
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
    const index = await world.inner.readText(world.inner.join(world.dir, 'export', 'index.md'));

    expect(index).toContain(nameZ);
    expect(index).not.toContain(nameY);
  });
});

describe('S-16 a schema that is back on the disk is in the list again', () => {
  it.each<[string, Partial<Seed>, string[]]>([
    ['under the same file', {}, [nameY, nameX, nameZ]],
    [
      'under a new name and in y-2.json',
      { name: 'Счета', file: 'schemas/y-2.json' },
      ['Счета', nameX, nameZ],
    ],
  ])('%s', async (_label, more, list) => {
    const { world, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await take(world, SCHEMA_Y);
    await autosaved(world);
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    const back = { ...SCHEMA_Y, ...more };
    const sheet = schemaOf(back.id, back.name) as unknown as { layout: { nodes: object } };

    sheet.layout.nodes = { ...sheet.layout.nodes, n_1: { x: 777, y: 0 } };
    await world.put(back.file, toJsonText(sheet));
    await world.edit((all) => [{ id: back.id, name: back.name, file: back.file }, ...all]);
    await autosaved(world);
    await waitFor(() => expect(listed()).toEqual(list));
    quiet();
    await select(user, back.name);
    // What is on the sheet is what was put back, and an edit of it goes to the file it is in now
    move();
    await waitFor(async () => expect(await xOfFirstNode(world, back.file)).not.toBe(777));
    expect(Object.fromEntries(await world.places())[SCHEMA_Y.id]).toBe(back.file);
    expect(active()).toBe(back.name);
    expect(alerts()).toEqual([]);
  });
});

describe('S-17 a schema that is on the disk, or cannot be judged, stays in the list', () => {
  const ROWS: [string, (room: Room) => Promise<unknown>, boolean][] = [
    ['only y.json was erased', ({ world }) => world.remove(SCHEMA_Y.file), true],
    ['only the entry was removed', ({ world }) => dropEntries(world, SCHEMA_Y), true],
    [
      'the entry was removed, y.json is damaged',
      async ({ world }) => {
        await dropEntries(world, SCHEMA_Y);
        await world.put(SCHEMA_Y.file, 'not json');
      },
      true,
    ],
    [
      'the entry was removed, y.json cannot be read',
      async ({ world, tap }) => {
        await dropEntries(world, SCHEMA_Y);
        tap.break('readBytes', SCHEMA_Y.file);
      },
      true,
    ],
    ['project.json is damaged', ({ world }) => world.put(MANIFEST, '<<<<<<< HEAD'), false],
    ['project.json was erased', ({ world }) => world.remove(MANIFEST), true],
  ];

  it.each(ROWS)('%s', async (_label, does, shouldPass) => {
    const room = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await does(room);
    await rename(room.user, nameZ, 'Новая');

    if (shouldPass) {
      await waitFor(() => expect(listed()).toHaveLength(3));
      await waitFor(() => expect(listed()).toContain('Новая'));
      expect([...listed()].sort()).toEqual([nameX, nameY, 'Новая'].sort());
      expect((await idsOnDisk(room.world)).sort()).toEqual(
        [SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id].sort(),
      );
      quiet();
    } else {
      await waitFor(() => expect(alerts().join()).toContain('Не удалось переименовать схему.'));
      expect(alerts().join()).toContain('project.json не читается');
      expect(alerts().join()).not.toContain(REMOVED.ru);
      await room.user.keyboard('{Escape}');
      await waitFor(() => expect(listed()).toEqual([nameX, nameY, nameZ]));
    }
  });
});

describe('S-18 a row with an open field or question does not go from under the hands', () => {
  /** The write of X waits while the row of Y is taken into use; Y is taken out meanwhile. */
  async function held(open: (user: Room['user']) => Promise<unknown>) {
    const room = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });
    const { world, tap, user } = room;
    const gate = deferred();
    const reached = vi.fn();

    await take(world, SCHEMA_Y);

    tap.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, async () => {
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

    await waitFor(() => expect(saveStatusState()).toBe('saved'));

    return { ...room, before: await world.snap() };
  }

  const field = (user: Room['user']) => editName(user, nameY, 'Счета');
  const inField = () => {
    expect(nameField().value).toBe('Счета');
    expect(document.activeElement).toBe(nameField());
    // Its place: after X, before Z
    const list = screen.getByTestId('schema-list');
    const order = [
      ...list.querySelectorAll('[data-testid="schema-item"], [data-testid="schema-name-editor"]'),
    ];

    expect(order.map((element) => (element as HTMLElement).dataset['schemaId'] ?? 'field')).toEqual(
      [SCHEMA_X.id, 'field', SCHEMA_Z.id],
    );
  };

  it('the field, Enter: the reason, the field stays with what was typed', async () => {
    const { world, user, before } = await held(field);

    inField();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0]).toBe(`Не удалось переименовать схему. ${REMOVED.ru}`);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    inField();
    expect(await world.snap()).toEqual(before);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
  });

  it('the field, Escape: the row goes, nothing is written, the focus is on the next row', async () => {
    const { world, user, before } = await held(field);

    inField();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    expect(screen.queryByTestId('schema-name-editor')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener(nameZ)));
    expect(await world.snap()).toEqual(before);
    quiet();
  });

  it('the question, «Отмена»: the row goes', async () => {
    const { user } = await held((otherUser) => askDelete(otherUser, nameY));
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain(`Удалить схему «${nameY}» (2 из 3)?`);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // The row is under the question: the application behind a modal window is hidden from roles
    expect(document.querySelector(`[data-schema-id="${SCHEMA_Y.id}"]`)).not.toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    await waitFor(() => expect(document.activeElement).toBe(opener(nameZ)));
    quiet();
  });

  it('the question, «Удалить»: the row goes, no error, the other files are whole', async () => {
    const { world, user, before } = await held((otherUser) => askDelete(otherUser, nameY));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    await waitFor(() => expect(document.activeElement).toBe(opener(nameZ)));
    quiet();
    const after = await world.snap();

    for (const file of [
      SCHEMA_X.file,
      SCHEMA_Z.file,
      'schemas/x.contracts.json',
      'schemas/z.contracts.json',
    ]) {
      expect(after[file], file).toBe(before[file]);
    }

    expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Z.id]);
  });

  it('the question about Y whose path another schema took: «Удалить» does not touch that schema', async () => {
    const { world, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await occupy(world, SCHEMA_Y);
    const theirs = await world.get(SCHEMA_Y.file);
    const dialog = await askDelete(user, nameY);

    await user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ, SCHEMA_Q.name]));
    quiet();
    expect(await world.get(SCHEMA_Y.file)).toBe(theirs);
    expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_Q.id]);
  });
});

function expectQuestionOfY(dialog: HTMLElement) {
  expect(within(dialog).getByRole('heading').textContent).toBe('Удалить схему');
  expect(dialog.textContent).toContain(
    `Удалить схему «${nameY}» (2 из 3)? Это действие нельзя отменить.`,
  );
  expect(
    within(dialog)
      .getAllByRole('button')
      .map((element) => element.textContent),
  ).toEqual(['Отмена', 'Удалить']);
  expect(dialog.contains(document.activeElement)).toBe(true);
}

describe('the question of a deletion moved out of the list looks and works as before', () => {
  it('its words, its buttons, the focus, Escape, and a held Enter', async () => {
    const { world, user } = await enter({ seeds: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z], autosave: false });
    const dialog = await askDelete(user, nameY);

    expectQuestionOfY(dialog);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(listed()).toEqual([nameX, nameY, nameZ]);
    expect(await idsOnDisk(world)).toEqual([SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id]);
    // The focus is where the question took it from
    const trash = within(item(nameY)).getByRole('button', { name: 'Удалить схему' });

    await waitFor(() => expect(document.activeElement).toBe(trash));
    await drop(user, nameY);
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    await waitFor(() => expect(document.activeElement).toBe(opener(nameZ)));
    expect(active()).toBe(nameX);
  });
});

it('a schema whose id has a quote in it leaves the list as any other, the focus goes on', async () => {
  const odd: Seed = { ...SCHEMA_Y, id: 'a"]b' };
  const { world, user } = await enter({ seeds: [SCHEMA_X, odd, SCHEMA_Z] });
  const errors: string[] = [];
  const raised = (event: ErrorEvent) => {
    event.preventDefault();
    errors.push(event.message);
  };

  const thrown = (cause: unknown) => {
    errors.push(String(cause));
  };

  window.addEventListener('error', raised);
  process.on('uncaughtException', thrown);

  try {
    await take(world, odd);
    opener(nameY).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(listed()).toEqual([nameX, nameZ]));
    await waitFor(() => expect(document.activeElement).toBe(opener(nameZ)));
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener('error', raised);
    process.off('uncaughtException', thrown);
  }
});
