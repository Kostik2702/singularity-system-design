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
import { nodes, tid } from '@tests/e2e/editor/support';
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

const MB = 1024 * 1024;
const N = 16;
/** Замеров на состояние там, где оператор порога не минимум из 16 (NFR-03, 22в): тот же минимум. */
const M = 8;
const NFR22_LIMIT = 0.5 * MB;
const CYCLES = 20;
const mb = (b: number) => (b / MB).toFixed(2);
const mb3 = (b: number) => (b / MB).toFixed(3);
const list = (xs: number[]) => `[${xs.map(mb).join(', ')}]`;

/** Выделяет связь HOT_EDGE: узел — событием click (узел у левого края лежит под панелью «Схемы проекта», React Flow
 * слушает click на узле; так же SSD-609), связь — строкой панели по data-edge-id. */
async function hot(page: Page, placed: Placed): Promise<void> {
  const from = JSON.parse(placed.pair.schema).edges.find(
    (e: { id: string }) => e.id === placed.pair.hot.edgeId,
  ).from.node as string;

  await page.locator(`[data-testid=canvas-node][data-node-id="${from}"]`).dispatchEvent('click');
  await page
    .locator(`[data-testid=inspector-edge-row][data-edge-id="${placed.pair.hot.edgeId}"]`)
    .click();
  await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

async function reopen(page: Page): Promise<void> {
  await tid(page, 'btn-back').click();
  await tid(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
}

async function enter(page: Page, placed: Placed, rows: number): Promise<void> {
  await hot(page, placed);
  await tid(page, 'contracts-entry').click();
  await expect(tid(page, 'contract-row')).toHaveCount(rows, { timeout: 30_000 });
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
async function putContracts(o: Opened, text: string): Promise<void> {
  await o.page.evaluate(([p, t]) => window.__SSD_TEST__!.putFile(p!, t!), [
    o.placed.contractsPath,
    text,
  ] as const);
}

/** Закрепляет счётчик стеков владельцев React DEV на пределе. jsxDEV хранит Error со стеком у первых 10 000 элементов за
 * ~1 с рендера (react-jsx-dev-runtime, `recentlyCreatedOwnerStacks`), поэтому на листе их от 37 до 6084 (до 3–4 МБ) — по
 * скорости машины, а не по коду приложения. Это «режимы» кучи листа; в сборке приложения таких стеков нет (SSD-787).
 * Действует на листы, показанные после вызова: первый лист (`putPair`) до замеров открывается заново. */
async function openPinned(browser: Browser, fixture: FixtureName): Promise<Opened> {
  const o = await open(browser, fixture);

  await o.page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .find((u) => /\/deps\/react\.js(\?|$)/.test(u));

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

  return o;
}

/** База PERF500: с байтами C PERF500-C в хранилище (`aligned`) или без них; минимум из N открытий. */
const bases = new Map<boolean, Promise<{ min: number; all: number[] }>>();

function perf500(browser: Browser, aligned: boolean) {
  if (!bases.has(aligned)) {
    bases.set(
      aligned,
      (async () => {
        const o = await openPinned(browser, 'PERF500');

        if (aligned) {
          const c = buildFixture('PERF500-C', o.placed.schemaId).contracts!;

          await o.page.evaluate(([p, t]) => window.__SSD_TEST__!.putFile(p!, t!), [
            o.placed.contractsPath,
            c,
          ] as const);
        }

        const r = await minHeap(o.cdp, N, () => reopen(o.page));
        const log = await takeLog(o.page);

        // продукт не тронул C базы (иначе база мерила бы его загрузку); контроль — открытия читали S
        expect(log.filter((e) => e.path === o.placed.contractsPath)).toEqual([]);
        expect(log.some((e) => e.op === 'readText' && e.path === o.placed.schemaPath)).toBe(true);
        await o.close();
        console.log(`NFR heap PERF500 aligned=${aligned} min=${mb(r.min)} all=${list(r.all)}`);

        return r;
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
  const o = await openPinned(browser, 'PERF500-C');
  const c = await minHeap(o.cdp, N, () => reopen(o.page));
  const log = await takeLog(o.page);

  await o.close();
  const diff = c.min - base.min;

  console.log(
    `NFR-22а PERF500-C min=${mb(c.min)} all=${list(c.all)} diff=${mb(diff)} limit=${mb(NFR22_LIMIT)} unaligned-diff=${mb(c.min - plain.min)}`,
  );
  expect(c.all.length).toBeGreaterThanOrEqual(16);
  expect(diff, 'NFR-22а: куча вида схемы PERF500-C − PERF500, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(log.filter((e) => e.path.endsWith('.contracts.json'))).toEqual([]);
});

/**
 * Прирост `textBytes` за один просмотр полного C без правок. Прогрев — просмотр малого C: он вытесняет большой текст из
 * ячейки «последний прочитанный файл», иначе удержание было бы уже в «до». Полный C кладётся с лишним переводом строки:
 * такого текста страница ещё не читала. `control` — прирост от 1 МБ текста, удержанного нарочно.
 */
async function textAfterView(o: Opened): Promise<{ diff: number; control: number }> {
  const view = async () => {
    await enter(o.page, o.placed, 5);
    await back(o.page);
    await waitQuiet(o.cdp);
  };

  await putContracts(o, buildFixture('PERF500-C1', o.placed.schemaId).contracts!);
  await view();
  await putContracts(o, `${o.placed.pair.contracts!}\n`);
  await takeLog(o.page);
  const before = await textBytes(o.cdp);

  await view();
  const after = await textBytes(o.cdp);
  // «после» измерено после чтения именно этого файла, и сам файл за это время не менялся
  const ops = (await takeLog(o.page)).filter((e) => e.path === o.placed.contractsPath);

  expect(ops.map((e) => e.op)).toEqual(['readText']);
  await o.page.evaluate((n) => {
    (window as unknown as { __ctl: string }).__ctl = new TextDecoder().decode(
      new Uint8Array(n).fill(97),
    );
  }, MB);

  return { diff: after - before, control: (await textBytes(o.cdp)) - after };
}

// База NFR-22б проходит тот же путь, что и PERF500-C: в каждом замере новое открытие листа, вход в вид контрактов и
// возврат. Разница — то, что осталось от самих контрактов. Код вида (чанк и функции, скомпилированные при первом входе)
// остаётся в куче навсегда, одинаково при 0, 5 и 3500 контрактах, и из разницы уходит (SSD-787).
test('NFR-22б после входа без правок и возврата: PERF500-C − PERF500 ≤ 0,5 МБ (минимум из ≥ 16)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const afterView = async (fixture: FixtureName, rows: number) => {
    const o = await openPinned(browser, fixture);
    const r = await minHeap(o.cdp, N, async () => {
      await reopen(o.page);
      await enter(o.page, o.placed, rows);
      // контроль: вид дошёл до списка или до пустого состояния, а не остался на плейсхолдере
      await expect(tid(o.page, 'contracts-empty')).toHaveCount(rows === 0 ? 1 : 0);
      await back(o.page);
    });
    const log = await takeLog(o.page);
    // отдельно и после серии: на замеры кучи не влияет
    const text = rows === 0 ? null : await textAfterView(o);

    await o.close();
    const reads = log.filter((e) => e.op === 'readText' && e.path === o.placed.contractsPath);

    return { ...r, reads: reads.length, text };
  };

  const base = await afterView('PERF500', 0);
  const c = await afterView('PERF500-C', 5);
  const diff = c.min - base.min;
  const text = c.text!;

  console.log(
    `NFR-22б after-view PERF500 min=${mb(base.min)} all=${list(base.all)} PERF500-C min=${mb(c.min)} all=${list(c.all)} diff=${mb(diff)} limit=${mb(NFR22_LIMIT)}`,
  );
  console.log(
    `NFR-22б text diff=${mb3(text.diff)} control=${mb3(text.control)} limit=${mb(NFR22_LIMIT)}`,
  );
  expect(c.all.length).toBeGreaterThanOrEqual(16);
  expect(diff, 'NFR-22б: куча после просмотра без правок − PERF500, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  // каждый цикл перечитал C (документ был отпущен): чтений не меньше циклов
  expect(c.reads).toBeGreaterThanOrEqual(N);
  expect(text.control, 'контроль: удержанный текст виден счётчику').toBeGreaterThan(NFR22_LIMIT);
  expect(text.diff, 'NFR-22б: текст файла контрактов после просмотра, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
});

test('NFR-22в после входа с правками: PERF500-C − PERF500 ≤ 1,5 × контракты одной строкой', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const base = await perf500(browser, true);
  const o = await openPinned(browser, 'PERF500-C');
  const limit = 1.5 * o.placed.pair.compactBytes;

  await enter(o.page, o.placed, 5);
  await tid(o.page, 'contract-row').first().locator('[data-row-key]').click();
  await o.page.getByRole('button', { name: 'Edit' }).click();
  await o.page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('NFR-22в edited');
  await o.page.getByRole('button', { name: 'Done' }).click();
  await o.page.getByRole('button', { name: 'Back to list' }).click();
  await back(o.page);
  const c = await minHeap(o.cdp, M);

  // документ удержан: «Отменить» на виде схемы отменяет правку контракта без чтения C (S-20.7)
  await takeLog(o.page);
  await tid(o.page, 'btn-undo').click();
  const log = await takeLog(o.page);

  await o.close();
  const diff = c.min - base.min;

  console.log(
    `NFR-22в PERF500-C edited min=${mb(c.min)} all=${list(c.all)} diff=${mb(diff)} limit=${mb(limit)} compact=${mb(o.placed.pair.compactBytes)}`,
  );
  expect(log.filter((e) => e.op === 'readText' && e.path === o.placed.contractsPath)).toEqual([]);
  // контроль: C удержан — разница кучи заметно больше шума NFR-22а
  expect(diff).toBeGreaterThan(NFR22_LIMIT);
  expect(diff, 'NFR-22в: куча после правок − PERF500, байт').toBeLessThanOrEqual(limit);
});

test('NFR-03а на PERF500-C1 куча вида контрактов ≤ 70 % кучи вида схемы', async ({ browser }) => {
  test.setTimeout(600_000);
  const o = await open(browser, 'PERF500-C1');
  const schema = await minHeap(o.cdp, M, (k) => (k > 0 ? reopen(o.page) : Promise.resolve()));
  const view = await minHeap(o.cdp, M, async (k) => {
    if (k > 0) {
      await back(o.page);
    }

    await enter(o.page, o.placed, 5);
  });

  await o.close();
  const ratio = view.min / schema.min;

  console.log(
    `NFR-03а PERF500-C1 schema min=${mb(schema.min)} all=${list(schema.all)} contracts min=${mb(view.min)} all=${list(view.all)} ratio=${ratio.toFixed(3)} limit=0.70`,
  );
  expect(ratio, 'NFR-03а: куча вида контрактов / куча вида схемы').toBeLessThanOrEqual(0.7);
});

test('NFR-03б на PERF500-C куча вида контрактов − куча вида схемы до входа ≤ 1,5 × контракты одной строкой', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const o = await open(browser, 'PERF500-C');
  const limit = 1.5 * o.placed.pair.compactBytes;
  const schema = await minHeap(o.cdp, M, (k) => (k > 0 ? reopen(o.page) : Promise.resolve()));
  const view = await minHeap(o.cdp, M, async (k) => {
    if (k > 0) {
      await back(o.page);
    }

    await enter(o.page, o.placed, 5);
  });

  await o.close();
  const diff = view.min - schema.min;

  console.log(
    `NFR-03б PERF500-C schema min=${mb(schema.min)} all=${list(schema.all)} contracts min=${mb(view.min)} all=${list(view.all)} diff=${mb(diff)} limit=${mb(limit)}`,
  );
  expect(diff, 'NFR-03б: куча вида контрактов − вида схемы, байт').toBeLessThanOrEqual(limit);

  // SSD-824. Разность выше включает выгрузку листа (около 30 МБ), и в этом запасе прячутся лишние копии контрактов.
  // Здесь лист снят с обеих сторон: PERF500-C1 — та же схема с 5 контрактами, замеры тем же порядком.
  const one = await open(browser, 'PERF500-C1');

  await minHeap(one.cdp, M, (k) => (k > 0 ? reopen(one.page) : Promise.resolve()));
  const small = await minHeap(one.cdp, M, async (k) => {
    if (k > 0) {
      await back(one.page);
    }

    await enter(one.page, one.placed, 5);
  });

  await one.close();
  const contracts = view.min - small.min;

  console.log(
    `NFR-03б контракты PERF500-C min=${mb(view.min)} all=${list(view.all)} PERF500-C1 min=${mb(small.min)} all=${list(small.all)} diff=${mb(contracts)} limit=${mb(limit)}`,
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
  const o = await openPinned(browser, 'PERF500-C');
  const heap: number[] = [];
  const dom: { documents: number; nodes: number; jsEventListeners: number }[] = [];

  for (let k = 0; k < CYCLES; k++) {
    await enter(o.page, o.placed, 5);
    await back(o.page);
    heap.push(await heapBytes(o.cdp));
    dom.push(await domCounters(o.cdp));
  }

  await o.close();
  const first = { heap: heap[0]!, ...dom[0]! };
  const last = { heap: heap[CYCLES - 1]!, ...dom[CYCLES - 1]! };

  console.log(`NFR-03в heap=${list(heap)} growth=${(last.heap / first.heap - 1).toFixed(4)}`);
  console.log(
    `NFR-03в dom nodes=[${dom.map((d) => d.nodes).join(', ')}] listeners=[${dom.map((d) => d.jsEventListeners).join(', ')}] documents=[${dom.map((d) => d.documents).join(', ')}]`,
  );
  expect(last.heap, 'NFR-03в: куча после 20-го цикла').toBeLessThanOrEqual(first.heap * 1.05);
  expect(last.nodes, 'NFR-03в: узлы DOM').toBeLessThanOrEqual(first.nodes * 1.05);
  expect(last.jsEventListeners, 'NFR-03в: слушатели').toBeLessThanOrEqual(
    first.jsEventListeners * 1.05,
  );
  expect(last.documents, 'NFR-03в: документы').toBeLessThanOrEqual(first.documents);
});

/** Снимок кучи: число отсоединённых узлов DOM, в имени которых есть `react-flow__`. */
async function detachedFlowNodes(cdp: CDPSession): Promise<{ count: number; sample: string[] }> {
  await cdp.send('HeapProfiler.collectGarbage');
  const chunks: string[] = [];
  const onChunk = (e: { chunk: string }) => chunks.push(e.chunk);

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
  const o = await open(browser, 'PERF500-C');

  await enter(o.page, o.placed, 5);
  await back(o.page);
  await heapBytes(o.cdp);
  const after = await detachedFlowNodes(o.cdp);

  // контроль поиска: удержанная копия узла листа вне документа находится тем же поиском
  await o.page.evaluate(() => {
    (window as unknown as { __ctl: Node }).__ctl = document
      .querySelector('.react-flow__node')!
      .cloneNode(true);
  });
  const control = await detachedFlowNodes(o.cdp);

  await o.close();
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
async function cancelledRead(o: Opened): Promise<number> {
  await takeLog(o.page);
  await o.page.evaluate((ms) => window.__SSD_TEST__!.setDelay(ms), READ_DELAY);
  const clicked = Date.now();

  await tid(o.page, 'contracts-entry').click();
  await expect(tid(o.page, 'contracts-placeholder')).toBeVisible();
  let reads = 0;

  await expect
    .poll(
      async () => {
        const log = await takeLog(o.page);

        reads += log.filter((e) => e.op === 'readText' && e.path === o.placed.contractsPath).length;

        return reads;
      },
      { message: 'чтение C началось' },
    )
    .toBe(1);
  // таймер страницы с той же паузой заведён позже таймера чтения и сработает после него: чтение к этому времени
  // кончилось, а разбор C дожидается waitQuiet
  const readEnded = o.page.evaluate(
    (ms) => new Promise<void>((r) => setTimeout(r, ms)),
    READ_DELAY,
  );

  await back(o.page);
  expect(Date.now() - clicked, 'возврат к схеме раньше конца чтения, мс').toBeLessThan(READ_DELAY);
  await readEnded;
  await o.page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  await expect(tid(o.page, 'contracts-view')).toHaveCount(0);
  await waitQuiet(o.cdp);
  await hot(o.page, o.placed);

  return heapBytes(o.cdp);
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

  for (let n = 0; n < PAGES; n++) {
    const o = await openPinned(browser, 'PERF500-C');

    await reopen(o.page);
    const small = buildFixture('PERF500-C1', o.placed.schemaId).contracts!;
    const texts: number[] = [];
    const series = async (count: number) => {
      const all: number[] = [];

      for (let k = 0; k < count; k++) {
        all.push(await cancelledRead(o));
        texts.push(await textBytes(o.cdp));
      }

      return all;
    };

    await hot(o.page, o.placed);
    // содержимое файла лежит в хранилище байтами (Uint8Array): в JSHeapUsedSize не входит, в textBytes входит
    await putContracts(o, small);
    const warm = await series(WARM_READS);
    const before = await series(READS);

    await putContracts(o, o.placed.pair.contracts!);
    const textBefore = await textBytes(o.cdp);
    const control = textBefore - texts.at(-1)!;
    const after = await series(READS);

    diffs.push(Math.min(...after) - Math.min(...before));
    textDiffs.push(Math.min(...texts.slice(-READS)) - textBefore);
    console.log(
      `S-01.13 page=${n + 1} warm=${list(warm)} before=${list(before)} after=${list(after)} diff=${mb(diffs[n]!)} text-control=${mb3(control)} text-diff=${mb3(textDiffs[n]!)}`,
    );
    // контроль: замена малого файла полным видна счётчику, иначе нулевая разница ничего не значит
    expect(control, 'контроль: байты полного C видны счётчику').toBeGreaterThan(NFR22_LIMIT);

    if (n === PAGES - 1) {
      // повторный вход в ту же связь: снова плейсхолдер, затем список
      await o.page.evaluate(() => window.__SSD_TEST__!.setDelay(1500));
      await tid(o.page, 'contracts-entry').click();
      await expect(tid(o.page, 'contracts-placeholder')).toBeVisible();
      await expect(tid(o.page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
    }

    await o.close();
  }

  const diff = median(diffs);
  const textDiff = median(textDiffs);

  console.log(
    `S-01.13 diffs=${list(diffs)} median=${mb(diff)} text-diffs=[${textDiffs.map(mb3).join(', ')}] text-median=${mb3(textDiff)} limit=${mb(NFR22_LIMIT)}`,
  );
  expect(diff, 'S-01.13: куча после отменённого чтения − до входа, байт').toBeLessThanOrEqual(
    NFR22_LIMIT,
  );
  expect(
    textDiff,
    'S-01.13: текст файла контрактов после отменённого чтения, байт',
  ).toBeLessThanOrEqual(NFR22_LIMIT);
});
