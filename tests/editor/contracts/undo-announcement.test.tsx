// "Undo" in the announcement of a contract action: what it brings back and when the announcement goes.
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import '@/editor/core/contract-commands';
import { buttonByName } from '@/features/app-context/test-support';
import type { TestUser } from '@/features/app-context/test-support';
import {
  type Host,
  open,
  titled,
  records,
  ids,
  line,
  undoSaid,
  shown,
  target,
  inRow,
  rename,
  sheetStep,
  removeInList,
  message,
  queue,
  merge,
  watchScreenErrors,
} from './focus-screen';

vi.mock('@/features/editor/screen/export-host', () => ({ ExportHost: () => null }));
vi.mock('@/features/editor/screen/frame-alerts', () => ({ FrameAlerts: () => null }));

watchScreenErrors();

function nodeName(store: EditorStore) {
  return store.getState().schema.nodes[0]!.name;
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

  it.each(STEPS)('"Contract deleted": %s', async (_name, { step, read, after }) => {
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
