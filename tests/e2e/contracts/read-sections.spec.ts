// Reading of a contract. The labels are typed by hand from the agreed design mock-up.
import { expect, test, type Page } from '@playwright/test';
import { rows } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import type { Language } from '@/common/types/i18n/languages';
import { TYPES_WORLD, enterContracts, openWorld, selectEdge } from './support/world';
import { section, sideways } from './support/description-field';

const LOCALE: Record<Language, string> = { en: 'en-US', ru: 'ru-RU', uk: 'uk-UA' };
const LANGUAGES: Language[] = ['en', 'ru', 'uk'];
const WORDS = {
  path: { en: 'Connection path', ru: 'Путь подключения', uk: 'Шлях підключення' },
  service: { en: 'Service', ru: 'Сервис', uk: 'Сервіс' },
  message: { en: 'Message', ru: 'Сообщение', uk: 'Повідомлення' },
  messages: { en: 'Messages', ru: 'Сообщения', uk: 'Повідомлення' },
  request: { en: 'Request', ru: 'Запрос', uk: 'Запит' },
};

function webSocket(extra: object) {
  return {
    id: 'w1',
    form: 'websocket',
    message: { name: 'subscribe', direction: 'forward' },
    replies: [
      { id: 'r1', name: 'subscribed', direction: 'backward' },
      { id: 'r2', name: 'refused', direction: 'backward' },
    ],
    ...extra,
  };
}

function grpc(extra: object) {
  return {
    id: 'g1',
    form: 'grpc',
    method: 'Login',
    call: 'unary',
    ...extra,
  };
}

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
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
}

/** The direct parts of a section: the heading, then the rows in order. */
async function parts(page: Page, key: string) {
  await expect(section(page, key), 'раздел есть').toHaveCount(1);

  return section(page, key).evaluate((holder) =>
    Array.from(holder.children, (element) => element.textContent),
  );
}

async function tagLook(page: Page, key: string) {
  const tag = section(page, key).locator('p [data-tone]').first();

  await expect(tag, 'строка с меткой есть').toBeVisible();

  return tag.evaluate((element) => {
    const style = getComputedStyle(element);

    return {
      height: element.getBoundingClientRect().height,
      line: element.closest('p')!.getBoundingClientRect().height,
      font: `${style.fontFamily} ${style.fontSize} ${style.fontWeight}`,
      box: `${style.borderTopWidth} ${style.borderTopColor} ${style.borderTopLeftRadius} ${style.paddingLeft} ${style.backgroundColor}`,
      color: style.color,
    };
  });
}

const ROWS: [string, 'websocket' | 'grpc', object, (language: Language) => string[]][] = [
  [
    'WebSocket с путём и двумя ответными сообщениями',
    'websocket',
    webSocket({ path: '/ws/chat' }),
    (language) => [
      WORDS.messages[language],
      `${WORDS.path[language]}: /ws/chat`,
      'subscribe',
      'subscribed',
      'refused',
    ],
  ],
  [
    'gRPC с названием, сервисом и сообщением запроса',
    'grpc',
    grpc({ title: 'Sign in', service: AUTH, request: { message: 'LoginRequest' } }),
    (language) => [
      WORDS.request[language],
      `${WORDS.service[language]}: ${AUTH}`,
      `${WORDS.message[language]}: LoginRequest`,
    ],
  ],
  [
    'gRPC без названия',
    'grpc',
    grpc({ service: AUTH, request: { message: 'LoginRequest' } }),
    (language) => [
      WORDS.request[language],
      `${WORDS.service[language]}: ${AUTH}`,
      `${WORDS.message[language]}: LoginRequest`,
    ],
  ],
  [
    'gRPC, где есть только сервис и метод',
    'grpc',
    grpc({ service: AUTH }),
    (language) => [WORDS.request[language], `${WORDS.service[language]}: ${AUTH}`],
  ],
];

for (const language of LANGUAGES) {
  test.describe(`чтение, ${language}`, () => {
    test.use({ locale: LOCALE[language] });

    for (const [name, key, contract, want] of ROWS) {
      test(`S-1 ${name}: строка первая в разделе`, async ({ page }) => {
        await read(page, key, contract);
        const got = await parts(page, key === 'grpc' ? 'request' : 'messages');
        const expected = want(language);

        expect(got).toHaveLength(expected.length);
        expected.forEach((text, i) =>
          i < 2 || key === 'grpc' ? expect(got[i]).toBe(text) : expect(got[i]).toContain(text),
        );
      });
    }
  });
}

function titleAndSaid(page: Page) {
  return page.evaluate(() => {
    const element = document.querySelector('[data-testid=contract-detail] h2')!;
    const target = document.querySelector('[data-testid=contracts-announcement]')!;
    const box = (holder: Element) => {
      const rect = holder.getBoundingClientRect();

      return { text: holder.textContent, height: rect.height, right: rect.right };
    };

    return { title: box(element), said: box(target), isQuiet: target.className === 'sr-only' };
  });
}

interface Expected {
  text: string;
  shortHeight: number;
}

/** The announcement is on the screen, not only for a screen reader, and wraps inside the window. */
function expectSaidOnScreen(
  long: Awaited<ReturnType<typeof titleAndSaid>>,
  { text, shortHeight }: Expected,
): void {
  expect(long.isQuiet, 'объявление видно на экране').toBe(false);
  expect(long.said.text).toContain(text);
  expect(long.said.height).toBeGreaterThan(shortHeight + 10);
  expect(long.said.right).toBeLessThanOrEqual(1024);
}

test.describe('чтение, вид и пустые значения', () => {
  test.use({ locale: 'en-US' });

  const BLANK: [string, 'websocket' | 'grpc', object][] = [
    ['путь: нет ключа', 'websocket', webSocket({})],
    ['путь: три пробела', 'websocket', webSocket({ path: '   ' })],
    ['сервис: пусто', 'grpc', grpc({ title: 'Sign in', service: '' })],
    ['сервис: три пробела', 'grpc', grpc({ title: 'Sign in', service: '   ' })],
  ];

  for (const [name, key, contract] of BLANK) {
    test(`S-2 ${name}: строки и пустого раздела нет`, async ({ page }) => {
      await read(page, key, contract);
      const detail = byTestId(page, 'contract-detail');

      await expect(detail.locator('h2')).not.toBeEmpty(); // Control: the detail is shown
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
    await read(page, 'websocket', webSocket({ path: '/ws/chat' }));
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
      const tags = byTestId(page, 'contract-detail').locator('[data-section] [data-tone]');
      const tag = tags.filter({ hasText: text }).first();

      await expect(tag).toBeVisible();
      const look = await tag.evaluate((element) => {
        const style = getComputedStyle(element);

        return [
          element.getBoundingClientRect().height,
          style.whiteSpace,
          style.flexShrink,
          style.overflowWrap,
        ];
      });

      expect(look).toEqual([18, 'nowrap', '0', 'normal']);
    }
  });

  const LONG_PATH = `/${'a'.repeat(199)}`;
  const LONG_SERVICE = `${'abcdefghi.'.repeat(19)}abcdefghij`;
  const LONG: [string, 'websocket' | 'grpc', object, string][] = [
    ['путь в 200 знаков', 'websocket', webSocket({ path: LONG_PATH }), LONG_PATH],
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
        await expect(byTestId(page, 'contracts-announcement')).toContainText(value);
      }

      const [tagBox, placeBox] = [(await tag.boundingBox())!, (await place.boundingBox())!];

      expect(tagBox.x + tagBox.width).toBeLessThanOrEqual(placeBox.x + placeBox.width + 0.5);
      expect(tagBox.height).toBeGreaterThan(18 + 10); // Wrapped: taller than a tag of one line by a line
      // Every character is inside the frame of the tag
      const outside = await tag.evaluate((element) => {
        const range = document.createRange();

        range.selectNodeContents(element);
        const bounds = element.getBoundingClientRect();

        return Array.from(range.getClientRects()).filter((rect) => {
          const isOutAcross = rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5;
          const isOutDown = rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1;

          return isOutAcross || isOutDown;
        }).length;
      });

      expect(outside).toBe(0);
      expect(await sideways(page)).toEqual([]);
    });
  }

  test('AC-8 заголовок и объявление безымянного gRPC переносятся, короткие в одну строку', async ({
    page,
  }) => {
    await read(page, 'grpc', grpc({ service: AUTH }));
    await expect(byTestId(page, 'contracts-announcement')).toContainText(AUTH);
    const short = await titleAndSaid(page);

    expect(short.title.text).toBe(`${AUTH}.Login`);
    expect(short.title.height).toBeCloseTo(21, 0); // The height of the title line before wrapping was allowed
    await page.evaluate(() => window.sessionStorage.clear());
    await read(page, 'grpc', grpc({ service: LONG_SERVICE }));
    await expect(byTestId(page, 'contracts-announcement')).toContainText(LONG_SERVICE);
    const long = await titleAndSaid(page);

    expect(long.title.text).toBe(`${LONG_SERVICE}.Login`);
    expect(long.title.height).toBeCloseTo(2 * short.title.height, 0);
    expect(long.title.right).toBeLessThanOrEqual(1024);
    expectSaidOnScreen(long, { text: LONG_SERVICE, shortHeight: short.said.height });
    expect(await sideways(page)).toEqual([]);
  });
});
