/* global process, console */
// Проверка размера первой загрузки: входной чанк index плюс больший из файлов перевода (NFR-07,
// docs/contracts/requirements.md). Перевод считается: порог утверждён, когда ru и uk были внутри index.
// NFR-07 (решение владельца 2026-12-19, SSD-589): index после эпика контрактов (318,57) + 10 КБ запаса на рост poc; 1 КБ = 1000 байт, как в отчёте vite.
// Запускает `vite build`, вход находит по dist/index.html (<script type="module" src=...>), не по маске
// имени, и берёт gzip из отчёта самой сборки: бюджет и замеры тестеров заданы в этих числах, а
// zlib.gzipSync даёт другое (315,58 против 318,54 на HEAD 6c81170) - сборка считает иначе.
// Файлы перевода находит по манифесту сборки (ключ - путь исходника): по имени их не отличить от
// `locales/contracts`, там такие же `ru` и `uk`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_GZIP_KB = 328.57;
// Языки со своим файлом; en вшит в index.
const PACKS = ['ru', 'uk'];
const BYTES_PER_KIB = 1024;
const MAX_REPORT_MIB = 64;
const MAX_REPORT_BYTES = MAX_REPORT_MIB * BYTES_PER_KIB * BYTES_PER_KIB;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (code, text) => {
  console.error(`check-index-size: ${text}`);
  process.exit(code);
};

const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const build = spawnSync(process.execPath, [vite, 'build', '--manifest'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: MAX_REPORT_BYTES,
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
});

process.stdout.write(build.stdout ?? '');
process.stderr.write(build.stderr ?? '');

if (build.status !== 0) {
  fail(2, `vite build завершился с кодом ${build.status}`);
}

const report = build.stdout;

const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
const tag = html.match(/<script\b[^>]*\btype="module"[^>]*>/);
const src = tag?.[0].match(/\bsrc="([^"]+)"/)?.[1];

if (!src) {
  fail(2, 'в dist/index.html нет <script type="module" src=...>');
}

/** Размеры файла сборки из её отчёта; `file` - путь внутри dist. */
function sizeOf(file) {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = report.split('\n').find((l) => new RegExp(`dist/${escaped}\\s`).test(l));
  const m = line?.match(/([\d,.]+) kB\s*│\s*gzip:\s*([\d,.]+) kB/);

  if (!m) {
    fail(2, `в отчёте сборки нет строки с размером ${file}`);
  }

  return {
    file,
    rawKb: Number(m[1].replaceAll(',', '')),
    gzipKb: Number(m[2].replaceAll(',', '')),
  };
}

const index = sizeOf(src.replace(/^\.?\//, ''));
const manifest = JSON.parse(readFileSync(join(root, 'dist', '.vite', 'manifest.json'), 'utf8'));
const packs = PACKS.map((lang) => {
  const source = `src/i18n/locales/${lang}.json`;
  const file = manifest[source]?.file;

  if (!file) {
    fail(2, `в сборке нет отдельного файла перевода ${source}`);
  }

  return { lang, ...sizeOf(file) };
});
let pack = packs[0];

for (const other of packs) {
  if (other.gzipKb > pack.gzipKb) {
    pack = other;
  }
}

const totalKb = index.gzipKb + pack.gzipKb;
const margin = LIMIT_GZIP_KB - totalKb;

console.log(
  `index ${index.file}: raw ${index.rawKb.toFixed(2)} КБ, gzip ${index.gzipKb.toFixed(2)} КБ; перевод ${pack.lang} ${pack.file}: gzip ${pack.gzipKb.toFixed(2)} КБ; сумма ${totalKb.toFixed(2)} КБ, порог ${LIMIT_GZIP_KB.toFixed(2)} КБ, запас ${margin.toFixed(2)} КБ`,
);

if (totalKb > LIMIT_GZIP_KB) {
  fail(
    1,
    `index с переводом ${pack.lang}: gzip ${totalKb.toFixed(2)} КБ выше порога NFR-07 ${LIMIT_GZIP_KB.toFixed(2)} КБ`,
  );
}
