// SSD-609 (CT-T7b): пороги времени вида схемы с контрактами — NFR-01, NFR-05, NFR-18, NFR-21а (architecture.md §5.1
// «Под Б», методика §5.3). Сравнение PERF500-C с PERF500 идёт в ОДНОЙ странице: оба проекта лежат в одном хранилище в
// памяти (C подложен ручкой `putFile`, без `?storage=session`) и открываются по очереди, так что калибровка ×4 и дрейф
// машины у них общие. Серия — прогрев плюс медиана замеров; отношение выше порога — повторная калибровка и вторая серия в
// обратном порядке, вердикт по объединённым медианам (как `verdict`, коммит b6bd58b). Сколько замеров в серии и как
// чередуются стороны — `PLANS` и `alternated` (SSD-781). Действия NFR-01 повторяют PERF500
// (tests/e2e/editor/performance.spec.ts: перетаскивание 30 шагов, выделение узла и связи, посимвольный ввод имени; у
// PERF500 в нём девять знаков, здесь пять-шесть); окно замера без хвоста автосохранения: после каждого замера ждём
// «Saved» (автосохранение меряет NFR-21).
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { box, editor, rows, saveStatus, saved } from '@tests/fixtures/contracts/two-files';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';
import {
  SAMPLES,
  WARMUP,
  buildFixture,
  busyMs,
  calibrateClean,
  measure,
  median,
  openCdp,
  pooledMedian,
  putPair,
  settle,
  startLongTasks,
  stopLongTasks,
  takeLog,
  type FixtureName,
} from './support/nfr';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

const NODES = 500;
const EDGES = 700;
const RUNS = WARMUP + SAMPLES;

/** План серии: сколько раз открыть каждую сторону и сколько замеров снять за одно открытие (сверх прогрева). */
type Plan = { blocks: number; samples: number };
/** Одна пара блоков по пять замеров. */
const ONCE: Plan = { blocks: 1, samples: SAMPLES };
/** 15 замеров на сторону. */
const THRICE: Plan = { blocks: 3, samples: SAMPLES };
/** 20 замеров на сторону. */
const SPLIT: Plan = { blocks: 4, samples: SAMPLES };
/** 48 замеров на сторону. */
const LONG: Plan = { blocks: 6, samples: 8 };
/** Проекты одной страницы: база PERF500 и PERF500-C. */
const BASE = 'Alpha';
const WITH_CONTRACTS = 'Gamma';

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

const SHEET: Target = {
  all: [
    ['[data-testid=canvas-node]', NODES],
    ['[data-testid=canvas-edge]', EDGES],
  ],
};

/** Пороги-отношения (§5.1): NFR-01 и NFR-21а ≤ 110 %, NFR-18 ≤ 115 %, NFR-05 ≤ 110 %. */
const RATIO = { nfr01: 1.1, nfr05: 1.1, nfr18: 1.15, nfr21a: 1.1 } as const;

let CDP: CDPSession;
const PATHS: Record<string, { schema: string; contracts: string }> = {};

/** Второй проект той же страницы: создаётся интерфейсом, его файл схемы заменяется фикстурой (как в `putPair`). */
async function addProject(page: Page, name: string, fixture: FixtureName): Promise<void> {
  await saved(page);
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(name);
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await takeLog(page);
  await byTestId(page, 'create-first-schema').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const schemaId = await byTestId(page, 'schema-item').first().getAttribute('data-schema-id');
  const written = (await takeLog(page)).filter(
    (entry) =>
      entry.op === 'writeText' &&
      /\/schemas\/[^/]+\.json$/.test(entry.path) &&
      !entry.path.endsWith('.contracts.json'),
  );

  expect(written.length, 'запись файла новой схемы').toBe(1);
  const schema = written[0]!.path;

  PATHS[name] = { schema, contracts: schema.replace(/\.json$/, '.contracts.json') };
  const text = buildFixture(fixture, schemaId!).schema;

  await page.evaluate(([path, content]) => window.__SSD_TEST__!.putFile(path!, content!), [
    schema,
    text,
  ] as const);
  await saved(page);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: name })).toBeVisible();
}

/** PERF500-C («Gamma») и PERF500 («Alpha») в одном хранилище, страница — на списке проектов, калибровка снята. */
async function twoProjects(page: Page): Promise<void> {
  const placed = await putPair(page, 'PERF500-C', { project: WITH_CONTRACTS });

  PATHS[WITH_CONTRACTS] = { schema: placed.schemaPath, contracts: placed.contractsPath };
  await addProject(page, BASE, 'PERF500');
  CDP = await openCdp(page);
  const clean = await calibrateClean(page, CDP, { label: 'NFR-SHEET' });

  console.log(
    `NFR-SHEET machine applied=${clean.applied.toFixed(2)} stretch=${clean.stretch.toFixed(2)}`,
  );
  await takeLog(page);
}

async function openProject(page: Page, name: string): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: name }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(nodes(page)).toHaveCount(NODES, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(EDGES, { timeout: 30_000 });
}

async function leave(page: Page): Promise<void> {
  await saved(page);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: BASE })).toBeVisible();
}

async function selectEdge(page: Page, node: string, edge: string): Promise<void> {
  await page.locator(`[data-testid=canvas-node][data-node-id="${node}"]`).dispatchEvent('click');
  await page.locator(`[data-testid=inspector-edge-row][data-edge-id="${edge}"]`).click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

async function enterContracts(page: Page): Promise<void> {
  await selectEdge(page, 'n_000', 'e_000');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);
}

async function backToSchema(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(nodes(page)).toHaveCount(NODES, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(EDGES, { timeout: 30_000 });
}

let HOLDS = 0;

/** Вход с правкой контракта: документ C удержан (§5.1 NFR-01 «Под Б»), записан, лист снова показан. */
async function holdDocument(page: Page): Promise<void> {
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill(`NFR held ${++HOLDS}`);
  await saved(page);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(5);
  await backToSchema(page);
}

/** Узлы, целиком видимые на листе, по одному из каждых трёх ближайших к середине (как PERF500). */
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
  const picked = found.filter((_, index) => index % 3 === 0).slice(0, count);

  expect(picked.length, 'на листе видно достаточно узлов для замера').toBe(count);

  return picked;
}

async function centre(page: Page, index: number) {
  const bounds = (await nodes(page).nth(index).boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

async function zoomOf(page: Page): Promise<number> {
  return page.evaluate(() => {
    const element = document.querySelector('.react-flow__viewport') as HTMLElement;

    return new DOMMatrixReadOnly(getComputedStyle(element).transform).a;
  });
}

type Act = 'drag' | 'select' | 'type';

/**
 * Планы первой и второй серии (SSD-781). Отношение медиан 5+5 в CI (два воркера, прогоны 51614806799 и 51620741609)
 * шло от 0,80 до 1,33 вокруг 0,99: разброс 14 % при запасе порога 10 %, ложными красными были и выделение, и ввод.
 * Шум меняется и от замера к замеру, и от открытия к открытию, поэтому много замеров в одном блоке не помогает: нужны
 * и замеры, и чередование сторон. Вторую серию снимают, только если первая выше порога, поэтому широкой сделана она;
 * первая у коротких и шумных выделения и ввода — по три блока, чтобы замедление ×1,3 не проходило по ней случайно.
 */
const PLANS: Record<Act | 'autosave', [Plan, Plan]> = {
  drag: [ONCE, SPLIT],
  select: [THRICE, LONG],
  type: [THRICE, LONG],
  autosave: [ONCE, LONG],
};

/** Один замер NFR-01 (busy, мс) — копия действий PERF500; после него автосохранение доходит до конца. */
async function actSample(page: Page, act: Act, index: number, tag: string): Promise<number> {
  const target = nodes(page).nth(index);
  const { x, y } = await centre(page, index);

  if (act === 'drag') {
    const zoom = await zoomOf(page);
    const before = (await target.boundingBox())!;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await settle(page);
    await startLongTasks(page);
    const baseline = await busyMs(CDP);

    for (let step = 1; step <= 30; step++) {
      await page.mouse.move(x - step * 4 * zoom, y - step * 2 * zoom);
      await settle(page);
    }

    const busy = (await busyMs(CDP)) - baseline;

    await stopLongTasks(page);
    await page.mouse.up();
    const after = (await target.boundingBox())!;

    expect(
      Math.abs(after.x - before.x) + Math.abs(after.y - before.y),
      'узел сдвинулся',
    ).toBeGreaterThan(20);
    await saved(page);

    return busy;
  }

  if (act === 'select') {
    await startLongTasks(page);
    const baseline = await busyMs(CDP);

    await page.mouse.click(x, y);
    await expect(target).toHaveAttribute('data-selected', 'true');
    await settle(page);
    await byTestId(page, 'inspector-edge-row').first().click();
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await settle(page);
    const busy = (await busyMs(CDP)) - baseline;

    await stopLongTasks(page);

    return busy;
  }

  await page.mouse.click(x, y);
  await expect(target).toHaveAttribute('data-selected', 'true');
  const field = byTestId(page, 'inspector-name');

  await field.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await settle(page);
  await startLongTasks(page);
  const baseline = await busyMs(CDP);

  for (const char of tag) {
    await page.keyboard.type(char);
    await settle(page);
  }

  const busy = (await busyMs(CDP)) - baseline;

  await stopLongTasks(page);
  await expect(field).toHaveValue(tag);
  await expect(target).toContainText(tag);
  await saved(page);

  return busy;
}

/**
 * Вердикт по отношению медиан кандидата к базе (порог `limit`, отношение не растягивается калибровкой: обе стороны
 * сняты на одной машине). Первая серия прошла — готово; иначе повторная калибровка, вторая серия (`pair(2)`, обратный
 * порядок) и вердикт по объединённым медианам. Печатает сырые серии и строку verdict.
 */
async function ratioVerdict(
  page: Page,
  name: string,
  limit: number,
  what: string,
  pair: (seriesNumber: number) => Promise<{ base: number[]; cand: number[] }>,
): Promise<void> {
  const t0 = Date.now();
  const first = await pair(1);
  const r1 = median(first.cand) / median(first.base);

  console.log(
    `${name} series=1 base=${JSON.stringify(first.base.map(Math.round))} cand=${JSON.stringify(first.cand.map(Math.round))} ratio=${r1.toFixed(3)} limit=${limit}`,
  );

  if (r1 <= limit) {
    console.log(`${name} verdict series=1 ratio=${r1.toFixed(3)} limit=${limit}`);
    expect(r1, what).toBeLessThanOrEqual(limit);

    return;
  }

  // вторая серия бывает в девять раз длиннее первой (`LONG` после `ONCE`)
  test.info().setTimeout(test.info().timeout + 10 * (Date.now() - t0) + 30_000);
  const clean = await calibrateClean(page, CDP, { label: 'NFR-SHEET' });

  console.log(
    `NFR-SHEET machine applied=${clean.applied.toFixed(2)} stretch=${clean.stretch.toFixed(2)}`,
  );
  const second = await pair(2);
  const base = [...first.base, ...second.base];
  const cand = [...first.cand, ...second.cand];
  const ratio = pooledMedian(cand) / pooledMedian(base);

  console.log(
    `${name} series=2 base=${JSON.stringify(second.base.map(Math.round))} cand=${JSON.stringify(second.cand.map(Math.round))} verdict pooled ratio=${ratio.toFixed(3)} limit=${limit}`,
  );
  expect(ratio, `${what}, две серии`).toBeLessThanOrEqual(limit);
}

/** Прогрев и `count` замеров `one(index)` на открытом проекте; прогрев отбрасывается. */
async function samples(count: number, one: (index: number) => Promise<number>): Promise<number[]> {
  const all: number[] = [];

  for (let index = 0; index < WARMUP + count; index++) {
    all.push(await one(index));
  }

  return all.slice(WARMUP);
}

/**
 * Серия `series` по плану: блоки сторон через один (серия 1 начинается с базы, серия 2 — с C), так что медленный
 * отрезок в два блока достаётся обеим сторонам. `side` открывает проект, снимает блок и уходит с листа.
 */
async function alternated(
  series: number,
  plan: Plan,
  side: (name: string, count: number, block: number) => Promise<number[]>,
): Promise<{ base: number[]; cand: number[] }> {
  const base: number[] = [];
  const cand: number[] = [];

  for (let block = 0; block < 2 * plan.blocks; block++) {
    const name = (block % 2 === 0) === (series === 1) ? BASE : WITH_CONTRACTS;

    (name === BASE ? base : cand).push(...(await side(name, plan.samples, block)));
  }

  return { base, cand };
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(900_000);
  await twoProjects(page);
});

const ACTS: [Act, string][] = [
  ['drag', 'перетаскивания узла'],
  ['select', 'выделения узла и связи'],
  ['type', 'посимвольного ввода имени'],
];

for (const held of [false, true]) {
  for (const [act, label] of ACTS) {
    const when = held ? 'после входа с правкой (документ C удержан)' : 'до входа в контракты';

    test(`NFR-01 busy ${label} на PERF500-C ≤ +10 % к PERF500, ${when}`, async ({ page }) => {
      await ratioVerdict(
        page,
        `NFR-01 ${act}${held ? ' held' : ''}`,
        RATIO.nfr01,
        `NFR-01 ${label}: busy PERF500-C / PERF500`,
        (seriesNumber) =>
          alternated(seriesNumber, PLANS[act][seriesNumber - 1]!, async (name, count, block) => {
            await openProject(page, name);

            if (held && name === WITH_CONTRACTS) {
              await holdDocument(page);
            }

            const middle = await visibleNodes(page, WARMUP + count);
            const values = await samples(count, (index) =>
              actSample(
                page,
                act,
                middle[index]!,
                `R${block}${index}${seriesNumber === 1 ? 'x' : 'y'}${name[0]}`,
              ),
            );

            await leave(page);

            return values;
          }),
      );
    });
  }
}

test('NFR-18 открытие PERF500-C ≤ +15 % к открытию PERF500', async ({ page }) => {
  await ratioVerdict(
    page,
    'NFR-18 open',
    RATIO.nfr18,
    'NFR-18 открытие PERF500-C / PERF500',
    async (seriesNumber) => {
      const base: number[] = [];
      const cand: number[] = [];

      for (let run = 0; run < RUNS; run++) {
        // попарно, порядок в паре чередуется (в серии 2 — с другого конца): дрейф машины делится поровну
        const order =
          (run % 2 === 0) === (seriesNumber === 1)
            ? [BASE, WITH_CONTRACTS]
            : [WITH_CONTRACTS, BASE];

        for (const name of order) {
          const timing = await timeTo(page, CDP, SHEET, () => openProject(page, name));

          if (name === WITH_CONTRACTS) {
            expect(
              (await takeLog(page)).filter(
                (entry) => entry.path === PATHS[WITH_CONTRACTS]!.contracts,
              ),
              'NFR-18: открытие не трогает файл C',
            ).toEqual([]);
          }

          (name === BASE ? base : cand).push(timing.ms);
          await leave(page);
          await takeLog(page);
        }
      }

      return { base: base.slice(WARMUP), cand: cand.slice(WARMUP) };
    },
  );
});

test('NFR-05 «К схеме» → лист готов ≤ 110 % открытия той же схемы PERF500-C', async ({ page }) => {
  await ratioVerdict(page, 'NFR-05 back', RATIO.nfr05, 'NFR-05 «К схеме» / открытие', async () => {
    const base: number[] = [];
    const cand: number[] = [];

    for (let run = 0; run < RUNS; run++) {
      base.push((await timeTo(page, CDP, SHEET, () => openProject(page, WITH_CONTRACTS))).ms);
      await enterContracts(page);
      cand.push((await timeTo(page, CDP, SHEET, () => backToSchema(page))).ms);
      await leave(page);
    }

    return { base: base.slice(WARMUP), cand: cand.slice(WARMUP) };
  });
});

for (const held of [false, true]) {
  const state = held ? 'контракты загружены и чисты' : 'контракты не загружены';

  test(`NFR-21а автосохранение правки схемы на PERF500-C (${state}): C не пишется, busy ≤ 110 % к PERF500`, async ({
    page,
  }) => {
    const side = async (name: string, count: number): Promise<number[]> => {
      await openProject(page, name);

      if (held && name === WITH_CONTRACTS) {
        await holdDocument(page);
      }

      const middle = await visibleNodes(page, WARMUP + count);
      const values = await samples(count, async (index) => {
        const { x, y } = await centre(page, middle[index]!);

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 40, y - 20, { steps: 10 });
        await takeLog(page);
        const sample = await measure(page, CDP, async () => {
          await page.mouse.up();
          await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
          await saved(page);
        });
        const log = await takeLog(page);
        const writes = log.filter((entry) => entry.op === 'writeText').map((entry) => entry.path);

        expect(writes, `NFR-21а ${name}: записан файл схемы`).toContain(PATHS[name]!.schema);
        expect(
          log.filter((entry) => entry.path.endsWith('.contracts.json')),
          `NFR-21а ${name}: файл контрактов не читается и не пишется`,
        ).toEqual([]);
        console.log(
          `NFR-21a ${name} k=${index} writes=${JSON.stringify(writes)} longest=${sample.longest}`,
        );

        return sample.busy;
      });

      await leave(page);

      return values;
    };

    await ratioVerdict(
      page,
      `NFR-21a${held ? ' held' : ''}`,
      RATIO.nfr21a,
      `NFR-21а busy автосохранения PERF500-C / PERF500 (${state})`,
      (seriesNumber) => alternated(seriesNumber, PLANS.autosave[seriesNumber - 1]!, side),
    );
  });
}
