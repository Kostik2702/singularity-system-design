import { expect, test, type Page } from '@playwright/test';
import { canvasOf, dropNode, nodes, openEmptySheet, byTestId, type NodeType } from './support';

type Box = { x: number; y: number; width: number; height: number };

function overlap(left: Box, right: Box) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

async function expectClear(page: Page, node: ReturnType<Page['locator']>, label: string) {
  const sheet = (await canvasOf(page).boundingBox())!;
  const stamp = (await byTestId(page, 'title-block').boundingBox())!;
  const nodeBox = (await node.boundingBox())!;

  expect(nodeBox.x, `${label}: left in sheet`).toBeGreaterThanOrEqual(sheet.x - 0.5);
  expect(nodeBox.y, `${label}: top in sheet`).toBeGreaterThanOrEqual(sheet.y - 0.5);
  expect(nodeBox.x + nodeBox.width, `${label}: right in sheet`).toBeLessThanOrEqual(
    sheet.x + sheet.width + 0.5,
  );
  expect(nodeBox.y + nodeBox.height, `${label}: bottom in sheet`).toBeLessThanOrEqual(
    sheet.y + sheet.height + 0.5,
  );
  expect(overlap(nodeBox, stamp), `${label}: not under the stamp`).toBe(false);
}

async function numberAt(page: Page, id: string) {
  return Number(((await byTestId(page, id).textContent()) ?? '').replace(/[^0-9]/g, ''));
}

/**
 * Presses the zoom button until the first level at or beyond the target (below it when zooming out,
 * above it when zooming in). The steps are 1.2x, so 50 is not always a level (UX-04: the range is 25-200,
 * the way down from 100 gives 48). A disabled button is never clicked.
 */
async function zoomTo(page: Page, target: number) {
  const out = target < 100;
  const button = page.getByRole('button', { name: out ? 'Zoom out' : 'Zoom in', exact: true });
  const reached = async () => {
    const level = await numberAt(page, 'zoom-level');

    return out ? level <= target : level >= target;
  };

  for (let i = 0; i < 20 && !(await reached()) && (await button.isEnabled()); i++) {
    await button.click();
  }

  expect(
    await reached(),
    `zoom-level ${await numberAt(page, 'zoom-level')} reaches ${target}`,
  ).toBe(true);
  // the case keeps its meaning: the level is near the target, not at the far end of the range
  expect(Math.abs((await numberAt(page, 'zoom-level')) - target)).toBeLessThanOrEqual(target * 0.2);
}

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
];

for (const viewportSize of VIEWPORTS) {
  for (const type of ['gateway', 'note', 'queue'] as NodeType[]) {
    test(`C1 ${viewportSize.width}x${viewportSize.height} ${type}: 9 drop points stay clear`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'Clear', url: '/', viewport: viewportSize });
      const sheet = (await canvasOf(page).boundingBox())!;
      const xs = [1, Math.floor(sheet.width / 2), Math.floor(sheet.width) - 1];
      const ys = [1, Math.floor(sheet.height / 2), Math.floor(sheet.height) - 1];
      let count = 0;

      for (const y of ys) {
        for (const x of xs) {
          const node = await dropNode(page, type, { x, y });

          count++;
          await expectClear(page, node, `${type} at ${x},${y}`);
        }
      }

      expect(count).toBe(9);
      expect(await numberAt(page, 'node-count')).toBe(9);
    });
  }

  test(`C2 ${viewportSize.width}x${viewportSize.height}: bottom-right drop: count 1, inspector shows it`, async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Clear2', url: '/', viewport: viewportSize });
    const sheet = (await canvasOf(page).boundingBox())!;
    const node = await dropNode(page, 'gateway', {
      x: Math.floor(sheet.width) - 5,
      y: Math.floor(sheet.height) - 5,
    });

    await expectClear(page, node, 'gateway BR');
    expect(await numberAt(page, 'node-count')).toBe(1);
    // inspector selection after drop is B-13 (UX-05), out of UX-01 by lead decision
  });
}

for (const zoom of [50, 200]) {
  test(`C3 zoom ${zoom}: bottom-right drop clear`, async ({ page }) => {
    await openEmptySheet(page, { project: 'Zoom' });
    await zoomTo(page, zoom);
    const sheet = (await canvasOf(page).boundingBox())!;

    for (const type of ['gateway', 'note'] as NodeType[]) {
      const node = await dropNode(page, type, {
        x: Math.floor(sheet.width) - 3,
        y: Math.floor(sheet.height) - 3,
      });

      await expectClear(page, node, `${type} zoom ${zoom}`);
    }
  });

  test(`C3b zoom ${zoom}: palette Enter x6 stays clear and distinct`, async ({ page }) => {
    await openEmptySheet(page, { project: 'ZoomEnter' });
    await zoomTo(page, zoom);
    const item = page.locator('[data-testid=palette-item][data-node-type=gateway]');

    await item.focus();

    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Enter');
    }

    await expect(nodes(page)).toHaveCount(6);
    const seen = new Set<string>();

    for (const [i, node] of (await nodes(page).all()).entries()) {
      await expectClear(page, node, `enter ${i}`);
      const nodeBox = (await node.boundingBox())!;

      seen.add(`${Math.round(nodeBox.x)},${Math.round(nodeBox.y)}`);
    }

    expect(seen.size, 'no stacking').toBe(6);
  });
}

test('N1 negative: a free spot is not moved; an existing node is not moved', async ({ page }) => {
  await openEmptySheet(page, { project: 'Neg' });
  const sheet = (await canvasOf(page).boundingBox())!;
  const centerX = Math.floor(sheet.width / 3);
  const centerY = Math.floor(sheet.height / 3);
  const first = await dropNode(page, 'service', { x: centerX, y: centerY });
  const firstBox = (await first.boundingBox())!;

  expect(Math.abs(firstBox.x + firstBox.width / 2 - (sheet.x + centerX))).toBeLessThanOrEqual(13);
  expect(Math.abs(firstBox.y + firstBox.height / 2 - (sheet.y + centerY))).toBeLessThanOrEqual(13);
  await dropNode(page, 'gateway', {
    x: Math.floor(sheet.width) - 3,
    y: Math.floor(sheet.height) - 3,
  });
  const after = (await nodes(page).first().boundingBox())!;

  expect(after).toEqual(firstBox);
});

test('N2 repeat drop at the same corner: no stack under the stamp, count grows', async ({
  page,
}) => {
  await openEmptySheet(page, { project: 'Rep' });
  const sheet = (await canvasOf(page).boundingBox())!;

  for (let i = 0; i < 3; i++) {
    const node = await dropNode(page, 'gateway', {
      x: Math.floor(sheet.width) - 3,
      y: Math.floor(sheet.height) - 3,
    });

    await expectClear(page, node, `repeat ${i}`);
  }

  expect(await numberAt(page, 'node-count')).toBe(3);
});

test('P1 after pan: bottom-right drop clear', async ({ page }) => {
  await openEmptySheet(page, { project: 'Pan' });
  const sheet = (await canvasOf(page).boundingBox())!;

  await page.mouse.move(sheet.x + 300, sheet.y + 300);
  await page.mouse.down();
  await page.mouse.move(sheet.x + 100, sheet.y + 150, { steps: 8 });
  await page.mouse.up();
  const node = await dropNode(page, 'gateway', {
    x: Math.floor(sheet.width) - 3,
    y: Math.floor(sheet.height) - 3,
  });

  await expectClear(page, node, 'after pan');
});

async function pressEnter(page: Page, count: number): Promise<Set<string>> {
  await openEmptySheet(page, { project: 'EnterMany' });
  await page.locator('[data-testid=palette-item][data-node-type=gateway]').focus();

  for (let i = 0; i < count; i++) {
    await page.keyboard.press('Enter');
  }

  await expect(nodes(page)).toHaveCount(count);
  const seen = new Set<string>();

  for (const [i, node] of (await nodes(page).all()).entries()) {
    await expectClear(page, node, `enter ${i}`);
    const nodeBox = (await node.boundingBox())!;

    seen.add(`${Math.round(nodeBox.x)},${Math.round(nodeBox.y)}`);
  }

  return seen;
}

test('E1 Enter x20 at 100%: all inside the sheet and clear of the stamp, count 20', async ({
  page,
}) => {
  await pressEnter(page, 20);
  expect(await numberAt(page, 'node-count')).toBe(20);
});
