import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

const LONG = 'Mobile application backend gateway for the long-running payment reconciliation';

function mountWithLongName() {
  const schema = sampleSchema();

  schema.nodes[0]!.name = LONG;
  mountSheet(createEditorStore(schema));
  const node = screen
    .getAllByTestId('canvas-node')
    .find((element) => element.getAttribute('data-node-id') === 'n_ui') as HTMLElement;

  return node;
}

describe('SchemaNode: a long name', () => {
  it('wraps the name on two lines at most and keeps the type on one', () => {
    const node = mountWithLongName();
    const name = node.querySelector('[data-testid="canvas-node-name"]') as HTMLElement;

    expect(name.textContent).toBe(LONG);
    expect(name.className).toContain('line-clamp-2');
    expect(name.className).toContain('wrap-anywhere');
    expect(name.className).not.toContain('truncate');
    const type = name.nextElementSibling as HTMLElement;

    expect(type.textContent).toBe('client');
    expect(type.className).toContain('truncate');
  });

  it('carries the whole name in a title, and the screen reader still hears it whole', () => {
    const node = mountWithLongName();

    expect(node.getAttribute('title')).toBe(LONG);
    expect(node.closest('.react-flow__node')?.getAttribute('aria-label')).toBe(`Node ${LONG}`);
  });

  it('gives a note the title too', () => {
    mountSheet(createEditorStore(sampleSchema()));
    const note = screen
      .getAllByTestId('canvas-node')
      .find((element) => element.getAttribute('data-node-id') === 'n_note') as HTMLElement;

    expect(note.getAttribute('title')).toBe('Remember the retries');
  });
});

describe('SchemaNode: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  const node = (id: string) =>
    screen
      .getAllByTestId('canvas-node')
      .find((element) => element.getAttribute('data-node-id') === id)!;

  function mountSelected(ids: string[]) {
    const store = createEditorStore(sampleSchema());

    mountSheet(store);
    act(() => store.getState().select({ nodes: ids, edges: [] }));
  }

  it('fills the selected node with Highlight and drops the ring of the theme', () => {
    mountSelected(['n_ui', 'n_note']);

    for (const id of ['n_ui', 'n_note']) {
      expect(forced(node(id))).toEqual(
        expect.arrayContaining([
          'forced-colors:forced-color-adjust-none',
          'forced-colors:bg-[Highlight]',
          'forced-colors:text-[HighlightText]',
          'forced-colors:border-[Highlight]',
          'forced-colors:shadow-none',
          'forced-colors:*:first:text-[HighlightText]!',
          'forced-colors:*:first:bg-transparent!',
        ]),
      );
    }

    expect(forced(node('n_ui').querySelector('.text-faint')!)).toEqual([
      'forced-colors:group-data-[selected=true]:text-[HighlightText]',
    ]);
  });

  it('gives every node the system focus colour and system connection points, unselected ones no fill', () => {
    mountSelected([]);
    const box = node('n_ui');

    expect(forced(box)).toEqual(['forced-colors:outline-[Highlight]!']);

    for (const handle of box.querySelectorAll('.react-flow__handle')) {
      expect(forced(handle)).toEqual([
        'forced-colors:bg-[Canvas]!',
        'forced-colors:border-[CanvasText]!',
      ]);
    }

    expect(box.querySelectorAll('.react-flow__handle')).toHaveLength(4);
  });
});
