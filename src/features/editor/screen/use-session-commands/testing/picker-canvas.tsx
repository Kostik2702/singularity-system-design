import type * as canvas from '@/canvas';
import { useEditor } from '@/editor';

/** The module of the canvas with a sheet of three buttons, each picks an edge. */
export function pickerCanvas(original: typeof canvas) {
  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <div data-testid="canvas" className="react-flow">
        {['e1', 'e2', 'e3'].map((id) => (
          <button
            key={id}
            data-testid={`pick-${id}`}
            onClick={() => select({ nodes: [], edges: [id] })}
          />
        ))}
      </div>
    );
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({
      ...original.useCanvasApi(),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    }),
  };
}
