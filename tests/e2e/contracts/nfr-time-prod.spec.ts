// SSD-609 (CT-T7b): NFR-21б — автосохранение правки контракта на PERF500-C, production-сборка веба
// (playwright.nfr-prod.config.ts: vite build + vite preview, порт 1489; в dev не замеряется — решение владельца 18.12.2026).
// Оператор — решение владельца 19.12.2026 (лента SSD-480/SSD-609): самая длинная задача за окно записи, p95 по ≥ 20
// прогонам ≤ 50 мс (×4); busy окна — медиана ≤ 300 мс; максимум печатается для сведения. Окно записи — от правки
// («Saving», data-state=dirty) до «Saved» плюс два кадра. Журнал ручки: пишется C, файл схемы S — нет.
// Добавление, удаление и дублирование (SSD-810) меняют число контрактов: пишутся оба файла, C и S; окно и пороги те же.
// Между прогонами правка отменяется, отмена дожидается записи и в окно не входит.
// HEAVY1 (500 контрактов на одной связи, SSD-517 F4) — тот же замер без порога: владелец его не задал, только числа.
import { expect, test, type Page } from '@playwright/test';
import { box, editor, rows, saveStatus, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  WARMUP,
  calibrateClean,
  median,
  measure,
  openCdp,
  putPair,
  takeLog,
  type FixtureName,
} from './support/nfr';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

/** Прогонов записи в серии (оператор владельца: ≥ 20). */
const RUNS_IN_SERIES = 20;
const LIMIT = { longest: 50, busy: 300 } as const;

test.beforeEach(() => {
  // основной playwright.config.ts (dev-сервер) тоже видит этот файл: там замер не годится, вердикт — только в prod
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'NFR-21б — только на production-сборке: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(900_000);
});

/** p95 по ближайшему рангу: ceil(0,95·n)-е значение по возрастанию (при n = 20 — 19-е). */
function p95(xs: number[]): number {
  const sorted = [...xs].sort((left, right) => left - right);

  return sorted[Math.max(Math.ceil(0.95 * sorted.length) - 1, 0)] ?? 0;
}

type Runs = { longest: number[]; busy: number[]; wall: number[]; stretch: number };

/** Строка итога серии. */
function printSummary(name: string, out: Runs): void {
  console.log(
    `NFR-21b ${name} summary longest=${JSON.stringify(out.longest.map(Math.round))} p95=${Math.round(p95(out.longest))} max=${Math.round(Math.max(...out.longest))} busy=${JSON.stringify(out.busy.map(Math.round))} median=${Math.round(median(out.busy))} max=${Math.round(Math.max(...out.busy))} stretch=${out.stretch.toFixed(2)}`,
  );
}

/** Production-сборка, пара `fixture`, список контрактов связи e_000 из `count` строк. */
async function openList(page: Page, fixture: FixtureName, count: number) {
  const placed = await putPair(page, fixture);

  expect(
    await page.evaluate(() => document.querySelector('script[src*="/@vite/client"]') === null),
    'страница из production-сборки (нет клиента dev-сервера Vite)',
  ).toBe(true);
  await saved(page);
  await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
  await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(count);

  return placed;
}

/**
 * `RUNS_IN_SERIES` записей правки контракта (поле «Behavior» первого контракта связи e_000) после прогрева: самая
 * длинная задача, busy и стена окна записи каждой; в каждом прогоне журнал — записан C, не записан S.
 */
async function writeRuns(page: Page, fixture: FixtureName, count: number): Promise<Runs> {
  const placed = await openList(page, fixture, count);

  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const cdp = await openCdp(page);
  const machine = await calibrateClean(page, cdp, { label: 'NFR-21b' });
  const out: Runs = { longest: [], busy: [], wall: [], stretch: machine.stretch };

  for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
    await takeLog(page);
    await box(editor(page), 'Behavior').fill(`NFR-21b ${fixture} run ${index}`);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
    const sample = await measure(page, cdp, () => saved(page));
    const writes = (await takeLog(page))
      .filter((entry) => entry.op === 'writeText')
      .map((entry) => entry.path);

    expect(writes, `NFR-21б ${fixture}: записан файл контрактов`).toContain(placed.contractsPath);
    expect(writes, `NFR-21б ${fixture}: файл схемы не пишется`).not.toContain(placed.schemaPath);
    console.log(
      `NFR-21b ${fixture} k=${index}${index < WARMUP ? ' warm' : ''} longest=${Math.round(sample.longest)} busy=${Math.round(sample.busy)} wall=${sample.ms} longs=${JSON.stringify(sample.longs.map(Math.round))} writes=${JSON.stringify(writes)}`,
    );

    if (index < WARMUP) {
      continue;
    }

    out.longest.push(sample.longest);
    out.busy.push(sample.busy);
    out.wall.push(sample.ms);
  }

  printSummary(fixture, out);

  return out;
}

test('NFR-21б правка контракта на PERF500-C (prod): самая длинная задача за окно записи, p95 по 20 прогонам ≤ 50 мс', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
  expect(p95(runs.longest), 'NFR-21б p95 самой длинной задачи, мс').toBeLessThanOrEqual(
    LIMIT.longest * runs.stretch,
  );
});

test('NFR-21б правка контракта на PERF500-C (prod): busy окна записи, медиана по 20 прогонам ≤ 300 мс', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'PERF500-C', 5);

  expect(runs.busy.length).toBeGreaterThanOrEqual(20);
  expect(median(runs.busy), 'NFR-21б busy окна записи, медиана, мс').toBeLessThanOrEqual(
    LIMIT.busy * runs.stretch,
  );
});

// SSD-893, S-12: в файле контрактов лежит ещё и связь, которой в схеме нет. Каждый прогон - новый сеанс схемы: первая
// запись кладёт копию, вторая смотрит в файл и копии не кладёт. Окно и пороги те же.
test('SSD-893 S-12: первая и вторая запись EDGE200 с контрактами связи, которой нет в схеме (prod): p95 самой длинной задачи ≤ 50 мс, медиана busy ≤ 300 мс', async ({
  page,
}) => {
  const placed = await putPair(page, 'EDGE200');
  const doc = JSON.parse(placed.pair.contracts!) as { edges: Record<string, object[]> };

  doc.edges.e_lying = [{ id: 'c_lying', form: 'http', method: 'GET', path: '/lying' }];
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  const cdp = await openCdp(page);
  const { stretch } = await calibrateClean(page, cdp, { label: 'SSD-893' });
  const series = ['first', 'second'].map((name) => ({
    name,
    longest: [],
    busy: [],
    wall: [],
    stretch,
  }));
  const name = placed.contractsPath.split('/').pop()!;
  const backup = name.replace(/json$/, '<time>.bak.json');
  const added = [
    [`readBytes ${name}`, 'list schemas', `writeBytes ${backup}`],
    [`readBytes ${name}`],
  ];

  for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
    await page.evaluate(([path, body]) => window.__SSD_TEST__!.putFile(path!, body!), [
      placed.contractsPath,
      text,
    ] as const);
    await byTestId(page, 'btn-back').click();
    await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await saved(page);
    await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
    await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
    await byTestId(page, 'contracts-entry').click();
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();

    for (const [seriesIndex, out] of (series as Runs[]).entries()) {
      await takeLog(page);
      await box(editor(page), 'Behavior').fill(`SSD-893 run ${index} ${seriesIndex}`);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
      const sample = await measure(page, cdp, () => saved(page));
      const log = (await takeLog(page)).map(
        (entry) =>
          `${entry.op} ${entry.path
            .split('/')
            .pop()!
            .replace(/\d{8}T\d{6}Z(-\d+)?/, '<time>')}`,
      );

      expect(log.filter((call) => /contracts|^list /.test(call))).toEqual([
        ...added[seriesIndex]!,
        `writeText ${name}`,
      ]);

      if (index < WARMUP) {
        continue;
      }

      out.longest.push(sample.longest);
      out.busy.push(sample.busy);
      out.wall.push(sample.ms);
    }
  }

  for (const out of series) {
    printSummary(`EDGE200, an edge the diagram lacks, ${out.name} write`, out);
    expect(out.longest).toHaveLength(RUNS_IN_SERIES);
    expect
      .soft(p95(out.longest), `${out.name}: p95, мс`)
      .toBeLessThanOrEqual(LIMIT.longest * stretch);
    expect
      .soft(median(out.busy), `${out.name}: busy, медиана, мс`)
      .toBeLessThanOrEqual(LIMIT.busy * stretch);
  }
});

test('NFR-21б замер HEAVY1 (500 контрактов на одной связи, prod): числа без порога, пишется только C', async ({
  page,
}) => {
  const runs = await writeRuns(page, 'HEAVY1', 500);

  expect(runs.longest.length).toBeGreaterThanOrEqual(20);
});

/** Изменения числа контрактов: `act` — одно нажатие в списке, `rowsAfter` — строк списка после него (из пяти). */
const COUNT_OPS = [
  {
    id: 'add',
    title: 'добавление',
    rowsAfter: 6,
    act: (page: Page) => page.getByRole('button', { name: 'Add contract' }).click(),
  },
  {
    id: 'delete',
    title: 'удаление',
    rowsAfter: 4,
    act: (page: Page) =>
      rows(page).first().getByRole('button', { name: 'Delete contract' }).click(),
  },
  {
    id: 'duplicate',
    title: 'дублирование',
    rowsAfter: 6,
    act: (page: Page) =>
      rows(page).first().getByRole('button', { name: 'Duplicate', exact: true }).click(),
  },
] as const;

async function writesOf(page: Page): Promise<string[]> {
  return (await takeLog(page))
    .filter((entry) => entry.op === 'writeText')
    .map((entry) => entry.path);
}

for (const op of COUNT_OPS) {
  test(`NFR-21б ${op.title} контракта на PERF500-C (prod): p95 самой длинной задачи ≤ 50 мс и медиана busy ≤ 300 мс по 20 прогонам`, async ({
    page,
  }) => {
    const placed = await openList(page, 'PERF500-C', 5);
    const cdp = await openCdp(page);
    const machine = await calibrateClean(page, cdp, { label: 'NFR-21b' });
    const out: Runs = { longest: [], busy: [], wall: [], stretch: machine.stretch };
    const view = byTestId(page, 'contracts-view');

    for (let index = 0; index < WARMUP + RUNS_IN_SERIES; index++) {
      await takeLog(page);
      await op.act(page);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
      // запись ещё впереди: она целиком попадает в окно замера
      expect(await writesOf(page), `NFR-21б ${op.id}: запись до начала окна`).toEqual([]);
      const sample = await measure(page, cdp, () => saved(page));
      const writes = await writesOf(page);

      expect(writes, `NFR-21б ${op.id}: записан файл контрактов`).toContain(placed.contractsPath);
      expect(writes, `NFR-21б ${op.id}: записан файл схемы`).toContain(placed.schemaPath);

      // добавление и дублирование открывают новый контракт, строки списка видны после возврата
      if (op.id !== 'delete') {
        await page.getByRole('button', { name: 'Back to list' }).click();
      }

      await expect(rows(page)).toHaveCount(op.rowsAfter);
      console.log(
        `NFR-21b ${op.id} k=${index}${index < WARMUP ? ' warm' : ''} longest=${Math.round(sample.longest)} busy=${Math.round(sample.busy)} wall=${sample.ms} longs=${JSON.stringify(sample.longs.map(Math.round))} writes=${JSON.stringify(writes)}`,
      );
      // отмена вне окна: следующий прогон снова с пятью строками и без незаписанных правок
      await byTestId(page, 'btn-undo').click();
      await expect(rows(page)).toHaveCount(5);
      await expect(view).toHaveAttribute('data-level', 'list');
      await saved(page);

      if (index < WARMUP) {
        continue;
      }

      out.longest.push(sample.longest);
      out.busy.push(sample.busy);
      out.wall.push(sample.ms);
    }

    printSummary(op.id, out);
    expect(out.longest.length).toBeGreaterThanOrEqual(20);
    expect
      .soft(p95(out.longest), `NFR-21б ${op.id}: p95 самой длинной задачи, мс`)
      .toBeLessThanOrEqual(LIMIT.longest * out.stretch);
    expect
      .soft(median(out.busy), `NFR-21б ${op.id}: busy окна записи, медиана, мс`)
      .toBeLessThanOrEqual(LIMIT.busy * out.stretch);
  });
}
