// Time thresholds of the schema view with contracts against PERF500, both projects in one page.
// See docs/code/testing.md, "tests/e2e/contracts: the sheet with contracts".
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { visibleNodes, zoomOf } from '@tests/fixtures/performance/sheet';
import { box, editor, rows, saveStatus, saved } from '@tests/fixtures/contracts/two-files';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';
import {
  backToSchema,
  selectEdge,
  timeTo,
  type Target,
} from '@tests/e2e/contracts/support/measure';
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
  nextTwoFrames,
  startLongTasks,
  stopLongTasks,
  takeLog,
  type FixtureName,
} from '@tests/e2e/contracts/support/nfr';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

const NODES = 500;
const EDGES = 700;
const RUNS = WARMUP + SAMPLES;

/** How often each side is opened and how many samples one opening gives after the warm-up. */
interface Plan {
  blocks: number;
  samples: number;
}

const ONCE: Plan = { blocks: 1, samples: SAMPLES };
const THRICE: Plan = { blocks: 3, samples: SAMPLES };
const SPLIT: Plan = { blocks: 4, samples: SAMPLES };
const LONG: Plan = { blocks: 6, samples: 8 };
/** PERF500 is the base of the ratios; the other project of the page holds PERF500-C. */
const BASE = 'Alpha';
const WITH_CONTRACTS = 'Gamma';

const SHEET: Target = {
  all: [
    ['[data-testid=canvas-node]', NODES],
    ['[data-testid=canvas-edge]', EDGES],
  ],
};

/** Limits on the ratio to the base, docs/contracts/architecture.md. */
const RATIO = { nfr01: 1.1, nfr05: 1.1, nfr18: 1.15, nfr21a: 1.1 } as const;

let CDP: CDPSession;
const PATHS: Record<string, { schema: string; contracts: string }> = {};

/** The second project is made by the interface and its schema file replaced, so both live in one storage. */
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

  expect(written.length, 'write of the new schema file').toBe(1);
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

/** Both projects share one storage, so the calibration and the drift of the machine are the same for both. */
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

async function enterContracts(page: Page): Promise<void> {
  await selectEdge(page, 'n_000', 'e_000');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);
}

let HOLDS = 0;

/** Leaves the contracts of the edge read and written once, so the document is held while the sheet is measured. */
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

async function centre(page: Page, index: number) {
  const bounds = (await nodes(page).nth(index).boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

async function dragWithoutRelease(page: Page, index: number): Promise<void> {
  const { x, y } = await centre(page, index);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 20, { steps: 10 });
}

type Act = 'drag' | 'select' | 'type';

/**
 * 5+5 samples gave ratios from 0.80 to 1.33 around 0.99 in CI against a margin of 10 %.
 * The noise changes between samples and between openings, so both many samples and alternated blocks are needed.
 */
const PLANS: Record<Act | 'autosave', [Plan, Plan]> = {
  drag: [ONCE, SPLIT],
  select: [THRICE, LONG],
  type: [THRICE, LONG],
  autosave: [ONCE, LONG],
};

interface Sample {
  index: number;
  tag: string;
}

/** One sample of busy time; it ends with the autosave done, so that the next sample does not measure it. */
async function actSample(page: Page, act: Act, { index, tag }: Sample): Promise<number> {
  const target = nodes(page).nth(index);
  const { x, y } = await centre(page, index);

  if (act === 'drag') {
    const zoom = await zoomOf(page);
    const before = (await target.boundingBox())!;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await nextTwoFrames(page);
    await startLongTasks(page);
    const baseline = await busyMs(CDP);

    for (let step = 1; step <= 30; step++) {
      await page.mouse.move(x - step * 4 * zoom, y - step * 2 * zoom);
      await nextTwoFrames(page);
    }

    const busy = (await busyMs(CDP)) - baseline;

    await stopLongTasks(page);
    await page.mouse.up();
    const after = (await target.boundingBox())!;

    expect(
      Math.abs(after.x - before.x) + Math.abs(after.y - before.y),
      'the node moved',
    ).toBeGreaterThan(20);
    await saved(page);

    return busy;
  }

  if (act === 'select') {
    await startLongTasks(page);
    const baseline = await busyMs(CDP);

    await page.mouse.click(x, y);
    await expect(target).toHaveAttribute('data-selected', 'true');
    await nextTwoFrames(page);
    await byTestId(page, 'inspector-edge-row').first().click();
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await nextTwoFrames(page);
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
  await nextTwoFrames(page);
  await startLongTasks(page);
  const baseline = await busyMs(CDP);

  for (const char of tag) {
    await page.keyboard.type(char);
    await nextTwoFrames(page);
  }

  const busy = (await busyMs(CDP)) - baseline;

  await stopLongTasks(page);
  await expect(field).toHaveValue(tag);
  await expect(target).toContainText(tag);
  await saved(page);

  return busy;
}

interface Verdict {
  name: string;
  limit: number;
  what: string;
}

/**
 * The ratio is not stretched by the calibration: both sides are taken on one machine.
 * Above the limit a second series in the reverse order decides together with the first, by the pooled medians.
 */
async function ratioVerdict(
  page: Page,
  { name, limit, what }: Verdict,
  pair: (seriesNumber: number) => Promise<{ base: number[]; cand: number[] }>,
): Promise<void> {
  const startedAt = Date.now();
  const first = await pair(1);
  const firstRatio = median(first.cand) / median(first.base);

  console.log(
    `${name} series=1 base=${JSON.stringify(first.base.map(Math.round))} cand=${JSON.stringify(first.cand.map(Math.round))} ratio=${firstRatio.toFixed(3)} limit=${limit}`,
  );

  if (firstRatio <= limit) {
    console.log(`${name} verdict series=1 ratio=${firstRatio.toFixed(3)} limit=${limit}`);
    expect(firstRatio, what).toBeLessThanOrEqual(limit);

    return;
  }

  // The second series can be nine times longer than the first (`LONG` after `ONCE`)
  test.info().setTimeout(test.info().timeout + 10 * (Date.now() - startedAt) + 30_000);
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
  expect(ratio, `${what}, two series`).toBeLessThanOrEqual(limit);
}

async function samples(count: number, one: (index: number) => Promise<number>): Promise<number[]> {
  const all: number[] = [];

  for (let index = 0; index < WARMUP + count; index++) {
    all.push(await one(index));
  }

  return all.slice(WARMUP);
}

/** The sides take turns by blocks, and series 2 starts with the other side: a slow stretch of two blocks hits both. */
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
  ['drag', 'of node dragging'],
  ['select', 'of node and edge selection'],
  ['type', 'of typing a name character by character'],
];

for (const isHeld of [false, true]) {
  for (const [act, label] of ACTS) {
    const when = isHeld
      ? 'after entry with an edit (the contracts document is held)'
      : 'before entering contracts';

    test(`busy time ${label} on PERF500-C ≤ +10 % of PERF500, ${when}`, async ({ page }) => {
      await ratioVerdict(
        page,
        {
          name: `NFR-01 ${act}${isHeld ? ' held' : ''}`,
          limit: RATIO.nfr01,
          what: `${label}: busy PERF500-C / PERF500`,
        },
        (seriesNumber) =>
          alternated(seriesNumber, PLANS[act][seriesNumber - 1]!, async (name, count, block) => {
            await openProject(page, name);

            if (isHeld && name === WITH_CONTRACTS) {
              await holdDocument(page);
            }

            const middle = await visibleNodes(page, WARMUP + count);
            const values = await samples(count, (index) =>
              actSample(page, act, {
                index: middle[index]!,
                tag: `R${block}${index}${seriesNumber === 1 ? 'x' : 'y'}${name[0]}`,
              }),
            );

            await leave(page);

            return values;
          }),
      );
    });
  }
}

test('opening PERF500-C ≤ +15 % of opening PERF500', async ({ page }) => {
  await ratioVerdict(
    page,
    { name: 'NFR-18 open', limit: RATIO.nfr18, what: 'opening PERF500-C / PERF500' },
    async (seriesNumber) => {
      const base: number[] = [];
      const cand: number[] = [];

      for (let run = 0; run < RUNS; run++) {
        // In pairs, the order in a pair alternating, so the drift of the machine is split evenly
        const order =
          (run % 2 === 0) === (seriesNumber === 1)
            ? [BASE, WITH_CONTRACTS]
            : [WITH_CONTRACTS, BASE];

        for (const name of order) {
          const timing = await timeTo(page, { cdp: CDP, target: SHEET }, () =>
            openProject(page, name),
          );

          if (name === WITH_CONTRACTS) {
            expect(
              (await takeLog(page)).filter(
                (entry) => entry.path === PATHS[WITH_CONTRACTS]!.contracts,
              ),
              'opening does not touch the contracts file',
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

test('"Back to diagram" → sheet ready ≤ 110 % of opening the same PERF500-C schema', async ({
  page,
}) => {
  const verdict = { name: 'NFR-05 back', limit: RATIO.nfr05, what: '"Back to diagram" / opening' };

  await ratioVerdict(page, verdict, async () => {
    const base: number[] = [];
    const cand: number[] = [];

    for (let run = 0; run < RUNS; run++) {
      base.push(
        (await timeTo(page, { cdp: CDP, target: SHEET }, () => openProject(page, WITH_CONTRACTS)))
          .ms,
      );
      await enterContracts(page);
      cand.push((await timeTo(page, { cdp: CDP, target: SHEET }, () => backToSchema(page))).ms);
      await leave(page);
    }

    return { base: base.slice(WARMUP), cand: cand.slice(WARMUP) };
  });
});

for (const isHeld of [false, true]) {
  const state = isHeld ? 'contracts loaded and clean' : 'contracts not loaded';

  test(`autosave of a schema edit on PERF500-C (${state}): the contracts are not written, busy ≤ 110 % of PERF500`, async ({
    page,
  }) => {
    const side = async (name: string, count: number): Promise<number[]> => {
      await openProject(page, name);

      if (isHeld && name === WITH_CONTRACTS) {
        await holdDocument(page);
      }

      const middle = await visibleNodes(page, WARMUP + count);
      const values = await samples(count, async (index) => {
        await dragWithoutRelease(page, middle[index]!);
        await takeLog(page);
        const sample = await measure(page, CDP, async () => {
          await page.mouse.up();
          await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
          await saved(page);
        });
        const log = await takeLog(page);
        const writes = log.filter((entry) => entry.op === 'writeText').map((entry) => entry.path);

        expect(writes, `${name}: the schema file is written`).toContain(PATHS[name]!.schema);
        expect(
          log.filter((entry) => entry.path.endsWith('.contracts.json')),
          `${name}: the contracts file is neither read nor written`,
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
      {
        name: `NFR-21a${isHeld ? ' held' : ''}`,
        limit: RATIO.nfr21a,
        what: `autosave busy time PERF500-C / PERF500 (${state})`,
      },
      (seriesNumber) => alternated(seriesNumber, PLANS.autosave[seriesNumber - 1]!, side),
    );
  });
}
