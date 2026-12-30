import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { createEdge, http, mount, newStore, createNode, rowButton } from './test-support';

/** Render counters of the heavy parts of the form: they show how much of the form a keystroke renders again. */
const renders = vi.hoisted(() => ({
  select: 0,
  switch: 0,
  input: 0,
  iconButton: 0,
  nameInputs: new Map<string, number>(),
}));
const built = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock('@/ui/components/select', async (original) => {
  const real = await original<typeof import('@/ui/components/select')>();
  const Real = real.Select;

  return {
    ...real,
    Select: (props: Parameters<typeof Real>[0]) => {
      renders.select += 1;

      return <Real {...props} />;
    },
  };
});
vi.mock('@/ui/components/switch', async (original) => {
  const real = await original<typeof import('@/ui/components/switch')>();
  const Real = real.Switch;

  return {
    ...real,
    Switch: (props: Parameters<typeof Real>[0]) => {
      renders.switch += 1;

      return <Real {...props} />;
    },
  };
});
vi.mock('@/ui/components/input', async (original) => {
  const real = await original<typeof import('@/ui/components/input')>();
  const Real = real.Input;

  return {
    ...real,
    Input: (props: Parameters<typeof Real>[0]) => {
      renders.input += 1;
      const id = (props as Record<string, unknown>)['data-field-name'];

      if (typeof id === 'string') {
        renders.nameInputs.set(id, (renders.nameInputs.get(id) ?? 0) + 1);
      }

      return <Real {...props} />;
    },
  };
});
vi.mock('@/ui/components/icon-button', async (original) => {
  const real = await original<typeof import('@/ui/components/icon-button')>();
  const Real = real.IconButton;

  return {
    ...real,
    IconButton: (props: Parameters<typeof Real>[0]) => {
      renders.iconButton += 1;

      return <Real {...props} />;
    },
  };
});
vi.mock('./rows', async (original) => {
  const real = await original<typeof import('./rows')>();

  built.list.mockImplementation(real.buildListModel);

  return { ...real, buildListModel: built.list };
});

afterEach(cleanup);
beforeEach(() => {
  built.list.mockClear();
});

const selection: ContractSelection = { kind: 'edge', edgeId: 'e1' };
const ROWS = 30;

function fieldsOf(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p_${i}`,
    name: `field${i}`,
    type: 'string',
    description: `about ${i}`,
  }));
}

function bigContract(id: string, count: number): Contract {
  return http(id, { title: id, body: fieldsOf(count), example: '{"a":1}' });
}

function list(store: EditorStore): Record<string, unknown>[] {
  return (store.getState().contracts as { doc: ContractsFile }).doc.edges[
    'e1'
  ] as unknown as Record<string, unknown>[];
}

/** A connection with a large contract (ROWS fields) and a few more, its detail open for editing. */
async function openBig(extra = 3) {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: [
        bigContract('c_big', ROWS),
        ...Array.from({ length: extra }, (_, i) => http(`c_${i}`, { title: `small ${i}` })),
      ],
    },
  );

  mount(store, selection);
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return { user, store };
}

function resetCounts() {
  renders.select = 0;
  renders.switch = 0;
  renders.input = 0;
  renders.iconButton = 0;
  renders.nameInputs.clear();
}

function nameInput(i: number) {
  return screen
    .getByRole('region', { name: 'Request body' })
    .querySelectorAll<HTMLInputElement>('[data-field-name]')[i]!;
}

describe('набор в большом контракте не перерисовывает форму (NFR-06)', () => {
  it('нажатие в имени одной строки блока перерисовывает только её поле', async () => {
    const { store } = await openBig();

    expect(nameInput(0)).toBeTruthy();
    resetCounts();

    fireEvent.change(nameInput(7), { target: { value: 'renamed' } });

    expect(list(store)[0]).toMatchObject({
      body: expect.arrayContaining([
        { id: 'p_7', name: 'renamed', type: 'string', description: 'about 7' },
      ]),
    });
    expect([...renders.nameInputs.entries()]).toEqual([['p_7', 1]]);
    // no other cell of the 30 rows, no "Method" and no header field is rendered again
    expect(renders.input).toBe(1);
    expect(renders.select).toBe(0);
    expect(renders.switch).toBe(0);
    // three buttons of the own row (the label of "Delete" carries the field name) and the two header buttons "Previous
    // / Next"
    expect(renders.iconButton).toBe(3 + 2);
  });

  it('нажатие в описании контракта: от формы перерисовывается только само поле', async () => {
    const { store } = await openBig();

    resetCounts();

    fireEvent.change(screen.getByLabelText('Behavior'), { target: { value: 'does things' } });

    expect(list(store)[0]).toMatchObject({ description: 'does things' });
    expect(renders.input).toBe(0);
    expect(renders.select).toBe(0);
    expect(renders.switch).toBe(0);
    expect(renders.iconButton).toBe(2);
  });

  it('переключатель «Обязательное» в одной строке перерисовывает только его; значение уходит в эту строку', async () => {
    const { user, store } = await openBig();
    const table = screen.getByRole('region', { name: 'Request body' });
    const toggle = within(table).getAllByRole('switch', { name: 'Req.' })[4]!;

    resetCounts();

    await user.click(toggle);

    const body = list(store)[0]!['body'] as { id: string; required?: boolean }[];

    expect(body.filter((field) => field.required === true).map((field) => field.id)).toEqual([
      'p_4',
    ]);
    expect(renders.switch).toBe(1);
    expect(renders.select).toBe(0);
    expect(renders.input).toBe(0);
  });

  it('добавление поля: имена прежних строк не перерисовываются, у имени новой строки фокус', async () => {
    const { user, store } = await openBig();

    resetCounts();
    await user.click(screen.getByRole('button', { name: 'Add field: Request body' }));

    const body = list(store)[0]!['body'] as { id: string }[];

    expect(body).toHaveLength(ROWS + 1);
    const created = body[ROWS]!.id;

    expect([...renders.nameInputs.keys()]).toEqual([created]);
    expect(document.activeElement).toBe(nameInput(ROWS));
    expect(document.activeElement?.getAttribute('data-field-name')).toBe(created);
  });

  it('новая строка отдаёт набор в свой контракт, а перемещение меняет порядок в модели', async () => {
    const { user, store } = await openBig();
    const table = screen.getByRole('region', { name: 'Request body' });

    await user.click(within(table).getAllByRole('button', { name: 'Move down' })[0]!);
    const ids = (list(store)[0]!['body'] as { id: string }[]).map((field) => field.id);

    expect(ids.slice(0, 2)).toEqual(['p_1', 'p_0']);
    // after the move the first row is the former second: its typing goes to it, not to the neighbour by index
    fireEvent.change(nameInput(0), { target: { value: 'moved' } });
    const body = list(store)[0]!['body'] as { id: string; name: string }[];

    expect(body.map((field) => [field.id, field.name]).slice(0, 2)).toEqual([
      ['p_1', 'moved'],
      ['p_0', 'field0'],
    ]);
  });
});

describe('ввод идёт в том же проходе, что и правка', () => {
  it('набор в середину текста поля не уводит курсор в конец ни в поле формы, ни в ячейке блока', async () => {
    const { user } = await openBig();
    const behavior = screen.getByLabelText<HTMLTextAreaElement>('Behavior');

    await user.type(behavior, 'ad');
    await user.keyboard('{ArrowLeft}bc');
    expect(behavior.value).toBe('abcd');
    expect(behavior.selectionStart).toBe(3);

    const cell = nameInput(2);

    await user.clear(cell);
    await user.type(cell, 'ad');
    await user.keyboard('{ArrowLeft}bc');
    expect(nameInput(2).value).toBe('abcd');
    expect(nameInput(2).selectionStart).toBe(3);
  });
});

describe('деталь не строит список (NFR-06)', () => {
  it('buildListModel не зовётся ни на открытие детали, ни на нажатия; список после возврата строится', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [bigContract('c_big', 5), http('c_2', { title: 'second' })] },
    );

    mount(store, selection);
    const rows = await screen.findAllByTestId('contract-row');

    expect(built.list).toHaveBeenCalled();
    await user.click(rowButton(rows[0]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    built.list.mockClear();

    fireEvent.change(nameInput(1), { target: { value: 'x' } });
    fireEvent.change(nameInput(1), { target: { value: 'xy' } });
    expect((list(store)[0]!['body'] as { name: string }[])[1]!.name).toBe('xy');
    // the header of the detail still knows the position and the neighbours
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(built.list).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Next contract' }));
    expect(await screen.findByText('2 of 2')).toBeTruthy();
    expect(built.list).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Back to list/ }));
    expect(await screen.findAllByTestId('contract-row')).toHaveLength(2);
    expect(built.list).toHaveBeenCalled();
  });
});
