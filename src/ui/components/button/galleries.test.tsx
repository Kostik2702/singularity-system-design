import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Gallery = { title: string; examples: { name: string; render: () => ReactNode }[] };

// Radix Select (пример с открытым списком) требует этих API в jsdom.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => vi.restoreAllMocks());

const modules = import.meta.glob<{ default: Gallery }>('../*/*.gallery.tsx', { eager: true });
const entries = Object.entries(modules);

const stateful = ['Button', 'IconButton', 'Input', 'Textarea', 'Select'];

describe('галереи компонентов', () => {
  it('найдены все шесть файлов галереи', () => {
    expect(
      entries.map(([path]) => path.split('/').pop()?.replace('.gallery.tsx', '')).sort(),
    ).toEqual(['button', 'icon', 'icon-button', 'input', 'select', 'textarea']);
  });

  describe.each(entries)('%s', (_path, mod) => {
    const gallery = mod.default;

    it('есть примеры', () => {
      expect(gallery.title).not.toBe('');
      expect(gallery.examples.length).toBeGreaterThan(0);
    });

    it('каждый пример рендерится без ошибок и предупреждений', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      for (const example of gallery.examples) {
        const { container, unmount } = render(<>{example.render()}</>);
        expect(container.innerHTML, example.name).not.toBe('');
        unmount();
      }
      expect(error).not.toHaveBeenCalled();
    });

    it('показывает обычное состояние, наведение, фокус и выключено', () => {
      if (!stateful.includes(gallery.title)) return;
      const names = gallery.examples.map((e) => e.name).join('|');
      for (const state of ['hover', 'focus', 'disabled']) expect(names).toContain(state);
    });
  });
});
