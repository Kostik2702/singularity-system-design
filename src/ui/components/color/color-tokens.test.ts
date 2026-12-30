import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLOR_TOKENS } from './color-tokens';

// Read as text relative to the repo root (vitest cwd): vitest does not hand CSS to ?raw imports, it returns an empty string.
const tokensCss = readFileSync('src/ui/tokens/tokens.css', 'utf8');
const LIGHT_BLOCK = "[data-theme='light']";

function colorNames(css: string): string[] {
  return [...css.matchAll(/^\s*--color-([a-z][a-z0-9-]*)\s*:/gm)].map((match) => match[1] ?? '');
}

describe('образцы цветовых токенов', () => {
  // The light block starts at the selector rule, not at its mention in the header comment.
  const split = tokensCss.indexOf(`\n${LIGHT_BLOCK} {`);
  const dark = colorNames(tokensCss.slice(0, split));
  const light = colorNames(tokensCss.slice(split));

  it('файл токенов разобран: обе темы непусты', () => {
    expect(split).toBeGreaterThan(0);
    expect(dark.length).toBeGreaterThan(10);
    expect(light.length).toBeGreaterThan(10);
  });

  it('тёмная и светлая темы объявляют одни и те же токены', () => {
    expect([...light].sort()).toEqual([...dark].sort());
  });

  it('список образцов совпадает с токенами файла', () => {
    expect([...COLOR_TOKENS].sort()).toEqual([...dark].sort());
  });

  it('в списке образцов нет повторов', () => {
    expect(new Set(COLOR_TOKENS).size).toBe(COLOR_TOKENS.length);
  });
});
