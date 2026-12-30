// SSD-478 CT-T5 (второй заход), группа «чтение, дополнение»: S-02.3, S-02.7, S-03.2, S-03.8, S-19.2, S-19.3.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  TYPES_WORLD,
  enterContracts,
  http,
  openWorld,
  selectEdge,
  type World,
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

async function openAuth(page: Page): Promise<void> {
  await openWorld(page, AUTH_WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

const TYPED: World = {
  ...TYPES_WORLD,
  contracts: {
    e_grpc: [
      {
        id: 'g1',
        form: 'grpc',
        service: 'AuthService',
        method: 'Login',
        call: 'unary',
        response: { message: 'LoginReply' },
        errors: [{ id: 'ge1', status: 'UNAUTHENTICATED' }],
      },
    ],
    e_websocket: [
      {
        id: 'w1',
        form: 'websocket',
        message: { name: 'subscribe', direction: 'forward' },
        replies: [{ id: 'wr1', name: 'subscribed', direction: 'backward' }],
      },
    ],
    e_async: [
      { id: 'a1', form: 'async', name: 'OrderCreated', channel: 'orders', direction: 'forward' },
    ],
    e_data: [{ id: 'd1', form: 'data', operation: 'write', object: 'orders' }],
    e_generic: [
      {
        id: 'x1',
        form: 'generic',
        operation: 'Sync',
        output: [{ id: 'xo1', name: 'Done', type: 'string' }],
        errors: [{ id: 'xe1', code: 'E_TIMEOUT' }],
      },
    ],
  },
};

const FORM_ROWS: [string, string, string[]][] = [
  ['gRPC', 'grpc', ['AuthService.Login', 'LoginReply', 'UNAUTHENTICATED']],
  ['WebSocket', 'websocket', ['subscribe', 'subscribed']],
  ['Async', 'async', ['OrderCreated', 'orders']],
  ['Data', 'data', ['write', 'orders']],
  ['Generic', 'generic', ['Sync', 'Done', 'E_TIMEOUT']],
];

test.describe('строки списка по формам и счётчик', () => {
  for (const [label, key, texts] of FORM_ROWS) {
    test(`S-02.3 строка формы ${label} содержит ${texts.join('; ')}`, async ({ page }) => {
      await openWorld(page, TYPED);
      await selectEdge(page, `A ${key}`, `B ${key}`);
      await enterContracts(page);
      await expect(rows(page)).toHaveCount(1);

      for (const text of texts) {
        await expect(rows(page).first()).toContainText(text);
      }

      // негатив: текст чужой формы в строке отсутствует
      await expect(rows(page).first()).not.toContainText(key === 'grpc' ? 'orders' : 'LoginReply');
    });
  }

  const COUNTS: [string, number, string][] = [
    ['ru-RU', 1, '1 контракт'],
    ['ru-RU', 2, '2 контракта'],
    ['ru-RU', 5, '5 контрактов'],
    ['ru-RU', 21, '21 контракт'],
    ['uk-UA', 1, '1 контракт'],
    ['uk-UA', 3, '3 контракти'],
    ['uk-UA', 11, '11 контрактів'],
  ];

  for (const [locale, count, text] of COUNTS) {
    test(`S-02.7 склонение счётчика: ${locale} n=${count} → «${text}»`, async ({ browser }) => {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();
      const list = Array.from({ length: count }, (_, i) =>
        http(`c${i + 1}`, { path: `/p${i + 1}` }),
      );

      await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: list } });
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await expect(view(page).getByTestId('contracts-count')).toHaveText(text);
      await context.close();
    });
  }
});

test.describe('деталь, дополнение', () => {
  test('S-03.2 видны все исходы: 200, 400, 401 и обе стороны', async ({ page }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: {
        e_web_auth: [
          http('c1', {
            method: 'POST',
            path: '/token',
            title: 'Token issue',
            responses: [
              { id: 'r1', status: 200 },
              { id: 'r2', status: 400 },
              { id: 'r3', status: 401 },
            ],
          }),
        ],
      },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await rowTarget(page, 0).click();
    const article = page.getByRole('article');

    for (const code of ['200', '400', '401']) {
      await expect(article).toContainText(code);
    }

    await expect(article).not.toContainText('404'); // негатив: чужого исхода нет
    await expect(article).toContainText('Auth Service');
    await expect(article).toContainText('Web App');
  });

  test('S-03.2 схема: один запрос «Web App → Auth Service» и один ответ «Auth Service → Web App»; исходы 200, 400, 401 — метки на стрелке ответа, не на запросе', async ({
    page,
  }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: {
        e_web_auth: [
          http('c1', {
            method: 'POST',
            path: '/token',
            title: 'Token issue',
            responses: [
              { id: 'r1', status: 200 },
              { id: 'r2', status: 400 },
              { id: 'r3', status: 401 },
            ],
          }),
        ],
      },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await rowTarget(page, 0).click();
    const steps = page.getByRole('list', { name: 'Interaction' }).getByRole('listitem');

    await expect(steps).toHaveCount(2); // запрос и ответ; исходы — метки в одной стрелке ответа
    const request = steps.filter({ hasText: 'Web App → Auth Service:' });
    const back = steps.filter({ hasText: 'Auth Service → Web App:' });

    await expect(request).toHaveCount(1);
    await expect(back).toHaveCount(1);

    for (const code of ['200', '400', '401']) {
      await expect(back).toContainText(code);
      await expect(request).not.toContainText(code); // исход не на стрелке запроса
    }

    await expect(back).not.toContainText('404'); // негатив: чужого исхода нет
  });

  test('S-03.8 отмена шага создания: список без нового контракта, диктор «Contract deleted»', async ({
    page,
  }) => {
    await openAuth(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Draft');
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
    await byTestId(page, 'btn-undo').click(); // шаг ввода названия
    await byTestId(page, 'btn-undo').click(); // шаг создания
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await expect(rows(page)).toHaveCount(2);
    await expect(view(page)).not.toContainText('Draft');
    await expect(byTestId(page, 'contracts-announcement')).toContainText('Contract deleted');
  });
});

test.describe('клавиатура, дополнение', () => {
  test('S-19.2 Esc закрывает выпадающий список, а не деталь', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const method = page.getByRole('combobox', { name: 'Method' });

    await method.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(view(page)).toHaveAttribute('data-level', 'detail');
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
  });

  test('S-19.3 объявление удаления: «Contract deleted» с действием «Undo»', async ({ page }) => {
    await openAuth(page);
    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    const announcement = byTestId(page, 'contracts-announcement');

    await expect(announcement).toContainText('Contract deleted');
    await expect(announcement.getByRole('button', { name: 'Undo' })).toBeVisible();
    await announcement.getByRole('button', { name: 'Undo' }).click();
    await expect(rows(page)).toHaveCount(2);
  });
});
