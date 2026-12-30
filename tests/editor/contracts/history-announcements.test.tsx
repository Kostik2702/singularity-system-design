// What the screen reader is told: undo, redo and the announcement on entering a contract.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import '@/editor/core/contract-commands';
import { buttonByName } from '@/features/app-context/test-support';
import { ContractsScreen } from '@/features/contracts';
import { createEdge, http, newStore } from '@/features/contracts/test-support';
import { initI18n } from '@/i18n';
import type { EditorSnapshot } from '@/editor/core/test-support';
import { createNode } from '@/model/fixtures-graph';
import {
  E1,
  type Host,
  open,
  titled,
  records,
  ids,
  line,
  undoSaid,
  target,
  focused,
  rename,
  sheetStep,
  removeInList,
  message,
  queue,
  watchScreenErrors,
} from './focus-screen';

vi.mock('@/features/editor/screen/export-host', () => ({ ExportHost: () => null }));
vi.mock('@/features/editor/screen/frame-alerts', () => ({ FrameAlerts: () => null }));

watchScreenErrors();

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
