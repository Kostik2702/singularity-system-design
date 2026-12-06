import type { NodeChange } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand, EditorSelection } from '../editor';
import type { SchemaFile } from '../model';
import { ModelError } from '../model/ops';
import { sampleSchema } from './fixtures';
import type { Point } from './flow-nodes';
import {
  NODE_TYPE_MIME,
  acceptsNodeDrag,
  applySelectionChanges,
  handleDelete,
  handleDrop,
  handleNodeChanges,
  type DragEventLike,
  type NodeChangeDeps,
} from './handlers';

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
        args: { id: 'n_new', type: 'service', name: 'Service', position: { x: 600, y: 756 } },
      },
    ]);
  });

  it('hands the screen point to the conversion untouched', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('cache', 123, 45).event, ctx.deps);
    expect(ctx.toFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 123, y: 45 });
  });

  it('snaps the canvas coordinates to the grid of 12', () => {
    const ctx = dropDeps({ toFlowPosition: () => ({ x: 101.4, y: -5.9 }) });
    handleDrop(dragEvent('queue').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 96, y: 0 });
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
    handleDelete({ nodes: ['n_ui', 'n_note'], edges: [] }, { dispatch, onRejected: vi.fn() });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'removeNodes',
      ids: ['n_ui', 'n_note'],
    });
  });

  it('does nothing when no node is selected', () => {
    const dispatch = vi.fn<(c: EditorCommand) => { ok: true }>(() => ({ ok: true }));
    handleDelete({ nodes: [], edges: [] }, { dispatch, onRejected: vi.fn() });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('reports a rejected removal', () => {
    const error = new ModelError('not_found', 'gone');
    const onRejected = vi.fn();
    handleDelete(
      { nodes: ['x'], edges: [] },
      { dispatch: () => ({ ok: false, error }), onRejected },
    );
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});
