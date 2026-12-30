// See docs/code/testing.md, "tests/e2e/export: ellipsis of a cut name".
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

/** Ink at the right edge of the label, in the SVG drawn twice as large or in the written PNG. */
async function measureEllipsis(page: Page, source: { svg?: string; png?: number[] }) {
  return page.evaluate(async ({ svg, png }) => {
    const element = document.createElement('canvas');
    const context = element.getContext('2d')!;

    if (png) {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(png)], { type: 'image/png' }));

      element.width = bmp.width;
      element.height = bmp.height;
      context.drawImage(bmp, 0, 0);
    } else {
      const image = new Image();

      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg!)}`;
      await image.decode();
      element.width = image.naturalWidth * 2;
      element.height = image.naturalHeight * 2;
      context.scale(2, 2);
      context.drawImage(image, 0, 0);
    }

    const width = element.width;
    const px = context.getImageData(0, 0, width, element.height).data;
    const at = (x: number, y: number) => (y * width + x) * 4;
    const ref = at(650, 181); // The fill of the node right of the label
    const countPixels = (area: { left: number; top: number; right: number; bottom: number }) => {
      let count = 0;

      for (let y = area.top; y < area.bottom; y += 1) {
        for (let x = area.left; x < area.right; x += 1) {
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

    // The label of node n1: line 1 is y 130..166, line 2 is y 172..208 (picture px, pixelRatio 2); right edge x
    // 596..640
    return {
      line1Top: countPixels({ left: 596, top: 134, right: 640, bottom: 156 }),
      line2Top: countPixels({ left: 608, top: 176, right: 640, bottom: 190 }),
      line2Base: countPixels({ left: 608, top: 192, right: 640, bottom: 202 }),
    };
  }, source);
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
});

for (const mode of ['dark', 'light'] as const) {
  test(`${mode}: SVG: in the picture a truncated name has "…" on the second line`, async ({
    page,
  }) => {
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

    expect(svg, "the rule is in the picture's <style>").toContain('-webkit-line-clamp');
    // Fonts are embedded (fontEmbedCSS is built by the application): without @font-face the picture draws a fallback
    // font
    expect(svg, 'the fonts are embedded in the SVG').toMatch(/@font-face[^}]*IBM Plex Sans/);
    const measured = await measureEllipsis(page, { svg });

    console.log('SVGINK', mode, JSON.stringify(measured));
    expect(
      measured.line1Top,
      'control: the first line has ink of the "W" letters on the right',
    ).toBeGreaterThan(50);
    expect(measured.line2Base, '"…" sits at the baseline of the second line').toBeGreaterThan(20);
    expect(measured.line2Top, 'there is no ink above "…" on the second line').toBeLessThan(25);
  });

  test(`${mode}: PNG: the right side of a truncated name's second line has no letter tops (it is "…")`, async ({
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

    const measured = await measureEllipsis(page, { png: bytes });

    console.log('INK', mode, JSON.stringify(measured));
    expect(
      measured.line1Top,
      'control: the first line has ink of the "W" letters on the right',
    ).toBeGreaterThan(50);
    expect(measured.line2Base, '"…" sits at the baseline of the second line').toBeGreaterThan(20);
    expect(
      measured.line2Top,
      'there is no ink above "…" on the second line: no letter is cut by the border',
    ).toBeLessThan(25);
  });
}
