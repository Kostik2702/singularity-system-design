// SSD-354 (UX-14): PNG-экспорт повторяет текущую тему приложения — светлая тема даёт светлый лист,
// тёмная — тёмный; сетка остаётся, лист со штампом. Ожидаемые цвета записаны руками по tokens.css
// (светлая: --color-canvas #eef0f3, --color-grid #c3c9d2; тёмная: #1a1d22, #343a44), а не взяты у кода.
// SSD-358: точки сетки в PNG — цвета --color-grid темы (±2 по каналу), как на экране, а не чёрные.
import { expect, test, type Page } from '@playwright/test';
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

type Rgb = [number, number, number];
type Mode = 'dark' | 'light';

const CANVAS: Record<Mode, Rgb> = { light: [0xee, 0xf0, 0xf3], dark: [0x1a, 0x1d, 0x22] };
const GRID: Record<Mode, Rgb> = { light: [0xc3, 0xc9, 0xd2], dark: [0x34, 0x3a, 0x44] };
const RADIO: Record<Mode | 'system', string> = {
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
  corner: Rgb;
  /** Остальные три угла: правый верхний, левый нижний, правый нижний. */
  otherCorners: Rgb[];
  darkShare: number;
  /** Пиксели в левом верхнем углу (там узлов нет), заметно отличные от цвета листа: точки сетки. */
  gridInk: number;
  /** Самый далёкий от цвета листа пиксель в том же углу: центр точки сетки, её цвет. */
  gridDot: Rgb;
  /** Пиксели правого нижнего угла (полоса штампа), заметно отличные от цвета листа. */
  stampInk: number;
  /** Пиксели в полосе штампа слева от штампа (поле листа): контроль, штампа там нет. */
  controlInk: number;
}

/** Декодирует PNG в странице и считает числа, по которым проверяется тема. */
async function analyse(page: Page, bytes: number[], canvas: Rgb): Promise<Analysis> {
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

      // Штамп: нижние 112 css-px листа (28 * 4) при pixelRatio 2 = 224 px, правая треть.
      const inkIn = (x0: number, y0: number, x1: number, y1: number) => {
        let count = 0;

        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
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
      const x0 = Math.floor((width * 2) / 3);

      return {
        width,
        height,
        corner: [px[0]!, px[1]!, px[2]!] as Rgb,
        otherCorners: [
          [width - 1, 0],
          [0, height - 1],
          [width - 1, height - 1],
        ].map(([x, y]) => {
          const i = (y! * width + x!) * 4;

          return [px[i]!, px[i + 1]!, px[i + 2]!] as Rgb;
        }),
        darkShare: dark / (width * height),
        gridInk: inkIn(0, 0, 100, 100),
        gridDot: gridDot as Rgb,
        stampInk: inkIn(x0, height - band, width, height),
        controlInk: inkIn(0, height - 20, 20, height),
      };
    },
    [bytes, canvas] as const,
  );
}

async function setTheme(page: Page, theme: Mode | 'system'): Promise<void> {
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

function attribute(page: Page) {
  return page.evaluate(() => document.documentElement.getAttribute('data-theme'));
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

function expectRgb(actual: Rgb, expected: Rgb, what: string): void {
  for (let i = 0; i < 3; i += 1) {
    expect(
      Math.abs(actual[i]! - expected[i]!),
      `${what}, канал ${i}: ${actual} против ${expected}`,
    ).toBeLessThanOrEqual(CHANNEL_TOLERANCE);
  }
}

test.describe('PNG-экспорт повторяет тему приложения', () => {
  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: угол картинки — цвет листа темы, сетка и штамп на месте`, async ({ page }) => {
      await openSeeded(page, 'Theme', 'Лист');
      await setTheme(page, mode);
      expect(await attribute(page), 'тема применена к документу').toBe(mode);
      const other: Mode = mode === 'light' ? 'dark' : 'light';
      const png = await analyse(page, await exportPng(page), CANVAS[mode]);

      expectRgb(png.corner, CANVAS[mode], 'левый верхний пиксель');
      png.otherCorners.forEach((color, index) =>
        expectRgb(color, CANVAS[mode], `угол ${index + 2}`),
      );
      // контроль: ожидание отличается от цвета листа другой темы, значит проверка различает темы
      expect(Math.abs(CANVAS[mode][0] - CANVAS[other][0])).toBeGreaterThan(60);
      expect(await liveCanvas(page), 'живая переменная темы совпадает с ожиданием').toBe(
        mode === 'light' ? '#eef0f3' : '#1a1d22',
      );

      if (mode === 'light') {
        expect(png.darkShare, 'доля тёмных пикселей').toBeLessThanOrEqual(0.1);
      } else {
        expect(png.darkShare, 'контроль: в тёмной теме тёмных много').toBeGreaterThan(0.5);
      }

      // Сетка есть: в углу без узлов есть точки, и их цвет — --color-grid темы, как на экране (SSD-358).
      expect(png.gridInk, 'точки сетки в левом верхнем углу').toBeGreaterThan(0);
      expectRgb(png.gridDot, GRID[mode], 'цвет точки сетки');
      // контроль: ожидание отличается от чёрного и от сетки другой темы, значит проверка их различает
      expect(Math.max(...GRID[mode]), 'сетка не чёрная').toBeGreaterThan(40);
      expect(Math.abs(GRID[mode][0] - GRID[other][0])).toBeGreaterThan(60);
      expect(await liveGrid(page), 'живая переменная сетки совпадает с ожиданием').toBe(
        mode === 'light' ? '#c3c9d2' : '#343a44',
      );
      // захват идёт по листу вне экрана: живой холст он не трогает, инлайн-заливки там нет; контроль — кружки найдены
      const dots = await page.evaluate(() =>
        [...document.querySelectorAll<SVGElement>('.react-flow pattern circle')].map(
          (element) => element.getAttribute('style') ?? '',
        ),
      );

      expect(dots.length, 'контроль: кружок сетки в живом холсте найден').toBeGreaterThan(0);
      dots.forEach((dot) =>
        expect(dot, 'инлайн-стиль кружка после экспорта').not.toMatch(/fill|stroke/),
      );
      expect(png.stampInk, 'штамп в правом нижнем углу').toBeGreaterThan(0);
      expect(png.controlInk, 'контроль: в левом нижнем углу листа пусто').toBe(0);
    });
  }

  test('смена темы между экспортами меняет картинку (не залипает первая)', async ({ page }) => {
    await openSeeded(page, 'Theme', 'Лист');
    await setTheme(page, 'light');
    const first = await analyse(page, await exportPng(page), CANVAS.light);

    await setTheme(page, 'dark');
    // второй экспорт добавляет второй файл в то же хранилище; берём последний по порядку записи
    await runExport(page, 'Текущая схема', 'png');
    const files = await writtenFiles(page, '.png');
    const second = await analyse(page, files[files.length - 1]!.bytes, CANVAS.dark);

    expectRgb(first.corner, CANVAS.light, 'первый экспорт, светлая тема');
    expectRgb(second.corner, CANVAS.dark, 'второй экспорт, тёмная тема');
    // точки второго экспорта — сетка тёмной темы, а не залипшая заливка первого захвата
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
      expect(await attribute(page), 'система разрешилась в тему').toBe(scheme);
      const png = await analyse(page, await exportPng(page), CANVAS[scheme]);

      expectRgb(png.corner, CANVAS[scheme], 'левый верхний пиксель');

      if (scheme === 'light') {
        expect(png.darkShare).toBeLessThanOrEqual(0.1);
      }

      expect(png.gridInk, 'точки сетки').toBeGreaterThan(0);
    });
  }
});
