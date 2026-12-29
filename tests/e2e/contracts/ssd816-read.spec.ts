// SSD-816, чтение контракта: S-1, S-2, S-14 и AC-8. Подписи набраны руками из согласованного макета (SSD-847, вопрос 11).
import { expect, test, type Page } from '@playwright/test';
import { rows } from '@tests/fixtures/contracts/two-files';
import { tid } from '@tests/e2e/editor/support';
import { TYPES_WORLD, enterContracts, openWorld, selectEdge } from './support/world';
import { section, sideways } from './support/ssd816';

type Lang = 'en' | 'ru' | 'uk';
const LOCALE: Record<Lang, string> = { en: 'en-US', ru: 'ru-RU', uk: 'uk-UA' };
const LANGS: Lang[] = ['en', 'ru', 'uk'];
const WORDS = {
  path: { en: 'Connection path', ru: 'Путь подключения', uk: 'Шлях підключення' },
  service: { en: 'Service', ru: 'Сервис', uk: 'Сервіс' },
  message: { en: 'Message', ru: 'Сообщение', uk: 'Повідомлення' },
  messages: { en: 'Messages', ru: 'Сообщения', uk: 'Повідомлення' },
  request: { en: 'Request', ru: 'Запрос', uk: 'Запит' },
};

const ws = (extra: object) => ({
  id: 'w1',
  form: 'websocket',
  message: { name: 'subscribe', direction: 'forward' },
  replies: [
    { id: 'r1', name: 'subscribed', direction: 'backward' },
    { id: 'r2', name: 'refused', direction: 'backward' },
  ],
  ...extra,
});
const grpc = (extra: object) => ({
  id: 'g1',
  form: 'grpc',
  method: 'Login',
  call: 'unary',
  ...extra,
});
const AUTH = 'auth.AuthService';

async function read(page: Page, key: 'websocket' | 'grpc' | 'http', contract: object) {
  await openWorld(
    page,
    { ...TYPES_WORLD, contracts: { [`e_${key}`]: [contract as Record<string, unknown>] } },
    { viewport: { width: 1024, height: 800 } },
  );
  await selectEdge(page, `A ${key}`, `B ${key}`);
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await expect(tid(page, 'contract-detail')).toBeVisible();
}

/** Прямые части раздела: заголовок, затем строки по порядку. */
const parts = async (page: Page, key: string) => {
  await expect(section(page, key), 'раздел есть').toHaveCount(1);

  return section(page, key).evaluate((el) => Array.from(el.children, (c) => c.textContent));
};

const tagLook = async (page: Page, key: string) => {
  const tag = section(page, key).locator('p [data-tone]').first();

  await expect(tag, 'строка с меткой есть').toBeVisible();

  return tag.evaluate((el) => {
    const s = getComputedStyle(el);

    return {
      height: el.getBoundingClientRect().height,
      line: el.closest('p')!.getBoundingClientRect().height,
      font: `${s.fontFamily} ${s.fontSize} ${s.fontWeight}`,
      box: `${s.borderTopWidth} ${s.borderTopColor} ${s.borderTopLeftRadius} ${s.paddingLeft} ${s.backgroundColor}`,
      color: s.color,
    };
  });
};

const ROWS: [string, 'websocket' | 'grpc', object, (l: Lang) => string[]][] = [
  [
    'WebSocket с путём и двумя ответными сообщениями',
    'websocket',
    ws({ path: '/ws/chat' }),
    (l) => [WORDS.messages[l], `${WORDS.path[l]}: /ws/chat`, 'subscribe', 'subscribed', 'refused'],
  ],
  [
    'gRPC с названием, сервисом и сообщением запроса',
    'grpc',
    grpc({ title: 'Sign in', service: AUTH, request: { message: 'LoginRequest' } }),
    (l) => [WORDS.request[l], `${WORDS.service[l]}: ${AUTH}`, `${WORDS.message[l]}: LoginRequest`],
  ],
  [
    'gRPC без названия',
    'grpc',
    grpc({ service: AUTH, request: { message: 'LoginRequest' } }),
    (l) => [WORDS.request[l], `${WORDS.service[l]}: ${AUTH}`, `${WORDS.message[l]}: LoginRequest`],
  ],
  [
    'gRPC, где есть только сервис и метод',
    'grpc',
    grpc({ service: AUTH }),
    (l) => [WORDS.request[l], `${WORDS.service[l]}: ${AUTH}`],
  ],
];

for (const lang of LANGS) {
  test.describe(`чтение, ${lang}`, () => {
    test.use({ locale: LOCALE[lang] });

    for (const [name, key, contract, want] of ROWS) {
      test(`S-1 ${name}: строка первая в разделе`, async ({ page }) => {
        await read(page, key, contract);
        const got = await parts(page, key === 'grpc' ? 'request' : 'messages');
        const expected = want(lang);

        expect(got).toHaveLength(expected.length);
        expected.forEach((text, i) =>
          i < 2 || key === 'grpc' ? expect(got[i]).toBe(text) : expect(got[i]).toContain(text),
        );
      });
    }
  });
}

test.describe('чтение, вид и пустые значения', () => {
  test.use({ locale: 'en-US' });

  const BLANK: [string, 'websocket' | 'grpc', object][] = [
    ['путь: нет ключа', 'websocket', ws({})],
    ['путь: три пробела', 'websocket', ws({ path: '   ' })],
    ['сервис: пусто', 'grpc', grpc({ title: 'Sign in', service: '' })],
    ['сервис: три пробела', 'grpc', grpc({ title: 'Sign in', service: '   ' })],
  ];

  for (const [name, key, contract] of BLANK) {
    test(`S-2 ${name}: строки и пустого раздела нет`, async ({ page }) => {
      await read(page, key, contract);
      const detail = tid(page, 'contract-detail');

      await expect(detail.locator('h2')).not.toBeEmpty(); // контроль: деталь показана
      await expect(detail).not.toContainText(key === 'grpc' ? 'Service:' : 'Connection path');

      if (key === 'grpc') {
        await expect(section(page, 'request')).toHaveCount(0);
      } else {
        expect((await parts(page, 'messages'))[1]).toContain('subscribe');
      }
    });
  }

  test('S-1, S-14 короткое значение выглядит как «Тип содержимого» у HTTP, в одну строку', async ({
    page,
  }) => {
    await read(page, 'http', {
      id: 'h1',
      form: 'http',
      method: 'POST',
      path: '/x',
      contentType: 'application/json',
    });
    const sample = await tagLook(page, 'request');

    expect(sample.font).toContain('Mono');
    await page.evaluate(() => window.sessionStorage.clear());
    await read(page, 'websocket', ws({ path: '/ws/chat' }));
    expect(await tagLook(page, 'messages')).toEqual(sample);
  });

  test('метки без переноса прежние: длинный «Тип содержимого» и код ответа в одну строку 18px', async ({
    page,
  }) => {
    await read(page, 'http', {
      id: 'h1',
      form: 'http',
      method: 'POST',
      path: '/x',
      contentType: `application/${'a'.repeat(188)}`,
      responses: [{ id: 'r1', status: 200, description: 'ok' }],
    });

    for (const text of [/^application/, /^200$/]) {
      const tags = tid(page, 'contract-detail').locator('[data-section] [data-tone]');
      const tag = tags.filter({ hasText: text }).first();

      await expect(tag).toBeVisible();
      const look = await tag.evaluate((el) => {
        const s = getComputedStyle(el);

        return [el.getBoundingClientRect().height, s.whiteSpace, s.flexShrink, s.overflowWrap];
      });

      expect(look).toEqual([18, 'nowrap', '0', 'normal']);
    }
  });

  const LONG_PATH = `/${'a'.repeat(199)}`;
  const LONG_SERVICE = `${'abcdefghi.'.repeat(19)}abcdefghij`;
  const LONG: [string, 'websocket' | 'grpc', object, string][] = [
    ['путь в 200 знаков', 'websocket', ws({ path: LONG_PATH }), LONG_PATH],
    [
      'сервис в 200 знаков, есть название',
      'grpc',
      grpc({ title: 'Sign in', service: LONG_SERVICE }),
      LONG_SERVICE,
    ],
    [
      'AC-8 сервис в 200 знаков, без названия',
      'grpc',
      grpc({ service: LONG_SERVICE }),
      LONG_SERVICE,
    ],
  ];

  for (const [name, key, contract, value] of LONG) {
    test(`S-14 ${name}, окно 1024: видно целиком, прокрутки вбок нет`, async ({ page }) => {
      expect(value).toHaveLength(200);
      await read(page, key, contract);
      const place = section(page, key === 'grpc' ? 'request' : 'messages');
      const tag = place.getByText(value, { exact: true });

      await expect(tag, 'значение показано').toHaveCount(1);

      if (name.startsWith('AC-8')) {
        await expect(tid(page, 'contracts-announcement')).toContainText(value);
      }

      const [t, s] = [(await tag.boundingBox())!, (await place.boundingBox())!];

      expect(t.x + t.width).toBeLessThanOrEqual(s.x + s.width + 0.5);
      expect(t.height).toBeGreaterThan(18 + 10); // перенесено: выше однострочной метки на строку
      // каждый знак внутри рамки метки
      const outside = await tag.evaluate((el) => {
        const range = document.createRange();

        range.selectNodeContents(el);
        const b = el.getBoundingClientRect();

        return Array.from(range.getClientRects()).filter(
          (r) =>
            r.left < b.left - 0.5 ||
            r.right > b.right + 0.5 ||
            r.top < b.top - 1 ||
            r.bottom > b.bottom + 1,
        ).length;
      });

      expect(outside).toBe(0);
      expect(await sideways(page)).toEqual([]);
    });
  }

  test('AC-8 заголовок и объявление безымянного gRPC переносятся, короткие в одну строку', async ({
    page,
  }) => {
    const look = () =>
      page.evaluate(() => {
        const h = document.querySelector('[data-testid=contract-detail] h2')!;
        const a = document.querySelector('[data-testid=contracts-announcement]')!;
        const box = (el: Element) => {
          const r = el.getBoundingClientRect();

          return { text: el.textContent, height: r.height, right: r.right };
        };

        return { title: box(h), said: box(a), quiet: a.className === 'sr-only' };
      });

    await read(page, 'grpc', grpc({ service: AUTH }));
    await expect(tid(page, 'contracts-announcement')).toContainText(AUTH);
    const short = await look();

    expect(short.title.text).toBe(`${AUTH}.Login`);
    expect(short.title.height).toBeCloseTo(21, 0); // высота строки заголовка до правки
    await page.evaluate(() => window.sessionStorage.clear());
    await read(page, 'grpc', grpc({ service: LONG_SERVICE }));
    await expect(tid(page, 'contracts-announcement')).toContainText(LONG_SERVICE);
    const long = await look();

    expect(long.title.text).toBe(`${LONG_SERVICE}.Login`);
    expect(long.title.height).toBeCloseTo(2 * short.title.height, 0);
    expect(long.title.right).toBeLessThanOrEqual(1024);
    expect(long.quiet, 'объявление видно на экране').toBe(false);
    expect(long.said.text).toContain(LONG_SERVICE);
    expect(long.said.height).toBeGreaterThan(short.said.height + 10);
    expect(long.said.right).toBeLessThanOrEqual(1024);
    expect(await sideways(page)).toEqual([]);
  });
});
