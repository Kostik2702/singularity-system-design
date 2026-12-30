// See docs/code/testing.md, "tests/e2e/export: layout of the export window".
import { expect, test } from '@playwright/test';
import {
  boxOf,
  openExportDialog,
  openSeeded,
  schemaText,
  seedProjects,
  byTestId,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

// The project folder sets the default export path: "<project folder>/export".
const LONG_FOLDER = `${'very-long-project-folder-segment-'.repeat(6)}end`;

const PROJECTS: SeedProject[] = [
  {
    folder: 'short',
    id: 'prj_short01',
    name: 'Short',
    schemas: [
      {
        id: 'sch_short01',
        file: 'schemas/main.json',
        name: 'Схема',
        text: schemaText({ id: 'sch_short01', name: 'Схема' }),
      },
    ],
  },
  {
    folder: LONG_FOLDER,
    id: 'prj_long001',
    name: 'Long',
    schemas: [
      {
        id: 'sch_long001',
        file: 'schemas/main.json',
        name: 'Схема',
        text: schemaText({ id: 'sch_long001', name: 'Схема' }),
      },
    ],
  },
];

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
});

test.describe('Окно экспорта: вёрстка', () => {
  test('панель шириной 600 px при окне 1440×900', async ({ page }) => {
    await openSeeded(page, 'Short', 'Схема');
    await openExportDialog(page);
    expect(page.viewportSize()).toEqual({ width: 1440, height: 900 });
    const panel = await boxOf(byTestId(page, 'export-panel'));

    expect(panel.width).toBeCloseTo(600, 0);
    // control: the marker is on the panel and not on a part of it, so both the window content and the folder row are
    // inside
    await expect(
      byTestId(page, 'export-panel').getByTestId('export-destination-row'),
    ).toBeVisible();
    await expect(byTestId(page, 'export-panel').getByTestId('export-run')).toBeVisible();
  });

  test('путь папки и кнопка выбора стоят в одной строке, кнопка справа', async ({ page }) => {
    await openSeeded(page, 'Short', 'Схема');
    await openExportDialog(page);
    const row = await boxOf(byTestId(page, 'export-destination-row'));
    const folder = await boxOf(byTestId(page, 'export-folder'));
    const button = await boxOf(byTestId(page, 'export-choose-folder'));

    expect(folder.height, 'контроль: путь короткий, в одну строку').toBeLessThan(row.height + 1);
    // the frames of the path and the button overlap vertically: the button did not drop below the path
    expect(button.y).toBeLessThan(folder.y + folder.height);
    expect(folder.y).toBeLessThan(button.y + button.height);
    // horizontally the button is wholly right of the path
    expect(button.x).toBeGreaterThanOrEqual(folder.x + folder.width - 0.5);

    // both frames lie inside the row
    for (const box of [folder, button]) {
      expect(box.y).toBeGreaterThanOrEqual(row.y - 0.5);
      expect(box.y + box.height).toBeLessThanOrEqual(row.y + row.height + 0.5);
    }
  });

  test('длинный путь: кнопка остаётся в строке и целиком внутри панели, прокрутки нет', async ({
    page,
  }) => {
    await openSeeded(page, 'Long', 'Схема');
    await openExportDialog(page);
    const folderElement = byTestId(page, 'export-folder');

    await expect(folderElement).toContainText(LONG_FOLDER);
    const panel = await boxOf(byTestId(page, 'export-panel'));
    const row = await boxOf(byTestId(page, 'export-destination-row'));
    const folder = await boxOf(folderElement);
    const button = await boxOf(byTestId(page, 'export-choose-folder'));
    // control: the path is really long and wraps onto several lines
    const lineHeight = await folderElement.evaluate((element) =>
      parseFloat(getComputedStyle(element).lineHeight),
    );

    expect(folder.height, 'контроль: путь занял больше одной строки').toBeGreaterThan(
      lineHeight * 1.5,
    );
    // the button is in the same row: the frames overlap vertically, horizontally the button is right of the path
    expect(button.y).toBeLessThan(folder.y + folder.height);
    expect(folder.y).toBeLessThan(button.y + button.height);
    expect(button.x).toBeGreaterThanOrEqual(folder.x + folder.width - 0.5);
    // and wholly inside the row and the panel
    expect(button.x + button.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    expect(button.x + button.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    expect(folder.x + folder.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    // no horizontal scroll of the panel
    const overflow = await byTestId(page, 'export-panel').evaluate((element) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));

    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
  });

  test('окно шириной 500 px: панель не шире окна', async ({ page }) => {
    await openSeeded(page, 'Short', 'Схема');
    await page.setViewportSize({ width: 500, height: 900 });
    await openExportDialog(page);
    const panel = await boxOf(byTestId(page, 'export-panel'));

    expect(panel.width).toBeLessThanOrEqual(500);
    expect(panel.x).toBeGreaterThanOrEqual(-0.5);
    expect(panel.x + panel.width).toBeLessThanOrEqual(500.5);
    // control: the window is narrower than 600 px, so the limit did take effect
    expect(panel.width).toBeLessThan(600);
  });
});
