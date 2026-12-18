import { execSync } from 'node:child_process';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { perf500Text, buildPerf500C } from '../../fixtures/performance/generate-contracts-s0';
import { openEmptySheet, replaceEmptySheet, SNAPSHOT_KEY, tid } from '../editor/support';

// S0 (SSD-459), замеры 1, 2, 5 и 6 из epic-plan.md «S0. Замер на текущем коде», на нынешнем коде
// продукта: открытие PERF500 и PERF500 с индексом (NFR-18, база NFR-05), одно автосохранение (база
// NFR-21а), куча вида схемы (NFR-22а, методика 5.3), уход с листа: время и куча (Р-01, верхняя граница
// NFR-03а). Продукт не меняется. Спека НЕ сторож: печатает числа (строки «S0 …», «S0RESULT …») и
// проверяет только, что замер был про то, про что заявлен.
// Две схемы (PERF500 «Big A» и PERF500 с индексом `contractCount: 5` «Big B») лежат в одном хранилище
// и открываются по очереди (A, B, A, B…): дрейф машины делится между ними поровну. Файлы схем
// подкладываются снимком sessionStorage, как в performance.spec.ts: схемы по 0,1-0,2 МБ в квоту
// входят; текст C в этой спеке не участвует (он в s0-contracts-text.spec.ts и живёт только в странице).
// Калибровка и методика — копия performance.spec.ts:140-147, 258-363, 405-440.

test.use({ locale: 'en-US' });

const BIG_NODES = 500;
const BIG_EDGES = 700;
const WARMUP = 1;
const SAMPLES = 5;
const RUNS = WARMUP + SAMPLES;
const TARGET_RATE = 4;
const REFERENCE_MS = 87;
const MAX_RATE = 12;
/** Порог-развилка Р-01: размонтирование листа при ×4 дольше 120 мс — разносить по задачам, мс. */
const FORK_LEAVE_MS = 120;
/** Порог NFR-18: открытие с индексом не больше +15 % к PERF500. */
const NFR18_RATIO = 1.15;
/** NFR-22а: куча вида схемы с индексом минус без индекса, МБ. */
const NFR22A_MB = 0.5;
/** Пар «A, B» в замере кучи: каждая — две перезагрузки страницы. */
const HEAP_PAIRS = 8;
/** Первая пара «A, B» — холостая: список после первой перезагрузки 7-8 МБ вместо 13, лист на 1-6 МБ ниже. */
const HEAP_WARM_PAIRS = 1;

const SIM = Number(process.env.PERF_SIM_SLOWDOWN ?? 1);
if (!Number.isFinite(SIM) || SIM < 1) throw new Error('PERF_SIM_SLOWDOWN: число не меньше 1');

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
/** Настоящая медиана: при чётном числе — среднее двух средних (для замеров, где число выборок чётное). */
const trueMedian = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[h - 1]! + s[h]!) / 2 : s[h]!;
};
const r1 = (x: number): number => Math.round(x * 10) / 10;

type Machine = { referenceMs: number; chosen: number; applied: number; stretch: number };

function speedProbe(): number {
  const t0 = performance.now();
  let acc = 0;
  for (let round = 0; round < 5; round++) {
    const items: { id: number; name: string; x: number; y: number; tags: string[] }[] = [];
    for (let i = 0; i < 12000; i++)
      items.push({
        id: i,
        name: `node-${(i * 7919) % 10007}`,
        x: (i * 31) % 997,
        y: (i * 17) % 991,
        tags: ['a', 'b', String(i % 13)],
      });
    items.sort((a, b) => a.x - b.x || a.name.localeCompare(b.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;
    for (const it of copy) acc += it.tags.join('|').length + it.name.length;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-5000px;top:0;width:900px;contain:layout;';
    document.body.appendChild(box);
    const els: HTMLElement[] = [];
    for (let i = 0; i < 400; i++) {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:${(i % 20) * 40}px;top:${Math.floor(i / 20) * 24}px;padding:2px;border:1px solid #888;`;
      el.textContent = `Service ${i} ${acc % 7}`;
      box.appendChild(el);
      els.push(el);
    }
    for (let r = 0; r < 120; r++) {
      const el = els[(r * 37) % els.length]!;
      el.style.width = `${30 + (r % 9)}px`;
      acc += el.getBoundingClientRect().width;
    }
    box.remove();
  }
  return performance.now() - t0 + (acc < 0 ? 1 : 0);
}

async function calibrate(page: Page, cdp: CDPSession, rate = TARGET_RATE): Promise<Machine> {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SIM });
  await page.evaluate(speedProbe);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) runs.push(await page.evaluate(speedProbe));
  const referenceMs = median(runs);
  const chosen = Math.min(Math.max((rate * REFERENCE_MS) / referenceMs, 1), MAX_RATE);
  const applied = SIM * chosen;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: applied });
  const stretch = Math.max((chosen * referenceMs) / (rate * REFERENCE_MS), 1);
  console.log(
    `S0 calibration runs=${JSON.stringify(runs.map((r) => Math.round(r)))} ref=${Math.round(referenceMs)}ms chosen=${chosen.toFixed(2)} applied=${applied.toFixed(2)} stretch=${stretch.toFixed(2)}`,
  );
  return { referenceMs, chosen, applied, stretch };
}

/** Нагрузка машины рядом с серией: параллельно работают другие прогоны, цифры без неё не читаются. */
function machineLoad(tag: string): void {
  const sh = (cmd: string): string => execSync(cmd, { encoding: 'utf8' }).trim();
  console.log(`S0LOAD ${tag} | ${sh('uptime')}`);
  console.log(
    `S0LOAD ${tag} top5 | ${sh('ps -Ao pcpu,comm -r | head -6 | tail -5').replace(/\s*\n\s*/g, ' ; ')}`,
  );
}

const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

type Win = Window & { __long?: number[]; __obs?: PerformanceObserver };

async function startLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.__long = [];
    w.__obs?.disconnect();
    w.__obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long!.push(e.duration);
    });
    w.__obs.observe({ type: 'longtask', buffered: false });
  });
}

async function stopLongTasks(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const w = window as unknown as Win;
    w.__obs?.takeRecords();
    w.__obs?.disconnect();
    return w.__long ?? [];
  });
}

/** Суммарное время задач главного потока страницы, мс (CDP Performance). */
async function busyMs(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return (metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0) * 1000;
}

async function heapMb(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  return (metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576;
}

/** Страница «установилась»: за 500 мс главный поток не выполнил и 5 мс задач (методика 5.3). */
async function idle(page: Page, cdp: CDPSession): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const b0 = await busyMs(cdp);
    await page.waitForTimeout(500);
    if ((await busyMs(cdp)) - b0 < 5) return;
  }
  throw new Error('страница не установилась за 20 с');
}

type Variant = { key: 'A' | 'B'; project: string; what: string };
const A: Variant = { key: 'A', project: 'Big A', what: 'PERF500' };
const B: Variant = { key: 'B', project: 'Big B', what: 'PERF500 с индексом contractCount' };

/**
 * В хранилище два проекта. Файл схемы подменяется снимком sessionStorage и страница перезагружается
 * (replaceEmptySheet: живое хранилище приложения перезаписало бы снимок), поэтому «Big A» заменяется и
 * страница перезагружается до создания «Big B».
 */
async function setup(page: Page): Promise<void> {
  const { schema } = buildPerf500C();
  await openEmptySheet(page, A.project, '/?storage=session');
  await replaceEmptySheet(page, perf500Text());
  await page.reload();
  await expect(tid(page, 'create-project')).toBeVisible();
  await tid(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(B.project);
  await page.keyboard.press('Enter');
  await expect(tid(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await tid(page, 'create-first-schema').click();
  await expect(tid(page, 'title-block')).toBeVisible();
  await replaceEmptySheet(page, schema);
  await page.reload();
  await expect(tid(page, 'project-row')).toHaveCount(2);
}

type Timing = { ms: number; busy: number; longest: number };

/**
 * Открытие: от щелчка по строке проекта до 500 узлов и 700 связей на листе плюс два кадра. Щелчок и
 * ожидание идут внутри страницы: без накладных расходов на связь Playwright и на проверки
 * «кликабельности» (в performance.spec.ts время берётся снаружи, `timed`).
 */
async function openProject(
  page: Page,
  cdp: CDPSession,
  v: Variant,
  nodes = BIG_NODES,
  edges = BIG_EDGES,
): Promise<Timing> {
  await startLongTasks(page);
  const b0 = await busyMs(cdp);
  const ms = await page.evaluate(
    ([name, n, e]) =>
      new Promise<number>((resolve, reject) => {
        const row = [...document.querySelectorAll<HTMLElement>('[data-testid=project-row]')].find(
          (el) => el.textContent?.includes(name as string),
        );
        if (!row) return reject(new Error(`нет строки проекта ${name}`));
        const t0 = performance.now();
        row.click();
        const poll = (): void => {
          if (performance.now() - t0 > 60_000) return reject(new Error('лист не открылся'));
          const ready =
            document.querySelectorAll('[data-testid=canvas-node]').length === n &&
            document.querySelectorAll('[data-testid=canvas-edge]').length === e;
          if (!ready) return void requestAnimationFrame(poll);
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
        };
        requestAnimationFrame(poll);
      }),
    [v.project, nodes, edges] as const,
  );
  const busy = (await busyMs(cdp)) - b0;
  const longs = await stopLongTasks(page);
  return { ms, busy, longest: Math.max(0, ...longs) };
}

/** Уход с листа: от щелчка «к проектам» до списка проектов без листа плюс два кадра. */
async function leaveSheet(page: Page, cdp: CDPSession): Promise<Timing> {
  await startLongTasks(page);
  const b0 = await busyMs(cdp);
  const ms = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const back = document.querySelector<HTMLElement>('[data-testid=btn-back]');
        if (!back) return reject(new Error('нет кнопки «к проектам»'));
        const t0 = performance.now();
        back.click();
        const poll = (): void => {
          if (performance.now() - t0 > 30_000) return reject(new Error('список не показан'));
          const gone = document.querySelector('[data-testid=canvas]') === null;
          const listed = document.querySelector('[data-testid=create-project]') !== null;
          if (!(gone && listed)) return void requestAnimationFrame(poll);
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
        };
        requestAnimationFrame(poll);
      }),
  );
  const busy = (await busyMs(cdp)) - b0;
  const longs = await stopLongTasks(page);
  return { ms, busy, longest: Math.max(0, ...longs) };
}

/** Индексы узлов, целиком видимых на листе, ближайшие к середине, не соседние (performance.spec.ts:210). */
async function visibleNodes(page: Page, count: number): Promise<number[]> {
  const found = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid=canvas]')!.getBoundingClientRect();
    const list = [...document.querySelectorAll('[data-testid=canvas-node]')];
    const cx = sheet.x + sheet.width / 2;
    const cy = sheet.y + sheet.height / 2;
    return list
      .map((el, i) => ({ i, r: el.getBoundingClientRect() }))
      .filter(
        ({ r }) =>
          r.x > sheet.x + 40 &&
          r.right < sheet.right - 40 &&
          r.y > sheet.y + 40 &&
          r.bottom < sheet.bottom - 40,
      )
      .sort((a, b) => Math.hypot(a.r.x - cx, a.r.y - cy) - Math.hypot(b.r.x - cx, b.r.y - cy))
      .map(({ i }) => i);
  });
  const picked = found.filter((_, k) => k % 3 === 0).slice(0, count);
  expect(picked.length, 'на листе видно достаточно узлов').toBe(count);
  return picked;
}

let CDP: CDPSession;
let MACHINE: Machine;

test.describe('S0: лист PERF500 и PERF500 с индексом', () => {
  test.skip(process.env.PERF_S0 !== '1', 'замер S0: запуск с PERF_S0=1');

  test.beforeEach(async ({ page }) => {
    test.setTimeout(420_000);
    await setup(page);
    CDP = await page.context().newCDPSession(page);
    await CDP.send('Performance.enable');
    await CDP.send('HeapProfiler.enable');
    await page.waitForTimeout(500);
  });

  test('открытие и уход с листа: A и B по очереди при ×4 (NFR-18, NFR-05, Р-01)', async ({
    page,
  }) => {
    MACHINE = await calibrate(page, CDP);
    const run = async (n: number) => {
      machineLoad(`before open-leave series=${n}`);
      const rows: Record<'A' | 'B', { open: Timing[]; leave: Timing[] }> = {
        A: { open: [], leave: [] },
        B: { open: [], leave: [] },
      };
      for (let k = 0; k < RUNS; k++) {
        for (const v of [A, B]) {
          const open = await openProject(page, CDP, v);
          await page.waitForTimeout(300);
          const leave = await leaveSheet(page, CDP);
          await page.waitForTimeout(300);
          rows[v.key].open.push(open);
          rows[v.key].leave.push(leave);
        }
      }
      machineLoad(`after open-leave series=${n}`);
      for (const v of [A, B]) {
        const o = rows[v.key].open;
        const l = rows[v.key].leave;
        const keep = <T>(xs: T[]): T[] => xs.slice(WARMUP);
        console.log(
          `S0 open ${v.what} series=${n} applied=${MACHINE.applied.toFixed(2)} stretch=${MACHINE.stretch.toFixed(2)} warm=${Math.round(o[0]!.ms)} samples=${JSON.stringify(keep(o).map((t) => Math.round(t.ms)))} median=${Math.round(median(keep(o).map((t) => t.ms)))} busy=${JSON.stringify(keep(o).map((t) => Math.round(t.busy)))} longest=${JSON.stringify(keep(o).map((t) => Math.round(t.longest)))}`,
        );
        console.log(
          `S0 leave ${v.what} series=${n} warm=${Math.round(l[0]!.ms)} wall=${JSON.stringify(keep(l).map((t) => Math.round(t.ms)))} wallMedian=${Math.round(median(keep(l).map((t) => t.ms)))} busy=${JSON.stringify(keep(l).map((t) => Math.round(t.busy)))} busyMedian=${Math.round(median(keep(l).map((t) => t.busy)))} longestTask=${JSON.stringify(keep(l).map((t) => Math.round(t.longest)))} longestTaskMedian=${Math.round(median(keep(l).map((t) => t.longest)))}`,
        );
      }
      return rows;
    };

    const first = await run(1);
    const ratio1 =
      median(first.B.open.slice(WARMUP).map((t) => t.ms)) /
      median(first.A.open.slice(WARMUP).map((t) => t.ms));
    const leave1 = median(first.A.leave.slice(WARMUP).map((t) => t.longest));
    let all: typeof first;
    let series = 1;
    // Вторая серия, если открытие с индексом в пределах 25 % от порога +15 % или уход близок к 120 мс.
    const nearOpen = Math.abs(ratio1 - NFR18_RATIO) <= (NFR18_RATIO - 1) * 0.25 + 0.05;
    const nearLeave = leave1 >= FORK_LEAVE_MS * 0.75;
    if (nearOpen || nearLeave || ratio1 > 1.05) {
      MACHINE = await calibrate(page, CDP);
      const second = await run(2);
      all = {
        A: {
          open: [...first.A.open.slice(WARMUP), ...second.A.open.slice(WARMUP)],
          leave: [...first.A.leave.slice(WARMUP), ...second.A.leave.slice(WARMUP)],
        },
        B: {
          open: [...first.B.open.slice(WARMUP), ...second.B.open.slice(WARMUP)],
          leave: [...first.B.leave.slice(WARMUP), ...second.B.leave.slice(WARMUP)],
        },
      };
      series = 2;
    } else {
      all = {
        A: { open: first.A.open.slice(WARMUP), leave: first.A.leave.slice(WARMUP) },
        B: { open: first.B.open.slice(WARMUP), leave: first.B.leave.slice(WARMUP) },
      };
    }
    const mOpenA = trueMedian(all.A.open.map((t) => t.ms));
    const mOpenB = trueMedian(all.B.open.map((t) => t.ms));
    const ratio = mOpenB / mOpenA;
    const leaveTask = trueMedian(all.A.leave.map((t) => t.longest));
    const leaveWall = trueMedian(all.A.leave.map((t) => t.ms));
    const leaveBusy = trueMedian(all.A.leave.map((t) => t.busy));
    const nearLeaveFinal =
      Math.abs(Math.max(leaveTask, leaveBusy) - FORK_LEAVE_MS) <= FORK_LEAVE_MS * 0.25;
    console.log(
      `S0RESULT ${JSON.stringify({
        name: 'open',
        series,
        openA: Math.round(mOpenA),
        openB: Math.round(mOpenB),
        ratioBoverA: Math.round(ratio * 1000) / 1000,
        nfr18Limit: NFR18_RATIO,
        near: Math.abs(ratio - NFR18_RATIO) <= (NFR18_RATIO - 1) * 0.25,
      })}`,
    );
    console.log(
      `S0RESULT ${JSON.stringify({
        name: 'leave-sheet',
        series,
        fork: FORK_LEAVE_MS,
        wallMedianA: Math.round(leaveWall),
        busyMedianA: Math.round(leaveBusy),
        longestTaskMedianA: Math.round(leaveTask),
        wallMedianB: Math.round(trueMedian(all.B.leave.map((t) => t.ms))),
        near: nearLeaveFinal,
        note: nearLeaveFinal ? 'близко к порогу — лиду перемерить в тишине' : '',
      })}`,
    );
    // Сверка замера с тем, что он описывает: лист закрыт, список на месте, после ухода снова открывается.
    await expect(tid(page, 'create-project')).toBeVisible();
    expect(mOpenA, 'открытие сняло ненулевое время').toBeGreaterThan(0);
  });

  test('одно автосохранение при ×4: A и B по очереди (база NFR-21а)', async ({ page }) => {
    MACHINE = await calibrate(page, CDP);
    const run = async (n: number) => {
      machineLoad(`before autosave series=${n}`);
      const rows: Record<'A' | 'B', Array<Timing & { wall: number; states: string }>> = {
        A: [],
        B: [],
      };
      for (let k = 0; k < RUNS; k++) {
        for (const v of [A, B]) {
          await openProject(page, CDP, v);
          await page.waitForTimeout(500);
          const idx = (await visibleNodes(page, RUNS))[k]!;
          const box = (await tid(page, 'canvas-node').nth(idx).boundingBox())!;
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x - 60, y - 30, { steps: 10 });
          await page.mouse.up();
          await settle(page);
          // окно записи: с момента, когда правка закончена и ждёт автосохранения, до «Сохранено»
          const state = await tid(page, 'save-status').getAttribute('data-state');
          expect(['dirty', 'saving'], 'правка ждёт автосохранения').toContain(state);
          await startLongTasks(page);
          const b0 = await busyMs(CDP);
          const t0 = Date.now();
          await page.waitForFunction(
            () =>
              document.querySelector('[data-testid=save-status]')?.getAttribute('data-state') ===
              'saved',
            undefined,
            { polling: 'raf', timeout: 30_000 },
          );
          const wall = Date.now() - t0;
          const busy = (await busyMs(CDP)) - b0;
          const longs = await stopLongTasks(page);
          rows[v.key].push({
            ms: wall,
            wall,
            busy,
            longest: Math.max(0, ...longs),
            states: String(state),
          });
          await leaveSheet(page, CDP);
          await page.waitForTimeout(300);
        }
      }
      machineLoad(`after autosave series=${n}`);
      for (const v of [A, B]) {
        const kept = rows[v.key].slice(WARMUP);
        console.log(
          `S0 autosave ${v.what} series=${n} applied=${MACHINE.applied.toFixed(2)} warm=${JSON.stringify({ busy: Math.round(rows[v.key][0]!.busy), longest: Math.round(rows[v.key][0]!.longest) })} busy=${JSON.stringify(kept.map((t) => Math.round(t.busy)))} busyMedian=${Math.round(median(kept.map((t) => t.busy)))} longest=${JSON.stringify(kept.map((t) => Math.round(t.longest)))} longestMedian=${Math.round(median(kept.map((t) => t.longest)))} wallIncl1sDebounce=${JSON.stringify(kept.map((t) => t.wall))}`,
        );
      }
      return rows;
    };
    const rows = await run(1);
    // Контроль: то же окно после той же правки, но автосохранение выключено. Если самая длинная задача
    // окна остаётся — это не запись, а то, что идёт после правки в любом случае.
    const control: Timing[] = [];
    for (let k = 0; k < RUNS; k++) {
      await openProject(page, CDP, A);
      await page.waitForTimeout(500);
      const sw = tid(page, 'autosave-switch');
      if ((await sw.getAttribute('aria-checked')) !== 'false') await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', 'false');
      const idx = (await visibleNodes(page, RUNS))[k]!;
      const box = (await tid(page, 'canvas-node').nth(idx).boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 60, y - 30, { steps: 10 });
      await page.mouse.up();
      await settle(page);
      await expect(tid(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
      await startLongTasks(page);
      const b0 = await busyMs(CDP);
      await page.waitForTimeout(1500);
      const busy = (await busyMs(CDP)) - b0;
      const longs = await stopLongTasks(page);
      control.push({ ms: 1500, busy, longest: Math.max(0, ...longs) });
      await expect(tid(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
      await tid(page, 'btn-save').click();
      await expect(tid(page, 'save-status')).toHaveAttribute('data-state', 'saved');
      await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', 'true');
      await leaveSheet(page, CDP);
    }
    console.log(
      `S0 autosave-control (автосохранение выключено, окно 1,5 с) PERF500 busy=${JSON.stringify(control.slice(WARMUP).map((t) => Math.round(t.busy)))} longest=${JSON.stringify(control.slice(WARMUP).map((t) => Math.round(t.longest)))}`,
    );
    const busyA = median(rows.A.slice(WARMUP).map((t) => t.busy));
    const busyB = median(rows.B.slice(WARMUP).map((t) => t.busy));
    // Снимок sessionStorage — часть записи в этом режиме: его цену оцениваем отдельно тем же значением.
    const snapshot = await page.evaluate(
      ([key]) => {
        const v = window.sessionStorage.getItem(key!)!;
        const ts: number[] = [];
        for (let i = 0; i < 7; i++) {
          const t0 = performance.now();
          window.sessionStorage.setItem('ssd.s0.probe', v);
          ts.push(performance.now() - t0);
        }
        window.sessionStorage.removeItem('ssd.s0.probe');
        ts.sort((a, b) => a - b);
        return { chars: v.length, medianMs: ts[3]! };
      },
      [SNAPSHOT_KEY] as const,
    );
    console.log(
      `S0RESULT ${JSON.stringify({
        name: 'autosave',
        busyMedianA: Math.round(busyA),
        busyMedianB: Math.round(busyB),
        longestMedianA: Math.round(median(rows.A.slice(WARMUP).map((t) => t.longest))),
        longestMedianB: Math.round(median(rows.B.slice(WARMUP).map((t) => t.longest))),
        controlNoSaveBusyMedian: Math.round(median(control.slice(WARMUP).map((t) => t.busy))),
        controlNoSaveLongestMedian: Math.round(median(control.slice(WARMUP).map((t) => t.longest))),
        snapshotSetItemMs: r1(snapshot.medianMs),
        snapshotChars: snapshot.chars,
      })}`,
    );
    expect(busyA, 'окно записи не пусто').toBeGreaterThan(0);
  });

  test('куча вида схемы и после ухода с листа: A и B, перезагрузка на каждый замер (NFR-22а, NFR-03а)', async ({
    page,
  }) => {
    // время здесь не меряется: замедление CPU не нужно
    await CDP.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    type Sample = { list: number; sheet: number; left: number; domSheet: number; domLeft: number };
    const samples: Record<'A' | 'B', Sample[]> = { A: [], B: [] };
    machineLoad('before heap');
    for (let k = 0; k < HEAP_WARM_PAIRS + HEAP_PAIRS; k++) {
      // порядок в паре чередуется (A,B / B,A): дрейф между перезагрузками делится поровну
      const order = k % 2 === 0 ? [A, B] : [B, A];
      for (const v of order) {
        await page.reload();
        await expect(tid(page, 'create-project')).toBeVisible();
        await idle(page, CDP);
        const list = await heapMb(CDP);
        await openProject(page, CDP, v);
        await idle(page, CDP);
        const sheet = await heapMb(CDP);
        const domSheet = (await CDP.send('Memory.getDOMCounters')).nodes;
        await leaveSheet(page, CDP);
        await idle(page, CDP);
        const left = await heapMb(CDP);
        const domLeft = (await CDP.send('Memory.getDOMCounters')).nodes;
        samples[v.key].push({ list, sheet, left, domSheet, domLeft });
      }
    }
    machineLoad('after heap');
    const col = (key: 'A' | 'B', f: keyof Sample): number[] =>
      samples[key].slice(HEAP_WARM_PAIRS).map((s) => s[f]);
    console.log(
      `S0 heap warm-up pair (не в числах): A sheet=${r1(samples.A[0]!.sheet)} list=${r1(samples.A[0]!.list)}; B sheet=${r1(samples.B[0]!.sheet)} list=${r1(samples.B[0]!.list)}`,
    );
    const range = (xs: number[]): number => Math.max(...xs) - Math.min(...xs);
    for (const v of [A, B]) {
      console.log(
        `S0 heap ${v.what} listMB=${JSON.stringify(col(v.key, 'list').map(r1))} sheetMB=${JSON.stringify(col(v.key, 'sheet').map((x) => Math.round(x * 100) / 100))} afterLeaveMB=${JSON.stringify(col(v.key, 'left').map(r1))} domNodesSheet=${JSON.stringify(col(v.key, 'domSheet'))} domNodesAfterLeave=${JSON.stringify(col(v.key, 'domLeft'))}`,
      );
    }
    const mA = trueMedian(col('A', 'sheet'));
    const mB = trueMedian(col('B', 'sheet'));
    const delta = mB - mA;
    // шум замера: разброс одного и того же состояния между перезагрузками (A−A и B−B)
    const noise = Math.max(range(col('A', 'sheet')), range(col('B', 'sheet')));
    // верхняя граница NFR-03а: куча без листа (после ухода) против кучи вида схемы
    const sheetOverList = trueMedian(col('A', 'sheet')) - trueMedian(col('A', 'left'));
    const leftA = trueMedian(col('A', 'left'));
    const result = {
      name: 'heap',
      sheetMB_A: r1(mA),
      sheetMB_B: r1(mB),
      deltaBminusA_MB: Math.round(delta * 1000) / 1000,
      noiseRangeMB: Math.round(noise * 1000) / 1000,
      nfr22aLimitMB: NFR22A_MB,
      afterLeaveMB_A: r1(leftA),
      listBeforeOpenMB_A: r1(trueMedian(col('A', 'list'))),
      sheetOverLeftMB_A: r1(sheetOverList),
      leftOverSheetRatio_A: Math.round((leftA / mA) * 1000) / 1000,
      room70pctMB_A: r1(0.7 * mA - leftA),
    };
    console.log(`S0RESULT ${JSON.stringify(result)}`);
    expect(mA, 'кучи сняты').toBeGreaterThan(1);
    expect(samples.A.length).toBe(HEAP_WARM_PAIRS + HEAP_PAIRS);
    expect(samples.B.length).toBe(HEAP_WARM_PAIRS + HEAP_PAIRS);
  });
});
