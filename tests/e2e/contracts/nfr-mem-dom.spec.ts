// SSD-610 (CT-T7c): NFR-02 — в виде контрактов лист не отрисован; ≤ 2500 элементов DOM на списке из 50 контрактов
// (вариант B «Дорожки сторон» — единственный, ux.md §2.1) и на детали контракта с 50 полями (architecture.md §5.1;
// requirements.md S-20.1). Список из 50 и деталь — пара EDGE200 (SSD-608), у которой связь HOT_EDGE урезана до 50
// контрактов (индекс S тоже 50); большой контракт c_000_0 (50 полей тела, пример 1000 строк) получает 20 ответов —
// объём NFR-10 «20 ответов в контракте», которого нет в фикстурах SSD-608, а его пример (1000 строк, у генератора около
// 41 КБ) расширяется до ≥ 100 КБ теми же 1000 строками — объём NFR-10 «пример 1000 строк / 100 КБ» (решение лида по
// 20 ответам, лента SSD-610 2026-12-19; EDGE200 под объём NFR-10 доводит SSD-613). Счёт элементов — весь документ
// (`document.querySelectorAll('*')`), то есть экран целиком, а не только корень вида.
import { expect, test, type Page } from '@playwright/test';
import { nodes, byTestId } from '@tests/e2e/editor/support';
import { buildFixture, HOT_EDGE, putPair, takeLog, type Placed } from './support/nfr';

test.use({ locale: 'en-US' });

const LIMIT = 2500;
const LIST = 50;
const RESPONSES = 20;
const EXAMPLE_BYTES = 100_000;

/** Значения строк примера JSON дополнены до 100 знаков: строк столько же, JSON прежний, байт ≥ 100 КБ. */
function widen(text: string) {
  return text.replace(/": "([^"]*)"/g, (_, value: string) => `": "${value.padEnd(100, 'x')}"`);
}

/** Заменяет пример `from` везде в контракте (тело, запрос, сообщение — где форма его держит). */
function swapExample(input: unknown, from: string, to: string): unknown {
  if (input === from) {
    return to;
  }

  if (Array.isArray(input)) {
    return input.map((value) => swapExample(value, from, to));
  }

  if (input && typeof input === 'object') {
    return Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, swapExample(value, from, to)]),
    );
  }

  return input;
}

function exampleOf(input: unknown): string | undefined {
  if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input)) {
      if (key === 'example' && typeof value === 'string' && value.split('\n').length >= 1000) {
        return value;
      }

      const found = exampleOf(value);

      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

const SHEET = '.react-flow, .react-flow *, [data-testid=canvas], [data-testid=canvas-node]';

function domCount(page: Page) {
  return page.evaluate(() => document.querySelectorAll('*').length);
}

function sheetCount(page: Page) {
  return page.evaluate((selector) => document.querySelectorAll(selector).length, SHEET);
}

/** Выделяет связь HOT_EDGE: узел — событием click (узел у левого края лежит под панелью «Схемы проекта», React Flow
 * слушает click на узле; так же SSD-609), связь — строкой панели по data-edge-id. */
async function hot(page: Page, placed: Placed): Promise<void> {
  const from = JSON.parse(placed.pair.schema).edges.find(
    (edge: { id: string }) => edge.id === placed.pair.hot.edgeId,
  ).from.node as string;

  await page.locator(`[data-testid=canvas-node][data-node-id="${from}"]`).dispatchEvent('click');
  await page
    .locator(`[data-testid=inspector-edge-row][data-edge-id="${placed.pair.hot.edgeId}"]`)
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

type Doc = { edges: Record<string, Record<string, unknown>[]> };
type Sheet = { edges: { id: string; contractCount?: number }[] };

/** S и C EDGE200, у которой HOT_EDGE — 50 контрактов (индекс тоже 50), а у большого контракта 20 ответов. */
function list50(schema: string, contracts: string): { schema: Sheet; contracts: Doc } {
  const sheet = JSON.parse(schema) as Sheet;

  sheet.edges.find((edge) => edge.id === HOT_EDGE)!.contractCount = LIST;
  const doc = JSON.parse(contracts) as Doc;

  doc.edges[HOT_EDGE] = doc.edges[HOT_EDGE]!.slice(0, LIST);
  const raw = exampleOf(doc.edges[HOT_EDGE][0])!;

  doc.edges[HOT_EDGE][0] = swapExample(doc.edges[HOT_EDGE][0], raw, widen(raw)) as Record<
    string,
    unknown
  >;
  doc.edges[HOT_EDGE][0]!.responses = Array.from({ length: RESPONSES }, (_, i) => ({
    id: `r_big_${i}`,
    status: 200 + i,
    description: `Outcome ${i} of the big contract`,
  }));

  return { schema: sheet, contracts: doc };
}

/** Подкладывает `list50` поверх EDGE200 и открывает проект заново. */
async function placeList50(page: Page): Promise<Placed> {
  const placed = await putPair(page, 'EDGE200');
  const { schema, contracts } = list50(placed.pair.schema, placed.pair.contracts!);

  await page.evaluate(
    async ([schemaPath, schemaText, contractsPath, contractsText]) => {
      await window.__SSD_TEST__!.putFile(schemaPath!, schemaText!);
      await window.__SSD_TEST__!.putFile(contractsPath!, contractsText!);
    },
    [
      placed.schemaPath,
      JSON.stringify(schema),
      placed.contractsPath,
      JSON.stringify(contracts),
    ] as const,
  );
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
  await takeLog(page);

  return placed;
}

test('NFR-02 0 элементов листа в виде контрактов (PERF500-C), лист возвращается после «К схеме»', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const placed = await putPair(page, 'PERF500-C');
  // контроль запроса: на виде схемы тот же запрос находит лист
  const before = await sheetCount(page);

  expect(before).toBeGreaterThan(1000);
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
  const inView = await sheetCount(page);

  console.log(`NFR-02 sheet elements: schema=${before} contracts=${inView}`);
  expect(inView, 'элементы листа в виде контрактов').toBe(0);
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
  expect(await sheetCount(page)).toBeGreaterThan(1000);
});

test('NFR-02 ≤ 2500 элементов DOM на списке из 50 контрактов (вариант B)', async ({ page }) => {
  test.setTimeout(120_000);
  const placed = await placeList50(page);

  await hot(page, placed);
  await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName(`Contracts (${LIST})`);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(LIST, { timeout: 30_000 });
  const all = await domCount(page);
  const view = await page.evaluate(
    () => document.querySelectorAll('[data-testid=contracts-view] *').length,
  );
  const perRow = await page.evaluate(
    () => document.querySelector('[data-testid=contract-row]')!.querySelectorAll('*').length,
  );

  console.log(`NFR-02 list50 dom=${all} view=${view} row=${perRow} limit=${LIMIT}`);
  expect(await sheetCount(page)).toBe(0);
  expect(all, 'элементы DOM экрана со списком из 50').toBeLessThanOrEqual(LIMIT);
});

test('NFR-02 ≤ 2500 элементов DOM на детали контракта с 50 полями (и 20 ответами)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const placed = await placeList50(page);

  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(LIST, { timeout: 30_000 });
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  const detail = byTestId(page, 'contract-detail');

  await expect(detail).toBeVisible();
  // оракул объёма: деталь показывает 50 полей тела и 20 ответов большого контракта
  await expect(detail.getByText('Outcome 19 of the big contract')).toBeVisible();
  // строки с ячейками (без строки заголовка таблицы)
  const fields = await detail
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
    .count();
  const all = await domCount(page);

  console.log(`NFR-02 detail50 dom=${all} rows=${fields} limit=${LIMIT}`);
  expect(fields).toBeGreaterThanOrEqual(50);
  expect(await sheetCount(page)).toBe(0);
  expect(all, 'элементы DOM экрана с деталью из 50 полей').toBeLessThanOrEqual(LIMIT);
});

test('NFR-10 объёмы раздела 6 требований держат фикстуры замеров', () => {
  // requirements.md §6 NFR-10: 200 контрактов на связь, 3500 на схему, 50 полей в блоке, 20 ответов в контракте,
  // пример 1000 строк / 100 КБ
  const performanceContracts = JSON.parse(buildFixture('PERF500-C').contracts!) as Doc;
  const perSchema = Object.values(performanceContracts.edges).reduce(
    (count, xs) => count + xs.length,
    0,
  );
  const edge = buildFixture('EDGE200');
  const e200 = JSON.parse(edge.contracts!) as Doc;
  const big = e200.edges[HOT_EDGE]![0]! as { body: unknown[] };
  const { contracts } = list50(edge.schema, edge.contracts!);
  const responses = (contracts.edges[HOT_EDGE]![0]! as { responses: unknown[] }).responses.length;
  const example = exampleOf(contracts.edges[HOT_EDGE]![0])!;

  JSON.parse(example); // расширенный пример — по-прежнему JSON
  const lines = example.split('\n').length;
  const bytes = new TextEncoder().encode(example).length;
  const rawBytes = new TextEncoder().encode(exampleOf(big)!).length;

  console.log(
    `NFR-10 perSchema=${perSchema} perEdge=${e200.edges[HOT_EDGE]!.length} fields=${big.body.length} responses=${responses} exampleLines=${lines} exampleBytes=${bytes} edge200ExampleBytes=${rawBytes}`,
  );
  expect(perSchema).toBe(3500);
  expect(e200.edges[HOT_EDGE]).toHaveLength(200);
  expect(big.body.length).toBeGreaterThanOrEqual(50);
  expect(responses).toBeGreaterThanOrEqual(RESPONSES);
  expect(lines).toBeGreaterThanOrEqual(1000);
  expect(bytes).toBeGreaterThanOrEqual(EXAMPLE_BYTES);
});
