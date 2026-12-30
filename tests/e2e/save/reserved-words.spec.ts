/// <reference lib="dom" />
// A schema file refused only for a reserved word names the section, the word and the path; other refusals keep their
// text. Texts are typed by hand, the former ones from the dictionary of 337899e.
import { expect, test, type Page } from '@playwright/test';
import { enterContracts } from '@tests/e2e/contracts/support/world';
import { openExportDialog, seedProjects, byTestId } from '@tests/e2e/export/support';
import { edges, nodes } from '@tests/e2e/editor/support';
import type { Language } from '@/common/types/i18n/languages';
import { alertOf } from '@tests/e2e/shared/locators';
import { schemaItem } from './support';

type Section = 'nodes' | 'edges' | 'layout';
type Format = 'markdown' | 'png' | 'svg';
const LANGUAGES = ['ru', 'en', 'uk'] as const;
const FORMATS = ['markdown', 'png', 'svg'] as const;
const LOCALE = { ru: 'ru-RU', en: 'en-US', uk: 'uk-UA' } as const;
const PROTO = '__proto__';
/** Written as `__proto__` in the file: in an object literal that key would set the prototype instead. */
const PROTO_KEY = '@@proto';
/** The inner mark of a number that JSON.parse would round (EXACT_NUMBER_KEY). */
const MARK = '\u0000n';

const texts = {
  ru: {
    sections: { nodes: 'Узлы', edges: 'Связи', layout: 'Расположение' },
    reserved: (section: string, id: string, path: string) =>
      `В разделе «${section}» есть id «${id}», а это служебное слово. Замените его во всём файле и откройте схему снова. Путь: ${path}`,
    open: (name: string) => `Не удалось открыть схему «${name}».`,
    rename: 'Не удалось переименовать схему.',
    export: 'Не удалось выполнить экспорт.',
    renameButton: 'Переименовать',
    whole: 'Весь проект',
  },
  en: {
    sections: { nodes: 'Nodes', edges: 'Edges', layout: 'Layout' },
    reserved: (section: string, id: string, path: string) =>
      `The “${section}” section has the id “${id}”, which is a reserved word. Replace it throughout the file and open the diagram again. Path: ${path}`,
    open: (name: string) => `Could not open the diagram “${name}”.`,
    rename: 'Could not rename the diagram.',
    export: 'Export failed.',
    renameButton: 'Rename',
    whole: 'Whole project',
  },
  uk: {
    sections: { nodes: 'Вузли', edges: 'Зв’язки', layout: 'Розташування' },
    reserved: (section: string, id: string, path: string) =>
      `У розділі «${section}» є id «${id}», а це службове слово. Замініть його в усьому файлі й відкрийте схему знову. Шлях: ${path}`,
    open: (name: string) => `Не вдалося відкрити схему «${name}».`,
    rename: 'Не вдалося перейменувати схему.',
    export: 'Не вдалося виконати експорт.',
    renameButton: 'Перейменувати',
    whole: 'Увесь проєкт',
  },
} as const;
const DAMAGED_WORD = /повреж|damaged|пошкодж/i;

function damaged(path: string) {
  return `Файл повреждён. Восстановите его из копии или удалите. Путь: ${path}`;
}

function unread(path: string) {
  return `Проверьте, что файл на месте и доступен для чтения. Файл: ${path}`;
}

const MAIN = 'Главная';
const PAY = 'Оплата';
const PATH = '/projects/shop/schemas/pay.json';
const MANIFEST = '/projects/shop/project.json';

interface Sheet {
  [key: string]: unknown;
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  layout: Record<string, unknown> & {
    nodes: Record<string, unknown>;
    edges: Record<string, unknown>;
  };
}

/** A valid diagram of `count` nodes n0, n1, ... and the edge e0 between the first two. */
function buildSheet(id: string, name: string, count = 2): Sheet {
  const ids = Array.from({ length: count }, (_, i) => `n${i}`);

  return {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: ids.map((nodeId, i) => ({ id: nodeId, type: 'service', name: `${name} ${i}` })),
    edges: [{ id: 'e0', type: 'http', from: { node: 'n0' }, to: { node: 'n1' } }],
    layout: {
      nodes: Object.fromEntries(
        ids.map((nodeId, i) => [
          nodeId,
          { x: 72 + (i % 4) * 216, y: 96 + Math.floor(i / 4) * 172 },
        ]),
      ),
      edges: { e0: { waypoints: [] } },
    },
  };
}

function toJsonText(doc: unknown): string {
  return JSON.stringify(doc, null, 2).replaceAll(PROTO_KEY, PROTO);
}

/** The file of the second diagram after `change`. */
function pay(change: (sheet: Sheet) => void = () => {}, count = 2): string {
  const sheet = buildSheet('sch_pay', PAY, count);

  change(sheet);

  return toJsonText(sheet);
}

/** Gives node number `at` the id everywhere it is written: the node, the ends of edges, the layout. */
function renameNode(sheet: Sheet, at: number, id: string): void {
  const was = sheet.nodes[at]!.id as string;

  sheet.nodes[at]!.id = id;

  for (const edge of sheet.edges) {
    for (const end of ['from', 'to'] as const) {
      if ((edge[end] as { node: string }).node === was) {
        edge[end] = { node: id };
      }
    }
  }

  sheet.layout.nodes[id] = sheet.layout.nodes[was];
  delete sheet.layout.nodes[was];
}

function renameEdge(sheet: Sheet, id: string): void {
  sheet.edges[0]!.id = id;
  sheet.layout.edges = { [id]: { waypoints: [] } };
}

interface PayPlace {
  name?: string;
  folder?: string;
  file?: string;
}

async function start(
  page: Page,
  payText: string,
  { name = PAY, folder = 'shop', file = 'pay.json' }: PayPlace = {},
) {
  await seedProjects(page, [
    {
      folder,
      id: 'prj_shop',
      name: 'Shop',
      schemas: [
        {
          id: 'sch_main',
          file: 'schemas/main.json',
          name: MAIN,
          text: toJsonText(buildSheet('sch_main', MAIN)),
        },
        { id: 'sch_pay', file: `schemas/${file}`, name, text: payText },
      ],
    },
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?storage=session');
}

async function openMain(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Shop' }).click();
  await schemaItem(page, MAIN).click();
  await mainIsOpen(page);
}

async function mainIsOpen(page: Page): Promise<void> {
  await expect(byTestId(page, 'title-block')).toContainText(MAIN);
  await expect(nodes(page)).toHaveCount(2);
  await expect(nodes(page).first()).toContainText(MAIN);
}

/** Every file of the projects as it lies in the storage: path to base64. */
function files(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };

    return Object.fromEntries(
      snap.nodes
        .filter((node) => node.kind === 'file' && node.path !== '/settings.json')
        .map((node) => [node.path, node.data!]),
    );
  });
}

/** The person edits the file outside the application. */
function edit(page: Page, path: string, body: string) {
  return page.evaluate(
    ([filePath, text]) => window.__SSD_TEST__!.putBytes(filePath!, new TextEncoder().encode(text)),
    [path, body] as const,
  );
}

async function exported(page: Page) {
  return Object.keys(await files(page)).filter((key) => /\.(md|png|svg)$/.test(key));
}

async function exportWhole(page: Page, language: Language, format: Format): Promise<void> {
  await openExportDialog(page);
  await byTestId(page, 'export-scope').getByText(texts[language].whole, { exact: true }).click();
  await byTestId(page, `export-format-${format}`).click();
  await byTestId(page, 'export-run').click();
}

const RESERVED_WORD_CASES: Record<string, { word: string; section: Section; text: string }> = {
  'узел constructor': {
    word: 'constructor',
    section: 'nodes',
    text: pay((sheet) => renameNode(sheet, 1, 'constructor')),
  },
  'связь prototype': {
    word: 'prototype',
    section: 'edges',
    text: pay((sheet) => renameEdge(sheet, 'prototype')),
  },
  'узел __proto__, он же в layout': {
    word: PROTO,
    section: 'nodes',
    text: pay((sheet) => renameNode(sheet, 1, PROTO_KEY)),
  },
};
const PROTO_KEY_CASES: Record<string, { section: Section; text: string }> = {
  'в layout.nodes, узла с таким id нет': {
    section: 'layout',
    text: pay((sheet) => {
      sheet.layout.nodes[PROTO_KEY] = { x: 0, y: 0 };
    }),
  },
  'прямо в layout': {
    section: 'layout',
    text: pay((sheet) => {
      sheet.layout[PROTO_KEY] = {};
    }),
  },
  'в свойствах узла': {
    section: 'nodes',
    text: pay((sheet) => {
      sheet.nodes[1]!.props = { [PROTO_KEY]: 'x' };
    }),
  },
  'внутри связи': {
    section: 'edges',
    text: pay((sheet) => {
      sheet.edges[0]![PROTO_KEY] = 'x';
    }),
  },
};

for (const language of LANGUAGES) {
  const say = texts[language];

  test.describe(language, () => {
    test.use({ locale: LOCALE[language] });

    for (const [where, row] of Object.entries(RESERVED_WORD_CASES)) {
      test(`S-1 ${language}, ${where}: названы раздел, слово и путь, файл прежний, «Главная» открыта`, async ({
        page,
      }) => {
        await start(page, row.text);
        await openMain(page);
        await expect(alertOf(page)).toHaveCount(0);
        const before = await files(page);

        await schemaItem(page, PAY).click();
        await expect(alertOf(page)).toHaveText([
          `${say.open(PAY)} ${say.reserved(say.sections[row.section], row.word, PATH)}`,
        ]);
        await expect(alertOf(page)).not.toContainText(DAMAGED_WORD);
        await mainIsOpen(page);
        expect(await files(page)).toEqual(before);
      });
    }

    test(`S-2 ${language}: переименование называет слово, название и файлы прежние`, async ({
      page,
    }) => {
      await start(
        page,
        pay((sheet) => renameEdge(sheet, 'constructor')),
      );
      await openMain(page);
      const before = await files(page);
      const item = schemaItem(page, PAY);

      await item.hover();
      await item.getByRole('button', { name: say.renameButton, exact: true }).click();
      await byTestId(page, 'schema-list').getByRole('textbox').fill('Платежи');
      await page.keyboard.press('Enter');
      await expect(alertOf(page)).toHaveText([
        `${say.rename} ${say.reserved(say.sections.edges, 'constructor', PATH)}`,
      ]);
      await page.keyboard.press('Escape');
      await expect(schemaItem(page, PAY)).toHaveCount(1);
      await expect(schemaItem(page, 'Платежи')).toHaveCount(0);
      expect(await files(page)).toEqual(before);
    });

    for (const format of FORMATS) {
      test(`S-3 ${language}, ${format}: экспорт называет слово и ничего не пишет; после замены слова пишет`, async ({
        page,
      }) => {
        await start(
          page,
          pay((sheet) => renameNode(sheet, 0, 'prototype')),
        );
        await openMain(page);
        const before = await files(page);

        await exportWhole(page, language, format);
        await expect(byTestId(page, 'export-error')).toHaveText(
          `${say.export} ${say.reserved(say.sections.nodes, 'prototype', PATH)}`,
        );
        await expect(byTestId(page, 'export-result')).toHaveCount(0);
        expect(await files(page)).toEqual(before);
        expect(await exported(page)).toEqual([]);
        // control: the same query finds the files of an export that went through
        await edit(page, PATH, pay());
        await byTestId(page, 'export-run').click();
        await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
        expect((await exported(page)).length).toBeGreaterThanOrEqual(2);
      });
    }

    for (const [where, row] of Object.entries(PROTO_KEY_CASES)) {
      test(`S-4 ${language}, ключ __proto__ ${where}: раздел по месту слова`, async ({ page }) => {
        await start(page, row.text);
        await openMain(page);
        await schemaItem(page, PAY).click();
        await expect(alertOf(page)).toHaveText([
          `${say.open(PAY)} ${say.reserved(say.sections[row.section], PROTO, PATH)}`,
        ]);
      });
    }

    test(`S-5 ${language}: слова названы по одному, после последней замены схема открыта`, async ({
      page,
    }) => {
      // each step is the file after one more replacement; the last has none left
      const steps: [Section, string][] = [
        ['nodes', 'prototype'],
        ['nodes', PROTO],
        ['nodes', 'constructor'],
        ['edges', PROTO],
        ['layout', PROTO],
      ];
      const after = (done: number) =>
        pay((sheet) => {
          if (done < 5) {
            sheet.layout.nodes[PROTO_KEY] = { x: 0, y: 0 };
          }

          if (done < 4) {
            sheet.edges[0]![PROTO_KEY] = 'x';
          }

          if (done < 3) {
            renameNode(sheet, 10, 'constructor');
          }

          if (done < 2) {
            sheet.nodes[2]!.props = { [PROTO_KEY]: 'x' };
          }

          if (done < 1) {
            renameNode(sheet, 2, 'prototype');
          }
        }, 12);

      await start(page, after(0));
      await openMain(page);

      for (const [i, [section, word]] of steps.entries()) {
        await edit(page, PATH, after(i));
        await schemaItem(page, PAY).click();
        await expect(alertOf(page), `шаг ${i + 1}`).toHaveText([
          `${say.open(PAY)} ${say.reserved(say.sections[section], word, PATH)}`,
        ]);
      }

      await edit(page, PATH, after(steps.length));
      await schemaItem(page, PAY).click();
      await expect(byTestId(page, 'title-block')).toContainText(PAY);
      await expect(nodes(page)).toHaveCount(12);
      await expect(alertOf(page)).toHaveCount(0);
    });
  });
}

test.describe('прежние тексты', () => {
  test.use({ locale: LOCALE.ru });

  const OLD_TEXT_FILES: Record<string, string> = {
    'узел constructor и связь на несуществующий узел': pay((sheet) => {
      renameNode(sheet, 1, 'constructor');
      sheet.edges[0]!.to = { node: 'ghost' };
    }),
    'два узла constructor': pay((sheet) => {
      sheet.nodes[0]!.id = 'constructor';
      sheet.nodes[1]!.id = 'constructor';
      sheet.edges = [];
      sheet.layout = { nodes: {}, edges: {} };
    }),
    'ключ __proto__ в узле, у другого узла нет названия': pay((sheet) => {
      sheet.nodes[0]!.props = { [PROTO_KEY]: 'x' };
      delete sheet.nodes[1]!.name;
    }),
    'ключ __proto__ в корне': pay((sheet) => {
      sheet[PROTO_KEY] = {};
    }),
    'ключ __proto__ в layoutOld': pay((sheet) => {
      sheet.layoutOld = { [PROTO_KEY]: {} };
    }),
    'ключ __proto__ в nodesOld': pay((sheet) => {
      sheet.nodesOld = [{ [PROTO_KEY]: {} }];
    }),
    'метка больших чисел на месте id узла': pay((sheet) => renameNode(sheet, 1, MARK)),
  };

  for (const [trouble, body] of Object.entries(OLD_TEXT_FILES)) {
    test(`S-6 ${trouble}: при открытии и при экспорте прежний текст`, async ({ page }) => {
      await start(page, body);
      await openMain(page);
      const before = await files(page);

      await schemaItem(page, PAY).click();
      await expect(alertOf(page)).toHaveText([`${texts.ru.open(PAY)} ${damaged(PATH)}`]);
      await mainIsOpen(page);
      await exportWhole(page, 'ru', 'markdown');
      await expect(byTestId(page, 'export-error')).toHaveText(`${texts.ru.export} ${unread(PATH)}`);
      expect(await files(page)).toEqual(before);
    });
  }

  test('S-7 лишняя запись constructor в layout: схема открыта, отказа нет', async ({ page }) => {
    await start(
      page,
      pay((sheet) => Object.assign(sheet.layout.nodes, { constructor: { x: 0, y: 0 } })),
    );
    await openMain(page);
    await schemaItem(page, PAY).click();
    await expect(byTestId(page, 'title-block')).toContainText(PAY);
    await expect(nodes(page)).toHaveCount(2);
    await expect(edges(page)).toHaveCount(1);
    await expect(alertOf(page)).toHaveCount(0);
  });

  const manifest = (schemaId: string, more: object = {}) =>
    toJsonText({
      formatVersion: 1,
      id: 'prj_shop',
      name: 'Shop',
      createdAt: '2026-12-07T08:30:00.000Z',
      updatedAt: '2026-12-07T08:30:00.000Z',
      schemas: [{ id: schemaId, file: 'schemas/pay.json', name: PAY }],
      ...more,
    });
  const MANIFEST_CASES: Record<string, string> = {
    'схема с id constructor': manifest('constructor'),
    'ключ __proto__ в разделе layout': manifest('sch_pay', { layout: { [PROTO_KEY]: {} } }),
    'ключ __proto__ в разделе edges': manifest('sch_pay', { edges: { [PROTO_KEY]: {} } }),
  };

  for (const [what, body] of Object.entries(MANIFEST_CASES)) {
    test(`S-8 project.json, ${what}: сам проект и список говорят по-прежнему`, async ({ page }) => {
      await start(page, pay());
      const row = byTestId(page, 'project-row').filter({ hasText: 'Shop' });

      await expect(row).toHaveCount(1);
      // broken after the list was read: the project itself meets it
      await edit(page, MANIFEST, body);
      await row.click();
      await expect(alertOf(page)).toHaveText([damaged(MANIFEST)]);
      await page.reload();
      await expect(
        page.getByText(
          'Файл проекта повреждён. Восстановите project.json из копии или удалите папку проекта.',
          { exact: true },
        ),
      ).toHaveCount(1);
      await expect(page.getByText(/служебное слово/)).toHaveCount(0);
    });
  }

  for (const section of ['edges', 'layout']) {
    test(`S-8 файл контрактов, ключ __proto__ в разделе ${section}: вид «Контракты» говорит по-прежнему`, async ({
      page,
    }) => {
      const body = { formatVersion: 1, schemaId: 'sch_main', edges: {} };

      await start(page, pay());
      await openMain(page);
      await edit(
        page,
        '/projects/shop/schemas/main.contracts.json',
        toJsonText({ ...body, [section]: { [PROTO_KEY]: [] } }),
      );
      await nodes(page).first().click();
      await byTestId(page, 'inspector-edge-row').first().click();
      await enterContracts(page);
      await expect(
        page.getByRole('heading', { name: 'Файл контрактов повреждён', exact: true }),
      ).toBeVisible();
      await expect(byTestId(page, 'contracts-block-text').locator('p').first()).toHaveText(
        `/projects/shop/schemas/main.contracts.json: содержимое не похоже на файл контрактов (${section}.${PROTO}). Исправьте файл или верните его из git и нажмите «Повторить».`,
      );
    });
  }
});

test.describe('знаки разметки и подстановки', () => {
  test.use({ locale: LOCALE.ru });

  for (const odd of ['<b>x', '{{id}} {{path}}', '$t(errors.sectionEdges)', "$& $1 $'"]) {
    test(`название, папка и файл «${odd}» показаны как есть`, async ({ page }) => {
      const path = `/projects/${odd}/schemas/${odd}.json`;
      const sheet = buildSheet('sch_pay', odd);

      renameNode(sheet, 1, 'constructor');
      await start(page, toJsonText(sheet), { name: odd, folder: odd, file: `${odd}.json` });
      await openMain(page);
      const reason = texts.ru.reserved('Узлы', 'constructor', path);

      await byTestId(page, 'schema-item').nth(1).click();
      await expect(alertOf(page)).toHaveCount(1);
      expect(await alertOf(page).textContent()).toBe(`${texts.ru.open(odd)} ${reason}`);
      await expect(alertOf(page).locator('b')).toHaveCount(0);
      await exportWhole(page, 'ru', 'svg');
      await expect(byTestId(page, 'export-error')).toBeVisible();
      expect(await byTestId(page, 'export-error').textContent()).toBe(
        `${texts.ru.export} ${reason}`,
      );
    });
  }
});
