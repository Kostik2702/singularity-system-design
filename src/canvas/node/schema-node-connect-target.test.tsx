import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
  // `jsdom` has no hit testing; React Flow asks for the handle under the pointer
  document.elementFromPoint = vi.fn(() => null);
});

afterEach(cleanup);

/** A point inside the body of the node `n_ext`, away from its handles. */
const OVER_PAYMENTS = { x: 300, y: 24 };

/** Where a point of the sheet is on the screen, whatever the view has been fitted to. */
function client(point: { x: number; y: number }) {
  const viewport = document.querySelector('[data-canvas-viewport]');
  const [x = 0, y = 0, zoom = 1] = (viewport?.getAttribute('data-canvas-viewport') ?? '')
    .split(',')
    .map(Number);

  return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
}

function markedNodes(): (string | null)[] {
  return screen
    .getAllByTestId('canvas-node')
    .filter((node) => node.hasAttribute('data-connect-target'))
    .map((node) => node.getAttribute('data-node-id'));
}

function handleOfChat(): Element {
  const handle = document.querySelector('[data-node-id="n_ui"] .react-flow__handle');

  if (handle === null) {
    throw new Error('no handle');
  }

  return handle;
}

describe('SchemaNode: the mark of a node a connection is dragged to', () => {
  it('is on no node while nothing is dragged', () => {
    mountSheet();

    expect(markedNodes()).toEqual([]);
  });

  it('is on the node under the dragged connection and on no other', () => {
    mountSheet();

    fireEvent.mouseDown(handleOfChat(), { button: 0, ...client({ x: 90, y: 24 }) });

    act(() => {
      fireEvent.mouseMove(document, { buttons: 1, ...client(OVER_PAYMENTS) });
    });

    expect(markedNodes()).toEqual(['n_ext']);
    fireEvent.mouseUp(document, client(OVER_PAYMENTS));
  });
});
