// The part of the scenarios that needs a browser is in tests/e2e/contracts/list-filter-focus.spec.ts.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFrameParts } from '@/common/types/features/contracts/contracts-screen';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { ContractsScreen } from '@/features/contracts';
import { createEdge, focusRow, http, newStore, rowButton } from '@/features/contracts/test-support';
import { initI18n } from '@/i18n';
import type { TestUser } from '@/features/app-context/test-support';
import { buttonByName } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';

afterEach(cleanup);

const E1 = { kind: 'edge', edgeId: 'e1' } as const;

function frame({ trail, content, status }: ContractsFrameParts) {
  return (
    <div>
      <nav aria-label="trail">
        {trail.map((item, i) => (
          <button key={i} type="button" data-crumb={i} onClick={item.onActivate}>
            {item.label}
          </button>
        ))}
      </nav>
      <div role="status">{status}</div>
      {content}
    </div>
  );
}

function open(
  store: EditorStore,
  onStartOver: () => Promise<{ copy: string | null } | null> = () => Promise.resolve(null),
) {
  initI18n('en');
  Element.prototype.scrollIntoView = vi.fn();
  const onExit = vi.fn();

  render(
    <ContractsScreen
      store={store}
      selection={E1}
      onSelectionChange={vi.fn()}
      onExit={onExit}
      onRetry={vi.fn()}
      onStartOver={onStartOver}
      renderFrame={frame}
    />,
  );

  return { onExit };
}

function web(records: Contract[]) {
  return newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: records,
    },
  );
}

/** The id is the title itself, so no path holds the searched text */
function titled(...titles: string[]) {
  return web(titles.map((title, i) => http(title, { title, path: `/p${i}`, example: '{"a":1}' })));
}

function records(store: EditorStore) {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return ((phase.doc as ContractsFile).edges['e1'] ?? []) as { id?: string; title?: string }[];
}

function ids(store: EditorStore) {
  return records(store).map((record) => record.id);
}

function rows() {
  return screen.queryAllByTestId('contract-row');
}

function shown() {
  return rows().map((row) => rowButton(row).getAttribute('aria-label')!.split(',')[0]);
}

function target(title: string) {
  const found = rows().find(
    (row) => rowButton(row).getAttribute('aria-label')!.split(',')[0] === title,
  );

  if (found === undefined) {
    throw new Error(`no row ${title} in ${shown().join('|')}`);
  }

  return rowButton(found);
}

function field() {
  return screen.getByLabelText<HTMLInputElement>('Filter');
}

/** In words, so that a failure can be read */
function focused(): string {
  const element = document.activeElement as HTMLElement;

  if (element === document.body) {
    return 'BODY';
  }

  if (element.matches('[data-row-key]')) {
    return `row ${element.getAttribute('aria-label')!.split(',')[0]}`;
  }

  if (element.matches('input, textarea')) {
    return `field ${(element as HTMLInputElement).labels![0]!.textContent}`;
  }

  return `${element.tagName} ${element.textContent}`;
}

async function start(store: EditorStore, filter = ''): Promise<TestUser> {
  const user = userEvent.setup();

  open(store);
  await focusRow((await screen.findAllByTestId('contract-row'))[0]!);

  if (filter !== '') {
    await user.type(field(), filter);
  }

  return user;
}

async function remove(user: TestUser, title: string, how: string): Promise<void> {
  if (how === 'button') {
    const item = target(title).closest('li')!;

    await user.click(within(item).getByRole('button', { name: 'Delete contract' }));

    return;
  }

  act(() => target(title).focus());
  await user.keyboard(`{${how}}`);
}

describe('after deletion under a filter focus is on the neighbouring visible row', () => {
  const FIVE = ['Login', 'Refund', 'Logout', 'Orders', 'Logs'];

  it.each([
    ['Login', 'Delete', 'Logout'],
    ['Logout', 'button', 'Logs'],
    ['Logs', 'Backspace', 'Logout'],
  ])('%s, %s -> %s', async (title, how, next) => {
    const store = titled(...FIVE);
    const user = await start(store, 'log');

    expect(shown()).toEqual(['Login', 'Logout', 'Logs']);
    await remove(user, title, how);
    expect(focused()).toBe(`row ${next}`);
    expect(ids(store)).toEqual(FIVE.filter((otherTitle) => otherTitle !== title));
  });

  it('a hidden row above the deleted one does not shift the place: it counts visible rows', async () => {
    const store = titled('Refund', 'Login', 'Logout', 'Logs');
    const user = await start(store, 'log');

    await remove(user, 'Login', 'Delete');
    expect(shown()).toEqual(['Logout', 'Logs']);
    expect(focused()).toBe('row Logout');
  });

  it('queue: the neighbour is taken in display order, not file order', async () => {
    const message = (id: string, direction: string) =>
      ({ id, form: 'async', name: id, channel: 'orders', direction }) as Contract;
    const store = newStore(
      [createNode('s', 'service', 'S'), createNode('q', 'queue', 'Q')],
      [createEdge({ id: 'e1', type: 'async', from: 's', to: 'q' })],
      { e1: [message('LogA', 'forward'), message('LogB', 'backward'), message('LogC', 'forward')] },
    );
    const user = await start(store, 'log');

    expect(shown()).toEqual(['LogA @ orders', 'LogC @ orders', 'LogB @ orders']);
    await remove(user, 'LogA @ orders', 'Delete');
    expect(focused()).toBe('row LogC @ orders');
    expect(ids(store)).toEqual(['LogB', 'LogC']);
  });
});

describe('no visible rows left: focus is in the filter field and stays while the filter is erased', () => {
  it.each([
    ['Backspace', 'one character at a time', { text: '', visible: ['Logout', 'Users'] }],
    ['button', 'one character at a time', { text: '', visible: ['Logout', 'Users'] }],
    ['Delete', 'all and Backspace', { text: '', visible: ['Logout', 'Users'] }],
    ['Delete', 'all and "u"', { text: 'u', visible: ['Logout', 'Users'] }],
  ])('%s, %s', async (how, clear, { text, visible }) => {
    const store = titled('Login', 'Logout', 'Users');
    const user = await start(store, 'logi');

    await remove(user, 'Login', how);
    expect(screen.getByText('Nothing found')).toBeTruthy();
    expect(focused()).toBe('field Filter');
    const press = async (keys: string) => {
      await user.keyboard(keys);
      expect(focused()).toBe('field Filter');
    };

    if (clear === 'one character at a time') {
      for (let i = 0; i < 4; i++) {
        await press('{Backspace}');
      }
    } else {
      field().select();
      await press(text === '' ? '{Backspace}' : text);
    }

    expect(field().value).toBe(text);
    expect(shown()).toEqual(visible);
    await press('{Backspace}');
    await press('{Backspace}');
    expect(field().value).toBe('');
    expect(shown()).toEqual(['Logout', 'Users']);
    expect(ids(store)).toEqual(['Logout', 'Users']);
  });
});

it('the only visible of two is deleted: the other shows, "Undo" returns the field with its text', async () => {
  const store = titled('Login', 'Users');
  const user = await start(store, 'logi');

  expect(shown()).toEqual(['Login']);
  await remove(user, 'Login', 'Delete');
  expect(screen.queryByLabelText('Filter')).toBeNull();
  expect(screen.queryByText('Nothing found')).toBeNull();
  expect(shown()).toEqual(['Users']);
  expect(focused()).toBe('row Users');
  await user.click(buttonByName('Undo'));
  expect(field().value).toBe('logi');
  expect(shown()).toEqual(['Login']);
});

it('the last contract of an edge deleted with a non-empty filter: focus on "Add contract"', async () => {
  const store = titled('Login', 'Logout');
  const user = await start(store, 'log');

  expect(shown()).toEqual(['Login', 'Logout']);
  await remove(user, 'Login', 'Delete');
  await user.keyboard('{Delete}');
  expect(ids(store)).toEqual([]);
  expect(screen.getByTestId('contracts-empty').textContent).toContain('No contracts yet');
  expect(focused()).toBe('BUTTON Add contract');
});

describe('records with no id and with a duplicate id nearby', () => {
  const noId = (title: string) => ({ form: 'http', title }) as unknown as Contract;

  it.each([
    ['no id', [http('c1', { title: 'A' }), noId('N1')], ['N1']],
    ['two without id', [http('c1', { title: 'A' }), noId('N1'), noId('N2')], ['N1', 'N2']],
    ['a repeat id', [http('x', { title: 'First' }), http('x', { title: 'Second' })], ['Second']],
  ])('%s', async (_name, file, left) => {
    const store = web(file);
    const user = await start(store);

    await user.keyboard('{Delete}');
    expect(records(store).map((record) => record.title)).toEqual(left);
    expect(rows()).toHaveLength(left.length);
    expect(document.activeElement).toBe(rowButton(rows()[0]!));
  });
});

describe('return to a row hidden by the filter: focus is in the filter field and stays there', () => {
  const rename = async (user: TestUser) => {
    await user.click(target('Login'));
    await user.click(buttonByName('Edit'));
    await user.clear(screen.getByLabelText('Title'));
    await user.type(screen.getByLabelText('Title'), 'Log');
    await user.click(buttonByName('Done'));
  };

  const toList = (user: TestUser) => user.click(buttonByName('Back to list'));

  interface ReturnCase {
    change: (user: TestUser) => Promise<void>;
    back: (user: TestUser) => Promise<void>;
    count: number;
  }

  it.each<[string, ReturnCase]>([
    ['renamed, "Back to list"', { change: rename, back: toList, count: 3 }],
    ['renamed, Esc', { change: rename, back: (user) => user.keyboard('{Escape}'), count: 3 }],
    [
      '"Next contract", a path link',
      {
        change: async (user) => {
          await user.click(target('Login'));
          await user.click(buttonByName('Next contract'));
        },
        back: (user) => user.click(document.querySelector('[data-crumb="1"]')!),
        count: 3,
      },
    ],
    [
      '«Добавить контракт», «К списку»',
      {
        change: async (user) => {
          await user.click(buttonByName('Add contract'));
          await user.click(buttonByName('Done'));
        },
        back: toList,
        count: 4,
      },
    ],
  ])('%s', async (_name, { change, back, count }) => {
    const store = titled('Login', 'Logout', 'Users');
    const user = await start(store, 'login');

    await change(user);
    await back(user);
    expect(focused()).toBe('field Filter');

    for (let i = 0; i < 'login'.length + 2; i++) {
      await user.keyboard('{Backspace}');
      expect(focused()).toBe('field Filter');
    }

    expect(field().value).toBe('');
    expect(rows()).toHaveLength(count);
    expect(records(store)).toHaveLength(count);
  });
});

describe('a target that appears in the render of the transition itself gets the focus', () => {
  it('Users is open, Esc → the Users row', async () => {
    const user = await start(titled('Login', 'Logout', 'Users'));

    await user.click(target('Users'));
    await user.keyboard('{Escape}');
    expect(focused()).toBe('row Users');
  });

  it('renamed to a visible one under the filter → the Logoff row', async () => {
    const user = await start(titled('Login', 'Logout', 'Users'), 'log');

    await user.click(target('Logout'));
    await user.click(buttonByName('Edit'));
    await user.clear(screen.getByLabelText('Title'));
    await user.type(screen.getByLabelText('Title'), 'Logoff');
    await user.click(buttonByName('Back to list'));
    expect(shown()).toEqual(['Login', 'Logoff']);
    expect(focused()).toBe('row Logoff');
  });

  it('Login is open → the detail heading', async () => {
    const user = await start(titled('Login', 'Logout', 'Users'));

    await user.click(target('Login'));
    expect(focused()).toBe('H2 Login');
  });

  it('"Add contract" → the "Path" field', async () => {
    const user = await start(titled('Login', 'Logout', 'Users'));

    await user.click(buttonByName('Add contract'));
    expect(document.activeElement).toBe(screen.getByLabelText('Path'));
  });

  it('the file is damaged, "Start over" → "Add contract"', async () => {
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { code: 'corrupt', detail: 'x' } as never,
    );
    const user = userEvent.setup();

    open(store, async () => {
      await Promise.resolve();
      const token = store.getState().beginContractsLoad();

      store.getState().settleContractsLoad(token, {
        kind: 'doc',
        doc: { formatVersion: 1, schemaId: 'sch_1', edges: {} },
      });

      return { copy: null };
    });

    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(focused()).toBe('BUTTON Add contract'));
  });
});

describe('a held key deletes one contract', () => {
  it.each(['Backspace', 'Delete'])('%s', async (key) => {
    const store = titled('A', 'B', 'C', 'D');
    const user = await start(store);
    const repeats: boolean[] = [];
    const said = new Set<Element>();
    const watch = (event: KeyboardEvent) => {
      repeats.push(event.repeat);
      const now = event.repeat ? screen.queryByTestId('contracts-announcement') : null;

      if (now !== null) {
        said.add(now);
      }
    };

    document.addEventListener('keydown', watch, { capture: true });
    act(() => target('B').focus());
    await user.keyboard(`{${key}>6/}`);
    document.removeEventListener('keydown', watch, { capture: true });
    said.add(screen.getByTestId('contracts-announcement'));
    // Control: the repeats did arrive marked as auto-repeat
    expect(repeats).toEqual([false, true, true, true, true, true]);
    expect(ids(store)).toEqual(['A', 'C', 'D']);
    expect(focused()).toBe('row C');
    // One and the same element: a new announcement with the same text would be read out again
    expect(said.size).toBe(1);
    act(() => store.getState().undo());
    expect(ids(store)).toEqual(['A', 'B', 'C', 'D']);
    expect(store.getState().canUndo).toBe(false);
    act(() => store.getState().redo());
    act(() => target('C').focus());
    await user.keyboard(`{${key}}`);
    expect(ids(store)).toEqual(['A', 'D']);
    expect(focused()).toBe('row D');
  });
});

it('a held arrow goes through the rows', async () => {
  const store = titled('A', 'B', 'C', 'D');
  const user = await start(store);

  await user.keyboard('{ArrowDown>3/}');
  expect(focused()).toBe('row D');
  expect(ids(store)).toEqual(['A', 'B', 'C', 'D']);
});

describe('a data update does not move focus out of the field', () => {
  it.each(['Filter', 'Path', 'Request body example'])('%s', async (label) => {
    const store = titled('Login', 'Logout', 'Users');
    const user = await start(store);

    if (label === 'Filter') {
      await user.type(field(), 'log');
    } else {
      await user.click(target('Login'));
      await user.click(buttonByName('Edit'));
      await user.type(screen.getByLabelText(label), 'xy');
    }

    const input = screen.getByLabelText<HTMLInputElement>(label);

    input.setSelectionRange(2, 2);
    const before = input.value;

    expect(before.length).toBeGreaterThan(2);
    const edge = { edgeId: 'e1' };

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        ...edge,
        contractId: 'Logout',
        path: ['title'],
        value: 'Logoff',
      });
    });

    act(() => {
      store.getState().dispatch({ type: 'addContract', ...edge, contract: http('n') });
    });

    act(() => {
      store.getState().dispatch({ type: 'removeContract', ...edge, contractId: 'n' });
    });

    // Control: the neighbour's edit reached the file
    expect(records(store).map((record) => record.title)).toEqual(['Login', 'Logoff', 'Users']);
    expect(document.activeElement).toBe(input);
    expect([input.value, input.selectionStart]).toEqual([before, 2]);
    await user.keyboard('z');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(`${before.slice(0, 2)}z${before.slice(2)}`);
  });
});

it('the deletion announcement survives the focus move and filter erasing', async () => {
  const store = titled('Login', 'Logout', 'Users');
  const user = await start(store, 'logi');

  await remove(user, 'Login', 'Delete');

  for (let i = 0; i < 4; i++) {
    await user.keyboard('{Backspace}');
  }

  expect(field().value).toBe('');
  const said = screen.getAllByTestId('contracts-announcement');

  expect(said).toHaveLength(1);
  expect(said[0]!.textContent).toBe('Contract deletedUndo');
  await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }));
  expect(shown()).toEqual(['Login', 'Logout', 'Users']);
  expect(ids(store)).toEqual(['Login', 'Logout', 'Users']);
});
