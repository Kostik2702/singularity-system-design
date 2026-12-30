import type * as canvas from '@/canvas';
import type { CanvasProps } from '@/common/types/canvas/canvas';

// The sheet of the open schema fails on demand: the error screen of the app is one of the ways out of a frozen screen
export const sheet = { crash: false };

export function failingCanvas(original: typeof canvas) {
  return {
    ...original,
    Canvas: (props: CanvasProps) => {
      if (sheet.crash) {
        throw new Error('sheet crashed');
      }

      return <original.Canvas {...props} />;
    },
  };
}
