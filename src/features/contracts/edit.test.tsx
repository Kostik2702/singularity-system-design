import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { ContractsScreen } from './contracts-screen';
import {
  createEdge,
  focusRow,
  frame,
  http,
  mount,
  newStore,
  createNode,
  rowButton,
} from './test-support';

afterEach(cleanup);

const edgeSelection: ContractSelection = { kind: 'edge', edgeId: 'e1' };

function docOf(store: EditorStore): ContractsFile {
  return (store.getState().contracts as { doc: ContractsFile }).doc;
}

function list(store: EditorStore, edgeId = 'e1'): Record<string, unknown>[] {
  return (docOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
}

function status() {
  return within(screen.getByRole('status'));
}

function field(name: string, id: string): Record<string, unknown> {
  return {
    id,
    name,
    type: 'string',
  };
}

function message(id: string, name: string, extra: Record<string, unknown> = {}): Contract {
  return { id, form: 'async', name, channel: 'orders', direction: 'forward', ...extra } as Contract;
}

function queueStore(e1: Contract[], e2: Contract[]) {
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
    { e1, e2 },
  );
}

async function openDetail(
  user: ReturnType<typeof userEvent.setup>,
  index = 0,
  { isEditing = true } = {},
) {
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[index]!));

  if (isEditing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }
}

describe('создание контракта: шесть форм (критерий 1, ux.md §1.4)', () => {
  const CASES = [
    ['http', 'client', 'service', 'Path'],
    ['grpc', 'client', 'service', 'Service'],
    ['websocket', 'client', 'service', 'First message'],
    ['async', 'service', 'service', 'Message name'],
    ['data', 'service', 'database', 'Data object'],
    ['generic', 'service', 'service', 'Operation name'],
  ] as const;

  for (const [form, from, to, first] of CASES) {
    it(`${form}: «Добавить контракт» создаёт контракт формы с умолчаниями, фокус - «${first}»`, async () => {
      const user = userEvent.setup();
      const store = newStore(
        [createNode('a', from, 'A'), createNode('b', to, 'B')],
        [createEdge({ id: 'e1', type: form, from: 'a', to: 'b' })],
        {
          e1: [],
        },
      );

      mount(store, edgeSelection);
      await user.click(await screen.findByRole('button', { name: 'Add contract' }));
      expect(list(store)).toHaveLength(1);
      expect(list(store)[0]).toMatchObject({ form, id: expect.stringMatching(/^c_/) });
      expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(first)));
    });
  }

  it('HTTP: метод GET, путь пуст - заметка «не заполнен» (FR-35)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [],
      },
    );

    mount(store, edgeSelection);
    await user.click(await screen.findByRole('button', { name: 'Add contract' }));
    expect(list(store)[0]).toMatchObject({ method: 'GET', path: '' });
    expect(screen.getByText(/Contract not filled in: path/)).toBeTruthy();
  });
});

describe('ввод в поле (критерий 2)', () => {
  const webStore = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [http('c1', { path: '' })],
      },
    );

  it('набор текста - одна команда на нажатие, весь набор - один шаг истории', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(screen.getByLabelText('Path'), 'abc');
    expect(list(store)[0]!['path']).toBe('abc');
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(list(store)[0]!['path']).toBe('');
    expect(store.getState().canUndo).toBe(false);
  });

  it('пример сохраняется как введён: пробелы и пустые строки', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    fireEvent.change(screen.getByLabelText('Request body example'), {
      target: { value: '  a\n\n b  ' },
    });
    expect(list(store)[0]!['example']).toBe('  a\n\n b  ');
    expect(screen.getByText(/Example is not JSON/)).toBeTruthy();
  });

  it('пустое необязательное поле удаляет ключ; обязательное остаётся пустой строкой', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { contentType: 'text/plain', title: 'T' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.clear(screen.getByLabelText('Content type'));
    expect(Object.hasOwn(list(store)[0]!, 'contentType')).toBe(false);
    await user.clear(screen.getByLabelText('Path'));
    expect(list(store)[0]!['path']).toBe('');
  });

  it('пустой «Тип содержимого» показывает образец, и только он; образец не значение (FR-44)', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    const input = screen.getByLabelText('Content type');

    expect(input.getAttribute('placeholder')).toBe('application/json');
    const sampled = [...document.querySelectorAll('[placeholder]')];

    expect(sampled).toEqual([input]);
    await user.click(input);
    await user.tab();
    expect(Object.hasOwn(list(store)[0]!, 'contentType')).toBe(false);
    expect(store.getState().canUndo).toBe(false);
  });

  it('блок полей: добавить, переименовать, переключить «Обяз.», удалить; предупреждение о повторе имени', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add field: Path parameters' }));
    await user.click(screen.getByRole('button', { name: 'Add field: Path parameters' }));
    const names = screen.getAllByLabelText('Field');

    await user.type(names[0]!, 'id');
    await user.type(names[1]!, 'id');
    expect(screen.getAllByText(/Name repeats: id/)).toHaveLength(2);
    await user.click(screen.getAllByRole('switch', { name: 'Req.' })[0]!);
    expect((list(store)[0]!['pathParams'] as { required?: boolean }[])[0]!.required).toBe(true);
    await user.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(list(store)[0]!['pathParams']).toHaveLength(1);
  });

  it('ответы HTTP: код только цифрами, карточка добавляется и удаляется', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add response' }));
    const code = screen.getByLabelText('Code');

    await user.type(code, '4x04');
    expect((list(store)[0]!['responses'] as { status?: number }[])[0]!.status).toBe(404);
    await user.click(screen.getByRole('button', { name: /^Delete response/ }));
    expect(list(store)[0]!['responses']).toHaveLength(0);
  });
});

describe('удаление (критерий 3)', () => {
  const two = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })],
      },
    );

  it('кнопка удаляет без диалога; объявление «Контракт удалён» с «Отменить» возвращает', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2']);
    expect(status().getByText('Contract deleted')).toBeTruthy();
    await user.click(status().getByRole('button', { name: 'Undo' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1', 'c2']);
  });

  it('Delete и Backspace на строке удаляют', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}');
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2']);
    rowButton(screen.getByTestId('contract-row')).focus();
    await user.keyboard('{Backspace}');
    expect(list(store)).toHaveLength(0);
  });

  it('удаление открытого контракта: список, одно объявление с «Отменить»', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    await user.click(screen.getByRole('button', { name: 'Delete contract' }));
    await waitFor(() => expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list'));
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    expect(status().getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('в цепочке: ни кнопок, ни Delete (критерий 6, FR-79)', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated')], [message('m2', 'OrderCreated')]);

    mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });
    const row = await screen.findByTestId('contract-row');

    for (const name of ['Add contract', 'Add message', 'Duplicate', 'Delete contract', 'Edit']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }

    await focusRow(row);
    await user.keyboard('{Delete}{Backspace}');
    expect(list(store, 'e1')).toHaveLength(1);
    await user.click(rowButton(row));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete contract' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });
});

describe('дублирование (критерий 4)', () => {
  const SUFFIX = { en: '(copy)', ru: '(копия)', uk: '(копія)' } as const;

  for (const language of ['en', 'ru', 'uk'] as const) {
    it(`${language}: копия после исходного с суффиксом «${SUFFIX[language]}»`, async () => {
      const user = userEvent.setup();
      const store = newStore(
        [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
        [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
        { e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })] },
      );

      mount(store, edgeSelection, { language });
      const rows = await screen.findAllByTestId('contract-row');

      await user.click(within(rows[0]!).getAllByRole('button')[3]!);
      expect(list(store).map((contract) => contract['title'])).toEqual([
        'One',
        `One ${SUFFIX[language]}`,
        'Two',
      ]);
      expect(list(store)[1]!['id']).not.toBe('c1');
    });
  }

  it('сообщение очереди: к имени добавляется «Copy», это другое сообщение', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['name'])).toEqual([
      'OrderCreated',
      'OrderCreatedCopy',
    ]);
  });
});

describe('сообщения очереди (критерий 5, Н-2 B, S-12)', () => {
  const same = { title: 'Created', payload: [field('orderId', 'p1')] };
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;

  it('имя пишется при уходе с поля одной командой; Enter - как Tab, редактор остаётся', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated', same)], []);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    await user.keyboard('{Enter}');
    expect(list(store)[0]!['name']).toBe('OrderCreatedX');
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
    await user.type(nameField(), 'Y');
    await user.tab();
    expect(list(store)[0]!['name']).toBe('OrderCreatedXY');
    // two commits in a row inside the merge window are two steps of history: confirmations do not merge
    act(() => store.getState().undo());
    expect(list(store)[0]!['name']).toBe('OrderCreatedX');
    act(() => store.getState().undo());
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('группа из двух копий: вопрос «Переименовать на 2 связях?», Enter переименовывает обе, один шаг', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getAllByText('Changes on all 2 connections')).toHaveLength(2);
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    await user.type(nameField(), 'X');
    await user.tab();
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' }));
    await user.keyboard('{Enter}');
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatedX');
    act(() => store.getState().undo());
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('Esc на вопросе - «Вернуть»: прежнее значение выделено, фокус в поле', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.tab();
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/Rename the message on/)).toBeNull();
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(nameField());
    expect(nameField().value).toBe('OrderCreated');
    expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, 12]);
  });

  it('уход при открытом вопросе = «Вернуть», переход выполняется', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('проверка перед переходом: набранное имя пишется при клике «К списку»', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated', same)], []);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'Z');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(list(store)[0]!['name']).toBe('OrderCreatedZ');
  });

  it('S-12.6: пустое сообщение присоединяется, описание подставлено, объявление', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', '', { channel: 'orders' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('orderId', 'p1')]);
    expect(status().getByText('Queue message found, description filled in')).toBeTruthy();
    expect(screen.getAllByText('Queue message found, description filled in')).toHaveLength(2);
  });

  it('S-12.7: своё описание - предупреждение, ничего не перезаписано, у обоих полей', async () => {
    const user = userEvent.setup();
    const own = { payload: [field('id', 'p9')] };
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderPlaced', own)],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('id', 'p9')]);
    expect(screen.getAllByText(/already has a message with this channel and name/)).toHaveLength(2);
  });

  it('SSD-532: совпавшее сообщение сливается сразу; объявление с N других связей и «Отменить»', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreatd', same)],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(
      status().getByText(/The message matched the message on 1 connection and is now shared/),
    ).toBeTruthy();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    await user.click(status().getByRole('button', { name: 'Undo' }));
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatd');
  });

  it('роль «публикует / читает» меняет только направление этой связи (FR-68)', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('radio', { name: 'reads' }));
    expect(list(store, 'e1')[0]!['direction']).toBe('backward');
    expect(list(store, 'e2')[0]!['direction']).toBe('forward');
  });

  it('«Добавить сообщение»: выбор существующего без имён участников (S-12.9) и новое', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'StockReserved', { channel: 'stock', ...same })], []);

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await user.click(await screen.findByRole('button', { name: 'Add message' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('StockReserved')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Order Service|Billing/);
    await user.click(within(dialog).getByRole('radio', { name: /StockReserved/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(list(store, 'e2')).toHaveLength(1);
    expect(list(store, 'e2')[0]).toMatchObject({ name: 'StockReserved', direction: 'forward' });
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('orderId', 'p1')]);
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
  });

  it('«Добавить сообщение» -> «Новое сообщение»: пустое, фокус в «Имя сообщения»', async () => {
    const user = userEvent.setup();
    const store = queueStore([], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await user.click(await screen.findByRole('button', { name: 'Add message' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add' }),
    );
    expect(list(store)[0]).toMatchObject({ form: 'async', name: '', direction: 'forward' });
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });
});

describe('порядок и фильтр (FR-128, FR-129)', () => {
  const three = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { title: 'Alpha' }),
          http('c2', { title: 'Beta' }),
          http('c3', { title: 'Gamma' }),
        ],
      },
    );

  it('«Ниже» двигает контракт, это шаг истории', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2', 'c1', 'c3']);
    act(() => store.getState().undo());
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1', 'c2', 'c3']);
  });

  it('фильтр скрывает строки без текста и не создаёт шага истории', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await user.type(await screen.findByLabelText('Filter'), 'bet');
    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
    await user.clear(screen.getByLabelText('Filter'));
    expect(screen.getAllByTestId('contract-row')).toHaveLength(3);
    await user.type(screen.getByLabelText('Filter'), 'zzz');
    expect(screen.queryAllByTestId('contract-row')).toHaveLength(0);
    expect(screen.getByText('Nothing found')).toBeTruthy();
  });
});

describe('другие формы: правка частей', () => {
  it('gRPC: ошибка добавляется со статусом; WebSocket: ответ с обратным направлением', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [
        createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' }),
        createEdge({ id: 'e2', type: 'websocket', from: 'a', to: 'b' }),
      ],
      {
        e1: [{ id: 'g1', form: 'grpc', service: 'S', method: 'M', call: 'unary' } as Contract],
        e2: [
          {
            id: 'w1',
            form: 'websocket',
            message: { name: 'hello', direction: 'forward' },
          } as Contract,
        ],
      },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add error' }));
    expect((list(store)[0]!['errors'] as { status: string }[])[0]!.status).toBe('UNKNOWN');
    cleanup();
    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add reply' }));
    expect(list(store, 'e2')[0]!['replies']).toMatchObject([{ name: '', direction: 'backward' }]);
  });

  it('незнакомая форма: «Изменить» нет (FR-95)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [{ id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract] },
    );

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('FR-61: повтор сообщения на связи', () => {
  it('два сообщения с тем же именем, каналом и направлением - предупреждение', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'A'), message('m2', 'A')], []);

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getByText('Message repeats')).toBeTruthy();
  });
});

describe('SSD-475 D1, FR-126: «Дублировать» открывает деталь копии в режиме правки', () => {
  const two = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { path: '/one', title: 'One' }),
          http('c2', { path: '/two', title: 'Two' }),
        ],
      },
    );
  const detail = () => screen.getByTestId('contract-detail');

  it('из строки списка: копия после исходного, деталь копии в режиме правки, фокус в первом обязательном поле', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['title'])).toEqual(['One', 'One (copy)', 'Two']);
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
    expect(detail().dataset['editing']).toBe('true');
    expect(detail().textContent).toContain('One (copy)');
    // a copy is opened for editing, so the first field takes the focus
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Path')));
  });

  it('из детали, открытой для чтения: копия открывается в режиме правки', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(detail().dataset['editing']).toBe('false');
    await user.click(await screen.findByRole('button', { name: 'Duplicate' }));
    expect(list(store)[1]!['title']).toBe('One (copy)');
    expect(detail().textContent).toContain('One (copy)');
    expect(detail().dataset['editing']).toBe('true');
  });

  it('из детали в правке: копия в режиме правки (контроль)', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(detail().textContent).toContain('One (copy)');
    expect(detail().dataset['editing']).toBe('true');
  });

  it('незнакомая форма: копия открывается для чтения (правки у неё нет, FR-95)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [{ id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract] },
    );

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store)).toHaveLength(2);
    expect(detail().dataset['editing']).toBe('false');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('сообщение очереди в строке списка: копия «Copy» открыта в режиме правки', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['name'])).toEqual([
      'OrderCreated',
      'OrderCreatedCopy',
    ]);
    expect(detail().dataset['editing']).toBe('true');
    expect((screen.getByLabelText('Message name') as HTMLInputElement).value).toBe(
      'OrderCreatedCopy',
    );
  });
});

describe('SSD-649: у контракта без id в файле (null, не-объект) нет «Дублировать» и «Удалить»', () => {
  const unknownStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: records as Contract[],
      },
    );
  const names = ['Duplicate', 'Delete contract'];

  for (const bad of [null, 0, 'x', { kind: 'http', method: 'GET', path: '/noid' }]) {
    it(`${JSON.stringify(bad)} в списке и в детали: обеих кнопок нет, у соседа есть`, async () => {
      const user = userEvent.setup();

      mount(unknownStore([bad, http('c1', { title: 'One' })]), edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');

      expect(within(rows[0]!).queryByTestId('row-actions')).toBeNull();

      for (const name of names) {
        expect(within(rows[0]!).queryByRole('button', { name })).toBeNull();
        expect(within(rows[1]!).getByRole('button', { name })).toBeTruthy();
      }

      await user.click(rowButton(rows[0]!));
      await screen.findByTestId('contracts-view');
      expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete contract' })).toBeNull();
    });
  }

  it('обычный контракт: в детали обе кнопки есть (контроль)', async () => {
    const user = userEvent.setup();

    mount(unknownStore([http('c1', { title: 'One' })]), edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete contract' })).toBeTruthy();
  });

  it('объект неизвестной формы с id: кнопки остаются, дубль работает', async () => {
    const user = userEvent.setup();
    const store = unknownStore([{ id: 'x1', form: 'soap', title: 'Old' }]);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    expect(within(row).getByRole('button', { name: 'Delete contract' })).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store)).toHaveLength(2);
  });
});

describe('SSD-654: у контракта без id в файле нет и «Вверх»/«Вниз», Delete/Backspace и стрелки ничего не публикуют', () => {
  const noId = [null, 0, 'x', { kind: 'http', method: 'GET', path: '/noid' }];
  const mixed = (bad: unknown) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [bad, http('c1', { title: 'One' }), http('c2', { title: 'Two' })] as Contract[] },
    );

  for (const bad of noId) {
    it(`${JSON.stringify(bad)}: кнопок «Вверх»/«Вниз» нет, у соседа с id есть`, async () => {
      mount(mixed(bad), edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');

      for (const name of ['Move up', 'Move down']) {
        expect(within(rows[0]!).queryByRole('button', { name })).toBeNull();
        expect(within(rows[1]!).getByRole('button', { name })).toBeTruthy();
      }
    });

    it(`${JSON.stringify(bad)}: Delete, Backspace и стрелки - список не меняется, команды нет`, async () => {
      const user = userEvent.setup();
      const store = mixed(bad);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(docOf(store));

      await focusRow(rows[0]!);
      await user.keyboard('{Delete}{Backspace}{ArrowDown}');
      rowButton(screen.getAllByTestId('contract-row')[0]!).focus();
      await user.keyboard('{ArrowUp}');
      expect(JSON.stringify(docOf(store))).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }

  it('строка с id: Вниз меняет порядок, Delete удаляет (контроль)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })] },
    );

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2', 'c1']);
    rowButton(screen.getAllByTestId('contract-row')[0]!).focus();
    await user.keyboard('{Delete}');
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1']);
  });
});

describe('SSD-665: строка без id и контракт с id «#N» - разные строки (ключ, Delete, стрелки)', () => {
  const hashStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const keysOnScreen = () =>
    [...document.querySelectorAll<HTMLElement>('[data-row-key]')].map(
      (element) => element.dataset['rowKey'],
    );

  it('[null, {id:"#0"}]: data-row-key двух строк разные', async () => {
    mount(hashStore([null, http('#0', { title: 'Hash' })]), edgeSelection);
    await screen.findAllByTestId('contract-row');
    const keys = keysOnScreen();

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('[{id:"#1"}, 0, {id:"#1x"}]: ключи на экране уникальны', async () => {
    mount(hashStore([http('#1'), 0, http('#1x')]), edgeSelection);
    await screen.findAllByTestId('contract-row');
    expect(new Set(keysOnScreen()).size).toBe(3);
  });

  for (const key of ['{Delete}', '{Backspace}']) {
    it(`${key} на строке «#0» после строки null: удаляет её одной командой, Undo возвращает`, async () => {
      const user = userEvent.setup();
      const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(docOf(store));

      await focusRow(rows[1]!);
      await user.keyboard(key);
      expect(list(store).map((contract) => (contract as { id?: unknown } | null)?.id)).toEqual([
        undefined,
        'c1',
      ]);
      expect(list(store)[0]).toBeNull();
      expect(store.getState().canUndo).toBe(true);
      act(() => store.getState().undo());
      expect(JSON.stringify(docOf(store))).toBe(before);
      expect(store.getState().canUndo).toBe(false);
    });
  }

  it('Delete на строке null рядом с контрактом «#0»: ничего (защита removeRow - строка без id не публикует команду)', async () => {
    const user = userEvent.setup();
    const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(docOf(store));

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}{Backspace}');
    expect(JSON.stringify(docOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByTestId('contract-row')).toHaveLength(3);
  });

  it('после удаления «#0» фокус переходит на соседнюю строку (восстановление по ключу находит одну)', async () => {
    const user = userEvent.setup();
    const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[1]!);
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[1]!)),
    );
  });

  it('«Вверх»/«Вниз» на строках с id «#N» работают в пределах строк с id', async () => {
    const user = userEvent.setup();
    const store = hashStore([http('#0', { title: 'Zero' }), http('#1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['#1', '#0']);
    await user.click(
      within(screen.getAllByTestId('contract-row')[1]!).getByRole('button', { name: 'Move up' }),
    );
    expect(list(store).map((contract) => contract['id'])).toEqual(['#0', '#1']);
  });

  it('деталь строки «#0» после строки null открывает именно её', async () => {
    const user = userEvent.setup();

    mount(hashStore([null, http('#0', { title: 'Hash' })]), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    expect((await screen.findByTestId('contract-detail')).textContent).toContain('Hash');
  });
});

describe('SSD-668: два контракта связи с одним id - разные строки (ключ, деталь, стрелки, возврат)', () => {
  const dupStore = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('x', { title: 'First' }), http('x', { title: 'Second' })] as Contract[] },
    );
  const keysOnScreen = () =>
    [...document.querySelectorAll<HTMLElement>('[data-row-key]')].map(
      (element) => element.dataset['rowKey'],
    );

  it('data-row-key двух строк разные, первая «e1/x»', async () => {
    mount(dupStore(), edgeSelection);
    await screen.findAllByTestId('contract-row');
    const keys = keysOnScreen();

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('e1/x');
  });

  it('деталь второй строки показывает второй контракт, первой - первый', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    const second = (await screen.findByTestId('contract-detail')).textContent ?? '';

    expect(second).toContain('Second');
    expect(second).not.toContain('First');
    await user.keyboard('{Escape}');
    await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
    const first = (await screen.findByTestId('contract-detail')).textContent ?? '';

    expect(first).toContain('First');
    expect(first).not.toContain('Second');
  });

  it('стрелки Вниз/Вверх проходят по обеим строкам по одной', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[0]!);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(rowButton(rows[1]!));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(rowButton(rows[0]!));
  });

  it('возврат из детали второй строки ставит фокус на неё', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    await screen.findByTestId('contract-detail');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[1]!)),
    );
  });
});

describe('SSD-475 D2, FR-98: черновик «Имя»/«Канал» при исчезновении поля без blur', () => {
  const same = { title: 'Created' };
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  const channelField = () => screen.getByLabelText('Channel') as HTMLInputElement;
  const screenFor = (store: EditorStore, selection: ContractSelection) => (
    <ContractsScreen
      store={store}
      selection={selection}
      renderFrame={frame}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={vi.fn(() => Promise.resolve({ copy: null }))}
      onSelectionChange={vi.fn()}
    />
  );
  const single = () =>
    queueStore([message('m1', 'OrderCreated', same)], [message('m2', 'Other', { title: 'x' })]);
  const group = () =>
    queueStore([message('m1', 'OrderCreated', same)], [message('m2', 'OrderCreated', same)]);
  const ctrlS = () => fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true });

  it('группа 1: рамка сменила выделение, поле в фокусе - набранное уже в модели', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    expect(document.activeElement).toBe(nameField());
    view.rerender(screenFor(store, { kind: 'edge', edgeId: 'e2' }));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });

  it('группа 1: вид размонтирован, в «Канале» набрано - значение в модели', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(channelField(), '-v2');
    expect(document.activeElement).toBe(channelField());
    view.unmount();
    expect(list(store, 'e1')[0]!['channel']).toBe('orders-v2');
  });

  it('группа 1: уход после фиксации не пишет второй раз (один шаг истории)', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.tab();
    act(() => store.getState().undo());
    view.unmount();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
  });

  it('группа > 1: смена выделения - «Вернуть», массового переименования нет', async () => {
    const user = userEvent.setup();
    const store = group();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    view.rerender(screenFor(store, { kind: 'edge', edgeId: 'e2' }));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('группа > 1: размонтирование - «Вернуть»', async () => {
    const user = userEvent.setup();
    const store = group();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(channelField(), 'X');
    view.unmount();
    expect(list(store, 'e1')[0]!['channel']).toBe('orders');
    expect(list(store, 'e2')[0]!['channel']).toBe('orders');
  });

  it('закрытие окна (beforeunload), группа 1: набранное в модели; группа > 1: нет', async () => {
    const user = userEvent.setup();
    const one = single();

    mount(one, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    act(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(list(one, 'e1')[0]!['name']).toBe('OrderCreatedX');
    cleanup();
    const many = group();

    mount(many, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    act(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(list(many, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(many, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('Ctrl+S, группа 1: имя в модели ДО обработчика сохранения редактора, поле остаётся в фокусе', async () => {
    const user = userEvent.setup();
    const store = single();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    let seen: unknown = null;
    const onSave = () => {
      seen = list(store, 'e1')[0]!['name'];
    };

    window.addEventListener('keydown', onSave); // like useEditorShortcuts: the window, on bubbling
    ctrlS();
    window.removeEventListener('keydown', onSave);
    expect(seen).toBe('OrderCreatedX');
    expect(document.activeElement).toBe(nameField());
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
  });

  it('Ctrl+S, группа > 1: открывается вопрос, модель не тронута, фокус и режим прежние', async () => {
    const user = userEvent.setup();
    const store = group();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    ctrlS();
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(nameField());
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatedX');
  });

  it('Ctrl+S без черновика и с Shift: ничего не пишет', async () => {
    const user = userEvent.setup();
    const store = single();

    mount(store, edgeSelection);
    await openDetail(user);
    ctrlS();
    await user.type(nameField(), 'X');
    fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(screen.queryByText(/Rename the message on/)).toBeNull();
  });
});

describe('SSD-559: дефекты редактора из CT-T5', () => {
  it('F2, S-05.1: после «Добавить поле» фокус в имени нового поля; в блоке с полями - в последнем', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { path: '/x' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add field: Request body' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Field')));
    await user.click(screen.getByRole('button', { name: 'Add field: Request body' }));
    const names = screen.getAllByLabelText('Field');

    await waitFor(() => expect(document.activeElement).toBe(names[1]));
  });

  it('F3, S-07.4: у двух ошибок gRPC с одним статусом - «Status repeats» у обеих; у разных - нет', async () => {
    const user = userEvent.setup();
    const errors = (left: string, right: string) => [
      { id: 'p1', status: left },
      { id: 'p2', status: right },
    ];
    const grpc = (list: unknown) =>
      ({
        id: 'g1',
        form: 'grpc',
        service: 'S',
        method: 'M',
        call: 'unary',
        errors: list,
      }) as Contract;
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
      { e1: [grpc(errors('NOT_FOUND', 'NOT_FOUND'))] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getAllByText('Status repeats')).toHaveLength(2);
    cleanup();
    const other = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
      { e1: [grpc(errors('NOT_FOUND', 'UNKNOWN'))] },
    );

    mount(other, edgeSelection);
    await openDetail(user);
    expect(screen.queryByText('Status repeats')).toBeNull();
  });

  it('F4, S-09.2: у Async без очереди выбор направления; «против стрелки» пишет backward', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'service', 'Orders'), createNode('b', 'service', 'Payments')],
      [createEdge({ id: 'e1', type: 'async', from: 'a', to: 'b' })],
      { e1: [message('m1', 'RefundRequested')] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    const group = screen.getByRole('group', { name: 'Direction' });

    expect(within(group).getByRole('radio', { name: 'Orders → Payments' })).toBeTruthy();
    await user.click(within(group).getByRole('radio', { name: 'Payments → Orders' }));
    expect(list(store)[0]!['direction']).toBe('backward');
  });

  it('F4: на связи с очередью выбора направления нет, остаётся роль (контроль)', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'A')], []);

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.queryByRole('group', { name: 'Direction' })).toBeNull();
    expect(screen.getByRole('group', { name: /Role/ })).toBeTruthy();
  });
});

describe('SSD-659: «Вверх»/«Вниз» переставляет строку с id через соседнюю строку без id', () => {
  const store3 = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const shape = (store: EditorStore) =>
    list(store).map((contract) =>
      contract === null || typeof contract !== 'object'
        ? contract
        : (contract['id'] ?? 'obj-no-id'),
    );
  const press = async (
    user: ReturnType<typeof userEvent.setup>,
    at: number,
    name: 'Move up' | 'Move down',
  ) => {
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[at]!).getByRole('button', { name }));
  };

  it('[null, c1, c2]: «Вверх» на c1 -> [c1, null, c2], одна команда, Undo возвращает', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('c1'), http('c2')]);

    mount(store, edgeSelection);
    const before = JSON.stringify(docOf(store));

    await press(user, 1, 'Move up');
    expect(shape(store)).toEqual(['c1', null, 'c2']);
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(JSON.stringify(docOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('[c1, 0, c2]: «Вниз» на c1 -> [0, c1, c2]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual([0, 'c1', 'c2']);
  });

  it('[c1, 0, c2]: «Вверх» на c2 -> [c1, c2, 0]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', 0]);
  });

  it('[c1, {без id}, c2]: «Вниз» на c1 - объект без id цел и сохраняет данные', async () => {
    const user = userEvent.setup();
    const bare = { kind: 'http', method: 'GET', path: '/noid' };
    const store = store3([http('c1'), bare, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['obj-no-id', 'c1', 'c2']);
    expect(list(store)[0]).toEqual(bare);
  });

  it('[null, c1, c2]: «Вниз» на c1 по-прежнему меняет c1 и c2 (обычный сосед)', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('c1'), http('c2')]);

    mount(store, edgeSelection);
    await press(user, 1, 'Move down');
    expect(shape(store)).toEqual([null, 'c2', 'c1']);
  });

  it('у строки без id кнопок по-прежнему нет, c1/c2 без строк без id - как прежде', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['c2', 'c1']);
  });
});

describe('SSD-659 (тестер SSD-671): индекс соседа без id - его позиция в массиве связи', () => {
  const store3 = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const shape = (store: EditorStore) =>
    list(store).map((contract) =>
      contract === null || typeof contract !== 'object'
        ? contract
        : (contract['id'] ?? 'obj-no-id'),
    );
  const press = async (
    user: ReturnType<typeof userEvent.setup>,
    at: number,
    name: 'Move up' | 'Move down',
  ) => {
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[at]!).getByRole('button', { name }));
  };

  it('T1 [c1,null,null,c2]: Up c2 дважды -> [c1,null,c2,null] -> [c1,c2,null,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null, null, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual(['c1', null, 'c2', null]);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', null, null]);
  });

  it('T2 [c1,7,"s",bare,c2]: Up c2 x3, Down x1 - порядок и данные строк без id целы', async () => {
    const user = userEvent.setup();
    const bare = { form: 'http', method: 'GET', path: '/noid' };
    const store = store3([http('c1'), 7, 's', bare, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 4, 'Move up');
    expect(shape(store)).toEqual(['c1', 7, 's', 'c2', 'obj-no-id']);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual(['c1', 7, 'c2', 's', 'obj-no-id']);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', 7, 's', 'obj-no-id']);
    await press(user, 1, 'Move down');
    expect(shape(store)).toEqual(['c1', 7, 'c2', 's', 'obj-no-id']);
    expect(list(store)[4]).toEqual(bare);
  });

  it('T3 одна команда на нажатие: Undo возвращает байт-в-байт, Redo повторяет', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    const before = JSON.stringify(docOf(store));

    await press(user, 2, 'Move up');
    const after = JSON.stringify(docOf(store));

    expect(shape(store)).toEqual(['c1', 'c2', 0]);
    act(() => store.getState().undo());
    expect(JSON.stringify(docOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    act(() => store.getState().redo());
    expect(JSON.stringify(docOf(store))).toBe(after);
  });

  it('T4 сосед с настоящим id "#2" идёт по ветке id: [null,#2,c1] Up c1 -> [null,c1,#2]', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('#2'), http('c1')]);

    mount(store, edgeSelection);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual([null, 'c1', '#2']);
  });

  it('T5 сосед с настоящим id "#0": [c1,#0,null] Down c1 -> [#0,c1,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), http('#0'), null]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['#0', 'c1', null]);
  });

  it('T6 после удаления индексы пересчитаны: [c1,null,c2,null,c3] Delete c1, Up c3 -> [null,c2,c3,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null, http('c2'), null, http('c3')]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(shape(store)).toEqual([null, 'c2', null, 'c3']);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual([null, 'c2', 'c3', null]);
  });

  it('T7 [c1,null]: Down c1 -> [null,c1]; у c1 теперь только Up', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual([null, 'c1']);
    const rows = await screen.findAllByTestId('contract-row');
    const down = within(rows[1]!).getByRole('button', { name: 'Move down' }) as HTMLButtonElement;
    const up = within(rows[1]!).getByRole('button', { name: 'Move up' }) as HTMLButtonElement;

    expect(down.getAttribute('aria-disabled')).toBe('true');
    expect(up.getAttribute('aria-disabled')).toBeNull();
  });

  it('N1 у строк без id нет кнопок Up/Down (контроль - у строки с id есть), данные не меняются', async () => {
    const store = store3([null, 0, { form: 'http', path: '/x' }, http('c1')]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    for (const i of [0, 1, 2]) {
      for (const name of ['Move up', 'Move down']) {
        expect(within(rows[i]!).queryAllByRole('button', { name })).toHaveLength(0);
      }
    }

    expect(within(rows[3]!).queryAllByRole('button', { name: 'Move up' })).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  it('Q1 очередь, группы не подряд [x1(soap), m1, null]: Down на x1 в группе «прочее» -> [m1,null,x1]', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [
        { id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract,
        message('m1', 'm1'),
        null as never,
      ],
      [],
    );

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const index = rows.findIndex(
      (row) =>
        within(row).queryAllByRole('button', { name: 'Move down' }).length > 0 &&
        row.textContent?.includes('Old'),
    );

    expect(index).toBeGreaterThanOrEqual(0);
    await user.click(within(rows[index]!).getByRole('button', { name: 'Move down' }));
    expect(shape(store)).toEqual(['m1', null, 'x1']);
  });
});

describe('SSD-674: строка-повтор id не адресует первую запись с тем же id', () => {
  const editorWith = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const titles = (store: EditorStore) => list(store).map((contract) => contract['title']);

  for (const key of ['{Delete}', '{Backspace}']) {
    it(`${key} на строке-повторе: файл не меняется, первая запись на месте`, async () => {
      const user = userEvent.setup();
      const store = editorWith([http('x', { title: 'First' }), http('x', { title: 'Second' })]);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(docOf(store));

      await focusRow(rows[1]!);
      await user.keyboard(key);
      expect(JSON.stringify(docOf(store))).toBe(before);
      expect(titles(store)).toEqual(['First', 'Second']);
      expect(store.getState().canUndo).toBe(false);
    });
  }

  it('контроль: Delete на первой x удаляет её, Undo возвращает', async () => {
    const user = userEvent.setup();
    const store = editorWith([http('x', { title: 'First' }), http('x', { title: 'Second' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(docOf(store));

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}');
    expect(titles(store)).toEqual(['Second']);
    act(() => store.getState().undo());
    expect(JSON.stringify(docOf(store))).toBe(before);
  });

  it('«Вверх» y через соседа-повтор x: y встаёт на позицию повтора, Undo байт-в-байт', async () => {
    const user = userEvent.setup();
    const store = editorWith([
      http('x', { title: 'X1' }),
      http('x', { title: 'X2' }),
      http('y', { title: 'Y' }),
    ]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(docOf(store));

    await user.click(within(rows[2]!).getByRole('button', { name: 'Move up' }));
    expect(titles(store)).toEqual(['X1', 'Y', 'X2']);
    act(() => store.getState().undo());
    expect(JSON.stringify(docOf(store))).toBe(before);
  });

  it('«Вниз» y через соседа-повтор x: y встаёт на позицию повтора, Undo байт-в-байт', async () => {
    const user = userEvent.setup();
    const store = editorWith([
      http('x', { title: 'X1' }),
      http('y', { title: 'Y' }),
      http('x', { title: 'X2' }),
    ]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(docOf(store));

    await user.click(within(rows[1]!).getByRole('button', { name: 'Move down' }));
    expect(titles(store)).toEqual(['X1', 'X2', 'Y']);
    act(() => store.getState().undo());
    expect(JSON.stringify(docOf(store))).toBe(before);
  });
});

describe('SSD-680: окно «Добавить сообщение» не предлагает повтор id и копирует показанную запись', () => {
  const open = async (store: EditorStore) => {
    const user = userEvent.setup();

    mount(store, edgeSelection);
    await user.click(await screen.findByRole('button', { name: 'Add message' }));

    return { user, dialog: await screen.findByRole('dialog') };
  };

  it('повтор id (другое имя) не показан; выбор первой записи копирует её', async () => {
    const store = queueStore(
      [],
      [message('x', 'Alpha', { channel: 'a' }), message('x', 'Beta', { channel: 'b' })],
    );
    const { user, dialog } = await open(store);

    expect(within(dialog).queryByRole('radio', { name: /Beta/ })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: /Alpha/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(list(store, 'e1')[0]).toMatchObject({ name: 'Alpha', channel: 'a' });
  });

  it('записи с разными id и тем же именем-каналом, но другим содержимым, по-прежнему две группы', async () => {
    const store = queueStore(
      [],
      [message('x', 'Same', { note: '1' }), message('y', 'Same', { note: '2' })],
    );
    const { dialog } = await open(store);

    expect(within(dialog).getAllByRole('radio', { name: /Same/ })).toHaveLength(2);
  });
});

describe('SSD-800: фокус в списке под фильтром не уходит с поля на появившуюся строку', () => {
  const webStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  /** Contracts with titles; the id is the title itself. */
  const titled = (...titles: string[]) => webStore(titles.map((title) => http(title, { title })));
  const ids = (store: EditorStore) => list(store).map((contract) => contract['id']);
  const rowOf = (title: string) =>
    screen
      .getAllByTestId('contract-row')
      .find((element) => rowButton(element).getAttribute('aria-label')!.startsWith(`${title},`))!;
  const filterField = () => screen.getByLabelText<HTMLInputElement>('Filter');

  async function filtered(store: EditorStore, text: string) {
    const user = userEvent.setup();

    mount(store, edgeSelection);
    await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
    await user.type(filterField(), text);

    return user;
  }

  describe('удаление (FR-1)', () => {
    it.each([
      ['Login', '{Delete}', 'Logout'],
      ['Logout', 'кнопка', 'Logs'],
      ['Logs', '{Backspace}', 'Logout'],
    ])('удалена «%s» (%s): фокус на видимой строке «%s»', async (removed, how, focused) => {
      const store = titled('Login', 'Refund', 'Logout', 'Orders', 'Logs');
      const user = await filtered(store, 'log');

      if (how === 'кнопка') {
        await user.click(within(rowOf(removed)).getByRole('button', { name: 'Delete contract' }));
      } else {
        rowButton(rowOf(removed)).focus();
        await user.keyboard(how);
      }

      expect(ids(store)).toEqual(
        ['Login', 'Refund', 'Logout', 'Orders', 'Logs'].filter((id) => id !== removed),
      );
      expect(document.activeElement).toBe(rowButton(rowOf(focused)));
    });

    it('видимых не осталось: фокус в поле фильтра и остаётся в нём, пока фильтр стирают', async () => {
      const store = titled('Login', 'Logout', 'Users');
      const user = await filtered(store, 'logi');

      rowButton(rowOf('Login')).focus();
      await user.keyboard('{Backspace}');
      expect(screen.getByText('Nothing found')).toBeTruthy();
      const field = filterField();

      expect(document.activeElement).toBe(field);

      for (let i = 0; i < 6; i++) {
        await user.keyboard('{Backspace}');
        expect(document.activeElement).toBe(field);
      }

      expect(field.value).toBe('');
      expect(ids(store)).toEqual(['Logout', 'Users']);
    });

    it('удалён последний контракт связи при непустом фильтре: фокус на «Добавить контракт»', async () => {
      const store = titled('Login', 'Logout');
      const user = await filtered(store, 'log');

      rowButton(rowOf('Login')).focus();
      await user.keyboard('{Delete}');
      await user.keyboard('{Delete}');
      expect(ids(store)).toEqual([]);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add contract' }));
    });

    it.each([
      ['запись без id', [http('c1'), { form: 'http' }]],
      ['две записи без id', [http('c1'), { form: 'http' }, { form: 'http' }]],
      ['повтор id', [http('x', { title: 'First' }), http('x', { title: 'Second' })]],
    ])('следом %s: фокус на строке, вставшей на место удалённой', async (_name, records) => {
      const user = userEvent.setup();
      const store = webStore(records);

      mount(store, edgeSelection);
      await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
      await user.keyboard('{Delete}');
      expect(list(store)).toHaveLength(records.length - 1);
      expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[0]!));
    });
  });

  it('поля фильтра нет - фильтр не действует; «Отменить» возвращает поле с прежним текстом (FR-6)', async () => {
    const store = titled('Login', 'Users');
    const user = await filtered(store, 'logi');

    rowButton(rowOf('Login')).focus();
    await user.keyboard('{Delete}');
    expect(screen.queryByLabelText('Filter')).toBeNull();
    expect(screen.queryByText('Nothing found')).toBeNull();
    expect(document.activeElement).toBe(rowButton(rowOf('Users')));
    await user.click(status().getByRole('button', { name: 'Undo' }));
    expect(filterField().value).toBe('logi');
    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    expect(rowOf('Login')).toBeTruthy();
  });

  describe('возврат из детали (FR-4)', () => {
    type User = ReturnType<typeof userEvent.setup>;
    const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }));
    const rename = async (user: User, title: string) => {
      await press(user, 'Edit');
      await user.clear(screen.getByLabelText('Title'));
      await user.type(screen.getByLabelText('Title'), title);
      await press(user, 'Done');
    };

    it.each([
      ['переименован', (user: User) => rename(user, 'Log')],
      ['открыт соседний скрытый', (user: User) => press(user, 'Next contract')],
    ])('%s, строка скрыта: фокус в поле фильтра и остаётся в нём', async (_name, leave) => {
      const store = titled('Login', 'Logout', 'Users');
      const user = await filtered(store, 'login');

      await user.click(rowButton(rowOf('Login')));
      await leave(user);
      await press(user, 'Back to list');
      const field = filterField();

      expect(document.activeElement).toBe(field);

      for (let i = 0; i < 7; i++) {
        await user.keyboard('{Backspace}');
        expect(document.activeElement).toBe(field);
      }

      expect(field.value).toBe('');
      expect(ids(store)).toEqual(['Login', 'Logout', 'Users']);
    });

    it('строка видна: фокус на ней', async () => {
      const store = titled('Login', 'Logout', 'Users');
      const user = await filtered(store, 'log');

      await user.click(rowButton(rowOf('Logout')));
      await rename(user, 'Logoff');
      await press(user, 'Back to list');
      expect(document.activeElement).toBe(rowButton(rowOf('Logoff')));
    });
  });

  describe('автоповтор клавиши (FR-5)', () => {
    it.each(['Delete', 'Backspace'])(
      'удержание %s удаляет один контракт, новое нажатие - следующий',
      async (key) => {
        const user = userEvent.setup();
        const store = titled('A', 'B', 'C', 'D');

        mount(store, edgeSelection);
        await focusRow((await screen.findAllByTestId('contract-row'))[1]!);
        await user.keyboard(`{${key}>6/}`);
        expect(ids(store)).toEqual(['A', 'C', 'D']);
        expect(document.activeElement).toBe(rowButton(rowOf('C')));
        await user.keyboard(`{${key}}`);
        expect(ids(store)).toEqual(['A', 'D']);
      },
    );

    it('удержание стрелки идёт по строкам', async () => {
      const user = userEvent.setup();
      const store = titled('A', 'B', 'C', 'D');

      mount(store, edgeSelection);
      await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
      await user.keyboard('{ArrowDown>3/}');
      expect(document.activeElement).toBe(rowButton(rowOf('D')));
      expect(ids(store)).toEqual(['A', 'B', 'C', 'D']);
    });
  });
});

describe('SSD-813: присоединение и слияние сообщений очереди', () => {
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  // the notice above the fields; in the app the status line is replaced by the announcement of the sheet undo
  const notice = () =>
    within(screen.getByTestId('contract-detail')).queryByText(
      'Queue message found, description filled in',
    );
  const merged = () => status().queryByText(/The message matched the message on 1 connection/);
  const content = { description: 'Order created', payload: [field('orderId', 'p1')] };

  async function join() {
    const user = userEvent.setup();
    const store = queueStore([message('m1', 'OrderCreated', content)], [message('m2', 'New', {})]);

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    const before = docOf(store);

    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();

    return { user, store, before };
  }

  it('переименование и подстановка описания - один шаг: одна отмена возвращает всё, уведомления нет (FR-1, FR-4)', async () => {
    const { store, before } = await join();
    const after = docOf(store);

    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(docOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(nameField().value).toBe('New');
    expect(notice()).toBeNull();
    act(() => store.getState().redo());
    expect(docOf(store)).toEqual(after);
  });

  it('уведомление переживает следующую правку и её отмену, гаснет с отменой присоединения (FR-4)', async () => {
    const { store } = await join();

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'm2',
        path: ['description'],
        value: 'other',
      });
    });
    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(notice()).toBeNull();
  });

  const parts = (...names: string[]) => ({ payload: names.map((name, i) => field(name, `p${i}`)) });
  const two = async (e1: string[], e2: string[]) => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', parts(...e1))],
      [message('m2', 'OrderCreated', parts(...e2))],
    );

    mount(store, edgeSelection);
    await openDetail(user);

    return { user, store, before: docOf(store) };
  };

  const press = (user: ReturnType<typeof userEvent.setup>, name: RegExp, at = 0) =>
    user.click(screen.getAllByRole('button', { name })[at]!);

  const EQUALIZE = [
    ['удаление', ['orderId', 'note'], ['orderId'], /^Delete field/, 1],
    ['перестановка', ['note', 'orderId'], ['orderId', 'note'], /^Move up/, 1],
    ['добавление', ['orderId'], ['orderId', ''], /^Add field/, 1],
  ] as const;

  for (const [what, e1, e2, button, at] of EQUALIZE) {
    it(`${what} поля, уравнявшее содержимое, объявляется с «Отменить» (FR-3)`, async () => {
      const { user, store, before } = await two([...e1], [...e2]);

      await press(user, button, at);
      expect(merged()).not.toBeNull();
      await user.click(status().getByRole('button', { name: 'Undo' }));
      expect(docOf(store)).toEqual(before);
    });
  }

  it('удаление поля, ничего не слившее, объявлений не добавляет (NFR-1)', async () => {
    const { user } = await two(['orderId', 'note'], ['orderId', 'note']);

    await press(user, /^Delete field/, 1);
    expect(merged()).toBeNull();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
  });

  it('текст и удаление одним щелчком: слияние первого шага не приписано удалению (FR-3, G-15)', async () => {
    const { user, store } = await two(['orderIdX', 'note'], ['orderId', 'note']);
    const cell = screen.getByDisplayValue('orderIdX') as HTMLInputElement;

    await user.clear(cell);
    await user.type(cell, 'orderId');
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(list(store, 'e1')[0]!['payload']).toEqual([field('orderId', 'p0')]);
    expect(merged()).toBeNull();
  });
});

describe('SSD-808: фокус вида контрактов, «Отменить» в объявлении, объявление о входе', () => {
  const three = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { title: 'Login' }),
          http('c2', { title: 'Users' }),
          http('c3', { title: 'Logout' }),
        ],
      },
    );
  const titles = (store: EditorStore) => list(store).map((contract) => contract['title']);
  const focusedRow = () => document.activeElement?.closest('[data-contract-id]');
  const undoInStatus = () => status().queryByRole('button', { name: 'Undo' });
  const press = (name: string) => screen.getByRole('button', { name });

  it('следующий шаг истории убирает «Отменить» сразу, и повтор его не оживляет (FR-1)', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(undoInStatus()).not.toBeNull();
    act(() => {
      store.getState().undo();
      store.getState().redo();
    });
    expect(undoInStatus()).toBeNull();
    expect(titles(store)).toEqual(['Users', 'Logout']);
  });

  it('нажатие, опоздавшее на шаг листа, ничего не отменяет (FR-1)', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    const button = undoInStatus()!;

    act(() => {
      store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'A2' } });
      button.click();
    });
    expect(store.getState().schema.nodes[0]!.name).toBe('A2');
    expect(titles(store)).toEqual(['Users', 'Logout']);
    expect(undoInStatus()).toBeNull();
  });

  it('удаление из детали: фокус на строке, вставшей на место удалённой (FR-2)', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await openDetail(user, 1, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c3');
  });

  it('удаление из детали последней видимой под фильтром: фокус на предыдущей видимой (FR-2)', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await screen.findAllByTestId('contract-row');
    await user.type(screen.getByRole('searchbox'), 'log');
    await openDetail(user, 1, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c1');
  });

  it('повтор id: удаление из детали ведёт в список, следующая отмена объявлена (FR-2)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('x', { title: 'One' }), http('x', { title: 'Two' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(document.activeElement).toBe(rowButton(screen.getByTestId('contract-row')));
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['Two']);
    await user.click(press('Back to list'));
    await user.click(press('Add contract'));
    act(() => store.getState().undo());
    expect(screen.getByRole('status').textContent).toBe('Contract deleted');
    expect(focusedRow()).toBeTruthy();
  });

  it('«Изменить» ставит фокус в «Путь», «Готово» на заголовок (FR-3)', async () => {
    const user = userEvent.setup();

    mount(three(), edgeSelection);
    await openDetail(user, 0);
    expect(document.activeElement).toBe(screen.getByLabelText('Path'));
    await user.click(press('Done'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('«Отменить» в объявлении: фокус на возвращённой строке, отмена названа один раз (FR-5, FR-6)', async () => {
    const user = userEvent.setup();
    const store = three();
    const onStep = vi.fn();

    render(
      <ContractsScreen
        store={store}
        selection={edgeSelection}
        renderFrame={frame}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onSelectionChange={vi.fn()}
        onStep={onStep}
      />,
    );
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[1]!).getByRole('button', { name: 'Delete contract' }));
    undoInStatus()!.focus();
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['Login', 'Users', 'Logout']);
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c2');
    expect(onStep.mock.calls).toEqual([['undo', ['e1']]]);
  });

  it('действие до объявления о входе: вход молчит, «Отменить» на месте (FR-5, G-22)', async () => {
    const store = three();
    // A click from a layout effect lands in the same commit, before the entry effect, however fast the machine is.
    let isClicked = false;

    function ClickOnFirstShow() {
      useLayoutEffect(() => {
        const button = document.querySelector<HTMLElement>('[aria-label="Delete contract"]');

        if (isClicked || button === null) {
          return;
        }

        isClicked = true;
        button.click();
      });

      return null;
    }

    render(
      <ContractsScreen
        store={store}
        selection={edgeSelection}
        renderFrame={(parts) => (
          <>
            {frame(parts)}
            <ClickOnFirstShow />
          </>
        )}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onSelectionChange={vi.fn()}
      />,
    );
    await waitFor(() => expect(titles(store)).toEqual(['Users', 'Logout']));
    expect(screen.getByRole('status').textContent).toBe('Contract deletedUndo');
  });

  const withBody = (names: string[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { body: names.map((name) => field(name, `p_${name}`)) })] },
    );
  const fieldName = () => (document.activeElement as HTMLInputElement).value;

  it('после «Удалить» у поля фокус в имени следующего, без него на «Добавить» этого блока (FR-4)', async () => {
    const user = userEvent.setup();

    mount(withBody(['x', 'y']), edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Delete field x' }));
    expect(fieldName()).toBe('y');
    await user.click(screen.getByRole('button', { name: 'Delete field y' }));
    expect(document.activeElement).toBe(press('Add field: Request body'));
  });

  it('зажатый Enter на «Удалить» последнего поля не добавляет новое (FR-4)', async () => {
    const user = userEvent.setup();
    const store = withBody(['x']);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Delete field x' }));
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true })).toBe(false);
  });

  it('«Выше» на первом месте остаётся в фокусе и ничего не делает (FR-4)', async () => {
    const user = userEvent.setup();
    const store = withBody(['x', 'y']);

    mount(store, edgeSelection);
    await openDetail(user);
    const up = () =>
      within(screen.getAllByRole('row')[1]!).getByRole('button', { name: 'Move up' });

    await user.click(
      within(screen.getAllByRole('row')[2]!).getByRole('button', { name: 'Move up' }),
    );
    expect(document.activeElement).toBe(up());
    expect((up() as HTMLButtonElement).disabled).toBe(false);
    const revision = store.getState().contractsRevision;

    await user.click(up());
    expect(store.getState().contractsRevision).toBe(revision);
    expect(document.activeElement).toBe(up());
  });
});

describe('SSD-859: вопрос «Переименовать?» и фокус поля', () => {
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  const question = () => screen.queryByText('Rename the message on 2 connections?');
  const ctrlS = () => fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true });
  const names = (store: EditorStore) => [list(store, 'e1')[0]!.name, list(store, 'e2')[0]!.name];
  const caret = () => [nameField().selectionStart, nameField().selectionEnd];

  async function typed() {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', 'OrderCreated', { title: 'Created' })],
      [message('m2', 'OrderCreated', { title: 'Created' })],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');

    return { user, store };
  }

  it('после «Переименовать» фокус в том же поле, курсор в конце (FR-1)', async () => {
    const { user } = await typed();

    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(document.activeElement).toBe(nameField());
    expect(caret()).toEqual([13, 13]);
  });

  it('Enter в поле при открытом вопросе переименовывает, автоповтор - нет (FR-4)', async () => {
    const { user, store } = await typed();

    ctrlS();
    fireEvent.keyDown(nameField(), { key: 'Enter', repeat: true });
    expect(question()).toBeTruthy();
    expect(names(store)).toEqual(['OrderCreated', 'OrderCreated']);
    await user.keyboard('{Enter}');
    expect(question()).toBeNull();
    expect(names(store)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    expect(document.activeElement).toBe(nameField());
  });

  it('Enter в поле с прежним значением только закрывает вопрос, шагов нет (FR-4)', async () => {
    const { user, store } = await typed();

    ctrlS();
    await user.keyboard('{Backspace}{Enter}');
    expect(question()).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });

  it('значение сменилось не из поля: вопрос закрывается (FR-5)', async () => {
    const { user, store } = await typed();

    await user.tab();
    await user.keyboard('{Enter}');
    await user.type(nameField(), 'Y');
    ctrlS();
    act(() => nameField().blur());
    expect(question()).toBeTruthy();
    act(() => store.getState().undo());
    expect(question()).toBeNull();
    expect(nameField().value).toBe('OrderCreated');
  });

  const editing = () => screen.getByTestId('contract-detail').dataset['editing'];
  const button = (name: 'Rename' | 'Revert') => screen.getByRole('button', { name });

  describe.each(['Rename', 'Revert'] as const)('фокус на кнопке «%s» (AC-7)', (on) => {
    it.each([
      ['отмена шага', 'OrderCreated', (store: EditorStore) => store.getState().undo()],
      [
        'правка другой копии',
        'Elsewhere',
        (store: EditorStore) => {
          store.getState().dispatch({
            type: 'joinQueueMessage',
            edgeId: 'e2',
            contractId: 'm2',
            path: ['name'],
            value: 'Elsewhere',
          });
        },
      ],
    ])('%s снимает вопрос: фокус в поле, Esc оставляет в правке', async (_, value, change) => {
      const { user, store } = await typed();

      await user.keyboard('{Enter}{Enter}');
      await user.type(nameField(), 'Y{Enter}');
      act(() => button(on).focus());
      act(() => change(store));
      expect(question()).toBeNull();
      expect(document.activeElement).toBe(nameField());
      expect(nameField().value).toBe(value);
      expect(caret()).toEqual([value.length, value.length]);
      await user.keyboard('{Escape}');
      expect(editing()).toBe('true');
    });
  });

  it('щелчок мимо при фокусе на кнопке вопроса фокус в поле не возвращает (AC-7)', async () => {
    const { user } = await typed();

    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(button('Rename'));
    // pointerdown only: the focus move made by the click itself must not hide the return to the field
    fireEvent.pointerDown(document.body);
    expect(question()).toBeNull();
    expect(document.activeElement).not.toBe(nameField());
  });

  describe.each([{ isComposing: true }, { keyCode: 229 }])('клавиша ввода IME %o (AC-8)', (ime) => {
    const enter = () => fireEvent.keyDown(nameField(), { key: 'Enter', ...ime });
    const escape = () => fireEvent.keyDown(nameField(), { key: 'Escape', ...ime });

    it('на двух связях вопрос не открывает, не подтверждает и не закрывает', async () => {
      const { user, store } = await typed();

      enter();
      expect(question()).toBeNull();
      escape();
      expect(nameField().value).toBe('OrderCreatedX');
      ctrlS();
      enter();
      escape();
      expect(question()).toBeTruthy();
      expect(nameField().value).toBe('OrderCreatedX');
      expect(names(store)).toEqual(['OrderCreated', 'OrderCreated']);
      await user.keyboard('{Enter}');
      expect(names(store)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    });

    it('на одной связи значение не пишет и набранное не возвращает', async () => {
      const user = userEvent.setup();
      const store = queueStore([message('m1', 'OrderCreated')], []);

      mount(store, edgeSelection);
      await openDetail(user);
      await user.type(nameField(), 'X');
      enter();
      escape();
      expect(nameField().value).toBe('OrderCreatedX');
      expect(store.getState().canUndo).toBe(false);
      await user.keyboard('{Enter}');
      expect(list(store, 'e1')[0]!.name).toBe('OrderCreatedX');
    });
  });

  it('набранное равно значению документа: Esc закрывает вопрос и оставляет в правке (AC-9)', async () => {
    const { user, store } = await typed();

    ctrlS();
    await user.keyboard('{Backspace}{Escape}');
    expect(question()).toBeNull();
    expect(editing()).toBe('true');
    expect(document.activeElement).toBe(nameField());
    expect(store.getState().canUndo).toBe(false);
  });
});
