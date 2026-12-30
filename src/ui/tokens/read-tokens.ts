/// <reference types="node" />
import { readFileSync } from 'node:fs';
import type { TokenMap } from '@/common/types/ui/read-tokens';

/** Vitest replaces `*.css` with an empty string (`?raw` too), so the files are read from disk. */
export function readUiFile(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

const tokensCss = readUiFile('./tokens.css');

/** The tokens are read from the same tokens.css that goes into the build. */

function declarations(block: string): TokenMap {
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: TokenMap = {};

  for (const match of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out[match[1] as string] = (match[2] as string).trim();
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
  return Object.keys(tokens).filter((key) => key.startsWith('--color-'));
}
