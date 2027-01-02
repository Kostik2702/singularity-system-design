/// <reference lib="dom" />
// Only the words are new: the calls to the disk, the marks, the order of the bars and the focus are typed from a run of
// the application as it was before them.
import { expect, test, type Page } from '@playwright/test';
import { buildAppFirst, expectFakeComplete, putOnDisk } from '@tests/e2e/platform/support';
import { project } from '@tests/e2e/save/foreign-support';
import { OTHER_CONTRACTS, lay, nudge, start } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState, schemaItem } from '@tests/e2e/save/support';
import { buttonNamed, diagramNameField } from '@tests/e2e/shared/locators';
import {
  WORDS,
  editOverForeign,
  expectWhole,
  fall,
  leftWindow,
  redBars,
  shoot,
  stay,
} from './support';

type WatchedWindow = Window & {
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
  __CALLS__: string[];
};

/** A refused save of the diagram that is taken out: a free name is looked for. */
const REFUSED_SAVE = [
  'exists project.json',
  'stat project.json',
  'read_text_file project.json',
  'exists schemas/x-2.json',
  'exists schemas/x-2.contracts.json',
  'exists schemas',
  'stat schemas',
  'exists schemas/x-2.json',
  'write_file_atomic schemas/x-2.json',
];
/** The yellow bar with two buttons, the bar with the cross, the reason. */
const THREE_BARS = ['status 2', 'alert 1', 'alert 0'];

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

/** Every call to the disk from now on: the command and the end of the path. */
async function watchDisk(page: Page, { hasFullDisk = false } = {}): Promise<void> {
  await page.evaluate((isFull) => {
    const watched = window as unknown as WatchedWindow;
    const { invoke } = watched.__TAURI_INTERNALS__;

    watched.__CALLS__ = [];

    watched.__TAURI_INTERNALS__.invoke = (command, args, init) => {
      const header = (init as { headers?: { path?: string } } | undefined)?.headers?.path ?? '';
      const path = (args as { path?: string } | undefined)?.path ?? decodeURIComponent(header);

      watched.__CALLS__.push(`${command.replace('plugin:fs|', '')} ${path.split('/chat/').at(-1)}`);

      if (isFull && command === 'write_file_atomic') {
        return Promise.reject(new Error('No space left on device (os error 28)'));
      }

      return invoke(command, args, init);
    };
  }, hasFullDisk);
}

function takeCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as WatchedWindow).__CALLS__.splice(0));
}

function countCalls(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as WatchedWindow).__CALLS__.length);
}

function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const element = document.activeElement;

    return element?.getAttribute('data-testid') ?? element?.textContent ?? undefined;
  });
}

/** With the window gone the focus is on the page with the message of the fall. */
function isOnError(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.activeElement?.querySelector('main[role=alert]') instanceof HTMLElement,
  );
}

/** The bars from the top: the role and how many buttons each has. */
function barsOf(page: Page) {
  return page
    .locator('[role=alert], [role=status]:has(button)')
    .evaluateAll((all) =>
      all.map(
        (bar) => `${bar.getAttribute('role') ?? ''} ${bar.querySelectorAll('button').length}`,
      ),
    );
}

/** The application learns of the loss when it writes the project for the other diagram. */
async function takeOutXray(page: Page, dir: string): Promise<void> {
  await putOnDisk(
    page,
    `${dir}/project.json`,
    project('prj_1', [['sch_z', 'Zulu', 'schemas/z.json']]),
  );
  await byTestId(page, 'schema-item')
    .filter({ hasText: 'Zulu' })
    .getByRole('button', { name: 'Rename' })
    .click();
  await diagramNameField(page).fill('Zulu two');
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, 'Zulu two')).toHaveCount(1);
}

test('the diagram is taken out of the project, a foreign file in place of its sheet', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: false });

  await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
  await takeOutXray(page, place.dir);
  await nudge(page);
  // The window would put the diagram under a free name
  await watchDisk(page, { hasFullDisk: true });
  await stay(page);
  const afterStay = { calls: await takeCalls(page), bars: await barsOf(page) };
  const focus = await focused(page);

  await page.setViewportSize({ width: 960, height: 600 });

  for (const bar of await page.locator('[role=alert], [role=status]:has(button)').all()) {
    await expectWhole(bar);
  }

  await shoot(page, 'three-bars-en');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => countCalls(page)).toBe(REFUSED_SAVE.length);
  await expectState(page, 'error');
  const afterSave = { calls: await takeCalls(page), bars: await barsOf(page) };

  await redBars(page).first().getByRole('button').click();

  expect({ afterStay, focus, afterSave, closed: await barsOf(page) }).toEqual({
    afterStay: { calls: REFUSED_SAVE, bars: THREE_BARS },
    focus: 'Zulu two',
    afterSave: { calls: REFUSED_SAVE, bars: THREE_BARS },
    closed: ['status 2', 'alert 0'],
  });
});

test('the screen falls without the contracts, then "Done"', async ({ page }) => {
  const place = await start(page, { language: 'en', autosave: true });

  await editOverForeign(page, place, { part: 'contracts', language: 'en' });
  await watchDisk(page);
  await fall(page);
  await expect(leftWindow(page)).toHaveCount(1);
  const calls = await takeCalls(page);
  const marks = await leftWindow(page)
    .locator('[data-testid], [role], button')
    .evaluateAll((all) =>
      all.map(
        (element) =>
          element.getAttribute('data-testid') ?? element.getAttribute('role') ?? element.tagName,
      ),
    );
  const focus = await focused(page);

  await buttonNamed(page, WORDS.en.done).click();
  await expect(leftWindow(page)).toHaveCount(0);

  expect({ calls, marks, focus, isErrorFocused: await isOnError(page) }).toEqual({
    calls: [
      'exists project.json',
      'stat project.json',
      'read_text_file project.json',
      'exists schemas/x.json',
      'stat schemas/x.json',
      'read_file schemas/x.json',
      'stat schemas/x.contracts.json',
      'exists schemas/x.contracts.json',
      'stat schemas/x.contracts.json',
      'read_file schemas/x.contracts.json',
    ],
    marks: ['left-unsaved-dialog', 'alert', 'BUTTON'],
    focus: 'Done',
    isErrorFocused: true,
  });
});
