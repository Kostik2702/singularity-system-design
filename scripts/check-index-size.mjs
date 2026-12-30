/* global process, console */
// First load: the `index` chunk plus the larger translation file, since ru and uk were inside index when
// the limit was set. The gzip numbers come from the vite report: zlib.gzipSync counts differently.
// See docs/code/project-setup.md.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Index after the contracts work (318.57) plus 10 kB of room to grow; 1 kB = 1000 bytes, as vite reports.
const LIMIT_GZIP_KB = 328.57;
// `en` is inside `index`
const PACKS = ['ru', 'uk'];
const BYTES_PER_KIB = 1024;
const MAX_REPORT_MIB = 64;
const MAX_REPORT_BYTES = MAX_REPORT_MIB * BYTES_PER_KIB * BYTES_PER_KIB;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function fail(code, text) {
  console.error(`check-index-size: ${text}`);
  process.exit(code);
}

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
  fail(2, `vite build exited with code ${build.status}`);
}

const report = build.stdout;

const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
const tag = html.match(/<script\b[^>]*\btype="module"[^>]*>/);
const scriptPath = tag?.[0].match(/\bsrc="([^"]+)"/)?.[1];

if (!scriptPath) {
  fail(2, 'no <script type="module" src=...> in dist/index.html');
}

/** `file` is a path inside dist. */
function sizeOf(file) {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = report
    .split('\n')
    .find((candidate) => new RegExp(`dist/${escaped}\\s`).test(candidate));
  const match = line?.match(/([\d,.]+) kB\s*│\s*gzip:\s*([\d,.]+) kB/);

  if (!match) {
    fail(2, `no size line for ${file} in the build report`);
  }

  return {
    file,
    rawKb: Number(match[1].replaceAll(',', '')),
    gzipKb: Number(match[2].replaceAll(',', '')),
  };
}

const index = sizeOf(scriptPath.replace(/^\.?\//, ''));
const manifest = JSON.parse(readFileSync(join(root, 'dist', '.vite', 'manifest.json'), 'utf8'));
// By the manifest: by name a pack looks the same as `ru` and `uk` of `locales/contracts`
const packs = PACKS.map((language) => {
  const source = `src/i18n/locales/${language}.json`;
  const file = manifest[source]?.file;

  if (!file) {
    fail(2, `no separate translation file ${source} in the build`);
  }

  return { language, ...sizeOf(file) };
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
  `index ${index.file}: raw ${index.rawKb.toFixed(2)} KB, gzip ${index.gzipKb.toFixed(2)} KB; translation ${pack.language} ${pack.file}: gzip ${pack.gzipKb.toFixed(2)} KB; total ${totalKb.toFixed(2)} KB, limit ${LIMIT_GZIP_KB.toFixed(2)} KB, margin ${margin.toFixed(2)} KB`,
);

if (totalKb > LIMIT_GZIP_KB) {
  fail(
    1,
    `index with translation ${pack.language}: gzip ${totalKb.toFixed(2)} KB is above the NFR-07 limit ${LIMIT_GZIP_KB.toFixed(2)} KB`,
  );
}
