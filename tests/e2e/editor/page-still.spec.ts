// SSD-901 (тестер): страница экрана проекта стоит на месте. S-1 о левой колонке и правой панели, S-6 о списке проектов;
// вид контрактов: contracts/ssd901-page-still.spec.ts. Ожидания из FR-1 и AC-3, не из кода.
import { expect, test, type Page } from '@playwright/test';
import {
  areaToEnd,
  expectAreaScrolls,
  expectPageStill,
  expectWhole,
  placeOf,
  wheelDown,
} from '@tests/e2e/contracts/support/page-still';
import { AUTH_WORLD, openWorld } from '@tests/e2e/contracts/support/world';
import { SNAPSHOT_KEY, byTestId } from './support';

test.use({ locale: 'en-US' });

const VIEW = { width: 1280, height: 800 };

/** Проект с одной схемой получает ещё `more` её копий под именами S 0, S 1, … */
async function addSchemas(page: Page, more: number): Promise<void> {
  await page.evaluate(
    ([key, count]) => {
      interface Item {
        path: string;
        data?: string;
      }
      const snap = JSON.parse(sessionStorage.getItem(key)!) as { nodes: Item[] };
      const manifest = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
      const dir = manifest.path.slice(0, -'project.json'.length);
      const project = JSON.parse(atob(manifest.data!)) as {
        schemas: { id: string; name: string; file: string }[];
      };
      const record = project.schemas[0]!;
      const source = snap.nodes.find((node) => node.path === dir + record.file)!;

      for (let i = 0; i < count; i++) {
        const copy = {
          ...record,
          id: `sch_copy${i}`,
          name: `S ${i}`,
          file: `schemas/copy${i}.json`,
        };
        const doc = JSON.parse(atob(source.data!)) as Record<string, unknown>;

        project.schemas.push(copy);
        snap.nodes.push({
          ...source,
          path: dir + copy.file,
          data: btoa(JSON.stringify({ ...doc, id: copy.id, name: copy.name })),
        });
      }

      manifest.data = btoa(JSON.stringify(project));
      sessionStorage.setItem(key, JSON.stringify(snap));
    },
    [SNAPSHOT_KEY, more] as const,
  );
  await page.reload();
  await byTestId(page, 'project-row').first().click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(more + 1);
}

test('S-1 страница не выше и не шире окна: 100 схем в левой колонке, открыто переименование нижней', async ({
  page,
}) => {
  await openWorld(page, AUTH_WORLD, { viewport: VIEW });
  await addSchemas(page, 99);
  const last = byTestId(page, 'schema-item').last();

  await areaToEnd(last);
  await last.hover();
  await last.getByRole('button', { name: /Rename/ }).click();
  const field = page.getByRole('complementary').getByRole('textbox');

  await expect(field).toBeFocused();
  await expect(field).toHaveValue('S 98');
  const open = await placeOf(field);

  expectAreaScrolls(open);
  expect(open.area.top, 'колонка прокручена').toBeGreaterThan(100);
  await expectWhole(field);
  expectPageStill(open);
  await page.keyboard.press('End');
  await page.keyboard.type('z');
  await wheelDown(page, field, 8);
  await expect(field).toHaveValue('S 98z');
  expectPageStill(await placeOf(field));
});

test('S-1 страница не выше и не шире окна: правая панель узла с 200 связями', async ({ page }) => {
  const edges = Array.from({ length: 200 }, (_, i) => ({
    id: `e${i}`,
    type: 'http',
    from: 'n_web',
    to: 'n_auth',
  }));

  await openWorld(page, { ...AUTH_WORLD, edges, contracts: null }, { viewport: VIEW });
  await byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }).click();
  const rows = byTestId(page, 'inspector-edge-row');

  await expect(rows).toHaveCount(200);
  const start = await placeOf(rows.first());

  expectAreaScrolls(start);
  expectPageStill(start);
  const end = await areaToEnd(rows.first());

  expect(end.area.top).toBeGreaterThan(start.area.top);
  await expectWhole(rows.last());
  await wheelDown(page, byTestId(page, 'inspector'), 4);
  expectPageStill(await placeOf(rows.first()));
});

test('S-6 список из 16 проектов по-прежнему прокручивается страницей', async ({ page }) => {
  await page.setViewportSize(VIEW);
  await page.goto('/?storage=session');

  for (let i = 0; i < 16; i++) {
    await byTestId(page, 'create-project').click();
    await page.getByRole('dialog').locator('input').fill(`P${i}`);
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
    await byTestId(page, 'btn-back').click();
    await expect(byTestId(page, 'project-row')).toHaveCount(i + 1);
  }

  const root = byTestId(page, 'projects-root');

  await expect(root).not.toBeInViewport();
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(root).toBeInViewport({ ratio: 1 });
});
