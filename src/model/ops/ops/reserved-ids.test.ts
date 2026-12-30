import { produce } from 'immer';
import { afterEach, describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  setEdgeWaypoints,
} from '@/model/ops/index';
import { base, run } from './testing/base-graph';

describe('ids that are Object.prototype keys', () => {
  const polluters = ['waypoints', 'x', 'y'] as const;
  const clean = () => {
    for (const target of [Object, Object.prototype] as object[]) {
      for (const key of polluters) {
        delete (target as Record<string, unknown>)[key];
      }
    }
  };

  // A red run must not infect the other tests
  afterEach(clean);

  function expectNoPollution() {
    for (const target of [Object, Object.prototype]) {
      for (const key of polluters) {
        expect(Object.hasOwn(target, key)).toBe(false);
      }
    }

    expect(({} as Record<string, unknown>)['waypoints']).toBeUndefined();
  }

  const withNode = (id: string): SchemaFile => {
    const schema = base();

    schema.nodes.push({ id, type: 'db', name: 'Proto' });

    return schema;
  };

  const withEdge = (id: string): SchemaFile => {
    const schema = base();

    schema.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: 'b' } });

    return schema;
  };

  const points = [{ x: 7, y: 8 }];

  // The other reserved ids are refused, see ops.prototype-keys.test.ts
  for (const id of ['toString']) {
    describe(`id "${id}"`, () => {
      it('addNode writes an own layout entry', () => {
        const next = run((draft) =>
          addNode(draft, { id, type: 'db', name: 'P', position: { x: 1, y: 2 } }),
        );

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(true);
        expect(next.layout.nodes[id]).toEqual({ x: 1, y: 2 });
        expectNoPollution();
      });

      it('addEdge writes an own layout entry', () => {
        const next = run((draft) => addEdge(draft, { id, type: 'http', from: 'a', to: 'b' }));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(true);
        expect(next.layout.edges[id]).toEqual({ waypoints: [] });
        expectNoPollution();
      });

      it('moveNodes creates the own entry when the node has none', () => {
        const next = produce(withNode(id), (draft) => moveNodes(draft, [{ id, x: 11, y: 12 }]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(true);
        expect(next.layout.nodes[id]).toEqual({ x: 11, y: 12 });
        expectNoPollution();
      });

      it('moveNodes updates an existing own entry', () => {
        const source = withNode(id);

        source.layout.nodes[id] = { x: 1, y: 1 };
        const next = produce(source, (draft) => moveNodes(draft, [{ id, x: 11, y: 12 }]));

        expect(next.layout.nodes[id]).toEqual({ x: 11, y: 12 });
        expectNoPollution();
      });

      it('moveNodes: an ordinary id still moves and the other entries stay', () => {
        const next = produce(withNode(id), (draft) =>
          moveNodes(draft, [{ id: 'a', x: 50, y: 60 }]),
        );

        expect(next.layout.nodes['a']).toEqual({ x: 50, y: 60 });
        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expectNoPollution();
      });

      it('setEdgeWaypoints with no entry creates an own entry', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, id, points));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(true);
        expect(next.layout.edges[id]).toEqual({ waypoints: points });
        expectNoPollution();
      });

      it('setEdgeWaypoints replaces waypoints of an existing own entry and keeps its extra keys', () => {
        const source = withEdge(id);

        source.layout.edges[id] = { waypoints: [{ x: 1, y: 1 }], extra: 1 } as never;
        const next = produce(source, (draft) => setEdgeWaypoints(draft, id, points));

        expect(next.layout.edges[id]).toEqual({ waypoints: points, extra: 1 });
        expectNoPollution();
      });

      it('setEdgeWaypoints with an empty list and no entry creates nothing', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, id, []));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expectNoPollution();
      });

      it('setEdgeWaypoints on an ordinary edge does not touch the id entry', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, 'e1', points));

        expect(next.layout.edges['e1']).toEqual({ waypoints: points });
        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expectNoPollution();
      });

      it('removeNodes drops the own entry and the attached edge entry', () => {
        const source = withNode(id);

        source.layout.nodes[id] = { x: 1, y: 1 };
        source.edges.push({ id: 'ep', type: 'http', from: { node: id }, to: { node: 'a' } });
        source.layout.edges['ep'] = { waypoints: [] };
        const next = produce(source, (draft) => removeNodes(draft, [id]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(Object.hasOwn(next.layout.edges, 'ep')).toBe(false);
        expect(next.nodes.map((node) => node.id)).toEqual(['a', 'b', 'c']);
        expectNoPollution();
      });

      it('removeNodes of an ordinary node leaves no trace of the id and does not touch Object', () => {
        const next = run((draft) => removeNodes(draft, ['a']));

        expect(Object.hasOwn(next.layout.nodes, 'a')).toBe(false);
        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(typeof Object.prototype[id as 'toString']).toBe('function');
        expectNoPollution();
      });

      it('removeNodes of a node with no layout entry does not delete the inherited member', () => {
        const next = produce(withNode(id), (draft) => removeNodes(draft, [id]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(typeof ({} as Record<string, unknown>)[id]).toBe('function');
        expectNoPollution();
      });

      it('removeEdges drops the own entry', () => {
        const source = withEdge(id);

        source.layout.edges[id] = { waypoints: points };
        const next = produce(source, (draft) => removeEdges(draft, [id]));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3']);
        expectNoPollution();
      });

      it('removeEdges of an edge with no layout entry does not delete the inherited member', () => {
        const next = produce(withEdge(id), (draft) => removeEdges(draft, [id]));

        expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3']);
        expect(typeof ({} as Record<string, unknown>)[id]).toBe('function');
        expectNoPollution();
      });
    });
  }

  it('node id "__proto__" given straight to moveNodes: Immer refuses, nothing reaches Object.prototype', () => {
    expect(() =>
      produce(withNode('__proto__'), (draft) =>
        moveNodes(draft, [{ id: '__proto__', x: 1, y: 2 }]),
      ),
    ).toThrow(/setPrototypeOf/);
    expectNoPollution();
  });

  it('node id "__proto__" on a plain object: only the layout map prototype changes, not Object.prototype', () => {
    const source = withNode('__proto__');

    moveNodes(source, [{ id: '__proto__', x: 1, y: 2 }]);
    expect(Object.getPrototypeOf(source.layout.nodes)).not.toBe(Object.prototype);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expectNoPollution();
  });
});
