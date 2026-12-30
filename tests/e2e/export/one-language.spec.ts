/// <reference lib="dom" />
// SSD-964: вся выгрузка на одном языке, том, что был в окне в миг нажатия «Экспортировать». Сценарии S-1…S-5
// тикета и две смены подряд. Рукой сменить язык посреди выгрузки нельзя, поэтому его меняет вызов `setLanguage`
// в странице, а миг держит задержанный файл, задержанное чтение хранилища или появление листа, не время.
// Подписи сверяются со всеми строками файлов переводов на диске. Кейсы X20-X26: tests/export/TEST-CASES.md.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  gate,
  mainText,
  contractsText,
  expectLanguage,
  settle,
  type Language,
} from '@tests/e2e/i18n/support';
import {
  openSeeded,
  parseXml,
  schemaText,
  seedProjects,
  stampText,
  byTestId,
  type Format,
  type SeedSchema,
} from './support';

test.use({ locale: 'en-US' });

type Scope = 'currentDiagram' | 'wholeProject';
type Tree = { [key: string]: string | Tree };

/** Ключ -> строка обоих файлов языка: основного и контрактов. */
function strings(language: Language): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: string | Tree, key: string): void => {
    if (typeof node === 'string') {
      out.set(key, node);
    } else {
      for (const [part, next] of Object.entries(node)) {
        walk(next, `${key}.${part}`);
      }
    }
  };

  for (const file of [language, `contracts/${language}`]) {
    const url = new URL(`../../../src/i18n/locales/${file}.json`, import.meta.url);

    walk(JSON.parse(readFileSync(url, 'utf8')) as Tree, file.replace(`/${language}`, ':'));
  }

  return out;
}

/** Куски строк языка вокруг подстановок, в которых есть кириллица: названия в проекте теста английские. */
function pieces(language: 'ru' | 'uk'): string[] {
  return [
    ...new Set(
      [...strings(language).values()]
        .flatMap((text) => text.split(/\{\{[^}]*\}\}/))
        .filter((piece) => /\p{Script=Cyrillic}/u.test(piece)),
    ),
  ];
}

const FOREIGN = [...pieces('uk'), ...pieces('ru')];

/** Украинские и русские строки переводов, найденные в тексте файла. */
function foreignIn(text: string): string[] {
  return FOREIGN.filter((piece) => text.includes(piece));
}

const MARKDOWN = ['nodes', 'edges', 'notes'].map((key) => `export.markdown.${key}`);
const CONTRACTS = [
  'section',
  'signature',
  'parties',
  'initiator',
  'provider',
  'description',
  'responsibility',
  'body',
  'fieldName',
  'fieldType',
  'fieldRequired',
  'fieldDescription',
  'yes',
  'no',
  'example',
  'responses',
  'response',
  'errors',
  'incomplete',
  'formMismatch',
].map((key) => `export.${key}`);

/** Подписи языка, которых в файле нет; `contracts` - есть ли у схемы раздел контрактов. */
function missing(text: string, language: Language, contracts: boolean): string[] {
  return [
    ...MARKDOWN.map((key) => mainText(language, key)),
    ...(contracts ? CONTRACTS.map((key) => contractsText(language, key)) : []),
  ].filter((label) => !text.includes(label));
}

const EDGE = 'e1';

function schema(index: number, contracts: number): SeedSchema {
  const id = `sch_${index}`;
  const name = `Sheet ${index}`;
  const doc = JSON.parse(
    schemaText({
      id,
      name,
      nodes: [
        { id: 'n1', type: 'client', name: 'Web' },
        { id: 'n2', type: 'service', name: 'Auth' },
        { id: 'n3', type: 'note', name: 'Remember' },
      ],
      edges: [{ id: EDGE, type: 'http', from: 'n1', to: 'n2' }],
    }),
  ) as { edges: { contractCount?: number }[] };

  if (contracts > 0) {
    doc.edges[0]!.contractCount = contracts;
  }

  return { id, file: `schemas/s${index}.json`, name, text: JSON.stringify(doc) };
}

function contractsPath(index: number): string {
  return `/projects/shop/schemas/s${index}.contracts.json`;
}

function contractsOf(index: number): string {
  return JSON.stringify({
    formatVersion: 1,
    schemaId: `sch_${index}`,
    edges: {
      [EDGE]: [
        {
          id: 'c1',
          form: 'http',
          title: 'Issue token',
          method: 'POST',
          path: '/oauth/token',
          description: 'Gives a token.',
          responsibility: { from: 'Keeps it' },
          body: [
            { id: 'f1', name: 'login', type: 'string', required: true, description: 'who' },
            { id: 'f2', name: 'hint', type: 'string', required: false },
          ],
          example: '<login/>',
          responses: [
            { id: 'r1', status: 200, example: '{}' },
            { id: 'r2', status: 401, description: 'Wrong password' },
          ],
        },
        { id: 'c2', form: 'grpc', title: 'Ping', service: 'Health', method: '', call: 'unary' },
      ],
    },
  });
}

/** Проект из трёх схем, открыта первая; `withContracts` - у каких схем есть контракты. */
async function open(page: Page, withContracts: number[] = []): Promise<void> {
  const schemas = [1, 2, 3].map((index) => schema(index, withContracts.includes(index) ? 2 : 0));

  await seedProjects(page, [{ folder: 'shop', id: 'prj_shop', name: 'Shop', schemas }]);
  await openSeeded(page, 'Shop', 'Sheet 1');

  for (const index of withContracts) {
    await put(page, contractsPath(index), contractsOf(index));
  }
}

function put(page: Page, path: string, text: string): Promise<void> {
  return page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    path,
    text,
  ] as const);
}

/** Меняет язык интерфейса так, как это делают «Настройки». */
async function speak(page: Page, language: Language): Promise<void> {
  await page.evaluate(async (next) => {
    const i18n = (await import(/* @vite-ignore */ '/src/i18n/index.ts' as string)) as {
      setLanguage(language: string): Promise<unknown>;
    };

    await i18n.setLanguage(next);
  }, language);
  await expectLanguage(page, language);
}

type Held = Window & { __held?: { asked: number; release: () => void } };

/** Чтение файла `path` из хранилища стоит до `release()`. */
async function holdRead(page: Page, path: string) {
  await page.evaluate(async (held) => {
    const url = '/src/storage/adapters/memory/memory-storage.ts';
    const { MemoryStorage } = (await import(/* @vite-ignore */ url as string)) as {
      MemoryStorage: { prototype: { readText(path: string): Promise<string> } };
    };
    const read = MemoryStorage.prototype.readText;
    let release!: () => void;
    const opened = new Promise<void>((done) => {
      release = done;
    });
    const state = { asked: 0, release };

    (window as Held).__held = state;
    MemoryStorage.prototype.readText = async function (asked) {
      if (asked === held) {
        state.asked += 1;
        await opened;
      }

      return read.call(this, asked);
    };
  }, path);

  return {
    asked: () =>
      expect.poll(() => page.evaluate(() => (window as Held).__held!.asked)).toBeGreaterThan(0),
    release: () => page.evaluate(() => (window as Held).__held!.release()),
  };
}

function asText(file: Buffer): string {
  return file.toString('utf8');
}

/** Открывает окно на языке `language`, выбирает область и формат. */
async function prepare(
  page: Page,
  scope: Scope,
  format: Format,
  language: Language,
): Promise<void> {
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  const label = mainText(language, `export.scope.${scope}`);

  await byTestId(page, 'export-scope').getByText(label, { exact: true }).click();
  await byTestId(page, `export-format-${format}`).click();
}

function press(page: Page): Promise<void> {
  return byTestId(page, 'export-run').click();
}

function outcome(page: Page): Promise<void> {
  return expect(byTestId(page, 'export-result').or(byTestId(page, 'export-error'))).toBeVisible({
    timeout: 30_000,
  });
}

/** Файлы хранилища с окончанием `suffix`: путь и base64. Массив чисел (`writtenFiles`) для трёх SVG идёт секунды. */
function stored(page: Page, suffix: string): Promise<[string, string][]> {
  return page.evaluate((end) => {
    const snapshot = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return snapshot.nodes
      .filter((node) => node.path.endsWith(end) && node.data !== undefined)
      .map((node): [string, string] => [node.path, node.data!]);
  }, suffix);
}

/** Ждёт конца удачной выгрузки, закрывает окно и возвращает записанные файлы: имя -> содержимое. */
async function exported(page: Page, format: Format) {
  await outcome(page);
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
  const files = await stored(page, format === 'markdown' ? '.md' : `.${format}`);

  return new Map(
    files.map(([path, data]) => [path.split('/').pop()!, Buffer.from(data, 'base64')]),
  );
}

/** Контроль: та же выгрузка, начатая на украинском, вся украинская, и поиск чужих строк их видит. */
async function ukrainianControl(page: Page, scope: Scope, name: string): Promise<void> {
  await prepare(page, scope, 'markdown', 'uk');
  await press(page);
  const text = asText((await exported(page, 'markdown')).get(name)!);

  expect(missing(text, 'uk', true)).toEqual([]);
  expect(foreignIn(text).length).toBeGreaterThan(CONTRACTS.length);
}

test('X20 (S-1): язык сменился, пока ждали файл подписей контрактов, - весь файл английский', async ({
  page,
}) => {
  let release!: () => void;
  const opened = new Promise<void>((done) => {
    release = done;
  });
  let asked = 0;

  await page.route(/features\/export\/contracts-labels/, async (route) => {
    asked += 1;
    await opened;
    await route.continue();
  });
  await open(page, [1]);
  await prepare(page, 'currentDiagram', 'markdown', 'en');
  await press(page);
  await expect.poll(() => asked).toBeGreaterThan(0);
  await speak(page, 'uk');
  release();
  const text = asText((await exported(page, 'markdown')).get('s1.md')!);

  expect(foreignIn(text)).toEqual([]);
  expect(missing(text, 'en', true)).toEqual([]);
  await ukrainianControl(page, 'currentDiagram', 's1.md');
});

test('X21 (S-2): язык сменился посреди выгрузки проекта в Markdown - все файлы и index.md английские', async ({
  page,
}) => {
  await open(page, [3]);
  const second = await holdRead(page, '/projects/shop/schemas/s2.json');

  await prepare(page, 'wholeProject', 'markdown', 'en');
  await press(page);
  await second.asked();
  await speak(page, 'uk');
  await second.release();
  const files = await exported(page, 'markdown');

  expect([...files.keys()].sort()).toEqual(['index.md', 's1.md', 's2.md', 's3.md']);

  for (const [name, file] of files) {
    expect(foreignIn(asText(file)), name).toEqual([]);
  }

  for (const index of [1, 2, 3]) {
    expect(missing(asText(files.get(`s${index}.md`)!), 'en', index === 3), `s${index}.md`).toEqual(
      [],
    );
  }

  expect(asText(files.get('index.md')!)).toContain(mainText('en', 'export.markdown.schemas'));
  await ukrainianControl(page, 'wholeProject', 's3.md');
});

/** Меняет язык в миг, когда в странице появился лист выгрузки с номером из `plan`. */
function speakAtSheets(page: Page, plan: Record<number, Language>): Promise<void> {
  return page.evaluate(async (at) => {
    const i18n = (await import(/* @vite-ignore */ '/src/i18n/index.ts' as string)) as {
      setLanguage(language: string): Promise<unknown>;
    };
    let count = 0;
    let last: Element | null = null;

    new MutationObserver(() => {
      const sheet = document.querySelector('[data-testid=export-sheet]');

      if (sheet === null || sheet === last) {
        return;
      }

      last = sheet;
      count += 1;

      if (at[count] !== undefined) {
        void i18n.setLanguage(at[count]!);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, plan);
}

for (const [id, format, plan, last] of [
  ['X22 (S-3)', 'svg', { 2: 'uk' }, 'uk'],
  ['X22 (S-3)', 'png', { 2: 'uk' }, 'uk'],
  ['X23', 'svg', { 2: 'uk', 3: 'ru' }, 'ru'],
] as const) {
  test(`${id}: ${format}, смена языка на листах ${Object.keys(plan).join(' и ')} из трёх - файлы до байта прежние, экран на новом языке`, async ({
    page,
  }) => {
    await open(page);

    // файлы языков уже в странице: смена случается в тот же миг, что и появление листа
    for (const language of ['ru', 'uk', 'en'] as const) {
      await speak(page, language);
    }

    await prepare(page, 'wholeProject', format, 'en');
    await press(page);
    const before = await exported(page, format);

    expect(before.size).toBe(3);
    await speakAtSheets(page, plan);
    await prepare(page, 'wholeProject', format, 'en');
    await press(page);
    const after = await exported(page, format);

    await expectLanguage(page, last);

    if (format === 'svg') {
      for (const [name, file] of after) {
        expect(foreignIn(asText(file)), name).toEqual([]);
      }
    }

    const changed = [...after].filter(
      ([name, file]) => file.toString('base64') !== before.get(name)!.toString('base64'),
    );

    expect(changed.map(([name]) => name)).toEqual([]);
    expect(after.size).toBe(3);
    // лист на экране и его штамп - на языке интерфейса
    const stamp = await stampText(byTestId(page, 'title-block'));

    expect(stamp).toContain(mainText(last, 'editor.titleBlock.project'));
    // контроль: выгрузка, начатая на новом языке, другая
    await prepare(page, 'wholeProject', format, last);
    await press(page);
    const own = await exported(page, format);

    for (const [name, file] of own) {
      expect(file.toString('base64') === before.get(name)!.toString('base64'), name).toBe(false);
    }

    if (format === 'svg') {
      const text = asText(own.get('s2.svg')!);

      expect((await parseXml(page, text)).stamp).toContain(
        mainText(last, 'editor.titleBlock.modified'),
      );
      expect(foreignIn(text).length).toBeGreaterThan(5);
    }
  });
}

test('X24 (S-4): украинский файл контрактов не пришёл - английской выгрузке он не нужен', async ({
  page,
}) => {
  const uk = await gate(page, 'contracts', 'uk');

  uk.set('abort');
  await open(page, [1]);
  const read = await holdRead(page, contractsPath(1));

  await prepare(page, 'currentDiagram', 'markdown', 'en');
  await press(page);
  await read.asked();
  await speak(page, 'uk');
  await read.release();
  const text = asText((await exported(page, 'markdown')).get('s1.md')!);

  expect(foreignIn(text)).toEqual([]);
  expect(missing(text, 'en', true)).toEqual([]);
  // контроль: файл правда отказывает, украинская выгрузка без него не выходит
  await prepare(page, 'currentDiagram', 'markdown', 'uk');
  await press(page);
  await outcome(page);
  await expect(byTestId(page, 'export-error')).toContainText(
    mainText('uk', 'export.result.loadFailed'),
  );
  expect(uk.reads()).toBeGreaterThan(0);
});

test('X25 (S-5): контракты не прочитались после смены языка - отказ целиком украинский, файлов нет', async ({
  page,
}) => {
  await open(page, [2]);
  await put(page, contractsPath(2), '{"formatVersion": 1, "edges": [oops');
  const read = await holdRead(page, contractsPath(2));

  await prepare(page, 'wholeProject', 'markdown', 'en');
  await press(page);
  await read.asked();
  await speak(page, 'uk');
  await read.release();
  await outcome(page);
  const blocked = contractsText('uk', 'exportBlocked')
    .replace('{{schema}}', 'Sheet 2')
    .replace('{{path}}', contractsPath(2));

  await expect(byTestId(page, 'export-error')).toHaveText(
    `${mainText('uk', 'export.result.failure')} ${blocked}`,
  );
  expect(await stored(page, '.md')).toEqual([]);
});

test('X26: язык сменился при открытом окне до нажатия - выгрузка на новом языке', async ({
  page,
}) => {
  await open(page, [1]);
  await prepare(page, 'currentDiagram', 'markdown', 'en');
  await speak(page, 'uk');
  await settle(page);
  await press(page);
  const text = asText((await exported(page, 'markdown')).get('s1.md')!);

  expect(missing(text, 'uk', true)).toEqual([]);

  for (const key of MARKDOWN) {
    expect(text).not.toContain(`## ${mainText('en', key)}`);
  }

  expect(text).not.toContain(`## ${contractsText('en', 'export.section')}`);
});
