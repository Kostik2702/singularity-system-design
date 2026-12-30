// Focus inside the contract form: entering edit mode, deleting a part, the end of a list, auto-repeat.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import '@/editor/core/contract-commands';
import { buttonByName } from '@/features/app-context/test-support';
import { createEdge, http, newStore, rowButton } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import { createStringField } from '@/model/fixtures-contracts';
import { createNode } from '@/model/fixtures-graph';
import {
  open,
  web,
  titled,
  records,
  ids,
  undoSaid,
  rows,
  target,
  inRow,
  focused,
  rename,
  removeInList,
  edit,
  message,
  queue,
  merge,
  watchScreenErrors,
} from './focus-screen';

vi.mock('@/features/editor/screen/export-host', () => ({ ExportHost: () => null }));
vi.mock('@/features/editor/screen/frame-alerts', () => ({ FrameAlerts: () => null }));

watchScreenErrors();

describe('entering edit mode focuses the first required text field', () => {
  const FULL = {
    http: ['client', 'service', { method: 'GET', path: '/x' }, 'Path = /x'],
    grpc: ['client', 'service', { service: 'S', method: 'M', call: 'unary' }, 'Service = S'],
    websocket: [
      'client',
      'service',
      { path: '/ws', message: { name: 'hi', direction: 'forward' } },
      'First message = hi',
    ],
    async: ['service', 'service', { name: 'N', direction: 'forward' }, 'Message name = N'],
    data: ['service', 'database', { operation: 'read', object: 'O' }, 'Data object = O'],
    generic: ['service', 'service', { operation: 'Op' }, 'Operation name = Op'],
  } as const;
  const one = (form: keyof typeof FULL, extra: RawRecord = {}) => {
    const [from, to, content] = FULL[form];

    return newStore(
      [createNode('a', from, 'A'), createNode('b', to, 'B')],
      [createEdge({ id: 'e1', type: form, from: 'a', to: 'b' })],
      {
        e1: [{ id: 'c1', form, title: 'T1', ...content, ...extra } as unknown as Contract],
      },
    );
  };

  const check = (field: string) => {
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
    expect(focused()).toBe(`field ${field}`);
    expect(screen.queryByRole('listbox')).toBeNull();
  };

  it.each(Object.keys(FULL) as (keyof typeof FULL)[])('%s, "Edit"', async (form) => {
    const { user } = await open(one(form));

    await edit(user, 'T1');
    check(FULL[form][3]);
  });

  it('gRPC with an empty method → "Method"', async () => {
    const { user } = await open(one('grpc', { method: '' }));

    await edit(user, 'T1');
    check('Method = ');
  });

  it.each(['row', 'detail'])('HTTP, "Duplicate": %s', async (from) => {
    const store = one('http');
    const { user } = await open(store);

    if (from === 'row') {
      await user.click(inRow('T1', 'Duplicate'));
    } else {
      await user.click(target('T1'));
      await user.click(buttonByName('Duplicate'));
    }

    expect(records(store)).toHaveLength(2);
    check('Path = /x');
  });

  it('HTTP, "›" and "‹" in edit mode', async () => {
    const { user } = await open(titled('A', 'B'));

    await edit(user, 'A');
    await user.click(buttonByName('Next contract'));
    check('Path = /p1');
    await user.click(buttonByName('Previous contract'));
    check('Path = /p0');
  });

  it('queue, "Add message" and a reply in the dialog → "Message name"', async () => {
    const store = queue([], [message('m2', 'Paid')]);
    const { user } = await open(store);

    await user.click(buttonByName('Add message'));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('radio', { name: /New message/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(records(store)).toHaveLength(1);
    check('Message name = ');
  });
});

describe('outside edit mode the focus is on the heading', () => {
  const soap = { id: 'u', form: 'soap', title: 'Soap' };

  it('"Done"', async () => {
    const { user } = await open(titled('A'));

    await edit(user, 'A');
    await user.click(buttonByName('Done'));
    expect(focused()).toBe('H2 A');
  });

  it('read mode, "›"', async () => {
    const { user } = await open(titled('A', 'B'));

    await user.click(target('A'));
    await user.click(buttonByName('Next contract'));
    expect(focused()).toBe('H2 B');
  });

  it('edit mode, "›" to an unknown form', async () => {
    const { user } = await open(web([http('A', { title: 'A' }), soap]));

    await edit(user, 'A');
    await user.click(buttonByName('Next contract'));
    expect(focused()).toMatch(/^H2 /);
    expect(screen.getByRole('heading', { level: 2 })).toBe(document.activeElement);
    expect(screen.queryByLabelText('Path')).toBeNull();
  });

  it('reading an unknown form, "Duplicate"', async () => {
    const store = web([soap]);
    const { user } = await open(store);

    await user.click(rowButton(rows()[0]!));
    await user.click(buttonByName('Duplicate'));
    expect(records(store)).toHaveLength(2);
    expect(focused()).toMatch(/^H2 /);
  });
});

function names(list: unknown) {
  return (list as RawRecord[]).map((field) => field['name']);
}

function block(path: string, scope: ParentNode = document) {
  return scope.querySelector<HTMLElement>(`[data-block="${path}"], [data-parts="${path}"]`)!;
}

describe('focus after "Delete" on a part of the form', () => {
  const level = () => screen.getByTestId('contracts-view').dataset['level'];

  for (const { all, gone, focus, after } of [
    { all: ['x', 'y', 'z'], gone: 'y', focus: 'field Field = z', after: 'detail' },
    { all: ['x', 'y'], gone: 'y', focus: 'field Field = x', after: 'detail' },
    { all: ['x'], gone: 'x', focus: 'BUTTON Add field: Request body', after: 'list' },
  ]) {
    it(`fields ${JSON.stringify(all)}, deleted ${gone} → ${focus}, Esc: ${after}`, async () => {
      const store = web([http('A', { title: 'A', body: all.map(createStringField) })]);
      const { user } = await open(store);

      await edit(user, 'A');
      await user.click(buttonByName(`Delete field ${gone}`));
      expect(focused()).toBe(focus);
      await user.keyboard('{Escape}');
      expect(level()).toBe(after);

      if (after === 'detail') {
        await user.click(buttonByName('Done'));
      }

      expect(names(records(store)[0]!['body'] ?? [])).toEqual(all.filter((name) => name !== gone));
    });
  }

  it('HTTP responses: the code of the next one', async () => {
    const responses = [
      { id: 'r1', status: 200 },
      { id: 'r2', status: 401 },
    ];
    const { user } = await open(web([http('A', { title: 'A', responses })]));

    await edit(user, 'A');
    await user.click(buttonByName('Delete response: Response 1'));
    expect(focused()).toBe('field Code = 401');
    await user.keyboard('{Escape}');
    expect(level()).toBe('detail');
  });

  it('gRPC errors: the closed "Status" list of the next one; a held Enter does not open it', async () => {
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
      {
        e1: [
          {
            id: 'c',
            form: 'grpc',
            title: 'T',
            service: 'S',
            method: 'M',
            call: 'unary',
            errors: [
              { id: 'n', status: 'NOT_FOUND' },
              { id: 'i', status: 'INTERNAL' },
            ],
          } as unknown as Contract,
        ],
      },
    );
    const { user } = await open(store);

    await edit(user, 'T');
    act(() => buttonByName('Delete error: Error 1').focus());
    await user.keyboard('{Enter>5/}');
    const status = screen.getByRole('combobox', { name: 'Status' });

    expect(document.activeElement).toBe(status);
    expect(status.textContent).toContain('INTERNAL');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(records(store)[0]!['errors']).toHaveLength(1);
    await user.keyboard('{Escape}');
    expect(level()).toBe('detail');
    // Control: a single Enter does open the list
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('listbox')).not.toBeNull();
  });

  it('field inside the second response: the next one of that response, not of its neighbour', async () => {
    const responses = [
      { id: 'r1', status: 200, body: [createStringField('p'), createStringField('q')] },
      { id: 'r2', status: 401, body: [createStringField('a'), createStringField('b')] },
    ];
    const { user } = await open(web([http('A', { title: 'A', responses })]));

    await edit(user, 'A');
    await user.click(buttonByName('Delete field a'));
    expect(focused()).toBe('field Field = b');
    await user.click(buttonByName('Delete field b'));
    const card = screen.getByRole('group', { name: 'Response 2' });

    expect(card.contains(document.activeElement)).toBe(true);
    expect(focused()).toBe('BUTTON Add field: Response body');
  });

  it('a field of a WebSocket message and of the reply to it', async () => {
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'websocket', from: 'a', to: 'b' })],
      {
        e1: [
          {
            id: 'c',
            form: 'websocket',
            title: 'T',
            path: '/ws',
            message: {
              name: 'hi',
              direction: 'forward',
              fields: [createStringField('m1'), createStringField('m2')],
            },
            replies: [
              {
                id: 'p1',
                name: 'R1',
                direction: 'backward',
                fields: [createStringField('z'), createStringField('w')],
              },
              { id: 'p2', name: 'R2', direction: 'backward' },
            ],
          } as unknown as Contract,
        ],
      },
    );
    const { user } = await open(store);

    await edit(user, 'T');
    await user.click(buttonByName('Delete field m2'));
    expect(focused()).toBe('field Field = m1');
    await user.click(buttonByName('Delete field z'));
    expect(focused()).toBe('field Field = w');
    await user.click(buttonByName('Delete reply: Reply 1'));
    expect(focused()).toBe('field Message name = R2');
    await user.click(buttonByName('Delete reply: Reply 1'));
    expect(focused()).toBe('BUTTON Add reply');
  });

  it('refused command: focus stays on the same button, the draft and the parts are intact', async () => {
    const store = web([
      http('A', { title: 'A', body: [createStringField('x'), createStringField('y')] }),
    ]);
    const { user } = await open(store);

    await edit(user, 'A');
    const real = store.getState().dispatch;

    act(() => store.setState({ dispatch: (() => ({ ok: false, code: 'invalid_path' })) as never }));
    const del = buttonByName('Delete field x');

    await user.click(del);
    expect(document.activeElement).toBe(del);
    expect(names(records(store)[0]!['body'])).toEqual(['x', 'y']);
    act(() => store.setState({ dispatch: real }));
  });
});

describe('list end: aria-disabled, focus stays on the same button, a second press adds no step', () => {
  const move = async (store: EditorStore, user: TestUser, find: () => HTMLElement) => {
    act(() => find().focus());
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(find());
    const revision = store.getState().contractsRevision;

    expect(find().getAttribute('aria-disabled')).toBe('true');
    expect((find() as HTMLButtonElement).disabled).toBe(false);

    for (const press of [
      () => user.keyboard('{Enter}'),
      () => user.keyboard(' '),
      () => user.click(find()),
    ]) {
      await press();
      expect(store.getState().contractsRevision).toBe(revision);
      expect(document.activeElement).toBe(find());
    }

    act(() => store.getState().undo());
    expect(store.getState().canUndo).toBe(false);
  };

  it('block fields, "Move up"', async () => {
    const store = web([http('A', { title: 'A', body: ['x', 'y', 'z'].map(createStringField) })]);
    const { user } = await open(store);

    await edit(user, 'A');
    await move(store, user, () =>
      within(buttonByName('Delete field y').closest('tr')!).getByRole('button', {
        name: 'Move up',
      }),
    );
  });

  it('response cards, "Move down"', async () => {
    const responses = [200, 401, 500].map((status) => ({ id: `r${status}`, status }));
    const store = web([http('A', { title: 'A', responses })]);
    const { user } = await open(store);

    await edit(user, 'A');
    await move(
      store,
      user,
      () =>
        within(
          screen.getByDisplayValue('401').closest<HTMLElement>('[role="group"]')!,
        ).getAllByRole('button', { name: 'Move down' })[0]!,
    );
  });

  it('list rows, "Move down"', async () => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    await move(store, user, () => inRow('B', 'Move down'));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
  });

  it('a press at the list end keeps the draft of the queue message name', async () => {
    const store = queue(
      [message('m1', 'Old', { payload: [createStringField('x'), createStringField('y')] })],
      [],
    );
    const { user } = await open(store);

    await edit(user, 'Old @ orders');
    await user.type(screen.getByLabelText('Message name'), 'er');
    const first = buttonByName('Delete field x').closest('tr')!;

    await user.click(within(first).getByRole('button', { name: 'Move up' }));
    expect(screen.getByLabelText<HTMLInputElement>('Message name').value).toBe('Older');
    await waitFor(() => expect(records(store)[0]!['name']).toBe('Older'));
    expect(names(records(store)[0]!['payload'])).toEqual(['x', 'y']);
  });
});

it('duplicate part id: focus goes by position, a move keeps it on the same button', async () => {
  const responses = [
    { id: 'r', status: 200 },
    { id: 'r', status: 500 },
    { id: 'z', status: 404 },
  ];
  const store = web([http('A', { title: 'A', responses })]);
  const { user } = await open(store);

  await edit(user, 'A');
  await user.click(buttonByName('Delete response: Response 1'));
  expect(focused()).toBe('field Code = 500');
  await user.click(
    within(screen.getByRole('group', { name: 'Response 1' })).getAllByRole('button', {
      name: 'Move down',
    })[0]!,
  );
  expect(
    (records(store)[0]!['responses'] as RawRecord[]).map((response) => response['status']),
  ).toEqual([404, 500]);
  const second = screen.getByRole('group', { name: 'Response 2' });

  expect(within(second).getByDisplayValue('500')).not.toBeNull();
  expect(second.contains(document.activeElement)).toBe(true);
  expect(focused()).toBe('BUTTON Move down');
});

describe('focus is neither taken away nor lost', () => {
  const GONE = 6100;

  it('the user moved to another field and a different contract changed', async () => {
    const store = titled('A', 'B');
    const { user } = await open(store);

    await edit(user, 'A');
    await user.click(screen.getByLabelText('Behavior'));

    act(() => {
      rename(store, { id: 'B' }, 'B2');
    });

    act(() => {
      store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n') });
    });

    expect(focused()).toBe('field Behavior = dA');
  });

  it('in the filter field while the announcement went away by itself', async () => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(inRow('B', 'Delete contract'));
    act(() => screen.getByRole('searchbox').focus());

    act(() => {
      vi.advanceTimersByTime(GONE);
    });

    expect(undoSaid()).toBeNull();
    expect(focused()).toBe('field Filter = ');
    void user;
  });

  it('"Undo" pressed from the keyboard: row B', async () => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    await removeInList(user, 'B');
    act(() => undoSaid()!.focus());
    await user.keyboard('{Enter}');
    expect(focused()).toBe('row B');
  });

  it('focus on "Undo" when 6 seconds pass: the first row', async () => {
    const store = titled('A', 'B', 'C');

    await open(store);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(inRow('B', 'Delete contract'));
    act(() => undoSaid()!.focus());

    act(() => {
      vi.advanceTimersByTime(5900);
    });

    expect(undoSaid()).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(undoSaid()).toBeNull();
    expect(focused()).toBe('row A');
  });

  it.each<[string, string, string]>([
    ['the restored row is hidden', 'c', 'row C'],
    ['all rows are hidden', 'zz', 'field Filter = zz'],
  ])('"Undo" under a filter: %s', async (_name, filter, focus) => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    await removeInList(user, 'B');
    await user.type(screen.getByRole('searchbox'), filter);
    act(() => undoSaid()!.focus());
    await user.keyboard('{Enter}');
    expect(ids(store)).toEqual(['A', 'B', 'C']);
    expect(focused()).toBe(focus);
  });

  it('in the detail view a merge announcement left with focus on its button: the heading', async () => {
    const store = queue([message('m1', 'Old')], [message('m2', 'Paid')]);
    const { user } = await open(store);

    await merge(store, user);
    act(() => undoSaid()!.focus());
    await user.keyboard('{Enter}');
    expect(focused()).toBe('H2 Old @ orders');
  });
});

it('auto-repeat: "Add" and the delete button; a single Enter or space works', async () => {
  const store = web([http('A', { title: 'A', body: [createStringField('x')] })]);
  const { user } = await open(store);

  await edit(user, 'A');
  act(() => buttonByName('Delete field x').focus());
  await user.keyboard('{Enter>5/}');
  expect(records(store)[0]!['body'] ?? []).toEqual([]);
  expect(focused()).toBe('BUTTON Add field: Request body');
  await user.keyboard('{Enter}');
  expect(records(store)[0]!['body']).toHaveLength(1);
  expect(focused()).toBe('field Field = ');
  act(() => buttonByName('Add field: Request body').focus());
  await user.keyboard(' ');
  expect(records(store)[0]!['body']).toHaveLength(2);
  expect(block('body').contains(document.activeElement)).toBe(true);
});
