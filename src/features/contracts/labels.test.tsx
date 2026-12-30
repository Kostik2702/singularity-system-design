import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, mount, newStore, rowButton } from './test-support';

afterEach(cleanup);

/** The captions of the contracts view say what the requirements say. */
describe('labels of the contracts view', () => {
  it.each(['en', 'ru', 'uk'] as const)(
    '%s: Data operations are written as in the file',
    async (language) => {
      const user = userEvent.setup();
      const store = newStore(
        [createNode('s', 'service'), createNode('d', 'database')],
        [createEdge({ id: 'e1', type: 'data', from: 's', to: 'd' })],
        { e1: [{ id: 'd1', form: 'data', operation: 'read', object: 'orders' } as Contract] },
      );

      mount(store, { kind: 'edge', edgeId: 'e1' }, { language });
      await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
      await user.click(
        await screen.findByRole('button', { name: /^(Edit|Изменить|Редактировать|Змінити)$/ }),
      );
      const radios = screen.getAllByRole('radio');
      const values = ['read', 'create', 'update', 'upsert', 'delete'];

      expect(radios.map((radio) => radio.textContent)).toEqual(values);
      expect(radios.map((radio) => radio.getAttribute('aria-label') ?? radio.textContent)).toEqual(
        values,
      );
    },
  );

  it.each([
    ['websocket', 'A ↔ B · WebSocket'],
    ['http', 'A → B · HTTP'],
  ])('the path arrow on an edge %s, in the list and in the detail', async (type, path) => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
      { e1: [{ id: 'w', form: 'websocket', path: '/ws' } as Contract] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    const row = (await screen.findAllByTestId('contract-row'))[0]!;
    const trail = () => screen.getByRole('navigation', { name: 'trail' }).textContent;

    expect(trail()).toBe(`Orders / ${path}`);
    await user.click(rowButton(row));
    await screen.findByTestId('contract-detail');
    expect(trail()).toContain(`Orders / ${path} / `);
  });

  it('the "Open on connection …" buttons under the chain warning (ru)', async () => {
    const message = (id: string, payload: string): Contract =>
      ({
        id,
        form: 'async',
        name: 'Paid',
        direction: 'forward',
        payload: [{ id: 'f', name: payload, type: 'string' }],
      }) as Contract;
    const store = newStore(
      [
        createNode('s1', 'service', 'S1'),
        createNode('q', 'queue', 'Q'),
        createNode('s2', 'service', 'S2'),
      ],
      [
        createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
        createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
      ],
      { e1: [message('m1', 'a')], e2: [message('m2', 'b')] },
    );

    mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] }, { language: 'ru' });
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(
      within(note)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Открыть на связи S1 — Q', 'Открыть на связи Q — S2']);
  });
});
