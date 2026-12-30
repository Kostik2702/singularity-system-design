import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DuplicateEdgeError, SNAP_STEP } from '@/canvas';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore, EditorProvider } from '@/editor';
import { blankSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import { useSessionCommands } from './use-session-commands';

function twoNodes(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'Client' },
      { id: 'b', type: 'service', name: 'Service' },
    ],
    edges: [
      { id: 'e1', type: 'generic', from: { node: 'a' }, to: { node: 'b' } },
      { id: 'e2', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 600, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });
}

function setup(isBusy = false) {
  const store = createEditorStore(twoNodes());
  const report = vi.fn<(notice: EditorNotice | null) => void>();
  const session = { store, persistence: { save: vi.fn() } } as unknown as Session;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorProvider store={store}>{children}</EditorProvider>
  );
  const { result } = renderHook(
    () =>
      useSessionCommands({
        session,
        isBusy,
        report,
        canvas: { screenToSheet: (point) => point },
        sheetRef: { current: null },
        measureCorner: () => (corner) => ({ x: corner.x, y: corner.y }),
      }),
    { wrapper },
  );

  return { store, report, commands: result.current };
}

describe('updateEdge', () => {
  it('applies a change of type that makes the edge a copy of another, and says so', () => {
    const { store, report, commands } = setup();

    commands.updateEdge('e1', { type: 'http' });
    expect(store.getState().schema.edges.find((edge) => edge.id === 'e1')?.type).toBe('http');
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'duplicateEdgeRetyped',
      from: 'Client',
      to: 'Service',
      type: 'HTTP',
    });
  });

  it('says nothing for a change of type that makes no copy', () => {
    const { store, report, commands } = setup();

    commands.updateEdge('e1', { type: 'async' });
    expect(store.getState().schema.edges.find((edge) => edge.id === 'e1')?.type).toBe('async');
    expect(report).not.toHaveBeenCalled();
  });

  it('says nothing for a change that leaves the type alone, even when a copy stands already', () => {
    const { store, report, commands } = setup();

    commands.updateEdge('e1', { type: 'http' });
    report.mockClear();
    commands.updateEdge('e1', { name: 'again' });
    expect(store.getState().schema.edges.find((edge) => edge.id === 'e1')?.name).toBe('again');
    expect(report).not.toHaveBeenCalled();
  });
});

describe('addNode', () => {
  it('selects the node it added', () => {
    const { store, commands } = setup();

    commands.addNode('service');
    const added = store.getState().schema.nodes.at(-1);

    expect(added?.type).toBe('service');
    expect(store.getState().selection).toEqual({ nodes: [added?.id], edges: [] });
  });

  it('centres the node on the point of the screen it is given', () => {
    const { store, commands } = setup();

    act(() => commands.addNode('service', { x: 600, y: 400 }));
    const added = store.getState().selection.nodes[0]!;
    // The stub of `measureCorner` puts the corner onto the point it is asked about
    const corner = store.getState().schema.layout.nodes[added]!;

    expect(Math.abs(corner.x - 600)).toBeLessThanOrEqual(SNAP_STEP);
    expect(Math.abs(corner.y - 400)).toBeLessThanOrEqual(SNAP_STEP);
  });

  it('adds nothing while the screen is busy', () => {
    const { store, commands } = setup(true);

    commands.addNode('service');
    expect(store.getState().schema.nodes).toHaveLength(2);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().selection).toEqual({ nodes: [], edges: [] });
  });

  it('selects nothing for a type that is not in the registry', () => {
    const { store, commands } = setup();

    commands.addNode('teleporter');
    expect(store.getState().selection).toEqual({ nodes: [], edges: [] });
    expect(store.getState().schema.nodes).toHaveLength(2);
  });
});

describe('onCommandRejected', () => {
  it('turns a refused duplicate edge into its own notice and any other refusal into `rejected`', () => {
    const { report, commands } = setup();
    const duplicate = { from: 'Client', to: 'Service', type: 'Generic' };

    commands.onCommandRejected(new DuplicateEdgeError(duplicate));
    expect(report).toHaveBeenLastCalledWith({ kind: 'duplicateEdge', ...duplicate });
    const other = new ModelError('not_found', 'x');

    commands.onCommandRejected(other);
    expect(report).toHaveBeenLastCalledWith({ kind: 'rejected', error: other });
  });
});
