// Under an open window or an unfolded list the keys do not belong to the sheet.
import { expect, test, type Page } from '@playwright/test';
import { openExportDialog } from '@tests/e2e/export/support';
import {
  dropNode,
  nodes,
  openEmptySheet,
  selectNode,
  takeSnapshot,
  byTestId,
  undoButton,
  redoButton,
} from './support';

test.use({ locale: 'en-US' });

/**
 * Two nodes, the first selected, with history both to undo and to redo (a third node dropped and undone):
 * without that a check that "Control+z changes nothing" would be empty.
 */
async function prepareSheet(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Keys' });
  await dropNode(page, 'service', { x: 300, y: 300 });
  await dropNode(page, 'client', { x: 600, y: 300 });
  await dropNode(page, 'database', { x: 450, y: 520 });
  await undoButton(page).click();
  await expect(nodes(page)).toHaveCount(2);
  await expect(undoButton(page)).toBeEnabled();
  await expect(redoButton(page)).toBeEnabled();
  await selectNode(page, nodes(page).first());
}

async function sheetState(page: Page) {
  const shot = await takeSnapshot(page);

  return {
    nodes: shot.nodes,
    undo: await undoButton(page).isEnabled(),
    redo: await redoButton(page).isEnabled(),
  };
}

interface Window {
  name: string;
  open: (page: Page) => Promise<void>;
  dialog: string;
}

const WINDOWS: Window[] = [
  { name: 'export dialog', open: openExportDialog, dialog: 'export-dialog' },
  {
    name: 'the settings dialog',
    open: async (page) => {
      await byTestId(page, 'btn-settings').click();
      await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    },
    dialog: 'settings-dialog',
  },
];
const KEYS = ['Delete', 'Backspace', 'Control+z', 'Control+Shift+z'] as const;

async function expectFocusInside(page: Page, dialog: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          document.querySelector(`[data-testid=${id}]`)?.contains(document.activeElement) === true,
        dialog,
      ),
    )
    .toBe(true);
}

/** Presses the key and makes sure neither the sheet nor the history changed; waits for a state, not for time. */
async function expectKeyIgnored(
  page: Page,
  key: string,
  expected: Awaited<ReturnType<typeof sheetState>>,
) {
  await page.keyboard.press(key);
  await expect
    .poll(() => sheetState(page), { message: `${key}: the sheet and history do not change` })
    .toEqual(expected);
  await expect(nodes(page)).toHaveCount(2);
}

for (const testWindow of WINDOWS) {
  test.describe(`Editor: sheet keys under an open dialog: ${testWindow.name}`, () => {
    const placements: { label: string; prepare: (page: Page) => Promise<void> }[] = [
      {
        label: 'focus inside the dialog',
        prepare: async (page) => expectFocusInside(page, testWindow.dialog),
      },
      {
        label: 'focus on body',
        prepare: async (page) => {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await expect
            .poll(() => page.evaluate(() => document.activeElement === document.body))
            .toBe(true);
        },
      },
    ];

    if (testWindow.dialog === 'settings-dialog') {
      placements.push({
        label: 'the language list open',
        prepare: async (page) => {
          await byTestId(page, 'settings-language').click();
          await expect(page.getByRole('option').first()).toBeVisible();
        },
      });
    }

    for (const placement of placements) {
      for (const key of KEYS) {
        test(`${testWindow.name}, ${placement.label}: ${key} changes neither the sheet nor history`, async ({
          page,
        }) => {
          await prepareSheet(page);
          const before = await sheetState(page);

          await testWindow.open(page);
          await placement.prepare(page);

          await expectKeyIgnored(page, key, before);
          await expect(byTestId(page, testWindow.dialog)).toBeVisible();
          await expect(nodes(page).first()).toHaveAttribute('data-selected', 'true');
        });
      }
    }

    test(`${testWindow.name}: after closing, the keys work again (Delete removes, Control+z restores)`, async ({
      page,
    }) => {
      await prepareSheet(page);
      await testWindow.open(page);

      if (testWindow.dialog === 'settings-dialog') {
        await byTestId(page, 'settings-language').click();
        await expect(page.getByRole('option').first()).toBeVisible();
        await page.keyboard.press('Escape'); // The list closes first
        await expect(page.getByRole('option')).toHaveCount(0);
        await expect(byTestId(page, testWindow.dialog)).toBeVisible();
      }

      await page.keyboard.press('Escape');
      await expect(byTestId(page, testWindow.dialog)).toHaveCount(0);
      await expect(nodes(page).first()).toHaveAttribute('data-selected', 'true');

      await page.keyboard.press('Delete');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
      await page.keyboard.press('Control+Shift+z');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
      await selectNode(page, nodes(page).first());
      await page.keyboard.press('Backspace');
      await expect(nodes(page)).toHaveCount(1);
    });

    test(`${testWindow.name}: Control+s does not close the dialog or break the page`, async ({
      page,
    }) => {
      const errors: string[] = [];

      page.on('pageerror', (error) => errors.push(error.message));
      await prepareSheet(page);
      const before = await sheetState(page);

      await testWindow.open(page);

      await page.keyboard.press('Control+s');
      await expect(byTestId(page, testWindow.dialog)).toBeVisible();
      await expect.poll(() => sheetState(page)).toEqual(before);

      await page.keyboard.press('Escape');
      await expect(byTestId(page, testWindow.dialog)).toHaveCount(0);
      await expect(byTestId(page, 'canvas')).toBeVisible();
      await expect(nodes(page)).toHaveCount(2);
      expect(errors, 'there are no page errors').toEqual([]);
    });
  });
}

test.describe('Editor: sheet keys under an open inspector list', () => {
  for (const key of ['Delete', 'Control+z'] as const) {
    test(`the type list open in the inspector (no dialog): ${key} does not change the sheet`, async ({
      page,
    }) => {
      await prepareSheet(page);
      const before = await sheetState(page);

      await byTestId(page, 'inspector-type').click();
      await expect(page.getByRole('option').first()).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await expectKeyIgnored(page, key, before);

      await page.keyboard.press('Escape');
      await expect(page.getByRole('option')).toHaveCount(0);
      await page.keyboard.press('Delete');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
    });
  }
});
