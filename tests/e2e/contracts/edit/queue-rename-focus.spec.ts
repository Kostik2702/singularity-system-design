// The caret and the undo of typed text belong to the browser, so jsdom cannot hold them.
import { expect, test, type Page } from '@playwright/test';
import { editor } from '@tests/fixtures/contracts/two-files';
import { byTestId, visibleUndoButton } from '@tests/e2e/editor/support';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

function field(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true });
}

function question(page: Page) {
  return page.getByRole('group', { name: /^Rename the message on 2/ });
}

function rename(page: Page) {
  return question(page).getByRole('button', { name: 'Rename' });
}

/** Autosave writes every edit of the document; null means nothing has been written yet. */
async function names(page: Page, contractsPath: string): Promise<string[] | null> {
  const text = await fileText(page, contractsPath);

  if (text === null) {
    return null;
  }

  const file = JSON.parse(text) as { edges: Record<string, { name: string }[]> };

  return ['e_oq', 'e_qb'].map((id) => file.edges[id]![0]!.name);
}

/** OrderCreated on two links, the first copy in edit, the caret at the end of the name. */
async function open(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await page.locator('[data-row-key="e_oq/m1"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await field(page).click();
  await page.keyboard.press('End');

  return contractsPath;
}

test('"X" inserted in the middle: the letter after "Rename" goes to the very end', async ({
  page,
}) => {
  const contractsPath = await open(page);

  for (let i = 0; i < 'Created'.length; i++) {
    await page.keyboard.press('ArrowLeft');
  }

  await page.keyboard.type('X');
  await expect(field(page)).toHaveValue('OrderXCreated');
  await page.keyboard.press('Enter');
  await rename(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Y');
  await expect(field(page)).toHaveValue('OrderXCreatedY');
  await expect.poll(() => names(page, contractsPath)).toEqual(['OrderXCreated', 'OrderXCreated']);
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  expect(await names(page, contractsPath)).toEqual(['OrderXCreated', 'OrderXCreated']);
  await expect(question(page)).toHaveCount(0);
});

/** Ctrl+Z in the field takes back the typing only: the rename stays in the file and on the undo button. */
async function expectFieldUndoKeepsRename(page: Page, contractsPath: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field(page)).toHaveValue('OrderCreated');
  await expect(field(page)).toBeFocused();
  await expect(visibleUndoButton(page)).toBeEnabled();
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  const written = await names(page, contractsPath);

  expect(written).toEqual(['OrderCreatedX', 'OrderCreatedX']);
}

for (const how of [
  'the button takes focus',
  'the button does not take focus, as in a Mac window',
] as const) {
  test(`Ctrl+Z in the field undoes the typed text, "Undo" undoes the rename: ${how}`, async ({
    page,
  }) => {
    const contractsPath = await open(page);

    await page.keyboard.type('X');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(field(page)).toBeFocused();
    await expect.poll(() => names(page, contractsPath)).toEqual(['OrderCreatedX', 'OrderCreatedX']);

    await expectFieldUndoKeepsRename(page, contractsPath);

    if (how !== 'the button takes focus') {
      // WebKit on macOS: a click on a button takes the focus off the field and puts it nowhere
      await visibleUndoButton(page).evaluate((element) =>
        element.addEventListener('mousedown', (event) => {
          event.preventDefault();
          (document.activeElement as HTMLElement).blur();
        }),
      );
    }

    await visibleUndoButton(page).click();
    await expect(field(page)).toHaveValue('OrderCreated');
    await expect(question(page)).toHaveCount(0);
    await expect(visibleUndoButton(page)).toBeDisabled();
    await expect(editor(page)).toBeVisible();
    await expect.poll(() => names(page, contractsPath)).toEqual(['OrderCreated', 'OrderCreated']);
  });
}

/** "A" is accepted, the question about the next "X" is open, the focus is on the rename button. */
async function askAgain(page: Page, isUndone = false): Promise<string> {
  const contractsPath = await open(page);

  await page.keyboard.type('A');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();

  if (isUndone) {
    await visibleUndoButton(page).click();
    await expect(field(page)).toHaveValue('OrderCreated');
    await field(page).click();
    await page.keyboard.press('End');
  }

  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  await expect(rename(page)).toBeFocused();

  return contractsPath;
}

function caret(page: Page) {
  return field(page).evaluate((element) => {
    const input = element as HTMLInputElement;

    return [input.selectionStart, input.selectionEnd];
  });
}

for (const [on, keys, value] of [
  ['Rename', 'ControlOrMeta+z', 'OrderCreated'],
  ['Revert', 'ControlOrMeta+z', 'OrderCreated'],
  ['Rename', 'ControlOrMeta+Shift+z', 'OrderCreatedA'],
  ['Revert', 'ControlOrMeta+Shift+z', 'OrderCreatedA'],
] as const) {
  test(`${keys} on "${on}": the question is closed, the focus is in the field, Esc stays in edit mode`, async ({
    page,
  }) => {
    await askAgain(page, keys.includes('Shift'));

    if (on === 'Revert') {
      await page.keyboard.press('Tab');
    }

    await expect(question(page).getByRole('button', { name: on })).toBeFocused();
    await page.keyboard.press(keys);
    await expect(question(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(value);
    expect(await caret(page)).toEqual([value.length, value.length]);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: 'publishes' })).toBeFocused();
  });
}

for (const where of ['the "Name" field', 'an empty spot', '"Undo" of the top bar'] as const) {
  test(`a click elsewhere with the focus on "Rename", ${where}: the field does not take the focus`, async ({
    page,
  }) => {
    await askAgain(page);
    const title = page.getByRole('textbox', { name: 'Title', exact: true });

    if (where === 'the "Name" field') {
      await title.click();
    } else if (where === 'an empty spot') {
      await byTestId(page, 'contracts-view').click({ position: { x: 5, y: 5 } });
    } else {
      await visibleUndoButton(page).click();
    }

    await expect(question(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue(
      where.startsWith('"Undo"') ? 'OrderCreated' : 'OrderCreatedA',
    );
    await expect(field(page)).not.toBeFocused();

    if (where === 'the "Name" field') {
      await expect(title).toBeFocused();
    }

    await expect(editor(page)).toBeVisible();
  });
}

/** Keeps every keydown of the document in `window.__ime`, with what it says about composition. */
async function recordKeys(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: unknown[] = [];

    Object.assign(window, { __ime: seen });
    document.addEventListener(
      'keydown',
      (event) => seen.push([event.key, event.isComposing, event.keyCode]),
      true,
    );
  });
}

/** Composes a word with a real input method and ends it with Enter, then sends the Enter that WebKit repeats. */
async function composeAndEnter(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const imeKey = (key: string) =>
    cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key,
      code: key,
      windowsVirtualKeyCode: 229,
    });

  await cdp.send('Input.imeSetComposition', {
    text: 'かな',
    selectionStart: 2,
    selectionEnd: 2,
  });
  await imeKey('Enter');
  await cdp.send('Input.insertText', { text: 'かな' });
  // WebKit delivers the same Enter once more after the composition has ended
  await imeKey('Enter');
}

for (const isAsked of [false, true]) {
  test(`real IME composition, question ${isAsked ? 'open' : 'not open'}: Enter only finishes the composition`, async ({
    page,
  }) => {
    const contractsPath = await open(page);

    await page.keyboard.type('X');

    if (isAsked) {
      await page.keyboard.press('ControlOrMeta+s');
    }

    await expect(question(page)).toHaveCount(isAsked ? 1 : 0);
    await recordKeys(page);
    await composeAndEnter(page);
    const keys = await page.evaluate(() => (window as unknown as { __ime: unknown[] }).__ime);

    expect(keys).toEqual([
      ['Enter', true, 229],
      ['Enter', false, 229],
    ]);
    await expect(field(page)).toHaveValue('OrderCreatedXかな');
    await expect(field(page)).toBeFocused();
    await expect(question(page)).toHaveCount(isAsked ? 1 : 0);
    await expect(visibleUndoButton(page)).toBeDisabled();
    await page.keyboard.press('Enter');

    if (!isAsked) {
      await expect(rename(page)).toBeFocused();
      await page.keyboard.press('Enter');
    }

    await expect(question(page)).toHaveCount(0);
    await expect
      .poll(() => names(page, contractsPath))
      .toEqual(['OrderCreatedXかな', 'OrderCreatedXかな']);
  });
}
