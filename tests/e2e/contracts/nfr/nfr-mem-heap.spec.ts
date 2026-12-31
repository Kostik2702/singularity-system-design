// Heap of the schema view and of the contracts view. See docs/code/testing.md, "tests/e2e/contracts: measurements".
import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { nodes, byTestId } from '@tests/e2e/editor/support';
import {
  buildFixture,
  domCounters,
  heapBytes,
  median,
  minHeap,
  openCdp,
  putPair,
  takeLog,
  waitQuiet,
  type FixtureName,
  type Placed,
  backToFullSheet,
} from '@tests/e2e/contracts/support/nfr';
import { hot } from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US' });

const MEGABYTE = 1024 * 1024;
const TOTAL_SAMPLES = 16;
/** Where the operator is not the minimum of 16 */
const PART_SAMPLES = 8;
const NFR22_LIMIT = 0.5 * MEGABYTE;
const CYCLES = 20;

function megabytes(bytes: number) {
  return (bytes / MEGABYTE).toFixed(2);
}

function preciseMegabytes(bytes: number) {
  return (bytes / MEGABYTE).toFixed(3);
}

function list(xs: number[]) {
  return `[${xs.map(megabytes).join(', ')}]`;
}

async function reopen(page: Page): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
}

async function enter(page: Page, placed: Placed, rows: number): Promise<void> {
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(rows, { timeout: 30_000 });
}

/**
 * Strings and buffers outside the V8 heap. Bytes of files in MemoryStorage count too, so "before" is taken with the
 * file put and not yet read. Chromium keeps equal strings once: a text already held adds nothing.
 */
async function textBytes(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');

  return (await cdp.send('Runtime.getHeapUsage')).backingStorageSize;
}

interface Opened {
  page: Page;
  cdp: CDPSession;
  placed: Placed;
  close: () => Promise<void>;
}

async function open(browser: Browser, fixture: FixtureName): Promise<Opened> {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const placed = await putPair(page, fixture);
  const cdp = await openCdp(page);

  return { page, cdp, placed, close: () => context.close() };
}

async function putContracts(opened: Opened, text: string): Promise<void> {
  await opened.page.evaluate(([path, content]) => window.__SSD_TEST__!.putFile(path!, content!), [
    opened.placed.contractsPath,
    text,
  ] as const);
}

/**
 * React DEV keeps owner stacks for 37 to 6084 elements by the speed of the machine (up to 4 MB), which the built app
 * has not; the counter is pinned at its limit. It acts on sheets shown after the call.
 */
async function openPinned(browser: Browser, fixture: FixtureName): Promise<Opened> {
  const opened = await open(browser, fixture);

  await opened.page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((otherUrl) => /\/deps\/react\.js(\?|$)/.test(otherUrl));

    if (url === undefined) {
      throw new Error('module react.js not found: not a dev build?');
    }

    const react = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
    const internals = ((react.default ?? react) as Record<string, Record<string, unknown>>)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

    if (typeof internals?.recentlyCreatedOwnerStacks !== 'number') {
      throw new Error('React has no recentlyCreatedOwnerStacks counter: check the version');
    }

    Object.defineProperty(internals, 'recentlyCreatedOwnerStacks', { get: () => 1e4, set() {} });
  });

  return opened;
}

/** With or without the bytes of the contracts file in storage; the minimum of the openings */
const bases = new Map<boolean, Promise<{ min: number; all: number[] }>>();

function perf500(browser: Browser, { isAligned }: { isAligned: boolean }) {
  if (!bases.has(isAligned)) {
    bases.set(
      isAligned,
      (async () => {
        const opened = await openPinned(browser, 'PERF500');

        if (isAligned) {
          const contracts = buildFixture('PERF500-C', opened.placed.schemaId).contracts!;

          await opened.page.evaluate(
            ([path, content]) => window.__SSD_TEST__!.putFile(path!, content!),
            [opened.placed.contractsPath, contracts] as const,
          );
        }

        const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, () => reopen(opened.page));
        const log = await takeLog(opened.page);

        // A base that loaded the contracts file would measure its loading; control: the openings read the schema file
        expect(log.filter((entry) => entry.path === opened.placed.contractsPath)).toEqual([]);
        expect(
          log.some((entry) => entry.op === 'readText' && entry.path === opened.placed.schemaPath),
        ).toBe(true);
        await opened.close();
        console.log(
          `NFR heap PERF500 aligned=${isAligned} min=${megabytes(heap.min)} all=${list(heap.all)}`,
        );

        return heap;
      })(),
    );
  }

  return bases.get(isAligned)!;
}

test('schema view heap before entry: PERF500-C − PERF500 ≤ 0.5 MB (minimum of ≥ 16)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const base = await perf500(browser, { isAligned: true });
  const plain = await perf500(browser, { isAligned: false });
  const opened = await openPinned(browser, 'PERF500-C');
  const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, () => reopen(opened.page));
  const log = await takeLog(opened.page);

  await opened.close();
  const difference = heap.min - base.min;

  console.log(
    `NFR-22а PERF500-C min=${megabytes(heap.min)} all=${list(heap.all)} diff=${megabytes(difference)} limit=${megabytes(NFR22_LIMIT)} unaligned-diff=${megabytes(heap.min - plain.min)}`,
  );
  expect(heap.all.length).toBeGreaterThanOrEqual(16);
  expect(difference, 'schema view heap PERF500-C − PERF500, bytes').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(log.filter((entry) => entry.path.endsWith('.contracts.json'))).toEqual([]);
});

/**
 * A view of a small file first pushes the big text out of the "last read file" slot; the full file is put with one more
 * line break, as a text never read. `control` is 1 MB held on purpose.
 */
async function textAfterView(opened: Opened): Promise<{ difference: number; control: number }> {
  const view = async () => {
    await enter(opened.page, opened.placed, 5);
    await backToFullSheet(opened.page);
    await waitQuiet(opened.cdp);
  };

  await putContracts(opened, buildFixture('PERF500-C1', opened.placed.schemaId).contracts!);
  await view();
  await putContracts(opened, `${opened.placed.pair.contracts!}\n`);
  await takeLog(opened.page);
  const before = await textBytes(opened.cdp);

  await view();
  const after = await textBytes(opened.cdp);
  // "after" followed a read of exactly this file, which was not changed meanwhile
  const ops = (await takeLog(opened.page)).filter(
    (entry) => entry.path === opened.placed.contractsPath,
  );

  expect(ops.map((entry) => entry.op)).toEqual(['fileMark', 'readText']);

  await opened.page.evaluate((size) => {
    (window as unknown as { __ctl: string }).__ctl = new TextDecoder().decode(
      new Uint8Array(size).fill(97),
    );
  }, MEGABYTE);

  return { difference: after - before, control: (await textBytes(opened.cdp)) - after };
}

// The base goes the same way as PERF500-C, so that the code of the view, which stays in the heap after the first entry,
// drops out of the difference.
test('after entry without edits and return: PERF500-C − PERF500 ≤ 0.5 MB (minimum of ≥ 16)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const afterView = async (fixture: FixtureName, rows: number) => {
    const opened = await openPinned(browser, fixture);
    const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, async () => {
      await reopen(opened.page);
      await enter(opened.page, opened.placed, rows);
      // Control: the view got to the list or to the empty state, not stayed on the placeholder
      await expect(byTestId(opened.page, 'contracts-empty')).toHaveCount(rows === 0 ? 1 : 0);
      await backToFullSheet(opened.page);
    });
    const log = await takeLog(opened.page);
    // After the series, so it does not touch the heap samples
    const text = rows === 0 ? null : await textAfterView(opened);

    await opened.close();
    const reads = log.filter(
      (entry) => entry.op === 'readText' && entry.path === opened.placed.contractsPath,
    );

    return { ...heap, reads: reads.length, text };
  };

  const base = await afterView('PERF500', 0);
  const view = await afterView('PERF500-C', 5);
  const difference = view.min - base.min;
  const text = view.text!;

  console.log(
    `NFR-22б after-view PERF500 min=${megabytes(base.min)} all=${list(base.all)} PERF500-C min=${megabytes(view.min)} all=${list(view.all)} diff=${megabytes(difference)} limit=${megabytes(NFR22_LIMIT)}`,
  );
  console.log(
    `NFR-22б text diff=${preciseMegabytes(text.difference)} control=${preciseMegabytes(text.control)} limit=${megabytes(NFR22_LIMIT)}`,
  );
  expect(view.all.length).toBeGreaterThanOrEqual(16);
  expect(difference, 'heap after viewing without edits − PERF500, bytes').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  // Each cycle read the file again: the document had been let go
  expect(view.reads).toBeGreaterThanOrEqual(TOTAL_SAMPLES);
  expect(text.control, 'control: retained text is visible to the counter').toBeGreaterThan(
    NFR22_LIMIT,
  );
  expect(text.difference, 'contracts file text after viewing, bytes').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
});

test('after entry with edits: PERF500-C − PERF500 ≤ 1.5 × contracts as one string', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const base = await perf500(browser, { isAligned: true });
  const opened = await openPinned(browser, 'PERF500-C');
  const limit = 1.5 * opened.placed.pair.compactBytes;

  await enter(opened.page, opened.placed, 5);
  await byTestId(opened.page, 'contract-row').first().locator('[data-row-key]').click();
  await opened.page.getByRole('button', { name: 'Edit' }).click();
  await opened.page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('NFR-22в edited');
  await opened.page.getByRole('button', { name: 'Done' }).click();
  await opened.page.getByRole('button', { name: 'Back to list' }).click();
  await backToFullSheet(opened.page);
  const heap = await minHeap(opened.cdp, PART_SAMPLES);

  // The document is held: undo on the schema view reads no contracts file
  await takeLog(opened.page);
  await byTestId(opened.page, 'btn-undo').click();
  const log = await takeLog(opened.page);

  await opened.close();
  const difference = heap.min - base.min;

  console.log(
    `NFR-22в PERF500-C edited min=${megabytes(heap.min)} all=${list(heap.all)} diff=${megabytes(difference)} limit=${megabytes(limit)} compact=${megabytes(opened.placed.pair.compactBytes)}`,
  );
  expect(
    log.filter((entry) => entry.op === 'readText' && entry.path === opened.placed.contractsPath),
  ).toEqual([]);
  // Control: the document is held, the growth is well above noise
  expect(difference).toBeGreaterThan(NFR22_LIMIT);
  expect(difference, 'heap after edits − PERF500, bytes').toBeLessThanOrEqual(limit);
});

test('on PERF500-C1 the contracts view heap ≤ 70 % of the schema view heap', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const opened = await open(browser, 'PERF500-C1');
  const schema = await minHeap(opened.cdp, PART_SAMPLES, (index) =>
    index > 0 ? reopen(opened.page) : Promise.resolve(),
  );
  const view = await minHeap(opened.cdp, PART_SAMPLES, async (index) => {
    if (index > 0) {
      await backToFullSheet(opened.page);
    }

    await enter(opened.page, opened.placed, 5);
  });

  await opened.close();
  const ratio = view.min / schema.min;

  console.log(
    `NFR-03а PERF500-C1 schema min=${megabytes(schema.min)} all=${list(schema.all)} contracts min=${megabytes(view.min)} all=${list(view.all)} ratio=${ratio.toFixed(3)} limit=0.70`,
  );
  expect(ratio, 'contracts view heap / schema view heap').toBeLessThanOrEqual(0.7);
});

test('on PERF500-C contracts view heap − schema view heap before entry ≤ 1.5 × contracts as one string', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const opened = await open(browser, 'PERF500-C');
  const limit = 1.5 * opened.placed.pair.compactBytes;
  const schema = await minHeap(opened.cdp, PART_SAMPLES, (index) =>
    index > 0 ? reopen(opened.page) : Promise.resolve(),
  );
  const view = await minHeap(opened.cdp, PART_SAMPLES, async (index) => {
    if (index > 0) {
      await backToFullSheet(opened.page);
    }

    await enter(opened.page, opened.placed, 5);
  });

  await opened.close();
  const difference = view.min - schema.min;

  console.log(
    `NFR-03б PERF500-C schema min=${megabytes(schema.min)} all=${list(schema.all)} contracts min=${megabytes(view.min)} all=${list(view.all)} diff=${megabytes(difference)} limit=${megabytes(limit)}`,
  );
  expect(difference, 'contracts view heap − schema view heap, bytes').toBeLessThanOrEqual(limit);

  // The difference above includes the unload of the sheet (about 30 MB), where extra copies of the contracts can hide.
  // Here the sheet is off both sides: PERF500-C1 is the same schema with 5 contracts.
  const one = await open(browser, 'PERF500-C1');

  await minHeap(one.cdp, PART_SAMPLES, (index) =>
    index > 0 ? reopen(one.page) : Promise.resolve(),
  );
  const small = await minHeap(one.cdp, PART_SAMPLES, async (index) => {
    if (index > 0) {
      await backToFullSheet(one.page);
    }

    await enter(one.page, one.placed, 5);
  });

  await one.close();
  const contracts = view.min - small.min;

  console.log(
    `NFR-03б contracts PERF500-C min=${megabytes(view.min)} all=${list(view.all)} PERF500-C1 min=${megabytes(small.min)} all=${list(small.all)} diff=${megabytes(contracts)} limit=${megabytes(limit)}`,
  );
  expect(contracts, 'contracts view heap PERF500-C − PERF500-C1, bytes').toBeLessThanOrEqual(limit);
});

// The counter of React stacks is pinned (`openPinned`), or the first point jumps by the speed of the machine. The rest
// of the growth over 20 cycles, about 3.6 %, is compiled V8 code.
test('20 enter-and-leave cycles without edits on PERF500-C: heap and DOM counters grow ≤ 5 %', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const opened = await openPinned(browser, 'PERF500-C');
  const heap: number[] = [];
  const dom: { documents: number; nodes: number; eventListeners: number }[] = [];

  for (let cycle = 0; cycle < CYCLES; cycle++) {
    await enter(opened.page, opened.placed, 5);
    await backToFullSheet(opened.page);
    heap.push(await heapBytes(opened.cdp));
    dom.push(await domCounters(opened.cdp));
  }

  await opened.close();
  const first = { heap: heap[0]!, ...dom[0]! };
  const last = { heap: heap[CYCLES - 1]!, ...dom[CYCLES - 1]! };

  console.log(`NFR-03в heap=${list(heap)} growth=${(last.heap / first.heap - 1).toFixed(4)}`);
  console.log(
    `NFR-03в dom nodes=[${dom.map((sample) => sample.nodes).join(', ')}] listeners=[${dom.map((sample) => sample.eventListeners).join(', ')}] documents=[${dom.map((sample) => sample.documents).join(', ')}]`,
  );
  expect(last.heap, 'heap after the 20th cycle').toBeLessThanOrEqual(first.heap * 1.05);
  expect(last.nodes, 'DOM nodes').toBeLessThanOrEqual(first.nodes * 1.05);
  expect(last.eventListeners, 'listeners').toBeLessThanOrEqual(first.eventListeners * 1.05);
  expect(last.documents, 'documents').toBeLessThanOrEqual(first.documents);
});

async function detachedFlowNodes(cdp: CDPSession): Promise<{ count: number; sample: string[] }> {
  await cdp.send('HeapProfiler.collectGarbage');
  const chunks: string[] = [];
  const onChunk = (chunk: { chunk: string }) => chunks.push(chunk.chunk);

  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  const snap = JSON.parse(chunks.join('')) as {
    snapshot: { meta: { node_fields: string[] } };
    nodes: number[];
    strings: string[];
  };
  const fields = snap.snapshot.meta.node_fields;
  const width = fields.length;
  const nameAt = fields.indexOf('name');
  const detachedAt = fields.indexOf('detachedness');
  let count = 0;
  const sample: string[] = [];

  for (let i = 0; i < snap.nodes.length; i += width) {
    const name = snap.strings[snap.nodes[i + nameAt]!]!;

    if (!name.includes('react-flow__')) {
      continue;
    }

    const isDetached =
      name.startsWith('Detached ') || (detachedAt >= 0 && snap.nodes[i + detachedAt] === 2);

    if (!isDetached) {
      continue;
    }

    count++;

    if (sample.length < 3) {
      sample.push(name.slice(0, 120));
    }
  }

  return { count, sample };
}

test('no detached react-flow__* nodes in the heap snapshot after returning to the schema', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const opened = await open(browser, 'PERF500-C');

  await enter(opened.page, opened.placed, 5);
  await backToFullSheet(opened.page);
  await heapBytes(opened.cdp);
  const after = await detachedFlowNodes(opened.cdp);

  // Control of the search: a copy of a sheet node held outside the document is found the same way
  await opened.page.evaluate(() => {
    (window as unknown as { __ctl: Node }).__ctl = document
      .querySelector('.react-flow__node')!
      .cloneNode(true);
  });

  const control = await detachedFlowNodes(opened.cdp);

  await opened.close();
  console.log(
    `NFR-03г detached react-flow__ after-back=${after.count} ${JSON.stringify(after.sample)} control=${control.count} ${JSON.stringify(control.sample)}`,
  );
  expect(control.count, 'control: the retained detached node is found').toBeGreaterThan(0);
  expect(after.count, 'detached sheet nodes after returning').toBe(0);
});

/** The return to the schema has to come before the read ends, checked by the clock */
const READ_DELAY = 6000;
const PAGES = 3;
const WARM_READS = 3;
const READS = 2;

const POLL_TIMEOUT = 5000;

async function cancelledRead(opened: Opened): Promise<number> {
  await takeLog(opened.page);
  await opened.page.evaluate((ms) => window.__SSD_TEST__!.setDelay(ms), READ_DELAY);
  await byTestId(opened.page, 'contracts-entry').click();
  await expect(byTestId(opened.page, 'contracts-placeholder')).toBeVisible();
  let reads = 0;

  await expect
    .poll(
      async () => {
        const log = await takeLog(opened.page);

        reads += log.filter(
          (entry) => entry.op === 'readText' && entry.path === opened.placed.contractsPath,
        ).length;

        return reads;
      },
      // The mark of the file is asked before the read and takes as long
      { message: 'reading of the contracts has started', timeout: READ_DELAY + POLL_TIMEOUT },
    )
    .toBe(1);

  const started = Date.now();

  // The page timer with the same delay starts after the read timer, so the read is over when it fires
  const readEnded = opened.page.evaluate(
    (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    READ_DELAY,
  );

  await backToFullSheet(opened.page);
  expect(Date.now() - started, 'return to the schema before the read ends, ms').toBeLessThan(
    READ_DELAY,
  );
  await readEnded;
  await opened.page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  await expect(byTestId(opened.page, 'contracts-view')).toHaveCount(0);
  await waitQuiet(opened.cdp);
  await hot(opened.page, opened.placed);

  return heapBytes(opened.cdp);
}

/** One page: cancelled reads with the small file, then with the full one. */
async function measureCancelledReads(opened: Opened) {
  await reopen(opened.page);
  const small = buildFixture('PERF500-C1', opened.placed.schemaId).contracts!;
  const texts: number[] = [];
  const series = async (count: number) => {
    const all: number[] = [];

    for (let attempt = 0; attempt < count; attempt++) {
      all.push(await cancelledRead(opened));
      texts.push(await textBytes(opened.cdp));
    }

    return all;
  };

  await hot(opened.page, opened.placed);
  // The file lies in storage as bytes, outside JSHeapUsedSize but inside textBytes
  await putContracts(opened, small);
  const warm = await series(WARM_READS);
  const before = await series(READS);

  await putContracts(opened, opened.placed.pair.contracts!);
  const textBefore = await textBytes(opened.cdp);
  const control = textBefore - texts.at(-1)!;
  const after = await series(READS);
  const difference = Math.min(...after) - Math.min(...before);
  const textDifference = Math.min(...texts.slice(-READS)) - textBefore;

  return { warm, before, after, control, difference, textDifference };
}

async function enterAgain(page: Page): Promise<void> {
  await page.evaluate(() => window.__SSD_TEST__!.setDelay(1500));
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-placeholder')).toBeVisible();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
}

test('heap after a cancelled read is no bigger than before entry plus the after-viewing tolerance', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  // What is measured and why each step is there: docs/code/testing.md, "tests/e2e/contracts: measurements".
  const diffs: number[] = [];
  const textDiffs: number[] = [];

  for (let pageIndex = 0; pageIndex < PAGES; pageIndex++) {
    const opened = await openPinned(browser, 'PERF500-C');
    const { warm, before, after, control, difference, textDifference } =
      await measureCancelledReads(opened);

    diffs.push(difference);
    textDiffs.push(textDifference);
    console.log(
      `S-01.13 page=${pageIndex + 1} warm=${list(warm)} before=${list(before)} after=${list(after)} diff=${megabytes(diffs[pageIndex]!)} text-control=${preciseMegabytes(control)} text-diff=${preciseMegabytes(textDiffs[pageIndex]!)}`,
    );
    // Control: without it a zero difference means nothing
    expect(
      control,
      'control: the bytes of a full contracts file are visible to the counter',
    ).toBeGreaterThan(NFR22_LIMIT);

    if (pageIndex === PAGES - 1) {
      await enterAgain(opened.page);
    }

    await opened.close();
  }

  const difference = median(diffs);
  const textDifference = median(textDiffs);

  console.log(
    `S-01.13 diffs=${list(diffs)} median=${megabytes(difference)} text-diffs=[${textDiffs.map(preciseMegabytes).join(', ')}] text-median=${preciseMegabytes(textDifference)} limit=${megabytes(NFR22_LIMIT)}`,
  );
  expect(difference, 'heap after a cancelled read − before entry, bytes').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(textDifference, 'contracts file text after a cancelled read, bytes').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
});
