import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  http,
  mount,
  newStore,
  rowButton,
  contractsDocOf,
} from '@/features/contracts/test-support';

afterEach(cleanup);

function stored(store: EditorStore) {
  return (
    contractsDocOf(store).edges['e1']![0] as unknown as { body: { description?: string }[] }
  ).body.map((field) => field.description);
}

async function openWith(description: string) {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: [
        http('c1', {
          title: 'one',
          body: [
            { id: 'p_1', name: 'x', type: 'string', description },
            { id: 'p_2', name: 'y', type: 'string' },
          ],
        }),
      ],
    },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const row = () => screen.getAllByRole('row').slice(1)[0]!;
  const box = () =>
    within(row()).getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement;
  const name = () => within(row()).getByRole('textbox', { name: 'Field' });

  return { user, store, box, name };
}

describe('the field description in the edit table: several lines', () => {
  it('a multiline field without a resize handle, the copy that sets the height follows the text', async () => {
    const { user, box } = await openWith('one\r\ntwo');

    expect(box().tagName).toBe('TEXTAREA');
    expect(box().className).toContain('resize-none');
    expect(box().parentElement!.dataset['copy']).toBe('one\ntwo');
    await user.type(box(), '{Enter}three');
    expect(box().parentElement!.dataset['copy']).toBe('one\ntwo\nthree');
  });

  it('Enter starts a new line and the break reaches the model', async () => {
    const { user, store, box } = await openWith('one');

    await user.type(box(), '{Enter}{Enter}two');
    expect(stored(store)).toEqual(['one\n\ntwo', undefined]);
  });

  it.each(['one\ntwo', 'one\r\ntwo'])(
    'description %j: a visit without typing and an edit of the name keep it, appended text does not glue lines',
    async (description) => {
      const { user, store, box, name } = await openWith(description);

      await user.click(box());
      await user.tab();
      await user.type(name(), '2');
      expect(stored(store)).toEqual([description, undefined]);
      await user.type(box(), '!');
      expect(stored(store)).toEqual(['one\ntwo!', undefined]);
    },
  );

  it('Tab leaves the description for the next element and writes no tab character', async () => {
    const { user, store, box } = await openWith('one');

    await user.click(box());
    await user.tab();
    expect(document.activeElement).not.toBe(box());
    expect(stored(store)).toEqual(['one', undefined]);
  });
});
