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
  lineSpans: Map<string, [number, number]>;
  lineEnds: Map<string, string>;
};

function cloneRef(ref: Ref): Ref {
  return structuredClone(ref);
}

function norm(ref: Ref) {
  return JSON.stringify({
    nodes: [...ref.nodes].sort(),
    edges: [...ref.edges].sort(),
    ln: [...ref.lineSpans].sort(),
    le: [...ref.lineEnds].sort(),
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
      const nextRandom = prng(seed);
      const pick = <Item>(items: readonly Item[]): Item =>
        items[Math.floor(nextRandom() * items.length)]!;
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
        lineSpans: new Map([
          ['a', [0, 0]],
          ['b', [1, 1]],
        ]),
        lineEnds: new Map(),
      };
      const undoStack: Ref[] = [];
      const redoStack: Ref[] = [];
      const protoBefore = Object.getOwnPropertyNames(Object.prototype).join();
      const savesBefore = [
        Object.prototype.toString,
        Object.prototype.hasOwnProperty,
        Object.prototype.valueOf,
      ].map((member) => Reflect.ownKeys(member).join());
      let current = ref;

      for (let step = 0; step < 60; step++) {
        now += MERGE_WINDOW_MS + 5;
        const ratio = nextRandom();

        if (ratio < 0.15) {
          if (undoStack.length > 0) {
            redoStack.push(current);
            current = undoStack.pop()!;
          }

          store.getState().undo();
        } else if (ratio < 0.25) {
          if (redoStack.length > 0) {
            undoStack.push(current);
            current = redoStack.pop()!;
          }

          store.getState().redo();
        } else {
          const id = pick(IDS);
          const kind = Math.floor(nextRandom() * 6);
          let command: EditorCommand;
          let apply: ((reference: Ref) => void) | null = null; // null = ожидается отказ
          const nodeIds = [...current.nodes.keys()];

          if (kind === 0) {
            command = {
              type: 'addNode',
              args: { id, type: 'service', name: 'N', position: { x: step, y: step } },
            };

            if (
              id !== '' &&
              !RESERVED.has(id) &&
              !current.nodes.has(id) &&
              !current.edges.has(id)
            ) {
              apply = (reference) => {
                reference.nodes.set(id, { name: 'N' });
                reference.lineSpans.set(id, [step, step]);
              };
            }
          } else if (kind === 1) {
            const from = pick(nodeIds),
              to = pick(nodeIds);

            command = { type: 'addEdge', args: { id, type: 'http', from, to } };

            if (
              id !== '' &&
              !RESERVED.has(id) &&
              !current.nodes.has(id) &&
              !current.edges.has(id)
            ) {
              apply = (reference) => {
                reference.edges.set(id, { from, to });
                reference.lineEnds.set(id, '[]');
              };
            }
          } else if (kind === 2) {
            command = { type: 'moveNodes', moves: [{ id, x: step + 100, y: step + 200 }] };

            if (current.nodes.has(id)) {
              apply = (reference) => {
                reference.lineSpans.set(id, [step + 100, step + 200]);
              };
            }
          } else if (kind === 3) {
            command = { type: 'removeNodes', ids: [id] };

            if (current.nodes.has(id)) {
              apply = (reference) => {
                reference.nodes.delete(id);
                reference.lineSpans.delete(id);

                for (const [eid, edge] of [...reference.edges]) {
                  if (edge.from === id || edge.to === id) {
                    reference.edges.delete(eid);
                    reference.lineEnds.delete(eid);
                  }
                }
              };
            }
          } else if (kind === 4) {
            const waypointsCommand = [{ x: step, y: 1 }];

            command = { type: 'setEdgeWaypoints', id, waypoints: waypointsCommand };

            if (current.edges.has(id)) {
              apply = (reference) => {
                reference.lineEnds.set(id, JSON.stringify(waypointsCommand));
              };
            }
          } else {
            const props = { constructor: step, [id === '' ? 'k' : id]: step };

            command = { type: 'updateNode', id, patch: { props } };

            if (current.nodes.has(id)) {
              apply = (reference) => {
                reference.nodes.get(id)!.props = props;
              };
            }
          }

          const result = store.getState().dispatch(command);

          if (apply === null) {
            expect(result.ok, `${JSON.stringify(command)} должна быть отклонена`).toBe(false);

            if (!result.ok) {
              expect(['invalid_id', 'not_found', 'duplicate_id'].includes(result.error.code)).toBe(
                true,
              );
            }
          } else {
            expect(result.ok, `${JSON.stringify(command)} должна пройти`).toBe(true);
            undoStack.push(current);
            redoStack.length = 0;
            current = cloneRef(current);
            apply(current);
          }
        }

        // команды без изменения состояния (например, то же перемещение) могут не создать шаг: сверяем только модель
        expect(fromSchema(store.getState().schema), `зерно ${seed}, шаг ${step}`).toBe(
          norm(current),
        );
      }

      expect(Object.getOwnPropertyNames(Object.prototype).join()).toBe(protoBefore);
      expect(
        [Object.prototype.toString, Object.prototype.hasOwnProperty, Object.prototype.valueOf].map(
          (member) => Reflect.ownKeys(member).join(),
        ),
      ).toEqual(savesBefore);
    });
  }
});
