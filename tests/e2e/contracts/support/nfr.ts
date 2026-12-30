// See docs/code/testing.md, "tests/e2e/contracts: measurements".
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import type { StorageLogEntry } from '@/common/types/storage/memory-storage';
import {
  buildFixture,
  type FixtureName,
  type Pair,
} from '@tests/fixtures/performance/generate-contracts';
import {
  busyMs,
  calibrate,
  median,
  pooledMedian,
  nextTwoFrames,
  simSlowdown,
  speedProbeParts,
  startLongTasks,
  stopLongTasks,
  type Machine,
} from '@tests/fixtures/performance/measure';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';

export * from '@tests/fixtures/performance/measure';
export { buildFixture, FIXTURES, HOT_EDGE } from '@tests/fixtures/performance/generate-contracts';
export type { FixtureName, Pair } from '@tests/fixtures/performance/generate-contracts';

/** A warm-up and a median of five */
export const WARMUP = 1;
export const SAMPLES = 5;

/** `busyMs` and `heapBytes` need `Performance` enabled */
export async function openCdp(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Performance.enable');

  return cdp;
}

export interface Sample {
  /** From the start of the action to two frames after its end */
  ms: number;
  /** TaskDuration over the same window */
  busy: number;
  /** Includes tasks not yet handed to the observer; a long task is 50 ms or more */
  longs: number[];
  /** 0 means there was no long task */
  longest: number;
}

export async function measure(
  page: Page,
  cdp: CDPSession,
  act: () => Promise<void>,
): Promise<Sample> {
  await startLongTasks(page);
  const baseline = await busyMs(cdp);
  const startedAt = Date.now();

  await act();
  await nextTwoFrames(page);
  const ms = Date.now() - startedAt;
  const busy = (await busyMs(cdp)) - baseline;
  const longs = await stopLongTasks(page, 'keep');

  return { ms, busy, longs, longest: longs.length === 0 ? 0 : Math.max(...longs) };
}

/** `index` counts from 0, warm-up included; `values` come without the warm-up */
export async function runSeries<Item>(
  one: (index: number) => Promise<Item>,
  samples: number = SAMPLES,
): Promise<{ warm: Item[]; values: Item[] }> {
  const all: Item[] = [];

  for (let index = 0; index < WARMUP + samples; index++) {
    all.push(await one(index));
  }

  return { warm: all.slice(0, WARMUP), values: all.slice(WARMUP) };
}

/** The largest difference of slowdowns at which the medians of two series may be pooled */
export const POOL_TOLERANCE = 0.05;

/** The size of the typing reference and the number of its presses */
const REFERENCE_ROWS = 50;
const REFERENCE_CELLS = 20;
const REFERENCE_WARM = 5;
const REFERENCE_PRESSES = 30;

/**
 * Busy time of real presses on a neutral page without app code, measured the way typing in the app is. It replaces the
 * content of `page`.
 */
async function typingReference(page: Page, cdp: CDPSession): Promise<number[]> {
  await cdp.send('Performance.enable');

  await page.evaluate(
    ([rows, cells]) => {
      const table = document.createElement('table');

      // No wrapping: the work jumps severalfold once the table stops fitting the window
      table.style.whiteSpace = 'nowrap';
      const labels: HTMLElement[] = [];

      for (let index = 0; index < rows!; index++) {
        const row = table.insertRow();
        const label = document.createElement('label');

        label.htmlFor = `reference-${index}`;
        label.textContent = `Field ${index}`;
        labels.push(label);
        row.insertCell().appendChild(label);
        const input = document.createElement('input');

        input.id = `reference-${index}`;
        row.insertCell().appendChild(input);

        for (let column = 0; column < cells!; column++) {
          row.insertCell().textContent = `value ${index}.${column}`;
        }
      }

      let height = 0;

      table.addEventListener('input', (event) => {
        // A text of constant length, or the labels grow and the work per press drifts within a series
        const { value } = event.target as HTMLInputElement;
        const text = `${value.slice(-5)} ${value.length}`;

        for (let i = 0; i < 12; i++) {
          labels[i * 4]!.textContent = text;
        }

        height = table.getBoundingClientRect().height;
        table.dataset.height = String(height);
      });

      document.body.replaceChildren(table);
    },
    [REFERENCE_ROWS, REFERENCE_CELLS],
  );

  await page.locator('input').first().click();
  await page.keyboard.press('End');

  for (let i = 0; i < REFERENCE_WARM; i++) {
    await page.keyboard.type('w');
  }

  await nextTwoFrames(page);
  const busy: number[] = [];

  for (let i = 0; i < REFERENCE_PRESSES; i++) {
    await nextTwoFrames(page);
    const baseline = await busyMs(cdp);

    await page.keyboard.type('w');
    await nextTwoFrames(page);
    busy.push((await busyMs(cdp)) - baseline);
  }

  return busy;
}

/**
 * Parts of the speed probe and the typing reference, without slowdown. It changes neither the slowdown nor verdicts.
 */
async function printReference(page: Page, cdp: CDPSession, label: string): Promise<void> {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: simSlowdown() });
  await page.evaluate(speedProbeParts);
  const parts: { script: number; dom: number }[] = [];

  for (let i = 0; i < 5; i++) {
    parts.push(await page.evaluate(speedProbeParts));
  }

  const runs = await typingReference(page, cdp);
  const ms = (x: number): number => Math.round(x * 10) / 10;

  console.log(
    `NFR reference label=${label} js=${ms(median(parts.map((part) => part.script)))} dom=${ms(median(parts.map((part) => part.dom)))} typing=${ms(median(runs))} typing-runs=${JSON.stringify(runs.map(ms))}`,
  );
}

/**
 * A probe on a page with a heavy view open is slower and understates the slowdown, so it runs on a clean page and the
 * chosen rate goes to `cdp`. See docs/code/testing.md, "tests/e2e/contracts: measurements".
 */
export async function calibrateClean(
  page: Page,
  cdp: CDPSession,
  options: { label?: string } = {},
): Promise<Machine> {
  const clean = await page.context().newPage();

  try {
    await clean.goto('about:blank');
    const cleanCdp = await clean.context().newCDPSession(clean);
    const machine = await calibrate(clean, cleanCdp, options);

    // Before the main page is slowed down: pages of one browser may share a renderer process
    if (test.info().project.name === 'nfr-prod') {
      await printReference(clean, cleanCdp, options.label ?? 'NFR');
    }

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: machine.applied });
    // A line of its own, so the log shows that the calibration ran on a clean page
    console.log(
      `calibration clean label=${options.label ?? 'NFR'} ref=${Math.round(machine.referenceMs)} chosen=${machine.chosen.toFixed(2)} applied=${machine.applied}`,
    );

    return machine;
  } finally {
    await clean.close();
    await page.bringToFront();
  }
}

/**
 * The limit is inclusive. A first series over it is judged again after a new calibration. See docs/code/testing.md,
 * "tests/e2e/contracts: measurements".
 */
export async function verdict(options: {
  page: Page;
  cdp: CDPSession;
  machine: Machine;
  name: string;
  limit: number;
  what: string;
  series: (seriesNumber: number) => Promise<number[]>;
  label?: string;
}): Promise<{ machine: Machine; first: number[]; second: number[] | null; value: number }> {
  const { page, cdp, name, limit, what, series } = options;
  const label = options.label ?? 'NFR';
  const startedAt = Date.now();
  const first = await series(1);
  const stretch1 = options.machine.stretch;

  if (median(first) <= limit * stretch1) {
    console.log(
      `${label} ${name} verdict series=1 median=${median(first)} limit=${Math.round(limit * stretch1)}`,
    );
    expect(median(first), what).toBeLessThanOrEqual(limit * stretch1);

    return { machine: options.machine, first, second: null, value: median(first) };
  }

  test.info().setTimeout(test.info().timeout + 2 * (Date.now() - startedAt) + 30_000);
  const machine = await calibrateClean(page, cdp, { label });
  const second = await series(2);
  const all = [...first, ...second];
  const isComparable = Math.abs(machine.chosen / options.machine.chosen - 1) <= POOL_TOLERANCE;
  const stretch = isComparable ? Math.max(stretch1, machine.stretch) : machine.stretch;
  const value = isComparable ? pooledMedian(all) : median(second);

  console.log(
    `${label} ${name} verdict series=2 median1=${median(first)} median2=${median(second)} pooled=${pooledMedian(all)} limit=${Math.round(limit * stretch)}`,
  );
  console.log(
    `${label} ${name} recalibration chosen1=${options.machine.chosen.toFixed(2)} chosen2=${machine.chosen.toFixed(2)} mode=${isComparable ? 'pooled' : 'second-only'}`,
  );
  expect(value, isComparable ? `${what}, two series` : `${what}, second run`).toBeLessThanOrEqual(
    limit * stretch,
  );

  return { machine, first, second, value };
}

/** A sample on a page that has not settled is worthless, hence the error on timeout. */
export async function waitQuiet(
  cdp: CDPSession,
  options: { windowMs?: number; epsilonMs?: number; timeoutMs?: number } = {},
): Promise<void> {
  const windowMs = options.windowMs ?? 500;
  const epsilon = options.epsilonMs ?? 10;
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);

  for (;;) {
    const baseline = await busyMs(cdp);

    await new Promise((done) => setTimeout(done, windowMs));

    const busyGrowth = (await busyMs(cdp)) - baseline;

    if (busyGrowth <= epsilon) {
      return;
    }

    if (Date.now() > deadline) {
      throw new Error(`the page did not settle within ${options.timeoutMs ?? 30_000} ms`);
    }
  }
}

/** Garbage is collected twice before the reading. */
export async function heapBytes(cdp: CDPSession): Promise<number> {
  await waitQuiet(cdp);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const used = metrics.find((metric) => metric.name === 'JSHeapUsedSize');

  if (used === undefined) {
    throw new Error('no JSHeapUsedSize: was Performance.enable not called?');
  }

  return used.value;
}

/** `between` runs before every sample, for a reload or a return to the state measured. */
export async function minHeap(
  cdp: CDPSession,
  count: number,
  between?: (index: number) => Promise<void>,
): Promise<{ min: number; all: number[] }> {
  const all: number[] = [];

  for (let index = 0; index < count; index++) {
    if (between !== undefined) {
      await between(index);
    }

    all.push(await heapBytes(cdp));
  }

  return { min: Math.min(...all), all };
}

/** Read after two garbage collections */
export async function domCounters(
  cdp: CDPSession,
): Promise<{ documents: number; nodes: number; eventListeners: number }> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const {
    documents,
    nodes,
    jsEventListeners: eventListeners,
  } = await cdp.send('Memory.getDOMCounters');

  return { documents, nodes, eventListeners };
}

export async function startLog(page: Page): Promise<void> {
  await page.evaluate(() => window.__SSD_TEST__!.startLog());
}

/** The log is emptied and stays on */
export async function takeLog(page: Page): Promise<StorageLogEntry[]> {
  return page.evaluate(() => [...window.__SSD_TEST__!.takeLog()]);
}

export interface Placed {
  pair: Pair;
  schemaId: string;
  schemaPath: string;
  contractsPath: string;
  /** The storage log of the reopening, after the files were put */
  openLog: StorageLogEntry[];
}

/**
 * The storage is in memory, without `?storage=session`: a large contracts file does not fit the session quota. The
 * project is opened again, so the schema is read from disk; after the call the log is on and empty.
 */
export async function putPair(
  page: Page,
  fixture: FixtureName,
  options: { project?: string; viewport?: { width: number; height: number } } = {},
): Promise<Placed> {
  const project = options.project ?? 'Big';

  await page.setViewportSize(options.viewport ?? { width: 1440, height: 900 });
  await page.goto('/');
  // The handle appears once the web platform is created, which happens after the load
  await page.waitForFunction(() => window.__SSD_TEST__ !== undefined);
  await startLog(page);
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(project);
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await byTestId(page, 'create-first-schema').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const schemaId = await byTestId(page, 'schema-item').first().getAttribute('data-schema-id');

  if (schemaId === null) {
    throw new Error('the schema has no data-schema-id');
  }

  const written = (await takeLog(page)).filter(
    (entry) =>
      entry.op === 'writeText' &&
      /\/schemas\/[^/]+\.json$/.test(entry.path) &&
      !entry.path.endsWith('.contracts.json'),
  );

  if (written.length !== 1) {
    throw new Error(`schema file write: ${JSON.stringify(written)}`);
  }

  const schemaPath = written[0]!.path;
  const contractsPath = schemaPath.replace(/\.json$/, '.contracts.json');
  const pair = buildFixture(fixture, schemaId);

  await page.evaluate(
    async ([otherSchemaPath, schemaText, otherContractsPath, contractsText]) => {
      await window.__SSD_TEST__!.putFile(otherSchemaPath!, schemaText!);

      if (contractsText !== null) {
        await window.__SSD_TEST__!.putFile(otherContractsPath!, contractsText);
      }
    },
    [schemaPath, pair.schema, contractsPath, pair.contracts] as const,
  );

  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: project }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const sheet = JSON.parse(pair.schema) as { nodes: unknown[]; edges: unknown[] };

  await expect(nodes(page)).toHaveCount(sheet.nodes.length, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(sheet.edges.length, { timeout: 30_000 });
  const openLog = await takeLog(page);

  return { pair, schemaId, schemaPath, contractsPath, openLog };
}

export async function backToFullSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
}
