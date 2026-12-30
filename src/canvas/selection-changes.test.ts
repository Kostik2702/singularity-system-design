import type { EdgeChange, NodeChange } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import { applySelectionChanges, handleEdgeChanges } from './selection-changes';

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

function edgeSelect(id: string, selected: boolean): EdgeChange {
  return {
    id,
    type: 'select',
    selected,
  };
}

function edgeChangeDeps(initial: EditorSelection) {
  let selection = initial;
  const select = vi.fn((next: EditorSelection) => {
    selection = next;
  });

  return { deps: { getSelection: () => selection, select }, select, selection: () => selection };
}

describe('handleEdgeChanges', () => {
  it('writes the selected edges into the editor and leaves the selected nodes alone', () => {
    const context = edgeChangeDeps({ nodes: ['n_ui'], edges: [] });

    handleEdgeChanges([edgeSelect('e_1', true)], context.deps);
    expect(context.selection()).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });
  });

  it('removes a deselected edge', () => {
    const context = edgeChangeDeps({ nodes: [], edges: ['e_1', 'e_2'] });

    handleEdgeChanges([edgeSelect('e_1', false)], context.deps);
    expect(context.selection()).toEqual({ nodes: [], edges: ['e_2'] });
  });

  it('does not call select when nothing changes', () => {
    const context = edgeChangeDeps({ nodes: [], edges: ['e_1'] });

    handleEdgeChanges([edgeSelect('e_1', true), edgeSelect('x', false)], context.deps);
    handleEdgeChanges([], context.deps);
    expect(context.select).not.toHaveBeenCalled();
  });
});
