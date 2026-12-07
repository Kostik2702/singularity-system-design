import type { EdgeChange, NodeChange } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import {
  MERGE_WINDOW_MS,
  createEditorStore,
  type EditorCommand,
  type EditorSelection,
  type EditorStore,
} from '../editor';
import type { SchemaFile } from '../model';
import { ModelError } from '../model/ops';
import { sampleSchema } from './fixtures';
import type { Point } from './flow-nodes';
import {
  NODE_TYPE_MIME,
  acceptsNodeDrag,
  applySelectionChanges,
  canConnect,
  handleConnect,
  handleConnectionEnd,
  handleDelete,
  handleDrop,
  handleEdgeChanges,
  handleNodeChanges,
  type DragEventLike,
  type NodeChangeDeps,
} from './handlers';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from './metrics';

const select = (id: string, selected: boolean): NodeChange => ({ id, type: 'select', selected });
const position = (id: string, at: Point, dragging: boolean): NodeChange => ({
  id,
  type: 'position',
  position: at,
  dragging,
});

describe('applySelectionChanges', () => {
  it('adds and removes ids, keeping the order of what stays', () => {
    const next = applySelectionChanges(['a', 'b'], [select('c', true), select('a', false)]);
    expect(next).toEqual(['b', 'c']);
  });

  it('returns the same array when nothing changes', () => {
    const current = ['a', 'b'];
    expect(applySelectionChanges(current, [select('a', true), select('x', false)])).toBe(current);
    expect(applySelectionChanges(current, [])).toBe(current);
  });

  it('ignores changes of other kinds', () => {
    const current = ['a'];
    const other: NodeChange[] = [position('b', { x: 1, y: 1 }, true)];
    expect(applySelectionChanges(current, other)).toBe(current);
  });
});

function nodeChangeDeps(overrides: Partial<NodeChangeDeps> = {}) {
  const schema: SchemaFile = sampleSchema();
  let selection: EditorSelection = { nodes: [], edges: ['e_1'] };
  let dragged: ReadonlyMap<string, Point> = new Map();
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const deps: NodeChangeDeps = {
    getSchema: () => schema,
    getSelection: () => selection,
    select: (next) => {
      selection = next;
    },
    getDragged: () => dragged,
    setDragged: (update) => {
      dragged = update(dragged);
    },
    dispatch: (command) => {
      commands.push(command);
      return { ok: true };
    },
    onRejected,
    ...overrides,
  };
  return {
    deps,
    commands,
    onRejected,
    selection: () => selection,
    dragged: () => dragged,
  };
}

describe('applySelectionChanges: edges', () => {
  it('takes the select changes of edges the same way', () => {
    const change = (id: string, selected: boolean): EdgeChange => ({
      id,
      type: 'select',
      selected,
    });
    expect(applySelectionChanges(['e_1'], [change('e_2', true), change('e_1', false)])).toEqual([
      'e_2',
    ]);
    const current = ['e_1'];
    expect(applySelectionChanges(current, [{ id: 'e_1', type: 'remove' }])).toBe(current);
  });
});

describe('handleNodeChanges: selection', () => {
  it('writes the selected nodes into the editor and leaves the selected edges alone', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges([select('n_ui', true), select('n_ext', true)], ctx.deps);
    expect(ctx.selection()).toEqual({ nodes: ['n_ui', 'n_ext'], edges: ['e_1'] });
    expect(ctx.commands).toEqual([]);
  });

  it('does not call select when the selection is already what the canvas reports', () => {
    const select_ = vi.fn();
    const ctx = nodeChangeDeps({ select: select_ });
    handleNodeChanges([select('n_ui', false)], ctx.deps);
    expect(select_).not.toHaveBeenCalled();
  });
});

describe('handleNodeChanges: drag', () => {
  it('keeps a stream of positions out of the editor', () => {
    const ctx = nodeChangeDeps();
    for (let x = 12; x <= 120; x += 12) {
      handleNodeChanges([position('n_ui', { x, y: x }, true)], ctx.deps);
    }
    expect(ctx.commands).toEqual([]);
    expect(ctx.dragged().get('n_ui')).toEqual({ x: 120, y: 120 });
  });

  it('sends one moveNodes with the final positions when the drag ends, and drops the held positions', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges([position('n_ui', { x: 12, y: 12 }, true)], ctx.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 36 }, true)], ctx.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 36 }, false)], ctx.deps);
    expect(ctx.commands).toEqual([{ type: 'moveNodes', moves: [{ id: 'n_ui', x: 24, y: 36 }] }]);
    expect(ctx.dragged().size).toBe(0);
  });

  it('puts all nodes of a multi-selection drag into the same command', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges(
      [position('n_ui', { x: 12, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      ctx.deps,
    );
    expect(ctx.commands).toHaveLength(1);
    expect(ctx.commands[0]).toEqual({
      type: 'moveNodes',
      moves: [
        { id: 'n_ui', x: 12, y: 0 },
        { id: 'n_ext', x: 252, y: 0 },
      ],
    });
  });

  it('leaves out a node that ended on its old place, and sends nothing when none moved', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges(
      [position('n_ui', { x: 0, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      ctx.deps,
    );
    expect(ctx.commands).toEqual([{ type: 'moveNodes', moves: [{ id: 'n_ext', x: 252, y: 0 }] }]);

    const back = nodeChangeDeps();
    handleNodeChanges([position('n_ui', { x: 36, y: 36 }, true)], back.deps);
    handleNodeChanges([position('n_ui', { x: 0, y: 0 }, false)], back.deps);
    expect(back.commands).toEqual([]);
    expect(back.dragged().size).toBe(0);
  });

  it('skips a node the schema no longer has instead of failing the whole move', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges(
      [position('ghost', { x: 12, y: 12 }, false), position('n_ui', { x: 12, y: 12 }, false)],
      ctx.deps,
    );
    expect(ctx.commands).toEqual([{ type: 'moveNodes', moves: [{ id: 'n_ui', x: 12, y: 12 }] }]);
  });

  it('treats a node without a layout entry as standing at the origin', () => {
    const schema = sampleSchema();
    delete schema.layout.nodes['n_ui'];
    const ctx = nodeChangeDeps({ getSchema: () => schema });
    handleNodeChanges([position('n_ui', { x: 0, y: 0 }, false)], ctx.deps);
    expect(ctx.commands).toEqual([]);
  });

  it('ignores a position change that carries no position', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges([{ id: 'n_ui', type: 'position', dragging: false }], ctx.deps);
    expect(ctx.commands).toEqual([]);
  });

  it('reports a rejected move and still drops the held positions, so the node returns to the editor state', () => {
    const error = new ModelError('invalid_position', 'bad');
    const ctx = nodeChangeDeps({ dispatch: () => ({ ok: false, error }) });
    handleNodeChanges([position('n_ui', { x: 12, y: 12 }, true)], ctx.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 24 }, false)], ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
    expect(ctx.dragged().size).toBe(0);
  });

  it('reports nothing when the move is accepted', () => {
    const ctx = nodeChangeDeps();
    handleNodeChanges([position('n_ui', { x: 24, y: 24 }, false)], ctx.deps);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });
});

describe('handleNodeChanges: arrow keys', () => {
  /** The real editor store behind the handler, with a clock the test drives. */
  function setup() {
    let time = 1_000_000;
    const store: EditorStore = createEditorStore(sampleSchema(), { now: () => time });
    let dragged: ReadonlyMap<string, Point> = new Map();
    const dispatch = vi.fn<NodeChangeDeps['dispatch']>((command, options) =>
      store.getState().dispatch(command, options),
    );
    const deps: NodeChangeDeps = {
      getSchema: () => store.getState().schema,
      getSelection: () => store.getState().selection,
      select: (next) => store.getState().select(next),
      getDragged: () => dragged,
      setDragged: (update) => {
        dragged = update(dragged);
      },
      dispatch,
      onRejected: vi.fn(),
    };
    const at = (id: string) => store.getState().schema.layout.nodes[id];
    /** What React Flow sends for one press: a settled batch at once, no stream before it. */
    const press = (id: string, x: number, y = 0) =>
      handleNodeChanges([position(id, { x, y }, false)], deps);
    /** What React Flow sends for a mouse drag: the stream, then the settled batch. */
    const drag = (id: string, x: number, y = 0) => {
      handleNodeChanges([position(id, { x: x / 2, y }, true)], deps);
      handleNodeChanges([position(id, { x, y }, true)], deps);
      handleNodeChanges([position(id, { x, y }, false)], deps);
    };
    /** Undoes to the bottom of the history; the position of `id` after each step. */
    const undoAll = (id: string) => {
      const steps: (Point | undefined)[] = [];
      while (store.getState().canUndo) {
        store.getState().undo();
        steps.push(at(id));
      }
      return steps;
    };
    return { store, deps, dispatch, at, press, drag, undoAll, wait: (ms: number) => (time += ms) };
  }

  it('puts five presses in a row into one history entry: one undo back to the start, one redo to the end', () => {
    const t = setup();
    for (let i = 1; i <= 5; i++) {
      t.press('n_ui', 12 * i);
      t.wait(30);
    }
    expect(t.at('n_ui')).toEqual({ x: 60, y: 0 });
    t.store.getState().undo();
    expect(t.at('n_ui')).toEqual({ x: 0, y: 0 });
    expect(t.store.getState().canUndo).toBe(false);
    t.store.getState().redo();
    expect(t.at('n_ui')).toEqual({ x: 60, y: 0 });
    expect(t.store.getState().canRedo).toBe(false);
  });

  it('marks a settled batch that had no stream as keyboard, and a drag end as not', () => {
    const t = setup();
    t.press('n_ui', 12);
    expect(t.dispatch).toHaveBeenLastCalledWith(
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 12, y: 0 }] },
      { keyboard: true },
    );
    t.drag('n_ext', 252);
    expect(t.dispatch).toHaveBeenLastCalledWith({
      type: 'moveNodes',
      moves: [{ id: 'n_ext', x: 252, y: 0 }],
    });
  });

  it('does not take a batch for a key press when only some of its nodes were being dragged', () => {
    const t = setup();
    t.deps.setDragged(() => new Map([['n_ui', { x: 6, y: 0 }]]));
    handleNodeChanges(
      [position('n_ui', { x: 12, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      t.deps,
    );
    expect(t.dispatch).toHaveBeenCalledOnce();
    expect(t.dispatch.mock.calls[0]).toHaveLength(1);
  });

  it('takes a press right after a drag for a key press: the held positions are dropped when the drag ends', () => {
    const t = setup();
    t.drag('n_ui', 24);
    t.press('n_ui', 36);
    expect(t.dispatch).toHaveBeenLastCalledWith(expect.anything(), { keyboard: true });
  });

  it('keeps two mouse drags in a row as two entries, however fast', () => {
    const t = setup();
    t.drag('n_ui', 24);
    t.wait(10);
    t.drag('n_ui', 48);
    expect(t.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('starts a new entry for another set of nodes', () => {
    const t = setup();
    t.press('n_ui', 12);
    t.wait(30);
    t.press('n_ui', 24);
    t.wait(30);
    t.press('n_ext', 252);
    t.wait(30);
    handleNodeChanges(
      [position('n_ui', { x: 36, y: 0 }, false), position('n_ext', { x: 264, y: 0 }, false)],
      t.deps,
    );
    expect(t.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 }, // the two nodes together
      { x: 24, y: 0 }, // n_ext alone
      { x: 0, y: 0 }, // n_ui alone
    ]);
  });

  it('starts a new entry after a pause longer than the merge window', () => {
    const t = setup();
    t.press('n_ui', 12);
    t.wait(MERGE_WINDOW_MS + 1);
    t.press('n_ui', 24);
    expect(t.undoAll('n_ui')).toEqual([
      { x: 12, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('presses, a drag, presses: three entries, the drag merges with neither side', () => {
    const t = setup();
    t.press('n_ui', 12);
    t.wait(30);
    t.press('n_ui', 24);
    t.wait(30);
    t.drag('n_ui', 60);
    t.wait(30);
    t.press('n_ui', 72);
    t.wait(30);
    t.press('n_ui', 84);
    expect(t.undoAll('n_ui')).toEqual([
      { x: 60, y: 0 },
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('presses, another command, presses: the other command is not merged through', () => {
    const t = setup();
    t.press('n_ui', 12);
    t.wait(30);
    t.press('n_ui', 24);
    t.wait(30);
    t.store.getState().dispatch({ type: 'updateNode', id: 'n_ui', patch: { name: 'Renamed' } });
    t.wait(30);
    t.press('n_ui', 36);
    t.wait(30);
    t.press('n_ui', 48);
    expect(t.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 },
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(t.store.getState().schema.nodes[0]?.name).toBe('Chat UI');
  });
});

function dragEvent(value: string | null, clientX = 100, clientY = 50) {
  const preventDefault = vi.fn();
  const event: DragEventLike = {
    dataTransfer:
      value === null
        ? null
        : { getData: (type) => (type === NODE_TYPE_MIME ? value : ''), types: [NODE_TYPE_MIME] },
    clientX,
    clientY,
    preventDefault,
  };
  return { event, preventDefault };
}

function dropDeps(overrides: Partial<Parameters<typeof handleDrop>[1]> = {}) {
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const toFlowPosition = vi.fn((screen: Point) => ({ x: screen.x - 300, y: screen.y - 200 }));
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);
      return { ok: true } as const;
    },
    onRejected,
    toFlowPosition,
    newId: () => 'n_new',
    ...overrides,
  };
  return { deps, commands, onRejected, toFlowPosition };
}

describe('handleDrop', () => {
  it('creates the node at the canvas coordinates of the drop, not at the screen coordinates', () => {
    const ctx = dropDeps({ toFlowPosition: (s) => ({ x: s.x / 2 + 500, y: s.y / 2 + 700 }) });
    const { event } = dragEvent('service', 200, 100);
    handleDrop(event, ctx.deps);
    expect(ctx.commands).toEqual([
      {
        type: 'addNode',
        args: { id: 'n_new', type: 'service', name: 'Service', position: { x: 504, y: 720 } },
      },
    ]);
  });

  it('hands the screen point to the conversion untouched', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('cache', 123, 45).event, ctx.deps);
    expect(ctx.toFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 123, y: 45 });
  });

  it.each([
    ['on the grid', { x: 200, y: 100 }, { x: 108, y: 72 }],
    ['off the grid', { x: 101.4, y: -5.9 }, { x: 12, y: -36 }],
    ['negative', { x: -300, y: -200 }, { x: -396, y: -228 }],
    ['origin', { x: 0, y: 0 }, { x: -96, y: -36 }],
  ])(
    'puts the centre of the node under the drop point, corner snapped to 12: %s',
    (_l, at, corner) => {
      const ctx = dropDeps({ toFlowPosition: () => at });
      handleDrop(dragEvent('queue').event, ctx.deps);
      const command = ctx.commands[0];
      expect(command?.type === 'addNode' && command.args.position).toEqual(corner);
    },
  );

  it.each([
    ['queue', { x: 720, y: 640 }],
    ['queue', { x: 613, y: 508 }],
    ['queue', { x: 101, y: 53 }],
    ['queue', { x: -37, y: -81 }],
    ['queue', { x: 5, y: 7 }],
    ['note', { x: 720, y: 640 }],
    ['note', { x: 613, y: 508 }],
    ['note', { x: 17, y: 29 }],
    ['note', { x: -37, y: -81 }],
  ])(
    'puts the centre of a dropped %s within 6 of the unsnapped point %o and the corner on the grid',
    (key, at) => {
      const ctx = dropDeps({ toFlowPosition: () => at });
      handleDrop(dragEvent(key).event, ctx.deps);
      const command = ctx.commands[0];
      const position = command?.type === 'addNode' ? command.args.position : undefined;
      expect(position).toBeDefined();
      const height = key === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;
      expect(Math.abs((position?.x ?? 1e9) + NODE_WIDTH / 2 - at.x)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.y ?? 1e9) + height / 2 - at.y)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.x ?? 1) % 12)).toBe(0);
      expect(Math.abs((position?.y ?? 1) % 12)).toBe(0);
    },
  );

  it('centres a note by its own height (88), not by the height of the other nodes', () => {
    const ctx = dropDeps({ toFlowPosition: () => ({ x: 200, y: 100 }) });
    handleDrop(dragEvent('note').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 108, y: 60 });
  });

  it('names the node after the label of the type', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('gateway').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.name).toBe('Gateway');
  });

  it.each([
    ['empty', ''],
    ['unknown type', 'teleporter'],
    ['inherited property name', 'constructor'],
    ['wrong case', 'Service'],
  ])('creates nothing for a %s value', (_label, value) => {
    const ctx = dropDeps();
    handleDrop(dragEvent(value).event, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('creates nothing when the drag carries no data at all', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent(null).event, ctx.deps);
    expect(ctx.commands).toEqual([]);
  });

  it('always cancels the browser default, even for a value it ignores', () => {
    const ctx = dropDeps();
    const { event, preventDefault } = dragEvent('teleporter');
    handleDrop(event, ctx.deps);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('reports a rejected addNode', () => {
    const error = new ModelError('invalid_position', 'bad');
    const ctx = dropDeps({ dispatch: () => ({ ok: false, error }) });
    handleDrop(dragEvent('service').event, ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe('acceptsNodeDrag', () => {
  it('accepts only a drag that carries the palette type', () => {
    expect(acceptsNodeDrag({ dataTransfer: { getData: () => '', types: [NODE_TYPE_MIME] } })).toBe(
      true,
    );
    expect(acceptsNodeDrag({ dataTransfer: { getData: () => '', types: ['text/plain'] } })).toBe(
      false,
    );
    expect(acceptsNodeDrag({ dataTransfer: null })).toBe(false);
  });
});

describe('handleDelete', () => {
  it('removes all selected nodes with one command', () => {
    const dispatch = vi.fn<(c: EditorCommand) => { ok: true }>(() => ({ ok: true }));
    handleDelete(
      { nodes: ['n_ui', 'n_note'], edges: [] },
      { dispatch, onRejected: vi.fn(), getSchema: sampleSchema },
    );
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'removeNodes',
      ids: ['n_ui', 'n_note'],
    });
  });

  it('does nothing when no node is selected', () => {
    const dispatch = vi.fn<(c: EditorCommand) => { ok: true }>(() => ({ ok: true }));
    handleDelete(
      { nodes: [], edges: [] },
      { dispatch, onRejected: vi.fn(), getSchema: sampleSchema },
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('reports a rejected removal', () => {
    const error = new ModelError('not_found', 'gone');
    const onRejected = vi.fn();
    handleDelete(
      { nodes: ['x'], edges: [] },
      { dispatch: () => ({ ok: false, error }), onRejected, getSchema: sampleSchema },
    );
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

const edgeSelect = (id: string, selected: boolean): EdgeChange => ({
  id,
  type: 'select',
  selected,
});

function edgeChangeDeps(initial: EditorSelection) {
  let selection = initial;
  const select = vi.fn((next: EditorSelection) => {
    selection = next;
  });
  return { deps: { getSelection: () => selection, select }, select, selection: () => selection };
}

describe('handleEdgeChanges', () => {
  it('writes the selected edges into the editor and leaves the selected nodes alone', () => {
    const ctx = edgeChangeDeps({ nodes: ['n_ui'], edges: [] });
    handleEdgeChanges([edgeSelect('e_1', true)], ctx.deps);
    expect(ctx.selection()).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });
  });

  it('removes a deselected edge', () => {
    const ctx = edgeChangeDeps({ nodes: [], edges: ['e_1', 'e_2'] });
    handleEdgeChanges([edgeSelect('e_1', false)], ctx.deps);
    expect(ctx.selection()).toEqual({ nodes: [], edges: ['e_2'] });
  });

  it('does not call select when nothing changes', () => {
    const ctx = edgeChangeDeps({ nodes: [], edges: ['e_1'] });
    handleEdgeChanges([edgeSelect('e_1', true), edgeSelect('x', false)], ctx.deps);
    handleEdgeChanges([], ctx.deps);
    expect(ctx.select).not.toHaveBeenCalled();
  });

  it('a click on a node and its edge changes, reported one after the other, end in the same selection', () => {
    // what React Flow reports for a plain click on a node while an edge is selected
    const ctx = nodeChangeDeps();
    ctx.deps.select({ nodes: ['n_ext'], edges: ['e_1'] });
    handleNodeChanges([select('n_ext', false), select('n_ui', true)], ctx.deps);
    handleEdgeChanges([edgeSelect('e_1', false)], ctx.deps);
    expect(ctx.selection()).toEqual({ nodes: ['n_ui'], edges: [] });
  });

  it('a click on an edge deselects the nodes, a click with a modifier keeps them', () => {
    const plain = nodeChangeDeps();
    plain.deps.select({ nodes: ['n_ui'], edges: [] });
    handleNodeChanges([select('n_ui', false)], plain.deps);
    handleEdgeChanges([edgeSelect('e_1', true)], plain.deps);
    expect(plain.selection()).toEqual({ nodes: [], edges: ['e_1'] });

    const modified = nodeChangeDeps();
    modified.deps.select({ nodes: ['n_ui'], edges: [] });
    handleEdgeChanges([edgeSelect('e_1', true)], modified.deps);
    expect(modified.selection()).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });
  });
});

describe('canConnect', () => {
  const pair = (source: string, target: string) => canConnect(sampleSchema(), { source, target });

  it('accepts two different nodes, also of the external and the unknown kind', () => {
    expect(pair('n_ui', 'n_ext')).toBe(true);
    expect(pair('n_odd', 'n_ui')).toBe(true);
  });

  it('accepts a node with itself, of every kind but a note', () => {
    expect(pair('n_ui', 'n_ui')).toBe(true);
    expect(pair('n_ext', 'n_ext')).toBe(true);
    expect(pair('n_odd', 'n_odd')).toBe(true);
  });

  it('refuses a note with itself', () => {
    expect(pair('n_note', 'n_note')).toBe(false);
  });

  it('refuses a node the schema does not have, also with itself', () => {
    expect(pair('ghost', 'ghost')).toBe(false);
  });

  it('refuses a note at either end', () => {
    expect(pair('n_note', 'n_ui')).toBe(false);
    expect(pair('n_ui', 'n_note')).toBe(false);
  });

  it('refuses a node the schema does not have', () => {
    expect(pair('ghost', 'n_ui')).toBe(false);
    expect(pair('n_ui', 'ghost')).toBe(false);
    expect(pair('constructor', 'n_ui')).toBe(false);
  });

  it('allows a pair that is already joined', () => {
    expect(sampleSchema().edges[0]).toMatchObject({
      from: { node: 'n_ui' },
      to: { node: 'n_ext' },
    });
    expect(pair('n_ui', 'n_ext')).toBe(true);
    expect(pair('n_ext', 'n_ui')).toBe(true);
  });
});

function connectDeps(overrides: Partial<Parameters<typeof handleConnect>[1]> = {}) {
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);
      return { ok: true } as const;
    },
    onRejected,
    getSchema: sampleSchema,
    newId: () => 'e_new',
    ...overrides,
  };
  return { deps, commands, onRejected };
}

describe('handleConnect', () => {
  it('sends exactly one addEdge of the generic type from the source to the target', () => {
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ext' } },
    ]);
  });

  it('does not put the sides it was dragged between into the command', () => {
    const ctx = connectDeps();
    handleConnect(
      { source: 'n_ui', target: 'n_ext', sourceHandle: 'top', targetHandle: 'left' } as never,
      ctx.deps,
    );
    expect(JSON.stringify(ctx.commands)).not.toMatch(/top|left|Handle/);
  });

  it('joins a pair that is already joined once more, with a new id', () => {
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.commands).toHaveLength(1);
  });

  it('sends exactly one addEdge from a node to itself', () => {
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ui' }, ctx.deps);
    expect(ctx.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ui' } },
    ]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it.each([
    ['a note with itself', 'n_note', 'n_note'],
    ['a node the schema does not have, with itself', 'ghost', 'ghost'],
    ['a note as the start', 'n_note', 'n_ui'],
    ['a note as the end', 'n_ui', 'n_note'],
    ['a node the schema does not have', 'ghost', 'n_ui'],
  ])('sends nothing for %s', (_what, source, target) => {
    const ctx = connectDeps();
    handleConnect({ source, target }, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('asks for a new id only when it sends a command', () => {
    const newId = vi.fn(() => 'e_new');
    handleConnect({ source: 'n_note', target: 'n_note' }, connectDeps({ newId }).deps);
    expect(newId).not.toHaveBeenCalled();
  });

  it('reports a rejected addEdge', () => {
    const error = new ModelError('unknown_node', 'gone');
    const ctx = connectDeps({ dispatch: () => ({ ok: false, error }) });
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe('handleConnectionEnd', () => {
  const end = (
    over: string | null,
    extra: Partial<Parameters<typeof handleConnectionEnd>[0]> = {},
  ) => ({
    from: 'n_ui',
    onHandle: false,
    over,
    ...extra,
  });

  it('sends exactly one generic addEdge for a drop on the body of another node', () => {
    const ctx = connectDeps();
    handleConnectionEnd(end('n_ext'), ctx.deps);
    expect(ctx.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ext' } },
    ]);
  });

  it.each([
    ['a note', end('n_note')],
    ['the body of the source node itself', end('n_ui')],
    ['the empty sheet', end(null)],
    ['a node the schema does not have', end('ghost')],
    ['a note as the start', end('n_ext', { from: 'n_note' })],
    ['no connection at all', end('n_ext', { from: null })],
  ])('sends nothing for a drop on %s', (_what, drop) => {
    const ctx = connectDeps();
    handleConnectionEnd(drop, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('leaves a drop on a point to onConnect, so one drag is not two edges', () => {
    const ctx = connectDeps();
    handleConnectionEnd(end('n_ext', { onHandle: true }), ctx.deps);
    expect(ctx.commands).toEqual([]);
  });
});

function deleteDeps(overrides: Partial<Parameters<typeof handleDelete>[1]> = {}) {
  const schema = sampleSchema();
  schema.edges.push(
    { id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } },
    { id: 'e_3', type: 'data', from: { node: 'n_odd' }, to: { node: 'n_note' } },
  );
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);
      return { ok: true } as const;
    },
    onRejected,
    getSchema: () => schema,
    ...overrides,
  };
  return { deps, commands, onRejected };
}

describe('handleDelete: edges', () => {
  it('removes the selected edges with one removeEdges, and nothing else', () => {
    const ctx = deleteDeps();
    handleDelete({ nodes: [], edges: ['e_1', 'e_2'] }, ctx.deps);
    expect(ctx.commands).toEqual([{ type: 'removeEdges', ids: ['e_1', 'e_2'] }]);
  });

  it('sends one removeSelection: the node and only the edge selected on its own', () => {
    const ctx = deleteDeps();
    // React Flow lists e_1 and e_2 because n_ext goes; only e_3 was selected on its own
    handleDelete({ nodes: ['n_ext'], edges: ['e_1', 'e_2', 'e_3'] }, ctx.deps);
    expect(ctx.commands).toEqual([{ type: 'removeSelection', nodes: ['n_ext'], edges: ['e_3'] }]);
  });

  it('sends no removeEdges when every listed edge belongs to a removed node', () => {
    const ctx = deleteDeps();
    handleDelete({ nodes: ['n_ext'], edges: ['e_1', 'e_2'] }, ctx.deps);
    expect(ctx.commands).toEqual([{ type: 'removeNodes', ids: ['n_ext'] }]);
  });

  it('skips an edge id the schema does not have instead of failing the whole delete', () => {
    const ctx = deleteDeps();
    handleDelete({ nodes: [], edges: ['ghost', 'e_2'] }, ctx.deps);
    expect(ctx.commands).toEqual([{ type: 'removeEdges', ids: ['e_2'] }]);
    const none = deleteDeps();
    handleDelete({ nodes: [], edges: ['ghost'] }, none.deps);
    expect(none.commands).toEqual([]);
  });

  it('reports a rejected removeSelection once; it is the only command sent', () => {
    const error = new ModelError('not_found', 'gone');
    const ctx = deleteDeps({ dispatch: () => ({ ok: false, error }) });
    const dispatch = vi.spyOn(ctx.deps, 'dispatch');
    handleDelete({ nodes: ['n_ui'], edges: ['e_2'] }, ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('Delete on a node plus an edge selected on its own is one undo step in a real store', () => {
    const schema = sampleSchema();
    schema.edges.push({ id: 'e_3', type: 'data', from: { node: 'n_odd' }, to: { node: 'n_note' } });
    const store = createEditorStore(schema);
    const before = structuredClone(store.getState().schema);
    const onRejected = vi.fn();
    handleDelete(
      { nodes: ['n_ext'], edges: ['e_3'] },
      {
        dispatch: (command) => store.getState().dispatch(command),
        onRejected,
        getSchema: () => store.getState().schema,
      },
    );
    const after = store.getState().schema;
    expect(after.nodes.some((n) => n.id === 'n_ext')).toBe(false);
    expect(after.edges.some((e) => e.id === 'e_3')).toBe(false);
    store.getState().undo();
    expect(store.getState().schema).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(onRejected).not.toHaveBeenCalled();
  });
});
