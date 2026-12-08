import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '../../canvas/fixtures';
import { initI18n } from '../../i18n';
import type { SchemaFile } from '../../model';
import type { SheetJob } from './export-files';
import { domSheetRenderer, paneSize, settle, SETTLE_TIMEOUT_MS } from './sheet-image';

const captured: { sheet: HTMLElement; hidden: boolean[]; at: number }[] = [];

vi.mock('../../export/image', () => ({
  exportElementToPng: vi.fn(async (sheet: HTMLElement) => {
    const handles = [...sheet.querySelectorAll<HTMLElement>('.react-flow__handle')];
    captured.push({
      sheet,
      hidden: handles.map((h) => h.style.visibility === 'hidden'),
      at: Date.now(),
    });
    return new Uint8Array([1]);
  }),
  exportElementToSvg: vi.fn(async () => '<svg/>'),
}));

beforeAll(() => {
  initI18n('en');
  // jsdom has no layout engine; React Flow needs these to mount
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
  vi.useRealTimers();
  captured.length = 0;
});

function schemaWith(bottomType: string): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Test',
    nodes: [
      { id: 'n_top', type: 'service', name: 'Top' },
      { id: 'n_bottom', type: bottomType, name: 'Bottom' },
    ],
    edges: [],
    layout: { nodes: { n_top: { x: 0, y: 0 }, n_bottom: { x: 0, y: 400 } }, edges: {} },
  };
}

const stamp = { projectName: 'P', index: 1, total: 1, modified: '2026-01-01T00:00:00Z' };

// Width: nodes 184 wide -> 184 * 1.25 + 96 = 326, below the stamp's minimum 320 + 32 = 352.
describe('paneSize', () => {
  it('without notes the lowest node ends at 400 + 64 = 464: 464 * 1.25 + 96 = 676', () => {
    expect(paneSize({ schema: schemaWith('service'), stamp })).toEqual({ width: 352, height: 676 });
  });

  it('a note at the bottom ends at 400 + 88 = 488: 488 * 1.25 + 96 = 706', () => {
    expect(paneSize({ schema: schemaWith('note'), stamp })).toEqual({ width: 352, height: 706 });
  });
});

describe('the sheet drawn for the picture', () => {
  it('has connection points, and every one of them is out of sight', async () => {
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured).toHaveLength(1);
    const { hidden } = captured[0]!;
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.filter((h) => !h)).toEqual([]);
  });

  it('is ready well before the wait for it times out: the viewport mark is the signal', async () => {
    const started = Date.now();
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured[0]!.at - started).toBeLessThan(SETTLE_TIMEOUT_MS / 3);
  });
});

describe('settle', () => {
  const job = (): SheetJob => ({ schema: sampleSchema(), stamp });

  function readySheet(): HTMLElement {
    const sheet = document.createElement('div');
    const { nodes, edges } = sampleSchema();
    for (let i = 0; i < nodes.length; i += 1) sheet.append(testIdEl('canvas-node'));
    for (let i = 0; i < edges.length; i += 1) sheet.append(testIdEl('canvas-edge'));
    const mark = document.createElement('div');
    mark.setAttribute('data-canvas-viewport', '10,20,1');
    sheet.append(mark);
    return sheet;
  }

  function testIdEl(id: string): HTMLElement {
    const el = document.createElement('div');
    el.setAttribute('data-testid', id);
    return el;
  }

  it('returns long before the timeout when everything is drawn and the view has stopped moving', async () => {
    vi.useFakeTimers();
    let done = false;
    void settle(readySheet(), job()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS / 3);
    expect(done).toBe(true);
  });

  it('keeps waiting while the view still moves', async () => {
    vi.useFakeTimers();
    const sheet = readySheet();
    const mark = sheet.querySelector('[data-canvas-viewport]')!;
    let n = 0;
    const mover = setInterval(
      () => mark.setAttribute('data-canvas-viewport', `${(n += 1)},0,1`),
      8,
    );
    let done = false;
    void settle(sheet, job()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toBe(false);
    clearInterval(mover);
    await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS / 3);
    expect(done).toBe(true);
  });

  it('gives up at the timeout when the nodes never appear', async () => {
    vi.useFakeTimers();
    let done = false;
    void settle(document.createElement('div'), job()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS - 200);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(done).toBe(true);
  });
});

describe('paneSize with bends of edges', () => {
  // two nodes 184 wide: x 0..184 and 400..584, both at y 0, 64 high; the nodes' box is 584 x 64
  function twoNodes(layoutEdges: SchemaFile['layout']['edges'], edgeId = 'e_1'): SchemaFile {
    return {
      formatVersion: 1,
      id: 'sch_2',
      kind: 'architecture',
      name: 'Bends',
      nodes: [
        { id: 'n_a', type: 'service', name: 'A' },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [{ id: edgeId, type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
      layout: { nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 400, y: 0 } }, edges: layoutEdges },
    };
  }
  const size = (schema: SchemaFile) => paneSize({ schema, stamp });

  it('bends inside the nodes box leave the size as it was without them', () => {
    const plain = size(twoNodes({}));
    expect(size(twoNodes({ e_1: { waypoints: [{ x: 300, y: 32 }] } }))).toEqual(plain);
    expect(size(twoNodes({ e_1: { waypoints: [] } }))).toEqual(plain);
  });

  it('a bend to the left grows the area on both sides of the centre (292): 2 * 392 = 784', () => {
    const { width } = size(twoNodes({ e_1: { waypoints: [{ x: -100, y: 32 }] } }));
    expect(width).toBe(Math.ceil(784 * 1.25 + 96));
  });

  it('a bend to the right grows it the same: 2 * (900 - 292) = 1216', () => {
    const { width } = size(twoNodes({ e_1: { waypoints: [{ x: 900, y: 32 }] } }));
    expect(width).toBe(Math.ceil(1216 * 1.25 + 96));
  });

  it('a bend above and below grow the height around the centre (32)', () => {
    expect(size(twoNodes({ e_1: { waypoints: [{ x: 300, y: -300 }] } })).height).toBe(
      Math.ceil(664 * 1.25 + 96),
    );
    expect(size(twoNodes({ e_1: { waypoints: [{ x: 300, y: 500 }] } })).height).toBe(
      Math.ceil(936 * 1.25 + 96),
    );
  });

  it('an edge called constructor with bends is read; one without an entry is not', () => {
    const far = { waypoints: [{ x: 900, y: 32 }] };
    expect(size(twoNodes({ constructor: far }, 'constructor')).width).toBe(
      Math.ceil(1216 * 1.25 + 96),
    );
    expect(size(twoNodes({}, 'constructor'))).toEqual(size(twoNodes({})));
    expect(size(twoNodes({}, 'toString'))).toEqual(size(twoNodes({})));
  });

  it('bends of a layout entry without an edge, and of a loop, change nothing', () => {
    const far = { waypoints: [{ x: 900, y: -300 }] };
    const plain = size(twoNodes({}));
    expect(size(twoNodes({ e_ghost: far }))).toEqual(plain);
    const loop = twoNodes({ e_1: far });
    loop.edges[0]!.to = { node: 'n_a' };
    expect(size(loop)).toEqual(plain);
  });

  it('an empty sheet is its minimum, with or without layout entries', () => {
    const empty = twoNodes({ e_1: { waypoints: [{ x: 900, y: 900 }] } });
    empty.nodes = [];
    empty.edges = [];
    expect(size(empty)).toEqual({ width: 352, height: 192 });
  });
});
