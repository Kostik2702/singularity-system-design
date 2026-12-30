// See docs/code/testing.md, "tests/e2e/export: theme of the PNG".
import { expect, test, type Page } from '@playwright/test';
import type { ThemeChoice, RgbColor } from '@tests/e2e/shared/types';
import { themeAttribute } from '@tests/e2e/projects/support';
import {
  openSeeded,
  runExport,
  schemaText,
  seedProjects,
  byTestId,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

const CANVAS: Record<ThemeChoice, RgbColor> = {
  light: [0xee, 0xf0, 0xf3],
  dark: [0x1a, 0x1d, 0x22],
};
const GRID: Record<ThemeChoice, RgbColor> = { light: [0xc3, 0xc9, 0xd2], dark: [0x34, 0x3a, 0x44] };
const RADIO: Record<ThemeChoice | 'system', string> = {
  dark: 'Тёмная',
  light: 'Светлая',
  system: 'Как в системе',
};
const CHANNEL_TOLERANCE = 2;

const PROJECTS: SeedProject[] = [
  {
    folder: 'theme',
    id: 'prj_theme01',
    name: 'Theme',
    schemas: [
      {
        id: 'sch_theme01',
        file: 'schemas/main.json',
        name: 'Лист',
        text: schemaText({
          id: 'sch_theme01',
          name: 'Лист',
          nodes: [{ id: 'n1', type: 'service', name: 'Service' }],
        }),
      },
    ],
  },
];

interface Analysis {
  width: number;
  height: number;
  corner: RgbColor;
  /** The other three corners: top right, bottom left, bottom right. */
  otherCorners: RgbColor[];
  darkShare: number;
  /** Pixels of the top left corner (no nodes there) clearly unlike the sheet colour: grid dots. */
  gridInk: number;
  /** The pixel of that corner farthest from the sheet colour: the centre of a grid dot, its colour. */
  gridDot: RgbColor;
  /** Pixels of the bottom right corner (the title block band) clearly unlike the sheet colour. */
  stampInk: number;
  /** Pixels of the band left of the title block (the sheet margin): the control, there is no block there. */
  controlInk: number;
}

/** Decodes the PNG in the page and counts the numbers the theme is checked by. */
async function analyse(page: Page, bytes: number[], canvas: RgbColor): Promise<Analysis> {
  return page.evaluate(
    async ([data, cssVariables]) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
      const element = document.createElement('canvas');

      element.width = bmp.width;
      element.height = bmp.height;
      const context = element.getContext('2d')!;

      context.drawImage(bmp, 0, 0);
      const { width, height } = bmp;
      const px = context.getImageData(0, 0, width, height).data;
      const near = (i: number, ref: number[], tolerance: number) =>
        Math.abs(px[i]! - ref[0]!) <= tolerance &&
        Math.abs(px[i + 1]! - ref[1]!) <= tolerance &&
        Math.abs(px[i + 2]! - ref[2]!) <= tolerance;
      let dark = 0;

      for (let i = 0; i < px.length; i += 4) {
        const luma = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;

        if (luma < 64) {
          dark += 1;
        }
      }

      // The title block: the bottom 112 css px of the sheet (28 * 4), at pixelRatio 2 that is 224 px, the right third.
      const inkIn = ({
        left,
        top,
        right,
        bottom,
      }: {
        left: number;
        top: number;
        right: number;
        bottom: number;
      }) => {
        let count = 0;

        for (let y = top; y < bottom; y += 1) {
          for (let x = left; x < right; x += 1) {
            const i = (y * width + x) * 4;

            if (!near(i, cssVariables!, 12)) {
              count += 1;
            }
          }
        }

        return count;
      };

      let far = -1;
      let gridDot: number[] = [];

      for (let y = 0; y < 100; y += 1) {
        for (let x = 0; x < 100; x += 1) {
          const i = (y * width + x) * 4;
          const distance =
            Math.abs(px[i]! - cssVariables![0]!) +
            Math.abs(px[i + 1]! - cssVariables![1]!) +
            Math.abs(px[i + 2]! - cssVariables![2]!);

          if (distance > far) {
            far = distance;
            gridDot = [px[i]!, px[i + 1]!, px[i + 2]!];
          }
        }
      }

      const band = 224;
      const stampLeft = Math.floor((width * 2) / 3);

      return {
        width,
        height,
        corner: [px[0]!, px[1]!, px[2]!] as RgbColor,
        otherCorners: [
          [width - 1, 0],
          [0, height - 1],
          [width - 1, height - 1],
        ].map(([x, y]) => {
          const i = (y! * width + x!) * 4;

          return [px[i]!, px[i + 1]!, px[i + 2]!] as RgbColor;
        }),
        darkShare: dark / (width * height),
        gridInk: inkIn({ left: 0, top: 0, right: 100, bottom: 100 }),
        gridDot: gridDot as RgbColor,
        stampInk: inkIn({ left: stampLeft, top: height - band, right: width, bottom: height }),
        controlInk: inkIn({ left: 0, top: height - 20, right: 20, bottom: height }),
      };
    },
    [bytes, canvas] as const,
  );
}

async function setTheme(page: Page, theme: ThemeChoice | 'system'): Promise<void> {
  await byTestId(page, 'btn-settings').click();
  await expect(byTestId(page, 'settings-dialog')).toBeVisible();
  await byTestId(page, 'settings-theme')
    .getByRole('radio', { name: RADIO[theme], exact: true })
    .click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}

async function exportPng(page: Page): Promise<number[]> {
  await runExport(page, 'Текущая схема', 'png');
  const files = await writtenFiles(page, '.png');

  expect(files).toHaveLength(1);

  return files[0]!.bytes;
}

function liveCanvas(page: Page) {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--color-canvas').trim(),
  );
}

function liveGrid(page: Page) {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--color-grid').trim(),
  );
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
});

function expectRgb(actual: RgbColor, expected: RgbColor, what: string): void {
  for (let i = 0; i < 3; i += 1) {
    expect(
      Math.abs(actual[i]! - expected[i]!),
      `${what}, канал ${i}: ${actual} против ${expected}`,
    ).toBeLessThanOrEqual(CHANNEL_TOLERANCE);
  }
}

function expectCorners(png: Analysis, canvas: RgbColor): void {
  expectRgb(png.corner, canvas, 'левый верхний пиксель');
  png.otherCorners.forEach((color, index) => expectRgb(color, canvas, `угол ${index + 2}`));
}

function expectGridDots(png: Analysis, mode: ThemeChoice): void {
  // the grid is there: a corner without nodes has dots, and their colour is --color-grid of the theme, as on screen
  expect(png.gridInk, 'точки сетки в левом верхнем углу').toBeGreaterThan(0);
  expectRgb(png.gridDot, GRID[mode], 'цвет точки сетки');
}

async function expectLiveGridUntouched(page: Page): Promise<void> {
  const dots = await page.evaluate(() =>
    [...document.querySelectorAll<SVGElement>('.react-flow pattern circle')].map(
      (element) => element.getAttribute('style') ?? '',
    ),
  );

  expect(dots.length, 'контроль: кружок сетки в живом холсте найден').toBeGreaterThan(0);
  dots.forEach((dot) =>
    expect(dot, 'инлайн-стиль кружка после экспорта').not.toMatch(/fill|stroke/),
  );
}

test.describe('PNG-экспорт повторяет тему приложения', () => {
  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: угол картинки — цвет листа темы, сетка и штамп на месте`, async ({ page }) => {
      await openSeeded(page, 'Theme', 'Лист');
      await setTheme(page, mode);
      expect(await themeAttribute(page), 'тема применена к документу').toBe(mode);
      const other: ThemeChoice = mode === 'light' ? 'dark' : 'light';
      const png = await analyse(page, await exportPng(page), CANVAS[mode]);

      expectCorners(png, CANVAS[mode]);
      // control: the expectation differs from the sheet colour of the other theme, so the check tells the themes apart
      expect(Math.abs(CANVAS[mode][0] - CANVAS[other][0])).toBeGreaterThan(60);
      expect(await liveCanvas(page), 'живая переменная темы совпадает с ожиданием').toBe(
        mode === 'light' ? '#eef0f3' : '#1a1d22',
      );

      if (mode === 'light') {
        expect(png.darkShare, 'доля тёмных пикселей').toBeLessThanOrEqual(0.1);
      } else {
        expect(png.darkShare, 'контроль: в тёмной теме тёмных много').toBeGreaterThan(0.5);
      }

      expectGridDots(png, mode);
      // control: the expectation differs from black and from the grid of the other theme, so the check tells them apart
      expect(Math.max(...GRID[mode]), 'сетка не чёрная').toBeGreaterThan(40);
      expect(Math.abs(GRID[mode][0] - GRID[other][0])).toBeGreaterThan(60);
      expect(await liveGrid(page), 'живая переменная сетки совпадает с ожиданием').toBe(
        mode === 'light' ? '#c3c9d2' : '#343a44',
      );
      // the capture works on an off-screen sheet and leaves the live canvas with no inline fill; control: circles are
      // found
      await expectLiveGridUntouched(page);
      expect(png.stampInk, 'штамп в правом нижнем углу').toBeGreaterThan(0);
      expect(png.controlInk, 'контроль: в левом нижнем углу листа пусто').toBe(0);
    });
  }

  test('смена темы между экспортами меняет картинку (не залипает первая)', async ({ page }) => {
    await openSeeded(page, 'Theme', 'Лист');
    await setTheme(page, 'light');
    const first = await analyse(page, await exportPng(page), CANVAS.light);

    await setTheme(page, 'dark');
    // the second export adds a second file to the same storage; the last one by writing order is taken
    await runExport(page, 'Текущая схема', 'png');
    const files = await writtenFiles(page, '.png');
    const second = await analyse(page, files[files.length - 1]!.bytes, CANVAS.dark);

    expectRgb(first.corner, CANVAS.light, 'первый экспорт, светлая тема');
    expectRgb(second.corner, CANVAS.dark, 'второй экспорт, тёмная тема');
    // the dots of the second export are the dark grid, not the fill stuck from the first capture
    expectRgb(first.gridDot, GRID.light, 'первый экспорт, точка сетки');
    expectRgb(second.gridDot, GRID.dark, 'второй экспорт, точка сетки');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`«Как в системе» при prefers-color-scheme: ${scheme} — картинка ${scheme === 'light' ? 'светлая' : 'тёмная'}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openSeeded(page, 'Theme', 'Лист');
      await setTheme(page, 'system');
      expect(await themeAttribute(page), 'система разрешилась в тему').toBe(scheme);
      const png = await analyse(page, await exportPng(page), CANVAS[scheme]);

      expectRgb(png.corner, CANVAS[scheme], 'левый верхний пиксель');

      if (scheme === 'light') {
        expect(png.darkShare).toBeLessThanOrEqual(0.1);
      }

      expect(png.gridInk, 'точки сетки').toBeGreaterThan(0);
    });
  }
});
