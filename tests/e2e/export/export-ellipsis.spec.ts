// SSD-393 (UX-06): у обрезанного имени узла в картинке экспорта есть «…» во второй строке, как на листе.
// Проверка двойная: (1) SVG вставляется в страницу, и у каждой обрезанной подписи вычисленный display = -webkit-box
// (без него «…» не рисуется); (2) PNG — правый край второй строки имени из «W» не несёт чернил в верхней половине строки
// (там должен стоять «…», у которого чернила только у базовой линии), контроль — первая строка и короткое имя.
import { writeFileSync, mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  runExport,
  schemaText,
  seedProjects,
  byTestId,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

const OUT = process.env.ELLIPSIS_OUT;
const LONG_NOSPACE = 'W'.repeat(70);
const LONG_WORDS = Array.from({ length: 12 }, () => 'Wwwwww').join(' ');
const NOTE_TEXT = Array.from({ length: 12 }, (_, i) => `строка${i} слово слово слово`).join(' ');

const PROJECTS: SeedProject[] = [
  {
    folder: 'ell',
    id: 'prj_ell0001',
    name: 'Ell',
    schemas: [
      {
        id: 'sch_ell0001',
        file: 'schemas/main.json',
        name: 'Лист',
        text: schemaText({
          id: 'sch_ell0001',
          name: 'Лист',
          nodes: [
            { id: 'n1', type: 'service', name: LONG_NOSPACE },
            { id: 'n2', type: 'service', name: LONG_WORDS },
            { id: 'n3', type: 'service', name: 'Short' },
            { id: 'n4', type: 'note', name: NOTE_TEXT },
          ],
        }),
      },
    ],
  },
];

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await byTestId(page, 'btn-settings').click();
  await expect(byTestId(page, 'settings-dialog')).toBeVisible();
  await byTestId(page, 'settings-theme')
    .getByRole('radio', { name: theme === 'dark' ? 'Тёмная' : 'Светлая', exact: true })
    .click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
});

for (const mode of ['dark', 'light'] as const) {
  test(`${mode}: SVG — в картинке у обрезанного имени «…» во второй строке`, async ({ page }) => {
    await openSeeded(page, 'Ell', 'Лист');
    await setTheme(page, mode);
    await runExport(page, 'Текущая схема', 'svg');
    const files = await writtenFiles(page, '.svg');

    expect(files).toHaveLength(1);
    const svg = asText(files[0]!);

    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(`${OUT}/export-${mode}.svg`, svg);
    }

    expect(svg, 'правило в <style> картинки').toContain('-webkit-line-clamp');
    // шрифты встроены, как раньше (fontEmbedCSS теперь собираем сами): без @font-face картинка рисует запасной шрифт
    expect(svg, 'шрифты встроены в SVG').toMatch(/@font-face[^}]*IBM Plex Sans/);
    const measured = await page.evaluate(async (source) => {
      const image = new Image();

      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
      await image.decode();
      const element = document.createElement('canvas');

      element.width = image.naturalWidth * 2;
      element.height = image.naturalHeight * 2;
      const context = element.getContext('2d')!;

      context.scale(2, 2);
      context.drawImage(image, 0, 0);
      const width = element.width;
      const px = context.getImageData(0, 0, width, element.height).data;
      const at = (x: number, y: number) => (y * width + x) * 4;
      const ref = at(650, 181);
      const countPixels = (x0: number, y0: number, x1: number, y1: number) => {
        let count = 0;

        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const i = at(x, y);
            const distance =
              Math.abs(px[i]! - px[ref]!) +
              Math.abs(px[i + 1]! - px[ref + 1]!) +
              Math.abs(px[i + 2]! - px[ref + 2]!);

            if (distance > 90) {
              count += 1;
            }
          }
        }

        return count;
      };

      return {
        line1Top: countPixels(596, 134, 640, 156),
        line2Top: countPixels(608, 176, 640, 190),
        line2Base: countPixels(608, 192, 640, 202),
      };
    }, svg);

    console.log('SVGINK', mode, JSON.stringify(measured));
    expect(
      measured.line1Top,
      'контроль: у первой строки справа есть чернила букв «W»',
    ).toBeGreaterThan(50);
    expect(measured.line2Base, '«…» стоит у базовой линии второй строки').toBeGreaterThan(20);
    expect(measured.line2Top, 'над «…» во второй строке чернил нет').toBeLessThan(25);
  });

  test(`${mode}: PNG — правый край второй строки обрезанного имени без «шапок» букв (там «…»)`, async ({
    page,
  }) => {
    await openSeeded(page, 'Ell', 'Лист');
    await setTheme(page, mode);
    await runExport(page, 'Текущая схема', 'png');
    const files = await writtenFiles(page, '.png');

    expect(files).toHaveLength(1);
    const bytes = files[0]!.bytes;

    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(`${OUT}/export-${mode}.png`, Buffer.from(bytes));
    }

    const measured = await page.evaluate(async (data) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
      const element = document.createElement('canvas');

      element.width = bmp.width;
      element.height = bmp.height;
      const context = element.getContext('2d')!;

      context.drawImage(bmp, 0, 0);

      return ink(context.getImageData(0, 0, bmp.width, bmp.height), bmp.width);

      function ink(image: ImageData, width: number) {
        const px = image.data;
        const at = (x: number, y: number) => (y * width + x) * 4;
        const ref = at(650, 181); // заливка узла справа от подписи
        const countPixels = (x0: number, y0: number, x1: number, y1: number) => {
          let count = 0;

          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const i = at(x, y);
              const distance =
                Math.abs(px[i]! - px[ref]!) +
                Math.abs(px[i + 1]! - px[ref + 1]!) +
                Math.abs(px[i + 2]! - px[ref + 2]!);

              if (distance > 90) {
                count += 1;
              }
            }
          }

          return count;
        };

        // подпись узла n1: строка 1 — y 130..166, строка 2 — y 172..208 (px картинки, pixelRatio 2); правый край x 596..640
        return {
          line1Top: countPixels(596, 134, 640, 156),
          line2Top: countPixels(608, 176, 640, 190),
          line2Base: countPixels(608, 192, 640, 202),
        };
      }
    }, bytes);

    console.log('INK', mode, JSON.stringify(measured));
    expect(
      measured.line1Top,
      'контроль: у первой строки справа есть чернила букв «W»',
    ).toBeGreaterThan(50);
    expect(measured.line2Base, '«…» стоит у базовой линии второй строки').toBeGreaterThan(20);
    expect(
      measured.line2Top,
      'над «…» во второй строке чернил нет — букву не режет край',
    ).toBeLessThan(25);
  });
}
