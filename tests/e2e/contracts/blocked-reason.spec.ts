// The lock panel names the damage by its code, and the arrow of a two-way edge (docs/contracts/ux.md).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { TOKEN, rows, tokenWorld } from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge, type World } from './support/world';

// The damaged text is put in after the open, not through `rawContracts`: `openWorld` would replace
// `"schemaId":"x"` in it, and the file has to hold the text as written.
function counted(raw: string): World & { raw: string } {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    contracts: null,
    raw,
  };
}

async function panelText(page: Page, world: World & { raw: string }): Promise<string> {
  const { contractsPath } = await openWorld(page, world);

  await page.evaluate(([path, text]) => window.__SSD_TEST__!.putFile(path!, text!), [
    contractsPath,
    world.raw,
  ] as const);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  const locator = byTestId(page, 'contracts-block-text');

  await expect(locator).toBeVisible();

  return (await locator.innerText()).replace(/\s+/g, ' ');
}

const HEAD = '{"formatVersion":1,"schemaId":"x"';
// The expected line is counted by hand: the 1-based line of the first character that breaks the JSON.
const JSON_CASES: [string, string, number][] = [
  ['LF, line 3', `{\n"formatVersion":1,\n"schemaId":"x",,\n"edges":{}\n}`, 3],
  ['CRLF, line 3', `{\r\n"formatVersion":1,\r\n"schemaId":"x",,\r\n"edges":{}\r\n}`, 3],
  ['line 1', `{,"formatVersion":1}`, 1],
  ['cut off at the end, line 3', `{"formatVersion":1,\n"schemaId":"x",\n"edges":{`, 3],
  ['line 6 (CRLF, junk after the value)', `{\r\n"a":1,\r\n"b":2\r\n}\r\n\r\nx`, 6],
];
const LANGUAGE = {
  en: [
    'en-US',
    (line: number) => `invalid JSON on line ${line}`,
    'the file does not look like a contracts file',
  ],
  ru: [
    'ru-RU',
    (line: number) => `неверный JSON в строке ${line}`,
    'содержимое не похоже на файл контрактов',
  ],
  uk: [
    'uk-UA',
    (line: number) => `неправильний JSON у рядку ${line}`,
    'вміст не схожий на файл контрактів',
  ],
} as const;

for (const [language, [locale, json, shape]] of Object.entries(LANGUAGE)) {
  test.describe(`language ${language}`, () => {
    test.use({ locale });

    for (const [name, raw, line] of JSON_CASES) {
      test(`JSON ${name}`, async ({ page }) => {
        const text = await panelText(page, counted(raw));

        expect(text).toContain(json(line));
        expect(text).not.toMatch(
          /Unexpected|position|token|JSON\.parse|Expected|не удалось|SyntaxError/i,
        );
        expect(text).not.toContain('$');
      });
    }

    test('the file root is an array: no brackets and no "$"', async ({ page }) => {
      const text = await panelText(page, counted('[]'));

      expect(text).toContain(shape);
      expect(text).not.toMatch(/[()$]/);
      expect(text).not.toMatch(/must be a JSON object/);
    });

    test('the form with a location: edges is an array', async ({ page }) => {
      const text = await panelText(page, counted(`${HEAD},"edges":[]}`));

      console.log(`SHAPE-AT ${language}: ${text}`);
      expect(text).toContain(shape);
      expect(text).not.toMatch(/must be|Invalid|invalid_/);
    });
  });
}

test.describe('axe and raw text', () => {
  test.use({ locale: 'en-US' });

  test('panel axe: serious/critical 0', async ({ page }) => {
    await panelText(page, counted(JSON_CASES[0]![1]));
    const result = await new AxeBuilder({ page }).analyze();
    const bad = result.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );

    expect(bad.map((violation) => violation.id)).toEqual([]);
    expect(result.passes.length).toBeGreaterThan(5);
  });
});

test.describe('the arrow', () => {
  test.use({ locale: 'en-US' });

  for (const [type, arrow] of [
    ['websocket', '↔'],
    ['http', '→'],
  ] as const) {
    test(`${type}: "${arrow}"`, async ({ page }) => {
      const contract =
        type === 'websocket'
          ? { id: 'w1', form: 'websocket', message: { name: 'ping', direction: 'forward' } }
          : TOKEN;
      const world = tokenWorld([contract]);

      world.edges = world.edges.map((edge) =>
        edge.id === 'e_web_auth' ? { ...edge, type } : edge,
      );
      await openWorld(page, world);
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
      await expect(rows(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Back to diagram' }).click();
      await byTestId(page, 'btn-undo').click();
      const live = page.locator('[aria-live], [role=status]');

      await expect(
        live.filter({ hasText: `Undone: contracts edit Web App ${arrow} Auth Service` }),
      ).not.toHaveCount(0);
      const other = arrow === '↔' ? '→' : '↔';

      await expect(live.filter({ hasText: `Web App ${other} Auth Service` })).toHaveCount(0);
      await byTestId(page, 'btn-redo').click();
      await expect(
        live.filter({ hasText: `Redone: contracts edit Web App ${arrow} Auth Service` }),
      ).not.toHaveCount(0);
    });
  }
});
