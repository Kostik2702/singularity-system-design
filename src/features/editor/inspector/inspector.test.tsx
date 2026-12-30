import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { InspectorProps } from '@/common/types/features/editor/inspector/inspector';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { updateEdge, updateNode } from '@/model/ops';
import { Inspector } from './inspector';
import { nodeSelection, edgeSelection } from './test-support';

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
  initI18n('ru');
});

afterEach(cleanup);

const schema: SchemaFile = {
  formatVersion: 1,
  id: 's1',
  kind: 'system',
  name: 'Обзор системы',
  nodes: [
    {
      id: 'n_srv',
      type: 'service',
      name: 'Chat Server',
      description: 'Держит соединения',
      props: { tech: 'Go', legacy: { keep: [1, 2] } },
      future: 'узел-неизвестное-поле',
    },
    { id: 'n_ui', type: 'client', name: 'Chat UI' },
    { id: 'n_db', type: 'database', name: 'Messages DB' },
    { id: 'n_x', type: 'plugin-x', name: 'Mystery', props: { tech: 'Rust', other: 7 } },
  ],
  edges: [
    { id: 'e_out', type: 'data', from: { node: 'n_srv' }, to: { node: 'n_db' } },
    { id: 'e_in', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_srv' }, name: 'Вход' },
    {
      id: 'e_both',
      type: 'websocket',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      description: 'Сокет',
      props: { qos: 1 },
      future: 'связь-неизвестное-поле',
    },
    { id: 'e_odd', type: 'carrier-pigeon', from: { node: 'n_db' }, to: { node: 'n_x' } },
  ],
  layout: { nodes: {}, edges: {} },
};

const none: EditorSelection = { nodes: [], edges: [] };

function setup(selection: EditorSelection, over: Partial<InspectorProps> = {}) {
  const handlers = {
    onUpdateNode: vi.fn(),
    onUpdateEdge: vi.fn(),
    onDelete: vi.fn(),
    onSelect: vi.fn(),
  };
  const props: InspectorProps = { schema, selection, ...handlers, ...over };
  const view = render(<Inspector {...props} />);

  return { ...handlers, ...view, props };
}

function mode() {
  return screen.getByTestId('inspector').getAttribute('data-mode');
}

async function pickType(label: string) {
  const user = userEvent.setup();

  await user.click(screen.getByTestId('inspector-type'));
  await user.click(await screen.findByRole('option', { name: label }));
}

describe('Inspector: three selection states', () => {
  it('nothing selected: an explanation, no fields and no delete', () => {
    setup(none);
    expect(mode()).toBe('empty');
    expect(screen.getByText('Ничего не выбрано')).toBeTruthy();
    expect(screen.getByText('Выберите узел или связь, чтобы увидеть свойства.')).toBeTruthy();
    expect(screen.queryByTestId('inspector-name')).toBeNull();
    expect(screen.queryByTestId('inspector-delete')).toBeNull();
  });

  it('one node and one edge give different panels', () => {
    const { unmount } = setup(nodeSelection('n_srv'));

    expect(mode()).toBe('node');
    expect(screen.getByText('Выбранный узел')).toBeTruthy();
    unmount();
    setup(edgeSelection('e_in'));
    expect(mode()).toBe('edge');
    expect(screen.getByText('Выбранная связь')).toBeTruthy();
  });

  it('several: the number selected and deleting the whole selection', async () => {
    const selection = { nodes: ['n_srv', 'n_ui'], edges: ['e_in'] };
    const { onDelete } = setup(selection);

    expect(mode()).toBe('multiple');
    expect(screen.getByTestId('inspector-count').textContent).toBe('Выбрано: 2 узла, 1 связь');
    expect(screen.queryByTestId('inspector-name')).toBeNull();
    await userEvent.click(screen.getByTestId('inspector-delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith({ nodes: ['n_srv', 'n_ui'], edges: ['e_in'] });
  });

  it('several edges of a chain with contracts blocked: "!", a marked name and title', () => {
    setup(
      { nodes: [], edges: ['e_in', 'e_out'] },
      {
        contractsBlocked: 'danger',
        onOpenContracts: vi.fn(),
        entry: {
          kind: 'chain',
          selection: { kind: 'chain', queueId: 'q', edges: ['e_in', 'e_out'] },
          names: { first: 'A', second: 'B', queue: 'Q' },
        },
      },
    );
    const button = screen.getByTestId('contracts-entry');

    expect(button.getAttribute('aria-label')).toBe(
      'Контракты A ⇄ B через Q: файл контрактов недоступен',
    );
    expect(button.getAttribute('title')).toBe(button.getAttribute('aria-label'));
    expect(screen.getByTestId('contracts-entry-count').textContent).toBe('!');
  });

  it('a node and an edge together count as "several", not as one panel', () => {
    setup({ nodes: ['n_srv'], edges: ['e_in'] });
    expect(mode()).toBe('multiple');
    expect(screen.getByTestId('inspector-count').textContent).toBe('Выбрано: 1 узел, 1 связь');
  });

  it('the breakdown counts nodes and edges apart: 3 nodes and 2 edges', () => {
    setup({ nodes: ['n_srv', 'n_ui', 'n_db'], edges: ['e_in', 'e_out'] });
    expect(screen.getByTestId('inspector-count').textContent).toBe('Выбрано: 3 узла, 2 связи');
  });

  it('only nodes or only edges: one part with no comma', () => {
    const { unmount } = setup({ nodes: ['n_srv', 'n_ui'], edges: [] });

    expect(screen.getByTestId('inspector-count').textContent).toBe('Выбрано: 2 узла');
    unmount();
    setup({ nodes: [], edges: ['e_in', 'e_out', 'e_both'] });
    expect(screen.getByTestId('inspector-count').textContent).toBe('Выбрано: 3 связи');
  });

  it('a selected id that is not in the schema shows the empty state', () => {
    setup(nodeSelection('нет-такого'));
    expect(mode()).toBe('empty');
  });
});

describe('Inspector: a node', () => {
  it('shows the name, icon, type, description and type field; the id only in the header title', () => {
    setup(nodeSelection('n_srv'));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Chat Server');
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat Server');
    expect(screen.getByTestId('inspector-type').textContent).toBe('Service');
    expect((screen.getByTestId('inspector-description') as HTMLTextAreaElement).value).toBe(
      'Держит соединения',
    );
    expect((screen.getByTestId('inspector-field-tech') as HTMLInputElement).value).toBe('Go');
    expect(screen.getByLabelText('Технология')).toBe(screen.getByTestId('inspector-field-tech'));
    expect(screen.queryByText(/^ID:/)).toBeNull();
    expect(screen.getByRole('heading', { level: 2 }).getAttribute('title')).toBe('n_srv');
    expect(screen.getByRole('button', { name: 'Удалить узел' })).toBe(
      screen.getByTestId('inspector-delete'),
    );
  });

  it('an unknown type has no registry fields, props with tech is not shown', () => {
    setup(nodeSelection('n_x'));
    expect(screen.queryByTestId('inspector-field-tech')).toBeNull();
  });

  it('editing the name: the patch has name only', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));

    await userEvent.type(screen.getByTestId('inspector-name'), '2');
    expect(onUpdateNode).toHaveBeenCalledTimes(1);
    expect(onUpdateNode).toHaveBeenCalledWith('n_srv', { name: 'Chat Server2' });
  });

  it('an empty name is not sent, the field keeps the typed text', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));
    const input = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.clear(input);
    expect(onUpdateNode).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('a space can be typed in the name although the model trims the ends', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));
    const input = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.type(input, ' x');
    expect(input.value).toBe('Chat Server x');
    expect(onUpdateNode).toHaveBeenLastCalledWith('n_srv', { name: 'Chat Server x' });
  });

  it('editing the description: the patch has description only; clearing sends an empty string', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));

    await userEvent.type(screen.getByTestId('inspector-description'), '!');
    expect(onUpdateNode).toHaveBeenLastCalledWith('n_srv', { description: 'Держит соединения!' });
    await userEvent.clear(screen.getByTestId('inspector-description'));
    expect(onUpdateNode).toHaveBeenLastCalledWith('n_srv', { description: '' });
  });

  it('editing a type field: props go whole, unknown props keys stay', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));

    await userEvent.type(screen.getByTestId('inspector-field-tech'), 'x');
    expect(onUpdateNode).toHaveBeenCalledTimes(1);
    expect(onUpdateNode).toHaveBeenCalledWith('n_srv', {
      props: { tech: 'Gox', legacy: { keep: [1, 2] } },
    });
  });

  it('changing the type: the patch has type only, matching fields and unknown data are kept', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_srv'));

    await pickType('Database');
    expect(onUpdateNode).toHaveBeenCalledTimes(1);
    const [id, patch] = onUpdateNode.mock.calls[0] as [string, object];

    expect(id).toBe('n_srv');
    expect(patch).toEqual({ type: 'database' });

    const after = structuredClone(schema);

    updateNode(after, id, patch);
    expect(after.nodes[0]).toEqual({
      id: 'n_srv',
      type: 'database',
      name: 'Chat Server',
      description: 'Держит соединения',
      props: { tech: 'Go', legacy: { keep: [1, 2] } },
      future: 'узел-неизвестное-поле',
    });
  });

  it('all registry types are in the select list', async () => {
    setup(nodeSelection('n_srv'));
    await userEvent.click(screen.getByTestId('inspector-type'));
    const names = (await screen.findAllByRole('option')).map((element) => element.textContent);

    expect(names).toEqual([
      'Client',
      'Service',
      'Database',
      'Cache',
      'Queue',
      'Gateway',
      'External',
      'Note',
    ]);
  });

  it('an unknown type is shown as is and stays in the list; editing the name leaves props', async () => {
    const { onUpdateNode } = setup(nodeSelection('n_x'));

    expect(screen.getByTestId('inspector-type').textContent).toBe('plugin-x');
    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    expect(onUpdateNode).toHaveBeenCalledWith('n_x', { name: 'Mystery!' });
    expect(onUpdateNode.mock.calls[0]?.[1]).not.toHaveProperty('props');
    expect(onUpdateNode.mock.calls[0]?.[1]).not.toHaveProperty('type');
  });

  it('"Delete node" passes a selection of one node', async () => {
    const { onDelete } = setup(nodeSelection('n_srv'));

    await userEvent.click(screen.getByTestId('inspector-delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith({ nodes: ['n_srv'], edges: [] });
  });
});

describe('Inspector: the edges of a node', () => {
  const rows = () => screen.getAllByTestId('inspector-edge-row');

  it('a node without edges shows an explanation instead of an empty list', () => {
    const lonely: SchemaFile = { ...schema, edges: [] };

    setup(nodeSelection('n_srv'), { schema: lonely });
    expect(screen.getByTestId('inspector-no-edges').textContent).toBe(
      'У узла нет связей. Протяните линию от его точки соединения.',
    );
    expect(screen.queryAllByTestId('inspector-edge-row')).toHaveLength(0);
  });

  it('a node with edges has no explanation', () => {
    setup(nodeSelection('n_srv'));
    expect(screen.queryByTestId('inspector-no-edges')).toBeNull();
  });

  it('shows outgoing, incoming and two-way ones with type and direction', () => {
    setup(nodeSelection('n_srv'));
    const byId = Object.fromEntries(
      rows().map((element) => [element.getAttribute('data-edge-id'), element] as const),
    );

    expect(rows()).toHaveLength(3);
    expect(byId.e_out?.textContent).toBe('Messages DBData, исходящая');
    expect(byId.e_in?.textContent).toBe('Chat UIHTTP, входящая');
    expect(byId.e_both?.textContent).toBe('Chat UIWebSocket, в обе стороны');
    expect(byId.e_out?.getAttribute('data-direction')).toBe('outgoing');
    expect(byId.e_in?.getAttribute('data-direction')).toBe('incoming');
    expect(byId.e_both?.getAttribute('data-direction')).toBe('both');
  });

  it('from the receiving side the same edge is incoming, not outgoing', () => {
    setup(nodeSelection('n_db'));
    const row = within(screen.getByTestId('inspector')).getAllByTestId('inspector-edge-row');
    const byId = Object.fromEntries(
      row.map((element) => [element.getAttribute('data-edge-id'), element] as const),
    );

    expect(byId.e_out?.textContent).toBe('Chat ServerData, входящая');
    expect(byId.e_odd?.textContent).toBe('Mysterycarrier-pigeon, исходящая');
  });

  it('a click on a row selects the edge', async () => {
    const { onSelect } = setup(nodeSelection('n_srv'));
    const row = rows().find((element) => element.getAttribute('data-edge-id') === 'e_in');

    await userEvent.click(row!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ nodes: [], edges: ['e_in'] });
  });
});

describe('Inspector: an edge', () => {
  it('shows the type, name, description, from and to; the id only in the header title', () => {
    setup(edgeSelection('e_both'));
    expect(screen.getByTestId('inspector-type').textContent).toBe('WebSocket');
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('inspector-description') as HTMLTextAreaElement).value).toBe(
      'Сокет',
    );
    expect(screen.getByTestId('inspector-from').textContent).toBe('Chat UI');
    expect(screen.getByTestId('inspector-to').textContent).toBe('Chat Server');
    expect(screen.queryByText(/^ID:/)).toBeNull();
    expect(screen.getByRole('heading', { level: 2 }).getAttribute('title')).toBe('e_both');
    expect(screen.getByRole('button', { name: 'Удалить связь' })).toBe(
      screen.getByTestId('inspector-delete'),
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Связь без названия');
  });

  it('"From" and "To" are not swapped', () => {
    setup(edgeSelection('e_out'));
    const from = screen.getByTestId('inspector-from');
    const to = screen.getByTestId('inspector-to');

    expect(from.textContent).toBe('Chat Server');
    expect(to.textContent).toBe('Messages DB');
    expect(screen.getByText('Откуда').parentElement?.contains(from)).toBe(true);
    expect(screen.getByText('Куда').parentElement?.contains(to)).toBe(true);
  });

  it('a click on "From" and "To" selects that node', async () => {
    const { onSelect } = setup(edgeSelection('e_out'));

    await userEvent.click(screen.getByTestId('inspector-from'));
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: ['n_srv'], edges: [] });
    await userEvent.click(screen.getByTestId('inspector-to'));
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: ['n_db'], edges: [] });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('editing the name and description: each patch has only the changed field', async () => {
    const { onUpdateEdge } = setup(edgeSelection('e_in'));

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    expect(onUpdateEdge).toHaveBeenLastCalledWith('e_in', { name: 'Вход!' });
    await userEvent.type(screen.getByTestId('inspector-description'), 'q');
    expect(onUpdateEdge).toHaveBeenLastCalledWith('e_in', { description: 'q' });
    expect(onUpdateEdge).toHaveBeenCalledTimes(2);
  });

  it('clearing the edge name sends an empty string (the name is optional)', async () => {
    const { onUpdateEdge } = setup(edgeSelection('e_in'));

    await userEvent.clear(screen.getByTestId('inspector-name'));
    expect(onUpdateEdge).toHaveBeenLastCalledWith('e_in', { name: '' });
  });

  it('changing the type: the patch has type only, the rest of the edge stays', async () => {
    const { onUpdateEdge } = setup(edgeSelection('e_both'));

    await pickType('gRPC');
    expect(onUpdateEdge).toHaveBeenCalledTimes(1);
    const [id, patch] = onUpdateEdge.mock.calls[0] as [string, object];

    expect(id).toBe('e_both');
    expect(patch).toEqual({ type: 'grpc' });

    const after = structuredClone(schema);

    updateEdge(after, id, patch);
    expect(after.edges[2]).toEqual({
      id: 'e_both',
      type: 'grpc',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      description: 'Сокет',
      props: { qos: 1 },
      future: 'связь-неизвестное-поле',
    });
  });

  it('all registry edge types are in the list', async () => {
    setup(edgeSelection('e_in'));
    await userEvent.click(screen.getByTestId('inspector-type'));
    const names = (await screen.findAllByRole('option')).map((element) => element.textContent);

    expect(names).toEqual(['HTTP', 'WebSocket', 'gRPC', 'Async', 'Data', 'Generic']);
  });

  it('an unknown edge type is shown as is', () => {
    setup(edgeSelection('e_odd'));
    expect(screen.getByTestId('inspector-type').textContent).toBe('carrier-pigeon');
  });

  it('"Delete edge" passes a selection of one edge', async () => {
    const { onDelete } = setup(edgeSelection('e_in'));

    await userEvent.click(screen.getByTestId('inspector-delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith({ nodes: [], edges: ['e_in'] });
  });
});

describe('Inspector: property controls', () => {
  it('a selection change shows the new node data, the draft does not carry over', async () => {
    const { rerender, props } = setup(nodeSelection('n_srv'));

    await userEvent.type(screen.getByTestId('inspector-name'), 'ZZ');
    rerender(<Inspector {...props} selection={nodeSelection('n_ui')} />);
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat UI');
  });

  it('the value comes from the schema: after an outside edit the field shows the new one', () => {
    const { rerender, props } = setup(nodeSelection('n_ui'));
    const next = structuredClone(schema);

    next.nodes[1]!.name = 'Chat UI v2';
    rerender(<Inspector {...props} schema={next} />);
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat UI v2');
  });
});

describe('Inspector: «Сбросить изломы»', () => {
  const resetButton = () => screen.queryByRole('button', { name: 'Сбросить изломы' });

  it('an edge with bends has the button and passes the edge id', async () => {
    const onResetBends = vi.fn();

    setup(edgeSelection('e_in'), { schema: { ...schema, hasBends: true }, onResetBends });
    await userEvent.click(resetButton()!);
    expect(onResetBends).toHaveBeenCalledTimes(1);
    expect(onResetBends).toHaveBeenCalledWith('e_in');
  });

  it('no button without bends, on a node and without a handler', () => {
    const onResetBends = vi.fn();
    const { unmount } = setup(edgeSelection('e_in'), { onResetBends });

    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();
    unmount();
    const bent = { ...schema, hasBends: true };
    const second = setup(nodeSelection('n_ui'), { schema: bent, onResetBends });

    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();
    second.unmount();
    setup(edgeSelection('e_in'), { schema: bent });
    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();
  });

  it('the accessible name in en and uk', () => {
    const onResetBends = vi.fn();
    const bent = { ...schema, hasBends: true };

    initI18n('en');
    const first = setup(edgeSelection('e_in'), { schema: bent, onResetBends });

    expect(screen.getByRole('button', { name: 'Reset bends' })).toBeTruthy();
    first.unmount();
    initI18n('uk');
    setup(edgeSelection('e_in'), { schema: bent, onResetBends });
    expect(screen.getByRole('button', { name: 'Скинути злами' })).toBeTruthy();
  });
});

describe('Inspector: the entry to contracts for several items', () => {
  const chain = {
    kind: 'chain',
    selection: { kind: 'chain', queueId: 'q', edges: ['e_in', 'e_out'] },
    names: { first: 'Chat UI', second: 'Messages DB', queue: 'Очередь' },
  } as const;

  it('a chain: the button stands before delete and opens the chain', async () => {
    const onOpenContracts = vi.fn();

    setup({ nodes: [], edges: ['e_in', 'e_out'] }, { entry: chain, onOpenContracts });
    const button = screen.getByTestId('contracts-entry');
    const del = screen.getByTestId('inspector-delete');

    expect(button.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(button);
    expect(onOpenContracts).toHaveBeenCalledWith(chain.selection);
  });

  it('an unsuitable selection: a hint instead of the button', () => {
    setup(
      { nodes: ['n_srv'], edges: ['e_in'] },
      { entry: { kind: 'hint', reason: 'mixed' }, onOpenContracts: vi.fn() },
    );
    expect(screen.getByTestId('contracts-hint')).toBeTruthy();
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
  });

  it('without an entry or a handler neither button nor hint (the former panel)', () => {
    setup({ nodes: [], edges: ['e_in', 'e_out'] }, { entry: chain });
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
    expect(screen.queryByTestId('contracts-hint')).toBeNull();
  });
});
