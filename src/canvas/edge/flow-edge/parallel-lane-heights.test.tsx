import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { mountSheet, SHEET_HEIGHT, stubSheetDom } from '@/canvas/testing/fixtures-dom';

type Ends = Pick<SchemaEdge, 'type' | 'from' | 'to'>;

const LONG_NAME = 'a name of three lines '.repeat(6).trim();
/** A name wraps at this many characters, and takes this much for each line. */
const LINE_LENGTH = 50;
const LINE_HEIGHT = 20;

beforeAll(() => {
  initI18n('en');
  stubSheetDom();

  // `jsdom` has no layout: the box of a name is measured by its text, anything else keeps the stub's size
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset['testid'] !== 'canvas-edge-label') {
        return SHEET_HEIGHT;
      }

      return Math.ceil((this.textContent?.length ?? 0) / LINE_LENGTH) * LINE_HEIGHT;
    },
  });
});

afterEach(cleanup);

/** The first edge, with a name of its own when one is given. */
function firstEdge(ends: Ends, name: string | undefined) {
  const edge = { id: 'e1', ...ends, type: '' };

  return name === undefined ? edge : { ...edge, name };
}

/**
 * Two edges from `a` to `b`, which run side by side; the first has `name` when it is given. Its type is empty,
 * as a hand-written file may have it: without a name of its own such an edge shows no name at all.
 */
function mountPair(name?: string): EditorStore {
  const ends: Ends = { type: 'http', from: { node: 'a' }, to: { node: 'b' } };
  const schema = blankSchema({
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [firstEdge(ends, name), { id: 'e2', ...ends, name: 'second' }],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 120 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });

  return mountSheet(createEditorStore(schema));
}

/** Where the name of the second edge is placed on the sheet. */
function secondNamePlace(): string {
  return screen.getByTitle('second').style.transform;
}

describe('parallel edges: a name taken off one of them', () => {
  it('leaves the other name where it stands beside an edge that never had one', () => {
    mountPair();
    const besideUnnamed = secondNamePlace();

    cleanup();
    const store = mountPair(LONG_NAME);

    expect(secondNamePlace()).not.toBe(besideUnnamed);

    act(() => {
      store.getState().dispatch({ type: 'updateEdge', id: 'e1', patch: { name: '' } });
    });

    expect(screen.queryByTitle(LONG_NAME)).toBeNull();
    expect(secondNamePlace()).toBe(besideUnnamed);
  });
});
