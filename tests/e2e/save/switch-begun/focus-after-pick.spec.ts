/// <reference lib="dom" />
// Where the focus and the palette go after a schema is picked and after other actions.
import { expect, test, type Page } from '@playwright/test';
import {
  centre,
  column,
  disk,
  emptySpot,
  getPaletteItem,
  openName,
  pause,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  calls,
  choose,
  focusAt,
  onDisk,
  pressPlus,
  release,
  slow,
  watch,
} from '@tests/e2e/save/held-support';
import { byTestId } from '@tests/e2e/save/support';
import { schemaRow, confirmDelete } from '@tests/e2e/save/list-actions';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { opened, type Begin, byMouse } from './switch-steps';

test.use({ locale: 'en-US' });

holdDiskWithoutErrors('no errors on the page');

// As in WebKit: the next click gives the button no focus.
function noFocusNext(page: Page) {
  return page.evaluate(() =>
    document.addEventListener(
      'mousedown',
      (event) => {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      },
      { capture: true, once: true },
    ),
  );
}

async function chooseNoFocus(page: Page, name: string) {
  await noFocusNext(page);
  await choose(page, name);
}

interface Kept {
  then: string;
  focus: string;
  top: number;
}

test.describe('after a schema is picked focus is on its row', () => {
  const FAR = 'Flow 27';
  const press: Record<string, Begin> = {
    'by mouse': (page) => choose(page, FAR),
    Enter: async (page) => {
      await schemaRow(page, FAR).evaluate((element) =>
        (element as HTMLElement).focus({ preventScroll: true }),
      );
      await page.keyboard.press('Enter');
    },
    'by a held Enter': async (page) => {
      await schemaRow(page, FAR).evaluate((element) =>
        (element as HTMLElement).focus({ preventScroll: true }),
      );
      await page.keyboard.down('Enter');

      for (let i = 0; i < 12; i += 1) {
        await pause(page, 50);
        await page.keyboard.down('Enter');
      }

      await page.keyboard.up('Enter');
    },
    'by a click without focus': (page) => chooseNoFocus(page, FAR),
  };
  const ROWS: [number, string, string, string, 'whole' | 'half'][] = [
    [0, 'by mouse', 'Enter', `row ${FAR}`, 'whole'],
    [300, 'Enter', ' ', `row ${FAR}`, 'whole'],
    [300, 'by mouse', 'Tab', 'Rename', 'whole'],
    [300, 'by a held Enter', 'Enter', `row ${FAR}`, 'whole'],
    [0, 'by a click without focus', 'Enter', `row ${FAR}`, 'whole'],
    [0, 'by mouse', 'Enter', `row ${FAR}`, 'half'],
    [0, 'by a click without focus', 'Enter', `row ${FAR}`, 'half'],
    [300, 'by a click without focus', 'Enter', `row ${FAR}`, 'half'],
  ];

  async function scrollToRow(page: Page, shown: 'whole' | 'half'): Promise<number> {
    await schemaRow(page, FAR).evaluate((element, isHalf) => {
      const box = document.querySelector('aside')!;
      const gap = () => element.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;

      box.scrollTop += isHalf ? gap() - element.getBoundingClientRect().height / 2 : gap() + 60;
    }, shown === 'half');

    const top = await column(page).evaluate((element) => element.scrollTop);

    expect(top).toBeGreaterThan(0);

    if (shown === 'half') {
      const cut = await schemaRow(page, FAR).evaluate(
        (element) =>
          (element.getBoundingClientRect().bottom -
            document.querySelector('aside')!.getBoundingClientRect().bottom) /
          element.getBoundingClientRect().height,
      );

      expect(cut).toBeGreaterThan(0.3);
      expect(cut).toBeLessThan(0.7);
    }

    return top;
  }

  async function chooseRow(page: Page, how: string, shown: 'whole' | 'half'): Promise<void> {
    if (shown === 'whole') {
      await press[how]!(page);

      return;
    }

    // A click on the visible upper third: Playwright's own click would scroll the row to the middle.
    const box = (await schemaRow(page, FAR).boundingBox())!;

    if (how === 'by a click without focus') {
      await noFocusNext(page);
    }

    await page.mouse.click(box.x + 60, box.y + box.height / 4);
  }

  async function expectScrollKept(page: Page, { then, focus, top }: Kept): Promise<void> {
    const reads = (await calls(page)).filter((call) => call.startsWith('read')).length;

    await page.keyboard.press(then);
    await pause(page, 700);
    expect(await column(page).evaluate((element) => element.scrollTop)).toBe(top);

    if (then === 'Tab') {
      expect(
        await page.evaluate(() => {
          const element = document.activeElement!;
          const name = element.closest<HTMLElement>('[data-schema-id]')!.innerText.trim();

          return `${element.getAttribute('aria-label')} ${name}`;
        }),
      ).toBe(`${focus} ${FAR}`);
    } else {
      expect(await focusAt(page)).toBe(focus);
      expect((await calls(page)).filter((call) => call.startsWith('read')).length).toBe(reads);
    }
  }

  for (const [ms, how, then, focus, shown] of ROWS) {
    test(`${ms} ms, ${how}, then "${then}", the row is visible ${shown === 'half' ? 'halfway' : 'in full'}`, async ({
      page,
    }) => {
      await start(page, { total: 28 });
      const top = await scrollToRow(page, shown);

      await slow(page, ms);
      const frames = await watch(page);

      await chooseRow(page, how, shown);

      await opened(page, FAR);
      await pause(page, 500);
      expect(await focusAt(page)).toBe(`row ${FAR}`);
      expect(new Set((await frames()).map((frame) => frame.top))).toEqual(
        new Set([Math.round(top)]),
      );
      await expectScrollKept(page, { then, focus, top });
      expect(await openName(page)).toBe(FAR);
    });
  }
});

test.describe('focus of other actions, the palette puts into the open schema', () => {
  async function heldEnter(page: Page) {
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.down('Enter');
    }

    await page.keyboard.up('Enter');
    await pause(page, 300);
    await expect(byTestId(page, 'schema-list')).toBeVisible();
  }

  async function expectFocusSettled(page: Page, at: string): Promise<void> {
    await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe(at);
    await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
  }

  for (const ms of [0, 300]) {
    test(`${ms} ms: creation, deleting the open one, deleting the only one`, async ({ page }) => {
      await start(page, { total: 2 });
      await slow(page, ms);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await opened(page, 'New');
      await expectFocusSettled(page, 'btn-back');
      await confirmDelete(page, 'New');
      await opened(page, DIAGRAM_TWO);
      await expectFocusSettled(page, `row ${DIAGRAM_TWO}`);
      await confirmDelete(page, DIAGRAM_ONE);
      await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_TWO]);
      await expectFocusSettled(page, `row ${DIAGRAM_TWO}`);
      await confirmDelete(page, DIAGRAM_TWO);
      await opened(page, '');
      await expect.poll(() => onDisk(page)).toEqual([]);
      await expectFocusSettled(page, 'create-schema');
      await expect(byTestId(page, 'palette-item')).toHaveCount(0);
    });

    test(`${ms} ms: entering a project, a type into the open Y, "+" and a type by mouse`, async ({
      page,
    }) => {
      await start(page, { total: 2 });
      expect(await focusAt(page)).toBeTruthy();
      await slow(page, ms);
      const before = (await disk(page)).texts[DIAGRAM_ONE];

      await choose(page, DIAGRAM_TWO);
      await opened(page, DIAGRAM_TWO);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await getPaletteItem(page, 'cache').click();
      await expect.poll(() => typesIn(page, DIAGRAM_TWO), { timeout: 10_000 }).toEqual(['cache']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('cache');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await getPaletteItem(page, 'queue').click();
      await opened(page, 'New');
      await expect.poll(() => typesIn(page, 'New'), { timeout: 10_000 }).toEqual(['queue']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('queue');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
      expect(await typesIn(page, DIAGRAM_TWO)).toEqual(['cache']);
      await heldEnter(page);
    });
  }

  for (const how of ['held down', 'dragged'] as const) {
    test(`a type ${how} before Y opens, released after: the node is in Y, the file of X unchanged`, async ({
      page,
    }) => {
      await start(page, { total: 4 });
      const before = (await disk(page)).texts[DIAGRAM_ONE];
      const to = await emptySpot(page);

      await byMouse(page);
      const from = await centre(page, getPaletteItem(page, 'cache'));

      await page.mouse.move(from.x, from.y);
      await page.mouse.down();

      if (how === 'dragged') {
        await page.mouse.move(to.x - 40, to.y, { steps: 6 });
      }

      await release(page, 0);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 300);

      if (how === 'dragged') {
        await page.mouse.move(to.x, to.y, { steps: 6 });
      }

      await page.mouse.up();
      await expect.poll(() => typesIn(page, DIAGRAM_TWO), { timeout: 10_000 }).toEqual(['cache']);
      expect(await typesOn(page)).toEqual(['cache']);
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
    });
  }
});
