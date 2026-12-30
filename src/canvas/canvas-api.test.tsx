import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CanvasApi } from '@/common/types/canvas/canvas-api';
import { createEditorStore, EditorProvider } from '@/editor';
import { Canvas } from './canvas';
import { CanvasProvider, useCanvasApi } from './canvas-api';
import { sampleSchema } from './testing/fixtures';
import { prepareSheet } from './testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

describe('useCanvasApi', () => {
  function Status() {
    const api = useCanvasApi();

    return (
      <div>
        <output data-testid="zoom-probe">{api.zoomPercent}</output>
        <button onClick={api.zoomIn}>in</button>
        <button onClick={api.zoomOut}>out</button>
        <button onClick={api.fitView}>fit</button>
      </div>
    );
  }

  it('gives the status bar the zoom of a sheet that is a sibling', async () => {
    const store = createEditorStore(sampleSchema());

    render(
      <EditorProvider store={store}>
        <CanvasProvider>
          <Canvas />
          <Status />
        </CanvasProvider>
      </EditorProvider>,
    );
    expect(screen.getByTestId('zoom-probe').textContent).toBe('100');
    await userEvent.click(screen.getByText('in'));
    await userEvent.click(screen.getByText('out'));
    await userEvent.click(screen.getByText('fit'));
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
  });

  describe('screenToSheet', () => {
    const seen: { api?: CanvasApi } = {};
    const sheetApi = () => seen.api;

    function Probe() {
      const current = useCanvasApi();

      useEffect(() => {
        seen.api = current;
      }, [current]);

      return <button onClick={current.zoomIn}>in</button>;
    }

    const emptySheet = () =>
      createEditorStore({
        ...sampleSchema(),
        nodes: [],
        edges: [],
        layout: { nodes: {}, edges: {} },
      });
    const mountWithProbe = () =>
      render(
        <EditorProvider store={emptySheet()}>
          <CanvasProvider>
            <Canvas />
            <Probe />
          </CanvasProvider>
        </EditorProvider>,
      );

    it('turns a point of the screen into a point of the sheet, snapped to the grid', () => {
      mountWithProbe();
      expect(sheetApi()?.screenToSheet({ x: 101, y: 53 })).toEqual({ x: 96, y: 48 });
      expect(sheetApi()?.screenToSheet({ x: 96, y: 48 })).toEqual({ x: 96, y: 48 });
    });

    it('follows the zoom of the sheet', async () => {
      mountWithProbe();
      const before = sheetApi()?.screenToSheet({ x: 600, y: 480 });

      await userEvent.click(screen.getByText('in'));
      await waitFor(() => expect(sheetApi()?.zoomPercent).toBeGreaterThan(100));
      const after = sheetApi()?.screenToSheet({ x: 600, y: 480 });

      expect(after?.x).toBeLessThan(before?.x ?? 0);
      expect(after?.y).toBeLessThan(before?.y ?? 0);
    });
  });
});
