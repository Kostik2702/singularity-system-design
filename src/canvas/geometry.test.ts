import { Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import { sampleSchema } from './testing/fixtures';
import { NODE_HANDLES, NO_DRAG, layoutPosition } from './geometry';
import { HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH } from './metrics';

describe('layoutPosition', () => {
  it('is the position the layout holds for the node', () => {
    expect(layoutPosition(sampleSchema(), 'n_ext')).toEqual({ x: 240, y: 0 });
  });

  it('is the origin for a node without a layout entry', () => {
    const schema = sampleSchema();

    delete schema.layout.nodes['n_ext'];
    expect(layoutPosition(schema, 'n_ext')).toEqual({ x: 0, y: 0 });
    expect(layoutPosition(schema, 'no_such_node')).toEqual({ x: 0, y: 0 });
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'reads only its own keys: a node called %s sits at the origin, not on a member of Object.prototype',
    (id) => {
      expect(layoutPosition(sampleSchema(), id)).toEqual({ x: 0, y: 0 });
    },
  );

  it('reads a position the layout does hold under such a name', () => {
    const schema = sampleSchema();

    schema.layout.nodes['constructor'] = { x: 12, y: 24 };
    expect(layoutPosition(schema, 'constructor')).toEqual({ x: 12, y: 24 });
  });

  it('does not change the layout', () => {
    const schema = sampleSchema();
    const before = structuredClone(schema.layout);

    layoutPosition(schema, 'n_ext');
    layoutPosition(schema, 'missing');
    expect(schema.layout).toEqual(before);
  });
});

describe('NO_DRAG', () => {
  it('is an empty map of points', () => {
    const none: ReadonlyMap<string, Point> = NO_DRAG;

    expect(none.size).toBe(0);
    expect(none.get('n_ext')).toBeUndefined();
  });
});

describe('NODE_HANDLES', () => {
  it('has one connection point on each side, each as big as the handle and centred on its side', () => {
    expect(NODE_HANDLES.map((handle) => handle.id)).toEqual([
      Position.Top,
      Position.Right,
      Position.Bottom,
      Position.Left,
    ]);
    const centre = (handle: (typeof NODE_HANDLES)[number]) => ({
      x: handle.x + (handle.width ?? 0) / 2,
      y: handle.y + (handle.height ?? 0) / 2,
    });
    const [top, right, bottom, left] = NODE_HANDLES.map(centre);

    expect(top).toEqual({ x: NODE_WIDTH / 2, y: 0 });
    expect(right).toEqual({ x: NODE_WIDTH, y: NODE_HEIGHT / 2 });
    expect(bottom).toEqual({ x: NODE_WIDTH / 2, y: NODE_HEIGHT });
    expect(left).toEqual({ x: 0, y: NODE_HEIGHT / 2 });

    for (const handle of NODE_HANDLES) {
      expect(handle.width).toBe(HANDLE_SIZE);
      expect(handle.height).toBe(HANDLE_SIZE);
      expect(handle.type).toBe('source');
      expect(handle.position).toBe(handle.id);
    }
  });
});
