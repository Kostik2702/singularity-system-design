import { describe, expect, it } from 'vitest';
import type { AddNodeContext } from '@/common/types/features/editor/screen/session-commands';
import type { Point } from '@/common/types/canvas/point';
import { NODE_WIDTH, nodeCornerAt, nodeHeight, placedNodes } from '@/canvas';
import { createEditorStore } from '@/editor';
import { blankSchema } from '@/model/fixtures';
import { addNodeAt } from './add-node-at';

const VISIBLE = { width: 1000, height: 800 };

/** A palette type added several times, to the point `at` when given; the sheet is at its own scale. */
function addSeveral(times: number, at?: Point): Point[] {
  const store = createEditorStore(blankSchema({}));
  const sheet = document.createElement('div');

  sheet.getBoundingClientRect = () => new DOMRect(0, 0, VISIBLE.width, VISIBLE.height);
  const context: AddNodeContext = {
    isBusy: false,
    sheetRef: { current: sheet },
    canvas: { screenToSheet: (point) => point } as AddNodeContext['canvas'],
    measureCorner: () => nodeCornerAt,
    store,
    send: (command) => {
      store.getState().dispatch(command);

      return true;
    },
  };

  for (let i = 0; i < times; i += 1) {
    addNodeAt(context, 'service', at);
  }

  return placedNodes(store.getState().schema).map((node) => node.position);
}

function isOverlapping(first: Point, second: Point): boolean {
  return (
    Math.abs(first.x - second.x) < NODE_WIDTH &&
    Math.abs(first.y - second.y) < nodeHeight('service')
  );
}

function isVisible({ x, y }: Point): boolean {
  const isAcross = x >= 0 && x + NODE_WIDTH <= VISIBLE.width;

  return isAcross && y >= 0 && y + nodeHeight('service') <= VISIBLE.height;
}

describe('nodes added one after another without a point', () => {
  it('lie in the visible part of the sheet, none over another', () => {
    const corners = addSeveral(12);

    const overlapping = corners.filter((corner, i) =>
      corners.slice(i + 1).some((other) => isOverlapping(corner, other)),
    );

    expect(corners).toHaveLength(12);
    expect(overlapping).toEqual([]);
    expect(corners.filter((corner) => !isVisible(corner))).toEqual([]);
  });

  it('go on along the row of the first one', () => {
    const [first, second] = addSeveral(2);

    expect(second?.y).toBe(first?.y);
  });
});

describe('nodes added one after another to one point', () => {
  it('step down diagonally from a taken point instead of going on in a row', () => {
    const [first, second] = addSeveral(2, { x: 300, y: 200 });

    const across = (second?.x ?? 0) - (first?.x ?? 0);
    const down = (second?.y ?? 0) - (first?.y ?? 0);

    expect(down).toBeGreaterThan(0);
    expect(across).toBe(down);
  });
});
