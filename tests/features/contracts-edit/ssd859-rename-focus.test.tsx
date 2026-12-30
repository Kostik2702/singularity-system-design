// The question about renaming a message on several connections, and where the focus goes. Cases that need
// a real browser are in tests/e2e/contracts/ssd830-held-enter.spec.ts and ssd859-rename-focus.spec.ts.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import {
  createEdge,
  mount,
  newStore,
  rowButton,
  contractsDocOf,
  createOrderMessage,
} from '@/features/contracts/test-support';
import type { TestUser } from '@/features/app-context/test-support';
import type { EditorSnapshot } from '@/editor/core/test-support';
import { buttonByName, undoInAct, redoInAct } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';

afterEach(cleanup);

type Label = 'Message name' | 'Channel';
const NAME: Label = 'Message name';
const CHANNEL: Label = 'Channel';
const QUESTION = 'Rename the message on 2 connections?';

function values(store: EditorStore, key: 'name' | 'channel') {
  return ['e1', 'e2'].map(
    (id) => (contractsDocOf(store).edges[id]![0] as unknown as Record<string, unknown>)[key],
  );
}

function steps(store: EditorStore): number {
  let count = 0;

  while (store.getState().canUndo) {
    act(() => store.getState().undo());
    count++;
  }

  return count;
}

function field(label: Label) {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function question() {
  return screen.queryByText(QUESTION);
}

function status() {
  return screen.getByRole('status').textContent;
}

function ctrlS(label: Label = NAME) {
  act(() => {
    fireEvent.keyDown(field(label), { key: 's', code: 'KeyS', ctrlKey: true });
  });
}

function expectEditing() {
  expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
  expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
}

function expectCaretAtEnd(label: Label, value: string) {
  expect(document.activeElement).toBe(field(label));
  expect(field(label).value).toBe(value);
  expect([field(label).selectionStart, field(label).selectionEnd]).toEqual([
    value.length,
    value.length,
  ]);
}

interface OpenOptions {
  own?: Record<string, unknown>;
  third?: Contract[];
  copies?: number;
}

/** A queue with OrderCreated on two connections, the detail of the first copy open in edit mode */
async function open({ own = { title: 'Created' }, third = [], copies = 2 }: OpenOptions = {}) {
  const user = userEvent.setup();
  const store = newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
      createNode('s3', 'service', 'Audit'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
      createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
    ],
    {
      e1: [createOrderMessage('m1', own)],
      e2: copies === 2 ? [createOrderMessage('m2', own)] : [],
      e3: third,
    },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return { user, store };
}

async function ask(user: TestUser, label: Label = NAME, text = 'X') {
  await user.type(field(label), text);
  await user.keyboard('{Enter}');
  expect(question()).toBeTruthy();
  expect(document.activeElement).toBe(buttonByName('Rename'));
}

describe('S-1 после «Переименовать» фокус в том поле, которое правили', () => {
  for (const [label, how] of [
    [NAME, 'Enter'],
    [NAME, 'пробел'],
    [NAME, 'мышь'],
    [CHANNEL, 'Enter'],
    [CHANNEL, 'мышь'],
  ] as const) {
    it(`${label}, ${how}`, async () => {
      const { user, store } = await open();

      await ask(user, label);

      if (how === 'мышь') {
        await user.click(buttonByName('Rename'));
      } else {
        await user.keyboard(how === 'Enter' ? '{Enter}' : ' ');
      }

      const value = label === NAME ? 'OrderCreatedX' : 'ordersX';

      expect(question()).toBeNull();
      expect(values(store, label === NAME ? 'name' : 'channel')).toEqual([value, value]);
      expectCaretAtEnd(label, value);
      expectEditing();
    });
  }
});

describe('S-2 после переименования клавиши действуют в поле', () => {
  for (const [label, key, target] of [
    [NAME, 'Escape', NAME],
    [CHANNEL, 'Escape', CHANNEL],
    [NAME, 'Tab', 'publishes'],
    [CHANNEL, 'Tab', NAME],
  ] as const) {
    it(`${label}, ${key}`, async () => {
      const { user, store } = await open();

      await ask(user, label);
      await user.keyboard('{Enter}');
      await user.keyboard(`{${key}}`);
      expectEditing();
      expect(document.activeElement).toBe(
        target === 'publishes'
          ? screen.getByRole('radio', { name: 'publishes' })
          : field(target as Label),
      );
      const value = label === NAME ? 'OrderCreatedX' : 'ordersX';

      expect(field(label).value).toBe(value);
      expect(values(store, label === NAME ? 'name' : 'channel')).toEqual([value, value]);
      expect(question()).toBeNull();
    });
  }
});

describe('S-4 переименование, которое изменило больше, чем имя', () => {
  for (const [title, own, third, said] of [
    [
      'слияние с сообщением на третьей связи',
      { title: 'Created' },
      { title: 'Created' },
      'The message matched the message on 1 connection and is now shared with it',
    ],
    [
      'присоединение: описание подставлено',
      {},
      { title: 'Placed', description: 'When paid' },
      'Queue message found, description filled in',
    ],
  ] as const) {
    it(title, async () => {
      const { user, store } = await open({
        own,
        third: [createOrderMessage('m3', { ...third, name: 'Taken' })],
      });
      const before = contractsDocOf(store);
      const heard: string[] = [];
      const watch = new MutationObserver(() => heard.push(status() ?? ''));

      await user.clear(field(NAME));
      await ask(user, NAME, 'Taken');
      watch.observe(screen.getByRole('status'), {
        childList: true,
        subtree: true,
        characterData: true,
      });
      await user.keyboard('{Enter}');
      watch.disconnect();
      expectCaretAtEnd(NAME, 'Taken');
      expect(question()).toBeNull();
      expect(status()).toContain(said);
      // One announcement: nothing else was spoken in the region during the action
      expect(new Set(heard).size).toBe(1);
      expect(values(store, 'name')).toEqual(['Taken', 'Taken']);
      expect(steps(store)).toBe(1);
      expect(contractsDocOf(store).edges).toEqual(before.edges);
    });
  }
});

it('S-5 команда отказала: набранное в поле, уход с поля снова задаёт вопрос', async () => {
  const { user, store } = await open();
  const before = contractsDocOf(store);

  await ask(user);
  act(() =>
    store.setState({
      dispatch: () =>
        ({ ok: false, issues: [] }) as unknown as ReturnType<EditorSnapshot['dispatch']>,
    }),
  );
  await user.keyboard('{Enter}');
  expect(status()).toBe('The change could not be applied. This is an error of the app.');
  expect(contractsDocOf(store)).toBe(before);
  expectCaretAtEnd(NAME, 'OrderCreatedX');
  expect(question()).toBeNull();
  await user.tab();
  expect(question()).toBeTruthy();
});

describe('S-6 без «Переименовать» фокус ведёт себя по-прежнему', () => {
  it('одна связь: Tab записывает имя и ведёт на роль', async () => {
    const { user, store } = await open({ third: [], copies: 1 });

    await user.type(field(NAME), 'X');
    await user.tab();
    expect(contractsDocOf(store).edges['e1']![0]).toMatchObject({ name: 'OrderCreatedX' });
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'publishes' }));
  });

  it('щелчок по «Названию» при открытом вопросе', async () => {
    const { user, store } = await open();

    await ask(user);
    await user.click(screen.getByLabelText('Title'));
    expect(question()).toBeNull();
    expect(values(store, 'name')).toEqual(['OrderCreated', 'OrderCreated']);
    expect(field(NAME).value).toBe('OrderCreated');
    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
  });

  it('«Вернуть»: прежнее имя выделено целиком', async () => {
    const { user, store } = await open();

    await ask(user);
    await user.click(buttonByName('Revert'));
    expect(question()).toBeNull();
    expect(values(store, 'name')).toEqual(['OrderCreated', 'OrderCreated']);
    expect(document.activeElement).toBe(field(NAME));
    expect(field(NAME).value).toBe('OrderCreated');
    expect([field(NAME).selectionStart, field(NAME).selectionEnd]).toEqual([0, 12]);
  });
});

it('S-7 повторный Ctrl+S не спрашивает, отмена не возвращает фокус в поле', async () => {
  const { user, store } = await open();

  await user.type(field(NAME), 'X');
  ctrlS();
  await user.click(buttonByName('Rename'));
  ctrlS();
  expect(question()).toBeNull();
  expect(document.activeElement).toBe(field(NAME));
  expect(values(store, 'name')).toEqual(['OrderCreatedX', 'OrderCreatedX']);
  act(() => buttonByName('Done').focus());
  act(() => store.getState().undo());
  expect(field(NAME).value).toBe('OrderCreated');
  expect(question()).toBeNull();
  expect(document.activeElement).toBe(buttonByName('Done'));
});

describe('S-9 Enter в самом поле подтверждает открытый вопрос', () => {
  for (const [how, extra, name, count] of [
    ['Ctrl+S', '', 'OrderCreatedX', 1],
    ['Tab и Shift+Tab', '', 'OrderCreatedX', 1],
    ['Ctrl+S', 'Y', 'OrderCreatedXY', 1],
    ['Ctrl+S', '{Backspace}', 'OrderCreated', 0],
  ] as const) {
    it(`вопрос открыл ${how}, затем «${extra}»`, async () => {
      const { user, store } = await open();

      await user.type(field(NAME), 'X');

      if (how === 'Ctrl+S') {
        ctrlS();
      } else {
        await user.tab();
        await user.tab({ shift: true });
      }

      expect(document.activeElement).toBe(field(NAME));

      if (extra !== '') {
        await user.keyboard(extra);
      }

      expect(question()).toBeTruthy();
      await user.keyboard('{Enter}');
      expect(question()).toBeNull();
      expect(values(store, 'name')).toEqual([name, name]);
      expectCaretAtEnd(NAME, name);
      expectEditing();
      expect(steps(store)).toBe(count);
    });
  }
});

it('кнопка «Переименовать» при набранном, равном значению: вопрос закрыт, фокус в поле, шагов нет', async () => {
  const { user, store } = await open();

  await user.type(field(NAME), 'X');
  ctrlS();
  await user.keyboard('{Backspace}');
  await user.tab();
  expect(document.activeElement).toBe(buttonByName('Rename'));
  await user.keyboard('{Enter}');
  expect(question()).toBeNull();
  expectCaretAtEnd(NAME, 'OrderCreated');
  expect(store.getState().canUndo).toBe(false);
});

describe('набранное равно значению, а в очереди есть то же сообщение с описанием: ответ только закрывает вопрос', () => {
  for (const how of ['Enter в поле', 'кнопка «Переименовать»'] as const) {
    it(how, async () => {
      const { user, store } = await open({
        own: {},
        third: [createOrderMessage('m3', { description: 'When paid' })],
      });
      const before = contractsDocOf(store);

      await user.type(field(NAME), 'X');
      ctrlS();
      await user.keyboard('{Backspace}');
      expect(question()).toBeTruthy();

      if (how === 'Enter в поле') {
        await user.keyboard('{Enter}');
      } else {
        await user.click(buttonByName('Rename'));
      }

      expect(question()).toBeNull();
      expectCaretAtEnd(NAME, 'OrderCreated');
      expect(status()).not.toContain('description filled in');
      expect(contractsDocOf(store).edges).toEqual(before.edges);
      expect(store.getState().canUndo).toBe(false);
    });
  }
});

it('S-10 автоповтор, пришедший в само поле при открытом вопросе, его не подтверждает', async () => {
  const { user, store } = await open();

  await user.click(field(NAME));
  // The press began in the field: the guard against a held key lets it through and the field decides
  fireEvent.keyDown(field(NAME), { key: 'Enter' });
  await user.type(field(NAME), 'X');
  ctrlS();
  fireEvent.keyDown(field(NAME), { key: 'Enter', repeat: true });
  expect(question()).toBeTruthy();
  expect(values(store, 'name')).toEqual(['OrderCreated', 'OrderCreated']);
  fireEvent.keyUp(field(NAME), { key: 'Enter' });
  fireEvent.keyDown(field(NAME), { key: 'Enter' });
  expect(question()).toBeNull();
  expect(values(store, 'name')).toEqual(['OrderCreatedX', 'OrderCreatedX']);
});

describe('S-12 значение сменилось не из поля, вопрос не висит', () => {
  for (const [what, name] of [
    ['отменён', 'OrderCreated'],
    ['возвращён', 'OrderCreatedA'],
  ] as const) {
    it(`прежний шаг ${what}`, async () => {
      const { user, store } = await open();

      await ask(user, NAME, 'A');
      await user.click(buttonByName('Rename'));

      if (what === 'возвращён') {
        act(() => store.getState().undo());
      }

      act(() => field(NAME).focus());
      await user.keyboard('{End}X');
      ctrlS();
      act(() => field(NAME).blur());
      expect(question()).toBeTruthy();
      expect(document.activeElement).toBe(document.body);
      act(() => (what === 'отменён' ? store.getState().undo() : store.getState().redo()));
      expect(question()).toBeNull();
      expect(field(NAME).value).toBe(name);
      expect(values(store, 'name')).toEqual([name, name]);
      expect(steps(store)).toBe(what === 'отменён' ? 0 : 1);
    });
  }
});

/** The name was already changed once (and undone, if `isUndone`), and the question about the next one is open */
async function askAgain(on: 'Rename' | 'Revert', isUndone = false) {
  const { user, store } = await open();

  await ask(user, NAME, 'A');
  await user.keyboard('{Enter}');

  if (isUndone) {
    undoInAct(store);
  }

  await user.keyboard('{End}');
  await ask(user);

  if (on === 'Revert') {
    await user.tab();
  }

  expect(document.activeElement).toBe(buttonByName(on));

  return { user, store };
}

describe('AC-7 вопрос закрыла смена значения, фокус стоял на его кнопке', () => {
  for (const on of ['Rename', 'Revert'] as const) {
    for (const [what, value] of [
      ['отмена', 'OrderCreated'],
      ['повтор', 'OrderCreatedA'],
      ['правка другой копии', 'Elsewhere'],
      ['значение совпало с набранным', 'OrderCreatedAX'],
    ] as const) {
      it(`«${on}», ${what}: фокус в поле, Esc и Tab действуют в правке`, async () => {
        const { user, store } = await askAgain(on, what === 'повтор');

        if (what === 'отмена') {
          undoInAct(store);
        } else if (what === 'повтор') {
          redoInAct(store);
        } else {
          act(() => {
            store.getState().dispatch({
              type: 'joinQueueMessage',
              edgeId: 'e2',
              contractId: 'm2',
              path: ['name'],
              value,
            });
          });
        }

        expect(question()).toBeNull();
        expectCaretAtEnd(NAME, value);
        await user.keyboard('{Escape}');
        expectEditing();
        expectCaretAtEnd(NAME, value);
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'publishes' }));
        expect(question()).toBeNull();
        expect(values(store, 'name')).toEqual([value, value]);
      });
    }
  }

  it('после этого поле фокус больше не забирает: значение сменилось позже', async () => {
    const { user, store } = await askAgain('Rename');

    undoInAct(store);
    expectCaretAtEnd(NAME, 'OrderCreated');
    await user.click(screen.getByLabelText('Title'));
    redoInAct(store);
    expect(field(NAME).value).toBe('OrderCreatedA');
    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
  });

  it('щелчок мимо снял вопрос: фокус в поле не возвращается ни сразу, ни при смене значения', async () => {
    const { store } = await askAgain('Rename');

    // Press only: the focus a click moves by itself would hide a return to the field
    act(() => {
      fireEvent.pointerDown(document.body);
    });

    expect(question()).toBeNull();
    expect(document.activeElement).not.toBe(field(NAME));
    undoInAct(store);
    expect(field(NAME).value).toBe('OrderCreated');
    expect(document.activeElement).not.toBe(field(NAME));
  });

  it('Tab с последней кнопки вопроса: «Вернуть», фокус на следующем элементе и там остаётся', async () => {
    const { user, store } = await askAgain('Revert');

    await user.tab();
    const next = screen.getByRole('radio', { name: 'publishes' });

    expect(question()).toBeNull();
    expect(document.activeElement).toBe(next);
    expect(values(store, 'name')).toEqual(['OrderCreatedA', 'OrderCreatedA']);
    undoInAct(store);
    expect(document.activeElement).toBe(next);
  });

  it('сообщение исчезло вместе с вопросом: показан список, фокус не потерян', async () => {
    const { user, store } = await open();

    act(() => {
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'm1' });
    });

    undoInAct(store);
    await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await ask(user);
    redoInAct(store);
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add message' }));
    expect(contractsDocOf(store).edges['e2']![0]).toMatchObject({ name: 'OrderCreated' });
  });
});

describe('AC-8 клавиша составного ввода (IME) вопросом не управляет', () => {
  for (const [title, ime] of [
    ['isComposing', { isComposing: true }],
    ['keyCode 229 после ввода, как в WebKit', { keyCode: 229 }],
  ] as const) {
    const press = (key: string) => {
      fireEvent.keyDown(field(NAME), { key, ...ime });
    };

    it(`${title}: две связи, вопроса нет`, async () => {
      const { user, store } = await open();

      await user.type(field(NAME), 'X');
      press('Enter');
      expect(question()).toBeNull();
      press('Escape');
      expect(field(NAME).value).toBe('OrderCreatedX');
      expect(store.getState().canUndo).toBe(false);
      await user.keyboard('{Enter}');
      expect(question()).toBeTruthy();
    });

    it(`${title}: две связи, вопрос открыт`, async () => {
      const { user, store } = await open();

      await user.type(field(NAME), 'X');
      ctrlS();
      press('Enter');
      press('Escape');
      expect(question()).toBeTruthy();
      expect(field(NAME).value).toBe('OrderCreatedX');
      expect(values(store, 'name')).toEqual(['OrderCreated', 'OrderCreated']);
      await user.keyboard('{Enter}');
      expect(question()).toBeNull();
      expect(values(store, 'name')).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    });

    it(`${title}: одна связь`, async () => {
      const { user, store } = await open({ third: [], copies: 1 });

      await user.type(field(NAME), 'X');
      press('Enter');
      press('Escape');
      expect(field(NAME).value).toBe('OrderCreatedX');
      expect(store.getState().canUndo).toBe(false);
      expectEditing();
      await user.keyboard('{Enter}');
      expect(contractsDocOf(store).edges['e1']![0]).toMatchObject({ name: 'OrderCreatedX' });
    });
  }
});

it('AC-9 вопрос открыт, набранное равно значению: Esc в поле закрывает вопрос, правка открыта', async () => {
  const { user, store } = await open();

  await user.type(field(NAME), 'X');
  ctrlS();
  await user.keyboard('{Backspace}');
  expect(question()).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(question()).toBeNull();
  expect(document.activeElement).toBe(field(NAME));
  expect(field(NAME).value).toBe('OrderCreated');
  expectEditing();
  expect(store.getState().canUndo).toBe(false);
});
