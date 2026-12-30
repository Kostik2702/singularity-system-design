// Time of the autosave of a contract edit on the production build. See docs/code/testing.md, "tests/e2e/contracts:
// measurements".
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { box, editor, rows, saveStatus, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  WARMUP,
  calibrateClean,
  median,
  measure,
  openCdp,
  putPair,
  takeLog,
  type FixtureName,
  type Sample,
} from '@tests/e2e/contracts/support/nfr';
import { p95 } from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

/** The owner's operator asks for 20 runs or more */
const RUNS_IN_SERIES = 20;
const LIMIT = { longest: 50, busy: 300 } as const;

test.beforeEach(() => {
  // The main config sees this file too, but on the dev server a time is no verdict
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'NFR-21б — только на production-сборке: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(900_000);
});

interface Runs {
  longest: number[];
  busy: number[];
  wall: number[];
  stretch: number;
}

function printSummary(name: string, out: Runs): void {
  console.log(
    `NFR-21b ${name} summary longest=${JSON.stringify(out.longest.map(Math.round))} p95=${Math.round(p95(out.longest))} max=${Math.round(Math.max(...out.longest))} busy=${JSON.stringify(out.busy.map(Math.round))} median=${Math.round(median(out.busy))} max=${Math.round(Math.max(...out.busy))} stretch=${out.stretch.toFixed(2)}`,
  );
}

function keepSample(out: Runs, sample: Sample): void {
  out.longest.push(sample.longest);
  out.busy.push(sample.busy);
  out.wall.push(sample.ms);
}

async function openList(page: Page, fixture: FixtureName, count: number) {
  const placed = await putPair(page, fixture);

  expect(
    await page.evaluate(() => document.querySelector('script[src*="/@vite/client"]') === null),
    'страница из production-сборки (нет клиента dev-сервера Vite)',
  ).toBe(true);
  await saved(page);
  await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
  await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(count);

  return placed;
}

async function writeRuns(page: Page, fixture: FixtureName, count: number): Promise<Runs> {
  const placed = await openList(page, fixture, count);

  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const cdp = await openCdp(page);
  const machine = await calibrateClean(page, cdp, { label: 'NFR-21b' });
  const out: Runs = { longest: [], busy: [], wall: [], stretch: machine.stretch };

  for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
    await takeLog(page);
    await box(editor(page), 'Behavior').fill(`NFR-21b ${fixture} run ${index}`);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
    const sample = await measure(page, cdp, () => saved(page));
    const writes = (await takeLog(page))
      .filter((entry) => entry.op === 'writeText')
      .map((entry) => entry.path);

    expect(writes, `NFR-21б ${fixture}: записан файл контрактов`).toContain(placed.contractsPath);
    expect(writes, `NFR-21б ${fixture}: файл схемы не пишется`).not.toContain(placed.schemaPath);
    console.log(
      `NFR-21b ${fixture} k=${index}${index < WARMUP ? ' warm' : ''} longest=${Math.round(sample.longest)} busy=${Math.round(sample.busy)} wall=${sample.ms} longs=${JSON.stringify(sample.longs.map(Math.round))} writes=${JSON.stringify(writes)}`,
    );

    if (index < WARMUP) {
      continue;
    }

    keepSample(out, sample);
  }

  printSummary(fixture, out);

  return out;
}

test('NFR-21б правка контракта на PERF500-C (prod): самая длинная задача за окно записи, p95 по 20 прогонам ≤ 50 мс', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
  expect(p95(runs.longest), 'NFR-21б p95 самой длинной задачи, мс').toBeLessThanOrEqual(
    LIMIT.longest * runs.stretch,
  );
});

test('NFR-21б правка контракта на PERF500-C (prod): busy окна записи, медиана по 20 прогонам ≤ 300 мс', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.busy.length).toBeGreaterThanOrEqual(20);
  expect(median(runs.busy), 'NFR-21б busy окна записи, медиана, мс').toBeLessThanOrEqual(
    LIMIT.busy * runs.stretch,
  );
});

function emptyRuns(name: string, stretch: number): Runs & { name: string } {
  return { name, longest: [], busy: [], wall: [], stretch };
}

/** The calls before the write itself: the first write of a session keeps a copy, the second makes none. */
function callsBeforeWrite(name: string): string[][] {
  const backup = name.replace(/json$/, '<time>.bak.json');

  return [[`readBytes ${name}`, 'list schemas', `writeBytes ${backup}`], [`readBytes ${name}`]];
}

/** The contracts file plus the contracts of an edge that the diagram lacks. */
function withLyingEdge(contracts: string): string {
  const doc = JSON.parse(contracts) as { edges: Record<string, object[]> };

  doc.edges.e_lying = [{ id: 'c_lying', form: 'http', method: 'GET', path: '/lying' }];

  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** A new session of the schema over the file `text`, its first contract open for editing. */
async function startSession(
  page: Page,
  { contractsPath, text }: { contractsPath: string; text: string },
): Promise<void> {
  await page.evaluate(([path, body]) => window.__SSD_TEST__!.putFile(path!, body!), [
    contractsPath,
    text,
  ] as const);
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await saved(page);
  await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
  await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
  await byTestId(page, 'contracts-entry').click();
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
}

async function measureWrite(page: Page, { cdp, text }: { cdp: CDPSession; text: string }) {
  await takeLog(page);
  await box(editor(page), 'Behavior').fill(text);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  const sample = await measure(page, cdp, () => saved(page));
  const log = (await takeLog(page)).map(
    (entry) =>
      `${entry.op} ${entry.path
        .split('/')
        .pop()!
        .replace(/\d{8}T\d{6}Z(-\d+)?/, '<time>')}`,
  );

  return { sample, log };
}

// Every run is a new session of the schema: its first write makes the copy, the second sees it and makes none
test('SSD-893 S-12: первая и вторая запись EDGE200 с контрактами связи, которой нет в схеме (prod): p95 самой длинной задачи ≤ 50 мс, медиана busy ≤ 300 мс', async ({
  page,
}) => {
  const placed = await putPair(page, 'EDGE200');
  const text = withLyingEdge(placed.pair.contracts!);
  const cdp = await openCdp(page);
  const { stretch } = await calibrateClean(page, cdp, { label: 'SSD-893' });
  const series = ['first', 'second'].map((order) => emptyRuns(order, stretch));
  const name = placed.contractsPath.split('/').pop()!;
  const added = callsBeforeWrite(name);

  for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
    await startSession(page, { contractsPath: placed.contractsPath, text });

    for (const [seriesIndex, out] of series.entries()) {
      const { sample, log } = await measureWrite(page, {
        cdp,
        text: `SSD-893 run ${index} ${seriesIndex}`,
      });

      expect(log.filter((call) => /contracts|^list /.test(call))).toEqual([
        ...added[seriesIndex]!,
        `writeText ${name}`,
      ]);

      if (index >= WARMUP) {
        keepSample(out, sample);
      }
    }
  }

  for (const out of series) {
    printSummary(`EDGE200, an edge the diagram lacks, ${out.name} write`, out);
    expect(out.longest).toHaveLength(RUNS_IN_SERIES);
    expect
      .soft(p95(out.longest), `${out.name}: p95, мс`)
      .toBeLessThanOrEqual(LIMIT.longest * stretch);
    expect
      .soft(median(out.busy), `${out.name}: busy, медиана, мс`)
      .toBeLessThanOrEqual(LIMIT.busy * stretch);
  }
});

test('NFR-21б замер HEAVY1 (500 контрактов на одной связи, prod): числа без порога, пишется только C', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'HEAVY1', 500);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
});

/** `act` is one press in the list of five rows, `rowsAfter` is what stands there after it */
const COUNT_OPS = [
  {
    id: 'add',
    title: 'добавление',
    rowsAfter: 6,
    act: (page: Page) => page.getByRole('button', { name: 'Add contract' }).click(),
  },
  {
    id: 'delete',
    title: 'удаление',
    rowsAfter: 4,
    act: (page: Page) =>
      rows(page).first().getByRole('button', { name: 'Delete contract' }).click(),
  },
  {
    id: 'duplicate',
    title: 'дублирование',
    rowsAfter: 6,
    act: (page: Page) =>
      rows(page).first().getByRole('button', { name: 'Duplicate', exact: true }).click(),
  },
] as const;

async function writesOf(page: Page): Promise<string[]> {
  return (await takeLog(page))
    .filter((entry) => entry.op === 'writeText')
    .map((entry) => entry.path);
}

for (const op of COUNT_OPS) {
  test(`NFR-21б ${op.title} контракта на PERF500-C (prod): p95 самой длинной задачи ≤ 50 мс и медиана busy ≤ 300 мс по 20 прогонам`, async ({
    page,
  }) => {
    const placed = await openList(page, 'PERF500-C', 5);
    const cdp = await openCdp(page);
    const machine = await calibrateClean(page, cdp, { label: 'NFR-21b' });
    const out: Runs = { longest: [], busy: [], wall: [], stretch: machine.stretch };
    const view = byTestId(page, 'contracts-view');

    for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
      await takeLog(page);
      await op.act(page);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
      // The write is still ahead, so all of it falls inside the window
      expect(await writesOf(page), `NFR-21б ${op.id}: запись до начала окна`).toEqual([]);
      const sample = await measure(page, cdp, () => saved(page));
      const writes = await writesOf(page);

      expect(writes, `NFR-21б ${op.id}: записан файл контрактов`).toContain(placed.contractsPath);
      expect(writes, `NFR-21б ${op.id}: записан файл схемы`).toContain(placed.schemaPath);

      // A new contract opens in detail: the rows are seen after the return
      if (op.id !== 'delete') {
        await page.getByRole('button', { name: 'Back to list' }).click();
      }

      await expect(rows(page)).toHaveCount(op.rowsAfter);
      console.log(
        `NFR-21b ${op.id} k=${index}${index < WARMUP ? ' warm' : ''} longest=${Math.round(sample.longest)} busy=${Math.round(sample.busy)} wall=${sample.ms} longs=${JSON.stringify(sample.longs.map(Math.round))} writes=${JSON.stringify(writes)}`,
      );
      // The undo stays outside the window: the next run starts with five rows and nothing unwritten
      await byTestId(page, 'btn-undo').click();
      await expect(rows(page)).toHaveCount(5);
      await expect(view).toHaveAttribute('data-level', 'list');
      await saved(page);

      if (index < WARMUP) {
        continue;
      }

      keepSample(out, sample);
    }

    printSummary(op.id, out);
    expect(out.longest.length).toBeGreaterThanOrEqual(20);
    expect
      .soft(p95(out.longest), `NFR-21б ${op.id}: p95 самой длинной задачи, мс`)
      .toBeLessThanOrEqual(LIMIT.longest * out.stretch);
    expect
      .soft(median(out.busy), `NFR-21б ${op.id}: busy окна записи, медиана, мс`)
      .toBeLessThanOrEqual(LIMIT.busy * out.stretch);
  });
}
