import { readFileSync } from 'node:fs';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import {
  busyMs,
  calibrate,
  median,
  pooledMedian,
  nextTwoFrames,
  simSlowdown,
  startLongTasks,
  stopLongTasks,
  sum,
  type Machine,
} from '@tests/fixtures/performance/measure';
import { visibleNodes, zoomOf } from '@tests/fixtures/performance/sheet';
import { centreOfLocator } from '@tests/e2e/shared/geometry';
import {
  dropNode,
  edges,
  nodes,
  numberIn,
  openEmptySheet,
  replaceEmptySheet,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

interface Stats {
  frames: number;
  mean: number;
  p95: number;
  max: number;
  wall: number;
}

async function startFrames(page: Page) {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __frames: number[]; __run: boolean };

    testWindow.__frames = [];
    testWindow.__run = true;
    let last = performance.now();
    const tick = (now: number) => {
      testWindow.__frames.push(now - last);
      last = now;

      if (testWindow.__run) {
        requestAnimationFrame(tick);
      }
    };

    requestAnimationFrame(tick);
  });
}

async function stopFrames(page: Page, wall: number): Promise<Stats> {
  const frames = await page.evaluate(() => {
    const testWindow = window as unknown as { __frames: number[]; __run: boolean };

    testWindow.__run = false;

    return testWindow.__frames.slice(1);
  });
  const sorted = [...frames].sort((left, right) => left - right);
  const total = sum(frames);

  return {
    frames: frames.length,
    mean: total / Math.max(frames.length, 1),
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    wall,
  };
}

/** A 10 by 10 grid of five node types at the scale of 50 %: 99 drops from the palette after the first one. */
async function dropGrid(page: Page): Promise<void> {
  const types = ['service', 'client', 'database', 'cache', 'queue'] as const;

  for (let i = 1; i < 100; i++) {
    const column = i % 10;
    const row = Math.floor(i / 10);

    await dropNode(page, types[i % types.length]!, { x: 60 + column * 82, y: 50 + row * 72 });
  }
}

/** The scale is lowered after the first node: on an empty sheet a node lands on the drop point. */
async function openGridSheet(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Big' });
  await dropNode(page, 'service', { x: 60, y: 50 });
  const level = byTestId(page, 'zoom-level');
  const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });

  for (let i = 0; i < 12; i++) {
    const percent = await numberIn(level);

    if (percent <= 50) {
      break;
    }

    await zoomOut.click();
  }

  await expect.poll(() => numberIn(level)).toBeLessThanOrEqual(50);
  await page.waitForTimeout(300);
  await dropGrid(page);
}

/** Drags a node in the middle of the grid by 120 mouse moves. */
async function measureNodeDrag(page: Page) {
  const target = nodes(page).nth(55);
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await startFrames(page);
  const startedAt = Date.now();

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 150, y - 100, { steps: 120 });
  await page.mouse.up();
  const drag = await stopFrames(page, Date.now() - startedAt);
  const moved = (await target.boundingBox())!;

  return { drag, box, moved };
}

async function turnWheel(page: Page, deltaY: number): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(16);
  }
}

/** 40 steps of the wheel with Ctrl forward (the scale grows) and as many back. */
async function measureWheelZoom(page: Page) {
  const level = byTestId(page, 'zoom-level');
  const zoomBefore = await numberIn(level);
  const bounds = (await byTestId(page, 'canvas').boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.keyboard.down('Control');
  await startFrames(page);
  const startedAt = Date.now();

  await turnWheel(page, -60);
  const topZoom = await numberIn(level);

  await turnWheel(page, 60);
  const zoom = await stopFrames(page, Date.now() - startedAt);

  await page.keyboard.up('Control');

  return { zoom, zoomBefore, topZoom };
}

/**
 * On the author's machine a frame took 16.7 ms and the largest one 100 ms (zoom). The limits keep at least x3 of
 * that, so a slow CI machine does not blink and a frame over 0.3 s or a steady rate below 20 fps is caught.
 */
function expectSmooth(name: string, stats: Stats): void {
  expect(stats.frames, `${name}: frames ran`).toBeGreaterThan(20);
  expect(stats.mean, `${name}: average frame, ms`).toBeLessThan(50);
  expect(stats.p95, `${name}: 95th percentile, ms`).toBeLessThan(50);
  expect(stats.max, `${name}: longest frame, ms`).toBeLessThan(300);
}

test.describe('Editor: 100 nodes', () => {
  test('dragging a node and zooming on 100 nodes have no noticeable delays', async ({ page }) => {
    test.setTimeout(120_000);
    await openGridSheet(page);
    await expect(nodes(page)).toHaveCount(100);
    expect(await numberIn(byTestId(page, 'node-count'))).toBe(100);
    await page.waitForTimeout(300);

    const { drag, box, moved } = await measureNodeDrag(page);

    expect(Math.abs(moved.x - box.x) + Math.abs(moved.y - box.y)).toBeGreaterThan(20);
    const { zoom, zoomBefore, topZoom } = await measureWheelZoom(page);

    // Control that it was the zoom that was measured: the scale changed and all nodes are still there
    expect(topZoom).toBeGreaterThan(zoomBefore);
    await expect(nodes(page)).toHaveCount(100);
    console.log(
      'PERF drag',
      JSON.stringify(drag),
      'zoom',
      JSON.stringify(zoom),
      zoomBefore,
      topZoom,
    );
    expectSmooth('drag', drag);
    expectSmooth('zoom', zoom);
  });
});

const BIG_FILE = new URL('../../fixtures/performance/big-500-700.schema.json', import.meta.url);
/** The same sheet with 2 to 4 manual bends on every second link, see generate-big-sheet-bends.ts. */
const BIG_BENDS_FILE = new URL(
  '../../fixtures/performance/big-500-700-bends.schema.json',
  import.meta.url,
);
/** In sheet units, as the grid of the product. */
const SNAP_STEP = 12;
const BIG_NODES = 500;
const BIG_EDGES = 700;
const SAMPLES = 5;
/**
 * The first sample of a run warms up (JIT, first layouts) and runs 40-60 % slower on 500 nodes, so it is only printed
 * (warm=) and the median and the checks take the last SAMPLES.
 */
const WARMUP = 1;
const RUNS = WARMUP + SAMPLES;
/** Moves of one dragging gesture. */
const STEPS = 30;

/**
 * The reference replaces the diagram file in the storage snapshot and the page reloads, so it opens from disk as any
 * diagram does and no product code builds it.
 */
async function openBigSheet(page: Page, file: URL = BIG_FILE): Promise<void> {
  const reference = readFileSync(file, 'utf8');

  await openEmptySheet(page, { project: 'Big', url: '/?storage=session' });
  await replaceEmptySheet(page, reference);
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(nodes(page)).toHaveCount(BIG_NODES, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(BIG_EDGES, { timeout: 30_000 });
}

async function timed(page: Page, act: () => Promise<void>): Promise<number> {
  const startedAt = Date.now();

  await act();
  await nextTwoFrames(page);

  return Date.now() - startedAt;
}

/** Longer than the autosave timer of the product, so no postponed work is left on the sheet before a calibration. */
const AUTOSAVE_MS = 1000;
const PAUSE_MS = AUTOSAVE_MS + 500;

/**
 * `rate` is the last CPU slowdown CDP confirmed (1 in a new session), `calibrated` the one the reference of the last
 * calibration ran at. Only setCpuRate writes it.
 */
interface Cpu {
  cdp: CDPSession;
  rate: number;
  previous: number;
  calibrated: number;
}

async function openCpu(page: Page): Promise<Cpu> {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Performance.enable');

  return { cdp, rate: 1, previous: 1, calibrated: 1 };
}

async function setCpuRate(cpu: Cpu, rate: number): Promise<void> {
  await cpu.cdp.send('Emulation.setCPUThrottlingRate', { rate });
  cpu.previous = cpu.rate;
  cpu.rate = rate;
}

/**
 * `calibrate` measures the reference and only then sends the chosen slowdown, so the value before the last send is the
 * one of the calibration.
 */
async function calibrateCpu(page: Page, cpu: Cpu): Promise<Machine> {
  const session = {
    send: (_method: string, params: { rate: number }) => setCpuRate(cpu, params.rate),
  } as unknown as CDPSession;
  const machine = await calibrate(page, session, CALIBRATION);

  cpu.calibrated = cpu.previous;

  return machine;
}

/**
 * The middle of a node may be covered by a link label or another node, and a press that misses the node would drag the
 * sheet.
 */
async function grabPoint(page: Page, index: number) {
  const point = await nodes(page)
    .nth(index)
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();

      for (const fractionY of [0.5, 0.25, 0.75, 0.1, 0.9]) {
        for (const fractionX of [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95]) {
          const x = rect.x + rect.width * fractionX;
          const y = rect.y + rect.height * fractionY;

          if (element.contains(document.elementFromPoint(x, y))) {
            return { x, y };
          }
        }
      }

      return null;
    });

  expect(point, `node ${index} has something to grab`).not.toBeNull();

  return point!;
}

let MIDDLE: number[] = [];
let CPU: Cpu;
let MACHINE: Machine;
let ZOOM = 1;

// The measure is the main thread time of a series, which calibration makes independent of the machine. See
// docs/code/testing.md, "tests/e2e/editor: the measurements on 500 nodes".
const BUSY_LIMIT = { drag: 1500, select: 350, type: 800 } as const;

/** Stands for a slower machine: the CPU is slowed down before the calibration. */
const SIM = simSlowdown();
const CALIBRATION = { sim: SIM, label: 'PERF500' } as const;

/**
 * One element per sample; the first one warms up, is printed as warm= and stays out of the result. series= is 1 or 2.
 */
interface Measured {
  medians: number[];
  maxima: number[];
  longs: number[][];
  busy: number[];
}

function report(name: string, series: number, all: Measured) {
  const { medians: allMedians, maxima: allMaxima, longs: allLongs, busy: allBusy } = all;
  const warm = {
    ms: Math.round(allMedians[0] ?? 0),
    max: Math.round(allMaxima[0] ?? 0),
    long: Math.round(sum(allLongs[0] ?? [])),
    busy: Math.round(allBusy[0] ?? 0),
  };
  const medians = allMedians.slice(WARMUP);
  const maxima = allMaxima.slice(WARMUP);
  const longs = allLongs.slice(WARMUP);
  const busy = allBusy.slice(WARMUP);
  const longSum = longs.map(sum).map(Math.round);
  const longCount = longs.map((list) => list.length);
  const busyRounded = busy.map(Math.round);
  const machine = MACHINE;

  console.log(
    `PERF500 ${name} zoom=${ZOOM.toFixed(2)} ref=${Math.round(machine.referenceMs)}ms chosen=${machine.chosen.toFixed(2)} applied=${CPU.rate.toFixed(2)} calib=${CPU.calibrated.toFixed(2)} stretch=${machine.stretch.toFixed(2)} warm=${JSON.stringify(warm)} medians=${JSON.stringify(medians)} maxima=${JSON.stringify(maxima)} longSum=${JSON.stringify(longSum)} longCount=${JSON.stringify(longCount)} busy=${JSON.stringify(busyRounded)} series=${series}`,
  );

  return { medians, maxima, longSum, longCount, busy: busyRounded };
}

/**
 * A median at or above the limit is not yet a verdict on CI: see docs/code/testing.md, "tests/e2e/editor: the
 * measurements on 500 nodes".
 */
interface Verdict {
  name: string;
  limit: number;
  what: string;
}

async function busyVerdict(
  page: Page,
  { name, limit, what }: Verdict,
  series: (seriesNumber: number) => Promise<number[]>,
): Promise<void> {
  const startedAt = Date.now();
  const first = await series(1);
  const stretch1 = MACHINE.stretch;

  if (median(first) < limit * stretch1) {
    return;
  }

  // The second series takes as long as the first (minutes when a cache is broken), so that a check, not a timeout,
  // decides.
  test.info().setTimeout(test.info().timeout + 2 * (Date.now() - startedAt) + 30_000);
  await page.waitForTimeout(PAUSE_MS);
  MACHINE = await calibrateCpu(page, CPU);
  const second = await series(2);
  const all = [...first, ...second];
  const stretch = Math.max(stretch1, MACHINE.stretch);

  console.log(
    `PERF500 ${name} verdict series=2 median1=${median(first)} median2=${median(second)} median10=${pooledMedian(all)} limit=${Math.round(limit * stretch)}`,
  );
  expect(pooledMedian(all), `${what}, two series`).toBeLessThan(limit * stretch);
}

/** One measured gesture: the time of each of its moves, the main thread time and the long tasks of the whole. */
interface Sample {
  lat: number[];
  busy: number;
  longs: number[];
}

/** The moves of a held button: the caller has pressed it and releases it after. */
async function measureMoves(page: Page, move: (step: number) => Promise<void>): Promise<Sample> {
  await nextTwoFrames(page);
  await startLongTasks(page);
  const busyBefore = await busyMs(CPU.cdp);
  const lat: number[] = [];

  for (let step = 1; step <= STEPS; step++) {
    lat.push(await timed(page, () => move(step)));
  }

  const busy = (await busyMs(CPU.cdp)) - busyBefore;

  return { lat, busy, longs: await stopLongTasks(page) };
}

function reportMoves(name: string, series: number, samples: Sample[]): number[] {
  return report(name, series, {
    medians: samples.map((sample) => median(sample.lat)),
    maxima: samples.map((sample) => Math.max(...sample.lat)),
    longs: samples.map((sample) => sample.longs),
    busy: samples.map((sample) => sample.busy),
  }).busy;
}

type Places = Map<number, { x: number; y: number }>;

/** The reference sheet is off the grid and a released node snaps to it: the same place within one step. */
async function expectNodesReturned(page: Page, start: Places): Promise<void> {
  const grid = SNAP_STEP * ZOOM + 0.5;

  for (const [index, was] of start) {
    const now = (await nodes(page).nth(index).boundingBox())!;
    const off = Math.max(Math.abs(now.x - was.x), Math.abs(now.y - was.y));

    expect(off, `node ${index} is back in place`).toBeLessThanOrEqual(grid);
  }
}

/** The first series drags the nodes one way and remembers their places, the second drags them back. */
async function dragNode(page: Page, run: number, { way, start }: { way: number; start: Places }) {
  const index = MIDDLE[run]!;
  const target = nodes(page).nth(index);
  const { x, y } = await grabPoint(page, index);
  const before = (await target.boundingBox())!;

  if (way === -1) {
    start.set(index, before);
  }

  await page.mouse.move(x, y);
  await page.mouse.down();
  // The path in sheet units does not depend on the zoom: 4 by 2 units a step
  const sample = await measureMoves(page, (step) =>
    page.mouse.move(x + way * step * 4 * ZOOM, y + way * step * 2 * ZOOM),
  );

  await page.mouse.up();
  const after = (await target.boundingBox())!;

  expect(
    Math.abs(after.x - before.x) + Math.abs(after.y - before.y),
    'the node moved',
  ).toBeGreaterThan(20);

  return sample;
}

async function dragSeries(page: Page, seriesNumber: number, start: Places): Promise<number[]> {
  const samples: Sample[] = [];
  const way = seriesNumber === 1 ? -1 : 1;

  for (let run = 0; run < RUNS; run++) {
    samples.push(await dragNode(page, run, { way, start }));
  }

  if (seriesNumber === 2) {
    await expectNodesReturned(page, start);
  }

  return reportMoves('drag', seriesNumber, samples);
}

/** Selects a node by a click and then its link by the row of the panel, and times both. */
async function selectOnce(page: Page, run: number) {
  const index = MIDDLE[run]!;
  const target = nodes(page).nth(index);
  const { x, y } = await centreOfLocator(nodes(page).nth(index));

  await startLongTasks(page);
  const busyBefore = await busyMs(CPU.cdp);
  const nodeMs = await timed(page, async () => {
    await page.mouse.click(x, y);
    await expect(target).toHaveAttribute('data-selected', 'true');
  });

  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
  const row = byTestId(page, 'inspector-edge-row').first();
  const edgeMs = await timed(page, async () => {
    await row.click();
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  });
  const busy = (await busyMs(CPU.cdp)) - busyBefore;

  return { nodeMs, edgeMs, busy, longs: await stopLongTasks(page) };
}

async function selectSeries(page: Page, seriesNumber: number): Promise<number[]> {
  const samples: Awaited<ReturnType<typeof selectOnce>>[] = [];

  for (let run = 0; run < RUNS; run++) {
    samples.push(await selectOnce(page, run));
  }

  return report('select', seriesNumber, {
    medians: samples.map(({ nodeMs, edgeMs }) => nodeMs + edgeMs),
    maxima: samples.map(({ nodeMs, edgeMs }) => Math.max(nodeMs, edgeMs)),
    longs: samples.map((sample) => sample.longs),
    busy: samples.map((sample) => sample.busy),
  }).busy;
}

interface EdgeGrab {
  id: string;
  x: number;
  y: number;
  distance: number;
}

/**
 * A point of each of `RUNS` bent links where the pointer hits that very link. With `only` empty these are even links
 * of the reference (see generate-big-sheet-bends.ts) near the middle; otherwise the same links are searched again,
 * because the first series moved their handles and lines.
 */
async function findBentEdges(page: Page, only: string[]): Promise<EdgeGrab[]> {
  return page.evaluate(
    ({ want, only }) => {
      const sheet = document.querySelector('[data-testid=canvas]')!.getBoundingClientRect();
      const centerX = sheet.x + sheet.width / 2;
      const centerY = sheet.y + sheet.height / 2;
      const isRepeat = only.length > 0;
      const margin = isRepeat ? 10 : 60;
      const shares = [0.5, 0.4, 0.6, 0.3, 0.7];

      if (isRepeat) {
        shares.push(0.2, 0.8, 0.45, 0.55, 0.35, 0.65, 0.1, 0.9);
      }

      function isWanted(id: string): boolean {
        return isRepeat ? only.includes(id) : Number(id.slice(2)) % 2 === 0;
      }

      function isWithinSheet(x: number, y: number): boolean {
        const isWithinAcross = x >= sheet.x + margin && x <= sheet.right - margin;
        const isWithinDown = y >= sheet.y + margin && y <= sheet.bottom - margin;

        return isWithinAcross && isWithinDown;
      }

      function isHit(id: string, x: number, y: number): boolean {
        const top = document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>('[data-testid=canvas-edge]');

        return top?.dataset.edgeId === id;
      }

      function grab(path: SVGPathElement, id: string) {
        const matrix = path.getScreenCTM()!;
        const length = path.getTotalLength();

        for (const share of shares) {
          const point = path.getPointAtLength(length * share);
          const x = point.x * matrix.a + point.y * matrix.c + matrix.e;
          const y = point.x * matrix.b + point.y * matrix.d + matrix.f;

          if (isWithinSheet(x, y) && isHit(id, x, y)) {
            return { id, x, y, distance: Math.hypot(x - centerX, y - centerY) };
          }
        }

        return null;
      }

      const out: { id: string; x: number; y: number; distance: number }[] = [];

      for (const element of document.querySelectorAll<HTMLElement>('[data-testid=canvas-edge]')) {
        const id = element.dataset.edgeId ?? '';

        if (!isWanted(id)) {
          continue;
        }

        const path = element.querySelector<SVGPathElement>('.react-flow__edge-path');
        const found = path ? grab(path, id) : null;

        if (found) {
          out.push(found);
        }
      }

      if (isRepeat) {
        return only.flatMap((id) => out.filter((entry) => entry.id === id));
      }

      out.sort((left, right) => left.distance - right.distance);

      return out.filter((_, index) => index % 3 === 0).slice(0, want);
    },
    { want: RUNS, only },
  );
}

type Handles = Map<string, (string | null)[]>;

function handlePlaces(page: Page): Promise<(string | null)[]> {
  return byTestId(page, 'canvas-waypoint').evaluateAll((all) =>
    all.map((element) => element.getAttribute('transform')),
  );
}

function numbersOf(places: (string | null)[]): number[] {
  return places.flatMap((text) => (text ?? '').match(/-?[\d.]+/g)?.map(Number) ?? []);
}

async function expectHandlesReturned(page: Page, id: string, start: Handles): Promise<void> {
  const was = numbersOf(start.get(id)!);
  const now = numbersOf(await handlePlaces(page));

  expect(now.length, `edge ${id} has the same handles`).toBe(was.length);
  const off = Math.max(...now.map((value, i) => Math.abs(value - was[i]!)));

  expect(off, `the handles of edge ${id} are back in place`).toBeLessThanOrEqual(SNAP_STEP);
}

async function selectBentEdge(page: Page, edge: EdgeGrab): Promise<void> {
  await page.mouse.click(edge.x, edge.y);
  await expect(
    page.locator(`[data-testid=canvas-edge][data-edge-id="${edge.id}"]`),
  ).toHaveAttribute('data-selected', 'true');
  const count = await byTestId(page, 'canvas-waypoint').count();

  expect(count, `edge ${edge.id} has two to four handles`).toBeGreaterThanOrEqual(2);
  expect(count).toBeLessThanOrEqual(4);
}

/** The first series drags the first handle one way and remembers the places, the second drags it back. */
async function dragHandle(
  page: Page,
  edge: EdgeGrab,
  { way, start }: { way: number; start: Handles },
): Promise<Sample> {
  await selectBentEdge(page, edge);
  const handle = byTestId(page, 'canvas-waypoint').first();

  if (way === -1) {
    start.set(edge.id, await handlePlaces(page));
  }

  const before = await handle.getAttribute('transform');
  const { x, y } = await centreOfLocator(handle);

  await page.mouse.move(x, y);
  await page.mouse.down();
  const sample = await measureMoves(page, (step) =>
    page.mouse.move(x + way * step * 2, y + way * step),
  );

  await page.mouse.up();
  expect(await handle.getAttribute('transform'), 'the handle moved').not.toBe(before);

  if (way === 1) {
    await expectHandlesReturned(page, edge.id, start);
  }

  return sample;
}

async function handleSeries(page: Page, seriesNumber: number, start: Handles): Promise<number[]> {
  const found = await findBentEdges(page, [...start.keys()]);

  expect(found.length, 'enough edges with bends are visible on the sheet').toBe(RUNS);

  const way = seriesNumber === 1 ? -1 : 1;
  const samples: Sample[] = [];

  for (const edge of found) {
    samples.push(await dragHandle(page, edge, { way, start }));
  }

  return reportMoves('handle-drag', seriesNumber, samples);
}

/** Types a new name into the panel key by key; `suffix` keeps the second series from writing the same name. */
async function typeName(page: Page, run: number, suffix: string): Promise<Sample> {
  const index = MIDDLE[run]!;
  const target = nodes(page).nth(index);
  const { x, y } = await centreOfLocator(nodes(page).nth(index));
  const text = `Renamed${run}${suffix}`;

  await page.mouse.click(x, y);
  await expect(target).toHaveAttribute('data-selected', 'true');
  const field = byTestId(page, 'inspector-name');

  await field.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await nextTwoFrames(page);
  await startLongTasks(page);
  const busyBefore = await busyMs(CPU.cdp);
  const lat: number[] = [];

  for (const char of text) {
    lat.push(await timed(page, () => page.keyboard.type(char)));
  }

  const busy = (await busyMs(CPU.cdp)) - busyBefore;
  const longs = await stopLongTasks(page);

  await expect(field).toHaveValue(text);
  await expect(target).toContainText(text);

  return { lat, busy, longs };
}

async function typeSeries(page: Page, seriesNumber: number): Promise<number[]> {
  const samples: Sample[] = [];

  for (let run = 0; run < RUNS; run++) {
    samples.push(await typeName(page, run, seriesNumber === 1 ? 'x' : 'y'));
  }

  return reportMoves('type', seriesNumber, samples);
}

const VARIANTS = [
  { title: 'Editor: 500 nodes and 700 edges', file: BIG_FILE, hasBends: false },
  {
    title: 'Editor: 500 nodes and 700 edges, half with bends',
    file: BIG_BENDS_FILE,
    hasBends: true,
  },
] as const;

for (const variant of VARIANTS) {
  test.describe(variant.title, () => {
    test.beforeEach(async ({ page }) => {
      test.setTimeout(120_000);
      await openBigSheet(page, variant.file);
      await page.waitForTimeout(PAUSE_MS);
      MIDDLE = await visibleNodes(page, RUNS);
      CPU = await openCpu(page);
      MACHINE = await calibrateCpu(page, CPU);
      ZOOM = await zoomOf(page);
    });

    test('dragging one node', async ({ page }) => {
      const start: Places = new Map();
      const verdict = {
        name: 'drag',
        limit: BUSY_LIMIT.drag,
        what: 'main thread during the drag, median, ms',
      };

      await busyVerdict(page, verdict, (seriesNumber) => dragSeries(page, seriesNumber, start));

      await expect(nodes(page)).toHaveCount(BIG_NODES);
      await expect(edges(page)).toHaveCount(BIG_EDGES);
    });

    test('selecting a node and an edge', async ({ page }) => {
      const verdict = {
        name: 'select',
        limit: BUSY_LIMIT.select,
        what: 'main thread while selecting a node and an edge, median, ms',
      };

      await busyVerdict(page, verdict, (seriesNumber) => selectSeries(page, seriesNumber));
    });

    if (variant.hasBends) {
      test('dragging a bend handle of the selected edge', async ({ page }) => {
        const start: Handles = new Map();
        const verdict = {
          name: 'handle-drag',
          limit: BUSY_LIMIT.drag,
          what: 'main thread during the handle drag, median, ms',
        };

        await busyVerdict(page, verdict, (seriesNumber) => handleSeries(page, seriesNumber, start));

        await expect(nodes(page)).toHaveCount(BIG_NODES);
        await expect(edges(page)).toHaveCount(BIG_EDGES);
      });
    }

    test('renaming the selected node in the inspector character by character', async ({ page }) => {
      const verdict = {
        name: 'type',
        limit: BUSY_LIMIT.type,
        what: 'main thread while typing nine characters, median, ms',
      };

      await busyVerdict(page, verdict, (seriesNumber) => typeSeries(page, seriesNumber));
    });
  });
}

/** How many times a drag step on the bent sheet may cost more than on the straight one, by the median of all steps. */
const BENDS_RATIO_LIMIT = 1.5;
/** An even number: the order in a pair alternates and each side goes first as often as the other. */
const PAIRS = 6;
/**
 * In sheet units. x is not below the grid step, so the node moves on every step; a still sheet would set the median.
 */
const STEP = { x: 16, y: 8 } as const;

interface Sheet {
  page: Page;
  cpu: Cpu;
  node: number;
  zoom: number;
}

async function bentNode(page: Page): Promise<{ id: string; bent: number }> {
  const schema = JSON.parse(readFileSync(BIG_BENDS_FILE, 'utf8')) as {
    edges: { id: string; from: { node: string }; to: { node: string } }[];
    layout: { edges: Record<string, { waypoints?: unknown[] }> };
  };
  const bentEdges = schema.edges.filter((edge) => schema.layout.edges[edge.id]?.waypoints?.length);
  let best = { id: '', bent: 0 };

  for (const index of await visibleNodes(page, RUNS)) {
    const id = (await nodes(page).nth(index).getAttribute('data-node-id'))!;
    const bent = bentEdges.filter(
      (bentEdge) => bentEdge.from.node === id || bentEdge.to.node === id,
    ).length;

    if (bent > best.bent) {
      best = { id, bent };
    }
  }

  return best;
}

/** The node is searched by its id, the same in both references. */
async function openSide(page: Page, file: URL, id?: string): Promise<Sheet & { bent: number }> {
  await openBigSheet(page, file);
  await page.waitForTimeout(PAUSE_MS);
  const picked = id === undefined ? await bentNode(page) : { id, bent: 0 };
  const node = await nodes(page).evaluateAll(
    (all, wanted) => all.findIndex((element) => element.getAttribute('data-node-id') === wanted),
    picked.id,
  );

  expect(node, `node ${picked.id} is on the sheet`).toBeGreaterThanOrEqual(0);
  const cpu = await openCpu(page);

  return { page, cpu, node, zoom: await zoomOf(page), bent: picked.bent };
}

/**
 * The drag is undone after release, so every sample of a side does the same work. Returns the main thread time per
 * step.
 */
async function dragSteps({ page, cpu, node, zoom }: Sheet): Promise<number[]> {
  const target = nodes(page).nth(node);
  const { x, y } = await centreOfLocator(nodes(page).nth(node));
  const before = (await target.boundingBox())!;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await nextTwoFrames(page);
  const steps: number[] = [];
  let still = 0;
  let shown = before;

  for (let step = 1; step <= STEPS; step++) {
    const start = await busyMs(cpu.cdp);

    await page.mouse.move(x - step * STEP.x * zoom, y - step * STEP.y * zoom);
    await nextTwoFrames(page);
    steps.push((await busyMs(cpu.cdp)) - start);
    // Outside the measured time: a step on which the node stood still measures a still sheet.
    const next = (await target.boundingBox())!;

    if (next.x === shown.x && next.y === shown.y) {
      still++;
    }

    shown = next;
  }

  // The first moves may be spent on starting the drag.
  expect(still, 'steps on which the node stood still').toBeLessThanOrEqual(1);
  const away = (await target.boundingBox())!;

  expect(Math.hypot(away.x - before.x, away.y - before.y), 'the node moved').toBeGreaterThan(20);
  await page.mouse.up();
  // The undo brings the diagram back, so the next sample of the side runs on the same sheet.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => target.boundingBox(), 'the node is back in place').toEqual(before);
  await nextTwoFrames(page);

  return steps;
}

/** Both sides in turns, the order swapped from pair to pair; the warm-up pair is only listed. */
async function measurePairs(sides: readonly [Sheet, Sheet]) {
  const taken: [number[], number[]] = [[], []];
  const pairs: [number, number][] = [];

  for (let index = 0; index < WARMUP + PAIRS; index++) {
    const pair: [number, number] = [0, 0];

    for (const side of index % 2 === 0 ? ([0, 1] as const) : ([1, 0] as const)) {
      const steps = await dragSteps(sides[side]);

      pair[side] = Math.round(median(steps) * 10) / 10;

      if (index >= WARMUP) {
        taken[side].push(...steps);
      }
    }

    pairs.push(pair);
  }

  return { taken, pairs };
}

test.describe('Editor: edges with bends against straight ones', () => {
  test('dragging a node: a step on the sheet with bends is at most 1.5 steps of the one without', async ({
    browser,
    page,
  }) => {
    test.setTimeout(240_000);
    const other = await browser.newContext({ locale: 'en-US' });
    const bends = await openSide(await other.newPage(), BIG_BENDS_FILE);

    expect(bends.bent, 'the dragged node has edges with bends').toBeGreaterThan(0);
    const id = (await nodes(bends.page).nth(bends.node).getAttribute('data-node-id'))!;
    const straight = await openSide(page, BIG_FILE, id);

    expect(straight.zoom, 'both sheets have the same zoom').toBe(bends.zoom);

    // One calibration for both sheets, so both get the same slowdown.
    const machine = await calibrateCpu(straight.page, straight.cpu);

    await setCpuRate(bends.cpu, straight.cpu.rate);

    const { taken, pairs } = await measurePairs([straight, bends]);

    const [plain, bent] = [median(taken[0]), median(taken[1])];
    const ratio = bent / plain;

    console.log(
      `PERF500 bends-ratio ratio=${ratio.toFixed(3)} limit=${BENDS_RATIO_LIMIT} plain=${plain.toFixed(2)} bends=${bent.toFixed(2)} steps=${taken[0].length}/${taken[1].length} bentEdges=${bends.bent} node=${id} applied=${straight.cpu.rate.toFixed(2)}/${bends.cpu.rate.toFixed(2)} calib=${straight.cpu.calibrated.toFixed(2)} stretch=${machine.stretch.toFixed(2)} pairs=${JSON.stringify(pairs)}`,
    );
    await other.close();
    expect(ratio, 'busy time per step: with bends / without bends').toBeLessThanOrEqual(
      BENDS_RATIO_LIMIT,
    );
  });
});
