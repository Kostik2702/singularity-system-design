// Общая методика замеров времени в Chromium (SSD-608): калибровка скорости машины и замедление CPU до эталона ×4,
// медианы, busy (TaskDuration CDP), длинные задачи, ожидание кадров. Вынесено из tests/e2e/editor/performance.spec.ts
// (PERF500, SSD-409/437) без изменения чисел и вывода; им же пользуются замеры НФТ контрактов
// (tests/e2e/contracts/support/nfr.ts, architecture.md §5.3).
import type { CDPSession, Page } from '@playwright/test';

/** Замедление CPU, при котором сняты пороги (машина разработчика). */
export const TARGET_RATE = 4;
/** Время эталона на машине разработчика без замедления, мс (медиана пяти замеров). */
export const REFERENCE_MS = 87;
/** Выше этого замедления CPU не поднимаем: на очень быстрой машине замер просто получится легче. */
export const MAX_RATE = 12;

export type Machine = {
  /** время эталона на этой машине (с имитацией, если она включена), мс */
  referenceMs: number;
  /** выбранное по эталону замедление CPU */
  chosen: number;
  /** замедление CPU, выставленное в браузере: имитация x выбранное */
  applied: number;
  /** во сколько раз пороги по времени растянуты: машина медленнее, чем можно скомпенсировать */
  stretch: number;
};

/** Медиана: при чётном числе — верхнее из двух средних (как в PERF500). */
export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);

  return s[Math.floor(s.length / 2)] ?? 0;
};

/** Медиана объединённых серий: при чётном числе замеров — среднее двух средних значений. */
export function pooledMedian(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);

  return s.length % 2 === 0 ? (s[h - 1]! + s[h]!) / 2 : s[h]!;
}

export const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Имитация более медленной машины из `PERF_SIM_SLOWDOWN` (по умолчанию 1); не число ≥ 1 — ошибка. */
export function simSlowdown(): number {
  const sim = Number(process.env.PERF_SIM_SLOWDOWN ?? 1);

  if (!Number.isFinite(sim) || sim < 1) {
    throw new Error('PERF_SIM_SLOWDOWN: число не меньше 1');
  }

  return sim;
}

/**
 * Эталон скорости: синхронная работа страницы (чистый JS и DOM с раскладкой), около 85 мс на
 * машине разработчика. Выполняется в странице, функция самодостаточна.
 */
export function speedProbe(): number {
  const t0 = performance.now();
  let acc = 0;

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

    items.sort((a, b) => a.x - b.x || a.name.localeCompare(b.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;

    for (const it of copy) {
      acc += it.tags.join('|').length + it.name.length;
    }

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

/**
 * Части эталона `speedProbe` по отдельности, только для справочной печати (SSD-966): `js` — объекты, сортировка и
 * JSON, `dom` — 400 блоков и 120 чтений раскладки; раундов и объёма столько же. Выполняется в странице, функция
 * самодостаточна (поэтому повторяет код эталона, а сам эталон не меняется).
 */
export function speedProbeParts(): { js: number; dom: number } {
  let js = 0;
  let dom = 0;
  let acc = 0;

  for (let round = 0; round < 5; round++) {
    const t0 = performance.now();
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

    items.sort((a, b) => a.x - b.x || a.name.localeCompare(b.name));
    const copy = JSON.parse(JSON.stringify(items.slice(0, 4000))) as typeof items;

    for (const it of copy) {
      acc += it.tags.join('|').length + it.name.length;
    }

    const t1 = performance.now();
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
    js += t1 - t0;
    dom += performance.now() - t1;
  }

  return { js: js + (acc < 0 ? 1 : 0), dom };
}

/**
 * Измеряет скорость машины и выбирает замедление CPU так, чтобы эффективная скорость была как у
 * машины разработчика при замедлении x4: на медленной машине замедление меньше, на быстрой больше.
 * Печатает `<label> calibration runs=[…] min=…`. `sim` — имитация медленной машины (замедление до калибровки).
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
  // эталон медленнее цели даже без замедления (chosen = 1): растягиваем пороги на этот остаток
  const stretch = Math.max((chosen * referenceMs) / (TARGET_RATE * REFERENCE_MS), 1);

  console.log(
    `${label} calibration runs=${JSON.stringify(runs.map((r) => Math.round(r)))} min=${Math.round(Math.min(...runs))}`,
  );

  return { referenceMs, chosen, applied, stretch };
}

/** Суммарное время задач главного потока страницы, мс (CDP Performance; нужен `Performance.enable`). */
export async function busyMs(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const task = metrics.find((m) => m.name === 'TaskDuration');

  return (task?.value ?? 0) * 1000;
}

/** Ждёт, пока браузер отрисует результат предыдущего действия: два кадра подряд. */
export const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

/** Длинные задачи главного потока (дольше 50 мс) копятся в странице, пока идёт замер. */
export async function startLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __obs?: PerformanceObserver };

    w.__long = [];
    w.__obs?.disconnect();
    w.__obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.__long.push(e.duration);
      }
    });
    w.__obs.observe({ type: 'longtask', buffered: false });
  });
}

/**
 * Длительности длинных задач (мс) с `startLongTasks`; наблюдение снимается. По умолчанию (`pending: 'drop'`, как
 * в PERF500) записи, ещё не отданные наблюдателю, отбрасываются; `'keep'` добавляет их к результату.
 */
export async function stopLongTasks(
  page: Page,
  pending: 'drop' | 'keep' = 'drop',
): Promise<number[]> {
  return page.evaluate((keep) => {
    const w = window as unknown as { __long: number[]; __obs?: PerformanceObserver };
    const late = w.__obs?.takeRecords() ?? [];

    if (keep) {
      for (const e of late) {
        w.__long.push(e.duration);
      }
    }

    w.__obs?.disconnect();

    return w.__long;
  }, pending === 'keep');
}
