// SSD-583 (проверка SSD-578): черновик описания сообщения очереди — повторная запись, StrictMode, флаш в удалённый контракт.
// Ожидания — из критериев SSD-578 (одним шагом истории, без потери текста) и отчёта кодера (UNVERIFIED), не из кода.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import { ContractsScreen } from '../../../src/features/contracts/contracts-screen';
import { flushContractDrafts } from '../../../src/features/contracts/draft-flush';
import {
  edge,
  frame,
  mount,
  newStore,
  node,
  rowButton,
} from '../../../src/features/contracts/test-support';
import { initI18n } from '../../../src/i18n';

afterEach(cleanup);

const docOf = (store: EditorStore): ContractsFile =>
  (store.getState().contracts as { doc: ContractsFile }).doc;
const list = (store: EditorStore, edgeId: string): Record<string, unknown>[] =>
  (docOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
const message = (id: string, extra: Record<string, unknown> = {}): Contract =>
  ({
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  }) as Contract;
const queueStore = (e1: Contract[], e2: Contract[]) =>
  newStore(
    [
      node('s1', 'service', 'Order Service'),
      node('q', 'queue', 'Orders Queue'),
      node('s2', 'service', 'Billing'),
    ],
    [edge('e1', 'async', 's1', 'q'), edge('e2', 'async', 'q', 's2')],
    { e1, e2 },
  );
const behavior = () => screen.getByLabelText('Behavior') as HTMLTextAreaElement;

async function openDetail(user: ReturnType<typeof userEvent.setup>) {
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

describe('SSD-583: черновик описания сообщения очереди', () => {
  it('U1 два сброса в одном такте (Ctrl+S и закрытие окна) — одна запись, один шаг истории', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(behavior(), 'B');
    act(() => {
      flushContractDrafts('save');
      flushContractDrafts('leave');
    });
    expect(list(store, 'e1')[0]!['description']).toBe('AB');
    act(() => store.getState().undo());
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('U2 StrictMode: набранное вносится одним шагом, черновик виден в поле', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    initI18n('en');
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <StrictMode>
        <ContractsScreen
          store={store}
          selection={{ kind: 'edge', edgeId: 'e1' }}
          renderFrame={frame}
          onExit={vi.fn()}
          onRetry={vi.fn()}
          onStartOver={vi.fn(() => Promise.resolve({ copy: null }))}
          onSelectionChange={vi.fn()}
        />
      </StrictMode>,
    );
    await openDetail(user);
    await user.type(behavior(), 'BC');
    expect(behavior().value).toBe('ABC');
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('save'));
    expect(list(store, 'e1')[0]!['description']).toBe('ABC');
    act(() => store.getState().undo());
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('U3 R3-1 на пустой строке: стереть описание до пусто (= у второй копии), набрать заново, Tab — вторая копия пуста', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'Old' })], [message('m2')]);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.clear(behavior());
    await user.type(behavior(), 'New');
    await user.tab();
    expect(list(store, 'e1')[0]!['description']).toBe('New');
    expect(list(store, 'e2')[0]!['description'] ?? '').toBe('');
    expect(within(screen.getByRole('status')).queryByText(/matched/)).toBeNull();
  });

  it('U4 (утверждение кодера) флаш размонтирования в удалённый контракт: данные не испорчены, отмена возвращает контракт без черновика', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(behavior(), 'B');
    // удаление контракта не через интерфейс (в интерфейсе любой клик сначала снимает фокус с поля)
    let removed = false;

    act(() => {
      removed = store
        .getState()
        .dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'm1' }).ok;
    });
    expect(removed, 'контроль: контракт удалён командой').toBe(true);
    expect(list(store, 'e1')).toEqual([]);
    // наблюдение: пользователь видит «Contract deleted» (объявление editFailed кодера не видно)
    expect(screen.getByRole('status').textContent).toBe('Contract deleted');
    act(() => store.getState().undo());
    expect(list(store, 'e1').map((c) => c['description'])).toEqual(['A']);
    expect(store.getState().canUndo).toBe(false);
  });
});
