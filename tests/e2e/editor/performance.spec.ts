import { readFileSync } from 'node:fs';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import {
  busyMs,
  calibrate,
  median,
  pooledMedian,
  settle,
  simSlowdown,
  startLongTasks,
  stopLongTasks,
  sum,
  type Machine,
} from '@tests/fixtures/performance/measure';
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

type Stats = { frames: number; mean: number; p95: number; max: number; wall: number };

/** Запускает в странице запись интервалов между кадрами (requestAnimationFrame). */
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
  const sum = frames.reduce((total, value) => total + value, 0);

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
    await openEmptySheet(page, { project: 'Big' });
    // масштаб уменьшаем после первого узла: на пустом листе узел падает в точку броска (E4d)
    await dropNode(page, 'service', { x: 60, y: 50 });
    const level = byTestId(page, 'zoom-level');
    const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });

    for (let i = 0; i < 12 && (await numberIn(level)) > 50; i++) {
      await zoomOut.click();
    }

    await expect.poll(() => numberIn(level)).toBeLessThanOrEqual(50);
    await page.waitForTimeout(300);
    // сетка 10x10 из пяти типов узлов: 99 бросков из палитры на листе при масштабе 50%
    const types = ['service', 'client', 'database', 'cache', 'queue'] as const;

    for (let i = 1; i < 100; i++) {
      const column = i % 10;
      const row = Math.floor(i / 10);

      await dropNode(page, types[i % types.length]!, { x: 60 + column * 82, y: 50 + row * 72 });
    }

    await expect(nodes(page)).toHaveCount(100);
    expect(await numberIn(byTestId(page, 'node-count'))).toBe(100);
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
    const bounds = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.keyboard.down('Control');
    await startFrames(page);
    const t1 = Date.now();

    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(16);
    }

    const topZoom = await numberIn(level);

    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(16);
    }

    const zoom = await stopFrames(page, Date.now() - t1);

    await page.keyboard.up('Control');
    // контроль, что замеряли именно масштаб: он менялся, и на листе всё ещё 100 узлов
    expect(topZoom).toBeGreaterThan(z0);
    await expect(nodes(page)).toHaveCount(100);

    console.log('PERF drag', JSON.stringify(drag), 'zoom', JSON.stringify(zoom), z0, topZoom);

    // Пороги. Замер на машине автора: кадр 16.7 мс (60 кадров/с, предел headless), наибольший кадр
    // за три прогона 100 мс (масштаб). Пороги с запасом не меньше x3 (средний и 95-й процентиль: 50 мс,
    // наибольший: 300 мс), чтобы медленная машина CI не мигала, а настоящая просадка
    // (кадр дольше 0,3 с или стабильно ниже 20 кадров/с) ловилась.
    for (const [name, stats] of [
      ['перетаскивание', drag],
      ['масштаб', zoom],
    ] as const) {
      expect(stats.frames, `${name}: кадры шли`).toBeGreaterThan(20);
      expect(stats.mean, `${name}: средний кадр, мс`).toBeLessThan(50);
      expect(stats.p95, `${name}: 95-й процентиль, мс`).toBeLessThan(50);
      expect(stats.max, `${name}: наибольший кадр, мс`).toBeLessThan(300);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 500 узлов и 700 связей: лист открывается из готового файла-эталона
// ---------------------------------------------------------------------------------------------

const BIG_FILE = new URL('../../fixtures/performance/big-500-700.schema.json', import.meta.url);
/** Тот же лист, но у каждой второй связи (350 из 700) по 2-4 ручных излома; см. generate-big-sheet-bends.ts. */
const BIG_BENDS_FILE = new URL(
  '../../fixtures/performance/big-500-700-bends.schema.json',
  import.meta.url,
);
/** Шаг сетки листа в его единицах (SNAP_STEP продукта). */
const SNAP_STEP = 12;
const BIG_NODES = 500;
const BIG_EDGES = 700;
const SAMPLES = 5;
/**
 * Первый замер каждого прогона прогревочный (JIT, первые раскладки): на 500 узлах он на 40-60 %
 * выше остальных (SSD-409: 380-490 мс против 250-330) и тянет медиану. Снимается WARMUP + SAMPLES
 * замеров, первый только печатается (warm=...), медиана и проверки идут по последним SAMPLES.
 */
const WARMUP = 1;
const RUNS = WARMUP + SAMPLES;

/**
 * Эталон подкладывается как файл схемы в снимок хранилища (так же устроено сохранение проекта):
 * проект и первая схема создаются интерфейсом, затем файл схемы заменяется эталоном, страница
 * перезагружается, и схема открывается как обычная, с диска. Код продукта эталон не строит.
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
  const t0 = Date.now();

  await act();
  await settle(page);

  return Date.now() - t0;
}

/**
 * Индексы узлов, которые целиком видны на листе (масштаб 50% показывает только часть схемы),
 * по одному на каждый шаг из видимых: середина листа и вокруг неё.
 */
async function visibleNodes(page: Page, count: number): Promise<number[]> {
  const found = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid=canvas]')!.getBoundingClientRect();
    const list = [...document.querySelectorAll('[data-testid=canvas-node]')];
    const centerX = sheet.x + sheet.width / 2;
    const centerY = sheet.y + sheet.height / 2;

    return list
      .map((element, i) => ({ i, rect: element.getBoundingClientRect() }))
      .filter(
        ({ rect }) =>
          rect.x > sheet.x + 40 &&
          rect.right < sheet.right - 40 &&
          rect.y > sheet.y + 40 &&
          rect.bottom < sheet.bottom - 40,
      )
      .sort(
        (left, right) =>
          Math.hypot(left.rect.x - centerX, left.rect.y - centerY) -
          Math.hypot(right.rect.x - centerX, right.rect.y - centerY),
      )
      .map(({ i }) => i);
  });
  // не соседние: берём каждый третий ближайший к середине
  const picked = found.filter((_, index) => index % 3 === 0).slice(0, count);

  expect(picked.length, 'на листе видно достаточно узлов для замера').toBe(count);

  return picked;
}

async function centre(page: Page, index: number) {
  const box = (await nodes(page).nth(index).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Пауза, после которой на листе не осталось отложенной работы: таймер автосохранения (1000 мс,
 * AUTOSAVE_DELAY_MS продукта) и ещё 500 мс. Перед каждой калибровкой, первой и повторной.
 */
const AUTOSAVE_MS = 1000;
const PAUSE_MS = AUTOSAVE_MS + 500;

/**
 * Замедление CPU вкладки: rate — последнее отправленное и подтверждённое CDP значение (у новой сессии 1),
 * calibrated — значение, при котором шёл эталон последней калибровки. Ставит его только setCpuRate.
 */
type Cpu = { cdp: CDPSession; rate: number; previous: number; calibrated: number };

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
 * calibrate (общий модуль) с тем же setCpuRate. Последней она отправляет выбранное замедление, а до
 * того снимает эталон, поэтому значение перед последней отправкой и есть замедление калибровки.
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
 * Точка узла, под которой лежит он сам: середина, а если на неё легла подпись связи или другой узел
 * (так бывает после первой серии, сдвинувшей узлы), то соседняя. Нажатие мимо узла тащило бы лист.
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

  expect(point, `узел ${index} есть за что взять`).not.toBeNull();

  return point!;
}

let MIDDLE: number[] = [];
let CPU: Cpu;
let MACHINE: Machine;
let ZOOM = 1;

/** Текущий масштаб листа из transform .react-flow__viewport (scale последнего значения matrix/scale). */
async function viewportZoom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const element = document.querySelector('.react-flow__viewport') as HTMLElement;

    return new DOMMatrixReadOnly(getComputedStyle(element).transform).a;
  });
}

// ---------------------------------------------------------------------------------------------
// Калибровка скорости машины
// ---------------------------------------------------------------------------------------------

// Главная мера всех трёх проверок: суммарное время задач главного потока страницы за серию
// (CDP Performance, TaskDuration). Она растёт линейно со скоростью CPU, поэтому после калибровки
// не зависит от машины, и у неё нет обрыва: длинная задача считается только от 50 мс, а сумма
// таких задач на медленной машине росла скачком (CI: 681-889 мс при вводе против 0-84 локально).
// Шаг до отрисовки и длинные задачи только печатаются: шаг кратен кадру 16,7 мс (у ввода 4 кадра
// против 11, у перетаскивания 3 против 3-12), и порог с запасом в 1,5 раза по обе стороны не
// проходит; наибольший шаг при поломке (433-631 мс) вообще ниже прежнего порога 1000.
//
// Замер (CPU x4 после калибровки, медиана пяти выборок по трём прогонам, по три прогона с имитацией
// медленной машины x2 и x3 дали те же числа в пределах 6%), мс:
//   серия               здоровый код    поломка (кэш узлов / кэш связей)   порог   запас вниз / вверх
//   перетаскивание      563-664         3753-4140 / 3288-3676              1500    2,3 / 2,2
//   выделение           169-205         602-640 / 595-616                  350     1,7 / 1,7
//   ввод девяти знаков  326-365         1914-2141 / 1755-1867              800     2,2 / 2,2
const BUSY_LIMIT = { drag: 1500, select: 350, type: 800 } as const;

/** Имитация более медленной машины: замедление CPU, включённое ещё до калибровки. */
const SIM = simSlowdown();
const CALIBRATION = { sim: SIM, label: 'PERF500' } as const;

/**
 * Печатает все числа замера; возвращает сводку для проверок. Все массивы по одному элементу на
 * замер (WARMUP + SAMPLES); первый замер печатается отдельно (warm=), в сводку и в проверки не идёт.
 * series= в конце строки: номер серии (1 или 2, см. busyVerdict).
 */
function report(
  name: string,
  series: number,
  allMedians: number[],
  allMaxima: number[],
  allLongs: number[][],
  allBusy: number[],
) {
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
 * Последовательная выборка (SSD-437). Серия из пяти замеров на CI шумит сильнее, чем позволяет
 * запас: SSD-440, 21 попытка CI, здоровая медиана выделения 264 мс на медленных раннерах (эталон от
 * 190 мс, замедление около 1,35) и 301 на быстрых (около 2,2), внутри одной машины 186-399 при
 * пороге 350 и stretch почти всегда 1,00; ложный красный у выделения в 3 записях из 42, у
 * перетаскивания в 1 из 42 (1502 при пороге 1500). Поэтому серия с медианой не ниже порога ещё не
 * вердикт: калибровка повторяется (замедление CPU выставляется заново) и снимается вторая серия с
 * тем же прогревом; вердикт — медиана всех десяти замеров против порога, растянутого на больший
 * stretch двух калибровок. Обе серии печатаются (series=1, series=2) со строкой verdict, так что по
 * логу CI видно, была ли вторая. «Повтор, и достаточно пройти его» отвергнут: регрессия x1,5
 * проходила бы так примерно в трети случаев; здоровый прогон второй серии не делает.
 */
async function busyVerdict(
  page: Page,
  name: string,
  limit: number,
  what: string,
  series: (seriesNumber: number) => Promise<number[]>,
): Promise<void> {
  const t0 = Date.now();
  const first = await series(1);
  const stretch1 = MACHINE.stretch;

  if (median(first) < limit * stretch1) {
    return;
  }

  // вторая серия идёт столько же, сколько первая (при поломке кэша — минуты): время теста растёт на
  // её двойную длительность, чтобы вердикт выносила проверка, а не тайм-аут
  test.info().setTimeout(test.info().timeout + 2 * (Date.now() - t0) + 30_000);
  await page.waitForTimeout(PAUSE_MS);
  MACHINE = await calibrateCpu(page, CPU);
  const second = await series(2);
  const all = [...first, ...second];
  const stretch = Math.max(stretch1, MACHINE.stretch);

  console.log(
    `PERF500 ${name} verdict series=2 median1=${median(first)} median2=${median(second)} median10=${pooledMedian(all)} limit=${Math.round(limit * stretch)}`,
  );
  expect(pooledMedian(all), `${what}, две серии`).toBeLessThan(limit * stretch);
}

const VARIANTS = [
  { title: 'Редактор: 500 узлов и 700 связей', file: BIG_FILE, bends: false },
  {
    title: 'Редактор: 500 узлов и 700 связей, половина с изломами',
    file: BIG_BENDS_FILE,
    bends: true,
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
      ZOOM = await viewportZoom(page);
    });

    test('перетаскивание одного узла', async ({ page }) => {
      // где узлы стояли до первой серии: вторая идёт обратно и обязана вернуть их туда
      const start = new Map<number, { x: number; y: number }>();
      const series = async (seriesNumber: number): Promise<number[]> => {
        const perMove: number[][] = [];
        const longs: number[][] = [];
        const busy: number[] = [];
        const way = seriesNumber === 1 ? -1 : 1;

        for (let run = 0; run < RUNS; run++) {
          const index = MIDDLE[run]!;
          const target = nodes(page).nth(index);
          const { x, y } = await grabPoint(page, index);
          const before = (await target.boundingBox())!;

          if (seriesNumber === 1) {
            start.set(index, before);
          }

          await page.mouse.move(x, y);
          await page.mouse.down();
          await settle(page);
          await startLongTasks(page);
          const b0 = await busyMs(CPU.cdp);
          const lat: number[] = [];

          // путь в единицах листа не зависит от зума: 4×2 ед. за шаг (при 50 % это прежние 2×1 px)
          for (let step = 1; step <= 30; step++) {
            lat.push(
              await timed(page, () =>
                page.mouse.move(x + way * step * 4 * ZOOM, y + way * step * 2 * ZOOM),
              ),
            );
          }

          busy.push((await busyMs(CPU.cdp)) - b0);
          longs.push(await stopLongTasks(page));
          await page.mouse.up();
          const after = (await target.boundingBox())!;

          expect(
            Math.abs(after.x - before.x) + Math.abs(after.y - before.y),
            'узел сдвинулся',
          ).toBeGreaterThan(20);
          perMove.push(lat);
        }

        if (seriesNumber === 2) {
          // эталон стоит не по сетке, а отпущенный узел прилипает к ней: место тем же с точностью до шага
          const grid = SNAP_STEP * ZOOM + 0.5;

          for (const [index, was] of start) {
            const now = (await nodes(page).nth(index).boundingBox())!;
            const off = Math.max(Math.abs(now.x - was.x), Math.abs(now.y - was.y));

            expect(off, `узел ${index} вернулся на место`).toBeLessThanOrEqual(grid);
          }
        }

        return report(
          'drag',
          seriesNumber,
          perMove.map(median),
          perMove.map((list) => Math.max(...list)),
          longs,
          busy,
        ).busy;
      };

      await busyVerdict(
        page,
        'drag',
        BUSY_LIMIT.drag,
        'главный поток за перетаскивание, медиана, мс',
        series,
      );
      await expect(nodes(page)).toHaveCount(BIG_NODES);
      await expect(edges(page)).toHaveCount(BIG_EDGES);
    });

    test('выделение узла и связи', async ({ page }) => {
      const series = async (seriesNumber: number): Promise<number[]> => {
        const nodeMs: number[] = [];
        const edgeMs: number[] = [];
        const longs: number[][] = [];
        const busy: number[] = [];

        for (let run = 0; run < RUNS; run++) {
          const index = MIDDLE[run]!;
          const target = nodes(page).nth(index);
          const { x, y } = await centre(page, index);

          await startLongTasks(page);
          const b0 = await busyMs(CPU.cdp);

          nodeMs.push(
            await timed(page, async () => {
              await page.mouse.click(x, y);
              await expect(target).toHaveAttribute('data-selected', 'true');
            }),
          );
          await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
          const row = byTestId(page, 'inspector-edge-row').first();

          edgeMs.push(
            await timed(page, async () => {
              await row.click();
              await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
            }),
          );
          busy.push((await busyMs(CPU.cdp)) - b0);
          longs.push(await stopLongTasks(page));
        }

        return report(
          'select',
          seriesNumber,
          nodeMs.map((ms, i) => ms + edgeMs[i]!),
          nodeMs.map((ms, i) => Math.max(ms, edgeMs[i]!)),
          longs,
          busy,
        ).busy;
      };

      await busyVerdict(
        page,
        'select',
        BUSY_LIMIT.select,
        'главный поток при выделении узла и связи, медиана, мс',
        series,
      );
    });

    if (variant.bends) {
      test('перетаскивание ручки излома выделенной связи', async ({ page }) => {
        // связи первой серии и где стояли их ручки: вторая тащит те же ручки обратно
        const start = new Map<string, (string | null)[]>();
        const series = async (seriesNumber: number): Promise<number[]> => {
          // чётные связи эталона с изломами (generate-big-sheet-bends.ts): берём целиком видимые
          // рядом с серединой листа, по точке на линии, куда попадает именно эта связь; вторая
          // серия берёт те же связи, но точку ищет заново: первая сдвинула ручки и линии
          const found = await page.evaluate(
            ({ want, only }) => {
              const sheet = document.querySelector('[data-testid=canvas]')!.getBoundingClientRect();
              const centerX = sheet.x + sheet.width / 2;
              const centerY = sheet.y + sheet.height / 2;
              const out: { id: string; x: number; y: number; distance: number }[] = [];

              for (const element of document.querySelectorAll<HTMLElement>(
                '[data-testid=canvas-edge]',
              )) {
                const id = element.dataset.edgeId ?? '';

                if (only.length > 0 ? !only.includes(id) : Number(id.slice(2)) % 2 !== 0) {
                  continue;
                }

                const path = element.querySelector<SVGPathElement>('.react-flow__edge-path');

                if (!path) {
                  continue;
                }

                const matrix = path.getScreenCTM()!;
                const length = path.getTotalLength();
                const margin = only.length > 0 ? 10 : 60;
                const shares = [0.5, 0.4, 0.6, 0.3, 0.7];

                if (only.length > 0) {
                  shares.push(0.2, 0.8, 0.45, 0.55, 0.35, 0.65, 0.1, 0.9);
                }

                for (const share of shares) {
                  const point = path.getPointAtLength(length * share);
                  const x = point.x * matrix.a + point.y * matrix.c + matrix.e;
                  const y = point.x * matrix.b + point.y * matrix.d + matrix.f;

                  if (
                    x < sheet.x + margin ||
                    x > sheet.right - margin ||
                    y < sheet.y + margin ||
                    y > sheet.bottom - margin
                  ) {
                    continue;
                  }

                  const top = document
                    .elementFromPoint(x, y)
                    ?.closest<HTMLElement>('[data-testid=canvas-edge]');

                  if (top?.dataset.edgeId === id) {
                    out.push({ id, x, y, distance: Math.hypot(x - centerX, y - centerY) });
                    break;
                  }
                }
              }

              if (only.length > 0) {
                return only.flatMap((id) => out.filter((entry) => entry.id === id));
              }

              out.sort((left, right) => left.distance - right.distance);

              return out.filter((_, index) => index % 3 === 0).slice(0, want);
            },
            { want: RUNS, only: [...start.keys()] },
          );

          expect(found.length, 'на листе видно достаточно связей с изломами').toBe(RUNS);

          const handles = byTestId(page, 'canvas-waypoint');
          const way = seriesNumber === 1 ? -1 : 1;
          const busy: number[] = [];
          const longs: number[][] = [];
          const perMove: number[][] = [];

          for (const edge of found) {
            await page.mouse.click(edge.x, edge.y);
            await expect(
              page.locator(`[data-testid=canvas-edge][data-edge-id="${edge.id}"]`),
            ).toHaveAttribute('data-selected', 'true');
            const count = await handles.count();

            expect(count, `у связи ${edge.id} от двух до четырёх ручек`).toBeGreaterThanOrEqual(2);
            expect(count).toBeLessThanOrEqual(4);
            const handle = handles.first();
            const places = () =>
              handles.evaluateAll((all) => all.map((element) => element.getAttribute('transform')));

            if (seriesNumber === 1) {
              start.set(edge.id, await places());
            }

            const before = await handle.getAttribute('transform');
            const handleBox = (await handle.boundingBox())!;
            const x = handleBox.x + handleBox.width / 2;
            const y = handleBox.y + handleBox.height / 2;

            await page.mouse.move(x, y);
            await page.mouse.down();
            await settle(page);
            await startLongTasks(page);
            const b0 = await busyMs(CPU.cdp);
            const lat: number[] = [];

            for (let step = 1; step <= 30; step++) {
              lat.push(
                await timed(page, () => page.mouse.move(x + way * step * 2, y + way * step)),
              );
            }

            busy.push((await busyMs(CPU.cdp)) - b0);
            longs.push(await stopLongTasks(page));
            await page.mouse.up();
            expect(await handle.getAttribute('transform'), 'ручка сдвинулась').not.toBe(before);

            if (seriesNumber === 2) {
              const flat = (all: (string | null)[]) =>
                all.flatMap((text) => (text ?? '').match(/-?[\d.]+/g)?.map(Number) ?? []);
              const was = flat(start.get(edge.id)!);
              const now = flat(await places());

              expect(now.length, `у связи ${edge.id} те же ручки`).toBe(was.length);
              const off = Math.max(...now.map((value, i) => Math.abs(value - was[i]!)));

              expect(off, `ручки связи ${edge.id} вернулись на место`).toBeLessThanOrEqual(
                SNAP_STEP,
              );
            }

            perMove.push(lat);
          }

          return report(
            'handle-drag',
            seriesNumber,
            perMove.map(median),
            perMove.map((list) => Math.max(...list)),
            longs,
            busy,
          ).busy;
        };

        await busyVerdict(
          page,
          'handle-drag',
          BUSY_LIMIT.drag,
          'главный поток за перетаскивание ручки, медиана, мс',
          series,
        );
        await expect(nodes(page)).toHaveCount(BIG_NODES);
        await expect(edges(page)).toHaveCount(BIG_EDGES);
      });
    }

    test('переименование выделенного узла в инспекторе посимвольно', async ({ page }) => {
      const series = async (seriesNumber: number): Promise<number[]> => {
        // вторая серия вводит другое имя (…y вместо …x): иначе ввод совпал бы с уже записанным
        const text = (index: number) => `Renamed${index}${seriesNumber === 1 ? 'x' : 'y'}`;
        const runs: number[][] = [];
        const longs: number[][] = [];
        const busy: number[] = [];

        for (let run = 0; run < RUNS; run++) {
          const index = MIDDLE[run]!;
          const target = nodes(page).nth(index);
          const { x, y } = await centre(page, index);

          await page.mouse.click(x, y);
          await expect(target).toHaveAttribute('data-selected', 'true');
          const field = byTestId(page, 'inspector-name');

          await field.click();
          await page.keyboard.press('ControlOrMeta+a');
          await page.keyboard.press('Delete');
          await settle(page);
          await startLongTasks(page);
          const b0 = await busyMs(CPU.cdp);
          const lat: number[] = [];

          for (const char of text(run)) {
            lat.push(await timed(page, () => page.keyboard.type(char)));
          }

          busy.push((await busyMs(CPU.cdp)) - b0);
          longs.push(await stopLongTasks(page));
          await expect(field).toHaveValue(text(run));
          await expect(target).toContainText(text(run));
          runs.push(lat);
        }

        return report(
          'type',
          seriesNumber,
          runs.map(median),
          runs.map((list) => Math.max(...list)),
          longs,
          busy,
        ).busy;
      };

      await busyVerdict(
        page,
        'type',
        BUSY_LIMIT.type,
        'главный поток за ввод девяти знаков, медиана, мс',
        series,
      );
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Изломы против прямых связей: относительный порог в одном прогоне (SSD-204, решение 08.12)
// ---------------------------------------------------------------------------------------------

/**
 * Во сколько раз шаг перетаскивания узла на листе с изломами может быть дороже того же шага на листе
 * без изломов. Мера — занятость главного потока за шаг (TaskDuration), медиана всех шагов стороны.
 */
const BENDS_RATIO_LIMIT = 1.5;
/** Пар замеров после прогревочной: чётное число, порядок в паре меняется, обе стороны по три раза первые. */
const PAIRS = 6;
const STEPS = 30;
/**
 * Шаг пути в единицах листа (по x, по y). По x он не меньше шага сетки, к которой прилипает узел
 * (SNAP_STEP), поэтому узел двигается на каждом шаге. При шаге 4×2 он стоит на месте в двух шагах из
 * трёх, и медиана по шагам меряет неподвижный лист.
 */
const STEP = { x: 16, y: 8 } as const;

type Sheet = { page: Page; cpu: Cpu; node: number; zoom: number };

/** Видимый узел, у которого в эталоне с изломами больше всего связей с изломами, и сколько их. */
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

/** Открывает эталон и готовит вкладку к замеру; узел ищется по id, одинаковому в обоих эталонах. */
async function openSide(page: Page, file: URL, id?: string): Promise<Sheet & { bent: number }> {
  await openBigSheet(page, file);
  await page.waitForTimeout(PAUSE_MS);
  const picked = id === undefined ? await bentNode(page) : { id, bent: 0 };
  const node = await nodes(page).evaluateAll(
    (all, wanted) => all.findIndex((element) => element.getAttribute('data-node-id') === wanted),
    picked.id,
  );

  expect(node, `узел ${picked.id} на листе`).toBeGreaterThanOrEqual(0);
  const cpu = await openCpu(page);

  return { page, cpu, node, zoom: await viewportZoom(page), bent: picked.bent };
}

/**
 * Тот же путь, что в замере «перетаскивание одного узла»; после отпускания перемещение отменяется, поэтому
 * каждый замер стороны делает одну и ту же работу. Возвращает занятость главного потока по шагам, мс.
 */
async function dragSteps({ page, cpu, node, zoom }: Sheet): Promise<number[]> {
  const target = nodes(page).nth(node);
  const { x, y } = await centre(page, node);
  const before = (await target.boundingBox())!;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await settle(page);
  const steps: number[] = [];
  let still = 0;
  let shown = before;

  for (let step = 1; step <= STEPS; step++) {
    const start = await busyMs(cpu.cdp);

    await page.mouse.move(x - step * STEP.x * zoom, y - step * STEP.y * zoom);
    await settle(page);
    steps.push((await busyMs(cpu.cdp)) - start);
    // вне замера: узел сдвинулся на этом шаге, иначе шаг меряет неподвижный лист
    const next = (await target.boundingBox())!;

    if (next.x === shown.x && next.y === shown.y) {
      still++;
    }

    shown = next;
  }

  // первые движения могут уйти на начало перетаскивания
  expect(still, 'шаги, на которых узел стоял').toBeLessThanOrEqual(1);
  const away = (await target.boundingBox())!;

  expect(Math.hypot(away.x - before.x, away.y - before.y), 'узел сдвинулся').toBeGreaterThan(20);
  await page.mouse.up();
  // отмена возвращает файл схемы, каким он был: следующий замер стороны идёт по тому же листу
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => target.boundingBox(), 'узел вернулся на место').toEqual(before);
  await settle(page);

  return steps;
}

test.describe('Редактор: связи с изломами против прямых', () => {
  test('перетаскивание узла: шаг на листе с изломами не больше 1,5 шага без них', async ({
    browser,
    page,
  }) => {
    test.setTimeout(240_000);
    const other = await browser.newContext({ locale: 'en-US' });
    const bends = await openSide(await other.newPage(), BIG_BENDS_FILE);

    expect(bends.bent, 'у перетаскиваемого узла есть связи с изломами').toBeGreaterThan(0);
    const id = (await nodes(bends.page).nth(bends.node).getAttribute('data-node-id'))!;
    const straight = await openSide(page, BIG_FILE, id);

    expect(straight.zoom, 'масштаб обоих листов один').toBe(bends.zoom);

    // одна калибровка на оба листа: второй получает то же замедление
    const machine = await calibrateCpu(straight.page, straight.cpu);

    await setCpuRate(bends.cpu, straight.cpu.rate);

    const sides = [straight, bends] as const;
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

    const [plain, bent] = [median(taken[0]), median(taken[1])];
    const ratio = bent / plain;

    console.log(
      `PERF500 bends-ratio ratio=${ratio.toFixed(3)} limit=${BENDS_RATIO_LIMIT} plain=${plain.toFixed(2)} bends=${bent.toFixed(2)} steps=${taken[0].length}/${taken[1].length} bentEdges=${bends.bent} node=${id} applied=${straight.cpu.rate.toFixed(2)}/${bends.cpu.rate.toFixed(2)} calib=${straight.cpu.calibrated.toFixed(2)} stretch=${machine.stretch.toFixed(2)} pairs=${JSON.stringify(pairs)}`,
    );
    await other.close();
    expect(ratio, 'занятость за шаг: с изломами / без изломов').toBeLessThanOrEqual(
      BENDS_RATIO_LIMIT,
    );
  });
});
