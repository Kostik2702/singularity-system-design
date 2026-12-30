import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GalleryDefinition } from '@/common/types/ui/gallery';
import { THEME_ATTRIBUTE } from '@/ui/theme';
import Gallery from './index';

// Radix Select (the example with an open list) and Tooltip need these APIs in jsdom.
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const modules = import.meta.glob<{ default: GalleryDefinition }>('../components/*/*.gallery.tsx', {
  eager: true,
});
const entries = Object.entries(modules);

const stateful = [
  'Button',
  'IconButton',
  'Input',
  'Textarea',
  'Select',
  'Switch',
  'SegmentedControl',
  'RadioCard',
  'ListItem',
  'Dialog',
  'Tooltip',
];

describe('component galleries', () => {
  it('all nineteen gallery files are found', () => {
    expect(
      entries.map(([path]) => path.split('/').pop()?.replace('.gallery.tsx', '')).sort(),
    ).toEqual([
      'button',
      'code-block',
      'color',
      'data-table',
      'dialog',
      'icon',
      'icon-button',
      'input',
      'list-item',
      'notice',
      'radio-card',
      'segmented',
      'select',
      'sequence',
      'switch',
      'tag',
      'textarea',
      'tooltip',
      'typography',
    ]);
  });

  it('gallery titles do not repeat', () => {
    const titles = entries.map(([, galleryModule]) => galleryModule.default.title);

    expect(new Set(titles).size).toBe(titles.length);
  });

  describe.each(entries)('%s', (_path, galleryModule) => {
    const gallery = galleryModule.default;

    it('has examples with unique names', () => {
      expect(gallery.title).not.toBe('');
      expect(gallery.examples.length).toBeGreaterThan(0);
      const names = gallery.examples.map((example) => example.name);

      expect(new Set(names).size).toBe(names.length);
    });

    it('every example renders without errors and warnings', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});

      for (const example of gallery.examples) {
        const { container, unmount } = render(<>{example.render()}</>);

        expect(container.innerHTML, example.name).not.toBe('');
        unmount();
      }

      expect(error).not.toHaveBeenCalled();
    });
  });

  describe.each(
    entries.filter(([, galleryModule]) => stateful.includes(galleryModule.default.title)),
  )('%s: states', (_path, galleryModule) => {
    it('shows hover, focus and disabled as separate examples', () => {
      const names = galleryModule.default.examples.map((example) => example.name);

      for (const state of ['hover', 'focus', 'disabled']) {
        // The state is a word of its own in the example name, not a piece of another word
        const word = new RegExp(`(^|[^a-zA-Z])${state}([^a-zA-Z]|$)`);

        expect(
          names.some((name) => word.test(name)),
          `${galleryModule.default.title}: no "${state}" example among ${names.join(' | ')}`,
        ).toBe(true);
      }
    });
  });

  it('only Color, Icon, Typography and non-interactive ones have no states: the stateful list does not shrink silently', () => {
    const titles = entries.map(([, galleryModule]) => galleryModule.default.title);

    expect(titles.filter((title) => !stateful.includes(title)).sort()).toEqual(
      ['CodeBlock', 'Color', 'DataTable', 'Icon', 'Notice', 'Sequence', 'Tag', 'Typography'].sort(),
    );
    expect(titles.filter((title) => stateful.includes(title))).toHaveLength(stateful.length);
  });
});

describe('gallery page', () => {
  const overlayLabels = entries.flatMap(([, galleryModule]) =>
    galleryModule.default.examples
      .filter((example) => example.isOverlay)
      .map((example) => `${galleryModule.default.title} / ${example.name}`),
  );

  it('shows data-gallery-item for every example of every component', () => {
    const { container } = render(<Gallery />);
    const expected = entries.flatMap(([, galleryModule]) =>
      galleryModule.default.examples.map(
        (example) => `${galleryModule.default.title} / ${example.name}`,
      ),
    );
    const shown = [...container.querySelectorAll('[data-gallery-item]')].map((element) =>
      element.getAttribute('data-gallery-item'),
    );

    expect(shown.sort()).toEqual(expected.sort());
    expect(new Set(shown).size).toBe(shown.length);
  });

  it('overlay examples are not mounted before the button is pressed and are mounted after', async () => {
    expect(overlayLabels).toContain('Select / open (list)');
    const { container } = render(<Gallery />);
    const item = container.querySelector('[data-gallery-item="Select / open (list)"]');

    if (!item) {
      throw new Error('the example wrapper is not found');
    }

    expect(item.querySelector('button[role="combobox"]')).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    // The other examples are rendered right away: the page is neither hidden nor blocked
    expect(container.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getAllByRole('combobox').length).toBe(6);

    const show = item.querySelector<HTMLElement>('[data-gallery-show="Select / open (list)"]');

    if (!show) {
      throw new Error('the show button is not found');
    }

    await userEvent.click(show);
    expect(item.querySelector('button[role="combobox"]')).not.toBeNull();
    expect(await screen.findByRole('listbox')).toBeTruthy();
  });

  it('only overlay examples have a show button', () => {
    const { container } = render(<Gallery />);
    const labels = [...container.querySelectorAll('[data-gallery-show]')].map((element) =>
      element.getAttribute('data-gallery-show'),
    );

    expect(labels).toEqual(overlayLabels);
  });

  it('sections go in alphabetical order of title', () => {
    const { container } = render(<Gallery />);
    const titles = [...container.querySelectorAll('section > h2')].map(
      (element) => element.textContent ?? '',
    );

    expect(titles).toEqual([...titles].sort((left, right) => left.localeCompare(right)));
    expect(titles).toHaveLength(entries.length);
  });

  it('the theme switch changes data-theme on the whole page', async () => {
    document.documentElement.removeAttribute(THEME_ATTRIBUTE);
    render(<Gallery />);
    expect(screen.getByTestId('gallery-theme').getAttribute('role')).toBe('radiogroup');
    const root = document.documentElement;

    await userEvent.click(screen.getByRole('radio', { name: 'light' }));
    expect(root.getAttribute(THEME_ATTRIBUTE)).toBe('light');
    await userEvent.click(screen.getByRole('radio', { name: 'dark' }));
    expect(root.getAttribute(THEME_ATTRIBUTE)).toBe('dark');
  });
});
