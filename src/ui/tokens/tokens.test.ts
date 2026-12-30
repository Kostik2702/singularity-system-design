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
    expect(Object.keys(lightTokens).every((key) => key.startsWith('--color-'))).toBe(true);
  });

  // Явный перечень вместо числа: потеря или добавление токена видно по имени.
  // Поверхности и линии 9, текст 3, акцент и опасность 4, успех 1, текстовые токены тона 2, предупреждение 1, заметка 3, цвета типов узлов 7 = 30.
  const expectedColorKeys = [
    ...['canvas', 'panel', 'field', 'node', 'border', 'control', 'grid', 'edge', 'scrim'],
    ...['text', 'muted', 'faint'],
    ...['accent', 'accent-hover', 'on-accent', 'danger'],
    ['success'],
    ...['accent-text', 'success-text'],
    ['warning'],
    ...['note-bg', 'note-border', 'note-text'],
    ...['client', 'service', 'database', 'cache', 'queue', 'gateway', 'external'].map(
      (type) => `node-${type}`,
    ),
  ].map((name) => `--color-${name}`);

  it('the colour set is exactly the listed 30 tokens (guards against silent loss)', () => {
    expect(expectedColorKeys).toHaveLength(30);
    expect(colorKeys(darkTokens).sort()).toEqual([...expectedColorKeys].sort());
  });

  it.each(Object.entries(themes))('%s: every colour is #rrggbb', (_name, tokens) => {
    for (const key of colorKeys(tokens)) {
      expect(tokens[key], key).toMatch(hex);
    }
  });
});

describe('tokens: contrast of text on surfaces is at least 4.5:1', () => {
  const texts = ['text', 'muted', 'faint'];
  const surfaces = ['canvas', 'panel', 'field', 'node'];

  for (const [name, tokens] of Object.entries(themes)) {
    for (const text of texts) {
      for (const surface of surfaces) {
        it(`${name}: ${text} on ${surface}`, () => {
          const foregroundToken = tokens[`--color-${text}`];
          const backgroundToken = tokens[`--color-${surface}`];

          if (!foregroundToken || !backgroundToken) {
            throw new Error(`missing token for ${text} or ${surface}`);
          }

          expect(contrastRatio(foregroundToken, backgroundToken)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe('tokens: contrast of the remaining pairs used by components', () => {
  const surfaces = ['canvas', 'panel', 'field', 'node'];

  for (const [name, tokens] of Object.entries(themes)) {
    const ratio = (foregroundToken: string, backgroundToken: string) => {
      const foreground = tokens[`--color-${foregroundToken}`];
      const background = tokens[`--color-${backgroundToken}`];

      if (!foreground || !background) {
        throw new Error(`missing token for ${foregroundToken} or ${backgroundToken}`);
      }

      return contrastRatio(foreground, background);
    };

    for (const backgroundToken of ['accent', 'accent-hover']) {
      it(`${name}: on-accent text on ${backgroundToken} is at least 4.5:1`, () => {
        expect(ratio('on-accent', backgroundToken)).toBeGreaterThanOrEqual(4.5);
      });
    }

    for (const surface of surfaces) {
      it(`${name}: danger text on ${surface} is at least 4.5:1`, () => {
        expect(ratio('danger', surface)).toBeGreaterThanOrEqual(4.5);
      });
      // Кольцо фокуса и выбранный элемент - не текст, порог 3:1 (WCAG 1.4.11).
      it(`${name}: accent focus ring on ${surface} is at least 3:1`, () => {
        expect(ratio('accent', surface)).toBeGreaterThanOrEqual(3);
      });
    }

    for (const surface of surfaces) {
      // Галочка «Сохранено» - значок, не текст: порог 3:1 (WCAG 1.4.11); строка состояния лежит на panel.
      it(`${name}: success icon on ${surface} is at least 3:1`, () => {
        expect(ratio('success', surface)).toBeGreaterThanOrEqual(3);
      });
    }

    for (const surface of ['canvas', 'panel']) {
      it(`${name}: warning text on ${surface} is at least 4.5:1`, () => {
        expect(ratio('warning', surface)).toBeGreaterThanOrEqual(4.5);
      });
      // Значок и граница предупреждения - не текст: порог 3:1 (WCAG 1.4.11).
      it(`${name}: warning icon and border on ${surface} are at least 3:1`, () => {
        expect(ratio('warning', surface)).toBeGreaterThanOrEqual(3);
      });
    }

    // Рамка элемента ввода - не текст: порог 3:1 (WCAG 1.4.11); лежит на поле, панели и листе (canvas).
    for (const surface of ['field', 'panel', 'canvas']) {
      it(`${name}: input control border on ${surface} is at least 3:1`, () => {
        expect(ratio('control', surface)).toBeGreaterThanOrEqual(3);
      });
    }

    it(`${name}: note text on note background is at least 4.5:1`, () => {
      expect(ratio('note-text', 'note-bg')).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('tokens: new contract components use tokens only', () => {
  const files = [
    'tag/tag.tsx',
    'data-table/data-table.tsx',
    'code-block/code-block.tsx',
    'sequence/sequence.tsx',
    'notice/notice.tsx',
  ];

  it.each(files)('%s: no hex or rgb() colour literals', (file) => {
    const source = readUiFile(`../components/${file}`);

    expect(source.length).toBeGreaterThan(0);
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });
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
    const imports = [...fontsCss.matchAll(/@import '([^']+)'/g)].map((match) => match[1]);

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
