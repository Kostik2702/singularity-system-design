import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { keepClear, NODE_WIDTH, nodeHeight, placedNodes } from '@/canvas';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore, EditorProvider } from '@/editor';
import type { Point } from '@/common/types/canvas/point';
import { addNodeCommand } from './add-node';
import { useSessionCommands } from './use-session-commands';

function emptySchema(taken: Record<string, { x: number; y: number }> = {}): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Test',
    nodes: Object.keys(taken).map((id) => ({ id, type: 'service', name: id })),
    edges: [],
    layout: { nodes: taken, edges: {} },
  };
}

function addedAt(command: ReturnType<typeof addNodeCommand>) {
  if (command?.type !== 'addNode') {
    throw new Error('not an addNode command');
  }

  return command.args;
}

// The grid step is 12, the node is 184 x 64, the note 184 x 88.

interface StampCheck {
  height: number;
  stamp: SheetRect;
}

function isOnStamp(corner: Point, { height, stamp }: StampCheck) {
  const isAcross = corner.x < stamp.right && corner.x + NODE_WIDTH > stamp.left;
  const isDown = corner.y < stamp.bottom && corner.y + height > stamp.top;

  return isAcross && isDown;
}

function areOverlapping(left: Point, right: Point) {
  const isAcross = left.x < right.x + NODE_WIDTH && left.x + NODE_WIDTH > right.x;
  const isDown =
    left.y < right.y + nodeHeight('service') && left.y + nodeHeight('service') > right.y;

  return isAcross && isDown;
}

describe('addNodeCommand', () => {
  const center = { x: 500, y: 500 };

  it('centres an ordinary node by its height 64, named by its type', () => {
    // `x`: 500 - 92 = 408 = 34 * 12; `y`: 500 - 32 = 468 = 39 * 12
    const args = addedAt(addNodeCommand(emptySchema(), { center, typeKey: 'service' }));

    expect(args).toMatchObject({ type: 'service', name: 'Service', position: { x: 408, y: 468 } });
    expect(args.id).toMatch(/^n_[a-z0-9]{8}$/);
  });

  it('centres a note by its height 88', () => {
    // `x`: 408; `y`: 500 - 44 = 456 = 38 * 12
    expect(addedAt(addNodeCommand(emptySchema(), { center, typeKey: 'note' })).position).toEqual({
      x: 408,
      y: 456,
    });
  });

  it('moves diagonally by two grid steps off a node it would cover, until it covers none', () => {
    // The node is 64 high: the first shift of 24 that clears it in y is 3 steps (72)
    const schema = emptySchema({ n1: { x: 408, y: 456 } });

    expect(addedAt(addNodeCommand(schema, { center, typeKey: 'note' })).position).toEqual({
      x: 480,
      y: 528,
    });
  });

  it('moves off a node that is only partly under the new one, not just off the same corner', () => {
    const schema = emptySchema({ n1: { x: 420, y: 470 } });
    const position = addedAt(addNodeCommand(schema, { center, typeKey: 'service' })).position;

    expect(position).toEqual({ x: 408 + 72, y: 468 + 72 });
  });

  it('keeps moving while the next place is covered too', () => {
    const schema = emptySchema({ n1: { x: 408, y: 456 }, n2: { x: 432, y: 480 } });

    expect(addedAt(addNodeCommand(schema, { center, typeKey: 'note' })).position).toEqual({
      x: 504,
      y: 552,
    });
  });

  it('puts the node at the corner `cornerAt` gives for the centre and the type', () => {
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const args = addedAt(addNodeCommand(emptySchema(), { center, typeKey: 'note' }, { cornerAt }));

    expect(cornerAt).toHaveBeenCalledExactlyOnceWith(center, 'note');
    expect(args.position).toEqual({ x: 60, y: 24 });
  });

  it('shifts the centre, not the corner, off an occupied place, so that `cornerAt` has its say again', () => {
    const cornerAt = vi.fn((corner: { x: number; y: number }) => ({ x: corner.x, y: corner.y }));
    const schema = emptySchema({ n1: { x: 500, y: 500 } });
    const args = addedAt(addNodeCommand(schema, { center, typeKey: 'service' }, { cornerAt }));

    expect(cornerAt.mock.calls.map(([call]) => call)).toEqual([
      { x: 500, y: 500 },
      { x: 524, y: 524 },
      { x: 548, y: 548 },
      { x: 572, y: 572 },
    ]);
    expect(args.position).toEqual({ x: 572, y: 572 });
  });

  it('gives up shifting when the corner cannot move on (the edge of the view)', () => {
    const schema = emptySchema({ n1: { x: 60, y: 24 } });
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const args = addedAt(addNodeCommand(schema, { center, typeKey: 'service' }, { cornerAt }));

    // One step of 24 towards the origin, past the only node: never on its very corner
    expect(args.position).toEqual({ x: 36, y: 0 });
  });

  it('in a view too tight for a free place, six adds in a row give six different corners', () => {
    // 120 x 24 of room: every try is clamped onto places that are all covered after a few adds
    const clamp = (value: number, low: number, high: number) =>
      Math.min(Math.max(value, low), high);
    const cornerAt = (corner: { x: number; y: number }) => ({
      x: clamp(corner.x, 96, 216),
      y: clamp(corner.y, 96, 120),
    });
    const schema = emptySchema();
    const seen = new Set<string>();

    for (let i = 0; i < 6; i++) {
      const args = addedAt(
        addNodeCommand(schema, { center: { x: 0, y: 0 }, typeKey: 'service' }, { cornerAt }),
      );

      schema.nodes.push({ id: `n${i}`, type: 'service', name: 'x' });
      schema.layout.nodes[`n${i}`] = args.position;
      seen.add(`${args.position.x},${args.position.y}`);
    }

    expect(seen.size).toBe(6);
  });

  it('gives every node its own id', () => {
    const first = addedAt(addNodeCommand(emptySchema(), { center, typeKey: 'service' }));
    const second = addedAt(addNodeCommand(emptySchema(), { center, typeKey: 'service' }));

    expect(first.id).not.toBe(second.id);
  });

  it('adds nothing for a type that is not in the registry', () => {
    expect(addNodeCommand(emptySchema(), { center, typeKey: 'no-such-type' })).toBeNull();
    expect(addNodeCommand(emptySchema(), { center, typeKey: '' })).toBeNull();
  });

  describe('with the visible part of the sheet: rows from left to right', () => {
    // The sheet is the window less the top bar (48) and the palette and inspector (520); the stamp
    // lies in its bottom right corner
    const windows = [
      { name: '1440x900', width: 1440, height: 900 },
      { name: '1280x720', width: 1280, height: 720 },
    ];
    const setup = (width: number, height: number, zoom = 1) => {
      const view: SheetRect = {
        left: 0,
        top: 0,
        right: (width - 520) / zoom,
        bottom: (height - 48) / zoom,
      };
      const stamp: SheetRect = {
        left: view.right - 260 / zoom,
        top: view.bottom - 110 / zoom,
        right: view.right,
        bottom: view.bottom,
      };
      const mid = { x: view.right / 2, y: view.bottom / 2 };
      const cornerAt = (corner: { x: number; y: number }, typeKey: string) =>
        keepClear(corner, typeKey, { view, stamp });

      return { view, stamp, mid, cornerAt };
    };

    const enter = (times: number, env: ReturnType<typeof setup>) => {
      const typeKey = 'service';
      const schema = emptySchema();
      const corners: { x: number; y: number }[] = [];

      for (let i = 0; i < times; i++) {
        const { position } = addedAt(
          addNodeCommand(
            schema,
            { center: env.mid, typeKey },
            { cornerAt: env.cornerAt, view: env.view },
          ),
        );
        const id = `r${schema.nodes.length}`;

        schema.nodes.push({ id, type: typeKey, name: id });
        schema.layout.nodes[id] = position;
        corners.push(position);
      }

      return corners;
    };

    it.each(windows)(
      'Enter x 20 at $name: 20 places, inside the view, off the stamp',
      (viewport) => {
        const env = setup(viewport.width, viewport.height);
        const corners = enter(20, env);

        expect(new Set(corners.map((corner) => `${corner.x},${corner.y}`)).size).toBe(20);
        const height = nodeHeight('service');

        for (const corner of corners) {
          expect(corner.x).toBeGreaterThanOrEqual(env.view.left);
          expect(corner.y).toBeGreaterThanOrEqual(env.view.top);
          expect(corner.x + NODE_WIDTH).toBeLessThanOrEqual(env.view.right);
          expect(corner.y + height).toBeLessThanOrEqual(env.view.bottom);
          const isPlacedOnStamp = isOnStamp(corner, { height, stamp: env.stamp });

          expect(isPlacedOnStamp).toBe(false);
        }
      },
    );

    it.each(windows)('at $name the first node is where the centre puts it', (viewport) => {
      const env = setup(viewport.width, viewport.height);

      expect(enter(1, env)).toEqual([env.cornerAt(env.mid, 'service')]);
    });

    it.each(windows)(
      'at $name a row fills to the right, then the next row starts at the left',
      (world) => {
        const env = setup(world.width, world.height);
        const corners = enter(20, env);
        const at = (i: number) => {
          const corner = corners[i];

          if (corner === undefined) {
            throw new Error(`no corner ${i}`);
          }

          return corner;
        };

        expect(at(1)).toEqual({ x: at(0).x + 204, y: at(0).y });
        const rowBreak = corners.findIndex((corner, i) => i > 0 && corner.y !== at(i - 1).y);

        expect(rowBreak).toBeGreaterThan(1);

        // Within a row x grows; the new row is lower and starts left of where the old one ended
        for (let i = 1; i < rowBreak; i++) {
          expect(at(i).x).toBeGreaterThan(at(i - 1).x);
        }

        expect(at(rowBreak).y).toBeGreaterThan(at(rowBreak - 1).y);
        expect(at(rowBreak).x).toBeLessThan(at(rowBreak - 1).x);
      },
    );

    it('at 200 % (a small view) six Enter give six different places, inside the view and off the stamp', () => {
      const env = setup(1280, 720, 2);
      const corners = enter(6, env);

      expect(new Set(corners.map((corner) => `${corner.x},${corner.y}`)).size).toBe(6);

      for (const corner of corners) {
        expect(corner.x).toBeGreaterThanOrEqual(env.view.left);
        expect(corner.y).toBeGreaterThanOrEqual(env.view.top);
        expect(corner.x + NODE_WIDTH).toBeLessThanOrEqual(env.view.right);
        expect(corner.y + nodeHeight('service')).toBeLessThanOrEqual(env.view.bottom);
        const isPlacedOnStamp = isOnStamp(corner, {
          height: nodeHeight('service'),
          stamp: env.stamp,
        });

        expect(isPlacedOnStamp).toBe(false);
      }
    });

    it('at 1280x720 and 100 % the 20th node covers none of the 19 before it', () => {
      const corners = enter(20, setup(1280, 720));
      const last = corners[19];

      if (last === undefined) {
        throw new Error('no 20th corner');
      }

      expect(corners.slice(0, 19).some((corner) => areOverlapping(last, corner))).toBe(false);
    });

    it('with no free cell in the rows, falls back to the diagonal: never a pile on one point', () => {
      const env = setup(1280, 720);
      const corners = enter(80, env);
      const places = new Set(corners.map((corner) => `${corner.x},${corner.y}`));

      expect(places.size).toBeGreaterThan(30);

      for (const corner of corners) {
        expect(corner.x).toBeGreaterThanOrEqual(env.view.left);
        expect(corner.x + NODE_WIDTH).toBeLessThanOrEqual(env.view.right);
        expect(corner.y + nodeHeight('service')).toBeLessThanOrEqual(env.view.bottom);
      }
    });

    it('without a stamp or a roomy view, falls back to the diagonal for a view too small for a node', () => {
      const view: SheetRect = { left: 0, top: 0, right: 100, bottom: 50 };
      const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
      const args = addedAt(
        addNodeCommand(emptySchema(), { center, typeKey: 'service' }, { cornerAt, view }),
      );

      expect(args.position).toEqual({ x: 60, y: 24 });
    });
  });
});

describe('addNodeCommand at the limit of the sheet', () => {
  const createView = (left: number, top: number): SheetRect => ({
    left,
    top,
    right: left + 800,
    bottom: top + 600,
  });
  const centre = (view: SheetRect) => ({
    x: (view.left + view.right) / 2,
    y: (view.top + view.bottom) / 2,
  });

  it.each([
    [12000, 12000],
    [-14000, 0],
    [7600, 0],
  ])('two nodes added with the view from %i, %i are inside it and apart', (left, top) => {
    const view = createView(left, top);
    const first = addedAt(
      addNodeCommand(emptySchema(), { center: centre(view), typeKey: 'service' }, { view }),
    );
    const second = addedAt(
      addNodeCommand(
        emptySchema({ n1: first.position }),
        { center: centre(view), typeKey: 'service' },
        { view },
      ),
    );

    for (const { x, y } of [first.position, second.position]) {
      expect(Math.abs(x)).toBeLessThanOrEqual(7992);
      expect(Math.abs(y)).toBeLessThanOrEqual(7992);
    }

    expect(second.position).not.toEqual(first.position);
  });
});

describe('sixty Enter in a row at the limit of the sheet, with the stamp', () => {
  const height = nodeHeight('service');
  const viewAt = (left: number, top: number): SheetRect => ({
    left,
    top,
    right: left + 920,
    bottom: top + 852,
  });

  it.each([
    ['rows inside the sheet', { left: 0, top: 0, seen: 30 }],
    ['beyond the top left', { left: -14000, top: -14000, seen: 0 }],
    ['beyond the top right', { left: 12000, top: -14000, seen: 0 }],
    ['beyond the bottom left', { left: -14000, top: 12000, seen: 0 }],
    ['beyond the bottom right', { left: 12000, top: 12000, seen: 0 }],
    ['the top left corner of the sheet in sight', { left: -8250, top: -8200, seen: 20 }],
    ['the bottom right corner of the sheet in sight', { left: 7600, top: 7600, seen: 6 }],
  ])('%s: no two on one point, all inside the limit', (_name, { left, top, seen }) => {
    const view = viewAt(left, top);
    const stamp = {
      left: view.right - 336,
      top: view.bottom - 106,
      right: view.right - 16,
      bottom: view.bottom - 16,
    };
    const mid = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
    const schema = emptySchema();

    for (let i = 0; i < 60; i++) {
      const { position } = addedAt(
        addNodeCommand(
          schema,
          { center: mid, typeKey: 'service' },
          { cornerAt: (corner, key) => keepClear(corner, key, { view, stamp }), view },
        ),
      );

      schema.nodes.push({ id: `n${i}`, type: 'service', name: 'x' });
      schema.layout.nodes[`n${i}`] = position;
    }

    const places = placedNodes(schema).map((node) => node.position);

    expect(new Set(places.map((place) => `${place.x},${place.y}`)).size).toBe(60);

    for (const { x, y } of places) {
      expect(Math.abs(x)).toBeLessThanOrEqual(7992);
      expect(Math.abs(y)).toBeLessThanOrEqual(7992);
    }

    for (const place of places.slice(0, seen)) {
      expect(place.x >= view.left && place.x + NODE_WIDTH <= view.right).toBe(true);
      expect(place.y >= view.top && place.y + height <= view.bottom).toBe(true);
      const isPlacedOnStamp = isOnStamp(place, { height, stamp });

      expect(isPlacedOnStamp).toBe(false);
    }
  });
});

describe('a click on the palette', () => {
  it('measures the page once for the node it adds, and not before', () => {
    // The place at the centre of a view with no size is taken: the search asks about many places
    const store = createEditorStore(emptySchema({ n1: { x: -96, y: -36 } }));
    const session = { store, persistence: { save: vi.fn() } } as unknown as Session;
    const cornerAt = vi.fn(() => ({ x: -96, y: -36 }));
    const measureCorner = vi.fn(() => cornerAt);
    const { result } = renderHook(
      () =>
        useSessionCommands({
          session,
          isBusy: false,
          report: vi.fn(),
          canvas: { screenToSheet: (point) => point },
          sheetRef: { current: null },
          measureCorner,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(EditorProvider, { store, children }),
      },
    );

    expect(measureCorner).not.toHaveBeenCalled();
    result.current.addNode('service');
    expect(store.getState().schema.nodes).toHaveLength(2);
    expect(cornerAt.mock.calls.length).toBeGreaterThan(1);
    expect(measureCorner).toHaveBeenCalledOnce();
  });
});
