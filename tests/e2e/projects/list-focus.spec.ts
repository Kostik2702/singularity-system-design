/// <reference lib="dom" />
// The list just read takes the focus only when nobody else needs it; every move of the focus is recorded. See
// docs/code/testing.md, "tests/e2e/projects".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openEmptySheet } from '@tests/e2e/editor/support';
import {
  APP_URL,
  buildPage,
  diskFiles,
  fakeTauri,
  holdWrites,
  releaseWrites,
  requestClose,
  serveBuilt,
} from '@tests/e2e/platform/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import { anyDialog } from '@tests/e2e/shared/locators';
import { row, rows, settingsDialog, byTestId } from './support';

const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const ROOT = '/home/user/Projects';
/** What the system window "choose a folder" answers with. */
const OTHER = '/home/user/Other';
const CRASH_KEY = 'ssd.open-project.v1';

type Stand = Window & {
  __LIST__: { shouldHold: boolean; shouldRefuse: boolean; waiting: (() => void)[] };
  __WRITES__: { shouldRefuse: boolean; waiting: (() => void)[] };
  __BREAK_SHEET__?: boolean;
  __FOCUS__: string[];
  __FAKE_TAURI__: { put(path: string, text: string): void };
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: { headers?: FileTexts }): Promise<unknown>;
  };
};

let built = '';

test.use({ locale: 'en-US', colorScheme: 'light', viewport: { width: 1440, height: 900 } });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

function project(dir: string, name: string, minute: number): FileTexts {
  const at = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

  return {
    [`${dir}/${name.toLowerCase()}/project.json`]: JSON.stringify({
      formatVersion: 1,
      id: `prj_${name.toLowerCase()}`,
      name,
      createdAt: at,
      updatedAt: at,
      schemas: [],
    }),
  };
}

/** "Newer" is the first row. */
const TWO: FileTexts = { ...project(ROOT, 'Older', 1), ...project(ROOT, 'Newer', 2) };

interface Start {
  files?: FileTexts;
  /** The first reading of the list waits; `true` unless said otherwise. */
  shouldHold?: boolean;
  /** The project that was open when the page fell. */
  crashed?: string;
}

async function prepare(page: Page, { files = {}, shouldHold = true, crashed }: Start = {}) {
  await serveBuilt(page, built);
  await fakeTauri(page);

  await page.addInitScript(
    ({ disk, held, root, other, fallen, crashKey }) => {
      const testWindow = window as unknown as Stand;

      if (fallen) {
        sessionStorage.setItem(crashKey, fallen);
      }

      testWindow.__LIST__ = { shouldHold: held, shouldRefuse: false, waiting: [] };
      testWindow.__WRITES__ = { shouldRefuse: false, waiting: [] };
      const { invoke } = testWindow.__TAURI_INTERNALS__;

      for (const path of [root, other]) {
        void invoke('plugin:fs|mkdir', { path });
      }

      for (const [path, text] of Object.entries(disk)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }

      const pathOf = (args: unknown, init?: { headers?: Record<string, string> }) => {
        const named = (args as { path?: unknown } | undefined)?.path;

        return typeof named === 'string'
          ? named
          : decodeURIComponent(init?.headers?.['path'] ?? '');
      };

      testWindow.__TAURI_INTERNALS__.invoke = async (command, args, init) => {
        if (command === 'plugin:dialog|open') {
          return other;
        }

        const path = pathOf(args, init);
        const isListedFolder = path === root || path === other;

        if (command === 'plugin:fs|read_dir' && isListedFolder && testWindow.__LIST__.shouldHold) {
          await new Promise<void>((go) => testWindow.__LIST__.waiting.push(go));
        }

        if (testWindow.__LIST__.shouldRefuse && path.startsWith(root)) {
          throw new Error(`Permission denied (os error 13): ${path}`);
        }

        if (command === 'write_file_atomic' && testWindow.__WRITES__.shouldRefuse) {
          await new Promise<void>((go) => testWindow.__WRITES__.waiting.push(go));

          throw new Error('Permission denied (os error 13)');
        }

        return invoke(command, args, init);
      };

      const setAttribute = Element.prototype.setAttribute;

      Element.prototype.setAttribute = function (name, value) {
        if (testWindow.__BREAK_SHEET__ && name === 'data-testid' && value === 'canvas-node') {
          throw new Error('the sheet broke');
        }

        setAttribute.call(this, name, value);
      };

      testWindow.__FOCUS__ = [];

      for (const type of ['focusin', 'focusout', 'compositionend']) {
        document.addEventListener(
          type,
          (event) => {
            const element = event.target as Element;
            const id = element.getAttribute('data-testid') ?? element.getAttribute('aria-label');

            testWindow.__FOCUS__.push(`${type} ${id ?? element.tagName.toLowerCase()}`);
          },
          true,
        );
      }
    },
    {
      disk: {
        [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language: 'en', projectsRoot: ROOT }),
        ...files,
      },
      held: shouldHold,
      root: ROOT,
      other: OTHER,
      fallen: crashed,
      crashKey: CRASH_KEY,
    },
  );
}

function listWaits(page: Page) {
  return expect
    .poll(() => page.evaluate(() => (window as unknown as Stand).__LIST__?.waiting.length ?? 0), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
}

/** The app is started, the list is still being read, the focus is nowhere. */
async function slowStart(page: Page, start: Start = {}, url = APP_URL): Promise<void> {
  await prepare(page, start);
  await page.goto(url);
  await listWaits(page);
  await expect(byTestId(page, 'create-project')).toHaveCount(1);
  await expect(rows(page)).toHaveCount(0);
}

function holdList(page: Page) {
  return page.evaluate(() => {
    (window as unknown as Stand).__LIST__.shouldHold = true;
  });
}

function releaseList(page: Page, shouldRefuse = false) {
  return page.evaluate((shouldRefuse) => {
    const list = (window as unknown as Stand).__LIST__;

    list.shouldHold = false;
    list.shouldRefuse = shouldRefuse;
    list.waiting.splice(0).forEach((go) => go());
  }, shouldRefuse);
}

/** Everything that was going to move the focus has run. */
function settle(page: Page) {
  return page.evaluate(async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise((next) => requestAnimationFrame(next));
      await new Promise((next) => setTimeout(next, 0));
    }
  });
}

function forget(page: Page) {
  return page.evaluate(() => {
    (window as unknown as Stand).__FOCUS__ = [];
  });
}

function moves(page: Page) {
  return page.evaluate(() => (window as unknown as Stand).__FOCUS__);
}

function field(page: Page) {
  return anyDialog(page).locator('input');
}

function gear(page: Page) {
  return page.locator('header button[aria-label=Settings]');
}

function selection(page: Page) {
  return field(page).evaluate((element: HTMLInputElement) => [
    element.selectionStart,
    element.selectionEnd,
  ]);
}

async function focusIsNowhere(page: Page) {
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
}

async function expectFocus(page: Page, target: Locator): Promise<void> {
  await settle(page);
  await expect(target).toBeFocused();
}

async function projectsOnDisk(page: Page) {
  return Object.entries(await diskFiles(page))
    .filter(([path]) => path.endsWith('/project.json'))
    .map(([, text]) => (JSON.parse(text) as { name: string }).name)
    .sort();
}

/** The list has come under an open window; the focus did not move at all meanwhile. */
async function listComesUnderWindow(page: Page, count: number): Promise<void> {
  await settle(page);
  await forget(page);
  await releaseList(page);

  if (count > 0) {
    await expect(rows(page)).toHaveCount(count);
  } else {
    await expect(byTestId(page, 'create-project-empty')).toHaveCount(1);
  }

  await settle(page);
  expect(await moves(page), 'the focus did not move').toEqual([]);
}

/** A press that gives the button no focus, as a mouse does in WebKit. */
async function pressWithoutFocus(page: Page, button: Locator): Promise<void> {
  await page.evaluate(() =>
    document.addEventListener('mousedown', (event) => event.preventDefault(), {
      capture: true,
      once: true,
    }),
  );
  await button.click();
}

function cancel(page: Page) {
  return anyDialog(page).getByRole('button', { name: 'Cancel' }).click();
}

function escape(page: Page) {
  return page.keyboard.press('Escape');
}

interface Release {
  end: string;
  before: string[];
}

async function expectListArrived(page: Page, { end, before }: Release): Promise<void> {
  if (end === 'refused') {
    await expect(page.locator('main footer [role=alert]')).toHaveCount(1);
  } else if (before.length) {
    await expect(rows(page)).toHaveCount(before.length);
  } else {
    await expect(byTestId(page, 'create-project-empty')).toHaveCount(1);
  }
}

async function expectEnterOutcome(page: Page, { end, before }: Release): Promise<void> {
  if (end === 'refused') {
    await expect(anyDialog(page).getByRole('alert')).toHaveCount(1);
    await expect(field(page)).toHaveValue('Abcd');
    await expect(byTestId(page, 'btn-back')).toHaveCount(0);
    expect(await projectsOnDisk(page)).toEqual(before);
  } else {
    await expect(byTestId(page, 'btn-back')).toContainText('Abcd');
    expect(await projectsOnDisk(page)).toEqual([...before, 'Abcd'].sort());
  }
}

test.describe('S-1 the name is typed while the list is being read', () => {
  for (const { name, files, end } of [
    { name: 'two projects', files: TWO, end: 'created' },
    { name: 'the list is empty', files: {}, end: 'created' },
    { name: 'the folder is refused', files: TWO, end: 'refused' },
  ] as const) {
    test(name, async ({ page }) => {
      await slowStart(page, { files });
      const before = await projectsOnDisk(page);

      await byTestId(page, 'create-project').click();
      await page.keyboard.type('Ab');
      await settle(page);
      await forget(page);
      await releaseList(page, end === 'refused');

      await expectListArrived(page, { end, before });

      await settle(page);
      await page.keyboard.type('cd');
      await expect(field(page)).toHaveValue('Abcd');
      await expect(field(page)).toBeFocused();
      expect(await moves(page), 'the focus did not move').toEqual([]);

      await page.keyboard.press('Enter');

      await expectEnterOutcome(page, { end, before });
    });
  }
});

test.describe('S-2 the end of the reading neither selects the name nor cuts the input', () => {
  test('after Tab, Shift+Tab and End', async ({ page }) => {
    await slowStart(page, { files: TWO });
    await byTestId(page, 'create-project').click();
    await page.keyboard.type('Ab');
    await page.keyboard.press('Tab');
    await expect(field(page)).not.toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('End');
    await listComesUnderWindow(page, 2);
    expect(await selection(page)).toEqual([2, 2]);
    await page.keyboard.type('cd');
    await expect(field(page)).toHaveValue('Abcd');
  });

  test('in the middle of a composition', async ({ page }) => {
    await slowStart(page, { files: TWO });
    await byTestId(page, 'create-project').click();
    await page.keyboard.type('Ab');
    const cdp = await page.context().newCDPSession(page);
    const compose = (text: string) =>
      cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });

    await compose('か');
    await expect(field(page)).toHaveValue('Abか');
    await listComesUnderWindow(page, 2);
    await compose('かな');
    await cdp.send('Input.insertText', { text: '仮名' });
    await expect(field(page)).toHaveValue('Ab仮名');
    expect(
      (await moves(page)).filter((move) => move.startsWith('focus')),
      'the field kept the focus',
    ).toEqual([]);
  });
});

test('S-3 the list appears under the window at once, the same name is warned about', async ({
  page,
}) => {
  await slowStart(page, { files: project(ROOT, 'Chat', 1) });
  await byTestId(page, 'create-project').click();
  await page.keyboard.type('Chat');
  await expect(anyDialog(page).getByRole('status')).toHaveCount(0);
  await listComesUnderWindow(page, 1);
  await expect(row(page, 'Chat')).toBeVisible();
  await expect(anyDialog(page).getByRole('status')).toHaveCount(1);
  await expect(field(page)).toHaveValue('Chat');
  await expect(field(page)).toBeFocused();
  expect(await selection(page)).toEqual([4, 4]);
});

test.describe('S-4 the closed window of a new project gives the focus back to its button', () => {
  for (const [way, close] of [
    ['Cancel', cancel],
    ['Esc', escape],
  ] as const) {
    for (const when of ['before', 'after'] as const) {
      test(`${way}, ${when} the end of the reading`, async ({ page }) => {
        await slowStart(page, { files: TWO });
        const button = byTestId(page, 'create-project');

        await button.click();
        await expect(field(page)).toBeFocused();

        if (when === 'after') {
          await listComesUnderWindow(page, 2);
        }

        await forget(page);
        await close(page);
        await expect(anyDialog(page)).toHaveCount(0);
        await expectFocus(page, button);

        if (when === 'before') {
          await releaseList(page);
          await expect(rows(page)).toHaveCount(2);
          await expectFocus(page, button);
        }

        expect(await moves(page), 'no row had the focus').not.toContain('focusin project-row');
        await page.keyboard.press('Enter');
        await expect(field(page)).toBeFocused();
        await expect(byTestId(page, 'btn-back')).toHaveCount(0);
      });
    }
  }
});

test.describe('S-5 "Settings" opened from the keyboard keep the focus and return it to the gear', () => {
  async function openFromKeyboard(page: Page): Promise<void> {
    await slowStart(page, { files: TWO });
    await gear(page).press('Enter');
    await expect(settingsDialog(page)).toBeVisible();
  }

  test('nothing else is touched', async ({ page }) => {
    await openFromKeyboard(page);
    await listComesUnderWindow(page, 2);
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, gear(page));
  });

  test('closed before the end of the reading', async ({ page }) => {
    await openFromKeyboard(page);
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, gear(page));
    await releaseList(page);
    await expect(rows(page)).toHaveCount(2);
    await expectFocus(page, gear(page));
  });

  test('the list of languages is open and stays open', async ({ page }) => {
    await openFromKeyboard(page);
    await byTestId(page, 'settings-language').press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(1);
    await listComesUnderWindow(page, 2);
    await expect(page.getByRole('listbox')).toHaveCount(1);
    await escape(page);
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, gear(page));
  });

  test('another folder is chosen, an empty one', async ({ page }) => {
    await openFromKeyboard(page);
    const change = settingsDialog(page).getByRole('button', { name: 'Change folder' });

    await change.press('Enter');
    await expect(settingsDialog(page)).toContainText(OTHER);
    await expect(change).toBeFocused();
    await listComesUnderWindow(page, 0);
    await expect(change).toBeFocused();
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, gear(page));
  });
});

test.describe('S-6 a window with nowhere to return the focus to: the list has it', () => {
  test('"Settings" pressed without the focus on the gear', async ({ page }) => {
    await slowStart(page, { files: TWO });
    await focusIsNowhere(page);
    await pressWithoutFocus(page, gear(page));
    await expect(settingsDialog(page)).toBeVisible();
    expect(await moves(page), 'specimen: the gear had no focus').not.toContain('focusin Settings');
    await listComesUnderWindow(page, 2);
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, rows(page).first());
    await expect(rows(page).first()).toContainText('Newer');
  });

  for (const { name, files, target } of [
    { name: 'two projects', files: TWO, target: 'project-row' },
    { name: 'the list is empty', files: {}, target: 'create-project-empty' },
  ] as const) {
    test(`the message of a crash, ${name}`, async ({ page }) => {
      await slowStart(page, { files, crashed: `${ROOT}/older` });
      await expect(anyDialog(page)).toHaveCount(1);
      await listComesUnderWindow(page, Object.keys(files).length);
      await escape(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expectFocus(page, byTestId(page, target).first());
    });
  }

  test('the question about closing: a project is still being written', async ({ page }) => {
    await prepare(page, { shouldHold: false });
    await openEmptySheet(page, { project: 'Chat', url: APP_URL });

    // The sheet breaks with a node unsaved and the last write hangs: the only way to the list with a write running
    await page.evaluate(() => {
      const testWindow = window as unknown as Stand;

      testWindow.__WRITES__.shouldRefuse = true;
      testWindow.__BREAK_SHEET__ = true;
    });

    await page.locator('[data-testid=palette-item][data-node-type=service]').press('Enter');
    const back = page.getByRole('alert').getByRole('button', { name: 'Back to projects' });

    await expect(back).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as Stand).__WRITES__.waiting.length))
      .toBeGreaterThan(0);
    await holdList(page);
    await back.click();
    await listWaits(page);
    await focusIsNowhere(page);
    await requestClose(page);
    await expect(byTestId(page, 'close-guard-dialog')).toHaveCount(1, { timeout: 15_000 });
    await listComesUnderWindow(page, 1);
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, rows(page).first());
  });
});

test.describe('S-7 the list does not take the focus a person has put on a button', () => {
  for (const { name, tabs, target, opens } of [
    { name: 'the gear', tabs: 1, target: gear, opens: 'Settings' },
    {
      name: '"New project"',
      tabs: 2,
      target: (page: Page) => byTestId(page, 'create-project'),
      opens: 'New project',
    },
  ]) {
    test(name, async ({ page }) => {
      await slowStart(page, { files: TWO });

      for (let i = 0; i < tabs; i += 1) {
        await page.keyboard.press('Tab');
      }

      await expect(target(page)).toBeFocused();
      await listComesUnderWindow(page, 2);
      await expect(target(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: opens, exact: true })).toBeVisible();
      await expect(byTestId(page, 'btn-back')).toHaveCount(0);
    });
  }
});

test.describe('S-8 the ordinary entry', () => {
  const broken = { [`${ROOT}/a/project.json`]: '{ nope', [`${ROOT}/b/project.json`]: '{ nope' };

  for (const { name, files, url, count, target } of [
    { name: 'start, two projects', files: TWO, url: APP_URL, count: 2, target: 'project-row' },
    { name: 'start in StrictMode', files: TWO, url: '/', count: 2, target: 'project-row' },
    { name: 'all are damaged', files: broken, url: APP_URL, count: 2, target: 'create-project' },
    { name: 'empty', files: {}, url: APP_URL, count: 0, target: 'create-project-empty' },
  ]) {
    test(name, async ({ page }) => {
      await slowStart(page, { files }, url);
      await focusIsNowhere(page);
      await releaseList(page);
      await expect(rows(page)).toHaveCount(count);
      await expectFocus(page, byTestId(page, target).first());
      expect(await moves(page), 'once').toEqual([`focusin ${target}`]);
    });
  }

  test('back from a project', async ({ page }) => {
    await prepare(page, { files: TWO, shouldHold: false });
    await page.goto(APP_URL);
    await rows(page).first().click();
    await expect(byTestId(page, 'btn-back')).toContainText('Newer');
    await holdList(page);
    await byTestId(page, 'btn-back').click();
    await listWaits(page);
    await focusIsNowhere(page);
    await releaseList(page);
    await expectFocus(page, rows(page).first());
    await expect(rows(page).first()).toContainText('Newer');
  });
});

test('S-10 the button that opened the window is gone with the empty list', async ({ page }) => {
  await prepare(page, { files: project(OTHER, 'Zed', 1), shouldHold: false });
  await page.goto(APP_URL);
  await expect(byTestId(page, 'create-project-empty')).toBeVisible();
  await holdList(page);
  await page.locator('main footer').getByRole('button', { name: 'Change folder' }).click();
  await listWaits(page);
  await byTestId(page, 'create-project-empty').click();
  await page.keyboard.type('Ab');
  await settle(page);
  await forget(page);
  await releaseList(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(byTestId(page, 'create-project-empty')).toHaveCount(0);
  await settle(page);
  await page.keyboard.type('cd');
  await expect(field(page)).toHaveValue('Abcd');
  expect(await moves(page), 'the focus did not move').toEqual([]);
  await cancel(page);
  await expect(anyDialog(page)).toHaveCount(0);
  await expectFocus(page, rows(page).first());
});

test.describe('one window for both buttons', () => {
  test('each button opens it, says so, and has the focus back', async ({ page }) => {
    await slowStart(page);
    await releaseList(page);
    const top = byTestId(page, 'create-project');
    const middle = byTestId(page, 'create-project-empty');

    await expect(middle).toBeFocused();

    for (const [button, other] of [
      [middle, top],
      [top, middle],
    ] as const) {
      for (const press of [
        () => button.click(),
        () => button.press('Enter'),
        () => pressWithoutFocus(page, button),
      ]) {
        await expect(button).toHaveRole('button');
        await expect(button).toHaveAccessibleName('New project');
        await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await press();
        await expect(page.getByRole('dialog', { name: 'New project', exact: true })).toHaveCount(1);
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(other).toHaveAttribute('aria-expanded', 'false');
        await expect(field(page)).toBeFocused();
        await escape(page);
        await expect(anyDialog(page)).toHaveCount(0);
        await expectFocus(page, button);
      }
    }
  });

  test('the name, the warning and the errors do not outlive the window', async ({ page }) => {
    await slowStart(page, { files: project(ROOT, 'Chat', 1) });
    await releaseList(page);
    await expect(rows(page)).toHaveCount(1);
    const message = anyDialog(page).getByRole('alert').or(anyDialog(page).getByRole('status'));
    const leave: (() => Promise<void>)[] = [
      () => page.keyboard.type('Chat'),
      () => page.keyboard.press('Enter'),
      async () => {
        await page.evaluate(() => {
          (window as unknown as Stand).__LIST__.shouldRefuse = true;
        });

        await page.keyboard.type('New');
        await page.keyboard.press('Enter');
      },
    ];

    for (const act of leave) {
      await byTestId(page, 'create-project').click();
      await expect(field(page)).toBeFocused();
      await act();
      await expect(message).toHaveCount(1);
      await escape(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await byTestId(page, 'create-project').click();
      await expect(field(page)).toHaveValue('');
      await expect(message).toHaveCount(0);
      await escape(page);
      await expect(anyDialog(page)).toHaveCount(0);
    }
  });

  test('Enter pressed twice makes one project', async ({ page }) => {
    await slowStart(page, { files: TWO });
    await releaseList(page);
    await expect(rows(page)).toHaveCount(2);
    await byTestId(page, 'create-project').click();
    await page.keyboard.type('Abcd');
    await holdWrites(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await releaseWrites(page);
    await expect(byTestId(page, 'btn-back')).toContainText('Abcd');
    await settle(page);
    expect(await projectsOnDisk(page)).toEqual(['Abcd', 'Newer', 'Older']);
  });
});

test.describe('a list longer than the window stays where it was scrolled to', () => {
  const MANY = Object.assign(
    {},
    ...Array.from({ length: 60 }, (_, i) => project(ROOT, `P${i}`, i)),
  ) as FileTexts;
  const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

  async function longList(page: Page): Promise<void> {
    await slowStart(page, { files: MANY });
    await releaseList(page);
    await expect(rows(page)).toHaveCount(60);
    await expectFocus(page, rows(page).first());
  }

  test('"Settings" without the focus on the gear', async ({ page }) => {
    await longList(page);

    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      window.scrollTo(0, document.documentElement.scrollHeight);
    });

    const at = await scrolled(page);

    expect(at, 'specimen: the page is scrolled').toBeGreaterThan(0);
    await expect(rows(page).first()).not.toBeInViewport();
    // The gear is above the screen now, so not a mouse
    await gear(page).evaluate((element: HTMLElement) => element.click());
    await expect(settingsDialog(page)).toBeVisible();
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, rows(page).first());
    expect(await scrolled(page)).toBe(at);
    await page.keyboard.press('Tab');
    await expect(rows(page).nth(1)).toBeFocused();
    await expect(rows(page).nth(1)).toBeInViewport({ ratio: 1 });
    // Specimen: an ordinary focus on the first row does scroll this page
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await rows(page)
      .first()
      .evaluate((element: HTMLElement) => element.focus());
    await expect.poll(() => scrolled(page)).toBeLessThan(at);
  });

  test('the window of a new project', async ({ page }) => {
    await longList(page);
    await page.evaluate(() => window.scrollTo(0, 60));
    await expect.poll(() => scrolled(page)).toBe(60);
    await expect(byTestId(page, 'create-project')).toBeInViewport({ ratio: 1 });
    await byTestId(page, 'create-project').click();
    await expect(field(page)).toBeFocused();
    await escape(page);
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFocus(page, byTestId(page, 'create-project'));
    expect(await scrolled(page)).toBe(60);
  });
});
