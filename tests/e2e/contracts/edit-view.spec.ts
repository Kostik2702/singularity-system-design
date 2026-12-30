// SSD-478 CT-T5, группа «правка»: S-04.*, S-05.*, S-06…S-11 (формы), S-12 (очередь), S-21, S-22 (автосохранение включено по умолчанию:
// результат читается из файла контрактов в хранилище, а не из внутренностей компонентов).
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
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

function rowTarget(page: Page, i: number) {
  return rows(page).nth(i).locator('[data-row-key]');
}

function view(page: Page) {
  return byTestId(page, 'contracts-view');
}

type ContractsFile = { edges: Record<string, Record<string, unknown>[]> };

/** Файл контрактов на «диске» хранилища после автосохранения. */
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

async function openAuth(page: Page) {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);

  return contractsPath;
}

test.describe('создание, изменение, удаление', () => {
  test('S-04.1/S-04.2 создание контракта и заполнение общих частей — запись в файле', async ({
    page,
  }) => {
    const contractsPath = await openAuth(page);

    await page.getByRole('button', { name: 'Add contract' }).click();
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
    await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/orders');
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('List orders');
    await page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('Returns the orders');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 3,
    );

    expect(contractsFile.edges.e_web_auth![2]).toMatchObject({
      form: 'http',
      path: '/orders',
      title: 'List orders',
      description: 'Returns the orders',
    });
    // негатив: чужая связь не получила контракта
    expect(contractsFile.edges.e_auth_bill ?? []).toHaveLength(0);
  });

  test('S-04.4 пример не JSON — предупреждение, не запрет: значение сохраняется', async ({
    page,
  }) => {
    const contractsPath = await openAuth(page);

    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('textbox', { name: 'Request body example' }).fill('not json {');
    await expect(page.getByRole('article')).toContainText(/JSON/);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.example === 'not json {',
    );
  });

  test('S-04.6 удаление контракта без диалога и его отмена', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 1,
    );
    await byTestId(page, 'btn-undo').click();
    await expect(rows(page)).toHaveCount(2);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
    );
  });

  test('S-04.7 удаление клавишей в списке', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 1).focus();
    await page.keyboard.press('Delete');
    await expect(rows(page)).toHaveCount(1);
    await expect(rowTarget(page, 0)).toHaveAccessibleName('Login, POST /login');
  });
});

test.describe('шесть форм', () => {
  const FORMS: [string, string][] = [
    ['S-06 HTTP', 'http'],
    ['S-08 WebSocket', 'websocket'],
    ['S-07 gRPC', 'grpc'],
    ['S-09 Async', 'async'],
    ['S-10 Data', 'data'],
    ['S-11 Generic', 'generic'],
  ];

  for (const [label, key] of FORMS) {
    test(`${label}: контракт формы «${key}» создаётся, поле сохраняется, форма совпадает с типом связи`, async ({
      page,
    }) => {
      const { contractsPath } = await openWorld(page, TYPES_WORLD);

      await selectEdge(page, `A ${key}`, `B ${key}`);
      await enterContracts(page);
      await page.getByRole('button', { name: 'Add contract' }).click();
      const first = page.getByRole('article').getByRole('textbox').first();

      await first.fill('Probe42');
      await first.blur();
      const contractsFile = await contractsOnDisk(
        page,
        contractsPath,
        (contractsFile) => (contractsFile.edges[`e_${key}`]?.length ?? 0) === 1,
      );

      expect(contractsFile.edges[`e_${key}`]![0]!.form).toBe(key);
      expect(JSON.stringify(contractsFile.edges[`e_${key}`]![0])).toContain('Probe42');
      // негатив: другой тип связи файла не тронут
      expect(Object.keys(contractsFile.edges)).toEqual([`e_${key}`]);
    });
  }
});

test.describe('дубль и порядок', () => {
  test('S-21.1 дубль HTTP-контракта: появляется копия и открывается в режиме правки (FR-126)', async ({
    page,
  }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Duplicate' }).click();
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 3,
    );
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(3);
  });

  test('S-22.1 перемещение вниз меняет порядок в списке и в файле', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Move down' }).click();
    await expect(rowTarget(page, 0)).toHaveAccessibleName('GET /me, GET /me');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.id === 'c2',
    );

    expect(contractsFile.edges.e_web_auth!.map((contract) => contract.id)).toEqual(['c2', 'c1']);
  });

  test('S-22.2/S-22.3 фильтр: совпадение и отсутствие совпадений', async ({ page }) => {
    await openAuth(page);
    const filter = page.getByRole('searchbox', { name: 'Filter' });

    await filter.fill('login');
    await expect(rows(page)).toHaveCount(1);
    await filter.fill('zzzz-no-match');
    await expect(rows(page)).toHaveCount(0);
    await expect(view(page)).toContainText(/no match|nothing found|No contracts match/i);
    await filter.fill('');
    await expect(rows(page)).toHaveCount(2);
  });
});
