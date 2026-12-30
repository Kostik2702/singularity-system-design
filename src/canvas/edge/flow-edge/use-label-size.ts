import { useCallback, useState } from 'react';
import type { EdgeLabelHeights } from '@/common/types/canvas/edge/edge-label-sizes';
import type { LabelSize } from '@/common/types/canvas/edge/flow-edge';

/** Keeps the ghosts of bends from standing under the name of the edge. */
export function useLabelSize(heights: EdgeLabelHeights, id: string) {
  const [labelSize, setLabelSize] = useState<LabelSize | null>(null);
  const onLabelSize = useCallback(
    (width: number, height: number) => {
      setLabelSize((previous) =>
        previous?.width === width && previous.height === height ? previous : { width, height },
      );
      // The height does not depend on where the name stands, so the row of names settles at once
      heights.set(id, height);
    },
    [heights, id],
  );

  return [labelSize, onLabelSize] as const;
}
