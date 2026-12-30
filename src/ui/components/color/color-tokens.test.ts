import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLOR_TOKENS } from './color-tokens';

// Read as text from the repo root (vitest cwd): vitest returns an empty string for a ?raw import of CSS.
const tokensCss = readFileSync('src/ui/tokens/tokens.css', 'utf8');
const LIGHT_BLOCK = "[data-theme='light']";

function colorNames(css: string): string[] {
  return [...css.matchAll(/^\s*--color-([a-z][a-z0-9-]*)\s*:/gm)].map((match) => match[1] ?? '');
}

describe('colour token samples', () => {
  // The light block starts at the selector rule, not at its mention in the header comment.
  const split = tokensCss.indexOf(`\n${LIGHT_BLOCK} {`);
  const dark = colorNames(tokensCss.slice(0, split));
  const light = colorNames(tokensCss.slice(split));

  it('the token file is parsed: both themes are non-empty', () => {
    expect(split).toBeGreaterThan(0);
    expect(dark.length).toBeGreaterThan(10);
    expect(light.length).toBeGreaterThan(10);
  });

  it('the dark and light themes declare the same tokens', () => {
    expect([...light].sort()).toEqual([...dark].sort());
  });

  it('the sample list matches the tokens of the file', () => {
    expect([...COLOR_TOKENS].sort()).toEqual([...dark].sort());
  });

  it('the sample list has no duplicates', () => {
    expect(new Set(COLOR_TOKENS).size).toBe(COLOR_TOKENS.length);
  });
});
