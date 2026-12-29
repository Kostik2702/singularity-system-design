import '@xyflow/react/dist/style.css';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import { CanvasProvider, useHasCanvasProvider } from '@/canvas/canvas-api';
import { Sheet } from './sheet';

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
