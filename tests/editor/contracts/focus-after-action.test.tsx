// The parts that need a browser are in tests/e2e/contracts/focus-after-action.spec.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsBranchProps } from '@/common/types/features/editor/screen/contracts-branch';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import '@/editor/core/contract-commands';
import { EditorProvider } from '@/editor';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, buttonByName } from '@/features/app-context/test-support';
import { ContractsScreen } from '@/features/contracts';
import { createEdge, http, newStore, rowButton } from '@/features/contracts/test-support';
import { ContractsBranch } from '@/features/editor/screen/contracts-branch';
import { initI18n } from '@/i18n';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import type { EditorSnapshot } from '@/editor/core/test-support';
import { createStringField } from '@/model/fixtures-contracts';
import { createNode } from '@/model/fixtures-graph';

vi.mock('@/features/editor/screen/export-host', () => ({ ExportHost: () => null }));
vi.mock('@/features/editor/screen/frame-alerts', () => ({ FrameAlerts: () => null }));

const E1: ContractSelection = { kind: 'edge', edgeId: 'e1' };

let errors: { mock: { calls: unknown[][] } };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  // No scenario may raise a React warning, flushSync and repeated keys included
  const said = errors.mock.calls.map((call) => String(call[0]));

  vi.restoreAllMocks();
  expect(said).toEqual([]);
});

interface Host {
  user: TestUser;
  model: { isBusy: boolean };
  hold: { isOn: boolean };
  redraw(): void;
}

/** `isBusy` and the hold change in place, without a render until `redraw` is called */
async function open(
  store: EditorStore,
  {
    selection = E1,
    language = 'en',
    isStrict = false,
  }: { selection?: ContractSelection; language?: 'en' | 'ru'; isStrict?: boolean } = {},
): Promise<Host> {
  initI18n(language);
  const model = {
    unsavedWork: { setDraftFlusher: vi.fn() },
    isBusy: false,
    leave: vi.fn(),
    project: { manifest: { name: 'P', schemas: [] } },
  };
  const hold = { isOn: false };
  const make = () => {
    const props = {
      model,
      session: {
        store,
        contracts: {},
        schemaId: 'sch_1',
        persistence: { subscribe: () => () => undefined, status: 'saved', save: vi.fn() },
      },
      isAutosaveOn: true,
      onToggleAutosave: vi.fn(),
      selection,
      onSelectionChange: vi.fn(),
      onExit: vi.fn(),
      isReversalHeld: () => hold.isOn,
    } as unknown as ContractsBranchProps;
    const tree = (
      <AppContextProvider value={fakeAppContext()}>
        <EditorProvider store={store}>
          <ContractsBranch {...props} />
        </EditorProvider>
      </AppContextProvider>
    );

    return isStrict ? <StrictMode>{tree}</StrictMode> : tree;
  };

  const view = render(make());

  await screen.findByTestId('contracts-view');
  await waitFor(() => expect(line().textContent).not.toBe(''));

  return { user: userEvent.setup(), model, hold, redraw: () => view.rerender(make()) };
}

function web(records: unknown[]) {
  return newStore(
    [createNode('a', 'client', 'Web App'), createNode('b', 'service', 'API')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    { e1: records as Contract[] },
  );
}

/** The id is the title itself */
function titled(...titles: string[]) {
  return web(
    titles.map((title, i) => http(title, { title, path: `/p${i}`, description: `d${title}` })),
  );
}

function records(store: EditorStore, edgeId = 'e1'): RawRecord[] {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return ((phase.doc as ContractsFile).edges[edgeId] ?? []) as unknown as RawRecord[];
}

function ids(store: EditorStore) {
  return records(store).map((contract) => contract['id']);
}

function line() {
  return screen.getByTestId('frame-status');
}

function undoSaid() {
  return within(line()).queryByRole('button', { name: 'Undo' });
}

function rows() {
  return screen.queryAllByTestId('contract-row');
}

function titleOf(element: Element) {
  return element.getAttribute('aria-label')!.split(',')[0]!;
}

function shown() {
  return rows().map((row) => titleOf(rowButton(row)));
}

function target(title: string) {
  const found = rows().find((row) => titleOf(rowButton(row)) === title);

  if (found === undefined) {
    throw new Error(`no row ${title} in ${shown().join('|')}`);
  }

  return rowButton(found);
}

function inRow(title: string, name: string) {
  return within(target(title).closest('li')!).getByRole('button', { name });
}

function focused(): string {
  const element = document.activeElement as HTMLElement;

  if (element === document.body) {
    return 'BODY';
  }

  if (element.matches('[data-row-key]')) {
    return `row ${titleOf(element)}`;
  }

  if (element.matches('input, textarea')) {
    const label =
      element.getAttribute('aria-label') ?? (element as HTMLInputElement).labels![0]!.textContent;

    return `field ${label} = ${(element as HTMLInputElement).value}`;
  }

  return `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent}`;
}

interface ContractTarget {
  id: string;
  edgeId?: string;
}

function rename(store: EditorStore, { id, edgeId = 'e1' }: ContractTarget, value: string) {
  return store
    .getState()
    .dispatch({ type: 'setContractValue', edgeId, contractId: id, path: ['title'], value });
}

function sheetStep(store: EditorStore) {
  return store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Moved' } });
}

function nodeName(store: EditorStore) {
  return store.getState().schema.nodes[0]!.name;
}

function removeInList(user: TestUser, title: string) {
  return user.click(inRow(title, 'Delete contract'));
}

async function edit(user: TestUser, title: string) {
  await user.click(target(title));
  await user.click(buttonByName('Edit'));
}

function message(id: string, name: string, extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

function queue(e1: unknown[], e2: unknown[]) {
  return newStore(
    [
      createNode('s1', 'service', 'Shop'),
      createNode('q', 'queue', 'Orders'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: e1 as Contract[], e2: e2 as Contract[] },
  );
}

async function merge(store: EditorStore, user: TestUser) {
  await edit(user, 'Old @ orders');
  await user.clear(screen.getByLabelText('Message name'));
  await user.type(screen.getByLabelText('Message name'), 'Paid');
  await user.tab();
  expect(records(store)[0]!['name']).toBe('Paid');
  expect(line().textContent).toMatch(/^The message matched .*Undo$/);
}

describe('"Undo" in the announcement brings the named action back', () => {
  it.each(['list', 'detail'])('B deleted in the: %s', async (from) => {
    const store = titled('A', 'B', 'C');
    const before = records(store)[1];
    const { user } = await open(store);

    if (from === 'list') {
      await removeInList(user, 'B');
    } else {
      await user.click(target('B'));
      await user.click(buttonByName('Delete contract'));
    }

    expect(ids(store)).toEqual(['A', 'C']);
    expect(line().textContent).toBe('Contract deletedUndo');
    await user.click(undoSaid()!);
    expect(shown()).toEqual(['A', 'B', 'C']);
    expect(records(store)[1]).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(undoSaid()).toBeNull();
    expect(line().textContent).toBe('Undone: contracts edit Web App → API');
  });

  it('merge: the message gets its old name back and one step is undone', async () => {
    const store = queue([message('m1', 'Old')], [message('m2', 'Paid')]);
    const { user } = await open(store);

    await merge(store, user);
    await user.click(undoSaid()!);
    expect(records(store)[0]!['name']).toBe('Old');
    expect(records(store, 'e2')[0]!['name']).toBe('Paid');
    expect(undoSaid()).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('the next history step removes the announcement at once', () => {
  interface UndoStep {
    step: (store: EditorStore, user: TestUser) => unknown;
    read: (store: EditorStore) => unknown;
    after: unknown;
  }

  const STEPS: [string, UndoStep][] = [
    [
      'renaming a neighbour',
      {
        step: (store) => act(() => rename(store, { id: 'A' }, 'A2')),
        read: (store) => records(store)[0]!['title'],
        after: 'A2',
      },
    ],
    [
      '"Move down" on the row',
      { step: (_, user) => user.click(inRow('A', 'Move down')), read: ids, after: ['C', 'A'] },
    ],
    [
      'a sheet step',
      { step: (store) => act(() => sheetStep(store)), read: nodeName, after: 'Moved' },
    ],
    [
      'undo',
      {
        step: (_, user) => user.click(screen.getByTestId('btn-undo')),
        read: ids,
        after: ['A', 'B', 'C'],
      },
    ],
    [
      'undo and redo',
      {
        step: async (_, user) => {
          await user.click(screen.getByTestId('btn-undo'));
          await user.click(screen.getByTestId('btn-redo'));
        },
        read: ids,
        after: ['A', 'C'],
      },
    ],
    [
      'undo and redo in one go',
      {
        step: (store) =>
          act(() => {
            store.getState().undo();
            store.getState().redo();
          }),
        read: ids,
        after: ['A', 'C'],
      },
    ],
  ];

  it.each(STEPS)('«Контракт удалён»: %s', async (_name, { step, read, after }) => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    await removeInList(user, 'B');
    expect(undoSaid()).not.toBeNull();
    await step(store, user);
    expect(undoSaid()).toBeNull();
    expect(read(store)).toEqual(after);
  });

  it('merge: editing the description of the same message', async () => {
    const store = queue([message('m1', 'Old')], [message('m2', 'Paid')]);
    const { user } = await open(store);

    await merge(store, user);

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e1',
        contractId: 'm1',
        path: ['description'],
        value: 'new',
      });
    });

    expect(undoSaid()).toBeNull();
    expect(records(store)[0]!['description']).toBe('new');
  });
});

describe('what is not a history step leaves the announcement', () => {
  it.each<[string, (store: EditorStore, user: TestUser) => unknown]>([
    ['the write has finished', (store) => act(() => store.getState().markSaved())],
    ['text in the filter', (_, user) => user.type(screen.getByRole('searchbox'), 'a')],
    ['an arrow key', (_, user) => user.keyboard('{ArrowUp}')],
  ])('%s', async (_name, action) => {
    const store = titled('A', 'B', 'Ca');
    const { user } = await open(store);

    await removeInList(user, 'B');
    await action(store, user);
    expect(line().textContent).toBe('Contract deletedUndo');
    await user.click(undoSaid()!);
    expect(ids(store)).toEqual(['A', 'B', 'Ca']);
  });
});

describe("a late press does not undo someone else's step", () => {
  it.each<[string, (store: EditorStore, host: Host) => void, string]>([
    [
      'a sheet step',
      (store) => {
        sheetStep(store);
      },
      'Moved',
    ],
    [
      'history on hold',
      (_, host) => {
        host.hold.isOn = true;
      },
      'Web App',
    ],
    [
      'busy',
      (_, host) => {
        host.model.isBusy = true;
      },
      'Web App',
    ],
  ])('%s: contract', async (_name, event, name) => {
    const store = titled('A', 'B', 'C');
    const host = await open(store);

    await removeInList(host.user, 'B');
    const late = undoSaid()!;

    act(() => {
      event(store, host);
      late.click();
    });

    expect(ids(store)).toEqual(['A', 'C']);
    expect(nodeName(store)).toBe(name);
    expect(line().textContent).toBe('');
  });

  it.each<[string, (store: EditorStore, host: Host) => void, string]>([
    [
      'a sheet step',
      (store) => {
        sheetStep(store);
      },
      'Moved',
    ],
    [
      'history on hold',
      (_, host) => {
        host.hold.isOn = true;
      },
      'Shop',
    ],
    [
      'busy',
      (_, host) => {
        host.model.isBusy = true;
      },
      'Shop',
    ],
  ])('%s: merge', async (_name, event, _node) => {
    const store = queue([message('m1', 'Old')], [message('m2', 'Paid')]);

    store.getState().dispatch({ type: 'updateNode', id: 's2', patch: { name: 'Bill' } });
    const host = await open(store);

    await merge(store, host.user);
    const late = undoSaid()!;

    act(() => {
      if (_name === 'a sheet step') {
        store.getState().dispatch({ type: 'updateNode', id: 's1', patch: { name: 'Moved' } });
      } else {
        event(store, host);
      }

      late.click();
    });

    expect(records(store)[0]!['name']).toBe('Paid');
    expect(nodeName(store)).toBe(_node);
    expect(line().textContent).toBe('');
  });

  it('busy shows on screen: the announcement button stays silent just like the top bar', async () => {
    const store = titled('A', 'B', 'C');
    const { user, model, redraw } = await open(store);

    await removeInList(user, 'B');
    model.isBusy = true;
    redraw();
    await user.click(undoSaid()!);
    expect(ids(store)).toEqual(['A', 'C']);
    expect(line().textContent).toBe('');
    model.isBusy = false;
    redraw();
    await user.click(screen.getByTestId('btn-undo'));
    expect(ids(store)).toEqual(['A', 'B', 'C']);
  });
});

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

  it.each(Object.keys(FULL) as (keyof typeof FULL)[])('%s, «Изменить»', async (form) => {
    const { user } = await open(one(form));

    await edit(user, 'T1');
    check(FULL[form][3]);
  });

  it('gRPC with an empty method → "Method"', async () => {
    const { user } = await open(one('grpc', { method: '' }));

    await edit(user, 'T1');
    check('Method = ');
  });

  it.each(['row', 'detail'])('HTTP, «Дублировать»: %s', async (from) => {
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

  it('«Готово»', async () => {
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

describe('undo and redo are announced to the screen reader', () => {
  const listen = () => {
    const heard: string[] = [];
    const watch = new MutationObserver((list) => {
      for (const record of list) {
        for (const node of record.addedNodes) {
          heard.push(node.textContent ?? '');
        }
      }
    });

    watch.observe(line(), { childList: true, subtree: true, characterData: true });

    return heard;
  };

  const UNDONE = 'Отменено: правка контрактов ';
  const REDONE = 'Повторено: правка контрактов ';

  it.each(['buttons', 'keys', 'keys in the Russian layout'])('edge: %s', async (how) => {
    const store = titled('A', 'B');

    rename(store, { id: 'A' }, 'A1');
    rename(store, { id: 'B' }, 'B1');
    const { user } = await open(store, { language: 'ru' });

    act(() => target('A1').focus());
    const heard = listen();
    const step = async (kind: 'undo' | 'redo') => {
      if (how === 'buttons') {
        await user.click(screen.getByTestId(`btn-${kind}`));
      } else {
        fireEvent.keyDown(document.activeElement!, {
          key: how === 'keys' ? 'z' : 'я',
          code: 'KeyZ',
          ctrlKey: true,
          shiftKey: kind === 'redo',
        });
      }
    };

    await step('undo');
    expect(records(store).map((contract) => contract['title'])).toEqual(['A1', 'B']);
    await step('undo');
    await step('redo');
    await step('redo');
    expect(records(store).map((contract) => contract['title'])).toEqual(['A1', 'B1']);
    const link = 'Web App → API';

    await waitFor(() =>
      expect(heard).toEqual([UNDONE + link, UNDONE + link, REDONE + link, REDONE + link]),
    );
    expect(screen.getByTestId('contracts-announcement').className).toBe('sr-only');
  });

  it('chain: names the second edge, where the edit was made', async () => {
    const store = queue([message('m1', 'Paid')], [message('m2', 'Paid')]);

    for (const [key, value] of [
      ['from', 'one'],
      ['to', 'two'],
    ] as const) {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'm2',
        path: ['responsibility', key],
        value,
      });
    }

    const { user } = await open(store, {
      language: 'ru',
      selection: { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] },
    });
    const heard = listen();

    for (const id of ['btn-undo', 'btn-undo', 'btn-redo', 'btn-redo']) {
      await user.click(screen.getByTestId(id));
    }

    const link = 'Orders → Billing';

    await waitFor(() => expect(heard).toHaveLength(4));
    expect(heard).toEqual([UNDONE, UNDONE, REDONE, REDONE].map((prefix) => prefix + link));
  });
});

describe('a step that was not performed makes no announcement', () => {
  it.each<[string, (store: EditorStore, host: Host) => void]>([
    [
      'the last step is on the sheet',
      (store) => {
        sheetStep(store);
      },
    ],
    ['history is empty', () => undefined],
    [
      'history on hold',
      (store, host) => {
        rename(store, { id: 'A' }, 'A2');
        host.hold.isOn = true;
      },
    ],
    [
      'busy',
      (store, host) => {
        rename(store, { id: 'A' }, 'A2');
        host.model.isBusy = true;
      },
    ],
  ])('%s', async (_name, prepare) => {
    const store = titled('A', 'B');
    const host = await open(store);

    act(() => prepare(store, host));
    host.redraw();
    const said = line().innerHTML;
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((list) => changes.push(...list));

    watch.observe(line(), { childList: true, subtree: true, characterData: true });
    const { contractsRevision, schemaRevision } = store.getState();

    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
    fireEvent.click(screen.getByTestId('btn-undo'));
    changes.push(...watch.takeRecords());
    await act(() => Promise.resolve());
    expect(changes).toEqual([]);
    expect(line().innerHTML).toBe(said);
    expect(store.getState()).toMatchObject({
      contractsRevision,
      schemaRevision,
    });
  });
});

describe('undo removed the open contract', () => {
  interface FilterCase {
    titles: string[];
    filter: string;
    focus: string;
  }

  it.each<[string, FilterCase]>([
    ['no filter', { titles: ['A'], filter: '', focus: 'row A' }],
    [
      'the filter hides the others',
      { titles: ['A', 'B'], filter: 'zz', focus: 'field Filter = zz' },
    ],
    ['no contracts left', { titles: [], filter: '', focus: 'BUTTON Add contract' }],
  ])('%s', async (_name, { titles, filter, focus }) => {
    const store = titled(...titles);
    const { user } = await open(store);

    if (filter !== '') {
      await user.type(screen.getByRole('searchbox'), filter);
    }

    await user.click(buttonByName('Add contract'));
    expect(ids(store)).toHaveLength(titles.length + 1);
    const heard: string[] = [];
    const watch = new MutationObserver((list) =>
      list.forEach((record) =>
        record.addedNodes.forEach((node) => heard.push(node.textContent ?? '')),
      ),
    );

    watch.observe(line(), { childList: true, subtree: true });
    await user.click(screen.getByTestId('btn-undo'));
    await waitFor(() => expect(heard).toEqual(['Contract deleted']));
    expect(line().textContent).toBe('Contract deleted');
    expect(focused()).toBe(focus);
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

describe('the entry is announced after the action and does not overwrite it', () => {
  /** A click in the same commit, before the deferred effect of the entry */
  const early = (isClick: boolean) => {
    let isDone = false;

    return function Early() {
      useLayoutEffect(() => {
        const del = document.querySelector<HTMLElement>('[aria-label="Delete contract"]');

        if (!isClick || isDone || del === null) {
          return;
        }

        isDone = true;
        del.click();
      });

      return null;
    };
  };

  it.each([
    [true, 'Contract deletedUndo'],
    [false, 'List opened: 1 contract'],
  ])('deletes before the effect: %s → %s', async (isClick, text) => {
    initI18n('en');
    const store = titled('A');
    const Early = early(isClick);

    render(
      <ContractsScreen
        store={store}
        selection={E1}
        onSelectionChange={vi.fn()}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        renderFrame={(parts) => (
          <>
            <span data-testid="frame-status">{parts.status}</span>
            {parts.content}
            <Early />
          </>
        )}
      />,
    );
    await waitFor(() => expect(screen.queryByTestId('contracts-view')).not.toBeNull());
    await waitFor(() => expect(line().textContent).toBe(text));
    expect(ids(store)).toEqual(isClick ? [] : ['A']);

    if (!isClick) {
      return;
    }

    fireEvent.click(undoSaid()!);
    expect(ids(store)).toEqual(['A']);
  });
});

function loadResult(hasDoc: boolean): Parameters<EditorSnapshot['settleContractsLoad']>[1] {
  if (hasDoc) {
    return {
      kind: 'doc',
      doc: { formatVersion: 1, schemaId: 'sch_1', edges: { e1: [http('A')] } },
    };
  }

  return { kind: 'blocked', block: { code: 'missing', expected: 1 } as never };
}

describe('the entry announcement is not lost', () => {
  it.each([false, true])('detail, list, detail in a row (StrictMode: %s)', async (isStrict) => {
    const store = titled('A', 'B');
    const { user } = await open(store, { isStrict });

    expect(line().textContent).toBe('List opened: 2 contracts');

    for (let i = 0; i < 2; i++) {
      await user.click(target('A'));
      expect(line().textContent).toBe('Contract opened: A');
      await user.keyboard('{Escape}');
      expect(line().textContent).toBe('List opened: 2 contracts');
    }

    fireEvent.click(target('B'));
    fireEvent.click(buttonByName('Back to list'));
    fireEvent.click(target('A'));
    expect(line().textContent).toBe('Contract opened: A');
  });

  it('entering while an announcement with a button is up, and after it has gone', async () => {
    const store = titled('A', 'B', 'C');
    const { user } = await open(store);

    await removeInList(user, 'B');
    await user.click(target('A'));
    expect(line().textContent).toBe('Contract opened: A');
    await user.keyboard('{Escape}');
    await removeInList(user, 'C');

    act(() => {
      sheetStep(store);
    });

    expect(line().textContent).toBe('');
    await user.click(target('A'));
    expect(line().textContent).toBe('Contract opened: A');
  });

  it('after reading from disk again', async () => {
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { code: 'corrupt', detail: 'x' } as never,
    );

    initI18n('en');
    const load = (hasDoc: boolean) => {
      const token = store.getState().beginContractsLoad();

      store.getState().settleContractsLoad(token, loadResult(hasDoc));
    };

    render(
      <ContractsScreen
        store={store}
        selection={E1}
        onSelectionChange={vi.fn()}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        renderFrame={(parts) => (
          <>
            <span data-testid="frame-status">{parts.status}</span>
            {parts.content}
          </>
        )}
      />,
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /try again|retry/i }));
    act(() => load(false));
    expect(line().textContent).toBe('The contracts file still could not be read');
    // The read ends before the wait is shown
    act(() => load(true));
    await waitFor(() => expect(line().textContent).toBe('List opened: 1 contract'));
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
