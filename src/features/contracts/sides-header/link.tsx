import type { SidesLinkProps } from '@/common/types/features/contracts/sides-header';
import { EDGE_LINE } from '@/common/constants/model/edge-line';
import { EDGE_ARROWS } from '@/common/constants/model/edge-arrows';
import { getEdgeType } from '@/model/registry';

// `forced-colors` paints the transparent borders too, so the arrowheads are clipped back to triangles
function lineClass(isDashed: boolean, hasBothHeads: boolean): string {
  return `relative h-0 w-full border-t-[1.5px] border-edge ${isDashed ? 'border-dashed' : ''} after:absolute after:top-[-6px] after:right-[-1px] after:border-y-[5px] after:border-y-transparent after:border-l-[8px] after:border-l-edge forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)] after:content-[''] ${hasBothHeads ? "before:absolute before:top-[-6px] before:left-[-1px] before:border-y-[5px] before:border-y-transparent before:border-r-[8px] before:border-r-edge forced-colors:before:[clip-path:polygon(100%_0,0_50%,100%_100%)] before:content-['']" : ''}`;
}

export function Link({ edge, label }: SidesLinkProps) {
  const edgeType = getEdgeType(edge.type);

  return (
    <div aria-hidden="true" className="flex min-w-16 flex-1 flex-col items-center gap-1 px-1">
      <span className="max-w-full truncate text-caption text-muted">{label}</span>
      <span
        className={lineClass(
          edgeType.line === EDGE_LINE.dashed,
          edgeType.arrows === EDGE_ARROWS.both,
        )}
      />
    </div>
  );
}
