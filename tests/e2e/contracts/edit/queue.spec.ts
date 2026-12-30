// Editing queue messages (docs/contracts/requirements.md): name and channel are committed on leaving the field, and
// renaming a message used on several edges asks first.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  rows,
  editor,
  contractsOnDisk,
  type UnknownRecord,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  AUTH_WORLD,
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { contractsView } from '@tests/e2e/contracts/support/rows';

test.use({ locale: 'en-US' });

interface QueueMessage {
  name: string;
  channel: string;
  direction: string;
  [field: string]: unknown;
}

function message(id: string, fields: QueueMessage) {
  return { id, form: 'async', ...fields };
}

const SHARED: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [
      message('m1', {
        name: 'OrderCreated',
        channel: 'orders',
        direction: 'forward',
        payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
      }),
    ],
    e_qb: [
      message('m3', {
        name: 'OrderCreated',
        channel: 'orders',
        direction: 'forward',
        payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
      }),
    ],
    e_iq: [message('m5', { name: 'StockReserved', channel: 'stock', direction: 'forward' })],
  },
};

async function openEdge(page: Page, world: World, edgeId: string) {
  const { contractsPath } = await openWorld(page, world);

  await clickEdge(page, edgeId);
  await enterContracts(page);

  return contractsPath;
}

async function open(page: Page, i: number) {
  await rows(page).nth(i).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
}

test.describe('roles and participants', () => {
  test('the default role follows the arrow: publishes on "→ queue", reads on "queue →"', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, { ...QUEUE_WORLD, contracts: {} }, 'e_oq');

    await page.getByRole('button', { name: 'Add message' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click(); // "New message" is preselected.
    await expect(editor(page).getByRole('radio', { name: 'Publishes' })).toBeChecked();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await clickEdge(page, 'e_qb');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add message' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(editor(page).getByRole('radio', { name: 'Reads' })).toBeChecked();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        contractsFile.edges.e_qb?.[0]?.direction === 'forward' &&
        contractsFile.edges.e_oq?.[0]?.direction === 'forward',
    );
  });

  test('publishes and reads through one edge: two groups', async ({ page }) => {
    await openEdge(
      page,
      {
        ...QUEUE_WORLD,
        contracts: {
          e_oq: [
            message('m1', { name: 'OrderCreated', channel: 'orders', direction: 'forward' }),
            message('m2', { name: 'PaymentFailed', channel: 'payments', direction: 'backward' }),
          ],
        },
      },
      'e_oq',
    );
    const publishes = contractsView(page).locator('[data-group="publishes"]');
    const reads = contractsView(page).locator('[data-group="reads"]');

    await expect(publishes).toContainText('OrderCreated');
    await expect(publishes).not.toContainText('PaymentFailed');
    await expect(reads).toContainText('PaymentFailed');
    await expect(reads).not.toContainText('OrderCreated');
  });

  test('other queue participants are not visible', async ({ page }) => {
    await openEdge(page, SHARED, 'e_oq');
    await expect(contractsView(page)).toContainText('OrderCreated');
    await expect(contractsView(page)).not.toContainText('Inventory');
    await expect(contractsView(page)).not.toContainText('Billing');
    await expect(contractsView(page)).not.toContainText('StockReserved');
  });

  test('picking from queue messages: StockReserved is offered, participant Inventory is not shown', async ({
    page,
  }) => {
    await openEdge(page, SHARED, 'e_qb');
    await page.getByRole('button', { name: 'Add message' }).click();
    const dialog = byTestId(page, 'pick-message-dialog');

    await expect(dialog).toContainText('StockReserved');
    await expect(dialog).not.toContainText('Inventory');
  });

  test('a queue edge not of type Async: Data form, no roles', async ({ page }) => {
    const world: World = {
      ...QUEUE_WORLD,
      edges: [{ id: 'e_dq', type: 'data', from: 'n_o', to: 'n_q' }],
      contracts: {},
    };
    const contractsPath = await openEdge(page, world, 'e_dq');

    await page.getByRole('button', { name: /^Add (contract|message)$/ }).click();
    const confirm = page.getByRole('button', { name: 'Add', exact: true });

    const isConfirmShown = await confirm.isVisible();

    if (isConfirmShown) {
      await confirm.click();
    }

    await expect(editor(page).getByRole('group', { name: 'Operation' })).toBeVisible();
    await expect(editor(page).getByRole('radio', { name: 'Publishes' })).toHaveCount(0);
    await expect(editor(page).getByRole('radio', { name: 'Reads' })).toHaveCount(0);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_dq?.length === 1,
    );

    expect(contractsFile.edges.e_dq![0]!.form).toBe('data');
  });
});

test.describe('shared message content', () => {
  test('shared content: a field added on one edge shows on the other; "used on 2 connections"', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await open(page, 0);
    await expect(editor(page)).toContainText('This message is used on 2 connections');
    await editor(page).getByRole('button', { name: 'Add field: Payload' }).click();
    const row = editor(page)
      .locator('[data-block]')
      .filter({ has: page.getByRole('heading', { name: 'Payload', exact: true }) })
      .getByRole('row')
      .last();

    await row.getByRole('textbox', { name: 'Field', exact: true }).fill('total');
    // The text of a queue message reaches the model only when the field is left.
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges.e_oq?.[0]?.payload as UnknownRecord[] | undefined)?.[1]?.name ===
        'total',
    );

    expect(
      (contractsFile.edges.e_oq![0]!.payload as UnknownRecord[]).map((field) => field.name),
    ).toEqual(['orderId', 'total']);
    expect(
      (contractsFile.edges.e_qb![0]!.payload as UnknownRecord[]).map((field) => field.name),
    ).toEqual(['orderId', 'total']);
  });

  test('the same name in another queue is another message: the field does not spread across queues', async ({
    page,
  }) => {
    const world: World = {
      ...SHARED,
      contracts: {
        ...SHARED.contracts,
        e_bau: [
          message('m9', {
            name: 'OrderCreated',
            channel: 'orders',
            direction: 'forward',
            payload: [{ id: 'q1', name: 'auditId', type: 'string' }],
          }),
        ],
      },
    };
    const contractsPath = await openEdge(page, world, 'e_oq');

    await open(page, 0);
    await editor(page).getByRole('button', { name: 'Add field: Payload' }).click();
    await editor(page).getByRole('textbox', { name: 'Field', exact: true }).last().fill('total');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges.e_oq?.[0]?.payload as UnknownRecord[] | undefined)?.length === 2,
    );

    expect(
      (contractsFile.edges.e_bau![0]!.payload as UnknownRecord[]).map((field) => field.name),
    ).toEqual(['auditId']);
  });

  test('an empty message joins an existing one: a notice and the orderId field', async ({
    page,
  }) => {
    const world: World = { ...SHARED, contracts: { e_oq: SHARED.contracts!.e_oq! } };

    await openEdge(page, world, 'e_qb');
    await page.getByRole('button', { name: 'Add message' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await editor(page).getByRole('textbox', { name: 'Channel', exact: true }).fill('orders');
    await editor(page)
      .getByRole('textbox', { name: 'Message name', exact: true })
      .fill('OrderCreated');
    await editor(page).getByRole('textbox', { name: 'Message name', exact: true }).blur();
    await expect(editor(page)).toContainText('Queue message found, description filled in');
    await expect(editor(page).getByRole('textbox', { name: 'Field', exact: true })).toHaveValue(
      'orderId',
    );
  });

  test('a match with its own description warns, the description is not overwritten', async ({
    page,
  }) => {
    const world: World = {
      ...SHARED,
      contracts: {
        e_oq: SHARED.contracts!.e_oq!,
        e_qb: [
          message('m3', {
            name: 'OrderPlaced',
            channel: 'orders',
            direction: 'forward',
            payload: [{ id: 'z1', name: 'id', type: 'string' }],
          }),
        ],
      },
    };
    const contractsPath = await openEdge(page, world, 'e_qb');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('OrderCreated');
    await name.blur();
    await expect(editor(page)).toContainText(
      'The queue already has a message with this channel and name but a different description',
    );
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_qb?.[0]?.name === 'OrderCreated',
    );

    expect(
      (contractsFile.edges.e_qb![0]!.payload as UnknownRecord[]).map((field) => field.name),
    ).toEqual(['id']);
  });

  test('removing a participation keeps the shared content; after the last removal the message is not offered', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => (contractsFile.edges.e_qb?.length ?? 0) === 0,
    );
    const contractsFile = JSON.parse((await fileText(page, contractsPath))!) as ContractsFile;

    expect(
      (contractsFile.edges.e_oq![0]!.payload as UnknownRecord[]).map((field) => field.name),
    ).toEqual(['orderId']);
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => (contractsFile.edges.e_oq?.length ?? 0) === 0,
    );
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await clickEdge(page, 'e_qb');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add message' }).click();
    await expect(byTestId(page, 'pick-message-dialog')).not.toContainText('OrderCreated');
    await expect(byTestId(page, 'pick-message-dialog')).toContainText('StockReserved');
  });
});

test.describe('group rename', () => {
  test('a message of two connections: leaving the field asks; "Rename" changes the name on both edges', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('OrderPlaced');
    await name.blur();
    await expect(
      editor(page).getByRole('group', { name: 'Rename the message on 2 connections?' }),
    ).toBeVisible();
    await editor(page).getByRole('button', { name: 'Rename', exact: true }).click();
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_qb?.[0]?.name === 'OrderPlaced',
    );

    expect(contractsFile.edges.e_oq![0]!.name).toBe('OrderPlaced');
  });

  test('a message of two connections: "Revert" restores the name, the file does not change', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('OrderPlaced');
    await name.blur();
    await editor(page).getByRole('button', { name: 'Revert', exact: true }).click();
    await expect(name).toHaveValue('OrderCreated');
    expect(await fileText(page, contractsPath), 'nothing is written').toBeNull();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('OrderCreated');
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await expect(rows(page).first()).toContainText('OrderCreated');
    await expect(contractsView(page)).not.toContainText('OrderPlaced');
  });
});

test.describe('role change and duplicate', () => {
  test('changing a role on an edge changes the chain selection: the message disappears', async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(contractsView(page)).toContainText('OrderCreated @ orders');
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: /Open on connection Orders Queue — Billing/ }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await editor(page).getByRole('radio', { name: 'Publishes' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(contractsView(page)).not.toContainText('OrderCreated @ orders');
    await expect(contractsView(page)).toContainText('RefundIssued @ refunds');
  });

  test('a duplicate without a title: the copy has no title, the heading is "GET /me"', async ({
    page,
  }) => {
    const contractsPath = (
      await openWorld(page, {
        ...AUTH_WORLD,
        contracts: { e_web_auth: [createHttpEntry('c2', { method: 'GET', path: '/me' })] },
      })
    ).contractsPath;

    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await rows(page).first().getByRole('button', { name: 'Duplicate' }).click();
    await expect(editor(page)).toBeVisible();
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
    );

    expect(contractsFile.edges.e_web_auth![1]!.title ?? '').toBe('');
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).nth(1)).toContainText('GET /me');
  });
});

test.describe('a draft without blur, Ctrl+S', () => {
  test('a message of one connection: Ctrl+S commits the typed name, the entry is in the file, the field stays focused', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_iq');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('StockHeld');
    await expect(name).toBeFocused();
    await page.keyboard.press('ControlOrMeta+S');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_iq?.[0]?.name === 'StockHeld',
    );

    expect(contractsFile.edges.e_iq![0]!.channel).toBe('stock');
    await expect(name).toBeFocused();
  });

  test('group > 1: Ctrl+S opens the question, the file does not change; "Revert" keeps the old name', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('OrderPlaced');
    await page.keyboard.press('ControlOrMeta+S');
    await expect(
      editor(page).getByRole('group', { name: 'Rename the message on 2 connections?' }),
    ).toBeVisible();
    await editor(page).getByRole('button', { name: 'Revert', exact: true }).click();
    await expect(name).toHaveValue('OrderCreated');
    const text = await fileText(page, contractsPath);

    if (text !== null) {
      const contractsFile = JSON.parse(text) as ContractsFile;

      expect(contractsFile.edges.e_qb?.[0]?.name ?? 'OrderCreated').toBe('OrderCreated');
      expect(contractsFile.edges.e_oq?.[0]?.name ?? 'OrderCreated').toBe('OrderCreated');
    }
  });
});
