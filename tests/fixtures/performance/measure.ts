// The common method of time measurements in Chromium: calibration to a reference machine, medians, busy time, long
// tasks and frame waits. See docs/contracts/architecture.md.
import type { CDPSession, Page } from '@playwright/test';

/** The CPU slowdown the thresholds were taken at, on the developer's machine */
export const TARGET_RATE = 4;
/** Time of the probe on the developer's machine without slowdown, median of five runs */
export const REFERENCE_MS = 87;
/** No higher slowdown: on a very fast machine the measurement just comes out easier */
export const MAX_RATE = 12;

export interface Machine {
  /** Time of the probe on this machine, with the simulation when it is on, ms */
  referenceMs: number;
  chosen: number;
  /** The slowdown set in the browser: simulation times chosen */
  applied: number;
  /** How much the time thresholds are stretched when the machine is slower than can be made up for */
  stretch: number;
}

/** With an even count it takes the upper of the two middle values */
export function median(xs: number[]): number {
  const sorted = [...xs].sort((left, right) => left - right);

  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** With an even count it takes the mean of the two middle values */
export function pooledMedian(xs: number[]): number {
  const sorted = [...xs].sort((left, right) => left - right);
  const height = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0 ? (sorted[height - 1]! + sorted[height]!) / 2 : sorted[height]!;
}

export function sum(xs: number[]): number {
  let total = 0;

  for (const value of xs) {
    total += value;
  }

  return total;
}

/** Simulates a slower machine; a value below 1 is an error */
export function simSlowdown(): number {
  const sim = Number(process.env.PERF_SIM_SLOWDOWN ?? 1);

  if (!Number.isFinite(sim) || sim < 1) {
    throw new Error('PERF_SIM_SLOWDOWN: a number no less than 1');
  }

  return sim;
}

/** Runs inside the page, so the function is self-contained: synchronous work of plain JS and of DOM with layout */
export function speedProbe(): number {
  const startedAt = performance.now();
  let accumulated = 0;

  for (let round = 0; round < 5; round++) {
    const items: { id: number; name: string; x: number; y: number; tags: string[] }[] = [];

    for (let i = 0; i < 12000; i++) {
      items.push({
        id: i,
        name: `node-${(i * 7919) % 10007}`,
        x: (i * 31) % 997,
        y: (i * 17) % 991,
        tags: ['a', 'b', String(i % 13)],
      });
    }

    items.sort((left, right) => left.x - right.x || left.name.localeCompare(right.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;

    for (const it of copy) {
      accumulated += it.tags.join('|').length + it.name.length;
    }

    const box = document.createElement('div');

    box.style.cssText = 'position:fixed;left:-5000px;top:0;width:900px;contain:layout;';
    document.body.appendChild(box);
    const elements: HTMLElement[] = [];

    for (let i = 0; i < 400; i++) {
      const element = document.createElement('div');

      element.style.cssText = `position:absolute;left:${(i % 20) * 40}px;top:${Math.floor(i / 20) * 24}px;padding:2px;border:1px solid #888;`;
      element.textContent = `Service ${i} ${accumulated % 7}`;
      box.appendChild(element);
      elements.push(element);
    }

    for (let index = 0; index < 120; index++) {
      const element = elements[(index * 37) % elements.length]!;

      element.style.width = `${30 + (index % 9)}px`;
      accumulated += element.getBoundingClientRect().width;
    }

    box.remove();
  }

  return performance.now() - startedAt + (accumulated < 0 ? 1 : 0);
}

/**
 * The two parts of speedProbe timed apart, for reference output only. Runs inside the page, so it repeats the code of
 * the probe instead of calling it, and the probe stays unchanged.
 */
export function speedProbeParts(): { script: number; dom: number } {
  let script = 0;
  let dom = 0;
  let accumulated = 0;

  for (let round = 0; round < 5; round++) {
    const scriptStartedAt = performance.now();
    const items: { id: number; name: string; x: number; y: number; tags: string[] }[] = [];

    for (let i = 0; i < 12000; i++) {
      items.push({
        id: i,
        name: `node-${(i * 7919) % 10007}`,
        x: (i * 31) % 997,
        y: (i * 17) % 991,
        tags: ['a', 'b', String(i % 13)],
      });
    }

    items.sort((left, right) => left.x - right.x || left.name.localeCompare(right.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;

    for (const it of copy) {
      accumulated += it.tags.join('|').length + it.name.length;
    }

    const domStartedAt = performance.now();
    const box = document.createElement('div');

    box.style.cssText = 'position:fixed;left:-5000px;top:0;width:900px;contain:layout;';
    document.body.appendChild(box);
    const elements: HTMLElement[] = [];

    for (let i = 0; i < 400; i++) {
      const element = document.createElement('div');

      element.style.cssText = `position:absolute;left:${(i % 20) * 40}px;top:${Math.floor(i / 20) * 24}px;padding:2px;border:1px solid #888;`;
      element.textContent = `Service ${i} ${accumulated % 7}`;
      box.appendChild(element);
      elements.push(element);
    }

    for (let index = 0; index < 120; index++) {
      const element = elements[(index * 37) % elements.length]!;

      element.style.width = `${30 + (index % 9)}px`;
      accumulated += element.getBoundingClientRect().width;
    }

    box.remove();
    script += domStartedAt - scriptStartedAt;
    dom += performance.now() - domStartedAt;
  }

  return { script: script + (accumulated < 0 ? 1 : 0), dom };
}

/**
 * Picks the CPU slowdown that makes this machine as fast as the developer's one at TARGET_RATE, and prints the runs.
 * sim imitates a slow machine: it slows down before the calibration.
 */
export async function calibrate(
  page: Page,
  cdp: CDPSession,
  options: { sim?: number; label?: string } = {},
): Promise<Machine> {
  const sim = options.sim ?? simSlowdown();
  const label = options.label ?? 'NFR';

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: sim });
  await page.evaluate(speedProbe);
  const runs: number[] = [];

  for (let i = 0; i < 5; i++) {
    runs.push(await page.evaluate(speedProbe));
  }

  const referenceMs = median(runs);
  const chosen = Math.min(Math.max((TARGET_RATE * REFERENCE_MS) / referenceMs, 1), MAX_RATE);
  const applied = sim * chosen;

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: applied });
  // Even without slowdown the machine is slower than the target: the thresholds are stretched by the rest
  const stretch = Math.max((chosen * referenceMs) / (TARGET_RATE * REFERENCE_MS), 1);

  console.log(
    `${label} calibration runs=${JSON.stringify(runs.map((run) => Math.round(run)))} min=${Math.round(Math.min(...runs))}`,
  );

  return { referenceMs, chosen, applied, stretch };
}

/** Needs Performance.enable on the session */
export async function busyMs(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const task = metrics.find((metric) => metric.name === 'TaskDuration');

  return (task?.value ?? 0) * 1000;
}

/** Two frames in a row mean the result of the previous action is painted */
export function nextTwoFrames(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

export async function startLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __long: number[]; __observer?: PerformanceObserver };

    testWindow.__long = [];
    testWindow.__observer?.disconnect();

    testWindow.__observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        testWindow.__long.push(entry.duration);
      }
    });

    testWindow.__observer.observe({ type: 'longtask', buffered: false });
  });
}

/** 'drop' loses the entries the observer has not delivered yet, 'keep' adds them to the result */
export async function stopLongTasks(
  page: Page,
  pending: 'drop' | 'keep' = 'drop',
): Promise<number[]> {
  return page.evaluate((shouldKeep) => {
    const testWindow = window as unknown as { __long: number[]; __observer?: PerformanceObserver };
    const late = testWindow.__observer?.takeRecords() ?? [];

    if (shouldKeep) {
      for (const entry of late) {
        testWindow.__long.push(entry.duration);
      }
    }

    testWindow.__observer?.disconnect();

    return testWindow.__long;
  }, pending === 'keep');
}
