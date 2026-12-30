import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { mountSheet } from './testing/fixtures-dom';
import { DOTS_MIN_ZOOM, ZOOM_MAX, ZOOM_MIN } from './metrics';
import { PAN_HINT_MS, PanHint, usePanHint } from './pan-hint';

// `jsdom` cannot run the pan of `d3`, so the sheet is mounted over a `ReactFlow` that keeps its props and
// draws its children; the test calls the handlers the sheet gave it, as React Flow would.
const flow = vi.hoisted(() => ({ props: null as unknown, zoom: 1 }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>();

  return {
    ...original,
    ReactFlow: (props: { children?: ReactNode }) => {
      flow.props = props;

      return <div>{props.children}</div>;
    },
    Background: () => <i data-testid="sheet-dots" />,
    useViewportStore: (select: (state: { transform: number[] }) => unknown) =>
      select({ transform: [0, 0, flow.zoom] }),
  };
});

beforeAll(() => initI18n('en'));

beforeEach(() => {
  vi.useFakeTimers();
  flow.zoom = 1;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  flow.props = null;
});

function drag() {
  return new MouseEvent('mousemove');
}

function props() {
  return flow.props as ReactFlowProps;
}

describe('usePanHint', () => {
  it('shows after the first pan with the mouse and goes after 4 s', () => {
    const { result } = renderHook(() => usePanHint());

    expect(result.current.isVisible).toBe(false);
    act(() => result.current.onMove(drag()));
    expect(result.current.isVisible).toBe(true);

    act(() => {
      vi.advanceTimersByTime(PAN_HINT_MS - 1);
    });

    expect(result.current.isVisible).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(result.current.isVisible).toBe(false);
  });

  it('stays at 4 s, not a second longer than a single hint', () => {
    expect(PAN_HINT_MS).toBe(4000);
  });

  it('does not come again at the second pan', () => {
    const { result } = renderHook(() => usePanHint());

    act(() => result.current.onMove(drag()));

    act(() => {
      vi.advanceTimersByTime(PAN_HINT_MS);
    });

    act(() => result.current.onMove(drag()));
    expect(result.current.isVisible).toBe(false);
  });

  it('does not restart its timer while the mouse keeps moving', () => {
    const { result } = renderHook(() => usePanHint());

    act(() => result.current.onMove(drag()));

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    act(() => result.current.onMove(drag()));

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.isVisible).toBe(false);
  });

  it('is not for a zoom with the wheel, a move without an event, or a touch', () => {
    const { result } = renderHook(() => usePanHint());

    act(() => result.current.onMove(new WheelEvent('wheel')));
    act(() => result.current.onMove(null));
    act(() => result.current.onMove(new Event('touchmove') as unknown as TouchEvent));
    expect(result.current.isVisible).toBe(false);
    // None of those used it up
    act(() => result.current.onMove(drag()));
    expect(result.current.isVisible).toBe(true);
  });

  it('never comes after a box selection', () => {
    const { result } = renderHook(() => usePanHint());

    act(() => result.current.onBoxSelect());
    act(() => result.current.onMove(drag()));
    expect(result.current.isVisible).toBe(false);
  });

  it('a box selection while it shows takes it away', () => {
    const { result } = renderHook(() => usePanHint());

    act(() => result.current.onMove(drag()));
    act(() => result.current.onBoxSelect());
    expect(result.current.isVisible).toBe(false);
  });

  it('leaves no timer behind when the sheet is gone', () => {
    const { result, unmount } = renderHook(() => usePanHint());

    act(() => result.current.onMove(drag()));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('PanHint', () => {
  it('says how to pan and how to box-select, and does not take the pointer', () => {
    render(<PanHint />);
    const hint = screen.getByTestId('canvas-pan-hint');

    expect(hint.textContent).toBe('Drag to pan the sheet. To box-select, hold Shift and drag.');
    expect(hint.parentElement?.className).toContain('pointer-events-none');
  });
});

describe('Canvas: view and selection', () => {
  it('zooms from 25% to 200%', () => {
    mountSheet();
    expect(props().minZoom).toBe(ZOOM_MIN);
    expect(props().maxZoom).toBe(ZOOM_MAX);
    expect(ZOOM_MIN).toBe(0.25);
    expect(ZOOM_MAX).toBe(2);
  });

  it('adds to the selection with Shift as well as with Cmd and Ctrl; the box key stays Shift', () => {
    mountSheet();
    expect(props().multiSelectionKeyCode).toEqual(['Meta', 'Control', 'Shift']);
    expect(props().selectionKeyCode ?? 'Shift').toBe('Shift');
    expect(props().panOnDrag ?? true).toBe(true);
  });

  it('shows the hint after the first pan with the mouse, once, for 4 s', () => {
    mountSheet();
    expect(screen.queryByTestId('canvas-pan-hint')).toBeNull();
    act(() => props().onMove?.(drag(), { x: 5, y: 0, zoom: 1 }));
    expect(screen.getByTestId('canvas-pan-hint')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(PAN_HINT_MS);
    });

    expect(screen.queryByTestId('canvas-pan-hint')).toBeNull();
    act(() => props().onMove?.(drag(), { x: 9, y: 0, zoom: 1 }));
    expect(screen.queryByTestId('canvas-pan-hint')).toBeNull();
  });

  it('does not show the hint after a Shift+drag', () => {
    mountSheet();
    act(() => props().onSelectionStart?.(new MouseEvent('pointermove') as never));
    act(() => props().onMove?.(drag(), { x: 5, y: 0, zoom: 1 }));
    expect(screen.queryByTestId('canvas-pan-hint')).toBeNull();
  });

  it('draws the dots from 50% up and leaves them out below', () => {
    mountSheet();
    expect(screen.getByTestId('sheet-dots')).toBeTruthy();
    cleanup();
    flow.zoom = DOTS_MIN_ZOOM;
    mountSheet();
    expect(screen.getByTestId('sheet-dots')).toBeTruthy();
    cleanup();
    flow.zoom = DOTS_MIN_ZOOM - 0.01;
    mountSheet();
    expect(screen.queryByTestId('sheet-dots')).toBeNull();
    cleanup();
    flow.zoom = ZOOM_MIN;
    mountSheet();
    expect(screen.queryByTestId('sheet-dots')).toBeNull();
  });
});
