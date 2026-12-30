import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { shortcutFor } from '@/features/editor/screen/shortcuts';
import { ignoreCall } from '@/features/editor/test-support';
import { Inspector } from './inspector';

// `jsdom` has none of these, and the Radix Select calls them
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});

afterEach(cleanup);

/** `s` has an edge in, an edge out and a loop; `a` has one two-way edge; `lone` has none. */
function schema(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 's', type: 'service', name: 'S' },
      { id: 'lone', type: 'cache', name: 'Lone' },
      { id: 'loopy', type: 'cache', name: 'Loopy' },
    ],
    edges: [
      { id: 'in', type: 'http', from: { node: 'a' }, to: { node: 's' } },
      { id: 'out', type: 'grpc', from: { node: 's' }, to: { node: 'a' } },
      { id: 'two', type: 'websocket', from: { node: 'a' }, to: { node: 's' } },
      { id: 'self', type: 'async', from: { node: 'loopy' }, to: { node: 'loopy' } },
    ],
  });
}

function Harness({ store, id }: { store: EditorStore; id: string }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);

  return (
    <Inspector
      schema={state.schema}
      selection={{ nodes: [id], edges: [] }}
      onUpdateNode={(nodeId, patch) => state.dispatch({ type: 'updateNode', id: nodeId, patch })}
      onUpdateEdge={ignoreCall}
      onDelete={ignoreCall}
      onSelect={ignoreCall}
    />
  );
}

function setup(id: string, file: SchemaFile = schema()) {
  const store = createEditorStore(file);

  render(<Harness store={store} id={id} />);

  return store;
}

async function pick(label: string) {
  const user = userEvent.setup();

  await user.click(screen.getByTestId('inspector-type'));
  await user.click(await screen.findByRole('option', { name: label }));

  return user;
}

function dialog() {
  return screen.queryByTestId('change-type-confirm');
}

function types(store: EditorStore) {
  return store.getState().schema.nodes.map((node) => node.type);
}

describe('Inspector: смена типа на тип без связей у узла со связями', () => {
  it('открывает вопрос с числом связей и ничего не меняет, пока нет ответа', async () => {
    const store = setup('s');

    await pick('Note');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Type “Note” takes no edges. 3 edges of this node');
    expect(store.getState().schema.edges).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
    expect(screen.getByTestId('inspector-type').textContent).toBe('Service');
  });

  it('«Change»: тип и связи меняются одной записью истории, один undo возвращает всё', async () => {
    const store = setup('s');
    const before = JSON.stringify(store.getState().schema);
    const user = await pick('Note');

    await user.click(screen.getByTestId('change-type-confirm-ok'));
    expect(dialog()).toBeNull();
    expect(types(store)).toEqual(['client', 'note', 'cache', 'cache']);
    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual(['self']);
    act(() => store.getState().undo());
    expect(JSON.stringify(store.getState().schema)).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('«Cancel»: ничего не меняется, записи нет, селект показывает прежний тип', async () => {
    const store = setup('s');
    const user = await pick('Note');

    await user.click(screen.getByTestId('change-type-confirm-cancel'));
    expect(dialog()).toBeNull();
    expect(store.getState().schema.edges).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
    expect(screen.getByTestId('inspector-type').textContent).toBe('Service');
  });

  it('Esc закрывает вопрос как «Cancel»', async () => {
    const store = setup('s');
    const user = await pick('Note');

    await user.keyboard('{Escape}');
    expect(dialog()).toBeNull();
    expect(types(store)).toEqual(['client', 'service', 'cache', 'cache']);
    expect(store.getState().canUndo).toBe(false);
    expect(screen.getByTestId('inspector-type').textContent).toBe('Service');
  });

  it('петля узла считается одной связью', async () => {
    const store = setup('loopy');
    const user = await pick('Note');

    expect(dialog()!.textContent).toContain('1 edge of this node will be removed');
    await user.click(screen.getByTestId('change-type-confirm-ok'));
    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual(['in', 'out', 'two']);
    expect(store.getState().schema.nodes.find((node) => node.id === 'loopy')?.type).toBe('note');
  });

  it('связь в обе стороны считается одной', async () => {
    setup('a');
    await pick('Note');
    expect(dialog()!.textContent).toContain('3 edges of this node');
  });

  it('текст на ru и uk с нужной формой числительного', async () => {
    initI18n('ru');
    const first = setup('loopy');

    await pick('Note');
    expect(dialog()!.textContent).toContain('Будет удалена 1 связь');
    expect(first.getState().canUndo).toBe(false);
    cleanup();
    initI18n('uk');
    setup('s');
    await pick('Note');
    expect(dialog()!.textContent).toContain('Буде видалено 3 зв’язки');
  });

  it('Ctrl+Z и Ctrl+Shift+Z листа под открытым вопросом не работают (Delete и Backspace держит canvas той же проверкой окна)', async () => {
    const store = setup('s');

    await pick('Note');
    expect(dialog()).not.toBeNull();
    const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

    expect(shortcutFor(key({ key: 'z', code: 'KeyZ', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });

  it('без вопроса те же клавиши работают (контроль)', () => {
    setup('s');
    expect(dialog()).toBeNull();
    const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true });

    expect(shortcutFor(event)).toBe('undo');
  });
});

describe('Inspector: смена типа без вопроса', () => {
  it('узел без связей: сразу, одна запись', async () => {
    const store = setup('lone');

    await pick('Note');
    expect(dialog()).toBeNull();
    expect(types(store)[2]).toBe('note');
    expect(store.getState().schema.edges).toHaveLength(4);
  });

  it('узел со связями, другой тип со связями: сразу, связи на месте', async () => {
    const store = setup('s');

    await pick('Database');
    expect(dialog()).toBeNull();
    expect(types(store)[1]).toBe('database');
    expect(store.getState().schema.edges).toHaveLength(4);
  });
});

/** A count of zero leaves no key in the file. */
function contractCountOf(count: number) {
  return count > 0 ? { contractCount: count } : {};
}

/** Node `s` with `n` edges to a client (contracts `counts[i]`) and, when `queueCounts` is set, edges to a queue. */
function withContracts(counts: number[], queueCounts: number[] = []): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 's', type: 'service', name: 'S' },
      { id: 'q', type: 'queue', name: 'Q' },
    ],
    edges: [
      ...counts.map((count, i) => ({
        id: `c${i}`,
        type: 'http',
        from: { node: 'a' },
        to: { node: 's' },
        ...contractCountOf(count),
      })),
      ...queueCounts.map((queueCount, i) => ({
        id: `q${i}`,
        type: 'async',
        from: { node: 's' },
        to: { node: 'q' },
        ...contractCountOf(queueCount),
      })),
    ],
  });
}

async function text(file: SchemaFile) {
  setup('s', file);
  await pick('Note');

  return dialog()!.textContent;
}

describe('Inspector: вопрос о смене типа называет и контракты', () => {
  it('нет контрактов: прежний текст', async () => {
    expect(await text(withContracts([0, 0]))).toContain(
      'Type “Note” takes no edges. 2 edges of this node will be removed.',
    );
  });

  it.each([
    [[1], '1 edge and 1 contract'],
    [[1, 0, 0], '3 edges and 1 contract'],
    [[3, 4, 0], '3 edges and 7 contracts'],
    [[10, 11, 0, 0, 0], '5 edges and 21 contracts'],
  ])('en: %j', async (counts, phrase) => {
    expect(await text(withContracts(counts))).toContain(
      `Type “Note” takes no edges. Will be removed from this node: ${phrase}.`,
    );
  });

  it('очередь: только сообщения; смешанный случай: контракты', async () => {
    expect(await text(withContracts([], [2, 0]))).toContain('2 edges and 2 messages.');
    cleanup();
    expect(await text(withContracts([0], [1]))).toContain('2 edges and 1 message.');
    cleanup();
    expect(await text(withContracts([1], [2]))).toContain('2 edges and 3 contracts.');
  });

  it('связь с контрактами к не-очереди: контракты', async () => {
    expect(await text(withContracts([2]))).toContain('1 edge and 2 contracts.');
  });

  it.each([
    ['ru', [1], 'С этого узла будут удалены: 1 связь и 1 контракт.'],
    ['ru', [1, 1], 'удалены: 2 связи и 2 контракта.'],
    ['ru', [10, 11, 0, 0, 0], 'удалены: 5 связей и 21 контракт.'],
    ['ru', [3, 4, 0], 'удалены: 3 связи и 7 контрактов.'],
    ['uk', [1, 1, 1], 'видалено: 3 зв’язки та 3 контракти'],
  ] as const)('%s: %j', async (language, counts, phrase) => {
    initI18n(language);
    expect(await text(withContracts([...counts]))).toContain(phrase);
  });

  it('ru: сообщения очереди', async () => {
    initI18n('ru');
    expect(await text(withContracts([], [1, 4]))).toContain('2 связи и 5 сообщений.');
  });
});
