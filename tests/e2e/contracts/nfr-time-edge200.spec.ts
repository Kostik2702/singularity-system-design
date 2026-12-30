// SSD-609 (CT-T7b): пороги времени на одной длинной связи EDGE200 (200 контрактов, у первого 50 полей тела и пример
// 1000 строк; tests/fixtures/performance/generate-contracts.ts) — NFR-06 (ввод) и NFR-09 (прокрутка), architecture.md
// §5.1, методика §5.3, требования NFR-06/NFR-09 (requirements.md, таблица НФТ): busy на одно нажатие в поле описания
// и в полях имени и описания блока из 50 полей — медиана ≤ 16 мс для описания контракта и ≤ 22 мс для ячеек (решение владельца
// 2026-12-20, лента SSD-446: браузерная раскладка и живая подпись шага, SSD-634/637/640), 95-й процентиль ≤ 50 мс,
// ни одной задачи > 100 мс за 50 нажатий;
// прокрутка списка сверху вниз колесом за ≈ 2 с — 0 задач > 50 мс. Калибровка ×4; пороги растягиваются на stretch.
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { blockOf, editor, rows, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  busyMs,
  calibrateClean,
  median,
  openCdp,
  putPair,
  settle,
  startLongTasks,
  stopLongTasks,
  verdict,
  type Machine,
} from './support/nfr';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

const CONTRACTS = 200;
const PRESSES = 50;
const WARM_PRESSES = 5;
const LIMIT = { median: 16, medianField: 22, p95: 50, task06: 100, task09: 50 } as const;

let CDP: CDPSession;
let MACHINE: Machine;

/** 95-й процентиль по ближайшему рангу: ceil(0,95·n)-е значение по возрастанию. */
function p95(xs: number[]): number {
  const sorted = [...xs].sort((left, right) => left - right);

  return sorted[Math.max(Math.ceil(0.95 * sorted.length) - 1, 0)] ?? 0;
}

/** Список EDGE200 открыт: связь e_000 (n_000 вне видимой части листа выделяется событием click), 200 строк. */
async function openList(page: Page): Promise<void> {
  await putPair(page, 'EDGE200');
  await saved(page);
  await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
  await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(CONTRACTS);
}

/** Правка первого контракта (50 полей тела, пример 1000 строк). */
async function editBig(page: Page): Promise<void> {
  await rows(page).first().locator('[data-row-key]').click();
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  // контроль, что это большой контракт: 50 полей тела
  expect(
    await editor(page).getByRole('textbox', { name: 'Field', exact: true }).count(),
  ).toBeGreaterThanOrEqual(50);
}

/** Поле ввода: подпись для названия теста, где его искать и порог медианы busy нажатия (мс). */
const FIELDS: [string, (page: Page) => Locator, number][] = [
  [
    'описание',
    (page) => editor(page).getByRole('textbox', { name: 'Behavior', exact: true }),
    LIMIT.median,
  ],
  [
    'имя поля в блоке из 50 полей',
    (page) => editor(page).getByRole('textbox', { name: 'Field', exact: true }).first(),
    LIMIT.medianField,
  ],
  // ячейка той же таблицы, что и имя поля: порог тот же (SSD-816, G-12)
  [
    'описание поля в блоке из 50 полей',
    (page) =>
      blockOf(editor(page), 'Request body')
        .getByRole('textbox', { name: 'Description', exact: true })
        .first(),
    LIMIT.medianField,
  ],
];

/** 50 нажатий в поле: busy каждого (TaskDuration от нажатия до двух кадров) и длинные задачи всей серии. */
async function typing(
  page: Page,
  field: Locator,
  tag: string,
): Promise<{ busy: number[]; longs: number[] }> {
  await field.click();
  await page.keyboard.press('End');

  for (let i = 0; i < WARM_PRESSES; i++) {
    await page.keyboard.type('w');
  }

  await settle(page);
  const before = await field.inputValue();
  const busy: number[] = [];

  await startLongTasks(page);

  for (let i = 0; i < PRESSES; i++) {
    await settle(page);
    const baseline = await busyMs(CDP);

    await page.keyboard.type(tag[i % tag.length]!);
    await settle(page);
    busy.push((await busyMs(CDP)) - baseline);
  }

  const longs = await stopLongTasks(page, 'keep');

  // контроль, что меряли ввод: в поле добавились все 50 знаков
  expect((await field.inputValue()).length).toBe(before.length + PRESSES);
  await saved(page);

  return { busy, longs };
}

test.beforeEach(async ({ page }) => {
  // абсолютный порог: вердикт только на production-сборке (решение владельца, лента SSD-609 18:37)
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'абсолютный порог — только на production-сборке: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(900_000);
  await openList(page);
  CDP = await openCdp(page);
  MACHINE = await calibrateClean(page, CDP, { label: 'NFR-EDGE200' });
});

for (const [label, fieldOf, medianLimit] of FIELDS) {
  test(`NFR-06 ввод на EDGE200 (${label}): busy нажатия, медиана ≤ ${medianLimit} мс`, async ({
    page,
  }) => {
    await editBig(page);
    await verdict({
      page,
      cdp: CDP,
      machine: MACHINE,
      name: `typing-median ${label}`,
      label: 'NFR-06',
      limit: medianLimit,
      what: `NFR-06 busy нажатия (${label}), медиана, мс`,
      series: async (seriesNumber) => {
        const { busy, longs } = await typing(
          page,
          fieldOf(page),
          seriesNumber === 1 ? 'abcdefghij' : 'klmnopqrst',
        );

        console.log(
          `NFR-06 ${label} series=${seriesNumber} busy=${JSON.stringify(busy.map(Math.round))} median=${median(busy).toFixed(1)} p95=${p95(busy).toFixed(1)} longs=${JSON.stringify(longs.map(Math.round))}`,
        );

        return busy;
      },
    });
  });

  test(`NFR-06 ввод на EDGE200 (${label}): busy нажатия, 95-й процентиль ≤ 50 мс`, async ({
    page,
  }) => {
    await editBig(page);
    const { busy, longs } = await typing(page, fieldOf(page), 'abcdefghij');
    const limit = LIMIT.p95 * MACHINE.stretch;

    console.log(
      `NFR-06 ${label} p95 busy=${JSON.stringify(busy.map(Math.round))} p95=${p95(busy).toFixed(1)} limit=${Math.round(limit)} longs=${JSON.stringify(longs.map(Math.round))}`,
    );
    expect(p95(busy), `NFR-06 busy нажатия (${label}), p95, мс`).toBeLessThanOrEqual(limit);
  });

  test(`NFR-06 ввод на EDGE200 (${label}): ни одной задачи > 100 мс за 50 нажатий`, async ({
    page,
  }) => {
    await editBig(page);
    const { busy, longs } = await typing(page, fieldOf(page), 'abcdefghij');
    const limit = LIMIT.task06 * MACHINE.stretch;

    console.log(
      `NFR-06 ${label} tasks longs=${JSON.stringify(longs.map(Math.round))} limit=${Math.round(limit)} busy=${JSON.stringify(busy.map(Math.round))}`,
    );
    expect(
      longs.filter((duration) => duration > limit),
      `NFR-06 задачи > 100 мс за 50 нажатий (${label})`,
    ).toEqual([]);
  });
}

test('NFR-09 прокрутка списка EDGE200 сверху вниз колесом за ≈ 2 с — 0 задач > 50 мс', async ({
  page,
}) => {
  // прокручиваемый предок строк списка
  const max = await page.evaluate(() => {
    let element: HTMLElement | null = document.querySelector('[data-testid=contract-row]');

    while (
      element &&
      !(
        element.scrollHeight > element.clientHeight + 1 &&
        /(auto|scroll)/.test(getComputedStyle(element).overflowY)
      )
    ) {
      element = element.parentElement;
    }

    if (!element) {
      throw new Error('нет прокручиваемого предка у строк списка');
    }

    element.setAttribute('data-nfr-scroll', '1');

    return element.scrollHeight - element.clientHeight;
  });

  expect(max, 'список длиннее окна').toBeGreaterThan(2000);
  const list = page.locator('[data-nfr-scroll="1"]');
  const top = () => list.evaluate((element) => element.scrollTop);
  const bounds = (await list.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  const steps = 60; // по два кадра на шаг: ≈ 2 с при 60 кадрах/с
  const delta = Math.ceil(max / steps) + 20;
  const pass = async (sign: 1 | -1) => {
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, sign * delta);
      await settle(page);
    }
  };

  // прогрев: вниз и обратно наверх
  await pass(1);
  await pass(-1);
  await expect.poll(top).toBe(0);
  const limit = LIMIT.task09 * MACHINE.stretch;

  for (let round = 1; round <= 2; round++) {
    await startLongTasks(page);
    const t0 = Date.now();

    await pass(1);
    const wall = Date.now() - t0;
    const longs = await stopLongTasks(page, 'keep');

    await expect.poll(top, 'прокрутка дошла до конца списка').toBeGreaterThanOrEqual(max - 2);
    console.log(
      `NFR-09 pass=${round} wall=${wall} max=${max} delta=${delta} longs=${JSON.stringify(longs.map(Math.round))} limit=${Math.round(limit)}`,
    );
    expect(
      longs.filter((duration) => duration > limit),
      `NFR-09 задачи > 50 мс за прокрутку (проход ${round})`,
    ).toEqual([]);
    await pass(-1);
    await expect.poll(top).toBe(0);
  }
});
