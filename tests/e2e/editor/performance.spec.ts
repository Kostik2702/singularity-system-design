import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { dropNode, edges, nodes, numberIn, openEmptySheet, tid } from './support';

test.use({ locale: 'en-US' });

type Stats = { frames: number; mean: number; p95: number; max: number; wall: number };

/** Запускает в странице запись интервалов между кадрами (requestAnimationFrame). */
async function startFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__frames = [];
    w.__run = true;
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push(now - last);
      last = now;
      if (w.__run) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrames(page: Page, wall: number): Promise<Stats> {
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__run = false;
    return w.__frames.slice(1);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const sum = frames.reduce((a, b) => a + b, 0);
  return {
    frames: frames.length,
    mean: sum / Math.max(frames.length, 1),
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    wall,
  };
}

test.describe('Редактор: 100 узлов', () => {
  test('E22, П10: перетаскивание узла и масштаб на 100 узлах без заметных задержек', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openEmptySheet(page, 'Big');
    // масштаб уменьшаем после первого узла: на пустом листе узел падает в точку броска (E4d)
    await dropNode(page, 'service', 60, 50);
    const level = tid(page, 'zoom-level');
    const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
    for (let i = 0; i < 12 && (await numberIn(level)) > 50; i++) await zoomOut.click();
    await expect.poll(() => numberIn(level)).toBeLessThanOrEqual(50);
    await page.waitForTimeout(300);
    // сетка 10x10 из пяти типов узлов: 99 бросков из палитры на листе при масштабе 50%
    const types = ['service', 'client', 'database', 'cache', 'queue'] as const;
    for (let i = 1; i < 100; i++) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      await dropNode(page, types[i % types.length]!, 60 + col * 82, 50 + row * 72);
    }
    await expect(nodes(page)).toHaveCount(100);
    expect(await numberIn(tid(page, 'node-count'))).toBe(100);
    await page.waitForTimeout(300);
    // перетаскивание: самый верхний по порядку узел, 120 движений мыши
    const target = nodes(page).nth(55);
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await startFrames(page);
    const t0 = Date.now();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 150, y - 100, { steps: 120 });
    await page.mouse.up();
    const drag = await stopFrames(page, Date.now() - t0);
    const moved = (await target.boundingBox())!;
    expect(Math.abs(moved.x - box.x) + Math.abs(moved.y - box.y)).toBeGreaterThan(20);

    // масштаб: 40 шагов колеса с Ctrl вперёд (масштаб растёт) и столько же назад
    const z0 = await numberIn(level);
    const c = (await tid(page, 'canvas').boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.keyboard.down('Control');
    await startFrames(page);
    const t1 = Date.now();
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(16);
    }
    const zTop = await numberIn(level);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(16);
    }
    const zoom = await stopFrames(page, Date.now() - t1);
    await page.keyboard.up('Control');
    // контроль, что замеряли именно масштаб: он менялся, и на листе всё ещё 100 узлов
    expect(zTop).toBeGreaterThan(z0);
    await expect(nodes(page)).toHaveCount(100);

    console.log('PERF drag', JSON.stringify(drag), 'zoom', JSON.stringify(zoom), z0, zTop);

    // Пороги. Замер на машине автора: кадр 16.7 мс (60 кадров/с, предел headless), наибольший кадр
    // за три прогона 100 мс (масштаб). Пороги с запасом не меньше x3 (средний и 95-й процентиль: 50 мс,
    // наибольший: 300 мс), чтобы медленная машина CI не мигала, а настоящая просадка
    // (кадр дольше 0,3 с или стабильно ниже 20 кадров/с) ловилась.
    for (const [name, s] of [
      ['перетаскивание', drag],
      ['масштаб', zoom],
    ] as const) {
      expect(s.frames, `${name}: кадры шли`).toBeGreaterThan(20);
      expect(s.mean, `${name}: средний кадр, мс`).toBeLessThan(50);
      expect(s.p95, `${name}: 95-й процентиль, мс`).toBeLessThan(50);
      expect(s.max, `${name}: наибольший кадр, мс`).toBeLessThan(300);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 500 узлов и 700 связей: лист открывается из готового файла-эталона
// ---------------------------------------------------------------------------------------------

const BIG_FILE = new URL('../../fixtures/performance/big-500-700.schema.json', import.meta.url);
const BIG_NODES = 500;
const BIG_EDGES = 700;
const SAMPLES = 5;

/** Хранилище веб-сборки при `?storage=session` лежит в sessionStorage: снимок файлов в base64. */
const SNAPSHOT_KEY = 'ssd.web-storage.v1';

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

/**
 * Эталон подкладывается как файл схемы в снимок хранилища (так же устроено сохранение проекта):
 * проект и первая схема создаются интерфейсом, затем файл схемы заменяется эталоном, страница
 * перезагружается, и схема открывается как обычная, с диска. Код продукта эталон не строит.
 */
async function openBigSheet(page: Page): Promise<void> {
  const reference = readFileSync(BIG_FILE, 'utf8');
  await openEmptySheet(page, 'Big', '/?storage=session');
  const replaced = await page.evaluate(
    ([key, text]) => {
      const snap = JSON.parse(window.sessionStorage.getItem(key)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const toBase64 = (t: string): string => {
        let bin = '';
        for (const b of new TextEncoder().encode(t)) bin += String.fromCharCode(b);
        return btoa(bin);
      };
      let hit = 0;
      for (const item of snap.nodes) {
        if (item.kind !== 'file' || !item.path.endsWith('.json')) continue;
        const parsed = JSON.parse(atob(item.data!)) as { id: string; nodes?: unknown[] };
        if (Array.isArray(parsed.nodes) && parsed.nodes.length === 0) {
          // id схемы остаётся прежним: на него ссылается файл проекта
          const sheet = JSON.parse(text) as { id: string };
          sheet.id = parsed.id;
          item.data = toBase64(JSON.stringify(sheet));
          hit++;
        }
      }
      window.sessionStorage.setItem(key, JSON.stringify(snap));
      return hit;
    },
    [SNAPSHOT_KEY, reference] as const,
  );
  expect(replaced, 'в снимке одна пустая схема: её файл заменён эталоном').toBe(1);
  await page.reload();
  await tid(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(tid(page, 'title-block')).toBeVisible();
  await expect(nodes(page)).toHaveCount(BIG_NODES, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(BIG_EDGES, { timeout: 30_000 });
}

/** Ждёт, пока браузер отрисует результат предыдущего действия: два кадра подряд. */
const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

/** Длинные задачи главного потока (дольше 50 мс) копятся в странице, пока идёт замер. */
async function startLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __obs?: PerformanceObserver };
    w.__long = [];
    w.__obs?.disconnect();
    w.__obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    });
    w.__obs.observe({ type: 'longtask', buffered: false });
  });
}

async function stopLongTasks(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __obs?: PerformanceObserver };
    w.__obs?.takeRecords();
    w.__obs?.disconnect();
    return w.__long;
  });
}

const timed = async (page: Page, act: () => Promise<void>): Promise<number> => {
  const t0 = Date.now();
  await act();
  await settle(page);
  return Date.now() - t0;
};

/**
 * Индексы узлов, которые целиком видны на листе (масштаб 50% показывает только часть схемы),
 * по одному на каждый шаг из видимых: середина листа и вокруг неё.
 */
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
  // не соседние: берём каждый третий ближайший к середине
  const picked = found.filter((_, k) => k % 3 === 0).slice(0, count);
  expect(picked.length, 'на листе видно достаточно узлов для замера').toBe(count);
  return picked;
}

async function centre(page: Page, index: number) {
  const box = (await nodes(page).nth(index).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

let MIDDLE: number[] = [];

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Печатает все числа замера; возвращает сводку для проверок. */
function report(name: string, medians: number[], maxima: number[], longs: number[][]) {
  const longSum = longs.map(sum).map(Math.round);
  const longCount = longs.map((l) => l.length);
  console.log(
    `PERF500 ${name} medians=${JSON.stringify(medians)} maxima=${JSON.stringify(maxima)} longSum=${JSON.stringify(longSum)} longCount=${JSON.stringify(longCount)}`,
  );
  return { medians, maxima, longSum, longCount };
}

test.describe('Редактор: 500 узлов и 700 связей', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(120_000);
    await openBigSheet(page);
    await page.waitForTimeout(500);
    MIDDLE = await visibleNodes(page, SAMPLES);
    // CPU в 4 раза медленнее: работа скриптов страницы растёт, а пол кадра (16,7 мс) остаётся, поэтому
    // лишняя перерисовка отличается от нормы в разы, а не на долю кадра
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  });

  test('перетаскивание одного узла', async ({ page }) => {
    const perMove: number[][] = [];
    const longs: number[][] = [];
    for (let k = 0; k < SAMPLES; k++) {
      const idx = MIDDLE[k]!;
      const target = nodes(page).nth(idx);
      const { x, y } = await centre(page, idx);
      const before = (await target.boundingBox())!;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await settle(page);
      await startLongTasks(page);
      const lat: number[] = [];
      for (let m = 1; m <= 30; m++)
        lat.push(await timed(page, () => page.mouse.move(x - m * 2, y - m)));
      longs.push(await stopLongTasks(page));
      await page.mouse.up();
      const after = (await target.boundingBox())!;
      expect(
        Math.abs(after.x - before.x) + Math.abs(after.y - before.y),
        'узел сдвинулся',
      ).toBeGreaterThan(20);
      perMove.push(lat);
    }
    const r = report(
      'drag',
      perMove.map(median),
      perMove.map((l) => Math.max(...l)),
      longs,
    );
    // Замер (5 прогонов x 5 перетаскиваний, CPU x4): шаг мыши до отрисовки 50-66 мс (3-4 кадра),
    // длинные задачи за перетаскивание 180-270 мс, наибольший шаг 144-316 мс. Без защиты SSD-115:
    // шаг 160-250 мс, длинные задачи 2000-2800 мс. Пороги около x3 от медианы замера.
    expect(median(r.medians), 'шаг перетаскивания до отрисовки, медиана, мс').toBeLessThan(150);
    expect(median(r.longSum), 'длинные задачи за перетаскивание, медиана, мс').toBeLessThan(800);
    expect(Math.max(...r.maxima), 'наибольший шаг, мс').toBeLessThan(1000);
    await expect(nodes(page)).toHaveCount(BIG_NODES);
    await expect(edges(page)).toHaveCount(BIG_EDGES);
  });

  test('выделение узла и связи', async ({ page }) => {
    const nodeMs: number[] = [];
    const edgeMs: number[] = [];
    const longs: number[][] = [];
    for (let k = 0; k < SAMPLES; k++) {
      const idx = MIDDLE[k]!;
      const target = nodes(page).nth(idx);
      const { x, y } = await centre(page, idx);
      await startLongTasks(page);
      nodeMs.push(
        await timed(page, async () => {
          await page.mouse.click(x, y);
          await expect(target).toHaveAttribute('data-selected', 'true');
        }),
      );
      await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'node');
      const row = tid(page, 'inspector-edge-row').first();
      edgeMs.push(
        await timed(page, async () => {
          await row.click();
          await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
        }),
      );
      longs.push(await stopLongTasks(page));
    }
    const r = report(
      'select',
      nodeMs.map((n, i) => n + edgeMs[i]!),
      nodeMs.concat(edgeMs),
      longs,
    );
    // Замер: узел плюс связь вместе 239-545 мс (медиана 300), длинные задачи 110-340 мс (медиана 130).
    // Без защиты SSD-115: длинные задачи 310-650 мс на узел и связь.
    expect(median(r.medians), 'выделение узла и связи, медиана, мс').toBeLessThan(900);
    expect(median(r.longSum), 'длинные задачи при выделении, медиана, мс').toBeLessThan(450);
    expect(Math.max(...r.maxima), 'самое долгое выделение, мс').toBeLessThan(1000);
  });

  test('переименование выделенного узла в инспекторе посимвольно', async ({ page }) => {
    const runs: number[][] = [];
    const longs: number[][] = [];
    for (let k = 0; k < SAMPLES; k++) {
      const idx = MIDDLE[k]!;
      const target = nodes(page).nth(idx);
      const { x, y } = await centre(page, idx);
      await page.mouse.click(x, y);
      await expect(target).toHaveAttribute('data-selected', 'true');
      const field = tid(page, 'inspector-name');
      await field.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Delete');
      await settle(page);
      await startLongTasks(page);
      const lat: number[] = [];
      for (const ch of `Renamed${k}x`) lat.push(await timed(page, () => page.keyboard.type(ch)));
      longs.push(await stopLongTasks(page));
      await expect(field).toHaveValue(`Renamed${k}x`);
      await expect(target).toContainText(`Renamed${k}x`);
      runs.push(lat);
    }
    const r = report(
      'type',
      runs.map(median),
      runs.map((l) => Math.max(...l)),
      longs,
    );
    // Замер: символ до отрисовки 66-83 мс (4-5 кадров при CPU x4), длинных задач почти нет (0-98 мс).
    // Без защиты SSD-115: 165-280 мс на символ и длинная задача почти на каждый из девяти символов.
    expect(median(r.medians), 'символ в инспекторе до отрисовки, медиана, мс').toBeLessThan(150);
    expect(median(r.longSum), 'длинные задачи при вводе, медиана, мс').toBeLessThan(300);
    expect(Math.max(...r.maxima), 'самый долгий символ, мс').toBeLessThan(500);
  });
});
