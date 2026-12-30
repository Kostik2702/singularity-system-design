/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  AUTH_WORLD,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
  viewOf,
} from '@tests/e2e/contracts/support/world';
import {
  catchStorageMaps,
  createSchema,
  expectState,
  nodeByName,
  schemaItem,
  setAutosave,
  byTestId,
} from '@tests/e2e/save/support';
import type { SchemaFilePaths } from '@tests/e2e/shared/types';
import { anyDialog } from '@tests/e2e/shared/locators';
import { openLive } from './support';

// A word wider than a window wraps inside it. No widths of text are checked: the font is drawn differently on Linux.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}

const LONG = 'W'.repeat(200);
const HUGE = 'W'.repeat(2000);
const PLAIN = 'Payment flow';
const WORDS = 'Payment flow between shops and banks '.repeat(6).slice(0, 199);
const OTHER = 'Delivery';
const HEIGHT = 800;

function answers(page: Page): Locator {
  return anyDialog(page).getByRole('button');
}

async function openNamed(page: Page, name: string): Promise<SchemaFilePaths> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD, {
    schemaName: name,
    viewport: { width: 1280, height: HEIGHT },
  });

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

/** The diagram, its entry and its contracts are removed from outside, as in ../save/saved-apart.spec.ts. */
async function takeOut(page: Page, paths: SchemaFilePaths): Promise<void> {
  const manifest = paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };
  const schemas = raw.schemas.filter((schema) => !paths.schemaPath.endsWith(schema.file));

  expect(schemas).toHaveLength(raw.schemas.length - 1);

  await page.evaluate(
    async ([path, text, files]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of files) {
          map.delete(file);
        }
      }
    },
    [
      manifest,
      JSON.stringify({ ...raw, schemas }),
      [paths.schemaPath, paths.contractsPath],
    ] as const,
  );
}

interface Case {
  title: string;
  open(page: Page, name: string): Promise<void>;
}
const DELETE: Case = {
  title: 'Delete diagram',
  open: async (page, name) => {
    await openNamed(page, name);
    const row = schemaItem(page, name);

    await row.hover();
    await row.getByRole('button', { name: 'Delete diagram' }).click();
  },
};
const APART: Case = {
  title: 'Diagram saved separately',
  open: async (page, name) => {
    await catchStorageMaps(page);
    const paths = await openNamed(page, name);

    await createSchema(page, OTHER);
    await expectState(page, 'saved');
    await schemaItem(page, name).click();
    await expect(nodeByName(page, 'Billing')).toHaveCount(1);
    await setAutosave(page, { isOn: true });
    await takeOut(page, paths);
    await nodeByName(page, 'Billing').click();
    await page.keyboard.press('ArrowRight');
  },
};
const LEAVE: Case = {
  title: 'Save changes?',
  open: async (page, name) => {
    await openNamed(page, name);
    await setAutosave(page, { isOn: false });
    await nodeByName(page, 'Billing').click();
    await page.keyboard.press('ArrowRight');
    await expectState(page, 'dirty');
    await byTestId(page, 'btn-back').click();
  },
};
const START_OVER: Case = {
  title: 'Start the contracts over?',
  open: async (page, name) => {
    const { contractsPath } = await openNamed(page, name);

    await page.evaluate(
      (path) => window.__SSD_TEST__!.putFile(path, '{"edges": [oops'),
      contractsPath,
    );
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Start over', exact: true }).click();
  },
};

async function openCase(page: Page, { title, open }: Case, name: string): Promise<void> {
  await open(page, name);
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.evaluate(() => document.fonts.ready);
}

function measure(panel: Locator) {
  return panel.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const outside: string[] = [];
    const torn: string[] = [];
    let text = '';
    let clipped = 0;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const data = node.textContent ?? '';

      text += data;
      const style = getComputedStyle(node.parentElement!);

      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') {
        clipped += 1;
      }

      for (const match of data.matchAll(/\S+/g)) {
        const range = document.createRange();

        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);

        if (new Set(lines.map((rect) => Math.round(rect.top))).size > 1) {
          torn.push(match[0]);
        }

        if (lines.some((rect) => rect.left < box.left || rect.right > box.right)) {
          outside.push(match[0]);
        }
      }
    }

    return {
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      screen: { width: window.innerWidth, height: window.innerHeight },
      sideways: element.scrollWidth - element.clientWidth,
      down: element.scrollHeight - element.clientHeight,
      outside,
      torn,
      text,
      clipped,
    };
  });
}

type Measured = Awaited<ReturnType<typeof measure>>;

function expectInside(measured: Measured): void {
  expect(measured.outside, 'words past the dialog border').toEqual([]);
  expect(measured.sideways, 'horizontal scrolling').toBe(0);
  expect(measured.down, 'vertical scrolling').toBe(0);
  expect(measured.clipped, 'truncated text').toBe(0);
  expect(measured.left).toBeGreaterThanOrEqual(0);
  expect(measured.top).toBeGreaterThanOrEqual(0);
  expect(measured.right).toBeLessThanOrEqual(measured.screen.width);
  expect(measured.bottom).toBeLessThanOrEqual(measured.screen.height);
}

async function expectAnswersSeen(page: Page, count: number): Promise<void> {
  await expect(answers(page)).toHaveCount(count);

  for (const one of await answers(page).all()) {
    await expect(one).toBeInViewport({ ratio: 1 });
  }
}

for (const [one, count] of [
  [DELETE, 2],
  [APART, 2],
  [LEAVE, 3],
  [START_OVER, 2],
] as const) {
  test(`"${one.title}": 200 letters without spaces fit in the dialog, 1280 and 390`, async ({
    page,
  }) => {
    await openCase(page, one, LONG);

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: HEIGHT });
      const measured = await measure(anyDialog(page));

      expect(measured.screen.width).toBe(width);
      expect(measured.text).toContain(LONG);
      expectInside(measured);
      expect(
        measured.torn.some((word) => word.includes(LONG)),
        'the name is wrapped',
      ).toBe(true);
      await expectAnswersSeen(page, count);
    }
  });
}

test('a long word in the dialog title wraps, the dialog width stays the same', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: HEIGHT });
  await openLive(page, 'dark');
  await page.getByRole('button', { name: 'Open dialog' }).click();
  const title = anyDialog(page).getByRole('heading');

  await expect(title).toHaveText('Delete sheet');
  const before = await measure(anyDialog(page));

  expectInside(before);

  // No window of the application takes a title this long from the user, so the word is put into a real title by hand.
  await title.evaluate((element, text) => {
    element.firstChild!.nodeValue = text;
  }, LONG);

  const after = await measure(anyDialog(page));

  expectInside(after);
  expect(after.torn).toEqual([LONG]);
  expect(after.width).toBe(before.width);
  await expectAnswersSeen(page, 2);
});

for (const one of [DELETE, APART]) {
  for (const [what, name] of [
    ['«Payment flow»', PLAIN],
    ['199 characters in words', WORDS],
  ] as const) {
    test(`"${one.title}", ${what}: words stay whole, no scrolling`, async ({ page }) => {
      if (name === WORDS) {
        expect(name).toHaveLength(199);
      }

      await openCase(page, one, name);

      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: HEIGHT });
        const measured = await measure(anyDialog(page));

        expect(measured.text).toContain(name);
        expect(measured.torn, 'broken words').toEqual([]);
        expectInside(measured);
        await expectAnswersSeen(page, 2);
      }
    });
  }
}

test.describe('a 2000-letter name, 1280 x 800 screen', () => {
  const scroll = (page: Page) =>
    anyDialog(page).evaluate((element) => ({
      above: element.scrollTop,
      below: element.scrollHeight - element.clientHeight - element.scrollTop,
    }));

  test.beforeEach(async ({ page }) => {
    await openCase(page, DELETE, HUGE);
    const measured = await measure(anyDialog(page));

    expect(measured.screen).toEqual({ width: 1280, height: HEIGHT });
    expect(measured.outside, 'words past the dialog border').toEqual([]);
    expect(measured.sideways, 'horizontal scrolling').toBe(0);
    expect(measured.top).toBeGreaterThanOrEqual(0);
    expect(measured.bottom).toBeLessThanOrEqual(HEIGHT);
    expect(measured.down, 'the content is taller than the dialog').toBeGreaterThan(0);
  });

  test('the wheel reaches the buttons, the sheet under the dialog stays put, "Cancel" closes', async ({
    page,
  }) => {
    const sheet = await viewOf(page);

    await anyDialog(page).hover();
    await page.mouse.wheel(0, 10_000);
    await expect.poll(async () => (await scroll(page)).below).toBeLessThanOrEqual(1);
    await expectAnswersSeen(page, 2);
    await page.mouse.wheel(0, 500);
    await page.mouse.wheel(0, -10_000);
    await expect.poll(async () => (await scroll(page)).above).toBe(0);
    await page.mouse.wheel(0, -500);
    await page.mouse.wheel(0, 10_000);
    await expect.poll(async () => (await scroll(page)).below).toBeLessThanOrEqual(1);
    expect(await viewOf(page)).toEqual(sheet);
    await anyDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(schemaItem(page, HUGE)).toHaveCount(1);
  });

  test('Tab reaches both buttons and back', async ({ page }) => {
    const cancel = anyDialog(page).getByRole('button', { name: 'Cancel' });
    const remove = anyDialog(page).getByRole('button', { name: 'Delete' });

    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await expect(remove).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Shift+Tab');
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(schemaItem(page, HUGE)).toHaveCount(1);
  });
});
