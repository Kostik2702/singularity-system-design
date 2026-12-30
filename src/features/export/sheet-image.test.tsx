import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/fixtures';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { denseFrame, domSheetRenderer, paneSize, settle, SETTLE_TIMEOUT_MS } from './sheet-image';

const captured: {
  sheet: HTMLElement;
  hidden: boolean[];
  at: number;
  args: unknown[];
  inBody: boolean;
  sheetClass: string;
  hasGrid: boolean;
  hasStamp: boolean;
  stampText: string;
  spoken: string[];
  hostLanguage: string | null;
}[] = [];

vi.mock('@/export/image', () => ({
  exportElementToPng: vi.fn(async (sheet: HTMLElement, ...rest: unknown[]) => {
    const handles = [...sheet.querySelectorAll<HTMLElement>('.react-flow__handle')];

    captured.push({
      sheet,
      hidden: handles.map((handle) => handle.style.visibility === 'hidden'),
      at: Date.now(),
      args: rest,
      hostLanguage: sheet.parentElement?.getAttribute('lang') ?? null,
      inBody: sheet.parentElement !== null && document.body.contains(sheet),
      sheetClass: sheet.className,
      hasGrid: sheet.querySelector('[data-testid=rf__background]') !== null,
      hasStamp: sheet.querySelector('[data-testid=title-block]') !== null,
      stampText: sheet.querySelector('[data-testid=title-block]')?.textContent ?? '',
      spoken: [...sheet.querySelectorAll('[aria-label]')].map((element) =>
        element.getAttribute('aria-label')!,
      ),
    });

    return new Uint8Array([1]);
  }),
  exportElementToSvg: vi.fn(async () => '<svg/>'),
}));

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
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
    expect(hidden.filter((isHidden) => !isHidden)).toEqual([]);
  });

  it('is ready well before the wait for it times out: the sheet says so itself', async () => {
    const started = Date.now();

    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured[0]!.at - started).toBeLessThan(1000);
  });
});

// SSD-354 (UX-14): the picture follows the theme of the app. The sheet is drawn inside the document
// (so it inherits data-theme of <html>), its color is the canvas token, and the export is called
// without a color of its own, so the library layer reads --color-canvas.
describe('the sheet follows the theme of the app', () => {
  it('is drawn inside the document body, paints with the canvas token, and passes no color of its own', async () => {
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured).toHaveLength(1);
    const shot = captured[0]!;

    expect(shot.inBody).toBe(true);
    expect(shot.sheetClass.split(' ')).toContain('bg-canvas');
    expect(shot.args).toEqual([]);
  });

  it('is left alone by the forced colours of the system', async () => {
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured[0]!.sheetClass.split(' ')).toContain('forced-color-adjust-none');
  });

  it('keeps the grid and the title block on the sheet', async () => {
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured[0]!.hasGrid).toBe(true);
    expect(captured[0]!.hasStamp).toBe(true);
  });
});

describe('settle', () => {
  it('waits 3000 ms for a sheet that does not say so', () => {
    expect(SETTLE_TIMEOUT_MS).toBe(3000);
  });

  it('returns at once when the sheet has said it is settled, and leaves no timer behind', async () => {
    vi.useFakeTimers();
    let done = false;

    void settle(Promise.resolve()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for the sheet to say so, however long it takes within the timeout', async () => {
    vi.useFakeTimers();
    let say = () => {};
    const settled = new Promise<void>((resolve) => {
      say = resolve;
    });
    let done = false;

    void settle(settled).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(2800);
    expect(done).toBe(false);
    say();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('gives up at the timeout when the sheet never says it is settled', async () => {
    vi.useFakeTimers();
    let done = false;

    void settle(new Promise<void>(() => {})).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(2800);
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

// A side over 16384 px of the sheet (at the density of 2 the picture is over it from 8192) is scaled below 1:1.
describe('the tight frame of a long sheet', () => {
  const box = (width: number, height: number) => ({
    left: -8000,
    top: -8000,
    right: -8000 + width,
    bottom: -8000 + height,
  });

  it('is what is drawn with the margin of 48, at 100%', () => {
    expect(denseFrame(box(16176, 400), 112)).toEqual({
      width: 16272,
      height: 496,
      viewport: { x: 8048, y: 8048, zoom: 1 },
    });
  });

  it('gives the margin up before the side goes over 16384, the stamp counted into the height', () => {
    expect(denseFrame(box(16360, 400), 112).width).toBe(16384);
    expect(denseFrame(box(400, 16200), 112).height).toBe(16384 - 112);
  });

  it('does not cut what is longer than that', () => {
    const frame = denseFrame(box(16476, 400), 112);

    expect(frame.width).toBe(16476);
    expect(frame.viewport.x).toBe(8000);
  });

  it('is never narrower than the stamp or lower than the smallest pane, the content in its middle', () => {
    expect(denseFrame({ left: 0, top: 0, right: 100, bottom: 40 }, 112)).toEqual({
      width: 352,
      height: 192,
      viewport: { x: 126, y: 76, zoom: 1 },
    });
  });
});

describe('which sheet is framed tight', () => {
  function apart(x: number): SchemaFile {
    const schema = schemaWith('service');

    schema.layout.nodes = { n_top: { x: 0, y: 0 }, n_bottom: { x, y: 0 } };

    return schema;
  }

  const widthOfPicture = async (schema: SchemaFile) => {
    await domSheetRenderer.png({ schema, stamp });
    expect(captured).toHaveLength(1);

    return parseInt(captured[0]!.sheet.style.width, 10);
  };

  it('a sheet of 8186 is drawn as before', async () => {
    expect(await widthOfPicture(apart(6288))).toBe(8186);
  });

  it('a sheet over 8192 is drawn without the room of a quarter', async () => {
    const schema = apart(19800);

    expect(paneSize({ schema, stamp }).width).toBeGreaterThan(24000);
    // jsdom lays nothing out: the frame is the one of what it reports, far below the room of a quarter
    expect(await widthOfPicture(schema)).toBeLessThan(8192);
  });
});

describe('the language of the sheet (SSD-964)', () => {
  it('is that of the job for the stamp, the date and the spoken names', async () => {
    await domSheetRenderer.png({ schema: schemaWith('service'), stamp, language: 'ru' });
    const { stampText, spoken } = captured[0]!;

    expect(stampText).toContain('Проект');
    expect(stampText).toContain('1 из 1');
    expect(stampText).toContain('янв');
    expect(spoken).toContain('Узел Top');
    expect(spoken).not.toContain('Node Top');
  });

  // the styles of the picture take `-webkit-locale` from the element the sheet lies in
  it('is the `lang` of the element the sheet is drawn in; none without a job language', async () => {
    await domSheetRenderer.png({ schema: sampleSchema(), stamp, language: 'ru' });
    await domSheetRenderer.png({ schema: sampleSchema(), stamp });
    expect(captured.map((capture) => capture.hostLanguage)).toEqual(['ru', null]);
  });

  it('is that of the interface when the job names none', async () => {
    await domSheetRenderer.png({ schema: schemaWith('service'), stamp });
    expect(captured[0]!.stampText).toContain('Project');
    expect(captured[0]!.spoken).toContain('Node Top');
  });
});
