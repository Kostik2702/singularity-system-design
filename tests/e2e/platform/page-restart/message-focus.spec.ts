/// <reference lib="dom" />
// The keyboard focus on the message of the fall and on the list under it.
import { expect, test, type Page } from '@playwright/test';
import { dropNode, openEmptySheet, byTestId } from '@tests/e2e/editor/support';
import { expectState } from '@tests/e2e/save/support';
import { anyDialog, alertOf } from '@tests/e2e/shared/locators';
import {
  APP_URL,
  diskFiles,
  expectFakeComplete,
  serveBuilt,
  app,
  buildAppFirst,
} from '@tests/e2e/platform/support';
import { type Restarted, fakeWithDisk, keepDisk, restart } from './disk';
import {
  TEXTS,
  answer,
  expectClosesAtOnce,
  reopen,
  ROOT_DIR,
  addProject,
  raiseFlag,
} from './fall-message';
import { openApp } from './app';

test.use({ locale: 'en-US', colorScheme: 'light' });

buildAppFirst();

test('the message does not hold the window', async ({ page }) => {
  await openApp(page, { autosave: false });
  await dropNode(page, 'service', { x: 200, y: 200 });
  await expectState(page, 'dirty');
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(1);
  const before = await diskFiles(page);

  await expectClosesAtOnce(page);
  expect(await diskFiles(page)).toEqual(before);
  await expectFakeComplete(page);
});

// While a window is above the list, the list does not take the focus; with the window gone the first row has it.
type Gates = Window & {
  __LIST__: { shouldHold: boolean; shouldFail: boolean; waiting: (() => void)[] };
  __WRITES__: { shouldRefuse: boolean; waiting: (() => void)[] };
  __BREAK_SHEET__?: boolean;
};

const HOLD_LIST = 'test.hold-list';
const FAIL_LIST = 'test.fail-list';

/**
 * Wraps the fake once more: the reading of the projects folder waits for `releaseList` or is refused, a write waits
 * for `refuseWrites` and is refused, a sheet with a new node throws while it is being drawn.
 */
async function gates(page: Page): Promise<void> {
  await page.addInitScript(
    ([hold, fail, root]) => {
      const testWindow = window as unknown as Restarted & Gates;

      testWindow.__LIST__ = {
        shouldHold: sessionStorage.getItem(hold) !== null,
        shouldFail: sessionStorage.getItem(fail) !== null,
        waiting: [],
      };
      testWindow.__WRITES__ = { shouldRefuse: false, waiting: [] };
      const { invoke } = testWindow.__TAURI_INTERNALS__;

      testWindow.__TAURI_INTERNALS__.invoke = async (command, args, init) => {
        const path = (args as { path?: unknown } | undefined)?.path;

        if (command === 'plugin:fs|read_dir' && typeof path === 'string' && path.startsWith(root)) {
          if (testWindow.__LIST__.shouldHold) {
            await new Promise<void>((go) => testWindow.__LIST__.waiting.push(go));
          }

          if (testWindow.__LIST__.shouldFail) {
            throw new Error(`Permission denied (os error 13): ${path}`);
          }
        }

        if (command === 'write_file_atomic' && testWindow.__WRITES__.shouldRefuse) {
          await new Promise<void>((go) => testWindow.__WRITES__.waiting.push(go));

          throw new Error('Permission denied (os error 13)');
        }

        return invoke(command, args, init);
      };

      const own = Element.prototype.setAttribute;

      Element.prototype.setAttribute = function (name, value) {
        if (testWindow.__BREAK_SHEET__ && name === 'data-testid' && value === 'canvas-node') {
          throw new Error('the sheet broke');
        }

        own.call(this, name, value);
      };
    },
    [HOLD_LIST, FAIL_LIST, ROOT_DIR] as const,
  );
}

function holdList(page: Page) {
  return page.evaluate(() => {
    (window as unknown as Gates).__LIST__.shouldHold = true;
  });
}

function listWaits(page: Page) {
  return expect
    .poll(() => page.evaluate(() => (window as unknown as Gates).__LIST__.waiting.length))
    .toBeGreaterThan(0);
}

function releaseList(page: Page) {
  return page.evaluate(() => {
    const list = (window as unknown as Gates).__LIST__;

    list.shouldHold = false;
    list.waiting.splice(0).forEach((go) => go());
  });
}

/** What has the focus, after everything that was going to move it has run. */
function focusOf(page: Page) {
  return page.evaluate(async () => {
    for (let i = 0; i < 3; i += 1) {
      await new Promise((next) => requestAnimationFrame(next));
      await new Promise((next) => setTimeout(next, 0));
    }

    const element = document.activeElement;

    return {
      inWindow: element?.closest('[role=dialog]') !== null,
      id: element?.getAttribute('data-testid') ?? element?.tagName.toLowerCase(),
      text: element?.textContent ?? '',
    };
  });
}

function inWindow(text: string) {
  return { inWindow: true, id: 'button', text };
}

async function expectFirstRow(page: Page, name: string): Promise<void> {
  expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'project-row' });
  await expect(byTestId(page, 'project-row').first()).toBeFocused();
  await expect(byTestId(page, 'project-row').first()).toContainText(name);
}

/** Tab and Shift+Tab go round the buttons of the window, `from` has the focus at the start and at the end. */
async function expectTabStays(page: Page, buttons: readonly string[], from: string): Promise<void> {
  for (const [key, step] of [
    ['Tab', 1],
    ['Shift+Tab', buttons.length - 1],
  ] as const) {
    let at = buttons.indexOf(from);

    for (let i = 0; i < buttons.length * 2; i += 1) {
      await page.keyboard.press(key);
      at = (at + step) % buttons.length;
      expect(await focusOf(page), `${key} ${i + 1}`).toEqual(inWindow(buttons[at]!));
    }
  }
}

/** Two projects, "Newer" is on top of the list; the page falls with the older "Chat" open. */
async function fallInOlder(page: Page, keys: string[] = []): Promise<void> {
  await serveBuilt(page, app.built);
  await fakeWithDisk(page);
  await gates(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await reopen(page);

  for (const key of keys) {
    await raiseFlag(page, key);
  }

  await keepDisk(page, await diskFiles(page));
  await page.reload();
  await expect(anyDialog(page)).toHaveCount(1);
}

test('Enter on the message opens the project that was open, not the first of the list', async ({
  page,
}) => {
  await fallInOlder(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(2);
  await expect(byTestId(page, 'project-row').first()).toContainText('Newer');
  expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'btn-back')).toContainText('Chat');
  await expect(byTestId(page, 'title-block')).toBeVisible();
});

test.describe('the message keeps the focus, then the first row has it', () => {
  const ways: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: '"Back to projects"', act: (page) => answer(page, TEXTS.en.back) },
    { name: 'Esc', act: (page) => page.keyboard.press('Escape') },
    { name: 'a click outside, on the empty page', act: (page) => page.mouse.click(8, 300) },
    {
      name: 'a click outside, on a project',
      act: async (page) => {
        const box = (await byTestId(page, 'project-row').last().boundingBox())!;

        await page.mouse.click(box.x + 20, box.y + box.height / 2);
      },
    },
  ];

  for (const { name, act } of ways) {
    test(`the list comes under the window: ${name}`, async ({ page }) => {
      await fallInOlder(page, [HOLD_LIST]);
      await listWaits(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(0);
      expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
      await releaseList(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(2);
      expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
      await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);

      await act(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expectFirstRow(page, 'Newer');
      await expect(byTestId(page, 'btn-back'), 'no project is opened').toHaveCount(0);
    });
  }

  test('the window is closed before the list has come', async ({ page }) => {
    await fallInOlder(page, [HOLD_LIST]);
    await listWaits(page);
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(byTestId(page, 'project-row')).toHaveCount(0);
    await releaseList(page);
    await expect(byTestId(page, 'project-row')).toHaveCount(2);
    await expectFirstRow(page, 'Newer');
  });

  test('the list is empty: the button that creates a project', async ({ page }) => {
    await openApp(page);
    const files = Object.entries(await diskFiles(page));

    await keepDisk(page, Object.fromEntries(files.filter(([path]) => !path.startsWith(ROOT_DIR))));
    await page.reload();
    await expect(byTestId(page, 'projects-empty')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(1);
    expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project-empty' });
  });

  test('the list cannot be read: the button that creates a project', async ({ page }) => {
    await fallInOlder(page, [FAIL_LIST]);
    // Not by role: the page under the window is hidden from the accessibility tree
    await expect(page.locator('main [role=alert]').filter({ hasText: ROOT_DIR })).toHaveCount(1);
    await expect(byTestId(page, 'project-row')).toHaveCount(0);
    expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await answer(page, TEXTS.en.back);
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project' });
  });
});

test.describe('the window "Changes were not saved" above the list', () => {
  const LEFT = 'Changes were not saved';
  const DONE = 'Done';

  /** The sheet of "Chat" breaks with a node unsaved, the final write hangs, the user goes to the list. */
  async function leaveBroken(page: Page, list: 'held' | 'ready'): Promise<void> {
    await serveBuilt(page, app.built);
    await fakeWithDisk(page, { autosave: true });
    await gates(page);
    await openEmptySheet(page, { project: 'Chat', url: APP_URL });
    await addProject(page, 'Newer');
    await byTestId(page, 'btn-back').click();
    await reopen(page);
    await expectState(page, 'saved');

    await page.evaluate(() => {
      const testWindow = window as unknown as Gates;

      testWindow.__WRITES__.shouldRefuse = true;
      testWindow.__BREAK_SHEET__ = true;
    });

    await page.locator('[data-testid=palette-item][data-node-type=service]').press('Enter');
    await expect(alertOf(page)).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as Gates).__WRITES__.waiting.length))
      .toBeGreaterThan(0);

    if (list === 'held') {
      await holdList(page);
    }

    await alertOf(page).getByRole('button', { name: 'Back to projects' }).click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
  }

  /** The write is refused, whenever the app asks again: the window is there. */
  async function refuseWrites(page: Page): Promise<void> {
    await expect
      .poll(async () => {
        await page.evaluate(() =>
          (window as unknown as Gates).__WRITES__.waiting.splice(0).forEach((go) => go()),
        );

        return page.getByRole('dialog', { name: LEFT, exact: true }).count();
      })
      .toBe(1);
  }

  for (const [name, act] of [
    ['Enter on "Done"', (page: Page) => page.keyboard.press('Enter')],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
    ['a click outside', (page: Page) => page.mouse.click(8, 300)],
  ] as const) {
    test(`the list comes under the window: ${name}`, async ({ page }) => {
      await leaveBroken(page, 'held');
      await listWaits(page);
      await refuseWrites(page);
      expect(await focusOf(page)).toEqual(inWindow(DONE));
      await releaseList(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(2);
      expect(await focusOf(page)).toEqual(inWindow(DONE));
      await expectTabStays(page, [DONE], DONE);
      await act(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expectFirstRow(page, 'Newer');
      await expect(byTestId(page, 'btn-back'), 'no project is opened').toHaveCount(0);
    });
  }

  test('the window comes above the list that is there', async ({ page }) => {
    await leaveBroken(page, 'ready');
    await expect(byTestId(page, 'project-row')).toHaveCount(2);
    await expectFirstRow(page, 'Newer');
    await refuseWrites(page);
    expect(await focusOf(page)).toEqual(inWindow(DONE));
    await expectTabStays(page, [DONE], DONE);
    await page.keyboard.press('Enter');
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFirstRow(page, 'Newer');
  });
});

test('no window: the focus of the list is what it was', async ({ page }) => {
  await openApp(page);
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(2);
  await expectFirstRow(page, 'Newer');
  // The ordinary start
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(0);
  await expectFirstRow(page, 'Newer');
  // The window of a new project: closed, it gives the focus back; the project made is on top of the list
  await byTestId(page, 'create-project').click();
  await expect(anyDialog(page).locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project' });
  await byTestId(page, 'create-project').press('Enter');
  await anyDialog(page).locator('input').fill('Third');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(3);
  await expectFirstRow(page, 'Third');
});
