import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';
import { EDGE_LABEL_MAX_WIDTH } from '@/canvas/metrics';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

const LONG = 'Synchronous request to reconcile the payment ledger with the bank';

describe('EdgeLabel: a long name', () => {
  function label() {
    const schema = sampleSchema();

    schema.edges[0]!.name = LONG;
    mountSheet(createEditorStore(schema));

    return screen.getByTestId('canvas-edge-label');
  }

  it('is held to 240 px of the sheet and wraps instead of running on one line', () => {
    const element = label();

    expect(EDGE_LABEL_MAX_WIDTH).toBe(240);
    expect(element.style.maxWidth).toBe('240px');
    expect(element.className).toContain('wrap-anywhere');
    expect(element.className).not.toContain('whitespace-nowrap');
  });

  it('carries the whole text in a title', () => {
    const element = label();

    expect(element.textContent).toBe(LONG);
    expect(element.getAttribute('title')).toBe(LONG);
  });
});

describe('EdgeLabel: its size is watched only where somebody reads it (SSD-427)', () => {
  const watched = new Set<Element>();

  beforeEach(() => {
    watched.clear();

    vi.stubGlobal(
      'ResizeObserver',
      class {
        private own = new Set<Element>();
        observe(element: Element) {
          this.own.add(element);
          watched.add(element);
        }
        unobserve() {}
        disconnect() {
          for (const element of this.own) {
            watched.delete(element);
          }

          this.own.clear();
        }
      },
    );
  });

  afterEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  const named = (id: string) =>
    screen.getAllByTestId('canvas-edge-label').find((element) => element.dataset['edgeId'] === id)!;
  const pairOf = (ids: string[]) =>
    blankSchema({
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
        { id: 'c', type: 'service', name: 'C' },
      ],
      edges: ids.map((id, index) => ({
        id,
        type: 'http',
        name: `name ${id}`,
        from: { node: 'a' },
        to: { node: index === 2 ? 'c' : 'b' },
      })),
      layout: {
        nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 120 }, c: { x: 0, y: 300 } },
        edges: Object.fromEntries(ids.map((id) => [id, { waypoints: [] }])),
      },
    });

  it('leaves the name of an edge that is alone and not selected unwatched, and watches it while it is selected', () => {
    const schema = sampleSchema();

    schema.edges[0]!.name = 'ships';
    const store = mountSheet(createEditorStore(schema));
    const element = screen.getByTestId('canvas-edge-label');

    expect(watched.has(element)).toBe(false);
    act(() => store.getState().select({ nodes: [], edges: [schema.edges[0]!.id] }));
    expect(watched.has(screen.getByTestId('canvas-edge-label'))).toBe(true);
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(watched.has(screen.getByTestId('canvas-edge-label'))).toBe(false);
  });

  it('watches the names of the edges of a pair, and not that of another edge of the sheet', () => {
    mountSheet(createEditorStore(pairOf(['e1', 'e2', 'e3'])));
    expect(watched.has(named('e1'))).toBe(true);
    expect(watched.has(named('e2'))).toBe(true);
    expect(watched.has(named('e3'))).toBe(false);
  });
});
