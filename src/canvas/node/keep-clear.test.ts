import { describe, expect, it, vi } from 'vitest';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import { nodeCornerAt } from '@/canvas/geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT, SNAP_STEP } from '@/canvas/metrics';
import { keepClear, placeClear } from './keep-clear';

// A view of 720 x 630 and a stamp of 320 x 90 that lies 16 from its right and bottom edge, as in
// the editor at 1280 x 720.
const VIEW: SheetRect = { left: 0, top: 0, right: 720, bottom: 630 };
const STAMP: SheetRect = { left: 384, top: 524, right: 704, bottom: 614 };

function heightOf(typeKey: string) {
  return typeKey === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;
}

function isApart(corner: Point, typeKey: string, stamp: SheetRect): boolean {
  const isBeside = corner.x + NODE_WIDTH <= stamp.left || corner.x >= stamp.right;
  const isAboveOrBelow = corner.y + heightOf(typeKey) <= stamp.top || corner.y >= stamp.bottom;

  return isBeside || isAboveOrBelow;
}

function expectClear(corner: Point, typeKey: string, { view = VIEW, stamp = STAMP } = {}) {
  const bottom = corner.y + heightOf(typeKey);
  const right = corner.x + NODE_WIDTH;

  expect(Math.abs(corner.x % SNAP_STEP)).toBe(0);
  expect(Math.abs(corner.y % SNAP_STEP)).toBe(0);
  expect(corner.x).toBeGreaterThanOrEqual(view.left + SNAP_STEP);
  expect(corner.y).toBeGreaterThanOrEqual(view.top + SNAP_STEP);
  expect(right).toBeLessThanOrEqual(view.right - SNAP_STEP);
  expect(bottom).toBeLessThanOrEqual(view.bottom - SNAP_STEP);

  const isStampApart = isApart(corner, typeKey, stamp);

  expect(isStampApart, `${JSON.stringify(corner)} is clear of the stamp`).toBe(true);
}

describe('keepClear', () => {
  it.each(['service', 'note'])(
    'gives a %s that is fine where it is exactly the corner nodeCornerAt gives',
    (typeKey) => {
      const center = { x: 300, y: 250 };

      expect(keepClear(center, typeKey, { view: VIEW, stamp: STAMP })).toEqual(
        nodeCornerAt(center, typeKey),
      );
    },
  );

  it('does not move a node that stands right next to the allowed margin', () => {
    // The node 12 from the left and top edge of the view: corner (12, 12), centre (104, 44)
    expect(keepClear({ x: 104, y: 44 }, 'service', { view: VIEW, stamp: STAMP })).toEqual({
      x: 12,
      y: 12,
    });
  });

  it.each(['service', 'note', 'gateway'])(
    'puts a %s dropped at any of the 9 points of the view inside it and clear of the stamp',
    (typeKey) => {
      for (const x of [0, 360, 720]) {
        for (const y of [0, 315, 630]) {
          expectClear(keepClear({ x, y }, typeKey, { view: VIEW, stamp: STAMP }), typeKey);
        }
      }
    },
  );

  it('moves a node centred outside the view to the margin, by the least', () => {
    expect(keepClear({ x: 0, y: 0 }, 'service', { view: VIEW, stamp: STAMP })).toEqual({
      x: 12,
      y: 12,
    });
    expect(keepClear({ x: 720, y: 0 }, 'service', { view: VIEW, stamp: null })).toEqual({
      x: 516,
      y: 12,
    });
  });

  it('moves a node that would lie under the stamp to the nearest side of it, above here', () => {
    // Centre (544, 570): the corner (456, 540) lies under the stamp; the floor above is 96 away,
    // the left side 276
    expect(keepClear({ x: 544, y: 570 }, 'service', { view: VIEW, stamp: STAMP })).toEqual({
      x: 456,
      y: 444,
    });
  });

  it('prefers the left of the stamp when that is nearer than the top', () => {
    // The corner (192, 540) reaches 4 into the stamp's margin: 12 to the left, 96 up
    const corner = keepClear({ x: 284, y: 572 }, 'service', { view: VIEW, stamp: STAMP });

    expect(corner).toEqual({ x: 180, y: 540 });
    expectClear(corner, 'service');
  });

  it('uses the own height of a note (88) and of a node (64) when it tests for the stamp', () => {
    // Centre (544, 476): the node (corner y 444, bottom 508) clears the stamp (top 524 - 12 = 512),
    // the note (corner y 432, bottom 520) does not
    const center = { x: 544, y: 476 };

    expect(keepClear(center, 'service', { view: VIEW, stamp: STAMP })).toEqual(
      nodeCornerAt(center, 'service'),
    );
    const note = keepClear(center, 'note', { view: VIEW, stamp: STAMP });

    expect(note).toEqual({ x: 456, y: 420 });
    expectClear(note, 'note');
  });

  it('only clamps to the view when there is no stamp', () => {
    expect(keepClear({ x: 544, y: 570 }, 'service', { view: VIEW, stamp: null })).toEqual({
      x: 456,
      y: 540,
    });
  });

  it('works on a view that does not start at the origin of the sheet (panned)', () => {
    const view = { left: -1000, top: -500, right: -280, bottom: 130 };
    const stamp = { left: -616, top: 24, right: -296, bottom: 114 };

    for (const point of [
      { x: -280, y: 130 },
      { x: -1000, y: -500 },
      { x: -450, y: 80 },
    ]) {
      expectClear(keepClear(point, 'note', { view, stamp }), 'note', { view, stamp });
    }
  });

  it('leaves the corner as nodeCornerAt gives it when the view has no room for the node', () => {
    const small = { left: 0, top: 0, right: 200, bottom: 300 };

    expect(keepClear({ x: 190, y: 290 }, 'service', { view: small, stamp: null })).toEqual(
      nodeCornerAt({ x: 190, y: 290 }, 'service'),
    );
  });

  it('leaves the corner as nodeCornerAt gives it when no side of the stamp has room', () => {
    const everything = { left: 0, top: 0, right: 720, bottom: 630 };

    expect(keepClear({ x: 360, y: 315 }, 'service', { view: VIEW, stamp: everything })).toEqual(
      nodeCornerAt({ x: 360, y: 315 }, 'service'),
    );
  });

  it('never returns -0', () => {
    const corner = keepClear({ x: 0, y: 0 }, 'service', {
      view: { ...VIEW, left: -12, top: -12 },
      stamp: null,
    });

    expect(Object.is(corner.x, 0) && Object.is(corner.y, 0)).toBe(true);
  });
});

function elementAt(box: { left: number; top: number; right: number; bottom: number }) {
  const element = document.createElement('div');

  element.getBoundingClientRect = () =>
    ({
      ...box,
      x: box.left,
      y: box.top,
      width: box.right - box.left,
      height: box.bottom - box.top,
    }) as DOMRect;

  return element;
}

describe('placeClear', () => {
  // The sheet is shown at 200 %, its origin 100 px right and 50 px below the page's origin
  const toSheet = (screen: Point) => ({ x: (screen.x - 100) / 2, y: (screen.y - 50) / 2 });
  const view = elementAt({ left: 100, top: 50, right: 1540, bottom: 1310 });
  const stamp = elementAt({ left: 868, top: 1098, right: 1508, bottom: 1278 });

  it('measures both elements in the sheet and agrees with keepClear', () => {
    const point = { x: 544, y: 570 };

    expect(placeClear(view, stamp, toSheet)(point, 'service')).toEqual(
      keepClear(point, 'service', { view: VIEW, stamp: STAMP }),
    );
  });

  it('works without a stamp', () => {
    expect(placeClear(view, null, toSheet)({ x: 720, y: 0 }, 'service')).toEqual({
      x: 516,
      y: 12,
    });
  });

  it('gives the corner of nodeCornerAt when the view is not drawn', () => {
    expect(placeClear(null, stamp, toSheet)({ x: 720, y: 0 }, 'service')).toEqual(
      nodeCornerAt({ x: 720, y: 0 }, 'service'),
    );
  });

  it('gives the corner of nodeCornerAt for a view with no size (jsdom)', () => {
    const empty = document.createElement('div');

    expect(placeClear(empty, empty, toSheet)({ x: 720, y: 0 }, 'service')).toEqual(
      nodeCornerAt({ x: 720, y: 0 }, 'service'),
    );
  });

  it('measures the view and the stamp once, however many places are asked about', () => {
    const seen = vi.spyOn(view, 'getBoundingClientRect');
    const over = vi.spyOn(stamp, 'getBoundingClientRect');
    const cornerAt = placeClear(view, stamp, toSheet);

    for (let i = 0; i < 50; i++) {
      cornerAt({ x: 24 * i, y: 24 * i }, 'service');
    }

    expect(seen).toHaveBeenCalledOnce();
    expect(over).toHaveBeenCalledOnce();
  });
});
