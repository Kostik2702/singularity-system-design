/* global process, console */
// Проверка размера входного чанка index (NFR-07, docs/contracts/requirements.md:2072).
// NFR-07 (решение владельца 2026-12-19, SSD-589): index после эпика контрактов (318,57) + 10 КБ запаса на рост poc; 1 КБ = 1000 байт, как в отчёте vite.
// Запускает `vite build`, вход находит по dist/index.html (<script type="module" src=...>), не по маске
// имени, и берёт gzip из отчёта самой сборки: бюджет и замеры тестеров заданы в этих числах, а
// zlib.gzipSync даёт другое (315,58 против 318,54 на HEAD 6c81170) - сборка считает иначе.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_GZIP_KB = 328.57;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (code, text) => {
  console.error(`check-index-size: ${text}`);
  process.exit(code);
};

const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const build = spawnSync(process.execPath, [vite, 'build'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
});
process.stdout.write(build.stdout ?? '');
process.stderr.write(build.stderr ?? '');
if (build.status !== 0) fail(2, `vite build завершился с кодом ${build.status}`);
const report = build.stdout;

const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
const tag = html.match(/<script\b[^>]*\btype="module"[^>]*>/);
const src = tag?.[0].match(/\bsrc="([^"]+)"/)?.[1];
if (!src) fail(2, 'в dist/index.html нет <script type="module" src=...>');

const file = src.replace(/^\.?\//, '');
const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const line = report.split('\n').find((l) => new RegExp(`dist/${escaped}\\s`).test(l));
const m = line?.match(/([\d,.]+) kB\s*│\s*gzip:\s*([\d,.]+) kB/);
if (!m) fail(2, `в отчёте сборки нет строки с размером ${file}`);

const rawKb = Number(m[1].replaceAll(',', ''));
const gzipKb = Number(m[2].replaceAll(',', ''));
const margin = LIMIT_GZIP_KB - gzipKb;
console.log(
  `index ${file}: raw ${rawKb.toFixed(2)} КБ, gzip ${gzipKb.toFixed(2)} КБ, порог ${LIMIT_GZIP_KB.toFixed(2)} КБ, запас ${margin.toFixed(2)} КБ`,
);
if (gzipKb > LIMIT_GZIP_KB)
  fail(1, `index gzip ${gzipKb.toFixed(2)} КБ выше порога NFR-07 ${LIMIT_GZIP_KB.toFixed(2)} КБ`);
