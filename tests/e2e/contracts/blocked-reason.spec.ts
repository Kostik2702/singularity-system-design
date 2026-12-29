// SSD-593: проверка SSD-580 (причина повреждения в панели блокировки по коду) и SSD-576 (стрелка «↔», FR-85).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tid } from '@tests/e2e/editor/support';
import { TOKEN, rows, tokenWorld } from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge, type World } from './support/world';

// openWorld разбирает rawC как JSON (помощник тестов), поэтому повреждённый текст кладём сами после открытия
const counted = (raw: string): World & { raw: string } => ({
  ...tokenWorld(),
  edges: tokenWorld().edges.map((e) => (e.id === 'e_web_auth' ? { ...e, count: 1 } : e)),
  contracts: null,
  raw,
});
const panelText = async (page: Page, world: World & { raw: string }): Promise<string> => {
  const { cPath } = await openWorld(page, world);

  await page.evaluate(([p, t]) => window.__SSD_TEST__!.putFile(p!, t!), [
    cPath,
    world.raw,
  ] as const);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  const p = tid(page, 'contracts-block-text');

  await expect(p).toBeVisible();

  return (await p.innerText()).replace(/\s+/g, ' ');
};

const HEAD = '{"formatVersion":1,"schemaId":"x"';
// ожидание строки считаем руками: номер строки (1-based) первого символа, ломающего JSON
const JSON_CASES: [string, string, number][] = [
  ['LF, строка 3', `{\n"formatVersion":1,\n"schemaId":"x",,\n"edges":{}\n}`, 3],
  ['CRLF, строка 3', `{\r\n"formatVersion":1,\r\n"schemaId":"x",,\r\n"edges":{}\r\n}`, 3],
  ['1-я строка', `{,"formatVersion":1}`, 1],
  ['обрыв в конце, строка 3', `{"formatVersion":1,\n"schemaId":"x",\n"edges":{`, 3],
  ['строка 6 (CRLF, мусор после значения)', `{\r\n"a":1,\r\n"b":2\r\n}\r\n\r\nx`, 6],
];
const LANG = {
  en: [
    'en-US',
    (n: number) => `invalid JSON on line ${n}`,
    'the file does not look like a contracts file',
  ],
  ru: [
    'ru-RU',
    (n: number) => `неверный JSON в строке ${n}`,
    'содержимое не похоже на файл контрактов',
  ],
  uk: [
    'uk-UA',
    (n: number) => `неправильний JSON у рядку ${n}`,
    'вміст не схожий на файл контрактів',
  ],
} as const;

for (const [lang, [locale, json, shape]] of Object.entries(LANG)) {
  test.describe(`язык ${lang}`, () => {
    test.use({ locale });

    for (const [name, raw, line] of JSON_CASES) {
      test(`JSON ${name}`, async ({ page }) => {
        const t = await panelText(page, counted(raw));

        expect(t).toContain(json(line));
        expect(t).not.toMatch(
          /Unexpected|position|token|JSON\.parse|Expected|не удалось|SyntaxError/i,
        );
        expect(t).not.toContain('$');
      });
    }

    test('корень файла — массив: без скобок и «$»', async ({ page }) => {
      const t = await panelText(page, counted('[]'));

      expect(t).toContain(shape);
      expect(t).not.toMatch(/[()$]/);
      expect(t).not.toMatch(/must be a JSON object/);
    });
    test('форма с местом: edges — массив', async ({ page }) => {
      const t = await panelText(page, counted(`${HEAD},"edges":[]}`));

      console.log(`SHAPE-AT ${lang}: ${t}`);
      expect(t).toContain(shape);
      expect(t).not.toMatch(/must be|Invalid|invalid_/);
    });
  });
}

test.describe('axe и сырой текст', () => {
  test.use({ locale: 'en-US' });
  test('axe панели: serious/critical 0', async ({ page }) => {
    await panelText(page, counted(JSON_CASES[0]![1]));
    const res = await new AxeBuilder({ page }).analyze();
    const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

    expect(bad.map((v) => v.id)).toEqual([]);
    expect(res.passes.length).toBeGreaterThan(5);
  });
});

test.describe('FR-85 стрелка', () => {
  test.use({ locale: 'en-US' });

  for (const [type, arrow] of [
    ['websocket', '↔'],
    ['http', '→'],
  ] as const) {
    test(`${type}: «${arrow}»`, async ({ page }) => {
      const contract =
        type === 'websocket'
          ? { id: 'w1', form: 'websocket', message: { name: 'ping', direction: 'forward' } }
          : TOKEN;
      const w = tokenWorld([contract]);

      w.edges = w.edges.map((e) => (e.id === 'e_web_auth' ? { ...e, type } : e));
      await openWorld(page, w);
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
      await expect(rows(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Back to schema' }).click();
      await tid(page, 'btn-undo').click();
      const live = page.locator('[aria-live], [role=status]');

      await expect(
        live.filter({ hasText: `Undone: contracts edit Web App ${arrow} Auth Service` }),
      ).not.toHaveCount(0);
      const other = arrow === '↔' ? '→' : '↔';

      await expect(live.filter({ hasText: `Web App ${other} Auth Service` })).toHaveCount(0);
      await tid(page, 'btn-redo').click();
      await expect(
        live.filter({ hasText: `Redone: contracts edit Web App ${arrow} Auth Service` }),
      ).not.toHaveCount(0);
    });
  }
});
