// SSD-610 (CT-T7c): пороги кучи вида схемы и вида контрактов — NFR-22 (а, б, в), NFR-03 (а, б, в, г), S-01.13
// (architecture.md §5.1 колонка «Под Б», §5.3 «Куча», «DOM и утечки»; requirements.md S-20.2, S-20.6, S-20.7, S-01.13).
// Куча — `heapBytes` (установление, `HeapProfiler.collectGarbage` ×2, `JSHeapUsedSize`). Оператор NFR-22 — минимум из
// ≥ 16 замеров на вариант (решение владельца 2026-12-18): между замерами вид схемы открывается заново (режимы кучи
// 53/57/59/60 МБ — это разные открытия, docs/measurements/contracts-s0.md §3.5).
// База PERF500 подкладывается с ТЕМИ ЖЕ байтами C PERF500-C по тому же пути (лента SSD-610, лид 2026-12-19): в веб-режиме
// C лежит в MemoryStorage страницы, а в приложении — на диске; S базы без индекса, продукт C не читает (проверяется
// журналом). Разница без выравнивания печатается для сведения. Порог NFR-03б/22в — 1,5 × Pair.compactBytes.
// Текст файла контрактов — внешняя строка (TextDecoder), в `JSHeapUsedSize` она не входит. Её в NFR-22б и S-01.13
// видит второй счётчик, `textBytes`, с тем же порогом (SSD-795).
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
} from './support/nfr';

test.use({ locale: 'en-US' });

const MEGABYTE = 1024 * 1024;
const TOTAL_SAMPLES = 16;
/** Замеров на состояние там, где оператор порога не минимум из 16 (NFR-03, 22в): тот же минимум. */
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

/** Выделяет связь HOT_EDGE: узел — событием click (узел у левого края лежит под панелью «Схемы проекта», React Flow
 * слушает click на узле; так же SSD-609), связь — строкой панели по data-edge-id. */
async function hot(page: Page, placed: Placed): Promise<void> {
  const from = JSON.parse(placed.pair.schema).edges.find(
    (edge: { id: string }) => edge.id === placed.pair.hot.edgeId,
  ).from.node as string;

  await page.locator(`[data-testid=canvas-node][data-node-id="${from}"]`).dispatchEvent('click');
  await page
    .locator(`[data-testid=inspector-edge-row][data-edge-id="${placed.pair.hot.edgeId}"]`)
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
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

async function back(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
}

/**
 * Память вне кучи V8: внешние строки и буферы (`Runtime.getHeapUsage`, `backingStorageSize`) после двух сборок мусора,
 * байт. Установление — за вызывающим. Сюда входят и байты файлов в MemoryStorage, поэтому «до» снимается, когда файл
 * уже положен, но ещё не прочитан. Строки с одинаковым содержанием Chromium хранит одной копией: текст, который
 * страница уже читала и удержала, второй раз разницы не даст (SSD-788).
 */
async function textBytes(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');

  return (await cdp.send('Runtime.getHeapUsage')).backingStorageSize;
}

type Opened = { page: Page; cdp: CDPSession; placed: Placed; close: () => Promise<void> };

async function open(browser: Browser, fixture: FixtureName): Promise<Opened> {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const placed = await putPair(page, fixture);
  const cdp = await openCdp(page);

  return { page, cdp, placed, close: () => context.close() };
}

/** Кладёт текст файла контрактов открытой схемы в хранилище страницы. */
async function putContracts(opened: Opened, text: string): Promise<void> {
  await opened.page.evaluate(([path, content]) => window.__SSD_TEST__!.putFile(path!, content!), [
    opened.placed.contractsPath,
    text,
  ] as const);
}

/** Закрепляет счётчик стеков владельцев React DEV на пределе. jsxDEV хранит Error со стеком у первых 10 000 элементов за
 * ~1 с рендера (react-jsx-dev-runtime, `recentlyCreatedOwnerStacks`), поэтому на листе их от 37 до 6084 (до 3–4 МБ) — по
 * скорости машины, а не по коду приложения. Это «режимы» кучи листа; в сборке приложения таких стеков нет (SSD-787).
 * Действует на листы, показанные после вызова: первый лист (`putPair`) до замеров открывается заново. */
async function openPinned(browser: Browser, fixture: FixtureName): Promise<Opened> {
  const opened = await open(browser, fixture);

  await opened.page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((otherUrl) => /\/deps\/react\.js(\?|$)/.test(otherUrl));

    if (url === undefined) {
      throw new Error('модуль react.js не найден: сборка не dev?');
    }

    const react = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
    const internals = ((react.default ?? react) as Record<string, Record<string, unknown>>)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

    if (typeof internals?.recentlyCreatedOwnerStacks !== 'number') {
      throw new Error('у React нет счётчика recentlyCreatedOwnerStacks: проверьте версию');
    }

    Object.defineProperty(internals, 'recentlyCreatedOwnerStacks', { get: () => 1e4, set() {} });
  });

  return opened;
}

/** База PERF500: с байтами C PERF500-C в хранилище (`aligned`) или без них; минимум из N открытий. */
const bases = new Map<boolean, Promise<{ min: number; all: number[] }>>();

function perf500(browser: Browser, aligned: boolean) {
  if (!bases.has(aligned)) {
    bases.set(
      aligned,
      (async () => {
        const opened = await openPinned(browser, 'PERF500');

        if (aligned) {
          const contracts = buildFixture('PERF500-C', opened.placed.schemaId).contracts!;

          await opened.page.evaluate(
            ([path, content]) => window.__SSD_TEST__!.putFile(path!, content!),
            [opened.placed.contractsPath, contracts] as const,
          );
        }

        const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, () => reopen(opened.page));
        const log = await takeLog(opened.page);

        // продукт не тронул C базы (иначе база мерила бы его загрузку); контроль — открытия читали S
        expect(log.filter((entry) => entry.path === opened.placed.contractsPath)).toEqual([]);
        expect(
          log.some((entry) => entry.op === 'readText' && entry.path === opened.placed.schemaPath),
        ).toBe(true);
        await opened.close();
        console.log(
          `NFR heap PERF500 aligned=${aligned} min=${megabytes(heap.min)} all=${list(heap.all)}`,
        );

        return heap;
      })(),
    );
  }

  return bases.get(aligned)!;
}

test('NFR-22а куча вида схемы до входа: PERF500-C − PERF500 ≤ 0,5 МБ (минимум из ≥ 16)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const base = await perf500(browser, true);
  const plain = await perf500(browser, false);
  const opened = await openPinned(browser, 'PERF500-C');
  const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, () => reopen(opened.page));
  const log = await takeLog(opened.page);

  await opened.close();
  const difference = heap.min - base.min;

  console.log(
    `NFR-22а PERF500-C min=${megabytes(heap.min)} all=${list(heap.all)} diff=${megabytes(difference)} limit=${megabytes(NFR22_LIMIT)} unaligned-diff=${megabytes(heap.min - plain.min)}`,
  );
  expect(heap.all.length).toBeGreaterThanOrEqual(16);
  expect(difference, 'NFR-22а: куча вида схемы PERF500-C − PERF500, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(log.filter((entry) => entry.path.endsWith('.contracts.json'))).toEqual([]);
});

/**
 * Прирост `textBytes` за один просмотр полного C без правок. Прогрев — просмотр малого C: он вытесняет большой текст из
 * ячейки «последний прочитанный файл», иначе удержание было бы уже в «до». Полный C кладётся с лишним переводом строки:
 * такого текста страница ещё не читала. `control` — прирост от 1 МБ текста, удержанного нарочно.
 */
async function textAfterView(opened: Opened): Promise<{ difference: number; control: number }> {
  const view = async () => {
    await enter(opened.page, opened.placed, 5);
    await back(opened.page);
    await waitQuiet(opened.cdp);
  };

  await putContracts(opened, buildFixture('PERF500-C1', opened.placed.schemaId).contracts!);
  await view();
  await putContracts(opened, `${opened.placed.pair.contracts!}\n`);
  await takeLog(opened.page);
  const before = await textBytes(opened.cdp);

  await view();
  const after = await textBytes(opened.cdp);
  // «после» измерено после чтения именно этого файла, и сам файл за это время не менялся
  const ops = (await takeLog(opened.page)).filter(
    (entry) => entry.path === opened.placed.contractsPath,
  );

  expect(ops.map((entry) => entry.op)).toEqual(['readText']);
  await opened.page.evaluate((size) => {
    (window as unknown as { __ctl: string }).__ctl = new TextDecoder().decode(
      new Uint8Array(size).fill(97),
    );
  }, MEGABYTE);

  return { difference: after - before, control: (await textBytes(opened.cdp)) - after };
}

// База NFR-22б проходит тот же путь, что и PERF500-C: в каждом замере новое открытие листа, вход в вид контрактов и
// возврат. Разница — то, что осталось от самих контрактов. Код вида (чанк и функции, скомпилированные при первом входе)
// остаётся в куче навсегда, одинаково при 0, 5 и 3500 контрактах, и из разницы уходит (SSD-787).
test('NFR-22б после входа без правок и возврата: PERF500-C − PERF500 ≤ 0,5 МБ (минимум из ≥ 16)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const afterView = async (fixture: FixtureName, rows: number) => {
    const opened = await openPinned(browser, fixture);
    const heap = await minHeap(opened.cdp, TOTAL_SAMPLES, async () => {
      await reopen(opened.page);
      await enter(opened.page, opened.placed, rows);
      // контроль: вид дошёл до списка или до пустого состояния, а не остался на плейсхолдере
      await expect(byTestId(opened.page, 'contracts-empty')).toHaveCount(rows === 0 ? 1 : 0);
      await back(opened.page);
    });
    const log = await takeLog(opened.page);
    // отдельно и после серии: на замеры кучи не влияет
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
  expect(
    difference,
    'NFR-22б: куча после просмотра без правок − PERF500, байт',
  ).toBeLessThanOrEqual(NFR22_LIMIT);
  // каждый цикл перечитал C (документ был отпущен): чтений не меньше циклов
  expect(view.reads).toBeGreaterThanOrEqual(TOTAL_SAMPLES);
  expect(text.control, 'контроль: удержанный текст виден счётчику').toBeGreaterThan(NFR22_LIMIT);
  expect(
    text.difference,
    'NFR-22б: текст файла контрактов после просмотра, байт',
  ).toBeLessThanOrEqual(NFR22_LIMIT);
});

test('NFR-22в после входа с правками: PERF500-C − PERF500 ≤ 1,5 × контракты одной строкой', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const base = await perf500(browser, true);
  const opened = await openPinned(browser, 'PERF500-C');
  const limit = 1.5 * opened.placed.pair.compactBytes;

  await enter(opened.page, opened.placed, 5);
  await byTestId(opened.page, 'contract-row').first().locator('[data-row-key]').click();
  await opened.page.getByRole('button', { name: 'Edit' }).click();
  await opened.page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('NFR-22в edited');
  await opened.page.getByRole('button', { name: 'Done' }).click();
  await opened.page.getByRole('button', { name: 'Back to list' }).click();
  await back(opened.page);
  const heap = await minHeap(opened.cdp, PART_SAMPLES);

  // документ удержан: «Отменить» на виде схемы отменяет правку контракта без чтения C (S-20.7)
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
  // контроль: C удержан — разница кучи заметно больше шума NFR-22а
  expect(difference).toBeGreaterThan(NFR22_LIMIT);
  expect(difference, 'NFR-22в: куча после правок − PERF500, байт').toBeLessThanOrEqual(limit);
});

test('NFR-03а на PERF500-C1 куча вида контрактов ≤ 70 % кучи вида схемы', async ({ browser }) => {
  test.setTimeout(600_000);
  const opened = await open(browser, 'PERF500-C1');
  const schema = await minHeap(opened.cdp, PART_SAMPLES, (index) =>
    index > 0 ? reopen(opened.page) : Promise.resolve(),
  );
  const view = await minHeap(opened.cdp, PART_SAMPLES, async (index) => {
    if (index > 0) {
      await back(opened.page);
    }

    await enter(opened.page, opened.placed, 5);
  });

  await opened.close();
  const ratio = view.min / schema.min;

  console.log(
    `NFR-03а PERF500-C1 schema min=${megabytes(schema.min)} all=${list(schema.all)} contracts min=${megabytes(view.min)} all=${list(view.all)} ratio=${ratio.toFixed(3)} limit=0.70`,
  );
  expect(ratio, 'NFR-03а: куча вида контрактов / куча вида схемы').toBeLessThanOrEqual(0.7);
});

test('NFR-03б на PERF500-C куча вида контрактов − куча вида схемы до входа ≤ 1,5 × контракты одной строкой', async ({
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
      await back(opened.page);
    }

    await enter(opened.page, opened.placed, 5);
  });

  await opened.close();
  const difference = view.min - schema.min;

  console.log(
    `NFR-03б PERF500-C schema min=${megabytes(schema.min)} all=${list(schema.all)} contracts min=${megabytes(view.min)} all=${list(view.all)} diff=${megabytes(difference)} limit=${megabytes(limit)}`,
  );
  expect(difference, 'NFR-03б: куча вида контрактов − вида схемы, байт').toBeLessThanOrEqual(limit);

  // SSD-824. Разность выше включает выгрузку листа (около 30 МБ), и в этом запасе прячутся лишние копии контрактов.
  // Здесь лист снят с обеих сторон: PERF500-C1 — та же схема с 5 контрактами, замеры тем же порядком.
  const one = await open(browser, 'PERF500-C1');

  await minHeap(one.cdp, PART_SAMPLES, (index) =>
    index > 0 ? reopen(one.page) : Promise.resolve(),
  );
  const small = await minHeap(one.cdp, PART_SAMPLES, async (index) => {
    if (index > 0) {
      await back(one.page);
    }

    await enter(one.page, one.placed, 5);
  });

  await one.close();
  const contracts = view.min - small.min;

  console.log(
    `NFR-03б контракты PERF500-C min=${megabytes(view.min)} all=${list(view.all)} PERF500-C1 min=${megabytes(small.min)} all=${list(small.all)} diff=${megabytes(contracts)} limit=${megabytes(limit)}`,
  );
  expect(
    contracts,
    'NFR-03б: куча вида контрактов PERF500-C − PERF500-C1, байт',
  ).toBeLessThanOrEqual(limit);
});

// Счётчик стеков React закреплён (`openPinned`), иначе первая точка скачет: после первого возврата лист хранит от 54 до
// 6084 стеков, по скорости машины, и куча там от 49,8 до 54,3 МБ, а дальше их число почти не меняется. С закреплённым
// счётчиком стеков 54 в каждой точке. Остальной рост за 20 циклов, около 3,6 %, — скомпилированный код V8 (SSD-839).
test('NFR-03в 20 циклов «вход — выход» без правок на PERF500-C: рост кучи и счётчиков DOM ≤ 5 %', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const opened = await openPinned(browser, 'PERF500-C');
  const heap: number[] = [];
  const dom: { documents: number; nodes: number; eventListeners: number }[] = [];

  for (let cycle = 0; cycle < CYCLES; cycle++) {
    await enter(opened.page, opened.placed, 5);
    await back(opened.page);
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
  expect(last.heap, 'NFR-03в: куча после 20-го цикла').toBeLessThanOrEqual(first.heap * 1.05);
  expect(last.nodes, 'NFR-03в: узлы DOM').toBeLessThanOrEqual(first.nodes * 1.05);
  expect(last.eventListeners, 'NFR-03в: слушатели').toBeLessThanOrEqual(
    first.eventListeners * 1.05,
  );
  expect(last.documents, 'NFR-03в: документы').toBeLessThanOrEqual(first.documents);
});

/** Снимок кучи: число отсоединённых узлов DOM, в имени которых есть `react-flow__`. */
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

    const detached =
      name.startsWith('Detached ') || (detachedAt >= 0 && snap.nodes[i + detachedAt] === 2);

    if (!detached) {
      continue;
    }

    count++;

    if (sample.length < 3) {
      sample.push(name.slice(0, 120));
    }
  }

  return { count, sample };
}

test('NFR-03г 0 отсоединённых узлов react-flow__* в снимке кучи после возврата к схеме', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const opened = await open(browser, 'PERF500-C');

  await enter(opened.page, opened.placed, 5);
  await back(opened.page);
  await heapBytes(opened.cdp);
  const after = await detachedFlowNodes(opened.cdp);

  // контроль поиска: удержанная копия узла листа вне документа находится тем же поиском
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
  expect(control.count, 'контроль: удержанный отсоединённый узел найден').toBeGreaterThan(0);
  expect(after.count, 'NFR-03г: отсоединённые узлы листа после возврата').toBe(0);
});

/** Пауза чтения в S-01.13: возврат к схеме должен успеть раньше неё (проверяется часами). */
const READ_DELAY = 6000;
/** S-01.13: страниц, отменённых чтений на прогрев и на каждое состояние в одной странице. */
const PAGES = 3;
const WARM_READS = 3;
const READS = 2;

/** Вход, возврат к схеме до конца чтения C, конец чтения; затем связь выделена заново — и куча. */
async function cancelledRead(opened: Opened): Promise<number> {
  await takeLog(opened.page);
  await opened.page.evaluate((ms) => window.__SSD_TEST__!.setDelay(ms), READ_DELAY);
  const clicked = Date.now();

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
      { message: 'чтение C началось' },
    )
    .toBe(1);
  // таймер страницы с той же паузой заведён позже таймера чтения и сработает после него: чтение к этому времени
  // кончилось, а разбор C дожидается waitQuiet
  const readEnded = opened.page.evaluate(
    (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    READ_DELAY,
  );

  await back(opened.page);
  expect(Date.now() - clicked, 'возврат к схеме раньше конца чтения, мс').toBeLessThan(READ_DELAY);
  await readEnded;
  await opened.page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  await expect(byTestId(opened.page, 'contracts-view')).toHaveCount(0);
  await waitQuiet(opened.cdp);
  await hot(opened.page, opened.placed);

  return heapBytes(opened.cdp);
}

test('S-01.13 куча после отменённого чтения не больше кучи до входа + допуск NFR-22б', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  // SSD-783. «До» и «после» — одно и то же состояние одного открытия листа: отменённое чтение позади, связь выделена.
  // Отличается только прочитанный файл: «до» — 5 контрактов (18 КБ), «после» — полный C (11,9 МБ), поэтому разница —
  // то, что осталось от документа. Прежде «до» было новым открытием без выделения, и разницу давало не чтение:
  // код вида контрактов, загруженный первым входом (+2 МБ), и прежний лист, который отпускает выделение (−4 МБ).
  // Счётчик стеков владельцев React DEV закреплён (`openPinned`, SSD-935). Без этого лист, показанный после возврата,
  // хранит от 4684 до 10223 стеков — по скорости процессора, и куча той же точки от 51,8 до 55,3 МБ, около 0,65 МБ на
  // 1000 стеков. Число менялось и между соседними чтениями одной страницы — два уровня, и разница «после − до» выходила
  // выше порога без удержанного документа. Лист, показанный до закрепления, держит свои стеки, поэтому до первого
  // замера проект открывается заново.
  // Первые чтения — прогрев: дальше куча растёт на 0,05–0,15 МБ за чтение (код JIT). Редкий скачок после прогрева
  // снимают минимум из двух и медиана страниц. Прогрев переоткрытием листа не годится (SSD-661).
  // Каждая разница — на новой странице: документ, удержанный в одной ячейке, виден только при первом чтении C.
  // Удержанный текст файла в куче не виден; его видит `textBytes`: «до» снято, когда полный C положен, но не прочитан.
  const diffs: number[] = [];
  const textDiffs: number[] = [];

  for (let pageIndex = 0; pageIndex < PAGES; pageIndex++) {
    const opened = await openPinned(browser, 'PERF500-C');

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
    // содержимое файла лежит в хранилище байтами (Uint8Array): в JSHeapUsedSize не входит, в textBytes входит
    await putContracts(opened, small);
    const warm = await series(WARM_READS);
    const before = await series(READS);

    await putContracts(opened, opened.placed.pair.contracts!);
    const textBefore = await textBytes(opened.cdp);
    const control = textBefore - texts.at(-1)!;
    const after = await series(READS);

    diffs.push(Math.min(...after) - Math.min(...before));
    textDiffs.push(Math.min(...texts.slice(-READS)) - textBefore);
    console.log(
      `S-01.13 page=${pageIndex + 1} warm=${list(warm)} before=${list(before)} after=${list(after)} diff=${megabytes(diffs[pageIndex]!)} text-control=${preciseMegabytes(control)} text-diff=${preciseMegabytes(textDiffs[pageIndex]!)}`,
    );
    // контроль: замена малого файла полным видна счётчику, иначе нулевая разница ничего не значит
    expect(control, 'контроль: байты полного C видны счётчику').toBeGreaterThan(NFR22_LIMIT);

    if (pageIndex === PAGES - 1) {
      // повторный вход в ту же связь: снова плейсхолдер, затем список
      await opened.page.evaluate(() => window.__SSD_TEST__!.setDelay(1500));
      await byTestId(opened.page, 'contracts-entry').click();
      await expect(byTestId(opened.page, 'contracts-placeholder')).toBeVisible();
      await expect(byTestId(opened.page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
    }

    await opened.close();
  }

  const difference = median(diffs);
  const textDifference = median(textDiffs);

  console.log(
    `S-01.13 diffs=${list(diffs)} median=${megabytes(difference)} text-diffs=[${textDiffs.map(preciseMegabytes).join(', ')}] text-median=${preciseMegabytes(textDifference)} limit=${megabytes(NFR22_LIMIT)}`,
  );
  expect(difference, 'S-01.13: куча после отменённого чтения − до входа, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(
    textDifference,
    'S-01.13: текст файла контрактов после отменённого чтения, байт',
  ).toBeLessThanOrEqual(NFR22_LIMIT);
});
