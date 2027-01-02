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
    'only on a production build: npx playwright test -c playwright.nfr-prod.config.ts',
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
    'the page is from the production build (no Vite dev server client)',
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

    expect(writes, `${fixture}: the contracts file is written`).toContain(placed.contractsPath);
    expect(writes, `${fixture}: the schema file is not written`).not.toContain(placed.schemaPath);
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

test('a contract edit on PERF500-C (prod): longest task in the write window, p95 over 20 runs ≤ 50 ms', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
  expect(p95(runs.longest), 'p95 of the longest task, ms').toBeLessThanOrEqual(
    LIMIT.longest * runs.stretch,
  );
});

test('a contract edit on PERF500-C (prod): busy time of the write window, median over 20 runs ≤ 300 ms', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.busy.length).toBeGreaterThanOrEqual(20);
  expect(median(runs.busy), 'busy time of the write window, median, ms').toBeLessThanOrEqual(
    LIMIT.busy * runs.stretch,
  );
});

function emptyRuns(name: string, stretch: number): Runs & { name: string } {
  return { name, longest: [], busy: [], wall: [], stretch };
}

/** Every call about the contracts of a write: what is asked and read before it, the write, the mark after it. */
function journalOf(name: string, { isRead, isCopied }: { isRead: boolean; isCopied: boolean }) {
  const mark = `fileMark ${name}`;
  const before = [mark];

  if (isRead) {
    before.push(`readBytes ${name}`);
  }

  if (isCopied) {
    before.push('list schemas', `writeBytes ${name.replace(/json$/, '<time>.bak.json')}`);
  }

  // What was read is confirmed by the mark once more
  if (isRead) {
    before.push(mark);
  }

  return [...before, `writeText ${name}`, mark];
}

function contractsCallsOf(log: string[]): string[] {
  return log.filter((call) => /contracts|^list /.test(call));
}

/** The contracts file plus the contracts of an edge that the diagram lacks. */
function withLyingEdge(contracts: string): string {
  const doc = JSON.parse(contracts) as { edges: Record<string, object[]> };

  doc.edges.e_lying = [{ id: 'c_lying', form: 'http', method: 'GET', path: '/lying' }];

  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Past the application, its delay and its log. */
async function putFile(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(([place, body]) => window.__SSD_TEST__!.putFile(place!, body!), [
    path,
    text,
  ] as const);
}

/** A new session of the schema over the file `text`, its first contract open for editing. */
async function startSession(
  page: Page,
  { contractsPath, text }: { contractsPath: string; text: string },
): Promise<void> {
  await putFile(page, contractsPath, text);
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
test('EDGE200 writes one and two with contracts of an edge not in the schema (prod): task p95 ≤ 50 ms, busy ≤ 300 ms', async ({
  page,
}) => {
  const placed = await putPair(page, 'EDGE200');
  const text = withLyingEdge(placed.pair.contracts!);
  const cdp = await openCdp(page);
  const { stretch } = await calibrateClean(page, cdp, { label: 'SSD-893' });
  const series = ['first', 'second'].map((order) => emptyRuns(order, stretch));
  const name = placed.contractsPath.split('/').pop()!;
  // The first write of a session keeps a copy, the second knows the file by its mark
  const journals = [true, false].map((isFirst) =>
    journalOf(name, { isRead: isFirst, isCopied: isFirst }),
  );

  for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
    await startSession(page, { contractsPath: placed.contractsPath, text });

    for (const [seriesIndex, out] of series.entries()) {
      const { sample, log } = await measureWrite(page, {
        cdp,
        text: `SSD-893 run ${index} ${seriesIndex}`,
      });

      expect(contractsCallsOf(log)).toEqual(journals[seriesIndex]);

      if (index >= WARMUP) {
        keepSample(out, sample);
      }
    }
  }

  for (const out of series) {
    printSummary(`EDGE200, an edge the diagram lacks, ${out.name} write`, out);
    expect(out.longest).toHaveLength(RUNS_IN_SERIES);
    expect
      .soft(p95(out.longest), `${out.name}: p95, ms`)
      .toBeLessThanOrEqual(LIMIT.longest * stretch);
    expect
      .soft(median(out.busy), `${out.name}: busy, median, ms`)
      .toBeLessThanOrEqual(LIMIT.busy * stretch);
  }
});

/** What another program lays in the place of the file between two writes; `own` is what the window wrote last. */
interface Outside {
  id: string;
  title: string;
  /** Null: nobody writes. */
  lay: ((own: string) => string) | null;
  isCopied: boolean;
  /** What the bar says of the copy. */
  told?: string;
  hasOrphan?: boolean;
  limit?: { longest: number; busy?: number };
}

const OUTSIDE: Outside[] = [
  {
    id: 'orphan',
    title:
      'nobody else wrote, the file had contracts of an edge the diagram lacks: second and later writes',
    lay: null,
    isCopied: false,
    hasOrphan: true,
    limit: LIMIT,
  },
  {
    id: 'mark',
    title: 'another mark of the same bytes',
    lay: (own) => own,
    isCopied: false,
    limit: { longest: LIMIT.longest },
  },
  {
    id: 'spaces',
    title: 'other spaces, numbers without a threshold',
    lay: (own) => JSON.stringify(JSON.parse(own)),
    isCopied: false,
  },
  {
    id: 'changed',
    title: 'a change of another program, numbers without a threshold',
    lay: (own) => own.replace('NFR-973', 'theirs'),
    isCopied: true,
  },
  {
    id: 'twice',
    title: 'a key written twice in the last contract, numbers without a threshold',
    lay: withLastIdTwice,
    isCopied: true,
    told: 'The contracts file had the same entry more than once',
  },
];

/** The application reads the very content it knows, and the file holds one more value. */
function withLastIdTwice(own: string): string {
  const at = own.lastIndexOf('"id": "c_');

  if (at < 0) {
    throw new Error('no contract in the file');
  }

  return `${own.slice(0, at)}"id": "lost", ${own.slice(at)}`;
}

/** The field "Behavior" is stored as the description. */
function withBehavior(contracts: string, behavior: string): string {
  const doc = JSON.parse(contracts) as { edges: Record<string, { description?: string }[]> };
  const [first] = doc.edges.e_000 ?? [];

  if (first === undefined) {
    throw new Error('e_000 has no contracts');
  }

  first.description = behavior;

  return `${JSON.stringify(doc, null, 2)}\n`;
}

for (const { id, title, lay, isCopied, told, hasOrphan, limit } of OUTSIDE) {
  test(`a contract edit on PERF500-C (prod), ${title}`, async ({ page }) => {
    const { pair, contractsPath } = await putPair(page, 'PERF500-C');
    const contracts = pair.contracts ?? '';
    const text = hasOrphan ? withLyingEdge(contracts) : contracts;
    const cdp = await openCdp(page);
    const { stretch } = await calibrateClean(page, cdp, { label: 'SSD-973' });
    const out = emptyRuns(id, stretch);
    const name = contractsPath.split('/').pop() ?? '';
    const journal = journalOf(name, { isRead: lay !== null, isCopied });

    await startSession(page, { contractsPath, text });
    await measureWrite(page, { cdp, text: 'NFR-973 before' });
    let own = withBehavior(contracts, 'NFR-973 before');

    for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
      if (lay !== null) {
        await putFile(page, contractsPath, lay(own));
      }

      const { sample, log } = await measureWrite(page, { cdp, text: `NFR-973 ${id} ${index}` });

      own = withBehavior(contracts, `NFR-973 ${id} ${index}`);
      expect(contractsCallsOf(log)).toEqual(journal);

      if (index >= WARMUP) {
        keepSample(out, sample);
      }
    }

    if (told !== undefined) {
      await expect(page.getByRole('status').filter({ hasText: told })).toBeVisible();
    }

    printSummary(`PERF500-C ${id}`, out);
    expect(out.longest).toHaveLength(RUNS_IN_SERIES);

    if (limit !== undefined) {
      expect.soft(p95(out.longest), 'p95, ms').toBeLessThanOrEqual(limit.longest * stretch);
      expect
        .soft(median(out.busy), 'busy, median, ms')
        .toBeLessThanOrEqual((limit.busy ?? Infinity) * stretch);
    }
  });
}

/** What another program lays in the place of the sheet between two writes of the window. */
const OUTSIDE_SHEET: { title: string; lay: ((own: string) => string) | null; isCopied: boolean }[] =
  [
    { title: 'nobody else wrote', lay: null, isCopied: false },
    {
      title: 'the same sheet in other spaces',
      lay: (own) => JSON.stringify(JSON.parse(own)),
      isCopied: false,
    },
    {
      title: 'a change of another program',
      lay: (own) => own.replace('NFR-sheet', 'theirs'),
      isCopied: true,
    },
  ];

/** What the window has just written: the diagram has the name of its record, and the node n_000 this one. */
function withFirstName(schema: string, name: string): string {
  const doc = JSON.parse(schema) as { name: string; nodes: { id: string; name: string }[] };
  const first = doc.nodes.find(({ id }) => id === 'n_000');

  if (first === undefined) {
    throw new Error('no n_000 in the sheet');
  }

  first.name = name;
  doc.name = 'Diagram 1';

  return `${JSON.stringify(doc, null, 2)}\n`;
}

for (const { title, lay, isCopied } of OUTSIDE_SHEET) {
  test(`an edit of the sheet PERF500 (prod), ${title}: numbers without a threshold`, async ({
    page,
  }) => {
    const { pair, schemaPath } = await putPair(page, 'PERF500');
    const cdp = await openCdp(page);
    const { stretch } = await calibrateClean(page, cdp, { label: 'NFR-sheet' });
    const out = emptyRuns(title, stretch);

    await saved(page);
    await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');

    for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
      if (lay !== null && index > 0) {
        await putFile(page, schemaPath, lay(withFirstName(pair.schema, `NFR-sheet ${index - 1}`)));
      }

      await takeLog(page);
      await byTestId(page, 'inspector-name').fill(`NFR-sheet ${index}`);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
      const sample = await measure(page, cdp, () => saved(page));
      const log = await takeLog(page);
      const copies = log.filter(
        ({ op, path }) => op === 'writeBytes' && path.endsWith('.bak.json'),
      );

      expect(log.filter(({ op, path }) => op === 'writeText' && path === schemaPath)).toHaveLength(
        1,
      );
      expect(copies).toHaveLength(isCopied && index > 0 ? 1 : 0);

      if (index >= WARMUP) {
        keepSample(out, sample);
      }
    }

    printSummary(`PERF500 sheet, ${title}`, out);
    expect(out.longest).toHaveLength(RUNS_IN_SERIES);
  });
}

test('HEAVY1 measurement (500 contracts on one edge, prod): numbers without a threshold, only the contracts file is written', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'HEAVY1', 500);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
});

/** `act` is one press in the list of five rows, `rowsAfter` is what stands there after it */
const COUNT_OPS = [
  {
    id: 'add',
    title: 'addition',
    rowsAfter: 6,
    act: (page: Page) => page.getByRole('button', { name: 'Add contract' }).click(),
  },
  {
    id: 'delete',
    title: 'removal',
    rowsAfter: 4,
    act: (page: Page) =>
      rows(page).first().getByRole('button', { name: 'Delete contract' }).click(),
  },
  {
    id: 'duplicate',
    title: 'duplication',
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
  test(`contract ${op.title} on PERF500-C (prod): p95 of the longest task ≤ 50 ms, median busy ≤ 300 ms over 20 runs`, async ({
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
      expect(await writesOf(page), `${op.id}: a write before the window starts`).toEqual([]);
      const sample = await measure(page, cdp, () => saved(page));
      const writes = await writesOf(page);

      expect(writes, `${op.id}: the contracts file is written`).toContain(placed.contractsPath);
      expect(writes, `${op.id}: the schema file is written`).toContain(placed.schemaPath);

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
      .soft(p95(out.longest), `${op.id}: p95 of the longest task, ms`)
      .toBeLessThanOrEqual(LIMIT.longest * out.stretch);
    expect
      .soft(median(out.busy), `${op.id}: busy time of the write window, median, ms`)
      .toBeLessThanOrEqual(LIMIT.busy * out.stretch);
  });
}
