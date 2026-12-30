import { act, cleanup, render } from '@testing-library/react';
import { useReactFlow, type ReactFlowInstance } from '@xyflow/react';
import { useEffect } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { Canvas } from './canvas';
import { CanvasProvider } from './canvas-api';
import { sampleSchema } from './testing/fixtures';
import { stubSheetDom } from './testing/fixtures-dom';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const probe: { flow?: ReactFlowInstance } = {};

function Probe() {
  const flow = useReactFlow();

  useEffect(() => {
    probe.flow = flow;
  }, [flow]);

  return null;
}

function mount(schema = sampleSchema(), onSettled?: () => void) {
  render(
    <EditorProvider store={createEditorStore(schema)}>
      <CanvasProvider>
        <Probe />
        <Canvas onSettled={onSettled} />
      </CanvasProvider>
    </EditorProvider>,
  );
}

function advance(ms: number) {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('Canvas onSettled', () => {
  it('says so once, after the view has held still, and not at mount', async () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();

    mount(sampleSchema(), onSettled);
    expect(onSettled).not.toHaveBeenCalled();
    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);
    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('waits while the view still moves', async () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();

    mount(sampleSchema(), onSettled);
    let x = 0;

    for (let i = 0; i < 20; i += 1) {
      act(() => {
        x += 10;
        void probe.flow?.setViewport({ x, y: 0, zoom: 1 });
      });

      await advance(20);
    }

    expect(onSettled).not.toHaveBeenCalled();
    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('says so for a sheet without nodes, which has no fit to wait for', async () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();

    mount(blankSchema(), onSettled);
    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('does not say so again when the view moves after it has said so', async () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();

    mount(sampleSchema(), onSettled);
    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);

    act(() => {
      void probe.flow?.setViewport({ x: 123, y: 45, zoom: 0.7 });
    });

    await advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('a sheet without the prop draws as before', async () => {
    vi.useFakeTimers();
    mount();
    await advance(1000);
    expect(document.querySelectorAll('[data-testid=canvas-node]').length).toBeGreaterThan(0);
  });
});
