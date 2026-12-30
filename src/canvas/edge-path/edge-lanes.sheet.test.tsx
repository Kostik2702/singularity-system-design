import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { mountSheet, SHEET_HEIGHT, stubSheetDom } from '@/canvas/testing/fixtures-dom';

/**
 * What a name of this many characters takes in the browser: it wraps at 50 of them, a line is 16.8 px
 * high, and the padding with the frame is 10 px (offsetHeight is a whole number).
 */
function linesOf(text: string) {
  return Math.max(1, Math.ceil(text.length / 50));
}

function heightOfName(text: string) {
  return Math.round(16.8 * linesOf(text) + 10);
}

const ONE = 'one line';
const TWO = 'two lines '.repeat(8).trim();
const THREE = 'three lines '.repeat(11).trim();

beforeAll(() => {
  initI18n('en');
  stubSheetDom();

  // `jsdom` has no layout: the box of a name is measured by its text, anything else keeps the stub's size
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === 'canvas-edge-label'
        ? heightOfName(this.textContent ?? '')
        : SHEET_HEIGHT;
    },
  });
});

afterEach(cleanup);

type Spec = Pick<SchemaEdge, 'id' | 'type'> & { from: string; to: string; name?: string };

function edgeOf({ id, type, name, from, to }: Spec): SchemaEdge {
  const edge: SchemaEdge = { id, type, from: { node: from }, to: { node: to } };

  if (name !== undefined) {
    edge.name = name;
  }

  return edge;
}

/** Nodes `a` at the origin and `b` at (240, dy), and the edges between them as given. */
function pair(specs: Spec[], dy = 120, bends: Record<string, { x: number; y: number }[]> = {}) {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: specs.map(edgeOf),
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: dy } },
      edges: Object.fromEntries(
        specs.map((spec) => [spec.id, { waypoints: bends[spec.id] ?? [] }]),
      ),
    },
  });
}

function pathOf(id: string): string {
  return (
    (
      screen
        .getAllByTestId('canvas-edge')
        .find((element) => element.getAttribute('data-edge-id') === id)
        ?.querySelector('path.react-flow__edge-path') as SVGPathElement
    ).getAttribute('d') ?? ''
  );
}

/** The middle of the name of an edge, as the box is placed on the sheet. */
function labelAt(id: string): { x: number; y: number } {
  const element = screen
    .getAllByTestId('canvas-edge-label')
    .find((candidate) => candidate.getAttribute('data-edge-id') === id) as HTMLElement;
  const [, left, top] =
    /translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(element.style.transform) ?? [];

  return { x: Number(left), y: Number(top) };
}

function mount(schema: SchemaFile) {
  return mountSheet(createEditorStore(schema));
}

/** The line `a`→`b` had with `b` at (240, 120) before lanes, byte for byte: alone on the sheet it keeps it. */
const ALONE = 'M190 32L 207,32Q 212,32 212,37L 212,147Q 212,152 217,152L234 152';

const NAME_HEIGHT = 28;
const NAME_WIDTH = 240;

function overlaps(point: { x: number; y: number }, other: { x: number; y: number }) {
  return Math.abs(point.x - other.x) < NAME_WIDTH && Math.abs(point.y - other.y) < NAME_HEIGHT;
}

describe('a single edge between two nodes is drawn as it always was', () => {
  it('has the very path of the line React Flow draws for it', () => {
    mount(pair([{ id: 'e1', type: 'http', from: 'a', to: 'b' }]));
    expect(pathOf('e1')).toBe(ALONE);
  });

  it('has it with an edge to another node, and with a loop, beside it', () => {
    const schema = pair([
      { id: 'e1', type: 'http', from: 'a', to: 'b' },
      { id: 'e2', type: 'http', from: 'b', to: 'b' },
    ]);

    mount(schema);
    expect(pathOf('e1')).toBe(ALONE);
  });

  it('stays as it was when the other edge of the pair has bends of its own: one automatic edge is a single one', () => {
    mount(
      pair(
        [
          { id: 'e1', type: 'http', from: 'a', to: 'b' },
          { id: 'e2', type: 'grpc', from: 'b', to: 'a' },
        ],
        120,
        { e2: [{ x: 216, y: -48 }] },
      ),
    );
    expect(pathOf('e1')).toBe(ALONE);
  });
});

describe('the edges of one pair of nodes are drawn side by side', () => {
  it('draws two edges of different types between the same nodes as two different lines', () => {
    mount(
      pair([
        { id: 'e1', type: 'http', from: 'a', to: 'b' },
        { id: 'e2', type: 'grpc', from: 'a', to: 'b' },
      ]),
    );
    expect(pathOf('e1')).not.toBe(pathOf('e2'));
  });

  it('draws the edge a→b and the edge b→a as two different lines', () => {
    mount(
      pair([
        { id: 'e1', type: 'http', from: 'a', to: 'b' },
        { id: 'e2', type: 'http', from: 'b', to: 'a' },
      ]),
    );
    // The line of b→a would be the line of a→b read backwards: the same corners, not a line of its own
    const corners = (id: string) => {
      const numbers = pathOf(id).match(/-?\d+(?:\.\d+)?/g) ?? [];

      return [
        ...new Set(
          numbers.flatMap((_, i) => (i % 2 === 0 ? [`${numbers[i]},${numbers[i + 1]}`] : [])),
        ),
      ].sort();
    };

    expect(corners('e1')).not.toEqual(corners('e2'));
  });

  it('draws the middle one of three as the single edge is drawn, and the two beside it away from it', () => {
    mount(
      pair([
        { id: 'e1', type: 'http', from: 'a', to: 'b' },
        { id: 'e2', type: 'grpc', from: 'a', to: 'b' },
        { id: 'e3', type: 'async', from: 'b', to: 'a' },
      ]),
    );
    const paths = ['e1', 'e2', 'e3'].map(pathOf);

    expect(new Set(paths).size).toBe(3);
    expect(paths.filter((path) => path === ALONE)).toHaveLength(1);
  });

  it('keeps the names of the edges of a pair apart: no two boxes of a name overlap', () => {
    mount(
      pair(
        [
          { id: 'e1', type: 'http', from: 'a', to: 'b' },
          { id: 'e2', type: 'grpc', from: 'a', to: 'b' },
          { id: 'e3', type: 'async', from: 'b', to: 'a' },
          { id: 'e4', type: 'data', from: 'b', to: 'a' },
        ],
        0,
      ),
    );
    const at = ['e1', 'e2', 'e3', 'e4'].map(labelAt);

    for (let i = 0; i < at.length; i++) {
      for (let index = i + 1; index < at.length; index++) {
        expect(overlaps(at[i]!, at[index]!)).toBe(false);
      }
    }
  });

  it('draws them the same on the sheet of the picture: with no handles it is the same component', () => {
    mountSheet(
      createEditorStore(
        pair([
          { id: 'e1', type: 'http', from: 'a', to: 'b' },
          { id: 'e2', type: 'grpc', from: 'a', to: 'b' },
        ]),
      ),
      { shouldShowHandles: false },
    );
    expect(pathOf('e1')).not.toBe(pathOf('e2'));
    expect(overlaps(labelAt('e1'), labelAt('e2'))).toBe(false);
  });

  it('keeps names of one line a step of 28 px apart, as before names were measured', () => {
    mount(
      pair(
        [
          { id: 'e1', type: 'http', from: 'a', to: 'b', name: ONE },
          { id: 'e2', type: 'grpc', from: 'a', to: 'b', name: ONE },
          { id: 'e3', type: 'async', from: 'a', to: 'b', name: ONE },
        ],
        0,
      ),
    );
    const ys = ['e1', 'e2', 'e3'].map((id) => labelAt(id).y).sort((left, right) => left - right);

    expect([ys[1]! - ys[0]!, ys[2]! - ys[1]!]).toEqual([28, 28]);
  });

  it('moves a line back to the way it had alone when the other edge of the pair is deleted', () => {
    const store = mount(
      pair([
        { id: 'e1', type: 'http', from: 'a', to: 'b' },
        { id: 'e2', type: 'grpc', from: 'a', to: 'b' },
      ]),
    );
    const apart = pathOf('e1');

    act(() => store.getState().dispatch({ type: 'removeEdges', ids: ['e2'] }));
    expect(pathOf('e1')).not.toBe(apart);
    expect(pathOf('e1')).toBe(ALONE);
  });
});

/** The box of a name as measured, `labelAt` in its middle, at the full width of 240 px a long name takes. */
function boxOf(id: string) {
  const element = screen
    .getAllByTestId('canvas-edge-label')
    .find((candidate) => candidate.getAttribute('data-edge-id') === id) as HTMLElement;
  const { x, y } = labelAt(id);
  const height = element.offsetHeight;

  return { id, height, top: y - height / 2, bottom: y + height / 2, left: x - 120, right: x + 120 };
}

function expectNamesApart(ids: string[]) {
  const boxes = ids.map(boxOf);

  for (let i = 0; i < boxes.length; i++) {
    for (let index = i + 1; index < boxes.length; index++) {
      const [point, other] = [boxes[i]!, boxes[index]!];
      const isAcross = point.left < other.right && other.left < point.right;
      const isCrossing = isAcross && point.top < other.bottom && other.top < point.bottom;

      expect(
        isCrossing,
        `${point.id} (${point.top}..${point.bottom}) and ${other.id} (${other.top}..${other.bottom})`,
      ).toBe(false);
    }
  }
}

describe('the names of a pair that wrap to several lines do not overlap', () => {
  it('keeps the names of 2 and 3 lines of two edges apart', () => {
    mount(
      pair(
        [
          { id: 'e1', type: 'http', from: 'a', to: 'b', name: TWO },
          { id: 'e2', type: 'async', from: 'a', to: 'b', name: THREE },
        ],
        0,
      ),
    );
    expect([boxOf('e1').height, boxOf('e2').height]).toEqual([44, 60]);
    expectNamesApart(['e1', 'e2']);
  });

  it.each([
    ['one, two, three lines', [ONE, TWO, THREE]],
    ['three, two, one lines', [THREE, TWO, ONE]],
    ['two, three, one lines', [TWO, THREE, ONE]],
    ['two, one, three lines', [TWO, ONE, THREE]],
  ])('keeps three names of 1, 2 and 3 lines apart, both ways, level or not (%s)', (_, names) => {
    for (const dy of [0, 120]) {
      cleanup();
      mount(
        pair(
          [
            { id: 'e1', type: 'http', from: 'a', to: 'b', name: names[0] },
            { id: 'e2', type: 'grpc', from: 'b', to: 'a', name: names[1] },
            { id: 'e3', type: 'async', from: 'a', to: 'b', name: names[2] },
          ],
          dy,
        ),
      );
      expectNamesApart(['e1', 'e2', 'e3']);
    }
  });

  it('keeps them apart on the sheet of the picture, which has no handles', () => {
    mountSheet(
      createEditorStore(
        pair(
          [
            { id: 'e1', type: 'http', from: 'a', to: 'b', name: TWO },
            { id: 'e2', type: 'grpc', from: 'a', to: 'b', name: THREE },
          ],
          0,
        ),
      ),
      { shouldShowHandles: false },
    );
    expectNamesApart(['e1', 'e2']);
  });

  it('spaces them again when a name is renamed to a longer one', () => {
    const store = mount(
      pair(
        [
          { id: 'e1', type: 'http', from: 'a', to: 'b', name: ONE },
          { id: 'e2', type: 'grpc', from: 'a', to: 'b', name: ONE },
        ],
        0,
      ),
    );

    act(() => store.getState().dispatch({ type: 'updateEdge', id: 'e2', patch: { name: THREE } }));
    expectNamesApart(['e1', 'e2']);
  });
});
