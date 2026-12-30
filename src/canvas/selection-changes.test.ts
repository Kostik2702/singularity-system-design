import type { NodeChange } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import {
  edgeDeselected,
  edgeSelected,
  nodeDeselected,
  nodeDragging,
  nodeSelected,
} from './testing/fixtures-changes';
import { applySelectionChanges, handleEdgeChanges } from './selection-changes';

describe('applySelectionChanges', () => {
  it('adds and removes ids, keeping the order of what stays', () => {
    const next = applySelectionChanges(['a', 'b'], [nodeSelected('c'), nodeDeselected('a')]);

    expect(next).toEqual(['b', 'c']);
  });

  it('returns the same array when nothing changes', () => {
    const current = ['a', 'b'];

    expect(applySelectionChanges(current, [nodeSelected('a'), nodeDeselected('x')])).toBe(current);
    expect(applySelectionChanges(current, [])).toBe(current);
  });

  it('ignores changes of other kinds', () => {
    const current = ['a'];
    const other: NodeChange[] = [nodeDragging('b', { x: 1, y: 1 })];

    expect(applySelectionChanges(current, other)).toBe(current);
  });
});

describe('applySelectionChanges: edges', () => {
  it('takes the select changes of edges the same way', () => {
    expect(applySelectionChanges(['e_1'], [edgeSelected('e_2'), edgeDeselected('e_1')])).toEqual([
      'e_2',
    ]);
    const current = ['e_1'];

    expect(applySelectionChanges(current, [{ id: 'e_1', type: 'remove' }])).toBe(current);
  });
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
    const context = edgeChangeDeps({ nodes: ['n_ui'], edges: [] });

    handleEdgeChanges([edgeSelected('e_1')], context.deps);
    expect(context.selection()).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });
  });

  it('removes a deselected edge', () => {
    const context = edgeChangeDeps({ nodes: [], edges: ['e_1', 'e_2'] });

    handleEdgeChanges([edgeDeselected('e_1')], context.deps);
    expect(context.selection()).toEqual({ nodes: [], edges: ['e_2'] });
  });

  it('does not call select when nothing changes', () => {
    const context = edgeChangeDeps({ nodes: [], edges: ['e_1'] });

    handleEdgeChanges([edgeSelected('e_1'), edgeDeselected('x')], context.deps);
    handleEdgeChanges([], context.deps);
    expect(context.select).not.toHaveBeenCalled();
  });
});
