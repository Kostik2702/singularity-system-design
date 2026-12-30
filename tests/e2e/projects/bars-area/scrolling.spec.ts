/// <reference lib="dom" />
// Yellow bars scroll in an area of their own, red ones and the sheet stay on screen; real wheel, mouse and keys. See
// docs/code/testing.md, "tests/e2e/projects".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectFakeComplete } from '@tests/e2e/platform/support';
import { byTestId } from '@tests/e2e/projects/support';
import { bars, cross, area, node, whole, frame, STILL, wheelToEnd, toContracts } from './area';
import { SMALL, WIDE } from './world';
import { open, buildAppFirst } from './app';

function red(page: Page): Locator {
  return page.locator('main').getByRole('alert');
}

function refuseWrites(page: Page) {
  return page.evaluate(() => {
    type Invoke = (command: string, args: unknown, options: unknown) => Promise<unknown>;
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
      .__TAURI_INTERNALS__;
    const real = tauri.invoke;

    tauri.invoke = (command, args, options) =>
      command === 'write_file_atomic'
        ? Promise.reject(new Error('Permission denied (os error 13)'))
        : real(command, args, options);
  });
}

/** Both red bars: the link that is there already is drawn once more, then the schema cannot be written. */
async function twoReds(page: Page): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    const redCount = await red(page).count();

    if (redCount !== 0) {
      break;
    }

    await node(page, 0).hover();
    const from = (await node(page, 0).locator('.react-flow__handle-right').first().boundingBox())!;
    const to = (await node(page, 1).locator('.react-flow__handle-left').first().boundingBox())!;

    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
  }

  await expect(red(page)).toHaveCount(1);
  await expect(red(page)).toContainText('already exists');
  await refuseWrites(page);
  await node(page, 0).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(red(page)).toHaveCount(2);
  await expect(red(page).nth(1)).toContainText('Could not save the diagram.');
}

buildAppFirst();

test.describe('eight bars scroll in their area, the page stands', () => {
  for (const [where, size, third] of [
    ['the sheet', SMALL, 200],
    ['the contracts', SMALL, 200],
    ['no schema open', SMALL, 200],
    ['the sheet', { width: 1280, height: 800 }, 267],
  ] as const) {
    test(`${where}, ${size.width}x${size.height}`, async ({ page }) => {
      await open(page, {
        bars: 8,
        long: 2,
        isUnreadable: where === 'no schema open',
      });

      if (where === 'the contracts') {
        await toContracts(page);
      }

      await page.setViewportSize(size);
      const before = await frame(page);

      expect(before).toMatchObject(STILL);
      expect(before.yellow).toBeLessThanOrEqual(third + 1);
      expect(before.center.height).toBeGreaterThanOrEqual(220);
      expect(await whole(cross(bars(page).last()))).toBe(false);
      await wheelToEnd(page);
      await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
      expect(await whole(bars(page).last())).toBe(true);
      expect(await frame(page)).toEqual(before);

      if (where === 'no schema open') {
        expect(await whole(red(page))).toBe(true);
      } else {
        expect(await whole(byTestId(page, 'save-status'))).toBe(true);
      }

      await expectFakeComplete(page);
    });
  }
});

for (const where of ['the sheet', 'the contracts']) {
  test(`${where}: both red bars are seen whole whatever stands above them`, async ({ page }) => {
    await open(page, { bars: 8, long: 2 });
    await twoReds(page);

    if (where === 'the contracts') {
      await toContracts(page);
    }

    await page.setViewportSize(SMALL);

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    const before = await frame(page);

    expect(before).toMatchObject(STILL);
    expect(before.center.height).toBeGreaterThanOrEqual(112);
    const at = [await red(page).nth(0).boundingBox(), await red(page).nth(1).boundingBox()];

    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
    expect([await red(page).nth(0).boundingBox(), await red(page).nth(1).boundingBox()]).toEqual(
      at,
    );

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    // The area ends where the first red bar begins
    const areaBox = (await area(page).boundingBox())!;

    expect(areaBox.y + areaBox.height).toBeCloseTo(at[0]!.y, 0);
  });
}

for (const where of ['the sheet', 'the contracts']) {
  test(`${where}: a red bar with two names of 120 letters wraps, nothing lies on either`, async ({
    page,
  }) => {
    const names: [string, string] = [`A${WIDE}`.slice(0, 120), `B${WIDE}`.slice(0, 120)];
    // The contracts are as wide as the window and their red bars are lower: a long path of the file that is not
    // written and a full third of yellow bars leave them less than 112 px, unless the view keeps it for itself
    const isLong = where === 'the contracts';

    await open(page, {
      bars: 8,
      nodeNames: names,
      fileName: isLong ? 'W'.repeat(236) : undefined,
      folder: isLong ? WIDE : undefined,
    });
    await twoReds(page);

    if (where === 'the contracts') {
      await toContracts(page);
    }

    await page.setViewportSize(SMALL);
    const now = await frame(page);

    expect(now).toMatchObject(STILL);

    for (const name of names) {
      await expect(red(page).first()).toContainText(name);
    }

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    expect(now.center.height).toBeGreaterThanOrEqual(112);
    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
    expect(await frame(page)).toEqual(now);
  });
}

test('the height of the window changes: the area follows it, the last bar is still reached', async ({
  page,
}) => {
  await open(page, { bars: 8, long: 2 });

  for (const height of [600, 900, 640]) {
    await page.setViewportSize({ width: 960, height });
    const now = await frame(page);

    expect(now).toMatchObject(STILL);
    expect(now.yellow).toBeLessThanOrEqual(height / 3 + 1);
    expect(now.yellow).toBeGreaterThan(height / 4);
    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
  }
});
