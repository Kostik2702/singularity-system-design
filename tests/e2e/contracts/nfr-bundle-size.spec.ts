// SSD-610 (CT-T7c): NFR-07 — начальный чанк и запуск (architecture.md §5.1, §5.3 «Бандл»; requirements.md §6).
// Решение владельца 24.12.2026 (SSD-768): порог один — gzip index ≤ 328,57 КБ (решение 19.12.2026, SSD-589); прирост к
// версии до эпика отдельно не ограничивается. С SSD-895 переводы ru и uk лежат отдельными файлами, и порог сравнивается
// с суммой index и большего из них, как в check:size: владелец утверждал его, когда они были внутри. Холодный старт — ≤ 103 % запуска до эпика.
// Сборка дерева, в котором лежит эта спека (`vite build --outDir` в каталог прогона, не в dist/), и, для холодного старта,
// сборка базы до эпика `cab63e5` из `git archive` (не checkout: дерево репозитория не трогается) в каталоге прогона.
// Зависимости у обеих —
// node_modules этого дерева: package.json и package-lock.json между cab63e5 и HEAD отличаются только строкой
// скрипта check:size. Размер gzip берётся из отчёта самой сборки, как в scripts/check-index-size.mjs (1 КБ = 1000 Б).
// Запуск: обе сборки отдаются странице перехватом запросов (без сервера и порта), холодный старт до кнопки
// «Создать проект» (окно со списком проектов) по очереди база/после, усечённые средние (`typical`).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser } from '@playwright/test';
import { viteBuild } from './support/vite-build';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
/** Откуда брать базу `git archive`: по умолчанию это же дерево; частная копия без .git задаёт репозиторий. */
const GIT_DIR = process.env.NFR_GIT_DIR ?? ROOT;
const BEFORE_EPIC = 'cab63e5';
/** Порог index вместе с большим файлом перевода из scripts/check-index-size.mjs (решение владельца 19.12.2026, SSD-589). */
const INDEX_LIMIT_KB = 328.57;
const STARTUP = 1.03;
/**
 * Замеров на сторону в серии (SSD-784). При девяти две одинаковые сборки давали бы красный примерно в каждом пятом
 * прогоне (бутстреп по замерам CI 51620741609), при ста с `typical` — меньше чем в одном из ста.
 */
const RUNS = 100;

type Built = { dir: string; entry: string; rawKb: number; gzipKb: number; report: string };

function workDir() {
  return join(test.info().project.outputDir, 'nfr-bundle');
}

/** Размеры файла сборки `name` из её отчёта. */
function sizeOf(report: string, name: string): { rawKb: number; gzipKb: number } {
  const line = report.split('\n').find((textLine) => textLine.includes(`/${name} `));
  const match = line?.match(/([\d,.]+) kB\s*│\s*gzip:\s*([\d,.]+) kB/);

  if (!match) {
    throw new Error(`в отчёте сборки нет строки ${name}`);
  }

  return {
    rawKb: Number(match[1]!.replaceAll(',', '')),
    gzipKb: Number(match[2]!.replaceAll(',', '')),
  };
}

function leaves(value: unknown): string[] {
  return typeof value === 'string' ? [value] : Object.values(value as object).flatMap(leaves);
}

/**
 * Файлы сборки, кроме входного, в которых лежит весь основной перевод `language`. Ищутся по строкам, а не по имени (у
 * переводов контрактов имена такие же) и не по манифесту: им пользуется check:size, а это независимый счёт.
 */
function packsOf(built: Built, language: 'ru' | 'uk'): string[] {
  const source = readFileSync(join(ROOT, 'src', 'i18n', 'locales', `${language}.json`), 'utf8');
  const strings = leaves(JSON.parse(source)).filter((leaf) => !/["'`\\\n]/.test(leaf));

  return readdirSync(join(built.dir, 'assets')).filter((name) => {
    if (!name.endsWith('.js') || name === built.entry) {
      return false;
    }

    const code = readFileSync(join(built.dir, 'assets', name), 'utf8');

    return strings.every((text) => code.includes(text));
  });
}

async function build(source: string, out: string): Promise<Built> {
  const stdout = await viteBuild(source, out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const entrySource = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/.exec(html)?.[1];

  if (entrySource === undefined) {
    throw new Error('в index.html нет <script type="module" src>');
  }

  const entry = basename(entrySource);

  return { dir: out, entry, report: stdout, ...sizeOf(stdout, entry) };
}

const builds = new Map<string, Built>();

/** Сборка ревизии `revision` из git archive (или этого дерева, rev = 'tree'); одна на прогон. */
async function buildRevision(revision: string): Promise<Built> {
  const known = builds.get(revision);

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

  const built = await build(source, join(workDir(), `dist-${revision}`));

  console.log(`NFR-07 ${revision}: ${built.entry} raw=${built.rawKb} gzip=${built.gzipKb}`);
  builds.set(revision, built);

  return built;
}

test('NFR-07 gzip index и большего файла перевода ≤ 328,57 КБ (порог check:size)', async () => {
  test.setTimeout(600_000);
  const script = readFileSync(join(ROOT, 'scripts', 'check-index-size.mjs'), 'utf8');

  expect(Number(/LIMIT_GZIP_KB = ([\d.]+)/.exec(script)?.[1])).toBe(INDEX_LIMIT_KB);
  // Тот же файл, что и здесь: основной перевод, а не `locales/contracts`.
  expect(script).toMatch(/`src\/i18n\/locales\/\$\{\w+\}\.json`/);
  const after = await buildRevision('tree');
  const packs = (['ru', 'uk'] as const).map((language) => {
    const files = packsOf(after, language);

    expect(files, `отдельный файл перевода ${language}`).toHaveLength(1);

    return sizeOf(after.report, files[0]!).gzipKb;
  });
  const total = after.gzipKb + Math.max(...packs);

  console.log(`NFR-07 index ${after.gzipKb} + перевод ${Math.max(...packs)} = ${total.toFixed(2)}`);
  expect(total, 'NFR-07: gzip index и перевода, КБ').toBeLessThanOrEqual(INDEX_LIMIT_KB);
});

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

/** Холодный старт сборки `built` в новом контексте: мс от начала навигации до кнопки «Создать проект». */
async function coldStart(browser: Browser, built: Built): Promise<number> {
  const context = await browser.newContext({ locale: 'en-US' });

  await context.route('http://nfr07.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = join(built.dir, path === '/' ? 'index.html' : path);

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

  await page.goto('http://nfr07.test/');
  await page.getByTestId('create-project').waitFor({ state: 'visible' });
  const ms = await page.evaluate(() => performance.now());

  await context.close();

  return ms;
}

/**
 * Усечённое среднее: без десятой части самых быстрых и самых медленных замеров. Медиана здесь не годится: замеры одной
 * сборки ложатся в две кучки (около 73 и 82 мс), и медиана прыгает между ними. Замедление только части запусков
 * усечение не прячет, если их больше десятой доли (SSD-784).
 */
function typical(values: number[]): number {
  const cut = Math.floor(values.length / 10);
  const kept = [...values].sort((x, y) => x - y).slice(cut, values.length - cut);

  return kept.reduce((sum, x) => sum + x, 0) / kept.length;
}

test('NFR-07 запуск после эпика ≤ 103 % запуска до эпика (холодный старт в Chromium)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const before = await buildRevision(BEFORE_EPIC);
  const after = await buildRevision('tree');
  const series = async () => {
    const beforeSeries: number[] = [];
    const afterSeries: number[] = [];

    await coldStart(browser, before);
    await coldStart(browser, after);

    for (let run = 0; run < RUNS; run++) {
      beforeSeries.push(await coldStart(browser, before));
      afterSeries.push(await coldStart(browser, after));
    }

    return { before: beforeSeries, after: afterSeries };
  };

  const first = await series();

  console.log(
    `NFR-07 startup series=1 before=[${first.before.map(Math.round).join(', ')}] after=[${first.after.map(Math.round).join(', ')}] typical ${Math.round(typical(first.before))} / ${Math.round(typical(first.after))}`,
  );

  if (typical(first.after) <= STARTUP * typical(first.before)) {
    expect(typical(first.after), 'NFR-07: холодный старт').toBeLessThanOrEqual(
      STARTUP * typical(first.before),
    );

    return;
  }

  const second = await series();
  const pooledBefore = [...first.before, ...second.before];
  const pooledAfter = [...first.after, ...second.after];

  console.log(
    `NFR-07 startup series=2 before=[${second.before.map(Math.round).join(', ')}] after=[${second.after.map(Math.round).join(', ')}] pooled ${Math.round(typical(pooledBefore))} / ${Math.round(typical(pooledAfter))}`,
  );
  expect(typical(pooledAfter), 'NFR-07: холодный старт, две серии').toBeLessThanOrEqual(
    STARTUP * typical(pooledBefore),
  );
});
