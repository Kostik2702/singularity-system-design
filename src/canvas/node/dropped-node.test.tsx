import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT, SNAP_STEP } from '@/canvas/metrics';
import {
  mount,
  mountWith,
  nodeElement,
  drop,
  dropData,
  prepareSheet,
} from '@/canvas/testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

function firstNodeCorner(store: EditorStore): Point | undefined {
  const { nodes, layout } = store.getState().schema;

  return layout.nodes[nodes[0]?.id ?? ''];
}

describe('Canvas palette drop', () => {
  it('creates a node of the dropped type, named after its label, at the drop point on the grid', () => {
    const store = mount();

    drop(screen.getByTestId('canvas'), 'queue', { x: 501, y: 453 });
    const { nodes, layout } = store.getState().schema;
    const added = nodes.find((node) => node.type === 'queue');

    expect(added?.name).toBe('Queue');
    expect(layout.nodes[added?.id ?? '']).toEqual({ x: 408, y: 420 });
    expect(nodeElement(added?.id ?? '')).toBeTruthy();
  });

  it.each([
    ['queue', 720, 640],
    ['queue', 613, 508],
    ['queue', 101, 53],
    ['note', 613, 508],
    ['note', 117, 77],
  ])(
    'keeps the centre of a dropped %s within half a grid step of the pointer at (%i, %i)',
    (type, x, y) => {
      const store = mount(
        createEditorStore({
          ...sampleSchema(),
          nodes: [],
          edges: [],
          layout: { nodes: {}, edges: {} },
        }),
      );

      drop(screen.getByTestId('canvas'), type, { x, y });
      const corner = firstNodeCorner(store);
      const height = type === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;

      expect(corner).toBeDefined();
      expect(Math.abs((corner?.x ?? 0) + NODE_WIDTH / 2 - x)).toBeLessThanOrEqual(SNAP_STEP / 2);
      expect(Math.abs((corner?.y ?? 0) + height / 2 - y)).toBeLessThanOrEqual(SNAP_STEP / 2);
      expect(Math.abs((corner?.x ?? 1) % SNAP_STEP)).toBe(0);
      expect(Math.abs((corner?.y ?? 1) % SNAP_STEP)).toBe(0);
    },
  );

  it('moves a node dropped at the corner of the sheet in, one grid step from the edges', () => {
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
    );

    drop(screen.getByTestId('canvas'), 'service', { x: 0, y: 0 });
    const { nodes, layout } = store.getState().schema;

    expect(layout.nodes[nodes[0]?.id ?? '']).toEqual({ x: SNAP_STEP, y: SNAP_STEP });
  });

  it('moves a node dropped under the element given as keepClearOf to the nearest place beside it', () => {
    const stamp = document.createElement('div');

    // The sheet is 1000 x 800 in the stub; the stamp lies 16 from its right and bottom edge
    stamp.getBoundingClientRect = () => new DOMRect(680, 700, 304, 84);
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
      { keepClearOf: { current: stamp } },
    );

    drop(screen.getByTestId('canvas'), 'gateway', { x: 950, y: 780 });
    const { nodes, layout } = store.getState().schema;

    // The corner the pointer alone gives is (864, 744), clamped to (804, 720): under the stamp, so
    // it goes up above the stamp's margin (700 - 12 - 64 = 624)
    expect(layout.nodes[nodes[0]?.id ?? '']).toEqual({ x: 804, y: 624 });
  });

  it('measures the stamp once for a drop, however long the search for a place is', () => {
    const measure = vi.fn(() => new DOMRect(680, 700, 304, 84));
    const stamp = document.createElement('div');

    stamp.getBoundingClientRect = measure;
    const store = mount(
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      }),
      { keepClearOf: { current: stamp } },
    );

    drop(screen.getByTestId('canvas'), 'gateway', { x: 500, y: 400 });
    measure.mockClear();
    // The place is taken now: the search asks about many places
    drop(screen.getByTestId('canvas'), 'gateway', { x: 500, y: 400 });
    expect(store.getState().schema.nodes).toHaveLength(2);
    expect(measure).toHaveBeenCalledOnce();
  });

  it.each(['', 'teleporter', 'constructor'])('creates nothing for the value "%s"', (value) => {
    const store = mount();

    drop(screen.getByTestId('canvas'), value);
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
  });

  it('reports a rejected command and keeps showing the editor state', () => {
    const onCommandRejected = vi.fn();
    const store = mountWith({ onCommandRejected });

    // A drop whose pointer position is not a number cannot become a node
    drop(screen.getByTestId('canvas'), 'queue', { x: Number.NaN, y: 10 });
    expect(onCommandRejected).toHaveBeenCalledOnce();
    expect(onCommandRejected.mock.calls[0]?.[0]).toMatchObject({ code: 'invalid_position' });
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });

  it('accepts a dragover of the palette type and ignores any other', () => {
    mount();
    const sheet = screen.getByTestId('canvas');
    const isAccepted = fireEvent.dragOver(sheet, { dataTransfer: dropData('queue') });
    const isOtherAccepted = fireEvent.dragOver(sheet, {
      dataTransfer: { getData: () => '', types: ['text/plain'] },
    });

    // `fireEvent` returns `false` when the default was prevented
    expect(isAccepted).toBe(false);
    expect(isOtherAccepted).toBe(true);
  });
});
