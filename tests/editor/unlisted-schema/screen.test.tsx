import { screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import {
  alerts,
  askDelete,
  enter,
  listed,
  select,
  send,
  shut,
  toContracts,
} from '@tests/editor/stale-project/gone/room';
import { saveStatusState } from '@/features/app-context/test-support';
import { ORDERS, PAYMENTS, STOCK, STOCK_CONTRACTS, dropEntry, putPaymentsOverOrders } from './room';

beforeAll(() => stubSheetDom());
afterEach(shut);

afterAll(() => {
  vi.unstubAllGlobals();
});

function retitle(value: string): void {
  send({ type: 'setContractValue', edgeId: 'e_1', contractId: 'c_1', path: ['title'], value });
}

function statuses(): (string | null)[] {
  const bars = within(screen.getByTestId('warning-bars')).queryAllByRole('status');

  return bars.map((bar) => bar.textContent);
}

/** The stock is open with its contracts read, and the orders leave the list while the question about them stands. */
async function askAndUnlist() {
  const room = await enter({ seeds: [ORDERS, PAYMENTS, STOCK] });

  await select(room.user, 'Склад');
  await toContracts(room.user);
  await screen.findAllByText(/\/of\/sch_d/);
  // Contracts that were edited stay loaded when the person goes back to the sheet
  retitle('first');
  await waitFor(async () => expect(await room.world.get(STOCK_CONTRACTS)).toContain('first'));
  await room.user.click(screen.getAllByRole('button', { name: 'К схеме' })[0] ?? document.body);
  const dialog = await askDelete(room.user, 'Заказы');

  await dropEntry(room.world, ORDERS.id);
  await room.world.remove(ORDERS.file);
  retitle('second');
  // The list keeps the row while the question stands, so the end of the write is what tells of the loss
  await waitFor(async () => expect(await room.world.get(STOCK_CONTRACTS)).toContain('second'));
  await waitFor(() => expect(saveStatusState()).toBe('saved'));
  await putPaymentsOverOrders(room.world);

  return { ...room, dialog };
}

describe('the question about a schema that left the list meanwhile', () => {
  it('ends with a message that names the schema, and the sheet stays', async () => {
    const { user, world: folder, dialog } = await askAndUnlist();
    const path = folder.path(ORDERS.file);

    expect(dialog.textContent).toContain('Заказы');
    await user.click(within(dialog).getByRole('button', { name: 'Удалить' }));

    const text = `Схема «Заказы» удалена, а файл ${path} оставлен: в нём лежит схема «Оплата». Если схема «Оплата» не открывается, верните этому файлу имя b.json.`;

    await waitFor(() => expect(statuses()).toEqual([text]));
    expect(alerts()).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(listed()).toEqual(['Оплата', 'Склад']);
    expect(screen.getByTestId('title-block').textContent).toContain('Склад');
  });
});
