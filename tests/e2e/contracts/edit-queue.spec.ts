// SSD-478 CT-T5 (второй заход), группа «правка, очередь»: S-12.1…S-12.10, S-13.8, S-21.2.
// Н-2 B: имя и канал фиксируются при уходе с поля; при группе больше одной копии — вопрос «Rename the message on N connections?».
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  http,
  openWorld,
  AUTH_WORLD,
  selectEdge,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

function rows(page: Page) {
  return byTestId(page, 'contract-row');
}

function view(page: Page) {
  return byTestId(page, 'contracts-view');
}

function editor(page: Page) {
  return byTestId(page, 'contract-editor');
}

type UnknownRecord = Record<string, unknown> & { id: string };
type ContractsFile = { edges: Record<string, UnknownRecord[]> };

async function contractsOnDisk(
  page: Page,
  contractsPath: string,
  until: (contractsFile: ContractsFile) => boolean,
): Promise<ContractsFile> {
  let last: ContractsFile = { edges: {} };

  await expect
    .poll(
      async () => {
        const text = await fileText(page, contractsPath);

        if (text === null) {
          return false;
        }

        last = JSON.parse(text) as ContractsFile;

        return until(last);
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  return last;
}

/** Мир: у связи Order Service → Orders Queue и Orders Queue → Billing одно общее сообщение OrderCreated @ orders (группа 2). */
function message(id: string, name: string, channel: string, direction: string, extra = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction,
    ...extra,
  };
}

const SHARED: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [
      message('m1', 'OrderCreated', 'orders', 'forward', {
        payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
      }),
    ],
    e_qb: [
      message('m3', 'OrderCreated', 'orders', 'forward', {
        payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
      }),
    ],
    e_iq: [message('m5', 'StockReserved', 'stock', 'forward')],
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

test.describe('роли и участники', () => {
  test('S-12.1 роль по умолчанию — по стрелке: публикует на «→ очередь», читает на «очередь →»', async ({
    page,
  }) => {
    const contractsPath = await openEdge(page, { ...QUEUE_WORLD, contracts: {} }, 'e_oq');

    await page.getByRole('button', { name: 'Add message' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click(); // «New message» выбрано по умолчанию
    await expect(editor(page).getByRole('radio', { name: 'Publishes' })).toBeChecked();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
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

  test('S-12.2 публикует и читает через одну связь: две группы', async ({ page }) => {
    await openEdge(
      page,
      {
        ...QUEUE_WORLD,
        contracts: {
          e_oq: [
            message('m1', 'OrderCreated', 'orders', 'forward'),
            message('m2', 'PaymentFailed', 'payments', 'backward'),
          ],
        },
      },
      'e_oq',
    );
    const publishes = view(page).locator('[data-group="publishes"]');
    const reads = view(page).locator('[data-group="reads"]');

    await expect(publishes).toContainText('OrderCreated');
    await expect(publishes).not.toContainText('PaymentFailed');
    await expect(reads).toContainText('PaymentFailed');
    await expect(reads).not.toContainText('OrderCreated');
  });

  test('S-12.3 другие участники очереди не видны', async ({ page }) => {
    await openEdge(page, SHARED, 'e_oq');
    await expect(view(page)).toContainText('OrderCreated'); // контроль
    await expect(view(page)).not.toContainText('Inventory');
    await expect(view(page)).not.toContainText('Billing');
    await expect(view(page)).not.toContainText('StockReserved');
  });

  test('S-12.9 выбор из сообщений очереди: предложено StockReserved, участник Inventory не показан', async ({
    page,
  }) => {
    await openEdge(page, SHARED, 'e_qb');
    await page.getByRole('button', { name: 'Add message' }).click();
    const dialog = byTestId(page, 'pick-message-dialog');

    await expect(dialog).toContainText('StockReserved');
    await expect(dialog).not.toContainText('Inventory');
  });

  test('S-12.10 связь с очередью не типа Async: форма Data, ролей нет', async ({ page }) => {
    const world: World = {
      ...QUEUE_WORLD,
      edges: [{ id: 'e_dq', type: 'data', from: 'n_o', to: 'n_q' }],
      contracts: {},
    };
    const contractsPath = await openEdge(page, world, 'e_dq');

    await page.getByRole('button', { name: /^Add (contract|message)$/ }).click();
    const confirm = page.getByRole('button', { name: 'Add', exact: true });

    if (await confirm.isVisible()) {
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

test.describe('общее содержимое сообщения', () => {
  test('S-12.4 общее содержимое: поле, добавленное на одной связи, видно на другой; «used on 2 connections»', async ({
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
    // Д-06 (SSD-578): текст сообщения очереди вносится при уходе из поля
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

  test('S-12.5 то же имя в другой очереди — другое сообщение: поле не расходится по очередям', async ({
    page,
  }) => {
    const world: World = {
      ...SHARED,
      contracts: {
        ...SHARED.contracts,
        e_bau: [
          message('m9', 'OrderCreated', 'orders', 'forward', {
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

  test('S-12.6 пустое сообщение присоединяется к существующему: уведомление и поле orderId', async ({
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

  test('S-12.7 совпадение при своём описании — предупреждение, описание не перезаписано', async ({
    page,
  }) => {
    const world: World = {
      ...SHARED,
      contracts: {
        e_oq: SHARED.contracts!.e_oq!,
        e_qb: [
          message('m3', 'OrderPlaced', 'orders', 'forward', {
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

  test('S-12.8 удаление участия не удаляет общее содержимое; после последнего удаления сообщения нет среди предложенных', async ({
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
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => (contractsFile.edges.e_oq?.length ?? 0) === 0,
    );
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await clickEdge(page, 'e_qb');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add message' }).click();
    await expect(byTestId(page, 'pick-message-dialog')).not.toContainText('OrderCreated');
    // контроль: другие сообщения есть
    await expect(byTestId(page, 'pick-message-dialog')).toContainText('StockReserved');
  });
});

test.describe('переименование группы (Н-2 B)', () => {
  test('S-12.R1 группа 2: уход с поля — вопрос; «Rename» меняет имя на обеих связях', async ({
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

  test('S-12.R2 группа 2: «Revert» возвращает имя, файл не меняется', async ({ page }) => {
    const contractsPath = await openEdge(page, SHARED, 'e_qb');

    await open(page, 0);
    const name = editor(page).getByRole('textbox', { name: 'Message name', exact: true });

    await name.fill('OrderPlaced');
    await name.blur();
    await editor(page).getByRole('button', { name: 'Revert', exact: true }).click();
    await expect(name).toHaveValue('OrderCreated');
    expect(await fileText(page, contractsPath), 'ничего не записано').toBeNull();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('OrderCreated');
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await expect(rows(page).first()).toContainText('OrderCreated');
    await expect(view(page)).not.toContainText('OrderPlaced');
  });
});

test.describe('S-13.8, S-21.2', () => {
  test('S-13.8 смена роли на связи меняет выборку цепочки: сообщение пропадает', async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(view(page)).toContainText('OrderCreated @ orders'); // контроль
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: /Open on connection Orders Queue — Billing/ }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await editor(page).getByRole('radio', { name: 'Publishes' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(view(page)).not.toContainText('OrderCreated @ orders');
    await expect(view(page)).toContainText('RefundIssued @ refunds'); // другое сообщение осталось
  });

  test('S-21.2 дубль без названия: у копии нет названия, заголовок «GET /me»', async ({ page }) => {
    const contractsPath = (
      await openWorld(page, {
        ...AUTH_WORLD,
        contracts: { e_web_auth: [http('c2', { method: 'GET', path: '/me' })] },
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

test.describe('черновик без blur (FR-98), Ctrl+S', () => {
  test('группа 1: Ctrl+S фиксирует набранное имя, запись в файле, поле остаётся в фокусе', async ({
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

    expect(contractsFile.edges.e_iq![0]!.channel).toBe('stock'); // негатив: остальное не тронуто
    await expect(name).toBeFocused();
  });

  test('группа > 1: Ctrl+S открывает вопрос, файл не меняется; «Revert» оставляет прежнее имя', async ({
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
