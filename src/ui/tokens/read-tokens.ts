/// <reference types="node" />
import { readFileSync } from 'node:fs';
import type { TokenMap } from '@/common/types/ui/read-tokens';

/** Vitest подменяет *.css пустой строкой (в т.ч. ?raw), поэтому читаем файлы с диска. */
export function readUiFile(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

const tokensCss = readUiFile('./tokens.css');

/** Читает токены из того же tokens.css, который попадает в сборку (для тестов и проверок). */

function declarations(block: string): TokenMap {
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: TokenMap = {};

  for (const m of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out[m[1] as string] = (m[2] as string).trim();
  }

  return out;
}

function blockBody(css: string, header: RegExp): string {
  const start = header.exec(css);

  if (!start) {
    throw new Error(`Block not found in tokens.css: ${header}`);
  }

  const open = start.index + start[0].length;
  const close = css.indexOf('\n}', open);

  if (close === -1) {
    throw new Error(`Block not closed in tokens.css: ${header}`);
  }

  return css.slice(open, close);
}

export const darkTokens: TokenMap = declarations(blockBody(tokensCss, /@theme static\s*\{/));
export const lightTokens: TokenMap = declarations(
  blockBody(tokensCss, /\[data-theme='light'\]\s*\{/),
);

export function colorKeys(tokens: TokenMap): string[] {
  return Object.keys(tokens).filter((k) => k.startsWith('--color-'));
}
