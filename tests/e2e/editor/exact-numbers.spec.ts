// Numbers the application does not understand, through the window: the panel, the exports and a saved file keep the
// characters of the file and the inner mark shows nowhere. Files are read as text: `JSON.parse` loses such numbers.
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  runExport,
  seedProjects,
  byTestId,
  writtenFiles,
  type SeedProject,
} from '@tests/e2e/export/support';
import { nodeByName, nodes, selectNode } from './support';

test.use({ locale: 'ru-RU' });

const BIG = '12345678901234567890';
const RATIO = '0.1234567890123456789';
const MARK_KEY = String.raw`"\u0000n"`;

/** The mark as it could be seen: its key, the key as an HTML parser keeps it, as JSON spells it, an object as text. */
const MARK_LOOKS = ['\u0000n', '\ufffdn', 'u0000', '[object Object]'];

/** One line of text per value, so that an edit of the name changes one line. */
function sheetText(props: string, name = 'Заказы') {
  return `{
  "formatVersion": 1,
  "id": "sch_num",
  "kind": "architecture",
  "name": "Склад",
  "nodes": [
    {
      "id": "n_1",
      "type": "service",
      "name": "${name}",
      "props": ${props},
      "ext": {
        "list": [
          1e400,
          -0
        ]
      }
    },
    {
      "id": "n_2",
      "type": "database",
      "name": "База"
    }
  ],
  "edges": [
    {
      "id": "e_1",
      "type": "http",
      "from": {
        "node": "n_1"
      },
      "to": {
        "node": "n_2"
      },
      "props": {
        "limit": -1e400
      }
    }
  ],
  "layout": {
    "nodes": {
      "n_1": {
        "x": 72,
        "y": 96,
        "pin": 9007199254740993
      },
      "n_2": {
        "x": 432,
        "y": 96
      }
    },
    "edges": {}
  }
}
`;
}

const PROPS = `{
        "count": 1,
        "ratio": ${RATIO},
        "text": "${BIG}",
        "ticket": ${BIG}
      }`;

function project(text: string): SeedProject[] {
  return [
    {
      folder: 'shop',
      id: 'prj_num',
      name: 'Магазин',
      schemas: [
        { id: 'sch_num', file: 'schemas/stock.json', name: 'Склад', text },
        {
          id: 'sch_two',
          file: 'schemas/two.json',
          name: 'Вторая',
          text: sheetText('{}', 'Прочее').replace('sch_num', 'sch_two').replace('Склад', 'Вторая'),
        },
      ],
    },
  ];
}

async function fileText(page: Page, suffix: string): Promise<string> {
  const files = await writtenFiles(page, suffix);

  expect(files.map((written) => written.path)).toHaveLength(1);

  return asText(files[0]!);
}

/** No node of the page, no attribute and no value of a field shows the mark or an object turned into text. */
async function expectPageClean(page: Page): Promise<void> {
  const html = await page.evaluate(() => {
    const values = [...document.querySelectorAll('input, textarea')].map(
      (field) => (field as HTMLInputElement).value,
    );

    return [document.title, document.documentElement.outerHTML, ...values].join('\n');
  });

  expect(html).toContain('Склад'); // the control: this text does see the page

  for (const wrong of MARK_LOOKS) {
    expect(html).not.toContain(wrong);
  }
}

async function save(page: Page) {
  await page.keyboard.press('ControlOrMeta+s');
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
}

async function rename(page: Page, from: string, to: string) {
  await selectNode(page, nodeByName(page, from));
  await byTestId(page, 'inspector-name').fill(to);
  await byTestId(page, 'inspector-name').press('Enter');
  await expect(nodeByName(page, to)).toHaveCount(1);
}

function otherProps(page: Page) {
  return byTestId(page, 'inspector-other')
    .locator('dl > div')
    .evaluateAll((rows) =>
      rows.map((row) => [
        row.querySelector('dt')!.textContent,
        row.querySelector('dd')!.textContent,
      ]),
    );
}

let problems: string[];

test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));

  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(message.text());
    }
  });
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

async function openPropsSheet(page: Page): Promise<void> {
  const text = sheetText(PROPS);

  // the file of the person has `1.0`: the number is the same, the application writes it as `1`
  await seedProjects(page, project(text.replace('"count": 1,', '"count": 1.0,')));
  await openSeeded(page, 'Магазин', 'Склад');
  await selectNode(page, nodeByName(page, 'Заказы'));
}

/** What the "other properties" panel shows for the node, sorted as the test compares it. */
function shownProps() {
  return [
    ['count', '1'],
    ['ratio', RATIO],
    ['text', BIG],
    ['ticket', BIG],
    ['ext', '{\n  "list": [\n    1e400,\n    -0\n  ]\n}'],
  ].sort();
}

function expectExactMarkdown(markdown: string): void {
  expect(markdown).toContain('Заявки');
  expect(markdown).toContain(`count: 1. ratio: ${RATIO}. text: ${BIG}. ticket: ${BIG}.`);
  expect(markdown).toContain('limit: -1e400.');

  for (const wrong of [...MARK_LOOKS, 'Infinity']) {
    expect(markdown).not.toContain(wrong);
  }
}

test('S-7: «Другие свойства», the file and the spec have the characters of the file, the mark is nowhere', async ({
  page,
}) => {
  await openPropsSheet(page);
  await expect(byTestId(page, 'inspector-other')).toBeVisible();
  expect((await otherProps(page)).sort()).toEqual(shownProps());
  await expect(byTestId(page, 'inspector-field-tech')).toHaveValue('');
  await expectPageClean(page);

  // the panel of the edge
  await byTestId(page, 'inspector-edge-row').click();
  await expect(byTestId(page, 'inspector-other')).toContainText('limit');
  expect(await otherProps(page)).toEqual([['limit', '-1e400']]);
  await expectPageClean(page);

  await rename(page, 'Заказы', 'Заявки');
  await save(page);
  expect(await fileText(page, 'schemas/stock.json')).toBe(sheetText(PROPS, 'Заявки'));

  expect(await runExport(page, 'Текущая схема', 'markdown')).toHaveLength(1);
  const [spec] = await writtenFiles(page, '.md');
  const markdown = asText(spec!);

  expectExactMarkdown(markdown);

  await expectPageClean(page);
});

test('S-7: the SVG picture and the page opened again have the characters of the file', async ({
  page,
}) => {
  await openPropsSheet(page);
  await rename(page, 'Заказы', 'Заявки');
  await save(page);

  expect(await runExport(page, 'Текущая схема', 'svg')).toHaveLength(1);
  const [picture] = await writtenFiles(page, '.svg');
  const svg = asText(picture!);

  expect(svg).toContain('Заявки');

  for (const wrong of MARK_LOOKS) {
    expect(svg).not.toContain(wrong);
  }

  await expectPageClean(page);

  await page.reload();
  await openSeeded(page, 'Магазин', 'Склад');
  await selectNode(page, nodeByName(page, 'Заявки'));
  expect((await otherProps(page)).sort()).toEqual(shownProps());
});

test('a value typed into «Технология», undone and redone, leaves the numbers beside it', async ({
  page,
}) => {
  const props = PROPS.replace(/\n {6}\}$/, `,\n        "zz": -0\n      }`);

  await seedProjects(page, project(sheetText(props)));
  await openSeeded(page, 'Магазин', 'Склад');
  await selectNode(page, nodeByName(page, 'Заказы'));
  const tech = byTestId(page, 'inspector-field-tech');

  await tech.fill('Go');
  await tech.press('Tab');
  await byTestId(page, 'btn-undo').click();
  await expect(tech).toHaveValue('');
  await byTestId(page, 'btn-redo').click();
  await expect(tech).toHaveValue('Go');
  await save(page);
  const written = props.replace('"text"', '"tech": "Go",\n        "text"');

  expect(await fileText(page, 'schemas/stock.json')).toBe(sheetText(written));
  await expectPageClean(page);
});

test('S-13: a file with the key of the mark is told damaged and stays byte for byte', async ({
  page,
}) => {
  const text = sheetText(`{"o": {${MARK_KEY}: "1e400"}}`);

  await seedProjects(page, project(text));
  await openSeeded(page, 'Магазин', 'Вторая');
  await byTestId(page, 'schema-item').filter({ hasText: 'Склад' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'Склад' });

  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText(/повреждён/);
  await expect(nodes(page).filter({ hasText: 'Заказы' })).toHaveCount(0);
  await expectPageClean(page);
  await rename(page, 'Прочее', 'Иное');
  await save(page);
  expect(await fileText(page, 'schemas/two.json')).toContain('"name": "Иное"');
  expect(await fileText(page, 'schemas/stock.json')).toBe(text);
});

test('S-15: the key has come into project.json: the schema is written, the bar tells that the list is not', async ({
  page,
}) => {
  await seedProjects(page, project(sheetText(PROPS)));
  await openSeeded(page, 'Магазин', 'Склад');
  const manifest = '/projects/shop/project.json';
  const put = (text: string) =>
    page.evaluate(
      ([path, body]) =>
        (
          window as unknown as {
            __SSD_TEST__: { putFile(path: string, text: string): Promise<void> };
          }
        ).__SSD_TEST__.putFile(path!, body!),
      [manifest, text] as const,
    );
  const clean = (await fileText(page, 'shop/project.json')).replace(
    '"name":"Склад"',
    `"name":"Склад","ticket":${BIG}`,
  );
  const broken = clean.replace(/\}$/, `,"o":{${MARK_KEY}:"1"}}`);

  expect(broken).not.toBe(clean);
  await put(broken);

  await rename(page, 'Заказы', 'Заявки');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'error');
  const bar = page.getByRole('alert').filter({ hasText: 'project.json' });

  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText(
    'Изменения схемы записаны в её файл, но project.json не читается, поэтому его не перезаписали. ' +
      'Список схем и время изменения в нём пока прежние.',
  );
  await expectPageClean(page);
  expect(await fileText(page, 'schemas/stock.json')).toBe(sheetText(PROPS, 'Заявки'));
  expect(await fileText(page, 'shop/project.json')).toBe(broken);

  await put(clean);
  await rename(page, 'Заявки', 'Отгрузки');
  await save(page);
  await expect(bar).toHaveCount(0);
  expect(await fileText(page, 'schemas/stock.json')).toBe(sheetText(PROPS, 'Отгрузки'));
  expect(await fileText(page, 'shop/project.json')).toContain(`"ticket": ${BIG}`);
});
