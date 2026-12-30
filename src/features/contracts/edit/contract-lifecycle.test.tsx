import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { withinStatus } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  focusRow,
  http,
  mount,
  newStore,
  rowButton,
  newQueueStore,
} from '@/features/contracts/test-support';
import { edgeSelection, list, message, openDetail } from './testing/contract-list';

afterEach(cleanup);

describe('creating a contract: six forms', () => {
  const CASES = [
    ['http', 'client', 'service', 'Path'],
    ['grpc', 'client', 'service', 'Service'],
    ['websocket', 'client', 'service', 'First message'],
    ['async', 'service', 'service', 'Message name'],
    ['data', 'service', 'database', 'Data object'],
    ['generic', 'service', 'service', 'Operation name'],
  ] as const;

  for (const [form, from, to, first] of CASES) {
    it(`${form}: "Add contract" creates a contract of the form with defaults, focus is "${first}"`, async () => {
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

  it('HTTP: method GET, empty path give the "not filled in" note', async () => {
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

describe('deletion', () => {
  const two = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })],
      },
    );

  it('the button deletes without a dialog; the "Contract deleted" announcement with "Undo" brings it back', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2']);
    expect(withinStatus().getByText('Contract deleted')).toBeTruthy();
    await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1', 'c2']);
  });

  it('Delete and Backspace on a row delete', async () => {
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

  it('deleting the open contract: the list, one announcement with "Undo"', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    await user.click(screen.getByRole('button', { name: 'Delete contract' }));
    await waitFor(() => expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list'));
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    expect(withinStatus().getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('in a chain: neither buttons nor Delete', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated')], [message('m2', 'OrderCreated')]);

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

describe('duplication', () => {
  const SUFFIX = { en: '(copy)', ru: '(копия)', uk: '(копія)' } as const;

  for (const language of ['en', 'ru', 'uk'] as const) {
    it(`${language}: the copy follows the source with the suffix "${SUFFIX[language]}"`, async () => {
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

  it('a queue message: "Copy" is added to the name, it is another message', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['name'])).toEqual([
      'OrderCreated',
      'OrderCreatedCopy',
    ]);
  });
});

describe('"Duplicate" opens the detail of the copy in edit mode', () => {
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

  it('from a list row: the copy follows the source, its detail is in edit mode, the first required field focused', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['title'])).toEqual(['One', 'One (copy)', 'Two']);
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
    expect(detail().dataset['editing']).toBe('true');
    expect(detail().textContent).toContain('One (copy)');
    // A copy is opened for editing, so the first field takes the focus
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Path')));
  });

  it('from a detail opened for reading: the copy opens in edit mode', async () => {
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

  it('from a detail in edit mode: the copy is in edit mode (control)', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(detail().textContent).toContain('One (copy)');
    expect(detail().dataset['editing']).toBe('true');
  });

  it('unknown form: the copy opens for reading (it has no edit mode)', async () => {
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

  it('a queue message in a list row: the "Copy" copy is open in edit mode', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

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

describe('the "Add message" dialog offers no repeat id and copies the record it shows', () => {
  const open = async (store: EditorStore) => {
    const user = userEvent.setup();

    mount(store, edgeSelection);
    await user.click(await screen.findByRole('button', { name: 'Add message' }));

    return { user, dialog: await screen.findByRole('dialog') };
  };

  it('a repeat id (with another name) is not shown; picking the first record copies it', async () => {
    const store = newQueueStore(
      [],
      [message('x', 'Alpha', { channel: 'a' }), message('x', 'Beta', { channel: 'b' })],
    );
    const { user, dialog } = await open(store);

    expect(within(dialog).queryByRole('radio', { name: /Beta/ })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: /Alpha/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(list(store, 'e1')[0]).toMatchObject({ name: 'Alpha', channel: 'a' });
  });

  it('records with different ids, the same name and channel but different content are still two groups', async () => {
    const store = newQueueStore(
      [],
      [message('x', 'Same', { note: '1' }), message('y', 'Same', { note: '2' })],
    );
    const { dialog } = await open(store);

    expect(within(dialog).getAllByRole('radio', { name: /Same/ })).toHaveLength(2);
  });
});
