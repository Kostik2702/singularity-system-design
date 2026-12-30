import { describe, expect, it, vi } from 'vitest';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { DragEventLike } from '@/common/types/canvas/node/palette-drop';
import type { Point } from '@/common/types/canvas/point';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import { nodeCornerAt } from '@/canvas/geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from '@/canvas/metrics';
import { keepClear } from './keep-clear';
import {
  NODE_TYPE_MIME,
  canAcceptNodeDrag,
  freeCorner,
  handleDrop,
  placedNodes,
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

function addedPosition(command: EditorCommand | undefined): Point | undefined {
  return command?.type === 'addNode' ? command.args.position : undefined;
}

describe('handleDrop', () => {
  it('creates the node at the canvas coordinates of the drop, not at the screen coordinates', () => {
    const context = dropDeps({
      toFlowPosition: (stage) => ({ x: stage.x / 2 + 500, y: stage.y / 2 + 700 }),
    });
    const { event } = dragEvent('service', 200, 100);

    handleDrop(event, context.deps);
    expect(context.commands).toEqual([
      {
        type: 'addNode',
        args: { id: 'n_new', type: 'service', name: 'Service', position: { x: 504, y: 720 } },
      },
    ]);
  });

  it('hands the screen point to the conversion untouched', () => {
    const context = dropDeps();

    handleDrop(dragEvent('cache', 123, 45).event, context.deps);
    expect(context.toFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 123, y: 45 });
  });

  it.each([
    ['on the grid', { x: 200, y: 100 }, { x: 108, y: 72 }],
    ['off the grid', { x: 101.4, y: -5.9 }, { x: 12, y: -36 }],
    ['negative', { x: -300, y: -200 }, { x: -396, y: -228 }],
    ['origin', { x: 0, y: 0 }, { x: -96, y: -36 }],
  ])(
    'puts the centre of the node under the drop point, corner snapped to 12: %s',
    (_, at, corner) => {
      const context = dropDeps({ toFlowPosition: () => at });

      handleDrop(dragEvent('queue').event, context.deps);
      const command = context.commands[0];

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
      const context = dropDeps({ toFlowPosition: () => at });

      handleDrop(dragEvent(key).event, context.deps);
      const position = addedPosition(context.commands[0]);

      expect(position).toBeDefined();
      const height = key === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;

      expect(Math.abs((position?.x ?? 1e9) + NODE_WIDTH / 2 - at.x)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.y ?? 1e9) + height / 2 - at.y)).toBeLessThanOrEqual(6);
      expect(Math.abs((position?.x ?? 1) % 12)).toBe(0);
      expect(Math.abs((position?.y ?? 1) % 12)).toBe(0);
    },
  );

  it('centres a note by its own height (88), not by the height of the other nodes', () => {
    const context = dropDeps({ toFlowPosition: () => ({ x: 200, y: 100 }) });

    handleDrop(dragEvent('note').event, context.deps);
    const command = context.commands[0];

    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 108, y: 60 });
  });

  it('puts the node at the corner `cornerAt` gives for the drop point and the type', () => {
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const context = dropDeps({ toFlowPosition: () => ({ x: 700, y: 650 }), cornerAt });

    handleDrop(dragEvent('note').event, context.deps);
    // The middle of the note whose corner is under the pointer, (612, 612) on the grid
    expect(cornerAt).toHaveBeenCalledExactlyOnceWith({ x: 704, y: 656 }, 'note');
    const command = context.commands[0];

    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 60, y: 24 });
  });

  it('does not ask `cornerAt` for a value that is not a node type', () => {
    const cornerAt = vi.fn(() => ({ x: 0, y: 0 }));
    const context = dropDeps({ cornerAt });

    handleDrop(dragEvent('teleporter').event, context.deps);
    expect(cornerAt).not.toHaveBeenCalled();
    expect(context.commands).toEqual([]);
  });

  it('names the node after the label of the type', () => {
    const context = dropDeps();

    handleDrop(dragEvent('gateway').event, context.deps);
    const command = context.commands[0];

    expect(command?.type === 'addNode' && command.args.name).toBe('Gateway');
  });

  it.each([
    ['empty', ''],
    ['unknown type', 'teleporter'],
    ['inherited property name', 'constructor'],
    ['wrong case', 'Service'],
  ])('creates nothing for a %s value', (_label, value) => {
    const context = dropDeps();

    handleDrop(dragEvent(value).event, context.deps);
    expect(context.commands).toEqual([]);
    expect(context.onRejected).not.toHaveBeenCalled();
  });

  it('creates nothing when the drag carries no data at all', () => {
    const context = dropDeps();

    handleDrop(dragEvent(null).event, context.deps);
    expect(context.commands).toEqual([]);
  });

  it('always cancels the browser default, even for a value it ignores', () => {
    const context = dropDeps();
    const { event, preventDefault } = dragEvent('teleporter');

    handleDrop(event, context.deps);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('reports a rejected addNode', () => {
    const error = new ModelError('invalid_position', 'bad');
    const context = dropDeps({ dispatch: () => ({ ok: false, error }) });

    handleDrop(dragEvent('service').event, context.deps);
    expect(context.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

function schemaWith(...at: [string, string, number, number][]): SchemaFile {
  return blankSchema({
    nodes: at.map(([id, type]) => ({ id, type, name: id })),
    layout: {
      nodes: Object.fromEntries(at.map(([id, , x, y]) => [id, { x, y }])),
      edges: {},
    },
  });
}

describe('handleDrop: selection and overlap', () => {
  it('selects the node it added, and only after the command was accepted', () => {
    const context = dropDeps();

    handleDrop(dragEvent('service').event, context.deps);
    expect(context.select).toHaveBeenCalledExactlyOnceWith({ nodes: ['n_new'], edges: [] });
    const refused = dropDeps({
      dispatch: () => ({ ok: false, error: new ModelError('invalid_position', 'bad') }),
    });

    handleDrop(dragEvent('service').event, refused.deps);
    expect(refused.select).not.toHaveBeenCalled();
  });

  it('selects nothing for a value that is not a node type', () => {
    const context = dropDeps();

    handleDrop(dragEvent('teleporter').event, context.deps);
    expect(context.select).not.toHaveBeenCalled();
  });

  it('moves a node dropped 5 px from the centre of another down and to the right until it covers none', () => {
    // The drop point (200, 100) puts the corner of a service at (108, 72)
    const context = dropDeps({
      toFlowPosition: () => ({ x: 205, y: 100 }),
      getSchema: () => schemaWith(['n1', 'service', 108, 72]),
    });

    handleDrop(dragEvent('service').event, context.deps);
    const command = context.commands[0];
    const at = command?.type === 'addNode' ? command.args.position : undefined;

    // 64 high: the first shift of 24 that clears the node in y is 3 steps (72 >= 64)
    expect(at).toEqual({ x: 108 + 72, y: 72 + 72 });
  });

  it('keeps the place of a node dropped on free ground', () => {
    const context = dropDeps({
      toFlowPosition: () => ({ x: 200, y: 100 }),
      getSchema: () => schemaWith(['n1', 'service', 600, 600]),
    });

    handleDrop(dragEvent('service').event, context.deps);
    const command = context.commands[0];

    expect(command?.type === 'addNode' && command.args.position).toEqual({ x: 108, y: 72 });
  });

  it('asks `cornerAt` again for every shift, so that the keep-clear rules apply to the moved place', () => {
    // The drop point (200, 100) puts the corner of a service at (108, 72), its middle at (200, 104)
    const cornerAt = vi.fn(nodeCornerAt);
    const context = dropDeps({
      toFlowPosition: () => ({ x: 200, y: 100 }),
      cornerAt,
      getSchema: () => schemaWith(['n1', 'service', 108, 72]),
    });

    handleDrop(dragEvent('service').event, context.deps);
    expect(cornerAt.mock.calls.map(([call]) => call)).toEqual([
      { x: 200, y: 104 },
      { x: 224, y: 128 },
      { x: 248, y: 152 },
      { x: 272, y: 176 },
    ]);
  });
});

describe('freeCorner', () => {
  const start = { x: 100, y: 100 };

  it('returns the start when the node there would touch no other', () => {
    expect(freeCorner(start, 'service', { nodes: [] })).toEqual(start);
    // Next to a node (edges meet) is not an overlap
    expect(
      freeCorner(start, 'service', {
        nodes: [{ typeKey: 'service', position: { x: 100 + NODE_WIDTH, y: 100 } }],
      }),
    ).toEqual(start);
  });

  it('moves down and to the right by 2 * SNAP_STEP (24) at a time until it clears every node', () => {
    const nodes = [{ typeKey: 'service', position: { x: 100, y: 100 } }];

    expect(freeCorner(start, 'service', { nodes })).toEqual({ x: 172, y: 172 });
  });

  it('measures the existing node by its own type (a note is 88 high)', () => {
    const nodes = [{ typeKey: 'note', position: { x: 100, y: 100 } }];

    // 88 high: 4 steps (96)
    expect(freeCorner(start, 'service', { nodes })).toEqual({ x: 196, y: 196 });
  });

  it('steps over a row of nodes that each cover the next place', () => {
    const nodes = [
      { typeKey: 'service', position: { x: 100, y: 100 } },
      { typeKey: 'service', position: { x: 124, y: 124 } },
    ];

    expect(freeCorner(start, 'service', { nodes })).toEqual({ x: 196, y: 196 });
  });

  it('ends when the place cannot move on, and still not on the very corner of a node', () => {
    const nodes = [{ typeKey: 'service', position: start }];

    // One step of 24 into the sheet, past the only node
    expect(freeCorner(start, 'service', { nodes, clear: () => start })).toEqual({ x: 76, y: 76 });
  });

  describe('a view with room for 5 x 4 corners', () => {
    const corners = Array.from({ length: 20 }, (_, i) => ({
      x: 96 + 24 * (i % 5),
      y: 96 + 24 * Math.floor(i / 5),
    }));
    const clamp = (value: number, from: number, to: number) => Math.min(Math.max(value, from), to);
    const view = ({ x, y }: Point) => ({ x: clamp(x, 96, 192), y: clamp(y, 96, 168) });
    const nodesAt = (places: Point[]) =>
      places.map((position) => ({ typeKey: 'service', position }));

    it('all taken: ends, and gives a free place one step past the edge of the view', () => {
      const found = freeCorner({ x: 96, y: 96 }, 'service', {
        nodes: nodesAt(corners),
        clear: view,
      });

      expect(corners).not.toContainEqual(found);
      expect(found.x).toBeGreaterThanOrEqual(96 - 24);
      expect(found.x).toBeLessThanOrEqual(192 + 24);
      expect(found.y).toBeGreaterThanOrEqual(96 - 24);
      expect(found.y).toBeLessThanOrEqual(168 + 24);
    });

    it('takes the only free corner, at the far side of the view', () => {
      const free = { x: 192, y: 96 };
      const taken = corners.filter(
        (otherCorner) => otherCorner.x !== free.x || otherCorner.y !== free.y,
      );

      expect(taken).toHaveLength(19);
      expect(
        freeCorner({ x: 96, y: 96 }, 'service', { nodes: nodesAt(taken), clear: view }),
      ).toEqual(free);
    });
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
    expect(
      canAcceptNodeDrag({ dataTransfer: { getData: () => '', types: [NODE_TYPE_MIME] } }),
    ).toBe(true);
    expect(canAcceptNodeDrag({ dataTransfer: { getData: () => '', types: ['text/plain'] } })).toBe(
      false,
    );
    expect(canAcceptNodeDrag({ dataTransfer: null })).toBe(false);
  });
});

describe('the limit of the sheet', () => {
  const corner = { typeKey: 'service', position: { x: 7992, y: 7992 } };

  it('a place beyond it is the last one inside', () => {
    expect(freeCorner({ x: 12000, y: -12000 }, 'service', { nodes: [] })).toEqual({
      x: 7992,
      y: -7992,
    });
  });

  it('goes into the sheet when the last place is taken', () => {
    // 3 steps of 24 clear the 64 of a node
    expect(freeCorner({ x: 12000, y: 12000 }, 'service', { nodes: [corner] })).toEqual({
      x: 7920,
      y: 7920,
    });
  });

  it('a second drop beyond it does not land on the first', () => {
    const schema = blankSchema();

    schema.nodes = [{ id: 'n_1', type: 'service', name: 'One' }];
    schema.layout.nodes = { n_1: corner.position };
    const context = dropDeps({ getSchema: () => schema });

    handleDrop(dragEvent('service', 12000, 12000).event, context.deps);
    expect(context.commands).toMatchObject([{ args: { position: { x: 7920, y: 7920 } } }]);
  });

  it.each([
    ['one step short of the limit on both axes', { x: 7980, y: 7980 }],
    ['two steps short of the limit on both axes', { x: 7968, y: 7968 }],
    ['one step short on the y axis, beyond on the x axis', { x: 7980, y: -7980 }],
    ['beyond on the x axis, one step short on the y axis', { x: -7992, y: 7980 }],
    ['beyond the limit on both axes', { x: 12000, y: 12000 }],
  ])(
    'six drops in a row at one place from %s land on six places, none over another',
    (_, start) => {
      const schema = blankSchema();
      let ids = 0;
      const context = dropDeps({
        toFlowPosition: () => start,
        cornerAt: (otherCorner) => ({ x: otherCorner.x, y: otherCorner.y }),
        getSchema: () => schema,
        newId: () => `n_${++ids}`,
        dispatch: (command) => {
          if (command.type === 'addNode') {
            schema.nodes.push({
              id: command.args.id,
              type: command.args.type,
              name: command.args.name,
            });
            schema.layout.nodes[command.args.id] = command.args.position;
          }

          return { ok: true } as const;
        },
      });

      for (let drop = 0; drop < 6; drop++) {
        handleDrop(dragEvent('service').event, context.deps);
      }

      const places = schema.nodes.map((node) => schema.layout.nodes[node.id] as Point);

      expect(places).toHaveLength(6);

      for (const place of places) {
        expect(Math.abs(place.x)).toBeLessThanOrEqual(7992);
        expect(Math.abs(place.y)).toBeLessThanOrEqual(7992);
      }

      for (const [i, other] of places.entries()) {
        for (const place of places.slice(i + 1)) {
          const isOverlapped = isOverlapping(boxOf(other, NODE_HEIGHT), boxOf(place, NODE_HEIGHT));

          expect(isOverlapped, `drop ${i} and a later drop`).toBe(false);
        }
      }
    },
  );
});

describe('drops at the limit of the sheet, with the stamp over the view', () => {
  // The view of a 1440 x 900 window: 920 x 852 with a stamp of 320 x 90 in its bottom right corner
  const setup = (left: number, top: number, point: Point) => {
    const view: SheetRect = { left, top, right: left + 920, bottom: top + 852 };
    const stamp: SheetRect = {
      left: view.right - 336,
      top: view.bottom - 106,
      right: view.right - 16,
      bottom: view.bottom - 16,
    };
    const schema = blankSchema();
    let ids = 0;
    const context = dropDeps({
      toFlowPosition: () => point,
      cornerAt: (otherCorner, key) => keepClear(otherCorner, key, { view, stamp }),
      getSchema: () => schema,
      newId: () => `n_${++ids}`,
      dispatch: (command) => {
        if (command.type === 'addNode') {
          const { id, type, name, position } = command.args;

          schema.nodes.push({ id, type, name });
          schema.layout.nodes[id] = position!;
        }

        return { ok: true } as const;
      },
    });
    const drop = (times: number) => {
      for (let i = 0; i < times; i++) {
        handleDrop(dragEvent('service').event, context.deps);
      }

      return placedNodes(schema).map((node) => node.position);
    };

    const seen = (spot: Point) => {
      const box = boxOf(spot, NODE_HEIGHT);

      return isInside(box, view) && !isOverlapping(box, stamp);
    };

    return { drop, seen };
  };

  const inSheet = (spot: Point) => Math.abs(spot.x) <= 7992 && Math.abs(spot.y) <= 7992;

  it.each([
    // The limit in sight, the drop beyond it next to the stamp
    ['left', { left: -8662, top: 0, at: { x: -8162, y: 792 } }],
    ['top', { left: 0, top: -8754, at: { x: 770, y: -8102 } }],
    ['right', { left: 7500, top: 0, at: { x: 8350, y: 800 } }],
    ['bottom', { left: 0, top: 7300, at: { x: 770, y: 8100 } }],
  ])(
    'beyond the %s limit: inside the sheet, in sight and off the stamp',
    (_, { left, top, at }) => {
      const env = setup(left, top, at);
      const places = env.drop(3);

      expect(new Set(places.map((place) => `${place.x},${place.y}`)).size).toBe(3);

      for (const place of places) {
        expect(inSheet(place), JSON.stringify(place)).toBe(true);
        expect(env.seen(place), JSON.stringify(place)).toBe(true);
      }
    },
  );

  it.each([
    ['inside the sheet', { left: 0, top: 0, at: { x: 450, y: 420 }, inSight: 10 }],
    [
      'beyond the top left',
      { left: -14000, top: -14000, at: { x: -13500, y: -13500 }, inSight: 0 },
    ],
    [
      'beyond the bottom right',
      { left: 12000, top: 12000, at: { x: 12500, y: 12500 }, inSight: 0 },
    ],
    [
      'with the corner of the sheet in sight',
      { left: -8250, top: -8200, at: { x: -8100, y: -8100 }, inSight: 10 },
    ],
  ])('sixty at one point %s: sixty places inside the sheet', (_, { left, top, at, inSight }) => {
    const env = setup(left, top, at);
    const places = env.drop(60);

    expect(new Set(places.map((place) => `${place.x},${place.y}`)).size).toBe(60);

    for (const place of places) {
      expect(inSheet(place), JSON.stringify(place)).toBe(true);
    }

    for (const place of places.slice(0, inSight)) {
      expect(env.seen(place), JSON.stringify(place)).toBe(true);
    }
  });
});

interface DropSeries {
  times: number;
  typeKey: string;
  cornerAt: (center: Point, typeKey: string) => Point;
}

/** A node of the default width with its corner at `spot`. */
function boxOf(spot: Point, height: number): SheetRect {
  return { left: spot.x, top: spot.y, right: spot.x + NODE_WIDTH, bottom: spot.y + height };
}

function isInside(box: SheetRect, view: SheetRect): boolean {
  const isAcross = box.left >= view.left && box.right <= view.right;

  return isAcross && box.top >= view.top && box.bottom <= view.bottom;
}

function isOverlapping(box: SheetRect, other: SheetRect): boolean {
  const isAcross = box.left < other.right && box.right > other.left;

  return isAcross && box.top < other.bottom && box.bottom > other.top;
}

/** Palette drops of one type at one point, each seeing the nodes of the ones before; the corners they took. */
function dropsAt(point: Point, { times, typeKey, cornerAt }: DropSeries): Point[] {
  const schema = blankSchema();
  const places: Point[] = [];
  const context = dropDeps({
    toFlowPosition: () => point,
    cornerAt,
    getSchema: () => schema,
    newId: () => `n_${places.length}`,
    dispatch: (command) => {
      if (command.type === 'addNode') {
        const { id, type, name, position } = command.args;

        schema.nodes.push({ id, type, name });
        schema.layout.nodes[id] = position;
        places.push(position);
      }

      return { ok: true } as const;
    },
  });

  for (let i = 0; i < times; i++) {
    handleDrop(dragEvent(typeKey).event, context.deps);
  }

  return places;
}

interface ViewPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
  zoom: number;
}

interface Scene {
  view: SheetRect;
  stamp: SheetRect;
  tall: number;
}

describe('drop after drop at one point of the view', () => {
  // The size of the view is in px of the sheet; the stamp has its size on the screen
  const sizes = [
    { size: '900x828 at 100 %', width: 900, height: 828, zoom: 1 },
    { size: '390x260 at 200 %', width: 390, height: 260, zoom: 2 },
  ];
  // The last place inside the limit is 7992: the views at the corners of the sheet reach beyond it
  const positions: [string, (width: number, height: number) => Point][] = [
    ['the start of the sheet', () => ({ x: 0, y: 0 })],
    ['negative coordinates', () => ({ x: -3000, y: -3000 })],
    ['positive coordinates', () => ({ x: 1000, y: 1000 })],
    ['the top left corner', () => ({ x: -8052, y: -8024 })],
    ['the top right corner', (width) => ({ x: 8236 - width, y: -8024 })],
    ['the bottom left corner', (_, height) => ({ x: -8052, y: 8120 - height })],
    ['the bottom right corner', (width, height) => ({ x: 8236 - width, y: 8120 - height })],
  ];
  const cases = sizes.flatMap((size) =>
    positions.flatMap(([where, origin]) =>
      ['service', 'note'].map((type) => ({ ...size, where, origin, type })),
    ),
  );

  const createScene = ({ left, top, width, height, zoom }: ViewPlacement) => {
    const view: SheetRect = { left, top, right: left + width, bottom: top + height };
    const stamp: SheetRect = {
      left: view.right - 336 / zoom,
      top: view.bottom - 106 / zoom,
      right: view.right - 16 / zoom,
      bottom: view.bottom - 16 / zoom,
    };
    const cornerAt = (center: Point, typeKey: string) =>
      keepClear(center, typeKey, { view, stamp });

    return { view, stamp, cornerAt };
  };

  /** Nine points over the view, next to its edges, and the middle of the stamp. */
  function dropPoints(view: SheetRect, stamp: SheetRect, inset: number): Point[] {
    const xs = [view.left + inset, (view.left + view.right) / 2, view.right - inset];
    const ys = [view.top + inset, (view.top + view.bottom) / 2, view.bottom - inset];
    const overStamp = { x: (stamp.left + stamp.right) / 2, y: (stamp.top + stamp.bottom) / 2 };

    return [...xs.flatMap((x) => ys.map((y) => ({ x, y }))), overStamp];
  }

  /** What is wrong with the places of 45 drops at `point`: out of the view or of the limit, on the stamp, not apart. */
  function misplaced(point: Point, places: Point[], scene: Scene): string[] {
    const wrong: string[] = [];

    for (const [i, spot] of places.entries()) {
      const box = boxOf(spot, scene.tall);
      const isBeyond = Math.abs(spot.x) > 7992 || Math.abs(spot.y) > 7992;

      if (!isInside(box, scene.view) || isOverlapping(box, scene.stamp) || isBeyond) {
        wrong.push(`point ${point.x},${point.y} drop ${i + 1}: ${spot.x},${spot.y}`);
      }
    }

    const apart = new Set(places.map((place) => `${place.x},${place.y}`)).size;

    if (apart !== 45) {
      wrong.push(`point ${point.x},${point.y}: ${apart} places of 45`);
    }

    return wrong;
  }

  it.each(cases)(
    '45 drops of a $type, $size at $where: in view, off the stamp, inside the limit, apart',
    ({ width, height, zoom, origin, type }) => {
      const at = origin(width, height);
      const placement = { left: at.x, top: at.y, width, height, zoom };
      const { view, stamp, cornerAt } = createScene(placement);
      const scene = { view, stamp, tall: type === 'note' ? NOTE_HEIGHT : NODE_HEIGHT };

      const wrong = dropPoints(view, stamp, 5 / zoom).flatMap((point) =>
        misplaced(point, dropsAt(point, { times: 45, typeKey: type, cornerAt }), scene),
      );

      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );

  it('400 drops take 400 different places', () => {
    const { cornerAt } = createScene({ left: 0, top: 0, width: 900, height: 828, zoom: 1 });
    const places = dropsAt({ x: 895, y: 823 }, { times: 400, typeKey: 'service', cornerAt });

    expect(new Set(places.map((place) => `${place.x},${place.y}`)).size).toBe(400);
  });
});
