// SSD-608 (CT-T7a): помощники замеров НФТ контрактов для nfr-*.spec.ts (SSD-609 — время, SSD-610 — память, ленивость,
// бандл, экспорт). Методика — architecture.md §5.3; калибровка и медианы — общие с PERF500
// (tests/fixtures/performance/measure.ts). Пара S+C подкладывается тестовой ручкой `window.__SSD_TEST__.putFile`
// в хранилище в памяти БЕЗ `?storage=session` (снимок C больше квоты не пишется, лента SSD-480, SSD-504).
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
  settle,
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

/** Прогревочных замеров перед серией и замеров в серии (§5.3: прогрев плюс медиана пяти). */
export const WARMUP = 1;
export const SAMPLES = 5;

/** CDP-сессия страницы с включённым `Performance` (нужно `busyMs`, `heapBytes`). */
export async function openCdp(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Performance.enable');

  return cdp;
}

/** Итог одного замера `measure`. */
export type Sample = {
  /** от начала действия до двух кадров после его конца, мс */
  ms: number;
  /** сумма TaskDuration за то же окно, мс */
  busy: number;
  /** длительности длинных задач (≥ 50 мс) окна, включая не отданные наблюдателю */
  longs: number[];
  /** самая длинная задача окна, мс; 0 — задач ≥ 50 мс не было */
  longest: number;
};

/**
 * Один замер действия `act`: время до двух кадров после него (`settle`), busy (TaskDuration CDP) и длинные задачи
 * окна. Самая длинная задача видна только от 50 мс (Long Tasks API); меньше — `longest` 0.
 */
export async function measure(
  page: Page,
  cdp: CDPSession,
  act: () => Promise<void>,
): Promise<Sample> {
  await startLongTasks(page);
  const baseline = await busyMs(cdp);
  const t0 = Date.now();

  await act();
  await settle(page);
  const ms = Date.now() - t0;
  const busy = (await busyMs(cdp)) - baseline;
  const longs = await stopLongTasks(page, 'keep');

  return { ms, busy, longs, longest: longs.length === 0 ? 0 : Math.max(...longs) };
}

/**
 * Серия: `WARMUP` прогревочных и `samples` замеров `one(index)` (k — номер замера с 0, прогрев включительно);
 * возвращает прогрев отдельно, `values` — без него.
 */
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

/** Допуск различия замедлений двух серий, при котором их медианы можно объединять (SSD-620). */
export const POOL_TOLERANCE = 0.05;

/** Эталон «ввод» (SSD-966): строк таблицы, ячеек с текстом в строке, прогревочных и замеренных нажатий. */
const REFERENCE_ROWS = 50;
const REFERENCE_CELLS = 20;
const REFERENCE_WARM = 5;
const REFERENCE_PRESSES = 30;

/**
 * Busy настоящих нажатий в поле нейтральной страницы без кода приложения (SSD-966): таблица из полей с подписями,
 * обработчик `input` на каждое нажатие пишет текст в 12 подписей и один раз читает размер. Меряется так же, как
 * ввод в приложении (`typing` в nfr-time-edge200). Заменяет содержимое `page`.
 */
async function typingReference(page: Page, cdp: CDPSession): Promise<number[]> {
  await cdp.send('Performance.enable');
  await page.evaluate(
    ([rows, cells]) => {
      const table = document.createElement('table');

      // без переносов: иначе объём работы скачет в разы, как только таблица перестаёт помещаться в окно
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
        // текст постоянной длины: иначе подписи растут и работа на нажатие дрейфует внутри серии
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

  await settle(page);
  const busy: number[] = [];

  for (let i = 0; i < REFERENCE_PRESSES; i++) {
    await settle(page);
    const baseline = await busyMs(cdp);

    await page.keyboard.type('w');
    await settle(page);
    busy.push((await busyMs(cdp)) - baseline);
  }

  return busy;
}

/**
 * Справочная строка `NFR reference …` (SSD-966): части эталона `speedProbe` (медиана пяти после прогрева) и нажатия
 * эталона «ввод», всё без замедления (только имитация `PERF_SIM_SLOWDOWN`, как при калибровке). Ни на замедление,
 * ни на вердикты не влияет.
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
 * Повторная калибровка на ЧИСТОЙ странице того же браузерного контекста (SSD-620): проба на странице с открытым
 * тяжёлым видом медленнее (114–129 мс против 87–91, SSD-619) и занижает замедление. Новая страница `about:blank`,
 * своя CDP-сессия, `calibrate` на ней, затем выбранное замедление выставляется основной странице (`cdp`);
 * чистая страница закрывается. Возвращает `Machine` с `applied`, уже применённым к `cdp`.
 * В проекте `nfr-prod` на той же чистой странице после калибровки печатается справочная строка (`printReference`).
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

    // до замедления основной страницы: у страниц одного браузера может быть общий процесс отрисовки
    if (test.info().project.name === 'nfr-prod') {
      await printReference(clean, cleanCdp, options.label ?? 'NFR');
    }

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: machine.applied });
    // отдельная строка: по журналу видно, что калибровка шла на чистой странице (SSD-609, находка SSD-629)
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
 * Вердикт по порогу с второй серией (§5.3, коммит b6bd58b; как `busyVerdict` PERF500): медиана первой серии
 * не больше `limit × stretch` — проверка пройдена (порог включительно, SSD-609 S4); иначе повторная калибровка
 * на чистой странице (`calibrateClean`) и вторая серия. Если замедления (`chosen`) обеих калибровок различаются не
 * больше чем на `POOL_TOLERANCE`, вердикт — по объединённой медиане (`pooledMedian`) против порога с большим
 * stretch; иначе серии на одной шкале не сравнить, и вердикт — по второй серии одной против её порога
 * (первая на своём пороге уже не прошла). `series(seriesNumber)` возвращает числа серии n (1 или 2) без прогрева.
 * Печатает строку `<label> <name> verdict …`. Возвращает последнюю калибровку и серии.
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
  const t0 = Date.now();
  const first = await series(1);
  const stretch1 = options.machine.stretch;

  if (median(first) <= limit * stretch1) {
    console.log(
      `${label} ${name} verdict series=1 median=${median(first)} limit=${Math.round(limit * stretch1)}`,
    );
    expect(median(first), what).toBeLessThanOrEqual(limit * stretch1);

    return { machine: options.machine, first, second: null, value: median(first) };
  }

  test.info().setTimeout(test.info().timeout + 2 * (Date.now() - t0) + 30_000);
  const machine = await calibrateClean(page, cdp, { label });
  const second = await series(2);
  const all = [...first, ...second];
  const comparable = Math.abs(machine.chosen / options.machine.chosen - 1) <= POOL_TOLERANCE;
  const stretch = comparable ? Math.max(stretch1, machine.stretch) : machine.stretch;
  const value = comparable ? pooledMedian(all) : median(second);

  console.log(
    `${label} ${name} verdict series=2 median1=${median(first)} median2=${median(second)} pooled=${pooledMedian(all)} limit=${Math.round(limit * stretch)}`,
  );
  console.log(
    `${label} ${name} recalibration chosen1=${options.machine.chosen.toFixed(2)} chosen2=${machine.chosen.toFixed(2)} mode=${comparable ? 'pooled' : 'second-only'}`,
  );
  expect(value, comparable ? `${what}, две серии` : `${what}, вторая серия`).toBeLessThanOrEqual(
    limit * stretch,
  );

  return { machine, first, second, value };
}

/**
 * Ждёт установления (§5.3 «нет задач 500 мс»): окно `windowMs`, за которое busy вырос не больше `epsilonMs`.
 * Не дождался за `timeoutMs` — ошибка (замер в неустановившейся странице не годится).
 */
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

    if ((await busyMs(cdp)) - baseline <= epsilon) {
      return;
    }

    if (Date.now() > deadline) {
      throw new Error(`страница не установилась за ${options.timeoutMs ?? 30_000} мс`);
    }
  }
}

/**
 * Куча (§5.3): установление (`waitQuiet`), `HeapProfiler.collectGarbage` дважды, затем `JSHeapUsedSize`, байт.
 */
export async function heapBytes(cdp: CDPSession): Promise<number> {
  await waitQuiet(cdp);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const used = metrics.find((metric) => metric.name === 'JSHeapUsedSize');

  if (used === undefined) {
    throw new Error('нет JSHeapUsedSize: Performance.enable не вызван?');
  }

  return used.value;
}

/**
 * Минимум кучи из `count` замеров (оператор NFR-22а, n ≥ 16 — решение владельца). `between(index)` вызывается перед
 * k-м замером (k с 0): например, перезагрузка или возврат в состояние. Возвращает минимум и все замеры, байт.
 */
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

/** Счётчики DOM после двух сборок мусора (`Memory.getDOMCounters`): документы, узлы, слушатели. */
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

/** Включает журнал хранилища ручки (`startLog`); до вызова журнал не ведётся. */
export async function startLog(page: Page): Promise<void> {
  await page.evaluate(() => window.__SSD_TEST__!.startLog());
}

/** Журнал хранилища с `startLog` или прошлого `takeLog` (журнал очищается и остаётся включённым). */
export async function takeLog(page: Page): Promise<StorageLogEntry[]> {
  return page.evaluate(() => [...window.__SSD_TEST__!.takeLog()]);
}

/** Итог `putPair`: id созданной схемы и пути файлов в хранилище приложения. */
export type Placed = {
  pair: Pair;
  schemaId: string;
  schemaPath: string;
  contractsPath: string;
  /** журнал хранилища за повторное открытие проекта (после подкладки файлов) */
  openLog: StorageLogEntry[];
};

/**
 * Открывает приложение на хранилище в памяти (адрес `/`, без `?storage=session`), создаёт интерфейсом проект
 * `project` с одной схемой, кладёт поверх её файла S фикстуры (id — созданной схемы) и рядом C (у PERF500 C нет),
 * и открывает проект заново: схема читается с диска (C при открытии не читается), лист показан полностью.
 * Журнал ручки после вызова включён и пуст (путь схемы берётся из него); журнал повторного открытия — `openLog`. Генерация PERF500-C — около секунды.
 */
export async function putPair(
  page: Page,
  fixture: FixtureName,
  options: { project?: string; viewport?: { width: number; height: number } } = {},
): Promise<Placed> {
  const project = options.project ?? 'Big';

  await page.setViewportSize(options.viewport ?? { width: 1440, height: 900 });
  await page.goto('/');
  // ручка появляется, когда платформа веба создана (асинхронно после загрузки)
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
    throw new Error('нет data-schema-id у схемы');
  }

  const written = (await takeLog(page)).filter(
    (entry) =>
      entry.op === 'writeText' &&
      /\/schemas\/[^/]+\.json$/.test(entry.path) &&
      !entry.path.endsWith('.contracts.json'),
  );

  if (written.length !== 1) {
    throw new Error(`запись файла схемы: ${JSON.stringify(written)}`);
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
