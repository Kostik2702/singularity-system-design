import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '../editor';
import { blankSchema } from '../model/fixtures';
import type { SchemaFile } from '../model';
import { ModelError } from '../model/ops';
import type { Point } from './geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from './metrics';
import {
  NODE_TYPE_MIME,
  acceptsNodeDrag,
  freeCorner,
  handleDrop,
  placedNodes,
  type DragEventLike,
} from './palette-drop';

function dragEvent(value: string | null, clientX = 100, clientY = 50) {
  const preventDefault = vi.fn();
  const event: DragEventLike = {
    dataTransfer:
      value === null
        ? null
        : { getData: (type) => (type === NODE_TYPE_MIME ? value : ''), types: [NODE_TYPE_MIME] },
    clientX,
    clientY,
    preventDefault,
  };
  return { event, preventDefault };
}

function dropDeps(overrides: Partial<Parameters<typeof handleDrop>[1]> = {}) {
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const toFlowPosition = vi.fn((screen: Point) => ({ x: screen.x - 300, y: screen.y - 200 }));
  const select = vi.fn();
  const deps = {
    getSchema: () => blankSchema(),
    select,
    dispatch: (command: EditorCommand) => {
      commands.push(command);
      return { ok: true } as const;
    },
    onRejected,
    toFlowPosition,
    newId: () => 'n_new',
    ...overrides,
  };
  return { deps, commands, onRejected, toFlowPosition, select };
}

describe('handleDrop', () => {
  it('creates the node at the canvas coordinates of the drop, not at the screen coordinates', () => {
    const ctx = dropDeps({ toFlowPosition: (s) => ({ x: s.x / 2 + 500, y: s.y / 2 + 700 }) });
    const { event } = dragEvent('service', 200, 100);
    handleDrop(event, ctx.deps);
    expect(ctx.commands).toEqual([
      {
        type: 'addNode',
        args: { id: 'n_new', type: 'service', name: 'Service', position: { x: 504, y: 720 } },
      },
    ]);
  });

  it('hands the screen point to the conversion untouched', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('cache', 123, 45).event, ctx.deps);
    expect(ctx.toFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 123, y: 45 });
  });

  it.each([
    ['on the grid', { x: 200, y: 100 }, { x: 108, y: 72 }],
    ['off the grid', { x: 101.4, y: -5.9 }, { x: 12, y: -36 }],
    ['negative', { x: -300, y: -200 }, { x: -396, y: -228 }],
    ['origin', { x: 0, y: 0 }, { x: -96, y: -36 }],
  ])(
    'puts the centre of the node under the drop point, corner snapped to 12: %s',
    (_l, at, corner) => {
      const ctx = dropDeps({ toFlowPosition: () => at });
      handleDrop(dragEvent('queue').event, ctx.deps);
      const command = ctx.commands[0];
      expect(command?.type === 'addNode' && command.args.position).toEqual(corner);
    },
  );

  it.each([
    ['queue', { x: 720, y: 640 }],
    ['queue', { x: 613, y: 508 }],
    ['queue', { x: 101, y: 53 }],
    ['queue', { x: -37, y: -81 }],
    ['queue', { x: 5, y: 7 }],
    ['note', { x: 720, y: 640 }],
    ['note', { x: 613, y: 508 }],
    ['note', { x: 17, y: 29 }],
    ['note', { x: -37, y: -81 }],
  ])(
    'puts the centre of a dropped %s within 6 of the unsnapped point %o and the corner on the grid',
    (key, at) => {
      const ctx = dropDeps({ toFlowPosition: () => at });
      handleDrop(dragEvent(key).event, ctx.deps);
      const command = ctx.commands[0];
      const position = command?.type === 'addNode' ? command.args.position : undefined;
      expect(position).toBeDefined();
      const height = key === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;
      expect(Math.abs((position?.x ?? 1e9) + NODE_WIDTH / 2 - at.x)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.y ?? 1e9) + height / 2 - at.y)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.x ?? 1) % 12)).toBe(0);
      expect(Math.abs((position?.y ?? 1) % 12)).toBe(0);
    },
  );

  it('centres a note by its own height (88), not by the height of the other nodes', () => {
    const ctx = dropDeps({ toFlowPosition: () => ({ x: 200, y: 100 }) });
    handleDrop(dragEvent('note').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 108, y: 60 });
  });

  it('puts the node at the corner `cornerAt` gives for the drop point and the type', () => {
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const ctx = dropDeps({ toFlowPosition: () => ({ x: 700, y: 650 }), cornerAt });
    handleDrop(dragEvent('note').event, ctx.deps);
    expect(cornerAt).toHaveBeenCalledExactlyOnceWith({ x: 700, y: 650 }, 'note');
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 60, y: 24 });
  });

  it('does not ask `cornerAt` for a value that is not a node type', () => {
    const cornerAt = vi.fn(() => ({ x: 0, y: 0 }));
    const ctx = dropDeps({ cornerAt });
    handleDrop(dragEvent('teleporter').event, ctx.deps);
    expect(cornerAt).not.toHaveBeenCalled();
    expect(ctx.commands).toEqual([]);
  });

  it('names the node after the label of the type', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('gateway').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.name).toBe('Gateway');
  });

  it.each([
    ['empty', ''],
    ['unknown type', 'teleporter'],
    ['inherited property name', 'constructor'],
    ['wrong case', 'Service'],
  ])('creates nothing for a %s value', (_label, value) => {
    const ctx = dropDeps();
    handleDrop(dragEvent(value).event, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('creates nothing when the drag carries no data at all', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent(null).event, ctx.deps);
    expect(ctx.commands).toEqual([]);
  });

  it('always cancels the browser default, even for a value it ignores', () => {
    const ctx = dropDeps();
    const { event, preventDefault } = dragEvent('teleporter');
    handleDrop(event, ctx.deps);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('reports a rejected addNode', () => {
    const error = new ModelError('invalid_position', 'bad');
    const ctx = dropDeps({ dispatch: () => ({ ok: false, error }) });
    handleDrop(dragEvent('service').event, ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

const schemaWith = (...at: [string, string, number, number][]): SchemaFile =>
  blankSchema({
    nodes: at.map(([id, type]) => ({ id, type, name: id })),
    layout: {
      nodes: Object.fromEntries(at.map(([id, , x, y]) => [id, { x, y }])),
      edges: {},
    },
  });

describe('handleDrop: selection and overlap', () => {
  it('selects the node it added, and only after the command was accepted', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('service').event, ctx.deps);
    expect(ctx.select).toHaveBeenCalledExactlyOnceWith({ nodes: ['n_new'], edges: [] });
    const refused = dropDeps({
      dispatch: () => ({ ok: false, error: new ModelError('invalid_position', 'bad') }),
    });
    handleDrop(dragEvent('service').event, refused.deps);
    expect(refused.select).not.toHaveBeenCalled();
  });

  it('selects nothing for a value that is not a node type', () => {
    const ctx = dropDeps();
    handleDrop(dragEvent('teleporter').event, ctx.deps);
    expect(ctx.select).not.toHaveBeenCalled();
  });

  it('moves a node dropped 5 px from the centre of another down and to the right until it covers none', () => {
    // the drop point (200, 100) puts the corner of a service at (108, 72)
    const ctx = dropDeps({
      toFlowPosition: () => ({ x: 205, y: 100 }),
      getSchema: () => schemaWith(['n1', 'service', 108, 72]),
    });
    handleDrop(dragEvent('service').event, ctx.deps);
    const command = ctx.commands[0];
    const at = command?.type === 'addNode' ? command.args.position : undefined;
    // 64 high: the first shift of 24 that clears the node in y is 3 steps (72 >= 64)
    expect(at).toEqual({ x: 108 + 72, y: 72 + 72 });
  });

  it('keeps the place of a node dropped on free ground', () => {
    const ctx = dropDeps({
      toFlowPosition: () => ({ x: 200, y: 100 }),
      getSchema: () => schemaWith(['n1', 'service', 600, 600]),
    });
    handleDrop(dragEvent('service').event, ctx.deps);
    const command = ctx.commands[0];
    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 108, y: 72 });
  });

  it('asks `cornerAt` again for every shift, so that the keep-clear rules apply to the moved place', () => {
    const cornerAt = vi.fn((c: Point) => ({ x: c.x, y: c.y }));
    const ctx = dropDeps({
      toFlowPosition: () => ({ x: 100, y: 100 }),
      cornerAt,
      getSchema: () => schemaWith(['n1', 'service', 100, 100]),
    });
    handleDrop(dragEvent('service').event, ctx.deps);
    expect(cornerAt.mock.calls.map(([c]) => c)).toEqual([
      { x: 100, y: 100 },
      { x: 124, y: 124 },
      { x: 148, y: 148 },
      { x: 172, y: 172 },
    ]);
  });
});

describe('freeCorner', () => {
  const start = { x: 100, y: 100 };

  it('returns the start when the node there would touch no other', () => {
    expect(freeCorner(start, 'service', [])).toEqual(start);
    // next to a node (edges meet) is not an overlap
    expect(
      freeCorner(start, 'service', [
        { typeKey: 'service', position: { x: 100 + NODE_WIDTH, y: 100 } },
      ]),
    ).toEqual(start);
  });

  it('moves down and to the right by 2 * SNAP_STEP (24) at a time until it clears every node', () => {
    const nodes = [{ typeKey: 'service', position: { x: 100, y: 100 } }];
    expect(freeCorner(start, 'service', nodes)).toEqual({ x: 172, y: 172 });
  });

  it('measures the existing node by its own type (a note is 88 high)', () => {
    const nodes = [{ typeKey: 'note', position: { x: 100, y: 100 } }];
    // 88 high: 4 steps (96)
    expect(freeCorner(start, 'service', nodes)).toEqual({ x: 196, y: 196 });
  });

  it('steps over a row of nodes that each cover the next place', () => {
    const nodes = [
      { typeKey: 'service', position: { x: 100, y: 100 } },
      { typeKey: 'service', position: { x: 124, y: 124 } },
    ];
    expect(freeCorner(start, 'service', nodes)).toEqual({ x: 196, y: 196 });
  });

  it('ends even when the place cannot move on', () => {
    const at = vi.fn(() => start);
    const nodes = [{ typeKey: 'service', position: start }];
    expect(freeCorner(start, 'service', nodes, at)).toEqual(start);
    expect(at.mock.calls.length).toBe(64);
  });
});

describe('placedNodes', () => {
  it('lists the nodes that have a place, with their types', () => {
    const schema = schemaWith(['a', 'service', 1, 2], ['b', 'note', 3, 4]);
    schema.nodes.push({ id: 'lost', type: 'db', name: 'x' });
    expect(placedNodes(schema)).toEqual([
      { typeKey: 'service', position: { x: 1, y: 2 } },
      { typeKey: 'note', position: { x: 3, y: 4 } },
    ]);
  });
});

describe('acceptsNodeDrag', () => {
  it('accepts only a drag that carries the palette type', () => {
    expect(acceptsNodeDrag({ dataTransfer: { getData: () => '', types: [NODE_TYPE_MIME] } })).toBe(
      true,
    );
    expect(acceptsNodeDrag({ dataTransfer: { getData: () => '', types: ['text/plain'] } })).toBe(
      false,
    );
    expect(acceptsNodeDrag({ dataTransfer: null })).toBe(false);
  });
});
