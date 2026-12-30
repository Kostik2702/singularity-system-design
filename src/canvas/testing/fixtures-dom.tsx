import { render } from '@testing-library/react';
import { vi } from 'vitest';
import type { ComponentProps, ReactNode } from 'react';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore, EditorProvider } from '@/editor';
import type { Point } from '@/common/types/canvas/point';
import { Canvas } from '@/canvas/canvas';
import { sampleSchema } from './fixtures';

/** The size of the sheet in jsdom, which has no layout engine to measure one. */
export const SHEET_WIDTH = 1000;
export const SHEET_HEIGHT = 800;

/**
 * What React Flow needs from the browser to mount in jsdom. Call it from `beforeAll`: it stubs
 * globals and prototypes for the whole file, and the file's `afterEach(cleanup)` stays its own.
 */
export function stubSheetDom(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  // A zero-sized container makes React Flow fit the view into nothing and auto-pan during a drag
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, SHEET_WIDTH, SHEET_HEIGHT),
  );
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => SHEET_WIDTH },
    offsetHeight: { configurable: true, get: () => SHEET_HEIGHT },
  });
  // The text of an edge measures itself to size the box behind it; jsdom has no SVG layout either
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 40, height: 12 }),
  });

  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
      constructor(public transform?: string) {}
    },
  );
}

/** Draws the sheet over a store (the sample schema by default); `beside` is drawn before it. */
export function mountSheet(
  store: EditorStore = createEditorStore(sampleSchema()),
  props: ComponentProps<typeof Canvas> = {},
  beside?: ReactNode,
): EditorStore {
  render(
    <EditorProvider store={store}>
      {beside}
      <Canvas {...props} />
    </EditorProvider>,
  );

  return store;
}

/**
 * The module `@xyflow/react` with `ReactFlow` replaced by a stub that keeps the props it was
 * given in `sink.props`: jsdom cannot make React Flow raise a connection or a delete, so a test
 * calls the handlers itself. The `vi.mock` call stays in the test file, where vitest hoists it.
 */
export function withCapturedReactFlow<Module extends object>(
  original: Module,
  sink: { props: unknown },
): Module {
  return {
    ...original,
    ReactFlow: (props: unknown) => {
      sink.props = props;

      return null;
    },
  };
}

/** A point on the border of a node, the end of a line of an edge. */
export function at(x: number, y: number, side: PathAnchor['side']): PathAnchor {
  return { x, y, side };
}

export function toClientPoint(point: Point) {
  const [x = 0, y = 0, zoom = 1] = (
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
  )
    .split(',')
    .map(Number);

  return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
}

/** An element inside the body of the node, the way the browser lists what lies at a point. */
export function appendInsideNode(id: string): Element {
  const body = document.createElement('div');

  body.dataset.nodeId = id;
  const inner = document.createElement('span');

  body.append(inner);
  document.body.append(body);

  return inner;
}
