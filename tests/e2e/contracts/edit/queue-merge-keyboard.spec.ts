// Queue message editing by keyboard and top-bar buttons: a lost draft, extra history steps, focus
// after a merge. Messages merge only when a field is left (docs/contracts/requirements.md).
import { expect, test } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  editor,
  contractsOnDisk,
  type UnknownRecord,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { QUEUE_WORLD, fileText, type World } from '@tests/e2e/contracts/support/world';
import {
  announcement,
  behavior,
  description,
  message,
  openFirst,
  retype,
  MERGED,
  USED_ON_2,
} from '@tests/e2e/contracts/support/queue-merge';

test.use({ locale: 'en-US' });

/** Same name and channel with different content on the two edges. */
const CONFLICT: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [message('m1', { description: 'Order created' })],
    e_qb: [message('m3', { description: 'Order' })],
  },
};

test.describe('queue messages edited by keyboard and the top bar', () => {
  test('top bar "Undo" with a draft: unavailable until the typing is applied; after Tab one step undoes merge and typing', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await retype(page, behavior(page), 'Order');
    // Nothing is in the history yet, so the button is disabled.
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    await byTestId(page, 'btn-undo').click();
    await expect(behavior(page)).toHaveValue('Order created');
    await expect(editor(page)).not.toContainText(USED_ON_2);

    // The merged state never reached the file or was taken back: either no snapshot, or both descriptions are the
    // original ones.
    await expect
      .poll(async () => {
        const text = await fileText(page, contractsPath);

        if (text === null) {
          return 'unwritten';
        }

        const contractsFile = JSON.parse(text) as ContractsFile;

        return `${String(description(contractsFile, 'e_oq'))}/${String(description(contractsFile, 'e_qb'))}`;
      })
      .toMatch(/^(unwritten|Order created\/Order)$/);

    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  });

  test('focus after a merge on Tab stays on the next editor field', async ({ page }) => {
    await openFirst(page, CONFLICT, 'e_oq');
    await retype(page, behavior(page), 'Order');
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    const isInEditor = await page.evaluate(() => {
      const active = document.activeElement;
      const editorElement = document.querySelector('[data-testid="contract-editor"]');

      if (editorElement === null || active === document.body) {
        return false;
      }

      return editorElement.contains(active);
    });

    expect(isInEditor).toBe(true);
  });

  test('message example: a match during typing does not overwrite the example on edge in', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { example: '{"id":12}' })],
        e_qb: [message('m3', { example: '{"id":1}' })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const schemaX = editor(page).getByRole('textbox', { name: 'Message example', exact: true });

    await schemaX.click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(schemaX).toHaveValue('{"id":1}');
    await page.keyboard.type('3');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_oq']?.[0]?.['example'] === '{"id":13}',
    );

    expect(contractsFile.edges['e_qb']?.[0]?.['example']).toBe('{"id":1}');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });

  test('"Done" while typing: the text is in the read-only detail and in the file', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' D');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(byTestId(page, 'contract-detail')).toContainText('Order created D');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created D',
    );
  });

  test('Ctrl+S then Tab at once: one write, and one undo restores the original description', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 2');
    await page.keyboard.press('ControlOrMeta+S');
    await page.keyboard.press('Tab');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created 2',
    );
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(behavior(page)).toHaveValue('Order created');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created',
    );
  });

  test('single-line field (processing error code): a match during typing does not overwrite the copy on edge in', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { errors: [{ id: 'r1', code: 'E42' }] })],
        e_qb: [message('m3', { errors: [{ id: 'r1', code: 'E4' }] })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const code = editor(page).getByRole('textbox', { name: 'Code', exact: true });

    await code.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await expect(code).toHaveValue('E4');
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    const codeOf = (contractsFile: ContractsFile, edgeId: string) =>
      ((contractsFile.edges[edgeId]?.[0]?.['errors'] as UnknownRecord[] | undefined) ?? [])[0]?.[
        'code'
      ];
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => codeOf(contractsFile, 'e_oq') === 'E47',
    );

    expect(codeOf(contractsFile, 'e_qb')).toBe('E4');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });
});
