/// <reference lib="dom" />
// What was begun in the left column across a schema switch; real mouse and keys. Here: the typed letters, the caret
// and IME composition.
import { expect, test, type Page } from '@playwright/test';
import { diagramNameField } from '@tests/e2e/shared/locators';
import { pause, start, DIAGRAM_ONE, DIAGRAM_TWO } from '@tests/e2e/save/gesture-support';
import {
  choose,
  fileOf,
  onDisk,
  openOrNone,
  openWhileRead,
  pencil,
  pressPlus,
  release,
  shownNames,
  slow,
  watch,
  writesOf,
} from '@tests/e2e/save/held-support';
import { byTestId } from '@tests/e2e/save/support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import {
  FLOW_THREE,
  FLOW_FOUR,
  ALL,
  opened,
  caret,
  type Begin,
  byMouse,
  byKey,
  byDelete,
  type Frames,
} from './switch-steps';

test.use({ locale: 'en-US' });

holdDiskWithoutErrors('no errors on the page');

async function markField(page: Page) {
  await diagramNameField(page).evaluate((element) => {
    (window as never as { __F__: Element }).__F__ = element;
  });

  return () =>
    diagramNameField(page).evaluate(
      (element) => element === (window as never as { __F__: Element }).__F__,
    );
}

interface Survived {
  open: string;
  same: () => Promise<boolean>;
  frames: Frames;
}

interface Confirmed {
  name: string;
  total: number;
  what: string | null;
  how: string;
  file: string;
}

async function typeIntoField(page: Page, begin: Begin, what: string | null) {
  await begin(page);

  if (what === null) {
    await pressPlus(page);
  } else {
    await pencil(page, what);
  }

  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.type('abc');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');

  return markField(page);
}

async function expectStillSwitching(page: Page, what: string | null, was: string): Promise<void> {
  // The field takes the row of X, so the list marks no schema as open: the title block of the sheet names it.
  if (what === DIAGRAM_ONE) {
    await expect(byTestId(page, 'title-block')).toContainText(DIAGRAM_ONE);
  } else {
    expect(await openOrNone(page), 'the switch is still running').toBe(was);
  }
}

async function expectFieldSurvived(page: Page, { open, same, frames }: Survived): Promise<void> {
  await opened(page, open);

  if (open === '') {
    await expect.poll(() => onDisk(page)).toEqual([]);
  }

  await expect(page.locator('main [inert]')).toHaveCount(0);
  await pause(page, 300);
  expect(await same()).toBe(true);
  expect(await caret(page)).toEqual(['abc', 1, 1, true]);
  expect(new Set((await frames()).map((frame) => `${frame.value} ${frame.isFocused}`))).toEqual(
    new Set(['abc true']),
  );
}

function namesAfter({ name, total, what, how }: Confirmed): string[] {
  const list = (total === 1 ? [] : ALL).filter(
    (title) => !name.startsWith('deleting') || title !== DIAGRAM_ONE,
  );

  if (how === 'Escape') {
    return list;
  }

  if (what === null) {
    return [...list, 'aQbc'];
  }

  return list.map((title) => (title === what ? 'aQbc' : title));
}

async function expectNameConfirmed(page: Page, confirmed: Confirmed & { file: string }) {
  const { what, how, file } = confirmed;
  const done = namesAfter(confirmed);

  await expect(diagramNameField(page)).toHaveCount(0);
  await expect.poll(() => onDisk(page)).toEqual(done);
  await pause(page, 300);
  expect(await onDisk(page)).toEqual(done);
  expect(await shownNames(page)).toEqual(done);

  if (how === 'Escape') {
    expect(await writesOf(page, 'project.json')).toBe(0);
  } else if (what !== null) {
    expect(await writesOf(page, file)).toBe(1);
  }
}

test.describe('a field with typed letters survives a schema switch', () => {
  const ROWS: [string, number, Begin, string | null, string, string][] = [
    ['Y by mouse, the name of W', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['Y by mouse, the name of W, Escape', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Escape'],
    ['Y by key, "+"', 4, byKey, null, DIAGRAM_TWO, 'Enter'],
    ['Y by key, "+", Escape', 4, byKey, null, DIAGRAM_TWO, 'Escape'],
    ['deleting X, the name of W', 4, byDelete, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['deleting X, the name of X itself', 4, byDelete, DIAGRAM_ONE, DIAGRAM_TWO, 'Escape'],
    ['Y while X is being read, the name of W', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['the only X deleted, "+"', 1, byDelete, null, '', 'Enter'],
  ];

  for (const [name, total, begin, what, open, how] of ROWS) {
    test(name, async ({ page }) => {
      if (name.includes('being read')) {
        await openWhileRead(page, total);
      } else {
        await start(page, { total });
      }

      const was = await openOrNone(page);
      const same = await typeIntoField(page, begin, what);

      await expectStillSwitching(page, what, was);
      const frames = await watch(page);

      await release(page);

      await expectFieldSurvived(page, { open, same, frames });
      await page.keyboard.type('Q');
      expect(await caret(page)).toEqual(['aQbc', 2, 2, true]);
      const file = what === null || what === DIAGRAM_ONE ? '' : await fileOf(page, what);

      await slow(page, 0);
      await page.keyboard.press(how);
      await expectNameConfirmed(page, { name, total, what, how, file });
    });
  }
});

test('a disk taking 300 ms per operation, all timed by the clock', async ({ page }) => {
  await start(page, { total: 4 });
  await slow(page, 300);
  await choose(page, DIAGRAM_TWO);
  await pencil(page, FLOW_THREE);
  await page.keyboard.type('abc');
  const early = await openOrNone(page);

  await opened(page, DIAGRAM_TWO);
  await pause(page, 200);
  expect(early).toBe(DIAGRAM_ONE);
  expect(await caret(page)).toEqual(['abc', 3, 3, true]);
});

test('IME composition is not cut by a schema switch', async ({ page }) => {
  await start(page, { total: 4 });
  await byMouse(page);
  await pencil(page, FLOW_THREE);
  await expect(diagramNameField(page)).toBeFocused();

  await page.evaluate(() => {
    const seen: string[] = [];

    (window as never as { __events__: string[] }).__events__ = seen;

    for (const type of ['compositionstart', 'compositionend', 'blur']) {
      document.addEventListener(type, () => seen.push(type), true);
    }
  });

  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 });
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 300);
  await cdp.send('Input.insertText', { text: '漢' });
  await expect(diagramNameField(page)).toHaveValue('漢');
  expect(
    await page.evaluate(() => (window as never as { __events__: string[] }).__events__),
  ).toEqual(['compositionstart', 'compositionend']);
  expect(await onDisk(page)).toEqual(ALL);
  await page.keyboard.press('Enter');
  await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, '漢', FLOW_FOUR]);
});
