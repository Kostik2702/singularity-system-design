import type { Point } from '@/common/types/canvas/point';
import type { SpokenNames } from './spoken-names';

/** What a conversion of the whole sheet takes beside the schema and the selection. */
export interface FlowConversionSettings {
  dragged?: ReadonlyMap<string, Point>;
  spoken?: SpokenNames;
}
