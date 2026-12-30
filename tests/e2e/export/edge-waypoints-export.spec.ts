// See docs/code/testing.md, "tests/e2e/export: links with bends".
import { expect, test, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import {
  asText,
  openSeeded,
  runExport,
  seedProjects,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

interface Case {
  id: string;
  name: string;
  nodes: Point[]; // A, B: top left corners of the nodes
  waypoints: Point[];
  // The expectation, counted by hand (sheet px, zoom 1)
  width: number;
  height: number;
  // The far segment between two bends: axis, coordinate on the picture sheet, start and end
  segment: { axis: 'row' | 'col'; at: number; from: number; to: number } | null;
}

// Horizontal: A(0,0), B(480,0), node frame x 0..664, y 0..64, centre (332,32), W = 664*1.25+96 = 926.
// Vertical: A(0,0), B(0,400), frame x 0..184, y 0..464, centre (92,232), H = 464*1.25+96 = 676.
const CASES: Case[] = [
  {
    id: 'W1',
    name: 'Излом сверху',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: -600 },
      { x: 424, y: -600 },
    ],
    // Reach along y: |-600 - 32| = 632, H = 1264*1.25+96 = 1676; row 838 - 632 = 206; x: 463-92=371 .. 463+92=555
    width: 926,
    height: 1676,
    segment: { axis: 'row', at: 206, from: 371, to: 555 },
  },
  {
    id: 'W2',
    name: 'Излом снизу',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: 700 },
      { x: 424, y: 700 },
    ],
    // |700 - 32| = 668, H = 1336*1.25+96 = 1766; row 883 + 668 = 1551
    width: 926,
    height: 1766,
    segment: { axis: 'row', at: 1551, from: 371, to: 555 },
  },
  {
    id: 'W3',
    name: 'Излом слева',
    nodes: [
      { x: 0, y: 0 },
      { x: 0, y: 400 },
    ],
    waypoints: [
      { x: -600, y: 160 },
      { x: -600, y: 304 },
    ],
    // |-600 - 92| = 692, W = 1384*1.25+96 = 1826; column 913 - 692 = 221; y: 338-72=266 .. 338+72=410
    width: 1826,
    height: 676,
    segment: { axis: 'col', at: 221, from: 266, to: 410 },
  },
  {
    id: 'W4',
    name: 'Излом справа',
    nodes: [
      { x: 0, y: 0 },
      { x: 0, y: 400 },
    ],
    waypoints: [
      { x: 800, y: 160 },
      { x: 800, y: 304 },
    ],
    // |800 - 92| = 708, W = 1416*1.25+96 = 1866; column 933 + 708 = 1641
    width: 1866,
    height: 676,
    segment: { axis: 'col', at: 1641, from: 266, to: 410 },
  },
  {
    id: 'W5',
    name: 'Изломы внутри рамки',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: 0 },
      { x: 424, y: 64 },
    ],
    // The frame as without bends: W = 926, H = max(64*1.25+96 = 176, 192) = 192
    width: 926,
    height: 192,
    segment: null,
  },
  {
    id: 'W6',
    name: 'Без изломов',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [],
    width: 926,
    height: 192,
    segment: null,
  },
];

function schemaWithBends(testCase: Case): string {
  return JSON.stringify({
    formatVersion: 1,
    id: `sch_${testCase.id.toLowerCase()}wp01`,
    kind: 'architecture',
    name: testCase.name,
    nodes: [
      { id: 'na', type: 'service', name: 'Alpha' },
      { id: 'nb', type: 'service', name: 'Beta' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'na' }, to: { node: 'nb' } }],
    layout: {
      nodes: { na: testCase.nodes[0], nb: testCase.nodes[1] },
      edges: { e1: { waypoints: testCase.waypoints } },
    },
  });
}

const PROJECT: SeedProject = {
  folder: 'bends',
  id: 'prj_bends001',
  name: 'Bends',
  schemas: CASES.map((testCase) => ({
    id: `sch_${testCase.id.toLowerCase()}wp01`,
    file: `schemas/${testCase.id.toLowerCase()}.json`,
    name: testCase.name,
    text: schemaWithBends(testCase),
  })),
};

interface Run {
  start: number;
  end: number;
  line: number;
  cover: number;
}

interface Scan {
  width: number;
  height: number;
  best: Run; // The row or column of the window ±6 px with the largest share of not-background along the segment
  control: Run; // The same 300 px farther from the nodes: there must be no ink there, no stray line
}

/**
 * A raster (PNG bytes or SVG text drawn on a canvas): the longest run of pixels unlike the most frequent colour
 * along the row or column `at*scale ± 6*scale`.
 */
async function scanSegment(
  page: Page,
  {
    source,
    scale,
    segment,
  }: {
    source: { png?: number[]; svg?: string };
    scale: number;
    segment: { axis: 'row' | 'col'; at: number; ctl: number; from: number; to: number };
  },
): Promise<Scan> {
  return page.evaluate(
    async ({ source, scale, segment }) => {
      let image: CanvasImageSource & { width: number; height: number };

      if (source.png) {
        image = await createImageBitmap(
          new Blob([Uint8Array.from(source.png)], { type: 'image/png' }),
        );
      } else {
        const element = new Image();

        element.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source.svg!)}`;
        await element.decode();
        image = element;
      }

      const width = Math.round(image.width * scale) || image.width;
      const height = Math.round(image.height * scale) || image.height;
      const canvas = document.createElement('canvas');

      canvas.width = source.png ? image.width : width;
      canvas.height = source.png ? image.height : height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const px = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const key = (i: number) => (px[i]! << 16) | (px[i + 1]! << 8) | px[i + 2]!;
      const counts = new Map<number, number>();

      for (let i = 0; i < px.length; i += 4) {
        counts.set(key(i), (counts.get(key(i)) ?? 0) + 1);
      }

      let background = 0;
      let most = -1;

      for (const [color, count] of counts) {
        if (count > most) {
          [background, most] = [color, count];
        }
      }

      const ink = (x: number, y: number) => {
        const i = (y * canvas.width + x) * 4;
        const color = key(i);
        const distance =
          Math.abs(((color >> 16) & 255) - ((background >> 16) & 255)) +
          Math.abs(((color >> 8) & 255) - ((background >> 8) & 255)) +
          Math.abs((color & 255) - (background & 255));

        return distance > 40;
      };

      const ratio = scale; // Picture px per sheet px
      // Per row or column of the window: first and last ink pixel and the share of ink between them over [from-20,
      // to+20]
      // (the link label sits in the middle of the line and breaks a solid run).
      const longest = (at: number): { start: number; end: number; line: number; cover: number } => {
        let best = { start: 0, end: -1, line: -1, cover: 0 };
        const center = Math.round(at * ratio);
        const lim = segment.axis === 'row' ? canvas.height : canvas.width;
        const length = segment.axis === 'row' ? canvas.width : canvas.height;
        const low = Math.max(0, Math.round((segment.from - 20) * ratio));
        const high = Math.min(length - 1, Math.round((segment.to + 20) * ratio));

        for (
          let line = Math.max(0, center - 6 * ratio);
          line <= Math.min(lim - 1, center + 6 * ratio);
          line++
        ) {
          let first = -1;
          let last = -1;
          let inkCount = 0;

          for (let offset = low; offset <= high; offset++) {
            if (segment.axis === 'row' ? ink(offset, line) : ink(line, offset)) {
              first = first < 0 ? offset : first;
              last = offset;
              inkCount++;
            }
          }

          const span = (segment.to - segment.from) * ratio;
          const cover = span > 0 ? inkCount / span : 0;

          if (cover > best.cover) {
            best = { start: first, end: last, line, cover };
          }
        }

        return {
          start: best.start / ratio,
          end: best.end / ratio,
          line: best.line / ratio,
          cover: best.cover,
        };
      };

      return {
        width: canvas.width,
        height: canvas.height,
        best: longest(segment.at),
        control: longest(segment.ctl),
      };
    },
    { source, scale, segment },
  );
}

/** Width and height of the area above the title block, from the SVG: the style of the first block of the sheet. */
async function paneOf(
  page: Page,
  svgText: string,
): Promise<{ width: number; height: number; svgWidth: number }> {
  return page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const sheet = doc.querySelector('[data-testid="export-sheet"]') as HTMLElement | null;

    if (!sheet) {
      throw new Error('the SVG has no export-sheet');
    }

    // The first child div (html-to-image puts the <style> of pseudo elements before it)
    const pane = [...sheet.children].find((element) => element.localName === 'div');

    if (!pane) {
      throw new Error('the SVG has no area above the title block');
    }

    // `html-to-image` writes computed styles into the `style` attribute; `width` and `height` are read from there
    const style = pane.getAttribute('style') ?? '';
    const readProperty = (name: string) =>
      parseFloat(new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)px`).exec(style)?.[1] ?? 'NaN');

    return {
      width: readProperty('width'),
      height: readProperty('height'),
      svgWidth: parseFloat(doc.documentElement.getAttribute('width') ?? 'NaN'),
    };
  }, svgText);
}

/** Both formats from the export window; the pictures are kept beside the result to look into a failure. */
async function exportPictures(page: Page, caseId: string) {
  await runExport(page, 'Текущая схема', 'png');
  await runExport(page, 'Текущая схема', 'svg');
  const png = await writtenFiles(page, '.png');
  const svg = await writtenFiles(page, '.svg');

  expect(png).toHaveLength(1);
  expect(svg).toHaveLength(1);
  const svgText = asText(svg[0]!);
  const fs = await import('node:fs/promises');

  await fs.writeFile(test.info().outputPath(`${caseId}.png`), Uint8Array.from(png[0]!.bytes));
  await fs.writeFile(test.info().outputPath(`${caseId}.svg`), svgText);

  return { png: png[0]!, svgText };
}

function expectPane(pane: Awaited<ReturnType<typeof paneOf>>, testCase: Case): void {
  expect(pane.width, `${testCase.id}: sheet width`).toBe(testCase.width);
  expect(pane.height, `${testCase.id}: height above the title block`).toBe(testCase.height);
  expect(pane.svgWidth, `${testCase.id}: SVG width`).toBe(testCase.width);
}

function expectSegmentDrawn(
  scan: Scan,
  segment: { at: number; from: number; to: number },
  label: string,
): void {
  // The segment between the bends is whole: its ends (the corners) stand within ±8 px and ink covers at least 60% of
  // it (the "HTTP" label, ~48 px of 144-184, sits in the middle and is not counted as ink)
  expect(scan.best.start, `${label}: segment start`).toBeGreaterThanOrEqual(segment.from - 8);
  expect(scan.best.start, `${label}: segment start`).toBeLessThanOrEqual(segment.from + 8);
  expect(scan.best.end, `${label}: segment end`).toBeGreaterThanOrEqual(segment.to - 8);
  expect(scan.best.end, `${label}: segment end`).toBeLessThanOrEqual(segment.to + 8);
  expect(scan.best.cover, `${label}: the share of the line on the segment`).toBeGreaterThanOrEqual(
    0.6,
  );
  expect(
    Math.abs(scan.best.line - segment.at),
    `${label}: the line is in place`,
  ).toBeLessThanOrEqual(3);
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, [PROJECT]);
});

test.describe('export: an edge with bends outside the nodes', () => {
  for (const testCase of CASES) {
    test(`${testCase.id}: ${testCase.name}, frame ${testCase.width}×${testCase.height}${testCase.segment ? ', the far segment is whole in PNG and SVG' : ''}`, async ({
      page,
    }) => {
      await openSeeded(page, 'Bends', testCase.name);
      const { png, svgText } = await exportPictures(page, testCase.id);

      // The frame: the oracle is the numbers above
      const pane = await paneOf(page, svgText);

      expectPane(pane, testCase);

      // Where to look for emptiness in the control: 300 px farther from the nodes than the segment (or than where the
      // segment of the first case is)
      const segment = testCase.segment ?? { axis: 'row' as const, at: 40, from: 371, to: 555 };
      const span = segment.axis === 'row' ? testCase.height : testCase.width;
      const away = segment.at < span / 2 ? -1 : 1;
      const ctl = Math.min(Math.max(segment.at + away * 300, 10), span - 10);

      const searched = { ...segment, ctl };
      const pngScan = await scanSegment(page, {
        source: { png: png.bytes },
        scale: 2,
        segment: searched,
      });

      expect(pngScan.width, `${testCase.id}: PNG width = 2×W`).toBe(2 * testCase.width);
      const svgScan = await scanSegment(page, {
        source: { svg: svgText },
        scale: 1,
        segment: searched,
      });

      if (testCase.segment) {
        for (const [kind, scan] of [
          ['PNG', pngScan],
          ['SVG', svgScan],
        ] as const) {
          expectSegmentDrawn(scan, segment, `${kind} ${testCase.id}`);
        }
      } else {
        // Detector control: in the cases with no drawn segment there is no long run on row 40 (only grid dots)
        expect(
          pngScan.best.cover,
          `${testCase.id}: there is no line on row 40 (grid dots give ~0.1)`,
        ).toBeLessThan(0.3);
      }

      // There is no stray line beyond the segment, farther from the nodes
      expect(
        pngScan.control.cover,
        `${testCase.id}: the control strip is empty (grid dots give ~0.1)`,
      ).toBeLessThan(0.3);
    });
  }
});
