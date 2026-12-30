/// <reference lib="dom" />
// The PNG of a schema within ±8000 is neither shrunk nor cut: density is measured on the pixels, not on the file size.
import { expect, test, type Page } from '@playwright/test';
import { sheetText, type Sheet } from '@tests/e2e/canvas/sheet-limit-support';
import {
  openExportDialog,
  openSeeded,
  runExport,
  seedProjects,
  byTestId,
  writtenFiles,
} from './support';

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 120_000 });

const LONG = 'Очень длинная подпись связи, она занимает всю ширину подписи на листе';

interface Seen {
  width: number;
  height: number;
  /** Node frames: solid rectangles of the node colour, picture px. */
  nodes: { left: number; top: number; width: number; height: number }[];
  /** The outermost points of everything drawn, grid dots aside. */
  ink: { left: number; right: number; top: number; bottom: number };
  /** The length of the bottom side of the title block frame. */
  stamp: number;
}

/** Nodes are found by their fill colour taken from the page: the labels and the title block use the sheet colour. */
async function look(page: Page, bytes: number[], fill: string): Promise<Seen> {
  return page.evaluate(
    async ({ bytes, fill }) => {
      const bmp = await createImageBitmap(
        new Blob([Uint8Array.from(bytes)], { type: 'image/png' }),
      );
      const { width, height } = bmp;
      const canvas = document.createElement('canvas');

      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;

      context.drawImage(bmp, 0, 0);
      const px = context.getImageData(0, 0, width, height).data;
      const probe = document.createElement('canvas').getContext('2d')!;

      probe.fillStyle = fill;
      probe.fillRect(0, 0, 1, 1);
      const want = probe.getImageData(0, 0, 1, 1).data;
      const near = (i: number, channels: ArrayLike<number>, margin: number) =>
        Math.abs(px[i]! - channels[0]!) +
          Math.abs(px[i + 1]! - channels[1]!) +
          Math.abs(px[i + 2]! - channels[2]!) <=
        margin;
      // The background is the most frequent colour
      const mostFrequent = () => {
        const counts = new Map<number, number>();

        for (let i = 0; i < px.length; i += 4) {
          const color = (px[i]! << 16) | (px[i + 1]! << 8) | px[i + 2]!;

          counts.set(color, (counts.get(color) ?? 0) + 1);
        }

        let background = 0;
        let most = 0;

        for (const [color, count] of counts) {
          if (count > most) {
            [background, most] = [color, count];
          }
        }

        return background;
      };

      const background = mostFrequent();
      const back = [background >> 16, (background >> 8) & 255, background & 255];
      const ink = { left: width, right: -1, top: height, bottom: -1 };
      const nodes: { left: number; top: number; width: number; height: number }[] = [];
      let stamp = { length: 0, y: 0 };

      // A run that continues a rectangle of the lines above widens it, another one starts a new node
      const addRun = (left: number, { x, y, run }: { x: number; y: number; run: number }) => {
        const known = nodes.find(
          (node) => Math.abs(node.left - left) <= 12 && y - (node.top + node.height) <= 60,
        );

        if (!known) {
          nodes.push({ left, top: y, width: run, height: 1 });

          return;
        }

        const right = Math.max(known.left + known.width, x);

        known.left = Math.min(known.left, left);
        known.width = right - known.left;
        known.height = y - known.top + 1;
      };

      const addInk = (x: number, y: number) => {
        ink.left = Math.min(ink.left, x);
        ink.right = Math.max(ink.right, x);
        ink.top = Math.min(ink.top, y);
        ink.bottom = Math.max(ink.bottom, y);
      };

      for (let y = 0; y < height; y++) {
        let run = 0;
        let line = 0;
        let longest = 0;

        for (let x = 0; x <= width; x++) {
          const i = (y * width + x) * 4;

          // Grid dots are paler than lines and text
          if (x < width && !near(i, back, 90)) {
            line++;
            addInk(x, y);
          } else {
            line = 0;
          }

          longest = Math.max(longest, line);

          if (x < width && near(i, want, 6)) {
            run++;
            continue;
          }

          if (run >= 100) {
            addRun(x - run, { x, y, run });
          }

          run = 0;
        }

        // The lowest row with a long line is the bottom side of the title block frame
        if (longest >= 200) {
          stamp = { length: longest, y };
        }
      }

      // Title block cells have the node fill: they sit at the bottom side of the frame, nodes are above the block
      const cell = (node: { top: number; height: number }) =>
        stamp.y - (node.top + node.height) < 20;

      return {
        width,
        height,
        nodes: nodes.filter((node) => node.height >= 40 && !cell(node)),
        ink,
        stamp: stamp.length,
      };
    },
    { bytes, fill },
  );
}

async function nodeFill(page: Page, sheet: Sheet): Promise<string> {
  // A sheet without nodes has no fill to look for: a colour nothing is painted with
  if (sheet.nodes.length === 0) {
    return 'rgb(1, 2, 3)';
  }

  return page
    .getByTestId('canvas-node')
    .first()
    .evaluate((element) => getComputedStyle(element).backgroundColor);
}

async function picture(page: Page, sheet: Sheet): Promise<{ seen: Seen; bytes: number[] }> {
  await seedProjects(page, [
    {
      folder: 'large',
      id: 'prj_large001',
      name: 'Large',
      schemas: [
        { id: 'sch_limit001', file: 'schemas/limit.json', name: 'Limit', text: sheetText(sheet) },
      ],
    },
  ]);
  await openSeeded(page, 'Large', 'Limit');
  const fill = await nodeFill(page, sheet);

  await runExport(page, 'Текущая схема', 'png');
  const files = await writtenFiles(page, '.png');

  expect(files).toHaveLength(1);
  await expect(
    page.locator('[data-testid=export-sheet]'),
    'the sheet of the picture is removed',
  ).toHaveCount(0);
  const { bytes } = files[0]!;

  return { seen: await look(page, bytes, fill), bytes };
}

/** A node frame of 1 sheet point outside the fill on every side. */
const BORDER = 2;

const CASES: {
  name: string;
  sheet: Sheet;
  ends: number;
  apart?: ['x' | 'y', number];
  least: number;
}[] = [
  {
    name: 'nodes at -8000, 0 and 7992, 0, joined by a labelled edge',
    sheet: {
      nodes: [
        { id: 'A', x: -8000, y: 0 },
        { id: 'B', x: 7992, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'A', to: 'B', name: 'Подпись' }],
    },
    ends: 2,
    apart: ['x', 15992],
    least: 1,
  },
  {
    name: 'nodes at 0, -8000 and 0, 7992, the lower one a Note',
    sheet: {
      nodes: [
        { id: 'A', x: 0, y: -8000 },
        { id: 'B', x: 0, y: 7992, type: 'note' },
      ],
    },
    ends: 1,
    least: 1,
  },
  {
    name: 'nodes at -8000, 0 and -8000, 300, with an edge bend at 7992, 150',
    sheet: {
      nodes: [
        { id: 'A', x: -8000, y: 0 },
        { id: 'B', x: -8000, y: 300 },
      ],
      edges: [{ id: 'e1', from: 'A', to: 'B', bends: [{ x: 7992, y: 150 }] }],
    },
    ends: 2,
    apart: ['y', 300],
    least: 1,
  },
  {
    name: 'nodes at -8000, 0 and 7992, 0, the right one with a self-loop and a 240 px label',
    sheet: {
      nodes: [
        { id: 'A', x: -8000, y: 0 },
        { id: 'B', x: 7992, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'B', to: 'B', name: LONG }],
    },
    ends: 2,
    apart: ['x', 15992],
    least: 1,
  },
  {
    name: 'nodes at -8000, 0, 7992, 0 and 7992, 300, three labelled edges between the right ones',
    sheet: {
      nodes: [
        { id: 'A', x: -8000, y: 0 },
        { id: 'B', x: 7992, y: 0 },
        { id: 'C', x: 7992, y: 300 },
      ],
      edges: ['Первая', 'Вторая', 'Третья'].map((name, i) => ({
        id: `e${i}`,
        from: 'B',
        to: 'C',
        name,
      })),
    },
    ends: 3,
    apart: ['x', 15992],
    least: 1,
  },
  {
    name: 'long labels on detours at both sides at once',
    sheet: {
      nodes: [
        { id: 'A', x: -8000, y: 0 },
        { id: 'B', x: -8000, y: 300 },
        { id: 'C', x: 7992, y: 0 },
        { id: 'D', x: 7992, y: 300 },
      ],
      edges: [
        { id: 'e1', from: 'A', to: 'B', name: LONG, bends: [{ x: -7992, y: 180 }] },
        { id: 'e2', from: 'C', to: 'C', name: LONG },
        { id: 'e3', from: 'A', to: 'D', name: 'Через весь лист' },
      ],
    },
    ends: 4,
    least: 0.99,
  },
];

test.describe('the PNG of the largest schema is not scaled down', () => {
  for (const testCase of CASES) {
    test(testCase.name, async ({ page }) => {
      const { seen } = await picture(page, testCase.sheet);

      test.info().annotations.push({ type: 'seen', description: JSON.stringify(seen) });
      expect(Math.max(seen.width, seen.height)).toBeLessThanOrEqual(16384);
      expect(seen.nodes, 'all nodes are whole (the Note has another fill colour)').toHaveLength(
        testCase.ends,
      );

      for (const node of seen.nodes) {
        expect(node.width + BORDER, 'the node width in the picture').toBeGreaterThanOrEqual(
          184 * testCase.least,
        );
      }

      if (testCase.apart) {
        const [axis, gap] = testCase.apart;
        const at = seen.nodes.map((node) => (axis === 'x' ? node.left : node.top));

        expect(Math.max(...at) - Math.min(...at), 'the scale by distance').toBeGreaterThanOrEqual(
          gap * testCase.least,
        );
      }

      // The picture edges are clean: nothing hit an edge. With `least` of 1 there is no margin: a label stands flush
      if (testCase.least === 1) {
        expect(seen.ink.left).toBeGreaterThan(0);
        expect(seen.ink.right).toBeLessThan(seen.width - 1);
      }

      expect(seen.ink.top).toBeGreaterThan(0);
      expect(seen.ink.bottom).toBeLessThan(seen.height - 1);
      expect(seen.stamp, 'the title block frame, 320 px, is whole').toBeGreaterThanOrEqual(
        318 * testCase.least,
      );
    });
  }

  test('control: nodes at 0 and 20000 are scaled down, and the same check sees it', async ({
    page,
  }) => {
    const { seen } = await picture(page, {
      nodes: [
        { id: 'A', x: 0, y: 0 },
        { id: 'B', x: 20000, y: 0 },
      ],
    });

    expect(seen.nodes).toHaveLength(2);

    for (const node of seen.nodes) {
      expect(node.width + BORDER).toBeLessThan(184);
    }
  });
});

test.describe('a sheet of up to 8192 is drawn in the same frame as before, with a margin', () => {
  // `width`: (span of the nodes) x 1.25 + 96, at least 352; density 2
  for (const [name, sheet, width] of [
    [
      'plain',
      {
        nodes: [
          { id: 'A', x: 0, y: 0 },
          { id: 'B', x: 480, y: 0 },
          { id: 'N', x: 0, y: 240, type: 'note' },
        ],
        edges: [
          { id: 'e1', from: 'A', to: 'B', name: 'Подпись', bends: [{ x: 336, y: 120 }] },
          { id: 'e2', from: 'B', to: 'B', name: 'Петля' },
        ],
      },
      926,
    ],
    ['empty', { nodes: [] }, 352],
    [
      'nodes at 0 and 6288: a sheet of 8186',
      {
        nodes: [
          { id: 'A', x: 0, y: 0 },
          { id: 'B', x: 6288, y: 0 },
        ],
      },
      8186,
    ],
  ] as [string, Sheet, number][]) {
    test(name, async ({ page }) => {
      const { seen } = await picture(page, sheet);

      expect(seen.width).toBe(2 * width);
    });
  }
});

test('a large sheet fails to draw: the error shows, no file or hidden sheet remains, a retry writes the picture', async ({
  page,
}) => {
  await seedProjects(page, [
    {
      folder: 'large',
      id: 'prj_large001',
      name: 'Large',
      schemas: [
        {
          id: 'sch_limit001',
          file: 'schemas/limit.json',
          name: 'Limit',
          text: sheetText(CASES[0]!.sheet),
        },
      ],
    },
  ]);
  await openSeeded(page, 'Large', 'Limit');

  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toDataURL;

    HTMLCanvasElement.prototype.toDataURL = function () {
      HTMLCanvasElement.prototype.toDataURL = real;

      return 'data:,';
    };
  });

  await openExportDialog(page);
  await byTestId(page, 'export-format-png').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-error')).toBeVisible({ timeout: 30_000 });
  await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
  expect(await writtenFiles(page, '.png')).toHaveLength(0);
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
  await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
  const files = await writtenFiles(page, '.png');

  expect(files).toHaveLength(1);
  expect(files[0]!.bytes.length).toBeGreaterThan(1000);
});
