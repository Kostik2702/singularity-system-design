// One hold of Enter does one action and does not press what gets the focus next. The auto-repeat is real: a second
// `keyboard.down` arrives with `repeat: true` at the focused element, and the browser itself makes the click.
import { expect, test, type Page } from '@playwright/test';
import { blockOf, editor, rows } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { nextTwoFrames } from '@tests/fixtures/performance/measure';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
} from './support/world';
import { order } from './support/rows';

test.use({ locale: 'en-US' });

const EDGE = 'e_web_auth';

function row(page: Page, id: string, edge = EDGE) {
  return page.locator(`[data-row-key="${edge}/${id}"]`);
}

function field(page: Page, name: string) {
  return page.getByRole('textbox', { name, exact: true });
}

function combobox(page: Page, name: string) {
  return page.getByRole('combobox', { name, exact: true, includeHidden: true });
}

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 2, name, exact: true });
}

function inRow(page: Page, id: string, name: string) {
  return page
    .locator(`[data-testid=contract-row][data-contract-id="${id}"]`)
    .getByRole('button', { name, exact: true });
}

async function repeats(page: Page, key: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await page.keyboard.down(key);
    await nextTwoFrames(page);
  }
}

/** A press and five auto-repeats, then the release. */
async function hold(page: Page, key = 'Enter'): Promise<void> {
  await repeats(page, key, 6);
  await page.keyboard.up(key);
  await nextTwoFrames(page);
}

async function expectList(page: Page, ids: string[]): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'list');
  expect(await order(page)).toEqual(ids);
}

/** Exactly that many steps in the history: undo while the button of the top bar is enabled. */
async function expectSteps(page: Page, count: number): Promise<void> {
  const undo = page.locator('[data-testid=btn-undo]:visible');

  for (let i = 0; i < count; i++) {
    await expect(undo).toBeEnabled();
    await undo.click();
    await nextTwoFrames(page);
  }

  await expect(undo).toBeDisabled();
}

async function openSchema(page: Page, ids: string[], extra: Record<string, unknown> = {}) {
  const contracts = ids.map((id) => createHttpEntry(id, { title: id, path: `/${id}`, ...extra }));
  const world = await openWorld(page, { ...AUTH_WORLD, contracts: { [EDGE]: contracts } });

  await selectEdge(page, 'Web App', 'Auth Service');

  return world;
}

async function openList(page: Page, ids: string[], extra: Record<string, unknown> = {}) {
  await openSchema(page, ids, extra);
  await enterContracts(page);
  await expect(row(page, ids[0]!)).toBeFocused();
}

async function openDetail(page: Page, id: string): Promise<void> {
  await row(page, id).click();
  await expect(heading(page, id)).toBeFocused();
}

async function openEdit(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  await openList(page, ['A'], extra);
  await openDetail(page, 'A');
  await buttonNamed(page, 'Edit').click();
  await expect(editor(page)).toBeVisible();
}

for (const [ids, at, key, left, next] of [
  [['A', 'B', 'C'], 'B', 'Enter', ['A', 'C'], 'C'],
  [['A', 'B', 'C'], 'C', 'Enter', ['A', 'B'], 'B'],
  [['A'], 'A', 'Enter', [], null],
  [['A', 'B', 'C'], 'B', 'NumpadEnter', ['A', 'C'], 'C'],
] as const) {
  test(`"Delete" on row ${at} of ${ids.join(', ')}, ${key}: one contract is deleted`, async ({
    page,
  }) => {
    await openList(page, [...ids]);
    await inRow(page, at, 'Delete contract').focus();
    await hold(page, key);
    await expectList(page, [...left]);
    await expect(next === null ? buttonNamed(page, 'Add contract') : row(page, next)).toBeFocused();
    await expectSteps(page, 1);
  });
}

test.describe('another button performs one action', () => {
  test.beforeEach(({ page }) => openList(page, ['A', 'B', 'C']));

  test('"Delete contract" in the detail: the list, the neighbour\'s detail is not opened', async ({
    page,
  }) => {
    await openDetail(page, 'B');
    await buttonNamed(page, 'Delete contract').focus();
    await hold(page);
    await expectList(page, ['A', 'C']);
    await expect(row(page, 'C')).toBeFocused();
  });

  for (const [label, name] of [
    ['Back to list', /^Back to list$/],
    ['Web App → Auth Service', /Web App → Auth Service/],
  ] as const) {
    test(`"${label}": the list, the detail is not opened again`, async ({ page }) => {
      await openDetail(page, 'B');
      await page.getByRole('button', { name }).first().focus();
      await hold(page);
      await expectList(page, ['A', 'B', 'C']);
      await expect(row(page, 'B')).toBeFocused();
    });
  }

  test('"Edit": edit mode turns on once, the focus is in "Path"', async ({ page }) => {
    await openDetail(page, 'B');
    await buttonNamed(page, 'Edit').focus();
    await hold(page);
    await expect(editor(page)).toBeVisible();
    await expect(field(page, 'Path')).toBeFocused();
    await expect(field(page, 'Path')).toHaveValue('/B');
  });

  test('"Duplicate" on a row: one copy, its detail in edit mode, one history step', async ({
    page,
  }) => {
    await inRow(page, 'B', 'Duplicate').focus();
    await hold(page);
    await expect(editor(page)).toBeVisible();
    await expect(field(page, 'Path')).toBeFocused();
    await buttonNamed(page, 'Back to list').click();
    await expect(rows(page)).toHaveCount(4);
    await expectSteps(page, 1);
    await expectList(page, ['A', 'B', 'C']);
  });

  test('"›": the next contract is shown, without skipping one', async ({ page }) => {
    await openDetail(page, 'A');
    await buttonNamed(page, 'Next contract').focus();
    await hold(page);
    await expect(heading(page, 'B')).toBeFocused();
  });

  test('"Undo" in the announcement, outside the view: the contract is back, the detail is not opened', async ({
    page,
  }) => {
    await row(page, 'B').focus();
    await page.keyboard.press('Delete');
    await expect(rows(page)).toHaveCount(2);
    await page.locator('footer:visible').getByRole('button', { name: 'Undo' }).focus();
    await hold(page);
    await expectList(page, ['A', 'B', 'C']);
    await expect(row(page, 'B')).toBeFocused();
  });
});

for (const how of ['the key is released', 'the window lost focus with no release'] as const) {
  test(`a new press opens the detail: ${how}`, async ({ page }) => {
    await openList(page, ['A', 'B', 'C']);
    await inRow(page, 'B', 'Delete contract').focus();
    await repeats(page, 'Enter', 6);
    await expectList(page, ['A', 'C']);
    await expect(row(page, 'C')).toBeFocused();

    if (how === 'the key is released') {
      await page.keyboard.up('Enter');
      await page.keyboard.press('Enter');
    } else {
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
      // `keyboard.down` without `up` repeats; only the protocol of the browser sends a new press without a release
      const cdp = await page.context().newCDPSession(page);
      const press = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };

      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: false, ...press });
    }

    await expect(heading(page, 'C')).toBeFocused();
  });
}

test('"Move down" on a list row: three steps to the end, the focus stays on the same button', async ({
  page,
}) => {
  await openList(page, ['A', 'B', 'C', 'D']);
  await inRow(page, 'A', 'Move down').focus();
  await hold(page);
  await expectList(page, ['B', 'C', 'D', 'A']);
  await expect(inRow(page, 'A', 'Move down')).toBeFocused();
  await expectSteps(page, 3);
});

test('"Move down" on a request body field: three steps to the end, the focus stays on the same button', async ({
  page,
}) => {
  const body = ['A', 'B', 'C', 'D'].map((name) => ({ id: `f_${name}`, name, type: 'string' }));

  await openEdit(page, { body });
  const block = blockOf(editor(page), 'Request body');
  const down = block
    .getByRole('row')
    .filter({ has: buttonNamed(page, 'Delete field A') })
    .getByRole('button', { name: 'Move down' });

  await down.focus();
  await hold(page);
  const names = block.getByRole('textbox', { name: 'Field', exact: true });

  await expect(names).toHaveCount(4);

  for (const [i, name] of ['B', 'C', 'D', 'A'].entries()) {
    await expect(names.nth(i)).toHaveValue(name);
  }

  await expect(down).toBeFocused();
  await expectSteps(page, 3);
});

test('a multiline field: holding the key adds six new lines', async ({ page }) => {
  await openEdit(page);
  const text = field(page, 'Behavior');

  expect(await text.evaluate((element) => element.tagName)).toBe('TEXTAREA');
  await text.focus();
  await hold(page);
  await expect(text).toHaveValue('\n'.repeat(6));
});

test('an item of an open dropdown: one press selects it', async ({ page }) => {
  await openEdit(page);
  await combobox(page, 'Method').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'PUT', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(combobox(page, 'Method')).toHaveText('PUT');
});

test('confirming in the "Add message" dialog creates the message', async ({ page }) => {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_iq');
  await enterContracts(page);
  await buttonNamed(page, 'Add message').click();
  const dialog = page.getByRole('dialog');

  await dialog.getByRole('radio', { name: /New message/ }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(field(page, 'Message name')).toBeFocused();
  await expect(field(page, 'Message name')).toHaveValue('');
});

for (const first of ['a press', 'a hold'] as const) {
  test(`a group message name: ${first} raises the question, a new press confirms`, async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await row(page, 'm1', 'e_oq').click();
    await buttonNamed(page, 'Edit').click();
    const name = field(page, 'Message name');
    const question = page.getByRole('group', { name: /^Rename the message/ });

    await name.fill('OrderPlaced');

    if (first === 'a press') {
      await page.keyboard.press('Enter');
    } else {
      await hold(page);
    }

    await expect(question).toBeVisible();
    await expect(question.getByRole('button', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(name).toHaveValue('OrderPlaced');
    await buttonNamed(page, 'Back to list').click();
    await expect(row(page, 'm1', 'e_oq')).toContainText('OrderPlaced');
  });
}

test.describe('the "Rename?" question and a held Enter', () => {
  const name = (page: Page) => field(page, 'Message name');
  const rename = (page: Page) => page.getByRole('group', { name: /^Rename the message/ });
  let contractsPath = '';
  /** Autosave writes every edit of the document; `null` means nothing is written yet. */
  const names = async (page: Page) => {
    const text = await fileText(page, contractsPath);

    if (text === null) {
      return null;
    }

    const file = JSON.parse(text) as { edges: Record<string, { name: string }[]> };

    return ['e_oq', 'e_qb'].map((id) => file.edges[id]![0]!.name);
  };

  test.beforeEach(async ({ page }) => {
    ({ contractsPath } = await openWorld(page, QUEUE_WORLD));
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await row(page, 'm1', 'e_oq').click();
    await buttonNamed(page, 'Edit').click();
    await name(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type('X');
  });

  test('holding on "Rename": one action, the focus is in the field', async ({ page }) => {
    await page.keyboard.press('Enter');
    await expect(rename(page).getByRole('button', { name: 'Rename' })).toBeFocused();
    await hold(page);
    await expect(name(page)).toBeFocused();
    await expect(name(page)).toHaveValue('OrderCreatedX');
    await expect(rename(page)).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await expect.poll(() => names(page)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    await page.keyboard.press('Enter');
    await nextTwoFrames(page);
    await expect(name(page)).toBeFocused();
    await expect(rename(page)).toHaveCount(0);
    await expectSteps(page, 1);
    await expect(name(page)).toHaveValue('OrderCreated');
  });

  test('the hold that opened the question does not confirm it; a new press in the field does', async ({
    page,
  }) => {
    await hold(page);
    await expect(rename(page)).toBeVisible();
    await expect(name(page)).toHaveValue('OrderCreatedX');
    await expectSteps(page, 0);
    expect(await names(page)).toBeNull();
    await page.keyboard.press('Shift+Tab');
    await expect(name(page)).toBeFocused();
    await expect(rename(page)).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(rename(page)).toHaveCount(0);
    await expect(name(page)).toBeFocused();
    await expect.poll(() => names(page)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    await expectSteps(page, 1);
  });
});

test('"Delete error" on gRPC: the "Status" list is closed, the neighbour\'s status is unchanged', async ({
  page,
}) => {
  await openWorld(page, {
    ...AUTH_WORLD,
    edges: [{ id: EDGE, type: 'grpc', from: 'n_web', to: 'n_auth' }],
    contracts: {
      [EDGE]: [
        {
          id: 'A',
          form: 'grpc',
          title: 'A',
          service: 'S',
          method: 'M',
          call: 'unary',
          errors: [
            { id: 'n', status: 'NOT_FOUND' },
            { id: 'i', status: 'INTERNAL' },
          ],
        },
      ],
    },
  });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await openDetail(page, 'A');
  await buttonNamed(page, 'Edit').click();
  await expect(combobox(page, 'Status')).toHaveCount(2);
  await buttonNamed(page, 'Delete error: Error 1').focus();
  await hold(page);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(combobox(page, 'Status')).toHaveCount(1);
  await expect(combobox(page, 'Status')).toContainText('INTERNAL');
  await expect(combobox(page, 'Status')).toBeFocused();
});

test('the "Method" list: opened once and not closed, the method is unchanged', async ({ page }) => {
  await openEdit(page);
  await combobox(page, 'Method').focus();
  await hold(page);
  await expect(page.getByRole('listbox')).toHaveCount(1);
  await expect(combobox(page, 'Method')).toHaveText('GET');
});

test('"Start over": the question dialog is open, nothing has been started', async ({ page }) => {
  const { contractsPath } = await openSchema(page, ['A']);

  await page.evaluate((path) => window.__SSD_TEST__!.putFile(path, '{bad'), contractsPath);
  await enterContracts(page);
  await expect(byTestId(page, 'contracts-block-text')).toBeVisible();
  await buttonNamed(page, 'Start over').focus();
  await hold(page);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(byTestId(page, 'contracts-block-text')).toHaveCount(1);
});

// The entry loads the code of the view and the file: the key is held until the focus lands, and five repeats more
for (const ids of [['A', 'B'], []]) {
  test(`entering the view, ${ids.length} contracts: nothing is opened or created`, async ({
    page,
  }) => {
    await openSchema(page, ids);
    await byTestId(page, 'contracts-entry').focus();
    await page.keyboard.down('Enter');
    const first = ids.length > 0 ? row(page, 'A') : buttonNamed(page, 'Add contract');

    await expect(first).toBeFocused();
    await repeats(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await nextTwoFrames(page);
    await expectList(page, ids);
    await expect(first).toBeFocused();
    await expect(page.locator('[data-testid=btn-undo]:visible')).toBeDisabled();
  });
}

test('"Back to diagram": the view does not reopen, a new press opens it', async ({ page }) => {
  await openList(page, ['A', 'B']);
  await buttonNamed(page, 'Back to diagram').first().focus();
  await page.keyboard.down('Enter');
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  await repeats(page, 'Enter', 5);
  await page.keyboard.up('Enter');
  await nextTwoFrames(page);
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, 'A')).toBeFocused();
});

test('space: nothing until release, then one contract is deleted', async ({ page }) => {
  await openList(page, ['A', 'B', 'C']);
  await inRow(page, 'B', 'Delete contract').focus();
  await repeats(page, ' ', 6);
  await expectList(page, ['A', 'B', 'C']);
  await page.keyboard.up(' ');
  await expect(rows(page)).toHaveCount(2);
  await nextTwoFrames(page);
  await expectList(page, ['A', 'C']);
  await expect(row(page, 'C')).toBeFocused();
});

/** Counts the key listeners on the document from the load of the page on; the returned call reads the number. */
async function countKeyListeners(page: Page) {
  await page.addInitScript(() => {
    const live: [string, unknown, boolean][] = [];
    const captured = (options: unknown) =>
      options === true || (options as { capture?: boolean } | null)?.capture === true;
    const at = (type: string, handler: unknown, options: unknown) =>
      live.findIndex(
        (listener) =>
          listener[0] === type && listener[1] === handler && listener[2] === captured(options),
      );
    const { addEventListener: add, removeEventListener: remove } = document;

    document.addEventListener = function (type: string, listener: unknown, options?: unknown) {
      if (/^key/.test(type) && at(type, listener, options) < 0) {
        live.push([type, listener, captured(options)]);
      }

      add.call(document, type, listener as EventListener, options as boolean);
    } as typeof document.addEventListener;

    document.removeEventListener = function (type: string, listener: unknown, options?: unknown) {
      const i = at(type, listener, options);

      if (i >= 0) {
        live.splice(i, 1);
      }

      remove.call(document, type, listener as EventListener, options as boolean);
    } as typeof document.removeEventListener;

    Object.assign(window, { __keys: live });
  });

  return () => page.evaluate(() => (window as unknown as { __keys: unknown[] }).__keys.length);
}

test('after leaving the view the document has as many key listeners as before entering', async ({
  page,
}) => {
  const listeners = await countKeyListeners(page);

  await openSchema(page, ['A']);
  const before = await listeners();

  await enterContracts(page);
  await expect(row(page, 'A')).toBeFocused();
  await buttonNamed(page, 'Back to diagram').first().click();
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  expect(await listeners()).toBe(before);
  await enterContracts(page);
  await expect(row(page, 'A')).toBeFocused();
  await buttonNamed(page, 'Back to diagram').first().focus();
  await page.keyboard.down('Enter');
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  // The key is still held, but the project screen holds the rule with its own listener: there is no extra one
  expect(await listeners()).toBe(before);
  await page.keyboard.up('Enter');
  expect(await listeners()).toBe(before);
});
