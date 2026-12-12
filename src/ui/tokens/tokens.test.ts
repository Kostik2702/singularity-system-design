import { describe, expect, it } from 'vitest';
import { contrastRatio } from './contrast';
import { colorKeys, darkTokens, lightTokens, readUiFile } from './read-tokens';

const fontsCss = readUiFile('./fonts.css');
const stylesCss = readUiFile('../styles.css');

const themes = { dark: darkTokens, light: lightTokens } as const;
const hex = /^#[0-9a-f]{6}$/;

describe('tokens: the same keys in both themes', () => {
  it('dark and light colour keys are identical', () => {
    expect(colorKeys(lightTokens).sort()).toEqual(colorKeys(darkTokens).sort());
  });

  it('the light theme overrides colours only', () => {
    expect(Object.keys(lightTokens).every((k) => k.startsWith('--color-'))).toBe(true);
  });

  // Явный перечень вместо числа: потеря или добавление токена видно по имени.
  // Поверхности и линии 8, текст 3, акцент и опасность 4, успех 1, заметка 3, цвета типов узлов 7 = 26.
  const expectedColorKeys = [
    ...['canvas', 'panel', 'field', 'node', 'border', 'grid', 'edge', 'scrim'],
    ...['text', 'muted', 'faint'],
    ...['accent', 'accent-hover', 'on-accent', 'danger'],
    ['success'],
    ...['note-bg', 'note-border', 'note-text'],
    ...['client', 'service', 'database', 'cache', 'queue', 'gateway', 'external'].map(
      (type) => `node-${type}`,
    ),
  ].map((name) => `--color-${name}`);

  it('the colour set is exactly the listed 26 tokens (guards against silent loss)', () => {
    expect(expectedColorKeys).toHaveLength(26);
    expect(colorKeys(darkTokens).sort()).toEqual([...expectedColorKeys].sort());
  });

  it.each(Object.entries(themes))('%s: every colour is #rrggbb', (_name, tokens) => {
    for (const k of colorKeys(tokens)) expect(tokens[k], k).toMatch(hex);
  });
});

describe('tokens: contrast of text on surfaces is at least 4.5:1', () => {
  const texts = ['text', 'muted', 'faint'];
  const surfaces = ['canvas', 'panel', 'field', 'node'];
  for (const [name, tokens] of Object.entries(themes)) {
    for (const t of texts) {
      for (const s of surfaces) {
        it(`${name}: ${t} on ${s}`, () => {
          const fg = tokens[`--color-${t}`];
          const bg = tokens[`--color-${s}`];
          if (!fg || !bg) throw new Error(`missing token for ${t} or ${s}`);
          expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe('tokens: contrast of the remaining pairs used by components', () => {
  const surfaces = ['canvas', 'panel', 'field', 'node'];
  for (const [name, tokens] of Object.entries(themes)) {
    const ratio = (fg: string, bg: string) => {
      const a = tokens[`--color-${fg}`];
      const b = tokens[`--color-${bg}`];
      if (!a || !b) throw new Error(`missing token for ${fg} or ${bg}`);
      return contrastRatio(a, b);
    };
    for (const bg of ['accent', 'accent-hover']) {
      it(`${name}: on-accent text on ${bg} is at least 4.5:1`, () => {
        expect(ratio('on-accent', bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const s of surfaces) {
      it(`${name}: danger text on ${s} is at least 4.5:1`, () => {
        expect(ratio('danger', s)).toBeGreaterThanOrEqual(4.5);
      });
      // Кольцо фокуса и выбранный элемент - не текст, порог 3:1 (WCAG 1.4.11).
      it(`${name}: accent focus ring on ${s} is at least 3:1`, () => {
        expect(ratio('accent', s)).toBeGreaterThanOrEqual(3);
      });
    }
    for (const s of surfaces) {
      // Галочка «Сохранено» - значок, не текст: порог 3:1 (WCAG 1.4.11); строка состояния лежит на panel.
      it(`${name}: success icon on ${s} is at least 3:1`, () => {
        expect(ratio('success', s)).toBeGreaterThanOrEqual(3);
      });
    }
    it(`${name}: note text on note background is at least 4.5:1`, () => {
      expect(ratio('note-text', 'note-bg')).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('tokens: sizes and text', () => {
  it('has the sizes from the ticket', () => {
    expect(darkTokens).toMatchObject({
      '--spacing': '4px',
      '--spacing-control-xs': '24px',
      '--spacing-control-sm': '30px',
      '--spacing-control-md': '32px',
      '--spacing-node': '64px',
      '--radius-sm': '4px',
      '--radius-md': '6px',
      '--radius-lg': '8px',
      '--text-display': '28px',
      '--text-display--font-weight': '600',
      '--text-lead': '14px',
      '--text-title': '15px',
      '--text-title--font-weight': '600',
      '--text-body': '13px',
      '--text-caption': '12px',
      '--text-key': '11px',
      '--text-mono': '12px',
    });
  });
});

describe('styles wiring', () => {
  it('styles.css pulls in tailwind, fonts and tokens', () => {
    expect(stylesCss).toContain("@import 'tailwindcss'");
    expect(stylesCss).toContain("@import './tokens/fonts.css'");
    expect(stylesCss).toContain("@import './tokens/tokens.css'");
  });

  it('fonts: Sans 400/600 and Mono 400, latin and cyrillic, all from @fontsource', () => {
    const imports = [...fontsCss.matchAll(/@import '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(
      [
        '@fontsource/ibm-plex-mono/cyrillic-400.css',
        '@fontsource/ibm-plex-mono/latin-400.css',
        '@fontsource/ibm-plex-sans/cyrillic-400.css',
        '@fontsource/ibm-plex-sans/cyrillic-600.css',
        '@fontsource/ibm-plex-sans/latin-400.css',
        '@fontsource/ibm-plex-sans/latin-600.css',
      ].sort(),
    );
    expect(fontsCss).not.toMatch(/https?:/);
  });
});
