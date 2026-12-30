// Contract labels after a merge, a deletion and a rename of queue messages.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { flushContractDrafts } from '@/features/contracts/edit/draft-flush';
import { contractsDocOf } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import {
  show,
  on,
  undo,
  rowsNow,
  openEditor,
  field,
  queueStore,
  message,
  PUBLISH_EDGE,
  READ,
  used,
  question,
  installLabels,
} from './labels-screen';

installLabels();

function names(store: EditorStore) {
  return Object.values(contractsDocOf(store).edges).map((list) =>
    (list as unknown as RawRecord[]).map((contract) => contract['name']),
  );
}

function status() {
  return screen.getByRole('status');
}

async function type(user: TestUser, key: 'name' | 'channel', text: string) {
  await user.clear(field(key));
  await user.type(field(key), text);
}

async function rename(user: TestUser, key: 'name' | 'channel', text: string) {
  await type(user, key, text);
  await user.tab();
}

/** The same name with another description: they match once 2 is typed after the d */
function other(id: string, direction = READ) {
  return message(id, 'Paid', { direction, extra: { description: 'd2' } });
}

const MERGED_ONE = 'Сообщение совпало с сообщением на 1 связи и теперь общее с ней';

describe('merging, deletion, rename', () => {
  it('merge with a message in two roles on one edge', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [message('t', 'New')],
      e2: [
        message('p', 'Paid', { direction: PUBLISH_EDGE }),
        message('r', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Paid');
    expect(question()).toBeNull();
    expect(screen.getAllByText(MERGED_ONE).length).toBe(1);
    expect(status().textContent).toContain(MERGED_ONE);
    expect(used()!.textContent).toContain('на 2 связях');
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(field('name').value).toBe('New');
  });

  it('the number goes down when the last record of an edge is gone', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [message('t', 'Paid')],
      e2: [
        message('p', 'Paid', { direction: PUBLISH_EDGE }),
        message('r', 'Paid', { direction: READ }),
      ],
    });
    const shown = async () => {
      cleanup();
      show(store, 'e1');
      await openEditor(user, 't');

      return used()?.textContent?.match(/на \d+ связ\S+/)?.[0] ?? null;
    };

    const removeOn2 = async () => {
      cleanup();
      show(store, 'e2');
      const row = (await rowsNow())[0]!;

      await user.click(within(row).getByRole('button', { name: /^Удалить/ }));
    };

    expect(await shown()).toBe('на 2 связях');
    await removeOn2();
    expect(on(store, 'e2').length).toBe(1);
    expect(await shown()).toBe('на 2 связях');
    await removeOn2();
    expect(on(store, 'e2')).toEqual([]);
    expect(await shown()).toBeNull();
    // Editing stays open: undo updates the number in place
    undo(store);
    expect(used()!.textContent).toContain('на 2 связях');
  });

  it.each([
    ['name', 'Settled'],
    ['channel', 'billing'],
  ] as const)('one edge, two records: %s changes in both at once', async (key, value) => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, key, value);
    expect(question()).toBeNull();
    expect(on(store)).toEqual(
      (before.edges['e1'] as unknown as RawRecord[]).map((contract) => ({
        ...contract,
        [key]: value,
      })),
    );
    expect(screen.queryByText(/Сообщение совпало|подставлено/)).toBeNull();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(field(key).value).toBe((before.edges['e1']![0] as unknown as RawRecord)[key]);
  });

  it('two edges, two roles on the first: the question about two', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Settled');
    expect(question()!.textContent).toContain('Переименовать сообщение на 2 связях?');
    expect(contractsDocOf(store)).toEqual(before);
    await user.click(screen.getByRole('button', { name: 'Переименовать' }));
    expect(names(store)).toEqual([['Settled', 'Settled'], ['Settled']]);
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a merge within one edge is announced', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'New', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Paid');
    expect(status().textContent).toContain(MERGED_ONE);
    expect(used()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
  });
});

describe('other ways to a merge', () => {
  it.each<[string, Record<string, RawRecord[]>, string]>([
    [
      'on one edge',
      { e1: [message('t', 'Paid', { direction: PUBLISH_EDGE }), other('b')] },
      'на 1 связи ',
    ],
    [
      'with two roles on another edge',
      {
        e1: [message('t', 'Paid', { direction: PUBLISH_EDGE })],
        e2: [other('c'), other('r', PUBLISH_EDGE)],
      },
      'на 1 связи ',
    ],
    [
      'with two edges, two roles on one',
      {
        e1: [message('t', 'Paid', { direction: PUBLISH_EDGE })],
        e2: [other('c'), other('r', PUBLISH_EDGE)],
        e3: [other('s')],
      },
      'на 2 связях ',
    ],
  ])('editing the description %s', async (_name, contracts, text) => {
    const user = userEvent.setup();
    const store = queueStore(contracts);
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await user.type(screen.getByLabelText('Описание поведения'), '2');
    await user.tab();
    expect(status().textContent).toContain(`Сообщение совпало с сообщением ${text}`);
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
  });
});

describe('nearby: draft, Ctrl+S, Enter, join with one edge holding two records', () => {
  const twins = () =>
    queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
  const start = async (store: EditorStore) => {
    const user = userEvent.setup();
    const view = show(store, 'e1');

    await openEditor(user, 't');

    return { user, view };
  };

  const oneStep = (store: EditorStore, now: string[]) => {
    expect(names(store)).toEqual([now]);
    undo(store);
    expect(names(store)).toEqual([['Paid', 'Paid']]);
    expect(store.getState().canUndo).toBe(false);
  };

  it('Ctrl+S commits the name in both, no question', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    expect(names(store)).toEqual([['Paid', 'Paid']]);
    await user.keyboard('{Control>}s{/Control}');
    expect(question()).toBeNull();
    oneStep(store, ['Settled', 'Settled']);
  });

  it('leaving the view without blur commits the name in both', async () => {
    const store = twins();
    const { user, view } = await start(store);

    await type(user, 'name', 'Settled');
    view.unmount();
    oneStep(store, ['Settled', 'Settled']);
  });

  it('the close-window question holds the draft with two edges; with one the name is committed', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    act(() => flushContractDrafts('hold'));
    fireEvent.blur(field('name'));
    expect(question()).toBeNull();
    oneStep(store, ['Settled', 'Settled']);
    cleanup();
    flushContractDrafts('release');
    const two = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const next = await start(two);

    await type(next.user, 'name', 'Settled');
    act(() => flushContractDrafts('hold'));
    fireEvent.blur(field('name'));
    expect(question()).toBeNull();
    expect(field('name').value).toBe('Settled');
    expect(names(two)).toEqual([['Paid', 'Paid'], ['Paid']]);
  });

  it('Enter with auto-repeat: one edge, one step; two, the question stays unanswered', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    fireEvent.keyDown(field('name'), { key: 'Enter' });

    for (let i = 0; i < 4; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
    }

    oneStep(store, ['Settled', 'Settled']);
    cleanup();
    const two = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const next = await start(two);

    await type(next.user, 'name', 'Settled');
    fireEvent.keyDown(field('name'), { key: 'Enter' });
    const button = screen.getByRole('button', { name: 'Переименовать' });

    expect(document.activeElement).toBe(button);
    // `false` means the auto-repeat is cancelled and will not press the button
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    expect(names(two)).toEqual([['Paid', 'Paid'], ['Paid']]);
  });

  it('an empty message joins a record of the same edge: one announcement, one step', async () => {
    const empty = message('t', 'New');

    delete empty['description'];
    const store = queueStore({ e1: [empty, message('b', 'Paid', { direction: READ })] });
    const before = structuredClone(contractsDocOf(store));
    const { user } = await start(store);

    await rename(user, 'name', 'Paid');
    expect(on(store)[0]).toEqual(message('t', 'Paid'));
    expect(status().textContent).toContain('описание подставлено');
    expect(screen.queryByText(/Сообщение совпало/)).toBeNull();
    expect(used()).toBeNull();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('the "Undo" announcement goes once the step is no longer the last', async () => {
    const store = queueStore({
      e1: [
        message('t', 'New', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const { user } = await start(store);

    await rename(user, 'name', 'Paid');
    expect(screen.getByRole('button', { name: 'Отменить' })).toBeTruthy();
    undo(store);
    expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull();
    expect(names(store)).toEqual([['New', 'Paid']]);
  });
});
