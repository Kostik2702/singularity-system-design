// SSD-609 (CT-T7b): пороги времени переходов вида контрактов, NFR-04 (architecture.md §5.1 «Под Б», методика §5.3) на
// PERF500-C50 (SSD-810: PERF500-C, где у связи e_000 50 контрактов; tests/fixtures/performance/generate-contracts.ts). Мера перехода — от нажатия до элемента цели на экране
// плюс два кадра rAF (в странице: `timeTo`; Node-сторона с опросом expect даёт ступени 100 мс), калибровка ×4, прогрев плюс медиана пяти, вторая серия при выходе за порог (`verdict`).
// Вход с чтением и без чтения — отдельные серии; какая из них идёт, подтверждает журнал ручки хранилища (чтение C есть /
// чтения C нет) в каждом замере. Вход в цепочку — тоже двумя сериями: удержанный документ и чтение файла.
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { box, editor, rows, saved } from '@tests/fixtures/contracts/two-files';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';
import {
  busyMs,
  calibrateClean,
  openCdp,
  putPair,
  runSeries,
  startLongTasks,
  stopLongTasks,
  takeLog,
  verdict,
  type Machine,
  type Placed,
} from './support/nfr';

/** Цель перехода: селекторы с числом элементов (null — хотя бы один) и селекторы, которых быть не должно. */
type Target = { all: [string, number | null][]; none?: string[] };

/**
 * Переход «нажатие → элемент цели на экране + два кадра» (§5.3), меряется В СТРАНИЦЕ: отсчёт — событие click
 * (перехват на document), конец — первый кадр, в котором цель в DOM, плюс два rAF. Так в число не входят
 * проверки действия Playwright и шаг опроса `expect` (100–1000 мс). busy и длинные задачи — за то же окно (CDP).
 */
async function timeTo(
  page: Page,
  cdp: CDPSession,
  target: Target,
  trigger: () => Promise<void>,
): Promise<{ ms: number; busy: number; longest: number }> {
  await page.evaluate((expected) => {
    const testWindow = window as unknown as { __nfrDone?: Promise<number> };
    const ok = () =>
      expected.all.every(([selection, count]) => {
        const found = document.querySelectorAll(selection).length;

        return count === null ? found > 0 : found === count;
      }) && (expected.none ?? []).every((selection) => document.querySelector(selection) === null);

    testWindow.__nfrDone = new Promise<number>((resolve) => {
      const start = () => {
        const t0 = performance.now();
        const tick = () => {
          if (ok()) {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(performance.now() - t0)),
            );
          } else {
            requestAnimationFrame(tick);
          }
        };

        requestAnimationFrame(tick);
      };

      document.addEventListener('click', start, { capture: true, once: true });
    });
  }, target);
  await startLongTasks(page);
  const baseline = await busyMs(cdp);

  await trigger();
  const ms = await page.evaluate(
    () => (window as unknown as { __nfrDone: Promise<number> }).__nfrDone,
  );
  const busy = (await busyMs(cdp)) - baseline;
  const longs = await stopLongTasks(page, 'keep');

  return { ms: Math.round(ms), busy, longest: longs.length === 0 ? 0 : Math.max(...longs) };
}

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

const NODES = 500;
const EDGES = 700;
/** Связь e_000 (n_000 → n_001, HTTP): 50 контрактов в PERF500-C50 (NFR-04). */
const EDGE = { node: 'n_000', edge: 'e_000', rows: 50 };
/** Цепочка через очередь n_046: e_045 (n_046 → n_047) и e_501 (n_021 → n_046), обе Async (big-500-700.schema.json). */
const CHAIN = { queue: 'n_046', first: 'e_045', second: 'e_501', rows: 5 };

/** Пороги NFR-04 «Под Б», мс при ×4. */
const LIMIT = {
  read: 400,
  noRead: 200,
  detail: 100,
  back: 100,
  chain: 200,
  chainRead: 400,
} as const;

/** Узел вне видимой части листа выделяется событием click (React Flow слушает click на узле), связь — строкой панели. */
async function selectEdge(page: Page, node: string, edge: string): Promise<void> {
  await page.locator(`[data-testid=canvas-node][data-node-id="${node}"]`).dispatchEvent('click');
  await page.locator(`[data-testid=inspector-edge-row][data-edge-id="${edge}"]`).click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

/** Две связи цепочки: первая — строкой панели узла-очереди, вторая — щелчком при зажатом Shift (multiSelectionKeyCode). */
async function selectChain(page: Page): Promise<void> {
  await selectEdge(page, CHAIN.queue, CHAIN.first);
  await page.keyboard.down('Shift');
  await page
    .locator(`[data-testid=canvas-edge][data-edge-id="${CHAIN.second}"]`)
    .dispatchEvent('click');
  await page.keyboard.up('Shift');
  await expect(page.locator('[data-testid=canvas-edge][data-selected=true]')).toHaveCount(2);
}

/** Вид контрактов показан полностью: нет плейсхолдера загрузки, строк выборки `count`. */
async function viewReady(page: Page, count: number): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(count);
}

async function backToSchema(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(nodes(page)).toHaveCount(NODES, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(EDGES, { timeout: 30_000 });
}

function contractsReads(placed: Placed, log: { op: string; path: string }[]): number {
  return log.filter((entry) => entry.op === 'readText' && entry.path === placed.contractsPath)
    .length;
}

/** Правка контракта, удерживающая документ (§5.3: «без чтения» предваряется правкой); после записи — к схеме. */
async function holdDocument(page: Page): Promise<void> {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await byTestId(page, 'contracts-entry').click();
  await viewReady(page, EDGE.rows);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('NFR-04 held');
  await saved(page);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(EDGE.rows);
  await backToSchema(page);
}

let PLACED: Placed;
let CDP: CDPSession;
let MACHINE: Machine;

test.beforeEach(async ({ page }) => {
  // абсолютный порог: вердикт только на production-сборке (решение владельца, лента SSD-609 18:37)
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'абсолютный порог — только на production-сборке: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(600_000);
  PLACED = await putPair(page, 'PERF500-C50');
  await saved(page);
  CDP = await openCdp(page);
  MACHINE = await calibrateClean(page, CDP, { label: 'NFR-04' });
});

function print(name: string, seriesNumber: number, warm: number[], values: number[]): number[] {
  console.log(
    `NFR-04 ${name} series=${seriesNumber} warm=${JSON.stringify(warm)} values=${JSON.stringify(values)}`,
  );

  return values;
}

const VIEW: Target = {
  all: [
    ['[data-testid=contracts-view]', null],
    ['[data-testid=contract-row]', EDGE.rows],
  ],
  none: ['[data-testid=contracts-placeholder]'],
};
const DETAIL: Target = { all: [['[data-testid=contract-detail]', null]] };
const LIST: Target = {
  all: [['[data-testid=contract-row]', EDGE.rows]],
  none: ['[data-testid=contract-detail]'],
};
const CHAIN_VIEW: Target = {
  all: [
    ['[data-testid=contracts-view]', null],
    ['[data-testid=contracts-sides]', null],
    // содержимое цепочки (пять общих сообщений фикстуры, SSD-875): шапка со сторонами появляется раньше, чем
    // прочитан файл C, и сама по себе конца перехода не значит (подсадка SSD-810: задержка чтения оставляла зелёным)
    ['[data-testid=contract-row]', CHAIN.rows],
  ],
  none: ['[data-testid=contracts-placeholder]', '[data-testid=contracts-empty]'],
};

function clickEntry(page: Page) {
  return byTestId(page, 'contracts-entry').click();
}

/** Цепочка показана: ровно пять строк и никакого «пусто». */
async function chainReady(page: Page): Promise<void> {
  await expect(byTestId(page, 'contracts-sides')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page), 'строк в цепочке').toHaveCount(CHAIN.rows);
  await expect(byTestId(page, 'contracts-empty')).toHaveCount(0);
}

/**
 * До серии: вход без замера проверяет число строк. `timeTo` ждёт цель без срока, и на другом списке замер упал бы
 * по времени теста через 10 минут и без причины (SSD-875, S-12).
 */
async function checkChainRows(page: Page): Promise<void> {
  await selectChain(page);
  await clickEntry(page);
  await chainReady(page);
  await backToSchema(page);
}

test('NFR-04 вход с чтением файла C (первый за сессию схемы или после отпускания) ≤ 400 мс на PERF500-C50', async ({
  page,
}) => {
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectEdge(page, EDGE.node, EDGE.edge);
      await takeLog(page);
      const timing = await timeTo(page, CDP, VIEW, () => clickEntry(page));

      await viewReady(page, EDGE.rows);
      expect(contractsReads(PLACED, await takeLog(page)), 'вход читает файл C').toBeGreaterThan(0);
      // без правок возврат отпускает C: следующий вход снова с чтением
      await backToSchema(page);

      return timing.ms;
    });

    return print('read', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'read',
    label: 'NFR-04',
    limit: LIMIT.read,
    what: 'NFR-04 вход с чтением, медиана, мс',
    series,
  });
});

test('NFR-04 вход без чтения файла (документ удержан правкой) ≤ 200 мс на PERF500-C50', async ({
  page,
}) => {
  await holdDocument(page);
  const longest: number[] = [];
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectEdge(page, EDGE.node, EDGE.edge);
      await takeLog(page);
      const timing = await timeTo(page, CDP, VIEW, () => clickEntry(page));

      await viewReady(page, EDGE.rows);
      expect(contractsReads(PLACED, await takeLog(page)), 'вход без чтения C').toBe(0);
      longest.push(Math.round(timing.longest));
      await backToSchema(page);

      return timing.ms;
    });

    console.log(`NFR-04 no-read longest=${JSON.stringify(longest.splice(0))}`);

    return print('no-read', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'no-read',
    label: 'NFR-04',
    limit: LIMIT.noRead,
    what: 'NFR-04 вход без чтения, медиана, мс',
    series,
  });
});

test('NFR-04 деталь контракта ≤ 100 мс на PERF500-C50', async ({ page }) => {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await clickEntry(page);
  await viewReady(page, EDGE.rows);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async (index) => {
      const timing = await timeTo(page, CDP, DETAIL, () =>
        rows(page)
          .nth(index % EDGE.rows)
          .locator('[data-row-key]')
          .click(),
      );

      await expect(byTestId(page, 'contract-detail')).toBeVisible();
      await page.getByRole('button', { name: 'Back to list' }).click();
      await expect(rows(page)).toHaveCount(EDGE.rows);

      return timing.ms;
    });

    return print('detail', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'detail',
    label: 'NFR-04',
    limit: LIMIT.detail,
    what: 'NFR-04 деталь, медиана, мс',
    series,
  });
});

test('NFR-04 деталь → список ≤ 100 мс на PERF500-C50', async ({ page }) => {
  await selectEdge(page, EDGE.node, EDGE.edge);
  await clickEntry(page);
  await viewReady(page, EDGE.rows);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async (index) => {
      await rows(page)
        .nth(index % EDGE.rows)
        .locator('[data-row-key]')
        .click();
      await expect(byTestId(page, 'contract-detail')).toBeVisible();
      const timing = await timeTo(page, CDP, LIST, () =>
        page.getByRole('button', { name: 'Back to list' }).click(),
      );

      await expect(rows(page)).toHaveCount(EDGE.rows);

      return timing.ms;
    });

    return print('back-to-list', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'back-to-list',
    label: 'NFR-04',
    limit: LIMIT.back,
    what: 'NFR-04 деталь → список, медиана, мс',
    series,
  });
});

test('NFR-04 вход в цепочку через очередь ≤ 200 мс на PERF500-C50 (документ удержан)', async ({
  page,
}) => {
  await holdDocument(page);
  await checkChainRows(page);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectChain(page);
      await takeLog(page);
      const timing = await timeTo(page, CDP, CHAIN_VIEW, () => clickEntry(page));

      await chainReady(page);
      expect(contractsReads(PLACED, await takeLog(page)), 'вход в цепочку без чтения C').toBe(0);
      await backToSchema(page);

      return timing.ms;
    });

    return print('chain', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'chain',
    label: 'NFR-04',
    limit: LIMIT.chain,
    what: 'NFR-04 цепочка, медиана, мс',
    series,
  });
});

test('NFR-04 вход в цепочку через очередь с чтением файла C ≤ 400 мс на PERF500-C50', async ({
  page,
}) => {
  await checkChainRows(page);
  const series = async (seriesNumber: number) => {
    const { warm, values } = await runSeries(async () => {
      await selectChain(page);
      await takeLog(page);
      const timing = await timeTo(page, CDP, CHAIN_VIEW, () => clickEntry(page));

      await chainReady(page);
      expect(
        contractsReads(PLACED, await takeLog(page)),
        'вход в цепочку читает C',
      ).toBeGreaterThan(0);
      // без правок возврат отпускает C: следующий вход снова с чтением
      await backToSchema(page);

      return timing.ms;
    });

    return print('chain-read', seriesNumber, warm, values);
  };

  await verdict({
    page,
    cdp: CDP,
    machine: MACHINE,
    name: 'chain-read',
    label: 'NFR-04',
    limit: LIMIT.chainRead,
    what: 'NFR-04 цепочка с чтением, медиана, мс',
    series,
  });
});
