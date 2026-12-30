// Time of the transitions of the contracts view. The storage log confirms in each sample whether the file was read. See
// docs/code/testing.md, "tests/e2e/contracts: measurements".
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { box, editor, rows, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  calibrateClean,
  openCdp,
  putPair,
  runSeries,
  takeLog,
  verdict,
  type Machine,
  type Placed,
} from '@tests/e2e/contracts/support/nfr';
import {
  backToSchema,
  selectEdge,
  timeTo,
  type Target,
} from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

/** The HTTP edge n_000 → n_001 with 50 contracts in PERF500-C50 */
const EDGE = { node: 'n_000', edge: 'e_000', rows: 50 };
/** Two Async edges through the queue n_046 */
const CHAIN = { queue: 'n_046', first: 'e_045', second: 'e_501', rows: 5 };

/** Milliseconds at four times CPU slowdown */
const LIMIT = {
  read: 400,
  noRead: 200,
  detail: 100,
  back: 100,
  chain: 200,
  chainRead: 400,
} as const;

/** The second edge is added by a click with Shift held */
async function selectChain(page: Page): Promise<void> {
  await selectEdge(page, CHAIN.queue, CHAIN.first);
  await page.keyboard.down('Shift');
  await page
    .locator(`[data-testid=canvas-edge][data-edge-id="${CHAIN.second}"]`)
    .dispatchEvent('click');
  await page.keyboard.up('Shift');
  await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveCount(2);
}

async function viewReady(page: Page, count: number): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(count);
}

function contractsReads(placed: Placed, log: { op: string; path: string }[]): number {
  return log.filter((entry) => entry.op === 'readText' && entry.path === placed.contractsPath)
    .length;
}

/** An edit holds the document, which "without a read" needs */
async function holdDocument(page: Page): Promise<void> {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await byTestId(page, 'contracts-entry').click();
  await viewReady(page, EDGE.rows);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('NFR-04 held');
  await saved(page);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(EDGE.rows);
  await backToSchema(page);
}

let PLACED: Placed;
let CDP: CDPSession;
let MACHINE: Machine;

test.beforeEach(async ({ page }) => {
  // An absolute limit holds only on the production build
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'the absolute threshold needs a production build: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(600_000);
  PLACED = await putPair(page, 'PERF500-C50');
  await saved(page);
  CDP = await openCdp(page);
  MACHINE = await calibrateClean(page, CDP, { label: 'NFR-04' });
});

interface Series {
  seriesNumber: number;
  warm: number[];
  values: number[];
}

function print(name: string, { seriesNumber, warm, values }: Series): number[] {
  console.log(
    `NFR-04 ${name} series=${seriesNumber} warm=${JSON.stringify(warm)} values=${JSON.stringify(values)}`,
  );

  return values;
}

const VIEW: Target = {
  all: [
    ['[data-testid=contracts-view]', null],
    ['[data-testid=contract-row]', EDGE.rows],
  ],
  none: ['[data-testid=contracts-placeholder]'],
};
const DETAIL: Target = { all: [['[data-testid=contract-detail]', null]] };
const LIST: Target = {
  all: [['[data-testid=contract-row]', EDGE.rows]],
  none: ['[data-testid=contract-detail]'],
};
const CHAIN_VIEW: Target = {
  all: [
    ['[data-testid=contracts-view]', null],
    ['[data-testid=contracts-sides]', null],
    // The header with the sides appears before the file is read, so only the rows mark the end of the transition
    ['[data-testid=contract-row]', CHAIN.rows],
  ],
  none: ['[data-testid=contracts-placeholder]', '[data-testid=contracts-empty]'],
};

function clickEntry(page: Page) {
  return byTestId(page, 'contracts-entry').click();
}

async function chainReady(page: Page): Promise<void> {
  await expect(byTestId(page, 'contracts-sides')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page), 'rows in the chain').toHaveCount(CHAIN.rows);
  await expect(byTestId(page, 'contracts-empty')).toHaveCount(0);
}

/**
 * `timeTo` waits for the goal without a limit: with another list the sample would fail after 10 minutes and give no
 * reason
 */
async function checkChainRows(page: Page): Promise<void> {
  await selectChain(page);
  await clickEntry(page);
  await chainReady(page);
  await backToSchema(page);
}

test('entry that reads the contracts file (first in a schema session or after release) ≤ 400 ms on PERF500-C50', async ({
  page,
}) => {
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectEdge(page, EDGE.node, EDGE.edge);
      await takeLog(page);
      const timing = await timeTo(page, { cdp: CDP, target: VIEW }, () => clickEntry(page));

      await viewReady(page, EDGE.rows);
      expect(
        contractsReads(PLACED, await takeLog(page)),
        'the entry reads the contracts file',
      ).toBeGreaterThan(0);
      // Without edits the return lets the file go: the next entry reads it again
      await backToSchema(page);

      return timing.ms;
    });

    return print('read', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'read',
    label: 'NFR-04',
    limit: LIMIT.read,
    what: 'entry with reading, median, ms',
    series,
  });
});

test('entry without reading the file (document held by an edit) ≤ 200 ms on PERF500-C50', async ({
  page,
}) => {
  await holdDocument(page);
  const longest: number[] = [];
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectEdge(page, EDGE.node, EDGE.edge);
      await takeLog(page);
      const timing = await timeTo(page, { cdp: CDP, target: VIEW }, () => clickEntry(page));

      await viewReady(page, EDGE.rows);
      expect(
        contractsReads(PLACED, await takeLog(page)),
        'entry without reading the contracts file',
      ).toBe(0);
      longest.push(Math.round(timing.longest));
      await backToSchema(page);

      return timing.ms;
    });

    console.log(`NFR-04 no-read longest=${JSON.stringify(longest.splice(0))}`);

    return print('no-read', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'no-read',
    label: 'NFR-04',
    limit: LIMIT.noRead,
    what: 'entry without reading, median, ms',
    series,
  });
});

test('contract detail ≤ 100 ms on PERF500-C50', async ({ page }) => {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await clickEntry(page);
  await viewReady(page, EDGE.rows);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async (index) => {
      const timing = await timeTo(page, { cdp: CDP, target: DETAIL }, () =>
        rows(page)
          .nth(index % EDGE.rows)
          .locator('[data-row-key]')
          .click(),
      );

      await expect(byTestId(page, 'contract-detail')).toBeVisible();
      await page.getByRole('button', { name: 'Back to list' }).click();
      await expect(rows(page)).toHaveCount(EDGE.rows);

      return timing.ms;
    });

    return print('detail', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'detail',
    label: 'NFR-04',
    limit: LIMIT.detail,
    what: 'detail, median, ms',
    series,
  });
});

test('detail → list ≤ 100 ms on PERF500-C50', async ({ page }) => {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await clickEntry(page);
  await viewReady(page, EDGE.rows);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async (index) => {
      await rows(page)
        .nth(index % EDGE.rows)
        .locator('[data-row-key]')
        .click();
      await expect(byTestId(page, 'contract-detail')).toBeVisible();
      const timing = await timeTo(page, { cdp: CDP, target: LIST }, () =>
        page.getByRole('button', { name: 'Back to list' }).click(),
      );

      await expect(rows(page)).toHaveCount(EDGE.rows);

      return timing.ms;
    });

    return print('back-to-list', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'back-to-list',
    label: 'NFR-04',
    limit: LIMIT.back,
    what: 'detail → list, median, ms',
    series,
  });
});

test('entering a chain through a queue ≤ 200 ms on PERF500-C50 (document held)', async ({
  page,
}) => {
  await holdDocument(page);
  await checkChainRows(page);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectChain(page);
      await takeLog(page);
      const timing = await timeTo(page, { cdp: CDP, target: CHAIN_VIEW }, () => clickEntry(page));

      await chainReady(page);
      expect(
        contractsReads(PLACED, await takeLog(page)),
        'entering a chain without reading the contracts file',
      ).toBe(0);
      await backToSchema(page);

      return timing.ms;
    });

    return print('chain', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'chain',
    label: 'NFR-04',
    limit: LIMIT.chain,
    what: 'chain, median, ms',
    series,
  });
});

test('entering a chain through a queue with reading the contracts file ≤ 400 ms on PERF500-C50', async ({
  page,
}) => {
  await checkChainRows(page);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectChain(page);
      await takeLog(page);
      const timing = await timeTo(page, { cdp: CDP, target: CHAIN_VIEW }, () => clickEntry(page));

      await chainReady(page);
      expect(
        contractsReads(PLACED, await takeLog(page)),
        'entering a chain reads the contracts file',
      ).toBeGreaterThan(0);
      // Without edits the return lets the file go: the next entry reads it again
      await backToSchema(page);

      return timing.ms;
    });

    return print('chain-read', { seriesNumber, warm, values });
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'chain-read',
    label: 'NFR-04',
    limit: LIMIT.chainRead,
    what: 'chain with reading, median, ms',
    series,
  });
});
