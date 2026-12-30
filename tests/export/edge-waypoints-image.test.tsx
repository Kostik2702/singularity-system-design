// In the exported picture (PNG and SVG shoot the same DOM of the sheet) a bent connection takes the sheet's path, from
// orthogonalPath. The DOM snapshot is faked: the test reads d of the edge paths at the moment of shooting.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { orthogonalPath } from '@/canvas/edge-path/edge-path';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import { EDGE_CORNER_RADIUS } from '@/canvas/metrics';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { domSheetRenderer } from '@/features/export/sheet-image';

const drawn: string[][] = [];

vi.mock('@/export/image', () => {
  const read = (sheet: HTMLElement) =>
    drawn.push(
      [...sheet.querySelectorAll('[data-testid=canvas-edge] path')]
        .map((element) => element.getAttribute('d') ?? '')
        .filter((pathData) => pathData !== ''),
    );

  return {
    exportElementToPng: vi.fn(async (sheet: HTMLElement) => {
      read(sheet);

      return new Uint8Array([1]);
    }),
    exportElementToSvg: vi.fn(async (sheet: HTMLElement) => {
      read(sheet);

      return '<svg/>';
    }),
  };
});

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(() => {
  cleanup();
  drawn.length = 0;
});

const stamp = { projectName: 'P', index: 1, total: 1, modified: '2026-01-01T00:00:00Z' };

function withBends(edgeId: string, waypoints: { x: number; y: number }[]): SchemaFile {
  const schema = sampleSchema();

  schema.edges[0]!.id = edgeId;
  schema.layout.edges = { [edgeId]: { waypoints } };

  return schema;
}

/** The ends of the line as the sheet put them: the first and the last point of the plain path. */
function ends(pathData: string): {
  source: { x: number; y: number };
  target: { x: number; y: number };
} {
  const numbers = pathData.match(/-?\d+(\.\d+)?/g)!.map(Number);

  return {
    source: { x: numbers[0]!, y: numbers[1]! },
    target: { x: numbers[numbers.length - 2]!, y: numbers[numbers.length - 1]! },
  };
}

describe('export: an edge with bends in the picture', () => {
  for (const format of ['png', 'svg'] as const) {
    it(`${format}: the edge path equals orthogonalPath for the same ends, bends and radius`, async () => {
      const bends = [
        { x: 900, y: -300 },
        { x: 900, y: 400 },
      ];

      await domSheetRenderer[format]({ schema: withBends('e_1', []), stamp });
      const plain = drawn[0]![0]!;

      drawn.length = 0;
      await domSheetRenderer[format]({ schema: withBends('e_1', bends), stamp });
      const [pathData] = drawn[0]!;
      const { source, target } = ends(plain);
      const expected = orthogonalPath(
        { source: { ...source, side: 'right' }, target: { ...target, side: 'left' } },
        bends,
        EDGE_CORNER_RADIUS,
      );

      expect(pathData).toBe(expected.path);
      expect(pathData).not.toBe(plain);
      expect(expected.points.some((point) => point.x === 900 && point.y === -300)).toBe(true);
    });
  }

  it('edge id constructor: the bends are read, the path is the same', async () => {
    const bends = [{ x: 900, y: -300 }];

    await domSheetRenderer.svg({ schema: withBends('constructor', bends), stamp });
    // The bend is read: the line passes through it. The line goes round the target there, so the point is a rounded
    // corner (`Q 900 -300`), not a sharp U-turn (`L 900 -300`)
    expect(drawn[0]![0]).toMatch(/[LQ] 900 -300(?= |$)/);
  });

  it('an edge without a layout record is drawn as a plain polyline, without an error', async () => {
    const schema = sampleSchema();

    schema.layout.edges = {};
    await domSheetRenderer.png({ schema, stamp });
    expect(drawn[0]!.length).toBeGreaterThan(0);
    expect(drawn[0]![0]).not.toContain('900');
  });

  it('empty schema: exports without an error', async () => {
    const schema = sampleSchema();

    schema.nodes = [];
    schema.edges = [];
    schema.layout = { nodes: {}, edges: { e_1: { waypoints: [{ x: 9, y: 9 }] } } };
    await expect(domSheetRenderer.svg({ schema, stamp })).resolves.toBe('<svg/>');
    await expect(domSheetRenderer.png({ schema, stamp })).resolves.toBeInstanceOf(Uint8Array);
  });
});
