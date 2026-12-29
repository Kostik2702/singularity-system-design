import { useCallback, useState } from 'react';
import type { EdgeLabelHeights } from '../../common/types/canvas/edge-label-sizes';
import type { LabelSize } from '../../common/types/canvas/flow-edge';

/** The size of the box of an edge's name, to keep the ghosts of bends from standing under it. */
export function useLabelSize(heights: EdgeLabelHeights, id: string) {
  const [labelSize, setLabelSize] = useState<LabelSize | null>(null);
  const onLabelSize = useCallback(
    (width: number, height: number) => {
      setLabelSize((previous) =>
        previous?.width === width && previous.height === height ? previous : { width, height },
      );
      // the height does not depend on where the name stands, so the row of names settles at once
      heights.set(id, height);
    },
    [heights, id],
  );

  return [labelSize, onLabelSize] as const;
}
