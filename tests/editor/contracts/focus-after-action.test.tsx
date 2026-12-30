// Where the focus goes after "Delete contract", with duplicate ids too, and after a refused command.
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import '@/editor/core/contract-commands';
import { buttonByName } from '@/features/app-context/test-support';
import { http, rowButton } from '@/features/contracts/test-support';
import type { TestUser } from '@/features/app-context/test-support';
import {
  open,
  web,
  titled,
  records,
  ids,
  line,
  undoSaid,
  rows,
  shown,
  target,
  focused,
  message,
  queue,
  watchScreenErrors,
} from './focus-screen';

vi.mock('@/features/editor/screen/export-host', () => ({ ExportHost: () => null }));
vi.mock('@/features/editor/screen/frame-alerts', () => ({ FrameAlerts: () => null }));

watchScreenErrors();

describe('focus after "Delete contract" in the detail view', () => {
  interface FocusCase {
    titles: string[];
    filter: string;
    title: string;
    focus: string;
    left: string[];
  }

  const FOCUS_CASES: FocusCase[] = [
    { titles: ['A', 'B', 'C'], filter: '', title: 'B', focus: 'row C', left: ['A'] },
    { titles: ['A', 'B', 'C'], filter: '', title: 'C', focus: 'row B', left: ['A'] },
    {
      titles: ['Login', 'Users', 'Logout'],
      filter: 'log',
      title: 'Login',
      focus: 'row Logout',
      left: ['Users'],
    },
    // A hidden row above the removed one does not move the place
    {
      titles: ['Users', 'Login', 'Logout', 'Logs'],
      filter: 'log',
      title: 'Login',
      focus: 'row Logout',
      left: ['Users', 'Logs'],
    },
    {
      titles: ['Login', 'Users', 'Orders'],
      filter: 'login',
      title: 'Login',
      focus: 'field Filter = login',
      left: ['Users', 'Orders'],
    },
    { titles: ['A'], filter: '', title: 'A', focus: 'BUTTON Add contract', left: [] },
  ];

  for (const { titles, filter, title, focus, left } of FOCUS_CASES) {
    it(`${JSON.stringify(titles)}, filter "${filter}", ${title} → ${focus}`, async () => {
      const store = titled(...titles);
      const { user } = await open(store);

      if (filter !== '') {
        await user.type(screen.getByRole('searchbox'), filter);
      }

      await user.click(target(title));
      await user.click(buttonByName('Delete contract'));
      expect(focused()).toBe(focus);
      expect(within(line()).getAllByTestId('contracts-announcement')).toHaveLength(1);
      expect(line().textContent).toBe('Contract deletedUndo');

      if (focus.startsWith('row')) {
        await user.keyboard('{Delete}');
      }

      expect(ids(store)).toEqual(left);
    });
  }

  it('hidden by the filter and opened with "›": the next visible one in the full list', async () => {
    const store = titled('Login', 'Users', 'Logout', 'Orders');
    const { user } = await open(store);

    await user.type(screen.getByRole('searchbox'), 'log');
    await user.click(target('Login'));
    await user.click(buttonByName('Next contract'));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Users');
    await user.click(buttonByName('Delete contract'));
    expect(focused()).toBe('row Logout');
    await user.keyboard('{Delete}');
    expect(ids(store)).toEqual(['Login', 'Orders']);
  });

  it('the last one and hidden: focus goes to the last visible one', async () => {
    const store = titled('Login', 'Logout', 'Users');
    const { user } = await open(store);

    await user.type(screen.getByRole('searchbox'), 'log');
    await user.click(target('Logout'));
    await user.click(buttonByName('Next contract'));
    await user.click(buttonByName('Delete contract'));
    expect(focused()).toBe('row Logout');
  });

  it('queue: the place is taken from what is shown, not from the file', async () => {
    const back = { direction: 'backward' };
    const store = queue([message('F1', 'F1'), message('B1', 'B1', back), message('F2', 'F2')], []);
    const { user } = await open(store);

    expect(shown()).toEqual(['F1 @ orders', 'F2 @ orders', 'B1 @ orders']);
    await user.click(target('F2 @ orders'));
    await user.click(buttonByName('Delete contract'));
    expect(focused()).toBe('row B1 @ orders');
    await user.keyboard('{Delete}');
    expect(ids(store)).toEqual(['F1']);
  });

  it.each([
    ['no id', [http('A', { title: 'A' }), { form: 'http', title: 'N', path: '/n' }], 'row N'],
  ])('neighbouring record %s: it gets the focus', async (_name, file, focus) => {
    const store = web(file);
    const { user } = await open(store);

    await user.click(rowButton(rows()[0]!));
    await user.click(buttonByName('Delete contract'));
    expect(focused()).toBe(focus);
  });
});

describe('duplicate contract id: deleting from the detail view leads to the list', () => {
  const UNDONE = 'Undone: contracts edit Web App → API';
  const REDONE = 'Redone: contracts edit Web App → API';
  const twins = (...others: string[]) =>
    web([
      http('x', { title: 'One' }),
      http('x', { title: 'Two' }),
      ...others.map((title) => http(title, { title })),
    ]);
  const titles = (store: EditorStore) => records(store).map((contract) => contract['title']);
  const level = () => screen.getByTestId('contracts-view').dataset['level'];
  const removeFromDetail = async (user: TestUser, title: string) => {
    await user.click(target(title));
    await user.click(buttonByName('Delete contract'));
  };

  it('focuses the row that moved in, a second Enter deletes nothing, undo and redo are announced', async () => {
    const store = twins('Z');
    const { user } = await open(store);

    await user.click(target('One'));
    act(() => buttonByName('Delete contract').focus());
    await user.keyboard('{Enter}');
    expect(level()).toBe('list');
    expect(focused()).toBe('row Two');
    expect(line().textContent).toBe('Contract deletedUndo');
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['Two', 'Z']);
    await user.click(screen.getByTestId('btn-undo'));
    expect(titles(store)).toEqual(['One', 'Two', 'Z']);
    expect(line().textContent).toBe(UNDONE);
    await user.click(screen.getByTestId('btn-redo'));
    expect(titles(store)).toEqual(['Two', 'Z']);
    expect(line().textContent).toBe(REDONE);
  });

  it('then undoing the creation: "Contract deleted" with no button, focus on the first row', async () => {
    const store = twins();
    const { user } = await open(store);

    await removeFromDetail(user, 'One');
    expect(focused()).toBe('row Two');
    await user.click(buttonByName('Add contract'));
    expect(level()).toBe('detail');
    await user.click(screen.getByTestId('btn-undo'));
    expect(level()).toBe('list');
    expect(line().textContent).toBe('Contract deleted');
    expect(focused()).toBe('row Two');
  });

  it('both deleted from the detail view one after the other: "Add contract"', async () => {
    const store = twins();
    const { user } = await open(store);

    await removeFromDetail(user, 'One');
    expect(level()).toBe('list');
    await removeFromDetail(user, 'Two');
    expect(titles(store)).toEqual([]);
    expect(level()).toBe('list');
    expect(focused()).toBe('BUTTON Add contract');
    expect(line().textContent).toBe('Contract deletedUndo');
  });

  it('under a filter that hides the second record: the next visible one', async () => {
    const store = web([
      http('x', { title: 'Login' }),
      http('x', { title: 'Users' }),
      http('z', { title: 'Logout' }),
      http('w', { title: 'Logs' }),
    ]);
    const { user } = await open(store);

    await user.type(screen.getByRole('searchbox'), 'log');
    await removeFromDetail(user, 'Login');
    expect(level()).toBe('list');
    expect(shown()).toEqual(['Logout', 'Logs']);
    expect(focused()).toBe('row Logout');
  });

  it('"Undo" in the announcement at once: the record is back in its place and focused', async () => {
    const store = twins('Z');
    const { user } = await open(store);

    await removeFromDetail(user, 'One');
    act(() => undoSaid()!.focus());
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['One', 'Two', 'Z']);
    expect(level()).toBe('list');
    expect(focused()).toBe('row One');
    expect(line().textContent).toBe(UNDONE);
  });

  it('refused command: the detail view and the focus stay; a later delete works as usual', async () => {
    const store = twins();
    const { user } = await open(store);

    await user.click(target('One'));
    const real = store.getState().dispatch;

    act(() => store.setState({ dispatch: (() => ({ ok: false, code: 'invalid_path' })) as never }));
    const del = buttonByName('Delete contract');

    await user.click(del);
    expect(level()).toBe('detail');
    expect(document.activeElement).toBe(del);
    expect(titles(store)).toEqual(['One', 'Two']);
    expect(undoSaid()).toBeNull();
    act(() => store.setState({ dispatch: real }));
    // A refusal left no trace: the return to the list is announced
    await user.click(buttonByName('Back to list'));
    expect(line().textContent).toBe('List opened: 2 contracts');
    await removeFromDetail(user, 'One');
    expect(focused()).toBe('row Two');
  });
});

it('refused command: the detail view and the focus stay, the next delete is announced as usual', async () => {
  const store = titled('A');
  const { user } = await open(store);

  await user.click(buttonByName('Add contract'));
  await user.click(buttonByName('Done'));
  const count = ids(store).length;
  const real = store.getState().dispatch;

  act(() => store.setState({ dispatch: (() => ({ ok: false, code: 'invalid_path' })) as never }));
  const del = buttonByName('Delete contract');

  await user.click(del);
  expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
  expect(document.activeElement).toBe(del);
  expect(ids(store)).toHaveLength(count);
  expect(undoSaid()).toBeNull();
  expect(line().textContent).not.toMatch(/deleted|Undone|^$/);
  act(() => store.setState({ dispatch: real }));
  await user.click(screen.getByTestId('btn-undo'));
  expect(ids(store)).toEqual(['A']);
  expect(line().textContent).toBe('Contract deleted');
  expect(focused()).toBe('row A');
});
