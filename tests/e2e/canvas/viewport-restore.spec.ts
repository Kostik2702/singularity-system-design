// SSD-478 CT-T5: S-01.6 — вид листа после возврата из контрактов совпадает с прежним до 1 px (x, y, масштаб),
// выделение — связь выборки, и между показом листа и финальным видом нет промежуточного кадра с вписыванием (fitView).
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
  viewOf,
} from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

async function zoomTo(page: Page, atLeast: number): Promise<void> {
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });

  for (let i = 0; i < 10 && (await viewOf(page)).zoom < atLeast; i++) {
    await zoomIn.click();
  }
}

async function pan(page: Page, dx: number, dy: number): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const x = canvasBox.x + canvasBox.width - 120;
  const y = canvasBox.y + canvasBox.height - 80; // пустое место листа

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test.describe('вид листа после возврата', () => {
  test('S-01.6 масштаб и сдвиг совпадают до 1 px, связь выделена, нет кадра с fitView', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await zoomTo(page, 1.5);
    await pan(page, -60, -35);
    const before = await viewOf(page);

    expect(before.zoom, 'масштаб изменён (не 100 %)').toBeGreaterThan(1.4);
    await selectEdge(page, 'Web App', 'Auth Service');
    const selectedBefore = await viewOf(page);

    expect(selectedBefore.x).toBeCloseTo(before.x, 0);
    await enterContracts(page);
    await expect(page.locator('.react-flow')).toHaveCount(0);

    // наблюдатель за transform области просмотра живёт на документе и переживёт пересоздание листа
    await page.evaluate(() => {
      const testWindow = window as unknown as { __viewports: string[] };

      testWindow.__viewports = [];
      const seen = () => {
        const element = document.querySelector('.react-flow__viewport') as HTMLElement | null;

        if (element) {
          const transform = element.style.transform;

          if (testWindow.__viewports[testWindow.__viewports.length - 1] !== transform) {
            testWindow.__viewports.push(transform);
          }
        }
      };

      new MutationObserver(seen).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style'],
      });
    });
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    const after = await viewOf(page);

    expect(Math.abs(after.x - before.x), 'x').toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y), 'y').toBeLessThanOrEqual(1);
    expect(Math.abs(after.zoom - before.zoom), 'масштаб').toBeLessThan(0.005);
    const seen = await page.evaluate(
      () => (window as unknown as { __viewports: string[] }).__viewports,
    );

    expect(seen.length, 'контроль: наблюдатель увидел появление листа').toBeGreaterThan(0);

    // каждый кадр листа уже в прежнем виде: промежуточного fitView нет
    for (const transform of seen) {
      const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\((-?[\d.]+)\)/.exec(
        transform,
      )!;

      expect(Math.abs(Number(match[1]) - before.x), `кадр ${transform}: x`).toBeLessThanOrEqual(1);
      expect(Math.abs(Number(match[2]) - before.y), `кадр ${transform}: y`).toBeLessThanOrEqual(1);
      expect(Math.abs(Number(match[3]) - before.zoom), `кадр ${transform}: масштаб`).toBeLessThan(
        0.005,
      );
    }

    // выделение и панель
    await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveCount(1);
    await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveAttribute(
      'data-edge-id',
      'e_web_auth',
    );
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });

  test('S-01.6 негатив: без входа в контракты вид листа не меняется от переключения выделения', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await zoomTo(page, 1.5);
    const before = await viewOf(page);

    await selectEdge(page, 'Web App', 'Auth Service');
    const after = await viewOf(page);

    expect(after).toEqual(before);
  });
});
