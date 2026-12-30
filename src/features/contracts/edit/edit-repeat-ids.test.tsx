import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  http,
  mount,
  newStore,
  rowButton,
  webApi,
} from '@/features/contracts/test-support';

afterEach(cleanup);

function contracts(store: EditorStore, edgeId = 'e1'): RawRecord[] {
  return ((store.getState().contracts as { doc: ContractsFile }).doc.edges[edgeId] ??
    []) as unknown as RawRecord[];
}

function createField(id: string, name: string): RawRecord {
  return { id, name, type: 'string' };
}

function webStore(extra: RawRecord) {
  const [nodes, edges] = webApi();

  return newStore([...nodes], [...edges], { e1: [http('c1', extra)] });
}

function queueStore(e1: RawRecord[], e2: RawRecord[]) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: e1 as unknown as Contract[], e2: e2 as unknown as Contract[] },
  );
}

function message(id: string, extra: RawRecord = {}): RawRecord {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

async function open(store: EditorStore, edgeId = 'e1', { isEditing = true } = {}) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));

  if (isEditing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }

  return user;
}

function cards() {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-parts="responses"] > [role="group"]'),
  );
}

function tableRows(block: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-block="${block}"] tbody tr`));
}

function input(row: HTMLElement, label: string) {
  return within(row).getByRole('textbox', { name: label }) as HTMLInputElement;
}

function names(block: string) {
  return tableRows(block).map((row) => input(row, 'Field').value);
}

function trash(row: HTMLElement) {
  return within(row).getByRole('button', { name: /^Delete/ });
}

describe('повтор id части: действие попадает в свою строку (SSD-802)', () => {
  const responses = () => ({
    responses: [
      { id: 'p', status: 200, description: 'ok' },
      { id: 'p', status: 500, description: 'boom' },
    ],
  });

  it('карточки показывают каждая своё, правка и удаление второй не трогают первую', async () => {
    const store = webStore(responses());
    const user = await open(store);

    expect(cards().map((card) => input(card, 'Description').value)).toEqual(['ok', 'boom']);
    await user.type(input(cards()[1]!, 'Description'), '!');
    expect(contracts(store)[0]!['responses']).toEqual([
      { id: 'p', status: 200, description: 'ok' },
      { id: 'p', status: 500, description: 'boom!' },
    ]);
    await user.click(within(cards()[1]!).getByRole('button', { name: /^Delete response/ }));
    expect(contracts(store)[0]!['responses']).toEqual([
      { id: 'p', status: 200, description: 'ok' },
    ]);
  });

  it('строки таблицы: набор и «Выше» на второй строке с тем же id', async () => {
    const store = webStore({ body: [createField('p', 'a'), createField('p', 'b')] });
    const user = await open(store);

    await user.type(input(tableRows('body')[1]!, 'Field'), '2');
    expect(contracts(store)[0]!['body']).toEqual([createField('p', 'a'), createField('p', 'b2')]);
    await user.click(within(tableRows('body')[1]!).getByRole('button', { name: 'Move up' }));
    expect(contracts(store)[0]!['body']).toEqual([createField('p', 'b2'), createField('p', 'a')]);
    expect(names('body')).toEqual(['b2', 'a']);
  });

  it('карточка-повтор без блока тела: «Добавить поле» пишет в неё', async () => {
    const store = webStore(responses());
    const user = await open(store);

    await user.click(within(cards()[1]!).getByRole('button', { name: 'Add field: Response body' }));
    const list = contracts(store)[0]!['responses'] as RawRecord[];

    expect([list[0]!['body'], (list[1]!['body'] as RawRecord[] | undefined)?.length]).toEqual([
      undefined,
      1,
    ]);
  });

  it('автоповтор Enter на «Удалить» не нажимает кнопку', async () => {
    const store = webStore({
      body: [createField('p', 'a'), createField('p', 'b')],
      ...responses(),
    });

    await open(store);

    for (const button of [trash(tableRows('body')[0]!), trash(cards()[0]!)]) {
      // `false` means the default action is cancelled, so the browser does not press the button
      expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
      expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
    }
  });

  it('чтение: у строк с одним id разные ключи React', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const [nodes] = webApi();
      const store = newStore(
        [...nodes],
        [createEdge({ id: 'e1', type: 'grpc', from: 'web', to: 'api' })],
        {
          e1: [
            {
              id: 'c1',
              form: 'grpc',
              service: 'S',
              method: 'M',
              call: 'unary',
              metadata: [createField('p', 'a'), createField('p', 'b')],
              errors: [
                { id: 'p', status: 'INTERNAL' },
                { id: 'p', status: 'NOT_FOUND' },
              ],
            } as unknown as Contract,
          ],
        },
      );

      await open(store, 'e1', { isEditing: false });
      expect(screen.getByText('NOT_FOUND', { selector: 'td *' })).toBeTruthy();
      expect(errors.mock.calls.filter((call) => String(call[0]).includes('same key'))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });
});

describe('набранное без ухода с поля при «Удалить» (SSD-802, FR-2)', () => {
  const payload = (...ids: string[]) =>
    ids.map((id, i) => ({ ...createField(id, `f${i + 1}`), description: '' }));
  const descriptions = (store: EditorStore) =>
    (contracts(store)[0]!['payload'] as RawRecord[]).map((field) => field['description']);
  const shown = () => tableRows('payload').map((row) => input(row, 'Description').value);

  async function typeInSecond(ids: string[]) {
    const store = queueStore([message('m1', { payload: payload(...ids) })], []);
    const user = await open(store);
    const typed = input(tableRows('payload')[1]!, 'Description');

    await user.type(typed, 'text');

    return { store, typed };
  }

  it.each([
    ['разные id', ['a', 'b', 'c']],
    ['один id', ['p', 'p', 'p']],
  ])(
    '%s: удаление соседа оставляет набранное у своей строки и в поле, и в данных',
    async (_name, ids) => {
      const { store } = await typeInSecond(ids);

      // A press without pointer and focus, as assistive technology does it
      act(() => trash(tableRows('payload')[0]!).click());
      expect(descriptions(store)).toEqual(['text', '']);
      expect(shown()).toEqual(['text', '']);
      act(() => (document.activeElement as HTMLElement).blur());
      expect(descriptions(store)).toEqual(['text', '']);
    },
  );

  it.each([
    ['разные id', ['a', 'b', 'c']],
    ['один id', ['p', 'p', 'p']],
  ])('%s: удаление своей строки проходит без отказа и без следа', async (_name, ids) => {
    const { store } = await typeInSecond(ids);

    act(() => trash(tableRows('payload')[1]!).click());
    expect(screen.queryByText(/could not be applied/)).toBeNull();
    expect(shown()).toEqual(['', '']);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(descriptions(store)).toEqual(['', '']);
  });
});

describe('повтор id контракта: группа считается от открытой записи (SSD-802, FR-10)', () => {
  it('у первой записи нет чужой группы, есть предупреждение о другом описании', async () => {
    const store = queueStore(
      [message('m2', { description: 'B' })],
      [message('m1', { description: 'A' }), message('m1', { description: 'B' })],
    );

    await open(store, 'e2');
    expect(screen.queryByText(/used on 2 connections/)).toBeNull();
    expect(screen.getAllByText(/but a different description/).length).toBeGreaterThan(0);
  });
});

describe('repeated contract id: the "repeated message" note of the form is by place (SSD-820)', () => {
  const rows = () => [
    message('x', { name: 'F1' }),
    message('x', { name: 'F2' }),
    message('y', { name: 'F2' }),
  ];
  const note = () => screen.queryAllByText('Message repeats').length;

  it.each([
    [0, 0],
    [2, 1],
  ])('record at place %i shows %i note', async (place, count) => {
    const user = userEvent.setup();

    mount(queueStore(rows(), []), { kind: 'edge', edgeId: 'e1' });
    const list = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(list[place]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByRole('button', { name: 'Done' });
    expect(note()).toBe(count);
  });
});
