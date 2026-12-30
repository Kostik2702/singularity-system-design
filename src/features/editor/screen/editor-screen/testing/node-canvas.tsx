import { useEffect } from 'react';
import type * as canvas from '@/canvas';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import { useEditor } from '@/editor';

// `jsdom` has no layout engine for React Flow; the stub draws one button per node and selects on click,
// which is all the screen needs from the sheet.
export const probe: { props: CanvasProps; shouldCrashOnNodes?: boolean } = { props: {} };

export function nodeCanvas(original: typeof canvas) {
  function Canvas(props: CanvasProps) {
    useEffect(() => {
      probe.props = props;
    });

    const schema = useEditor((state) => state.schema);
    const select = useEditor((state) => state.select);

    if (probe.shouldCrashOnNodes && schema.nodes.length > 0) {
      throw new Error('canvas crashed');
    }

    return (
      <div data-testid="canvas">
        {schema.nodes.map((node) => (
          <button
            key={node.id}
            data-testid="canvas-node"
            onClick={() => select({ nodes: [node.id], edges: [] })}
          >
            {node.name}
          </button>
        ))}
      </div>
    );
  }

  return { ...original, Canvas };
}
