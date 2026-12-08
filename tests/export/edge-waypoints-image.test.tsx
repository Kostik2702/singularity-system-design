// SSD-176: в картинке экспорта (PNG и SVG снимают один и тот же DOM листа) связь с изломами идёт тем же путём,
// что и на листе: функция orthogonalPath, без копии алгоритма. Снимок DOM подменён: тест читает атрибут d
// у путей связи в момент съёмки (лист после неё снимается).
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { orthogonalPath } from '../../src/canvas/edge-path';
import { sampleSchema } from '../../src/canvas/fixtures';
import { EDGE_CORNER_RADIUS } from '../../src/canvas/metrics';
import { initI18n } from '../../src/i18n';
import type { SchemaFile } from '../../src/model';
import { domSheetRenderer } from '../../src/features/export/sheet-image';

const drawn: string[][] = [];

vi.mock('../../src/export/image', () => {
  const read = (sheet: HTMLElement) =>
    drawn.push(
      [...sheet.querySelectorAll('[data-testid=canvas-edge] path')]
        .map((p) => p.getAttribute('d') ?? '')
        .filter((d) => d !== ''),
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
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 800),
  );
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => 1000 },
    offsetHeight: { configurable: true, get: () => 800 },
  });
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 40, height: 12 }),
  });
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
      constructor(public transform?: string) {}
    },
  );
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
function ends(d: string): { source: { x: number; y: number }; target: { x: number; y: number } } {
  const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return {
    source: { x: nums[0]!, y: nums[1]! },
    target: { x: nums[nums.length - 2]!, y: nums[nums.length - 1]! },
  };
}

describe('Экспорт: связь с изломами в картинке', () => {
  for (const format of ['png', 'svg'] as const) {
    it(`${format}: путь связи равен orthogonalPath для тех же концов, изломов и радиуса`, async () => {
      const bends = [
        { x: 900, y: -300 },
        { x: 900, y: 400 },
      ];
      await domSheetRenderer[format]({ schema: withBends('e_1', []), stamp });
      const plain = drawn[0]![0]!;
      drawn.length = 0;
      await domSheetRenderer[format]({ schema: withBends('e_1', bends), stamp });
      const [d] = drawn[0]!;
      const { source, target } = ends(plain);
      const expected = orthogonalPath(
        { ...source, side: 'right' },
        { ...target, side: 'left' },
        bends,
        EDGE_CORNER_RADIUS,
      );
      expect(d).toBe(expected.path);
      expect(d).not.toBe(plain);
      expect(expected.points.some((p) => p.x === 900 && p.y === -300)).toBe(true);
    });
  }

  it('идентификатор связи constructor: изломы читаются, путь тот же', async () => {
    const bends = [{ x: 900, y: -300 }];
    await domSheetRenderer.svg({ schema: withBends('constructor', bends), stamp });
    expect(drawn[0]![0]).toContain('L 900 -300');
  });

  it('связь без записи раскладки рисуется обычной ломаной, без ошибки', async () => {
    const schema = sampleSchema();
    schema.layout.edges = {};
    await domSheetRenderer.png({ schema, stamp });
    expect(drawn[0]!.length).toBeGreaterThan(0);
    expect(drawn[0]![0]).not.toContain('900');
  });

  it('пустая схема: экспорт без ошибки', async () => {
    const schema = sampleSchema();
    schema.nodes = [];
    schema.edges = [];
    schema.layout = { nodes: {}, edges: { e_1: { waypoints: [{ x: 9, y: 9 }] } } };
    await expect(domSheetRenderer.svg({ schema, stamp })).resolves.toBe('<svg/>');
    await expect(domSheetRenderer.png({ schema, stamp })).resolves.toBeInstanceOf(Uint8Array);
  });
});
