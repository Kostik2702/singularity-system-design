import '@xyflow/react/dist/style.css';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import { CanvasProvider, useHasCanvasProvider } from '@/canvas/canvas-api';
import { Sheet } from './sheet';

/** The sheet: draws the nodes and edges of the editor's schema and turns gestures into editor commands. */
export function Canvas(props: CanvasProps) {
  const hasProvider = useHasCanvasProvider();

  if (hasProvider) {
    return <Sheet {...props} />;
  }

  return (
    <CanvasProvider>
      <Sheet {...props} />
    </CanvasProvider>
  );
}
