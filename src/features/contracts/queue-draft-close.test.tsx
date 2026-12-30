import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { flushContractDrafts } from './draft-flush';
import { createEdge, mount, newStore, createNode, rowButton } from './test-support';

afterEach(() => {
  cleanup();
  flushContractDrafts('release');
});

function docOf(store: EditorStore): ContractsFile {
  return (store.getState().contracts as { doc: ContractsFile }).doc;
}

function list(store: EditorStore, edgeId: string): Record<string, unknown>[] {
  return (docOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
}

function message(id: string): Contract {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
  } as Contract;
}

function queueStore(hasTwoCopies: boolean) {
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
    { e1: [message('m1')], e2: hasTwoCopies ? [message('m2')] : [] },
  );
}

async function typeName(store: EditorStore, text: string) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId: 'e1' });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const name = screen.getByLabelText('Message name') as HTMLInputElement;

  await user.type(name, text);

  return name;
}

describe('FR-98: закрытие окна и черновик Имени сообщения очереди (SSD-587)', () => {
  it('группа > 1: сброс закрытия не вносит черновик и не стирает его из поля (до ответа на вопрос)', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    expect(name.value).toBe('OrderCreatedX');
    act(() => flushContractDrafts('leave'));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(name.value).toBe('OrderCreatedX');
  });

  it('группа 1: сброс закрытия вносит черновик (прежнее поведение)', async () => {
    const store = queueStore(false);

    await typeName(store, 'X');
    act(() => flushContractDrafts('leave'));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });
});

describe('FR-98: вопрос о закрытии окна забирает фокус у поля (SSD-587)', () => {
  const outsideButton = () => {
    const button = document.createElement('button');

    document.body.appendChild(button);

    return button;
  };

  it('группа > 1: пока окно спрашивает, уход фокуса и клик мимо не стирают черновик и не открывают вопрос', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    act(() => outsideButton().focus());
    fireEvent.pointerDown(outsideButton());
    expect(name.value).toBe('OrderCreatedX');
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('«Отмена»: после снятия удержания черновик остаётся в поле, а следующий уход с поля спрашивает как обычно', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    act(() => flushContractDrafts('release'));
    act(() => name.focus());
    expect(name.value).toBe('OrderCreatedX');
    act(() => outsideButton().focus());
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
  });

  it('вопрос «Переименовать?» уже открыт: диалог закрытия его не закрывает, пока окно спрашивает', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    fireEvent.keyDown(name, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    fireEvent.pointerDown(outsideButton());
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(name.value).toBe('OrderCreatedX');
    act(() => flushContractDrafts('release'));
    fireEvent.pointerDown(outsideButton());
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(name.value).toBe('OrderCreated');
  });

  it('без вопроса о закрытии клик мимо при открытом вопросе «Переименовать?» по-прежнему возвращает значение', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => outsideButton().focus());
    act(() => outsideButton().focus());
    expect(name.value).toBe('OrderCreated');
  });

  it('группа 1: при удержании уход с поля вносит имя, как и раньше', async () => {
    const store = queueStore(false);

    await typeName(store, 'X');
    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });
});
