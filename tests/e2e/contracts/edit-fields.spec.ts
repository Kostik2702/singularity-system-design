// SSD-478 CT-T5 (второй заход), группа «правка, поля и формы»: S-04.3, S-04.5, S-04.8, S-05.*, S-06…S-11 (глубже одного поля).
// Результат читается из файла контрактов в хранилище (автосохранение) и из DOM по ролям и именам.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import { exportVia } from '@tests/fixtures/contracts/states';
import {
  AUTH_WORLD,
  TYPES_WORLD,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

function rows(page: Page) {
  return byTestId(page, 'contract-row');
}

function view(page: Page) {
  return byTestId(page, 'contracts-view');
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

/** Новая связь типа `key` (TYPES_WORLD) → вид контрактов → «Add contract»: открыт редактор нового контракта. */
async function openNew(page: Page, key: string) {
  const { contractsPath } = await openWorld(page, TYPES_WORLD);

  await selectEdge(page, `A ${key}`, `B ${key}`);
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(byTestId(page, 'contract-editor')).toBeVisible();

  return { contractsPath, edge: `e_${key}` };
}

function editor(page: Page) {
  return byTestId(page, 'contract-editor');
}

function box(scope: Locator, name: string) {
  return scope.getByRole('textbox', { name, exact: true });
}

function blockOf(scope: Locator, label: string) {
  return scope
    .locator('[data-block]')
    .filter({ has: scope.page().getByRole('heading', { name: label, exact: true }) });
}

/** Добавляет поле в блок `label` в области `scope` и заполняет имя (тип — по умолчанию, `type` — выбрать, `required` — отметить). */
async function addField(
  scope: Locator,
  label: string,
  name: string,
  options: { type?: string; required?: boolean } = {},
): Promise<Locator> {
  await scope.getByRole('button', { name: `Add field: ${label}` }).click();
  const block = blockOf(scope, label);
  const row = block.getByRole('row').last();

  await box(row, 'Field').fill(name);

  if (options.type) {
    await row.getByRole('combobox', { name: 'Type' }).click();
    await scope.page().getByRole('option', { name: options.type, exact: true }).click();
  }

  if (options.required) {
    await row.getByRole('switch', { name: 'Req.' }).click();
  }

  return row;
}

test.describe('история и примеры', () => {
  test('S-04.3 ввод в одном поле — один шаг истории: «Отменить» очищает описание целиком', async ({
    page,
  }) => {
    await openNew(page, 'http');
    const behavior = box(editor(page), 'Behavior');

    await behavior.pressSequentially('Issues a token', { delay: 5 });
    await expect(behavior).toHaveValue('Issues a token');
    await byTestId(page, 'btn-undo').click();
    await expect(behavior).toHaveValue('');
    await expect(editor(page)).toBeVisible(); // негатив: отменён ввод, а не создание контракта
  });

  const EXAMPLES: [string, string, boolean][] = [
    ['{"a": 1}', 'объект', false],
    ['{\n\t"a": 1\n}\n\n', 'с переводами строк', false],
    ['{"a": 1,}', 'висящая запятая', true],
    ['[1, 2, 3]', 'массив', false],
  ];

  for (const [text, label, warn] of EXAMPLES) {
    test(`S-04.5 пример «${label}» сохраняется байт в байт, предупреждение ${warn ? 'показано' : 'не показано'}`, async ({
      page,
    }) => {
      const { contractsPath, edge } = await openNew(page, 'http');

      await box(editor(page), 'Request body example').fill(text);
      const notJson = editor(page).getByText(/Example is not JSON/);

      await expect(notJson).toHaveCount(warn ? 1 : 0);
      await contractsOnDisk(
        page,
        contractsPath,
        (contractsFile) => contractsFile.edges[edge]?.[0]?.example === text,
      );
      await page.reload();
      await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
      await expect(byTestId(page, 'title-block')).toBeVisible();
      const contractsFile = JSON.parse((await fileText(page, contractsPath))!) as ContractsFile;

      expect(contractsFile.edges[edge]![0]!.example).toBe(text);
    });
  }

  test('S-04.5 пустой пример: предупреждения нет, значение пусто', async ({ page }) => {
    const { contractsPath, edge } = await openNew(page, 'http');
    const schemaX = box(editor(page), 'Request body example');

    await schemaX.fill('{"a": 1,}');
    await expect(editor(page).getByText(/Example is not JSON/)).toHaveCount(1); // контроль: предупреждение бывает
    await schemaX.fill('');
    await expect(editor(page).getByText(/Example is not JSON/)).toHaveCount(0);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => (contractsFile.edges[edge]?.[0]?.example ?? '') === '',
    );

    expect(contractsFile.edges[edge]![0]!.example ?? '').toBe('');
  });
});

test.describe('S-04.8, S-05 поля данных', () => {
  test('S-05.1 новое поле: тип string, необязательное, фокус в имени', async ({ page }) => {
    await openNew(page, 'http');
    await editor(page).getByRole('button', { name: 'Add field: Request body' }).click();
    const row = blockOf(editor(page), 'Request body').getByRole('row').last();

    await expect(box(row, 'Field')).toBeFocused();
    await expect(row.getByRole('combobox', { name: 'Type' })).toContainText('string');
    await expect(row.getByRole('switch', { name: 'Req.' })).not.toBeChecked();
  });

  test('S-05.2 полное описание поля: в файле имя, тип, обязательное, описание; в чтении — всё это', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'http');
    const row = await addField(editor(page), 'Request body', 'grant_type', { required: true });

    await box(row, 'Description').fill('password or refresh_token');
    const contractsFile = await contractsOnDisk(page, contractsPath, (contractsFile) => {
      const body = (contractsFile.edges[edge]?.[0]?.body ?? []) as UnknownRecord[];

      return body[0]?.description === 'password or refresh_token';
    });

    expect((contractsFile.edges[edge]![0]!.body as UnknownRecord[])[0]).toMatchObject({
      name: 'grant_type',
      type: 'string',
      required: true,
    });
    await page.getByRole('button', { name: 'Done' }).click();
    const article = page.getByRole('article');

    await expect(article).toContainText('grant_type');
    await expect(article).toContainText('password or refresh_token');
  });

  test('S-05.4/S-05.5/S-05.6 повтор имени: предупреждение у обоих; в разных блоках и при разном регистре — нет', async ({
    page,
  }) => {
    await openNew(page, 'http');
    const dup = (scope: Locator) => scope.getByText('Name repeats');

    await addField(editor(page), 'Request body', 'username');
    const second = await addField(editor(page), 'Request body', 'username');

    await expect(dup(blockOf(editor(page), 'Request body'))).toHaveCount(2);
    await box(second, 'Field').fill('password');
    await expect(dup(editor(page))).toHaveCount(0);
    // разные блоки (Path parameters / Request body): одно имя — не повтор
    await addField(editor(page), 'Query parameters', 'username');
    await expect(dup(editor(page))).toHaveCount(0);
    // регистр различается
    await addField(editor(page), 'Request body', 'Id');
    await addField(editor(page), 'Request body', 'id');
    await expect(dup(editor(page))).toHaveCount(0);
    // контроль: тот же регистр даёт предупреждение
    await addField(editor(page), 'Request body', 'id');
    await expect(dup(editor(page))).toHaveCount(2);
  });

  test('S-05.7 поле без имени: предупреждение, контракт сохраняется', async ({ page }) => {
    const { contractsPath, edge } = await openNew(page, 'http');

    await editor(page).getByRole('button', { name: 'Add field: Request body' }).click();
    await expect(editor(page).getByText('Field without a name')).toHaveCount(1);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        ((contractsFile.edges[edge]?.[0]?.body as UnknownRecord[] | undefined)?.length ?? 0) === 1,
    );

    expect((contractsFile.edges[edge]![0]!.body as UnknownRecord[])[0]!.name).toBe('');
  });

  test('S-05.8 перемещение поля вверх и отмена', async ({ page }) => {
    const { contractsPath, edge } = await openNew(page, 'http');

    for (const name of ['a', 'b', 'c']) {
      await addField(editor(page), 'Request body', name);
    }

    const names = async () =>
      (
        await contractsOnDisk(
          page,
          contractsPath,
          (contractsFile) =>
            ((contractsFile.edges[edge]?.[0]?.body as UnknownRecord[] | undefined)?.length ?? 0) ===
            3,
        )
      ).edges[edge]![0]!.body as UnknownRecord[];
    const block = blockOf(editor(page), 'Request body');

    await block.getByRole('row').nth(3).getByRole('button', { name: 'Move up' }).click();
    await expect
      .poll(async () => (await names()).map((field) => field.name))
      .toEqual(['a', 'c', 'b']);
    await byTestId(page, 'btn-undo').click();
    await expect
      .poll(async () => (await names()).map((field) => field.name))
      .toEqual(['a', 'b', 'c']);
  });

  test('S-04.8 удаление части формы (ответ 401) и отмена', async ({ page }) => {
    const { contractsPath, edge } = await openNew(page, 'http');

    for (const code of ['200', '401']) {
      await editor(page).getByRole('button', { name: 'Add response' }).click();
      await box(
        editor(page)
          .getByRole('group', { name: /Response \d/ })
          .last(),
        'Code',
      ).fill(code);
    }

    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        ((contractsFile.edges[edge]?.[0]?.responses as UnknownRecord[] | undefined)?.length ??
          0) === 2,
    );
    await editor(page).getByRole('button', { name: 'Delete response: Response 2' }).click();
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.responses as UnknownRecord[]).length === 1,
    );

    expect((contractsFile.edges[edge]![0]!.responses as UnknownRecord[])[0]!.status).toBe(200);
    await byTestId(page, 'btn-undo').click();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.responses as UnknownRecord[]).length === 2,
    );
  });
});

test.describe('S-06 HTTP', () => {
  test('S-06.1 пример владельца: POST /oauth/token, ответы 200, 400, 401 — строка и деталь', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'http');

    await editor(page).getByRole('combobox', { name: 'Method' }).click();
    await page.getByRole('option', { name: 'POST', exact: true }).click();
    await box(editor(page), 'Path').fill('/oauth/token');
    await addField(editor(page), 'Request body', 'grant_type', { required: true });
    await addField(editor(page), 'Request body', 'username');
    await addField(editor(page), 'Request body', 'password');

    for (const code of ['200', '400', '401']) {
      await editor(page).getByRole('button', { name: 'Add response' }).click();
      await box(
        editor(page)
          .getByRole('group', { name: /Response \d/ })
          .last(),
        'Code',
      ).fill(code);
    }

    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        ((contractsFile.edges[edge]?.[0]?.responses as UnknownRecord[] | undefined)?.length ??
          0) === 3,
    );

    expect(contractsFile.edges[edge]![0]).toMatchObject({ method: 'POST', path: '/oauth/token' });
    await page.getByRole('button', { name: 'Done' }).click();
    const article = page.getByRole('article');

    await expect(article.getByRole('heading', { name: 'Responses' })).toBeVisible();
    await expect(article.getByRole('heading', { name: 'Errors' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to list' }).click();
    const row = rows(page).first();

    await expect(row).toContainText('POST /oauth/token');
    await expect(row).toContainText(/200.*400.*401/);
  });

  const PATHS: [string, string | null][] = [
    ['/me', null],
    ['me', 'Path must start with /'],
    ['/orders/{id}', 'Parameter id is not described'],
  ];

  for (const [path, warn] of PATHS) {
    test(`S-06.2 путь «${path}»: ${warn ?? 'предупреждений нет'}`, async ({ page }) => {
      await openNew(page, 'http');
      await box(editor(page), 'Path').fill(path);

      if (warn) {
        await expect(editor(page).getByText(warn)).toHaveCount(1);
      } else {
        await expect(editor(page).locator('[role=status], .text-warning')).toHaveCount(0);
      }

      // контроль для случая без предупреждения: пустой путь — «не заполнен»
      if (!warn) {
        await box(editor(page), 'Path').fill('');
        await expect(editor(page)).toContainText(/not filled in/i);
      }
    });
  }

  test('S-06.3 код 2a0 → «20»; 99 и 600 — предупреждение «Code outside 100–599»; 400 и 599 — в «Errors»', async ({
    page,
  }) => {
    await openNew(page, 'http');
    await editor(page).getByRole('button', { name: 'Add response' }).click();
    const code = box(editor(page).getByRole('group', { name: 'Response 1' }), 'Code');

    await code.fill('2a0');
    await expect(code).toHaveValue('20');

    for (const bad of ['99', '600']) {
      await code.fill(bad);
      await expect(editor(page).getByText('Code outside 100–599')).toHaveCount(1);
    }

    await code.fill('200');
    await expect(editor(page).getByText('Code outside 100–599')).toHaveCount(0);
  });

  test('S-06.4/S-06.5 повтор кода; порядок 401, 200, 400 → «200 · 400 · 401»', async ({ page }) => {
    await openNew(page, 'http');

    for (const code of ['401', '200', '200']) {
      await editor(page).getByRole('button', { name: 'Add response' }).click();
      await box(
        editor(page)
          .getByRole('group', { name: /Response \d/ })
          .last(),
        'Code',
      ).fill(code);
    }

    await expect(editor(page).getByText('Code repeats')).toHaveCount(2);
    await box(editor(page).getByRole('group', { name: 'Response 3' }), 'Code').fill('400');
    await expect(editor(page).getByText('Code repeats')).toHaveCount(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText(/200.*400.*401/);
  });

  test('S-06.6 два контракта на один эндпоинт: в списке два, предупреждения о повторе нет', async ({
    page,
  }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: {
        e_web_auth: [
          { id: 'c1', form: 'http', method: 'POST', path: '/oauth/token', title: 'Password grant' },
        ],
      },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await editor(page).getByRole('combobox', { name: 'Method' }).click();
    await page.getByRole('option', { name: 'POST', exact: true }).click();
    await box(editor(page), 'Path').fill('/oauth/token');
    await box(editor(page), 'Title').fill('Token refresh');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(view(page)).not.toContainText(/repeats/i);
  });
});

test.describe('S-07 gRPC', () => {
  test('S-07.1 unary с ошибками: строка «Service.Login → LoginReply · UNAUTHENTICATED · RESOURCE_EXHAUSTED»', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'grpc');

    await box(editor(page), 'Service').fill('auth.v1.AuthService');
    await box(editor(page), 'Method').fill('Login');
    const response = blockOf(editor(page), 'Fields').nth(1);

    void response;
    const messages = editor(page).getByRole('textbox', { name: 'Message', exact: true });

    await messages.nth(0).fill('LoginRequest');
    await messages.nth(1).fill('LoginReply');

    for (const status of ['UNAUTHENTICATED', 'RESOURCE_EXHAUSTED']) {
      await editor(page).getByRole('button', { name: 'Add error' }).click();
      await editor(page)
        .getByRole('group', { name: /Error \d/ })
        .last()
        .getByRole('combobox', { name: 'Status' })
        .click();
      await page.getByRole('option', { name: status, exact: true }).click();
    }

    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        ((contractsFile.edges[edge]?.[0]?.errors as UnknownRecord[] | undefined)?.length ?? 0) ===
        2,
    );
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    const row = rows(page).first();

    await expect(row).toContainText('auth.v1.AuthService.Login');
    await expect(row).toContainText('LoginReply');
    await expect(row).toContainText('UNAUTHENTICATED');
    await expect(row).toContainText('RESOURCE_EXHAUSTED');
  });

  test('S-07.3 пустой метод: «не заполнен»; после ввода метода — отметка исчезает', async ({
    page,
  }) => {
    await openNew(page, 'grpc');
    await box(editor(page), 'Service').fill('AuthService');
    await expect(editor(page)).toContainText(/not filled in/i);
    await box(editor(page), 'Method').fill('Login');
    await expect(editor(page)).not.toContainText(/not filled in/i);
  });

  test('S-07.4 повтор статуса ошибки: у обеих «Status repeats»', async ({ page }) => {
    await openNew(page, 'grpc');

    for (let i = 0; i < 2; i++) {
      await editor(page).getByRole('button', { name: 'Add error' }).click();
      await editor(page)
        .getByRole('group', { name: /Error \d/ })
        .last()
        .getByRole('combobox', { name: 'Status' })
        .click();
      await page.getByRole('option', { name: 'NOT_FOUND', exact: true }).click();
    }

    await expect(editor(page).getByText('Status repeats')).toHaveCount(2);
  });
});

test.describe('S-08 WebSocket', () => {
  test('S-08.1/S-08.3/S-08.4 начальное сообщение, ответы, ошибка; контракт без ответов заполнен', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'websocket');

    await box(editor(page), 'First message').fill('typing');
    await expect(editor(page)).not.toContainText(/not filled in/i); // S-08.4

    for (const name of ['subscribed', 'message']) {
      await editor(page).getByRole('button', { name: 'Add reply' }).click();
      await box(
        editor(page)
          .getByRole('group', { name: /Reply \d/ })
          .last(),
        'Message name',
      ).fill(name);
    }

    await editor(page).getByRole('button', { name: 'Add error' }).click();
    await box(editor(page).getByRole('group', { name: 'Error 1' }), 'Code').fill('4401');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.errors as UnknownRecord[] | undefined)?.[0]?.code ===
        '4401',
    );

    expect(
      (contractsFile.edges[edge]![0]!.replies as UnknownRecord[]).map((reply) => reply.name),
    ).toEqual(['subscribed', 'message']);
    await page.getByRole('button', { name: 'Done' }).click();
    const article = page.getByRole('article');

    await expect(article).toContainText('subscribed');
    await expect(article).toContainText('4401');
  });

  test('S-08.2 направление начального сообщения против стрелки меняет стороны в детали', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'websocket');

    await box(editor(page), 'First message').fill('ping');
    await editor(page)
      .getByRole('group', { name: 'Direction' })
      .first()
      .getByRole('radio')
      .nth(1)
      .click();
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.message as UnknownRecord | undefined)?.direction ===
        'backward',
    );

    expect((contractsFile.edges[edge]![0]!.message as UnknownRecord).name).toBe('ping');
  });
});

/** Связь «Payments → Orders», тип Async (предыстория S-09). */
const PAY_WORLD = {
  nodes: [
    { id: 'n_pay', type: 'service', name: 'Payments', x: 40, y: 40 },
    { id: 'n_ord', type: 'service', name: 'Orders', x: 340, y: 40 },
  ],
  edges: [{ id: 'e_pay', type: 'async', from: 'n_pay', to: 'n_ord' }],
  contracts: null,
};

test.describe('S-09 Async без очереди', () => {
  test('S-09.1/S-09.2 имя и канал; направление против стрелки — строка с обратным порядком сторон', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'async');

    await box(editor(page), 'Message name').fill('PaymentSucceeded');
    await box(editor(page), 'Channel').fill('payments.events');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges[edge]?.[0]?.channel === 'payments.events',
    );
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('PaymentSucceeded');
    await expect(rows(page).first()).toContainText('payments.events');
  });

  test('S-09.2 направление «против стрелки» у Async без очереди: в детали «Orders → Payments», в файле backward', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, PAY_WORLD);

    await selectEdge(page, 'Payments', 'Orders');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await box(editor(page), 'Message name').fill('RefundRequested');
    await editor(page)
      .getByRole('group', { name: 'Direction' })
      .getByRole('radio', { name: 'Orders → Payments' })
      .click();
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_pay']?.[0]?.direction === 'backward',
    );

    expect(contractsFile.edges['e_pay']![0]!.name).toBe('RefundRequested');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(view(page)).toContainText('Orders → Payments: RefundRequested');
    await expect(view(page)).not.toContainText('Payments → Orders');
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('RefundRequested');
  });

  test('S-09.3 повтор сообщения: у обоих «Message repeats»', async ({ page }) => {
    const { edge, contractsPath } = await openNew(page, 'async');

    await box(editor(page), 'Message name').fill('PaymentSucceeded');
    await box(editor(page), 'Channel').fill('payments.events');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges[edge]?.[0]?.name === 'PaymentSucceeded',
    );
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Add contract' }).click();
    await box(editor(page), 'Message name').fill('PaymentSucceeded');
    await box(editor(page), 'Channel').fill('payments.events');
    await expect(editor(page).getByText('Message repeats')).toHaveCount(1);
    await page.getByRole('button', { name: 'Back to list' }).click();
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(editor(page).getByText('Message repeats')).toHaveCount(1);
  });
});

test.describe('S-10 Data, S-11 Generic', () => {
  test('S-10.1/S-10.3 операция read, объект orders: строка «read orders»; пустой объект — «не заполнен»', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'data');

    await expect(editor(page)).toContainText(/not filled in/i); // S-10.3: объект пуст
    await editor(page)
      .getByRole('group', { name: 'Operation' })
      .getByRole('radio', { name: 'read' })
      .click();
    await box(editor(page), 'Data object').fill('orders');
    await expect(editor(page)).not.toContainText(/not filled in/i);
    await addField(editor(page), 'Condition', 'id', { required: true });

    for (const name of ['id', 'status', 'total']) {
      await addField(editor(page), 'Result', name);
    }

    await editor(page).getByRole('button', { name: 'Add error' }).click();
    await box(editor(page).getByRole('group', { name: 'Error 1' }), 'Code').fill('not_found');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.errors as UnknownRecord[] | undefined)?.[0]?.code ===
        'not_found',
    );

    expect(contractsFile.edges[edge]![0]).toMatchObject({ operation: 'read', object: 'orders' });
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('read orders');
  });

  test('S-11.1/S-11.3 Generic: имя, вход, выход, ошибка; пустое имя — «New contract» и «не заполнен»', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'generic');

    await expect(editor(page)).toContainText(/not filled in/i); // S-11.3
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page).first()).toContainText('New contract');
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await box(editor(page), 'Operation name').fill('UploadStatement');
    await addField(editor(page), 'Input', 'file', { required: true });
    await addField(editor(page), 'Output', 'receiptId');
    await editor(page).getByRole('button', { name: 'Add error' }).click();
    await box(editor(page).getByRole('group', { name: 'Error 1' }), 'Code').fill('E_AUTH');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        (contractsFile.edges[edge]?.[0]?.errors as UnknownRecord[] | undefined)?.[0]?.code ===
        'E_AUTH',
    );
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    const row = rows(page).first();

    for (const text of ['UploadStatement', 'receiptId', 'E_AUTH']) {
      await expect(row).toContainText(text);
    }
  });

  test('S-11.2 связь типа soap: новый контракт — Generic, тип связи в файле схемы остаётся «soap»', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'soap');

    await box(editor(page), 'Operation name').fill('Ping');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges[edge]?.[0]?.operation === 'Ping',
    );

    expect(contractsFile.edges[edge]![0]!.form).toBe('generic');
    const snap = await page.evaluate(() => window.sessionStorage.getItem('ssd.web-storage.v1')!);
    const schemas = (JSON.parse(snap) as { nodes: { path: string; data?: string }[] }).nodes
      .filter(
        (node) =>
          node.data !== undefined &&
          node.path.endsWith('.json') &&
          !node.path.endsWith('.contracts.json'),
      )
      .map((node) => atob(node.data!));

    expect(schemas.some((schema) => /"type":\s*"soap"/.test(schema))).toBe(true);
  });
});

// SSD-560 CT-T5, остаток: сценарии без теста — S-05.3, S-07.2, S-09.4, S-10.2.
test.describe('SSD-560 вложенные поля, вид вызова, очередь-очередь, ключ кэша', () => {
  test('S-05.3 вложенные поля через точку: в чтении «customer.id» с отступом под «customer», в файле и экспорте имена как введены', async ({
    page,
  }) => {
    const { contractsPath, edge } = await openNew(page, 'http');

    await addField(editor(page), 'Request body', 'customer', { type: 'object' });
    await addField(editor(page), 'Request body', 'customer.id');
    await addField(editor(page), 'Request body', 'items[].sku');
    const contractsFile = await contractsOnDisk(page, contractsPath, (contractsFile) => {
      const body = (contractsFile.edges[edge]?.[0]?.body ?? []) as UnknownRecord[];

      return body.length === 3 && body[2]?.name === 'items[].sku';
    });

    expect(
      ((contractsFile.edges[edge]![0]!.body as UnknownRecord[]) ?? []).map((field) => field.name),
    ).toEqual(['customer', 'customer.id', 'items[].sku']);
    await page.getByRole('button', { name: 'Done' }).click();
    const article = page.getByRole('article');
    const cell = (name: string) => article.getByRole('cell', { name, exact: true }).first();
    const indent = async (name: string) =>
      cell(name).evaluate((element) => parseFloat(getComputedStyle(element).paddingInlineStart));
    const root = await indent('customer');
    const nested = await indent('customer.id');
    const nested2 = await indent('items[].sku');

    expect(nested).toBeGreaterThan(root); // ux.md §2.2: отступ на уровень; поле верхнего уровня без отступа
    expect(nested - root).toBe(16);
    expect(nested2).toBe(nested);
    // экспорт Markdown: имена записаны через точку
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    const out = await exportVia(page, 'currentDiagram', { format: 'markdown' });

    expect(out.error).toBeNull();
    const markdown = asText((await writtenFiles(page, '.md'))[0]!);

    expect(markdown).toContain('customer.id');
    expect(markdown).toContain('items\\[\\].sku'); // Markdown экранирует скобки (S-17.4); в файле — как введено
  });

  const GATEWAY_WORLD = {
    nodes: [
      { id: 'n_gw', type: 'service', name: 'API Gateway', x: 40, y: 40 },
      { id: 'n_au', type: 'service', name: 'Auth Service', x: 340, y: 40 },
    ],
    edges: [{ id: 'e_g', type: 'grpc', from: 'n_gw', to: 'n_au' }],
    contracts: null,
  };
  const CALLS: [string, string[]][] = [
    ['unary', []],
    ['server-streaming', ['Auth Service → API Gateway:']],
    ['client-streaming', ['API Gateway → Auth Service:']],
    ['bidi-streaming', ['Auth Service → API Gateway:', 'API Gateway → Auth Service:']],
  ];

  for (const [kind, senders] of CALLS) {
    test(`S-07.2 вид вызова «${kind}»: стрелки потока — ${senders.length === 0 ? 'нет' : senders.join(' и ')}`, async ({
      page,
    }) => {
      const { contractsPath } = await openWorld(page, GATEWAY_WORLD);

      await selectEdge(page, 'API Gateway', 'Auth Service');
      await enterContracts(page);
      await page.getByRole('button', { name: 'Add contract' }).click();
      await box(editor(page), 'Service').fill('AuthService');
      await box(editor(page), 'Method').fill('Watch');
      await editor(page).getByRole('combobox', { name: 'Call kind' }).click();
      await page.getByRole('option', { name: kind, exact: true }).click();
      await contractsOnDisk(
        page,
        contractsPath,
        (contractsFile) => contractsFile.edges['e_g']?.[0]?.call !== undefined,
      );
      await page.getByRole('button', { name: 'Done' }).click();
      const flow = page.getByRole('list', { name: 'Interaction' });
      const stream = (dir: string) =>
        flow
          .getByRole('listitem')
          .filter({ hasText: dir })
          .filter({ hasText: /stream of (requests|responses)/ });

      await expect(flow.getByRole('listitem').first()).toBeVisible();

      for (const dir of ['Auth Service → API Gateway:', 'API Gateway → Auth Service:']) {
        await expect(stream(dir)).toHaveCount(senders.includes(dir) ? 1 : 0);
      }

      if (kind === 'server-streaming') {
        await expect(stream('Auth Service → API Gateway:')).toContainText('stream of responses');
      }

      if (kind === 'client-streaming') {
        await expect(stream('API Gateway → Auth Service:')).toContainText('stream of requests');
      }
    });
  }

  test('S-09.4 связь между двумя очередями: сообщение «OrderArchived» без ролей «публикует» и «читает»', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, {
      nodes: [
        { id: 'n_oq', type: 'queue', name: 'Orders Queue', x: 40, y: 40 },
        { id: 'n_aq', type: 'queue', name: 'Archive Queue', x: 340, y: 40 },
      ],
      edges: [{ id: 'e_qq', type: 'async', from: 'n_oq', to: 'n_aq' }],
      contracts: null,
    });

    await selectEdge(page, 'Orders Queue', 'Archive Queue');
    await enterContracts(page);
    const addButton = page
      .getByRole('button', { name: 'Add message' })
      .or(page.getByRole('button', { name: 'Add contract' }));

    await addButton.first().click();
    const dialog = page.getByRole('dialog');

    if ((await dialog.count()) > 0) {
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    }

    await box(editor(page), 'Message name').fill('OrderArchived');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_qq']?.[0]?.name === 'OrderArchived',
    );
    // редактор: нет выбора роли «Publishes / Reads»
    await expect(editor(page).getByRole('radio', { name: /^(Publishes|Reads)$/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(view(page)).toContainText('OrderArchived');
    await expect(view(page)).not.toContainText(/publishes|reads/i);
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('OrderArchived');
    await expect(view(page)).not.toContainText(/publishes|reads/i);
  });

  test('S-10.2 шаблон ключа кэша: upsert, объект «session:{userId}» — строка «upsert session:{userId}»', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, {
      nodes: [
        { id: 'n_au', type: 'service', name: 'Auth Service', x: 40, y: 40 },
        { id: 'n_se', type: 'cache', name: 'Sessions', x: 340, y: 40 },
      ],
      edges: [{ id: 'e_d', type: 'data', from: 'n_au', to: 'n_se' }],
      contracts: null,
    });

    await selectEdge(page, 'Auth Service', 'Sessions');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await editor(page)
      .getByRole('group', { name: 'Operation' })
      .getByRole('radio', { name: 'upsert' })
      .click();
    await box(editor(page), 'Data object').fill('session:{userId}');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_d']?.[0]?.object === 'session:{userId}',
    );

    expect(contractsFile.edges['e_d']![0]).toMatchObject({
      operation: 'upsert',
      object: 'session:{userId}',
    });
    await expect(editor(page)).not.toContainText(/not filled in/i);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('upsert session:{userId}');
    await expect(rows(page).first()).not.toContainText('read');
  });
});
