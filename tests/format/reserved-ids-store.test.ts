// @vitest-environment node
// SSD-190: отмена и повтор через хранилище для КАЖДОГО ключа Object.prototype, который допустим как id (модульный тест
// хранилища берёт только toString и valueOf), плюс обходные пути: ключи props, упаковка истории, removeSelection.
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';

const RESERVED = ['__proto__', 'constructor', 'prototype'];
const PROTO_KEYS = Object.getOwnPropertyNames(Object.prototype).filter(
  (name) => !RESERVED.includes(name),
);
const EXTRA_IDS = ['Constructor', ' constructor', 'constructor\u200b', 'prototype ', 'сonstructor'];

function base(): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'O',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, edges: { e1: { waypoints: [] } } },
  };
}

let time = 1_000_000;

function fresh(): EditorStore {
  return createEditorStore(base(), { now: () => time });
}

function tick() {
  time += MERGE_WINDOW_MS + 1;

  return time;
}

function run(
  store: EditorStore,
  command: EditorCommand,
  options?: Parameters<ReturnType<EditorStore['getState']>['dispatch']>[1],
) {
  const result = store.getState().dispatch(command, options);

  expect(result).toEqual({ ok: true });
  tick();
}

function snap() {
  return [
    Object.prototype,
    Object.prototype.hasOwnProperty,
    Object.prototype.toString,
    Object.prototype.valueOf,
    Function.prototype,
    Object,
  ].map((owner) => Reflect.ownKeys(owner).map(String).sort().join(','));
}

function stateOf(store: EditorStore) {
  return store.getState().schema;
}

function toJson(value: unknown) {
  return JSON.stringify(value);
}

describe('SSD-190: хранилище, каждый допустимый ключ Object.prototype как id узла и id связи', () => {
  for (const id of [...PROTO_KEYS, ...EXTRA_IDS]) {
    it(`id узла ${toJson(id)}: добавление, перемещения (со склейкой и без), props, изломы связи к нему, removeSelection; отмена до начала и повтор до конца дают те же состояния`, () => {
      const store = fresh();
      const pol = snap();
      const states: string[] = [toJson(stateOf(store))];
      const cmds: EditorCommand[] = [
        { type: 'addNode', args: { id, type: 'service', name: 'N', position: { x: 10, y: 11 } } },
        { type: 'addEdge', args: { id: 'ex', type: 'http', from: id, to: 'a' } },
        { type: 'moveNodes', moves: [{ id, x: 20, y: 21 }] },
        {
          type: 'moveNodes',
          moves: [
            { id, x: 22, y: 23 },
            { id: 'a', x: 5, y: 5 },
          ],
        },
        {
          type: 'updateNode',
          id,
          patch: { props: { constructor: 'x', prototype: { y: 1 }, toString: 2 } },
        },
        { type: 'updateNode', id, patch: { props: { constructor: 'z' } } },
        {
          type: 'setEdgeWaypoints',
          id: 'ex',
          waypoints: [
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
        },
        { type: 'updateEdge', id: 'ex', patch: { props: { constructor: 1 } } },
        { type: 'removeSelection', nodes: [id], edges: [] },
      ];

      for (const command of cmds) {
        run(store, command);
        states.push(toJson(stateOf(store)));
      }

      // после removeSelection узла и его связи нет, записей раскладки тоже
      expect(Object.hasOwn(stateOf(store).layout.nodes, id)).toBe(false);
      expect(stateOf(store).edges.map((edge) => edge.id)).toEqual(['e1']);

      for (let i = cmds.length - 1; i >= 0; i--) {
        store.getState().undo();
        expect(toJson(stateOf(store))).toBe(states[i]);
      }

      expect(store.getState().canUndo).toBe(false);

      for (let i = 1; i <= cmds.length; i++) {
        store.getState().redo();
        expect(toJson(stateOf(store))).toBe(states[i]);
      }

      expect(store.getState().canRedo).toBe(false);
      expect(Object.getPrototypeOf(stateOf(store).layout.nodes)).toBe(Object.prototype);
      expect(snap()).toEqual(pol);
    });

    it(`id связи ${toJson(id)}: добавление, жест излома (один шаг), сброс, удаление; отмена и повтор`, () => {
      const store = fresh();
      const pol = snap();
      const states: string[] = [toJson(stateOf(store))];
      const step = (command: EditorCommand, options?: { gesture?: string }) => {
        run(store, command, options);
        states.push(toJson(stateOf(store)));
      };

      step({ type: 'addEdge', args: { id, type: 'http', from: 'b', to: 'a' } });
      step({ type: 'setEdgeWaypoints', id, waypoints: [{ x: 1, y: 1 }] }, { gesture: 'g1' });
      step({ type: 'setEdgeWaypoints', id, waypoints: [{ x: 2, y: 2 }] }, { gesture: 'g1' });
      states.splice(-2, 1); // один жест = один шаг истории: промежуточного состояния нет
      step({ type: 'setEdgeWaypoints', id, waypoints: [] });
      step({ type: 'removeEdges', ids: [id] });
      expect(Object.hasOwn(stateOf(store).layout.edges, id)).toBe(false);

      for (let i = states.length - 2; i >= 0; i--) {
        store.getState().undo();
        expect(toJson(stateOf(store))).toBe(states[i]);
      }

      expect(store.getState().canUndo).toBe(false);

      for (let i = 1; i < states.length; i++) {
        store.getState().redo();
        expect(toJson(stateOf(store))).toBe(states[i]);
      }

      expect(snap()).toEqual(pol);
    });
  }

  it('контроль: зарезервированные id тем же хранилищем отвергаются (циклы выше не проходят тривиально)', () => {
    const store = fresh();

    for (const id of RESERVED) {
      const result = store.getState().dispatch({
        type: 'addNode',
        args: { id, type: 'service', name: 'N', position: { x: 0, y: 0 } },
      });

      expect(result.ok).toBe(false);
    }
  });

  it('длинная серия перемещений (не меньше порога упаковки) по id из Object.prototype точно отменяется и повторяется', () => {
    const store = fresh();

    run(store, {
      type: 'addNode',
      args: { id: 'hasOwnProperty', type: 'service', name: 'N', position: { x: 0, y: 0 } },
    });
    run(store, {
      type: 'addNode',
      args: { id: 'toString', type: 'service', name: 'M', position: { x: 0, y: 0 } },
    });
    const before = toJson(stateOf(store));

    store.getState().dispatch({
      type: 'moveNodes',
      moves: [
        { id: 'hasOwnProperty', x: 100, y: 101 },
        { id: 'toString', x: 200, y: 201 },
        { id: 'a', x: 9, y: 9 },
      ],
    });
    const after = toJson(stateOf(store));

    store.getState().undo();
    expect(toJson(stateOf(store))).toBe(before);
    store.getState().redo();
    expect(toJson(stateOf(store))).toBe(after);
  });

  it('props с ключом "constructor", затем заменены, затем отмена: прежние props возвращаются точно', () => {
    const store = fresh();

    run(store, {
      type: 'updateNode',
      id: 'a',
      patch: { props: { constructor: { deep: 1 }, k: 1 } },
    });
    run(store, { type: 'updateNode', id: 'a', patch: { props: { constructor: { deep: 2 } } } });
    run(store, {
      type: 'updateEdge',
      id: 'e1',
      patch: { props: { prototype: [1, 2], constructor: null } },
    });
    const mid = toJson(stateOf(store));

    store.getState().undo();
    store.getState().undo();
    store.getState().undo();
    expect(stateOf(store).nodes[0]!.props).toBeUndefined();
    expect(stateOf(store).edges[0]!.props).toBeUndefined();
    store.getState().redo();
    expect(toJson(stateOf(store).nodes[0]!.props)).toBe(toJson({ constructor: { deep: 1 }, k: 1 }));
    store.getState().redo();
    store.getState().redo();
    expect(toJson(stateOf(store))).toBe(mid);
    expect(Object.hasOwn(stateOf(store).nodes[0]!.props!, 'constructor')).toBe(true);
  });

  it('ключ "constructor" в props и более поздняя замена props целиком, когда props уже держат "constructor" (путь патча остаётся .props)', () => {
    const store = fresh();

    run(store, { type: 'updateNode', id: 'a', patch: { props: { constructor: { x: 1 } } } });
    run(store, {
      type: 'updateNode',
      id: 'a',
      patch: { props: { constructor: { x: 2 }, other: 1 } },
    });
    store.getState().undo();
    expect(toJson(stateOf(store).nodes[0]!.props)).toBe(toJson({ constructor: { x: 1 } }));
    store.getState().redo();
    expect(toJson(stateOf(store).nodes[0]!.props)).toBe(
      toJson({ constructor: { x: 2 }, other: 1 }),
    );
  });
});

describe('SSD-190: хранилище, схема из файла, где у id из Object.prototype НЕТ записей раскладки', () => {
  for (const id of [...PROTO_KEYS, ...EXTRA_IDS]) {
    it(`id ${toJson(id)}: setEdgeWaypoints и moveNodes создают собственную запись, отмена её убирает`, () => {
      const file = base();

      file.nodes.push({ id, type: 'service', name: 'N' });
      file.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: id } } as never);
      // у узла и связи не может быть общего id: id связи другой, с тем же ключом внутри
      file.edges[file.edges.length - 1]!.id = `E:${id}`;
      file.edges.push({ id: `${id}#`, type: 'http', from: { node: 'a' }, to: { node: 'b' } });
      const store = createEditorStore(file, { now: () => time });
      const before = toJson(stateOf(store));

      run(store, { type: 'moveNodes', moves: [{ id, x: 9, y: 9 }] });
      expect(Object.hasOwn(stateOf(store).layout.nodes, id)).toBe(true);
      run(store, { type: 'setEdgeWaypoints', id: `${id}#`, waypoints: [{ x: 1, y: 2 }] });
      expect(stateOf(store).layout.edges[`${id}#`]).toEqual({ waypoints: [{ x: 1, y: 2 }] });
      store.getState().undo();
      store.getState().undo();
      expect(toJson(stateOf(store))).toBe(before);
      store.getState().redo();
      store.getState().redo();
      expect(stateOf(store).layout.nodes[id]).toEqual({ x: 9, y: 9 });
    });
  }

  it('removeSelection с зарезервированным id: not_found, ничего не применено, шага истории нет', () => {
    for (const id of RESERVED) {
      const store = fresh();
      const result = store
        .getState()
        .dispatch({ type: 'removeSelection', nodes: ['a', id], edges: [] });

      expect(result.ok).toBe(false);

      if (!result.ok) {
        expect(result.error.code).toBe('not_found');
      }

      expect(store.getState().canUndo).toBe(false);
      expect(stateOf(store).nodes.length).toBe(2);
    }
  });
});
