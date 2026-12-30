// No sheet in the contracts view, and a limit on DOM elements of the whole screen. See docs/code/testing.md,
// "tests/e2e/contracts: measurements".
import { expect, test, type Page } from '@playwright/test';
import { nodes, byTestId } from '@tests/e2e/editor/support';
import {
  buildFixture,
  HOT_EDGE,
  putPair,
  takeLog,
  type Placed,
} from '@tests/e2e/contracts/support/nfr';
import { hot } from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US' });

const LIMIT = 2500;
const LIST = 50;
const RESPONSES = 20;
const EXAMPLE_BYTES = 100_000;

/** The same number of lines, still JSON, at least 100 KB */
function widen(text: string) {
  return text.replace(/": "([^"]*)"/g, (_, value: string) => `": "${value.padEnd(100, 'x')}"`);
}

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

interface Doc {
  edges: Record<string, Record<string, unknown>[]>;
}

interface Sheet {
  edges: { id: string; contractCount?: number }[];
}

/** EDGE200 cut to 50 contracts on the hot edge, its big contract given 20 responses */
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

test('no sheet elements in the contracts view (PERF500-C), the sheet returns after "Back to schema"', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const placed = await putPair(page, 'PERF500-C');
  // Control of the query: on the schema view it finds the sheet
  const before = await sheetCount(page);

  expect(before).toBeGreaterThan(1000);
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
  const inView = await sheetCount(page);

  console.log(`NFR-02 sheet elements: schema=${before} contracts=${inView}`);
  expect(inView, 'sheet elements in the contracts view').toBe(0);
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
  expect(await sheetCount(page)).toBeGreaterThan(1000);
});

test('≤ 2500 DOM elements on a list of 50 contracts (variant B)', async ({ page }) => {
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
  expect(all, 'DOM elements of the screen with a list of 50').toBeLessThanOrEqual(LIMIT);
});

test('≤ 2500 DOM elements on a contract detail with 50 fields (and 20 responses)', async ({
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
  // The detail really shows the big contract
  await expect(detail.getByText('Outcome 19 of the big contract')).toBeVisible();
  // Without the header row of the table
  const fields = await detail
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
    .count();
  const all = await domCount(page);

  console.log(`NFR-02 detail50 dom=${all} rows=${fields} limit=${LIMIT}`);
  expect(fields).toBeGreaterThanOrEqual(50);
  expect(await sheetCount(page)).toBe(0);
  expect(all, 'DOM elements of the screen with a 50-field detail').toBeLessThanOrEqual(LIMIT);
});

function contractsIn(document: Doc): number {
  let count = 0;

  for (const contracts of Object.values(document.edges)) {
    count += contracts.length;
  }

  return count;
}

test('the measurement fixtures hold the volumes set by the requirements', () => {
  // The volumes: contracts per edge and per schema, fields in a block, responses in a contract, lines and bytes of an
  // example
  const performanceContracts = JSON.parse(buildFixture('PERF500-C').contracts!) as Doc;
  const perSchema = contractsIn(performanceContracts);
  const edge = buildFixture('EDGE200');
  const e200 = JSON.parse(edge.contracts!) as Doc;
  const big = e200.edges[HOT_EDGE]![0]! as { body: unknown[] };
  const { contracts } = list50(edge.schema, edge.contracts!);
  const responses = (contracts.edges[HOT_EDGE]![0]! as { responses: unknown[] }).responses.length;
  const example = exampleOf(contracts.edges[HOT_EDGE]![0])!;

  JSON.parse(example); // The widened example is still JSON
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
