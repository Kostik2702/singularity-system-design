// @vitest-environment node
// SSD-190: отмена и повтор через хранилище для КАЖДОГО ключа Object.prototype, который допустим как id (модульный тест
// хранилища берёт только toString и valueOf), плюс обходные пути: ключи props, упаковка истории, removeSelection.
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '../../src/common/types/editor/store';
import type { SchemaFile } from '../../src/common/types/model/schema/schema';
import type { EditorCommand } from '../../src/common/types/editor/editor-command';
import { createEditorStore, MERGE_WINDOW_MS } from '../../src/editor/core/store';

const RESERVED = ['__proto__', 'constructor', 'prototype'];
const PROTO_KEYS = Object.getOwnPropertyNames(Object.prototype).filter(
  (k) => !RESERVED.includes(k),
);
const EXTRA_IDS = ['Constructor', ' constructor', 'constructor\u200b', 'prototype ', 'сonstructor'];

const base = (): SchemaFile => ({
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
});

let t = 1_000_000;
const fresh = (): EditorStore => createEditorStore(base(), { now: () => t });
const tick = () => (t += MERGE_WINDOW_MS + 1);
const run = (
  s: EditorStore,
  c: EditorCommand,
  o?: Parameters<ReturnType<EditorStore['getState']>['dispatch']>[1],
) => {
  const r = s.getState().dispatch(c, o);

  expect(r).toEqual({ ok: true });
  tick();
};

const snap = () =>
  [
    Object.prototype,
    Object.prototype.hasOwnProperty,
    Object.prototype.toString,
    Object.prototype.valueOf,
    Function.prototype,
    Object,
  ].map((o) => Reflect.ownKeys(o).map(String).sort().join(','));
const st = (s: EditorStore) => s.getState().schema;
const J = (v: unknown) => JSON.stringify(v);

describe('SSD-190: хранилище, каждый допустимый ключ Object.prototype как id узла и id связи', () => {
  for (const id of [...PROTO_KEYS, ...EXTRA_IDS]) {
    it(`id узла ${J(id)}: добавление, перемещения (со склейкой и без), props, изломы связи к нему, removeSelection; отмена до начала и повтор до конца дают те же состояния`, () => {
      const s = fresh();
      const pol = snap();
      const states: string[] = [J(st(s))];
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

      for (const c of cmds) {
        run(s, c);
        states.push(J(st(s)));
      }

      // после removeSelection узла и его связи нет, записей раскладки тоже
      expect(Object.hasOwn(st(s).layout.nodes, id)).toBe(false);
      expect(st(s).edges.map((e) => e.id)).toEqual(['e1']);

      for (let i = cmds.length - 1; i >= 0; i--) {
        s.getState().undo();
        expect(J(st(s))).toBe(states[i]);
      }

      expect(s.getState().canUndo).toBe(false);

      for (let i = 1; i <= cmds.length; i++) {
        s.getState().redo();
        expect(J(st(s))).toBe(states[i]);
      }

      expect(s.getState().canRedo).toBe(false);
      expect(Object.getPrototypeOf(st(s).layout.nodes)).toBe(Object.prototype);
      expect(snap()).toEqual(pol);
    });

    it(`id связи ${J(id)}: добавление, жест излома (один шаг), сброс, удаление; отмена и повтор`, () => {
      const s = fresh();
      const pol = snap();
      const states: string[] = [J(st(s))];
      const step = (c: EditorCommand, o?: { gesture?: string }) => {
        run(s, c, o);
        states.push(J(st(s)));
      };

      step({ type: 'addEdge', args: { id, type: 'http', from: 'b', to: 'a' } });
      step({ type: 'setEdgeWaypoints', id, waypoints: [{ x: 1, y: 1 }] }, { gesture: 'g1' });
      step({ type: 'setEdgeWaypoints', id, waypoints: [{ x: 2, y: 2 }] }, { gesture: 'g1' });
      states.splice(-2, 1); // один жест = один шаг истории: промежуточного состояния нет
      step({ type: 'setEdgeWaypoints', id, waypoints: [] });
      step({ type: 'removeEdges', ids: [id] });
      expect(Object.hasOwn(st(s).layout.edges, id)).toBe(false);

      for (let i = states.length - 2; i >= 0; i--) {
        s.getState().undo();
        expect(J(st(s))).toBe(states[i]);
      }

      expect(s.getState().canUndo).toBe(false);

      for (let i = 1; i < states.length; i++) {
        s.getState().redo();
        expect(J(st(s))).toBe(states[i]);
      }

      expect(snap()).toEqual(pol);
    });
  }

  it('контроль: зарезервированные id тем же хранилищем отвергаются (циклы выше не проходят тривиально)', () => {
    const s = fresh();

    for (const id of RESERVED) {
      const r = s.getState().dispatch({
        type: 'addNode',
        args: { id, type: 'service', name: 'N', position: { x: 0, y: 0 } },
      });

      expect(r.ok).toBe(false);
    }
  });

  it('длинная серия перемещений (не меньше порога упаковки) по id из Object.prototype точно отменяется и повторяется', () => {
    const s = fresh();

    run(s, {
      type: 'addNode',
      args: { id: 'hasOwnProperty', type: 'service', name: 'N', position: { x: 0, y: 0 } },
    });
    run(s, {
      type: 'addNode',
      args: { id: 'toString', type: 'service', name: 'M', position: { x: 0, y: 0 } },
    });
    const before = J(st(s));

    s.getState().dispatch({
      type: 'moveNodes',
      moves: [
        { id: 'hasOwnProperty', x: 100, y: 101 },
        { id: 'toString', x: 200, y: 201 },
        { id: 'a', x: 9, y: 9 },
      ],
    });
    const after = J(st(s));

    s.getState().undo();
    expect(J(st(s))).toBe(before);
    s.getState().redo();
    expect(J(st(s))).toBe(after);
  });

  it('props с ключом "constructor", затем заменены, затем отмена: прежние props возвращаются точно', () => {
    const s = fresh();

    run(s, { type: 'updateNode', id: 'a', patch: { props: { constructor: { deep: 1 }, k: 1 } } });
    run(s, { type: 'updateNode', id: 'a', patch: { props: { constructor: { deep: 2 } } } });
    run(s, {
      type: 'updateEdge',
      id: 'e1',
      patch: { props: { prototype: [1, 2], constructor: null } },
    });
    const mid = J(st(s));

    s.getState().undo();
    s.getState().undo();
    s.getState().undo();
    expect(st(s).nodes[0]!.props).toBeUndefined();
    expect(st(s).edges[0]!.props).toBeUndefined();
    s.getState().redo();
    expect(J(st(s).nodes[0]!.props)).toBe(J({ constructor: { deep: 1 }, k: 1 }));
    s.getState().redo();
    s.getState().redo();
    expect(J(st(s))).toBe(mid);
    expect(Object.hasOwn(st(s).nodes[0]!.props!, 'constructor')).toBe(true);
  });

  it('ключ "constructor" в props и более поздняя замена props целиком, когда props уже держат "constructor" (путь патча остаётся .props)', () => {
    const s = fresh();

    run(s, { type: 'updateNode', id: 'a', patch: { props: { constructor: { x: 1 } } } });
    run(s, { type: 'updateNode', id: 'a', patch: { props: { constructor: { x: 2 }, other: 1 } } });
    s.getState().undo();
    expect(J(st(s).nodes[0]!.props)).toBe(J({ constructor: { x: 1 } }));
    s.getState().redo();
    expect(J(st(s).nodes[0]!.props)).toBe(J({ constructor: { x: 2 }, other: 1 }));
  });
});

describe('SSD-190: хранилище, схема из файла, где у id из Object.prototype НЕТ записей раскладки', () => {
  for (const id of [...PROTO_KEYS, ...EXTRA_IDS]) {
    it(`id ${J(id)}: setEdgeWaypoints и moveNodes создают собственную запись, отмена её убирает`, () => {
      const file = base();

      file.nodes.push({ id, type: 'service', name: 'N' });
      file.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: id } } as never);
      // у узла и связи не может быть общего id: id связи другой, с тем же ключом внутри
      file.edges[file.edges.length - 1]!.id = `E:${id}`;
      file.edges.push({ id: `${id}#`, type: 'http', from: { node: 'a' }, to: { node: 'b' } });
      const s = createEditorStore(file, { now: () => t });
      const before = J(st(s));

      run(s, { type: 'moveNodes', moves: [{ id, x: 9, y: 9 }] });
      expect(Object.hasOwn(st(s).layout.nodes, id)).toBe(true);
      run(s, { type: 'setEdgeWaypoints', id: `${id}#`, waypoints: [{ x: 1, y: 2 }] });
      expect(st(s).layout.edges[`${id}#`]).toEqual({ waypoints: [{ x: 1, y: 2 }] });
      s.getState().undo();
      s.getState().undo();
      expect(J(st(s))).toBe(before);
      s.getState().redo();
      s.getState().redo();
      expect(st(s).layout.nodes[id]).toEqual({ x: 9, y: 9 });
    });
  }

  it('removeSelection с зарезервированным id: not_found, ничего не применено, шага истории нет', () => {
    for (const id of RESERVED) {
      const s = fresh();
      const r = s.getState().dispatch({ type: 'removeSelection', nodes: ['a', id], edges: [] });

      expect(r.ok).toBe(false);

      if (!r.ok) {
        expect(r.error.code).toBe('not_found');
      }

      expect(s.getState().canUndo).toBe(false);
      expect(st(s).nodes.length).toBe(2);
    }
  });
});
