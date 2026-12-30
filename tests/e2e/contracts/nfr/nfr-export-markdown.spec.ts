// Fast Markdown export: the whole project against a time limit, a schema without contracts against version 0.1.0. See
// docs/code/testing.md, "tests/e2e/contracts: measurements".
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { nodes, openEmptySheet, replaceEmptySheet, byTestId } from '@tests/e2e/editor/support';
import {
  calibrateClean,
  measure,
  median,
  openCdp,
  pooledMedian,
  putPair,
  runSeries,
  takeLog,
  verdict,
} from '@tests/e2e/contracts/support/nfr';
import { viteBuild } from '@tests/e2e/contracts/support/vite-build';

test.use({ locale: 'en-US' });

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const GIT_DIR = process.env.NFR_GIT_DIR ?? ROOT;
const V010 = 'v0.1.0';
const LIMIT_MS = 2000;
const LIMIT_AGAINST_010 = 1.05;
const BIG = readFileSync(join(ROOT, 'tests/fixtures/performance/big-500-700.schema.json'), 'utf8');

interface ExportClock {
  startedAt?: number;
  finishedAt?: number;
}

/** The page takes the time itself: the clock of the test side is quantised at about 15 ms and cannot tell 5 %. */
async function exportOnce(
  page: Page,
  cdp: CDPSession,
  scope: 'Whole project' | 'Current diagram',
): Promise<number> {
  await byTestId(page, 'btn-export').first().click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  // The observer would otherwise see an old result
  await expect(byTestId(page, 'export-result').or(byTestId(page, 'export-error'))).toHaveCount(0);

  await page.evaluate(() => {
    const clock: ExportClock = {};

    (window as unknown as { __nfr08: ExportClock }).__nfr08 = clock;
    const done = '[data-testid=export-result],[data-testid=export-error]';

    document.querySelector('[data-testid=export-run]')!.addEventListener(
      'click',
      () => {
        clock.startedAt = performance.now();
      },
      {
        capture: true,
        once: true,
      },
    );

    const observer = new MutationObserver(() => {
      if (clock.startedAt === undefined || !document.querySelector(done)) {
        return;
      }

      clock.finishedAt = performance.now();
      observer.disconnect();
    });

    observer.observe(document.body, { childList: true, subtree: true });
  });

  await measure(page, cdp, async () => {
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result').or(byTestId(page, 'export-error'))).toBeVisible({
      timeout: 60_000,
    });
  });

  const clock = await page.evaluate(() => (window as unknown as { __nfr08: ExportClock }).__nfr08);

  expect(clock.startedAt, 'часы страницы: нажатие «Экспорт»').toBeDefined();
  expect(clock.finishedAt, 'часы страницы: появление результата').toBeDefined();
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-dialog')).toHaveCount(0);

  return Math.round((clock.finishedAt! - clock.startedAt!) * 10) / 10;
}

test('NFR-08 экспорт Markdown всего проекта PERF500-C ≤ 2 с', async ({ page }) => {
  test.setTimeout(900_000);
  const placed = await putPair(page, 'PERF500-C');
  const cdp = await openCdp(page);
  const machine = await calibrateClean(page, cdp, { label: 'NFR-08' });

  await takeLog(page);
  const seen: number[][] = [];

  await verdict({
    page,
    cdp,
    machine,
    name: 'export-whole-project',
    limit: LIMIT_MS,
    what: 'NFR-08: экспорт Markdown всего проекта PERF500-C, мс',
    label: 'NFR-08',
    series: async () => {
      const { warm, values } = await runSeries(() => exportOnce(page, cdp, 'Whole project'));

      console.log(`NFR-08 whole-project warm=${warm} values=[${values.join(', ')}]`);
      seen.push(values);

      return values;
    },
  });

  // Control: without a read of the contracts file the export without contracts would be measured
  const log = await takeLog(page);

  expect(log.some((entry) => entry.op === 'readText' && entry.path === placed.contractsPath)).toBe(
    true,
  );
  expect(seen.flat().length).toBeGreaterThanOrEqual(5);
});

function workDir() {
  return join(test.info().project.outputDir, 'nfr-export');
}

const dists = new Map<string, string>();

async function dist(revision: string): Promise<string> {
  const known = dists.get(revision);

  if (known) {
    return known;
  }

  let source = ROOT;

  if (revision !== 'tree') {
    source = join(workDir(), `src-${revision}`);

    if (!existsSync(join(source, 'package.json'))) {
      mkdirSync(source, { recursive: true });
      const result = spawnSync('bash', [
        '-c',
        `git -C "${GIT_DIR}" archive "${revision}" | tar -x -C "${source}"`,
      ]);

      if (result.status !== 0) {
        throw new Error(`git archive ${revision}: ${String(result.stderr)}`);
      }

      symlinkSync(join(ROOT, 'node_modules'), join(source, 'node_modules'));
    }
  }

  const out = join(workDir(), `dist-${revision}`);

  await viteBuild(source, out);
  dists.set(revision, out);

  return out;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function openBuild(browser: Browser, dir: string): Promise<{ page: Page; cdp: CDPSession }> {
  const context = await browser.newContext({ locale: 'en-US' });

  await context.route('http://nfr08.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = join(dir, path === '/' ? 'index.html' : path);

    if (!existsSync(file)) {
      return route.fulfill({ status: 404, body: '' });
    }

    return route.fulfill({
      status: 200,
      contentType: TYPES[extname(file)] ?? 'application/octet-stream',
      body: readFileSync(file),
    });
  });

  const page = await context.newPage();

  await openEmptySheet(page, { project: 'Big', url: 'http://nfr08.test/?storage=session' });
  await replaceEmptySheet(page, BIG);
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });

  return { page, cdp: await openCdp(page) };
}

test('NFR-08 экспорт схемы без контрактов (PERF500) ≤ 105 % версии 0.1.0', async ({ browser }) => {
  test.setTimeout(900_000);
  const old = await openBuild(browser, await dist(V010));
  const now = await openBuild(browser, await dist('tree'));
  const machine = await calibrateClean(old.page, old.cdp, { label: 'NFR-08-010' });

  await now.cdp.send('Emulation.setCPUThrottlingRate', { rate: machine.applied });
  // 18 pairs and a second series of 27: by 28 series of CI the false red is 0.011 % a run, and +6 ms stays red in 82 %
  // of runs
  const series = async (pairs: number) => {
    const beforeSeries: number[] = [];
    const afterSeries: number[] = [];

    await exportOnce(old.page, old.cdp, 'Current diagram');
    await exportOnce(now.page, now.cdp, 'Current diagram');

    // A median of 5 switched between levels of time, so no fewer than 9 samples a build
    for (let index = 0; index < pairs; index++) {
      beforeSeries.push(await exportOnce(old.page, old.cdp, 'Current diagram'));
      afterSeries.push(await exportOnce(now.page, now.cdp, 'Current diagram'));
    }

    return { before: beforeSeries, after: afterSeries };
  };

  const first = await series(18);

  console.log(
    `NFR-08 vs-0.1.0 series=1 v010=[${first.before.join(', ')}] now=[${first.after.join(', ')}] median ${median(first.before)} / ${median(first.after)}`,
  );

  if (median(first.after) <= LIMIT_AGAINST_010 * median(first.before)) {
    expect(median(first.after), 'NFR-08: экспорт без контрактов к 0.1.0').toBeLessThanOrEqual(
      LIMIT_AGAINST_010 * median(first.before),
    );

    return;
  }

  const second = await series(27);
  const pooledBefore = [...first.before, ...second.before];
  const pooledAfter = [...first.after, ...second.after];
  const ratio = pooledMedian(pooledAfter.map((time, index) => time / pooledBefore[index]!));

  console.log(
    `NFR-08 vs-0.1.0 series=2 v010=[${second.before.join(', ')}] now=[${second.after.join(', ')}] pair-ratio ${ratio.toFixed(3)}`,
  );
  expect(ratio, 'NFR-08: экспорт без контрактов к 0.1.0, две серии').toBeLessThanOrEqual(
    LIMIT_AGAINST_010,
  );
});
