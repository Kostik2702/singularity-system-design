/// <reference lib="dom" />
// A word wider than a bar wraps.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectFakeComplete,
  diskFiles,
  putOnDisk,
  buildAppFirst,
} from '@tests/e2e/platform/support';
import {
  bars,
  cross,
  area,
  node,
  whole,
  frame,
  STILL,
  toContracts,
  loseOpen,
  lost,
  saveIt,
} from './area';
import { DIR, SMALL, WIDE, WORDS } from './world';
import { open } from './app';

/**
 * A line must lie inside the scrolled area with its text on top at start, middle and end; returns the lines that do
 * not.
 */
function linesHidden(bar: Locator): Promise<string[]> {
  return bar.evaluate((element) => {
    const text = element.querySelector('span')!;
    const box = element.closest<HTMLElement>('[data-testid="warning-bars"]')!;
    const range = document.createRange();

    range.selectNodeContents(text);
    const count = range.getClientRects().length;

    if (count === 0) {
      return ['no text'];
    }

    const was = box.scrollTop;
    const hidden: string[] = [];

    for (let i = 0; i < count; i += 1) {
      box.scrollTop = 0;
      const bounds = box.getBoundingClientRect();

      box.scrollTop = Math.max(0, range.getClientRects()[i]!.bottom - bounds.bottom + 2);
      const line = range.getClientRects()[i]!;
      const y = (line.top + line.bottom) / 2;
      const xs = [line.left + 1, (line.left + line.right) / 2, line.right - 1];
      const isAcross = line.left >= bounds.left && line.right <= bounds.left + box.clientWidth;
      const isDown = line.top >= bounds.top - 1 && line.bottom <= bounds.bottom + 1;
      const isInside = isAcross && isDown;
      const isSeen = xs.every((x) => {
        const top = document.elementFromPoint(x, y);

        return top !== null && text.contains(top);
      });

      if (!isInside || !isSeen) {
        hidden.push(
          `line ${i} of ${count}: ${line.left}..${line.right} in ${bounds.left}..${bounds.right}`,
        );
      }
    }

    box.scrollTop = was;

    return hidden;
  });
}

/** The area has nothing to scroll sideways to: `frame` measures `main` and does not see this. */
function areaSideways(page: Page): Promise<number> {
  return area(page).evaluate((element) => element.scrollWidth - element.clientWidth);
}

/** Everything the criterion says about a bar with a long word. Soft: a red run tells which parts failed. */
async function wrapped(page: Page, bar: Locator, where: string): Promise<void> {
  expect.soft(await linesHidden(bar), `${where}: hidden lines`).toEqual([]);
  expect.soft(await areaSideways(page), `${where}: the area sideways`).toBe(0);
  expect.soft(await frame(page), `${where}: the page`).toMatchObject(STILL);
}

async function pathIn(bar: Locator): Promise<string | undefined> {
  return /\S+\.bak\.json/.exec((await bar.textContent()) ?? '')?.[0];
}

/** The only copy on the disk. */
async function copyOnDisk(page: Page): Promise<string> {
  const copies = Object.keys(await diskFiles(page)).filter((path) => path.endsWith('.bak.json'));

  expect(copies).toHaveLength(1);

  return copies[0]!;
}

const LONG_FILE = 'abcdefghij'.repeat(15);

buildAppFirst();

test.describe('a word wider than a bar wraps', () => {
  for (const language of ['en', 'ru', 'uk'] as const) {
    for (const fileName of ['payments', LONG_FILE]) {
      test(`${language}, a file name of ${fileName.length} letters: the path of the copy is seen whole`, async ({
        page,
      }) => {
        await open(page, { bars: 1, isDamaged: true, fileName, language });
        const all = bars(page, language);

        await cross(all, language).click();
        await expect(all).toHaveCount(0);
        await toContracts(page);
        await page.locator('[data-focus="startOver"]').click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: WORDS[language].over, exact: true })
          .click();
        await expect(all).toHaveCount(1);
        await page.setViewportSize(SMALL);
        const path = await copyOnDisk(page);

        expect(path).toContain(`/${fileName}.`);
        expect(await pathIn(all)).toBe(path);
        await wrapped(page, all, 'the contracts');
        // Between the two panels the bar is narrower: there even the short name is wider than the bar
        await page.locator('[data-focus="back"]').first().click();
        await expect(node(page, 0)).toBeVisible();
        expect(await pathIn(all)).toBe(path);
        await wrapped(page, all, 'the sheet');
        expect(await whole(cross(all, language))).toBe(true);
        await cross(all, language).click();
        await expect(all).toHaveCount(0);
        await expectFakeComplete(page);
      });
    }
  }

  test('the contracts file appeared on disk: the path and the words after it are seen whole', async ({
    page,
  }) => {
    await open(page, { bars: 1, hasNoContracts: true, fileName: LONG_FILE });
    await cross(bars(page)).click();
    await expect(bars(page)).toHaveCount(0);
    await toContracts(page);
    const add = page.getByRole('button', { name: 'Add contract', exact: true });

    await expect(add).toBeVisible();
    await putOnDisk(
      page,
      `${DIR}/schemas/${LONG_FILE}.contracts.json`,
      JSON.stringify({ formatVersion: 1, schemaId: 'b0', edges: {} }),
    );
    await add.click();
    await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(bars(page)).toHaveCount(1);
    await expect(bars(page)).toContainText('appeared on disk');
    await expect(bars(page)).toContainText('; the contracts from the app were saved.');
    await page.setViewportSize(SMALL);
    expect(await pathIn(bars(page))).toBe(await copyOnDisk(page));
    await wrapped(page, bars(page), 'the contracts');
    // From the contract to the list, then to the sheet
    await page.locator('[data-focus="back"]').first().click();
    await page.getByRole('button', { name: 'Back to diagram', exact: true }).first().click();
    await expect(node(page, 0)).toBeVisible();
    await wrapped(page, bars(page), 'the sheet');
    expect(await whole(cross(bars(page)))).toBe(true);
  });

  test('a shared file, two names of 120 letters: the bar wraps as before', async ({ page }) => {
    await open(page, { bars: 1, long: 1 });
    await page.setViewportSize(SMALL);
    expect((await bars(page).textContent())!.split(WIDE)).toHaveLength(3);
    await wrapped(page, bars(page), 'the sheet');
    await expect(bars(page).getByRole('button')).toHaveCount(1);
  });

  test('a lost schema with a name of 120 letters: the bar wraps, its button is seen whole', async ({
    page,
  }) => {
    const schemas = await open(page, { bars: 2, openName: WIDE });

    for (let left = 1; left >= 0; left -= 1) {
      await cross(bars(page).first()).click();
      await expect(bars(page)).toHaveCount(left);
    }

    await loseOpen(page, schemas, async () => {});
    await expect(bars(page)).toHaveCount(1);
    await expect(lost(page)).toContainText(WIDE);
    await page.setViewportSize(SMALL);
    await wrapped(page, lost(page), 'the sheet');
    await saveIt(page).scrollIntoViewIfNeeded();
    expect(await whole(saveIt(page))).toBe(true);
    const button = (await saveIt(page).boundingBox())!;
    const text = (await lost(page).locator('span').first().boundingBox())!;
    const isApart =
      button.x >= text.x + text.width ||
      button.y >= text.y + text.height ||
      button.y + button.height <= text.y;

    expect(isApart, 'the button does not lie on the text').toBe(true);
  });
});
