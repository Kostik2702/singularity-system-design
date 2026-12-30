import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CanvasApi, Viewport } from '@/common/types/canvas/canvas-api';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { Canvas } from './canvas';
import { CanvasProvider, useCanvasApi } from './canvas-api';
import { laneAssignments, laneCacheSize } from './edge-path/edge-lanes';
import { sampleSchema } from './testing/fixtures';
import { stubSheetDom } from './testing/fixtures-dom';

// ReactFlow keeps its real behaviour; the stub only writes down the props it was given
const flow = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>();
  const { createElement } = await import('react');

  return {
    ...original,
    ReactFlow: (props: ReactFlowProps) => {
      flow.props = props;

      return createElement(original.ReactFlow, props);
    },
  };
});

function props() {
  return flow.props as ReactFlowProps;
}

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(() => {
  cleanup();
  flow.props = null;
});

const GIVEN: Viewport = { x: -120, y: 40, zoom: 1.5 };

/** Mounts the sheet over the sample schema and hands back the api the status bar would get. */
function mount(initialViewport?: Viewport) {
  const seen: { api: CanvasApi | null } = { api: null };

  function Probe() {
    seen.api = useCanvasApi();

    return null;
  }

  const view = render(
    <EditorProvider store={createEditorStore(sampleSchema())}>
      <CanvasProvider>
        <Canvas initialViewport={initialViewport} />
        <Probe />
      </CanvasProvider>
    </EditorProvider>,
  );

  return { api: () => seen.api!, view };
}

describe('Canvas initialViewport', () => {
  it('opens at the given view and does not fit the view to the nodes', () => {
    const { api } = mount(GIVEN);

    expect(props().fitView).toBe(false);
    const got = api().getViewport();

    expect(Math.abs(got.x - GIVEN.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(got.y - GIVEN.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(got.zoom - GIVEN.zoom)).toBeLessThanOrEqual(0.001);
  });

  it('without it the view is fitted to the nodes, as before', () => {
    const { api } = mount();

    expect(props().fitView).toBe(true);
    expect(props().defaultViewport).toBeUndefined();
    expect(api().getViewport()).not.toEqual(GIVEN);
  });

  it('getViewport follows the view the user moves to', () => {
    const { api } = mount(GIVEN);

    act(() => api().zoomReset());
    expect(api().getViewport().zoom).toBe(1);
  });
});

describe('Canvas releases the lanes of its edges', () => {
  const doubled = () => {
    const schema = sampleSchema();
    const first = schema.edges[0]!;

    return { ...schema, edges: [first, { ...first, id: 'e_twin' }] };
  };

  const mountDoubled = () =>
    render(
      <EditorProvider store={createEditorStore(doubled())}>
        <Canvas />
      </EditorProvider>,
    );

  it('leaves nothing in the cache after the sheet is unmounted, and builds it again on mount', () => {
    const paths = () =>
      screen
        .getAllByTestId('canvas-edge')
        .map((element) => element.querySelector('path')?.getAttribute('d'));
    const first = mountDoubled();

    expect(laneCacheSize()).toBeGreaterThan(0);
    const before = laneCacheSize();
    const drawn = paths();

    expect(drawn).toHaveLength(2);
    expect(drawn[0]).not.toBe(drawn[1]);
    first.unmount();
    expect(laneCacheSize()).toBe(0);
    mountDoubled();
    expect(laneCacheSize()).toBe(before);
    expect(paths()).toEqual(drawn);
  });

  it('lets go of the lanes of 700 edges even when no edge of the sheet is there to clear them', () => {
    const sheet = render(
      <EditorProvider store={createEditorStore(blankSchema())}>
        <Canvas />
      </EditorProvider>,
    );

    laneAssignments(
      Array.from({ length: 700 }, (_, i) => ({ id: `x${i}`, source: 'a', target: 'b' })),
    );
    expect(laneCacheSize()).toBeGreaterThan(700);
    sheet.unmount();
    expect(laneCacheSize()).toBe(0);
  });
});
