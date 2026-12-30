import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { edgeLayout, edgeWaypoints, nodePosition, hasSamePoints } from './layout';

function schemaWith(layout: Record<string, unknown>): Pick<SchemaFile, 'layout'> {
  return { layout: { nodes: {}, edges: {}, ...layout } as SchemaFile['layout'] };
}

// JSON.parse makes "__proto__" an own key, the way a parsed file can carry one.
function parsedKeys<Value>(json: string) {
  return JSON.parse(json) as Record<string, Value>;
}

describe('nodePosition', () => {
  const schema = schemaWith({ nodes: { a: { x: 1, y: 2 } } });

  it('reads an own entry', () => {
    expect(nodePosition(schema, 'a')).toEqual({ x: 1, y: 2 });
  });

  it('is undefined for an unknown id', () => {
    expect(nodePosition(schema, 'b')).toBeUndefined();
  });

  it.each(['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'])(
    'does not read %s from the prototype',
    (id) => {
      expect(nodePosition(schema, id)).toBeUndefined();
    },
  );

  it('reads an own "__proto__" entry', () => {
    const own = schemaWith({ nodes: parsedKeys('{"__proto__":{"x":3,"y":4}}') });

    expect(nodePosition(own, '__proto__')).toEqual({ x: 3, y: 4 });
  });
});

describe('edgeWaypoints and edgeLayout', () => {
  const bends = [{ x: 1, y: 2 }];
  const schema = schemaWith({
    edges: { e: { waypoints: bends, extra: 1 }, empty: { waypoints: [] } },
  });

  it('reads own waypoints without copying', () => {
    expect(edgeWaypoints(schema, 'e')).toBe(bends);
  });

  it('is empty for no entry and for an empty entry', () => {
    expect(edgeWaypoints(schema, 'missing')).toEqual([]);
    expect(edgeWaypoints(schema, 'empty')).toEqual([]);
  });

  it.each(['__proto__', 'constructor', 'prototype', 'toString'])(
    'does not read %s from the prototype',
    (id) => {
      expect(edgeLayout(schema, id)).toBeUndefined();
      expect(edgeWaypoints(schema, id)).toEqual([]);
    },
  );

  it('gives the whole entry, unknown keys included', () => {
    expect(edgeLayout(schema, 'e')).toEqual({ waypoints: bends, extra: 1 });
  });
});

describe('samePoints', () => {
  it('is true for equal lists, including two empty ones', () => {
    expect(hasSamePoints([], [])).toBe(true);
    expect(hasSamePoints([{ x: 1, y: 2 }], [{ x: 1, y: 2 }])).toBe(true);
  });

  // A shorter first list has no point that differs, so `every` alone would call it equal: only the length check rejects it.
  it('is false when the first list is shorter, empty or a prefix of the second', () => {
    const point = { x: 1, y: 2 };
    const second = { x: 3, y: 4 };

    expect(hasSamePoints([], [point])).toBe(false);
    expect(hasSamePoints([point], [point, second])).toBe(false);
  });

  it('is false when the first list is longer', () => {
    const point = { x: 1, y: 2 };
    const second = { x: 3, y: 4 };

    expect(hasSamePoints([point, second], [point])).toBe(false);
    expect(hasSamePoints([point], [])).toBe(false);
  });

  it('is false for another coordinate or another order', () => {
    expect(hasSamePoints([{ x: 1, y: 2 }], [{ x: 1, y: 3 }])).toBe(false);
    expect(hasSamePoints([{ x: 1, y: 2 }], [{ x: 2, y: 2 }])).toBe(false);
    const first = { x: 1, y: 1 };
    const second = { x: 2, y: 2 };

    expect(hasSamePoints([first, second], [second, first])).toBe(false);
  });
});
