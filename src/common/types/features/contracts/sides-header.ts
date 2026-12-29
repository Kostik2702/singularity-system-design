import type { LaneProps } from './contract-detail';
import type { SliceEdge, SliceQueue } from './slice';
import type { Translate } from './translate';

export type NodeCardProps = LaneProps;

export interface SidesLinkProps {
  edge: SliceEdge;
  label: string;
}

export interface SidesHeaderProps {
  edges: readonly SliceEdge[];
  queue: Pick<SliceQueue, 'id' | 'name'> | null;
  t: Translate;
}
