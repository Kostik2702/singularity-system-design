import { Background, BackgroundVariant, useViewportStore } from '@xyflow/react';
import { DOT_GAP, DOT_RADIUS, DOTS_MIN_ZOOM } from '@/canvas/metrics';

/** The dots are left out where they would crowd: below `DOTS_MIN_ZOOM` they are a haze under the nodes. */
export function SheetBackground() {
  const isDotted = useViewportStore((state) => state.transform[2] >= DOTS_MIN_ZOOM);

  if (!isDotted) {
    return null;
  }

  return (
    <Background
      variant={BackgroundVariant.Dots}
      gap={DOT_GAP}
      size={DOT_RADIUS * 2}
      color="var(--color-grid)"
      bgColor="var(--color-canvas)"
    />
  );
}
