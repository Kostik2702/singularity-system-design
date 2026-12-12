import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '../editor';
import { ModelError } from '../model/ops';
import type { Point } from './geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from './metrics';
import { NODE_TYPE_MIME, acceptsNodeDrag, handleDrop, type DragEventLike } from './palette-drop';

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
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);
      return { ok: true } as const;
    },
    onRejected,
    toFlowPosition,
    newId: () => 'n_new',
    ...overrides,
  };
  return { deps, commands, onRejected, toFlowPosition };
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
