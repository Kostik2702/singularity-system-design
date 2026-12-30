import type { EdgeChange, NodeChange } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { NodeChangeDeps } from '@/common/types/canvas/node-moves';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import { MERGE_WINDOW_MS, createEditorStore } from '@/editor';
import { ModelError } from '@/model/ops';
import { sampleSchema } from './fixtures';
import { handleNodeChanges } from './node-moves';
import { handleEdgeChanges } from './selection-changes';

function select(id: string, selected: boolean): NodeChange {
  return { id, type: 'select', selected };
}

function position(id: string, at: Point, dragging: boolean): NodeChange {
  return {
    id,
    type: 'position',
    position: at,
    dragging,
  };
}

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

describe('handleNodeChanges: selection', () => {
  it('writes the selected nodes into the editor and leaves the selected edges alone', () => {
    const context = nodeChangeDeps();

    handleNodeChanges([select('n_ui', true), select('n_ext', true)], context.deps);
    expect(context.selection()).toEqual({ nodes: ['n_ui', 'n_ext'], edges: ['e_1'] });
    expect(context.commands).toEqual([]);
  });

  it('does not call select when the selection is already what the canvas reports', () => {
    const select_ = vi.fn();
    const context = nodeChangeDeps({ select: select_ });

    handleNodeChanges([select('n_ui', false)], context.deps);
    expect(select_).not.toHaveBeenCalled();
  });
});

describe('handleNodeChanges: drag', () => {
  it('keeps a stream of positions out of the editor', () => {
    const context = nodeChangeDeps();

    for (let x = 12; x <= 120; x += 12) {
      handleNodeChanges([position('n_ui', { x, y: x }, true)], context.deps);
    }

    expect(context.commands).toEqual([]);
    expect(context.dragged().get('n_ui')).toEqual({ x: 120, y: 120 });
  });

  it('sends one moveNodes with the final positions when the drag ends, and drops the held positions', () => {
    const context = nodeChangeDeps();

    handleNodeChanges([position('n_ui', { x: 12, y: 12 }, true)], context.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 36 }, true)], context.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 36 }, false)], context.deps);
    expect(context.commands).toEqual([
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 24, y: 36 }] },
    ]);
    expect(context.dragged().size).toBe(0);
  });

  it('puts all nodes of a multi-selection drag into the same command', () => {
    const context = nodeChangeDeps();

    handleNodeChanges(
      [position('n_ui', { x: 12, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      context.deps,
    );
    expect(context.commands).toHaveLength(1);
    expect(context.commands[0]).toEqual({
      type: 'moveNodes',
      moves: [
        { id: 'n_ui', x: 12, y: 0 },
        { id: 'n_ext', x: 252, y: 0 },
      ],
    });
  });

  it('leaves out a node that ended on its old place, and sends nothing when none moved', () => {
    const context = nodeChangeDeps();

    handleNodeChanges(
      [position('n_ui', { x: 0, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      context.deps,
    );
    expect(context.commands).toEqual([
      { type: 'moveNodes', moves: [{ id: 'n_ext', x: 252, y: 0 }] },
    ]);

    const back = nodeChangeDeps();

    handleNodeChanges([position('n_ui', { x: 36, y: 36 }, true)], back.deps);
    handleNodeChanges([position('n_ui', { x: 0, y: 0 }, false)], back.deps);
    expect(back.commands).toEqual([]);
    expect(back.dragged().size).toBe(0);
  });

  it('skips a node the schema no longer has instead of failing the whole move', () => {
    const context = nodeChangeDeps();

    handleNodeChanges(
      [position('ghost', { x: 12, y: 12 }, false), position('n_ui', { x: 12, y: 12 }, false)],
      context.deps,
    );
    expect(context.commands).toEqual([
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 12, y: 12 }] },
    ]);
  });

  it('treats a node without a layout entry as standing at the origin', () => {
    const schema = sampleSchema();

    delete schema.layout.nodes['n_ui'];
    const context = nodeChangeDeps({ getSchema: () => schema });

    handleNodeChanges([position('n_ui', { x: 0, y: 0 }, false)], context.deps);
    expect(context.commands).toEqual([]);
  });

  it('ignores a position change that carries no position', () => {
    const context = nodeChangeDeps();

    handleNodeChanges([{ id: 'n_ui', type: 'position', dragging: false }], context.deps);
    expect(context.commands).toEqual([]);
  });

  it('reports a rejected move and still drops the held positions, so the node returns to the editor state', () => {
    const error = new ModelError('invalid_position', 'bad');
    const context = nodeChangeDeps({ dispatch: () => ({ ok: false, error }) });

    handleNodeChanges([position('n_ui', { x: 12, y: 12 }, true)], context.deps);
    handleNodeChanges([position('n_ui', { x: 24, y: 24 }, false)], context.deps);
    expect(context.onRejected).toHaveBeenCalledExactlyOnceWith(error);
    expect(context.dragged().size).toBe(0);
  });

  it('reports nothing when the move is accepted', () => {
    const context = nodeChangeDeps();

    handleNodeChanges([position('n_ui', { x: 24, y: 24 }, false)], context.deps);
    expect(context.onRejected).not.toHaveBeenCalled();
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

    return {
      store,
      deps,
      dispatch,
      at,
      press,
      drag,
      undoAll,
      wait: (ms: number) => {
        time += ms;

        return time;
      },
    };
  }

  it('puts five presses in a row into one history entry: one undo back to the start, one redo to the end', () => {
    const stage = setup();

    for (let i = 1; i <= 5; i++) {
      stage.press('n_ui', 12 * i);
      stage.wait(30);
    }

    expect(stage.at('n_ui')).toEqual({ x: 60, y: 0 });
    stage.store.getState().undo();
    expect(stage.at('n_ui')).toEqual({ x: 0, y: 0 });
    expect(stage.store.getState().canUndo).toBe(false);
    stage.store.getState().redo();
    expect(stage.at('n_ui')).toEqual({ x: 60, y: 0 });
    expect(stage.store.getState().canRedo).toBe(false);
  });

  it('marks a settled batch that had no stream as keyboard, and a drag end as not', () => {
    const stage = setup();

    stage.press('n_ui', 12);
    expect(stage.dispatch).toHaveBeenLastCalledWith(
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 12, y: 0 }] },
      { isFromKeyboard: true },
    );
    stage.drag('n_ext', 252);
    expect(stage.dispatch).toHaveBeenLastCalledWith({
      type: 'moveNodes',
      moves: [{ id: 'n_ext', x: 252, y: 0 }],
    });
  });

  it('does not take a batch for a key press when only some of its nodes were being dragged', () => {
    const stage = setup();

    stage.deps.setDragged(() => new Map([['n_ui', { x: 6, y: 0 }]]));
    handleNodeChanges(
      [position('n_ui', { x: 12, y: 0 }, false), position('n_ext', { x: 252, y: 0 }, false)],
      stage.deps,
    );
    expect(stage.dispatch).toHaveBeenCalledOnce();
    expect(stage.dispatch.mock.calls[0]).toHaveLength(1);
  });

  it('takes a press right after a drag for a key press: the held positions are dropped when the drag ends', () => {
    const stage = setup();

    stage.drag('n_ui', 24);
    stage.press('n_ui', 36);
    expect(stage.dispatch).toHaveBeenLastCalledWith(expect.anything(), { isFromKeyboard: true });
  });

  it('keeps two mouse drags in a row as two entries, however fast', () => {
    const stage = setup();

    stage.drag('n_ui', 24);
    stage.wait(10);
    stage.drag('n_ui', 48);
    expect(stage.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('starts a new entry for another set of nodes', () => {
    const stage = setup();

    stage.press('n_ui', 12);
    stage.wait(30);
    stage.press('n_ui', 24);
    stage.wait(30);
    stage.press('n_ext', 252);
    stage.wait(30);
    handleNodeChanges(
      [position('n_ui', { x: 36, y: 0 }, false), position('n_ext', { x: 264, y: 0 }, false)],
      stage.deps,
    );
    expect(stage.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 }, // the two nodes together
      { x: 24, y: 0 }, // n_ext alone
      { x: 0, y: 0 }, // n_ui alone
    ]);
  });

  it('starts a new entry after a pause longer than the merge window', () => {
    const stage = setup();

    stage.press('n_ui', 12);
    stage.wait(MERGE_WINDOW_MS + 1);
    stage.press('n_ui', 24);
    expect(stage.undoAll('n_ui')).toEqual([
      { x: 12, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('presses, a drag, presses: three entries, the drag merges with neither side', () => {
    const stage = setup();

    stage.press('n_ui', 12);
    stage.wait(30);
    stage.press('n_ui', 24);
    stage.wait(30);
    stage.drag('n_ui', 60);
    stage.wait(30);
    stage.press('n_ui', 72);
    stage.wait(30);
    stage.press('n_ui', 84);
    expect(stage.undoAll('n_ui')).toEqual([
      { x: 60, y: 0 },
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('presses, another command, presses: the other command is not merged through', () => {
    const stage = setup();

    stage.press('n_ui', 12);
    stage.wait(30);
    stage.press('n_ui', 24);
    stage.wait(30);
    stage.store.getState().dispatch({ type: 'updateNode', id: 'n_ui', patch: { name: 'Renamed' } });
    stage.wait(30);
    stage.press('n_ui', 36);
    stage.wait(30);
    stage.press('n_ui', 48);
    expect(stage.undoAll('n_ui')).toEqual([
      { x: 24, y: 0 },
      { x: 24, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(stage.store.getState().schema.nodes[0]?.name).toBe('Chat UI');
  });
});

function edgeSelect(id: string, selected: boolean): EdgeChange {
  return {
    id,
    type: 'select',
    selected,
  };
}

describe('handleEdgeChanges', () => {
  it('a click on a node and its edge changes, reported one after the other, end in the same selection', () => {
    // what React Flow reports for a plain click on a node while an edge is selected
    const context = nodeChangeDeps();

    context.deps.select({ nodes: ['n_ext'], edges: ['e_1'] });
    handleNodeChanges([select('n_ext', false), select('n_ui', true)], context.deps);
    handleEdgeChanges([edgeSelect('e_1', false)], context.deps);
    expect(context.selection()).toEqual({ nodes: ['n_ui'], edges: [] });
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

describe('handleNodeChanges: the limit of the sheet', () => {
  function limited(x: number) {
    const schema = sampleSchema();

    schema.layout.nodes.n_ui = { x, y: 0 };
    const resync = vi.fn();
    const context = nodeChangeDeps({ getSchema: () => schema, resync });

    return { ...context, resync };
  }

  it('shows a dragged node at the limit, and sends the same place when it is let go', () => {
    const context = limited(7800);

    handleNodeChanges([position('n_ui', { x: 10800, y: 0 }, true)], context.deps);
    expect(context.dragged().get('n_ui')).toEqual({ x: 7992, y: 0 });
    handleNodeChanges([position('n_ui', { x: 10800, y: 0 }, false)], context.deps);
    expect(context.commands).toEqual([
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 7992, y: 0 }] },
    ]);
  });

  it('brings a node from beyond to the limit when it is put back under the pointer', () => {
    const context = limited(20004);

    handleNodeChanges([position('n_ui', { x: 20124, y: 0 }, true)], context.deps);
    handleNodeChanges([position('n_ui', { x: 20004, y: 0 }, true)], context.deps);
    expect(context.dragged().get('n_ui')).toEqual({ x: 7992, y: 0 });
    handleNodeChanges([position('n_ui', { x: 20004, y: 0 }, false)], context.deps);
    expect(context.commands).toEqual([
      { type: 'moveNodes', moves: [{ id: 'n_ui', x: 7992, y: 0 }] },
    ]);
  });

  it('leaves a node beyond the limit that did not move where it is', () => {
    const context = limited(20004);

    handleNodeChanges([position('n_ui', { x: 20004, y: 0 }, false)], context.deps);
    expect(context.commands).toEqual([]);
  });

  it('sends nothing for a key at the limit, and hands the node to the canvas anew', () => {
    const context = limited(7992);

    handleNodeChanges([position('n_ui', { x: 8004, y: 0 }, false)], context.deps);
    expect(context.commands).toEqual([]);
    expect(context.resync).toHaveBeenCalledWith(['n_ui']);
  });

  it('does not hand a node anew when it went where it was asked', () => {
    const context = limited(7800);

    handleNodeChanges([position('n_ui', { x: 7812, y: 0 }, false)], context.deps);
    expect(context.resync).not.toHaveBeenCalled();
  });
});
