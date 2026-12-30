import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { TokenMap } from '@/common/types/ui/read-tokens';
import type { TagTone } from '@/common/types/ui/tag';
import { contrastRatio } from '@/ui/tokens/contrast';
import { darkTokens, lightTokens } from '@/ui/tokens/read-tokens';
import { Tag } from './tag';

afterEach(cleanup);

const tones: TagTone[] = ['neutral', 'success', 'danger', 'accent', 'warning'];

describe('Tag', () => {
  it('рисует текст внутри span и по умолчанию нейтральный', () => {
    render(<Tag>POST</Tag>);
    const tag = screen.getByText('POST');

    expect(tag.tagName).toBe('SPAN');
    expect(tag.getAttribute('data-tone')).toBe('neutral');
    expect(tag.className).toContain('text-muted');
  });

  it.each(tones.filter((tone) => tone !== 'neutral'))(
    'тон %s красит текст токеном тона',
    (tone) => {
      render(<Tag tone={tone}>x</Tag>);
      const tag = screen.getByText('x');

      expect(tag.className).toMatch(new RegExp(`text-${tone}(-text)?(\\s|$)`));
      expect(tag.className).toContain(`border-${tone}/45`);
    },
  );

  it('не интерактивна, лишние атрибуты и класс доходят до span', () => {
    render(
      <Tag className="extra" title="код" data-x="1">
        200
      </Tag>,
    );
    const tag = screen.getByText('200');

    expect(tag.className).toContain('extra');
    expect(tag.getAttribute('title')).toBe('код');
    expect(tag.getAttribute('data-x')).toBe('1');
    expect(tag.getAttribute('tabindex')).toBeNull();
    expect(tag.getAttribute('role')).toBeNull();
  });

  it('wrap: длинное значение переносится внутри метки; без него метка в одну строку', () => {
    render(
      <>
        <Tag shouldWrap>long</Tag>
        <Tag>short</Tag>
      </>,
    );
    const long = screen.getByText('long').className;

    expect(long).toContain('wrap-anywhere');
    expect(long).not.toContain('whitespace-nowrap');
    expect(long).not.toContain('shrink-0');
    expect(screen.getByText('long').hasAttribute('wrap')).toBe(false);
    const short = screen.getByText('short').className;

    expect(short).toContain('whitespace-nowrap');
    expect(short).not.toContain('wrap-anywhere');
  });
});

// Ожидания - вычисленные коэффициенты WCAG (две цифры) для текста тона на поверхности.
// Выбранная строка - accent 15 % над panel (list-item.tsx); в тёмной теме её не проверяем:
// accent на ней 4,34, остаточный риск принят владельцем (SSD-489).
const EXPECTED: Record<'light' | 'dark', Record<TagTone, Record<string, number>>> = {
  light: {
    neutral: { canvas: 6.3, field: 6.54, panel: 7.19, node: 7.19, selected: 5.87 },
    success: { canvas: 4.89, field: 5.07, panel: 5.58, node: 5.58, selected: 4.55 },
    danger: { canvas: 4.92, field: 5.11, panel: 5.62, node: 5.62, selected: 4.59 },
    accent: { canvas: 4.87, field: 5.06, panel: 5.56, node: 5.56, selected: 4.54 },
    warning: { canvas: 4.97, field: 5.16, panel: 5.68, node: 5.68, selected: 4.63 },
  },
  dark: {
    neutral: { canvas: 7.3, field: 5.82, panel: 6.56, node: 5.56 },
    success: { canvas: 8.21, field: 6.54, panel: 7.38, node: 6.26 },
    danger: { canvas: 7.71, field: 6.14, panel: 6.92, node: 5.87 },
    accent: { canvas: 6.21, field: 4.94, panel: 5.58, node: 4.73 },
    warning: { canvas: 8.8, field: 7.01, panel: 7.91, node: 6.71 },
  },
};

function mixOver(foregroundHex: string, backgroundHex: string, alpha: number): string {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const foreground = rgb(foregroundHex);
  const background = rgb(backgroundHex);

  return `#${foreground
    .map((channel, i) =>
      Math.round(channel * alpha + (background[i] as number) * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

describe('Tag: контраст текста тона на поверхностях', () => {
  const themes: [keyof typeof EXPECTED, TokenMap][] = [
    ['light', lightTokens],
    ['dark', darkTokens],
  ];

  for (const [theme, tokens] of themes) {
    for (const tone of tones) {
      for (const [surface, expected] of Object.entries(EXPECTED[theme][tone])) {
        it(`${theme}: ${tone} на ${surface} = ${expected}`, () => {
          render(<Tag tone={tone}>x</Tag>);
          const textClass = [
            ...screen.getByText('x').className.matchAll(/(?:^|\s)text-([a-z-]+)(?=\s|$)/g),
          ]
            .map((match) => match[1])
            .find((name) => name !== 'mono');
          const foregroundHex = tokens[`--color-${textClass}`];
          const backgroundHex =
            surface === 'selected'
              ? mixOver(tokens['--color-accent'] as string, tokens['--color-panel'] as string, 0.15)
              : tokens[`--color-${surface}`];

          if (!foregroundHex || !backgroundHex) {
            throw new Error(`нет токена для ${tone} или ${surface}`);
          }

          const ratio = contrastRatio(foregroundHex, backgroundHex);

          expect(ratio).toBeGreaterThanOrEqual(4.5);
          expect(ratio).toBeCloseTo(expected, 2);
        });
      }
    }
  }
});
