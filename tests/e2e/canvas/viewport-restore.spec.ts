// See docs/code/testing.md, "tests/e2e/canvas: view of the sheet after contracts".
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

type View = Awaited<ReturnType<typeof viewOf>>;

async function zoomTo(page: Page, atLeast: number): Promise<void> {
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });

  for (let i = 0; i < 10; i++) {
    const { zoom } = await viewOf(page);

    if (zoom >= atLeast) {
      break;
    }

    await zoomIn.click();
  }
}

async function pan(page: Page, dx: number, dy: number): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const x = canvasBox.x + canvasBox.width - 120;
  const y = canvasBox.y + canvasBox.height - 80; // An empty place of the sheet

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

async function watchViewports(page: Page): Promise<void> {
  // The observer of the viewport transform lives on the document and survives the sheet being created anew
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
}

function expectSameView(after: View, before: View): void {
  expect(Math.abs(after.x - before.x), 'x').toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - before.y), 'y').toBeLessThanOrEqual(1);
  expect(Math.abs(after.zoom - before.zoom), 'zoom').toBeLessThan(0.005);
}

function expectFramesAt(seen: string[], before: View): void {
  // Every frame of the sheet already has the former view: there is no fitView in between
  for (const transform of seen) {
    const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\((-?[\d.]+)\)/.exec(
      transform,
    )!;

    expect(Math.abs(Number(match[1]) - before.x), `frame ${transform}: x`).toBeLessThanOrEqual(1);
    expect(Math.abs(Number(match[2]) - before.y), `frame ${transform}: y`).toBeLessThanOrEqual(1);
    expect(Math.abs(Number(match[3]) - before.zoom), `frame ${transform}: zoom`).toBeLessThan(
      0.005,
    );
  }
}

test.describe('the sheet view after returning', () => {
  test('zoom and offset match within 1 px, the edge is selected, no frame with fitView', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD);
    await zoomTo(page, 1.5);
    await pan(page, -60, -35);
    const before = await viewOf(page);

    expect(before.zoom, 'the zoom is changed (not 100 %)').toBeGreaterThan(1.4);
    await selectEdge(page, 'Web App', 'Auth Service');
    const selectedBefore = await viewOf(page);

    expect(selectedBefore.x).toBeCloseTo(before.x, 0);
    await enterContracts(page);
    await expect(page.locator('.react-flow')).toHaveCount(0);

    await watchViewports(page);
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    const after = await viewOf(page);

    expectSameView(after, before);
    const seen = await page.evaluate(
      () => (window as unknown as { __viewports: string[] }).__viewports,
    );

    expect(seen.length, 'control: the observer saw the sheet appear').toBeGreaterThan(0);

    expectFramesAt(seen, before);

    // The selection and the panel
    await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveCount(1);
    await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveAttribute(
      'data-edge-id',
      'e_web_auth',
    );
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });

  test('negative: without entering contracts, switching the selection does not change the sheet view', async ({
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
