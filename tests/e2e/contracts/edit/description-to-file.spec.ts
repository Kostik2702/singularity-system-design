// Descriptions of fields are typed with a real keyboard, and the result is read from the contracts file.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  box,
  contractsOnDisk,
  editor,
  saved,
  type ContractsFile,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import {
  EDGE,
  bodyOf,
  descriptionAt,
  editFirst,
  fieldRow,
  openEdit,
} from '@tests/e2e/contracts/support/description-field';

test.use({ locale: 'en-US' });

function bodyIn(contractsFile: ContractsFile, edge = EDGE, key = 'body') {
  return (contractsFile.edges[edge]?.[0]?.[key] ?? []) as UnknownRecord[];
}

/** The descriptions of the fields by id in the file, once the file has reached `until`. */
async function fileAfter(
  page: Page,
  contractsPath: string,
  until: (body: UnknownRecord[]) => boolean,
) {
  const contractsFile = await contractsOnDisk(page, contractsPath, (contractsFile) =>
    until(bodyIn(contractsFile)),
  );

  await saved(page);

  return Object.fromEntries(bodyIn(contractsFile).map((field) => [field.id, field.description]));
}

function nameIs(id: string, name: string) {
  return (body: UnknownRecord[]) => body.some((field) => field.id === id && field.name === name);
}

test.describe('line breaks reach the file', () => {
  const reopened = async (page: Page, want: string) => {
    await page.reload();
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await editFirst(page);
    await expect(descriptionAt(page, 0)).toHaveValue(want);
  };

  for (const [name, enters, want] of [
    ['Enter and two', 1, 'one\ntwo'],
    ['Enter twice and two', 2, 'one\n\ntwo'],
  ] as const) {
    test(name, async ({ page }) => {
      const contractsPath = await openEdit(page, bodyOf(['one']));

      await descriptionAt(page, 0).click();
      await page.keyboard.press('End');

      for (let i = 0; i < enters; i++) {
        await page.keyboard.press('Enter');
      }

      await page.keyboard.type('two');
      await contractsOnDisk(
        page,
        contractsPath,
        (contractsFile) => bodyIn(contractsFile)[0]?.description === want,
      );
      await reopened(page, want);
    });
  }

  test('pasting three lines from the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const contractsPath = await openEdit(page, bodyOf(['one']));

    await page.evaluate(() => navigator.clipboard.writeText('+a\r\nb\r\nc'));
    await descriptionAt(page, 0).click();
    await page.keyboard.press('End');
    await page.keyboard.press('ControlOrMeta+v');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile)[0]?.description === 'one+a\nb\nc',
    );
    await reopened(page, 'one+a\nb\nc');
  });
});

test.describe('an untouched description stays as it was', () => {
  test("one\\ntwo: editing this field's name and type and the next field's description", async ({
    page,
  }) => {
    const contractsPath = await openEdit(page, bodyOf(['one\ntwo', 'x']));

    await box(fieldRow(page, 0), 'Field').fill('renamed');
    await fieldRow(page, 0).getByRole('combobox', { name: 'Type' }).click();
    await page.getByRole('option', { name: 'number', exact: true }).click();
    await descriptionAt(page, 1).fill('near');
    const got = await fileAfter(
      page,
      contractsPath,
      (body) =>
        nameIs('p1', 'renamed')(body) &&
        body[0]?.type === 'number' &&
        body[1]?.description === 'near',
    );

    expect(got).toEqual({ p1: 'one\ntwo', p2: 'near' });
  });

  test('one\\ntwo: moving the field down and deleting another one', async ({ page }) => {
    const contractsPath = await openEdit(page, bodyOf(['one\ntwo', 'x', 'y']));

    await fieldRow(page, 0).getByRole('button', { name: 'Move down' }).click();
    await page.getByRole('button', { name: 'Delete field f3' }).click();
    const got = await fileAfter(
      page,
      contractsPath,
      (body) => body.map((field) => field.id).join() === 'p2,p1',
    );

    expect(got).toEqual({ p2: 'x', p1: 'one\ntwo' });
  });

  test('one\\r\\ntwo: entering the description, leaving with Tab and editing the name', async ({
    page,
  }) => {
    const contractsPath = await openEdit(page, bodyOf(['one\r\ntwo', 'x']));

    await descriptionAt(page, 0).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Tab');
    await box(fieldRow(page, 0), 'Field').fill('renamed');
    const got = await fileAfter(page, contractsPath, nameIs('p1', 'renamed'));

    expect(got).toEqual({ p1: 'one\r\ntwo', p2: 'x' });
  });
});

for (const [name, text] of [
  ['one\\ntwo', 'one\ntwo'],
  ['one\\r\\ntwo', 'one\r\ntwo'],
] as const) {
  test(`${name}: adding "!", undo and redo`, async ({ page }) => {
    const contractsPath = await openEdit(page, bodyOf([text]));
    const field = descriptionAt(page, 0);

    await field.click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile)[0]?.description === 'one\ntwo!',
    );
    await byTestId(page, 'btn-undo').click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile)[0]?.description === text,
    );
    await expect(field).toHaveValue('one\ntwo');
    await byTestId(page, 'btn-redo').click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile)[0]?.description === 'one\ntwo!',
    );
  });
}

test.describe('a queue message on two edges', () => {
  const shared = (id: string, description: string): UnknownRecord => ({
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'p1', name: 'orderId', type: 'string', description }],
  });
  const openQueue = async (page: Page, text: string) => {
    const { contractsPath } = await openWorld(page, {
      ...QUEUE_WORLD,
      contracts: { e_oq: [shared('m1', text)], e_qb: [shared('m3', text)] },
    });

    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await editFirst(page);

    return contractsPath;
  };

  const both = (contractsFile: ContractsFile) =>
    ['e_oq', 'e_qb'].map((edge) => bodyIn(contractsFile, edge, 'payload')[0]?.description);

  test('typed text waits until the field loses focus, then reaches both edges; one undo reverts it', async ({
    page,
  }) => {
    const contractsPath = await openQueue(page, 'old');
    const field = descriptionAt(page, 0, 'payload');

    // The name is edited: the file is written, and any loss of the descriptions would show in it
    await box(fieldRow(page, 0, 'payload'), 'Field').fill('orderKey');
    await page.keyboard.press('Tab');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile, 'e_qb', 'payload')[0]?.name === 'orderKey',
    );
    await saved(page);
    await field.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await expect(field).toHaveValue('one\ntwo');
    await expect(field).toBeFocused();
    await saved(page);
    expect(both(await contractsOnDisk(page, contractsPath, () => true))).toEqual(['old', 'old']);
    await page.keyboard.press('Tab');
    await contractsOnDisk(page, contractsPath, (contractsFile) =>
      both(contractsFile).every((description) => description === 'one\ntwo'),
    );
    await byTestId(page, 'btn-undo').click();
    await contractsOnDisk(page, contractsPath, (contractsFile) =>
      both(contractsFile).every((description) => description === 'old'),
    );
    await expect(field).toHaveValue('old');
    await expect(box(fieldRow(page, 0, 'payload'), 'Field')).toHaveValue('orderKey');
  });

  test('queue, one\\r\\ntwo: entering and Tab do not change the description, nor does editing the name', async ({
    page,
  }) => {
    const contractsPath = await openQueue(page, 'one\r\ntwo');

    await descriptionAt(page, 0, 'payload').click();
    await page.keyboard.press('Tab');
    await box(fieldRow(page, 0, 'payload'), 'Field').fill('renamed');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => bodyIn(contractsFile, 'e_oq', 'payload')[0]?.name === 'renamed',
    );

    expect(both(contractsFile)).toEqual(['one\r\ntwo', 'one\r\ntwo']);
  });

  test('queue, one\\r\\ntwo: after adding "!", undo restores the old bytes', async ({ page }) => {
    const contractsPath = await openQueue(page, 'one\r\ntwo');

    await descriptionAt(page, 0, 'payload').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('!');
    await page.keyboard.press('Tab');
    await contractsOnDisk(page, contractsPath, (contractsFile) =>
      both(contractsFile).every((description) => description === 'one\ntwo!'),
    );
    await byTestId(page, 'btn-undo').click();
    await contractsOnDisk(page, contractsPath, (contractsFile) =>
      both(contractsFile).every((description) => description === 'one\r\ntwo'),
    );
  });
});

/** Names the new field and walks from its name to the description by Tab. */
async function expectTabToDescription(page: Page, row: Locator): Promise<void> {
  await expect(box(row, 'Field')).toBeFocused();
  await page.keyboard.type('note');
  await page.keyboard.press('Tab');
  await expect(row.getByRole('combobox', { name: 'Type' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.getByRole('switch', { name: 'Req.' })).toBeFocused();
  await page.keyboard.press('Tab');
}

test('keyboard, screen reader and the number of undo steps', async ({ page }) => {
  await openEdit(page, bodyOf(['first']));
  const undo = byTestId(page, 'btn-undo');
  /** Adds a field with a description and returns how many steps of undo lead back to the start. */
  const steps = async (lines: string[]) => {
    await expect(undo).toBeDisabled();
    await page.getByRole('button', { name: 'Add field: Request body' }).click();
    const row = fieldRow(page, 1);

    await expectTabToDescription(page, row);
    const field = box(row, 'Description');

    await expect(field).toBeFocused();
    await expect(field).toHaveCount(1);

    for (const [i, line] of lines.entries()) {
      if (i > 0) {
        await page.keyboard.press('Enter');
      }

      await page.keyboard.type(line);
    }

    await page.keyboard.press('Tab');
    await expect(row.getByRole('button', { name: 'Move up' })).toBeFocused();
    await expect(field).toHaveValue(lines.join('\n'));
    // A screen reader meets the description once: the hidden copy is not in the name of the cell
    const cell = await row.getByRole('cell').nth(3).ariaSnapshot();

    expect(cell).toContain(`cell "Description ${lines.join(' ')}"`);
    let count = 0;

    let isUndoable = await undo.isEnabled();

    while (isUndoable) {
      await undo.click();
      count++;
      isUndoable = await undo.isEnabled();
    }

    await expect(editor(page).locator('[data-block="body"] tbody tr')).toHaveCount(1);

    return count;
  };

  const one = await steps(['zebra']);
  const two = await steps(['zebra', 'two']);

  expect(one).toBeGreaterThan(0);
  expect(two).toBe(one);
});

test.describe('the other fields stay as they were', () => {
  // The heights are those of the fields before the description could grow
  const REST: [string, (page: Page) => ReturnType<typeof box>, number, string, string][] = [
    [
      'the behaviour description',
      (page) => box(editor(page), 'Behavior'),
      64.5625,
      'vertical',
      'one\ntwo',
    ],
    [
      'the request example',
      (page) => box(editor(page), 'Request body example'),
      82.75,
      'vertical',
      'one\ntwo',
    ],
    ['the field name', (page) => box(fieldRow(page, 0), 'Field'), 32, 'none', 'onetwo'],
    [
      'the HTTP response description',
      (page) =>
        editor(page)
          .locator('input')
          .and(box(editor(page), 'Description'))
          .last(),
      32,
      'none',
      'onetwo',
    ],
  ];

  for (const [name, at, height, resize, want] of REST) {
    test(name, async ({ page }) => {
      await openEdit(page, bodyOf(['x']));
      const field = at(page);
      const look = () =>
        field.evaluate((element) => ({
          height: element.getBoundingClientRect().height,
          resize: getComputedStyle(element).resize,
        }));
      const before = await look();

      expect(before.height).toBeCloseTo(height, 0);
      expect(before.resize).toBe(resize);
      await field.fill('one');
      await page.keyboard.press('Enter');
      await page.keyboard.type('two');
      await expect(field).toHaveValue(want);
      expect(await look()).toEqual(before);
    });
  }
});
