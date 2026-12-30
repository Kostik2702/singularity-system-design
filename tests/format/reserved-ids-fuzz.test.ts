// @vitest-environment node
// SSD-190: случайные команды хранилища с id разных классов (зарезервированные, ключи Object.prototype, обычные) против
// независимой модели на Map: id не должен ломать отмену и повтор, портить встроенные объекты или проскакивать мимо резерва.
// Зёрна фиксированы (линейный конгруэнтный генератор), прогон детерминирован.
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';

const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const IDS = [
  ...Object.getOwnPropertyNames(Object.prototype),
  'Constructor',
  'ord1',
  'ord2',
  'ord3',
  '',
  ' constructor',
];

function prng(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 2 ** 32;
  };
}

type Ref = {
  nodes: Map<string, { name: string; props?: unknown }>;
  edges: Map<string, { from: string; to: string; props?: unknown }>;
  ln: Map<string, [number, number]>;
  le: Map<string, string>;
};

function cloneRef(ref: Ref): Ref {
  return structuredClone(ref);
}

function norm(ref: Ref) {
  return JSON.stringify({
    nodes: [...ref.nodes].sort(),
    edges: [...ref.edges].sort(),
    ln: [...ref.ln].sort(),
    le: [...ref.le].sort(),
  });
}

function fromSchema(schema: SchemaFile) {
  return JSON.stringify({
    nodes: schema.nodes
      .map((node) => [
        node.id,
        { name: node.name, ...(node.props === undefined ? {} : { props: node.props }) },
      ])
      .sort(),
    edges: schema.edges
      .map((edge) => [
        edge.id,
        {
          from: edge.from.node,
          to: edge.to.node,
          ...(edge.props === undefined ? {} : { props: edge.props }),
        },
      ])
      .sort(),
    ln: Object.entries(schema.layout.nodes)
      .map(([nodeId, value]) => [nodeId, [value.x, value.y]])
      .sort(),
    le: Object.entries(schema.layout.edges)
      .map(([edgeId, value]) => [edgeId, JSON.stringify(value.waypoints)])
      .sort(),
  });
}

describe('SSD-190: случайные команды с id из Object.prototype против модели на Map', () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`зерно ${seed}`, () => {
      const rnd = prng(seed);
      const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(rnd() * items.length)]!;
      let now = 1_000_000;
      const base: SchemaFile = {
        formatVersion: 1,
        id: 's',
        kind: 'architecture',
        name: 'S',
        nodes: [
          { id: 'a', type: 'client', name: 'a' },
          { id: 'b', type: 'client', name: 'b' },
        ],
        edges: [],
        layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, edges: {} },
      };
      const store = createEditorStore(base, { now: () => now });
      const ref: Ref = {
        nodes: new Map([
          ['a', { name: 'a' }],
          ['b', { name: 'b' }],
        ]),
        edges: new Map(),
        ln: new Map([
          ['a', [0, 0]],
          ['b', [1, 1]],
        ]),
        le: new Map(),
      };
      const undoS: Ref[] = [];
      const redoS: Ref[] = [];
      const protoBefore = Object.getOwnPropertyNames(Object.prototype).join();
      const fnBefore = [
        Object.prototype.toString,
        Object.prototype.hasOwnProperty,
        Object.prototype.valueOf,
      ].map((member) => Reflect.ownKeys(member).join());
      let cur = ref;

      for (let step = 0; step < 60; step++) {
        now += MERGE_WINDOW_MS + 5;
        const ratio = rnd();

        if (ratio < 0.15) {
          if (undoS.length > 0) {
            redoS.push(cur);
            cur = undoS.pop()!;
          }

          store.getState().undo();
        } else if (ratio < 0.25) {
          if (redoS.length > 0) {
            undoS.push(cur);
            cur = redoS.pop()!;
          }

          store.getState().redo();
        } else {
          const id = pick(IDS);
          const kind = Math.floor(rnd() * 6);
          let cmd: EditorCommand;
          let apply: ((x: Ref) => void) | null = null; // null = ожидается отказ
          const nodeIds = [...cur.nodes.keys()];

          if (kind === 0) {
            cmd = {
              type: 'addNode',
              args: { id, type: 'service', name: 'N', position: { x: step, y: step } },
            };

            if (id !== '' && !RESERVED.has(id) && !cur.nodes.has(id) && !cur.edges.has(id)) {
              apply = (x) => {
                x.nodes.set(id, { name: 'N' });
                x.ln.set(id, [step, step]);
              };
            }
          } else if (kind === 1) {
            const from = pick(nodeIds),
              to = pick(nodeIds);

            cmd = { type: 'addEdge', args: { id, type: 'http', from, to } };

            if (id !== '' && !RESERVED.has(id) && !cur.nodes.has(id) && !cur.edges.has(id)) {
              apply = (x) => {
                x.edges.set(id, { from, to });
                x.le.set(id, '[]');
              };
            }
          } else if (kind === 2) {
            cmd = { type: 'moveNodes', moves: [{ id, x: step + 100, y: step + 200 }] };

            if (cur.nodes.has(id)) {
              apply = (x) => {
                x.ln.set(id, [step + 100, step + 200]);
              };
            }
          } else if (kind === 3) {
            cmd = { type: 'removeNodes', ids: [id] };

            if (cur.nodes.has(id)) {
              apply = (x) => {
                x.nodes.delete(id);
                x.ln.delete(id);

                for (const [eid, edge] of [...x.edges]) {
                  if (edge.from === id || edge.to === id) {
                    x.edges.delete(eid);
                    x.le.delete(eid);
                  }
                }
              };
            }
          } else if (kind === 4) {
            const wp = [{ x: step, y: 1 }];

            cmd = { type: 'setEdgeWaypoints', id, waypoints: wp };

            if (cur.edges.has(id)) {
              apply = (x) => {
                x.le.set(id, JSON.stringify(wp));
              };
            }
          } else {
            const props = { constructor: step, [id === '' ? 'k' : id]: step };

            cmd = { type: 'updateNode', id, patch: { props } };

            if (cur.nodes.has(id)) {
              apply = (x) => {
                x.nodes.get(id)!.props = props;
              };
            }
          }

          const res = store.getState().dispatch(cmd);

          if (apply === null) {
            expect(res.ok, `${JSON.stringify(cmd)} должна быть отклонена`).toBe(false);

            if (!res.ok) {
              expect(['invalid_id', 'not_found', 'duplicate_id'].includes(res.error.code)).toBe(
                true,
              );
            }
          } else {
            expect(res.ok, `${JSON.stringify(cmd)} должна пройти`).toBe(true);
            undoS.push(cur);
            redoS.length = 0;
            cur = cloneRef(cur);
            apply(cur);
          }
        }

        // команды без изменения состояния (например, то же перемещение) могут не создать шаг: сверяем только модель
        expect(fromSchema(store.getState().schema), `зерно ${seed}, шаг ${step}`).toBe(norm(cur));
      }

      expect(Object.getOwnPropertyNames(Object.prototype).join()).toBe(protoBefore);
      expect(
        [Object.prototype.toString, Object.prototype.hasOwnProperty, Object.prototype.valueOf].map(
          (member) => Reflect.ownKeys(member).join(),
        ),
      ).toEqual(fnBefore);
    });
  }
});
