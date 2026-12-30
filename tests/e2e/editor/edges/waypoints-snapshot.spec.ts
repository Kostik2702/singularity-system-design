import { expect, test, type Page } from '@playwright/test';
import { edges, openEmptySheet, replaceEmptySheet, byTestId } from '@tests/e2e/editor/support';

// A link with bends on the sheet: rounded polyline and the bend handles of a selected link. Pixels are compared with
// the
// baseline on macOS only, where the baselines were taken (as for the design system gallery).
const PIXEL_SKIP_REASON =
  'сравнение пикселей с эталоном только на macOS (darwin): эталоны сняты на darwin, на других платформах рендеринг отличается';

test.use({ locale: 'en-US' });

const SHEET = {
  formatVersion: 1,
  kind: 'architecture',
  nodes: [
    { id: 'n_a', type: 'service', name: 'Alpha' },
    { id: 'n_b', type: 'database', name: 'Beta' },
  ],
  edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
  layout: {
    nodes: { n_a: { x: 96, y: 120 }, n_b: { x: 576, y: 360 } },
    edges: {
      e_1: {
        waypoints: [
          { x: 336, y: 96 },
          { x: 408, y: 288 },
          { x: 480, y: 288 },
        ],
      },
    },
  },
};

async function openBent(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  await replaceEmptySheet(page, JSON.stringify(SHEET));
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(1);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(2);
}

// The title block with the modification date is masked: the date changes daily
function options(page: Page) {
  return {
    animations: 'disabled' as const,
    caret: 'hide' as const,
    mask: [byTestId(page, 'title-block')],
  };
}

test.describe('sheet screenshot: an edge with bends', () => {
  test('an edge not selected: the polyline with rounded corners matches the reference', async ({
    page,
  }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openBent(page);
    await page.mouse.move(2, 2);
    await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(0);
    await expect(byTestId(page, 'canvas')).toHaveScreenshot(
      'edge-waypoints-plain.png',
      options(page),
    );
  });

  test('the edge selected: the handles of three bends are there and match the reference', async ({
    page,
  }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openBent(page);
    // Select the link by clicking its line: the middle of the first segment from the node to the first bend
    const at = await edges(page)
      .first()
      .locator('.react-flow__edge-path')
      .first()
      .evaluate((element) => {
        const path = element as unknown as SVGPathElement;
        const matrix = path.getScreenCTM()!;
        const point = path.getPointAtLength(path.getTotalLength() * 0.5);

        return {
          x: point.x * matrix.a + point.y * matrix.c + matrix.e,
          y: point.x * matrix.b + point.y * matrix.d + matrix.f,
        };
      });

    await page.mouse.click(at.x, at.y);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(3);
    await page.mouse.move(2, 2);
    await expect(byTestId(page, 'canvas')).toHaveScreenshot(
      'edge-waypoints-selected.png',
      options(page),
    );
  });

  test('control: a screenshot with bends is not accepted as the reference of an edge without them', async ({
    page,
  }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openBent(page);
    await page.mouse.move(2, 2);
    // The baseline of the selected link with handles differs from the sheet without a selection
    await expect(byTestId(page, 'canvas')).not.toHaveScreenshot(
      'edge-waypoints-selected.png',
      options(page),
    );
  });
});
